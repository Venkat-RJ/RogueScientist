import { useEffect, useMemo, useState } from "react"
import type { PackingPair, PackingComparison } from "../board/packing-comparison"
import { plain, useKeys, useTheme } from "./context"
import { Card, cardInner } from "./kit/components"
import { Picture } from "./kit/chart"
import { type SquaresView } from "./kit/cells"
import { cornersOf, straight, type Square } from "../board/squares"
import { precise } from "../core/format"
import { hexRgb, rasterShapes, type Shape } from "./kit/raster"
import { fit } from "./kit/layout"
import { BOLD } from "./primitives"

export function usePackingComparison(pair?: PackingPair) {
  const [read, setRead] = useState<{ key: string; comparison?: PackingComparison; error?: string }>()
  useEffect(() => {
    if (!pair) return
    let active = true
    const worker = new Worker(new URL("../board/packing-worker.ts", import.meta.url).href)
    worker.onmessage = event => {
      if (active) setRead({ key: pair.key, ...event.data })
      worker.terminate()
    }
    worker.onerror = event => {
      if (active) setRead({ key: pair.key, error: event.message })
      worker.terminate()
    }
    worker.postMessage(pair)
    return () => { active = false; worker.terminate() }
  }, [pair?.key])
  return pair?.key === read?.key ? read : undefined
}

function envelope(squares: Square[]) {
  let x = Infinity, y = Infinity, right = -Infinity, top = -Infinity
  for (const square of squares) for (const [u,v] of cornersOf(square)) {
    x = Math.min(x, u); y = Math.min(y, v); right = Math.max(right, u); top = Math.max(top, v)
  }
  return squares.length ? { x, y, side: Math.max(right - x, top - y) } : { x: 0, y: 0, side: 0 }
}

/** A layout a board names, as one of the things the card of layouts can draw. */
export interface LayoutEntry { key: string; title: string; view: SquaresView }

/** How long one layout stays while the card plays. */
const PLAY_MS = 600
/** Two sides written with as many digits as it takes to tell them apart, and eight at least. */
function sides(a: number, b: number): [string, string] {
  const write = (v: number, digits: number) => String(Number(v.toPrecision(digits)))
  let digits = 8
  while (digits < 15 && a !== b && write(a, digits) === write(b, digits)) digits++
  return [write(a, digits), write(b, digits)]
}

/**
 * Every picture of a layout on the Board, in one card and in the room one card has (the person, 2026-12-09, wanted
 * one card for every picture of a puzzle, in no more than the room the comparison had, and in it: all 1,000 puzzles
 * of the best score to look at, playing by themselves as a GIF does, and a way to keep only the puzzles that
 * brought that change).
 *
 * One row says what is drawn and under it is the picture. The card goes through every puzzle of the best checked
 * experiment in their order, one after the other by itself, and then through the layouts the board of the agent
 * names. M stops and starts it, P and N step, and so does a click on the picture. C leaves only the puzzles whose
 * side is not what it was in the run the experiment began from, each drawn twice to one scale: before and now. A
 * puzzle whose squares moved and whose side stayed is not among them: 529 of 1,000 had "changed" in the run this was
 * judged on, and the first of them had the same side before and after. With nothing to draw the card is not there.
 */
export function LayoutsCard({ pair, result, error, layouts, width, height }: { pair?: PackingPair; result?: PackingComparison; error?: string; layouts: LayoutEntry[]; width: number; height: number }) {
  const [index, select] = useState(0)
  const [only, setOnly] = useState(false)
  const [playing, play] = useState(true)
  const c = useTheme()
  const puzzles = useMemo(() => !result ? [] : [
    ...result.changed.filter(p => p.after.length).map(p => ({ n: p.n, before: p.before, after: p.after })),
    ...result.same.map(p => ({ n: p.n, before: [] as Square[], after: p.after })),
  ].sort((a, b) => a.n - b.n), [result])
  const moved = useMemo(() => puzzles.flatMap(p => {
    if (!p.before.length) return []
    const was = envelope(p.before), now = envelope(p.after)
    return Math.abs(was.side - now.side) > 1e-12 * Math.max(was.side, now.side) ? [{ ...p, was, now }] : []
  }), [puzzles])
  const narrowed = only && moved.length > 0
  const total = narrowed ? moved.length : puzzles.length + layouts.length
  const current = total ? index % total : 0
  useEffect(() => {
    if (!playing || total < 2) return
    const timer = setInterval(() => select(i => i + 1), PLAY_MS)
    return () => clearInterval(timer)
  }, [playing, total])
  /** The other list, at the puzzle that is drawn now where it has it. */
  const narrow = () => {
    const n = narrowed ? moved[current]?.n : puzzles[current]?.n
    const at = (narrowed ? puzzles : moved).findIndex(p => p.n === n)
    select(Math.max(0, at)); setOnly(!narrowed)
  }
  useKeys(e => {
    if (plain(e, "n") || plain(e, "p")) { e.preventDefault(); play(false); select((current + (plain(e, "n") ? 1 : total - 1)) % total) }
    else if (plain(e, "m")) { e.preventDefault(); play(v => !v) }
    else if (plain(e, "c") && moved.length) { e.preventDefault(); narrow() }
  }, total > 1 || moved.length > 0)
  if (!total) return error && pair ? <Card kind="accent" glyph="▣" mark="agent" title="Layouts" width={width}><text fg={c.warn} wrapMode="none">{fit(error, cardInner(width))}</text></Card> : null
  const inner = cardInner(width), half = Math.max(6, Math.floor(inner / 2))
  const rows = Math.max(4, Math.min(12, Math.floor(height / 3), Math.floor(half / 2)))
  const change = narrowed ? moved[current] : undefined
  const puzzle = narrowed ? undefined : puzzles[current]
  const layout = narrowed || puzzle ? undefined : layouts[current - puzzles.length]!
  /** One layout of a puzzle in the square it needs, the unit of the picture `scale` wide. */
  const drawing = (key: string, squares: Square[], box: ReturnType<typeof envelope>, scale: number, room: number) => {
    const draw = (w: number, h: number, fine: boolean) => {
      const boundary: Shape = { points: [[box.x, box.y], [box.x + box.side, box.y], [box.x + box.side, box.y + box.side], [box.x, box.y + box.side]], fill: hexRgb(c.raised) }
      return rasterShapes({ width: w, height: h, view: { x: box.x, y: box.y, side: scale }, background: hexRgb(c.panel), gap: fine ? 2 : 0.55,
        shapes: [boundary, ...squares.map(s => ({ points: cornersOf(s), fill: hexRgb(straight(s) ? c.agent : c.accent) }))] })
    }
    return <box width={room} flexDirection="column" alignItems="center" flexShrink={0}>
      <Picture id={(pair?.key ?? "") + key + c.name + scale} draw={draw} width={Math.min(room, rows * 2)} height={rows} />
    </box>
  }
  const named = () => {
    const v = layout!.view
    const draw = (w: number, h: number, fine: boolean) => rasterShapes({
      width: w, height: h, background: hexRgb(c.panel), view: v.box, frame: hexRgb(c.muted), gap: fine ? 2 : 0.6,
      shapes: v.squares.map((s): Shape => ({ points: cornersOf(s, v.size), fill: hexRgb(straight(s) ? c.agent : c.accent), alpha: straight(s) ? 0.55 : 1 })),
    })
    return <box width={inner} flexDirection="column" alignItems="center" flexShrink={0}>
      <Picture id={`layout:${layout!.key}:${v.mtime}:${v.squares.length}:${v.box.side}:${c.name}`} draw={draw} width={Math.min(inner, rows * 2)} height={rows} />
    </box>
  }
  let name: string, rest: string, picture
  if (change) {
    const [was, now] = sides(change.was.side, change.now.side)
    // both drawings to one scale, so that the smaller side is seen as smaller
    const scale = Math.max(change.was.side, change.now.side, 1)
    name = `Puzzle ${precise(change.n)}`; rest = ` · side ${was} to ${now}`
    picture = <>{drawing(`before${change.n}`, change.before, change.was, scale, half)}{drawing(`now${change.n}`, change.after, change.now, scale, half)}</>
  } else if (puzzle) {
    const box = envelope(puzzle.after)
    name = `Puzzle ${precise(puzzle.n)}`; rest = ` · side ${sides(box.side, box.side)[0]}`
    picture = drawing(`best${puzzle.n}`, puzzle.after, box, Math.max(box.side, 1), inner)
  } else {
    name = layout!.title; rest = ` · ${precise(layout!.view.squares.length)} squares · side ${sides(layout!.view.box.side, layout!.view.box.side)[0]}`
    picture = named()
  }
  // what the keys do, each said whole or not at all: the first that does not fit ends the row
  const keys = [
    total > 1 ? ` · M ${playing ? "stops" : "plays"}` : "",
    narrowed ? " · C shows all" : moved.length ? ` · C shows the ${moved.length === 1 ? "one" : precise(moved.length)} that changed` : "",
    total > 1 && !playing ? " · P and N step" : "",
  ]
  const right = moved.length ? `${precise(moved.length)} of ${precise(puzzles.length)} changed side` : puzzles.length ? `${precise(puzzles.length)} puzzles` : undefined
  // the name gives way to what follows it: the side is what the row is read for
  const shown = fit(name, Math.max(8, inner - Bun.stringWidth(rest))).trimEnd()
  let said = fit(rest, Math.max(0, inner - Bun.stringWidth(shown))).trimEnd()
  for (const key of keys) { if (Bun.stringWidth(shown + said + key) > inner) break; said += key }
  return <Card kind="accent" glyph="▣" mark="agent" title="Layouts" width={width} right={right}>
    <text wrapMode="none"><span fg={c.text} attributes={BOLD}>{shown}</span><span fg={c.muted}>{said}</span></text>
    <box flexDirection="row" flexShrink={0} height={rows} onMouseDown={(e: any) => { e.stopPropagation?.(); e.preventDefault?.(); play(v => !v) }}>{picture}</box>
  </Card>
}
