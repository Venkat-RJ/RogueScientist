# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["fasttext-predict==0.9.2.4"]
# ///
"""Evaluate the downloaded language detector on a pinned CSV test split."""
import csv
import json
import os
import sys
from pathlib import Path
import fasttext

model = fasttext.load_model(sys.argv[1])
correct = total = 0
with open(sys.argv[2], newline="") as source, open("predictions.csv", "w", newline="") as dest:
    writer = csv.writer(dest)
    writer.writerow(["row", "label", "prediction"])
    for total, row in enumerate(csv.DictReader(source), start=1):
        labels, _ = model.predict(" ".join(row["text"].splitlines()))
        prediction = labels[0].removeprefix("__label__")
        writer.writerow([total, row["labels"], prediction])
        correct += prediction == row["labels"]
metric = dict(scoreKind="local", score=correct/total, rows=total, correct=correct)
Path(os.environ["ROGUESCIENTIST_METRICS_FILE"]).write_text(json.dumps(metric) + "\n")
print(json.dumps(metric))
