/**
 * Keeping an agent at work while nobody is there. An experiment takes many turns: try something, measure it, look,
 * try the next thing. An agent ends its turn after one or a few and waits for a person to say "go on". Kept working,
 * its next turn is begun by Rogue Scientist each time one ends, with one line (keepText), inside what was allowed: so much
 * time and so many turns. The goal is the person's (/goal) or the agent's own, set in its brief (goalOfBrief). It also ends by itself when the score of the experiment (the score file, src/ui/kit/board.ts) has not got
 * better for a number of turns in a row, because then more of the same is unlikely to help and costs the same.
 *
 * What ends it: the time, the turns, the score standing still, no attempt logged for many turns, a turn the person
 * stopped, two turns in a row that Rogue Scientist stopped at a limit, and a turn that failed twice running (one failure is
 * waited out: a network fault passes). A usage limit is waited out until it resets, however long that is, within
 * the time given. A turn that is running when the time is up is left to finish; no new one is started. Each end is
 * written to the Inbox, because whoever kept it working is away.
 *
 * Only the turns it asked for count towards "standing still": what Rogue Scientist said about the board, what the judge
 * found, and what the person typed start turns too. And a turn that logged no attempt (the agent looked at training
 * that runs in the background) is not a turn without improvement: it is counted apart.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { saysClosed, type Lab, type LiveSession, type TurnEnd } from "../core/lab"
import type { Store } from "../store/db"
import type { AttentionKind, Item } from "../core/types"
import { keptLast } from "../core/kept"
import { OWN_START, stretchSince } from "../ui/kit/derive"
import { SCORE_FILE, beats, bestSteps, latestBrief, noiseOf, precise, preciseAll } from "../ui/kit/board"
import { ComputeService } from "../compute/service"
import { readScoreFile, scoreLines } from "./judge"
import { Away, type Slept } from "../core/awake"
import { paceNow, paceWords, type Gone, type Pace } from "./pace"
import { seenTimes } from "./provenance"
import { span } from "../ui/kit/layout"

export const KEEP_OPENING = "Rogue Scientist keeps you working"
/**
 * What an agent is told when a later Rogue Scientist takes its goal up again: whether its turn was cut, which of the
 * agents it had asked for ended with the closing, and where the work stood. With no word of its own turn (`own`)
 * it is said as cut, which is what a goal that is kept nearly always is.
 */
export function restartNote(c?: GoalCheckpoint): string {
  const cut = c?.cut ?? [], started = c?.started ?? []
  return [
    c?.own === false
      ? "Rogue Scientist was closed and opened again. Your last turn had ended before it closed."
      : "Rogue Scientist was closed and opened again while you were working, and your last turn ended with it: a command that was running then may not have finished, so look at what is there before you go on.",
    cut.length ? `${cut.length === 1 ? "One of the agents you had asked for was working when it closed and ended with it. It is not at work now" : `${cut.length} of the agents you had asked for were working when it closed and ended with it. None of them is at work now`}: ${cut.join(", ")}.` : "",
    // what Rogue Scientist started of itself is said as that: a survey cut by the closing was told to the one that
    // leads as "one of the agents you had asked for ... prior-work" (a live run, 2026-12-15)
    started.length ? `Rogue Scientist had started ${started.length === 1 ? started[0] : `${started.slice(0, -1).join(", ")} and ${started.at(-1)}`} itself: ${started.length === 1 ? "it was" : "they were"} at work when it closed and ended with it.` : "",
    c?.jobs.length ? `Jobs of this work that had not ended when Rogue Scientist closed, and how each stands now: ${c.jobs.join(", ")}. Look at each (roguescientist compute status ID) before you start one like it again.` : "",
    c?.plan.length ? `What your brief said was running or next: ${c.plan.join(" · ")}.` : "",
  ].filter(Boolean).join(" ")
}
/**
 * A best score that has stood, in one sentence for the one that leads, at the moments it is news.
 *
 * Where an agent leads sub agents, what to do about a score that stands still is its choice, and Rogue Scientist said nothing
 * of it: in a live run (2026-12-09) the best had not moved for seven hours and 13,700 attempts while the one that
 * led was told, report by report, what each path had not found. The person said, of that run, that a run stuck in
 * such a loop will happen every time and has to be handled. So the fact is said, and what follows from it stays
 * with the one that leads.
 *
 * It is first said when the best has stood for as long as the goal had been open when it was written: the run's own
 * measure of how long a gain takes, and no number of Rogue Scientist's. Both are time worked: what the computer slept
 * and what Rogue Scientist was closed is left out of them (`gone`). After that it is said each time the best has stood
 * twice as long as when it was last said, as for compute that stands unused (src/collab/left.ts). `said` is kept by
 * the caller for one conversation.
 *
 * Only a gain worth the name begins the count anew (`moved` of bestScore, by realGain). Three minutes after this was
 * first loaded into that run a path wrote a best that was better by 0.00000002, with 0.047 still to go: read as a new
 * best it would have kept the one that leads unaware for another seven hours, and so would every such gain after it.
 */
export function stoodSaid(score: ReturnType<typeof bestScore>, goalSince: number, said: StoodTold, now = Date.now(), gone: Gone = worked): string | undefined {
  if (!score) return undefined
  const m = score.moved, at = m ? m.at : score.at, since = m ? m.since : score.since, mark = m ? m.was : score.best
  // The pace says it first (src/board/pace.ts). A slow stretch that says something is due at once: how long it has
  // to be is its own measure, and no longer the time the best took to reach, which in a run of a day is a day.
  const p = score.pace
  if (p?.stands) {
    if (!slowHeld(said, p.round, now, gone)) {
      // a standstill that was said by the measure of before goes on as this one, and is not said as a new one
      const goesOn = said.slow === undefined && said.ms !== undefined && said.best === mark
      if (!goesOn) { said.best = mark; said.ms = undefined; said.at = undefined }
    }
    said.slow = now
    if (said.ms !== undefined && p.for < said.ms) return undefined
    said.ms = p.for * 2; said.at = now
    return paceWords(p, score.best, now, awayWords(stoodFor(p.from, goalSince, now, gone).out))
  }
  if (said.slow !== undefined) {
    // It stood by its pace a moment ago and does not now. Within the time of a research path it may again, as the
    // same standstill: in a live run (2026-12-11) the pace was back for forty minutes between two slow stretches,
    // and said as two, each brought the long round of minds at the highest effort from the person's plan.
    if (slowHeld(said, p?.round ?? 0, now, gone)) return undefined
    said.slow = undefined; said.best = undefined; said.ms = undefined; said.at = undefined
  }
  if (!since || at === undefined || at > now) return undefined
  if (said.best !== mark) { said.best = mark; said.ms = undefined; said.at = undefined }
  const { stood, took } = stoodFor(at, goalSince, now, gone)
  const due = said.ms ?? Math.max(took, STOOD_LEAST)
  if (stood < due) return undefined
  said.ms = stood * 2; said.at = now
  return stoodWords(score, goalSince, now, gone)
}
/**
 * How much of the time from `from` to `to` nothing worked here: this computer slept, or Rogue Scientist was closed
 * (Away in src/core/awake.ts). A best has stood, and took to reach, for the time there was work, as a research path
 * has its hour (decision 49): counted by the clock, a night the computer slept made a gain of the evening look
 * hours in coming, and a morning's restart found a best that "has stood for 9h" with nothing tried in them.
 */
export type { Gone } from "./pace"
const worked: Gone = () => 0
/** What the agent said it needs, at most `most` characters, cut after a whole word and marked as cut: cut at 160 it
 *  ended "Switching would m" on the card that waits for the person (a live run, 2026-12-14). */
export function atWord(text: string, most = 160): string {
  if (text.length <= most) return text
  const space = text.lastIndexOf(" ", most)
  return `${text.slice(0, space > most / 2 ? space : most).replace(/[\s,;:]+$/, "")}…`
}
/** How long a best written at `at` has stood and how long it took to reach, in time worked. A best that was there before the goal began has stood, for this goal, since the goal began. */
function stoodFor(at: number, goalSince: number, now: number, gone: Gone): { from: number; stood: number; took: number; out: number } {
  const from = Math.max(at, goalSince), away = (a: number, b: number) => b > a ? Math.max(0, Math.min(b - a, gone(a, b))) : 0
  return { from, stood: now - from - away(from, now), took: at - goalSince - away(goalSince, at), out: away(goalSince, now) }
}
/**
 * What was said of a plateau, kept for one conversation and with its run: the mark the best has hardly moved from,
 * how long it has to have stood before the sentence is said again, and when it was last said.
 */
export interface StoodTold { best?: number; ms?: number; at?: number; /** The standstill is one of the pace (src/board/pace.ts): when a look last found the slow stretch standing. */ slow?: number }
/** A standstill of the pace is still the same one: a look found it standing less than the time of a research path ago, in time worked. */
const slowHeld = (said: StoodTold, round: number, now: number, gone: Gone): boolean =>
  said.slow !== undefined && now - said.slow - (now > said.slow ? Math.min(now - said.slow, gone(said.slow, now)) : 0) < round
/** Said where the clock times of a sentence and the lengths beside them no longer add up, because time was left out. */
const awayWords = (out: number) => (out >= 60_000 ? ` The ${span(out)} in which this computer slept or Rogue Scientist was closed since the goal began are not counted.` : "")
/** Whether the standstill that was said (`said`) is the one the score shows now: of the pace while the slow stretch stands, and else by the mark the best has not moved from. */
export const sameStand = (score: NonNullable<ReturnType<typeof bestScore>>, said: StoodTold): boolean =>
  score.pace?.stands ? said.slow !== undefined : said.slow === undefined && said.best === (score.moved ? score.moved.was : score.best)
/** The sentence itself: how long the best has stood, or has hardly moved, as it is at `now`. */
function stoodWords(score: NonNullable<ReturnType<typeof bestScore>>, goalSince: number, now: number, gone: Gone = worked): string {
  const m = score.moved, at = (m ? m.at : score.at) ?? now, since = (m ? m.since : score.since) ?? 0
  const { stood, took, out } = stoodFor(at, goalSince, now, gone)
  // the clock times in the sentence and the lengths beside them no longer add up where time is left out: said why
  const left = awayWords(out)
  if (!m) {
    const reached = took > 0 ? ` It was reached ${span(took)} after the goal began.` : " It was there when the goal began."
    return `The best score, ${precise(score.best)}, has stood for ${span(stood)}: it was written at ${clockAt(at)}, and ${precise(since)} ${since === 1 ? "attempt was" : "attempts were"} written since, none better.${reached}${left} roguescientist goal says how the goal stands.`
  }
  const [was, is] = preciseAll([m.was, score.best])
  const reached = took > 0 ? ` ${was} was reached ${span(took)} after the goal began.` : ""
  return `The best score has hardly moved for ${span(stood)}: it was ${was} at ${clockAt(at)} and is ${is} now, after ${precise(since)} ${since === 1 ? "attempt" : "attempts"}. ${hardly(m)}.${reached}${left} roguescientist goal says how the goal stands.`
}
/**
 * The same sentence for a further round of minds from outside, while the best still has hardly moved: only once the
 * plateau was said (`said.ms`), and when `every` has passed since a mind from outside was last heard (`asked`) and
 * since the sentence was last said (`said.at`). The sentence alone is said again after twice as long (stoodSaid),
 * which had come to a day in a run of 16 hours: in that day nobody from outside was heard, and 13,000 attempts of
 * one line of work brought 0.000008 (a live run, 2026-12-09). `every` is the hour every research path has (decision
 * 21): what the one that leads started on the last answers has had its time by then. The person said yes to this and
 * to building it, 2026-12-09.
 *
 * Where nobody was ever asked the time runs from when the plateau was said: the first round asks nobody when no
 * path is at work at that look or no agent can be asked, and with no time to count from no round would ever follow.
 */
export function stoodAgain(score: ReturnType<typeof bestScore>, goalSince: number, said: StoodTold, asked: number | undefined, every: number, now = Date.now(), gone: Gone = worked): string | undefined {
  // `every` is time worked as well: what was started on the last answers did nothing while the computer slept
  const last = Math.max(asked ?? 0, said.at ?? 0)
  if (!score || said.ms === undefined || now - last - (last > 0 && now > last ? gone(last, now) : 0) < every) return undefined
  if (score.pace?.stands) return said.slow !== undefined ? paceWords(score.pace, score.best, now, awayWords(stoodFor(score.pace.from, goalSince, now, gone).out)) : undefined
  const m = score.moved, at = m ? m.at : score.at, since = m ? m.since : score.since
  if (!since || at === undefined || at > now || !sameStand(score, said)) return undefined
  return stoodWords(score, goalSince, now, gone)
}
/**
 * What one look at the score comes to, for a conversation that leads: nothing, the sentence about a plateau, or the
 * sentence with a round of minds from outside (board/second.ts). `ask` is the round: "long" is the first of a
 * plateau, the two strong families at length and at the highest effort; "short" is every further one, a few lines
 * of everyone. `alone` says whether the sentence is said by itself when nobody can be asked.
 *
 * The first time a plateau is said, the long round comes with it. After that every round is a short one, also when
 * the sentence is due again after twice as long: read apart, the two brought the long round again minutes after a
 * short one, at the highest effort from the person's plan. While minds think, nothing is said: their answers bring
 * the sentence. A further round is asked only while paths are at work and the one that leads can take the answers
 * (`hears`: it does not wait out a usage limit or wait for the person): asked all the same, the small free
 * allowances are spent every hour on answers that pile up for it. And the sentence due again is not said alone
 * within `every` of a round, which said it.
 */
export function standStep(score: ReturnType<typeof bestScore>, goalSince: number, said: StoodTold, o: { asked: number | undefined; every: number; thinks: boolean; paths: boolean; hears: boolean; /** The time nothing worked here, where it is known (Gone). */ gone?: Gone }, now = Date.now()): { fact: string; ask?: "long" | "short"; alone: boolean } | undefined {
  const was = { best: said.best, ms: said.ms }
  const stood = stoodSaid(score, goalSince, said, now, o.gone)
  // a standstill said for the first time: one whose time was not yet counted, or (by the measure of before) of another mark
  if (stood && (was.ms === undefined || (said.slow === undefined && was.best !== said.best))) return { fact: stood, ...(o.paths ? { ask: "long" as const } : {}), alone: true }
  if (o.thinks) return undefined
  const again = stoodAgain(score, goalSince, { ...said, ...(stood ? { at: undefined } : {}) }, o.asked, o.every, now, o.gone)
  if (again && o.paths && o.hears) return { fact: again, ask: "short", alone: !!stood }
  return stood && again ? { fact: stood, alone: true } : undefined
}
/**
 * A real gain of the best score, said to the one that leads when a research path wrote it: it is one of the few
 * things that begin a turn of it while its paths work, since a gain is to be checked and put together with the
 * rest (src/collab/reports.ts). `seen` is kept by the caller for one conversation. The first look only notes where
 * the score stands, and a gain the one that leads wrote itself is not said back to it.
 */
export function gainSaid(score: ReturnType<typeof bestScore>, seen: { n?: number; name?: string }): string | undefined {
  const g = score?.gained
  if (!g) return undefined
  // A file that is measured another way now has no gain to say: its first score is where it stands, as at the
  // first look. So is a score with none before it. "A real gain: path ... wrote a score of 0.0000330716618" was said
  // of the one row of a measure a path had named, beside a best of 0.8416 (a live run of ShareChat, 2026-12-11).
  const first = seen.n === undefined || seen.name !== score.name || g.from === undefined, same = seen.n === g.n
  seen.n = g.n; seen.name = score.name
  if (first || same || !g.path) return undefined
  // Inside a slow stretch, what is a gain worth beginning a turn for is the run's own measure as well: a step as big
  // as the steps that made half of what was gained (Pace.big). In a live run (2026-12-12) the one that led was told
  // of "a real gain" once or twice an hour for fourteen hours, each a hundredth of the way, while the pace fell to a
  // fifteenth of what it had been. The standstill, when it is said, says what the small ones came to.
  const p = score.pace
  if (p?.stands && p.big && g.from !== undefined && Math.abs(g.score - g.from) < p.big.least) return undefined
  const [from, to] = preciseAll([g.from, g.score])
  // "the last real gain before it", not "the best before it": between the two lie the bests that were no gain, and
  // a lead told "the best before it was 0.840383" beside a best of 0.841214 answered "the 0.840383 in the alert is an
  // older checkpoint" (a live run of ShareChat, 2026-12-11)
  return `A real gain: path "${g.path}" wrote ${g.outside ? "a result from outside with a score" : "a score"} of ${to}${g.from !== undefined ? `, and the last real gain before it was ${from}` : ""} (row ${precise(g.n)}${g.at !== undefined ? `, at ${clockAt(g.at)}` : ""}). It is not checked by anyone. roguescientist path ${g.path} gives what that path reported.`
}
/** What "hardly moved" means, said with it: the measure is realGain's. */
const hardly = (m: { toGo: boolean; others?: number; within?: number }) => m.within !== undefined ? `All the gains since then lie inside the noise, ${precise(m.within)}` : `All the gains since then add up to less than a hundredth of ${m.others !== undefined ? `the way to the best result known of others, ${precise(m.others)}` : m.toGo ? "the way still to go" : "what was gained before them"}`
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
 * PATH_MINUTES in collab/helpers.ts, from the same two settings).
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
const scoreStartOf = (cwd: string) => scoreStart(readScoreFile(cwd))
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

export interface Kept {
  since: number
  /** When no new turn is started any more. */
  until: number
  /** Turns it may still be asked for, and how many it was asked for. */
  turns: number; asked: number
  /** Whether the person gave a number of turns: otherwise only the time, and the turns are not spoken of. */
  limited?: boolean
  /** The best score when a turn last ended, and how many turns have ended since it got better. */
  best?: number; goal?: "min" | "max"; still: number
  /** What the best was called when it was last read: not saved, so that a restart alone is no change of measure. */
  measure?: string
  /** The best score and the rows of the score file when it began: what the account at its end starts from. */
  first?: number; rows0?: number
  /** Turns in a row that failed. */
  failed: number
  /** Turns in a row, asked for by Rogue Scientist, that logged no attempt; and turns in a row Rogue Scientist stopped at a limit. */
  idle: number; cut: number
  /** Its last turn ran nothing: with research paths at work beside it, it waits for their next report. */
  rested?: boolean
  /**
   * The agent said it needs something from the person, in these words. The goal stays and its research paths go on;
   * Rogue Scientist does not ask it to go on until the person has written to it.
   */
  waiting?: string
  /** It was told that none of the sub agents it brought in is at work any more (once, until some are again). */
  alone?: boolean
  /** Rows of the score file when the last turn ended. */
  rows?: number
  /** Why the last turn did not end by itself, said when the agent is next asked to go on. */
  note?: string
  /** Where the work stood when it was last asked to go on: said to it when a later Rogue Scientist takes the goal up again. */
  checkpoint?: GoalCheckpoint
  /** A goal: what the person asked to be reached, in their words, and the score that reaches it when they named one. */
  objective?: string; target?: Target
  /** The best result known of others (a leaderboard, a published record): no goal, and it ends nothing. A gain is measured by the way to it (paceOf). */
  known?: number
  /** The agent set the goal itself, in its brief: it is not told its own goal back. */
  byAgent?: boolean
  /** On the plateau the score is on now: another model was asked for ideas, and it had a turn at the work itself. */
  opinion?: boolean; hands?: boolean
  /** The agent said the goal cannot be reached: its reason, until another model has been asked about it; and that one was asked. */
  claim?: string; doubted?: boolean
  /** The last time Rogue Scientist brought in another model, in words for the Board, and when. */
  help?: { at: number; says: string }
  /** Among the turns counted in `still`, some brought a gain too small to count. */
  crawl?: boolean
  /** The gains that were not worth the name lay inside the noise of the measure (ScoreRead.noise). */
  noisy?: boolean
  timer?: ReturnType<typeof setTimeout>
}
/** The conversations that are kept working. */
export const kept = new Map<string, Kept>()
/** What `roguescientist status` reads of a conversation kept working, from another process: written at each change, with the process that keeps it. */
/**
 * Where a goal's work stood, kept with the goal: what the agent's brief said was running or next, and the jobs of
 * this conversation and its sub agents that had not ended. After a restart the agent was told only that its turn
 * was cut, started over, and ran again what was still running. Each job is named with how it stands now.
 */
export interface GoalCheckpoint { plan: string[]; jobs: string[]; /** Read when the goal is taken up again, kept nowhere (cutBy): the sub agents the closing ended, and whether it ended the conversation's own turn. */ cut?: string[]; own?: boolean; /** What Rogue Scientist had started of itself and the closing ended: the survey, a view. */ started?: string[] }
/**
 * What the closing of Rogue Scientist ended for a conversation that leads: its own turn (`own`), and the sub
 * agents that were working (`cut`, by name, in the order they were started). A research path is an agent process
 * and ends with Rogue Scientist, unlike a job. In a live run (2026-12-12) the one that led waited for four paths
 * when Rogue Scientist was closed: it was told that its last turn had ended with the closing, which had ended three
 * minutes before, and of the four paths only that its brief named them as running. It found out with commands of
 * its own that none was at work.
 *
 * Read from the notice a cut conversation is given (saysClosed in core/lab.ts). Its own turn was cut where that
 * notice ends its conversation. A sub agent was cut by this closing where that notice is its last entry
 * and is later than the last thing said to the one that leads: after an earlier closing it was told and has had a
 * turn since, so a path it left where that closing cut it is not named a second time.
 */
export function cutBy(store: Store, leadId: string): { cut: string[]; own: boolean; started?: string[] } {
  try {
    // the last thing in its conversation that is no further notice (one may be written while Rogue Scientist opens)
    const end = store.lastItems(leadId, 12).findLast(i => i.kind !== "notice" || saysClosed(i.text)), own = end?.kind === "notice"
    let said = 0
    for (const n of [40, 400, 4000, 1_000_000]) {
      const items = store.lastItems(leadId, n)
      said = items.findLast(i => i.kind === "user")?.ts ?? 0
      if (said || items.length < n) break
    }
    const out: Array<{ name: string; at: number; byItself: boolean }> = []
    for (const r of store.sessions(1_000_000)) {
      if (r.parentId !== leadId) continue
      const last = store.lastItems(r.id, 1)[0]
      if (last?.kind === "notice" && saysClosed(last.text) && last.ts > said) out.push({ name: r.title.replace(/^↳\s*/, "").split(" · ")[0]!.trim(), at: r.createdAt, byItself: OWN_START.test(r.title) })
    }
    const names = (byItself: boolean) => out.filter(x => x.byItself === byItself).sort((a, b) => a.at - b.at).map(x => x.name).filter(Boolean)
    // the survey and the views are Rogue Scientist's own, and are named as what they are
    const started = names(true).map(name => (name === "prior-work" ? "the literature survey" : `the view of ${name.replace(/^(?:fresh-mind|think)-?/, "") || "another model"}`))
    return { cut: names(false), own, ...(started.length ? { started } : {}) }
  } catch { return { cut: [], own: true } }
}
export interface KeptSaved { checkpoint?: GoalCheckpoint; since: number; until: number; /** A score that stands still for KEEP_STALL turns ends it (not where the agent leads). */ stalls?: boolean; turns?: number; asked: number; best?: number; goal?: "min" | "max"; owner?: string; objective?: string; target?: Target; known?: number; byAgent?: boolean; still?: number; crawl?: boolean; noisy?: boolean; opinion?: boolean; hands?: boolean; first?: number; rows0?: number }

/** A score to reach: at or beyond `value` (beyond only, when `strict`). `way` is which side counts, when the person's words said; otherwise the score file's own direction does. */
export interface Target { value: number; way?: "min" | "max"; strict?: boolean }
export interface Goal { objective: string; target?: Target; /** The best result known of others: it ends nothing. */ known?: number; /** For how long, when a time was named: otherwise it is open until it is reached or ended. */ minutes?: number; turns: number; /** The person said for how long. */ timed: boolean }
/**
 * A goal as a person writes it after /goal: what should be reached, in their words, and optionally for how long
 * ("get the tour below 805 in 30m", "reach 0.92 AUC within 2h 20 turns"). A number after "below", "under", "at most",
 * "above", "over", "at least" or "reach" is the score that ends the work when the score file shows it; a goal with
 * no such number ends with the time or the turns the person named, and with neither when the person ends it.
 */
export function parseGoal(text: string): Goal | undefined {
  let objective = text.replace(/\s+/g, " ").trim()
  if (!objective) return undefined
  let limits: { minutes: number; turns: number } | undefined
  const time = /[,;]?\s+(?:in|for|within)\s+((?:\d+(?:\.\d+)?\s*(?:hours?|hrs?|h|minutes?|mins?|m)\b[\s,]*(?:and\s+)?)+(?:\d+\s*turns?)?)\s*\.?$/i.exec(objective)
  if (time) { limits = parseKeep(time[1]!); if (limits) objective = objective.slice(0, time.index).trim() }
  if (!objective) return undefined
  const number = "(-?\\d[\\d,]*(?:\\.\\d+)?|-?\\.\\d+)"
  const low = new RegExp(`(below|under|beneath|less than|lower than|smaller than|at most|no more than|<=|<)\\s*${number}`, "i").exec(objective)
  const high = new RegExp(`(above|over|beyond|more than|higher than|greater than|at least|no less than|>=|>)\\s*${number}`, "i").exec(objective)
  const plain = new RegExp(`(?:reach(?:es|ing)?|hit(?:s|ting)?|get(?:s|ting)? to|down to|up to)\\s*${number}`, "i").exec(objective)
  const value = (m: RegExpExecArray, at: number) => Number(m[at]!.replace(/,/g, ""))
  // "22.035 or lower", "0.92 or better": the number first, then the side that counts
  const after = new RegExp(`${number}\\s*or\\s+(lower|less|below|under|smaller|fewer|higher|more|above|over|greater|better)\\b`, "i").exec(objective)
  const side = after ? (/lower|less|below|under|smaller|fewer/i.test(after[2]!) ? "min" : /better/i.test(after[2]!) ? undefined : "max") : undefined
  const target: Target | undefined = after ? { value: value(after, 1), ...(side ? { way: side } : {}) } : low ? { value: value(low, 2), way: "min", strict: !/at most|no more|<=/i.test(low[1]!) }
    : high ? { value: value(high, 2), way: "max", strict: !/at least|no less|>=/i.test(high[1]!) }
    : plain ? { value: value(plain, 1) } : undefined
  return { objective, ...(target && Number.isFinite(target.value) ? { target } : {}), ...(limits ? { minutes: limits.minutes } : {}), turns: limits?.turns ?? KEEP_LIMITS.turns, timed: !!limits }
}
/** Whether a best score reaches a target. Which side counts is the target's own word, or else the direction of the score file. */
export function reached(t: Target, best: number, goal: "min" | "max"): boolean {
  const way = t.way ?? goal
  return way === "min" ? (t.strict ? best < t.value : best <= t.value) : (t.strict ? best > t.value : best >= t.value)
}
/** A target in a few words: "below 805", "at least 0.92", "805". */
export function targetText(t: Target, goal?: "min" | "max"): string {
  const way = t.way ?? goal
  return `${way === "min" ? (t.strict ? "below " : "at most ") : way === "max" ? (t.strict ? "above " : "at least ") : ""}${precise(t.value)}`
}
/** The words that clear a goal, as in the tools people know: /goal clear, stop, off, reset, none, cancel. */
export const GOAL_CLEAR = /^(clear|stop|off|reset|none|cancel)$/i
/** The one that keeps them working, where there is an interface (src/boot.ts makes it). */
export const keeping: { keeper?: Keeper } = {}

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
  const told = when(read.best.row.time)
  const slow = pace?.round && pace.since !== undefined && pace.target !== undefined
    ? paceNow(read, { since: pace.since, now: pace.now ?? Date.now(), round: pace.round, target: pace.target, ...(pace.others ? { others: true } : {}), ...(pace.gone ? { gone: pace.gone } : {}), seen: seenTimes(cwd) })
    : undefined
  let last: (typeof read.rows)[number] | undefined
  let before: number | undefined
  const start = pace?.first ?? scoreStart(read)
  if (pace) for (const r of read.rows) {
    if (r.out || !Number.isFinite(r.score)) continue
    if (!last || realGain(last.score, r.score, read.goal, pace.target, start, noiseOf(r, read))) { before = last?.score; last = r }
  }
  const gained = last && last.n !== n && beats(read.best.score, last.score, read.goal) ? last : undefined, gainedAt = when(gained?.row.time)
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
    ...(last ? { gained: { n: last.n, score: last.score, ...(before !== undefined ? { from: before } : {}), ...(Number.isFinite(when(last.row.time)) ? { at: when(last.row.time) } : {}), ...(typeof last.row.path === "string" && last.row.path.trim() ? { path: last.row.path.trim() } : {}), ...(last.outside ? { outside: true as const } : {}) } } : {}),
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
function scoreRowCount(cwd: string): number | null | undefined {
  return scoreLines(cwd)
}

export const clockAt = (ms: number) => { const d = new Date(ms), two = (n: number) => String(n).padStart(2, "0"); return `${two(d.getHours())}:${two(d.getMinutes())}` }
const turnsText = (n: number) => `${precise(n)} ${n === 1 ? "turn" : "turns"}`

/** In a few words, for the line under a conversation. */
export function keptLine(k: Kept, now: number): string {
  const left = Math.max(0, k.until - now)
  const last = left <= 0 ? "time is up: this turn is the last" : k.limited && k.turns <= 0 ? "this turn is the last" : ""
  // the goal itself is in the brief on the Board: here it is only said that Rogue Scientist keeps the agent at it, and until when
  return `kept ${k.objective ? "at its goal" : "working"}${endless(k.until) ? ", no time limit" : ` until ${clockAt(k.until)}`}${last ? ` · ${last}` : k.limited ? `, ${precise(k.turns)} more ${k.turns === 1 ? "turn" : "turns"}` : ""}${k.waiting ? " · waits for you" : ""}`
}

/**
 * What came of the time it was kept working, in one sentence for the person who was away: what ran and failed,
 * the files changed, the attempts logged and where the best score went, with the note of the attempt that set it.
 */
export function accountOf(k: Pick<Kept, "first" | "rows0">, st: { commands: number; failed: number; files: unknown[] }, score: ReturnType<typeof bestScore>, rows: number | undefined): string {
  const many = (n: number, one: string) => `${precise(n)} ${n === 1 ? one : `${one}s`}`
  const added = rows !== undefined && k.rows0 !== undefined ? rows - k.rows0 : rows ?? 0
  const best = !score ? ""
    : k.first === undefined ? `the best score is ${precise(score.best)}${score.note ? ` (${score.note})` : ""}`
    : score.best !== k.first ? `the best score went from ${precise(k.first)} to ${precise(score.best)}${score.note ? ` (${score.note})` : ""}`
    : `the best score stayed at ${precise(score.best)}`
  return [
    st.commands ? `${many(st.commands, "command")}${st.failed ? ` (${precise(st.failed)} failed)` : ""}` : "",
    st.files.length ? `${many(st.files.length, "file")} changed` : "",
    added > 0 ? `${many(added, "attempt")} logged` : "",
    best,
  ].filter(Boolean).join(", ")
}

/**
 * What the agent is told once about running attempts side by side. A principle and not a procedure: how many, and
 * whether at all, is the agent's to decide each time from what the attempts need and what the computer is doing.
 */
export const KEEP_TOGETHER = "Waiting is what this work costs. Attempts that do not need each other's result can run at the same time, and what several show at once is learned sooner than one after another: how many to start together is yours to decide each time, from what each needs and from what the computer is doing then. One command starts them together and gives one table back: roguescientist compute batch."

/**
 * What the agent is told when a turn of its has ended and it is still kept at work: one line, that it was Rogue Scientist
 * that began this turn and until when. What to do next, how wide to search and on which machine is not said: the
 * agent knows the work, was told at its start how a goal is kept (LAB_HINT, src/ui/kit/blocks.ts), and asks for
 * how the goal stands when it wants it (roguescientist goal). The person's rule: Rogue Scientist is the tool and the lead
 * is the AI (2026-12-07). Until then this message carried the score, the time, the machines and advice at every turn's end.
 *
 * Two things are still said, because nothing else would say them. A goal the person typed (/goal) reaches the agent
 * here the first time: it is their request. And why the last turn did not end by itself (`note`): a turn Rogue Scientist
 * cut, or one that ended with Rogue Scientist being closed, is a fact about the tool that the agent cannot see.
 */
/** What the one that leads is told when it is asked to go on while its research paths are at work: how to wait for them. */
export const besideText = (paths: number) => `${paths === 1 ? "1 research path is" : `${precise(paths)} research paths are`} at work beside you, and each report of theirs begins a turn of yours: a turn in which you run nothing waits for the next one.`

/**
 * How many sub agents the one that leads brought in, where none of them is at work, and 0 where one still is. The
 * survey of prior work and the views from outside are started by Rogue Scientist of itself and are not among them.
 * Counted by every conversation under the one that leads, it was told "None of the 11 sub agents you brought in is
 * at work now" 3.5 s after Rogue Scientist had started its survey and ten views, all of them at work (a live run,
 * 2026-12-15).
 */
export function broughtIn(under: readonly { title: string; status: string }[]): number {
  const asked = under.filter(r => !OWN_START.test(r.title))
  return asked.some(r => r.status === "working" || r.status === "waiting") ? 0 : asked.length
}
/** What the one that leads is told, once, when the last of the sub agents it brought in has ended. */
export const aloneText = (brought: number) => brought === 1 ? "The sub agent you brought in is not at work any more." : `None of the ${precise(brought)} sub agents you brought in is at work now.`

export function keepText(k: Kept, score?: ReturnType<typeof bestScore>): string {
  const note = k.note ? ` ${k.note}` : ""
  const ask = "roguescientist goal says how it stands."
  if (k.limited && k.turns <= 0) return `${KEEP_OPENING}: your turn ended, and this is the last turn you are asked for.${note}`
  if (k.objective && !k.byAgent && k.asked <= 1) {
    const score1 = k.target ? `the best score in ${SCORE_FILE} is ${targetText(k.target, score?.goal ?? k.goal)}` : ""
    const ends = endless(k.until) ? (score1 ? `Go on until ${score1}: no time limit is set.` : "No time limit is set: go on until the person ends it.") : `Go on until ${clockAt(k.until)}${score1 ? ` or until ${score1}` : ""}.`
    return `${KEEP_OPENING}: the person set a goal and is away. The goal the person set: ${k.objective}${/[.!?]$/.test(k.objective) ? "" : "."} ${ends}${note} ${ask}`
  }
  return `${KEEP_OPENING}: your turn ended, and ${k.objective ? "the goal is open" : "you are kept at work"}${endless(k.until) ? ", with no time limit" : ` until ${clockAt(k.until)}`}.${note} ${ask}`
}

/** A goal as an agent wrote it in its brief (src/ui/kit/blocks.ts), as the goal Rogue Scientist keeps. Nothing when it names no objective. */
export function goalOfBrief(g: { objective: string; minutes?: number; target?: number; known?: number; better?: "lower" | "higher" } | undefined): Goal | undefined {
  const objective = g?.objective.replace(/\s+/g, " ").trim()
  if (!g || !objective) return undefined
  const minutes = g.minutes !== undefined && Number.isFinite(g.minutes) ? Math.max(1, Math.round(g.minutes)) : undefined
  const target: Target | undefined = g.target !== undefined && Number.isFinite(g.target) ? { value: g.target, ...(g.better ? { way: g.better === "lower" ? "min" as const : "max" as const } : {}) } : undefined
  return { objective, ...(target ? { target } : {}), ...(g.known !== undefined && Number.isFinite(g.known) ? { known: g.known } : {}), ...(minutes ? { minutes } : {}), turns: KEEP_LIMITS.turns, timed: minutes !== undefined }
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

/**
 * How a goal stands, in a few lines of fact, for the agent that asks (roguescientist goal) from a shell of its own: read
 * from what the keeper wrote down, so it is the same in another process. No advice is in it.
 */
export function goalStands(k: KeptSaved, now: number, score: ReturnType<typeof bestScore>): string[] {
  const left = Math.max(0, k.until - now)
  const lines = [
    `Goal: ${k.objective ?? "keep working"}${k.objective && /[.!?]$/.test(k.objective) ? "" : "."}`,
    `${endless(k.until) ? `Open with no time limit, for ${span(now - k.since)} so far.` : `Open until ${clockAt(k.until)}: ${span(left)} left of ${span(k.until - k.since)}.`}${k.target ? ` It ends when the best score is ${targetText(k.target, score?.goal ?? k.goal)}.` : k.known !== undefined ? ` The best result known of others is ${precise(k.known)}: it is no goal and ends nothing, and a gain is measured by the way to it.` : ""}${k.turns !== undefined ? ` ${precise(k.turns)} more ${k.turns === 1 ? "turn" : "turns"}.` : ""}`,
    score ? `Best score: ${precise(score.best)} (${score.goal === "min" ? "lower" : "higher"} is better) after ${precise(score.tried)} ${score.tried === 1 ? "attempt" : "attempts"}${k.first !== undefined && k.first !== score.best ? `; it was ${precise(k.first)} when the goal began` : ""}.`
      : `No score is in ${SCORE_FILE} yet.`,
  ]
  // How long the best has stood, whoever made the attempts. The count of turns below is of the turns Rogue Scientist opened,
  // and where sub agents work the turns of the one that leads are opened by their reports: a best that had not moved
  // for five hours and 13,000 attempts was said nowhere (a live run, 2026-12-09).
  if (score?.since) {
    const when = score.at !== undefined && score.at <= now ? `at ${clockAt(score.at)}, ${span(now - score.at)} ago` : ""
    lines.push(`The best was written ${when || "earlier"}: ${precise(score.since)} ${score.since === 1 ? "attempt was" : "attempts were"} written since, and none is better.`)
  }
  // The pace of the best, where it is read and its slow stretch says something: the same facts the sentence of a
  // standstill has, for the one that asks. The line of the hundredth is left out then: it is the measure of before.
  const p = score?.pace
  if (score && p?.stands) {
    lines.push(paceWords(p, score.best, now).replace(/ roguescientist goal says how the goal stands\.$/, ""))
  } else if (score?.moved?.since) {
    const m = score.moved, [was, is] = preciseAll([m.was, score.best])
    const when = m.at !== undefined && m.at <= now ? `since ${clockAt(m.at)}, ${span(now - m.at)} ago` : "for some time"
    lines.push(`It has hardly moved ${when}: it was ${was} then and is ${is} now, after ${precise(m.since)} ${m.since === 1 ? "attempt" : "attempts"}. ${hardly(m)}.`)
  }
  if (k.still) lines.push(`The best score ${stillWords(k)} in the last ${turnsText(k.still)}.${k.stalls ? ` After ${KEEP_STALL} such turns in a row the goal ends.` : ""}`)
  return lines
}

/**
 * What /goal does, typed in a conversation. Alone it says how the goal stands; with one of the words that clear, it
 * ends the goal; with anything else it sets that as the goal, in place of one there was, and the work begins.
 * Returns why nothing was set, when nothing was.
 */
export function goalCommand(keeper: Keeper | undefined, lab: Lab, id: string, arg: string, now = Date.now()): { error?: string; set?: Goal } {
  if (!keeper) return { error: "A goal needs Rogue Scientist's interface: nothing keeps a conversation working here." }
  const text = arg.trim(), k = kept.get(id)
  if (!text) {
    const s = lab.session(id), score = s ? bestScore(s.record.cwd) : undefined
    lab.addNotice(id, "info", k?.objective
      ? `Goal: ${k.objective}${/[.!?]$/.test(k.objective) ? "" : "."} ${score ? `The best score is ${precise(score.best)} after ${precise(score.tried)} ${score.tried === 1 ? "attempt" : "attempts"}${k.still ? `, and ${stillWords(k)} in ${turnsText(k.still)}` : ""}. ` : ""}Asked to go on ${k.asked === 1 ? "once" : `${precise(k.asked)} times`} in ${span(now - k.since)}; ${keptLine(k, now).replace(/^goal[^·]*· /, "")}.`
      : "No goal is set. Write /goal and what should be reached, for example: /goal get the score below 805 in 30m. /goal clear ends one.")
    return {}
  }
  if (GOAL_CLEAR.test(text)) { if (k) keeper.stop(id, "you ended it"); else lab.addNotice(id, "info", "No goal is set."); return {} }
  const goal = parseGoal(text)
  if (!goal) return { error: "Write what should be reached after /goal, for example: /goal get the score below 805 in 30m" }
  const refused = keeper.start(id, { minutes: goal.minutes, turns: goal.turns }, now, { objective: goal.objective, ...(goal.target ? { target: goal.target } : {}) })
  return refused ? { error: refused } : { set: goal }
}
/** A message that is the /goal command, and what follows the word. */
export const goalArg = (text: string): string | undefined => /^\/goal(?:\s+([\s\S]*))?$/i.exec(text.trim())?.[1] ?? (/^\/goal$/i.test(text.trim()) ? "" : undefined)

/**
 * Keeps conversations working. `wait` is how long after a turn's end the next message is sent: what Rogue Scientist has to
 * say about the board, and what the person queued, go first.
 */
export class Keeper {
  onChange?: () => void
  /** Whether agents this conversation asked for are at work (src/collab/helpers.ts): their report starts its next turn. */
  helping?: (id: string) => boolean
  /**
   * How many research paths of this conversation are at work beside it and go on after each report
   * (src/collab/helpers.ts). They do not end by themselves and may report rarely, so the one that leads is not
   * left waiting for them: it is asked to go on after each turn, until a turn of its own runs nothing.
   */
  paths?: (id: string) => number
  /** How many sub agents this conversation has brought in so far, at work or not. */
  brought?: (id: string) => number
  /**
   * Brings another model in on a plateau (src/board/second.ts): for ideas, or for a turn at the work itself. Returns
   * the name of who was brought in, or nothing when nobody could be: then the agent is asked to go on as before.
   */
  second?: (id: string, level: SecondLevel, still: number, claim?: string, tries?: number) => string | undefined
  /** The agent can bring in other agents itself, so what to do about a plateau is its own choice (see the top of this file). */
  private get agentLeads() { return !!this.helping && process.env.ROGUESCIENTIST_PLATEAU_AUTO !== "1" }
  private watch?: ReturnType<typeof setInterval>
  constructor(private lab: Lab, private wait = 3500, private retry = 120_000) {
    lab.onTurnEnd.push((s, end) => this.turnEnded(s, end))
    lab.keptNow = id => kept.has(id)
    this.watch = setInterval(() => { try { this.look() } catch { /* looked at again in a moment */ } }, Number(process.env.ROGUESCIENTIST_PLATEAU_LOOK_MS) || 20_000)
    this.watch.unref?.()
  }
  /**
   * While a kept agent works: has it logged attempt after attempt without a better score? Then another model is
   * asked for ideas now, beside it, and what that says reaches the agent when its turn ends. Once on a plateau.
   */
  private look() {
    if (!this.second || this.agentLeads) return
    for (const [id, k] of kept) {
      if (k.opinion) continue
      const s = this.lab.session(id)
      if (!s || s.record.status !== "working" || this.helping?.(id)) continue
      const read = readScoreFile(s.record.cwd)
      if (!read) continue
      // the attempts since the last gain that was worth the name
      let best: number | undefined, at = 0
      for (const r of read.rows) {
        if (r.out || !Number.isFinite(r.score) || !read.goal) continue
        if (best === undefined) { best = r.score; at = r.n; continue }
        if (beats(r.score, best, read.goal)) { if (realGain(best, r.score, read.goal, k.target?.value ?? k.known, k.first ?? scoreStart(read), noiseOf(r, read))) at = r.n; best = r.score }
      }
      const from = Math.max(at, k.rows0 ?? 0)
      const tries = read.rows.filter(r => r.n > from && !r.out).length
      if (tries < KEEP_TRIES) continue
      k.opinion = true
      const who = this.second(id, "opinion", k.still, undefined, tries)
      if (!who) continue
      k.help = { at: Date.now(), says: `${who} asked for ideas: the last ${precise(tries)} attempts brought no real gain` }
      this.lab.addNotice(id, "info", `The last ${precise(tries)} attempts brought no real gain. Rogue Scientist asked ${who} for ideas while the agent works; what it says reaches the agent when its turn ends.`)
      this.save(id)
      this.onChange?.()
    }
  }
  get(id: string): Kept | undefined { return kept.get(id) }
  /** The best result known of others, as the agent's brief says it, for a goal that is kept: a fact, which ends nothing. */
  know(id: string, known: number) {
    const k = kept.get(id)
    if (!k || !Number.isFinite(known) || k.known === known) return
    k.known = known
    this.save(id)
    this.onChange?.()
  }

  /** Begin keeping a conversation working. When it is idle and has been given work before, it is asked to go on now. */
  start(id: string, limits: { minutes?: number; turns: number }, now = Date.now(), goal?: { objective: string; target?: Target; known?: number; /** The agent set it, in its brief. */ byAgent?: boolean; /** Its next turn is begun by something else now (a request of its own that is being answered). */ quiet?: boolean }): string | undefined {
    const s = this.lab.session(id)
    if (!s) return "That conversation is not open."
    if (s.record.parentId || s.record.runId) return "A helper and a step of a collaboration are run by what asked for them."
    const score = bestScore(s.record.cwd)
    if (goal?.target && score && madeHere(score) !== undefined && reached(goal.target, madeHere(score)!, score.goal)) return `That is reached already: the best score is ${precise(madeHere(score)!)}. Name a score that is still ahead.`
    // A goal put in the place of one that is open is the same work under other words: when it began, the score it
    // began at and the rows there were then stay. Begun anew, a goal reworded 11 hours into a run read "open for
    // 12m", took a gain made two minutes after the rewording as the measure of all gains, and so said a plateau of
    // 12 minutes and asked a fresh mind for it (a live run, 2026-12-09).
    const before = goal ? kept.get(id) : undefined, same = before?.objective ? before : undefined
    this.clear(id)
    const rows = scoreRows(s.record.cwd)
    const k: Kept = { ...(goal ? { objective: goal.objective, ...(goal.target ? { target: goal.target } : {}), ...(goal.known !== undefined ? { known: goal.known } : {}), ...(goal.byAgent ? { byAgent: true } : {}) } : {}), since: same?.since ?? now, until: limits.minutes && Number.isFinite(limits.minutes) ? now + limits.minutes * 60_000 : NO_END, turns: limits.turns, limited: Number.isFinite(limits.turns), asked: 0, best: score?.best, goal: score?.goal, still: 0, failed: 0, idle: 0, cut: 0, rows, first: same?.first ?? score?.best, rows0: same?.rows0 ?? rows,
      // the best result known of others is a fact about the problem, and stays where the new words name none
      ...(goal?.known === undefined && same?.known !== undefined ? { known: same.known } : {}) }
    kept.set(id, k)
    this.save(id)
    const plateau = this.agentLeads ? "How it goes on is the agent's to decide each time: alone, with several attempts at once, or with sub agents on research paths of their own."
      : this.second ? `When the score stands still for ${KEEP_OPINION} turns Rogue Scientist asks another model for ideas, after ${KEEP_HANDS} that model has a turn at the work itself, and after ${KEEP_STALL} Rogue Scientist stops asking.` : `It ends sooner when ${KEEP_STALL} turns in a row bring no better score.`
    const idle = s.record.status !== "working" && s.record.status !== "waiting"
    const whens = [goal?.target ? `until the best score is ${targetText(goal.target, score?.goal)}` : "", endless(k.until) ? "" : `until ${clockAt(k.until)}`, k.limited ? `for ${turnsText(limits.turns)}` : ""].filter(Boolean)
    // asked at once, the goal is the first thing of the chat that says it (one row, which opens to all of this)
    if (goal && idle && !goal.byAgent) { /* nothing more is said */ }
    else if (goal) this.lab.addNotice(id, "info", `${goal.byAgent ? "Goal, as the agent set it in its brief" : "Goal"}: ${goal.objective}${/[.!?]$/.test(goal.objective) ? "" : "."} Rogue Scientist keeps this agent at it ${whens.length ? whens.join(" or ") + (whens.length > 1 ? ", whichever comes first" : "") : "with no time limit, until you end it"}. ${plateau} /goal clear ends it.`)
    else this.lab.addNotice(id, "info", `Rogue Scientist keeps this agent working ${whens.length ? whens.join(" or ") : "with no time limit"}: each time a turn ends it is told to go on. It ends sooner when ${KEEP_STALL} of the turns it asks for log attempts in ${SCORE_FILE} without a better score, when ${KEEP_IDLE} of them in a row log none, when you stop a turn, or when a turn fails twice running. A usage limit is waited out until it resets.`)
    if (idle && !goal?.quiet && (goal || s.items.some(i => i.kind === "user"))) this.ask(s, k)
    this.onChange?.()
    return undefined
  }
  /**
   * Begin the next turn of a kept conversation now, when none of its own runs: its research paths have started and
   * run beside it (src/collab/helpers.ts), and the turn begins with what its request came to (`said`): which paths
   * started and what is left unused. After that turn nothing asks it to go on while paths are at work: its next
   * turn begins when one of them reports, fails, ends or asks for compute. Asked to go on beside them after every
   * turn, the one that leads did the exploring itself: 11 of the 17 experiments of a run, and its paths' reports
   * waited minutes for its turns to end (a live run, 2026-12-08). The person's view: its value is to be added later.
   */
  wake(id: string, said?: string) {
    const k = kept.get(id), s = this.lab.session(id)
    if (!k || !s || s.record.status === "working" || s.record.status === "waiting" || s.backlog.length) return
    if (Date.now() >= k.until || k.turns <= 0) return
    if (k.timer) { clearTimeout(k.timer); k.timer = undefined }
    if (said) {
      k.asked++; k.turns--; k.note = undefined
      void this.lab.send(id, said, { source: "collab", from: "Rogue Scientist" })
      if (k.objective) { const now = this.checkpoint(s); k.checkpoint = { plan: now.plan.length ? now.plan : k.checkpoint?.plan ?? [], jobs: now.jobs } }
      this.save(id)
      this.onChange?.()
      return
    }
    // it waits for the person: what a path says still begins a turn of its own (above), and nothing else does
    if (k.waiting) return
    const paths = this.paths?.(id) ?? 0
    if (paths) k.note = [k.note, besideText(paths)].filter(Boolean).join(" ")
    this.ask(s, k)
  }
  /**
   * The agent needs something from the person. The goal is not ended by that: the research paths at work beside it
   * go on, their reports still reach it, and it is asked to go on again once the person has written. Ending the goal
   * here ended the paths with it: on 2026-12-08 one that leads asked for the name of a model, and the two paths that
   * reported in the four minutes before the person answered ended at their report.
   */
  private waitsForPerson(id: string, k: Kept, need: string) {
    if (k.timer) { clearTimeout(k.timer); k.timer = undefined }
    const said = k.waiting === need
    k.waiting = need
    this.save(id)
    if (!said) {
      const paths = this.paths?.(id) ?? 0
      const text = `Rogue Scientist waits for you before it asks this agent to go on: the agent needs something from you (${need}). The goal stays${paths ? `, and ${paths === 1 ? "the research path at work goes on" : `the ${precise(paths)} research paths at work go on`}` : ""}. Write to the agent and it is kept at its goal again.`
      this.lab.addNotice(id, "info", text)
      this.lab.raise({ sessionId: id, kind: "question", title: `${this.lab.session(id)?.record.title ?? "A conversation"}: needs something from you`, detail: text })
    }
    this.onChange?.()
  }
  /**
   * End it, and say why in the conversation. `inbox`: it ended on its own, while the person may be away, so it is
   * also written to the Inbox, as this kind.
   */
  stop(id: string, why: string, inbox?: AttentionKind) {
    const k = kept.get(id)
    if (!k) return
    this.clear(id)
    const s = this.lab.session(id)
    const account = s ? accountOf(k, stretchSince(s.items, k.since, s.record.cwd), bestScore(s.record.cwd), scoreRows(s.record.cwd)) : ""
    const said = `${ENDED}${why}. It was asked to go on ${k.asked === 1 ? "once" : `${precise(k.asked)} times`} in ${span(Date.now() - k.since)}${account ? `: ${account}` : ""}.`
    this.lab.addNotice(id, "info", said)
    if (inbox) this.lab.raise({ sessionId: id, kind: inbox, title: `${this.lab.session(id)?.record.title ?? "A conversation"}: no longer kept working`, detail: said })
    this.onChange?.()
  }
  private clear(id: string) { const k = kept.get(id); if (k?.timer) clearTimeout(k.timer); kept.delete(id); this.save(id) }
  /** Written where `roguescientist status` in another terminal can read it; nothing when it is not kept any more. */
  private save(id: string) {
    const k = kept.get(id)
    const saved: KeptSaved | null = k ? { since: k.since, until: k.until, ...(this.agentLeads ? {} : { stalls: true }), ...(k.limited ? { turns: k.turns } : {}), asked: k.asked, best: k.best, goal: k.goal, owner: this.lab.store.mark(), ...(k.objective ? { objective: k.objective } : {}), ...(k.target ? { target: k.target } : {}), ...(k.known !== undefined ? { known: k.known } : {}), ...(k.byAgent ? { byAgent: true } : {}), still: k.still, ...(k.crawl ? { crawl: true } : {}), ...(k.noisy ? { noisy: true } : {}), ...(k.opinion ? { opinion: true } : {}), ...(k.hands ? { hands: true } : {}), first: k.first, rows0: k.rows0, ...(k.checkpoint ? { checkpoint: k.checkpoint } : {}) } : null
    try { this.lab.store.set(`kept:${id}`, saved) } catch { /* said again at the next change */ }
  }
  /** Whether a job belongs to this conversation: started by it, or by a sub agent below it. */
  private jobOf(id: string, job: { sessionId?: string; decision?: { lead: { session?: string } } }): boolean {
    if (job.decision?.lead.session === id) return true
    const seen = new Set<string>()
    for (let at = job.sessionId; at && !seen.has(at); at = this.lab.store.session(at)?.parentId) { if (at === id) return true; seen.add(at) }
    return false
  }
  /**
   * Where the work stands now, from the record: the brief's approaches that run or wait and its next steps, and the
   * jobs that have not ended. `previous` is what was kept last: its plan stands in when no brief can be read (a
   * conversation opened again has not loaded its messages yet), and its jobs are named again with how they ended.
   */
  private checkpoint(s: LiveSession, previous?: GoalCheckpoint): GoalCheckpoint {
    const brief = latestBrief([...s.history, ...s.items])?.brief
    const line = (text: string) => text.replace(/\s+/g, " ").trim()
    const plan = brief ? [...brief.approaches.filter(a => a.state === "running" || a.state === "queued").map(a => line(a.name)), ...brief.next.map(line)].filter(Boolean) : previous?.plan ?? []
    let jobs = previous?.jobs ?? []
    try {
      if (existsSync(join(s.record.cwd, ".roguescientist-compute"))) {
        const before = new Set((previous?.jobs ?? []).map(j => j.split(" ")[0]!))
        jobs = new ComputeService().listJobs(s.record.cwd)
          .filter(job => this.jobOf(s.record.id, job) && (job.status === "queued" || job.status === "running" || job.status === "disconnected" || before.has(job.id)))
          .map(job => `${job.id} (${job.status})`)
      }
    } catch { /* the list kept last stands */ }
    return { plan, jobs }
  }
  /**
   * Rogue Scientist is closing. What was kept stays written: it is the person's standing instruction, and closing Rogue Scientist (to
   * update it, or by accident) is not taking it back. The next Rogue Scientist on this home takes it up again (restore).
   */
  dispose() { if (this.watch) clearInterval(this.watch); for (const k of kept.values()) if (k.timer) clearTimeout(k.timer); kept.clear() }

  /**
   * Take up again what an earlier Rogue Scientist kept working and did not end: a goal or a stretch with time left, whose
   * Rogue Scientist is gone. The agent is asked to go on at once, and told that its last turn was cut. Without this a goal
   * set for two hours ended, silently, the moment Rogue Scientist was restarted. Returns how many were taken up.
   */
  restore(now = Date.now()): number {
    let n = 0
    for (const r of this.lab.recentSessions(200)) {
      if (kept.has(r.id) || r.parentId || r.runId) continue
      let saved: KeptSaved | null = null
      try { saved = this.lab.store.get<KeptSaved | null>(`kept:${r.id}`, null) } catch { continue }
      if (!saved) continue
      const mine = this.lab.store.mark()
      // another Rogue Scientist that is running keeps it; one whose time is over is nothing to take up
      if (saved.owner && saved.owner !== mine && this.lab.store.live(saved.owner)) continue
      if (saved.until <= now + 30_000 || (saved.turns !== undefined && saved.turns <= 0)) { try { this.lab.store.set(`kept:${r.id}`, null) } catch { /* left as it is */ } continue }
      const s = this.lab.session(r.id)
      if (!s || s.record.status === "working" || s.record.status === "waiting") continue
      const score = bestScore(s.record.cwd), rows = scoreRows(s.record.cwd)
      if (saved.target && score && madeHere(score) !== undefined && reached(saved.target, madeHere(score)!, score.goal)) { try { this.lab.store.set(`kept:${r.id}`, null) } catch { /* left as it is */ } continue }
      const k: Kept = {
        ...(saved.objective ? { objective: saved.objective, ...(saved.target ? { target: saved.target } : {}), ...(saved.known !== undefined ? { known: saved.known } : {}), ...(saved.byAgent ? { byAgent: true } : {}) } : {}),
        since: saved.since, until: saved.until, turns: saved.turns ?? KEEP_LIMITS.turns, limited: saved.turns !== undefined, asked: saved.asked,
        best: score?.best ?? saved.best, goal: score?.goal ?? saved.goal, still: saved.still ?? 0, ...(saved.crawl ? { crawl: true } : {}), ...(saved.noisy ? { noisy: true } : {}), ...(saved.opinion ? { opinion: true } : {}), ...(saved.hands ? { hands: true } : {}),
        failed: 0, idle: 0, cut: 0, rows, first: saved.first ?? saved.best, rows0: saved.rows0 ?? rows,
        note: restartNote({ ...this.checkpoint(s, saved.checkpoint), ...cutBy(this.lab.store, r.id) }),
      }
      kept.set(r.id, k)
      this.ask(s, k)
      n++
    }
    if (n) this.onChange?.()
    return n
  }

  private ask(s: LiveSession, k: Kept) {
    k.asked++; k.turns--
    const text = keepText(k, bestScore(s.record.cwd))
    k.note = undefined
    void this.lab.send(s.record.id, text, { source: "collab", from: "Rogue Scientist" })
    // only the jobs that have not ended are kept from one turn to the next: one that ended is in the conversation by now
    if (k.objective) { const now = this.checkpoint(s); k.checkpoint = { plan: now.plan.length ? now.plan : k.checkpoint?.plan ?? [], jobs: now.jobs } }
    this.save(s.record.id)
    this.onChange?.()
  }

  /**
   * When an agent's turn failed on a usage limit: when to try again, from the reset times the agent itself reported
   * (src/providers/limits.ts), a minute after the first window that is used up starts afresh. Undefined when the
   * failure was not a usage limit.
   */
  private limitWait(s: LiveSession, error: string | undefined, now: number): { at: number; what?: string } | undefined {
    const l = this.lab.limits.get(s.record.provider)
    if (!l?.reached && !/usage limit|rate.?limit|limit (?:was |has been )?reached|quota|too many requests|\b429\b/i.test(error ?? "")) return undefined
    const ahead = (l?.windows ?? []).filter(w => w.resetsAt !== undefined && w.resetsAt > now)
    const full = ahead.filter(w => w.usedPercent >= 100)
    const at = (full.length ? full : ahead).map(w => w.resetsAt!).sort((a, b) => a - b)[0]
    return { at: at !== undefined ? at + 60_000 : now + KEEP_LIMIT_WAIT, what: l?.reached }
  }

  private turnEnded(s: LiveSession, end: TurnEnd) {
    const id = s.record.id, k = kept.get(id)
    if (!k) return
    const why = (end.error ?? "no reason given").replace(/\s+/g, " ").replace(/\.$/, "").slice(0, 200)
    if (end.reason === "cancelled") return this.stop(id, "the turn was stopped")
    // was this a turn Rogue Scientist asked for, or one that what Rogue Scientist said about the board, the judge or the person started?
    const opening = end.items.find(i => i.kind === "user")
    const ours = opening?.kind === "user" && opening.source === "collab" && opening.text.startsWith(KEEP_OPENING)
    // the person wrote to it: what it waited for has come, and it is kept at its goal as before
    if (k.waiting && opening?.kind === "user" && opening.source === "user") k.waiting = undefined
    const now = Date.now()
    let delay = this.wait
    k.rested = end.reason === "completed" && !end.items.some(i => i.kind === "tool")
    if (end.reason === "limit") {
      // Rogue Scientist stopped it (nothing came from the agent for long, or the turn's time ran out): the agent is told and goes on
      // The limit of tool calls in one turn is there for a model left alone with a loop. An agent kept at a goal
      // reaches it by working (24 calls, after nine minutes that took the score from 28.08 to 25.54, in a live run):
      // that is no fault, the turn simply goes on as the next one, and two of them in a row end nothing.
      if (/tool rounds/i.test(end.error ?? "")) k.note = "Your last turn reached the number of tool calls Rogue Scientist allows in one turn and ended there. Nothing is lost: go on from where you were."
      else {
        if (++k.cut >= 2) return this.stop(id, `two turns in a row were stopped at a limit (${why})`, "blocked")
        k.note = `Your last turn was stopped by Rogue Scientist: ${why}. A command that prints nothing for a long time can run in the background while you check on it.`
      }
    } else if (end.reason !== "completed") {
      const limit = this.limitWait(s, end.error, now)
      if (limit) {
        // a usage limit passes only when its window starts afresh, which can be hours away: waited out, not counted as a failure
        const what = `a usage limit is reached${limit.what ? ` (${limit.what})` : ""}`
        if (limit.at > k.until) return this.stop(id, `${what}, and it resets only at ${clockAt(limit.at - 60_000)}, after the time given`, "blocked")
        delay = limit.at - now
        k.note = "Your last turn failed because a usage limit was reached; it has reset now."
        this.lab.addNotice(id, "info", `${this.lab.providers.get(s.record.provider)?.name ?? "The agent"} says ${what}. Rogue Scientist asks it to go on at ${clockAt(limit.at)}, after the limit resets.`)
      } else {
        if (++k.failed >= 2) return this.stop(id, `two turns in a row failed (${why})`, "failed")
        delay = this.retry
        this.lab.addNotice(id, "info", `The turn failed. Rogue Scientist asks the agent to go on in ${span(delay)}; a second failure in a row ends it.`)
      }
    } else {
      k.failed = 0; k.cut = 0
      // did this turn log an attempt, and did it bring a better score?
      const score = bestScore(s.record.cwd), rows = scoreRowCount(s.record.cwd)
      const added = typeof rows === "number" && rows > (k.rows ?? 0)
      if (rows !== undefined) k.rows = rows ?? 0
      if (added || rows === undefined) k.idle = 0
      // with sub agents at work the attempts come from them: a turn of the one that leads without one is no idling
      else if (ours && !this.helping?.(id)) k.idle++
      if (score) {
        // The file measures another way than it did: the best of before is no number to hold this one against, in
        // either direction. What stands is taken as the start of the new measure, as with a goal turned round.
        const other = k.measure !== undefined && score.name !== undefined && k.measure !== score.name
        if (other) k.first = undefined
        // a goal taken up before anything was measured starts from the first score there is
        k.first ??= scoreStartOf(s.record.cwd)
        const better = k.best === undefined || k.goal !== score.goal || other || beats(score.best, k.best, score.goal)
        // a gain that covers next to nothing of the way still to go is not what a plateau is ended by
        const real = better && (k.best === undefined || k.goal !== score.goal || other || realGain(k.best, score.best, score.goal, k.target?.value ?? k.known, k.first, score.noise))
        const inNoise = better && !real && k.best !== undefined && score.noise !== undefined && Math.abs(score.best - k.best) <= score.noise
        k.best = score.best; k.goal = score.goal
        if (score.name !== undefined) k.measure = score.name
        if (better) k.idle = 0
        if (real) { k.still = 0; k.crawl = false; k.noisy = false; k.opinion = false; k.hands = false; k.doubted = false }
        else if (ours && added) { k.still++; if (better) { k.crawl = true; k.noisy = inNoise } }
        if (k.target && madeHere(score) !== undefined && reached(k.target, madeHere(score)!, score.goal)) return this.stop(id, `the goal is reached: the best score is ${precise(madeHere(score)!)}, and ${targetText(k.target, score.goal)} was asked for`, "completed")
        // where the agent leads, a score that stands still ends nothing: it is a fact the agent reads (roguescientist goal),
        // and the person asked that no count of Rogue Scientist's ends the work (2026-12-07)
        if (!this.agentLeads && k.still >= KEEP_STALL) return this.stop(id, `the best score (${precise(score.best)}) ${stillWords(k)} in ${turnsText(k.still)} in a row`, "completed")
      }
      // the agent says it cannot go on without the person: asked again, it would only say so again
      const last = end.items.findLast(i => i.kind === "assistant")
      const need = last?.kind === "assistant" ? last.text.replace(/```roguescientist[\s\S]*?(?:```|$)/g, "").trim().split("\n").findLast(l => l.trim())?.trim() : undefined
      // One that was never told it is kept at work (a goal set while its first turn ran) could not know that nobody
      // is there to answer: it ended that turn offering the person a submission to confirm, and the goal ended with
      // it after five minutes (a live run, 2026-12-07). It is told once, and a need it still has then stands.
      if (need && /^need from you:/i.test(need) && k.asked > 0) return this.waitsForPerson(id, k, atWord(need.replace(/^need from you:\s*/i, "").replace(/\.$/, "")))
      // The person told the agent to pause, in a message after the goal: sent on again, it would only say so again
      // (seen 2026-12-07: five turns of "the search remains paused as requested" before the idle count ended it).
      if (need && /^paused by you:/i.test(need)) return this.stop(id, `you asked the agent to pause (${atWord(need.replace(/^paused by you:\s*/i, "").replace(/\.$/, ""))})`, "completed")
      // The agent says the goal cannot be reached. Rogue Scientist does not take one model's word for that: another model is
      // asked about it first, and only when the agent says it again after that is it put to the person.
      if (k.objective && need && /^cannot be reached:/i.test(need)) {
        const claim = need.replace(/^cannot be reached:\s*/i, "").replace(/\.$/, "").slice(0, 240)
        if (k.doubted || !this.second) return this.stop(id, `the agent says the goal cannot be reached (${claim})${k.doubted ? ", and said so again after another model had looked at it" : ""}`, "question")
        k.claim = claim; k.idle = 0
      }
      if (k.idle >= KEEP_IDLE) return this.stop(id, `no attempt was logged in ${SCORE_FILE} in the last ${turnsText(k.idle)} it was asked for`, "completed")
    }
    if (now >= k.until) return this.stop(id, "the time is up", "completed")
    if (k.turns <= 0) return this.stop(id, "it has had the turns it was given", "completed")
    // it still waits for the person (this turn was begun by a path's report): not asked to go on
    if (k.waiting) { this.save(id); this.onChange?.(); return }
    if (k.timer) clearTimeout(k.timer)
    k.timer = setTimeout(() => {
      k.timer = undefined
      const now = this.lab.session(id)
      if (!now || kept.get(id) !== k) return
      // something else began a turn meanwhile (what Rogue Scientist said about the board, a message the person queued, helpers reporting): its end comes here again
      if (now.record.status === "working" || now.record.status === "waiting" || now.backlog.length) return
      // agents it asked for are at work, or waiting to be allowed: their report, or the end of the request, comes back as a turn
      if (this.helping?.(id)) {
        // With research paths at work its next turn begins when something happens: a path reports, fails, ends or
        // asks for compute, and compute that was given out and stands unused is said once (idleSaid). Asked to go
        // on beside them after every turn, it explored by itself and its paths were heard late (wake).
        if (Date.now() >= k.until) return this.stop(id, "the time is up", "completed")
        k.alone = false
        return
      }
      if (Date.now() >= k.until) return this.stop(id, "the time is up", "completed")
      // The last of its sub agents has ended: said once, as a fact of the tool. Each end was said when it happened,
      // but one by one, and the one that leads worked on alone with six models standing by (a live run, 2026-12-08).
      const brought = k.alone ? 0 : this.brought?.(id) ?? 0
      if (brought) { k.alone = true; k.note = [k.note, aloneText(brought)].filter(Boolean).join(" ") }
      // a plateau: another model is brought in, once for ideas and once for a turn at the work, before more of the same
      const claim = k.claim
      k.claim = undefined
      const level: SecondLevel | undefined = claim ? "opinion" : this.agentLeads ? undefined : k.still >= KEEP_HANDS && !k.hands ? "hands" : k.still >= KEEP_OPINION && !k.opinion ? "opinion" : undefined
      if (level && this.second) {
        const who = this.second(id, level, k.still, claim)
        if (claim) k.doubted = true
        if (who && claim) {
          k.help = { at: Date.now(), says: `${who} asked to check that the goal cannot be reached, as the agent says` }
          this.lab.addNotice(id, "info", `The agent says the goal cannot be reached. Rogue Scientist asked ${who} to check that; what it says goes to the agent, which then goes on or says so again.`)
          this.onChange?.()
          return
        }
        if (who) {
          k.opinion = true; if (level === "hands") k.hands = true
          k.help = { at: Date.now(), says: level === "opinion" ? `${who} asked for ideas: the best score ${stillWords(k).replace(/ \(.*$/, "")} in ${turnsText(k.still)}` : `${who} given a turn at the work itself: the best score ${stillWords(k).replace(/ \(.*$/, "")} in ${turnsText(k.still)}` }
          this.lab.addNotice(id, "info", level === "opinion"
            ? `The best score ${stillWords(k)} in ${turnsText(k.still)}. Rogue Scientist asked ${who} for ideas; what it says goes to the agent, which then goes on.`
            : `The best score ${stillWords(k)} in ${turnsText(k.still)}. Rogue Scientist gave ${who} a turn at the work itself; the agent goes on from what it reaches.`)
          this.onChange?.()
          return // its report starts the agent's next turn, and the end of that turn comes here again
        }
      }
      this.ask(now, k)
    }, delay)
    k.timer.unref?.()
  }
}
