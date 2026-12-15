/**
 * roguescientist status and roguescientist sessions: what this computer has signed in, and the conversations kept.
 */
import { bestRow } from "../board/judge"
import type { KeptSaved } from "../board/keep"
import { provenanceOf } from "../board/provenance"
import { provenanceLine } from "../board/provenance-text"
import type { boot } from "../boot"
import { limitsLine } from "../core/limits"
import type { SessionRecord } from "../core/types"
import { configPath, dbPath, tildify } from "../store/paths"
import type { Flags } from "./args"
import { start } from "./errors"
import { VERSION } from "./help"
import { out, plain, say } from "./output"
import { stamp } from "./research"
import { fenceWords } from "../core/sandbox"

export async function status(json: boolean): Promise<number> {
  const core = start({ cwd: process.cwd() })
  await core.lab.refreshProviders()
  const { lab, store } = core
  const agents = [...lab.providers.values()].map(p => { const a = lab.availability.get(p.id); return { id: p.id, name: p.name, kind: p.kind, installed: !!a?.installed, usable: !!a?.installed && !a?.blocked, version: a?.version, auth: a?.auth, localLogin: a?.localLogin, detail: a?.blocked ?? a?.detail, capabilities: p.capabilities, limits: lab.limits.get(p.id) ?? null } })
  const own = store.sessions(500)
  const attention = lab.openAttention().map(a => ({ kind: a.kind, title: a.title, sessionId: a.sessionId, createdAt: a.createdAt }))
  const runs = core.collab.list().slice(0, 10).map(r => ({ id: r.id, name: r.name, status: r.status, startedAt: r.startedAt, endedAt: r.endedAt }))
  // What runs now, in this or any other Rogue Scientist on this home: a turn in progress (its process still alive) or a
  // conversation kept working between its turns, with how it stands and the best score of its directory.
  const recent = lab.recentSessions(500)
  const running = recent.flatMap(r => {
    const k = store.get<KeptSaved | null>(`kept:${r.id}`, null)
    const keptLive = k && store.live(k.owner) && k.until > Date.now() ? k : undefined
    if (r.status !== "working" && r.status !== "waiting" && !keptLive) return []
    // the best row and where it came from, as the ledger of its directory has it (src/board/provenance.ts)
    const found = bestRow(r.cwd), note = found?.best.row.note
    const origin = found ? provenanceOf(r.cwd, found.best) : undefined
    return [{
      id: r.id, title: r.title, agent: lab.providers.get(r.provider)?.name ?? r.provider, status: r.status, changedAt: r.updatedAt, cwd: r.cwd, parentId: r.parentId ?? null, role: r.role ?? null, usage: r.usage ?? null,
      kept: keptLive ? { since: keptLive.since, until: keptLive.until, turnsLeft: keptLive.turns ?? null, asked: keptLive.asked } : null,
      best: found ? {
        score: found.best.score, goal: found.goal, tried: found.tried, note: typeof note === "string" && note ? note : null, row: found.best.n, provenance: origin ?? null,
        from: origin ? provenanceLine(origin, { at: true, where: true }) : `row ${found.best.n}: Rogue Scientist has no record of where it came from`
      } : null
    }]
  })
  const data = {
    version: VERSION, config: { path: configPath(), issues: lab.loaded.issues }, database: dbPath(),
    defaultAgent: lab.defaultTarget() ?? null, agents, sandbox: fenceWords(),
    sessions: { roguescientist: own.length, discovered: store.nativeCounts() },
    running, attention, runs,
    note: "Rogue Scientist has no background service: agents run only while the interface or a roguescientist run command is open.",
  }
  if (json) { out(JSON.stringify(data, null, 2) + "\n"); return 0} 
  say(`Rogue Scientist ${VERSION}`); say(); say("Agents")
  for (const a of agents) if (a.installed || a.kind === "native" || a.kind === "model") say(`  ${a.usable ? "●" : "○"} ${a.name.padEnd(18)} ${a.version ? a.version + "  " : ""}${a.detail ?? ""}`)
  const missing = agents.filter(a => !a.installed && a.kind === "acp").map(a => a.name)
  if (missing.length) say(`  not installed: ${missing.join(", ")}`)
  // how much of each allowance is used, as the agent said at its last turn here
  const allowances = agents.flatMap(a => { const line = a.limits ? limitsLine(a.name, a.limits, Date.now(), stamp) : undefined; return line && a.limits ? [`  ${line.text}, as ${a.name} said at ${stamp(a.limits.at)}`] : [] })
  if (allowances.length) { say(); say("Usage limits"); for (const l of allowances) say(l)} 
  const d = lab.defaultTarget()
  say(); say(`Default for new conversations: ${d ? `${lab.providers.get(d.provider)?.name}${d.model ? ` · ${d.model}` : ""}` : "none available"}`)
  say(`Sandbox: ${data.sandbox}`)
  say(); say("Sessions"); say(`  Rogue Scientist: ${own.length}`)
  for (const [p, n] of Object.entries(data.sessions.discovered)) say(`  ${p} history: ${n}`)
  say(); say(`Running: ${running.length ? "" : "nothing"}`)
  for (const r of running) {
    say(`  ${r.status === "waiting" ? "●" : r.status === "working" ? "◐" : "·"} ${r.title} (${r.agent}) ${r.status === "waiting" ? "waiting for an answer" : r.status === "working" ? "working" : "between turns"}, last change ${stamp(r.changedAt)}${r.kept ? `, kept working until ${stamp(r.kept.until).slice(11)}, asked to go on ${r.kept.asked === 1 ? "once" : `${r.kept.asked} times`}` : ""}${r.best ? `, best score ${r.best.score} after ${r.best.tried} ${r.best.tried === 1 ? "attempt" : "attempts"}` : ""}`)
    if (r.best) say(`      best: ${r.best.from}`)
  }
  say(); say(`Waiting for you: ${attention.length ? "" : "nothing"}`)
  for (const a of attention) say(`  ${a.kind.padEnd(10)} ${a.title}`)
  if (runs.length) { say(); say("Recent collaboration runs"); for (const r of runs) say(`  ${r.status.padEnd(11)} ${r.name}`)} 
  if (lab.loaded.issues.length) { say(); say(`Config: ${lab.loaded.issues.length} issue(s). Run: roguescientist config check`)} 
  say(); say(data.note)
  return 0
}
export async function sessions(flags: Flags, limit: number, json: boolean, cwd: string): Promise<number> {
  const core = start({ cwd })
  await core.discovery.refresh()
  const provider = typeof flags.provider === "string" ? flags.provider : undefined
  const search = typeof flags.search === "string" ? flags.search : undefined
  const words = (search ?? "").toLowerCase().split(/\s+/).filter(Boolean)
  const own = core.store.sessions(500).filter(s => (s.title !== "New conversation" || s.status !== "idle") && (!provider || provider === "roguescientist" || s.provider === provider) && (!flags.here || s.cwd === cwd)
    && words.every(w => `${s.title} ${s.cwd} ${s.provider} ${s.model ?? ""}`.toLowerCase().includes(w)))
  const seen = new Set(own.filter(s => s.nativeId).map(s => `${s.provider}:${s.nativeId}`))
  const native = provider === "roguescientist" ? [] : core.store.native({ provider, search, cwd: flags.here ? cwd : undefined, limit }).filter(n => !seen.has(`${n.provider}:${n.nativeId}`))
  const rows = [
    ...own.map(s => ({ id: s.id, source: "roguescientist", provider: s.provider, model: s.model, title: s.title, cwd: s.cwd, updatedAt: s.updatedAt, resumable: core.lab.providers.has(s.provider) && (!!core.lab.providers.get(s.provider)?.capabilities.resume || !s.nativeId), nativeId: s.nativeId })),
    ...native.map(n => ({ id: n.nativeId, source: "native", provider: n.provider, model: n.model, title: n.title, cwd: n.cwd, updatedAt: n.updatedAt, resumable: n.resumable && core.lab.providers.has(n.provider), nativeId: n.nativeId })),
  ].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit)
  if (json) { out(JSON.stringify(rows, null, 2) + "\n"); return 0 }
  if (!rows.length) { say("No sessions found."); return 0 }
  // each field is cleaned before it is cut to its column: a cut can otherwise end in half an escape sequence
  for (const r of rows) say(`${stamp(r.updatedAt)}  ${plain(r.provider).padEnd(11)} ${r.resumable ? " " : "view-only".padEnd(1)}${plain(r.id).slice(0, 13).padEnd(14)} ${plain(r.title).slice(0, 60).padEnd(60)}  ${tildify(r.cwd)}${r.resumable ? "" : "  (view only)"}`)
  say(); say("Continue one with: roguescientist resume <id>")
  return 0
}
/** Find a session by Rogue Scientist id, native id, or a unique prefix of either. */
export function findSession(core: ReturnType<typeof boot>, id: string): SessionRecord | undefined {
  const own = core.store.sessions(1000)
  const exact = own.find(s => s.id === id || s.nativeId === id) ?? own.filter(s => s.id.startsWith(id) || s.nativeId?.startsWith(id))
  if (exact && !Array.isArray(exact)) return exact
  if (Array.isArray(exact) && exact.length === 1) return exact[0]
  const native = core.store.native({ limit: 5000 }).filter(n => n.nativeId === id || n.nativeId.startsWith(id))
  if (native.length === 1 || native.find(n => n.nativeId === id)) return core.lab.openNative(native.find(n => n.nativeId === id) ?? native[0]!).record
  return undefined
}
