/**
 * The literature survey: one sub agent that finds what is published on the problem and keeps it for every agent of
 * the project. The agent that leads asks for it (roguescientist survey "what to look for"), when it judges that it
 * needs it, and nothing waits for it.
 *
 * Every agent can search the web and open a page (asked.ts), and in the first real run with those tools the one
 * that led searched three and a half minutes in, after it had started five paths, and in 29 minutes 23 sub agents
 * made no search and opened no page (a live run, 2026-12-12). An ability that is there is not a step that is taken.
 * The person looked at that run and asked where the survey was. So the survey became a step of the order: Rogue
 * Scientist started it as soon as a brief was on the Board, and research paths waited for it. Until 2026-12-15, when
 * a race on Kaggle Titanic showed the other side: the one that led knew the problem, said it was finished three
 * minutes in, and the survey went on reading for nobody. The person: the agents know enough, they try things
 * themselves first, and the literature is pulled in when they need help to see wider. So it is asked for by the one
 * that leads, which is told that it is there. What it says is said to the one that leads when it ends, with what the
 * record then holds.
 *
 * The first survey that ran was asked for the best results and their sources, and it brought a list of addresses
 * with a number each. The person looked at that page and said it needs to be a literature survey (2026-12-12): the
 * lines of work of the field, the works of each line in the order they built on each other, what is established
 * and what is open. How that is done is a skill, one file that the survey is given whole and that a person can
 * read and change (skills/literature-survey/SKILL.md), as the skill of a scored experiment is (research/score-goal.ts).
 * What the survey writes at its end is kept as a file beside the record, and the page reads its parts from it.
 *
 * It reads and notes. It runs no experiment: what to try from what it found is the one that leads' to decide.
 */
import { bestClaimed, lineKey, linesOfWork, readRows, sourcesOf, standingOf, workName, PRIOR_DIR, SURVEY_FILE, type PriorRow, type Source } from "./store"
import { readFileSync } from "node:fs"
import { join } from "node:path"

/** How a literature survey is done, as the survey is given it: the body of the skill file, without its head. */
export const SURVEY_SKILL = readFileSync(join(import.meta.dir, "skills/literature-survey/SKILL.md"), "utf8").split("---\n").at(-1)!.trim()

/** The name the survey has among the sub agents, and its title. It is no research path, though it is named like one. */
export const SURVEY_NAME = "prior-work"
export const SURVEY_TITLE = `↳ ${SURVEY_NAME} · A literature survey`
/** A conversation that surveys prior work, by its title. */
export const SURVEY = /^↳ prior-work · /
/** Where it is kept that a survey of a conversation was started, and when: read against the ask, also after a restart. */
export const surveyKey = (leadId: string) => `survey:asked:${leadId}`
/** Where roguescientist survey keeps what the one that leads asked to be looked at; the window starts the survey from it. */
export const surveyWantedKey = (leadId: string) => `survey:wanted:${leadId}`
export interface SurveyWanted { at: number; focus: string }

const few = (text: unknown, max: number) => { const t = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : ""; return t.length > max ? t.slice(0, max - 1) + "…" : t }
const n = (v: number) => v.toLocaleString("en-US")
const one = (count: number, thing: string, things = `${thing}s`) => `${n(count)} ${count === 1 ? thing : things}`
const RECORD = join(PRIOR_DIR, "record.jsonl")

/** What the survey is told: what is wanted and of which problem, the tools it has, and the skill whole. */
export function surveyTask(f: { problem?: string; measure?: string; asked?: string; focus?: string; minutes: number; launcher: string; has?: string }): string {
  return [
    `A literature survey is wanted, and only that: what is published on the problem below, found, read and kept for every agent of this project. The agent that leads the work asked for it, and goes on working while you read. You have ${f.minutes} ${f.minutes === 1 ? "minute" : "minutes"} at most: Rogue Scientist ends you then, and what is kept by then stays.`,
    [
      f.focus ? `What the agent that leads wants looked at, in its words: ${few(f.focus, 800)}` : "",
      f.problem ? `Problem: ${few(f.problem, 1200)}` : "",
      f.measure ? `Measured: ${few(f.measure, 600)}` : "",
      f.asked ? `What the person asked for, in their words: ${few(f.asked, 800)}` : "",
    ].filter(Boolean).join("\n"),
    [
      "Three tools are for this. web_search searches the web. open_page reads an address as text. note_source writes into the project's record what a work holds: who wrote it and when, the line of work it belongs to, what it adds, how it stands to other works, the best it claims.",
      `Every search and every page is kept in the record as it comes back (${RECORD}, the pages as files beside it). A note is kept only when you write one, and it is what the other agents and the person read: a work without a note is an address and a file of text to them.`,
      `A page that a browser draws with scripts reads as empty through open_page, Kaggle's among them. Kaggle and Hugging Face are read with \`${f.launcher} research kaggle ...\` and \`${f.launcher} research hf ...\` (\`${f.launcher} research --help\` lists them).`,
      f.has ?? "",
    ].filter(Boolean).join(" "),
    `How a literature survey is done here:\n\n${SURVEY_SKILL}`,
    `Run no experiment and change no file of the work. Others do that, from what you bring. Your last reply is the survey: Rogue Scientist keeps it as written (${SURVEY_FILE}), gives it to the one that leads, and shows it to the person on the Prior work page under its headings.`,
  ].filter(Boolean).join("\n\n")
}

/** What the record holds, as a sentence for an agent that starts on it: nothing where it holds nothing. */
export function recordHas(rows: PriorRow[]): string {
  const searches = rows.filter(r => r.kind === "search" && !r.failed).length, sources = sourcesOf(rows)
  const read = sources.filter(s => s.read).length, noted = sources.filter(s => s.note).length
  if (!searches && !read && !noted) return ""
  return `The record already holds ${one(searches, "search", "searches")}, ${one(read, "page")} read and ${one(noted, "source")} with a note, from agents of this project before you: a search with words searched before and a page read before are answered from it.`
}

/** How many works of one line are named to the one that leads; the rest are counted and are in the record. */
const SAID = 12
/**
 * The facts of the record after a survey: how much was searched, read and noted, the best a noted work claims, and
 * the noted works by line of work, each by its authors and year. Counted by code from the rows, so that it does
 * not rest on what the survey says of itself.
 */
export function recordSaid(rows: PriorRow[], lowerIsBetter?: boolean, kept = false, order: string[] = []): string {
  const searches = rows.filter(r => r.kind === "search"), sources = sourcesOf(rows)
  const failed = searches.filter(r => r.kind === "search" && r.failed).length
  const read = sources.filter(s => s.read), noted = sources.filter(s => s.note), unread = sources.filter(s => standingOf(s) === "found").length
  // the lines in the order the survey wrote them, where it named them as its notes do
  const lines = linesOfWork(noted, order), named = lines.filter(l => l.key).length
  const out = [`The project's record of prior work (${RECORD}) now holds ${one(searches.length, "search", "searches")}${failed ? ` (${n(failed)} of them failed)` : ""}, ${one(sources.length, "source")} found, ${one(read.length, "page")} read and ${one(noted.length, "work")} with a note${named ? ` in ${one(named, "line", "lines")} of work` : ""}${unread ? `; ${one(unread, "source")} that a search found ${unread === 1 ? "was" : "were"} not opened` : ""}.`]
  if (noted.length) {
    const best = lowerIsBetter === undefined ? undefined : bestClaimed(noted, lowerIsBetter)
    if (best) out.push(`The best a noted work claims on the measure is ${best.note!.score} (${few(workName(best), 90)}). It is what its source says and was not run here; it is no goal of this work.`)
    const works = (all: Source[]) => all.slice(0, SAID).map(s => few(workName(s), 60)).join(" · ") + (all.length > SAID ? ` · and ${n(all.length - SAID)} more` : "")
    out.push(`The noted works by line of work, the earliest of each line first:\n${lines.map(l => `- ${l.key ? l.name : "No line of work named"} (${n(l.works.length)}): ${works(l.works)}`).join("\n")}`)
  }
  out.push(`${kept ? `The survey as it was written is kept at ${SURVEY_FILE}. ` : ""}Every agent of the project reads the record with its file tools, and the Prior work tab shows it to the person.`)
  return out.join("\n\n")
}

/**
 * How a survey longer than this is given to the one that leads: its beginning, and where the whole of it is. A real
 * survey was 16,227 characters, and at 12,000 the one that led got it without what is open in the literature, which
 * is the part research begins from (a live run, 2026-12-12). So a survey is given whole unless it is far longer
 * than one has been.
 */
const MOST = 40_000
/** What is said to the one that leads when the survey has ended: the survey as written, and what the record holds. */
export function surveySaid(project: string, got: { who: string; report?: string; none?: string; file?: string }, lowerIsBetter?: boolean): string {
  const rows = readRows(project)
  const order = got.report ? surveyParts(got.report).lines.map(l => l.title) : []
  const has = rows.some(r => r.kind === "search" || r.kind === "page" || r.kind === "note") ? recordSaid(rows, lowerIsBetter, !!got.file, order) : `The project's record of prior work (${RECORD}) holds nothing: no search was made and no page was read.`
  const rest = got.report && got.report.length > MOST ? `${n(got.report.length - MOST)} more characters are in ${got.file ?? "the survey's own conversation"}` : ""
  const report = rest ? `${got.report!.slice(0, MOST)}\n… (cut here; ${rest})` : got.report
  if (!report) return `The literature survey you asked for (${got.who}) brought no survey: ${got.none ?? "none came"}.\n\n${has}`
  return `The literature survey you asked for has ended (${got.who}). It searched the web and read sources, and ran nothing. The survey, as it wrote it and not checked by anyone:\n\n${report}\n\n${has}`
}

// ── the survey as written, read by its headings ─────────────────────────────────────────────────────────────────

/** One part of a survey under a heading of its own that is none of the five. */
export interface SurveyPart { title: string; text: string }
/**
 * A survey as its parts. The skill asks for five headings, and what stands under each is one part of the page:
 * what is established, the lines of work (each under a heading of its own, with the line's name), what is open,
 * what was looked for and not found, what could not be read. A heading that is none of these keeps its own title
 * (`more`). A text with none of the five is no survey by its headings, and stands whole as `whole`.
 */
export interface SurveyParts {
  established?: string
  /** The lines of work in the order the survey names them, each with what it says of the line. */
  lines: SurveyPart[]
  /** What stands under "Lines of work" before the first line's heading. */
  linesSaid?: string
  open?: string; notFound?: string; unread?: string
  more: SurveyPart[]
  whole?: string
}
const HEADS: Array<[RegExp, "established" | "lines" | "open" | "notFound" | "unread"]> = [
  [/^what is established|^established/, "established"], [/^lines of work/, "lines"], [/^open in the literature|^open questions|^what is open/, "open"],
  [/^looked for and not found|^not found/, "notFound"], [/^could not be read|^not read/, "unread"],
]
/** A heading of markdown, or a line that is nothing but bold words: how models write a heading they were not asked for. */
const headOf = (line: string): { level: number; title: string } | undefined => {
  const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
  if (h) return { level: h[1]!.length, title: h[2]!.replace(/[*_`]/g, "").replace(/^\d+[.)]\s*/, "").replace(/[:.]$/, "").trim() }
  const b = /^\s*(?:\*\*|__)(.+?)(?:\*\*|__):?\s*$/.exec(line)
  return b ? { level: 7, title: b[1]!.replace(/^\d+[.)]\s*/, "").replace(/[:.]$/, "").trim() } : undefined
}
export function surveyParts(text: string): SurveyParts {
  const parts: SurveyParts = { lines: [], more: [] }
  let at: { kind: "established" | "lines" | "open" | "notFound" | "unread" | "line" | "more" | "before"; title: string; level: number; rows: string[] } = { kind: "before", title: "", level: 0, rows: [] }
  let linesLevel = 0, any = false
  const close = () => {
    const said = at.rows.join("\n").trim()
    if (at.kind === "line") parts.lines.push({ title: at.title, text: said })
    else if (at.kind === "more") { if (said) parts.more.push({ title: at.title, text: said }) }
    else if (at.kind === "lines") { if (said) parts.linesSaid = said }
    else if (at.kind !== "before" && said) parts[at.kind] = parts[at.kind] ? `${parts[at.kind]}\n\n${said}` : said
  }
  for (const line of text.replace(/\r/g, "").split("\n")) {
    const head = headOf(line)
    if (!head) { at.rows.push(line); continue }
    const key = head.title.toLowerCase().replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim()
    const known = HEADS.find(([re]) => re.test(key))?.[1]
    // under "Lines of work" a deeper heading names a line (a line of bold words does too), and so does the next
    // heading as deep as that one; a heading deeper than the line it stands in is words of that line
    const namesLine = linesLevel > 0 && head.level > linesLevel && (at.kind === "lines" || (at.kind === "line" && head.level <= at.level))
    if (known) { close(); any = true; linesLevel = known === "lines" ? head.level : 0; at = { kind: known, title: head.title, level: head.level, rows: [] } }
    else if (namesLine) { close(); at = { kind: "line", title: head.title, level: head.level, rows: [] } }
    // a heading deeper than the part it stands in is words of that part
    else if (at.kind !== "before" && head.level > at.level) at.rows.push(head.title)
    else { close(); linesLevel = 0; at = { kind: "more", title: head.title, level: head.level, rows: [] } }
  }
  close()
  if (!any) return { lines: [], more: [], ...(text.trim() ? { whole: text.trim() } : {}) }
  return parts
}

/** The words of a line's name that tell it from another: without the small words, in one order. */
const lineWords = (name: string) => lineKey(name).split(" ").filter(w => w && !/^(a|an|and|by|for|in|of|on|the|to|with)$/.test(w)).sort().join(" ")
/** Whether two names are one line of work: the same words, whatever their case, their marks, their order and their small words. */
export const sameLine = (a: string, b: string) => lineKey(a) === lineKey(b) || (!!lineWords(a) && lineWords(a) === lineWords(b))

/** One line of a text of markdown as plain words, with the words it began with in bold where it did: a heading run into its paragraph. */
export interface PlainRow { t: string; label?: string }
const unmarked = (line: string) => line
  .replace(/!?\[([^\]]+)\]\((?:[^()]|\([^()]*\))*\)/g, "$1").replace(/(\*\*|__)(.+?)\1/g, "$2").replace(/(^|[^*\w])\*([^*\s][^*]*?)\*(?!\w)/g, "$1$2").replace(/`([^`]+)`/g, "$1")
  .replace(/^(\s*)[-*+]\s+/, "$1· ").replace(/^\s*\|\s*/, "").replace(/\s*\|\s*$/, "").replace(/\s*\|\s*/g, "  ·  ").replace(/^#{1,6}\s+/, "").replace(/\s+$/, "")
/**
 * A text of markdown as plain lines of words: the marks of bold, code and links are taken out, a list keeps its
 * points, a table its cells, and no two empty lines follow each other. A line that began in bold says with which
 * words, so that a page can set them apart: a survey writes "**Optimality.** It was proved in ..." and a list of
 * works "- **Trump 1979** found ...".
 */
export function plainRows(text: string): PlainRow[] {
  const out: PlainRow[] = []
  for (const line of text.replace(/\r/g, "").split("\n")) {
    if (/^\s*\|?\s*:?-{3,}[-:| ]*$/.test(line)) continue
    const t = unmarked(line)
    if (!t.trim() && (!out.length || !out.at(-1)!.t.trim())) continue
    const bold = /^\s*(?:[-*+]\s+|\d+[.)]\s+)?(\*\*|__)(.+?)\1/.exec(line), label = bold ? unmarked(bold[2]!).trim() : ""
    out.push({ t, ...(label && t.includes(label) ? { label } : {}) })
  }
  while (out.length && !out.at(-1)!.t.trim()) out.pop()
  return out
}
/** A text of markdown as plain words. */
export const plainOf = (text: string) => plainRows(text).map(r => r.t).join("\n")
