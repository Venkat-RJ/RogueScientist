/**
 * The record of prior work of a project: every search of the web an agent made and every page one opened.
 *
 * It is written by the tool at the moment the search or the page comes back, so that no agent has to remember to
 * note anything, and it is read by whoever comes next: another agent that asks the same, the one that leads, the
 * person. A search that is kept only in the conversation of the agent that made it is gone when that agent ends: in
 * a run of 20 hours the published work was first read after 10, by one agent, and no other could see it.
 *
 * It lives in the project's folder (`.roguescientist-research/prior-work/`), beside what the readers of Kaggle and
 * Hugging Face fetch: one file of rows, one row a line, and the pages as files of text that any agent reads with
 * its file tools. A row is added and never changed, as in the score file.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { join } from "node:path"

export interface Link { title: string; url: string }
/** One search of the web: who asked, the words, through which service, and what came back or why nothing did. */
export interface SearchRow {
  kind: "search"; at: number
  /** The conversation that asked, by its id. */
  by?: string
  query: string
  /** The words the service searched with, where they differ from the words asked. */
  sent?: string
  /** The service that carried the search, by name, and its model. */
  through?: string; model?: string
  seconds?: number
  found: Link[]
  /** What the search service wrote of what it found. No agent of the project wrote it. */
  said?: string
  failed?: string
}
/** One page opened: who asked, the address, and what was read or why nothing was. */
export interface PageRow {
  kind: "page"; at: number; by?: string
  url: string
  /** The address that answered, where the page was sent on. */
  landed?: string
  title?: string
  type?: string
  /** How many characters of text were read, or how many bytes where it is no text. */
  chars?: number; bytes?: number
  /** The page as kept, relative to the project's folder. */
  file?: string
  /** How many links the page has. */
  links?: number
  failed?: string
}
/**
 * What an agent that read a source wrote of it: what it is, what it does and the best it claims. A search finds
 * addresses and a page is text, and neither says what a source reached: that is read by an agent, and kept here
 * so that the next one does not read the page again to learn it. The latest note of an address is how it stands.
 */
export interface NoteRow {
  kind: "note"; at: number; by?: string
  url: string
  title?: string
  /** Who wrote it and in which year, as the work has them. */
  authors?: string; year?: number
  /** What it is, in the agent's word: a paper, code, a notebook, a discussion, a table of results. */
  what?: string
  /** The line of work it belongs to, in a few words: the same words for every work of one line. */
  line?: string
  /** How it stands to other works: what it builds on, improves, contradicts, or what replaced it. */
  relates?: string
  /** The best number the source claims on the measure of this work, where it claims one. */
  score?: number
  /** That claim in words: the number, on what, by whom, when. */
  claim?: string
  /** What the source does, in a sentence or two. */
  does?: string
  /** What came of running it here, where it was run: the number reached, and that it was. */
  replayed?: string
}
/** The literature survey the agent that leads asked for: when it began, and how it ended. */
export interface SurveyRow {
  kind: "survey"; at: number
  /** The conversation that surveys, and the one it surveys for. */
  by?: string; lead?: string
  state: "started" | "ended" | "failed"
  /** By when it is ended at the latest, where it has started. */
  ends?: number
  /** Why it brought no report, where it brought none. */
  why?: string
  /** The survey as it was written, kept as a file, relative to the project's folder. */
  file?: string
}
export type PriorRow = SearchRow | PageRow | NoteRow | SurveyRow
const KINDS = new Set(["search", "page", "note", "survey"])

export const PRIOR_DIR = join(".roguescientist-research", "prior-work")
export const priorDir = (project: string) => join(project, PRIOR_DIR)
const recordPath = (project: string) => join(priorDir(project), "record.jsonl")

/** Adds one row to the record. A row that cannot be written is said to whoever asked: nothing is kept silently unkept. */
export function addRow(project: string, row: PriorRow): void {
  mkdirSync(priorDir(project), { recursive: true })
  appendFileSync(recordPath(project), JSON.stringify(row) + "\n")
}

/** Every row of the record, oldest first. A line that is no row (a write cut short) is passed over. */
export function readRows(project: string): PriorRow[] {
  let text: string
  try { text = readFileSync(recordPath(project), "utf8") } catch { return [] }
  const rows: PriorRow[] = []
  for (const line of text.split("\n")) {
    if (!line.trim()) continue
    try {
      const row = JSON.parse(line) as PriorRow
      if (row && KINDS.has(row.kind) && typeof row.at === "number") rows.push(row)
    } catch { /* not a row */ }
  }
  return rows
}

/**
 * An address as it is compared: two ways of writing one page are one source. The scheme, "www.", a closing slash,
 * the part after "#" and what only follows a reader around (utm_...) do not make another page.
 */
export function addressKey(url: string): string {
  try {
    const u = new URL(url)
    const query = [...u.searchParams].filter(([k]) => !/^(?:utm_\w+|fbclid|gclid|ref_src)$/i.test(k)).map(([k, v]) => `${k}=${v}`).sort().join("&")
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${query ? `?${query}` : ""}`
  } catch { return url.trim() }
}
/** The words of a search as they are compared: letter case and spacing do not make another search. */
export const queryKey = (query: string) => query.toLowerCase().replace(/\s+/g, " ").trim()

/** Keeps what a page held as a file in the record, and says where, relative to the project's folder. */
export function keepPage(project: string, url: string, content: string | Uint8Array, ending = "txt"): string {
  const dir = join(priorDir(project), "pages")
  mkdirSync(dir, { recursive: true })
  const key = addressKey(url)
  const name = `${key.replace(/[^A-Za-z0-9.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "page"}-${createHash("sha256").update(key).digest("hex").slice(0, 8)}.${ending}`
  writeFileSync(join(dir, name), content)
  return join(PRIOR_DIR, "pages", name)
}

/** Where the latest literature survey is kept as it was written, relative to the project's folder. */
export const SURVEY_FILE = join(PRIOR_DIR, "survey.md")
/**
 * Keeps the survey as written in a file of its own, named by when it ended (UTC), and says where. The latest survey
 * is the one that stands, and is at `SURVEY_FILE` as well, where every agent looks for it. A second survey written
 * over the first left the row of the first in the record pointing at the words of the second (an outside review,
 * 2026-12-15).
 */
export function keepSurvey(project: string, text: string, at = Date.now()): string {
  const dir = priorDir(project), body = text.endsWith("\n") ? text : text + "\n"
  mkdirSync(dir, { recursive: true })
  const stamp = new Date(at).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-")
  let name = `survey-${stamp}.md`
  for (let n = 2; existsSync(join(dir, name)); n++) name = `survey-${stamp}-${n}.md`
  writeFileSync(join(dir, name), body)
  writeFileSync(join(project, SURVEY_FILE), body)
  return join(PRIOR_DIR, name)
}
/** The survey as it was written, where one was. */
export function readSurvey(project: string): string | undefined {
  try { return readFileSync(join(project, SURVEY_FILE), "utf8") } catch { return undefined }
}

/** The latest search with these words that brought results. */
export function searchedBefore(rows: PriorRow[], query: string): SearchRow | undefined {
  const key = queryKey(query)
  return rows.findLast((r): r is SearchRow => r.kind === "search" && !r.failed && queryKey(r.query) === key)
}
/**
 * Earlier searches of the project whose words are close to these, latest first: at least half of the words asked
 * now stand in them. An agent that words its search another way than the one before it is told so what the
 * project searched already: in a first real check two agents asked the same question in other words, and the
 * second learned nothing of what the first had found. The half is an agent's choice.
 */
export function nearSearches(rows: PriorRow[], query: string): SearchRow[] {
  const words = (q: string) => new Set(queryKey(q).split(/[^\p{L}\p{N}]+/u).filter(w => w.length > 1))
  const mine = words(query), own = queryKey(query), seen = new Set<string>(), out: SearchRow[] = []
  if (!mine.size) return out
  for (const r of rows.toReversed()) {
    if (r.kind !== "search" || r.failed) continue
    const key = queryKey(r.query)
    if (key === own || seen.has(key)) continue
    seen.add(key)
    const theirs = words(r.query)
    let shared = 0
    for (const w of mine) if (theirs.has(w)) shared++
    if (shared * 2 >= mine.size) out.push(r)
  }
  return out
}
/** The latest reading of this address whose kept file is still there. */
export function readBefore(project: string, rows: PriorRow[], url: string): PageRow | undefined {
  const key = addressKey(url)
  return rows.findLast((r): r is PageRow => r.kind === "page" && !r.failed && !!r.file && (addressKey(r.url) === key || (!!r.landed && addressKey(r.landed) === key)) && existsSync(join(project, r.file)))
}

/** How a source stands here: a search found it, an agent read it, an agent wrote what it holds, or it was run here. */
export type Standing = "found" | "read" | "noted" | "replayed"
/** One source of the record: an address a search found or an agent opened, and how it stands. */
export interface Source {
  url: string; title: string
  /** When it first came up, and in how many searches it was found. */
  seen: number; found: number
  /** Its latest reading, where it was read. */
  read?: PageRow
  /** The latest note an agent wrote of it, where one did. */
  note?: NoteRow
}
export const standingOf = (s: Source): Standing => (s.note?.replayed ? "replayed" : s.note ? "noted" : s.read ? "read" : "found")
/** The sources of the record, in the order they first came up. */
export function sourcesOf(rows: PriorRow[]): Source[] {
  const all = new Map<string, Source>()
  const of = (url: string, title: string, at: number) => {
    const key = addressKey(url)
    let s = all.get(key)
    if (!s) all.set(key, s = { url, title, seen: at, found: 0 })
    if (!s.title && title) s.title = title
    return s
  }
  // an address that was sent on is one source with the address that answered
  const moved = new Map<string, string>()
  for (const row of rows) if (row.kind === "page" && !row.failed && row.landed && addressKey(row.landed) !== addressKey(row.url)) moved.set(addressKey(row.url), row.landed)
  for (const row of rows) {
    if (row.kind === "search") for (const link of row.found) of(link.url, link.title, row.at).found++
    else if (row.kind === "page") {
      if (row.failed) continue
      const s = of(row.landed ?? row.url, row.title ?? "", row.at)
      s.read = row
      if (row.title) s.title = row.title
      // the address asked for and the address that answered are one source
      if (row.landed && addressKey(row.landed) !== addressKey(row.url)) { const asked = all.get(addressKey(row.url)); if (asked && asked !== s) { asked.read = row; if (row.title && !asked.title) asked.title = row.title } }
    } else if (row.kind === "note") {
      const s = of(moved.get(addressKey(row.url)) ?? row.url, row.title ?? "", row.at)
      // a later note says what changed: what it leaves out stands as the note before it had it
      s.note = { ...s.note, ...row }
      if (row.title) s.title = row.title
    }
  }
  return [...all.values()]
}

/** The survey of the record as it stands: the latest row of the latest survey, and when that survey began. */
export function surveyOf(rows: PriorRow[]): { state: SurveyRow["state"]; began: number; at: number; by?: string; ends?: number; why?: string } | undefined {
  const started = rows.findLast((r): r is SurveyRow => r.kind === "survey" && r.state === "started")
  if (!started) return undefined
  const last = rows.findLast((r): r is SurveyRow => r.kind === "survey")!
  return { state: last.state, began: started.at, at: last.at, ...(started.by ? { by: started.by } : {}), ...(started.ends ? { ends: started.ends } : {}), ...(last.why ? { why: last.why } : {}) }
}

/** From how many digits on a shorter number is read as a longer one rounded. Three is an agent's choice. */
const SAME_FROM = 3
/** With how many digits after the point a number is written. */
const digitsOf = (v: number) => /\.(\d+)$/.exec(String(v))?.[1]?.length ?? 0
/**
 * Whether two numbers are one claim written with more or fewer digits: the shorter is the longer one rounded or
 * cut off at its digits. Sources write one result as 3.87708, 3.877084 and 3.8770835900228, and read as three
 * numbers the shortest was shown as the best a source claims, below the exact one (a live run, 2026-12-12).
 */
export function sameClaim(a: number, b: number): boolean {
  if (a === b) return true
  const da = digitsOf(a), db = digitsOf(b)
  if (da === db) return false
  const short = da < db ? a : b, long = da < db ? b : a, p = 10 ** Math.min(da, db), at = Math.round(short * p)
  // a number of one or two digits is too coarse to be read as another one rounded: 4 is not 3.877 written short
  if (String(Math.abs(short)).replace(/^0*\.?0*|\./g, "").length < SAME_FROM) return false
  return Math.round(long * p) === at || Math.trunc(long * p + Math.sign(long) * 1e-9) === at
}
/** The order of two claimed numbers by the measure: the better first, and of one claim written twice the one with more digits. */
export const claimOrder = (lowerIsBetter: boolean | undefined) => (a: number, b: number) => (sameClaim(a, b) ? digitsOf(b) - digitsOf(a) : lowerIsBetter === false ? b - a : a - b)

/**
 * The best a noted source claims, by the direction of the measure: the lowest where lower is better, and else the
 * highest. Only what an agent wrote as a number on the measure of this work is compared, and of the sources that
 * write that one claim with more or fewer digits, the one that writes the most. It is what someone else says they
 * reached and no goal of this work: it is shown beside the work's own best, and nothing is ended by it.
 */
export function bestClaimed(sources: Source[], lowerIsBetter: boolean): Source | undefined {
  let best: Source | undefined
  for (const s of sources) {
    const v = s.note?.score
    if (typeof v !== "number" || !Number.isFinite(v)) continue
    if (!best || (lowerIsBetter ? v < best.note!.score! : v > best.note!.score!)) best = s
  }
  if (!best) return undefined
  const top = best.note!.score!
  return sources.filter(s => typeof s.note?.score === "number" && sameClaim(s.note.score, top)).reduce((a, b) => (digitsOf(b.note!.score!) > digitsOf(a.note!.score!) ? b : a), best)
}

/** The name of a line of work as it is compared: letter case, spacing and marks do not make another line. */
export const lineKey = (line: string) => line.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()
/**
 * Who wrote a work, as a survey cites it: the names as the note has them, word for word, and the first "and others"
 * where there are more than two. The note is asked for family names (the agent knows a person from a group and a
 * family name from a given one; this code does not), so a name is shortened nowhere here and one or two names are
 * joined no other way than the agent joined them: a real run had "Levy, after Ahmed", which is no pair of authors.
 * Initials that stand alone after a comma ("Trump, W.") belong to the name before them.
 */
export function workWho(s: Source): string {
  const written = (s.note?.authors ?? "").replace(/\s+/g, " ").trim(), authors = written.replace(/,?\s*\bet al\.?/i, "").trim()
  if (!authors) return ""
  const all: string[] = []
  for (const part of authors.split(/\s*(?:,|;|&|\band\b)\s*/).filter(Boolean)) {
    if (all.length && /^(?:\p{Lu}\.\s?)+$/u.test(part)) all[all.length - 1] += ` ${part}`
    else all.push(part)
  }
  const others = authors !== written || all.at(-1) === "others"
  if (all.at(-1) === "others") all.pop()
  if (!all.length) return written
  return others || all.length > 2 ? `${all[0]} and others` : written
}
/** A work by a short name, as a survey names it: who wrote it and its year ("Gensane and Ryckelynck 2005"), and its title where no author was noted. */
export function workName(s: Source): string {
  const who = workWho(s), year = s.note?.year
  if (!who) return s.title || s.note?.title || s.url
  return year ? `${who} ${year}` : who
}
/** One line of work of the literature: its name as first written, and the works noted in it, the earliest first. */
export interface Line { name: string; key: string; works: Source[] }
/**
 * The noted works by line of work. A line is what the notes name as one: an agent writes the same words for every
 * work of a line, and letter case and marks do not split it. The lines stand in the order the survey's text names
 * them (`order`), and where it names none, the line with the most works first. Works that name no line come last,
 * under no name. Within a line the earliest work is first, as a line of work is read: who began it, who built on it.
 */
export function linesOfWork(sources: Source[], order: string[] = []): Line[] {
  const all = new Map<string, Line>()
  for (const s of sources) {
    if (!s.note) continue
    const name = (s.note.line ?? "").replace(/\s+/g, " ").trim(), key = lineKey(name)
    let line = all.get(key)
    if (!line) all.set(key, line = { name, key, works: [] })
    line.works.push(s)
  }
  for (const line of all.values()) line.works.sort((a, b) => (a.note!.year ?? Infinity) - (b.note!.year ?? Infinity) || a.note!.at - b.note!.at)
  const at = new Map(order.map((name, i) => [lineKey(name), i]))
  return [...all.values()].sort((a, b) => Number(!a.key) - Number(!b.key) || (at.get(a.key) ?? Infinity) - (at.get(b.key) ?? Infinity) || b.works.length - a.works.length)
}
