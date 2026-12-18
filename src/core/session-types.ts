/**
 * A conversation as the Lab holds it while it is open (LiveSession), and what the Lab is started with.
 */
import type { Standing } from "./permissions"
import type { Listing } from "./listing"
import type { Store } from "../store/db"
import type { LoadedConfig } from "../config/config"
import type { AgentSession, Effort, Item, NativeSessionRef, PermissionMode, PermissionRequest, Provider, SessionRecord } from "./types"

/** Who a prompt is from: the person at the keyboard, unless it says otherwise. */
export interface PromptOrigin { source?: "user" | "collab"; from?: string; /** When it was written, where that was before it was sent: a message queued behind a turn. */ at?: number }
export interface TurnEnd {
  reason: string
  error?: string
  /** Transcript items belonging to this turn, before the next queued message starts. */
  items: readonly Item[]
  startedAt?: number
}
export interface LiveSession {
  record: SessionRecord
  /** The reasoning effort asked for this conversation alone (a path the one that leads gave its own). Kept while Rogue Scientist runs. */
  effort?: Effort
  /** Read-only prefix loaded from another application's history file. */
  history: Item[]
  historyLoaded: boolean
  items: Item[]
  connCatalog?: string
  /** The project's AGENTS.md as this conversation's agent was last given it (project-file.ts). */
  connProject?: string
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
  /** Its wait_for_job calls running now: while one runs, the quiet is Rogue Scientist's own wait for jobs, and not the agent's. */
  waitingOnJobs?: Set<string>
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
