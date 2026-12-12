import type { AttentionItem } from "../../core/types"
import type { Release } from "../../research/release-state"

/** The inbox in the order it is read: what waits for the person, what broke, what is still running, what is done. */
export type Group = "needs" | "failed" | "working" | "finished" | "earlier"
export const GROUPS: Group[] = ["needs", "failed", "working", "finished", "earlier"]
export const GROUP_TITLE: Record<Group, string> = { needs: "Needs you", failed: "Failed", working: "Working", finished: "Finished", earlier: "Earlier" }

export interface Entry {
  /** The same for as long as the thing it stands for is listed. The cursor holds on to this, not to a row number. */
  id: string
  group: Group
  sessionId: string
  /** The attention items behind this row, newest first. None for a conversation that is only working. */
  items: AttentionItem[]
  at: number
  /** A file an agent made ready to go out (a competition submission, a publication), which only the person sends. */
  send?: Release
}

/** A request to send a file out, with the conversation that leads research in its project and the time it is listed by. */
export interface Sending { r: Release; sessionId: string; at: number }
/**
 * Where a request to send a file out stands in the Inbox: under "Needs you" while it waits for the person, and under
 * "Earlier" once it went, where what the provider made of it is read.
 */
export const sendGroup = (r: Release): Group => (r.status === "pending" ? "needs" : "earlier")
export const sendEntry = (s: Sending): Entry => ({ id: `send:${s.r.id}`, group: sendGroup(s.r), sessionId: s.sessionId, items: [], at: s.at, send: s.r })

/**
 * The conversation that leads in each project folder: one that no agent brought in, the one last written to where
 * a folder has several. A request to send a file belongs to a project, and the Inbox lists it with that conversation.
 */
export function leadsByFolder(records: Array<{ id: string; cwd: string; parentId?: string | null; runId?: string | null; updatedAt: number }>): Array<{ cwd: string; sessionId: string }> {
  const lead = new Map<string, { id: string; at: number }>()
  for (const r of records) {
    if (r.parentId || r.runId) continue
    const had = lead.get(r.cwd)
    if (!had || r.updatedAt > had.at) lead.set(r.cwd, { id: r.id, at: r.updatedAt })
  }
  return [...lead].map(([cwd, v]) => ({ cwd, sessionId: v.id }))
}

const needsPerson = (a: AttentionItem) => a.kind === "permission" || a.kind === "question" || a.kind === "blocked"

/**
 * One row per thing to know. A request is always its own row: each is a separate decision. Failures and finished
 * turns are one row per conversation, however often it failed or finished, so three retries are not three rows.
 * A file that waits to be sent out is a request too, and stands with them (`sends`).
 * A conversation that waits for an answer is under "Needs you" and not under "Working" as well.
 */
export function inboxEntries(attention: AttentionItem[], working: Array<{ id: string; since: number }>, earlierLimit = 30, sends: Sending[] = []): Entry[] {
  const out: Entry[] = []
  const merged = new Map<string, Entry>()
  const add = (group: Group, a: AttentionItem, key: string | undefined) => {
    const known = key ? merged.get(key) : undefined
    if (known) { known.items.push(a); known.items.sort((x, y) => y.createdAt - x.createdAt); known.at = known.items[0]!.createdAt; return }
    const entry: Entry = { id: key ?? a.id, group, sessionId: a.sessionId, items: [a], at: a.createdAt }
    if (key) merged.set(key, entry)
    out.push(entry)
  }
  const open = attention.filter(a => a.state === "open")
  for (const a of open) {
    if (needsPerson(a)) add("needs", a, undefined)
    else if (a.kind === "failed") add("failed", a, `failed:${a.sessionId}`)
    else add("finished", a, `finished:${a.sessionId}`)
  }
  const waiting = new Set(out.filter(e => e.group === "needs").map(e => e.sessionId))
  for (const w of working) if (!waiting.has(w.id)) out.push({ id: `working:${w.id}`, group: "working", sessionId: w.id, items: [], at: w.since })
  for (const a of attention.filter(x => x.state !== "open").slice(0, earlierLimit)) add("earlier", a, needsPerson(a) ? `earlier:${a.id}` : `earlier:${a.kind}:${a.sessionId}`)
  // a file to send is a row of its own beside whatever its conversation does: the conversation works on while the file waits
  for (const s of sends) out.push(sendEntry(s))
  const order = (e: Entry) => GROUPS.indexOf(e.group)
  return out.sort((a, b) => order(a) - order(b) || b.at - a.at)
}

export type FlatRow = { head: Group; count: number } | { entry: Entry; index: number }

/** The entries with a heading row before each group. `index` is the entry's place among the entries. */
export function flatRows(entries: Entry[]): FlatRow[] {
  const rows: FlatRow[] = []
  entries.forEach((entry, index) => {
    if (index === 0 || entries[index - 1]!.group !== entry.group) rows.push({ head: entry.group, count: entries.filter(e => e.group === entry.group).length })
    rows.push({ entry, index })
  })
  return rows
}

/**
 * The first row to draw so that the chosen entry is in a window of `count` rows. The entry sits in the middle, so
 * in a window of two rows or more the row above it is shown too: the first entry of a group never loses its heading.
 */
export function rowsStart(rows: FlatRow[], chosen: number, count: number): number {
  const at = rows.findIndex(r => "entry" in r && r.index === chosen)
  if (at < 0 || rows.length <= count) return 0
  return Math.max(0, Math.min(at - Math.floor(count / 2), rows.length - count))
}
