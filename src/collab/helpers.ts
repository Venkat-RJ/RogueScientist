/**
 * Helpers on request. An agent in an ordinary conversation may ask Rogue Scientist to bring in
 * another agent for part of the work, by ending its reply with
 *
 *   <roguescientist-delegate agent="codex">a complete, self-contained task</roguescientist-delegate>
 *
 * The agent only asks. Rogue Scientist does the rest, and stays in charge of it:
 *
 *   - the person approves each request before anything starts, unless the conversation allows everything
 *   - every helper is an ordinary Rogue Scientist session with its own pane, permissions and limits
 *   - helpers run side by side, within the limit on how many agents may run at once
 *   - their results go back to the asking agent as one message, and it continues
 *   - stopping the asking conversation stops its helpers; one helper can be stopped alone
 *   - a helper may ask for helpers of its own, and those may not: two levels below the person's conversation
 *
 * Research is led this way too (ORCHESTRATE): the agent the person talks to gives each approach worth trying to a
 * sub agent as a research path of its own, all at the same time, with a name, a model, a time and a share of the
 * compute that it chooses. A path is asked for like any helper, with path="NAME" and minutes="N".
 *
 * Nothing here plans or decides: whether to ask is the agent's choice, whether to allow it is the person's.
 */
import type { Lab } from "../core/lab"
import type { LiveSession } from "../core/session-types"
import type { Item } from "../core/types"
import type { Store } from "../store/db"
import { titleFrom } from "../core/lab"
import { uid, type PermissionRequest, type Provider } from "../core/types"
import { clockAt, distinct, precise, span } from "../core/format"
import { KEEP_OPENING, KEEP_TOGETHER, keeping, kept, savedOpen, type KeptSaved } from "../board/keep"
import { KNOWN_OF_A_PATH } from "./drawbacks"
import { readScoreFile } from "../board/judge"
import { rowWriters } from "../board/provenance"
import { stillReached } from "../core/limits"
import { providerForRuntime } from "./runner"
import { addReport, pathAskKey, pathPausedKey, pathsNow, pathTimeKey, reportsOf, rowsWords, type PathAsk, type PathPaused } from "./reports"
import { agentMark } from "../core/marks"
import { parseShare, pathEndedKey, pathOverKey, setShare, shareOf, shareText, shareWritten, SHARE_FORM, type PathEnded, type PathOver, type Share } from "../compute/share"
import { directionsSaid, heldForDirections } from "./directions"
import { MANAGER_TITLE, NAME } from "../core/name"
import { ComputeManager } from "./manager"
import { awakeTimeout, sleptBetween } from "../core/awake"
import { SURVEY_TITLE } from "../prior/survey"
import { BRIEF_OPENING, BROUGHT_IN, TURN_BEGINS, delegatesInItems, oneLine, oneWordTask, type HelperAsk } from "../core/handoff"
import { PATH_GO_ON, PATH_RAN_NOTHING, PATH_RESUMED, QUIET_GO_ON, ROUNDS_GO_ON } from "./prompts"

export interface Helper { /** When it began, and how many reports of it are kept in the record (collab/reports.ts). */ started?: number; reports?: number; /** Its end was said to the one that leads when it happened, with its report. */ told?: boolean; /** How many attempts of its own stood in the score file when it last reported and went on. */ rows?: number; sessionId: string; agent: string; name: string; task: string; status: "running" | "completed" | "failed" | "stopped"; output?: string; error?: string; path?: string; minutes?: number; /** The minutes it was given in all, where it went on after a restart with what was left of them (`minutes`). */ of?: number; /** Rogue Scientist ended it at the time its task gave it. */ ended?: string }
type TurnResult = { reason: string; error?: string; output: string }

export interface Batch { id: string; leadId: string; startedAt: number; userSelected?: boolean; /** Rogue Scientist brought the helper in by itself, and why: the score stood still (src/collab/second.ts). */ byRogueScientist?: string; /** Rogue Scientist ended it at its time limit: what the helper had said by then still goes back. */ timedOut?: string; state: "asking" | "running"; helpers: Helper[]; requestId?: string; /** The conversation the person is asked in: their own, also when a helper of it asks. */ askedIn?: string; stopped?: boolean; unknown: string[]; /** Paths asked for and not started, each with why: Rogue Scientist could not keep its share of compute. */ unkept?: string[]; /** Asked for in the reply of the turn in which the goal ended, and not started; and whether the goal was reached. */ unstarted?: string[]; unstartedAt?: "reached" | "ended"; /** Ended with a goal the person ended: nothing is sent back to the one that leads. */ quiet?: boolean; /** One entry for each helper at work: more are added when the one that leads starts further paths beside them. */ work?: Promise<void>[] }

/** How many times in a row an agent is told that its request came before the steps it needs. */
export const MAX_REFUSALS_TOLD = 3
/** The most helpers one request may start. More than this is a plan, and plans belong in a workflow. */
export const MAX_HELPERS_PER_REQUEST = 4
/** How long a request for helpers waits for an answer in a conversation kept working while the person is away. */
export const KEPT_ASK_MS = 10 * 60_000
const MAX_RESULT_CHARS = 8000
/** How a sub agent ended that was at work when the goal was reached, or ended in another way (endAtGoal). */
const GOAL_REACHED = "Rogue Scientist ended it because the goal is reached", GOAL_OVER = "Rogue Scientist ended it because the goal has ended"
const atGoal = (h: { ended?: string }) => h.ended === GOAL_REACHED || h.ended === GOAL_OVER
const MAX_TASK_SHOWN = 6000
export const HELPER_TOOL = "roguescientist:helpers"

/**
 * What the agent said in the turn that just ended. A message the person had queued may already have
 * started the next turn by the time anyone looks; `superseded` says so.
 */
function endedTurn(s: LiveSession): { items: Item[]; superseded: boolean } {
  const superseded = s.record.status === "working" || s.record.status === "waiting"
  let end = s.items.length
  if (superseded) { const queued = s.items.findLastIndex(i => i.kind === "user"); if (queued >= 0) end = queued }
  const items: Item[] = []
  for (let i = end - 1; i >= 0; i--) {
    const it = s.items[i]!
    if (it.kind === "user") break
    items.unshift(it)
  }
  return { items, superseded }
}
const list = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`)

export class Helpers {
  /** What each asking conversation currently has going, by its session id. */
  private batches = new Map<string, Batch>()
  /** The answer already acted on, per conversation, so one reply is never acted on twice. */
  private handled = new Map<string, string>()
  /**
   * What Rogue Scientist has to say to one that leads and that asks nothing of it: kept, and said with the next thing that
   * does. Of the 276 messages that reached the one that led a run of 12 hours, 239 asked it to do nothing, and each
   * began a turn of it: 188 reports, 26 times "your paths have started", 25 times "compute stands unused" (a live
   * run, 2026-12-09). The person asked what other communication is unnecessary and should be avoided.
   */
  private heldFor = new Map<string, string[]>()
  /** The conversations for which a fresh mind thinks now (askFresh). */
  private thinking = new Set<string>()
  /** The conversations of the minds that think for a conversation now, so that the person's stop ends them too (stop). */
  private thinkers = new Map<string, Set<string>>()
  /**
   * How many times the person stopped everything a conversation had asked for (stop). What was started before a
   * stop and ends after it is kept in the record and begins no turn: the survey and the views from outside are
   * conversations of their own beside the research paths, the stop did not reach them, and a survey that ended
   * minutes later woke the one that leads after its goal had been ended (an outside review, 2026-12-15).
   */
  private stops = new Map<string, number>()
  private stopsOf(leadId: string) { return this.stops.get(leadId) ?? 0 }
  /**
   * Fresh minds, brought in by Rogue Scientist when the score has hardly moved (board/second.ts): each a conversation of its
   * own that is given selected notes of the work (freshTask) and not what the others say, may change nothing, and
   * brings one answer. They work beside the paths and at the same time. Their answers wake the one that leads once,
   * together with `fact`, the sentence about the score and what was found, when the last of them has answered or its
   * time is over: one turn of it for one plateau. Returns why none could be started, when none could: the fact is
   * then the caller's to say.
   *
   * An ask with `before` is a question that says how the answers of minds asked earlier began (freshTask). What is
   * said of these minds then says so. Until 2026-12-15 what was said of them was that each "has seen nothing of this
   * work", beside a question that gave it the paths' ideas: a review of the research loop.
   *
   * Answers that come after the goal they were asked for has ended, after the person set another, or after its time was
   * up, are kept in each mind's own conversation and begin no turn, as after a stop: a late answer is no new
   * instruction. Answers that come while the one that leads cannot take them (it waits for the person or a judge, or
   * out a usage limit: `hears`) are held, quietly, and the round counts as thinking still, so that no other is asked:
   * the look that comes once it can says them, where the best still stands as it did, and else keeps them (settle). So
   * is the fact alone where every mind failed. Until 2026-12-15 an answer that came while it waited for the person, or
   * after its time, began a turn (a review of the plateau handoff).
   */
  askFresh(leadId: string, asks: Array<{ ask: HelperAsk; who: string; before?: boolean }>, fact: string, limitMs: number): string | undefined {
    const lead = this.lab.session(leadId)
    if (!lead) return "the conversation is not open"
    const can = asks.map(a => ({ ...a, provider: this.findAny(a.ask.agent) })).filter((a): a is { ask: HelperAsk; who: string; before?: boolean; provider: Provider } => !!a.provider)
    if (!can.length) return asks.length ? `${asks.map(a => a.ask.agent).join(", ")} ${asks.length === 1 ? "is" : "are"} not available` : "no agent can be asked"
    if (this.thinking.has(leadId)) return "a fresh mind is thinking already"
    if (this.heldAnswers.has(leadId)) return "what minds from outside said waits until the agent can take it"
    this.thinking.add(leadId)
    const stopsThen = this.stopsOf(leadId), minds = new Set<string>(), askedAt = Date.now()
    // the goal they are asked for: an answer is said to the one that leads only while it is still this goal
    const goalThen = this.goalOf(leadId)
    this.thinkers.set(leadId, minds)
    const minutes = Math.max(1, Math.round(limitMs / 60_000))
    const told = can.some(a => a.before) ? ` ${can.length === 1 ? "It" : "Each"} was told how the answers of minds asked before began, a line each.` : ""
    const whos = can.map(a => a.who), all = whos.length === 1 ? whos[0]! : `${whos.slice(0, -1).join(", ")} and ${whos.at(-1)}`
    this.lab.addNotice(leadId, "info", can.length === 1
      ? `The best score has hardly moved. Rogue Scientist asked ${all} what could explain the results. It was given selected notes of this work and can run nothing.${told} It only thinks; the agent hears its answer when it comes.`
      : `The best score has hardly moved. Rogue Scientist asked ${all} what could explain the results. They were given selected notes of this work and can run nothing.${told} They only think, each without the other${can.length > 2 ? "s" : ""}; the agent hears their answers when the last has come.`)
    const cut = (answer: string) => answer.length > MAX_RESULT_CHARS ? `${answer.slice(0, MAX_RESULT_CHARS)}\n… (cut here; ${answer.length - MAX_RESULT_CHARS} more characters are in that agent's own conversation)` : answer
    const one = async (a: { ask: HelperAsk; who: string; provider: Provider }, name: string): Promise<{ who: string; answer?: string; none?: string }> => {
      const session = this.lab.createSession({
        target: { provider: a.provider.id, ...(a.ask.model ? { model: a.ask.model } : {}), ...(a.ask.effort ? { effort: a.ask.effort } : {}) }, cwd: lead.record.cwd,
        title: `↳ ${name} · What could explain the results`, parentId: leadId, role: "helper", permissionMode: "read-only", thinks: true,
      })
      minds.add(session.record.id)
      let late = false
      // its minutes are minutes awake, as a path's are: three views were ended as late in a night the computer slept
      const timer = awakeTimeout(() => { late = true; void this.lab.cancel(session.record.id, "roguescientist") }, limitMs)
      timer.unref()
      try {
        const end = await this.lab.ask(session.record.id, a.ask.task, { source: "collab", from: "Rogue Scientist" })
        const answer = (end.output ?? "").trim()
        if (end.reason === "completed" && answer) return { who: a.who, answer: cut(answer) }
        return { who: a.who, none: late ? `none came within ${minutes} minutes` : `none came${end.error ? `: ${end.error.replace(/[.\s]+$/, "")}` : ""}` }
      } catch { return { who: a.who, none: "none came" } } finally { timer.clear(); this.lab.closeIdle(session.record.id) }
    }
    // one is named as before; several are told apart by whose they are
    const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
    // two models of one service are told apart by the model
    const names = can.map(a => can.length === 1 ? "fresh-mind" : `fresh-mind-${slug(agentMark(a.provider.name).short)}${a.ask.model && can.filter(b => b.provider.id === a.provider.id).length > 1 ? `-${slug(a.ask.model.split("/").at(-1)!)}` : ""}`)
    // what came is said when the one that leads can take it, and while it is still the goal it was asked for (deliver)
    // and with it what the paths reported since the minds were asked: what was found is read when they are asked, and
    // the slowest of nine took eleven minutes, in which a path reported three times (a live run, 2026-12-16)
    const withReports = (text: string) => {
      let more = ""
      try { more = this.reported?.(leadId, askedAt) ?? "" } catch { /* said without it */ }
      return more ? `${text}\n\nWhat the paths of this goal reported since the question was put, at ${clockAt(askedAt)}, which those asked did not have:\n${more}` : text
    }
    const say = (text: () => string) => this.deliver(leadId, { text: () => withReports(text()), goal: goalThen, stops: stopsThen })
    void Promise.all(can.map((a, i) => one(a, names[i]!))).then(answers => {
      // The sentence of the plateau is as it was when they were asked. A real gain that came before their answers is
      // said with it: answers were said under "has hardly moved ... is 0.8100558659 now" three minutes after the one that
      // leads was told of a real gain to 0.8212 (a live run, 2026-12-16).
      const ended = (() => { try { return this.since?.(leadId, askedAt) } catch { return undefined } })()
      return { got: answers, fact: ended ? `As it stood at ${clockAt(askedAt)}, when they were asked: ${fact} ${ended}` : fact }
    }).then(({ got, fact }) => {
      // with the answers: that what they named is kept as rows, and how the rows stand when they are said
      const withRows = (text: string) => say(() => { let rows = ""; try { rows = directionsSaid(this.lab.store, leadId, kept.get(leadId)?.since) } catch { /* said without it */ } return rows ? `${text}\n\n${rows}` : text })
      if (got.length === 1) {
        const g = got[0]!
        if (g.answer) withRows(`${fact}\n\nRogue Scientist asked ${g.who} what could explain the results. It was given selected notes of this work and ran nothing: it only thought.${told} What it says, as it wrote it and not checked by anyone:\n\n${g.answer}`)
        else say(() => `${fact}\n\nRogue Scientist asked ${g.who} for a view from outside this work, and ${g.none}.`)
        return
      }
      const came = got.filter(g => g.answer), not = got.filter(g => !g.answer)
      const missing = not.map(g => `From ${g.who} ${g.none}.`).join(" ")
      if (!came.length) return say(() => `${fact}\n\nRogue Scientist asked ${all} for a view from outside this work. ${missing}`)
      withRows(`${fact}\n\nRogue Scientist asked ${all} what could explain the results. Each was given selected notes of this work and not what ${got.length > 2 ? "the others say" : "the other says"}, and ran nothing: they only thought.${told} What ${came.length === 1 ? "one says" : "they say"}, as written and not checked by anyone:\n\n${came.map(g => `From ${g.who}:\n\n${g.answer}`).join("\n\n")}${missing ? `\n\n${missing}` : ""}`)
    }).catch(() => { if (fact) say(() => fact) }).finally(() => { this.thinking.delete(leadId); if (this.thinkers.get(leadId) === minds) this.thinkers.delete(leadId) })
    return undefined
  }
  /** The goal a conversation is kept at now, by when it began and what it is: answers are said only while it is the one they were asked for. */
  private goalOf(leadId: string): string { const k = kept.get(leadId); return k ? `${k.since}\0${k.objective ?? ""}` : "" }
  /** Whether the one that leads can take what is said of its score now (hearsNow in board/stood.ts, set by boot.ts). Taken as yes where nothing asks. */
  hears?: (leadId: string) => boolean
  /** A real gain written after `at`, in a sentence, where there is one (set by boot.ts): it ended the standstill minds were asked about at `at`. */
  since?: (leadId: string, at: number) => string | undefined
  /** What the paths of a goal reported after `at`, as the one that leads reads it, "" where nothing (set by boot.ts). */
  reported?: (leadId: string, at: number) => string
  /** Answers of minds from outside that came while the one that leads could not take them, kept until it can (settle). */
  private heldAnswers = new Map<string, { text: () => string; goal: string; stops: number }>()
  /**
   * Why what was asked for a goal is no longer anyone's to hear: the person stopped what the agent asked for, the goal
   * ended, another was set, or its time is up. Nothing where it still is.
   */
  private goneWhy(leadId: string, x: { goal: string; stops: number }): string | undefined {
    if (this.stopsOf(leadId) !== x.stops) return "after you stopped what the agent had asked for"
    if (this.goalOf(leadId) !== x.goal) return `after the goal they were asked for ${kept.has(leadId) ? "was replaced by another" : "had ended"}`
    const k = kept.get(leadId)
    if (k && Date.now() >= k.until) return "after the time of the goal they were asked for was up"
    return undefined
  }
  /** Say what came of minds from outside: now where the one that leads can take it, held where it cannot yet, and to nobody where its goal is gone. */
  private deliver(leadId: string, x: { text: () => string; goal: string; stops: number }) {
    const gone = this.goneWhy(leadId, x)
    if (gone) { this.log(leadId, "fresh.kept", "roguescientist", `The views from outside ended ${gone}: said to nobody`); return }
    if (this.hears && !this.hears(leadId)) {
      this.heldAnswers.set(leadId, x)
      this.log(leadId, "fresh.held", "roguescientist", "The views from outside came while the agent could not take them (it waits for you or a judge, or out a usage limit): held until it can")
      return
    }
    this.wake(leadId, x.text())
  }
  /** Whether answers of minds from outside are held for this conversation (settle). */
  holds(leadId: string): boolean { return this.heldAnswers.has(leadId) }
  /**
   * Held answers, looked at again (boot.ts, at each look): kept for nobody where their goal is gone, held on while the
   * one that leads still cannot take them (`can`), and once it can, said once where the best still stands as it did
   * when they were asked (`stands`), and else kept in the minds' own conversations: a real gain ended that standstill.
   */
  settle(leadId: string, can: boolean, stands: () => boolean) {
    const x = this.heldAnswers.get(leadId)
    if (!x) return
    const gone = this.goneWhy(leadId, x)
    if (gone) { this.heldAnswers.delete(leadId); this.log(leadId, "fresh.kept", "roguescientist", `The views from outside that were held ended ${gone}: said to nobody`); return }
    if (!can) return
    this.heldAnswers.delete(leadId)
    if (!stands()) { this.log(leadId, "fresh.kept", "roguescientist", "The views from outside that were held were not said: a real gain ended the standstill they were asked about before the agent could take them"); return }
    this.log(leadId, "fresh.said", "roguescientist", "The views from outside that were held are said now that the agent can take them")
    this.wake(leadId, x.text())
  }
  /** Whether minds from outside think for this conversation now, or what they said waits to be said (holds): no other round is asked meanwhile. */
  thinks(leadId: string): boolean { return this.thinking.has(leadId) || this.heldAnswers.has(leadId) }
  /** The survey of prior work that is at work for a conversation now, and by when Rogue Scientist ends it (askSurvey). */
  private surveying = new Map<string, { sessionId: string; ends: number }>()
  /**
   * The survey of prior work, started when the one that leads asks for it (prior/survey.ts): one conversation
   * of its own that searches the web, reads sources and notes them in the project's record. It works with the
   * tools and the permissions of the one that leads, since the readers of Kaggle and Hugging Face are commands, and
   * it has the time every research path has. A turn of it that ends at the number of tool calls of one turn goes
   * on as the next, as a path's does. `ended` is called with its report, or with why none came, and returns what
   * is said to the one that leads: that wakes it once. Where it returns nothing, nothing is said. Returns why it
   * could not be started, when it could not.
   */
  askSurvey(leadId: string, ask: HelperAsk, who: string, limitMs: number, started: (sessionId: string, ends: number) => void, ended: (got: { who: string; sessionId: string; report?: string; none?: string }) => string | undefined): string | undefined {
    const lead = this.lab.session(leadId)
    if (!lead) return "the conversation is not open"
    const provider = this.findAny(ask.agent)
    if (!provider) return `${ask.agent} is not available`
    if (this.surveying.has(leadId)) return "a survey is at work already"
    const session = this.lab.createSession({
      target: { provider: provider.id, ...(ask.model ? { model: ask.model } : {}), ...(ask.effort ? { effort: ask.effort } : {}) }, cwd: lead.record.cwd,
      title: SURVEY_TITLE, parentId: leadId, role: "helper", permissionMode: lead.permissionMode,
    })
    const id = session.record.id, ends = Date.now() + limitMs, minutes = Math.max(1, Math.round(limitMs / 60_000)), stopsThen = this.stopsOf(leadId)
    this.surveying.set(leadId, { sessionId: id, ends })
    try { started(id, ends) } catch { /* it surveys, unrecorded */ }
    this.onHelper?.(leadId, id, 0, 1)
    this.log(leadId, "survey.started", "roguescientist", `Started a literature survey for "${lead.record.title}"`, { sessionId: id, agent: provider.id, ...(ask.model ? { model: ask.model } : {}) })
    this.changed(leadId)
    let late = false
    // its minutes are minutes awake, as a path's are
    const timer = awakeTimeout(() => { late = true; void this.lab.cancel(id, "roguescientist") }, limitMs)
    timer.unref()
    void (async (): Promise<{ report?: string; none?: string }> => {
      let end = await this.lab.ask(id, ask.task, { source: "collab", from: "Rogue Scientist" })
      while (!late && end.reason === "limit" && /tool rounds/i.test(end.error ?? "")) end = await this.lab.ask(id, ROUNDS_GO_ON, { source: "collab", from: "Rogue Scientist" })
      const report = (end.output ?? "").trim()
      if (end.reason === "completed" && report) return { report }
      // ended at its time: what it had written last is what it brought, and that is said with it
      if (late) return { none: `Rogue Scientist ended it after the ${minutes} ${minutes === 1 ? "minute" : "minutes"} it had` }
      return { none: end.reason === "cancelled" ? "it was stopped before it finished" : `it ${end.reason === "completed" ? "ended without one" : `failed${end.error ? `: ${end.error.replace(/[.\s]+$/, "")}` : ""}`}` }
    })().catch((err: unknown): { report?: string; none?: string } => ({ none: `it failed: ${(err as Error)?.message ?? "no reason was given"}` })).then(got => {
      timer.clear()
      this.surveying.delete(leadId)
      this.changed(leadId)
      let said: string | undefined = ""
      try { said = ended({ who, sessionId: id, ...got }) } catch { /* said in a sentence */ }
      this.lab.closeIdle(id)
      // nothing to say: Rogue Scientist is closing, and the survey is started again when it is opened
      if (said === undefined) return
      // The person stopped everything meanwhile: the survey as far as it came is in the project's record, and it begins no turn.
      const stopped = this.stopsOf(leadId) !== stopsThen
      this.log(leadId, "survey.ended", "roguescientist", stopped ? `The literature survey ended after ${this.stoppedBy.get(leadId) === "goal" ? "the goal had ended" : "you stopped what the agent had asked for"}: kept in the record, said to nobody` : got.report ? "The literature survey ended and was given to the agent" : `The literature survey brought no survey: ${got.none}`, { sessionId: id })
      if (!stopped && this.lab.session(leadId)) this.wake(leadId, said || `The literature survey you asked for has ended${got.none ? ` and brought no survey: ${got.none}` : ""}.`)
    })
    return undefined
  }
  /** The survey of prior work that is at work for this conversation now. */
  surveys(leadId: string): { sessionId: string; ends: number } | undefined { return this.surveying.get(leadId) }
  /** What a request for paths was last said to leave unused, for each conversation that leads. */
  private leftSaid = new Map<string, string>()
  /**
   * Keep a fact for the one that leads until something wakes it. The same sentence is kept once, and a sentence
   * that `replaces` one kept before takes its place: said of the same thing three minutes later, the earlier one
   * is no longer how it stands (one wake carried "has started no job in the 2 min" and "in the 5 min" of the same
   * path, a live run, 2026-12-09).
   */
  later(leadId: string, text: string, replaces?: (kept: string) => boolean) {
    const all = (this.heldFor.get(leadId) ?? []).filter(kept => !replaces?.(kept))
    if (!all.includes(text)) all.push(text)
    this.heldFor.set(leadId, all)
  }
  /** Say to the one that leads what it has to act on, and with it what was kept for then. */
  wake(leadId: string, text: string) {
    const all = this.heldFor.get(leadId) ?? []
    this.heldFor.delete(leadId)
    this.lab.tell(leadId, all.length ? `${text}\n\nKept until now, since nothing in it asked for you:\n${all.map(x => `- ${x}`).join("\n")}` : text, { source: "collab", from: "Rogue Scientist" })
  }
  /** Helpers started since the person last typed in a conversation. */
  private spent = new Map<string, number>()
  /** What became of a request an agent made at the end of a turn: the turn it took after its helpers reported. */
  private following = new Map<string, Promise<TurnResult | undefined>>()
  /** Called when a helper session exists, so the interface can show it. `index` counts helpers in the request, `total` is how many it has. */
  onHelper?: (leadId: string, helperId: string, index: number, total: number) => void
  /**
   * What the computer is doing right now, in a sentence, for a sub agent that decides how much to run side by side.
   * With `since`, also how it was used from then on: said to the asking agent with its helpers' report, which is
   * where an agent that leads round after round begins its next turn.
   */
  machine?: (since?: number) => string | undefined
  /**
   * What is still missing before research paths may start, each as a few words; nothing when all is there. Rogue Scientist
   * holds the order of the work (the goal, the brief, the baseline, a look at the compute, then sub agents) the way a
   * tool does: a request that comes too early is not started, and the agent is told what is missing. It is not
   * told what to think. The person asked that the steps cannot be passed over (2026-12-07).
   */
  gate?: (lead: LiveSession, asks: HelperAsk[]) => string[]
  /** Research paths of a conversation have started and run beside it: where it is kept at a goal, its next turn begins with what its request came to. */
  beside?: (leadId: string, started: string) => void
  /** What the services of the agents said of too many requests at once, in sentences: said with what a request for research paths came to (boot.ts). */
  left?: (leadId: string) => string[]
  /** What stands given to no path now, in sentences, for the compute manager (boot.ts). */
  computeLeft?: (leadId: string) => string[]
  /**
   * The compute manager of each conversation that leads research (collab/manager.ts). The facts of compute are said
   * to it, and to the one that leads only where no manager can take them (tellCompute).
   */
  readonly manager: ComputeManager
  /** How the tasks of paths that were just started read beside those before them, in a sentence or two (board/lines.ts). */
  alike?: (leadId: string, started: Array<{ name: string; task: string; sessionId: string }>) => string
  /** The jobs that run or wait now, each with the conversation that started it and its machine. */
  jobsNow?: () => Array<{ id: string; sessionId?: string; machine: string }>
  /** Requests in a row that the gate did not start: after a few the agent is no longer told, and the person reads why. */
  private refused = new Map<string, number>()

  constructor(private lab: Lab) {
    this.manager = new ComputeManager(lab, {
      // with no manager the machines are the lead's to give, and paths may wait on it: that asks for it
      toLead: (leadId, text) => this.wake(leadId, text),
      log: (leadId, type, summary, data) => this.log(leadId, type, "roguescientist", summary, data),
      changed: leadId => this.changed(leadId),
    })
    lab.onTurnEnd.push((s, end) => this.turnEnded(s, end))
    lab.onSessionDeleted.push(id => { void this.stop(id) })
    lab.instructionsFor = s => this.hint(s)
    lab.canDelegate = s => this.mayAsk(s) && s.record.title !== SURVEY_TITLE && s.record.title !== MANAGER_TITLE
  }
  /**
   * Say a fact of compute where it belongs: to the compute manager of the conversation, and to the one that leads
   * only where no manager can take it. There it asks nothing of it at once and is said with the next thing that does.
   */
  tellCompute(leadId: string, text: string, replaces?: (kept: string) => boolean) {
    if (!this.manager.tell(leadId, text)) this.later(leadId, text, replaces)
  }
  /**
   * Compute given out that stands unused. It begins no turn of a compute manager, which reads it in roguescientist
   * compute shares when a turn has a reason (collab/manager.ts). Where no manager can work it is kept for the one
   * that leads and said with the next thing that asks for it.
   */
  tellUnused(leadId: string, text: string, replaces?: (kept: string) => boolean) {
    if (!this.manager.takes(leadId)) this.later(leadId, text, replaces)
  }

  get enabled() { return this.lab.config.helpers !== "off" }
  active(leadId: string): Batch | undefined { return this.batches.get(leadId) }
  /**
   * How the helpers of a conversation's last request ended, while their report still waits for that conversation's
   * running turn to end. Without it, paths that had finished read as "stopped" in the chat until the report came
   * (a live run, 2026-12-07): nothing else says how they ended once the request is no longer being worked on.
   */
  ended(leadId: string): Batch | undefined { return this.unreported.get(leadId) }
  private unreported = new Map<string, Batch>()
  /**
   * Whether the model Rogue Scientist last brought in for a conversation answered anything: undefined while none has
   * ended. A look that came back "(no reply)" is no look, and the keeper does not say that another model had looked.
   */
  answered(leadId: string): boolean | undefined { return this.answers.get(leadId) }
  private answers = new Map<string, boolean>()
  /** Every helper of a conversation that is working right now. */
  running(leadId: string): Helper[] { return this.batches.get(leadId)?.helpers.filter(h => h.status === "running") ?? [] }

  /** A plain model endpoint needs a model named; an agent has its own default. */
  private defaultModel(providerId: string): string | undefined {
    const models = this.lab.models.get(providerId) ?? []
    return (models.find(m => m.default) ?? models[0])?.id
  }
  /** The agent a request names, among those a path or a helper can be given to: one kept for thinking, or not used in research, is not among them. */
  private find(name: string): Provider | undefined {
    const p = this.findAny(name)
    return p && this.lab.mayResearch(p.id) ? p : undefined
  }
  /**
   * The agent a request for a path names, where that path can be given: not where it names a model the person keeps
   * from paths (`model_roles` in the settings, or the word for its agent).
   */
  private findFor(ask: HelperAsk): Provider | undefined {
    const p = this.find(ask.agent)
    return p && (!ask.model || this.lab.mayResearch(p.id, ask.model)) ? p : undefined
  }
  /** How a request that was not started is named: by its agent, and with its model where the model is the reason. */
  private notStarted(ask: HelperAsk): string { return this.find(ask.agent) && !this.findFor(ask) ? `${ask.agent} on ${ask.model}` : ask.agent }
  /** The agent a name means, among all that can be chosen. */
  private findAny(name: string): Provider | undefined {
    const wanted = name.trim().toLowerCase()
    const all = this.lab.modelChoices()
    return all.find(p => p.id === providerForRuntime(wanted)) ?? all.find(p => p.name.toLowerCase() === wanted) ?? all.find(p => p.id.replace(/^acp:/, "") === wanted)
  }
  /** Why an agent that is here was given nothing: said with "not available here", which alone would not be true of it. */
  private keptNote(names: string[]): string {
    const keptOnes = names.filter(n => { const p = this.findAny(n); return !!p && this.lab.thinksOnly(p.id) })
    const unused = names.filter(n => { const p = this.findAny(n); return !!p && this.lab.standOf(p.id) === "off" })
    // an agent that is given paths, asked for on a model of its that is not (see notStarted)
    const models = names.flatMap(n => {
      const at = n.lastIndexOf(" on "), p = at < 0 ? undefined : this.find(n.slice(0, at)), model = n.slice(at + 4)
      if (!p || this.lab.mayResearch(p.id, model)) return []
      const may = this.lab.modelsFor(p.id, "paths")
      return [` "${n}" is given no path: by the person's setting that model of ${p.name} ${this.lab.mayThink(p.id, model) ? "is asked to think only" : "is not used in research"}.${may.length ? ` Its models that are given paths: ${may.join(", ")}.` : ""}`]
    })
    return (keptOnes.length ? ` ${list(keptOnes.map(u => `"${u}"`))} ${keptOnes.length > 1 ? "are" : "is"} kept by the person for the view from outside that Rogue Scientist asks for when the best score has hardly moved, and ${keptOnes.length > 1 ? "are" : "is"} given no path.` : "")
      + (unused.length ? ` ${list(unused.map(u => `"${u}"`))} ${unused.length > 1 ? "are" : "is"} not used in research here, by the person's setting.` : "")
      + models.join("")
  }
  /** How far below the person's own conversation one is: 0 for theirs, 1 for a helper, 2 for a helper's helper. */
  private depth(s: LiveSession): number {
    let n = 0
    for (let parent = s.record.parentId; parent && n < 8; parent = this.lab.session(parent)?.record.parentId) n++
    return n
  }
  /**
   * A conversation may ask for helpers when it is the person's own or a helper of it, and not part of a workflow
   * run. A helper's helper may not: a sub agent that is stuck gets one more mind, and the tree ends there.
   */
  private mayAsk(s: LiveSession) { return this.enabled && !s.record.runId && this.depth(s) <= 1 }

  /** What the agent is told, once, when its process starts. Without it an agent has no way to know it can ask. */
  private hint(s: LiveSession): string | undefined {
    if (!this.mayAsk(s) || s.record.title === SURVEY_TITLE || s.record.title === MANAGER_TITLE) return undefined
    const roster = () => `Agents here: ${this.lab.pathChoices().map(p => { const ids = this.lab.modelsFor(p.id, "paths"); return `${p.id} (${p.name}${ids.length ? "; models: " + ids.join(", ") : ""})` }).join(", ") || "none"}. The agents you bring in cannot bring in others.`
    // Laboratory leads already have the path protocol. A path may request one more level.
    if (this.lab.spaceOf(s) === "laboratory") return s.record.parentId ? [
      "For independent work within your share you may use delegate_paths when offered, or end a reply with a reason and one line per task:",
      '<roguescientist-delegate agent="ID" model="NAME">Self-contained task</roguescientist-delegate>',
      "Reports return together. Rogue Scientist handles approvals.",
      roster(),
    ].join("\n") : undefined
    return [
      "You are running inside Rogue Scientist, a terminal workspace where several coding agents can work side by side.",
      "If part of this work would clearly benefit from another agent (an independent review, a second opinion, or a separate task that can be done at the same time), you can ask Rogue Scientist to bring one in.",
      'To ask, end your reply with one line per helper in exactly this form: <roguescientist-delegate agent="ID">A complete, self-contained task.</roguescientist-delegate>',
      'To have a helper use a particular model, add model="NAME" after the agent; without it the agent\'s own default is used. effort="LEVEL" (low, medium, high, xhigh, max) sets how hard it is asked to think, for GPT via Codex and Claude.',
      // Experiment 010: told that the person approves each request, Codex asked them to approve helpers that had
      // already started, in a conversation that allows everything. These words are given once, when the agent starts,
      // and the conversation's permissions can change after that: so they hold whatever the permissions are.
      "Rogue Scientist asks the person when that is needed, and tells you when a helper was not started; never ask the person to approve a helper yourself.",
      // the person reads why a helper was brought in before they read what it did: one line of prose above the request is shown with it
      "In the sentence before the request, say in plain words why this part goes to a helper and why that model fits the task. If the person named a model, use that choice.",
      "A helper does not see this conversation, so its task must contain everything it needs.",
      `Helpers run at the same time, each in its own pane, at most ${MAX_HELPERS_PER_REQUEST} per request. Their results come back to you in one message, and then you continue.`,
      // Experiments 006 and 010: asked for helpers, Codex twice used subagents of its own, which the person sees only as lines here
      "A subagent of your own is shown to the person only as lines in this conversation; a helper brought in this way works in a pane of its own that they can watch, so when the person wants to follow the work, this is the way that shows it.",
      "Give helpers tasks that do not change the same files. Most requests need no helper: ask only when it clearly helps, and never to avoid doing the work yourself.",
      // the person's own conversation is told who is here elsewhere (lab.leadCatalog); a helper that may ask is told here
      ...(s.record.parentId ? [roster()] : []),
    ].join(" ")
  }

  private turnEnded(s: LiveSession, end: { reason: string }) {
    const leadId = s.record.id
    const last = s.items.findLast(i => i.kind === "user")
    const typed = last?.kind === "user" && last.source === "user" ? last : undefined
    // the person spoke, or Rogue Scientist asked it to go on in their place while they are away: a fresh allowance
    if (typed || (last?.kind === "user" && last.source === "collab" && last.text.startsWith(KEEP_OPENING))) this.spent.set(leadId, 0)
    // answering in words instead of on the request closes it: the agent has been told what to do next
    const open = this.batches.get(leadId)
    if (open?.state === "asking" && typed && typed.ts >= open.startedAt) this.withdraw(open, "You replied instead, so the earlier request for help was closed.")
    if (end.reason !== "completed" || !this.mayAsk(s)) return
    const turn = endedTurn(s)
    const { asks, key } = delegatesInItems(turn.items)
    if (!asks.length || !key || this.handled.get(leadId) === key) return
    this.handled.set(leadId, key)
    // A message the person had queued begins the next turn before this one is looked at. A request for another
    // agent's answer is closed by it: the agent has been told something else to do. Research paths are not an answer
    // the agent waits for, they work beside its turns, so those the one that leads asked for are started all the
    // same. They were dropped and only the screen was told: the one that leads went on as if they ran, with no path
    // at work (a live run, 2026-12-09).
    const beside = !s.record.parentId && asks.every(a => a.path)
    if (turn.superseded && !beside) { this.lab.addNotice(leadId, "info", "The agent asked for help, but the message you had queued was sent first, so that request was not acted on."); return }
    const at = this.batches.get(leadId)
    if (at) {
      // the one that leads starts further paths beside those at work; any other request has to wait for the report
      if (at.state === "running" && !at.byRogueScientist && !at.userSelected && !at.stopped && !s.record.parentId && asks.every(a => a.path)) {
        void this.join(s, at, asks).catch(err => { this.lab.addNotice(leadId, "error", `Could not bring in the agents that were asked for: ${(err as Error).message}`) })
        return
      }
      this.lab.addNotice(leadId, "info", "The agent asked for more help while the agents it asked for earlier are still working. That request was not acted on.")
      return
    }
    const going = this.request(s, asks).catch(err => { this.lab.addNotice(leadId, "error", `Could not bring in the agents that were asked for: ${(err as Error).message}`); return undefined })
    // whoever waits for this conversation's answer (the agent that asked for it as a helper) waits for this too
    this.following.set(leadId, going)
    void going.finally(() => { if (this.following.get(leadId) === going) this.following.delete(leadId) })
  }

  async askSelected(leadId: string, ask: HelperAsk) {
    const lead = this.lab.session(leadId)
    if (!lead || !this.mayAsk(lead)) throw new Error("Choose an ordinary conversation with helpers enabled.")
    if (lead.elsewhere || ["working", "waiting"].includes(lead.record.status) || this.active(leadId)) throw new Error("Wait for the current turn and its helpers to finish.")
    if (!ask.task.trim()) throw new Error("Enter a task for the helper.")
    if (!this.findFor(ask)) throw new Error("This helper is unavailable. Refresh providers and try again.")
    this.spent.set(leadId, 0)
    await this.request(lead, [ask], true)
  }

  /**
   * A helper Rogue Scientist brings in by itself, when the score of the work has stood still: nobody is asked, because the
   * person who set the goal said beforehand that this is done. `why` is said to the asking agent with the result.
   * Returns why it could not be started, when it could not.
   */
  askByRogueScientist(leadId: string, ask: HelperAsk, why: string, limitMs?: number, during = false): string | undefined {
    const lead = this.lab.session(leadId)
    if (!lead || !this.mayAsk(lead)) return "helpers are off for this conversation"
    // `during`: beside a turn that runs. The report then waits for that turn's end (lab.ask) and starts the next one.
    if (lead.elsewhere || (!during && ["working", "waiting"].includes(lead.record.status)) || this.active(leadId)) return "a turn or a helper is still running"
    if (!this.findFor(ask)) return `${this.notStarted(ask)} is not available`
    this.spent.set(leadId, 0)
    this.answers.delete(leadId)
    void this.request(lead, [ask], true, why).catch(err => this.lab.addNotice(leadId, "warn", `The other model could not be started: ${(err as Error).message}`))
    // A second opinion that takes long holds up the agent that waits for it (a model that reasons at length took
    // more than three minutes over three ideas, in a live run). At the limit it is ended, and the agent goes on.
    const batch = this.batches.get(leadId)
    if (batch && limitMs) setTimeout(() => {
      if (this.batches.get(leadId) !== batch || batch.stopped) return
      const minutes = Math.max(1, Math.round(limitMs / 60_000))
      batch.timedOut = `Rogue Scientist ended it after ${minutes} ${minutes === 1 ? "minute" : "minutes"} without an answer`
      this.lab.addNotice(leadId, "info", `${batch.helpers.map(h => h.name).join(", ") || "The other model"} did not answer within ${minutes} ${minutes === 1 ? "minute" : "minutes"}. Rogue Scientist ended it, and the agent goes on without it.`)
      for (const h of batch.helpers) if (h.status === "running") void this.lab.cancel(h.sessionId, "roguescientist")
    }, limitMs).unref?.()
    return undefined
  }

  /**
   * The asks whose agent said a usage limit of its is reached, with the time it is back still ahead. A path on such
   * an agent fails in its first seconds: every run began with paths on a router whose free requests for the day
   * were used up and on an agent whose quota was gone for days (the person wanted the lead to check that a model
   * has quota left before using it, 2026-12-07). They are not started, and the one that leads is told which and
   * until when. A limit with no time to it is not held against an agent: it may have passed.
   */
  private atLimit<T extends { ask: HelperAsk; provider: Provider }>(leadId: string, valid: T[]): T[] {
    const now = Date.now(), out = new Map<string, { name: string; said: string; paths: string[] }>()
    const go = valid.filter(v => {
      const l = this.lab.limits.get(v.provider.id)
      const back = l && stillReached(l, now) ? l.windows.filter(w => w.usedPercent >= 100 && w.resetsAt !== undefined && w.resetsAt > now).map(w => w.resetsAt!).sort((a, b) => a - b)[0] : undefined
      if (!l || back === undefined) return true
      const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
      const row = out.get(v.provider.id) ?? { name: v.provider.name, said: `it said on ${when(l.at)} that a usage limit of its is reached (${l.reached}), back ${when(back)}`, paths: [] }
      row.paths.push(v.ask.path ? `"${v.ask.path}"` : v.ask.model ?? "one task")
      out.set(v.provider.id, row)
      return false
    })
    if (out.size) {
      const what = [...out.values()].map(r => `${r.name}: ${r.said} (asked for: ${list(r.paths)})`).join("; ")
      this.lab.addNotice(leadId, "info", `Not started, because the agent's usage limit is reached. ${what}.`)
      this.log(leadId, "helpers.refused", "roguescientist", `Sub agents not started, usage limit reached: ${what}`)
      void this.lab.send(leadId, `Rogue Scientist: ${valid.length - go.length === 1 ? "one sub agent was" : `${valid.length - go.length} sub agents were`} not started, because the usage limit of the agent is reached. ${what}.${go.length ? ` The other ${go.length === 1 ? "one was" : `${go.length} were`} asked for as you wrote.` : ""}`, { source: "collab", from: "Rogue Scientist" })
    }
    return go
  }

  private async request(lead: LiveSession, asks: HelperAsk[], userSelected = false, byRogueScientist?: string): Promise<TurnResult | undefined> {
    const leadId = lead.record.id
    const wanted = asks.map(a => ({ ask: a, provider: this.findFor(a) }))
    const unknown = [...new Set(wanted.filter(w => !w.provider).map(w => this.notStarted(w.ask)))]
    let valid = wanted.filter((w): w is { ask: HelperAsk; provider: Provider } => !!w.provider)
    if (!valid.length) {
      this.lab.addNotice(leadId, "warn", `The agent asked for ${list(unknown.map(u => `"${u}"`))}, which ${unknown.length > 1 ? "are" : "is"} not available here. Nothing was started.`)
      this.tellIfAway(leadId, `${list(unknown.map(u => `"${u}"`))} ${unknown.length > 1 ? "are" : "is"} not available here.${this.keptNote(unknown)}`.replace(/\.$/, ""))
      return
    }
    if (!userSelected) { valid = this.atLimit(leadId, valid); if (!valid.length) return }
    if (!userSelected && !byRogueScientist && !lead.record.parentId && asks.some(a => a.path)) {
      const missing = this.held(lead, asks)
      if (missing.length) {
        const n = (this.refused.get(leadId) ?? 0) + 1
        this.refused.set(leadId, n)
        const what = list(missing)
        this.lab.addNotice(leadId, "info", `The agent asked for sub agents before the work was ready for them. Not started: ${what}.`)
        this.log(leadId, "helpers.refused", "roguescientist", `Sub agents not started: ${what}`, { missing, asks })
        // an error of the tool, said like one: what is missing, and nothing about how to go on
        if (n <= MAX_REFUSALS_TOLD) void this.lab.send(leadId, `Rogue Scientist: the sub agents were not started. Missing before research paths can start: ${what}.`, { source: "collab", from: "Rogue Scientist" })
        return
      }
      this.refused.delete(leadId)
    }
    // Outside the Laboratory a request of the person is given a number of helper tasks, since an agent can ask
    // again each time results come back. In the Laboratory the agent leads work that runs long, round after round:
    // no count of Rogue Scientist's ends it there (the person wanted no arbitrary limits, 2026-12-07).
    const budget = this.lab.spaceOf(lead) === "laboratory" ? Infinity : Math.max(0, this.lab.config.limits.max_messages - (this.spent.get(leadId) ?? 0))
    if (!budget) {
      this.lab.addNotice(leadId, "warn", `The agent asked for more help, but this request has already used its ${this.lab.config.limits.max_messages} helper tasks. Nothing was started. Send a message to continue.`)
      this.tellIfAway(leadId, `this request has already used its ${this.lab.config.limits.max_messages} helper tasks`)
      return
    }
    // In the Laboratory a request starts as many as it names: any agent, any of its models, several models of one
    // agent side by side. How many work at once is the one number the person sets (limits.max_concurrent_agents),
    // and what is beyond it waits for a free place (the person wanted sub agents started on any model, and several
    // models of one provider side by side, 2026-12-07).
    const most = this.lab.spaceOf(lead) === "laboratory" ? Infinity : MAX_HELPERS_PER_REQUEST
    const dropped = Math.max(0, valid.length - Math.min(most, budget))
    valid = valid.slice(0, Math.min(most, budget))

    // A helper's request is put to the person in their own conversation, the one they read: the helper's may not be
    // on screen at all, and what they allowed there for good holds for the agents it brought in.
    const own = lead.record.parentId && this.lab.session(lead.record.parentId) ? lead.record.parentId : leadId
    const asker = this.lab.providers.get(lead.record.provider)?.name ?? "this agent"
    const batch: Batch = { id: uid("b"), leadId, startedAt: Date.now(), userSelected, ...(byRogueScientist ? { byRogueScientist } : {}), state: "asking", helpers: [], unknown, requestId: uid("h"), askedIn: own }
    this.batches.set(leadId, batch)
    this.changed(leadId)
    const req = this.helpReq(lead, batch.requestId!, valid, unknown, dropped)
    this.log(leadId, "helpers.requested", byRogueScientist ? "roguescientist" : userSelected ? "user" : "agent", req.title, { asks })
    // kept working while the person is away, nobody may be there to answer: the request waits a while, not for good
    const away = kept.has(own)
    const timer = away ? setTimeout(() => this.lab.withdrawQuestion(own, req.id, `Nobody answered within ${Math.round(KEPT_ASK_MS / 60_000)} minutes`), KEPT_ASK_MS) : undefined
    timer?.unref?.()
    const choice = userSelected ? "allow" : await this.lab.askPerson(own, req)
    clearTimeout(timer)
    if (this.batches.get(leadId) !== batch) return // stopped while the question was open
    if (choice !== "allow" && choice !== "always") {
      this.batches.delete(leadId)
      this.changed(leadId)
      if (choice === "deny") this.lab.addNotice(leadId, "info", "You declined the request for help. Nothing was started; reply to tell the agent how to go on.")
      this.log(leadId, "helpers.declined", "user", choice === "deny" ? "Request for help declined" : "Request for help went unanswered")
      if (choice !== "deny" && away) this.tellIfAway(leadId, `nobody answered the request within ${Math.round(KEPT_ASK_MS / 60_000)} minutes`)
      return
    }
    return this.run(lead, batch, valid, dropped)
  }

  /** The request as the person reads it before a yes: who is asked for, and each task whole. */
  private helpReq(lead: LiveSession, id: string, valid: Array<{ ask: HelperAsk; provider: Provider }>, unknown: string[], dropped: number): PermissionRequest {
    const leadId = lead.record.id
    const own = lead.record.parentId && this.lab.session(lead.record.parentId) ? lead.record.parentId : leadId
    const asker = this.lab.providers.get(lead.record.provider)?.name ?? "this agent"
    const names = valid.map(v => v.provider.name)
    return {
      id: id, tool: HELPER_TOOL, toolKind: "agent", heading: "Help requested", covers: `every later request from ${this.lab.providers.get(lead.record.provider)?.name ?? "this agent"} to bring in other agents, in this conversation`,
      title: (own !== leadId ? `${asker}, a sub agent here, asks: ` : "") + (valid.length === 1 ? `Bring in ${names[0]}: ${oneLine(valid[0]!.ask.task, 90)}` : `Bring in ${valid.length} agents to work at the same time: ${list(names)}`),
      detail: [
        // the whole task: the conversation above shows only its beginning, and this is where it is read before a yes
        ...valid.map((v, i) => `${i ? "\n" : ""}→ ${v.provider.name}${v.ask.model ? ` (${v.ask.model})` : ""}\n${v.ask.task.length > MAX_TASK_SHOWN ? `${v.ask.task.slice(0, MAX_TASK_SHOWN)} … (${v.ask.task.length - MAX_TASK_SHOWN} more characters)` : v.ask.task}`),
        ...(unknown.length ? [`Not available here, so left out: ${unknown.join(", ")}`] : []),
        ...(dropped ? [`${dropped} more ${dropped === 1 ? "was" : "were"} asked for than may start at once and ${dropped === 1 ? "is" : "are"} left out.`] : []),
      ].join("\n"),
      options: [
        { id: "allow", label: "Allow once", kind: "allow" },
        { id: "always", label: "Always allow in this conversation", kind: "allow-always" },
        { id: "deny", label: "Deny", kind: "deny" },
      ],
    }
  }

  /** What is missing before the research paths of a request may start: the steps of the order, and a share of compute for each. */
  private held(lead: LiveSession, asks: HelperAsk[]): string[] {
    let missing: string[] = []
    try { missing = this.gate?.(lead, asks) ?? [] } catch { /* a gate that cannot look holds nothing back */ }
    // Where a compute manager gives the machines (collab/manager.ts) a path may be asked for with none named. Where
    // none does (outside the Laboratory, or its manager was given up) the one that leads names each path's compute, as
    // before: started with none named, a path there was told of a compute manager that was not there (2026-12-18). A
    // share that was named and cannot be read holds the request back either way: started with it, the path would run nowhere.
    let managed = false
    try { managed = !!this.manager.takes(lead.record.id) } catch { /* as where none is */ }
    const unshared = asks.filter(a => a.path && (a.compute || !managed)).flatMap(a => { const read = parseShare(a.compute); return "error" in read ? [`"${a.path}": ${a.compute ? read.error : "none was given"}`] : [] })
    if (unshared.length) missing.push(managed ? `compute that can be read where a request names it (${SHARE_FORM}), or none named. ${unshared.join(" ")}` : `the compute each path may use, on its request as compute="..." (${SHARE_FORM}). ${unshared.join(" ")}`)
    // a task of one word is no task: a path sees nothing of the conversation that asked (core/handoff.ts)
    const bare = asks.filter(a => a.path && oneWordTask(a.task))
    if (bare.length) missing.push(`a task for ${list(bare.map(a => `"${a.path}"`))}: ${bare.length > 1 ? "each was" : "it was"} given one word (${list([...new Set(bare.map(a => `"${oneLine(a.task, 40)}"`))])}), and a path sees nothing of this conversation, so its task is all it is told`)
    // what minds from outside named is answered before more is put on the line of work that has the most already
    if (this.lab.spaceOf(lead) === "laboratory") { try { missing.push(...heldForDirections(this.lab.store, lead.record.id, asks)) } catch { /* rows that cannot be read hold nothing back */ } }
    return missing
  }

  /**
   * Further paths, asked for while paths of an earlier request are still at work. They start beside those and
   * report with them. Until now such a request was dropped, and only the person was told: with one path dead at
   * its start and the others given forty minutes, the one that leads could put nothing in its place.
   */
  private async join(lead: LiveSession, batch: Batch, asks: HelperAsk[]): Promise<void> {
    const leadId = lead.record.id
    const wanted = asks.map(a => ({ ask: a, provider: this.findFor(a) }))
    const unknown = [...new Set(wanted.filter(w => !w.provider).map(w => this.notStarted(w.ask)))]
    let valid = wanted.filter((w): w is { ask: HelperAsk; provider: Provider } => !!w.provider)
    const refuse = (what: string, data?: unknown) => {
      this.lab.addNotice(leadId, "info", `The agent asked for further sub agents. Not started: ${what}`)
      this.log(leadId, "helpers.refused", "roguescientist", `Sub agents not started: ${what}`, data)
      void this.lab.send(leadId, `Rogue Scientist: the sub agents were not started. ${what}`, { source: "collab", from: "Rogue Scientist" })
    }
    if (!valid.length) return refuse(`${list(unknown.map(u => `"${u}"`))} ${unknown.length > 1 ? "are" : "is"} not available here.${this.keptNote(unknown)}`)
    valid = this.atLimit(leadId, valid)
    if (!valid.length) return
    const missing = this.held(lead, asks)
    if (missing.length) return refuse(`Missing before research paths can start: ${list(missing)}.`, { missing, asks })
    const taken = new Set(batch.helpers.filter(h => h.status === "running").map(h => h.path))
    const twice = valid.filter(v => taken.has(v.ask.path)).map(v => `"${v.ask.path}"`)
    if (twice.length) return refuse(`A path named ${list(twice)} is at work already: a further path has a name of its own.`)
    const most = this.lab.spaceOf(lead) === "laboratory" ? Infinity : MAX_HELPERS_PER_REQUEST
    const dropped = Math.max(0, valid.length - most)
    valid = valid.slice(0, most)
    const req = this.helpReq(lead, uid("h"), valid, unknown, dropped)
    this.log(leadId, "helpers.requested", "agent", req.title, { asks, beside: batch.id })
    const away = kept.has(leadId)
    const timer = away ? setTimeout(() => this.lab.withdrawQuestion(leadId, req.id, `Nobody answered within ${Math.round(KEPT_ASK_MS / 60_000)} minutes`), KEPT_ASK_MS) : undefined
    timer?.unref?.()
    const choice = await this.lab.askPerson(leadId, req)
    clearTimeout(timer)
    if (choice !== "allow" && choice !== "always") {
      if (choice === "deny") this.lab.addNotice(leadId, "info", "You declined the request for help. Nothing was started; reply to tell the agent how to go on.")
      this.log(leadId, "helpers.declined", "user", choice === "deny" ? "Request for help declined" : "Request for help went unanswered")
      if (choice !== "deny" && away) this.tellIfAway(leadId, `nobody answered the request within ${Math.round(KEPT_ASK_MS / 60_000)} minutes`)
      return
    }
    // the round ended while the person was asked: these are a round of their own
    if (this.batches.get(leadId) !== batch || batch.stopped) { if (!this.batches.has(leadId) && !batch.stopped) await this.request(lead, asks); return }
    this.spent.set(leadId, (this.spent.get(leadId) ?? 0) + valid.length)
    const begun = this.launch(lead, batch, valid)
    if (begun) { try { this.saidStarted(lead, batch, begun) } catch { /* it goes on when the report comes */ } }
  }

  private brief(lead: LiveSession, ask: HelperAsk, selfId: string): string {
    const asker = this.lab.providers.get(lead.record.provider)?.name ?? lead.record.provider
    let machine: string | undefined
    try { machine = this.machine?.() } catch { /* told without it */ }
    // a helper of the person's own conversation may ask once more; a helper's helper may not
    const further = this.depth(lead) === 0
    let share: Share | undefined
    try { share = shareOf(this.lab.store, selfId)?.share } catch { /* told without it */ }
    // where a compute manager gives this work its machines
    let managed = false
    try { managed = !!this.manager.takes(lead.record.id) } catch { /* told as where none is */ }
    // a path of the one that leads, while its goal is open, goes on after each report (goesOn)
    const goesOn = !!ask.path && !lead.record.parentId && this.lab.spaceOf(lead) === "laboratory" && !!kept.get(lead.record.id)?.objective
    return [
      `${BRIEF_OPENING} ${asker} is leading the conversation. Rogue Scientist assigned you the task below.`,
      "You cannot see their conversation. Everything you need is in the task below. Other agents may be working in this directory at the same time, so change only what the task asks for.",
      ...(ask.path ? [
        `## Research path ${ask.path}\nChoose your own approach within the task. Keep your files in ${ask.path}/ unless the task specifies another folder.`,
        KNOWN_OF_A_PATH,
        `Before running an idea, use roguescientist ideas "question or idea" --as ${selfId}. This shows other paths and related attempts. Whether yours is the same experiment or another is yours to judge. No approval is needed.`,
        "## Experiments",
        KEEP_TOGETHER,
        // what stands free on the machines is for one that has no share to keep to: a path that holds none at the start
        // read "Standing idle: This Mac has about 14 of its 15 processor cores free" beside it, started 14 programs in
        // its own shell and asked nobody (a fresh live run, 2026-12-18)
        ...(machine && !(share && !share.machines.length && managed) ? [machine] : []),
        // Until 2026-12-18 it ended "keep it busy while work waits", and half of 981 jobs of one run ended within 1.3
        // seconds: a path asked to keep its machines busy runs something. What its work needs is its own to say.
        ...(share ? [share.machines.length
          ? `Yours for this path: ${shareText(share.machines)}. Run only there. roguescientist compute mine says what you have, and roguescientist compute ask "what runs, how many at the same time, for about how long" asks ${managed ? "the compute manager, another agent," : "the one that leads this work"} for other or more.`
          // No machine at the start where a manager works: it gives machines to work that is ready (compute/share.ts).
          // Ready means written and tried: in a run of 2026-12-18 (Santa, r12) a path asked for 14 cores, was given them in
          // 4 seconds, and wrote and built its program for 5 minutes before it started anything on them. The other way
          // round, in r13 to r16 (2026-12-19) this computer averaged 4 to 8 of its 15 cores busy, and nearly every sample
          // with it idle had 3 to 9 paths at work writing or reading code: each stopped all runs while it wrote the next
          // program. That is said as a fact; whether a run goes on beside the writing is the path's to decide.
          : `You hold no machine at the start. A compute manager, another agent, gives machines to work that is ready to run: when a program is written and has run on a small case, say what is to run, roguescientist compute ask "what runs, how many at the same time, for about how long". It answers in seconds, for that piece of work and its length, and the next piece is asked for the same way. In an earlier run a path asked first, was given 14 cores, and wrote its program for 5 minutes while they stood unused. Programs you start in your own shell use this computer's cores as jobs do, so they are asked for too. No more of your jobs run on this computer at once than the cores you were given. While you write or read code, a longer run of your best program can go on beside it, and is asked for the same way: in the last runs this computer stood about half unused while every path was writing or reading code. roguescientist compute mine says what you hold.`] : []),
        // A path stopped its programs with pkill NAME, where other paths run programs of the same names (Santa, r13, 2026-12-19).
        `Run searches longer than a few seconds through Compute. Stop a program you started by its process id, never by name: other paths run programs of the same names. For scored work use roguescientist score add --path ${ask.path} --note "what changed" for every attempt. Include --score VALUE only for the shared measure.`,
        ...(further ? [`In a decision file for roguescientist compute submit --decision, "session" is "${lead.record.id}" (the conversation that leads this research) and "helpers" is ["${selfId}"] (you).`] : []),
        "## Reporting",
        "Begin with what you learned, where to check it (rows or files) and what remains uncertain. Distinguish a failed test from evidence against an idea.",
        // Reports reach the one that leads, which reads nothing of machines (decision 93); in a run of 2026-12-19 (Santa,
        // r13) two said "hold no machines" and "this path has had no machine since 00:26".
        ...(managed ? ["Leave machines out of a report: they are the compute manager's to give, and the one that leads reads nothing of them. What you need to run is asked of the manager."] : []),
        goesOn
          ? `Your first reply without tool requests ends this turn and records your report for ${asker}. Report new findings as you learn them. While the goal is open your path continues after reports. A turn that runs nothing can end it.`
          : "Your work continues while you use tools. The first reply without tools ends it. Report the result when done or nearly out of time.",
        ...(further ? ["A request for sub agents is an exception. Their reports begin your next turn."] : []),
      ] : []),
      ...(ask.minutes ? [`You have about ${ask.minutes} ${ask.minutes === 1 ? "minute" : "minutes"}: Rogue Scientist ends your work then, so reply with where it stands before that.`] : []),
      ...(!goesOn ? ["When you are done, reply with the result in a form the other agent can use directly."] : []),
      ...(!further ? ["You are not able to bring in further agents."] : []),
    ].filter(Boolean).join("\n") + `\n\nTask:\n${ask.task}`
  }

  /**
   * What a request for research paths came to, as the one that asked reads it when its next turn begins: which
   * paths started and how their tasks read beside those before them. Like the result of any command: the facts, and
   * no advice.
   *
   * From 2026-12-08 it also named the models with no path and the machines given to none, and from then on the one
   * that led filled them: in a run of eight hours it read "Given to no path at work: colab, hf" 16 times and a list of
   * the models with no path 11 times, and started 15 of its 18 requests as one path in place of one that had ended
   * (Santa 2026, 2026-12-18). The machines are said to the compute manager now (toManager), and the models with no
   * path to nobody: the one that leads has the list of them where it chooses.
   */
  private startedText(lead: LiveSession, batch: Batch, count: number): { said: string; acts: boolean } {
    const mine = batch.helpers.slice(-count)
    const model = (h: Helper) => this.lab.session(h.sessionId)?.record.model
    const names = mine.map(h => `${h.path ?? h.name}${model(h) ? ` (${model(h)})` : ""}`)
    let left: string[] = []
    try { left = this.left?.(lead.record.id) ?? [] } catch { /* said without it */ }
    // and how their tasks read beside those of the paths before them (board/lines.ts), which is news with every request
    let alike = ""
    try { alike = this.alike?.(lead.record.id, mine.filter(h => h.path).map(h => ({ name: h.path!, task: h.task, sessionId: h.sessionId }))) ?? "" } catch { /* said without it */ }
    const started = `${names.length === 1 ? "The research path" : `The ${names.length} research paths`} you asked for ${names.length === 1 ? "has" : "have"} started: ${list(names)}.${alike ? ` ${alike}` : ""}`
    // What the services said is news once. A run with a service at its limit had the same lines after every request,
    // also for one path, and each began a turn (a live run, 2026-12-09).
    const unused = left.join("\n"), news = unused !== this.leftSaid.get(lead.record.id)
    if (left.length) this.leftSaid.set(lead.record.id, unused); else this.leftSaid.delete(lead.record.id)
    if (!left.length || !news) return { said: started, acts: false }
    return { acts: true, said: [started, ...left, `From here a turn of yours begins when ${TURN_BEGINS}. What they report is kept in the record (roguescientist paths). Nothing else begins a turn while they are at work.`].join(" ") }
  }
  /** Say what a request for paths came to: at once where a service said something new, and else with the next thing the one that leads has to act on. */
  private saidStarted(lead: LiveSession, batch: Batch, count: number) {
    const { said, acts } = this.startedText(lead, batch, count)
    if (acts) this.beside?.(lead.record.id, said)
    else this.later(lead.record.id, said)
    this.toManager(lead, batch.helpers.slice(-count))
  }
  /**
   * The paths that started. Where a compute manager works it is there from now on and is told nothing: until
   * 2026-12-18 it was told each path with its task and gave each a share from those words, ten seconds after the
   * path began and before it had run anything, and the one that led had written "at most 6 cores" into the tasks
   * (compute/share.ts). Where none can work, the one that leads allots and reads each with what it has, as before.
   */
  private toManager(lead: LiveSession, started: Helper[]) {
    const paths = started.filter(h => h.path)
    if (!paths.length || lead.record.parentId || this.lab.spaceOf(lead) !== "laboratory") return
    if (this.manager.ready(lead.record.id)) return
    const model = (h: Helper) => this.lab.session(h.sessionId)?.record.model
    const has = (h: Helper) => { try { return shareWritten(shareOf(this.lab.store, h.sessionId)?.share.machines ?? []) } catch { return "none" } }
    let free: string[] = []
    try { free = this.computeLeft?.(lead.record.id) ?? [] } catch { /* said without it */ }
    this.tellCompute(lead.record.id, [
      `${paths.length === 1 ? "A research path has" : `${paths.length} research paths have`} started.`,
      ...paths.map(h => `- "${h.path}"${model(h) ? ` (${model(h)})` : ""} has ${has(h)}. It is asked: ${oneLine(h.task, 300)}`),
      ...free,
    ].join("\n"))
  }

  /** Start the helpers of a request and follow each to its end. They are added to the batch, which may be at work already. */
  private launch(lead: LiveSession, batch: Batch, asks: Array<{ ask: HelperAsk; provider: Provider }>): number {
    const leadId = lead.record.id
    const asker = this.lab.providers.get(lead.record.provider)?.name ?? lead.record.provider
    const first = batch.helpers.length
    const own = distinct(asks.map(a => a.ask.task))
    // The goal ended in the turn whose reply asked for these, and nothing has been said to the one that leads since:
    // they are not started. Two paths began so in the second a goal was reached (Kaggle Titanic, 2026-12-15).
    const over = this.goalOver.get(leadId)
    if (!batch.byRogueScientist && !batch.userSelected && over && over.heard === this.heard(lead)) {
      const names = asks.map(a => (a.ask.path ? `"${a.ask.path}"` : a.provider.name))
      ;(batch.unstarted ??= []).push(...names); batch.unstartedAt = over.reached ? "reached" : "ended"
      const said = `The agent asked for ${names.length === 1 ? "a sub agent" : `${names.length} sub agents`} (${list(names)}) in the reply of the turn in which the goal ${over.reached ? "was reached" : "ended"}. ${names.length === 1 ? "It was" : "They were"} not started.`
      this.lab.addNotice(leadId, "info", said)
      this.log(leadId, "helpers.not-started", "roguescientist", said)
      this.changed(leadId)
      return 0
    }
    const unkept: string[] = [], begun: HelperAsk[] = []
    for (const [i, { ask, provider }] of asks.entries()) {
      const session = this.lab.createSession({
        target: { provider: provider.id, model: ask.model ?? this.lab.usualFor(provider.id, "paths") ?? (provider.kind === "model" ? this.defaultModel(provider.id) : undefined), ...(ask.effort ? { effort: ask.effort } : {}) }, cwd: lead.record.cwd, title: `↳ ${ask.path ? `${ask.path} · ` : ""}${titleFrom(own[i]!.startsWith("… ") ? own[i]! : ask.task)}`, parentId: leadId, role: "helper", permissionMode: lead.permissionMode,
      })
      // the share of a path is kept where its jobs are checked against it (roguescientist compute submit reads it)
      // with no compute named it starts with no machine where a compute manager gives it machines when it asks;
      // elsewhere the one that leads names it (held)
      let managed = false
      try { managed = !!this.manager.takes(leadId) } catch { /* as where none is */ }
      const read = ask.path && !lead.record.parentId ? (ask.compute || !managed ? parseShare(ask.compute) : { machines: [] }) : undefined
      // A path whose share could not be kept is not started: started all the same, its jobs were checked against
      // nothing and went to whatever machine was free (an outside review, 2026-12-15). The one that leads is told.
      if (read && !("error" in read)) {
        try { setShare(this.lab.store, session.record.id, { lead: leadId, path: ask.path!, machines: read.machines, at: Date.now(), ...(ask.from ? { from: ask.from } : {}) }) }
        catch (err) {
          unkept.push(`"${ask.path}" (${((err as Error)?.message || "no reason was given").replace(/\s+/g, " ").replace(/[.\s]+$/, "")})`)
          try { this.lab.deleteSession(session.record.id) } catch { /* it stays, with nothing asked of it */ }
          continue
        }
      }
      begun.push(ask)
      batch.helpers.push({ sessionId: session.record.id, agent: provider.id, name: provider.name, task: ask.task, status: "running", started: Date.now(), ...(ask.path ? { path: ask.path } : {}), ...(ask.minutes ? { minutes: ask.minutes } : {}) })
      if (ask.path) { try { this.lab.store.set(pathTimeKey(session.record.id), { started: Date.now(), ...(ask.minutes ? { minutes: ask.minutes } : {}) }) } catch { /* roguescientist paths says it without its time */ } }
      // what it was asked, so that it goes on after a restart where it was at work (resume)
      if (ask.path && !lead.record.parentId && !batch.byRogueScientist && !batch.userSelected) { try { this.lab.store.set(pathAskKey(session.record.id), { lead: leadId, ask, started: Date.now(), ...(ask.minutes ? { minutes: ask.minutes } : {}) } satisfies PathAsk) } catch { /* it ends with the window, as before */ } }
      this.onHelper?.(leadId, session.record.id, batch.helpers.length - 1, first + asks.length)
    }
    const mine = batch.helpers.slice(first)
    if (unkept.length) {
      const said = `${unkept.length === 1 ? `Path ${unkept[0]} was` : `Paths ${list(unkept)} were`} not started: Rogue Scientist could not keep ${unkept.length === 1 ? "its share" : "their shares"} of compute, and a path is not started with a share that is not kept. Nothing else of the request changed. Ask for ${unkept.length === 1 ? "it" : "them"} again.`
      this.log(leadId, "helpers.refused", "roguescientist", said)
      // Where other paths are at work it is said with the next thing the one that leads has to act on. Where none
      // is, the round ends at once and says it in place of a report (finish).
      ;(batch.unkept ??= []).push(...unkept)
      if (batch.helpers.length) this.later(leadId, said)
    }
    if (!mine.length) { this.changed(leadId); return 0 }
    this.log(leadId, "helpers.started", "roguescientist", `Started ${list(mine.map(h => h.name))} for "${lead.record.title}"`, { helpers: mine.map(h => ({ sessionId: h.sessionId, agent: h.agent, task: h.task })) })
    this.changed(leadId)
    batch.work ??= []
    for (const [i, h] of mine.entries()) batch.work.push(this.work(lead, batch, h, begun[i]!, this.brief(lead, begun[i]!, h.sessionId)))
    return mine.length
  }

  /**
   * One helper of a batch, followed to its end: its first message, then for a research path of an open goal its
   * next idea after each report, until its time is up, the goal ends or the one that leads ends it. `first` is the
   * task, or for a path that goes on after a restart what it is told of that.
   */
  private async work(lead: LiveSession, batch: Batch, h: Helper, ask: HelperAsk, first: string) {
      const leadId = lead.record.id
      const asker = this.lab.providers.get(lead.record.provider)?.name ?? lead.record.provider
      const started = Date.now()
      // the time its task gave it: at its end the helper is stopped, with whatever it brought in itself
      // minutes awake: a computer that slept through a path's hour has not given it the hour (src/core/awake.ts)
      const limit = h.minutes ? awakeTimeout(() => {
        if (h.status !== "running" || batch.stopped) return
        h.ended = `Rogue Scientist ended it after the ${h.minutes} ${h.minutes === 1 ? "minute" : "minutes"} its task gave it`
        void this.stop(h.sessionId)
        void this.lab.cancel(h.sessionId, "roguescientist")
      }, h.minutes * 60_000) : undefined
      limit?.unref()
      let end: TurnResult = batch.stopped ? { reason: "cancelled", output: "" } : await this.lab.ask(h.sessionId, first, { source: "collab", from: batch.byRogueScientist || h.of ? "Rogue Scientist" : batch.userSelected ? "you" : asker })
      // a helper that asked for helpers of its own has not answered yet when that turn ends: its answer is what it
      // says once they have reported to it
      const follow = async () => {
        for (let round = 0; round < 8 && !batch.stopped && !h.ended; round++) {
          const more = this.following.get(h.sessionId)
          if (!more) break
          const next = await more
          if (!next) break
          end = next
        }
      }
      // A path of an open goal goes on after each report (goesOn): the report goes to the one that leads at once,
      // and the path is asked for its next idea. What it ran in a turn is counted from its own conversation.
      const ranSoFar = () => this.lab.session(h.sessionId)?.items.filter(item => item.kind === "tool").length ?? 0
      let ran = 0, quiet = 0, went = 0, empty = 0
      for (;;) {
      await follow()
      // The limit of tool calls in one turn is there for a model left alone with a loop. A path that was given its
      // time reaches it by working (80 calls in 19 of its 40 minutes, in a live run, 2026-12-07) and was ended as
      // failed, with its jobs still running. Its time is its limit: the turn goes on as the next one, as it does
      // for the one that leads (board/keep.ts).
      while (h.minutes && !batch.stopped && !h.ended && !this.closing && end.reason === "limit" && /tool rounds/i.test(end.error ?? "")) {
        end = await this.lab.ask(h.sessionId, ROUNDS_GO_ON, { source: "collab", from: "Rogue Scientist" })
        await follow()
      }
      if (end.reason === "completed") quiet = 0
      else if (h.path && !batch.stopped && !h.ended && !this.closing && quiet < 1 && /nothing came from .+ for [\d.]+ minutes/.test(end.error ?? "")) {
        quiet++
        end = await this.lab.ask(h.sessionId, QUIET_GO_ON((end.error ?? "").replace(/[.\s]+$/, "")), { source: "collab", from: "Rogue Scientist" })
        continue
      }
      const now = ranSoFar(), did = now > ran
      ran = now
      if (did) empty = 0
      else if (went > 0 && empty < 1 && this.goesOn(lead, batch, h, end, true)) {
        empty++
        end = await this.lab.ask(h.sessionId, PATH_RAN_NOTHING, { source: "collab", from: "Rogue Scientist" })
        continue
      }
      if (!this.goesOn(lead, batch, h, end, did)) break
      this.reportedBeside(lead, h, end.output)
      went++
      end = await this.lab.ask(h.sessionId, PATH_GO_ON(asker, h.minutes ? Math.max(0, Math.round(h.minutes - (Date.now() - started) / 60_000)) : undefined, h.of ?? h.minutes), { source: "collab", from: "Rogue Scientist" })
      }
      limit?.clear()
      // Rogue Scientist is closing: the path is not at its end, and goes on at the next start (pause, resume)
      if (this.closing) return
      try { this.lab.store.set(pathAskKey(h.sessionId), null) } catch { /* resumed at most once more, and ended then */ }
      h.output = end.output
      h.status = end.reason === "completed" ? "completed" : end.reason === "cancelled" ? "stopped" : "failed"
      if (h.status !== "completed") h.error = end.reason === "cancelled" ? h.ended ?? batch.timedOut ?? "stopped by the person before it finished" : end.error ?? `turn ${end.reason}`
      // its end is written where a compute command reads it: one it left running starts no job after this (share.ts)
      try { this.lab.store.set(pathOverKey(h.sessionId), { at: Date.now(), ...(h.ended ?? batch.timedOut ? { why: h.ended ?? batch.timedOut } : {}) } satisfies PathOver) } catch { /* its jobs are refused by nothing, as before */ }
      this.changed(leadId)
      this.endedBeside(lead, batch, h)
      this.lab.closeIdle(h.sessionId)
  }

  /** Rogue Scientist is closing: each research path at work is written down as paused, to go on at the next start. */
  private closing = false
  pause(now = Date.now()) {
    this.closing = true
    for (const batch of this.batches.values()) for (const h of batch.helpers) {
      if (h.status !== "running" || !h.path) continue
      try { if (this.lab.store.get<PathAsk | null>(pathAskKey(h.sessionId), null)) this.lab.store.set(pathPausedKey(h.sessionId), { at: now } satisfies PathPaused) } catch { /* its last entry says when */ }
    }
  }

  /**
   * The research paths that were at work when Rogue Scientist closed go on, each in its own conversation, for the
   * minutes it had left: the time Rogue Scientist was closed is not counted. Until 2026-12-15 every path ended with
   * the window, and the one that leads started new ones (the comparison with the harnesses of Anthropic and OpenAI,
   * which keep an agent's work across a restart). A path goes on only where the goal of the one that leads is open,
   * the one that leads did not end it, and time is left. Says, for each conversation that leads, the paths that went on.
   */
  resume(now = Date.now()): Map<string, string[]> {
    const went = new Map<string, string[]>(), byLead = new Map<string, Array<{ h: Helper; ask: HelperAsk; first: string }>>()
    let rows: ReturnType<Store["sessions"]> = []
    try { rows = this.lab.store.sessions(1_000_000).filter(r => r.parentId) } catch { return went }
    for (const r of rows) {
      let asked: PathAsk | null = null
      try { asked = this.lab.store.get<PathAsk | null>(pathAskKey(r.id), null) } catch { continue }
      if (!asked?.ask?.path) continue
      const drop = () => { try { this.lab.store.set(pathAskKey(r.id), null); this.lab.store.set(pathPausedKey(r.id), null) } catch { /* looked at again at the next start */ } }
      const lead = this.lab.session(asked.lead), path = this.lab.session(r.id)
      const goal = (() => { try { return this.lab.store.get<KeptSaved | null>(`kept:${asked.lead}`, null) } catch { return null } })()
      const ended = (() => { try { return this.lab.store.get<PathEnded | null>(pathEndedKey(r.id), null) } catch { return null } })()
      // the goal is open as the keeper reads it when it takes the goal up (savedOpen): time left, turns left, its score not reached
      if (!lead || !path || ended || !goal?.objective || !savedOpen(goal, lead.record.cwd, now) || this.lab.spaceOf(lead) !== "laboratory") { drop(); continue }
      if (goal.owner && goal.owner !== this.lab.store.mark() && this.lab.store.live(goal.owner)) continue // another Rogue Scientist keeps it
      if (path.record.status === "working" || path.record.status === "waiting" || this.batches.get(asked.lead)?.helpers.some(h => h.sessionId === r.id)) continue
      let paused: number | undefined
      try { paused = this.lab.store.get<PathPaused | null>(pathPausedKey(r.id), null)?.at } catch { /* read from its entries */ }
      // after a crash nothing was written as it closed: its last entry is when it last worked
      paused ??= (() => { try { return this.lab.store.lastItems(r.id, 1)[0]?.ts } catch { return undefined } })() ?? now
      const used = Math.max(0, paused - asked.started - sleptBetween(asked.started, paused))
      const of = asked.minutes, left = of ? Math.floor(of - used / 60_000) : undefined
      if (left !== undefined && left < 1) { drop(); continue }
      const provider = this.lab.providers.get(r.provider)
      const h: Helper = { sessionId: r.id, agent: r.provider, name: provider?.name ?? r.provider, task: asked.ask.task, status: "running", started: now - used, path: asked.ask.path, ...(left !== undefined ? { minutes: left, of } : {}) }
      try {
        this.lab.store.set(pathPausedKey(r.id), null)
        this.lab.store.set(pathTimeKey(r.id), { started: now - used, ...(of ? { minutes: of } : {}) })
        this.lab.store.set(pathAskKey(r.id), { ...asked, started: now - used })
      } catch { /* it goes on with what it had */ }
      const kin = new Map(rows.map(x => [x.id, x.parentId]))
      const under = (id: string | undefined) => { for (let x = id, n = 0; x && n < 8; x = kin.get(x), n++) if (x === r.id) return true; return false }
      const jobs = (this.jobsNow?.() ?? []).filter(j => under(j.sessionId)).map(j => `${j.id} on ${j.machine}`)
      byLead.set(asked.lead, [...(byLead.get(asked.lead) ?? []), { h, ask: asked.ask, first: PATH_RESUMED(paused, now, left, of, jobs) }])
    }
    for (const [leadId, paths] of byLead) {
      const lead = this.lab.session(leadId)!
      let batch = this.batches.get(leadId)
      const fresh = !batch
      batch ??= { id: uid("b"), leadId, startedAt: now, state: "running", helpers: [], unknown: [] }
      this.batches.set(leadId, batch)
      batch.work ??= []
      for (const p of paths) { batch.helpers.push(p.h); batch.work.push(this.work(lead, batch, p.h, p.ask, p.first)) }
      went.set(leadId, paths.map(p => p.h.path!))
      this.log(leadId, "helpers.resumed", "roguescientist", `Went on after a restart: ${list(paths.map(p => `${p.h.path} (${p.h.name})`))}`)
      this.changed(leadId)
      if (fresh) void this.finish(lead, batch, 0).catch(() => { /* each path's end was said when it happened */ })
    }
    return went
  }

  /**
   * A path that ends while others of its round are still at work is said to the one that leads at once, with what
   * it reports. First this was done for a path that failed: left to the report of the round, one dead in its first
   * seconds was heard of forty minutes later, and the compute it was given stood unused for as long. Then paths
   * were given no time of their own (the person wanted no time limit by default and paths that run long), and a round
   * ends only when its last path does, which may be never: a path that gave up after 22 seconds with nothing held
   * six cores, and the one that leads knew of neither (live runs, 2026-12-07). So every end is said when it happens.
   */
  /**
   * Whether a path goes on after the turn that just ended: it is a research path of the conversation that leads in
   * the Laboratory, the goal of that conversation is open, the turn ended well and ran something, and the one that
   * leads has not ended the path (roguescientist path end). A turn that ran nothing is the path saying it has no more: a
   * path asked only for words ends with its answer, as before.
   */
  private goesOn(lead: LiveSession, batch: Batch, h: Helper, end: TurnResult, did: boolean): boolean {
    if (!h.path || lead.record.parentId || batch.stopped || h.ended || this.closing || end.reason !== "completed" || !did) return false
    const goal = kept.get(lead.record.id)
    // the goal's time is up where its turn has not ended yet to say so: a path begins no further turn under it
    if (this.lab.spaceOf(lead) !== "laboratory" || !goal?.objective || Date.now() >= goal.until) return false
    try { if (this.lab.store.get<PathEnded | null>(pathEndedKey(h.sessionId), null)) return false } catch { /* it goes on */ }
    return true
  }

  /**
   * The report of a path that goes on: kept in the record and sent to nobody (collab/reports.ts). The one that leads
   * reads it when it chooses, and is told when the path ends.
   */
  private reportedBeside(lead: LiveSession, h: Helper, output: string | undefined) {
    const body = (output ?? "").trim()
    try { h.rows = readScoreFile(lead.record.cwd)?.rows.filter(r => String(r.row.path ?? "") === h.path).length } catch { /* counted at its end */ }
    if (!body) return
    try { h.reports = addReport(this.lab.store, h.sessionId, body) } catch { /* it stays in that agent's own conversation */ }
  }

  /** What a path did, said with its end: how long it worked, what it wrote in the score file and how often it reported. */
  private account(lead: LiveSession, h: Helper): string {
    const parts: string[] = []
    if (h.started) parts.push(`It worked for ${span(Date.now() - h.started - sleptBetween(h.started))}${h.of ?? h.minutes ? ` of its ${h.of ?? h.minutes} minutes` : ""}.`)
    try {
      // its rows as every other place reads them (pathsNow): its own by who was writing, not by its name alone
      const read = readScoreFile(lead.record.cwd) ?? undefined
      let writers: ReturnType<typeof rowWriters> | undefined
      try { writers = rowWriters(lead.record.cwd) } catch { writers = new Map() }
      const p = pathsNow(this.lab.store, lead.record.id, read, writers).find(x => x.sessionId === h.sessionId) ?? { rows: 0, scored: 0, unsure: 0 }
      const said = rowsWords(p)
      parts.push(p.rows ? `It wrote ${said.replace(/\.$/, "")}${read?.best ? `; the best of the run is ${precise(read.best.score)}` : ""}.` : p.unsure ? said : "It wrote no row of its own in the score file.")
    } catch { /* said without it */ }
    let count = 0
    try { count = reportsOf(this.lab.store, h.sessionId).length } catch { /* said without it */ }
    if (count) parts.push(`${count === 1 ? "One report of it is" : `${precise(count)} reports of it are`} in the record: roguescientist path ${h.path} gives ${count === 1 ? "it" : "them"}.`)
    return parts.length ? ` ${parts.join(" ")}` : ""
  }

  private endedBeside(lead: LiveSession, batch: Batch, h: Helper) {
    // ended with the goal: all of them end together, and the report of the round says each
    if (h.status === "running" || !h.path || lead.record.parentId || batch.stopped || atGoal(h) || !batch.helpers.some(x => x.status === "running")) return
    let had = ""
    try {
      const share = shareOf(this.lab.store, h.sessionId)?.share
      // what it started and left running is said as it is: those jobs go on with no one to read them
      const kin = new Map(this.lab.store.sessions(1_000_000).map(r => [r.id, r.parentId]))
      const under = (id: string | undefined) => { for (let x = id, n = 0; x && n < 8; x = kin.get(x), n++) if (x === h.sessionId) return true; return false }
      const left = (this.jobsNow?.() ?? []).filter(j => under(j.sessionId))
      const jobs = left.length ? `${left.length === 1 ? "A job" : `${left.length} jobs`} it started still ${left.length === 1 ? "runs" : "run"}: ${list(left.slice(0, 6).map(j => `${j.id} on ${j.machine}`))}.` : ""
      if (jobs) had = ` ${jobs}`
      // The machines it had are free now: said to the compute manager. Until 2026-12-18 the one that leads read
      // "Its compute (local:3 kaggle) is not in use" and "Its model (opus) has no path now" with every end of a
      // path, 16 and 10 times in one night, and answered most of them with a new path (Santa 2026).
      // Where no manager can take it (outside the Laboratory, or none could be started) the one that leads allots,
      // and reads it with the end of the path, as before.
      // Since the manager gives machines to work that is ready, the end of a path begins no turn of it: what the path
      // held is free, and it reads so when the next path asks (three of its sixteen turns were "no change" to this).
      if (share?.machines.length && !this.manager.takes(lead.record.id)) had = `${had} ${left.length ? `Beyond ${left.length === 1 ? "that" : "those"}, its` : "Its"} compute (${shareWritten(share.machines)}) is not in use.`
    } catch { /* said without it */ }
    h.told = true
    const others = batch.helpers.filter(x => x.status === "running").length
    if (h.status === "failed") { this.wake(lead.record.id, `Path "${h.path}" (${h.name}) failed: ${h.error}${/[.!?]$/.test(h.error ?? "") ? "" : "."}${had}`); return }
    // a path that Rogue Scientist ended at its time was in the middle of its work and wrote nothing then: its last kept report is given
    let body = (h.output ?? "").trim(), from = "Its report"
    if (!body) { try { const last = reportsOf(this.lab.store, h.sessionId).at(-1); if (last) { body = last.text.trim(); from = "It was ended in the middle of its work, so this is its last report before that" } } catch { /* said without it */ } }
    const cut = body.length > MAX_RESULT_CHARS ? `${body.slice(0, MAX_RESULT_CHARS)}\n… (cut here; ${body.length - MAX_RESULT_CHARS} more characters are in that agent's own conversation)` : body
    // "was stopped (ended it after the 60 minutes its task gave it)" was how it read (a live run, 2026-12-09)
    const how = h.status === "stopped" ? (/^Rogue Scientist ended it /.test(h.ended ?? "") ? `was ended by Rogue Scientist ${h.ended!.replace(/^Rogue Scientist ended it /, "")}` : `was stopped${h.ended ? ` (${h.ended})` : ""}`) : "has ended"
    this.wake(lead.record.id, `Path "${h.path}" (${h.name}) ${how}, ${others} other ${others === 1 ? "path is" : "paths are"} still at work.${this.account(lead, h)}${had} ${from}, as it wrote it and not checked by anyone:\n\n${cut || "(no reply)"}`)
  }

  private async run(lead: LiveSession, batch: Batch, asks: Array<{ ask: HelperAsk; provider: Provider }>, dropped: number): Promise<TurnResult | undefined> {
    const leadId = lead.record.id
    const asker = this.lab.providers.get(lead.record.provider)?.name ?? lead.record.provider
    batch.state = "running"
    batch.requestId = undefined
    this.spent.set(leadId, (this.spent.get(leadId) ?? 0) + asks.length)
    // tasks that begin alike are titled by where they differ: two panes both headed "Try one idea of your own in
    // the…" could not be told apart (Experiment 010)
    const begun = this.launch(lead, batch, asks)
    // Research paths run beside the one that leads, not in its place: its turn ended with the request, and where a
    // goal is open its next turn begins with the keeper's one line (src/board/keep.ts), once for this round. Nothing
    // is said about what to do in it.
    if (begun && !batch.byRogueScientist && !batch.userSelected && !lead.record.parentId && batch.helpers.every(h => h.path)) { try { this.saidStarted(lead, batch, begun) } catch { /* it goes on when the report comes */ } }
    return this.finish(lead, batch, dropped)
  }

  /** Waits for every helper of a batch, then gives the one that asked what they came to. */
  private async finish(lead: LiveSession, batch: Batch, dropped: number): Promise<TurnResult | undefined> {
    const leadId = lead.record.id
    // every helper of the batch, also the ones started beside the first while these were at work
    for (let seen = 0; seen < (batch.work?.length ?? 0);) { const upTo = batch.work!.length; await Promise.all(batch.work!.slice(seen, upTo)); seen = upTo }
    if (this.closing) return undefined

    this.batches.delete(leadId)
    if (batch.byRogueScientist) this.answers.set(leadId, batch.helpers.some(h => !!(h.output ?? "").trim()))
    this.changed(leadId)
    this.log(leadId, "helpers.finished", "roguescientist", batch.helpers.map(h => `${h.name}: ${h.status}`).join(", "))
    if (!this.lab.session(leadId)) return undefined // the asking conversation was removed in the meantime
    if (batch.stopped) {
      for (const h of batch.helpers) this.lab.closeIdle(h.sessionId)
      this.lab.addNotice(leadId, "info", "You stopped the agents this conversation asked for. Nothing was sent back; reply to tell the agent how to go on."); return undefined
    }
    // ended with a goal the person ended: what was ended is said in the conversation (endAtGoal), and no turn begins
    if (batch.quiet) { for (const h of batch.helpers) this.lab.closeIdle(h.sessionId); return undefined }
    this.unreported.set(leadId, batch)
    this.changed(leadId)
    const reportText = this.report(batch, dropped)
    for (const h of batch.helpers) this.lab.closeIdle(h.sessionId)
    try { return await this.lab.ask(leadId, reportText, { source: "collab", from: "Rogue Scientist" }) }
    finally { if (this.unreported.get(leadId) === batch) this.unreported.delete(leadId) }
  }

  /** What the asking agent receives: each helper's own words, marked with how it ended. Nothing is summarised or judged here. */
  private report(batch: Batch, dropped: number): string {
    const none = !batch.helpers.length && !!(batch.unkept?.length || batch.unstarted?.length)
    const over = batch.helpers.find(atGoal)?.ended
    const parts = [none ? "Nothing of what you asked for was started."
      : over ? `The goal ${over === GOAL_REACHED ? "is reached" : "has ended"}, and Rogue Scientist ended the agents you had asked for that were at work for it. How each stands:`
      : batch.byRogueScientist && batch.timedOut ? `${BROUGHT_IN}${batch.byRogueScientist}, and it did not answer in time.`
      : batch.byRogueScientist ? `${BROUGHT_IN}${batch.byRogueScientist}. It has finished.`
      : batch.userSelected ? "The helper selected by the user has finished." : batch.helpers.length === 1 ? "The agent you asked for has finished." : "The agents you asked for have finished."]
    for (const h of batch.helpers) {
      if (h.told) { parts.push(`## ${h.name} (${h.agent}), path "${h.path}": ${h.status === "completed" ? "finished" : h.status === "stopped" ? "stopped" : `failed: ${h.error}`}. You were given its report when it ended.`); continue }
      // Ended with the goal, in the middle of its work: said by its path and its model, with what it did and its last
      // kept report. Four paths ended so read as four headings alike, each with its whole task and "(no reply)"
      // (Kaggle Titanic, 2026-12-15).
      if (atGoal(h)) {
        const lead = this.lab.session(batch.leadId), model = this.lab.store.session(h.sessionId)?.model
        let words = (h.output ?? "").trim(), from = "What it had written"
        if (!words) { try { const last = reportsOf(this.lab.store, h.sessionId).at(-1); if (last) { words = last.text.trim(); from = "Its last report before that" } } catch { /* said without it */ } }
        const kept = words.length > MAX_RESULT_CHARS ? `${words.slice(0, MAX_RESULT_CHARS)}\n… (cut here; ${words.length - MAX_RESULT_CHARS} more characters are in that agent's own conversation)` : words
        parts.push(`## ${h.path ? `Path "${h.path}"` : h.name} (${h.path ? `${h.name}${model ? `, ${model}` : ""}` : h.agent}) was ended by Rogue Scientist because the goal ${h.ended === GOAL_REACHED ? "is reached" : "has ended"}.${h.path && lead ? this.account(lead, h) : ""} ${kept ? `${from}, not checked by anyone:\n\n${kept}` : "It had written no report."}`)
        continue
      }
      const body = (h.output ?? "").trim()
      const cut = body.length > MAX_RESULT_CHARS ? `${body.slice(0, MAX_RESULT_CHARS)}\n… (cut here; ${body.length - MAX_RESULT_CHARS} more characters are in that agent's own conversation)` : body
      parts.push(`## ${h.name} (${h.agent}): ${h.status === "completed" ? "finished" : h.status === "stopped" ? (h.ended ?? batch.timedOut ? `stopped by Rogue Scientist: ${(h.ended ?? batch.timedOut)!.replace(/^Rogue Scientist /, "")}` : "stopped by the person before it finished") : `failed: ${h.error}`}\nTask: ${oneLine(h.task, 300)}\n\n${cut || "(no reply)"}`)
    }
    if (batch.unknown.length) parts.push(`Not available here, so never started: ${batch.unknown.join(", ")}.${this.keptNote(batch.unknown)}`)
    if (batch.unkept?.length) parts.push(`Not started, because Rogue Scientist could not keep ${batch.unkept.length === 1 ? "its share" : "their shares"} of compute, and a path is not started with a share that is not kept: ${batch.unkept.join(", ")}. Ask for ${batch.unkept.length === 1 ? "it" : "them"} again.`)
    if (batch.unstarted?.length) parts.push(`Not started, because the goal ${batch.unstartedAt === "ended" ? "ended" : "was reached"} in the turn that asked for ${batch.unstarted.length === 1 ? "it" : "them"}: ${batch.unstarted.join(", ")}.`)
    if (none) return parts.join("\n\n")
    if (dropped) parts.push(`${dropped} more ${dropped === 1 ? "helper was" : "helpers were"} asked for than may start at once and ${dropped === 1 ? "was" : "were"} not started.`)
    parts.push("These are the helpers' own reports, not checked by anyone. Continue with the person's request.")
    parts.push("Helper session IDs for trial records: " + batch.helpers.map(h => h.name + " " + h.sessionId).join(", "))
    return parts.join("\n\n")
  }

  /** Who stopped what a conversation had asked for last: the person, or the end of its goal. */
  private stoppedBy = new Map<string, "person" | "goal">()
  /** How many messages a conversation had been sent when its goal ended, and whether it was reached: a request in the reply before that is not started (launch). */
  private goalOver = new Map<string, { heard: number; reached: boolean }>()
  private heard(lead: LiveSession): number { let n = 0; for (const i of lead.items) if (i.kind === "user") n++; return n }
  /** The conversations whose sub agents the person is stopping right now: the goal that ends with that stop ends nothing a second time. */
  private stopping = new Set<string>()
  /** Stops the jobs these conversations and the sub agents below them started and that have not ended, and says how many (src/boot.ts). */
  endJobs?: (sessionIds: string[]) => Promise<number>
  /**
   * The goal of a conversation has ended: what was at work for it is ended. Its research paths and other sub
   * agents, the literature survey and the views from outside are stopped, a request that waits for the person is
   * closed, and the jobs the sub agents started are stopped. The jobs of the one that leads are its own and go on.
   * The person decided it (2026-12-15), first for a goal that is reached and then for every end: in a run on Kaggle
   * Titanic ten jobs of a path ran on for minutes with every conversation idle, and two paths worked on after the
   * goal. `how`: the score was reached, the person ended the goal, or it ended in another way (its time, the agent's
   * word, a fault). What the sub agents had brought is said to the one that leads once, in the report of the round,
   * and their ends begin no turn each. Where the person ended the goal nothing is sent to it at all, as when they
   * stop its paths.
   */
  async endAtGoal(leadId: string, how: "reached" | "ended" | "person" = "reached") {
    if (this.stopping.has(leadId)) return
    // the compute manager ends with the goal: a goal set later starts its own with the first path
    void this.manager.end(leadId, how === "person" ? "user" : "roguescientist")
    const lead = this.lab.session(leadId), reached = how === "reached"
    if (lead) this.goalOver.set(leadId, { heard: this.heard(lead), reached })
    const batch = this.batches.get(leadId), goal = reached ? "The goal is reached" : "The goal has ended"
    if (batch?.state === "asking") { this.withdraw(batch, `${goal}, so the request for help was closed. Nothing was started.`); return }
    const agents = batch && !batch.stopped ? batch.helpers.filter(h => h.status === "running") : []
    const survey = this.surveying.get(leadId)?.sessionId, thinkers = [...(this.thinkers.get(leadId) ?? [])].filter(id => { const st = this.lab.session(id)?.record.status; return st === "working" || st === "waiting" })
    if (!agents.length && !survey && !thinkers.length) return
    this.stops.set(leadId, this.stopsOf(leadId) + 1); this.stoppedBy.set(leadId, "goal")
    for (const h of agents) h.ended = reached ? GOAL_REACHED : GOAL_OVER
    if (batch && how === "person") batch.quiet = true
    const ids = [...agents.map(h => h.sessionId), ...(survey ? [survey] : []), ...thinkers]
    // a sub agent's own sub agents end with it
    await Promise.all([...agents.map(h => this.stop(h.sessionId)), ...ids.map(id => this.lab.cancel(id, how === "person" ? "user" : "roguescientist").catch(() => { /* it ends at its time */ }))])
    let jobs = 0
    try { jobs = (await this.endJobs?.(ids)) ?? 0 } catch { /* said without them */ }
    const paths = agents.filter(h => h.path).length, others = agents.length - paths
    const what = [
      paths ? (paths === 1 ? "the research path at work" : `the ${paths} research paths at work`) : "",
      others ? (others === 1 ? "the sub agent at work" : `the ${others} sub agents at work`) : "",
      survey ? "the literature survey" : "",
      thinkers.length ? (thinkers.length === 1 ? "the view from outside that was being written" : `the ${thinkers.length} views from outside that were being written`) : "",
    ].filter(Boolean)
    const said = `${goal}: Rogue Scientist ended ${list(what)}${jobs ? ` and stopped the ${jobs === 1 ? "job" : `${jobs} jobs`} ${ids.length === 1 ? "it" : "they"} had started and that had not ended` : ""}. The jobs of the agent that leads are its own and were not stopped.${how === "person" && agents.length ? " Nothing was sent to the agent; reply to tell it how to go on." : ""}`
    this.lab.addNotice(leadId, "info", said)
    this.log(leadId, "helpers.ended-at-goal", "roguescientist", said, { ended: ids, jobs, how })
    this.changed(leadId)
  }
  /**
   * Stop everything a conversation asked for: an open request is closed, working helpers are stopped. Only the person
   * stops them this way (the stop key while the conversation waits on its paths, or "stop all").
   */
  async stop(leadId: string) {
    const batch = this.batches.get(leadId)
    // The literature survey and the views from outside are conversations of their own beside the paths, and are
    // stopped with them: what they come to after this is kept and begins no turn (stops).
    const beside = [this.surveying.get(leadId)?.sessionId, ...(this.thinkers.get(leadId) ?? [])].filter((id): id is string => !!id)
    void this.manager.end(leadId, "user")
    if (!batch && !beside.length) return
    this.stops.set(leadId, this.stopsOf(leadId) + 1); this.stoppedBy.set(leadId, "person")
    const ending = beside.map(id => this.lab.cancel(id).catch(() => { /* it ends at its time */ }))
    if (batch?.state === "asking") { this.withdraw(batch, "You closed the request for help. Nothing was started."); await Promise.all(ending); return }
    if (batch) batch.stopped = true
    this.log(leadId, "helpers.stopped", "user", "Stopped the agents this conversation asked for")
    // A goal it was kept at ends with them, as when the person stops its turn: the stop key does one thing whatever
    // the agent was doing. Kept, the goal sent it on nine minutes later, and it started six more paths and spent a
    // service's usage limit, though the person had been told it waits for their word (Kaggle Titanic, 2026-12-15).
    // the goal that ends here ends nothing a second time: what was at work is being stopped by this very stop
    const goal = kept.has(leadId), running = (batch?.helpers ?? []).filter(h => h.status === "running")
    this.stopping.add(leadId)
    try { keeping.keeper?.stop(leadId, batch ? "you stopped its research paths" : "you stopped what it had asked for", undefined, "person") } finally { this.stopping.delete(leadId) }
    // a helper's own helpers end with it
    await Promise.all([...ending, ...running.flatMap(h => [this.stop(h.sessionId), this.lab.cancel(h.sessionId)])])
    // A goal that ends stops the jobs of what was at work for it (endAtGoal). Here the stop itself ended the goal and
    // what was at work, so endAtGoal found nothing left to end, and the jobs ran on with no conversation to read them
    // (found by a test of this stop with a goal kept, 2026-12-15). They are stopped here, and that is said.
    const stopped = [...running.map(h => h.sessionId), ...beside]
    if (!goal || !stopped.length) return
    let jobs = 0
    try { jobs = (await this.endJobs?.(stopped)) ?? 0 } catch { /* nothing is said of jobs that could not be read */ }
    if (!jobs) return
    const said = `Rogue Scientist stopped the ${jobs === 1 ? "job" : `${jobs} jobs`} that the agents you stopped had started and that had not ended. The jobs of the agent that leads are its own and were not stopped.`
    this.lab.addNotice(leadId, "info", said)
    this.log(leadId, "helpers.jobs-stopped", "roguescientist", said, { ended: stopped, jobs })
  }
  /**
   * A request that started nothing, in a conversation kept working while the person is away: nobody would tell the
   * agent, which would wait for a report that never comes. It is told in one line, and goes on without the helpers.
   */
  private tellIfAway(leadId: string, why: string) {
    if (!kept.has(leadId)) return
    void this.lab.send(leadId, `Rogue Scientist: the helpers you asked for were not started, because ${why}. Go on without them.`, { source: "collab", from: "Rogue Scientist" })
  }
  /** Close a request nobody answered on its own terms. */
  private withdraw(batch: Batch, why: string) {
    this.batches.delete(batch.leadId)
    if (batch.requestId) this.lab.withdrawQuestion(batch.askedIn ?? batch.leadId, batch.requestId, "Closed")
    this.lab.addNotice(batch.leadId, "info", why)
    this.log(batch.leadId, "helpers.declined", "user", "Request for help closed")
    this.changed(batch.leadId)
  }

  private changed(leadId: string) { this.lab.bus.emit("helpers"); this.lab.bus.emit(`session:${leadId}`) }
  private log(leadId: string, type: string, source: "agent" | "roguescientist" | "user", summary: string, data?: unknown) {
    if (this.lab.store.closed || !this.lab.session(leadId)) return
    this.lab.store.logEvent({ sessionId: leadId, type, source, summary, data })
    this.lab.bus.emitSoon("events", 150)
  }
}

