import { describe, expect, test } from "bun:test"
import { ALIVE_MS, Away, CLOSED_MS, SLEPT_MS, SleepRecord, awakeCommand, awakeTimeout, closedFor, keepAwake, sleptSaid } from "../src/core/awake"

const MIN = 60_000

describe("the computer and its sleep", () => {
  test("a look that comes long after the one before is a stretch slept, and a busy moment is not", async () => {
    const busy = new SleepRecord(0)
    expect(busy.look(5_000)).toBeUndefined()
    expect(busy.look(5_000 + SLEPT_MS - 1)).toBeUndefined()
    expect(busy.slept).toEqual([])
    // the Mac of a live run: asleep from 22 minutes in, awake for seconds every quarter of an hour
    const up = 22 * MIN, r = new SleepRecord(up)
    expect(r.look(up + 15 * MIN)).toEqual({ from: up, to: up + 15 * MIN })
    r.look(up + 15 * MIN + 5_000); r.look(up + 15 * MIN + 10_000)
    expect(r.look(up + 30 * MIN)).toEqual({ from: up + 15 * MIN + 10_000, to: up + 30 * MIN })
    // how much of a stretch of time was slept: all of a sleep inside it, and the part of one that reaches into it
    expect(r.between(0, up + 30 * MIN)).toBe(30 * MIN - 10_000)
    expect(r.between(up + 10 * MIN, up + 20 * MIN)).toBe(10 * MIN - 10_000)
    expect(r.between(0, up)).toBe(0)
    // a clock set back says nothing
    expect(r.look(up)).toBeUndefined()
    expect(r.slept).toHaveLength(2)
    // from a moment on: what lay before it is not read as sleep (a program that looks at the clock for the first time)
    const late = new SleepRecord(0); late.from(10 * MIN)
    expect(late.look(10 * MIN + 5_000)).toBeUndefined()
    // with no watch running, a long time between two questions is no sleep
    const { sleptBetween } = await import("../src/core/awake")
    expect(sleptBetween(Date.now() - 3_600_000)).toBe(0)
  })

  test("a timer runs out after its time awake: what was slept is added on", async () => {
    // a path with 60 ms: the computer "sleeps" 100 ms of them, and the timer waits for the rest
    let now = 0, slept = 0, fired = 0
    const real = Date.now()
    const t = awakeTimeout(() => { fired = Date.now() - real }, 60, { now: () => now + (Date.now() - real), slept: () => slept })
    // at 30 ms of real time the clock jumps on by 100 ms: all of that is sleep
    await new Promise(r => setTimeout(r, 30))
    now = 100; slept = 100
    await new Promise(r => setTimeout(r, 10))
    expect(fired).toBe(0)
    await new Promise(r => setTimeout(r, 60))
    expect(fired).toBeGreaterThanOrEqual(55)
    t.clear()
    // one that is cleared never runs
    let ran = false
    const c = awakeTimeout(() => { ran = true }, 10, { slept: () => 0 }); c.clear()
    await new Promise(r => setTimeout(r, 30))
    expect(ran).toBe(false)
  })

  test("the computer is kept awake while there is work, and let go two looks after the last of it", async () => {
    expect(awakeCommand("darwin", 4242)).toEqual(["caffeinate", "-i", "-s", "-w", "4242"])
    expect(awakeCommand("linux", 4242)).toBeUndefined()
    let work = false
    const log: string[] = []
    const stop = keepAwake(() => work, { platform: "darwin", every: 10, start: argv => { log.push(`start ${argv[0]} ${argv.at(-1)}`); return { kill: () => log.push("stop") } } })
    await new Promise(r => setTimeout(r, 35))
    expect(log).toEqual([]) // nothing at work: nothing is held
    work = true
    await new Promise(r => setTimeout(r, 35))
    expect(log).toEqual([`start caffeinate ${process.pid}`]) // held once, however often it is looked at
    work = false
    await new Promise(r => setTimeout(r, 45))
    expect(log).toEqual([`start caffeinate ${process.pid}`, "stop"])
    work = true
    await new Promise(r => setTimeout(r, 25))
    stop()
    expect(log).toEqual([`start caffeinate ${process.pid}`, "stop", `start caffeinate ${process.pid}`, "stop"]) // and what ends it lets go
    // where Rogue Scientist knows no way, nothing is started
    let started = 0
    keepAwake(() => true, { platform: "linux", start: () => { started++; return undefined } })()
    expect(started).toBe(0)
  })

  test("the time nothing worked is kept as stretches, and none of it is counted twice", () => {
    const away = new Away([{ from: 10 * MIN, to: 20 * MIN }, { from: 40 * MIN, to: 50 * MIN }, { from: 5, to: 5 }, { from: "x", to: 3 }, null])
    expect(away.gone).toEqual([{ from: 10 * MIN, to: 20 * MIN }, { from: 40 * MIN, to: 50 * MIN }])
    expect(away.between(0, 60 * MIN)).toBe(20 * MIN)
    expect(away.between(15 * MIN, 45 * MIN)).toBe(10 * MIN)
    expect(away.between(20 * MIN, 40 * MIN)).toBe(0)
    // a stretch closed that holds a sleep already written, and one that touches the next: one stretch
    away.add({ from: 8 * MIN, to: 25 * MIN })
    away.add({ from: 25 * MIN, to: 40 * MIN })
    expect(away.gone).toEqual([{ from: 8 * MIN, to: 50 * MIN }])
    expect(away.between(0, 60 * MIN)).toBe(42 * MIN)
    // written out of order, kept in order
    away.add({ from: 0, to: MIN })
    expect(away.gone.map(g => g.from)).toEqual([0, 8 * MIN])
    // what the store gave back is no list: nothing is known, and nothing fails
    expect(new Away("nothing").gone).toEqual([]); expect(new Away(undefined).between(0, MIN)).toBe(0)
  })
  test("the time from the last note that Rogue Scientist was open to its next start is a stretch closed", () => {
    const now = 1_000 * MIN
    expect(closedFor(now - 47 * MIN, now)).toEqual({ from: now - 47 * MIN, to: now })
    // a restart, or two windows on one home: no stretch
    expect(closedFor(now - ALIVE_MS, now)).toBeUndefined(); expect(closedFor(now - CLOSED_MS + 1, now)).toBeUndefined()
    // a home that was never open with this, and a note that is no time
    expect(closedFor(undefined, now)).toBeUndefined(); expect(closedFor("yesterday", now)).toBeUndefined(); expect(closedFor(now + MIN, now)).toBeUndefined()
  })
  test("a stretch slept is said as a fact", () => {
    const text = sleptSaid({ from: 0, to: 111 * MIN }, t => `T${t / MIN}`, ms => `${ms / MIN} min`)
    expect(text).toBe("This computer slept from T0 to T111 (111 min). Nothing ran here in that time, and it is not counted against the minutes of a research path, the quiet minutes of a turn or the time a best score has stood.")
    expect(text).not.toContain("—")
  })
})
