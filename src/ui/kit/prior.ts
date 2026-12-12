/**
 * The Prior work page as rows: the literature survey of the project, for the person. What is established, the lines
 * of work with the works of each in the order they came, what is open, what was looked for and not found, and under
 * them the lists the record holds: every work by year, every search, what a search found and no agent opened.
 * Nothing here draws; the page does (prior-pane.tsx).
 *
 * Two things are read. The record (prior/store.ts): the notes agents wrote of the works they read, each with its
 * authors, its year and its line of work. And the survey as its agent wrote it at its end, by its headings
 * (surveyParts in prior/survey.ts). The works under a line are the notes of that line, by code; the sentences are
 * the survey's own, shown as written and checked by no one. No model writes a row here.
 *
 * The first page was a table of sources with the number each claims. The person read it and asked why it says only
 * a score, and said it needs to be a literature survey (2026-12-12). A number a work claims is one fact of that
 * work and is read where the work is opened; the best one claimed stands once, under what is established.
 */
import { bestClaimed, linesOfWork, sourcesOf, standingOf, surveyOf, workName, workWho, type PriorRow, type SearchRow, type Source } from "../../prior/store"
import { plainRows, sameLine, surveyParts } from "../../prior/survey"
import { fit, padTo, wrapText, type FoldAt } from "./layout"

const widthOf = (s: string) => Bun.stringWidth(s)

export type PriorTone = "text" | "bold" | "muted" | "faint" | "run" | "good" | "star"
export interface PriorLine { key: string; parts: Array<{ t: string; tone: PriorTone }>; /** A click here opens or shuts this: a work ("work:" and its address), a line of work or a list. */ click?: string }
export interface PriorView {
  /** What stands above the rows: how the survey stands, and what the record holds. */
  head: Array<{ t: string; tone: PriorTone }>
  lines: PriorLine[]
  /** The works under the lines of work that are open, in the order of their rows, by the address each is opened with. */
  order: string[]
}
export interface PriorFacts {
  now: number
  /** The work that is opened, by its address. */
  open?: string
  /** What the person opened or shut against how it first stands: a line of work ("line:" and its key), a list ("list:works"). */
  flipped?: ReadonlySet<string>
  /** The survey as it was written at its end, where one was kept. */
  survey?: string
  /** Whether lower is better on the measure of this work, where that is known. */
  lowerIsBetter?: boolean
  /** The best of this work, and what its score is called. */
  ownBest?: number; scoreName?: string
  /** Whether a signed-in service can carry a search of the web here. */
  canSearch?: boolean
  /** Who a conversation is, by its id: "the survey", "the agent", the name of a research path. */
  whoOf?: (id: string) => string | undefined
}

const count = (n: number) => n.toLocaleString("en-US")
const one = (n: number, thing: string, things = `${thing}s`) => `${count(n)} ${n === 1 ? thing : things}`
const clock = (at: number) => { const d = new Date(at); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` }
const day = (at: number, now: number) => (new Date(at).toDateString() === new Date(now).toDateString() ? clock(at) : `${new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short" })}, ${clock(at)}`)
const minutes = (ms: number) => { const m = Math.max(1, Math.round(ms / 60_000)); return `${count(m)} ${m === 1 ? "minute" : "minutes"}` }
const num = (v: number) => (Number.isInteger(v) ? count(v) : String(Number(v.toPrecision(8))))
const flat = (text: string) => text.replace(/\s+/g, " ").trim()

/** How the survey stands, in a sentence. */
export function surveyLine(rows: PriorRow[], f: PriorFacts): { t: string; tone: PriorTone } {
  const s = surveyOf(rows)
  if (!s) return f.canSearch === false
    ? { t: "No literature survey is started here: no signed-in service can carry a search of the web.", tone: "muted" }
    : { t: "No literature survey has been started. Rogue Scientist starts one when a brief is on the Board, before the first research paths.", tone: "muted" }
  // its hour is over and the record has no end of it: Rogue Scientist was closed while it worked
  if (s.state === "started" && s.ends && f.now > s.ends + 60_000) return { t: `The literature survey began at ${day(s.began, f.now)} and the record has no end of it: Rogue Scientist was closed while it was at work.`, tone: "text" }
  if (s.state === "started") return { t: `The literature survey is at work since ${day(s.began, f.now)}${s.ends ? ` and is ended by ${clock(s.ends)} at the latest` : ""}. Research paths wait for it.`, tone: "run" }
  if (s.state === "ended") return { t: `The literature survey ended at ${day(s.at, f.now)} after ${minutes(s.at - s.began)} and went to the agent.`, tone: "text" }
  return { t: `The literature survey ended at ${day(s.at, f.now)} after ${minutes(s.at - s.began)} and brought no survey${s.why ? `: ${s.why.replace(/[.\s]+$/, "")}` : ""}.`, tone: "text" }
}
/** What the record holds, in one line of counts: the works and their lines first, then what they were read from. */
export function countsLine(rows: PriorRow[]): string {
  const searches = rows.filter(r => r.kind === "search"), sources = sourcesOf(rows)
  if (!searches.length && !sources.length) return "The record of prior work holds nothing yet."
  const failed = searches.filter(r => r.kind === "search" && r.failed).length, noted = sources.filter(s => s.note)
  const named = linesOfWork(noted).filter(l => l.key).length
  return [
    `${one(noted.length, "work")} noted${named ? ` in ${one(named, "line", "lines")} of work` : ""}`,
    `${one(sources.filter(s => s.read).length, "page")} read`,
    `${one(searches.length, "search", "searches")}${failed ? ` (${count(failed)} failed)` : ""}`,
    `${one(sources.length, "source")} found`,
  ].join(" · ")
}
/** The best a noted work claims beside the best of this work, where a work claims a number on the measure. */
export function bestLine(rows: PriorRow[], f: PriorFacts): string {
  if (f.lowerIsBetter === undefined) return ""
  const best = bestClaimed(sourcesOf(rows), f.lowerIsBetter)
  if (!best) return ""
  const own = f.ownBest === undefined ? "This work has no score yet." : `The best of this work is ${num(f.ownBest)}.`
  return `From the notes: the best a noted work claims on the measure is ${num(best.note!.score!)} (${workName(best)}), as its source says and not run here. ${own}`
}

const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, "") } catch { return url } }
const titleOf = (s: Source) => s.title || s.note?.title || host(s.url)

/**
 * A part of the survey longer than `from` rows is shown by its first paragraph, `shown` rows of it at most, until a
 * click opens it. A real survey wrote 37 rows under "What is established" and 15 under each line of work (a live
 * run, 2026-12-12): whole, they put the lines of work and their works below the first screen.
 */
export const FOLD_SAID: FoldAt = { shown: 6, from: 9 }

/** One line of work on the page: its name, what the survey says of it, and the works noted in it. */
export interface PageLine { key: string; name: string; said?: string; works: Source[] }
/**
 * The lines of work of the page. A line is one where the notes name it and where the survey names it, and the two
 * are joined by the name (sameLine). They stand in the order the survey writes them; a line only the notes have
 * comes after, the one with the most works first; the works that name no line come last.
 */
export function pageLines(sources: Source[], survey?: string): PageLine[] {
  const parts = survey ? surveyParts(survey) : undefined, noted = linesOfWork(sources)
  const left = new Set(noted), out: PageLine[] = []
  for (const part of parts?.lines ?? []) {
    const line = [...left].find(l => l.key && sameLine(l.name, part.title))
    if (line) left.delete(line)
    out.push({ key: line?.key ?? `said ${part.title.toLowerCase()}`, name: line?.name ?? part.title, ...(part.text ? { said: part.text } : {}), works: line?.works ?? [] })
  }
  for (const line of noted) if (left.has(line)) out.push({ key: line.key, name: line.name, works: line.works })
  return out
}

/**
 * The page at this width. Under the head: what is established (the survey's words, and one sentence from the notes
 * with the best a work claims beside the best of this work), the lines of work, the other parts of the survey, and
 * three lists that open on a click. A line of work is open as it first stands and shuts on a click; a work opens
 * on a click to everything the record has of it. All rows are given, however many: the page scrolls.
 */
export function priorView(rows: PriorRow[], width: number, f: PriorFacts): PriorView {
  const head = [surveyLine(rows, f), { t: countsLine(rows), tone: "muted" as PriorTone }]
  const sources = sourcesOf(rows), noted = sources.filter(s => s.note), lines: PriorLine[] = [], order: string[] = []
  const parts = f.survey ? surveyParts(f.survey) : undefined, state = surveyOf(rows)?.state
  const who = (id: string | undefined) => (id ? f.whoOf?.(id) ?? "an agent" : "")
  const flipped = (id: string) => f.flipped?.has(id) ?? false
  let n = 0
  const row = (parts: PriorLine["parts"], click?: string) => { lines.push({ key: `r${n++}`, parts, ...(click ? { click } : {}) }) }
  const gap = () => { if (lines.length && lines.at(-1)!.parts.some(p => p.t)) row([{ t: "", tone: "faint" }]) }
  const title = (t: string, right = "") => { gap(); row([{ t: right ? padTo(t, Math.max(1, width - widthOf(right) - 1)) + " " : fit(t, width), tone: "bold" }, ...(right ? [{ t: right, tone: "faint" as PriorTone }] : [])]) }
  /**
   * Words of the survey, as written: the marks of markdown taken out, wrapped, a paragraph apart from the next, and
   * the words a line began with in bold set apart. With `more`, a long text is its first paragraph until a click.
   */
  const said = (text: string, indent: number, tone: PriorTone, more?: string) => {
    const pad = " ".repeat(indent), all: Array<PriorLine["parts"]> = []
    for (const line of plainRows(text)) {
      if (!line.t.trim()) { all.push([{ t: "", tone: "faint" }]); continue }
      // a point under a point keeps its place: as deep as it was written, six columns at most
      const hang = /^\s*· /.test(line.t) ? "  " : "", deep = " ".repeat(Math.min(6, /^\s*/.exec(line.t)![0].length)), lead = pad + deep
      for (const [m, r] of wrapText(line.t.trim(), Math.max(12, width - lead.length - hang.length)).entries()) {
        const at = !m && line.label ? r.indexOf(line.label) : -1
        all.push(at >= 0 && at <= 2
          ? [{ t: lead + r.slice(0, at), tone }, { t: line.label!, tone: "bold" }, { t: r.slice(at + line.label!.length), tone }]
          : [{ t: lead + (m ? hang : "") + r, tone }])
      }
    }
    const long = !!more && all.length > FOLD_SAID.from, open = long && flipped(more!)
    const first = all.findIndex(parts => !parts.some(p => p.t)), shown = long && !open ? Math.min(first > 0 ? first : FOLD_SAID.shown, FOLD_SAID.shown) : all.length
    for (const parts of all.slice(0, shown)) row(parts, long ? more : undefined)
    if (long) row([{ t: pad + (open ? "▾ fewer lines" : `▸ ${one(all.length - shown, "more line")}`), tone: "muted" }], more)
  }
  /** Everything the record has of a work, under its row. */
  const details = (s: Source, indent: number) => {
    const click = `work:${s.url}`, note = s.note
    const say = (text: string, tone: PriorTone) => { for (const r of wrapText(text, Math.max(12, width - indent))) row([{ t: " ".repeat(indent) + r, tone }], click) }
    say(titleOf(s), "text")
    const by = [note?.authors ? flat(note.authors) : "", note?.year ? String(note.year) : "", note?.what ? flat(note.what) : ""].filter(Boolean).join(" · ")
    if (by) say(by, "muted")
    if (note?.does) say(note.does, "text")
    if (note?.relates) say(`Beside other works: ${note.relates}`, "text")
    if (note?.claim) say(`Claims: ${note.claim}`, "text")
    if (note?.replayed) say(`Run here: ${note.replayed}`, "good")
    say(s.url, "muted")
    if (note) say(`Noted ${day(note.at, f.now)}${note.by ? ` by ${who(note.by)}` : ""}: what the note says is that agent's reading and was not checked.`, "faint")
    if (s.read) say(s.read.file
      ? `Read ${day(s.read.at, f.now)}${s.read.by ? ` by ${who(s.read.by)}` : ""}: ${s.read.chars !== undefined ? `${one(s.read.chars, "character")} of text` : `${one(s.read.bytes ?? 0, "byte")}, no text`}, kept at ${s.read.file}`
      : `Opened ${day(s.read.at, f.now)}${s.read.by ? ` by ${who(s.read.by)}` : ""}: the page as sent held no text`, "faint")
    else say("Not opened by any agent: the record holds no page of this address.", "faint")
    say(s.found ? `Found by ${one(s.found, "search", "searches")}, first ${day(s.seen, f.now)}.` : `No search found it: an agent opened or noted it by its address, first ${day(s.seen, f.now)}.`, "faint")
  }
  /** The works of one list as rows: who and when, then what each adds, and "run here" where it was run. */
  const works = (all: Source[], indent: number, listed: boolean, what: (s: Source) => string) => {
    const nameW = Math.min(Math.max(...all.map(s => widthOf(workName(s))), 8), Math.max(12, Math.floor((width - indent) * 0.34)))
    for (const s of all) {
      const open = f.open === s.url, ran = s.note?.replayed ? "  run here" : ""
      const room = Math.max(4, width - indent - nameW - 2 - ran.length)
      row([
        { t: " ".repeat(indent) + padTo(workName(s), nameW) + "  ", tone: open ? "bold" : "text" },
        { t: ran ? padTo(what(s), room) : fit(what(s), room), tone: "muted" },
        ...(ran ? [{ t: ran, tone: "good" as PriorTone }] : []),
      ], `work:${s.url}`)
      if (listed) order.push(s.url)
      if (open) details(s, indent + 2)
    }
  }
  const adds = (s: Source) => flat(s.note?.does || s.note?.claim || s.note?.relates || titleOf(s))

  // what is established: the survey's words, then one sentence made from the notes
  const best = bestLine(rows, f)
  if (parts?.established || best) {
    title("What is established")
    if (parts?.established) said(parts.established, 2, "text", "more:established")
    if (best) for (const r of wrapText(best, Math.max(12, width - 2))) row([{ t: "  " + r, tone: "muted" }])
  }

  // the lines of work, each with what the survey says of it and its works, the earliest first
  const all = pageLines(noted, f.survey)
  if (all.length) {
    title("Lines of work", "works")
    if (parts?.linesSaid) said(parts.linesSaid, 2, "muted")
    for (const line of all) {
      const id = `line:${line.key}`, shut = flipped(id), tail = count(line.works.length).padStart(5)
      // a name an agent wrote in small letters begins with a capital here, as the headings around it do
      const name = line.key ? line.name.charAt(0).toUpperCase() + line.name.slice(1) : "No line of work named"
      if (shut) {
        const nameW = Math.min(widthOf(name), Math.max(10, Math.floor(width * 0.4))), room = width - 2 - nameW - 2 - tail.length - 1
        row([{ t: "▸ ", tone: "muted" }, { t: padTo(name, nameW) + "  ", tone: "text" }, { t: padTo(room > 8 ? line.works.map(workName).join(", ") : "", Math.max(0, room)) + " ", tone: "muted" }, { t: tail, tone: "muted" }], id)
        continue
      }
      row([{ t: "▾ ", tone: "muted" }, { t: padTo(name, Math.max(1, width - 2 - tail.length - 1)) + " ", tone: "bold" }, { t: tail, tone: "muted" }], id)
      if (line.said) said(line.said, 4, "text", `more:${id}`)
      if (line.works.length) works(line.works, 4, true, adds)
      else row([{ t: fit("    No work is noted under this name.", width), tone: "faint" }])
    }
  } else if (!parts?.whole) {
    title("Lines of work")
    row([{ t: fit(state === "started" ? "  The works the survey reads are listed here by line of work as it notes them." : "  No work is noted in the record.", width), tone: "faint" }])
  }

  for (const [name, text] of [["Open in the literature", parts?.open], ["Looked for and not found", parts?.notFound], ["Could not be read", parts?.unread]] as const) {
    if (!text) continue
    title(name)
    said(text, 2, "text")
  }
  for (const more of parts?.more ?? []) { title(more.title); said(more.text, 2, "text") }
  // a text that has none of the headings is shown whole: it is what the survey wrote
  if (parts?.whole) { title("The survey as it was written"); said(parts.whole, 2, "text") }

  // the lists of the record, shut until a click
  const list = (id: string, name: string, size: number, inside: () => void) => {
    if (!size) return
    const open = flipped(id)
    row([{ t: open ? "▾ " : "▸ ", tone: "muted" }, { t: fit(`${name} (${count(size)})`, width - 2), tone: open ? "bold" : "text" }], id)
    if (open) inside()
  }
  const unnoted = sources.filter(s => standingOf(s) === "read").sort((a, b) => (b.read?.at ?? 0) - (a.read?.at ?? 0))
  const unopened = sources.filter(s => standingOf(s) === "found").sort((a, b) => b.found - a.found || a.seen - b.seen)
  const searches = rows.filter((r): r is SearchRow => r.kind === "search").reverse()
  if (noted.length || unnoted.length || unopened.length || searches.length) gap()
  list("list:works", "All works by year", noted.length, () => {
    const byYear = [...noted].sort((a, b) => (a.note!.year ?? Infinity) - (b.note!.year ?? Infinity) || a.note!.at - b.note!.at)
    const lineW = width >= 100 ? Math.min(28, Math.max(...byYear.map(s => widthOf(flat(s.note!.line ?? ""))))) : 0
    for (const s of byYear) {
      const open = f.open === s.url, year = s.note!.year ? String(s.note!.year) : ""
      // the title has the room it needs and no more: the line of work after it stays near what it is about
      const nameW = Math.min(26, Math.max(12, Math.floor(width * 0.24))), room = Math.max(4, Math.min(width - 2 - 4 - 2 - nameW - 2 - (lineW ? lineW + 2 : 0), lineW ? Math.max(...byYear.map(x => widthOf(titleOf(x)))) : Infinity))
      row([
        { t: `  ${year.padStart(4)}  `, tone: "muted" }, { t: padTo(workWho(s) || host(s.url), nameW) + "  ", tone: open ? "bold" : "text" },
        { t: lineW ? padTo(titleOf(s), room) + "  " : fit(titleOf(s), room), tone: "muted" }, ...(lineW ? [{ t: fit(flat(s.note!.line ?? ""), lineW), tone: "faint" as PriorTone }] : []),
      ], `work:${s.url}`)
      if (open) details(s, 8)
    }
  })
  list("list:searches", "Searches", searches.length, () => {
    const whenW = Math.max(...searches.map(r => day(r.at, f.now).length)), tailW = Math.min(34, Math.max(12, Math.floor(width / 3))), wordsW = Math.max(12, width - 2 - whenW - tailW - 4)
    for (const r of searches) {
      const tail = r.failed ? "failed" : `${one(r.found.length, "result")}${r.by ? ` · ${who(r.by)}` : ""}`
      row([{ t: `  ${day(r.at, f.now).padEnd(whenW)}  `, tone: "faint" }, { t: padTo(r.query, wordsW) + "  ", tone: r.failed ? "faint" : "text" }, { t: fit(tail, tailW), tone: "muted" }])
    }
  })
  list("list:unnoted", "Pages read with no note", unnoted.length, () => {
    const hostW = Math.min(28, Math.max(...unnoted.map(s => widthOf(host(s.url)))))
    for (const s of unnoted) {
      const open = f.open === s.url
      row([{ t: "  " + padTo(titleOf(s), Math.max(8, width - 2 - hostW - 2)) + "  ", tone: open ? "bold" : "text" }, { t: fit(host(s.url), hostW), tone: "faint" }], `work:${s.url}`)
      if (open) details(s, 4)
    }
  })
  list("list:unopened", "Found by a search and not opened", unopened.length, () => {
    const hostW = Math.min(28, Math.max(...unopened.map(s => widthOf(host(s.url)))))
    for (const s of unopened) row([{ t: "  " + padTo(titleOf(s), Math.max(8, width - 2 - hostW - 2)) + "  ", tone: "muted" }, { t: fit(host(s.url), hostW), tone: "faint" }])
  })
  if (!lines.length) row([{ t: fit("The works a survey notes and the searches agents make are listed here.", width), tone: "faint" }])
  return { head, lines, order }
}
