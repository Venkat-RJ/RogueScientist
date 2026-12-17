import { describe, expect, test } from "bun:test"
import { BY_LEAD, directionsOf, type Named } from "../src/board/directions"
import { ideaFrom, ideasHead, ideasView } from "../src/ui/kit/ideas"

const named = (name: string, by: string, at: number, more: Partial<Named> = {}): Named => ({ name, field: "optimization", said: `try ${name}`, by, at, ...more })
const nameOf = (p: string) => ({ huggingface: "Hugging Face", grok: "Grok", openrouter: "OpenRouter", groq: "Groq" })[p] ?? p
const text = (v: ReturnType<typeof ideasView>) => v.lines.map(l => l.parts.map(p => p.t).join("").trimEnd())

describe("the Ideas pane", () => {
  const all = [
    named("Prime-birth skeleton", "fresh-mind-grok", 1, { provider: "grok", model: "grok-4.7" }),
    named("Greedy anchor pool", "think-huggingface", 2, { provider: "huggingface", model: "Qwen/Qwen3.8" }),
    named("Simulated annealing", "think-huggingface", 3, { provider: "huggingface", model: "moonshotai/Kimi-K3.1-Pro", left: true }),
    named("Annealing, simulated", "think-openrouter", 4, { provider: "openrouter", left: true }),
    named("Simulated annealing search", "think-groq", 5, { provider: "groq", left: true }),
    named("Constraint solver encoding", "fresh-mind-groq", 6, { provider: "groq" }),
    { name: "Anneal the merged program", field: "", said: "accept a longer program now and then, from the merged best", by: BY_LEAD, at: 7 } satisfies Named,
  ]
  const rows = directionsOf(all, [{ path: "prime-birth", from: "Prime-birth skeleton" }], { "constraint encoding solver": { why: "too large", at: 8 } })

  test("only what waits is listed, the latest first, and the edge keeps the count of the rest", () => {
    const v = ideasView(rows, 60, { nameOf })
    expect(v.head).toBe("3 waiting · 2 answered")
    expect(ideasHead(rows)).toBe(v.head)
    // who had it stands in a column of its own, a third of the row at most
    expect(text(v)).toEqual([
      "○ Anneal the merged program             the agent",
      "○ Simulated annealing                   Hugging Face, OpenR…",
      "    thought of and left out of the answer",
      "○ Greedy anchor pool                    Hugging Face",
    ])
    // what a path took up and what was set aside are not rows here
    expect(text(v).join("\n")).not.toContain("Prime-birth")
    expect(text(v).join("\n")).not.toContain("Constraint")
  })
  test("who had it is the services by name, the first two and how many more", () => {
    expect(ideaFrom(rows[2]!, nameOf)).toBe("Hugging Face, OpenRouter +1")
    expect(ideaFrom(rows.at(-1)!, nameOf)).toBe("the agent")
  })
  test("an opened idea is read whole: its sentence, its field and who had it, with the model", () => {
    const long = "accept a longer program now and then so that the search can leave a low point " + "and cool slowly ".repeat(12).trim()
    const one = directionsOf([named("Simulated annealing", "think-huggingface", 3, { provider: "huggingface", model: "moonshotai/Kimi-K3.1-Pro", left: true, said: long })], [])
    const v = ideasView(one, 48, { open: "Simulated annealing", nameOf })
    const said = text(v).slice(2).map(row => row.trim()).join(" ")
    expect(said).toContain(long)
    expect(said).toEndWith("optimization · Hugging Face (moonshotai/Kimi-K3.1-Pro)")
    expect(v.lines.every(l => l.parts.map(p => p.t).join("").length <= 48)).toBe(true)
    // every row of an idea opens and closes it
    expect(new Set(v.lines.map(l => l.click))).toEqual(new Set(["Simulated annealing"]))
  })
  test("no number ends the list", () => {
    const many = directionsOf(Array.from({ length: 1500 }, (_, i) => named(`Idea number${i} alpha${i} beta${i}`, "think-grok", i, { provider: "grok" })), [])
    const v = ideasView(many, 50, { nameOf })
    expect(v.waiting).toBe(1500)
    expect(v.lines.length).toBe(1500)
  })
  test("before any idea and when none waits, the pane says so", () => {
    expect(text(ideasView([], 100))).toEqual(["Listed here: what a view from outside names, or the agent adds, until it is tried or set aside."])
    expect(ideasView([], 100).head).toBe("none waiting")
    const done = directionsOf([all[0]!], [{ path: "prime-birth", from: "Prime-birth skeleton" }])
    expect(text(ideasView(done, 60))).toEqual(["No idea is waiting."])
    expect(ideasView(done, 60).head).toBe("0 waiting · 1 answered")
  })
  test("a run whose research paths said ideas is not shown as a run with none, and nothing said is cut", () => {
    // a live run, 2026-12-17: no view from outside had answered, the paths had said 120 ideas, and the pane read
    // "none yet" with its one sentence cut at the width of the column
    const v = ideasView([], 65, { said: 120 })
    expect(v.head).not.toBe("none yet")
    const said = text(v).map(row => row.trim()).join(" ")
    expect(said).toBe("Listed here: what a view from outside names, or the agent adds, until it is tried or set aside. The research paths said 120 ideas as they took them up. They are on the Analytics page.")
    expect(v.lines.every(l => l.parts.map(p => p.t).join("").length <= 65)).toBe(true)
    // where ideas wait, they are the rows, and the count of those said is not added
    expect(text(ideasView(rows, 60, { nameOf, said: 120 })).join("\n")).not.toContain("research paths said")
    expect(text(ideasView([], 65, { said: 1 })).join(" ")).toContain("said 1 idea as")
  })
})
