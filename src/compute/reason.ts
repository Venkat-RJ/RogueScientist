/**
 * Why a job failed, in one line. A row that says "failed in 0s" and no more left the person asking whether the
 * machines were broken (2026-12-08): seven jobs had failed, each on its own program (a module its Python did not
 * have, a program that is not on this computer), and the reason stood in each job's log, one click away.
 *
 * Rogue Scientist's own word is the reason where it has one ("... is not a program on this computer"). Where all it knows
 * is the exit code, the reason is the last thing the program wrote: the closing line of a Python traceback, the
 * last line of a compiler. It is the program's line, word for word, and nothing is read into it.
 */
import { basename, isAbsolute, relative } from "node:path"
import type { ComputeJob } from "./types"

const EXIT_ONLY = /^Command exited with code \d+\.$/
/** Lines Rogue Scientist writes into a job's log itself: they say where the job ran, not why it ended. */
const OWN = [/^Starting .+ on .+\.$/, /^Checking the existing job after /, /^That machine has (only|none of) /, /^This job named inputs, so it runs in a copy /, / not in that copy: taken from the project directory/, /^Jobs of this project that ended well on this computer were started with /]

export function failureReason(error: string | undefined, log: string): string | undefined {
  const said = (text: string) => text.replace(/\s+/g, " ").trim()
  if (error && !EXIT_ONLY.test(error.trim())) return said(error)
  // what follows "Could not retrieve requested artifacts:" is Rogue Scientist's list of outputs that were not written, a
  // consequence and not the cause: a script that ended on "unbound variable" was shown as "sides.json: the job did
  // not write this file" (a live run, 2026-12-08)
  const whole = log.split("\n"), outputs = whole.findLastIndex(line => line.trim() === "Could not retrieve requested artifacts:")
  const last = (outputs < 0 ? whole : whole.slice(0, outputs)).map(said).filter(line => line && line !== error?.trim() && !OWN.some(own => own.test(line))).at(-1)
  // Exit 137 is a kill (128 and signal 9): by the system, by Docker for a container's memory, or by a person. The
  // last line the program wrote was before it, and says nothing of why: a container's kill on a benchmark night
  // read as "used about 0.0 of the 15 processor cores" (2026-12-15).
  const killed = error ? /^Command exited with code (137|9)\.$/.exec(error.trim()) : null
  if (killed) return `Killed (exit ${killed[1]}): something outside the program ended it, the system or Docker, most often for its memory${last ? `. The last line it wrote before: ${last}` : ", before it wrote anything."}`
  return last ?? (error ? `${said(error).replace(/\.$/, "")}, and the program wrote nothing.` : undefined)
}

/** The program a command starts, as the project names it. Nothing for a shell: what it starts is inside its text. */
export function programOf(argv: string[], project: string): string | undefined {
  let words = argv
  if (basename(words[0] ?? "") === "env") { words = words.slice(1); while (words[0] && (words[0].startsWith("-") || words[0].includes("="))) words = words.slice(1) }
  const word = words[0]
  if (!word || ["sh", "bash", "zsh", "dash", "fish"].includes(basename(word))) return undefined
  return isAbsolute(word) && word.startsWith(project + "/") ? relative(project, word) : word
}

/**
 * What a failed job on this computer is told about the jobs that ended well. A project came to have two Pythons,
 * this Mac's own with the packages and a new environment without them, and one path after another started a script
 * with the one that could not run it: four failed jobs of seven in a live run (2026-12-08), each with a different
 * last line. Which programs the project's jobs ran well with is in the record, and it is said as that, a count per
 * program. Nothing when there is no program beside this job's own to name.
 */
export function endedWellWith(failed: ComputeJob, jobs: ComputeJob[]): string | undefined {
  const own = programOf(failed.argv, failed.project), counts = new Map<string, number>()
  for (const job of jobs) {
    if (job.id === failed.id || job.status !== "completed" || job.provider !== "local" || job.project !== failed.project) continue
    const program = programOf(job.argv, job.project)
    if (program) counts.set(program, (counts.get(program) ?? 0) + 1)
  }
  if (![...counts.keys()].some(program => program !== own)) return undefined
  const list = [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 4).map(([program, n]) => `${program} (${n === 1 ? "1 job" : `${n} jobs`})`)
  return `Jobs of this project that ended well on this computer were started with ${list.join(", ")}.${own ? ` This one was started with ${own}.` : ""}`
}
