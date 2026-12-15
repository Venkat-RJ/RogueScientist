import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { writeFileSync } from "node:fs"
import { makeLab, tempDir } from "./helpers"
import { Store } from "../src/store/db"
import { loggedSpent, spentBefore } from "../src/core/spent"
import { claudeSent, claudeUsed } from "../src/providers/claude-model"
import { PRICES, listCost, ownPrices, priceOf } from "../src/board/prices"
import { runOf, spentOf, spentSaid } from "../src/board/spent"
import { barOf, spentView } from "../src/ui/kit/spent"
import { dollars, hours, tokens } from "../src/core/format"

const h = 3_600_000
const session = (id: string, more: object = {}) => ({ id, title: id, provider: "claude-cli", cwd: "/p", origin: "roguescientist", status: "idle", createdAt: 1000, updatedAt: 2000, ...more }) as any
const words = (view: ReturnType<typeof spentView>) => view.lines.map(l => l.parts.map(p => p.t).join("").trimEnd())

describe("what a conversation used, kept as a sum", () => {
  test("a running sum that begins anew is added on, and a count by the reply is added as it is", async () => {
    const { lab, store } = await makeLab()
    const id = lab.createSession({ target: { provider: "sim" }, cwd: tempDir() }).record.id
    await lab.send(id, "one"); await lab.waitForTurn(id)
    await lab.send(id, "two"); await lab.waitForTurn(id)
    const first = lab.session(id)!.record.usage!
    // the simulated agent says a running sum: 1,200 sent a turn
    expect(first.spent).toMatchObject({ input: first.inputTokens!, output: first.outputTokens!, cached: 0, written: 0 })
    // the same events again, as a process that begins its count at nothing does: added, not written over
    const again = (lab as any).count.bind(lab), s = lab.session(id)!
    ;(lab as any).counted.delete(id)
    expect(again(s, { usage: { inputTokens: 500, outputTokens: 40 } })).toMatchObject({ input: first.spent!.input + 500, output: first.spent!.output + 40 })
    // a sum smaller than the one before has begun anew
    ;(lab as any).counted.set(id, { input: 9000, cached: 0, output: 900 })
    expect(again(s, { usage: { inputTokens: 100, outputTokens: 10 } })).toMatchObject({ input: first.spent!.input + 100, output: first.spent!.output + 10 })
    // what one reply used, of an adapter that keeps no sum
    expect(again(s, { usage: {}, used: { input: 1000, cached: 900, written: 50, output: 7 } })).toMatchObject({ input: first.spent!.input + 1000, cached: 900, written: 50, output: first.spent!.output + 7 })
    await lab.shutdown(); store.close()
  })
  test("of a conversation from before sums were kept: its service's last sum, or the sentences of the log", () => {
    const usage = { input_tokens: 2, cache_read_input_tokens: 93_270, cache_creation_input_tokens: 1_370, output_tokens: 311 }
    expect(claudeUsed(usage)).toEqual({ input: 94_642, cached: 93_270, written: 1_370, output: 311 })
    expect(claudeUsed({})).toBeUndefined()
    const line = `Claude CLI: claude-opus-5-5, high reasoning effort, one inference turn${claudeSent(usage)}`
    // what the adapter writes is what is read back
    expect(loggedSpent([line, "something else", line])).toEqual({ input: 189_284, cached: 186_540, written: 2_740, output: 0, replies: 2 })
    const store = { summaries: () => [line, line] }
    expect(spentBefore(store, session("a"))).toEqual({ input: 189_284, cached: 186_540, written: 2_740, output: 0 })
    // a service that said a sum wrote one such sentence too: its sum is the count
    expect(spentBefore(store, session("b", { usage: { inputTokens: 14_150_141, cachedTokens: 13_850_368, outputTokens: 45_096 } }))).toEqual({ input: 14_150_141, cached: 13_850_368, written: 0, output: 45_096 })
    expect(spentBefore({ summaries: () => { throw new Error("closed") } }, session("c"))).toEqual({ input: 0, cached: 0, written: 0, output: 0 })
  })
})

describe("the list price of tokens", () => {
  test("a model's row: an exact name, the longest part of a name, the person's own first, and none", () => {
    expect(priceOf("claude-fable-5-2")).toMatchObject({ input: 8, cached: 0.2, written: 16, output: 40 })
    expect(priceOf("fable")?.input).toBe(8)
    expect(priceOf("gpt-6-luna")).toMatchObject({ input: 0.1, cached: 0.01, output: 0.5 })
    expect(priceOf("gpt-5.6-luna")?.output).toBe(1.2)
    expect(priceOf("Qwen/Qwen3.8-2.4T-A95B")).toBeUndefined(); expect(priceOf(undefined)).toBeUndefined(); expect(priceOf("")).toBeUndefined()
    const own = [{ model: "qwen", input: 1, output: 2, source: "mine" }, { model: "claude-fable-5-2", input: 9, output: 45, source: "mine" }]
    expect(priceOf("Qwen/Qwen3.8-2.4T-A95B", [...own, ...PRICES])?.source).toBe("mine")
    expect(priceOf("claude-fable-5-2", [...own, ...PRICES])?.input).toBe(9)
    // every row says where its price is from
    expect(PRICES.every(p => p.source.length > 10 && p.input >= 0 && p.output > 0)).toBe(true)
  })
  test("what tokens cost: fresh, from the cache, written to it and back, each at its price", () => {
    const fable = priceOf("claude-fable-5-2")!
    // 100M sent: 90M read from the cache, 4M written, 6M fresh; 1M back
    expect(listCost({ input: 100e6, cached: 90e6, written: 4e6, output: 1e6 }, fable)).toBeCloseTo(6 * 8 + 90 * 0.2 + 4 * 16 + 40, 6)
    // a price that names no cache: all of it is input
    expect(listCost({ input: 10e6, cached: 9e6, written: 0, output: 0 }, { model: "x", input: 2, output: 4, source: "s" })).toBeCloseTo(20, 6)
    expect(listCost({ input: 0, cached: 0, written: 0, output: 0 }, fable)).toBe(0)
  })
  test("the person's own rows are read from a file, and one that cannot be read gives none", () => {
    const dir = tempDir(), file = join(dir, "prices.json")
    expect(ownPrices(file)).toEqual([])
    writeFileSync(file, JSON.stringify([{ model: " kimi ", input: 0.6, output: 2.5, cached: 0.1 }, { model: "bad" }, { input: 1, output: 1 }]))
    expect(ownPrices(file)).toEqual([{ model: "kimi", input: 0.6, output: 2.5, cached: 0.1, source: "prices.json" }])
    writeFileSync(file, "not json at all")
    expect(ownPrices(file)).toEqual([])
  })
})

describe("what a run has spent", () => {
  const record = () => {
    const store = new Store(join(tempDir(), "roguescientist.db"))
    store.saveSession(session("lead", { model: "claude-fable-5-2", usage: { spent: { input: 100e6, cached: 90e6, written: 4e6, output: 1e6 } } }))
    store.saveSession(session("p1", { parentId: "lead", provider: "codex-cli", model: "gpt-6-luna", usage: { inputTokens: 60e6, cachedTokens: 58e6, outputTokens: 0.3e6 } }))
    store.saveSession(session("p2", { parentId: "lead", provider: "huggingface", model: "Qwen/Qwen3.8", usage: { spent: { input: 40_000, cached: 0, written: 0, output: 600_000 } } }))
    store.saveSession(session("g1", { parentId: "p1", provider: "claude-cli", model: "claude-opus-5-5" }))
    store.saveSession(session("other", { model: "claude-fable-5-2", usage: { spent: { input: 5e9, cached: 0, written: 0, output: 5e9 } } }))
    store.logEvent({ sessionId: "g1", type: "raw.in", source: "agent", summary: `Claude CLI: claude-opus-5-5${claudeSent({ input_tokens: 1e6, cache_read_input_tokens: 9e6 })}` })
    const turn = (id: string, from: number, ms: number) => { store.logEvent({ sessionId: id, type: "prompt", source: "user", summary: "go", ts: from }); store.logEvent({ sessionId: id, type: "turn.completed", source: "agent", summary: "done", ts: from + ms }) }
    turn("lead", 1000, 2 * h); turn("lead", 1000 + 3 * h, 1 * h); turn("p1", 2000, 4 * h); turn("p2", 3000, 0.5 * h); turn("other", 1000, 50 * h)
    // a turn that runs now, and one that was cut and never ended
    store.logEvent({ sessionId: "g1", type: "prompt", source: "user", summary: "go", ts: 1000 + 9 * h })
    store.saveSession(session("g1", { parentId: "p1", provider: "claude-cli", model: "claude-opus-5-5", status: "working" }))
    store.logEvent({ sessionId: "p2", type: "prompt", source: "user", summary: "go", ts: 1000 + 9 * h })
    return store
  }
  const jobs = [
    { id: "j1", provider: "local", status: "completed", startedAt: 1000, endedAt: 1000 + 3 * h, usage: {} },
    { id: "j2", provider: "hf", status: "completed", startedAt: 1000, endedAt: 1000 + 2 * h, usage: { estimatedUsd: 0.06 } },
    { id: "j3", provider: "hf", status: "running", startedAt: 1000 + 9 * h, usage: { estimatedUsd: 0.01 } },
    { id: "j4", provider: "kaggle", status: "queued", usage: {} },
  ] as any
  const names: Record<string, string> = { "claude-cli": "Claude", "codex-cli": "GPT", huggingface: "Hugging Face" }
  test("the sums of the conversation that leads and every one below it, and of no other", () => {
    const store = record(), now = 1000 + 10 * h
    expect(runOf(store.sessions(100), "lead").map(r => r.id).sort()).toEqual(["g1", "lead", "p1", "p2"])
    const s = spentOf(store, "lead", { jobs, now, since: 1000, nameOf: p => names[p] ?? p, gone: () => 1 * h, resources: [{ id: "hf", label: "Hugging Face", creditUsd: 145.1 } as any] })!
    // ten hours since it began, one of them asleep
    expect(s.worked).toBe(9 * h)
    // turns that ended, and of the one that runs now the hour that has passed; the one that was cut counts nothing
    expect(s.agents).toMatchObject({ ms: 8.5 * h, turns: 5, working: 1 })
    expect(s.agents.by).toEqual([{ name: "Claude", ms: 4 * h, n: 3 }, { name: "GPT", ms: 4 * h, n: 1 }, { name: "Hugging Face", ms: 0.5 * h, n: 1 }])
    expect(s.tokens.sum).toEqual({ input: 100e6 + 60e6 + 40_000 + 10e6, cached: 90e6 + 58e6 + 9e6, written: 4e6, output: 1e6 + 0.3e6 + 600_000 })
    expect(s.tokens.by.map(r => `${r.name} ${r.model}`)).toEqual(["Claude claude-fable-5-2", "GPT gpt-6-luna", "Claude claude-opus-5-5", "Hugging Face Qwen/Qwen3.8"])
    expect(s.tokens.services.map(x => x.name)).toEqual(["Claude", "GPT", "Hugging Face"])
    // what came back is not known of the conversation read from its log
    expect(s.tokens.unknownOut).toEqual(["Claude"])
    const list = (6 * 8 + 90 * 0.2 + 4 * 16 + 40) + (2 * 0.1 + 58 * 0.01 + 0.3 * 0.5) + (1 * 4 + 9 * 0.2)
    expect(s.money.list).toBeCloseTo(list, 6)
    expect(s.money.unpriced).toEqual(["Hugging Face Qwen/Qwen3.8"])
    expect(s.money.paid).toBeCloseTo(0.07, 6)
    expect(s.money.paidBy.map(p => [p.name, Math.round(p.usd * 100)])).toEqual([["Hugging Face", 7]])
    expect(s.money.credit).toEqual({ name: "Hugging Face", usd: 145.1 })
    expect(s.compute).toMatchObject({ ms: 6 * h, jobs: 4, running: 1 })
    expect(s.compute.by.map(p => [p.name, p.ms / h, p.n])).toEqual([[process.platform === "darwin" ? "This Mac" : "This computer", 3, 1], ["Hugging Face", 3, 2], ["Kaggle", 0, 1]])
    // read again after more was written: only what is new is read, and the sums go on
    store.logEvent({ sessionId: "g1", type: "turn.completed", source: "agent", summary: "done", ts: now })
    store.saveSession(session("g1", { parentId: "p1", provider: "claude-cli", model: "claude-opus-5-5", status: "idle" }))
    expect(spentOf(store, "lead", { jobs, now: now + h, since: 1000, nameOf: p => names[p] ?? p })!.agents).toMatchObject({ ms: 8.5 * h, turns: 5, working: 0 })
    expect(spentOf(store, "nobody", { jobs })).toBeUndefined()
    const said = spentSaid(s)
    expect(said[0]).toBe("Time: worked on for 9h 00m.")
    expect(said[1]).toBe("Agents: 8.5 h in 5 turns (Claude 4.0 h, GPT 4.0 h, Hugging Face 30 min); 1 at work now.")
    expect(said.find(l => l.startsWith("Money:"))).toBe(`Money: $0.07 paid ($0.07 on Hugging Face), $145.10 of credit left on Hugging Face. The tokens come to ${dollars(list)} at list price: what they would cost through each service's paid API, which a plan does not bill.`)
    expect(said.join("\n")).toContain("no list price known")
    expect(said.join("\n")).not.toMatch(/[\u2013\u2014]/)
    store.close()
  })
  test("the figures as they are written", () => {
    expect([hours(84.8 * h), hours(457 * h), hours(30 * 60_000), hours(0), hours(6.4 * h, false)]).toEqual(["84.8 h", "457 h", "30 min", "0.0 h", "6.4"])
    expect([tokens(673e6), tokens(2.1e6), tokens(45_096), tokens(180), tokens(1.2e9)]).toEqual(["673M", "2.1M", "45K", "180", "1.2B"])
    expect([dollars(5.736), dollars(303.8), dollars(1234.5)]).toEqual(["$5.74", "$303.80", "$1,235"])
    // every part that is there has a cell, and the cells are those of the bar
    expect(barOf([70, 6, 1], 12)).toEqual([10, 1, 1]); expect(barOf([0, 0], 12)).toEqual([0, 0]); expect(barOf([5, 0, 5], 10)).toEqual([5, 0, 5])
    expect(barOf([233, 202, 22], 17).reduce((n, v) => n + v, 0)).toBe(17)
  })
  test("the pane at three sizes, and opened", () => {
    const store = record(), s = spentOf(store, "lead", { jobs, now: 1000 + 10 * h, since: 1000, nameOf: p => names[p] ?? p, resources: [{ id: "hf", label: "Hugging Face", creditUsd: 145.1 } as any] })!
    const wide = spentView(s, 67, 10)
    expect(wide.head).toBe("10h 00m worked · counting")
    expect(words(wide)).toEqual([
      "8.5 h          170M           6.0 h               $176.73",
      "agents         tokens sent    compute             at list price",
      "████████████   ████████████   █████████████████   █░░░░░░░░░░░░░",
      "█ Claude 4.0   █ Claude 110M  █ This Mac 3.0      █ paid $0.07",
      "█ GPT 4.0      █ GPT 60.0M    █ Hugging Face 3.0  ░ left $145.10",
      "█ Hugging… 0.5 █ Hugging… 40K   4 jobs            1 with no price",
      "  5 turns        1.9M back",
    ])
    for (const line of wide.lines) expect(line.parts.reduce((n, p) => n + Bun.stringWidth(p.t), 0)).toBeLessThanOrEqual(67)
    // in a pane of a few rows: the figures, their words and the largest part of each, with no bar and no empty row
    expect(words(spentView(s, 67, 3))).toEqual([
      "8.5 h          170M           6.0 h               $176.73",
      "agents         tokens sent    compute             at list price",
      "█ Claude 4.0   █ Claude 110M  █ This Mac 3.0      █ paid $0.07",
    ])
    expect(spentView(s, 67, 4).lines).toHaveLength(4); expect(spentView(s, 67, 5).lines.some(l => l.key === "bar")).toBe(false); expect(spentView(s, 67, 6).lines.some(l => l.key === "bar")).toBe(true)
    // narrow: a row each
    expect(words(spentView(s, 50, 10))).toEqual([
      "Agents   8.5 h    Claude 4.0 · GPT 4.0 · Hugging …",
      "Tokens   170M     sent · 1.9M came back · Claude …",
      "Compute  6.0 h    This Mac 3.0 · Hugging Face 3.0",
      "Money    $176.73  at list price · $0.07 paid · $1…",
    ])
    // two rows: one line
    expect(words(spentView(s, 67, 2))).toEqual(["8.5 h agents · 170M tokens · 6.0 h compute · $176.73 at list price…"])
    const open = spentView(s, 67, 10, { open: true })
    expect(open.top).toBe(7)
    expect(words(open).slice(8).join("\n")).toContain("Claude claude-fable-5-2")
    expect(words(open).join("\n")).toContain("No list price is known for 1 model")
    expect(words(open).join("\n")).toContain("What came back is not known for the replies of Claude")
    expect(words(open).join("\n")).not.toMatch(/[\u2013\u2014]/)
    // nothing to read yet
    expect(words(spentView(undefined, 67, 10))).toEqual(["The time, tokens, compute and money of this run are counted here."])
    store.close()
  })
})
