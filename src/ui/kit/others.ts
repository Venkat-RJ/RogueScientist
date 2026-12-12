/**
 * What the Sub agents pane shows of what is not at work: the last round of sub agents that ended, and the shape
 * of the tree where the paths at work will stand. Nothing here draws; the pane does.
 *
 * The pane listed every sub agent that had ended, newest first, with when it began: 192 rows in one run, filling
 * the room that was made for the paths at work. The person asked what the list was for and what was gained by
 * seeing it, and had said before that when a thing happened is not what they watch for (the Santa run,
 * 2026-12-12). What a sub agent reached is on the Board, and every conversation is in the list of conversations.
 * The round that ended last stays: it is what has just happened. With it, where nothing is at work, the person
 * wanted the shape of what will be there and not an empty pane.
 */

/**
 * The last round: the sub agents that worked beside the newest one, which is the first of `asks`. They are those
 * whose time at work has a moment in common with its own: the ones asked for together, and any that were still
 * at work then. `at` is when one began and `end` when it ended, or now while it works.
 */
export function lastRound<T extends { at: number; end: number }>(asks: T[]): T[] {
  const newest = asks[0]
  return newest ? asks.filter(a => a.at <= newest.end && a.end >= newest.at) : []
}

export interface SkeletonRow { guide: string; name: string; doing: string; time: string }
/**
 * The tree of the paths at work with nothing in it: the row of the one that leads and three paths under it, each
 * a name, what it does and for how long, as bars of the lengths such rows have. `inner`: the columns of the pane.
 */
export function skeleton(inner: number): SkeletonRow[] {
  const bar = (n: number) => "░".repeat(Math.max(0, n))
  const time = 4, name = 11
  const row = (guide: string, of: number): SkeletonRow => {
    const room = Math.max(4, inner - guide.length - name - 2 - 2 - time)
    return { guide, name: bar(name), doing: bar(Math.max(4, Math.round(room * of))).padEnd(room), time: bar(time) }
  }
  const lead: SkeletonRow = { guide: "● ", name: bar(4), doing: bar(Math.round(Math.max(4, inner - 2 - 4 - 2 - 2 - time) * 0.6)).padEnd(Math.max(4, inner - 2 - 4 - 2 - 2 - time)), time: bar(time) }
  return [lead, { guide: "│", name: "", doing: "", time: "" }, row("├─ ", 0.8), row("├─ ", 0.55), row("└─ ", 0.7)]
}
/** A row of the skeleton as one line of `inner` columns. */
export const skeletonLine = (r: SkeletonRow) => (r.name ? `${r.guide}${r.name}  ${r.doing}  ${r.time}` : r.guide)
