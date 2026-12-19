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
 * Since 2026-12-18 a compute manager, an agent of its own beside the one that leads, allots in its place
 * (src/collab/manager.ts): in a run of eight hours the one that led gave freed cores as its reason for 10 of its 18
 * requests for paths, and the person decided that the one that leads thinks about the research and another agent
 * about the machines. A path may start with no machine, and its asks go to the manager. Where no manager can be
 * started the one that leads allots, as before.
 *
 * Since later that day machines are given to work that is ready, and no longer to a path for being there. In the
 * first run with a manager (Santa, 2026-12-18) each path got its share ten seconds after it started, before it had
 * run anything, from the words of its task: the one that led had written "at most 6 cores" into 16 of 19 tasks, so
 * it still allotted; no path asked for 97 minutes; paths held cores of this computer with nothing running two thirds
 * of the time; and one ask was given 6 cores when 13 of the 15 were held. The person: "so this are fundamentally
 * wrong", and yes to the flow turned around. So a path starts with no machine where a manager works. When it has
 * something ready to run it says what (roguescientist compute ask), the manager answers for that piece of work and
 * for how long (roguescientist compute allot PATH MACHINES --minutes N), and when that time is over the machines are
 * free again by themselves (`until`, standsNow): a job that runs then goes on to its end, and the next piece of work
 * is asked for.
 *
 * This is no plan of experiments: a share says which machines a path may use now, and moves when a path asks. Which job goes to which machine of the share is the path's own choice at the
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
  /** When the machines are free again, where they were given for one piece of work and its length (allot --minutes). */
  until?: number
  /** What the compute manager said to the path with them (allot --say): "Kaggle for the rest", and the like. */
  say?: string
  /**
   * That it answers an ask of the path (compute ask), which the path reads with the command that asked: no news to
   * tell it. Also when the manager gave the same again with no ask open: in a live run it ran one answer twice, four
   * seconds apart, and the second was told to the path as a change it had not asked for (2026-12-18). Every allot
   * writes it, true or false; a share written before it was read by how near the answer to its ask was in time.
   */
  asked?: boolean
  /** As it is read (standsNow): when the machines it was given were free again, and which they were. It holds none since. */
  freedAt?: number; freed?: ShareMachine[]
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
  /** When that path's share was next set, or the manager's turn on it ended with nothing changed. */
  answeredAt?: number
  /** When it was closed unanswered because its path was no longer at work: nobody waits for an answer. */
  closedAt?: number
}

/**
 * The asks of a lead's paths to tell now: those not answered, of paths at work, not told yet or told before `since`
 * (to a manager of an earlier Rogue Scientist, whose turn ended with the closing). Of a path that asked again, its
 * newest ask is said and the ones before it are answered with it (`ids`): a path whose asks waited asked three times,
 * and the manager read five asks at once, two of one path with different sizes. `closed`: asks of paths that are no
 * longer at work, to close: an ask of a path stopped an hour and a half before was told after a restart, and the
 * manager gave Kaggle to a path that ran nothing (2026-12-18).
 */
export function asksToTell(store: Store, leadId: string, since: number): { asks: ShareAsk[]; ids: string[]; closed: string[] } {
  const open = asksOf(store, leadId).filter(a => !a.answeredAt && !a.closedAt && (!a.toldAt || a.toldAt < since))
  const atWork = (id: string) => { const st = store.session(id)?.status; return st === "working" || st === "waiting" }
  const live = open.filter(a => atWork(a.from))
  const newest = new Map<string, ShareAsk>()
  for (const a of live) newest.set(a.from, a)
  return { asks: [...newest.values()], ids: live.map(a => a.id), closed: open.filter(a => !atWork(a.from)).map(a => a.id) }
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

/** Whether two lists of machines are the same, in any order. */
export const sameMachines = (a: ShareMachine[], b: ShareMachine[]) => shareWritten([...a].sort((x, y) => x.id.localeCompare(y.id))) === shareWritten([...b].sort((x, y) => x.id.localeCompare(y.id)))
/** A share in words: "this computer (6 cores), Kaggle". */
export const shareText = (machines: ShareMachine[]) => machines.length ? machines.map(m => `${NAMES[m.id] ?? m.id}${m.cores ? ` (${m.cores} ${m.cores === 1 ? "core" : "cores"})` : ""}`).join(", ") : "no machine"
/** The same as it is written in a command: "local:6 kaggle". */
export const shareWritten = (machines: ShareMachine[]) => machines.length ? machines.map(m => `${m.id}${m.cores ? `:${m.cores}` : ""}`).join(" ") : "none"

/** The machine of a share that a job's --runtime names: a Colab machine is named by the id it was taken with. */
export const machineOf = (runtimeId: string) => runtimeId === "local" || runtimeId === "kaggle" || runtimeId === "hf" ? runtimeId : "colab"

const shareKey = (sessionId: string) => `compute:share:${sessionId}`
const asksKey = (leadId: string) => `compute:asks:${leadId}`

export function setShare(store: Store, sessionId: string, share: Share) { const { freedAt: _read, freed: _was, ...kept } = share; store.set(shareKey(sessionId), kept) }
/**
 * A share as it stands at a moment: one given for a piece of work holds no machine once its time is over, and says
 * when that was. Every reader takes a share through this (shareOf, sharesOf), so that nothing has to end it.
 */
export function standsNow(share: Share, now = Date.now()): Share {
  return share.until !== undefined && share.until <= now && share.machines.length ? { ...share, machines: [], freedAt: share.until, freed: share.machines } : share
}
const managerKey = (leadId: string) => `compute:manager:${leadId}`
/** The conversation that manages compute for the paths of a lead now (collab/manager.ts), or nothing where the lead allots itself. */
export const managerOf = (store: Store, leadId: string): string | undefined => store.get<string | null>(managerKey(leadId), null) ?? undefined
export function setManager(store: Store, leadId: string, sessionId: string | undefined) { store.set(managerKey(leadId), sessionId ?? null) }
/**
 * Whether a conversation that leads is told of machines and of the jobs of its research paths: which machines stand
 * idle and how many jobs run when it asks how its goal stands, and the paths' jobs when Rogue Scientist was opened
 * again. Not where a compute manager gives the machines out: the one that leads reads nothing of machines there, and
 * the manager reads it (roguescientist compute now). In the first fresh run with a manager the lead read "Standing
 * idle: This Mac has about 10 of its 15 processor cores free" from roguescientist goal three times and said it on to
 * the person, and each restart named a path's job to it with "Look at each (roguescientist compute status ID)": it
 * ran that command ten times in 90 minutes (Santa, 2026-12-18).
 */
export function readsMachines(store: Store, leadId: string): boolean {
  if (managerOf(store, leadId)) return false
  // One a manager takes reads nothing of machines before its first path either, or between a stop and the next
  // path, when no manager is at work yet: after a stop in a live run it read "Standing idle: This Mac has about 14
  // of its 15 processor cores free" in the turn in which it chose its next paths (Santa, 2026-12-18). It reads them
  // where its manager was given up, since it allots then (collab/manager.ts).
  const me = store.session(leadId)
  const taken = !!me && !me.parentId && !me.runId && me.space === "laboratory"
  return !taken || store.get<boolean>(managerNoneKey(leadId), false)
}
const managerNoneKey = (leadId: string) => `compute:manager:none:${leadId}`
/** That the manager of a conversation was given up (it could not be started, or failed twice), or is there again. */
export function setManagerNone(store: Store, leadId: string, none: boolean) { store.set(managerNoneKey(leadId), none) }

/**
 * The share a conversation works in: its own, or that of the path it was brought in by (a path's own sub agents work
 * inside its share). Nothing for a conversation that leads, or one no share was set for.
 */
export function shareOf(store: Store, sessionId: string | undefined): { share: Share; owner: string } | undefined {
  for (let id = sessionId, n = 0; id && n < 8; id = store.session(id)?.parentId, n++) {
    const share = store.get<Share | null>(shareKey(id), null)
    if (share && Array.isArray(share.machines)) return { share: standsNow(share), owner: id }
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

/**
 * What a path at work is told at once, before its next step, of its machines: that the compute manager changed them
 * when the path had not asked for that change, or that the time they were given for is over. Said once each. Until
 * then a path heard of a change only with its next compute command: in a live run one whose 12 cores were cut to 6
 * ran no compute command after it and kept 12 programs going in its own shell, beside the 9 cores given to the
 * others (Santa, 2026-12-18). Nothing where there is nothing new; `told` marks what was said.
 */
export function shareNews(store: Store, leadId: string, sessionId: string, share: Share, now = Date.now()): { text: string; told: () => void } | undefined {
  const asks = asksOf(store, leadId)
  const heardKey = `compute:share:heard:${sessionId}`, freedKey = `compute:share:freed-told:${sessionId}`
  if (share.freedAt && store.get<number>(freedKey, 0) !== share.freedAt) {
    return {
      text: `The machines this path was given for its last piece of work (${shareWritten(share.freed ?? [])}) were free again at ${clockAt(share.freedAt)}, the time they were given for. It holds none now. Jobs that still run go on to their end. For the next piece of work, say what it is: roguescientist compute ask "what runs, how many at the same time, for about how long". With nothing ready to run, this needs no answer.`,
      told: () => store.set(freedKey, share.freedAt!),
    }
  }
  if (!share.changedAt || store.get<number>(heardKey, 0) >= share.changedAt) return undefined
  // the answer to its own ask is said by the ask command, which waits for it
  if (share.asked) return undefined
  if (share.asked === undefined && asks.some(a => a.from === sessionId && a.answeredAt !== undefined && Math.abs(a.answeredAt - share.changedAt!) < 3000)) return undefined
  // It needs no answer: a path whose cores were cut ended its report to the one that leads with "I'll stay within the
  // new limit of 8 cores" (Santa, r15, 2026-12-19), and that one reads nothing of machines.
  return {
    text: `The compute manager changed this path's machines at ${clockAt(share.changedAt)}, and not on an ask of yours: it now has ${shareText(share.machines)}${share.until && share.machines.length ? ` until ${clockAt(share.until)}` : ""}.${share.say ? ` It says: ${share.say}` : ""} Run no more than that from now on, also in your own shell, outside Compute jobs. roguescientist compute ask "what runs, how many at the same time, for about how long" asks for other or more. This needs no answer, and your reports leave it out.`,
    told: () => store.set(heardKey, share.changedAt!),
  }
}

/** Every path of a lead that has a share, with it. `all` is the list of conversations, where the caller has read it. */
export function sharesOf(store: Store, leadId: string, all = store.sessions(1_000_000), now = Date.now()): Array<{ sessionId: string; status: string; share: Share }> {
  return all.filter(r => r.parentId === leadId).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id)).flatMap(r => {
    const share = store.get<Share | null>(shareKey(r.id), null)
    return share && Array.isArray(share.machines) ? [{ sessionId: r.id, status: r.status, share: standsNow(share, now) }] : []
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
  return `${NAMES[id] ?? id} is not in the compute this path ("${share.path}") was given: it has ${shareText(share.machines)}. roguescientist compute ask "what runs, how many at the same time, for about how long" asks for other or more. Nothing was started.`
}

/**
 * How many jobs a path runs on this computer against the cores it was given there, or nothing where its share names
 * no count of cores. A job takes at least one core, so no more jobs run here at once than the cores given: in a run of
 * 2026-12-19 (Santa, r16) a path given 8 cores started 12 jobs at once, was told so, and nothing held it to the 8. How
 * many threads one job runs is not known before it runs, so a job of many threads is not held here.
 */
export function localRoom(store: Store, held: { share: Share; owner: string }, jobs: ShareJob[], now = Date.now()): { cores: number; running: number } | undefined {
  const cores = held.share.machines.find(m => m.id === "local")?.cores
  if (!cores) return undefined
  const mine = sharesNow(store, held.share.lead, jobs, [], now).paths.find(p => p.sessionId === held.owner)
  return { cores, running: mine?.running.local ?? 0 }
}

/** Why one more job of a path may not start on this computer: its jobs there already fill the cores it was given. */
export const beyondCores = (path: string, cores: number, running: number) =>
  `This path ("${path}") was given ${cores} ${cores === 1 ? "core" : "cores"} of this computer and ${running} of its jobs run here now: one more would run beyond them. Start it when one ends, or ask for more: roguescientist compute ask "what runs, how many at the same time, for about how long". Nothing was started.`

/**
 * Where the conversation that runs a compute command stands: the share it works in, or that it leads work in the
 * Laboratory (and so allots). Neither for a conversation outside the Laboratory or one that cannot be told.
 */
export function standing(store: Store, sessionId: string | undefined): { held?: { share: Share; owner: string }; leads?: string; /** It allots as the compute manager of `leads`, and does not lead. */ manages?: true; path?: string } {
  if (!sessionId) return {}
  // read by its id: looked for among the latest 1,000 conversations, a path of a long run was not found, and stood nowhere
  const me = store.session(sessionId)
  if (!me) return {}
  const held = shareOf(store, sessionId)
  if (held) return { held }
  // the compute manager allots for the conversation it was started beside
  if (me.parentId && managerOf(store, me.parentId) === me.id) return { leads: me.parentId, manages: true }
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
export function pathNamed(store: Store, leadId: string, name: string): { sessionId: string; status: string; share: Share } | undefined {
  // by the name as it is kept (pathName), so that the name as the one that leads wrote it finds its path too
  const kept = pathName(name) ?? name.trim().toLowerCase()
  const all = sharesOf(store, leadId).filter(x => x.share.path === kept || x.share.path === name.trim().toLowerCase())
  return all.findLast(x => x.status === "working" || x.status === "waiting") ?? all.at(-1)
}

/** A job as this needs it: who started it, where it runs, how it stands and what it used. */
export interface ShareJob { sessionId?: string; machine: string; status: string; createdAt: number; endedAt?: number; cores?: number; error?: string }
/** A job of the compute service, as this reads it. `cores`: what it used on average while it ran, once it has ended here. */
export const shareJob = (j: { sessionId?: string; runtimeId?: string; provider: string; status: string; createdAt: number; endedAt?: number; error?: string }, cores?: number): ShareJob => ({
  sessionId: j.sessionId, machine: machineOf(j.runtimeId ?? j.provider), status: j.status, createdAt: j.createdAt, ...(j.endedAt ? { endedAt: j.endedAt } : {}), ...(cores !== undefined ? { cores } : {}), ...(j.error ? { error: j.error } : {}),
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
  /**
   * That `idleMs` counts from when it was given what it holds, which came after it began and after its last job. Since
   * machines are given when a path asks, a path given 14 cores a minute before was said to have "started none in the
   * 5 min since it began", and the manager took 4 of them back with "no job has started in 5 min" (Santa, r12,
   * 2026-12-18).
   */
  sinceGiven?: boolean
  /** Of its jobs on this computer that ended in the last quarter of an hour: the cores they used on average while they ran. */
  coresUsed?: number
  /** Measured now: what the programs started for it (and its own sub agents) keep busy, in jobs or in its own shell (busyBySession). */
  busy?: { cores: number; programs: number; outsideCores: number; outside: number }
  /**
   * Of its jobs that ended in the last hour, by machine where any failed: how many failed of how many, and why the
   * latest did. The manager gave Kaggle sixteen times in a run where none of its five Kaggle jobs had completed, and
   * read nothing of it; the reasons were the paths' own (an exit code, an output not written), so the reason is said
   * with the count (2026-12-18).
   */
  failed?: Record<string, { failed: number; of: number; why?: string }>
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
export function sharesNow(store: Store, leadId: string, jobs: ShareJob[], machines: string[], now = Date.now(), busy?: Map<string, { cores: number; programs: number; outsideCores: number; outside: number }>): SharesNow {
  const rows = store.sessions(1_000_000), kin = new Map(rows.map(r => [r.id, r.parentId]))
  const under = (id: string | undefined, owner: string) => { for (let x = id, n = 0; x && n < 8; x = kin.get(x), n++) if (x === owner) return true; return false }
  const paths: ShareUse[] = sharesOf(store, leadId, rows, now).map(x => {
    const mine = jobs.filter(j => under(j.sessionId, x.sessionId))
    const live = mine.filter(j => j.status === "running" || j.status === "queued"), running: Record<string, number> = {}
    for (const j of live) running[j.machine] = (running[j.machine] ?? 0) + 1
    const atWork = x.status === "working" || x.status === "waiting"
    const started = rows.find(r => r.id === x.sessionId)?.createdAt ?? x.share.at
    const lastEnd = mine.reduce((most, j) => Math.max(most, j.endedAt ?? 0), 0)
    const given = x.share.machines.length ? x.share.at : 0
    const recent = mine.filter(j => j.machine === "local" && j.cores !== undefined && (j.endedAt ?? 0) > now - 15 * 60_000)
    const ended = mine.filter(j => (j.endedAt ?? 0) > now - 60 * 60_000 && j.status !== "running" && j.status !== "queued").sort((a, b) => a.endedAt! - b.endedAt!)
    let failed: ShareUse["failed"]
    for (const m of new Set(ended.filter(j => j.status === "failed").map(j => j.machine))) {
      const on = ended.filter(j => j.machine === m), bad = on.filter(j => j.status === "failed")
      failed = { ...failed, [m]: { failed: bad.length, of: on.length, ...(bad.at(-1)?.error ? { why: bad.at(-1)!.error! } : {}) } }
    }
    let measured: ShareUse["busy"]
    if (busy) for (const [id, b] of busy) if (under(id, x.sessionId)) {
      measured ??= { cores: 0, programs: 0, outsideCores: 0, outside: 0 }
      measured.cores += b.cores; measured.programs += b.programs; measured.outsideCores += b.outsideCores; measured.outside += b.outside
    }
    return {
      path: x.share.path, sessionId: x.sessionId, atWork, share: x.share, running, never: !mine.length,
      ...(atWork && !live.length && x.share.machines.length ? { idleMs: now - Math.max(started, lastEnd, given), ...(given > Math.max(started, lastEnd) ? { sinceGiven: true } : {}) } : {}),
      ...(recent.length ? { coresUsed: recent.reduce((sum, j) => sum + j.cores!, 0) / recent.length } : {}),
      ...(measured ? { busy: measured } : {}),
      ...(failed ? { failed } : {}),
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
  // A name at work is not said as ended too: a path that failed and was started again on another agent has the
  // same name, and the manager read three names both at work and "Ended, and running nothing" (Santa, r12, 2026-12-18).
  const atWork = new Set(now.paths.filter(p => p.atWork).map(p => p.path))
  const done = (p: ShareUse) => !p.atWork && !Object.keys(p.running).length
  const over = now.paths.filter(p => done(p) && !atWork.has(p.path))
  const lines = now.paths.filter(p => !done(p)).map(p => {
    const runs = Object.entries(p.running).map(([m, n]) => `${m} ${n}`).join(", ")
    const use = p.coresUsed === undefined ? "" : `; its jobs here used about ${p.coresUsed.toFixed(1)} ${p.share.machines.find(m => m.id === "local")?.cores ? `of the ${p.share.machines.find(m => m.id === "local")!.cores} cores it was given` : "cores"} in the last quarter of an hour`
    // measured, beside what the jobs say: programs a path starts in its own shell are no jobs (busyBySession)
    const b = p.busy && p.busy.cores >= 0.05 ? `; measured now, the programs it started keep ${p.busy.cores.toFixed(1)} ${p.busy.cores >= 0.95 && p.busy.cores < 1.05 ? "core" : "cores"} busy${p.busy.outside && p.busy.outsideCores >= 0.05 ? `, ${p.busy.outsideCores.toFixed(1)} of them in ${p.busy.outside} ${p.busy.outside === 1 ? "program" : "programs"} of its own shell, outside jobs` : ""}` : ""
    const bad = Object.entries(p.failed ?? {}).map(([m, f]) => `${f.failed} of its ${f.of} ${NAMES[m] ?? m} ${f.of === 1 ? "job" : "jobs"} of the last hour failed${f.why ? `, the latest: ${f.why.replace(/\s*\(roguescientist compute logs [^)]*\)/, "").replace(/\s+/g, " ").trim().slice(0, 120)}` : ""}`).join("; ")
    return `${p.path} (${p.atWork ? "at work" : "ended"}): has ${shareWritten(p.share.machines)}${p.share.until && p.share.machines.length ? ` until ${clockAt(p.share.until)}` : ""}; runs now ${runs || "no job"}${p.idleMs !== undefined ? (p.sinceGiven ? `, and has started none in the ${mins(p.idleMs)} since it was given them` : p.never ? `, and has started none in the ${mins(p.idleMs)} since it began` : `, none for ${mins(p.idleMs)}`) : ""}${use}${b}${bad ? `; ${bad}` : ""}`
  })
  // counted, with the latest few named: the list grew with every path of the run, and the compute manager read 23
  // names of it with every ask (a live run, 2026-12-18)
  if (over.length) lines.push(`Ended, and running nothing: ${over.length > 4 ? `${over.length} paths, the latest ${over.slice(-3).map(p => p.path).join(", ")}` : over.map(p => p.path).join(", ")}.`)
  const working = now.paths.filter(p => p.atWork).length
  if (working) {
    const over = now.localCores - cores
    const are = (n: number) => `${n} ${n === 1 ? "is" : "are"}`
    lines.push(`This computer has ${cores} cores: ${are(now.localCores)} given to the ${working} ${working === 1 ? "path" : "paths"} at work${now.localOpen ? `, and ${now.localOpen} more ${now.localOpen === 1 ? "path has" : "paths have"} it with no number` : ""}${over > 0 ? `, ${over} more than it has` : now.localCores < cores && !now.localOpen ? `, ${are(cores - now.localCores)} given to none` : ""}.`)
    if (now.unallotted.length) lines.push(`Given to no path at work: ${now.unallotted.join(", ")}.`)
  }
  return lines
}
/** For roguescientist goal: what is allotted and stands unused, in one line, or nothing. */
export function unusedLine(now: SharesNow): string | undefined {
  if (!now.idle.length) return undefined
  return `Allotted and running nothing now: ${now.idle.map(p => `${p.path} (${shareWritten(p.share.machines)}, ${p.sinceGiven ? `no job in the ${mins(p.idleMs!)} since it was given them` : p.never ? `no job in the ${mins(p.idleMs!)} since it began` : `none for ${mins(p.idleMs!)}`})`).join("; ")}.`
}
