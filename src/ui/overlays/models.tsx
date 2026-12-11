import { useMemo, useState } from "react"
import type { Provider, Target } from "../../core/types"
import { chordLabel, plain, useApp, useKeys, useTheme, useTopic } from "../context"
import { BOLD, clamp, crop, fitParts, fuzzy, listKeys, pad, SearchField, windowStart } from "../primitives"
import { fit, Frame, Row, type OverlayProps } from "./frame"

const GROUPS: Array<{ label: string; match: (p: Provider) => boolean }> = [
  { label: "Native agents", match: p => p.kind === "native" },
  { label: "ACP agents", match: p => p.kind === "acp" },
  { label: "Hosted models", match: p => p.kind === "model" && p.category === "hosted" },
  { label: "Open-weight models", match: p => p.kind === "model" && p.category === "open-weight" },
  { label: "Local models", match: p => p.kind === "model" && p.category === "local" },
  { label: "Custom endpoints", match: p => p.kind === "model" && !["hosted", "open-weight", "local"].includes(p.category) },
  { label: "Simulated (for testing, no model behind it)", match: p => p.kind === "simulated" },
]
type Choice = { provider: Provider; model?: string; label: string; note: string; group: string; usable: boolean; /** The model the agent itself starts with when none is named. */ agentDefault?: boolean }
/** The one row that is not an agent: several of them on one task. It leads to the form where that is set up. */
type Together = { together: true; label: string; note: string; group: string }
type Entry = Choice | Together
const isAgent = (e: Entry | undefined): e is Choice => !!e && !("together" in e)
const TOGETHER: Together = { together: true, label: "Several agents on one task…", note: "implement and review, take turns, or side by side", group: "Collaboration" }
/** Is this row the one a target points at? A target with no model named means the agent's own default. */
const isTarget = (ch: Entry, t: Target | undefined) => isAgent(ch) && !!t && ch.usable && ch.provider.id === t.provider && (t.model ? ch.model === t.model : ch.model === undefined || !!ch.agentDefault)
/** What an agent can do, in the words of someone choosing one. */
const ABILITIES: Array<[keyof Provider["capabilities"], string, string]> = [
  ["resume", "can be continued later", "cannot be continued after it is closed"], ["cancel", "can be stopped", "cannot be stopped mid-turn"],
  ["permissions", "asks before edits", "does not ask before edits"], ["usage", "reports tokens", "does not report tokens"],
  ["switchModel", "can change model mid-conversation", "model is fixed for a conversation"],
]

/** Choose the agent and model for the focused pane. One list, grouped by how the model is reached. */
/** Said when a conversation with nothing in it is handed off: the new one opens, and there is no summary to review. */
export const NOTHING_TO_HAND_OVER = "Nothing has been said in this conversation yet, so there is no summary. The new conversation starts empty."

export function Models({ W, H, props }: OverlayProps) {
  const app = useApp()
  const c = useTheme()
  useTopic("providers"); useTopic("config")
  const { lab, workspace: ws } = app
  const handoff = !!props?.handoff
  const pane = ws.focused
  const session = pane?.content.type === "session" ? lab.session(pane.content.sessionId) : undefined
  const current: Target | undefined = session ? { provider: session.record.provider, model: session.record.model } : lab.defaultTarget(pane?.content.type === "new" ? pane.content.target : undefined)
  const [query, setQuery] = useState("")
  const [index, setIndex] = useState(-1)

  const [helper, setHelper] = useState<Choice>()
  const [task, setTask] = useState("")
  const canAsk = !!session && !handoff && !session.record.parentId && !session.record.runId && app.helpers.enabled
  const pickHelper = () => {
    const choice = shown[at]
    if (canAsk && isAgent(choice) && choice.usable) { setTask(""); setHelper(choice) }
  }
  const submitHelper = () => {
    if (!helper || !session || !task.trim()) return
    void app.helpers.askSelected(session.record.id, { agent: helper.provider.id, model: helper.model, task: task.trim() })
      .catch(err => app.toast((err as Error).message, "error"))
    app.close()
  }

  const choices = useMemo(() => {
    const out: Choice[] = []
    const missing: Choice[] = []
    for (const g of GROUPS) for (const p of lab.providers.values()) {
      if (!g.match(p)) continue
      const a = lab.availability.get(p.id)
      if (!a || !a.installed || a.blocked) { missing.push({ provider: p, label: p.name, note: a ? a.blocked ?? a.detail : "checking…", group: "Not available", usable: false }); continue }
      const models = lab.models.get(p.id) ?? []
      if (!models.length) out.push({ provider: p, label: p.name, note: p.kind === "model" ? "no models reported" : "provider default model", group: g.label, usable: p.kind !== "model" })
      for (const m of models) out.push({ provider: p, model: m.id, label: `${p.name} · ${m.label}`, note: [m.default ? "agent's default" : "", m.effort ? `${m.effort} reasoning` : "", m.description ?? ""].filter(Boolean).join(" · "), group: g.label, usable: true, agentDefault: !!m.default })
    }
    // Choosing who works includes choosing that several do. Not while handing one conversation over, and not with nobody to do it.
    const together: Entry[] = !handoff && out.some(ch => ch.usable) ? [TOGETHER] : []
    return [...out, ...together, ...missing] as Entry[]
  }, [lab.bus.version("providers"), handoff])
  const shown = choices.filter(ch => fuzzy(query, isAgent(ch) ? `${ch.label} ${ch.group} ${ch.provider.id} ${ch.model ?? ""}` : `${ch.label} ${ch.group} ${ch.note} collaborate review workflow`))
  const currentAt = shown.findIndex(ch => isTarget(ch, current))
  const startsWith = lab.defaultTarget() // what a new conversation begins with
  /** What a row says after its name: what it is in use for, then what it is. */
  const noteOf = (ch: Entry) => [isTarget(ch, current) ? (session ? "● this conversation" : "● this pane") : "", isTarget(ch, startsWith) ? "★ new conversations" : "", ch.note].filter(Boolean).join(" · ")
  const at = index < 0 ? Math.max(0, currentAt) : Math.min(index, Math.max(0, shown.length - 1))
  const f = fit(W, H, 92, 30)
  const listH = f.h - (canAsk ? 9 : 8)
  const rows: Array<{ head: string } | { ch: Entry; i: number }> = []
  shown.forEach((ch, i) => { if (ch.group !== shown[i - 1]?.group) rows.push({ head: ch.group }); rows.push({ ch, i }) })
  const start = windowStart(rows.findIndex(r => "ch" in r && r.i === at), listH, rows.length)

  const choose = async (ch: Entry | undefined) => {
    if (!ch) return
    if (!isAgent(ch)) { app.open("collab"); return }
    if (!ch.usable && ch.provider.login && lab.availability.get(ch.provider.id)?.auth === "missing") {
      app.toast(`Finish ${ch.provider.name} sign-in in your browser`, "info")
      try {
        await ch.provider.login()
        await lab.refreshProviders()
        app.toast(`${ch.provider.name} connected. Select a model.`, "good")
      } catch (error) { app.toast((error as Error).message, "error") }
      return
    }
    if (!ch.usable) { app.toast(`${ch.provider.name}: ${ch.note}`, "error"); return }
    const target: Target = { provider: ch.provider.id, model: ch.model }
    // True when the pane for the new conversation was opened. Refused (no room for it): the reason is shown, and the picker stays.
    const openHandoff = (id: string) => {
      const draft = lab.handoffDraft(id)
      const opened = app.did(ws.splitAuto({ type: "new", target, ...(draft ? { draft } : {}) }))
      if (opened) app.toast(draft ? "Review the summary, then press Enter to send it" : NOTHING_TO_HAND_OVER, "info")
      return opened
    }
    if (session && handoff) { if (openHandoff(session.record.id)) app.close(); return }
    if (pane?.content.type === "new") { ws.setTarget(pane.id, target); app.close(); return }
    if (!session) { if (app.did(ws.splitAuto({ type: "new", target }))) app.close(); return }
    const r = await lab.retarget(session.record.id, target)
    if (r.ok) { app.close(); return }
    if (r.needsHandoff) {
      app.close()
      app.confirm({
        title: `Continue with ${ch.provider.name}?`,
        body: `A conversation cannot move from one agent to another: ${ch.provider.name} cannot load what ${lab.providers.get(session.record.provider)?.name ?? session.record.provider} stored. Rogue Scientist can open a new conversation with a summary of this one in the message box. You can edit it, and nothing is sent until you press Enter.`,
        confirm: "Prepare handoff", onConfirm: () => { openHandoff(session.record.id) },
      })
    } else app.toast(r.message ?? "Could not switch model", "error")
  }
  useKeys(e => {
    if (helper) {
      if (plain(e, "escape")) { e.preventDefault(); setHelper(undefined) }
      else if (plain(e, "return")) { e.preventDefault(); submitHelper() }
      return
    }
    if (canAsk && e.ctrl && e.name === "y") { e.preventDefault(); pickHelper(); return }
    if (listKeys(e, at, shown.length, setIndex, listH - 2)) return
    if (plain(e, "return")) { e.preventDefault(); void choose(shown[at]) }
    else if (plain(e, "escape")) { e.preventDefault(); app.close() }
    else if (e.ctrl && e.name === "d") {
      e.preventDefault()
      const ch = shown[at]
      if (!isAgent(ch)) return
      if (ch.usable) { if (app.configure(raw => { raw.default_agent = ch.provider.id; if (ch.model) raw.default_model = ch.model; else delete raw.default_model })) app.toast(`New conversations now start with ${ch.label}`, "good") }
      else app.toast(`${ch.provider.name}: ${ch.note}`, "error")
    }
  })
  const sel = shown[at]
  const agent = isAgent(sel) ? sel : undefined
  // What this conversation runs on, in the agent's own words. An agent reports the model it resolved a choice such as
  // "Default" to, and no row may carry that name, so it is said here whether or not a row is marked.
  const inUse = session && !handoff ? `this conversation: ${lab.providers.get(session.record.provider)?.name ?? session.record.provider}${session.record.model && session.record.model !== "default" ? ` · ${session.record.model}` : ""}` : ""
  const cap = agent?.provider.capabilities
  // names take the room they need, so what is said after them (in use here, where new conversations start) is not cut
  const labelW = clamp(Math.max(0, ...shown.map(ch => Bun.stringWidth(ch.label))) + 2, 20, Math.min(40, Math.floor(f.inner * 0.5)))
  const noteW = f.inner - 5 - labelW
  // what the agent under the cursor can do, on two rows that break between abilities and never inside one
  const abilities: Array<Array<{ on: boolean; text: string }>> = [[]]
  if (cap && agent?.usable) for (const [key, can, cannot] of ABILITIES) {
    const supported = cap[key] || (key === "resume" && agent.provider.kind === "model")
    const item = { on: supported, text: supported ? can : cannot }
    const row = abilities[abilities.length - 1]!
    if (row.length && row.reduce((n, x) => n + x.text.length + 7, 0) + item.text.length + 2 > f.inner - 5) abilities.push([item]); else row.push(item)
  }
  if (helper) return <Frame W={W} H={H} width={84} height={9} title={`Ask ${helper.label} as helper`} footer="Enter send task · Esc back">
    <text fg={c.muted}>The helper works in this project and returns its answer to your lead.</text>
    <SearchField key="helper-task" value={task} onChange={setTask} placeholder="What should the helper do?" />
    <Row onPress={submitHelper}><text fg={c.accent}>Send task</text></Row>
  </Frame>
  return <Frame W={W} H={H} width={92} height={30} title={handoff ? "Hand off this conversation to…" : "Agent and model"} right={lab.discovering ? "checking…" : inUse ? crop(inUse, Math.max(0, f.inner - 18)) : undefined}
    footer={fitParts(agent || !sel ? ["⏎ select", "Esc close", "↑↓ choose", "Ctrl+D use for new conversations"] : ["⏎ set it up", "Esc close", "↑↓ choose"], f.inner)}
    scroll={{ start, shown: listH, total: rows.length }} onWheel={d => setIndex(clamp(at + d * 3, 0, Math.max(0, shown.length - 1)))}>
    <SearchField value={query} onChange={v => { setQuery(v); setIndex(0) }} placeholder="Search agents and models" />
    <box height={1} flexShrink={0} />
    {rows.slice(start, start + listH).map(r => "head" in r
      ? <box key={"h" + r.head} height={1} flexShrink={0} paddingLeft={1}><text fg={c.faint} attributes={BOLD} selectable={false} wrapMode="none">{crop(r.head.toUpperCase(), f.inner - 2)}</text></box>
      : <Row key={isAgent(r.ch) ? r.ch.provider.id + ":" + (r.ch.model ?? "") : "together"} selected={r.i === at} onPress={() => void choose(r.ch)}>
          <text wrapMode="none" selectable={false}>
            <span fg={r.i === at ? c.accent : r.i === currentAt ? c.agent : c.faint}>{r.i === at ? " ▸ " : r.i === currentAt ? " ● " : "   "}</span>
            <span fg={!isAgent(r.ch) || r.ch.usable ? c.text : c.faint}>{pad(r.ch.label, labelW)}</span>
            <span fg={!isAgent(r.ch) || r.ch.usable ? c.muted : c.faint}>{" " + crop(noteOf(r.ch), noteW)}</span>
          </text>
        </Row>)}
    {!shown.length ? <box paddingLeft={3} paddingRight={2}><text fg={c.muted} wrapMode="word">{query.trim() ? `Nothing matches "${query.trim()}".`
      : lab.discovering ? "Checking model providers…"
      : `No model providers available. Press ${chordLabel(app.keys.leader)} then e and choose "Add a model endpoint…".`}</text></box> : null}
    <box flexGrow={1} />
    {canAsk && agent?.usable ? <Row onPress={pickHelper}><text fg={c.accent}>Ctrl+Y  Ask selected model as helper</text></Row> : null}
    <box height={2} flexShrink={0} paddingLeft={3} paddingRight={1}>
      {cap && agent?.usable ? abilities.slice(0, 2).map((row, n) => <text key={n} wrapMode="none" selectable={false}>{row.map((a, i) => <span key={i}><span fg={c.faint}>{i ? "  ·  " : ""}</span><span fg={a.on ? c.good : c.warn}>{a.on ? "✓ " : "– "}</span><span fg={a.on ? c.muted : c.text}>{a.text}</span></span>)}</text>)
        : <text fg={c.muted} wrapMode="word" selectable={false}>{!sel ? "" : isAgent(sel) ? sel.note : `Each agent gets its own conversation and pane, and you see what passes between them. Also on ${chordLabel(app.keys.leader)} then c.`}</text>}
    </box>
  </Frame>
}
