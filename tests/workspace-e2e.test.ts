/**
 * The workspace in the real interface: the application in a pseudo-terminal with a throwaway HOME and the scripted
 * stand-in agents, run the way tests/e2e.test.ts runs it. Each test is a layout that used to replace the interface
 * with a stack trace, on that launch and on every later one that restored it.
 */
import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store } from "../src/store/db"
import { AGENTS_FOUND, buildFixtureHome } from "./fixture-home"

const root = join(import.meta.dir, "..")
type Step = Record<string, any>
const leader = (...keys: string[]): Step[] => [{ key: "ctrl+g" }, ...keys.map(k => ({ type: k })), { wait: 250 }]
/** The layout is saved a moment after the last change. Then the quit key has to end the program: after a crash of the interface it did not. */
const quit: Step[] = [{ wait: 800 }, { key: "ctrl+q" }, { waitExit: 8000 }]

function fixture() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-ws-e2e-")))
  const { projects } = buildFixtureHome(home)
  return { home, cwd: projects.webshop!, env: { HOME: home, ROGUESCIENTIST_HOME: join(home, ".roguescientist"), ROGUESCIENTIST_SIM_STANDINS: "1", ROGUESCIENTIST_SIM_SPEED: "4", SHELL: "/bin/dash" } as Record<string, string> }
}
/** Run the app with a script; returns the text of each named capture. Throws when a wait runs out or the program does not quit. */
async function drive(fx: ReturnType<typeof fixture>, steps: Step[], size: string, env: Record<string, string> = {}): Promise<Record<string, string>> {
  const out = mkdtempSync(join(tmpdir(), "roguescientist-ws-e2e-out-"))
  const argv = ["bun", join(root, "tools/shot.ts"), "--size", size, "--out", out, "--cwd", fx.cwd, "--quiet", "--script", JSON.stringify(steps), ...Object.entries({ ...fx.env, ...env }).flatMap(([k, v]) => ["--env", `${k}=${v}`])]
  const p = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe" })
  const [err, code] = await Promise.all([new Response(p.stderr).text(), p.exited])
  if (code !== 0) throw new Error(`capture failed: ${err}`)
  const shots: Record<string, string> = {}
  for (const s of steps) if ("shot" in s) shots[s.shot] = readFileSync(join(out, `${s.shot}.txt`), "utf8")
  return shots
}
const T = 60_000

describe("workspace in the real interface", () => {
  test("a split the terminal has no room for is refused, and the layout comes back on the next launch", async () => {
    const fx = fixture(), right = leader("p", "r")
    // 120 columns hold seven panes of the minimum width; the eighth used to get a negative one, and the renderer threw
    const s = await drive(fx, [{ waitFor: AGENTS_FOUND }, ...Array.from({ length: 6 }, () => right).flat(), { waitFor: "7 panes" }, ...right, ...right, { wait: 500 }, { shot: "more" }, ...quit], "120x36")
    // the eighth and ninth were refused, and the reason is said where messages are
    expect(s.more).toContain("No room for a pane to the right. Close a pane or make the terminal larger."); expect(s.more).not.toContain("TypeError")
    expect(s.more!.split("\n")[1]!.split("│").length).toBe(7) // seven panes, as before the refusals
    const again = await drive(fx, [{ waitFor: "7 panes" }, { wait: 300 }, { shot: "restored" }, ...quit], "120x36", { ROGUESCIENTIST_STARTUP: "restore" })
    expect(again.restored).not.toContain("maximized"); expect(again.restored).not.toContain("TypeError")
  }, T)

  test("a saved layout that does not fit the terminal opens with one pane maximized instead of stopping the launch", async () => {
    const fx = fixture()
    await drive(fx, [{ waitFor: AGENTS_FOUND }, ...leader("p", "r"), ...leader("p", "r"), { waitFor: "3 panes" }, ...quit], "120x36")
    // three panes side by side need 50 columns
    const s = await drive(fx, [{ waitFor: "maximized" }, { wait: 300 }, { shot: "small" }, ...quit], "40x16", { ROGUESCIENTIST_STARTUP: "restore" })
    expect(s.small).toContain("3 panes"); expect(s.small).toContain("maximized"); expect(s.small).not.toContain("TypeError")
  }, T)

  test("a damaged saved layout does not stop the launch", async () => {
    const fx = fixture(), dir = join(fx.home, ".roguescientist")
    mkdirSync(dir, { recursive: true })
    const put = (layout: unknown) => { const store = new Store(join(dir, "roguescientist.db")); store.set("workspace", layout); store.close() }
    // a row that is no layout at all used to end every launch with an error, whatever the startup setting
    put({ tabs: "x" })
    const fresh = await drive(fx, [{ waitFor: AGENTS_FOUND }, { shot: "fresh" }, ...quit], "110x32")
    expect(fresh.fresh).toContain("What should we work on?"); expect(fresh.fresh).not.toContain("TypeError")
    // a pane of a kind this version cannot draw and a split that lost a side: a fresh pane, and the side that is left
    const pane = (id: string, type: string) => ({ type: "pane", pane: { id, content: { type } } })
    const root = { type: "split", id: "s1", axis: "x", ratio: 0.5, a: pane("a", "hologram"), b: { type: "split", id: "s2", axis: "y", ratio: 0.5, a: pane("b", "new") } }
    put({ tabs: [{ id: "t1", name: "app", cwd: fx.cwd, root, floating: [], floatingVisible: true, focus: "a", zoomed: false }], active: "t1" })
    const s = await drive(fx, [{ waitFor: "2 panes" }, { wait: 300 }, { shot: "restored" }, ...quit], "110x32", { ROGUESCIENTIST_STARTUP: "restore" })
    expect(s.restored).toContain("What should we work on?"); expect(s.restored).not.toContain("TypeError")
  }, T)
})
