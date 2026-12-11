"""Compare a majority baseline and a sex-based rule on the same Titanic split."""
import csv
import json
import os
import random
import sys
from collections import Counter
from pathlib import Path

method, snapshot = sys.argv[1:]
data = Path(snapshot)


def read(name):
    with (data / name).open(newline="") as stream:
        return list(csv.DictReader(stream))


def save(name, rows, predictions):
    with Path(name).open("w", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["PassengerId", "Survived"])
        writer.writerows((row["PassengerId"], value) for row, value in zip(rows, predictions))


rows = read("train.csv")
random.Random(42).shuffle(rows)
holdout, fit = rows[:178], rows[178:]
majority = Counter(row["Survived"] for row in fit).most_common(1)[0][0]
if method not in ("majority", "sex"):
    raise ValueError(method)


def predict(row):
    return majority if method == "majority" else str(int(row["Sex"] == "female"))


predictions = [predict(row) for row in holdout]
correct = sum(value == row["Survived"] for row, value in zip(holdout, predictions))
save("holdout.csv", holdout, predictions)
test = read("test.csv")
save("submission.csv", test, map(predict, test))
metric = dict(method=method, split_seed=42, scoreKind="local", correct=correct, rows=len(holdout), score=correct/len(holdout))
Path(os.environ["ROGUESCIENTIST_METRICS_FILE"]).write_text(json.dumps(metric) + "\n")
print(json.dumps(metric))
