
/**
 * Whether score `a` is better than score `b`. Two totals that agree in their first twelve digits are one result: a
 * number holds sixteen, and adding the same thousand terms in another order moves the last few. A run merged the same
 * packings twice, got 22.08151351088036 after 22.08151351088039, and Rogue Scientist called it a new best and saved its code.
 */

import type { Panel } from "../core/blocks"
import { linesOf, rowsOf, statsOf } from "./panels"
import { EXTREMES, type ColumnStats, type Disproved, type Extreme, type SourceData } from "./feed"
import { rowHash } from "./row-identity"
import { precise } from "../core/format"

export const beats = (a: number, b: number, goal: "min" | "max"): boolean =>
  (goal === "min" ? a < b : a > b) && Math.abs(a - b) > 1e-12 * Math.max(Math.abs(a), Math.abs(b))
/**
 * The noise a row is read against: the one it says itself, and where it says none, the one of its measure
 * (ScoreRead.noise). A checker wrote the noise of each score into its own row, 0.00129 to 0.00168 over nine rows,
 * and with the last one said read as the noise of every row, each row a path appended decided again which of the
 * earlier bests had been gains (a live run of ShareChat, 2026-12-11).
 */
export const noiseOf = (r: { row: Record<string, unknown> }, read: { noise?: number }): number | undefined =>
  typeof r.row.noise === "number" && Number.isFinite(r.row.noise) && r.row.noise >= 0 ? r.row.noise : read.noise
/** Whether score `a` is better than score `b` by more than the `noise` of the measure, where one was said (ScoreRead.noise). */
export const beyond = (a: number, b: number, goal: "min" | "max", noise?: number): boolean =>
  beats(a, b, goal) && !(noise !== undefined && Number.isFinite(noise) && Math.abs(a - b) <= noise)
/** One attempt of a score file: a row with a number in its score, NaN or infinite when the attempt failed. */
export interface ScoreRow {
  /** Which row of the file it is, from 1: every line that holds something is a row. */
  n: number
  score: number
  row: Record<string, unknown>
  /**
   * Why it does not count toward the best: a later row of the file took it back (`why` is that row's note), the judge
   * printed another number (`why` is that number), or the row says itself that it is a result from outside
   * (`"origin": "reference"`; `why` is its "source"). A published packing that a path imported was logged as an attempt
   * and counted as the best of the run (a live run, 2026-12-08): shown beside the work, it is not the work. Or the row
   * was measured another way than the file measures now (`why` is what its number was called): the file is one record
   * of every attempt, however it was measured, and a number of another measure is no score of this one. Scores of a
   * holdout and of a later window of the same data stood in one file, and the best of one was compared with the other
   * (the ShareChat run, 2026-12-10).
   */
  out?: { by: "file" | "judge" | "reference" | "measure"; why: string }
  /**
   * The row says it is a result from outside that is held here (`"origin": "outside"`; `source` is its "source"): a
   * published solution, a file of someone else's, checked here like any result. It counts like every row, and the
   * label says where it is from. A lead kept the published programs of a competition out of its work for a day,
   * because Rogue Scientist had called them "not counted" (the Santa run, 2026-12-12): the person's word is that
   * knowledge is knowledge, and only the label tells what came from outside from what was made here. A number that
   * was only reported (`"origin": "reference"`) is something else: nothing of it is held, so it is no result here.
   */
  outside?: { source: string }
  /** What the number was called when the row was written: its own "name", or the one of the last row with a number before it. */
  of?: string
  /**
   * The row came with no score at all: a note of something that was tried and gave none. It is an attempt, and it did
   * not fail. Paths wrote such a row for every small trial (6,000 of them in half an hour, a live run, 2026-12-09), and
   * every path that started was then told "5,043 of them failed: their scores are NaN or infinite".
   */
  none?: true
}
/** A score file as every part of Rogue Scientist reads it: the board, the judge, the memory of a directory, keeping an agent working. */
export interface ScoreRead {
  /** Which way is better and the baseline: what the last row that says so says. The name: what the last row with a number calls it, which is the measure the file has now. */
  goal?: "min" | "max"; baseline?: number; name?: string
  /**
   * The difference below which two scores cannot be told apart, for the measure the file has now: what the first
   * row with a score of that measure that says "noise" says, or a later row with no score that says it anew. 0
   * where no sample is in the score. A row that says one is read against its own (noiseOf), and every other row
   * against this. A score better by no more than this is no gain:
   * 22 gains were announced in one evening on a measure of 168,000 rows, one of them 0.0000001, and a path's best
   * came from features replaced by random numbers (the ShareChat run, 2026-12-10).
   */
  noise?: number
  /** Every attempt, in the order of the file: those that failed and those taken back among them. */
  rows: ScoreRow[]
  /** The best of the attempts that count: the first with the best finite score, of those not taken back. A result from outside that is held here is one of them (ScoreRow.outside). */
  best?: ScoreRow
  /** The best of the attempts that count and were made here: `best` itself, unless that one is a result from outside. */
  own?: ScoreRow
  /**
   * What the best row says it breaks: a rule of the task about what a result may use (`"breaks": "the rule"` in the
   * row). Such a result is a result of the work and counts as the best of its measure; what it says is shown beside
   * the score, because for the task it does not count. A run held itself to the rule of a competition for nine hours
   * and stood at what such a model can reach, 0.8416; told that the rule was no limit on what to try, it had 0.879
   * in three minutes and 0.922 in an hour, under a measure of its own, and nothing but the name of that measure said
   * which of the two scores the competition would take (the ShareChat run, 2026-12-11). Some scores keep the
   * rules of a task and some do not, and that is no reason not to attempt them.
   */
  breaks?: string
  /** How many attempts there are, how many of them failed (their score is NaN or infinite), and how many came with no score. */
  tried: number; failed: number; unscored: number
  /** The rows that later rows took back, also of rows that are not among those read. */
  taken: Set<number>
}
/** A row's few words, for where they are repeated: inside a sentence of Rogue Scientist's, without the full stop that ended them. */
const wordsOf = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\s+/g, " ").trim().replace(/[\s.;,:]+$/, "").slice(0, 140) : "")
/**
 * Which rows of a reading were a best when they were written, in two kinds. `real`: the first row that counts, and
 * each row better than the last of these by more than the noise it is read against (noiseOf). `near`: a row better than every
 * row before it, and not by more than the noise over the last real one. For `near` rows, `over` is that last real
 * row. With no noise said, every new best is real. Small steps add up: the tenth of them is real when it stands
 * more than the noise above the last real best.
 */
export function bestSteps(read: Pick<ScoreRead, "rows" | "goal" | "noise">): { real: Set<number>; near: Map<number, { n: number; score: number }>; first?: number } {
  const real = new Set<number>(), near = new Map<number, { n: number; score: number }>()
  if (!read.goal) return { real, near }
  let best: number | undefined, mark: { n: number; score: number } | undefined, first: number | undefined
  for (const r of read.rows) {
    if (r.out || !Number.isFinite(r.score)) continue
    if (best === undefined || !mark) { first = r.n; real.add(r.n); mark = { n: r.n, score: r.score }; best = r.score; continue }
    if (!beats(r.score, best, read.goal)) continue
    if (beyond(r.score, mark.score, read.goal, noiseOf(r, read))) { real.add(r.n); mark = { n: r.n, score: r.score } } else near.set(r.n, mark)
    best = r.score
  }
  return { real, near, ...(first !== undefined ? { first } : {}) }
}
/**
 * What a score file measures, row by row: give it each row in order and it says the measure there is after it.
 *
 * The measure is what the last row with a number calls it ("name"). Where an agent leads research paths, it is the
 * last such row of the one that leads: a row that names a path ("path") and gives a number under another name stays
 * in the record and changes nothing. In a live run (ShareChat, 2026-12-11) a path wrote the difference between two
 * models, 0.000033, as a score under a name of its own, beside 409 scores of the development measure. The whole
 * file was read as that measure at once: the chart and the best were of one row, the one that led was woken with
 * "A real gain: path ... wrote a score of 0.0000330716618", what had been said of the standstill ten minutes
 * before was forgotten, and the one that led wrote four rows to bring its measure back, the best row among them a
 * second time. The path did it again two rows later. Until a row that names no path has given a number a name,
 * every such row counts as before: an agent that works alone, and paths that write before the one that leads has.
 */
export function measureSteps(column = "score"): (row: Record<string, unknown>) => string | undefined {
  let measure: string | undefined, led = false
  return row => {
    const own = typeof row.name === "string" && row.name.trim() ? row.name.trim() : undefined
    if (typeof row[column] !== "number" || !own) return measure
    const path = typeof row.path === "string" && !!row.path.trim()
    if (!path) { measure = own; led = true } else if (!led) measure = own
    return measure
  }
}
/**
 * The one reader of a score file, given its rows with the row of the file each is. A row that says
 * `{"retracts": N, "note": "why"}` takes back row N of the file, an earlier one: its score no longer counts, and the
 * best is the best of the rest. What a row that does not count said of the file (which way is better, the baseline,
 * what the number is called) is not read either. So does a row the judge disproved (`disproved`, kept in the Rogue Scientist home), as long
 * as it is the same attempt. A score that is NaN or infinite is an attempt that was made
 * and failed: tried, and never the best. `goal` is the board's, when it says; otherwise the file's. `taken`: the rows
 * taken back as a feed counted them over every row it read (src/board/feed.ts), the rows it no longer holds and the
 * lists of rows among them; when it is given, the rows' own "retracts" are not read again.
 */
export function readScore(rows: Iterable<{ n: number; row: Record<string, unknown> }>, o: { disproved?: Disproved[]; column?: string; goal?: "min" | "max"; taken?: Map<number, string> } = {}): ScoreRead {
  const column = o.column ?? "score", tried: ScoreRow[] = [], back = new Map<number, string>()
  if (o.taken) for (const [k, why] of o.taken) back.set(k, wordsOf(why))
  let goal: "min" | "max" | undefined, baseline: number | undefined, name: string | undefined
  // The way a row that does not count said is better: it stands only where no row that counts says one. A first
  // row that held the only "goal" of a file and was taken back for its number leaves the way it said.
  let saidAnyway: "min" | "max" | undefined
  // What the number is called by the last row that had a number, of the one that leads where it has said
  // (measureSteps). A row with a note and no score may carry a name of its own, and names nothing that is measured:
  // paths wrote 31 such rows under 18 names beside 399 scores all called "Full score", the last row of the file
  // among them (a live run of Squares, 2026-12-10).
  let measure: string | undefined
  const step = measureSteps(column)
  // The noise each measure was said to have, by its name ("" where no name was said yet), and the row that said
  // it: one that was taken back says nothing. A row with no score says the noise of the measure there is then,
  // or of one it names that a row with a score has named before.
  const noised: Array<{ n: number; of: string; noise: number; own: boolean }> = [], named = new Set<string>()
  // What was taken back is known before any row is read for what it says of the file: the row that takes one back
  // stands after it. Only an earlier row can be taken back, and the first row that takes one back says why.
  const all = Array.isArray(rows) ? rows as Array<{ n: number; row: Record<string, unknown> }> : [...rows]
  if (!o.taken) for (const { n, row } of all) for (const k of Array.isArray(row.retracts) ? row.retracts as unknown[] : [row.retracts]) if (typeof k === "number" && Number.isInteger(k) && k >= 1 && k < n && !back.has(k)) back.set(k, wordsOf(row.note))
  for (const { n, row } of all) {
    const own = typeof row.name === "string" && row.name.trim() ? row.name.trim() : undefined
    const v = row[column]
    // A row that does not count says nothing of the file: one that was taken back, and a number that was only
    // reported outside. Each was read for the way that is better, the baseline and the name before it was known
    // not to count: a loss written by mistake and taken back left two accuracies with no best at all, and a number
    // reported from a paper under its own name did the same (an outside review of the reader, 2026-12-15).
    const silent = back.has(n) || row.origin === "reference"
    if (!silent) {
      measure = step(row)
      if (typeof v === "number" && own) named.add(own)
    }
    // a row is of the measure it names itself, where a number was given that name; otherwise of the measure there is
    const of = own && named.has(own) ? own : measure
    // Nor does a number of another measure than the file has after it, which is the row of a path under a name of
    // its own (measureSteps): its "goal":"min" turned the accuracies of the one that leads round, and the worst of
    // them was the best (the same review). A row with no number says the way and the baseline as before.
    if (!silent && (typeof v !== "number" || !of || of === measure)) {
      if (row.goal === "min" || row.goal === "max") goal = row.goal
      if (typeof row.baseline === "number" && Number.isFinite(row.baseline)) baseline = row.baseline
    } else if (row.goal === "min" || row.goal === "max") saidAnyway = row.goal
    if (!silent && own) name = own
    if (typeof row.noise === "number" && Number.isFinite(row.noise) && row.noise >= 0) noised.push({ n, of: of ?? "", noise: row.noise, own: typeof v === "number" })
    if (typeof v === "number") { tried.push({ n, score: v, row, ...(of ? { of } : {}) }) }
    // An attempt that ended without a score is still an attempt: an agent wrote such a row with a note and no
    // "score" at all (806 of 1,000 packings accepted, so nothing to count), and the list then said "1 tried".
    // A row that only takes another back, or only names the score, is not one.
    else if ((v === undefined || v === null) && row.retracts === undefined && typeof row.note === "string" && row.note.trim()) tried.push({ n, score: NaN, row, none: true })
  }
  const judged = Map.groupBy(o.disproved ?? [], d => d.n)
  for (const t of tried) {
    if (t.row.origin === "outside") t.outside = { source: wordsOf(t.row.source) }
    if (back.has(t.n)) t.out = { by: "file", why: back.get(t.n)! }
    else if (t.row.origin === "reference") t.out = { by: "reference", why: wordsOf(t.row.source) }
    else {
      const d = judged.get(t.n)?.find(d => d.score === t.score && d.hash === rowHash(t.row))
      if (d) t.out = { by: "judge", why: d.judged ?? "" }
      // The measure is the one the last row with a number names (measureSteps). A row written under another name stays in the
      // record, with its number, and counts toward nothing: not the best, not the gain, not the scale of the chart.
      // A row with no score has no number to keep out, and one written before any name was said is of the measure
      // there is.
      else if (column === "score" && !t.none && measure && t.of && t.of !== measure) t.out = { by: "measure", why: t.of }
    }
  }
  goal = o.goal ?? goal ?? saidAnyway
  let best: ScoreRow | undefined, own: ScoreRow | undefined
  if (goal) for (const t of tried) if (!t.out && Number.isFinite(t.score)) {
    if (!best || beats(t.score, best.score, goal)) best = t
    if (!t.outside && (!own || beats(t.score, own.score, goal))) own = t
  }
  // The noise of a measure: what the first row with a score said of it (the baseline's), and after that only what
  // a row with no score says anew. A later row with a score says the noise of its own score (noiseOf), which is
  // not the measure's: a checker wrote the paired noise of each attempt against the best before it into its row,
  // 0.00006 for one blend and 0.0014 for another, and the rows of a path that said none were read against the
  // 0.00006 of the row before them, each step of 0.00008 a gain (a live run of ShareChat, 2026-12-11).
  const noises = new Map<string, number>()
  for (const x of noised) if (!back.has(x.n) && (!x.own || !noises.has(x.of))) noises.set(x.of, x.noise)
  // rows written before any name was said are of the measure there is, and so is the noise they said
  const noise = column === "score" ? noises.get(measure ?? "") ?? noises.get("") : undefined
  const breaks = breaksOf(best?.row)
  return { goal, baseline, name: column === "score" ? measure ?? name : name, ...(noise !== undefined ? { noise } : {}), ...(breaks ? { breaks } : {}), rows: tried, best, ...(own ? { own } : {}), tried: tried.length, failed: tried.filter(t => !t.none && !Number.isFinite(t.score)).length, unscored: tried.filter(t => t.none).length, taken: new Set(back.keys()) }
}
/** What a row says its result breaks, a rule of the task about what a result may use: nothing where it says none. */
export function breaksOf(row: Record<string, unknown> | undefined): string | undefined {
  const said = row?.breaks
  return typeof said === "string" && said.trim() ? wordsOf(said) : undefined
}
/** Why a row does not count, in a few words. */
export const outWords = (out: NonNullable<ScoreRow["out"]>) => (out.by === "measure" ? `measured another way, not counted: ${out.why}` : out.by === "reference" ? `a number reported outside, not held here${out.why ? `: ${out.why}` : ""}` : out.by === "file" ? `taken back${out.why ? `: ${out.why}` : ""}` : `disproved: the judge printed ${out.why || "another number"}`)
/** Where a row that counts is from, when it is a result from outside held here: the label beside it, in a few words. */
export const outsideWords = (o: NonNullable<ScoreRow["outside"]>) => `from outside${o.source ? `: ${o.source}` : ""}`
/**
 * How a row stands, in a few words, wherever a row is said to an agent: its number where it counts, with where it
 * is from and what it breaks; and where it does not count, why, with the number it said inside that reason and
 * nowhere by itself. A note with no score is that, and neither failed nor succeeded; a score that is no number is
 * an attempt that failed.
 *
 * The command a path runs before it tries an idea said a row that was taken back as "measured by path ... (score
 * 0.96)", beside a best of 0.78, and a note with no score as "score NaN": the reader had both right, and the caller
 * kept only the number (a review, 2026-12-16). Every place that says a row reads here, so that a row means the same
 * in each.
 */
export function rowSaid(r: ScoreRow): string {
  const had = Number.isFinite(r.score) ? `; its ${precise(r.score)} does not count` : ""
  if (r.out) return `${outWords(r.out)}${had}`
  if (r.none) return "a note with no score"
  if (!Number.isFinite(r.score)) return `failed: its score is ${Number.isNaN(r.score) ? "NaN" : "infinite"}`
  return `${r.of ?? "score"} ${precise(r.score)}${rowLabels(r)}`
}
/** What stands beside the number of a row that counts: that it is from outside, and the rule of the task it breaks. Nothing for most rows. */
export function rowLabels(r: ScoreRow): string {
  const breaks = breaksOf(r.row)
  return `${r.outside ? `, ${outsideWords(r.outside)}` : ""}${breaks ? `, breaks: ${breaks}` : ""}`
}
/** The same as plain facts, for the JSON of a command: what the row says, and whether and why it counts. */
export interface RowFacts {
  n: number; path?: string; note?: string
  /** What its number was called, and the number: null where it gave none or one that is no number. */
  of?: string; score: number | null
  /** It counts toward the best of the file. */
  counts: boolean
  none?: true; failed?: true; out?: NonNullable<ScoreRow["out"]>; outside?: NonNullable<ScoreRow["outside"]>; breaks?: string
}
export function rowFacts(r: ScoreRow): RowFacts {
  const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined)
  const path = text(r.row.path), note = text(r.row.note), finite = Number.isFinite(r.score), breaks = breaksOf(r.row)
  return {
    n: r.n, ...(path ? { path } : {}), ...(note ? { note } : {}), ...(r.of ? { of: r.of } : {}), score: finite ? r.score : null, counts: !r.out && finite,
    ...(r.none ? { none: true as const } : !finite ? { failed: true as const } : {}), ...(r.out ? { out: r.out } : {}), ...(r.outside ? { outside: r.outside } : {}), ...(breaks ? { breaks } : {}),
  }
}
/** Whether one of the cached extremes still counts, even after its row leaves the visible history. */
const outOf = (read: ScoreRead, disproved: Disproved[], e: Extreme) => {
  const row = e.row
  return read.taken.has(e.at) || row?.origin === "reference" || (!!row && disproved.some(d => d.n === e.at && d.score === e.v && d.hash === rowHash(row)))
    // a row no longer held that says itself what its number is called, where the file now calls it something else
    || (!!row && !!read.name && typeof row.name === "string" && !!row.name.trim() && row.name.trim() !== read.name)
}
/** The best attempt that counts, as a score panel names it: its score, its row of the file, which run it is of, and its row. */
export interface ScoreBest { score: number; n: number; run: number; row: Record<string, unknown> } 
/** A score counted over everything read: what a score panel's figures, its notes and its list of attempts say. */
export interface ScoreCount {
  /** Each run's rows held, read by readScore. */
  reads: ScoreRead[]
  best?: ScoreBest
  tried: number; failed: number
  /** The attempts that came with no score, of the rows held. */
  unscored: number
  /** Every one of the best values a long file keeps is taken back or disproved: a better one that counts may stand in a row no longer held. */
  unsure: boolean
  /** The rows that do not count, in the order of the file: those held, and those no longer held that a later row took back. */
  outs: Array<{ run: number; n: number; score?: number; out: NonNullable<ScoreRow["out"]> }>
}
/**
 * The score of a source as the judge counts it, over everything read. Of a long file the rows held are read by
 * readScore, with what was taken back over every row read; the best of the rows no longer held is the first of the
 * few best values the feed kept (src/board/feed.ts) that still counts, so that when the best row is taken back the
 * next best is found, and the panel, the judge and the memory of the directory name the same row.
 */
export function scoreCount(panel: Extract<Panel, { type: "score" }>, data: SourceData): ScoreCount {
  // counted once for a source as it was read and a panel: the Board asks for it several times each time it is drawn,
  // and a source is a new one whenever its files were read anew (Feed.look). What is handed out is for reading only.
  let counted = countCache.get(data)?.get(panel)
  if (counted) return counted
  counted = countScore(panel, data)
  if (!countCache.has(data)) countCache.set(data, new WeakMap())
  countCache.get(data)!.set(panel, counted)
  return counted
}
const countCache = new WeakMap<SourceData, WeakMap<Panel, ScoreCount>>()
function countScore(panel: Extract<Panel, { type: "score" }>, data: SourceData): ScoreCount {
  const disproved = data.disproved ?? [], lower = panel.goal === "min", better = (a: number, b: number) => beats(a, b, panel.goal)
  let best: ScoreBest | undefined, tried = 0, failed = 0, unscored = 0, unsure = false
  const outs: ScoreCount["outs"] = []
  const reads = data.runs.map((r, k) => {
    const t = r.table, read = readScore(rowsOf(t), { disproved, column: panel.column, goal: panel.goal, taken: t.taken })
    const s = t.cut ? statsOf(t, panel.column) : undefined
    tried += s ? s.count : read.tried; failed += s ? s.bad : read.failed; unscored += read.unscored
    let b: ScoreBest | undefined = read.best ? { score: read.best.score, n: read.best.n, run: k, row: read.best.row } : undefined
    if (s) {
      const ends = (lower ? s.lows : s.highs) ?? [], e = ends.find(e => !outOf(read, disproved, e))
      if (e && (!b || better(e.v, b.score) || (e.v === b.score && e.at < b.n))) b = { score: e.v, n: e.at, run: k, row: e.row ?? {} }
      // not where every row with a score is held: the best of those is then the best of the file
      if (!e && ends.length >= EXTREMES && s.count - s.bad > EXTREMES && !(t.scored && panel.column === "score")) unsure = true
      // what a later row took back before the rows held begin, with its score when it is one of the values kept
      const first = linesOf(t)[0] ?? Infinity, known = new Map([...(s.lows ?? []), ...(s.highs ?? [])].map(e => [e.at, e] as const))
      // where the rows with a score are held from the start of the file, a row no longer held may lie anywhere among them
      const held = t.scored ? new Set(linesOf(t)) : undefined
      for (const [n, why] of t.taken ?? []) if (held ? !held.has(n) : n < first) outs.push({ run: k, n, score: known.get(n)?.v, out: { by: "file", why: wordsOf(why) } })
      for (const d of disproved) {
        const e = known.get(d.n)
        if (d.n < first && !read.taken.has(d.n) && e?.row && e.v === d.score && d.hash === rowHash(e.row)) outs.push({ run: k, n: d.n, score: d.score, out: { by: "judge", why: d.judged ?? "" } })
      }
    }
    for (const a of read.rows) if (a.out) outs.push({ run: k, n: a.n, score: a.score, out: a.out })
    if (b && (!best || better(b.score, best.score))) best = b
    return read
  })
  outs.sort((a, b) => a.run - b.run || a.n - b.n)
  return { reads, best, tried, failed, unscored, unsure, outs }
}
/**
 * A source as the score is counted: the rows that do not count (taken back, or disproved by the judge) keep everything
 * but their score, and the lowest, the highest and the latest score are of the rows that count. What a score panel
 * draws its chart from, and what any other panel of the score file is drawn from: a plot of it said 1.5 was the best
 * where the judge and the memory said 2.18.
 */
export function onlyCounted(data: SourceData, column = "score", goal?: "min" | "max"): SourceData {
  const disproved = data.disproved ?? []
  let changed = false
  const runs = data.runs.map(r => {
    const t = r.table, read = readScore(rowsOf(t), { disproved, column, goal, taken: t.taken })
    const outs = read.rows.filter(a => a.out), ids = new Set(outs.map(a => a.n))
    const original = t.stats?.get(column), unretracted = column === "score" ? t.unretractedScore : undefined
    const base = unretracted ?? original
    const off = (e: Extreme) => outOf(read, disproved, e)
    // a row that came with no score holds no number in this column and was never counted in it: nothing of it is
    // taken from the counts (12 layouts of others written with a note and no score made the count of bad rows -7)
    const removed = new Map(outs.filter(a => !a.none && (!unretracted || a.out?.by === "judge" || a.out?.by === "reference" || a.out?.by === "measure")).map(a => [a.n, a.score]))
    if (column === "score") {
      for (const [n, score] of t.matchedDisproved ?? []) if (!unretracted || !read.taken.has(n)) removed.set(n, score)
    }
    if (base && t.cut) {
      for (const end of [...(base.lows ?? []), ...(base.highs ?? [])]) if (off(end)) removed.set(end.at, end.v)
      if (base.lastAt !== undefined && base.last !== undefined && read.taken.has(base.lastAt)) removed.set(base.lastAt, base.last)
      if (base.badAt !== undefined && read.taken.has(base.badAt) && !removed.has(base.badAt)) removed.set(base.badAt, NaN)
    }
    if (!ids.size && !removed.size && !unretracted) return r
    changed = true
    const at = linesOf(t)
    const rows = ids.size ? t.rows.map((row, i) => { if (!ids.has(at[i]!)) return row; const { [column]: _score, ...rest } = row; return rest }) : t.rows
    const corrected = base && t.cut && !removed.size ? base : statsOf({ ...t, rows, stats: undefined }, column)
    const stats = t.stats && new Map(t.stats).set(column, base && t.cut && removed.size ? withoutScores(base, corrected, removed) : corrected)
    return { ...r, table: { ...t, rows, stats } }
  })
  return changed ? { ...data, runs } : data
}
/** Drop known exclusions from a clipped history. The rows held can supply extremes when all the cached ones are gone. */
function withoutScores(base: ColumnStats, held: ColumnStats, removed: Map<number, number>): ColumnStats {
  const lows = base.lows?.filter(e => !removed.has(e.at)), highs = base.highs?.filter(e => !removed.has(e.at))
  const lo = lows?.length ? lows : held.lows, hi = highs?.length ? highs : held.highs
  const last = base.lastAt !== undefined && removed.has(base.lastAt) ? { last: held.last, lastAt: held.lastAt } : {}
  const count = base.count - removed.size, removedBad = [...removed.values()].filter(v => !Number.isFinite(v)).length, bad = base.bad - removedBad
  const firstBadRemoved = base.badAt !== undefined && removed.has(base.badAt)
  const before = base.badAt !== undefined && base.before !== undefined && !firstBadRemoved
    ? base.before - [...removed.keys()].filter(n => n < base.badAt!).length : undefined
  const badAt = bad === held.bad ? held.badAt : firstBadRemoved ? undefined : base.badAt
  const kinds = bad === held.bad ? held.kinds : removedBad ? [] : base.kinds
  return { ...base, count, bad, badAt, before, kinds, lows: lo, highs: hi, min: lo?.[0]?.v, minAt: lo?.[0]?.at, max: hi?.[0]?.v, maxAt: hi?.[0]?.at, ...last }
}
