/**
 * A goal as Rogue Scientist keeps it: read from what the person wrote after /goal or from the agent's brief, what
 * ends it, and the best score of the experiment so far. Kept by the Keeper (keep.ts).
 */
import { precise } from "../core/format"
import { readScoreFile, scoreLines } from "./judge"
import { paceNow, type Pace } from "./pace"
import { KEEP_LIMITS, realGain, scoreStart, type PaceAsked } from "./plateau"
import { beats, bestSteps, noiseOf } from "./score"
import { seenTimes } from "./provenance"
import { keptLast } from "../core/kept"
import type { Item } from "../core/types"

/**
 * A score to reach: at or beyond `value` (beyond only, when `strict`). `way` is which side counts, when the person's
 * words said; otherwise the score file's own direction does. `percent`: the person wrote it as a percent ("above
 * 90%"), which is 0.90 of a score that is kept as a part of one (reached).
 */
export interface Target { value: number; way?: "min" | "max"; strict?: boolean; percent?: boolean }
export interface Goal { objective: string; target?: Target; /** The best result known of others: it ends nothing. */ known?: number; /** For how long, when a time was named: otherwise it is open until it is reached or ended. */ minutes?: number; /** Until what time of day, when the person named one ("15:09"), and whether of the next day. */ until?: string; tomorrow?: boolean; turns: number; /** The person said for how long. */ timed: boolean }
/**
 * When a clock time the person named comes: the first such time after `from`, when they wrote it, or the one of
 * the next day where they said "tomorrow". "until 9am" written at 22:00 is 09:00 of the next day.
 */
export function untilOf(clock: string, from: number, tomorrow = false): number | undefined {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(clock.trim())
  if (!m) return undefined
  const d = new Date(from)
  d.setHours(Number(m[1]), Number(m[2]), 0, 0)
  if (tomorrow) { const next = new Date(from); next.setDate(next.getDate() + 1); next.setHours(Number(m[1]), Number(m[2]), 0, 0); return next.getTime() }
  if (d.getTime() <= from) d.setDate(d.getDate() + 1)
  return d.getTime()
}
/**
 * When the time of a goal the agent set in its brief is up. A time the person named counts from when they wrote it,
 * their last message, and not from the brief. Counted from the brief, "you have until 15:09 (one hour from now)"
 * was kept until 15:12, and a brief written again after that goal had ended kept the agent at work until 15:38 (a
 * race on Kaggle Titanic, 2026-12-15). A message that waited for a turn to end counts from when it was written
 * (`wrote`), and not from when it was sent on. Nothing where the goal names no time.
 */
export function deadlineOf(goal: Pick<Goal, "minutes" | "until" | "tomorrow">, items: readonly Item[], now: number): number | undefined {
  const last = items.findLast(i => i.kind === "user" && i.source === "user")
  const wrote = last?.kind === "user" ? last.wrote ?? last.ts : now
  return goal.until ? untilOf(goal.until, wrote, goal.tomorrow) : goal.minutes ? wrote + goal.minutes * 60_000 : undefined
}
/** "5pm", "17:00", "9am", "9:30 am" as "HH:MM" on a 24-hour clock; nothing for what is no clock time. */
export function clockOf(hour: string, minute: string | undefined, half: string | undefined): string | undefined {
  let h = Number(hour); const mm = minute === undefined ? 0 : Number(minute)
  if (!Number.isInteger(h) || !Number.isInteger(mm) || mm > 59) return undefined
  if (half) { if (h < 1 || h > 12) return undefined; h = h % 12 + (/p/i.test(half) ? 12 : 0) }
  else if (minute === undefined || h > 23) return undefined
  return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`
}
/**
 * A goal as a person writes it after /goal: what should be reached, in their words, and optionally for how long
 * ("get the tour below 805 in 30m", "reach 0.92 AUC within 2h 20 turns", "lower the loss until 17:30"). A number after "below", "under", "at most",
 * "above", "over", "at least" or "reach" is the score that ends the work when the score file shows it; a goal with
 * no such number ends with the time or the turns the person named, and with neither when the person ends it.
 *
 * Three readings were wrong (an outside review, 2026-12-15). "Maximize AUC using under 8 GB" ended at a score
 * below 8, which the first row had: a number with a unit of size, time or machines, after a word that says what
 * the work may use ("using", "with", "in"), is a limit on the work and no score. "No less than 0.85" was read as
 * "less than 0.85": of two phrases that match, the one that begins first is the person's. "Above 90%" was 90 for
 * an accuracy kept as 0.9: a percent is kept as one.
 */
export function parseGoal(text: string): Goal | undefined {
  let objective = text.replace(/\s+/g, " ").trim()
  if (!objective) return undefined
  let limits: { minutes: number; turns: number } | undefined
  const time = /[,;]?\s+(?:in|for|within)\s+((?:\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m)\b[\s,]*(?:and\s+)?)+(?:\d+\s*turns?)?)\s*\.?$/i.exec(objective)
  if (time) { limits = parseKeep(time[1]!); if (limits) objective = objective.slice(0, time.index).trim() }
  // a time of day: "until 15:09", "by 5pm", "until 9am tomorrow" (a bare "by 5" is no clock time: it may be a score)
  let until: string | undefined, tomorrow = false
  const at = limits ? null : /[,;]?\s+(?:until|till|by)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?(\s+tomorrow)?\s*\.?$/i.exec(objective)
  if (at) { until = clockOf(at[1]!, at[2], at[3]); if (until) { tomorrow = !!at[4]; objective = objective.slice(0, at.index).trim() } }
  if (!objective) return undefined
  const number = "(-?\\d[\\d,]*(?:\\.\\d+)?|-?\\.\\d+)"
  // the first place a phrase stands with a number that is not a limit on what the work may use
  const first = (pattern: string) => {
    for (const m of objective.matchAll(new RegExp(pattern, "gi"))) if (!(USE_UNIT.test(objective.slice(m.index + m[0].length)) && USE_WORD.test(objective.slice(0, m.index)))) return m
    return null
  }
  const low = first(`(below|under|beneath|less than|lower than|smaller than|at most|no more than|<=|<)\\s*${number}`)
  const high = first(`(above|over|beyond|more than|higher than|greater than|at least|no less than|>=|>)\\s*${number}`)
  const plain = new RegExp(`(?:reach(?:es|ing)?|hit(?:s|ting)?|get(?:s|ting)? to|down to|up to)\\s*${number}`, "i").exec(objective)
  const value = (m: RegExpExecArray, at: number) => Number(m[at]!.replace(/,/g, ""))
  // "22.035 or lower", "0.92 or better": the number first, then the side that counts
  const after = new RegExp(`${number}\\s*or\\s+(lower|less|below|under|smaller|fewer|higher|more|above|over|greater|better)\\b`, "i").exec(objective)
  const side = after ? (/lower|less|below|under|smaller|fewer/i.test(after[2]!) ? "min" : /better/i.test(after[2]!) ? undefined : "max") : undefined
  // "no less than 0.85" holds "less than 0.85", and "no more than 5" holds "more than 5": the phrase that begins first is the one written
  const sided = low && high ? (high.index < low.index ? high : low) : low ?? high
  const percent = (m: RegExpExecArray) => (/^\s*(?:%|percent\b)/i.test(objective.slice(m.index + m[0].length)) ? { percent: true } : {})
  const target: Target | undefined = after ? { value: value(after, 1), ...(side ? { way: side } : {}) }
    : sided && sided === low ? { value: value(low, 2), way: "min", strict: !/at most|no more|<=/i.test(low[1]!), ...percent(low) }
    : sided ? { value: value(sided, 2), way: "max", strict: !/at least|no less|>=/i.test(sided[1]!), ...percent(sided) }
    : plain ? { value: value(plain, 1), ...percent(plain) } : undefined
  return { objective, ...(target && Number.isFinite(target.value) ? { target } : {}), ...(limits ? { minutes: limits.minutes } : {}), ...(until ? { until, ...(tomorrow ? { tomorrow } : {}) } : {}), turns: limits?.turns ?? KEEP_LIMITS.turns, timed: !!limits || !!until }
}
/** A unit of what the work may use, after a number: size, time, machines. */
const USE_UNIT = /^\s*(?:gb|gib|mb|mib|kb|tb|bytes?|ms|msec|s|secs?|seconds?|mins?|minutes?|h|hrs?|hours?|days?|cores?|cpus?|gpus?|threads?|workers?|machines?|nodes?)\b/i
/** A word that says what follows is what the work may use, at the end of what stands before the phrase. */
const USE_WORD = /\b(?:using|use|uses|with|within|in|on|inside|taking|spending)\s+(?:only\s+)?$/i
/**
 * Whether a best score reaches a target. Which side counts is the target's own word, or else the direction of the
 * score file. A target written as a percent is held as a part of one against a score that is one (between -1 and
 * 1): "above 90%" is reached by an accuracy of 0.91, and by 91 where the file keeps percents.
 */
export function reached(t: Target, best: number, goal: "min" | "max"): boolean {
  const way = t.way ?? goal, value = t.percent && Math.abs(best) <= 1 ? t.value / 100 : t.value
  return way === "min" ? (t.strict ? best < value : best <= value) : (t.strict ? best > value : best >= value)
}
/** A target in a few words: "below 805", "at least 0.92", "above 90%", "805". */
export function targetText(t: Target, goal?: "min" | "max"): string {
  const way = t.way ?? goal
  return `${way === "min" ? (t.strict ? "below " : "at most ") : way === "max" ? (t.strict ? "above " : "at least ") : ""}${precise(t.value)}${t.percent ? "%" : ""}`
}
/** The words that clear a goal, as in the tools people know: /goal clear, stop, off, reset, none, cancel. */
export const GOAL_CLEAR = /^(clear|stop|off|reset|none|cancel)$/i
/**
 * What a person typed for how long: "2h", "45m", "1h 30m", "90" (minutes), and optionally a number of turns
 * ("2h 20 turns"). Undefined when it cannot be read that way.
 */
export function parseKeep(text: string): { minutes: number; turns: number } | undefined {
  const t = text.trim().toLowerCase()
  if (!t) return undefined
  let minutes = 0, turns: number | undefined, rest = t
  rest = rest.replace(/(\d+)\s*turns?\b/, (_m, n) => { turns = Number(n); return " " })
  rest = rest.replace(/(\d+(?:\.\d+)?)\s*(hours?|hrs?|h)\b/, (_m, n) => { minutes += Number(n) * 60; return " " })
  rest = rest.replace(/(\d+(?:\.\d+)?)\s*(minutes?|mins?|m)\b/, (_m, n) => { minutes += Number(n); return " " })
  rest = rest.replace(/^\s*(\d+)\s*$/, (_m, n) => { minutes += Number(n); return " " })
  if (rest.replace(/[\s,]|and|for/g, "")) return undefined
  minutes = Math.round(minutes)
  if (!(minutes >= 1) || minutes > KEEP_LIMITS.minutes || (turns !== undefined && (!(turns >= 1) || turns > KEEP_LIMITS.turns))) return undefined
  return { minutes, turns: turns ?? KEEP_LIMITS.turns }
}
/**
 * The best score in a directory's score file, which way is better, and the note of the attempt that set it, read as
 * every part of Rogue Scientist reads it (readScoreFile): a row taken back or disproved by the judge is never the best, and
 * an attempt whose score is NaN was tried and failed. Undefined when there is no file that says.
 */
export function bestScore(cwd: string, pace?: PaceAsked): {
  best: number; goal: "min" | "max"; tried: number; note?: string
  /**
   * The best is a result from outside that is held here, and `own` is then the best that was made here, where there
   * is one. A score the person named to stop at is reached by a result made here (madeHere): the work is not ended
   * by a file that was brought in.
   */
  outside?: true; own?: number
  /** What the number is called now, where the file says: a best under another name is the best of another measure. */
  name?: string
  /** The noise the best is read against, where the file says: its own row's, or the measure's (noiseOf). */
  noise?: number
  /** The attempts written after the best one, and when the best was written, where its row says. */
  since?: number; at?: number
  /**
   * Where the best is not itself a gain worth the name (realGain, for a goal at `pace.target` or against what was
   * gained since `pace.first`): the score of the last attempt that was one, when it was written and the attempts
   * since. Smaller gains add up against that attempt until together they are one.
   */
  moved?: { /** No best since was beyond the noise its row is read against: the noise the best now is read against. */ within?: number; was: number; at?: number; since: number; /** Measured against the way still to go to a score that is ahead, and not against what was gained. */ toGo: boolean; /** That score, where it is the best result known of others. */ others?: number }
  /** Read with a measure: the last attempt that was a gain worth the name, the score it left behind, and the path that wrote it. */
  gained?: { n: number; score: number; from?: number; at?: number; path?: string; /** Its row is a result from outside, held here. */ outside?: true }
  /** Read with the time of a research path and a score that is ahead (paceWith): the pace of the best and its slow stretch (src/board/pace.ts). */
  pace?: Pace
} | undefined {
  const read = readScoreFile(cwd)
  if (!read?.goal || !read.best) return undefined
  const note = read.best.row.note, n = read.best.n
  // a time is a number of seconds or of milliseconds, or a date as text
  const when = (time: unknown) => (typeof time === "string" ? Date.parse(time) : typeof time === "number" ? (time < 1e11 ? time * 1000 : time) : NaN)
  // When a row was written is when Rogue Scientist first saw it, where its own record has the row (seenTimes), and
  // what the row says only where it has not: the time in a row is what an agent wrote. In a live run (2026-12-16) a
  // path wrote the time of its last gain 28 minutes ahead of the clock. The pace read the record already, and the
  // best that stands did not: nothing was said of it until the clock had passed that time, and then it had to stand
  // for the 42 minutes the gain seemed to have taken, where it had taken 14.
  const seen = seenTimes(cwd)
  const written = (r: { n: number; row: Record<string, unknown> } | undefined) => (r ? seen.get(r.n) ?? when(r.row.time) : NaN)
  const told = written(read.best)
  const slow = pace?.round && pace.since !== undefined && pace.target !== undefined
    ? paceNow(read, { since: pace.since, now: pace.now ?? Date.now(), round: pace.round, target: pace.target, ...(pace.others ? { others: true } : {}), ...(pace.gone ? { gone: pace.gone } : {}), seen })
    : undefined
  let last: (typeof read.rows)[number] | undefined
  let before: number | undefined
  const start = pace?.first ?? scoreStart(read)
  if (pace) for (const r of read.rows) {
    if (r.out || !Number.isFinite(r.score)) continue
    if (!last || realGain(last.score, r.score, read.goal, pace.target, start, noiseOf(r, read))) { before = last?.score; last = r }
  }
  const gained = last && last.n !== n && beats(read.best.score, last.score, read.goal) ? last : undefined, gainedAt = written(gained)
  // the best is read against the noise its own row says, as every row is (noiseOf)
  const noise = noiseOf(read.best, read)
  // Inside the noise: no best since the last gain was beyond the noise its row is read against (bestSteps). The
  // distance from that gain to the best now does not say it: a best beyond its own small noise was followed by
  // rows of a path that said none, and "all the gains lie inside the noise of the measure, 0.0014" was said of both
  // (a live run of ShareChat, 2026-12-11).
  const beyondSince = !!gained && [...bestSteps(read).real].some(k => k > gained.n)
  const ahead = (from: number) => pace?.target !== undefined && Number.isFinite(pace.target) && beats(pace.target, from, read.goal!)
  return {
    best: read.best.score, ...(read.best.outside ? { outside: true as const, ...(read.own ? { own: read.own.score } : {}) } : {}), goal: read.goal, ...(read.name ? { name: read.name } : {}), ...(noise !== undefined ? { noise } : {}), tried: read.tried, ...(typeof note === "string" && note ? { note } : {}), since: read.rows.filter(r => r.n > n).length, ...(Number.isFinite(told) ? { at: told } : {}),
    ...(last ? { gained: { n: last.n, score: last.score, ...(before !== undefined ? { from: before } : {}), ...(Number.isFinite(written(last)) ? { at: written(last) } : {}), ...(typeof last.row.path === "string" && last.row.path.trim() ? { path: last.row.path.trim() } : {}), ...(last.outside ? { outside: true as const } : {}) } } : {}),
    ...(slow ? { pace: slow } : {}),
    ...(gained ? { moved: { ...(noise !== undefined && !beyondSince ? { within: noise } : {}), toGo: ahead(gained.score), ...(pace?.others && ahead(gained.score) ? { others: pace.target } : {}), was: gained.score, ...(Number.isFinite(gainedAt) ? { at: gainedAt } : {}), since: read.rows.filter(r => r.n > gained.n).length } } : {}),
  }
}
/** The best score that was made here: the best itself, unless that one is a result from outside that is held here. */
export const madeHere = (score: { best: number; outside?: true; own?: number }): number | undefined => (score.outside ? score.own : score.best)
/** Rows in a directory's score file, every line written, a line that cannot be read too (a NaN is an attempt). */
export function scoreRows(cwd: string): number | undefined {
  return scoreRowCount(cwd) ?? undefined
}
/** Null means no score file exists. Undefined means its row count could not be observed. */
export function scoreRowCount(cwd: string): number | null | undefined {
  return scoreLines(cwd)
}

/** A goal as an agent wrote it in its brief (src/core/blocks.ts), as the goal Rogue Scientist keeps. Nothing when it names no objective. */
export function goalOfBrief(g: { objective: string; minutes?: number; until?: string; target?: number; known?: number; better?: "lower" | "higher" } | undefined): Goal | undefined {
  const objective = g?.objective.replace(/\s+/g, " ").trim()
  if (!g || !objective) return undefined
  const minutes = g.minutes !== undefined && Number.isFinite(g.minutes) ? Math.max(1, Math.round(g.minutes)) : undefined
  const target: Target | undefined = g.target !== undefined && Number.isFinite(g.target) ? { value: g.target, ...(g.better ? { way: g.better === "lower" ? "min" as const : "max" as const } : {}) } : undefined
  return { objective, ...(target ? { target } : {}), ...(g.known !== undefined && Number.isFinite(g.known) ? { known: g.known } : {}), ...(minutes ? { minutes } : {}), ...(g.until ? { until: g.until } : {}), turns: KEEP_LIMITS.turns, timed: minutes !== undefined || !!g.until }
}
/** How Rogue Scientist begins what it says in a conversation when it stops keeping its agent at a goal (Keeper.stop). */
export const ENDED = "Rogue Scientist no longer keeps this agent working: "
const ENDED_WHY = /^([\s\S]+?)\. It was asked to go on /
/**
 * How the goal of a conversation ended, where none is kept now: why, in Rogue Scientist's own words of then with
 * what stood in brackets left out, and when. The Board of a run at rest said "Goal pending", its word for a row
 * with no value yet, under a brief that held the goal and beside a conversation that said why the work had
 * stopped (a night on a benchmark task, 2026-12-15): the row was drawn from a goal that is kept and from nothing
 * else. The latest end is kept up to the entry that changed last (keptLast). For reading only.
 */
export const goalOver: (items: readonly Item[]) => { why: string; ts: number } | undefined = keptLast((i: Item) => {
  if (i.kind !== "notice" || i.level !== "info" || !i.text.startsWith(ENDED)) return undefined
  const why = ENDED_WHY.exec(i.text.slice(ENDED.length))?.[1]
  return why ? { why: why.replace(/\s*\([^)]*\)/g, ""), ts: i.ts } : undefined
})
/** A message that is the /goal command, and what follows the word. */
export const goalArg = (text: string): string | undefined => /^\/goal(?:\s+([\s\S]*))?$/i.exec(text.trim())?.[1] ?? (/^\/goal$/i.test(text.trim()) ? "" : undefined)
