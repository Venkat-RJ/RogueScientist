/**
 * Keeping an agent at work while nobody is there. An experiment takes many turns: try something, measure it, look,
 * try the next thing. An agent ends its turn after one or a few and waits for a person to say "go on". Kept working,
 * its next turn is begun by Rogue Scientist each time one ends, with one line (keepText), inside what was allowed: so much
 * time and so many turns. The goal is the person's (/goal) or the agent's own, set in its brief (goalOfBrief). It also ends by itself when the score of the experiment (the score file, src/board/score.ts) has not got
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
import { saysClosed, type Lab } from "../core/lab"
import { type LiveSession, type TurnEnd } from "../core/session-types"
import type { Store } from "../store/db"
import type { AttentionKind } from "../core/types"
import { stretchSince } from "../core/stretch"
import { OWN_START, SCORE_FILE, MANAGER_TITLE } from "../core/name"
import { BROUGHT_IN, SAID_CANNOT, SAID_FINISHED, TURN_BEGINS } from "../core/handoff"
import { beats, noiseOf } from "./score"
import { latestBrief } from "../core/blocks"
import { clockAt, precise, preciseAll, span } from "../core/format"
import { ComputeService } from "../compute/service"
import { readsMachines } from "../compute/share"
import { judgeFor, judged, judgedHolds, readScoreFile, scoreMark, type Judged } from "./judge"
import { rowHash } from "./row-identity"
import { paceWords } from "./pace"
import { KEEP_HANDS, KEEP_IDLE, KEEP_LIMITS, KEEP_LIMIT_WAIT, KEEP_OPINION, KEEP_STALL, KEEP_TRIES, NO_END, endless, realGain, scoreStart, scoreStartOf, stillWords, type SecondLevel } from "./plateau"
import { atWord, hardly } from "./stood"
import { ENDED, GOAL_CLEAR, bestScore, madeHere, parseGoal, reached, scoreRowCount, scoreRows, targetText, untilOf, type Goal, type Target } from "./goal"

export const KEEP_OPENING = "Rogue Scientist keeps you working"
/**
 * What an agent is told when a later Rogue Scientist takes its goal up again: whether its turn was cut, which of the
 * agents it had asked for ended with the closing, and where the work stood. With no word of its own turn (`own`)
 * it is said as cut, which is what a goal that is kept nearly always is.
 */
export function restartNote(c?: GoalCheckpoint): string {
  const cut = c?.cut ?? [], started = c?.started ?? [], went = c?.went ?? []
  return [
    c?.own === false
      ? "Rogue Scientist was closed and opened again. Your last turn had ended before it closed."
      : "Rogue Scientist was closed and opened again while you were working, and your last turn ended with it: a command that was running then may not have finished, so look at what is there before you go on.",
    cut.length ? `${cut.length === 1 ? "One of the agents you had asked for was working when it closed and ended with it. It is not at work now" : `${cut.length} of the agents you had asked for were working when it closed and ended with it. None of them is at work now`}: ${cut.join(", ")}.` : "",
    went.length ? `${went.length === 1 ? "A research path of yours was at work when it closed, and goes on" : `${went.length} research paths of yours were at work when it closed, and go on`} where ${went.length === 1 ? "it was" : "they were"}, for the minutes ${went.length === 1 ? "it" : "each"} had left: ${went.join(", ")}.` : "",
    // what Rogue Scientist started of itself is said as that: a survey cut by the closing was told to the one that
    // leads as "one of the agents you had asked for ... prior-work" (a live run, 2026-12-15)
    started.length ? `Rogue Scientist had started ${started.length === 1 ? started[0] : `${started.slice(0, -1).join(", ")} and ${started.at(-1)}`} itself: ${started.length === 1 ? "it was" : "they were"} at work when it closed and ended with it.` : "",
    c?.survey ? "The literature survey you asked for was at work when it closed: it starts again, on what its record holds." : "",
    c?.jobs.length ? `Jobs of this work that had not ended when Rogue Scientist closed, and how each stands now: ${c.jobs.join(", ")}. Look at each (roguescientist compute status ID) before you start one like it again.` : "",
    c?.plan.length ? `What your brief said was running or next: ${c.plan.join(" · ")}.` : "",
  ].filter(Boolean).join(" ")
}
/**
 * The jobs a restart names to the one that leads: those of its work that have not ended, and those named last time
 * with how they ended. Where a compute manager gives the machines out (`managed`), only the jobs it started itself:
 * a path that goes on has its own jobs in hand, and the one that leads reads nothing of machines (readsMachines).
 */
export function jobsToTell<J extends { id: string; status: string; sessionId?: string }>(jobs: J[], lead: string, managed: boolean, before: Set<string>, theirs: (job: J) => boolean): string[] {
  return jobs
    .filter(job => (managed ? job.sessionId === lead : theirs(job)) && (job.status === "queued" || job.status === "running" || job.status === "disconnected" || before.has(job.id)))
    .map(job => `${job.id} (${job.status})`)
}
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
  /**
   * What those rows said, as one mark (scoreMark in judge.ts): whether the file still begins with the rows the goal
   * began with. Their count alone took three new rows for the three that were there before (a review, 2026-12-16).
   */
  rows0h?: string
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
  /**
   * The score the person named is reached by this row of the score file, and the judge set for the directory has
   * not confirmed it: the goal is not ended on the row's own number, and the agent is not asked to go on meanwhile.
   */
  judging?: number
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
  /** The agent said the goal cannot be reached: its reason, until another model has been asked about it; and that the report of the one asked has begun a turn of the agent. */
  claim?: string; doubted?: boolean
  /** What stands in `claim` is that the work is finished, and its reason; and that the report of the model asked to look at the record has begun a turn of the agent. */
  finished?: boolean; looked?: boolean
  /**
   * A model was asked to check a claim of this kind (`who`), and its report has not begun a turn of the agent yet.
   * Until 2026-12-16 `looked` and `doubted` were set when the model was asked: an agent that said "Finished:" again
   * while it was still at work, in answer to a question about how the work stands, ended the goal "after another
   * model had looked at the record", and the model was stopped with nothing said (a review). `said`: that the goal
   * stays open for it was said. Not saved: after a restart no check is taken as made.
   */
  checking?: { finished: boolean; who: string; said?: boolean }
  /** The claim in `claim` was said to wait for the research paths at work: said once for each claim. */
  held?: boolean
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
export interface GoalCheckpoint { plan: string[]; jobs: string[]; /** Read when the goal is taken up again, kept nowhere (cutBy): the sub agents the closing ended, and whether it ended the conversation's own turn. */ cut?: string[]; own?: boolean; /** What Rogue Scientist had started of itself and the closing ended: the survey, a view. */ started?: string[]; /** The research paths that went on after the restart, for the minutes each had left (Helpers.resume). */ went?: string[]; /** The literature survey it asked for was cut by the closing, and is started again. */ survey?: boolean }
/**
 * What the closing of Rogue Scientist ended for a conversation that leads: its own turn (`own`), and the sub
 * agents that were working (`cut`, by name, in the order they were started). A research path at work goes on after
 * the restart, for the minutes it had left (`went`, Helpers.resume, since 2026-12-15); before that it ended with
 * Rogue Scientist, unlike a job. In a live run (2026-12-12) the one that led waited for four paths
 * when Rogue Scientist was closed: it was told that its last turn had ended with the closing, which had ended three
 * minutes before, and of the four paths only that its brief named them as running. It found out with commands of
 * its own that none was at work.
 *
 * Read from the notice a cut conversation is given (saysClosed in core/lab.ts). Its own turn was cut where that
 * notice ends its conversation. A sub agent was cut by this closing where that notice is its last entry
 * and is later than the last thing said to the one that leads: after an earlier closing it was told and has had a
 * turn since, so a path it left where that closing cut it is not named a second time.
 */
export function cutBy(store: Store, leadId: string): { cut: string[]; own: boolean; started?: string[]; survey?: boolean } {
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
      // the compute manager is nothing of the one that leads: a restart said "Rogue Scientist had started the view of
      // compute-manager itself", and a new manager is there at the next ask (a live run, 2026-12-18)
      if (r.parentId !== leadId || r.title === MANAGER_TITLE) continue
      const last = store.lastItems(r.id, 1)[0]
      if (last?.kind === "notice" && saysClosed(last.text) && last.ts > said) out.push({ name: r.title.replace(/^↳\s*/, "").split(" · ")[0]!.trim(), at: r.createdAt, byItself: OWN_START.test(r.title) })
    }
    const names = (byItself: boolean) => out.filter(x => x.byItself === byItself).sort((a, b) => a.at - b.at).map(x => x.name).filter(Boolean)
    // the views are Rogue Scientist's own and are named as what they are; the survey the agent asked for is started
    // again where it was cut (src/boot.ts), and is said as that
    const mine = names(true), survey = mine.includes("prior-work")
    const started = mine.filter(name => name !== "prior-work").map(name => `the view of ${name.replace(/^(?:fresh-mind|think)-?/, "") || "another model"}`)
    return { cut: names(false), own, ...(started.length ? { started } : {}), ...(survey ? { survey: true } : {}) }
  } catch { return { cut: [], own: true } }
}
export interface KeptSaved { checkpoint?: GoalCheckpoint; /** It waits for the person, and for what (Kept.waiting): a goal taken up again still waits. */ waiting?: string; since: number; until: number; /** A score that stands still for KEEP_STALL turns ends it (not where the agent leads). */ stalls?: boolean; turns?: number; asked: number; best?: number; goal?: "min" | "max"; owner?: string; objective?: string; target?: Target; known?: number; byAgent?: boolean; still?: number; crawl?: boolean; noisy?: boolean; opinion?: boolean; hands?: boolean; first?: number; rows0?: number; rows0h?: string }

/** The one that keeps them working, where there is an interface (src/boot.ts makes it). */
export const keeping: { keeper?: Keeper } = {}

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
export const KEEP_TOGETHER = "Run independent variants together with roguescientist compute batch. How many fit your share is yours to decide each time."

/**
 * What the agent is told when a turn of its has ended and it is still kept at work: one line, that it was Rogue Scientist
 * that began this turn and until when. What to do next, how wide to search and on which machine is not said: the
 * agent knows the work, was told at its start how a goal is kept (LAB_HINT, src/core/blocks.ts), and asks for
 * how the goal stands when it wants it (roguescientist goal). The person's rule: Rogue Scientist is the tool and the lead
 * is the AI (2026-12-07). Until then this message carried the score, the time, the machines and advice at every turn's end.
 *
 * Two things are still said, because nothing else would say them. A goal the person typed (/goal) reaches the agent
 * here the first time: it is their request. And why the last turn did not end by itself (`note`): a turn Rogue Scientist
 * cut, or one that ended with Rogue Scientist being closed, is a fact about the tool that the agent cannot see.
 */
/** What the one that leads is told when it is asked to go on while its research paths are at work: how to wait for them.
 *  Until 2026-12-15 it said that each report of a path begins a turn, which none had done since 2026-12-09
 *  (src/collab/reports.ts): what begins one is said as it is everywhere else (TURN_BEGINS). */
export const besideText = (paths: number) => `${paths === 1 ? "1 research path is" : `${precise(paths)} research paths are`} at work beside you. What they report while they work is kept in the record and begins no turn (roguescientist paths, roguescientist path NAME): a turn of yours begins when ${TURN_BEGINS}, and a turn in which you run nothing waits for the next one.`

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
    const ends = endless(k.until) ? (score1 ? `Go on until ${score1}: no time limit is set.` : "No time limit is set.") : `Go on until ${clockAt(k.until)}${score1 ? ` or until ${score1}` : ""}.`
    return `${KEEP_OPENING}: the person set a goal and is away. The goal the person set: ${k.objective}${/[.!?]$/.test(k.objective) ? "" : "."} ${ends}${note} ${ask}`
  }
  return `${KEEP_OPENING}: your turn ended, and ${k.objective ? "the goal is open" : "you are kept at work"}${endless(k.until) ? ", with no time limit" : ` until ${clockAt(k.until)}`}.${note} ${ask}`
}

/**
 * Whether the score a person named to stop at is reached, and by which row: the best that was made here. Where a
 * judge is set for the directory (src/board/judge.ts), `judge` says whether it printed the same number for that
 * very row. The judge is the measure that counts, and a row's own number then ends nothing: a goal of 0.90 ended
 * as reached on a row that said 0.95, the judge printed 0.70 a moment later, the best went back to 0.70 and the
 * goal stayed ended (an outside review, 2026-12-15). The keeper read the row at the end of the turn, and the judge
 * begins there. Undefined where the score is not reached.
 */
export function targetMet(cwd: string, target: Target): { score: number; goal: "min" | "max"; n: number; judge?: boolean } | undefined {
  const read = readScoreFile(cwd), row = read?.own
  if (!read?.goal || !row || !reached(target, row.score, read.goal)) return undefined
  const setting = judgeFor(cwd), met = { score: row.score, goal: read.goal, n: row.n }
  if (!setting) return met
  const j = judged.get(cwd)
  // No verdict on this very row, or one of files that hold something else now: the judge has not confirmed it.
  // Asked here, where a verdict is about to end a goal or keep one from being taken up, and not at every look.
  if (!j || j.same !== true || j.value === undefined || j.command !== setting.command || j.n !== row.n || j.hash !== rowHash(row.row) || !judgedHolds(cwd, j)) return { ...met, judge: false }
  // The judge's own number is what reaches the score. That it is the row's number within the decimals the judge
  // wrote says the row is no wrong claim, and no more: a row of 0.9004 with a judge that printed 0.9000 ended a goal
  // of "above 0.90" (a review, 2026-12-16). Not reached by the judge's number, it is not reached, and the work goes on.
  return reached(target, j.value, read.goal) ? { ...met, judge: true } : undefined
}
/**
 * The judge confirmed the row that reaches the score by its own number, and the judge's number does not reach it:
 * said to the agent once, with the next request to go on. Its row says the score is reached, and nothing else
 * tells it why the goal is still open.
 */
export function judgeShort(cwd: string, target: Target, j: Judged | undefined): string | undefined {
  const read = readScoreFile(cwd), row = read?.own
  if (!j || !read?.goal || !row || j.same !== true || j.value === undefined || j.n !== row.n || j.hash !== rowHash(row.row)) return undefined
  if (!reached(target, row.score, read.goal) || reached(target, j.value, read.goal)) return undefined
  return `The judge printed ${j.text} for row ${precise(j.n)}, which says ${precise(row.score)}. The judge's number is the one that counts, and it is not ${targetText(target, read.goal)}: the goal is still open.`
}
/**
 * Whether a goal that was saved is still to be taken up: time is left, turns are left, and the score it names is
 * not reached. One answer for the keeper that takes the goal up again (Keeper.restore) and for the research paths
 * that go on under it (Helpers.resume in src/collab/helpers.ts). Each asked in its own words, and a path was started
 * again under a goal whose score had been reached while Rogue Scientist was closed: the keeper dropped the goal a
 * moment later, and the path worked on for nobody (an outside review, 2026-12-15).
 */
export function savedOpen(saved: Pick<KeptSaved, "until" | "turns" | "target"> | null | undefined, cwd: string, now: number): boolean {
  if (!saved || !(saved.until > now + 60_000) || (saved.turns !== undefined && saved.turns <= 0)) return false
  const met = saved.target ? targetMet(cwd, saved.target) : undefined
  return !(met && met.judge !== false)
}
/** The goal as reached, in the words its end is said with. */
/** How a goal ended: its score was reached, the person ended it (their stop, /goal clear, a pause they asked for), or anything else (its time, the agent's word, a fault). */
export type GoalEnd = "reached" | "ended" | "person"
const reachedSaid = (t: Target, met: NonNullable<ReturnType<typeof targetMet>>) =>
  `the goal is reached: the best score is ${precise(met.score)}, and ${targetText(t, met.goal)} was asked for${met.judge ? `; the judge printed the same for row ${precise(met.n)}` : ""}`
/** How what a goal waits for begins where it is the judge's word (Keeper.heldForJudge). */
const JUDGE_WAITS = "the judge's word on row "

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
  if (GOAL_CLEAR.test(text)) { if (k) keeper.stop(id, "you ended it", undefined, "person"); else lab.addNotice(id, "info", "No goal is set."); return {} }
  const goal = parseGoal(text)
  if (!goal) return { error: "Write what should be reached after /goal, for example: /goal get the score below 805 in 30m" }
  const until = goal.until ? untilOf(goal.until, now, goal.tomorrow) : undefined
  const refused = keeper.start(id, { minutes: goal.minutes, turns: goal.turns, ...(until ? { until } : {}) }, now, { objective: goal.objective, ...(goal.target ? { target: goal.target } : {}) })
  return refused ? { error: refused } : { set: goal }
}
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
   * Brings another model in on a plateau (src/collab/second.ts): for ideas, or for a turn at the work itself. Returns
   * the name of who was brought in, or nothing when nobody could be: then the agent is asked to go on as before.
   */
  second?: (id: string, level: SecondLevel, still: number, claim?: string, tries?: number, /** `claim` is that the work is finished. */ finished?: boolean) => string | undefined
  /** Whether the model last brought in for this conversation answered anything (src/collab/helpers.ts): undefined while none has ended. */
  answered?: (id: string) => boolean | undefined
  /** Whether the model last brought in for this conversation is still at work, or its report has not been read by the agent to the end of a turn (src/collab/helpers.ts). */
  checkOut?: (id: string) => boolean
  /** The research paths of this conversation that went on after Rogue Scientist was closed and opened again (Helpers.resume). */
  resumed?: (id: string) => string[]
  /**
   * Runs the judge of this conversation's directory on a row of its score file (src/boot.ts), and tells judgedNow
   * what came of it. False where the judge does not run by itself: the conversation is not allowed everything.
   */
  judge?: (id: string, n: number) => boolean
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
  start(id: string, limits: { minutes?: number; turns: number; /** When the time the person named is up, where they named a time of day or a time counted from their message. */ until?: number }, now = Date.now(), goal?: { objective: string; target?: Target; known?: number; /** The agent set it, in its brief. */ byAgent?: boolean; /** Its next turn is begun by something else now (a request of its own that is being answered). */ quiet?: boolean }): string | undefined {
    const s = this.lab.session(id)
    if (!s) return "That conversation is not open."
    if (s.record.parentId || s.record.runId) return "A helper and a step of a collaboration are run by what asked for them."
    const score = bestScore(s.record.cwd)
    // a row the judge has not confirmed has reached nothing yet: the goal begins, and the judge is asked at the turn's end
    const met = goal?.target ? targetMet(s.record.cwd, goal.target) : undefined
    if (met && met.judge !== false) return `That is reached already: the best score is ${precise(met.score)}. Name a score that is still ahead.`
    // A goal put in the place of one that is open is the same work under other words: when it began, the score it
    // began at and the rows there were then stay. Begun anew, a goal reworded 11 hours into a run read "open for
    // 12m", took a gain made two minutes after the rewording as the measure of all gains, and so said a plateau of
    // 12 minutes and asked a fresh mind for it (a live run, 2026-12-09).
    const before = goal ? kept.get(id) : undefined, same = before?.objective ? before : undefined
    this.clear(id)
    const rows = scoreRows(s.record.cwd)
    const k: Kept = { ...(goal ? { objective: goal.objective, ...(goal.target ? { target: goal.target } : {}), ...(goal.known !== undefined ? { known: goal.known } : {}), ...(goal.byAgent ? { byAgent: true } : {}) } : {}), since: same?.since ?? now, until: limits.until ?? (limits.minutes && Number.isFinite(limits.minutes) ? now + limits.minutes * 60_000 : NO_END), turns: limits.turns, limited: Number.isFinite(limits.turns), asked: 0, best: score?.best, goal: score?.goal, still: 0, failed: 0, idle: 0, cut: 0, rows, first: same?.first ?? score?.best, rows0: same?.rows0 ?? rows, ...(() => { const h = same ? same.rows0h : scoreMark(s.record.cwd, rows ?? 0); return h ? { rows0h: h } : {} })(),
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
   * started. After that turn nothing asks it to go on while paths are at work: its next
   * turn begins when one of them fails or ends. Asked to go on beside them after every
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
   * The score asked for is reached by a row the judge has not confirmed. The judge is run on that row, and until
   * it has printed its number the goal is neither ended nor is the agent asked to go on. Where the judge does not
   * run by itself, that is said to the person and the goal waits for it.
   */
  private judgeFirst(s: LiveSession, k: Kept, met: NonNullable<ReturnType<typeof targetMet>>) {
    const id = s.record.id
    if (k.timer) { clearTimeout(k.timer); k.timer = undefined }
    k.judging = met.n
    if (this.judge?.(id, met.n)) { this.save(id); this.onChange?.(); return }
    this.heldForJudge(id, k, met, "the judge does not run by itself in a conversation that is not allowed everything: run it from the commands")
  }
  /**
   * The judge has run for this conversation's directory (by itself, at the keeper's asking, or by the person): what
   * that means for a goal that waits for it. The same number for the row that reaches the score ends the goal as
   * reached. A row that no longer counts (the judge printed another number, or it was taken back) reaches nothing,
   * and the work goes on. No verdict leaves the goal open and waiting, and says so.
   */
  judgedNow(id: string, j: Judged | undefined) {
    const k = kept.get(id), s = this.lab.session(id)
    if (!k?.target || !s || k.judging === undefined) return
    const was = k.judging, met = targetMet(s.record.cwd, k.target)
    if (met && met.judge !== false) return this.reached(id, reachedSaid(k.target, met))
    if (!met) {
      k.judging = undefined
      if (k.waiting?.startsWith(JUDGE_WAITS)) k.waiting = undefined
      // the row says the score is reached and the judge's number does not reach it: the agent is told why it goes on
      const short = judgeShort(s.record.cwd, k.target, j)
      if (short) k.note = [k.note, short].filter(Boolean).join(" ")
      this.save(id)
      return this.goOn(id)
    }
    if (j && j.n === met.n && j.failed) return this.heldForJudge(id, k, met, `the judge gave no verdict: ${j.failed}`, false)
    // it judged another row (the best, where that one is from outside), or the row that reaches the score is another now
    if ((j && j.n !== met.n) || met.n !== was) return this.judgeFirst(s, k, met)
    this.heldForJudge(id, k, met, "the judge gave no verdict on that row")
  }
  /** The goal waits for the judge's word on a row, and the person is told once: in the conversation, and in the Inbox where nothing else said it there. */
  private heldForJudge(id: string, k: Kept, met: NonNullable<ReturnType<typeof targetMet>>, why: string, inbox = true) {
    if (k.timer) { clearTimeout(k.timer); k.timer = undefined }
    const need = `${JUDGE_WAITS}${precise(met.n)}`, said = k.waiting === need
    k.judging = met.n; k.waiting = need
    this.save(id)
    if (!said) {
      const text = `The best score, ${precise(met.score)}, is ${targetText(k.target!, met.goal)}, as was asked for, and the judge has not confirmed row ${precise(met.n)} of ${SCORE_FILE}: ${why}. The goal stays open, and Rogue Scientist does not ask this agent to go on. It ends as reached when the judge prints the same number for that row.`
      this.lab.addNotice(id, "info", text)
      if (inbox) this.lab.raise({ sessionId: id, kind: "question", title: `${this.lab.session(id)?.record.title ?? "A conversation"}: the judge has not confirmed the score asked for`, detail: text })
    }
    this.onChange?.()
  }
  /** Ask it to go on in a moment, where nothing else has begun a turn by then: after the judge, which is no turn of its own. */
  private goOn(id: string) {
    const k = kept.get(id)
    if (!k) return
    if (k.timer) clearTimeout(k.timer)
    k.timer = setTimeout(() => {
      k.timer = undefined
      const s = this.lab.session(id)
      if (!s || kept.get(id) !== k || s.record.status === "working" || s.record.status === "waiting" || s.backlog.length) return
      if (Date.now() >= k.until) return this.stop(id, "the time is up", "completed")
      if (k.turns <= 0) return this.stop(id, "it has had the turns it was given", "completed")
      this.wake(id)
    }, this.wait)
    k.timer.unref?.()
  }
  /**
   * End it, and say why in the conversation. `inbox`: it ended on its own, while the person may be away, so it is
   * also written to the Inbox, as this kind.
   */
  stop(id: string, why: string, inbox?: AttentionKind, how: GoalEnd = "ended") {
    const k = kept.get(id)
    if (!k) return
    this.clear(id)
    const s = this.lab.session(id)
    const account = s ? accountOf(k, stretchSince(s.items, k.since, s.record.cwd), bestScore(s.record.cwd), scoreRows(s.record.cwd)) : ""
    const said = `${ENDED}${why}. It was asked to go on ${k.asked === 1 ? "once" : `${precise(k.asked)} times`} in ${span(Date.now() - k.since)}${account ? `: ${account}` : ""}.`
    this.lab.addNotice(id, "info", said)
    if (inbox) this.lab.raise({ sessionId: id, kind: inbox, title: `${this.lab.session(id)?.record.title ?? "A conversation"}: no longer kept working`, detail: said })
    this.onChange?.()
    try { this.onEnded?.(id, how) } catch { /* the goal has ended all the same */ }
  }
  /**
   * What works for a goal is ended when the goal ends, however it ends: set where the sub agents and the jobs are
   * known (src/boot.ts). The person decided it for a goal that is reached, after a run in which ten jobs of a path
   * ran on and two paths started with the goal reached (Kaggle Titanic, 2026-12-15), and then for every other end.
   * A goal that is replaced by another (start) has not ended, and Rogue Scientist closing ends no goal (dispose).
   */
  onEnded?: (id: string, how: GoalEnd) => void
  /** The score the person named is reached: the goal ends, and with it what was at work for it. */
  private reached(id: string, why: string) { this.stop(id, why, "completed", "reached") }
  private clear(id: string) { const k = kept.get(id); if (k?.timer) clearTimeout(k.timer); kept.delete(id); this.save(id) }
  /** Written where `roguescientist status` in another terminal can read it; nothing when it is not kept any more. */
  private save(id: string) {
    const k = kept.get(id)
    const saved: KeptSaved | null = k ? { since: k.since, until: k.until, ...(this.agentLeads ? {} : { stalls: true }), ...(k.limited ? { turns: k.turns } : {}), asked: k.asked, best: k.best, goal: k.goal, owner: this.lab.store.mark(), ...(k.waiting ? { waiting: k.waiting } : {}), ...(k.objective ? { objective: k.objective } : {}), ...(k.target ? { target: k.target } : {}), ...(k.known !== undefined ? { known: k.known } : {}), ...(k.byAgent ? { byAgent: true } : {}), still: k.still, ...(k.crawl ? { crawl: true } : {}), ...(k.noisy ? { noisy: true } : {}), ...(k.opinion ? { opinion: true } : {}), ...(k.hands ? { hands: true } : {}), first: k.first, rows0: k.rows0, ...(k.rows0h ? { rows0h: k.rows0h } : {}), ...(k.checkpoint ? { checkpoint: k.checkpoint } : {}) } : null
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
        jobs = jobsToTell(new ComputeService().listJobs(s.record.cwd), s.record.id, !readsMachines(this.lab.store, s.record.id), before, job => this.jobOf(s.record.id, job))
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
    // Every conversation a goal was saved for, however many were opened since: read from the latest 200, a goal
    // behind them was never taken up, while its research paths, looked for among all, were started again.
    let saves: string[]
    try { saves = this.lab.store.keys("kept:").map(key => key.slice("kept:".length)) } catch { saves = this.lab.recentSessions(200).map(r => r.id) }
    for (const sid of saves) {
      let r: ReturnType<Store["session"]>
      try { r = this.lab.store.session(sid) } catch { continue }
      if (!r || kept.has(r.id) || r.parentId || r.runId) continue
      let saved: KeptSaved | null = null
      try { saved = this.lab.store.get<KeptSaved | null>(`kept:${r.id}`, null) } catch { continue }
      if (!saved) continue
      const mine = this.lab.store.mark()
      // another Rogue Scientist that is running keeps it; one whose time is over, or whose score was reached while
      // Rogue Scientist was closed, is nothing to take up (savedOpen: a row the judge has not confirmed reached nothing yet)
      if (saved.owner && saved.owner !== mine && this.lab.store.live(saved.owner)) continue
      if (!savedOpen(saved, r.cwd, now)) { try { this.lab.store.set(`kept:${r.id}`, null) } catch { /* left as it is */ } continue }
      const s = this.lab.session(r.id)
      if (!s || s.record.status === "working" || s.record.status === "waiting") continue
      const score = bestScore(s.record.cwd), rows = scoreRows(s.record.cwd)
      const k: Kept = {
        ...(saved.objective ? { objective: saved.objective, ...(saved.target ? { target: saved.target } : {}), ...(saved.known !== undefined ? { known: saved.known } : {}), ...(saved.byAgent ? { byAgent: true } : {}) } : {}),
        since: saved.since, until: saved.until, turns: saved.turns ?? KEEP_LIMITS.turns, limited: saved.turns !== undefined, asked: saved.asked,
        best: score?.best ?? saved.best, goal: score?.goal ?? saved.goal, still: saved.still ?? 0, ...(saved.crawl ? { crawl: true } : {}), ...(saved.noisy ? { noisy: true } : {}), ...(saved.opinion ? { opinion: true } : {}), ...(saved.hands ? { hands: true } : {}),
        failed: 0, idle: 0, cut: 0, rows, first: saved.first ?? saved.best, rows0: saved.rows0 ?? rows, ...(() => { const h = saved.rows0 === undefined ? scoreMark(r.cwd, rows ?? 0) : saved.rows0h; return h ? { rows0h: h } : {} })(), ...(saved.waiting ? { waiting: saved.waiting } : {}),
        note: (() => { const c = cutBy(this.lab.store, r.id), went = this.resumed?.(r.id) ?? []; return restartNote({ ...this.checkpoint(s, saved.checkpoint), ...c, cut: c.cut.filter(n => !went.includes(n)), ...(went.length ? { went } : {}) }) })(),
      }
      kept.set(r.id, k)
      // It waited for the person when Rogue Scientist was closed, and waits still: asked to go on, it would only
      // say again what it needs. What it waits for is in the conversation and in the Inbox already.
      if (k.waiting) this.save(r.id); else this.ask(s, k)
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
   * (src/core/limits.ts), a minute after the first window that is used up starts afresh. Undefined when the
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
    if (end.reason === "cancelled") return this.stop(id, "the turn was stopped", undefined, "person")
    // was this a turn Rogue Scientist asked for, or one that what Rogue Scientist said about the board, the judge or the person started?
    const opening = end.items.find(i => i.kind === "user")
    const ours = opening?.kind === "user" && opening.source === "collab" && opening.text.startsWith(KEEP_OPENING)
    // the person wrote to it: what it waited for has come, and it is kept at its goal as before
    if (k.waiting && opening?.kind === "user" && opening.source === "user") k.waiting = undefined
    // The report of the model asked to check a claim began this turn: only now has the agent been given it. A turn
    // that began before it, or by anything else, leaves the check out.
    if (k.checking && opening?.kind === "user" && opening.source === "collab" && opening.text.startsWith(BROUGHT_IN + (k.checking.finished ? SAID_FINISHED : SAID_CANNOT))) {
      if (k.checking.finished) k.looked = true; else k.doubted = true
      k.checking = undefined
    }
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
        if (real) { k.still = 0; k.crawl = false; k.noisy = false; k.opinion = false; k.hands = false; k.doubted = false; k.looked = false; k.checking = undefined }
        else if (ours && added) { k.still++; if (better) { k.crawl = true; k.noisy = inNoise } }
        const met = k.target ? targetMet(s.record.cwd, k.target) : undefined
        if (met && met.judge !== false) return this.reached(id, reachedSaid(k.target!, met))
        // reached by a row the judge has not confirmed: the judge's word ends the goal, and the row's does not
        if (met) return this.judgeFirst(s, k, met)
        if (k.judging !== undefined) { k.judging = undefined; if (k.waiting?.startsWith(JUDGE_WAITS)) k.waiting = undefined }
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
      if (need && /^paused by you:/i.test(need)) return this.stop(id, `you asked the agent to pause (${atWord(need.replace(/^paused by you:\s*/i, "").replace(/\.$/, ""))})`, "completed", "person")
      // The agent says the goal cannot be reached. Rogue Scientist does not take one model's word for that: another model is
      // asked about it first, and only when the agent says it again after that is it put to the person.
      // What is said of the other model is what it did: a look that came back with nothing is said as that.
      const after = (what: string) => this.answered?.(id) === false ? `, and said so again after the model asked to ${what} gave no answer` : `, and said so again after another model had ${what === "check it" ? "looked at it" : "looked at the record"}`
      // The same claim said again while the model asked to check it has not been heard: it ends nothing and nobody
      // is asked a second time, and that is said once. Where that model ended with nothing sent back (the person
      // stopped it), the check is forgotten and the claim is put to a model anew.
      const out = (finished: boolean) => {
        const c = k.checking
        if (!c || c.finished !== finished) return false
        if (this.checkOut && !this.checkOut(id)) { k.checking = undefined; return false }
        if (!c.said) {
          c.said = true
          this.lab.addNotice(id, "info", `The agent says again that ${finished ? "the work is finished" : "the goal cannot be reached"}. ${c.who}, asked to ${finished ? "look at the record" : "check that"}, has not answered yet: the goal stays open, and what it says goes to the agent first.`)
        }
        k.idle = 0
        return true
      }
      const cannot = !!k.objective && !!need && /^cannot be reached:/i.test(need)
      if (cannot) {
        const claim = need!.replace(/^cannot be reached:\s*/i, "").replace(/\.$/, "").slice(0, 240)
        if (k.doubted || !this.second) return this.stop(id, `the agent says the goal cannot be reached (${claim})${k.doubted ? after("check it") : ""}`, "question")
        if (!out(false)) { k.claim = claim; k.finished = false; k.idle = 0 }
      }
      // The agent says the work is finished. Until 2026-12-15 it had no word for that: a goal with no target and no
      // time stayed open until the person ended it, and an agent that was done could only say "Cannot be reached:"
      // (a night on a benchmark task) or go on (a run on a simple task: its best after 8 minutes, 20 more of work
      // for a gain at the edge of the noise). It is the agent's word and no count of Rogue Scientist's. As with
      // "cannot be reached", one model's word is not taken: another looks at the record first, and the line said
      // again after that ends the goal. Where the person named a target, that is what ends it, and this line does not.
      else if (!k.target && need && /^finished:/i.test(need)) {
        const claim = need.replace(/^finished:\s*/i, "").replace(/\.$/, "").slice(0, 240)
        if (k.looked || !this.second) return this.stop(id, `the agent says the work is finished (${claim})${k.looked ? after("look at the record") : ""}`, "completed")
        if (!out(true)) { k.claim = claim; k.finished = true; k.idle = 0 }
      }
      // it said so in an earlier turn and ends this one with other words: what it no longer says is put to nobody
      else if (k.claim !== undefined) { k.claim = undefined; k.finished = false; k.held = false }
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
        // With research paths at work its next turn begins when something happens: a path fails or ends, the best
        // makes a real gain or has hardly moved. Asked to go on beside them after every turn, it explored by itself
        // and its paths were heard late (wake).
        if (Date.now() >= k.until) return this.stop(id, "the time is up", "completed")
        k.alone = false
        // Another model is brought in for one request at a time, and the paths are that request: a claim made while
        // they work is put to another model when they have ended, if the agent still makes it then. That is said,
        // once, so that the wait is not read as the claim being lost.
        if (k.claim !== undefined && !k.held) {
          k.held = true
          const n = this.paths?.(id) ?? 0, paths = n ? `${n} research ${n === 1 ? "path is" : "paths are"}` : "Its sub agents are"
          this.lab.addNotice(id, "info", `The agent says ${k.finished ? "the work is finished" : "the goal cannot be reached"}. ${paths} still at work: another model is asked to ${k.finished ? "look at the record" : "check that"} when they have ended, if the agent still says so then.`)
          this.onChange?.()
        }
        return
      }
      if (Date.now() >= k.until) return this.stop(id, "the time is up", "completed")
      // The last of its sub agents has ended: said once, as a fact of the tool. Each end was said when it happened,
      // but one by one, and the one that leads worked on alone with six models standing by (a live run, 2026-12-08).
      const brought = k.alone ? 0 : this.brought?.(id) ?? 0
      if (brought) { k.alone = true; k.note = [k.note, aloneText(brought)].filter(Boolean).join(" ") }
      // a plateau: another model is brought in, once for ideas and once for a turn at the work, before more of the same
      const claim = k.claim, finished = !!claim && !!k.finished
      k.claim = undefined; k.finished = false; k.held = false
      const level: SecondLevel | undefined = claim ? "opinion" : this.agentLeads ? undefined : k.still >= KEEP_HANDS && !k.hands ? "hands" : k.still >= KEEP_OPINION && !k.opinion ? "opinion" : undefined
      if (level && this.second) {
        const who = this.second(id, level, k.still, claim, undefined, finished)
        // Nobody could be asked: the agent's word is all there is, and the goal ends on it, in words that say so.
        // Counted as looked at, the next "Finished:" ended the goal with "after another model had looked at the
        // record" when none had.
        if (claim && !who) return this.stop(id, finished ? `the agent says the work is finished (${claim}), and no other model could be asked to look at the record` : `the agent says the goal cannot be reached (${claim}), and no other model could be asked to check that`, finished ? "completed" : "question")
        // asked, and no more than that yet: it counts as looked at when its report has begun a turn of the agent
        if (who && claim) {
          k.checking = { finished, who }
          k.help = { at: Date.now(), says: finished ? `${who} asked to look at the record: the agent says the work is finished` : `${who} asked to check that the goal cannot be reached, as the agent says` }
          this.lab.addNotice(id, "info", finished
            ? `The agent says the work is finished. Rogue Scientist asked ${who} to look at the record first; what it says goes to the agent, which then goes on or says so again.`
            : `The agent says the goal cannot be reached. Rogue Scientist asked ${who} to check that; what it says goes to the agent, which then goes on or says so again.`)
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
