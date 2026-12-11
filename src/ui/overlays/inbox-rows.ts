import type { AttentionItem } from "../../core/types"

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
}

const needsPerson = (a: AttentionItem) => a.kind === "permission" || a.kind === "question" || a.kind === "blocked"

/**
 * One row per thing to know. A request is always its own row: each is a separate decision. Failures and finished
 * turns are one row per conversation, however often it failed or finished, so three retries are not three rows.
 * A conversation that waits for an answer is under "Needs you" and not under "Working" as well.
 */
export function inboxEntries(attention: AttentionItem[], working: Array<{ id: string; since: number }>, earlierLimit = 30): Entry[] {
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
