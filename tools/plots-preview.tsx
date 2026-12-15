#!/usr/bin/env bun
/**
 * Three kinds of picture a board does not have yet, side by side, to look at before any of them is built into it:
 * a packing drawn to scale, a heat map of two settings, and a grid of small images. Development only: it starts
 * no agent and reads nothing from a Rogue Scientist home.
 *
 *   bun tools/plots-preview.tsx                          sample data only
 *   bun tools/plots-preview.tsx --packing <file.csv>     a real packing: rows of id,n,square_id,x,y,angle
 *
 * In a terminal that shows pictures (Ghostty, Kitty, WezTerm) the packing and the images are real pixels; in any
 * other they are two pixels a character. The heat map is characters in both: its cells are large enough to be
 * coloured squares of text, and then every value can be read in its cell.
 *
 * Keys: N next puzzle of the packing file · Q quit
 */
import { useState } from "react"
import { readFileSync } from "node:fs"
import { createCliRenderer } from "@opentui/core"
import { createRoot, useKeyboard, useTerminalDimensions } from "@opentui/react"
import { ThemeContext, useTheme } from "../src/ui/context"
import { BOLD } from "../src/ui/primitives"
import { THEMES } from "../src/config/theme"
import { precise } from "../src/core/format"
import { Picture } from "../src/ui/kit/chart"
import { Card, cardInner } from "../src/ui/kit/components"
import { fit } from "../src/ui/kit/layout"
import { hexRgb, lightness, mixRgb, rasterShapes, rasterTiles, rgbHex, type RGB, type Shape, type Tile } from "../src/ui/kit/raster"

const args = process.argv.slice(2)
const option = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }

// ── a packing ───────────────────────────────────────────────────────────────────────────────────────────────────

interface Square { x: number; y: number; angle: number }
interface Puzzle { n: number; squares: Square[]; from: string }
/** The best known way to put five unit squares in a square: four in the corners and one turned an eighth, in the middle. */
const FIVE: Puzzle = { n: 5, from: "sample: the known best for five squares", squares: [[0.5, 0.5, 0], [2.2071067811865475, 0.5, 0], [0.5, 2.2071067811865475, 0], [2.2071067811865475, 2.2071067811865475, 0], [1.3535533905932737, 1.3535533905932737, Math.PI / 4]].map(([x, y, angle]) => ({ x: x!, y: y!, angle: angle! })) }
function readPuzzles(path: string): Puzzle[] {
  const by = new Map<number, Square[]>()
  const lines = readFileSync(path, "utf8").split("\n")
  const head = lines[0]!.split(","), col = (name: string) => head.indexOf(name)
  for (const line of lines.slice(1)) {
    const c = line.split(","), n = Number(c[col("n")])
    if (!line || !Number.isFinite(n)) continue
    if (!by.has(n)) by.set(n, [])
    by.get(n)!.push({ x: Number(c[col("x")]), y: Number(c[col("y")]), angle: Number(c[col("angle")]) })
  }
  return [...by].sort((a, b) => b[0] - a[0]).map(([n, squares]) => ({ n, squares, from: path.split("/").pop()! }))
}
const cornersOf = (s: Square): Array<readonly [number, number]> => [[0.5, 0.5], [-0.5, 0.5], [-0.5, -0.5], [0.5, -0.5]].map(([a, b]) => [s.x + a! * Math.cos(s.angle) - b! * Math.sin(s.angle), s.y + a! * Math.sin(s.angle) + b! * Math.cos(s.angle)] as const)
/** A square that stands straight is one turned by a whole number of quarter turns. */
const straight = (s: Square) => { const q = s.angle / (Math.PI / 2); return Math.abs(q - Math.round(q)) < 1e-9 }
function boxOf(p: Puzzle) {
  const all = p.squares.flatMap(cornersOf), xs = all.map(c => c[0]), ys = all.map(c => c[1])
  const x = Math.min(...xs), y = Math.min(...ys)
  return { x, y, side: Math.max(Math.max(...xs) - x, Math.max(...ys) - y) }
}

function Packing({ puzzle, width, height, more }: { puzzle: Puzzle; width: number; height: number; more: boolean }) {
  const c = useTheme()
  const inner = cardInner(width), box = boxOf(puzzle), turned = puzzle.squares.filter(s => !straight(s)).length
  // a character is about twice as tall as it is wide: the picture is as many characters wide as it can be and stay square
  const rows = Math.max(4, height - 5), cols = Math.min(inner, rows * 2)
  const draw = (w: number, h: number, fine: boolean) => rasterShapes({
    width: w, height: h, background: hexRgb(c.panel), view: box, frame: hexRgb(c.muted), gap: fine ? 2 : 0.6,
    shapes: puzzle.squares.map((s): Shape => ({ points: cornersOf(s), fill: hexRgb(straight(s) ? c.agent : c.accent), alpha: straight(s) ? 0.55 : 1 })),
  })
  return <Card kind="agent" title={`Packing · ${puzzle.n} unit squares`} right={`side ${precise(box.side)}`} width={width}>
    <text fg={c.faint} wrapMode="none" selectable={false}>{fit(`drawn to scale · ${puzzle.from}`, inner)}</text>
    <box flexDirection="row" justifyContent="center" height={rows} flexShrink={0}><Picture id={`pack:${puzzle.n}:${puzzle.from}:${c.name}`} draw={draw} width={cols} height={rows} /></box>
    <text wrapMode="none" selectable={false}>
      <span fg={c.agent}>■ </span><span fg={c.text}>{`${puzzle.n - turned} straight   `}</span><span fg={c.accent}>■ </span><span fg={c.text}>{`${turned} turned   `}</span>
      <span fg={c.faint}>{`side / √n = ${precise(Number((box.side / Math.sqrt(puzzle.n)).toPrecision(8)))}${more ? "   N next puzzle" : ""}`}</span>
    </text>
  </Card>
}

// ── a heat map ──────────────────────────────────────────────────────────────────────────────────────────────────

const RATES = [1e-5, 3e-5, 1e-4, 3e-4, 1e-3, 3e-3], BATCHES = [256, 128, 64, 32, 16]
/** What a sweep of two settings might end at. A formula, the same every time: the best is near 3e-4 and 64, and one run has not finished. */
function accuracy(lr: number, batch: number): number | undefined {
  if (lr === 3e-3 && batch === 16) return undefined
  const a = Math.log10(lr / 3e-4), b = Math.log2(batch / 64)
  return Math.round(Math.max(0.1, 0.934 - 0.085 * a * a - 0.012 * b * b + 0.014 * a * b) * 1e4) / 1e4
}
function Heat({ width }: { width: number }) {
  const c = useTheme()
  const inner = cardInner(width), gutter = 6
  const cell = Math.max(6, Math.min(12, Math.floor((inner - gutter) / RATES.length)))
  const values = BATCHES.map(b => RATES.map(lr => accuracy(lr, b)))
  const known = values.flat().filter((v): v is number => v !== undefined), lo = Math.min(...known), hi = Math.max(...known)
  // one hue: the higher the value, the lighter the cell
  const from = mixRgb(hexRgb(c.panel), hexRgb(c.agent), 0.1), to = mixRgb(hexRgb(c.agent), [255, 255, 255], 0.25)
  const shade = (v: number) => mixRgb(from, to, hi === lo ? 1 : (v - lo) / (hi - lo))
  const centre = (text: string, w: number) => { const left = Math.max(0, Math.floor((w - text.length) / 2)); return (" ".repeat(left) + text).padEnd(w).slice(0, w) }
  const steps = 24
  return <Card kind="agent" title="Heat map · best val acc" note="batch size down, learning rate across" right="sample data" width={width}>
    {values.map((row, r) => [0, 1].map(half => <text key={`${r}.${half}`} wrapMode="none" selectable={false}>
      <span fg={c.faint}>{(half === 0 ? String(BATCHES[r]) : "").padStart(gutter - 1) + " "}</span>
      {row.map((v, k) => {
        if (v === undefined) return <span key={k} fg={c.faint} bg={c.raised}>{centre(half === 0 ? "not run" : "", cell)}</span>
        const bg = shade(v), best = v === hi
        return <span key={k} fg={lightness(bg) > 0.45 ? c.bg : c.text} bg={rgbHex(bg)} attributes={best ? BOLD : 0}>{centre(half === 0 ? v.toFixed(4) : best ? "★ best" : "", cell)}</span>
      })}
    </text>))}
    <text fg={c.faint} wrapMode="none" selectable={false}>{" ".repeat(gutter) + RATES.map(lr => centre(String(lr), cell)).join("")}</text>
    <text wrapMode="none" selectable={false}>
      <span fg={c.faint}>{" ".repeat(gutter) + `${lo.toFixed(4)} `}</span>
      {Array.from({ length: steps }, (_, i) => <span key={i} bg={rgbHex(mixRgb(from, to, i / (steps - 1)))}> </span>)}
      <span fg={c.faint}>{` ${hi.toFixed(4)}   lighter is higher`}</span>
    </text>
  </Card>
}

// ── small images ────────────────────────────────────────────────────────────────────────────────────────────────

/** The ten digits, five dots wide and seven tall. */
const FONT = ["01110 10001 10011 10101 11001 10001 01110", "00100 01100 00100 00100 00100 00100 01110", "01110 10001 00001 00010 00100 01000 11111", "11110 00001 00001 01110 00001 00001 11110", "00010 00110 01010 10010 11111 00010 00010",
  "11111 10000 11110 00001 00001 10001 01110", "00110 01000 10000 11110 10001 10001 01110", "11111 00001 00010 00100 01000 01000 01000", "01110 10001 10001 01110 10001 10001 01110", "01110 10001 10001 01111 00001 00010 01100"].map(d => d.split(" "))
/** Numbers that look like chance and are the same every time. */
const chance = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
/** A digit as a model's input might hold it: 28 pixels a side, a little slanted, moved, soft at its edges and grainy. Drawn here, not taken from any set of images. */
function digit(d: number, seed: number): Tile {
  const N = 28, rnd = chance(seed), gray = new Float32Array(N * N)
  const slant = (rnd() - 0.5) * 0.5, dx = (rnd() - 0.5) * 4, dy = (rnd() - 0.5) * 3, size = 2.9 + rnd() * 0.5, weight = 0.75 + rnd() * 0.5
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let ink = 0
    // four samples in every pixel give the dots of the digit soft edges
    for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
      const v = (y + oy! - 14 - dy) / size + 3.5, u = (x + ox! - 14 - dx + (y - 14) * slant) / (size * 0.9) + 2.5
      const col = Math.floor(u), row = Math.floor(v)
      if (row >= 0 && row < 7 && col >= 0 && col < 5 && FONT[d]![row]![col] === "1") ink += 0.25
    }
    gray[y * N + x] = Math.max(0, Math.min(1, ink * weight + (rnd() - 0.5) * 0.12))
  }
  return { width: N, height: N, gray }
}
/** Which digit each of these is most often taken for. */
const TAKEN_FOR = [6, 7, 7, 8, 9, 6, 5, 1, 3, 4]
/** What the model said each one is. Three are wrong, in the ways such digits are confused. */
const SAMPLES = Array.from({ length: 24 }, (_, i) => { const was = (i * 7 + 3) % 10; return { was, said: [5, 10, 19].includes(i) ? TAKEN_FOR[was]! : was, seed: 1000 + i * 37 } })

function Images({ width }: { width: number }) {
  const c = useTheme()
  const inner = cardInner(width), across = 8, slot = Math.max(6, Math.min(12, Math.floor(inner / across))), tall = Math.max(3, Math.round(slot / 2))
  const wrong = SAMPLES.filter(s => s.said !== s.was).length
  const lines = [0, 1, 2].map(r => SAMPLES.slice(r * across, (r + 1) * across))
  const centre = (text: string, w: number) => { const left = Math.max(0, Math.floor((w - Bun.stringWidth(text)) / 2)); return " ".repeat(left) + text + " ".repeat(Math.max(0, w - left - Bun.stringWidth(text))) }
  return <Card kind="agent" title="Images · what the model said" note={`${SAMPLES.length} of the validation set`} right="sample data, drawn here" width={width}>
    {lines.map((line, r) => <box key={r} flexShrink={0}>
      <Picture id={`img:${r}:${c.name}`} width={slot * across} height={tall}
        draw={(w, h) => rasterTiles({ width: w, height: h, background: hexRgb(c.panel), across, paper: hexRgb(c.bg), ink: hexRgb(c.text), margin: 2, tiles: line.map(s => ({ ...digit(s.was, s.seed), edge: s.said === s.was ? undefined : hexRgb(c.error) })) })} />
      <text wrapMode="none" selectable={false}>{line.map((s, k) => (s.said === s.was
        ? <span key={k} fg={c.muted}>{centre(String(s.said), slot)}</span>
        : <span key={k} fg={c.error} attributes={BOLD}>{centre(`✗ ${s.said}, is ${s.was}`, slot)}</span>))}</text>
    </box>)}
    <text fg={c.faint} wrapMode="none" selectable={false}>{fit(`${SAMPLES.length - wrong} right · ${wrong} wrong, marked ✗ with what it is · 28 × 28 pixels each`, inner)}</text>
  </Card>
}

// ── the screen ──────────────────────────────────────────────────────────────────────────────────────────────────

const PUZZLES = (() => { const path = option("packing"); if (!path) return [FIVE]; const read = readPuzzles(path); return read.length ? read : [FIVE] })()

function Preview({ quit }: { quit: () => void }) {
  const c = THEMES[0]!
  const { width: W, height: H } = useTerminalDimensions()
  const [which, setWhich] = useState(0)
  useKeyboard(e => { if (e.name === "q" || e.name === "escape" || (e.ctrl && e.name === "c")) quit(); else if (e.name === "n") setWhich(n => (n + 1) % PUZZLES.length) })
  // the packing is square, so it gets as much width as its height can use; the other two share what is left
  const body = H - 3, left = Math.max(40, Math.min(Math.floor(W * 0.55), (body - 5) * 2 + 4)), right = W - left - 3
  return <ThemeContext.Provider value={c}>
    <box width={W} height={H} backgroundColor={c.bg}>
      <box height={2} flexShrink={0} paddingLeft={1}>
        <text wrapMode="none"><span fg={c.accent} attributes={BOLD}>◆ Three pictures a board could have</span><span fg={c.faint}>   a packing to scale · a heat map of two settings · a grid of images</span></text>
      </box>
      <box flexDirection="row" height={body} flexShrink={0}>
        <box width={left} marginLeft={1}><Packing puzzle={PUZZLES[which]!} width={left} height={body - 1} more={PUZZLES.length > 1} /></box>
        <box width={right} marginLeft={1}><Heat width={right} /><Images width={right} /></box>
      </box>
      <box height={1} flexShrink={0} paddingLeft={1}><text fg={c.faint} wrapMode="none" selectable={false}>{PUZZLES.length > 1 ? "N next puzzle · Q quit" : "Q quit"}</text></box>
    </box>
  </ThemeContext.Provider>
}

if (!process.stdout.isTTY || !process.stdin.isTTY) { console.error("The preview needs an interactive terminal: bun tools/plots-preview.tsx"); process.exit(2) }
const renderer = await createCliRenderer({ exitOnCtrlC: false, exitSignals: [], targetFps: 30, openConsoleOnError: false, autoFocus: false })
const root = createRoot(renderer)
let leaving = false
const quit = () => { if (leaving) return; leaving = true; try { root.unmount() } catch { /* already gone */ } try { renderer.destroy() } catch { /* already gone */ } setTimeout(() => process.exit(0), 80) }
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, quit)
root.render(<Preview quit={quit} />)
