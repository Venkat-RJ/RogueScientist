/** Where an overlay goes and how its list position is drawn. Pure arithmetic, so it can be checked without a terminal. */

const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(x, max))

/**
 * Size an overlay for the screen it is on: roomy on big terminals, edge to edge on small ones.
 * A margin under six columns would show only stray letters of the screen behind, so then the overlay takes the full width.
 */
export function fit(W: number, H: number, wantW: number, wantH: number) {
  const w = wantW > W - 12 ? W : Math.max(20, wantW), h = clamp(wantH, 6, H - 2)
  return { w, h, x: Math.floor((W - w) / 2), y: Math.max(1, Math.floor((H - h) / 3)), inner: w - 4 }
}

/** Where the visible part of a list sits in the whole: the first row shown, how many are shown, how many there are. */
export interface ScrollPosition { start: number; shown: number; total: number }

/** Size and offset of the position marker for a list window on a track of `track` rows; nothing when everything is visible. */
export function scrollThumb(scroll: ScrollPosition | undefined, track: number): { top: number; size: number } | undefined {
  if (!scroll || scroll.total <= scroll.shown || track < 3) return undefined
  const size = clamp(Math.round(track * scroll.shown / scroll.total), 1, track - 1)
  const top = Math.round((track - size) * clamp(scroll.start, 0, scroll.total - scroll.shown) / (scroll.total - scroll.shown))
  return { top, size }
}
