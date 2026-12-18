/**
 * The order research toward a score goes in, and what holds it. The agent that leads sets the goal in its brief,
 * puts the brief on the Board, measures a baseline and the noise of that measure, and only then gives
 * approaches to sub agents. It is told this
 * once, at its start (LAB_HINT in src/core/blocks.ts, ORCHESTRATE in src/collab/prompts.ts).
 *
 * Rogue Scientist does not lead the work and says nothing about how to do it: it is the tool and the lead is the AI (the
 * person's rule, 2026-12-07). But the person also asked that the steps cannot be passed over. So they are held the way a
 * tool holds a precondition: a request for research paths that comes before them is not started, and what comes
 * back names what is missing, as an error does. Each check reads a record (the brief, the score file) and none
 * reads the person's sentence or guesses what the work is.
 *
 * Which machine runs what is no step of this order. For an hour it was one: a plan in the brief with an entry for
 * every machine, asked for before the first path. The agent then wrote "Colab runs the crop search, Kaggle the
 * contact search" before any experiment existed. The person found it bad that the lead decides which experiment
 * runs on which compute before the work has even started, and wanted the lead only to make sure what compute is
 * available (2026-12-07). So the step was a look and no more. Since 2026-12-18 it is no step at all: a compute
 * manager, an agent of its own, gives machines to the work a path has ready (src/collab/manager.ts), and the one that leads is
 * asked nothing about compute before its paths start.
 */
import type { Brief } from "../core/blocks"

export interface OrderFacts {
  /** The latest brief the agent handed over, when there is one. */
  brief?: Brief
  /** A goal is open for the conversation: the person's or the agent's own. */
  goal: boolean
  /** Rows in the score file of the directory. */
  rows: number
  /**
   * Of those, the rows that count and hold a number: an attempt that was measured. Where it is not given, `rows`
   * stands for it. A baseline was any row: a note that said "baseline crashed", with "noise": 0 beside it, passed
   * for a baseline with its noise, and paths could start with no score to hold a result against (an outside
   * review, 2026-12-15).
   */
  scored?: number
  /**
   * The noise of the measure the score file has now, where a row says it ("noise": the difference below which two
   * scores cannot be told apart, 0 only where no sample is in the score). The second wording asked how far one
   * score differs on another sample, and the lead wrote the standard error of each ROC-AUC, 0.0013, while its own
   * paired interval for a gain of 0.00182 between two models on the same rows was 0.00143 to 0.00221, a noise of
   * about 0.0002: read against the first number, a gain of four times the second would have been no gain (a live
   * run, 2026-12-11). The first wording said "0 where
   * the measure is exact (the same input always gives the same number)", and the first real lead to read it wrote
   * "noise": 0 beside an ROC-AUC on a holdout of 421,164 rows, with the note "deterministic repeated fit and
   * checker" (a live run, 2026-12-11, three minutes in): a program that repeats itself is not a measure without noise. Paths wait for it: a path that searches for a better number
   * finds one in the noise, and in a live run 22 gains were announced in an evening, one of 0.0000001, and a path's
   * best came from features replaced by random numbers (2026-12-10). The person asked, of that run, why very small
   * changes were being shown again, and said yes to building all of the plan with this in it.
   */
  noise?: number
}

/** What is said where the noise of the measure is not written yet. It says what the number is, and not how to get it. */
export const NOISE_MISSING = 'the noise of the measure ("noise" in a row of the score file: the difference below which two scores of it cannot be told apart, between two seeds of one method and, where the score is of a sample of rows, between two methods scored on those same rows; 0 only where no sample is in the score; no row of the measure the file has now says it)'
/**
 * What is missing before research paths may start, each in a few words, in the order of the work. Empty when
 * nothing is. A baseline is asked for only where the work has a number (the brief says what is measured, or the
 * goal names a score): reading papers has none.
 */
export function missingBeforePaths(f: OrderFacts): string[] {
  const missing: string[] = []
  if (!f.brief) return ["a brief on the Board (with the goal in it)"]
  if (!f.goal && !f.brief.goal) missing.push('the goal ("goal" in the brief)')
  const scored = !!f.brief.measure || f.brief.goal?.target !== undefined
  if (scored && f.rows < 1) missing.push("a baseline (no attempt is in the score file yet)")
  else if (scored && (f.scored ?? f.rows) < 1) missing.push("a baseline (no attempt in the score file has a score that counts yet)")
  // asked of every run that writes a score, whether or not its brief names a measure: the rows are the measure
  if ((scored || f.rows > 0) && f.noise === undefined) missing.push(NOISE_MISSING)
  return missing
}
