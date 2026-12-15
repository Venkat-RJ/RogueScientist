#!/usr/bin/env python3
"""Checks for the Harbor adapter (../roguescientist_harbor/agent.py) that need no Harbor, no container and no real agent.

    python3 bench/harbor/tests/test_agent.py                 run all of them
    python3 bench/harbor/tests/test_agent.py SignIn          one group
    python3 bench/harbor/tests/test_agent.py --list          their names
    python3 bench/harbor/tests/test_agent.py --json          run all, print {name: null, or what went wrong}

`bun test` runs them through tests/bench-adapter.test.ts.

How they work. Harbor's modules are replaced by stand-ins that keep what the adapter depends on (read in
Harbor 0.28): a command goes to `bash -c` behind Harbor's own prefix, a status other than 0 raises an error that
quotes the command's output, an upload arrives as a file the agent's user may not be able to read, and when the
caller is cancelled only the waiting stops while the shell goes on. The container is a throwaway directory, a
"box": the paths the adapter uses inside a container are moved into it, HOME points into it, and the program
called bun is a script that writes down what it was started with. One check runs Rogue Scientist itself instead, with its
scripted agent, when ROGUESCIENTIST_TEST_BUN names the bun program. Nothing is written outside the box, and the home
directory of whoever runs this is never used. A box is a fresh directory in the system's temporary folder.
"""

from __future__ import annotations

import asyncio
import importlib.util
import json
import logging
import os
import shlex
import shutil
import signal
import subprocess
import sys
import tarfile
import tempfile
import time
import types
import typing
import unittest
import unittest.mock
from pathlib import Path

HERE = Path(__file__).resolve()
REPO = HERE.parents[3]
sys.dont_write_bytecode = True  # loading the adapter must not leave a __pycache__ beside it

# The two fixed paths the adapter uses inside a container. /logs/agent is Harbor's: what is there is kept with the trial.
LOGS, UPLOAD = "/logs/agent", "/tmp/.roguescientist-codex-auth.json"


# ── Harbor, reduced to what the adapter calls ───────────────────────────────────────────────────────────────

class NonZeroAgentExitCodeError(RuntimeError):
    pass


class AgentAuthenticationError(NonZeroAgentExitCodeError):
    pass


class ExecResult:
    def __init__(self, stdout: str | None, stderr: str | None, return_code: int):
        self.stdout, self.stderr, self.return_code = stdout, stderr, return_code


class PackageSpec:
    def __init__(self, commands: tuple, packages: tuple):
        self.commands, self.packages, self.always_install = commands, {"apt-get": packages}, False


class BaseInstalledAgent:
    SYSTEM_PACKAGES = {
        **{name: PackageSpec((name,), (name,)) for name in ("curl", "bash", "git", "unzip")},
        "ripgrep": PackageSpec(("rg",), ("ripgrep",)), "procps": PackageSpec(("pgrep",), ("procps",)),
    }

    async def ensure_system_dependencies(self, environment, dependencies):
        """As Harbor 0.28 does it: what is not there yet, all in one command, and an error when that command fails."""
        missing = []
        for name in dict.fromkeys(dependencies):
            spec = self.SYSTEM_PACKAGES[name]
            there = await environment.exec(command=" && ".join(f"command -v {shlex.quote(c)} >/dev/null 2>&1" for c in spec.commands), user="root")
            if there.return_code != 0:
                missing.append(spec)
        if not missing:
            return
        if (await environment.exec(command="command -v apt-get >/dev/null 2>&1", user="root")).return_code != 0:
            self.logger.warning("No supported package manager found; cannot ensure system dependencies: %s", ", ".join(dependencies))
            return
        packages = shlex.join(package for spec in missing for package in spec.packages["apt-get"])
        await self.exec_as_root(environment, command=f"apt-get update && apt-get install -y {packages}", env={"DEBIAN_FRONTEND": "noninteractive"})

    def __init__(self, logs_dir=None, model_name=None, extra_env=None, **kwargs):
        self.logs_dir, self.model_name, self._extra_env = Path(logs_dir), model_name, dict(extra_env or {})
        self.logged: list[logging.LogRecord] = []
        self.logger = logging.Logger("roguescientist-harbor-test")
        handler = logging.Handler()
        handler.emit = self.logged.append
        self.logger.addHandler(handler)

    def _get_env(self, key):
        return self._extra_env.get(key)  # Harbor also looks in its own process environment; a test must not

    async def _exec(self, environment, command, user=None, env=None, cwd=None, timeout_sec=None):
        result = await environment.exec(command=f"(set -o pipefail) 2>/dev/null && set -o pipefail; {command}", user=user, env=env, cwd=cwd, timeout_sec=timeout_sec)
        if result.return_code != 0:  # Harbor shortens long output to its first 250 and last 750 characters; these runs print less
            raise NonZeroAgentExitCodeError(f"Command failed (exit {result.return_code}): {command}\nstdout: {result.stdout}\nstderr: {result.stderr}")
        return result

    async def exec_as_root(self, environment, command, env=None, cwd=None, timeout_sec=None):
        return await self._exec(environment, command, user="root", env=env, cwd=cwd, timeout_sec=timeout_sec)

    async def exec_as_agent(self, environment, command, env=None, cwd=None, timeout_sec=None):
        return await self._exec(environment, command, env=env, cwd=cwd, timeout_sec=timeout_sec)


def load_adapter(*, harbor_has_authentication_error: bool = True):
    def module(name, **content):
        made = types.ModuleType(name)
        made.__dict__.update(content)
        sys.modules[name] = made
    for package in ("harbor", "harbor.agents", "harbor.agents.installed", "harbor.environments", "harbor.models", "harbor.models.agent"):
        module(package)
    module("harbor.agents.installed.base", BaseInstalledAgent=BaseInstalledAgent, with_prompt_template=lambda fn: fn, NonZeroAgentExitCodeError=NonZeroAgentExitCodeError,
           **({"AgentAuthenticationError": AgentAuthenticationError} if harbor_has_authentication_error else {}))
    module("harbor.environments.base", BaseEnvironment=object)
    module("harbor.models.agent.context", AgentContext=object)
    if not hasattr(typing, "override"):  # Harbor needs Python 3.12; these checks also run on an older python3
        typing.override = lambda fn: fn
    spec = importlib.util.spec_from_file_location("roguescientist_harbor_agent", HERE.parents[1] / "roguescientist_harbor" / "agent.py")
    adapter = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(adapter)
    return adapter


adapter = load_adapter()

# ── the box ─────────────────────────────────────────────────────────────────────────────────────────────────

BUN = r"""#!/bin/bash
# Stands in for bun inside the box. Never Rogue Scientist, never an agent: it writes down what it was started with.
signin="$HOME/.codex/auth.json"
{
  printf 'argv:'; printf ' <%s>' "$@"; echo
  if [ -f "$signin" ]; then echo "signin: $(ls -l "$signin" | cut -c1-10) $(cat "$signin")"; else echo "signin: none"; fi
  echo "ROGUESCIENTIST_HOME: ${ROGUESCIENTIST_HOME-unset}"
} >> "$BOX/bun.log"
if [ -n "${ROGUESCIENTIST_HOME-}" ]; then
  cp "$ROGUESCIENTIST_HOME/config.yaml" "$BOX/bun.config.yaml"
  printf 'SQLite format 3\0 a tool printed %s\n' "${OPENAI_API_KEY-nothing}" > "$ROGUESCIENTIST_HOME/roguescientist.db"   # what Rogue Scientist's database is to Harbor: binary
fi
echo '{"type":"assistant","text":"working on it"}'
echo "a line on stderr" >&2
# STUB holds what else to do, as words: an agent that prints what it was given, and the ways a run can end
case " ${STUB-} " in *" print-key "*) echo "{\"type\":\"tool\",\"output\":\"OPENAI_API_KEY=$OPENAI_API_KEY\"}"; echo "env: $OPENAI_API_KEY and again $OPENAI_API_KEY" >&2 ;; esac
case " ${STUB-} " in *" print-signin "*) echo "{\"type\":\"tool\",\"output\":$(cat "$signin")}" ;; esac
case " ${STUB-} " in
  *" fail "*) exit 3 ;;
  *" kill-shell "*) kill -9 $PPID; sleep 1 ;;
  *" sleep "*) sleep 600 ;;
esac
echo '{"type":"result","reason":"completed"}'
"""


APT = r"""#!/bin/bash
# Stands in for apt-get inside the box. It writes down what it was asked, and "installs" a package by putting a
# program of its command's name in the box's bin. $BOX/apt.rules says how each package can be had, one name=how
# to a line: ok (the default), suite (only when asked for from a release with -t), anything else for never.
echo "apt-get $*" >> "$BOX/apt.log"
[ "$1" = update ] && exit 0
shift
suite=""; packages=()
while [ $# -gt 0 ]; do
  case "$1" in
    -t) suite="$2"; shift ;;
    -o) shift ;;
    -*) ;;
    *) packages+=("$1") ;;
  esac
  shift
done
how() { local name rule found=ok; while IFS== read -r name rule; do [ "$name" = "$1" ] && found="$rule"; done < "$BOX/apt.rules"; echo "$found"; }
# as apt-get: when one of them cannot be had, none is installed
for package in "${packages[@]}"; do
  case "$(how "$package")" in
    ok) ;;
    suite) [ -n "$suite" ] || { echo "E: Failed to fetch http://mirror.invalid/pool/$package.deb  404  Not Found"; exit 100; } ;;
    *) echo "E: Unable to correct problems, you have held broken packages."; exit 100 ;;
  esac
done
for package in "${packages[@]}"; do
  case "$package" in ripgrep) command=rg ;; procps) command=pgrep ;; *) command="$package" ;; esac
  printf '#!/bin/sh\n' > "$BOX/bin/$command"; chmod 755 "$BOX/bin/$command"
done
"""


class Box:
    """A directory that stands in for one task container, with the two calls of a Harbor environment the adapter uses."""

    def __init__(self, *, bun: str | None = None):
        self.root = Path(tempfile.mkdtemp(prefix="roguescientist-box-")).resolve()
        self.home, self.work = self.root / "home", self.root / "work"
        self.collected = self.root / "collected"             # the container's /logs/agent
        self.upload = self.root / "uploads" / "signin.json"  # the container's /tmp path the sign-in file is uploaded to
        for made in (self.home, self.work, self.upload.parent):
            made.mkdir(parents=True)
        program = self.home / ".bun" / "bin" / "bun"  # where the adapter's install step puts bun
        program.parent.mkdir(parents=True)
        if bun:  # the real program, and Rogue Scientist's source where the adapter unpacks it, as a link to this checkout
            program.symlink_to(bun)
            (self.home / "roguescientist-app").symlink_to(REPO)
        else:  # the stand-in, behind Rogue Scientist's real launcher: the adapter starts Rogue Scientist the way a person does
            program.write_text(BUN)
            program.chmod(0o755)
            (self.home / "roguescientist-app" / "src").mkdir(parents=True)
            (self.home / "roguescientist-app" / "bin").mkdir()
            shutil.copyfile(REPO / "bin" / "roguescientist", self.home / "roguescientist-app" / "bin" / "roguescientist")  # 0644: the adapter must not need the executable bit
        self.env: dict[str, str] = {}
        self.upload_mode = 0o600       # 0 stands for an upload owned by root that the agent's user cannot read
        self.answer = None             # (user, command) -> None to run it, "lost" for no answer, or text to fail with
        self.calls: list[tuple] = []   # ("upload", target) and ("exec", user, command, env)
        self.shells: list[subprocess.Popen] = []

    def inside(self, text: str) -> str:
        """Move the container's fixed paths into the box, and make sure nothing else of the real machine is named."""
        other = text.replace(str(self.root), "").replace(UPLOAD, "").replace(LOGS, "")
        assert "/logs/" not in other and "/tmp/" not in other, f"this would leave the box: {text}"
        return text.replace(UPLOAD, str(self.upload)).replace(LOGS, str(self.collected)).replace("/etc/os-release", str(self.root / "os-release"))

    def packages(self, release: str | None = "bullseye", **rules: str):
        """Give the box a package manager and nothing else on its path: which programs are "installed" is then the box's own business."""
        bin = self.root / "bin"
        bin.mkdir()
        (bin / "apt-get").write_text(APT)
        (bin / "apt-get").chmod(0o755)
        for program in ("bash", "chmod"):
            (bin / program).symlink_to(shutil.which(program))
        (self.root / "apt.rules").write_text("".join(f"{name}={how}\n" for name, how in rules.items()))
        if release:
            (self.root / "os-release").write_text(f'PRETTY_NAME="A release"\nVERSION_CODENAME={release}\n')
        self.env["PATH"] = str(bin)

    def has(self, *programs: str) -> list[bool]:
        return [(self.root / "bin" / program).exists() for program in programs]

    def apt(self) -> list[str]:
        log = self.root / "apt.log"
        return log.read_text().splitlines() if log.exists() else []

    async def upload_file(self, source, target):
        self.calls.append(("upload", target))
        placed = Path(self.inside(target))
        shutil.copyfile(source, placed)
        placed.chmod(self.upload_mode)

    async def exec(self, command, cwd=None, env=None, timeout_sec=None, user=None):
        self.calls.append(("exec", user, command, dict(env or {})))
        answer = self.answer(user, command) if self.answer else None
        if answer == "lost":
            raise RuntimeError("the container did not answer")
        if answer:
            return ExecResult(answer + "\n", None, 1)
        # only the system's own programs are on the path: no agent that happens to be installed on this machine
        environment = {"PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "HOME": str(self.home), "BOX": str(self.root), **self.env, **{key: self.inside(value) for key, value in (env or {}).items()}}
        with open(self.root / f"output.{len(self.calls)}", "w+b") as output:
            shell = subprocess.Popen(["/bin/bash", "-c", self.inside(command)], env=environment, cwd=self.work, stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
            self.shells.append(shell)
            while shell.poll() is None:
                await asyncio.sleep(0.01)  # a cancel lands here and leaves the shell running, as Harbor's Docker environment does
            ends = time.monotonic() + 5
            while self.running(shell) and time.monotonic() < ends:
                await asyncio.sleep(0.01)  # what the shell left writing (the tee behind stderr) ends with it: a test reads whole files
            output.seek(0)
            return ExecResult(output.read().decode(errors="replace"), None, shell.returncode if shell.returncode >= 0 else 128 - shell.returncode)

    @staticmethod
    def running(shell: subprocess.Popen) -> bool:
        """Whether anything the shell started is still there (it leads a process group of its own)."""
        try:
            os.killpg(shell.pid, 0)  # 0 sends nothing: it only asks
            return True
        except (ProcessLookupError, PermissionError):  # macOS answers "not permitted" when all that is left has ended and waits to be collected
            return False

    def close(self):
        for shell in self.shells:  # only what this box started, each in its own process group
            if shell.poll() is None:
                try:
                    os.killpg(shell.pid, signal.SIGKILL)
                except (ProcessLookupError, PermissionError):
                    pass
                shell.wait()
        # the directory itself is left to the system's temporary folder, as the other tests leave theirs: nothing is deleted here

    # what a test looks at
    def execs(self):
        return [(call[1] or "agent", call[2].split("; ", 1)[1]) for call in self.calls if call[0] == "exec"]

    def bun_log(self) -> str:
        log = self.root / "bun.log"
        return log.read_text() if log.exists() else ""

    def kept(self) -> list[str]:
        return sorted(str(path.relative_to(self.collected)) for path in self.collected.rglob("*") if path.is_file()) if self.collected.exists() else []

    @property
    def signin(self) -> Path:
        return self.home / ".codex" / "auth.json"


class Says:
    """An environment that answers every command with the same output."""

    def __init__(self, stdout: str):
        self.stdout = stdout

    async def exec(self, command, cwd=None, env=None, timeout_sec=None, user=None):
        return ExecResult(self.stdout, None, 0)


SIGNIN = {"auth_mode": "chatgpt", "OPENAI_API_KEY": None, "tokens": {"id_token": "idtok." + "i" * 40, "access_token": "acctok." + "a" * 40, "refresh_token": "rt_" + "r" * 30, "account_id": "0b0b0b0b-1c1c-4d4d-8e8e-9f9f9f9f9f9f"}, "last_refresh": "2026-12-01T10:00:00.000000Z"}
KEY = "sk-made-up-0123456789abcdefghij"
MASKED_KEY = "[removed]" + "*" * (len(KEY) - 9)  # in a file a credential is written over, so the file keeps its size


class Case(unittest.TestCase):
    def setUp(self):
        self.boxes: list[Box] = []
        self.hint = adapter.UNATTENDED_HINT
        self.addCleanup(lambda: [box.close() for box in self.boxes])
        self.addCleanup(lambda: setattr(adapter, "UNATTENDED_HINT", self.hint))

    def box(self, **options) -> Box:
        self.boxes.append(Box(**options))
        return self.boxes[-1]

    def agent(self, box: Box, *, signin: object = None, **options):
        """An adapter whose trial directory on this machine is the box's collected directory (a mount, as with Docker)."""
        if signin is not None:
            source = box.root / "auth-on-this-machine.json"
            source.write_text(signin if isinstance(signin, str) else json.dumps(signin, indent=2))
            options["codex_auth_json"] = str(source)
        return adapter.RogueScientistAgent(logs_dir=box.collected, **options)

    def run_agent(self, agent, box: Box):
        return asyncio.run(agent.run("do the task", box, None))

    def errors(self, agent) -> list[str]:
        return [record.getMessage() for record in agent.logged if record.levelno >= logging.ERROR]

    def warnings(self, agent) -> list[str]:
        return [record.getMessage() for record in agent.logged if record.levelno == logging.WARNING]


class ModelAccess(Case):
    def test_external_agent_ids_are_rejected(self):
        for retired in ("codex", "claude"):
            with self.assertRaises(ValueError):
                self.agent(self.box(), inner=retired)

    def test_direct_provider_key_is_required(self):
        for provider in ("openai", "anthropic", "openrouter"):
            with self.assertRaises(ValueError):
                self.agent(self.box(), inner=provider)._credentials()


class Shipped(Case):
    """What the adapter packs for the container. The other checks link the box to the source, so none of them packs."""

    def test_everything_the_adapter_packs_is_in_the_source(self):
        self.assertEqual([], [rel for rel in adapter.SHIPPED if not (adapter.REPO / rel).exists()])

    def test_archive_holds_what_roguescientist_starts_from(self):
        archive = self.agent(self.box(), inner="sim")._bundle()
        self.addCleanup(shutil.rmtree, archive.parent, True)
        with tarfile.open(archive) as tar:
            held = set(tar.getnames())
        for rel in ("bin/roguescientist", "src/main.tsx", "src/cli.ts", "package.json", "bun.lock", "tsconfig.json"):
            self.assertIn(rel, held)
        self.assertEqual([], sorted(name for name in held if name.endswith((".DS_Store", "__pycache__"))))


class Collected(Case):
    """What Harbor keeps with a trial: text only, and no credential the agent was given."""

    def test_database_stays_out_of_what_is_collected(self):
        box = self.box()
        self.run_agent(self.agent(box, inner="openai", extra_env={"OPENAI_API_KEY": KEY}), box)
        self.assertEqual(["roguescientist.jsonl", "roguescientist.stderr.txt"], box.kept())
        database = box.home / ".roguescientist-bench" / "roguescientist.db"
        self.assertIn(KEY.encode(), database.read_bytes())  # the stand-in wrote it where Rogue Scientist was told to keep its files
        self.assertIn(f"ROGUESCIENTIST_HOME: {database.parent}\n", box.bun_log())
        for name in box.kept():  # Harbor skips a file with a zero byte in its first 8192 when it removes credentials
            self.assertNotIn(0, (box.collected / name).read_bytes()[:8192], name)

    def test_transcript_and_stderr_are_collected(self):
        box = self.box()
        self.run_agent(self.agent(box, inner="sim"), box)
        self.assertEqual('{"type":"assistant","text":"working on it"}\n{"type":"result","reason":"completed"}\n', (box.collected / "roguescientist.jsonl").read_text())
        self.assertEqual("a line on stderr\n", (box.collected / "roguescientist.stderr.txt").read_text())
        # through the launcher (bun takes no .env or bunfig.toml from the task's directory), and the task behind "--"
        self.assertIn("argv: <--no-env-file> <--config=/dev/null> <" + str(box.home) + "/roguescientist-app/src/main.tsx> <run> <--agent> <sim> <--allow-all> <--json> <--> <do the task>\n", box.bun_log())

    def test_config_reaches_roguescientist_as_written(self):
        adapter.UNATTENDED_HINT = 'Use 100% of the time.\nSay "done" and print C:\\temp, then %s and \\n.'
        box = self.box()
        self.run_agent(self.agent(box, inner="sim"), box)
        self.assertEqual("limits:\n  max_turn_minutes: 0\ninstructions: " + json.dumps(adapter.UNATTENDED_HINT) + "\n", (box.root / "bun.config.yaml").read_text())

    def test_key_the_agent_printed_is_removed_from_what_is_collected(self):
        box = self.box()
        box.env["STUB"] = "print-key"
        agent = self.agent(box, inner="openai", extra_env={"OPENAI_API_KEY": KEY})
        self.run_agent(agent, box)
        before = {name: (box.collected / name).read_bytes() for name in box.kept()}
        self.assertEqual([1, 2], [before[name].count(KEY.encode()) for name in ("roguescientist.jsonl", "roguescientist.stderr.txt")])
        agent.populate_context_post_run(None)
        for name, was in before.items():
            self.assertEqual(was.replace(KEY.encode(), MASKED_KEY.encode()), (box.collected / name).read_bytes(), name)
        self.assertEqual(2, len(self.warnings(agent)))
        self.assertIn(f"replaced with [removed] in 1 place(s) in {box.collected / 'roguescientist.jsonl'}", self.warnings(agent)[0])
        self.assertIn(f"replaced with [removed] in 2 place(s) in {box.collected / 'roguescientist.stderr.txt'}", self.warnings(agent)[1])
        self.assertNotIn(KEY, "".join(self.warnings(agent)))

    def test_key_is_not_in_the_error_of_a_run_that_failed(self):
        box = self.box()
        box.env["STUB"] = "print-key fail"
        with self.assertRaises(NonZeroAgentExitCodeError) as raised:
            self.run_agent(self.agent(box, inner="openai", extra_env={"OPENAI_API_KEY": KEY}), box)
        self.assertIn("(exit 3)", str(raised.exception))
        self.assertIn("OPENAI_API_KEY=[removed]", str(raised.exception))
        self.assertIn("env: [removed] and again [removed]", str(raised.exception))
        self.assertNotIn(KEY, str(raised.exception))

    def test_nothing_is_touched_when_no_credential_was_printed(self):
        box = self.box()
        agent = self.agent(box, inner="openai", extra_env={"OPENAI_API_KEY": KEY})
        self.run_agent(agent, box)
        before = {name: (box.collected / name).stat().st_mtime_ns for name in box.kept()}
        agent.populate_context_post_run(None)
        self.assertEqual(before, {name: (box.collected / name).stat().st_mtime_ns for name in box.kept()})
        self.assertEqual([], agent.logged)

    def test_short_values_are_not_treated_as_credentials(self):
        box = self.box()
        agent = self.agent(box, inner="sim")
        box.collected.mkdir()
        (box.collected / "roguescientist.jsonl").write_text("true and chatgpt stay, " + KEY + " goes\n")
        agent._handed = {"true", "chatgpt", KEY}
        agent.populate_context_post_run(None)
        self.assertEqual("true and chatgpt stay, " + MASKED_KEY + " goes\n", (box.collected / "roguescientist.jsonl").read_text())

    def left_by_a_task(self, box: Box):
        """What a task container can leave in the folder Harbor collects: files, a folder, links that lead out of it, a pipe."""
        (box.root / "outside").mkdir()
        (box.root / "outside" / "secret.txt").write_text(KEY)
        (box.root / "outside.txt").write_text(KEY)
        (box.collected / "sub").mkdir(parents=True)
        (box.collected / "roguescientist.jsonl").write_text(f"a {KEY} b\n")
        (box.collected / "sub" / "inner.txt").write_text(f"{KEY}\n")
        (box.collected / "link-to-file").symlink_to(box.root / "outside.txt")
        (box.collected / "link-to-folder").symlink_to(box.root / "outside")
        os.mkfifo(box.collected / "pipe")

    def assert_only_the_collected_files_changed(self, box: Box):
        self.assertEqual(f"a {MASKED_KEY} b\n", (box.collected / "roguescientist.jsonl").read_text())
        self.assertEqual(f"{MASKED_KEY}\n", (box.collected / "sub" / "inner.txt").read_text())
        self.assertEqual(KEY, (box.root / "outside.txt").read_text(), "a file outside the collected folder was changed through a link")
        self.assertEqual(KEY, (box.root / "outside" / "secret.txt").read_text(), "a file outside the collected folder was changed through a link")

    def test_links_that_lead_out_of_what_is_collected_are_never_followed(self):
        box = self.box()
        agent = self.agent(box, inner="sim")
        self.left_by_a_task(box)
        agent._handed = {KEY}
        agent.populate_context_post_run(None)
        self.assert_only_the_collected_files_changed(box)
        self.assertEqual([str(box.collected / "roguescientist.jsonl"), str(box.collected / "sub" / "inner.txt")], [message.split(" in ")[-1].rstrip(".") for message in self.warnings(agent)])

    def test_walk_for_a_system_without_open_folders_follows_no_link_either(self):
        box = self.box()
        self.left_by_a_task(box)
        seen = {str(path.relative_to(box.collected)): adapter.redact(name, [KEY.encode()], folder) for path, name, folder in adapter.collected(box.collected, walk=None)}
        self.assertEqual({"roguescientist.jsonl": 1, "link-to-file": 0, "link-to-folder": 0, "pipe": 0, "sub": 0, "sub/inner.txt": 1}, seen)
        self.assert_only_the_collected_files_changed(box)

    def test_file_exchanged_for_a_link_after_it_was_looked_at_is_not_followed(self):
        box = self.box()
        outside = box.root / "outside.txt"
        outside.write_text(KEY)
        box.collected.mkdir()
        (box.collected / "roguescientist.jsonl").symlink_to(outside)
        agent = self.agent(box, inner="sim")
        agent._handed = {KEY}
        with unittest.mock.patch.object(adapter.stat, "S_ISREG", return_value=True):  # as if it still was a regular file when looked at
            with self.assertRaises(OSError):
                adapter.redact(box.collected / "roguescientist.jsonl", [KEY.encode()])
            agent.populate_context_post_run(None)  # said, not raised
        self.assertEqual(KEY, outside.read_text())
        self.assertEqual(1, len(self.warnings(agent)))
        self.assertIn(f"Could not check {box.collected / 'roguescientist.jsonl'} for a credential the agent was given", self.warnings(agent)[0])

    def test_nothing_collected_is_not_an_error(self):
        box = self.box()
        agent = self.agent(box, inner="sim")
        agent._handed = {KEY}
        agent.populate_context_post_run(None)
        self.assertEqual([], agent.logged)
        self.assertFalse(box.collected.exists())

    def test_places_are_found_in_text_and_in_bytes_and_joined_where_they_overlap(self):
        self.assertEqual([[2, 8], [10, 13]], adapter.places("..abcdef..abc..", ["abc", "abcd", "cdef"]))
        self.assertEqual([[2, 8], [10, 13]], adapter.places(b"..abcdef..abc..", [b"abc", b"abcd", b"cdef"]))
        self.assertEqual([[0, 3], [3, 6]], adapter.places("abcabc", ["abc"]))
        self.assertEqual([], adapter.places("a.b*c", ["a.b.c", ".*"]))  # a secret is text to find, never a pattern

    def test_redact_masks_in_place_and_keeps_the_size(self):
        path = self.box().root / "any.bin"
        path.write_bytes(b"\0\xff start SECRET-NUMBER-ONE mid SECRET-NUMBER-ONE-AND-MORE end SECRET-NUMBER-ONE\n")
        self.assertEqual(3, adapter.redact(path, [b"SECRET-NUMBER-ONE", b"SECRET-NUMBER-ONE-AND-MORE"]))
        self.assertEqual(b"\0\xff start [removed]******** mid [removed]***************** end [removed]********\n", path.read_bytes())
        self.assertEqual(0, adapter.redact(path, [b"SECRET-NUMBER-ONE"]))

class Packages(Case):
    """What the adapter does when the container's package manager cannot install what it asks for."""

    WANTED, INSTALL = ("curl", "bash", "git", "unzip"), "apt-get install -y --no-remove -o Acquire::Retries=2"

    def ensure(self, box: Box, wanted=WANTED, optional=("git",)):
        agent = self.agent(box, inner="sim")
        asyncio.run(agent._packages(box, wanted, optional))
        return agent

    def test_installed_in_one_command_as_harbor_does_when_that_works(self):
        box = self.box()
        box.packages()
        agent = self.ensure(box)
        self.assertEqual(["apt-get update", "apt-get install -y curl git unzip"], box.apt())
        self.assertEqual([True, True, True], box.has("curl", "git", "unzip"))
        self.assertEqual([], self.warnings(agent) + self.errors(agent))

    def test_when_the_one_command_fails_each_missing_package_is_tried_alone_and_then_from_the_release(self):
        box = self.box()
        box.packages(curl="suite", unzip="suite", git="never")  # as in an image of Debian 11 today
        agent = self.ensure(box)
        self.assertEqual([True, True, False], box.has("curl", "unzip", "git"))
        self.assertEqual([
            "apt-get update", "apt-get install -y curl git unzip", "apt-get update",
            f"{self.INSTALL} curl", f"{self.INSTALL} -t bullseye curl",
            f"{self.INSTALL} git", f"{self.INSTALL} -t bullseye git", f"{self.INSTALL} --no-install-recommends -t bullseye git",
            f"{self.INSTALL} unzip", f"{self.INSTALL} -t bullseye unzip",
        ], box.apt())
        self.assertEqual(["Could not install git in the task container. The run goes on without: Rogue Scientist does not need it, but the agent will not find it there either."], self.warnings(agent))

    def test_package_the_run_needs_and_cannot_get_stops_it_with_harbors_own_error(self):
        box = self.box()
        box.packages(unzip="never")
        with self.assertRaises(NonZeroAgentExitCodeError) as raised:
            self.ensure(box)
        self.assertIn("Command failed (exit 100): apt-get update && apt-get install -y curl git unzip", str(raised.exception))
        self.assertEqual([True, True, False], box.has("curl", "git", "unzip"))  # what could be had was installed all the same

    def test_what_is_already_there_is_never_asked_for(self):
        box = self.box()
        box.packages(unzip="suite")
        (box.root / "bin" / "curl").write_text("#!/bin/sh\n")
        (box.root / "bin" / "curl").chmod(0o755)
        self.ensure(box)
        self.assertEqual([True, True], box.has("git", "unzip"))
        self.assertEqual([], [line for line in box.apt() if "curl" in line or "bash" in line])
        self.assertEqual(f"{self.INSTALL} git", box.apt()[3])  # git could be had the plain way once it was asked for alone

    def test_without_a_release_name_nothing_is_asked_for_from_a_suite(self):
        box = self.box()
        box.packages(release=None, unzip="suite")
        with self.assertRaises(NonZeroAgentExitCodeError):
            self.ensure(box)
        self.assertEqual([], [line for line in box.apt() if " -t " in line])

    def test_nothing_is_removed_or_downgraded_to_get_a_package_in(self):
        box = self.box()
        box.packages(curl="suite")
        self.ensure(box)
        later = box.apt()[3:]
        self.assertTrue(later and all("--no-remove" in line and "--allow-downgrades" not in line for line in later), later)


@unittest.skipUnless(os.environ.get("ROGUESCIENTIST_TEST_BUN"), "set ROGUESCIENTIST_TEST_BUN to the bun program to run Rogue Scientist itself (bun test does)")
class RealRogueScientist(Case):
    """The command the adapter sends, run with Rogue Scientist itself and its scripted stand-in agent."""

    def test_command_runs_roguescientist_and_only_text_is_collected(self):
        box = self.box(bun=os.environ["ROGUESCIENTIST_TEST_BUN"])
        box.env["ROGUESCIENTIST_SIM_SPEED"] = "200"
        self.run_agent(self.agent(box, inner="sim"), box)
        lines = [json.loads(line) for line in (box.collected / "roguescientist.jsonl").read_text().splitlines()]
        self.assertEqual(("result", "completed", "sim"), (lines[-1]["type"], lines[-1]["reason"], lines[-1]["provider"]))
        self.assertEqual("", (box.collected / "roguescientist.stderr.txt").read_text())
        self.assertEqual(["roguescientist.jsonl", "roguescientist.stderr.txt"], box.kept())
        state = box.home / ".roguescientist-bench"
        self.assertTrue((state / "roguescientist.db").read_bytes().startswith(b"SQLite format 3\0"))
        self.assertEqual("limits:\n  max_turn_minutes: 0\ninstructions: " + json.dumps(adapter.UNATTENDED_HINT) + "\n", (state / "config.yaml").read_text())

    def test_files_of_the_task_do_not_configure_the_program_that_runs_roguescientist(self):
        # a task's directory can hold anything; started there directly, bun would load the script this bunfig.toml names
        box = self.box(bun=os.environ["ROGUESCIENTIST_TEST_BUN"])
        box.env["ROGUESCIENTIST_SIM_SPEED"] = "200"
        (box.work / "bunfig.toml").write_text('preload = ["./loaded-by-bun.ts"]\n')
        (box.work / "loaded-by-bun.ts").write_text('require("node:fs").writeFileSync(process.env.BOX + "/loaded-by-bun", "yes"); process.exit(7)\n')
        (box.work / ".env").write_text("ROGUESCIENTIST_HOME=/nonexistent/from-the-task\n")
        self.run_agent(self.agent(box, inner="sim"), box)
        self.assertFalse((box.root / "loaded-by-bun").exists())
        lines = [json.loads(line) for line in (box.collected / "roguescientist.jsonl").read_text().splitlines()]
        self.assertEqual(("result", "completed"), (lines[-1]["type"], lines[-1]["reason"]))
        self.assertTrue((box.home / ".roguescientist-bench" / "roguescientist.db").exists())  # its own home, not the one the task's .env names

    def test_task_text_that_starts_with_a_dash_is_the_task_and_not_an_option(self):
        box = self.box(bun=os.environ["ROGUESCIENTIST_TEST_BUN"])
        box.env["ROGUESCIENTIST_SIM_SPEED"] = "200"
        asyncio.run(self.agent(box, inner="sim").run("--version of the parser is wrong: fix it", box, None))
        lines = [json.loads(line) for line in (box.collected / "roguescientist.jsonl").read_text().splitlines()]
        self.assertEqual(("result", "completed"), (lines[-1]["type"], lines[-1]["reason"]))
        self.assertIn("--version of the parser is wrong: fix it", json.dumps(lines))


def names() -> list[str]:
    return [f"{group.__name__}.{name}" for group in (ModelAccess, Shipped, Collected, Packages, RealRogueScientist) for name in unittest.TestLoader().getTestCaseNames(group)]


def report() -> dict:
    """Run everything; for each check None, or what went wrong (a skip says why)."""
    class Result(unittest.TestResult):
        def __init__(self):
            super().__init__()
            self.outcome = {}
        def name(self, test):
            return f"{type(test).__name__}.{test._testMethodName}"
        def addSuccess(self, test):
            self.outcome[self.name(test)] = None
        def addFailure(self, test, err):
            self.outcome[self.name(test)] = self._exc_info_to_string(err, test)
        addError = addFailure
        def addSkip(self, test, reason):
            self.outcome[self.name(test)] = f"skipped: {reason}"
    result = Result()
    unittest.TestLoader().loadTestsFromNames(names(), sys.modules[__name__]).run(result)
    return result.outcome


if __name__ == "__main__":
    if sys.argv[1:] == ["--list"]:
        print("\n".join(names()))
    elif sys.argv[1:] == ["--json"]:
        print(json.dumps(report()))
    else:
        unittest.main(verbosity=2)
