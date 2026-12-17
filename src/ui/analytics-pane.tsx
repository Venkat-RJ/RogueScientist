/**
 * The Analytics page of a conversation that leads research: every attempt and idea placed by what its note says
 * (board/space.ts), alike notes together in approaches.
 *
 * At the top a line of figures. On the left the map, coloured by score, by model or by approach, which the wheel
 * zooms and a drag moves, with the best few approaches named on it and what is under the pointer said beside it. On
 * the right, each in a box: how the best was reached, where the scores landed and how new the tries were, what each
 * approach gained in the last quarter of the run (Information yield), and where each model's tries landed (Model
 * territory). Shown to the owner as a mockup and built at their yes on 2026-12-17, in place of the lists of groups,
 * models and attempts, the lanes of time and the long lines of words that stood here before.
 *
 * What is drawn is computed in kit/space-view.ts (the map), kit/space-parts.ts (the approaches, their names on the map,
 * the figures, Information yield), kit/space-time.ts (how the best was reached), kit/space-charts.ts (the charts) and
 * kit/space-territory.ts (Model territory).
 *
 * Uses local word matching and latent projection unless an embedding service is explicitly configured.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { statSync } from "node:fs"
import { join } from "node:path"
import type { BoxRenderable, KeyEvent, MouseEvent } from "@opentui/core"
import { readScoreFile } from "../board/judge"
import { rowWriters, seenTimes } from "../board/provenance"
import { NOVELTY_CUT } from "../board/novelty"
import { spaceOf, WORDS_LABEL } from "../board/space"
import { collectSpacePoints } from "../collab/space"
import { precise } from "../core/format"
import { agentMark } from "../core/marks"
import { SCORE_FILE } from "../core/name"
import { configuredEmbedCache, embedTexts } from "../providers/embed"
import { plain, useApp, useKeys, useStoreStamp, useTheme, useTopic } from "./context"
import { Section } from "./section"
import { Picture, useImageMode } from "./kit/chart"
import { fit } from "./kit/layout"
import { dotsPlace, hexRgb, rasterDots } from "./kit/raster"
import { barsAxis, drawNovelty, drawScale, drawScoreBars, inkOf, noveltySaid, noveltySeries, scoreBars } from "./kit/space-charts"
import { approachesOf, chip, drawLeaders, headSpans, mapCards, triesSaid, yieldNeeds, yieldRows } from "./kit/space-parts"
import { drawTerritory, territoriesOf, territoryRows } from "./kit/space-territory"
import { stepRows, stepsSaid } from "./kit/space-time"
import { embeddedOf, scoreFloor, shortName, spaceMap, vectorsFor, type ColorMode, type Embedded, type SpaceRow, type SpaceSpan, type SpaceTone } from "./kit/space-view"
import {
  WHOLE, bestBefore, hoverLines, hoverRows, isWhole, keepView, panBy, placeAt, pointNear, viewOn, zoomAt, zoomOf,
  type MapFrame, type MapView,
} from "./kit/space-zoom"
import { BOLD } from "./primitives"

const LOOK_MS = 5000
const PAD = 3
const COLOR_MODES: readonly ColorMode[] = ["score", "model", "basin"]
const COLOR_SAID: Record<ColorMode, string> = { score: "score", model: "model", basin: "approach" }
/** How much nearer one turn of the wheel brings the map, and one press of + or -. */
const WHEEL = 1.25
const KEY_ZOOM = 1.6
/** Turns of the wheel and moves of a drag are gathered this long before the map is drawn again: each drawing of 100,000 tries takes a tenth of a second. */
const SETTLE_MS = 40
/** Two clicks this close together are a double click. */
const DOUBLE_MS = 400
/** The columns the map and the boxes beside it need side by side; in fewer, the boxes stand under the map. */
const SIDE_W = 120
/** How many approaches are named on the map. */
const CARDS = 4
/** The rows of the pictures of the charts. */
const CHART_ROWS = 6

const typed = (e: KeyEvent, ...keys: string[]) => !e.ctrl && !e.meta && !e.option && (keys.includes(e.name) || keys.includes(e.sequence ?? ""))
const wide = (s: string) => Bun.stringWidth(s)

export function AnalyticsPane({ sessionId, width, height }: { sessionId: string; width: number; height: number }) {
  const app = useApp(), c = useTheme(), mode = useImageMode()
  const at = useTopic("sessions")
  const [tick, setTick] = useState(0)
  useEffect(() => { const timer = setInterval(() => setTick(n => n + 1), LOOK_MS); return () => clearInterval(timer) }, [])

  const stamp = useStoreStamp(tick)
  const cwd = app.lab.session(sessionId)?.record.cwd ?? (() => { try { return app.lab.store.session(sessionId)?.cwd } catch { return undefined } })()
  const written = useMemo(() => { try { const s = statSync(join(cwd ?? "", SCORE_FILE)); return `${s.size}:${s.mtimeMs}` } catch { return "" } }, [cwd, tick])
  const read = useMemo(() => { try { return cwd ? readScoreFile(cwd) : undefined } catch { return undefined } }, [cwd, written])
  const tasks = useRef(new Map<string, string>()).current

  // Re-collect points only when the database stamp, sessions topic, or score file actually changed.
  const collected = useMemo(() => {
    try { return collectSpacePoints(app.lab.store, sessionId, read, { tasks, writers: cwd ? rowWriters(cwd) : undefined, seen: cwd ? seenTimes(cwd, { watched: true }) : undefined }) }
    catch { return { points: [], goal: "max" as const } }
  }, [sessionId, at, stamp, read, cwd])

  // Lightweight signature so React never builds a multi-megabyte string on 100k-attempt runs.
  const backendKey = configuredEmbedCache(app.lab.config)?.cacheKey
  const textSig = `${sessionId}:${backendKey ?? "local"}:${collected.points.length}:${collected.points[0]?.id ?? ""}:${collected.points.at(-1)?.id ?? ""}:${written}:${stamp}`
  const [embedded, setEmbedded] = useState<{ kept: Embedded; label: string; backendKey: string } | undefined>()
  useEffect(() => {
    if (!backendKey || !collected.points.length) { setEmbedded(undefined); return }
    const ac = new AbortController()
    const texts = collected.points.map(p => p.text)
    void embedTexts(texts, { config: app.lab.config, store: app.lab.store, signal: ac.signal })
      .then(res => { if (!ac.signal.aborted && res) setEmbedded({ backendKey, kept: embeddedOf(textSig, texts, res.vectors), label: res.label }) })
      .catch(() => { /* offline fallback stays active */ })
    return () => ac.abort()
  }, [textSig])

  const vectors = useMemo(() => vectorsFor(collected.points, textSig, embedded?.backendKey === backendKey ? embedded?.kept : undefined), [embedded, textSig, collected.points])
  const space = useMemo(
    () => spaceOf(collected.points, { goal: collected.goal, vectors, spaceLabel: embedded?.label }),
    [collected.points, collected.goal, vectors, embedded?.label],
  )
  const before = useMemo(() => bestBefore(space), [space])
  const ap = useMemo(() => approachesOf(space), [space])
  const territories = useMemo(() => territoriesOf(space, ap), [space, ap])
  const bars = useMemo(() => scoreBars(space), [space])
  const novelty = useMemo(() => noveltySeries(space), [space])

  const [colorMode, setColorMode] = useState<ColorMode>("score")
  const [showTrails, setShowTrails] = useState(false)
  const [chosenLabel, setChosenLabel] = useState<string | undefined>()
  const [pickedIndex, setPickedIndex] = useState<number | undefined>()

  // The part of the map in view. The wheel and a drag ask for a new view often; it is drawn once they pause.
  const [view, setView] = useState<MapView>(WHOLE)
  const pending = useRef<MapView | undefined>(undefined)
  const settle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const viewNow = () => pending.current ?? view
  const askView = (next: MapView) => {
    pending.current = next
    if (settle.current) return
    settle.current = setTimeout(() => { settle.current = undefined; const v = pending.current; pending.current = undefined; if (v) setView(v) }, SETTLE_MS)
  }
  useEffect(() => () => { if (settle.current) clearTimeout(settle.current) }, [])
  const [hover, setHover] = useState<{ index: number; col: number; row: number } | undefined>()

  // the approach chosen: that of the try picked, or the one chosen by name, or else the one that came nearest the goal
  const chosen = (pickedIndex !== undefined ? ap.of.get(space.basinOf[pickedIndex]!) : undefined)
    ?? ap.list.find(a => space.basins[a.basin]?.label === chosenLabel) ?? ap.list[0]
  const choose = (basin: number | undefined) => {
    const b = basin !== undefined ? space.basins[basin] : undefined
    if (!b) return
    setChosenLabel(b.label); setPickedIndex(undefined)
  }

  const openSession = (sid: string | undefined) => {
    if (!sid) return
    const ws = app.workspace
    if (ws.locate(sid)) return
    const rec = app.lab.session(sid)?.record ?? app.lab.store.session(sid)
    if (!rec) return
    ws.newTab(rec.cwd, rec.title.slice(0, 28) || "Path", { type: "session", sessionId: sid }, rec.space ?? "laboratory")
  }
  const openSelected = () => {
    if (pickedIndex !== undefined && space.points[pickedIndex]?.sessionId) { openSession(space.points[pickedIndex]!.sessionId); return }
    if (chosen) openSession(space.basins[chosen.basin]?.paths[0]?.sessionId)
  }
  const move = (by: number) => {
    if (!ap.list.length) return
    const k = chosen ? ap.list.indexOf(chosen) : -1
    choose(ap.list[Math.max(0, Math.min(ap.list.length - 1, k + by))]!.basin)
  }
  // zoom onto the try picked, or else onto the approach chosen
  const zoomToChosen = () => {
    if (pickedIndex !== undefined) { const [x, y] = space.at[pickedIndex] ?? [0.5, 0.5]; setView(keepView({ side: 1 / 12, x: x - 1 / 24, y: y - 1 / 24 })) }
    else if (chosen) setView(viewOn(space, chosen.members))
  }

  useKeys(e => {
    if (plain(e, "j") || plain(e, "down")) { e.preventDefault(); move(1) }
    else if (plain(e, "k") || plain(e, "up")) { e.preventDefault(); move(-1) }
    else if (plain(e, "c")) { e.preventDefault(); setColorMode(prev => COLOR_MODES[(COLOR_MODES.indexOf(prev) + 1) % COLOR_MODES.length]!) }
    else if (plain(e, "t")) { e.preventDefault(); setShowTrails(prev => !prev) }
    else if (typed(e, "+", "=")) { e.preventDefault(); setView(zoomAt(viewNow(), 0.5, 0.5, KEY_ZOOM)) }
    else if (typed(e, "-", "_")) { e.preventDefault(); setView(zoomAt(viewNow(), 0.5, 0.5, 1 / KEY_ZOOM)) }
    else if (typed(e, "0")) { e.preventDefault(); setView(WHOLE) }
    else if (plain(e, "z")) { e.preventDefault(); zoomToChosen() }
    else if (plain(e, "enter") || plain(e, "return")) { e.preventDefault(); openSelected() }
  })

  // ---- the layout ----
  const now = Date.now()
  const inner = Math.max(10, width - 2)
  const cw = mode.cell?.w ?? 1, ch = mode.cell?.h ?? 2, fine = !!mode.cell
  const bodyH = Math.max(4, height - 3)
  const drawn = space.points.length >= 2 && inner >= 40 && bodyH >= 12
  const side = drawn && inner >= SIDE_W && bodyH >= 24
  const leftW = side ? Math.floor(inner * 0.47) : inner
  const colW = side ? inner - leftW - 1 : inner
  const rowsW = colW - 4
  const mapBoxH = !drawn ? 0 : side ? bodyH : Math.max(10, Math.floor(bodyH * 0.55))
  const mapCols = leftW - 2, mapRows = Math.max(0, mapBoxH - 2 - 3)

  // the boxes beside the map (or under it), each only where it has something to show and the room for it
  const stepsNeed = useMemo(() => stepRows(space, 999, 999).length, [space])
  const yieldNeed = useMemo(() => yieldNeeds(space, ap), [space, ap])
  const room = side ? bodyH : bodyH - mapBoxH
  const stepsH = stepsNeed ? Math.min(stepsNeed + 2, Math.min(11, Math.max(6, Math.floor(bodyH * 0.27))), room) : 0
  const chartsH = bars.scored && room - stepsH >= CHART_ROWS + 3 ? CHART_ROWS + 3 : 0
  const rest = room - stepsH - chartsH
  const terrMin = 2 + Math.max(9, territories.list.length + 5)
  const terrWanted = territories.list.length > 0 && rest >= terrMin + (yieldNeed ? 4 : 0)
  const yieldH = yieldNeed && rest >= 4 ? Math.max(4, Math.min(yieldNeed + 2, rest - (terrWanted ? terrMin : 0))) : 0
  const terrH = terrWanted ? rest - yieldH : 0
  const halfW = Math.floor((colW - 1) / 2), barsW = halfW - 4, novelW = colW - 1 - halfW - 4
  const picRows = Math.max(0, terrH - 2)
  const picCols = Math.min(Math.floor(rowsW * 0.42), Math.round((picRows * ch) / cw))
  const legendW = Math.max(10, rowsW - picCols - 2)

  const frame: MapFrame = useMemo(() => {
    const pw = mapCols * cw, ph = fine ? mapRows * ch : mapRows * 2
    return { cols: mapCols, rows: mapRows, pw, ph, pad: fine ? Math.max(10, Math.round(Math.min(pw, ph) / 28)) : PAD }
  }, [mapCols, mapRows, cw, ch, fine])
  const cards = useMemo(() => (mapRows >= 4 ? mapCards(space, view, frame, ap, { most: CARDS, chosen: chosen?.basin }) : []), [space, view, frame, ap, mapRows, chosen?.basin])

  const tone: Record<SpaceTone, string> = {
    text: c.text, bold: c.text, muted: c.muted, faint: c.faint, run: c.agent, good: c.good, warn: c.warn, star: c.accent, error: c.error, ink: c.bg, track: c.raised,
  }
  const ink = inkOf(c)
  const bg = hexRgb(c.bg)

  // ---- the map ----
  const palette = { bg, muted: hexRgb(c.muted), agent: hexRgb(c.agent), good: hexRgb(c.good), warn: hexRgb(c.warn), accent: hexRgb(c.accent), ring: hexRgb(c.text) }
  const draw = (w: number, h: number, isFine: boolean) => {
    const pad = isFine ? Math.max(10, Math.round(Math.min(w, h) / 28)) : PAD
    const radius = isFine ? Math.max(3.2, Math.min(w, h) / 88) : 0.85
    const m = spaceMap(space, { colorMode, showTrails, chosenBasin: chosen?.basin ?? 0, pickedIndex, radius, palette, view })
    // a glow only round the brighter new bests, no web between alike tries and no haze: the map was noisy (2026-12-17)
    const dots = m.dots.map(d => (d.star || d.reticle ? d : { ...d, glow: 0 }))
    const out = rasterDots({ width: w, height: h, background: bg, pad, dots, cloud: m.cloud, trails: m.trails, edges: [] })
    if (isFine) drawLeaders(out, w, h, cards, mapCols, mapRows, pad, bg)
    return out
  }
  const viewKey = isWhole(view) ? "all" : `${view.x.toFixed(5)},${view.y.toFixed(5)},${view.side.toFixed(5)}`
  const mapId = `${colorMode}:${showTrails ? 1 : 0}:${chosen?.basin ?? ""}:${pickedIndex ?? ""}:${c.name}:${space.spaceLabel}:${space.points.length}:${viewKey}:${cards.map(k => `${k.basin}@${k.col},${k.row}`).join(";")}:${space.at.slice(0, 40).map(p => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(";")}`

  const mapBox = useRef<BoxRenderable>(null)
  const drag = useRef<{ col: number; row: number; view: MapView; moved: boolean } | undefined>(undefined)
  const lastClick = useRef<{ at: number; col: number; row: number } | undefined>(undefined)
  const cellOf = (e: MouseEvent) => { const box = mapBox.current; return box ? { col: e.x - box.x, row: e.y - box.y } : undefined }
  const reach = () => (2 * Math.max(frame.pw / frame.cols, frame.ph / frame.rows)) / dotsPlace(frame.pw, frame.ph, frame.pad).size
  const nearAt = (col: number, row: number, v: MapView) => { const [fx, fy] = placeAt(col, row, frame); return pointNear(space, v, fx, fy, reach()) }

  const onWheel = (e: MouseEvent) => {
    const cell = cellOf(e)
    if (!cell || !e.scroll) return
    e.stopPropagation()
    if (e.scroll.direction !== "up" && e.scroll.direction !== "down") return
    const [fx, fy] = placeAt(cell.col, cell.row, frame)
    askView(zoomAt(viewNow(), fx, fy, e.scroll.direction === "up" ? WHEEL : 1 / WHEEL))
    setHover(undefined)
  }
  const onDown = (e: MouseEvent) => {
    const cell = cellOf(e)
    if (e.button !== 0 || !cell) return
    e.stopPropagation()
    const was = lastClick.current
    if (was && Date.now() - was.at < DOUBLE_MS && Math.abs(was.col - cell.col) <= 1 && Math.abs(was.row - cell.row) <= 1) {
      lastClick.current = undefined
      drag.current = undefined
      setView(WHOLE)
      return
    }
    lastClick.current = { at: Date.now(), ...cell }
    drag.current = { ...cell, view: viewNow(), moved: false }
  }
  const onDrag = (e: MouseEvent) => {
    const cell = cellOf(e), d = drag.current
    if (!cell || !d) return
    e.stopPropagation()
    const dc = cell.col - d.col, dr = cell.row - d.row
    if (!dc && !dr) return
    d.moved = true
    const size = dotsPlace(frame.pw, frame.ph, frame.pad).size
    askView(panBy(d.view, (dc * frame.pw) / frame.cols / size, (-dr * frame.ph) / frame.rows / size))
    setHover(undefined)
  }
  const onUp = (e: MouseEvent) => {
    const cell = cellOf(e), d = drag.current
    drag.current = undefined
    if (!cell || !d || d.moved) return
    e.stopPropagation()
    const found = nearAt(cell.col, cell.row, viewNow())
    if (found !== undefined) setPickedIndex(found)
  }
  const onMove = (e: MouseEvent) => {
    const cell = cellOf(e)
    if (!cell || drag.current) return
    const found = nearAt(cell.col, cell.row, viewNow())
    if (found === undefined) { if (hover) setHover(undefined); return }
    if (!hover || hover.index !== found || hover.col !== cell.col || hover.row !== cell.row) setHover({ index: found, ...cell })
  }

  const hoverBox = (() => {
    if (!hover || !mapRows) return null
    const lines = hoverLines(space, hover.index, before, now)
    if (!lines.length) return null
    // the box keeps inside the map: the boxes beside it are drawn after it and would cover what reached over them
    const most = Math.max(16, Math.min(84, mapCols))
    const rows = hoverRows(lines, most - 4)
    const w = Math.min(most, Math.max(...rows.map(r => wide(r.text))) + 4)
    const h = rows.length + 2
    const left = hover.col + 2 + w <= mapCols ? hover.col + 2 : Math.max(0, mapCols - w)
    const topAt = hover.row + 1 + h <= mapRows ? hover.row + 1 : Math.max(0, hover.row - h)
    const p = space.points[hover.index]!
    return <box position="absolute" left={left} top={topAt} zIndex={20} width={w} height={h} border borderStyle="rounded" borderColor={c.agent} backgroundColor={c.panel} paddingLeft={1}>
      {rows.map((r, n) => <text key={n} wrapMode="none" selectable={false} fg={r.line === 0 ? (p.isNewBest ? c.good : c.text) : r.line === 1 ? c.text : c.muted} attributes={r.line === 0 ? BOLD : 0}>{r.text}</text>)}
    </box>
  })()

  // ---- rows of words ----
  const spansView = (parts: SpaceSpan[], room: number) => {
    let left = room
    return <text wrapMode="none" selectable={false}>
      {parts.map((part, n) => {
        if (left <= 0) return null
        const t = fit(part.t, left); left -= wide(t)
        return <span key={n} fg={part.color ?? tone[part.tone ?? "text"]} bg={part.bg} attributes={part.bold || part.tone === "bold" ? BOLD : 0}>{t}</span>
      })}
    </text>
  }
  const rowView = (row: SpaceRow, room: number) => <box key={row.key} height={1} flexShrink={0}
    onMouseDown={e => { if (e.button !== 0) return; e.stopPropagation(); if (row.pointIndex !== undefined) setPickedIndex(row.pointIndex); else if (row.basin !== undefined) choose(row.basin) }}>
    {spansView(row.parts, room)}
  </box>
  /** A box of a fixed height, its name in its top edge. */
  const boxed = (key: string, h: number, w: number, title: string, right: string, body: ReactNode, pad = 1) => h > 0
    ? <box key={key} height={h} width={w} flexShrink={0}><Section title={title} right={right} width={w} grow pad={pad}>{body}</Section></box>
    : null

  // ---- under the map: the try picked or the approach chosen, and what the colours say ----
  const pickedP = pickedIndex !== undefined ? space.points[pickedIndex] : undefined
  const chosenLine: SpaceSpan[] = pickedP
    ? (() => {
      const m = agentMark(pickedP.agent), id = pickedP.row !== undefined ? `#${pickedP.row.toLocaleString("en-US")}` : "an idea"
      const val = pickedP.excluded ? "taken back" : pickedP.score !== undefined ? precise(pickedP.score) : "no score yet"
      return [{ t: m.glyph + " ", color: m.color }, { t: `${id}  `, tone: "faint" }, { t: val, tone: pickedP.isNewBest ? "good" : "text", bold: true }, { t: `  ${pickedP.path || "lead"}  `, tone: "muted" }, { t: shortName(pickedP.note), tone: "text" }]
    })()
    : chosen ? [chip(chosen), { t: " " + chosen.name, tone: "text", bold: true }, { t: `   ${triesSaid(chosen.attempts)}`, tone: "muted" }, ...(chosen.best !== undefined ? [{ t: "   best ", tone: "faint" as const }, { t: precise(chosen.best), tone: "good" as const }] : [])]
    : []
  const marks: SpaceSpan[] = [{ t: "     " }, { t: "★", tone: "good" }, { t: " new best    ", tone: "faint" }, { t: "○", tone: "run" }, { t: " idea", tone: "faint" }]
  const legend = colorMode === "score"
    ? <box height={1} flexShrink={0} flexDirection="row">
      <text wrapMode="none" selectable={false} fg={c.muted}>{`${precise(scoreFloor(space) ?? 0)} `}</text>
      <Picture draw={(w, h) => drawScale(space, w, h, bg)} id={`scale:${c.name}:${space.points.length}:${space.bestScore}`} width={12} height={1} />
      {spansView([{ t: ` ${precise(space.bestScore ?? 0)}`, tone: "muted" }, ...marks], Math.max(1, mapCols - 2 - 13 - wide(precise(scoreFloor(space) ?? 0))))}
    </box>
    : <box height={1} flexShrink={0}>{spansView(colorMode === "model"
      ? [...territories.list.flatMap((t, k): SpaceSpan[] => [...(k ? [{ t: "   " }] : []), { t: t.glyph + " ", color: t.color }, { t: t.name, tone: "muted" }]), ...marks]
      : [{ t: "the colour of each approach, as on its number", tone: "muted" }, ...marks], mapCols - 2)}</box>
  const zoom = zoomOf(view)
  const mapRight = `${isWhole(view) ? "" : `${zoom < 10 ? zoom.toFixed(1) : Math.round(zoom)}× · 0 shows all · `}colour ${COLOR_SAID[colorMode]}`

  const map = drawn ? boxed("map", mapBoxH, leftW, "Map of what was tried", mapRight, <>
    <box ref={mapBox} width={mapCols} height={mapRows} flexShrink={0} position="relative"
      onMouseDown={onDown} onMouseDrag={onDrag} onMouseUp={onUp} onMouseDragEnd={onUp} onMouseMove={onMove} onMouseScroll={onWheel}
      onMouseOut={() => { if (hover) setHover(undefined) }}>
      <Picture draw={draw} id={mapId} width={mapCols} height={mapRows} />
      {cards.map(k => <box key={`c${k.basin}`} position="absolute" left={k.col} top={k.row} width={k.w} height={1} zIndex={10} backgroundColor={c.panel}
        onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); choose(k.basin) } }}>
        {spansView([chip(ap.of.get(k.basin)!), { t: k.text.slice(4), tone: k.number === 1 || k.basin === chosen?.basin ? "text" : "muted", bold: k.number === 1 || k.basin === chosen?.basin }], k.w)}
      </box>)}
      {hoverBox}
    </box>
    <text height={1} flexShrink={0} wrapMode="none" selectable={false} fg={c.border}>{"─".repeat(mapCols)}</text>
    <box paddingLeft={1} paddingRight={1} flexShrink={0}>
      <box height={1} flexShrink={0}>{spansView(chosenLine, mapCols - 2)}</box>
      {legend}
    </box>
  </>, 0) : null

  // ---- beside the map ----
  const steps = stepsH ? stepRows(space, rowsW, stepsH - 2) : []
  const charts = chartsH ? <box key="charts" height={chartsH} flexShrink={0} flexDirection="row" gap={1}>
    {boxed("bars", chartsH, halfW, "Where the scores landed", `${bars.scored.toLocaleString("en-US")} scores`, <>
      <box height={CHART_ROWS} flexShrink={0}><Picture draw={(w, h, f) => drawScoreBars(bars, w, h, f, ink)} id={`bars:${barsW}:${c.name}:${space.points.length}:${textSig}`} width={barsW} height={CHART_ROWS} /></box>
      {(() => { const axis = barsAxis(bars, barsW), k = axis.lastIndexOf("★"); return <text height={1} flexShrink={0} wrapMode="none" selectable={false}><span fg={c.faint}>{axis.slice(0, k)}</span><span fg={c.good}>{axis.slice(k)}</span></text> })()}
    </>)}
    {boxed("novel", chartsH, colW - 1 - halfW, "How new the tries were", "high: new", <>
      <box height={CHART_ROWS} flexShrink={0}><Picture draw={(w, h, f) => drawNovelty(novelty, NOVELTY_CUT, w, h, f, ink)} id={`novel:${novelW}:${c.name}:${space.points.length}:${textSig}`} width={novelW} height={CHART_ROWS} /></box>
      <text height={1} flexShrink={0} wrapMode="none" selectable={false} fg={c.muted}>{fit(noveltySaid(novelty, novelW), novelW)}</text>
    </>)}
  </box> : null
  const record = <box width={colW} flexShrink={0} minHeight={0}>
    {boxed("steps", stepsH, colW, "How the best was reached", stepsSaid(space, stepsH - 2), steps.map(r => rowView(r, rowsW)))}
    {charts}
    {boxed("yield", yieldH, colW, "Information yield", "score gains in the last quarter of attempts", yieldRows(space, ap, rowsW, yieldH - 2).map(r => rowView(r, rowsW)))}
    {boxed("territory", terrH, colW, "Model territory", "where each maker's tries landed on the map", <box flexDirection="row" gap={2} flexGrow={1} minHeight={0}>
      <box width={picCols} height={picRows} flexShrink={0}><Picture draw={(w, h, f) => drawTerritory(space, territories, w, h, f, bg)} id={`terr:${picCols}x${picRows}:${c.name}:${space.points.length}:${textSig}`} width={picCols} height={picRows} /></box>
      <box flexGrow={1} minHeight={0} overflow="hidden">{territoryRows(territories, ap, legendW).map(r => rowView(r, legendW))}</box>
    </box>)}
  </box>

  const hints: Array<[string, string]> = [["wheel", "zoom"], ["drag", "move"], ["point", "at a dot"], ["c", "colour"]]
  const hintSpans = hints.flatMap(([k, v], i): SpaceSpan[] => [{ t: k, tone: "muted" }, { t: ` ${v}${i < hints.length - 1 ? "     " : ""}`, tone: "faint" }])
  const hintsW = hintSpans.reduce((n, s) => n + wide(s.t), 0)
  // what placed the notes on the map, since a map by an embedding model and one by shared words are read differently
  const placed = `notes placed by ${space.spaceLabel === WORDS_LABEL ? "the words they share" : space.spaceLabel}`
  return <box width={width} height={height} paddingLeft={1} paddingRight={1} overflow="hidden">
    <box height={1} flexShrink={0}>{spansView(space.points.length ? headSpans(space, ap, now) : [{ t: "No tries and no ideas yet. The map is drawn from the second.", tone: "muted" }], inner)}</box>
    {drawn ? <box flexGrow={1} minHeight={0} marginTop={1} flexDirection={side ? "row" : "column"} gap={side ? 1 : 0}>
      {map}
      {record}
    </box> : <box flexGrow={1} />}
    {drawn ? <box height={1} flexShrink={0} flexDirection="row">
      {spansView(hintSpans, Math.min(hintsW, inner))}
      <box flexGrow={1} />
      {inner - hintsW >= wide(placed) + 4 ? spansView([{ t: placed, tone: "faint" }], wide(placed)) : null}
    </box> : null}
  </box>
}
