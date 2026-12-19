import { writeSync } from "node:fs"
import { stripVTControlCharacters } from "node:util"
import { expandHome } from "../store/paths"
import { ComputeService, money } from "../compute/service"
import { colabRates } from "../compute/colab"
import { chooseMachine } from "../compute/choose"
import { briefOwed } from "../compute/before-job"
import { KAGGLE_AT_ONCE, busyBySession, coresOf, jobUsed, machineNow, nowLine, standsIdle } from "../compute/now"
import type { ComputeJob } from "../compute/types"
import { Store } from "../store/db"
import { availableParallelism } from "node:os"
import { pathNews } from "../board/memory"
import { readScoreFile } from "../board/judge"
import { lastLocalScore } from "../compute/metrics"
import { clockAt } from "../core/format"
import { asksOf, beyondCores, changeAsks, localRoom, sameMachines, changedUnheard, pathEndedKey, type PathEnded, machineOf, overRefusal, parseShare, pathNamed, readsMachines, refusal, setShare, shareJob, shareOf, sharesNow, sharesNowLines, sharesOf, shareText, shareWritten, standing, SHARE_FORM, type ShareAsk } from "../compute/share"

export const COMPUTE_HELP = `roguescientist compute <command> [options]

  resources [--cwd DIR] [--provider local|kaggle|colab|hf]               discover local, Kaggle, Colab and Hugging Face resources
  runtimes                            list the Colab machines held now or given back before
  jobs [--cwd DIR]                    list jobs, optionally filtered by project
  status ID                           show a job or lease record
  submit [options] -- COMMAND [ARGS]  start a job and return its ID
  batch --name IDEA [options] --vary KEY=A,B,C -- COMMAND {KEY}
                                      several experiments at once: one job for each value, and one table back
  wait ID [ID ...] [--seconds N]      wait up to N seconds (default 30) for every job named
  now                                 what this computer is doing right now: processors, memory, jobs running here
  mine                                the machines this path holds now, and until when
  ask "WHAT RUNS" [--seconds N]       say what is ready to run, how many at once and for about how long: the compute manager answers
  allot PATH MACHINES [--minutes N] [--say "..."]   (the compute manager) give a path machines for one piece of work, with a word to it: allot strips local:6 kaggle --minutes 40
  shares                              what each path was given, what it runs, and what was asked
  prices                              the machines Hugging Face Jobs offers and what each costs by the hour
  credit                              the Hugging Face credit on the account now, as Hugging Face reports it
  allocate --minutes N [--accelerator cpu|t4|l4|g4|h100|a100|v5e1|v6e1]
                                      take a Colab machine: with units on the account, any of these
                                      within them; with none, cpu, or t4 when one is free
  logs ID                             read the latest 32 KiB of job output
  artifacts ID                        list retrieved files and their local paths
  stop ID                             request job cancellation
  recover ID                          restart monitoring and reconcile with the provider
  release ID                          request release of a Colab lease
  connect                             sign in to Google Colab in a terminal

Every command except connect accepts --json. Submit accepts --cwd DIR,
--name NAME, --needs cpu|gpu (default cpu), repeatable --input PATH
and --output PATH, --minutes N, and --operation-id NAME (a name of yours for this
submission: sent again with the same name and the same request it is the same job and
nothing runs twice; a job you mean to run again gets a new name). Rogue Scientist chooses the machine: say what the job
needs with --needs and --minutes, and Rogue Scientist prints which machine it chose and why.
Give --runtime local|kaggle|LEASE_ID when the person named a machine, or when the plan of the
work gives this job one (the agent leading research plans who runs where). Use project-relative paths for inputs and
outputs. For staged jobs, the command starts in a directory with the inputs.
A job on Hugging Face (--runtime hf --flavor NAME --image IMAGE --minutes N) is paid by the minute from the
account's prepaid credit, and is taken only on an account that pays that way: Rogue Scientist says what the job can
cost at most. Its inputs and outputs travel with it, and the image needs Python 3.
A job on Kaggle (--runtime kaggle) is free and runs apart from this computer: it takes up to 1 GB of
inputs, has no network, gets a GPU with --needs gpu, starts in minutes and has 10 minutes unless
--minutes says more. It suits a long search that should not hold this computer.
Data that Kaggle holds already is attached there, not sent: --competition NAME gives the job that
competition's own files (the person must have joined it on kaggle.com), --dataset OWNER/NAME a dataset.
Both can be given more than once. The files are under /kaggle/input, and the job's log begins with
where each one is.
For scored attempts, pass --decision PLAN.json. Before running, record session (lead ID),
helpers (participating helper IDs or []), modelReason, machineReason, baseline (completed
job ID in this project), and direction ("min" or "max"). Emit the same local score metric
as the baseline. Status JSON and the job's Decision view retain the choice and result.
Write live JSON Lines metrics to ROGUESCIENTIST_METRICS_FILE and put files to retrieve
in ROGUESCIENTIST_ARTIFACT_DIR. ROGUESCIENTIST_JOB_ID is the job's own id. A Colab machine is taken with allocate. On an account
with compute units it uses them: what it uses an hour is measured as it comes, and one that does not fit
the units free beside the machines held now is given back at once.

Wait returns 0 for completed, 1 for failed, cancelled or disconnected, and 3
when the wait expires and the job is still queued or running. With several IDs
it waits for all of them: 0 when every job completed, 3 when one still runs.

Waiting is what research costs. Attempts that do not need each other's result
can run at the same time: submit them one after another without waiting, then
wait for all of them at once and compare. How many to start together is yours
to decide each time, from what each attempt needs and from what this computer
is doing then. Every submit says what it is doing, and so does compute now.
One at a time is right when an attempt builds on the result of the one before.
Batch is the short way to run them together. It takes the options of submit and starts one job for each
experiment, all at once, waits for them (--seconds N, 600 unless you say) and prints one table: each
experiment, how it ended, how long it ran, and its score. --vary KEY=A,B,C runs the command once for each
value, written where {KEY} stands in it; several --vary run every combination. Different commands are
separated by ::: after the --. An experiment gives its score by appending {"score": N} as a line to the
file named in ROGUESCIENTIST_METRICS_FILE; without one the table shows the last line it printed. --name says in
a few words what idea these experiments try, and is how the person follows them.
  roguescientist compute batch --name "band widths" --runtime local --vary width=1.2,1.4,1.6,1.8 -- python3 band.py --width {width}
  roguescientist compute batch --name "three constructions" --runtime local -- python3 a.py ::: python3 b.py ::: python3 c.py
Stop and release return 3 while provider confirmation is pending.
`

const commandOptions = {
  resources: ["cwd", "provider"], runtimes: [], jobs: ["cwd"], status: [],
  submit: ["operation-id", "cwd", "name", "runtime", "needs", "input", "output", "minutes", "decision", "flavor", "image", "competition", "dataset", "as"],
  batch: ["cwd", "name", "runtime", "needs", "input", "output", "minutes", "competition", "dataset", "as", "vary", "seconds"],
  mine: ["as"], ask: ["as", "seconds"], allot: ["as", "minutes", "say"], shares: ["as"],
  allocate: ["cwd", "accelerator", "minutes", "as"], prices: [], credit: [],
  wait: ["seconds"], now: [], logs: [], artifacts: [], stop: [], recover: [], release: [], connect: [],
} satisfies Record<string, string[]>
type Command = keyof typeof commandOptions
const requiresId = new Set<Command>(["status", "wait", "logs", "artifacts", "stop", "recover", "release"])

class InvalidCommand extends Error {}

/**
 * The experiments of a batch, from what follows the --: each command (they are separated by :::), once for every
 * combination of the values of --vary KEY=A,B,C, written where {KEY} stands in it. Each has a short label: what it
 * varies, and a letter where the commands differ.
 */
export function batchVariants(argv: string[], vary: string[]): Array<{ label: string; argv: string[] }> {
  const commands: string[][] = [[]]
  for (const arg of argv) { if (arg === ":::") commands.push([]); else commands[commands.length - 1]!.push(arg) }
  if (commands.some(c => !c.length)) throw new InvalidCommand("A command is missing before or after a :::.")
  const keys = vary.map(v => {
    const at = v.indexOf("="), key = v.slice(0, Math.max(0, at)).trim(), values = v.slice(at + 1).split(",").map(x => x.trim()).filter(Boolean)
    if (at < 1 || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key) || !values.length) throw new InvalidCommand(`--vary is written KEY=A,B,C, and "${v}" is not.`)
    if (!commands.some(c => c.some(arg => arg.includes(`{${key}}`)))) throw new InvalidCommand(`No {${key}} stands in the command: write {${key}} where each value of it goes.`)
    return { key, values }
  })
  let combos: Array<Array<[string, string]>> = [[]]
  for (const k of keys) combos = combos.flatMap(c => k.values.map(v => [...c, [k.key, v] as [string, string]]))
  const out = commands.flatMap((command, i) => combos.map(combo => ({
    label: [commands.length > 1 ? "abcdefghijklmnopqrstuvwxyz"[i] ?? String(i + 1) : "", ...combo.map(([k, v]) => `${k}=${v}`)].filter(Boolean).join(" "),
    argv: command.map(arg => combo.reduce((text, [k, v]) => text.split(`{${k}}`).join(v), arg)),
  })))
  if (out.length < 2) throw new InvalidCommand("A batch is several experiments at once: give --vary KEY=A,B,C, or several commands separated by :::. One experiment is roguescientist compute submit.")
  return out
}

export interface BatchRow { label: string; id: string; status: string; seconds?: number; score?: number; last?: string }
/** The experiments of a batch in the order they are read: the best score first where the way that is better is known, then those with none. */
export function batchRows(rows: BatchRow[], goal?: "min" | "max"): BatchRow[] {
  const scored = rows.filter(r => r.score !== undefined), rest = rows.filter(r => r.score === undefined)
  if (goal) scored.sort((a, b) => (goal === "min" ? a.score! - b.score! : b.score! - a.score!))
  return [...scored, ...rest]
}
/** What a batch came to, as an agent reads it: one line of the whole, one of each experiment, and what is still to do. */
export function batchTable(idea: string, machine: string | undefined, seconds: number, rows: BatchRow[], refused: Array<{ label: string; why: string }>, goal?: "min" | "max"): string {
  const took = (s?: number) => s === undefined ? "" : s < 90 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`
  const on = machine === "local" ? "this computer" : machine === "kaggle" ? "Kaggle" : machine === "hf" ? "Hugging Face" : machine ? "Colab" : ""
  const wide = Math.max(5, ...rows.map(r => r.label.length))
  const lines = [`Batch "${idea}": ${rows.length} ${rows.length === 1 ? "experiment" : "experiments"} at once${on ? ` on ${on}` : ""}, ${took(seconds)}.`]
  for (const r of rows) lines.push(`  ${r.label.padEnd(wide)}  ${r.status.padEnd(9)}  ${took(r.seconds).padStart(10)}  ${r.score !== undefined ? `score ${r.score}` : r.last ? r.last.replace(/\s+/g, " ").slice(0, 120) : ""}\t${r.id}`.trimEnd())
  for (const r of refused) lines.push(`  ${r.label.padEnd(wide)}  not started: ${r.why}`)
  const scored = rows.filter(r => r.score !== undefined)
  if (scored.length && goal) lines.push(`Best of these: ${scored[0]!.label}, ${scored[0]!.score} (${goal === "min" ? "lower" : "higher"} is better).`)
  if (rows.length && !scored.length) lines.push('None of them gave a score: an experiment gives one by appending {"score": N} as a line to the file named in ROGUESCIENTIST_METRICS_FILE.')
  const open = rows.filter(r => r.status === "queued" || r.status === "running")
  if (open.length) lines.push(`Still at work: ${open.length}. roguescientist compute wait ${open.map(r => r.id).join(" ")} waits for ${open.length === 1 ? "it" : "them"}.`)
  if (scored.length) lines.push("These are not in the score file by themselves: append a row for each attempt you want on the Board.")
  return lines.join("\n") + "\n"
}

function parse(command: Command, args: string[]) {
  const options = new Map<string, string[]>()
  const words: string[] = []
  let json = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (arg === "--json" && command !== "connect") { json = true; continue }
    if (!arg.startsWith("-")) { words.push(arg); continue }
    const equals = arg.indexOf("=")
    const name = arg.slice(2, equals < 0 ? undefined : equals)
    if (!arg.startsWith("--") || !(commandOptions[command] as string[]).includes(name)) {
      throw new InvalidCommand(`Unknown option ${arg} for compute ${command}.`)
    }
    const value = equals < 0 ? args[++i] : arg.slice(equals + 1)
    if (!value || (equals < 0 && value.startsWith("--"))) throw new InvalidCommand(`--${name} needs a value.`)
    const existing = options.get(name) ?? []
    if (existing.length && name !== "input" && name !== "output" && name !== "competition" && name !== "dataset" && name !== "vary") throw new InvalidCommand(`--${name} takes one value.`)
    options.set(name, [...existing, value])
  }
  // an ask is the words of it, and a share names a path and its machines
  if (command === "ask" || command === "allot") {
    if (words.length < (command === "ask" ? 1 : 2)) throw new InvalidCommand(command === "ask" ? 'Say what you have ready to run and for about how long: roguescientist compute ask "6 solver runs at the same time, about 50 minutes each".' : `Name the path and its machines: roguescientist compute allot PATH MACHINES --minutes N, with ${SHARE_FORM}.`)
    return { options, id: words[0] ?? "", ids: words, json }
  }
  // wait takes every job it is to wait for
  if (command === "wait" ? !words.length : words.length !== Number(requiresId.has(command))) {
    throw new InvalidCommand(`Compute ${command} takes ${command === "wait" ? "at least one ID" : requiresId.has(command) ? "one ID" : "no positional arguments"}.`)
  }
  return { options, id: words[0] ?? "", ids: words, json }
}

/**
 * Said to a path with the machines it was given. In the first run of machines given to work that is ready (Santa,
 * 2026-12-18) a path given 12 cores started 12 programs in its own shell six seconds later; the manager read "runs
 * now no job, and has started none in the 8 min since it began" and gave 6 of them to the next path that asked.
 */
export const AS_JOBS = "Start this work as jobs (roguescientist compute batch, or submit): what you start in your own shell is not tracked as a Compute job, and machines with no jobs running look idle to the next path that asks."

function numberOption(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined
  const n = Number(value)
  if (!Number.isFinite(n) || n <= 0 || n * 60_000 >= Number.MAX_SAFE_INTEGER - Date.now()) {
    throw new InvalidCommand(`--${name} must be a positive, finite number.`)
  }
  return n
}

const safe = (s: string) => stripVTControlCharacters(s).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "")
/**
 * Written to its end before anything else happens. Left to the stream, an answer longer than a pipe holds (a list
 * of jobs as JSON, read by another program) was cut off there when the command ended first.
 */
function print(s: string) {
  const data = Buffer.from(safe(s))
  for (let at = 0; at < data.length;) {
    try { at += writeSync(1, data, at) }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === "EAGAIN") { Bun.sleepSync(2); continue } // the reader has not caught up yet
      if (code === "EPIPE") return // nobody reads any more
      throw error
    }
  }
}
/** An amount of money as a person reads it: cents where there are cents, more places where it is less than one. */
const usd = (n: number) => "$" + (n >= 0.995 || n === 0 ? n.toFixed(2) : n >= 0.01 ? n.toFixed(2) : n.toFixed(4))
/** Why a failed job failed (reason.ts), from the service once there is one. */
let whyFailed: (job: ComputeJob) => string | undefined = () => undefined
/**
 * A job in one line, and under it what went wrong. "Command exited with code 1." is all Rogue Scientist knows by itself, and
 * a job on another machine had no word at all: so the last line the program wrote stands beside it, and the one
 * that started the job reads why without asking for the log (a path asked for status, then logs, each time: a live
 * run, 2026-12-08).
 */
const jobLine = (job: ComputeJob) => {
  let why: string | undefined
  try { why = whyFailed(job) } catch { /* the line stands without it */ }
  const error = job.error?.replace(/\s+/g, " ").trim()
  const said = !why || why === error ? job.error : !error ? `The last line it wrote: ${why}` : why.startsWith(error.replace(/\.$/, "")) ? why : `${job.error} The last line it wrote: ${why}`
  return `${job.id}\t${job.status}\t${job.provider}\t${job.name}${said ? "\n" + said : ""}\n`
}

export async function runComputeCli(args: string[]): Promise<number> {
  const separator = args.indexOf("--")
  const head = separator < 0 ? args : args.slice(0, separator)
  const [word, ...rest] = head
  if (!args.length || head.some(arg => arg === "--help" || arg === "-h")) { print(COMPUTE_HELP); return 0 }
  try {
    if (word === undefined || !Object.hasOwn(commandOptions, word)) throw new InvalidCommand(`Unknown compute command ${word ?? ""}.`)
    const command = word as Command
    const commandArgs = separator < 0 ? [] : args.slice(separator + 1)
    if ((command === "submit" || command === "batch") && !commandArgs.length) throw new InvalidCommand("Provide the executable and its arguments after --.")
    if (command !== "submit" && command !== "batch" && separator >= 0) throw new InvalidCommand("Only compute submit and compute batch accept a command after --.")
    const { options, id, ids, json } = parse(command, rest)
    const opt = (name: string) => options.get(name)?.[0]
    const cwd = opt("cwd")
    const project = cwd ? expandHome(cwd) : process.cwd()
    const emit = <T>(data: T, view: (value: T) => string) => print(json ? JSON.stringify(data, null, 2) + "\n" : view(data))
    const leaseLine = (lease: ReturnType<ComputeService["runtime"]>) =>
      `${lease.id}\t${lease.status}\t${lease.accelerator}\t${new Date(lease.deadlineAt).toISOString()}${lease.error ? "\n" + lease.error : lease.unitsPerHour !== undefined ? `\nUses ${money(lease.unitsPerHour)} units an hour, measured as it came.` : ""}\n`
    const service = new ComputeService()
    whyFailed = job => service.whyFailed(job)
    // the machines that run nothing now, said where an agent reads what its jobs did: in the middle of a long turn this
    // is the one place a fact reaches it (now.ts). The machines are read as the app last found them: asking each
    // service again took two seconds of every submit and wait.
    const idle = async () => {
      try {
        const found = service.lastDiscovered()
        const says = found && standsIdle(service.listJobs(), found, await machineNow(service.listJobs()))
        if (says) process.stderr.write(safe(says) + "\n")
      } catch { /* said the next time */ }
    }
    // a share that was changed, an end of the path, and what other paths logged since the last command
    if (command !== "allot" && command !== "shares") {
      for (const line of pathNews(project, opt("as") ?? process.env.ROGUESCIENTIST_SESSION_ID, { skipShare: command === "mine" })) {
        process.stderr.write(safe(line) + "\n")
      }
    }
    switch (command) {
      case "resources": {
        // Colab's units are said as Hugging Face's credit is: what is on the account, what the machines held now hold of it, what each kind was measured to use
        const onUnits = (balance: number) => {
          let held = 0
          try { held = service.colabHeld() } catch { /* said without it */ }
          const rates = Object.entries(colabRates())
          return `${money(balance)} units are on the account${held ? `, and the Colab machines held now hold ${money(held)} of them` : ""}. Yours to take machines within them: roguescientist compute allocate --accelerator NAME --minutes N prints an ID, and submit --runtime ID sends a job to it. What a machine uses an hour is measured as it comes${rates.length ? ` (so far, in units an hour: ${rates.map(([name, rate]) => `${name} ${money(rate)}`).join(", ")})` : ""}, and one that does not fit the units free is given back at once.`
        }
        emit(await service.discover(project, opt("provider")), resources => resources.map(resource => {
          const hardware = [
            resource.cpuCount !== undefined ? `${resource.cpuCount} CPU cores` : undefined,
            resource.gpuName,
            resource.memoryBytes !== undefined ? `${(resource.memoryBytes / 2 ** 30).toFixed(1)} GiB memory` : undefined,
            resource.freeBytes !== undefined ? `${(resource.freeBytes / 2 ** 30).toFixed(1)} GiB free storage` : undefined,
            resource.balanceUnits !== undefined ? `${resource.balanceUnits} compute units` : undefined,
            resource.unitsPerHour !== undefined ? `${resource.unitsPerHour} CU/hr account rate` : undefined,
          ].filter(Boolean).join(" · ")
          const accelerators = resource.accelerators?.map(item => item.label + (item.eligible === false ? " (unavailable)" : "")).join(", ")
          // what an agent may do there by itself is said with the machine: a list that only names it reads as "not mine to use"
          const yours = resource.status !== "available" ? undefined
            : resource.id === "colab" && resource.balanceUnits === 0 ? "No paid units, so only Colab's free machine is there and it costs nothing. Yours to take: roguescientist compute allocate --accelerator cpu --minutes N (or t4 for a GPU when one is free) prints an ID, and submit --runtime ID sends a job to it."
            : resource.id === "colab" && resource.balanceUnits !== undefined && resource.balanceUnits > 0 ? onUnits(resource.balanceUnits)
            : resource.id === "hf" && resource.billingMode === "prepaid" && resource.creditUsd !== undefined ? `${usd(resource.creditUsd)} of credit is on the account. Yours to start within it: submit --runtime hf --flavor NAME --image IMAGE --minutes N. roguescientist compute prices lists the machines.`
            : resource.id === "kaggle" ? "Costs nothing. Yours to start: submit --runtime kaggle."
            : undefined
          return [`${resource.label} · ${resource.status}`, hardware, accelerators, resource.message, yours].filter(Boolean).join("\n")
        }).join("\n\n") + "\n")
        return 0
      }
      case "jobs": emit(service.listJobs(cwd ? project : undefined), jobs => jobs.map(jobLine).join("")); return 0
      case "runtimes": emit(service.listRuntimes(), leases => leases.map(leaseLine).join("") || "No Colab machine is held now. roguescientist compute allocate --accelerator NAME --minutes N takes one.\n"); return 0
      case "status":
        if (id.startsWith("job-")) { const job = service.job(id); emit(job, jobLine); const used = jobUsed(job); if (used) process.stderr.write(safe(used) + "\n") }
        else emit(service.runtime(id), leaseLine)
        return 0
      case "batch": case "submit": {
        const trial = opt("decision") ? await Bun.file(opt("decision")!).json() : undefined
        if (opt("decision") && (!trial || typeof trial !== "object" || Array.isArray(trial))) throw new InvalidCommand("The decision file must contain a trial plan object.")
        const needs = opt("needs") ?? "cpu"
        if (needs !== "cpu" && needs !== "gpu") throw new InvalidCommand("--needs is cpu or gpu.")
        // the order of the work is held here too: no job before the brief is on the Board (before-job.ts)
        { const owed = briefOwed(project); if (owed) throw new Error(owed) }
        // Compute is allotted by the compute manager, or the agent that leads where there is none (share.ts). A job of a path runs on a machine of its share,
        // and in the Laboratory no machine is chosen for anyone: the one that starts a job names it.
        let runtimeId = opt("runtime")
        if (runtimeId === "auto") runtimeId = undefined
        // sent again under its name with no machine named, a job goes where it went the first time
        if (!runtimeId) {
          const before = service.priorOperation(project, opt("operation-id"))
          if (before) { runtimeId = before.runtimeId; if (trial && before.decision) trial.machineReason = before.decision.machineReason }
        }
        // Where the conversation is known and where it stands cannot be read, nothing is started: read as standing
        // nowhere, a path's job was given the ordinary choice of machine, outside its share (an outside review, 2026-12-15).
        const asked = opt("as") ?? process.env.ROGUESCIENTIST_SESSION_ID
        const stands = (() => {
          let store: Store | undefined
          try { store = new Store(); return { ...standing(store, asked), over: overRefusal(store, asked) } }
          catch (err) { if (asked) throw new Error(`Rogue Scientist could not read which share of compute this conversation works in (${(err as Error)?.message?.replace(/[.\s]+$/, "") || "no reason was given"}). Nothing was started. Send the job again.`); return {} }
          finally { store?.close() }
        })() as ReturnType<typeof standing> & { over?: string }
        // a path that has ended starts nothing: a command it left running went on after its end (share.ts)
        if (stands.over) throw new Error(stands.over)
        if (stands.held) {
          const { share } = stands.held
          if (!share.machines.length) throw new Error(`${share.freedAt ? `The machines this path ("${share.path}") was given for its last piece of work were free again at ${clockAt(share.freedAt)}` : `This path ("${share.path}") holds no machine yet`}. Say what you have ready to run and for about how long, and the compute manager answers in seconds: roguescientist compute ask "what runs, how many at the same time, for about how long". Nothing was started.`)
          if (!runtimeId && share.machines.length === 1 && share.machines[0]!.id !== "colab") runtimeId = share.machines[0]!.id
          if (!runtimeId) throw new Error(`Name the machine with --runtime: this path ("${share.path}") was given ${shareText(share.machines)}${share.machines.some(m => m.id === "colab") ? " (a Colab machine is named by its id: roguescientist compute runtimes, or roguescientist compute allocate)" : ""}. Nothing was started.`)
          const no = refusal(share, runtimeId)
          if (no) throw new Error(no)
        } else if (stands.leads && !runtimeId) {
          throw new Error("Name the machine with --runtime (local, kaggle, hf, or the id of a Colab machine): in the Laboratory no machine is chosen for you. roguescientist compute now says what is free. Nothing was started.")
        }
        // A path's jobs on this computer are held to the cores it was given (localRoom, share.ts): what is left of
        // them is counted here, and a batch starts as many of its experiments as fit.
        let room: number | undefined
        if (stands.held && runtimeId && machineOf(runtimeId) === "local") {
          const store = new Store()
          try {
            const held = localRoom(store, stands.held, service.listJobs().map(j => shareJob(j, coresOf(j))))
            if (held) {
              if (held.running >= held.cores) throw new Error(beyondCores(stands.held.share.path, held.cores, held.running))
              room = held.cores - held.running
            }
          } finally { store.close() }
        }
        if (!runtimeId) {
          const minutes = numberOption(opt("minutes"), "minutes")
          const chosen = needs === "cpu" ? chooseMachine("cpu", minutes, [], []) : chooseMachine("gpu", minutes, await service.discover(project), service.listRuntimes())
          runtimeId = chosen.runtimeId
          const said = `Rogue Scientist chose ${chosen.label === "this machine" ? "this machine" : chosen.label}: ${chosen.reason}.`
          process.stderr.write(said + "\n")
          if (trial) trial.machineReason = said
        }
        if (command === "batch") {
          // Several experiments with one command, and one table back. Running them together was possible before, by
          // several submits and a wait, and agents were told so; they ran one small experiment at a time all the
          // same, and a run used 140 seconds of compute in 12 minutes (2026-12-08). The wide way has to be the easy one.
          if (runtimeId === "hf") throw new InvalidCommand("A batch is not started on Hugging Face: each of its jobs is paid from the account's credit. Submit them one by one, with --flavor and --image.")
          const variants = batchVariants(commandArgs, options.get("vary") ?? [])
          const idea = opt("name") ?? "batch", batch = `batch-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
          const began = Date.now(), started: Array<{ label: string; job: ComputeJob }> = [], refused: Array<{ label: string; why: string }> = []
          for (const v of variants) {
            if (room !== undefined && started.length >= room) { refused.push({ label: v.label, why: `beyond the cores this path was given here: start it when one of its jobs ends, or ask for more with roguescientist compute ask` }); continue }
            try {
              started.push({ label: v.label, job: await service.submit({
                project, argv: v.argv, name: `${idea} · ${v.label}`, runtimeId, batch: { id: batch, name: idea, label: v.label },
                inputs: options.get("input"), outputs: options.get("output"), maxMinutes: numberOption(opt("minutes"), "minutes"), needs,
                ...(options.get("competition") || options.get("dataset") ? { kaggle: { competitions: options.get("competition"), datasets: options.get("dataset") } } : {}),
              }) })
            } catch (error) { refused.push({ label: v.label, why: error instanceof Error ? error.message : String(error) }) }
          }
          const ms = (numberOption(opt("seconds"), "seconds") ?? 600) * 1000
          const ended = await Promise.all(started.map(async s => ({ label: s.label, job: await service.wait(s.job.id, ms) })))
          let goal: "min" | "max" | undefined
          try { goal = readScoreFile(project)?.goal } catch { /* shown in the order they were given */ }
          const rows = batchRows(ended.map(e => {
            let score: number | undefined, last: string | undefined
            try { score = lastLocalScore(e.job.metricsPath, true) } catch { /* shown without it */ }
            if (score === undefined) { try { last = (service.whyFailed(e.job) ?? service.logs(e.job.id).trim().split("\n").at(-1) ?? "").trim() || undefined } catch { /* shown without it */ } }
            return { label: e.label, id: e.job.id, status: e.job.status, seconds: e.job.startedAt ? ((e.job.endedAt ?? Date.now()) - e.job.startedAt) / 1000 : undefined, score, last }
          }), goal)
          const where = started[0]?.job.provider
          const result = { batch, name: idea, machine: where, seconds: (Date.now() - began) / 1000, experiments: rows, refused }
          emit(result, () => batchTable(idea, where, result.seconds, rows, refused, goal))
          if (where === "local") { try { process.stderr.write(safe(nowLine(await machineNow(service.listJobs()))) + "\n") } catch { /* the table stands */ } }
          await idle()
          return rows.length && rows.every(r => r.status === "completed") && !refused.length ? 0 : rows.some(r => r.status === "queued" || r.status === "running") ? 3 : 1
        }
        // why a job was not taken is one plain line, as it is for every other refusal here: the agent reads it and decides
        let submitted: ComputeJob
        try {
          if (runtimeId === "hf") {
            // paid from the account's prepaid credit, and only there (service.ts): what the job can cost is said with it
            const started = await service.submitHfOnCredit({
              project, argv: commandArgs, name: opt("name"), runtimeId, trial, operationId: opt("operation-id"),
              inputs: options.get("input"), outputs: options.get("output"), maxMinutes: numberOption(opt("minutes"), "minutes"), needs,
            }, opt("flavor") ?? "", opt("image") ?? "")
            emit(started.job, jobLine)
            process.stderr.write(safe(`This job can cost up to ${usd(started.most)}: ${started.job.hf!.flavor} at ${usd(started.rate * 60)} an hour, for at most ${started.job.deadlineAt ? Math.round((started.job.deadlineAt - started.job.createdAt) / 60_000) : "?"} minutes, paid from the account's credit. With it started, about ${usd(started.left)} of the credit is free.`) + "\n")
            return 0
          }
          submitted = await service.submit({
            project, argv: commandArgs, name: opt("name"), runtimeId, operationId: opt("operation-id"),
            trial,
            inputs: options.get("input"), outputs: options.get("output"), maxMinutes: numberOption(opt("minutes"), "minutes"), needs,
            ...(options.get("competition") || options.get("dataset") ? { kaggle: { competitions: options.get("competition"), datasets: options.get("dataset") } } : {}),
          })
        } catch (error) {
          if (error instanceof InvalidCommand) throw error
          process.stderr.write(safe(error instanceof Error ? error.message : String(error)) + "\n")
          return 1
        }
        emit(submitted, jobLine)
        // what this computer is doing with the job started: a fact for whoever decides whether to start another beside it (now.ts)
        if (submitted.provider === "local") { try { process.stderr.write(safe(nowLine(await machineNow(service.listJobs()))) + "\n") } catch { /* the job is started all the same */ } }
        // And what the path's own share is doing: its cores here against what its jobs use. Paths were given four
        // cores and ran one job of one core at a time, for seconds, with most of the computer free (live runs,
        // 2026-12-07): a path never asked what it had, so it is said where the path decides, with each job it starts.
        if (submitted.provider === "local" && stands.held) {
          try {
            const store = new Store()
            try {
              const mine = sharesNow(store, stands.held.share.lead, service.listJobs().map(j => shareJob(j, coresOf(j))), []).paths.find(x => x.sessionId === stands.held!.owner)
              const cores = mine?.share.machines.find(m => m.id === "local")?.cores
              if (mine && cores) {
                const here = mine.running.local ?? 0
                process.stderr.write(safe(`Your share of this computer is ${cores} ${cores === 1 ? "core" : "cores"}: with this job, ${here} of your jobs ${here === 1 ? "runs" : "run"} here now`
                  + (mine.coresUsed !== undefined ? `, and your jobs that ended here in the last quarter of an hour used about ${mine.coresUsed.toFixed(1)} of the ${cores} while they ran` : "") + ".") + "\n")
              }
            } finally { store.close() }
          } catch { /* the job is started all the same */ }
        }
        await idle()
        return 0
      }
      case "now": emit(await machineNow(service.listJobs()), now => nowLine(now) + "\n"); await idle(); return 0
      case "mine": case "ask": case "allot": case "shares": {
        const me = opt("as") ?? process.env.ROGUESCIENTIST_SESSION_ID
        const store = new Store()
        try {
          const stands = standing(store, me)
          const clockOf = (ms: number) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
          const unknown = "Rogue Scientist cannot tell which conversation this is. Add --as with your conversation's id (it is in your task)."
          if (command === "mine") {
            if (stands.manages) { print("You manage the compute of this work: roguescientist compute shares says how every path stands, and roguescientist compute allot PATH MACHINES sets a path's share.\n"); return 0 }
            if (stands.leads) {
              print(readsMachines(store, stands.leads)
                ? "You lead this work: compute is yours to allot (roguescientist compute shares, roguescientist compute allot PATH MACHINES).\n"
                : "You lead this work. A compute manager, another agent, gives the paths their machines: roguescientist compute shares says how every path stands.\n")
              return 0
            }
            if (!stands.held) throw new Error(me ? "No compute was allotted to this conversation." : unknown)
            const { share } = stands.held
            // what stands given to no path is said with it: a path that knows only its own share sizes its work to
            // that and never asks, and most of the computer stood idle under a swarm (a live run, 2026-12-07)
            const all = sharesNow(store, share.lead, service.listJobs().map(j => shareJob(j, coresOf(j))), (service.lastDiscovered() ?? []).filter(r => r.status === "available").map(r => r.id))
            const free = sharesNowLines(all, availableParallelism()).filter(line => /^(This computer has|Given to no path)/.test(line))
            const asks = 'roguescientist compute ask "what runs, how many at the same time, for about how long"'
            emit({ ...share, unallotted: all.unallotted, localCores: all.localCores }, () => (share.machines.length
              ? `Your compute ("${share.path}"), as it was set at ${clockOf(share.at)}: ${shareText(share.machines)}${share.until ? `, until ${clockOf(share.until)}` : ""}. Written as: ${shareWritten(share.machines)}.\n`
              : `This path ("${share.path}") holds no machine now${share.freedAt ? `: those of its last piece of work were free again at ${clockOf(share.freedAt)}` : ""}. When you have something ready to run, say what: ${asks}.\n`)
              + free.map(line => line + "\n").join("") + (free.length && share.machines.length ? `The next piece of work, or more, is asked for with: ${asks}.\n` : ""))
            return 0
          }
          if (command === "ask") {
            if (!stands.held) throw new Error(stands.manages
              ? "You manage the compute of this work: it is yours to allot, and there is no one to ask."
              : stands.leads
                ? (readsMachines(store, stands.leads) ? "You lead this work: compute is yours to allot, and there is no one to ask." : "You lead this work, and its paths ask the compute manager: there is nothing for you to ask.")
                : me ? "No compute was allotted to this conversation, so there is no share to ask about." : unknown)
            const { share } = stands.held
            const ask: ShareAsk = { id: "ask-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), from: stands.held.owner, path: share.path, text: ids.join(" ").replace(/\s+/g, " ").trim().slice(0, 600), at: Date.now() }
            changeAsks(store, share.lead, asks => [...asks, ask])
            // the answer is a changed share: waited for here, so the path goes on in the same step
            const seconds = Math.min(600, numberOption(opt("seconds"), "seconds") ?? 120), until = Date.now() + seconds * 1000
            while (Date.now() < until) {
              await Bun.sleep(1000)
              const now = shareOf(store, stands.held.owner)?.share
              if (now && now.at >= ask.at && (now.at > ask.at || now.at > share.at || (now.changedAt ?? 0) > (share.changedAt ?? 0))) { changedUnheard(store, me); print(`${now.machines.length ? `You were given: ${shareText(now.machines)}${now.until ? `, until ${clockOf(now.until)}` : ""}. Written as: ${shareWritten(now.machines)}.${now.say ? ` The compute manager says: ${now.say}` : ""}${now.machines.some(m => m.id === "kaggle") ? ` On Kaggle: ${KAGGLE_AT_ONCE}` : ""} ${AS_JOBS}` : `You were given no machine for this now${now.say ? `. The compute manager says: ${now.say}` : ": what there is, is in use. Ask again when it matters, or size the work smaller."}`}\n`); return 0 }
              // answered with no command: the manager's turn on it ended and it changed nothing (collab/manager.ts)
              if (asksOf(store, share.lead).find(a => a.id === ask.id)?.answeredAt) { print(`The compute manager changed nothing: you have ${shareText(now?.machines ?? share.machines)}${now?.until && now.machines.length ? `, until ${clockOf(now.until)}` : ""}.\n`); return 0 }
            }
            print(`Asked. No answer in ${seconds} seconds, so you still have ${shareText(share.machines)}: go on with it. roguescientist compute mine says when it changes.\n`)
            return 0
          }
          // the standing of every path is open to a path too, to read: what concerns it is how the others stand
          // ("everything needs to know what is going on, at least have the ability to access it", the person, 2026-12-18)
          const reads = stands.leads ?? (command === "shares" ? stands.held?.share.lead : undefined)
          if (!reads) throw new Error(stands.held ? 'Compute is allotted by the compute manager of this work. roguescientist compute ask "what runs, how many at the same time, for about how long" asks it.' : me ? "Only the conversation that leads work in the Laboratory allots compute." : unknown)
          if (command === "allot") {
            if (!stands.leads) throw new Error("Compute is allotted by the compute manager of this work. roguescientist compute ask \"what runs, how many at the same time, for about how long\" asks it.")
            const found = pathNamed(store, stands.leads, id)
            if (!found) throw new Error(`No path named "${id}" was started by this conversation. Its paths: ${sharesOf(store, stands.leads).map(x => x.share.path).join(", ") || "none yet"}.`)
            const read = parseShare(ids.slice(1).join(" "))
            if ("error" in read) throw new Error(read.error)
            // a path that has ended runs nothing: in a live run the manager gave Kaggle for 50 minutes to a path stopped
            // an hour and a half before, on an ask it had left open (Santa, 2026-12-18). What it holds may be taken back.
            if (read.machines.length && found.status !== "working" && found.status !== "waiting") throw new Error(`"${found.share.path}" is not at work: it has ended, and runs nothing. A path that has work ready asks for it. Nothing was given.`)
            const at = Date.now(), minutes = numberOption(opt("minutes"), "minutes")
            const { until: _before, freedAt: _read, say: _said, asked: wasAsked, ...kept } = found.share
            // a sentence, as the path reads it followed by more: without its full stop "ask again for more Run no more than that"
            const said = opt("say")?.replace(/\s+/g, " ").trim().slice(0, 300)
            const say = said && !/[.!?]["')]?$/.test(said) ? `${said}.` : said
            // it answers an ask of the path, or gives the same as the answer before it again: no news for the path (shareNews)
            const asked = asksOf(store, stands.leads).some(a => a.from === found.sessionId && !a.answeredAt && !a.closedAt) || (!!wasAsked && sameMachines(read.machines, found.share.machines))
            setShare(store, found.sessionId, { ...kept, machines: read.machines, at, changedAt: at, ...(minutes && read.machines.length ? { until: at + Math.round(minutes * 60_000) } : {}), ...(say ? { say } : {}), asked })
            changeAsks(store, stands.leads, asks => asks.map(a => a.from === found.sessionId && !a.answeredAt ? { ...a, answeredAt: at } : a))
            // what stands given after it, as a fact: in a live run an ask was given 6 cores of this computer when 13
            // of its 15 were held, with no look at the shares (Santa, 2026-12-18)
            let given = ""
            try {
              const all = sharesNow(store, stands.leads, service.listJobs().map(j => shareJob(j, coresOf(j))), [])
              given = sharesNowLines(all, availableParallelism()).find(line => line.startsWith("This computer has")) ?? ""
            } catch { /* said without it */ }
            print(`"${found.share.path}" may now use: ${shareText(read.machines)}${minutes && read.machines.length ? `, until ${clockOf(at + Math.round(minutes * 60_000))}` : ""}.\n${given ? given + "\n" : ""}`)
            return 0
          }
          // shares: every path with what it was given and what it runs now, and what was asked and not answered
          const jobs = service.listJobs()
          const used = sharesNow(store, reads!, jobs.map(j => shareJob(j, coresOf(j))), (service.lastDiscovered() ?? []).filter(r => r.status === "available").map(r => r.id), Date.now(), busyBySession())
          const rows = used.paths.map(p => ({ path: p.path, state: p.atWork ? "at work" : "ended", has: shareWritten(p.share.machines), running: p.running, ...(p.idleMs !== undefined ? { idleMs: p.idleMs } : {}), ...(p.coresUsed !== undefined ? { coresUsed: p.coresUsed } : {}) }))
          const said = sharesNowLines(used, availableParallelism())
          const open = asksOf(store, reads!).filter(a => !a.answeredAt && !a.closedAt).map(a => ({ path: a.path, at: a.at, text: a.text }))
          emit({ shares: rows, asks: open, localCores: used.localCores, unallotted: used.unallotted }, () => (rows.length ? said.map(l => l + "\n").join("") : "No path has been given compute yet.\n")
            + (open.length ? open.map(a => `Asked by ${a.path} at ${clockOf(a.at)}, not answered: ${a.text}\n`).join("") : ""))
          await idle()
          return 0
        } finally { store.close() }
      }
      case "credit": {
        // the Hugging Face credit as the provider reports it now, and what the running jobs keep back of it
        const credit = await service.hfCredit()
        emit(credit, () => `Hugging Face credit: ${usd(credit.balance)} is on the account now${credit.held ? `; the jobs running there can still cost ${usd(credit.held)}, so about ${usd(credit.left)} is free` : ""}.\n`
          + credit.parts.filter(one => one.expiresAt).map(one => `  ${usd(one.usd)} ends on ${new Date(one.expiresAt!).toISOString().slice(0, 10)}\n`).join(""))
        return 0
      }
      case "prices": {
        // what a machine on Hugging Face costs: facts for whoever weighs what a job there adds against what it takes
        const machines = await service.hfMachines()
        emit(machines, all => "Hugging Face Jobs, by the hour (billed by the minute):\n" + all.map(m =>
          `${m.name.padEnd(18)} ${m.cpu.padEnd(9)} ${m.memory.padEnd(8)} ${(m.gpu || "no GPU").padEnd(16)} ${usd(m.microUsdPerMinute * 60 / 1_000_000).padStart(7)}${m.availability === "available" ? "" : "  " + m.availability}\n`).join(""))
        return 0
      }
      case "allocate": {
        // A machine on Colab an agent takes by itself: on an account with units, any machine Colab offers, within the
        // units (the person's word, 2026-12-17: as Hugging Face's prepaid credit); with none, Colab's free machine.
        const minutes = numberOption(opt("minutes"), "minutes")
        // how long a machine may be held is Colab's to say, not a number fixed here
        if (!minutes || !Number.isSafeInteger(minutes) || minutes < 1) throw new InvalidCommand("Say how long the machine is wanted with --minutes, as a whole number of at least 1.")
        const accelerator = (opt("accelerator") ?? "cpu").toLowerCase()
        // a path that has ended or whose share does not include colab takes no machine here (share.ts)
        {
          const self = opt("as") ?? process.env.ROGUESCIENTIST_SESSION_ID
          if (self) {
            const store = new Store()
            try {
              const over = overRefusal(store, self)
              if (over) throw new Error(over)
              const share = shareOf(store, self)?.share
              if (share) { const no = refusal(share, "colab"); if (no) throw new Error(no) }
            } finally { store.close() }
          }
        }
        const [colab] = await service.discover(project, "colab")
        try {
          if (!colab || colab.status !== "available") throw new Error("Google Colab is not signed in here. The person connects it in Laboratory → Compute.")
          // with units, any machine Colab offers, within them (allocateOnUnits); with none, only what Colab gives for nothing
          if (colab.balanceUnits === 0 && accelerator !== "cpu" && accelerator !== "t4") throw new Error("Without paid units Colab has a processor machine (cpu) and, when one is free, a T4 GPU (t4). Nothing was started.")
          const lease = colab.balanceUnits === 0 ? await service.allocate(accelerator, minutes) : await service.allocateOnUnits(accelerator, minutes)
          emit(lease, leaseLine)
          return lease.status === "ready" ? 0 : lease.status === "failed" ? 1 : 3
        } catch (error) {
          process.stderr.write(safe(error instanceof Error ? error.message : String(error)) + "\n")
          return 1
        }
      }
      case "wait": {
        const ms = (numberOption(opt("seconds"), "seconds") ?? 30) * 1000
        const jobs = await Promise.all(ids.map(one => service.wait(one, ms)))
        if (jobs.length === 1) emit(jobs[0]!, jobLine)
        else emit(jobs, all => all.map(jobLine).join(""))
        // how much of this computer each ended job used: a fact for whoever writes the next program (now.ts)
        for (const job of jobs) { const used = jobUsed(job); if (used) process.stderr.write(safe(`${jobs.length > 1 ? job.name + ": " : ""}${used}`) + "\n") }
        // what a job on another machine sent back is said with its end: an agent that is only told "completed" has
        // reported that nothing came back (seen 2026-12-07, with 33 MB of results lying in the job's directory)
        for (const job of jobs) {
          if (job.provider === "local" || job.status !== "completed") continue
          try {
            const files = service.artifacts(job.id)
            if (files.length) process.stderr.write(safe(`${jobs.length > 1 ? job.name + ": " : ""}${files.length === 1 ? "1 file came back" : files.length + " files came back"}, in ${job.outputDir}. roguescientist compute artifacts ${job.id} lists ${files.length === 1 ? "it" : "them"}.`) + "\n")
          } catch { /* the job's line is said all the same */ }
        }
        await idle()
        return jobs.every(job => job.status === "completed") ? 0 : jobs.some(job => job.status === "queued" || job.status === "running") ? 3 : 1
      }
      case "logs": emit(service.logs(id), logs => logs); return 0
      case "artifacts": emit(service.artifacts(id), files => files.map(file => `${file.size}\t${file.absolutePath}\n`).join("")); return 0
      case "stop": {
        // an agent's command carries its conversation; the command typed in the person's own terminal does not
        const job = await service.stop(id, process.env.ROGUESCIENTIST_SESSION_ID ? "agent" : "person")
        emit(job, jobLine)
        return job.status === "queued" || job.status === "running" || job.status === "disconnected" ? 3 : 0
      }
      case "release": {
        const runtime = await service.release(id)
        emit(runtime, leaseLine)
        return runtime.status === "released" ? 0 : runtime.status === "failed" ? 1 : 3
      }
      case "recover": {
        const record = await service.recover(id)
        // what is printed is the record as it was: with a look started, its old error is no longer the news
        if ((record as { recovering?: boolean }).recovering && !json) { process.stdout.write(safe(`Looking at ${id} again. roguescientist compute wait ${id} says when it has an answer.`) + "\n"); return 0 }
        if ("argv" in record) emit(record, jobLine)
        else emit(record, leaseLine)
        return 0
      }
      case "connect":
        if (!process.stdin.isTTY || !process.stdout.isTTY) throw new InvalidCommand("Connect Google Colab in the interactive Compute pane or from a terminal.")
        try {
          await service.connect()
        } catch (error) {
          process.stderr.write(safe(error instanceof Error ? error.message : String(error)) + "\n")
          return 1
        }
        return 0
    }
  } catch (error) {
    if (error instanceof InvalidCommand) { process.stderr.write(safe(error.message) + " See roguescientist compute --help.\n"); return 2 }
    // why a command was not carried out is one plain line for the agent that reads it, never a trace of this program
    process.stderr.write(safe(error instanceof Error ? error.message : String(error)) + "\n")
    return 1
  }
}
