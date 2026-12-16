/**
 * Who may use which machine. The agent that leads allots compute, and the sub agents use what they were given.
 *
 * Until now every agent chose a machine for each of its jobs by itself, from what was free when it looked. No one
 * saw the whole: of 54 jobs in one run 50 went to this computer while Kaggle and Colab stood idle, since each path
 * found this computer the nearest. The person decided, 2026-12-07, that the lead allots and distributes the
 * compute, knowing all it has access to. A sub agent knows what it needs, the lead allots from those needs, and a
 * sub agent uses what the lead has given it.
 *
 * So a research path is started with a share (compute="local:6 kaggle" on the request for it), written by the agent
 * that leads from what it knows is there and free at that moment. A job of the path runs only on a machine of its
 * share. A path that needs other or more asks (roguescientist compute ask), the lead hears it as a message from that path
 * and changes the share (roguescientist compute allot), and the path goes on with the new one. The sub agents a path
 * brings in itself work inside its share.
 *
 * This is no plan of experiments: a share says which machines a path may use while it runs, is set when the path
 * starts and moves when a path asks. Which job goes to which machine of the share is the path's own choice at the
 * moment it starts the job. Rogue Scientist chooses nothing here. It keeps the shares, refuses a job outside one, and says
 * the numbers when asked.
 */
import type { Store } from "../store/db"
import { clockAt } from "../core/format"
import { pathName } from "../core/handoff"

export interface ShareMachine {
  /** "local", "kaggle", "colab" or "hf". */
  id: string
  /** How many processor cores of it, where a number was given (this computer). */
  cores?: number
}
export interface Share {
  /** The conversation that leads and allotted it. */
  lead: string
  /** The path's name, as the lead gave it. */
  path: string
  machines: ShareMachine[]
  /** When it was last set, in milliseconds. */
  at: number
  /** When the lead changed it after the path had started. */
  changedAt?: number
  /** The direction a mind from outside named that this path takes up, as its request said it (board/directions.ts). */
  from?: string
}
/** What a path asked its lead for, in its own words. */
export interface ShareAsk {
  id: string
  /** The conversation that asked, and the name of its path. */
  from: string
  path: string
  text: string
  at: number
  /** When the lead was given it as a message. */
  toldAt?: number
  /** When the lead next changed that path's share. */
  answeredAt?: number
}

const NAMES: Record<string, string> = { local: "this computer", kaggle: "Kaggle", colab: "Google Colab", hf: "Hugging Face" }
const ALIASES: Record<string, string> = { mac: "local", "this-computer": "local", here: "local", huggingface: "hf", "hugging-face": "hf" }
export const SHARE_FORM = 'machines by name, with the cores of this computer where you limit them: "local:6 kaggle", "colab", "local kaggle colab hf", or "none"'

/** A share as an agent writes it: "local:6 kaggle". An error in words when it cannot be read. */
export function parseShare(text: string | undefined): { machines: ShareMachine[] } | { error: string } {
  const words = (text ?? "").trim().toLowerCase().split(/[\s,;]+/).filter(Boolean)
  if (!words.length) return { error: `No compute was named. Write ${SHARE_FORM}.` }
  if (words.length === 1 && words[0] === "none") return { machines: [] }
  const machines: ShareMachine[] = []
  for (const word of words) {
    const m = /^([a-z][a-z-]*)(?::(\d{1,3}))?$/.exec(word)
    const id = m && (ALIASES[m[1]!] ?? m[1]!)
    if (!m || !id || !NAMES[id]) return { error: `"${word}" names no machine. Write ${SHARE_FORM}.` }
    const cores = m[2] ? Number(m[2]) : undefined
    if (cores !== undefined && (id !== "local" || cores < 1)) return { error: `A number of cores is given for this computer only, and is at least 1 ("local:6"). "${word}" was not read.` }
    if (machines.some(x => x.id === id)) return { error: `"${id}" is named twice.` }
    machines.push({ id, ...(cores ? { cores } : {}) })
  }
  return { machines }
}

/** A share in words: "this computer (6 cores), Kaggle". */
export const shareText = (machines: ShareMachine[]) => machines.length ? machines.map(m => `${NAMES[m.id] ?? m.id}${m.cores ? ` (${m.cores} ${m.cores === 1 ? "core" : "cores"})` : ""}`).join(", ") : "no machine"
/** The same as it is written in a command: "local:6 kaggle". */
export const shareWritten = (machines: ShareMachine[]) => machines.length ? machines.map(m => `${m.id}${m.cores ? `:${m.cores}` : ""}`).join(" ") : "none"

/** The machine of a share that a job's --runtime names: a Colab machine is named by the id it was taken with. */
export const machineOf = (runtimeId: string) => runtimeId === "local" || runtimeId === "kaggle" || runtimeId === "hf" ? runtimeId : "colab"

const shareKey = (sessionId: string) => `compute:share:${sessionId}`
const asksKey = (leadId: string) => `compute:asks:${leadId}`

export function setShare(store: Store, sessionId: string, share: Share) { store.set(shareKey(sessionId), share) }

/**
 * The share a conversation works in: its own, or that of the path it was brought in by (a path's own sub agents work
 * inside its share). Nothing for a conversation that leads, or one no share was set for.
 */
export function shareOf(store: Store, sessionId: string | undefined): { share: Share; owner: string } | undefined {
  const parents = new Map(store.sessions(1000).map(r => [r.id, r.parentId]))
  for (let id = sessionId, n = 0; id && n < 8; id = parents.get(id), n++) {
    const share = store.get<Share | null>(shareKey(id), null)
    if (share && Array.isArray(share.machines)) return { share, owner: id }
  }
  return undefined
}

/**
 * The share of a conversation when the lead changed it and this conversation has not heard so yet. A path in the
 * middle of a long turn reads no message, so the change is said with the next compute command it runs, once.
 */
export function changedUnheard(store: Store, sessionId: string | undefined): Share | undefined {
  if (!sessionId) return undefined
  const share = shareOf(store, sessionId)?.share
  if (!share?.changedAt) return undefined
  const key = `compute:share:heard:${sessionId}`
  if (store.get<number>(key, 0) >= share.changedAt) return undefined
  store.set(key, share.changedAt)
  return share
}

/** Every path of a lead that has a share, with it. `all` is the list of conversations, where the caller has read it. */
export function sharesOf(store: Store, leadId: string, all = store.sessions(1000)): Array<{ sessionId: string; status: string; share: Share }> {
  return all.filter(r => r.parentId === leadId).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)).flatMap(r => {
    const share = store.get<Share | null>(shareKey(r.id), null)
    return share && Array.isArray(share.machines) ? [{ sessionId: r.id, status: r.status, share }] : []
  })
}

export const asksOf = (store: Store, leadId: string) => store.get<ShareAsk[] | null>(asksKey(leadId), null) ?? []
/** Change the asks of a lead in one step: a path's command and the app both write them. */
export function changeAsks(store: Store, leadId: string, change: (asks: ShareAsk[]) => ShareAsk[]): ShareAsk[] {
  return store.atomic(() => { const next = change(asksOf(store, leadId)).slice(-50); store.set(asksKey(leadId), next); return next })
}

/** Why a job may not run on a machine, in one line, or nothing when it may. */
export function refusal(share: Share, runtimeId: string): string | undefined {
  const id = machineOf(runtimeId)
  if (share.machines.some(m => m.id === id)) return undefined
  return `${NAMES[id] ?? id} is not in the compute this path ("${share.path}") was given: it has ${shareText(share.machines)}. roguescientist compute ask "what you need and why" asks the agent that leads for other or more. Nothing was started.`
}

/**
 * Where the conversation that runs a compute command stands: the share it works in, or that it leads work in the
 * Laboratory (and so allots). Neither for a conversation outside the Laboratory or one that cannot be told.
 */
export function standing(store: Store, sessionId: string | undefined): { held?: { share: Share; owner: string }; leads?: string; path?: string } {
  if (!sessionId) return {}
  // read by its id: looked for among the latest 1,000 conversations, a path of a long run was not found, and stood nowhere
  const me = store.session(sessionId)
  if (!me) return {}
  const held = shareOf(store, sessionId)
  if (held) return { held }
  if (!me.parentId && !me.runId && me.space === "laboratory") return { leads: me.id }
  return {}
}

/** A path that the one that leads ended (roguescientist path end): read where its next turn would begin (collab/helpers.ts)
 *  and said to the path with its next compute command. */
export const pathEndedKey = (sessionId: string) => `path:ended:${sessionId}`
export interface PathEnded { at: number; why?: string }

/**
 * A path that has ended, whatever ended it (its time, its own last report, the one that leads, a goal that ended):
 * written by Rogue Scientist at its end (collab/helpers.ts) and read by a compute command, which starts no job for it
 * after that. Every path has its time and Rogue Scientist ends it then, jobs and all: in a run on soil photos
 * (2026-12-16) commands a path had left running went on four hours after its end, and started twelve jobs for it.
 */
export const pathOverKey = (sessionId: string) => `path:over:${sessionId}`
export interface PathOver { at: number; why?: string }
/**
 * Why no job is started for this conversation: it is a path that has ended and is not at work again. One the person
 * wrote to in its own conversation is at work again, and starts jobs inside its share as before.
 */
export function overRefusal(store: Store, sessionId: string | undefined): string | undefined {
  if (!sessionId) return undefined
  const over = store.get<PathOver | null>(pathOverKey(sessionId), null)
  if (!over || typeof over.at !== "number") return undefined
  const me = store.session(sessionId)
  if (me && (me.status === "working" || me.status === "waiting")) return undefined
  const name = shareOf(store, sessionId)?.share.path
  return `This path${name ? ` ("${name}")` : ""} ended at ${clockAt(over.at)}${over.why ? `: ${over.why.replace(/[.\s]+$/, "")}` : ""}. Rogue Scientist starts no job for a path after its end. Nothing was started.`
}

/** The path of a lead by the name it was given: the one at work now, or the latest. */
export function pathNamed(store: Store, leadId: string, name: string): { sessionId: string; share: Share } | undefined {
  // by the name as it is kept (pathName), so that the name as the one that leads wrote it finds its path too
  const kept = pathName(name) ?? name.trim().toLowerCase()
  const all = sharesOf(store, leadId).filter(x => x.share.path === kept || x.share.path === name.trim().toLowerCase())
  return all.findLast(x => x.status === "working" || x.status === "waiting") ?? all.at(-1)
}

/** A job as this needs it: who started it, where it runs, how it stands and what it used. */
export interface ShareJob { sessionId?: string; machine: string; status: string; createdAt: number; endedAt?: number; cores?: number }
/** A job of the compute service, as this reads it. `cores`: what it used on average while it ran, once it has ended here. */
export const shareJob = (j: { sessionId?: string; runtimeId?: string; provider: string; status: string; createdAt: number; endedAt?: number }, cores?: number): ShareJob => ({
  sessionId: j.sessionId, machine: machineOf(j.runtimeId ?? j.provider), status: j.status, createdAt: j.createdAt, ...(j.endedAt ? { endedAt: j.endedAt } : {}), ...(cores !== undefined ? { cores } : {}),
})
/** How one path uses what it was given. */
export interface ShareUse {
  path: string; sessionId: string; atWork: boolean; share: Share
  /** Jobs that run or wait now, by machine. */
  running: Record<string, number>
  /** For how long it has run no job, when it is at work and runs none: since its last one ended, or since it started. */
  idleMs?: number
  /** Whether it has started any job at all. */
  never: boolean
  /** Of its jobs on this computer that ended in the last quarter of an hour: the cores they used on average while they ran. */
  coresUsed?: number
}
/** What the paths of a lead were given, taken together, held against what there is. */
export interface SharesNow {
  paths: ShareUse[]
  /** Cores of this computer given to paths at work, where a number was given, and how many paths were given it with none. */
  localCores: number; localOpen: number
  /** Paths at work that run nothing now though a machine was given to them. */
  idle: ShareUse[]
  /** Machines given to no path at work, of those named in `machines`. */
  unallotted: string[]
}

/**
 * How the compute that was allotted is used, as numbers. With a few paths the one that leads could see it in its
 * head; with a swarm of them it cannot, and compute that is allotted and unused is the waste nobody sees: a path
 * that thinks for ten minutes holds six cores that another path waits for (the person held, 2026-12-07, that how
 * well compute is used matters all the more with more workers exploring many things). Nothing is moved here: the
 * one that leads reads this (roguescientist compute shares, roguescientist goal) and allots.
 */
export function sharesNow(store: Store, leadId: string, jobs: ShareJob[], machines: string[], now = Date.now()): SharesNow {
  const rows = store.sessions(1000), kin = new Map(rows.map(r => [r.id, r.parentId]))
  const under = (id: string | undefined, owner: string) => { for (let x = id, n = 0; x && n < 8; x = kin.get(x), n++) if (x === owner) return true; return false }
  const paths: ShareUse[] = sharesOf(store, leadId).map(x => {
    const mine = jobs.filter(j => under(j.sessionId, x.sessionId))
    const live = mine.filter(j => j.status === "running" || j.status === "queued"), running: Record<string, number> = {}
    for (const j of live) running[j.machine] = (running[j.machine] ?? 0) + 1
    const atWork = x.status === "working" || x.status === "waiting"
    const started = rows.find(r => r.id === x.sessionId)?.createdAt ?? x.share.at
    const lastEnd = mine.reduce((most, j) => Math.max(most, j.endedAt ?? 0), 0)
    const recent = mine.filter(j => j.machine === "local" && j.cores !== undefined && (j.endedAt ?? 0) > now - 15 * 60_000)
    return {
      path: x.share.path, sessionId: x.sessionId, atWork, share: x.share, running, never: !mine.length,
      ...(atWork && !live.length && x.share.machines.length ? { idleMs: now - Math.max(started, lastEnd) } : {}),
      ...(recent.length ? { coresUsed: recent.reduce((sum, j) => sum + j.cores!, 0) / recent.length } : {}),
    }
  })
  const working = paths.filter(p => p.atWork)
  const local = working.flatMap(p => p.share.machines.filter(m => m.id === "local"))
  const given = new Set(working.flatMap(p => p.share.machines.map(m => m.id)))
  return {
    paths, localCores: local.reduce((sum, m) => sum + (m.cores ?? 0), 0), localOpen: local.filter(m => !m.cores).length,
    idle: working.filter(p => p.idleMs !== undefined && p.idleMs >= 2 * 60_000),
    unallotted: machines.filter(m => !given.has(m)),
  }
}

const mins = (ms: number) => `${Math.max(1, Math.round(ms / 60_000))} min`
/** The same in lines, for the one that leads. `cores`: how many this computer has. */
export function sharesNowLines(now: SharesNow, cores: number): string[] {
  // A path that has ended and runs nothing is a name in one line: with every ended path on a line of its own, the
  // one that leads read seven lines of "ended, runs now no job" before the four that were at work, each time it
  // asked, and the list grew with every path of the run (a live run, 2026-12-08).
  const over = now.paths.filter(p => !p.atWork && !Object.keys(p.running).length)
  const lines = now.paths.filter(p => !over.includes(p)).map(p => {
    const runs = Object.entries(p.running).map(([m, n]) => `${m} ${n}`).join(", ")
    const use = p.coresUsed === undefined ? "" : `; its jobs here used about ${p.coresUsed.toFixed(1)} ${p.share.machines.find(m => m.id === "local")?.cores ? `of the ${p.share.machines.find(m => m.id === "local")!.cores} cores it was given` : "cores"} in the last quarter of an hour`
    return `${p.path} (${p.atWork ? "at work" : "ended"}): has ${shareWritten(p.share.machines)}; runs now ${runs || "no job"}${p.idleMs !== undefined ? (p.never ? `, and has started none in the ${mins(p.idleMs)} since it began` : `, none for ${mins(p.idleMs)}`) : ""}${use}`
  })
  if (over.length) lines.push(`Ended, and running nothing: ${over.map(p => p.path).join(", ")}.`)
  const working = now.paths.filter(p => p.atWork).length
  if (working) {
    const over = now.localCores - cores
    lines.push(`This computer has ${cores} cores: ${now.localCores} are given to the ${working} ${working === 1 ? "path" : "paths"} at work${now.localOpen ? `, and ${now.localOpen} more ${now.localOpen === 1 ? "path has" : "paths have"} it with no number` : ""}${over > 0 ? `, ${over} more than it has` : now.localCores < cores && !now.localOpen ? `, ${cores - now.localCores} are given to none` : ""}.`)
    if (now.unallotted.length) lines.push(`Given to no path at work: ${now.unallotted.join(", ")}.`)
  }
  return lines
}
/** For roguescientist goal: what is allotted and stands unused, in one line, or nothing. */
export function unusedLine(now: SharesNow): string | undefined {
  if (!now.idle.length) return undefined
  return `Allotted and running nothing now: ${now.idle.map(p => `${p.path} (${shareWritten(p.share.machines)}, ${p.never ? `no job in the ${mins(p.idleMs!)} since it began` : `none for ${mins(p.idleMs!)}`})`).join("; ")}.`
}
