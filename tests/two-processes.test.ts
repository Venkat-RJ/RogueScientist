/**
 * Two Rogue Scientist processes on one home: a second window, `roguescientist run` in another terminal, `roguescientist status` from a
 * script. The first group stands the second process in with a second store and Lab over the same database file:
 * the mark that says who runs a turn works between two connections exactly as between two processes. The second
 * group starts real processes, because what tells a running process from one that is gone is a lock the
 * operating system holds. Everything runs the simulated agent in throwaway directories.
 */
import { describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { chmodSync, mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Store } from "../src/store/db"
import type { Item } from "../src/core/types"
import { simProvider } from "../src/providers/sim"
import { Emitter } from "../src/providers/emitter"
import { makeLab, tempDir, until, untimed } from "./helpers"

const root = join(import.meta.dir, "..")
const CLOSED = "Rogue Scientist was closed while this turn was running. The agent process ended with it; send a message to continue."
const notices = (items: Item[]) => items.flatMap(i => (i.kind === "notice" ? [i.text] : []))
const answers = (items: Item[]) => items.flatMap(i => (i.kind === "assistant" ? [i.text] : []))
const locks = (dir: string) => readdirSync(dir).filter(f => f.endsWith(".lock"))

/** A Rogue Scientist whose turn waits on a permission request, with everything so far stored. */
async function waiting() {
  const kit = await makeLab()
  const s = kit.lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
  void kit.lab.send(s.record.id, "edit the cache module")
  await until(() => s.pending.length === 1)
  kit.lab.flush()
  return { ...kit, s, id: s.record.id }
}
/** What a Rogue Scientist that starts on the same home gets: its own store and Lab over the same database. */
const another = (dir: string) => makeLab({}, undefined, dir)

describe("two Rogue Scientist processes on one home", () => {
  test("changing the mode from a second window preserves the current turn and tells the agent once", async () => {
    const prompts: string[] = []
    const provider = { ...simProvider, open(options: Parameters<typeof simProvider.open>[0]) {
      const agent = simProvider.open(options)
      const send = agent.send.bind(agent)
      agent.send = async prompt => {
        prompts.push(untimed(prompt))
        if (prompt.endsWith("\n\nreject this send")) throw new Error("Dispatch failed before the agent received the prompt")
        await send(prompt)
      }
      return agent
    } }
    const first = await makeLab({}, [provider])
    const s = first.lab.createSession({ target: { provider: "sim" }, cwd: first.dir })
    const id = s.record.id
    const second = await another(first.dir)
    second.lab.session(id) // both windows opened the idle conversation

    await first.lab.send(id, "edit the cache module")
    await until(() => s.pending.length === 1)
    second.lab.setSpace(id, "laboratory", () => "Now in Laboratory mode.")
    expect(second.store.session(id)).toMatchObject({ status: "waiting", owner: first.store.owner, space: "laboratory" })
    await second.lab.send(id, "This must stay in the draft")
    expect(second.lab.takeUnsent(id)).toEqual(["This must stay in the draft"])
    expect(await first.lab.respondPermission(id, s.pending[0]!.id, "allow")).toBe(true)
    await first.lab.waitForTurn(id)
    await first.lab.send(id, "reject this send")
    expect((await first.lab.waitForTurn(id)).reason).toBe("error")
    await first.lab.send(id, "continue")
    await first.lab.waitForTurn(id)
    await first.lab.send(id, "finish")
    await first.lab.waitForTurn(id)
    expect(prompts).toEqual(["edit the cache module", "Now in Laboratory mode.\n\nreject this send", "Now in Laboratory mode.\n\ncontinue", "finish"])
    expect(first.store.session(id)?.space).toBe("laboratory")
    await first.lab.shutdown(); await second.lab.shutdown()
  })

  test("an older idle connection cannot append agent events after a second window starts its turn", async () => {
    const agents: Emitter[] = []
    const closed: Emitter[] = []
    const provider = { ...simProvider, open() {
      const events = new Emitter()
      agents.push(events)
      return {
        subscribe: events.subscribe,
        async send() {},
        async cancel() {},
        async respondPermission() {},
        async close() { closed.push(events) },
      }
    } }
    const first = await makeLab({}, [provider])
    const second = await makeLab({}, [provider], first.dir)
    const id = first.lab.createSession({ target: { provider: "sim" }, cwd: first.dir }).record.id
    await first.lab.send(id, "first")
    agents[0]!.emit({ type: "text", id: "answer", text: "first answer" })
    agents[0]!.emit({ type: "turn-end", reason: "completed" })
    await second.lab.send(id, "second")
    agents[0]!.emit({ type: "text", id: "late", text: "late reply from superseded connection" })
    expect(closed).toEqual([agents[0]!])
    expect(first.store.session(id)?.owner).toBe(second.store.owner)
    agents[1]!.emit({ type: "text", id: "answer", text: "second answer" })
    agents[1]!.emit({ type: "turn-end", reason: "completed" })
    expect(answers(second.store.items(id))).toEqual(["first answer", "second answer"])
    await first.lab.send(id, "third")
    expect(agents).toHaveLength(3)
    agents[2]!.emit({ type: "turn-end", reason: "completed" })
    await first.lab.shutdown(); await second.lab.shutdown()
  })

  test("the second connection cannot take a session that the first just reserved", async () => {
    const first = await makeLab()
    const s = first.lab.createSession({ target: { provider: "sim" }, cwd: first.dir })
    const id = s.record.id
    const second = await another(first.dir)
    expect(first.store.session(id)?.status).toBe("idle")
    expect(second.store.session(id)?.status).toBe("idle")
    expect(first.store.claimTurn(id, first.store.mark())).toMatchObject({ status: "working", owner: first.store.owner })
    expect(second.store.claimTurn(id, second.store.mark())).toBeUndefined()
    expect(second.store.session(id)?.owner).toBe(first.store.owner)
    first.store.close(); second.store.close()
  })

  test("a stale window cannot restore a deleted conversation by renaming or sending", async () => {
    const first = await makeLab()
    const s = first.lab.createSession({ target: { provider: "sim" }, cwd: first.dir })
    const id = s.record.id
    const second = await another(first.dir)
    second.lab.session(id)
    expect(first.lab.deleteSession(id)).toBe(true)
    second.lab.renameSession(id, "Stale rename")
    await second.lab.send(id, "Stale prompt")
    expect(second.lab.session(id)).toBeUndefined()
    expect(first.store.session(id)).toBeUndefined()
    expect(first.store.items(id)).toEqual([])
    await first.lab.shutdown(); await second.lab.shutdown()
  })

  test("a second one leaves the turn the first is running, and its permission request, as they are", async () => {
    const first = await waiting()
    const before = first.store.items(first.id)
    const second = await another(first.dir) // what `roguescientist status`, `roguescientist run` or a second window does when it starts
    expect(second.store.session(first.id)).toMatchObject({ status: "waiting", owner: first.store.owner })
    expect(second.store.items(first.id)).toEqual(before) // no notice about a closed Rogue Scientist
    expect(second.lab.openAttention().map(a => [a.kind, a.state, a.title])).toEqual([["permission", "open", "Edit src/cache.ts"]])
    expect(first.store.attention().map(a => a.state)).toEqual(["open"])
    // the first goes on as if nobody had looked
    expect(first.s.record.status).toBe("waiting")
    expect(await first.lab.respondPermission(first.id, first.s.pending[0]!.id, "allow")).toBe(true)
    expect(await first.lab.waitForTurn(first.id)).toMatchObject({ reason: "completed" })
    expect(notices(first.store.items(first.id))).toEqual([])
    expect(first.store.session(first.id)).toMatchObject({ status: "idle" })
    expect(first.store.session(first.id)!.owner).toBeUndefined()
  })

  test("a second one shows that turn but does not drive it: it says so instead of queueing, cancelling or waiting for good", async () => {
    const first = await waiting()
    const second = await another(first.dir)
    const view = second.lab.session(first.id)!
    expect(view.elsewhere).toBe(true)
    expect(second.lab.runsElsewhere(first.id)).toBe(true)
    expect(view.record.status).toBe("waiting")

    await second.lab.send(first.id, "and the tests too")
    expect(notices(view.items).at(-1)).toBe("Not sent. This conversation has a turn running in another Rogue Scientist window or command. Send it again when that turn has ended: and the tests too")
    expect(view.items.some(i => i.kind === "user" && i.text === "and the tests too")).toBe(false)
    expect(view.backlog).toEqual([])
    expect(second.lab.takeUnsent(first.id)).toEqual(["and the tests too"]) // for the interface to put back in the message box
    expect(second.lab.takeUnsent(first.id)).toEqual([])
    expect(second.store.prompts(1)).toEqual(["and the tests too"])

    const end = await second.lab.waitForTurn(first.id) // at HEAD plus the recovery fix alone this never resolved
    expect(end.reason).toBe("error"); expect(end.error).toContain("another Rogue Scientist window or command")
    expect(await second.lab.ask(first.id, "anything")).toMatchObject({ reason: "error", output: "" })

    await second.lab.cancel(first.id)
    expect(notices(view.items).at(-1)).toMatch(/^Not stopped\. /)
    expect(await second.lab.respondPermission(first.id, first.s.pending[0]!.id, "allow")).toBe(false)
    expect(notices(view.items).at(-1)).toMatch(/^Not answered\. /)
    second.lab.renameSession(first.id, "mine now")
    expect(notices(view.items).at(-1)).toMatch(/^Not renamed\. /)
    expect(second.lab.deleteSession(first.id)).toBe(false)
    expect(notices(view.items).at(-1)).toMatch(/^Not removed\. /)
    expect((await second.lab.retarget(first.id, { provider: "sim", model: "sim-2" })).ok).toBe(false)
    await second.lab.shutdown() // closing the second window, or the end of `roguescientist resume` in the other terminal

    // none of it reached the turn
    expect(first.store.session(first.id)).toMatchObject({ status: "waiting", owner: first.store.owner, title: "edit the cache module", model: "sim-1" })
    expect(first.s.pending).toHaveLength(1)
    expect(first.lab.openAttention().filter(a => a.kind === "permission")).toHaveLength(1)
    expect(first.store.items(first.id).find(i => i.kind === "tool")).toMatchObject({ status: "running" })
    expect(notices(first.store.items(first.id)).filter(t => t === CLOSED || t === "Cancelled")).toEqual([])
    await first.lab.respondPermission(first.id, first.s.pending[0]!.id, "allow")
    expect(await first.lab.waitForTurn(first.id)).toMatchObject({ reason: "completed" })
    expect(first.s.items.find(i => i.kind === "tool")).toMatchObject({ status: "ok" })
  })

  test("a second one sees when that turn has ended, and either can then continue the conversation without losing an answer", async () => {
    const first = await waiting()
    const second = await another(first.dir)
    const view = second.lab.session(first.id)!
    expect(view.elsewhere).toBe(true)
    await first.lab.respondPermission(first.id, first.s.pending[0]!.id, "allow")
    await first.lab.waitForTurn(first.id)
    await until(() => second.lab.session(first.id)!.record.status === "idle") // it asks the store at most twice a second
    expect(view.elsewhere).toBeUndefined()
    expect(view.items).toEqual(first.store.items(first.id))
    expect(second.lab.openAttention().filter(a => a.kind === "permission")).toEqual([]) // answered in the first, so answered here

    await second.lab.send(first.id, "summarize what changed")
    expect(await second.lab.waitForTurn(first.id)).toMatchObject({ reason: "completed" })
    // the first still holds its copy from before that turn: it takes the store's before it adds to it
    await first.lab.send(first.id, "and what is left to do")
    expect(await first.lab.waitForTurn(first.id)).toMatchObject({ reason: "completed" })
    const stored = first.store.items(first.id)
    expect(stored.flatMap(i => (i.kind === "user" ? [i.text] : []))).toEqual(["edit the cache module", "summarize what changed", "and what is left to do"])
    expect(answers(stored).filter(t => t.startsWith("Here is what I found for"))).toEqual([expect.stringContaining("summarize what changed"), expect.stringContaining("and what is left to do")])
    expect(answers(stored)).toContain("I'll update the cache module.")
    expect(new Set(stored.map(i => i.id)).size).toBe(stored.length)
    expect(first.s.items).toEqual(stored)
    await first.lab.shutdown(); await second.lab.shutdown()
  })

  test("what a second one writes into a conversation the first is running stays where it was written, and is not sorted in among what the first writes later", async () => {
    const first = await waiting() // so far: the message, the agent's first line, the edit that waits for an answer
    const second = await another(first.dir)
    const view = second.lab.session(first.id)!
    await second.lab.send(first.id, "and the tests too") // each of the two says why nothing happened, in the conversation
    await second.lab.cancel(first.id)
    second.lab.flush()
    await first.lab.respondPermission(first.id, first.s.pending[0]!.id, "allow")
    expect(await first.lab.waitForTurn(first.id)).toMatchObject({ reason: "completed" })
    await until(() => second.lab.session(first.id)!.record.status === "idle")
    const told = (items: Item[]) => items.map(i => (i.kind === "notice" ? i.text.split(".")[0]! : i.kind === "assistant" ? i.text : i.kind))
    const order = ["user", "I'll update the cache module.", "tool", "Not sent", "Not stopped", "Done. `get()` now ignores expired entries."]
    expect(told(view.items)).toEqual(order) // both were written before the answer, and both stand before it
    expect(told(first.store.items(first.id))).toEqual(order)
    expect(told(first.store.lastItems(first.id, 3))).toEqual(order.slice(-3)) // the end of a conversation is read in the same order
    // what the first writes next comes after all of it, and a Rogue Scientist that starts later reads the same conversation
    await first.lab.send(first.id, "summarize what changed")
    expect(await first.lab.waitForTurn(first.id)).toMatchObject({ reason: "completed" })
    const stored = first.store.items(first.id)
    expect(told(stored).slice(0, 7)).toEqual([...order, "user"])
    expect(new Set(stored.map(i => i.id)).size).toBe(stored.length)
    await first.lab.shutdown(); await second.lab.shutdown()
    const later = await another(first.dir)
    expect(later.lab.session(first.id)!.items).toEqual(stored)
    await later.lab.shutdown()
  })

  test("a turn left behind by a Rogue Scientist that ended is closed off by the next one, with its tool and its request, and no later turn makes the tool look done", async () => {
    const first = await waiting()
    first.store.close() // the program dies here: no shutdown
    const second = await another(first.dir)
    expect(second.store.session(first.id)).toMatchObject({ status: "idle" })
    expect(second.store.session(first.id)!.owner).toBeUndefined()
    const s = second.lab.session(first.id)!
    expect(s.elsewhere).toBeUndefined()
    expect(s.items.map(i => (i.kind === "tool" ? `tool ${i.status}` : i.kind === "notice" ? i.text : i.kind))).toEqual(["user", "assistant", "tool cancelled", CLOSED])
    expect(second.lab.attention.map(a => [a.kind, a.state, a.resolution])).toEqual([["permission", "dismissed", "Expired when Rogue Scientist was closed"]])
    expect(second.lab.openAttention()).toEqual([])
    // the notice is stored after everything else, not at a position another entry already has
    const seqs = (second.store.db.query("SELECT seq FROM items WHERE session_id = ? ORDER BY seq").all(first.id) as Array<{ seq: number }>).map(r => r.seq)
    expect(seqs).toEqual([1, 2, 3, 4])

    await second.lab.send(first.id, "continue please")
    expect(await second.lab.waitForTurn(first.id)).toMatchObject({ reason: "completed" })
    expect(s.items.find(i => i.kind === "tool" && i.title === "Edit src/cache.ts")).toMatchObject({ status: "cancelled" }) // nobody approved that edit
    expect(answers(s.items)).toEqual(["I'll update the cache module.", expect.stringContaining("continue please")])
    await second.lab.shutdown()
  })

  test("closing Rogue Scientist with a turn running closes off that turn's tools as well, and the next start adds nothing", async () => {
    const first = await waiting()
    await first.lab.shutdown()
    const closed = first.store.items(first.id)
    expect(closed.map(i => (i.kind === "tool" ? `tool ${i.status}` : i.kind === "notice" ? i.text : i.kind))).toEqual(["user", "assistant", "tool cancelled", CLOSED])
    expect(first.store.session(first.id)!.owner).toBeUndefined()
    expect(locks(first.dir)).toEqual([]) // nothing of it is in progress, so it holds no mark
    first.store.close()
    const second = await another(first.dir)
    expect(second.store.items(first.id)).toEqual(closed)
    expect(second.lab.openAttention()).toEqual([]) // the request can no longer be answered
  })

  test("a conversation another Rogue Scientist is running is not recovered by looking at it, and is once that Rogue Scientist is gone", async () => {
    const first = await waiting()
    const second = await another(first.dir)
    expect(second.lab.recentSessions().find(r => r.id === first.id)).toMatchObject({ status: "waiting" })
    const view = second.lab.session(first.id)!
    first.store.close() // the first dies while the second is open
    await until(() => second.lab.session(first.id)!.record.status === "idle")
    expect(view.elsewhere).toBeUndefined()
    expect(notices(view.items)).toEqual([CLOSED])
    expect(view.items.find(i => i.kind === "tool")).toMatchObject({ status: "cancelled" })
    await until(() => second.lab.openAttention().length === 0)
    expect(second.store.attention().map(a => [a.state, a.resolution])).toEqual([["dismissed", "Expired when Rogue Scientist was closed"]])
    await second.lab.shutdown()
  })
})

describe("the mark that says which process runs a turn", () => {
  test("it is held from the first turn until shutdown, seen by other connections, and gone with the process", async () => {
    const dir = tempDir(), path = join(dir, "roguescientist.db")
    const a = new Store(path), b = new Store(path)
    expect(a.owner).toBeUndefined() // a command that only reads takes none
    expect(locks(dir)).toEqual([])
    const mark = a.mark()!
    expect(mark).toMatch(/^p[0-9a-f]{12}$/)
    expect(a.mark()).toBe(mark); expect(a.owner).toBe(mark)
    expect(locks(dir)).toEqual([`roguescientist.db.${mark}.lock`])
    expect(a.heldElsewhere(mark)).toBe(false) // its own
    expect(b.heldElsewhere(mark)).toBe(true)
    expect(b.heldElsewhere(undefined)).toBe(false); expect(b.heldElsewhere("p000000000000")).toBe(false); expect(b.heldElsewhere("../../etc/passwd")).toBe(false)
    a.close()
    await new Promise(r => setTimeout(r, 300)) // a mark seen held is looked at again after a quarter of a second
    expect(b.heldElsewhere(mark)).toBe(false)
    expect(locks(dir)).toEqual([])
    b.close()
  })

  test("a lock file left by a process that was killed is removed by the next start, and one that is held is not", async () => {
    const dir = tempDir(), path = join(dir, "roguescientist.db")
    const a = new Store(path), held = a.mark()!
    writeFileSync(join(dir, "roguescientist.db.p0123456789ab.lock"), "") // what a killed process leaves: the empty file, and no lock on it
    expect(locks(dir).sort()).toEqual([`roguescientist.db.${held}.lock`, "roguescientist.db.p0123456789ab.lock"].sort())
    const b = new Store(path)
    expect(locks(dir)).toEqual([`roguescientist.db.${held}.lock`])
    expect(b.heldElsewhere(held)).toBe(true)
    a.close(); b.close()
  })
})

// ── real processes ──────────────────────────────────────────────────────────

const fixture = join(root, "tests/fixtures/second-process.ts")
/** A throwaway home: HOME and ROGUESCIENTIST_HOME both point into it, only the simulated agent is loaded, and it asks before every action. */
function home() {
  const dir = tempDir("roguescientist-two-"), roguescientist = join(dir, ".roguescientist")
  mkdirSync(roguescientist)
  writeFileSync(join(roguescientist, "config.yaml"), "permission_mode: ask\n")
  return { dir, roguescientist, db: join(roguescientist, "roguescientist.db"), env: { ...process.env, HOME: dir, ROGUESCIENTIST_HOME: roguescientist, ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_SIM_SPEED: "50" } as Record<string, string> }
}
type Home = ReturnType<typeof home>
async function cli(h: Home, ...args: string[]) {
  const p = Bun.spawn(["bun", join(root, "src/main.tsx"), ...args], { cwd: h.dir, env: h.env, stdin: "ignore", stdout: "pipe", stderr: "pipe" })
  const [stdout, stderr, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return { stdout, stderr, code }
}
const helper = (h: Home, ...args: string[]) => Bun.spawn(["bun", fixture, ...args], { cwd: h.dir, env: h.env, stdin: "ignore", stdout: "pipe", stderr: "pipe" })
/** The first line a process prints. */
async function firstLine(p: { stdout: ReadableStream<Uint8Array>; stderr: ReadableStream<Uint8Array> }): Promise<string> {
  const reader = p.stdout.getReader(), decoder = new TextDecoder()
  let text = ""
  for (;;) {
    const { value, done } = await reader.read()
    if (value) text += decoder.decode(value, { stream: true })
    if (text.includes("\n")) break
    if (done) throw new Error(`the helper process ended without a line: ${await new Response(p.stderr).text()}`)
  }
  reader.releaseLock()
  return text.slice(0, text.indexOf("\n"))
}
/** The database as it is on disk, read without going through Rogue Scientist. */
function onDisk(path: string) {
  const db = new Database(path, { readonly: true })
  try {
    return {
      sessions: (db.query("SELECT id, status, owner FROM sessions ORDER BY created_at, id").all() as Array<{ id: string; status: string; owner: string | null }>),
      items: (db.query("SELECT session_id, data FROM items ORDER BY session_id, seq").all() as Array<{ session_id: string; data: string }>).map(r => ({ session: r.session_id, ...(JSON.parse(r.data) as Item) })),
      attention: db.query("SELECT kind, state, resolution FROM attention ORDER BY created_at").all() as Array<{ kind: string; state: string; resolution: string | null }>,
    }
  } finally { db.close() }
}
const T = 60_000

describe("two real Rogue Scientist processes on one home", () => {
  test("roguescientist status reports a request that waits in another process and changes nothing; once that process is killed, the next start closes its turn off", async () => {
    const h = home()
    const first = helper(h, "turn", h.db, "edit the cache module")
    try {
      const { session, owner } = JSON.parse(await firstLine(first)) as { session: string; owner: string }
      const before = onDisk(h.db)
      expect(before.sessions).toEqual([{ id: session, status: "waiting", owner }])
      expect(before.attention).toEqual([{ kind: "permission", state: "open", resolution: null }])

      const status = await cli(h, "status", "--json")
      expect(status.stderr).toBe(""); expect(status.code).toBe(0)
      expect((JSON.parse(status.stdout) as { attention: unknown[] }).attention).toMatchObject([{ kind: "permission", title: "Edit src/cache.ts", sessionId: session }])
      expect(onDisk(h.db)).toEqual(before) // the session is still waiting, the request still open, no notice written
      expect(locks(h.roguescientist)).toEqual([`roguescientist.db.${owner}.lock`]) // and status, which runs nothing, left no mark of its own

      first.kill("SIGKILL"); await first.exited
      expect(locks(h.roguescientist)).toEqual([`roguescientist.db.${owner}.lock`]) // a killed process cannot tidy up: the file stays, the lock on it is gone
      const next = await cli(h, "status", "--json")
      expect(next.code).toBe(0)
      expect((JSON.parse(next.stdout) as { attention: unknown[] }).attention).toEqual([])
      const after = onDisk(h.db)
      expect(after.sessions).toEqual([{ id: session, status: "idle", owner: null }])
      expect(after.attention).toEqual([{ kind: "permission", state: "dismissed", resolution: "Expired when Rogue Scientist was closed" }])
      expect(after.items.map(i => (i.kind === "tool" ? `tool ${i.status}` : i.kind === "notice" ? i.text : i.kind))).toEqual(["user", "assistant", "tool cancelled", CLOSED])
      expect(locks(h.roguescientist)).toEqual([])
    } finally { first.kill("SIGKILL"); await first.exited }
  }, T)

  test("a Rogue Scientist that is open when another one is killed closes that one's turn off without being restarted", async () => {
    const h = home()
    const first = helper(h, "turn", h.db, "edit the cache module")
    try {
      const { session, owner } = JSON.parse(await firstLine(first)) as { session: string; owner: string }
      const second = await makeLab({}, undefined, h.roguescientist) // a window opened while the first one works
      const view = second.lab.session(session)!
      expect(view.elsewhere).toBe(true)
      expect(second.lab.openAttention().map(a => a.kind)).toEqual(["permission"])
      first.kill("SIGKILL"); await first.exited
      expect(locks(h.roguescientist)).toEqual([`roguescientist.db.${owner}.lock`]) // nothing removed the file: what has gone is the lock on it
      await until(() => second.lab.session(session)!.record.status === "idle")
      expect(view.elsewhere).toBeUndefined()
      expect(view.items.map(i => (i.kind === "tool" ? `tool ${i.status}` : i.kind === "notice" ? i.text : i.kind))).toEqual(["user", "assistant", "tool cancelled", CLOSED])
      await until(() => second.lab.openAttention().length === 0)
      expect(onDisk(h.db).attention).toEqual([{ kind: "permission", state: "dismissed", resolution: "Expired when Rogue Scientist was closed" }])
      await second.lab.shutdown(); second.store.close()
    } finally { first.kill("SIGKILL"); await first.exited }
  }, T)

  test("several roguescientist run commands started together on a new home all finish, and none is told Rogue Scientist was closed", async () => {
    const h = home()
    const runs = await Promise.all([1, 2, 3, 4].map(n => cli(h, "run", "--agent", "sim", "--json", `hello number ${n}`)))
    expect(runs.map(r => r.stderr.trim())).toEqual(["", "", "", ""])
    expect(runs.map(r => r.code)).toEqual([0, 0, 0, 0])
    expect(runs.map(r => (JSON.parse(r.stdout.trim().split("\n").at(-1)!) as { reason: string }).reason)).toEqual(["completed", "completed", "completed", "completed"])
    const disk = onDisk(h.db)
    expect(disk.sessions.map(s => [s.status, s.owner])).toEqual([["idle", null], ["idle", null], ["idle", null], ["idle", null]])
    expect(disk.items.filter(i => i.kind === "notice")).toEqual([])
    expect(disk.items.filter(i => i.kind === "assistant").length).toBe(4)
    expect(locks(h.roguescientist)).toEqual([])
  }, T)

  test("several processes that open a new database, or one from an earlier release, at the same moment all succeed", async () => {
    const fresh = home()
    const opened = await Promise.all(["a", "b", "c", "d", "e", "f"].map(async label => { const p = helper(fresh, "open", fresh.db, label); const [err, code] = await Promise.all([new Response(p.stderr).text(), p.exited]); return `${code} ${err.trim()}`.trim() }))
    expect(opened).toEqual(["0", "0", "0", "0", "0", "0"])
    expect(onDisk(fresh.db).sessions.map(s => s.id)).toEqual(["a", "b", "c", "d", "e", "f"])

    // a database as the first release made it: no parent_id, no owner columns
    const old = home(), db = new Database(old.db, { create: true })
    db.exec("PRAGMA journal_mode = WAL")
    db.exec("CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, provider TEXT NOT NULL, model TEXT, cwd TEXT NOT NULL, native_id TEXT, origin TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, usage TEXT, run_id TEXT, role TEXT, error TEXT)")
    db.exec("CREATE TABLE attention (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, detail TEXT, created_at INTEGER NOT NULL, state TEXT NOT NULL, resolution TEXT, request TEXT)")
    db.exec("INSERT INTO sessions(id,title,provider,cwd,origin,status,created_at,updated_at) VALUES('kept','kept','sim','/tmp','roguescientist','idle',0,0)")
    db.close()
    const upgraded = await Promise.all(["a", "b", "c", "d", "e", "f"].map(async label => { const p = helper(old, "open", old.db, label); const [err, code] = await Promise.all([new Response(p.stderr).text(), p.exited]); return `${code} ${err.trim()}`.trim() }))
    expect(upgraded).toEqual(["0", "0", "0", "0", "0", "0"])
    expect(onDisk(old.db).sessions.map(s => s.id)).toEqual(["kept", "a", "b", "c", "d", "e", "f"])
    const check = new Database(old.db, { readonly: true })
    try { expect((check.query("PRAGMA table_info(sessions)").all() as Array<{ name: string }>).map(c => c.name).filter(n => n === "parent_id" || n === "owner").sort()).toEqual(["owner", "parent_id"]) } finally { check.close() }
  }, T)

  test("a write, and the start of a store that still has columns to add, wait for another process's write instead of failing", async () => {
    const h = home()
    const store = new Store(h.db)
    expect((store.db.query("PRAGMA busy_timeout").get() as { timeout: number }).timeout).toBe(5000)
    let holder = helper(h, "hold", h.db, "700")
    try {
      expect(await firstLine(holder)).toBe("held")
      const started = performance.now()
      store.logEvent({ type: "turn.start", source: "roguescientist", summary: "written while another process holds the write lock" })
      store.saveSession({ id: "s1", title: "t", provider: "sim", cwd: "/tmp", origin: "roguescientist", status: "idle", createdAt: 1, updatedAt: 2 })
      expect(performance.now() - started).toBeGreaterThan(200) // it waited for the other write to finish
      expect(store.events({ type: "turn.start" })).toHaveLength(1)
      expect(await holder.exited).toBe(0)

      // the same at start: a database from before the owner columns, opened while its write lock is held
      store.db.exec("ALTER TABLE sessions DROP COLUMN owner")
      store.close()
      holder = helper(h, "hold", h.db, "700")
      expect(await firstLine(holder)).toBe("held")
      const again = new Store(h.db)
      again.saveSession({ id: "s2", title: "t", provider: "sim", cwd: "/tmp", origin: "roguescientist", status: "working", createdAt: 3, updatedAt: 4, owner: "p000000000001" })
      expect(again.session("s2")).toMatchObject({ status: "working", owner: "p000000000001" })
      again.close()
    } finally { holder.kill("SIGKILL"); await holder.exited }
  }, T)

  test("with a database that cannot be written, roguescientist run fails with a message that names the file and no stack trace, and status still works", async () => {
    const h = home()
    expect((await cli(h, "run", "--agent", "sim", "seed")).code).toBe(0)
    const files = readdirSync(h.roguescientist).filter(f => f.startsWith("roguescientist.db"))
    for (const f of files) chmodSync(join(h.roguescientist, f), 0o400)
    try {
      const run = await cli(h, "run", "--agent", "sim", "hello after damage")
      expect(run.code).toBe(1)
      // asked before anything is started, so the answer is about the file and what to do, not a turn that failed
      expect(run.stderr.split("\n").map(l => l.trim()).filter(Boolean)).toEqual([
        `Rogue Scientist cannot write to its database ${h.db}: it is read-only (attempt to write a readonly database).`,
        `Make ${h.roguescientist} and the roguescientist.db files in it writable, then run the command again.`,
      ])
      expect(run.stderr).not.toMatch(/SQLiteError|^\s+at .*\(.*:\d+:\d+\)/m) // no stack trace
      expect(run.stdout).toBe("") // and no answer was made up
      const status = await cli(h, "status")
      expect(status.code).toBe(0); expect(status.stdout).toContain("Rogue Scientist: 1")
    } finally { for (const f of files) chmodSync(join(h.roguescientist, f), 0o600) }
  }, T)

  test("roguescientist resume after a restart prints the new answer and keeps the earlier one, though the agent numbers its replies from 1 again", async () => {
    const h = home()
    const one = await cli(h, "run", "--agent", "sim", "--json", "alpha")
    expect(one.code).toBe(0)
    const { sessionId } = JSON.parse(one.stdout.trim().split("\n").at(-1)!) as { sessionId: string }
    const two = await cli(h, "resume", sessionId, "beta")
    expect(two.code).toBe(0)
    expect(two.stdout).toContain("Here is what I found for **beta**.")
    const texts = onDisk(h.db).items.flatMap(i => (i.kind === "user" || i.kind === "assistant" ? [`${i.kind}: ${i.text.split("\n")[0]}`] : []))
    expect(texts).toEqual(["user: alpha", "assistant: Here is what I found for **alpha**.", "user: beta", "assistant: Here is what I found for **beta**."])
  }, T)
})
