/**
 * The Analytics page of a conversation that leads research: its paths in lines of work (board/lines.ts), each with
 * what it took and what came of it, and beside them a map on which paths with tasks alike lie near each other.
 * It is a page of its own, in a tab of its own, and stands as the run stands: it looks again when a path starts or
 * ends and when the score file is written.
 *
 * The person asked for it as a tab or page of its own and not as a part of the Board, with the detailed analysis
 * shown as the run goes (2026-12-09), after a mockup of the rows.
 */
import { useEffect, useMemo, useRef, useState } from "react"
import { statSync } from "node:fs"
import { join } from "node:path"
import type { BoxRenderable, MouseEvent } from "@opentui/core"
import { readScoreFile } from "../board/judge"
import { linesHead, linesOf, lineTitle } from "../board/lines"
import { linePaths } from "../collab/lines"
import { rowWriters } from "../board/provenance"
import { plain, useApp, useKeys, useTheme, useTopic } from "./context"
import { BOLD } from "./primitives"
import { Picture, useImageMode } from "./kit/chart"
import { SCORE_FILE } from "../core/name"
import { fit } from "./kit/layout"
import { linesRows, mapDots, pathAt, type LineTone } from "./kit/lines-view"
import { hexRgb, mixRgb, rasterDots } from "./kit/raster"

/** How often the page looks whether the score file was written, in milliseconds. */
const LOOK_MS = 5000
const PAD = 3
/** The columns a row of a line needs for its bar and its facts in their short form. */
const ROWS_NEED = 64

export function AnalyticsPane({ sessionId, width, height }: { sessionId: string; width: number; height: number }) {
  const app = useApp(), c = useTheme(), mode = useImageMode()
  const at = useTopic("sessions")
  const [tick, setTick] = useState(0)
  useEffect(() => { const timer = setInterval(() => setTick(n => n + 1), LOOK_MS); return () => clearInterval(timer) }, [])
  const cwd = app.lab.session(sessionId)?.record.cwd ?? (() => { try { return app.lab.store.session(sessionId)?.cwd } catch { return undefined } })()
  // the score file is read again only when it was written since the last look
  const written = useMemo(() => { try { const s = statSync(join(cwd ?? "", SCORE_FILE)); return `${s.size}:${s.mtimeMs}` } catch { return "" } }, [cwd, tick])
  const read = useMemo(() => { try { return cwd ? readScoreFile(cwd) : undefined } catch { return undefined } }, [cwd, written])
  const tasks = useRef(new Map<string, string>()).current
  const x = useMemo(() => { try { return linesOf(linePaths(app.lab.store, sessionId, read, tasks, cwd ? rowWriters(cwd) : undefined)) } catch { return linesOf([]) } }, [sessionId, at, read, tick])

  // the chosen line is kept by its name: lines change their order as attempts are written
  const [chosenName, choose] = useState<string | undefined>()
  const [picked, pick] = useState<string | undefined>()
  const byPath = picked ? x.paths.findIndex(p => p.name === picked) : -1
  const chosen = Math.max(0, byPath >= 0 ? x.lineOf[byPath]! : x.lines.findIndex(l => l.name === chosenName || l.paths.some(i => x.paths[i]!.name === chosenName)))
  const move = (by: number) => { const next = x.lines[Math.max(0, Math.min(x.lines.length - 1, chosen + by))]; if (next) { choose(next.name); pick(undefined) } }
  useKeys(e => {
    if (plain(e, "j") || plain(e, "down")) { e.preventDefault(); move(1) }
    else if (plain(e, "k") || plain(e, "up")) { e.preventDefault(); move(-1) }
  })

  const inner = Math.max(10, width - 4), now = Date.now()
  // a square picture is about twice as many characters wide as it is tall
  const cw = mode.cell?.w ?? 1, ch = mode.cell?.h ?? 2
  // beside the rows where the rows keep the width their sentences need, above them in a tall narrow pane, and else not drawn
  const beside = Math.min(Math.floor(inner * 0.42), inner - 3 - ROWS_NEED)
  const side = x.paths.length >= 3 && beside >= 30 && height >= 16
  const top = x.paths.length >= 3 && !side && inner >= 40 && height >= 30
  const mapRows = side ? Math.max(8, Math.min(height - 7, Math.round((beside * cw) / ch))) : top ? Math.max(8, Math.min(Math.floor(height / 3), Math.round((inner * cw) / ch))) : 0
  const mapCols = mapRows ? Math.max(16, Math.min(side ? beside : inner, Math.round((mapRows * ch) / cw))) : 0
  const rowsW = side ? inner - mapCols - 3 : inner
  const rows = useMemo(() => linesRows(x, chosen, rowsW, now), [x, chosen, rowsW, Math.floor(now / 60_000)])
  const tone: Record<LineTone, string> = { text: c.text, bold: c.text, muted: c.muted, faint: c.faint, run: c.agent, good: c.good, star: c.accent }

  const bg = hexRgb(c.bg)
  const draw = (w: number, h: number, fine: boolean) => rasterDots({
    width: w, height: h, background: bg, pad: fine ? Math.max(8, Math.round(Math.min(w, h) / 24)) : PAD,
    dots: mapDots(x, chosen, { radius: fine ? Math.max(3, Math.min(w, h) / 75) : 0.8, plain: mixRgb(bg, hexRgb(c.muted), 0.55), chosen: hexRgb(c.agent), ring: hexRgb(c.text), ...(picked ? { picked } : {}) }),
  })
  const mapId = `${chosen}:${picked ?? ""}:${c.name}:${x.paths.map((p, i) => `${x.at[i]?.[0].toFixed(3)},${x.at[i]?.[1].toFixed(3)},${x.lineOf[i]},${p.improved ? 1 : 0}`).join(";")}`
  const mapBox = useRef<BoxRenderable>(null)
  const onMap = (e: MouseEvent) => {
    const box = mapBox.current
    if (e.button !== 0 || !box) return
    e.stopPropagation()
    // the picture the click fell on, in the pixels it was drawn with (Picture in kit/chart.tsx)
    const fine = !!mode.cell, pw = mapCols * cw, ph = fine ? mapRows * ch : mapRows * 2
    const px = (e.x - box.x + 0.5) * cw, py = (e.y - box.y + 0.5) * (fine ? ch : 2)
    const found = pathAt(x, px, py, pw, ph, Math.max(cw, fine ? ch : 2) * 2.5, fine ? Math.max(8, Math.round(Math.min(pw, ph) / 24)) : PAD)
    if (found !== undefined) { pick(x.paths[found]!.name); choose(x.lines[x.lineOf[found]!]!.name) }
  }
  const line = x.lines[chosen]
  const caption = picked && byPath >= 0 ? `${picked} · in the line of ${line?.name}` : line ? `In colour: ${lineTitle(line)}` : ""
  const map = mapRows ? <box width={mapCols} flexShrink={0}>
    <box ref={mapBox} width={mapCols} height={mapRows} flexShrink={0} onMouseDown={onMap}><Picture draw={draw} id={mapId} width={mapCols} height={mapRows} /></box>
    <text wrapMode="none" selectable={false} fg={c.text}>{fit(caption, mapCols)}</text>
    <text wrapMode="none" selectable={false} fg={c.faint}>{fit("Close dots have tasks worded alike.", mapCols)}</text>
    <text wrapMode="none" selectable={false} fg={c.faint}>{fit("A ring: the path improved the best.", mapCols)}</text>
  </box> : null
  const list = <scrollbox focusable={false} flexGrow={1} minHeight={0} verticalScrollbarOptions={{ visible: false }}>
    {rows.map(row => <box key={row.key} height={1} flexShrink={0} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); choose(x.lines[row.line]!.name); pick(row.path) } }}>
      <text wrapMode="none" selectable={false}>{row.parts.map((part, n) => <span key={n} fg={tone[part.tone]} attributes={part.tone === "bold" ? BOLD : 0}>{part.t}</span>)}</text>
    </box>)}
  </scrollbox>
  return <box width={width} height={height} paddingLeft={2} paddingRight={2} paddingTop={1} overflow="hidden">
    <text wrapMode="none" selectable={false} fg={c.text} attributes={BOLD}>{fit("Lines of work", inner)}</text>
    {/* the two sentences on one row where they fit, and on a row each where they do not */}
    {(Bun.stringWidth(linesHead(x)) <= inner ? [linesHead(x)] : linesHead(x).split(/(?<=\.) /)).map((said, n) => <text key={n} wrapMode="none" selectable={false} fg={c.muted}>{fit(said, inner)}</text>)}
    {x.paths.length ? <box flexGrow={1} minHeight={0} marginTop={1} flexDirection={side ? "row" : "column"} gap={side ? 3 : 1}>
      {map}
      {list}
    </box> : <box flexGrow={1} />}
    {x.paths.length ? <text wrapMode="none" selectable={false} fg={c.faint}>{fit(mapRows ? "A click on a row or on a dot chooses its line · J and K move" : "A click on a row chooses its line · J and K move", inner)}</text> : null}
  </box>
}
