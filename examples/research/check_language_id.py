"""Reconcile each saved prediction with its row in the pinned test split."""
import csv
import json
import os
import sys
from itertools import zip_longest
from pathlib import Path

truth, predictions = map(Path, sys.argv[1:])
correct = total = 0
with truth.open(newline="") as labels, predictions.open(newline="") as saved:
    for total, (row, result) in enumerate(zip_longest(csv.DictReader(labels), csv.DictReader(saved)), 1):
        if row is None or result is None or int(result["row"]) != total or result["label"] != row["labels"]:
            raise ValueError("Test set and prediction rows differ at row " + str(total))
        correct += result["prediction"] == row["labels"]
metric = dict(subjectJob=predictions.parent.name, scoreKind="verified_local",
              score=correct / total, correct=correct, rows=total)
Path(os.environ["ROGUESCIENTIST_METRICS_FILE"]).write_text(json.dumps(metric) + "\n")
print(json.dumps(metric))
