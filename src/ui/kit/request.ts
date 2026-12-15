/**
 * A request to send a file out (a competition submission, a publication) as a card: what the person is asked, in
 * one figure, a few marks and one line. Nothing here draws; the Inbox does, where a request is a row under "Needs
 * you" with its card under the list.
 *
 * The figure is the score the file has here, and the marks say what was checked of it and when it was made ready.
 * Once it is sent, the marks say when, and what the provider made of it. The one line is what the agent that
 * prepared the file said of it, or else the name of the job the file came from.
 *
 * A request used to be two rows of names (destination, file, status, the job's name, six letters of an id) and a
 * dialog with a byte count and a checksum. Fifteen of them stood in one project, and the person wrote that they
 * did not understand what was asked of them, and of a first card made of labelled sentences that it was too much
 * text (the Santa run, 2026-12-12). The card then stood in a window of its own, the Research library, a search of
 * Kaggle and Hugging Face that no person had used for anything else: the person asked why it was called that, and
 * said a thing that needs their input belongs in the Inbox (the same day).
 */
import { preparedAt, type Release, type RequestFacts } from "../../research/release-state"
import { fit, padTo } from "./layout"

export type RequestTone = "good" | "text" | "muted" | "faint" | "warn" | "error"
export interface RequestCell { t: string; tone?: RequestTone; bold?: boolean }
/** What the person can do with a request: send it, remove it, or ask the provider again for its score. */
export type RequestAction = "send" | "remove" | "scores"
export interface RequestCard {
  /** The edge of the card: what is asked, and where the file would go. */
  title: string; right: string
  lines: RequestCell[][]
  actions: RequestAction[]
}

/** A score as a figure: thousands apart, and no more digits than tell it. */
export const figure = (v: number) => (Number.isInteger(v) ? v.toLocaleString("en-US") : Number(v.toPrecision(7)).toLocaleString("en-US", { maximumFractionDigits: 7 }))
/** A score as the provider gave it: its own digits, and thousands apart where it is a whole number. */
const given = (v: string) => (/^\d{4,}$/.test(v) ? Number(v).toLocaleString("en-US") : v)
const where = (r: Release) => (r.kind === "kaggle" ? "Kaggle" : "Hugging Face")
/** What the edge of a card says, by how the request stands. */
export function requestTitle(r: Release): string {
  const send = r.kind === "kaggle"
  if (r.status === "pending") return send ? "Send to Kaggle?" : "Publish to Hugging Face?"
  if (r.status === "sent") return send ? "Sent to Kaggle" : "Published to Hugging Face"
  if (r.status === "sending") return send ? "Sending to Kaggle" : "Publishing to Hugging Face"
  if (r.status === "withdrawn") return "Removed"
  return `${where(r)} did not confirm it`
}

/** The width of the figure and its label, and of the word of a mark. */
const LEFT = 15, WORD = 7

export function requestCard(r: Release, f: RequestFacts, width: number, now = Date.now()): RequestCard {
  const w = Math.max(16, width)
  const mark = (glyph: string, word: string, value: string, tone: RequestTone): RequestCell[] =>
    [{ t: `${glyph} `, tone }, { t: value ? padTo(word, WORD) + " " : word, tone: "muted" }, ...(value ? [{ t: value, tone: tone === "muted" ? "text" as const : tone }] : [])]
  const marks: RequestCell[][] = []
  if (r.status === "pending") {
    if (f.checked) {
      const all = f.checked.accepted >= f.checked.total
      marks.push(mark(all ? "✓" : "!", "valid", `${figure(f.checked.accepted)} of ${figure(f.checked.total)}`, all ? "good" : "warn"))
    } else if (f.rows !== undefined) marks.push(mark("✓", "rows", figure(f.rows), "good"))
    // a file that goes to a repository anyone can read says so in the colour of a warning
    if (r.kind !== "kaggle") marks.push(mark("◇", r.visibility, "", r.visibility === "public" ? "warn" : "muted"))
    if (f.at) marks.push(mark("◷", "ready", preparedAt(f.at, now), "muted"))
  } else if (r.status === "sent") {
    marks.push(mark("✓", "sent", f.sentAt ? preparedAt(f.sentAt, now) : "", "good"))
    if (r.kind === "kaggle") {
      const g = f.given
      if (!g) marks.push(mark("◌", "Kaggle", "score not read yet", "muted"))
      else if (g.failed) marks.push(mark("✗", "Kaggle", "could not score it", "error"))
      else if (!g.final) marks.push(mark("◌", "Kaggle", "is scoring it", "muted"))
      else {
        marks.push(mark("★", "Kaggle", g.public ? given(g.public) : "no score given", g.public ? "good" : "muted"))
        if (g.private) marks.push(mark("★", "private", given(g.private), "good"))
      }
    }
  } else if (r.status === "sending") marks.push(mark("◌", "sending", "", "muted"))
  else if (r.status !== "withdrawn") marks.push(mark("?", "sent", "not confirmed", "warn"))

  const top: RequestCell = f.score !== undefined ? { t: figure(f.score), tone: "good", bold: true } : { t: r.artifact, tone: "text", bold: true }
  // whose score it is: a check of these bytes is the file's score here, the job's own last number is the job's (RequestFacts.scoreOf)
  const under: RequestCell = f.score !== undefined ? { t: f.scoreOf === "job" ? "score of its job" : "score here", tone: "muted" } : { t: "no score here", tone: "faint" }
  const lines: RequestCell[][] = []
  // side by side where the card has the room: the figure and its label at the left, a mark beside each
  const beside = w >= LEFT + 2 + 24 && Bun.stringWidth(top.t) <= LEFT
  if (beside) {
    const left = [top, under], rows = Math.max(left.length, marks.length)
    for (let i = 0; i < rows; i++) lines.push([{ ...(left[i] ?? { t: "" }), t: padTo(left[i]?.t ?? "", LEFT + 2) }, ...(marks[i] ?? [])])
  } else {
    lines.push([{ ...top, t: fit(top.t, w).trimEnd() }], [under], ...marks)
  }
  // one line of words: what the agent said the file is, or the job it came from; where sending failed, why
  const said = r.status === "unknown" && r.error ? r.error.replace(/\s+/g, " ").trim() : f.note ?? f.job
  if (said) lines.push([], [{ t: fit(said, w).trimEnd(), tone: r.status === "unknown" ? "warn" : "faint" }])
  const actions: RequestAction[] = r.status === "pending" ? ["send", "remove"] : r.status === "sent" && r.kind === "kaggle" && !f.given?.final ? ["scores"] : []
  return { title: requestTitle(r), right: r.destination, lines, actions }
}

/** The word a request stands under in a list, by how it stands. */
export function requestWord(r: Release): string {
  const send = r.kind === "kaggle"
  return r.status === "pending" ? (send ? "Send" : "Publish") : r.status === "sent" ? (send ? "Sent" : "Published") : r.status === "sending" ? (send ? "Sending" : "Publishing") : r.status === "withdrawn" ? "Removed" : "Unconfirmed"
}
/**
 * A request in one row of a list: the score its file has here and where it goes; once it went, what the provider
 * made of it. Where the file has no score here, its name stands for it.
 */
export function requestLine(r: Release, f: RequestFacts): string {
  const what = f.score !== undefined ? figure(f.score) : r.artifact
  if (r.status === "sent" && r.kind === "kaggle") {
    const g = f.given
    return `${what} · Kaggle ${!g ? "has not said a score yet" : g.failed ? "could not score it" : !g.final ? "is scoring it" : g.public ? `scored it ${given(g.public)}` : "gave no score"}`
  }
  if (r.status === "unknown") return `${what} · ${where(r)} did not confirm it`
  return `${what} to ${where(r)}`
}
