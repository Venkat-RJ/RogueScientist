/**
 * What an experiment tried, one attempt to a row of its score file, for the list beside the conversation.
 *
 * The rows are read by the one reader of a score file (scoreCount in ./board.ts), so the list, the Board and the
 * judge name the same best: a row taken back or disproved is never the best here either, and a NaN is an attempt
 * that was made and failed. Nothing is asked of the agent beyond the file it already writes.
 */
import type { Item } from "../../core/types"
import { keptFor } from "../../core/kept"
import type { SourceData } from "../../board/feed"
import { scorePanel } from "./board"
import { beats, bestSteps, outWords, scoreCount } from "../../board/score"
import type { Panel } from "../../core/blocks"

/** How an attempt stands: a new best when it was written, the same score as the best before it, a worse one, one that failed, one that no longer counts. */
export type AttemptKind = "best" | "tie" | "worse" | "failed" | "out"
export interface Attempt {
  /** Which row of the score file it is, from 1: what "row 31" means everywhere else in Rogue Scientist. */
  n: number
  /** When it was written, in milliseconds, when the row says. */
  at?: number
  kind: AttemptKind
  /** Its score, when it is a number that can be compared. */
  score?: number
  /** For a new best after the first: how much better than the best before it. */
  gain?: number
  /**
   * Better than every row before it, and by no more than the noise of the measure over the last best that was more
   * than that (ScoreRead.noise). It is listed with its score and is no new best: it has no star and begins no count.
   */
  within?: true
  /** It is the best that stands now. */
  top: boolean
  /** What was tried, in a few words: the start of the row's note. */
  name: string
  /** The rest of the note. */
  detail: string
  /** Why it does not count, for one that was taken back or disproved. */
  why?: string
  /** It came with a note and no score: tried, and not failed. */
  none?: true
  /** It is a result from outside that is held here (`"origin": "outside"`): it counts like every attempt, and the row says where it is from. */
  outside?: boolean
  /** It is a number that was only reported outside (`"origin": "reference"`): shown beside the work, and no result held here. */
  reported?: boolean
  /** The research path the row says wrote it (`"path"`). */
  path?: string
  /** In a list it stands for this many rows in a row, all with its name and none of them a new best; `since` is the first of them. */
  times?: number; since?: number
}
export interface Attempts {
  title: string
  goal: "min" | "max"
  /** In the order of the file. */
  list: Attempt[]
  /** The best score that counts, over everything read. */
  best?: number
  tried: number; improved: number; failed: number
  /** Those that came with no score: tried, and not failed. */
  unscored: number
  /** Of a long file only the latest rows are held: the list begins after the first attempts. */
  cut: boolean
  /** Decimals that tell the scores of the list apart. */
  digits: number
}

/** A note as a name and the rest: the name ends at the first colon, semicolon or bracket. */
export function splitNote(note: string): { name: string; detail: string } {
  const text = note.replace(/\s+/g, " ").trim()
  const cut = text.search(/[:;]| \(/)
  if (cut <= 0) return { name: text, detail: "" }
  return { name: text.slice(0, cut).trim(), detail: text.slice(cut).replace(/^[:;]\s*/, "").trim() }
}

/** The fewest decimals, up to `most`, at which scores that differ are still written differently. */
export function tellApart(values: number[], most = 6): number {
  const known = [...new Set(values.filter(Number.isFinite))]
  for (let d = 0; d <= most; d++) if (new Set(known.map(v => v.toFixed(d))).size === known.length) return d
  return most
}

/**
 * The decimals the scores of a list are written with: enough to tell them apart, and never fewer than four figures
 * of the smallest hold, so that a score is not rounded past what the step beside it says (27.25 after 28.0 is a step
 * of 0.75, not "27.3") and the best of a run that began far away keeps its figures (816.9 after 6369.8, not "817").
 * Whole numbers are written whole.
 */
export function scoreDigits(values: number[], most = 6): number {
  const known = values.filter(Number.isFinite)
  if (known.every(Number.isInteger)) return 0
  const least = Math.min(...known.map(Math.abs)), whole = least >= 1 ? Math.floor(Math.log10(least)) + 1 : 0
  return Math.min(most, Math.max(tellApart(known, most), Math.max(0, 4 - whole)))
}

/** The attempts of a score file, or undefined when it has no row that can be counted (no file, no goal). */
export function attemptsOf(data: SourceData, shown?: Extract<Panel, { type: "score" }>): Attempts | undefined {
  // as the panel that draws the score counts it, when there is one; otherwise as the file says
  const panel = shown ?? scorePanel(data)
  if (!panel) return undefined
  const count = scoreCount(panel, data)
  const list: Attempt[] = []
  let improved = 0
  count.reads.forEach((read, run) => {
    // the rows of one file are compared with each other: the best so far begins again with each file
    let best: number | undefined, mark: number | undefined
    const steps = bestSteps({ rows: read.rows, goal: panel.goal, noise: read.noise })
    const times = read.rows.map(a => a.row.time)
    const unit = times.every(v => typeof v === "number" && v >= 1e9 && v < 1e11) ? 1000 : times.every(v => typeof v === "number" && v >= 1e12 && v < 1e14) ? 1 : 0
    for (const a of read.rows) {
      const said = a.row[panel.note ?? "note"]
      const { name, detail } = splitNote(typeof said === "string" ? said : "")
      // a time is a number of seconds or milliseconds, or a date as text ("2026-12-06T18:34:04+00:00")
      const told = typeof a.row.time === "string" ? Date.parse(a.row.time) : NaN
      const at = unit && typeof a.row.time === "number" ? a.row.time * unit : Number.isFinite(told) ? told : undefined
      const top = !!count.best && count.best.run === run && count.best.n === a.n
      const path = typeof a.row.path === "string" && a.row.path.trim() ? a.row.path.trim() : undefined
      const base = { n: a.n, at, top, name: name || `row ${a.n}`, detail, ...(path ? { path } : {}) }
      if (a.out) { list.push({ ...base, kind: "out", score: Number.isFinite(a.score) ? a.score : undefined, why: outWords(a.out), ...(a.out.by === "reference" ? { reported: true } : {}) }); continue }
      if (!Number.isFinite(a.score)) { list.push({ ...base, kind: "failed", ...(a.none ? { none: true as const } : {}) }); continue }
      // a best by no more than the noise of the measure is listed as an attempt that gained nothing, and says so
      const within = steps.near.has(a.n)
      const kind: AttemptKind = steps.real.has(a.n) ? "best" : within ? "worse" : best !== undefined && !beats(best, a.score, panel.goal) ? "tie" : "worse"
      // how much better than the last best that was more than the noise: small steps before it are part of the gain
      const gain = kind === "best" && mark !== undefined ? Math.abs(mark - a.score) : undefined
      if (kind === "best") { if (mark !== undefined) improved++; mark = a.score }
      if (kind === "best" || within) best = a.score
      list.push({ ...base, kind, score: a.score, gain, ...(within ? { within: true as const } : {}), ...(a.outside ? { outside: true } : {}) })
    }
  })
  if (!list.length) return undefined
  return {
    title: panel.title ?? "Score", goal: panel.goal, list, best: count.best?.score, tried: count.tried, improved, failed: count.failed, unscored: count.unscored,
    cut: data.runs.some(r => r.table.cut), digits: scoreDigits(list.flatMap(a => (a.score === undefined ? [] : [a.score]))),
  }
}

/**
 * A list, newest first, with the repeats of one attempt as one row. A search that restarts many times may write a
 * row for each restart (142 rows of "Spatial ruin and rebuild", every one a tie, in a live run): they are one thing
 * that was tried, and listed singly they push everything else off the screen. Between one new best and the next,
 * the rows with the same name are one row, which shows the best of them and how many they are; two searches that
 * run side by side write their rows in turns, so the rows need not follow each other. A new best is never folded: it
 * is what the list is read for.
 */
export function foldRepeats(order: Attempt[], goal: "min" | "max"): Attempt[] {
  const out: Attempt[] = []
  // where the row of each name is, among the rows since the last new best
  let rows = new Map<string, number>()
  for (const a of order) {
    if (a.kind === "best" || a.top) { out.push(a); rows = new Map(); continue }
    const at = rows.get(a.name)
    if (at === undefined) { rows.set(a.name, out.length); out.push(a); continue }
    // the row stays the newest of them; of their scores it shows the best
    const last = out[at]!
    const better = a.score !== undefined && a.kind !== "out" && (last.score === undefined || last.kind === "out" || last.kind === "failed" || beats(a.score, last.score, goal))
    out[at] = { ...last, ...(better ? { score: a.score, kind: a.kind } : {}), times: (last.times ?? 1) + 1, since: a.n }
  }
  return foldScoreless(out)
}

/** From this many rows without a score on, the rows of one path between two new bests are one row of the list. */
const MANY_SCORELESS = 5
/**
 * A path that writes a row for every trial of a search, each under a name of its own and none with a number
 * ("base 813->756, turn=False"), is not folded by name: 404 of 451 rows were such rows in a live run (2026-12-08),
 * and the list was a screen of "no score" with the attempts that had one far below. Between one new best and the
 * next, five or more rows of one path that have no score are one row: it says whose they are and how many, and
 * keeps the newest of them as what it opens. Fewer than that stay as they are: a few attempts that failed are read
 * one by one.
 */
function foldScoreless(rows: Attempt[]): Attempt[] {
  const out: Attempt[] = []
  let part: Attempt[] = []
  const flush = () => {
    const by = new Map<string, Attempt[]>()
    for (const a of part) if (a.kind === "failed" && a.path) by.set(a.path, [...(by.get(a.path) ?? []), a])
    const gone = new Set<Attempt>(), heads = new Map<Attempt, Attempt>()
    for (const [path, list] of by) {
      const times = list.reduce((n, a) => n + (a.times ?? 1), 0)
      if (times < MANY_SCORELESS || list.length < 2) continue
      const newest = list[0]!
      heads.set(newest, { ...newest, name: `${path}: rows with no score`, detail: [newest.name, newest.detail].filter(Boolean).join(": "), times, since: Math.min(...list.map(a => a.since ?? a.n)) })
      for (const a of list.slice(1)) gone.add(a)
    }
    for (const a of part) if (!gone.has(a)) out.push(heads.get(a) ?? a)
    part = []
  }
  for (const a of rows) { if (a.kind === "best" || a.top) { flush(); out.push(a) } else part.push(a) }
  flush()
  return out
}

/** A score of the list, with the list's decimals. */
export const scoreText = (v: number, digits: number) => v.toFixed(digits)
/** How much better a new best was, with the list's decimals; a step too small for them is said to be smaller than they show. */
export function gainText(gain: number, digits: number, goal: "min" | "max"): string {
  const arrow = goal === "min" ? "▼" : "▲", shown = gain.toFixed(digits)
  return Number(shown) === 0 ? `${arrow}<${(10 ** -digits).toFixed(digits)}` : arrow + shown
}

/** A score for a sentence: the list's decimals, and thousands apart. */
const said = (v: number, digits: number) => v.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })
/**
 * How the experiment stands, for the one line that says it: the best score, then how far that is from where the work
 * began and how much was tried. Where it began is the first attempt that counts, not the file's "baseline", which an
 * agent may move to the best before each row. Of a long file the first attempts are no longer held, and the line
 * then says only what it knows. `goal` is the score the person asked for, in words, when they set one.
 */
export function standing(a: Attempts, goal?: string): { best: string; rest: string } {
  const n = (k: number, word: string) => `${k.toLocaleString("en-US")} ${word}`
  const counts = [n(a.tried, "tried"), a.failed ? n(a.failed, "failed") : "", a.unscored ? n(a.unscored, "with no score") : ""].filter(Boolean)
  if (a.best === undefined) return { best: "", rest: ["no score that counts yet", goal ?? "", ...counts].filter(Boolean).join(" · ") }
  const first = a.cut ? undefined : a.list.find(x => x.kind === "best" && x.gain === undefined)?.score
  const moved = first === undefined || first === a.best || first === 0 ? undefined : Math.abs(first - a.best) / Math.abs(first) * 100
  const from = moved === undefined ? "" : `${a.goal === "min" ? "down" : "up"} ${moved >= 10 ? moved.toFixed(1) : Number(moved.toPrecision(2))}% from ${said(first!, a.digits)}`
  // the best is the best result held, wherever it is from: where it came from outside, the line says so first
  const outside = a.list.find(x => x.top)?.outside ? "from outside" : ""
  return { best: said(a.best, a.digits), rest: [outside, goal ?? "", from, ...counts].filter(Boolean).join(" · ") }
}

/** One line for how the experiment stands: the best, and what was tried. */
export function attemptsLine(a: Attempts): string {
  const n = (k: number, one: string, many = one) => `${k.toLocaleString("en-US")} ${k === 1 ? one : many}`
  return [a.best === undefined ? "no score that counts yet" : `best ${scoreText(a.best, a.digits)}${a.list.find(x => x.top)?.outside ? " from outside" : ""}`, n(a.tried, "tried"), a.improved ? n(a.improved, "improved") : "", a.failed ? n(a.failed, "failed") : "", a.unscored ? n(a.unscored, "with no score") : ""].filter(Boolean).join(" · ")
}

/** The part of the conversation an attempt was made in: the turn that was running when its row was written. */
export interface AttemptTurn {
  /** The message that started the turn, and the turn's last answer when it has one. */
  startId: string; answerId?: string
  /** What the agent said at the end of the turn, in plain words: no board, no marks of the markup. */
  said: string
}
/** The words of a reply, without the blocks handed to Rogue Scientist and without the marks of the markup. */
export function plainWords(text: string): string {
  return text.replace(/```roguescientist[\s\S]*?(?:```|$)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1").replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`\n]+)`/g, "$1").replace(/^#+\s*/gm, "").replace(/\n{3,}/g, "\n\n").trim()
}
/** The words of an answer as it stands, made once for each answer (keptFor): an attempt is listed with what its turn said, and a run has a thousand of both. */
const wordsOf = keptFor((answer: Extract<Item, { kind: "assistant" }>) => plainWords(answer.text))
/**
 * The turn each attempt belongs to, by the row of the file. A row is written during a turn, so it belongs to the
 * last turn that had begun when it was written (a clock that differs by a second is allowed for). A row without a
 * time, or written before the conversation began, has none.
 *
 * A turn is read once, however many attempts were made in it, and the turn of an attempt is found by halving: with
 * every turn read anew for every attempt, 1,288 attempts in a conversation of 1,000 turns took 22 ms each time the
 * Board was drawn, which is at every part of a reply that arrives.
 */
export function attemptTurns(items: Item[], list: Attempt[]): Map<number, AttemptTurn> {
  const starts = items.flatMap((it, i) => (it.kind === "user" ? [i] : []))
  const out = new Map<number, AttemptTurn>()
  if (!starts.length) return out
  // the latest time among the turns up to each one: the turn of a row is the one before the first turn that began
  // after the row was written, and that first turn is where this passes the time of the row
  const latest: number[] = []
  for (let k = 0; k < starts.length; k++) latest.push(Math.max(latest[k - 1] ?? -Infinity, items[starts[k]!]!.ts))
  const turns = new Map<number, AttemptTurn>()
  const turnAt = (k: number): AttemptTurn => {
    let turn = turns.get(k)
    if (turn) return turn
    const from = starts[k]!, to = starts[k + 1] ?? items.length
    let answer: Extract<Item, { kind: "assistant" }> | undefined
    for (let i = to - 1; i >= from && !answer; i--) { const it = items[i]!; if (it.kind === "assistant" && wordsOf(it)) answer = it }
    turns.set(k, (turn = { startId: items[from]!.id, answerId: answer?.id, said: answer ? wordsOf(answer) : "" }))
    return turn
  }
  for (const a of list) {
    if (a.at === undefined) continue
    const limit = a.at + 1500
    let low = 0, high = starts.length
    while (low < high) { const mid = (low + high) >> 1; if (latest[mid]! <= limit) low = mid + 1; else high = mid }
    if (low > 0) out.set(a.n, turnAt(low - 1))
  }
  return out
}

/**
 * Whose attempt a row is, of the conversations that were at work in the directory when it appeared. One at work: that
 * one. Several: the research path the row names ("path"; a path's conversation is titled "↳ NAME · its task"), and for
 * a row that names none, the conversation that leads when it was among them. Otherwise nobody: with several paths at
 * work the first of the list was shown, and rows of a GPT path carried Claude's mark (a live run, 2026-12-08).
 */
export function writerOf(by: Array<{ title: string; agent: string; lead?: unknown }>, path?: string): string | undefined {
  if (by.length <= 1) return by[0]?.agent || undefined
  if (path) return by.find(w => w.lead && w.title.replace(/^↳\s*/, "").split(" · ")[0]!.trim() === path)?.agent || undefined
  const leads = by.filter(w => !w.lead)
  return leads.length === 1 ? leads[0]!.agent || undefined : undefined
}
