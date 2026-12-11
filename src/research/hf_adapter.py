# /// script
# requires-python = ">=3.11"
# dependencies = ["huggingface_hub==2.6.0"]
# ///
"""Hub discovery and revision-pinned access using the official shared cache."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import sys
import tempfile
from huggingface_hub import HfApi, hf_hub_download

hub = HfApi()


def research_dir(base):
    """The folder of what was fetched."""
    return base / ".roguescientist-research"


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest="action", required=True)
    sub.add_parser("connect")
    sub.add_parser("account")
    sub.add_parser("cache")
    sub.add_parser("hardware")
    for op in ("search", "inspect", "card", "download", "estimate"):
        cmd = sub.add_parser(op)
        cmd.add_argument("kind", choices=["model", "dataset"])
        if op == "search":
            cmd.add_argument("query", nargs="?", default="")
            cmd.add_argument("--limit", type=int, default=20)
        else:
            cmd.add_argument("repo")
            cmd.add_argument("--revision", default="main")
            if op == "card":
                cmd.add_argument("--text", action="store_true")
            if op == "download":
                cmd.add_argument("files", nargs="+")
                cmd.add_argument("--stage", action="store_true", help="Copy verified files into the project for compute jobs")
    args = parser.parse_args()
    if args.action == "connect":
        from huggingface_hub.cli.hf import main as cli
        sys.argv = ["hf", "auth", "login"]
        if sys.stdin.isatty():
            sys.argv += ["--format", "human"]
        return cli()
    if args.action == "hardware":
        from huggingface_hub.cli.hf import main as cli
        sys.argv = ["hf", "jobs", "hardware", "--json"]
        return cli()
    if args.action == "cache":
        from huggingface_hub import scan_cache_dir
        cache = scan_cache_dir()
        return [dict(repo=r.repo_id, kind=r.repo_type, bytes=r.size_on_disk,
                     revisions=sorted(rev.commit_hash for rev in r.revisions)) for r in cache.repos]
    if args.action == "account":
        return {"name": hub.whoami()["name"]}
    if args.action == "search":
        ls = hub.list_models if args.kind == "model" else hub.list_datasets
        return [dict(id=r.id, downloads=r.downloads, likes=r.likes, pipeline_tag=getattr(r, "pipeline_tag", None), tags=r.tags)
                for r in ls(search=args.query, limit=args.limit, sort="downloads")]
    info = hub.repo_info(args.repo, repo_type=args.kind, revision=args.revision, files_metadata=True)
    revision = info.sha
    base = dict(provider="hf", kind=args.kind, repo=args.repo, revision=revision)
    if args.action == "inspect":
        return dict(base, private=info.private, gated=info.gated, tags=info.tags, card=info.card_data.to_dict() if info.card_data else {},
                    files=[dict(name=f.rfilename, bytes=f.size) for f in info.siblings],
                    task=getattr(info, "pipeline_tag", None))
    if args.action == "estimate":
        weights = getattr(info, "safetensors", None)
        return dict(base, parameters=getattr(weights, "total", None),
                    bytesAtFP16=(weights.total * 2 if weights and weights.total else None),
                    note="Parameter storage only. Activations, runtime overhead and training state require additional memory.",
                    files={f.rfilename:f.size for f in info.siblings if f.rfilename.endswith((".safetensors",".onnx",".bin",".ftz",".gguf"))})
    files = ["README.md"] if args.action == "card" else args.files
    result = []
    for file in files:
        path = Path(hf_hub_download(args.repo, file, repo_type=args.kind, revision=revision))
        if args.action == "card":
            return path.read_text() if args.text else dict(base, card=path.read_text())
        with path.open("rb") as stream:
            sha = hashlib.file_digest(stream, "sha256").hexdigest()
        record = dict(name=file, cachedPath=str(path), bytes=path.stat().st_size, sha256=sha)
        if args.stage:
            target = research_dir(Path(".")) / "hf" / args.kind / info.id / revision / file
            if target.absolute() != target.resolve() or not target.resolve().is_relative_to(Path.cwd().resolve()):
                raise ValueError("Staging path must stay inside the project")
            target.parent.mkdir(parents=True, exist_ok=True)
            if target.exists():
                with target.open("rb") as existing:
                    if hashlib.file_digest(existing, "sha256").hexdigest() != sha:
                        raise ValueError("Staged file has changed: " + str(target))
            else:
                with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as temp:
                    with path.open("rb") as src:
                        shutil.copyfileobj(src, temp)
                Path(temp.name).replace(target)
            record["projectPath"] = str(target)
        result.append(record)
    return dict(base, files=result)


if __name__ == "__main__":
    try:
        result = main()
        if result is not None:
            print(result if isinstance(result, str) else json.dumps(result, default=str, indent=2, ensure_ascii=False))
    except Exception as error:
        sys.exit(str(error))
