import { describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Discovery } from "../src/discovery"
import { antigravityHistory, antigravityTime, opencodeHistory, piHistory } from "../src/discovery/others"
import { readForeignDb } from "../src/discovery/types"
import { Store } from "../src/store/db"
import { tempDir } from "./helpers"

const j = JSON.stringify
const sessionColumns = "id text PRIMARY KEY, parent_id text, directory text NOT NULL, title text, model text, time_created integer NOT NULL, time_updated integer NOT NULL, time_archived integer"

// The shapes here were taken from real databases written by OpenCode 1.19 and 2.4, Pi and Antigravity; the content is invented.
describe("histories of agents that are not driven natively", () => {
  test("OpenCode, older layout: messages and parts", async () => {
    const file = join(tempDir(), "opencode.db")
    const db = new Database(file)
    db.run(`CREATE TABLE session (${sessionColumns})`)
    db.run("CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)")
    db.run("CREATE TABLE part (id text PRIMARY KEY, message_id text NOT NULL, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)")
    db.run("INSERT INTO session VALUES ('s1', NULL, '/work/app', 'Tidy the parser', ?, 1000, 2000, NULL)", [j({ providerID: "acme", modelID: "model-one" })])
    db.run("INSERT INTO session VALUES ('s2', 's1', '/work/app', 'a helper', NULL, 1000, 2000, NULL)") // started by s1
    db.run("INSERT INTO session VALUES ('s3', NULL, '/work/app', 'put away', NULL, 1000, 2000, 1500)") // archived
    const message = (id: string, role: string, ts: number, extra = {}) => db.run("INSERT INTO message VALUES (?, 's1', ?, ?, ?)", [id, ts, ts, j({ role, ...extra })])
    const part = (id: string, mid: string, data: unknown) => db.run("INSERT INTO part VALUES (?, ?, 's1', 1, 1, ?)", [id, mid, j(data)])
    message("m1", "user", 1); part("p1", "m1", { type: "text", text: "tidy the parser" })
    message("m2", "assistant", 2)
    part("p2", "m2", { type: "reasoning", text: "look first" })
    part("p3", "m2", { type: "tool", tool: "bash", state: { status: "completed", title: "ls src", input: { command: "ls src" }, output: "parser.ts" } })
    part("p4", "m2", { type: "tool", tool: "edit", state: { status: "error", input: { path: "x" } } })
    part("p5", "m2", { type: "text", text: "done" })
    message("m3", "assistant", 3, { error: { name: "APIError", data: { message: "no credit left" } } }) // failed before producing anything
    db.close()
    const source = opencodeHistory(file, true)
    const { changed } = await source.scan(new Map())
    expect(changed.map(c => [c.nativeId, c.title, c.cwd, c.model, c.updatedAt, c.resumable])).toEqual([["s1", "Tidy the parser", "/work/app", "model-one", 2000, true]])
    const items = await source.load(changed[0]!)
    expect(items.map(i => i.kind)).toEqual(["user", "reasoning", "tool", "tool", "assistant", "notice"])
    expect(items[2]).toMatchObject({ title: "ls src", status: "ok", output: "parser.ts" })
    expect(items[3]).toMatchObject({ tool: "edit", status: "error" })
    expect(items[5]).toMatchObject({ level: "error", text: "no credit left" })
    expect((await source.scan(new Map([[changed[0]!.path, 2000]]))).changed).toEqual([]) // unchanged since last time
    expect((await source.scan(new Map([["gone#x", 1]]))).removed).toEqual(["gone#x"])
  })

  test("OpenCode, newer layout: conversations that exist only in the second set of tables are listed and readable", async () => {
    const file = join(tempDir(), "opencode.db")
    const db = new Database(file)
    db.run(`CREATE TABLE session (${sessionColumns})`)
    db.run(`CREATE TABLE session_v2 (${sessionColumns})`)
    db.run("CREATE TABLE message (id text PRIMARY KEY, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)")
    db.run("CREATE TABLE part (id text PRIMARY KEY, message_id text NOT NULL, session_id text NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)")
    db.run("CREATE TABLE session_message (id text PRIMARY KEY, session_id text NOT NULL, type text NOT NULL, seq integer NOT NULL, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL)")
    db.run("CREATE TABLE session_part (message_id text NOT NULL, session_id text NOT NULL, ordinal integer NOT NULL, type text NOT NULL, call_id text, time_created integer NOT NULL, time_updated integer NOT NULL, data text NOT NULL, PRIMARY KEY (message_id, ordinal))")
    // an old conversation carried over into both session tables, and a new one that only the newer table knows
    for (const t of ["session", "session_v2"]) db.run(`INSERT INTO ${t} VALUES ('old', NULL, '/work/a', 'Earlier work', NULL, 10, 20, NULL)`)
    db.run("INSERT INTO session_v2 VALUES ('new', NULL, '/work/b', NULL, ?, 30, 40, NULL)", [j({ providerID: "acme", id: "model-two", variant: "high" })])
    db.run("INSERT INTO message VALUES ('om1', 'old', 1, 1, ?)", [j({ role: "user" })]); db.run("INSERT INTO part VALUES ('op1', 'om1', 'old', 1, 1, ?)", [j({ type: "text", text: "old question" })])
    const message = (id: string, type: string, seq: number, data: unknown) => db.run("INSERT INTO session_message VALUES (?, 'new', ?, ?, ?, ?, ?)", [id, type, seq, seq, seq, j(data)])
    const part = (mid: string, ordinal: number, data: any) => db.run("INSERT INTO session_part VALUES (?, 'new', ?, ?, NULL, 1, 1, ?)", [mid, ordinal, data.type, j(data)])
    message("a2", "assistant", 30, {}); part("a2", 1, { type: "text", text: "all done" }); part("a2", 0, { type: "reasoning", text: "wrap up" }) // written out of order on purpose
    message("u1", "user", 5, { text: "run the build", time: { created: 1 } })
    message("a1", "assistant", 8, { model: { providerID: "acme", id: "model-two" } })
    part("a1", 0, { type: "reasoning", text: "need to run it" })
    part("a1", 1, { type: "tool", id: "call_1", name: "execute", state: { status: "completed", input: { code: "make" }, content: [{ type: "text", text: "built in 2s" }] } })
    message("i1", "idle", 14, { outcome: "succeeded" })
    message("y1", "synthetic", 20, { text: "background job finished", description: "job done" })
    message("a3", "assistant", 40, { error: { type: "provider_error", message: "rate limited" }, content: [] })
    db.close()
    const source = opencodeHistory(file)
    const { changed } = await source.scan(new Map())
    expect(changed.map(c => [c.nativeId, c.title, c.model, c.resumable]).sort()).toEqual([["new", "OpenCode session", "model-two", false], ["old", "Earlier work", undefined, false]])
    const fresh = await source.load(changed.find(c => c.nativeId === "new")!)
    expect(fresh.map(i => `${i.kind}:${(i as any).text ?? (i as any).title}`)).toEqual([
      "user:run the build", "reasoning:need to run it", "tool:execute", "reasoning:wrap up", "assistant:all done", "notice:rate limited"])
    expect(fresh[2]).toMatchObject({ status: "ok", output: "built in 2s", input: { code: "make" } })
    expect(new Set(fresh.map(i => i.id)).size).toBe(fresh.length)
    expect((await source.load(changed.find(c => c.nativeId === "old")!)).map(i => (i as any).text)).toEqual(["old question"]) // still read from where it lives
  })

  test("a database with an unknown layout is reported, not silently shown as empty", async () => {
    const dir = tempDir(), file = join(dir, "opencode.db")
    const db = new Database(file); db.run("CREATE TABLE something_else (id text)"); db.close()
    const store = new Store(join(dir, "roguescientist.db"))
    const state = await new Discovery(store, () => true, [opencodeHistory(file)]).refresh()
    expect(state.errors["acp:opencode"]).toContain("layout Rogue Scientist does not know")
    store.close()
  })

  test("another application's database is never written to, even when it cannot be opened the ordinary way", async () => {
    const dir = join(tempDir(), "app"); mkdirSync(dir)
    const file = join(dir, "opencode.db")
    const db = new Database(file)
    db.run("PRAGMA journal_mode = WAL")
    db.run(`CREATE TABLE session (${sessionColumns})`)
    db.run("INSERT INTO session VALUES ('s1', NULL, '/work/app', 'Locked away', NULL, 1, 2, NULL)")
    db.run("PRAGMA wal_checkpoint(TRUNCATE)") // fold the write-ahead log back into the main file
    db.close()
    for (const side of ["-wal", "-shm"]) rmSync(file + side, { force: true }) // as left behind by an application that shut down cleanly
    const before = readFileSync(file)
    let ordinary = "opened"
    chmodSync(dir, 0o500)
    try { const plain = new Database(file, { readonly: true }); try { plain.query("SELECT 1 FROM session").get() } finally { plain.close() } } catch (e) { ordinary = (e as Error).message } finally { chmodSync(dir, 0o700) }
    expect(ordinary).toContain("unable to open") // the situation this test is about really occurs here
    chmodSync(dir, 0o500) // nothing can be created next to the database now, which an ordinary read-only open of this kind of database needs
    try {
      expect(readdirSync(dir)).toEqual(["opencode.db"])
      const { changed } = await opencodeHistory(file).scan(new Map())
      expect(changed.map(c => c.title)).toEqual(["Locked away"])
      expect(readForeignDb(file, d => (d.query("SELECT count(*) n FROM session").get() as any).n)).toBe(1)
      expect(readdirSync(dir)).toEqual(["opencode.db"])
      expect(readFileSync(file).equals(before)).toBe(true)
    } finally { chmodSync(dir, 0o700) }
  })

  test("Antigravity: conversations are listed with their real dates, helpers are left out, contents are not claimed", async () => {
    const file = join(tempDir(), "conversation_summaries.db")
    const db = new Database(file)
    db.run("CREATE TABLE conversation_summaries (conversation_id text, title text NOT NULL DEFAULT '', preview text NOT NULL DEFAULT '', last_modified_time datetime NOT NULL, workspace_uris text NOT NULL, parent_conversation_id text NOT NULL DEFAULT '', nesting_depth integer NOT NULL DEFAULT 0)")
    db.run("INSERT INTO conversation_summaries VALUES ('c1', 'Plan the release', 'Plan', '2026-11-18 17:34:01.347824+00:00', ?, '', 0)", [j(["file:///work/app%20one"])])
    db.run("INSERT INTO conversation_summaries VALUES ('c2', '', 'Only a preview', '2026-11-25 14:40:16+00:00', '[]', '', 0)")
    db.run("INSERT INTO conversation_summaries VALUES ('c3', 'helper', '', '2026-11-25 14:40:16+00:00', '[]', 'c1', 1)")
    db.close()
    const source = antigravityHistory(file)
    const { changed } = await source.scan(new Map())
    expect(changed.map(c => [c.nativeId, c.title, c.cwd, new Date(c.updatedAt).toISOString(), c.resumable])).toEqual([
      ["c1", "Plan the release", "/work/app one", "2026-11-18T17:34:01.347Z", false],
      ["c2", "Only a preview", "", "2026-11-25T14:40:16.000Z", false],
    ])
    expect((await source.scan(new Map(changed.map(c => [c.path, c.fileMtime])))).changed).toEqual([])
    expect((await source.load(changed[0]!))[0]).toMatchObject({ kind: "notice", level: "info" })
    // the same moment written as seconds, milliseconds and microseconds, and things that are not dates at all
    expect([1_795_023_241, 1_795_023_241_347, 1_795_023_241_347_824].map(antigravityTime)).toEqual([1_795_023_241_000, 1_795_023_241_347, 1_795_023_241_347])
    expect([undefined, null, "", "soon", {}].map(antigravityTime)).toEqual([0, 0, 0, 0, 0])
  })

  test("Pi: session files are listed by their first prompt and read without the tool chatter", async () => {
    const root = join(tempDir(), "sessions"), dir = join(root, "--work-app--"); mkdirSync(dir, { recursive: true })
    const file = join(dir, "2026-01-01_one.jsonl")
    writeFileSync(file, [
      j({ type: "session", id: "pi-1", cwd: "/work/app" }),
      "{broken",
      j({ type: "message", id: "a", timestamp: "2026-01-01T00:00:00Z", message: { role: "user", content: [{ type: "text", text: "rename the module" }, { type: "image", data: "…" }] } }),
      j({ type: "message", id: "b", timestamp: "2026-01-01T00:00:05Z", message: { role: "assistant", content: [{ type: "toolCall", name: "bash" }] } }),
      j({ type: "message", id: "c", timestamp: "2026-01-01T00:00:09Z", message: { role: "assistant", content: "renamed" } }),
    ].join("\n"))
    writeFileSync(join(dir, "no-header.jsonl"), j({ type: "message", message: { role: "user", content: "orphan" } }))
    writeFileSync(join(dir, "notes.txt"), "not a session")
    const source = piHistory(root, true)
    const { changed } = await source.scan(new Map())
    expect(changed.map(c => [c.nativeId, c.title, c.cwd, c.resumable])).toEqual([["pi-1", "rename the module", "/work/app", true]])
    expect((await source.load(changed[0]!)).map(i => [i.kind, i.id, (i as any).text])).toEqual([["user", "a", "rename the module"], ["assistant", "c", "renamed"]])
    expect(piHistory(join(root, "nowhere")).exists()).toBe(false)
  })

  test("Pi: an entry that cannot be read costs only itself, not the other sessions", async () => {
    const root = join(tempDir(), "sessions"), dir = join(root, "--work-app--"), locked = join(root, "--locked--"); mkdirSync(dir, { recursive: true }); mkdirSync(locked)
    const session = (id: string) => [j({ type: "session", id, cwd: "/work/app" }), j({ type: "message", id: "a", message: { role: "user", content: `prompt of ${id}` } })].join("\n")
    writeFileSync(join(dir, "one.jsonl"), session("pi-1"))
    symlinkSync(join(dir, "gone.jsonl"), join(dir, "two.jsonl")) // a link to a file that is no longer there
    mkdirSync(join(dir, "three.jsonl")) // a folder named like a session
    writeFileSync(join(dir, "four.jsonl"), "") // a session file with nothing in it yet
    writeFileSync(join(dir, "five.jsonl"), session("pi-5")); chmodSync(join(dir, "five.jsonl"), 0o000) // a file that may not be read
    writeFileSync(join(locked, "six.jsonl"), session("pi-6")); chmodSync(locked, 0o000) // a folder that may not be read
    try {
      let enforced = true // permissions do not hold back an administrator: then the two protected sessions are simply read
      try { readdirSync(locked); enforced = false } catch { /* as intended */ }
      const store = new Store(join(tempDir(), "roguescientist.db"))
      const state = await new Discovery(store, () => true, [piHistory(root)]).refresh()
      expect(state.errors).toEqual({})
      expect(store.native().map(s => s.nativeId).sort()).toEqual(enforced ? ["pi-1"] : ["pi-1", "pi-5", "pi-6"])
      store.close()
    } finally { chmodSync(locked, 0o700); chmodSync(join(dir, "five.jsonl"), 0o600) }
  })

  test("Pi: a session that starts with a pasted screenshot is listed by its first prompt", async () => {
    const root = join(tempDir(), "sessions"), dir = join(root, "--work-app--"); mkdirSync(dir, { recursive: true })
    // the first prompt is one record longer than the 256 KB read from the start of a file for the list
    writeFileSync(join(dir, "one.jsonl"), [
      j({ type: "session", id: "pi-1", cwd: "/work/app" }),
      j({ type: "message", id: "a", message: { role: "user", content: [{ type: "image", data: "A".repeat(400 * 1024) }, { type: "text", text: "what is in this screenshot?" }] } }),
      j({ type: "message", id: "b", message: { role: "assistant", content: "a cat" } }),
    ].join("\n"))
    const source = piHistory(root)
    const { changed } = await source.scan(new Map())
    expect(changed.map(c => [c.nativeId, c.title, c.cwd])).toEqual([["pi-1", "what is in this screenshot?", "/work/app"]])
    expect((await source.load(changed[0]!)).map(i => [i.kind, (i as any).text])).toEqual([["user", "what is in this screenshot?"], ["assistant", "a cat"]])
  })

  test("Pi: a file with nothing to list is not read again until it changes", async () => {
    const root = join(tempDir(), "sessions"), dir = join(root, "--work-app--"), file = join(dir, "one.jsonl"); mkdirSync(dir, { recursive: true })
    const header = j({ type: "session", id: "pi-1", cwd: "/work/app" }), when = new Date(1_790_000_000_000)
    writeFileSync(file, header); utimesSync(file, when, when) // a session that was only just started
    const source = piHistory(root)
    expect((await source.scan(new Map())).changed).toEqual([])
    // the file now holds a prompt, but still carries the time it had when it was read
    writeFileSync(file, [header, j({ type: "message", id: "a", message: { role: "user", content: "a prompt after all" } })].join("\n")); utimesSync(file, when, when)
    expect((await source.scan(new Map())).changed).toEqual([])
    const later = new Date(when.getTime() + 60_000); utimesSync(file, later, later)
    expect((await source.scan(new Map())).changed.map(c => [c.nativeId, c.title])).toEqual([["pi-1", "a prompt after all"]])
  })
})
