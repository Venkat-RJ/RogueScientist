# /// script
# requires-python = ">=3.11"
# dependencies = ["huggingface_hub==2.6.0"]
# ///
"""One approved Hub Job, monitored through the official API."""
import inspect
import json
import os
from pathlib import Path
import re
import sys
import time


# A job's files travel through one private dataset repository of the account: packed and uploaded before the job
# starts, fetched by the job itself, and what the job writes comes back the same way. The folder of a job is removed
# when the job has ended. Before this a job on Hugging Face could take no file and gave back only its console text.
STAGE_REPO = "roguescientist-jobs"
INPUT_BYTES = 1024 * 1024 * 1024
OUTPUT_BYTES = 1024 * 1024 * 1024
# The line of the job's console that says what the job came to (its exit code, what it sent back, what it missed).
MARK = "ROGUESCIENTIST_RESULT "

# Hugging Face takes 320 commits an hour to a repository. Each file of a job went in a commit of its own (its inputs,
# what it wrote, what it reported, and the removal of its folder: four a job), and 25 of 120 jobs of a live run, about
# 120 jobs in 95 minutes, failed while sending back what they wrote, with "429 Too Many Requests ... You have exceeded
# the rate limit for repository commit creation (320 per hour). You can retry this action in about 1 hour."
# (2026-12-17). What a job wrote and what it reports now go in one commit, and a job that wrote nothing sends none.
# Here, the inputs refused for the rate wait as long as Hugging Face says and are sent again, while the job's time
# lasts: waiting here costs nothing. In the container a refused commit is not waited for, since its machine is paid by
# the minute: the job ends at once and says what was not sent back, in Hugging Face's words, with the wait it named.
# named_wait, hub_words and lasting run here and in the container (BOOT), which is given their source.
def named_wait(error):
    """How long Hugging Face says to wait before a request it refused for the rate of requests (429) may be sent
    again, in seconds: from its headers (Retry-After, or a "ratelimit" with nothing left), else from its words. None
    for any other error, and where it names no time."""
    response = getattr(error, "response", None)
    if getattr(response, "status_code", None) != 429:
        return None
    headers = {str(key).lower(): str(value) for key, value in dict(getattr(response, "headers", None) or {}).items()}
    if re.fullmatch(r"\s*\d+(\.\d+)?\s*", headers.get("retry-after", "")):
        return float(headers["retry-after"])
    left = re.search(r";r=0;t=(\d+)", headers.get("ratelimit", ""))
    if left:
        return float(left.group(1))
    said = " ".join(str(error).split())
    seconds = re.search(r"Retry after (\d+) seconds", said)
    if seconds:
        return float(seconds.group(1))
    about = re.search(r"in about (an?|one|\d+) (second|minute|hour)s?\b", said)
    if about:
        count = 1 if about.group(1) in ("a", "an", "one") else int(about.group(1))
        return float(count * {"second": 1, "minute": 60, "hour": 3600}[about.group(2)])
    return None


def hub_words(error):
    """What Hugging Face said of a refusal: its own sentences about the limit where there are some."""
    said = " ".join(str(error).split())
    limit = re.search(r"You have exceeded[^.]*\.(?: You can retry[^.]*\.)?", said)
    return limit.group(0) if limit else said[-300:]


def lasting(seconds):
    """A length of time in words: minutes from one minute on, seconds below."""
    return "about %d min" % round(seconds / 60) if seconds >= 60 else "%d s" % seconds


def committed(send, deadline, say, sleep=time.sleep):
    """Sends one commit from this computer. Refused for the rate of commits with a time named, it waits that long and
    sends it again, while the job's time (deadline, in seconds since 1970) lasts. A time named past it ends the wait,
    said so. A time of nothing, or one shorter than the last wait, is not taken as it is: the wait is at least a
    second, and twice the last at each refusal of the same commit, so that a refusal that names no time is not sent
    again at once, over and over (a Retry-After of 0 did that). `sleep` is where a stop is seen, before each send."""
    least, refused = 1.0, 0
    while True:
        try:
            return send()
        except Exception as error:
            named = named_wait(error)
            if named is None:
                raise
            refused += 1
            wait = max(named, least)
            least = wait * 2
            if time.time() + wait >= deadline:
                left = max(0, deadline - time.time())
                raise RuntimeError("Hugging Face refused a commit to the staging repository: " + hub_words(error) + " That is " + lasting(wait) + ", past the end of this job's time (" + lasting(left) + " from now), so it is not sent again.") from None
            said = ("Waiting " + lasting(wait) + ", as it says, then sending it again." if wait == named else
                    "Waiting " + lasting(wait) + ", not the " + lasting(named) + " it names, since it refused this commit " + ("once" if refused == 1 else "%d times" % refused) + ", then sending it again.")
            say("Hugging Face refused a commit to the staging repository: " + hub_words(error) + " " + said)
            sleep(wait)


# What runs in the container in place of the command: it fetches the files, runs the command among them, and sends
# back what the command wrote. The command itself does not get the account's token.
BOOT = "import re, time\nMARK = " + repr(MARK) + "\n" + "\n".join(inspect.getsource(part) for part in (named_wait, hub_words, lasting)) + r'''
import json, os, subprocess, sys, tarfile, tempfile
from pathlib import Path
job = json.loads(os.environ["ROGUESCIENTIST_JOB"])
try:
    import huggingface_hub
except ImportError:
    subprocess.check_call([sys.executable, "-m", "pip", "install", "-q", "--disable-pip-version-check", "--root-user-action=ignore", "huggingface_hub"], stdout=subprocess.DEVNULL)
from huggingface_hub import HfApi
api = HfApi()
root = Path(tempfile.mkdtemp()).resolve()
work, artifacts = root / "work", root / "artifacts"
work.mkdir()
artifacts.mkdir()
if job["inputs"]:
    pack = api.hf_hub_download(job["repo"], job["id"] + "/inputs.tar.gz", repo_type="dataset", local_dir=str(root / "in"))
    with tarfile.open(pack) as files:
        try:
            files.extractall(work, filter="data")
        except TypeError:
            files.extractall(work)
metrics = root / "metrics.jsonl"
env = dict(os.environ, ROGUESCIENTIST_METRICS_FILE=str(metrics), ROGUESCIENTIST_ARTIFACT_DIR=str(artifacts), ROGUESCIENTIST_JOB_ID=job["id"])
for name in ("HF_TOKEN", "ROGUESCIENTIST_JOB"):
    env.pop(name, None)
run = subprocess.run(job["argv"], cwd=work, env=env)
found = {p.relative_to(artifacts).as_posix(): p for p in artifacts.rglob("*") if p.is_file()}
if not run.returncode:
    for name in job["outputs"]:
        if name not in found:
            found[name] = work / name
if metrics.exists():
    found["metrics.jsonl"] = metrics
result, total = dict(exitCode=run.returncode, outputs=[], missing=[]), 0
with tarfile.open(root / "outputs.tar", "w") as out:
    for name, path in found.items():
        if not path.resolve().is_relative_to(root) or not path.is_file():
            result["missing"].append(name)
            continue
        total += path.stat().st_size
        if total > job["outputLimit"]:
            result["missing"].append(name)
            continue
        out.add(path, arcname=name)
        result["outputs"].append(name)
# What it wrote and what it reports go back in one commit. A job that wrote nothing sends none. Either way the last
# line of its console says what it came to (MARK), and the worker reads it there. A commit refused is not waited for
# here: this machine is paid by the minute, and a job that had ended its work in 20 minutes waited an hour of it for
# Hugging Face's "in about 1 hour" (a review, 2026-12-17). The job ends at once and says what was not sent back.
if result["outputs"]:
    from huggingface_hub import CommitOperationAdd
    changes = [CommitOperationAdd(path_in_repo=job["id"] + "/outputs.tar", path_or_fileobj=str(root / "outputs.tar")),
               CommitOperationAdd(path_in_repo=job["id"] + "/result.json", path_or_fileobj=json.dumps(result).encode())]
    try:
        api.create_commit(job["repo"], operations=changes, commit_message=job["id"], repo_type="dataset")
    except Exception as error:
        named = named_wait(error)
        error = ("Not sent back: " + ", ".join(result["outputs"]) + ". Hugging Face refused the commit to the staging repository: " + hub_words(error)
                 + ("" if named is None else " It names a wait of " + lasting(named) + ". The job ended rather than keep its paid machine waiting."))
        result = dict(result, outputs=[], missing=result["outputs"] + result["missing"], error=error)
print(MARK + json.dumps(result), flush=True)
sys.exit(run.returncode or (1 if result["missing"] else 0))
'''


def reported_in(said):
    """What the job came to, from the line of its console that says so (MARK), or None where there is none."""
    for line in reversed(said.splitlines()):
        if MARK in line:
            try:
                return json.loads(line[line.index(MARK) + len(MARK):])
            except ValueError:
                return None
    return None


def staged_files(directory, job):
    folder = directory / "input"
    files = sorted(file for file in folder.rglob("*") if file.is_file()) if folder.is_dir() else []
    return files, list(job.get("outputs") or [])


class Stopped(Exception):
    """The job was stopped while its files waited to be sent."""


def note(job, text):
    with Path(job["logPath"]).open("a") as log:
        log.write(text + "\n")


def stage(api, directory, job, repo, files, outputs, pause=time.sleep, sweeping=None):
    """Send the job's files ahead of it, after the folders of ended jobs are swept where that is due (sweeping).
    Returns the command to run in the container and what goes with it."""
    import tarfile

    def resting(seconds):
        # a wait Hugging Face asked for ends where the job is stopped, and a stop is looked for before each send again,
        # however short the wait
        while True:
            if (directory / "stop").exists():
                raise Stopped()
            if seconds <= 0:
                return
            step = min(3, seconds)
            pause(step)
            seconds -= step
    if sum(file.stat().st_size for file in files) > INPUT_BYTES:
        raise ValueError("Hugging Face Jobs take at most %d MiB of declared inputs with a job." % (INPUT_BYTES // 1048576))
    token = getattr(api, "token", None)
    if not token:
        from huggingface_hub import get_token
        token = get_token()
    if not token:
        raise ValueError("Connect a Hugging Face account first.")
    api.create_repo(repo, repo_type="dataset", private=True, exist_ok=True)
    if hasattr(api, "dataset_info"):
        info = api.dataset_info(repo)
        if not getattr(info, "private", False):
            raise ValueError("Refusing to stage job files in public Hugging Face dataset repository: " + repo)
    if sweeping:
        sweeping()
    if files:
        pack = directory / "hf-inputs.tar.gz"
        with tarfile.open(pack, "w:gz", compresslevel=1) as out:
            for file in files:
                out.add(file, arcname=file.relative_to(directory / "input").as_posix())
        try:
            committed(lambda: api.upload_file(path_or_fileobj=str(pack), path_in_repo=job["id"] + "/inputs.tar.gz", repo_id=repo, repo_type="dataset"),
                      job["deadlineAt"] / 1000, lambda text: note(job, text), resting)
        finally:
            try:
                pack.unlink(missing_ok=True)
            except Exception:
                pass
    request = dict(repo=repo, id=job["id"], argv=job["argv"], outputs=outputs, inputs=bool(files), outputLimit=OUTPUT_BYTES)
    return ["python3", "-c", BOOT], dict(env={"ROGUESCIENTIST_JOB": json.dumps(request), "HF_HUB_DISABLE_PROGRESS_BARS": "1"}, secrets={"HF_TOKEN": token})


def unstage(api, job, repo):
    """Nothing of a job that has ended stays in the account's repository, unless Hugging Face refuses its removal."""
    try:
        api.delete_folder(job["id"], repo_id=repo, repo_type="dataset")
    except Exception as error:
        if getattr(getattr(error, "response", None), "status_code", None) == 429:
            note(job, "The job's folder stays in " + repo + ": Hugging Face refused its removal. " + hub_words(error))


# Hugging Face takes the removal of a job's folder as a commit like any other, and refuses it past 320 commits an hour
# (unstage): 133 folders of ended jobs, 162 MB, stayed in an account's repository (2026-12-17). A sweep removes the
# folders of every ended job in one commit. A job sweeps before its inputs are sent, at most once an hour in a home.
SWEEP_EVERY = 3600
# A folder changed within the hour stays: between a job's inputs and its start the job is on no list of the account,
# and another worker may sweep then.
SWEEP_QUIET = 3600
FINAL = {"COMPLETED", "ERROR", "DELETED", "CANCELED", "CANCELLED"}


def deletion(name):
    """The removal of one folder, as a commit takes it."""
    try:
        from huggingface_hub import CommitOperationDelete
    except ImportError:  # the stand-in Hub of the tests, which has no such library
        from types import SimpleNamespace
        return SimpleNamespace(path_in_repo=name + "/", is_folder=True)
    return CommitOperationDelete(path_in_repo=name + "/", is_folder=True)


def unfinished(api, namespace):
    """The ids of the Rogue Scientist jobs of the account that have not ended, by the job each carries
    (ROGUESCIENTIST_JOB); None where one that has not ended cannot be told apart, so that nothing of it is removed."""
    names = set()
    for info in api.list_jobs(namespace=namespace):
        stage = getattr(getattr(info, "status", None), "stage", "")
        if str(getattr(stage, "value", stage)).upper() in FINAL:
            continue
        carried = (getattr(info, "environment", None) or {}).get("ROGUESCIENTIST_JOB")
        if carried is None:
            continue  # a job of the account that Rogue Scientist did not start
        try:
            names.add(json.loads(carried)["id"])
        except (ValueError, TypeError, KeyError):
            return None
    return names


def sweep(api, repo, namespace, keep=(), now=None, say=print):
    """
    Removes, in one commit, the folders of the repository whose jobs have ended: no job of the account that has not
    ended names it, it is not in keep, and it has not changed for an hour. Never raises: what Hugging Face said of a
    refusal is said and returned, and the job that swept goes on. Returns what was removed and what stays.
    """
    now = time.time() if now is None else now
    try:
        busy = unfinished(api, namespace)
        if busy is None:
            said = "a job of the account that has not ended could not be told apart, so nothing was removed."
            say("The folders of ended jobs stay in " + repo + " for now: " + said)
            return dict(removed=[], kept=[], error=said)
        ended, kept = [], []
        for entry in api.list_repo_tree(repo, repo_type="dataset", expand=True):
            if not hasattr(entry, "tree_id"):
                continue  # a file, as .gitattributes
            changed = getattr(getattr(entry, "last_commit", None), "date", None)
            if entry.path in keep or entry.path in busy or changed is None or now - changed.timestamp() < SWEEP_QUIET:
                kept.append(entry.path)
            else:
                ended.append(entry.path)
        if ended:
            api.create_commit(repo, operations=[deletion(name) for name in ended], repo_type="dataset",
                              commit_message="Remove the folders of %d ended %s" % (len(ended), "job" if len(ended) == 1 else "jobs"))
        return dict(removed=ended, kept=kept)
    except Exception as error:
        said = hub_words(error)
        say("The folders of ended jobs stay in " + repo + " for now: " + said)
        return dict(removed=[], kept=[], error=said)


def sweep_due(marker, now):
    """Whether this home has not swept for an hour. The time is written before the sweep, so that workers that start
    together do not all sweep."""
    try:
        last = float(marker.read_text())
    except (OSError, ValueError):
        last = 0.0
    if now - last < SWEEP_EVERY:
        return False
    try:
        atomic_write(marker, str(now))
    except OSError:
        return False
    return True


def collect(api, directory, job, repo, said=""):
    """Bring back what the job wrote, file by file under the job's own output directory. Returns what the job reported:
    the copy it sent with what it wrote, or else the last line of its console (said) that says so."""
    import shutil, tarfile
    dl_dir = directory / "hf-download"
    fetch = lambda name: api.hf_hub_download(repo, job["id"] + "/" + name, repo_type="dataset", local_dir=str(dl_dir), force_download=True)
    try:
        try:
            result = json.loads(Path(fetch("result.json")).read_text())
        except Exception:
            result = reported_in(said)
        if result is None or not result.get("outputs"):
            # nothing came back to fetch: what stays of the job in the repository is its inputs
            unstage(api, job, repo)
            return result  # None where the job ended before it could report: its console text is all there is
        output = Path(job["outputDir"]).resolve()
        if result.get("outputs"):
            wanted = set(result["outputs"])
            with tarfile.open(fetch("outputs.tar")) as pack:
                for member in pack:
                    name = member.name
                    path = output / name
                    if not member.isfile() or name not in wanted or path.resolve() != path or not path.is_relative_to(output) or ".." in path.parts or name in {"run.log", "hf-output.txt"}:
                        raise ValueError("Invalid artifact path from Hugging Face")
                    with pack.extractfile(member) as source:
                        if name == "metrics.jsonl":
                            # the job's own measurements are added to the record of what it cost, not put in its place
                            with Path(job["metricsPath"]).open("ab") as target:
                                target.write(source.read())
                            continue
                        path.parent.mkdir(parents=True, exist_ok=True)
                        with path.open("wb") as target:
                            while chunk := source.read(1024 * 1024):
                                target.write(chunk)
        # Only delete remote outputs once every file has been safely downloaded and extracted locally.
        unstage(api, job, repo)
        return result
    finally:
        shutil.rmtree(dl_dir, ignore_errors=True)


def quote(api, flavor):
    hardware = next((item for item in api.list_jobs_hardware() if item.name == flavor), None)
    if hardware is None or hardware.availability == "not_available":
        raise ValueError("Choose available hardware from the Hugging Face hardware list.")
    if hardware.unit_label != "minute" or not isinstance(hardware.unit_cost_micro_usd, int) or hardware.unit_cost_micro_usd < 0:
        raise ValueError("Hugging Face did not provide a usable per-minute price.")
    return dict(flavor=flavor, microUsdPerMinute=hardware.unit_cost_micro_usd, namespace=api.whoami()["name"])


def reading(api, identity, seen):
    """
    One look at what a running job uses: processors, memory and, where there is one, the GPU. The Hub gives the
    processors as a share of what the machine has (cpu_usage_pct of cpu_millicores); here it is kept as Rogue Scientist keeps
    it everywhere, in hundredths of one core, beside how many cores the machine has, with the mean and the most
    over the run so that the last look alone does not stand for all of it.
    """
    # The Hub sends one reading a second. The first of a look says 0 for the processors whatever the job is doing
    # (seen 2026-12-07 on a job keeping two processes busy; a rate needs two readings), so the third is taken.
    now = None
    try:
        stream = iter(api.fetch_job_metrics(**identity, follow=True))
        try:
            for _ in range(3):
                now = next(stream, now)
        finally:
            getattr(stream, "close", lambda: None)()
    except Exception:
        if now is None:
            return seen
    if not isinstance(now, dict):
        return seen
    usage = dict(seen.get("usage", {}))
    number = lambda value: isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0
    cores = now.get("cpu_millicores") / 1000 if number(now.get("cpu_millicores")) and now.get("cpu_millicores") else None
    if cores and number(now.get("cpu_usage_pct")):
        percent = now["cpu_usage_pct"] * cores
        looks, total = seen.get("looks", 0) + 1, seen.get("total", 0) + percent
        usage.update(cpuCount=cores, cpuPercent=percent, cpuAveragePercent=total / looks, cpuPeakPercent=max(seen.get("peak", 0), percent))
        seen = dict(seen, looks=looks, total=total, peak=usage["cpuPeakPercent"])
    if number(now.get("memory_used_bytes")):
        usage["memoryBytes"] = max(now["memory_used_bytes"], 0)
    if number(now.get("memory_total_bytes")) and now.get("memory_total_bytes"):
        usage["memoryTotalBytes"] = now["memory_total_bytes"]
    gpus = [gpu for gpu in (now.get("gpus") or {}).values() if isinstance(gpu, dict)]
    if gpus:
        if all(number(gpu.get("utilization")) for gpu in gpus):
            usage["gpuPercent"] = sum(gpu["utilization"] for gpu in gpus) / len(gpus)
        if all(number(gpu.get("memory_used_bytes")) and number(gpu.get("memory_total_bytes")) for gpu in gpus):
            usage["gpuMemoryBytes"] = sum(gpu["memory_used_bytes"] for gpu in gpus)
            usage["gpuMemoryTotalBytes"] = sum(gpu["memory_total_bytes"] for gpu in gpus)
    return dict(seen, usage=usage)


def account(api):
    """Who is signed in and how the account pays. With prepaid billing the credit that was loaded is the most a job can cost."""
    me = api.whoami()
    return dict(namespace=me["name"], billingMode=me.get("billingMode"))


def credits(api):
    """
    The credit of the account, as the Hub reports it (GET /api/settings/billing/credits, in the Hub's own API
    description): the whole balance, each grant or purchase with when it ends, and how the account pays. "prepaid
    accounts can only use their credits" are the Hub's words for that mode.
    """
    from huggingface_hub.utils import build_hf_headers, get_session
    reply = get_session().get(api.endpoint + "/api/settings/billing/credits", headers=build_hf_headers(token=getattr(api, "token", None)), timeout=15)
    if reply.status_code != 200:
        raise ValueError("Hugging Face did not report the account's credit (" + str(reply.status_code) + ").")
    data = reply.json()
    if not isinstance(data.get("balanceUsd"), (int, float)) or data["balanceUsd"] < 0:
        raise ValueError("Hugging Face did not report a usable credit balance.")
    return dict(balanceUsd=data["balanceUsd"], billingMode=data.get("billingMode"),
                balances=[dict(type=item.get("type"), balanceUsd=item.get("balanceUsd"), expiresAt=item.get("expiresAt"))
                          for item in data.get("balances") or [] if isinstance(item.get("balanceUsd"), (int, float))])


def hardware(api):
    """The machines there are, with what each has and costs."""
    rows = []
    for item in api.list_jobs_hardware():
        if item.unit_label != "minute" or not isinstance(item.unit_cost_micro_usd, int):
            continue
        gpu = getattr(item, "accelerator", None)
        rows.append(dict(name=item.name, cpu=str(getattr(item, "cpu", "") or ""), memory=str(getattr(item, "ram", "") or ""),
                         gpu=(str(getattr(gpu, "quantity", "") or "") + " " + str(getattr(gpu, "model", "") or "")).strip() if gpu else "",
                         microUsdPerMinute=item.unit_cost_micro_usd, availability=str(item.availability)))
    return rows


def atomic_write(path, text):
    temp = path.with_suffix(".tmp")
    temp.write_text(text)
    temp.replace(path)


def execute(api, directory, recovering, pause=time.sleep):
    job = json.loads((directory / "record.json").read_text())
    config = job["hf"]
    receipt = directory / "hf-job.json"
    stop = directory / "stop"
    namespace = config["namespace"]
    files, outputs = staged_files(directory, job)
    staged = bool(files or outputs)
    repo = namespace + "/" + STAGE_REPO
    if receipt.exists():
        remote = json.loads(receipt.read_text()).get("id")
        if not remote:
            raise RuntimeError("Submission outcome unknown. Check Hugging Face Jobs for " + job["id"] + " before starting another job.")
    else:
        if recovering:
            return dict(status="failed", error="No Hugging Face dispatch receipt. Start a new job after review.")
        current = quote(api, config["flavor"])
        if current["namespace"] != namespace or current["microUsdPerMinute"] > config["microUsdPerMinute"]:
            raise ValueError("Hugging Face account or price changed. Review a fresh job.")
        seconds = int(job["deadlineAt"] / 1000 - time.time())
        if seconds <= 0 or stop.exists():
            return dict(status="cancelled")
        # The files go ahead of the job. Sending them starts nothing that is paid for, so a failure here is a plain one.
        command, extra = job["argv"], {}
        if staged:
            waited = [0.0]

            def waiting(step):
                waited[0] += step
                pause(step)
            marker = directory.parent / ".hf-swept"

            def sweeping():
                if sweep_due(marker, time.time()):
                    done = sweep(api, repo, namespace, keep=(job["id"],), say=lambda text: note(job, text))
                    if done["removed"]:
                        note(job, "Removed the folders of %d ended %s from %s, in one commit." % (len(done["removed"]), "job" if len(done["removed"]) == 1 else "jobs", repo))
            try:
                command, extra = stage(api, directory, job, repo, files, outputs, waiting, sweeping)
            except Exception as error:
                unstage(api, job, repo)
                if isinstance(error, Stopped):
                    return dict(status="cancelled")
                raise
            # sending them may have waited on Hugging Face: the job has what is left of its time
            seconds = int(job["deadlineAt"] / 1000 - time.time())
            if seconds <= 0 or stop.exists():
                unstage(api, job, repo)
                return dict(status="cancelled")
            if waited[0]:
                # the price and the account were seen before the wait: they are looked at again before a paid machine
                # starts, and the job starts with what is left of its time, said in its log
                note(job, "Sending the inputs waited " + lasting(waited[0]) + " on Hugging Face. " + lasting(seconds) + " of the job's time remain.")
                try:
                    again = quote(api, config["flavor"])
                except Exception:
                    unstage(api, job, repo)
                    raise
                changed = ("the account is now " + again["namespace"] + ", not " + namespace if again["namespace"] != namespace else
                           "the price of " + config["flavor"] + " is now " + str(again["microUsdPerMinute"]) + " micro-dollars a minute, above the " + str(config["microUsdPerMinute"]) + " approved"
                           if again["microUsdPerMinute"] > config["microUsdPerMinute"] else None)
                if changed:
                    unstage(api, job, repo)
                    return dict(status="cancelled", error="Not started: while its inputs waited on Hugging Face, " + changed + ".")
        # Persist intent before the remote write. An ambiguous dispatch is never repeated.
        atomic_write(receipt, json.dumps({"namespace": namespace, "name": job["id"]}))
        remote = api.run_job(image=config["image"], command=command, flavor=config["flavor"],
                             timeout=seconds, scheduling_timeout=max(5, min(seconds, 86400)),
                             namespace=namespace, name=job["id"], attempts=1, **extra).id
        if not remote:
            raise RuntimeError("Hugging Face did not return a job ID.")
        atomic_write(receipt, json.dumps({"namespace": namespace, "id": remote}))
    identity = dict(job_id=remote, namespace=namespace)
    with Path(job["logPath"]).open("a") as log:
        log.write("Hugging Face job https://huggingface.co/jobs/" + namespace + "/" + remote + "\n")
    last_stage = None
    cancelled = False
    seen = {}
    while True:
        info = api.inspect_job(**identity)
        state = info.status.stage
        # with Hugging Face's own reason where it gives one: "SCHEDULING" alone read as a slow start, when the job
        # waited 14 minutes for an h200 that never came free (a live run, 2026-12-14)
        said = state + (" (" + info.status.message + ")" if getattr(info.status, "message", None) else "")
        if said != last_stage:
            with Path(job["logPath"]).open("a") as log:
                log.write("Hugging Face status: " + said + "\n")
            last_stage = said
        running = getattr(getattr(info, "durations", None), "running_secs", None)
        usage = {}
        if isinstance(running, (int, float)) and running >= 0:
            usage = dict(remoteSeconds=running, estimatedUsd=running * config["microUsdPerMinute"] / 60_000_000)
            metrics_path = Path(job["metricsPath"])
            # On recovery, do not clobber an already-populated metrics.jsonl containing user metrics.
            if not (recovering and metrics_path.exists()):
                atomic_write(metrics_path, json.dumps(usage) + "\n")
        # What the job is using of its machine, as the Hub measures it, read while it runs and kept for the pane
        # (usage.json in the job's directory, which hf.ts passes on). A reading that does not come is no error.
        if state == "RUNNING":
            seen = reading(api, identity, seen)
        usage.update(seen.get("usage", {}))
        if usage:
            atomic_write(directory / "usage.json", json.dumps(usage))
        if state in {"COMPLETED", "ERROR", "DELETED", "CANCELED", "CANCELLED"}:
            # A fresh snapshot also makes recovery after a partial download idempotent.
            output = ""
            for line in api.fetch_job_logs(**identity, tail=200):
                output = (output + line.rstrip("\n") + "\n")[-32768:]
            atomic_write(Path(job["outputDir"]) / "hf-output.txt", output)
            with Path(job["logPath"]).open("a") as log:
                log.write(output)
            reported = collect(api, directory, job, repo, output) if staged else None
            if state == "COMPLETED":
                return dict(status="completed", exitCode=0, usage=usage)
            missing = (reported or {}).get("missing")
            return dict(status="cancelled" if state.startswith("CANCEL") else "failed", usage=usage,
                        error=(reported or {}).get("error") or ("Missing or invalid artifact: " + ", ".join(missing) if missing else info.status.message or state),
                        **({"exitCode": reported["exitCode"]} if reported and reported.get("exitCode") else {}))
        if (stop.exists() or time.time() >= job["deadlineAt"] / 1000) and not cancelled:
            api.cancel_job(**identity)
            cancelled = True
        if time.time() > job["deadlineAt"] / 1000 + 90:
            return dict(status="disconnected", recoverable=True, error="Remote stop is unconfirmed. Recover the job to check it.")
        pause(3)


def main():
    from huggingface_hub import HfApi
    api = HfApi(endpoint="https://huggingface.co")
    if sys.argv[1] == "quote":
        return quote(api, sys.argv[2])
    if sys.argv[1] == "account":
        return account(api)
    if sys.argv[1] == "hardware":
        return hardware(api)
    if sys.argv[1] == "credits":
        return credits(api)
    if os.environ.get("NODE_ENV") == "test":
        raise ValueError("Live Hugging Face Jobs are disabled during tests.")
    if sys.argv[1] == "sweep":
        # the folders of ended jobs, removed now: what was removed and what stays, or what Hugging Face said
        namespace = api.whoami()["name"]
        return sweep(api, namespace + "/" + STAGE_REPO, namespace, say=lambda text: None)
    directory = Path(sys.argv[2])
    try:
        return execute(api, directory, sys.argv[1] == "recover")
    except Exception as error:
        uncertain = (directory / "hf-job.json").exists()
        return dict(status="disconnected" if uncertain else "failed", recoverable=uncertain, error=str(error))


if __name__ == "__main__":
    try:
        print(json.dumps(main()))
    except Exception as error:
        sys.exit(str(error))
