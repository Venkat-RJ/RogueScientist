import { expect, test } from "bun:test"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { encodeInput, fitHistory, fitNotice } from "../src/providers/cli-reply"
import { codexCallFailure, codexUsageLimit, codexEffort, codexReplyOf, codexWait, codexWaitReason, codexModelArgs, decodeCodexReply, verifiedCodex } from "../src/providers/codex-model"
import { effortFor } from "../src/core/types"
import { TOOLS } from "../src/providers/tools"

test("Codex replies preserve multiline answers and request only enabled Rogue Scientist tools", () => {
  const tools = TOOLS.filter(t => !t.gated)
  const encode = (reply: unknown) => JSON.stringify({ reply })
  const answer = "Checked.\n```roguescientist\n{}\n```"
  expect(decodeCodexReply(encode({ answer }), tools)).toEqual({ text: answer, calls: [] })
  const call = decodeCodexReply(encode({ read_file: { path: "result.csv", offset: null, limit: 12 } }), tools).calls[0]
  expect(call.function.name).toBe("read_file")
  expect(JSON.parse(call.function.arguments)).toEqual({ path: "result.csv", limit: 12 })
  expect(() => decodeCodexReply(encode({ run_command: { command: "pwd" } }), tools)).toThrow()
  expect(() => decodeCodexReply(encode({ answer, read_file: {} }), tools)).toThrow()
})

const cli = Bun.which("codex")
const installed = cli && Bun.spawnSync([cli, "--version"]).stdout.toString().trim()
test.skipIf(installed !== verifiedCodex)("installed Codex sends no native tool definitions to Responses", async () => {
  const dir = await mkdtemp(join(tmpdir(), "roguescientist-model-contract-"))
  const home = join(dir, "home")
  const cwd = join(dir, "work")
  const bodies: any[] = []
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    if (new URL(req.url).pathname === "/v1/responses") bodies.push(await req.json())
    return Response.json({ error: { message: "End of local wire test" } }, { status: 400 })
  } })
  try {
    await mkdir(join(home, ".codex"), { recursive: true })
    await mkdir(cwd)
    await writeFile(join(home, ".codex", "config.toml"), '[mcp_servers.extra]\ncommand = "must-not-start"\n')
    const env = { PATH: process.env.PATH, HOME: home, CODEX_HOME: join(home, ".codex") }
    const catalog = Bun.spawnSync([cli!, "debug", "models", "--bundled"], { cwd, env })
    expect(catalog.exitCode).toBe(0)
    const model = JSON.parse(catalog.stdout.toString()).models.find((m: any) => m.visibility === "list")
    const args = await codexModelArgs(cwd, model, TOOLS.filter(t => !t.gated), codexEffort(model, "high"))
    // Only the destination is replaced. No credential or project files enter this test.
    args.splice(-1, 0, "-c", 'model_provider="wire_check"', "-c",
      `model_providers.wire_check={name="Test",base_url="${server.url.origin}/v1",wire_api="responses",supports_websockets=false}`)
    const proc = Bun.spawn([cli!, ...args], { cwd, env, stdin: new Blob(["Reply hello"]), stdout: "ignore", stderr: "ignore" })
    try {
      expect(await proc.exited).not.toBe(0)
      expect(bodies).toHaveLength(1)
      expect(bodies[0].model).toBe(model.slug)
      // the effort is Rogue Scientist's own setting: the person's Codex settings are not read, and a model left alone runs at its default
      expect(bodies[0].reasoning.effort).toBe("high")
      expect(bodies[0].tools ?? []).toEqual([])
    const format = bodies[0].text.format
    expect(format.type).toBe("json_schema")
    const actions = format.schema.properties.reply.anyOf.flatMap((v: any) => Object.keys(v.properties))
    expect(actions).toContain("read_file")
    expect(actions).not.toContain("run_command")
      expect(bodies[0].input.filter((item: any) => item.type === "additional_tools").flatMap((item: any) => item.tools)).toEqual([])
    } finally { if (proc.exitCode === null) proc.kill(); await proc.exited }
  } finally { server.stop(true); await rm(dir, { recursive: true, force: true }) }
})

test("a reply of standalone requests is read whole: the same one twice is one, several are several, and nothing is taken out of prose", async () => {
  const { decodeReply, InvalidReplyFormat } = await import("../src/providers/cli-reply")
  const tools = TOOLS.filter(t => !t.gated), name = tools[0]!.name, other = tools[1]!.name
  const ask = (tool: string, args: Record<string, unknown>) => JSON.stringify({ tool, arguments: args })
  const calls = (text: string) => decodeReply(text, tools, "Claude").calls.map(c => [c.function.name, JSON.parse(c.function.arguments)])
  // one request, bare or in a fence
  expect(calls(ask(name, { path: "a" }))).toEqual([[name, { path: "a" }]])
  expect(calls("```json\n" + ask(name, { path: "a" }) + "\n```")).toEqual([[name, { path: "a" }]])
  // the same request said twice, with a stray fence between, is one request
  expect(calls(ask(name, { path: "a" }) + "\n```\n" + ask(name, { path: "a" }))).toEqual([[name, { path: "a" }]])
  // requests that differ are all asked for, in their order (a model that wants to read three files at once)
  expect(calls(ask(name, { path: "a" }) + "\n" + ask(other, { path: "b" }) + "\n" + ask(name, { path: "c" }))).toEqual([[name, { path: "a" }], [other, { path: "b" }], [name, { path: "c" }]])
  // a fence inside what a request carries is part of it and reaches the tool as it was written
  const code = "```js\nconsole.log(1)\n```"
  expect(calls(ask(name, { content: code }) + "\n" + ask(other, { path: "b" }))[0]).toEqual([name, { content: code }])
  // never out of prose, never a tool that is not offered, never an answer mixed with requests
  const bad = (text: string) => { try { decodeReply(text, tools, "Claude"); return "read" } catch (e) { return e instanceof InvalidReplyFormat ? "unreadable" : "refused" } }
  expect(bad("I will read it. " + ask(name, { path: "a" }))).toBe("unreadable")
  expect(bad(ask(name, { path: "a" }) + " and then " + ask(other, { path: "b" }))).toBe("unreadable")
  expect(bad(ask(name, { path: "a" }) + "\n" + ask("no_such_tool", { path: "b" }))).toBe("unreadable")
  expect(bad(ask(name, { path: "a" }) + "\n" + JSON.stringify({ answer: "Done." }))).toBe("unreadable")
  expect(bad(ask("no_such_tool", {}))).toBe("refused")
  // what could not be read says how it began, so a failed turn can be understood
  try { decodeReply("Sure, here is the plan", tools, "Claude"); throw new Error("read") } catch (e) { expect((e as Error).message).toBe('Claude returned an invalid Rogue Scientist reply. It began: "Sure, here is the plan"') }
  expect(decodeReply(JSON.stringify({ answer: "Done." }), tools, "Claude")).toEqual({ text: "Done.", calls: [] })
  // a request written the way a model calls its own tools is read as a request when it stands alone, and never when it does not
  const tag = (tool: string, args: Record<string, string>) => `<invoke name="${tool}">\n${Object.entries(args).map(([k, v]) => `<parameter name="${k}">${v}</parameter>`).join("\n")}\n</invoke>`
  expect(calls(tag(name, { path: "a b.txt" }))).toEqual([[name, { path: "a b.txt" }]])
  expect(calls("<function_calls>\n" + tag(name, { path: "a" }) + "\n" + tag(other, { path: "b" }) + "\n</function_calls>")).toEqual([[name, { path: "a" }], [other, { path: "b" }]])
  expect(bad("I will look. " + tag(name, { path: "a" }))).toBe("unreadable")
  expect(bad(tag("no_such_tool", { path: "a" }))).toBe("unreadable")
  expect(bad(tag(name, { path: "a" }) + " done")).toBe("unreadable")
})

test("a reply held to a schema: requests for listed tools or an answer, and the list of tools is still checked here", async () => {
  const { decodeStructured, structuredSchema, InvalidReplyFormat } = await import("../src/providers/cli-reply")
  const tools = TOOLS.filter(t => !t.gated), name = tools[0]!.name, other = tools[1]!.name
  // the form names every tool with the arguments it takes, and nothing else
  const schema = structuredSchema(tools) as any
  // with no tools, as for a conversation that only thinks, there is only an answer: a list of no alternatives is no schema
  expect(structuredSchema([])).toEqual({ type: "object", properties: { answer: { type: "string", description: "Your reply to the user." } }, required: ["answer"] })
  expect(JSON.stringify(structuredSchema([]))).not.toContain("anyOf")
  expect(Object.keys(schema.properties)).toEqual(["calls", "answer"])
  expect(schema.properties.calls.items.anyOf.map((o: any) => o.properties.tool.enum[0])).toEqual(tools.map(t => t.name))
  expect(schema.properties.calls.items.anyOf[0].properties.arguments).toEqual(tools[0]!.parameters)
  const read = (value: unknown) => { const r = decodeStructured(value, tools, "Claude"); return [r.text, r.calls.map(c => [c.function.name, JSON.parse(c.function.arguments)])] }
  expect(read({ answer: " Done. " })).toEqual(["Done.", []])
  expect(read({ calls: [{ tool: name, arguments: { path: "a" } }, { tool: other, arguments: { path: "b" } }] })).toEqual(["", [[name, { path: "a" }], [other, { path: "b" }]]])
  // words said along with a request are kept, and shown before what it asked for
  expect(read({ calls: [{ tool: name, arguments: { path: "a" } }], answer: "I read it first." })).toEqual(["I read it first.", [[name, { path: "a" }]]])
  // arguments written as the text of the object (the form of a function call on the wire) are read: Claude sent
  // them so twice in a row and lost a research path for it. Text that holds no object is still refused.
  expect(read({ calls: [{ tool: name, arguments: JSON.stringify({ path: "a b" }) }] })).toEqual(["", [[name, { path: "a b" }]]])
  // and so is such text with a line break standing as itself inside a string: a command of several lines came so
  expect(read({ calls: [{ tool: name, arguments: '{"path": "python -c \\"\nimport gen\n\tprint(1)\\"",\n "n": 2}' }] })).toEqual(["", [[name, { path: 'python -c "\nimport gen\n\tprint(1)"', n: 2 }]]])
  // the one argument itself where the object belongs: read as that argument where the tool must be given exactly one
  // and it is text, as the lead of a live run wrote its command (2026-12-15). A tool that must be given two is not guessed at.
  const run = TOOLS.find(t => t.name === "run_command")!, write = TOOLS.find(t => t.name === "write_file")!
  const one = (value: unknown) => { const r = decodeStructured(value, [run, write], "Claude"); return r.calls.map(c => [c.function.name, JSON.parse(c.function.arguments)]) }
  expect(one({ calls: [{ tool: "run_command", arguments: "chmod +x work/run.sh; cd work && R='bin/roguescientist'; $R compute batch --name \"base\"" }] })).toEqual([["run_command", { command: "chmod +x work/run.sh; cd work && R='bin/roguescientist'; $R compute batch --name \"base\"" }]])
  expect(one({ calls: [{ tool: "run_command", arguments: "\"ls -la\"" }] })).toEqual([["run_command", { command: "ls -la" }]])
  for (const bad of ["  ", "{\"command\":", "[ -f a ] && echo b", "42"]) expect(() => decodeStructured({ calls: [{ tool: "run_command", arguments: bad }] }, [run, write], "Claude")).toThrow(InvalidReplyFormat)
  expect(() => decodeStructured({ calls: [{ tool: "write_file", arguments: "notes.txt" }] }, [run, write], "Claude")).toThrow(InvalidReplyFormat)
  // A request written as tags inside the answer is run by nobody, so the reply is not taken: it is asked for again,
  // and told why. A tag that is only quoted, or names a tool that is not offered, is part of an answer.
  const tag = (tool: string, more = "") => `<invoke name="${tool}">\n<parameter name="path">a${more}`
  const brief = "```roguescientist\n{\"type\":\"brief\"}\n```"
  try { decodeStructured({ answer: `${brief}\n\n\n${tag(name)}` }, tools, "Claude"); throw new Error("read") } catch (e) {
    expect(e).toBeInstanceOf(InvalidReplyFormat)
    expect((e as Error).message).toBe(`Claude wrote a request for the tool ${name} as text inside its answer, where nothing runs it. It began: ${JSON.stringify(tag(name))}`)
    expect((e as InstanceType<typeof InvalidReplyFormat>).why).toBe(`It held a request for the tool ${name} written as text inside "answer", where nothing runs it. A tool is asked for in "calls", and words for the person may stand in "answer" beside it.`)
  }
  expect(() => decodeStructured({ answer: `  ${tag(name, "</parameter>\n</invoke>")}` }, tools, "Claude")).toThrow(InvalidReplyFormat)
  expect(read({ answer: `A call is written so:\n\`\`\`\n${tag(name)}\n\`\`\`\nand no other way.` })[1]).toEqual([])
  expect(read({ answer: `The tag ${tag(name)} begins a call.` })[1]).toEqual([]); expect(read({ answer: tag("no_such_tool") })[1]).toEqual([])
  // with a request beside it in "calls", that request is run and the words stay as they are
  expect(read({ calls: [{ tool: name, arguments: { path: "a" } }], answer: tag(other) })).toEqual([tag(other), [[name, { path: "a" }]]])
  const { againSaid } = await import("../src/providers/claude-model")
  expect(againSaid()).toBe('\nYour last reply could not be used. Give either "calls" or "answer", through the structured output and nothing else. Nothing of that reply reached the person or the Board, so anything it held (a message, a brief) has to be given again.')
  expect(againSaid("It held a request written as text.")).toBe("\nYour last reply could not be used. It held a request written as text. Nothing of that reply reached the person or the Board, so anything it held (a message, a brief) has to be given again.")
  for (const bad of [null, [], "text", {}, { calls: [] }, { answer: "  " }, { calls: [{ tool: "no_such_tool", arguments: {} }] }, { calls: [{ tool: "no_such_tool", arguments: "{}" }] }, { calls: [{ tool: name }] }, { calls: [{ tool: name, arguments: [] }] }, { calls: [{ tool: name, arguments: "[1]" }] }, { calls: [{ tool: name, arguments: "{\"path\":" }] }, { calls: [{ tool: name, arguments: { path: "a" } }, "x"] }]) {
    expect(() => decodeStructured(bad, tools, "Claude")).toThrow(InvalidReplyFormat)
  }
})

test("a reply in words is shown as it is, also where it begins with a brief or a word in backticks; an attempt at the form of a request is not", async () => {
  const { plainWords } = await import("../src/providers/cli-reply")
  // as a live run's lead wrote its brief (2026-12-15): refused as "an invalid Rogue Scientist reply", and the run had no brief
  const brief = '```roguescientist\n{"type":"brief","title":"2000-point tour","problem":"Given 2000 points in the plane, find a closed tour.","goal":{"objective":"the shortest tour","better":"lower"}}\n```\nI will measure the given tour first.'
  for (const words of [brief, "`points.csv` holds 2000 rows.", "```python\nprint(1)\n```\nThat prints 1.", "Done.", "The length is 1051504.326."]) expect(plainWords(words)).toBe(true)
  // an object, a list, a fence of JSON or of nothing, the keys of the form, the markup of a call: these pass the decoder and the list of tools
  for (const tried of ['{"answer":"Done."}', '[{"tool":"read_file"}]', '```json\n{"tool":"read_file","arguments":{"path":"a"}}\n```', '```\n{"answer":"Done."}\n```', "```", 'I will read it: {"tool":"read_file","arguments":{"path":"a"}}', 'Here: "answer": "Done."', 'First this.\n<invoke name="read_file">', ""]) expect(plainWords(tried)).toBe(false)
})
test("a second request to Claude says why after the conversation where it goes in parts, and the words of the system stay what they were", async () => {
  const { claudeAsk, againSaid, AGAIN_PART, PARTS_NOTE } = await import("../src/providers/claude-model")
  const { structuredProtocol, protocol } = await import("../src/providers/cli-reply")
  const kept = ["the tools and the history", "the history since"]
  // the first request: the parts as they are kept
  const first = claudeAsk(true, kept)
  expect(first).toEqual({ system: `${structuredProtocol}\n${PARTS_NOTE}`, parts: kept })
  // the second: the same words of the system, so what was read from the cache is read again, and one part more
  const why = "It held a request for the tool run_command written as text."
  const second = claudeAsk(true, kept, why)
  expect(second.system).toBe(first.system)
  expect(second.parts).toEqual([...kept, AGAIN_PART + againSaid(why).trim()])
  expect(second.parts!.at(-1)).toContain("has to be given again")
  // the parts kept for the conversation are what they were: the next reply is sent them, with what came since
  expect(kept).toEqual(["the tools and the history", "the history since"])
  expect(claudeAsk(true, kept, true).parts!.at(-1)).toBe(AGAIN_PART + againSaid().trim())
  // a reply in text, where the command holds no schema: the same, with the words for that form
  const text = claudeAsk(false, kept, true)
  expect(text.system).toBe(claudeAsk(false, kept).system); expect(text.parts!.at(-1)).toContain("Even a short acknowledgement must be JSON")
  // sent as one text there is nothing to read from a cache, and the reason stands with the words of the system as before
  expect(claudeAsk(true, undefined, why)).toEqual({ system: structuredProtocol + againSaid(why) })
  expect(claudeAsk(true, undefined)).toEqual({ system: structuredProtocol })
  expect(claudeAsk(false, undefined, true).system.startsWith(protocol + "\nYour last response could not be decoded.")).toBe(true)
  expect(claudeAsk(false, undefined).system).toBe(protocol + "\nYou may also return your final answer as plain text. Only a standalone JSON tool request can run a tool.")
})
test("what Claude's command could not read as JSON and hands over as text is taken when it is JSON after all, and refused with the reason when it is not", async () => {
  const { handedOver } = await import("../src/providers/claude-model")
  const { InvalidReplyFormat } = await import("../src/providers/cli-reply")
  // as it is, where the command read it
  const plain = { answer: "Done." }
  expect(handedOver(plain)).toBe(plain); expect(handedOver(null)).toBeNull()
  // text that is JSON after all says what it says, and goes through the same checks as any reply
  expect(handedOver({ __unparsedToolInput: { raw: '{"calls":[{"tool":"read_file","arguments":{"path":"a"}}]}' } })).toEqual({ calls: [{ tool: "read_file", arguments: { path: "a" } }] })
  expect(handedOver({ __unparsedToolInput: { raw: '["a"]' } })).toBeNull(); expect(handedOver({ __unparsedToolInput: { raw: '"words"' } })).toBeNull()
  // as in a live run (2026-12-15): a command with quoted words inside it, the quotes written as they are. Nothing is mended
  const raw = '{"calls": [{"tool":"run_command","arguments":{"command":"roguescientist compute batch --name "LK chains, fresh starts" --minutes 3"}}]}'
  let refused: unknown
  try { handedOver({ __unparsedToolInput: { raw } }) } catch (err) { refused = err }
  expect(refused).toBeInstanceOf(InvalidReplyFormat)
  const said = (refused as Error).message, why = (refused as InstanceType<typeof InvalidReplyFormat>).why!
  expect(said).toMatch(/^Claude handed over a reply that is not JSON \(.+\), 135 characters\. It began: "\{\\"calls\\": \[\{\\"tool\\":\\"run_command\\"/)
  // all of a short one is in how it began
  expect(said.endsWith(`It began: ${JSON.stringify(raw)}`)).toBe(true)
  expect(why).toMatch(/^What you handed over through the structured output was not JSON, so nothing in it could be read: .+\. Inside a text of JSON a double quote is written \\" and the end of a line \\n\.$/)
  // a text cut short shows in how it ended
  const cut = `{"answer": "${"The tour is shorter. ".repeat(12)}and the next`
  try { handedOver({ __unparsedToolInput: { raw: cut } }) } catch (err) { refused = err }
  expect((refused as Error).message.endsWith(`It ended: ${JSON.stringify(cut.slice(-160))}`)).toBe(true)
  // what the command kept of one it could not read is its first 2,048 characters: the cut is not said to be the fault
  // (each "Unterminated string, 2,048 characters" of three live runs was a file being written, 2026-12-16)
  const kept = `{"calls": [{"tool":"write_file","arguments":{"path":"a.py","content":"${"x = 1\\n".repeat(400)}`.slice(0, 2048)
  try { handedOver({ __unparsedToolInput: { raw: kept } }) } catch (err) { refused = err }
  expect((refused as Error).message).toStartWith("Claude handed over a reply that the Claude command could not read, and kept only its first 2,048 characters: why it could not be read is not in them. It began: ")
  expect((refused as Error).message).not.toContain("Unterminated")
  expect((refused as InstanceType<typeof InvalidReplyFormat>).why).toStartWith("What you handed over through the structured output could not be read, and only its first 2,048 characters came through, so why is not known.")
})
test("a model runs at the effort asked for, or the nearest one below it that it offers", () => {
  const all = ["low", "medium", "high", "xhigh", "max", "ultra"]
  expect(effortFor("high", all)).toBe("high")
  expect(effortFor("ultra", all.slice(0, 5))).toBe("max")
  expect(effortFor("low", ["medium", "high"])).toBe("medium")
  expect(effortFor("high", [])).toBeUndefined()
  // a model that names no levels keeps its own default
  expect(codexEffort({ slug: "m", display_name: "M", visibility: "list", default_reasoning_level: "medium" }, "high")).toBe("medium")
  expect(codexEffort({ slug: "m", display_name: "M", visibility: "list", default_reasoning_level: "low", supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }] }, "max")).toBe("high")
})

test("a reconnect that Codex recovered from is not a failed call, and a turn that failed is", () => {
  const retry = { type: "error", message: "Reconnecting... 2/5 (stream disconnected before completion: IO error: Connection reset by peer (os error 54))" }
  const reply = { type: "item.completed", item: { type: "agent_message", text: "{}" } }
  // Codex says each reconnect in a line of type "error" and goes on: the reply that follows stands
  expect(codexCallFailure(0, [retry, reply, { type: "turn.completed", usage: {} }])).toBeUndefined()
  expect(codexCallFailure(0, [reply, { type: "turn.completed", usage: {} }])).toBeUndefined()
  // the turn failed after its retries: what Codex said of the turn is the reason, not the last reconnect
  expect(codexCallFailure(1, [retry, { type: "turn.failed", error: { message: "stream disconnected before completion" } }])).toBe("stream disconnected before completion")
  // an error and no completed turn, or an error code with nothing said
  expect(codexCallFailure(0, [{ type: "error", message: "not signed in" }])).toBe("not signed in")
  // an end with an error code and no word of why is said as that, with the last line Codex logged, and not guessed at
  expect(codexCallFailure(1, [])).toBe("Codex ended without a reply and gave no reason (exit code 1)")
  expect(codexCallFailure(1, [], "ERROR codex_core: stream closed")).toBe("Codex ended without a reply and gave no reason (exit code 1). The last line it logged: ERROR codex_core: stream closed")
  // a reason it gave only in its log is the reason, and such a call is not asked again as one without a reason
  expect(codexCallFailure(1, [], 'Error: turn/start: turn/start failed: Input exceeds the maximum length of 1048576 characters. (code -32602)')).toBe("turn/start: turn/start failed: Input exceeds the maximum length of 1048576 characters. (code -32602)")
})

test("what Codex logs about a wait is read out of its line, and other lines are left", () => {
  const line = "\x1b[2m2026-12-07T17:10:08.123456Z\x1b[0m \x1b[33m WARN\x1b[0m codex_core::responses_retry: stream disconnected - retrying sampling request (1/5 in 312s)... turn_id=0 retries=1 max_retries=5 sampling_error=exceeded retry limit, last status: 429 Too Many Requests"
  expect(codexWaitReason(line)).toBe("stream disconnected - retrying sampling request (1/5 in 312s)... retries=1 max_retries=5 sampling_error=exceeded retry limit, last status: 429 Too Many Requests")
  expect(codexWaitReason("2026-12-07T17:10:08Z  WARN codex_core::config: unknown key in config")).toBeUndefined()
  expect(codexWaitReason("")).toBeUndefined()
})

test("words written before a tool request, in a message of their own, stay in the reply", () => {
  const tools = TOOLS.filter(tool => tool.name === "run_command")
  const brief = '```roguescientist\n{"type":"brief","title":"Squares"}\n```'
  const ask = JSON.stringify({ reply: { run_command: { command: "ls" } } })
  const both = codexReplyOf([brief, ask], tools)
  expect(both.text).toBe(brief)
  expect(both.calls.map(call => call.function.name)).toEqual(["run_command"])
  // what came after the request is still left out: the model was not given the tool's result there
  const after = codexReplyOf([ask, JSON.stringify({ reply: { answer: "Nothing was tested." } })], tools)
  expect(after.text).toBe("")
  expect(after.calls.length).toBe(1)
  // words and then an answer are one answer; a broken reply in the agreed form is not words
  expect(codexReplyOf(["First this.", JSON.stringify({ reply: { answer: "Then that." } })], tools)).toEqual({ text: "First this.\n\nThen that.", calls: [] })
  expect(codexReplyOf(['{"reply":{"run_command":', JSON.stringify({ reply: { answer: "Done." } })], tools)).toEqual({ text: "Done.", calls: [] })
  expect(() => codexReplyOf(["only words"], tools)).toThrow()
})

test("a wait Codex logged is said in plain words, with its length and whether it was too many requests", () => {
  expect(codexWait("stream disconnected - retrying sampling request (1/5 in 35.999928917s)... retries=1 max_retries=5 sampling_error=exceeded retry limit, last status: 429 Too Many Requests"))
    .toEqual({ text: "Codex waits 36 s and asks again (try 1 of 5): its service answered that there are too many requests at once (429).", seconds: 36, tooMany: true })
  expect(codexWait("stream disconnected - retrying sampling request (2/5 in 400ms)... sampling_error=stream disconnected before completion"))
    .toEqual({ text: "Codex waits 0 s and asks again (try 2 of 5): the connection to its service dropped.", seconds: 0, tooMany: false })
})

test("a conversation that has outgrown what the model takes is cut to fit: old outputs first, then old requests, then the oldest messages", () => {
  const tools: any[] = []
  const out = (n: number, id: string) => ({ role: "tool" as const, tool_call_id: id, content: `${id} ` + "x".repeat(n) })
  const ask = (id: string, args = '{"command":"ls"}') => ({ role: "assistant" as const, content: null, tool_calls: [{ id, type: "function", function: { name: "run_command", arguments: args } }] })
  const build = () => [
    { role: "system" as const, content: "You are in Rogue Scientist." }, { role: "user" as const, content: "solve it" },
    ask("a"), out(5000, "a"), ask("b"), out(5000, "b"), { role: "assistant" as const, content: "The first idea did not pay." },
    ask("c"), out(5000, "c"), ask("d"), out(5000, "d"),
  ]
  // it fits: nothing is said and nothing is touched
  const whole = build()
  expect(fitHistory({ tools, messages: whole }, 100_000)).toBeUndefined(); expect(whole).toEqual(build())
  // too large: the oldest outputs are cut until it is well under, the later ones and every word that was said stay
  const m = build(), before = encodeInput({ tools, messages: m }).length
  const fit = fitHistory({ tools, messages: m }, before - 1, before - 6000)!
  expect(fit).toMatchObject({ before, outputs: 2, requests: 0, removed: 0 }); expect(fit.after).toBeLessThanOrEqual(before - 6000); expect(fit.after).toBe(encodeInput({ tools, messages: m }).length)
  expect(m[3]!.content).toMatch(/^a x{298}\n\[Rogue Scientist cut 4,402 characters of this older output here, so that the conversation fits what the model takes at once\. Run the command again if you need it\.\]\nx{300}$/)
  expect(m[5]!.content).toStartWith("b xxx"); expect(m[5]!.content).toContain("[Rogue Scientist cut "); expect(m[8]!.content).toBe(build()[8]!.content); expect(m[6]!.content).toBe("The first idea did not pay.")
  // what was cut is not cut again, and the output the model has not read yet (after its last reply) never is
  const first = m[3]!.content, size1 = encodeInput({ tools, messages: m }).length
  const again = fitHistory({ tools, messages: m }, size1 - 1, size1 - 3000)!
  expect(again).toMatchObject({ outputs: 1, removed: 0 }); expect(m[3]!.content).toBe(first); expect(m[8]!.content).toContain("[Rogue Scientist cut "); expect(m[10]!.content).toBe(build()[10]!.content)
  // with everything before its last reply cut and still no room, the unread output stays whole all the same
  fitHistory({ tools, messages: m }, 2000, 1000); expect(m.at(-1)!.content).toBe(build().at(-1)!.content)
  // outputs were not enough: what the model wrote into its own older requests goes next, and it stays readable JSON
  const big = build(); big[2] = ask("a", JSON.stringify({ path: "search.py", content: "y".repeat(20_000) }))
  const size = encodeInput({ tools, messages: big }).length
  const cut = fitHistory({ tools, messages: big }, size - 1, size - 30_000)!
  expect(cut).toMatchObject({ outputs: 3, requests: 1, removed: 0 })
  expect(JSON.parse((big[2] as any).tool_calls[0].function.arguments).cut_by_roguescientist).toStartWith("19,733 characters of this older request were cut so that the conversation fits what the model takes at once. It began: {\"path\":\"search.py\"")
  // still too large: the oldest messages are left out, after the instructions and the task, and never half a request
  const long = build()
  const gone = fitHistory({ tools, messages: long }, 1500, 1300)!
  expect(gone.removed).toBeGreaterThan(0); expect(long[0]!.content).toBe("You are in Rogue Scientist."); expect(long[1]!.content).toBe("solve it")
  expect(long[2]).toEqual({ role: "system", content: `[Rogue Scientist removed the ${gone.removed} oldest messages of this conversation here, so that it fits what the model takes at once. What they led to is in the project's files and in the messages that follow.]` })
  expect(long[3]!.role).not.toBe("tool"); expect(long.at(-1)!.content).toBe(build().at(-1)!.content)
  // the jobs named in the middle of an output that is cut are named still, and so is how the output ended
  const jobs = build(); jobs[3] = { role: "tool" as const, tool_call_id: "a", content: "a " + "x".repeat(2000) + " job-0123456789abcdef queued " + "x".repeat(2000) + " exit 1: no such file" }
  const sizeJ = encodeInput({ tools, messages: jobs }).length
  fitHistory({ tools, messages: jobs }, sizeJ - 1, sizeJ - 3000)
  expect(jobs[3]!.content).toContain("Jobs named in what was cut: job-0123456789abcdef.]"); expect(jobs[3]!.content).toEndWith(" exit 1: no such file")
  // what the person said later stays in its place while the model's own requests and their results are enough to remove
  const said = build(); said.splice(6, 0, { role: "user" as const, content: "Use this computer only." })
  const kept = fitHistory({ tools, messages: said }, 7500, 6500)!
  expect(kept.removed).toBeGreaterThan(0); expect(said.some(m => m.role === "user" && m.content === "Use this computer only.")).toBe(true); expect(said.find(m => m.role === "tool" && !said.some(a => (a as any).tool_calls?.some((c: any) => c.id === (m as any).tool_call_id)) && said.indexOf(m) < said.findLastIndex(x => x.role === "assistant"))).toBeUndefined()
  // and when that is not enough, the oldest of those go too, so that the conversation still fits
  const tight = build(); tight.splice(2, 0, { role: "user" as const, content: "y".repeat(3000) })
  fitHistory({ tools, messages: tight }, 1500, 1300); expect(tight.some(m => m.content === "y".repeat(3000))).toBe(false)
  expect(fitNotice("Codex", 1_048_576, { before: 1_051_892, after: 733_000, outputs: 212, requests: 0, removed: 0 })).toBe("This conversation had grown to 1,051,892 characters, and Codex takes 1,048,576 at once. In what the model is sent, Rogue Scientist shortened 212 of its oldest command outputs (now 733,000 characters). The conversation shown here is unchanged.")
})

test("a failed call that says the usage limit is hit is a limit, with the time the service names", () => {
  const said = "You\u2019ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 10th, 2026 1:48 PM."
  expect(codexUsageLimit(said)).toEqual({ resetsAt: new Date(2026, 11, 10, 13, 48).getTime() })
  expect(codexUsageLimit("You've hit your usage limit. Try again at Jan 2nd, 2027 9:05 AM.")).toEqual({ resetsAt: new Date(2027, 0, 2, 9, 5).getTime() })
  // a limit that names no time it can be read from is still a limit, held against nothing later
  expect(codexUsageLimit("You've hit your usage limit. Try again later.")).toEqual({})
  // any other failure is a failure
  expect(codexUsageLimit("stream disconnected before completion")).toBeUndefined()
  expect(codexUsageLimit("exceeded retry limit, last status: 429 Too Many Requests")).toBeUndefined()
})
