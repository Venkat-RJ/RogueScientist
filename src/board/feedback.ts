/**
 * Telling an agent what of its board could not be drawn. An agent hands over a board as a description and never
 * sees the picture, so a source that matches no file, or a column its program does not write, would stay wrong
 * for as long as the conversation lasts: the person would read "no numbers in column loss" and the agent would
 * not know. When the turn that handed a board over has ended, Rogue Scientist looks at the files once and says what is
 * missing, with what is there instead, so the agent can put it right.
 *
 * Pure but for `dataFiles`, which lists file names under the conversation's directory and reads none of them.
 */
import { relative, sep } from "node:path"
import { blockLimitsText, panelNumber, parseBlock, type Board, type Panel } from "../core/blocks"
import { byOf, columnsOf, kindOf, numbers, panelData, panelTitle, statsOf, whereOf, whereWords } from "./panels"
import { precise } from "../core/format"
import type { SourceData } from "./feed"

/** How a message of this kind begins. An agent's reply to it is an answer to Rogue Scientist, not a new request of the person. */
export const FEEDBACK_OPENING = "Rogue Scientist could not draw"
/** How a message begins that is only about a board that was drawn and is hard to read. */
export const FEEDBACK_LAYOUT = "Rogue Scientist drew the board"
/** What an agent is told once, when it starts, about looking at its own board. */
export const seenHint = (dir: string) => `You do not see the board, but you can look at what the person sees. A few seconds after a board is drawn, and again when its files change, Rogue Scientist saves it in ${dir}: board.txt says what each panel shows, how many rows it was given and whether the person has to scroll, and panel-N.png is the picture of panel N (charts and layouts). They are ordinary files, written over each time. Open them after you hand a board over or first write the score file, and whenever you want to check that a chart shows what you mean it to.`

export interface Problem {
  /** Which panel, counted from 1. */
  panel: number
  /** `empty`: nothing to read yet. `column`: there are rows, and what the panel asks for is not in them. `read`: the source could not be read. */
  kind: "empty" | "column" | "read" | "left"
  text: string
}

const quoted = (names: string[]) => names.map(n => `"${n}"`).join(", ")
const there = (data: SourceData) => { const all = [...new Set(data.runs.flatMap(r => r.table.columns))]; return all.length ? all.slice(0, 16).join(", ") + (all.length > 16 ? ", and more" : "") : "none" }

/**
 * What of a board cannot be drawn from what its files hold now. A panel that only has nothing to read yet is a
 * problem when the work has been done (`worked`): before that, a file that is not there is simply not there yet.
 */
export function boardProblems(board: Board, data: (source: string) => SourceData, worked: boolean): Problem[] {
  const out: Problem[] = []
  // a panel that could not be read at all was left out, and the others drawn: it is named by the place it had in the list
  for (const l of board.left ?? []) out.push({ panel: l.panel, kind: "left", text: `Panel ${l.panel} was left out, and the other panels are drawn: ${l.why.replace(/^panel \d+: /, "")}.` })
  board.panels.forEach((p, index) => {
    const i = panelNumber(board, index) - 1
    const d = data(p.source), title = panelTitle(p), kind = kindOf(p)
    // a panel named after what it is ("Figures") is not said twice
    const what = `Panel ${i + 1} (${title}${title.toLowerCase() === kind ? "" : `, ${kind}`}, from ${p.source})`
    if (d.error) { out.push({ panel: i + 1, kind: "read", text: `${what}: ${d.error}` }); return }
    if (p.type === "images") { if (worked && !d.pictures?.length) out.push({ panel: i + 1, kind: "empty", text: `${what}: no picture matches that source.` }); return }
    const rows = d.runs.reduce((n, r) => n + r.table.rows.length, 0)
    if (!rows) {
      if (worked) out.push({ panel: i + 1, kind: "empty", text: `${what}: ${d.runs.length ? "the files it names hold no rows" : "no file matches that source"}.` })
      return
    }
    // a column a panel draws from has to hold numbers in some run; one it only shows or writes along the bottom has to be there
    const asked = columnsOf(p)
    // a column that holds numbers, all of them NaN or infinite, is a run that diverged, not a column that is missing
    const drawable = (c: string) => d.runs.some(r => numbers(r.table, c).length), written = (c: string) => d.runs.some(r => statsOf(r.table, c).count > 0)
    const without = asked.filter(c => !drawable(c) && !written(c)), odd = asked.filter(c => !drawable(c) && written(c))
    // the columns a panel splits its rows by and keeps them by have to be there as well: a "by" that names no column
    // would draw one line, and a "where" that names none would wait for ever
    const by = byOf(p), where = whereOf(p)
    const shown = [...(p.type === "runs" ? p.show : p.type === "score" ? [p.x, p.note].filter((c): c is string => !!c) : p.type === "plot" && p.x ? [p.x] : p.type === "squares" && p.angle ? [p.angle] : p.type === "heatmap" ? [p.x, p.y] : []), ...(by ? [by] : []), ...Object.keys(where ?? {})]
    const absent = [...new Set(shown)].filter(c => !d.runs.some(r => r.table.columns.includes(c)))
    // every column it keeps rows by is there, and no row holds the values it names: what values there are instead.
    // Only once the work is done: a benchmark still on its small sizes has not reached the size a panel is about
    const unmatched = worked && where && !absent.some(c => c in where) && !panelData(p, d).runs.length
      ? `no row has ${whereWords(where)}: ${Object.keys(where).map(c => { const vs = [...new Set(d.runs.flatMap(r => r.table.rows.flatMap(row => (row[c] === undefined ? [] : [typeof row[c] === "number" ? precise(row[c] as number) : String(row[c])]))))]; return `${c} holds ${vs.slice(0, 8).join(", ")}${vs.length > 8 ? ", and more" : ""}` }).join("; ")}`
      : ""
    if (!without.length && !odd.length && !absent.length && !unmatched) return
    const parts = [
      without.length ? `no numbers in ${without.length === 1 ? "column" : "columns"} ${quoted(without)}` : "",
      odd.length ? `${odd.length === 1 ? "column" : "columns"} ${quoted(odd)} ${odd.length === 1 ? "is" : "are"} NaN or infinite in every row that has a number there, so nothing of ${odd.length === 1 ? "it" : "them"} can be drawn` : "",
      absent.length ? `${absent.length === 1 ? "column" : "columns"} ${quoted(absent)} ${absent.length === 1 ? "is" : "are"} in no row` : "",
      unmatched,
    ].filter(Boolean)
    out.push({ panel: i + 1, kind: "column", text: `${what}: ${parts.join(", and ")}. Columns there: ${there(d)}.` })
  })
  return out
}

/** A block that was not drawn: what it was meant to be ("board", "table", or "block" when it does not say), and why. */
export interface Refused { what: string; why: string }
/** Why each block of a reply was refused. A valid block gives nothing. */
export function refusedBlocks(text: string): Refused[] {
  if (!text.includes("```roguescientist")) return []
  const out: Refused[] = []
  for (const m of text.matchAll(/(^|\n)```roguescientist[ \t]*\n([\s\S]*?)\n```[ \t]*(?=\n|$)/g)) {
    const parsed = parseBlock(m[2]!)
    if (!("error" in parsed)) continue
    // a board names the type of each of its panels too: it is a board wherever it says so
    const what = /"type"\s*:\s*"board"/.test(m[2]!) ? "board" : /"type"\s*:\s*"([a-z]+)"/.exec(m[2]!)?.[1] ?? "block"
    out.push({ what, why: parsed.error })
  }
  return out
}
/** Why each block of a reply that was meant as a board was refused. */
export const refusedBoards = (text: string): string[] => refusedBlocks(text).filter(r => r.what === "board").map(r => r.why)

/**
 * The message to the agent: what could not be drawn, what there is instead, and what to do about it. `refused` are
 * the boards that were not valid; `blocks` the other blocks, which the agent is told about but not asked to write
 * again: a table the person read as text has been read.
 */
export function feedbackText(board: Board | undefined, problems: Problem[], files: string[], more: { refused?: string[]; blocks?: Refused[]; fault?: string; layout?: string[]; seen?: string } = {}): string {
  const lines: string[] = []
  const refused = more.refused ?? [], layout = more.layout ?? [], blocks = more.blocks ?? []
  if (refused.length) {
    lines.push(`${FEEDBACK_OPENING} ${refused.length === 1 ? "a board" : `${refused.length} boards`} you handed over: ${refused.length === 1 ? "the block was" : "the blocks were"} not valid, so nothing was drawn from ${refused.length === 1 ? "it" : "them"} and the person sees your text as you wrote it.`, "")
    for (const r of refused) lines.push(`- ${r}`)
  }
  if (blocks.length) {
    if (lines.length) lines.push("")
    lines.push(`${FEEDBACK_OPENING} ${blocks.length === 1 ? `a ${blocks[0]!.what} block` : `${blocks.length} blocks`} of your reply: not valid, so the person sees ${blocks.length === 1 ? "it" : "them"} as the text you wrote.`, "")
    for (const b of blocks) lines.push(`- ${blocks.length === 1 ? "" : `${b.what}: `}${b.why}`)
    lines.push("", blockLimitsText())
  }
  if (problems.length || more.fault) {
    if (lines.length) lines.push("")
    lines.push(problems.length
      ? `${FEEDBACK_OPENING} ${board && problems.length === board.panels.length ? "" : "part of "}the board${board?.title ? ` "${board.title}"` : ""}${refused.length ? " that is shown" : " you handed over"}. You cannot see the board, so here is what is missing:`
      : `${FEEDBACK_OPENING} the score of this experiment:`, "")
    if (more.fault) lines.push(`- ${more.fault}`)
    for (const p of problems) lines.push(`- ${p.text}`)
    if (problems.some(p => p.kind === "empty")) lines.push("", files.length ? `Files with rows that are under this directory: ${files.join(", ")}.` : "There is no JSON lines, CSV or TSV file under this directory.")
  }
  if (layout.length) {
    if (lines.length) lines.push("", "How it fits the pane the person has:", "")
    else lines.push(`${FEEDBACK_LAYOUT}${board?.title ? ` "${board.title}"` : ""}, and it is hard to read in the pane the person has:`, "")
    for (const l of layout) lines.push(`- ${l}`)
  }
  if (more.seen) lines.push("", `What is drawn is saved for you to look at: ${more.seen}/board.txt, and the pictures panel-N.png beside it.`)
  lines.push("", problems.length || more.fault
    ? "Put it right in the way that fits: hand the board over again with sources and columns that exist (a later board replaces this one), or have the program write what the board names. If the board is as you mean it and the files come later, say so in one line and change nothing."
    : refused.length
    ? "Hand the board over again as a valid block."
    : layout.length
    ? "Hand over a board whose charts are tall enough to read, or say in one line why this one is as you mean it."
    : "Nothing needs to be written again for it: keep later blocks within the limits, and answer in one line.")
  return lines.join("\n")
}

/** Names of files under a directory that a board could read, the most recently written first. No file is opened. */
export async function dataFiles(cwd: string, most = 8): Promise<string[]> {
  const found: Array<{ path: string; mtime: number }> = []
  let seen = 0
  try {
    for await (const path of new Bun.Glob("**/*.{jsonl,csv,tsv}").scan({ cwd, onlyFiles: true, followSymlinks: false, absolute: true })) {
      const rel = relative(cwd, path)
      if (rel.split(sep).some(part => part.startsWith(".") || part === "node_modules")) continue
      if (++seen > 2000) break
      try { const f = Bun.file(path); if (f.size > 0) found.push({ path: rel.split(sep).join("/"), mtime: f.lastModified }) } catch { /* gone again */ }
    }
  } catch { /* a directory that cannot be listed has nothing to offer */ }
  return found.sort((a, b) => b.mtime - a.mtime).slice(0, most).map(f => f.path)
}
