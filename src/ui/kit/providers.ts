/**
 * The services a run can bring sub agents in from, as a grid: each with its logo, its name, how many times it was
 * brought in, and how many of those failed. Nothing here draws; the Sub agents pane does.
 *
 * They were a list, one row each: ten rows in a run with ten services, above the tree of the sub agents at work,
 * which is what the person watches. The person liked the logos and the services as they are, and asked for them
 * side by side and not stacked (the Santa run, 2026-12-12).
 *
 * A service whose usage limit is reached keeps a row of its own, in words: that it cannot be brought in now, and
 * when it can again, is the one thing of a service that has to be read and not counted.
 */

/** How a service stands: its name (the logo is found by it), the name as shown, and what came of bringing it in. */
export interface ProviderStand { name: string; short: string; brought: number; failed: number; /** the words of a usage limit that holds now */ limit?: string }
export interface ProviderCell { name: string; short: string; count: string; failed: string }
export interface ProviderGrid {
  /** The widths of each column's name, count and failures: a column is as wide as its own widest cell. */
  cols: Array<{ name: number; count: number; failed: number }>
  rows: ProviderCell[][]
  /** What the figures are, and whether it stands at the right of the last row or on a row of its own. */
  legend: { text: string; own: boolean }
  /** The services at a usage limit, each on a row of its own under the grid. */
  limited: ProviderStand[]
}

/** The columns of a logo and the space after it, and the space between two cells. */
export const LOGO = 3, BETWEEN = 3
const w = (s: string) => Bun.stringWidth(s)

/** The width of a column of the grid, and of the whole grid. */
export const cellWidth = (c: { name: number; count: number; failed: number }) => LOGO + c.name + 1 + c.count + (c.failed ? 1 + c.failed : 0)
export const gridWidth = (cols: ProviderGrid["cols"]) => cols.reduce((n, c) => n + cellWidth(c), 0) + BETWEEN * Math.max(0, cols.length - 1)

/**
 * The services over as many columns as the width holds, in the order given, row by row. One column where not even
 * two fit: the grid is then the list it was, in fewer words.
 */
export function providerGrid(all: ProviderStand[], inner: number): ProviderGrid {
  const limited = all.filter(p => p.limit), free = all.filter(p => !p.limit)
  const cells = free.map((p): ProviderCell => ({ name: p.name, short: p.short, count: String(p.brought), failed: p.failed ? `✗${p.failed}` : "" }))
  const measure = (n: number) => Array.from({ length: n }, (_, c) => {
    const mine = cells.filter((_, i) => i % n === c)
    return { name: Math.max(0, ...mine.map(x => w(x.short))), count: Math.max(0, ...mine.map(x => w(x.count))), failed: Math.max(0, ...mine.map(x => w(x.failed))) }
  })
  let n = Math.max(1, cells.length)
  while (n > 1 && gridWidth(measure(n)) > inner) n--
  const cols = cells.length ? measure(n) : []
  const rows: ProviderCell[][] = []
  for (let i = 0; i < cells.length; i += n) rows.push(cells.slice(i, i + n))
  const text = cells.some(x => x.failed) ? "times brought in · ✗ failed" : "times brought in"
  // beside the last row where that row leaves the room, else under the grid
  const last = rows.at(-1), used = last ? gridWidth(cols.slice(0, last.length)) : 0
  return { cols, rows, legend: { text, own: !last || used + BETWEEN + w(text) > inner }, limited }
}
