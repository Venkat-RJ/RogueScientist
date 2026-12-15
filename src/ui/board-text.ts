/**
 * The board as its agent reads it: board.txt, what each panel shows as it is drawn and how the board fits the pane
 * the person has (src/board/seen.ts holds what was drawn).
 */
import type { SourceData } from "../board/feed"
import { kindOf, panelData, panelTitle, sourcesOf, waitingOf, whereOf, whereWords } from "../board/panels"
import { layoutProblems, tooShort, type BoardFacts } from "../board/seen"
import type { Board } from "../core/blocks"
import { clock, precise, written } from "../core/format"
import { barsView, heatmapView, imagesView, squaresView } from "./kit/cells"
import { scoreView } from "./kit/score-view"
import { metricsNotes, metricsView, metricsWarnings, runsView } from "./kit/runs"
import { plotView, type PlotAsk, type PlotView } from "./kit/plot"
import { tableLines } from "./kit/layout"
import { openPicture } from "./kit/pictures"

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
