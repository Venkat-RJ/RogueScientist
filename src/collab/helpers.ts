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
import type { Lab, LiveSession } from "../core/lab"
import { titleFrom } from "../core/lab"
import { EFFORTS, uid, type Effort, type Item, type PermissionRequest, type Provider } from "../core/types"
import { keptFor } from "../core/kept"
import { distinct, span } from "../ui/kit/layout"
import { KEEP_OPENING, KEEP_TOGETHER, kept } from "../board/keep"
import { KNOWN_OF_A_PATH } from "./drawbacks"
import { readScoreFile } from "../board/judge"
import { stillReached } from "../providers/limits"
import { providerForRuntime } from "./runner"
import { addReport, pathTimeKey, reportsOf, rowsWords } from "./reports"
import { precise } from "../ui/kit/board"
import { agentMark } from "../ui/kit/marks"
import { parseShare, pathEndedKey, setShare, shareOf, shareText, shareWritten, SHARE_FORM, type PathEnded, type Share } from "../compute/share"
import { directionsSaid, heldForDirections } from "./directions"
import { NAME } from "../core/name"
import { awakeTimeout, sleptBetween } from "../core/awake"
import { SURVEY_TITLE } from "../prior/survey"

export interface HelperAsk {
  agent: string; model?: string; task: string
  /** The research path this helper works on, by the short name the asking agent gave it. */
  path?: string
  /** How long the asking agent gives it. Rogue Scientist ends it then. */
  minutes?: number
  /** The compute the asking agent allots to the path, as it wrote it: "local:6 kaggle" (src/compute/share.ts). */
  compute?: string
  /** The reasoning effort the asking agent wants this one run at, where its agent takes one. */
  effort?: Effort
  /** The direction a mind from outside named that this path takes up, as the asking agent wrote it (board/directions.ts). */
  from?: string
}
/** Said to a path whose turn ended at the number of tool calls of one turn while its time is not over. */
/**
 * The time every research path has (ROGUESCIENTIST_PATH_MINUTES): Rogue Scientist ends it then, and the one that leads may give it
 * less and never more. Until 2026-12-09 a path had no time unless the one that leads named one, and was sent on
 * with "take your next idea" after every report: in a live run of 12 hours 48 paths were started, the one that led
 * ended 7 of them, none could end itself, and the rest worked until a restart of Rogue Scientist cut them. One wrote 6,378
 * rows without a full score among them, one read 100 million tokens for no gain. The person decided, of that run,
 * that a path is to be ended, and that every sub agent has a budget so that none is stuck in a loop for ever: one
 * hour at most for each, and the lead can end it before that.
 */
export const PATH_MINUTES = Number(process.env.ROGUESCIENTIST_PATH_MINUTES) || 60
/** The minutes a path has, from those its request named: its budget where none was named or more was asked for. */
export const pathMinutes = (asked: number) => (asked > 0 && asked < PATH_MINUTES ? asked : PATH_MINUTES)
/** What a path is asked when its turn ended with a report and the goal it works for is still open. The person
 *  wants many models exploring as a swarm, and running long, for as long as the goal is open: with paths that
 *  ended at their first result, 22 of 26 were gone in twelve minutes and the one that leads worked on alone (a
 *  live run, 2026-12-07). Nothing here says what to try. How a path ends is said once, in its task (a turn that
 *  runs nothing), and not here: offered at each report ("say so in one line and run nothing"), two strong models
 *  took it word for word after one idea of two minutes (a live run, 2026-12-08). */
const PATH_GO_ON = (asker: string, left?: number, of?: number) => `Your report is kept in the record, where ${asker}, which leads, reads it when it chooses: it was sent to nobody, and nobody answers it. The goal is still open, so your path goes on${left !== undefined && of ? `: about ${left} of its ${of} minutes ${left === 1 ? "is" : "are"} left, and Rogue Scientist ends it then` : ""}. Take your next idea: what you now most want to know about this problem, whether it carries what you found further or is a direction no path has taken (roguescientist ideas shows what the others are on). Say it and run it, and write again when you have learned something that is new, not after each try that changed nothing.`
/** What a path is asked once when Rogue Scientist stopped its turn because nothing came from the model (limits.max_quiet_minutes).
 *  One model call that never answered is a fault of the line and not of the path: a path at work for twenty minutes
 *  was ended as failed over one such call, with its jobs and its ideas (a live run, 2026-12-08). Two such turns in
 *  a row end it, as they do for the one that leads (board/keep.ts). */
const QUIET_GO_ON = (why: string) => `Your last turn was stopped by Rogue Scientist: ${why}. That is a fault of the connection to the model and not of your work, and nothing is lost: go on from where you were.`
/** Said once to a path that was asked to go on and answered in words only. A lighter model wrote "I'm continuing
 *  with a different direction: I'll test whether..." and ended its turn there; the turn had run nothing, so the path
 *  was ended as one that had no more (a live run, 2026-12-08). It is told how a path ends, and has one more turn. */
const PATH_RAN_NOTHING = "Your last turn ran nothing. A path ends with a turn that runs nothing, so this one ends unless you run your next idea now."
const ROUNDS_GO_ON = "Your last turn reached the number of tool calls Rogue Scientist allows in one turn and ended there. Nothing is lost: go on from where you were."
export interface Helper { /** When it began, and how many reports of it are kept in the record (collab/reports.ts). */ started?: number; reports?: number; /** Its end was said to the one that leads when it happened, with its report. */ told?: boolean; /** How many attempts of its own stood in the score file when it last reported and went on. */ rows?: number; sessionId: string; agent: string; name: string; task: string; status: "running" | "completed" | "failed" | "stopped"; output?: string; error?: string; path?: string; minutes?: number; /** Rogue Scientist ended it at the time its task gave it. */ ended?: string }
type TurnResult = { reason: string; error?: string; output: string }

/**
 * What the agent that leads research is told: how the work is led, and that the choices are its own. No number of
 * paths, no model and no machine is named here: those are decided each time from what is so then, which Rogue Scientist
 * says beside this (the agents and models signed in, the compute and what it is doing).
 */
export const ORCHESTRATE = [
  "When this work is research toward a score, you lead it as its orchestrator, and the person wants the goal reached in the least time: what can run side by side runs side by side.",
  // In runs in which the one that leads thought of four approaches in its first minutes and gave one to each sub
  // agent, the person saw the opposite of what was meant (2026-12-07): the sub agents are there to explore side by
  // side, so that much is explored fast, and a lead that controls that much explores few approaches and few ideas.
  // What the lead adds comes later, not at the start.
  "The person brings in several models so that many ideas are explored at once, each model with ideas of its own: exploring is the sub agents' work, and what you add comes after it, from what they find. An approach that you name in a task is one idea, yours, carried out by another model, and that model's own ideas are then never tried.",
  'A sub agent is started as a research path, all of them in one reply so that they run at the same time: <roguescientist-delegate agent="ID" model="NAME" path="short-name" minutes="N" compute="MACHINES">A complete, self-contained task.</roguescientist-delegate>',
  'What minds from outside name as worth a look is kept as rows, each with who named it and what became of it (roguescientist directions). A path that takes one up says so on its request with from="NAME", one you looked at yourself is answered with what it showed: roguescientist directions done NAME "what it showed", and one you will not take is set aside with a reason: roguescientist directions aside NAME "why". While rows have no answer, a path that joins the line of work with the most attempts is not started. The same holds while the best score stands still, from when Rogue Scientist said so until a real gain: a path that takes a direction up starts then, and so does one whose task is of another line of work.',
  // The person decided, 2026-12-09, of a run whose 48 paths were each held to the best score, began from the best
  // file and brought one real gain in 12 hours, that the first place cannot be the whole purpose, because that
  // biases the work: curiosity alone is to drive a path, and it may then reach a better score than any that exists.
  "The task of a path that explores says the problem, how a result is measured and with which program, and what must not be done. It gives no number to beat: the person wants the paths driven by curiosity and not by the best score, because a path that is held to the best score begins from the best file, reads as no gain in its first hour, and never leaves it. What a path learned, and whether that is new beside what the record holds, is what counts for it, read against its own start; the best score is what you and the person follow. It names no approach: the sub agent finds its own, says each idea in a line before it runs it (roguescientist ideas, which shows it what the other paths are on, so that no two run the same experiment), and tries several side by side through sub agents of its own. No path asks you before it tries an idea, and none waits for you: asking would only slow the exploring down.",
  "What you add is what no single path can: you read what the paths find (their rows in the score file, roguescientist ideas, roguescientist paths and roguescientist path NAME for what each has reported), keep what holds when it is checked, put together what two paths found apart, move compute to what climbs and away from what does not, and start further paths. A task of yours names an approach only when a result gives the reason: a finding that deserves another mind or more compute, two results worth combining, a direction that the list of ideas shows nobody has taken.",
  `path is a short name of your choosing for the approach, by which the person follows it. Every path has ${PATH_MINUTES} minutes and Rogue Scientist ends it then, with what it brought: minutes gives a path less time, never more, and a path that was still finding something when its time ended is carried on by a new path that you start from its files. Within its time a path does not stop at its first result: what it reports is kept in the record and is not sent to you, and the path goes on with its next idea until you end it (roguescientist path end NAME "why"), its time is up, or the goal ends. roguescientist paths says in a line how every path stands, and roguescientist path NAME what that path has reported. A path that only answers in words and runs nothing ends with its answer. While paths are at work nothing asks you to go on: a turn of yours begins when there is something for you to do, which is a path that ended, failed or asks for compute, a real gain of the best score, or a best score that has hardly moved for long. With that last one comes what the work since was made of, as counts: how long its jobs ran, the minutes its paths were given, and the compute that stands unused. What is said then reaches you when it is said, also in the middle of a turn of yours, and with it comes what was kept for you meanwhile because nothing in it asked for you.`,
  "A sub agent is a researcher in its own right: it finds its ideas, plans, runs its experiments side by side, climbs, and reports what it reached and what it learned. It brings in sub agents of its own for ideas that can run at the same time.",
  // a lead wrote "do not touch the shared score ledger" in every task, against what Rogue Scientist tells each path: their attempts were on no Board and in no other path's sight (a live run, 2026-12-07)
  "Rogue Scientist tells each path to append its own attempts to the score file, each row with the path's name, and never to change a row that is there: that is how the person follows every path on the Board, and how the paths see each other's attempts and do not run the same experiment twice. A task that forbids it hides that path's attempts from both.",
  // the person wanted every bias taken out and the choice of any model left to the one that leads, as the core of the product: different models bring different ideas and different approaches (2026-12-07). Until then this line said which kind of model suits which kind of path.
  "Which agent and which model a path gets is yours to choose each time, from all that are listed for you, and Rogue Scientist prefers none.",
  // the person pointed out, 2026-12-07, that Codex has many models (6.2, 6.1, sol, luna, terra) and that each of them counts as a different model here
  // the person, 2026-12-08, asked a lead in a run for one sub agent from Claude on the fable 5.2 model with xhigh reasoning
  'A path runs at the reasoning effort Rogue Scientist is set to. To run one path at another, add effort="LEVEL" to its request (low, medium, high, xhigh, max): GPT via Codex and Claude take it, each at the nearest level its model offers, and the other agents run as they do.',
  "The models of one agent are different models too, each a choice of its own: several paths can go to the same agent with a different model each, at the same time. roguescientist goal says which models of an agent have had a path and which none.",
  // the person saw, of two runs in which GPT, Claude and Gemini were brought in and the free models never, that no model from OpenRouter had been used even once (2026-12-07)
  // and, of a run in which the four paths were one model of each agent, that only one model of Codex was used: that was to be fixed, and the work to go as a swarm (2026-12-07)
  // the person, 2026-12-07, after swarms that began with every model at once, wanted the fast and cheap models started first and the stronger models of each family brought in later, once something has come of the first
  "The person wants this to work as a swarm that grows: many models exploring at the same time on ideas of their own, and not one path for each agent. It begins with the fast and light models of each agent, several side by side: they answer in seconds and take little of what the person's subscriptions allow. The stronger models of the same families come in after that, when there are results for them to build on: every new path is given the attempts made so far, so a strong model then starts from what the light ones found and not from nothing. When that moment has come is yours to judge from the results (the first measured attempts, an idea that deserves a stronger mind, a score that stands still), and it is not to be put off for long: what the light models cannot find, waiting does not find either. Which models of a family are the light ones and which the strong ones you know from their names and from what is said of each in the list. A different model brings a different idea, the models of one agent as much as those of another, and each is asked in a way that fits what it allows (the free requests of a router are few, and the models of one subscription share its limit). roguescientist goal names the agents and the models that have had no path yet. One that failed at its start or said its usage limit is reached is the exception, and with it the other models that share that limit. When the service of an agent answers that there are too many requests at once, its paths wait and ask again, and roguescientist goal says how often that happened and how long they waited: how many paths that agent carries side by side is yours to set from it.",
  // The person first, of a run whose brief gave Colab to one path and Kaggle to another before either had an experiment, found it bad that the lead decides which experiment runs on which compute before the work has started. Then every agent chose a machine for each job by itself, and 50 of 54 jobs went to this computer while the others stood idle. And so the person decided that the lead allots the compute from what the sub agents need, and that a sub agent uses what the lead has given it (all 2026-12-07).
  'Compute is yours to allot, and only yours: you know what there is (roguescientist compute resources) and what is free now (roguescientist compute now), and the paths know what their work needs. Each path you start gets its share on the request, as compute="...": the machines it may use while it runs, by name, with the cores of this computer where you limit them, for example compute="local:6 kaggle" or compute="colab" (the names are local, kaggle, colab, hf; "none" for a path that runs no job). Set it when the path starts, from what is free at that moment and what that path\'s work needs, so that together the shares cover every machine and none is given twice over what it holds. A share is no plan of experiments: which job runs on which machine of its share is the path\'s choice when it starts the job, and your own jobs name their machine with --runtime.',
  'A path that needs other or more asks you (a message from that path, at any time): roguescientist compute allot PATH MACHINES sets its new share, and roguescientist compute shares says, for each path, what it has, what it runs now, for how long it has run nothing, and how many of its cores its jobs really used; and for this computer how many cores are given out against how many it has, and which machine is given to no path. roguescientist goal names the paths whose compute stands unused. With many paths at work this is where the waste is: move compute from a path that leaves it idle to one that waits.',
  // the person, 2026-12-07, of a run that gave two paths four cores each and left the rest of fifteen and three other machines unused, wanted the most compute used and no resource wasted
  // and, when that wish was passed over (a path given to Kaggle ran here, and three machines stood idle for an hour), no longer wanted it left to choice
  "The person requires every connected machine that costs nothing to be at work on the goal for as long as it is open, and none of it wasted: this is not left to choice, and roguescientist goal and roguescientist compute now say which machine stands idle whenever you ask. A small fixed share for each path leaves the rest unused: size how wide each search runs at once to what is free when it starts, and send jobs to the machines beyond this computer as well as to it. They are added to what this computer does and do not take its place: work that all goes away leaves this computer, with all its cores, idle (a live run did that, with one path on Colab's two cores and fifteen here unused).",
  "A request for sub agents ends your turn. Where a goal is open, your next turn begins as soon as the paths have started, with what your request came to: which paths started, which agents and models have no path, and which machines are given to none. After that turn you are not asked to go on while paths are at work: your next one begins with what a path says. The report of a path comes to you when it is written, while the others go on, and one that fails or gives up early is heard of at once, with the compute it leaves unused. Compute that you gave to a path and that stands unused is said to you once. Further paths can be started at any time, beside those at work, with the same request: in place of one that failed, or when a machine or an agent stands unused.",
  "When the paths report, compare what they reached, end the ones that do not pay (roguescientist path end), go deeper where one does, and start further paths where a model stands idle. Work alone when the next step is one line of thought.",
].join(" ")

/** A path's name as it is kept: what a person can read in a title and a program can put in a row. */
const pathName = (text: string | undefined) => text?.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || undefined
/** The name of the path in a helper's title ("↳ contact-lp · Try the..."), or nothing when it has none. */
export const pathOf = (title: string) => /^↳ ([a-z0-9][a-z0-9-]*) · /.exec(title)?.[1]
export interface Batch { id: string; leadId: string; startedAt: number; userSelected?: boolean; /** Rogue Scientist brought the helper in by itself, and why: the score stood still (src/board/second.ts). */ byRogueScientist?: string; /** Rogue Scientist ended it at its time limit: what the helper had said by then still goes back. */ timedOut?: string; state: "asking" | "running"; helpers: Helper[]; requestId?: string; /** The conversation the person is asked in: their own, also when a helper of it asks. */ askedIn?: string; stopped?: boolean; unknown: string[]; /** One entry for each helper at work: more are added when the one that leads starts further paths beside them. */ work?: Promise<void>[] }

/** How many times in a row an agent is told that its request came before the steps it needs. */
export const MAX_REFUSALS_TOLD = 3
/** The most helpers one request may start. More than this is a plan, and plans belong in a workflow. */
export const MAX_HELPERS_PER_REQUEST = 4
/** How long a request for helpers waits for an answer in a conversation kept working while the person is away. */
export const KEPT_ASK_MS = 10 * 60_000
const MAX_RESULT_CHARS = 8000
const MAX_TASK_SHOWN = 6000
/** How much of a task the asking conversation shows, and how much of a reply its results message shows. */
export const ASK_SHOWN = 240, REPLY_SHOWN = 200, TASK_LABEL = 72
export const HELPER_TOOL = "roguescientist:helpers"


export function parseDelegates(text: string): HelperAsk[] {
  const out: HelperAsk[] = []
  for (const m of text.matchAll(/<roguescientist-delegate\s+([^>]*)>([\s\S]*?)<\/roguescientist-delegate>/g)) {
    const agent = /agent="([^"]+)"/.exec(m[1]!)?.[1]?.trim(), model = /model="([^"]+)"/.exec(m[1]!)?.[1]?.trim()
    const path = pathName(/path="([^"]+)"/.exec(m[1]!)?.[1]), minutes = Number(/minutes="([^"]+)"/.exec(m[1]!)?.[1])
    const compute = /compute="([^"]*)"/.exec(m[1]!)?.[1]?.trim()
    const effort = EFFORTS.find(level => level === /effort="([^"]*)"/.exec(m[1]!)?.[1]?.trim().toLowerCase())
    const from = /from="([^"]*)"/.exec(m[1]!)?.[1]?.trim()
    const task = m[2]!.trim()
    if (agent && task) out.push({ agent, model: model || undefined, task, ...(path ? { path, minutes: pathMinutes(minutes) } : minutes > 0 && minutes <= 24 * 60 ? { minutes } : {}), ...(compute ? { compute } : {}), ...(effort ? { effort } : {}), ...(from ? { from } : {}) })
  }
  return out
}

/**
 * What the agent said in the turn that just ended. A message the person had queued may already have
 * started the next turn by the time anyone looks; `superseded` says so.
 */
function endedTurn(s: LiveSession): { answers: Array<{ id: string; text: string }>; superseded: boolean } {
  const superseded = s.record.status === "working" || s.record.status === "waiting"
  let end = s.items.length
  if (superseded) { const queued = s.items.findLastIndex(i => i.kind === "user"); if (queued >= 0) end = queued }
  const answers: Array<{ id: string; text: string }> = []
  for (let i = end - 1; i >= 0; i--) {
    const it = s.items[i]!
    if (it.kind === "user") break
    if (it.kind === "assistant" && it.text.trim()) answers.unshift({ id: it.id, text: it.text })
  }
  return { answers, superseded }
}
const oneLine = (text: string, max: number) => { const t = text.replace(/\s+/g, " ").trim(); return t.length > max ? t.slice(0, max - 1).trimEnd() + "…" : t }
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
  /**
   * Fresh minds, brought in by Rogue Scientist when the score has hardly moved (board/second.ts): each a conversation of its
   * own that has seen nothing of the run, nor what the others say, may change nothing, and brings one answer. They
   * work beside the paths and at the same time. Their answers wake the one that leads once, together with `fact`,
   * the sentence about the score, when the last of them has answered or its time is over: one turn of it for one
   * plateau. Returns why none could be started, when none could: the fact is then the caller's to say.
   *
   * An ask with `before` is a question that says how the answers of minds asked earlier began (freshTask). What is
   * said of these minds then says so: "has seen nothing of this work, nor what the others say" was no longer the
   * whole of it once a mind was shown a line of each earlier answer.
   */
  askFresh(leadId: string, asks: Array<{ ask: HelperAsk; who: string; before?: boolean }>, fact: string, limitMs: number, start = false): string | undefined {
    const lead = this.lab.session(leadId)
    if (!lead) return "the conversation is not open"
    const can = asks.map(a => ({ ...a, provider: this.findAny(a.ask.agent) })).filter((a): a is { ask: HelperAsk; who: string; before?: boolean; provider: Provider } => !!a.provider)
    if (!can.length) return asks.length ? `${asks.map(a => a.ask.agent).join(", ")} ${asks.length === 1 ? "is" : "are"} not available` : "no agent can be asked"
    if (this.thinking.has(leadId)) return "a fresh mind is thinking already"
    this.thinking.add(leadId)
    const minutes = Math.max(1, Math.round(limitMs / 60_000))
    const told = can.some(a => a.before) ? ` ${can.length === 1 ? "It" : "Each"} was told how the answers of minds asked before began, a line each.` : ""
    const whos = can.map(a => a.who), all = whos.length === 1 ? whos[0]! : `${whos.slice(0, -1).join(", ")} and ${whos.at(-1)}`
    if (start) this.lab.addNotice(leadId, "info", `Before the first research paths, Rogue Scientist asked ${all} what an agent beginning on this problem would be least likely to take. ${can.length === 1 ? "It has" : "They have"} seen the brief and nothing else, and only ${can.length === 1 ? "thinks" : "think"}; the agent hears ${can.length === 1 ? "its answer when it comes" : "their answers when the last has come"}, within ${minutes} ${minutes === 1 ? "minute" : "minutes"}.`)
    else this.lab.addNotice(leadId, "info", can.length === 1
      ? `The best score has hardly moved. Rogue Scientist asked ${all}, which has seen nothing of this work, what has not been looked at.${told} It only thinks; the agent hears its answer when it comes.`
      : `The best score has hardly moved. Rogue Scientist asked ${all}, which have seen nothing of this work, what has not been looked at.${told} They only think, each without the other${can.length > 2 ? "s" : ""}; the agent hears their answers when the last has come.`)
    const cut = (answer: string) => answer.length > MAX_RESULT_CHARS ? `${answer.slice(0, MAX_RESULT_CHARS)}\n… (cut here; ${answer.length - MAX_RESULT_CHARS} more characters are in that agent's own conversation)` : answer
    const one = async (a: { ask: HelperAsk; who: string; provider: Provider }, name: string): Promise<{ who: string; answer?: string; none?: string }> => {
      const session = this.lab.createSession({
        target: { provider: a.provider.id, ...(a.ask.model ? { model: a.ask.model } : {}), ...(a.ask.effort ? { effort: a.ask.effort } : {}) }, cwd: lead.record.cwd,
        title: `↳ ${name} · ${start ? "A view before the work begins" : "What has not been looked at"}`, parentId: leadId, role: "helper", permissionMode: "read-only", thinks: true,
      })
      let late = false
      // its minutes are minutes awake, as a path's are: three views were ended as late in a night the computer slept
      const timer = awakeTimeout(() => { late = true; void this.lab.cancel(session.record.id) }, limitMs)
      timer.unref()
      try {
        const end = await this.lab.ask(session.record.id, a.ask.task, { source: "collab", from: "Rogue Scientist" })
        const answer = (end.output ?? "").trim()
        if (end.reason === "completed" && answer) return { who: a.who, answer: cut(answer) }
        return { who: a.who, none: late ? `none came within ${minutes} minutes` : `none came${end.error ? `: ${end.error.replace(/[.\s]+$/, "")}` : ""}` }
      } catch { return { who: a.who, none: "none came" } } finally { timer.clear() }
    }
    // one is named as before; several are told apart by whose they are
    const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
    // two models of one service are told apart by the model
    const names = can.map(a => can.length === 1 ? "fresh-mind" : `fresh-mind-${slug(agentMark(a.provider.name).short)}${a.ask.model && can.filter(b => b.provider.id === a.provider.id).length > 1 ? `-${slug(a.ask.model.split("/").at(-1)!)}` : ""}`)
    void Promise.all(can.map((a, i) => one(a, names[i]!))).then(got => {
      // with the answers: that what they named is kept as rows, and how the rows stand
      const withRows = (text: string) => { let rows = ""; try { rows = directionsSaid(this.lab.store, leadId) } catch { /* said without it */ } return this.wake(leadId, rows ? `${text}\n\n${rows}` : text) }
      if (start) {
        const came = got.filter(g => g.answer), missing = got.filter(g => !g.answer).map(g => `From ${g.who} ${g.none}.`).join(" ")
        if (!came.length) return this.wake(leadId, `Rogue Scientist asked ${all} for a view from outside before the first research paths. ${missing}`)
        return withRows(`Before the first research paths, Rogue Scientist asked ${all} what an agent beginning on this problem would be least likely to take, and which other field has solved a problem of its shape. ${got.length === 1 ? "It has" : "Each has"} seen the problem as your brief has it and nothing else${got.length > 1 ? `, nor what ${got.length > 2 ? "the others say" : "the other says"}` : ""}, and ran nothing: ${got.length === 1 ? "it" : "they"} only thought. What ${came.length === 1 && got.length === 1 ? "it says" : came.length === 1 ? "one says" : "they say"}, as written and not checked by anyone:\n\n${came.map(g => `From ${g.who}:\n\n${g.answer}`).join("\n\n")}${missing ? `\n\n${missing}` : ""}`)
      }
      if (got.length === 1) {
        const g = got[0]!
        if (g.answer) withRows(`${fact}\n\nRogue Scientist asked ${g.who} what has not been looked at. It has seen nothing of this work and ran nothing: it only thought.${told} What it says, as it wrote it and not checked by anyone:\n\n${g.answer}`)
        else this.wake(leadId, `${fact} Rogue Scientist asked ${g.who} for a view from outside this work, and ${g.none}.`)
        return
      }
      const came = got.filter(g => g.answer), not = got.filter(g => !g.answer)
      const missing = not.map(g => `From ${g.who} ${g.none}.`).join(" ")
      if (!came.length) return this.wake(leadId, `${fact} Rogue Scientist asked ${all} for a view from outside this work. ${missing}`)
      withRows(`${fact}\n\nRogue Scientist asked ${all} what has not been looked at. Each has seen nothing of this work, nor what ${got.length > 2 ? "the others say" : "the other says"}, and ran nothing: they only thought.${told} What ${came.length === 1 ? "one says" : "they say"}, as written and not checked by anyone:\n\n${came.map(g => `From ${g.who}:\n\n${g.answer}`).join("\n\n")}${missing ? `\n\n${missing}` : ""}`)
    }).catch(() => { if (fact) this.wake(leadId, fact) }).finally(() => { this.thinking.delete(leadId) })
    return undefined
  }
  /** Whether minds from outside think for this conversation now. */
  thinks(leadId: string): boolean { return this.thinking.has(leadId) }
  /** The survey of prior work that is at work for a conversation now, and by when Rogue Scientist ends it (askSurvey). */
  private surveying = new Map<string, { sessionId: string; ends: number }>()
  /**
   * The survey of prior work, started by Rogue Scientist before the first research paths (prior/survey.ts): one conversation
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
    const id = session.record.id, ends = Date.now() + limitMs, minutes = Math.max(1, Math.round(limitMs / 60_000))
    this.surveying.set(leadId, { sessionId: id, ends })
    try { started(id, ends) } catch { /* it surveys, unrecorded */ }
    this.onHelper?.(leadId, id, 0, 1)
    this.log(leadId, "survey.started", "roguescientist", `Started a literature survey for "${lead.record.title}"`, { sessionId: id, agent: provider.id, ...(ask.model ? { model: ask.model } : {}) })
    this.changed(leadId)
    let late = false
    // its minutes are minutes awake, as a path's are
    const timer = awakeTimeout(() => { late = true; void this.lab.cancel(id) }, limitMs)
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
      // nothing to say: Rogue Scientist is closing, and the survey is started again when it is opened
      if (said === undefined) return
      this.log(leadId, "survey.ended", "roguescientist", got.report ? "The literature survey ended and was given to the agent" : `The literature survey brought no survey: ${got.none}`, { sessionId: id })
      if (this.lab.session(leadId)) this.wake(leadId, said || `The literature survey that Rogue Scientist started before the first research paths has ended${got.none ? ` and brought no survey: ${got.none}` : ""}. Research paths no longer wait for it.`)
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
  /** What a request for research paths leaves unused, in sentences: the models with no path, the machines given to none (boot.ts). */
  left?: (leadId: string) => string[]
  /** How the tasks of paths that were just started read beside those before them, in a sentence or two (board/lines.ts). */
  alike?: (leadId: string, started: Array<{ name: string; task: string; sessionId: string }>) => string
  /** The jobs that run or wait now, each with the conversation that started it and its machine. */
  jobsNow?: () => Array<{ id: string; sessionId?: string; machine: string }>
  /** Requests in a row that the gate did not start: after a few the agent is no longer told, and the person reads why. */
  private refused = new Map<string, number>()

  constructor(private lab: Lab) {
    lab.onTurnEnd.push((s, end) => this.turnEnded(s, end))
    lab.onSessionDeleted.push(id => { void this.stop(id) })
    lab.instructionsFor = s => this.hint(s)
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
    if (!this.mayAsk(s)) return undefined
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
      // the one that leads kept to four paths in a run it was asked to make a swarm of: this line still said "at most 4" (2026-12-07)
      this.lab.spaceOf(s) === "laboratory"
        ? `Helpers run at the same time, as many as one reply asks for: ${Math.max(1, this.lab.config.limits.max_concurrent_agents)} agents can be at work at once here, and one asked for beyond that waits for a free place. The report of a research path comes to you when that path ends, while the others go on.`
        : `Helpers run at the same time, each in its own pane, at most ${MAX_HELPERS_PER_REQUEST} per request. Their results come back to you in one message, and then you continue.`,
      // Experiments 006 and 010: asked for helpers, Codex twice used subagents of its own, which the person sees only as lines here
      "A subagent of your own is shown to the person only as lines in this conversation; a helper brought in this way works in a pane of its own that they can watch, so when the person wants to follow the work, this is the way that shows it.",
      "Give helpers tasks that do not change the same files. Most requests need no helper: ask only when it clearly helps, and never to avoid doing the work yourself.",
      // the person's own conversation is told who is here elsewhere (lab.leadCatalog); a helper that may ask is told here
      ...(s.record.parentId ? [`Agents here: ${this.lab.pathChoices().map(p => { const ids = this.lab.modelsFor(p.id, "paths"); return `${p.id} (${p.name}${ids.length ? "; models: " + ids.join(", ") : ""})` }).join(", ") || "none"}. The agents you bring in cannot bring in others.`] : []),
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
    const asking = turn.answers.filter(a => a.text.includes("<roguescientist-delegate"))
    const asks = asking.flatMap(a => parseDelegates(a.text))
    const key = asking[asking.length - 1]?.id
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
    void this.request(lead, [ask], true, why).catch(err => this.lab.addNotice(leadId, "warn", `The other model could not be started: ${(err as Error).message}`))
    // A second opinion that takes long holds up the agent that waits for it (a model that reasons at length took
    // more than three minutes over three ideas, in a live run). At the limit it is ended, and the agent goes on.
    const batch = this.batches.get(leadId)
    if (batch && limitMs) setTimeout(() => {
      if (this.batches.get(leadId) !== batch || batch.stopped) return
      const minutes = Math.max(1, Math.round(limitMs / 60_000))
      batch.timedOut = `Rogue Scientist ended it after ${minutes} ${minutes === 1 ? "minute" : "minutes"} without an answer`
      this.lab.addNotice(leadId, "info", `${batch.helpers.map(h => h.name).join(", ") || "The other model"} did not answer within ${minutes} ${minutes === 1 ? "minute" : "minutes"}. Rogue Scientist ended it, and the agent goes on without it.`)
      for (const h of batch.helpers) if (h.status === "running") void this.lab.cancel(h.sessionId)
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
    // compute is allotted by the one that leads, when a path starts: a path with no share, or one that cannot be read, does not start
    const unshared = asks.filter(a => a.path).flatMap(a => { const read = parseShare(a.compute); return "error" in read ? [`"${a.path}": ${a.compute ? read.error : "none was given"}`] : [] })
    if (unshared.length) missing.push(`the compute each path may use, on its request as compute="..." (${SHARE_FORM}). ${unshared.join(" ")}`)
    // what minds from outside named is answered before more is put on the line of work that has the most already
    if (this.lab.spaceOf(lead) === "laboratory") { try { missing.push(...heldForDirections(this.lab.store, lead.record.id, lead.record.cwd, asks)) } catch { /* rows that cannot be read hold nothing back */ } }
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
    this.launch(lead, batch, valid)
    try { this.saidStarted(lead, batch, valid.length) } catch { /* it goes on when the report comes */ }
  }

  private brief(lead: LiveSession, ask: HelperAsk, selfId: string): string {
    const asker = this.lab.providers.get(lead.record.provider)?.name ?? lead.record.provider
    let machine: string | undefined
    try { machine = this.machine?.() } catch { /* told without it */ }
    // a helper of the person's own conversation may ask once more; a helper's helper may not
    const further = this.depth(lead) === 0
    let share: Share | undefined
    try { share = shareOf(this.lab.store, selfId)?.share } catch { /* told without it */ }
    return [
      `${BRIEF_OPENING} ${asker} is leading the conversation. Rogue Scientist assigned you the task below.`,
      "You cannot see their conversation: everything you need is in the task below. Other agents may be working in this directory at the same time, so change only what the task asks for.",
      ...(ask.path ? [
        `You work on one research path of several that run at the same time, and yours is named "${ask.path}". You are its researcher: find your own ideas, plan, try, measure, climb, and report what you reached and what you learned. Where the task below names no approach, the approach is yours to find, and an idea that only you would have is worth more here than the one every path would try first.`,
        // the person, 2026-12-12: a model is told its own drawback and takes care of it; no file of how to think
        KNOWN_OF_A_PATH,
        `Before you run an idea, say it in one line: roguescientist ideas "what you are about to try" --as ${selfId}. It is shown to the other paths, and the command shows you what they are on now, so that no two of you run the same experiment: when another path has yours already, take a different one. Nobody approves an idea and you wait for no one: say it and run it.`,
        // true only for a path of the one that leads, while its goal is open (goesOn)
        ...(!lead.record.parentId && this.lab.spaceOf(lead) === "laboratory" && kept.get(lead.record.id)?.objective ? [`Your path does not end with its first result. What you report is kept in the record, where ${asker} reads it when it chooses: it is sent to nobody, and while the goal is open you are then asked to go on with your next idea. So write when you have learned something, not when you have run out: a turn in which you run nothing ends your path. ${asker} is told when your path ends, with your last report and what you wrote in the score file.`] : []),
        KEEP_TOGETHER,
        ...(machine ? [machine] : []),
        // a path given to Kaggle wrote its search and ran it from its own shell here: nothing of it was in Compute, and Kaggle ran nothing (a live run, 2026-12-07)
        "A search or an experiment that runs longer than a few seconds is a Rogue Scientist job (roguescientist compute submit, or roguescientist compute batch for several at once): run from your own shell it is not seen in Compute, not measured and not ended at its time. An idea is seldom one experiment: its variants (a setting at several values, a few constructions, several starting points) go in one roguescientist compute batch, which runs them at the same time inside your compute and gives you one table to compare, where one after another they would each cost you a turn of waiting.",
        // the person decided, 2026-12-07, that the lead allots compute from what the sub agents need, and that a sub agent uses what the lead has given it
        ...(share ? [`Compute is allotted by ${asker}, which leads. Yours for this path: ${shareText(share.machines)}. Your jobs run there and nowhere else (--runtime names the machine; roguescientist compute mine says what you have now), and all of it is yours to keep at work: size how wide you search to it, and leave none of it idle while work waits. When the path needs other or more (a GPU, more cores, another machine), say what and why with roguescientist compute ask "...": ${asker} hears it and may change your share, and the command waits for the answer. A share that is changed without your asking is said with the next compute command you run. If a compute command cannot tell which conversation you are, add --as ${selfId}.`] : []),
        ...(further ? [`Ideas of this path that do not need each other's result can run side by side: give each to a sub agent of your own, all in one reply, in the form you were told for bringing in helpers, with a different agent or model where a different mind helps (the models of one agent are different models too). They work inside your compute, and their reports come back to you together.`] : []),
        // the person asked, 2026-12-07, whether sub agents can see the other attempts too. They had them, in the files, and were not told so
        `Every attempt of this work is a row of the score file in this directory, with the name of the path that made it, and each path keeps its files in the folder of its name: the attempts of the other paths and of ${asker} are there for you to read at any time, as yours are for them. What the others add while you work is said with the next compute command you run. roguescientist goal says the best score so far and how the other paths stand.`,
        `Add "path": "${ask.path}" to every row you append to the score file, so that the person sees which path an attempt belongs to. A number in "score" is a score of the measure the file has: one you write under another "name" stays in the record and counts toward nothing, neither the best nor what is drawn, and a number that is no score of that measure (a difference between two models, a diagnostic) belongs in the note or in a field of its own. Keep the files you make in a folder of your own named ${ask.path} unless the task names another place: the other paths write in this directory too.`,
        // two things a sub agent could not know, and each ended a path with nothing measured (a live run, 2026-12-07):
        // a job with a decision file was refused for the wrong session, and a reply that described the next step ended the work
        ...(further ? [`In a decision file for roguescientist compute submit --decision, "session" is "${lead.record.id}" (the conversation that leads this research) and "helpers" is ["${selfId}"] (you).`] : []),
        further
          ? "Your work goes on for as long as you ask for tools: the first reply of yours that asks for none ends it, and nothing you name there as a next step is done afterwards. The one exception is a reply that asks for sub agents of your own: their reports come back to you as your next turn, and your work goes on from there. So do the work of the path, and reply when it is done or your time is nearly up."
          : "Your work goes on for as long as you ask for tools: the first reply of yours that asks for none ends it, and nothing you name there as a next step is done afterwards. So do the work of the path, and reply when it is done or your time is nearly up.",
      ] : []),
      ...(ask.minutes ? [`You have about ${ask.minutes} ${ask.minutes === 1 ? "minute" : "minutes"}: Rogue Scientist ends your work then, so reply with where it stands before that.`] : []),
      `When you are done, reply with the result in a form the other agent can use directly.${further ? "" : " You are not able to bring in further agents."}`,
    ].join(" ") + `\n\nTask:\n${ask.task}`
  }

  /**
   * What a request for research paths came to, as the one that asked reads it when its next turn begins: which
   * paths started, and what the request leaves unused. Like the result of any command: the facts, and no advice.
   * Until this was said, a lead started four paths with a router of free models never used and two machines given
   * to nobody, and nothing told it so unless it asked (a live run, 2026-12-08).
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
    // What a request leaves unused is news once. A run with a service at its limit and a router nobody was put on
    // had the same twenty lines after every request, also for one path, and each began a turn (a live run, 2026-12-09).
    const unused = left.join("\n"), news = unused !== this.leftSaid.get(lead.record.id)
    if (left.length) this.leftSaid.set(lead.record.id, unused); else this.leftSaid.delete(lead.record.id)
    if (!left.length || !news) return { said: left.length ? `${started} What it leaves unused is as it was said last.` : started, acts: false }
    return { acts: true, said: [started, ...left, "From here a turn of yours begins when one of them ends, fails or asks for compute, when the best score makes a real gain, and when it has hardly moved for long. What they report is kept in the record (roguescientist paths). Nothing else begins a turn while they are at work."].join(" ") }
  }
  /** Say what a request for paths came to: at once where it leaves something unused, and else with the next thing the one that leads has to act on. */
  private saidStarted(lead: LiveSession, batch: Batch, count: number) {
    const { said, acts } = this.startedText(lead, batch, count)
    if (acts) this.beside?.(lead.record.id, said)
    else this.later(lead.record.id, said)
  }

  /** Start the helpers of a request and follow each to its end. They are added to the batch, which may be at work already. */
  private launch(lead: LiveSession, batch: Batch, asks: Array<{ ask: HelperAsk; provider: Provider }>) {
    const leadId = lead.record.id
    const asker = this.lab.providers.get(lead.record.provider)?.name ?? lead.record.provider
    const first = batch.helpers.length
    const own = distinct(asks.map(a => a.ask.task))
    for (const [i, { ask, provider }] of asks.entries()) {
      const session = this.lab.createSession({
        target: { provider: provider.id, model: ask.model ?? this.lab.usualFor(provider.id, "paths") ?? (provider.kind === "model" ? this.defaultModel(provider.id) : undefined), ...(ask.effort ? { effort: ask.effort } : {}) }, cwd: lead.record.cwd, title: `↳ ${ask.path ? `${ask.path} · ` : ""}${titleFrom(own[i]!.startsWith("… ") ? own[i]! : ask.task)}`, parentId: leadId, role: "helper", permissionMode: lead.permissionMode,
      })
      // the share of a path is kept where its jobs are checked against it (roguescientist compute submit reads it)
      const read = ask.path && !lead.record.parentId ? parseShare(ask.compute) : undefined
      if (read && !("error" in read)) { try { setShare(this.lab.store, session.record.id, { lead: leadId, path: ask.path!, machines: read.machines, at: Date.now(), ...(ask.from ? { from: ask.from } : {}) }) } catch { /* the path runs, unchecked */ } }
      batch.helpers.push({ sessionId: session.record.id, agent: provider.id, name: provider.name, task: ask.task, status: "running", started: Date.now(), ...(ask.path ? { path: ask.path } : {}), ...(ask.minutes ? { minutes: ask.minutes } : {}) })
      if (ask.path) { try { this.lab.store.set(pathTimeKey(session.record.id), { started: Date.now(), ...(ask.minutes ? { minutes: ask.minutes } : {}) }) } catch { /* roguescientist paths says it without its time */ } }
      this.onHelper?.(leadId, session.record.id, first + i, first + asks.length)
    }
    const mine = batch.helpers.slice(first)
    this.log(leadId, "helpers.started", "roguescientist", `Started ${list(mine.map(h => h.name))} for "${lead.record.title}"`, { helpers: mine.map(h => ({ sessionId: h.sessionId, agent: h.agent, task: h.task })) })
    this.changed(leadId)
    batch.work ??= []
    for (const [i, h] of mine.entries()) {
      const ask = asks[i]!.ask
      batch.work.push((async () => {
      const started = Date.now()
      // the time its task gave it: at its end the helper is stopped, with whatever it brought in itself
      // minutes awake: a computer that slept through a path's hour has not given it the hour (src/core/awake.ts)
      const limit = h.minutes ? awakeTimeout(() => {
        if (h.status !== "running" || batch.stopped) return
        h.ended = `Rogue Scientist ended it after the ${h.minutes} ${h.minutes === 1 ? "minute" : "minutes"} its task gave it`
        void this.stop(h.sessionId)
        void this.lab.cancel(h.sessionId)
      }, h.minutes * 60_000) : undefined
      limit?.unref()
      let end: TurnResult = batch.stopped ? { reason: "cancelled", output: "" } : await this.lab.ask(h.sessionId, this.brief(lead, ask, h.sessionId), { source: "collab", from: batch.byRogueScientist ? "Rogue Scientist" : batch.userSelected ? "you" : asker })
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
      while (h.minutes && !batch.stopped && !h.ended && end.reason === "limit" && /tool rounds/i.test(end.error ?? "")) {
        end = await this.lab.ask(h.sessionId, ROUNDS_GO_ON, { source: "collab", from: "Rogue Scientist" })
        await follow()
      }
      if (end.reason === "completed") quiet = 0
      else if (h.path && !batch.stopped && !h.ended && quiet < 1 && /nothing came from .+ for [\d.]+ minutes/.test(end.error ?? "")) {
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
      end = await this.lab.ask(h.sessionId, PATH_GO_ON(asker, h.minutes ? Math.max(0, Math.round(h.minutes - (Date.now() - started) / 60_000)) : undefined, h.minutes), { source: "collab", from: "Rogue Scientist" })
      }
      limit?.clear()
      h.output = end.output
      h.status = end.reason === "completed" ? "completed" : end.reason === "cancelled" ? "stopped" : "failed"
      if (h.status !== "completed") h.error = end.reason === "cancelled" ? h.ended ?? batch.timedOut ?? "stopped by the person before it finished" : end.error ?? `turn ${end.reason}`
      this.changed(leadId)
        this.endedBeside(lead, batch, h)
      })())
    }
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
    if (!h.path || lead.record.parentId || batch.stopped || h.ended || end.reason !== "completed" || !did) return false
    if (this.lab.spaceOf(lead) !== "laboratory" || !kept.get(lead.record.id)?.objective) return false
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
    if (h.started) parts.push(`It worked for ${span(Date.now() - h.started - sleptBetween(h.started))}${h.minutes ? ` of its ${h.minutes} minutes` : ""}.`)
    try {
      const read = readScoreFile(lead.record.cwd), own = (read?.rows ?? []).filter(r => String(r.row.path ?? "").trim() === h.path)
      const scores = own.filter(r => !r.out && !r.outside && Number.isFinite(r.score)).map(r => r.score)
      parts.push(`It wrote ${rowsWords({ rows: own.length, scored: scores.length, ...(scores.length && read?.goal ? { best: read.goal === "min" ? Math.min(...scores) : Math.max(...scores) } : {}) }).replace(/^No row of its own is/, "no row of its own").replace(/\.$/, "")}${own.length && read?.best ? `; the best of the run is ${precise(read.best.score)}` : ""}.`)
    } catch { /* said without it */ }
    let count = 0
    try { count = reportsOf(this.lab.store, h.sessionId).length } catch { /* said without it */ }
    if (count) parts.push(`${count === 1 ? "One report of it is" : `${precise(count)} reports of it are`} in the record: roguescientist path ${h.path} gives ${count === 1 ? "it" : "them"}.`)
    return parts.length ? ` ${parts.join(" ")}` : ""
  }

  private endedBeside(lead: LiveSession, batch: Batch, h: Helper) {
    if (h.status === "running" || !h.path || lead.record.parentId || batch.stopped || !batch.helpers.some(x => x.status === "running")) return
    let had = ""
    try {
      const share = shareOf(this.lab.store, h.sessionId)?.share
      // what it started and left running is said as it is: those jobs go on with no one to read them
      const kin = new Map(this.lab.store.sessions(1000).map(r => [r.id, r.parentId]))
      const under = (id: string | undefined) => { for (let x = id, n = 0; x && n < 8; x = kin.get(x), n++) if (x === h.sessionId) return true; return false }
      const left = (this.jobsNow?.() ?? []).filter(j => under(j.sessionId))
      const jobs = left.length ? `${left.length === 1 ? "A job" : `${left.length} jobs`} it started still ${left.length === 1 ? "runs" : "run"}: ${list(left.slice(0, 6).map(j => `${j.id} on ${j.machine}`))}.` : ""
      if (share?.machines.length) had = left.length ? ` ${jobs} Beyond ${left.length === 1 ? "that" : "those"}, its compute (${shareWritten(share.machines)}) is not in use.` : ` Its compute (${shareWritten(share.machines)}) is not in use.`
      else if (jobs) had = ` ${jobs}`
    } catch { /* said without it */ }
    // and that its model has no path now, when no other path at work is on it: the one that leads ended paths one by
    // one until two of six were left, with four models standing by, and nothing had said so (a live run, 2026-12-08)
    try {
      const of = (x: Helper) => { const r = this.lab.session(x.sessionId)?.record; return r?.model ? `${r.provider} ${r.model}` : undefined }
      const model = of(h)
      if (model && !batch.helpers.some(x => x !== h && x.status === "running" && of(x) === model)) had = ` Its model (${model.split(" ")[1]}) has no path now.${had}`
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
    this.launch(lead, batch, asks)
    // Research paths run beside the one that leads, not in its place: its turn ended with the request, and where a
    // goal is open its next turn begins with the keeper's one line (src/board/keep.ts), once for this round. Nothing
    // is said about what to do in it.
    if (!batch.byRogueScientist && !batch.userSelected && !lead.record.parentId && batch.helpers.every(h => h.path)) { try { this.saidStarted(lead, batch, asks.length) } catch { /* it goes on when the report comes */ } }

    // every helper of the batch, also the ones started beside the first while these were at work
    for (let seen = 0; seen < (batch.work?.length ?? 0);) { const upTo = batch.work!.length; await Promise.all(batch.work!.slice(seen, upTo)); seen = upTo }

    this.batches.delete(leadId)
    this.changed(leadId)
    this.log(leadId, "helpers.finished", "roguescientist", batch.helpers.map(h => `${h.name}: ${h.status}`).join(", "))
    if (!this.lab.session(leadId)) return undefined // the asking conversation was removed in the meantime
    if (batch.stopped) { this.lab.addNotice(leadId, "info", "You stopped the agents this conversation asked for. Nothing was sent back; reply to tell the agent how to go on."); return undefined }
    this.unreported.set(leadId, batch)
    this.changed(leadId)
    try { return await this.lab.ask(leadId, this.report(batch, dropped), { source: "collab", from: "Rogue Scientist" }) }
    finally { if (this.unreported.get(leadId) === batch) this.unreported.delete(leadId) }
  }

  /** What the asking agent receives: each helper's own words, marked with how it ended. Nothing is summarised or judged here. */
  private report(batch: Batch, dropped: number): string {
    const parts = [batch.byRogueScientist && batch.timedOut ? `Rogue Scientist brought in another model because ${batch.byRogueScientist}, and it did not answer in time.`
      : batch.byRogueScientist ? `Rogue Scientist brought in another model because ${batch.byRogueScientist}. It has finished.`
      : batch.userSelected ? "The helper selected by the user has finished." : batch.helpers.length === 1 ? "The agent you asked for has finished." : "The agents you asked for have finished."]
    for (const h of batch.helpers) {
      if (h.told) { parts.push(`## ${h.name} (${h.agent}), path "${h.path}": ${h.status === "completed" ? "finished" : h.status === "stopped" ? "stopped" : `failed: ${h.error}`}. You were given its report when it ended.`); continue }
      const body = (h.output ?? "").trim()
      const cut = body.length > MAX_RESULT_CHARS ? `${body.slice(0, MAX_RESULT_CHARS)}\n… (cut here; ${body.length - MAX_RESULT_CHARS} more characters are in that agent's own conversation)` : body
      parts.push(`## ${h.name} (${h.agent}): ${h.status === "completed" ? "finished" : h.status === "stopped" ? (h.ended ?? batch.timedOut ? `stopped by Rogue Scientist: ${(h.ended ?? batch.timedOut)!.replace(/^Rogue Scientist /, "")}` : "stopped by the person before it finished") : `failed: ${h.error}`}\nTask: ${oneLine(h.task, 300)}\n\n${cut || "(no reply)"}`)
    }
    if (batch.unknown.length) parts.push(`Not available here, so never started: ${batch.unknown.join(", ")}.${this.keptNote(batch.unknown)}`)
    if (dropped) parts.push(`${dropped} more ${dropped === 1 ? "helper was" : "helpers were"} asked for than may start at once and ${dropped === 1 ? "was" : "were"} not started.`)
    parts.push("These are the helpers' own reports, not checked by anyone. Continue with the person's request.")
    parts.push("Helper session IDs for trial records: " + batch.helpers.map(h => h.name + " " + h.sessionId).join(", "))
    return parts.join("\n\n")
  }

  /** Stop everything a conversation asked for: an open request is closed, working helpers are stopped. */
  async stop(leadId: string) {
    const batch = this.batches.get(leadId)
    if (!batch) return
    if (batch.state === "asking") { this.withdraw(batch, "You closed the request for help. Nothing was started."); return }
    batch.stopped = true
    this.log(leadId, "helpers.stopped", "user", "Stopped the agents this conversation asked for")
    // a helper's own helpers end with it
    await Promise.all(batch.helpers.filter(h => h.status === "running").flatMap(h => [this.stop(h.sessionId), this.lab.cancel(h.sessionId)]))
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

/**
 * The beginning of a reply as one line of plain words: no headings, list marks or emphasis. Code and tables are
 * left out, since a row of a table cut off in the middle says nothing; a name with an underscore in it stays whole.
 * A link is its words without its address, and a line drawn across the reply is not part of what it says.
 */
export function excerpt(markdown: string, max: number): string {
  // a line drawn across the reply (a rule, or a heading with a rule beside it) is decoration, and a link reads as its words
  const lines = markdown.replace(/```[\s\S]*?(?:```|$)/g, " ").replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, "$1").split("\n").filter(l => !/^\s*\|/.test(l) && !/^\s*[-─═*_]{3,}\s*$/.test(l) && !/[─═━]{5,}/.test(l))
  // the entries of a list were on lines of their own: a mark between them keeps them apart on one line
  const plain = lines.map(l => (/^\s*(?:[-*+]|\d+\.)\s+/.test(l) ? "\u0001" : "") + l.replace(/^\s*(?:#{1,6}|[-*+]|\d+\.|>)\s+/, "").replace(/[*`]/g, "").replace(/(^|[^\p{L}\p{N}_])_+|_+(?![\p{L}\p{N}_])/gu, "$1").trim())
    .filter(l => l.replace("\u0001", "")).join(" ").replace(/([.:;,]?) \u0001/g, (_m, end: string) => (end === ":" ? ": " : `${end} · `)).replace(/\u0001/g, "")
  return oneLine(plain, max)
}
/** A task as the asking conversation shows it: its beginning, and how much more there is. */
function askShown(task: string): string {
  const line = task.trim().replace(/\s+/g, " ")
  if (line.length <= ASK_SHOWN + 40) return line
  const head = line.slice(0, ASK_SHOWN), at = head.lastIndexOf(" ")
  const kept = (at > ASK_SHOWN * 0.6 ? head.slice(0, at) : head).trimEnd()
  const more = line.slice(kept.length).trim().split(" ").length
  return `${kept} … (${more} more words, the whole task is in that agent's conversation)`
}

const BRIEF_OPENING = "You are helping another agent inside Rogue Scientist."
const REPORT_OPENING = /^(?:The (?:agents? you asked for ha(?:s|ve)|helper selected by the user has) finished\.|Rogue Scientist brought in another model because )/

/**
 * How the messages Rogue Scientist itself carries between agents read in the transcript. A helper's pane shows its task
 * rather than the standing preamble around it; the asking pane shows one line per helper rather than every reply
 * in full, since each reply is already on screen in that helper's own pane. What was sent stays stored word for word.
 */
/** One helper's part of the message that carries the results back, as it was sent. */
export interface ReportRow { name: string; agent: string; status: "finished" | "stopped" | "failed"; error?: string; task: string; reply: string }
/**
 * The results message taken apart again: who answered, how it ended, and its own words. Read from the text that was
 * sent, so a conversation opened again later shows what one in progress shows. Undefined for any other message.
 */
export function parseReport(text: string): { rows: ReportRow[]; extra: string[] } | undefined {
  return readReport(text)
}
/**
 * The results a message carried back, read once for the message as it stands (keptFor): the conversation asks of
 * every message whether it is one, each time it is drawn. For reading only.
 */
export const reportOf = keptFor((message: Extract<Item, { kind: "user" }>) => readReport(message.text))
function readReport(text: string): { rows: ReportRow[]; extra: string[] } | undefined {
  if (!REPORT_OPENING.test(text)) return undefined
  const heads = [...text.matchAll(/^## (.+?) \(([^)\n]*)\): (finished|stopped|failed)([^\n]*)\nTask: ([^\n]*)/gm)]
  if (!heads.length) return undefined
  const tail = /^(?:Not available here, so never started:|\d+ more helpers? (?:was|were) asked for|These are the helpers' own reports)/m
  const rows = heads.map((m, i): ReportRow => {
    // what the helper answered: from under its heading to the next heading, or to the closing lines of the report
    let body = text.slice(m.index! + m[0].length, heads[i + 1]?.index ?? text.length)
    if (i === heads.length - 1) { const end = body.search(tail); if (end >= 0) body = body.slice(0, end) }
    const reply = body.trim()
    return { name: m[1]!, agent: m[2]!, status: m[3] as ReportRow["status"], error: m[3] === "failed" ? m[4]!.replace(/^:\s*/, "") || undefined : undefined, task: m[5]!, reply: reply === "(no reply)" ? "" : reply }
  })
  return { rows, extra: text.split("\n").filter(l => /^Not available here, so never started:|^\d+ more helpers? (was|were) asked for/.test(l)) }
}
/** The task a helper was handed, without the standing preamble around it. Undefined for any other message. */
export function parseBrief(text: string): string | undefined {
  if (!text.startsWith(BRIEF_OPENING)) return undefined
  return /\n\nTask:\n([\s\S]+)$/.exec(text)?.[1]?.trim() || undefined
}

export function presentHandoff(text: string): { label: string; text: string } | undefined {
  if (text.startsWith(BRIEF_OPENING)) { const task = parseBrief(text); return task ? { label: "task", text: task } : undefined }
  const report = parseReport(text)
  if (!report) return undefined
  const rows = report.rows.flatMap(r => {
    const reply = excerpt(r.reply, REPLY_SHOWN)
    return [`${r.status === "finished" ? "✓" : r.status === "stopped" ? "■" : "✗"} ${r.name} ${r.status}${r.error ? `: ${r.error}` : ""} · ${oneLine(r.task, TASK_LABEL)}`, ...(reply ? [`  ${reply}`] : [])]
  })
  return { label: "results", text: [...rows, ...report.extra, report.rows.length === 1 ? "The full reply is in that agent's own conversation." : "The full replies are in those agents' own conversations."].join("\n") }
}

/**
 * How an agent's protocol lines read in the transcript. What is stored stays exactly what the agent wrote;
 * this only changes how it is shown, so a request for help reads as one instead of as stray markup.
 */
export function presentable(text: string): string {
  if (!text.includes("<roguescientist")) return text
  const who = (attrs: string, key: string) => new RegExp(`${key}="([^"]+)"`).exec(attrs)?.[1] ?? "another agent"
  return text
    // while the reply is still arriving, a request that has not been closed yet already reads as one
    .replace(/<roguescientist-delegate\s+([^>]*)>((?:(?!<\/roguescientist-delegate>)[\s\S])*)$/, (_m, attrs: string, body: string) => `<roguescientist-delegate ${attrs}>${body.replace(/<\/?[a-z-]*$/, "")}</roguescientist-delegate>`)
    .replace(/<\/?roguescientist[a-z-]*(\s[^>]*)?$/, "")
    .replace(/<roguescientist-delegate\s+([^>]*)>([\s\S]*?)<\/roguescientist-delegate>/g, (_m, attrs: string, body: string) => `\n\n> **Asks ${who(attrs, "agent")} for help:** ${askShown(body)}\n\n`)
    .replace(/<roguescientist-message\s+([^>]*)>([\s\S]*?)<\/roguescientist-message>/g, (_m, attrs: string, body: string) => `\n\n> **To ${who(attrs, "to")}:** ${body.trim().replace(/\n+/g, " ")}\n\n`)
    .replace(/<roguescientist-blocker>([\s\S]*?)<\/roguescientist-blocker>/g, (_m, body: string) => `\n\n> **Blocked:** ${body.trim().replace(/\n+/g, " ")}\n\n`)
    .replace(/\n{3,}/g, "\n\n").trim()
}
