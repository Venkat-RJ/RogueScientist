import { createHash, randomUUID } from "node:crypto"
import {
  closeSync, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, rmSync, writeFileSync,
} from "node:fs"
import { join, sep } from "node:path"
import { rogueScientistHome } from "../store/paths"
import { trialDecision } from "./trial"
import { programMissing, scriptNotSent } from "./before-job"
import { failureReason } from "./reason"
import { HF_INPUT_BYTES, hfCredits, hfHardware, hfQuote } from "./hf"
import { colabAccelerators, colabRates, colabUsage } from "./colab"
import { providers } from "./providers"
import { KAGGLE_INPUT_BYTES } from "./kaggle"
import { atomically, childPath, failure, readState, records, requestStop, spawnWorker, stateId, workerAlive, writeState } from "./state"
import type { HfApproval, ComputeArtifact, ComputeJob, ComputeRequest, ComputeResource, ComputeRuntime, StoppedBy } from "./types"

const newId = (kind: string) => `${kind}-${randomUUID().replaceAll("-", "").slice(0, 16)}`
export const activeJob = (job: ComputeJob) => job.status === "queued" || job.status === "running"
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex")
/**
 * A submission that names itself (--operation-id) is one job, however often it is sent. An agent that did not get
 * the reply to a submission sent it again, and the job ran twice. The id of the job comes from the name, so the
 * second submission finds the first; a digest of what was asked tells a retry from another job under the same name.
 * The name counts within one project and one Rogue Scientist home: another home that uses it for the same directory gets a
 * job of its own, so that the two never write into one output directory.
 */
function operationFor(root: string, spec: ComputeRequest, flavor?: string, image?: string) {
  if (spec.operationId === undefined) return undefined
  if (typeof spec.operationId !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/.test(spec.operationId)) throw new Error("An operation id is made of letters, digits, dots, colons, underscores and hyphens, and begins with a letter or a digit. Nothing was started.")
  const project = realpathSync(spec.project)
  const scopeFile = join(root, "operation-scope.json")
  const scope = readState<string>(scopeFile) ?? atomically(root, () => {
    const now = readState<string>(scopeFile)
    if (now) return now
    const made = randomUUID()
    writeState(scopeFile, made)
    return made
  })
  const id = "job-" + sha256(JSON.stringify([scope, project, spec.operationId])).slice(0, 16)
  const asked = { ...spec, sessionId: process.env.ROGUESCIENTIST_SESSION_ID, project, flavor, image }
  // the same request written with its fields in another order is the same request
  const digest = sha256(JSON.stringify(asked, (_key, value) => value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) : value))
  return { id, digest, key: spec.operationId, project }
}
const liveLease = (runtime: ComputeRuntime) => !["released", "failed"].includes(runtime.status)
/**
 * A job nothing writes any more: it has ended, and it is not one that can be taken up again. A job that waits or
 * runs is written by its worker, and one that was lost or can be recovered gets a new worker when it is recovered
 * or stopped (recover, stop): those are the only records of jobs that change.
 */
export const settledJob = (job: ComputeJob) => !activeJob(job) && job.status !== "disconnected" && !job.recoverable
/** The records of a folder, the newest first, put in that order once for each time one of them changed: three panes list thousands of jobs every second. */
const newestFirst = new Map<string, { version: number; rows: Array<[string, { createdAt: number }]> }>()

export function expiration(minutes: number): number {
  if (!Number.isFinite(minutes) || minutes <= 0 || !Number.isSafeInteger(Math.ceil(minutes * 60_000) + Date.now())) {
    throw new Error("Enter a positive, finite number of minutes.")
  }
  return Date.now() + Math.ceil(minutes * 60_000)
}

/** File records are shared by the UI, the agent CLI, and workers that outlive either one. */
/** Dollars as a person reads them: cents, and more places for less than a cent. */
export const money = (n: number) => (n > 0 && n < 0.01 ? n.toFixed(4) : n.toFixed(2))

/** The bytes of a file, or of every file under a directory. Nothing for what is not there: the worker says that itself. */
function bytesUnder(path: string): number {
  try {
    const st = lstatSync(path)
    if (st.isFile()) return st.size
    if (!st.isDirectory()) return 0
    return readdirSync(path).reduce((sum, name) => sum + bytesUnder(join(path, name)), 0)
  } catch { return 0 }
}

/** The conversation that takes a Colab machine, where an agent takes it: the end of its goal gives the machine back (boot.ts, endJobs). */
const tookIt = (): { sessionId?: string } => (process.env.ROGUESCIENTIST_SESSION_ID ? { sessionId: process.env.ROGUESCIENTIST_SESSION_ID } : {})

export class ComputeService {
  constructor(readonly root = join(rogueScientistHome(), "compute")) {}

  /** The job an earlier submission under this name made, for a retry that named no machine: it goes where the first one went. */
  priorOperation(project: string, key: string | undefined): ComputeJob | undefined {
    if (!key) return undefined
    const op = operationFor(this.root, { operationId: key, project, runtimeId: "auto", argv: [] })!
    const stored = this.record<ComputeJob>("jobs", op.id)
    return stored?.operationId === key && stored.project === op.project ? stored : undefined
  }
  /** The job a submission under this name already made, when it asked for the same thing; refused when it asked for something else. */
  private existingOperation(op: ReturnType<typeof operationFor>): ComputeJob | undefined {
    if (!op) return undefined
    const stored = this.record<ComputeJob>("jobs", op.id)
    if (!stored) return undefined
    if (stored.operationId !== op.key || stored.requestDigest !== op.digest || stored.project !== op.project)
      throw new Error(`The operation id "${op.key}" already names another job of this project (${stored.id}), which asked for something else. Give a new job a new id. Nothing was started.`)
    return this.job(stored.id)
  }
  private directory(kind: "jobs" | "runtimes", id: string) { return join(this.root, kind, stateId(id)) }
  private record<T>(kind: "jobs" | "runtimes", id: string) { return readState<T>(join(this.directory(kind, id), "record.json")) }
  private alive(kind: "jobs" | "runtimes", id: string) { return workerAlive(join(this.directory(kind, id), "worker.json")) }

  async discover(cwd: string, only?: string): Promise<ComputeResource[]> {
    if (process.env.ROGUESCIENTIST_LOCAL_CPU_ONLY === "1") {
      if (only && only !== "local") throw new Error("This run is restricted to the local CPU.")
      only = "local"
    }
    if (only && !providers.has(only)) throw new Error("Unknown compute provider: " + only)
    const found = await this.look(cwd, only)
    // every machine as it was last found, kept for a command that has no time to ask the network (lastDiscovered)
    if (!only || process.env.ROGUESCIENTIST_LOCAL_CPU_ONLY === "1") { try { mkdirSync(this.root, { recursive: true }); writeFileSync(join(this.root, "resources.json"), JSON.stringify({ at: Date.now(), resources: found })) } catch { /* found all the same */ } }
    return found
  }

  /**
   * The machines as they were last found, when that was within `withinMs`: a command an agent runs many times a turn
   * (submit, wait) says which machines stand idle, and asking each service again would add seconds to every one.
   * The app looks every half minute while it is open, so what is kept is that fresh.
   */
  lastDiscovered(withinMs = 10 * 60_000): ComputeResource[] | undefined {
    try {
      const kept = JSON.parse(readFileSync(join(this.root, "resources.json"), "utf8")) as { at: number; resources: ComputeResource[] }
      return Date.now() - kept.at <= withinMs && Array.isArray(kept.resources) ? kept.resources : undefined
    } catch { return undefined }
  }

  private look(cwd: string, only?: string): Promise<ComputeResource[]> {
    return Promise.all([...providers.values()].filter(provider => !only || provider.id === only).map(async provider => {
      try { return await provider.discover(cwd) }
      catch (error) { return { id: provider.id, label: provider.id === "colab" ? "Google Colab" : provider.id === "kaggle" ? "Kaggle notebooks" : provider.id === "hf" ? "Hugging Face Jobs" : "Local machine", status: "unavailable", message: failure(error) } }
    }))
  }

  async connect(): Promise<void> {
    const provider = providers.get("colab")
    if (!provider?.connect) throw new Error("Google Colab connection is unavailable.")
    await provider.connect()
  }

  job(id: string): ComputeJob {
    const stored = this.record<ComputeJob>("jobs", id)
    if (!stored) throw new Error(`No compute job named ${id}.`)
    return this.jobAsItStands(id, stored)
  }
  /** A job's record with what only a look at its worker can say: one that should be running and has no worker lost it. */
  private jobAsItStands(id: string, stored: ComputeJob): ComputeJob {
    if (activeJob(stored) && !this.alive("jobs", id)) {
      return { ...stored, status: "disconnected", error: "The compute worker exited without a confirmed job result. Use Recover to check the job." }
    }
    return stored
  }

  runtime(id: string): ComputeRuntime {
    const stored = this.record<ComputeRuntime>("runtimes", id)
    if (!stored) throw new Error(`No compute lease named ${id}.`)
    return this.runtimeAsItStands(id, stored)
  }
  private runtimeAsItStands(id: string, stored: ComputeRuntime): ComputeRuntime {
    if (liveLease(stored) && !this.alive("runtimes", id)) {
      return { ...stored, status: "disconnected", error: "The lease worker exited. Recover or release the runtime to resume cleanup." }
    }
    if (stored.status === "ready" && Date.now() >= stored.deadlineAt) return { ...stored, status: "releasing" }
    return stored
  }

  /**
   * Every record of a kind, as it stands on disk (records in state.ts): the panes list the jobs every second, a long
   * run holds thousands, and only a record that can still be written is asked about at every look. `settled` says
   * which records nothing writes any more. Each row handed out is a copy of its own.
   */
  private listed<T extends { createdAt: number }>(kind: "jobs" | "runtimes", settled: (stored: T) => boolean, standing: (id: string, stored: T) => T, wanted: (stored: T) => boolean = () => true): T[] {
    const folder = join(this.root, kind), now = records<T>(folder, settled)
    let held = newestFirst.get(folder)
    if (!held || held.version !== now.version) newestFirst.set(folder, (held = { version: now.version, rows: [...now.rows].sort((a, b) => b[1].createdAt - a[1].createdAt) }))
    const rows: T[] = []
    for (const [id, stored] of held.rows as Array<[string, T]>) if (wanted(stored)) rows.push({ ...standing(id, stored) })
    return rows
  }

  /**
   * The jobs, or those of one project: sent from its folder or from a folder inside it. A job sent from a folder inside
   * the project is that project's: a lead ran `cd lead/hf1 && roguescientist compute submit`, its Hugging Face job ran
   * on 8 processors, and the Compute pane of the project said nothing of it, so the person saw no Hugging Face job
   * (a live run, 2026-12-17).
   */
  listJobs(project?: string): ComputeJob[] {
    const cwd = project ? realpathSync(project) : undefined
    return this.listed<ComputeJob>("jobs", settledJob, (id, stored) => this.jobAsItStands(id, stored), job => !cwd || job.project === cwd || job.project.startsWith(cwd.endsWith(sep) ? cwd : cwd + sep))
  }
  /** Goes up whenever a record of a job was written, came or went: what is made from the jobs is made again only then. A worker that was lost writes nothing, so what a job that runs is said to be is not in it. */
  jobsVersion(): number { return records<ComputeJob>(join(this.root, "jobs"), settledJob).version }
  /**
   * The mark of a list of the jobs: the records (jobsVersion) and, of the jobs whose record says they are queued or
   * running, which have a worker, since one that lost it is listed as disconnected with nothing written
   * (jobAsItStands). Two lists made under the same mark say the same of every job.
   */
  listMark(): string {
    const now = records<ComputeJob>(join(this.root, "jobs"), settledJob)
    let working = ""
    for (const id of now.open) { const stored = now.rows.get(id); if (stored && activeJob(stored) && this.alive("jobs", id)) working += id + "," }
    return now.version + ":" + working
  }

  listRuntimes(): ComputeRuntime[] {
    return this.listed<ComputeRuntime>("runtimes", runtime => !liveLease(runtime), (id, stored) => this.runtimeAsItStands(id, stored))
  }

  /** Called by the person's approval in Laboratory, and by an agent on an account with no units (Colab's free machine). On units an agent's machine is allocateOnUnits. */
  async allocate(accelerator: string, minutes: number, maxUnits?: number): Promise<ComputeRuntime> {
    if (process.env.ROGUESCIENTIST_LOCAL_CPU_ONLY === "1") throw new Error("This run is restricted to the local CPU.")
    if (maxUnits !== undefined) throw new Error("Colab cannot enforce a compute-unit cap. No allocation was made.")
    if (typeof accelerator !== "string" || !/^[a-z0-9][a-z0-9-]{0,29}$/i.test(accelerator)) throw new Error("Choose an accelerator shown for Colab.")
    const id = newId("roguescientist"), directory = this.directory("runtimes", id)
    const lease: ComputeRuntime = { id, provider: "colab", accelerator, status: "allocating", createdAt: Date.now(), deadlineAt: expiration(minutes), ...tookIt() }
    atomically(this.root, () => {
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      writeState(join(directory, "record.json"), lease)
      spawnWorker(this.root, "lease", id, join(directory, "worker.json"))
    })
    return this.waitFor(() => this.runtime(id), value => value.status !== "allocating", Math.min(60_000, lease.deadlineAt - Date.now()))
  }

  /**
   * What the Colab machines held now can still use, in units: each to the end of its time, at what it was measured to
   * use an hour (one not measured yet, at what its kind used when one was last taken). The account's balance does not
   * hold what a machine will use, so the rest of its time stays set aside until it is given back, as hfHeld.
   */
  colabHeld(except?: string, at = Date.now()): number {
    const rates = colabRates()
    return this.listRuntimes().reduce((sum, lease) => {
      if (lease.provider !== "colab" || lease.id === except || !liveLease(lease)) return sum
      const rate = lease.unitsPerHour ?? rates[lease.accelerator] ?? 0
      return sum + rate * Math.max(0, lease.deadlineAt - at) / 3_600_000
    }, 0)
  }

  /**
   * A Colab machine an agent takes by itself on an account with compute units: any machine Colab offers, within the
   * units on the account (the person's word, 2026-12-17: the same as Hugging Face's prepaid credit). Colab says no rate
   * for a machine before it is taken, so what it uses is measured as it comes, from the change in the account's rate
   * (colab.ts), and one that does not fit the units free is given back at once (unitsOver, asked by the lease worker).
   * Where a machine of its kind was measured before, one that would not fit is refused before Colab is asked.
   */
  async allocateOnUnits(accelerator: string, minutes: number): Promise<ComputeRuntime> {
    if (process.env.ROGUESCIENTIST_LOCAL_CPU_ONLY === "1") throw new Error("This run is restricted to the local CPU.")
    const kind = typeof accelerator === "string" ? accelerator.toLowerCase() : ""
    if (!colabAccelerators.includes(kind)) throw new Error(`Colab offers ${colabAccelerators.join(", ")}. Nothing was started.`)
    const deadlineAt = expiration(minutes)
    // asked of Colab now, not remembered: what is on the account is the most its machines may use
    const account = await colabUsage().catch(() => undefined)
    if (!account) throw new Error("Colab did not report the account's units just now, so what a machine may use is not known. Nothing was started.")
    const rates = colabRates(), known = rates[kind]
    const id = newId("roguescientist"), directory = this.directory("runtimes", id)
    const lease: ComputeRuntime = { id, provider: "colab", accelerator: kind, status: "allocating", createdAt: Date.now(), deadlineAt, withinUnits: true, ...tookIt() }
    atomically(this.root, () => {
      // two machines coming at once would each read the other's part of the change in the account's rate
      const coming = this.listRuntimes().find(other => other.provider === "colab" && other.status === "allocating")
      if (coming) throw new Error(`Colab machine ${coming.id} (${coming.accelerator}) is being taken now. What a machine uses is read from the change in the account's usage rate while it comes, so one is taken at a time. Nothing was started. roguescientist compute status ${coming.id} says when it is there.`)
      const held = this.colabHeld(), free = Math.max(0, account.balanceUnits - held)
      const most = known === undefined ? undefined : known * (deadlineAt - Date.now()) / 3_600_000
      if (most !== undefined && most > free) {
        throw new Error(`A Colab ${kind} machine used ${money(known!)} units an hour when one was last taken, so ${minutes} minutes of it would hold ${money(most)} units, and ${money(free)} of the account's ${money(account.balanceUnits)} units are free${held ? ` (the Colab machines held now hold ${money(held)})` : ""}. Nothing was started. Measured so far, in units an hour: ${Object.entries(rates).map(([name, rate]) => `${name} ${money(rate)}`).join(", ")}.`)
      }
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      writeState(join(directory, "record.json"), lease)
      spawnWorker(this.root, "lease", id, join(directory, "worker.json"))
    })
    const now = await this.waitFor(() => this.runtime(id), value => value.status !== "allocating", Math.min(60_000, deadlineAt - Date.now()))
    // a machine that did not come, or did not fit, is being given back: it is said as it ends
    return now.status === "releasing" && now.error && !now.allocatedAt ? this.waitFor(() => this.runtime(id), value => value.status === "released" || value.status === "failed", 15_000) : now
  }

  /**
   * Whether an agent's machine that has come fits the units free beside the machines held now, and what is said when
   * it does not. Asked by the lease worker inside the coordination lock, with the account's units read before the
   * machine came, so that two agents cannot spend the same units.
   */
  unitsOver(lease: ComputeRuntime, balance: number, at = Date.now()): string | undefined {
    const rate = lease.unitsPerHour
    if (rate === undefined || !(rate > 0)) return "What this machine uses an hour was not measured, so it is not known whether it fits the units on the account. It is given back at once."
    const held = this.colabHeld(lease.id, at), free = Math.max(0, balance - held)
    const most = rate * Math.max(0, lease.deadlineAt - at) / 3_600_000
    if (most <= free) return undefined
    const used = rate * Math.max(0, at - lease.createdAt) / 3_600_000
    return `This Colab ${lease.accelerator} machine uses ${money(rate)} units an hour, measured as it came, so the ${Math.round((lease.deadlineAt - at) / 60_000)} minutes left of its time would hold ${money(most)} units, and ${money(free)} of the account's ${money(balance)} units are free${held ? ` (the Colab machines held now hold ${money(held)})` : ""}. It is given back at once, having used about ${money(used)} units.`
  }

  /**
   * What conversations still hold, by `theirs` (whether a conversation is one of them): their jobs that wait or run,
   * and the Colab machines they took that are still held. The end of a goal stops the one and gives back the other.
   */
  heldBy(theirs: (sessionId?: string) => boolean): { jobs: ComputeJob[]; machines: ComputeRuntime[] } {
    return {
      jobs: this.listJobs().filter(job => (job.status === "running" || job.status === "queued") && theirs(job.sessionId)),
      machines: this.listRuntimes().filter(lease => liveLease(lease) && lease.status !== "releasing" && !!lease.sessionId && theirs(lease.sessionId)),
    }
  }

  async release(id: string): Promise<ComputeRuntime> {
    atomically(this.root, () => {
      const runtime = this.runtime(id)
      if (!liveLease(runtime)) return
      const dir = this.directory("runtimes", id)
      requestStop(dir)
      if (!this.alive("runtimes", id)) spawnWorker(this.root, "lease", id, join(dir, "worker.json"), true)
    })
    return this.waitFor(() => this.runtime(id), value => value.status === "released" || value.status === "failed", 15_000)
  }

  async submit(spec: ComputeRequest): Promise<ComputeJob> {
    if (spec.runtimeId === "hf") throw new Error("Approve the paid job in Laboratory → Compute → Hugging Face Jobs.")
    return this.createJob(spec)
  }

  quoteHf(flavor: string, image: string) { return hfQuote(flavor, image) }

  hfMachines() { return hfHardware() }

  /**
   * What the Hugging Face jobs running (or disconnected while still billing remotely) can cost: each may run to the
   * end of its time. The provider's live balance does not reflect unsettled running jobs yet, so the full ceiling
   * stays reserved until the job settles.
   */
  hfHeld(): number {
    return this.listJobs().reduce((sum, job) => {
      if (job.provider !== "hf" || !job.hf || (!activeJob(job) && job.status !== "disconnected")) return sum
      const most = job.hf.microUsdPerMinute / 1_000_000 * Math.max(0, ((job.deadlineAt ?? job.createdAt) - job.createdAt) / 60_000)
      return sum + Math.max(0, most)
    }, 0)
  }

  /** The Hugging Face credit as the provider reports it now, and what of it a new job may take. */
  async hfCredit(): Promise<{ balance: number; held: number; left: number; billingMode?: string; parts: { type?: string; usd: number; expiresAt?: number }[] }> {
    const credits = await hfCredits(true), held = this.hfHeld()
    return { balance: credits.balanceUsd, held, left: Math.max(0, credits.balanceUsd - held), billingMode: credits.billingMode,
      parts: credits.balances.map(one => ({ type: one.type, usd: one.balanceUsd, expiresAt: one.expiresAt ? Date.parse(one.expiresAt) : undefined })) }
  }

  /**
   * A Hugging Face job an agent starts by itself. Only on an account that pays from prepaid credit: there the credit
   * that was loaded is the most that can be spent, and inside that the agent that leads the work chooses (the
   * person's word, 2026-12-07). On any other account the person approves each job in the Compute pane, as before.
   * The job names the longest it may run, and what that costs at most is worked out before anything is started.
   */
  async submitHfOnCredit(spec: ComputeRequest, flavor: string, image: string): Promise<{ job: ComputeJob; most: number; rate: number; left: number }> {
    if (!spec.maxMinutes || !Number.isSafeInteger(spec.maxMinutes) || spec.maxMinutes < 1) throw new Error("A Hugging Face job is paid by the minute: say the longest it may run with --minutes, as a whole number. Nothing was started.")
    if (!flavor.trim() || !image.trim()) throw new Error("A Hugging Face job needs a machine and an image: --flavor NAME (roguescientist compute prices lists them) and --image IMAGE, for example python:3.12. Nothing was started.")
    if (process.env.NODE_ENV === "test") throw new Error("Live Hugging Face Jobs are disabled during tests.")
    // asked of the provider now, not remembered: what is left is the most this job may cost
    const credit = await this.hfCredit().catch(() => undefined)
    if (!credit) throw new Error("Hugging Face did not report the account's credit just now, so what a job may cost is not known. Nothing was started. Run it on another machine, or try again later.")
    if (credit.billingMode !== "prepaid") throw new Error("This Hugging Face account does not pay from prepaid credit, so a job could cost more than was set aside. Nothing was started. The person starts Hugging Face jobs in Laboratory → Compute.")
    const approval = await hfQuote(flavor.trim(), image.trim())
    const rate = approval.microUsdPerMinute / 1_000_000, most = rate * spec.maxMinutes
    // sent again under its name, it is the job that runs already: nothing more is set aside for it
    const operation = operationFor(this.root, { ...spec, runtimeId: "hf" }, flavor.trim(), image.trim())
    const before = operation && atomically(this.root, () => this.existingOperation(operation))
    if (before) return { job: before, rate, most, left: credit.left }
    if (most > credit.left) throw new Error(`This job could cost up to $${money(most)} (${flavor.trim()} for ${spec.maxMinutes} minutes), and about $${money(credit.left)} of the account's credit is free${credit.held ? " (the jobs running now can still cost $" + money(credit.held) + ")" : ""}. Nothing was started. A smaller machine or a shorter time fits; roguescientist compute prices lists them.`)
    const job = await this.createJob({ ...spec, runtimeId: "hf" }, approval, operation, { balance: credit.balance, most, flavor: flavor.trim(), minutes: spec.maxMinutes })
    return { job, rate, most, left: Math.max(0, credit.balance - this.hfHeld()) }
  }

  async submitApprovedHf(spec: ComputeRequest, approval: HfApproval) {
    if (!process.stdin.isTTY || process.env.NODE_ENV === "test") throw new Error("Interactive approval is required for Hugging Face Jobs.")
    if (spec.runtimeId !== "hf" || !spec.maxMinutes || !Number.isSafeInteger(spec.maxMinutes) || spec.maxMinutes < 1 ||
        !approval.image?.trim() || !approval.namespace || !approval.flavor || !Number.isSafeInteger(approval.microUsdPerMinute) || approval.microUsdPerMinute < 0)
      throw new Error("Review the hardware, image, price and whole-minute time limit.")
    return this.createJob(spec, approval)
  }

  private async createJob(spec: ComputeRequest, hf?: HfApproval, named?: ReturnType<typeof operationFor>, hfBudget?: { balance: number; most: number; flavor: string; minutes: number }): Promise<ComputeJob> {
    const { argv, runtimeId, name } = spec
    if (process.env.ROGUESCIENTIST_LOCAL_CPU_ONLY === "1" && runtimeId !== "local") throw new Error("This run is restricted to the local CPU.")
    if (!Array.isArray(argv) || argv.length === 0 || !argv[0] || argv.some(word => typeof word !== "string" || word.includes("\0"))) {
      throw new Error("Provide an executable and its arguments.")
    }
    if (name !== undefined && (typeof name !== "string" || !name.trim())) throw new Error("Give this job a non-empty name.")
    const project = realpathSync(spec.project)
    // A submission sent again under its name is the job it already made, whatever has changed in the project since.
    const operation = named ?? operationFor(this.root, spec, hf?.flavor, hf?.image)
    if (operation) { const before = atomically(this.root, () => this.existingOperation(operation)); if (before) return before }
    if (!lstatSync(project).isDirectory()) throw new Error("The project must be a directory.")
    if ((spec.inputs !== undefined && !Array.isArray(spec.inputs)) || (spec.outputs !== undefined && !Array.isArray(spec.outputs))) {
      throw new Error("Inputs and outputs must be lists of paths.")
    }
    const inputs = [...new Set((spec.inputs ?? []).map(childPath))], outputs = [...new Set((spec.outputs ?? []).map(childPath))]
    // Kaggle takes only so much with a job. Said here, before anything is started: in a live run a job with a 33 MB
    // file was taken, failed a second later, and its agent had by then told the person that it was queued on Kaggle
    // (2026-12-07). Since then larger files go as a private dataset (kaggle-job.py), and the limit is that one's. A job
    // on Hugging Face takes its files through a private repository of the account (hf-job.py), with a limit of its own.
    // What is known to fail before it starts is said now, and no job is made of it (before-job.ts).
    if (runtimeId === "local") {
      const missing = programMissing(argv[0]!, project, inputs.length > 0)
      if (missing) throw new Error(`${missing} Nothing was started.`)
    } else {
      const left = scriptNotSent(argv, project, inputs)
      const there = runtimeId === "kaggle" ? "Kaggle" : hf ? "Hugging Face" : "that machine"
      if (left) throw new Error(`"${left}" is a file of this project, and ${there} has only the files a job names as inputs: add --input ${left}, and one for each other file the job reads. Nothing was started.`)
    }
    const most = runtimeId === "kaggle" ? KAGGLE_INPUT_BYTES : hf ? HF_INPUT_BYTES : undefined
    if (most !== undefined) {
      const there = runtimeId === "kaggle" ? "Kaggle" : "Hugging Face"
      const sizes = inputs.map(input => ({ input, bytes: bytesUnder(join(project, input)) })).sort((a, b) => b.bytes - a.bytes)
      const total = sizes.reduce((sum, one) => sum + one.bytes, 0), mb = (n: number) => (n / 1024 / 1024).toFixed(n < 1024 * 1024 * 10 ? 1 : 0) + " MB"
      if (total > most) throw new Error(`${there} takes at most ${mb(most)} of input files with a job here, and these are ${mb(total)} (the largest: ${sizes.slice(0, 2).map(one => `${one.input} ${mb(one.bytes)}`).join(", ")}). Nothing was started. Send only what the job reads, or run it on this machine.`)
    }
    let decision: ComputeJob["decision"]
    if (spec.trial) {
      const provider = providers.has(runtimeId) ? runtimeId : this.runtime(runtimeId).provider
      const [machine] = await this.discover(project, provider)
      // The first job of a piece of work is its baseline and has none to name: one was sent with "baseline": null
      // and heard only "Invalid compute ID." (a live run, 2026-12-07).
      if (typeof spec.trial.baseline !== "string" || !spec.trial.baseline.trim()) throw new Error('A decision file names the completed baseline job its attempt is compared with ("baseline": "job-..."), and this one names none. The baseline run itself has no decision file: start it without --decision. Nothing was started.')
      decision = trialDecision(spec.trial, project, this.job(spec.trial.baseline), machine!)
    }
    const requestedEnd = spec.maxMinutes === undefined ? undefined : expiration(spec.maxMinutes)
    // Data that Kaggle holds already (a competition's own files, a dataset) is attached there, not sent from here:
    // the person's point, 2026-12-07: a Kaggle competition has its data in Kaggle's environment already.
    const competitions = [...new Set(spec.kaggle?.competitions ?? [])], datasets = [...new Set(spec.kaggle?.datasets ?? [])]
    if (competitions.length || datasets.length) {
      if (runtimeId !== "kaggle") throw new Error("--competition and --dataset attach data that is on Kaggle, so they go with --runtime kaggle. Nothing was started.")
      const wrong = competitions.find(name => !/^[a-z0-9][a-z0-9-]{1,99}$/.test(name)) ?? datasets.find(name => !/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(name))
      if (wrong) throw new Error(`"${wrong}" is not a name Kaggle uses: a competition is its short name from its address (kaggle.com/competitions/NAME), a dataset is OWNER/NAME. Nothing was started.`)
    }
    const kaggle = competitions.length || datasets.length ? { kaggle: { ...(competitions.length ? { competitions } : {}), ...(datasets.length ? { datasets } : {}) } } : {}
    return atomically(this.root, () => {
      const runtime = runtimeId === "local" || runtimeId === "kaggle" || hf ? undefined : this.runtime(runtimeId)
      if (runtime && (runtime.status !== "ready" || runtime.deadlineAt <= Date.now() ||
          existsSync(join(this.directory("runtimes", runtime.id), "stop")))) {
        throw new Error("That runtime lease is unavailable or has expired.")
      }
      if (runtime && this.listJobs().some(job => job.runtimeId === runtimeId && (activeJob(job) || job.status === "disconnected"))) {
        throw new Error("This runtime already has a job. Wait for it to finish or stop and recover it first.")
      }
      // two submissions under one name that arrive together: the second finds the first here
      const before = this.existingOperation(operation)
      if (before) return before
      // Re-verify HF prepaid credit ceiling inside the coordination lock so concurrent submissions cannot overspend.
      if (hfBudget) {
        const heldNow = this.hfHeld(), leftNow = Math.max(0, hfBudget.balance - heldNow)
        if (hfBudget.most > leftNow) {
          throw new Error(`This job could cost up to $${money(hfBudget.most)} (${hfBudget.flavor} for ${hfBudget.minutes} minutes), and about $${money(leftNow)} of the account's credit is free${heldNow ? " (the jobs running now can still cost $" + money(heldNow) + ")" : ""}. Nothing was started. A smaller machine or a shorter time fits; roguescientist compute prices lists them.`)
        }
      }
      const id = operation?.id ?? newId("job"), directory = this.directory("jobs", id)
      const results = join(project, ".roguescientist-compute")
      mkdirSync(results, { recursive: true, mode: 0o700 })
      if (realpathSync(results) !== results) throw new Error("The project compute output directory must not be a symlink.")
      const outputDir = join(results, id)
      if (operation && existsSync(outputDir)) {
        // a submission that was cut off before its record was written left an empty directory: that one is taken up, and no other
        if (realpathSync(outputDir) !== outputDir || !lstatSync(outputDir).isDirectory() || readdirSync(outputDir).length) throw new Error(`The directory of this operation id (${outputDir}) holds files and no job is on record for it. Look at it before starting the job again. Nothing was started.`)
      } else mkdirSync(outputDir, { mode: 0o700 })
      const job: ComputeJob = {
        id, sessionId: process.env.ROGUESCIENTIST_SESSION_ID, ...(decision ? {decision} : {}), ...(hf ? {hf} : {}), ...(spec.needs === "gpu" ? { needs: "gpu" as const } : {}), ...kaggle, provider: runtime?.provider ?? runtimeId, runtimeId, project, name: name?.trim() || argv[0]!,
        ...(operation ? { operationId: operation.key, requestDigest: operation.digest } : {}),
        ...(spec.batch ? { batch: spec.batch } : {}),
        argv, inputs, outputs, status: "queued", createdAt: Date.now(),
        deadlineAt: runtime ? Math.min(runtime.deadlineAt, requestedEnd ?? Infinity) : requestedEnd ?? (runtimeId === "kaggle" ? expiration(10) : undefined),
        outputDir, metricsPath: join(outputDir, "metrics.jsonl"), logPath: join(outputDir, "run.log"),
      }
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      writeState(join(directory, "record.json"), job)
      spawnWorker(this.root, "job", id, join(directory, "worker.json"))
      return job
    })
  }

  /** Stops a job, with who asks: the row of the job says it once it has stopped. */
  async stop(id: string, by?: StoppedBy): Promise<ComputeJob> {
    atomically(this.root, () => {
      const job = this.job(id)
      if (!activeJob(job) && job.status !== "disconnected") return
      const dir = this.directory("jobs", id)
      requestStop(dir, by)
      if (!this.alive("jobs", id)) spawnWorker(this.root, "job", id, join(dir, "worker.json"), true)
    })
    return this.waitFor(() => this.job(id), value => !activeJob(value), 5000)
  }

  async recover(id: string): Promise<ComputeJob | ComputeRuntime> {
    return atomically(this.root, () => {
      const isJob = id.startsWith("job-")
      const collection = isJob ? "jobs" : "runtimes"
      const record = isJob ? this.job(id) : this.runtime(id)
      if (!this.alive(collection, id) && (record.status === "disconnected" || "argv" in record && record.recoverable)) {
        const dir = this.directory(collection, id)
        if ("argv" in record && record.provider === "colab") {
          const runtime = this.runtime(record.runtimeId)
          if (runtime.status === "released" || runtime.status === "failed") {
            throw new Error("The Colab runtime has ended. It can no longer provide job status or files.")
          }
          if (this.listJobs().some(job => job.id !== id && job.runtimeId === runtime.id && activeJob(job))) {
            throw new Error("Wait for the active job on this Colab runtime before recovering another.")
          }
          record.status = "queued"
          writeState(join(dir, "record.json"), record)
        }
        // A Kaggle job that was stopped is only no longer watched (the notebook runs on there): to recover it is to
        // watch it again, so the earlier stop is taken back. Left in place it ended every recovery at once.
        if ("argv" in record && record.provider === "kaggle") rmSync(join(dir, "stop"), { force: true })
        spawnWorker(this.root, isJob ? "job" : "lease", id, join(dir, "worker.json"), true)
        return Object.assign(record, { recovering: true })
      }
      return record
    })
  }

  wait(id: string, milliseconds: number): Promise<ComputeJob> {
    return this.waitFor(() => this.job(id), value => !activeJob(value), milliseconds)
  }

  private async waitFor<T>(read: () => T, done: (v: T) => boolean, milliseconds: number): Promise<T> {
    const expires = Date.now() + milliseconds
    let value = read()
    while (!done(value) && Date.now() < expires) {
      await Bun.sleep(200)
      value = read()
    }
    return value
  }

  private whys = new Map<string, string | undefined>()
  /** Why a failed job failed, in one line (reason.ts). Read from its log once: a job that has ended does not change. */
  whyFailed(job: ComputeJob): string | undefined {
    if (job.status !== "failed") return undefined
    if (!this.whys.has(job.id)) {
      let log = ""
      try { log = this.logs(job.id) } catch { /* no log to read: the job's own error is the reason */ }
      this.whys.set(job.id, failureReason(job.error, log))
      while (this.whys.size > 512) this.whys.delete(this.whys.keys().next().value!)
    }
    return this.whys.get(job.id)
  }

  logs(id: string): string {
    const job = this.job(id)
    if (!existsSync(job.logPath)) return ""
    const fd = openSync(job.logPath, "r")
    try {
      const size = fstatSync(fd).size, buffer = Buffer.alloc(Math.min(size, 32 * 1024))
      return buffer.subarray(0, readSync(fd, buffer, 0, buffer.length, size - buffer.length)).toString("utf8")
    } finally { closeSync(fd) }
  }

  artifacts(id: string): ComputeArtifact[] {
    const { outputDir } = this.job(id)
    const artifacts: ComputeArtifact[] = []
    const walk = (directory: string, prefix = "") => {
      for (const item of readdirSync(directory, { withFileTypes: true })) {
        if (item.isDirectory() && item.name.startsWith(".colab-transfer-")) continue
        const path = prefix + item.name, absolutePath = join(directory, item.name)
        if (item.isDirectory()) walk(absolutePath, path + "/")
        else if (item.isFile() && path !== "run.log" && path !== "metrics.jsonl") artifacts.push({ path, absolutePath, size: lstatSync(absolutePath).size })
      }
    }
    if (existsSync(outputDir) && realpathSync(outputDir) === outputDir) walk(outputDir)
    return artifacts.sort((a, b) => a.path.localeCompare(b.path))
  }
}
