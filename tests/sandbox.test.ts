// The fence round agents' programs (src/core/sandbox.ts): writes in the project, Rogue Scientist's home, the
// temporary folders and the caches; reads and the network as they are. The person chose it, 2026-12-15.
import { afterEach, describe, expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { TOOLS } from "../src/providers/tools"
import { fenceSaid, fenceWords, fenced, profile, sandboxed, writable } from "../src/core/sandbox"
import { tempDir } from "./helpers"

const run = TOOLS.find(t => t.name === "run_command")!
const mac = process.platform === "darwin" && existsSync("/usr/bin/sandbox-exec")
const left: string[] = []
afterEach(() => { for (const p of left.splice(0)) rmSync(p, { recursive: true, force: true }); delete process.env.ROGUESCIENTIST_SANDBOX })

describe("the fence round agents' commands", () => {
  test("what is fenced: writing only, in the folders of the work, Rogue Scientist's home, the temporary folders and the caches", () => {
    const cwd = tempDir("roguescientist-fence-")
    const p = profile([cwd])
    expect(p).toContain("(allow default)"); expect(p).toContain("(deny file-write*)")
    // what is read and the network are not named: they stay as they are
    expect(p).not.toMatch(/network|file-read/)
    expect(writable([cwd])).toContain(join(homedir(), ".cache"))
    // the Colab command writes its log and settings in its own folder and stops where it cannot: fenced, every agent's
    // compute allocate was refused as "not signed in" while the Compute pane said Colab was ready (a live run, 2026-12-17)
    expect(writable([cwd]).some(p => p.endsWith(join(".config", "colab-cli")))).toBe(true)
    expect(p).toContain(join(".config", "colab-cli"))
    // the setting turns it off, and a program inside the fence is not wrapped again (sandbox-exec cannot nest)
    process.env.ROGUESCIENTIST_SANDBOX = "off"
    expect(fenced()).toBe(false); expect(sandboxed(["ls"], [cwd])).toEqual(["ls"]); expect(fenceWords()).toStartWith("off")
    delete process.env.ROGUESCIENTIST_SANDBOX
    expect(fenced({ ROGUESCIENTIST_FENCED: "1" })).toBe(false)
    if (mac) expect(sandboxed(["ls"], [cwd]).slice(-3)).toEqual(["/usr/bin/env", "ROGUESCIENTIST_FENCED=1", "ls"])
  })

  test.skipIf(!mac)("a write inside the project works, one outside is refused and said in one line, and the network is open", async () => {
    const cwd = tempDir("roguescientist-fence-work-")
    // a folder of the person's that is not temporary: in the home, where a stray write would do harm
    const outside = mkdtempSync(join(homedir(), ".roguescientist-fence-test-")); left.push(outside)
    const inside = await run.run({ command: "echo kept > here.txt && cat here.txt" }, cwd, new AbortController().signal)
    expect(inside).toMatchObject({ ok: true, output: "kept\n" }); expect(readFileSync(join(cwd, "here.txt"), "utf8")).toBe("kept\n")
    const refused = await run.run({ command: `echo stray > ${join(outside, "stray.txt")}` }, cwd, new AbortController().signal)
    expect(refused.ok).toBe(false); expect(refused.output).toContain("Operation not permitted")
    expect(refused.output).toContain(`Rogue Scientist runs commands with writes allowed only in ${cwd.startsWith("/var") ? "/private" + cwd : cwd}`)
    expect(existsSync(join(outside, "stray.txt"))).toBe(false)
    // the network: a server on this computer is reached from inside the fence
    const server = Bun.serve({ port: 0, fetch: () => new Response("open") })
    try {
      const net = await run.run({ command: `curl -s http://127.0.0.1:${server.port}/` }, cwd, new AbortController().signal)
      expect(net).toMatchObject({ ok: true, output: "open" })
    } finally { server.stop(true) }
    // turned off, the same write goes through
    process.env.ROGUESCIENTIST_SANDBOX = "off"
    expect((await run.run({ command: `echo allowed > ${join(outside, "allowed.txt")}` }, cwd, new AbortController().signal)).ok).toBe(true)
  })

  test("the line said of a refused write is a fact, and only where the fence refused it", () => {
    process.env.ROGUESCIENTIST_SANDBOX = "off"
    expect(fenceSaid("sh: /Users/x/a.txt: Operation not permitted", "/tmp")).toBeUndefined()
    delete process.env.ROGUESCIENTIST_SANDBOX
    expect(fenceSaid("no such file", "/tmp")).toBeUndefined()
    if (mac) expect(fenceSaid("sh: /Users/x/a.txt: Operation not permitted", "/tmp")).not.toMatch(/\b(?:should|must|try)\b/)
  })
})
