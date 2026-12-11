/**
 * Rogue Scientist UI: the layout of the shared components, as plain functions. Everything here takes data and a width and
 * returns rows of text, so it can be checked at every width without a terminal. The components in this directory
 * draw what these functions return and decide nothing about layout themselves.
 */
import { wrapLine } from "../request-text"

export type Tone = "text" | "muted" | "faint" | "accent" | "agent" | "good" | "warn" | "error"

const widthOf = (s: string) => Bun.stringWidth(s)
/** Cut to a display width, with a mark where it was cut. */
export function fit(value: string, width: number): string {
  if (width <= 0) return ""
  if (widthOf(value) <= width) return value
  let out = ""
  for (const ch of value) { if (widthOf(out + ch) > width - 1) break; out += ch }
  return out + "…"
}
export const padTo = (value: string, width: number) => { const v = fit(value, width); return v + " ".repeat(Math.max(0, width - widthOf(v))) }
/** One line of plain words from any text. */
export const flat = (text: string) => text.replace(/\s+/g, " ").trim()

/**
 * Several texts as one line each, from where they stop saying the same thing. Tasks handed to several agents often
 * open with the same words, and a row has room for a few: these are the words that tell one from another. Every
 * word shown is the text's own; a mark says that the beginning was left out.
 */
export function distinct(texts: string[]): string[] {
  const words = texts.map(t => flat(t).split(" "))
  if (words.length < 2) return words.map(w => w.join(" "))
  let same = 0
  while (words.every(w => same < w.length - 1 && w[same] === words[0]![same])) same++
  // a few shared words are not worth a mark, and a text that is all shared has nothing else to show
  if (same < 6) return words.map(w => w.join(" "))
  return words.map(w => "… " + w.slice(same).join(" "))
}

// ── states ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** How a piece of work stands. One vocabulary for agents, tasks, tools and steps. */
export type State = "running" | "done" | "waiting" | "blocked" | "failed" | "stopped" | "queued" | "idle"
/** Each state has its own shape, so it is told apart without colour. */
export const STATE: Record<State, { glyph: string; tone: Tone; word: string }> = {
  running: { glyph: "◐", tone: "agent", word: "working" },
  done: { glyph: "✓", tone: "good", word: "finished" },
  waiting: { glyph: "●", tone: "warn", word: "waiting for you" },
  blocked: { glyph: "!", tone: "warn", word: "blocked" },
  failed: { glyph: "✗", tone: "error", word: "failed" },
  stopped: { glyph: "■", tone: "warn", word: "stopped" },
  queued: { glyph: "○", tone: "faint", word: "not started" },
  idle: { glyph: "·", tone: "faint", word: "idle" },
}
export const STATES = Object.keys(STATE) as State[]

/** How long something took, as short as says it. Nothing for a time that is not known. */
export function span(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return ""
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  if (s < 3600) return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`
  return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`
}

// ── text that folds ─────────────────────────────────────────────────────────────────────────────────────────────

/** Text as rows of a width: its own line breaks kept, long lines continued on the next row. */
export function wrapText(text: string, width: number): string[] {
  const w = Math.max(8, Math.floor(width))
  return text.replace(/\s+$/, "").split("\n").flatMap(line => wrapLine(line, w))
}
/** A text longer than `from` rows is shown as its first `shown` rows until it is opened. */
export interface FoldAt { shown: number; from: number }
export const FOLD_MESSAGE: FoldAt = { shown: 6, from: 9 }, FOLD_TASK: FoldAt = { shown: 3, from: 5 }
export function fold(rows: string[], open: boolean, at: FoldAt): { rows: string[]; hidden: number; folds: boolean } {
  const folds = rows.length > at.from
  if (!folds || open) return { rows, hidden: 0, folds }
  return { rows: rows.slice(0, at.shown), hidden: rows.length - at.shown, folds }
}

// ── trees ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** A node of a tree of agents, tasks or steps. Every field is what is known; nothing is filled in. */
export interface TreeNode {
  key: string
  state?: State
  /** Who or what: an agent, a task. */
  name: string
  /** A qualifier of the name: a model, a role. Gives way first when the row is narrow. */
  detail?: string
  /** What it is doing or was asked to do. */
  note?: string
  /** A figure at the right end: a time, a count. */
  right?: string
  children?: TreeNode[]
}
/** The least room a note is worth showing in beside a detail. */
const NOTE_ROOM = 28
export interface TreeRow { key: string; guide: string; state?: State; name: string; detail: string; note: string; right: string; depth: number }

/**
 * The rows of a tree for a width. The guide lines, the mark and the name always stay; the detail gives way first,
 * then the note, then the figure at the right. Names line up in a column so the notes can be read down the page.
 */
export function treeRows(nodes: TreeNode[], width: number): TreeRow[] {
  const flatRows: Array<{ node: TreeNode; guide: string; depth: number }> = []
  const walk = (list: TreeNode[], lead: string, depth: number) => list.forEach((node, i) => {
    const last = i === list.length - 1
    flatRows.push({ node, guide: depth === 0 ? "" : lead + (last ? "└─ " : "├─ "), depth })
    if (node.children?.length) walk(node.children, depth === 0 ? "" : lead + (last ? "   " : "│  "), depth + 1)
  })
  walk(nodes, "", 0)
  const w = Math.max(12, Math.floor(width))
  const rightW = Math.max(0, ...flatRows.map(r => widthOf(r.node.right ?? "")))
  const headOf = (r: (typeof flatRows)[number], withDetail: boolean) => widthOf(r.guide) + 2 + widthOf(r.node.name) + (withDetail && r.node.detail ? 3 + widthOf(r.node.detail) : 0)
  // what the widest name needs decides what every row keeps, so the columns stay columns
  const full = Math.max(0, ...flatRows.map(r => headOf(r, true))), bare = Math.max(0, ...flatRows.map(r => headOf(r, false)))
  const keepRight = rightW > 0 && bare + 2 + rightW <= w
  const room = w - (keepRight ? rightW + 2 : 0)
  // a note says more than a model's name: the detail stays only while the note still has room to say something
  const keepDetail = full + 2 + NOTE_ROOM <= room || (full <= room && !flatRows.some(r => r.node.note))
  const head = Math.min(keepDetail ? full : bare, room)
  const noteW = Math.max(0, room - head - 2)
  const keepNote = noteW >= 12
  return flatRows.map(({ node, guide, depth }) => {
    const nameRoom = Math.max(4, head - widthOf(guide) - 2)
    const name = fit(node.name, nameRoom)
    const detail = keepDetail && node.detail ? fit(node.detail, Math.max(0, nameRoom - widthOf(name) - 3)) : ""
    return { key: node.key, guide, state: node.state, name, detail: detail.length > 1 ? detail : "", note: keepNote && node.note ? fit(flat(node.note), noteW) : "", right: keepRight ? node.right ?? "" : "", depth }
  })
}
/** The columns a tree row is drawn in: where the note starts and how wide the row is before the figure at the right. */
export function treeColumns(rows: TreeRow[]): { head: number } {
  return { head: Math.max(0, ...rows.map(r => widthOf(r.guide) + 2 + widthOf(r.name) + (r.detail ? 3 + widthOf(r.detail) : 0))) }
}

// ── tables ──────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * Column widths of a table for a width. Every column gets what its widest cell needs when that fits; when it does
 * not, the widest columns give way first, and no column goes below four cells.
 */
export function tableWidths(columns: string[], rows: string[][], width: number, gap = 2): number[] {
  const n = columns.length
  if (!n) return []
  const natural = columns.map((head, i) => Math.max(widthOf(head), ...rows.map(r => widthOf(r[i] ?? "")), 1))
  const room = Math.max(n * 4, Math.floor(width) - gap * (n - 1))
  const widths = [...natural]
  while (widths.reduce((a, b) => a + b, 0) > room) {
    const widest = widths.indexOf(Math.max(...widths))
    if (widths[widest]! <= 4) break
    widths[widest]!--
  }
  return widths
}

/** A cell that is a figure: such a column is set to the right, so the figures can be compared down it. */
// a number with an exponent is a number: a column of learning rates written 7e-4 and 1.1e-3 stood to the left (Experiment 014)
export const numeric = (cell: string) => /^[-+−]?[\d.,]+(?:e[-+]?\d+)?\s*(?:%|s|ms|k|M)?$/i.test(cell.trim())
/** A cell runs over this many lines at most; one that needs more ends in a mark. */
export const CELL_LINES = 6
export interface TableLines { widths: number[]; head: string[]; rule: string; rows: string[][]; /** Some row needed more than one line, so rows are kept apart by an empty one. */ tall: boolean }
/**
 * A table as the lines it is drawn with. A cell that does not fit its column goes on in the next line of its row,
 * so a long path or a long number is read whole and never as a shorter one. A figure that fits is set to the right.
 */
export function tableLines(columns: string[], rows: string[][], width: number, gap = 2): TableLines {
  const widths = tableWidths(columns, rows, width, gap)
  const right = columns.map((_, i) => rows.length > 0 && rows.every(r => !r[i] || numeric(r[i]!)))
  const lay = (cells: string[]): string[] => {
    const wrapped = cells.map((v, i) => {
      if (widthOf(v) <= widths[i]!) return [v]
      const lines = wrapLine(v, widths[i]!)
      return lines.length > CELL_LINES ? [...lines.slice(0, CELL_LINES - 1), fit(lines[CELL_LINES - 1]! + "…", widths[i]!)] : lines
    })
    const height = Math.max(1, ...wrapped.map(x => x.length))
    return Array.from({ length: height }, (_, k) => wrapped.map((lines, i) => {
      const v = fit(lines[k] ?? "", widths[i]!)
      return right[i] && lines.length === 1 ? " ".repeat(Math.max(0, widths[i]! - widthOf(v))) + v : padTo(v, widths[i]!)
    }).join(" ".repeat(gap)))
  }
  const body = rows.map(r => lay(columns.map((_, k) => r[k] ?? "")))
  return { widths, head: lay(columns), rule: widths.map(n => "─".repeat(n)).join(" ".repeat(gap)), rows: body, tall: body.some(r => r.length > 1) }
}

// ── figures ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface Metric { value: string; label: string; tone?: Tone; /** How the figure has moved: drawn small under it. */ trend?: number[] }
/** The most cells a trend under a figure takes. */
export const TREND_CELLS = 16
/** Figures as tiles: as many in a row as fit, every tile of a row as wide as its content. */
export function metricRows(items: Metric[], width: number, gap = 4): Metric[][] {
  const out: Metric[][] = []
  let row: Metric[] = [], used = 0
  for (const m of items) {
    const w = Math.max(widthOf(m.value), widthOf(m.label), m.trend?.length ? Math.min(m.trend.length, TREND_CELLS) : 0)
    if (row.length && used + gap + w > width) { out.push(row); row = []; used = 0 }
    used += (row.length ? gap : 0) + w
    row.push(m)
  }
  if (row.length) out.push(row)
  return out
}

/**
 * How many cells of a bar are filled. A bar is full only when the work is done, and empty only when none is:
 * rounding must not say "finished" one step early or "not begun" one step late.
 */
export function progressCells(done: number, total: number, cells: number): number {
  if (!(total > 0) || !(cells > 0) || !(done > 0)) return 0
  if (done >= total) return cells
  // with a single cell there is no room for "begun": it stays empty until the work is done
  return Math.min(cells - 1, Math.max(1, Math.round((done / total) * cells)))
}

// ── charts ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** A figure as it is written beside a chart: whole numbers whole, others to four significant digits. */
export function figure(value: number, unit = "", digits = 4): string {
  if (!Number.isFinite(value)) return ""
  const abs = Math.abs(value)
  const text = Number.isInteger(value) ? value.toLocaleString("en-US") : abs >= 1e6 || (abs > 0 && abs < 1e-3) ? value.toExponential(Math.max(2, digits - 2)) : String(parseFloat(value.toPrecision(digits)))
  return unit ? `${text}${/^[%°]/.test(unit) ? "" : " "}${unit}` : text
}
/**
 * The top and the bottom of a scale as they are written beside a chart: with as many digits as it takes to tell
 * them apart. Values that differ in their eighth digit must not stand there as the same number twice.
 */
export function scaleEnds(hi: number, lo: number): [string, string] {
  let digits = 4
  while (digits < 15 && hi !== lo && figure(hi, "", digits) === figure(lo, "", digits)) digits++
  return [figure(hi, "", digits), figure(lo, "", digits)]
}

export interface Bar { label: string; value: number }
export interface BarRows { labelW: number; barW: number; valueW: number; rows: Array<{ label: string; cells: number; value: string }> }
/**
 * A bar for each value, all measured from zero so their lengths can be compared. Only the largest value fills the
 * row, a value above zero always shows, and the figure is written beside every bar: the bar is the picture, the
 * figure is the fact. Where there is no room for bars the figures stand alone.
 */
export function barRows(items: Bar[], width: number, unit = ""): BarRows {
  const w = Math.max(8, Math.floor(width))
  const values = items.map(i => figure(Math.max(0, i.value), unit))
  const valueW = Math.max(0, ...values.map(widthOf))
  const labelW = Math.min(Math.max(0, ...items.map(i => widthOf(i.label))), Math.max(4, Math.floor(w * 0.4)))
  const room = w - labelW - valueW - 4
  const barW = room >= 4 ? Math.min(room, 48) : 0
  const top = Math.max(0, ...items.map(i => i.value))
  return { labelW, barW, valueW, rows: items.map((item, i) => {
    const v = Math.max(0, item.value)
    const cells = !barW || !(v > 0) || !(top > 0) ? 0 : v >= top ? barW : Math.max(1, Math.min(barW - 1, Math.round((v / top) * barW)))
    return { label: fit(item.label, labelW), cells, value: values[i]! }
  }) }
}

export interface Series { name: string; values: number[] }
export interface PlotRows {
  /** Each row as runs of dots; `series` says which line a run belongs to, -1 for empty space. */
  rows: Array<Array<{ text: string; series: number }>>
  /** The largest and the smallest value drawn: the top and the bottom of the picture. The scale does not start at zero unless the data does. */
  hi: number; lo: number
  /** How many values the longest line has. */
  points: number
}
const DOT = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]]
/**
 * Lines drawn with Braille dots, two across and four down in every cell. Each value is placed where it is; the
 * points of a line are joined, and when a line has more values than the picture has columns, a column shows
 * everything from the lowest to the highest value that falls in it, so a spike is never averaged away.
 */
export function plotRows(series: Series[], width: number, height: number): PlotRows {
  const cols = Math.max(2, Math.floor(width)), rowsN = Math.max(1, Math.floor(height))
  const all = series.flatMap(s => s.values.filter(Number.isFinite))
  const points = Math.max(0, ...series.map(s => s.values.length))
  let lo = all.length ? Math.min(...all) : 0, hi = all.length ? Math.max(...all) : 0
  const flat = hi === lo
  const W = cols * 2, H = rowsN * 4
  const bits = Array.from({ length: rowsN }, () => new Array<number>(cols).fill(0)), owner = Array.from({ length: rowsN }, () => new Array<number>(cols).fill(-1))
  const dot = (x: number, y: number, s: number) => {
    if (x < 0 || x >= W || y < 0 || y >= H) return
    const r = Math.floor(y / 4), c = Math.floor(x / 2)
    bits[r]![c]! |= DOT[y % 4]![x % 2]!
    if (owner[r]![c] === -1) owner[r]![c] = s
  }
  // a line that never changes sits in the middle; otherwise the largest value is the top row of dots and the smallest the bottom
  const yOf = (v: number) => (flat ? Math.floor(H / 2) : Math.round(((hi - v) / (hi - lo)) * (H - 1)))
  series.forEach((line, s) => {
    const n = line.values.length
    if (!n) return
    const xOf = (i: number) => (points <= 1 ? 0 : Math.round((i * (W - 1)) / (points - 1)))
    let before: { x: number; y: number } | undefined
    line.values.forEach((v, i) => {
      if (!Number.isFinite(v)) { before = undefined; return }
      const at = { x: xOf(i), y: yOf(v) }
      if (!before) dot(at.x, at.y, s)
      else {
        const steps = Math.max(Math.abs(at.x - before.x), Math.abs(at.y - before.y), 1)
        for (let k = 1; k <= steps; k++) dot(Math.round(before.x + ((at.x - before.x) * k) / steps), Math.round(before.y + ((at.y - before.y) * k) / steps), s)
      }
      before = at
    })
  })
  const rows = bits.map((row, r) => {
    const runs: Array<{ text: string; series: number }> = []
    row.forEach((b, c) => {
      const s = b ? owner[r]![c]! : -1, ch = b ? String.fromCodePoint(0x2800 + b) : " "
      const last = runs[runs.length - 1]
      if (last && last.series === s) last.text += ch; else runs.push({ text: ch, series: s })
    })
    return runs
  })
  return { rows, hi, lo, points }
}

const SPARK = "▁▂▃▄▅▆▇█"
/** A row of small columns for a run of values: the shape of a trend in the space of a word. More values than cells: each cell shows the highest of its share. */
export function sparkline(values: number[], width: number): string {
  const v = values.filter(Number.isFinite)
  const w = Math.max(1, Math.floor(width))
  if (!v.length) return ""
  const cells = v.length <= w ? v : Array.from({ length: w }, (_, i) => Math.max(...v.slice(Math.floor((i * v.length) / w), Math.max(Math.floor((i * v.length) / w) + 1, Math.floor(((i + 1) * v.length) / w)))))
  const lo = Math.min(...v), hi = Math.max(...v)
  return cells.map(x => (hi === lo ? SPARK[3] : SPARK[Math.min(7, Math.floor(((x - lo) / (hi - lo)) * 8))])).join("")
}
