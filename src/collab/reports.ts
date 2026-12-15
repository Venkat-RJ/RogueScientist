/**
 * What a research path reported, kept in the record, and how every path of a conversation stands.
 *
 * Until 2026-12-09 every report of a path was sent to the one that leads when it was written, and began a turn of
 * it. In a live run of 12 hours that was 188 of the 276 messages that reached it: it was woken to read, and for
 * most of them had nothing to do. The person asked, of that run, why sub agents need the lead at all, and then
 * decided that nothing goes to the lead: the paths explore by themselves, and the lead looks into any path
 * whenever it wants. So a report is written here and sent to nobody. The one that leads reads it when it chooses
 * (roguescientist paths, roguescientist path NAME), and is told by Rogue Scientist only of what it has to act on: a
 * path that ended, failed or asks for compute, a real gain of the best score, and a score that has hardly moved.
 */
import type { Store } from "../store/db"
import { pathEndedKey, sharesOf, type PathEnded } from "../compute/share"
import type { ScoreRead } from "../board/score"
import { precise, span } from "../core/format"
import type { HelperAsk } from "../core/handoff"

export interface PathReport { at: number; text: string }
/** When a path began and the minutes it has: written when it starts, so that another process can say what is left. */
export interface PathTime { started: number; minutes?: number }
export const pathReportsKey = (sessionId: string) => `path:reports:${sessionId}`
export const pathTimeKey = (sessionId: string) => `path:time:${sessionId}`
/**
 * What a path was asked, kept while it is at work, so that a path at work when Rogue Scientist closed goes on at the
 * next start (Helpers.resume). Cleared when the path ends. `started` and `minutes` are those of PathTime.
 */
export interface PathAsk { lead: string; ask: HelperAsk; started: number; minutes?: number }
export const pathAskKey = (sessionId: string) => `path:ask:${sessionId}`
/** When Rogue Scientist was closed with the path at work: written as it closes. After a crash the path's last entry says it. */
export interface PathPaused { at: number }
export const pathPausedKey = (sessionId: string) => `path:paused:${sessionId}`

export function reportsOf(store: Store, sessionId: string): PathReport[] {
  const all = store.get<PathReport[] | null>(pathReportsKey(sessionId), null)
  return Array.isArray(all) ? all.filter(r => r && typeof r.text === "string" && typeof r.at === "number") : []
}
/** Keep a report of a path. Says how many it has written now. */
export function addReport(store: Store, sessionId: string, text: string, at = Date.now()): number {
  const all = reportsOf(store, sessionId)
  all.push({ at, text })
  store.set(pathReportsKey(sessionId), all)
  return all.length
}

export interface PathNow {
  path: string; sessionId: string; model?: string; atWork: boolean
  started: number; minutes?: number
  /** When it was last heard of, for one that is not at work, and what the one that leads said when it ended it. */
  last: number; ended?: PathEnded
  /** Its own rows in the score file: all of them, those with a score, and the best of those. */
  rows: number; scored: number; best?: number
  reports: PathReport[]
}

/** Every path a conversation started, in the order they began, as the record has them. */
export function pathsNow(store: Store, leadId: string, read: ScoreRead | undefined): PathNow[] {
  const rows = new Map(store.sessions(1000).map(r => [r.id, r]))
  return sharesOf(store, leadId).flatMap(x => {
    const r = rows.get(x.sessionId)
    if (!r) return []
    const time = store.get<PathTime | null>(pathTimeKey(x.sessionId), null)
    const ended = store.get<PathEnded | null>(pathEndedKey(x.sessionId), null)
    const own = (read?.rows ?? []).filter(row => String(row.row.path ?? "").trim() === x.share.path)
    const scores = own.filter(row => !row.out && !row.outside && Number.isFinite(row.score)).map(row => row.score)
    const best = scores.length && read?.goal ? (read.goal === "min" ? Math.min(...scores) : Math.max(...scores)) : undefined
    return [{
      path: x.share.path, sessionId: x.sessionId, ...(r.model ? { model: r.model } : {}), atWork: r.status === "working" || r.status === "waiting",
      started: time?.started ?? r.createdAt, ...(time?.minutes ? { minutes: time.minutes } : {}), last: r.updatedAt, ...(ended ? { ended } : {}),
      rows: own.length, scored: scores.length, ...(best !== undefined ? { best } : {}), reports: reportsOf(store, x.sessionId),
    }]
  })
}

const clock = (ms: number) => { const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0"); return `${two(d.getHours())}:${two(d.getMinutes())}` }
const head = (text: string, most: number) => { const one = text.replace(/\s+/g, " ").trim(); return one.length > most ? `${one.slice(0, most - 1).trimEnd()}…` : one }

/** What a path wrote in the score file, in a few words. */
export function rowsWords(p: Pick<PathNow, "rows" | "scored" | "best">): string {
  if (!p.rows) return "No row of its own is in the score file."
  const scored = !p.scored ? "none with a score" : `${precise(p.scored)} with a score${p.best !== undefined ? `, the best of them ${precise(p.best)}` : ""}`
  return `${precise(p.rows)} ${p.rows === 1 ? "row" : "rows"} of its own in the score file, ${scored}.`
}

/** One path in one line: whether it is at work and how much of its time is left, what it wrote, and how its last report begins. */
export function pathLine(p: PathNow, now = Date.now()): string {
  const left = p.minutes ? Math.max(0, Math.round(p.minutes - (now - p.started) / 60_000)) : undefined
  const stands = p.atWork
    ? `at work for ${span(now - p.started)}${left !== undefined ? `, ${left} of its ${p.minutes} minutes left` : ""}`
    : `not at work since ${clock(p.last)}, after ${span(Math.max(0, p.last - p.started))}${p.ended?.why ? ` (ended: ${head(p.ended.why, 80)})` : ""}`
  const last = p.reports.at(-1)
  const said = last ? `Reported ${p.reports.length === 1 ? "once" : `${precise(p.reports.length)} times`}, last at ${clock(last.at)}: ${head(last.text, 140)}` : "No report yet."
  return `${p.path}${p.model ? ` (${p.model})` : ""}: ${stands}. ${rowsWords(p)} ${said}`
}

/** What one path reported: its last report whole and those before it by how they begin, or all of them whole. */
export function pathReports(p: PathNow, whole: boolean, now = Date.now()): string[] {
  const lines = [pathLine({ ...p, reports: [] }, now).replace(/ No report yet\.$/, "")]
  if (!p.reports.length) return [...lines, "It has reported nothing yet. What it does is in its files and in its rows of the score file."]
  p.reports.forEach((r, i) => {
    const lastOne = i === p.reports.length - 1
    lines.push("", `Report ${i + 1} of ${p.reports.length}, at ${clock(r.at)}${whole || lastOne ? ":" : `, how it begins (roguescientist path ${p.path} all gives every report whole):`}`, whole || lastOne ? r.text.trim() : head(r.text, 300))
  })
  return lines
}
