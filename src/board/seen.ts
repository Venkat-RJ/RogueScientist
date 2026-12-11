/**
 * What a board looks like, for the agent that described it. An agent hands a board over as a description and
 * never sees the pane it is drawn in: it cannot tell that eight panels left every chart five rows tall, or that
 * one far value flattened a scale. So whenever a board is drawn, Rogue Scientist saves what is on it where the agent can
 * open it: `board.txt`, which says in words what each panel shows and how the board fits the pane the person
 * has, and a picture of every panel that is a picture (`panel-N.png`).
 *
 * The board pane fills this in (it alone knows the size of the pane and what the terminal shows); what is said
 * to the agent after its turn reads it. Pure but for the map that holds the latest of each conversation.
 */
import type { Board, Panel } from "../ui/kit/blocks"
import { barsView, clock, heatmapView, imagesView, kindOf, metricsNotes, metricsView, metricsWarnings, panelData, panelTitle, plotView, precise, runsView, scoreView, sourcesOf, squaresView, waitingOf, whereOf, whereWords, written, type PlotAsk, type PlotView } from "../ui/kit/board"
import { openPicture } from "../ui/kit/pictures"
import { tableLines } from "../ui/kit/layout"
import type { SourceData } from "./feed"

export interface BoardFacts {
  /** Which board: the reply it came in, or "score" for the score file alone. */
  item: string
  /** The pane the person has, in characters. */
  cols: number; rows: number
  /** How many rows the whole board takes. */
  tall: number
  /** How many rows each panel that is a picture was given, by its place on the board (from 1). */
  pictures: Array<{ panel: number; rows: number }>
  panels: number
  /** How many of them are plots and tables of runs: those are what one source with a * can make fewer of. */
  merge?: number
  /** How many rows the board takes besides its charts and pictures, and how many of those there are. */
  fixed?: number; drawings?: number
  /** How each images panel was drawn, by its place on the board: how many pictures across and down, and how large each is, in characters. */
  images?: Array<{ panel: number; across: number; down: number; cols: number; rows: number }>
  /** Where the description and the pictures are saved. */
  dir: string
  at: number
}
/** The latest of each conversation whose board is in a pane. */
export const boardFacts = new Map<string, BoardFacts>()

/** A picture fewer rows tall than this shows a trend and little else. */
export const SMALL_PICTURE = 8
/** The rows a chart alone on a board takes besides itself: the row above its card, its heading, what is written along its bottom, its legend, and the line under the board. */
const ONE_CHART = 5

/**
 * Whether the pane is too short for any chart to be read, however few panels the board had. Only the person can
 * change that: told to make its board fit such a pane, Codex took two more turns, dropped the panel the person had
 * asked for and put two measures of different units on one scale (Experiment 015).
 */
export const tooShort = (f: Pick<BoardFacts, "rows" | "pictures">) => f.pictures.length > 0 && Math.max(1, f.rows - 1) - ONE_CHART < SMALL_PICTURE

/** Whether one source with a * would draw in one panel what the board draws in several: one column, plotted from different files. */
function mergeable(board: Board): boolean {
  const from = new Map<string, Set<string>>()
  for (const p of board.panels) {
    const columns = p.type === "plot" ? p.y : p.type === "runs" ? [p.metric] : []
    for (const c of columns) from.set(`${p.type}:${c}`, (from.get(`${p.type}:${c}`) ?? new Set()).add(p.source))
  }
  return [...from.values()].some(s => s.size >= 2)
}

/** What about the way a board fits its pane makes it hard to read, said to the agent. Empty when it reads well, or when only the person can change it. */
export function layoutProblems(f: BoardFacts, board?: Board): string[] {
  const out: string[] = []
  // a board of one panel that does not fit is a small screen, and a pane too short for any chart is one too: the agent cannot change either
  if (f.panels < 2 || tooShort(f)) return out
  const room = Math.max(1, f.rows - 1)
  // A board taller than its pane is not by itself hard to read: the person asked to see all of it, and scrolls. Told
  // that it was, Codex cut a sweep down (Experiment 008) and later drew its charts into one picture (Experiment 011).
  // What is hard to read is a chart pressed too small, which happens only in a short pane; its height is then said.
  const small = f.pictures.filter(p => p.rows < SMALL_PICTURE)
  if (!small.length) return out
  if (f.tall > room) out.push(`The board is ${f.tall} rows tall and the pane the person has shows ${room}: they have to scroll to see ${f.tall - room === 1 ? "the last row" : `the lower ${f.tall - room} rows`}.`)
  out.push(`${small.length === 1 ? `The picture of panel ${small[0]!.panel} is` : `The pictures of panels ${small.map(p => p.panel).join(", ")} are`} only ${[...new Set(small.map(p => p.rows))].join(" or ")} rows tall: too small to read more than a trend from.`)
  // what to do about it, and what not: told only to fit, Codex once cut a sweep of 96 pairs down to the 20 around
  // the best, and the person lost the view they had asked for (Experiment 008)
  // what fits, in numbers: without them Codex read Rogue Scientist's code to find out how a pane is shared (Experiment 011)
  const n = f.drawings ?? 0, fit = f.fixed === undefined ? undefined : Math.max(0, Math.floor((room - f.fixed) / SMALL_PICTURE))
  out.push([
    `A board of ${f.panels} ${f.panels === 1 ? "panel" : "panels"} in a pane of ${f.cols} by ${f.rows} characters: fewer panels read better.`,
    fit === undefined || !n ? "" : f.fixed! >= room ? `Its other panels, with the headings and labels of its charts, take ${f.fixed} rows by themselves, more than the pane shows.`
      : `A chart or a set of pictures needs ${SMALL_PICTURE} rows to be read; beside the rest of the board (${f.fixed} rows) this pane has room for ${fit === 0 ? "none" : fit} of the ${n} it has.`,
    board && mergeable(board) ? "One source with a * gives one plot a line for each file, every run drawn, and one runs panel a row for each." : "",
    "Leave out nothing the person asked to see: a panel that repeats another can go, and what is long can be scrolled to. Never put quantities of different units on one scale to save a panel.",
  ].filter(Boolean).join(" "))
  return out
}

function chartLines(v: PlotView, log: boolean): string[] {
  const all = v.lines.flatMap(l => (l.every ? [...l.values, ...l.every] : l.values)).filter(Number.isFinite)
  const lo = v.range?.lo ?? (all.length ? Math.min(...all) : 0), hi = v.range?.hi ?? (all.length ? Math.max(...all) : 0)
  const out = [`  scale: ${precise(lo)} to ${precise(hi)}${log ? ", by powers of ten" : ""}`]
  if (v.marks.length) out.push(`  along the bottom${v.x ? ` (${v.x})` : ""}: ${v.marks[0]!.label} to ${v.marks[v.marks.length - 1]!.label}${v.xlog ? `, by powers of ten (marked at ${v.marks.map(m => m.label).join(", ")})` : ""}`)
  for (const l of v.lines) out.push(`  line ${l.name}: ${precise(l.values.length)} ${l.values.length === 1 ? "point" : "points"} drawn, ends at ${precise(l.last)}${l.every ? `, with ${precise(l.every.length)} ${l.every.length === 1 ? "value" : "values"} as dots` : ""}`)
  if (v.others?.length) out.push(`  in grey under them, not named on the board: ${v.others.map(l => `${l.name} ends at ${precise(l.last)}`).join(", ")}`)
  for (const n of v.notes) out.push(`  note under it: ${n}`)
  return out
}

/**
 * The board in words, as it is drawn. Every figure is the one on the board; nothing is worked out for this text
 * that the board does not show.
 */
export function boardText(board: Board, data: (source: string) => SourceData, f: Omit<BoardFacts, "dir" | "at" | "item">, now: number, ask: PlotAsk = {}): string {
  const room = Math.max(1, f.rows - 1)
  // the time on the clock, so that the agent can tell what this was drawn from: a file it wrote after it is not in it
  const lines = [
    `Board${board.title ? ` "${board.title}"` : ""} as Rogue Scientist drew it at ${clock(now, 0)}, in a pane of ${f.cols} by ${f.rows} characters.`,
    f.tall > room ? `It is ${f.tall} rows tall and ${room} are shown: the person has to scroll for the rest.` : `It is ${f.tall} rows tall and all of it is shown.`,
  ]
  // the panels below are counted as they are drawn: one that was left out has no number here
  for (const l of board.left ?? []) lines.push("", `Not drawn, left out of the board: ${l.why} (its place in the list you wrote). The panels below are numbered without it.`)
  board.panels.forEach((p, i) => {
    const d = panelData(p, data(p.source)), picture = f.pictures.find(x => x.panel === i + 1), where = whereOf(p)
    lines.push("", `Panel ${i + 1}: ${panelTitle(p)} (${kindOf(p)}, from ${p.source}${where ? `, only the rows with ${whereWords(where)}` : ""})${picture ? `, ${picture.rows} rows tall, picture panel-${i + 1}.png` : ""}`)
    const why = waitingOf(p, d)
    if (why) { lines.push(`  nothing is drawn${why.warn ? ", and it is drawn as a warning" : ""}: ${why.text}`); return }
    if (p.type === "metrics") {
      for (const m of metricsView(p, d)) lines.push(`  ${m.label}: ${m.value}`)
      // a column that went NaN is said under the figures as it is on the board, or a NaN figure would read as a typo
      for (const n of [...metricsWarnings(p, d), ...metricsNotes(p, d)]) lines.push(`  note under it: ${n}`)
    }
    else if (p.type === "bars") {
      const v = barsView(p, d)
      lines.push(`  each bar is the ${v.what} of its ${p.by ?? "run"}, drawn from ${v.base ? precise(v.base) : "zero"}; the longest stands for ${precise(v.hi)}${p.goal ? `, ${p.goal === "min" ? "lower" : "higher"} is better and the best is marked` : ""}`)
      for (const b of v.bars) lines.push(`    ${b.name}: ${b.text || "no value"}${b.best ? "   (marked as the best)" : ""}`)
      for (const n of v.notes) lines.push(`  note under it: ${n}`)
    }
    else if (p.type === "runs") {
      const v = runsView(p, d, now, Math.max(20, f.cols - 4)), t = tableLines(v.columns, v.rows, Math.max(20, f.cols - 4))
      lines.push(...t.head.map(l => `  ${l}`), ...t.rows.flatMap((r, k) => r.map(l => `  ${l}${k === v.best ? "   (marked as the best)" : ""}`)))
      for (const n of v.notes) lines.push(`  note under it: ${n}`)
    } else if (p.type === "score") {
      const v = scoreView(p, d, ask)
      lines.push(`  beside the heading: ${v.verdict}`, ...v.figures.map(m => `  ${m.label}: ${m.value}`))
      if (v.baseline !== undefined) lines.push("  the baseline is drawn as a level across the chart")
      lines.push(...chartLines(v.plot, v.plot.log))
      if (v.attempts.length) lines.push("  under the chart, the latest attempts and the best one:", ...v.attempts.map(t => `    ${t.best ? "best " : ""}row ${precise(t.n)}: ${t.score}${t.note ? `, ${t.note}` : ""}`))
    } else if (p.type === "heatmap") {
      // the table is as wide as its values: the agent reads a file, and a value broken over two lines reads as two (Experiment 008)
      const v = heatmapView(p, d), cols = [`${p.y} \\ ${p.x}`, ...v.xs]
      const t = tableLines(cols, v.ys.map((y, r) => [y, ...v.texts[r]!.map((text, k) => (v.best?.row === r && v.best.col === k ? `${text} *` : text || "not run"))]), 10_000)
      lines.push(`  ${v.ys.length} values of ${p.y} down, ${v.xs.length} of ${p.x} across; each cell is the ${p.goal === "min" ? "lowest" : "highest"} ${p.value} of its pair, the best marked *`)
      lines.push(...t.head.map(l => `  ${l}`), ...t.rows.flatMap(r => r.map(l => `  ${l}`)))
      if (v.best) lines.push(`  best: ${precise(v.best.value)} at ${p.y} ${v.ys[v.best.row]}, ${p.x} ${v.xs[v.best.col]}`)
      // without this an agent rounds its file to make the values fit, and the best under the map loses its digits (Experiment 008)
      lines.push("  in the pane each value is written with as many digits as its cell has room for, and the best whole under the map: the values in the file need no rounding")
      for (const n of v.notes) lines.push(`  note under it: ${n}`)
    } else if (p.type === "images") {
      // the pictures are the agent's own files: it is told which are shown, and can open them itself
      const v = imagesView(p, d), drawn = f.images?.find(x => x.panel === i + 1)
      lines.push(`  ${precise(v.files.length)} ${v.files.length === 1 ? "picture" : "pictures"}, ${p.pick === "spread" ? "chosen evenly from all of them by name, the first and the last among them" : "the last by name"}, oldest first, each with its name under it:`)
      if (drawn) lines.push(`  drawn ${precise(drawn.across)} across and ${precise(drawn.down)} down, each ${precise(drawn.cols)} characters wide and ${precise(drawn.rows)} rows tall`)
      for (const [k, file] of v.files.entries()) {
        const o = openPicture(file.abs, file.mtime, file.size)
        lines.push(`    ${file.rel}: ${"error" in o ? o.error : `${precise(o.source.width)} by ${precise(o.source.height)} pixels`}, written ${written(file.mtime, now) || "just now"}${k === v.newest ? " (the newest, marked)" : ""}`)
      }
      for (const n of v.notes) lines.push(`  note under it: ${n}`)
    } else if (p.type === "squares") {
      const v = squaresView(p, d)
      lines.push(`  ${precise(v.squares.length)} squares, ${precise(v.squares.length - v.turned)} straight and ${precise(v.turned)} turned`, `  side of the square around them: ${precise(v.box.side)}`, `  they cover ${precise(Number((v.covered * 100).toPrecision(6)))} % of it`)
      for (const n of v.notes) lines.push(`  note under it: ${n}`)
    } else {
      const v = plotView(p, d, ask)
      lines.push(`  beside the heading: ${[p.best ? "the best so far as a line, values as dots" : "", v.smooth ? `smoothed ${v.smooth}` : "", `${precise(v.count)} values`].filter(Boolean).join(", ")}`, ...chartLines(v, v.log))
    }
  })
  // which files the board was drawn from, and when each was last written: one written after the clock above is not in it
  const runs = sourcesOf(board).flatMap(s => data(s).runs.map(r => ({ s, r })))
  const seen = new Set<string>(), files: string[] = []
  for (const { s, r } of runs) {
    const key = r.paths?.join("\n") ?? `${s}\n${r.name}`
    if (seen.has(key)) continue
    seen.add(key)
    files.push(`  ${r.paths?.length === 1 ? r.paths[0] : `${s}: ${r.name}${r.paths && r.paths.length > 1 ? ` (${precise(r.paths.length)} files, the newest)` : ""}`}: ${precise(r.table.total)} ${r.table.total === 1 ? "row" : "rows"}, last written at ${r.table.mtime ? clock(r.table.mtime, now - r.table.mtime) : "an unknown time"}`)
  }
  if (files.length) lines.push("", "Files read, and when each was last written:", ...files.slice(0, 24), ...(files.length > 24 ? [`  and ${precise(files.length - 24)} more`] : []))
  const faults = layoutProblems({ ...f, dir: "", at: 0, item: "" }, board)
  if (tooShort(f)) lines.push("", `The pane is ${f.rows} rows tall: too short for any chart to be read, however few panels the board has. Only the person can make it taller, so change nothing on the board for that.`)
  else if (faults.length) lines.push("", "What makes it hard to read:", ...faults.map(x => `- ${x}`))
  return lines.join("\n") + "\n"
}
