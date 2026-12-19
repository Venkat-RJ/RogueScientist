import { useEffect, useRef, useState } from "react"
import type { MouseEvent } from "@opentui/core"
import { gripOf, place, type Divider, type Pane, type Rect } from "../workspace/layout"
import type { Tab } from "../workspace/workspace"
import { tildify } from "../store/paths"
import { uid } from "../core/types"
import { ActiveContext, PaneCloseContext, PaneFramedContext, useApp, useTheme, useTopic, useTopicAtMost } from "./context"
import { BOLD, clamp, crop, cropStart, Spinner } from "./primitives"
import { HomePane } from "./home-pane"
import { SessionPane } from "./session-pane"
import { ActivityPane, DiffPane, FilePane, LogsPane, TerminalPane } from "./other-panes"
import { AgentsPane, atWork, atWorkText } from "./agents-pane"
import { BoardPane } from "./board-pane"
import { AnalyticsPane } from "./analytics-pane"
import { PriorPane } from "./prior-pane"
import { ComputePane } from "./compute-pane"
import { computeHeadlines } from "./compute-glance"
import { closePane, leadHere, openAnalytics, openCompute, openPrior } from "./actions"
import { sendsOf } from "./sends"
import { briefBeside } from "./kit/board"
import { latestBoard } from "../core/blocks"
import { sweepShells } from "./terminals"
import { Boundary, PaneError } from "./boundary"
import { AgentIcon } from "./agent-icon"
import { backToList, listBehind, OthersPane } from "./others-pane"
import { IdeasPane, ideasOfConversation } from "./ideas-pane"
import { SpentPane } from "./spent-pane"
import { ideasHead } from "./kit/ideas"
import { agentMark } from "../core/marks"
import { MANAGER_TITLE } from "../core/name"
import { FRAME_MIN_H, FRAME_MIN_W, sectionBottom } from "./kit/section"

/** Below this a pane's contents are not drawn at all: there is no room for them, and layout arithmetic must never go negative. */
const MIN_BODY_W = 12, MIN_BODY_H = 2
const contentKey = (pane: Pane) => { const c = pane.content; return c.type === "session" ? c.sessionId : c.type === "terminal" ? c.termId : c.type === "board" ? `board:${c.sessionId}` : c.type === "others" ? `others:${c.sessionId}` : c.type === "ideas" ? `ideas:${c.sessionId}` : c.type === "spent" ? `spent:${c.sessionId}` : c.type }

/** A pane's contents, fenced: an error in one pane is shown in that pane and logged, and everything else keeps working. */
function Body({ pane, tab, w, h, boxed }: { pane: Pane; tab: Tab; w: number; h: number; boxed?: boolean }) {
  if (w < MIN_BODY_W || h < MIN_BODY_H) return null
  return <Boundary where={`pane ${pane.content.type}`} resetKey={`${w}x${h}:${contentKey(pane)}`} fallback={(error, retry) => <PaneError error={error} retry={retry} width={w} />}>
    <PaneBody pane={pane} tab={tab} w={w} h={h} boxed={boxed} />
  </Boundary>
}

/**
 * The panes that draw each of their functions in a frame of its own, where a tile has the room: the title of the
 * pane then sits in the edge of its first frame, and no bar is drawn over it (kit/section.ts). In a narrow or low
 * tile, and in a floating pane, which has an edge already, they are drawn as before.
 */
const framesItself = (pane: Pane, w: number, h: number) => (pane.content.type === "others" || pane.content.type === "compute") ? w >= FRAME_MIN_W && h >= FRAME_MIN_H
  // the Spent pane is three rows of figures at the foot of its column, with the time worked in its edge: it has
  // the room for a frame in a lower tile too
  // so have the ideas, a few rows under the attempts
  : (pane.content.type === "spent" || pane.content.type === "ideas") && w >= FRAME_MIN_W && h >= 5

/**
 * The panes whose tile draws the frame around them: a conversation, the Agents pane, the Activity log and the
 * Analytics page. What is inside is as it was, row for row, and the bar of the pane is the upper edge of the frame.
 * A conversation that is alone on the screen keeps the whole of it and has no frame.
 */
const tileFrames = (pane: Pane, w: number, h: number, several: boolean) => w >= FRAME_MIN_W && h >= FRAME_MIN_H
  && (pane.content.type === "analytics" || pane.content.type === "prior" || (several && (pane.content.type === "session" || pane.content.type === "new" || pane.content.type === "agents" || pane.content.type === "logs")))

const at = (r: Rect) => ({ position: "absolute" as const, left: r.x, top: r.y, width: r.w, height: r.h })

/** What a pane's title bar says, and how urgent it is. */
function describe(app: ReturnType<typeof useApp>, pane: Pane, tab: Tab): { title: string; meta: string; short?: string[]; glyph: string; tone: "agent" | "warn" | "error" | "good" | "faint"; busy: boolean; named?: boolean
  /** What kind of pane it is, said first and in its own colour, so that panes side by side are told apart before a word of them is read: the agent of a conversation, or a word such as "Board". */
  agent?: string; kind?: string
  /** A helper's pane: whom it helps. */
  helps?: string } {
  const content = pane.content
  switch (content.type) {
    case "session": {
      const s = app.lab.session(content.sessionId)
      if (!s) return { title: "Missing conversation", meta: "", glyph: "·", tone: "faint", busy: false }
      const provider = app.lab.providers.get(s.record.provider)?.name ?? s.record.provider
      const model = s.record.model && s.record.model !== "default" ? ` · ${s.record.model}` : ""
      const attention = app.lab.attentionFor(content.sessionId)
      // a request can be open while the agent itself is idle (a helper request, a background subagent): that still needs the person
      const st = s.pending.length ? "waiting" : s.record.status
      // its agent's subagents and background jobs can still work after its turn has ended: that is work too
      const beside = atWork([s])
      const helping = app.helpers.running(content.sessionId).length > 0 || beside.subagents + beside.jobs > 0
      // a conversation that a workflow named after its role says the role once, in its title
      const role = s.record.role && !s.record.title.toLowerCase().startsWith(s.record.role.toLowerCase()) ? s.record.role + " · " : ""
      // a helper's pane says whose helper it is; its own name is at the front of the bar
      const lead = s.record.parentId ? app.lab.session(s.record.parentId) : undefined
      const helps = lead ? app.lab.providers.get(lead.record.provider)?.name ?? lead.record.provider : undefined
      return {
        title: s.record.title.replace(/^↳\s*/, ""), meta: `${role === "helper · " ? "" : role}${model.replace(/^ · /, "")}`, agent: provider, ...(helps ? { helps } : {}),
        short: [model.replace(/^ · /, "")],
        glyph: st === "waiting" ? "●" : st === "working" || helping ? "◐" : st === "error" ? "✗" : attention.some(a => a.kind === "completed" || a.kind === "question") ? "✓" : "·",
        tone: st === "waiting" ? "warn" : st === "working" || helping ? "agent" : st === "error" ? "error" : attention.length ? "good" : "faint", busy: st === "working",
      }
    }
    case "new": return { title: "New conversation", meta: tildify(tab.cwd), glyph: "+", tone: "faint", busy: false }
    case "logs": return { title: "Activity log", meta: content.sessionId ? app.lab.session(content.sessionId)?.record.title ?? "" : "all conversations", glyph: "≡", tone: "faint", busy: false, named: true }
    case "terminal": return { title: content.colabSignIn ? "Connect Google Colab" : "Terminal", meta: tildify(tab.cwd), glyph: "$", tone: "faint", busy: false }
    case "file": return { title: content.path.split("/").pop() ?? content.path, meta: tildify(content.path), glyph: "→", tone: "faint", busy: false }
    case "diff": return { title: "Git diff", meta: tildify(content.cwd), glyph: "±", tone: "faint", busy: false }
    case "activity": { const run = (content.runId ? app.collab.get(content.runId) : undefined) ?? app.collab.list()[0]; return { title: "Collaboration", meta: run?.name ?? "", glyph: "⇄", tone: run?.status === "running" ? "agent" : "faint", busy: run?.status === "running", named: true } }
    case "board": {
      const s = app.lab.session(content.sessionId)
      const title = s ? latestBoard(s.items)?.board.title : undefined
      // the board is the conversation's: its bar says whose it is, and takes the colour of work while that agent works
      return { title: title ?? s?.record.title ?? "", meta: title ? s?.record.title ?? "" : "", kind: "Board", glyph: "▦", tone: s?.record.status === "working" ? "agent" : "faint", busy: false, named: true }
    }
    case "others": {
      // how many of the agents this conversation brought in are at work now (the compute manager is no sub agent)
      const lead = pane.content.type === "others" ? pane.content.sessionId : "", n = app.lab.activeSessions().filter(s => s.record.parentId === lead && s.record.title !== MANAGER_TITLE && (s.record.status === "working" || s.record.status === "waiting")).length
      return { title: "Sub agents", meta: n ? `${n} at work side by side` : "none at work", glyph: "◌", tone: n ? "agent" : "faint", busy: false, named: true }
    }
    case "ideas": {
      const rows = ideasOfConversation(app, content.sessionId)
      return { title: "Ideas", meta: ideasHead(rows), glyph: "✦", tone: rows.length ? "warn" : "faint", busy: false, named: true }
    }
    case "spent": return { title: "Spent", meta: "", glyph: "◷", tone: "good", busy: false, named: true }
    case "agents": {
      const live = app.lab.activeSessions(), work = atWork(live)
      const moving = live.some(s => s.record.status === "working" || s.record.status === "waiting") || work.subagents + work.jobs > 0
      return { title: "Agents", meta: "all conversations", glyph: "▤", tone: moving ? "agent" : "faint", busy: false, named: true }
    }
    case "analytics": {
      const s = app.lab.session(content.sessionId)
      return { title: "Analytics", meta: s?.record.title ?? "", glyph: "▥", tone: s?.record.status === "working" ? "agent" : "faint", busy: false, named: true }
    }
    case "prior": {
      const s = app.lab.session(content.sessionId)
      return { title: "Prior work", meta: s?.record.title ?? "", glyph: "▤", tone: s?.record.status === "working" ? "agent" : "faint", busy: false, named: true }
    }
    case "compute": {
      // the pane keeps this up to date and says so on the bus (compute-pane.tsx)
      const meta = computeHeadlines.get(tab.cwd) ?? ""
      return { title: "Compute", meta, glyph: "▦", tone: meta === "nothing running" ? "faint" : "agent", busy: false, named: true }
    }
  }
}

function PaneBody({ pane, tab, w, h, boxed }: { pane: Pane; tab: Tab; w: number; h: number; boxed?: boolean }) {
  const app = useApp()
  const content = pane.content
  switch (content.type) {
    case "session": return <SessionPane key={content.sessionId} sessionId={content.sessionId} width={w} height={h} />
    case "new": return <HomePane key={pane.id + (content.draft ? "d" : "")} paneId={pane.id} target={content.target} draft={content.draft} width={w} height={h} />
    case "logs": return <LogsPane sessionId={content.sessionId} width={w} height={h} onClose={() => app.workspace.closePane(pane.id)} />
    case "terminal": return <TerminalPane key={content.termId} termId={content.termId} cwd={tab.cwd} width={w} height={h} argv={content.argv} colabSignIn={content.colabSignIn}
      onRetry={() => app.workspace.setContent(pane.id, { ...content, termId: uid("term") })}
      onExit={() => app.workspace.closePane(pane.id)} />
    case "file": return <FilePane path={content.path} width={w} height={h} />
    case "diff": return <DiffPane cwd={content.cwd} width={w} height={h} />
    case "activity": return <ActivityPane paneId={pane.id} runId={content.runId} width={w} height={h} />
    case "board": {
      // the brief ends on one line with Compute where the two stand level (kit/board.ts)
      const tiles = tab.root ? place(tab.root, app.workspace.bounds).tiles : []
      const rect = (is: (p: Pane) => boolean) => tiles.find(t => t.panes.some(is))?.rect
      return <BoardPane key={content.sessionId} sessionId={content.sessionId} width={w} height={h} briefRows={briefBeside(rect(p => p.id === pane.id), h, rect(p => p.content.type === "compute"))} />
    }
    case "others": return <OthersPane key={content.sessionId} paneId={pane.id} sessionId={content.sessionId} width={w} height={h} boxed={boxed} />
    case "ideas": return <IdeasPane key={content.sessionId} sessionId={content.sessionId} width={w} height={h} boxed={boxed} />
    case "spent": return <SpentPane key={content.sessionId} sessionId={content.sessionId} width={w} height={h} boxed={boxed} />
    case "agents": return <AgentsPane width={w} height={h} />
    case "compute": return <ComputePane cwd={tab.cwd} width={w} height={h} boxed={boxed} />
    case "analytics": return <AnalyticsPane key={content.sessionId} sessionId={content.sessionId} width={w} height={h} />
    case "prior": return <PriorPane key={content.sessionId} sessionId={content.sessionId} width={w} height={h} />
  }
}

function TitleBar({ pane, tab, focused, mark, width, floating, edge, onClose, onMouseDown, onMouseDrag, stackIndex }: {
  pane: Pane; tab: Tab; focused: boolean; width: number; floating?: boolean; stackIndex?: number
  /** A mark at the right end of the bar that closes the pane at a click, where the bar has the room. */
  onClose?: () => void
  /** The bar is the upper edge of a frame, in this colour: it has no ground of its own, and the edge runs on after its title. */
  edge?: string
  /** Among several panes, the one with the keyboard has a bar at its edge: a shape, so it does not rest on telling two colours apart. */
  mark?: boolean
  onMouseDown?: (e: MouseEvent) => void; onMouseDrag?: (e: MouseEvent) => void
}) {
  const app = useApp()
  const c = useTheme()
  // a subagent that ends between turns changes only its conversation's transcript, and the mark here says it works.
  // A bar shows no word of a reply: while one streams it is drawn a few times a second, and not at every piece of it.
  useTopicAtMost(pane.content.type === "session" ? `session:${pane.content.sessionId}` : pane.content.type === "compute" ? "compute" : pane.content.type === "others" || pane.content.type === "ideas" || pane.content.type === "spent" ? "sessions" : "workspace")
  const d = describe(app, pane, tab)
  const budget = width >= 44 ? Math.floor(width * 0.42) : width >= 30 ? Math.floor(width * 0.5) : 0
  const meta = [d.meta, ...(d.short ?? [])].find(m => m.length <= budget) ?? (width >= 44 ? d.meta : "")
  const metaW = Math.min(meta.length, budget)
  // who or what the pane is: an agent by its icon and name in its own colour, a helper with whom it helps, a board by its word
  const who = d.agent ? agentMark(d.agent) : undefined
  const said = d.agent ? (width >= 60 ? d.agent : who!.short) + (d.helps && width >= 50 ? ` · helping ${agentMark(d.helps).short}` : d.helps ? " · helper" : "") : d.kind ?? ""
  const saidW = said ? Bun.stringWidth(said) + 2 + (who ? 3 : 0) : 0
  // a sub agent's conversation that was opened from the list of them: the way back to the list, first in its bar
  const back = listBehind(app, pane.id) ? (width >= 56 ? "‹ Sub agents" : "‹ Back") : ""
  const backW = back ? back.length + 2 : 0
  // the mark to close by: " ×" in a bar, and in an edge " ─ ×" after words, so that the edge reads "words ─ × ─╮"
  const heading = !said && !!d.named
  const closes = !!onClose && width >= 24
  const closeW = !closes ? 0 : edge !== undefined && metaW ? 4 : 2
  const padR = edge !== undefined && !metaW && !closes ? 0 : 1
  const titleW = Math.max(4, width - 5 - metaW - (metaW ? 2 : 0) - saidW - backW - closeW)
  const title = crop(d.title, titleW)
  // in the edge of a frame the columns after the title are the edge itself
  const after = edge === undefined ? 0 : width - 3 - backW - saidW - metaW - closeW - padR - Bun.stringWidth(title)
  const rule = after >= 3 ? " " + "─".repeat(after - (metaW ? 2 : 1)) + (metaW ? " " : "") : " ".repeat(Math.max(0, after))
  return <box height={1} width={edge === undefined ? undefined : width} flexShrink={0} flexDirection="row" paddingRight={padR} backgroundColor={edge !== undefined ? undefined : focused ? c.raised : c.panel}
    onMouseDown={onMouseDown} onMouseDrag={onMouseDrag}>
    <text selectable={false} flexShrink={0} fg={c.accent}>{mark ? "▌" : " "}</text>
    <box width={2} flexShrink={0}>{d.busy ? <Spinner /> : <text selectable={false} fg={c[d.tone]}>{d.glyph}</text>}</box>
    {back ? <box width={backW} height={1} flexShrink={0} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); backToList(app, pane.id) } }}>
      <text wrapMode="none" selectable={false} fg={c.accent} attributes={BOLD}>{back}</text></box> : null}
    {who ? <box width={3} height={1} flexShrink={0}><AgentIcon name={d.agent!} /></box> : null}
    {said ? <text wrapMode="none" selectable={false} flexShrink={0} fg={who ? who.color : c.accent} attributes={BOLD}>{said + "  "}</text> : null}
    {/* a pane that is named by its title and not by an agent or a word before it (Agents, Activity log, Analytics): the title is its heading */}
    <text wrapMode="none" selectable={false} flexGrow={edge === undefined ? 1 : 0} flexShrink={edge === undefined ? 1 : 0} fg={heading ? c.accent : focused ? c.text : c.muted} attributes={heading ? BOLD : 0}>{title}</text>
    {edge !== undefined ? <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1} fg={edge}>{rule}</text> : null}
    {/* a path keeps its end, a name its beginning: a title cut at both ends read "….md. I want to follow it while it…" (Experiment 013) */}
    {metaW ? <text wrapMode="none" selectable={false} flexShrink={0} fg={c.faint}>{d.named ? crop(meta, metaW) : cropStart(meta, metaW)}</text> : null}
    {closes ? <box width={closeW} height={1} flexShrink={0} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); e.preventDefault(); onClose!() } }}>
      <text wrapMode="none" selectable={false}>{closeW === 4 ? <span fg={edge}>{" ─"}</span> : null}<span fg={c.muted}>{" ×"}</span></text>
    </box> : null}
  </box>
}

export function WorkspaceView({ width, height, keyboard }: { width: number; height: number; keyboard: boolean }) {
  const app = useApp()
  const c = useTheme()
  const layoutVersion = useTopic("workspace")
  useTopic("sessions"); useTopic("attention"); useTopic("collab"); useTopic("helpers")
  const ws = app.workspace
  const tab = ws.tab
  // a shell ends with its pane, wherever that pane was: every tab is looked at, not only the one on screen
  useEffect(() => { sweepShells(new Set(ws.state.tabs.flatMap(t => ws.allPanes(t)).flatMap(p => (p.content.type === "terminal" ? [p.content.termId] : [])))) }, [layoutVersion])
  const bounds: Rect = { x: 0, y: 0, w: width, h: height }
  ws.bounds = bounds
  const drag = useRef<{ ox: number; oy: number; x: number; y: number } | null>(null)

  const focusedPane = ws.focused
  const floatingFocused = focusedPane ? ws.isFloating(focusedPane.id) : false
  const zoom = tab.zoomed && focusedPane && !floatingFocused
  const { tiles, dividers } = !tab.root ? { tiles: [], dividers: [] } : zoom ? { tiles: [{ rect: bounds, panes: [focusedPane!], active: 0 }], dividers: [] } : place(tab.root, bounds)

  const several = tiles.reduce((n, tile) => n + tile.panes.length, 0) + (tab.floatingVisible ? tab.floating.length : 0) > 1

  // a divider that runs along the edge of a tile whose pane frames itself
  const framedTiles = tiles.filter(tile => { const shown = tile.panes.find(p => p.id === tab.focus) ?? tile.panes[tile.active] ?? tile.panes[0]; const h = tile.rect.h - (tile.panes.length - 1); return !!shown && (framesItself(shown, tile.rect.w, h) || tileFrames(shown, tile.rect.w, h, several)) }).map(tile => tile.rect)
  // the cards of a Board that has the room are frames too: the line at its side would be a second edge beside theirs
  const boards = tiles.filter(tile => { const shown = tile.panes.find(p => p.id === tab.focus) ?? tile.panes[tile.active] ?? tile.panes[0]; return shown?.content.type === "board" && tile.rect.w >= FRAME_MIN_W }).map(tile => tile.rect)
  const besideFrame = (d: Divider) => (d.axis === "x" && boards.some(r => (r.x + r.w === d.bar.x || r.x === d.bar.x + d.bar.w) && r.y < d.bar.y + d.bar.h && d.bar.y < r.y + r.h)) || framedTiles.some(r => d.axis === "x"
    ? (r.x + r.w === d.bar.x || r.x === d.bar.x + d.bar.w) && r.y < d.bar.y + d.bar.h && d.bar.y < r.y + r.h
    : (r.y + r.h === d.bar.y || r.y === d.bar.y + d.bar.h) && r.x < d.bar.x + d.bar.w && d.bar.x < r.x + r.w)
  // the frames on each side of a divider, whose edges are taken with it (gripOf)
  const framedBefore = (d: Divider) => (d.axis === "x" ? [...framedTiles, ...boards] : framedTiles).some(r => d.axis === "x"
    ? r.x + r.w === d.bar.x && r.y < d.bar.y + d.bar.h && d.bar.y < r.y + r.h
    : r.y + r.h === d.bar.y && r.x < d.bar.x + d.bar.w && d.bar.x < r.x + r.w)
  const framedAfter = (d: Divider) => d.axis === "x" && [...framedTiles, ...boards].some(r => r.x === d.bar.x + d.bar.w && r.y < d.bar.y + d.bar.h && d.bar.y < r.y + r.h)
  const dragDivider = (d: Divider, e: MouseEvent) => {
    // where the pointer is, whichever of the divider and the frame edges beside it was taken
    const offset = d.axis === "x" ? e.x - d.bounds.x : e.y - d.bounds.y
    const total = (d.axis === "x" ? d.bounds.w : d.bounds.h) - 1
    ws.setRatio(d.id, clamp(offset, d.min, d.max) / total)
  }

  return <box width={width} height={height} flexShrink={0} overflow="hidden">
    {tiles.filter(tile => tile.rect.w >= 1 && tile.rect.h >= 1).map(tile => {
      const shown = tile.panes.find(p => p.id === tab.focus) ?? tile.panes[tile.active] ?? tile.panes[0]!
      const others = tile.panes.filter(p => p !== shown)
      const focused = shown.id === tab.focus
      const boxed = framesItself(shown, tile.rect.w, tile.rect.h - others.length)
      const framed = !boxed && tileFrames(shown, tile.rect.w, tile.rect.h - others.length, several)
      const bodyH = tile.rect.h - (boxed ? 0 : framed ? 2 : 1) - others.length
      // the edge of the frame says which pane has the keyboard, as the mark in a bar does
      const edge = keyboard && focused ? c.muted : c.border
      return <box key={tile.panes.map(p => p.id).join("+")} {...at(tile.rect)} backgroundColor={c.bg} overflow="hidden"
        onMouseDown={e => { if (e.button === 0 && !focused) ws.focus(shown.id) }}>
        {others.map(p => <TitleBar key={p.id} pane={p} tab={tab} focused={false} width={tile.rect.w} onClose={() => closePane(app, p.id)} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); ws.focus(p.id) } }} />)}
        {framed ? <box height={1} flexShrink={0} flexDirection="row">
          <text wrapMode="none" selectable={false} flexShrink={0} fg={edge}>╭─</text>
          <TitleBar pane={shown} tab={tab} focused={focused} width={tile.rect.w - 4} edge={edge} onClose={() => closePane(app, shown.id)} />
          <text wrapMode="none" selectable={false} flexShrink={0} fg={edge}>─╮</text>
        </box> : boxed ? null : <TitleBar pane={shown} tab={tab} focused={focused} mark={focused && several} width={tile.rect.w} {...(shown.content.type === "board" ? {} : { onClose: () => closePane(app, shown.id) })} />}
        <ActiveContext.Provider value={keyboard && focused}>
          {/* a pane that draws its own frame shows the mark to close by in that frame (section.tsx) */}
          <PaneCloseContext.Provider value={boxed ? () => closePane(app, shown.id) : undefined}>
            {framed ? <box width={tile.rect.w} height={bodyH} flexShrink={0} border={["left", "right"]} borderColor={edge} overflow="hidden">
              <PaneFramedContext.Provider value={true}><Body pane={shown} tab={tab} w={tile.rect.w - 2} h={bodyH} /></PaneFramedContext.Provider>
            </box> : <Body pane={shown} tab={tab} w={tile.rect.w} h={bodyH} boxed={boxed} />}
          </PaneCloseContext.Provider>
        </ActiveContext.Provider>
        {framed ? <text wrapMode="none" selectable={false} height={1} flexShrink={0} fg={edge}>{sectionBottom(tile.rect.w)}</text> : null}
      </box>
    })}
    {dividers.filter(d => d.bar.w >= 1 && d.bar.h >= 1).map(d => <box key={d.id} {...at(d.bar)} backgroundColor={c.bg} onMouseDown={e => e.preventDefault()} onMouseDrag={e => dragDivider(d, e)}>
      {/* beside the edge of a frame a line of its own would be a second edge: it is drawn only while panes are being resized, and can be dragged all the same */}
      {app.mode !== "resize" && besideFrame(d) ? null : <text selectable={false} fg={app.mode === "resize" ? c.accent : c.border} wrapMode="none">{d.axis === "x" ? Array(d.bar.h).fill("│").join("\n") : "─".repeat(d.bar.w)}</text>}
    </box>)}
    {/* the frame edges beside a divider are dragged as the divider is: drawn by the frame under them, taken here */}
    {dividers.filter(d => d.bar.w >= 1 && d.bar.h >= 1 && (framedBefore(d) || framedAfter(d))).map(d => <box key={"grip-" + d.id} {...at(gripOf(d, framedBefore(d), framedAfter(d)))} zIndex={5}
      onMouseDown={e => { if (e.button === 0) e.preventDefault() }} onMouseDrag={e => dragDivider(d, e)} />)}
    {tab.floatingVisible ? [...tab.floating].sort((a, b) => Number(a.pane.id === tab.focus) - Number(b.pane.id === tab.focus)).map((f, i) => {
      const w = clamp(f.w, 24, width), h = clamp(f.h, 6, height)
      const x = clamp(f.x, 0, Math.max(0, width - w)), y = clamp(f.y, 0, Math.max(0, height - h))
      const focused = f.pane.id === tab.focus
      return <box key={f.pane.id} {...at({ x, y, w, h })} zIndex={20 + i} backgroundColor={c.bg} border borderStyle="rounded" borderColor={focused ? c.accent : c.border}
        onMouseDown={e => { if (e.button === 0 && !focused) ws.focus(f.pane.id) }}>
        <TitleBar pane={f.pane} tab={tab} focused={focused} mark={focused && several} width={w - 2} floating onClose={() => closePane(app, f.pane.id)}
          onMouseDown={e => { if (e.button === 0) { drag.current = { ox: e.x, oy: e.y, x, y }; e.preventDefault(); ws.focus(f.pane.id) } }}
          onMouseDrag={e => { const p = drag.current; if (p) ws.moveFloating(f.pane.id, clamp(p.x + e.x - p.ox, 0, width - w), clamp(p.y + e.y - p.oy, 0, height - h)) }} />
        <ActiveContext.Provider value={keyboard && focused}>
          <Body pane={f.pane} tab={tab} w={w - 2} h={h - 3} />
        </ActiveContext.Provider>
      </box>
    }) : null}
  </box>
}

/** One row: workspaces on the left, what needs attention on the right. */
/** What a tab in Laboratory mode carries after its name. */
const LAB_TAG = "LAB"
export function TabBar({ width }: { width: number }) {
  const app = useApp()
  const c = useTheme()
  useTopic("workspace"); useTopic("sessions"); useTopic("attention")
  const ws = app.workspace
  const tabs = ws.state.tabs
  const open = app.lab.openAttention()
  const needs = open.filter(a => a.kind === "permission" || a.kind === "question" || a.kind === "blocked").length
  const failed = open.filter(a => a.kind === "failed").length
  const done = open.filter(a => a.kind === "completed" || a.kind === "event").length
  const live = app.lab.activeSessions()
  const running = live.filter(s => s.record.status === "working").length
  // subagents and background jobs are counted apart from conversations: "2 running" for one conversation and its subagent misled
  const work = atWork(live)
  const moving = running + work.subagents + work.jobs > 0
  const [, tick] = useState(0)
  // a subagent's state lives in its conversation's transcript, whose changes reach that conversation's pane only: looked at each second while anything works
  useEffect(() => { if (!moving) return; const t = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(t) }, [moving])
  const brand = width >= 70 ? " ◆ roguescientist " : " ◆ "
  const showCompute = !!app.compute && ws.spaceOf(ws.tab) === "laboratory"
  // A file that waits to be sent out needs the person as a permission does, and is counted with them: it is a row
  // of the Inbox. For a time it had a count of its own here ("▲ 1 to send") and a window of its own, which the
  // person took for something else (2026-12-12). Looked for every few seconds: an agent prepares one from its own command.
  const [sends, setSends] = useState(0)
  useEffect(() => {
    const look = () => setSends(sendsOf(app).filter(x => x.r.status === "pending").length)
    look()
    const t = setInterval(look, 3000)
    return () => clearInterval(t)
  }, [])
  const waits = needs + sends
  const others = [waits ? `● ${waits} need${waits === 1 ? "s" : ""} you` : "", failed ? `✗ ${failed} failed` : "", done ? `✓ ${done} done` : ""].filter(Boolean)
  // the tabs keep room for short names; the count of jobs gives way first, then the count of subagents
  const tabsWant = tabs.reduce((n, t) => n + Math.min(12, t.name.length) + 7 + (t.space === "laboratory" ? LAB_TAG.length + 1 : 0), 0) + 3
  const computeW = showCompute ? 9 : 0
  const right = [...others, atWorkText(running, work, width - brand.length - tabsWant - computeW - others.join("  ").length - 6)].filter(Boolean)
  const rightW = right.join("  ").length + (right.length ? 2 : 0)
  // the bar is three groups, the name, the tabs and the pages of the Laboratory: a thin line parts them where there is the room
  const parted = width >= 100
  const room = Math.max(10, width - brand.length - rightW - computeW - 5 - (parted ? 3 : 0))
  const labs = tabs.filter(t => t.space === "laboratory").length
  const nameW = clamp(Math.floor((room - labs * (LAB_TAG.length + 1)) / Math.max(1, tabs.length)) - 6, 4, 22)
  const dragFrom = useRef<string | null>(null)
  const boxes = useRef(new Map<string, { x: number; width: number }>())

  return <box height={1} flexShrink={0} flexDirection="row" backgroundColor={c.panel}>
    <text fg={c.accent} attributes={BOLD} selectable={false}>{brand}</text>
    {parted ? <text fg={c.border} selectable={false}>│</text> : null}
    {tabs.map((t, i) => {
      const active = t.id === ws.state.active
      const sessions = ws.sessionsIn(t)
      const att = open.filter(a => sessions.includes(a.sessionId))
      const shown = sessions.flatMap(id => { const s = app.lab.session(id); return s ? [s] : [] })
      const statuses = shown.map(s => s.record.status)
      const beside = atWork(shown)
      const glyph = att.some(a => a.kind === "permission" || a.kind === "question" || a.kind === "blocked") || statuses.includes("waiting") ? "●"
        : att.some(a => a.kind === "failed") ? "✗" : statuses.includes("working") || beside.subagents + beside.jobs > 0 ? "◐" : att.length ? "✓" : ""
      const tone = glyph === "●" ? c.warn : glyph === "✗" ? c.error : glyph === "◐" ? c.agent : c.good
      return <box key={t.id} flexShrink={0} flexDirection="row" paddingX={1} backgroundColor={active ? c.bg : undefined}
        ref={node => { if (node) boxes.current.set(t.id, node as any); else boxes.current.delete(t.id) }}
        onMouseDown={e => { if (e.button === 0) { e.preventDefault(); dragFrom.current = t.id; ws.switchTab(t.id) } }}
        onMouseDragEnd={e => {
          const from = dragFrom.current; dragFrom.current = null
          if (!from) return
          const target = tabs.findIndex(x => { const b = boxes.current.get(x.id); return b && e.x >= b.x && e.x < b.x + b.width })
          if (target >= 0) ws.moveTabTo(from, target)
        }}>
        <text wrapMode="none" selectable={false}>
          <span fg={active ? c.accent : c.faint}>{`${i + 1} `}</span>
          <span fg={active ? c.text : c.muted} attributes={active ? BOLD : 0}>{crop(t.name, nameW)}</span>
          {t.space === "laboratory" ? <span fg={active ? c.agent : c.faint}>{" " + LAB_TAG}</span> : null}
          {glyph ? <span fg={tone}>{` ${glyph}`}</span> : null}
        </text>
      </box>
    })}
    <box flexShrink={0} paddingX={1} onMouseDown={e => { if (e.button === 0) { e.preventDefault(); ws.newTab() } }}><text fg={c.faint} selectable={false}>+</text></box>
    {showCompute && parted ? <text fg={c.border} selectable={false}>{" │"}</text> : null}
    {showCompute ? <box flexShrink={0} paddingX={1} onMouseDown={e => { if (e.button === 0) { e.preventDefault(); openCompute(app) } }}>
      <text fg={c.agent} attributes={ws.focused?.content.type === "compute" ? BOLD : 0} selectable={false}>Compute</text>
    </box> : null}
    {showCompute && (ws.focused?.content.type === "analytics" || leadHere(app)) ? <box flexShrink={0} paddingX={1} onMouseDown={e => { if (e.button === 0) { e.preventDefault(); openAnalytics(app) } }}>
      <text fg={c.agent} attributes={ws.focused?.content.type === "analytics" ? BOLD : 0} selectable={false}>Analytics</text>
    </box> : null}
    {showCompute && (ws.focused?.content.type === "prior" || leadHere(app)) ? <box flexShrink={0} paddingX={1} onMouseDown={e => { if (e.button === 0) { e.preventDefault(); openPrior(app) } }}>
      <text fg={c.agent} attributes={ws.focused?.content.type === "prior" ? BOLD : 0} selectable={false}>Prior work</text>
    </box> : null}
    <box flexGrow={1} />
    {right.length ? <box flexShrink={0} paddingX={1} onMouseDown={e => { if (e.button === 0) { e.preventDefault(); app.open("inbox") } }}>
      <text wrapMode="none" selectable={false}>{right.map((r, i) => <span key={i} fg={r.startsWith("●") ? c.warn : r.startsWith("✗") ? c.error : r.startsWith("✓") ? c.good : c.agent}>{(i ? "  " : "") + r}</span>)}</text>
    </box> : null}
  </box>
}
