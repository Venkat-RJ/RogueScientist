/**
 * The pace of a goal and its plateau: how long a best may stand, the settings that bring in another mind or
 * hands (ROGUESCIENTIST_PLATEAU), and whether a gain is real against the noise of its measure.
 */
import { Away, type Slept } from "../core/awake"
import { readScoreFile } from "./judge"
import type { Target } from "./goal"
import type { Gone } from "./pace"
import { beats } from "./score"

/**
 * What a gain is measured against for a goal: the score the person named, or else the best result known of others,
 * or else what was gained since the goal began. The person asked, of a goal that read "Get below 22.03" because
 * 22.03 stood on a leaderboard (2026-12-09), why the goal was that number and not curiosity and the measures: that
 * someone already has a score does not make it the goal. So such a result is no goal and ends nothing: it is kept
 * as `known` and is only this, the measure of whether the score moves.
 */
export const paceOf = (k: { target?: Target; known?: number; first?: number }): { target?: number; first?: number; others?: boolean } => ({
  ...(k.target ? { target: k.target.value } : k.known !== undefined && Number.isFinite(k.known) ? { target: k.known, others: true } : {}),
  ...(k.first !== undefined ? { first: k.first } : {}),
})
/**
 * The same with what the pace of the best is read by (src/board/pace.ts): when the goal began, the time a research
 * path has (`round`), and the time nothing worked here. Given to bestScore, the reading comes back as `pace`.
 */
export const paceWith = (k: { target?: Target; known?: number; first?: number; since: number }, round: number, gone?: Gone, now?: number): PaceAsked => ({
  ...paceOf(k), since: k.since, round, ...(gone ? { gone } : {}), ...(now !== undefined ? { now } : {}),
})
/**
 * The time the pace is read by where the caller has no research paths at hand (a command, the order of the work):
 * what passes between two rounds of minds, which is the hour of a research path (againMs in second.ts over
 * PATH_MINUTES in core/handoff.ts, from the same two settings).
 */
export const paceRound = (): number => (Number(process.env.ROGUESCIENTIST_AGAIN_MINUTES) || Math.max(60, Number(process.env.ROGUESCIENTIST_PATH_MINUTES) || 60)) * 60_000
/**
 * The time nothing worked here, as the home keeps it (Away in src/core/awake.ts): for a command and for the order of
 * the work, which read it from the store and do not watch the clock themselves.
 */
export const goneOf = (store: { get<T>(key: string, fallback: T): T }): Gone => {
  try { const away = new Away(store.get<Slept[]>("away", [])); return (from, to) => away.between(from, to) } catch { return () => 0 }
}
export interface PaceAsked { target?: number; first?: number; /** `target` is the best result known of others, and no score the person named. */ others?: boolean; since?: number; round?: number; gone?: Gone; now?: number } 
/** A best that was reached in the first minutes of a goal is not said to have stood before this long has passed. */
export const STOOD_LEAST = Number(process.env.ROGUESCIENTIST_STOOD_LEAST_MS) || 10 * 60_000
/**
 * A score that stands still is a plateau, and what Rogue Scientist does about one comes in steps, because more of the same from
 * the same agent rarely leaves one. After KEEP_OPINION turns in a row without a better score another model is asked
 * for ideas and the agent goes on with them; after KEEP_HANDS the other model has a turn at the work itself; and
 * after KEEP_STALL the agent is no longer asked to go on. Rogue Scientist decides this, not the agent: it reads the score
 * file, and an agent seldom says by itself that it is stuck.
 *
 * That holds where the agent cannot bring anyone in itself. Where it can (helpers are on), it leads the research as
 * its orchestrator (src/collab/helpers.ts): how long the score has stood still is there for it to read (roguescientist goal), and whether to
 * ask another model for ideas, to give approaches to sub agents, or to go on alone is its choice then. Rogue Scientist
 * bringing a model in by a count of turns took that choice away, and held the agent waiting while it did (a live
 * run, 2026-12-07: a fifteen minute turn for another model, of the twenty-four the goal had left). Only the check of
 * "cannot be reached", and the end after KEEP_STALL turns, stay Rogue Scientist's.
 */
const steps = (process.env.ROGUESCIENTIST_PLATEAU ?? "").split(",").map(Number)
const step = (i: number, usual: number) => (Number.isInteger(steps[i]) && steps[i]! >= 1 ? steps[i]! : usual)
/** ROGUESCIENTIST_PLATEAU="1,2,3" sets the three, for trying the steps out without waiting for a long plateau. */
export const KEEP_OPINION = step(0, 2)
export const KEEP_HANDS = step(1, 4)
/** Turns in a row without a better score after which the agent is no longer asked to go on. */
export const KEEP_STALL = step(2, 6)
/**
 * Attempts in a row without a better score after which another model is asked for ideas while the turn still runs
 * (ROGUESCIENTIST_PLATEAU_TRIES). Turns alone miss it: under a goal an agent may work for half an hour in one turn and fail
 * five times in it, and counted in turns that is no plateau at all.
 */
export const KEEP_TRIES = Number(process.env.ROGUESCIENTIST_PLATEAU_TRIES) || 4
/**
 * The share of the way still to go that a gain has to cover to count as progress (ROGUESCIENTIST_PLATEAU_PACE). An agent at
 * 23.94 with a goal of 22.04 found a gain of 0.004, then one of 0.000002, turn after turn: each a "new best", so
 * nothing ever counted as standing still, and at that pace the goal was hundreds of turns away. Without a named
 * score the way is measured by what was gained so far.
 */
export const KEEP_PACE = Number(process.env.ROGUESCIENTIST_PLATEAU_PACE) || 0.01
/**
 * Where the score of a file began, for the measure it has now: the first attempt that counts. What a gain is held
 * against where the goal was taken up before anything was measured, which is the order every run with sub agents
 * goes in (brief, then baseline): the goal then had no score to start from, the way was nothing, and every gain
 * counted as one worth the name, 0.0000001 among them (the ShareChat run, 2026-12-10).
 */
export const scoreStart = (read: { rows: Array<{ score: number; out?: unknown }> } | undefined): number | undefined => read?.rows.find(r => !r.out && Number.isFinite(r.score))?.score
export const scoreStartOf = (cwd: string) => scoreStart(readScoreFile(cwd))
/**
 * Whether going from `from` to `to` is progress worth the name: beyond the `noise` of the measure where the score
 * file says one, and a hundredth of the way to a goal at `target`, or else of what was gained since `first`. A gain
 * has to pass every one of these that there is.
 */
export function realGain(from: number, to: number, goal: "min" | "max", target?: number, first?: number, noise?: number): boolean {
  if (!beats(to, from, goal)) return false
  const gain = goal === "min" ? from - to : to - from
  // inside what two measurements of the same thing differ by, a better number is not a better result
  if (noise !== undefined && Number.isFinite(noise) && gain <= noise) return false
  // a score that is passed already measures nothing more: then by what was gained so far
  const ahead = target !== undefined && Number.isFinite(target) && beats(target, from, goal)
  const way = ahead ? Math.abs(from - target!) : first !== undefined ? Math.abs(first - from) : 0
  return way <= 0 || gain >= KEEP_PACE * way
}
/** How a score that stands still is spoken of: it did not get better, or it got better by next to nothing. */
export const stillWords = (k: { crawl?: boolean; noisy?: boolean } | undefined) => (k?.crawl ? `has hardly moved (each gain was ${k.noisy ? "inside the noise" : "under a hundredth of the way still to go"})` : "has not got better")
export type SecondLevel = "opinion" | "hands"
/** Turns in a row, asked for by Rogue Scientist, in which no attempt was logged, after which it ends: the work is not moving. */
export const KEEP_IDLE = 8
/**
 * No time and no number of turns ends the work unless the person named one. The person wanted no arbitrary limits,
 * no time limit by default and work that runs long (2026-12-07). Until then a goal with no time said was given an
 * hour and 500 turns, and no more than a day could be asked for.
 */
export const KEEP_LIMITS = { minutes: Infinity, turns: Infinity }
/** The end of work that was given no time: the last moment a clock can hold, so that "is it over" stays one comparison. */
export const NO_END = 8_640_000_000_000_000
export const endless = (until: number | undefined) => until === undefined || until >= NO_END
/** When a usage limit's reset time is not known, it is tried again after this long. */
export const KEEP_LIMIT_WAIT = 15 * 60_000
