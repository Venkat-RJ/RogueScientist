/**
 * How wide the work lies, for the one row at the head of the list of attempts.
 *
 * Three figures, each a count and none of them a verdict:
 *  - the spread: over how many lines of work the attempts lie, as if every line held the same share
 *    (spreadOf in board/lines.ts). 1 is one line holding everything.
 *  - the directions minds from outside named that have no answer yet: not taken by a path, not set aside.
 *  - how many attempts gave a score the record did not hold already.
 *
 * The spread alone read 6.5 of 9 on a run that was narrow: it counts only what was tried, and says nothing of what
 * was never tried or of attempts that came back with a score already known. So the other two stand beside it.
 */
import { spreadOf, spreadShown, type Lines } from "../../board/lines"
import type { Direction } from "../../board/directions"
import type { ScoreRead } from "../../board/score"

export interface Breadth {
  /** `over`: the count of lines the attempts are spread as if over. Not there with fewer than two lines or no attempt by a path. */
  spread?: { over: number; lines: number }
  /** Not there while no mind from outside has named one. */
  directions?: { open: number; all: number }
  /** Not there before an attempt has a score that counts. */
  fresh?: { n: number; scored: number }
}

/**
 * Of the attempts with a score that counts, how many gave a score no earlier row of the file held. A result from
 * outside is a score the record holds, and is no attempt. A row taken back is neither.
 */
export function freshScores(read: ScoreRead | undefined): { n: number; scored: number } | undefined {
  const seen = new Set<number>()
  let n = 0, scored = 0
  for (const row of read?.rows ?? []) {
    if (row.none || !Number.isFinite(row.score)) continue
    const key = Number(row.score.toPrecision(12))
    if (row.out?.by === "reference" || (row.outside && !row.out)) { seen.add(key); continue }
    if (row.out) continue
    scored++
    if (!seen.has(key)) n++
    seen.add(key)
  }
  return scored ? { n, scored } : undefined
}

export function breadthOf(x: Lines | undefined, directions: Direction[], read: ScoreRead | undefined): Breadth {
  const over = x && x.lines.length >= 2 ? spreadOf(x.lines.map(l => l.rows)) : 0
  const fresh = freshScores(read)
  return {
    ...(over ? { spread: { over, lines: x!.lines.length } } : {}),
    ...(directions.length ? { directions: { open: directions.filter(d => !d.taken.length && !d.aside).length, all: directions.length } } : {}),
    ...(fresh ? { fresh } : {}),
  }
}

const count = (v: number) => v.toLocaleString("en-US")

/**
 * The row, in the words that fit `width` columns: the three in full on one row; where that is too wide, in full on
 * two rows; then in their short words on one row or two; and last the first of them alone. A Board is often 60
 * columns wide, and one row there had no room for the third figure, the one that tells most on a narrow run. Empty
 * when there is nothing to say yet.
 */
export function breadthRows(b: Breadth, width: number): string[] {
  const spread = b.spread ? `Spread ${spreadShown(b.spread.over)} of ${count(b.spread.lines)} lines` : ""
  const directions = (short: boolean) => (b.directions ? `${count(b.directions.open)} of ${count(b.directions.all)} ${b.directions.all === 1 ? "direction" : "directions"} ${short ? "open" : "with no answer"}` : "")
  const fresh = (short: boolean) => (b.fresh ? `${count(b.fresh.n)} of ${count(b.fresh.scored)} ${short ? "scores new" : `${b.fresh.scored === 1 ? "attempt" : "attempts"} gave a score not seen before`}` : "")
  // as few rows as hold the parts in their order, or nothing where one part is wider than a row
  const laid = (parts: string[]) => {
    const rows: string[] = []
    for (const part of parts) {
      if (Bun.stringWidth(part) > width) return undefined
      const joined = rows.length ? `${rows[rows.length - 1]} · ${part}` : part
      if (rows.length && Bun.stringWidth(joined) <= width) rows[rows.length - 1] = joined
      else rows.push(part)
    }
    return rows
  }
  for (const short of [false, true]) {
    const rows = laid([spread, directions(short), fresh(short)].filter(Boolean))
    if (rows?.length && rows.length <= 2) return rows
  }
  const first = spread || directions(true) || fresh(true)
  return first && Bun.stringWidth(first) <= width ? [first] : []
}
