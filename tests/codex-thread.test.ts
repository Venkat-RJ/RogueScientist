import { expect, test } from "bun:test"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { encodeInput } from "../src/providers/cli-reply"
import { startCodexServer, verifiedCodex } from "../src/providers/codex-model"
import { CodexServer, CodexServerGone, CodexThread, CodexTurnFailed, CROWDED, type CodexWire } from "../src/providers/codex-thread"
import { TOOLS } from "../src/providers/tools"

const tools = TOOLS.filter(t => !t.gated)
const schema = { type: "object" }

/** A stand-in for Codex's server: it opens threads, and ends each turn the way `turn` says. */
function standIn(turn: (n: number, say: (o: any) => void, thread: string, id: string) => void = (n, say, thread, id) => {
  say({ method: "item/completed", params: { threadId: thread, item: { type: "userMessage" } } })
  say({ method: "item/completed", params: { threadId: thread, item: { type: "agentMessage", text: JSON.stringify({ reply: { answer: `ok ${n}` } }) } } })
  say({ method: "thread/tokenUsage/updated", params: { threadId: thread, turnId: id, tokenUsage: { last: { inputTokens: 1000 * n, cachedInputTokens: 900 * (n - 1), outputTokens: 5, reasoningOutputTokens: 2, totalTokens: 0 }, total: {}, modelContextWindow: 272_000 } } })
  say({ method: "turn/completed", params: { threadId: thread, turn: { id, status: "completed", items: [] } } })
}) {
  const queue: string[] = [], asked: any[] = []
  let wake: (() => void) | undefined, stopped = false, threads = 0, turns = 0
  const say = (o: any) => { queue.push(JSON.stringify(o)); wake?.() }
  const wire: CodexWire = {
    write(line) {
      const m = JSON.parse(line)
      asked.push(m)
      if (m.method === "thread/start") say({ id: m.id, result: { thread: { id: `thread-${++threads}` } } })
      else if (m.method === "turn/start") { const id = `turn-${++turns}`, n = turns; say({ id: m.id, result: { turn: { id } } }); queueMicrotask(() => turn(n, say, m.params.threadId, id)) }
      else if (m.id !== undefined && m.method) say({ id: m.id, result: {} })
    },
    lines: (async function* () { while (!stopped) { while (queue.length) yield queue.shift()!; if (!stopped) await new Promise<void>(r => { wake = r }) } })(),
    stop() { stopped = true; wake?.() },
  }
  const server = new CodexServer(wire)
  const sent = () => asked.filter(m => m.method === "turn/start").map(m => m.params.input[0].text as string)
  return { server, asked, say, sent, started: () => asked.filter(m => m.method === "thread/start").length, thread: new CodexThread(async () => ({ server, dir: "/nowhere" })) }
}
const request = (messages: any[], signal = new AbortController().signal) => ({ model: "gpt-test", messages, tools, signal })

test("the first call of a thread carries the whole conversation, and each later call only what was added", async () => {
  const { thread, sent, started, asked, server } = standIn()
  const messages: any[] = [{ role: "system", content: "You work in /p." }, { role: "user", content: "Read notes.txt" }]
  const first = await thread.turn(request(messages), { effort: "high", schema })
  expect(first.whole).toBe(true)
  expect(first.texts).toEqual([JSON.stringify({ reply: { answer: "ok 1" } })])
  expect(sent()[0]).toBe(encodeInput({ tools, messages }))
  const start = asked.find(m => m.method === "thread/start")!.params
  // nothing of the thread is written to disk, and Codex is shown an empty folder and may write nowhere
  expect(start).toMatchObject({ ephemeral: true, model: "gpt-test", cwd: "/nowhere", sandbox: "read-only", approvalPolicy: "never" })
  expect(asked.find(m => m.method === "turn/start")!.params).toMatchObject({ effort: "high", outputSchema: schema })

  // what the model asked for and what came back: its own request is in the thread already, as it wrote it
  messages.push({ role: "assistant", content: null, tool_calls: [{ id: "call-1", type: "function", function: { name: "read_file", arguments: '{"path":"notes.txt"}' } }] })
  messages.push({ role: "tool", tool_call_id: "call-1", content: "the notes" })
  const second = await thread.turn(request(messages), { schema })
  expect(second.whole).toBe(false)
  expect(started()).toBe(1)
  expect(JSON.parse(sent()[1]!)).toEqual({ history: [{ role: "tool", content: "the notes", tool_call_id: "call-1", tool: "read_file" }] })
  expect(second.tokens).toEqual({ inputTokens: 2000, cachedInputTokens: 900, outputTokens: 5, reasoningOutputTokens: 2 })
  expect(second.window).toBe(272_000)

  // the person writes after an answer: only their words go
  messages.push({ role: "assistant", content: "It says: the notes" }, { role: "user", content: "And the second file?" })
  await thread.turn(request(messages), { schema })
  expect(started()).toBe(1)
  expect(JSON.parse(sent()[2]!)).toEqual({ history: [{ role: "user", content: "And the second file?" }] })
  server.stop()
})

test("a conversation that is no longer what the thread was given begins a new thread with the whole of it", async () => {
  const { thread, sent, started, server } = standIn()
  const messages: any[] = [{ role: "system", content: "You work in /p." }, { role: "user", content: "x".repeat(400) }]
  await thread.turn(request(messages), { schema })
  messages.push({ role: "assistant", content: "done" }, { role: "user", content: "go on" })
  // Rogue Scientist shortened an older message so that the conversation fits
  messages[1].content = "x".repeat(40) + " [Rogue Scientist cut 360 characters]"
  const again = await thread.turn(request(messages), { schema })
  expect(again.whole).toBe(true)
  expect(again.began).toBe("what the conversation holds before the last reply changed")
  expect(started()).toBe(2)
  expect(sent()[1]).toBe(encodeInput({ tools, messages }))
  // and another model is another thread
  messages.push({ role: "assistant", content: "more" }, { role: "user", content: "and now?" })
  const other = await thread.turn({ ...request(messages), model: "gpt-other" }, { schema })
  expect(other.began).toBe("the model changed")
  expect(started()).toBe(3)
  // the same call made once more, with nothing added, is a new thread too: a thread takes no empty message
  const same = await thread.turn({ ...request(messages), model: "gpt-other" }, { schema })
  expect(same.began).toBe("nothing was added since the last reply")
  server.stop()
})

test("a turn Codex ends as failed is said in its words, and the thread is left", async () => {
  const limit = "You've hit your usage limit. Visit https://chatgpt.com/codex/settings/usage to purchase more credits or try again at Dec 10th, 2026 1:48 PM."
  let fail = true
  const { thread, started, server } = standIn((n, say, threadId, id) => {
    if (fail) return say({ method: "turn/completed", params: { threadId, turn: { id, status: "failed", items: [], error: { message: limit, codexErrorInfo: "usageLimitExceeded" } } } })
    say({ method: "item/completed", params: { threadId, item: { type: "agentMessage", text: "{}" } } })
    say({ method: "turn/completed", params: { threadId, turn: { id, status: "completed", items: [] } } })
  })
  const messages: any[] = [{ role: "user", content: "hello" }]
  const failed = await thread.turn(request(messages), { schema }).catch(e => e)
  expect(failed).toBeInstanceOf(CodexTurnFailed)
  expect(failed.message).toBe(limit)
  expect(failed.kind).toBe("usageLimitExceeded")
  fail = false
  expect((await thread.turn(request(messages), { schema })).whole).toBe(true)
  expect(started()).toBe(2)
  server.stop()
})

test("a wait is said while the turn goes on, a call that is stopped interrupts its turn, and anything Codex does itself is named", async () => {
  const waits: string[] = []
  let hold = false
  const { thread, asked, server } = standIn((n, say, threadId, id) => {
    say({ method: "error", params: { threadId, turnId: id, willRetry: true, error: { message: "stream disconnected, retrying 1/5 in 200ms" } } })
    if (hold) return
    say({ method: "item/completed", params: { threadId, item: { type: "commandExecution" } } })
    say({ id: 900, method: "item/commandExecution/requestApproval", params: { threadId } })
    say({ method: "item/completed", params: { threadId, item: { type: "agentMessage", text: "{}" } } })
    say({ method: "turn/completed", params: { threadId, turn: { id, status: "completed", items: [] } } })
  })
  const messages: any[] = [{ role: "user", content: "hello" }]
  const turn = await thread.turn(request(messages), { schema, waits: m => waits.push(m) })
  expect(waits).toEqual(["stream disconnected, retrying 1/5 in 200ms"])
  expect(turn.other).toEqual(["commandExecution", "a request to its client (item/commandExecution/requestApproval)"])
  // what Codex asked of its client was refused
  expect(asked.find(m => m.id === 900)?.error?.message).toBe("Rogue Scientist does not answer this.")

  hold = true
  const stop = new AbortController()
  messages.push({ role: "assistant", content: "x" }, { role: "user", content: "again" })
  const running = thread.turn(request(messages, stop.signal), { schema }).catch(e => e)
  await Bun.sleep(20)
  stop.abort()
  expect((await running).name).toBe("AbortError")
  expect(asked.some(m => m.method === "turn/interrupt" && m.params.turnId === "turn-2")).toBe(true)
  server.stop()
})

test("a thread that holds nearly all the model takes at once, or that Codex shortened, is marked for Rogue Scientist to shorten first", async () => {
  let compact = false
  const { thread, started, server } = standIn((n, say, threadId, id) => {
    if (compact) say({ method: "item/completed", params: { threadId, item: { type: "contextCompaction" } } })
    say({ method: "item/completed", params: { threadId, item: { type: "agentMessage", text: "{}" } } })
    say({ method: "thread/tokenUsage/updated", params: { threadId, turnId: id, tokenUsage: { last: { inputTokens: n === 1 ? 1000 : Math.ceil(272_000 * CROWDED) + 1, cachedInputTokens: 0, outputTokens: 1, reasoningOutputTokens: 0 }, modelContextWindow: 272_000 } } })
    say({ method: "turn/completed", params: { threadId, turn: { id, status: "completed", items: [] } } })
  })
  const messages: any[] = [{ role: "user", content: "hello" }]
  await thread.turn(request(messages), { schema })
  expect(thread.crowded).toBeUndefined()
  messages.push({ role: "assistant", content: "x" }, { role: "user", content: "again" })
  await thread.turn(request(messages), { schema })
  expect(thread.crowded).toEqual({ tokens: Math.ceil(272_000 * CROWDED) + 1, window: 272_000 })
  // Codex was quicker and shortened the thread: what the model knows is no longer what Rogue Scientist holds, so it is left
  compact = true
  thread.crowded = undefined
  messages.push({ role: "assistant", content: "x" }, { role: "user", content: "again" })
  await thread.turn(request(messages), { schema })
  expect(thread.crowded).toBeDefined()
  messages.push({ role: "assistant", content: "x" }, { role: "user", content: "again" })
  compact = false
  expect((await thread.turn(request(messages), { schema })).whole).toBe(true)
  expect(started()).toBe(2)
  server.stop()
})

test("a server that ends in the middle of a turn ends the call as a server that is gone", async () => {
  const { thread, server } = standIn(() => { queueMicrotask(() => server.stop()) })
  const gone = await thread.turn(request([{ role: "user", content: "hello" }]), { schema }).catch(e => e)
  expect(gone).toBeInstanceOf(CodexServerGone)
  expect(await thread.turn(request([{ role: "user", content: "hello" }]), { schema }).catch(e => e)).toBeInstanceOf(CodexServerGone)
})

const cli = Bun.which("codex")
const installed = cli && Bun.spawnSync([cli, "--version"]).stdout.toString().trim()
test.skipIf(installed !== verifiedCodex)("installed Codex, in its server mode, sends one conversation under one name and each call as the last one with more at its end", async () => {
  const dir = await mkdtemp(join(tmpdir(), "roguescientist-thread-contract-"))
  const home = join(dir, "home"), cwd = join(dir, "work"), ran = join(dir, "notify-ran")
  const bodies: any[] = []
  const event = (o: any) => `event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    if (new URL(req.url).pathname !== "/v1/responses") return Response.json({ error: { message: "not here" } }, { status: 404 })
    bodies.push(await req.json())
    const n = bodies.length, text = JSON.stringify({ reply: n === 1 ? { read_file: { path: "notes.txt", offset: null, limit: null } } : { answer: `ok ${n}` } })
    return new Response(event({ type: "response.created", response: { id: `resp_${n}` } }) +
      event({ type: "response.output_item.done", output_index: 0, item: { type: "message", role: "assistant", id: `msg_${n}`, content: [{ type: "output_text", text }] } }) +
      event({ type: "response.completed", response: { id: `resp_${n}`, usage: { input_tokens: 1000 * n, input_tokens_details: { cached_tokens: 900 * (n - 1) }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 1000 * n + 5 } } }), { headers: { "content-type": "text/event-stream" } })
  } })
  let codex: CodexServer | undefined
  try {
    await mkdir(join(home, ".codex"), { recursive: true })
    await mkdir(cwd)
    // the person's own Codex settings: a tool server, and a program started when a turn ends. Neither may start.
    await writeFile(join(home, ".codex", "config.toml"), `notify = ["/bin/sh", "-c", "touch ${ran}"]\n\n[mcp_servers.extra]\ncommand = "must-not-start"\n`)
    const env = { PATH: process.env.PATH!, HOME: home, CODEX_HOME: join(home, ".codex") }
    const model = JSON.parse(Bun.spawnSync([cli!, "debug", "models", "--bundled"], { cwd, env }).stdout.toString()).models.find((m: any) => m.visibility === "list")
    // Only the destination is replaced. No credential or project files enter this test.
    const started = await startCodexServer(cli!, [model], env, ['model_provider="wire_check"',
      `model_providers.wire_check={name="Test",base_url="${server.url.origin}/v1",wire_api="responses",supports_websockets=false}`])
    codex = started.server
    const thread = new CodexThread(async () => started)
    const messages: any[] = [{ role: "system", content: "You work in /p." }, { role: "user", content: "Read notes.txt" }]
    const ask = () => thread.turn({ model: model.slug, messages, tools, signal: new AbortController().signal }, { effort: "high", schema: { type: "object", properties: { reply: { type: "object" } }, required: ["reply"], additionalProperties: false } })
    const first = await ask()
    expect(first.other).toEqual([])
    expect(JSON.parse(first.texts[0]!).reply.read_file.path).toBe("notes.txt")
    messages.push({ role: "assistant", content: null, tool_calls: [{ id: "call-1", type: "function", function: { name: "read_file", arguments: '{"path":"notes.txt"}' } }] })
    messages.push({ role: "tool", tool_call_id: "call-1", content: "the notes" })
    const second = await ask()
    expect(second.whole).toBe(false)
    expect(second.tokens).toMatchObject({ inputTokens: 2000, cachedInputTokens: 900 })
    messages.push({ role: "assistant", content: "ok 2" }, { role: "user", content: "And the second file?" })
    await ask()

    expect(bodies).toHaveLength(3)
    // one name for the conversation in every call: that is what the service reads its cache by
    expect(typeof bodies[0].prompt_cache_key).toBe("string")
    expect(bodies.map(b => b.prompt_cache_key)).toEqual(Array(3).fill(bodies[0].prompt_cache_key))
    // and each call is the one before it, with the model's reply and what was added at its end
    for (const n of [1, 2]) {
      expect(bodies[n].input.slice(0, bodies[n - 1].input.length)).toEqual(bodies[n - 1].input)
      expect(bodies[n].input.slice(bodies[n - 1].input.length).map((item: any) => item.role)).toEqual(["assistant", "user"])
    }
    const said = (body: any) => JSON.stringify(body.input.at(-1).content)
    expect(said(bodies[0])).toContain("Read notes.txt")
    expect(said(bodies[1])).toContain("the notes")
    expect(said(bodies[1])).not.toContain("Read notes.txt")
    expect(said(bodies[2])).toContain("And the second file?")
    // a language model and nothing more, as when Codex is started for one reply
    for (const body of bodies) {
      expect(body.model).toBe(model.slug)
      expect(body.reasoning.effort).toBe("high")
      expect(body.tools ?? []).toEqual([])
      expect(body.text.format.type).toBe("json_schema")
      expect(body.input.filter((item: any) => item.type === "additional_tools").flatMap((item: any) => item.tools)).toEqual([])
    }
    await Bun.sleep(300)
    expect(await Bun.file(ran).exists()).toBe(false)
  } finally { codex?.stop(); server.stop(true); await rm(dir, { recursive: true, force: true }) }
}, 60_000)
