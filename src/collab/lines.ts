/**
 * The research paths of a conversation as the lines of work are made from them (board/lines.ts): each with the task
 * it was handed, its rows in the score file, and how many of them were the best of the run when they were written.
 * The Analytics page and `roguescientist lines` both read here, so that the person and the one that leads see one thing.
 */
import type { Store } from "../store/db"
import { noiseOf, type ScoreRead } from "../board/score"
import { gainRows, type LinePath } from "../board/lines"
import { sharesOf } from "../compute/share"
import { pathTimeKey, rowsBy, type PathTime } from "./reports"

/** The task inside the message a path begins with (the end of the brief in collab/helpers.ts). */
const taskIn = (text: string) => /\n\nTask:\n([\s\S]+)$/.exec(text)?.[1]?.trim()

/**
 * `tasks` keeps what a path was asked, by its conversation: a task never changes, and a page that looks every few
 * seconds reads each from the record once.
 *
 * Whose a row is, is read where `roguescientist paths` reads it (rowsBy in collab/reports.ts). With `writers`, where
 * a name was used twice, a path's attempts are the rows it wrote and those of its name that nobody can place: never
 * a row another path of that name is known to have written, in this conversation or in another that leads in the
 * same folder. In the lines of work a name is one path (linesOf), and there every attempt is counted once. Without
 * `writers` a row is taken by its name, as it was until 2026-12-16.
 */
export function linePaths(store: Store, leadId: string, read: ScoreRead | undefined, tasks = new Map<string, string>(), writers?: ReadonlyMap<number, readonly string[]>): LinePath[] {
  // where each row stands among the attempts, and which of them were the best of the run when they were written
  const at = new Map<number, number>(), gains = gainRows(read)
  ;(read?.rows ?? []).forEach((row, i) => at.set(row.n, i + 1))
  const shares = sharesOf(store, leadId), whose = rowsBy(store, leadId, read, writers, shares)
  return shares.map(x => {
    let task = tasks.get(x.sessionId)
    if (task === undefined) {
      try { const first = store.firstItems(x.sessionId, 4).find(item => item.kind === "user"); task = (first && "text" in first ? taskIn(first.text) : undefined) ?? "" } catch { task = "" }
      tasks.set(x.sessionId, task)
    }
    const time = store.get<PathTime | null>(pathTimeKey(x.sessionId), null)
    const mine = whose.get(x.sessionId), rows = [...(mine?.own ?? []), ...(mine?.unsure ?? [])].sort((a, b) => a.n - b.n)
    const tries = rows.map(row => ({
      n: at.get(row.n)!,
      // a row that was taken back, or is a result from outside, is an attempt with no score of the line's own
      ...(!row.out && !row.outside && !row.none && Number.isFinite(row.score) ? { score: row.score, noise: noiseOf(row, read ?? {}) } : {}),
      ...(gains.has(row.n) ? { up: true as const } : {}),
    }))
    return { name: x.share.path, task, started: time?.started ?? x.share.at, atWork: x.status === "working" || x.status === "waiting", rows: rows.length, improved: tries.filter(t => t.up).length, ...(tries.length ? { tries } : {}), ...(read?.goal ? { goal: read.goal } : {}) }
  })
}
