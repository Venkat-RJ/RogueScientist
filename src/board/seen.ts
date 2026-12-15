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
import type { Board, Panel } from "../core/blocks"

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

