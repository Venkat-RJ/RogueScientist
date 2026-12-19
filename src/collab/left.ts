/**
 * What stands unused beside the research paths of a conversation, as facts.
 *
 * Two moments say it. When a request for paths has started them: the machines given to none (computeLeft). And
 * when compute that was given to a path has stood unused (idleSaid). Both were there to be asked for before
 * (roguescientist goal, roguescientist compute shares) and a lead did not ask: it started four paths with a router of
 * free models never used, and Kaggle and Colab ran nothing for the whole run (2026-12-08). The person saw both flows
 * played side by side that day and said to build this one.
 *
 * Since 2026-12-18 both are said to the compute manager and not to the one that leads (src/collab/manager.ts): told
 * what stood unused with every message, the one that led a run of eight hours gave freed cores as its reason for
 * 10 of its 18 requests for paths. The models with no path (modelsLeft) are said to nobody of themselves now. What
 * the services said of too many requests (waitsNow) stays with the one that leads: it chooses the agent of a path.
 *
 * Nothing here decides or advises. Which model gets a path and which path gets a machine stays with the agents.
 */
import { availableParallelism } from "node:os"
import type { Store } from "../store/db"
import type { ComputeJob } from "../compute/types"
import type { Limits } from "../core/types"
import { busyBySession, coresOf } from "../compute/now"
import { shareJob, sharesNow, sharesNowLines, shareWritten, type ShareUse } from "../compute/share"
import { limitWords, stillReached } from "../core/limits"
import { pathsNow } from "./reports"
import { OWN_START } from "../core/name"

type Offered = Array<{ id: string; name: string; models?: string[]; router?: boolean }>

/**
 * How many of the research paths started are at work, and which models have none now: said where some have ended.
 * With paths that end when their idea is spent, six of seven had ended after eighty minutes and one model explored
 * alone (a live run, 2026-12-08). A model whose agent said a usage limit is reached is not among the free ones.
 *
 * Only research paths are counted. The survey of prior work and the views from outside, which Rogue Scientist
 * starts of itself, stand under the same conversation and are no paths: counted with them, a lead with four paths,
 * all at work, read "At work now: 4 of the 15 paths started. Their paths ended, and they have none now:" and then
 * the eight models that had given a view and never had a path (a live run, 2026-12-15).
 */
export function exploringSaid(subs: readonly { title: string; agent: string; model: string | null; state: string; error?: string }[]): string | undefined {
  const paths = subs.filter(x => !OWN_START.test(x.title))
  const atWork = paths.filter(x => x.state === "at work")
  if (atWork.length >= paths.length) return undefined
  const busy = new Set(atWork.map(x => `${x.agent} ${x.model ?? ""}`))
  const free = [...new Set(paths.filter(x => x.state !== "at work" && x.model && !busy.has(`${x.agent} ${x.model}`) && !/usage limit/i.test(x.error ?? "")).map(x => x.model!))]
  return `At work now: ${atWork.length} of the ${paths.length} paths started.${free.length ? ` Their paths ended, and they have none now: ${free.join(", ")}.` : ""}`
}

/** The agents and models offered to a conversation that have had no path of it since `since`, each in a sentence. */
export function modelsLeft(store: Store, leadId: string, since: number, now = Date.now()): string[] {
  const offered = store.get<Offered | null>(`offered:${leadId}`, null) ?? []
  const paths = store.sessions(1000).filter(r => r.parentId === leadId && !OWN_START.test(r.title) && r.createdAt >= since)
  const used = new Set(paths.map(r => r.provider)), lines: string[] = []
  const none = offered.filter(a => !used.has(a.id)).map(a => {
    const l = store.get<Limits | null>(`limits:${a.id}`, null)
    return `${a.id}${a.router ? " (a router to other makers' models)" : ""}${l && stillReached(l, now) ? ` (${limitWords(l, now)})` : ""}`
  })
  if (none.length) lines.push(`Signed in and with no path: ${none.join(", ")}.`)
  for (const a of offered.filter(a => (a.models?.length ?? 0) > 1 && used.has(a.id))) {
    const had = [...new Set(paths.filter(r => r.provider === a.id && r.model).map(r => r.model!))]
    // a model is listed by a short name at times and runs under its full one ("opus", "claude-opus-5-5")
    const rest = a.models!.filter(m => !had.some(h => h === m || h.includes(m)))
    if (rest.length) lines.push(`Of the ${a.models!.length} models of ${a.id}, with no path: ${rest.length <= 8 ? rest.join(", ") : `${rest.slice(0, 8).join(", ")} and ${rest.length - 8} more`}.`)
  }
  return lines
}

/**
 * What running several conversations at once costs on one agent's service, as that service said it in the last ten
 * minutes: how often it answered "too many requests", for which models, and how long the calls waited. roguescientist goal
 * has said this to whoever asks; here it is part of what a request for paths comes to, which is when the one that
 * leads chooses the agent of its next path. Three paths and the lead on one subscription drew that answer five
 * times in eight minutes for one path, which ran nothing in that time, and the lead had not asked (a live run,
 * 2026-12-08).
 */
export function waitsNow(store: Store, leadId: string, now = Date.now()): string[] {
  const rows = store.sessions(1000), ids = new Set((store.get<Offered | null>(`offered:${leadId}`, null) ?? []).map(a => a.id))
  for (const r of rows) if (r.id === leadId || r.parentId === leadId) ids.add(r.provider)
  const lines: string[] = []
  for (const id of ids) {
    const waits = (store.get<Array<{ at: number; seconds?: number; tooMany: boolean; model?: string }> | null>(`waits:${id}`, null) ?? []).filter(w => now - w.at < 600_000 && w.tooMany)
    if (!waits.length) continue
    const by = new Map<string, number>()
    for (const w of waits) if (w.model) by.set(w.model, (by.get(w.model) ?? 0) + 1)
    const models = by.size ? ` (${[...by].sort((x, y) => y[1] - x[1]).map(([m, n]) => `${m} ${n}`).join(", ")})` : ""
    const waited = waits.reduce((sum, w) => sum + (w.seconds ?? 0), 0), atWork = rows.filter(r => r.provider === id && (r.status === "working" || r.status === "waiting")).length
    lines.push(`${id}: its service answered "too many requests at once" ${waits.length} ${waits.length === 1 ? "time" : "times"} in the last 10 min${models}, and the calls waited ${waited >= 90 ? `${Math.round(waited / 60)} min` : `${waited} s`} in all. ${atWork} ${atWork === 1 ? "conversation is" : "conversations are"} at work on it now.`)
  }
  return lines
}

/**
 * How every path of a lead stands, as roguescientist compute shares says it: said to the compute manager with what
 * a path asks for, so that its answer needs no look of its own first. In a live run it gave an ask 6 cores of this
 * computer when 13 of its 15 were held, having looked at nothing (Santa, 2026-12-18).
 */
export function sharesSaid(store: Store, leadId: string, jobs: ComputeJob[], machines: string[], now = Date.now(), busy = busyBySession()): string[] {
  return sharesNowLines(sharesNow(store, leadId, jobs.map(j => shareJob(j, coresOf(j))), machines, now, busy), availableParallelism())
}
/** What a request for paths leaves unused of the compute, for the compute manager: the cores of this computer and the machines given to no path. */
export function computeLeft(store: Store, leadId: string, jobs: ComputeJob[], machines: string[], now = Date.now()): string[] {
  const all = sharesNow(store, leadId, jobs.map(j => shareJob(j, coresOf(j))), machines, now)
  return sharesNowLines(all, availableParallelism()).filter(line => /^(This computer has|Given to no path)/.test(line))
}

const mins = (ms: number) => `${Math.max(1, Math.round(ms / 60_000))} min`
const idleWords = (p: ShareUse) => `"${p.path}" has ${shareWritten(p.share.machines)} and ${p.sinceGiven ? `has started no job in the ${mins(p.idleMs!)} since it was given it` : p.never ? `has started no job in the ${mins(p.idleMs!)} since it began` : `has run no job for ${mins(p.idleMs!)}`}`

/**
 * Compute that was given to a path and stands unused, in one sentence for the paths it is newly so of. `said`
 * holds, for each path it was said of, how long its compute has to stand unused before it is said again: twice
 * as long as when it was last said.
 *
 * First it was said once for each stretch, and a path that ran a job was said again at its next one. An agent
 * that writes its next experiment runs nothing for two or three minutes each time, so with five paths the one
 * that leads was told three times in four minutes of what is the ordinary rhythm of the work, and took cores away
 * from paths that were about to use them (a live run, 2026-12-08). Said this way, a path is named when its
 * compute stands unused for longer than it has before, and one that never uses it is named ever more rarely.
 * It begins no turn of a compute manager; where none can work it is kept for the one that leads (Helpers.tellUnused).
 */
export function idleSaid(store: Store, leadId: string, jobs: ComputeJob[], said: Map<string, number>, now = Date.now()): string | undefined {
  const idle = sharesNow(store, leadId, jobs.map(j => shareJob(j, coresOf(j))), [], now).idle
  const fresh = idle.filter(p => p.idleMs! >= (said.get(p.path) ?? 0))
  if (!fresh.length) return undefined
  for (const p of fresh) said.set(p.path, p.idleMs! * 2)
  return `Compute you gave out stands unused: ${fresh.map(idleWords).join("; ")}. roguescientist compute shares says how every path stands, and roguescientist compute allot PATH MACHINES moves it.`
}

/** How long a job ran, in the unit that fits it: "1.3 s", "45 s", "12 min", "2.5 h". */
const ran = (ms: number) => {
  const s = ms / 1000
  if (s < 10) return `${(Math.round(s * 10) / 10).toString()} s`
  if (s < 90) return `${Math.round(s)} s`
  if (s < 5400) return `${Math.round(s / 60)} min`
  return `${(Math.round(s / 360) / 10).toString()} h`
}

/**
 * What the work was made of while the best score stood, as numbers, said with the sentence of a plateau: how long
 * the jobs ran and how many minutes the paths were given. `since` is when the best last really moved.
 *
 * A best that stands says nothing of why. In a live run (2026-12-10) the one that led was told eleven times that
 * its best had hardly moved, and of 981 jobs half had ended within 1.3 seconds, 7 had run for more than five
 * minutes, the paths had 16 to 45 of their 60 minutes, and 28.4 of the 30 weekly GPU hours were left: none of which
 * it was told, and all of which it could have asked for. The person asked, of that run, why very small changes
 * were being shown again, and had earlier (2026-12-07) wanted the compute well used and the work done as fast as
 * it can be.
 *
 * It is said with the plateau and at no other time. Nothing here says what to run or how long: these are counts,
 * and what follows from them stays with the one that leads. Until 2026-12-18 it ended with the machines given to no
 * path and the GPU hours left of the week: those are the compute manager's now (src/collab/manager.ts), and how long
 * the experiments ran stays, since that is how the work was done. Since the night of 2026-12-18 they are said as runs,
 * and whether they asked for a GPU is not said: the one that leads read "None of them asked for a GPU" with a plateau
 * (Santa, r13), where it starts no job and gives no machine.
 */
export function standFacts(store: Store, leadId: string, since: number, jobs: ComputeJob[], pathMinutes: number, now = Date.now()): string {
  const rows = store.sessions(1000), kin = new Map(rows.map(r => [r.id, r.parentId]))
  const under = (id: string | undefined) => { for (let x = id, n = 0; x && n < 8; x = kin.get(x), n++) if (x === leadId) return true; return false }
  const out: string[] = []
  const ended = jobs.filter(j => under(j.sessionId) && j.startedAt !== undefined && j.endedAt !== undefined && j.endedAt >= since && j.endedAt <= now)
  const times = ended.map(j => j.endedAt! - j.startedAt!).filter(ms => ms >= 0).sort((a, b) => a - b)
  if (times.length) {
    const half = times[Math.ceil(times.length / 2) - 1]!
    out.push(times.length === 1 ? `1 run ended since then, after ${ran(times[0]!)}.`
      : `${times.length.toLocaleString("en-US")} runs ended since then: half of them ran ${ran(half)} or less, and the longest ran ${ran(times.at(-1)!)}.`)
  } else out.push("No run ended since then.")
  let started: ReturnType<typeof pathsNow> = []
  try { started = pathsNow(store, leadId, undefined).filter(p => p.started >= since) } catch { /* said without the paths */ }
  if (started.length) {
    const given = started.map(p => p.minutes ?? pathMinutes), lo = Math.min(...given), hi = Math.max(...given)
    out.push(`${started.length === 1 ? "1 research path was" : `${started.length} research paths were`} started since then, with ${lo === hi ? `${lo} minutes` : `${lo} to ${hi} minutes`}${started.length === 1 ? "" : " each"}: a path may have ${pathMinutes}.`)
  }
  return out.join(" ")
}
