"""Check a competition CSV against the copy of its sample in a Kaggle snapshot."""
import csv
import hashlib
import json
from pathlib import Path
import sys
from itertools import zip_longest


def research_dir(base):
    """The folder of what was fetched."""
    return base / ".roguescientist-research"


def validate(project, competition, candidate, requested_sample=None):
    root = research_dir(Path(project)) / "kaggle" / competition
    if not (root / "latest.json").is_file():
        raise ValueError("Download this competition before preparing a CSV submission.")
    revision = json.loads((root / "latest.json").read_text())
    if len(revision) != 64 or any(c not in "0123456789abcdef" for c in revision):
        raise ValueError("Invalid competition snapshot")
    snapshot = root / revision
    manifest = json.loads((snapshot / "manifest.json").read_text())
    if manifest["competition"] != competition or manifest["archiveSha256"] != revision:
        raise ValueError("Competition snapshot does not match the destination")
    files = [f for f in manifest["files"] if f["path"].lower().endswith(".csv")]
    samples = [f for f in files if (f["path"] == requested_sample if requested_sample else "submission" in Path(f["path"]).name.lower())]
    if requested_sample and not samples:
        # A working copy can have a different directory or name. Identify it by
        # bytes, then perform validation against the pinned snapshot itself.
        working = (Path(project) / requested_sample).resolve()
        if working.is_relative_to(Path(project).resolve()) and working.is_file():
            with working.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            samples = [entry for entry in files if entry["sha256"] == digest]
    if len(samples) != 1:
        raise ValueError("Choose a reference CSV from the downloaded competition with --sample PATH.")
    entry = samples[0]
    sample = snapshot / entry["path"]
    if sample != sample.resolve() or not sample.resolve().is_relative_to(snapshot.resolve()):
        raise ValueError("Sample file must be inside the competition snapshot")
    with sample.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != entry["sha256"]:
            raise ValueError("Reference sample changed. Refresh the download.")
    with sample.open(newline="", encoding="utf-8-sig") as raw, open(candidate, newline="", encoding="utf-8-sig") as pred:
        original, saved = csv.reader(raw, strict=True), csv.reader(pred, strict=True)
        columns = next(original, [])
        if not columns or len(set(columns)) != len(columns) or columns != next(saved, []):
            raise ValueError("Submission columns must match the official sample")
        id_columns = [i for i, name in enumerate(columns) if name.lower() == "id" or name.lower().endswith("_id") or name.endswith("Id")]
        count = 0
        for count, (expected, actual) in enumerate(zip_longest(original, saved), 1):
            if expected is None or actual is None or len(actual) != len(columns) or any(not v.strip() for v in actual):
                raise ValueError("Missing or malformed submission row " + str(count))
            if any(expected[i] != actual[i] for i in id_columns):
                raise ValueError("Submission IDs differ from sample order at row " + str(count))
    if not count:
        raise ValueError("Submission must contain data")
    return dict(sample=entry["path"], sha256=entry["sha256"], archiveSha256=revision, rows=count, columns=columns)


if __name__ == "__main__":
    try:
        print(json.dumps(validate(*sys.argv[1:])))
    except Exception as error:
        sys.exit(str(error))
