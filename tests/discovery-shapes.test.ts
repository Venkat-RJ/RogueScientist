/**
 * History files are written by other programs, whose formats change without notice. These tests take a
 * conversation in each format a reader knows and put something else in the place of one field at a time:
 * every field, at every depth, replaced by each kind of value a JSON file can hold. Whatever the field,
 * reading must not fail, every item must be something the transcript can show, and the rest of the
 * conversation must still be read.
 */
import { describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { Item } from "../src/core/types"
import { claudeHistory, parseClaudeTranscript } from "../src/discovery/claude"
import { parseCodexRollout } from "../src/discovery/codex"
import { opencodeHistory, piHistory } from "../src/discovery/others"
import { tempDir } from "./helpers"

const j = JSON.stringify
const T = "2026-10-01T00:00:00.000Z"
/** What can stand where a reader expects something else. The last one cannot be turned into text: String() throws on it. */
const ODD: unknown[] = [null, 5, "", "text", true, [], [null], [5], {}, { toString: 5 }]

type Path = Array<string | number>
function* paths(node: unknown, at: Path = []): Generator<Path> {
  if (node === null || typeof node !== "object") return
  for (const key of Object.keys(node)) { const next = [...at, Array.isArray(node) ? Number(key) : key]; yield next; yield* paths((node as any)[key], next) }
}
/** Every copy of `records` in which one field of one record holds something else. */
function* oneFieldWrong(records: object[]): Generator<{ what: string; records: any[] }> {
  for (const i of records.keys()) for (const path of paths(records[i])) for (const odd of ODD) {
    const copy = structuredClone(records) as any[]
    let at = copy[i]
    for (const key of path.slice(0, -1)) at = at[key]
    at[path.at(-1)!] = odd
    yield { what: `record ${i}, ${path.join(".")} = ${j(odd)}`, records: copy }
  }
}

const TOOL_KINDS = ["exec", "edit", "read", "search", "fetch", "think", "agent", "mcp", "other"], TOOL_STATUS = ["pending", "running", "ok", "error", "denied", "cancelled"]
/** What is wrong with items as the transcript view and the store take them: the first problem of each item, in words. */
function unshowable(items: Item[]): string[] {
  const out: string[] = [], time = (v: unknown) => typeof v === "number" && Number.isFinite(v), text = (v: unknown) => typeof v === "string"
  items.forEach((it: any, i) => {
    const wrong = !it || typeof it !== "object" ? "is not an item"
      : !text(it.id) || !it.id ? "has no id" : !time(it.ts) ? "has no time"
      : ["user", "assistant", "reasoning", "notice"].includes(it.kind) ? (!text(it.text) ? "has no text" : it.model !== undefined && !text(it.model) ? "has a model that is not text" : "")
      : it.kind !== "tool" ? "is of an unknown kind"
      : !text(it.tool) || !text(it.title) ? "has no tool name or title" : !TOOL_KINDS.includes(it.toolKind) || !TOOL_STATUS.includes(it.status) ? "has an unknown kind or status"
      : ["output", "diff"].some(k => it[k] !== undefined && !text(it[k])) ? "has output or a diff that is not text" : ["endedAt", "exitCode"].some(k => it[k] !== undefined && !time(it[k])) ? "has an end time or exit code that is not a number" : ""
    if (wrong) out.push(`item ${i} ${wrong}: ${j(it)?.slice(0, 200)}`)
  })
  if (new Set(items.map(i => i.id)).size !== items.length) out.push(`ids repeat: ${j(items.map(i => i.id))}`)
  return out
}
/** Reads every variant of `records` followed by `last`, and says what went wrong: a failure, an item that cannot be shown, or the answer in `last` missing. */
async function readEveryVariant(records: object[], last: object, read: (records: any[]) => Item[] | Promise<Item[]>) {
  const problems: string[] = []
  let tried = 0
  for (const variant of oneFieldWrong(records)) {
    tried++
    try {
      const items = await read([...variant.records, last]), wrong = unshowable(items)
      if (wrong.length) problems.push(`${variant.what}: ${wrong[0]}`)
      else if (!items.some(i => i.kind === "assistant" && i.text === "the end")) problems.push(`${variant.what}: the answer after it was not read`)
    } catch (e) { problems.push(`${variant.what}: reading failed with ${(e as Error).message.split("\n")[0]}`) }
  }
  return { tried, problems: problems.slice(0, 6), failed: problems.length }
}
const kinds = (items: Item[]) => items.map(i => (i.kind === "tool" ? `tool:${i.title}:${i.status}` : `${i.kind}:${i.text}`))
/** Lines that are JSON but not a record at all. */
const NOT_RECORDS = ["null", "5", "\"text\"", "true", "[]", "[null]", "{}"]

describe("Claude Code transcripts with something unexpected in them", () => {
  const records = [
    { type: "user", uuid: "u1", sessionId: "s", cwd: "/w", timestamp: T, message: { role: "user", content: "question" } },
    { type: "user", uuid: "u2", sessionId: "s", cwd: "/w", timestamp: T, message: { role: "user", content: [{ type: "text", text: "and another" }] } },
    { type: "assistant", uuid: "a1", sessionId: "s", cwd: "/w", timestamp: T, message: { role: "assistant", model: "m", content: [
      { type: "thinking", thinking: "hm" }, { type: "text", text: "answer" },
      { type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/w/a.ts", old_string: "a", new_string: "b" } },
      { type: "tool_use", id: "t2", name: "Bash", input: { command: "ls" } },
      { type: "tool_use", id: "t3", name: "MultiEdit", input: { file_path: "/w/a.ts", edits: [{ old_string: "a", new_string: "b" }] } },
      { type: "tool_use", id: "t4", name: "Write", input: { file_path: "/w/b.ts", content: "c" } },
      { type: "tool_use", id: "t5", name: "Grep", input: { pattern: "p", path: "/w/src" } }] } },
    { type: "user", uuid: "u3", sessionId: "s", cwd: "/w", timestamp: T, message: { role: "user", content: [
      { type: "tool_result", tool_use_id: "t1", content: "updated" },
      { type: "tool_result", tool_use_id: "t2", content: [{ type: "text", text: "a.ts" }, { type: "image" }], is_error: true }] } },
    { type: "user", uuid: "u4", isMeta: true, timestamp: T, message: { role: "user", content: "meta" } },
    { type: "assistant", uuid: "a2", isSidechain: true, timestamp: T, message: { role: "assistant", content: [{ type: "text", text: "from a subagent" }] } },
  ]
  const last = { type: "assistant", uuid: "last", timestamp: T, message: { role: "assistant", model: "m", content: [{ type: "text", text: "the end" }] } }
  const read = (all: object[]) => parseClaudeTranscript(all.map(r => j(r)).join("\n"), "/w")

  test("the conversation as Claude Code writes it reads as before", () => {
    expect(kinds(read([...records, last]))).toEqual(["user:question", "user:and another", "reasoning:hm", "assistant:answer", "tool:Edit a.ts:ok", "tool:ls:error", "tool:Edit a.ts:cancelled", "tool:Write b.ts:cancelled", "tool:Search p in src:cancelled", "assistant:the end"])
    expect(unshowable(read([...records, last]))).toEqual([])
  })

  test("any one field holding something else: reading goes on, and what is read can be shown", async () => {
    const { tried, problems, failed } = await readEveryVariant(records, last, read)
    expect(tried).toBeGreaterThan(700)
    expect([failed, problems]).toEqual([0, []])
  })

  test("what is odd is left out or shown plainly, and what follows it in the same record is still read", () => {
    const said = (content: unknown[]) => kinds(read([{ type: "assistant", uuid: "odd", message: { content: [...content, { type: "text", text: "after" }] } }, last]))
    expect(said([null])).toEqual(["assistant:after", "assistant:the end"])
    expect(said([{ type: "text", text: 5 }, { type: "thinking", thinking: ["x"] }])).toEqual(["assistant:after", "assistant:the end"])
    // a tool call without a name or an id is still a tool call that happened
    expect(said([{ type: "tool_use", id: "t1" }])).toEqual(["tool:tool:cancelled", "assistant:after", "assistant:the end"])
    expect(said([{ type: "tool_use", name: "Bash", input: { command: "ls" } }, { type: "tool_use", name: "Bash", input: { command: "pwd" } }])).toEqual(["tool:ls:cancelled", "tool:pwd:cancelled", "assistant:after", "assistant:the end"])
    // an edit whose texts are not text is still shown; whether with a diff is for the diff helper to say, but never with one that is not text
    const edit = read([{ type: "assistant", uuid: "odd", message: { content: [{ type: "tool_use", id: "t1", name: "Edit", input: { file_path: "/w/a.ts", old_string: "a", new_string: 5 } }] } }, last])[0] as Extract<Item, { kind: "tool" }>
    expect([edit.title, edit.toolKind, edit.diff === undefined || typeof edit.diff === "string"]).toEqual(["Edit a.ts", "edit", true])
    for (const line of NOT_RECORDS) expect([line, kinds(parseClaudeTranscript(`${line}\n${j(last)}`, "/w"))]).toEqual([line, ["assistant:the end"]])
  })

  test("a record whose time cannot be read has no time, which is not the same as being left out", () => {
    // items with NaN for a time were dropped when the conversation was opened, since nothing compares as earlier than NaN
    for (const timestamp of [1_790_000_000_000, "yesterday afternoon", { at: T }, null, undefined]) {
      const items = read([{ ...records[0], timestamp }, { ...last, timestamp }])
      expect(items.map(i => [i.kind, i.ts])).toEqual([["user", 0], ["assistant", 0]])
    }
    expect(read([last])[0]!.ts).toBe(Date.parse(T))
  })

  test("the list: any one field holding something else still leaves the session listed, with details the index can hold", async () => {
    const root = join(tempDir(), "projects"), dir = join(root, "-w"), file = join(dir, "s.jsonl")
    mkdirSync(dir, { recursive: true })
    const named = [...records, last, { type: "ai-title", sessionId: "s", aiTitle: "Named by the model" }]
    const problems: string[] = []
    let tried = 0
    for (const variant of oneFieldWrong(named)) {
      tried++
      writeFileSync(file, variant.records.map(r => j(r)).join("\n") + "\n")
      const { changed } = await claudeHistory(root).scan(new Map())
      const s = changed[0] as any, words = (v: unknown) => typeof v === "string" && !!v.trim()
      const sound = changed.length === 1 && words(s.nativeId) && words(s.cwd) && words(s.title) && (s.model === undefined || words(s.model)) && Number.isFinite(s.updatedAt) && (s.createdAt === undefined || Number.isFinite(s.createdAt))
      if (!sound) problems.push(`${variant.what}: ${j(changed.map(c => [c.nativeId, c.cwd, c.title, c.model, String(c.updatedAt), String(c.createdAt)]))}`)
    }
    expect(tried).toBeGreaterThan(700)
    expect(problems.slice(0, 6)).toEqual([])
  })
})

describe("Codex session files with something unexpected in them", () => {
  const done = (item: object) => ({ timestamp: T, type: "event_msg", payload: { type: "item_completed", started_at_ms: 1_790_000_000_000, completed_at_ms: 1_790_000_001_000, item } })
  const newer = [
    done({ type: "UserMessage", id: "i1", content: [{ type: "text", text: "question" }] }),
    done({ type: "AgentMessage", id: "i2", content: ["answer"] }),
    done({ type: "Reasoning", id: "i3", summary_text: ["thought"] }),
    done({ type: "CommandExecution", id: "i4", command: ["/bin/zsh", "-lc", "ls"], status: "completed", exit_code: 0, aggregated_output: "a.ts" }),
    done({ type: "CommandExecution", id: "i5", command: "git status", status: "declined" }),
    done({ type: "McpToolCall", id: "i6", server: "db", tool: "query", arguments: { q: "x" }, status: "completed", result: { content: [{ type: "text", text: "rows" }], isError: false } }),
    done({ type: "Extension", kind: "web.search", id: "i7", query: "q", results: [{ domain: "example.com", snippet: "found" }] }),
    { timestamp: T, type: "event_msg", payload: { type: "turn_aborted" } },
    { timestamp: T, type: "response_item", payload: { type: "custom_tool_call", name: "apply_patch", call_id: "c1", input: "*** Begin Patch" } },
  ]
  const older = [
    { timestamp: T, type: "event_msg", payload: { type: "user_message", message: "do it" } },
    { timestamp: T, type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "do it" }] } },
    { timestamp: T, type: "response_item", payload: { type: "function_call", name: "shell", call_id: "c1", arguments: { command: ["bash", "-lc", "echo hi"] } } },
    { timestamp: T, type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: j({ output: "hi\n", metadata: { exit_code: 0 } }) } },
    { timestamp: T, type: "response_item", payload: { type: "local_shell_call", call_id: "c2", input: { cmd: "ls" } } },
    { timestamp: T, type: "response_item", payload: { type: "custom_tool_call", name: "apply_patch", call_id: "c3", input: "*** Begin Patch" } },
    { timestamp: T, type: "response_item", payload: { type: "custom_tool_call_output", call_id: "c3", output: [{ type: "text", text: "applied" }] } },
    { timestamp: T, type: "response_item", payload: { type: "function_call", name: "lookup", call_id: "c4", arguments: "{\"q\":\"x\"}" } },
    { timestamp: T, type: "response_item", payload: { type: "message", role: "assistant", id: "m1", content: [{ type: "output_text", text: "done" }] } },
  ]
  const lastNewer = done({ type: "AgentMessage", id: "last", content: ["the end"] })
  const lastOlder = { timestamp: T, type: "response_item", payload: { type: "message", role: "assistant", id: "last", content: [{ type: "output_text", text: "the end" }] } }
  const read = (all: object[]) => parseCodexRollout(all.map(r => j(r)).join("\n"))

  test("both file styles as Codex writes them read as before", () => {
    expect(kinds(read([...newer, lastNewer]))).toEqual(["user:question", "assistant:answer", "reasoning:thought", "tool:ls:ok", "tool:git status:denied", "tool:db › query:ok", "tool:Web search q:ok", "notice:Turn interrupted", "tool:Apply patch:ok", "assistant:the end"])
    expect(kinds(read([...older, lastOlder]))).toEqual(["user:do it", "tool:echo hi:ok", "tool:ls:cancelled", "tool:Apply patch:ok", "tool:lookup:cancelled", "assistant:done", "assistant:the end"])
    expect([...unshowable(read([...newer, lastNewer])), ...unshowable(read([...older, lastOlder]))]).toEqual([])
  })

  test("any one field holding something else: reading goes on, and what is read can be shown", async () => {
    const a = await readEveryVariant(newer, lastNewer, read), b = await readEveryVariant(older, lastOlder, read)
    expect(a.tried).toBeGreaterThan(700); expect(b.tried).toBeGreaterThan(400)
    expect([a.failed, a.problems, b.failed, b.problems]).toEqual([0, [], 0, []])
  })

  test("what is odd is left out or shown plainly", () => {
    const item = (it: object) => kinds(read([done(it), lastNewer]))
    expect(item({ type: "CommandExecution", id: "c", command: ["sh", "-c", 5], status: "completed" })).toEqual(["tool:5:ok", "assistant:the end"])
    expect(item({ type: "Extension", kind: "web.search", id: "w", query: "q", results: "none" })).toEqual(["tool:Web search q:ok", "assistant:the end"])
    expect(item({ type: "AgentMessage", id: 7, content: [{ type: "text", text: { nested: true } }, "said"] })).toEqual(["assistant:said", "assistant:the end"])
    const call = read([{ type: "response_item", payload: { type: "function_call", name: 5, call_id: "c1", arguments: { command: ["bash", "-lc", 5] } } }, lastOlder])[0] as Extract<Item, { kind: "tool" }>
    expect([call.tool, call.title, call.toolKind]).toEqual(["tool", "5", "exec"])
    for (const line of NOT_RECORDS) expect([line, kinds(parseCodexRollout(`${line}\n${j(lastNewer)}`)), kinds(parseCodexRollout(`${line}\n${j(lastOlder)}`))]).toEqual([line, ["assistant:the end"], ["assistant:the end"]])
  })

  test("times that cannot be read are no time", () => {
    for (const odd of [1_790_000_000_000, "soon", null, { at: T }]) {
      expect(read([{ ...lastOlder, timestamp: odd }]).map(i => i.ts)).toEqual([0])
      expect(read([{ timestamp: odd, type: "event_msg", payload: { type: "item_completed", completed_at_ms: "soon", started_at_ms: "soon", item: { type: "CommandExecution", id: "c", command: "ls", status: "completed", exit_code: "0" } } }]).map(i => [i.ts, (i as any).endedAt, (i as any).exitCode])).toEqual([[0, 0, undefined]])
    }
    expect(read([lastNewer]).map(i => i.ts)).toEqual([1_790_000_001_000])
  })
})

describe("Pi session files with something unexpected in them", () => {
  const records = [
    { type: "session", id: "pi-1", cwd: "/w", timestamp: T },
    { type: "message", id: "a", timestamp: T, message: { role: "user", content: [{ type: "text", text: "question" }, { type: "image", data: "x" }] } },
    { type: "message", id: "b", timestamp: T, message: { role: "assistant", content: "answer" } },
    { type: "message", id: "c", timestamp: T, message: { role: "user", content: "and another" } },
  ]
  const last = { type: "message", id: "z", timestamp: T, message: { role: "assistant", content: "the end" } }
  const root = join(tempDir(), "sessions"), file = join(root, "--w--", "one.jsonl")
  mkdirSync(join(root, "--w--"), { recursive: true })
  const source = piHistory(root)
  const read = (all: Array<object | string>) => { writeFileSync(file, all.map(r => (typeof r === "string" ? r : j(r))).join("\n")); return source.load({ path: file } as any) }

  test("any one field holding something else: reading goes on, and what is read can be shown", async () => {
    expect(kinds(await read([...records, last]))).toEqual(["user:question", "assistant:answer", "user:and another", "assistant:the end"])
    const { tried, problems, failed } = await readEveryVariant(records, last, read)
    expect(tried).toBeGreaterThan(200)
    expect([failed, problems]).toEqual([0, []])
    for (const line of NOT_RECORDS) expect([line, kinds(await read([line, j(last)]))]).toEqual([line, ["assistant:the end"]])
    expect((await read([{ ...last, timestamp: 1_790_000_000_000 }, { ...last, id: 5 }])).map(i => [i.id, i.ts])).toEqual([["z", 0], ["p0", Date.parse(T)]])
  })

  test("the list: any one field holding something else never fails the scan, and what is listed the index can hold", async () => {
    const problems: string[] = []
    for (const variant of oneFieldWrong(records)) {
      writeFileSync(file, variant.records.map(r => j(r)).join("\n"))
      try {
        // a reader of its own each time: one reader does not read a file again that had nothing to list and has not changed since
        const { changed } = await piHistory(root).scan(new Map())
        const unsound = changed.filter((s: any) => typeof s.nativeId !== "string" || !s.nativeId || typeof s.cwd !== "string" || typeof s.title !== "string" || !s.title.trim())
        if (unsound.length) problems.push(`${variant.what}: ${j(unsound.map(s => [s.nativeId, s.cwd, s.title]))}`)
        // only the id and a first prompt make a session: without either it is not listed, with both it is
        const header = variant.records[0], listable = header?.type === "session" && typeof header.id === "string" && !!header.id.trim()
        if (changed.length !== (listable ? 1 : 0)) problems.push(`${variant.what}: listed ${changed.length} session(s)`)
      } catch (e) { problems.push(`${variant.what}: the scan failed with ${(e as Error).message.split("\n")[0]}`) }
    }
    expect(problems.slice(0, 6)).toEqual([])
  })
})

describe("OpenCode conversations with something unexpected in them", () => {
  const parts = [
    { type: "reasoning", text: "thought" },
    { type: "tool", tool: "bash", state: { status: "completed", title: "ls src", input: { command: "ls src" }, output: "parser.ts" } },
    { type: "tool", name: "execute", state: { status: "error", content: [{ type: "text", text: "failed" }] } },
    { type: "text", text: "answer" },
  ]
  const failure = { error: { name: "APIError", data: { message: "no credit left" } } }
  const last = { type: "text", text: "the end" }
  const sessionColumns = "id text PRIMARY KEY, parent_id text, directory text NOT NULL, title text, model text, time_created integer NOT NULL, time_updated integer NOT NULL, time_archived integer"

  test("older layout: any one field of a part or of a failed turn holding something else leaves the rest readable", async () => {
    const file = join(tempDir(), "opencode.db"), db = new Database(file)
    db.run(`CREATE TABLE session (${sessionColumns})`)
    db.run("CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)")
    db.run("CREATE TABLE part (id text PRIMARY KEY, message_id text NOT NULL, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)")
    db.run("INSERT INTO session VALUES ('s1', NULL, '/w', 'One', NULL, 1, 2, NULL)")
    const source = opencodeHistory(file)
    // the records are the parts of one answer, then a turn that failed, then the answer that must still be read
    const read = (all: any[]) => {
      db.run("DELETE FROM message"); db.run("DELETE FROM part")
      db.run("INSERT INTO message VALUES ('m1', 's1', 1, 1, ?)", [j({ role: "assistant" })])
      all.slice(0, parts.length).forEach((p, i) => db.run("INSERT INTO part VALUES (?, 'm1', 's1', 1, 1, ?)", [`p${i}`, j(p)]))
      db.run("INSERT INTO message VALUES ('m2', 's1', 2, 2, ?)", [j(all[parts.length])])
      db.run("INSERT INTO message VALUES ('m3', 's1', 3, 3, ?)", [j({ role: "assistant" })])
      db.run("INSERT INTO part VALUES ('pz', 'm3', 's1', 3, 3, ?)", [j(all[parts.length + 1])])
      return source.load({ nativeId: "s1" } as any)
    }
    try {
      expect(kinds(await read([...parts, failure, last]))).toEqual(["reasoning:thought", "tool:ls src:ok", "tool:execute:error", "assistant:answer", "notice:no credit left", "assistant:the end"])
      const { tried, problems, failed } = await readEveryVariant([...parts, failure], last, read)
      expect(tried).toBeGreaterThan(200)
      expect([failed, problems]).toEqual([0, []])
    } finally { db.close() }
  })

  test("newer layout: the same", async () => {
    const file = join(tempDir(), "opencode.db"), db = new Database(file)
    db.run(`CREATE TABLE session_v2 (${sessionColumns})`)
    db.run("CREATE TABLE session_message (id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, seq integer NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)")
    db.run("CREATE TABLE session_part (message_id text NOT NULL, session_id text NOT NULL, ordinal integer NOT NULL, type text NOT NULL, call_id text, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL, PRIMARY KEY (message_id, ordinal))")
    db.run("INSERT INTO session_v2 VALUES ('s1', NULL, '/w', 'One', NULL, 1, 2, NULL)")
    const source = opencodeHistory(file)
    const asked = { text: "question" }
    // the records are a prompt, the parts of one answer, then a turn that failed, then the answer that must still be read
    const read = (all: any[]) => {
      db.run("DELETE FROM session_message"); db.run("DELETE FROM session_part")
      db.run("INSERT INTO session_message VALUES ('u1', 's1', 'user', 1, 1, 1, ?)", [j(all[0])])
      db.run("INSERT INTO session_message VALUES ('a1', 's1', 'assistant', 2, 2, 2, ?)", [j({})])
      all.slice(1, 1 + parts.length).forEach((p, i) => db.run("INSERT INTO session_part VALUES ('a1', 's1', ?, 'x', NULL, 1, 1, ?)", [i, j(p)]))
      db.run("INSERT INTO session_message VALUES ('a2', 's1', 'assistant', 3, 3, 3, ?)", [j(all[1 + parts.length])])
      db.run("INSERT INTO session_message VALUES ('a3', 's1', 'assistant', 4, 4, 4, ?)", [j({})])
      db.run("INSERT INTO session_part VALUES ('a3', 's1', 0, 'text', NULL, 4, 4, ?)", [j(all[2 + parts.length])])
      return source.load({ nativeId: "s1" } as any)
    }
    try {
      expect(kinds(await read([asked, ...parts, failure, last]))).toEqual(["user:question", "reasoning:thought", "tool:ls src:ok", "tool:execute:error", "assistant:answer", "notice:no credit left", "assistant:the end"])
      const { tried, problems, failed } = await readEveryVariant([asked, ...parts, failure], last, read)
      expect(tried).toBeGreaterThan(200)
      expect([failed, problems]).toEqual([0, []])
    } finally { db.close() }
  })
})
