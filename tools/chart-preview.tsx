#!/usr/bin/env bun
/**
 * The same three runs drawn four ways, side by side, to choose how the board draws its curves. Development only:
 * it starts no agent, reads no file and nothing from a Rogue Scientist home. The values come from tools/board-demo.ts.
 *
 *   bun tools/chart-preview.tsx                       in this terminal
 *   PREVIEW_PIXELS=image bun tools/chart-preview.tsx  the fourth as a real picture, in a terminal that can show one
 *   PREVIEW_PIXELS=mark PREVIEW_OUT=<file> ...        the fourth filled with a mark and its pixels written to
 *                                                     <file>, for tools/chart-preview-compose.py
 */
import { useMemo, type ReactNode } from "react"
import { writeFileSync } from "node:fs"
import { NativeImage, createCliRenderer } from "@opentui/core"
import { createRoot, useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react"
import { ThemeContext, useTheme } from "../src/ui/context"
import { BOLD } from "../src/ui/primitives"
import { THEMES } from "../src/config/theme"
import { Card, Plot, cardInner } from "../src/ui/kit/components"
import { figure, fit, plotRows, wrapText } from "../src/ui/kit/layout"
import { type Series } from "../src/core/blocks"
import { hexRgb, rasterPlot, scaleOf, smooth, ticks } from "../src/ui/kit/raster"
import { RUNS, stepOf } from "./board-demo"

const STEPS = 240, WEIGHT = 0.9
const PIXELS = process.env.PREVIEW_PIXELS ?? "none", OUT = process.env.PREVIEW_OUT
const RAW: Series[] = RUNS.map(r => ({ name: r.name, values: Array.from({ length: STEPS }, (_, i) => stepOf(r, i + 1).loss) }))
const SMOOTH: Series[] = RAW.map(s => ({ name: s.name, values: smooth(s.values, WEIGHT) }))
const TONES = ["agent", "accent", "good"] as const
const range = (lines: Series[]) => { const all = lines.flatMap(s => s.values); return { lo: Math.min(...all), hi: Math.max(...all) } }

/** A chart's furniture, the same for every way of drawing its lines: numbers up the side, steps along the bottom, and the runs with their latest value. */
function Frame({ width, rows, lo, hi, log, body }: { width: number; rows: number; lo: number; hi: number; log: boolean; body: (cols: number) => ReactNode }) {
  const c = useTheme()
  const marks = ticks(lo, hi, log), frac = scaleOf(lo, hi, log)
  const labels = new Map<number, string>()
  for (const v of marks) { const r = Math.min(rows - 1, Math.max(0, Math.floor((1 - frac(v)) * rows))); if (!labels.has(r)) labels.set(r, figure(v)) }
  const gutter = Math.max(...[...labels.values()].map(l => l.length), 1) + 1
  const cols = Math.max(8, width - gutter - 1)
  let under = " ".repeat(cols)
  for (const step of [1, 60, 120, 180, 240]) {
    const text = String(step), at = Math.min(cols - text.length, Math.max(0, Math.round(((step - 1) / (STEPS - 1)) * (cols - 1)) - (step === 1 ? 0 : Math.floor(text.length / 2))))
    under = under.slice(0, at) + text + under.slice(at + text.length)
  }
  return <box flexShrink={0}>
    <box flexDirection="row" height={rows} flexShrink={0}>
      <box width={gutter + 1} flexShrink={0}>{Array.from({ length: rows }, (_, r) => <text key={r} wrapMode="none" selectable={false}>
        <span fg={c.faint}>{(labels.get(r) ?? "").padStart(gutter - 1) + " "}</span><span fg={c.border}>{labels.has(r) ? "┤" : "│"}</span>
      </text>)}</box>
      <box width={cols} height={rows} flexShrink={0}>{body(cols)}</box>
    </box>
    <text fg={c.border} wrapMode="none" selectable={false}>{" ".repeat(gutter) + "└" + "─".repeat(cols)}</text>
    <text fg={c.faint} wrapMode="none" selectable={false}>{" ".repeat(gutter + 1) + under + "  step"}</text>
    <text wrapMode="none" selectable={false}>
      <span>{" ".repeat(gutter + 1)}</span>
      {RAW.map((s, i) => [<span key={`n${i}`} fg={c[TONES[i]!]}>{`● ${s.name} `}</span>, <span key={`v${i}`} fg={c.text} attributes={BOLD}>{figure(s.values.at(-1)!)}</span>, <span key={`g${i}`}>{"   "}</span>])}
    </text>
  </box>
}

/** Dots: what the board draws today, with the lines smoothed and the scale by powers of ten. */
function Dots({ cols, rows }: { cols: number; rows: number }) {
  const c = useTheme()
  const p = plotRows(SMOOTH.map(s => ({ name: s.name, values: s.values.map(v => Math.log10(v)) })), cols, rows)
  return <>{p.rows.map((row, r) => <text key={r} wrapMode="none" selectable={false}>{row.map((run, k) => <span key={k} fg={run.series < 0 ? c.faint : c[TONES[run.series]!]}>{run.text}</span>)}</text>)}</>
}

/**
 * The lines of a picture. With `fine`, every run's own values are drawn faintly under its smoothed line, over a
 * grid: that needs pixels small enough to tell a thin line from a thick one. Without it, the smoothed lines alone.
 */
function picture(c: ReturnType<typeof useTheme>, width: number, height: number, thick: number, fine: boolean) {
  const { lo, hi } = range(RAW)
  const smoothed = SMOOTH.map((s, i) => ({ values: s.values, color: hexRgb(c[TONES[i]!]), thick }))
  return rasterPlot({
    width, height, lo, hi, log: true, background: hexRgb(c.panel), pad: Math.ceil(thick),
    grid: fine ? { values: ticks(lo, hi, true), at: [0.25, 0.5, 0.75], color: hexRgb(c.border) } : undefined,
    lines: fine ? [...RAW.map((s, i) => ({ values: s.values, color: hexRgb(c[TONES[i]!]), alpha: 0.3, thick: Math.max(1, thick * 0.45) })), ...smoothed] : smoothed,
  })
}

/** A picture in half blocks: two pixels in every character, each its own colour. Every terminal that shows colours shows these. */
function Blocks({ cols, rows }: { cols: number; rows: number }) {
  const c = useTheme()
  const image = useMemo(() => NativeImage.fromRgba(picture(c, cols, rows * 2, 1.1, false), cols, rows * 2), [c, cols, rows])
  return <image source={image} protocol="blocks" fit="fill" width={cols} height={rows} />
}

/** A picture in real pixels, where the terminal can show one. */
function Pixels({ cols, rows }: { cols: number; rows: number }) {
  const c = useTheme()
  const renderer = useRenderer()
  const { width: tw, height: th } = useTerminalDimensions()
  const res = (renderer as any).resolution as { width: number; height: number } | null | undefined
  const cw = PIXELS === "mark" || !res ? 16 : Math.max(4, Math.round(res.width / tw)), ch = PIXELS === "mark" || !res ? 32 : Math.max(8, Math.round(res.height / th))
  const image = useMemo(() => {
    if (PIXELS === "none") return undefined
    const w = cols * cw, h = rows * ch, data = picture(c, w, h, Math.max(2, cw / 5), true)
    if (PIXELS === "mark" && OUT) { writeFileSync(OUT, data); writeFileSync(OUT + ".json", JSON.stringify({ width: w, height: h, cols, rows })) }
    if (PIXELS !== "image") return undefined
    const made = NativeImage.fromRgba(data, w, h)
    if (process.env.PREVIEW_PNG) made.ensureEncodedPng()
    return made
  }, [c, cols, rows, cw, ch])
  if (PIXELS === "mark") return <>{Array.from({ length: rows }, (_, r) => <text key={r} fg={c.border} wrapMode="none" selectable={false}>{"░".repeat(cols)}</text>)}</>
  if (image) return <image source={image} fit="fill" width={cols} height={rows} />
  return <box flexGrow={1} justifyContent="center" paddingX={2}>{wrapText("This terminal cannot show a picture, so there is nothing to draw here. In a terminal that can (Ghostty, Kitty, iTerm2, WezTerm) this is where the chart is drawn in real pixels. The picture opened beside this window shows what that looks like.", cols - 4).map((row, i) => <text key={i} fg={c.muted} wrapMode="none">{row}</text>)}</box>
}

function Preview({ quit }: { quit: () => void }) {
  const c = THEMES[0]!
  const { width: W, height: H } = useTerminalDimensions()
  useKeyboard(e => { if (e.name === "q" || e.name === "escape" || (e.ctrl && e.name === "c")) quit() })
  const pw = Math.floor((W - 3) / 2), ph = Math.floor((H - 3) / 2), inner = cardInner(pw), rows = Math.max(5, ph - 7)
  const s = range(SMOOTH), r = range(RAW)
  const note = (text: string) => <text fg={c.faint} wrapMode="none" selectable={false}>{fit(text, inner)}</text>
  return <ThemeContext.Provider value={c}>
    <box width={W} height={H} backgroundColor={c.bg}>
      <box height={2} flexShrink={0} paddingLeft={1}>
        <text wrapMode="none"><span fg={c.accent} attributes={BOLD}>◆ The same three runs, drawn four ways</span><span fg={c.faint}>{`   loss of ${RUNS.length} runs, ${STEPS} steps each`}</span></text>
      </box>
      <box flexDirection="row" height={ph} flexShrink={0}>
        <box width={pw} marginLeft={1}><Card kind="muted" title="1  Now" right="every terminal" width={pw}>
          {note("dots · every value as it is · straight scale")}
          <Plot series={RAW} x="step" width={inner} height={rows + 1} maxCols={160} />
        </Card></box>
        <box width={pw} marginLeft={1}><Card kind="agent" title="2  Dots, drawn better" right="every terminal" width={pw}>
          {note(`dots · smoothed (${WEIGHT}) · scale by powers of ten`)}
          <Frame width={inner} rows={rows} lo={s.lo} hi={s.hi} log body={cols => <Dots cols={cols} rows={rows} />} />
        </Card></box>
      </box>
      <box flexDirection="row" height={ph} flexShrink={0}>
        <box width={pw} marginLeft={1}><Card kind="agent" title="3  Blocks of colour" right="every terminal" width={pw}>
          {note(`two pixels a character · smoothed (${WEIGHT}) · scale by powers of ten`)}
          <Frame width={inner} rows={rows} lo={r.lo} hi={r.hi} log body={cols => <Blocks cols={cols} rows={rows} />} />
        </Card></box>
        <box width={pw} marginLeft={1}><Card kind="accent" title="4  Real pixels" right="needs a terminal that shows pictures" width={pw}>
          {note(`a picture in the pane · smoothed (${WEIGHT}) over every value as it is · scale by powers of ten`)}
          <Frame width={inner} rows={rows} lo={r.lo} hi={r.hi} log body={cols => <Pixels cols={cols} rows={rows} />} />
        </Card></box>
      </box>
      <box height={1} flexShrink={0} paddingLeft={1}><text fg={c.faint} wrapMode="none" selectable={false}>Q quit</text></box>
    </box>
  </ThemeContext.Provider>
}

if (!process.stdout.isTTY || !process.stdin.isTTY) { console.error("The preview needs an interactive terminal: bun tools/chart-preview.tsx"); process.exit(2) }
const renderer = await createCliRenderer({ exitOnCtrlC: false, exitSignals: [], targetFps: 30, openConsoleOnError: false, autoFocus: false })
const root = createRoot(renderer)
let leaving = false
const quit = () => { if (leaving) return; leaving = true; try { root.unmount() } catch { /* already gone */ } try { renderer.destroy() } catch { /* already gone */ } setTimeout(() => process.exit(0), 80) }
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, quit)
root.render(<Preview quit={quit} />)
