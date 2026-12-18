/**
 * The middle column of a Laboratory conversation: the sub agents, which are the other models brought in. It is there from the start, before any model is
 * brought in, so that the screen does not rearrange itself the moment Rogue Scientist brings one in: the conversation stays
 * where it is read, the Board stays where it is, and what another model says and does appears in the place that
 * was kept for it. Until then it names the model Rogue Scientist can ask and lists what it was asked before.
 * When Rogue Scientist brings a model in, this pane becomes that model's conversation (src/boot.ts).
 *
 * When the agent leads research as an orchestrator, it gives each approach to a sub agent as a research path, all at
 * the same time (src/collab/helpers.ts). Then this pane stays the list, and shows the paths at work as a tree under
 * the one that leads: what each is doing now, and, opened by a click, the ideas it ran and each experiment of them
 * (src/ui/kit/paths-tree.ts).
 */
import { useEffect, useMemo, useState } from "react"
import { readScoreFile } from "../board/judge"
import { MANAGER_TITLE, pathOf } from "../core/name"
import { ideasOf as ideasSaid } from "../collab/ideas"
import { lastLocalScore } from "../compute/metrics"
import { ComputeService } from "../compute/service"
import { machineOf, sharesOf, shareWritten } from "../compute/share"
import { AgentIcon } from "./agent-icon"
import { chordLabel, useActive, useApp, useTheme, useTopic } from "./context"
import { Section } from "./section"
import { BOLD, clock } from "./primitives"
import { precise } from "../core/format"
import { fit } from "./kit/layout"
import { pathsTree, type Tone, type TreeJob, type TreePath } from "./kit/paths-tree"
import { agentMark } from "../core/marks"
import { BETWEEN, LOGO, providerGrid } from "./kit/providers"
import { lastRound, skeleton, skeletonLine } from "./kit/others"
import { effortOf } from "../core/types"
import { agoWords, stillReached } from "../core/limits"

/**
 * The part a model was brought in to play, from how its task begins. A person reads the list by these: a sub
 * researcher takes a turn at the work itself, an adviser gives ideas, a checker checks a claim, and a sub agent is
 * one the agent asked by itself.
 */
const roleOf = (title: string) => {
  const task = title.replace(/^↳\s*/, "")
  return /^A check is wanted/.test(task) ? "checker" : /^It is your turn/.test(task) ? "sub researcher" : /^A second opinion is wanted/.test(task) ? "adviser" : "sub agent"
}
/**
 * An answer as one line, enough to tell the asks apart; the rest is a click away. A model that was asked for ideas
 * numbers them, and what a person wants is the ideas and not the sentence it opens with ("I have not opened any
 * files, so..."): how many there are and what the first one is. Otherwise the first sentence.
 */
const gist = (text: string) => {
  const clean = (value: string) => value.replace(/[*_`#>]/g, "").replace(/\s+/g, " ").trim()
  const ideas = [...text.matchAll(/^\s*(?:\d+[.)]|Idea \d+[^:\n]*:)\s*(.+)$/gm)].map(m => clean(m[1]!).replace(/[.:]$/, ""))
  if (ideas.length >= 2) return `${ideas.length} ideas, first: ${ideas[0]}`
  const flat = clean(text)
  return /^(.+?[.!?])(?:\s|$)/.exec(flat)?.[1] ?? flat
}
const ROLE = 18
/** The rows the shape of the tree takes where nothing is at work: its five rows, the line under them and the row before. */
const SKELETON_ROWS = 7
/** What each ended conversation gave back, by the state it was read in. */
const came = new Map<string, { key: string; says: string }>()
/**
 * What each ended job reported, read once, as its files do not change after it has ended: its score, or where it
 * reported none, the last line it wrote. That line is what roguescientist compute batch gives in its table too, so a path's
 * experiments read the same here as they did to the path (haiku's six "done, no score given", a live run, 2026-12-08).
 */
const scored = new Map<string, { score?: number; last?: string }>()

/**
 * For a pane that shows a sub agent's conversation: the conversation whose list of sub agents it can go back to.
 * None when that list is on the screen already, or the pane shows no sub agent. A row of the list opens that sub
 * agent in the list's place, and without a way back the list was gone: the person did not know how to get back.
 */
export function listBehind(app: ReturnType<typeof useApp>, paneId: string): string | undefined {
  const ws = app.workspace, tab = ws.state.tabs.find(t => ws.allPanes(t).some(p => p.id === paneId))
  const pane = tab && ws.allPanes(tab).find(p => p.id === paneId)
  if (!tab || pane?.content.type !== "session") return undefined
  const lead = app.lab.session(pane.content.sessionId)?.record.parentId
  if (!lead || ws.allPanes(tab).some(p => p.content.type === "others" && p.content.sessionId === lead)) return undefined
  return lead
}
/** Puts the list of sub agents back where one of their conversations is shown. */
export function backToList(app: ReturnType<typeof useApp>, paneId: string) {
  const lead = listBehind(app, paneId)
  if (lead) app.workspace.setContent(paneId, { type: "others", sessionId: lead })
}

/**
 * The services side by side, each with its company's icon, its name and how often it was brought in (kit/providers.ts),
 * then the tree of the research paths at work. Where none is at work the shape of that tree stands there, faint.
 * Of the sub agents that ended, the last round only, with what came back: a click on a row opens that conversation
 * here. The earlier ones are a count, and are in the list of conversations (kit/others.ts).
 */
export function OthersPane({ paneId, sessionId, width, height, boxed }: {
  paneId: string; sessionId: string; width: number; height: number
  /** Each function in a frame of its own, the title of the pane in the edge of the first: where the pane has the room (kit/section.ts). */
  boxed?: boolean
}) {
  const app = useApp()
  const c = useTheme()
  const active = useActive()
  const at = useTopic("sessions")
  const inner = Math.max(20, width - 4)
  const nameOf = (provider: string) => app.lab.providers.get(provider)?.name ?? provider
  // the compute manager is no sub agent: it gives the paths their machines, and its conversation has its own pane under Compute
  const asks = useMemo(() => app.lab.recentSessions(400).filter(r => r.parentId === sessionId && r.title !== MANAGER_TITLE).sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id)).map(r => {
    // failed: the turn broke, or it stopped at a limit (the conversation is idle then, with the reason kept)
    const working = r.status === "working" || r.status === "waiting", failed = r.status === "error" || (!working && !!r.error)
    // What came back is read from the conversation once it has ended and kept: this list is made again whenever any
    // conversation changes, and a conversation that is over is read from disk.
    const key = `${r.status}:${r.updatedAt}`, kept = working ? undefined : came.get(r.id)
    let says = kept?.key === key ? kept.says : undefined
    if (says === undefined) {
      let items = app.lab.session(r.id)?.items
      if (!items) { try { items = app.lab.store.items(r.id) } catch { items = [] } }
      const answer = items.findLast(item => item.kind === "assistant" && item.text.trim())
      const why = failed ? items.findLast(item => item.kind === "notice" && item.level === "error") : undefined
      says = failed ? "failed: " + (r.status !== "error" && r.error ? r.error : why && "text" in why ? why.text : "no reason was given") : working ? "at work now" : answer && "text" in answer ? gist(answer.text) : "ended without an answer"
      if (!working) came.set(r.id, { key, says })
    }
    // a research path is known by the name the orchestrator gave it; anything else by the part it plays
    const path = pathOf(r.title)
    return { id: r.id, at: r.createdAt, end: working ? Date.now() : r.updatedAt, provider: r.provider, name: nameOf(r.provider), model: r.model, effort: app.lab.session(r.id)?.effort ?? effortOf(app.lab.models.get(r.provider), r.model), role: path ?? roleOf(r.title), path, failed, working, says }
  }), [sessionId, at])
  const atWork = asks.filter(ask => ask.working)
  // while something is at work the time it has taken moves, and so does what it has reached
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!atWork.length) return
    const timer = setInterval(() => setTick(n => n + 1), 2000)
    return () => clearInterval(timer)
  }, [atWork.length > 0])
  // what each path has reached: the rows of the score file that carry its name
  const scores = useMemo(() => {
    const by = new Map<string, { best: number; tried: number }>()
    const cwd = app.lab.session(sessionId)?.record.cwd
    let goal: "min" | "max" | undefined
    if (!cwd || !asks.some(ask => ask.path)) return { by, goal }
    try {
      const read = readScoreFile(cwd), lower = read?.goal === "min"
      goal = read?.goal
      for (const row of read?.rows ?? []) {
        const path = typeof row.row.path === "string" ? row.row.path : undefined
        if (!path) continue
        const had = by.get(path) ?? { best: NaN, tried: 0 }
        had.tried++
        if (!row.out && !row.outside && Number.isFinite(row.score) && (!Number.isFinite(had.best) || (lower ? row.score < had.best : row.score > had.best))) had.best = row.score
        by.set(path, had)
      }
    } catch { /* said as no attempt yet */ }
    return { by, goal }
  }, [sessionId, at, tick])
  const reached = scores.by
  // The paths at work as a tree: which path or idea is opened is this pane's own, a click opens and closes it.
  const [opened, setOpened] = useState<string | undefined>()
  const [openedIdea, setOpenedIdea] = useState<string | undefined>()
  const tree = useMemo(() => {
    if (!atWork.length) return undefined
    const store = app.lab.store, lead = app.lab.session(sessionId), t = Date.now()
    try {
      // a job carries the conversation that started it: it belongs to the path that conversation works under
      const kin = new Map(store.sessions(1000).map(r => [r.id, r.parentId]))
      const owner = (id: string | undefined) => { for (let x = id, n = 0; x && n < 8; x = kin.get(x) ?? undefined, n++) { if (x === sessionId || kin.get(x) === sessionId) return x } return undefined }
      const jobs: TreeJob[] = []
      const service = new ComputeService()
      for (const j of service.listJobs()) {
        const whose = owner(j.sessionId)
        if (!whose) continue
        const over = j.status !== "running" && j.status !== "queued"
        let said = over ? scored.get(j.id) : undefined
        if (!said && j.status === "completed") {
          said = {}
          try { said.score = lastLocalScore(j.metricsPath, true) } catch { /* shown without it */ }
          if (said.score === undefined) { try { said.last = service.logs(j.id).trim().split("\n").at(-1)?.trim() || undefined } catch { /* shown without it */ } }
          scored.set(j.id, said)
        }
        jobs.push({ id: j.id, sessionId: whose, name: j.name, status: j.status, machine: machineOf(j.runtimeId ?? j.provider), createdAt: j.createdAt, startedAt: j.startedAt, endedAt: j.endedAt, error: j.error, batch: j.batch, ...said })
      }
      const shares = new Map(sharesOf(store, sessionId).map(x => [x.sessionId, x.share]))
      const said = ideasSaid(store, sessionId), items = lead?.items ?? []
      const paths: TreePath[] = atWork.slice().reverse().map(ask => {
        const share = shares.get(ask.id), idea = said.findLast(i => owner(i.from) === ask.id)?.text
        // its service made a call of it wait, and that wait is not over
        const wait = (store.get<Array<{ at: number; seconds?: number; from: string }> | null>(`waits:${ask.provider}`, null) ?? []).findLast(w => w.from === ask.id && !!w.seconds && w.at + w.seconds * 1000 > t)
        const told = ask.path ? items.findLast(i => i.kind === "user" && i.source === "collab" && i.text.startsWith(`Path "${ask.path}" (`) && /^[^\n]*\breported\b/.test(i.text)) : undefined
        const report = told && "text" in told ? told.text.slice(told.text.indexOf("\n\n") + 2).trim() : ""
        return {
          id: ask.id, name: ask.role, agent: ask.name, model: [ask.model, ask.effort ? `${ask.effort} reasoning` : ""].filter(Boolean).join(", ") || undefined, startedAt: ask.at, under: [ask.id],
          ...(ask.path && Number.isFinite(reached.get(ask.path)?.best) ? { best: reached.get(ask.path)!.best } : {}),
          ...(idea ? { idea } : {}), ...(share ? { share: { written: shareWritten(share.machines), machines: share.machines } } : {}),
          ...(wait ? { waiting: { since: wait.at } } : {}), ...(told && report ? { report: { at: told.ts, text: report } } : {}),
        }
      })
      const working = lead?.record.status === "working" || lead?.record.status === "waiting"
      const since = (working ? items.findLast(i => i.kind === "user")?.ts : items.at(-1)?.ts) ?? lead?.record.updatedAt ?? t
      return pathsTree({ now: t, lead: { id: sessionId, working, since }, paths, jobs, goal: scores.goal, open: opened, openIdea: openedIdea }, inner)
    } catch { return undefined }
  }, [sessionId, at, tick, opened, openedIdea, inner])
  const reachedWords = (path: string | undefined) => {
    const r = path ? reached.get(path) : undefined
    // nothing is said of a path that has no row of its own: its sub agent may hand what it found to the agent that
    // leads, which logs it, and "no attempt yet" beside a path with a job running read as idle (a live run, 2026-12-07)
    if (!r) return ""
    return Number.isFinite(r.best) ? `best ${precise(r.best)} in ${precise(r.tried)} ${r.tried === 1 ? "attempt" : "attempts"}` : `${precise(r.tried)} ${r.tried === 1 ? "attempt" : "attempts"}, none counted yet`
  }
  // Every agent that can be brought in is listed from the start, not only the one Rogue Scientist would ask next: with
  // Gemini and the free OpenRouter models signed in and offered to the agent, the pane named Claude alone, and the
  // person took the others for missing, and asked why it had only Claude and Codex and not Gemini and the free
  // OpenRouter models (2026-12-07). Which of them is brought in stays the choice of the agent that leads.
  const choices = useMemo(() => { try { return app.lab.modelChoices().map(p => ({ id: p.id, name: p.name })) } catch { return [] } }, [sessionId, at, tick])
  const available = choices.map(p => p.name)
  // An agent whose usage limit is reached is not "ready": with Gemini's quota gone for days and the router's free
  // requests used up, both stood here as ready, and paths on them failed in their first seconds (2026-12-07).
  const limitOf = (name: string): string | undefined => {
    const id = choices.find(p => p.name === name)?.id, l = id ? app.lab.limits.get(id) : undefined, t = Date.now()
    if (!l || !stillReached(l, t)) return undefined
    const back = l.windows.filter(w => w.usedPercent >= 100 && w.resetsAt !== undefined && w.resetsAt > t).map(w => w.resetsAt!).sort((a, b) => a - b)[0]
    // no time named: what was said, and how long ago, and not that it holds now
    if (back === undefined) return `said a limit ${agoWords(t - l.at)} ago`
    const d = new Date(back), today = new Date(t).toDateString() === d.toDateString()
    const clock = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
    return `usage limit reached · back ${today ? clock : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}, ${clock}`}`
  }
  const names = [...new Set([...asks.map(ask => ask.name), ...available])]
  const open = (id: string) => app.workspace.setContent(paneId, { type: "session", sessionId: id })
  const press = (click: { kind: "path" | "idea" | "conversation"; id: string }) => {
    if (click.kind === "conversation") return open(click.id)
    if (click.kind === "path") { setOpened(was => (was === click.id ? undefined : click.id)); setOpenedIdea(undefined); return }
    // a second click on the idea that is opened closes it: no idea of that path is opened then
    const isOpen = tree?.lines.find(l => l.click?.kind === "idea" && l.click.id === click.id)?.open
    setOpenedIdea(isOpen ? click.id.slice(0, click.id.indexOf(":") + 1) : click.id)
  }
  const tone: Record<Tone, string> = { text: c.text, bold: c.text, faint: c.faint, muted: c.muted, run: c.agent, warn: c.warn, error: c.error, star: c.accent }
  const ended = asks.filter(ask => !ask.working)
  // the tree and the list under it scroll together, so the list is not cut to what the pane has left
  // in a frame the pane has an edge above and below and no row kept clear at its top
  const grid = providerGrid(names.map(name => { const mine = asks.filter(ask => ask.name === name); return { name, short: agentMark(name).short, brought: mine.length, failed: mine.filter(ask => ask.failed).length, limit: limitOf(name) } }), inner)
  const serviceRows = grid.rows.length + (grid.rows.length && grid.legend.own ? 1 : 0) + grid.limited.length
  // Of those that ended, the last round is listed, and the rest is a count (kit/others.ts): the list of all of them
  // filled the pane, and said little that is not on the Board.
  const round = lastRound(asks), shown = round.filter(ask => !ask.working), earlier = ended.length - shown.length
  const roundEnd = shown.length ? Math.max(...shown.map(ask => ask.end)) : 0
  // where nothing is at work the tree's place holds its shape, where the pane has the rows for it
  const bare = !tree && names.length > 0 && height >= serviceRows + SKELETON_ROWS + (boxed ? 4 : 3)
  return <box width={width} height={height} paddingLeft={boxed ? 0 : 2} paddingRight={boxed ? 0 : 2} paddingTop={boxed ? 0 : 1} overflow="hidden">
    {boxed
      // The frame and nothing else: what is inside is what the pane showed under its bar. The person, 2026-12-09, of a
      // version that also made the agents a table, wanted nothing changed except the frame.
      ? <Section title="Sub agents" glyph="◌" tone="good" right={atWork.length ? `${atWork.length} at work side by side` : "none at work"} width={width} grow active={active}>{inside()}</Section>
      : inside()}
  </box>

  // rows, as plain functions and not components: a component made anew at every drawing would lose where its list is scrolled to
  function inside() { return <>
    {othersAgents()}
    {othersList()}
    {tree || shown.length ? <text wrapMode="none" selectable={false} fg={c.faint}>{fit(tree ? "A click on a path opens what it ran · on a row of the list, what it said" : "A click on a row opens what it said and did", inner)}</text> : null}
  </> }
  // The services side by side, each with its logo, how many times it was brought in and how many of those failed
  // (kit/providers.ts). One at a usage limit has a row of its own in words, as every service had before.
  function othersAgents() {
    if (!names.length) return <text wrapMode="none" selectable={false} fg={c.faint}>{fit("No other model is signed in, so Rogue Scientist has no sub researcher to bring in.", inner)}</text>
    return <>
      {grid.rows.map((row, r) => <box key={r} height={1} flexShrink={0} flexDirection="row">
        {row.map((cell, k) => { const col = grid.cols[k]!; return <box key={cell.name} flexDirection="row" flexShrink={0} marginRight={k < row.length - 1 ? BETWEEN : 0}>
          <box width={2} height={1} flexShrink={0}><AgentIcon name={cell.name} /></box>
          <text wrapMode="none" selectable={false} flexShrink={0}>
            <span fg={c.text} attributes={BOLD}>{" " + cell.short.padEnd(col.name)}</span>
            <span fg={c.muted}>{" " + cell.count.padStart(col.count)}</span>
            {col.failed ? <span fg={c.error}>{" " + cell.failed.padEnd(col.failed)}</span> : null}
          </text>
        </box> })}
        {r === grid.rows.length - 1 && !grid.legend.own ? <><box flexGrow={1} /><text wrapMode="none" selectable={false} flexShrink={0} fg={c.faint}>{grid.legend.text}</text></> : null}
      </box>)}
      {grid.rows.length && grid.legend.own ? <text wrapMode="none" selectable={false} fg={c.faint}>{fit(grid.legend.text, inner)}</text> : null}
      {grid.limited.map(p => {
        const brought = p.brought ? ` · brought in ${p.brought} ${p.brought === 1 ? "time" : "times"}` : ""
        return <box key={p.name} height={1} flexShrink={0} flexDirection="row">
          <box width={2} height={1} flexShrink={0}><AgentIcon name={p.name} /></box>
          <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}>
            <span fg={c.text} attributes={BOLD}>{" " + p.short}</span>
            <span fg={c.warn}>{fit("  " + p.limit + brought, Math.max(8, inner - LOGO - Bun.stringWidth(p.short) - (p.failed ? 11 : 0))).trimEnd()}</span>
            {p.failed ? <span fg={c.error}>{` · ${p.failed} failed`}</span> : null}
          </text>
        </box>
      })}
    </>
  }

  function othersList() { return <scrollbox focusable={false} flexGrow={1} minHeight={0} verticalScrollbarOptions={{ visible: false }}>
    {tree ? <box flexShrink={0} marginTop={1}>
      {/* who ran them stands beside the count where both fit, and under it where they do not: "29 by the le…" (a live run, 2026-12-08) */}
      <text wrapMode="none" selectable={false}><span fg={c.muted} attributes={BOLD}>{tree.head}</span>{tree.who && tree.head.length + 3 + tree.who.length <= inner ? <span fg={c.faint}>{`   ${tree.who}`}</span> : null}</text>
      {tree.who && tree.head.length + 3 + tree.who.length > inner ? <text wrapMode="none" selectable={false} fg={c.faint}>{fit(tree.who, inner)}</text> : null}
      {tree.lines.map(line => <box key={line.key} height={1} flexShrink={0} flexDirection="row" onMouseDown={line.click ? e => { if (e.button === 0) { e.stopPropagation(); press(line.click!) } } : undefined}>
        <text wrapMode="none" selectable={false} flexShrink={0} fg={c.faint}>{line.prefix}</text>
        {line.icon ? <box width={3} height={1} flexShrink={0}><AgentIcon name={line.icon} /></box> : null}
        <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}>{line.parts.map((part, n) => <span key={n} fg={tone[part.tone]} attributes={part.tone === "bold" ? BOLD : 0}>{part.t}</span>)}</text>
      </box>)}
    </box> : null}
    {bare ? <box flexShrink={0} marginTop={1}>
      {skeleton(inner).map((row, n) => <text key={n} wrapMode="none" selectable={false} fg={c.border}>{skeletonLine(row)}</text>)}
      <text wrapMode="none" selectable={false} fg={c.faint}>{fit(asks.length ? "Research paths at work stand here" : "The agent gives research paths to sub agents here, side by side, when it judges that it helps.", inner)}</text>
    </box> : !tree && !asks.length && names.length ? <box flexShrink={0} marginTop={1}><text wrapMode="none" selectable={false} fg={c.faint}>{fit("The agent gives research paths to sub agents here, side by side, when it judges that it helps.", inner)}</text></box> : null}
    {shown.length ? <box flexShrink={0} marginTop={1}>
      <text wrapMode="none" selectable={false} fg={c.muted} attributes={BOLD}>{fit(shown.length === round.length ? `Last round, ended ${clock(roundEnd)}` : "Ended in this round", inner)}</text>
      {shown.map(ask => <box key={ask.id} height={1} flexShrink={0} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); open(ask.id) } }}>
        <text wrapMode="none" selectable={false}>
          <span fg={c.text}>{" " + fit(ask.role, ROLE).padEnd(ROLE + 2)}</span>
          <span fg={ask.failed ? c.error : c.muted}>{fit(ask.path && reached.get(ask.path) && !ask.failed ? `${reachedWords(ask.path)} · ${ask.says}` : ask.says, Math.max(8, inner - ROLE - 3))}</span>
        </text>
      </box>)}
    </box> : null}
    {earlier > 0 ? <box flexShrink={0} marginTop={1}><text wrapMode="none" selectable={false} fg={c.faint}>{fit(`${precise(earlier)} earlier · ${chordLabel(app.keys.sessions)} lists every conversation`, inner)}</text></box> : null}
  </scrollbox> }
}
