# /// script
# requires-python = ">=3.11"
# dependencies = ["kaggle==2.2.5", "six"]
# ///
"""Read competition data through Kaggle's official authenticated client."""
import argparse
from contextlib import redirect_stdout
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import zipfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from html.parser import HTMLParser

from kaggle import api


def research_dir(base):
    """The folder of what was fetched."""
    return base / ".roguescientist-research"


class PageText(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []

    def handle_data(self, data):
        self.parts.append(data)

    def handle_starttag(self, tag, attrs):
        if tag in {"br", "p", "li", "h1", "h2", "h3", "tr", "pre"}:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag in {"p", "li", "h1", "h2", "h3", "tr", "pre"}:
            self.parts.append("\n")


def slug(value):
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]*", value):
        raise argparse.ArgumentTypeError("Expected a competition slug")
    return value


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def download(competition, refresh):
    root = research_dir(Path.cwd()) / "kaggle" / competition
    if root != root.resolve():
        raise ValueError("Competition staging directory must not be a symlink")
    root.mkdir(parents=True, exist_ok=True)
    pointer = root / "latest.json"
    if pointer.is_file() and not refresh:
        cached = json.loads(pointer.read_text())
        if (re.fullmatch("[0-9a-f]{64}", cached) and (root / cached / "manifest.json").is_file()):
            manifest = json.loads((root / cached / "manifest.json").read_text())
            def intact(f):
                path = root / cached / f["path"]
                return (path == path.resolve() and path.is_relative_to(root / cached)
                        and path.is_file() and digest(path) == f["sha256"])
            if manifest.get("archiveSha256") == cached and manifest.get("competition") == competition and all(intact(f) for f in manifest["files"]):
                return dict(manifest, directory=str(root / cached), reused=True)
    with tempfile.TemporaryDirectory(dir=root) as tmp:
        stage = Path(tmp)
        api.competition_download_files(competition, path=str(stage), quiet=True, force=True)
        archive = stage / (competition + ".zip")
        revision = digest(archive)
        unpacked = stage / "snapshot"
        unpacked.mkdir()
        files = []
        with zipfile.ZipFile(archive) as bundle:
            for item in bundle.infolist():
                name = PurePosixPath(item.filename)
                if name.is_absolute() or ".." in name.parts or "\\" in item.filename or name.parts[:1] == ("manifest.json",):
                    raise ValueError("Unsafe path in competition archive")
                if item.is_dir():
                    continue
                target = unpacked / name
                target.parent.mkdir(parents=True, exist_ok=True)
                with bundle.open(item) as source, target.open("xb") as out:
                    shutil.copyfileobj(source, out)
                files.append(dict(path=name.as_posix(), bytes=target.stat().st_size, sha256=digest(target)))
        manifest = dict(provider="kaggle", competition=competition, archiveSha256=revision, files=files)
        (unpacked / "manifest.json").write_text(json.dumps(manifest, indent=2))
        destination = root / revision
        try:
            unpacked.rename(destination)
        except OSError:
            if not destination.is_dir() or any(digest(destination / f["path"]) != f["sha256"] for f in files):
                raise
        temp_pointer = stage / "latest.json"
        temp_pointer.write_text(json.dumps(revision))
        os.replace(temp_pointer, pointer)
        return dict(manifest, directory=str(destination), reused=False)


def clean(value):
    if hasattr(value, "to_dict"):
        return value.to_dict()
    raise TypeError(type(value).__name__)


def main():
    parser = argparse.ArgumentParser()
    subs = parser.add_subparsers(dest="action", required=True)
    subs.add_parser("connect")
    notebook = subs.add_parser("notebook")
    notebook.add_argument("ref", help="owner/notebook or owner/notebook/version")
    search = subs.add_parser("search")
    search.add_argument("query", nargs="?", default="")
    search.add_argument("--joined", action="store_true")
    search.add_argument("--active", action="store_true")
    search.add_argument("--page", type=int, default=1)
    for name in ("inspect", "files", "download", "submissions", "leaderboard", "notebooks", "discussions", "discussion"):
        sub = subs.add_parser(name)
        sub.add_argument("competition", type=slug)
        if name == "inspect":
            sub.add_argument("--section", help="Print the named competition page as readable text")
        if name == "download":
            sub.add_argument("--refresh", action="store_true")
        if name == "submissions":
            sub.add_argument("--page", type=int, default=1)
        if name == "discussion":
            sub.add_argument("topic", type=int)
    args = parser.parse_args()
    if args.action == "connect":
        from kaggle.cli import main as cli
        sys.argv = ["kaggle", "auth", "login"]
        return cli()
    api.authenticate()
    if args.action == "search":
        response = api.competitions_list(group="entered" if args.joined else "all", search=args.query, page=args.page)
        rows = [c.to_dict() for c in response.competitions]
        now = datetime.now(timezone.utc)
        return [c for c in rows if not args.active or (c.get("deadline") and datetime.fromisoformat(c["deadline"].replace("Z","+00:00")) > now)]
    if args.action == "notebook":
        if not re.fullmatch(r"[\w-]+/[\w-]+(/[0-9]+)?", args.ref):
            raise ValueError("Expected owner/notebook or owner/notebook/version")
        root = research_dir(Path.cwd()) / "notebooks" / args.ref
        root.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=root) as tmp:
            api.kernels_pull(args.ref, tmp, metadata=True)
            files = {p.name: digest(p) for p in sorted(Path(tmp).iterdir()) if p.is_file()}
            key = hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()
            destination = root / key
            try:
                Path(tmp).rename(destination)
            except OSError:
                if not destination.exists() or any(digest(destination / f) != h for f, h in files.items()):
                    raise
            return dict(notebook=args.ref, directory=str(destination), sha256=files)
    c = args.competition
    if args.action == "inspect":
        pages = api.competition_list_pages(c)
        if args.section:
            rows = [page if isinstance(page, dict) else page.to_dict() for page in pages]
            page = next((p for p in rows if p["name"].casefold() == args.section.casefold()), None)
            if not page:
                raise ValueError("Available sections: " + ", ".join(p["name"] for p in rows))
            parser = PageText()
            parser.feed(page["content"])
            return page["name"] + "\n\n" + "".join(parser.parts).strip()
        return dict(competition=c, pages=pages, rules=f"https://www.kaggle.com/competitions/{c}/rules")
    if args.action == "files":
        files, token = [], None
        while True:
            page = api.competition_list_files(c, page_token=token, page_size=200)
            files.extend(page.files or [])
            token = page.next_page_token
            if not token:
                return files
    if args.action == "download":
        return download(c, args.refresh)
    if args.action == "submissions":
        return api.competition_submissions(c, page_number=args.page) or []
    if args.action == "leaderboard":
        return api.competition_leaderboard_view(c) or []
    if args.action == "notebooks":
        return api.kernels_list(competition=c)
    if args.action == "discussion":
        return api.competition_list_topic_messages(c, args.topic)
    return api.competition_list_topics(c)


if __name__ == "__main__":
    try:
        with redirect_stdout(sys.stderr):
            result = main()
        if result is not None:
            print(result if isinstance(result, str) else json.dumps(result, default=clean, ensure_ascii=False, indent=2))
    except Exception as error:
        sys.exit(str(error))
