/**
 * What a pane held that is not saved anywhere else: above all the message being written.
 * A pane is taken off screen whenever its tab is not the one shown or a neighbour is maximized,
 * and its interface state would go with it. Kept for as long as Rogue Scientist runs.
 */
export interface PaneMemory {
  draft: string
  expanded: Set<string>
  /** Opened rows that were opened a second time, to show more of a long output. */
  full: Set<string>
  /** How many of the latest items are loaded. */
  limit: number
}

const memory = new Map<string, PaneMemory>()

export function remember(key: string): PaneMemory {
  let m = memory.get(key)
  if (!m) memory.set(key, (m = { draft: "", expanded: new Set(), full: new Set(), limit: 120 }))
  return m
}
export const forget = (key: string) => { memory.delete(key) }
/** Messages being written and not sent. `exists` says whether the pane or conversation a key stands for is still there. */
export const unsentDrafts = (exists: (key: string) => boolean) => [...memory].filter(([key, m]) => m.draft.trim() && exists(key)).length
export const sessionKey = (sessionId: string) => `session:${sessionId}`
export const paneKey = (paneId: string) => `pane:${paneId}`
