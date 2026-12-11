import { describe, expect, test } from "bun:test"
import { ModelSession, refusedForSize, tooLarge, type CompletionRequest, type ModelMessage, type ModelReply } from "../src/providers/openai"
import { compactNotice, putSummary, spanToSummarise, summaryAsk, SUMMARY_SYSTEM } from "../src/providers/compact"
import type { AgentEvent, OpenOptions } from "../src/core/types"

const tool = (id: string, output: string): ModelMessage[] => [
  { role: "assistant", content: null, tool_calls: [{ id, type: "function", function: { name: "run_command", arguments: JSON.stringify({ command: `python step.py ${id}` }) } }] },
  { role: "tool", tool_call_id: id, content: output },
]
/** A conversation of `rounds` commands with their outputs, then the agent's words and what the person said last. */
const long = (rounds: number, output = "x".repeat(2000)): ModelMessage[] => [
  { role: "system", content: "instructions" },
  { role: "user", content: "Pack the squares. Never change check.py." },
  ...Array.from({ length: rounds }, (_, i) => tool(`c${i}`, `${i}: ${output}`)).flat(),
  { role: "assistant", content: "The best so far is 22.739." },
  { role: "user", content: "go on" },
]

describe("which part of a conversation a summary stands for", () => {
  test("the instructions, the task that began it and the latest part stay; a result stays with its request", () => {
    const messages = long(20)
    const span = spanToSummarise(messages)!
    expect(span.from).toBe(2)
    // the latest part: about three tenths of the whole, and it does not begin with a result
    expect(span.to).toBeGreaterThan(20)
    expect(span.to).toBeLessThan(messages.length - 2)
    expect(messages[span.to]!.role).not.toBe("tool")
    expect(messages[span.to - 1]!.role).toBe("tool")
  })
  test("nothing where there is too little to gain", () => {
    expect(spanToSummarise(long(1))).toBeUndefined()
    expect(spanToSummarise([{ role: "system", content: "i" }, { role: "user", content: "hello" }])).toBeUndefined()
  })
  test("what the model has not read yet is never part of it", () => {
    const messages = [...long(6), { role: "user", content: "y".repeat(50_000) } as ModelMessage]
    const span = spanToSummarise(messages)!
    expect(span.to).toBeLessThanOrEqual(messages.findLastIndex(m => m.role === "assistant"))
  })
})

describe("what the model is asked to summarise", () => {
  test("a long output is given by its beginning and end, and what was said to the agent by four times as much", () => {
    const said = "Keep the seed at 7. " + "z".repeat(2000) + " And never submit."
    const ask = summaryAsk([...tool("c1", "start " + "x".repeat(5000) + " exit code 1"), { role: "user", content: said }])!
    const text = ask[1]!.content as string
    expect(text).toContain("Result: start ")
    expect(text).toContain("characters not shown")
    expect(text).toContain("exit code 1")
    expect(text).toContain("asked for run_command: {\"command\":\"python step.py c1\"}")
    // 2,038 characters said to the agent are under three times its allowance and stay whole
    expect(text).toContain(`Said to the agent: ${said}`)
    expect(ask[0]!.role).toBe("system")
  })
  test("an earlier summary is handed over whole, and the task that began the conversation is given to judge by", () => {
    const messages = long(20), span = spanToSummarise(messages)!
    const earlier = "The codes so far: alpha 4417, beta 9032. " + "It was found that ".repeat(200) + "the seed is 7."
    putSummary(messages, span, earlier)
    const ask = summaryAsk(messages.slice(2), Infinity, messages[1]!.content as string)!
    const text = ask[1]!.content as string
    expect(text).toContain(`An earlier summary, which stood in place of what came before this part: ${earlier}`)
    expect(text).not.toContain("[Rogue Scientist put this summary")
    expect(text).toStartWith("The task that began the conversation stays in its place, before your summary, so do not repeat it. It is given here only so that you know what matters:\n\nPack the squares. Never change check.py.\n\nBelow is the part to summarise")
  })
  test("less is shown of each where the whole would not fit, and nothing is asked when even that does not fit", () => {
    const span = Array.from({ length: 30 }, (_, i) => tool(`c${i}`, "o".repeat(3000))).flat()
    const whole = (summaryAsk(span)![1]!.content as string).length
    const less = (summaryAsk(span, whole - 5000)![1]!.content as string).length
    expect(less).toBeLessThan(whole - 5000)
    expect(summaryAsk(span, 500)).toBeUndefined()
  })
})

test("a summary stands in the place of the messages it was written from, and says so", () => {
  const messages = long(20), span = spanToSummarise(messages)!, n = span.to - span.from, was = messages.length
  expect(putSummary(messages, span, "  Tried 20 steps; best 22.739.  ")).toBe(n)
  expect(messages).toHaveLength(was - n + 1)
  expect(messages[1]!.content).toBe("Pack the squares. Never change check.py.")
  expect(messages[2]).toEqual({ role: "system", content: `[Rogue Scientist put this summary in place of the ${n} oldest messages of this conversation, so that it fits what the model takes at once. It was written from those messages; what they led to is also in the project's files and in the messages that follow.]\n\nTried 20 steps; best 22.739.` })
  expect(messages.at(-1)!.content).toBe("go on")
  expect(compactNotice("Claude", n, 50_000, 12_000)).toBe(`This conversation had grown to 50,000 characters, near what Claude takes at once. In what the model is sent, a summary the model wrote now stands in place of its ${n} oldest messages (now 12,000 characters). The task that began it and the latest messages are as they were. The conversation shown here is unchanged.`)
})

test("a refusal for size said in words by a model's own command is read as one", () => {
  expect(refusedForSize("Claude model call failed: Prompt is too long")).toEqual({})
  expect(refusedForSize("Grok model call failed: This model's maximum prompt length is 131072 but the request contains 219731 tokens.")).toEqual({ limit: 131072, requested: 219731 })
  expect(refusedForSize("Codex model call failed: Your input exceeds the context window of this model.")).toEqual({})
  expect(refusedForSize("Claude model call failed: check the installed Claude CLI and its login")).toBeUndefined()
  expect(refusedForSize("Claude did not confirm a single subscription turn with all native tools disabled: it took 2 turns.")).toBeUndefined()
  // the endpoints' own refusals read as before
  expect(tooLarge(413, "Request too large for model: Limit 8000, Requested 13463")).toEqual({ limit: 8000, requested: 13463 })
  expect(tooLarge(400, "bad tool name")).toBeUndefined()
})

// ---- a whole turn, with a stand-in for the model ----

type Respond = (request: CompletionRequest) => ModelReply | Promise<ModelReply>
const history = (rounds: number): NonNullable<OpenOptions["history"]> => [
  { role: "user", text: "Pack the squares. Never change check.py." },
  ...Array.from({ length: rounds }, (_, i) => ({ role: "assistant" as const, text: `${i}: ${"x".repeat(2000)}`, tool: { id: `c${i}`, name: "run_command", args: JSON.stringify({ command: `python step.py ${i}` }) } })),
  { role: "assistant", text: "The best so far is 22.739." },
]
const session = (respond: Respond, rounds = 30) => new ModelSession({ cwd: process.cwd(), model: "test", permissionMode: "ask", history: history(rounds) },
  { name: "Claude", base_url: "" }, 0, "test", undefined, async () => [], async request => {
    // as a model's own command does: what it said is passed on by the call itself
    const reply = await respond(request)
    if (reply.text) request.emit({ type: "text", id: request.id, text: reply.text })
    return reply
  })
async function turn(model: ModelSession, prompt: string) {
  const events: AgentEvent[] = []
  let ended!: () => void
  const end = new Promise<void>(resolve => { ended = resolve })
  const off = model.subscribe(e => { events.push(e); if (e.type === "turn-end") ended() })
  await model.send(prompt)
  await end
  off()
  return events
}
const isSummaryAsk = (r: CompletionRequest) => r.tools.length === 0 && String(r.messages[0]!.content).startsWith(SUMMARY_SYSTEM)
const notices = (events: AgentEvent[]) => events.flatMap(e => (e.type === "notice" ? [e.text] : []))
const ended = (events: AgentEvent[]) => events.flatMap(e => (e.type === "turn-end" ? [`${e.reason}: ${e.error ?? ""}`] : [])).join()
const texts = (events: AgentEvent[]) => events.flatMap(e => (e.type === "text" ? [e.text] : []))

describe("a conversation that has outgrown its model", () => {
  test("refused for its size by a model's own command: the model writes a summary of the oldest part, and the turn goes on", async () => {
    const seen: CompletionRequest[] = []
    const model = session(request => {
      seen.push({ ...request, messages: [...request.messages] })
      if (isSummaryAsk(request)) return { text: "Thirty steps were run with step.py. The best is 22.739. check.py must not be changed.", calls: [] }
      if (request.messages.length > 30) throw new Error("Claude model call failed: Prompt is too long")
      return { text: "Going on from 22.739.", calls: [] }
    })
    const events = await turn(model, "go on")
    expect(seen).toHaveLength(3)
    // refused, then asked for the summary with no tools, then sent again with the summary in place
    expect(isSummaryAsk(seen[1]!)).toBe(true)
    expect(String(seen[1]!.messages[1]!.content)).toContain("asked for run_command: {\"command\":\"python step.py 0\"}")
    expect(String(seen[1]!.messages[1]!.content)).toContain("you know what matters:\n\nPack the squares. Never change check.py.")
    const last = seen[2]!.messages
    expect(last[1]!.content).toBe("Pack the squares. Never change check.py.")
    expect(String(last[2]!.content)).toMatch(/^\[Rogue Scientist put this summary in place of the \d+ oldest messages[^]*check\.py must not be changed\.$/)
    expect(last.at(-1)!.content).toBe("go on")
    expect(last.length).toBeLessThan(30)
    expect(seen[2]!.summarised).toBe(true)
    // the person is told once, and what the model wrote as the summary is no part of the conversation
    expect(notices(events).filter(t => /a summary the model wrote now stands in place/.test(t))).toHaveLength(1)
    expect(notices(events)[0]).toStartWith("Claude did not take the request for its size (Claude model call failed: Prompt is too long).")
    expect(texts(events)).toEqual(["Going on from 22.739."])
    expect(events.some(e => e.type === "turn-end" && e.reason === "completed")).toBe(true)
  })

  test("where no summary can be had the conversation is cut, as before", async () => {
    let asks = 0
    const sizes: number[] = []
    const model = session(request => {
      if (isSummaryAsk(request)) { asks++; throw new Error("Claude model call failed: overloaded") }
      sizes.push(JSON.stringify(request.messages).length)
      if (sizes.length === 1) throw new Error("Claude model call failed: Prompt is too long")
      return { text: "Going on.", calls: [] }
    })
    const events = await turn(model, "go on")
    expect(asks).toBe(1)
    expect(sizes[1]!).toBeLessThan(sizes[0]! * 0.75)
    expect(notices(events).some(t => /Rogue Scientist shortened \d+ of its oldest command outputs/.test(t))).toBe(true)
    expect(notices(events).some(t => /a summary the model wrote/.test(t))).toBe(false)
    expect(texts(events)).toEqual(["Going on."])
  })

  test("a summary is written once for a reply, and a turn that still does not fit ends with what the model said", async () => {
    let asks = 0, calls = 0
    const model = session(request => {
      if (isSummaryAsk(request)) { asks++; return { text: "A summary.", calls: [] } }
      calls++
      throw new Error("Claude model call failed: Prompt is too long")
    })
    const events = await turn(model, "go on")
    expect(asks).toBe(1)
    expect(calls).toBeGreaterThan(1)
    expect(calls).toBeLessThan(12)
    expect(ended(events)).toMatch(/Prompt is too long/)
  })

  test("any other failure of a model's own command ends the turn as it did, and is not asked again", async () => {
    let calls = 0
    const model = session(() => { calls++; throw new Error("Claude model call failed: check the installed Claude CLI and its login") })
    const events = await turn(model, "go on")
    expect(calls).toBe(1)
    expect(ended(events)).toMatch(/check the installed Claude CLI/)
  })

  test("a model that says its room is nearly full gets the summary before its next reply, not a refusal", async () => {
    const seen: CompletionRequest[] = []
    const model = session(request => {
      seen.push({ ...request, messages: [...request.messages] })
      if (isSummaryAsk(request)) return { text: "Thirty steps; best 22.739.", calls: [] }
      // the first reply asks for a command and says how full the room is
      if (seen.length === 1) {
        request.emit({ type: "usage", usage: { inputTokens: 170_000, outputTokens: 500, contextTokens: 170_500, contextWindow: 200_000 } })
        return { text: "", calls: [{ id: "n1", type: "function", function: { name: "list_dir", arguments: JSON.stringify({ path: "." }) } }] }
      }
      request.emit({ type: "usage", usage: { inputTokens: 190_000, outputTokens: 900, contextTokens: 20_000, contextWindow: 200_000 } })
      return { text: "Done.", calls: [] }
    })
    const events = await turn(model, "go on")
    expect(seen).toHaveLength(3)
    expect(seen[0]!.summarised).toBeUndefined()
    expect(isSummaryAsk(seen[1]!)).toBe(true)
    expect(seen[2]!.summarised).toBe(true)
    expect(seen[2]!.messages.length).toBeLessThan(seen[0]!.messages.length)
    // what the model read last, the output of its command, is whole and follows its request
    expect(seen[2]!.messages.at(-1)!.role).toBe("tool")
    expect(seen[2]!.messages.at(-2)!.tool_calls?.[0]?.id).toBe("n1")
    expect(notices(events).find(t => /a summary the model wrote/.test(t))).toStartWith("This conversation had grown to 170,500 tokens, and the model takes 200,000 at once.")
    expect(texts(events)).toEqual(["Done."])
  })
})
