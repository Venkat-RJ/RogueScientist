import type { Item } from "../core/types"
import { presentable, presentHandoff } from "../collab/helpers"
import { unmark } from "./preview-text"
import { wrapLine } from "./request-text"

/**
 * Searching a conversation. An occurrence is a place in the text, not a message: forty sections that each say
 * "Section" are forty occurrences, each can be gone to, and each is marked where it stands.
 *
 * A message with an occurrence is drawn as rows laid out here, so the row an occurrence is on is known and can be
 * scrolled to. What an agent wrote is searched as it reads, without its Markdown marks.
 */

/** Part of a row where the query occurs. `hit` numbers the occurrence within its item. */
export interface Mark { start: number; end: number; hit: number }
export interface FoundRow {
  text: string
  marks: Mark[]
  code?: boolean
  /** Rows without an occurrence were left out before this one (a tool's output shows only the rows that have one). */
  gap?: boolean
}
export interface ItemFind {
  /** Occurrences in this item, in reading order. */
  hits: number
  /** For a tool row: where the query is in its title. */
  title: Mark[]
  /** The item's text as rows, each with the places the query occurs. For a tool: the rows of its output that have one. */
  rows: FoundRow[]
  /** The row each occurrence starts on; -1 for one in a tool's title. */
  rowOf: number[]
  /** A tool's output has more rows with an occurrence than are shown. */
  more?: boolean
}
export interface Hit { itemId: string; n: number; row: number }

/** How many rows of one tool's output are shown for a search. Test output that says "ok" a thousand times is not listed whole. */
export const MAX_OUTPUT_ROWS = 40

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/** Every place the query occurs in a line, ignoring case, as [start, end). Occurrences do not overlap. */
export function occurrences(line: string, query: string): Array<[number, number]> {
  if (!query.trim() || !line) return []
  const out: Array<[number, number]> = []
  // a pattern rather than lower-casing both sides: lower-casing can change a string's length, and the places would be off
  for (const m of line.matchAll(new RegExp(escape(query), "giu"))) out.push([m.index, m.index + m[0].length])
  return out
}

/** Lines of text as rows of a width, with the query's occurrences marked. An occurrence that a row break falls in is marked on both rows. */
export function markRows(lines: Array<{ text: string; code?: boolean }>, query: string, width: number, from = 0): { rows: FoundRow[]; rowOf: number[] } {
  const rows: FoundRow[] = [], rowOf: number[] = []
  let hit = from
  for (const line of lines) {
    const text = line.text.replace(/\t/g, "  ")
    const found = occurrences(text, query)
    let at = 0
    for (const part of wrapLine(text, width)) {
      const end = at + part.length, marks: Mark[] = []
      found.forEach(([a, b], k) => {
        if (a >= at && a < end) rowOf[hit + k - from] = rows.length
        if (b > at && a < end) marks.push({ start: Math.max(a, at) - at, end: Math.min(b, end) - at, hit: hit + k })
      })
      rows.push({ text: part, marks, code: line.code })
      at = end
    }
    hit += found.length
  }
  return { rows, rowOf }
}

/** The text of an item as it is searched: what is shown of it, in lines. Nothing for a kind that has no text of its own. */
function searchable(item: Item): Array<{ text: string; code?: boolean }> {
  switch (item.kind) {
    case "user": {
      const handoff = item.source === "collab" ? presentHandoff(item.text) : undefined
      return (handoff ? handoff.text : item.text).split("\n").map(text => ({ text }))
    }
    case "assistant": return unmark(presentable(item.text)).map(l => (l.code ? { text: "  " + l.text, code: true } : { text: l.text }))
    case "reasoning": case "notice": case "files": return item.text.split("\n").map(text => ({ text }))
    case "tool": return []
  }
}

/**
 * Where the query occurs in one item, laid out for a pane of `width` columns. Nothing when it does not occur.
 * Empty lines at the ends are dropped and runs of them inside are one, as when the message is drawn.
 */
/** Columns of a pane that a notice does not write in: two before its mark, the mark and a space, one at the right. */
export const NOTICE_INSET = 5

export function findInItem(item: Item, query: string, width: number): ItemFind | undefined {
  if (!query.trim()) return undefined
  // a line of the conversation's own (a refusal, an error) has its mark before it and a column free after it
  const w = Math.max(8, width - (item.kind === "notice" ? NOTICE_INSET : 4))
  if (item.kind === "tool") {
    const title = occurrences(item.title, query).map(([start, end], hit) => ({ start, end, hit }))
    const rows: FoundRow[] = [], rowOf: number[] = title.map(() => -1)
    let more = false, last = -2
    const lines = item.output ? item.output.split("\n") : []
    for (let n = 0; n < lines.length; n++) {
      if (!occurrences(lines[n]!, query).length) continue
      if (rows.length >= MAX_OUTPUT_ROWS) { more = true; break }
      const part = markRows([{ text: lines[n]! }], query, Math.max(8, w - 4), rowOf.length)
      if (rows.length && n !== last + 1) part.rows[0]!.gap = true
      for (const r of part.rowOf) rowOf.push(rows.length + r)
      rows.push(...part.rows)
      last = n
    }
    return rowOf.length ? { hits: rowOf.length, title, rows, rowOf, more } : undefined
  }
  const text = searchable(item)
  if (!text.some(l => occurrences(l.text, query).length)) return undefined // most items: nothing to lay out
  const lines: typeof text = []
  for (const l of text) if (l.text.trim() || (lines.length && lines[lines.length - 1]!.text.trim())) lines.push(l)
  while (lines.length && !lines[lines.length - 1]!.text.trim()) lines.pop()
  const { rows, rowOf } = markRows(lines, query, item.kind === "reasoning" ? w - 2 : w)
  return { hits: rowOf.length, title: [], rows, rowOf }
}

/** One item's result is kept while the item, the query and the width stay the same: a reply being streamed changes one item, not all of them. */
const cache = new WeakMap<Item, { query: string; width: number; find: ItemFind | undefined }>()

/** Every occurrence in a conversation, oldest first, and the layout of each item that has one. */
export function findAll(items: Item[], query: string, width: number): { hits: Hit[]; byItem: Map<string, ItemFind> } {
  const hits: Hit[] = [], byItem = new Map<string, ItemFind>()
  if (!query.trim()) return { hits, byItem }
  for (const item of items) {
    let known = cache.get(item)
    if (!known || known.query !== query || known.width !== width) { known = { query, width, find: findInItem(item, query, width) }; cache.set(item, known) }
    const find = known.find
    if (!find) continue
    byItem.set(item.id, find)
    for (let n = 0; n < find.hits; n++) hits.push({ itemId: item.id, n, row: find.rowOf[n]! })
  }
  return { hits, byItem }
}

/** A row cut into the runs to draw: plain text, and the occurrences with their number. */
export function segments(text: string, marks: Mark[]): Array<{ text: string; hit?: number }> {
  const out: Array<{ text: string; hit?: number }> = []
  let at = 0
  for (const m of [...marks].sort((a, b) => a.start - b.start)) {
    const start = Math.max(at, Math.min(m.start, text.length)), end = Math.max(start, Math.min(m.end, text.length))
    if (start > at) out.push({ text: text.slice(at, start) })
    if (end > start) out.push({ text: text.slice(start, end), hit: m.hit })
    at = end
  }
  if (at < text.length || !out.length) out.push({ text: text.slice(at) })
  return out
}

/** The id of the row an occurrence is on, for scrolling to it. */
export const rowId = (itemId: string, row: number) => (row < 0 ? itemId : `${itemId}:f${row}`)
