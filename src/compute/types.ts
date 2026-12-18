export interface ComputeHardware {
  cpuCount?: number
  memoryBytes?: number
  storageBytes?: number
  freeBytes?: number
  gpuName?: string
  gpuMemoryBytes?: number
}

export interface ComputeResource extends ComputeHardware {
  id: string
  label: string
  status: "available" | "connect" | "unavailable"
  message?: string
  accelerators?: { id: string; label: string; eligible?: boolean }[]
  balanceUnits?: number
  unitsPerHour?: number
  /** How the account pays, where the provider says: "prepaid" means only credit loaded before can be spent. */
  billingMode?: string
  /** The account's credit in dollars, where the provider reports it, and its parts with when each ends. */
  /** The account's hours of GPU for the week, where the provider reports them (Kaggle): what is left, the whole, and when the week starts again. */
  gpuHoursLeft?: number
  gpuHoursAllowed?: number
  gpuHoursRefreshAt?: number
  creditUsd?: number
  credits?: { type?: string; usd: number; expiresAt?: number }[]
}

export interface ComputeRuntime extends ComputeHardware {
  id: string
  provider: string
  accelerator: string
  status: "allocating" | "ready" | "releasing" | "released" | "disconnected" | "failed"
  createdAt: number
  allocatedAt?: number
  deadlineAt: number
  maxUnits?: number
  /** An agent's Colab machine, taken within the units on the account: measured as it comes, and given back at once when it does not fit. */
  withinUnits?: boolean
  /** What the machine uses, in Colab's units an hour: the change in the account's rate while it came. */
  unitsPerHour?: number
  /**
   * The conversation that took it, where an agent did. The end of a goal gives back the machines its research paths
   * took: with no name on it, an L4 stood held at 2.73 units an hour with nothing on it for the 24 minutes left of its
   * time after the goal had ended and its jobs were stopped (a live run, 2026-12-17).
   */
  sessionId?: string
  error?: string
}

export interface ComputeUsage {
  remoteSeconds?: number
  estimatedUsd?: number
  elapsedMs?: number
  cpuPercent?: number
  /** Over the whole run, from every look at it: the last look alone says only how the job ended. */
  cpuAveragePercent?: number
  cpuPeakPercent?: number
  memoryBytes?: number
  /** The most memory the job held at any look, on this computer: `memoryBytes` is the last look alone. */
  memoryPeakBytes?: number
  /** What the machine the job ran on has, where the job itself reports it (Kaggle, Hugging Face): the whole that the readings are a part of. */
  cpuCount?: number
  memoryTotalBytes?: number
  gpuMemoryTotalBytes?: number
  gpuPercent?: number
  gpuMemoryBytes?: number
  /** Account-level information belongs on ComputeResource. Use this only for job-level provider measurements. */
  computeUnits?: number
}

export interface TrialDecision {
  recordedAt: number
  lead: { session: string; provider: string; model: string | null }
  helpers: TrialDecision["lead"][]
  modelReason: string
  machineReason: string
  machine: ComputeResource
  baseline: { job: string; score: number }
  direction: "min" | "max"
}
export type TrialOutcome = { status: "improved" | "worse" | "tied"; score: number; improvement: number } | { status: "unscored"; reason: string }

export interface ComputeRequest {
  trial?: import("./trial").TrialPlan
  project: string
  runtimeId: string
  argv: string[]
  name?: string
  inputs?: string[]
  outputs?: string[]
  maxMinutes?: number
  /** What the job needs of the machine. A GPU is asked of a machine elsewhere only when this says so. */
  needs?: "cpu" | "gpu"
  /** Data that is on Kaggle already and is attached to the job there instead of being sent from here. */
  kaggle?: KaggleSources
  /** A name the one who submits gives this submission: sent again with the same name and the same request, it is the same job (service.ts, operationFor). */
  operationId?: string
  /** One of several experiments started together with one command (roguescientist compute batch): the batch, the idea it tries in the agent's words, and what this one varies. */
  batch?: { id: string; name: string; label: string }
}

/** A competition's own data (by the competition's short name) and datasets (owner/name), as Kaggle holds them. */
export interface KaggleSources { competitions?: string[]; datasets?: string[] }

export type JobStatus = "queued" | "running" | RunResult["status"]

export interface HfApproval {
  flavor: string
  image: string
  namespace: string
  microUsdPerMinute: number
}

/**
 * Who or what stopped a job: the end of its goal, an agent, the person (in the Compute pane or by the command in their
 * own terminal), the person quitting with its jobs stopped, its time limit, or its Colab machine given back. The rows of
 * the Compute pane said "stopped" for every one, and the person could not tell their own stop from a goal's end or an
 * agent's choice (2026-12-18).
 */
export type StoppedBy = "goal" | "agent" | "person" | "quit" | "time" | "machine"
export const STOPPED_BY: readonly StoppedBy[] = ["goal", "agent", "person", "quit", "time", "machine"]

export interface ComputeJob {
  sessionId?: string
  /** The name its submission was given, and a digest of what was asked: a second submission under that name is this job, or is refused when it asks for something else. */
  operationId?: string
  /** One of several experiments started together with one command (roguescientist compute batch): the batch, the idea it tries in the agent's words, and what this one varies. */
  batch?: { id: string; name: string; label: string }
  requestDigest?: string
  decision?: TrialDecision
  outcome?: TrialOutcome
  hf?: HfApproval
  /** Set when the job needs a GPU: Kaggle starts its script with one only then. */
  needs?: "gpu"
  kaggle?: KaggleSources
  id: string
  provider: string
  runtimeId: string
  project: string
  name: string
  argv: string[]
  inputs: string[]
  outputs: string[]
  status: JobStatus
  createdAt: number
  startedAt?: number
  endedAt?: number
  deadlineAt?: number
  exitCode?: number
  error?: string
  /** Who or what stopped it, where it was stopped and that is known. */
  stoppedBy?: StoppedBy
  recoverable?: boolean
  metricsPath: string
  logPath: string
  outputDir: string
  usage?: ComputeUsage
}

export interface ComputeArtifact { path: string; absolutePath: string; size: number }

export interface RunContext {
  jobDir: string
  inputDir: string
  outputDir: string
  deadlineAt?: number
  recovering?: boolean
  stopping(): boolean
  log(text: string): void
  usage(usage: ComputeUsage): void
  /**
   * How the job stands on a machine that keeps a queue of its own, said while it is watched: waiting there to be
   * started ("queued"), or started, with the time it started and the time its limit ends counted from then.
   */
  state?(state: { status: "queued" | "running"; startedAt?: number; deadlineAt?: number }): void
}

export interface RunResult {
  usage?: ComputeUsage
  status: "completed" | "failed" | "cancelled" | "disconnected"
  exitCode?: number
  error?: string
  recoverable?: boolean
  /** Who stopped it, where the machine says so: Kaggle ends a run at its time limit a moment before the deadline here. */
  stoppedBy?: StoppedBy
}

/** Provider operations, independent of the UI, agent protocol and experiment format. */
export interface ComputeProvider {
  id: string
  discover(cwd: string): Promise<ComputeResource>
  connect?(): Promise<void>
  /** The machine's hardware, and for a lease within units what it uses an hour and the account's units before it came. */
  allocate?(request: ComputeRuntime): Promise<ComputeHardware & { unitsPerHour?: number; balanceUnits?: number }>
  hasRuntime?(runtime: ComputeRuntime): Promise<boolean>
  release?(runtime: ComputeRuntime): Promise<void>
  run(job: ComputeJob, ctx: RunContext): Promise<RunResult>
}
