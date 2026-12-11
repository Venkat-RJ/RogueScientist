import { describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Discovery } from "../src/discovery"
import { claudeHistory, parseClaudeTranscript } from "../src/discovery/claude"
import { codexHistory, parseCodexRollout } from "../src/discovery/codex"
import { cleanTitle, isInjected, readHead, readLine, type HistorySource } from "../src/discovery/types"
import { Store } from "../src/store/db"
import { buildFixtureHome } from "./fixture-home"
import { makeLab, tempDir } from "./helpers"

describe("session discovery (fixture histories in the real on-disk formats)", () => {
  const home = tempDir()
  buildFixtureHome(home)
  const sources = () => [claudeHistory(join(home, ".claude/projects")), codexHistory(join(home, ".codex"))]

  test("indexes Claude Code and Codex sessions with titles, directories and models", async () => {
    const store = new Store(join(tempDir(), "d.db"))
    const d = new Discovery(store, () => true, sources())
    const state = await d.refresh()
    expect(state.counts).toEqual({ claude: 5, codex: 4 }) // sub-agent and archived Codex threads are left out
    const all = store.native({ limit: 50 })
    expect(all[0]!.title).toBe("Add expiry to the cache module")
    expect(all[0]!.cwd).toBe(join(home, "code/webshop")); expect(all[0]!.model).toBe("claude-sonnet-5"); expect(all[0]!.resumable).toBe(true)
    expect(store.native({ search: "flaky" }).map(n => n.provider)).toEqual(["codex"])
    expect(store.native({ cwd: join(home, "code/billing-api") })).toHaveLength(2)
    expect(store.native({ provider: "codex" })).toHaveLength(4)
  })
  test("second scan is incremental and histories are never modified", async () => {
    const store = new Store(join(tempDir(), "d.db"))
    const d = new Discovery(store, () => true, sources())
    await d.refresh()
    const file = store.native({ provider: "claude" })[0]!.path
    const before = { m: statSync(file).mtimeMs, text: readFileSync(file, "utf8") }
    const src = sources()[0]!
    const second = await src.scan(store.nativeMtimes("claude"))
    expect(second.changed).toHaveLength(0); expect(second.removed).toHaveLength(0)
    await d.load(store.native({ provider: "claude" })[0]!)
    expect(statSync(file).mtimeMs).toBe(before.m); expect(readFileSync(file, "utf8")).toBe(before.text)
  })
  test("loads a Claude transcript: prompts, tool calls with results, answers", async () => {
    const store = new Store(join(tempDir(), "d.db"))
    const d = new Discovery(store, () => true, sources())
    await d.refresh()
    const items = await d.load(store.native({ search: "expiry" })[0]!)
    expect(items.filter(i => i.kind === "user").map(i => (i as any).text)).toEqual(["Cached products never expire. Add a TTL to src/cache.ts and cover it with a test.", "Make the default TTL configurable from the environment."])
    const tools = items.filter(i => i.kind === "tool") as any[]
    expect(tools.map(t => t.title)).toEqual(["Read src/cache.ts", "Edit src/cache.ts", "bun test src/cache.test.ts"])
    expect(tools.every(t => t.status === "ok")).toBe(true)
    expect(tools[1].diff).toContain("+  const hit = store.get(key)")
    expect(items.every(i => i.kind !== "user" || (i as any).source === "native-history")).toBe(true)
  })
  test("loads a Codex rollout", async () => {
    const store = new Store(join(tempDir(), "d.db"))
    const d = new Discovery(store, () => true, sources())
    await d.refresh()
    const items = await d.load(store.native({ search: "flaky" })[0]!)
    expect(items.map(i => i.kind)).toEqual(["user", "tool", "assistant"])
    expect((items[1] as any).title).toBe("bun test tests/date.test.ts"); expect((items[1] as any).status).toBe("error")
  })
  test("opening a discovered session continues it under the same native id", async () => {
    const { lab, store } = await makeLab()
    const d = new Discovery(store, () => true, sources())
    await d.refresh()
    const ref = store.native({ search: "expiry" })[0]!
    const sim = { ...lab.providers.get("sim")!, id: "claude" }
    lab.setProviders([sim]); await lab.refreshProviders()
    const s = lab.openNative(ref)
    expect(s.record.origin).toBe("native"); expect(s.record.nativeId).toBe(ref.nativeId)
    expect(lab.openNative(ref).record.id).toBe(s.record.id) // opening twice does not duplicate
    await lab.send(s.record.id, "continue")
    await lab.waitForTurn(s.record.id)
    expect(s.record.nativeId).toBe(ref.nativeId) // the agent was asked to resume, not to start fresh
  })
  test("a missing history directory is simply empty", async () => {
    const store = new Store(join(tempDir(), "d.db"))
    const d = new Discovery(store, () => true, [claudeHistory(join(home, "nope")), codexHistory(join(home, "nope2"))])
    expect((await d.refresh()).counts).toEqual({})
  })
})

describe("parsers on awkward input", () => {
  test("Claude: skips sidechains, meta messages, harness-injected text and broken lines", () => {
    const lines = [
      "{not json",
      JSON.stringify({ type: "user", uuid: "1", timestamp: "2026-01-01T00:00:00Z", message: { content: "<system-reminder>ignore me</system-reminder>" } }),
      JSON.stringify({ type: "user", uuid: "2", isMeta: true, message: { content: "meta" } }),
      JSON.stringify({ type: "user", uuid: "3", isSidechain: true, message: { content: "subagent prompt" } }),
      JSON.stringify({ type: "user", uuid: "4", message: { content: "real question" } }),
      JSON.stringify({ type: "assistant", uuid: "5", message: { model: "m", content: [{ type: "thinking", thinking: "hm" }, { type: "text", text: "answer" }, { type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] } }),
    ]
    const items = parseClaudeTranscript(lines.join("\n"), "/w")
    expect(items.map(i => i.kind)).toEqual(["user", "reasoning", "assistant", "tool"])
    expect((items[3] as any).status).toBe("cancelled") // no result was recorded, so it is not shown as succeeded
  })
  test("Codex: older response-item format", () => {
    const lines = [
      { type: "event_msg", payload: { type: "user_message", message: "do it" } },
      { type: "response_item", payload: { type: "function_call", name: "shell", call_id: "c1", arguments: JSON.stringify({ command: ["bash", "-lc", "echo hi"] }) } },
      { type: "response_item", payload: { type: "function_call_output", call_id: "c1", output: JSON.stringify({ output: "hi\n", metadata: { exit_code: 0 } }) } },
      { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "done" }] } },
    ].map(l => JSON.stringify(l))
    const items = parseCodexRollout(lines.join("\n"))
    expect(items.map(i => i.kind)).toEqual(["user", "tool", "assistant"])
    expect((items[1] as any).title).toBe("echo hi"); expect((items[1] as any).output).toBe("hi\n"); expect((items[1] as any).status).toBe("ok")
  })
  test("titles are cleaned and pasted content is not mistaken for harness text", () => {
    expect(cleanTitle("  Fix   the\nbug  ")).toBe("Fix the bug")
    expect(isInjected("<system-reminder>x</system-reminder>")).toBe(true)
    expect(isInjected("<div>my own html question</div>")).toBe(false)
  })
})

// Found by reading every real history on a well-used machine (637 conversations).
describe("history readers on real-world shapes", () => {
  test("Claude Code: a record written twice is shown once", () => {
    const answer = JSON.stringify({ type: "assistant", uuid: "a1", message: { model: "m", content: [{ type: "text", text: "answer" }] } })
    const call = JSON.stringify({ type: "assistant", uuid: "a2", message: { model: "m", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] } })
    const result = JSON.stringify({ type: "user", uuid: "u2", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "file.txt" }] } })
    const lines = [JSON.stringify({ type: "user", uuid: "u1", message: { content: "question" } }), answer, call, result, answer, call, result,
      // the same tool call under a new record id is still one call
      JSON.stringify({ type: "assistant", uuid: "a3", message: { model: "m", content: [{ type: "tool_use", id: "t1", name: "Bash", input: { command: "ls" } }] } })]
    const items = parseClaudeTranscript(lines.join("\n"), "/w")
    expect(items.map(i => i.kind)).toEqual(["user", "assistant", "tool"])
    expect(new Set(items.map(i => i.id)).size).toBe(items.length)
    expect((items[2] as any).output).toBe("file.txt")
  })

  test("Codex: item ids that repeat from turn to turn stay distinct", () => {
    const reasoning = (text: string) => JSON.stringify({ type: "event_msg", payload: { type: "item_completed", item: { type: "Reasoning", id: "item-8", summary_text: [text] } } })
    const items = parseCodexRollout([reasoning("first thought"), reasoning("second thought"), reasoning("third thought")].join("\n"))
    expect(items.map(i => (i as any).text)).toEqual(["first thought", "second thought", "third thought"])
    expect(items.map(i => i.id)).toEqual(["item-8", "item-8~2", "item-8~3"])
  })

  test("Codex: a very large session is read from its end, not loaded whole", async () => {
    const home = tempDir()
    const dir = join(home, "sessions"); mkdirSync(dir, { recursive: true })
    const path = join(dir, "rollout-big.jsonl")
    const message = (i: number) => JSON.stringify({ type: "event_msg", payload: { type: "item_completed", item: { type: "AgentMessage", id: `m${i}`, content: [{ type: "Text", text: `answer number ${i} ${"x".repeat(180)}` }] } } })
    writeFileSync(path, Array.from({ length: 400 }, (_, i) => message(i)).join("\n") + "\n") // about 110 KB
    const ref = { provider: "codex", nativeId: "big", path, cwd: "/w", title: "big", updatedAt: 1, resumable: true } as any
    const source = codexHistory(home, true, { preview: 4 * 1024, full: 32 * 1024 })
    const preview = await source.load(ref, { tailOnly: true })
    expect(preview.length).toBeGreaterThan(5); expect(preview.length).toBeLessThanOrEqual(40)
    expect((preview.at(-1) as any).text).toStartWith("answer number 399 ")
    const full = await source.load(ref)
    expect(full[0]).toMatchObject({ kind: "notice", level: "info" })
    expect((full[0] as any).text).toContain("Showing the most recent part")
    expect(full.length).toBeLessThan(200) // the first three quarters were never read
    expect((full[1] as any).text).toMatch(/^answer number \d+ x/) // starts at a whole record, not in the middle of one
    expect((full.at(-1) as any).text).toStartWith("answer number 399 ")
    // one enormous record at the end fills the preview window: the reader looks further back instead of showing nothing
    writeFileSync(path, [message(1), message(2), JSON.stringify({ type: "response_item", payload: { type: "noise", blob: "y".repeat(6000) } })].join("\n") + "\n")
    expect((await source.load(ref, { tailOnly: true })).map(i => i.id)).toEqual(["m1", "m2"])
    // a small session is unaffected
    writeFileSync(path, [message(1), message(2)].join("\n") + "\n")
    expect((await source.load(ref)).map(i => i.id)).toEqual(["m1", "m2"])
  })
})

// ── What other programs leave behind is not always what a reader expects ────

const j = JSON.stringify
const STAMP = "2026-10-01T00:00:00.000Z", LATER = "2026-10-01T00:00:05.000Z"
/** A throwaway Claude Code projects folder with one project in it. */
function claudeProject() {
  const root = join(tempDir(), "projects"), dir = join(root, "-w-app")
  mkdirSync(dir, { recursive: true })
  return { root, write: (name: string, lines: string[]) => { const file = join(dir, `${name}.jsonl`); writeFileSync(file, lines.join("\n") + "\n"); return file } }
}
const prompt = (session: string, content: unknown, extra: object = {}) => j({ type: "user", sessionId: session, cwd: "/w/app", timestamp: STAMP, uuid: `u-${session}`, message: { role: "user", content }, ...extra })
const answer = (session: string, text = "ok", extra: object = {}) => j({ type: "assistant", sessionId: session, cwd: "/w/app", timestamp: LATER, uuid: `a-${session}`, message: { role: "assistant", model: "m", content: [{ type: "text", text }] }, ...extra })
/** One refresh of the given readers into a fresh index. */
async function index(sources: HistorySource[]) {
  const store = new Store(join(tempDir(), "d.db")), discovery = new Discovery(store, () => true, sources)
  const state = await discovery.refresh()
  return { store, discovery, state, listed: store.native({ limit: 100 }) }
}
const THREADS = "id TEXT PRIMARY KEY, rollout_path TEXT, created_at INTEGER, updated_at INTEGER, created_at_ms INTEGER, updated_at_ms INTEGER, cwd TEXT, title TEXT, name TEXT, first_user_message TEXT, model TEXT, source TEXT, archived INTEGER DEFAULT 0"

describe("one damaged session does not cost the others their place in the list", () => {
  test("Claude Code: a session whose times cannot be read is listed by its file's time, with every other session", async () => {
    for (const odd of [1_790_000_000_000, "yesterday afternoon"]) {
      const { root, write } = claudeProject()
      for (let i = 0; i < 6; i++) write(`s${i}`, [prompt(`s${i}`, `prompt ${i}`, i === 3 ? { timestamp: odd } : {}), answer(`s${i}`, "ok", i === 3 ? { timestamp: odd } : {})])
      const { store, discovery, state, listed } = await index([claudeHistory(root)])
      expect(state.errors).toEqual({}); expect(state.counts).toEqual({ claude: 6 })
      const damaged = listed.find(s => s.nativeId === "s3")!
      expect(damaged.updatedAt).toBe(Math.floor(statSync(damaged.path).mtimeMs)); expect(damaged.createdAt).toBeUndefined()
      expect(listed.find(s => s.nativeId === "s2")).toMatchObject({ updatedAt: Date.parse(LATER), createdAt: Date.parse(STAMP) })
      // the next scan has nothing left to do, where it used to fail the same way every time
      const again = await discovery.refresh()
      expect(again.errors).toEqual({}); expect(again.counts).toEqual({ claude: 6 })
      expect((await claudeHistory(root).scan(store.nativeMtimes("claude"))).changed).toEqual([])
    }
  })

  test("Claude Code: a detail of the wrong kind costs that detail, not the session and not the list", async () => {
    const reply = (model: unknown) => j({ type: "assistant", sessionId: "x", cwd: "/w/app", timestamp: LATER, uuid: "a-x", message: { role: "assistant", model, content: [{ type: "text", text: "ok" }] } })
    const cases: Array<[what: string, lines: string[], want: [id: string, title: string, model: string | undefined]]> = [
      ["a session id that is a number", [prompt("x", "first prompt", { sessionId: 5 }), answer("x", "ok", { sessionId: 5 })], ["x", "first prompt", "m"]], // the file's name is the id then
      ["a model that is a mapping", [prompt("x", "first prompt"), reply({ id: "m" })], ["x", "first prompt", undefined]],
      ["a custom title that is a number", [prompt("x", "first prompt"), answer("x"), j({ type: "custom-title", customTitle: 5 })], ["x", "first prompt", "m"]],
      ["a custom title that is empty", [prompt("x", "first prompt"), answer("x"), j({ type: "ai-title", aiTitle: "Named by the model" }), j({ type: "custom-title", customTitle: "" })], ["x", "Named by the model", "m"]],
      ["a title of spaces", [prompt("x", "first prompt"), answer("x"), j({ type: "ai-title", aiTitle: "   " })], ["x", "first prompt", "m"]],
    ]
    for (const [what, lines, want] of cases) {
      const { root, write } = claudeProject()
      write("healthy", [prompt("healthy", "healthy prompt"), answer("healthy")]); write("x", lines)
      const { state, listed } = await index([claudeHistory(root)])
      const found = listed.find(s => s.path.endsWith("x.jsonl"))
      expect([what, state.errors, state.counts, found?.nativeId, found?.title, found?.model]).toEqual([what, {}, { claude: 2 }, ...want])
    }
  })

  test("Codex: a thread whose times are not numbers is listed last, with every other thread", async () => {
    const home = tempDir(), db = new Database(join(home, "state_5.sqlite"))
    // columns without a declared type keep whatever is put in them, as another layout of Codex's index might
    db.run(`CREATE TABLE threads (${THREADS.replace(/ INTEGER,/g, ",")})`)
    const thread = (id: string, file: string | null, seconds: unknown, ms: unknown) => db.run("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)", [id, file, seconds, seconds, ms, ms, "/w/app", `thread ${id}`, null, "first message", "m", "cli"] as any)
    for (const i of [0, 1, 3]) thread(`t${i}`, join(home, `r${i}.jsonl`), 1_790_000_000 + i, (1_790_000_000 + i) * 1000)
    thread("t2", join(home, "r2.jsonl"), "soon", "soon")
    thread("t4", null, 1_790_000_009, 1_790_000_009_000) // no session file is named: there is nothing to open, and it used to cost the whole list too
    db.close()
    const { store, discovery, state, listed } = await index([codexHistory(home)])
    expect(state.errors).toEqual({}); expect(state.counts).toEqual({ codex: 4 })
    expect(listed.map(s => [s.nativeId, s.updatedAt])).toEqual([["t3", 1_790_000_003_000], ["t1", 1_790_000_001_000], ["t0", 1_790_000_000_000], ["t2", 0]])
    expect((await discovery.refresh()).errors).toEqual({})
    expect((await codexHistory(home).scan(store.nativeMtimes("codex"))).changed).toEqual([])
  })

  test("Codex: a home folder that cannot be read is reported, and Rogue Scientist still starts", async () => {
    const dir = tempDir(), locked = join(dir, "codex"), file = join(dir, "not-a-folder")
    mkdirSync(locked); writeFileSync(file, "x"); chmodSync(locked, 0o000)
    try {
      let unreadable = true
      try { readdirSync(locked); unreadable = false } catch { /* as intended */ }
      for (const home of unreadable ? [locked, file] : [file]) {
        const source = codexHistory(home)
        expect(source.exists()).toBe(true) // found: only its contents cannot be listed
        const { state } = await index([source]) // setting up the index used to throw here, which stopped Rogue Scientist at startup
        expect(state.counts).toEqual({}); expect(state.errors.codex).toMatch(/EACCES|ENOTDIR/)
      }
    } finally { chmodSync(locked, 0o700) }
    expect(codexHistory(join(dir, "nowhere")).exists()).toBe(false)
  })

  test("an entry the index cannot hold is left out and counted, and the reader's other sessions are listed", async () => {
    const entry = (nativeId: unknown, more: object = {}) => ({ provider: "made-up", nativeId, path: `/h/${j(nativeId)}`, cwd: "/w", title: `session ${j(nativeId)}`, updatedAt: 5, sizeBytes: 1, resumable: false, fileMtime: 5, ...more }) as any
    const reader = (changed: unknown[]): HistorySource => ({ provider: "made-up", label: "Made up", location: "/h", exists: () => true, load: async () => [], scan: async () => ({ removed: [], changed: changed as any }) })
    const many = await index([reader([entry("a"), entry("b", { updatedAt: NaN }), entry("c", { title: undefined }), entry({ id: 1 }), entry("e", { model: { id: "m" }, createdAt: NaN }), entry("f", { cwd: null })])])
    expect(many.listed.map(s => [s.nativeId, s.title, s.model, s.createdAt]).sort()).toEqual([["a", "session \"a\"", undefined, undefined], ["e", "session \"e\"", undefined, undefined]])
    expect(many.state.counts).toEqual({ "made-up": 2 })
    expect(many.state.errors).toEqual({ "made-up": "4 conversations are not listed: their details could not be read." })
    const one = await index([reader([entry("a"), entry("")])])
    expect(one.state.counts).toEqual({ "made-up": 1 })
    expect(one.state.errors).toEqual({ "made-up": "1 conversation is not listed: its details could not be read." })
  })
})

describe("Claude Code: a conversation that starts with a very long record", () => {
  // a pasted screenshot: one record longer than the 256 KB that are read from the start of a file for the list
  const asked = [{ type: "image", source: { type: "base64", media_type: "image/png", data: "A".repeat(400 * 1024) } }, { type: "text", text: "what is in this screenshot?" }]

  test("is listed, with the folder, the time and the session id of that first record", async () => {
    const { root, write } = claudeProject()
    write("small", [prompt("small", "small first prompt"), answer("small")])
    const big = write("big", [prompt("big", asked), answer("big", "a cat"), j({ type: "ai-title", sessionId: "big", aiTitle: "Screenshot question" })])
    expect(statSync(big).size).toBeGreaterThan(256 * 1024)
    const { state, listed } = await index([claudeHistory(root)])
    expect(state.errors).toEqual({}); expect(state.counts).toEqual({ claude: 2 })
    expect(listed.find(s => s.nativeId === "big")).toMatchObject({ title: "Screenshot question", cwd: "/w/app", model: "m", createdAt: Date.parse(STAMP), updatedAt: Date.parse(LATER) })
  })

  test("is listed by its first prompt when nothing at the end of the file names it", async () => {
    const setup = prompt("big", "<local-command-stdout>done</local-command-stdout>", { isMeta: true, uuid: "meta", cwd: "/w/app/started/here" })
    for (const [before, cwd] of [[[], "/w/app"], [[setup], "/w/app/started/here"]] as const) {
      const { root, write } = claudeProject()
      write("big", [...before, prompt("big", asked), answer("big", "a cat")])
      const { state, listed } = await index([claudeHistory(root)])
      expect(state.errors).toEqual({})
      expect(listed.map(s => [s.nativeId, s.title, s.cwd])).toEqual([["big", "what is in this screenshot?", cwd]])
    }
  })

  test("longer than Rogue Scientist reads at once: the folder and the session come from the end of the file, and a file with nothing to list is not read again until it changes", async () => {
    const limits = { head: 2048, tail: 2048, full: 16 * 1024 }, when = new Date(1_790_000_000_000)
    const log = [{ type: "text", text: `a pasted log ${"é".repeat(20 * 1024)}` }] // one record of 40 KB, where at most 16 KB are read at once
    const { root, write } = claudeProject()
    write("named", [prompt("named", log), answer("named", "seen", { cwd: "/w/app/later" }), j({ type: "ai-title", sessionId: "named", aiTitle: "Named at the end" })])
    const unnamed = write("unnamed", [prompt("unnamed", log), answer("unnamed", "seen")])
    utimesSync(unnamed, when, when)
    const source = claudeHistory(root, true, limits)
    const first = await source.scan(new Map())
    expect(first.changed.map(s => [s.nativeId, s.title, s.cwd, s.createdAt, s.updatedAt])).toEqual([["named", "Named at the end", "/w/app/later", undefined, Date.parse(LATER)]])
    // the unnamed file now holds a conversation, but still carries the time it had when it was read
    writeFileSync(unnamed, [prompt("unnamed", "a prompt after all"), answer("unnamed")].join("\n") + "\n"); utimesSync(unnamed, when, when)
    const known = new Map(first.changed.map(s => [s.path, s.fileMtime]))
    expect((await source.scan(known)).changed).toEqual([])
    const changed = new Date(when.getTime() + 60_000); utimesSync(unnamed, changed, changed)
    expect((await source.scan(known)).changed.map(s => [s.nativeId, s.title])).toEqual([["unnamed", "a prompt after all"]])
  })
})

describe("reading the start of a large file", () => {
  test("whole lines only, wherever the window ends, and the record it cuts read to its end", () => {
    const file = join(tempDir(), "f.jsonl"), lines = ["first", "sécond ✓ line", `third ${"é🙂".repeat(20)}`, "fourth"]
    writeFileSync(file, lines.join("\n") + "\n")
    const size = statSync(file).size
    for (let window = 1; window <= size + 2; window++) {
      const head = readHead(file, size, window), whole = head.lines.filter(Boolean)
      expect([window, whole]).toEqual([window, lines.slice(0, whole.length)]) // never part of a line, never a character cut in half
      expect([window, head.cut(1024)]).toEqual([window, lines[whole.length]])
      if (window >= size) expect(whole).toEqual(lines)
    }
    expect(readHead(file, size, 8).cut(17)).toBe("sécond ✓ line") // 17 bytes with its line end
    expect(readHead(file, size, 8).cut(16)).toBeUndefined() // longer than may be read
  })

  test("a line of megabytes is put together across reads without garbling it", () => {
    // 600 KB of two-byte characters, placed so that every read of 256 KB ends in the middle of one
    const file = join(tempDir(), "f.jsonl"), long = `x${"é".repeat(300_000)}`, bytes = Buffer.byteLength(long)
    writeFileSync(file, `\n${long}\nlast line without an end`)
    // said in a few words, so that a failure does not print the line itself
    const got = (max: number) => { const line = readLine(file, 1, max); return line === undefined ? "nothing" : line === long ? "the whole line" : `${line.length} other characters` }
    expect(got(1024 * 1024)).toBe("the whole line")
    expect(got(bytes + 1)).toBe("the whole line") // as far as the line and its end, and no further
    expect(got(bytes)).toBe("nothing") // its end is one byte beyond what may be read
    expect(readLine(file, 2 + bytes, 1024)).toBe("last line without an end")
    expect(readLine(file, 10_000_000, 1024)).toBe("")
  })
})

describe("Codex: the index of a Codex that shut down cleanly", () => {
  test("is read without writing next to it, also when it cannot be opened the ordinary way", async () => {
    const home = join(tempDir(), "codex"); mkdirSync(home)
    const file = join(home, "state_5.sqlite"), db = new Database(file)
    db.run("PRAGMA journal_mode = WAL")
    db.run(`CREATE TABLE threads (${THREADS})`)
    db.run("INSERT INTO threads VALUES (?,?,?,?,?,?,?,?,?,?,?,?,0)", ["t1", join(home, "sessions/r1.jsonl"), 1_790_000_000, 1_790_000_100, 1_790_000_000_000, 1_790_000_100_000, "/w/app", "One thread", null, "first message", "m", "cli"])
    db.run("PRAGMA wal_checkpoint(TRUNCATE)") // fold the write-ahead log back into the main file
    db.close()
    for (const side of ["-wal", "-shm"]) rmSync(file + side, { force: true }) // as left behind by a Codex that shut down cleanly
    const before = readFileSync(file)
    chmodSync(home, 0o500) // nothing can be created next to the index now
    try {
      let ordinary = "opened"
      try { const plain = new Database(file, { readonly: true }); try { plain.query("SELECT 1 FROM threads").get() } finally { plain.close() } } catch (e) { ordinary = (e as Error).message }
      expect(ordinary).toContain("unable to open") // the situation this test is about really occurs here
      const { state, listed } = await index([codexHistory(home)])
      expect(state.errors).toEqual({})
      expect(listed.map(s => [s.nativeId, s.title, s.updatedAt])).toEqual([["t1", "One thread", 1_790_000_100_000]])
      expect(readdirSync(home)).toEqual(["state_5.sqlite"])
      expect(readFileSync(file).equals(before)).toBe(true)
    } finally { chmodSync(home, 0o700) }
  })
})

describe("a title that is too long for the list", () => {
  const face = "\u{1F600}" // one emoji, two places in a string

  test("is cut before an emoji, never through it", () => {
    expect(cleanTitle(`${"a".repeat(98)}${face} and more`)).toBe(`${"a".repeat(98)}…`) // the cut used to fall between its two halves
    expect(cleanTitle(`${"a".repeat(97)}${face} and more`)).toBe(`${"a".repeat(97)}${face}…`) // one that fits is kept
    expect(cleanTitle(face.repeat(50))).toBe(face.repeat(50)) // nothing to cut
    for (let max = 2; max <= 12; max++) for (let lead = 0; lead <= 12; lead++) {
      const title = cleanTitle(`${"a".repeat(lead)}${face.repeat(8)}`, max)
      expect([max, lead, title.isWellFormed(), title.length <= max, title.endsWith("…")]).toEqual([max, lead, true, true, true])
    }
  })

  test("reads back from the index as it was listed", async () => {
    const { root, write } = claudeProject()
    write("s", [prompt("s", `${"a".repeat(98)}${face} and more`), answer("s")])
    const source = claudeHistory(root), found = (await source.scan(new Map())).changed.map(s => s.title)
    expect(found).toEqual([`${"a".repeat(98)}…`])
    expect((await index([source])).listed.map(s => s.title)).toEqual(found)
  })
})
