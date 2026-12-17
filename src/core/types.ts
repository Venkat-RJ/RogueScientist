/**
 * Core vocabulary shared by every layer. Nothing in here knows about a
 * particular provider or about the terminal UI.
 */

/** How a runtime is reached. Drives grouping in the picker and what the UI may promise. */
export type ProviderKind = "native" | "acp" | "model" | "simulated"

/** What a provider can actually do. The UI reads these instead of assuming. */
export interface Capabilities {
  /** Continue a previous native session by id. */
  resume: boolean
  /** Interrupt a running turn. */
  cancel: boolean
  /** Inject a message while a turn is running. */
  steer: boolean
  /** Asks before consequential actions and waits for an answer. */
  permissions: boolean
  /** Lists models / lets a model be chosen. */
  models: boolean
  /** Switch model inside a live session without restarting it. */
  switchModel: boolean
  /** Reports token usage. */
  usage: boolean
  /** Reports cost. */
  cost: boolean
  /** Streams partial text (as opposed to whole messages). */
  streaming: boolean
}

export type AuthState = "ok" | "missing" | "unknown"
export interface Availability {
  installed: boolean
  version?: string
  path?: string
  /** An existing subscription sign-in reported by a local CLI. Independent of endpoint access. */
  localLogin?: string
  auth: AuthState
  /** Short human explanation, e.g. "Signed in with ChatGPT" or "codex not found on PATH". */
  detail: string
  /** Set when the integration is intentionally left unconfigured (unclear billing, missing key …). */
  blocked?: string
  /** What the agent's own program said of its allowance while it was checked (Antigravity's `agy usage`). */
  limits?: { windows: LimitWindow[]; reached?: string | null }
}

export type ModelCategory = "native" | "hosted" | "open-weight" | "local" | "custom" | "simulated"
export interface ModelInfo {
  id: string
  label: string
  description?: string
  default?: boolean
  /** The reasoning effort Rogue Scientist runs this model at, where it is Rogue Scientist that sets it. */
  effort?: Effort
  /**
   * One of the models of its service that is asked when the service is asked for a view from outside
   * (board/second.ts). Where a service marks none, its usual model is asked.
   */
  thinks?: boolean
}

/** How hard a model is asked to think, least first. Not every model offers every one. */
export const EFFORTS = ["low", "medium", "high", "xhigh", "max", "ultra"] as const
export type Effort = typeof EFFORTS[number]
/** What a model is run at when `wanted` is asked for: that, or the nearest one below it that the model offers, or the least it offers. */
export function effortFor(wanted: Effort, offered: readonly string[]): Effort | undefined {
  const has = EFFORTS.filter(level => offered.includes(level))
  return has.findLast(level => EFFORTS.indexOf(level) <= EFFORTS.indexOf(wanted)) ?? has[0]
}
/** The effort a model of a provider runs at. A model named in full ("claude-sonnet-5-5") is found by the short name it was picked with ("sonnet"). */
export function effortOf(models: readonly ModelInfo[] | undefined, model?: string): Effort | undefined {
  return model ? (models?.find(m => m.id === model) ?? models?.find(m => model.includes(m.id)))?.effort : undefined
}

export function defaultModelId(models: readonly ModelInfo[]) {
  return models.find(model => model.default)?.id ?? models[0]?.id
}

/** A selectable runtime target: provider + optional model. */
export interface Target {
  provider: string
  model?: string
  /** The reasoning effort asked for this one conversation, where its agent takes one. Without it, Rogue Scientist's setting. */
  effort?: Effort
}

export type ToolKind = "exec" | "edit" | "read" | "search" | "fetch" | "think" | "agent" | "mcp" | "other"
/**
 * How a tool ended, as far as Rogue Scientist knows. `unreported`: the turn ended and the agent never said how this tool
 * ended (a launch that never reported back). It is not taken for a success.
 */
export type ToolStatus = "pending" | "running" | "ok" | "error" | "denied" | "cancelled" | "unreported"

/**
 * A subagent an agent started by itself (Claude Code's Task tool, a thread Codex spawns), as the row of the call
 * that started it tells it. Its own tool calls are rows of their own with `by` set to its name.
 */
export interface SubagentState {
  /** What it is called: the last part of Codex's agentPath ("sweep_a"), or the description Claude Code gave its task. */
  name: string
  state: "running" | "completed" | "failed" | "stopped"
  /** What it was asked to do. */
  task?: string
  model?: string
  /** The agent's own counts, when it reports them: tokens it used, tools it called. */
  tokens?: number; tools?: number
  /**
   * The tokens it wrote in all, and the tokens in its context at its last step, when the agent reports them apart
   * (Codex does). `tokens` is then left out: Codex's total counts the whole context again at every step, so after a
   * minute it read 620,633 for a subagent that had written 3,692 and held 51,378 (Experiment 032).
   */
  out?: number; context?: number
  /** When it last did or said anything, in milliseconds. */
  lastAt?: number
  /** The last thing it said it was doing, or its summary once it ended. */
  said?: string
}

/** A command an agent left running in the background (Claude Code reports these as tasks), on the row of the call that started it. */
export interface JobState {
  /** The agent's id for it. */
  id: string
  state: "running" | "completed" | "failed" | "stopped" | "killed"
  /** Where its output goes, when the agent says: a plain file that can be read while it runs. */
  outputFile?: string
  startedAt?: number; endedAt?: number
  /** How it ended, in the agent's own words, once it has ("Background command "Train" was stopped"). */
  summary?: string
}

/** Where a record came from. Kept on every persisted row. */
export type Source =
  | "user" // typed by the person at the keyboard
  | "agent" // generated by a model: a claim, not an observation
  | "tool" // observed result of a tool the agent ran
  | "roguescientist" // produced by Rogue Scientist itself (notices, handoffs, lifecycle)
  | "collab" // message routed between agents
  | "native-history" // read from another application's session file (read-only)

/**
 * One entry of a transcript. `id` is unique within its conversation: it is what the store keys the entry by.
 * It is the provider's own id for the entry unless another entry already has that one (an agent that numbers
 * from 1 again after a restart, or uses one id for a message, its reasoning and a tool). Then `ref` holds the
 * provider's id, which is what its later events about the entry carry.
 */
export type Item =
  | { kind: "user"; id: string; ts: number; text: string; source: "user" | "collab" | "native-history"; from?: string; /** When it was written, where it waited for a turn to end before it was sent on: `ts` is when it was sent on. */ wrote?: number }
  | { kind: "assistant"; id: string; ref?: string; ts: number; text: string; streaming?: boolean; model?: string }
  | { kind: "reasoning"; id: string; ref?: string; ts: number; text: string; streaming?: boolean }
  | {
      kind: "tool"; id: string; ref?: string; ts: number; endedAt?: number
      /** When the tool last gave output, while it ran: a command that has printed nothing for long is said to be quiet. */
      outputAt?: number
      tool: string; toolKind: ToolKind; title: string; status: ToolStatus
      input?: unknown; output?: string; diff?: string; exitCode?: number
      /** Path(s) touched, when the provider reports them. */
      paths?: string[]
      /** For a command: the whole of it as its shell runs it, when the title cannot show all of it (a script of several lines, a long line). */
      command?: string
      /** When the tool began to run, by the agent's own count of how long it has run (Claude Code reports that). Otherwise `ts` stands for it. */
      runningSince?: number
      /** When the agent last said that the tool was still running. */
      reportedAt?: number
      /** The agent looked in on the running command without typing anything (Codex does that while it waits for a command, every ten seconds or so): how often, and when last. */
      checks?: { count: number; at: number }
      /** What the agent typed into the running command, and when, the latest last. Only the last few are kept. */
      typed?: Array<{ at: number; text: string }>
      /** The name of the subagent this call is one of, when it is not the agent's own (see SubagentState.name). */
      by?: string
      /** On the call that started a subagent: that subagent, as last reported. */
      subagent?: SubagentState
      /** On the call that started a command in the background: that job, as last reported. */
      job?: JobState
    }
  | { kind: "notice"; id: string; ts: number; level: "info" | "warn" | "error"; text: string }
  /**
   * The files of the conversation's directory that a turn wrote without an edit the agent reported (what its
   * commands wrote: logs, weights, pictures, a results file), found by looking at the directory when the turn began
   * and when it ended. `more`: how many there were beyond those listed. `text` says it in one line, as it is shown,
   * searched and handed on.
   */
  | { kind: "files"; id: string; ts: number; text: string; files: Array<{ path: string; size: number; change: "new" | "changed" | "removed" }>; more?: number }

export interface PermissionOption {
  id: string
  label: string
  kind: "allow" | "allow-always" | "deny"
}
export interface PermissionRequest {
  id: string
  tool: string
  toolKind: ToolKind
  /** A request that can allow edits or commands even though it is shown as another kind of tool. */
  requiresWritable?: boolean
  title: string
  detail?: string
  options: PermissionOption[]
  /** The agent itself remembers an "always allow" answer, for exactly what it asked. Rogue Scientist then does not widen it to the whole tool. */
  agentRemembers?: boolean
  /** Asked by Rogue Scientist itself rather than by the agent's own tool. The heading says what is being decided. */
  heading?: string
  /** What an "always allow" answer covers, in words, when the tool name alone would not say it. */
  covers?: string
  /**
   * The id of the conversation entry this request is about, when it differs from the request's own id: the agent
   * says which tool call it means, or the entry for that call could not keep the agent's id (see Item.ref).
   */
  toolId?: string
  /** Why the agent says it has to ask, in its own words. Also part of `detail`. */
  reason?: string
  /**
   * Not a permission but a question only the person can answer (which of two designs, whether a plan is right).
   * No mode answers it for them.
   */
  needsPerson?: boolean
  /** The subagent that asks, when it is not the agent itself (see SubagentState.name). The title names it too. */
  by?: string
}

export interface Usage {
  inputTokens?: number
  outputTokens?: number
  cachedTokens?: number
  /** Tokens currently occupying the context window, when the provider exposes it. */
  contextTokens?: number
  contextWindow?: number
  costUsd?: number
  /** What the conversation has used over its whole life, kept by the session engine (Lab.count): a count of the service begins anew with each process, and this does not. */
  spent?: Spent
}
/**
 * Tokens a conversation used, summed: all that was sent (`input`, what was read from the cache included), what of
 * it was read from the cache and what was written to it, and what came back. Kept apart because each has a price
 * of its own (src/core/prices.ts).
 */
export interface Spent { input: number; cached: number; written: number; output: number }

/** One window of an agent's usage allowance, as the agent reports it. */
export interface LimitWindow {
  /** How long the window is, in words: "5 h", "week". */
  name: string
  /** How much of it is used, 0 to 100. */
  usedPercent: number
  /** When it starts afresh, in milliseconds since 1970. */
  resetsAt?: number
}
/**
 * What an agent last said of its allowance. It belongs to the agent's account, not to a conversation: an unattended
 * run that reaches it stops, and nothing said so (the question, 2026-12-05: does Rogue Scientist show everything a
 * person needs to know while agents run).
 */
export interface Limits {
  windows: LimitWindow[]
  /** The agent said a limit is reached, and which. */
  reached?: string
  /** When the agent last said anything of it, in milliseconds. */
  at: number
}

export type TurnEnd = "completed" | "cancelled" | "error" | "limit"

/**
 * The single stream every provider adapter emits. Adapters translate their
 * native wire format into these and nothing else crosses the boundary.
 */
export type AgentEvent =
  | { type: "session"; nativeId?: string; model?: string; cwd?: string; contextWindow?: number }
  | { type: "turn-start"; by?: "agent" }
  | { type: "text-delta"; id: string; text: string }
  | { type: "text"; id: string; text: string }
  | { type: "reasoning-delta"; id: string; text: string }
  | { type: "reasoning"; id: string; text: string }
  | { type: "tool-start"; id: string; tool: string; toolKind: ToolKind; title: string; input?: unknown; paths?: string[]; command?: string; by?: string; subagent?: SubagentState }
  | {
      type: "tool-update"; id: string; title?: string; output?: string; appendOutput?: string; diff?: string; input?: unknown
      /** The agent says the tool is still running, and how long it has run when it says that. */
      progress?: { elapsedMs?: number }
      /** The agent wrote this to the running command. An empty text is a look at the command that typed nothing. */
      stdin?: string
      /** What changed of the subagent this call started, or of the background job: merged into what the row holds. Also after the tool itself has ended. */
      subagent?: Partial<SubagentState>
      job?: Partial<JobState> & { id: string }
    }
  | {
      type: "tool-end"; id: string; status: ToolStatus; output?: string; diff?: string; exitCode?: number
      /**
       * How long the tool ran, by the agent's own count, when it says. A finished row shows this instead of the time
       * since its row appeared: Codex starts a command's item before it asks for approval, and the time the person
       * took to answer is not running time.
       */
      durationMs?: number
    }
  | { type: "permission"; request: PermissionRequest }
  | { type: "permission-resolved"; id: string; optionId: string; by: "user" | "policy" | "provider" }
  /** `used` is what one reply used, of an adapter that counts by the reply and keeps no sum (Claude): added as it is. Without it the counts in `usage` are a running sum, and what they grew by is added. */
  | { type: "usage"; usage: Usage; used?: Partial<Spent> }
  /** What the agent said of its usage allowance: the windows it named replace those of the same name; `reached` null says none is reached. */
  | { type: "limits"; windows: LimitWindow[]; reached?: string | null }
  | { type: "notice"; level: "info" | "warn" | "error"; text: string
      /** The agent's own service made this call wait: for how long, and whether it said "too many requests". Kept
       *  by agent (kv `waits:<agent>`), so that whoever leads can see what running many at once costs there. */
      wait?: { seconds?: number; tooMany: boolean } }
  | { type: "turn-end"; reason: TurnEnd; error?: string }
  /** The underlying process/connection went away. */
  | { type: "closed"; error?: string }
  /** Untranslated provider output, kept for the execution log only. */
  | { type: "raw"; direction: "in" | "out" | "stderr"; data: string }

/**
 * How much an agent may do without asking. `allow-all` answers yes to every request an agent makes, and is what a
 * new installation starts with; `ask` puts every request to the person; `read-only` refuses every change.
 */
export type PermissionMode = "allow-all" | "ask" | "accept-edits" | "read-only"
export const PERMISSION_MODES: PermissionMode[] = ["allow-all", "ask", "accept-edits", "read-only"]

export interface OpenOptions {
  sessionId?: string
  cwd: string
  model?: string
  /** The reasoning effort asked for this conversation alone. Without it the provider runs at Rogue Scientist's setting. */
  effort?: Effort
  /** Native session id to continue. */
  resume?: string
  instructions?: string
  permissionMode: PermissionMode
  /** The conversation only thinks: it is given no tool and no word about a project, and answers in words. */
  thinks?: boolean
  /** Extra per-provider settings from config. */
  settings?: Record<string, unknown>
  /** Earlier turns, for runtimes that keep no session of their own and must be given the conversation again. */
  history?: Array<{ role: "user" | "assistant"; text: string; tool?: { id: string; name: string; args: string } }>
  /**
   * The conversation is in the Laboratory. There the agent is told at its start how research goes, its own goal
   * begins its next turn and gates hold the order, so an adapter holds no turn open and adds no word of its own.
   */
  led?: boolean
  /** Whether this conversation may delegate work to sub agents through delegate_paths. */
  canDelegate?: boolean
  /** MCP servers from the config file, forwarded to runtimes that can use them. */
  mcpServers?: Record<string, { command: string; args?: string[]; env?: Record<string, string> }>
}

/** A live connection to one agent conversation. */
export interface AgentSession {
  /** Start a turn. Rejects if a turn is already running and steering is unsupported. */
  send(prompt: string): Promise<void>
  cancel(): Promise<void>
  respondPermission(requestId: string, optionId: string): Promise<void>
  /** Give the running turn a message of the person, read before its next step. False when no turn runs: then it is sent as any message. */
  steer?(text: string, opts?: { gently?: boolean }): boolean
  setModel?(model: string): Promise<void>
  /** Terminate the underlying process. Idempotent. */
  close(): Promise<void>
  subscribe(listener: (event: AgentEvent) => void): () => void
}

export interface Provider {
  id: string
  name: string
  kind: ProviderKind
  category: ModelCategory
  /** One line shown in pickers. */
  description: string
  capabilities: Capabilities
  /**
   * What an agent that leads is told of this one beyond its name and models, where there is something to know
   * before giving it work: that it is a router to models of several makers, how few requests it allows.
   */
  note?: string
  login?(): Promise<void>
  availability(): Promise<Availability>
  listModels(): Promise<ModelInfo[]>
  open(options: OpenOptions): AgentSession
  /** Optional teardown for shared provider subprocesses (for example, a singleton app-server) on Lab shutdown. */
  shutdown?(): Promise<void> | void
}

export type SessionStatus = "idle" | "working" | "waiting" | "error" | "ended"
export type SessionOrigin = "roguescientist" | "native"

/**
 * The way of working a tab and its conversations are in. General: talking to agents, code, tools, several agents
 * side by side. Laboratory: an experiment, a study or a search that is followed as it goes: its agents are told how
 * to show the work (a brief, a board, a score), and the board opens beside the conversation.
 */
export type Space = "general" | "laboratory"
export const SPACES: readonly Space[] = ["general", "laboratory"]
export const SPACE_NAME: Record<Space, string> = { general: "General", laboratory: "Laboratory" }

export interface SessionRecord {
  id: string
  title: string
  provider: string
  model?: string
  cwd: string
  nativeId?: string
  origin: SessionOrigin
  status: SessionStatus
  createdAt: number
  updatedAt: number
  usage?: Usage
  /** Collaboration run and role this session belongs to, if any. */
  runId?: string
  role?: string
  /** The conversation whose agent asked Rogue Scientist for this one as a helper, if any. */
  parentId?: string
  /** The mode it works in. Not set: general. A helper works in the mode of the conversation that asked for it. */
  space?: Space
  /** Last error shown to the user. */
  error?: string
  /**
   * The mark of the Rogue Scientist process running this session's turn, while the status is working or waiting.
   * A process that starts later reads it to tell a turn that is running elsewhere from one a crash left behind.
   */
  owner?: string
}

export type AttentionKind = "permission" | "question" | "failed" | "blocked" | "completed" | "event"
export interface AttentionItem {
  id: string
  sessionId: string
  kind: AttentionKind
  title: string
  detail?: string
  createdAt: number
  state: "open" | "resolved" | "dismissed"
  resolution?: string
  request?: PermissionRequest
  /** For a permission request: the mark of the Rogue Scientist process whose agent is waiting for the answer. Only that process can deliver one. */
  owner?: string
}

/** A session found in another application's history. Never written to. */
export interface NativeSessionRef {
  provider: string
  nativeId: string
  path: string
  cwd: string
  title: string
  model?: string
  updatedAt: number
  createdAt?: number
  sizeBytes: number
  resumable: boolean
  /** Why it cannot be resumed, when it cannot. */
  readOnlyReason?: string
}

export const uid = (prefix = "") => prefix + crypto.randomUUID().replace(/-/g, "").slice(0, 12)

/**
 * The start of a text, at most `max` long, that never ends on half of a character stored as two (an emoji):
 * the lone half would be replaced when the text is stored, so it would read back different from what was written.
 */
export function cut(text: string, max: number): string {
  if (text.length <= max) return text
  const last = text.charCodeAt(max - 1)
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max)
}
/**
 * The same for text a person reads, with a mark where it stops: a line that simply ends at the limit reads as if
 * that were all there was. At most `max` long, the mark included.
 */
export function short(text: string, max: number): string {
  if (text.length <= max) return text
  return max < 1 ? "" : `${cut(text, max - 1).trimEnd()}…`
}
