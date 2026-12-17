"""Exercise the provider lifecycle using only an explicitly local API double."""
import importlib.util
import json
from pathlib import Path
import tempfile
import time
import unittest
from types import SimpleNamespace as NS

spec = importlib.util.spec_from_file_location("worker", Path(__file__).parents[1] / "src/compute/hf-job.py")
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class OfflineHub:
    def __init__(self):
        self.submissions = []
        self.states = ["COMPLETED"]
        self.cancelled = []

    def list_jobs_hardware(self):
        return [NS(name="cpu-basic", availability="available", unit_label="minute", unit_cost_micro_usd=167)]

    def whoami(self):
        return {"name": "offline"}

    def run_job(self, **kwargs):
        self.submissions.append(kwargs)
        return NS(id="test-remote")

    def inspect_job(self, **kwargs):
        state = self.states.pop(0)
        stage, message = state if isinstance(state, tuple) else (state, None)
        return NS(status=NS(stage=stage, message=message), durations=NS(running_secs=7))

    def cancel_job(self, **kwargs):
        self.cancelled.append(kwargs)

    def fetch_job_logs(self, **kwargs):
        return ["5050"]


class JobLifecycle(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.api = OfflineHub()
        self.job = dict(id="job-123", argv=["echo", "5050"], deadlineAt=(time.time() + 120) * 1000,
                        outputDir=str(self.root), metricsPath=str(self.root/"metrics.jsonl"), logPath=str(self.root / "log"),
                        hf=dict(namespace="offline", flavor="cpu-basic", image="python:3.12", microUsdPerMinute=167))
        self.save()

    def save(self):
        (self.root / "record.json").write_text(json.dumps(self.job))

    def test_output_and_recovery_do_not_resubmit(self):
        self.assertEqual(worker.execute(self.api,self.root,False)["status"], "completed")
        self.assertEqual((self.root / "hf-output.txt").read_text(), "5050\n")
        self.assertEqual(json.loads((self.root/"metrics.jsonl").read_text())["remoteSeconds"], 7)
        self.api.states = ["COMPLETED"]
        worker.execute(self.api,self.root,True)
        self.assertEqual(len(self.api.submissions), 1)
        self.assertGreater(self.api.submissions[0]["timeout"], 0)
        self.assertLessEqual(self.api.submissions[0]["timeout"], 120)
        self.assertEqual(self.api.submissions[0]["attempts"], 1)

    def test_a_job_that_waits_says_why_once(self):
        waits = ("SCHEDULING", "Waiting for requested hardware to become available")
        self.api.states = [waits, waits, "COMPLETED"]
        worker.execute(self.api, self.root, False, pause=lambda seconds: None)
        log = (self.root / "log").read_text()
        self.assertEqual(log.count("Hugging Face status: SCHEDULING (Waiting for requested hardware to become available)"), 1)
        self.assertIn("Hugging Face status: COMPLETED\n", log)

    def test_approval_and_uncertain_dispatch(self):
        for field, value in [("microUsdPerMinute",100), ("namespace","different")]:
            original = self.job["hf"][field]
            self.job["hf"][field] = value
            self.save()
            with self.assertRaises(ValueError):
                worker.execute(self.api,self.root,False)
            self.job["hf"][field] = original
        (self.root / "hf-job.json").write_text("{}")
        with self.assertRaises(RuntimeError):
            worker.execute(self.api,self.root,True)
        self.assertFalse(self.api.submissions)

    def test_cancel_only_after_remote_confirmation(self):
        self.api.states = ["RUNNING","RUNNING","CANCELED"]
        result = worker.execute(self.api,self.root,False,pause=lambda _: (self.root/"stop").touch())
        self.assertEqual(result["status"],"cancelled")
        self.assertEqual(self.api.cancelled,[dict(namespace="offline",job_id="test-remote")])


# What stands in for the Hub in the container: the same calls, on a folder of this machine. Every commit is counted
# in commits.log beside the repository, and a commit is refused as Hugging Face refuses one past 320 an hour while
# refusals.json beside it holds refusals to make.
CONTAINER_HUB = """
import json, os, shutil
from pathlib import Path
class Refused(Exception):
    def __init__(self, message, headers):
        super().__init__(message)
        self.response = type("Response", (), dict(status_code=429, headers=headers))()
class CommitOperationAdd:
    def __init__(self, path_in_repo, path_or_fileobj):
        self.path_in_repo, self.path_or_fileobj = path_in_repo, path_or_fileobj
def commit(repo_id, files):
    place = Path(os.environ["OFFLINE_REPO"])
    refusals = json.loads((place / "refusals.json").read_text()) if (place / "refusals.json").exists() else []
    if refusals:
        (place / "refusals.json").write_text(json.dumps(refusals[1:]))
        raise Refused(refusals[0]["message"], refusals[0].get("headers", {}))
    with (place / "commits.log").open("a") as log:
        log.write(" ".join(name for name, _ in files) + "\\n")
    for name, data in files:
        target = place / repo_id / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data if isinstance(data, bytes) else Path(data).read_bytes())
class HfApi:
    def hf_hub_download(self, repo, name, repo_type=None, local_dir=None, **_):
        target = Path(local_dir) / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(Path(os.environ["OFFLINE_REPO"]) / repo / name, target)
        return str(target)
    def upload_file(self, path_or_fileobj=None, path_in_repo=None, repo_id=None, repo_type=None, **_):
        commit(repo_id, [(path_in_repo, path_or_fileobj)])
    def create_commit(self, repo_id, operations=(), commit_message=None, repo_type=None, **_):
        commit(repo_id, [(change.path_in_repo, change.path_or_fileobj) for change in operations])
"""

LIMIT = "You have exceeded the rate limit for repository commit creation (320 per hour). You can retry this action in about 1 hour. To reduce the number of commits, you can upload entire folders at once."


def refusal(headers=None, message="429 Too Many Requests for url: https://huggingface.co/api/datasets/offline/roguescientist-jobs/commit/main.\n" + LIMIT, status=429):
    """An error as huggingface_hub raises it for a request Hugging Face refused."""
    error = Exception(message)
    error.response = NS(status_code=status, headers=headers or {})
    return error


class StagingHub(OfflineHub):
    """A Hub that keeps a repository in a folder and runs the job's command on this machine, as the container would."""
    token = "offline-token"

    def __init__(self, folder):
        super().__init__()
        self.folder, self.repos, self.deleted, self.seen = folder, [], [], {}
        # commits made here (by the worker), refusals of them to make here, and refusals to make in the container
        self.commits, self.refusals, self.container_refusals = [], [], []
        (folder / "site").mkdir(parents=True)
        (folder / "site" / "huggingface_hub.py").write_text(CONTAINER_HUB)
        (folder / "repo").mkdir()

    def container_commits(self):
        log = self.folder / "repo" / "commits.log"
        return log.read_text().splitlines() if log.exists() else []

    def create_repo(self, repo, repo_type=None, private=None, exist_ok=None):
        self.repos.append((repo, repo_type, private))

    def upload_file(self, path_or_fileobj=None, path_in_repo=None, repo_id=None, repo_type=None, **_):
        if self.refusals:
            raise self.refusals.pop(0)
        self.commits.append(path_in_repo)
        target = self.folder / "repo" / repo_id / path_in_repo
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(Path(path_or_fileobj).read_bytes())

    def hf_hub_download(self, repo, name, repo_type=None, local_dir=None, **_):
        target = Path(local_dir) / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes((self.folder / "repo" / repo / name).read_bytes())
        return str(target)

    def delete_folder(self, path, repo_id=None, repo_type=None, **_):
        import shutil
        self.deleted.append(path)
        shutil.rmtree(self.folder / "repo" / repo_id / path)
        self.commits.append("delete " + path)

    def run_job(self, **kwargs):
        import os, subprocess, sys
        self.submissions.append(kwargs)
        (self.folder / "repo" / "refusals.json").write_text(json.dumps(self.container_refusals))
        env = dict(os.environ, **kwargs["env"], **kwargs["secrets"], PYTHONPATH=str(self.folder / "site"), OFFLINE_REPO=str(self.folder / "repo"))
        done = subprocess.run([sys.executable, *kwargs["command"][1:]], env=env, capture_output=True, text=True)
        self.seen = dict(code=done.returncode, out=done.stdout, err=done.stderr)
        self.states = ["COMPLETED" if done.returncode == 0 else "ERROR"]
        return NS(id="test-remote")

    def fetch_job_logs(self, **kwargs):
        return self.seen["out"].splitlines()


class FilesInAndOut(JobLifecycle):
    def setUp(self):
        super().setUp()
        self.hub = Path(tempfile.mkdtemp())
        self.api = StagingHub(self.hub)
        self.out = self.root / "out"
        self.out.mkdir()
        (self.root / "input" / "data").mkdir(parents=True)
        (self.root / "input" / "data" / "numbers.csv").write_text("1\n2\n39\n")
        (self.root / "input" / "add.py").write_text(
            "import os\nfrom pathlib import Path\n"
            "total = sum(int(line) for line in Path('data/numbers.csv').read_text().split())\n"
            "print('total', total, 'HF_TOKEN' in os.environ, 'ROGUESCIENTIST_JOB' in os.environ)\n"
            "Path('answer.txt').write_text(str(total))\n"
            "(Path(os.environ['ROGUESCIENTIST_ARTIFACT_DIR']) / 'deep').mkdir()\n"
            "(Path(os.environ['ROGUESCIENTIST_ARTIFACT_DIR']) / 'deep' / 'note.txt').write_text('kept')\n"
            "Path(os.environ['ROGUESCIENTIST_METRICS_FILE']).write_text('{\"score\": 42}\\n')\n")
        import sys
        self.job.update(argv=[sys.executable, "add.py"], outputs=["answer.txt"], outputDir=str(self.out), metricsPath=str(self.out / "metrics.jsonl"))
        self.save()

    def test_files_go_with_the_job_and_what_it_wrote_comes_back(self):
        result = worker.execute(self.api, self.root, False)
        self.assertEqual(result["status"], "completed", self.api.seen)
        self.assertEqual(self.api.repos, [("offline/roguescientist-jobs", "dataset", True)])
        sent = self.api.submissions[0]
        self.assertEqual(sent["command"][:2], ["python3", "-c"])
        self.assertEqual(sent["secrets"], {"HF_TOKEN": "offline-token"})
        # the command ran among its files, without the account's token
        self.assertEqual(self.api.seen["out"].splitlines()[0], "total 42 False False")
        self.assertEqual((self.out / "answer.txt").read_text(), "42")
        self.assertEqual((self.out / "deep" / "note.txt").read_text(), "kept")
        lines = [json.loads(line) for line in (self.out / "metrics.jsonl").read_text().splitlines()]
        self.assertIn({"score": 42}, lines)
        self.assertTrue(any("remoteSeconds" in line for line in lines))
        # nothing of the job stays in the repository
        self.assertEqual(self.api.deleted, ["job-123"])
        self.assertFalse((self.hub / "repo" / "offline" / "roguescientist-jobs" / "job-123").exists())

    def test_a_failing_command_fails_the_job_and_its_folder_is_removed(self):
        (self.root / "input" / "add.py").write_text("import sys\nprint('no')\nsys.exit(3)\n")
        result = worker.execute(self.api, self.root, False)
        self.assertEqual(result["status"], "failed")
        self.assertEqual(result["exitCode"], 3)
        self.assertFalse((self.out / "answer.txt").exists())
        self.assertEqual(self.api.deleted, ["job-123"])

    def test_a_declared_output_that_was_not_written_fails_the_job(self):
        self.job["outputs"] = ["answer.txt", "never.txt"]
        self.save()
        result = worker.execute(self.api, self.root, False)
        self.assertEqual(result["status"], "failed")
        self.assertIn("never.txt", result["error"])

    def test_refuses_public_staging_repo(self):
        self.api.dataset_info = lambda repo: NS(private=False)
        with self.assertRaises(ValueError):
            worker.execute(self.api, self.root, False)
        self.assertFalse(self.api.submissions)

    def test_preserves_remote_outputs_when_download_fails(self):
        orig_download = self.api.hf_hub_download
        def flaky(repo, name, **kwargs):
            if name.endswith("outputs.tar"):
                raise RuntimeError("transient network drop")
            return orig_download(repo, name, **kwargs)
        self.api.hf_hub_download = flaky
        with self.assertRaises(RuntimeError):
            worker.execute(self.api, self.root, False)
        self.assertEqual(self.api.deleted, [])

    # Hugging Face takes 320 commits an hour to a repository: 25 of 120 jobs of a live run failed on it (2026-12-17),
    # when each file of a job went in a commit of its own.
    def test_what_a_job_wrote_comes_back_in_one_commit(self):
        self.assertEqual(worker.execute(self.api, self.root, False)["status"], "completed", self.api.seen)
        self.assertEqual(self.api.container_commits(), ["job-123/outputs.tar job-123/result.json"])
        # its inputs before, and the removal of its folder after
        self.assertEqual(self.api.commits, ["job-123/inputs.tar.gz", "delete job-123"])

    def test_a_job_that_wrote_nothing_commits_nothing_and_says_how_it_ended_in_its_console(self):
        (self.root / "input" / "add.py").write_text("import sys\nprint('no')\nsys.exit(3)\n")
        result = worker.execute(self.api, self.root, False)
        self.assertEqual((result["status"], result["exitCode"]), ("failed", 3))
        self.assertEqual(self.api.container_commits(), [])

    def test_a_commit_refused_for_the_rate_waits_the_time_named_and_is_sent_again(self):
        self.api.container_refusals = [dict(message="429 Too Many Requests.\n" + LIMIT, headers={"Retry-After": "1"})]
        result = worker.execute(self.api, self.root, False)
        self.assertEqual(result["status"], "completed", self.api.seen)
        self.assertEqual((self.out / "answer.txt").read_text(), "42")
        log = (self.root / "log").read_text()
        self.assertIn("Hugging Face refused a commit to the staging repository: You have exceeded the rate limit for repository commit creation (320 per hour). You can retry this action in about 1 hour. Waiting 1 s, as it says, then sending it again.", log)
        self.assertNotIn("Traceback", log)

    def test_a_time_named_past_the_end_of_the_job_fails_it_in_hugging_face_s_words(self):
        # "in about 1 hour", with two minutes of the job left
        self.api.container_refusals = [dict(message="429 Too Many Requests.\n" + LIMIT)]
        result = worker.execute(self.api, self.root, False)
        self.assertEqual(result["status"], "failed")
        self.assertIn("What the job wrote was not sent back. Hugging Face refused a commit to the staging repository: You have exceeded the rate limit for repository commit creation (320 per hour).", result["error"])
        self.assertIn("That is about 60 min, past the end of this job's time", result["error"])
        self.assertNotIn("Traceback", (self.root / "log").read_text())
        self.assertEqual(self.api.deleted, ["job-123"])

    def test_sending_the_inputs_waits_the_time_named(self):
        self.api.refusals = [refusal(headers={"retry-after": "30"})]
        waited = []
        result = worker.execute(self.api, self.root, False, pause=waited.append)
        self.assertEqual(result["status"], "completed", self.api.seen)
        self.assertEqual(sum(waited), 30)
        self.assertIn("Waiting 30 s, as it says, then sending it again.", (self.root / "log").read_text())
        self.assertEqual(len(self.api.submissions), 1)

    def test_a_job_stopped_while_its_inputs_wait_is_cancelled_and_never_starts(self):
        self.api.refusals = [refusal(headers={"Retry-After": "60"})]
        result = worker.execute(self.api, self.root, False, pause=lambda _: (self.root / "stop").touch())
        self.assertEqual(result["status"], "cancelled")
        self.assertFalse(self.api.submissions)

    def test_recovery_does_not_clobber_existing_metrics_jsonl(self):
        self.api.seen = {"out": ""}
        (self.root / "hf-job.json").write_text(json.dumps(dict(namespace="offline", id="test-remote")))
        (self.root / "metrics.jsonl").write_text('{"score": 0.99}\n')
        self.api.states = ["COMPLETED"]
        worker.execute(self.api, self.root, True)
        self.assertEqual((self.root / "metrics.jsonl").read_text(), '{"score": 0.99}\n')

    # the lifecycle cases of the parent class are about a job without files: they are run there
    def test_output_and_recovery_do_not_resubmit(self): pass
    def test_approval_and_uncertain_dispatch(self): pass
    def test_cancel_only_after_remote_confirmation(self): pass
    def test_a_job_that_waits_says_why_once(self): pass


class NamedWait(unittest.TestCase):
    """The wait is the one Hugging Face names, in any of the ways it names one, and none where it names none."""
    def test_the_time_hugging_face_names(self):
        self.assertEqual(worker.named_wait(refusal(headers={"Retry-After": "120"})), 120)
        self.assertEqual(worker.named_wait(refusal(headers={"RateLimit": '"api";r=0;t=55'})), 55)
        self.assertEqual(worker.named_wait(refusal(message="429 Too Many Requests: you have reached your 'api' rate limit.\nRetry after 42 seconds.")), 42)
        self.assertEqual(worker.named_wait(refusal()), 3600)
        self.assertEqual(worker.named_wait(refusal(message=LIMIT.replace("about 1 hour", "about 5 minutes"))), 300)

    def test_no_wait_where_none_is_named_or_the_refusal_is_another(self):
        self.assertIsNone(worker.named_wait(refusal(message="429 Too Many Requests.")))
        self.assertIsNone(worker.named_wait(refusal(status=500)))
        self.assertIsNone(worker.named_wait(ValueError("no response")))


class Credit(unittest.TestCase):
    """The balance is the one the Hub reports for the account: nothing is guessed when it does not answer."""
    def ask(self, status, body):
        import sys, types
        asked = []
        utils = types.ModuleType("huggingface_hub.utils")
        utils.build_hf_headers = lambda token=None: {"authorization": "Bearer x"}
        utils.get_session = lambda: NS(get=lambda url, headers=None, timeout=None: (asked.append(url), NS(status_code=status, json=lambda: body))[1])
        kept = {name: sys.modules.get(name) for name in ("huggingface_hub", "huggingface_hub.utils")}
        sys.modules["huggingface_hub"] = types.ModuleType("huggingface_hub"); sys.modules["huggingface_hub.utils"] = utils
        try: return worker.credits(NS(endpoint="https://hub.example", token=None)), asked
        finally:
            for name, module in kept.items():
                if module is None: sys.modules.pop(name, None)
                else: sys.modules[name] = module

    def test_the_balance_and_its_parts_are_read(self):
        got, asked = self.ask(200, {"balanceUsd": 5, "billingMode": "prepaid", "balances": [{"type": "granted", "balanceUsd": 5, "expiresAt": "2027-01-31T00:00:00.000Z", "name": "x"}]})
        self.assertEqual(asked, ["https://hub.example/api/settings/billing/credits"])
        self.assertEqual(got, {"balanceUsd": 5, "billingMode": "prepaid", "balances": [{"type": "granted", "balanceUsd": 5, "expiresAt": "2027-01-31T00:00:00.000Z"}]})

    def test_a_refusal_or_an_answer_without_a_balance_is_an_error(self):
        with self.assertRaises(ValueError): self.ask(403, {})
        with self.assertRaises(ValueError): self.ask(200, {"billingMode": "prepaid"})


if __name__ == "__main__":
    unittest.main()
