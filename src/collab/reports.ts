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
import type { ScoreRead, ScoreRow } from "../board/score"
import { precise, span } from "../core/format"
import type { HelperAsk } from "../core/handoff"
import type { Brief, FindingStatus } from "../core/blocks"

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
  /**
   * Rows of its name that cannot be told to be its own or another's, where who wrote each row was asked (`writers`
   * of pathsNow): the ledger does not know them, or another path of that name was working when they came.
   */
  unsure?: number
  reports: PathReport[]
}

/**
 * Whose the rows that carry a path's name are, for every path a conversation started: by its conversation, the rows
 * that are its own and how many nobody can place. One reading for what is said of a path's rows wherever it is said:
 * `roguescientist paths`, the lines of work, the account at a path's end and what was found at a plateau. Until
 * 2026-12-16 only the last asked who wrote a row, and the other three went by the name: a path that wrote one row of
 * 0.61 was said to have "2 rows of its own, the best 0.99", the other being a row of an earlier path of its name, and
 * the lines of work gave every path of a name all the rows of that name (a review).
 *
 * A name used once in the folder is its path's: every row of that name is its own, as before. Where a name was
 * used again (by this conversation, or by another that leads in the same folder), `writers` say (rowWriters in
 * board/provenance.ts: the conversations working when each row came): a row is a path's own where it was working
 * then and no other path of that name was, another's where only another was, and else nobody can say (a job of a
 * path writes rows while none of its turns runs, and a project may have no ledger). With no `writers` given, a row
 * is taken by its name.
 */
export function rowsBy(store: Store, leadId: string, read: ScoreRead | undefined, writers?: ReadonlyMap<number, readonly string[]>, mine = sharesOf(store, leadId)): Map<string, { own: ScoreRow[]; unsure: ScoreRow[] }> {
  // the other conversations are read only where who wrote a row is asked: the list is read once for all of them
  const all = writers ? store.sessions(1000) : [], sessions = new Map(all.map(r => [r.id, r]))
  const shares = new Map<string, ReturnType<typeof sharesOf>>([[leadId, mine]])
  const sharesFor = (lead: string) => { let had = shares.get(lead); if (!had) shares.set(lead, had = sharesOf(store, lead, all)); return had }
  // the name of the path a conversation is, for every conversation a row may have been written by
  const pathOf = (id: string) => { const lead = sessions.get(id)?.parentId; return lead ? sharesFor(lead).find(x => x.sessionId === id)?.share.path : undefined }
  // how many conversations were a path of each name in this folder: those of every conversation that leads there
  const used = new Map<string, number>(), cwd = sessions.get(leadId)?.cwd
  if (writers) for (const r of sessions.values()) if (!r.parentId && (r.id === leadId || r.cwd === cwd)) for (const x of sharesFor(r.id)) used.set(x.share.path, (used.get(x.share.path) ?? 0) + 1)
  const out = new Map<string, { own: ScoreRow[]; unsure: ScoreRow[] }>()
  for (const x of sharesFor(leadId)) {
    const named = (read?.rows ?? []).filter(row => String(row.row.path ?? "").trim() === x.share.path)
    if (!writers || (used.get(x.share.path) ?? 0) <= 1) { out.set(x.sessionId, { own: named, unsure: [] }); continue }
    const own: ScoreRow[] = [], unsure: ScoreRow[] = []
    for (const row of named) {
      const by = writers.get(row.n) ?? [], mine = by.includes(x.sessionId), other = by.some(id => id !== x.sessionId && pathOf(id) === x.share.path)
      if (mine && !other) own.push(row)
      else if (!other || mine) unsure.push(row)
    }
    out.set(x.sessionId, { own, unsure })
  }
  return out
}

/**
 * Every path a conversation started, in the order they began, as the record has them. A path's rows are its own as
 * rowsBy reads them: with `writers`, by who was writing when each came where its name was used twice, and a row
 * nobody can place is counted as `unsure`.
 */
export function pathsNow(store: Store, leadId: string, read: ScoreRead | undefined, writers?: ReadonlyMap<number, readonly string[]>): PathNow[] {
  const all = store.sessions(1000), rows = new Map(all.map(r => [r.id, r])), shares = sharesOf(store, leadId, all)
  const whose = rowsBy(store, leadId, read, writers, shares)
  return shares.flatMap(x => {
    const r = rows.get(x.sessionId)
    if (!r) return []
    const time = store.get<PathTime | null>(pathTimeKey(x.sessionId), null)
    const ended = store.get<PathEnded | null>(pathEndedKey(x.sessionId), null)
    const { own, unsure: unplaced } = whose.get(x.sessionId) ?? { own: [], unsure: [] }, unsure = unplaced.length
    const scores = own.filter(row => !row.out && !row.outside && Number.isFinite(row.score)).map(row => row.score)
    const best = scores.length && read?.goal ? (read.goal === "min" ? Math.min(...scores) : Math.max(...scores)) : undefined
    return [{
      path: x.share.path, sessionId: x.sessionId, ...(r.model ? { model: r.model } : {}), atWork: r.status === "working" || r.status === "waiting",
      started: time?.started ?? r.createdAt, ...(time?.minutes ? { minutes: time.minutes } : {}), last: r.updatedAt, ...(ended ? { ended } : {}),
      rows: own.length, scored: scores.length, ...(best !== undefined ? { best } : {}), ...(unsure ? { unsure } : {}), reports: reportsOf(store, x.sessionId),
    }]
  })
}

const clock = (ms: number) => { const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0"); return `${two(d.getHours())}:${two(d.getMinutes())}` }
const head = (text: string, most: number) => { const one = text.replace(/\s+/g, " ").trim(); return one.length > most ? `${one.slice(0, most - 1).trimEnd()}…` : one }

/**
 * What a path wrote in the score file, in a few words. Rows of its name that nobody can place (`unsure`) are said
 * as that, and are in no count and no best: they may be an earlier path's of the same name.
 */
export function rowsWords(p: Pick<PathNow, "rows" | "scored" | "best" | "unsure">): string {
  const n = p.unsure ?? 0
  if (!p.rows) return n ? `${precise(n)} ${n === 1 ? "row carries" : "rows carry"} its name, and whether ${n === 1 ? "it is" : "they are"} its own or another path's of that name cannot be told.` : "No row of its own is in the score file."
  const scored = !p.scored ? "none with a score" : `${precise(p.scored)} with a score${p.best !== undefined ? `, the best of them ${precise(p.best)}` : ""}`
  return `${precise(p.rows)} ${p.rows === 1 ? "row" : "rows"} of its own in the score file, ${scored}${n ? `; ${precise(n)} more ${n === 1 ? "carries" : "carry"} its name and cannot be told from another path's of that name` : ""}.`
}

/**
 * One path in one line: whether it is at work and how much of its time is left, what it wrote, and how its last
 * report begins. With `since`, when the goal that is open began: a path started before it is said as that, so that
 * what an earlier study reached is read as what it is.
 */
export function pathLine(p: PathNow, now = Date.now(), since?: number): string {
  const left = p.minutes ? Math.max(0, Math.round(p.minutes - (now - p.started) / 60_000)) : undefined
  const stands = p.atWork
    ? `at work for ${span(now - p.started)}${left !== undefined ? `, ${left} of its ${p.minutes} minutes left` : ""}`
    : `not at work since ${clock(p.last)}, after ${span(Math.max(0, p.last - p.started))}${p.ended?.why ? ` (ended: ${head(p.ended.why, 80)})` : ""}`
  const last = p.reports.at(-1)
  const said = last ? `Reported ${p.reports.length === 1 ? "once" : `${precise(p.reports.length)} times`}, last at ${clock(last.at)}: ${head(last.text, 140)}` : "No report yet."
  const earlier = since !== undefined && p.started < since ? ", started before this goal began" : ""
  return `${p.path}${p.model ? ` (${p.model})` : ""}${earlier}: ${stands}. ${rowsWords(p)} ${said}`
}

/** What one path reported: its last report whole and those before it by how they begin, or all of them whole. */
export function pathReports(p: PathNow, whole: boolean, now = Date.now(), since?: number): string[] {
  const lines = [pathLine({ ...p, reports: [] }, now, since).replace(/ No report yet\.$/, "")]
  if (!p.reports.length) return [...lines, "It has reported nothing yet. What it does is in its files and in its rows of the score file."]
  p.reports.forEach((r, i) => {
    const lastOne = i === p.reports.length - 1
    lines.push("", `Report ${i + 1} of ${p.reports.length}, at ${clock(r.at)}${whole || lastOne ? ":" : `, how it begins (roguescientist path ${p.path} all gives every report whole):`}`, whole || lastOne ? r.text.trim() : head(r.text, 300))
  })
  return lines
}

/**
 * One thing found, for what is said when the best score has hardly moved: a finding or an option set aside in the
 * brief of the one that leads, or how the latest report of a path begins. Each says where it comes from.
 */
export type Found =
  | { kind: "finding"; at: number; text: string; status: FindingStatus; evidence?: string }
  | { kind: "aside"; at: number; text: string; why?: string }
  /**
   * `rows` and the rest are left out where its rows cannot be told from those of another path of its name
   * (PathNow.unsure). `earlier`: the path reported again after this one. `elsewhere`, on a path's latest: how many
   * reports earlier paths of its name wrote in this study, which are not taken here.
   */
  | { kind: "report"; at: number; text: string; path: string; model?: string; rows?: number; scored?: number; best?: number; earlier?: true; elsewhere?: number }
  /**
   * A path whose name was used again and that has reported nothing in this study yet, while earlier paths of that
   * name wrote `n` reports in it: nothing of them is taken here, and that they are there is said. `at` is when the
   * last of them was written.
   */
  | { kind: "elsewhere"; at: number; path: string; n: number }

/**
 * What was found, from the record, for the moment the best score has hardly moved (src/boot.ts). The one that leads
 * was told then how long the best had stood and what the work was made of, as counts, and nothing of what was learned:
 * a run gained 0.00025 over 552 attempts, and one warned of a slow stretch went on with four like paths under new
 * names (docs/testing.md). The person, 2026-12-15, by a review of the research loop: give the lead the evidence at
 * the moment it is asked to reconsider, and the minds from outside asked with it the same, attributed.
 *
 * The brief's findings with their status and evidence and what it set aside with why, as its author wrote them; and
 * the reports of each path that were written since the study began (`since`): the latest of each first, then what
 * each said before, where it says something else. Until 2026-12-16 only the latest of a path was taken, and a
 * path that wrote "the 0.96 comparison leaked household membership, row 2 was withdrawn" and then "calibration
 * barely changed the baseline" was said by the second alone (a review). Of paths of one name only the one
 * roguescientist path NAME reads is taken (pathNamed in src/compute/share.ts: the one at work, else the last), so that
 * what is said of a path is what that command gives; what earlier paths of that name reported is counted
 * (`elsewhere`), also where the one taken has said nothing yet: until 2026-12-16 a path that had not reported was
 * left out with that count, and a warning an earlier path of its name had written in this study was neither said
 * nor said to be missing, until the new one wrote its first report (a review). Read when a plateau or a real gain is said. Which brief and paths belong to the study is the
 * caller's (foundFor in collab/second.ts).
 *
 * Each is kept as its author wrote it: only the same record twice (the same words, status and evidence) is said once.
 * Until 2026-12-15 one set of words was shared by the reports and the brief, and a path that said "averaging improves
 * accuracy" took the place of the brief's finding that it is refuted, with its evidence and why it was set aside (a
 * review of the plateau handoff).
 */
export function foundOf(o: { brief?: { brief: Brief; ts: number }; paths: readonly PathNow[]; since: number }): Found[] {
  const out: Found[] = []
  const seen = new Set<string>(), once = (...parts: Array<string | undefined>) => { const k = JSON.stringify(parts.map(p => (p ?? "").replace(/\s+/g, " ").trim().toLowerCase())); if (seen.has(k)) return false; seen.add(k); return true }
  const named = new Map<string, PathNow[]>()
  for (const p of o.paths) named.set(p.path, [...(named.get(p.path) ?? []), p])
  const reports = [...named.values()].flatMap((all): Array<Extract<Found, { kind: "report" | "elsewhere" }>> => {
    const p = all.findLast(x => x.atWork) ?? all.at(-1)!
    const said = p.reports.filter(r => r.at >= o.since).map(r => ({ at: r.at, text: opening(r.text) })).filter(r => r.text), last = said.at(-1)
    const others = all.flatMap(x => (x === p ? [] : x.reports.filter(r => r.at >= o.since))), elsewhere = others.length
    if (!last) return elsewhere ? [{ kind: "elsewhere" as const, path: p.path, at: Math.max(...others.map(r => r.at)), n: elsewhere }] : []
    once("report", p.path, last.text)
    const who = { kind: "report" as const, path: p.path, ...(p.model ? { model: p.model } : {}) }
    return [
      { ...who, at: last.at, text: last.text, ...(p.unsure ? {} : { rows: p.rows, scored: p.scored, ...(p.best !== undefined ? { best: p.best } : {}) }), ...(elsewhere ? { elsewhere } : {}) },
      ...said.slice(0, -1).reverse().filter(r => once("report", p.path, r.text)).map(r => ({ ...who, at: r.at, text: r.text, earlier: true as const })),
    ]
  }).sort((a, b) => Number("earlier" in a) - Number("earlier" in b) || b.at - a.at)
  out.push(...reports)
  const b = o.brief
  if (b) {
    for (const f of b.brief.findings ?? []) if (f.text.trim() && once("finding", f.text, f.status, f.evidence)) out.push({ kind: "finding", at: b.ts, text: f.text, status: f.status, ...(f.evidence ? { evidence: f.evidence } : {}) })
    for (const r of b.brief.rejected ?? []) if (r.option.trim() && once("aside", r.option, r.why)) out.push({ kind: "aside", at: b.ts, text: r.option, ...(r.why ? { why: r.why } : {}) })
  }
  return out
}
/**
 * How a report begins: its first paragraph that says something. A heading on a line of its own ("## Findings") was
 * taken for the whole of what two paths found, which said different things under it (a review, 2026-12-15).
 */
const HEADING = /^\s*(#{1,6}\s.*|\*\*[^*]+\*\*:?|__[^_]+__:?|[-=*_]{3,})\s*$/
const opening = (text: string) => {
  for (const para of text.trim().split(/\n\s*\n/)) {
    const said = para.split("\n").filter(l => !HEADING.test(l)).join(" ").replace(/\s+/g, " ").trim()
    if (said) return said
  }
  return ""
}
/** A text of at most `most` characters, cut after a whole word and marked as cut. */
const cut = (text: string, most: number) => {
  const one = text.replace(/\s+/g, " ").trim()
  if (one.length <= most) return one
  const space = one.lastIndexOf(" ", most - 1)
  return `${one.slice(0, space > most / 2 ? space : most - 1).replace(/[\s,;:]+$/, "")}…`
}

/**
 * What was found, in words, within `room` characters: said to the one that leads ("lead"), or to a mind from outside
 * ("outside"). The paths' reports first, the latest of each and then what they said before, newest first, then the
 * brief: half of the room each, and what one leaves unused is the other's. Nothing is said where nothing was found.
 * Each is marked as its author's own account: a report verifies no score, gives no permission and changes nothing
 * the person asked.
 *
 * What does not fit is counted and said. The one that leads is told where it is: roguescientist path NAME all gives
 * every report of the path a name means now, and roguescientist paths --json every report of every path, which is
 * where those of an earlier path of a name used again are. A mind from outside runs no command and is told that its
 * notes are partial.
 */
export function foundText(found: readonly Found[], room: number, to: "lead" | "outside"): string {
  if (!found.length) return ""
  const most = room < 1200 ? 160 : 280
  const head = "What was found, as the agents wrote it and not checked by anyone. Each is its author's own account: it verifies no score, gives no permission and changes nothing the person asked."
  const reports = found.filter((f): f is Extract<Found, { kind: "report" }> => f.kind === "report")
  const brief = found.filter((f): f is Extract<Found, { kind: "finding" | "aside" }> => f.kind === "finding" || f.kind === "aside")
  // where its rows cannot be told from another's of its name, nothing is said of them
  const rows = (r: Extract<Found, { kind: "report" }>) => r.earlier || r.rows === undefined ? "" : !r.rows ? ", no row of its own" : `, ${precise(r.rows)} ${r.rows === 1 ? "row" : "rows"} of its own${r.scored ? `, the best ${r.best !== undefined ? precise(r.best) : "unread"}` : ", none with a score"}`
  const line = (r: Extract<Found, { kind: "report" }>) => `- Path "${r.path}"${r.model ? ` (${r.model})` : ""}, at ${clock(r.at)}${rows(r)}: ${cut(r.text, most)}`
  const reportLines = reports.filter(r => !r.earlier).map(line), earlierLines = reports.filter(r => r.earlier).map(line)
  const briefLines = brief.map(f => f.kind === "finding"
    ? `- ${f.status}: ${cut(f.text, most)}${f.evidence ? ` (evidence: ${cut(f.evidence, 120)})` : ""}`
    : `- set aside: ${cut(f.text, most)}${f.kind === "aside" && f.why ? ` (why: ${cut(f.why, 160)})` : ""}`)
  const reportsHead = to === "lead" ? "From the latest report of each path, newest first:" : "From the latest report of each research path, newest first:"
  const earlierHead = "What those paths reported before that, newest first:"
  const briefAt = brief[0]?.at
  const briefHead = to === "lead" ? `From your brief of ${clock(briefAt ?? 0)}:` : `From the brief of the agent that leads, as of ${clock(briefAt ?? 0)}:`
  // what each part takes: its own lines in order, within what it is given
  const need = (head: string, lines: string[]) => lines.length ? head.length + 1 + lines.reduce((n, l) => n + l.length + 1, 0) : 0
  // `first` are taken before the rest where not all fit, and all are said in their own order
  const take = (head: string, lines: string[], given: number, first: (i: number) => boolean = () => false): string[] => {
    const keep = new Set<number>()
    let left = given - head.length - 1
    for (const pass of [true, false]) lines.forEach((l, i) => { if (first(i) !== pass || keep.has(i) || left < l.length + 1) return; left -= l.length + 1; keep.add(i) })
    return keep.size ? [head, ...lines.filter((_, i) => keep.has(i))] : []
  }
  const used = (lines: string[]) => lines.reduce((n, l) => n + l.length + 1, 0), shown = (lines: string[]) => Math.max(0, lines.length - 1)
  // reports of earlier paths of a name that was used again: not taken here, and said to be elsewhere
  const elsewhere = found.reduce((n, f) => n + (f.kind === "report" ? f.elsewhere ?? 0 : f.kind === "elsewhere" ? f.n : 0), 0)
  const elsewhereSaid = !elsewhere || to !== "lead" ? "" : `${precise(elsewhere)} ${elsewhere === 1 ? "report" : "reports"} of an earlier path of a name that was used again ${elsewhere === 1 ? "is" : "are"} not here: roguescientist paths --json has every report of every path.`
  // what is left out is said in a line of its own, which needs this much
  const budget = Math.max(0, room - head.length - (to === "lead" ? 150 + (elsewhereSaid ? elsewhereSaid.length + 1 : 0) : 80))
  const half = Math.floor(budget / 2)
  const forReports = Math.max(half, budget - need(briefHead, briefLines))
  const r = take(reportsHead, reportLines, forReports)
  // what a path said before its latest report has the room the latest ones left
  const e = take(earlierHead, earlierLines, forReports - used(r))
  // what was refuted or set aside, and why, is kept before the rest of the brief: it is what keeps a way that failed
  // from being taken again, and a path may still say that way works
  const b = take(briefHead, briefLines, budget - used(r) - used(e), i => brief[i]!.kind === "aside" || (brief[i]!.kind === "finding" && (brief[i] as Extract<Found, { kind: "finding" }>).status === "refuted"))
  // nothing fits or nothing was said, and no report of an earlier path of a name is passed over: nothing to say
  if (!r.length && !e.length && !b.length && !elsewhere) return ""
  const leftR = reportLines.length - shown(r) + earlierLines.length - shown(e), leftB = briefLines.length - shown(b)
  const and = [leftR ? `${precise(leftR)} more ${leftR === 1 ? "report" : "reports"}` : "", leftB ? `${precise(leftB)} more ${leftB === 1 ? "entry" : "entries"} of ${to === "lead" ? "your" : "the"} brief` : ""].filter(Boolean).join(" and ")
  const one = leftR + leftB === 1
  const out = to === "lead"
    ? [and ? `${and} ${one ? "is" : "are"} left out here for room${leftR ? ": roguescientist path NAME all gives every report of a path whole" : ""}.` : "", elsewhereSaid].filter(Boolean)
    : and || elsewhere ? [`${and ? `${and} ${one ? "was" : "were"} left out here for room` : "Reports of earlier paths of a name that was used again are not here"}: these notes are partial.`] : []
  return [head, ...r, ...e, ...b, ...out].join("\n")
}
