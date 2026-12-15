/**
 * What a turn did, as the card under its last answer says it, and what Rogue Scientist finds out for that by itself: an exit
 * that answers a question (rg that found nothing) is not a failure, the subagents an agent started are named with the
 * commands that were theirs, a tool the agent never said the end of is counted apart, the files its edits changed and
 * the files its commands wrote are listed, found by looking at the directory before and after the turn. And a command
 * left running in the background: listed while it runs, and said in the conversation and the Inbox when it does not finish.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { createElement, type ReactNode } from "react"
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { AgentEvent, Item, Provider } from "../src/core/types"

const home = mkdtempSync(join(tmpdir(), "roguescientist-turn-card-"))
process.env.ROGUESCIENTIST_HOME = home
const { testRender } = await import("@opentui/react/test-utils")
const { act } = await import("react")
const { outcomes } = await import("../src/ui/kit/derive")
const { exitSays, failedCommand, lastProgram, stretchSince } = await import("../src/core/stretch")
const { OutcomeCard, outcomeLine, writtenCount } = await import("../src/ui/kit/runtime")
const { listDirectory, listingChanges, writtenSummary } = await import("../src/core/listing")
const { settleBackground } = await import("../src/core/background")
const { makeLab, tempDir, until } = await import("./helpers")

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const open: Array<{ renderer: { destroy(): void } }> = []
afterEach(() => { for (const t of open.splice(0)) { try { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; act(() => t.renderer.destroy()) } catch { /* already gone */ } } })
/** Draw a part and return its rows without the empty space to their right. */
async function draw(node: ReactNode, width: number, height: number): Promise<string> {
  let t!: Awaited<ReturnType<typeof testRender>>
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  await act(async () => { t = await testRender(createElement("box", { width, height }, node), { width, height }); await sleep(0) })
  open.push(t)
  await act(async () => { await sleep(0) }); await t.renderOnce()
  return t.captureCharFrame().split("\n").map(l => l.trimEnd()).join("\n").replace(/\n+$/, "")
}
/** What a card says, as one line: without the bar at its left and the room around its rows. */
const cardText = (screen: string) => screen.split("\n").map(l => l.slice(2).trim()).filter(Boolean).join(" ").replace(/\s+/g, " ")

type Tool = Extract<Item, { kind: "tool" }>
const T0 = 1_800_000_000_000
const user = (id: string, ts = T0): Item => ({ kind: "user", id, ts, text: "go", source: "user" })
const answer = (id: string, ts: number): Item => ({ kind: "assistant", id, ts, text: "Done." })
const exec = (id: string, title: string, over: Partial<Tool> = {}): Tool => ({ kind: "tool", id, ts: T0, tool: "shell", toolKind: "exec", title, status: "ok", exitCode: 0, ...over })
const failed = (id: string, title: string, exitCode: number, over: Partial<Tool> = {}) => exec(id, title, { status: "error", exitCode, ...over })

describe("an exit that answers a question", () => {
  test("the program a command line ends with: after cd and &&, the last stage of a pipe, without the variables and the env set for it", () => {
    expect(lastProgram("rg foo .")).toEqual({ program: "rg", alone: true })
    expect(lastProgram("cd /w && rg foo .")).toEqual({ program: "rg", alone: false })
    expect(lastProgram("FOO=1 env BAR=2 grep -q x f")).toEqual({ program: "grep", alone: true })
    expect(lastProgram("cat a | grep x")).toEqual({ program: "grep", alone: false })
    expect(lastProgram("grep x f | wc -l")?.program).toBe("wc")
    expect(lastProgram("/usr/bin/rg foo 2>&1")).toEqual({ program: "rg", alone: true })
    expect(lastProgram("rg 'a|b' . # either")).toEqual({ program: "rg", alone: true })
    expect(lastProgram("(cd sub && grep -r x .)")).toEqual({ program: "grep", alone: false })
    expect(lastProgram("time nohup -- rg x")?.program).toBe("rg")
    expect(lastProgram("rg foo . && echo found")?.program).toBe("echo")
    expect(lastProgram("[ -f out.txt ]")?.program).toBe("[")
    // a test turned round, and a script of several lines, are not read from one program
    expect(lastProgram("! grep x f")).toBeUndefined()
    expect(lastProgram("rg x\nrg y")).toBeUndefined()
    expect(lastProgram("")).toBeUndefined()
  })

  test("exit 1 of a search, a comparison, a test or pgrep is an answer, not a failure; any other end of theirs is one", () => {
    expect(exitSays(failed("a", "rg no_such_pattern_xyz .", 1))).toBe("no match")
    expect(exitSays(failed("a", "cd /w && grep -rn TODO src", 1))).toBe("no match")
    expect(exitSays(failed("a", "diff -u old.txt new.txt", 1))).toBe("differs")
    expect(exitSays(failed("a", "cmp a.bin b.bin", 1))).toBe("differs")
    expect(exitSays(failed("a", "[ -f out.txt ]", 1))).toBe("false")
    expect(exitSays(failed("a", "test -d build", 1))).toBe("false")
    expect(exitSays(failed("a", "pgrep -f train.py", 1))).toBe("none")
    // exit 2 of rg is rg's own error: a pattern it could not read, a file that is not there
    expect(exitSays(failed("a", "rg '(' .", 2))).toBeUndefined()
    expect(exitSays(failed("a", "make", 1))).toBeUndefined()
    expect(exitSays(exec("a", "rg foo ."))).toBeUndefined()
    // the whole command when the title is cut, Claude Code's own input, and a subagent's call without its name
    expect(exitSays(failed("a", "cd /w && rg …", 1, { command: "cd /w && rg foo ." }))).toBe("no match")
    expect(exitSays(failed("a", "Search for TODO", 1, { tool: "Bash", input: { command: "grep -rn TODO src", description: "Search for TODO" } }))).toBe("no match")
    expect(exitSays(failed("a", "↳ sweep_a: rg foo .", 1, { by: "sweep_a" }))).toBe("no match")
    expect(exitSays(failed("a", "rg foo …", 1))).toBeUndefined() // a cut title is not the command
    // a script of several lines, and a cd that failed before the search, may have ended with something else
    expect(exitSays(failed("a", "python - <<'EOF'", 1, { command: "python - <<'EOF'\nimport sys\nsys.exit(1)\nEOF" }))).toBeUndefined()
    expect(exitSays(failed("a", "cd nowhere && rg foo .", 1, { output: "zsh: no such file or directory: nowhere" }))).toBeUndefined()
    expect(failedCommand(failed("a", "rg foo .", 1))).toBe(false); expect(failedCommand(failed("a", "make", 2))).toBe(true)
  })
})

describe("the card under a turn's last answer", () => {
  const WRITTEN = "Written by commands: RESULT.md (new), 3 new files in runs/"
  const turn: Item[] = [
    user("u"),
    failed("rg", "rg no_such_pattern_xyz .", 1),
    failed("make", "make", 2),
    exec("s1", "Subagent sweep_a", { tool: "subagent", toolKind: "agent", subagent: { name: "sweep_a", state: "completed" } }),
    exec("s2", "Subagent sweep_b", { tool: "subagent", toolKind: "agent", subagent: { name: "sweep_b", state: "completed" } }),
    exec("c1", "↳ sweep_a: python3 sweep.py --lr 0.1", { by: "sweep_a" }),
    exec("c2", "↳ sweep_b: python3 sweep.py --lr 0.01", { by: "sweep_b" }),
    exec("r", "Read data.csv", { toolKind: "read" }),
    exec("slow", "python3 slow.py", { status: "unreported", exitCode: undefined }),
    exec("w", "Write tests/new.test.ts", { toolKind: "edit", diff: "--- /dev/null\n+++ b/tests/new.test.ts\n@@ -0,0 +1,2 @@\n+a\n+b" }),
    exec("d", "Delete old.md", { toolKind: "edit", diff: "--- a/old.md\n+++ /dev/null\n@@ -1,3 +0,0 @@\n-x\n-y\n-z" }),
    answer("a1", T0 + 65_000),
    { kind: "files", id: "f1", ts: T0 + 66_000, text: WRITTEN, files: [{ path: "RESULT.md", size: 9, change: "new" }, ...["a", "b", "c"].map(n => ({ path: `runs/${n}.json`, size: 2, change: "new" as const }))] },
  ]

  test("commands apart from the exits that answered, subagents by name with the commands that were theirs, and the tools that never reported", () => {
    const o = outcomes(turn).get("a1")!
    expect(o).toMatchObject({ commands: 5, failed: 1, lookups: 1, subagents: ["sweep_a", "sweep_b"], theirs: 2, unreported: 1, written: { id: "f1", text: WRITTEN } })
    expect(o.files).toEqual([{ path: "tests/new.test.ts", change: "created", added: 2, removed: 0 }, { path: "old.md", change: "deleted", added: 0, removed: 3 }])
    expect(outcomeLine(o)).toBe("5 commands (1 failed) · 1 lookup · 2 subagents: sweep_a, sweep_b; 2 of 5 commands theirs · 2 files changed · 1 tool with no report")
    // a turn with none of these says nothing of them
    const plain = outcomes([user("u"), exec("ls", "ls"), answer("a", T0 + 2000)]).get("a")!
    expect([plain.subagents, plain.theirs, plain.unreported, plain.written]).toEqual([undefined, undefined, undefined, undefined])
    expect(outcomeLine(plain)).toBe("1 command")
    // over a stretch nobody watched, the same exits are not counted as failures
    expect(stretchSince(turn, T0).failed).toBe(1)
  })

  test("on screen a new file reads 'new', a removed one 'removed'; what the commands wrote is a count on the turn's line and, opened, a line of its own, whole at every width", async () => {
    const o = outcomes(turn).get("a1")!
    // closed, as every turn is drawn: how many files, and that they can be named
    const closed = await draw(createElement(OutcomeCard, { outcome: o, width: 110 }), 110, 10)
    expect(cardText(closed)).toContain("4 files written ▸"); expect(cardText(closed)).not.toContain("Written by commands")
    expect(writtenCount(WRITTEN)).toBe(4); expect(writtenCount("Written by commands: a.md (new), b.md (changed), and 3 more files")).toBe(5)
    const wide = await draw(createElement(OutcomeCard, { outcome: o, width: 110, open: true }), 110, 10)
    expect(wide).toMatch(/\+ tests\/new\.test\.ts\s+new\s+\+2/); expect(wide).toMatch(/− old\.md\s+removed\s+−3/)
    expect(cardText(wide)).toContain(WRITTEN); expect(cardText(wide)).toContain("2 subagents: sweep_a, sweep_b; 2 of 5 commands theirs")
    for (const width of [40, 60]) {
      const narrow = await draw(createElement(OutcomeCard, { outcome: o, width, open: true }), width, 20)
      expect(cardText(narrow)).toContain(WRITTEN)
      for (const line of narrow.split("\n")) expect(Bun.stringWidth(line)).toBeLessThanOrEqual(width)
    }
  })
})

describe("what a turn's commands wrote, found in its directory", () => {
  test("in one line: a file by its name, three or more in one directory as a count, and how many more past the first six", () => {
    const f = (path: string, change: "new" | "changed" | "removed" = "new") => ({ path, change })
    expect(writtenSummary([f("RESULT.md"), f("timings.jsonl"), f("runs/a.json"), f("runs/b.json"), f("runs/c.json")])).toBe("Written by commands: RESULT.md (new), timings.jsonl (new), 3 new files in runs/")
    expect(writtenSummary([f("data/a.csv"), f("data/b.csv")])).toBe("Written by commands: data/a.csv (new), data/b.csv (new)")
    expect(writtenSummary([f("out/a"), f("out/b", "changed"), f("out/c")])).toBe("Written by commands: 3 files in out/")
    expect(writtenSummary([f("old/a", "removed"), f("old/b", "removed"), f("old/c", "removed"), f("log.txt", "changed")])).toBe("Written by commands: log.txt (changed), 3 files removed from old/")
    expect(writtenSummary(Array.from({ length: 8 }, (_, i) => f(`f${i}.txt`)))).toBe("Written by commands: f0.txt (new), f1.txt (new), f2.txt (new), f3.txt (new), f4.txt (new), f5.txt (new), and 2 more files")
  })

  test("two listings: what is new, changed and gone; nothing is said gone, or new from before, when a listing was cut short", () => {
    const list = (entries: Record<string, [number, number]>, whole = true) => ({ files: new Map(Object.entries(entries).map(([p, [size, mtime]]) => [p, { size, mtime }])), whole })
    const before = list({ "a.txt": [1, 100], "b.txt": [2, 100], "gone.txt": [3, 100] })
    const now = list({ "a.txt": [1, 100], "b.txt": [5, 200], "c.txt": [9, 50] })
    expect(listingChanges(before, now, 10_000)).toEqual([{ path: "b.txt", size: 5, change: "changed" }, { path: "c.txt", size: 9, change: "new" }, { path: "gone.txt", size: 3, change: "removed" }])
    // a file the first listing may have missed is new only when it was written while the turn ran
    const cut = { ...before, whole: false }
    expect(listingChanges(cut, now, 10_000).map(f => f.path)).toEqual(["b.txt"])
    expect(listingChanges(cut, list({ "c.txt": [9, 9_999] }, false), 10_000)).toEqual([{ path: "c.txt", size: 9, change: "new" }])
  })

  test("a listing leaves out hidden directories, installed packages, caches, what it is told to skip and links, and says when its limits cut it", async () => {
    const dir = tempDir("roguescientist-listing-")
    const write = (path: string) => { mkdirSync(join(dir, path, ".."), { recursive: true }); writeFileSync(join(dir, path), "x") }
    for (const p of ["RESULT.md", ".env", "runs/a.json", "deep/1/2/3/f.txt", ".git/config", ".cache/x", "node_modules/p/index.js", "__pycache__/m.pyc", ".venv/bin/python", "venv/lib/x", "home/roguescientist.db"]) write(p)
    symlinkSync(join(dir, "runs"), join(dir, "link"))
    const all = await listDirectory(dir, ["home"])
    expect([...all.files.keys()].sort()).toEqual([".env", "RESULT.md", "deep/1/2/3/f.txt", "runs/a.json"])
    expect(all.whole).toBe(true); expect(all.files.get("RESULT.md")).toMatchObject({ size: 1 })
    const shallow = await listDirectory(dir, ["home"], { most: 5000, depth: 3 })
    expect(shallow.whole).toBe(false); expect(shallow.files.has("deep/1/2/3/f.txt")).toBe(false); expect(shallow.files.has("runs/a.json")).toBe(true)
    const few = await listDirectory(dir, ["home"], { most: 3, depth: 8 })
    expect(few.whole).toBe(false); expect(few.files.size).toBeLessThanOrEqual(3)
  })
})

describe("what Rogue Scientist finds out about a turn by itself", () => {
  const OPTIONS = [{ id: "allow", label: "Allow once", kind: "allow" as const }, { id: "deny", label: "Deny", kind: "deny" as const }]
  /** An agent whose turns the test writes: each message runs the next of `turns`, and `emit` says more between them. */
  function scripted(turns: Array<(emit: (e: AgentEvent) => void, cwd: string) => void | Promise<void>>) {
    let emitNow: (e: AgentEvent) => void = () => {}
    let n = 0
    const provider: Provider = {
      id: "scripted", name: "Scripted", kind: "native", category: "native", description: "does what the test says",
      capabilities: { resume: false, cancel: true, steer: false, permissions: true, models: false, switchModel: false, usage: false, cost: false, streaming: false },
      availability: async () => ({ installed: true, auth: "ok", detail: "test" }), listModels: async () => [],
      open: options => {
        const subs = new Set<(e: AgentEvent) => void>()
        const emit = (e: AgentEvent) => subs.forEach(f => f(e))
        emitNow = emit
        return {
          subscribe: f => { subs.add(f); return () => subs.delete(f) },
          send: async () => { emit({ type: "turn-start" }); await turns[n++]?.(emit, options.cwd) },
          respondPermission: async (id, optionId) => { emit({ type: "permission-resolved", id, optionId, by: "user" }) },
          cancel: async () => { emit({ type: "turn-end", reason: "cancelled" }) },
          close: async () => { emit({ type: "closed" }) },
        }
      },
    }
    return { provider, emit: (e: AgentEvent) => emitNow(e) }
  }
  const notices = (items: Item[]) => items.flatMap(i => (i.kind === "notice" ? [i.text] : []))
  const BACKGROUND = "python train.py > train.log 2>&1 &"
  /** A turn that leaves a command running in the background, as the agent reports it. */
  const leavesJob = (emit: (e: AgentEvent) => void, cwd: string) => {
    emit({ type: "tool-start", id: "c1", tool: "shell", toolKind: "exec", title: BACKGROUND })
    emit({ type: "tool-update", id: "c1", job: { id: "bg1", state: "running", outputFile: join(cwd, "train.log"), startedAt: Date.now() - 250_000 } })
    emit({ type: "tool-end", id: "c1", status: "ok", exitCode: 0 })
    emit({ type: "text", id: "t1", text: "Training runs in the background." })
    emit({ type: "turn-end", reason: "completed" })
  }

  test("what a turn's commands wrote is one entry right after the turn's last, also when the next turn has begun, and is stored in that place", async () => {
    const cwd = tempDir("roguescientist-written-")
    writeFileSync(join(cwd, "keep.txt"), "already here")
    const a = scripted([
      async (emit, dir) => {
        await sleep(100) // the agent thinks first: the directory as the turn found it has been read by then
        emit({ type: "tool-start", id: "w", tool: "apply_patch", toolKind: "edit", title: "Write make.py", paths: [join(dir, "make.py")] })
        writeFileSync(join(dir, "make.py"), "print('hi')")
        emit({ type: "tool-end", id: "w", status: "ok" })
        emit({ type: "tool-start", id: "c", tool: "shell", toolKind: "exec", title: "python3 make.py" })
        writeFileSync(join(dir, "RESULT.md"), "# result")
        mkdirSync(join(dir, "runs"))
        for (const n of ["a", "b", "c"]) writeFileSync(join(dir, "runs", `${n}.json`), "{}")
        emit({ type: "tool-end", id: "c", status: "ok", exitCode: 0 })
        emit({ type: "text", id: "t1", text: "Done." })
        emit({ type: "turn-end", reason: "completed" })
      },
      emit => { emit({ type: "text", id: "t2", text: "Again." }); emit({ type: "turn-end", reason: "completed" }) },
    ])
    const { lab, store } = await makeLab({}, [a.provider])
    const s = lab.createSession({ target: { provider: "scripted" }, cwd })
    await lab.send(s.record.id, "write the results")
    await lab.send(s.record.id, "again") // before what the first turn wrote has been found
    await until(() => s.items.some(i => i.kind === "files"))
    await sleep(100) // the second turn wrote nothing, and says nothing of it
    const files = s.items.filter(i => i.kind === "files")
    expect(files).toHaveLength(1)
    expect(files[0]).toMatchObject({ text: "Written by commands: RESULT.md (new), 3 new files in runs/" })
    // the file the agent's own edit wrote is in its row, and not said again
    expect(JSON.stringify(files[0])).not.toContain("make.py")
    const order = s.items.map(i => i.id), at = order.indexOf(files[0]!.id)
    expect(order[at - 1]).toBe("t1"); expect(s.items[at + 1]).toMatchObject({ kind: "user", text: "again" })
    lab.flush()
    expect(store.items(s.record.id).map(i => i.id)).toEqual(order)
    // the card of the first turn says it
    expect(outcomes(s.items).get("t1")?.written?.text).toBe("Written by commands: RESULT.md (new), 3 new files in runs/")
    await lab.shutdown()
  })

  test("a command allowed after a wait counts its time from the answer, and one that was refused never ran", async () => {
    const asks = (id: string) => (emit: (e: AgentEvent) => void) => {
      emit({ type: "tool-start", id, tool: "shell", toolKind: "exec", title: "make" })
      emit({ type: "permission", request: { id: `p-${id}`, toolId: id, tool: "Bash", toolKind: "exec", title: "make", options: OPTIONS } })
    }
    const a = scripted([asks("c1"), asks("c2")])
    const { lab } = await makeLab({}, [a.provider])
    const s = lab.createSession({ target: { provider: "scripted" }, cwd: tempDir() })
    const row = (id: string) => s.items.find(i => i.id === id) as Tool
    void lab.send(s.record.id, "build"); await until(() => s.pending.length === 1)
    await sleep(60)
    const answered = Date.now()
    await lab.respondPermission(s.record.id, "p-c1", "allow")
    expect(row("c1").runningSince).toBeGreaterThanOrEqual(answered); expect(row("c1").runningSince! - row("c1").ts).toBeGreaterThanOrEqual(50)
    a.emit({ type: "tool-end", id: "c1", status: "ok", exitCode: 0 }); a.emit({ type: "turn-end", reason: "completed" })
    await lab.waitForTurn(s.record.id)
    void lab.send(s.record.id, "build again"); await until(() => s.pending.length === 1)
    await lab.respondPermission(s.record.id, "p-c2", "deny")
    expect(row("c2").runningSince).toBeUndefined()
    a.emit({ type: "tool-end", id: "c2", status: "denied" }); a.emit({ type: "turn-end", reason: "completed" })
    await lab.waitForTurn(s.record.id)
    await lab.shutdown()
  })

  test("a command left in the background is listed while it runs; when it does not finish, the conversation and the Inbox say so, once", async () => {
    const cwd = tempDir("roguescientist-job-")
    const a = scripted([leavesJob])
    const { lab } = await makeLab({}, [a.provider])
    const s = lab.createSession({ target: { provider: "scripted" }, cwd })
    await lab.send(s.record.id, "train"); await lab.waitForTurn(s.record.id)
    expect(lab.runningJobs(s.record.id)).toEqual([{ sessionId: s.record.id, itemId: "c1", what: BACKGROUND, since: expect.any(Number), outputFile: join(cwd, "train.log") }])
    expect(lab.allRunningJobs()).toHaveLength(1)
    a.emit({ type: "tool-update", id: "c1", job: { id: "bg1", state: "killed", endedAt: Date.now() } })
    expect(notices(s.items)).toEqual([expect.stringMatching(/^The background command "python train\.py > train\.log 2>&1 &" was killed after 4m 1\ds\. Its output is in train\.log\.$/)])
    expect(lab.openAttention().find(x => x.id === `job-${s.record.id}-bg1`)).toMatchObject({ kind: "failed", sessionId: s.record.id, title: `${s.record.title}: a background command was killed` })
    expect(lab.runningJobs(s.record.id)).toEqual([])
    // the same news again is not news
    a.emit({ type: "tool-update", id: "c1", job: { id: "bg1", state: "killed" } })
    expect(notices(s.items)).toHaveLength(1)
    await lab.shutdown()
  })

  test("when the agent's process ends, what it left running in the background is shown as stopped, and the conversation says why", async () => {
    const a = scripted([leavesJob])
    const { lab } = await makeLab({}, [a.provider])
    const s = lab.createSession({ target: { provider: "scripted" }, cwd: tempDir() })
    await lab.send(s.record.id, "train"); await lab.waitForTurn(s.record.id)
    a.emit({ type: "closed" })
    expect((s.items.find(i => i.id === "c1") as Tool).job?.state).toBe("stopped")
    expect(notices(s.items)).toEqual([`Scripted's process ended while "${BACKGROUND}" ran in the background. Nothing more can be heard of it, so it is shown as stopped.`])
    expect(lab.runningJobs(s.record.id)).toEqual([])
    await lab.shutdown()
  })

  test("the line under a conversation reads the last line a background command wrote from the end of its output file only", async () => {
    const { tailLine } = await import("../src/ui/session-pane")
    const dir = tempDir("roguescientist-tail-"), log = join(dir, "train.log")
    writeFileSync(log, Array.from({ length: 2000 }, (_, i) => `step ${i + 1} loss ${(1 / (i + 1)).toFixed(4)}`).join("\n") + "\nepoch 3  10%\repoch 3  60%\n\n")
    expect(await tailLine(log)).toBe("epoch 3  60%")
    expect(await tailLine(log, 40)).toBe("epoch 3  60%")
    expect(await tailLine(join(dir, "missing.log"))).toBe("")
    writeFileSync(log, "")
    expect(await tailLine(log)).toBe("")
  })

  test("a transcript closed off for good leaves nothing running in the background, and is the same when nothing ran", () => {
    const job = exec("j", BACKGROUND, { job: { id: "bg1", state: "running", startedAt: T0 } })
    const sub = exec("s", "Subagent sweep_a", { toolKind: "agent", subagent: { name: "sweep_a", state: "running" } })
    const settled = settleBackground([user("u"), job, sub], T0 + 5000)
    expect(settled.map(i => (i.kind === "tool" ? [i.job?.state, i.job?.endedAt, i.subagent?.state] : []))).toEqual([[], ["stopped", T0 + 5000, undefined], [undefined, undefined, "stopped"]])
    const calm = [user("u"), exec("ls", "ls")]
    expect(settleBackground(calm)).toBe(calm)
  })
})

describe("a command as its row names it", () => {
  const { calmCommand } = require("../src/ui/status-text") as typeof import("../src/ui/status-text")
  test("Rogue Scientist's own commands run through a variable are named as Rogue Scientist's, without the shell's quotes", () => {
    expect(calmCommand(`"$D" compute wait "$j" --seconds 100; "$D" compute logs "$j"`, "/Users/me")).toBe("roguescientist compute wait $j --seconds 100; roguescientist compute logs $j")
    expect(calmCommand(`set -e; "$D" research verify "$j" "$v"`, "/Users/me")).toBe("roguescientist research verify $j $v")
    expect(calmCommand(`set -euo pipefail ↵ python x.py`, "/Users/me")).toBe("python x.py"); expect(calmCommand("set -e", "/Users/me")).toBe("set -e")
    // a variable that is not followed by one of Rogue Scientist's commands is the variable it was
    expect(calmCommand(`"$PY" train.py "$out"`, "/Users/me")).toBe("$PY train.py $out"); expect(calmCommand(`echo "a $b c"`, "/Users/me")).toBe(`echo "a $b c"`)
  })
  test("a program given by its whole path is named by its file, and the person's home is ~", () => {
    expect(calmCommand("/Users/me/work/.venv/bin/python train.py --out /Users/me/work/out", "/Users/me")).toBe("python train.py --out ~/work/out")
    expect(calmCommand("cd /tmp/x && /opt/tools/bin/solver run", "/Users/me")).toBe("cd /tmp/x && solver run")
    // what a command is started with is not what is run; a setting given to "export" or "env" is its argument and stays
    expect(calmCommand("VECLIB_MAXIMUM_THREADS=1 OPENBLAS_NUM_THREADS=1 /Users/me/x/.venv/bin/python -B scratch/search.py shift", "/Users/me")).toBe("python -B scratch/search.py shift")
    expect(calmCommand("ls ↵ A=1 /usr/bin/python3 t.py; B='x y' make", "/Users/me")).toBe("ls ↵ python3 t.py; make")
    expect(calmCommand("export A=1", "/Users/me")).toBe("export A=1"); expect(calmCommand("A=1", "/Users/me")).toBe("A=1"); expect(calmCommand("x --lr=0.1 run", "/Users/me")).toBe("x --lr=0.1 run")
  })
  test("a script handed over inline is named by what it is given to and how long it is, not by its first words", () => {
    const command = "/Users/me/.venv/bin/python -B - <<'PY'\nfrom hashlib import sha256\nprint(1)\nPY"
    expect(calmCommand("/Users/me/.venv/bin/python -B - <<'PY' ↵ from hashlib imp…", "/Users/me", command)).toBe("python -B · 2 lines given inline")
    expect(calmCommand("cat > scratch/run.py <<EOF ↵ import os", "/Users/me", "cat > scratch/run.py <<EOF\nimport os\nEOF\nls")).toBe("cat > scratch/run.py · 1 line given inline")
    expect(calmCommand("python3 - <<PY ↵ print(1)", "/Users/me")).toBe("python3 · text given inline")
    // what only looks like one is left as it is
    expect(calmCommand("echo $((1 << 3))", "/Users/me")).toBe("echo $((1 << 3))"); expect(calmCommand("ls ↵ rg 'a << b' x", "/Users/me")).toBe("ls ↵ rg 'a << b' x")
  })
})
