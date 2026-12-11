import type { AgentEvent, Item, JobState, SubagentState } from "./types"

type Tool = Extract<Item, { kind: "tool" }>
const unfinished = (x: Item): x is Tool => x.kind === "tool" && (x.status === "running" || x.status === "pending")
/** A row whose subagent or background job is still said to run, whether or not the call itself has ended. */
const stillRuns = (x: Item): boolean => x.kind === "tool" && (x.subagent?.state === "running" || x.job?.state === "running")

/**
 * The entry an event with this provider id is about, looking at entries from index `from` on; -1 when there is none.
 * A provider's id means something within one connection to it only: agents number from 1 again when they are
 * started again. The caller passes where the current connection's entries begin, and nothing before is taken for it.
 */
export function findItem(items: Item[], kind: "assistant" | "reasoning" | "tool", id: string, from = 0): number {
  for (let i = items.length - 1; i >= Math.max(0, from); i--) {
    const x = items[i]!
    if (x.kind === kind && (x.ref ?? x.id) === id) return i
  }
  return -1
}

/** The id of a new entry: the provider's own while no entry has it, otherwise a numbered one with the provider's kept as `ref`. */
function named(items: Item[], id: string): { id: string; ref?: string } {
  if (!items.some(x => x.id === id)) return { id }
  for (let n = 2; ; n++) { const next = `${id}~${n}`; if (!items.some(x => x.id === next)) return { id: next, ref: id } }
}

/**
 * Fold one provider event into a transcript. Pure, so the same code builds the
 * live view, replays persisted events and powers tests.
 *
 * `from` is where the entries of the current connection begin (see findItem). Entry ids stay unique in the
 * whole transcript, whatever ids the provider uses.
 *
 * Returns the same array instance when nothing visible changed.
 */
export function reduceItems(items: Item[], e: AgentEvent, now = Date.now(), from = 0): Item[] {
  switch (e.type) {
    case "text-delta":
    case "text": {
      const i = findItem(items, "assistant", e.id, from)
      if (i < 0) return [...items, { kind: "assistant", ...named(items, e.id), ts: now, text: e.text, streaming: e.type === "text-delta" }]
      const cur = items[i] as Extract<Item, { kind: "assistant" }>
      const next = [...items]
      next[i] = e.type === "text" ? { ...cur, text: e.text, streaming: false } : { ...cur, text: cur.text + e.text, streaming: true }
      return next
    }
    case "reasoning-delta":
    case "reasoning": {
      const i = findItem(items, "reasoning", e.id, from)
      if (i < 0) return [...items, { kind: "reasoning", ...named(items, e.id), ts: now, text: e.text, streaming: e.type === "reasoning-delta" }]
      const cur = items[i] as Extract<Item, { kind: "reasoning" }>
      const next = [...items]
      next[i] = e.type === "reasoning" ? { ...cur, text: e.text, streaming: false } : { ...cur, text: cur.text + e.text, streaming: true }
      return next
    }
    case "tool-start": {
      const i = findItem(items, "tool", e.id, from)
      // `by` is said when the call starts and kept: a later start of the same call that leaves it out does not make
      // a subagent's call the agent's own
      const started = {
        ts: now, tool: e.tool, toolKind: e.toolKind, title: e.title, status: "running" as const, input: e.input, paths: e.paths,
        ...(e.command !== undefined ? { command: e.command } : {}), ...(e.by !== undefined ? { by: e.by } : {}),
      }
      if (i < 0) return [...settle(items), { kind: "tool", ...named(items, e.id), ...started, ...(e.subagent ? { subagent: e.subagent } : {}) }]
      const cur = items[i] as Tool, next = [...items]
      next[i] = { ...cur, ...started, ts: cur.ts, ...(e.subagent ? { subagent: mergeSubagent(cur.subagent, e.subagent) } : {}) }
      return next
    }
    case "tool-update":
    case "tool-end": {
      const i = findItem(items, "tool", e.id, from)
      if (i < 0) return items
      const cur = items[i] as Tool
      if (e.type === "tool-update" && (e.progress || e.stdin !== undefined) && !unfinished(cur) && !changesMore(e)) return items
      const next = [...items]
      if (e.type === "tool-update") {
        // what a subagent or background job does next is merged in also after the call that started it has ended:
        // a Task launched in the background, a command left running, end long after their call
        const subagent = e.subagent ? mergeSubagent(cur.subagent, e.subagent) : cur.subagent
        const job = e.job ? mergeJob(cur.job, e.job) : cur.job
        next[i] = {
          ...cur,
          title: e.title ?? cur.title,
          input: e.input ?? cur.input,
          diff: e.diff ?? cur.diff,
          output: e.output !== undefined ? clip(e.output) : e.appendOutput ? clip((cur.output ?? "") + e.appendOutput) : cur.output,
          ...(e.output !== undefined || e.appendOutput ? { outputAt: now } : {}),
          ...(unfinished(cur) ? whileRunning(cur, e, now) : {}),
          ...(subagent ? { subagent } : {}),
          ...(job ? { job } : {}),
        }
      } else {
        next[i] = {
          ...cur, status: e.status, endedAt: now, output: e.output !== undefined ? clip(e.output) : cur.output, diff: e.diff ?? cur.diff, exitCode: e.exitCode ?? cur.exitCode,
          // the agent's own count of how long it ran, which leaves out the time the call waited for an answer
          ...(e.durationMs !== undefined && e.durationMs >= 0 ? { runningSince: now - e.durationMs } : {}),
        }
      }
      return next
    }
    case "notice":
      return [...items, { kind: "notice", id: `n${now}-${items.length}`, ts: now, level: e.level, text: e.text }]
    case "turn-end": {
      let next = settle(items)
      // A tool of this turn still "running" when the turn ends never reported back: that is not a success, so a
      // completed turn leaves it "unreported". What an earlier turn left open is not this turn's to settle: an edit
      // nobody approved must not end because a later turn did. Neither is a subagent or background job that still
      // runs, nor a call of such a subagent: those say how they end by themselves, after the turn that started them.
      const turn = next.findLastIndex(x => x.kind === "user") + 1
      const running = new Set(next.flatMap(x => (x.kind === "tool" && x.subagent?.state === "running" ? [x.subagent.name] : [])))
      const closes = (x: Item, i: number): x is Tool => i >= turn && unfinished(x) && !stillRuns(x) && !(x.by !== undefined && running.has(x.by))
      if (next.some(closes)) {
        next = next.map((x, i) => (closes(x, i) ? { ...x, status: e.reason === "completed" ? "unreported" : "cancelled", endedAt: now } : x))
      }
      if (e.reason === "error" && e.error) next = [...next, { kind: "notice", id: `n${now}-${next.length}`, ts: now, level: "error", text: e.error }]
      if (e.reason === "cancelled") next = [...next, { kind: "notice", id: `n${now}-${next.length}`, ts: now, level: "info", text: "Cancelled" }]
      if (e.reason === "limit") next = [...next, { kind: "notice", id: `n${now}-${next.length}`, ts: now, level: "warn", text: e.error ?? "Stopped at a configured limit" }]
      return next
    }
    default:
      return items
  }
}

type Update = Extract<AgentEvent, { type: "tool-update" }>
/** An update that does more than say what goes on while the tool runs. */
const changesMore = (e: Update) =>
  e.title !== undefined || e.input !== undefined || e.diff !== undefined || e.output !== undefined || !!e.appendOutput || e.subagent !== undefined || e.job !== undefined

/** The fields that are given a value: an update says what changed, and what it leaves out stays as it was. */
function given<T extends object>(x: T): Partial<T> {
  const out: Partial<T> = {}
  for (const [k, v] of Object.entries(x)) if (v !== undefined) (out as Record<string, unknown>)[k] = v
  return out
}
/** The subagent after an update. Until the row can say its name and state, an update has nothing to add to. */
function mergeSubagent(cur: SubagentState | undefined, e: Partial<SubagentState>): SubagentState | undefined {
  const next = { ...cur, ...given(e) }
  return next.name !== undefined && next.state !== undefined ? (next as SubagentState) : cur
}
/** The job after an update: the same job's fields are merged in; another job, once its state is known, takes its place. */
function mergeJob(cur: JobState | undefined, e: Partial<JobState> & { id: string }): JobState | undefined {
  const next = cur?.id === e.id ? { ...cur, ...given(e) } : given(e)
  return next.id !== undefined && next.state !== undefined ? (next as JobState) : cur
}
/** What the typed text of one tool keeps: the latest few say what the agent is doing with the command. */
export const TYPED_KEPT = 8

/**
 * What the agent says or does about a tool while it runs. A report of how long it has run gives the time it began:
 * the earliest of these is kept, since each is counted in whole seconds and so starts late by up to one. Writing
 * nothing to a command is a look at it, and is counted; what was typed is kept as it was typed.
 */
function whileRunning(cur: Tool, e: Update, now: number): Partial<Tool> {
  const out: Partial<Tool> = {}
  if (e.progress) {
    out.reportedAt = now
    const ms = e.progress.elapsedMs
    if (ms !== undefined && ms > 0) out.runningSince = Math.min(cur.runningSince ?? Infinity, now - ms)
  }
  if (e.stdin === "") out.checks = { count: (cur.checks?.count ?? 0) + 1, at: now }
  else if (e.stdin !== undefined) out.typed = [...(cur.typed ?? []), { at: now, text: e.stdin }].slice(-TYPED_KEPT)
  return out
}

/** Mark streaming text as finished. */
function settle(items: Item[]): Item[] {
  if (!items.some(x => (x.kind === "assistant" || x.kind === "reasoning") && x.streaming)) return items
  return items.map(x => ((x.kind === "assistant" || x.kind === "reasoning") && x.streaming ? { ...x, streaming: false } : x))
}

/**
 * Close off a transcript whose agent process is gone, so nothing in it can report back any more: text still marked
 * as streaming is settled and tools that never finished are cancelled, whichever turn they belong to. A subagent or
 * background job still said to run is stopped, as the process that ran it is; when it ended is not known, so the
 * job is given no end time.
 * Returns the same array instance when nothing was open.
 */
export function settleOpen(items: Item[], now = Date.now()): Item[] {
  const next = settle(items)
  if (!next.some(x => unfinished(x) || stillRuns(x))) return next
  return next.map(x => {
    if (x.kind !== "tool" || (!unfinished(x) && !stillRuns(x))) return x
    return {
      ...x,
      ...(unfinished(x) ? { status: "cancelled" as const, endedAt: now } : {}),
      ...(x.subagent?.state === "running" ? { subagent: { ...x.subagent, state: "stopped" as const } } : {}),
      ...(x.job?.state === "running" ? { job: { ...x.job, state: "stopped" as const } } : {}),
    }
  })
}

const MAX_OUTPUT = 200_000
/** Keep tool output bounded; the head and tail are what people read. */
export function clip(text: string, max = MAX_OUTPUT): string {
  if (text.length <= max) return text
  const half = Math.floor(max / 2)
  return `${text.slice(0, half)}\n… ${text.length - max} characters omitted …\n${text.slice(-half)}`
}

/** Last assistant message of the most recent turn: what the agent reported. */
export function lastAssistantText(items: Item[]): string {
  const parts: string[] = []
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]!
    if (it.kind === "user") break
    if (it.kind === "assistant" && it.text.trim()) { parts.unshift(it.text.trim()); if (parts.length >= 1) break }
  }
  return parts.join("\n\n")
}
