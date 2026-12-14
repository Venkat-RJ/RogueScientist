/**
 * The Lab is Rogue Scientist's application core: it owns live agent sessions, the
 * attention inbox and persistence. It has no knowledge of the terminal UI and
 * is what the headless CLI drives directly.
 */
import type {
  AgentEvent, AgentSession, AttentionItem, Availability, Item, JobState, Limits, ModelInfo, NativeSessionRef, OpenOptions, PermissionMode, Spent, Usage,
  PermissionOption, PermissionRequest, Provider, SessionRecord, Source, Space, Target,
} from "./types"
import { cut, defaultModelId, short, SPACE_NAME, uid, type Effort } from "./types"
import { spentBefore } from "./spent"
import { Bus } from "./bus"
import { mergeLimits, namedATime, stillReached } from "../providers/limits"
import { findItem, lastAssistantText, reduceItems, settleOpen } from "./reduce"
import { Store } from "../store/db"
import { tildify } from "../store/paths"
import type { Config, ResearchRole } from "../config/schema"
import type { LoadedConfig } from "../config/config"
import type { Dirent } from "node:fs"
import { readdir, realpath, stat } from "node:fs/promises"
import { dirname, join, relative, sep } from "node:path"
import { sleptBetween } from "./awake"

type Tool = Extract<Item, { kind: "tool" }>

// ── what a turn's commands wrote ──────────────────────────────────────────────────────────────────────────────

/** The files under a directory at one moment, by path from the directory, with their size and when each was last written. */
export interface Listing {
  files: Map<string, { size: number; mtime: number }>
  /** Every entry was read: the limits did not cut the listing short. */
  whole: boolean
}
/** How much of a directory is listed: entries read, and levels below it. */
export const LISTED = { most: 5000, depth: 8 }
/** Directories a listing does not go into, besides hidden ones: installed packages and caches, which are not a turn's work. */
const UNLISTED = new Set(["node_modules", "__pycache__", ".venv", "venv"])

/**
 * The files under a directory, without opening any and without following links. Hidden directories, installed
 * packages and caches are left out, and so are the directories in `skip` (by path from `root`). At most `most`
 * entries and `depth` levels: `whole` says whether the limits cut it short.
 */
export async function listDirectory(root: string, skip: string[] = [], limits = LISTED): Promise<Listing> {
  const files = new Map<string, { size: number; mtime: number }>()
  let read = 0, whole = true
  const walk = async (rel: string, level: number): Promise<void> => {
    let entries: Dirent[]
    try { entries = await readdir(rel ? join(root, rel) : root, { withFileTypes: true }) } catch { return }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    const dirs: string[] = [], here: string[] = []
    for (const e of entries) {
      if (++read > limits.most) { whole = false; break }
      const path = rel ? `${rel}/${e.name}` : e.name
      if (e.isFile()) here.push(path)
      else if (e.isDirectory() && !e.name.startsWith(".") && !UNLISTED.has(e.name) && !skip.includes(path)) dirs.push(path)
    }
    await Promise.all(here.map(async path => { try { const st = await stat(join(root, path)); files.set(path, { size: st.size, mtime: st.mtimeMs }) } catch { /* gone again */ } }))
    for (const path of dirs) {
      if (level >= limits.depth || read > limits.most) { whole = false; break }
      await walk(path, level + 1)
    }
  }
  await walk("", 1)
  return { files, whole }
}

export type WrittenFile = { path: string; size: number; change: "new" | "changed" | "removed" }
/**
 * What changed between two listings of a directory, by path. A file the first listing may have missed, because the
 * limits cut it short, is new only when it was written after `since`; and what is missing from a listing that was cut
 * short may only lie beyond its limits, so nothing is said to be removed unless both listings are whole.
 */
export function listingChanges(before: Listing, now: Listing, since: number): WrittenFile[] {
  const out: WrittenFile[] = []
  for (const [path, f] of now.files) {
    const was = before.files.get(path)
    if (!was) { if (before.whole || f.mtime >= since - 2000) out.push({ path, size: f.size, change: "new" }) }
    else if (was.size !== f.size || was.mtime !== f.mtime) out.push({ path, size: f.size, change: "changed" })
  }
  if (before.whole && now.whole) for (const [path, f] of before.files) if (!now.files.has(path)) out.push({ path, size: f.size, change: "removed" })
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

/**
 * What a turn's commands wrote, in one line: a file by its path and what happened to it, and a directory that holds
 * three or more of them as a count. "Written by commands: RESULT.md (new), timings.jsonl (new), 12 new files in runs/".
 */
export function writtenSummary(files: Array<Pick<WrittenFile, "path" | "change">>, most = 6): string {
  const groups = new Map<string, typeof files>()
  for (const f of files) { const cut = f.path.indexOf("/"), key = cut < 0 ? f.path : f.path.slice(0, cut + 1); groups.set(key, [...(groups.get(key) ?? []), f]) }
  const one: Array<{ text: string; n: number }> = [], many: Array<{ text: string; n: number }> = []
  for (const [key, list] of groups) {
    if (!key.endsWith("/") || list.length < 3) { for (const f of list) one.push({ text: `${f.path} (${f.change})`, n: 1 }); continue }
    const same = list.every(f => f.change === list[0]!.change) ? list[0]!.change : undefined, n = list.length
    many.push({ n, text: same === "new" ? `${n} new files in ${key}` : same === "changed" ? `${n} files changed in ${key}` : same === "removed" ? `${n} files removed from ${key}` : `${n} files in ${key}` })
  }
  const all = [...one, ...many], left = all.slice(most).reduce((n, p) => n + p.n, 0)
  return `Written by commands: ${all.slice(0, most).map(p => p.text).join(", ")}${left ? `, and ${left} more ${left === 1 ? "file" : "files"}` : ""}`
}
/** How many of a turn's written files its "files" entry lists by name; the rest are counted. */
const FILES_KEPT = 200

/** The files the turn's edits name, by path from the directory: what the agent reported changing itself. */
function editedPaths(items: Item[], dirs: string[]): Set<string> {
  const out = new Set<string>()
  const rel = (p: string) => {
    let x = p.replace(/\t.*$/, "").trim()
    for (const d of dirs) if (x.startsWith(d + "/")) { x = x.slice(d.length + 1); break }
    return x.replace(/^(?:[ab]\/|\.\/)/, "")
  }
  for (const it of items) {
    if (it.kind !== "tool" || it.toolKind !== "edit" || it.status === "denied" || it.status === "error" || it.status === "cancelled") continue
    for (const p of it.paths ?? []) out.add(rel(p))
    for (const m of (it.diff ?? "").matchAll(/^(?:---|\+\+\+) (.+)$/gm)) if (m[1]!.trim() !== "/dev/null") out.add(rel(m[1]!))
    const named = /^(?:Edit|Write|Create|Update|Delete)\s+(\S.*)$/.exec(it.title)?.[1]
    if (named) out.add(rel(named))
  }
  return out
}

// ── what runs on in the background ────────────────────────────────────────────────────────────────────────────

/** A length of time in its two largest units: "52s", "4m 10s", "1h 2m". */
export function lasted(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000)), min = Math.floor(sec / 60), h = Math.floor(min / 60)
  return sec < 60 ? `${sec}s` : min < 60 ? (sec % 60 ? `${min}m ${sec % 60}s` : `${min}m`) : min % 60 ? `${h}h ${min % 60}m` : `${h}h`
}
/** A background command as the person knows it: what the agent said it is for when it said (Claude Code does), otherwise the command. */
export function jobName(row: Tool): string {
  const input = row.input && typeof row.input === "object" ? (row.input as Record<string, unknown>) : {}
  return typeof input.description === "string" && input.description.trim() ? input.description.replace(/\s+/g, " ").trim() : row.title
}
/** A command an agent left running in the background, as its row last said. */
export interface RunningJob { sessionId: string; itemId: string; what: string; since: number; outputFile?: string }
/** The ends of a background command that are news: it did not finish. */
// "stopped" is the agent's own doing (Claude Code's TaskStop or KillShell, as the adapter records it): its row says so,
// and it is not a failure for the Inbox. A kill from anywhere else, or a failure, is.
const ENDED_BADLY = new Set<JobState["state"]>(["killed", "failed"])
/**
 * What runs on after its call (a subagent, a command left in the background) does not outlive the agent's process.
 * When that is gone, what its rows last said was running is recorded as stopped, so that nothing is shown as running
 * that is not. Returns the same array when nothing was running.
 */
export function settleBackground(items: Item[], now = Date.now()): Item[] {
  const runs = (i: Item) => i.kind === "tool" && (i.subagent?.state === "running" || i.job?.state === "running")
  if (!items.some(runs)) return items
  return items.map(i => (i.kind !== "tool" || !runs(i) ? i : {
    ...i,
    ...(i.subagent?.state === "running" ? { subagent: { ...i.subagent, state: "stopped" as const } } : {}),
    ...(i.job?.state === "running" ? { job: { ...i.job, state: "stopped" as const, endedAt: now } } : {}),
  }))
}

/** One "always allow" answer that still holds. */
export interface Standing {
  /** What it covers, in words. */
  what: string
  /** The tool Rogue Scientist itself answers for from then on, when the answer is kept by Rogue Scientist. */
  tool?: string
  /** The agent was told too and may hold a record of its own, which lasts as long as its process. */
  agent: boolean
}

/**
 * What an "always allow" answer to a request covers, as a phrase. An agent that keeps the answer itself
 * (Codex) remembers exactly what it asked about; otherwise Rogue Scientist answers for the whole tool from then on.
 */
export function standingScope(req: PermissionRequest, option: PermissionOption | undefined, agent: string): string {
  if (req.covers) return req.covers
  if (req.agentRemembers) {
    const what = option?.label.match(/^Always allow (.+?)(?: this session)?$/i)?.[1]
    return `${what ?? "what was asked here"}, for the rest of this ${agent} session`
  }
  return `every later ${req.tool} request in this conversation`
}

/** Who a prompt is from: the person at the keyboard, unless it says otherwise. */
export interface PromptOrigin { source?: "user" | "collab"; from?: string }
export interface TurnEnd {
  reason: string
  error?: string
  /** Transcript items belonging to this turn, before the next queued message starts. */
  items: readonly Item[]
  startedAt?: number
}
type ModePreface = { text: string; from: Space }
const modePrefaceKey = (sessionId: string) => `mode-preface:${sessionId}`

const CLOSED = "Rogue Scientist was closed while this turn was running. The agent process ended with it; send a message to continue."
/** The same, of a conversation that is kept at work (src/board/keep.ts): nothing is asked of the person, so it is no warning. */
const CLOSED_KEPT = "Rogue Scientist was closed while this turn was running. The agent is kept at work here, so it goes on by itself when Rogue Scientist is open again."
/** Whether a notice says that the turn of its conversation ended with the Rogue Scientist that ran it. */
export const saysClosed = (text: string) => text === CLOSED || text === CLOSED_KEPT
const ELSEWHERE = "This conversation has a turn running in another Rogue Scientist window or command."
/** With no key pressed or click for this long, nobody is taken to be at the keyboard. */
export const AWAY_MS = 2 * 60_000
const busy = (r: SessionRecord) => r.status === "working" || r.status === "waiting"
/** A message as one line, short enough for a notice. What the person typed is kept whole in LiveSession.unsent. */
const brief = (text: string, max = 200) => short(text.replace(/\s+/g, " ").trim(), max)
/** A message that is the /steer command, and what follows the word. */
export const steerArg = (text: string): string | undefined => { const m = /^\/steer(?:\s+([\s\S]*))?$/i.exec(text.trim()); return m ? (m[1] ?? "").trim() : undefined }

export interface LiveSession {
  record: SessionRecord
  /** The reasoning effort asked for this conversation alone (a path the one that leads gave its own). Kept while Rogue Scientist runs. */
  effort?: Effort
  /** Read-only prefix loaded from another application's history file. */
  history: Item[]
  historyLoaded: boolean
  items: Item[]
  connCatalog?: string
  conn?: AgentSession
  unsubscribe?: () => void
  /** Where the entries of the current agent connection begin in `items`: an agent's ids mean something within one connection only. */
  connFrom: number
  pending: PermissionRequest[]
  /** Tools the user chose "always allow" for, this session only. */
  allowed: Set<string>
  /** Every "always allow" the person gave here that still holds, in words: shown to them, and what "ask again" takes back. */
  standing: Standing[]
  permissionMode: PermissionMode
  /** It only thinks: its connection is given no tools and nothing about the project (a fresh mind, board/second.ts). */
  thinks?: boolean
  turnStartedAt?: number
  /** The prompt or, for a turn initiated by the agent, the preceding item. */
  turnBoundary?: { id: string; prompt: boolean }
  /** When the agent last said anything in this turn: a word, a tool's output, a change of state. What it is doing when nothing comes is said from this. */
  heardAt?: number
  queued?: boolean
  /** Its turn runs beside the agents that are counted: it holds no slot and gives none on (one that only thinks, see acquire). */
  beside?: boolean
  /** What Rogue Scientist tells the agent in front of the person's next message, once: set when the mode changed after the agent had started. */
  preface?: string
  /** Prompts sent while a turn was running; each is sent when the turn before it completes. */
  backlog: Array<{ text: string; opts: PromptOrigin }>
  /**
   * What the person typed that did not reach the agent: a message queued behind a turn that was stopped or failed,
   * one for a conversation whose turn another Rogue Scientist process is running, or one whose turn could not be recorded.
   * The conversation says so each time. The interface hands the texts back with Lab.takeUnsent.
   */
  unsent: string[]
  /** The turn in progress is run by another Rogue Scientist process (a second window, `roguescientist run` in another terminal): shown here, driven only there. */
  elsewhere?: boolean
  /** When the store was last asked about a conversation that is running elsewhere. */
  lookedAt?: number
  /** Separate from the in-memory status so a failed write can retry against the same owner. */
  storedOwner?: string
  /** Only a new conversation may put back a row that is missing. */
  creating?: boolean
  /** Set while the record could not be stored, to what the database said. It is tried again until it is stored. */
  unsaved?: string
  /** A failed write has been reported in this conversation and nothing has been stored since. */
  failing?: boolean
  dirty: Set<string>
  seq: Map<string, number>
  nextSeq: number
  loaded: boolean
  turnTimer?: ReturnType<typeof setInterval>
  /** Set when Rogue Scientist itself stopped the turn for running too long, so that is not mistaken for a person's choice. */
  /** Rogue Scientist itself is stopping the turn, not a person: what whoever waits for the turn is told, and what is said about messages that were queued behind it. */
  limitHit?: { why: string; unsent: string }
  /** The conversation's directory as it was when the turn in progress began, being read or read: what its commands wrote is told from it at the end. */
  listing?: { at: number; list: Promise<(Listing & { root: string }) | undefined> }
  waiters: Array<(end: { reason: string; error?: string }) => void>
}

export interface LabOptions {
  store: Store
  config: LoadedConfig
  providers: Provider[]
  /** Instructions that apply across sessions, including helpers and headless runs. */
  sharedInstructions?: string
  /** Loads a native transcript on demand. Injected so the core stays free of file-format knowledge. */
  loadNativeItems?: (ref: NativeSessionRef) => Promise<Item[]>
  /** Tells the Lab whether a session is currently in front of the user. */
  isVisible?: (sessionId: string) => boolean
}

export class Lab {
  readonly bus = new Bus()
  readonly store: Store
  private readonly sharedInstructions?: string
  loaded: LoadedConfig
  providers = new Map<string, Provider>()
  availability = new Map<string, Availability>()
  models = new Map<string, ModelInfo[]>()
  /** What each agent last said of its usage allowance, by agent: it belongs to the account, not to a conversation. Kept across starts. */
  limits = new Map<string, Limits>()
  discovering = false
  private discoveryTask?: Promise<void>
  private live = new Map<string, LiveSession>()
  attention: AttentionItem[] = []
  private running = 0
  private queue: Array<{ s: LiveSession; resolve: (got: boolean) => void }> = []
  private flushTimer: ReturnType<typeof setTimeout> | undefined
  /** Running while something could not be stored: it is tried again every two seconds until it is. */
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  /** Set by shutdown: nothing is tried again after it. */
  private stopped = false
  /** When the inbox was last compared with what the store says. */
  private watched = 0
  /** The inbox as the store held it at the last look that read it, with the store's mark of change then. */
  private inboxRead: { mark: string; items: Map<string, AttentionItem> } | undefined
  private loadNativeItems?: LabOptions["loadNativeItems"]
  isVisible: (sessionId: string) => boolean
  /** Called after every turn ends, once the transcript and status are settled. */
  onTurnEnd: Array<(s: LiveSession, end: TurnEnd) => void> = []
  /** Conversations whose turn-end listeners are running right now: what is sent to them meanwhile waits until all have run. */
  private ending = new Set<string>()
  /** When the person last pressed a key or clicked, where there is an interface: after a while without, nobody is there. */
  lastInputAt?: () => number
  /** Whether a conversation is kept working while the person is away (src/board/keep.ts). */
  keptNow?: (sessionId: string) => boolean
  /** Called when a reply of an agent has arrived in full: in the middle of a turn too, between two of its commands. */
  onReply: Array<(s: LiveSession) => void> = []
  /** Called after a conversation has been removed. */
  onSessionDeleted: Array<(sessionId: string) => void> = []
  /** Extra standing instructions for a session's agent, on top of the ones in the config file. */
  instructionsFor?: (s: LiveSession) => string | undefined
  /** Rogue Scientist's own questions to the person that are still unanswered, by session and request. */
  private questions = new Map<string, (optionId: string | undefined) => void>()

  constructor(options: LabOptions) {
    this.store = options.store
    this.sharedInstructions = options.sharedInstructions
    this.loaded = options.config
    for (const p of options.providers) this.providers.set(p.id, p)
    this.loadNativeItems = options.loadNativeItems
    this.isVisible = options.isVisible ?? (() => false)
    this.attention = this.store.attention()
    this.recoverInterrupted()
  }
  get config(): Config { return this.loaded.config }

  /**
   * A turn cannot outlive the Rogue Scientist process that ran it. What a process that has ended left behind is closed off
   * here: its conversations say so instead of showing a spinner forever, and its permission requests leave the
   * inbox. A turn held by another Rogue Scientist process that is running (a second window, `roguescientist run` in another
   * terminal, while this one is only `roguescientist status`) is not this process's to touch. Store.mark is how the two
   * are told apart.
   */
  private recoverInterrupted() {
    let left: SessionRecord[] = []
    try { left = this.store.running() } catch { /* nothing can be read, so nothing is closed off */ }
    for (const row of left) if (!this.store.live(row.owner)) this.interrupt(row)
    this.watch(true)
  }
  /**
   * Close off, in the store, a turn that no running process holds: the conversation is idle again, tools that never
   * reported back are cancelled so that no later turn can make them look finished, and a notice says what happened.
   * Returns the record as stored, or nothing when the turn was not closed off here.
   */
  /** Whether a conversation is kept at work with time left, as written down for the next Rogue Scientist (the keeper's "kept:" record). */
  private keptSaved(id: string, now = Date.now()): boolean {
    try { const k = this.store.get<{ until?: number } | null>(`kept:${id}`, null); return !!k && typeof k.until === "number" && k.until > now + 30_000 } catch { return false }
  }
  private interrupt(stale: SessionRecord): SessionRecord | undefined {
    try {
      return this.store.atomic(() => {
        // read again under the write lock: of several processes that start together, one closes the turn off
        const row = this.store.session(stale.id)
        if (!row || !busy(row) || this.store.live(row.owner)) return undefined
        const now = Date.now(), record: SessionRecord = { ...row, status: "idle", owner: undefined }
        this.store.saveSession(record)
        const items = this.store.items(row.id), settled = settleBackground(settleOpen(items, now), now)
        this.store.updateItems(row.id, settled.filter((x, i) => x !== items[i]))
        const goesOn = this.keptSaved(row.id, now)
        this.store.saveItems(row.id, [{ seq: this.store.nextSeq(row.id), item: { kind: "notice", id: uid("n"), ts: now, level: goesOn ? "info" : "warn", text: goesOn ? CLOSED_KEPT : CLOSED } }])
        return record
      })
    } catch { return undefined } // the database cannot be written now: closed off the next time it is looked at
  }
  /** A stored record as it stands now: a turn in it that no running process holds is closed off first. */
  private current(row: SessionRecord): SessionRecord {
    if (!busy(row) || this.store.live(row.owner)) return row
    let now = this.interrupt(row)
    if (!now) { try { now = this.store.session(row.id) } catch { /* shown as it was read */ } }
    now ??= row
    // not closed off in the store, because that cannot be written: still not shown as running, which it is not
    return busy(now) && !this.store.live(now.owner) ? { ...now, status: "idle", owner: undefined } : now
  }
  /**
   * Bring this process's copy of a conversation in line with the store. Another Rogue Scientist process may have changed
   * it, be running its turn right now, or have ended while running it. Never while a turn of this process's own is
   * in progress or its own record is waiting to be stored: then this copy is the one that counts.
   */
  private sync(s: LiveSession) {
    const id = s.record.id
    if ((busy(s.record) && !s.elsewhere) || s.creating || this.gone.has(id) || this.store.closed) return
    s.lookedAt = Date.now()
    try {
      const stored = this.store.session(id)
      if (!stored) { this.forgetDeleted(s); return }
      const row = this.current(stored), elsewhere = busy(row)
      if (row.updatedAt === s.record.updatedAt && row.status === s.record.status && row.owner === s.record.owner && elsewhere === !!s.elsewhere) {
        if (row.space !== s.record.space) { s.record = row; this.bus.emitSoon(`session:${id}`); this.bus.emitSoon("sessions") }
        return
      }
      if (s.loaded) {
        const work = () => s.items.findLast(i => i.kind !== "notice" && i.kind !== "files")?.id
        const before = work()
        this.flushOne(s)
        if (s.dirty.size || s.unsaved !== undefined || this.gone.has(id)) return // tried again if still present
        this.load(s)
        if (s.conn && (elsewhere || before !== work() || row.provider !== s.record.provider || row.model !== s.record.model)) this.retireConnection(s)
      }
      s.record = row
      s.storedOwner = row.owner
      s.elsewhere = elsewhere || undefined
      this.bus.emitSoon(`session:${id}`)
      this.bus.emitSoon("sessions")
    } catch { /* could not be read now: compared again later */ }
  }

  setProviders(providers: Provider[]) {
    this.discoveryTask = undefined
    this.providers = new Map(providers.map(p => [p.id, p]))
    this.bus.emit("providers")
  }
  setConfig(loaded: LoadedConfig) { this.loaded = loaded; this.bus.emit("config") }

  // ── discovery of what is installed ──────────────────────────────────────
  refreshProviders(): Promise<void> {
    if (this.discoveryTask) return this.discoveryTask
    const registry = this.providers
    this.discoveryTask = this.discover(registry).finally(() => {
      if (this.providers !== registry) return
      this.discoveryTask = undefined
      this.discovering = false
      this.bus.emit("providers")
    })
    return this.discoveryTask
  }

  private async discover(registry: Map<string, Provider>) {
    this.discovering = true
    this.bus.emit("providers")
    await Promise.all([...registry.values()].map(async p => {
      try {
        const a = await p.availability()
        if (this.providers !== registry || this.stopped) return
        this.availability.set(p.id, a)
        this.bus.emit("providers")
        if (a.installed && !a.blocked) {
          const cached = this.store.get<ModelInfo[] | null>(`models:${p.id}`, null)
          if (cached) this.models.set(p.id, cached)
          // the last word on the allowance, until the agent says more
          const known = this.limits.has(p.id) ? undefined : this.store.get<Limits | null>(`limits:${p.id}`, null)
          if (known && Array.isArray(known.windows)) {
            const l = mergeLimits(undefined, { windows: known.windows, ...(stillReached(known, Date.now()) ? { reached: known.reached } : {}) }, Date.now())
            this.limits.set(p.id, { ...l, at: typeof known.at === "number" ? known.at : l.at }); this.bus.emit("limits")
          }
          try {
            const models = await p.listModels()
            if (this.providers !== registry || this.stopped) return
            this.models.set(p.id, models)
            this.bus.emit("providers")
            this.store.set(`models:${p.id}`, models)
          } catch { /* Keep the same last-known list used by the picker. */ }
        }
      } catch (err) {
        if (this.providers === registry && !this.stopped) this.availability.set(p.id, { installed: false, auth: "unknown", detail: (err as Error).message })
      }
    }))
  }
  /** Providers that can be used right now, in display order. */
  usable(): Provider[] {
    return [...this.providers.values()].filter(p => { const a = this.availability.get(p.id); return a?.installed && !a.blocked })
  }
  modelChoices(): Provider[] {
    const choices = this.usable().filter(p => p.kind !== "model" || this.models.get(p.id)?.length)
    const real = choices.filter(p => p.kind !== "simulated")
    return real.length ? real : choices
  }

  /**
   * What an agent does in research: the person's word for it (`research_roles` in the settings), and without one
   * "think" for an agent `thinks_only` names and "both" for every other.
   */
  roleOf(id: string): ResearchRole { return this.config.research_roles?.[id] ?? ((this.config.thinks_only ?? []).includes(id) ? "think" : "both") }
  /** What one model of an agent does in research: the person's word for that model (`model_roles`), and without one what its agent does. */
  modelRole(id: string, model: string): ResearchRole { return this.config.model_roles?.[id]?.[model] ?? this.roleOf(id) }
  /**
   * How an agent stands in research once its models are looked at one by one: it is given paths where one of them
   * may be, and asked to think where one of them may be. The person's example: Claude set to thinking and its
   * Sonnet models to paths stands as "both". An agent that lists no models stands as its own word says.
   */
  standOf(id: string): ResearchRole {
    const ids = (this.models.get(id) ?? []).map(m => m.id)
    if (!ids.length) return this.roleOf(id)
    const roles = ids.map(m => this.modelRole(id, m))
    const paths = roles.some(r => r === "both" || r === "paths"), thinks = roles.some(r => r === "both" || r === "think")
    return paths && thinks ? "both" : paths ? "paths" : thinks ? "think" : "off"
  }
  /** Whether an agent is kept for thinking and given no path. */
  thinksOnly(id: string): boolean { return this.standOf(id) === "think" }
  /** Whether an agent can be given a research path, and whether it can be asked to think: on the model named, and with none named on any of its models. */
  mayResearch(id: string, model?: string): boolean { const r = model === undefined ? this.standOf(id) : this.modelRole(id, model); return r === "both" || r === "paths" }
  mayThink(id: string, model?: string): boolean { const r = model === undefined ? this.standOf(id) : this.modelRole(id, model); return r === "both" || r === "think" }
  /** The models of an agent that may be given a path, or asked to think, of those it lists. */
  modelsFor(id: string, what: "paths" | "think"): string[] {
    return (this.models.get(id) ?? []).map(m => m.id).filter(m => (what === "paths" ? this.mayResearch(id, m) : this.mayThink(id, m)))
  }
  /**
   * The model to name where none was named. None while every model of the agent may do the thing: the agent then
   * takes its own usual one, as it always did. Where the person keeps some of its models from it: its usual model
   * if that may, and else the first that may.
   */
  usualFor(id: string, what: "paths" | "think"): string | undefined {
    const all = this.models.get(id) ?? [], may = this.modelsFor(id, what)
    if (may.length === all.length) return undefined
    const usual = (all.find(m => m.default) ?? all[0])?.id
    return usual && may.includes(usual) ? usual : may[0]
  }
  /** The models the person named for an agent that thinks (`think_models`): none where it is asked on its usual one. */
  thinkModels(id: string): string[] { return this.config.think_models?.[id] ?? [] }
  /** The agents a research path can be given to: those that can be chosen, without the ones kept for the fresh mind. */
  pathChoices(): Provider[] { return this.modelChoices().filter(p => this.mayResearch(p.id)) }

  /**
   * Who can be brought in, as the agent that leads is told. Rogue Scientist prefers none of them, and says so. The
   * person wanted every bias taken out and the choice of any model left to the one that leads, as the core of the
   * product: different models bring different ideas and different approaches (2026-12-07). Until then this marked
   * the agent's own kind, told it to stay alone when a step was clear, and listed the agents in one fixed order: in
   * every live run the two picked were the two listed first. So the list begins at a different place in each
   * conversation, and nothing is said about which model suits what.
   */
  private leadCatalog(s: LiveSession): string | undefined {
    if (s.record.parentId || s.record.runId) return undefined
    const choices = this.pathChoices()
    // a fact, said once: who is here and is not on the list, and why
    const keptOnes = this.modelChoices().filter(p => this.thinksOnly(p.id) && p.id !== s.record.provider).map(p => `${p.id} (${p.name})`)
    let turn = 0
    for (const ch of s.record.id) turn = (turn * 31 + ch.charCodeAt(0)) >>> 0
    const from = choices.length ? turn % choices.length : 0
    // of an agent some of whose models the person keeps from paths, only the others are named
    const partly = choices.filter(p => this.modelsFor(p.id, "paths").length < (this.models.get(p.id) ?? []).length).map(p => `${p.id} (${p.name})`)
    const providers = [...choices.slice(from), ...choices.slice(0, from)].map(p => {
      const ids = this.modelsFor(p.id, "paths")
      // a fact the agent said of itself, and no advice: an agent whose allowance is used up cannot take a task now
      const l = this.limits.get(p.id), now = Date.now()
      const back = l?.windows.filter(w => w.usedPercent >= 100 && w.resetsAt !== undefined && w.resetsAt > now).map(w => w.resetsAt!).sort((a, b) => a - b)[0]
      const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
      const used = l && stillReached(l, now) ? `; it said on ${when(l.at)} that a usage limit of its is reached (${l.reached})${back ? `, back ${when(back)}` : namedATime(l, now) ? "" : ", and named no time: whether that holds now is not known"}` : ""
      return `${p.id} (${p.name}; ${p.note ? p.note + "; " : ""}${ids.length ? "models: " + ids.join(", ") : "provider default"}${used})`
    })
    // what this agent was offered, for roguescientist goal: it names the ones that have had no path yet
    try { this.store.set(`offered:${s.record.id}`, choices.map(p => { const ids = this.modelsFor(p.id, "paths"); return { id: p.id, name: p.name, ...(ids.length > 1 ? { models: ids } : {}), ...(p.note ? { router: true } : {}) } })) } catch { /* said without it */ }
    const most = Math.max(1, this.config.limits.max_concurrent_agents)
    const catalog = `Rogue Scientist lead session ID: ${s.record.id}. Agents available here: ${providers.join(", ") || "none"}. Use these provider and model IDs when discussing model choices. Availability and quota can change. ${most} agents may work at the same time here, you included: one asked for beyond that waits for a free place.${partly.length ? ` Of ${partly.join(", ")} only the models listed are given a path, by the person's setting: a path asked for on another model of ${partly.length > 1 ? "theirs" : "its"} is not started.` : ""}${keptOnes.length ? ` Not on that list, and given no path: ${keptOnes.join(", ")}, which the person keeps for thinking. Rogue Scientist asks them for the view from outside when the best score has hardly moved, and roguescientist think AGENT "question" puts one question to one of them at any time and prints its answer. An agent asked so has no tools and sees nothing of this work: the question has to hold all it needs.` : ""}`
    if (this.config.helpers === "off") return catalog
    return [
      catalog,
      "Every agent and model listed is yours to bring in, and Rogue Scientist prefers none of them: not your own kind, not the ones listed first (the order changes from one conversation to the next), not the ones used before. The person works with several models because different models have different ideas and take different approaches.",
      "When earlier trials are relevant, inspect them with roguescientist research experiments in this project.",
    ].join(" ")
  }
  defaultTarget(paneTarget?: Target): Target | undefined {
    const wanted = this.config.default_agent
    const pinned = paneTarget && this.providers.get(paneTarget.provider)
    if (!pinned && this.loaded.issues.some(issue => issue.needsModelSelection)) return undefined
    const usable = this.usable()
    const pick = pinned || (wanted !== "auto" && usable.find(p => p.id === wanted)) || usable.find(p => p.kind !== "simulated") || usable[0]
    if (!pick) return undefined
    const selected = pinned ? paneTarget?.model : wanted === pick.id ? this.config.default_model : undefined
    const model = selected ?? (pick.kind === "model" ? defaultModelId(this.models.get(pick.id) ?? []) : undefined)
    return { provider: pick.id, model }
  }

  // ── sessions ────────────────────────────────────────────────────────────
  private attach(record: SessionRecord): LiveSession {
    let s = this.live.get(record.id)
    if (s) return s
    s = {
      record, history: [], historyLoaded: false, items: [], connFrom: 0, pending: [], allowed: new Set(), standing: [], backlog: [], unsent: [], dirty: new Set(), seq: new Map(),
      nextSeq: 1, loaded: false, waiters: [], permissionMode: this.config.permission_mode, storedOwner: record.owner,
    }
    this.live.set(record.id, s)
    return s
  }
  /** A session with its transcript loaded. */
  session(id: string): LiveSession | undefined {
    if (this.gone.has(id)) return undefined
    let s = this.live.get(id)
    if (!s) {
      const stored = this.store.session(id)
      if (!stored) return undefined
      const record = this.current(stored)
      s = this.attach(record)
      // a turn that is in progress at this point is run by another Rogue Scientist process
      if (busy(record)) { s.elsewhere = true; s.lookedAt = Date.now() }
    } else if (s.elsewhere && Date.now() - (s.lookedAt ?? 0) >= 500) this.sync(s) // has that turn ended? Asked at most twice a second
    if (this.gone.has(id)) return undefined
    if (!s.loaded) this.load(s)
    return s
  }
  private load(s: LiveSession) {
    const beforeConnection = s.conn ? s.items[s.connFrom - 1]?.id : undefined
    const entries = this.store.itemEntries(s.record.id)
    s.items = entries.map(entry => entry.item)
    s.seq = new Map(entries.map(({ item, seq }) => [item.id, seq]))
    s.nextSeq = (entries.at(-1)?.seq ?? 0) + 1
    s.connFrom = s.conn ? (beforeConnection ? s.items.findIndex(item => item.id === beforeConnection) + 1 : 0) : s.items.length
    s.loaded = true
  }
  /** Sessions with an attached agent process or unfinished work. */
  activeSessions(): LiveSession[] { return [...this.live.values()].filter(s => s.conn || s.record.status === "working" || s.record.status === "waiting") }
  recentSessions(limit = 50): SessionRecord[] {
    const fromDb = this.store.sessions(limit)
    // what this process is running or has not stored yet is newest in memory; anything else may have been changed by another process
    return fromDb.map(r => { const s = this.live.get(r.id); return s && ((busy(s.record) && !s.elsewhere) || s.unsaved !== undefined) ? s.record : this.current(r) })
  }
  /** Whether a conversation's turn is being run by another Rogue Scientist process, so that it can be shown here but not driven. */
  runsElsewhere(sessionId: string): boolean { return !!this.session(sessionId)?.elsewhere }
  /** The person's messages that did not reach the agent (see LiveSession.unsent), handed over once: for putting back where they can be sent again. */
  takeUnsent(sessionId: string): string[] { return this.live.get(sessionId)?.unsent.splice(0) ?? [] }

  createSession(init: { target: Target; cwd: string; title?: string; nativeId?: string; origin?: "roguescientist" | "native"; runId?: string; role?: string; parentId?: string; permissionMode?: PermissionMode; space?: Space; /** It only thinks: no tools. */ thinks?: boolean }): LiveSession {
    const now = Date.now()
    const record: SessionRecord = {
      id: uid("s"), title: init.title ?? "New conversation", provider: init.target.provider, model: init.target.model, cwd: init.cwd,
      nativeId: init.nativeId, origin: init.origin ?? "roguescientist", status: "idle", createdAt: now, updatedAt: now, runId: init.runId, role: init.role, parentId: init.parentId,
      ...(init.space === "laboratory" ? { space: init.space } : {}),
    }
    const s = this.attach(record)
    if (init.target.effort) s.effort = init.target.effort
    s.loaded = true
    s.creating = true
    if (init.permissionMode) s.permissionMode = init.permissionMode
    if (init.thinks) s.thinks = true
    this.save(s) // one that cannot be stored exists all the same: it says so itself, and no turn is started in it until it is stored
    // said the way the rest of the interface says it: the agent by its name, the directory from home; the exact values are kept with the entry
    this.log(s, "session.created", "roguescientist", `Conversation started with ${this.providers.get(record.provider)?.name ?? record.provider}${record.model ? ` (${record.model})` : ""} in ${tildify(record.cwd)}`,
      { agent: record.provider, model: record.model, directory: record.cwd })
    this.bus.emit("sessions")
    return s
  }

  /** Open (or re-open) a conversation that lives in another application's history. */
  openNative(ref: NativeSessionRef): LiveSession {
    const existing = this.store.sessionByNative(ref.provider, ref.nativeId)
    const s = existing ? this.session(existing.id)! : this.createSession({ target: { provider: ref.provider, model: ref.model }, cwd: ref.cwd, title: ref.title, nativeId: ref.nativeId, origin: "native" })
    void this.ensureHistory(s, ref)
    return s
  }
  async ensureHistory(s: LiveSession, ref?: NativeSessionRef) {
    if (s.historyLoaded || s.record.origin !== "native" || !s.record.nativeId || !this.loadNativeItems) return
    ref ??= this.store.nativeOne(s.record.provider, s.record.nativeId)
    if (!ref) { s.historyLoaded = true; return }
    s.historyLoaded = true
    try {
      const all = await this.loadNativeItems(ref)
      // Anything Rogue Scientist recorded itself is shown from its own store, so only the earlier part comes from the file.
      const firstOwn = s.items.find(i => i.kind === "user")?.ts ?? Infinity
      s.history = all.filter(i => i.ts < firstOwn)
    } catch (err) {
      s.history = [{ kind: "notice", id: uid("n"), ts: 0, level: "warn", text: `Could not read the original history: ${(err as Error).message}` }]
    }
    this.bus.emit(`session:${s.record.id}`)
  }

  private touch(s: LiveSession, patch: Partial<SessionRecord> = {}) {
    if (this.gone.has(s.record.id) || this.store.closed) return
    if (s.elsewhere) return // the record is kept by the process that runs the turn: a copy written from here would undo what it wrote
    const statusChanged = patch.status !== undefined && patch.status !== s.record.status
    s.record = { ...s.record, ...patch, updatedAt: Math.max(Date.now(), s.record.updatedAt + 1) }
    // a turn in progress carries the mark of the process running it, so that another Rogue Scientist can tell it from one a crash left behind
    s.record.owner = busy(s.record) ? this.store.mark() : undefined
    this.save(s)
    this.bus.emitSoon(`session:${s.record.id}`)
    if (statusChanged || patch.title !== undefined) this.bus.emit("sessions")
  }
  /** Store a session's record. A failure never stops what is going on: it is said once in the conversation and tried again. */
  private save(s: LiveSession): boolean {
    try {
      if (s.creating) { this.store.saveSession(s.record); s.creating = false }
      else if (!this.store.updateSession(s.record, s.storedOwner)) {
        const row = this.store.session(s.record.id)
        if (!row) this.forgetDeleted(s)
        else { s.record = row; s.storedOwner = row.owner; s.elsewhere = busy(row) || undefined }
        s.unsaved = undefined
        return false
      }
      s.storedOwner = s.record.owner
      s.unsaved = undefined
      return true
    }
    catch (err) { s.unsaved = (err as Error).message; this.storeFailed(s, err); return false }
  }
  private storeFailed(s: LiveSession | undefined, err: unknown) {
    if (s && !s.failing && !this.gone.has(s.record.id)) {
      s.failing = true
      this.setItems(s, reduceItems(s.items, { type: "notice", level: "error", text: `${(err as Error).message}. This conversation is not being saved at the moment. Rogue Scientist tries again every two seconds while it is open; entries of its activity log are lost meanwhile.` }))
    }
    if (this.retryTimer || this.stopped) return
    this.retryTimer = setTimeout(() => { this.retryTimer = undefined; this.flush() }, 2000)
    this.retryTimer.unref?.() // waiting to try again is no reason to keep the program running
  }
  private setItems(s: LiveSession, next: Item[]) {
    if (next === s.items) return
    for (let i = 0; i < next.length; i++) {
      let it = next[i]!
      if (s.items[i] !== it) {
        // A local reducer's timestamp and position can repeat in a second window.
        if (it.kind === "notice" && !s.seq.has(it.id)) next[i] = it = { ...it, id: uid("n") }
        s.dirty.add(it.id)
        if (!s.seq.has(it.id)) s.seq.set(it.id, s.elsewhere ? this.behindStored(s) : s.nextSeq++)
      }
    }
    s.items = next
    this.bus.emitSoon(`session:${s.record.id}`)
    this.flushTimer ??= setTimeout(() => { this.flushTimer = undefined; this.flush() }, 400)
  }
  /**
   * The place of an entry this process writes into a conversation whose turn another process is running (a line
   * that says why a message was not sent): directly behind what that process has stored by now. It takes the
   * number of the last stored entry, and entries with one number are read in the order they were stored. This
   * process's own count is from when it last read the conversation, and the running process goes on counting
   * from its own: a number of this process's making would sort the line in among what is written later.
   * Two such lines written one after the other are stored together, in that order.
   */
  private behindStored(s: LiveSession): number {
    try { return Math.max(1, this.store.nextSeq(s.record.id) - 1) } catch { return s.nextSeq }
  }
  /** Write changed transcript items, and records that could not be stored earlier. Called on a timer and at turn boundaries. */
  flush() {
    if (this.store.closed) return
    for (const s of this.live.values()) this.flushOne(s)
  }
  private flushOne(s: LiveSession) {
    if (this.gone.has(s.record.id)) return
    if (s.unsaved !== undefined && !this.save(s)) return
    if (s.dirty.size) {
      const byId = new Map(s.items.map(i => [i.id, i]))
      // what could not be written stays marked as changed, and is written by a later flush
      try {
        const saved = this.store.atomic(() => {
          const row = this.store.session(s.record.id)
          if (!row) return false
          if (!s.elsewhere && busy(row) && this.store.heldElsewhere(row.owner)) {
            const anchor = this.behindStored(s)
            for (const id of s.dirty) if (byId.get(id)?.kind === "notice") s.seq.set(id, anchor)
          }
          this.store.saveItems(s.record.id, [...s.dirty].flatMap(id => { const item = byId.get(id); return item ? [{ seq: s.seq.get(id)!, item }] : [] }))
          return true
        })
        if (!saved) { this.forgetDeleted(s); return }
      }
      catch (err) { this.storeFailed(s, err); return }
      s.dirty.clear()
    }
    if (!s.failing) return
    s.failing = false
    this.setItems(s, reduceItems(s.items, { type: "notice", level: "info", text: "This conversation is being saved again, with everything that happened in it meanwhile." }))
    this.flushOne(s) // that line as well
  }
  private log(s: LiveSession | undefined, type: string, source: Source, summary: string, data?: unknown) {
    if ((s && this.gone.has(s.record.id)) || this.store.closed) return
    // an entry that cannot be written must not stop the event it describes from being handled
    try { this.store.logEvent({ sessionId: s?.record.id, runId: s?.record.runId, type, source, summary, data }) } catch (err) { this.storeFailed(s, err); return }
    this.bus.emitSoon("events", 150)
  }
  /** The history of typed prompts is a convenience: a prompt that cannot be added to it is still sent. */
  private remember(text: string, cwd: string) { try { this.store.addPrompt(text, cwd) } catch { /* not kept */ } }
  /** A message from the person that is not going to the agent is not dropped: it is kept for the interface to hand back, and in the prompt history. */
  private keep(s: LiveSession, text: string) { s.unsent.push(text); this.remember(text, s.record.cwd) }
  addNotice(sessionId: string, level: "info" | "warn" | "error", text: string) {
    const s = this.session(sessionId)
    if (s) this.setItems(s, reduceItems(s.items, { type: "notice", level, text }))
  }

  /** The mode a conversation works in: its own, or for a helper that of the conversation that asked for it. */
  spaceOf(s: LiveSession | undefined): Space {
    if (!s) return "general"
    const lead = s.record.parentId ? this.session(s.record.parentId) : undefined
    return (lead ?? s).record.space ?? "general"
  }
  /**
   * Put a conversation in another mode. Nothing is stopped and nothing is lost: a turn that runs goes on as it is.
   * An agent is told how to work when its process starts, so one that has started is told of the change with the
   * person's next message (`note`, which `said` writes for that agent), and the conversation says that this is so.
   */
  setSpace(sessionId: string, space: Space, said?: (s: LiveSession) => string | undefined) {
    const s = this.session(sessionId)
    if (!s || s.record.parentId || s.record.runId) return
    const key = modePrefaceKey(sessionId)
    let changed: { started: boolean; reverted: boolean; preface?: ModePreface } | undefined
    try {
      changed = this.store.atomic(() => {
        const row = this.store.session(sessionId)
        if (!row || (row.space ?? "general") === space) return undefined
        const current = this.store.get<ModePreface | null>(key, null)
        const started = !!s.conn || !!row.nativeId || busy(row) || this.store.itemCount(sessionId) > 0
        const reverted = current?.from === space
        const text = started && !reverted ? said?.(s) : undefined
        const preface: ModePreface | undefined = text ? { text, from: current?.from ?? row.space ?? "general" } : undefined
        this.store.setSessionSpace(sessionId, space)
        if (preface || current) this.store.set(key, preface ?? null)
        return { started, reverted, preface }
      })
    } catch (err) {
      this.addNotice(sessionId, "error", `The conversation mode could not be changed: ${(err as Error).message}`)
      return
    }
    if (!changed) { this.sync(s); return }
    s.record = { ...s.record, space: space === "laboratory" ? space : undefined }
    if (!busy(s.record) || s.elsewhere) this.sync(s)
    s.preface = changed.preface?.text
    if (changed.started) {
      const agent = this.providers.get(s.record.provider)?.name ?? "The agent"
      this.addNotice(sessionId, "info", changed.reverted
        ? `${SPACE_NAME[space]} mode again. ${agent} was not told of the change, so there is nothing to tell it.`
        : `${SPACE_NAME[space]} mode from here on. ${s.preface ? `${agent} is told with your next message.` : ""}`.trim())
      this.log(s, "session.mode", "roguescientist", `${SPACE_NAME[space]} mode`, { mode: space, ...(s.preface ? { told: s.preface } : {}) })
    }
    this.bus.emit(`session:${sessionId}`)
    this.bus.emit("sessions")
  }

  private connect(s: LiveSession, catalog: string | undefined): AgentSession {
    if (s.conn) return s.conn
    const provider = this.providers.get(s.record.provider)
    if (!provider) throw new Error(`Provider "${s.record.provider}" is not configured. Pick another agent for this conversation.`)
    const availability = this.availability.get(provider.id)
    if (availability && (!availability.installed || availability.blocked)) throw new Error(`${provider.name} is unavailable: ${availability.blocked ?? availability.detail}`)
    if (s.record.nativeId && !provider.capabilities.resume) throw new Error(`${provider.name} cannot continue an earlier session. Start a new conversation or hand the context off.`)
    // A runtime with no session of its own (a plain model endpoint) only knows what it is sent, so a
    // conversation reopened after a restart is given its earlier turns again. Tool results travel with their calls.
    let history: OpenOptions["history"]
    if (!provider.capabilities.resume) {
      const prior = [...s.history, ...s.items]
      const current = prior.findLastIndex(i => i.kind === "user")
      history = []
      for (const item of prior.slice(0, Math.max(0, current))) {
        if ((item.kind === "user" || item.kind === "assistant") && item.text.trim()) history.push({ role: item.kind, text: item.text })
        else if (provider.kind === "model" && item.kind === "tool") history.push({
          role: "assistant", text: item.output ?? item.status,
          tool: { id: item.id, name: item.tool, args: JSON.stringify(item.input ?? {}) },
        })
      }
      history = history.slice(-40)
    }
    const conn = provider.open({
      history, sessionId: s.record.id, cwd: s.record.cwd, model: s.record.model, effort: s.effort, resume: s.record.nativeId, permissionMode: s.permissionMode,
      // one that only thinks is told nothing of the project, the Laboratory or the other agents: its question holds all it needs
      ...(s.thinks ? { thinks: true } : {}),
      instructions: s.thinks ? undefined : [this.config.instructions, this.sharedInstructions, this.instructionsFor?.(s), catalog].filter(x => x?.trim()).join("\n\n") || undefined,
      settings: this.config.providers[provider.id], mcpServers: this.config.mcp_servers, led: this.spaceOf(s) === "laboratory",
    })
    s.conn = conn
    s.connCatalog = catalog
    s.connFrom = s.items.length // whatever came before is from an earlier connection, whose ids this one may use again
    s.unsubscribe = conn.subscribe(e => {
      if (busy(s.record) && !s.elsewhere) { this.onEvent(s, e); return }
      // A child can still report background work after another window picks up the conversation.
      try {
        this.store.atomic(() => {
          this.sync(s)
          if (s.conn !== conn || s.elsewhere || this.gone.has(s.record.id)) return
          this.onEvent(s, e)
          this.flushOne(s)
        })
      } catch (err) { this.storeFailed(s, err) }
    })
    this.log(s, "process.opened", "roguescientist", `${provider.name} connection opened${s.record.nativeId ? ` (resuming ${s.record.nativeId.slice(0, 8)})` : ""}`)
    return conn
  }

  /** Send a prompt. Never throws: failures become a visible notice and an inbox item. */
  /** The person's message into the turn that runs, shown in the conversation where it was said. False: no turn of this process runs, or its agent takes none. */
  private steer(s: LiveSession, text: string, opts: PromptOrigin & { gently?: boolean } = {}): boolean {
    if (!busy(s.record) || s.elsewhere || !s.conn?.steer?.(text, { gently: opts.gently })) return false
    const source = opts.source ?? "user"
    this.setItems(s, [...s.items, { kind: "user", id: uid("u"), ts: Date.now(), text, source, from: opts.from }])
    this.log(s, "turn.steered", source === "user" ? "user" : "roguescientist", `Said while the agent worked: ${brief(text, 120)}`)
    return true
  }

  /**
   * Something an agent should hear when it happens and not when its turn ends: the report of a research path, a
   * path that failed. One that leads heard of a path dead in its first seconds 2 min 15 s later, when its own turn
   * was over, and put nothing in its place (a live run, 2026-12-08). At work, the agent reads it before its next
   * step and nothing it asked for is interrupted; at rest, it begins a turn as any message does.
   */
  tell(sessionId: string, text: string, opts: PromptOrigin = {}): void {
    const s = this.session(sessionId)
    if (!s || !text.trim()) return
    if (this.steer(s, text.trim(), { ...opts, gently: true })) return
    void this.send(sessionId, text, opts)
  }

  async send(sessionId: string, prompt: string, opts: PromptOrigin = {}): Promise<void> {
    // sent while the listeners of a turn's end run: it waits until every one of them has looked at that turn (endTurn)
    if (this.ending.has(sessionId)) { await new Promise(r => setTimeout(r, 0)); return this.send(sessionId, prompt, opts) }
    const s = this.session(sessionId)
    if (!s) return
    let text = prompt.trim()
    if (!text) return
    const source = opts.source ?? "user"
    // /steer is Rogue Scientist's: what follows it reaches a working agent before its next step, not after its turn
    const steered = source === "user" ? steerArg(text) : undefined
    if (steered !== undefined) {
      if (!steered) return this.addNotice(sessionId, "info", "Write what the agent should know after /steer, for example: /steer use the validation split, not the test split. A working agent reads it before its next step. A message without /steer waits for the turn to end.")
      if (this.steer(s, steered)) return
      // nothing is running, or this agent cannot take a message while it works: it is a message like any other
      text = steered
    }
    if (busy(s.record) && !s.elsewhere) {
      // What Rogue Scientist has to say while a turn runs is said together when it ends, and is one line here however much
      // it is: with a swarm at work, twenty paths that ended were twenty lines in the chat and would have been
      // twenty turns of the one that leads, one after another (a live run, 2026-12-07).
      const more = source === "collab" && s.backlog.some(b => b.opts.source === "collab")
      s.backlog.push({ text, opts })
      if (!more) this.setItems(s, reduceItems(s.items, { type: "notice", level: "info", text: `Queued for when this turn ends: ${brief(text, 80)}${source === "collab" ? " (and what else Rogue Scientist has to report by then)" : ""}` }))
      return
    }
    const input: Item = { kind: "user", id: uid("u"), ts: Date.now(), text, source, from: opts.from }
    let claim: SessionRecord | undefined
    let sequence: number | undefined
    let failed: string | undefined
    try {
      if (s.creating && !this.save(s)) throw new Error(s.unsaved)
      claim = this.store.atomic(() => {
        this.sync(s)
        if (this.gone.has(sessionId) || s.elsewhere) return undefined
        this.flushOne(s)
        const record = this.store.claimTurn(sessionId, this.store.mark(), titleFrom(text))
        if (!record) return undefined
        sequence = this.store.nextSeq(sessionId)
        this.store.saveItems(sessionId, [{ seq: sequence, item: input }])
        return record
      })
    } catch (err) {
      failed = `${(err as Error).message}. Nothing was sent to the agent, because this turn could not be recorded. Check that the file can be written, then send the message again.`
    }
    if (this.gone.has(sessionId)) return
    if (s.elsewhere) {
      // Two processes driving one conversation would each overwrite what the other records, and a message queued
      // here would wait for a turn end that only the other process sees. So it is refused, in words.
      this.setItems(s, reduceItems(s.items, { type: "notice", level: "warn", text: `Not sent. ${ELSEWHERE} Send it again when that turn has ended: ${brief(text)}` }))
      if (source === "user") this.keep(s, text)
      return
    }
    if (!claim && !failed) {
      this.addNotice(sessionId, "warn", "Not sent. This conversation could not be reserved for a turn. Send the message again when it is available.")
      if (source === "user") this.keep(s, text)
      return
    }
    // A prompt that could not be reserved still gives an untitled conversation its title in memory.
    const firstPrompt = s.record.title === "New conversation" && !s.items.some(i => i.kind === "user")
    s.record = claim ?? { ...s.record, status: "working", error: undefined, ...(firstPrompt ? { title: titleFrom(text) } : {}) }
    s.storedOwner = claim?.owner
    s.turnStartedAt = undefined
    s.turnBoundary = { id: input.id, prompt: true }
    if (claim && sequence !== undefined) {
      s.seq.set(input.id, sequence)
      s.nextSeq = sequence + 1
    }
    this.setItems(s, [...s.items, input])
    if (claim) s.dirty.delete(input.id)
    this.bus.emit("sessions")
    if (source === "user") this.remember(text, s.record.cwd)
    this.log(s, "prompt", source, short(text, 200), { text, from: opts.from })

    if (!(await this.acquire(s))) return // cancelled while waiting for a slot: it never held one
    if ((s.record.status as string) !== "working") { this.release(s); return }
    let note: ModePreface | undefined
    try {
      // A turn whose start cannot be recorded is not run: no other Rogue Scientist process could tell that it is in
      // progress, and nothing of it would be kept. The message stays in the conversation and is handed back.
      if (failed) {
        if (source === "user") s.unsent.push(text)
        throw new Error(failed)
      }
      s.turnStartedAt = s.heardAt = Date.now()
      this.listAtStart(s)
      // Wait for in-flight discovery, including model IDs, before telling a lead its choices.
      while (this.discoveryTask && !s.record.parentId && !s.record.runId) await this.discoveryTask
      if (this.stopped || s.record.status !== "working" || s.turnBoundary?.id !== input.id) return
      const catalog = this.leadCatalog(s)
      const conn = this.connect(s, catalog)
      const catalogUpdate = catalog !== s.connCatalog && catalog ? "Rogue Scientist refreshed the model list. " + catalog : undefined
      this.watchTurn(s)
      // what Rogue Scientist has to tell the agent since it started (a change of mode) goes in front of the person's words, once
      note = source === "user" ? this.takeModePreface(s) : undefined
      await conn.send([catalogUpdate, note?.text, text].filter(Boolean).join("\n\n"))
      if (s.conn === conn) s.connCatalog = catalog
    } catch (err) {
      if (note) this.restoreModePreface(s, note)
      this.onEvent(s, { type: "turn-end", reason: "error", error: (err as Error).message })
    }
  }
  private takeModePreface(s: LiveSession): ModePreface | undefined {
    const key = modePrefaceKey(s.record.id)
    if (!this.store.get<ModePreface | null>(key, null)) { s.preface = undefined; return undefined }
    let note: ModePreface | null = null
    try {
      note = this.store.atomic(() => {
        const latest = this.store.get<ModePreface | null>(key, null)
        if (latest) this.store.set(key, null)
        return latest
      })
    } catch (err) { this.storeFailed(s, err) }
    s.preface = undefined
    return note ?? undefined
  }
  private restoreModePreface(s: LiveSession, note: ModePreface) {
    const key = modePrefaceKey(s.record.id)
    try {
      this.store.atomic(() => {
        const row = this.store.session(s.record.id)
        if (!row || (row.space ?? "general") === note.from || this.store.get<ModePreface | null>(key, null)) return
        this.store.set(key, note)
        s.preface = note.text
      })
    } catch (err) { this.storeFailed(s, err) }
  }
  /**
   * The limits of a turn. A turn that runs long is not wrong: training takes hours. One from which nothing at all has
   * come for `max_quiet_minutes` (no word, no tool output, no sign of a model call; a request waiting for the person
   * does not count) has most likely stopped answering, and is stopped, with the reason said. `max_turn_minutes`, when
   * set, stops a turn at that age whatever runs in it.
   */
  private watchTurn(s: LiveSession) {
    clearInterval(s.turnTimer)
    const wall = this.config.limits.max_turn_minutes, quiet = this.config.limits.max_quiet_minutes
    if (!(wall > 0) && !(quiet > 0)) return
    const name = this.providers.get(s.record.provider)?.name ?? "the agent"
    s.turnTimer = setInterval(() => {
      if (!busy(s.record) || s.elsewhere || s.limitHit) return
      const now = Date.now()
      // time the computer slept is no time of the turn and no quiet of the agent (src/core/awake.ts)
      const awake = (since: number) => now - since - sleptBetween(since, now)
      const why = wall > 0 && s.turnStartedAt && awake(s.turnStartedAt) >= wall * 60_000 ? `the turn ran for ${wall} minutes, the most limits.max_turn_minutes allows`
        : quiet > 0 && !s.pending.length && s.heardAt && awake(s.heardAt) >= quiet * 60_000 ? `nothing came from ${name} for ${quiet} minutes (limits.max_quiet_minutes): no word, no output, no model call`
        : undefined
      if (!why) return
      clearInterval(s.turnTimer); s.turnTimer = undefined
      s.limitHit = { why, unsent: "the turn was stopped at a limit" }
      this.addNotice(s.record.id, "warn", `Rogue Scientist stopped the turn: ${why}.`)
      void this.cancel(s.record.id)
    }, Math.min(15_000, Math.max(1000, Math.min(...[wall, quiet].filter(n => n > 0)) * 60_000 / 4)))
    s.turnTimer.unref?.()
  }
  private async acquire(s: LiveSession) {
    const max = Math.max(1, this.config.limits.max_concurrent_agents)
    // One that leads does not wait behind its own sub agents. With 26 paths and room for 24, the agent that leads
    // stood in line for a slot that only its own paths could free, while their reports and the person's words
    // queued behind it (live runs, 2026-12-07). It is let in beyond the number, and gives no slot on when it ends.
    // One that only thinks holds no slot: it is one question to a service and runs nothing here. Its time to answer
    // (five minutes in a round of a plateau) ran while it stood in line behind paths that hold their slots for an
    // hour, so with the slots full every mind was ended before it was asked, and the round still counted as asked.
    if (s.thinks) { s.beside = true; return true }
    if (this.running >= max && !this.leadsWorkAtSlots(s)) {
      s.queued = true
      this.addNotice(s.record.id, "info", `Waiting for a free slot (${max} agents may run at once).`)
      const got = await new Promise<boolean>(resolve => this.queue.push({ s, resolve }))
      s.queued = false
      return got // the slot is handed over by release(), so it is already counted
    }
    this.running++
    return true
  }
  /** Whether a conversation under this one holds a slot now. */
  private leadsWorkAtSlots(s: LiveSession): boolean {
    for (const x of this.live.values()) {
      if (x === s || x.queued || (x.record.status !== "working" && x.record.status !== "waiting")) continue
      for (let up = x.record.parentId, n = 0; up && n < 16; up = this.live.get(up)?.record.parentId, n++) if (up === s.record.id) return true
    }
    return false
  }
  private release(s?: LiveSession) {
    if (s?.beside) { s.beside = false; return }
    // a turn let in beyond the number (see acquire) frees nothing for the line
    if (this.running > Math.max(1, this.config.limits.max_concurrent_agents)) { this.running--; return }
    const next = this.queue.shift()
    if (next) next.resolve(true) // hand the slot straight to the next in line
    else this.running = Math.max(0, this.running - 1)
  }
  /** A session cancelled while waiting for a slot leaves the line without disturbing anyone else. */
  private leaveQueue(s: LiveSession) {
    const at = this.queue.findIndex(q => q.s === s)
    if (at >= 0) this.queue.splice(at, 1)[0]!.resolve(false)
  }

  private onEvent(s: LiveSession, e: AgentEvent) {
    if (e.type !== "raw") s.heardAt = Date.now()
    // a command left running in the background that the agent now says did not finish: told once the row says so
    let jobEnd: { row: Tool; job: JobState } | undefined
    switch (e.type) {
      case "raw":
        this.log(s, `raw.${e.direction}`, "roguescientist", short(e.data, 300), e.data.length > 300 ? e.data.slice(0, 20_000) : undefined)
        return
      case "session": {
        const patch: Partial<SessionRecord> = {}
        if (e.nativeId && e.nativeId !== s.record.nativeId) patch.nativeId = e.nativeId
        if (e.model && e.model !== s.record.model) patch.model = e.model
        if (e.contextWindow) patch.usage = { ...s.record.usage, contextWindow: e.contextWindow }
        if (Object.keys(patch).length) this.touch(s, patch)
        return
      }
      case "usage":
        // A figure the event leaves out keeps the one already known. One it names without a value is taken away:
        // that is how an adapter says the counts of the last turn no longer hold.
        this.touch(s, { usage: { ...s.record.usage, ...e.usage, spent: this.count(s, e) } })
        return
      case "limits": {
        const id = s.record.provider, before = this.limits.get(id)
        const now = mergeLimits(before, e, Date.now())
        this.limits.set(id, now)
        try { this.store.set(`limits:${id}`, now) } catch { /* said again by the agent at its next turn */ }
        if (now.reached && !before?.reached) this.log(s, "limits.reached", "agent", `${this.providers.get(id)?.name ?? id} said a usage limit is reached: ${now.reached}`)
        this.bus.emit("limits")
        return
      }
      case "turn-start":
        // the agent resumed on its own after background work: show it as working so the reply is not a surprise
        if (e.by === "agent" && !busy(s.record)) {
          let claim: SessionRecord | undefined
          try { claim = this.store.claimTurn(s.record.id, this.store.mark()) } catch (err) { this.storeFailed(s, err) }
          if (!claim) { this.sync(s); return }
          s.record = claim
          s.storedOwner = claim.owner
          const last = s.items.at(-1)
          s.turnBoundary = last ? { id: last.id, prompt: false } : undefined
          this.running++
          s.turnStartedAt = s.heardAt = Date.now()
          this.listAtStart(s)
          this.watchTurn(s)
          if (s.pending.length) this.touch(s, { status: "waiting" })
          else this.bus.emit("sessions")
          this.log(s, "turn.resumed", "agent", "Agent continued on its own after background work")
        }
        return
      case "permission": {
        const req = this.placed(s, e.request)
        const policy = this.policyFor(s, req)
        if (policy) {
          this.log(s, "permission.auto", "roguescientist", `${policy.kind === "deny" ? "Denied" : "Allowed"} by policy: ${req.title}`, req)
          void s.conn?.respondPermission(req.id, policy.id)
          return
        }
        if (this.changes(s, req)) {
          // Read-only allows no change, and this request offers no answer that refuses it. Put to a person it could
          // only be allowed, so the turn is stopped instead: the one way left to say no.
          this.log(s, "permission.auto", "roguescientist", `Turn stopped by policy, the request cannot be refused: ${req.title}`, req)
          this.addNotice(s.record.id, "warn", `This conversation is read-only. The agent asked for "${short(req.title, 120)}" and offered no answer that refuses it, so the turn was stopped and nothing was changed.`)
          s.limitHit = { why: `the conversation is read-only and "${short(req.title, 120)}" could not be refused`, unsent: "the turn was stopped to keep the conversation read-only" }
          void this.cancel(s.record.id)
          return
        }
        s.pending.push(req)
        if (s.record.status === "working") this.touch(s, { status: "waiting" })
        else this.bus.emit("sessions") // asked outside a turn (a background subagent): shown and answerable, the session stays idle
        this.raise({ sessionId: s.record.id, kind: "permission", title: req.title, detail: req.detail, request: req, id: `perm-${s.record.id}-${req.id}` })
        this.log(s, "permission.requested", "agent", req.title, req)
        return
      }
      case "permission-resolved": {
        s.pending = s.pending.filter(p => p.id !== e.id)
        this.resolveAttention(`perm-${s.record.id}-${e.id}`, `${e.optionId} (${e.by})`)
        if (!s.pending.length && s.record.status === "waiting") this.touch(s, { status: "working" })
        if (e.by !== "user") this.log(s, "permission.resolved", "roguescientist", `Permission ${e.optionId} (decided by ${e.by})`, e) // the user's own answer is logged where it is given
        return
      }
      case "tool-start":
        this.log(s, "tool.start", "agent", e.title, { tool: e.tool, input: e.input })
        break
      case "tool-update":
        if (e.job) jobEnd = this.jobEnding(s, e)
        break
      case "tool-end": {
        // what the tool actually returned: an observation, unlike the agent's prose
        const tool = s.items[findItem(s.items, "tool", e.id, s.connFrom)] as Extract<Item, { kind: "tool" }> | undefined
        this.log(s, "tool.end", "tool", `${tool?.title ?? e.id} → ${e.status}${e.exitCode !== undefined ? ` (exit ${e.exitCode})` : ""}`, { status: e.status, exitCode: e.exitCode, output: e.output?.slice(0, 4000) })
        break
      }
      case "text":
        this.log(s, "message", "agent", short(e.text, 200))
        break
      case "notice":
        this.log(s, "notice", "roguescientist", e.text)
        if (e.wait) {
          // kept by agent, for roguescientist goal: what many calls at once cost on one subscription is a fact for whoever
          // decides how many paths run there side by side
          try {
            const key = `waits:${s.record.provider}`, at = Date.now()
            const kept = (this.store.get<Array<{ at: number; seconds?: number; tooMany: boolean; from: string; model?: string }> | null>(key, null) ?? []).filter(w => at - w.at < 3_600_000)
            this.store.set(key, [...kept, { at, ...e.wait, from: s.record.id, ...(s.record.model ? { model: s.record.model } : {}) }].slice(-400))
          } catch { /* the notice itself is in the log */ }
        }
        break
      case "closed":
        s.unsubscribe?.()
        s.conn = undefined
        s.unsubscribe = undefined
        this.agentForgot(s)
        this.log(s, "process.closed", "roguescientist", e.error ? `Agent process ended: ${e.error}` : "Agent process ended")
        if (busy(s.record) && !s.elsewhere) this.onEvent(s, { type: "turn-end", reason: "error", error: e.error ?? "The agent process ended before the turn finished." })
        this.agentEnded(s)
        this.bus.emit("sessions")
        return
      case "turn-end":
        this.endTurn(s, e)
        return
    }
    // the agent's ids are looked up among the entries of this connection only, and never taken for an earlier one's
    this.setItems(s, reduceItems(s.items, e, Date.now(), s.connFrom))
    if (e.type === "text") for (const listener of this.onReply) { try { listener(s) } catch (err) { this.log(s, "listener.failed", "roguescientist", (err as Error).message) } }
    // a request can come before the tool call it is about: it is pointed at that entry once there is one
    if (e.type === "tool-start" && s.pending.length) s.pending = s.pending.map(p => this.placed(s, p))
    if (jobEnd) this.jobEnded(s, jobEnd.row, jobEnd.job)
  }
  /**
   * Whether this update says that a command left running in the background ended without finishing (stopped, killed,
   * failed), where the row did not say so already. What the update says is merged into what the row holds, as the
   * transcript does it, so this is the job as the row will show it.
   */
  private jobEnding(s: LiveSession, e: Extract<AgentEvent, { type: "tool-update" }>): { row: Tool; job: JobState } | undefined {
    const row = s.items[findItem(s.items, "tool", e.id, s.connFrom)]
    if (row?.kind !== "tool" || !e.job) return undefined
    const was = row.job?.id === e.job.id ? row.job : undefined
    const job = { ...was, ...e.job } as JobState
    return job.state && ENDED_BADLY.has(job.state) && !(was && ENDED_BADLY.has(was.state)) ? { row, job } : undefined
  }
  /**
   * A command the agent left running in the background did not finish. Whoever left it running is often not looking:
   * the conversation says what it was, how long it ran and where its output is, and so does the Inbox.
   */
  private jobEnded(s: LiveSession, row: Tool, job: JobState) {
    const said = jobName(row), from = job.startedAt ?? row.runningSince ?? row.ts, to = job.endedAt ?? Date.now()
    const how = job.state === "killed" ? "was killed" : job.state
    const what = said === row.title ? `"${row.title}"` : `"${row.title}" (${said})`
    const text = `The background command ${what} ${how}${to - from >= 1000 ? ` after ${lasted(to - from)}` : ""}.${job.outputFile ? ` Its output is in ${this.near(s, job.outputFile)}.` : ""}`
    this.setItems(s, reduceItems(s.items, { type: "notice", level: "warn", text }))
    this.raise({ id: `job-${s.record.id}-${job.id}`, sessionId: s.record.id, kind: "failed", title: `${s.record.title}: a background command ${how}`, detail: text })
    this.log(s, "job.ended", "agent", text, { job, tool: row.id })
  }
  /** A path as the person reads it: from the conversation's directory when it is inside it, otherwise from home. */
  private near(s: LiveSession, path: string): string {
    const dir = s.record.cwd.endsWith("/") ? s.record.cwd : s.record.cwd + "/"
    return path.startsWith(dir) ? path.slice(dir.length) : tildify(path)
  }

  /**
   * A tool that waited for the person's answer begins to run when it is allowed: its row counts from then, and the
   * time it waited is not time it ran. Codex starts the item before it asks, and in Experiment 033 a command allowed
   * after half a minute read "32s" when it had run for 2. Kept on the item, so a row drawn again keeps it.
   */
  private startsNow(s: LiveSession, req: PermissionRequest) {
    const wanted = req.toolId ?? req.id
    let at = s.items.findIndex((i, n) => n >= s.connFrom && i.kind === "tool" && i.id === wanted)
    if (at < 0) at = findItem(s.items, "tool", wanted, s.connFrom)
    const row = s.items[at]
    if (row?.kind !== "tool" || (row.status !== "running" && row.status !== "pending") || row.runningSince !== undefined) return
    const next = [...s.items]
    next[at] = { ...row, runningSince: Date.now() }
    this.setItems(s, next)
  }

  /** The conversation's directory as it is now, by its real path, without Rogue Scientist's own home when that lies inside it. */
  private async listing(cwd: string): Promise<(Listing & { root: string }) | undefined> {
    try {
      const root = await realpath(cwd)
      const home = await realpath(dirname(this.store.path)).catch(() => dirname(this.store.path))
      const skip = home.startsWith(root + sep) ? [relative(root, home).split(sep).join("/")] : []
      return { ...(await listDirectory(root, skip)), root }
    } catch { return undefined }
  }
  /** A turn begins: the directory is listed as it is before the turn's work, in the background. */
  private listAtStart(s: LiveSession) {
    s.listing = { at: Date.now(), list: this.listing(s.record.cwd) }
  }
  /**
   * A turn has ended: what its commands wrote is the directory now against the listing from its start. What changed
   * and no edit of the turn names goes into one "files" entry, right after the turn's last entry, and into the
   * activity log. It is worked out in the background, and holds up neither the turn's end nor what listens for it.
   */
  private listAtEnd(s: LiveSession) {
    const begun = s.listing, after = s.items[s.items.length - 1]?.id
    s.listing = undefined
    if (!begun || !after) return
    void (async () => {
      const [before, now] = await Promise.all([begun.list, this.listing(s.record.cwd)])
      if (!before || !now || this.gone.has(s.record.id) || this.store.closed || s.elsewhere) return
      const end = s.items.findIndex(i => i.id === after)
      if (end < 0) return
      const edited = editedPaths(s.items.slice(0, end + 1).filter(i => i.ts >= begun.at), [s.record.cwd, now.root])
      const changes = listingChanges(before, now, begun.at).filter(f => !edited.has(f.path))
      if (!changes.length) return
      const item: Item = { kind: "files", id: uid("f"), ts: Date.now(), text: writtenSummary(changes), files: changes.slice(0, FILES_KEPT), ...(changes.length > FILES_KEPT ? { more: changes.length - FILES_KEPT } : {}) }
      // Stored under the number of the entry it follows, it is read back right after that one and before anything
      // later: a turn that began meanwhile has its own entries after it.
      const at = s.items.findIndex(i => i.id === after)
      if (at < 0) return
      const seq = s.seq.get(after)
      if (seq !== undefined) s.seq.set(item.id, seq)
      this.setItems(s, [...s.items.slice(0, at + 1), item, ...s.items.slice(at + 1)])
      this.log(s, "files.written", "roguescientist", item.text, { files: item.files, more: item.more })
    })().catch(() => { /* a directory that cannot be compared says nothing */ })
  }

  /**
   * The commands this conversation's agent left running in the background, while its process is attached here: what
   * removing the conversation or quitting Rogue Scientist would stop with it, so the person can be warned first. Only the rows
   * of the current agent process count; an earlier one's background work ended with it.
   */
  runningJobs(sessionId: string): RunningJob[] {
    const s = this.live.get(sessionId)
    if (!s?.conn) return []
    return s.items.slice(s.connFrom).flatMap(it => (it.kind === "tool" && it.job?.state === "running" && it.status !== "cancelled" && it.status !== "unreported"
      ? [{ sessionId, itemId: it.id, what: jobName(it), since: it.job.startedAt ?? it.runningSince ?? it.ts, ...(it.job.outputFile ? { outputFile: it.job.outputFile } : {}) }] : []))
  }
  /** The background commands of every conversation whose agent runs in this process: what quitting Rogue Scientist would stop. */
  allRunningJobs(): RunningJob[] { return [...this.live.keys()].flatMap(id => this.runningJobs(id)) }
  /**
   * The request, saying which transcript entry it is about when that entry could not keep the agent's own id
   * (see Item.ref). The interface marks the entry a request waits on by this.
   */
  private placed(s: LiveSession, req: PermissionRequest): PermissionRequest {
    const wanted = req.toolId ?? req.id, at = findItem(s.items, "tool", wanted, s.connFrom)
    return at < 0 || s.items[at]!.id === wanted ? req : { ...req, toolId: s.items[at]!.id }
  }
  /**
   * The agent process behind a conversation is gone, so nothing it left open can be finished or answered: its
   * own requests leave the inbox (questions Rogue Scientist itself asked stay), and what the transcript still shows as
   * running or streaming is closed off.
   */
  private agentEnded(s: LiveSession) {
    const theirs = s.pending.filter(p => !this.questions.has(`${s.record.id}:${p.id}`))
    s.pending = s.pending.filter(p => !theirs.includes(p))
    for (const req of theirs) {
      this.resolveAttention(`perm-${s.record.id}-${req.id}`, "The agent process ended before this was answered", "dismissed")
      this.log(s, "permission.withdrawn", "roguescientist", `Not answered before the agent process ended: ${req.title}`)
    }
    if (!s.elsewhere) {
      // what another process is running is still running
      const onward = s.items.filter((i): i is Tool => i.kind === "tool" && (i.job?.state === "running" || i.subagent?.state === "running"))
      this.setItems(s, settleBackground(settleOpen(s.items)))
      // what it left running in the background is now shown as stopped: the conversation says why, unless Rogue Scientist is closing
      if (onward.length && !this.stopped) {
        const name = this.providers.get(s.record.provider)?.name ?? "The agent"
        const named = onward.map(i => (i.subagent ? `the subagent ${i.subagent.name}` : `"${i.title}"`))
        this.setItems(s, reduceItems(s.items, { type: "notice", level: "warn", text: `${name}'s process ended while ${named.length > 3 ? `${named.slice(0, 3).join(", ")} and ${named.length - 3} more` : named.join(", ")} ran in the background. Nothing more can be heard of ${onward.length === 1 ? "it" : "them"}, so ${onward.length === 1 ? "it is" : "they are"} shown as stopped.` }))
      }
    }
    if (theirs.length) this.bus.emit(`session:${s.record.id}`)
  }
  private retireConnection(s: LiveSession, elsewhere = true) {
    const conn = s.conn
    s.unsubscribe?.()
    s.unsubscribe = undefined
    s.conn = undefined
    s.connFrom = s.items.length
    this.agentForgot(s)
    // Close this connection's requests without changing entries the new owner has loaded.
    s.elsewhere = elsewhere || undefined
    this.agentEnded(s)
    void conn?.close().catch(() => {})
  }

  private endTurn(s: LiveSession, e: Extract<AgentEvent, { type: "turn-end" }>) {
    if (!busy(s.record)) return // already ended (e.g. error then closed)
    if (s.elsewhere) return // not this process's turn to end
    clearInterval(s.turnTimer); s.turnTimer = undefined
    this.setItems(s, reduceItems(s.items, e))
    this.listAtEnd(s)
    const boundary = s.turnBoundary
    const at = boundary ? s.items.findIndex(i => i.id === boundary.id) : -1
    const items = s.items.slice(at < 0 ? 0 : at + (boundary?.prompt ? 0 : 1))
    const startedAt = s.turnStartedAt
    s.turnBoundary = undefined
    // A service that answers a whole turn begun after it said its request limit was reached is no longer at that
    // limit: the person bought more, or the time it named was not the one that held. Without this an agent stayed
    // "out until 10 Dec" for Rogue Scientist after it was back (a live run, 2026-12-08), and no path was started on it.
    const held = this.limits.get(s.record.provider)
    if (e.reason === "completed" && held?.reached === "request limit" && startedAt !== undefined && held.at < startedAt) {
      const now = mergeLimits(held, { windows: [], reached: null }, Date.now())
      this.limits.set(s.record.provider, now)
      try { this.store.set(`limits:${s.record.provider}`, now) } catch { /* said again at the next turn that ends */ }
      this.log(s, "limits.passed", "roguescientist", `${this.providers.get(s.record.provider)?.name ?? s.record.provider} answered a turn begun after it said its limit was reached: the limit is no longer held against it`)
      this.bus.emit("limits")
    }
    // A turn that completed normally can leave requests open: background subagents keep asking after the
    // parent has answered. Those stay answerable. A cancelled or failed turn takes its requests with it.
    if (e.reason !== "completed") {
      for (const req of s.pending) { this.resolveAttention(`perm-${s.record.id}-${req.id}`, "Turn ended"); this.answerQuestion(s.record.id, req.id, undefined) }
      s.pending = []
      this.dropBacklog(s, e.reason === "error" ? "the turn failed" : e.reason === "limit" ? "the turn stopped at a limit" : s.limitHit?.unsent ?? "the turn was stopped")
    }
    const wasQueued = s.queued
    const seconds = startedAt ? Math.round((Date.now() - startedAt) / 1000) : undefined
    // The next owner can read this turn as soon as the row becomes idle.
    this.flushOne(s)
    // a turn that stopped at a limit leaves the conversation usable, and its reason is kept: without it a sub agent
    // whose allowance ran out was counted among those that answered
    this.touch(s, { status: e.reason === "error" ? "error" : "idle", error: e.reason === "error" || e.reason === "limit" ? e.error : undefined })
    // "completed" is the agent's own report that it finished: recorded as such, never as verified success
    this.log(s, `turn.${e.reason}`, e.reason === "completed" ? "agent" : "roguescientist",
      e.reason === "completed" ? `Agent reported the turn complete${seconds !== undefined ? ` after ${seconds}s` : ""}` : e.reason === "error" ? `Turn failed: ${e.error}` : `Turn ${e.reason}`)
    this.flush()
    if (wasQueued) this.leaveQueue(s); else this.release(s)
    const visible = this.isVisible(s.record.id)
    // Nobody may be looking even at a pane on the screen: kept working, the person is away by their own word, and
    // with no key pressed for a while nobody is at the keyboard. Then what ended is written to the Inbox as well.
    const keptNow = this.keptNow?.(s.record.id) ?? false
    const away = keptNow || !visible || (this.lastInputAt !== undefined && Date.now() - this.lastInputAt() > AWAY_MS)
    // a turn Rogue Scientist stopped at a limit is not one the person stopped: they are told, wherever they are looking
    if (e.reason === "cancelled" && s.limitHit) this.raise({ sessionId: s.record.id, kind: "blocked", title: `${s.record.title} was stopped`, detail: `Rogue Scientist stopped the turn: ${s.limitHit.why}.` })
    if (e.reason === "error") this.raise({ sessionId: s.record.id, kind: "failed", title: `${s.record.title} failed`, detail: e.error })
    else if (e.reason === "completed" && away) {
      const reply = lastAssistantText(s.items)
      // kept working, Rogue Scientist answers in the person's place, and one entry stands for the latest turn instead of one per turn
      const asksUser = !keptNow && /\?\s*$/.test(reply.trim().split("\n").pop() ?? "")
      this.raise({ ...(keptNow ? { id: `done-${s.record.id}` } : {}), sessionId: s.record.id, kind: asksUser ? "question" : "completed", title: asksUser ? `${s.record.title} is asking` : `${s.record.title} finished`, detail: short(reply, 600) })
    }
    // whoever waits for this turn is told when it was Rogue Scientist's time limit, not a person, that stopped it
    const limit = e.reason === "cancelled" ? s.limitHit?.why : undefined
    s.limitHit = undefined
    const result = { reason: limit ? "limit" : e.reason, error: e.error ?? limit }
    const end: TurnEnd = { ...result, items, startedAt }
    for (const w of s.waiters.splice(0)) w(result)
    let next = e.reason === "completed" ? s.backlog.shift() : undefined
    // what Rogue Scientist queued is one message: every path that ended meanwhile, read in one turn
    if (next && next.opts.source === "collab") {
      const also = s.backlog.filter(b => b.opts.source === "collab" && b.opts.from === next!.opts.from)
      if (also.length) { s.backlog = s.backlog.filter(b => !also.includes(b)); next = { text: [next.text, ...also.map(b => b.text)].join("\n\n"), opts: next.opts } }
    }
    // What the person queued goes first, at once: the listeners see that they moved on (a request for helpers it
    // overtook is dropped). What a listener sends starts its turn once all of them have looked at the turn that ended:
    // sent at once, it would be the last thing in the conversation, and a listener after it would read it as the turn.
    // (Experiment 029: the check of a reply's numbers asked the agent at once, and the refused table of the same reply
    // was never said.)
    if (next) void this.send(s.record.id, next.text, next.opts)
    this.ending.add(s.record.id)
    try {
      for (const listener of this.onTurnEnd) { try { listener(s, end) } catch (err) { this.log(s, "listener.failed", "roguescientist", (err as Error).message) } }
    } finally { this.ending.delete(s.record.id) }
  }
  /**
   * A message queued behind a turn was written on the assumption that the turn would finish. When the turn is
   * stopped or fails instead, it is not sent after it, and not dropped without a word either: the conversation says
   * so, and what the person typed is kept for them (see LiveSession.unsent).
   */
  private dropBacklog(s: LiveSession, why: string) {
    for (const { text, opts } of s.backlog.splice(0)) {
      this.setItems(s, reduceItems(s.items, { type: "notice", level: "warn", text: `Not sent, because ${why}. Send it again if you still want it: ${brief(text)}` }))
      if ((opts.source ?? "user") === "user") this.keep(s, text)
    }
  }

  /**
   * Send a prompt and wait for the turn it starts, however busy the session is. A person may be in the
   * middle of their own exchange with this agent, or have a message queued: this waits its turn, so the
   * answer returned is the answer to this prompt and never to someone else's.
   */
  async ask(sessionId: string, prompt: string, opts: PromptOrigin = {}): Promise<{ reason: string; error?: string; output: string }> {
    for (;;) {
      const s = this.session(sessionId)
      if (!s) return { reason: "error", error: "No such session", output: "" }
      this.sync(s)
      if (s.elsewhere) return { reason: "error", error: `${ELSEWHERE} It can be continued from here when that turn has ended.`, output: "" } // its end is not seen from here, so it cannot be waited for
      if (!busy(s.record)) break // a queued message starts its turn before this wakes, so idle means free
      await new Promise<void>(resolve => s.waiters.push(() => resolve()))
    }
    await this.send(sessionId, prompt, opts)
    const end = await this.waitForTurn(sessionId)
    return { ...end, output: lastAssistantText(this.session(sessionId)?.items ?? []) }
  }

  /**
   * A question from Rogue Scientist itself, shown and answered exactly like an agent's permission request.
   * Resolves with the chosen option, or undefined when the question went away unanswered.
   */
  askPerson(sessionId: string, req: PermissionRequest): Promise<string | undefined> {
    const s = this.session(sessionId)
    if (!s) return Promise.resolve(undefined)
    const allow = req.options.find(o => o.kind === "allow")
    if (s.allowed.has(req.tool) && allow) { this.log(s, "permission.auto", "roguescientist", `Allowed, as chosen earlier in this conversation: ${req.title}`, req); return Promise.resolve(allow.id) }
    if (s.permissionMode === "allow-all" && allow && !req.needsPerson) { this.log(s, "permission.auto", "roguescientist", `Allowed, this conversation allows everything: ${req.title}`, req); return Promise.resolve(allow.id) }
    s.pending.push(req)
    this.raise({ sessionId, kind: "permission", title: req.title, detail: req.detail, request: req, id: `perm-${sessionId}-${req.id}` })
    this.log(s, "permission.requested", "roguescientist", req.title, req)
    this.bus.emit("sessions"); this.bus.emit(`session:${sessionId}`)
    return new Promise(resolve => this.questions.set(`${sessionId}:${req.id}`, resolve))
  }
  private answerQuestion(sessionId: string, requestId: string, optionId: string | undefined): boolean {
    const key = `${sessionId}:${requestId}`, resolve = this.questions.get(key)
    if (!resolve) return false
    this.questions.delete(key)
    resolve(optionId)
    return true
  }
  /** Take back a question Rogue Scientist asked, when what it was about no longer applies. */
  withdrawQuestion(sessionId: string, requestId: string, why: string) {
    const s = this.live.get(sessionId)
    if (!s || !s.pending.some(p => p.id === requestId)) return
    s.pending = s.pending.filter(p => p.id !== requestId)
    this.resolveAttention(`perm-${sessionId}-${requestId}`, why, "dismissed")
    this.answerQuestion(sessionId, requestId, undefined)
    this.bus.emit("sessions"); this.bus.emit(`session:${sessionId}`)
  }

  /** Resolves when the session's current turn ends. */
  waitForTurn(sessionId: string): Promise<{ reason: string; error?: string }> {
    const s = this.session(sessionId)
    if (!s) return Promise.resolve({ reason: "error", error: "No such session" })
    // a turn that another Rogue Scientist process runs ends there, where this process does not see it: said at once, instead of waiting for good
    if (s.elsewhere) return Promise.resolve({ reason: "error", error: `${ELSEWHERE} It can be continued from here when that turn has ended.` })
    // a turn can fail before anyone waits for it (agent missing, endpoint blocked): report that, not success
    if (s.record.status === "error") return Promise.resolve({ reason: "error", error: s.record.error })
    if (!busy(s.record)) return Promise.resolve({ reason: "completed" })
    return new Promise(resolve => s.waiters.push(resolve))
  }

  /** A request to edit or to run something in a conversation that is read-only. */
  private changes(s: LiveSession, req: PermissionRequest) { return s.permissionMode === "read-only" && (req.requiresWritable || req.toolKind === "edit" || req.toolKind === "exec") }
  private policyFor(s: LiveSession, req: PermissionRequest) {
    const allow = req.options.find(o => o.kind === "allow") ?? req.options.find(o => o.kind === "allow-always")
    const deny = req.options.find(o => o.kind === "deny")
    // read-only comes first: what was "always allowed" earlier, in another mode, allows nothing here
    if (this.changes(s, req)) return deny
    if (s.allowed.has(req.tool) && allow) return allow
    if (s.permissionMode === "accept-edits" && req.toolKind === "edit" && allow) return allow
    // allow-all says yes to whatever an agent may do, but never answers a question that was meant for the person
    if (s.permissionMode === "allow-all" && allow && !req.needsPerson) return allow
    return undefined
  }

  /** Answer a request. Resolves to false when it is not waiting in this process, so nothing was answered. */
  async respondPermission(sessionId: string, requestId: string, optionId: string): Promise<boolean> {
    const s = this.session(sessionId)
    const req = s?.pending.find(p => p.id === requestId)
    if (!s || !req) {
      // The inbox also lists requests that wait in another Rogue Scientist process. An answer given here cannot reach
      // that agent, so it is not taken, and the conversation says where to answer.
      this.watch(true)
      if (s && this.attention.some(a => a.id === `perm-${sessionId}-${requestId}` && a.state === "open"))
        this.addNotice(sessionId, "warn", "Not answered. This request is waiting in another Rogue Scientist window or command, and only an answer given there reaches the agent.")
      return false
    }
    const option = req.options.find(o => o.id === optionId)
    if (!option) {
      // Not an answer this request offers. Taking it would close the request here while the agent goes on waiting, so it stays open.
      this.addNotice(sessionId, "error", `Not answered: "${short(optionId, 40)}" is not one of the answers this request offers (${req.options.map(o => o.label).join(", ")}).`)
      return false
    }
    if (option.kind !== "deny" && this.changes(s, req)) {
      this.addNotice(sessionId, "warn", "This conversation is read-only. Choose a refusal or stop the turn.")
      return false
    }
    const ours = this.questions.has(`${sessionId}:${requestId}`) // Rogue Scientist asked this one, not the agent
    if (option.kind === "allow-always") {
      if (!req.agentRemembers) s.allowed.add(req.tool)
      // a standing answer is the one decision that keeps acting after it was made, so it is written into the conversation
      const what = standingScope(req, option, this.providers.get(s.record.provider)?.name ?? s.record.provider)
      s.standing.push({ what, tool: req.agentRemembers ? undefined : req.tool, agent: !ours })
      this.addNotice(sessionId, "info", `Always allowed from here on: ${what}. To be asked each time again, choose "Ask before every action again" in the command list.`)
    }
    s.pending = s.pending.filter(p => p.id !== requestId)
    s.heardAt = Date.now() // the agent was waiting for this answer: its quiet starts over
    if (option.kind !== "deny" && !ours) this.startsNow(s, req)
    this.resolveAttention(`perm-${sessionId}-${requestId}`, option.label)
    if (!s.pending.length && s.record.status === "waiting") this.touch(s, { status: "working" })
    this.log(s, "permission.resolved", "user", `${option.label}: ${req.title}`)
    if (this.answerQuestion(sessionId, requestId, optionId)) { this.bus.emit("sessions"); this.bus.emit(`session:${sessionId}`); return true }
    try { await s.conn?.respondPermission(requestId, optionId) }
    catch (err) { this.addNotice(sessionId, "error", `Could not deliver the decision: ${(err as Error).message}`) }
    return true
  }

  /** An agent's own record of what it was allowed lasts as long as its process. What Rogue Scientist answers for stays. */
  private agentForgot(s: LiveSession) {
    s.standing = s.standing.filter(g => g.tool !== undefined && s.allowed.has(g.tool)).map(g => ({ ...g, agent: false }))
  }

  /**
   * Take back every "always allow" given in a conversation. Rogue Scientist's own list is simply cleared. An agent
   * may hold a record of its own as well, which only ends with its process: an agent that can pick the
   * conversation up again is restarted while idle, and anything that could not be taken back is said plainly.
   */
  async askAgain(sessionId: string): Promise<boolean> {
    const s = this.session(sessionId)
    if (!s) return false
    // what was always allowed there is kept by the process running the turn, and this one knows nothing of it
    if (s.elsewhere) { this.addNotice(sessionId, "warn", `Nothing was changed. ${ELSEWHERE} What is always allowed in it can only be taken back there.`); return false }
    if (!s.standing.length && !s.allowed.size) { this.addNotice(sessionId, "info", "Nothing is always allowed in this conversation: you are already asked each time."); return false }
    const provider = this.providers.get(s.record.provider)
    const name = provider?.name ?? s.record.provider
    const theirs = !!s.conn && s.standing.some(g => g.agent)
    s.allowed.clear()
    s.standing = s.standing.filter(g => g.agent && theirs)
    this.log(s, "permission.reset", "user", "Standing permissions taken back")
    if (!theirs) this.addNotice(sessionId, "info", "Nothing is always allowed any more. You will be asked each time again.")
    else if (!provider?.capabilities.resume) this.addNotice(sessionId, "warn", `Rogue Scientist will ask each time again. ${name} may also remember what you allowed for as long as it keeps running, and it cannot pick this conversation up after a restart, so that part stays.`)
    else if (s.record.status === "working" || s.record.status === "waiting") this.addNotice(sessionId, "warn", `Rogue Scientist will ask each time again. ${name} may also remember what you allowed until it is restarted: choose this again once it has finished its turn.`)
    else {
      await this.terminate(sessionId)
      s.standing = []
      this.addNotice(sessionId, "info", `Nothing is always allowed any more. ${name} was restarted so that it forgets what it was allowed as well. Your next message continues this conversation.`)
    }
    this.bus.emit(`session:${sessionId}`)
    return true
  }

  async cancel(sessionId: string) {
    const s = this.session(sessionId)
    if (!s || !busy(s.record)) return
    // ending it here would only write "cancelled" over a turn that goes on in the other process
    if (s.elsewhere) { this.addNotice(sessionId, "warn", `Not stopped. ${ELSEWHERE} It can only be stopped there.`); return }
    this.log(s, "cancel.requested", "user", "Cancel requested")
    // at once, not when the turn ends: a turn that completes before the stop reaches it must not send what was queued
    this.dropBacklog(s, s.limitHit?.unsent ?? "the turn was stopped")
    if (s.queued || !s.conn) { this.endTurn(s, { type: "turn-end", reason: "cancelled" }); return }
    const turn = s.turnBoundary
    try { await s.conn.cancel() } catch (err) { this.addNotice(sessionId, "error", `Cancel failed: ${(err as Error).message}`) }
    // an adapter that cannot confirm cancellation must not leave the session spinning.
    // Only the turn that was cancelled: a new turn started in the meantime is left alone.
    setTimeout(() => { if (s.turnBoundary === turn && busy(s.record)) this.endTurn(s, { type: "turn-end", reason: "cancelled" }) }, 4000)
  }

  /** Stop the agent process behind a session. The conversation stays and can be continued later if the provider can resume. */
  async terminate(sessionId: string) {
    const s = this.live.get(sessionId)
    if (!s) return
    await this.cancel(sessionId)
    const conn = s.conn
    if (conn) { try { await conn.close() } catch { /* already gone */ } }
    s.unsubscribe?.(); s.conn = undefined; s.unsubscribe = undefined
    this.agentForgot(s)
    if (s.record.status === "working" || s.record.status === "waiting") this.endTurn(s, { type: "turn-end", reason: "cancelled" })
    this.agentEnded(s)
    this.log(s, "session.terminated", "user", "Agent process terminated by user")
    this.bus.emit("sessions")
    this.bus.emit(`session:${sessionId}`)
  }

  /** Change agent/model for a conversation that has not started, or switch model where the provider allows it. */
  async retarget(sessionId: string, target: Target): Promise<{ ok: boolean; needsHandoff?: boolean; message?: string }> {
    const s = this.session(sessionId)
    if (!s) return { ok: false }
    this.sync(s)
    if (this.gone.has(sessionId)) return { ok: false }
    if (s.elsewhere) return { ok: false, message: `${ELSEWHERE} Its agent and model can be changed there, or here when that turn has ended.` }
    const started = s.items.some(i => i.kind === "user") || !!s.record.nativeId
    if (target.provider !== s.record.provider) {
      if (busy(s.record)) return { ok: false, message: "Wait for the current turn to finish before switching providers." }
      const direct = this.providers.get(target.provider)?.kind === "model" && this.providers.get(s.record.provider)?.kind === "model"
      if (started && !direct) return { ok: false, needsHandoff: true }
      if (direct) {
        if (s.conn) this.retireConnection(s, false)
        this.touch(s, { provider: target.provider, model: target.model })
        this.addNotice(sessionId, "info", `Switched to ${target.provider} · ${target.model ?? "provider default"}`)
        return { ok: true }
      }
      if (s.conn) await this.terminate(sessionId)
      this.touch(s, { provider: target.provider, model: target.model })
      return { ok: true }
    }
    if (target.model === s.record.model) return { ok: true }
    if (busy(s.record)) return { ok: false, message: "Wait for the current turn to finish before switching models." }
    const provider = this.providers.get(target.provider)
    if (s.conn && target.model) {
      if (s.conn.setModel && provider?.capabilities.switchModel) {
        try { await s.conn.setModel(target.model) } catch (err) { return { ok: false, message: (err as Error).message } }
      } else if (provider?.capabilities.resume && s.record.nativeId && s.record.status === "idle") {
        await this.terminate(sessionId) // next prompt resumes the same native session with the new model
      } else if (started) return { ok: false, message: `${provider?.name ?? target.provider} cannot change model during this conversation.` }
    }
    this.touch(s, { model: target.model })
    this.addNotice(sessionId, "info", `Model set to ${target.model ?? "provider default"}`)
    return { ok: true }
  }

  /**
   * Explicit context handoff to a different provider: a new session whose first
   * message carries a summary the user can see. Nothing is sent until they press Enter.
   * Empty when nothing has been said yet: there is nothing to hand over.
   */
  handoffDraft(sessionId: string, limit = 6000): string {
    const s = this.session(sessionId)
    if (!s) return ""
    const lines: string[] = []
    for (const it of [...s.history, ...s.items]) {
      if (it.kind === "user") lines.push(`User: ${it.text}`)
      else if (it.kind === "assistant" && it.text.trim()) lines.push(`Assistant: ${it.text.trim()}`)
      else if (it.kind === "tool") lines.push(`[tool ${it.title} → ${it.status}]`)
    }
    // What does not fit is left out from the start, a whole message at a time: the agent that takes over must not
    // be handed the second half of a sentence as if it were the beginning of one.
    let from = lines.length, size = 0
    while (from > 0) {
      const more = lines[from - 1]!.length + (from < lines.length ? 2 : 0)
      if (size + more > limit) break
      size += more; from--
    }
    if (!lines.length) return ""
    let body = lines.slice(from).join("\n\n")
    if (from === lines.length) {
      // the last message alone is longer than the summary may be: its end is kept, from the start of a word
      const last = lines[lines.length - 1]!
      let at = Math.max(0, last.length - Math.max(1, limit))
      if (at > 0 && !/\s/.test(last[at - 1]!)) { const next = last.slice(at).search(/\s/); if (next >= 0) at += next }
      const code = last.charCodeAt(at)
      if (code >= 0xdc00 && code <= 0xdfff) at++ // never the second half of one character
      body = `… ${last.slice(at).trimStart()}`
    }
    if (from > 0) body = "… earlier conversation omitted …\n\n" + body
    return `Context handed off from a ${this.providers.get(s.record.provider)?.name ?? s.record.provider} conversation ("${s.record.title}").\n\n${body}\n\nContinue from here.`
  }

  setPermissionMode(sessionId: string, mode: PermissionMode) {
    const s = this.session(sessionId)
    if (!s) return
    s.permissionMode = mode
    const means = { "allow-all": "the agent edits and runs commands without asking", ask: "every edit and command is put to you first", "accept-edits": "file edits are allowed, commands still ask", "read-only": "nothing is changed" }[mode]
    // what Rogue Scientist itself allows or refuses changes at once; what the agent's own program was started with changes when it starts again
    this.addNotice(sessionId, "info", `Permission mode: ${mode}, ${means}${s.conn && (mode === "read-only" || mode === "accept-edits") ? " (the agent's own program follows from its next start)" : ""}`)
    this.bus.emit("sessions")
  }
  renameSession(sessionId: string, title: string) {
    const s = this.session(sessionId)
    if (!s || !title.trim()) return
    this.sync(s)
    if (this.gone.has(sessionId)) return
    if (s.elsewhere) this.addNotice(sessionId, "warn", `Not renamed. ${ELSEWHERE} It can be renamed there, or here when that turn has ended.`)
    else this.touch(s, { title: title.trim() })
  }
  /** Deleted sessions whose agent may still be winding down: nothing they do is written back. */
  private gone = new Set<string>()
  private forgetDeleted(s: LiveSession) {
    const id = s.record.id
    this.gone.add(id)
    this.live.delete(id)
    for (const req of s.pending) this.answerQuestion(id, req.id, undefined)
    this.attention = this.attention.filter(a => a.sessionId !== id)
    s.unsubscribe?.()
    void s.conn?.close().catch(() => {})
    this.bus.emitSoon(`session:${id}`)
    this.bus.emitSoon("sessions")
    this.bus.emitSoon("attention")
  }
  /** Remove a conversation and what is stored about it. Returns false, and says why in the conversation, when it was not removed. */
  deleteSession(sessionId: string): boolean {
    const s = this.live.get(sessionId)
    if (s) this.sync(s)
    try {
      const removed = this.store.atomic(() => {
        const row = this.store.session(sessionId)
        if (row && busy(row) && this.store.heldElsewhere(row.owner)) return false
        this.store.deleteSession(sessionId)
        return true
      })
      if (!removed) { this.addNotice(sessionId, "warn", `Not removed. ${ELSEWHERE} Stop it there first.`); return false }
    }
    catch (err) { this.addNotice(sessionId, "error", `Not removed. ${(err as Error).message}`); return false }
    this.gone.add(sessionId)
    for (const req of s?.pending ?? []) this.answerQuestion(sessionId, req.id, undefined)
    void this.terminate(sessionId)
    this.live.delete(sessionId)
    this.attention = this.attention.filter(a => a.sessionId !== sessionId)
    this.bus.emit("sessions"); this.bus.emit("attention")
    for (const listener of this.onSessionDeleted) { try { listener(sessionId) } catch { /* a listener's problem is not the deletion's */ } }
    return true
  }

  // ── attention inbox ─────────────────────────────────────────────────────
  raise(init: Omit<AttentionItem, "id" | "createdAt" | "state"> & { id?: string }) {
    if (this.store.closed || (init.sessionId && this.gone.has(init.sessionId))) return // a turn can still end while the program is shutting down
    const item: AttentionItem = { ...init, id: init.id ?? uid("a"), createdAt: Date.now(), state: "open" }
    // a request waits in the process that raised it and nowhere else: another Rogue Scientist leaves it open for as long as this one runs
    if (item.kind === "permission") item.owner = this.store.mark()
    this.attention = [item, ...this.attention.filter(a => a.id !== item.id)]
    try { this.store.saveAttention(item) } catch (err) { this.storeFailed(this.live.get(item.sessionId), err) }
    this.bus.emit("attention")
    return item
  }
  resolveAttention(id: string, resolution: string, state: "resolved" | "dismissed" = "resolved") {
    const item = this.attention.find(a => a.id === id)
    if (!item || item.state !== "open" || this.store.closed) return
    item.state = state; item.resolution = resolution
    this.attention = [...this.attention]
    try { this.store.saveAttention(item) } catch (err) { this.storeFailed(this.live.get(item.sessionId), err) }
    this.bus.emit("attention")
  }
  /** Whether the request behind an inbox item is waiting in this process, where an answer can be delivered. */
  private holds(a: AttentionItem): boolean { return !!a.request && !!this.live.get(a.sessionId)?.pending.some(p => p.id === a.request!.id) }
  /**
   * The inbox also holds what is not this process's own: a notification can be seen, and a request answered, in
   * another Rogue Scientist window, and the process a request waits in can end. For those the inbox follows the store,
   * looking at most twice a second, and a request that nobody can answer any more is closed.
   */
  private watch(now = false) {
    if (this.store.closed || (!now && Date.now() - this.watched < 500)) return
    this.watched = Date.now()
    const theirs = this.attention.filter(a => a.state === "open" && !this.holds(a))
    if (!theirs.length) return
    // The inbox as the store holds it is read again only when another program wrote to the store (Store.stamp):
    // with a notification open that was not this process's own, all of it was read twice a second. What this
    // program writes itself it holds already, and while an agent replies it writes all the time.
    let stored: Map<string, AttentionItem>
    try {
      let mark: string | undefined
      try { mark = this.store.stamp("others") } catch { /* with no mark the inbox is read as it always was */ }
      if (mark === undefined || !this.inboxRead || this.inboxRead.mark !== mark) this.inboxRead = { mark: mark ?? "", items: new Map(this.store.attention().map(a => [a.id, a])) }
      stored = this.inboxRead.items
    } catch { this.inboxRead = undefined; return }
    let changed = false
    for (const a of theirs) {
      const there = stored.get(a.id)
      if (there && there.state !== "open") { a.state = there.state; a.resolution = there.resolution; changed = true }
      else if (a.kind === "permission" && !this.store.live(a.owner)) {
        a.state = "dismissed"; a.resolution = "Expired when Rogue Scientist was closed"; changed = true
        try { this.store.saveAttention(a) } catch { /* closed again at the next start */ }
      }
    }
    if (!changed) return
    this.attention = [...this.attention]
    this.bus.emitSoon("attention")
  }
  /** Seeing a session answers its "finished"/"failed" notifications. */
  /** What a conversation said up to `before` (the person's last key or click) has been seen. */
  markSeen(sessionId: string, before = Date.now()) {
    for (const a of this.attention) if (a.sessionId === sessionId && a.state === "open" && a.kind !== "permission" && a.createdAt <= before) this.resolveAttention(a.id, "Seen", "dismissed")
  }
  openAttention(): AttentionItem[] { this.watch(); return this.attention.filter(a => a.state === "open") }
  attentionFor(sessionId: string): AttentionItem[] { this.watch(); return this.attention.filter(a => a.state === "open" && a.sessionId === sessionId) }

  /** The running sums of each conversation as its service last said them, in this process: what they grew by is what was used. */
  private counted = new Map<string, { input: number; cached: number; output: number }>()
  /**
   * What a conversation has used over its whole life, with what this event adds. A service says a running sum that
   * begins at nothing with every process and every new thread, and the record held that sum as it was last said: a
   * run opened again showed the tokens since it was opened. Here what the sum grew by is added, and a sum that is
   * smaller than the one before has begun anew, so all of it is added. An adapter that counts by the reply says
   * what the reply used (`used`). A conversation from before this was kept starts from what its record holds.
   */
  private count(s: LiveSession, e: { usage: Usage; used?: Partial<Spent> }): Spent {
    const id = s.record.id, n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0)
    const was = s.record.usage?.spent
    const had = this.counted.get(id)
    // the first count that is kept: what the record holds from before is the start (core/spent.ts)
    const sum: Spent = was ? { ...was } : spentBefore(this.store, s.record)
    if (e.used) {
      sum.input += n(e.used.input); sum.cached += n(e.used.cached); sum.written += n(e.used.written); sum.output += n(e.used.output)
      return sum
    }
    const now = { input: e.usage.inputTokens === undefined ? had?.input ?? 0 : n(e.usage.inputTokens), cached: e.usage.cachedTokens === undefined ? had?.cached ?? 0 : n(e.usage.cachedTokens), output: e.usage.outputTokens === undefined ? had?.output ?? 0 : n(e.usage.outputTokens) }
    const grew = (a: number, b: number | undefined) => (b === undefined ? a : a >= b ? a - b : a)
    sum.input += grew(now.input, had?.input); sum.cached += grew(now.cached, had?.cached); sum.output += grew(now.output, had?.output)
    this.counted.set(id, now)
    return sum
  }

  /** Stop every agent process. Called on exit: Rogue Scientist does not keep agents running in the background. */
  async shutdown() {
    this.stopped = true
    clearTimeout(this.retryTimer); this.retryTimer = undefined
    this.flush()
    await Promise.all([...this.live.values()].map(async s => {
      // only what this process runs ends with it: a turn that another Rogue Scientist process is running goes on there
      const ours = !s.elsewhere && !this.store.closed
      if (ours && busy(s.record)) {
        this.dropBacklog(s, "Rogue Scientist was closed")
        const goesOn = this.keptSaved(s.record.id)
        this.setItems(s, reduceItems(settleBackground(settleOpen(s.items)), { type: "notice", level: goesOn ? "info" : "warn", text: goesOn ? CLOSED_KEPT : CLOSED }))
        s.record = { ...s.record, status: "idle", owner: undefined }
        this.save(s)
      } else if (ours && s.conn) this.setItems(s, settleBackground(settleOpen(s.items))) // its agent ends here too: nothing it left open will report back
      // Every agent has been told to stop by the time this gives up (the adapters ask after 300 ms). One that needs
      // longer to wind down finishes that on its own; waiting for it only kept the terminal for another second.
      try { await Promise.race([s.conn?.close(), new Promise(r => setTimeout(r, 700))]) } catch { /* ignore */ }
    }))
    this.flush()
    // nothing of this process is in progress any more; whatever still carries its mark was left behind
    this.store.unmark()
  }
}

export function titleFrom(prompt: string): string {
  const line = prompt.trim().split("\n").find(l => l.trim()) ?? "Conversation"
  const clean = line.replace(/\s+/g, " ").trim()
  return clean.length > 64 ? cut(clean, 61).trimEnd() + "…" : clean
}
