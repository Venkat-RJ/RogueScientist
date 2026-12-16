/**
 * Being told to stop. A headless run that gets a signal, or whose terminal goes away, cancels its turn, reports
 * the result and leaves the session closed. The interface leaves the way its quit key does. Neither may linger
 * with no screen, and neither may leave a session marked as working.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { roguescientist, fixture, launcher, sleep, spawn, stopAll, stored, terminal, turnRunning, until } from "./cli-helpers"

afterEach(stopAll)
const T = 120_000
/** The scripted agent at its real pace: a "slow" turn then lasts minutes, so it is still running when the signal arrives. */
const unhurried = { ROGUESCIENTIST_SIM_SPEED: "1" }
const closedNotice = "Rogue Scientist was closed while this turn was running. The agent process ended with it; send a message to continue."

describe("roguescientist run", () => {
  test("TERM, HUP, INT and QUIT cancel the turn: the result is reported and the session is closed", async () => {
    for (const [signal, status] of [["SIGTERM", 143], ["SIGHUP", 129], ["SIGINT", 130], ["SIGQUIT", 131]] as const) {
      const fx = fixture()
      const run = spawn(fx, ["run", "--agent", "sim", "--json", "slow task please"], { env: unhurried })
      expect([signal, await until(() => turnRunning(fx), 20_000)]).toEqual([signal, true])
      run.proc.kill(signal)
      const r = await run.done
      expect([signal, r.code]).toEqual([signal, status])
      expect(JSON.parse(r.stdout.trim().split("\n").at(-1)!)).toMatchObject({ type: "result", reason: "cancelled" })
      const after = stored(fx)
      expect([signal, after.sessions.map(s => s.status), after.notices]).toEqual([signal, ["idle"], ["Cancelled"]])
    }
  }, T)

  test("without --json the cancelled run still ends with the line that says how to continue", async () => {
    const fx = fixture()
    const run = spawn(fx, ["run", "--agent", "sim", "slow task please"], { env: unhurried })
    expect(await until(() => turnRunning(fx), 20_000)).toBe(true)
    run.proc.kill("SIGTERM")
    const r = await run.done
    expect(r.code).toBe(143); expect(r.stderr).toContain("cancelling"); expect(r.stderr).toContain(`continue with: roguescientist resume ${stored(fx).sessions[0]!.id}`)
  }, T)

  test("a run started with hangups ignored, as nohup starts it, outlives a hangup; TERM still ends it cleanly", async () => {
    const fx = fixture()
    // what nohup does before it becomes the command: ignore HUP
    const run = spawn(fx, ["-c", 'trap "" HUP; exec "$0" "$@"', launcher, "run", "--agent", "sim", "--json", "slow task please"], { via: "/bin/sh", env: unhurried })
    expect(await until(() => turnRunning(fx), 20_000)).toBe(true)
    run.proc.kill("SIGHUP")
    await sleep(500) // a run that took the hangup for an order to stop is gone by now
    expect([run.proc.exitCode, turnRunning(fx)]).toEqual([null, true])
    run.proc.kill("SIGTERM")
    const r = await run.done
    expect(r.code).toBe(143); expect(JSON.parse(r.stdout.trim().split("\n").at(-1)!)).toMatchObject({ type: "result", reason: "cancelled" })
    expect(stored(fx).notices).toEqual(["Cancelled"])
  }, T)

  test("when the reader of its output goes away, the run is cancelled and says why once", async () => {
    const fx = fixture()
    const kept = mkdtempSync(join(fx.home, "piped-"))
    // roguescientist run "slow task please" | head -c 20, as it is typed. Rogue Scientist's own exit status and stderr are kept in files.
    const piped = await roguescientist(fx, ["-c", '{ "$0" "$@" 2>"$KEPT/stderr"; echo $? >"$KEPT/status"; } | head -c 20', launcher, "run", "--agent", "sim", "slow task please"], { via: "/bin/sh", env: { KEPT: kept } })
    expect(piped.stdout).toBe("Working through step")
    const stderr = readFileSync(join(kept, "stderr"), "utf8")
    // before, every further word of the answer put a stack trace here, and the agent worked on to the end of its turn
    expect(readFileSync(join(kept, "status"), "utf8").trim()).toBe("141"); expect(stderr).not.toMatch(/EPIPE|^\s+at /m)
    expect(stderr.match(/nobody is reading the output any more: cancelling/g)).toHaveLength(1)
    const after = stored(fx)
    expect(stderr).toContain(`continue with: roguescientist resume ${after.sessions[0]!.id}`)
    expect([after.sessions.map(s => s.status), after.notices]).toEqual([["idle"], ["Cancelled"]])
  }, T)

  test("a second signal does not wait for the agent, and still leaves the session closed", async () => {
    const fx = fixture()
    const run = spawn(fx, ["run", "--agent", "sim", "--json", "slow task please"], { env: unhurried })
    expect(await until(() => turnRunning(fx), 20_000)).toBe(true)
    run.proc.kill("SIGTERM"); run.proc.kill("SIGTERM")
    expect((await run.done).code).toBe(143)
    expect(stored(fx).sessions.map(s => s.status)).toEqual(["idle"])
  }, T)

  test("when its terminal goes away the run is cancelled, not left half done", async () => {
    for (const prompt of ["slow task please", "edit the cache module"]) {
      const fx = fixture()
      const t = terminal(fx, ["run", "--agent", "sim", prompt], { env: unhurried })
      expect([prompt, await t.wrote(prompt.startsWith("edit") ? "Allow? [y/N]" : "Working through step 2")]).toEqual([prompt, true])
      t.close() // the window is closed: the system sends HUP
      expect([prompt, await t.exit()]).toEqual([prompt, 129])
      const after = stored(fx)
      expect([prompt, after.sessions.map(s => s.status), after.notices]).toEqual([prompt, ["idle"], ["Cancelled"]])
    }
  }, T)

  test("at the permission question, end of input (Ctrl+D) is a no and the run goes on to its end", async () => {
    const fx = fixture()
    const t = terminal(fx, ["run", "--agent", "sim", "edit the cache module"])
    expect(await t.wrote("Allow? [y/N]")).toBe(true)
    expect(t.raw()).toContain("Permission needed: Edit src/cache.ts")
    t.write("\x04")
    expect(await t.exit()).toBe(0) // before, the run waited here for good: nothing more could be typed and nothing ended it
    expect(t.raw()).toContain("denied (end of input): Edit src/cache.ts"); expect(t.raw()).toContain("[denied] Edit src/cache.ts")
    expect(stored(fx).tools).toEqual(["denied"])
    t.close()
  }, T)

  test("at the permission question, only y or yes allows", async () => {
    for (const [typed, outcome] of [["y\r", "ok"], ["YES\r", "ok"], ["\r", "denied"], ["n\r", "denied"], ["yes please\r", "denied"]] as const) {
      const fx = fixture()
      const t = terminal(fx, ["run", "--agent", "sim", "edit the cache module"])
      expect([typed, await t.wrote("Allow? [y/N]")]).toEqual([typed, true])
      t.write(typed)
      expect([typed, await t.exit()]).toEqual([typed, 0])
      expect([typed, stored(fx).tools]).toEqual([typed, [outcome]]); expect(t.raw()).toContain(`[${outcome}] Edit src/cache.ts`)
      t.close()
    }
  }, T)

  test("with --json nobody is asked, also on a terminal, and the reason given is the true one", async () => {
    const fx = fixture()
    const t = terminal(fx, ["run", "--agent", "sim", "--json", "edit the cache module"])
    expect(await t.exit()).toBe(0)
    expect(t.raw()).toContain("denied (nobody is asked with --json): Edit src/cache.ts"); expect(t.raw()).not.toContain("Allow?")
    expect(stored(fx).tools).toEqual(["denied"])
    t.close()
  }, T)
})

describe("the interface", () => {
  /** Open the interface, start a turn that will not end by itself, and wait until it is under way. */
  async function working() {
    const fx = fixture()
    const t = terminal(fx, [], { env: unhurried })
    expect(await t.shows("What should we work on?")).toBe(true)
    await t.type("slow task please"); t.write("\r")
    expect(await until(() => /Working \d+s/.test(t.screen()) && turnRunning(fx), 20_000)).toBe(true)
    return { fx, t }
  }

  test("INT, QUIT, TERM and HUP during a turn end Rogue Scientist like the quit key: screen restored, layout saved, session closed", async () => {
    for (const [signal, status] of [["SIGINT", 130], ["SIGQUIT", 131], ["SIGTERM", 0], ["SIGHUP", 0]] as const) {
      const { fx, t } = await working()
      const mark = t.raw().length
      t.proc.kill(signal)
      expect([signal, await t.exit()]).toEqual([signal, status]) // before, INT and QUIT took the screen away and left the program running
      const after1 = t.raw().slice(mark)
      expect([signal, after1.includes("\x1b[?1049l")]).toEqual([signal, true]) // the terminal is back on its normal screen
      // and there, where it stays readable, it says what leaving did to the work that was under way
      const closed = "Rogue Scientist closed. The agent that was working was stopped; its conversation is saved up to that point."
      expect([signal, after1.indexOf(closed) > after1.indexOf("\x1b[?1049l")]).toEqual([signal, true])
      const after = stored(fx)
      expect([signal, after.sessions.map(s => s.status), after.notices]).toEqual([signal, ["idle"], [closedNotice]])
      expect(after.layout).toBeDefined()
      t.close()
    }
  }, T)

  test("a PIPE signal does not take the screen away: the interface stays, and stays usable", async () => {
    const fx = fixture()
    const t = terminal(fx)
    expect(await t.shows("What should we work on?")).toBe(true)
    const mark = t.raw().length
    t.proc.kill("SIGPIPE")
    await sleep(800) // before, the screen was given back within this time while the program ran on without one
    expect(t.raw().slice(mark)).not.toContain("\x1b[?1049l"); expect(t.proc.exitCode).toBeNull()
    await t.type("still here after the signal")
    expect(await until(() => t.screen().includes("still here after the signal"))).toBe(true); expect(t.screen()).toContain("An AI research lab running LLMs")
    t.write("\x11") // Ctrl+Q: there is typed text now, so quitting asks first
    expect(await t.shows("Quit Rogue Scientist?")).toBe(true); expect(t.screen()).toContain("1 unsent message will be lost")
    t.write("\x11") // and the same key again means yes
    expect(await t.exit()).toBe(0)
    expect(t.raw()).not.toContain("Rogue Scientist closed.") // no agent was working, so there is nothing to say on the way out
    t.close()
  }, T)

  // Seven jobs of a window that was quit ran on for 14 minutes on about two cores each, beside another run on the
  // same computer, and nothing at the quit had said they would (a live run, 2026-12-16).
  test("quitting while a job that a conversation here started still runs asks about it: Y stops the job, the other choice lets it go on", async () => {
    const jobsNow = async (fx: ReturnType<typeof fixture>) => (await roguescientist(fx, ["compute", "jobs"])).stdout
    for (const keep of [false, true]) {
      const fx = fixture()
      const t = terminal(fx)
      expect(await t.shows("What should we work on?")).toBe(true)
      await t.type("hello there")
      t.write("\r")
      expect(await until(() => stored(fx).sessions[0]?.status === "idle" && stored(fx).sessions.length === 1, 30_000)).toBe(true)
      const id = stored(fx).sessions[0]!.id
      const sent = await roguescientist(fx, ["compute", "submit", "--json", "--", "/bin/sleep", "120"], { env: { ROGUESCIENTIST_SESSION_ID: id } })
      const job = JSON.parse(sent.stdout).id as string
      expect(job).toStartWith("job-")
      try {
        let runs = false
        for (const end = Date.now() + 20_000; !runs && Date.now() < end; await sleep(200)) runs = (await jobsNow(fx)).includes("running")
        expect(runs).toBe(true)
        t.write("\x11") // Ctrl+Q: no agent works and nothing is typed, and still it asks, for the job
        expect(await t.shows("Quit Rogue Scientist?")).toBe(true)
        // the words of the dialog alone: it lies over the panes, whose text stands left and right of it in every row
        const rows = t.screen().split("\n"), top = rows.findIndex(r => r.includes("│ Quit Rogue Scientist?")), from = rows[top]!.indexOf("│ Quit"), to = rows[top]!.indexOf("│", from + 1)
        const asked = rows.slice(top, top + 8).map(r => r.slice(from + 1, to)).join(" ").replace(/\s+/g, " ")
        expect(asked).toMatch(/1 job started from here is still running on this (Mac|computer)\. Quit can stop it, or let it go on without the window\./)
        expect(asked).toContain("Cancel"); expect(asked).toContain("Quit and stop jobs"); expect(asked).toContain("Quit, jobs go on")
        if (keep) { t.write("\x1b[C"); await sleep(150); t.write("\x1b[C"); await sleep(150); t.write("\x1b[C"); await sleep(150); t.write("\x1b[D"); await sleep(150); t.write("\r") } // right past the end comes round to Cancel; left from there is the last choice
        else t.write("y")
        expect(await t.exit()).toBe(0)
        const after = await jobsNow(fx)
        if (keep) {
          expect(after).toContain("running")
          expect(t.raw()).toContain("1 job goes on without the window: roguescientist compute jobs lists it, and roguescientist compute stop ID ends it.")
        } else {
          expect(after).toContain("cancelled"); expect(after).not.toContain("running")
          expect(t.raw()).toContain("1 job was stopped.")
        }
      } finally {
        await roguescientist(fx, ["compute", "stop", job])
        t.close()
      }
    }
  }, T)
})
