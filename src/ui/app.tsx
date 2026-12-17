import { useEffect, useMemo, useRef, useState } from "react"
import type { KeyEvent } from "@opentui/core"
import { useRenderer, useTerminalDimensions } from "@opentui/react"
import type { SaveResult } from "../config/config"
import type { Lab } from "../core/lab"
import { titleFrom } from "../core/lab"
import { goalCommand, keeping } from "../board/keep"
import { goalArg } from "../board/goal"
import type { Workspace } from "../workspace/workspace"
import type { Discovery } from "../discovery"
import type { Collab } from "../collab/runner"
import type { Helpers } from "../collab/helpers"
import type { ComputeService } from "../compute/service"
import type { Dir } from "../workspace/layout"
import { tildify } from "../store/paths"
import { SWITCHED_TO_GENERAL } from "../core/blocks"
import { ActiveContext, AppContext, ThemeContext, chordLabel, keyboard, matches, plain, useApp as useContextApp, useTheme, useTopic, type App as AppApi, type Mode, type OverlayName, type OverlayState } from "./context"
import { themeByName } from "../config/theme"
import { BOLD, clock, crop, cropStart, LineInput, pad } from "./primitives"
import { limitsLine, windowsOf } from "../core/limits"
import { useOutside, type Terminal } from "./outside"
import { basename } from "node:path"
import { messageRows, modeEscape, MODE_SAID, statusHints, statusInfo } from "./status-text"
import { wrapLine } from "./request-text"
import { unsentDrafts } from "./memory"
import { TabBar, WorkspaceView } from "./workspace-view"
import { buildActions } from "./actions"
import { Palette } from "./overlays/palette"
import { Models } from "./overlays/models"
import { Sessions } from "./overlays/sessions"
import { Inbox } from "./overlays/inbox"
import { Settings } from "./overlays/settings"
import { CollabOverlay } from "./overlays/collab"
import { Help, modeMenu } from "./overlays/help"
import { Themes } from "./overlays/themes"
import { Boundary, Crashed } from "./boundary"
import { jobsAtQuit, jobsQuitSaid, ownedHere } from "./kit/quit"

export interface AppProps {
  lab: Lab; workspace: Workspace; discovery: Discovery; collab: Collab; helpers: Helpers
  compute?: ComputeService
  configure: (edit: (raw: Record<string, any>) => void) => SaveResult
  /** `jobs`: what the person said of the jobs still at work, where the quit asked. With none said they go on, as when the window is closed from outside. */
  onQuit: (jobs?: "stop" | "keep") => void
}
type Dialog =
  | { id: number; kind: "prompt"; title: string; initial?: string; placeholder?: string; allowEmpty?: boolean; onSubmit: (v: string) => void | string }
  /** `again`: a key chord that confirms as well, for a question raised by that same key. */
  /** `other`: a third choice beside the two, with what it does. */
  | { id: number; kind: "confirm"; title: string; body: string; confirm: string; cancel?: string; danger?: boolean; again?: string; onConfirm: () => void; other?: string; onOther?: () => void }

const DIRS: Record<string, Dir> = { left: "left", right: "right", up: "up", down: "down", h: "left", l: "right", k: "up", j: "down" }

/** The application, fenced: if drawing it fails, a plain screen that can still quit takes its place. */
export function App(props: AppProps) {
  const { width, height } = useTerminalDimensions()
  return <Boundary where="the application" fallback={(error, retry) => <Crashed error={error} retry={retry} quit={props.onQuit} quitKey={props.lab.config.keys.quit ?? "ctrl+q"} width={width} height={height} />}>
    <Shell {...props} />
  </Boundary>
}

function Shell(props: AppProps) {
  const { lab, workspace: ws } = props
  const renderer = useRenderer()
  const { width: W, height: H } = useTerminalDimensions()
  const [overlay, setOverlayState] = useState<OverlayState | undefined>()
  const [mode, setModeState] = useState<Mode>("normal")
  const [dialog, setDialogState] = useState<Dialog | undefined>()
  const [toast, setToast] = useState<{ text: string; tone: "info" | "good" | "error"; id: number } | undefined>()
  const [previewTheme, setPreviewTheme] = useState<string | undefined>()
  const [choice, setChoiceState] = useState(0) // confirm dialog: 0 = cancel, 1 = confirm
  // What the key handler acts on. Keys that arrive together (a macro, a slow link, typing ahead while the screen is
  // busy) are all handled before anything is drawn again, so each one has to see what the one before it did.
  const live = useRef<{ overlay?: OverlayState; mode: Mode; dialog?: Dialog; choice: number }>({ mode: "normal", choice: 0 })
  const setOverlay = (o: OverlayState | undefined) => { live.current.overlay = o; setOverlayState(o) }
  const setMode = (m: Mode) => { live.current.mode = m; setModeState(m) }
  const setDialog = (d: Dialog | undefined) => { live.current.dialog = d; setDialogState(d) }
  const setChoice = (n: number) => { live.current.choice = n; setChoiceState(n) }
  const dialogs = useRef(0)
  const lastCancel = useRef(0)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const version = [lab.bus.version("config"), lab.bus.version("workspace")] // re-render the shell on these
  const sub = useRef(0)
  const [, force] = useState(0)
  useEffect(() => { const offs = ["config", "workspace", "sessions"].map(t => lab.bus.subscribe(t, () => force(++sub.current))); return () => offs.forEach(off => off()) }, [lab])
  void version

  const theme = themeByName(previewTheme ?? lab.config.theme)
  useEffect(() => { try { renderer.setBackgroundColor(theme.bg) } catch { /* older renderers */ } }, [theme.bg])
  // what goes on is said outside the screen too: the title of the tab, the terminal's program status, and a desktop
  // notification when something needs the person while they look elsewhere
  useOutside(lab, renderer as unknown as Terminal, basename(ws.tab.cwd))
  // a theme being tried on lasts only while the picker is open, however the picker was closed
  useEffect(() => { if (overlay?.name !== "themes") setPreviewTheme(undefined) }, [overlay?.name])

  /** One activity log per tab, like the other function-key views: the key opens it, goes to it, and closes it. */
  const toggleLogs = () => {
    const open = ws.tab.floating.find(f => f.pane.content.type === "logs")
    if (!open) { const pane = ws.focused; ws.float({ type: "logs", sessionId: pane?.content.type === "session" ? pane.content.sessionId : undefined }); return }
    if (ws.tab.focus === open.pane.id && ws.tab.floatingVisible) ws.closePane(open.pane.id)
    else { if (!ws.tab.floatingVisible) ws.toggleFloatingLayer(); ws.focus(open.pane.id) }
  }
  /** What quitting now would cost, in words. Empty when nothing would be lost. */
  const quitCost = () => {
    // what another Rogue Scientist process is running goes on there: leaving this one stops nothing of it
    const working = lab.activeSessions().filter(s => (s.record.status === "working" || s.record.status === "waiting") && !s.elsewhere).length
    const drafts = unsentDrafts(key => (key.startsWith("pane:") ? ws.state.tabs.some(t => ws.pane(key.slice(5), t)) : !!lab.session(key.slice(key.indexOf(":") + 1))))
    // a command an agent left running in the background (a training run) ends with the agent's process
    const jobs = lab.allRunningJobs()
    const what = jobs.length === 1 ? ` (${jobs[0]!.what.length > 48 ? `${jobs[0]!.what.slice(0, 47)}…` : jobs[0]!.what})` : ""
    // a compute job is a worker of its own and outlives the window: whether it goes on is asked (kit/quit.ts)
    let computing: ReturnType<NonNullable<AppProps["compute"]>["listJobs"]> = []
    try { computing = jobsAtQuit(props.compute?.listJobs() ?? [], ownedHere(lab)) } catch { /* asked without them */ }
    return { working, computing, text: [working ? `${working === 1 ? "1 agent is" : `${working} agents are`} still working and will be stopped` : "", jobs.length ? `${jobs.length === 1 ? "1 command" : `${jobs.length} commands`} left running in the background${what} will be stopped` : "", drafts ? `${drafts === 1 ? "1 unsent message" : `${drafts} unsent messages`} will be lost` : ""].filter(Boolean).join(", and ") }
  }
  /** Quit, after asking when that would stop work in progress or lose a message being written. */
  const askQuit = () => {
    const cost = quitCost()
    const jobs = jobsQuitSaid(cost.computing)
    if (!cost.text && !jobs) { props.onQuit(); return }
    setChoice(0)
    const lost = cost.text ? `${cost.text[0]!.toUpperCase()}${cost.text.slice(1)}.${cost.working === 1 ? " Its conversation is saved up to this point." : cost.working ? " Their conversations are saved up to this point." : ""}` : ""
    // with jobs at work the quit has two forms: the one Y and the same key again take stops them, the other lets them go on
    setDialog({ id: ++dialogs.current, kind: "confirm", title: "Quit Rogue Scientist?", danger: true, again: lab.config.keys.quit, body: [lost, jobs].filter(Boolean).join(" "),
      ...(jobs ? { confirm: "Quit and stop jobs", onConfirm: () => props.onQuit("stop"), other: "Quit, jobs go on", onOther: () => props.onQuit("keep") } : { confirm: "Quit", onConfirm: () => props.onQuit() }) })
  }

  const say = (text: string, tone: "info" | "good" | "error" = "info") => {
    clearTimeout(toastTimer.current)
    const id = Date.now()
    setToast({ text, tone, id })
    // long enough to read: a refusal with its reason, or a line about a file that was kept, is more than a glance
    toastTimer.current = setTimeout(() => setToast(t => (t?.id === id ? undefined : t)), Math.min(12_000, tone === "error" ? Math.max(6000, text.length * 55) : Math.max(3500, text.length * 45)))
  }
  /**
   * A line that confirms what the last command did ("Tab closed", "Floating panes hidden") goes when the next command
   * is begun, so that it never stands under a screen it no longer describes. A refusal carries a reason to read, and
   * stays for its time.
   */
  const forget = () => { lastCancel.current = 0; setToast(t => (t && t.tone !== "error" ? undefined : t)) } // with the line that offered it, "again to quit" is over too
  /** Every change of a setting goes through here, so a change that was not written is said once, in one place, with its reason. */
  const configure = (edit: (raw: Record<string, any>) => void): boolean => {
    const result = props.configure(edit)
    if (!result.saved) { say(result.reason, "error"); return false }
    // the first change made here rewrites a hand-written file without its comments: say where the person's own version went
    if (result.backup) say(`Your config file was rewritten without its comments. The version you wrote is kept beside it as ${basename(result.backup)}.`)
    return true
  }
  const app: AppApi = useMemo(() => ({
    lab, workspace: ws, discovery: props.discovery, collab: props.collab, helpers: props.helpers, compute: props.compute, overlay, mode, keys: lab.config.keys,
    open: (name: OverlayName, p?: Record<string, any>) => {
      if (name === "logs") { toggleLogs(); setOverlay(undefined); return }
      setOverlay({ name, props: p })
    },
    close: () => setOverlay(undefined),
    setMode,
    setTheme: (name: string, preview?: boolean) => { if (preview) setPreviewTheme(name); else { setPreviewTheme(undefined); configure(raw => { raw.theme = name }) } },
    toast: say,
    prompt: o => setDialog({ id: ++dialogs.current, kind: "prompt", ...o }),
    confirm: o => { setChoice(0); setDialog({ id: ++dialogs.current, kind: "confirm", ...o }) },
    configure,
    did: (result: unknown) => {
      const refused = result && typeof result === "object" && "refused" in result ? String((result as { refused: unknown }).refused) : undefined
      if (refused) say(refused, "error")
      return !refused
    },
    startConversation: (paneId, prompt, target) => {
      const t = target ?? lab.defaultTarget()
      if (!t) { setToast({ text: "No agent is available. Open settings to add one.", tone: "error", id: Date.now() }); return }
      const tab = ws.state.tabs.find(x => ws.pane(paneId, x)) ?? ws.tab
      // a conversation can begin with a goal: it is a Laboratory conversation then, and Rogue Scientist gives the agent its first message
      const goal = goalArg(prompt)
      if (goal?.trim()) ws.setSpace(tab.id, "laboratory")
      const s = lab.createSession({ target: t, cwd: tab.cwd, title: titleFrom(goal?.trim() || prompt), space: ws.spaceOf(tab) })
      ws.setContent(paneId, { type: "session", sessionId: s.record.id })
      // Without /goal the message is sent as it is. Whether it is a goal is the agent's to say, in its brief, and
      // Rogue Scientist takes it up from there (src/boot.ts): it no longer reads a goal out of the person's sentence.
      if (goal === undefined) { void lab.send(s.record.id, prompt); return }
      const did = goalCommand(keeping.keeper, lab, s.record.id, goal)
      if (did.error) setToast({ text: did.error, tone: "error", id: Date.now() })
    },
    setSpace: space => {
      const tab = ws.tab
      if (ws.spaceOf(tab) === space) return
      ws.setSpace(tab.id, space)
      // into Laboratory the conversations follow by themselves (boot.ts); back to General they are told here
      if (space === "general") for (const id of ws.sessionsIn(tab)) lab.setSpace(id, "general", () => SWITCHED_TO_GENERAL)
      say(space === "laboratory" ? "Laboratory mode: agents in this tab show their work as a brief and a board" : "General mode: an ordinary conversation, without a brief or a board being asked for")
    },
    quit: askQuit,
  }), [overlay, mode, props.compute, lab.bus.version("config")])

  // a config problem should be seen once at start, not discovered later
  useEffect(() => {
    const n = lab.loaded.issues.length
    if (!n && props.workspace.previous) app.toast(`New conversation · ${chordLabel(lab.config.keys.sessions)} for earlier ones`)
    if (n) app.toast(`Your config file has ${n} issue${n > 1 ? "s" : ""}. Open settings (${chordLabel(lab.config.keys.leader)} then e) to see ${n > 1 ? "them" : "it"}.`, "error")
  }, [])

  const handler = useRef<(e: KeyEvent) => void>(() => {})
  handler.current = (e: KeyEvent) => {
    const k = lab.config.keys
    const { overlay, mode, dialog, choice } = live.current // not what was last drawn: see `live`
    const stop = () => e.preventDefault()
    const act = (id: string) => buildActions(app).find(a => a.id === id)?.run()

    // ── dialogs own the keyboard ────────────────────────────────────────
    if (dialog) {
      if (plain(e, "escape") || matches(e, k.cancel)) { stop(); setDialog(undefined); return }
      if (dialog.kind === "confirm") {
        stop()
        if (matches(e, dialog.again)) { setDialog(undefined); dialog.onConfirm() }
        else if (plain(e, "left") || plain(e, "right") || plain(e, "tab")) { const n = dialog.other ? 3 : 2; setChoice((choice + (plain(e, "left") ? n - 1 : 1)) % n) }
        else if (plain(e, "y")) { setDialog(undefined); dialog.onConfirm() }
        else if (plain(e, "n")) setDialog(undefined)
        else if (plain(e, "return")) { setDialog(undefined); if (choice === 1) dialog.onConfirm(); else if (choice === 2) dialog.onOther?.() }
      }
      return
    }

    // ── command modes: one key, then back to normal ─────────────────────
    if (mode !== "normal") {
      stop()
      const ch = e.sequence && e.sequence.length === 1 ? e.sequence : e.name
      const done = () => setMode("normal")
      if (plain(e, "escape") || matches(e, k.leader) || matches(e, k.cancel)) { done(); return }
      const dir = !e.ctrl ? DIRS[e.name] : undefined
      if (mode === "leader") {
        if (dir && e.name.length > 1) { ws.focusDir(dir); done(); return } // the arrows; the letters are commands here (l is the log)
        if (/^[1-9]$/.test(ch)) { const t = ws.state.tabs[Number(ch) - 1]; if (t) ws.switchTab(t.id); done(); return }
        const next: Record<string, Mode> = { p: "pane", t: "tab", r: "resize", m: "move" }
        if (next[ch]) { setMode(next[ch]!); return }
        done()
        const map: Record<string, string> = { n: "new", x: "close-pane", z: "zoom", w: "float-toggle", s: "sessions", a: "models", i: "inbox", c: "collab", e: "settings", "?": "help", "/": "help", q: "quit", "]": "tab-next", "[": "tab-prev", o: "mode-switch" }
        if (e.name === "space") setOverlay({ name: "palette" })
        else if (e.name === "tab") ws.focusNext(e.shift ? -1 : 1)
        else if (ch === "l" ) act("logs")
        else if (map[ch]) act(map[ch]!)
        return
      }
      if (mode === "pane") {
        if (dir && e.name.length > 1) { ws.focusDir(dir); return }
        done()
        const map: Record<string, string> = { r: "split-right", d: "split-down", s: "stack", a: "float", e: "float-embed", b: "break", t: "terminal", g: "diff", f: "file", o: "agents", c: "compute", x: "close-pane", z: "zoom" }
        if (map[ch]) act(map[ch]!)
        return
      }
      if (mode === "tab") {
        if (e.name === "left" || ch === "h") { ws.cycleTab(-1); return }
        if (e.name === "right" || ch === "l") { ws.cycleTab(1); return }
        if (ch === "<" || ch === ",") { ws.moveTab(ws.tab.id, -1); return }
        if (ch === ">" || ch === ".") { ws.moveTab(ws.tab.id, 1); return }
        if (/^[1-9]$/.test(ch)) { const t = ws.state.tabs[Number(ch) - 1]; if (t) ws.switchTab(t.id); done(); return }
        done()
        const map: Record<string, string> = { n: "tab-new", r: "tab-rename", d: "tab-cwd", x: "tab-close", u: "tab-reopen" }
        if (map[ch]) act(map[ch]!)
        return
      }
      if (mode === "resize") { if (dir) ws.resize(dir); else if (ch === "=") ws.equalize(); else if (plain(e, "return")) done(); return }
      if (mode === "move") { if (dir) ws.movePane(dir); else if (plain(e, "return")) done(); return }
      return
    }

    // ── normal mode ─────────────────────────────────────────────────────
    const focused = ws.focused
    const inTerminal = !overlay && focused?.content.type === "terminal"
    if (matches(e, k.leader)) { stop(); forget(); setOverlay(undefined); setMode("leader"); return }
    const toggle = (name: OverlayName) => { stop(); if (overlay?.name === name) setOverlay(undefined); else { forget(); app.open(name) } }
    if (matches(e, k.help)) return toggle("help")
    if (matches(e, k.sessions)) return toggle("sessions")
    if (matches(e, k.models)) return toggle("models")
    if (matches(e, k.inbox)) return toggle("inbox")
    if (matches(e, k.logs)) { stop(); forget(); app.open("logs"); return }
    if (inTerminal) return // everything else belongs to the shell in the pane
    if (matches(e, k.palette)) return toggle("palette")
    if (matches(e, k.quit)) { stop(); askQuit(); return }
    if (matches(e, k.cancel)) {
      if (overlay) { stop(); setOverlay(undefined); return }
      const s = focused?.content.type === "session" ? lab.session(focused.content.sessionId) : undefined
      if (s && (s.record.status === "working" || s.record.status === "waiting" || props.helpers.active(s.record.id))) return // the pane stops the turn, or the agents it asked for
      stop()
      if (Date.now() - lastCancel.current < 1500) props.onQuit()
      else { lastCancel.current = Date.now(); const cost = quitCost().text; app.toast(`Press ${chordLabel(k.cancel)} again to quit${cost ? ` · ${cost}` : ""}`) }
      return
    }
    if (overlay) return
    // conveniences for terminals that report Alt
    if ((e.meta || e.option) && !e.ctrl) {
      const d = DIRS[e.name]
      if (d) { stop(); ws.focusDir(d); return }
      if (e.name === "n") { stop(); app.did(ws.splitAuto()); return }
      if (/^[1-9]$/.test(e.name)) { const t = ws.state.tabs[Number(e.name) - 1]; if (t) { stop(); ws.switchTab(t.id) } return }
    }
  }
  // Someone is at the keyboard: what the conversation in focus says has been seen (src/core/lab.ts markSeen).
  const present = () => { keyboard.inputAt = Date.now(); const f = ws.focused; if (f?.content.type === "session") lab.markSeen(f.content.sessionId, keyboard.inputAt) }
  useEffect(() => { lab.lastInputAt = () => keyboard.inputAt; return () => { lab.lastInputAt = undefined } }, [lab])
  useEffect(() => {
    const fn = (e: KeyEvent) => { present(); handler.current(e) }
    const keys = renderer.keyInput as any
    keys.prependListener("keypress", fn) // ahead of every pane and overlay
    return () => { keys.off("keypress", fn) }
  }, [renderer])

  const bodyH = Math.max(1, H - 2)
  const O = overlay?.name
  const oprops = { W, H, props: overlay?.props }
  return <AppContext.Provider value={app}>
    <ThemeContext.Provider value={theme}>
      <box width={W} height={H} backgroundColor={theme.bg} onMouseDown={() => present()}>
        <TabBar width={W} />
        <WorkspaceView width={W} height={bodyH} keyboard={!overlay && !dialog && mode === "normal"} />
        <StatusBar width={W} height={H} mode={mode} toast={toast} />
        {mode !== "normal" ? <ModeMenu mode={mode} W={W} H={H} /> : null}
        {overlay ? <Scrim W={W} H={H - 1} z={90} onPress={() => setOverlay(undefined)} /> : null}
        {overlay ? <ActiveContext.Provider value={!dialog && mode === "normal"}>
          {O === "palette" ? <Palette {...oprops} /> : O === "models" ? <Models {...oprops} /> : O === "sessions" ? <Sessions {...oprops} /> : O === "inbox" ? <Inbox {...oprops} />
            : O === "settings" ? <Settings {...oprops} /> : O === "collab" ? <CollabOverlay {...oprops} /> : O === "help" ? <Help {...oprops} /> : O === "themes" ? <Themes {...oprops} /> : null}
        </ActiveContext.Provider> : null}
        {dialog ? <Scrim W={W} H={H - 1} z={190} onPress={() => setDialog(undefined)} /> : null}
        {dialog ? <DialogBox key={dialog.id} dialog={dialog} W={W} H={H} choice={choice} close={() => setDialog(undefined)} isOpen={() => live.current.dialog === dialog} /> : null}
      </box>
    </ThemeContext.Provider>
  </AppContext.Provider>
}

/**
 * What is behind a modal surface recedes: still there for context, no longer competing with it,
 * and a click on it dismisses the surface instead of reaching the pane underneath.
 * The status line is left alone, because messages raised from inside an overlay appear there.
 */
function Scrim({ W, H, z, onPress }: { W: number; H: number; z: number; onPress: () => void }) {
  const c = useTheme()
  return <box position="absolute" left={0} top={0} width={W} height={H} zIndex={z} backgroundColor={c.bg + "C8"}
    onMouseDown={e => { e.stopPropagation(); e.preventDefault(); if (e.button === 0) onPress() }} onMouseScroll={e => e.stopPropagation()} />
}

function StatusBar({ width, height, mode, toast }: { width: number; height: number; mode: Mode; toast?: { text: string; tone: "info" | "good" | "error" } }) {
  const c = useTheme()
  const app = useContextApp()
  useTopic("workspace"); useTopic("config"); useTopic("sessions"); useTopic("limits"); useTopic("providers")
  const k = app.keys
  const tab = app.workspace.tab
  // the mode of the conversation in focus, which can differ from the one new conversations start with
  const pane = app.workspace.focused
  const permission = (pane?.content.type === "session" ? app.lab.session(pane.content.sessionId)?.permissionMode : undefined) ?? app.lab.config.permission_mode
  const n = app.workspace.allPanes().length
  const hidden = tab.floatingVisible ? 0 : tab.floating.length
  // How much of an agent's allowance is used, as the agent last said: a limit reached or nearly reached, of any
  // agent, comes first and is kept in every width; otherwise that of the agent in focus, as the first part to go.
  const now = Date.now()
  // the agent and model of the conversation in focus, or those a new one would start with: of an agent that counts
  // its models in groups (Antigravity), the windows of that model's group are the ones said
  const focus = pane?.content.type === "session" ? app.lab.session(pane.content.sessionId)?.record : pane?.content.type === "new" ? app.lab.defaultTarget(pane.content.target) : undefined
  const inFocus = focus?.provider
  const allowances = [...app.lab.providers.values()].flatMap(p => { const line = limitsLine(p.name, windowsOf(app.lab.limits.get(p.id), p.id === inFocus ? focus?.model : undefined), now, ms => clock(ms, now)); return line ? [{ id: p.id, ...line }] : [] })
  const allowance = allowances.find(a => a.urgent) ?? allowances.find(a => a.id === inFocus) ?? allowances[0]
  let pressing = allowance?.urgent ? allowance.text : undefined
  const parts = {
    dir: tildify(tab.cwd), panes: n > 1 ? `${n} panes${hidden ? ` (${hidden} hidden)` : ""}` : undefined,
    zoom: tab.zoomed ? { long: `maximized (${chordLabel(k.leader)} z restores)`, short: "maximized" } : undefined,
    mode: permission !== "ask" ? MODE_SAID[permission] : undefined,
    limit: allowance && !allowance.urgent ? allowance.text : undefined,
    limitShort: allowance && !allowance.urgent ? allowance.short : undefined,
  }
  const info = [pressing, statusInfo(Infinity, parts)].filter(Boolean).join("  ·  ")
  const inTerminal = !app.overlay && app.workspace.focused?.content.type === "terminal"
  const modeName = mode === "leader" ? "MENU" : mode.toUpperCase()
  const badge = mode !== "normal" ? modeName.length + 3 : 0
  // A message is there to be read. One that fits the bar is shown in it, whole, and the hints take what is left;
  // a longer one stands on the rows above the bar, and the bar stays as it was.
  const barRoom = width - 4 - badge - (mode !== "normal" ? Bun.stringWidth(modeEscape(mode)) : 0) // what the bar can hold beside the least it must show
  const fits = !!toast && !toast.text.includes("\n") && Bun.stringWidth(toast.text) <= barRoom
  const inline = fits ? toast!.text : undefined
  const above = toast && !fits ? messageRows(toast.text, width - 1) : []
  // The directory matters more than the fifth hint. Beside it the hints keep a floor, so the way to the commands and to help stays on the bar.
  const left = inline ? Bun.stringWidth(inline) : Math.min(Bun.stringWidth(info), Math.floor(width * 0.45))
  const hints = mode !== "normal" ? modeEscape(mode) : statusHints(inline ? width - left - 5 : Math.max(width - left - 5, Math.min(30, Math.floor(width * 0.45))), k, { terminal: inTerminal })
  const room = Math.max(4, width - Bun.stringWidth(hints) - 4 - badge)
  // a pressing allowance too long for the bar says its most used window alone, so its reset time is not cropped off
  if (pressing && allowance && Bun.stringWidth(pressing) > room - 1) pressing = allowance.short
  const tone = toast ? (toast.tone === "error" ? c.error : toast.tone === "good" ? c.good : c.text) : c.muted
  return <>
    <box height={1} flexShrink={0} flexDirection="row" backgroundColor={c.panel} paddingRight={1}>
      {mode !== "normal" ? <text bg={c.accent} fg={c.bg} attributes={BOLD} selectable={false}>{` ${modeName} `}</text> : null}
      {pressing && !inline ? <text wrapMode="none" selectable={false} flexShrink={0} fg={c.warn}>{" " + crop(pressing, Math.max(4, room - 1))}</text> : null}
      {(() => { const rest = pressing && !inline ? room - 1 - Bun.stringWidth(crop(pressing, Math.max(4, room - 1))) - 2 : room
        return rest < 4 ? null : <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1} fg={inline ? tone : c.muted}>{(pressing && !inline ? "  " : " ") + (inline ? crop(inline, room) : cropStart(statusInfo(rest, parts), rest))}</text> })()}
      {/* a key is what the eye looks for in this row: it is bold, and the word that says what it does is faint */}
      <text wrapMode="none" selectable={false} flexShrink={0} fg={c.faint}>{hints.split("  ·  ").map((part, n) => { const cut = part.lastIndexOf(" "), key = /^(Ctrl|Alt|Shift|Esc|F\d)/.test(part) && cut > 0
        return <span key={n}>{n ? "  ·  " : ""}{key ? <span fg={c.text} attributes={BOLD}>{part.slice(0, cut)}</span> : null}{key ? part.slice(cut) : part}</span> })}</text>
    </box>
    {above.length ? <box position="absolute" left={0} top={Math.max(0, height - 1 - above.length)} width={width} height={above.length} zIndex={200} backgroundColor={c.panel} border={["left"]} borderColor={tone}
      customBorderChars={{ topLeft: "", topRight: "", bottomLeft: "", bottomRight: "", horizontal: "", vertical: "▌", topT: "", bottomT: "", leftT: "", rightT: "", cross: "" } as any}>
      {above.map((row, i) => <text key={i} wrapMode="none" selectable={false} fg={tone}>{row}</text>)}
    </box> : null}
  </>
}

/** Which-key style menu: shows what the next key will do while a command mode is active. */
function ModeMenu({ mode, W, H }: { mode: Mode; W: number; H: number }) {
  const c = useTheme()
  const { items, keyW, cellW, cols, rows } = modeMenu(mode, W)
  return <box position="absolute" left={0} top={H - 1 - rows - 1} width={W} height={rows + 1} zIndex={150} backgroundColor={c.panel} border={["top"]} borderColor={c.accent} paddingX={1}>
    {Array.from({ length: rows }, (_, r) => <text key={r} wrapMode="none" selectable={false}>
      {Array.from({ length: cols }, (_, col) => { const it = items[col * rows + r]; return it ? <span key={col}><span fg={c.accent} attributes={BOLD}>{pad(it[0], keyW)}</span><span fg={c.text}>{pad(it[1], cellW - keyW)}</span></span> : null })}
    </text>)}
  </box>
}

function DialogBox({ dialog, W, H, choice, close, isOpen }: { dialog: Dialog; W: number; H: number; choice: number; close: () => void; isOpen: () => boolean }) {
  const c = useTheme()
  const [problem, setProblem] = useState<string | undefined>()
  const w = Math.max(8, Math.min(W - 4, 72))
  /** An answer the prompt's owner refuses stays in the field with the reason under it; an answer that opened the next prompt does not close that one. */
  const submit = (value: string) => {
    if (dialog.kind !== "prompt") return
    if (!value.trim() && !dialog.allowEmpty) { close(); return }
    const refused = dialog.onSubmit(value.trim())
    if (typeof refused === "string") setProblem(refused)
    else if (isOpen()) close()
  }
  // the reason an answer was refused is read whole: it says what to type instead
  const reason = problem ? wrapLine(problem, w - 4).map(row => row.trimEnd()).slice(0, 4) : []
  const bodyLines = dialog.kind === "confirm" ? Math.ceil(dialog.body.length / (w - 4)) + 1 : 0
  const h = dialog.kind === "prompt" ? 5 + Math.max(0, reason.length - 1) : Math.min(H - 2, bodyLines + 6)
  return <box position="absolute" left={Math.floor((W - w) / 2)} top={Math.max(1, Math.floor((H - h) / 3))} width={w} height={h} zIndex={200} backgroundColor={c.panel} border borderStyle="rounded"
    borderColor={dialog.kind === "confirm" && dialog.danger ? c.error : c.accent} paddingX={1}>
    <text fg={c.accent} attributes={BOLD} wrapMode="none" selectable={false}>{crop(dialog.title, w - 4)}</text>
    {dialog.kind === "prompt" ? <>
      <box height={1} flexShrink={0} flexDirection="row" gap={1}><text fg={c.accent} selectable={false}>›</text>
        <ActiveContext.Provider value={true}><LineInput initial={dialog.initial} placeholder={dialog.placeholder} onSubmit={submit} /></ActiveContext.Provider>
      </box>
      {reason.length ? reason.map((row, i) => <text key={i} fg={c.error} wrapMode="none" selectable={false}>{row}</text>) : <text fg={c.faint} selectable={false}>⏎ confirm · Esc cancel</text>}
    </> : <>
      <box flexGrow={1} minHeight={0} paddingTop={1} overflow="hidden"><text fg={c.text} wrapMode="word">{dialog.body}</text></box>
      <box height={1} flexShrink={0} flexDirection="row" gap={2}>
        <text bg={choice === 0 ? c.raised : undefined} fg={choice === 0 ? c.text : c.muted} attributes={choice === 0 ? BOLD : 0} selectable={false}>{` ${dialog.cancel ?? "Cancel"} `}</text>
        <text bg={choice === 1 ? (dialog.danger ? c.error : c.accent) : undefined} fg={choice === 1 ? c.bg : dialog.danger ? c.error : c.accent} attributes={BOLD} selectable={false}>{` ${dialog.confirm} `}</text>
        {dialog.other ? <text bg={choice === 2 ? c.accent : undefined} fg={choice === 2 ? c.bg : c.accent} attributes={BOLD} selectable={false}>{` ${dialog.other} `}</text> : null}
        <box flexGrow={1} />
        <text fg={c.faint} selectable={false}>{dialog.other ? "← → · ⏎ · Y / N" : "← → choose · ⏎ · Y / N"}</text>
      </box>
    </>}
  </box>
}
