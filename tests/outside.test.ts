import { describe, expect, test } from "bun:test"
import { calls, gathered, noticeOf, outsideState } from "../src/ui/outside"

const none = { working: 0, asking: 0, questions: 0, failed: 0, finished: 0 }

describe("what Rogue Scientist says outside its screen", () => {
  test("the title puts what waits for the person first, then what works, then the place", () => {
    expect(outsideState("webshop", none).title).toBe("Rogue Scientist · webshop")
    expect(outsideState("webshop", { ...none, working: 2 }).title).toBe("2 working · Rogue Scientist · webshop")
    expect(outsideState("webshop", { ...none, working: 2, asking: 1 }).title).toBe("● 1 needs you · 2 working · Rogue Scientist · webshop")
    expect(outsideState("", { ...none, asking: 1, failed: 2 }).title).toBe("● 3 need you · Rogue Scientist")
  })
  test("the program status: a request outranks a question, a question a failure, a failure work, work a finished turn", () => {
    const first = "Train the CNN: Codex asks: pytest -q"
    expect(outsideState("x", { ...none, asking: 1, questions: 1, working: 3 }, first).status).toEqual({ state: "blocked", kind: "permission", message: first })
    expect(outsideState("x", { ...none, questions: 1, failed: 1 }).status).toEqual({ state: "blocked", kind: "question", message: "1 agent asks" })
    expect(outsideState("x", { ...none, failed: 2, working: 1 }).status).toEqual({ state: "error", message: "2 turns failed" })
    expect(outsideState("x", { ...none, working: 2, finished: 1 }).status).toEqual({ state: "working", message: "2 agents working" })
    expect(outsideState("x", { ...none, finished: 1 }).status).toEqual({ state: "done", message: "1 turn finished" })
    expect(outsideState("x", none).status).toEqual({ state: "idle" })
  })
  test("what calls a person back: asks and failures always, a finished turn only when the terminal says it is not in front", () => {
    for (const k of ["permission", "question", "failed", "blocked"] as const) expect(calls(k, false)).toBe(true)
    expect(calls("completed", false)).toBe(false); expect(calls("completed", true)).toBe(true)
    expect(calls("event", true)).toBe(false)
  })
  test("a notification names the conversation and says what it needs in one line", () => {
    expect(noticeOf({ kind: "permission", title: "pytest -q" }, "Train the CNN", "Codex")).toEqual({ title: "Train the CNN", message: "Codex asks: pytest -q" })
    // a question is the last line of the reply, the one that asks
    expect(noticeOf({ kind: "question", title: "Train the CNN is asking", detail: "I tried three rates.\n\nShould I keep the best one?" }, "Train the CNN", "Codex").message).toBe("Codex asks: Should I keep the best one?")
    expect(noticeOf({ kind: "failed", title: "x failed", detail: "the process\nexited with 1" }, "x").message).toBe("The turn failed: the process exited with 1")
    expect(noticeOf({ kind: "completed", title: "x finished" }, undefined, "Codex")).toEqual({ title: "Rogue Scientist", message: "Codex finished" })
    expect(noticeOf({ kind: "permission", title: "a".repeat(400) }, "c", "Codex").message.length).toBeLessThanOrEqual(200)
    expect(noticeOf({ kind: "permission", title: "x" }, "Use a shell command to create a file named hello.txt that contains hi", "Codex").title).toBe("Use a shell command to create a file…")
  })
  test("several close together are said as one", () => {
    expect(gathered([])).toBeUndefined()
    const a = { title: "Sweep", message: "Codex asks: python train.py" }
    expect(gathered([a])).toEqual(a)
    expect(gathered([a, { title: "B", message: "m" }, { title: "C", message: "m" }])).toEqual({ title: "Rogue Scientist: 3 things need you", message: "Sweep: Codex asks: python train.py (and 2 more)" })
  })
})
