import { useState } from "react"
import type { AgentRoleConfig, WorkflowConfig } from "../../config/schema"
import { patternWorkflow, providerForRuntime, type WorkflowDef } from "../../collab/runner"
import { plain, useActive, useApp, useKeys, useTheme, useTopic } from "../context"
import { homeWhere, tildify } from "../../store/paths"
import { join } from "node:path"
import { ago, BOLD, crop, cropStart, fitParts, pad } from "../primitives"
import { wrapLine } from "../request-text"
import { fit, Frame, Row, type OverlayProps } from "./frame"

const PATTERNS = [
  { id: "review", label: "Implement, then review", roles: ["implementer", "reviewer"], blurb: "One agent does the work. Another reviews it independently. Feedback goes back until the reviewer approves or the round limit is reached." },
  { id: "sequential", label: "Sequential handoff", roles: ["first", "second"], blurb: "The second agent continues from the first agent's result. Only that result is passed on." },
  { id: "parallel", label: "Parallel, then compare", roles: ["first", "second"], blurb: "Both agents answer the same request at once. The first then compares the answers and gives one result." },
  { id: "independent", label: "Independent", roles: ["first", "second"], blurb: "Both agents work on the same request separately. Nothing is shared between them." },
] as const

/** Set up a multi-agent run without writing YAML. Saved workflows from the config file appear in the same list. */
export function CollabOverlay({ W, H }: OverlayProps) {
  const app = useApp()
  const c = useTheme()
  const active = useActive()
  useTopic("collab"); useTopic("providers"); useTopic("config")
  const { lab, collab, workspace: ws } = app
  const usable = lab.usable()
  const natives = usable.filter(p => p.kind !== "simulated")
  const pool = natives.length ? [...natives, ...usable.filter(p => p.kind === "simulated")] : usable
  const saved = Object.keys(lab.config.workflows)
  const kinds = [...PATTERNS.map(p => p.id as string), ...saved.map(s => `saved:${s}`)]
  const [kind, setKind] = useState(kinds[0]!)
  const [picks, setPicks] = useState<string[]>(() => [pool[0]?.id ?? "", pool[1]?.id ?? pool[0]?.id ?? ""])
  const [isolation, setIsolation] = useState<"shared" | "worktree">("shared")
  const [peer, setPeer] = useState(false)
  const [task, setTask] = useState("")
  const [row, setRow] = useState(0)
  const [problems, setProblems] = useState<string[]>([])

  const pattern = PATTERNS.find(p => p.id === kind)
  const savedName = kind.startsWith("saved:") ? kind.slice(6) : undefined
  const savedWf: WorkflowConfig | undefined = savedName ? lab.config.workflows[savedName] : undefined
  const name = (id: string) => lab.providers.get(providerForRuntime(id))?.name ?? id
  const runs = collab.list().slice(0, 4)

  const build = (): WorkflowDef => {
    if (savedWf && savedName) return { name: savedName, workflow: savedWf, agents: lab.config.agents }
    const p = pattern!
    const agents: Record<string, AgentRoleConfig> = {}
    p.roles.forEach((r, i) => { agents[r] = { runtime: picks[i]! } })
    return { name: p.label, workflow: { ...patternWorkflow(p.id, [...p.roles]), isolation, peer_messages: peer }, agents }
  }
  const start = () => {
    if (!task.trim()) { app.toast("Describe the work first", "error"); setRow(rows.findIndex(r => r.id === "task")); return }
    const def = build()
    // with the directory it would start in: separate worktrees need a repository there, and that is said before anything starts
    const cwd = ws.tab.cwd
    const found = collab.validate(def, cwd)
    if (found.length) { setProblems(found); return }
    const run = collab.start(def, task.trim(), cwd)
    app.close()
    ws.newTab(cwd, `collab: ${def.name.toLowerCase().split(",")[0]!.slice(0, 16)}`, { type: "activity", runId: run.id })
  }

  type R = { id: string; label: string; value: string; cycle?: (d: number) => void; enter?: () => void; help: string }
  const cyc = <T,>(list: T[], cur: T, d: number) => list[(Math.max(0, list.indexOf(cur)) + d + list.length) % list.length]!
  const rows: R[] = [{ id: "kind", label: "Pattern", value: pattern ? pattern.label : `Saved: ${savedName}`, cycle: d => { setKind(cyc(kinds, kind, d)); setProblems([]) }, help: pattern ? pattern.blurb : savedWf?.description ?? "Workflow from your config file" }]
  if (pattern) {
    pattern.roles.forEach((r, i) => rows.push({ id: `role${i}`, label: r[0]!.toUpperCase() + r.slice(1), value: picks[i] ? name(picks[i]!) : "no agent available",
      cycle: d => { setPicks(prev => prev.map((p, k) => (k === i ? cyc(pool.map(x => x.id), p, d) : p))); setProblems([]) }, help: "← → to choose which agent takes this role. Each role gets its own conversation and pane." }))
    rows.push({ id: "iso", label: "Files", value: isolation === "shared" ? "shared directory" : "separate git worktree per agent", cycle: () => { setIsolation(isolation === "shared" ? "worktree" : "shared"); setProblems([]) },
      help: isolation === "shared" ? "All agents work in this tab's directory. Use this when only one of them writes."
        : `Each agent gets its own git worktree under ${tildify(join(homeWhere(), "worktrees"))}, on a new branch of this repository. Work left in one after the run is kept, and the run says where.` })
    rows.push({ id: "peer", label: "Peer messages", value: peer ? "allowed" : "off", cycle: () => setPeer(!peer), help: "Lets agents send each other short messages. Counted against the message limit in settings." })
  } else if (savedWf) {
    const used = [...new Set(savedWf.steps.map(s => s.agent))]
    rows.push({ id: "info", label: "Agents", value: used.map(a => `${a} (${lab.config.agents[a] ? name(lab.config.agents[a]!.runtime) : "undefined"})`).join(", "), help: `${savedWf.steps.length} steps · isolation ${savedWf.isolation ?? "shared"} · edit in the config file` })
  }
  rows.push({ id: "task", label: "Task", value: "", help: "What the agents should do. Enter starts the run." })
  rows.push({ id: "start", label: "Start", value: `in ${tildify(ws.tab.cwd)}`, enter: start, help: "Opens a new tab with one pane per agent and an activity view" })
  const at = Math.min(row, rows.length - 1)
  const sel = rows[at]!
  useKeys(e => {
    if (plain(e, "escape")) { e.preventDefault(); app.close() }
    else if (plain(e, "up") || (plain(e, "tab") && e.shift)) { e.preventDefault(); setRow(Math.max(0, at - 1)) }
    else if (plain(e, "down") || plain(e, "tab")) { e.preventDefault(); setRow(Math.min(rows.length - 1, at + 1)) }
    // Enter starts the run from whichever row the cursor is on, as the footer says; it never changes a choice
    else if (plain(e, "return")) { e.preventDefault(); start() }
    else if (sel.id === "task") return // every other key here is text
    else if (plain(e, "space")) { e.preventDefault(); sel.cycle?.(1) }
    else if (plain(e, "right")) { e.preventDefault(); sel.cycle?.(1) }
    else if (plain(e, "left")) { e.preventDefault(); sel.cycle?.(-1) }
  })
  // What stands in the way of starting is said whole: a sentence that ends in what to do about it is no use cut in half.
  const inner = fit(W, H, 92, 6).inner // the width does not depend on the height, which is worked out from what has to be said
  const said = problems.flatMap(p => wrapLine(`✗ ${p}`, inner - 4, inner - 6).map((text, i) => ({ text, cont: i > 0 }))).slice(0, 8)
  // the explanation under the rows gets the rows its longest text needs, so none is cut and the frame does not jump as the cursor moves
  const helpRows = Math.max(2, ...rows.map(r => wrapLine(r.help, inner - 3).length))
  const f = fit(W, H, 92, 8 + helpRows + rows.length + (runs.length ? runs.length + 2 : 0) + said.length)
  const labelW = 16
  const lim = lab.config.limits
  return <Frame W={W} H={H} width={92} height={f.h} title="Collaboration" right={`limits: ${lim.max_review_rounds} review rounds · ${lim.max_retries} retry · ${lim.max_run_minutes} min`} footer={fitParts(["⏎ start", "Esc close", "↑↓ move", sel.cycle ? "← → change" : ""].filter(Boolean), f.inner)}>
    <box height={1} flexShrink={0} />
    {rows.map((r, i) => {
      const on = i === at
      return <Row key={r.id} selected={on} onPress={() => { setRow(i); if (on && r.enter) r.enter(); else if (on) r.cycle?.(1) }}>
        <box flexDirection="row" height={1}>
          <text wrapMode="none" selectable={false} flexShrink={0}><span fg={on ? c.accent : c.faint}>{on ? " ▸ " : "   "}</span><span fg={r.id === "start" ? c.accent : c.text} attributes={r.id === "start" ? BOLD : 0}>{pad(r.label, labelW)}</span></text>
          {r.id === "task"
            ? <input focused={active && on} flexGrow={1} minWidth={1} value={task} onInput={setTask} placeholder="Describe the work" placeholderColor={c.faint} textColor={c.text} focusedTextColor={c.text} cursorColor={c.accent} backgroundColor="transparent" focusedBackgroundColor="transparent" />
            : <text wrapMode="none" selectable={false} fg={r.id.startsWith("role") ? c.agent : r.id === "start" ? c.muted : c.text}>{r.id === "start" ? cropStart(r.value, f.inner - 4 - labelW) // a path is told apart by its end
              : crop((r.cycle && on ? "‹ " : "") + r.value + (r.cycle && on ? " ›" : ""), f.inner - 4 - labelW)}</text>}
        </box>
      </Row>
    })}
    <box height={1 + helpRows} flexShrink={0} paddingLeft={3} paddingTop={1}>{wrapLine(sel.help, inner - 3).map((row, i) => <text key={i} fg={c.muted} wrapMode="none">{row}</text>)}</box>
    {said.map((row, i) => <box key={i} height={1} flexShrink={0} paddingLeft={row.cont ? 5 : 3}><text fg={c.error} wrapMode="none">{row.text}</text></box>)}
    <box flexGrow={1} />
    {runs.length ? <box flexShrink={0} border={["top"]} borderColor={c.border}>
      <text fg={c.faint} attributes={BOLD} selectable={false}>{" RECENT RUNS"}</text>
      {runs.map(r => <Row key={r.id} onPress={() => { if (app.did(ws.splitAuto({ type: "activity", runId: r.id }))) app.close() }}>
        <text wrapMode="none" selectable={false}>
          <span fg={r.status === "completed" ? c.good : r.status === "running" ? c.agent : r.status === "cancelled" || r.status === "interrupted" ? c.muted : c.error}>{`   ${pad(r.status, 12)}`}</span>
          <span fg={c.text}>{pad(r.name, 24)}</span><span fg={c.muted}>{crop(" " + r.input.replace(/\s+/g, " "), f.inner - 3 - 12 - 24 - 6)}</span><span fg={c.faint}>{" " + ago(r.startedAt).padStart(4)}</span>
        </text>
      </Row>)}
    </box> : null}
  </Frame>
}
