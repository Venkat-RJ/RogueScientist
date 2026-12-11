/**
 * The computer and its sleep.
 *
 * A run is left to work for hours, and the person walks away. In a live run (ShareChat, 2026-12-11) the Mac went to
 * idle sleep 22 minutes after the start and slept for 1h 51m, awake for seconds every quarter of an hour. Every
 * clock went on through it: four research paths were "ended after the 60 minutes their task gave them" having
 * worked about 15, two of them before any report; the turn of the one that leads and three views from outside
 * were stopped because "nothing came for 20 minutes"; a job on Kaggle lost contact.
 *
 * Two things follow. While an agent or a job is at work the computer is kept awake (keepAwake). And where it
 * sleeps all the same (a lid that is closed), the time it slept is known and is not counted against anything that
 * is given a time: a path's minutes, the quiet minutes of a turn, the minutes of a view from outside (sleptBetween,
 * awakeTimeout). What is counted across a restart is read against the time away that is kept with the home (Away).
 */
import { spawn, type ChildProcess } from "node:child_process"

/** A stretch in which this program did not run: the computer slept. */
export interface Slept { from: number; to: number }

/** How often the clock is looked at, and how long between two looks is taken for sleep and not for a busy moment. */
export const TICK_MS = 5_000, SLEPT_MS = 30_000
/** Only the last of them are kept: a computer that sleeps every night for a year is not a list to grow. */
const KEPT = 200

/** The stretches slept, as looks at the clock found them. `look` is given the time of each look, in order. */
export class SleepRecord {
  readonly slept: Slept[] = []
  private last: number
  constructor(now: number = Date.now()) { this.last = now }
  /** One look at the clock. Returns the stretch slept since the look before, where there is one. */
  look(now: number = Date.now()): Slept | undefined {
    const from = this.last
    if (now <= from) return undefined
    this.last = now
    if (now - from < SLEPT_MS) return undefined
    const s = { from, to: now }
    this.slept.push(s)
    if (this.slept.length > KEPT) this.slept.shift()
    return s
  }
  /** The clock is looked at from now on: what lay before this moment is not read as sleep. */
  from(now: number = Date.now()): void { this.last = Math.max(this.last, now) }
  /** How many milliseconds of the time from `from` to `to` the computer slept. */
  between(from: number, to: number): number {
    let ms = 0
    for (const s of this.slept) ms += Math.max(0, Math.min(to, s.to) - Math.max(from, s.from))
    return ms
  }
}

/**
 * The time a home was not at work, kept with it: the stretches this computer slept while Rogue Scientist was open, and
 * the stretches Rogue Scientist was closed. A path's hour and a turn's quiet minutes end with the program, and the
 * record of one process is enough for them. How long a best score has stood is counted across a night and across a
 * restart: in a live run (ShareChat, 2026-12-11) a gain came 4h 21m after the goal began, 2h 38m of which the Mac
 * slept or the program was closed, and the sentence about a best that has hardly moved, due when the best has stood
 * as long as it took to reach, was said 2h 38m later than the work came to.
 *
 * Stretches that touch or overlap become one, so no time is counted twice.
 */
export class Away {
  readonly gone: Slept[] = []
  constructor(gone: unknown = []) {
    if (Array.isArray(gone)) for (const g of gone) if (g && Number.isFinite(g.from) && Number.isFinite(g.to)) this.add({ from: g.from, to: g.to })
  }
  add(s: Slept): void {
    if (!(s.to > s.from)) return
    let { from, to } = s
    const rest: Slept[] = []
    for (const g of this.gone) { if (g.to < from || g.from > to) rest.push(g); else { from = Math.min(from, g.from); to = Math.max(to, g.to) } }
    rest.push({ from, to })
    rest.sort((a, b) => a.from - b.from)
    this.gone.splice(0, this.gone.length, ...rest.slice(-KEPT))
  }
  /** How many milliseconds of the time from `from` to `to` nothing worked here. */
  between(from: number, to: number): number {
    let ms = 0
    for (const s of this.gone) ms += Math.max(0, Math.min(to, s.to) - Math.max(from, s.from))
    return ms
  }
}
/** How often an open Rogue Scientist writes that it is open, and how long since the last such note is taken for closed. */
export const ALIVE_MS = 60_000, CLOSED_MS = 3 * ALIVE_MS
/** The stretch Rogue Scientist was closed, from when it last wrote that it was open (`alive`) to now, where there is one. */
export function closedFor(alive: unknown, now: number = Date.now()): Slept | undefined {
  return typeof alive === "number" && Number.isFinite(alive) && now - alive >= CLOSED_MS ? { from: alive, to: now } : undefined
}

const record = new SleepRecord()
const heard = new Set<(s: Slept) => void>()
/** How many watches run (watchSleep). With none, nobody looks at the clock regularly, and a long time between two looks says nothing about sleep: a command that runs once, a test. */
let watching = 0
/** A look at the clock now. Anything that is about to judge a length of time looks first: a timer that was due during the sleep runs before the next regular look. */
export function look(now: number = Date.now()): void {
  if (!watching) { record.from(now); return }
  const s = record.look(now)
  if (s) for (const f of heard) { try { f(s) } catch { /* one that listens does not stop the others */ } }
}
/** How long the computer slept between `from` and now (or `to`), in milliseconds. */
export function sleptBetween(from: number, to: number = Date.now()): number { look(); return record.between(from, to) }

/** Looks at the clock every few seconds from now on, and tells `onSlept` each stretch slept. Returns what ends it. */
export function watchSleep(onSlept?: (s: Slept) => void): () => void {
  if (onSlept) heard.add(onSlept)
  if (!watching++) record.from()
  const t = setInterval(() => look(), TICK_MS)
  t.unref?.()
  let done = false
  return () => { if (done) return; done = true; watching--; clearInterval(t); if (onSlept) heard.delete(onSlept) }
}

/**
 * A timer that runs out after `ms` of time awake: what the computer slept is added on. `clock` and `slept` are for
 * a test.
 */
export function awakeTimeout(fn: () => void, ms: number, o: { now?: () => number; slept?: (from: number, to: number) => number } = {}): { clear(): void; unref(): void } {
  const now = o.now ?? Date.now, slept = o.slept ?? ((from: number, to: number) => sleptBetween(from, to))
  const started = now()
  let t: ReturnType<typeof setTimeout> | undefined, loose = false
  const arm = (wait: number) => {
    t = setTimeout(() => {
      const at = now(), awake = at - started - slept(started, at)
      if (awake >= ms - 50) { t = undefined; fn() } else arm(ms - awake)
    }, Math.max(0, wait))
    if (loose) t.unref?.()
  }
  arm(ms)
  return { clear() { if (t) clearTimeout(t); t = undefined }, unref() { loose = true; t?.unref?.() } }
}

/** What keeps this kind of computer awake for as long as the process `pid` lives, where Rogue Scientist knows one. */
export function awakeCommand(platform: NodeJS.Platform, pid: number): string[] | undefined {
  // -i: no idle sleep. -s: no sleep at all while on mains. -w: for as long as this process lives, and no longer.
  return platform === "darwin" ? ["caffeinate", "-i", "-s", "-w", String(pid)] : undefined
}

/**
 * Keeps the computer awake while `busy` says there is work, and lets it sleep again when there is none. Looked at
 * every few seconds. The helper it starts ends with this process whatever happens to it. Returns what ends it.
 */
export function keepAwake(busy: () => boolean, o: { platform?: NodeJS.Platform; start?: (argv: string[]) => { kill(): void } | undefined; every?: number } = {}): () => void {
  const argv = awakeCommand(o.platform ?? process.platform, process.pid)
  if (!argv) return () => {}
  const start = o.start ?? ((a: string[]) => {
    try { const c: ChildProcess = spawn(a[0]!, a.slice(1), { stdio: "ignore", detached: false }); c.on("error", () => { held = undefined }); c.unref(); return { kill: () => { try { c.kill() } catch { /* gone already */ } } } } catch { return undefined }
  })
  let held: { kill(): void } | undefined, idle = 0
  const see = () => {
    let work = false
    try { work = busy() } catch { /* taken as none */ }
    if (work) { idle = 0; held ??= start(argv) }
    // let go after two looks with nothing at work: between two turns of an agent there is a moment with none
    else if (held && ++idle >= 2) { held.kill(); held = undefined }
  }
  see()
  const t = setInterval(see, o.every ?? TICK_MS * 2)
  t.unref?.()
  return () => { clearInterval(t); held?.kill(); held = undefined }
}

/** A stretch slept, as a sentence. */
export function sleptSaid(s: Slept, clock: (t: number) => string, span: (ms: number) => string): string {
  return `This computer slept from ${clock(s.from)} to ${clock(s.to)} (${span(s.to - s.from)}). Nothing ran here in that time, and it is not counted against the minutes of a research path, the quiet minutes of a turn or the time a best score has stood.`
}
