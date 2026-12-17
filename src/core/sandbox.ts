/**
 * The fence around what an agent's programs may write. On macOS every program an agent starts through Rogue
 * Scientist (a command of its tools, a search, a job on this computer) runs under sandbox-exec: it may write in the
 * folder of its project, in Rogue Scientist's home, in the temporary folders and in the caches, and nowhere else.
 * What it reads and the network are as they are. The person chose that fence, writes fenced and the network open
 * (2026-12-15), when Rogue Scientist was compared with the harnesses of Anthropic and OpenAI: both run an agent's
 * commands in such a fence, and here a command could write anywhere the person can.
 *
 * A write outside fails as the system says it, "Operation not permitted", and the result of the command then says
 * where writes are allowed. The setting `sandbox` (ROGUESCIENTIST_SANDBOX=off, set from it at the start) turns it
 * off. Elsewhere than macOS nothing is fenced.
 *
 * A program inside the fence cannot put another fence round a program of its own ("sandbox_apply: Operation not
 * permitted"), and needs none: what it starts is inside the fence already. A fenced program is marked
 * (ROGUESCIENTIST_FENCED), so that a job an agent's command starts on this computer is not wrapped again. Rogue
 * Scientist itself may run inside a fence of someone else's (another agent's sandbox): whether a fence can be put up
 * here is tried once, and where it cannot, programs start as they are, as before the fence.
 */
import { spawnSync } from "node:child_process"
import { existsSync, realpathSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"

const SANDBOX_EXEC = "/usr/bin/sandbox-exec"
const real = (path: string) => { try { return realpathSync(path) } catch { return path } }
/** Text that may stand in a profile between quotes. */
const quoted = (path: string) => `"${path.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`

let fenceable: boolean | undefined
/** Whether sandbox-exec can put up a fence from this process: not inside another fence. Tried once. */
function canFence(): boolean {
  if (fenceable === undefined) { try { fenceable = spawnSync(SANDBOX_EXEC, ["-p", "(version 1)(allow default)", "/usr/bin/true"], { stdio: "ignore", timeout: 5000 }).status === 0 } catch { fenceable = false } }
  return fenceable
}
/** Whether agents' programs run fenced from here: on macOS, with sandbox-exec there, unless the setting turned it off or this is inside a fence already. */
export function fenced(env: NodeJS.ProcessEnv = process.env): boolean {
  return process.platform === "darwin" && env.ROGUESCIENTIST_SANDBOX !== "off" && env.ROGUESCIENTIST_FENCED !== "1" && existsSync(SANDBOX_EXEC) && canFence()
}
/** Whether this process runs inside the fence. */
export const insideFence = (env: NodeJS.ProcessEnv = process.env) => env.ROGUESCIENTIST_FENCED === "1"

/** The caches of the tools agents use, where they write by themselves: models, packages, compiled code. */
const CACHES = [".cache", "Library/Caches", ".bun/install/cache", ".npm"]
/**
 * Where a command Rogue Scientist runs for agents' compute keeps its own state, and stops at once if it cannot write.
 * Google's Colab command writes its log, settings and history in ~/.config/colab-cli (its sign-in is in the keychain,
 * not there). Fenced, it ended on "Operation not permitted" before asking Colab anything, and every agent's
 * `compute allocate` was refused as "not signed in" while the Compute pane, outside the fence, said Colab was ready
 * (a live run, 2026-12-17).
 */
const TOOL_STATE = [".config/colab-cli"]
/** The folders a fenced program may write in, for the folders of its work: each once, as the system names it. */
export function writable(dirs: string[]): string[] {
  const home = homedir()
  const own = process.env.ROGUESCIENTIST_HOME || join(home, ".roguescientist")
  return [...new Set([...dirs, own, tmpdir(), "/private/tmp", "/private/var/folders", ...[...CACHES, ...TOOL_STATE].map(c => join(home, c))].map(real))]
}

/** The profile sandbox-exec is given: everything allowed but writing, and writing allowed in `writable` and to the devices a shell uses. */
export function profile(dirs: string[]): string {
  return [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    `(allow file-write* ${writable(dirs).map(p => `(subpath ${quoted(p)})`).join(" ")} (literal "/dev/null") (literal "/dev/tty") (literal "/dev/dtracehelper") (regex #"^/dev/fd/") (regex #"^/dev/ttys"))`,
  ].join("\n")
}

/**
 * A program's command line, run inside the fence where agents' programs are fenced, and as it is otherwise. `dirs`
 * are the folders of its work, the first its working folder. sandbox-exec and env each become the program they
 * start, so the process id is the program's own, as a job's measures need.
 */
export function sandboxed(argv: string[], dirs: string[]): string[] {
  if (!fenced()) return argv
  // BSD /usr/bin/env treats any leading word containing "=" as an environment assignment rather than the executable.
  const execArgv = argv[0]?.includes("=") ? ["/bin/sh", "-c", 'exec "$@"', "--", ...argv] : argv
  return [SANDBOX_EXEC, "-p", profile(dirs), "/usr/bin/env", "ROGUESCIENTIST_FENCED=1", ...execArgv]
}

/** One line for the result of a command that was refused a write by the fence: where writes are allowed. A fact. */
export function fenceSaid(output: string, cwd: string): string | undefined {
  if (!fenced() || !/Operation not permitted/.test(output)) return undefined
  return `Rogue Scientist runs commands with writes allowed only in ${real(cwd)}, its own home, the temporary folders, the caches (~/.cache, ~/Library/Caches) and the Colab command's folder (~/.config/colab-cli): a write elsewhere is refused with "Operation not permitted".`
}

/** How the fence stands, in words for the status: where writes are allowed, or that nothing is fenced and why. */
export function fenceWords(): string {
  if (process.platform !== "darwin") return "off: agents' commands are fenced on macOS only"
  if (process.env.ROGUESCIENTIST_SANDBOX === "off") return "off: the setting sandbox is false"
  if (!existsSync(SANDBOX_EXEC)) return "off: sandbox-exec is not on this Mac"
  if (!canFence()) return "off: Rogue Scientist runs inside a sandbox of another program, which holds its commands"
  return "on: agents' commands write only in their project, Rogue Scientist's home, the temporary folders and the caches"
}
