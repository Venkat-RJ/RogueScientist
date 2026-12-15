/**
 * Where a row came from, in words: who wrote it and when, a new best and the code saved with it, rows that were
 * cut or came back. Read from the ledger (provenance.ts).
 */
import { dirname, join } from "node:path"
import { precise, preciseAll } from "../core/format"
import { SCORE_FILE } from "../core/name"
import { tildify } from "../store/paths"
import { parseRow } from "./feed"
import { isRow, type Best, type CodeSaved, type Cut, type Provenance, type Writer } from "./provenance"
import { RESULTS_FILE, sizeWords } from "./save-results"

// ── what is said ────────────────────────────────────────────────────────
const two = (n: number) => String(n).padStart(2, "0")
export const stamp = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}` }
/** A time as the person's clock shows it: the time of day today, with the date on another day. */
function clockAt(ms: number, now = Date.now()): string {
  const d = new Date(ms), n = new Date(now), time = `${two(d.getHours())}:${two(d.getMinutes())}`
  return d.toDateString() === n.toDateString() ? time : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${time}`
}
const listed = (words: string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}` : words.join(""))
const many = (n: number, one: string, more = `${one}s`) => `${precise(n)} ${n === 1 ? one : more}`
/** Row numbers as a person reads them: three or more in a row as a span. */
export function rowsText(ns: number[]): string {
  const sorted = [...new Set(ns)].sort((a, b) => a - b), parts: string[] = []
  for (let i = 0; i < sorted.length;) {
    let j = i
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++
    if (j - i >= 2) parts.push(`${sorted[i]} to ${sorted[j]}`); else for (let k = i; k <= j; k++) parts.push(String(sorted[k]))
    i = j + 1
  }
  return listed(parts)
}
const clip = (t: string, max: number) => { const one = t.replace(/\s+/g, " ").trim(); return one.length > max ? `${one.slice(0, max - 1)}…` : one }
/** What a row held, in a few words: its score and its note, or its text. */
export function heldText(text: string): string {
  const o = parseRow(text)
  if (isRow(o) && typeof o.score === "number") {
    const note = typeof o.note === "string" || typeof o.note === "number" ? clip(String(o.note), 60) : ""
    return `score ${precise(o.score)}${note ? ` ("${note}")` : ""}`
  }
  return clip(text, 80)
}
const quoted = (title: string) => `'${clip(title, 60)}'`
/** Who wrote a row, for the one-line text: "written by Codex in turn 14 of 'Tune the learning rate'". */
function writtenBy(by: Writer[], here?: string): string {
  // read in the conversation that wrote it, or that asked for the helper that did, its own title says nothing new
  const of = (c: { id: string; title: string }) => (here && c.id === here ? "this conversation" : quoted(c.title))
  const one = (w: Writer) => `${w.agent || "an agent"}${w.turn ? ` in turn ${w.turn}` : ""} of ${of(w)}${w.lead ? `, a helper of ${of(w.lead)}` : ""}`
  if (!by.length) return ""
  if (by.length === 1) return `written by ${one(by[0]!)}`
  return `written while ${by.length} conversations worked here: ${listed(by.map(one))}`
}
/**
 * Where a row came from, in one line: "row 37, written by Codex in turn 14 of 'Tune the learning rate', code saved".
 * `at` adds when it was first seen; `where` names the folder its code is in; `here` is the conversation it is read
 * in, which is then not named by its title; `codeFirst` says whether the code is saved before who wrote the row.
 */
export function provenanceLine(p: Provenance, o: { at?: boolean; where?: boolean; now?: number; here?: string; codeFirst?: boolean } = {}): string {
  const who = writtenBy(p.by, o.here), when = o.at ? ` at ${clockAt(p.seen, o.now)}` : ""
  const head = who ? `row ${p.n}, ${who}${when}` : `row ${p.n}, already there when Rogue Scientist looked${when || ` at ${clockAt(p.seen, o.now)}`}`
  const moved = p.first !== p.n ? ` (first seen as row ${p.first})` : ""
  // the same code as an earlier best is in that best's folder, which is the one named
  const folder = p.code ? (p.code.same ? join(dirname(p.code.dir), p.code.same) : p.code.dir) : ""
  const both = p.code?.results?.files ? "code and results" : "code"
  const code = p.best === undefined ? "" : p.code && !p.code.failed ? `, ${both} saved${o.where ? ` in ${tildify(folder)}` : ""}` : p.saving ? ", code being saved" : ", code not saved"
  // on one line of a pane the end is what is cut: whether the code is saved goes before who wrote it
  if (o.codeFirst && code) return `row ${p.n}${code}${head.slice(`row ${p.n}`.length)}${moved}`
  return `${head}${moved}${code}`
}
/** The code saved, in words: "git 3f2a1c9 with 2 changed files and 1 new file". */
function codeWords(c: CodeSaved): string {
  if (c.git) {
    const parts = [c.git.changed ? many(c.git.changed, "changed file") : "", c.git.added ? many(c.git.added, "new file") : ""].filter(Boolean)
    return `git ${c.git.head ? c.git.head.slice(0, 7) : "with no commit yet"}${parts.length ? `${c.git.head ? " with" : ","} ${listed(parts)}` : c.git.head ? " with nothing changed" : ""}`
  }
  return `${many(c.files, "code file")} changed in the last hour`
}
/** What is said in a conversation when a row becomes the best that never was. `id` is the conversation it is said in, and `turn` its turn now. */
export function bestNotice(b: Best, code: CodeSaved | undefined, id: string, turn?: number): string {
  const [score, was] = preciseAll([b.score, b.prev?.score])
  const before = b.prev ? `it was ${was}, row ${b.prev.n}` : (b.earlier ?? 0) > 0 ? "no attempt before it counted" : "the first attempt"
  const w = b.by
  const who = !w.length ? "Found when no conversation was working here"
    : w.length === 1 && w[0]!.id === id ? `Written in ${!w[0]!.turn || w[0]!.turn === turn ? "this turn" : `turn ${w[0]!.turn} of this conversation`}`
    : w.length === 1 && w[0]!.lead?.id === id ? `Written by its helper ${quoted(w[0]!.title)} (${w[0]!.agent})`
    : w.length === 1 ? `Written by ${w[0]!.agent} in ${quoted(w[0]!.title)}`
    : `Written while ${listed(w.map(x => (x.id === id ? "this conversation" : `${quoted(x.title)} (${x.agent})`)))} were working here`
  const where = code ? tildify(code.same ? join(dirname(code.dir), code.same) : code.dir) : ""
  const saved = !code ? "its code could not be saved"
    : code.failed ? `its code could not be saved: ${code.failed.replace(/\.$/, "")}`
    : !code.git && !code.files ? "no code file here changed in the last hour, so no code was saved"
    : code.same ? `the code it ran is saved: ${codeWords(code)}, the same as for ${code.same.replace(/^row-(\d+).*$/, "row $1")}, in ${where}`
    : `the code it ran is saved: ${codeWords(code)}, in ${where}`
  const left = code?.left && !code.same ? ` ${many(code.left, "file was", "files were")} left out: larger than 200 KB, or past 2 MB in all.` : ""
  const r = code?.results
  const wrote = !r ? ""
    : r.failed ? ` What it wrote could not be saved: ${r.failed.replace(/\.$/, "")}.`
    : `${r.files ? ` What it wrote is saved with it: ${many(r.files, "result file")}, ${sizeWords(r.bytes)}.` : ""}${r.left ? ` ${many(r.left, "result file was", "result files were")} left out: ${RESULTS_FILE} in that folder says why.` : ""}`
  // Within the noise it is the highest number written and no gain: the note begins otherwise, so that nothing
  // that marks a new best (the star of the conversation, the count of a stretch) takes it for one.
  if (b.within) {
    const [top, real, noise] = [...preciseAll([b.score, b.within.score]), precise(b.within.noise)]
    return `${WITHIN_START} row ${b.n} of ${SCORE_FILE}, ${b.name ?? "score"} ${top} (${b.goal === "min" ? "lower" : "higher"} is better; the last best beyond the noise was ${real}, row ${b.within.n}, and the noise this row is read against is ${noise}). ${who}; ${saved}.${left}${wrote}`
  }
  // a result from outside that is held here is the best like any other, and the note says where it is from
  const from = b.outside === undefined ? "" : ` It is a result from outside${b.outside ? `: ${b.outside}` : ""}.`
  return `New best: row ${b.n} of ${SCORE_FILE}, ${b.name ?? "score"} ${score} (${b.goal === "min" ? "lower" : "higher"} is better; ${before}). ${who}; ${saved}.${left}${wrote}${from}`
}
/** How the note of a best that lies within the noise of the measure begins. */
export const WITHIN_START = "Best within the noise, not counted as a gain:"
/**
 * The same note in a row, for the conversation: "New best 25.61642944 · was 25.63101363 · row 9 · code saved". The
 * sentence above took three rows of the faintest colour each time a score improved, and the figure that mattered was
 * in the middle of it. Nothing for a text that is not that note.
 */
export function bestInShort(text: string): string | undefined {
  const m = /^New best: row (\d+) of \S+, .*? (\S+) \((?:lower|higher) is better; ([^)]*)\)\. (.*)$/s.exec(text)
  if (!m) return undefined
  const was = /^it was (\S+), row \d+$/.exec(m[3]!)?.[1]
  const results = /What it wrote is saved with it/.test(m[4]!)
  const code = /the code it ran is saved/.test(m[4]!) ? (results ? "code and results saved" : "code saved") : /no code was saved|its code could not be saved/.test(m[4]!) ? (results ? "results saved, code not saved" : "code not saved") : ""
  const outside = / It is a result from outside[.:]/.test(m[4]!) ? "from outside" : ""
  return [`New best ${m[2]}`, outside, was ? `was ${was}` : m[3]!, `row ${m[1]}`, code].filter(Boolean).join(" · ")
}
/**
 * The note of a best within the noise in a row, for the conversation: "Within the noise 0.8427095 · last gain
 * 0.8426934 · row 424 · code saved". It is a note like any other there: no star, and no count as a new best.
 */
export function withinInShort(text: string): string | undefined {
  if (!text.startsWith(WITHIN_START)) return undefined
  const m = /^.*? row (\d+) of \S+, .*? (\S+) \((?:lower|higher) is better; the last best beyond the noise was (\S+), row \d+, [^)]*\)\. (.*)$/s.exec(text)
  if (!m) return undefined
  const code = /the code it ran is saved/.test(m[4]!) ? "code saved" : /no code was saved|its code could not be saved/.test(m[4]!) ? "code not saved" : ""
  return [`Within the noise ${m[2]}`, `last gain ${m[3]}`, `row ${m[1]}`, code].filter(Boolean).join(" · ")
}
/** What became of the rows, in sentences: what is gone and what it held, what changed, and what has another number now. */
function account(c: Cut): string {
  const changed = c.gone.filter(g => g.now !== undefined), lost = c.gone.filter(g => g.now === undefined)
  const said: string[] = []
  const shown = <T>(list: T[], most = 5) => ({ some: list.slice(0, most), more: Math.max(0, list.length - most) })
  if (lost.length) {
    const { some, more } = shown(lost)
    said.push(lost.length === 1 ? `Row ${lost[0]!.n} is gone: it held ${heldText(lost[0]!.text)}.` : `Rows ${rowsText(lost.map(g => g.n))} are gone: ${some.map(g => `row ${g.n} held ${heldText(g.text)}`).join("; ")}${more ? `; and ${many(more, "more row")}` : ""}.`)
  }
  if (changed.length) {
    const { some, more } = shown(changed, 3)
    said.push(changed.length === 1 ? `Row ${changed[0]!.n} changed: it held ${heldText(changed[0]!.text)} and holds ${heldText(changed[0]!.now!)} now.` : `Rows ${rowsText(changed.map(g => g.n))} changed: ${some.map(g => `row ${g.n} held ${heldText(g.text)} and holds ${heldText(g.now!)} now`).join("; ")}${more ? `; and ${many(more, "more row")}` : ""}.`)
  }
  if (c.moved.length) {
    // in the same order as before, two lists say it; in another order, each row is named with where it went
    const kept = c.moved.every((m, k) => k === 0 || m[1] > c.moved[k - 1]![1]), { some, more } = shown(c.moved)
    said.push(c.moved.length === 1 ? `Row ${c.moved[0]![0]} is now row ${c.moved[0]![1]}.`
      : kept ? `Rows ${rowsText(c.moved.map(m => m[0]))} are now rows ${rowsText(c.moved.map(m => m[1]))}.`
      : `The rows are in another order: ${some.map(([a, b]) => `row ${a} is now row ${b}`).join(", ")}${more ? `, and ${many(more, "more row")} moved` : ""}.`)
  }
  return said.join(" ")
}
const cutHead = (c: Cut, when = "") => c.to ? `${SCORE_FILE} was moved to ${c.to}${when}, with its ${many(c.was, "row")}.`
  : c.missing ? `${SCORE_FILE} was removed${when}: it had ${many(c.was, "row")}.`
  : !c.now ? `${SCORE_FILE} was emptied${when}: it had ${many(c.was, "row")}.`
  : `${SCORE_FILE} was rewritten${when}: it had ${many(c.was, "row")} and ${c.now === c.was ? "still has" : "now has"} ${precise(c.now)}.`
/** The warning in the conversation, and in the Inbox, when rows vanish or change. */
export function cutNotice(c: Cut): string {
  if (c.to) return `${cutHead(c)} The score file is one record of every attempt made here, so its rows are to go back into it. Rogue Scientist keeps them in its ledger${c.file ? `, and the file as it was is in ${tildify(c.file)}` : ""}.`
  return `${cutHead(c)} ${account(c)} Rogue Scientist keeps the old rows in its ledger${c.file ? `, and the file as it was is in ${tildify(c.file)}` : ""}.`
}
/**
 * What the agent is told, once: rows are appended and never rewritten, and what was removed is put back or said why.
 * `during`: in its own turn. Rogue Scientist sees who was working when the file changed, not what changed it, so the agent is
 * not told that it was the one.
 */
export function cutText(c: Cut, during: boolean): string {
  // moved away to begin anew: the rows are whole in the other file, and one file holds every attempt
  if (c.to) return [
    `Rogue Scientist: ${cutHead(c, during ? " during your turn" : " between your turns")}`,
    `${SCORE_FILE} is one record of every attempt made in this directory, by whichever agent and however it was measured: it is appended to, and never moved away or begun again. The board, the judge, keeping you at work and the next conversation in this directory read its rows by their numbers.`,
    `Put the rows back: they go first again, in their order as ${c.to} has them, followed by any rows written since, and ${c.to} is removed once they are back. A new way of measuring is said in the rows that follow: "name" says what the number is now, "baseline" where it starts, and the first such row's note what changed.`,
  ].join(" ")
  return [
    `Rogue Scientist: ${cutHead(c, during ? " during your turn" : " between your turns")} ${account(c)}`,
    `Rows of ${SCORE_FILE} are appended, never rewritten or removed: each is an attempt that was made, and the board, the judge, keeping you at work and the next conversation in this directory read them by their numbers.`,
    `Put back what was removed${c.file ? `: the file as it was is in ${c.file}, and its rows go first again, in their order, followed by any rows written since` : ""}. If they had to go, say why in one line. A row that is wrong stays, and is taken back by appending {"retracts": N, "note": "why"}.`,
  ].join(" ")
}
/** Said when rows that were gone come back as they were. */
export const backNotice = (back: number[]) => `${SCORE_FILE} has ${back.length === 1 ? `row ${back[0]} back as it was` : `rows ${rowsText(back)} back as they were`}.`
