import { describe, expect, test } from "bun:test"
import { ModelSession, type CompletionRequest, type ModelReply } from "../src/providers/openai"
import { simProvider } from "../src/providers/sim"
import { steerArg } from "../src/core/lab"
import type { AgentEvent, Provider } from "../src/core/types"
import { makeLab, until, untimed } from "./helpers"

type Respond = (request: CompletionRequest, model: ModelSession) => ModelReply | Promise<ModelReply>
const session = (respond: Respond) => {
  const model: ModelSession = new ModelSession({ cwd: process.cwd(), model: "test", permissionMode: "ask" },
    { base_url: "" }, 0, "test", undefined, async () => [], async input => respond(input, model))
  return model
}
async function turn(model: ModelSession, prompt: string, on?: (e: AgentEvent) => void) {
  const events: AgentEvent[] = []
  let ended!: () => void
  const end = new Promise<void>(resolve => { ended = resolve })
  const off = model.subscribe(e => { events.push(e); on?.(e); if (e.type === "turn-end") ended() })
  await model.send(prompt)
  await end
  off()
  return events
}
const call = (id: string, name: string, args: object) => ({ id, type: "function", function: { name, arguments: JSON.stringify(args) } })
const said = (request: CompletionRequest) => request.messages.map(m => `${m.role}: ${typeof m.content === "string" ? untimed(m.content) : ""}`)

test("the model asked for is said when it is first asked for and when it changes, and not at every turn", async () => {
  // a service that answers with its own name for the model, as Claude does ("opus" asked for, "claude-opus-5-5" answering)
  const model = session(request => { request.emit({ type: "session", model: "test-2026" }); return { text: "ok", calls: [] } })
  const names = async () => (await turn(model, "hi")).flatMap(e => (e.type === "session" && e.model ? [e.model] : []))
  expect(await names()).toEqual(["test", "test-2026"])
  // the turns after: the name the service answered with is not written over by the name asked for
  expect(await names()).toEqual(["test-2026"]); expect(await names()).toEqual(["test-2026"])
  await model.setModel("other")
  expect(await names()).toEqual(["other", "test-2026"]); expect(await names()).toEqual(["test-2026"])
})

describe("a message of the person while the agent works (/steer)", () => {
  test("is read before the next step, and what the last reply still asked for is not run", async () => {
    const seen: string[][] = []
    const model = session((request, m) => {
      seen.push(said(request))
      if (seen.length > 1) return { text: "Understood, seed 7.", calls: [] }
      expect(m.steer("use seed 7, not 3")).toBe(true)
      return { text: "", calls: [call("c1", "list_dir", { path: "." }), call("c2", "run_command", { command: "echo never" })] }
    })
    const events = await turn(model, "train it")
    expect(seen).toHaveLength(2)
    // every call of the reply has its answer before the person's words follow, as a model requires
    expect(seen[1]!.slice(-3)).toEqual([
      "tool: Not run: the person sent a message while you were working. Read it, then decide again whether this is still needed.",
      "tool: Not run: the person sent a message while you were working. Read it, then decide again whether this is still needed.",
      "user: use seed 7, not 3",
    ])
    expect(events.filter(e => e.type === "tool-start" || e.type === "permission")).toEqual([])
    expect(events.filter(e => e.type === "notice")).toMatchObject([{ text: "Your message was given to the agent before its next step." }])
    expect(events.at(-1)).toMatchObject({ type: "turn-end", reason: "completed" })
  })

  test("answers no to a request for permission that was waiting, since the person spoke instead", async () => {
    const seen: string[][] = []
    const model = session(request => {
      seen.push(said(request))
      return seen.length > 1 ? { text: "Left alone.", calls: [] } : { text: "", calls: [call("c1", "run_command", { command: "echo never" })] }
    })
    const events = await turn(model, "clean up", e => { if (e.type === "permission") model.steer("do not touch that folder") })
    expect(events.filter(e => e.type === "permission-resolved")).toMatchObject([{ id: "c1", optionId: "deny", by: "user" }])
    expect(events.filter(e => e.type === "tool-end")).toMatchObject([{ id: "c1", status: "denied" }])
    expect(seen[1]!.slice(-2)).toEqual(["tool: The user declined this action.", "user: do not touch that folder"])
  })

  test("said while the last reply was written, the turn goes on with it and does not end without it", async () => {
    const seen: string[][] = []
    const model = session((request, m) => {
      seen.push(said(request))
      if (seen.length === 1) m.steer("also report the variance")
      return { text: seen.length === 1 ? "Done: mean 0.81." : "Mean 0.81, variance 0.02.", calls: [] }
    })
    const events = await turn(model, "report")
    expect(seen).toHaveLength(2)
    expect(seen[1]!.slice(-2)).toEqual(["assistant: Done: mean 0.81.", "user: also report the variance"])
    expect(events.filter(e => e.type === "turn-end")).toHaveLength(1)
  })

  test("with no turn running it is not taken, and one a stopped turn never read opens the next", async () => {
    const seen: string[][] = []
    let hold!: (r: ModelReply) => void
    const model = session(request => { seen.push(said(request)); return seen.length === 1 ? new Promise<ModelReply>(r => { hold = r }) : { text: "ok", calls: [] } })
    expect(model.steer("too early")).toBe(false)
    const first = turn(model, "long work")
    await until(() => seen.length === 1)
    expect(model.steer("smaller batches")).toBe(true)
    await model.cancel()
    hold({ text: "", calls: [] })
    expect((await first).at(-1)).toMatchObject({ type: "turn-end", reason: "cancelled" })
    await turn(model, "go on")
    expect(seen[1]!.slice(-2)).toEqual(["user: smaller batches", "user: go on"])
  })

  test("what Rogue Scientist passes on gently interrupts nothing: the reply's calls run, and it is read before the next request", async () => {
    const seen: string[][] = []
    const model = session((request, m) => {
      seen.push(said(request))
      if (seen.length > 1) return { text: "Noted.", calls: [] }
      expect(m.steer('Path "amber" reported and goes on.', { gently: true })).toBe(true)
      return { text: "", calls: [call("c1", "list_dir", { path: "." })] }
    })
    const events = await turn(model, "lead the work")
    expect(events.filter(e => e.type === "tool-end")).toMatchObject([{ id: "c1", status: "ok" }])
    expect(events.filter(e => e.type === "notice")).toEqual([])
    expect(seen[1]!.at(-1)).toBe('user: Path "amber" reported and goes on.')
    expect(seen[1]!.at(-2)).toStartWith("tool: ")
    expect(seen[1]!.at(-2)).not.toContain("Not run")
  })

  test("a reply that asks for sub agents ends the turn though Rogue Scientist's word waits, and that word is read with the next turn", async () => {
    const seen: string[][] = []
    const model = session((request, m) => {
      seen.push(said(request))
      if (seen.length > 1) return { text: "Read.", calls: [] }
      expect(m.steer("Compute you gave out stands unused.", { gently: true })).toBe(true)
      return { text: 'Two more.\n<roguescientist-delegate agent="sim" path="amber">Find a packing.</roguescientist-delegate>', calls: [] }
    })
    const events = await turn(model, "lead the work")
    // one request to the model: the turn ended with the request for a path, and Rogue Scientist acts on it then
    expect(seen.length).toBe(1)
    expect(events.at(-1)).toMatchObject({ type: "turn-end", reason: "completed" })
    await turn(model, "The research path you asked for has started: amber.")
    expect(seen[1]!.slice(-2)).toEqual(["user: Compute you gave out stands unused.", "user: The research path you asked for has started: amber."])
  })

  test("the command is told from a message", () => {
    expect(steerArg("/steer use the validation split")).toBe("use the validation split")
    expect(steerArg("  /STEER\nline one\nline two ")).toBe("line one\nline two")
    expect(steerArg("/steer")).toBe("")
    expect(steerArg("/steering wheel")).toBeUndefined()
    expect(steerArg("please /steer it")).toBeUndefined()
  })

  test("in a conversation: shown where it was said, read in the turn that runs, and an ordinary message when nothing runs", async () => {
    const seen: string[][] = []
    let hold: ((r: ModelReply) => void) | undefined
    const fake: Provider = {
      ...simProvider, id: "fake", name: "Fake", kind: "model",
      capabilities: { ...simProvider.capabilities, resume: false, steer: true },
      open: opts => new ModelSession(opts, { base_url: "" }, 0, "fake", undefined, async () => [], async request => {
        seen.push(said(request))
        return seen.length === 1 ? new Promise<ModelReply>(r => { hold = r }) : { text: `reply ${seen.length}`, calls: [] }
      }),
    }
    const { lab } = await makeLab({}, [fake])
    const s = lab.createSession({ target: { provider: "fake", model: "test" }, cwd: "/tmp" })
    const typed = () => s.items.flatMap(i => (i.kind === "user" ? [i.text] : []))
    const notices = () => s.items.flatMap(i => (i.kind === "notice" ? [i.text] : []))

    await lab.send(s.record.id, "start the search")
    await until(() => !!hold)
    await lab.send(s.record.id, "/steer only tilted layouts")
    expect(typed()).toEqual(["start the search", "only tilted layouts"])
    expect(s.backlog).toEqual([])
    hold!({ text: "Searching everything.", calls: [] })
    await until(() => s.record.status === "idle")
    expect(seen).toHaveLength(2)
    expect(seen[1]!.slice(-2)).toEqual(["assistant: Searching everything.", "user: only tilted layouts"])
    expect(notices()).toEqual(["Your message was given to the agent before its next step."])

    // nothing runs: what follows the word is sent as any message is
    await lab.send(s.record.id, "/steer and now the grid")
    await until(() => seen.length === 3 && s.record.status === "idle")
    expect(typed()).toEqual(["start the search", "only tilted layouts", "and now the grid"])
    expect(seen[2]!.at(-1)).toBe("user: and now the grid")

    await lab.send(s.record.id, "/steer")
    expect(notices().at(-1)).toStartWith("Write what the agent should know after /steer")
    expect(seen).toHaveLength(3)

    // what Rogue Scientist has to say to an agent at work reaches it in that turn, and is shown as Rogue Scientist's; at rest it begins a turn
    hold = undefined
    const before = seen.length
    seen.length = 0
    await lab.send(s.record.id, "start again")
    await until(() => !!hold)
    lab.tell(s.record.id, 'Path "indigo" failed: its usage limit is reached.', { source: "collab", from: "Rogue Scientist" })
    expect(s.backlog).toEqual([])
    expect(s.items.at(-1)).toMatchObject({ kind: "user", source: "collab", from: "Rogue Scientist", text: 'Path "indigo" failed: its usage limit is reached.' })
    hold!({ text: "Working.", calls: [] })
    await until(() => s.record.status === "idle")
    expect(seen[1]!.at(-1)).toBe('user: Path "indigo" failed: its usage limit is reached.')
    lab.tell(s.record.id, 'Path "amber" reported.', { source: "collab", from: "Rogue Scientist" })
    await until(() => seen.length === 3 && s.record.status === "idle")
    expect(seen[2]!.at(-1)).toBe('user: Path "amber" reported.')
    expect(before).toBe(3)
  })
})
