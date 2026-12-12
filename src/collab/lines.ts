/**
 * The research paths of a conversation as the lines of work are made from them (board/lines.ts): each with the task
 * it was handed, its rows in the score file, and how many of them were the best of the run when they were written.
 * The Analytics page and `roguescientist lines` both read here, so that the person and the one that leads see one thing.
 */
import type { Store } from "../store/db"
import type { ScoreRead } from "../ui/kit/board"
import { improvedBy, type LinePath } from "../board/lines"
import { sharesOf } from "../compute/share"
import { pathTimeKey, type PathTime } from "./reports"

/** The task inside the message a path begins with (the end of the brief in collab/helpers.ts). */
const taskIn = (text: string) => /\n\nTask:\n([\s\S]+)$/.exec(text)?.[1]?.trim()

/**
 * `tasks` keeps what a path was asked, by its conversation: a task never changes, and a page that looks every few
 * seconds reads each from the record once.
 */
export function linePaths(store: Store, leadId: string, read: ScoreRead | undefined, tasks = new Map<string, string>()): LinePath[] {
  const improved = improvedBy(read), rows = new Map<string, number>(), tries = new Map<string, Array<{ n: number; score?: number }>>()
  let n = 0
  for (const row of read?.rows ?? []) {
    n++
    const path = typeof row.row.path === "string" ? row.row.path.trim() : ""
    if (!path) continue
    rows.set(path, (rows.get(path) ?? 0) + 1)
    // a row that was taken back, or is a result from outside, is an attempt with no score of the line's own
    const list = tries.get(path) ?? []
    list.push(!row.out && !row.outside && !row.none && Number.isFinite(row.score) ? { n, score: row.score } : { n })
    tries.set(path, list)
  }
  return sharesOf(store, leadId).map(x => {
    let task = tasks.get(x.sessionId)
    if (task === undefined) {
      try { const first = store.firstItems(x.sessionId, 4).find(item => item.kind === "user"); task = (first && "text" in first ? taskIn(first.text) : undefined) ?? "" } catch { task = "" }
      tasks.set(x.sessionId, task)
    }
    const time = store.get<PathTime | null>(pathTimeKey(x.sessionId), null)
    return { name: x.share.path, task, started: time?.started ?? x.share.at, atWork: x.status === "working" || x.status === "waiting", rows: rows.get(x.share.path) ?? 0, improved: improved.get(x.share.path) ?? 0, ...(tries.has(x.share.path) ? { tries: tries.get(x.share.path)! } : {}), ...(read?.goal ? { goal: read.goal } : {}) }
  })
}
