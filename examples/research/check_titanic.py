"""Re-score saved predictions without importing the training program."""
import csv
import json
import os
import random
import sys
from pathlib import Path

snapshot, output = map(Path, sys.argv[1:3])


def read(path):
    with path.open(newline="") as f:
        rows = list(csv.DictReader(f))
    assert len(rows) == len({r["PassengerId"] for r in rows})
    return rows


truth = read(snapshot / "train.csv")
ids = [r["PassengerId"] for r in truth]
random.Random(42).shuffle(ids)
labels = {r["PassengerId"]: r["Survived"] for r in truth}
holdout = read(output / "holdout.csv")
assert len(holdout) == 178 and {r["PassengerId"] for r in holdout} == set(ids[:178])
correct = sum(r["Survived"] == labels[r["PassengerId"]] for r in holdout)
sample = read(snapshot / "gender_submission.csv")
submission = read(output / "submission.csv")
assert len(submission) == len(sample) == 418
assert [r["PassengerId"] for r in submission] == [r["PassengerId"] for r in sample]
assert all(list(r) == ["PassengerId", "Survived"] and r["Survived"] in {"0", "1"} for r in submission)
metric = dict(scoreKind="verified_local", subjectJob=output.name, correct=correct, rows=len(holdout),
              score=correct/len(holdout), submissionRows=len(submission))
if os.environ.get("ROGUESCIENTIST_METRICS_FILE"):
    Path(os.environ["ROGUESCIENTIST_METRICS_FILE"]).write_text(json.dumps(metric) + "\n")
print(json.dumps(metric))
