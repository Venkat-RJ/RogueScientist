import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { makeLab, tempDir, until } from "./helpers"
import { simProvider } from "../src/providers/sim"
import { titleFrom } from "../src/core/lab"
import { cut, short, type AgentEvent, type Item, type Provider } from "../src/core/types"
import { Store } from "../src/store/db"

// Found by running real sessions: each of these went wrong in use before it had a test.
describe("regressions from live use", () => {
  test("cancelling a queued session does not let another jump the concurrency limit", async () => {
    const { lab } = await makeLab({ limits: { max_concurrent_agents: 1 } as any })
    const [a, b, c] = [1, 2, 3].map(() => lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" }))
    void lab.send(a!.record.id, "edit the cache module") // holds its slot at a permission request
    await until(() => a!.pending.length === 1)
    void lab.send(b!.record.id, "two"); void lab.send(c!.record.id, "three")
    await until(() => b!.queued === true && c!.queued === true)
    await lab.cancel(b!.record.id)
    await new Promise(r => setTimeout(r, 150))
    expect(b!.record.status).toBe("idle")
    expect(c!.queued).toBe(true) // still waiting: the first session has not finished
    expect(c!.items.some(i => i.kind === "assistant" || i.kind === "tool")).toBe(false)
    await lab.respondPermission(a!.record.id, a!.pending[0]!.id, a!.pending[0]!.options.find(o => o.kind === "deny")!.id)
    await lab.waitForTurn(a!.record.id); await until(() => c!.queued !== true); await lab.waitForTurn(c!.record.id)
    expect(c!.items.some(i => i.kind === "assistant")).toBe(true)
  })

  test("the cancel fallback timer never cancels the next turn", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    await lab.send(s.record.id, "slow task")
    await until(() => s.items.some(i => i.kind === "assistant"))
    await lab.cancel(s.record.id); await lab.waitForTurn(s.record.id)
    void lab.send(s.record.id, "edit the cache module") // stays open at a permission request past the 4 s fallback
    await until(() => s.pending.length === 1)
    await new Promise(r => setTimeout(r, 4300))
    expect(s.record.status).toBe("waiting")
    expect(s.pending).toHaveLength(1)
    await lab.cancel(s.record.id)
  }, 15000)

  test("a permission request that outlives a completed turn stays answerable", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    void lab.send(s.record.id, "edit the cache module")
    await until(() => s.pending.length === 1)
    // the parent turn reports completion while a background subagent's request is still open
    ;(lab as any).onEvent(s, { type: "turn-end", reason: "completed" } satisfies AgentEvent)
    expect(s.record.status).toBe("idle")
    expect(s.pending).toHaveLength(1)
    expect(lab.openAttention().some(a => a.kind === "permission")).toBe(true)
    // and one that arrives after the turn is over is shown without marking the session busy
    ;(lab as any).onEvent(s, { type: "permission", request: { id: "late", tool: "Bash", toolKind: "exec", title: "ls", options: [{ id: "allow", label: "Allow once", kind: "allow" }, { id: "deny", label: "Deny", kind: "deny" }] } } satisfies AgentEvent)
    expect(s.pending).toHaveLength(2)
    expect(s.record.status).toBe("idle")
    await lab.shutdown?.()
  })

  test("a model endpoint is given the earlier turns when a conversation is reopened", async () => {
    const seen: any[] = []
    const server = Bun.serve({ port: 0, async fetch(req) {
      if (req.method !== "POST") return Response.json({ data: [{ id: "m" }] })
      const body: any = await req.json(); seen.push(structuredClone(body.messages))
      const chunk = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`
      return new Response(chunk({ choices: [{ delta: { content: "ok" } }] }) + chunk({ choices: [{ delta: {}, finish_reason: "stop" }] }) + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } })
    } })
    try {
      const { endpointProvider } = await import("../src/providers/openai")
      const provider = endpointProvider("local", { name: "Local", base_url: `http://localhost:${server.port}/v1`, models: ["m"] } as any, 4)
      const first = await makeLab({}, [provider])
      const s = first.lab.createSession({ target: { provider: provider.id, model: "m" }, cwd: "/tmp" })
      await first.lab.send(s.record.id, "the code word is saffron"); await first.lab.waitForTurn(s.record.id)
      const id = s.record.id
      await first.lab.shutdown(); first.store.close()
      const second = await makeLab({}, [provider], first.dir)
      const again = second.lab.session(id)!
      await second.lab.send(again.record.id, "what was the code word?"); await second.lab.waitForTurn(again.record.id)
      const last = seen.at(-1).map((m: any) => `${m.role}:${m.content}`)
      // the earlier turns as they were kept, and the new message with the time in front of it
      expect(last.slice(1)).toEqual(["user:the code word is saffron", "assistant:ok", expect.stringMatching(/^user:Now: [^\n]*\n\nwhat was the code word\?$/)])
    } finally { server.stop(true) }
  })
})

// Found by an independent code review.
describe("regressions from review", () => {
  test("oversized event data is stored as valid JSON and reads back", async () => {
    const { store } = await makeLab()
    store.logEvent({ type: "prompt", source: "user", summary: "big", data: { text: "x".repeat(300_000) } })
    const row = store.events({ type: "prompt" })[0]!
    expect((row.data as any).truncated).toBe(true)
  })

  test("a command that leaves a background process does not hang the tool", async () => {
    const { TOOLS } = await import("../src/providers/tools")
    const run = TOOLS.find(t => t.name === "run_command")!
    const started = Date.now()
    const result: any = await run.run({ command: "sleep 30 & echo started" }, "/tmp", new AbortController().signal)
    expect(Date.now() - started).toBeLessThan(5000)
    expect(result.output).toContain("started")
  }, 15000)

  test("commands run by Rogue Scientist's own tools do not see credentials", async () => {
    const { toolEnv, childEnv } = await import("../src/core/process")
    process.env.MY_PROVIDER_API_KEY = "k"; process.env.CLAUDE_CODE_OAUTH_TOKEN = "t"; process.env.CLAUDE_CODE_ENTRYPOINT = "cli"
    try {
      expect(toolEnv().MY_PROVIDER_API_KEY).toBeUndefined()
      expect(toolEnv().CLAUDE_CODE_OAUTH_TOKEN).toBeUndefined()
      expect(childEnv().CLAUDE_CODE_OAUTH_TOKEN).toBe("t") // the agent itself still needs its sign-in
      expect(childEnv().CLAUDE_CODE_ENTRYPOINT).toBeUndefined()
      expect(toolEnv().PATH).toBeDefined()
    } finally { delete process.env.MY_PROVIDER_API_KEY; delete process.env.CLAUDE_CODE_OAUTH_TOKEN; delete process.env.CLAUDE_CODE_ENTRYPOINT }
  })

  test("a deleted session is not written back by its agent winding down", async () => {
    const { lab, store } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    void lab.send(s.record.id, "slow task")
    await until(() => s.items.some(i => i.kind === "assistant"))
    const id = s.record.id
    lab.deleteSession(id)
    await new Promise(r => setTimeout(r, 600))
    expect(store.session(id)).toBeFalsy()
    expect(lab.attention.some(a => a.sessionId === id)).toBe(false)
  })
})

// Found by comparing the Codex adapter with the protocol schema that Codex 0.167 generates for itself.
describe("regressions from the review of the store and the session manager", () => {
  const said = (items: Item[]) => items.flatMap(i => (i.kind === "user" || i.kind === "assistant" ? [`${i.kind}: ${i.text.split("\n")[0]}`] : []))
  const noted = (items: Item[]) => items.flatMap(i => (i.kind === "notice" ? [i.text] : []))
  const options = [{ id: "allow", label: "Allow once", kind: "allow" as const }, { id: "deny", label: "Deny", kind: "deny" as const }]
  /** An agent that plays the same events back for every turn. With `stops` false it is still winding down when Rogue Scientist stops waiting for it. */
  const scripted = (events: AgentEvent[], stops = true): Provider => ({
    id: "scripted", name: "Scripted", kind: "native", category: "native", description: "plays events back",
    capabilities: { resume: true, cancel: true, steer: false, permissions: true, models: false, switchModel: false, usage: false, cost: false, streaming: true },
    availability: async () => ({ installed: true, auth: "ok", detail: "test" }), listModels: async () => [],
    open: () => {
      const subs = new Set<(e: AgentEvent) => void>()
      const emit = (e: AgentEvent) => subs.forEach(f => f(e))
      return {
        subscribe: f => { subs.add(f); return () => subs.delete(f) },
        send: async () => { emit({ type: "turn-start" }); for (const e of events) emit(e) },
        respondPermission: async () => {}, cancel: async () => {}, close: async () => { if (stops) emit({ type: "closed" }); else await new Promise(() => {}) },
      }
    },
  })

  /**
   * The simulated agent as one that numbers what it sends from 1 again each time it is started, as an agent that
   * makes its own ids may: "t<turn>-<name>" in place of the simulated agent's "t<tag>-<turn>-<name>".
   */
  const fromOneAgain: Provider = {
    ...simProvider,
    open: opts => {
      const conn = simProvider.open(opts)
      let tag = ""
      const short = (id: string) => id.replace(/^t([a-z0-9]+)-(\d+)-/, (_, t: string, n: string) => { tag = t; return `t${n}-` })
      const long = (id: string) => id.replace(/^t(\d+)-/, (_, n: string) => `t${tag}-${n}-`)
      const renamed = (e: AgentEvent): AgentEvent =>
        "id" in e ? { ...e, id: short(e.id) }
        : e.type === "permission" ? { ...e, request: { ...e.request, id: short(e.request.id), ...(e.request.toolId ? { toolId: short(e.request.toolId) } : {}) } }
        : e
      return {
        send: prompt => conn.send(prompt), cancel: () => conn.cancel(), close: () => conn.close(),
        respondPermission: (requestId, optionId) => conn.respondPermission(long(requestId), optionId),
        subscribe: listener => conn.subscribe(e => listener(renamed(e))),
      }
    },
  }

  test("an agent that numbers its replies from 1 again, after it was stopped or Rogue Scientist was restarted, adds to the conversation instead of rewriting it", async () => {
    const first = await makeLab({}, [fromOneAgain])
    const s = first.lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    const id = s.record.id
    await first.lab.send(id, "alpha one"); await first.lab.waitForTurn(id)
    const turnOne = structuredClone(s.items)
    await first.lab.terminate(id) // "Terminate agent process": the next message starts a new one, whose ids begin at t1 again
    await first.lab.send(id, "beta two"); await first.lab.waitForTurn(id)
    expect(s.items.slice(0, turnOne.length)).toEqual(turnOne) // the first answer used to be replaced by the second
    expect(said(s.items)).toEqual(["user: alpha one", "assistant: Here is what I found for **alpha one**.", "user: beta two", "assistant: Here is what I found for **beta two**."])
    expect(s.items.flatMap(i => (i.kind === "user" ? [] : [i.id]))).toEqual(["t1-r", "t1-read", "t1-exec", "t1-a", "t1-r~2", "t1-read~2", "t1-exec~2", "t1-a~2"])
    await first.lab.shutdown(); first.store.close()

    const second = await makeLab({}, [fromOneAgain], first.dir) // Rogue Scientist itself was restarted
    const again = second.lab.session(id)!
    expect(again.items).toEqual(s.items)
    await second.lab.send(id, "gamma three"); await second.lab.waitForTurn(id)
    expect(said(again.items).slice(0, 4)).toEqual(said(s.items))
    expect(said(again.items).slice(4)).toEqual(["user: gamma three", "assistant: Here is what I found for **gamma three**."])
    second.lab.flush()
    expect(second.store.items(id)).toEqual(again.items) // one stored row for each of the 15 entries
    expect(again.items).toHaveLength(15)
    await second.lab.shutdown()
  })

  test("a request the restarted agent asks under an id it used before is a new request, about the new tool call", async () => {
    const { lab, store } = await makeLab({}, [fromOneAgain])
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    const id = s.record.id
    const tools = () => s.items.flatMap(i => (i.kind === "tool" ? [`${i.id} ${i.status}`] : []))
    await lab.send(id, "edit the cache module")
    await until(() => s.pending.length === 1)
    await lab.respondPermission(id, s.pending[0]!.id, "deny"); await lab.waitForTurn(id)
    await lab.terminate(id)
    await lab.send(id, "edit the cache module after all")
    await until(() => s.pending.length === 1)
    expect(tools()).toEqual(["t1-edit denied", "t1-edit~2 running"]) // the denied call used to be set running again
    // the answer goes to the agent under the agent's id; toolId says which entry of the conversation waits for it
    expect(s.pending[0]).toMatchObject({ id: "t1-edit", toolId: "t1-edit~2" })
    expect(lab.openAttention().filter(a => a.kind === "permission").map(a => [a.title, a.request?.toolId])).toEqual([["Edit src/cache.ts", "t1-edit~2"]])
    expect(store.attention().filter(a => a.kind === "permission").map(a => [a.state, a.resolution, a.request?.toolId])).toEqual([["open", undefined, "t1-edit~2"]])
    await lab.respondPermission(id, "t1-edit", "allow"); await lab.waitForTurn(id)
    expect(tools()).toEqual(["t1-edit denied", "t1-edit~2 ok"])
    await lab.shutdown()
  })

  test("in a read-only conversation a request to change something that cannot be refused ends the turn, and nobody is asked", async () => {
    const answered: string[] = []
    const pushy: Provider = { ...scripted([]), id: "pushy", open: () => {
      const subs = new Set<(e: AgentEvent) => void>()
      const emit = (e: AgentEvent) => subs.forEach(f => f(e))
      return {
        subscribe: f => { subs.add(f); return () => subs.delete(f) },
        send: async () => {
          emit({ type: "turn-start" })
          setTimeout(() => {
            emit({ type: "tool-start", id: "w1", tool: "write", toolKind: "edit", title: "Edit notes.txt" })
            // an agent whose request has no answer that refuses it
            emit({ type: "permission", request: { id: "p1", toolId: "w1", tool: "write", toolKind: "edit", title: "Edit notes.txt", options: [{ id: "yes", label: "Allow", kind: "allow" }, { id: "always", label: "Always allow", kind: "allow-always" }] } })
          }, 5)
        },
        respondPermission: async (_request, option) => { answered.push(option) },
        cancel: async () => { emit({ type: "tool-end", id: "w1", status: "cancelled" }); emit({ type: "turn-end", reason: "cancelled" }) },
        close: async () => { emit({ type: "closed" }) },
      }
    } }
    const { lab } = await makeLab({}, [pushy])
    const s = lab.createSession({ target: { provider: "pushy" }, cwd: "/tmp", permissionMode: "read-only" })
    const id = s.record.id
    await lab.send(id, "write the notes")
    // it used to be put to the person, with nothing to choose from but ways to allow it
    expect(await lab.waitForTurn(id)).toEqual({ reason: "limit", error: 'the conversation is read-only and "Edit notes.txt" could not be refused' })
    expect(answered).toEqual([])
    expect(s.pending).toEqual([]); expect(lab.openAttention().filter(a => a.kind === "permission")).toEqual([])
    expect(noted(s.items)).toContain('This conversation is read-only. The agent asked for "Edit notes.txt" and offered no answer that refuses it, so the turn was stopped and nothing was changed.')
    expect(s.items.find(i => i.kind === "tool")).toMatchObject({ status: "cancelled" })
    expect(s.record.status).toBe("idle")
    // the same request in a conversation that asks is put to the person as before
    const asking = lab.createSession({ target: { provider: "pushy" }, cwd: "/tmp" })
    await lab.send(asking.record.id, "write the notes")
    await until(() => asking.pending.length === 1)
    expect(asking.pending[0]!.title).toBe("Edit notes.txt")
    await lab.cancel(asking.record.id); await lab.shutdown()
  })

  test("read-only holds against an earlier always allow: what was allowed in another mode allows nothing here", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    const id = s.record.id
    const tools = () => s.items.flatMap(i => (i.kind === "tool" && i.toolKind === "edit" ? [i.status] : []))
    await lab.send(id, "edit the cache module")
    await until(() => s.pending.length === 1)
    await lab.respondPermission(id, s.pending[0]!.id, s.pending[0]!.options.find(o => o.kind === "allow-always")!.id); await lab.waitForTurn(id)
    await lab.send(id, "edit the cache module again"); await lab.waitForTurn(id)
    expect(tools()).toEqual(["ok", "ok"]) // the second one was not asked about
    lab.setPermissionMode(id, "read-only")
    await lab.send(id, "edit the cache module once more"); await lab.waitForTurn(id)
    expect(s.pending).toEqual([])
    expect(tools()).toEqual(["ok", "ok", "denied"]) // it used to be allowed without a question, read-only or not
    await lab.shutdown()
  })

  test("an answer a request does not offer is not taken: the request stays open and nothing is told to the agent", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    const id = s.record.id
    await lab.send(id, "edit the cache module")
    await until(() => s.pending.length === 1)
    const request = s.pending[0]!
    // it used to be taken out of the inbox and logged as answered, while the agent went on waiting
    expect(await lab.respondPermission(id, request.id, "allow everything")).toBe(false)
    expect(s.pending).toEqual([request])
    expect(s.record.status).toBe("waiting")
    expect(lab.openAttention().filter(a => a.kind === "permission")).toHaveLength(1)
    expect(noted(s.items).at(-1)).toBe(`Not answered: "allow everything" is not one of the answers this request offers (${request.options.map(o => o.label).join(", ")}).`)
    expect(s.items.find(i => i.kind === "tool")).toMatchObject({ status: "running" })
    expect(await lab.respondPermission(id, request.id, request.options.find(o => o.kind === "deny")!.id)).toBe(true)
    await lab.waitForTurn(id)
    expect(s.items.find(i => i.kind === "tool")).toMatchObject({ status: "denied" })
    await lab.shutdown()
  })

  test("a usage report keeps the figures it leaves out, and takes away one it names without a value", async () => {
    const provider = scripted([
      { type: "usage", usage: { inputTokens: 10, outputTokens: 5, cachedTokens: 4, contextTokens: 100, contextWindow: 1000 } },
      { type: "usage", usage: { inputTokens: 20, outputTokens: 7, cachedTokens: undefined } }, // the counts of a turn belong together
      { type: "text", id: "a", text: "done" }, { type: "turn-end", reason: "completed" },
    ])
    const { lab } = await makeLab({}, [provider])
    const s = lab.createSession({ target: { provider: "scripted" }, cwd: "/tmp" })
    await lab.send(s.record.id, "go"); await lab.waitForTurn(s.record.id)
    // and with them the sum of the conversation's whole life: what the running count grew by (Lab.count)
    expect(s.record.usage).toEqual({ inputTokens: 20, outputTokens: 7, cachedTokens: undefined, contextTokens: 100, contextWindow: 1000, spent: { input: 20, cached: 4, written: 0, output: 7 } })
    await lab.shutdown()
  })

  test("an agent that uses one id for a message, its reasoning and a tool call keeps all three, also after a restart", async () => {
    const provider = scripted([
      { type: "reasoning", id: "m1", text: "thinking" }, { type: "text-delta", id: "m1", text: "ans" },
      { type: "tool-start", id: "m1", tool: "shell", toolKind: "exec", title: "ls" },
      { type: "text", id: "m1", text: "answer" }, { type: "tool-end", id: "m1", status: "ok", output: "a.txt" },
      { type: "turn-end", reason: "completed" },
    ])
    const first = await makeLab({}, [provider])
    const s = first.lab.createSession({ target: { provider: "scripted" }, cwd: "/tmp" })
    await first.lab.send(s.record.id, "go"); await first.lab.waitForTurn(s.record.id)
    const want = [{ kind: "user", text: "go" }, { kind: "reasoning", id: "m1", text: "thinking" }, { kind: "assistant", id: "m1~2", text: "answer", streaming: false }, { kind: "tool", id: "m1~3", status: "ok", output: "a.txt" }]
    expect(s.items).toMatchObject(want)
    await first.lab.shutdown(); first.store.close()
    const again = (await makeLab({}, [provider], first.dir)).lab.session(s.record.id)!.items
    expect(again).toMatchObject(want) // only the tool call used to come back: the three shared one stored row
    expect(again).toHaveLength(4)
  })

  test("a request left open by a finished turn is withdrawn when the agent process ends, and a question Rogue Scientist asked itself stays", async () => {
    for (const how of ["the process ends by itself", "the person terminates it"]) {
      const { lab, store } = await makeLab()
      const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
      const id = s.record.id
      await lab.send(id, "hello"); await lab.waitForTurn(id)
      // a background subagent starts a tool call and asks about it after the turn is over, and Rogue Scientist has a question of its own open
      ;(lab as any).onEvent(s, { type: "tool-start", id: "late", tool: "Bash", toolKind: "exec", title: "make test" } satisfies AgentEvent)
      ;(lab as any).onEvent(s, { type: "permission", request: { id: "late", tool: "Bash", toolKind: "exec", title: "make test", options } } satisfies AgentEvent)
      const own = lab.askPerson(id, { id: "helpers", tool: "roguescientist", toolKind: "other", title: "Bring in a helper?", options })
      expect(s.pending.map(p => p.id)).toEqual(["late", "helpers"])
      expect(s.items.find(i => i.kind === "tool" && i.title === "make test")).toMatchObject({ status: "running" })
      if (how === "the process ends by itself") (lab as any).onEvent(s, { type: "closed", error: "exit code 3" } satisfies AgentEvent)
      else await lab.terminate(id)
      expect(s.conn).toBeUndefined()
      expect(s.record.status).toBe("idle")
      expect(s.items.find(i => i.kind === "tool" && i.title === "make test")).toMatchObject({ status: "cancelled" }) // the call it asked about is not left spinning
      expect(s.pending.map(p => p.id)).toEqual(["helpers"])
      expect(lab.openAttention().filter(a => a.kind === "permission").map(a => a.title)).toEqual(["Bring in a helper?"])
      expect(lab.attention.find(a => a.id === `perm-${id}-late`)).toMatchObject({ state: "dismissed", resolution: "The agent process ended before this was answered" })
      expect(store.events({ sessionId: id, type: "permission.withdrawn" }).map(e => e.summary)).toEqual(["Not answered before the agent process ended: make test"])
      // an answer now would reach nobody, so none is taken or logged as the person's decision
      expect(await lab.respondPermission(id, "late", "allow")).toBe(false)
      expect(store.events({ sessionId: id, type: "permission.resolved" })).toEqual([])
      expect(await lab.respondPermission(id, "helpers", "allow")).toBe(true)
      expect(await own).toBe("allow")
      await lab.shutdown()
    }
  })

  test("closing Rogue Scientist while an agent that is slow to stop has a tool running leaves no tool running in what is stored", async () => {
    const tool: AgentEvent = { type: "tool-start", id: "x1", tool: "shell", toolKind: "exec", title: "make test" }
    // in the middle of a turn, and after a turn whose agent started something in the background
    for (const events of [[tool], [{ type: "turn-end", reason: "completed" }, tool]] satisfies AgentEvent[][]) {
      const { lab, store } = await makeLab({}, [scripted(events, false)])
      const s = lab.createSession({ target: { provider: "scripted" }, cwd: "/tmp" })
      const id = s.record.id
      await lab.send(id, "go")
      expect(s.items.find(i => i.kind === "tool")).toMatchObject({ status: "running" })
      await lab.shutdown() // the agent has not ended when this stops waiting for it, so nothing more is heard from it
      expect(store.items(id).find(i => i.kind === "tool")).toMatchObject({ status: "cancelled" }) // it used to stay "running" for good
      expect(store.session(id)).toMatchObject({ status: "idle" })
    }
  })

  test("a database that cannot be written does not swallow a prompt: the conversation names the file, nothing is run, and all of it is stored once it can be", async () => {
    const { lab, store, dir } = await makeLab()
    const refused = `Could not write to Rogue Scientist's database (${join(dir, "roguescientist.db")}): attempt to write a readonly database`
    store.db.exec("PRAGMA query_only = ON") // every write fails from here on, as with a read-only file or a full disk
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" }) // this used to throw
    const id = s.record.id
    await lab.send(id, "hello after damage")
    expect(await lab.waitForTurn(id)).toEqual({ reason: "error", error: `${refused}. Nothing was sent to the agent, because this turn could not be recorded. Check that the file can be written, then send the message again.` })
    expect(s.items.map(i => (i.kind === "notice" ? `${i.level}: ${i.text}` : `${i.kind}: ${(i as { text: string }).text}`))).toEqual([
      `error: ${refused}. This conversation is not being saved at the moment. Rogue Scientist tries again every two seconds while it is open; entries of its activity log are lost meanwhile.`,
      "user: hello after damage",
      `error: ${refused}. Nothing was sent to the agent, because this turn could not be recorded. Check that the file can be written, then send the message again.`,
    ])
    expect(s.conn).toBeUndefined() // no agent was started for a turn nobody could have found again
    expect(lab.takeUnsent(id)).toEqual(["hello after damage"]) // for the interface to put back in the message box
    expect(store.session(id)).toBeUndefined()

    store.db.exec("PRAGMA query_only = OFF") // the file can be written again
    await lab.send(id, "hello again")
    expect(await lab.waitForTurn(id)).toMatchObject({ reason: "completed" })
    lab.flush()
    expect(store.session(id)).toMatchObject({ status: "idle", title: "hello after damage" })
    expect(store.items(id)).toEqual(s.items) // with what was said while nothing could be saved
    expect(said(s.items)).toEqual(["user: hello after damage", "user: hello again", "assistant: Here is what I found for **hello again**."])
    expect(noted(s.items).at(-1)).toBe("This conversation is being saved again, with everything that happened in it meanwhile.")
    await lab.shutdown()
  })

  test("writes that fail in the middle of a turn neither stop the turn nor lose what the agent said", async () => {
    const { lab, store, dir } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    const id = s.record.id
    await lab.send(id, "summarize the project")
    await until(() => s.items.some(i => i.kind === "tool"))
    store.db.exec("PRAGMA query_only = ON")
    // a log entry that could not be written used to drop the agent's event with it, and a record that could not be saved at the end left this waiting for good
    expect(await lab.waitForTurn(id)).toMatchObject({ reason: "completed" })
    expect(s.record.status).toBe("idle")
    expect(s.items.filter(i => i.kind !== "notice").map(i => (i.kind === "tool" ? `tool ${i.status}` : i.kind))).toEqual(["user", "reasoning", "tool ok", "tool ok", "assistant"])
    expect(noted(s.items)).toEqual([`Could not write to Rogue Scientist's database (${join(dir, "roguescientist.db")}): attempt to write a readonly database. This conversation is not being saved at the moment. Rogue Scientist tries again every two seconds while it is open; entries of its activity log are lost meanwhile.`])
    expect(store.session(id)).toMatchObject({ status: "working" }) // what is stored is behind what happened

    store.db.exec("PRAGMA query_only = OFF")
    lab.flush() // what the timer does every two seconds
    expect(store.session(id)).toMatchObject({ status: "idle" })
    expect(store.session(id)!.owner).toBeUndefined()
    expect(noted(s.items).at(-1)).toBe("This conversation is being saved again, with everything that happened in it meanwhile.")
    expect(store.items(id)).toEqual(s.items)
    await lab.shutdown()
  })

  test("a database that cannot be opened is named in the error", async () => {
    const { dir } = await makeLab()
    const path = join(dir, "no-such-folder", "roguescientist.db")
    expect(() => new Store(path)).toThrow(`Could not open Rogue Scientist's database (${path}): unable to open database file`)
  })

  test("a title or a log summary that has to be shortened is not cut through the middle of an emoji", async () => {
    const { store } = await makeLab()
    expect([cut("ab\u{1F600}cd", 3), cut("ab\u{1F600}cd", 4), cut("abc", 5), cut("abc", 0)]).toEqual(["ab", "ab\u{1F600}", "abc", ""])
    const rest = " and the rest of a long first line of the prompt"
    const title = titleFrom(`${"a".repeat(60)}\u{1F600}${rest}`) // the cut falls between the two halves of the emoji
    expect(title).toBe(`${"a".repeat(60)}…`)
    expect(titleFrom(`${"a".repeat(59)}\u{1F600}${rest}`)).toBe(`${"a".repeat(59)}\u{1F600}…`)
    store.saveSession({ id: "s", title, provider: "sim", cwd: "/w", origin: "roguescientist", status: "idle", createdAt: 1, updatedAt: 2 })
    expect(store.session("s")!.title).toBe(title) // half an emoji used to come back as a replacement character
    store.logEvent({ type: "t", source: "roguescientist", summary: `${"a".repeat(499)}\u{1F600} tail` })
    expect(store.events({ type: "t" })[0]!.summary).toBe("a".repeat(499))
    store.logEvent({ type: "u", source: "roguescientist", summary: `${"a".repeat(498)}\u{1F600} tail` })
    expect(store.events({ type: "u" })[0]!.summary).toBe(`${"a".repeat(498)}\u{1F600}`)
  })

  test("text shortened for a line a person reads carries a mark where it stops, and stays within its limit", async () => {
    expect([short("abcdef", 6), short("abcdef", 5), short("ab cdef", 4), short("ab\u{1F600}cd", 4), short("ab\u{1F600}cd", 5), short("abc", 1), short("abc", 0), short("", 3)])
      .toEqual(["abcdef", "abcd…", "ab…", "ab…", "ab\u{1F600}…", "…", "", ""])
    const { lab, store } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: "/tmp" })
    const id = s.record.id
    const first = `slow count, and ${"then a good deal more about it ".repeat(12)}to the end`
    await lab.send(id, first)
    await until(() => s.items.some(i => i.kind === "assistant"))
    // a follow-up typed during the turn: the line that says it is queued shows its start, on one line, and says there is more
    const typed = `one more thing:\n${"and a long explanation of it ".repeat(8)}the last words`
    await lab.send(id, typed)
    const queued = s.items.flatMap(i => (i.kind === "notice" && i.text.startsWith("Queued") ? [i.text] : []))
    expect(queued).toHaveLength(1)
    const shown = queued[0]!.slice("Queued for when this turn ends: ".length)
    expect(shown).toBe(`${typed.replace(/\s+/g, " ").slice(0, 79).trimEnd()}…`); expect(shown.length).toBeLessThanOrEqual(80)
    expect(s.backlog.map(b => b.text)).toEqual([typed]) // what will be sent is all of it
    // a short one is shown as it is, with no mark
    await lab.send(id, "and a short one")
    expect(s.items.flatMap(i => (i.kind === "notice" && i.text.startsWith("Queued") ? [i.text] : [])).at(-1)).toBe("Queued for when this turn ends: and a short one")
    await lab.cancel(id); await lab.waitForTurn(id)
    // the activity log: one line for the prompt, shortened with the mark, and the whole text kept beside it
    const logged = store.events({ type: "prompt" }).find(e => e.sessionId === id)!
    expect(logged.summary).toBe(`${first.slice(0, 199).trimEnd()}…`); expect(logged.summary.length).toBeLessThanOrEqual(200)
    expect((logged.data as { text: string }).text).toBe(first)
    await lab.shutdown()
  })

  test("searching discovered sessions for % or _ finds those characters, not everything", async () => {
    const { store } = await makeLab()
    const ref = (nativeId: string, title: string) => ({ provider: "claude", nativeId, path: `/h/${nativeId}.jsonl`, cwd: "/work/app", title, updatedAt: 1, sizeBytes: 1, resumable: true, fileMtime: 1 })
    store.saveNative([ref("a", "disk at 100% now"), ref("b", "took 100 ms"), ref("c", "file x_y"), ref("d", "file xzy"), ref("e", "a back\\slash")])
    const found = (search: string) => store.native({ search }).map(n => n.title).sort()
    expect({ "100%": found("100%"), x_y: found("x_y"), "back\\": found("back\\"), "file x": found("file x") })
      .toEqual({ "100%": ["disk at 100% now"], x_y: ["file x_y"], "back\\": ["a back\\slash"], "file x": ["file x_y", "file xzy"] })
    store.logEvent({ type: "path", source: "roguescientist", summary: "C:\\temp\\x" })
    store.logEvent({ type: "path", source: "roguescientist", summary: "C:/temp/x" })
    expect(store.events({ search: "p\\x" }).map(e => e.summary)).toEqual(["C:\\temp\\x"])
  })

  test("data nested too deeply to encode is stored cut down, with a note where the rest was", async () => {
    const { store } = await makeLab()
    let deep: unknown = "bottom"
    for (let i = 0; i < 100_000; i++) deep = { a: deep }
    store.set("deep", { kept: "yes", deep }) // this used to throw RangeError
    let at = store.get<any>("deep", null), levels = 0
    expect(at.kept).toBe("yes")
    while (at && typeof at === "object") { at = at.deep ?? at.a; levels++ }
    expect([at, levels]).toEqual(["[left out: nested too deeply to store]", 100])
    const loop: Record<string, unknown> = { name: "loop" }
    loop.self = loop
    store.logEvent({ type: "t", source: "roguescientist", summary: "points back at itself", data: loop })
    expect(store.events({ type: "t" })[0]!.data).toEqual({ name: "loop", self: "[left out: nested too deeply to store]" })
    store.saveItems("s", [{ seq: 1, item: { kind: "tool", id: "t", ts: 1, tool: "x", toolKind: "other", title: "x", status: "ok", input: { n: 10n, deep } } }])
    expect(store.items("s")[0]).toMatchObject({ kind: "tool", id: "t", status: "ok", input: { n: "10" } })
    // what can be encoded as it is stays as it was
    store.set("plain", { a: [1, { b: null }], c: "x" })
    expect(store.get<unknown>("plain", null)).toEqual({ a: [1, { b: null }], c: "x" })
  })

  test("an open entry of the Inbox is there after a restart, however many newer ones were written", () => {
    // a live run (2026-12-12): 590 entries, the newest 200 were loaded at a restart and the one that waited for the person was not among them
    const path = join(tempDir(), "roguescientist.db"), first = new Store(path)
    const entry = (n: number, kind: "blocked" | "failed" | "completed", state: "open" | "dismissed") =>
      first.saveAttention({ id: `a${n}`, sessionId: "s1", kind, title: `entry ${n}`, createdAt: 1000 + n, state })
    entry(0, "blocked", "open"); entry(1, "failed", "open")
    for (let n = 2; n < 300; n++) entry(n, "completed", n % 2 ? "open" : "dismissed")
    first.close()
    const again = new Store(path), all = again.attention(), open = all.filter(a => a.state === "open")
    expect(open.length).toBe(151)
    expect(open.filter(a => a.kind === "blocked").map(a => a.title)).toEqual(["entry 0"])
    // of the ones that are closed, the newest only: the limit still holds for them
    expect(all.length - open.length).toBe(149)
    expect(again.attention(10).filter(a => a.state !== "open").map(a => a.id)).toEqual(["a298", "a296", "a294", "a292", "a290", "a288", "a286", "a284", "a282", "a280"])
    // newest first, as before
    expect(all[0]!.id).toBe("a299")
    again.close()
  })
})
