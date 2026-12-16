/**
 * End-to-end tests: the real application running in a pseudo-terminal, driven
 * with keystrokes, checked by reading the screen. Agents are the scripted
 * stand-ins and HOME is a throwaway fixture, so nothing real is contacted.
 */
import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { AGENTS_FOUND, buildFixtureHome } from "./fixture-home"

const root = join(import.meta.dir, "..")
type Step = Record<string, any>
const say = (text: string): Step[] => [{ type: text }, { key: "enter" }]
const leader = (...keys: string[]): Step[] => [{ key: "ctrl+g" }, ...keys.map(k => (k.length === 1 ? { type: k } : { key: k })), { wait: 250 }]
const done: Step[] = [{ wait: 400 }, { waitGone: "Working", timeout: 12000 }, { wait: 300 }]
/**
 * Answer the request on screen the way a person has to: it ignores keys for a moment after it appears, and it
 * does not take the keyboard from someone who was typing a moment ago (as these scripts were), so Tab goes to it.
 */
const ready = (heading = "Permission needed"): Step[] => [{ waitFor: heading, timeout: 15000 }, { wait: 750 }, { key: "tab", when: "Tab to answer" }, { waitFor: "Esc to type" }]
const answer = (key: string, heading?: string): Step[] => [...ready(heading), { type: key }]

function fixture() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-e2e-")))
  const { projects } = buildFixtureHome(home)
  return { home, cwd: projects.webshop!, env: { HOME: home, ROGUESCIENTIST_HOME: join(home, ".roguescientist"), ROGUESCIENTIST_SIM_STANDINS: "1", ROGUESCIENTIST_SIM_SPEED: "4", SHELL: "/bin/dash" } as Record<string, string> }
}
/** Run the app with a script; returns the text of each named capture. */
async function drive(fx: ReturnType<typeof fixture>, steps: Step[], size = "110x32"): Promise<Record<string, string>> {
  const out = mkdtempSync(join(tmpdir(), "roguescientist-e2e-out-"))
  const argv = ["bun", join(root, "tools/shot.ts"), "--size", size, "--out", out, "--cwd", fx.cwd, "--quiet", "--script", JSON.stringify(steps), ...Object.entries(fx.env).flatMap(([k, v]) => ["--env", `${k}=${v}`])]
  const p = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe" })
  const [err, code] = await Promise.all([new Response(p.stderr).text(), p.exited])
  if (code !== 0) throw new Error(`capture failed: ${err}`)
  const shots: Record<string, string> = {}
  for (const s of steps) if ("shot" in s) shots[s.shot] = readFileSync(join(out, `${s.shot}.txt`), "utf8")
  return shots
}
async function cli(fx: ReturnType<typeof fixture>, ...args: string[]) {
  const p = Bun.spawn(["bun", join(root, "src/main.tsx"), ...args], { cwd: fx.cwd, env: { ...process.env, ...fx.env } as any, stdin: "ignore", stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { stdout, stderr, code }
}
/** Move a list's cursor down to the row that starts with this text, however many rows are above it: scripts that count rows break when one is added. */
const downTo = (row: string, max = 45): Step[] => [...Array.from({ length: max }, () => ({ key: "down", unless: `▸ ${row}` })), { waitFor: `▸ ${row}` }]
const T = 60_000
/** A screen as running text: frame lines out, wrapped lines joined. For sentences that a dialog or a narrow pane breaks. */
const flat = (screen: string) => screen.replace(/[│╭╮╰╯─▌]/g, " ").replace(/\s+/g, " ")
/** The same for the right-hand pane of a screen split in two, whose rows would otherwise run into those of the left. */
const rightPane = (screen: string) => flat(screen.split("\n").map(l => l.slice(l.indexOf("│") + 1)).join("\n"))
/**
 * The rows of the pane whose frame has `has` in its upper edge, without the frame. Beside other panes a pane stands
 * in a frame of its own, so a row of the screen holds the rows of all of them. Undefined where no
 * frame has it: the pane is then one with a bar, in a window too narrow for frames.
 */
const framedRows = (screen: string, has: string): string[] | undefined => {
  const rows = screen.split("\n"), top = rows.find(l => l.includes(has) && /[╭│]/.test(l))
  if (!top) return undefined
  // its heading stands in the upper edge of its frame or, of a pane that floats over another, in a bar between its sides
  const at = top.indexOf(has), a = Math.max(top.lastIndexOf("╭", at), top.lastIndexOf("│", at)), ends = [top.indexOf("╮", at), top.indexOf("│", at)].filter(i => i >= 0)
  const b = ends.length ? Math.min(...ends) : -1
  return a < 0 || b < 0 ? undefined : rows.filter(l => l[a] === "│" && l[b] === "│").map(l => l.slice(a + 1, b).trim())
}

describe("interface end to end", () => {
  test("welcome, first conversation, permission and tool inspection", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, { wait: 400 }, { shot: "welcome" },
      ...say("edit the cache module"), ...ready(), { shot: "asking" },
      { type: "a" }, ...done, { shot: "allowed" },
    ])
    expect(s.welcome).toContain("S C I E N T I S T"); expect(s.welcome).toContain("What should we work on?")
    expect(s.welcome).toContain("Sim Claude"); expect(s.welcome).toContain("Add expiry to the cache module") // discovered history
    expect(s.asking).toContain("Permission needed"); expect(s.asking).toContain("Allow once"); expect(s.asking).toContain("1 needs you")
    expect(s.asking).toContain("+  const hit = store.get(key)")
    expect(s.allowed).toContain("Done."); expect(s.allowed).not.toContain("Permission needed"); expect(s.allowed).not.toContain("needs you")
  }, T)

  test("denying a permission leaves the tool denied", async () => {
    const s = await drive(fixture(), [{ waitFor: AGENTS_FOUND }, ...say("edit the cache module"), ...answer("d"), ...done, { shot: "denied" }])
    expect(s.denied).toContain("denied"); expect(s.denied).toContain("left the file unchanged")
  }, T)

  test("a request that arrives while you type never takes your keys; Enter alone decides nothing; always allow takes a second press and leaves a line", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("edit the cache module"),
      // still typing when the agent asks: every one of these letters used to be an answer
      { type: "sad dads add a salad as said", delay: 45 }, { waitFor: "Permission needed", timeout: 15000 }, { wait: 300 }, { shot: "typing" },
      { key: "enter" }, { wait: 300 }, { shot: "sent" },
      // the message is out and the keys are still: only now does the request take the keyboard
      { waitFor: "Esc to type", timeout: 6000 }, { shot: "ready" },
      { key: "enter" }, { wait: 250 }, { shot: "enter" },
      { type: "s" }, { waitFor: "Always allow, without asking again" }, { shot: "confirm" },
      { key: "esc" }, { waitFor: "Esc to type" }, { shot: "back" },
      { type: "s" }, { waitFor: "Always allow, without asking again" }, { type: "s" }, { waitFor: "Always allowed from here on", timeout: 10000 }, { shot: "allowed" }, ...done, { wait: 500 }, { shot: "granted" },
      { key: "ctrl+p" }, { type: "ask before" }, { wait: 300 }, { shot: "command" }, { key: "enter" }, { waitFor: "Nothing is always allowed any more" }, { shot: "takenback" },
    ])
    const composer = s.typing!.split("\n").find(l => l.includes("sad dads add a salad as said"))!
    expect(composer.startsWith("▌")).toBe(true) // in the message box, not lost and not acted on
    expect(s.typing).toContain("Permission needed"); expect(s.typing).toContain("Tab to answer"); expect(s.typing).not.toContain("denied")
    expect(s.sent).toContain("Permission needed"); expect(s.sent).toContain("Tab to answer")
    expect(s.ready).toContain("Answer the request above · Esc brings you back here"); expect(s.ready).not.toContain("Tab to answer")
    expect(s.enter).toContain("Permission needed"); expect(s.enter).toContain("A, S or D to answer")
    expect(s.confirm).toContain("Always allow, without asking again: every later edit request in this conversation?")
    expect(s.confirm).toContain("Yes, always allow"); expect(s.confirm).toContain("No, go back"); expect(s.confirm).not.toContain("Allow once")
    expect(s.back).toContain("Permission needed"); expect(s.back).toContain("Allow once"); expect(s.back).not.toContain("without asking again")
    // the line is read where it appears: by the time the queued message is answered, that answer and the turn's summary have moved it up
    expect(s.allowed).toContain("Always allowed from here on: every later edit request in this conversation.")
    expect(s.granted).not.toContain("Permission needed"); expect(s.granted).toContain("± Changed 1 file")
    expect(s.granted).toContain("sad dads add a salad as said") // the message typed meanwhile was sent once the turn ended
    expect(s.command).toContain("Ask before every action again"); expect(s.command).toContain("Takes back what you always allowed here: every later edit request")
    expect(s.takenback).toContain("Nothing is always allowed any more. Sim Claude was restarted so that it forgets what it was") // the agent was told too, so it starts afresh
  }, T)

  test("keys pressed in the first moment after a request appears are not an answer", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("edit the cache module"), ...answer("d"), ...done,
      { wait: 1700 }, // nobody is typing, so the next request takes the keyboard as it arrives
      { key: "ctrl+r" }, { waitFor: "Permission needed", timeout: 15000 }, { type: "dd", delay: 20 }, { wait: 150 }, { shot: "early" },
      { waitFor: "Esc to type" }, { type: "a" }, ...done, { shot: "allowed" },
    ])
    expect(s.early).toContain("Permission needed"); expect(s.early).toContain("Answer the request above")
    expect(s.allowed).toContain("Done."); expect(s.allowed).not.toContain("Permission needed")
    expect(s.allowed!.split("denied").length - 1).toBe(1) // only the first request was denied
  }, T)

  test("a click in the conversation leaves the keyboard with the message box", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("summarise the project"), ...done,
      // the work of a finished turn is not a row: a click on the reply opens it to its steps, and a click on a step opens that
      { clickText: "Here is what I found" }, { wait: 250 }, { clickText: "Read src/main.ts" }, { wait: 250 }, { type: "typed after a click" }, { wait: 200 }, { shot: "tool" },
      { clickText: "Next steps" }, { wait: 250 }, { type: " and after another" }, { wait: 200 }, { shot: "text" },
    ])
    expect(s.tool).toContain('import { start } from "./app"') // the click opened the tool call
    expect(s.tool!.split("\n").some(l => l.startsWith("▌ typed after a click"))).toBe(true)
    expect(s.text!.split("\n").some(l => l.startsWith("▌ typed after a click and after another"))).toBe(true)
  }, T)

  test("a shell in a terminal pane and an unsent message both survive a visit to another tab", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, { type: "an unsent thought" }, { wait: 150 },
      ...leader("p", "t"), { waitFor: "$ " }, { type: "MARK=kept-$$; echo first-$MARK" }, { key: "enter" }, { waitFor: "first-kept-" }, { shot: "before" },
      ...leader("t", "n"), { key: "enter" }, { wait: 500 }, { shot: "other" },
      ...leader("1"), { wait: 500 }, { type: "echo again-$MARK" }, { key: "enter" }, { waitFor: "again-kept-" }, { shot: "back" },
      ...leader("z"), { wait: 300 }, ...leader("z"), { wait: 300 }, { type: "echo zoomed-$MARK" }, { key: "enter" }, { waitFor: "zoomed-kept-" }, { shot: "zoomed" },
    ], "120x36")
    const pid = /first-kept-(\d+)/.exec(s.before!)![1]!
    expect(s.other).not.toContain("first-kept-")                    // really another tab
    expect(s.back).toContain(`first-kept-${pid}`)                   // what the shell had printed is drawn again
    expect(s.back).toContain(`again-kept-${pid}`)                   // and it is the same shell: same process, same variable
    expect(s.back).toContain("an unsent thought")                   // the message being written in the other pane is still there
    expect(s.zoomed).toContain(`zoomed-kept-${pid}`); expect(s.zoomed).toContain("an unsent thought")
  }, T)

  test("a request that arrives while the inbox is open does not slide under the cursor", async () => {
    const fx = fixture()
    fx.env.ROGUESCIENTIST_SIM_SPEED = "0.6"
    const s = await drive(fx, [
      { waitFor: AGENTS_FOUND }, ...say("edit the cache module"), { waitFor: "Permission needed", timeout: 20000 },
      ...leader("n"), { type: "edit the parser module" }, { key: "enter" }, { key: "f4" }, { waitFor: "1 open" }, { shot: "reading" },
      { waitFor: "2 open", timeout: 20000 }, { wait: 200 }, { shot: "arrived" },
      { type: "a" }, { waitFor: "1 open" }, { key: "esc" }, { waitFor: "Done.", timeout: 20000 }, { wait: 300 }, { shot: "answered" },
    ], "140x40")
    const rowOf = (screen: string, title: string) => screen.split("\n").find(l => l.includes("Permission") && l.includes(title)) ?? ""
    expect(rowOf(s.reading!, "edit the cache module")).toContain("▸")
    // the newer request is listed first, and the cursor went down with the one that was being read
    expect(rowOf(s.arrived!, "edit the cache module")).toContain("▸"); expect(rowOf(s.arrived!, "edit the parser module")).not.toContain("▸")
    // A answered that one: the cache conversation (left pane) went on and finished, the parser one (right pane) still asks
    const asking = s.answered!.split("\n").filter(l => l.includes("Permission needed"))
    expect(asking.length).toBe(1); expect(asking[0]!.indexOf("Permission needed")).toBeGreaterThan(60)
    const finished = s.answered!.split("\n").filter(l => l.includes("Done."))
    expect(finished.length).toBe(1); expect(finished[0]!.indexOf("Done.")).toBeLessThan(60)
  }, T)

  test("a prompt shows its text from the first character and keeps a refused answer; keys that arrive together act in order; one log per tab", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, { wait: 300 },
      ...leader("t", "n"), { waitFor: "Directory for the new tab" }, { shot: "prompt" },
      { key: "backspace", times: 30 }, { type: "/nope/missing" }, { key: "enter" }, { wait: 300 }, { shot: "refused" },
      { key: "esc" }, { wait: 200 },
      // the command key and its letter in one write, as a macro, tmux send-keys or a slow link delivers them
      { raw: "\u0007n" }, { wait: 400 }, { shot: "together" },
      ...leader("l"), { waitFor: "Activity log" }, { shot: "log" },
      { key: "f5" }, { waitGone: "Activity log" }, { shot: "closed" },
      { key: "f5" }, { waitFor: "Activity log" }, { key: "f5" }, { waitGone: "Activity log" }, { key: "f5" }, { waitFor: "Activity log" }, { shot: "again" },
    ], "120x36")
    expect(s.prompt).toContain("› ~/code/webshop")                                   // not "› ode/webshop"
    expect(s.refused).toContain("› /nope/missing"); expect(s.refused).toContain("No such directory: /nope/missing") // still open, nothing to retype
    expect(s.refused).toContain("Directory for the new tab")
    expect(s.together).toContain("2 panes"); expect(s.together).not.toContain("COMMAND") // the n was the command, and the mode is over
    expect(s.together!.split("\n").some(l => /▌\s*n\s/.test(l))).toBe(false)        // and it was not typed into a message
    expect(s.log).toContain("3 panes"); expect(s.closed).toContain("2 panes")
    expect(s.again).toContain("3 panes"); expect(s.again!.split("Activity log").length).toBe(2) // one log, however often the key is pressed
  }, T)

  test("the activity log reads a long event to its end, and Esc steps back out: the event, the filter, then the log", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("a long answer please"), { wait: 400 }, { waitGone: "Working", timeout: 20000 }, { wait: 300 },
      { key: "f5" }, { waitFor: "Activity log" }, { wait: 300 }, { shot: "log" },
      { key: "down" }, { wait: 100 }, { key: "enter" }, { waitFor: "close details" }, { shot: "opened" },
      { key: "pgdn", times: 5 }, { wait: 300 }, { shot: "end" },
      { key: "esc" }, { waitGone: "close details" }, { shot: "shut" },
      { type: "turn" }, { waitFor: "Esc clear filter" }, { shot: "filtered" },
      { key: "esc" }, { waitFor: "Esc close" }, { shot: "cleared" },
      { key: "esc" }, { waitGone: "Activity log" }, { shot: "gone" },
    ], "120x36")
    const log = (screen: string) => framedRows(screen, "Activity log") ?? screen.split("\n").filter(l => l.includes("│")).map(l => l.slice(l.indexOf("│") + 1, l.lastIndexOf("│")).trim())
    expect(log(s.log!).filter(Boolean).at(-1)).toContain("⏎ details · Esc close")
    expect(log(s.log!).some(l => /agent\s+message\s+Section 1 Paragraph 1/.test(l))).toBe(true) // what the agent wrote, without its ### and line breaks
    expect(s.opened).toContain("### Section 1"); expect(s.opened).toMatch(/lines 1 to \d+ of \d+ · PgUp PgDn to read the rest/); expect(s.opened).toContain("Esc back")
    const total = Number(/lines 1 to \d+ of (\d+)/.exec(s.opened!)![1])
    expect(s.end).toContain(`of ${total} · PgUp PgDn`); expect(s.end).toMatch(new RegExp(`lines \\d+ to ${total} of ${total}`)) // the last line can be reached
    expect(log(s.end!).some(l => /message\s+Section 1/.test(l))).toBe(true)                    // and the page keys read the event; they did not move the selection
    expect(s.shut).toContain("Activity log"); expect(s.shut).not.toContain("### Section 1")
    expect(log(s.filtered!).filter(l => /^\d\d:\d\d:\d\d /.test(l)).length).toBe(1); expect(s.filtered).toContain("1 event ·")
    expect(log(s.cleared!).filter(l => /^\d\d:\d\d:\d\d /.test(l)).length).toBeGreaterThan(3)
    expect(s.gone).not.toContain("Activity log"); expect(s.gone).not.toContain("2 panes"); expect(s.gone).toContain("Reply…") // closed, and the conversation has the keyboard again
  }, T)

  test("search in a conversation counts every place the text occurs and goes to each, however far up it is", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("a long answer please"), { wait: 400 }, { waitGone: "Working", timeout: 20000 }, { wait: 300 },
      { key: "ctrl+f" }, { wait: 200 }, { type: "Section 3" }, { waitFor: "11 of 11" }, { wait: 300 }, { shot: "typed" },
      { key: "enter", times: 10 }, { waitFor: "1 of 11" }, { wait: 500 }, { shot: "first" },
      { key: "down" }, { waitFor: "2 of 11" }, { wait: 500 }, { shot: "second" },
      { key: "backspace", times: 9 }, { type: "zzz" }, { waitFor: "No matches" }, { shot: "none" },
      { key: "esc" }, { wait: 300 }, { shot: "closed" },
    ], "120x36")
    const has = (screen: string, heading: string) => screen.split("\n").some(l => l.replace(/[│▌]/g, " ").trim() === heading)
    // forty sections, eleven of which start "Section 3": the newest is the one in view, and the bar says which of how many
    expect(has(s.typed!, "Section 39")).toBe(true); expect(s.typed).toContain("11 of 11 · ⏎ earlier · ↓ later · Esc close")
    expect(has(s.first!, "Section 3")).toBe(true); expect(has(s.first!, "Section 39")).toBe(false) // ten steps back: the view went up to it
    expect(has(s.second!, "Section 30")).toBe(true)
    expect(s.none).toContain("No matches · Esc close"); expect(s.none).not.toContain("earlier")
    expect(s.closed).not.toContain("⌕"); expect(s.closed).toContain("Reply…")
  }, T)

  test("a conversation that is scrolled up says there is more below, and which key goes there", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("a long answer please"), { wait: 400 }, { waitGone: "Working", timeout: 20000 }, { wait: 300 }, { shot: "end" },
      { key: "pgup" }, { key: "pgup" }, { waitFor: "more below" }, { wait: 200 }, { shot: "up" },
      { type: "x" }, { waitFor: "more below · PgDn" }, { shot: "typing" },
      { key: "backspace" }, { waitFor: "End to jump" }, { key: "end" }, { waitGone: "more below" }, { wait: 200 }, { shot: "back" },
    ])
    const has = (screen: string, heading: string) => screen.split("\n").some(l => l.trim() === heading)
    expect(s.end).not.toContain("more below"); expect(has(s.end!, "Section 40")).toBe(true); expect(s.end).toContain("context")
    expect(s.up).toContain("↓ more below · End to jump"); expect(has(s.up!, "Section 40")).toBe(false)
    expect(s.up).not.toContain("200k context") // it stands where the token count was: where the reader is matters more than that
    // End is the message box's key while a message is being written, so the cue names the key that still scrolls
    expect(s.typing).toContain("↓ more below · PgDn"); expect(s.typing).not.toContain("End to jump")
    expect(s.back).not.toContain("more below"); expect(has(s.back!, "Section 40")).toBe(true); expect(s.back).toContain("200k context")
  }, T)

  test("a handoff summary opens at its first line in a box as tall as the pane allows, and PgDn reads to its end", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("a long answer please"), { wait: 400 }, { waitGone: "Working", timeout: 20000 }, { wait: 300 },
      { key: "ctrl+p" }, { wait: 300 }, { type: "hand off" }, { waitFor: "Hand off context to another agent" }, { key: "enter" }, { waitFor: "Hand off this conversation to" },
      { key: "down" }, { wait: 200 }, { key: "enter" }, { waitFor: "Context handed off from" }, { wait: 600 }, { shot: "opened" },
      { key: "pgdn" }, { wait: 400 }, { shot: "next" },
      ...Array.from({ length: 40 }, () => ({ key: "pgdn", unless: "Continue from here." })), { waitFor: "Continue from here." }, { wait: 300 }, { shot: "last" },
    ])
    const place = (screen: string) => { const m = /(\d+) to (\d+) of (\d+)/.exec(screen); return m ? m.slice(1).map(Number) : [] }
    const [a, b, n] = place(s.opened!)
    expect(rightPane(s.opened!)).toContain("Context handed off from a Sim Claude conversation") // its first line, not its last
    expect(s.opened).not.toContain("Continue from here.")
    expect(a).toBe(1); expect(b! - a! + 1).toBeGreaterThanOrEqual(15); expect(n!).toBeGreaterThan(b!) // well over the usual eight rows
    expect(s.opened).toContain("PgUp PgDn") // and how to read on is said next to how much there is
    expect(s.opened).not.toContain("Recent") // the rows went to the summary
    expect(place(s.next!)).toEqual([b!, 2 * b! - 1, n!]) // a page on, with the last row read still in sight
    expect(place(s.last!)[1]).toBe(n!); expect(s.last).toContain("Continue from here.")
  }, T)

  test("the list says how every conversation stands and whose project it is, the agent picker leads to collaboration, and one command stops every agent", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("slow task one"), { waitFor: "Working", timeout: 10000 },
      ...leader("n"), { wait: 300 }, ...say("edit the config file"), { waitFor: "Permission needed", timeout: 20000 }, { wait: 300 },
      { key: "f2" }, { waitFor: "Conversations" }, { wait: 900 }, { shot: "list" }, { key: "esc" }, { wait: 250 },
      { key: "f3" }, { waitFor: "Agent and model" }, { wait: 200 }, { shot: "picker" }, { type: "collab" }, { wait: 300 }, { shot: "found" },
      { key: "enter" }, { waitFor: "Pattern" }, { shot: "form" }, { key: "esc" }, { wait: 250 },
      { key: "ctrl+p" }, { wait: 250 }, { type: "stop every" }, { wait: 300 }, { shot: "command" }, { key: "enter" }, { waitFor: "Stop all 2 agents?" }, { shot: "ask" },
      { type: "y" }, { waitFor: "Stopped 2 agents" }, { waitGone: "Working", timeout: 10000 }, { wait: 600 }, { shot: "stopped" },
      { key: "f2" }, { waitFor: "Conversations" }, { wait: 700 }, { shot: "after" },
    ], "150x40")
    /** The list's part of the row a conversation is on. */
    const row = (screen: string, title: string) => screen.split("\n").map(l => l.split("│")[1] ?? "").find(part => part.includes(title)) ?? ""
    // the mark of how it stands has its own column beside the cursor, and the project has one too
    expect(row(s.list!, "edit the config file")).toContain("▸ ● edit the config file"); expect(row(s.list!, "slow task one")).toContain("◐ slow task one")
    expect(row(s.list!, "edit the config file")).toContain("webshop"); expect(row(s.list!, "Set up CI for the data pipeline")).toContain("data-pipeline")
    expect(row(s.list!, "Set up CI for the data pipeline")).not.toMatch(/[●◐✗✓·] +Set up CI/) // another tool's history: nothing is claimed about it
    expect(s.list).toContain("● Waiting for you")
    // the picker says what the conversation runs on, and its last row is several agents at once
    expect(s.picker).toContain("this conversation: Sim Claude · sim-1"); expect(s.picker).toContain("COLLABORATION")
    expect(s.found).toContain("▸ Several agents on one task…"); expect(s.found).toContain("⏎ set it up")
    expect(s.form).toContain("Implement, then review"); expect(s.form).toContain("Implementer"); expect(s.form).toContain("⏎ start")
    // stopping every agent asks first, names them, and leaves both conversations at rest with what they did
    expect(s.command).toContain("▸ Stop every running agent (2)")
    expect(s.ask).toContain('"slow task one", "edit the config file" will be stopped where they'); expect(s.ask).toContain("Keep running"); expect(s.ask).toContain("Stop them all")
    expect(s.stopped).not.toContain("needs you"); expect(s.stopped).not.toContain("running"); expect(s.stopped).not.toContain("Permission needed")
    expect(s.stopped!.match(/◆ Cancelled/g)?.length).toBe(2); expect(s.stopped).toContain("of the slow task."); expect(s.stopped).toContain("I'll update the cache module.") // what was written stays
    expect(row(s.after!, "edit the config file")).toContain("· edit the config file"); expect(row(s.after!, "slow task one")).toContain("· slow task one")
  }, T)

  test("among several panes the one with the keyboard is marked by a shape, not only by a colour", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, { wait: 300 }, { shot: "one" },
      ...leader("p", "r"), { waitFor: "2 panes" }, { wait: 300 }, { shot: "two" },
      ...leader("left"), { wait: 300 }, { shot: "left" },
    ], "100x32")
    // At 100 columns two panes are too narrow for frames and have bars: this holds the two shapes there. In a frame
    // (52 columns or more) the pane with the keyboard has a lighter edge and no shape, and its reply field no bar
    //: that is a colour only, said in docs/known-issues.md.
    /** The two halves of a row of the split screen. */
    const halves = (screen: string, has: string) => { const row = screen.split("\n").find(l => l.includes("│") && l.includes(has)) ?? ""; const at = row.indexOf("│"); return [row.slice(0, at), row.slice(at + 1)] }
    // one pane: there is nothing to tell apart, so nothing is added
    expect(s.one!.split("\n")[1]).not.toContain("▌")
    // two panes: a bar stands before the title of the one with the keyboard and before no other,
    // and its message box has the thick bar where the other has a thin one
    let [l, r] = halves(s.two!, "New conversation")
    expect(r!.startsWith("▌+ New conversation")).toBe(true); expect(l).not.toContain("▌")
    ;[l, r] = halves(s.two!, "What should we work on?")
    expect(r).toContain("▌ What should we work on?"); expect(l).toContain("▏ What should we work on?"); expect(l).not.toContain("▌")
    // the keyboard moves to the left pane, and so do both marks
    ;[l, r] = halves(s.left!, "New conversation")
    expect(l!.startsWith("▌+ New conversation")).toBe(true); expect(r).not.toContain("▌")
    ;[l, r] = halves(s.left!, "What should we work on?")
    expect(l).toContain("▌ What should we work on?"); expect(r).toContain("▏ What should we work on?")
  }, T)

  test("a line that confirms the last command goes when the next one begins, and a refusal stays to be read", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...leader("p", "a"), ...leader("w"), { waitFor: "Floating panes hidden" }, { shot: "hidden" },
      { key: "ctrl+g" }, { wait: 250 }, { shot: "menu" }, { type: "w" }, { wait: 300 }, { shot: "shown" },
      ...leader("w"), { waitFor: "Floating panes hidden" }, { key: "f5" }, { waitFor: "Activity log" }, { wait: 200 }, { shot: "log" },
      ...leader("t", "n"), { key: "enter" }, { wait: 300 }, ...leader("t", "x"), { waitFor: "Tab closed" }, { shot: "closed" },
      ...leader("t", "u"), { wait: 300 }, { shot: "reopened" },
      // more panes side by side than this width holds: a split is refused, with what to do
      ...Array.from({ length: 8 }, () => leader("p", "r")).flat(), { waitFor: "No room" }, { shot: "refused" },
      { key: "ctrl+g" }, { wait: 250 }, { shot: "refusedMenu" }, { key: "esc" },
    ])
    expect(s.hidden).toContain("Floating panes hidden · Ctrl+G w shows them")
    expect(s.menu).toContain("floating panes"); expect(s.menu).not.toContain("Floating panes hidden") // the menu is open: the line about the last command is gone
    expect(s.shown).not.toContain("Floating panes hidden"); expect(s.shown!.match(/New conversation/g)!.length).toBeGreaterThan(1) // and the pane is back
    expect(s.closed).toContain("Tab closed · Ctrl+G t u reopens it")
    expect(s.reopened).toContain("Reopened tab"); expect(s.reopened).not.toContain("Tab closed")
    // a key that opens something begins a command as well: the log comes up as a floating pane, under no line saying such panes are hidden
    expect(s.log).toContain("Activity log"); expect(s.log).not.toContain("Floating panes hidden")
    const refusal = "No room for a pane to the right. Close a pane or make the terminal larger."
    expect(flat(s.refused!)).toContain(refusal); expect(flat(s.refusedMenu!)).toContain(refusal) // a reason is not taken away by the next key
  }, T)

  test("with no agent installed, Enter says what to do instead of doing nothing, and so does the model picker", async () => {
    const fx = fixture()
    fx.env.ROGUESCIENTIST_SIM_STANDINS = "0"; fx.env.ROGUESCIENTIST_PROVIDERS = "none" // no provider is loaded at all, so nothing real can be found or started
    const s = await drive(fx, [
      { waitFor: "Connect a provider" }, { wait: 300 }, { shot: "home" },
      { type: "fix the tests" }, { key: "enter" }, { waitFor: "Choose a model provider" }, { shot: "enter" },
      { key: "f3" }, { waitFor: "No model providers available" }, { shot: "models" },
      { type: "zz" }, { waitFor: "Nothing matches" }, { shot: "query" },
    ])
    expect(s.home).toContain("Connect a provider or add a model endpoint in settings."); expect(s.home).not.toContain("Type above to start")
    expect(flat(s.enter!)).toContain("Choose a model provider with F3, or press Ctrl+G then e to add a model endpoint in settings.")
    expect(s.enter).toContain("fix the tests") // and what was typed is still there
    expect(flat(s.models!)).toContain('No model providers available. Press Ctrl+G then e and choose "Add a model endpoint…".')
    expect(s.query).toContain('Nothing matches "zz".')
    // on a terminal too narrow for the sentence it is not cut where it says what to do: it stands whole above the bar
    const small = await drive(fx, [{ waitFor: "Connect a provider" }, { wait: 300 }, { type: "fix the tests" }, { key: "enter" }, { waitFor: "Choose a model provider" }, { wait: 200 }, { shot: "enter" }], "80x24")
    expect(flat(small.enter!)).toContain("Choose a model provider with F3, or press Ctrl+G then e to add a model endpoint in settings.")
    expect(small.enter).toContain("F1 help") // and the bar under it still shows the way to help
  }, T)

  test("the model picker says which model this pane uses and where new conversations start, and Ctrl+D moves that mark", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, { wait: 300 }, { key: "f3" }, { waitFor: "Agent and model" }, { wait: 300 }, { shot: "picker" },
      { key: "down" }, { key: "down" }, { wait: 200 }, { key: "ctrl+d" }, { waitFor: "New conversations now start with" }, { shot: "moved" },
      { key: "esc" }, { wait: 300 }, { shot: "home" },
    ], "120x36")
    const row = (screen: string, name: string) => screen.split("\n").find(l => l.includes(name) && l.includes("│")) ?? ""
    expect(row(s.picker!, "Sim Claude · sim-large")).toContain("● this pane · ★ new conversations · agent's default")
    expect(row(s.picker!, "Sim Codex · sim-coder")).toContain("agent's default"); expect(row(s.picker!, "Sim Codex · sim-coder")).not.toContain("★")
    // in words, not internal names, and each ability whole on its row
    expect(s.picker).toContain("✓ can be continued later  ·  ✓ can be stopped  ·  ✓ asks before edits"); expect(s.picker).toContain("✓ reports tokens  ·  ✓ can change model mid-conversation")
    expect(s.picker).toContain("Ctrl+D use for new conversations")
    expect(row(s.moved!, "Sim Codex · sim-coder")).toContain("★ new conversations"); expect(row(s.moved!, "Sim Claude · sim-large")).not.toContain("★")
    expect(s.moved).toContain("New conversations now start with Sim Codex · sim-coder")
    expect(s.home).toContain("Sim Codex · sim-coder") // the new pane under it starts there too
  }, T)

  test("settings: what a choice means is readable where it is made, and a refused answer stays in its prompt with the reason", async () => {
    const fx = fixture()
    const s = await drive(fx, [
      { waitFor: AGENTS_FOUND }, ...leader("e"), { waitFor: "Settings" }, { wait: 300 },
      ...downTo("Permission mode"), { wait: 200 }, { shot: "mode" }, { key: "right" }, { waitFor: "‹ accept-edits ›" }, { wait: 200 }, { shot: "mode2" }, { key: "left" }, { waitFor: "‹ ask ›" },
      ...downTo("Agents running at once"), { key: "enter" }, { waitFor: "Agents allowed to run a turn at the same time" }, { key: "backspace", times: 4 }, { type: "lots" }, { key: "enter" }, { waitFor: "Enter a whole number" }, { shot: "refused" },
      { key: "backspace", times: 4 }, { type: "2" }, { key: "enter" }, { waitGone: "Enter a whole number" }, { wait: 300 }, { shot: "saved" },
      ...downTo("Commands"), { wait: 200 }, { shot: "keyrow" }, { key: "enter" }, { waitFor: "Key for the command list" }, { key: "backspace", times: 10 }, { type: "ctrl+g" }, { key: "enter" }, { waitFor: "already the key for" }, { shot: "taken" },
      { key: "backspace", times: 10 }, { type: "nonsense" }, { key: "enter" }, { waitFor: "is not a key chord" }, { shot: "nonsense" },
    ], "120x40")
    // the explanation is whole, and leads with the choice that is in force
    expect(flat(s.mode!)).toContain("ask: you confirm every edit and command. Other choices: allow-all (agents edit and run commands without asking); accept-edits (file edits are allowed without asking, commands still ask); read-only (agents may only read).")
    expect(flat(s.mode2!)).toContain("accept-edits: file edits are allowed without asking, commands still ask. Other choices: allow-all (")
    expect(s.mode).toContain("← → change · Esc close"); expect(s.mode).not.toContain("⏎ change") // the footer offers what this row takes
    expect(s.refused).toContain("› lots"); expect(s.refused).toContain("Enter a whole number, 0 or more.")
    expect(s.saved!.split("\n").find(l => l.includes("Agents running at once"))).toMatch(/Agents running at once\s+2\b/)
    expect(readFileSync(join(fx.home, ".roguescientist", "config.yaml"), "utf8")).toMatch(/max_concurrent_agents: 2/)
    expect(flat(s.keyrow!)).toContain("In the config file: keys.palette"); expect(s.keyrow).toContain("⏎ change · Esc close")
    expect(flat(s.taken!)).toContain("Ctrl+G is already the key for the menu."); expect(s.taken).toContain("› ctrl+g")
    expect(flat(s.nonsense!)).toContain('"nonsense" is not a key chord. Use forms like ctrl+g, f2, alt+x.') // the words the config file check uses
    expect(readFileSync(join(fx.home, ".roguescientist", "config.yaml"), "utf8")).not.toContain("palette") // neither refused answer was written
  }, T)

  test("settings: a custom endpoint gets the name that was typed, a wrong address is refused in place, and the cursor lands on what was added", async () => {
    const fx = fixture()
    // only a provider called "zz" may be loaded: no installed agent can be found, and the endpoint added here points at a closed local port
    fx.env.ROGUESCIENTIST_SIM_STANDINS = "0"; fx.env.ROGUESCIENTIST_PROVIDERS = "zz"
    const s = await drive(fx, [
      { waitFor: "Connect a provider" }, ...leader("e"), { waitFor: "Settings" }, { wait: 300 },
      ...downTo("Add a model endpoint…"), { key: "enter" }, { waitFor: "add endpoint" }, { wait: 200 }, { shot: "presets" },
      ...downTo("Custom address…"), { key: "enter" }, { waitFor: "Base URL" }, { type: "localhost" }, { key: "enter" }, { waitFor: "has to start with" }, { shot: "badurl" },
      { key: "backspace", times: 9 }, { type: "http://127.0.0.1:1/v1" }, { key: "enter" }, { waitFor: "Short name for this endpoint" }, { wait: 200 }, { shot: "name" },
      { type: "zz" }, { wait: 200 }, { shot: "typed" }, { key: "enter" }, { waitFor: "▸ zz" }, { wait: 300 }, { shot: "added" },
      // a second one: the name is taken, and then Enter on the empty field takes the name suggested from the address
      ...downTo("Add a model endpoint…"), { key: "enter" }, { waitFor: "add endpoint" }, ...downTo("Custom address…"), { key: "enter" }, { waitFor: "Base URL" },
      { type: "http://127.0.0.1:1/v2" }, { key: "enter" }, { waitFor: "Short name for this endpoint" }, { type: "ZZ" }, { key: "enter" }, { waitFor: "There is already" }, { shot: "taken" },
      { key: "backspace", times: 2 }, { key: "enter" }, { waitFor: "127-0-0-1-1 added" }, { shot: "suggested" },
    ], "120x40")
    expect(s.presets).toMatch(/Google Gemini\s+key from \$GEMINI_API_KEY  ·  https:/) // the variable to set is first, where a narrow window does not cut it
    expect(s.badurl).toContain("› localhost"); expect(flat(s.badurl!)).toContain("It has to start with http:// or https://.")
    // the second question starts empty: what is typed is the name, not the address with letters after it
    expect(s.name).not.toContain("› http"); expect(s.name).toContain("127-0-0-1-1 (Enter alone uses this name)"); expect(s.typed).toContain("› zz"); expect(s.typed).not.toContain("v1zz")
    expect(s.added!.split("\n").find(l => l.includes("▸ zz"))).toBeDefined(); expect(s.added).toContain("⏎ remove") // on the new row, which can be taken out again
    expect(flat(s.taken!)).toContain('There is already an agent or endpoint called "zz". Choose another name.')
    const config = readFileSync(join(fx.home, ".roguescientist", "config.yaml"), "utf8")
    expect(config).toMatch(/zz:\s*\n\s+name: zz\s*\n\s+base_url: http:\/\/127\.0\.0\.1:1\/v1/)
    expect(config).toMatch(/127-0-0-1-1:\s*\n\s+name: 127-0-0-1-1\s*\n\s+base_url: http:\/\/127\.0\.0\.1:1\/v2/)
  }, T)

  test("quitting while an agent works or a message is unsent asks first; the same key again, or Y, quits", async () => {
    const fx = fixture()
    fx.env.ROGUESCIENTIST_SIM_SPEED = "1"
    const s = await drive(fx, [
      { waitFor: AGENTS_FOUND }, ...say("slow please"), { waitFor: "Working" }, { type: "half a thought" }, { wait: 200 },
      { key: "ctrl+q" }, { waitFor: "Quit Rogue Scientist?" }, { shot: "asked" },
      { key: "enter" }, { wait: 300 }, { shot: "stayed" },                             // Cancel is the choice Enter takes
      { key: "ctrl+c" }, { waitGone: "Working" }, { key: "backspace", times: 20 }, { wait: 200 },
      { key: "ctrl+q" }, { waitExit: 5000 },                                           // nothing to lose now: no question
    ])
    const asked = flat(s.asked!)
    expect(asked).toContain("1 agent is still working and will be stopped, and 1 unsent message will be lost.")
    expect(asked).toContain("Its conversation is saved up to this point."); expect(asked).toContain("Cancel"); expect(asked).toContain("Quit")
    expect(s.stayed).not.toContain("Quit Rogue Scientist?"); expect(s.stayed).toContain("half a thought"); expect(s.stayed).toContain("Working")
    const again = await drive(fx, [{ waitFor: "What should we work on?" }, ...say("slow please"), { waitFor: "Working" }, { key: "ctrl+q" }, { waitFor: "Quit Rogue Scientist?" }, { key: "ctrl+q" }, { waitExit: 5000 }])
    expect(again).toEqual({})
  }, T)

  test("more panes than fit and a terminal shrunk to almost nothing never take the interface down, and it still quits", async () => {
    const fx = fixture()
    const split = (key: string, times: number): Step[] => Array.from({ length: times }, () => leader("p", key)).flat()
    const s = await drive(fx, [
      { waitFor: AGENTS_FOUND }, ...split("r", 9), { shot: "right" }, ...split("d", 9), { shot: "down" },
      { resize: [20, 6] }, { wait: 300 }, { shot: "tiny" }, { resize: [3, 3] }, { wait: 300 }, { shot: "minute" },
      { resize: [120, 36] }, { wait: 400 }, { shot: "back" }, { key: "ctrl+q" }, { waitExit: 5000 },
    ], "120x36")
    for (const [name, screen] of Object.entries(s)) {
      expect([name, /Error|Invalid (width|height)|could not be drawn|stopped drawing|\bat [\w.]+ \(/.exec(screen)?.[0]]).toEqual([name, undefined])
    }
    expect(s.back).toContain("webshop"); expect(s.back).toContain("New conver"); expect(s.back).toContain("Ctrl+G menu")
    // the layout that used to kill the interface was saved: a launch that restores it must come up as well, and quit
    const restored = await drive({ ...fx, env: { ...fx.env, ROGUESCIENTIST_STARTUP: "restore" } }, [{ wait: 1500 }, { shot: "restored" }, { key: "ctrl+q" }, { waitExit: 5000 }], "120x36")
    expect(/Error|Invalid (width|height)|could not be drawn|stopped drawing/.exec(restored.restored!)?.[0]).toBeUndefined()
    expect(restored.restored).toContain("webshop"); expect(restored.restored).toContain("New conver")
  }, T)

  test("the git diff pane lists every changed file under its name, and the files git does not track", async () => {
    const fx = fixture()
    const env = { ...process.env, HOME: fx.home, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "T", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.com" }
    const git = (...args: string[]) => { const r = Bun.spawnSync(["git", ...args], { cwd: fx.cwd, env }); if (r.exitCode !== 0) throw new Error(r.stderr.toString()) }
    git("init", "-q"); git("add", "-A"); git("commit", "-q", "-m", "first")
    writeFileSync(join(fx.cwd, "README.md"), readFileSync(join(fx.cwd, "README.md"), "utf8").replace("Sample project", "A sample project"))
    writeFileSync(join(fx.cwd, "src/cache.ts"), readFileSync(join(fx.cwd, "src/cache.ts"), "utf8").replace("ttlSeconds = 300", "ttlSeconds = 600") + "export const size = () => store.size\n")
    writeFileSync(join(fx.cwd, "src/zeta.ts"), "export const zeta = 1\n"); writeFileSync(join(fx.cwd, "notes.md"), "scratch\n")
    const s = await drive(fx, [{ waitFor: AGENTS_FOUND }, ...leader("p", "g"), { waitFor: "R refresh" }, { waitFor: "README.md" }, { wait: 400 }, { shot: "diff" }, { key: "end" }, { wait: 300 }, { shot: "end" }], "120x36")
    expect(s.diff).toMatch(/README\.md\s+\+1 −1/); expect(s.diff).toMatch(/src\/cache\.ts\s+\+2 −1/)  // both files, each named, with its own counts
    expect(s.diff).toContain("A sample project"); expect(s.diff).toContain("ttlSeconds = 600")
    expect(s.diff).toContain("2 files · +3 −2 · 2 untracked")
    expect(s.end).toContain("Untracked (2)"); expect(s.end).toContain("notes.md"); expect(s.end).toContain("src/zeta.ts")
    expect(s.end).toContain("export const size")
  }, T)

  test("cancel, failure with retry hint, and the inbox", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("slow work please"), { wait: 500 }, { shot: "running" }, { key: "ctrl+c" }, ...done, { shot: "cancelled" },
      ...say("this will fail"), ...done, { shot: "failed" }, { key: "f4" }, { wait: 300 }, { shot: "inbox" },
    ])
    expect(s.running).toMatch(/Working \d+s/); expect(s.running).toContain("Ctrl+C to stop")
    expect(s.cancelled).not.toMatch(/Working \d+s/)
    expect(s.failed).toContain("Simulated provider failure"); expect(s.failed).toContain("Ctrl+R to retry")
    expect(s.inbox).toContain("Inbox"); expect(s.inbox).toContain("Failed"); expect(s.inbox).toContain("Simulated provider failure")
  }, T)

  test("a message queued behind a turn that is then stopped comes back to the message box, in front of what was being typed, and one Enter sends it", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("slow task please"), { waitFor: "Working", timeout: 10000 }, { wait: 300 },
      ...say("and then add a test for the retry"), { waitFor: "1 queued" }, { shot: "queued" },
      { type: "half a thought" }, { wait: 200 }, { key: "ctrl+c" }, { waitFor: "Not sent, because the turn was stopped" }, { wait: 500 }, { shot: "stopped" },
      { key: "enter" }, { waitFor: "Here is what I found for", timeout: 15000 }, ...done, { shot: "sent" },
    ])
    /** The rows of the message box: the last run of rows that carry its bar (a message in the conversation carries one too). */
    const box = (screen: string) => {
      const rows = screen.split("\n"), end = rows.findLastIndex(l => l.startsWith("▌"))
      let start = end
      while (start > 0 && rows[start - 1]!.startsWith("▌")) start--
      return rows.slice(start, end + 1).map(l => l.slice(1).trim())
    }
    expect(s.queued).toContain("Queued for when this turn ends: and then add a test for the retry")
    expect(flat(s.stopped!)).toContain("Not sent, because the turn was stopped. Send it again if you still want it: and then add a test for the retry")
    expect(s.stopped).not.toMatch(/Working \d+s/)
    // neither is lost: the message that was queued first, then what was being written when the turn was stopped
    expect(box(s.stopped!).slice(0, 3)).toEqual(["and then add a test for the retry", "", "half a thought"])
    expect(flat(s.sent!)).toContain("You and then add a test for the retry half a thought") // sent as one message, both parts in it, headed "You" with no time of day
    expect(s.sent).toContain("Here is what I found for and then add a test for the retry.")
    expect(box(s.sent!)[0]).toBe("Reply…")
  }, T)

  test("the inbox groups what needs you, what runs and what was dealt with; a request too long to read there is not allowed there", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("this will fail"), ...done, { key: "ctrl+r" }, ...done,
      ...leader("n"), ...say("edit the cache module"), { waitFor: "Permission needed", timeout: 15000 },
      ...leader("n"), ...say("deploy every service"), { waitFor: "Build and publish the release", timeout: 15000 },
      ...leader("n"), ...say("slow work please"), { wait: 600 },
      { key: "f4" }, { waitFor: "2 open" }, { wait: 300 }, { shot: "inbox" },
      { type: "a" }, { waitFor: "longer than fits here" }, { shot: "refused" },
      { key: "down" }, { wait: 200 }, { shot: "second" }, { type: "a" }, { waitFor: "1 open" }, { wait: 200 }, { shot: "allowed" },
    ], "140x40")
    const lines = (screen: string) => screen.split("\n")
    const row = (screen: string, ...words: string[]) => lines(screen).find(l => words.every(w => l.includes(w))) ?? ""
    const heads = lines(s.inbox!).map(l => /(Needs you|Working|Earlier)\s+\d+\s*│/.exec(l)?.[0].replace(/\s+/g, " ").replace(" │", "")).filter(Boolean)
    expect(heads).toEqual(["Needs you 2", "Working 1", "Earlier 1"])
    // two failures of one conversation are one row, which says what went wrong
    expect(lines(s.inbox!).filter(l => l.includes("Failed") && l.includes("this will fail") && l.includes("times")).length).toBe(1)
    expect(row(s.inbox!, "Failed", "2 times")).toContain("Simulated provider failure")
    expect(row(s.inbox!, "Working", "slow work please")).not.toBe("")
    // the newest request is under the cursor: 40 lines of command do not fit, so it says so and offers no way to allow it from here
    expect(row(s.inbox!, "▸", "Permission")).toContain("deploy every service")
    expect(s.inbox).toMatch(/… \d+ more lines · ⏎ to read all of it in the conversation/); expect(s.inbox).not.toContain("A allow once"); expect(s.inbox).toContain("D deny")
    expect(s.refused).toContain("2 open"); expect(row(s.refused!, "▸", "Permission")).toContain("deploy every service") // A changed nothing
    // the edit fits: its added and removed lines are there to read, and A allows it
    expect(s.second).toContain("+  const hit = store.get(key)"); expect(s.second).toContain("-  return store.get(key)"); expect(s.second).toContain("A allow once")
    expect(s.allowed).toContain("1 open"); expect(row(s.allowed!, "▸", "Permission")).toContain("deploy every service")
  }, T)

  test("splits, focus, maximize and close keep every conversation", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("alpha conversation"), ...done, ...leader("p", "r"), ...say("beta conversation"), ...done,
      ...leader("p", "d"), ...say("gamma conversation"), ...done, { shot: "three" },
      ...leader("z"), { shot: "zoomed" }, ...leader("z"), ...leader("x"), { shot: "closed" }, { key: "f2" }, { wait: 600 }, { type: "gamma" }, { wait: 400 }, { shot: "browser" },
    ])
    for (const name of ["alpha conversation", "beta conversation", "gamma conversation"]) expect(s.three).toContain(name)
    expect(s.three).toContain("3 panes")
    expect(s.zoomed).toContain("maximized"); expect(s.zoomed).not.toContain("alpha conversation")
    expect(s.closed).toContain("2 panes"); expect(s.closed).not.toContain("gamma conversation")
    expect(s.browser).toContain("gamma conversation") // closing the pane did not delete the conversation
  }, T)

  test("tabs and background completion reach the attention summary", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...leader("t", "n"), { wait: 200 }, { key: "enter" }, { wait: 300 }, ...say("summarise in the background"), { wait: 40 }, { key: "ctrl+g" }, { type: "1" },
      { waitFor: "1 done", timeout: 15000 }, { shot: "notified" }, { key: "f4" }, { wait: 200 }, { key: "enter" }, { wait: 400 }, { shot: "jumped" },
    ])
    expect(s.notified).toContain("✓ 1 done"); expect(s.notified).toContain("What should we work on?")
    expect(s.jumped).toContain("Here is what I found"); expect(s.jumped).not.toContain("1 done")
  }, T)

  test("a discovered native session opens with its history and can be continued", async () => {
    const s = await drive(fixture(), [
      { waitFor: "Recent" }, { key: "f2" }, { wait: 700 }, { type: "expiry" }, { wait: 500 }, { shot: "found" }, { key: "enter" }, { wait: 800 }, { shot: "opened" },
      ...say("and what about eviction?"), ...done, { shot: "continued" },
    ])
    expect(s.found).toContain("Can be continued"); expect(s.found).toContain("Add expiry to the cache module")
    expect(s.opened).toContain("CACHE_TTL_SECONDS"); expect(s.opened).toContain("read-only")
    expect(s.continued).toContain("and what about eviction?"); expect(s.continued).toContain("Here is what I found")
  }, T)

  test("switching provider mid-conversation is an explicit, editable handoff", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("the secret plan is called bluebird"), ...done, { key: "f3" }, { wait: 300 }, { type: "sim-coder" }, { wait: 200 }, { key: "enter" }, { wait: 400 }, { shot: "confirm" },
      { type: "y" }, { waitFor: "Context handed off" }, { wait: 500 }, { shot: "draft" }, { key: "pgdn" }, { wait: 400 }, { shot: "rest" },
    ])
    expect(flat(s.confirm!)).toContain("cannot move from one agent to another"); expect(s.confirm!.replace(/[│\s]+/g, " ")).toContain("nothing is sent until you press Enter")
    // the summary is there to be read from its start; what it ends with is a page further on
    expect(flat((framedRows(s.draft!, "New conversation") ?? [rightPane(s.draft!)]).join(" "))).toContain('Context handed off from a Sim Claude conversation ("the secret plan is called bluebird")')
    expect(s.draft).toContain("Sim Codex"); expect(s.draft).toContain("New conversation")
    expect(s.rest).toContain("Continue from here.")
  }, T)

  test("collaboration: implement and review runs to approval with visible messages", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...leader("c"), { wait: 300 }, { shot: "setup" },
      { key: "enter" }, { waitFor: "Describe the work first" }, { shot: "empty" },                 // Enter with nothing to do yet
      { type: "strict review: add validation" }, { wait: 200 }, { key: "up", times: 5 }, { wait: 200 }, { shot: "pattern" }, { key: "enter" },
      { waitFor: "review      reviewer      completed", timeout: 30000 }, { wait: 400 }, { shot: "finished" },
    ], "150x40")
    const cursor = (screen: string) => screen.split("\n").find(l => l.includes(" ▸ ")) ?? ""
    expect(s.setup).toContain("Implement, then review"); expect(s.setup).toContain("Implementer"); expect(s.setup).toContain("Reviewer")
    expect(s.setup).toContain("in ~/code/webshop"); expect(s.setup).toContain("⏎ start · Esc close · ↑↓ move · ← → change")
    // Enter is "start", on every row: with no task it asks for one and goes to where it is typed; it never changes the pattern
    expect(cursor(s.setup!)).toContain("Pattern"); expect(cursor(s.empty!)).toContain("Task"); expect(s.empty).toContain("Implement, then review"); expect(s.empty).not.toContain("Sequential handoff")
    expect(cursor(s.pattern!)).toContain("‹ Implement, then review ›") // and from the Pattern row, with a task, it starts this pattern
    expect(s.finished).toContain("1 review round"); expect(s.finished).toContain("APPROVED")
    expect(s.finished).toContain("implementer"); expect(s.finished).toContain("reviewer")
    // a pane the workflow named after its role says the role once: in its title, and not again in front of the agent
    expect(s.finished).toContain("implementer · Implement, then review"); expect(s.finished).not.toContain("implementer · Sim Codex"); expect(s.finished).not.toContain("reviewer · Sim Claude")
  }, T)

  test("an agent asks for helpers: you approve, they open beside it without taking the keyboard, report back, and Ctrl+C stops them", async () => {
    const fx = fixture()
    fx.env.ROGUESCIENTIST_SIM_SPEED = "30"
    const s = await drive(fx, [
      { waitFor: AGENTS_FOUND }, ...say('delegate @codex "slow review of the cache module" @claude "summarise the test suite"'),
      ...ready("Help requested"), { shot: "asking" },
      { type: "a" }, { waitFor: "Waiting for 1 agent", timeout: 10000 }, { shot: "running" },
      // the keyboard never left the asking conversation: what is typed now lands there, and is answered before the results arrive
      { type: "what is the port" }, { wait: 200 }, { shot: "typing" }, { key: "enter" },
      { waitFor: "reports came back", timeout: 30000 }, { wait: 400 }, { shot: "reported" },
      ...say('delegate @codex "slow second look"'), ...answer("a", "Help requested"),
      // the helper's pane is read as it opens: a slow task writes a line a step, and on a slower machine its first
      // lines have scrolled out of sight by the time Ctrl+C comes
      { waitFor: "helping Claude", timeout: 10000 }, { shot: "opened" },
      { waitFor: "Waiting for 1 agent", timeout: 10000 }, { wait: 200 }, { key: "ctrl+c" }, { waitFor: "You stopped the agents", timeout: 10000 }, { wait: 300 }, { shot: "stopped" },
      { key: "ctrl+c" }, { wait: 300 }, { shot: "after" },
    ], "120x36")
    // nothing has started yet: one pane, the request spelled out, three answers
    expect(s.asking).toContain("Help requested"); expect(s.asking).toContain("Bring in 2 agents to work at the same time: Sim Codex and Sim Claude")
    expect(s.asking).toContain("→ Sim Codex"); expect(s.asking).toContain("→ Sim Claude") // each task whole, under the agent it is for
    expect(s.asking).toContain("Allow once"); expect(s.asking).toContain("Always allow in this conversation"); expect(s.asking).toContain("Deny")
    expect(s.asking).toContain("1 needs you")
    // the conversation shows the request as what it is: who was asked, for what, and that it waits for an answer
    expect(s.asking).toContain("↳ Asked 2 agents for help"); expect(s.asking).toContain("└ Sim Codex · waiting for you"); expect(s.asking).toContain("Sim Claude · waiting for you · open")
    expect(s.asking).not.toContain("<roguescientist-delegate"); expect(s.asking).not.toContain("panes")
    // approved: two at work at once are listed in one pane beside the asking one, each with how it stands (a pane
    // for one of them would hide the other; a click on a row opens that conversation)
    expect(s.running).toContain("2 panes"); expect(s.running).toContain("◌ Sub agents"); expect(s.running).toContain("1 at work · 0 experiments"); expect(s.running).toContain("● Lead")
    expect(s.running).not.toContain("helping Claude")
    expect(s.running).toContain("Waiting for 1 agent · Ctrl+C to stop it"); expect(s.running).not.toContain("needs you")
    // how each helper stands is in the asking pane too
    expect(s.running).toContain("└ Sim Codex · working"); expect(s.running).toContain("Sim Claude · finished · open")
    const typed = s.typing!.split("\n").find(l => l.includes("what is the port"))!
    expect(typed.indexOf("what is the port")).toBeLessThan(8) // in the left pane, where the asking conversation is
    // the results come back as a row for each agent that was asked, after the answer to what was typed in the meantime;
    // what each said is a click away, and no line counts the turn's work under the reply
    expect(s.reported).toContain("GPT was asked for help"); expect(s.reported).toContain("Claude was asked for help"); expect(s.reported!.split("└ answered · open").length - 1).toBe(2)
    expect(s.reported).toContain("2 reports came back")
    expect(s.reported!.indexOf("what is the port")).toBeLessThan(s.reported!.indexOf("GPT was asked for help"))
    expect(s.reported).not.toContain("▸ Worked"); expect(s.reported).not.toContain("Results from 2 agents")
    // a second request, for one agent, shows that agent's conversation in the same pane, opening with the task it was
    // handed; Ctrl+C in the asking pane stops what it asked for
    expect(s.stopped).toContain("You stopped the agents this conversation asked for"); expect(s.stopped).toContain("Cancelled"); expect(s.stopped).toContain("2 panes")
    // in a frame the bar is four columns narrower, and the way back is then said in one word
    expect(s.opened).toMatch(/‹ (Sub agents|Back)\s+■\s+GPT · helping Claude\s+slow /); expect(s.opened).toMatch(/↳ Task from Sim Claude\s+│\n.*│\s+slow second look/)
    expect(s.stopped).toMatch(/‹ (Sub agents|Back)\s+■\s+GPT · helping Claude\s+slow /); expect(s.stopped).not.toContain("Waiting for 1 agent"); expect(s.stopped).not.toContain("running")
    // a helper that was stopped is not shown as finished
    expect(s.stopped).toContain("↳ Asked Sim Codex for help"); expect(s.stopped).toContain("└ stopped · open"); expect(s.stopped).not.toContain("Sim Codex · finished")
    expect(s.after).toContain("again to quit") // with nothing left to stop, Ctrl+C is the quit key again
  }, T)

  test("layout and conversations are restored after a restart", async () => {
    const fx = fixture()
    const a = await drive(fx, [{ waitFor: AGENTS_FOUND }, ...say("remember this layout"), ...done, ...leader("p", "r"), ...say("second conversation"), ...done, ...leader("t", "n"), { wait: 200 }, { key: "enter" }, { wait: 300 }, ...leader("t", "r"), { key: "backspace", times: 20 }, { type: "scratch" }, { key: "enter" }, { wait: 300 }, ...leader("1"), { shot: "before" }, { key: "ctrl+q" }, { waitExit: 5000 }])
    // by default a launch opens a new conversation; the earlier ones are listed, and the layout can be brought back
    const fresh = await drive(fx, [{ waitFor: AGENTS_FOUND }, { wait: 400 }, { shot: "fresh" }, { key: "ctrl+p" }, { wait: 200 }, { type: "restore prev" }, { wait: 200 }, { key: "enter" }, { wait: 600 }, { shot: "back" }, { key: "ctrl+q" }, { waitExit: 5000 }])
    expect(fresh.fresh).toContain("What should we work on?"); expect(fresh.fresh).toContain("remember this layout"); expect(fresh.fresh).not.toContain("2 scratch")
    const b = await drive({ ...fx, env: { ...fx.env, ROGUESCIENTIST_STARTUP: "restore" } }, [{ wait: 1500 }, { shot: "after" }])
    for (const text of ["remember this layout", "second conversation", "2 scratch", "2 panes", "Here is what I found"]) { expect(a.before).toContain(text); if (text !== "2 panes") expect(fresh.back).toContain(text); expect(b.after).toContain(text) }
  }, T)

  test("an overlay closes on a click outside it, follows the mouse wheel, and shows clean text", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("Summarise what this project does"), ...done,
      { key: "ctrl+p" }, { wait: 300 }, { shot: "palette" },
      { scroll: [55, 12, 8] }, { wait: 300 }, { shot: "wheeled" },
      { click: [2, 12] }, { wait: 300 }, { shot: "closed" },
      { key: "f2" }, { wait: 900 }, { shot: "sessions" }, { key: "esc" },
      { key: "f1" }, { wait: 300 }, { shot: "help" },
    ], "120x36")
    expect(s.palette).toContain("▸ New conversation "); expect(s.palette).toContain("Open a fresh conversation in a new pane")
    // the wheel moved the selection down the list, and the list followed it
    expect(s.wheeled).not.toContain("▸ New conversation "); expect(s.wheeled).toContain("▸ "); expect(s.wheeled).toContain("Commands")
    // the click landed on the conversation behind: it closed the menu and did nothing else
    expect(s.closed).not.toContain("Commands"); expect(s.closed).toContain("Reply…"); expect(s.closed).toContain("1 webshop")
    // the preview says what the answer says, without its markup
    expect(s.sessions).toContain("Here is what I found for Summarise what this project"); expect(s.sessions).not.toContain("**"); expect(s.sessions).not.toContain("```")
    // a wide overlay takes the full width instead of leaving stray letters of the conversation at its sides
    for (const line of s.sessions!.split("\n").slice(2, 30)) expect(line.trimEnd()).toMatch(/^│.*│$/)
    // the help page starts with the keys used most and says it scrolls and what can be changed
    expect(s.help).toContain("ANYWHERE"); expect(s.help).toContain("CTRL+G THEN"); expect(s.help).toContain("new conversation")
    expect(s.help).toContain("scroll for more"); expect(s.help).toContain("the main keys can be changed in settings"); expect(s.help).not.toContain("every key")
  }, T)

  test("a tool row opened in a short terminal stays where it can be read: its first line, and what it printed under it", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, ...say("Summarise what this project does"), ...done,
      // the line of the turn's work is opened first; under it are the agent's thinking, then the steps
      { key: "tab" }, { waitFor: "⏎ expand" }, { key: "up" }, { key: "enter" }, { wait: 300 }, { key: "down" }, { key: "down" }, { key: "enter" }, { wait: 500 }, { shot: "opened" },
      { key: "enter" }, { wait: 400 }, { shot: "closed" },
    ], "80x24")
    // The conversation follows its own end; in 24 rows that carried the opened row's first line out of the top,
    // and what was on screen was the end of an output with nothing to say whose it was.
    const rows = s.opened!.split("\n")
    const title = rows.findIndex(r => r.includes("Read src/main.ts"))
    expect(title).toBeGreaterThan(0)
    expect(rows[title + 1]).toContain('import { start } from "./app"'); expect(rows[title + 3]).toContain("start({ port: 4000 })")
    expect(s.opened).toContain("$ bun test") // the rows after it are still under it
    // closed again, it is still the row the cursor is on, and still on screen
    expect(s.closed).toContain("Read src/main.ts"); expect(s.closed!.split("\n").filter(r => r.includes("start({ port: 4000 })")).length).toBe(1) // once, in the answer: the output is put away
  }, T)

  test("a reply with a table and charts in it is drawn while it arrives: what has come so far, marked, and then the whole of it", async () => {
    const fx = fixture()
    fx.env.ROGUESCIENTIST_SIM_SPEED = "0.4" // slow enough that a block can be seen half written
    const s = await drive(fx, [
      { waitFor: AGENTS_FOUND }, { wait: 400 }, ...say("show me a chart of the test runs"),
      { waitFor: "still arriving", timeout: 20000 }, { shot: "during" },
      { waitFor: "Two interface tests still fail.", timeout: 30000 }, ...done, { shot: "after" },
    ], "110x46")
    // while it arrives nothing of the block's own notation is on screen: what is there is already a component
    expect(s.during).toContain("still arriving"); expect(s.during).toContain("Working"); expect(s.during).not.toContain('"type"'); expect(s.during).not.toContain("```")
    expect(s.after).not.toContain("still arriving"); expect(s.after).not.toContain('"type"'); expect(s.after).not.toContain("shown as written")
    expect(s.after).toMatch(/▌ Test runs/); expect(s.after).toMatch(/end to end\s+43\s+0\s+212s/)
    expect(s.after).toMatch(/▌ Time by suite/); expect(s.after).toMatch(/▌ end to end\s+212 s/); expect(s.after).toMatch(/▌ store\s+2\.7 s/)
    expect(s.after).toMatch(/▌ Failures over the last 24 runs/); expect(s.after).toMatch(/▌ 9 │/); expect(s.after).toMatch(/▌ 0 └/); expect(s.after).toContain("run · 24 values"); expect(s.after).toContain("● interface   ● end to end")
    expect(s.after).toMatch(/[\u2801-\u28ff]{3}/); expect(s.after).toContain("Two interface tests still fail.")
  }, T)

  test("small and resized terminals keep working", async () => {
    const s = await drive(fixture(), [
      { waitFor: AGENTS_FOUND }, { shot: "small" }, ...say("hello"), ...done, ...leader("p", "r"), { wait: 200 }, { resize: [50, 14] }, { wait: 400 }, { shot: "tiny" }, { resize: [130, 40] }, { wait: 400 }, { shot: "big" },
      { key: "ctrl+p" }, { wait: 200 }, { shot: "palette" }, { key: "esc" }, { key: "f1" }, { wait: 200 }, { shot: "help" },
    ], "80x24")
    expect(s.small).toContain("What should we work on?"); expect(s.small).toContain("Recent")
    expect(s.tiny!.split("\n").length).toBe(15); expect(s.tiny).toContain("webshop"); expect(s.tiny!.split("\n").every(l => l.length <= 50)).toBe(true)
    expect(s.big).toContain("Here is what I found"); expect(s.big).toContain("2 panes")
    expect(s.palette).toContain("Commands"); expect(s.palette).toContain("Type a command")
    expect(s.help).toContain("Keyboard"); expect(s.help).toContain("menu (then one key)")
  }, T)
})

describe("headless commands", () => {
  test("status --json reports agents, sessions and the absence of a background service", async () => {
    const r = await cli(fixture(), "status", "--json")
    expect(r.code).toBe(0)
    const j = JSON.parse(r.stdout)
    expect(j.agents.map((a: any) => a.id)).toEqual(["claude", "codex", "sim"])
    expect(j.agents.every((a: any) => a.usable)).toBe(true)
    expect(j.defaultAgent.provider).toBe("claude"); expect(j.attention).toEqual([])
    expect(j.note).toContain("no background service")
  }, T)
  test("sessions lists discovered history; --json is machine readable", async () => {
    const fx = fixture()
    const j = JSON.parse((await cli(fx, "sessions", "--json", "--provider", "codex")).stdout)
    expect(j).toHaveLength(4); expect(j[0].title).toBe("Fix flaky date parsing test"); expect(j[0].resumable).toBe(true)
    const text = (await cli(fx, "sessions", "--search", "expiry")).stdout
    expect(text).toContain("Add expiry to the cache module"); expect(text).toContain("roguescientist resume")
  }, T)
  test("run prints the answer, refuses to approve on its own, and resume continues the session", async () => {
    const fx = fixture()
    const first = await cli(fx, "run", "--agent", "sim", "--json", "summarise the project")
    expect(first.code).toBe(0)
    const lines = first.stdout.trim().split("\n").map(l => JSON.parse(l))
    const result = lines.at(-1)
    expect(result.type).toBe("result"); expect(result.reason).toBe("completed"); expect(result.usage.outputTokens).toBe(180)
    expect(lines.some(l => l.type === "tool" && l.title === "bun test" && l.status === "ok")).toBe(true)
    expect(lines.some(l => l.type === "assistant" && l.text.includes("Here is what I found"))).toBe(true)

    const edit = await cli(fx, "run", "--agent", "sim", "edit the cache module")
    expect(edit.stderr).toContain("denied (no terminal to ask)"); expect(edit.stdout).toContain("left the file unchanged")

    const again = await cli(fx, "resume", result.sessionId, "this will fail")
    expect(again.code).toBe(1); expect(again.stderr).toContain("Simulated provider failure")
    expect((await cli(fx, "resume", "no-such-session", "hi")).code).toBe(2)
  }, T)
  test("help, version, config check and unknown commands", async () => {
    const fx = fixture()
    expect((await cli(fx, "--help")).stdout).toContain("roguescientist run"); expect((await cli(fx, "--version")).stdout).toMatch(/^\d+\.\d+\.\d+/)
    expect((await cli(fx, "config", "check")).stdout).toContain("no problems found")
    const bad = await cli(fx, "frobnicate"); expect(bad.code).toBe(2); expect(bad.stderr).toContain("Unknown command")
    const noTty = await cli(fx); expect(noTty.code).toBe(2); expect(noTty.stderr).toContain("interactive terminal")
  }, T)
})
