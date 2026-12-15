/**
 * The conversation's own design, as plain functions: the first sentence of a reply as its headline, a new best
 * with how far it moved and the last few bests as a small chart, a bar for how far into its time a research path
 * is, the day between two entries, and what the literature survey the agent asked for and the views from outside
 * show as cards.
 *
 * A card is drawn from what is stored: the conversations Rogue Scientist started and the project's record of prior
 * work. Nothing is asked for.
 */
import type { Item, SessionRecord } from "../../core/types"
import { keptSome } from "../../core/kept"
import type { PriorRow } from "../../prior/store"

/** How a paragraph can begin and still be plain words: not a heading, a list, a table, a quotation, code or a card. */
const PLAIN_START = /^[\p{L}\p{N}"“'(]/u
/** Where a sentence ends: its mark, then a space and a capital, a quotation or a bracket; or the end of the paragraph. */
const SENTENCE_END = /[.!?](?=\s+[\p{Lu}"“(]|\s*$)/u

/**
 * A reply with its first sentence as the headline: bold, so that the eye lands on what the reply says first.
 * A reply that opens with anything but plain words (a card, a list, a table, a heading) is left as it is, and so
 * is a first sentence that already holds marks of its own.
 */
export function withHeadline(text: string): string {
  const lead = /^\s*/.exec(text)![0], rest = text.slice(lead.length)
  if (!PLAIN_START.test(rest)) return text
  const para = rest.split(/\n\s*\n/)[0]!
  if (/^(?:\d+[.)]|[-*+]) /.test(para) || para.includes("|") && /\n\s*\|?\s*:?-{3,}/.test(para)) return text
  const end = SENTENCE_END.exec(para)
  const first = end ? para.slice(0, end.index + 1) : para
  // a sentence that is the whole of a long paragraph is not a headline, and marks inside it would be broken by bold
  if (first.length > 220 || /[*_`\[\]<]/.test(first) || first.includes("\n\n")) return text
  return `${lead}**${first}**${rest.slice(first.length)}`
}

const SPARK = "▁▂▃▄▅▆▇█"
/** A few values as a row of small bars, lowest to highest. Nothing when they are all one value. */
export function spark(values: number[]): string {
  const known = values.filter(Number.isFinite)
  if (known.length < 2) return ""
  const lo = Math.min(...known), hi = Math.max(...known)
  return hi === lo ? "" : known.map(v => SPARK[Math.round(((v - lo) / (hi - lo)) * 7)]).join("")
}

/** The number a note of a new best names ("New best 124,523 · …"). */
export const bestValue = (short: string): number | undefined => { const m = /^New best (-?[\d,]*\.?\d+(?:e[-+]?\d+)?)/i.exec(short); const v = m ? Number(m[1]!.replace(/,/g, "")) : NaN; return Number.isFinite(v) ? v : undefined }
const shown = (v: number) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : String(Number(v.toPrecision(4))))
/** How far a new best moved from the one before it: "▼23" where it fell, "▲0.012" where it rose. Nothing for the first. */
export function bestMoved(value: number, before: number | undefined): string {
  if (before === undefined || before === value) return ""
  return `${value < before ? "▼" : "▲"}${shown(Math.abs(before - value))}`
}

/** How far into its time something is, as a bar of `cells`: the part gone and the part left. */
export function bar(frac: number, cells = 10): { gone: string; left: string } {
  const n = Math.round(Math.max(0, Math.min(1, Number.isFinite(frac) ? frac : 0)) * cells)
  return { gone: "▰".repeat(n), left: "▱".repeat(cells - n) }
}

/** The hour and minute of an entry, whatever its day: the rule between two days says the day. Nothing for a time never recorded. */
export const hourOf = (ts: number) => { if (!(ts > 1e12)) return ""; const d = new Date(ts); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` }
/** The day of an entry as a rule between two days says it: "12 Dec". */
export const dayOf = (ts: number) => {
  // the words of a day are made once for the day: every rule between two days asked for them at every drawing
  const d = new Date(ts), key = d.getFullYear() * 512 + d.getMonth() * 32 + d.getDate()
  let said = daysSaid.get(key)
  if (said === undefined) daysSaid.set(key, (said = d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })))
  return said
}
const daysSaid = new Map<number, string>()
export const sameDay = (a: number, b: number) => { const x = new Date(a), y = new Date(b); return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate() }

/**
 * The note Rogue Scientist left when it asked other models for a view before the first paths. It did so of itself
 * until 2026-12-15, when that became the judgement of the one that leads (roguescientist think): a run of before
 * still holds the note, and shows the views as a card.
 */
export const isViewsNote = (text: string) => /^Before the first research paths, Rogue Scientist asked /.test(text)
/** The note Rogue Scientist leaves when it starts the literature survey the agent asked for, and the one it left when it started a survey of itself, until 2026-12-15. */
export const isSurveyNote = (text: string) => /^(Rogue Scientist started the literature survey the agent asked for|Before the first research paths, Rogue Scientist started a literature survey)/.test(text)
/** The agent and model the note says carry the survey. */
export const surveyNoteWho = (text: string) => /literature survey (?:the agent asked for, )?with (.+?): it searches/.exec(text)?.[1]
/** Whether a conversation holds such a note, asked of the entries from the one that changed last on (keptSome). */
export const hasViewsNote: (items: readonly Item[]) => boolean = keptSome((i: Item) => i.kind === "notice" && isViewsNote(i.text))
export const hasSurveyNote: (items: readonly Item[]) => boolean = keptSome((i: Item) => i.kind === "notice" && isSurveyNote(i.text))

export interface ViewRow { key: string; /** The agent, as the person knows it. */ agent: string; /** The model, where one was named. */ model?: string; state: "thinking" | "answered" | "failed"; ms: number }
/** How near the note the conversations of the views began: they are started together with it. */
const VIEWS_WITHIN_MS = 3 * 60_000
/**
 * The other models Rogue Scientist asked for a view when it left the note at `at`: one row for each, with how it
 * stands. A view is a conversation Rogue Scientist started of itself, named "fresh-mind-…".
 *
 * A view answered only where its turn ended well. A turn stopped at a usage limit leaves its conversation idle with
 * the service's words as its error, and no answer: Codex at its limit stood here as "answered in 7s" (a live run,
 * 2026-12-15).
 */
export function viewsOf(children: SessionRecord[], at: number, now: number, nameOf: (provider: string) => string): ViewRow[] {
  return children.filter(r => /^↳ fresh-mind/.test(r.title) && Math.abs(r.createdAt - at) <= VIEWS_WITHIN_MS).sort((a, b) => a.createdAt - b.createdAt).map(r => {
    const state = r.status === "working" ? "thinking" as const : r.status === "error" || r.error ? "failed" as const : "answered" as const
    return { key: r.id, agent: nameOf(r.provider), ...(r.model && r.model !== "default" ? { model: r.model } : {}), state, ms: Math.max(0, (state === "thinking" ? now : r.updatedAt) - r.createdAt) }
  })
}
/** How a view stands, in words. */
export const viewSaid = (v: ViewRow, span: (ms: number) => string) => (v.state === "thinking" ? `thinking · ${span(v.ms)}` : v.state === "failed" ? "failed" : v.ms >= 1000 ? `answered in ${span(v.ms)}` : "answered")

export interface SurveyCard { state: "started" | "ended" | "failed"; began: number; at: number; by?: string; searches: number; pages: number; notes: number; /** What it did last, for the line under the counts. */ last?: string }
const bare = (url: string) => url.replace(/^https?:\/\/(?:www\.)?/, "")
/**
 * The literature survey as its card shows it: how it stands, how many searches it made, pages it opened and
 * sources it noted, and what it did last. Counted from the project's record, between the survey's start and its end.
 */
export function surveyCard(rows: PriorRow[], near?: number): SurveyCard | undefined {
  const starts = rows.filter((r): r is Extract<PriorRow, { kind: "survey" }> => r.kind === "survey" && r.state === "started")
  // the survey this note is of: the one that began nearest to it, the latest where no time is given
  const started = near === undefined ? starts.at(-1) : starts.reduce<typeof starts[number] | undefined>((best, r) => (!best || Math.abs(r.at - near) < Math.abs(best.at - near) ? r : best), undefined)
  if (!started) return undefined
  const next = starts.find(r => r.at > started.at)
  const closing = rows.find((r): r is Extract<PriorRow, { kind: "survey" }> => r.kind === "survey" && r.state !== "started" && r.at >= started.at && (!next || r.at < next.at))
  const until = closing?.at ?? next?.at ?? Infinity
  const mine = rows.filter(r => r.kind !== "survey" && r.at >= started.at && r.at <= until && (!started.by || !r.by || r.by === started.by))
  const lastRow = mine.at(-1)
  const last = !lastRow ? undefined : lastRow.kind === "search" ? `searching: ${lastRow.query}` : lastRow.kind === "page" ? `reading: ${bare(lastRow.title || lastRow.url)}` : lastRow.kind === "note" ? `noted: ${lastRow.title || bare(lastRow.url)}` : undefined
  return { state: closing?.state ?? "started", began: started.at, at: closing?.at ?? started.at, ...(started.by ? { by: started.by } : {}),
    searches: mine.filter(r => r.kind === "search").length, pages: mine.filter(r => r.kind === "page").length, notes: mine.filter(r => r.kind === "note").length, ...(last ? { last } : {}) }
}

/** How a research path stands on its row of the card, beside its bar. */
export function pathSaid(state: string, elapsedMs: number | undefined, minutes: number, span: (ms: number) => string): string {
  const ms = elapsedMs ?? 0
  return state === "queued" ? "not started" : state === "running" ? `${span(ms)} of ${minutes}m` : state === "waiting" ? "waits for your answer" : state === "failed" ? "failed" : state === "stopped" ? (ms >= 1000 ? `stopped at ${span(ms)}` : "stopped") : ms >= 1000 ? `ended at ${span(ms)}` : "ended"
}
