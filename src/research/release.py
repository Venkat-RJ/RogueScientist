# /// script
# requires-python = ">=3.11"
# dependencies = ["kaggle==2.2.5", "six", "huggingface_hub==2.6.0"]
# ///
"""Dispatch an approved snapshot once and return its provider identity."""
import hashlib
import json
import os
from pathlib import Path
import sys


def main(action, *args):
    if action == "scores":
        from kaggle import api
        row = api.get_submission(int(args[0])).to_dict()
        return {k: row.get(k) for k in ("ref", "status", "publicScore", "privateScore")}
    if action == "inspect":
        from huggingface_hub import HfApi
        info = HfApi().repo_info(args[1], repo_type=args[0])
        return dict(private=info.private, revision=info.sha)
    if action != "send" or not sys.stdin.isatty() or os.getenv("NODE_ENV") == "test":
        raise ValueError("An interactive Rogue Scientist approval is required")
    request = Path(args[0])
    r = json.loads(request.read_text())
    if action != "send" or r["status"] != "sending":
        raise ValueError("Expected a confirmed release")
    payload = request.parent / "payload" / Path(r["artifact"]).name
    with payload.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != r["sha256"]:
            raise ValueError("Release snapshot changed")
    description = "Rogue Scientist " + r["jobId"] + " " + r["id"]
    if r["kind"] == "kaggle":
        from kaggle import api
        result = api.competition_submit(str(payload), description, r["destination"], quiet=True)
        if not result.ref:
            raise ValueError("Kaggle did not confirm receipt: " + str(result.message))
        return dict(ref=result.ref, message=result.message)
    from huggingface_hub import HfApi
    hub = HfApi()
    info = hub.repo_info(r["destination"], repo_type=r["kind"])
    if ("private" if info.private else "public") != r["visibility"] or info.sha != r["parent"]:
        raise ValueError("Destination changed since review")
    commit = hub.upload_file(path_or_fileobj=str(payload), path_in_repo=r["remotePath"],
                             repo_id=r["destination"], repo_type=r["kind"], parent_commit=r["parent"],
                             commit_message=description)
    return dict(revision=commit.oid, url=commit.commit_url)


if __name__ == "__main__":
    try:
        print(json.dumps(main(*sys.argv[1:])))
    except Exception as error:
        sys.exit(str(error))
