import type { PermissionRequest } from "../core/types"
import { diffKinds } from "./diff-text"

/**
 * The text of a permission request, laid out for reading before answering. Nothing is cut:
 * a line too long for the pane continues on the next row, and the view scrolls what does not fit.
 */

export interface RequestLine {
  text: string
  tone: "plain" | "reason" | "add" | "del" | "note"
  /** This row continues the line above it. */
  cont?: boolean
}

/**
 * Break one line into rows of a display width. Indentation is kept, a break lands on a space, and only a path
 * or token longer than a row is split where the row ends.
 * Rows after the first may be narrower, to leave room for a continuation mark.
 */
export function wrapLine(line: string, width: number, contWidth = width): string[] {
  const first = Math.max(4, Math.floor(width)), later = Math.max(4, Math.floor(contWidth))
  let rest = line.replace(/\t/g, "  ")
  // Text of plain characters is as wide as it is long, and a row of it is its first characters. Measured instead,
  // every row asked the width of each of its own beginnings and of all that was left of the line, and the paragraph
  // an agent is writing is broken again at every piece of it that arrives: a fifteenth of what the window did then.
  const plain = PLAIN.test(rest), wide = plain ? (text: string) => text.length : Bun.stringWidth
  const out: string[] = []
  while (wide(rest) > (out.length ? later : first)) {
    const w = out.length ? later : first
    let head = ""
    if (plain) head = rest.slice(0, w)
    else for (const ch of rest) { if (Bun.stringWidth(head + ch) > w) break; head += ch }
    if (!head) head = [...rest][0]! // one character wider than the row still moves forward
    const space = head.lastIndexOf(" ")
    // The word the row ends in goes to the next row whole when it fits there: a file name or a number is cut only
    // when it is longer than a row. A long path still fills the row it starts in, as long as the break keeps most of it.
    const word = head.slice(space + 1) + (/^\S*/.exec(rest.slice(head.length))?.[0] ?? "")
    const fits = wide(word) <= later && rest.length > head.length && !/^\s/.test(rest.slice(head.length))
    if ((fits || space > head.length * 0.6) && head.slice(0, space).trim()) head = head.slice(0, space + 1)
    out.push(head)
    rest = rest.slice(head.length)
  }
  out.push(rest)
  return out
}
/** Only characters that take one column each: the letters, digits, signs and the space of plain text. */
const PLAIN = /^[\x20-\x7e]*$/

/**
 * The pieces of one paragraph with a line break in place of the space each row of a width ends at, so that what
 * draws them never has to choose where to break: left to choose, the terminal library breaks after any full stop,
 * comma, slash or hyphen, and "25.616429442261904" ends one row with "25." and begins the next.
 */
export function wrapSpans<T extends { text: string }>(spans: T[], width: number): T[] {
  const all = spans.map(s => s.text).join("")
  const cuts = new Set<number>()
  // A paragraph may come with line ends of its own (an agent that writes a sentence to a line): each of its lines is
  // broken by itself. Left whole because it "already had rows", such a paragraph was cut by the library after a full
  // stop inside a number: "cut another 106." and then "35." (a live run, 2026-12-06).
  let base = 0
  for (const line of all.split("\n")) {
    if (Bun.stringWidth(line) > width) { let at = base; for (const row of wrapLine(line, width).slice(0, -1)) { at += row.length; if (all[at - 1] === " ") cuts.add(at - 1) } }
    base += line.length + 1
  }
  if (!cuts.size) return spans
  let pos = 0
  return spans.map(s => {
    const from = pos; pos += s.text.length
    let text = "", changed = false
    for (let i = 0; i < s.text.length; i++) { const cut = cuts.has(from + i); text += cut ? "\n" : s.text[i]; changed ||= cut }
    return changed ? { ...s, text } : s
  })
}

/** The detail without the paragraph that only repeats the agent's stated reason. */
function withoutReason(detail: string, reason: string | undefined): string {
  if (!reason) return detail
  const at = detail.indexOf(reason)
  if (at < 0) return detail
  const before = detail.slice(0, at).replace(/\n+$/, ""), after = detail.slice(at + reason.length).replace(/^\n+/, "")
  return before && after ? `${before}\n\n${after}` : before || after
}

export interface RequestText {
  /** Heading and title together; the heading is the first `heading.length` characters of the first row. */
  title: string[]
  heading: string
  body: RequestLine[]
}

/**
 * @param changeAbove the edit's diff is already open in the conversation right above the request,
 *   so it is not repeated here; a note says where it is.
 */
export function requestText(request: PermissionRequest, width: number, opts: { changeAbove?: boolean } = {}): RequestText {
  const w = Math.max(12, width)
  const heading = request.heading ?? "Permission needed"
  const reason = request.reason?.trim() || undefined
  const edit = request.toolKind === "edit"
  const hidden = edit && !!opts.changeAbove
  const detail = hidden ? "" : withoutReason(request.detail ?? "", reason).replace(/^\n+|\s+$/g, "")
  const body: RequestLine[] = []
  for (const line of reason ? reason.split("\n") : []) if (line.trim()) wrapLine(`! ${line.trim()}`, w, w - 2).forEach((text, i) => body.push({ text, tone: "reason", cont: i > 0 }))
  let blank = false
  const lines = detail ? detail.split("\n") : [], kinds = edit ? diffKinds(lines) : []
  lines.forEach((line, n) => {
    if (!line.trim()) { blank = body.length > 0; return }
    if (blank) { body.push({ text: "", tone: "plain" }); blank = false }
    const tone = kinds[n] === "add" ? "add" : kinds[n] === "del" ? "del" : "plain"
    wrapLine(line, w, w - 2).forEach((text, i) => body.push({ text, tone, cont: i > 0 }))
  })
  if (hidden) body.push({ text: "The change is shown above. PgUp and PgDn scroll it.", tone: "note" })
  // the title is a summary when the full text follows it, so it may be shortened; alone, it is all there is
  let title = wrapLine(`${heading}  ${request.title.replace(/\s*\n\s*/g, " ")}`, w)
  if (detail && title.length > 3) title = [...title.slice(0, 2), title[2]!.slice(0, Math.max(1, title[2]!.length - 1)).trimEnd() + "…"]
  return { title, heading, body }
}

/** Which rows of the body to show in a window of `rows`, and the line that says where the reader is. */
export function bodyWindow(total: number, rows: number, offset: number): { start: number; count: number; cue?: string } {
  if (total <= rows) return { start: 0, count: total }
  const count = Math.max(1, rows - 1) // one row is spent on saying that there is more
  const start = Math.max(0, Math.min(offset, total - count))
  return { start, count, cue: `lines ${start + 1} to ${start + count} of ${total} · ↑↓ to read the rest` }
}
