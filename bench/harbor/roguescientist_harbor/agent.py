"""Run a benchmark through Rogue Scientist using a provider API key or the scripted test model."""

from __future__ import annotations

import json
import os
import re
import shlex
import stat
import tarfile
import tempfile
from pathlib import Path
from typing import override

from harbor.agents.installed.base import BaseInstalledAgent, with_prompt_template
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

# A benchmark must measure one version of Rogue Scientist. bench/run.sh exports a snapshot of a commit and points
# ROGUESCIENTIST_BENCH_SOURCE at it, so edits made to the working tree during a long run never reach a trial.
REPO = Path(os.environ.get("ROGUESCIENTIST_BENCH_SOURCE") or Path(__file__).resolve().parents[3])
# The same for every task and every inner agent: it describes the situation, not any task. Rogue Scientist passes it on
# through its ordinary `instructions` setting. Turn it off with --ak unattended_hint=false.
UNATTENDED_HINT = (
    "You are running unattended inside a disposable container. Nobody can answer questions or run anything for you "
    "afterwards, so make reasonable decisions and carry the task through to the end yourself. Your shell sessions and "
    "every process started from them are stopped when you finish: anything that must keep running afterwards (a server, "
    "a daemon, a watcher) has to be started detached from your session, for example with nohup or setsid and its output "
    "redirected to a file, and then checked from a separate command."
)

# What goes into the container. `assets` goes whole, 752 KB of pictures: one file of it was named here, the character
# changed, the file left the repository and no task could start any more (found by a check on Terminal-Bench 4.1,
# 2026-12-15). bench/harbor/tests/test_agent.py now packs the archive, which no check did before.
SHIPPED = ["src", "bin", "package.json", "bun.lock", "tsconfig.json", "assets"]
APP = "$HOME/roguescientist-app"
# Rogue Scientist is started through its own launcher, as a person starts it. The launcher starts Bun in Rogue Scientist's directory:
# started in the task's directory, Bun would take a .env, bunfig.toml or tsconfig.json it finds there as its own.
# Through sh, so that it does not depend on the file having kept its executable bit on the way into the container.
ROGUESCIENTIST = f"sh {APP}/bin/roguescientist"
# Packages a run can do without when the container's package manager cannot provide them. Rogue Scientist itself needs none
# of these to run a task; curl and unzip are needed to install Bun, and are not on this list.
OPTIONAL_PACKAGES = ("git",)
PATHS = 'export PATH="$HOME/.bun/bin:$HOME/.local/bin:$PATH"; '
INNER = {"openai", "anthropic", "openrouter", "sim"}
# Collected with the trial, and results get shared. Only text goes here: Harbor takes the credentials it knows
# out of text files and skips binary ones, so Rogue Scientist's database must not be among them.
LOGS = "/logs/agent"
# Rogue Scientist's own directory (database, config). It stays in the container and goes away with it.
STATE = "$HOME/.roguescientist-bench"
# A value shorter than this is not treated as a credential: replacing it would also hit ordinary text.
MIN_SECRET = 12


def places(data, secrets) -> list[list[int]]:
    """Where the secrets are in data (both text, or both bytes): [start, end] of each place, end not included. Ones that overlap are one place."""
    joined: list[list[int]] = []
    for start, end in sorted((found.start(), found.end()) for secret in secrets for found in re.finditer(re.escape(secret), data)):
        if joined and start < joined[-1][1]:
            joined[-1][1] = max(joined[-1][1], end)
        else:
            joined.append([start, end])
    return joined


def collected(top: Path, walk=getattr(os, "fwalk", None)):
    """Every file under top: its path, then the name and the open folder to reach it by.

    What is under top was written from inside the task container, where a link can point at any file on this
    machine, and the container can still be running. So folders are walked without going through links, and a
    file is reached from its already open folder. Where the system has no such walk (Windows) the folder is
    None and the path itself is opened.
    """
    if walk:
        for folder, _, names, opened in walk(top):
            for name in sorted(names):
                yield Path(folder) / name, name, opened
    else:
        for path in sorted(top.rglob("*")):  # this does not go through links to folders either
            yield path, path, None


def redact(name, secrets: list[bytes], folder: int | None = None) -> int:
    """Overwrite each place a secret is in a file with a mask of the same length; returns how many places.

    In place and without changing the size: after a time limit the run in the container can still be appending
    to the file, so it is never truncated or replaced. Only a regular file is touched, never a link to one, and
    it is read and written through one opening, so that it cannot be exchanged for another file in between.
    """
    if not stat.S_ISREG(os.stat(name, dir_fd=folder, follow_symlinks=False).st_mode):
        return 0
    with os.fdopen(os.open(name, os.O_RDWR | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0), dir_fd=folder), "r+b") as file:
        if not stat.S_ISREG(os.fstat(file.fileno()).st_mode):
            return 0
        found = places(file.read(), secrets)
        for start, end in found:
            file.seek(start)
            file.write(b"[removed]".ljust(end - start, b"*")[: end - start])
    return len(found)


class RogueScientistAgent(BaseInstalledAgent):
    def __init__(self, *args, inner: str = "openai", unattended_hint: bool | str = True, **kwargs):
        if inner not in INNER:
            raise ValueError(f"inner must be one of {sorted(INNER)}, got {inner!r}")
        self._inner = inner
        # --ak unattended_hint=false runs the agent with no added instructions at all
        self._hint = str(unattended_hint).lower() not in ("false", "0", "no", "off")
        if "codex_auth_json" in kwargs or "effort" in kwargs:
            raise ValueError("Select a model with a provider API key for this benchmark.")
        self._handed: set[str] = set()  # every credential value given to the agent in this run
        super().__init__(*args, **kwargs)

    @staticmethod
    @override
    def name() -> str:
        return "roguescientist"

    @override
    def get_version_command(self) -> str | None:
        return f"{PATHS}{ROGUESCIENTIST} --version"

    @override
    def parse_version(self, stdout: str) -> str:
        return (stdout.strip().splitlines() or [""])[-1].strip()

    def _bundle(self) -> Path:
        """Pack the Rogue Scientist source into one archive: a single upload, same on every backend."""
        out = Path(tempfile.mkdtemp(prefix="roguescientist-harbor-")) / "roguescientist.tgz"
        skip = (".DS_Store", "__pycache__")
        with tarfile.open(out, "w:gz") as tar:
            for rel in SHIPPED:
                src = REPO / rel
                if not src.exists():
                    raise FileNotFoundError(f"Rogue Scientist source is missing {rel} (looked in {REPO})")
                tar.add(src, arcname=rel, filter=lambda ti: None if ti.name.endswith(skip) else ti)
        return out

    async def _packages(self, environment: BaseEnvironment, wanted: tuple[str, ...], optional: tuple[str, ...] = ()) -> None:
        """System packages: first as Harbor installs them, all in one command.

        When that fails and the container has apt-get, each one that is still missing is tried on its own, and then
        from the release's own suite. An image of a release that is no longer maintained can name updates its mirror
        no longer holds (Debian 11 does, since it reached its end of life), and then nothing in the one command is
        installed although most of it could be. Nothing is removed or downgraded to get a package in.
        What is still missing afterwards stops the run with Harbor's own error, unless it is in `optional`.
        """
        try:
            await self.ensure_system_dependencies(environment, wanted)
            return
        except Exception as exc:
            failed = exc
        specs = {name: self.SYSTEM_PACKAGES[name] for name in dict.fromkeys(wanted)}

        def there(name: str) -> str:
            return " && ".join(f"command -v {shlex.quote(command)} >/dev/null 2>&1" for command in specs[name].commands) or "false"

        steps = [
            f'{{ {there(name)}; }} || $get {shlex.quote(package)} >/dev/null 2>&1 || '
            f'{{ [ -n "$suite" ] && {{ $get -t "$suite" {shlex.quote(package)} >/dev/null 2>&1 || $get --no-install-recommends -t "$suite" {shlex.quote(package)} >/dev/null 2>&1; }}; }} || true'
            for name in specs for package in specs[name].packages.get("apt-get", ())
        ]
        try:
            await self.exec_as_root(
                environment,
                command=(
                    "command -v apt-get >/dev/null 2>&1 || exit 0; "
                    'suite="$(. /etc/os-release 2>/dev/null; printf %s "${VERSION_CODENAME:-}")"; '
                    'get="apt-get install -y --no-remove -o Acquire::Retries=2"; '
                    "apt-get update >/dev/null 2>&1 || true; " + "; ".join(steps)
                ),
                env={"DEBIAN_FRONTEND": "noninteractive"},
            )
        except Exception:
            pass  # what counts is what is there now, which is asked next
        asked = await self.exec_as_root(environment, command="; ".join(f"{{ {there(name)}; }} || echo ROGUESCIENTIST_MISSING {name}" for name in specs))
        missing = re.findall(r"^ROGUESCIENTIST_MISSING (\S+)\r?$", asked.stdout or "", re.MULTILINE)
        if any(name not in optional for name in missing):
            raise failed
        if missing:
            self.logger.warning(f"Could not install {', '.join(missing)} in the task container. The run goes on without: Rogue Scientist does not need it, but the agent will not find it there either.")

    @override
    async def install(self, environment: BaseEnvironment) -> None:
        await self._packages(environment, ("curl", "bash", "git", "unzip"), OPTIONAL_PACKAGES)
        await environment.upload_file(self._bundle(), "/tmp/roguescientist.tgz")
        await self.exec_as_agent(
            environment,
            command=(
                "set -euo pipefail; "
                "command -v bun >/dev/null 2>&1 || [ -x \"$HOME/.bun/bin/bun\" ] || curl -fsSL https://bun.sh/install | bash; "
                f"{PATHS}"
                f"mkdir -p {APP} && tar -xzf /tmp/roguescientist.tgz -C {APP} && cd {APP} && "
                "bun install --production --frozen-lockfile 2>&1 | tail -3 && "
                f"{ROGUESCIENTIST} --version"
            ),
        )
    def _credentials(self) -> dict[str, str]:
        """Only what was handed to Harbor for this run. A missing sign-in fails loudly here, not mid-task."""
        if self._inner == "sim":
            return {}
        names = ({"openai": "OPENAI_API_KEY", "anthropic": "ANTHROPIC_API_KEY", "openrouter": "OPENROUTER_API_KEY"}[self._inner],)
        found = {n: v for n in names if (v := (self._get_env(n) or "").strip())}
        if not found:
            raise ValueError(
                f"Rogue Scientist's inner agent '{self._inner}' needs one of {', '.join(names)}. "
                "Pass it with --ae NAME=value or --env-file. For a run with no model, use --ak inner=sim."
            )
        return found

    def _secrets(self) -> list[str]:
        return sorted(value for value in self._handed if len(value) >= MIN_SECRET)

    def _without_secrets(self, text: str) -> str:
        for start, end in reversed(places(text, self._secrets())):
            text = text[:start] + "[removed]" + text[end:]
        return text

    @override
    def populate_context_post_run(self, context: AgentContext) -> None:
        # Rogue Scientist prints the provider's own token report in roguescientist.jsonl; nothing is estimated here.
        # Harbor calls this once the trial's files are on this machine, however the run ended. An agent can print
        # its own credential (env, or the sign-in file), and Harbor knows only the ones passed with --ae and none
        # from a sign-in file, so what this adapter handed over is removed here from what it collected.
        # Whatever goes wrong here is said and not raised: Harbor is finishing the trial when it calls this.
        secrets = [value.encode("utf-8", "surrogateescape") for value in self._secrets()]
        try:
            for path, name, folder in collected(self.logs_dir) if secrets and self.logs_dir.is_dir() else []:
                try:
                    if count := redact(name, secrets, folder):
                        self.logger.warning(f"What the run printed held a value from the credentials the agent was given. It was replaced with [removed] in {count} place(s) in {path}.")
                except OSError as exc:
                    self.logger.warning(f"Could not check {path} for a credential the agent was given ({exc}). Look at it before you share the results.")
        except OSError as exc:
            self.logger.warning(f"Could not look through {self.logs_dir} for a credential the agent was given ({exc}). Look at its files before you share the results.")

    @override
    @with_prompt_template
    async def run(self, instruction: str, environment: BaseEnvironment, context: AgentContext) -> None:
        credentials = self._credentials()
        self._handed = set(credentials.values())
        env = {
            **credentials,
            "ROGUESCIENTIST_SANDBOX": "1",            # required by --allow-all: there is nobody to ask in a task container
            "ROGUESCIENTIST_DISCOVERY": "off",
            "IS_SANDBOX": "1",
            **({"ROGUESCIENTIST_SIM": "1"} if self._inner == "sim" else {}),
        }
        model = (self.model_name or "").removeprefix(self._inner + "/") if self._inner != "openrouter" else (self.model_name or "")
        flags = f"--agent {self._inner} --allow-all --json" + (f" --model {shlex.quote(model)}" if model and self._inner != "sim" else "")
        config = "limits:\n  max_turn_minutes: 0\n"
        if self._hint:
            config += "instructions: " + json.dumps(UNATTENDED_HINT) + "\n"
        command = (
            "set -o pipefail; "
            f"{PATHS}"
            f'export ROGUESCIENTIST_HOME="{STATE}"; mkdir -p {LOGS} "$ROGUESCIENTIST_HOME" && '
            # the benchmark sets its own time limit per task; Rogue Scientist's 30 minute default must not cut in first.
            # '%s' so that the text arrives as written, whatever it contains.
            f"printf '%s' {shlex.quote(config)} > \"$ROGUESCIENTIST_HOME/config.yaml\" && "
            # "--": a task's text is never read as an option, whatever it starts with
            f"{ROGUESCIENTIST} run {flags} -- {shlex.quote(instruction)} "
            f"2> >(tee {LOGS}/roguescientist.stderr.txt >&2) | tee {LOGS}/roguescientist.jsonl"
        )
        try:
            await self.exec_as_agent(environment, command=command, env=env)
        except Exception as exc:
            # Harbor keeps the error with the trial's results, and its text quotes part of what the command printed
            exc.args = tuple(self._without_secrets(arg) if isinstance(arg, str) else arg for arg in exc.args)
            raise
