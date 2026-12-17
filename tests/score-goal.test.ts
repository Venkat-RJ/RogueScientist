import { expect, test } from "bun:test"
import { ModelSession, type CompletionRequest, type ModelReply } from "../src/providers/openai"
import { requestsCompetitionRun } from "../src/research/score-goal"
import type { AgentEvent } from "../src/core/types"
import { ComputeService } from "../src/compute/service"

const request = "Solve Squares. https://www.kaggle.com/competitions/squares-in-squares"

async function observe(prompt: string, respond: (request: CompletionRequest) => ModelReply) {
  const events: AgentEvent[] = []
  const model = new ModelSession({ cwd: process.cwd(), model: "test", permissionMode: "ask" },
    { base_url: "" }, 10, "test", undefined, async () => [], async input => respond(input))
  const end = new Promise<void>(resolve => model.subscribe(e => {
    events.push(e)
    if (e.type === "turn-end") resolve()
  }))
  await model.send(prompt)
  await end
  return events
}

test("a plan stays open until the scored run takes action or reports a blocker", async () => {
  let calls = 0
  const events = await observe(request, input => {
    calls++
    if (calls === 1) {
      expect(input.messages.at(-1)?.content).toContain("distinct accepted cases")
      expect(input.messages.at(-1)?.content).toContain("roguescientist score add")
    }
    if (calls === 2) expect(input.messages.at(-1)?.content).toContain("next available tool action")
    return { text: calls === 1 ? "I'll generate a baseline." : "Blocked: the competition requires access to gated data.", calls: [] }
  })
  expect(calls).toBe(2)
  expect(events.at(-1)).toMatchObject({ type: "turn-end", reason: "error", error: expect.stringContaining("gated data") })
})

test("a claimed score without evidence cannot complete a competition run", async () => {
  const events = await observe(request, () => ({ text: "Verified score 1!", calls: [] }))
  expect(events.filter(e => e.type === "notice")).toHaveLength(2)
  expect(events.at(-1)).toMatchObject({ type: "turn-end", reason: "error" })
})

test("a scored run that asks for sub agents ends its turn there, so that they start", async () => {
  let calls = 0
  const events = await observe(request, () => { calls++; return { text: 'Two approaches are worth trying at once.\n<roguescientist-delegate agent="codex-cli" path="tilted">Try tilted layouts.</roguescientist-delegate>', calls: [] } })
  // held open for a score, the request was shown as made and the model was sent on alone: no path ever started
  expect(calls).toBe(1)
  expect(events.filter(e => e.type === "notice")).toHaveLength(0)
  expect(events.at(-1)).toMatchObject({ type: "turn-end", reason: "completed" })
})

test("in the Laboratory a turn ends when the agent stops: nothing is added by the wording of the prompt and no turn is held open", async () => {
  const events: AgentEvent[] = []
  let calls = 0, sent: CompletionRequest | undefined
  const model = new ModelSession({ cwd: process.cwd(), model: "test", permissionMode: "ask", led: true },
    { base_url: "" }, 10, "test", undefined, async () => [], async input => { calls++; sent = input; return { text: "Here is the brief, with my goal in it.", calls: [], finishReason: "stop" } as ModelReply })
  const end = new Promise<void>(resolve => model.subscribe(e => { events.push(e); if (e.type === "turn-end") resolve() }))
  await model.send(request)
  await end
  expect(calls).toBe(1)
  expect(sent!.messages.filter(m => m.role === "system" && String(m.content).includes("verified local score"))).toHaveLength(0)
  expect(events.filter(e => e.type === "notice")).toHaveLength(0)
  expect(events.at(-1)).toMatchObject({ type: "turn-end", reason: "completed" })
})

test("a reply cut off before it said anything is asked for once more, and a second one ends the turn at the limit", async () => {
  let calls = 0
  const once = await observe("What is a packing?", input => ++calls === 1 ? { text: "", calls: [], finishReason: "length" }
    : (expect(input.messages.at(-1)?.content).toContain("cut off"), { text: "An arrangement.", calls: [], finishReason: "stop" }))
  expect(calls).toBe(2)
  expect(once.at(-1)).toMatchObject({ type: "turn-end", reason: "completed" })
  calls = 0
  const twice = await observe("What is a packing?", () => (calls++, { text: "", calls: [], finishReason: "length" }))
  expect(calls).toBe(2)
  expect(twice.at(-1)).toMatchObject({ type: "turn-end", reason: "limit" })
})

test("a question about the competition can finish normally", async () => {
  const question = request.replace("Solve Squares.", "What are the rules?")
  expect(requestsCompetitionRun(question)).toBe(false)
  expect(requestsCompetitionRun(request.replace("Solve Squares", "Can you solve Squares"))).toBe(true)
  const events = await observe(question, () => ({ text: "These are the rules.", calls: [] }))
  expect(events.at(-1)).toMatchObject({ type: "turn-end", reason: "completed" })
})

test("local CPU scope excludes remote compute before allocating a job or lease", async () => {
  const before = process.env.ROGUESCIENTIST_LOCAL_CPU_ONLY
  process.env.ROGUESCIENTIST_LOCAL_CPU_ONLY = "1"
  try {
    const svc = new ComputeService()
    expect((await svc.discover(process.cwd())).map(r => r.id)).toEqual(["local"])
    await expect(svc.allocate("T4", 2)).rejects.toThrow("local CPU")
    await expect(svc.submit({project: process.cwd(), argv: ["true"], runtimeId: "kaggle"})).rejects.toThrow("local CPU")
  } finally {
    if (before === undefined) delete process.env.ROGUESCIENTIST_LOCAL_CPU_ONLY
    else process.env.ROGUESCIENTIST_LOCAL_CPU_ONLY = before
  }
})
