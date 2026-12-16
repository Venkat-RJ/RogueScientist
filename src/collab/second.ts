/**
 * A second model on a plateau. When the score of an experiment has stood still (src/board/keep.ts counts the turns),
 * Rogue Scientist brings in another model: first for ideas, then for a turn at the work itself. Which model, and what it is
 * told, is decided here and not by the agent that is stuck: that agent would describe the problem as it sees it,
 * and how it sees it is why it is stuck. So the task is built from what is on record: the brief, and the attempts of
 * the score file with what each reached.
 *
 * The other model is a helper like any other (src/collab/helpers.ts): a conversation of its own in a pane of its
 * own, whose reply goes back to the asking agent as one message. While it works the asking agent is not asked to go
 * on, so a turn "at the work itself" is the other model taking over for that stretch: its attempts are rows of the
 * same score file, and the agent that was leading goes on from what it reached.
 */
import type { Lab } from "../core/lab"
import type { LiveSession } from "../core/session-types"
import type { Provider } from "../core/types"
import type { HelperAsk } from "../core/handoff"
import { SCORE_FILE } from "../core/name"
import { briefsOf, latestBrief, type Brief } from "../core/blocks"
import { clockAt, precise } from "../core/format"
import { readScoreFile, scoreMark } from "../board/judge"
import { rowSaid, type ScoreRow } from "../board/score"
import { provenanceOf, rowWriters } from "../board/provenance"
import { kept, type Kept } from "../board/keep"
import { ENDED, goalOfBrief, targetText } from "../board/goal"
import { NO_END, type SecondLevel } from "../board/plateau"
import { namedATime, stillReached } from "../core/limits"
import { ideasOf } from "./ideas"
import { foundOf, foundText, pathsNow, type Found } from "./reports"
import { lastAssistantText } from "../core/reduce"
import { DIRECTION_FORM } from "../board/directions"
import { SURVEY } from "../prior/survey"

/** The makers of the models an agent runs on, as far as a name says: two agents of one family think alike more than two of different ones. */
export function familyOf(p: { id: string; name: string }): string {
  const t = `${p.id} ${p.name}`.toLowerCase()
  return /claude|anthropic/.test(t) ? "anthropic" : /codex|gpt|openai|chatgpt/.test(t) ? "openai" : /gemini|antigravity|google/.test(t) ? "google" : /\bgrok\b|\bxai\b/.test(t) ? "xai" : p.id
}

/**
 * Who is asked: an agent of another family when one is available, otherwise another agent, otherwise another model
 * of the same agent, and failing all of these the same agent again, which at least starts without the conversation
 * that led to the plateau. `prefer` (ROGUESCIENTIST_SECOND, an agent's id or name) is taken when it is available.
 *
 * An agent whose service has said that a usage limit is reached, with the time it passes still ahead, is not asked,
 * as for the views from outside (chooseFreshAll). In a race on Kaggle Titanic the agent said its work was finished,
 * and Codex was asked to look at the record twice, eight minutes apart, after it had said the first time that its
 * limit held until January: both looks were "(no reply)", and the goal ended on the agent's word (2026-12-15).
 */
export function chooseSecond(lab: Lab, lead: LiveSession, prefer = process.env.ROGUESCIENTIST_SECOND, now = Date.now()): { provider: Provider; model?: string; same: boolean } | undefined {
  // The service of the one that leads is held to a limit that names its time: a window that is full, with the time
  // it starts afresh still ahead. With that one service signed in and at its limit, the look at the record was
  // asked of it all the same and could bring nothing (an outside review, 2026-12-15). A limit that names no time is
  // not held against it: it has just answered a turn.
  const all = lab.pathChoices().filter(p => { const l = lab.limits.get(p.id); return p.id === lead.record.provider ? !(l && stillReached(l, now) && namedATime(l, now)) : !stillReached(l, now) })
  if (!all.length) return undefined
  const wanted = prefer?.trim().toLowerCase()
  const named = wanted ? all.find(p => p.id.toLowerCase() === wanted || p.name.toLowerCase() === wanted) : undefined
  const mine = all.find(p => p.id === lead.record.provider)
  const family = mine ? familyOf(mine) : lead.record.provider
  const other = named ?? all.find(p => p.id !== lead.record.provider && familyOf(p) !== family) ?? all.find(p => p.id !== lead.record.provider)
  if (other && other.id !== lead.record.provider) return { provider: other, same: false }
  if (!mine) return undefined
  const model = (lab.models.get(mine.id) ?? []).find(m => m.id !== lead.record.model && !m.default && lab.mayResearch(mine.id, m.id))?.id
  return { provider: mine, ...(model ? { model } : {}), same: true }
}

/** A model that reasons at length, by its name: the wrong one for a quick opinion. */
const HEAVY = /high|max|deep|think|pro\b/i
/** For an opinion, the agent's usual model unless that is one that reasons at length and it has a quicker one. */
export function quickModel(lab: Lab, provider: Provider): string | undefined {
  const models = lab.models.get(provider.id) ?? []
  const usual = models.find(m => m.default) ?? models[0]
  if (!usual || !HEAVY.test(usual.id)) return undefined
  return models.find(m => !HEAVY.test(m.id))?.id
}
/** How long a second opinion may take before Rogue Scientist ends it (ROGUESCIENTIST_OPINION_MS). */
export const OPINION_MS = Number(process.env.ROGUESCIENTIST_OPINION_MS) || 150_000
/**
 * How long a turn at the work, or a check of a claim, may take before Rogue Scientist ends it (ROGUESCIENTIST_HANDS_MS). The model is
 * told ten minutes; a few more are left for it to end by itself. Without a limit one call that never came back held
 * the asking agent at "waiting for 1 agent" for the rest of its goal (a live run, 2026-12-07).
 */
export const HANDS_MS = Number(process.env.ROGUESCIENTIST_HANDS_MS) || 15 * 60_000

const few = (text: unknown, max: number) => { const t = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : ""; return t.length > max ? t.slice(0, max - 1) + "…" : t }

/**
 * Which rows of the score file were written before the goal began. The goal keeps how many rows there were then
 * (Kept.rows0) and what they said (Kept.rows0h): while the file still begins with those rows, they are the ones from
 * before. Until 2026-12-16 the count alone said it: three new rows written in the place of three old ones were all
 * "written before this goal began", the best of them too, and none was shown to the model asked (a review).
 *
 * Where the file no longer begins with them (`replaced`), a row is from before only where Rogue Scientist's own
 * record saw that very row before the goal began (provenanceOf, by what the row says). Of every other row it is
 * not known, and it is shown. A goal kept from before the rows were marked is read by their count, as it was.
 */
export function rowsBefore(cwd: string, rows: readonly ScoreRow[], k: Pick<Kept, "since" | "rows0" | "rows0h"> | undefined): { before: (r: ScoreRow) => boolean; replaced: boolean } {
  const rows0 = k?.rows0 ?? 0
  if (!k || rows0 <= 0) return { before: () => false, replaced: false }
  const whole = k.rows0h === undefined ? (rows.at(-1)?.n ?? 0) >= rows0 : scoreMark(cwd, rows0) === k.rows0h
  if (whole) return { before: r => r.n <= rows0, replaced: false }
  return { before: r => { try { const seen = provenanceOf(cwd, r)?.seen; return !!seen && seen < k.since } catch { return false } }, replaced: true }
}

/**
 * What the other model is told: the study as a mind from outside is told it at a plateau (studyFacts), what was found
 * (`found`, foundFor), what was tried in this study and how each row stands, and what is wanted of it.
 *
 * Until 2026-12-16 this read the whole conversation and the last 12 rows of the file by itself: the model asked
 * whether "Finished:" holds was given the latest brief of any study, rows of a study before, an agent's goal as "the
 * goal the person set" and a note with no score as "failed, no score", and nothing of what the brief rules out, what
 * it set aside or what the paths reported (a review). The question, the target, the time left and the noise of the
 * measure are its own.
 */
export function secondTask(level: SecondLevel, lead: LiveSession, leadName: string, still: number, minutes = 10, claim?: string, tries?: number, finished?: boolean, found: readonly Found[] = []): string {
  const cwd = lead.record.cwd
  const facts = studyFacts(lead, true)
  const read = readScoreFile(cwd)
  const lower = read?.goal === "min"
  // the rows of this study: those written since its goal began (rowsBefore)
  const all = read?.rows ?? [], { before, replaced } = rowsBefore(cwd, all, kept.get(lead.record.id))
  const rows = all.filter(r => !before(r)).slice(-12).reverse().map(r =>
    `- row ${r.n}${typeof r.row.path === "string" && r.row.path.trim() ? ` by path "${r.row.path.trim()}"` : ""}: ${few(r.row.note, 160) || "no note"}: ${rowSaid(r)}${read?.best?.n === r.n ? " (the best)" : ""}`)
  const stuck = `${leadName} is working in this directory on the problem below and has stopped making progress: its last ${tries ? `${tries} attempts` : still === 1 ? "turn" : `${still} turns`} brought ${kept.get(lead.record.id)?.crawl ? "next to no gain (each under a hundredth of the way still to go)" : "no real gain"}.`
  const meanwhile = tries ? "the other agent goes on working meanwhile and reads your answer when its turn ends, so be quick" : "the other agent waits for you meanwhile"
  // what the person asked for now, which may be newer than the brief: a brief written for "shorter than 812" was
  // read as the goal by the second model, which then said the goal was met while the person had asked for 805
  const aim = kept.get(lead.record.id)
  const goal = facts.goal ? `${facts.goal}${aim?.target ? ` It is reached when the best score is ${targetText(aim.target, read?.goal)}.` : ""}` : ""
  const about = [
    [goal, facts.task].filter(Boolean).join("\n"),
    facts.stale,
    // the best of the file may be a row of a study before this one: it is the best all the same, and said as from then
    read?.best ? `Best so far: ${precise(read.best.score)} (${lower ? "lower" : "higher"} is better)${before(read.best) ? `, in row ${read.best.n}, which was written before this goal began` : ""}, after ${precise(read.tried)} ${read.tried === 1 ? "attempt" : "attempts"}.` : "",
    foundText(found, 900, "outside"),
    rows.length ? `${replaced
      ? `Rows of ${SCORE_FILE} were replaced or removed since this goal began, so when a row below was written is not known: it may be from before the goal. What the file holds now, newest first:`
      : `What was tried in this study, newest first (every attempt is a row of ${SCORE_FILE}):`}\n${rows.join("\n")}` : "",
  ].filter(Boolean).join("\n\n")
  // The agent said the work is finished: whether the record shows that is what is asked, with the noise of the
  // measure and the time the person gave that is left. Until 2026-12-15 this question named gains shrunk inside the
  // noise as a reason the work was finished. In three races on Kaggle Titanic the agent said "Finished:" 3 and 10
  // minutes into an hour on exactly that ground, and the model asked agreed in seconds; the same model, asked to go
  // on, then gained a point with methods published years ago (a sharper measure, models voting, pseudo-labels). The
  // person: the fix is the question, not a rule that keeps the agent working.
  if (claim && finished) {
    const left = aim && aim.until < NO_END && aim.until > Date.now() ? Math.round((aim.until - Date.now()) / 60_000) : undefined
    return [
      `A check is wanted. ${leadName} is working in this directory on the problem below and now says that the work is finished. Its reason: ${claim}${/[.!?]$/.test(claim) ? "" : "."}`,
      about,
      read?.noise !== undefined ? `The noise of the measure, as ${SCORE_FILE} says it: ${precise(read.noise)}.` : `${SCORE_FILE} says no noise of its measure.`,
      left !== undefined ? `Of the time the person gave, ${left} ${left === 1 ? "minute is" : "minutes are"} left: it runs until ${clockAt(aim!.until)}.` : "",
      `You have about two minutes, and the other agent waits for you meanwhile. Open a file only when your answer depends on what is in it, and two files at most. Do not change any file and run no command.`,
      `Reply first with one sentence: does the record show that the result is at what the problem allows, yes or no, and why. That a few attempts found nothing better is not such a reason, and neither are gains that have shrunk inside the noise of the measure: the noise is the limit of the measure, not of the problem. If the record does not show it, name at most three methods, known or new, that were not used and could still bring a gain, the most promising first, each with the cheapest way to find out. Where the record is incomplete, say what remains unknown.`,
    ].filter(Boolean).join("\n\n")
  }
  // the agent said the goal cannot be reached: that claim is what is to be judged, from the record and not from its telling
  if (claim) return [
    `A check is wanted. ${leadName} is working in this directory on the problem below and now says that the goal cannot be reached. Its reason: ${claim}${/[.!?]$/.test(claim) ? "" : "."}`,
    about,
    `You have about two minutes, and the other agent waits for you meanwhile. Open a file only when your answer depends on what is in it, and two files at most. Do not change any file and run no command.`,
    `Reply first with one sentence: does that reason show that the goal cannot be reached, yes or no, and why. A search that found nothing is not such a reason; a bound that follows from the problem is. If it does not show it, name at most three ways of a different kind from what was tried that could still get there, the most promising first, each with the cheapest way to find out. Where the record is incomplete, say what remains unknown.`,
  ].filter(Boolean).join("\n\n")
  if (level === "opinion") return [
    `A second opinion is wanted. ${stuck}`,
    about,
    `You have about two minutes, and ${meanwhile}: answer from what is said here. Open a file only when an idea depends on what is in it, and two files at most. Do not change any file and run no command: ideas are wanted from you, not attempts.`,
    `Reply with at most three ideas of a different kind from what was tried, the most promising first. For each one say what to do, why it could beat the best score, and the cheapest way to find out. If you think the best score is at or near what is possible, say so and say why.`,
  ].filter(Boolean).join("\n\n")
  return [
    `It is your turn at this problem. ${stuck} Ideas from a second model did not move it either, so you work on it yourself now, for this one turn, and ${leadName} goes on afterwards from what you reach.`,
    about,
    `Choose one approach of a different kind from what was tried and run it, in about ${minutes} minutes. Write every attempt as a row of ${SCORE_FILE} in the form the rows there already have, with a note that begins with a name for the attempt, three to six words, then a colon and the detail. Do not change the program that measures the score. When you beat the best, save the result the way the best so far is saved, so that the next agent starts from it.`,
    `Reply with the result in one sentence (better, the same, worse or failed, and by how much), then what you tried and why it helped or did not, then what you would try next.`,
  ].filter(Boolean).join("\n\n")
}

/** The request for the helper, or why nobody can be asked. */
export function secondAsk(lab: Lab, lead: LiveSession, level: SecondLevel, still: number, claim?: string, tries?: number, finished?: boolean): { ask: HelperAsk; who: string } | undefined {
  const chosen = chooseSecond(lab, lead)
  if (!chosen) return undefined
  const leadName = lab.providers.get(lead.record.provider)?.name ?? "Another agent"
  // ideas are wanted quickly; a turn at the work itself gets the agent's usual model
  const model = chosen.model ?? (level === "opinion" ? quickModel(lab, chosen.provider) : undefined)
  const who = chosen.provider.name + (model ? ` (${model})` : chosen.same ? ", in a conversation of its own" : "")
  let found: Found[] = []
  try { found = foundFor(lab, lead) } catch { /* asked without it */ }
  return { ask: { agent: chosen.provider.id, ...(model ? { model } : {}), task: secondTask(level, lead, leadName, still, undefined, claim, tries, finished, found) }, who }
}

/**
 * A fresh mind, when the score of work that an agent leads has hardly moved.
 *
 * In a run of 12 hours the one that led started 48 paths, nearly all asked for an "independent" construction, and
 * the score made one real gain, by putting together what others had published. The person knew this problem
 * (2026-12-09): a language model thinks and gets stuck in a local optimum. The conversation of the one that leads is
 * full of the approach it is on, and every path is briefed by it. So the way out has to come from outside it: a
 * model outside the conversation of the run, the strongest there is and mostly of another family than the one that
 * leads (Claude where Codex leads, and the other way round), which only thinks: the person wanted it at the highest
 * effort, running no experiment and no attempt, a fresh mind that thinks, answers and speaks.
 *
 * It is not given a score to beat: the person held that the first place as the whole purpose would bias it, and
 * that pure curiosity should drive it. It is given selected notes of the work (the goal, the brief, what the paths
 * reported and said they would try) and asked what could explain the results and how that would be told apart.
 * Until 2026-12-15 it was given the ideas and no finding, and told it had seen nothing of the work: a review of the
 * research loop found both, and the person asked for an informed review that says what it was given.
 */
/** How long a fresh mind may think before Rogue Scientist ends it (ROGUESCIENTIST_FRESH_MS). */
export const FRESH_MS = Number(process.env.ROGUESCIENTIST_FRESH_MS) || 30 * 60_000
/**
 * The model taken as the strongest of a family, where the agent has it. An agent's list of models does not say which
 * is strongest, so this is a name and not a live fact: ROGUESCIENTIST_FRESH_MODEL names another, and the agent's usual model
 * is taken where neither is in its list.
 */
const STRONGEST: Record<string, string[]> = { anthropic: ["fable"] }

/**
 * The families the person named for a fresh mind. Claude and GPT, for each other: Claude where Codex leads, and the
 * other way round. And Grok beside either, as one more fresh mind (2026-12-09). Each of them that is not the family
 * of the one that leads is asked, at the same time.
 */
const FRESH_FAMILIES = ["anthropic", "openai", "xai"]
/**
 * Who thinks: one agent of each family the person named, other than the family of the one that leads, whose service
 * has not said that a limit is reached. Where none of those can be asked, one agent of any other family.
 *
 * And with them every agent the person keeps for thinking (`thinks_only`), each on its usual model. The person
 * wanted, of the services with a small free allowance (2026-12-09), the same fresh mind approach for them too: the
 * usage limit there is very small, and as mere runners of experiments their diversity would not be fully used.
 * In that run they had been given 14 paths, 12 of which failed at their start:
 * a path is hundreds of replies, a view from outside is one. These are asked for a few lines (`short`), since the
 * one that leads reads all the answers together.
 *
 * Who may be asked, and on which model, is the person's to set (`research_roles` and `think_models` in the
 * settings, the rows "Agents in research" on the screen): by default every model can be one that thinks, and the
 * person can change that (2026-12-09). So every agent that may think is asked: the families named above at
 * length, every other in short. One the person gave no thinking to is not asked, and each model the person named
 * for an agent gives an answer of its own. ROGUESCIENTIST_FRESH_MODEL, where it is set, still names the model of the long
 * question.
 */
export function chooseFreshAll(lab: Lab, lead: LiveSession, now = Date.now(), wanted = process.env.ROGUESCIENTIST_FRESH_MODEL): Array<{ provider: Provider; model?: string; short?: boolean }> {
  const all = lab.modelChoices()
  const mine = all.find(p => p.id === lead.record.provider)
  const family = mine ? familyOf(mine) : lead.record.provider
  const free = (p: Provider) => { const l = lab.limits.get(p.id); return !l || !stillReached(l, now) }
  const others = all.filter(p => p.id !== lead.record.provider && familyOf(p) !== family && free(p) && lab.mayThink(p.id))
  const named = FRESH_FAMILIES.map(f => others.find(p => familyOf(p) === f)).filter((p): p is Provider => !!p)
  // every other agent that may think: one kept for thinking whatever its family, and one that is also given paths
  // where it is of another family than the one that leads
  // where none of the named families and nobody kept for thinking can be asked, one agent of any other family is asked at length
  const kept = all.filter(p => p.id !== lead.record.provider && free(p) && lab.thinksOnly(p.id) && !named.includes(p))
  const atLength = named.length || kept.length ? named : others.slice(0, 1)
  const thinkers = all.filter(p => p.id !== lead.record.provider && free(p) && !atLength.includes(p) && (lab.thinksOnly(p.id) || (lab.mayThink(p.id) && familyOf(p) !== family)))
  // the models the person named for an agent, those of them the agent has (all of them while its list is not known)
  // and not one the person keeps from thinking (`model_roles`): a mark on such a model stays in the file and is not used
  const chosen = (provider: Provider) => { const ids = (lab.models.get(provider.id) ?? []).map(m => m.id), mine = lab.thinkModels(provider.id).filter(m => lab.mayThink(provider.id, m)); return ids.length ? mine.filter(m => ids.includes(m)) : mine }
  const long = atLength.flatMap(provider => {
    const models = (lab.models.get(provider.id) ?? []).map(m => m.id), w = wanted?.trim()
    if (w && models.includes(w)) return [{ provider, model: w }]
    const mine = chosen(provider)
    if (mine.length) return mine.map(model => ({ provider, model }))
    // the strongest of its family that may think, and where that one may not, its usual model or the first that may
    const model = (STRONGEST[familyOf(provider)] ?? []).find(m => models.includes(m) && lab.mayThink(provider.id, m)) ?? lab.usualFor(provider.id, "think")
    return [{ provider, ...(model ? { model } : {}) }]
  })
  // a service that marks several of its models for this is asked once for each of them (Hugging Face: two makers)
  const short = thinkers.flatMap(provider => {
    const mine = chosen(provider)
    const marked = mine.length ? mine : (lab.models.get(provider.id) ?? []).filter(m => m.thinks && lab.mayThink(provider.id, m.id)).map(m => m.id)
    const usual = lab.usualFor(provider.id, "think")
    return marked.length ? marked.map(model => ({ provider, model, short: true })) : [{ provider, ...(usual ? { model: usual } : {}), short: true }]
  })
  return [...long, ...short]
}
/**
 * The model an agent is asked on when it only thinks and the person named none, in words for the settings: the one
 * taken as the strongest of a family that gets the long question, the models a service marks for this (Hugging
 * Face: one of each of two makers, read from its price list), and else its usual model.
 */
export function usualThinking(lab: Lab, p: Provider): string {
  const models = lab.models.get(p.id) ?? [], ids = models.map(m => m.id)
  const strong = FRESH_FAMILIES.includes(familyOf(p)) ? (STRONGEST[familyOf(p)] ?? []).find(m => ids.includes(m) && lab.mayThink(p.id, m)) : undefined
  if (strong) return strong
  const marked = models.filter(m => m.thinks && lab.mayThink(p.id, m.id)).map(m => m.id.split("/").at(-1)!)
  if (marked.length) return `by price, one of each maker (${marked.join(", ")})`
  const usual = lab.usualFor(p.id, "think") ?? (models.find(m => m.default) ?? models[0])?.id
  return usual ? `its usual model (${usual})` : "its usual model"
}
/** The first of them. */
export const chooseFresh = (lab: Lab, lead: LiveSession, now = Date.now(), wanted = process.env.ROGUESCIENTIST_FRESH_MODEL): { provider: Provider; model?: string } | undefined => chooseFreshAll(lab, lead, now, wanted)[0]

/**
 * The view across fields, asked with every question to a mind from outside. The paths of a run ask alike because
 * one agent writes all their tasks (86 paths in 11 lines of work, one of which took 42% of the attempts, a live run,
 * 2026-12-09), and "what has not been looked at" is still answered from inside the problem's own field. The person
 * said yes to this sentence on 2026-12-09, as one of three things to build.
 */
export const CROSS = "Say also which other field has solved a problem of this shape, and what that field would try first."
/** What every question to a mind from outside ends with: the view across fields, and each direction on a line that can be kept as a row. */
const ENDS = `${CROSS} ${DIRECTION_FORM}`

/** How long minds asked for a few lines may think before Rogue Scientist ends them: in a further round of a plateau (ROGUESCIENTIST_START_MS). Until 2026-12-15 also before the first paths. */
export const START_MS = Number(process.env.ROGUESCIENTIST_START_MS) || 5 * 60_000
/**
 * How long after minds from outside were last heard they are asked again, while the best still has hardly moved
 *: the time every research path has, and an hour where that was set shorter. The person asked for
 * every hour, and a run started with paths of ten minutes would otherwise ask every agent kept for thinking six
 * times an hour, from allowances that are small. ROGUESCIENTIST_AGAIN_MINUTES names another time.
 */
export const againMs = (pathMinutes: number) => (Number(process.env.ROGUESCIENTIST_AGAIN_MINUTES) || Math.max(60, pathMinutes)) * 60_000

/**
 * What belongs to the study the one that leads works on now: since when (`from`), its brief, and the person's words
 * that began it. A conversation can hold several studies, one goal after another, and until 2026-12-15 what minds from
 * outside were given was read from the whole conversation: the brief, the ideas and the paths of a goal that had ended,
 * and the person's first words of another study, reached a mind asked about a new goal (a review of the plateau
 * handoff).
 *
 * The study begins when its goal began (Kept.since), or where the agent set the goal in its brief, at that brief, which
 * comes just before. With no goal kept it is the whole conversation. Its brief is the latest one, where it was handed
 * over since then. The person's words are the first they wrote after an earlier goal ended (its notice, ENDED) and
 * after a brief with another goal, and where the agent set this goal, up to the brief that set it: never a word of an
 * earlier study, and never a later word taken for the task.
 */
export function studyOf(lead: LiveSession): { from: number; brief?: { brief: Brief; ts: number }; words?: { text: string; ts: number } } {
  const k = kept.get(lead.record.id), since = k?.since ?? 0
  const all = [...lead.history, ...lead.items]
  let from = since, upTo = Infinity
  // where an earlier goal ended
  let after = -Infinity
  for (const i of all) if (i.kind === "notice" && i.ts <= since && i.text.startsWith(ENDED)) after = Math.max(after, i.ts)
  if (k?.byAgent && k.objective) {
    // the brief that set this goal: the first of the briefs with it, back to one with another goal
    const briefs = briefsOf(all), aim = (b: { brief: Brief }) => (b.brief.goal ? goalOfBrief(b.brief.goal)?.objective : undefined)
    let set: { ts: number } | undefined
    for (let i = briefs.length - 1; i >= 0; i--) {
      const o = aim(briefs[i]!)
      if (o === k.objective) set = briefs[i]
      else if (o !== undefined && set) { after = Math.max(after, briefs[i]!.ts); break }
    }
    if (set) { from = Math.min(since, set.ts); upTo = set.ts }
  }
  const said = all.filter(i => i.kind === "user" && (i.source === undefined || i.source === "user") && i.ts > after && i.ts <= upTo) as Array<{ text?: string; ts: number }>
  const first = said.find(i => i.text?.trim())
  const latest = latestBrief(all)
  return { from, ...(latest && latest.ts >= from ? { brief: { brief: latest.brief, ts: latest.ts } } : {}), ...(first ? { words: { text: first.text!, ts: first.ts } } : {}) }
}

/**
 * What was found, from the brief of the one that leads and the latest reports of its paths in this study (studyOf,
 * foundOf in collab/reports.ts). Read once when a plateau is said, for the one that leads and for every mind asked
 * with it. A path's rows are its own by who was writing when they came (rowWriters), not by its name alone.
 *
 * With `after`: only what the paths of this study reported since then, and nothing of the brief. It is what is said
 * with a real gain, from the last reply of the one that leads (src/boot.ts).
 */
export function foundFor(lab: Lab, lead: LiveSession, after?: number): Found[] {
  const study = studyOf(lead)
  let read: ReturnType<typeof readScoreFile> | undefined, writers: ReturnType<typeof rowWriters> | undefined
  try { read = readScoreFile(lead.record.cwd) } catch { /* the paths are read without their rows */ }
  try { writers = rowWriters(lead.record.cwd) } catch { writers = new Map() }
  const paths = pathsNow(lab.store, lead.record.id, read ?? undefined, writers).filter(p => p.atWork || p.started >= study.from)
  if (after !== undefined) return foundOf({ paths, since: Math.max(study.from, after) })
  return foundOf({ ...(study.brief ? { brief: study.brief } : {}), paths, since: study.from })
}

/**
 * What the brief says the work may use and must keep, where it says it: the time, compute or usage given, and what
 * there is to work with with its rules. A mind from outside was not given either, and a way it named could need
 * what the person had ruled out (a review, 2026-12-15).
 */
function restrictionsOf(brief: Brief | undefined, short: boolean): string {
  if (!brief) return ""
  const data = (brief.data ?? []).map(d => few(d, 200)).filter(Boolean)
  return [
    brief.budget?.trim() ? `What the work may use, as the brief says: ${few(brief.budget, short ? 300 : 500)}` : "",
    data.length ? `What there is to work with, and its rules, as the brief says: ${few(data.join("; "), short ? 500 : 1000)}` : "",
  ].filter(Boolean).join("\n")
}

/**
 * Lines of a list within `room` characters, each counted with its line end: the last ones, which are the newest
 * where the list is oldest first (`newest`), or the first ones.
 */
function within(lines: readonly string[], room: number, newest = false): string[] {
  const out: string[] = []
  for (const l of newest ? [...lines].reverse() : lines) { if ((room -= l.length + 1) < 0) break; out.push(l) }
  return newest ? out.reverse() : out
}

/**
 * The study as a model outside it is told it, whoever asks and why: the goal and who set it, the task (the person's
 * words that began the study, the problem and the measure as the brief has them, what the work may use and must
 * keep), and that the person has written since, where they have. One reading for the minds asked at a plateau
 * (freshTask) and for the model asked to check a claim or to take a turn (secondTask): until 2026-12-16 the second
 * had its own, of the whole conversation.
 */
function studyFacts(lead: LiveSession, short: boolean): { study: ReturnType<typeof studyOf>; goal: string; task: string; stale: string } {
  const study = studyOf(lead), brief = study.brief?.brief, all = [...lead.history, ...lead.items]
  const k = kept.get(lead.record.id), aim = k?.objective
  const goal = aim ? `${k?.byAgent ? "The current goal, as the agent that leads set it in its brief from what the person asked" : "The goal the person set, which is what counts"}: ${few(aim, 300)}${/[.!?]$/.test(aim) ? "" : "."}` : ""
  // a word of the person since the account was written: the brief of this study, or where there is none yet, the study's beginning
  const said = all.filter(i => i.kind === "user" && (i.source === undefined || i.source === "user")) as Array<{ ts?: number }>
  const last = said.at(-1)?.ts, of = study.brief?.ts ?? study.words?.ts ?? study.from
  const stale = last !== undefined && last > of ? `The person has written to the agent that leads since ${study.brief ? "that brief" : study.words ? "those words" : "this goal began"} (last at ${clockAt(last)}). What they asked then is not given here, so this account may be out of date.` : ""
  const task = [
    short
      ? (brief?.problem ? `Problem: ${few(brief.problem, 900)}` : study.words ? `What the person first asked for, in their words: ${few(study.words.text, 600)}` : "")
      : [study.words ? `What the person first asked for, in their words: ${few(study.words.text, 600)}` : "", brief?.problem ? `Problem: ${few(brief.problem, 900)}` : ""].filter(Boolean).join("\n"),
    brief?.measure ? `Measured: ${few(brief.measure, 500)}` : "",
    restrictionsOf(brief, short),
  ].filter(Boolean).join("\n")
  return { study, goal, task, stale }
}

/**
 * What the fresh mind is told: the goal and who set it, the problem as the brief has it (and, where the agent set the
 * goal, the person's words that began the study), what the work may use and must keep (restrictionsOf), how long the
 * work has stood, what was found (`found`, foundFor), the paths that were taken, what they said they would try, and
 * how the answers of minds asked before began. All of it is of this study (studyOf).
 *
 * The task, what may be used, what was found and the question with its form are said whole. What is left of 2,500
 * characters (the short question) or 9,000 (the long one) holds the rest, which is history: the answers of minds
 * before first, then the paths' names and what they said they would try, the newest of each, half of what is left at
 * least for each. Until 2026-12-15 the paths' names stood outside that room, and 150 paths made the short question
 * 5,405 characters and the long one 16,963 (a review). A word of the person newer than the brief is said to be there
 * and is not given: what the person asks is the one that leads' to weigh.
 */
export function freshTask(lab: Lab, lead: LiveSession, stood: string, short = false, found: readonly Found[] = foundFor(lab, lead)): string {
  const facts = studyFacts(lead, short), { study, stale } = facts
  const foundSaid = foundText(found, short ? 900 : 3000, "outside")
  // what is left for the history: the answers of minds before, then the paths and what they would try
  let room = Math.max(0, (short ? 2500 : 9000) - foundSaid.length)
  const before = saidBefore(lab, lead.record.id, Math.min(short ? 900 : 2400, room), study.from)
  room -= before.reduce((n, l) => n + l.length + 1, 0)
  const sessions = lab.store.sessions(1000).filter(r => r.parentId === lead.record.id && /^↳ [^·]+ · /.test(r.title) && !THOUGHT.test(r.title) && !SURVEY.test(r.title) && r.createdAt >= study.from).sort((a, b) => a.createdAt - b.createdAt)
  const pathLines = short ? sessions.map(r => r.title.replace(/^↳ /, "").split(" · ")[0]!.trim()) : sessions.map(r => `- ${few(r.title.replace(/^↳ /, ""), 150)}`)
  const ideaLines = [...ideasOf(lab.store, lead.record.id)].filter(i => i.at >= study.from).reverse().map(i => `- ${i.path || "the one that leads"}: ${few(i.text, 200)}`)
  const need = (ls: readonly string[]) => ls.reduce((n, l) => n + l.length + 1, 0)
  const paths = within(pathLines, Math.max(Math.floor(room / 2), room - need(ideaLines)), true)
  const ideas = within(ideaLines, room - need(paths))
  const pathsLeft = pathLines.length - paths.length, ideasLeft = ideaLines.length - ideas.length
  const leftWords = (n: number, what: string) => (n ? ` (${precise(n)} ${what} left out here for room)` : "")
  const task = [facts.goal, facts.task].filter(Boolean).join("\n")
  const history = [
    paths.length ? (short
      ? `The paths that were taken, by name (${precise(pathLines.length)}${pathsLeft ? `, the ${precise(pathsLeft)} earliest left out here for room` : ""}): ${paths.join(", ")}`
      : `Every path that was taken, in the order they began, by its name and how its task begins (${precise(pathLines.length)})${leftWords(pathsLeft, pathsLeft === 1 ? "earliest is" : "earliest are")}:\n${paths.join("\n")}`) : "",
    ideas.length ? `What the paths said they were about to try, newest first${leftWords(ideasLeft, ideasLeft === 1 ? "older one is" : "older ones are")}:\n${ideas.join("\n")}` : "",
    before.length ? `${BEFORE}\n${before.join("\n")}` : "",
  ]
  // "Several agents have worked on the problem below for a long time and have come to a stand" was said of a plateau
  // 11 minutes into a run whose paths were 9 minutes into their hour (a live run, 2026-12-16). How long the best has
  // stood is in the sentence that follows, from the record; this one says no length of its own.
  const where = `Several agents work on the problem below. How its best score stands: ${stood.replace(/ roguescientist goal says how the goal stands\.$/, "")}`
  if (short) return [
    "A view from outside is wanted, and only that. You are asked to think: you have no tools here and need none. Your one answer is all that is wanted of you.",
    where,
    task, stale, foundSaid, ...history,
    `${GIVEN} Name the assumption or unanswered question that could most explain these results, and the evidence that would tell it apart from the current explanation; if these notes cannot tell, say what is missing. ${CROSS} A few lines and no more: several models are asked this at the same time, and their answers are read together. ${DIRECTION_FORM}`,
  ].filter(Boolean).join("\n\n")
  return [
    "A view from outside is wanted, and only that. You are asked to think: run no command, open no file, change nothing. Your one answer is all that is wanted of you, so take the time it needs.",
    where,
    task, stale, foundSaid, ...history,
    `${GIVEN} Which assumption or unanswered question could explain these results? What evidence would tell your explanation apart from the one the work rests on now, and what is the first thing someone would do to find out? If these notes are not enough to tell, say what is missing. Then name what in this problem has not been looked at that your explanation points to: for each, the question it would answer and why the answer could matter. ${ENDS}`,
  ].filter(Boolean).join("\n\n")
}
/**
 * What a mind from outside is told of what it was given. Until 2026-12-15: "You have seen none of that work, and that
 * is why you are asked. Do not improve what is listed", with three to five approaches wanted. It had been given the
 * ideas of the paths, and a quota of approaches asks for a count and not for an explanation that can be tested (a
 * review of the research loop).
 */
const GIVEN = "You were given selected notes of this work, not the work itself, and cannot run anything. Do not aim at a score."

/** A conversation that only thought, by its title: a fresh mind or a question of `roguescientist think`. It is no path. */
export const THOUGHT = /^↳ (fresh-mind|think-)/
/** How a question to a mind from outside begins the part that says what minds said before. */
export const BEFORE = "What minds from outside said when they were asked before, newest first, as each began:"
/** The conversations that only thought for this one, the latest first. */
const thoughts = (lab: Lab, leadId: string, from = 0) => lab.store.sessions(1000).filter(r => r.parentId === leadId && THOUGHT.test(r.title) && r.createdAt >= from).sort((a, b) => b.createdAt - a.createdAt)
/**
 * When a mind from outside was last heard for this conversation, asked by Rogue Scientist or by the one that leads (roguescientist
 * think): when the last of them ended, and not when it was asked. A first round of a plateau may think for half an
 * hour, and counted from the asking the next round came when the paths started on its answers had had 25 of their
 * 60 minutes. Read from the record, so a restart knows it too.
 */
export function lastThought(lab: Lab, leadId: string, from = 0): number | undefined {
  try { const all = thoughts(lab, leadId, from); return all.length ? Math.max(...all.map(r => Math.max(r.createdAt, r.updatedAt ?? 0))) : undefined } catch { return undefined }
}
/**
 * How each earlier answer of a mind from outside began, a line each, the latest first, within `room` characters.
 * A mind asked again an hour later sees none of the earlier answers otherwise, and the same direction came twice
 * from two models in one round (a live run, 2026-12-09). Only an answer that was given whole, which is what the
 * one that leads was handed: of a mind that Rogue Scientist ended at its time the half that had come is no answer.
 */
function saidBefore(lab: Lab, leadId: string, room: number, from = 0): string[] {
  const lines: string[] = []
  try {
    for (const r of thoughts(lab, leadId, from)) {
      if (!lab.store.events({ sessionId: r.id, type: "turn.completed", limit: 1 }).length) continue
      const text = lastAssistantText(lab.store.lastItems(r.id, 40)).replace(/\s+/g, " ").trim()
      if (!text) continue
      const line = `- ${r.title.replace(/^↳ /, "").split(" · ")[0]}: ${few(text, 170)}`
      if ((room -= line.length) < 0) break
      lines.push(line)
    }
  } catch { /* asked without it */ }
  return lines
}

/**
 * The requests for fresh minds, one for each agent that is asked: none when no agent of another family can be asked
 * now. `found` is what was found (foundFor), read once by the caller for the one that leads and for these minds. `before` is set where the question says how earlier answers began: what Rogue Scientist then says of these minds says
 * so too (askFresh in collab/helpers.ts).
 */
export function freshAsks(lab: Lab, lead: LiveSession, stood: string, again = false, found?: readonly Found[]): Array<{ ask: HelperAsk; who: string; before?: true }> {
  const chosen = chooseFreshAll(lab, lead)
  if (!chosen.length) return []
  const told = (task: string) => (task.includes(BEFORE) ? { before: true as const } : {})
  // what was found is read once for every mind asked (foundFor)
  const f = found ?? foundFor(lab, lead)
  // a further round of one plateau is a few lines of everyone, each on its usual effort: it comes every hour
  if (again) { const lines = freshTask(lab, lead, stood, true, f); return chosen.map(c => ({ ask: { agent: c.provider.id, ...(c.model ? { model: c.model } : {}), task: lines }, who: c.provider.name + (c.model ? ` (${c.model})` : ""), ...told(lines) })) }
  const task = freshTask(lab, lead, stood, false, f), shortTask = chosen.some(c => c.short) ? freshTask(lab, lead, stood, true, f) : ""
  return chosen.map(c => ({ ask: { agent: c.provider.id, ...(c.model ? { model: c.model } : {}), effort: "max" as const, task: c.short ? shortTask : task }, who: c.provider.name + (c.model ? ` (${c.model})` : ""), ...told(c.short ? shortTask : task) }))
}

/** The first of them. */
export const freshAsk = (lab: Lab, lead: LiveSession, stood: string): { ask: HelperAsk; who: string } | undefined => freshAsks(lab, lead, stood)[0]
