import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { ScrollBoxRenderable } from "@opentui/core"
import { useRenderer } from "@opentui/react"
import { effortOf, type Effort, type Item, type PermissionRequest } from "../core/types"
import { type LiveSession } from "../core/session-types"
import { standingScope } from "../core/permissions"
import { ActiveContext, chordLabel, keyboard, matches, plain, useActive, useApp, useKeys, useTheme, useTopic } from "./context"
import { Composer } from "./composer"
import { BOLD, Button, compact, crop, Spinner } from "./primitives"
import { conversationStatus, doingNow, span } from "./status-text"
import { conversationRows, expandable, firstRowId, lastOutputLine, openedRowAlign, repeatedRequests, selectableRows, toggleRow, Transcript, type Known, type RowsOpen } from "./transcript"
import { asksIn, delegationsOf, hasAsks, latestPlan, outcomes, type Asked, type Delegation } from "./kit/derive"
import { bar, hasSurveyNote, hasViewsNote, surveyCard } from "./kit/chat"
import { PRIOR_DIR, readRows } from "../prior/store"
import { PATH_MINUTES } from "../core/handoff"
import { statSync } from "node:fs"
import { join } from "node:path"
import { bodyWindow, requestText } from "./request-text"
import { findAll, rowId, type Hit } from "./find-text"
import { remember, sessionKey } from "./memory"
import { lastAssistantText } from "../core/reduce"
import { goalCommand, keeping, kept, keptLine } from "../board/keep"
import { goalArg } from "../board/goal"

type Area = "composer" | "transcript" | "permission" | "search"

export function targetLabel(app: ReturnType<typeof useApp>, provider: string, model?: string, own?: Effort): string {
  const p = app.lab.providers.get(provider)
  const name = p?.name ?? provider
  const m = model ?? (p?.kind === "model" && app.lab.discovering ? "checking model…" : "provider default")
  // the effort Rogue Scientist starts the model with is part of what is answering, so it is said with the name
  // a path that was given an effort of its own runs at that one
  const effort = own ?? effortOf(app.lab.models.get(provider), model)
  return effort ? `${name} · ${m} · ${effort} reasoning` : `${name} · ${m}`
}

/** How many earlier items one step brings in. All of a long conversation at once makes every later draw slower. */
const EARLIER_STEP = 200
/** A conversation that asked for no help: the same empty list and map at each drawing, so nothing made from them is made again. */
const NO_ASKS: readonly Asked[] = [], NO_DELEGATIONS = new Map<string, Delegation>()
/** A request that has just appeared ignores answers for this long, so a key already on its way cannot decide it. */
export const ARM_MS = 650
/** Someone who pressed a key this recently is typing: a new request waits for Tab instead of taking the keyboard. */
export const TYPING_PAUSE_MS = 1500
/** Said when an answer could not be given: the request was withdrawn, or answered, in the moment before the key. */
export const NOT_ANSWERED = "Not answered. That request is no longer waiting, so nothing was decided."
/** A turn that another Rogue Scientist process is running: it is shown here, and answered, stopped and continued only there. */
export const elsewhereStatus = (status: string) => (status === "waiting" ? "Waiting for an answer in another Rogue Scientist window or command" : "Working in another Rogue Scientist window or command")

interface BarProps {
  request: PermissionRequest; width: number
  /** Rows the request's own text may take before it scrolls. */
  rows: number
  /** The bar owns the keyboard. */
  active: boolean
  /** Answers are accepted (false for a moment after the request appears). */
  armed: boolean
  /** The highlighted option, or -1: nothing is preselected, so Enter alone decides nothing. */
  index: number
  /** The "always allow" option waiting for its second, confirming press. */
  confirming?: string
  /** What that standing answer would cover, in words. */
  scope: string
  /** Enter was pressed with nothing chosen: say how to answer. */
  nudge: boolean
  offset: number
  changeAbove: boolean
  onPick: (optionId: string) => void
  onCancelConfirm: () => void
  onScroll: (delta: number) => void
}

/** How often the output file of a command left running in the background is looked at, and how much of its end is read. */
export const TAIL = { everyMs: 2000, bytes: 4096 }
/**
 * The last line a command left running in the background has written to its output file, as a terminal would show
 * it. The file is read every two seconds, only its last 4 KB: a training log can be gigabytes.
 */
export async function tailLine(path: string, bytes = TAIL.bytes): Promise<string> {
  const file = Bun.file(path), size = file.size
  if (!(size > 0)) return ""
  return lastOutputLine(await file.slice(Math.max(0, size - bytes), size).text())
}
function useTail(path: string | undefined): string {
  const [line, setLine] = useState("")
  useEffect(() => {
    setLine("")
    if (!path) return
    let alive = true
    const read = () => { tailLine(path).then(text => { if (alive) setLine(text) }, () => { if (alive) setLine("") }) }
    read()
    const timer = setInterval(read, TAIL.everyMs)
    return () => { alive = false; clearInterval(timer) }
  }, [path])
  return line
}

/** What an agent, or Rogue Scientist, is asking to do: all of it readable, and answerable only on purpose. */
function PermissionBar({ request, width, rows, active, armed, index, confirming, scope, nudge, offset, changeAbove, onPick, onCancelConfirm, onScroll }: BarProps) {
  const c = useTheme()
  const inner = Math.max(12, width - 4)
  const text = useMemo(() => requestText(request, inner, { changeAbove }), [request, inner, changeAbove])
  const win = bodyWindow(text.body.length, Math.max(2, rows - text.title.length), offset)
  const body = text.body.slice(win.start, win.start + win.count)
  const tone = { plain: c.muted, reason: c.warn, add: c.good, del: c.error, note: c.faint }
  const hintOf = (kind: string) => (kind === "allow" ? "A" : kind === "allow-always" ? "S" : "D")
  const full = request.options.reduce((n, o) => n + o.label.length + 6, 0) <= inner - 14
  const label = (l: string) => (full ? l : l.replace(/ this session$/, "").replace(/ in this conversation$/, "").replace(/^Always allow.*/, "Always"))
  const side = !active ? "Tab to answer" : !armed ? "" : nudge ? "A, S or D to answer" : "Esc to type"
  const pending = request.options.find(o => o.id === confirming)
  return <box flexShrink={0} marginTop={1} backgroundColor={c.panel} border={["left"]} borderColor={c.warn} paddingLeft={1} paddingRight={1}
    onMouseScroll={e => { if (win.cue) { e.stopPropagation(); onScroll(e.scroll?.direction === "up" ? -2 : 2) } }}
    customBorderChars={{ topLeft: "", topRight: "", bottomLeft: "", bottomRight: "", horizontal: "", vertical: "▌", topT: "", bottomT: "", leftT: "", rightT: "", cross: "" } as any}>
    {text.title.map((line, i) => <text key={`t${i}`} wrapMode="none">{i === 0
      ? <><span fg={c.warn} attributes={BOLD}>{line.slice(0, text.heading.length)}</span><span fg={c.text}>{line.slice(text.heading.length)}</span></>
      : <span fg={c.text}>{line}</span>}</text>)}
    {body.map((line, i) => <text key={`b${win.start + i}`} wrapMode="none" fg={tone[line.tone]}>{line.cont ? <span fg={c.faint}>{"↪ "}</span> : null}{line.text || " "}</text>)}
    {win.cue ? <text wrapMode="none" fg={c.faint} selectable={false}>{crop(`… ${win.cue}`, inner)}</text> : null}
    {pending ? <box marginTop={1} flexShrink={0}>
      <text wrapMode="word" fg={c.warn}>{`Always allow, without asking again: ${scope}?`}</text>
      <box flexDirection="row" height={1} gap={1}>
        <Button label="Yes, always allow" hint="S" tone="text" onPress={() => onPick(pending.id)} />
        <Button label="No, go back" hint="Esc" tone="text" onPress={onCancelConfirm} />
      </box>
    </box> : <box flexDirection="row" height={1} gap={1} marginTop={1}>
      {request.options.map((o, i) => <Button key={o.id} label={label(o.label)} hint={hintOf(o.kind)} disabled={!armed}
        active={active && armed && i === index} tone={o.kind === "deny" ? "error" : "text"} onPress={() => onPick(o.id)} />)}
      <box flexGrow={1} />
      {side && inner >= 44 ? <text fg={nudge && active ? c.warn : c.faint} selectable={false} wrapMode="none">{side}</text> : null}
    </box>}
  </box>
}

export function SessionPane({ sessionId, width, height }: { sessionId: string; width: number; height: number }) {
  const app = useApp()
  const c = useTheme()
  const active = useActive()
  const renderer = useRenderer()
  useTopic(`session:${sessionId}`)
  useTopic("providers")
  const s: LiveSession | undefined = app.lab.session(sessionId)
  const scroll = useRef<ScrollBoxRenderable>(null)
  const mem = remember(sessionKey(sessionId))
  const [area, setArea] = useState<Area>("composer")
  // rows that are open, and those opened a second time to show more of a long output
  const [view, setViewState] = useState({ expanded: mem.expanded, full: mem.full })
  const { expanded, full } = view
  const setView = useCallback((next: (prev: RowsOpen) => RowsOpen) => setViewState(prev => { const v = next(prev); mem.expanded = v.expanded; mem.full = v.full; return v }), [mem])
  const [selected, setSelected] = useState<string | undefined>()
  const [limit, setLimitState] = useState(mem.limit)
  const setLimit = (n: number) => { mem.limit = n; setLimitState(n) }
  const [query, setQuery] = useState("")
  const [held, setHeld] = useState<{ itemId: string; n: number } | undefined>()
  const [, tick] = useState(0)
  // answering a request: nothing chosen until the person chooses, and no answer taken while it is still arriving
  const [choice, setChoice] = useState(-1)
  const [confirming, setConfirming] = useState<string | undefined>()
  const [armed, setArmed] = useState(true)
  const [nudge, setNudge] = useState(false)
  const [offset, setOffset] = useState(0)
  const draft = useRef(mem.draft)
  const [hasDraft, setHasDraft] = useState(!!mem.draft)
  // What the person typed that did not reach the agent (a message queued behind a turn that was stopped or failed,
  // one for a turn that another Rogue Scientist is running, one that could not be recorded) comes back to the message box.
  // The conversation says why; this is what makes it one key to send again.
  const [handBack, setHandBack] = useState<{ n: number; text: string } | undefined>()
  useEffect(() => {
    const texts = app.lab.takeUnsent(sessionId)
    if (texts.length) setHandBack(prev => ({ n: (prev?.n ?? 0) + 1, text: texts.join("\n\n") }))
  })
  // Conversation below what is shown. The scroll box says when its place, its content or its size changes; nothing is polled.
  const [more, setMore] = useState(false)
  useEffect(() => {
    const box = scroll.current
    if (!box) return
    // the last row of the content is empty, so one row short of the end still shows all of it
    const read = () => setMore(box.scrollHeight - box.viewport.height - box.scrollTop > 1)
    const bar = box.verticalScrollBar, sized = [box.content, box.viewport]
    bar.on("change", read); sized.forEach(p => p.on("resize", read)); read()
    return () => { bar.off("change", read); sized.forEach(p => p.off("resize", read)) }
  }, [!s])
  /** The request the person chose to leave for later (Esc, Tab or a click elsewhere): it does not come back for the keyboard. */
  const leftForLater = useRef<string | undefined>(undefined)
  const now = useRef({ active, area })
  now.current = { active, area }
  const armTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const arm = (ms: number) => { setArmed(false); clearTimeout(armTimer.current); armTimer.current = setTimeout(() => setArmed(true), ms) }
  useEffect(() => () => clearTimeout(armTimer.current), [])
  const typing = () => draft.current.trim().length > 0 || (now.current.active && Date.now() - keyboard.typedAt < TYPING_PAUSE_MS)

  const working = s?.record.status === "working" || s?.record.status === "waiting"
  // agents this conversation asked Rogue Scientist for: while they work, this pane is waiting on them
  const batch = app.helpers.active(sessionId)
  const helping = batch?.state === "running" ? batch.helpers.filter(h => h.status === "running").length : 0
  // Commands its agent left running in the background, also between turns: a line under the conversation says what
  // the latest is, how long it has run and the last line it wrote, so that nobody has to open a row to know.
  const jobs = s ? app.lab.runningJobs(sessionId) : []
  const job = jobs[jobs.length - 1]
  const tail = useTail(job?.outputFile && s ? (job.outputFile.startsWith("/") ? job.outputFile : `${s.record.cwd.replace(/\/$/, "")}/${job.outputFile}`) : undefined)
  useEffect(() => { if (!working && !helping && !jobs.length) return; const t = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(t) }, [working, helping > 0, jobs.length > 0])
  useEffect(() => { if (s) void app.lab.ensureHistory(s) }, [sessionId])
  // seen when it comes into focus, and what ends while it is in focus only once someone presses a key (src/ui/app.tsx)
  useEffect(() => { if (active) app.lab.markSeen(sessionId, keyboard.inputAt) }, [active, s?.record.status])

  const items: Item[] = useMemo(() => (s ? (s.history.length ? [...s.history, ...s.items] : s.items) : []), [s?.history, s?.items])
  const pending = s?.pending ?? []
  const request = pending[0]
  // A request takes the keyboard only from someone who is not using it. Whoever is in the middle of a message
  // keeps typing and answers with Tab; otherwise a letter meant for the message would decide the request.
  useEffect(() => {
    setChoice(-1); setConfirming(undefined); setNudge(false); setOffset(0)
    if (!request) { if (area === "permission") setArea("composer"); return }
    arm(ARM_MS)
    if (area !== "composer") return
    if (!typing()) { setArea("permission"); return }
    // it waits until the message is sent or abandoned and the keys have been still for a moment
    const id = request.id
    const wait = setInterval(() => {
      if (leftForLater.current === id || now.current.area !== "composer") { clearInterval(wait); return }
      if (typing()) return
      clearInterval(wait); setArea("permission"); arm(ARM_MS)
    }, 200)
    return () => clearInterval(wait)
  }, [request?.id])
  // coming to a pane whose request already holds the keyboard: the key that brought you here is not an answer
  useEffect(() => { if (active && request && area === "permission") arm(ARM_MS / 2) }, [active])
  const leave = (to: Area) => { if (area === "permission" && request) leftForLater.current = request.id; setArea(to) }
  const changeAbove = !!request && items.some(i => i.kind === "tool" && i.id === (request.toolId ?? request.id) && !!i.diff)
  const barRows = Math.max(4, Math.min(28, Math.floor(height * 0.6) - 4)) // the request may take most of a small pane: it is what has to be read
  const pick = (optionId: string) => {
    const option = request?.options.find(o => o.id === optionId)
    if (!request || !option || !armed) return
    // a standing answer keeps deciding after this moment, so it takes a second press that says what it covers
    if (option.kind === "allow-always" && confirming !== optionId) { setConfirming(optionId); setNudge(false); return }
    void app.lab.respondPermission(sessionId, request.id, optionId).then(taken => { if (!taken) app.toast(NOT_ANSWERED, "error") })
  }

  // Searching: every place the text occurs, oldest first. The one being looked at is the newest until the person steps to another.
  const found = useMemo(() => findAll(items, query, width), [items, query, width])
  const hits = found.hits
  const hitAt = (() => { const i = held ? hits.findIndex(h => h.itemId === held.itemId && h.n === held.n) : -1; return i >= 0 ? i : hits.length - 1 })()
  /** Bring an occurrence into view: load the part of the conversation it is in, then scroll to its row once that is drawn. */
  const jump = (hit: Hit | undefined) => {
    if (!hit) return
    const at = items.findIndex(i => i.id === hit.itemId)
    if (at >= 0 && items.length - at > limit) setLimit(items.length - at + 20)
    const id = rowId(hit.itemId, hit.row)
    let tries = 0
    const go = () => { const box = scroll.current; if (!box) return; if (box.findDescendantById(id)) box.scrollChildIntoView(id, { align: "nearest", inset: 2 }); else if (++tries < 8) setTimeout(go, 50) }
    setTimeout(go, 30)
  }
  const step = (by: number) => { if (!hits.length) return; const to = hits[(hitAt + by + hits.length) % hits.length]!; setHeld({ itemId: to.itemId, n: to.n }); jump(to) }
  useEffect(() => { if (query.trim()) jump(hits[hits.length - 1]) }, [query]) // what was typed is shown where it last occurs
  const latest = useRef(items)
  latest.current = items
  // One function for the life of the pane: every row takes it as a prop, and a new one on each draw would make
  // every row draw again for each word an agent streams.
  const toggle = useCallback((id: string) => { toggled.current = id; setView(prev => toggleRow(prev, latest.current.find(i => i.id === id), id)) }, [setView])
  // The conversation follows its own end, and in a short pane that carries a row that was just opened out of the top.
  // Once the row is drawn at its new height it is brought back: whole when it fits, from its first line when it does not.
  const toggled = useRef<string | undefined>(undefined)
  useEffect(() => {
    const id = toggled.current, box = scroll.current
    toggled.current = undefined
    if (!id || !box) return
    box.afterLayout(() => { const row = box.findDescendantById(id); if (row) box.scrollChildIntoView(row, { align: openedRowAlign(row.height, box.viewport.height) }) })
  }, [view])
  /** The rows as they are drawn now, and how many entries are before them. */
  const drawn = useRef<ReturnType<typeof conversationRows>>({ rows: [], hidden: 0 })
  /** Bring in conversation from before what is loaded: a step at a time, keeping the reader's place, or all of it. */
  const showEarlier = (all = false) => {
    if (!drawn.current.hidden) { if (all) scroll.current?.scrollTo(0); return }
    const first = firstRowId(drawn.current.rows)
    setLimit(all ? items.length : limit + EARLIER_STEP)
    if (all) scroll.current?.scrollTo(0)
    else if (first) setTimeout(() => scroll.current?.scrollChildIntoView(first, { align: "start" }), 30)
  }
  // What Rogue Scientist knows beyond the entries: the conversations this one started and how they stand, what each
  // finished turn did, and the agent's plan as it is now. All of it is read from what is stored; nothing is asked for.
  const asking = useMemo(() => hasAsks(items), [items])
  const helpersAt = useTopic("helpers"), sessionsAt = useTopic("sessions")
  const second = helping ? Math.floor(Date.now() / 1000) : 0
  // what is no research path is drawn as cards: the views from outside, and the literature survey the agent asked for
  const viewsAsked = useMemo(() => hasViewsNote(items), [items]), surveyed = useMemo(() => hasSurveyNote(items), [items])
  const children = useMemo(() => (asking || viewsAsked ? app.lab.recentSessions(400).filter(r => r.parentId === sessionId) : []), [asking, viewsAsked, sessionId, helpersAt, sessionsAt, helping, second])
  // the project's record of prior work, read again when it has grown, and looked at only while the survey still runs
  const [look, setLook] = useState(0)
  const priorAt = useMemo(() => { if (!surveyed || !s?.record.cwd) return ""; try { const st = statSync(join(s.record.cwd, PRIOR_DIR, "record.jsonl")); return `${st.size}:${st.mtimeMs}` } catch { return "" } }, [surveyed, s?.record.cwd, look, sessionsAt])
  const prior = useMemo(() => { try { return priorAt && s?.record.cwd ? readRows(s.record.cwd) : undefined } catch { return undefined } }, [priorAt, s?.record.cwd])
  const surveyRuns = useMemo(() => (prior ? surveyCard(prior)?.state === "started" : surveyed), [prior, surveyed])
  useEffect(() => { if (!surveyRuns) return; const t = setInterval(() => setLook(n => n + 1), 3000); return () => clearInterval(t) }, [surveyRuns])
  const leadName = s ? app.lab.providers.get(s.record.provider)?.name ?? s.record.provider : "", leadModel = s?.record.model && s.record.model !== "default" ? s.record.model : undefined
  // Each of these is worked out again only when what it is made from has changed: a reply that streams is a new
  // list of entries at each part of it, and none of this is made from the words of the reply that is arriving. The
  // requests for help are the list given last time while none has come (asksIn), the outcomes of the turns the map
  // given last time (outcomes), so the rows that are given them are not drawn again either.
  const asks = useMemo(() => (asking ? asksIn(items) : NO_ASKS), [items, asking])
  // how long a sub agent that still works has taken is read from the clock: once a second, while one works
  const childWorks = children.some(c => c.status === "working" || c.status === "waiting"), clock = childWorks ? Math.floor(Date.now() / 1000) : 0
  const delegated = useMemo(() => (asking ? delegationsOf(asks, children, { nameOf: p => app.lab.providers.get(p)?.name ?? p, now: Date.now(), pendingId: batch?.state === "asking" ? batch.requestId ?? "" : undefined,
    live: (batch ?? app.helpers.ended(sessionId)) ? new Map((batch ?? app.helpers.ended(sessionId))!.helpers.map(h => [h.sessionId, h.status])) : undefined }) : NO_DELEGATIONS),
  [asks, children, asking, batch?.state, batch?.requestId, batch?.helpers.map(h => h.status).join(), helpersAt, clock])
  const turnOutcomes = useMemo(() => outcomes(items, working || !!batch, s?.record.cwd), [items, working, !!batch, s?.record.cwd])
  const planId = useMemo(() => latestPlan(items), [items])
  const known: Known = useMemo(() => ({
    delegations: delegated, outcomes: turnOutcomes, planId, lead: { name: leadName, detail: leadModel }, cwd: s?.record.cwd,
    // what runs in the background is reported on while the agent's process is attached, or another Rogue Scientist runs the turn
    attached: !!s?.conn || !!s?.elsewhere,
    ...(viewsAsked ? { children, nameOf: (p: string) => app.lab.providers.get(p)?.name ?? p } : {}), ...(prior ? { prior } : {}),
  }), [delegated, turnOutcomes, planId, children, viewsAsked, prior, leadName, leadModel, s?.record.cwd, !!s?.conn, !!s?.elsewhere])
  // what can be opened is what is drawn: a run of steps is one row until it is opened
  const waitingIds = pending.map(p => p.toolId ?? p.id).join()
  const shown = useMemo(() => {
    const waits = new Set(waitingIds ? waitingIds.split(",") : [])
    return conversationRows(items, limit, { searching: found.byItem.size > 0, alone: id => waits.has(id) || id === known.planId, ends: new Set(known.outcomes.keys()), open: expanded, waits: id => waits.has(id) })
  }, [items, limit, known.planId, known.outcomes, expanded, waitingIds, found.byItem.size > 0])
  drawn.current = shown
  const selectable = useMemo(() => selectableRows(shown.rows, expanded, width, known.planId, repeatedRequests(items)), [shown, items, width, known.planId, expanded])

  useKeys(e => {
    if (!s) return
    if (matches(e, app.keys.cancel) && working) { e.preventDefault(); void app.lab.cancel(sessionId); return }
    if (matches(e, app.keys.cancel) && batch) { e.preventDefault(); void app.helpers.stop(sessionId); return }
    if (plain(e, "pageup")) { e.preventDefault(); if ((scroll.current?.scrollTop ?? 1) <= 0 && drawn.current.hidden > 0) showEarlier(); else scroll.current?.scrollBy(-0.8, "viewport"); return }
    if (plain(e, "pagedown")) { e.preventDefault(); scroll.current?.scrollBy(0.8, "viewport"); return }
    if (e.ctrl && e.name === "f") { e.preventDefault(); setArea(area === "search" ? "composer" : "search"); return }
    if (e.ctrl && e.name === "r" && !working) { e.preventDefault(); retry(); return }
    if (area === "search") {
      if (plain(e, "escape")) { e.preventDefault(); setArea("composer"); setQuery("") }
      // from where the conversation ends, the next one is the one before: Enter and Up go back through it, Down comes forward again
      else if (plain(e, "return") || plain(e, "up")) { e.preventDefault(); step(-1) }
      else if (plain(e, "down")) { e.preventDefault(); step(1) }
      return
    }
    if (plain(e, "tab") && !e.shift) {
      e.preventDefault()
      if (area === "composer") { if (request) setArea("permission"); else if (selectable.length) { setArea("transcript"); setSelected(selectable[selectable.length - 1]) } }
      else if (area === "permission") { if (selectable.length) { leave("transcript"); setSelected(selectable[selectable.length - 1]) } else leave("composer") }
      else setArea("composer")
      return
    }
    // with nothing being written, Home and End have nothing to do in the message box: they go to the ends of the conversation
    if (area === "composer" && !draft.current && (plain(e, "home") || plain(e, "end"))) { e.preventDefault(); if (e.name === "home") showEarlier(true); else scroll.current?.scrollTo(Infinity); return }
    if (area === "permission" && request) {
      if (plain(e, "escape")) { e.preventDefault(); if (confirming) setConfirming(undefined); else leave("composer"); return }
      const letter = !e.ctrl && !e.meta && !e.option ? e.name : ""
      const hot = request.options.find(o => (o.kind === "allow" && letter === "a") || (o.kind === "allow-always" && letter === "s") || (o.kind === "deny" && letter === "d"))
      const moves = plain(e, "left") || plain(e, "right") || plain(e, "up") || plain(e, "down") || plain(e, "return")
      if (!hot && !moves) { if (confirming) setConfirming(undefined); return }
      e.preventDefault()
      if (!armed) return
      if (confirming) { if (plain(e, "return") || hot?.id === confirming) pick(confirming); else setConfirming(undefined); return }
      if (plain(e, "up") || plain(e, "down")) setOffset(o => Math.max(0, o + (e.name === "up" ? -1 : 1)))
      else if (plain(e, "left")) { setNudge(false); setChoice(i => Math.max(0, i - 1)) }
      else if (plain(e, "right")) { setNudge(false); setChoice(i => Math.min(request.options.length - 1, i + 1)) }
      else if (plain(e, "return")) { const o = request.options[choice]; if (o) pick(o.id); else setNudge(true) }
      else if (hot) pick(hot.id)
      return
    }
    if (area !== "transcript") return
    const at = selected ? selectable.indexOf(selected) : selectable.length - 1
    const move = (to: number) => { const id = selectable[Math.max(0, Math.min(selectable.length - 1, to))]; setSelected(id); if (id) scroll.current?.scrollChildIntoView(id) }
    if (plain(e, "escape") || plain(e, "i")) { e.preventDefault(); setArea("composer"); setSelected(undefined) }
    else if (plain(e, "up") || plain(e, "k")) { e.preventDefault(); move(at - 1) }
    else if (plain(e, "down") || plain(e, "j")) { e.preventDefault(); move(at + 1) }
    else if (plain(e, "return") || plain(e, "space")) { e.preventDefault(); if (selected) toggle(selected) }
    else if (plain(e, "e")) { e.preventDefault(); setView(v => (v.expanded.size ? { expanded: new Set(), full: new Set() } : { expanded: new Set(selectable), full: v.full })) }
    else if (plain(e, "home")) { e.preventDefault(); showEarlier(true) }
    else if (plain(e, "end")) { e.preventDefault(); scroll.current?.scrollTo(Infinity) }
    else if (plain(e, "y")) {
      e.preventDefault()
      const text = lastAssistantText(items)
      try { if (text && renderer.copyToClipboardOSC52(text)) app.toast("Copied the last answer", "good"); else app.toast("This terminal did not accept the clipboard request", "error") } catch { app.toast("Clipboard is unavailable here", "error") }
    }
  })

  if (!s) return <box flexGrow={1} alignItems="center" justifyContent="center"><text fg={c.muted}>This conversation no longer exists.</text></box>

  const retry = () => {
    const last = s.items.findLast(i => i.kind === "user" && i.source === "user")
    if (last && "text" in last) void app.lab.send(sessionId, last.text)
    else app.toast("Nothing to retry yet")
  }
  const provider = app.lab.providers.get(s.record.provider)
  const availability = app.lab.availability.get(s.record.provider)
  const unavailable = !provider ? `${s.record.provider} is not configured` : availability && (!availability.installed || availability.blocked) ? (availability.blocked ?? availability.detail) : undefined
  const cannotResume = s.record.nativeId && provider && !provider.capabilities.resume && !s.conn
  const u = s.record.usage
  const context = u?.contextTokens !== undefined ? `${compact(u.contextTokens)}${u.contextWindow ? ` / ${compact(u.contextWindow)}` : ""} context` : ""
  const out = u?.outputTokens !== undefined ? `${compact(u.outputTokens)} out` : ""
  const elapsed = s.turnStartedAt && working ? Math.floor((Date.now() - s.turnStartedAt) / 1000) : 0
  const inner = width - 2
  const empty = items.length === 0
  const stop = chordLabel(app.keys.cancel)
  // run by another Rogue Scientist process: no key here reaches that turn, so none is offered
  const elsewhere = working && !!s.elsewhere
  const keptNow = kept.get(sessionId)
  // what the agent is doing in the turn: the command that runs, or how long nothing has come from it
  const quietLimit = app.lab.config.limits.max_quiet_minutes, wallLimit = app.lab.config.limits.max_turn_minutes
  const doingHere = working && !elsewhere && !pending.length ? doingNow(s.items, { now: Date.now(), heardAt: s.heardAt, agent: provider?.name ?? "the agent", quietLimitMs: quietLimit > 0 ? quietLimit * 60_000 : undefined, from: s.connFrom }) : undefined
  // While research paths are at work: how many, and how far into its hour the one that has gone longest is, as a
  // bar. Other agents asked for help have no hour, and the line says only how many.
  const waitingSaid = () => {
    const atWork = batch!.helpers.filter(h => h.status === "running"), paths = atWork.filter(h => h.path)
    if (!paths.length || paths.length !== atWork.length) return `Waiting for ${helping === 1 ? "1 agent" : `${helping} agents`} · ${stop} to stop ${helping === 1 ? "it" : "them"}`
    const of = Math.max(...paths.map(h => h.minutes ?? PATH_MINUTES)), into = Math.max(...paths.map(h => Date.now() - (h.started ?? batch!.startedAt))), b = bar(into / (of * 60_000))
    return `Waiting for ${paths.length === 1 ? "1 research path" : `${paths.length} research paths`}  ${b.gone}${b.left}  ${span(Math.max(0, into))} of ${of}m · ${stop} to stop ${paths.length === 1 ? "it" : "them"}`
  }
  // what the agent is doing or needs
  const doing = s.queued ? "Waiting for a free agent slot"
    : pending.length ? `Waiting for your decision${pending.length > 1 ? ` (${pending.length})` : ""}`
    : elsewhere ? elsewhereStatus(s.record.status)
    : working ? `Working ${span(elapsed * 1000)}${wallLimit > 0 ? ` of ${span(wallLimit * 60_000)}` : ""} · ${stop} to stop${s.backlog.length ? ` · ${s.backlog.length} queued` : ""}${doingHere ? ` · ${doingHere.text}` : ""}${keptNow ? ` · ${keptLine(keptNow, Date.now())}` : ""}`
    : helping ? waitingSaid()
    // the way out comes before the cause, which is also in the conversation: a narrow pane then cuts the cause and keeps the key
    : keptNow && s.record.status !== "error" ? `Between turns · ${keptLine(keptNow, Date.now())}`
    : s.record.status === "error" ? `Failed · Ctrl+R to retry · ${(s.record.error ?? "unknown error").replace(/\s+/g, " ")}`
    : undefined
  // how the conversation stands, when that limits what can be done in it
  const standing = unavailable ? `Unavailable: ${unavailable}` : cannotResume ? "View only: this agent cannot continue earlier conversations" : undefined
  // otherwise the keys that work here
  const keysHere = area === "transcript" ? "↑↓ select · ⏎ expand · E all · Y copy answer · Esc back" : standing === undefined && selectable.length ? "Tab to inspect tool calls · Ctrl+F search" : undefined
  const status = doing ?? (area === "transcript" ? keysHere : standing ?? keysHere) ?? ""
  const spinning = working || helping > 0
  const room = Math.max(10, width - 3 - (spinning ? 3 : 0))
  // what the agent is doing, or needs, outranks the token count when a narrow pane cannot hold both
  const urgent = spinning || pending.length > 0 || s.record.status === "error"
  // Not at the end of the conversation: say so, with the key that goes there. While the message box has text, End is its key.
  const endKey = !active ? "" : (area === "composer" && !hasDraft) || area === "transcript" ? "End" : "PgDn"
  const cues = !more ? [] : endKey === "End" ? ["↓ more below · End to jump", "↓ more · End", "↓ End"] : endKey ? ["↓ more below · PgDn", "↓ more · PgDn", "↓ PgDn"] : ["↓ more below", "↓ more"]
  const row = conversationStatus(room, { status, urgent, hint: doing === undefined && status === keysHere, context, out, cues })
  const jobsLine = job ? [`${jobs.length === 1 ? "1 job" : `${jobs.length} jobs`} running`, job.what, span(Date.now() - job.since), tail].filter(Boolean).join(" · ") : ""

  return <box flexGrow={1} minHeight={0}>
    {/* not focusable: a click here must leave the keyboard where it was, with the message box */}
    <scrollbox ref={scroll} focusable={false} flexGrow={1} minHeight={0} stickyScroll stickyStart="bottom" viewportCulling verticalScrollbarOptions={{ visible: false }}
      contentOptions={{ paddingBottom: 1 }}>
      {empty ? <box paddingLeft={2} paddingTop={1}><text fg={c.faint}>{s.record.origin === "native" && !s.historyLoaded ? "Loading history…" : "No messages yet."}</text></box> : null}
      {s.record.origin === "native" && s.history.length ? <box paddingLeft={2} flexShrink={0}><text fg={c.faint} wrapMode="none">{crop(`· History read from ${provider?.name ?? s.record.provider} (read-only).`, inner)}</text></box> : null}
      <Transcript items={items} expanded={expanded} full={full} selectedId={area === "transcript" ? selected : undefined} width={width} onToggle={toggle}
        pendingIds={new Set(pending.map(p => p.toolId ?? p.id))} limit={limit} onShowEarlier={() => showEarlier()} finds={found.byItem.size ? found.byItem : undefined} currentHit={hits[hitAt]} known={known} />
    </scrollbox>
    {request ? <PermissionBar request={request} width={width} rows={barRows} active={active && area === "permission"} armed={armed} index={choice} confirming={confirming}
      scope={standingScope(request, request.options.find(o => o.id === confirming), provider?.name ?? s.record.provider)} nudge={nudge} offset={offset} changeAbove={changeAbove}
      onPick={pick} onCancelConfirm={() => setConfirming(undefined)} onScroll={d => setOffset(o => Math.max(0, o + d))} /> : null}
    {area === "search" ? <box height={1} flexShrink={0} flexDirection="row" paddingLeft={2} gap={1} backgroundColor={c.raised}>
      <text fg={c.accent} selectable={false}>⌕</text>
      <input focused={active} flexGrow={1} minWidth={8} value={query} onInput={v => { setQuery(v); setHeld(undefined) }} placeholder="Search this conversation" placeholderColor={c.faint}
        textColor={c.text} focusedTextColor={c.text} backgroundColor="transparent" focusedBackgroundColor="transparent" cursorColor={c.accent} />
      <text fg={c.muted} selectable={false} wrapMode="none" flexShrink={0}>{!query.trim() ? "Esc close " : !hits.length ? "No matches · Esc close " : hits.length === 1 ? "1 of 1 · Esc close " : width >= 72 ? `${hitAt + 1} of ${hits.length} · ⏎ earlier · ↓ later · Esc close ` : `${hitAt + 1} of ${hits.length} `}</text>
    </box> : null}
    {jobsLine ? <box height={1} flexShrink={0} paddingLeft={2} paddingRight={1}>
      <text wrapMode="none" selectable={false} fg={c.faint}>{crop(jobsLine, Math.max(1, width - 3))}</text>
    </box> : null}
    <box height={1} flexShrink={0} flexDirection="row" paddingLeft={2} paddingRight={1} gap={1}>
      {spinning ? <Spinner tone={pending.length ? "warn" : "agent"} /> : null}
      <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1} fg={s.record.status === "error" ? c.error : pending.length || doingHere?.stalled ? c.warn : c.faint}>{row.left}</text>
      {row.cue ? <box flexShrink={0} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); scroll.current?.scrollTo(Infinity) } }}>
        <text wrapMode="none" selectable={false} fg={active ? c.accent : c.muted}>{row.right}</text>
      </box> : row.right ? <text wrapMode="none" selectable={false} fg={c.faint} flexShrink={0}>{row.right}</text> : null}
    </box>
    <ActiveContext.Provider value={active && area === "composer"}>
      <Composer width={width} dense={!active && height < 20}
        placeholder={request ? (area === "permission" ? "Answer the request above · Esc brings you back here" : "Tab to answer the request above · or type a follow-up")
          : elsewhere ? "It can be continued here when that turn has ended…" : working ? "Type to queue a follow-up · /steer says it now…" : empty ? "Ask anything…" : "Reply…"}
        targetLabel={targetLabel(app, s.record.provider, s.record.model, s.effort)} targetTone={unavailable ? "error" : "agent"} draft={mem.draft} onDraft={text => { draft.current = text; mem.draft = text; setHasDraft(!!text) }}
        onFocus={() => { if (area !== "composer") { leave("composer"); setSelected(undefined) } }} handBack={handBack}
        onTarget={() => app.open("models")} onSubmit={text => {
          // /goal is Rogue Scientist's: what follows it is what the agent is kept at until it is reached
          const goal = goalArg(text)
          if (goal === undefined) return void app.lab.send(sessionId, text)
          const did = goalCommand(keeping.keeper, app.lab, sessionId, goal)
          if (did.error) app.toast(did.error, "error")
          else if (did.set) app.setSpace("laboratory")
        }} />
    </ActiveContext.Provider>
  </box>
}
