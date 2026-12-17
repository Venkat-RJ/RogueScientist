import { mkdirSync, statSync, writeFileSync } from "node:fs"
const isDir = (p: string) => { try { return statSync(p).isDirectory() } catch { return false } }
const isFile = (p: string) => { try { return statSync(p).isFile() } catch { return false } }
import { fileURLToPath } from "node:url"
import { join, resolve } from "node:path"
import { expandHome, rogueScientistHome, tildify } from "../store/paths"
import { PERMISSION_MODES, uid } from "../core/types"
import { MODE_HELP } from "./status-text"
import type { App } from "./context"
import { chordLabel } from "./context"
import { toMarkdown } from "./transcript"
import { lastAssistantText } from "../core/reduce"
import { latestBoard } from "../core/blocks"
import { goalCommand, keeping, kept } from "../board/keep"
import { parseKeep } from "../board/goal"
import { bestRow, judgeFor, judgedLine, judging, runJudge, setJudge } from "../board/judge"

export interface Action { id: string; title: string; group: string; keys?: string; detail?: string; run: () => void; when?: boolean }

const focusedSession = (app: App) => { const p = app.workspace.focused; return p?.content.type === "session" ? app.lab.session(p.content.sessionId) : undefined }

/** Close a pane, from the menu or from the mark in its bar. A conversation whose agent works goes on working: that is said, with the way back. */
export function closePane(app: App, paneId?: string) {
  const ws = app.workspace, pane = paneId ? ws.allPanes(ws.tab).find(p => p.id === paneId) : ws.focused
  const s = pane?.content.type === "session" ? app.lab.session(pane.content.sessionId) : undefined
  const busy = s?.record.status === "working" || s?.record.status === "waiting"
  ws.closePane(pane?.id)
  if (busy) app.toast(`Pane closed · the agent keeps working · ${chordLabel(app.keys.sessions)} to reopen it`)
}

export function openCompute(app: App) {
  const ws = app.workspace
  const existing = ws.allPanes(ws.tab).find(pane => pane.content.type === "compute")
  if (!existing) {
    app.did(ws.openReadable({ type: "compute" }, { w: 58, h: 18 }))
    return
  }
  ws.focus(existing.id)
}

/**
 * The conversation that leads research in the tab in front: the one the Analytics page is about. A conversation an
 * agent brought in leads nothing, and neither does one outside the Laboratory.
 */
export function leadHere(app: App): string | undefined {
  const ws = app.workspace
  if (ws.spaceOf(ws.tab) !== "laboratory") return undefined
  const shown = ws.focused?.content
  if (shown?.type === "analytics" || shown?.type === "prior") return shown.sessionId
  const ids = ws.allPanes(ws.tab).flatMap(p => (p.content.type === "session" || p.content.type === "board" || p.content.type === "others" || p.content.type === "ideas" || p.content.type === "spent" ? [p.content.sessionId] : []))
  return ids.find(id => { const r = app.lab.session(id)?.record; return !!r && !r.parentId && !r.runId })
}

/** The Spent pane of the conversation that leads here: the one that is open, or a new one under the sub agents, where they are on the screen. */
export function openSpent(app: App) {
  const ws = app.workspace, sessionId = leadHere(app)
  if (!sessionId) return
  const existing = ws.allPanes(ws.tab).find(p => p.content.type === "spent" && p.content.sessionId === sessionId)
  if (existing) { ws.focus(existing.id); return }
  const under = ws.allPanes(ws.tab).find(p => p.content.type === "others" && p.content.sessionId === sessionId)
  if (under) { ws.attach("down", { type: "spent", sessionId }, under.id, undefined, 0.85); return }
  app.did(ws.openReadable({ type: "spent", sessionId }, { w: 70, h: 9 }))
}

/** The Ideas pane of the conversation that leads here: the one that is open, or a new one where it fits. */
export function openIdeas(app: App) {
  const ws = app.workspace, sessionId = leadHere(app)
  if (!sessionId) return
  const existing = ws.allPanes(ws.tab).find(p => p.content.type === "ideas" && p.content.sessionId === sessionId)
  if (existing) { ws.focus(existing.id); return }
  // under the Board where it is on the screen, as it is opened by itself (src/boot.ts)
  const board = ws.allPanes(ws.tab).find(p => p.content.type === "board" && p.content.sessionId === sessionId)
  if (board) { ws.attach("down", { type: "ideas", sessionId }, board.id, undefined, 0.85); return }
  app.did(ws.openReadable({ type: "ideas", sessionId }, { w: 44, h: 10 }))
}

/** The Analytics page, in a tab of its own: the one that is open for this conversation, or a new one. */
export function openAnalytics(app: App) {
  const ws = app.workspace, sessionId = leadHere(app)
  if (!sessionId) return
  for (const tab of ws.state.tabs) {
    const pane = ws.allPanes(tab).find(p => p.content.type === "analytics" && p.content.sessionId === sessionId)
    if (pane) { ws.switchTab(tab.id); ws.focus(pane.id); return }
  }
  ws.newTab(app.lab.session(sessionId)?.record.cwd ?? ws.tab.cwd, "Analytics", { type: "analytics", sessionId }, "laboratory")
}

/** The Prior work page, in a tab of its own: the one that is open for this conversation, or a new one. */
export function openPrior(app: App) {
  const ws = app.workspace, sessionId = leadHere(app)
  if (!sessionId) return
  for (const tab of ws.state.tabs) {
    const pane = ws.allPanes(tab).find(p => p.content.type === "prior" && p.content.sessionId === sessionId)
    if (pane) { ws.switchTab(tab.id); ws.focus(pane.id); return }
  }
  ws.newTab(app.lab.session(sessionId)?.record.cwd ?? ws.tab.cwd, "Prior work", { type: "prior", sessionId }, "laboratory")
}

export function openColabSetup(app: App) {
  const ws = app.workspace
  for (const tab of ws.state.tabs) {
    const pane = ws.allPanes(tab).find(p => p.content.type === "terminal" && p.content.colabSignIn)
    if (pane) {
      ws.switchTab(tab.id)
      ws.focus(pane.id)
      return
    }
  }
  const launcher = fileURLToPath(new URL("../../bin/roguescientist", import.meta.url))
  app.did(ws.openReadable({ type: "terminal", termId: uid("term"), argv: [launcher, "compute", "connect"], colabSignIn: true }, { w: 54, h: 12 }))
}

/** Every command in one list. The palette, the leader modes and the help screen all read from here. */
export function buildActions(app: App): Action[] {
  const ws = app.workspace, lab = app.lab
  const k = app.keys
  const L = chordLabel(k.leader)
  const s = focusedSession(app)
  const busy = s?.record.status === "working" || s?.record.status === "waiting"
  // a turn that another Rogue Scientist process runs is shown here and stopped only there
  const mine = busy && !s?.elsewhere
  // other conversations visible in this tab, nearest first: the candidates for an explicit share
  const others = ws.sessionsIn(ws.tab).filter(id => id !== s?.record.id).map(id => lab.session(id)).filter((x): x is NonNullable<typeof x> => !!x)
  // everything that is working anywhere, not only in the focused pane
  const working = lab.activeSessions().filter(x => (x.record.status === "working" || x.record.status === "waiting") && !x.elsewhere)
  const stopAll = () => {
    // a workflow first, so that it knows it was stopped and does not start its next step; then helpers; then whatever else is working
    for (const run of app.collab.list()) if (run.status === "running" && !app.collab.runsElsewhere(run.id)) void app.collab.cancel(run.id)
    for (const x of lab.activeSessions()) if (app.helpers.running(x.record.id).length) void app.helpers.stop(x.record.id)
    for (const x of working) void lab.cancel(x.record.id)
    app.toast(working.length === 1 ? "Stopped 1 agent" : `Stopped ${working.length} agents`, "info")
  }
  // the board of the focused conversation, when its agent handed one over: looked for in what is loaded of it
  const board = s ? latestBoard(s.history.length ? [...s.history, ...s.items] : s.items) : undefined
  const openBoard = () => {
    if (!s) return
    const id = s.record.id
    for (const t of ws.state.tabs) for (const p of ws.allPanes(t)) if (p.content.type === "board" && p.content.sessionId === id) { ws.switchTab(t.id); ws.focus(p.id); return }
    app.did(ws.split("right", { type: "board", sessionId: id }))
  }
  // One Agents pane says it all: one that is open in any tab is brought into view. A new one goes where it can be
  // read: a list of every agent is no use as a strip of a few columns, so it is stacked in front when no side has room.
  const openAgents = () => {
    for (const t of ws.state.tabs) for (const p of ws.allPanes(t)) if (p.content.type === "agents") { ws.switchTab(t.id); ws.focus(p.id); return }
    app.did(ws.openReadable({ type: "agents" }, { w: 80, h: 13 }))
  }
  const keeper = keeping.keeper, keptNow = s && keeper?.get(s.record.id)
  const judgeDir = s?.record.cwd ?? ws.tab.cwd, judge = judgeFor(judgeDir)
  const list: Action[] = [
    { id: "new", group: "Conversation", title: "New conversation", keys: `${L} n`, detail: "Open a fresh conversation in a new pane", run: () => { app.did(ws.splitAuto()) } },
    { id: "new-here", group: "Conversation", title: "New conversation in this pane", detail: "Replace this pane with a fresh conversation. The current one keeps running.", run: () => { const p = ws.focused; if (p) ws.setContent(p.id, { type: "new" }) } },
    { id: "sub-agents-list", group: "Conversation", title: "Back to the list of sub agents", when: !!ws.focused && !!listBehind(app, ws.focused.id), detail: "Show every sub agent of the conversation again, where this one's conversation is now", run: () => { const p = ws.focused; if (p) backToList(app, p.id) } },
    { id: "models", group: "Conversation", title: "Switch agent or model", keys: chordLabel(k.models), detail: "Pick the agent and model for the focused pane", run: () => app.open("models") },
    { id: "cancel", group: "Conversation", title: "Cancel execution", keys: chordLabel(k.cancel), detail: "Stop the turn running in the focused pane", when: mine, run: () => s && void lab.cancel(s.record.id) },
    { id: "cancel-all", group: "Conversation", title: `Stop every running agent (${working.length})`, when: working.length > 0, detail: "In every tab, and any collaboration. What they did so far stays.",
      run: () => (working.length === 1 ? stopAll() : app.confirm({ title: `Stop all ${working.length} agents?`, danger: true, confirm: "Stop them all", cancel: "Keep running",
        body: `${working.map(x => `"${x.record.title}"`).slice(0, 4).join(", ")}${working.length > 4 ? ` and ${working.length - 4} more` : ""} will be stopped where they are. What they have done so far stays in their conversations.`, onConfirm: stopAll })) },
    { id: "goal", group: "Conversation", title: keptNow?.objective ? "Change the goal of this conversation" : "Set a goal for this conversation", keys: "/goal", when: !!s && !!keeper && !s.record.parentId && !s.record.runId && !s.elsewhere,
      detail: "What should be reached, and until when if you name a time. Rogue Scientist keeps the agent at it and ends when the goal is reached.",
      run: () => s && app.prompt({ title: "What should be reached?", initial: keptNow?.objective ?? "", placeholder: "get the score below 805 in 30m", onSubmit: v => {
        const did = goalCommand(keeper, lab, s.record.id, v)
        if (!did.error && did.set) app.setSpace("laboratory")
        return did.error
      } }) },
    { id: "steer", group: "Conversation", title: "Tell the working agent something now", keys: "/steer", when: !!s && s.record.status === "working" && !s.elsewhere,
      detail: "It reads it before its next step, without stopping. A message typed without /steer waits for the turn to end.",
      run: () => s && app.prompt({ title: "What should it know now?", placeholder: "use the validation split, not the test split", onSubmit: v => { if (v.trim()) void lab.send(s.record.id, `/steer ${v}`) } }) },
    { id: "keep", group: "Conversation", title: "Keep this agent working while I am away", when: !!s && !!keeper && !keptNow && !s.record.parentId && !s.record.runId && !s.elsewhere,
      detail: "Each time a turn ends Rogue Scientist tells it to go on, for as long as you say. Ends sooner when you stop a turn.",
      run: () => s && app.prompt({ title: "Keep it working for how long?", initial: "1h", placeholder: "2h, 45m, or 2h 20 turns", onSubmit: v => {
        const limits = parseKeep(v)
        if (!limits) return "Write a time such as 2h, 45m or 1h 30m (a day at most), and if you like a number of turns: 2h 20 turns"
        return keeper!.start(s.record.id, limits)
      } }) },
    { id: "keep-stop", group: "Conversation", title: "Stop keeping this agent working", when: !!s && !!keptNow, detail: "The turn that is running goes on to its end; Rogue Scientist does not ask for another, ends the sub agents at work for the goal and stops their jobs.", run: () => s && keeper?.stop(s.record.id, "you ended it", undefined, "person") },
    // the judge belongs to a directory, so it can be set before there is a conversation there: on the tab's directory
    { id: "judge-set", group: "Conversation", title: judge ? "Change or remove the judge of this directory" : "Set a judge for this directory", when: !s?.record.parentId && !s?.record.runId,
      detail: judge ? `Now: ${judge.command}` : "A command of yours that prints a score. Rogue Scientist runs it on the best attempt in roguescientist-score.jsonl and says whether the agent's number is the judge's.",
      run: () => app.prompt({ title: "The judge's command (empty: no judge)", initial: judge?.command ?? "", placeholder: "python3 judge.py {model}", allowEmpty: true, onSubmit: v => {
        const refused = setJudge(judgeDir, v)
        if (refused) return refused
        app.toast(v.trim() ? `The judge is set for ${tildify(judgeDir)}` : "This directory has no judge now", "good")
        return undefined
      } }) },
    { id: "judge-run", group: "Conversation", title: "Run the judge now", when: !!judge && !judging(judgeDir), detail: judge ? `${judge.command}, on the best row of roguescientist-score.jsonl` : undefined, run: () => {
      const id = s?.record.id
      if (!bestRow(judgeDir)) { app.toast("There is no row with a score in roguescientist-score.jsonl to judge", "error"); return }
      app.toast("The judge is running")
      // a goal that waits for the judge's word on the row that reaches its score is told what the judge printed (Keeper.judgedNow)
      void runJudge(judgeDir, undefined, id ? kept.get(id)?.judging : undefined).then(j => { if (j && id) lab.addNotice(id, j.failed || !j.same ? "warn" : "info", `The judge: ${judgedLine(j)}.`); else if (j) app.toast(`The judge: ${judgedLine(j)}`, j.failed || !j.same ? "error" : "good"); if (id) keeping.keeper?.judgedNow(id, j) })
    } },
    { id: "retry", group: "Conversation", title: "Retry last message", keys: "Ctrl+R", when: !!s && !busy, run: () => { const last = s?.items.findLast(i => i.kind === "user" && i.source === "user"); if (s && last && "text" in last) void lab.send(s.record.id, last.text) } },
    { id: "search", group: "Conversation", title: "Search this conversation", keys: "Ctrl+F", when: !!s, run: () => app.toast("Press Ctrl+F in the conversation pane") },
    { id: "export", group: "Conversation", title: "Export conversation to Markdown", when: !!s, detail: `Writes a .md file under ${tildify(join(rogueScientistHome(), "exports"))}`, run: () => {
      if (!s) return
      const dir = join(rogueScientistHome(), "exports"); mkdirSync(dir, { recursive: true })
      const file = join(dir, `${s.record.title.replace(/[^\w.-]+/g, "-").slice(0, 60) || "conversation"}-${s.record.id.slice(1, 7)}.md`)
      writeFileSync(file, toMarkdown(s.record.title, `${lab.providers.get(s.record.provider)?.name ?? s.record.provider}${s.record.model ? ` · ${s.record.model}` : ""} · ${s.record.cwd} · exported ${new Date().toISOString()}`, [...s.history, ...s.items]))
      app.toast(`Exported to ${tildify(file)}`, "good")
    } },
    { id: "rename-session", group: "Conversation", title: "Rename conversation", when: !!s, run: () => s && app.prompt({ title: "Rename conversation", initial: s.record.title, onSubmit: v => lab.renameSession(s.record.id, v) }) },
    { id: "handoff", group: "Conversation", title: "Hand off context to another agent", when: !!s, detail: "Opens a new conversation with a summary you can edit before sending", run: () => app.open("models", { handoff: true }) },
    { id: "share-last", group: "Conversation", title: "Send the last answer to another agent in this tab", when: !!s && others.length > 0, detail: "Only that one answer is sent, after you confirm", run: () => {
      const to = others[0]
      const text = s ? lastAssistantText(s.items) : ""
      if (!s || !to) return
      if (!text.trim()) { app.toast("There is no answer to send yet", "error"); return }
      app.confirm({ title: `Send this answer to "${to.record.title}"?`, confirm: "Send",
        body: `${lab.providers.get(to.record.provider)?.name ?? to.record.provider} will receive the last answer from this conversation (${text.length} characters) and nothing else:\n\n${text.replace(/\s+/g, " ").slice(0, 220)}${text.length > 220 ? " …" : ""}`,
        onConfirm: () => void app.collab.share(s.record.id, to.record.id, text) })
    } },
    { id: "permission-mode", group: "Conversation", title: `Permission mode: ${s?.permissionMode ?? lab.config.permission_mode} (change)`, when: !!s, detail: `${PERMISSION_MODES.join(", ")} for this conversation. Now: ${MODE_HELP[s?.permissionMode ?? lab.config.permission_mode]}`, run: () => {
      if (!s) return
      const modes = PERMISSION_MODES
      lab.setPermissionMode(s.record.id, modes[(modes.indexOf(s.permissionMode) + 1) % modes.length]!)
    } },
    { id: "ask-again", group: "Conversation", title: "Ask before every action again", when: !!s && (s.standing.length > 0 || s.allowed.size > 0),
      detail: s?.standing.length ? `Takes back what you always allowed here: ${s.standing.map(g => g.what).join("; ")}` : "Takes back every \"always allow\" given in this conversation",
      run: () => s && void lab.askAgain(s.record.id) },
    { id: "terminate", group: "Conversation", title: "Terminate agent process", when: !!s?.conn, detail: "Stops the agent behind this conversation. The history stays.", run: () => s && app.confirm({ title: "Terminate agent process?", body: `This stops ${lab.providers.get(s.record.provider)?.name ?? "the agent"} for "${s.record.title}". The conversation stays and can be continued if the agent supports resuming.`, confirm: "Terminate", danger: true, onConfirm: () => void lab.terminate(s.record.id) }) },

    { id: "sessions", group: "Go to", title: "Browse conversations", keys: chordLabel(k.sessions), detail: "Rogue Scientist, Claude Code and Codex history", run: () => app.open("sessions") },
    { id: "inbox", group: "Go to", title: "Open the inbox", keys: chordLabel(k.inbox), detail: "Permissions, questions, failures and finished work", run: () => app.open("inbox") },
    { id: "collab", group: "Go to", title: "Start a collaboration", keys: `${L} c`, detail: "Run several agents together on one task", run: () => app.open("collab") },
    ...(app.workspace.previous ? [{ id: "restore-layout", group: "Go to", title: "Restore previous layout", detail: "Bring back the tabs and panes from last time", run: () => { if (app.workspace.restorePrevious()) app.toast("Previous layout restored") } }] : []),
    { id: "settings", group: "Go to", title: "Open settings", keys: `${L} e`, run: () => app.open("settings") },
    { id: "themes", group: "Go to", title: "Change theme", detail: "Rogue Scientist, Gruvbox, Catppuccin, Tokyo Night, Nord, Rosé Pine", run: () => app.open("themes") },
    { id: "help", group: "Go to", title: "Keyboard shortcuts", keys: chordLabel(k.help), run: () => app.open("help") },

    { id: "tab-new", group: "Tab", title: "Create tab", keys: `${L} t n`, detail: "A new workspace with its own directory and panes", run: () => app.prompt({ title: "Directory for the new tab", initial: tildify(ws.tab.cwd), onSubmit: v => { const dir = expand(v); if (!isDir(dir)) return `No such directory: ${v.trim()}`; app.workspace.newTab(dir) } }) },
    { id: "mode-switch", group: "Tab", title: ws.tab.space === "laboratory" ? "Switch this tab to General mode" : "Switch this tab to Laboratory mode", keys: `${L} o`,
      detail: ws.tab.space === "laboratory" ? "Now Laboratory: agents show an experiment as a brief and a board. General is an ordinary conversation. Nothing is stopped or closed."
        : "Now General. Laboratory is for an experiment, a study or a search you follow as it runs: a brief of the work, a board, a score. Nothing is stopped or closed.",
      run: () => app.setSpace(ws.tab.space === "laboratory" ? "general" : "laboratory") },
    { id: "tab-new-lab", group: "Tab", title: "Create Laboratory tab", detail: "A new tab in Laboratory mode, with its own directory", run: () => app.prompt({ title: "Directory for the new Laboratory tab", initial: tildify(ws.tab.cwd), onSubmit: v => { const dir = expand(v); if (!isDir(dir)) return `No such directory: ${v.trim()}`; app.workspace.newTab(dir, undefined, undefined, "laboratory") } }) },
    { id: "tab-rename", group: "Tab", title: "Rename tab", keys: `${L} t r`, run: () => app.prompt({ title: "Rename tab", initial: ws.tab.name, onSubmit: v => ws.renameTab(ws.tab.id, v) }) },
    { id: "tab-cwd", group: "Tab", title: "Change tab directory", keys: `${L} t d`, detail: "New conversations in this tab start here", run: () => app.prompt({ title: "Working directory for this tab", initial: tildify(ws.tab.cwd), onSubmit: v => { const dir = expand(v); if (!isDir(dir)) return `No such directory: ${v.trim()}`; ws.setTabCwd(ws.tab.id, dir) } }) },
    { id: "tab-close", group: "Tab", title: "Close tab", keys: `${L} t x`, detail: "Agents in it keep running; reopen with Reopen closed tab", run: () => { const many = ws.state.tabs.length > 1; ws.closeTab(ws.tab.id); if (many) app.toast(`Tab closed · ${L} t u reopens it`) } },
    { id: "tab-reopen", group: "Tab", title: "Reopen closed tab", keys: `${L} t u`, when: ws.state.closed.length > 0,
      // said, because the line that closing left ("Tab closed, ... reopens it") would otherwise still stand over a tab that is back
      run: () => { const name = ws.state.closed[0]?.name; if (ws.reopenTab()) app.toast(`Reopened tab ${name}`) } },
    { id: "tab-next", group: "Tab", title: "Next tab", keys: `${L} ]`, run: () => ws.cycleTab(1) },
    { id: "tab-prev", group: "Tab", title: "Previous tab", keys: `${L} [`, run: () => ws.cycleTab(-1) },
    { id: "tab-left", group: "Tab", title: "Move tab left", run: () => ws.moveTab(ws.tab.id, -1) },
    { id: "tab-right", group: "Tab", title: "Move tab right", run: () => ws.moveTab(ws.tab.id, 1) },

    { id: "split-right", group: "Pane", title: "Split pane right", keys: `${L} p r`, run: () => { app.did(ws.split("right")) } },
    { id: "split-down", group: "Pane", title: "Split pane down", keys: `${L} p d`, run: () => { app.did(ws.split("down")) } },
    { id: "stack", group: "Pane", title: "Stack a new pane here", keys: `${L} p s`, run: () => { app.did(ws.split("stack")) } },
    { id: "float", group: "Pane", title: "New floating pane", keys: `${L} p a`, run: () => { ws.float() } },
    { id: "float-toggle", group: "Pane", title: "Show or hide floating panes", keys: `${L} w`, run: () => { if (app.did(ws.toggleFloatingLayer()) && !ws.tab.floatingVisible && ws.tab.floating.length) app.toast(`Floating panes hidden · ${L} w shows them`) } },
    { id: "float-embed", group: "Pane", title: "Float or embed this pane", keys: `${L} p e`, run: () => { app.did(ws.toggleFloat()) } },
    { id: "zoom", group: "Pane", title: "Maximize or restore pane", keys: `${L} z`, run: () => ws.toggleZoom() },
    { id: "resize", group: "Pane", title: "Resize pane", keys: `${L} r`, detail: "Arrow keys resize; Esc when done", run: () => app.setMode("resize") },
    { id: "move", group: "Pane", title: "Move pane", keys: `${L} m`, detail: "Arrow keys swap with a neighbour", run: () => app.setMode("move") },
    { id: "equalize", group: "Pane", title: "Make panes equal size", run: () => ws.equalize() },
    { id: "break", group: "Pane", title: "Move pane to a new tab", keys: `${L} p b`, run: () => ws.breakToTab() },
    { id: "close-pane", group: "Pane", title: "Close pane", keys: `${L} x`, detail: "The conversation keeps running and stays in the list of conversations", run: () => closePane(app) },
    { id: "terminal", group: "Pane", title: "Open terminal pane", keys: `${L} p t`, run: () => { app.did(ws.split("down", { type: "terminal", termId: uid("term") })) } },
    { id: "diff", group: "Pane", title: "Open git diff pane", keys: `${L} p g`, run: () => { app.did(ws.split("right", { type: "diff", cwd: s?.record.cwd ?? ws.tab.cwd })) } },
    { id: "board", group: "Pane", title: "Open this conversation's board", when: !!board || !!s && lab.spaceOf(s) === "laboratory", detail: "Charts drawn from the files its agent named, drawn again as they grow", run: openBoard },
    { id: "logs", group: "Pane", title: "Open the activity log", keys: chordLabel(k.logs), detail: "What the focused conversation did, step by step", run: () => app.open("logs") },
    { id: "logs-all", group: "Pane", title: "Open the activity log for all conversations", run: () => { const open = ws.tab.floating.find(f => f.pane.content.type === "logs"); if (!open) { ws.float({ type: "logs" }); return } ws.setContent(open.pane.id, { type: "logs" }); if (!ws.tab.floatingVisible) ws.toggleFloatingLayer(); ws.focus(open.pane.id) } },
    { id: "file", group: "Pane", title: "Preview a file", run: () => app.prompt({ title: "File to preview", placeholder: "path relative to the tab directory", onSubmit: v => { const path = v.startsWith("/") || v.startsWith("~") ? expand(v) : join(ws.tab.cwd, v); if (!isFile(path)) return isDir(path) ? `That is a directory: ${v}` : `No such file: ${v}`; const opened = ws.split("right", { type: "file", path }); if ("refused" in opened) return opened.refused } }) },
    { id: "activity", group: "Pane", title: "Open collaboration activity pane", run: () => { app.did(ws.split("right", { type: "activity" })) } },
    { id: "agents", group: "Pane", title: "Open the Agents pane", keys: `${L} p o`, detail: "Every agent at work as one tree: conversations, their helpers, subagents and background jobs, for how long and at what cost", run: openAgents },
    { id: "colab-setup", group: "Setup", title: "Set up Google Colab", when: !!app.compute, run: () => openColabSetup(app) },
    // found by "submission", "request" and "send": a file an agent made ready to go out waits in the Inbox, under "Needs you"
    { id: "research-requests", group: "Laboratory", title: "Review submission and publication requests", when: !!app.compute && ws.spaceOf(ws.tab) === "laboratory", detail: "A file to send out waits in the Inbox, under Needs you", run: () => app.open("inbox") },
    { id: "analytics", group: "Laboratory", title: "Open the Analytics page", when: !!app.compute && !!leadHere(app), detail: "The map of what was tried, how the best was reached, and what each approach and model brought", run: () => openAnalytics(app) },
    { id: "prior-work", group: "Laboratory", title: "Open the Prior work page", when: !!app.compute && !!leadHere(app), detail: "What was searched, read and noted of published work, and how the survey before the first research paths stands", run: () => openPrior(app) },
    { id: "spent", group: "Laboratory", title: "Open the Spent pane", when: !!app.compute && !!leadHere(app), detail: "What this research has used so far: time, tokens, compute and money", run: () => openSpent(app) },
    { id: "ideas", group: "Laboratory", title: "Open the Ideas pane", when: !!app.compute && !!leadHere(app), detail: "What was thought of in this research and is neither tried nor set aside yet", run: () => openIdeas(app) },
    { id: "compute", group: "Pane", title: "Open the Compute pane", keys: `${L} p c`, when: !!app.compute && ws.spaceOf(ws.tab) === "laboratory", detail: "Discover resources, manage runtimes, and inspect experiment jobs", run: () => openCompute(app) },

    { id: "rescan", group: "Rogue Scientist", title: "Rescan agents and earlier conversations", run: () => { void lab.refreshProviders(); void app.discovery.refresh(); app.toast("Looking again for agents and earlier conversations") } },
    { id: "quit", group: "Rogue Scientist", title: "Quit Rogue Scientist", keys: chordLabel(k.quit), detail: "Stops agent processes started by Rogue Scientist", run: () => app.quit() },
  ]
  return list.filter(a => a.when !== false)
}

import { backToList, listBehind } from "./others-pane"
const expand = (v: string) => resolve(expandHome(v.trim()))
