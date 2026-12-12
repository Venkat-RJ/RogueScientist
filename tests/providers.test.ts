import { describe, expect, test } from "bun:test"
import { BETWEEN, cellWidth, gridWidth, providerGrid, type ProviderStand } from "../src/ui/kit/providers"

const p = (name: string, brought: number, failed = 0, limit?: string): ProviderStand => ({ name, short: name, brought, failed, ...(limit ? { limit } : {}) })
const ten = [p("Claude", 91, 1), p("Hugging Face", 45), p("Groq", 6, 3), p("Gemini API", 8, 5), p("OpenRouter", 9, 2), p("NVIDIA", 12, 1), p("Grok", 6, 3), p("Gemini", 3, 3), p("GPT", 8, 1), p("Z.ai", 4, 4, "said a limit 11 h ago")]

describe("the services of a run, side by side", () => {
  test("as many columns as the width holds, in the order given, and one at a limit on a row of its own", () => {
    const g = providerGrid(ten, 67)
    expect(g.limited.map(x => x.name)).toEqual(["Z.ai"])
    expect(g.rows.flat().map(c => c.short)).toEqual(["Claude", "Hugging Face", "Groq", "Gemini API", "OpenRouter", "NVIDIA", "Grok", "Gemini", "GPT"])
    expect(g.cols.length).toBeGreaterThanOrEqual(3); expect(gridWidth(g.cols)).toBeLessThanOrEqual(67)
    // fewer rows than services: that is the point of it
    expect(g.rows.length).toBeLessThanOrEqual(3)
    expect(g.rows[0]![0]).toEqual({ name: "Claude", short: "Claude", count: "91", failed: "✗1" })
    // one more column would not fit
    const more = g.cols.length + 1, cells = g.rows.flat()
    const wider = Array.from({ length: more }, (_, c) => { const mine = cells.filter((_, i) => i % more === c); return { name: Math.max(...mine.map(x => x.short.length)), count: Math.max(...mine.map(x => x.count.length)), failed: Math.max(...mine.map(x => x.failed.length)) } })
    if (more <= cells.length) expect(gridWidth(wider)).toBeGreaterThan(67)
  })
  test("a column is as wide as its own widest cell, and one with no failure keeps no room for one", () => {
    const g = providerGrid([p("Claude", 100, 2), p("Hugging Face", 45), p("Groq", 6, 12), p("NVIDIA", 3)], 40)
    expect(g.cols).toEqual([{ name: 6, count: 3, failed: 3 }, { name: 12, count: 2, failed: 0 }])
    expect(g.rows.map(r => r.map(c => c.short))).toEqual([["Claude", "Hugging Face"], ["Groq", "NVIDIA"]])
    expect(cellWidth(g.cols[1]!)).toBe(3 + 12 + 1 + 2)
    expect(gridWidth(g.cols)).toBe(cellWidth(g.cols[0]!) + BETWEEN + cellWidth(g.cols[1]!))
  })
  test("too narrow for two side by side it is one column, and one that was never brought in says 0", () => {
    const g = providerGrid([p("Hugging Face", 45, 1), p("OpenRouter", 0)], 24)
    expect(g.cols.length).toBe(1); expect(g.rows.map(r => r[0]!.count)).toEqual(["45", "0"])
  })
  test("what the figures are is said beside the last row where it has the room, else under the grid", () => {
    // four over three columns: the last row has one cell, and the room beside it
    const beside = providerGrid([p("Claude", 91, 1), p("Groq", 6), p("GPT", 8), p("NVIDIA", 1)], 45)
    expect(beside.rows.at(-1)!.length).toBeLessThan(beside.cols.length)
    expect(beside.legend).toEqual({ text: "times brought in · ✗ failed", own: false })
    const full = providerGrid([p("Claude", 91, 1), p("Hugging Face", 45, 3)], 40)
    expect(full.legend.own).toBe(true)
    // no failure anywhere: nothing is said of failures
    expect(providerGrid([p("Claude", 1), p("GPT", 2)], 60).legend.text).toBe("times brought in")
  })
  test("no service, or only services at a limit: no grid, and no row for what the figures are", () => {
    expect(providerGrid([], 60)).toEqual({ cols: [], rows: [], legend: { text: "times brought in", own: true }, limited: [] })
    const g = providerGrid([p("GPT", 8, 1, "usage limit reached · back 10 Jan, 13:05")], 60)
    expect(g.rows).toEqual([]); expect(g.limited.length).toBe(1)
  })
})
