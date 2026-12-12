/**
 * What a run has spent so far: the time it was worked on, the time its agents were in turns, the tokens they used,
 * the time its jobs ran, and money. Made by code from the record and no model, for the Spent pane of a Laboratory
 * conversation (src/ui/spent-pane.tsx) and for `roguescientist spent`, which the agent that leads reads.
 *
 * The person asked for the whole time and the whole use of a run, of compute, of tokens and of money, on the main
 * page and while it runs (2026-12-12). Until then each part stood with its own thing: a job had its run time, a
 * conversation its tokens, the goal its time, and the sum of a run of a day was made by hand, twice.
 *
 * Money is two figures and never one. `paid` left an account: what jobs on a machine that is paid for came to.
 * `list` is what the tokens would cost through each service's paid API (src/board/prices.ts): a run on a person's
 * plans is not billed by the token, and this is still what it used. What a run took of a plan's allowance no
 * service says for a conversation, and it is not here.
 *
 * Nothing is left out for where it is from: every conversation below the one that leads counts, the minds from
 * outside as the research paths, and what cannot be known is named (`unpriced`, `unknownOut`).
 */
import type { SessionRecord, Spent } from "../core/types"
import type { ComputeJob, ComputeResource } from "../compute/types"
import { spentBefore } from "../core/spent"
import { listCost, priceOf, type Price } from "./prices"
import { dollars, hours, tokens } from "../ui/kit/spent"
import { span } from "../ui/kit/layout"

/** What the sums are read from: the store, as far as it is needed. */
export interface SpentStore {
  path?: string
  sessions(limit?: number): SessionRecord[]
  summaries(sessionId: string, type: string): string[]
  turnMarks(afterId?: number): Array<{ id: number; sessionId: string; ts: number; start: boolean }>
}
export interface SpentPart { name: string; ms: number; n: number }
export interface SpentTokens { name: string; model: string; spent: Spent; /** At the list price, where the model has one. */ usd?: number; price?: Price }
export interface SpentNow {
  since: number
  /** Time since the run began, less what the computer slept and Rogue Scientist was closed. */
  worked: number
  agents: { ms: number; turns: number; working: number; by: SpentPart[] }
  tokens: { sum: Spent; by: SpentTokens[]; /** By service, the models summed. */ services: Array<{ name: string; spent: Spent }>; /** Services whose replies of before say nothing of what came back. */ unknownOut: string[] }
  compute: { ms: number; jobs: number; running: number; by: SpentPart[] }
  money: { paid: number; /** Where the money that was paid went. */ paidBy: Array<{ name: string; usd: number }>; list: number; /** Models that used tokens and have no list price. */ unpriced: string[]; /** Credit that is left, where a service says it. */ credit?: { name: string; usd: number } }
}

const zero = (): Spent => ({ input: 0, cached: 0, written: 0, output: 0 })
const add = (a: Spent, b: Spent) => { a.input += b.input; a.cached += b.cached; a.written += b.written; a.output += b.output }

/** The time each conversation was in turns, read on from where the last look ended: kept for one store. */
interface Turns { last: number; open: Map<string, number>; ms: Map<string, number>; n: Map<string, number> }
const turnsOf = new Map<string, Turns>()
function turns(store: SpentStore): Turns {
  const key = store.path ?? ""
  let t = turnsOf.get(key)
  if (!t) turnsOf.set(key, t = { last: 0, open: new Map(), ms: new Map(), n: new Map() })
  for (const m of store.turnMarks(t.last)) {
    t.last = m.id
    const from = t.open.get(m.sessionId)
    if (m.start) { if (from === undefined) t.open.set(m.sessionId, m.ts); continue }
    if (from === undefined) continue
    t.open.delete(m.sessionId)
    t.ms.set(m.sessionId, (t.ms.get(m.sessionId) ?? 0) + Math.max(0, m.ts - from))
    t.n.set(m.sessionId, (t.n.get(m.sessionId) ?? 0) + 1)
  }
  return t
}
/** What a conversation without sums used, read once for each state of its record (core/spent.ts). */
const before = new Map<string, { at: number; spent: Spent; logged: boolean }>()
function tokensOf(store: SpentStore, r: SessionRecord): { spent: Spent; logged: boolean } {
  if (r.usage?.spent) return { spent: r.usage.spent, logged: false }
  const had = before.get(`${store.path ?? ""}:${r.id}`)
  if (had && had.at === r.updatedAt) return had
  let spent = zero()
  try { spent = spentBefore(store, r) } catch { /* nothing is known of it */ }
  // read from the sentences of the log: what came back is in none of them
  const now = { at: r.updatedAt, spent, logged: spent.input > 0 && !r.usage?.inputTokens }
  before.set(`${store.path ?? ""}:${r.id}`, now)
  return now
}

/** The conversation that leads and every one below it. */
export function runOf(all: SessionRecord[], leadId: string): SessionRecord[] {
  const kids = new Map<string, SessionRecord[]>()
  for (const r of all) if (r.parentId) kids.set(r.parentId, [...(kids.get(r.parentId) ?? []), r])
  const lead = all.find(r => r.id === leadId)
  if (!lead) return []
  const out: SessionRecord[] = [], seen = new Set<string>()
  for (const stack = [lead]; stack.length; ) {
    const r = stack.pop()!
    if (seen.has(r.id)) continue
    seen.add(r.id); out.push(r)
    stack.push(...(kids.get(r.id) ?? []))
  }
  return out
}

const machine: Record<string, string> = { local: process.platform === "darwin" ? "This Mac" : "This computer", hf: "Hugging Face", kaggle: "Kaggle", colab: "Google Colab" }
const largest = <T extends { ms: number }>(rows: T[]) => rows.sort((a, b) => b.ms - a.ms)

/**
 * The sums of one run. `nameOf` is the name of a service as the person reads it. `since` is when the run began:
 * its goal, or the first message of the conversation that leads. `gone` is the time nothing worked (Away).
 */
export function spentOf(store: SpentStore, leadId: string, o: {
  jobs: ComputeJob[]; resources?: ComputeResource[]; since?: number; now?: number
  nameOf?: (provider: string) => string; gone?: (from: number, to: number) => number; prices?: Price[]
}): SpentNow | undefined {
  const now = o.now ?? Date.now(), nameOf = o.nameOf ?? (p => p)
  const run = runOf(store.sessions(1_000_000), leadId)
  if (!run.length) return undefined
  const since = o.since ?? run[0]!.createdAt
  const worked = Math.max(0, now - since - (o.gone ? o.gone(since, now) : 0))

  // the time in turns: what has ended, and of a turn that runs now the part that has passed
  const t = turns(store), agents = new Map<string, SpentPart>()
  let working = 0
  for (const r of run) {
    const open = t.open.get(r.id), live = open !== undefined && (r.status === "working" || r.status === "waiting")
    const ms = (t.ms.get(r.id) ?? 0) + (live ? Math.max(0, now - open) : 0), n = (t.n.get(r.id) ?? 0) + (live ? 1 : 0)
    if (live) working++
    if (!ms && !n) continue
    const name = nameOf(r.provider), part = agents.get(name) ?? { name, ms: 0, n: 0 }
    part.ms += ms; part.n += n
    agents.set(name, part)
  }
  const agentParts = largest([...agents.values()])

  // tokens, by service and model: each model has its own price
  const models = new Map<string, SpentTokens>(), unknownOut = new Set<string>()
  for (const r of run) {
    const { spent, logged } = tokensOf(store, r)
    if (!spent.input && !spent.output) continue
    const name = nameOf(r.provider), model = r.model ?? "", key = `${name}\n${model}`
    const row = models.get(key) ?? { name, model, spent: zero() }
    add(row.spent, spent)
    models.set(key, row)
    if (logged) unknownOut.add(name)
  }
  const sum = zero(), services = new Map<string, Spent>(), unpriced = new Set<string>()
  let list = 0
  const by = [...models.values()].sort((a, b) => b.spent.input + b.spent.output - a.spent.input - a.spent.output)
  for (const row of by) {
    add(sum, row.spent)
    const s = services.get(row.name) ?? zero()
    add(s, row.spent); services.set(row.name, s)
    const price = priceOf(row.model, o.prices)
    if (price) { row.price = price; row.usd = listCost(row.spent, price); list += row.usd }
    else unpriced.add(row.model ? `${row.name} ${row.model}` : row.name)
  }

  // jobs: the time each ran, by where, and what the ones on a paid machine came to
  const places = new Map<string, SpentPart>(), paid = new Map<string, number>()
  let running = 0
  for (const job of o.jobs) {
    const name = machine[job.provider] ?? job.provider, part = places.get(name) ?? { name, ms: 0, n: 0 }
    const live = job.status === "running"
    if (live) running++
    const end = job.endedAt ?? (live ? now : undefined)
    part.n++
    if (job.startedAt && end && end > job.startedAt) part.ms += end - job.startedAt
    places.set(name, part)
    const usd = job.usage?.estimatedUsd
    if (typeof usd === "number" && Number.isFinite(usd) && usd > 0) paid.set(name, (paid.get(name) ?? 0) + usd)
  }
  const jobParts = largest([...places.values()])
  const paidBy = [...paid].map(([name, usd]) => ({ name, usd })).sort((a, b) => b.usd - a.usd)
  const withCredit = (o.resources ?? []).find(r => typeof r.creditUsd === "number" && Number.isFinite(r.creditUsd))

  return {
    since, worked,
    agents: { ms: agentParts.reduce((n, p) => n + p.ms, 0), turns: agentParts.reduce((n, p) => n + p.n, 0), working, by: agentParts },
    tokens: { sum, by, services: [...services].map(([name, spent]) => ({ name, spent })).sort((a, b) => b.spent.input + b.spent.output - a.spent.input - a.spent.output), unknownOut: [...unknownOut] },
    compute: { ms: jobParts.reduce((n, p) => n + p.ms, 0), jobs: o.jobs.length, running, by: jobParts },
    money: { paid: paidBy.reduce((n, p) => n + p.usd, 0), paidBy, list, unpriced: [...unpriced], ...(withCredit ? { credit: { name: machine[withCredit.id] ?? withCredit.label ?? withCredit.id, usd: withCredit.creditUsd! } } : {}) },
  }
}

/** The same as rows of words, for `roguescientist spent`: what the pane shows and what its click opens. */
export function spentSaid(s: SpentNow): string[] {
  const parts = (rows: SpentPart[]) => rows.filter(p => p.ms > 0).map(p => `${p.name} ${hours(p.ms)}`).join(", ")
  const out = [
    `Time: worked on for ${span(s.worked)}.`,
    `Agents: ${hours(s.agents.ms)} in ${s.agents.turns.toLocaleString("en-US")} turns${s.agents.by.length ? ` (${parts(s.agents.by)})` : ""}${s.agents.working ? `; ${s.agents.working} at work now` : ""}.`,
    `Tokens: ${tokens(s.tokens.sum.input)} sent, ${tokens(s.tokens.sum.cached)} of them read from a cache, and ${tokens(s.tokens.sum.output)} came back.`,
    ...s.tokens.by.map(r => `  ${`${r.name} ${r.model}`.trim()}: ${tokens(r.spent.input)} sent, ${tokens(r.spent.cached)} from a cache, ${tokens(r.spent.output)} came back, ${r.usd === undefined ? "no list price known" : `${dollars(r.usd)} at list price`}.`),
    `Compute: ${s.compute.jobs.toLocaleString("en-US")} jobs ran for ${hours(s.compute.ms)}${s.compute.by.length ? ` (${parts(s.compute.by)})` : ""}${s.compute.running ? `; ${s.compute.running} running now` : ""}.`,
    `Money: ${dollars(s.money.paid)} paid${s.money.paidBy.length ? ` (${s.money.paidBy.map(p => `${dollars(p.usd)} on ${p.name}`).join(", ")})` : ""}${s.money.credit ? `, ${dollars(s.money.credit.usd)} of credit left on ${s.money.credit.name}` : ""}. The tokens come to ${dollars(s.money.list)} at list price: what they would cost through each service's paid API, which a plan does not bill.`,
  ]
  if (s.money.unpriced.length) out.push(`No list price is known for ${s.money.unpriced.join(", ")}.`)
  if (s.tokens.unknownOut.length) out.push(`What came back is not known for the replies of ${s.tokens.unknownOut.join(" and ")} from before tokens were counted as numbers.`)
  out.push("What the run took of a plan's allowance is not here: no service says it for one conversation.")
  return out
}
