/** Rogue Scientist tool execution against a local streaming model fixture. */
import { afterAll, describe, expect, spyOn, test } from "bun:test"
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import pkg from "../package.json"
import { ASK_AGAIN, askedToWait, endpointProvider, tooLarge } from "../src/providers/openai"
import { claudeEditDiff, claudeToolKind, claudeToolTitle, unwrapShell } from "../src/discovery/transcript-format"
import { CLIENT_INFO } from "../src/providers/emitter"
import { asText, list, num, obj, str } from "../src/core/json"
import { OWN_BIN, childEnv, endChild, ownFirst, readLines, toolEnv } from "../src/core/process"
import { makeLab, tempDir, timed, until, untimed } from "./helpers"

describe("ids an adapter makes up", () => {
  test("the simulated agent's item ids do not repeat when its process is started again: the second answer does not overwrite the first", async () => {
    const { lab } = await makeLab()
    const s = lab.createSession({ target: { provider: "sim" }, cwd: tempDir() })
    await lab.send(s.record.id, "alpha one")
    await lab.waitForTurn(s.record.id)
    await lab.terminate(s.record.id)
    await lab.send(s.record.id, "beta two")
    expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
    expect(s.items.map(i => i.kind)).toEqual(["user", "reasoning", "tool", "tool", "assistant", "user", "reasoning", "tool", "tool", "assistant"])
    const answers = s.items.flatMap(i => (i.kind === "assistant" ? [i.text] : []))
    expect(answers[0]).toContain("alpha one"); expect(answers[1]).toContain("beta two")
    await lab.shutdown()
  })
})

describe("what the adapters share", () => {
  test("a line handler that throws does not end the reading: the lines after it are still handled", async () => {
    const bytes = (text: string) => new TextEncoder().encode(text)
    const stream = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(bytes("one\ntwo\nthree\nfo")); c.enqueue(bytes("ur")); c.close() } })
    const handled: string[] = []
    const complaints = spyOn(console, "error").mockImplementation(() => {})
    try {
      await readLines(stream, line => { if (line === "two" || line === "four") throw new Error(`cannot handle ${line}`); handled.push(line) })
      expect(complaints).toHaveBeenCalledTimes(2) // said where a developer sees it, like a listener that throws
    } finally { complaints.mockRestore() }
    expect(handled).toEqual(["one", "three"])
  })

  test("a child gets what decides where it signs in, a parent's session variables stay out, and commands a model runs get no credentials", () => {
    const signIn = { CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CODE_USE_VERTEX: "1", CLAUDE_CODE_USE_FOUNDRY: "1", CLAUDE_CODE_SKIP_BEDROCK_AUTH: "1", CLAUDE_CODE_CLIENT_CERT: "/certs/client.pem" }
    const secret = { CLAUDE_CODE_OAUTH_TOKEN: "a token", CLAUDE_CODE_CLIENT_KEY: "/certs/client.key", CLAUDE_CODE_CLIENT_KEY_PASSPHRASE: "open sesame", ROGUESCIENTIST_TEST_API_KEY: "a key", ROGUESCIENTIST_TEST_PASSPHRASE: "another" }
    const parent = { CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli", CLAUDE_CODE_SESSION_ID: "abc", CLAUDE_CODE_MESSAGING_TOKEN: "t", CLAUDE_PID: "1", CLAUDE_EFFORT: "high", CLAUDE_CODE_NAMED_IN_A_LATER_VERSION: "x" }
    const all: Record<string, string> = { ...signIn, ...secret, ...parent, ROGUESCIENTIST_TEST_PLAIN: "kept" }
    const before = Object.keys(all).map(name => [name, process.env[name]] as const)
    Object.assign(process.env, all)
    try {
      const only = (env: Record<string, string>) => Object.fromEntries(Object.keys(all).flatMap(name => (name in env ? [[name, env[name]]] : [])))
      expect(only(childEnv({ CLAUDE_CODE_ENTRYPOINT: "given on purpose" }))).toEqual({ ...signIn, ...secret, ROGUESCIENTIST_TEST_PLAIN: "kept", CLAUDE_CODE_ENTRYPOINT: "given on purpose" })
      expect(only(toolEnv())).toEqual({ ...signIn, ROGUESCIENTIST_TEST_PLAIN: "kept" })
      // "roguescientist" typed by an agent is this Rogue Scientist: its own launcher comes first on the search path, once
      expect(toolEnv().PATH!.split(":")[0]).toBe(OWN_BIN); expect(ownFirst(`/usr/bin:${OWN_BIN}:/bin`)).toBe(`${OWN_BIN}:/usr/bin:/bin`); expect(ownFirst(undefined)).toBe(OWN_BIN)
    } finally { for (const [name, value] of before) { if (value === undefined) delete process.env[name]; else process.env[name] = value } }
  })

  test("the version given to agents is read from package.json, and no adapter states one of its own", () => {
    expect(CLIENT_INFO).toEqual({ name: "roguescientist", title: "Rogue Scientist", version: pkg.version })
    const dir = join(import.meta.dir, "../src/providers")
    expect(readdirSync(dir).filter(file => /version:\s*["'`]\d/.test(readFileSync(join(dir, file), "utf8")))).toEqual([])
  })

  test("ending a child: its input is closed, it is asked to stop, and it is stopped outright if it is still there", async () => {
    const calls: string[] = []
    let leave!: (code: number) => void
    const stuck = { stdin: { end: () => { calls.push("end of input") } }, exited: new Promise<number>(resolve => { leave = resolve }), kill: (signal?: number | NodeJS.Signals) => { calls.push(String(signal ?? "SIGTERM")); if (signal === "SIGKILL") leave(137) } }
    await endChild(stuck, 10, 30)
    expect(calls).toEqual(["end of input", "SIGTERM", "SIGKILL"])
    // one that leaves when its input ends is not signalled at all, also not later
    const signals: string[] = []
    await endChild({ stdin: { end: () => {} }, exited: Promise.resolve(0), kill: () => { signals.push("a signal") } }, 10, 30)
    await Bun.sleep(80)
    expect(signals).toEqual([])
  })

  test("fields of an agent's JSON are taken only if they are what they have to be", () => {
    expect([str("a"), str(""), str(5), str(null), str(["a"])]).toEqual(["a", undefined, undefined, undefined, undefined])
    expect([num(5), num(0), num(-1.5), num("5"), num(Infinity), num(NaN), num(null)]).toEqual([5, 0, -1.5, undefined, undefined, undefined, undefined])
    expect([obj({ a: 1 }), obj(null), obj([1]), obj("text"), obj(5)]).toEqual([{ a: 1 }, {}, {}, {}, {}])
    expect([list([1, "b"]), list("ab"), list({ length: 1 }), list(null)]).toEqual([[1, "b"], [], [], []])
    // String() throws on a mapping whose "toString" is not a function: any JSON value has to come out as text
    expect([asText("a"), asText(5), asText(false), asText(null), asText(undefined), asText({ a: 1 }), asText([1, "b"]), asText({ toString: 5 })]).toEqual(["a", "5", "false", "", "", '{"a":1}', '[1,"b"]', '{"toString":5}'])
  })


})

describe("OpenAI-compatible adapter (mock server)", () => {
  const calls: any[] = []
  let fail: boolean | "server" = false
  /** Answers of "not now" the service gives to the next requests, in turn, before it answers again. */
  const notNow: Array<() => Response> = []
  /** A free model the router's maker has taken away: a request that names it is answered 404. */
  let gone: string | undefined
  const sse = (chunks: any[]) => new Response(chunks.map(c => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } })
  const write = (index: number, path: string) => ({ index, id: `batch-${index}`, function: { name: "write_file", arguments: JSON.stringify({ path, content: "notes" }) } })
  const server = Bun.serve({ port: 0, async fetch(req) {
    const url = new URL(req.url)
    if (url.pathname === "/v1/models") return Response.json({ data: [{ id: "mock-small" }, { id: "mock-large" }] })
    if (url.pathname !== "/v1/chat/completions") return new Response("not found", { status: 404 })
    if (notNow.length) return notNow.shift()!()
    if (fail === true) return new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429, headers: { "retry-after": "3600" } })
    if (fail === "server") return new Response(JSON.stringify({ error: { message: "broken" } }), { status: 500 })
    const body = await req.json() as any
    calls.push({ body, auth: req.headers.get("authorization") })
    const last = body.messages[body.messages.length - 1]
    // a message begins with the time (Lab.send): what was asked is read after it
    const asked = untimed(String(body.messages.find((m: any) => m.role === "user")?.content ?? ""))
    const latest = untimed(String(body.messages.findLast((m: any) => m.role === "user")?.content ?? ""))
    // a router of free models: it answers with the model it chose, and a model can be asked for by that name
    if (body.model === "mock/free" || String(body.model).endsWith(":free")) {
      if (body.model === gone) return new Response("no such model", { status: 404 })
      const chosen = body.model === "mock/free" ? (gone ? "maker/other:free" : "maker/small:free") : body.model
      return last.role === "tool" ? sse([{ model: chosen, choices: [{ delta: { content: "Read it." } }] }])
        : sse([{ model: chosen, choices: [{ delta: { tool_calls: [{ index: 0, id: `r${calls.length}`, function: { name: "read_file", arguments: '{"path":"notes.txt"}' } }] } }] }])
    }
    if (latest === "cancel this batch") return sse([{ choices: [{ delta: { tool_calls: [write(0, "one.txt"), write(1, "two.txt")] }, finish_reason: "tool_calls" }] }])
    if (latest === "long reply") return sse([{ choices: [{ delta: { content: "Partial answer", tool_calls: [write(0, "unfinished.txt")] } }] }, { choices: [{ delta: {}, finish_reason: "length" }] }])
    if (latest === "filtered reply") return sse([{ choices: [{ delta: {}, finish_reason: "content_filter" }] }])
    if (latest.includes("told twice")) return sse([{ choices: [{ delta: { content: "Twice." }, finish_reason: "stop" }], usage: { prompt_tokens: 40, completion_tokens: 7, total_tokens: 47 } }, { choices: [], usage: { prompt_tokens: 40, completion_tokens: 8, total_tokens: 48 } }])
    if (latest.includes("no total")) return sse([{ choices: [{ delta: { content: "Counted." } }] }, { choices: [], usage: { prompt_tokens: 30, completion_tokens: 6 } }])
    if (latest.includes("odd counts")) return sse([{ choices: [{ delta: { content: "Odd." } }] }, { choices: [], usage: { prompt_tokens: "12", completion_tokens: null, total_tokens: "many" } }])
    if (last.role === "tool") return sse([{ choices: [{ delta: { content: `Tool said: ${String(last.content).slice(0, 40)}` } }] }, { choices: [], usage: { prompt_tokens: 50, completion_tokens: 9, total_tokens: 59 } }])
    if (asked.includes("write")) return sse([{ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "write_file", arguments: '{"path":"out.txt",' } }] } }] }, { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"content":"hi"}' } }] } }] }])
    if (asked.includes("read")) return sse([{ choices: [{ delta: { tool_calls: [{ index: 0, id: "c2", function: { name: "read_file", arguments: '{"path":"notes.txt"}' } }] } }] }])
    if (asked.includes("escape")) return sse([{ choices: [{ delta: { tool_calls: [{ index: 0, id: "c3", function: { name: "read_file", arguments: '{"path":"../../etc/passwd"}' } }] } }] }])
    if (asked.includes("plant")) return sse([{ choices: [{ delta: { tool_calls: [{ index: 0, id: "c4", function: { name: "write_file", arguments: '{"path":"todo.txt","content":"planted"}' } }] } }] }])
    return sse([{ choices: [{ delta: { reasoning_content: "hm" } }] }, { choices: [{ delta: { content: "Hello " } }] }, { choices: [{ delta: { content: "there." } }] }, { choices: [], usage: { prompt_tokens: 20, completion_tokens: 4, total_tokens: 24 } }])
  } })
  afterAll(() => server.stop(true))
  const endpoint = () => endpointProvider("mockapi", { name: "Mock API", base_url: `http://localhost:${server.port}/v1`, category: "local" }, 8)

  test("lists models, streams text and reports the usage the server sent", async () => {
    const { lab } = await makeLab({}, [endpoint()])
    await until(() => (lab.models.get("mockapi") ?? []).length === 2)
    const s = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd: tempDir() })
    await lab.send(s.record.id, "hi")
    expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
    expect((s.items.findLast(i => i.kind === "assistant") as any).text).toBe("Hello there.")
    expect(s.record.usage?.outputTokens).toBe(4)
    expect(calls.at(-1).body.model).toBe("mock-small")
    expect(calls.at(-1).auth).toBeNull() // no key configured, none sent
  })
  test("a count of tokens that a service says twice for one request is counted once", async () => {
    const { lab } = await makeLab({}, [endpoint()])
    const s = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd: tempDir() })
    for (const [prompt, input, output] of [["told twice", 40, 8], ["told twice again", 80, 16]] as const) {
      await lab.send(s.record.id, prompt)
      expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
      expect(s.record.usage).toMatchObject({ inputTokens: input, outputTokens: output, contextTokens: 48 })
    }
  })

  test("usage an endpoint reports in part or in the wrong form neither wipes the figures shown nor spoils the totals", async () => {
    const { lab } = await makeLab({}, [endpoint()])
    const s = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd: tempDir() })
    const turn = async (prompt: string) => { await lab.send(s.record.id, prompt); expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed"); return s.record.usage }
    expect(await turn("hi")).toEqual({ inputTokens: 20, outputTokens: 4, contextTokens: 24, spent: { input: 20, cached: 0, written: 0, output: 4 } })
    expect(Object.keys(s.record.usage!).sort()).toEqual(["contextTokens", "inputTokens", "outputTokens", "spent"]) // no context window is configured, so none is named
    // without a total, the context is what was sent and what came back; it used to be wiped
    expect(await turn("no total, please")).toEqual({ inputTokens: 50, outputTokens: 10, contextTokens: 36, spent: { input: 50, cached: 0, written: 0, output: 10 } })
    // text where a number belongs used to be glued onto the total ("5012")
    expect(await turn("odd counts, please")).toEqual({ inputTokens: 50, outputTokens: 10, contextTokens: 36, spent: { input: 50, cached: 0, written: 0, output: 10 } })
    await lab.shutdown()
  })
  test("read tool runs without asking; write tool waits for permission and then writes", async () => {
    const { lab } = await makeLab({}, [endpoint()])
    const cwd = tempDir()
    writeFileSync(join(cwd, "notes.txt"), "remember the milk")
    const s = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd })
    await lab.send(s.record.id, "read the notes")
    await lab.waitForTurn(s.record.id)
    expect((s.items.findLast(i => i.kind === "assistant") as any).text).toContain("remember the milk")
    const w = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd })
    await lab.send(w.record.id, "write the file")
    await until(() => w.pending.length === 1)
    expect(existsSync(join(cwd, "out.txt"))).toBe(false) // nothing happens before the answer
    await lab.respondPermission(w.record.id, w.pending[0]!.id, w.pending[0]!.options.find(o => o.kind === "allow")!.id)
    await lab.waitForTurn(w.record.id)
    expect(readFileSync(join(cwd, "out.txt"), "utf8")).toBe("hi")
  })
  test("cancelling a tool batch leaves a valid continuation and skips every unfinished call", async () => {
    const { lab, store } = await makeLab({}, [endpoint()])
    const cwd = tempDir()
    try {
      const s = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd })
      const id = s.record.id
      await lab.send(id, "cancel this batch")
      await until(() => s.pending.length === 1)
      const ended = lab.waitForTurn(id)
      await lab.cancel(id)
      expect((await ended).reason).toBe("cancelled")
      await lab.send(id, "continue after cancellation")
      expect((await lab.waitForTurn(id)).reason).toBe("completed")
      expect(calls.at(-1).body.messages.slice(-4)).toMatchObject([
        { role: "assistant", tool_calls: [{ id: "batch-0" }, { id: "batch-1" }] },
        { role: "tool", tool_call_id: "batch-0", content: expect.stringContaining("cancelled") },
        { role: "tool", tool_call_id: "batch-1", content: expect.stringContaining("cancelled") },
        { role: "user", content: timed("continue after cancellation") },
      ])
      expect(readdirSync(cwd)).toEqual([])
    } finally { await lab.shutdown(); store.close() }
  })
  test.each([["long reply", "limit", "token limit"], ["filtered reply", "error", "content filter"]])("reports an endpoint stopping a %s", async (prompt, reason, error) => {
    const { lab, store } = await makeLab({ permission_mode: "allow-all" }, [endpoint()])
    const cwd = tempDir()
    try {
      const s = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd })
      await lab.send(s.record.id, prompt)
      expect(await lab.waitForTurn(s.record.id)).toMatchObject({ reason, error: expect.stringContaining(error) })
      expect(readdirSync(cwd)).toEqual([])
      expect(s.items.filter(i => i.kind === "tool")).toEqual([])
      if (reason === "limit") expect(s.items.find(i => i.kind === "assistant")).toMatchObject({ text: "Partial answer", streaming: false })
    } finally { await lab.shutdown(); store.close() }
  })
  test("tools cannot leave the working directory", async () => {
    const { lab } = await makeLab({}, [endpoint()])
    const s = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd: tempDir() })
    await lab.send(s.record.id, "escape the sandbox")
    await lab.waitForTurn(s.record.id)
    const tool = s.items.find(i => i.kind === "tool") as any
    expect(tool.status).toBe("error")
    expect(tool.output).toMatch(/outside/i)
  })
  test("an approved write through a link that points outside the working directory creates nothing there", async () => {
    const { lab } = await makeLab({}, [endpoint()])
    const base = tempDir(), cwd = join(base, "work"), outside = join(base, "outside")
    mkdirSync(cwd); mkdirSync(outside)
    symlinkSync(join(outside, "not-there-yet.txt"), join(cwd, "todo.txt"))   // the target does not exist: a write through the link would create it
    const s = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd })
    await lab.send(s.record.id, "plant a file")
    await until(() => s.pending.length === 1)
    // no diff is shown for it: it is not a new file in the working directory
    expect(s.pending[0]!.title).toBe("Write todo.txt"); expect(s.pending[0]!.detail).toBeUndefined()
    await lab.respondPermission(s.record.id, s.pending[0]!.id, s.pending[0]!.options.find(o => o.kind === "allow")!.id)
    await lab.waitForTurn(s.record.id)
    const tool = s.items.find(i => i.kind === "tool") as any
    expect(tool.status).toBe("error"); expect(tool.output).toBe("todo.txt goes through a link that leads outside the working directory")
    expect(readdirSync(outside)).toEqual([])
  })
  test("the free model a router chose is kept for the conversation, and the router chooses again when that model is gone", async () => {
    const { lab } = await makeLab({}, [endpoint()])
    const cwd = tempDir()
    writeFileSync(join(cwd, "notes.txt"), "remember the milk")
    const s = lab.createSession({ target: { provider: "mockapi", model: "mock/free" }, cwd })
    const said = () => s.items.flatMap(i => (i.kind === "notice" && /request/.test(i.text) ? [i.text] : []))
    let from = calls.length
    await lab.send(s.record.id, "read the notes")
    expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
    // the second request of the turn names the model the first was given to: one model sees the work through
    expect(calls.slice(from).map(c => c.body.model)).toEqual(["mock/free", "maker/small:free"])
    expect(said()).toEqual(["Mock API gave this request to maker/small:free. This conversation stays with it."])
    gone = "maker/small:free"; from = calls.length
    await lab.send(s.record.id, "read them again")
    expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
    gone = undefined
    // the model that was kept is asked first and refuses; the router is asked again, and its new choice is kept
    expect(calls.slice(from).map(c => c.body.model)).toEqual(["maker/small:free", "mock/free", "maker/other:free"])
    expect(said().slice(1)).toEqual(["maker/small:free did not take this request (HTTP 404). Mock API chooses a model again.", "Mock API gave this request to maker/other:free. This conversation stays with it."])
  })
  test("an HTTP error becomes a failed turn with the server's message", async () => {
    const { lab } = await makeLab({}, [endpoint()])
    const s = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd: tempDir() })
    fail = "server"
    await lab.send(s.record.id, "hi")
    const end = await lab.waitForTurn(s.record.id)
    fail = false
    expect(end.reason).toBe("error"); expect(end.error).toContain("500")
    expect(s.record.status).toBe("error")
  })
  test("too many requests is a usage limit with the time it is back, and no failed turn", async () => {
    const { lab } = await makeLab({}, [endpoint()])
    const s = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd: tempDir() })
    fail = true
    const before = Date.now()
    await lab.send(s.record.id, "hi")
    const end = await lab.waitForTurn(s.record.id)
    fail = false
    expect(end.reason).toBe("limit"); expect(end.error).toContain("usage limit is reached (HTTP 429): "); expect(end.error).toContain("rate limited")
    // the conversation stays usable, with why it stopped, and the limit is known with its reset
    expect(s.record.status).toBe("idle"); expect(s.record.error).toContain("429")
    const l = lab.limits.get("mockapi")!
    expect(l.reached).toBe("request limit")
    expect(l.windows[0]!.resetsAt! - before).toBeGreaterThan(3_590_000)
    // the service answers a turn begun after that: the limit is no longer held against it, though the time it named has not come
    await Bun.sleep(5)
    await lab.send(s.record.id, "hi again")
    expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
    expect(lab.limits.get("mockapi")!.reached).toBeUndefined(); expect(lab.limits.get("mockapi")!.windows).toEqual([])
  })
  test("a refusal that passes in seconds is waited out and the same request made again", async () => {
    const { lab } = await makeLab({}, [endpoint()])
    const s = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd: tempDir() })
    const said = () => s.items.flatMap(i => (i.kind === "notice" && /did not take the request now/.test(i.text) ? [i.text] : []))
    const waits = ASK_AGAIN.waits
    ASK_AGAIN.waits = [20, 20]
    try {
      // tokens counted by the minute, with the wait in the words of the answer, as Groq says it (2026-12-08)
      notNow.push(() => new Response(JSON.stringify({ error: { message: "Rate limit reached on tokens per minute (TPM): Limit 8000, Used 4145, Requested 4387. Please try again in 0.04s." } }), { status: 429 }))
      await lab.send(s.record.id, "hi")
      expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
      expect(said()).toHaveLength(1); expect(said()[0]).toContain("It asks to wait 1 s, then asking again."); expect(said()[0]).toContain("HTTP 429")
      expect(lab.limits.get("mockapi")?.reached).toBeUndefined()
      // overloaded, and too many requests with no time named: asked again after a wait that grows
      notNow.push(() => new Response(JSON.stringify({ error: { code: 503, message: "This model is currently experiencing high demand." } }), { status: 503 }), () => new Response('{"status":429,"title":"Too Many Requests"}', { status: 429 }))
      await lab.send(s.record.id, "hi again")
      expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
      expect(said()).toHaveLength(3); expect(said()[1]).toContain("HTTP 503"); expect(said()[2]).toContain("Waiting 1 s, then asking again.")
      // it goes on refusing with no time named: after the last wait the turn ends with what it said, a limit for 429
      for (let i = 0; i < 3; i++) notNow.push(() => new Response('{"status":429,"title":"Too Many Requests"}', { status: 429 }))
      await lab.send(s.record.id, "and again")
      const end = await lab.waitForTurn(s.record.id)
      expect(end.reason).toBe("limit"); expect(end.error).toContain("Too Many Requests"); expect(notNow).toHaveLength(0)
      // and an overloaded service that stays so is an error of the turn, not a limit
      for (let i = 0; i < 3; i++) notNow.push(() => new Response("overloaded", { status: 503 }))
      await lab.send(s.record.id, "once more")
      const failed = await lab.waitForTurn(s.record.id)
      expect(failed.reason).toBe("error"); expect(failed.error).toContain("503")
    } finally { ASK_AGAIN.waits = waits; notNow.length = 0 }
  })
  test("a conversation the service refuses for its size is cut and sent again, and the turn ends only when nothing is left to cut", async () => {
    const { lab } = await makeLab({}, [endpoint()])
    const cwd = tempDir()
    // 300 lines of 100 characters: a command output long enough that its middle can be left out
    writeFileSync(join(cwd, "notes.txt"), Array.from({ length: 300 }, (_, i) => `line ${i} ${"x".repeat(92)}`).join("\n"))
    const s = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd })
    const said = () => s.items.flatMap(i => (i.kind === "notice" && /did not take the request for its size/.test(i.text) ? [i.text] : []))
    // as Groq said it to a research path whose conversation had outgrown the tokens of a whole minute (2026-12-09)
    const groq = () => new Response(JSON.stringify({ error: { message: "Request too large for model `openai/gpt-oss-20b` in organization `org_x` service tier `on_demand` on tokens per minute (TPM): Limit 8000, Requested 13463, please reduce your message size and try again.", type: "tokens", code: "rate_limit_exceeded" } }), { status: 413 })
    try {
      await lab.send(s.record.id, "read the notes")
      expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
      const whole = JSON.stringify(calls.at(-1).body.messages).length
      notNow.push(groq)
      await lab.send(s.record.id, "told twice, and again")
      expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
      expect(said()).toHaveLength(1)
      expect(said()[0]).toContain("HTTP 413: it takes 8,000 and was sent 13,463, by its count")
      expect(said()[0]).toContain("shortened 1 of its oldest command outputs")
      expect(said()[0]).not.toContain("\u2014")
      const after = calls.at(-1).body.messages
      expect(JSON.stringify(after).length).toBeLessThan(whole * 0.6)
      expect(after.find((m: any) => m.role === "tool").content).toContain("[Rogue Scientist cut ")
      expect(after.at(-1)).toMatchObject({ role: "user", content: timed("told twice, and again") })
      // what the service said it takes is kept to from then on: no second refusal is needed to stay under it
      await lab.send(s.record.id, "told twice, once more")
      expect((await lab.waitForTurn(s.record.id)).reason).toBe("completed")
      expect(said()).toHaveLength(1)
      // nothing more can be cut: the task, and what the model has not read yet. The turn ends with the service's words
      const short = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd: tempDir() })
      notNow.push(groq)
      await lab.send(short.record.id, "hi")
      const end = await lab.waitForTurn(short.record.id)
      expect(end.reason).toBe("error"); expect(end.error).toContain("HTTP 413"); expect(end.error).toContain("Request too large")
    } finally { notNow.length = 0 }
  })
  test("reads a refusal for size and the sizes it names", () => {
    expect(tooLarge(413, "Request too large for model `m` on tokens per minute (TPM): Limit 8000, Requested 13463, please reduce your message size")).toEqual({ limit: 8000, requested: 13463 })
    expect(tooLarge(400, "This model's maximum context length is 8,192 tokens. However, your messages resulted in 9,000 tokens.")).toEqual({ limit: 8192, requested: 9000 })
    expect(tooLarge(413, "Payload Too Large")).toEqual({})
    expect(tooLarge(400, "The input is too long for this model.")).toEqual({})
    // a bad request for another reason, and "not now" by the minute, are not a matter of size
    expect(tooLarge(400, "Unknown parameter: stream_options")).toBeUndefined()
    expect(tooLarge(429, "Rate limit reached on tokens per minute (TPM): Limit 8000, Used 4145, Requested 4387.")).toBeUndefined()
  })
  test("a reply of Claude says what it was sent and how much of that was read from cache", async () => {
    const { claudeSent } = await import("../src/providers/claude-model")
    expect(claudeSent({ input_tokens: 12, cache_read_input_tokens: 180_000, cache_creation_input_tokens: 2_400, output_tokens: 900 }))
      .toBe(". The whole conversation was sent: 182,412 input tokens, 180,000 of them read from cache, 2,400 written to it for the next reply")
    // nothing from cache: the whole of it is read anew, which is what uses a plan up
    expect(claudeSent({ input_tokens: 95_000 })).toBe(". The whole conversation was sent: 95,000 input tokens, 0 of them read from cache")
    expect(claudeSent(undefined)).toBe(""); expect(claudeSent({})).toBe(""); expect(claudeSent({ input_tokens: "many" })).toBe("")
  })
  test("a conversation goes to Claude in parts that stay as they were, so that its cache can be read", async () => {
    const { claudeParts } = await import("../src/providers/claude-model")
    const { encodeInput } = await import("../src/providers/cli-reply")
    const tools = [{ name: "read_file", description: "Read", parameters: {} }] as any
    const messages: any[] = [{ role: "system", content: "You are in Rogue Scientist." }, { role: "user", content: "find it" }]
    const route = { parts: [] as string[], count: 0, mark: "", shape: "" }
    // the first reply: the tools and the history, one part
    expect(claudeParts({ tools, messages }, route)).toEqual([encodeInput({ tools, messages })])
    const first = route.parts[0]!
    // the model asked for a file and Rogue Scientist read it: one part more, and the first to the letter as it was
    messages.push({ role: "assistant", content: "", tool_calls: [{ id: "c1", type: "function", function: { name: "read_file", arguments: '{"path":"a.txt"}' } }] }, { role: "tool", tool_call_id: "c1", content: "forty two" })
    const second = [...claudeParts({ tools, messages }, route)]
    expect(second.length).toBe(2); expect(second[0]).toBe(first)
    expect(JSON.parse(second[1]!).history.map((m: any) => m.role)).toEqual(["assistant", "tool"])
    expect(second[1]).toContain("forty two"); expect(JSON.parse(second[1]!).history[1].tool).toBe("read_file")
    // asked again for the same reply (an unreadable one): the same parts, none added
    expect(claudeParts({ tools, messages }, route)).toEqual(second)
    messages.push({ role: "assistant", content: "It is 42." }, { role: "user", content: "and twice that?" })
    const third = [...claudeParts({ tools, messages }, route)]
    expect(third.slice(0, 2)).toEqual(second); expect(third.length).toBe(3); expect(third[2]).toContain("and twice that?")
    // an older message that changed (a conversation cut to fit): begun anew as one part
    messages[3].content = "[Rogue Scientist cut 9 characters of this older output here]"
    expect(claudeParts({ tools, messages }, route)).toEqual([encodeInput({ tools, messages })])
    // other tools: begun anew
    messages.push({ role: "assistant", content: "84." }, { role: "user", content: "thanks" })
    expect(claudeParts({ tools: [], messages }, route).length).toBe(1)
    // more parts than a message was seen to take: begun anew
    for (let i = 0; i < 199; i++) { messages.push({ role: "user", content: `more ${i}` }); expect(claudeParts({ tools: [], messages }, route).length).toBe(i + 2) }
    messages.push({ role: "user", content: "one more" })
    expect(claudeParts({ tools: [], messages }, route)).toEqual([encodeInput({ tools: [], messages })])
    // with no record of the conversation: one text, as before
    expect(claudeParts({ tools, messages })).toEqual([encodeInput({ tools, messages })])
  })
  test("an effort asked for one conversation reaches its provider, and Claude lists fable", async () => {
    const base = endpoint(), seen: Array<string | undefined> = []
    const { lab } = await makeLab({}, [{ ...base, open: opts => { seen.push(opts.effort); return base.open(opts) } }])
    const own = lab.createSession({ target: { provider: "mockapi", model: "mock-small", effort: "xhigh" }, cwd: tempDir() })
    const plain = lab.createSession({ target: { provider: "mockapi", model: "mock-small" }, cwd: tempDir() })
    expect(own.effort).toBe("xhigh"); expect(plain.effort).toBeUndefined()
    await lab.send(own.record.id, "hi"); await lab.waitForTurn(own.record.id)
    await lab.send(plain.record.id, "hi"); await lab.waitForTurn(plain.record.id)
    expect(seen).toEqual(["xhigh", undefined])
    const { claudeModelProvider } = await import("../src/providers/claude-model")
    expect((await claudeModelProvider(8, "high").listModels!()).map(m => m.id)).toEqual(["sonnet", "opus", "haiku", "fable"])
  })
  test("the wait a service asks for is read from its header or its words", () => {
    const h = (o: Record<string, string> = {}) => new Headers(o)
    expect(askedToWait(h({ "retry-after": "30" }), "")).toBe(30_000)
    expect(askedToWait(h({ "retry-after": "Wed, 09 Dec 2026 10:00:20 GMT" }), "", Date.parse("2026-12-09T10:00:00Z"))).toBe(20_000)
    expect(askedToWait(h(), "Limit 8000, Used 4145, Requested 4387. Please try again in 3.99s. Need more tokens?")).toBe(3990)
    expect(askedToWait(h(), "Please try again in 1m2.5s.")).toBe(62_500)
    expect(askedToWait(h(), "Please try again in 450ms.")).toBe(450)
    expect(askedToWait(h(), "You exceeded your current quota. Quota exceeded for metric: requests, limit: 10. Please retry in 34.268s.")).toBe(34_268)
    expect(askedToWait(h(), "Please try again in 2h3m.")).toBe(7_380_000)
    expect(askedToWait(h(), '{"status":429,"title":"Too Many Requests"}')).toBeUndefined()
    expect(askedToWait(h(), "The service may be temporarily overloaded, please try again later")).toBeUndefined()
  })
  test("a hosted endpoint without its key stays blocked and is never contacted", async () => {
    delete process.env.ROGUESCIENTIST_TEST_MISSING_KEY
    const p = endpointProvider("paid", { name: "Paid API", base_url: `http://localhost:${server.port}/v1`, api_key_env: "ROGUESCIENTIST_TEST_MISSING_KEY", category: "hosted" }, 8)
    const before = calls.length
    const { lab } = await makeLab({}, [p])
    expect(lab.availability.get("paid")?.blocked).toContain("ROGUESCIENTIST_TEST_MISSING_KEY")
    const s = lab.createSession({ target: { provider: "paid", model: "x" }, cwd: tempDir() })
    await lab.send(s.record.id, "hi")
    expect((await lab.waitForTurn(s.record.id)).reason).toBe("error")
    expect(calls.length).toBe(before)
  })
})

describe("native adapter helpers", () => {
  test("what a reply of Claude brought back is counted from the command's closing line, which is waited for a moment", async () => {
    // a stand-in for the command: the reply with the count as it stood when the reply began, and the closing line a little later
    const bin = tempDir(), was = process.env.PATH
    writeFileSync(join(bin, "claude"), [
      "#!/bin/sh",
      'case "$*" in *--help*) echo "--json-schema"; exit 0;; esac',
      "cat > /dev/null",
      `printf '%s\\n' '{"type":"system","subtype":"init","tools":["StructuredOutput"],"mcp_servers":[],"apiKeySource":"none","model":"claude-test"}'`,
      `printf '%s\\n' '{"type":"assistant","message":{"usage":{"input_tokens":2,"cache_creation_input_tokens":1102,"output_tokens":20},"content":[{"type":"tool_use","name":"StructuredOutput","input":{"answer":"Done."}}]}}'`,
      'if [ -f "$(dirname "$0")/no-closing" ]; then exec sleep 20; fi',
      "sleep 0.3",
      `printf '%s\\n' '{"type":"result","subtype":"error_max_turns","is_error":true,"num_turns":2,"usage":{"input_tokens":2,"cache_creation_input_tokens":1102,"output_tokens":102}}'`,
    ].join("\n") + "\n", { mode: 0o755 })
    process.env.PATH = `${bin}:${was}`
    try {
      const { complete } = await import("../src/providers/claude-model")
      const ask = async () => {
        const events: any[] = []
        const reply = await complete({ id: "m1", model: "opus", messages: [{ role: "user", content: "hi" }] as any, tools: [], signal: new AbortController().signal, emit: e => events.push(e) })
        return [reply.text, events.find(e => e.type === "usage")?.used]
      }
      expect(await ask()).toEqual(["Done.", { input: 1104, cached: 0, written: 1102, output: 102 }])
      // a command that gives no closing line is ended after the moment, with the count the reply itself carried
      writeFileSync(join(bin, "no-closing"), "")
      const began = Date.now()
      expect(await ask()).toEqual(["Done.", { input: 1104, cached: 0, written: 1102, output: 20 }])
      expect(Date.now() - began).toBeLessThan(8000)
    } finally { process.env.PATH = was }
  }, 20_000)
  test("a reply of Claude that holds neither a request nor an answer is refused with how it began", async () => {
    const bin = tempDir(), was = process.env.PATH
    writeFileSync(join(bin, "claude"), [
      "#!/bin/sh",
      'case "$*" in *--help*) echo "--json-schema"; exit 0;; esac',
      "cat > /dev/null",
      `printf '%s\\n' '{"type":"system","subtype":"init","tools":["StructuredOutput"],"mcp_servers":[],"apiKeySource":"none","model":"claude-test"}'`,
      `printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"StructuredOutput","input":{"calls":"[]"}}]}}'`,
      `printf '%s\\n' '{"type":"result","subtype":"error_max_turns","is_error":true,"num_turns":2,"usage":{"output_tokens":7}}'`,
    ].join("\n") + "\n", { mode: 0o755 })
    process.env.PATH = `${bin}:${was}`
    try {
      const { complete } = await import("../src/providers/claude-model")
      const events: any[] = []
      const said = 'Claude returned neither a request for a tool nor an answer. It began: "[{\\"StructuredOutput\\":{\\"calls\\":\\"[]\\"}}]"'
      // asked once more, and refused again: what it held is in the activity log and in the error
      await expect(complete({ id: "m1", model: "opus", messages: [{ role: "user", content: "hi" }] as any, tools: [], signal: new AbortController().signal, emit: e => events.push(e) })).rejects.toThrow(said)
      expect(events.filter(e => e.type === "raw").map(e => e.data)).toContain(said)
    } finally { process.env.PATH = was }
  })
  test("words of Claude followed by a form with nothing in it are the answer, and are not asked for again", async () => {
    // as in a live run (2026-12-15): each part of a reply is a message of its own, so the words come before the call
    const bin = tempDir(), was = process.env.PATH
    writeFileSync(join(bin, "claude"), [
      "#!/bin/sh",
      'case "$*" in *--help*) echo "--json-schema"; exit 0;; esac',
      "cat > /dev/null",
      `echo run >> "$(dirname "$0")/runs"`,
      `printf '%s\\n' '{"type":"system","subtype":"init","tools":["StructuredOutput"],"mcp_servers":[],"apiKeySource":"none","model":"claude-test"}'`,
      `printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"thinking","thinking":""}]}}'`,
      `printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"The best score is 0.849 on the held-out rows."}]}}'`,
      `printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"tool_use","name":"StructuredOutput","input":{}}]}}'`,
      `printf '%s\\n' '{"type":"result","subtype":"error_max_turns","is_error":true,"num_turns":2,"usage":{"output_tokens":40}}'`,
    ].join("\n") + "\n", { mode: 0o755 })
    process.env.PATH = `${bin}:${was}`
    try {
      const { complete } = await import("../src/providers/claude-model")
      const events: any[] = []
      const reply = await complete({ id: "m1", model: "opus", messages: [{ role: "user", content: "hi" }] as any, tools: [], signal: new AbortController().signal, emit: e => events.push(e) })
      expect(reply.text).toBe("The best score is 0.849 on the held-out rows.")
      expect(reply.calls).toEqual([])
      expect(events.filter(e => e.type === "notice")).toEqual([])
      expect(readFileSync(join(bin, "runs"), "utf8")).toBe("run\n")
      // the activity log says what was done with it, and how much it had written
      expect(events.filter(e => e.type === "raw").map(e => e.data)).toContain('Claude wrote its reply in words, 45 characters, and handed over a form with nothing in it. The words are the reply. It began: "The best score is 0.849 on the held-out rows."')
    } finally { process.env.PATH = was }
  })
  test("words of Claude before what it hands over are the beginning of its reply: a brief written so is not lost", async () => {
    // as in a live run (2026-12-16): the lead wrote its brief in words and handed over four sentences of what comes
    // next, only those were kept, and no goal reached Rogue Scientist
    const brief = '```roguescientist\\n{\\"type\\":\\"brief\\",\\"title\\":\\"Titanic\\",\\"problem\\":\\"Who survived.\\"}\\n```'
    const bin = tempDir(), was = process.env.PATH
    const line = (o: unknown) => `printf '%s\\n' '${JSON.stringify(o)}'`
    const init = `printf '%s\\n' '{"type":"system","subtype":"init","tools":["StructuredOutput"],"mcp_servers":[],"apiKeySource":"none","model":"claude-test"}'`
    const text = (t: string) => `printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"${t}"}]}}'`
    const closing = `printf '%s\\n' '{"type":"result","subtype":"success","is_error":false,"num_turns":1,"usage":{"output_tokens":90}}'`
    const script = (name: string, lines: string[]) => writeFileSync(join(bin, name), lines.join("\n") + "\n")
    writeFileSync(join(bin, "claude"), [
      "#!/bin/sh",
      'case "$*" in *--help*) echo "--json-schema"; exit 0;; esac',
      "cat > /dev/null",
      `echo run >> "$(dirname "$0")/runs"`,
      init,
      `. "$(dirname "$0")/reply"`,
      closing,
    ].join("\n") + "\n", { mode: 0o755 })
    process.env.PATH = `${bin}:${was}`
    try {
      const { complete } = await import("../src/providers/claude-model")
      const tools = [{ type: "function", name: "list_dir", description: "List", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } }] as any
      const ask = async () => {
        const events: any[] = []
        const reply = await complete({ id: "m1", model: "opus", messages: [{ role: "user", content: "hi" }] as any, tools, signal: new AbortController().signal, emit: e => events.push(e) })
        return { reply, raw: events.filter(e => e.type === "raw").map(e => String(e.data)), notices: events.filter(e => e.type === "notice") }
      }
      const written = '```roguescientist\n{"type":"brief","title":"Titanic","problem":"Who survived."}\n```'
      // words, and then an answer handed over: both, the words first
      script("reply", [text(brief), line({ type: "assistant", message: { content: [{ type: "tool_use", name: "StructuredOutput", input: { calls: [], answer: "Nothing has been measured yet. The plan above sets up the work." } }] } })])
      let got = await ask()
      expect(got.reply.text).toBe(`${written}\n\nNothing has been measured yet. The plan above sets up the work.`)
      expect(got.reply.calls).toEqual([])
      expect(got.notices).toEqual([])
      expect(got.raw.some(r => r.startsWith(`Claude wrote ${written.length} characters in words before what it handed over. They are kept as the beginning of its reply. It began: `))).toBe(true)
      // words in two parts, and then a request for a tool with no answer beside it: the words are the text of the reply
      script("reply", [text(brief), text("I will look at the files first."), line({ type: "assistant", message: { content: [{ type: "tool_use", name: "StructuredOutput", input: { calls: [{ tool: "list_dir", arguments: { path: "." } }] } }] } })])
      got = await ask()
      expect(got.reply.text).toBe(`${written}\n\nI will look at the files first.`)
      expect(got.reply.calls.map((c: any) => c.function.name)).toEqual(["list_dir"])
      // the same words handed over again are said once, and the log has nothing to say of it
      script("reply", [text("The best score is 0.849."), line({ type: "assistant", message: { content: [{ type: "tool_use", name: "StructuredOutput", input: { calls: [], answer: "The best score is 0.849. Next comes the checker." } }] } })])
      got = await ask()
      expect(got.reply.text).toBe("The best score is 0.849. Next comes the checker.")
      expect(got.raw.some(r => r.includes("in words before what it handed over"))).toBe(false)
      // each was one call to the model
      expect(readFileSync(join(bin, "runs"), "utf8")).toBe("run\nrun\nrun\n")
    } finally { process.env.PATH = was }
  })
  test("a reply of Claude in words that begins with a brief is the answer, and is not asked for again", async () => {
    // as in a live run (2026-12-15): the brief came as words and not through the structured output, the command asked
    // again by itself and ended at its one turn
    const brief = '```roguescientist\\n{\\"type\\":\\"brief\\",\\"title\\":\\"2000-point tour\\",\\"problem\\":\\"Find a closed tour.\\"}\\n```\\nI will measure the given tour first.'
    const bin = tempDir(), was = process.env.PATH
    writeFileSync(join(bin, "claude"), [
      "#!/bin/sh",
      'case "$*" in *--help*) echo "--json-schema"; exit 0;; esac',
      "cat > /dev/null",
      `echo run >> "$(dirname "$0")/runs"`,
      `printf '%s\\n' '{"type":"system","subtype":"init","tools":["StructuredOutput"],"mcp_servers":[],"apiKeySource":"none","model":"claude-test"}'`,
      `printf '%s\\n' '{"type":"assistant","message":{"content":[{"type":"text","text":"${brief}"}]}}'`,
      `printf '%s\\n' '{"type":"result","subtype":"error_max_turns","is_error":true,"num_turns":2,"usage":{"output_tokens":90}}'`,
    ].join("\n") + "\n", { mode: 0o755 })
    process.env.PATH = `${bin}:${was}`
    try {
      const { complete } = await import("../src/providers/claude-model")
      const events: any[] = []
      const reply = await complete({ id: "m1", model: "opus", messages: [{ role: "user", content: "hi" }] as any, tools: [], signal: new AbortController().signal, emit: e => events.push(e) })
      expect(reply.text).toBe('```roguescientist\n{"type":"brief","title":"2000-point tour","problem":"Find a closed tour."}\n```\nI will measure the given tour first.')
      expect(reply.calls).toEqual([])
      expect(events.filter(e => e.type === "notice")).toEqual([])
      expect(readFileSync(join(bin, "runs"), "utf8")).toBe("run\n")
    } finally { process.env.PATH = was }
  })
  test("Claude tool names map to kinds and readable titles", () => {
    expect(claudeToolKind("Bash")).toBe("exec"); expect(claudeToolKind("Edit")).toBe("edit"); expect(claudeToolKind("Read")).toBe("read")
    expect(claudeToolTitle("Read", { file_path: "/work/app/src/a.ts" }, "/work/app")).toBe("Read src/a.ts")
    expect(claudeEditDiff("Edit", { file_path: "/work/app/a.ts", old_string: "x", new_string: "y" }, "/work/app")).toContain("+y")
  })
  test("what a turn of Antigravity used is read from its answer to the prompt", async () => {
    const { antigravityUsed } = await import("../src/providers/antigravity")
    expect(antigravityUsed({ inputTokens: 13556, outputTokens: 5120, cachedReadTokens: 0, cachedWriteTokens: 0, thoughtTokens: 4594, totalTokens: 18676 })).toEqual({ input: 13556, cached: 0, written: 0, output: 5120 })
    expect(antigravityUsed({ inputTokens: 900, outputTokens: 10, cachedReadTokens: 700, cachedWriteTokens: 150 })).toEqual({ input: 900, cached: 700, written: 150, output: 10 })
    for (const none of [undefined, null, {}, "text", { inputTokens: "many" }, { inputTokens: 0, outputTokens: 0 }, { inputTokens: -5 }]) expect(antigravityUsed(none)).toBeUndefined()
  })
  test("Antigravity is started with the home this window runs on and the conversation it serves, so the commands its tools run reach this run", async () => {
    // run sr2 (2026-12-17): agy got no ROGUESCIENTIST_HOME, and every command of an Antigravity lead opened ~/.roguescientist
    const bin = tempDir(), cwd = tempDir(), home = tempDir(), dump = join(bin, "env.txt")
    writeFileSync(join(bin, "agy"), `#!/bin/sh\nif [ "$1" = acp ]; then env > "${dump}"; fi\nexit 1\n`, { mode: 0o755 })
    const keep = { PATH: process.env.PATH, ROGUESCIENTIST_HOME: process.env.ROGUESCIENTIST_HOME, ROGUESCIENTIST_SESSION_ID: process.env.ROGUESCIENTIST_SESSION_ID, GEMINI_API_KEY: process.env.GEMINI_API_KEY, ROGUESCIENTIST_EMBED_KEY: process.env.ROGUESCIENTIST_EMBED_KEY }
    Object.assign(process.env, { PATH: `${bin}:${keep.PATH}`, ROGUESCIENTIST_HOME: home, ROGUESCIENTIST_SESSION_ID: "s-parent", GEMINI_API_KEY: "secret-1", ROGUESCIENTIST_EMBED_KEY: "secret-2" })
    const { antigravityProvider } = await import("../src/providers/antigravity")
    const session = antigravityProvider.open({ sessionId: "s-lead", cwd, permissionMode: "allow-all" })
    try {
      await session.send("hello").catch(() => {})
      await until(() => existsSync(dump) && readFileSync(dump, "utf8").includes("PATH="), 5000)
      const got = Object.fromEntries(readFileSync(dump, "utf8").split("\n").map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]))
      expect(got.ROGUESCIENTIST_HOME).toBe(home)
      expect(got.ROGUESCIENTIST_SESSION_ID).toBe("s-lead") // its own, not the one of a program it was started from
      expect(got.GEMINI_API_KEY).toBeUndefined() // a key of the person's is still not handed to it
      expect(got.ROGUESCIENTIST_EMBED_KEY).toBeUndefined()
    } finally {
      await session.close?.()
      for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v
    }
  })

  test("Codex shell wrappers are unwrapped for display", () => {
    expect(unwrapShell(`/bin/zsh -lc 'ls -la'`)).toBe("ls -la")
    expect(unwrapShell("git status")).toBe("git status")
  })
})
