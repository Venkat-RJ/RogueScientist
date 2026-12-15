/**
 * Every agent at work, at one glance: who is working, on what, for how long, and at what cost. The person's
 * conversations, the helpers their agents asked Rogue Scientist for, the subagents an agent started by itself, the commands it
 * left running in the background, and collaboration runs, as one tree.
 *
 * Everything shown is what was recorded or reported. A time that is not known is not shown, and a token figure says
 * what it counts: a real Claude Code run showed 1,424 output tokens for a conversation whose subagent used 171,969.
 * The first was that turn's output, the second the subagent's own count, and side by side neither may pass for the other.
 */
import { closeSync, openSync, readSync, statSync } from "node:fs"
import { isAbsolute, join } from "node:path"
import { useEffect, useRef, useState } from "react"
import type { AttentionItem, Item, SessionRecord, SubagentState } from "../core/types"
import type { Run, StepState } from "../collab/runner"
import { excerpt } from "../core/handoff"
import { tildify } from "../store/paths"
import { plain, useActive, useApp, useKeys, useTheme, useTopic, type App } from "./context"
import { BOLD, clamp, compact, crop, fitParts, listKeys, pad } from "./primitives"
import { doingNow, span } from "./status-text"
import { lastOutputLine } from "./transcript"
import { STATE, type State, type Tone } from "../core/blocks"
import { flat } from "../core/format"

type Tool = Extract<Item, { kind: "tool" }>

// ── what an agent started beside itself ─────────────────────────────────────────────────────────────────────────

/** The subagents an agent started by itself and the commands it left running in the background, by the rows of the calls that started them. */
export interface Started { subagents: Tool[]; jobs: Tool[] }
const startedCache = new WeakMap<Item[], Started>()
/** What a transcript started. A transcript is a new list whenever it changes, so each version is read once. */
export function startedIn(items: Item[]): Started {
  const known = startedCache.get(items)
  if (known) return known
  const found: Started = { subagents: [], jobs: [] }
  for (const i of items) if (i.kind === "tool") { if (i.subagent) found.subagents.push(i); if (i.job) found.jobs.push(i) }
  startedCache.set(items, found)
  return found
}
export const subagentRuns = (t: Tool) => t.subagent?.state === "running"
export const jobRuns = (t: Tool) => t.job?.state === "running"
/**
 * What a subagent is called, said so that it can be told apart: Claude Code names one by the description of its
 * task, which says enough, and Codex by a bare word ("sweep_a"), which is followed by what it was asked.
 */
export const subagentTitle = (a: SubagentState) => (a.task && !/\s/.test(a.name.trim()) ? `${a.name}: ${flat(a.task)}` : flat(a.name))
/** The last call a subagent made, as its agent reported it: what it is doing when it has not said. */
export const lastCallBy = (items: Item[], name: string) => items.findLast((i): i is Tool => i.kind === "tool" && i.by === name)

/** Subagents and background jobs at work in the conversations of this process. One run by another Rogue Scientist is counted there. */
export function atWork(sessions: Array<{ items: Item[]; elsewhere?: boolean }>): { subagents: number; jobs: number } {
  let subagents = 0, jobs = 0
  for (const s of sessions) {
    if (s.elsewhere) continue
    const started = startedIn(s.items)
    subagents += started.subagents.filter(subagentRuns).length
    jobs += started.jobs.filter(jobRuns).length
  }
  return { subagents, jobs }
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/**
 * What is at work, counted apart, so that a subagent is not taken for a conversation: "1 running · 2 subagents · 1 job".
 * `room`: the columns there are; the jobs give way first, then the subagents.
 */
export function atWorkText(turns: number, work: { subagents: number; jobs: number }, room = Infinity): string {
  const parts = [turns ? `${turns} running` : "", work.subagents ? plural(work.subagents, "subagent") : "", work.jobs ? plural(work.jobs, "job") : ""].filter(Boolean)
  for (let n = parts.length; n > 1; n--) { const text = `◐ ${parts.slice(0, n).join(" · ")}`; if (Bun.stringWidth(text) <= room) return text }
  return parts.length ? `◐ ${parts[0]}` : ""
}

// ── the tree ────────────────────────────────────────────────────────────────────────────────────────────────────

/** What is shown of work that is over: what ended within the last hour. */
export const RECENT_MS = 60 * 60_000

/** What a token figure counts: the turn under way or last ended, or the whole conversation. */
export type Scope = "turn" | "all"
/**
 * Whether an agent's token figures are a turn's or the conversation's. Claude Code gives the counts of each turn,
 * which take the place of those of the turn before (src/providers/claude.ts); Codex gives its thread's totals, and a
 * model endpoint and the stand-in agent add up as they go.
 */
export const scopeOf = (provider: string): Scope => (provider === "claude" ? "turn" : "all")

export type NodeKind = "conversation" | "subagent" | "job" | "run" | "step"
export interface HarnessNode {
  key: string
  kind: NodeKind
  /** The conversation Enter opens: its own, or the one whose agent started it. */
  sessionId?: string
  /** The collaboration run a run's line opens. */
  runId?: string
  state: State
  /** How it stands, in words: "working", "waiting for you", "finished". */
  word: string
  name: string
  /** Who: the agent and its model, a subagent, a background job. */
  who: string
  /** When it began, as far as Rogue Scientist knows, and when it ended once it has. */
  since?: number
  ended?: number
  /** What it is doing now, or for what is over, what it said last. */
  doing: string
  /** When it last gave any output, while it is at work. */
  heardAt?: number
  /** Its token figure, with what it counts: "1.4k out this turn", "172k tokens". */
  tokens: string
  /** How much of its context window is taken: "34%", or the tokens in it when the window is not known. */
  context: string
  /** Output tokens and what they count, and a subagent's own count: what the totals are made of. */
  out?: { n: number; scope: Scope }
  used?: number
  /** For a subagent that says what it wrote apart from what it read: its output tokens in all. */
  usedOut?: number
  /** For a background job: where its output goes. */
  file?: string
  /** For a subagent: what it was asked to do. */
  task?: string
  children: HarnessNode[]
  /** Under a conversation whose helpers or subagents report tokens: all of them together. */
  total?: string
  /** What the order of the tree goes by besides its state: when it was begun. */
  order: number
}

/** A conversation as the tree needs it. A LiveSession is one. */
export interface Convo {
  record: SessionRecord; items: Item[]; turnStartedAt?: number; heardAt?: number; pending: unknown[]; queued?: boolean; elsewhere?: boolean
  /** Where the entries of the agent's current process begin (Lab's connFrom): what an earlier process left running ended with it. */
  connFrom?: number
}
export interface HarnessSource {
  now: number
  /** Conversations, the most recently changed first, as stored. */
  records: SessionRecord[]
  /** Conversations this process has attached, which may be at work without their record having changed for long. */
  live: Convo[]
  /** A conversation with what is loaded of it. */
  open: (id: string) => Convo | undefined
  runs: Run[]
  nameOf: (provider: string) => string
  /** What is open for a conversation in the Inbox. */
  attention: (id: string) => AttentionItem[]
  /** The helpers a conversation asked for that work now, and since when. */
  helping: (id: string) => { count: number; since?: number }
  /** The last line a running job's output file holds, and when the file was last written. */
  tail?: (path: string) => { line: string; at: number } | undefined
  quietLimitMs?: number
}

const busy = (r: SessionRecord) => r.status === "working" || r.status === "waiting"
/**
 * When a subagent that is over ended, when that is known: its own last word, or the end of the call that started it
 * when that call lasted as long as the subagent (Claude Code's Task waits for it; Codex's spawn_agent returns at once,
 * and its end says nothing of the subagent's).
 */
const subagentEnd = (t: Tool) => t.subagent?.lastAt ?? (t.endedAt !== undefined && t.endedAt - (t.runningSince ?? t.ts) > 5000 ? t.endedAt : undefined)
const contextOf = (r: SessionRecord) => { const u = r.usage; return u?.contextTokens === undefined ? "" : u.contextWindow ? `${Math.round((100 * u.contextTokens) / u.contextWindow)}%` : compact(u.contextTokens) }

/** What a conversation's agent did last in the turn under way, when it says nothing about how long: the inbox says it the same way. */
function lately(items: Item[]): string {
  const turn = items.slice(items.findLastIndex(i => i.kind === "user") + 1)
  const last = turn.findLast(i => i.kind === "tool" || ((i.kind === "assistant" || i.kind === "reasoning") && i.text.trim()))
  return !last ? "starting" : last.kind === "tool" ? (last.status === "running" || last.status === "pending" ? last.title : `finished ${last.title}`) : last.kind === "reasoning" ? "thinking" : "writing a reply"
}
/** The beginning of a conversation's last reply, as one line in plain words: what it found. */
const lastReply = (items: Item[]) => {
  const said = items.findLast(i => i.kind === "assistant" && i.text.trim())
  if (said?.kind !== "assistant") return ""
  // a reply that is only a block of code (a helper's "```text done```", Experiment 027) is that code, not nothing
  return excerpt(said.text, 200) || flat(said.text.replace(/```[^\n]*/g, " ")).slice(0, 200)
}

function subagentNode(sessionId: string, t: Tool, items: Item[]): HarnessNode {
  const a = t.subagent!
  const runs = a.state === "running"
  const name = subagentTitle(a)
  // what it last said, else the call it is making, else what it was asked when its name does not say that already
  const call = runs && !a.said ? lastCallBy(items, a.name) : undefined
  const doing = a.said ?? (call ? (call.status === "running" || call.status === "pending" ? call.title : `finished ${call.title}`) : name.includes(flat(a.task ?? "")) ? "" : a.task ?? "")
  return {
    key: `sub:${sessionId}:${t.id}`, kind: "subagent", sessionId, order: t.ts,
    state: runs ? "running" : a.state === "completed" ? "done" : a.state === "failed" ? "failed" : "stopped",
    word: runs ? "working" : a.state === "completed" ? "finished" : a.state,
    name, who: a.model ? `subagent · ${a.model}` : "subagent", since: t.runningSince ?? t.ts, ended: runs ? undefined : subagentEnd(t),
    doing: flat(doing), heardAt: runs ? a.lastAt ?? (call ? call.outputAt ?? call.endedAt ?? call.ts : undefined) : undefined,
    // what it wrote and what its context holds are said apart where the agent says them apart, as its lead's line does
    tokens: [a.out !== undefined ? `${compact(a.out)} out` : a.tokens !== undefined ? `${compact(a.tokens)} tokens` : "", a.tools !== undefined ? plural(a.tools, "tool") : ""].filter(Boolean).join(", "),
    context: a.context !== undefined ? compact(a.context) : "", used: a.out === undefined ? a.tokens : undefined, usedOut: a.out, task: a.task, children: [],
  }
}

function jobNode(src: HarnessSource, sessionId: string, cwd: string, t: Tool): HarnessNode {
  const j = t.job!
  const runs = j.state === "running"
  const path = j.outputFile ? (isAbsolute(j.outputFile) ? j.outputFile : join(cwd, j.outputFile)) : undefined
  // what the command is writing now is the last line of its output, and the time that file was last written
  const tail = runs && path ? src.tail?.(path) : undefined
  const file = path ? tildify(path) : undefined
  return {
    key: `job:${sessionId}:${t.id}`, kind: "job", sessionId, order: t.ts,
    state: runs ? "running" : j.state === "completed" ? "done" : j.state === "failed" ? "failed" : "stopped",
    word: runs ? "running" : j.state === "completed" ? "finished" : j.state,
    // the time the starting call ended is when the command was left running, not when it ended: only the job's own end counts
    name: t.title, who: "background job", since: j.startedAt ?? t.runningSince ?? t.ts, ended: runs ? undefined : j.endedAt,
    doing: [tail?.line ?? "", file ? `output in ${file}` : ""].filter(Boolean).join(" · "), heardAt: tail?.at,
    tokens: "", context: "", file, children: [],
  }
}

/** The helpers each conversation asked for, among those shown. */
type HelpersOf = (id: string) => SessionRecord[]

/**
 * A conversation and what it brought in: its helpers (and theirs), the subagents its agent started, its background
 * jobs. `seen`: the conversations above it, so that a record that names a helper as its own lead cannot loop.
 */
function conversationNode(src: HarnessSource, r: SessionRecord, helpersOf: HelpersOf, seen: ReadonlySet<string> = new Set()): HarnessNode {
  const { now } = src
  const s = src.open(r.id)
  const rec = s?.record ?? r, items = s?.items ?? []
  const recent = (t: number | undefined) => t !== undefined && now - t <= RECENT_MS
  const started = startedIn(items)
  const subagents = started.subagents.filter(t => subagentRuns(t) || recent(subagentEnd(t) ?? t.ts)).map(t => subagentNode(rec.id, t, items))
  const jobs = started.jobs.filter(t => jobRuns(t) || recent(t.job?.endedAt ?? t.ts)).map(t => jobNode(src, rec.id, rec.cwd, t))
  const above = new Set([...seen, rec.id])
  const children = [...helpersOf(rec.id).filter(h => !above.has(h.id)).map(h => conversationNode(src, h, helpersOf, above)), ...subagents, ...jobs]
  const help = src.helping(rec.id), kinds = src.attention(rec.id).map(a => a.kind)
  const turn = busy(rec)
  const beside = children.filter(n => n.state === "running" && n.kind !== "conversation")
  const waiting = (s?.pending.length ?? 0) > 0 || rec.status === "waiting" || kinds.some(k => k === "permission" || k === "question" || k === "blocked")
  const state: State = waiting ? "waiting" : turn || help.count || beside.length ? "running" : rec.status === "error" || kinds.includes("failed") ? "failed" : kinds.length ? "done" : "idle"
  const agent = src.nameOf(rec.provider)
  const doing = s?.queued ? "waiting for a free agent slot"
    : s?.pending.length ? `waiting for your answer${s.pending.length > 1 ? ` (${s.pending.length})` : ""}`
    : turn && s?.elsewhere ? "working in another Rogue Scientist window or command"
    : turn ? doingNow(items, { now, heardAt: s?.heardAt, agent, quietLimitMs: src.quietLimitMs, from: s?.connFrom })?.text ?? lately(items)
    : help.count ? `waiting for ${plural(help.count, "helper")}`
    : beside.length ? `its ${[...new Set(beside.map(n => n.kind === "job" ? "background jobs" : "subagents"))].join(" and ")} still at work`
    : state === "failed" ? flat(rec.error ?? "its last turn failed")
    : lastReply(items)
  // a turn's beginning is known to the process running it; work beside an agent between turns counts from its first start
  const since = turn ? s?.turnStartedAt : help.count || beside.length ? Math.min(...[help.since, ...beside.map(n => n.since)].filter((x): x is number => typeof x === "number")) : undefined
  const n = rec.usage?.outputTokens, scope = scopeOf(rec.provider)
  const node: HarnessNode = {
    key: `conv:${rec.id}`, kind: "conversation", sessionId: rec.id, order: rec.createdAt, state,
    word: state === "waiting" ? "waiting for you" : turn ? "working" : help.count ? "waiting on helpers" : beside.length ? "between turns" : state === "failed" ? "failed" : state === "done" ? "finished" : "ended",
    // a helper's title begins with an arrow that says it was brought in; in the tree its place says that
    name: rec.title.replace(/^↳\s*/, ""), who: `${agent}${rec.model && rec.model !== "default" ? ` · ${rec.model}` : ""}`,
    since: since !== undefined && Number.isFinite(since) ? since : undefined, ended: state === "running" || state === "waiting" ? undefined : rec.updatedAt,
    doing, heardAt: turn && !s?.elsewhere ? s?.heardAt : undefined,
    tokens: n === undefined ? "" : `${compact(n)} out ${scope === "all" ? "in all" : turn ? "this turn" : "last turn"}`, out: n === undefined ? undefined : { n, scope },
    context: contextOf(rec), children,
  }
  return node
}

/**
 * The tokens of a conversation, its helpers and every subagent among them, together. Output tokens and a subagent's
 * own count are not the same measure, so they are added up apart; figures that count different things (one agent's
 * last turn, another's whole conversation) are added up as each agent counts them, and the line says so.
 */
export function totalOf(node: HarnessNode): string | undefined {
  const convos: HarnessNode[] = []
  const walk = (n: HarnessNode) => { convos.push(n); for (const c of n.children) if (c.kind === "conversation") walk(c) }
  walk(node)
  const outs = convos.flatMap(c => (c.out ? [c.out] : []))
  const subs = convos.flatMap(c => c.children).filter(c => c.kind === "subagent")
  const used = subs.filter(c => c.used !== undefined), wrote = subs.filter(c => c.usedOut !== undefined)
  if (!used.length && !wrote.length && outs.length < 2) return undefined
  const scopes = new Set(outs.map(o => o.scope)), sum = outs.reduce((a, o) => a + o.n, 0)
  const counted = convos.length === 1 ? node.tokens : `${compact(sum)} out ${scopes.size > 1 ? "as each agent counts it" : scopes.has("all") ? "in all" : "in their latest turns"} over ${plural(outs.length, "conversation")}`
  const theirs = [
    used.length ? `${compact(used.reduce((a, c) => a + c.used!, 0))} tokens used by ${plural(used.length, "subagent")}` : "",
    wrote.length ? `${compact(wrote.reduce((a, c) => a + c.usedOut!, 0))} out by ${plural(wrote.length, "subagent")}` : "",
  ].filter(Boolean).join(" and ")
  return `together ${[outs.length ? counted : "", theirs].filter(Boolean).join(", and ")}`
}

function stepNode(src: HarnessSource, run: Run, step: StepState, records: Map<string, SessionRecord>, helpersOf: HelpersOf): HarnessNode {
  const sessionId = step.sessionId ?? run.sessions[step.agent]
  const record = sessionId ? records.get(sessionId) ?? src.open(sessionId)?.record : undefined
  const convo = record ? conversationNode(src, record, helpersOf) : undefined
  const runs = step.status === "running"
  const state: State = runs ? (convo?.state === "waiting" ? "waiting" : "running") : step.status === "completed" ? "done" : step.status === "failed" ? "failed" : step.status === "blocked" ? "blocked" : step.status === "pending" ? "queued" : step.status === "skipped" ? "idle" : "stopped"
  return {
    key: `step:${run.id}:${step.id}`, kind: "step", sessionId, order: step.startedAt ?? run.startedAt, state,
    word: runs ? (state === "waiting" ? "waiting for you" : "working") : step.status === "completed" ? "finished" : step.status === "pending" ? "not started" : step.status,
    name: `${step.id}: ${step.agent}`, who: convo?.who ?? "", since: step.startedAt, ended: runs ? undefined : step.endedAt,
    // what the agent of a step that is over said is the step's own, not what that agent does now for a later step
    doing: runs ? convo?.doing ?? "" : flat(step.error ?? excerpt(step.output ?? "", 200)), heardAt: runs ? convo?.heardAt : undefined,
    tokens: convo?.tokens ?? "", context: convo?.context ?? "", children: runs ? convo?.children ?? [] : [],
  }
}

function runNode(src: HarnessSource, run: Run, records: Map<string, SessionRecord>, helpersOf: HelpersOf): HarnessNode {
  const done = run.steps.filter(s => s.status === "completed").length
  return {
    key: `run:${run.id}`, kind: "run", runId: run.id, order: run.startedAt,
    state: run.status === "running" ? "running" : run.status === "completed" ? "done" : run.status === "failed" ? "failed" : run.status === "blocked" ? "blocked" : "stopped",
    word: run.status === "running" ? "working" : run.status === "completed" ? "finished" : run.status, name: run.name, who: "collaboration",
    since: run.startedAt, ended: run.status === "running" ? undefined : run.endedAt, doing: flat(run.note ?? `${done} of ${plural(run.steps.length, "step")} done`),
    tokens: "", context: "", children: run.steps.map(step => stepNode(src, run, step, records, helpersOf)),
  }
}

/** Waiting for the person first, then what works, then what failed, then the rest. */
const RANK: Record<State, number> = { waiting: 0, blocked: 0, running: 1, failed: 2, done: 3, stopped: 3, idle: 3, queued: 3 }
/** What works stays where it is while it works (newest first); what is over is in the order it ended. */
const inOrder = (a: HarnessNode, b: HarnessNode) => RANK[a.state] - RANK[b.state] || (RANK[a.state] < 2 ? b.order - a.order : (b.ended ?? b.order) - (a.ended ?? a.order))

/**
 * The harness as a tree: each conversation that is at work or was active in the last hour, with the helpers its
 * agent asked for, the subagents it started and its background jobs under it, and each collaboration run with its
 * steps. A helper at work brings in the conversation that asked for it, however long ago that one last changed.
 */
export function harness(src: HarnessSource): HarnessNode[] {
  const { now } = src
  const recent = (t: number | undefined) => t !== undefined && now - t <= RECENT_MS
  const runs = src.runs.filter(r => r.status === "running" || recent(r.endedAt ?? r.startedAt))
  const inRuns = new Set(runs.flatMap(r => [...Object.values(r.sessions), ...r.steps.flatMap(s => (s.sessionId ? [s.sessionId] : []))]))
  const known = new Map(src.records.map(r => [r.id, r]))
  const wanted = new Map<string, SessionRecord>()
  for (const r of src.records) if (busy(r) || recent(r.updatedAt) || src.helping(r.id).count) wanted.set(r.id, r)
  for (const s of src.live) {
    const started = startedIn(s.items)
    if (busy(s.record) || started.subagents.some(subagentRuns) || started.jobs.some(jobRuns)) wanted.set(s.record.id, s.record)
  }
  for (const r of [...wanted.values()]) if (r.parentId && !wanted.has(r.parentId)) {
    const lead = known.get(r.parentId) ?? src.open(r.parentId)?.record
    if (lead) wanted.set(lead.id, lead)
  }
  const helpers = new Map<string, SessionRecord[]>()
  for (const r of wanted.values()) if (r.parentId && wanted.has(r.parentId)) helpers.set(r.parentId, [...(helpers.get(r.parentId) ?? []), r])
  for (const list of helpers.values()) list.sort((a, b) => a.createdAt - b.createdAt)
  const helpersOf: HelpersOf = id => helpers.get(id) ?? []
  const top = [...wanted.values()].filter(r => !(r.parentId && wanted.has(r.parentId)) && !inRuns.has(r.id))
  // a lead's line of totals counts its helpers' tokens and their subagents' with its own
  const leads = top.map(r => { const n = conversationNode(src, r, helpersOf); n.total = totalOf(n); return n })
  return [...leads, ...runs.map(run => runNode(src, run, known, helpersOf))].sort(inOrder)
}

/** What the tree counts at work, for the line over it: "1 waiting for you · 2 working · 3 subagents · 1 background job". */
export function headline(nodes: HarnessNode[]): string[] {
  let waiting = 0, working = 0, subagents = 0, jobs = 0
  const walk = (list: HarnessNode[]) => {
    for (const n of list) {
      if (n.kind === "conversation" || n.kind === "step") { if (n.state === "waiting") waiting++; else if (n.word === "working") working++ }
      else if (n.kind === "subagent" && n.state === "running") subagents++
      else if (n.kind === "job" && n.state === "running") jobs++
      walk(n.children)
    }
  }
  walk(nodes)
  return [waiting ? `${waiting} waiting for you` : "", working ? `${working} working` : "", subagents ? plural(subagents, "subagent") : "", jobs ? plural(jobs, "background job") : ""].filter(Boolean)
}
/** Whether anything in the tree is at work: the pane is drawn again each second while it is. */
export const moving = (nodes: HarnessNode[]): boolean => nodes.some(n => n.state === "running" || n.state === "waiting" || moving(n.children))

// ── lines ───────────────────────────────────────────────────────────────────────────────────────────────────────

const width = (s: string) => Bun.stringWidth(s)
const ago = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)); return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86_400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86_400)}d ago` }
/** How it stands and for how long: "working 3m 12s", "finished 12m ago", "not started". */
export function stateText(n: HarnessNode, now: number): string {
  if (n.ended !== undefined) return `${n.word} ${ago(now - n.ended)}`
  if (n.since !== undefined && (n.state === "running" || n.state === "waiting" || n.state === "blocked")) return `${n.word} ${span(now - n.since)}`
  return n.word
}
/** How long since it last gave any output: what tells a quiet agent from a busy one. */
export const heardText = (n: HarnessNode, now: number) => (n.heardAt === undefined ? "" : now - n.heardAt < 2000 ? "just now" : ago(now - n.heardAt))

export interface Seg { text: string; tone: Tone; bold?: boolean }
/** One row of the pane. `node`: the line belongs to it, and choosing the line chooses it. `first`: its first line. */
export interface Line { segs: Seg[]; node?: HarnessNode; first?: boolean }

const segsWidth = (segs: Seg[]) => segs.reduce((n, s) => n + width(s.text), 0)
/** Segments cut to a width: the one that runs over ends in a mark, and those after it are left out. */
function cut(segs: Seg[], room: number): Seg[] {
  const out: Seg[] = []
  for (const s of segs) {
    if (room <= 0) break
    const w = width(s.text)
    out.push(w <= room ? s : { ...s, text: crop(s.text, room) })
    room -= w
  }
  return out
}
/** A row with its left side cut to leave room for its right side, which stays whole while it fits at all. */
function spread(left: Seg[], right: Seg[], room: number): Seg[] {
  const rw = segsWidth(right)
  if (!rw || rw + 8 > room) return cut(left, room)
  const l = cut(left, room - rw - 2)
  return [...l, { text: " ".repeat(Math.max(1, room - segsWidth(l) - rw)), tone: "faint" }, ...right]
}

/** Words in rows of a width, broken only between words; a word longer than a whole row is cut, with its mark. */
function wrapWords(text: string, first: number, later = first): string[] {
  const out: string[] = []
  let row = ""
  for (const word of text.split(" ")) {
    const room = Math.max(4, out.length ? later : first), next = row ? `${row} ${word}` : word
    if (width(next) <= room) { row = next; continue }
    if (row) out.push(row)
    const after = Math.max(4, later)
    row = width(word) <= after ? word : crop(word, after)
  }
  if (row) out.push(row)
  return out
}

interface Placed { node: HarnessNode; guide: string; cont: string; depth: number }
/** The nodes in reading order with the guide lines of the tree; a total follows the last of the nodes it adds up. */
function placed(nodes: HarnessNode[]): Array<Placed | { total: string; guide: string }> {
  const out: Array<Placed | { total: string; guide: string }> = []
  const walk = (list: HarnessNode[], lead: string, depth: number) => list.forEach((node, i) => {
    const last = i === list.length - 1
    const guide = depth === 0 ? "" : lead + (last ? "└─ " : "├─ "), below = depth === 0 ? "" : lead + (last ? "   " : "│  ")
    out.push({ node, guide, cont: below, depth })
    walk(node.children, below, depth + 1)
    if (node.total) out.push({ total: node.total, guide: below + (depth === 0 && !node.children.length ? "" : "   ") })
  })
  walk(nodes, "", 0)
  return out
}

/** The columns of the one-line form, or nothing when a pane this narrow reads better with two lines a node. */
export function columnsFor(nodes: HarnessNode[], room: number, now: number): { name: number; who: number; state: number; doing: number; heard: number; tokens: number; context: number } | undefined {
  const all = placed(nodes).flatMap(p => ("node" in p ? [p] : []))
  if (!all.length) return undefined
  const most = (head: string, cells: string[], cap: number) => Math.min(cap, Math.max(width(head), ...cells.map(width)))
  // the names are what the rows are told apart by: in a wide pane they have up to a third of it
  const name = clamp(Math.max(...all.map(p => width(p.guide) + 2 + width(p.node.name))), 24, Math.max(46, Math.floor(room * 0.3)))
  // a state ends in its time, which is whole or not there: its column is as wide as the longest ("waiting on helpers 1h 5m")
  const who = most("Who", all.map(p => p.node.who), 22), state = most("State", all.map(p => stateText(p.node, now)), 26)
  const heard = most("Last output", all.map(p => heardText(p.node, now)), 12), tokens = most("Tokens", all.map(p => p.node.tokens), 30), context = most("Context", all.map(p => p.node.context), 8)
  const doing = room - name - who - state - heard - tokens - context - 2 * 6
  return doing >= 24 ? { name, who, state, doing, heard, tokens, context } : undefined
}

/**
 * The tree as rows for a width. A wide pane has a row a node in columns under a heading row (`heads`); a narrower
 * one gives a node two rows, the second under its name: what it is doing and since when it was heard from, on the
 * left, and its tokens and context on the right, or on a third row when they would leave too little of the first.
 * The first column of every row is kept for the mark of the chosen node.
 */
export function harnessLines(nodes: HarnessNode[], room: number, now: number): { lines: Line[]; heads?: Seg[] } {
  const inner = Math.max(8, room - 1)
  const cols = columnsFor(nodes, inner, now)
  const lines: Line[] = []
  const gap: Seg = { text: "  ", tone: "faint" }
  for (const p of placed(nodes)) {
    if (!("node" in p)) {
      // a total that does not fit on one row is said in its parts, each on rows of its own broken between words: a
      // figure is never cut, nor parted from what it counts
      const at = room - 1 - width(p.guide), whole = `Σ ${p.total}`
      const parts = width(whole) <= at ? [whole] : whole.split(/, (?=and )/)
      // every row after the first is indented under it, so has two columns less
      const rows = parts.flatMap((part, i) => wrapWords(part.replace(/(\d\S*) /g, "$1 "), i ? at - 2 : at, at - 2).map(r => r.replace(/ /g, " ")))
      rows.forEach((text, i) => lines.push({ segs: [{ text: " " + p.guide, tone: "faint" }, { text: i ? `  ${text}` : text, tone: "muted" }] }))
      continue
    }
    const n = p.node, st = STATE[n.state], heard = heardText(n, now)
    const head: Seg[] = [{ text: p.guide, tone: "faint" }, { text: `${st.glyph} `, tone: st.tone }, { text: n.name, tone: p.depth ? "text" : "text", bold: p.depth === 0 }]
    if (cols) {
      const nameCell = cut(head, cols.name)
      lines.push({ node: n, first: true, segs: [{ text: " ", tone: "faint" }, ...nameCell, { text: " ".repeat(Math.max(0, cols.name - segsWidth(nameCell))), tone: "faint" }, gap,
        { text: pad(n.who, cols.who), tone: "muted" }, gap, { text: pad(stateText(n, now), cols.state), tone: st.tone }, gap, { text: pad(n.doing, cols.doing), tone: "muted" }, gap,
        { text: pad(heard, cols.heard), tone: "faint" }, gap, { text: pad(n.tokens, cols.tokens), tone: "faint" }, gap, { text: pad(n.context, cols.context), tone: "faint" }] })
      continue
    }
    lines.push({ node: n, first: true, segs: [{ text: " ", tone: "faint" }, ...spread([...head, ...(n.who ? [{ text: ` · ${n.who}`, tone: "muted" as Tone }] : [])], [{ text: stateText(n, now), tone: st.tone }], inner)] })
    const under = " " + p.cont + "  "
    const quiet = heard ? `last output ${heard}` : ""
    const doing = [n.doing, quiet].filter(Boolean).join(" · ")
    const figureParts = [n.tokens, n.context ? `${n.context}${n.context.endsWith("%") ? " of context" : " in context"}` : ""]
    const figures = figureParts.filter(Boolean).join(" · ")
    const left = inner + 1 - width(under)
    if (!doing && !figures) continue
    // what it is doing is not cut to make room for its figures: those go on a row of their own then
    if (!figures || !doing || width(figures) + 2 + width(doing) <= left) {
      lines.push({ node: n, segs: [{ text: under, tone: "faint" }, ...spread([{ text: doing, tone: "muted" }], figures ? [{ text: figures, tone: "faint" }] : [], left)] })
      continue
    }
    // a time or a figure is whole or left out: "15…" would read as another time
    if (doing) lines.push({ node: n, segs: [{ text: under, tone: "faint" }, ...(width(doing) <= left || !quiet ? cut([{ text: doing, tone: "muted" }], left) : spread([{ text: n.doing, tone: "muted" }], [{ text: quiet, tone: "faint" }], left))] })
    lines.push({ node: n, segs: [{ text: under, tone: "faint" }, { text: fitParts(figureParts, left), tone: "faint" }] })
  }
  const heads: Seg[] | undefined = cols ? [{ text: " " + pad("Agent", cols.name), tone: "faint" }, gap, { text: pad("Who", cols.who), tone: "faint" }, gap, { text: pad("State", cols.state), tone: "faint" }, gap,
    { text: pad("Doing now", cols.doing), tone: "faint" }, gap, { text: pad("Last output", cols.heard), tone: "faint" }, gap, { text: pad("Tokens", cols.tokens), tone: "faint" }, gap, { text: pad("Context", cols.context), tone: "faint" }] : undefined
  return { lines, heads }
}

// ── the pane ────────────────────────────────────────────────────────────────────────────────────────────────────

/** The last line a job's output file holds, and when it was last written. Read from its end: such a file can be large. */
export function jobTail(path: string): { line: string; at: number } | undefined {
  try {
    const st = statSync(path)
    if (!st.isFile()) return undefined
    const size = Math.min(st.size, 4096), buf = Buffer.alloc(size)
    const fd = openSync(path, "r")
    try { readSync(fd, buf, 0, size, st.size - size) } finally { closeSync(fd) }
    return { line: lastOutputLine(buf.toString("utf8")), at: st.mtimeMs }
  } catch { return undefined }
}

/** What the tree is read from: the conversations of this Rogue Scientist home, the helpers at work and the collaboration runs. */
export function harnessSource(app: App, now: number): HarnessSource {
  const { lab } = app
  const quiet = lab.config.limits.max_quiet_minutes
  return {
    now, records: lab.recentSessions(100), live: lab.activeSessions(), open: id => lab.session(id), runs: app.collab.list(),
    nameOf: p => lab.providers.get(p)?.name ?? p, attention: id => lab.attentionFor(id), tail: jobTail, quietLimitMs: quiet > 0 ? quiet * 60_000 : undefined,
    helping: id => { const b = app.helpers.active(id); return { count: b?.state === "running" ? b.helpers.filter(h => h.status === "running").length : 0, since: b?.startedAt } },
  }
}

/** Every agent of the harness in one pane. Enter on a line goes to its conversation, where it is shown or in a new pane. */
export function AgentsPane({ width: w, height }: { width: number; height: number }) {
  const app = useApp()
  const c = useTheme()
  const active = useActive()
  useTopic("sessions"); useTopic("attention"); useTopic("helpers"); useTopic("collab")
  const [, tick] = useState(0)
  const now = Date.now()
  const nodes = harness(harnessSource(app, now))
  const anything = moving(nodes)
  // what runs is drawn again each second: its times go on, and what it is doing changes without a word to this pane
  useEffect(() => { if (!anything) return; const t = setInterval(() => tick(n => n + 1), 1000); return () => clearInterval(t) }, [anything])
  const { lines, heads } = harnessLines(nodes, w - 1, now)
  const picks = lines.filter(l => l.node && l.first).map(l => l.node!)
  // the cursor is on a node, not a row: rows come and go as agents start and end
  const [chosen, setChosen] = useState<string | undefined>()
  const last = useRef(0)
  const found = picks.findIndex(n => n.key === chosen)
  const at = found >= 0 ? found : Math.min(last.current, Math.max(0, picks.length - 1))
  last.current = at
  const sel = picks[at]
  const choose = (i: number) => { const to = clamp(i, 0, Math.max(0, picks.length - 1)); last.current = to; setChosen(picks[to]?.key) }
  const body = Math.max(1, height - 1 - (heads ? 1 : 0) - (active ? 1 : 0))
  const from = lines.findIndex(l => l.node === sel), to = lines.findLastIndex(l => l.node === sel)
  const start = from < 0 || lines.length <= body ? 0 : clamp(from - Math.floor((body - (to - from + 1)) / 2), 0, lines.length - body)
  const open = (n: HarnessNode | undefined) => {
    if (!n) return
    const ws = app.workspace
    if (n.kind === "run" && n.runId) {
      for (const t of ws.state.tabs) for (const p of ws.allPanes(t)) if (p.content.type === "activity" && p.content.runId === n.runId) { ws.switchTab(t.id); ws.focus(p.id); return }
      app.did(ws.openReadable({ type: "activity", runId: n.runId }, { w: 60, h: 12 }))
      return
    }
    if (!n.sessionId) return
    if (!app.lab.session(n.sessionId)) { app.toast("That conversation no longer exists", "error"); return }
    // shown somewhere: it is brought into view there; otherwise it opens beside this pane, and a refusal says why
    app.did(ws.openSession(n.sessionId, "split"))
  }
  useKeys(e => {
    if (listKeys(e, at, picks.length, choose, Math.max(1, Math.floor(body / 2)), true)) return
    if (plain(e, "return")) { e.preventDefault(); open(sel) }
  })
  const counts = headline(nodes)
  const right = "the last hour"
  const said = fitParts(counts.length ? counts : ["nothing at work now"], Math.max(8, w - 4 - width(right)))
  const footer = fitParts([sel?.kind === "run" ? "⏎ open the collaboration" : "⏎ open the conversation", "↑↓ choose", "PgUp PgDn"], w - 2)
  return <box flexGrow={1} minHeight={0}>
    <box height={1} flexShrink={0} flexDirection="row" paddingX={1}>
      <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1} fg={counts.some(t => t.includes("waiting")) ? c.warn : anything ? c.agent : c.muted}>{said}</text>
      {w - 4 - width(said) >= width(right) ? <text wrapMode="none" selectable={false} flexShrink={0} fg={c.faint}>{right}</text> : null}
    </box>
    {heads && nodes.length ? <box height={1} flexShrink={0}><text wrapMode="none" selectable={false}>{heads.map((s, i) => <span key={i} fg={c[s.tone]}>{s.text}</span>)}</text></box> : null}
    <box flexGrow={1} minHeight={0} overflow="hidden"
      onMouseScroll={e => { const d = e.scroll?.direction; if (d === "up" || d === "down") { e.stopPropagation(); choose(at + (d === "up" ? -3 : 3)) } }}>
      {!nodes.length ? <box paddingX={1} paddingTop={1}><text fg={c.muted} wrapMode="word">Nothing has worked in the last hour. While agents work, every one of them is listed here: the conversations, the helpers they asked for, the subagents they started and the commands they left running.</text></box> : null}
      {lines.slice(start, start + body).map((l, i) => {
        const on = !!l.node && l.node === sel
        return <box key={start + i} height={1} flexShrink={0} backgroundColor={on ? c.raised : undefined}
          onMouseDown={e => { if (e.button !== 0 || !l.node) return; const k = picks.indexOf(l.node); if (on) open(l.node); else choose(k) }}>
          <text wrapMode="none" selectable={false}>
            {on && l.first ? <span fg={c.accent}>▸</span> : null}
            {l.segs.map((s, k) => <span key={k} fg={c[s.tone]} attributes={s.bold ? BOLD : 0}>{on && l.first && k === 0 ? s.text.slice(1) : s.text}</span>)}
          </text>
        </box>
      })}
    </box>
    {active ? <box height={1} flexShrink={0} paddingX={1}><text fg={c.faint} wrapMode="none" selectable={false}>{footer}</text></box> : null}
  </box>
}
