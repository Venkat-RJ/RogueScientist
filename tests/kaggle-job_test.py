"""The Kaggle worker with a local stand-in for Kaggle's library: nothing here reaches Kaggle."""
import base64
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import types
import unittest
from types import SimpleNamespace as NS


class OfflineKaggle:
    """What the worker asks of Kaggle's library, answered from here: a state for each look and the files a fetch writes."""
    def __init__(self):
        self.states, self.files = [], {}

    def authenticate(self):
        pass

    def kernels_status(self, kernel):
        name, message = self.states.pop(0)
        return NS(status=NS(name=name), failure_message=message)

    def kernels_output(self, kernel, destination, file_pattern=None, force=False):
        import re
        for name, data in self.files.items():
            if re.search(file_pattern or "", name) or (file_pattern == r"^$" and name.endswith(".log")):
                Path(destination, name).write_bytes(data)

    def dataset_delete(self, *args, **kwargs):
        pass

    def kernels_delete(self, *args, **kwargs):
        pass


offline = OfflineKaggle()
sys.modules["kaggle"] = types.SimpleNamespace(api=offline)
spec = importlib.util.spec_from_file_location("kaggle_worker", Path(__file__).parents[1] / "src/compute/kaggle-job.py")
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)

# The end of what a notebook printed on Kaggle when the script in it failed, as Kaggle gave it (a live run, 2026-12-17):
# the error, then Kaggle's own lines, which end every log.
FAILED_LOG = "\n".join([
    "Traceback (most recent call last):",
    '  File "/kaggle/src/script.py", line 85, in <module>',
    '    raise ValueError("Missing or invalid artifact: " + name)',
    "ValueError: Missing or invalid artifact: paths/walk/work/kg1.jsonl",
    "/usr/local/lib/python3.13/dist-packages/mistune.py:435: SyntaxWarning: invalid escape sequence '\\|'",
    "  cells[i][c] = re.sub('\\\\|', '|', cell)",
    "/usr/local/lib/python3.13/dist-packages/nbconvert/filters/filter_links.py:36: SyntaxWarning: invalid escape sequence '\\_'",
    "  text = re.sub(r'_', '\\_', text) # Escape underscores in display text",
    "[NbConvertApp] Converting notebook __script__.ipynb to html",
    "[NbConvertApp] Writing 301210 bytes to __results__.html",
    "",
])


class Watched(unittest.TestCase):
    """A notebook already on Kaggle, watched to its end from this Mac."""
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.dir = Path(tmp.name) / "job-abc"
        self.dir.mkdir()
        self.log = Path(tmp.name) / "run.log"
        now = time.time()
        (self.dir / "record.json").write_text(json.dumps(dict(
            id="job-abc", argv=["sh", "kg.sh"], outputs=["paths/walk/work/kg1.jsonl"], logPath=str(self.log),
            outputDir=str(Path(tmp.name) / "out"), createdAt=now * 1000, deadlineAt=(now + 3000) * 1000)))
        (self.dir / "kaggle-attempt.json").write_text(json.dumps(dict(kernel="someone/roguescientist-job-abc", version=1, seconds=3000, startedAt=now)))
        offline.states, offline.files = [], {}

    def test_a_notebook_that_failed_says_its_error_and_not_the_last_line_kaggle_printed(self):
        offline.states = [("ERROR", None)]
        offline.files = {"roguescientist-job-abc.log": json.dumps([dict(stream_name="stderr", data=FAILED_LOG)]).encode()}
        result = worker.main(self.dir, True)
        self.assertEqual(result["status"], "failed")
        self.assertIn("ValueError: Missing or invalid artifact: paths/walk/work/kg1.jsonl", result["error"])
        self.assertNotIn("NbConvertApp", result["error"])
        # what it printed is kept whole in the job's log
        self.assertIn("[NbConvertApp] Writing", self.log.read_text())

    def test_a_command_that_ended_well_but_wrote_no_named_output_failed_and_what_it_printed_comes_back(self):
        import io, tarfile
        empty = io.BytesIO()
        tarfile.open(fileobj=empty, mode="w").close()
        offline.states = [("COMPLETE", None)]
        offline.files = {
            "roguescientist-result.json": json.dumps(dict(exitCode=0, outputs=[], missing=["paths/walk/work/kg1.jsonl"],
                                                          error="Missing or invalid artifact: paths/walk/work/kg1.jsonl", logs="cores 4\nwrote to the wrong place\nfinished\n")).encode(),
            "roguescientist-out.tar": empty.getvalue(),
        }
        result = worker.main(self.dir, True)
        self.assertEqual(result["status"], "failed")
        self.assertIn("Missing or invalid artifact: paths/walk/work/kg1.jsonl", result["error"])
        self.assertIn("roguescientist compute logs job-abc", result["error"])
        self.assertIn("wrote to the wrong place", self.log.read_text())


class ErrorLine(unittest.TestCase):
    def test_the_exception_of_the_last_traceback_is_said(self):
        self.assertEqual(worker.error_line(FAILED_LOG), "ValueError: Missing or invalid artifact: paths/walk/work/kg1.jsonl")

    def test_without_a_traceback_the_last_line_the_script_printed_is_said(self):
        self.assertEqual(worker.error_line("starting\nout of memory at step 40\n" + FAILED_LOG.split("\n", 4)[4]), "out of memory at step 40")

    def test_a_log_of_only_what_kaggle_printed_says_nothing(self):
        self.assertEqual(worker.error_line("[NbConvertApp] Converting notebook __script__.ipynb to html\n"), "")


class Runner(unittest.TestCase):
    """The script that runs on Kaggle, run here in a folder of its own with the request it would carry."""
    def run_job(self, argv, outputs, limit=1 << 30):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        request = dict(id="job-abc", argv=argv, inputs={}, outputs=outputs, pack=None, outputLimit=limit, attached=False)
        script = worker.RUNNER.replace("PAYLOAD", repr(base64.b64encode(json.dumps(request).encode())))
        ran = subprocess.run([sys.executable, "-I", "-c", script], cwd=tmp.name, capture_output=True, text=True, env=dict(os.environ))
        result = Path(tmp.name, "roguescientist-result.json")
        return ran, (json.loads(result.read_text()) if result.exists() else None)

    def test_an_output_that_was_not_written_is_named_and_what_was_printed_still_comes_back(self):
        ran, result = self.run_job(["sh", "-c", "echo printed before; mkdir -p work; echo one > work/a.txt"], ["work/a.txt", "work/b.txt"])
        self.assertEqual(ran.returncode, 0, ran.stderr)
        self.assertIsNotNone(result)
        self.assertEqual(result["outputs"], ["work/a.txt"])
        self.assertEqual(result["missing"], ["work/b.txt"])
        self.assertEqual(result["error"], "Missing or invalid artifact: work/b.txt")
        self.assertIn("printed before", result["logs"])

    def test_an_output_past_the_limit_is_named_with_the_limit_and_the_others_come_back(self):
        ran, result = self.run_job(["sh", "-c", "head -c 3000000 /dev/zero > big.bin; echo small > small.txt"], ["big.bin", "small.txt"], limit=2 * 1048576)
        self.assertEqual(ran.returncode, 0, ran.stderr)
        self.assertEqual(result["outputs"], ["small.txt"])
        self.assertEqual(result["missing"], ["big.bin"])
        self.assertIn("past the Kaggle output limit of 2 MiB: big.bin", result["error"])

    def test_a_job_that_wrote_all_it_named_says_nothing_missing(self):
        ran, result = self.run_job(["sh", "-c", "echo x > out.txt"], ["out.txt"])
        self.assertEqual(ran.returncode, 0, ran.stderr)
        self.assertEqual(result["outputs"], ["out.txt"])
        self.assertNotIn("missing", result)
        self.assertNotIn("error", result)


if __name__ == "__main__":
    unittest.main()
