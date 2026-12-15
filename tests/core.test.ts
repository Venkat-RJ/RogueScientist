import { describe, expect, test } from "bun:test"
import { reduceItems, settleOpen, TYPED_KEPT } from "../src/core/reduce"
import type { AgentEvent, Item, OpenOptions, Provider } from "../src/core/types"
import { clockLine } from "../src/core/format"
import { Lab } from "../src/core/lab"
import { type TurnEnd } from "../src/core/session-types"
import { Store, StoreError } from "../src/store/db"
import { simProvider } from "../src/providers/sim"
import { makeLab, tempDir, until } from "./helpers"
import { join } from "node:path"
import { writeFileSync } from "node:fs"

describe("transcript reducer", () => {
  test("streams text then settles it", () => {
    let items: Item[] = []
    items = reduceItems(items, { type: "text-delta", id: "a", text: "Hel" })
    items = reduceItems(items, { type: "text-delta", id: "a", text: "lo" })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ kind: "assistant", text: "Hello", streaming: true })
    items = reduceItems(items, { type: "text", id: "a", text: "Hello." })
    expect(items[0]).toMatchObject({ text: "Hello.", streaming: false })
  })
  test("tool lifecycle and unfinished tools at turn end", () => {
    let items: Item[] = []
    items = reduceItems(items, { type: "tool-start", id: "t", tool: "shell", toolKind: "exec", title: "ls" })
    items = reduceItems(items, { type: "tool-update", id: "t", appendOutput: "a\n" })
    items = reduceItems(items, { type: "tool-update", id: "t", appendOutput: "b\n" })
    expect(items[0]).toMatchObject({ status: "running", output: "a\nb\n" })
    items = reduceItems(items, { type: "turn-end", reason: "cancelled" })
    expect(items[0]).toMatchObject({ status: "cancelled" })
    expect(items[1]).toMatchObject({ kind: "notice", text: "Cancelled" })
  })
  test("ignores updates for unknown tools", () => {
    const items: Item[] = []
    expect(reduceItems(items, { type: "tool-end", id: "x", status: "ok" })).toBe(items)
  })
  test("an id the agent uses again on a later connection starts a new entry; the earlier one is not rewritten", () => {
    // an agent that numbers its replies per process starts from 1 again when it is restarted
    const earlier: Item[] = [
      { kind: "assistant", id: "t1-a", ts: 1, text: "FIRST ANSWER" },
      { kind: "tool", id: "t1-run", ts: 2, tool: "shell", toolKind: "exec", title: "ls", status: "ok" },
      { kind: "user", id: "u2", ts: 3, text: "again", source: "user" },
    ]
    const from = earlier.length // where the entries of the new connection begin
    let items = reduceItems(earlier, { type: "text-delta", id: "t1-a", text: "second " }, 10, from)
    items = reduceItems(items, { type: "text-delta", id: "t1-a", text: "answer" }, 11, from)
    items = reduceItems(items, { type: "tool-start", id: "t1-run", tool: "shell", toolKind: "exec", title: "pwd" }, 12, from)
    items = reduceItems(items, { type: "tool-update", id: "t1-run", appendOutput: "/w\n" }, 13, from)
    items = reduceItems(items, { type: "tool-end", id: "t1-run", status: "error", exitCode: 1 }, 14, from)
    items = reduceItems(items, { type: "text", id: "t1-a", text: "second answer." }, 15, from)
    expect(items.slice(0, 3)).toEqual(earlier)
    expect(items.slice(3)).toMatchObject([
      { kind: "assistant", id: "t1-a~2", ref: "t1-a", ts: 10, text: "second answer.", streaming: false },
      { kind: "tool", id: "t1-run~2", ref: "t1-run", ts: 12, title: "pwd", status: "error", exitCode: 1, output: "/w\n" },
    ])
    expect(new Set(items.map(i => i.id)).size).toBe(items.length) // the store keeps one row per id
    // within one connection an id means the same entry for as long as the connection lasts
    expect(reduceItems(earlier, { type: "text", id: "t1-a", text: "the same answer, finished" }, 20)[0]).toMatchObject({ id: "t1-a", text: "the same answer, finished" })
  })
  test("one id used for a message, its reasoning and a tool gives three entries, and later events still reach each", () => {
    let items: Item[] = []
    items = reduceItems(items, { type: "reasoning-delta", id: "m1", text: "think" }, 1)
    items = reduceItems(items, { type: "text-delta", id: "m1", text: "ans" }, 2)
    items = reduceItems(items, { type: "tool-start", id: "m1", tool: "shell", toolKind: "exec", title: "ls" }, 3)
    items = reduceItems(items, { type: "reasoning", id: "m1", text: "thinking" }, 4)
    items = reduceItems(items, { type: "text", id: "m1", text: "answer" }, 5)
    items = reduceItems(items, { type: "tool-end", id: "m1", status: "ok", output: "a" }, 6)
    expect(items).toMatchObject([
      { kind: "reasoning", id: "m1", text: "thinking", streaming: false },
      { kind: "assistant", id: "m1~2", ref: "m1", text: "answer", streaming: false },
      { kind: "tool", id: "m1~3", ref: "m1", status: "ok", output: "a" },
    ])
    expect(items).toHaveLength(3)
  })
  test("a turn that ends settles its own tools; what an earlier turn left open is not made to look finished", () => {
    let items: Item[] = [
      { kind: "user", id: "u1", ts: 1, text: "edit the cache", source: "user" },
      { kind: "tool", id: "old", ts: 2, tool: "edit", toolKind: "edit", title: "Edit src/cache.ts", status: "running" }, // nobody answered its request
      { kind: "user", id: "u2", ts: 3, text: "continue please", source: "user" },
    ]
    items = reduceItems(items, { type: "tool-start", id: "new", tool: "shell", toolKind: "exec", title: "ls" }, 4)
    items = reduceItems(items, { type: "turn-end", reason: "completed" }, 5)
    // the agent never said how "new" ended: a completed turn does not make that a success
    expect(items.filter(i => i.kind === "tool")).toMatchObject([{ id: "old", status: "running" }, { id: "new", status: "unreported", endedAt: 5 }])
    // once the agent process is gone nothing that is open can report back: all of it is closed off, as cancelled
    const closed = settleOpen([...items, { kind: "assistant", id: "a", ts: 6, text: "half an ans", streaming: true }], 7)
    expect(closed.filter(i => i.kind !== "user")).toMatchObject([{ id: "old", status: "cancelled", endedAt: 7 }, { id: "new", status: "unreported", endedAt: 5 }, { id: "a", streaming: false }])
    expect(settleOpen(closed)).toBe(closed)
  })
  test("a finished tool lasts as long as the agent says it ran, not since its row appeared", () => {
    // Codex starts a command's row before it asks for approval: forty seconds of waiting for the answer are not running time
    let items = reduceItems([], { type: "tool-start", id: "t", tool: "shell", toolKind: "exec", title: "make" }, 1_000)
    items = reduceItems(items, { type: "tool-end", id: "t", status: "ok", exitCode: 0, durationMs: 1_500 }, 41_000)
    expect(items[0]).toMatchObject({ ts: 1_000, endedAt: 41_000, runningSince: 39_500 })
    // without the agent's count the row keeps what it had
    items = reduceItems([], { type: "tool-start", id: "u", tool: "shell", toolKind: "exec", title: "ls" }, 1_000)
    expect(reduceItems(items, { type: "tool-end", id: "u", status: "ok" }, 2_000)[0]).not.toHaveProperty("runningSince")
  })
  test("a subagent's state is merged into the row that started it, also after that call has ended; its calls keep its name", () => {
    let items = reduceItems([], { type: "tool-start", id: "spawn", tool: "Task", toolKind: "agent", title: "Scan for TODOs", subagent: { name: "Scan for TODOs", state: "running", task: "Find every TODO" } }, 1)
    items = reduceItems(items, { type: "tool-start", id: "sub-1", tool: "Grep", toolKind: "search", title: "↳ Scan for TODOs: Grep TODO", by: "Scan for TODOs" }, 2)
    items = reduceItems(items, { type: "tool-update", id: "spawn", subagent: { tokens: 1200, tools: 3, said: "Searching src", lastAt: 3, model: undefined } }, 3)
    expect(items[0]).toMatchObject({ status: "running", subagent: { name: "Scan for TODOs", state: "running", task: "Find every TODO", tokens: 1200, tools: 3, said: "Searching src", lastAt: 3 } })
    expect(items[0]).not.toHaveProperty("subagent.model") // what an update leaves out is not wiped
    // a second start of the same call, without the name, does not make the subagent's call the agent's own
    items = reduceItems(items, { type: "tool-start", id: "sub-1", tool: "Grep", toolKind: "search", title: "↳ Scan for TODOs: Grep TODO" }, 4)
    expect(items[1]).toMatchObject({ by: "Scan for TODOs" })
    items = reduceItems(items, { type: "tool-end", id: "spawn", status: "ok", output: "Launched" }, 5)
    items = reduceItems(items, { type: "tool-update", id: "spawn", subagent: { state: "completed", said: "Found 4 TODOs" } }, 9)
    expect(items[0]).toMatchObject({ status: "ok", endedAt: 5, output: "Launched", subagent: { name: "Scan for TODOs", state: "completed", tokens: 1200, said: "Found 4 TODOs" } })
    // a row that never said which subagent it started cannot be given half of one
    const plain = reduceItems([], { type: "tool-start", id: "x", tool: "shell", toolKind: "exec", title: "ls" }, 1)
    expect(reduceItems(plain, { type: "tool-update", id: "x", subagent: { tokens: 5 } }, 2)[0]).not.toHaveProperty("subagent")
  })
  test("a background job is merged by its id, also after its call has ended; another job takes its place once its state is known", () => {
    let items = reduceItems([], { type: "tool-start", id: "b", tool: "Bash", toolKind: "exec", title: "python3 train.py" }, 1)
    items = reduceItems(items, { type: "tool-end", id: "b", status: "ok", output: "Command running in background with ID: j1" }, 2)
    items = reduceItems(items, { type: "tool-update", id: "b", job: { id: "j1", state: "running", outputFile: "/tmp/j1.output", startedAt: 2 } }, 2)
    items = reduceItems(items, { type: "tool-update", id: "b", job: { id: "j1", state: "killed", endedAt: 30 } }, 30)
    expect(items[0]).toMatchObject({ status: "ok", job: { id: "j1", state: "killed", outputFile: "/tmp/j1.output", startedAt: 2, endedAt: 30 } })
    expect(reduceItems(items, { type: "tool-update", id: "b", job: { id: "j2" } }, 31)[0]).toMatchObject({ job: { id: "j1" } }) // no state: nothing to show
    expect(reduceItems(items, { type: "tool-update", id: "b", job: { id: "j2", state: "running" } }, 31)[0]).toMatchObject({ job: { id: "j2", state: "running" } })
    expect(reduceItems(items, { type: "tool-update", id: "b", job: { id: "j2", state: "running" } }, 31)[0]).not.toHaveProperty("job.outputFile")
  })
  test("the turn's end leaves open what still runs by itself: a subagent, a background job, and the calls of a subagent that runs", () => {
    let items: Item[] = [{ kind: "user", id: "u1", ts: 1, text: "scan and train", source: "user" }]
    items = reduceItems(items, { type: "tool-start", id: "task", tool: "Agent", toolKind: "agent", title: "Scan", subagent: { name: "Scan", state: "running" } }, 2)
    items = reduceItems(items, { type: "tool-start", id: "grep", tool: "Grep", toolKind: "search", title: "↳ Scan: Grep TODO", by: "Scan" }, 3)
    items = reduceItems(items, { type: "tool-start", id: "bg", tool: "Bash", toolKind: "exec", title: "train" }, 4)
    items = reduceItems(items, { type: "tool-update", id: "bg", job: { id: "j1", state: "running" } }, 4)
    items = reduceItems(items, { type: "tool-start", id: "lost", tool: "Grep", toolKind: "search", title: "↳ Done: Grep x", by: "Done" }, 5)
    items = reduceItems(items, { type: "turn-end", reason: "completed" }, 6)
    const tools = () => items.filter((i): i is Extract<Item, { kind: "tool" }> => i.kind === "tool")
    expect(tools().map(t => [t.id, t.status])).toEqual([["task", "running"], ["grep", "running"], ["bg", "running"], ["lost", "unreported"]])
    // once the subagent has ended, its calls that are still open are this turn's to settle
    items = reduceItems(items, { type: "tool-update", id: "task", subagent: { state: "completed" } }, 7)
    items = reduceItems(items, { type: "turn-end", reason: "cancelled" }, 8)
    expect(tools().map(t => [t.id, t.status])).toEqual([["task", "cancelled"], ["grep", "cancelled"], ["bg", "running"], ["lost", "unreported"]])
    // the agent process is gone: what it said still runs is stopped with it, and when a job ended is not made up
    const closed = settleOpen(items, 9).filter((i): i is Extract<Item, { kind: "tool" }> => i.kind === "tool")
    expect(closed.find(t => t.id === "bg")).toMatchObject({ status: "cancelled", endedAt: 9, job: { id: "j1", state: "stopped" } })
    expect(closed.find(t => t.id === "bg")).not.toHaveProperty("job.endedAt")
    const ended = reduceItems(items, { type: "tool-end", id: "bg", status: "ok" }, 10)
    expect(settleOpen(ended, 11).find(i => i.id === "bg")).toMatchObject({ status: "ok", endedAt: 10, job: { state: "stopped" } })
    const stillThinking = reduceItems([], { type: "tool-start", id: "t", tool: "Agent", toolKind: "agent", title: "Scan", subagent: { name: "Scan", state: "running" } }, 1)
    expect(settleOpen(stillThinking, 2)[0]).toMatchObject({ status: "cancelled", subagent: { name: "Scan", state: "stopped" } })
  })
  test("while a tool runs, what the agent says of it is kept on its row; once the tool has ended, that changes nothing", () => {
    const script = "python - <<EOF\nprint(1)\nEOF"
    let items = reduceItems([], { type: "tool-start", id: "t", tool: "shell", toolKind: "exec", title: "python - <<EOF", command: script }, 1000)
    expect(items[0]).toMatchObject({ command: script })
    // each report counts whole seconds, so each can start late by up to one: the earliest start is kept
    items = reduceItems(items, { type: "tool-update", id: "t", progress: { elapsedMs: 4000 } }, 5500)
    items = reduceItems(items, { type: "tool-update", id: "t", progress: { elapsedMs: 5000 } }, 6900)
    items = reduceItems(items, { type: "tool-update", id: "t", progress: {} }, 8000)
    expect(items[0]).toMatchObject({ runningSince: 1500, reportedAt: 8000 })
    items = reduceItems(items, { type: "tool-update", id: "t", stdin: "" }, 9000)
    items = reduceItems(items, { type: "tool-update", id: "t", stdin: "" }, 10000)
    for (let k = 0; k < TYPED_KEPT + 2; k++) items = reduceItems(items, { type: "tool-update", id: "t", stdin: `${k}\n` }, 11000 + k)
    const running = items[0] as Extract<Item, { kind: "tool" }>
    expect(running.checks).toEqual({ count: 2, at: 10000 })
    expect(running.typed?.map(x => x.text)).toEqual(Array.from({ length: TYPED_KEPT }, (_, k) => `${k + 2}\n`))
    expect(running).toMatchObject({ status: "running", output: undefined })
    const ended = reduceItems(items, { type: "tool-end", id: "t", status: "ok", exitCode: 0 }, 20000)
    expect(reduceItems(ended, { type: "tool-update", id: "t", stdin: "" }, 21000)).toBe(ended)
    expect(reduceItems(ended, { type: "tool-update", id: "t", progress: { elapsedMs: 30000 } }, 21000)).toBe(ended)
    // an update that also brings output still brings it, without counting the look
    expect(reduceItems(ended, { type: "tool-update", id: "t", stdin: "", appendOutput: "late\n" }, 22000)[0]).toMatchObject({ output: "late\n", checks: { count: 2, at: 10000 }, runningSince: 1500 })
  })
})

describe("lab sessions", () => {
  test("every message a model is sent begins with the time, in the message and never in the instructions", async () => {
    const sent: string[] = [], instructions: Array<string | undefined> = []
    const provider: Provider = { ...simProvider, open(o: OpenOptions) {
      instructions.push(o.instructions)
      const conn = simProvider.open(o), send = conn.send.bind(conn)
      conn.send = text => { sent.push(text); return send(text) }
      return conn
    } }
    const { lab } = await makeLab({}, [provider])
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(s.record.id, "summarize the project"); await lab.waitForTurn(s.record.id)
    // a message of the person's that waited behind a turn says when it was written: "in an hour" means from then
    await lab.send(s.record.id, "and the tests", { at: Date.now() - 5 * 60_000 }); await lab.waitForTurn(s.record.id)
    expect(sent[0]).toMatch(/^Now: [A-Z][a-z]+day \d{4}-\d\d-\d\d \d\d:\d\d( \([^)]+\))?\.\n\nsummarize the project$/)
    expect(sent[1]).toMatch(/^Now: .+\.\n\nThe person wrote this at \d\d:\d\d\.\n\nand the tests$/)
    expect(clockLine(new Date(2026, 11, 15, 14, 9).getTime())).toStartWith("Now: Tuesday 2026-12-15 14:09")
    // the conversation shows the person's words as written, and the instructions, kept the same so the cache holds, carry no time
    expect(s.items.flatMap(i => (i.kind === "user" ? [i.text] : []))).toEqual(["summarize the project", "and the tests"])
    expect(instructions.length).toBeGreaterThan(0); expect(instructions.some(t => t?.includes("Now: "))).toBe(false)
  })
  test("a turn streams, records tools, usage and a native id, and persists", async () => {
    const { lab, store } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(s.record.id, "summarize the project")
    expect(s.record.status).toBe("working")
    await lab.waitForTurn(s.record.id)
    expect(s.record.status).toBe("idle")
    expect(s.record.title).toBe("summarize the project")
    expect(s.record.nativeId).toMatch(/^sim-/)
    expect(s.record.usage?.inputTokens).toBeGreaterThan(0)
    expect(s.items.map(i => i.kind)).toEqual(["user", "reasoning", "tool", "tool", "assistant"])
    const exec = s.items.find(i => i.kind === "tool" && i.toolKind === "exec") as Extract<Item, { kind: "tool" }>
    expect(exec).toMatchObject({ status: "ok", exitCode: 0 })
    expect(store.items(s.record.id)).toHaveLength(5)
    // the log separates what the agent said from what a tool returned
    const events = store.events({ sessionId: s.record.id })
    expect(events.some(e => e.type === "tool.end" && e.source === "tool")).toBe(true)
    expect(events.some(e => e.type === "turn.completed" && e.source === "agent")).toBe(true)
  })

  test("permission requests reach the inbox and wait for the user", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(s.record.id, "edit the cache")
    await until(() => s.record.status === "waiting")
    const open = lab.openAttention()
    expect(open).toHaveLength(1)
    expect(open[0]).toMatchObject({ kind: "permission", title: "Edit src/cache.ts" })
    await lab.respondPermission(s.record.id, s.pending[0]!.id, "allow")
    await lab.waitForTurn(s.record.id)
    expect(lab.openAttention().filter(a => a.kind === "permission")).toHaveLength(0)
    expect(s.items.find(i => i.kind === "tool")).toMatchObject({ status: "ok" })
  })

  test("denying leaves the tool denied", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(s.record.id, "edit the cache")
    await until(() => s.pending.length === 1)
    await lab.respondPermission(s.record.id, s.pending[0]!.id, "deny")
    await lab.waitForTurn(s.record.id)
    expect(s.items.find(i => i.kind === "tool")).toMatchObject({ status: "denied" })
  })

  test("read-only mode denies edits by policy without asking", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp", permissionMode: "read-only" })
    await lab.send(s.record.id, "edit the cache")
    await lab.waitForTurn(s.record.id)
    expect(lab.attention.filter(a => a.kind === "permission")).toHaveLength(0)
    expect(s.items.find(i => i.kind === "tool")).toMatchObject({ status: "denied" })
  })

  test("cancel stops a running turn", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(s.record.id, "slow task")
    await until(() => s.items.some(i => i.kind === "assistant"))
    await lab.cancel(s.record.id)
    await lab.waitForTurn(s.record.id)
    expect(s.record.status).toBe("idle")
    expect(s.items.at(-1)).toMatchObject({ kind: "notice", text: "Cancelled" })
  })

  test("provider failure is an error status and an inbox item, not a crash", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(s.record.id, "please fail")
    await lab.waitForTurn(s.record.id)
    expect(s.record.status).toBe("error")
    expect(s.record.error).toContain("503")
    expect(lab.openAttention()[0]).toMatchObject({ kind: "failed" })
  })

  test("an unknown provider reports clearly", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "gone" }, cwd: "/tmp" })
    await lab.send(s.record.id, "hello")
    expect(s.record.status).toBe("error")
    expect(s.record.error).toContain("not configured")
  })

  test("finished work in the background raises attention; visible work does not", async () => {
    const { lab } = await makeLab()
    const a = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    const b = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    lab.isVisible = id => id === a.record.id
    await Promise.all([lab.send(a.record.id, "one"), lab.send(b.record.id, "two")])
    await Promise.all([lab.waitForTurn(a.record.id), lab.waitForTurn(b.record.id)])
    const open = lab.openAttention()
    expect(open.map(o => o.sessionId)).toEqual([b.record.id])
    expect(open[0]!.kind).toBe("completed")
    lab.markSeen(b.record.id)
    expect(lab.openAttention()).toHaveLength(0)
  })

  test("concurrency limit queues the extra agent", async () => {
    const { lab } = await makeLab({ limits: { max_concurrent_agents: 1 } as any })
    const a = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    const b = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    void lab.send(a.record.id, "one"); void lab.send(b.record.id, "two")
    await until(() => b.queued === true)
    expect(b.items.some(i => i.kind === "tool")).toBe(false)
    await lab.waitForTurn(a.record.id); await lab.waitForTurn(b.record.id)
    expect(b.items.some(i => i.kind === "assistant")).toBe(true)
  })

  test("one that leads does not wait for a slot behind its own sub agent, and another conversation still does", async () => {
    const { lab } = await makeLab({ limits: { max_concurrent_agents: 1 } as any })
    const cwd = tempDir()
    const lead = lab.createSession({ target: { provider: "sim" }, cwd })
    const sub = lab.createSession({ target: { provider: "sim" }, cwd, parentId: lead.record.id })
    const other = lab.createSession({ target: { provider: "sim" }, cwd })
    await lab.send(sub.record.id, "edit the cache module")
    await until(() => sub.pending.length === 1)
    // the sub agent holds the one slot: its lead is let in beside it, a conversation of its own waits
    void lab.send(other.record.id, "answer in words")
    await until(() => other.queued === true)
    void lab.send(lead.record.id, "answer in words")
    await lab.waitForTurn(lead.record.id)
    expect(lead.items.some(i => i.kind === "assistant")).toBe(true)
    expect(lead.items.some(i => i.kind === "notice" && /free slot/.test((i as any).text ?? ""))).toBe(false)
    // the lead's turn ended and freed nothing: the other still waits for the sub agent's slot
    expect(other.queued).toBe(true)
    await lab.respondPermission(sub.record.id, sub.pending[0]!.id, "allow")
    await lab.waitForTurn(sub.record.id); await lab.waitForTurn(other.record.id)
    expect(other.items.some(i => i.kind === "assistant")).toBe(true)
  })

  test("a queued turn measures its start and files only after it gets a slot", async () => {
    const { lab } = await makeLab({ limits: { max_concurrent_agents: 1 } as any })
    const cwd = tempDir()
    const a = lab.createSession({ target: { provider: "sim" }, cwd })
    const b = lab.createSession({ target: { provider: "sim" }, cwd })
    await lab.send(a.record.id, "edit the cache module")
    await until(() => a.pending.length === 1)
    void lab.send(b.record.id, "answer in words")
    await until(() => b.queued === true)
    expect(b.turnStartedAt).toBeUndefined()
    expect(b.listing).toBeUndefined()
    writeFileSync(join(cwd, "written-by-the-first-turn.txt"), "some work")
    await lab.respondPermission(a.record.id, a.pending[0]!.id, "allow")
    await until(() => !!b.listing)
    expect((await b.listing!.list)?.files.has("written-by-the-first-turn.txt")).toBe(true)
    await lab.waitForTurn(b.record.id)
  })

  test("messages typed during a turn are queued and sent afterwards", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    const completed: TurnEnd[] = []
    lab.onTurnEnd.push((_s, end) => { completed.push(end) })
    await lab.send(s.record.id, "first")
    await lab.send(s.record.id, "second")
    await until(() => s.items.filter(i => i.kind === "user").length === 2 && s.record.status === "idle")
    expect(s.items.filter(i => i.kind === "assistant")).toHaveLength(2)
    expect(completed.map(end => end.items.filter(i => i.kind === "user").map(i => i.text))).toEqual([["first"], ["second"]])
    expect(completed[0]!.items.find(i => i.kind === "assistant")?.text).toContain("first")
  })

  test("what Rogue Scientist queues while a turn runs is one line in the chat and one message when the turn ends, with the person's own kept apart", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(s.record.id, "say hello")
    for (const name of ["a", "b", "c"]) await lab.send(s.record.id, `Path "${name}" has ended.`, { source: "collab", from: "Rogue Scientist" })
    await lab.send(s.record.id, "and my own question")
    expect(s.items.flatMap(i => (i.kind === "notice" && i.text.startsWith("Queued") ? [i.text] : []))).toEqual([
      'Queued for when this turn ends: Path "a" has ended. (and what else Rogue Scientist has to report by then)', "Queued for when this turn ends: and my own question",
    ])
    await until(() => s.items.filter(i => i.kind === "user").length === 3 && s.record.status === "idle", 8000)
    expect(s.items.flatMap(i => (i.kind === "user" ? [i.text] : []))).toEqual(["say hello", 'Path "a" has ended.\n\nPath "b" has ended.\n\nPath "c" has ended.', "and my own question"])
  })

  test("a message queued behind a turn that is stopped or fails is not sent: the conversation says so and the text is handed back", async () => {
    const { lab, store } = await makeLab()
    const said = (s: { items: Item[] }) => s.items.flatMap(i => (i.kind === "notice" ? [i.text] : []))
    const typed = (s: { items: Item[] }) => s.items.flatMap(i => (i.kind === "user" ? [i.text] : []))

    const stopped = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(stopped.record.id, "slow count please")
    await until(() => stopped.items.some(i => i.kind === "assistant"))
    await lab.send(stopped.record.id, "queued  follow-up\nwith a second line")
    expect(stopped.backlog.map(b => b.text)).toEqual(["queued  follow-up\nwith a second line"])
    await lab.cancel(stopped.record.id) // Ctrl+C
    expect(stopped.backlog).toEqual([]) // at once: a turn that completes before the stop reaches it must not send it either
    await lab.waitForTurn(stopped.record.id)
    await new Promise(r => setTimeout(r, 50))
    expect(stopped.record.status).toBe("idle")
    expect(typed(stopped)).toEqual(["slow count please"])
    expect(said(stopped)).toEqual(["Queued for when this turn ends: queued follow-up with a second line", "Not sent, because the turn was stopped. Send it again if you still want it: queued follow-up with a second line", "Cancelled"])
    expect(lab.takeUnsent(stopped.record.id)).toEqual(["queued  follow-up\nwith a second line"]) // as typed, for the message box
    expect(lab.takeUnsent(stopped.record.id)).toEqual([]) // handed over once
    expect(store.prompts(1)).toEqual(["queued  follow-up\nwith a second line"]) // and within reach of the prompt history

    const failed = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(failed.record.id, "please fail")
    await lab.send(failed.record.id, "then tell me why")
    expect(await lab.waitForTurn(failed.record.id)).toMatchObject({ reason: "error" })
    await new Promise(r => setTimeout(r, 50))
    expect(failed.record.status).toBe("error")
    expect(typed(failed)).toEqual(["please fail"])
    expect(said(failed)).toContain("Not sent, because the turn failed. Send it again if you still want it: then tell me why")
    expect(lab.takeUnsent(failed.record.id)).toEqual(["then tell me why"])
    lab.flush()
    expect(store.items(failed.record.id)).toEqual(failed.items) // the notice is part of the conversation, also after a restart
  })

  test("a message from another agent that had to wait for a turn is still that agent's message when it is sent", async () => {
    const { lab, store } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(s.record.id, "first")
    await lab.send(s.record.id, "Shared from the reviewer: looks fine", { source: "collab", from: "reviewer" })
    await until(() => s.items.filter(i => i.kind === "user").length === 2 && s.record.status === "idle")
    expect(s.items.filter(i => i.kind === "user")[1]).toMatchObject({ text: "Shared from the reviewer: looks fine", source: "collab", from: "reviewer" })
    expect(store.prompts(5)).toEqual(["first"]) // the person did not type it, so it is not in their prompt history

    // and one that is not sent after all is said so, but is not handed to the person as something they typed
    await lab.send(s.record.id, "slow count please")
    await until(() => s.record.status === "working" && s.items.filter(i => i.kind === "user").length === 3)
    await lab.send(s.record.id, "Shared from the reviewer: one more thing", { source: "collab", from: "reviewer" })
    await lab.cancel(s.record.id); await lab.waitForTurn(s.record.id)
    expect(s.items.some(i => i.kind === "notice" && i.text === "Not sent, because the turn was stopped. Send it again if you still want it: Shared from the reviewer: one more thing")).toBe(true)
    expect(lab.takeUnsent(s.record.id)).toEqual([])
  })

  test("switching provider mid-conversation needs an explicit handoff", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    expect((await lab.retarget(s.record.id, { provider: "other" })).ok).toBe(true) // nothing said yet
    await lab.retarget(s.record.id, { provider: "sim" })
    await lab.send(s.record.id, "hello"); await lab.waitForTurn(s.record.id)
    expect(await lab.retarget(s.record.id, { provider: "other" })).toMatchObject({ ok: false, needsHandoff: true })
    expect((await lab.retarget(s.record.id, { provider: "sim", model: "sim-2" })).ok).toBe(true)
    expect(s.record.model).toBe("sim-2")
    expect(lab.handoffDraft(s.record.id)).toContain("User: hello")
  })

  test("a handoff summary that has to leave out the start of a long conversation leaves out whole messages, never the first half of one", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    const said = (n: number) => `message number ${n}: ${"word ".repeat(60).trim()}`
    for (let n = 1; n <= 8; n++) { await lab.send(s.record.id, said(n)); await lab.waitForTurn(s.record.id) }
    const whole = lab.handoffDraft(s.record.id, 1_000_000)
    expect(whole).not.toContain("omitted"); expect(whole).toContain(`User: ${said(1)}`)
    const draft = lab.handoffDraft(s.record.id, 2500)
    const body = draft.slice(draft.indexOf("\n\n") + 2, draft.lastIndexOf("\n\nContinue from here."))
    expect(body.startsWith("… earlier conversation omitted …\n\n")).toBe(true)
    // what follows the mark starts at the start of a message, and every message that is there is there whole
    const parts = body.slice("… earlier conversation omitted …\n\n".length).split("\n\n")
    expect(parts[0]).toMatch(/^(User: |Assistant: |\[tool )/)
    expect(body).toContain(`User: ${said(8)}`); expect(body).not.toContain(`User: ${said(1)}`)
    for (let n = 1; n <= 8; n++) if (body.includes(`User: message number ${n}:`)) expect(body).toContain(`User: ${said(n)}`)
    expect(body.length).toBeLessThanOrEqual(2500 + "… earlier conversation omitted …\n\n".length)
    expect(whole.endsWith(body.slice("… earlier conversation omitted …\n\n".length) + "\n\nContinue from here.")).toBe(true) // the end of the conversation, unchanged
    const MARK = "… earlier conversation omitted …\n\n"
    const bodyOf = (text: string) => text.slice(text.indexOf("\n\n") + 2, text.lastIndexOf("\n\nContinue from here."))
    // the limit counts what is between the messages too: three messages that fit exactly are all there, and at one character less the first of them is not
    const entries = s.items.flatMap(i => (i.kind === "user" ? [`User: ${i.text}`] : i.kind === "assistant" ? [`Assistant: ${i.text.trim()}`] : i.kind === "tool" ? [`[tool ${i.title} → ${i.status}]`] : []))
    const three = entries.slice(-3).join("\n\n")
    expect(bodyOf(lab.handoffDraft(s.record.id, three.length))).toBe(MARK + three)
    expect(bodyOf(lab.handoffDraft(s.record.id, three.length - 1))).toBe(MARK + entries.slice(-2).join("\n\n"))
    // the last message alone is longer than the whole summary may be: its end is kept, marked, and from the start of a word
    const all = bodyOf(whole)
    for (const limit of [200, 100, 61, 60, 40, 12, 1, 0, -5]) {
      const kept = bodyOf(lab.handoffDraft(s.record.id, limit))
      expect(kept.startsWith(`${MARK}… `)).toBe(true)
      const end = kept.slice(MARK.length + 2)
      expect(end.length).toBeGreaterThan(0); expect(end.length).toBeLessThanOrEqual(Math.max(1, limit))
      expect(all.endsWith(end)).toBe(true) // the end of the last message, unchanged
      if (/\s/.test(end)) expect(all[all.length - end.length - 1]).toMatch(/\s/) // and it begins where a word begins
    }
    expect(bodyOf(lab.handoffDraft(s.record.id, 60))).toBe(`${MARK}… steps:\n\n1. Add a health check\n2. Document the port setting`) // "Next" did not fit whole, so it is not there in part
    // a conversation in which nothing has been said has nothing to hand over: no heading over an empty summary
    const silent = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    expect(lab.handoffDraft(silent.record.id)).toBe("")
    expect(lab.handoffDraft("no such conversation")).toBe("")
  })

  test("restart: sessions and transcripts come back; an interrupted turn is reported honestly", async () => {
    const { lab, store, dir } = await makeLab()
    const done = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(done.record.id, "hello"); await lab.waitForTurn(done.record.id)
    const running = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(running.record.id, "slow")
    lab.flush()
    store.close() // simulate a crash: no shutdown
    const store2 = new Store(join(dir, "roguescientist.db"))
    const lab2 = new Lab({ store: store2, config: lab.loaded, providers: [simProvider] })
    const again = lab2.session(done.record.id)!
    expect(again.items.filter(i => i.kind === "assistant")).toHaveLength(1)
    const interrupted = lab2.session(running.record.id)!
    expect(interrupted.record.status).toBe("idle")
    expect(interrupted.items.at(-1)).toMatchObject({ kind: "notice", level: "warn" })
    // continuing resumes the native session id
    await lab2.refreshProviders()
    await lab2.send(again.record.id, "again"); await lab2.waitForTurn(again.record.id)
    expect(again.record.nativeId).toBe(done.record.nativeId)
  })
})

describe("the store", () => {
  test("whether the database can be written is found out without changing it", () => {
    const store = new Store(join(tempDir(), "roguescientist.db"))
    store.set("kept", { a: 1 })
    const rows = () => store.db.query("SELECT key FROM kv ORDER BY key").all()
    store.writable() // it can: nothing is thrown, and the row it tried is not there afterwards
    expect(rows()).toEqual([{ key: "kept" }])
    store.db.exec("PRAGMA query_only = ON") // every write fails from here on, as with a read-only file or a full disk
    expect(() => store.writable()).toThrow(StoreError)
    expect(() => store.writable()).toThrow(`Could not write to Rogue Scientist's database (${store.path}): attempt to write a readonly database`)
    store.db.exec("PRAGMA query_only = OFF")
    store.writable(); store.set("after", 1) // and the refused attempt left no step open
    expect(rows()).toEqual([{ key: "after" }, { key: "kept" }])
    store.close()
  })

  test("the stamp stands while nothing is written, and moves for a write of this program and of another", () => {
    const path = join(tempDir(), "roguescientist.db")
    const store = new Store(path)
    store.set("kept", 1)
    const first = store.stamp()
    expect(store.get("kept", 0)).toBe(1) // a read moves nothing
    expect(store.stamp()).toBe(first)
    const others = store.stamp("others")
    store.set("kept", 2)
    const own = store.stamp()
    expect(own).not.toBe(first)
    expect(store.stamp("others")).toBe(others) // what this program wrote itself is no news to it
    // a command an agent runs opens the same file by itself: what it writes is seen here
    const other = new Store(path)
    other.set("from a command", 1)
    other.close()
    expect(store.stamp()).not.toBe(own)
    expect(store.stamp("others")).not.toBe(others)
    expect(store.get("from a command", 0)).toBe(1)
    store.close()
  })
})

describe("a conversation that allows everything (the mode a new home starts in)", () => {
  const options = [{ id: "allow", label: "Allow once", kind: "allow" as const }, { id: "deny", label: "Deny", kind: "deny" as const }]

  test("the default config is allow-all: an agent's request is answered with allow as it arrives, nobody is asked, and each one is logged", async () => {
    const { DEFAULT_CONFIG } = await import("../src/config/schema")
    expect(DEFAULT_CONFIG.permission_mode).toBe("allow-all")
    const { lab, store } = await makeLab({ permission_mode: "allow-all" })
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    expect(s.permissionMode).toBe("allow-all")
    await lab.send(s.record.id, "edit the cache"); await lab.waitForTurn(s.record.id)
    expect(s.pending).toEqual([]); expect(lab.attention.filter(a => a.kind === "permission")).toEqual([]) // it never reached the Inbox
    expect(s.items.find(i => i.kind === "tool")).toMatchObject({ title: "Edit src/cache.ts", status: "ok" })
    expect(store.events({ sessionId: s.record.id, type: "permission.auto" }).map(e => [e.source, e.summary])).toEqual([["roguescientist", "Allowed by policy: Edit src/cache.ts"]])
  })

  test("a question put to the person is never answered for them, and a request with no answer that allows it is not allowed", async () => {
    const { lab } = await makeLab({ permission_mode: "allow-all" })
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(s.record.id, "hello"); await lab.waitForTurn(s.record.id)
    ;(lab as any).onEvent(s, { type: "permission", request: { id: "q", tool: "AskUserQuestion", toolKind: "other", title: "Which database?", needsPerson: true, options } } satisfies AgentEvent)
    ;(lab as any).onEvent(s, { type: "permission", request: { id: "no-yes", tool: "Bash", toolKind: "exec", title: "rm -rf build", options: [options[1]!] } } satisfies AgentEvent)
    ;(lab as any).onEvent(s, { type: "permission", request: { id: "plain", tool: "Bash", toolKind: "exec", title: "ls", options } } satisfies AgentEvent)
    expect(s.pending.map(p => p.id)).toEqual(["q", "no-yes"]) // the plain one was allowed; these two wait for a person
    // Rogue Scientist's own questions follow the same rule
    expect(await lab.askPerson(s.record.id, { id: "own", tool: "roguescientist", toolKind: "other", title: "Bring in a helper?", options })).toBe("allow")
    void lab.askPerson(s.record.id, { id: "own2", tool: "roguescientist", toolKind: "other", title: "Which one?", needsPerson: true, options })
    expect(s.pending.map(p => p.id)).toEqual(["q", "no-yes", "own2"])
  })

  test("read-only still refuses, asking can be chosen again for one conversation, and the change is said in the conversation", async () => {
    const { lab } = await makeLab({ permission_mode: "allow-all" })
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    lab.setPermissionMode(s.record.id, "read-only")
    await lab.send(s.record.id, "edit the cache"); await lab.waitForTurn(s.record.id)
    expect(s.items.find(i => i.kind === "tool")).toMatchObject({ status: "denied" }); expect(s.pending).toEqual([])
    lab.setPermissionMode(s.record.id, "ask")
    void lab.send(s.record.id, "edit the cache")
    await until(() => s.record.status === "waiting")
    expect(s.pending.map(p => p.title)).toEqual(["Edit src/cache.ts"])
    await lab.respondPermission(s.record.id, s.pending[0]!.id, "deny"); await lab.waitForTurn(s.record.id)
    const said = s.items.flatMap(i => (i.kind === "notice" ? [i.text] : []))
    expect(said.some(t => t.startsWith("Permission mode: read-only"))).toBe(true); expect(said.some(t => t.startsWith("Permission mode: ask"))).toBe(true)
  })
})
