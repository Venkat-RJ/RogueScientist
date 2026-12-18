# /// script
# requires-python = ">=3.11"
# dependencies = ["kaggle==2.2.5", "six"]
# ///
"""Manage one private Kaggle CPU script through the existing Rogue Scientist job worker."""
import base64
import json
import math
import os
from pathlib import Path
import re
import shutil
import sys
import time
from kaggle import api

# A Kaggle script gets its own working directory. Return only requested outputs.
RUNNER = '''
import base64, json, os, subprocess, tarfile, tempfile, time
from pathlib import Path
request = json.loads(base64.b64decode(PAYLOAD))
here = Path.cwd()
with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp).resolve()
    work, artifacts = root / "work", root / "artifacts"
    work.mkdir()
    artifacts.mkdir()
    for name, data in request["inputs"].items():
        path = work / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(base64.b64decode(data))
    if request.get("pack"):
        # files too large for the script itself arrive as one archive in a private dataset attached to it
        packs = [p for p in Path("/kaggle/input").rglob(request["pack"]) if p.is_file()]
        if len(packs) != 1:
            raise ValueError("The job's files did not arrive: " + request["pack"])
        with tarfile.open(packs[0]) as pack:
            try:
                pack.extractall(work, filter="data")
            except TypeError:
                pack.extractall(work)
    metrics = root / "metrics.jsonl"
    env = dict(os.environ, ROGUESCIENTIST_METRICS_FILE=str(metrics), ROGUESCIENTIST_ARTIFACT_DIR=str(artifacts), ROGUESCIENTIST_JOB_ID=request.get("id") or "")
    with (root / "logs").open("wb") as log:
        if request.get("attached"):
            # where Kaggle put the attached data: its layout is Kaggle's to choose, so it is looked at, not assumed
            # (seen 2026-12-07: a competition's files are under /kaggle/input/competitions/NAME, not /kaggle/input/NAME)
            base, found = Path("/kaggle/input"), []
            if base.is_dir():
                files = sorted(p for p in base.rglob("*") if p.is_file() and p.name != request.get("pack"))
                found = [str(p) + "  " + str(p.stat().st_size) + " bytes" for p in files[:60]]
                if len(files) > 60:
                    found.append("and " + str(len(files) - 60) + " more files")
            log.write((os.linesep.join(["Data attached on Kaggle:"] + ["  " + line for line in found] if found else ["Nothing is attached under /kaggle/input."]) + os.linesep).encode())
            log.flush()
        began = time.monotonic()
        # the GPU is looked at every few seconds while the command runs, where the machine has one: the mean of
        # what it was doing and the most memory it held come back with the result
        import shutil
        smi, looks, busy, held, whole = shutil.which("nvidia-smi"), 0, 0.0, 0, 0
        child = subprocess.Popen(request["argv"], cwd=work, env=env, stdout=log, stderr=subprocess.STDOUT)
        while True:
            try:
                child.wait(timeout=5 if smi else None)
                break
            except subprocess.TimeoutExpired:
                try:
                    rows = [[float(v) for v in line.split(",")] for line in subprocess.run(
                        [smi, "--query-gpu=utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"],
                        capture_output=True, text=True, timeout=4).stdout.strip().splitlines() if line.strip()]
                    if rows:
                        looks, busy = looks + 1, busy + sum(row[0] for row in rows) / len(rows)
                        held, whole = max(held, int(sum(row[1] for row in rows) * 1024 * 1024)), int(sum(row[2] for row in rows) * 1024 * 1024)
                except Exception:
                    pass
        run = child
        took = max(time.monotonic() - began, 0.001)
    result = dict(exitCode=run.returncode, outputs=[])
    # What the command used of this machine. Kaggle gives no reading while a script runs (it has no network), so it
    # is measured here and comes back with the result: processor time over the time it took, and the most memory.
    try:
        import resource
        spent = resource.getrusage(resource.RUSAGE_CHILDREN)
        result["usage"] = dict(elapsedMs=round(took * 1000), cpuAveragePercent=round(100 * (spent.ru_utime + spent.ru_stime) / took, 1),
                               memoryBytes=spent.ru_maxrss * 1024, cpuCount=os.cpu_count(),
                               memoryTotalBytes=os.sysconf("SC_PHYS_PAGES") * os.sysconf("SC_PAGE_SIZE"))
        if looks:
            result["usage"].update(gpuPercent=round(busy / looks, 1), gpuMemoryBytes=held, gpuMemoryTotalBytes=whole)
    except Exception:
        pass
    files = {p.relative_to(artifacts).as_posix(): p for p in artifacts.rglob("*") if p.is_file()}
    if not run.returncode:
        for name in request["outputs"]:
            if name not in files:
                files[name] = work / name
    if metrics.exists():
        files["metrics.jsonl"] = metrics
    # An output that is not there, or would pass the limit, is named in the result and the rest still comes back with
    # what the command printed. Stopping on the first one sent back nothing: a 40 minute run that wrote no result file
    # came back as only "Missing or invalid artifact", and what it printed, which said why, was lost (a live run,
    # 2026-12-17).
    total, absent, over = 0, [], []
    with tarfile.open(here / "roguescientist-out.tar", "w") as out:
        for name, path in files.items():
            if not path.resolve().is_relative_to(root) or not path.is_file():
                absent.append(name)
                continue
            if total + path.stat().st_size > request["outputLimit"]:
                over.append(name)
                continue
            total += path.stat().st_size
            out.add(path, arcname=name)
            result["outputs"].append(name)
    if absent or over:
        result["missing"] = absent + over
        result["error"] = ". ".join(([("Missing or invalid artifact: " + ", ".join(absent))] if absent else [])
                                    + ([("Not sent back, past the Kaggle output limit of %d MiB: " % (request["outputLimit"] // 1048576)) + ", ".join(over)] if over else []))
    with (root / "logs").open("rb") as stream:
        stream.seek(max(0, (root/"logs").stat().st_size - 32768))
        result["logs"] = stream.read().decode(errors="replace")
    (here / "roguescientist-result.json").write_text(json.dumps(result))
'''

# Files up to this size travel inside the script itself, which starts soonest. More than that goes as one archive in
# a private dataset attached to the script, and is deleted from the account when the job has ended.
INLINE_BYTES = 1024 * 1024
# The script as Kaggle receives it holds the files encoded twice, about 1.8 times their size, and Kaggle refuses a
# script much above a megabyte with nothing but "400 Bad Request": two jobs with a 0.9 MB seed file were lost that
# way (a live run, 2026-12-08). So what counts is the size of the script itself.
SCRIPT_BYTES = 768 * 1024
INPUT_BYTES = 1024 * 1024 * 1024
OUTPUT_BYTES = 1024 * 1024 * 1024
PACK = "roguescientist-inputs.bin"


def stage_dataset(directory, owner, slug, files, deadline):
    """The job's files as one private dataset. Returns its name once Kaggle says it can be read."""
    import tarfile
    folder = directory / "dataset"
    folder.mkdir()
    # an archive under a name Kaggle does not unpack: the script unpacks it itself, with the paths as they were
    with tarfile.open(folder / PACK, "w:gz", compresslevel=1) as pack:
        for file in files:
            pack.add(file, arcname=file.relative_to(directory / "input").as_posix())
    ref = owner + "/" + slug
    (folder / "dataset-metadata.json").write_text(json.dumps(dict(id=ref, title=slug, licenses=[dict(name="unknown")])))
    reply = api.dataset_create_new(str(folder), public=False, quiet=True)
    if getattr(reply, "error", None) or str(getattr(reply, "status", "")).lower() == "error":
        raise RuntimeError("Kaggle did not take the job's files: " + str(getattr(reply, "error", None) or "no reason given"))
    # the name as Kaggle gave it back, where it gave one: that is the one it answers for
    named = str(getattr(reply, "ref", "") or "").strip("/")
    if named.count("/") == 1:
        ref = named
    made = time.time()
    while True:
        try:
            state = api.dataset_status(ref)
        except Exception as error:
            # Kaggle refuses to say anything of a dataset for a moment after it was made (403, in a live run on
            # 2026-12-07, thirteen seconds after the files went up): asked again, and given up only after a while
            if time.time() - made > 120:
                raise RuntimeError("Kaggle took the job's files but would not say whether they are ready (" + str(error)[:160] + "). Inputs of about 0.4 MiB or less travel inside the script and need no dataset, and data that is on Kaggle already can be attached there and not sent from here.")
            state = "pending"
        if state == "ready":
            return ref
        if state in {"error", "failed", "deleted"}:
            raise RuntimeError("Kaggle could not prepare the job's files (" + state + ").")
        if (directory / "stop").exists() or time.time() > deadline:
            raise RuntimeError("Kaggle had not prepared the job's files when the job's time ran out.")
        time.sleep(4)


def kernel_log(kernel, directory):
    """What a notebook printed on Kaggle, when Kaggle gives it: why a run that ended in an error failed. Empty when it cannot be had."""
    try:
        destination = directory / "download"
        destination.mkdir(exist_ok=True)
        # a pattern no file matches: only the log is wanted, which the library writes beside the files as NAME.log
        api.kernels_output(kernel, str(destination), file_pattern=r"^$", force=True)
        found = sorted(destination.glob("*.log"))
        if not found:
            return ""
        raw = found[0].read_text(errors="replace")
        try:
            rows = json.loads(raw)
            text = "".join(str(row.get("data", "")) for row in rows if isinstance(row, dict)) if isinstance(rows, list) else raw
        except ValueError:
            text = raw
        return text[-8000:]
    except Exception:
        return ""


# What Kaggle prints after every script, its own and not the script's: the notebook turned into a page, and the
# warnings of the libraries that do that, each followed by the line of code it was about.
KAGGLE_OWN = re.compile(r"^\[NbConvertApp\] |/(?:dist|site)-packages/\S+:\d+: \w*Warning: ")


def error_line(said):
    """
    The line of what a notebook printed that says why it failed: the exception of its last traceback, where it has
    one, else its last line that Kaggle did not print itself. The last line of all was said before, and Kaggle ends
    every log with its own lines: a job came back as "[NbConvertApp] Writing 301210 bytes to __results__.html" with
    the error that ended it three lines above (a live run, 2026-12-17).
    """
    kept, after = [], False
    for line in said.splitlines():
        if KAGGLE_OWN.search(line):
            after = True
            continue
        if after and line[:1].isspace():
            continue
        after = False
        kept.append(line)
    at = max((i for i, line in enumerate(kept) if line.startswith("Traceback (most recent call last)")), default=-1)
    if at >= 0:
        found = next((line.strip() for line in kept[at + 1:] if line.strip() and not line[:1].isspace()), "")
        if found:
            return found
    return next((line.strip() for line in reversed(kept) if line.strip()), "")


def drop_dataset(attempt, record=None):
    """
    The dataset made for this job is removed again: nothing of a finished job stays in the account but its script.
    Whether that worked is not left unsaid: a removal that failed is written in the job's log with the dataset's
    name, so the person can remove it, and the job's receipt says when it was removed.
    """
    ref = attempt.get("dataset")
    if not ref or attempt.get("datasetRemoved"):
        return
    try:
        owner, slug = ref.split("/")
        api.dataset_delete(owner, slug, no_confirm=True)
        attempt["datasetRemoved"] = True
    except Exception as error:
        if record:
            with Path(record["logPath"]).open("a") as log:
                log.write("The files sent to Kaggle with this job could not be removed there (" + str(error)[:200] + "). They are in your private dataset " + ref + ": remove it on kaggle.com.\n")


def sign_in(again=False):
    """
    Signs in, with an access token that is in date. Kaggle's library (2.2.5) asks for a new access token only 30
    minutes after the saved one has run out (kagglesdk/kaggle_creds.py subtracts the half hour it means to add), so
    twice a day every call was refused for half an hour: jobs ended on "401 Unauthorized", and notebooks that were
    being watched were given up on "Permission 'kernels.get' was denied" (a live run, 2026-12-09, 02:46 to 03:16).
    Here the library's own renewal is asked for when the saved token is at its time, or, with `again`, when Kaggle
    has just refused a call for the sign-in. Nothing is done for a sign-in by key, which does not run out.
    """
    try:
        from datetime import datetime, timedelta, timezone
        from kagglesdk.kaggle_creds import KaggleCredentials
        with api.build_kaggle_client() as client:
            saved = KaggleCredentials.load(client=client)
            if saved:
                until = getattr(saved, "_access_token_expiration", None)
                if again or not until or until < datetime.now(timezone.utc) + timedelta(minutes=5):
                    saved.refresh_access_token()
    except Exception:
        pass  # the library's own way stands, and what Kaggle then says is said as it is
    api.authenticate()


REFUSED_SIGN_IN = r"\b401 Client Error\b|Unauthorized|Authentication required|Permission '[\w.]+' was denied"
# a second of waiting, through one name the tests can stand in for
pause = time.sleep


def quota():
    """The account's weekly hours of GPU: allowed, used, held by sessions running now, and when the week starts again."""
    sign_in()
    reply = api.quota_view()
    gpu = reply.gpu_quota
    hours = lambda span: span.total_seconds() / 3600 if span is not None else 0
    allowed, used, reserved = hours(gpu.total_time_allowed), hours(gpu.time_used), hours(gpu.time_reserved)
    if allowed <= 0:
        raise ValueError("Kaggle reported no GPU hours for this account.")
    refresh = reply.quota_refresh_time
    return dict(gpuHoursAllowed=round(allowed, 2), gpuHoursLeft=round(max(0, allowed - used - reserved), 2),
                **({"gpuHoursRefreshAt": int(refresh.timestamp() * 1000)} if refresh else {}))


def main(directory, resume):
    sign_in()
    record = json.loads((directory / "record.json").read_text())
    deadline = record["deadlineAt"] / 1000
    receipt = directory / "kaggle-attempt.json"
    if receipt.exists():
        attempt = json.loads(receipt.read_text())
    else:
        if resume:
            raise RuntimeError("Missing Kaggle attempt receipt. No new notebook was launched.")
        owner = api.get_config_value(api.CONFIG_NAME_USER)
        if not owner:
            raise ValueError("Connect your Kaggle account first.")
        slug = "roguescientist-" + record["id"]
        attempt = dict(kernel=owner + "/" + slug)
        files = [file for file in sorted((directory / "input").rglob("*")) if file.is_file()]
        total = sum(file.stat().st_size for file in files)
        if total > INPUT_BYTES:
            raise ValueError("Kaggle takes at most %d MiB of declared inputs with a job." % (INPUT_BYTES // 1048576))
        inputs, sources = {}, []
        attached = record.get("kaggle") or {}
        def script():
            payload = json.dumps(dict(id=record["id"], argv=record["argv"], inputs=inputs, outputs=record["outputs"],
                                      pack=PACK if sources else None, outputLimit=OUTPUT_BYTES,
                                      attached=bool(attached.get("datasets") or attached.get("competitions"))))
            return RUNNER.replace("PAYLOAD", repr(base64.b64encode(payload.encode())))
        if total <= INLINE_BYTES:
            for file in files:
                inputs[file.relative_to(directory / "input").as_posix()] = base64.b64encode(file.read_bytes()).decode()
            if len(script()) > SCRIPT_BYTES:
                inputs = {}
        if files and not inputs:
            if (directory / "stop").exists() or time.time() >= deadline:
                return dict(status="cancelled")
            # Written down before it is made, so that what was made for this job can always be found and removed.
            attempt["dataset"] = owner + "/roguescientist-in-" + record["id"].removeprefix("job-")
            receipt.write_text(json.dumps(attempt))
            try:
                sources = [stage_dataset(directory, owner, attempt["dataset"].split("/")[1], files, deadline)]
            except Exception:
                drop_dataset(attempt)
                receipt.unlink()
                raise
        package = directory / "kernel"
        package.mkdir()
        # data that Kaggle holds already (a competition's files, a dataset) is attached there, not sent from here
        (package / "job.py").write_text(script())
        (package / "kernel-metadata.json").write_text(json.dumps(dict(
            id=attempt["kernel"], title=slug, code_file="job.py", language="python", kernel_type="script",
            is_private=True, enable_gpu=record.get("needs") == "gpu", enable_tpu=False, enable_internet=False,
            dataset_sources=sources + attached.get("datasets", []), competition_sources=attached.get("competitions", []))))
        # Persist identity before dispatch. Recovery may poll but never resubmit.
        seconds = math.floor(deadline - time.time())
        if seconds < 1 or (directory / "stop").exists():
            drop_dataset(attempt)
            return dict(status="cancelled")
        attempt["seconds"] = seconds
        receipt.write_text(json.dumps(attempt))
        wait, told = 15, False
        while True:
            try:
                reply = api.kernels_push(str(package), timeout=str(seconds))
                break
            except Exception as error:
                # A request Kaggle refused (4xx) started nothing there: that is a failure with its reason, and not a
                # job whose connection was lost, which is what it was called while it could still be "recovered".
                if not re.search(r"\b4\d\d Client Error\b", str(error)):
                    raise
                # "Too many requests" is Kaggle's "not now", as it is to a look: the five jobs a path sent in one
                # minute were each refused so, and each was sent again by hand (a live run, 2026-12-18). The same
                # send is made again after a wait that grows to two minutes, until a stop or the job's time limit.
                if not re.search(r"\b429 Client Error\b", str(error)) or time.time() + wait >= deadline:
                    drop_dataset(attempt)
                    receipt.unlink()
                    return dict(status="failed", error="Kaggle refused the job's script and started nothing (" + str(error)[:200] + ").")
                if not told:
                    told = True
                    with Path(record["logPath"]).open("a") as log:
                        log.write("Kaggle answered too many requests to the send (" + str(error)[:120] + "). Nothing was started there: it is sent again after a wait.\n")
                    print(json.dumps(dict(progress=dict(status="queued"))), flush=True)
                for _ in range(wait):
                    if (directory / "stop").exists():
                        break
                    pause(1)
                if (directory / "stop").exists():
                    drop_dataset(attempt)
                    receipt.unlink()
                    return dict(status="cancelled")
                wait = min(120, wait * 2)
        if reply.error:
            drop_dataset(attempt)
            return dict(status="failed", error=reply.error)
        if not reply.version_number:
            raise RuntimeError("Kaggle did not confirm the submitted version.")
        # Kaggle starts the script even when it would not attach something: said here, since the script would
        # only fail later on a file that is not there
        refused = [("competition " + name) for name in (reply.invalid_competition_sources or [])] + [("dataset " + name) for name in (reply.invalid_dataset_sources or []) if name not in sources]
        if refused:
            with Path(record["logPath"]).open("a") as log:
                log.write("Kaggle did not attach " + ", ".join(refused) + ". A competition's data is given only to an account that has joined it and accepted its rules on kaggle.com; a dataset must exist and be open to this account.\n")
        attempt["version"] = reply.version_number
        temp = receipt.with_suffix(".tmp")
        temp.write_text(json.dumps(attempt))
        temp.replace(receipt)
    if not attempt.get("version"):
        raise RuntimeError("Kaggle did not confirm a version for " + attempt["kernel"] + ". Inspect the notebook before starting another run.")
    kernel = attempt["kernel"] + "/" + str(attempt["version"])
    # The time limit is on the run, and Kaggle counts it from when it starts the notebook. That can be long after it
    # took it: two notebooks that asked for a GPU stood in Kaggle's queue for 25 minutes and more, were shown as
    # running all the while, and one was given up as lost 60 seconds after a time limit counted from when it was
    # sent, before it had begun (a live run, 2026-12-09). So what Kaggle says is told apart: in its queue, the job is
    # "queued" and no time runs; from the first look that finds it started, the limit runs from then.
    limit = attempt.get("seconds") or max(1, math.floor(deadline - record.get("startedAt", record["createdAt"]) / 1000))
    began = attempt.get("startedAt")
    if began:
        deadline = began + limit
    sent, waiting = time.time(), False
    def tell(**state):
        # a line for the worker, which keeps the job's record; the last line it reads is the result
        print(json.dumps(dict(progress=state)), flush=True)
    def note(text):
        with Path(record["logPath"]).open("a") as log:
            log.write(text + "\n")
    def look():
        # Kaggle counts the looks: with three notebooks watched, one of them an hour in its queue, it answered "429
        # Too Many Requests" and both watches of that queue ended as lost on that one answer (a live run,
        # 2026-12-09). "Not now" (too many requests, or its service did not answer) says nothing about the
        # notebook: the look is made again after a wait that grows to two minutes, while checking stop/deadline.
        wait, said, signed = 15, False, False
        while True:
            if (directory / "stop").exists():
                return None
            if began and time.time() > deadline + 60:
                return None
            try:
                return api.kernels_status(kernel)
            except Exception as error:
                # the access token ran out while the notebook was watched: signed in anew, once for each look
                if not signed and re.search(REFUSED_SIGN_IN, str(error)):
                    signed = True
                    sign_in(again=True)
                    continue
                if not re.search(r"\b(?:429|5\d\d) (?:Client|Server) Error\b|timed out|Connection(?:Error| aborted| reset)|Max retries exceeded", str(error)):
                    raise
                if not said:
                    said = True
                    note("Kaggle did not answer a look at the notebook (" + str(error)[:120] + "). Looking again after a wait: the notebook is where it was.")
                slept = 0
                while slept < wait:
                    if (directory / "stop").exists() or (began and time.time() > deadline + 60):
                        return None
                    step = min(1, wait - slept)
                    time.sleep(step)
                    slept += step
                wait = min(120, wait * 2)
    while True:
        reply = look()
        if reply is None:
            state = "POLL_INTERRUPTED"
        else:
            state = reply.status.name.upper()
        if state in {"COMPLETE", "COMPLETED"}:
            break
        if state != "POLL_INTERRUPTED":
            if not began and state == "QUEUED":
                if not waiting:
                    waiting = True
                    tell(status="queued")
                    note("Kaggle has taken the notebook and has not started it: it waits in Kaggle's queue. Its time limit runs from when Kaggle starts it.")
            elif not began and "CANCEL" not in state and state not in {"ERROR", "FAILED"}:
                began = time.time()
                deadline = began + limit
                attempt["startedAt"] = began
                temp = receipt.with_suffix(".tmp")
                temp.write_text(json.dumps(attempt))
                temp.replace(receipt)
                tell(status="running", startedAt=round(began * 1000), deadlineAt=round(deadline * 1000))
                if waiting:
                    note("Kaggle started the notebook, " + str(max(1, round((began - sent) / 60))) + " min after this look at its queue began.")
            if state in {"ERROR", "CANCELLED", "CANCELED", "CANCEL_ACKNOWLEDGED", "FAILED"}:
                drop_dataset(attempt, record)
                # A run that ended in an error on Kaggle said only "ERROR" here, and the agent that sent it had nothing
                # to put right (a live run, 2026-12-07). What the notebook printed there is fetched into the job's
                # log, and the line that says why it failed is said with the failure.
                said = "" if "CANCEL" in state else kernel_log(kernel, directory)
                if said:
                    with Path(record["logPath"]).open("a") as log:
                        log.write(said if said.endswith("\n") else said + "\n")
                last = error_line(said)
                why = reply.failure_message or ("The notebook ended in an error on Kaggle" if state == "ERROR" else state)
                # A stop of this job's own goes by the stop file, below: one that Kaggle reports came from Kaggle. Kaggle
                # counts the limit from when it started the notebook, up to a look before this watch found it running,
                # so it ends the run a moment before the deadline here, and the job said "stopped" and not why (a live
                # run, 2026-12-18). Kaggle's own words, or the end of the limit, say it was the time limit.
                timed_out = "CANCEL" in state and ("execution duration" in str(reply.failure_message or "") or bool(began) and time.time() >= deadline - 60)
                return dict(status="cancelled" if "CANCEL" in state else "failed", error=why + (": " + last[:300] + " (roguescientist compute logs " + record["id"] + " has what it printed)" if last else ""),
                            **({"stoppedBy": "time"} if timed_out else {}))
        # A stop: the library has no call that stops a pushed script (its cancel wants a session number that a push
        # does not give), so the notebook itself is removed from Kaggle, and with it the run and the files that were
        # sent. Only a notebook Rogue Scientist made for this job is ever removed. If Kaggle refuses, that is said as it is.
        if (directory / "stop").exists():
            try:
                if attempt["kernel"].split("/")[-1] != "roguescientist-" + record["id"]:
                    raise ValueError("not a notebook of this job")
                api.kernels_delete(attempt["kernel"], no_confirm=True)
            except Exception as error:
                return dict(status="disconnected", recoverable=True, error="Stopped watching, but the notebook could not be removed from Kaggle (" + str(error)[:160] + "), so it runs on there until its time limit (" + time.strftime("%H:%M", time.localtime(deadline)) + "). roguescientist compute recover " + record["id"] + " fetches what it wrote once it has ended and removes the files that were sent.")
            drop_dataset(attempt, record)
            receipt.write_text(json.dumps(dict(attempt, removed=True)))
            return dict(status="cancelled", error="Stopped: the notebook was removed from Kaggle" + (", with the files that were sent." if attempt.get("datasetRemoved") else "."))
        if began and time.time() > deadline + 60:
            # Best-effort cleanup of a timed-out Rogue Scientist notebook so it does not keep burning quota.
            try:
                if attempt["kernel"].split("/")[-1] == "roguescientist-" + record["id"]:
                    api.kernels_delete(attempt["kernel"], no_confirm=True)
                    drop_dataset(attempt, record)
                    receipt.write_text(json.dumps(dict(attempt, removed=True)))
                    return dict(status="cancelled", error="Kaggle notebook exceeded its time limit and was removed.")
            except Exception:
                pass
            return dict(status="disconnected", recoverable=True, error="Kaggle has not said that the notebook ended, though its time limit has passed. roguescientist compute recover " + record["id"] + " looks again, fetches what it wrote and removes the files that were sent.")
        # in Kaggle's queue nothing is lost by looking less often; once it runs, its end is seen within seconds
        time.sleep(4 if began else 20)
    drop_dataset(attempt, record)
    if attempt.get("datasetRemoved"):
        receipt.write_text(json.dumps(attempt))
    destination = directory / "download"
    destination.mkdir(exist_ok=True)
    try:
        api.kernels_output(kernel, str(destination), file_pattern=r"^roguescientist-(result\.json|out\.tar)$", force=True)
        result = json.loads((destination / "roguescientist-result.json").read_text())
        output = Path(record["outputDir"]).resolve()
        if result["outputs"]:
            import tarfile
            wanted = set(result["outputs"])
            # What comes back is written file by file under the job's own output directory, and nowhere else.
            with tarfile.open(destination / "roguescientist-out.tar") as pack:
                for member in pack:
                    name = member.name
                    path = output / name
                    if not member.isfile() or name not in wanted or path.resolve() != path or not path.is_relative_to(output) or ".." in path.parts or name == "run.log":
                        raise ValueError("Invalid artifact path from Kaggle")
                    path.parent.mkdir(parents=True, exist_ok=True)
                    with pack.extractfile(member) as source, path.open("wb") as target:
                        while chunk := source.read(1024 * 1024):
                            target.write(chunk)
    finally:
        shutil.rmtree(destination, ignore_errors=True)
    with Path(record["logPath"]).open("a") as log:
        log.write(result["logs"])
    usage = result.get("usage") if isinstance(result.get("usage"), dict) else None
    # a command that ended well but did not write what it named has not done its job: that is said, with what it printed
    missing = result.get("missing") or []
    # a command that failed says its exit code in the words a local job does, which reason.ts reads as "the code
    # alone" and sets the last line the program wrote beside: without it the job came back failed with no error at
    # all (a live run, 2026-12-18)
    code = result["exitCode"]
    error = (str(result.get("error") or "Missing or invalid artifact: " + ", ".join(missing)) + " (roguescientist compute logs " + record["id"] + " has what it printed)"
             if missing else "Command exited with code %d." % code if code else None)
    return dict(status="completed" if code == 0 and not missing else "failed", exitCode=code,
                **({"error": error} if error else {}),
                **({"usage": {key: value for key, value in usage.items() if isinstance(value, (int, float)) and not isinstance(value, bool)}} if usage else {}))


if __name__ == "__main__":
    if sys.argv[1] == "quota":
        try:
            print(json.dumps(quota()))
        except Exception as error:
            print(json.dumps(dict(error=str(error)[:200])))
        sys.exit(0)
    directory = Path(sys.argv[1])
    try:
        result = main(directory, sys.argv[2] == "recover")
    except Exception as error:
        uncertain = (directory / "kaggle-attempt.json").exists()
        result = dict(status="disconnected" if uncertain else "failed", recoverable=uncertain, error=str(error))
    print(json.dumps(result))
