/**
 * Two windows on one home, both real and both in a pseudo-terminal: `roguescientist run` waiting for an answer in one
 * terminal, and the interface opened in another. tests/two-processes.test.ts covers what the engine does between
 * two processes; this is what a person sees of it, and which keys they are offered. Agents are the scripted
 * stand-ins and the home is a throwaway fixture.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { fixture, sleep, stopAll, stored, terminal, until } from "./cli-helpers"

afterEach(stopAll)

const F4 = "\x1bOS", ENTER = "\r", CTRL_C = "\x03", CTRL_Q = "\x11"
const ELSEWHERE = "This conversation has a turn running in another Rogue Scientist window or command."
/** The screen as running text: frame lines out, wrapped lines joined. */
const flat = (screen: string) => screen.replace(/[│╭╮╰╯─▌]/g, " ").replace(/\s+/g, " ")
/** The rows of the message box: the ones under the status line that carry its bar. */
const messageBox = (screen: string) => screen.split("\n").filter(l => l.startsWith("▌")).map(l => l.slice(1).trim())

describe("the interface beside another Rogue Scientist that is running a turn", () => {
  test("it shows that turn and offers no key that cannot reach it, hands a typed message back, and goes on with it once the turn has ended there", async () => {
    const fx = fixture()
    const run = terminal(fx, ["run", "--agent", "sim", "edit the cache module"])
    expect(await run.wrote("Allow? [y/N]")).toBe(true)
    const waiting = () => stored(fx).sessions.map(s => s.status)
    expect(waiting()).toEqual(["waiting"])

    const ui = terminal(fx)
    expect(await ui.shows("1 needs you")).toBe(true)

    // the inbox lists the request, says where it is answered, and offers no answer key
    ui.write(F4)
    expect(await ui.shows("It can only be answered there.")).toBe(true)
    // the keys are the dialog's last row: a frame can come in more than one piece, and on a slow machine the screen
    // was read with the rows above drawn and that one not yet (macOS checks, 2026-12-17)
    expect(await ui.shows("⏎ go to conversation")).toBe(true)
    expect(flat(ui.screen())).toContain("Waiting in another Rogue Scientist window or command. It can only be answered there.")
    expect(ui.screen()).toContain("Edit src/cache.ts"); expect(ui.screen()).toContain("+  const hit = store.get(key)") // what is asked can be read
    expect(ui.screen()).not.toContain("A allow once"); expect(ui.screen()).not.toContain("D deny"); expect(ui.screen()).toContain("⏎ go to conversation")
    ui.write("a"); await sleep(400)
    ui.write("d"); await sleep(400)
    expect(waiting()).toEqual(["waiting"]) // neither key decided anything
    expect(ui.screen()).toContain("1 open")

    // the conversation: what it is doing and where, and no "to stop" or "queue a follow-up"
    ui.write(ENTER)
    expect(await ui.shows("Waiting for an answer in another Rogue Scientist window or command")).toBe(true)
    expect(ui.screen()).toContain("It can be continued here when that turn has ended")
    expect(ui.screen()).not.toContain("to stop"); expect(ui.screen()).not.toContain("queue a follow-up"); expect(ui.screen()).not.toContain("Permission needed")

    // a message typed here is not sent, not queued and not lost: the conversation says why and the text is back in the box
    await ui.type("and the tests too"); ui.write(ENTER)
    expect(await ui.shows("Not sent.")).toBe(true)
    expect(flat(ui.screen())).toContain(`Not sent. ${ELSEWHERE} Send it again when that turn has ended: and the tests too`)
    expect(await until(() => messageBox(ui.screen()).includes("and the tests too"))).toBe(true)
    ui.write(CTRL_C)
    expect(await ui.shows("Not stopped.")).toBe(true)
    expect(flat(ui.screen())).toContain(`Not stopped. ${ELSEWHERE} It can only be stopped there.`)
    expect(waiting()).toEqual(["waiting"])
    expect(run.proc.exitCode).toBeNull() // the run in the other terminal is still asking

    // answered where it waits: the turn ends there, and this window follows without being told
    run.write("y\r")
    expect(await run.exit(15000)).toBe(0)
    expect(await ui.shows("now ignores expired entries")).toBe(true)
    expect(await until(() => !ui.screen().includes("another Rogue Scientist window or command\n") && !ui.screen().includes("needs you"), 6000)).toBe(true)
    const after = flat(ui.screen())
    expect(after.indexOf("Not stopped.")).toBeGreaterThan(after.indexOf("Not sent.")) // both lines are still there
    expect(after.indexOf("now ignores expired entries")).toBeGreaterThan(after.indexOf("Not stopped.")) // and stand where they were written: before the answer
    expect(messageBox(ui.screen())).toContain("and the tests too") // what was typed waited for this moment

    // one key sends it, here
    ui.write(ENTER)
    expect(await ui.shows("Here is what I found for and the tests too")).toBe(true)
    expect(await until(() => waiting().join() === "idle")).toBe(true)
    expect(messageBox(ui.screen())).not.toContain("and the tests too")
    ui.write(CTRL_Q)
    expect(await ui.exit()).toBe(0)
  }, 90_000)
})
