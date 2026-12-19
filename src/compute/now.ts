/**
 * What this computer is doing right now, in one line an agent can read: how busy its processors are, how much
 * memory is held, and which jobs run here. It is said when an agent starts a job, when it is asked to go on, and
 * whenever it asks (`roguescientist compute now`).
 *
 * It is a fact and never a rule. Attempts that do not need each other's result can run at the same time, and what
 * is learned from several at once is learned sooner: in a live run 50 jobs ran one after another while the
 * processors stood at 13% (2026-12-07). But how many to start together depends on what each attempt needs and on
 * what the others are doing, and that is the model's to judge each time. So nothing here counts places or refuses a
 * job: Rogue Scientist says what is so, and the model decides.
 */
import { availableParallelism } from "node:os"
import type { ComputeJob, ComputeResource, ComputeRuntime } from "./types"
import { readUsage, type MachineUsage } from "./usage"
import { toolEnv } from "../core/process"

/** What the programs started for one conversation do now, measured: in jobs or in its own shell. */
export interface SessionBusy { cores: number; programs: number; outsideCores: number; outside: number }
/**
 * The processor use now of every program started for a conversation, read from the process table: each program an
 * agent starts carries the id of its conversation in its environment (ROGUESCIENTIST_SESSION_ID), and a job's
 * program the id of its job as well. In a live run a path ran 12 programs in its own shell, which are no jobs, was
 * listed as running none, and the compute manager gave 6 of its 12 cores to the next path that asked (Santa,
 * 2026-12-18). Agents themselves are left out, and so are the commands of Rogue Scientist and what they start.
 * Nothing where the table cannot be read.
 *
 * macOS shows no environment of its own programs (/bin/sh, /usr/bin/yes, xargs, awk): a test found a busy `yes` of a
 * path counted for nobody. Such a program is the conversation's of the nearest process above it that shows one, and
 * a job's where a job's program or the compute worker is on the way up.
 */
export function busyBySession(table?: string): Map<string, SessionBusy> {
  const out = new Map<string, SessionBusy>()
  let text = table
  if (text === undefined) {
    try {
      const cmd = process.platform === "linux"
        ? ["ps", "aeww", "-o", "pid=,ppid=,pcpu=,args="]
        : ["/bin/ps", "-A", "-E", "-ww", "-o", "pid=,ppid=,pcpu=,command="]
      const read = Bun.spawnSync(cmd, { env: { ...toolEnv(), LC_ALL: "C" }, timeout: 5000, stdout: "pipe", stderr: "ignore" })
      if (!read.success) return out
      text = read.stdout.toString()
    } catch { return out }
  }
  interface Row { pid?: string; ppid?: string; cpu: number; program: string; all: string; session?: string; job: boolean }
  const rows: Row[] = [], byPid = new Map<string, Row>()
  for (const line of text.split("\n")) {
    // with the ids of the program and its parent, or (as a test may write it) without
    const m = /^\s*(?:(\d+)\s+(\d+)\s+)?([\d.]+)\s+(\S+)(.*)$/.exec(line)
    if (!m) continue
    const rest = m[5]!
    const row: Row = { ...(m[1] ? { pid: m[1], ppid: m[2] } : {}), cpu: Number(m[3]) / 100, program: m[4]!, all: m[4]! + rest, job: /(?:^|\s)ROGUESCIENTIST_JOB_ID=\S/.test(rest) }
    const session = /(?:^|\s)ROGUESCIENTIST_SESSION_ID=([A-Za-z0-9_-]+)(?=\s|$)/.exec(rest)?.[1]
    if (session) row.session = session
    rows.push(row); if (row.pid) byPid.set(row.pid, row)
  }
  const agent = (r: Row) => /^(claude|codex|opencode|gemini|antigravity)$/.test(r.program.split("/").at(-1) ?? "")
  const worker = (r: Row) => /compute\/worker\.ts/.test(r.all)
  const ours = (r: Row) => /\/bin\/roguescientist|src\/main\.tsx/.test(r.all)
  const cli = (r: Row) => /\/bin\/roguescientist\b/.test(r.all) && !!r.session
  for (const r of rows) {
    if (!(r.cpu > 0) || agent(r) || worker(r) || ours(r)) continue
    // whose it is: its own, or that of the nearest process above it that says, through a job's program or the worker
    let session = r.session, job = r.job, mine = true
    for (let up = r.ppid ? byPid.get(r.ppid) : undefined, n = 0; up && n < 64; up = up.ppid ? byPid.get(up.ppid) : undefined, n++) {
      if (up.job || worker(up)) job = true
      // started by a command of Rogue Scientist, such as the process table read for compute shares: not the path's work
      if ((!session ? ours(up) : cli(up)) && !job) { mine = false; break }
      if (!session && up.session) session = up.session
      if (session && (job || agent(up))) break
    }
    if (!session || !mine) continue
    const was = out.get(session) ?? { cores: 0, programs: 0, outsideCores: 0, outside: 0 }
    was.cores += r.cpu
    if (r.cpu >= 0.01) was.programs++
    if (!job) { was.outsideCores += r.cpu; if (r.cpu >= 0.01) was.outside++ }
    out.set(session, was)
  }
  return out
}

export interface MachineNow extends MachineUsage {
  cores: number
  /** The jobs running on this computer, the longest running first. */
  running: Array<{ id: string; name: string; project: string; seconds: number }>
}

/** What a person calls this computer. */
export const machineName = () => (process.platform === "darwin" ? "This Mac" : "This computer")

/** The jobs of a list that run on this computer now. One just started counts: it is running a moment later, and whoever started it is deciding now. */
export function runningHere(jobs: ComputeJob[], at = Date.now()): MachineNow["running"] {
  return jobs.filter(job => job.provider === "local" && (job.status === "running" || job.status === "queued"))
    .map(job => ({ id: job.id, name: job.name, project: job.project, seconds: Math.max(0, Math.round((at - (job.startedAt ?? job.createdAt)) / 1000)) }))
    .sort((a, b) => b.seconds - a.seconds)
}

export async function machineNow(jobs: ComputeJob[], at = Date.now()): Promise<MachineNow> {
  return { ...await readUsage(), cores: availableParallelism(), running: runningHere(jobs, at) }
}

const gb = (bytes: number) => (bytes / 2 ** 30).toFixed(1)
const ran = (seconds: number) => (seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m` : `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`)

/** "This Mac now: 13% of its 10 processor cores busy, 17.2 of 24.0 GB memory in use, 2 jobs running here (cavity for 3m, deep for 40s)." */
export function nowLine(m: MachineNow): string {
  const shown = m.running.slice(0, 6).map(job => `${job.name} for ${ran(job.seconds)}`), more = m.running.length - shown.length
  const jobs = !m.running.length ? "no job running here"
    : `${m.running.length} ${m.running.length === 1 ? "job" : "jobs"} running here (${shown.join(", ")}${more > 0 ? `, and ${more} more` : ""})`
  return `${machineName()} now: ${Math.round(m.cpu * 100)}% of its ${m.cores} processor cores busy, ${gb(m.memoryUsed)} of ${gb(m.memoryTotal)} GB memory in use, ${jobs}.`
}

const clockAt = (ms: number) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` }

/**
 * All the compute there is, for the agent that plans who runs where: each machine with what it has, what it costs,
 * how a job is sent to it, and for this computer what it is doing now. Facts in a list; which path gets which
 * machine and how much of it is the orchestrator's plan, made from this before the paths start.
 * No agent is given it since 2026-12-18: the one that leads was, and sent jobs to Kaggle itself as it showed how,
 * where a compute manager gives the paths their machines (src/boot.ts). The manager reads what stands from
 * roguescientist compute shares and now.
 */
/**
 * Where a problem and its data can be looked up from here, for an agent that was told only the problem's name: the
 * accounts that are signed in and the commands that read from them. The person said one sentence, which asked for
 * squares in squares to be solved, and expected the rest to be found (2026-12-07); the commands were there and no
 * agent had been told.
 */
export function lookups(resources: ComputeResource[]): string {
  const signed = (id: string) => resources.some(r => r.id === id && r.status === "available")
  const lines: string[] = []
  if (signed("kaggle")) lines.push("- Kaggle is signed in: roguescientist research kaggle search WORDS finds competitions; inspect, files, download, leaderboard, notebooks and discussions NAME read one. A submission is never sent by an agent: roguescientist research prepare kaggle makes a request that the person reviews and sends.")
  if (signed("hf")) lines.push("- Hugging Face is signed in: roguescientist research hf search model|dataset WORDS finds models and datasets; inspect, card, preview and download read one.")
  return lines.length ? ["Where a problem and its data can be looked up from here (roguescientist research --help lists every command):", ...lines].join("\n") : ""
}

const hoursWords = (n: number) => (Math.round(n * 10) / 10).toString()
/**
 * How many runs a Kaggle job holds and how many jobs run there at once: said where Kaggle is given. Measured: 30 Kaggle
 * jobs of earlier runs each reported 4 processor cores, and a path given Kaggle sent 14 jobs of one core each at once,
 * of which Kaggle refused 5 with "Maximum batch CPU session count of 5 reached" (Santa, r14, 2026-12-19). The
 * compute manager had been told neither, and gave Kaggle for 14 single-core shards.
 */
export const KAGGLE_AT_ONCE = 'Each job there has a machine of 4 processor cores to itself, and Kaggle runs at most 5 jobs on processors at once: more are refused ("Maximum batch CPU session count of 5 reached"). Several runs can share one job\'s 4 cores.'
export function computeMap(resources: ComputeResource[], leases: ComputeRuntime[], now?: MachineNow, at = Date.now(), hfHeld = 0, colab: { held: number; rates: Record<string, number> } = { held: 0, rates: {} }): string {
  const lines: string[] = []
  const gpusOf = (r: ComputeResource) => (r.accelerators ?? []).filter(a => a.id !== "cpu" && a.eligible !== false).map(a => a.label)
  for (const r of resources) {
    if (r.id === "local") {
      const has = [r.cpuCount !== undefined ? `${r.cpuCount} processor cores` : "", r.memoryBytes !== undefined ? `${gb(r.memoryBytes)} GB memory` : "", r.gpuName ? `GPU ${r.gpuName}` : "no GPU"].filter(Boolean).join(", ")
      lines.push(`- ${machineName()} (the default, or --runtime local): ${has}. Costs nothing, holds the files, and a job starts at once.${now ? ` ${nowLine(now).replace(/^.*? now: /, "Now: ")}` : ""}`)
      continue
    }
    if (r.status !== "available") { lines.push(`- ${r.label}: ${r.status === "connect" ? "not signed in, so not usable now" : "not set up"}.`); continue }
    const held = leases.filter(l => l.provider === r.id && (l.status === "ready" || l.status === "allocating") && l.deadlineAt > at)
    const gpus = gpusOf(r)
    if (r.id === "kaggle") lines.push(`- Kaggle (--runtime kaggle): signed in and costs nothing. ${KAGGLE_AT_ONCE} A machine apart from this one, ${gpus.length ? `with a GPU when the job asks for one (--needs gpu, ${r.gpuHoursLeft !== undefined && r.gpuHoursAllowed !== undefined ? `from the account's weekly GPU hours: ${hoursWords(r.gpuHoursLeft)} of ${hoursWords(r.gpuHoursAllowed)} hours are left this week` : "within the account's weekly GPU hours"})` : "processors only"}. The job's files are sent there (name them with --input, up to 1 GB) and what it writes comes back (--output). Data that Kaggle holds already need not be sent: --competition NAME attaches a competition's own files and --dataset OWNER/NAME a dataset, under /kaggle/input (the job's log begins with the path of each file). It has no network, so it has what Kaggle's Python image has. It starts in minutes, not seconds: it suits long runs beside the work here, not a quick try. roguescientist compute stop ends a job there by removing its notebook, so nothing of a stopped job comes back.`)
    else if (r.id === "hf") {
      const usd = (n: number) => "$" + (n > 0 && n < 0.01 ? n.toFixed(4) : n.toFixed(2))
      const how = "(--runtime hf --flavor NAME --image IMAGE --minutes N)"
      const what = "machines by the minute, from 2 processor cores to many and to large GPUs"
      const use = "roguescientist compute prices lists the machines and what each costs. A job's files go with --input and come back with --output, the image needs Python 3 (python:3.12 has it), and it starts in about a minute."
      if (r.billingMode !== "prepaid") lines.push(`- Hugging Face: paid. The person approves each job in the Compute pane, so it is not yours to start.`)
      else if (r.creditUsd === undefined) lines.push(`- Hugging Face: ${what}, paid from credit the person loaded before. Hugging Face did not report how much is there just now, so a job there is not yours to start until it does.`)
      else {
        // the part that ends first is said: credit that will be lost anyway is the cheapest to spend
        const first = (r.credits ?? []).filter(one => one.usd > 0 && one.expiresAt !== undefined && one.expiresAt > at).sort((a, b) => a.expiresAt! - b.expiresAt!)[0]
        const ends = first && (r.credits ?? []).length > 1 ? ` (${usd(first.usd)} of it ends on ${new Date(first.expiresAt!).toISOString().slice(0, 10)})` : first ? ` (it ends on ${new Date(first.expiresAt!).toISOString().slice(0, 10)})` : ""
        const left = Math.max(0, r.creditUsd - hfHeld)
        lines.push(`- Hugging Face ${how}: ${what}, paid from credit that is already on the account and is all that can be spent there. Hugging Face reports ${usd(r.creditUsd)} of it now${ends}${hfHeld ? `; the jobs running there can still cost ${usd(hfHeld)}, so about ${usd(left)} is free` : ""}. A job that could cost more than that is not started. ${use} Yours to start when what it adds is worth what it takes from the credit: what is spent does not come back.`)
      }
    }
    else if (r.id === "colab") {
      const ready = held.map(l => `${l.accelerator} ${l.status === "ready" ? `ready until ${clockAt(l.deadlineAt)} (--runtime ${l.id})` : "being started"}`)
      const heldNow = ready.length ? ` Held now: ${ready.join(", ")}.` : ""
      // no paid units: only what Colab gives for nothing is there, and that an agent may take by itself
      if (r.balanceUnits === 0) lines.push(`- ${r.label}: the account has no paid units, so only Colab's free machine is there and nothing can be charged. roguescientist compute allocate --accelerator cpu --minutes N gives one (--accelerator t4 asks for a GPU, which Colab gives when one is free), and --runtime ID then sends a job to it: one job at a time, files up to 64 MB, a few processor cores. roguescientist compute release ID gives it back.${heldNow}`)
      else if (r.balanceUnits === undefined) lines.push(`- ${r.label}: machines paid from the compute units on the account. Colab did not report how many are there just now, so a machine there is not yours to take until it does.${heldNow}`)
      else {
        // units on the account: any machine Colab offers is the agent's to take within them, as Hugging Face's credit (the person's word, 2026-12-17)
        const units = (n: number) => (n > 0 && n < 0.01 ? n.toFixed(4) : n.toFixed(2))
        const rates = Object.entries(colab.rates)
        lines.push(`- ${r.label} (roguescientist compute allocate --accelerator NAME --minutes N, then --runtime ID): machines from processors to large GPUs${gpus.length ? ` (${gpus.join(", ")})` : ""}, paid from the compute units on the account, which are all that can be spent there. Colab reports ${units(r.balanceUnits)} units now${colab.held ? `; the machines held there can still use ${units(colab.held)}, so about ${units(Math.max(0, r.balanceUnits - colab.held))} are free` : ""}. Colab says no rate before a machine is taken: what one uses an hour is measured as it comes${rates.length ? ` (so far, in units an hour: ${rates.map(([name, rate]) => `${name} ${units(rate)}`).join(", ")})` : ""}, and one that does not fit the units free is given back at once. One job at a time on each machine, files up to 64 MB; roguescientist compute release ID gives it back. Yours to take when what it adds is worth what it takes from the units: what is spent does not come back.${heldNow}`)
      }
    }
    else {
      const units = r.balanceUnits !== undefined ? `${Math.round(r.balanceUnits * 10) / 10} compute units left` : ""
      const ready = held.map(l => `${l.accelerator} ${l.status === "ready" ? `ready until ${clockAt(l.deadlineAt)} (--runtime ${l.id})` : "being started"}`)
      lines.push(`- ${r.label}: ${[units, gpus.length ? `GPUs ${gpus.join(", ")}` : "", ready.length ? `approved by the person: ${ready.join(", ")}` : "no machine approved now: the person approves one in the Compute pane"].filter(Boolean).join(". ")}.`)
    }
  }
  if (!lines.length) return ""
  return `Compute there is to plan with (roguescientist compute resources lists it again, roguescientist compute now says what this computer is doing):\n${lines.join("\n")}`
}

/** One look at this computer: how busy its processors were and how many jobs ran here. */
export interface UsageSample { at: number; cpu: number; jobs: number }
/**
 * How this computer was used since a moment, in a sentence: said to the agent that leads the work when it is next
 * asked to go on, about the stretch it has just led. Before a round it is told what the computer is doing; this is
 * what became of its plan. In a live run the paths it started left the computer without any job for a third of the
 * time and never ran more than two at once, and nothing told it so (2026-12-07). A fact, as the rest here: what to
 * make of it is the agent's. Nothing is said of a stretch too short to say anything of.
 *
 * An agent that leads paths round after round is seldom asked to go on: its next turn begins with its sub agents'
 * report. So the same is said there, of the time they worked (`opening` names the stretch).
 */
export function usedSince(samples: UsageSample[], since: number, now = Date.now(), opening = "Since you were last asked to go on"): string | undefined {
  const mine = samples.filter(sample => sample.at >= since && sample.at <= now)
  if (mine.length < 6 || now - since < 60_000) return undefined
  const share = (n: number) => Math.round(n / mine.length * 100)
  const busy = Math.round(mine.reduce((sum, sample) => sum + sample.cpu, 0) / mine.length * 100)
  const none = share(mine.filter(sample => sample.jobs === 0).length), most = Math.max(...mine.map(sample => sample.jobs))
  const jobs = most === 0 ? "no job ran here at all" : `${none ? `no job ran here for ${none}% of that time, and ` : ""}at most ${most} ${most === 1 ? "job ran" : "jobs ran at the same time"}`
  return `${opening} (${ran(Math.round((now - since) / 1000))} ago), its processors were ${busy}% busy on average; ${jobs}.`
}


/** Jobs shorter than this say little about how a program uses the computer: most of their time is starting up. */
const USED_FROM_MS = 10_000
/** The processor cores a job that ran here used, from what was measured of it; nothing for a job elsewhere or one too short to say. */
export const coresOf = (job: ComputeJob) => {
  const percent = job.usage?.cpuAveragePercent ?? job.usage?.cpuPercent
  return job.provider === "local" && percent !== undefined && (job.usage!.elapsedMs ?? 0) >= USED_FROM_MS ? percent / 100 : undefined
}
/**
 * The processor cores a job used on whichever machine it ran, with how many that machine has: measured here for this
 * computer, on Colab by the job's own watcher, on Hugging Face by the Hub, on Kaggle by the script when it ends.
 */
export function coresUsed(job: ComputeJob, here = availableParallelism()): { used: number; of?: number } | undefined {
  const percent = job.usage?.cpuAveragePercent ?? job.usage?.cpuPercent
  if (percent === undefined || (job.usage!.elapsedMs ?? 0) < USED_FROM_MS) return undefined
  return { used: percent / 100, of: job.provider === "local" ? here : job.usage!.cpuCount }
}
const PLACE: Record<string, string> = { kaggle: "Kaggle", colab: "Colab", hf: "Hugging Face" }
/** The most cores a job was seen to use at one moment, when that was measured. */
const peakOf = (job: ComputeJob) => (job.usage?.cpuPeakPercent !== undefined ? job.usage.cpuPeakPercent / 100 : coresOf(job) ?? 0)
const coreWords = (n: number) => (n < 10 ? n.toFixed(1) : String(Math.round(n)))

/**
 * How much of this computer one job used, said when the job has ended: "It ran for 3m 22s and used about 1.0 of the
 * 15 processor cores here."
 *
 * In a live run every one of 44 jobs used one core of 15, among them ten of over three minutes each: jobs ran 88% of
 * the time and used 6% of the computer (2026-12-07). The agents that wrote those programs were never told. This is
 * the measurement and nothing more: whether a program should use more cores is for whoever writes it to judge.
 */
export function jobUsed(job: ComputeJob, cores = availableParallelism()): string | undefined {
  if (job.status === "running" || job.status === "queued") return undefined
  if (job.provider !== "local") {
    // a job elsewhere: the same measurement, of that machine. A long run on one core of four there is time lost too.
    const there = coresUsed(job)
    if (!there || !there.of) return undefined
    // the GPU too, where the job had one: a GPU asked for and left idle is the dearest waste there is
    const u = job.usage!, gpu = u.gpuPercent === undefined ? "" : ` Its GPU was busy ${Math.round(u.gpuPercent)}% of the time on average${u.gpuMemoryBytes !== undefined && u.gpuMemoryTotalBytes ? `, holding at most ${gb(u.gpuMemoryBytes)} of ${gb(u.gpuMemoryTotalBytes)} GB of its memory` : ""}.`
    return `It ran for ${ran(Math.round((u.elapsedMs ?? 0) / 1000))} on ${PLACE[job.provider] ?? job.provider} and used about ${coreWords(there.used)} of the ${coreWords(there.of).replace(/\.0$/, "")} processor cores of the machine there.${gpu}`
  }
  const used = coresOf(job)
  if (used === undefined) return undefined
  const took = ran(Math.round((job.usage!.elapsedMs ?? 0) / 1000))
  // A container runs in Docker's own machine: what is measured here is the docker command, which waits. A night on a
  // benchmark task read "used about 0.0 of the 15 processor cores" of a container that Docker then killed (2026-12-15).
  if (inDocker(job.argv)) return `It ran for ${took} in a Docker container: what the container used is not measured here, only the docker command that waited for it.`
  const peak = peakOf(job), held = job.usage!.memoryPeakBytes
  return `It ran for ${took} and used about ${coreWords(used)} of the ${cores} processor cores here${peak >= used + 0.5 ? ` on average, ${coreWords(peak)} at most` : ""}${held ? `, and held at most ${gb(held)} GB of memory` : ""}.`
}
/** Whether a command runs a Docker container: `docker run`, also inside a shell's text. */
export const inDocker = (argv: string[] | undefined) => /(?:^|[\s;&|(])docker\s+(?:container\s+)?run\b/.test((argv ?? []).join(" "))

/** The same of every job that ended here in a stretch of time, in one sentence (`span` names the stretch). */
export function jobsUsed(jobs: ComputeJob[], since: number, now = Date.now(), cores = availableParallelism(), span = "in that time"): string | undefined {
  const done = jobs.filter(job => job.endedAt !== undefined && job.endedAt >= since && job.endedAt <= now && coresOf(job) !== undefined)
  if (!done.length) return undefined
  const used = done.map(job => coresOf(job)!), longest = Math.max(...done.map(job => job.usage!.elapsedMs ?? 0))
  if (done.length === 1) return `The one job of 10 seconds or more that ended here ${span} ran for ${ran(Math.round(longest / 1000))} and used about ${coreWords(used[0]!)} of the ${cores} processor cores.`
  const average = used.reduce((sum, n) => sum + n, 0) / used.length
  return `The ${done.length} jobs of 10 seconds or more that ended here ${span} used about ${coreWords(average)} of the ${cores} processor cores each on average and ${coreWords(Math.max(...done.map(peakOf)))} at most; the longest ran for ${ran(Math.round(longest / 1000))}.`
}

/**
 * The machines an agent may start a job on by itself: this computer, Kaggle, Colab (its free machine, or any within
 * the units on the account), and Hugging Face while it is paid from credit that is on the account (the same
 * conditions as computeMap).
 */
export const openTo = (resources: ComputeResource[]) => resources.filter(r => r.status === "available"
  && (r.id === "local" || r.id === "kaggle" || (r.id === "colab" && r.balanceUnits !== undefined && r.balanceUnits >= 0) || (r.id === "hf" && r.billingMode === "prepaid" && (r.creditUsd ?? 0) > 0)))
/** A machine whose use is paid from what the person loaded: Hugging Face's credit, Colab's units. */
const paidFrom = (r: ComputeResource) => (r.id === "hf" ? "credit" : r.id === "colab" && (r.balanceUnits ?? 0) > 0 ? "units" : undefined)

/**
 * The connected machines that run nothing at this moment, and that the person requires them at work.
 *
 * Told as a wish ("the person wants what is connected put to use"), it was passed over: in a live run the lead gave
 * one path to Kaggle, that path ran its search on this Mac, and Kaggle, Colab and Hugging Face ran no job in an hour.
 * The person asked, of that run, why the compute was not put to good use, and no longer wanted it left to choice
 * (2026-12-07). So it is a requirement, told to the agent at its start, and this is the measurement it is held
 * against: said by the commands an agent asks (roguescientist goal, roguescientist compute now) and nowhere unasked. What each
 * machine is given is still the agent's to choose, and a machine that cannot take the work is named with the reason,
 * which the person then reads. Credit and units are what the person loaded: spending them stays a judgement, so
 * Hugging Face, and Colab on an account with units, are named as idle and not as required.
 */
export function standsIdle(jobs: ComputeJob[], resources: ComputeResource[], now?: MachineNow): string | undefined {
  const busy = new Set(jobs.filter(job => job.status === "running" || job.status === "queued").map(job => job.provider))
  const idle = openTo(resources).filter(r => r.id !== "local" && !busy.has(r.id))
  const name = (r: ComputeResource) => (r.id === "kaggle" ? "Kaggle" : r.id === "hf" ? "Hugging Face" : r.label)
  const free = idle.filter(r => !paidFrom(r)).map(name), credit = idle.filter(r => paidFrom(r)).map(r => `${name(r)}, paid from ${paidFrom(r)},`)
  // this computer with most of its cores free is idle compute too
  const here = now && now.cpu < 0.5 ? `${machineName()} has about ${Math.round(now.cores * (1 - now.cpu))} of its ${now.cores} processor cores free` : ""
  if (!free.length && !here) return undefined
  const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`)
  const away = free.length ? `${list(free)} ${free.length === 1 ? "runs" : "run"} no job now` : ""
  const what = [here, away].filter(Boolean).join(", and ")
  // The fact and nothing more: that every free machine is to work is told to the agent once, at its start
  // (ORCHESTRATE). The person's rule: Rogue Scientist is the tool and the lead is the AI (2026-12-07).
  return `Standing idle: ${what}.${credit.length ? ` ${credit.join(" and ")} ${credit.length === 1 ? "runs" : "run"} no job either.` : ""}`
}

/**
 * Where the jobs of a stretch of time ran, by machine, in one sentence: "Of the 9 jobs started in that time, all ran
 * on this Mac and none on Kaggle." The compute there is to plan with is every machine that is connected, and a round
 * that left one of them unused is told so as it is told how busy this computer was. A machine the agent cannot start
 * a job on by itself (one the person approves or pays for) is named only when a job ran there.
 */
export function ranWhere(jobs: ComputeJob[], resources: ComputeResource[], since: number, now = Date.now(), span = "in that time"): string | undefined {
  const mine = jobs.filter(job => job.createdAt >= since && job.createdAt <= now)
  if (!mine.length) return undefined
  const name = (id: string) => (id === "local" ? machineName().replace(/^This/, "this") : id === "kaggle" ? "Kaggle" : id === "hf" ? "Hugging Face" : resources.find(r => r.id === id)?.label ?? id)
  const count = (id: string) => mine.filter(job => job.provider === id).length
  // what an agent may start by itself: this computer, Kaggle, Colab (its free machine, or within its units), and
  // Hugging Face while it is paid from credit that is on the account (the same conditions as computeMap)
  const open = openTo(resources).map(r => r.id)
  const ids = [...new Set([...open, ...mine.map(job => job.provider)])]
  if (ids.length < 2) return undefined
  const all = mine.length
  const said = ids.map(id => { const n = count(id); return `${n === all ? "all" : n || "none"} ran on ${name(id)}` })
  return `Of the ${all === 1 ? "one job" : `${all} jobs`} started ${span}, ${said.slice(0, -1).join(", ")} and ${said[said.length - 1]}.`.replace("Of the one job started " + span + ", all ran", "The one job started " + span + " ran").replace(/ and none ran on /, " and none on ")
}
