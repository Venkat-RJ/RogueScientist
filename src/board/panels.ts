/**
 * What a panel of a board reads: the columns it asks for, the rows it keeps, what it is still waiting for and what
 * was left out of its source. Pure: rows in (src/board/feed.ts), the data of one panel out. The screen draws it
 * (src/ui/kit/), and what the agent is told of its board reads the same.
 */
import { clock, oddText, precise } from "../core/format"
import type { Board, Panel, Where } from "../core/blocks"
import { newStats, tally, type Cell, type ColumnStats, type Row, type Run, type SourceData, type Table } from "./feed"
import { SCORE_FILE } from "../core/name"
import { onlyCounted } from "./score"

/**
 * Every finite number a column holds, in the order the rows were written. A row without one there is passed over:
 * NaN and the infinities are not drawn, and are said in a note on the panel instead (oddNotes).
 */
export const numbers = (t: Table, column: string): number[] => { const out: number[] = []; for (const r of t.rows) { const v = r[column]; if (typeof v === "number" && Number.isFinite(v)) out.push(v) } return out }
/** Which row of its file each held row is, from 1: as the feed counted them, or by their place among the rows read. */
export const linesOf = (t: Table): number[] => t.lines ?? t.rows.map((_, i) => t.total - t.rows.length + i + 1)
/** The rows of a run with the row of the file each is. */
export const rowsOf = (t: Table): Array<{ n: number; row: Row }> => { const at = linesOf(t); return t.rows.map((row, i) => ({ n: at[i]!, row })) }
/**
 * What a column held over everything read of a run: as the feed counted it while reading, the rows a long file no
 * longer holds included, or counted from the rows there are.
 */
export function statsOf(t: Table, column: string): ColumnStats {
  if (t.stats) return t.stats.get(column) ?? newStats()
  const s = newStats(), at = linesOf(t)
  t.rows.forEach((r, i) => { const v = r[column]; if (typeof v === "number") tally(s, v, at[i]!, r) })
  return s
}
/** The columns a panel draws from. */
export const columnsOf = (panel: Panel): string[] => (panel.type === "plot" ? panel.y : panel.type === "runs" ? [panel.metric] : panel.type === "score" ? [panel.column] : panel.type === "squares" ? [panel.x, panel.y] : panel.type === "heatmap" || panel.type === "bars" ? [panel.value] : panel.type === "images" ? [] : panel.items.flatMap(i => (i.column ? [i.column] : [])))
/** The column a panel splits its rows into runs by, and the values it keeps rows by, when it says. */
export const byOf = (panel: Panel): string | undefined => (panel.type === "plot" || panel.type === "runs" || panel.type === "metrics" || panel.type === "bars" ? panel.by : undefined)
export const whereOf = (panel: Panel): Where | undefined => (panel.type === "plot" || panel.type === "runs" || panel.type === "metrics" || panel.type === "bars" ? panel.where : undefined)
/** What a panel shows, in a few words. */
export const kindOf = (p: Panel) => (p.type === "plot" ? (p.by ? `a line for each ${p.by}` : "lines") :p.type === "runs" ? `a row for each ${p.by ?? "run"}` : p.type === "score" ? "score over time" : p.type === "squares" ? "squares drawn to scale" : p.type === "heatmap" ? "a cell for each pair of settings" : p.type === "images" ? "pictures" : p.type === "bars" ? `a bar for each ${p.by ?? "run"}` : "figures")
const quoted = (names: string[]) => names.map(n => `"${n}"`).join(", ")
/** The rows a `where` keeps, in words: "size 1,000,000 and method loop or numpy". */
export const whereWords = (where: Where): string => Object.entries(where).map(([c, v]) => `${c} ${(Array.isArray(v) ? v : [v]).map(x => (typeof x === "number" ? precise(x) : x)).join(" or ")}`).join(" and ")
/**
 * What a panel says instead of a picture while there is nothing to draw: the source cannot be read, no file is
 * there yet, or no row has a number in a column the panel needs. Undefined when there is something to draw. `warn`:
 * the sentence is a warning, drawn in that colour: the source cannot be read, or every number is NaN or infinite.
 */
export function waitingOf(panel: Panel, data: SourceData): { text: string; warn: boolean } | undefined {
  if (data.error) return { text: data.error, warn: true }
  const say = (text: string) => ({ text, warn: false })
  if (panel.type === "images") return data.pictures?.length ? undefined : say(/[*?]/.test(panel.source) ? `Waiting for pictures: nothing matches ${panel.source} yet.` : `Waiting for ${panel.source}: the picture is not there yet.`)
  const rows = data.runs.reduce((n, r) => n + r.table.total, 0)
  // a panel that keeps only some rows: the file is there, and none of its rows is one of those yet
  if (data.only && !rows) return say(data.only.of ? `Waiting for rows with ${data.only.what}: none of the ${precise(data.only.of)} ${data.only.of === 1 ? "row" : "rows"} read has ${Object.keys(whereOf(panel) ?? {}).length > 1 ? "those values" : "that value"} yet.` : `Waiting for rows with ${data.only.what}: the files have no rows yet.`)
  if (!data.runs.length) return say(/[*?]/.test(panel.source) ? `Waiting for files: nothing matches ${panel.source} yet.` : `Waiting for ${panel.source}: the file is not there yet.`)
  const needed = columnsOf(panel)
  if (!needed.length) return undefined
  if (panel.type === "squares" ? needed.every(c => data.runs.some(r => numbers(r.table, c).length > 0)) : needed.some(c => data.runs.some(r => numbers(r.table, c).length > 0))) return undefined
  if (!rows) return say(`Waiting for rows: ${data.runs.length === 1 ? "the file has" : "the files have"} none yet.`)
  // numbers that are all NaN or infinite: a run that diverged at once has nothing to draw, and that is not "no numbers"
  const odd = oddNotes(data, needed, panel.type === "plot" ? (panel.best ? null : panel.x) : panel.type === "score" ? null : undefined)
  if (odd.length) return { text: `Nothing to draw yet: ${odd.join("; ")}.`, warn: true }
  const have = [...new Set(data.runs.flatMap(r => r.table.columns))]
  return say(`No numbers in ${needed.length === 1 ? "column" : "columns"} ${quoted(needed)} yet. Columns there: ${have.length ? have.slice(0, 8).join(", ") + (have.length > 8 ? ", …" : "") : "none"}.`)
}
/** What a panel says instead of a picture, in words: see waitingOf. */
export const waiting = (panel: Panel, data: SourceData): string | undefined => waitingOf(panel, data)?.text
/** Whether a cell holds a value a `where` names: a file may write 1000000 where the board wrote "1000000", and that is one value. */
const sameCell = (a: Cell | undefined, b: Cell) => a !== undefined && (a === b || String(a) === String(b))
const cellText = (v: Cell) => (typeof v === "number" ? precise(v) : v)
/** What each panel read of each source, while the source is the same: a board is drawn, measured and saved from the same reading. */
const panelCache = new WeakMap<SourceData, WeakMap<Panel, SourceData>>()
/**
 * The rows one panel draws from a source. Of the score file only the attempts that count (onlyCounted): a plot of it
 * drew a row taken back as the best where the judge named another. Then only the rows its "where" keeps, and with
 * "by" a run for each value of that column, named by the value: a benchmark that writes every measurement to one
 * file is drawn as a line, a row or a bar for each method. Everything that reads a panel's rows reads them through
 * this (the pane, what is saved for the agent, the checks of a board handed over), so that they agree.
 */
export function panelData(panel: Panel, data: SourceData): SourceData {
  let cached = panelCache.get(data)?.get(panel)
  if (cached) return cached
  cached = splitData(panel, panel.source === SCORE_FILE && panel.type !== "score" && panel.type !== "images" ? onlyCounted(data) : data)
  if (!panelCache.has(data)) panelCache.set(data, new WeakMap())
  panelCache.get(data)!.set(panel, cached)
  return cached
}
function splitData(panel: Panel, d: SourceData): SourceData {
  const where = whereOf(panel), by = byOf(panel), keys = where ? Object.entries(where) : []
  if ((!keys.length && !by) || d.error || d.pictures) return d
  const groups: Array<{ run: Run; value?: Cell; rows: Row[]; lines: number[] }> = []
  const needed = columnsOf(panel)
  let of = 0, without = 0
  // The values of the column the rows are split by that "where" does not name, where it names some: a board that
  // listed four paths went on drawing those four when thirteen had rows, the best of them not among the four (the
  // ShareChat run, 2026-12-10). Said under the panel, so the person and the agent read that it is a part.
  const others = by && keys.some(([c]) => c === by) ? keys.filter(([c]) => c !== by) : undefined
  const unnamed = new Set<string>()
  for (const r of d.runs) {
    const t = r.table, at = linesOf(t), mine = new Map<string, (typeof groups)[number]>()
    of += t.total
    t.rows.forEach((row, i) => {
      if (!keys.every(([c, v]) => (Array.isArray(v) ? v : [v]).some(x => sameCell(row[c], x)))) {
        if (others && row[by!] !== undefined && others.every(([c, v]) => (Array.isArray(v) ? v : [v]).some(x => sameCell(row[c], x))) && needed.some(c => typeof row[c] === "number")) unnamed.add(cellText(row[by!]!))
        return
      }
      const value = by ? row[by] : undefined
      // a row with nothing in the column it is split by belongs to no line: said when it had something to draw
      if (by && value === undefined) { if (needed.some(c => typeof row[c] === "number")) without++; return }
      const key = value === undefined ? "" : String(value)
      let g = mine.get(key)
      if (!g) mine.set(key, (g = { run: r, value, rows: [], lines: [] }))
      g.rows.push(row); g.lines.push(at[i]!)
    })
    // numbers in order, as a scale reads them; words in the order they first came
    const values = settingValues([...mine.values()].flatMap(g => (g.value === undefined ? [] : [g.value])))
    groups.push(...(by ? values.map(v => mine.get(String(v))!) : [...mine.values()]))
  }
  // a value found in two runs is named with its run: two files of one benchmark that each time the same methods
  const twice = by && d.runs.length > 1 && new Set(groups.map(g => String(g.value))).size < groups.length
  const runs: Run[] = groups.map(g => ({
    name: g.value === undefined ? g.run.name : twice ? `${g.run.name} · ${cellText(g.value)}` : cellText(g.value),
    paths: g.run.paths,
    table: { columns: g.run.table.columns, rows: g.rows, lines: g.lines, total: g.rows.length, cut: g.run.table.cut, mtime: g.run.table.mtime, files: g.run.table.files },
  }))
  const notes = [...readNotes(d)]
  if (without) notes.push(`${precise(without)} ${without === 1 ? "row has" : "rows have"} no ${by} and ${without === 1 ? "is" : "are"} left out`)
  if (unnamed.size) { const names = [...unnamed]; notes.push(`${precise(names.length)} other ${names.length === 1 ? `value of ${by} has` : `values of ${by} have`} rows here and ${names.length === 1 ? "is" : "are"} not drawn: ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${precise(names.length - 3)} more` : ""}`) }
  return { ...d, runs, notes, only: keys.length ? { what: whereWords(where!), of } : undefined }
}
export const panelTitle = (panel: Panel) => panel.title ?? (panel.type === "runs" ? "Runs" : panel.type === "metrics" ? "Figures" : panel.type === "score" ? panel.column : panel.type === "squares" ? "Layout" : panel.type === "heatmap" ? `${panel.value} by ${panel.y} and ${panel.x}` : panel.type === "images" ? "Pictures" : panel.type === "bars" ? `${panel.value} by ${panel.by ?? "run"}` : panel.y.join(", "))
/** Every source a board reads, each once. */
export const sourcesOf = (board: Board) => [...new Set(board.panels.map(p => p.source))]
/**
 * Whether numbers are times, and of what: seconds since 1970 (1000 to make them thousandths), thousandths of a second
 * since 1970 (1), or neither (0). Read the same way along the bottom of a chart and wherever a row is named by them.
 */
export const timeUnit = (xs: Array<Cell | undefined>): number => (!xs.length ? 0 : xs.every(v => typeof v === "number" && v >= 1e9 && v < 1e11) ? 1000 : xs.every(v => typeof v === "number" && v >= 1e12 && v < 1e14) ? 1 : 0)
/** Columns whose name says they count steps: where a row stands, said the way the person reads it. */
const STEP_COLUMNS = ["step", "epoch", "iteration", "iter", "trial", "round"]
/**
 * Where row `n` of a run stands: by the column `by` names, by a column that counts steps when `by` is not given, or
 * by its row of the file when it is null or the row says nothing there. A time is a clock, as it is along the bottom
 * of a chart: "from 10:02:00" and not "from time 1,764,928,920".
 */
function whereIs(t: Table, n: number, by?: string | null): string {
  const i = linesOf(t).indexOf(n), row = i >= 0 ? t.rows[i] : undefined
  const column = by === null ? undefined : by ?? t.columns.find(c => STEP_COLUMNS.includes(c.toLowerCase()))
  const v = row && column ? row[column] : undefined
  if (typeof v === "number" && Number.isFinite(v)) { const unit = timeUnit(numbers(t, column!)); return unit ? clock(v * unit, 0) : `${column} ${precise(v)}` }
  if (typeof v === "string") { const at = placeOf(v); return at !== undefined ? clock(at, 0) : `${column} ${v}` }
  return `row ${precise(n)}`
}
/**
 * What a source holds in these columns that is not a finite number, one note for each run (three at most, then how
 * many more): which column, from which step or row, and in how many rows. A run that diverged writes NaN or
 * Infinity, and drawn from its finite values alone it would look as if it had stopped on its last good value.
 * `by` names the column that says where a row stands (null: by its row of the file).
 */
export function oddNotes(data: SourceData, columns: string[], by?: string | null): string[] {
  const out: string[] = []
  for (const column of [...new Set(columns)]) {
    const found = data.runs.flatMap(r => { const s = statsOf(r.table, column); return s.bad ? [{ r, s }] : [] })
    for (const { r, s } of found.slice(0, 3)) {
      const kinds = s.kinds.length ? s.kinds.map(oddText).join(" or ") : "non-finite", rows = `${precise(s.bad)} ${s.bad === 1 ? "row" : "rows"}`
      const where = s.badAt === undefined ? undefined : whereIs(r.table, s.badAt, by)
      // every number from the first bad one to the last is bad: it diverged there and never came back
      const ended = s.last !== undefined && !Number.isFinite(s.last), stretch = s.before !== undefined && s.bad === s.count - s.before
      const text = !where ? `${column} is ${kinds} in ${rows}` : ended && stretch ? `${column} is ${kinds} from ${where}, ${rows}` : s.bad === 1 ? `${column} is ${kinds} in 1 row, at ${where}` : `${column} is ${kinds} in ${rows}, the first at ${where}${ended ? ", and in the last row" : ""}`
      out.push(data.runs.length > 1 ? `${r.name}: ${text}` : text)
    }
    if (found.length > 3) out.push(`${found.length - 3} more runs have a ${column} that is NaN or infinite`)
  }
  return out
}
/**
 * What was not read of a source, or left out of it for one panel: the first files of runs made of more files than a
 * source reads, and what the panel's own reading of the rows left out (panelData). A chart of a run that does not
 * begin where the run began would otherwise be taken for the whole run.
 */
export function readNotes(data: SourceData): string[] {
  const out: string[] = []
  const short = data.runs.filter(r => r.left), files = short.reduce((n, r) => n + r.left!, 0)
  if (files) out.push(`the first ${files === 1 ? "file" : `${precise(files)} files`} of ${short.length === 1 ? (data.runs.length === 1 ? "the run" : `the run ${short[0]!.name}`) : `${precise(short.length)} runs`} ${files === 1 ? "is" : "are"} not read: a run is read from its last files by name`)
  return [...out, ...(data.notes ?? [])]
}
/** The values a setting takes, in order: as numbers when they all are, otherwise as they first appear. */
export function settingValues(cells: Cell[]): Cell[] {
  const seen = new Map<string, Cell>()
  for (const v of cells) if (!seen.has(String(v))) seen.set(String(v), v)
  const all = [...seen.values()]
  return all.every(v => typeof v === "number") ? (all as number[]).sort((a, b) => a - b) : all
}
/** What an x column says, as a number to place a value by: a finite number as it is, a date with a time as its moment. */
export const placeOf = (v: Cell | undefined): number | undefined => {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined
  if (typeof v !== "string" || !/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d/.test(v)) return undefined
  const t = Date.parse(v)
  return Number.isFinite(t) ? t : undefined
}
