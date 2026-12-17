/**
 * The Ideas pane as rows: what was thought of and has no answer yet. Nothing here draws; the pane does.
 *
 * It lists the directions of a run (board/directions.ts) that wait: named by a mind from outside, thought of by one
 * and left out of its answer, or added by the one that leads, and neither taken up by a research path nor set
 * aside. One that is tried is a research path and a row of the Attempts list from then on, and one that is set
 * aside has its answer: both leave the list, and the edge of the pane keeps their count. The person wanted the
 * list in the second column under the sub agents, with what was tried left out of it, and no number that ends it
 * (2026-12-11, after a run in which four minds thought of the search that later moved the best and no row had it).
 */
import { BY_LEAD, openDirections, type Direction } from "../../board/directions"
import { fit, wrapText } from "./layout"

export type IdeaTone = "text" | "muted" | "faint" | "mark"
export interface IdeaLine { key: string; parts: Array<{ t: string; tone: IdeaTone }>; /** A click here opens or closes this idea. */ click?: string }
export interface IdeasView {
  /** What the edge of the pane says: how many wait and how many have their answer. */
  head: string
  lines: IdeaLine[]
  waiting: number
  answered: number
}

const count = (n: number) => n.toLocaleString("en-US")
/**
 * What the edge of the pane says. Not "none yet" where nothing was named: beside a run whose research paths had said
 * 120 ideas, with 117 on the Analytics page, that read as if the run had no idea at all (a live run, 2026-12-17).
 */
export function ideasHead(rows: Direction[]): string {
  if (!rows.length) return "none waiting"
  const waiting = openDirections(rows).length
  return `${count(waiting)} waiting · ${count(rows.length - waiting)} answered`
}
/** Who had an idea, in the few columns a row has: the services by their names, the first two and how many more. */
export function ideaFrom(r: Direction, nameOf: (provider: string) => string): string {
  const who = [...new Set([...(r.from ?? []).map(f => nameOf(f.provider)), ...(r.by.includes(BY_LEAD) ? ["the agent"] : [])])]
  if (!who.length) return ""
  return who.length > 2 ? `${who.slice(0, 2).join(", ")} +${who.length - 2}` : who.join(", ")
}
/** Who had it, whole, for the opened row: each service with its model. */
const fromWhole = (r: Direction, nameOf: (provider: string) => string) => [
  ...(r.from ?? []).map(f => `${nameOf(f.provider)}${f.model ? ` (${f.model})` : ""}`), ...(r.by.includes(BY_LEAD) ? ["the agent"] : []),
].join(", ")

/**
 * The rows at this width: those that wait, the latest first, each with who had it at its right, and under one a
 * mind left out of its answer, that it did. `open` is the idea that is opened: its sentence whole, its field and
 * who had it. All of them are given, however many: the pane scrolls.
 *
 * `said` is how many ideas the research paths said as they took them up (roguescientist ideas, collab/ideas.ts). They
 * are no rows here, since the path that said one took it up itself; where nothing waits, the pane says how many there are, so
 * that an empty list beside a run full of ideas is not read as a run with none.
 */
export function ideasView(rows: Direction[], width: number, o: { open?: string; nameOf?: (provider: string) => string; said?: number } = {}): IdeasView {
  // the latest first: what has just been thought of is at the top, where a list that grows is read
  const nameOf = o.nameOf ?? (p => p), waiting = [...openDirections(rows)].sort((a, b) => b.first - a.first), answered = rows.length - waiting.length
  const lines: IdeaLine[] = []
  // said whole, over as many rows as it takes: cut to one row, the sentence lost what it was about
  const note = (key: string, text: string) => { for (const [n, row] of wrapText(text, width).entries()) lines.push({ key: `${key}:${n}`, parts: [{ t: row, tone: "faint" }] }) }
  if (!rows.length) note("none", "Listed here: what a view from outside names, or the agent adds, until it is tried or set aside.")
  else if (!waiting.length) note("none", "No idea is waiting.")
  if (!waiting.length && o.said) note("said", `The research paths said ${count(o.said)} ${o.said === 1 ? "idea" : "ideas"} as they took them up. They are on the Analytics page.`)
  const fromW = Math.min(Math.max(...waiting.map(r => ideaFrom(r, nameOf).length), 0), Math.max(0, Math.floor(width / 3)))
  const nameW = Math.max(8, width - 2 - (fromW ? fromW + 2 : 0))
  for (const r of waiting) {
    const from = fit(ideaFrom(r, nameOf), fromW)
    lines.push({ key: r.name, click: r.name, parts: [{ t: "○ ", tone: "mark" }, { t: fit(r.name, nameW).padEnd(nameW), tone: "text" }, ...(fromW ? [{ t: "  " + from, tone: "muted" as const }] : [])] })
    if (r.left) lines.push({ key: `${r.name}:left`, click: r.name, parts: [{ t: fit("    thought of and left out of the answer", width), tone: "faint" }] })
    if (o.open !== r.name) continue
    const inner = Math.max(8, width - 4)
    for (const [n, row] of wrapText(r.said, inner).entries()) lines.push({ key: `${r.name}:said:${n}`, click: r.name, parts: [{ t: "    " + row, tone: "muted" }] })
    const whose = [r.field, fromWhole(r, nameOf)].filter(Boolean).join(" · ")
    for (const [n, row] of wrapText(whose, inner).entries()) lines.push({ key: `${r.name}:from:${n}`, click: r.name, parts: [{ t: "    " + row, tone: "faint" }] })
  }
  return { head: ideasHead(rows), lines, waiting: waiting.length, answered }
}
