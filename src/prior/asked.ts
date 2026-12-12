/**
 * What an agent gets back when it searches the web or opens a page, and what is kept of it.
 *
 * Both are kept in the project's record of prior work at the moment they come back (store.ts), also when they
 * failed. And both are answered from that record where it already holds them: words that were searched before
 * are answered with what was found then, a page that was read before is given from the kept file, and each says
 * when that was. Five paths that look for the same thing ask the web once. "again" asks anew.
 *
 * What is said back are facts: what was found, where it is kept, what the record already held. Which result to
 * read is the agent's to decide.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { openPage } from "./page"
import { searchWeb, type SearchRoute } from "./search"
import { addRow, addressKey, keepPage, linesOfWork, nearSearches, readBefore, readRows, searchedBefore, sourcesOf, PRIOR_DIR, type NoteRow, type PageRow, type PriorRow, type SearchRow } from "./store"

/** How much of a page one call gives back, in characters. The whole page is in the kept file. */
export const PAGE_AT_ONCE = 30_000
const RECORD = join(PRIOR_DIR, "record.jsonl")
const n = (v: number) => v.toLocaleString("en-US")
const when = (at: number) => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })
/** Who it was, where the record says so: with a space before it, or nothing. */
const who = (by: string | undefined, me: string | undefined) => (!by ? "" : by === me ? " by this conversation" : " by another agent of this project")
const one = (count: number, thing: string) => `${n(count)} ${thing}${count === 1 ? "" : "s"}`
type Answer = { ok: boolean; output: string }

/** Adds a row and says nothing, or says why it could not be kept: the result is still the agent's. */
function kept(project: string, row: PriorRow): string {
  try { addRow(project, row); return "" } catch (err) { return `\nThis could not be kept in the record of prior work (${RECORD}): ${(err as Error).message}` }
}

/** The results of a search as lines, each with what the record holds of that address. */
function resultLines(project: string, rows: PriorRow[], row: SearchRow, me?: string): string[] {
  const out: string[] = []
  row.found.forEach((link, i) => {
    out.push(`${i + 1}. ${link.title || "(no title)"}`, `   ${link.url}`)
    const read = readBefore(project, rows, link.url)
    if (read) out.push(`   Read ${when(read.at)}${who(read.by, me)}, kept at ${read.file}`)
  })
  if (row.said) out.push("", "What the search service wrote of these results (its own summary, not a reading of the pages):", row.said)
  return out
}

/** How many of the close earlier searches are said by their words; the rest are counted. */
const NEAR_SAID = 5
/** What the project searched before with words close to these, as lines. Nothing where there was none. */
function nearLines(rows: PriorRow[], query: string): string[] {
  const near = nearSearches(rows, query)
  if (!near.length) return []
  return [
    "Searched before in this project with words close to these (the same words are answered from the record):",
    ...near.slice(0, NEAR_SAID).map(r => `- "${r.query}", ${when(r.at)}, ${one(r.found.length, "result")}`),
    ...(near.length > NEAR_SAID ? [`- and ${n(near.length - NEAR_SAID)} more of them in the record`] : []),
  ]
}
/** What the record holds, in one sentence. */
function holds(rows: PriorRow[]): string {
  const read = sourcesOf(rows).filter(s => s.read?.file).length
  return read ? `, which holds ${one(read, "page")} read` : ""
}

/** A search of the web for an agent. */
export async function askSearch(project: string, args: { query?: unknown; again?: unknown }, signal: AbortSignal, me?: string, routes?: SearchRoute[]): Promise<Answer> {
  const query = typeof args?.query === "string" ? args.query.replace(/\s+/g, " ").trim() : ""
  if (!query) return { ok: false, output: "The words to search for are required." }
  const rows = readRows(project)
  const before = args.again === true ? undefined : searchedBefore(rows, query)
  if (before) {
    return { ok: true, output: [
      `These words were searched before in this project, ${when(before.at)}${who(before.by, me)}${before.through ? `, through ${before.through}` : ""}. Nothing was asked of the web now: this is what was found then. With "again": true the search is made anew.`,
      `${one(before.found.length, "result")} for "${before.query}".`,
      ...resultLines(project, rows, before, me),
    ].join("\n") }
  }
  const at = Date.now()
  try {
    const { route, searched, seconds, passed } = await searchWeb(query, signal, routes)
    const row: SearchRow = { kind: "search", at, ...(me ? { by: me } : {}), query, ...(searched.sent && searched.sent !== query ? { sent: searched.sent } : {}), through: route.name, ...(searched.model ? { model: searched.model } : {}), seconds, found: searched.links, ...(searched.said ? { said: searched.said } : {}) }
    const unkept = kept(project, row)
    const count = rows.filter(r => r.kind === "search").length + 1
    return { ok: true, output: [
      `Searched the web through ${route.name}${searched.model ? ` (${searched.model})` : ""}, ${seconds} s: "${query}"${row.sent ? `. It searched with the words "${row.sent}"` : ""}`,
      ...(passed.length ? [`Asked first and passed over: ${passed.join(" ")}`] : []),
      `${one(searched.links.length, "result")}.`,
      ...resultLines(project, rows, row, me),
      ...(nearLines(rows, query).length ? ["", ...nearLines(rows, query)] : []),
      "",
      unkept ? unkept.trim() : `Kept as search ${n(count)} in the project's record of prior work (${RECORD})${holds(rows)}.`,
    ].join("\n") }
  } catch (err) {
    if (signal.aborted) throw err
    const failed = (err as Error).message
    const unkept = kept(project, { kind: "search", at, ...(me ? { by: me } : {}), query, found: [], failed })
    return { ok: false, output: `${failed}${unkept}` }
  }
}

/** The part of a kept page that one call gives, from `offset` (the first character is 1). */
function part(text: string, offset: number): string {
  const from = Math.min(Math.max(1, Math.floor(offset) || 1), Math.max(1, text.length)), to = Math.min(text.length, from - 1 + PAGE_AT_ONCE)
  const more = text.length - to
  return [
    from > 1 || more > 0 ? `Characters ${n(from)} to ${n(to)} of ${n(text.length)}:` : "",
    text.slice(from - 1, to),
    more > 0 ? `\n… ${n(more)} more characters. They are in the kept file, and this tool gives them from "offset": ${to + 1}.` : "",
  ].filter(Boolean).join("\n")
}

/** A page of the web for an agent. */
export async function askPage(project: string, args: { url?: unknown; offset?: unknown; again?: unknown }, signal: AbortSignal, me?: string): Promise<Answer> {
  const asked = typeof args?.url === "string" ? args.url.trim() : ""
  const offset = Number(args?.offset) || 1
  const rows = readRows(project)
  const before = asked && args.again !== true ? readBefore(project, rows, asked) : undefined
  if (before?.file && before.chars !== undefined) {
    let text: string | undefined
    try { text = readFileSync(join(project, before.file), "utf8") } catch { /* the file is gone: the page is opened anew */ }
    if (text !== undefined) return { ok: true, output: [
      before.title || "(no title)",
      before.landed ?? before.url,
      `Read ${when(before.at)}${who(before.by, me)} and not fetched again now: ${one(before.chars, "character")} of text, kept at ${before.file}. With "again": true the page is fetched anew.`,
      "",
      part(text, offset),
    ].join("\n") }
  }
  const at = Date.now()
  try {
    const page = await openPage(asked, signal)
    const base: Omit<PageRow, "file"> = { kind: "page", at, ...(me ? { by: me } : {}), url: page.url, ...(page.landed !== page.url ? { landed: page.landed } : {}), ...(page.title ? { title: page.title } : {}), type: page.type }
    const sentOn = page.landed !== page.url ? ` (asked as ${page.url})` : ""
    if (page.bytes) {
      // what is no text is kept as it came: reading it is the agent's, with whatever the computer has for it
      const ending = page.type === "application/pdf" ? "pdf" : (/\.([a-z0-9]{1,5})$/i.exec(new URL(page.landed).pathname)?.[1]?.toLowerCase() ?? "bin")
      const file = keepPage(project, page.landed, page.bytes, ending)
      const unkept = kept(project, { ...base, bytes: page.bytes.length, file })
      return { ok: true, output: `${page.landed}${sentOn}\nIt is ${page.type} and no text: ${one(page.bytes.length, "byte")}${page.cut ? `, the first of more (no more than ${n(page.bytes.length)} are read of one address)` : ""}. Kept as it came at ${file}.${unkept}` }
    }
    if (!page.text && !page.links.length) {
      // nothing to keep as a file, and nothing to answer a later reading from: the address is asked again then
      const unkept = kept(project, { ...base, chars: 0, links: 0 })
      return { ok: true, output: `${page.title || "(no title)"}\n${page.landed}${sentOn}\nRead now: the page as sent holds no text and no links. Scripts are not run here, so a page that a browser draws with them reads as empty.${unkept}` }
    }
    const whole = page.text + (page.links.length ? `\n\nLinks of this page:\n${page.links.map(l => `- ${l.title ? `${l.title}: ` : ""}${l.url}`).join("\n")}` : "")
    const file = keepPage(project, page.landed, whole)
    const unkept = kept(project, { ...base, chars: page.text.length, links: page.links.length, file })
    return { ok: true, output: [
      page.title || "(no title)",
      `${page.landed}${sentOn}`,
      `Read now: ${one(page.text.length, "character")} of text and ${one(page.links.length, "link")}${page.cut ? ", from the first part of a page that is larger than is read at once" : ""}. Kept at ${file}, the links at its end.${unkept}`,
      "",
      part(whole, offset),
    ].join("\n") }
  } catch (err) {
    if (signal.aborted) throw err
    const failed = (err as Error).message
    const unkept = asked ? kept(project, { kind: "page", at, ...(me ? { by: me } : {}), url: asked, failed }) : ""
    return { ok: false, output: `${failed}${unkept}` }
  }
}

const words = (v: unknown, most: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, most) : "")
/**
 * A note of a source for an agent: what it read there, kept as a row so that the next agent, the one that leads and
 * the person have it without reading the page again. What is written is the agent's reading and is kept as that:
 * nothing here checks a claim, and what is said back is where the note stands in the record.
 */
export async function askNote(project: string, args: { url?: unknown; title?: unknown; authors?: unknown; year?: unknown; what?: unknown; line?: unknown; does?: unknown; relates?: unknown; claim?: unknown; score?: unknown; replayed?: unknown }, _signal: AbortSignal, me?: string): Promise<Answer> {
  const url = words(args?.url, 2000)
  if (!url) return { ok: false, output: "The address of the source is required." }
  const title = words(args?.title, 300), authors = words(args?.authors, 300), what = words(args?.what, 60), line = words(args?.line, 80), does = words(args?.does, 1200), relates = words(args?.relates, 600), claim = words(args?.claim, 600), replayed = words(args?.replayed, 600)
  const number = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined)
  const score = number(args?.score), yearGiven = number(args?.year), year = yearGiven !== undefined && Number.isInteger(yearGiven) && yearGiven > 0 ? yearGiven : undefined
  if (!does && !claim && score === undefined && !replayed && !relates && !line) return { ok: false, output: 'A note says something of the source: what it adds ("does"), the line of work it belongs to ("line"), how it stands to other works ("relates"), what it claims ("claim", and "score" where that is a number on the measure of this work), or what came of running it here ("replayed").' }
  const rows = readRows(project), key = addressKey(url)
  const earlier = rows.findLast((r): r is NoteRow => r.kind === "note" && addressKey(r.url) === key)
  const read = readBefore(project, rows, url)
  const row: NoteRow = { kind: "note", at: Date.now(), ...(me ? { by: me } : {}), url, ...(title ? { title } : {}), ...(authors ? { authors } : {}), ...(year ? { year } : {}), ...(what ? { what } : {}), ...(line ? { line } : {}), ...(score !== undefined ? { score } : {}), ...(claim ? { claim } : {}), ...(does ? { does } : {}), ...(relates ? { relates } : {}), ...(replayed ? { replayed } : {}) }
  try { addRow(project, row) } catch (err) { return { ok: false, output: `The note could not be kept in the record of prior work (${RECORD}): ${(err as Error).message}` } }
  const noted = sourcesOf([...rows, row]).filter(s => s.note), numbered = noted.filter(s => typeof s.note!.score === "number").length
  // the lines of work as the record has them now, so that the next note of a line is written in the same words
  const lines = linesOfWork(noted), named = lines.filter(l => l.key), unnamed = lines.find(l => !l.key)?.works.length ?? 0
  return { ok: true, output: [
    `Noted in the project's record of prior work (${RECORD}): ${title || read?.title || url}`,
    read ? `The record holds a reading of this address, ${when(read.at)}${who(read.by, me)}, kept at ${read.file}.` : "The record holds no reading of this address: the note stands beside no kept page.",
    ...(earlier ? [`It was noted before, ${when(earlier.at)}${who(earlier.by, me)}. Both rows stay in the record, and the source stands as this note has it, with what this note leaves out as the earlier one had it.`] : []),
    `The record now holds ${one(noted.length, "source")} with a note${numbered ? `, ${n(numbered)} of them with a number` : ""}.`,
    ...(named.length ? [`Lines of work in the record: ${named.map(l => `${l.name} (${n(l.works.length)})`).join(" · ")}${unnamed ? `. ${one(unnamed, "noted source")} ${unnamed === 1 ? "names" : "name"} no line` : ""}.`] : []),
  ].join("\n") }
}
