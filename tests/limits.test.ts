import { describe, expect, test } from "bun:test"
import { chmodSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { agoWords, antigravityLimit, antigravityUsage, claudeLimits, codexLimits, fullWindowsWords, limitWords, limitsLine, mergeLimits, stillReached, windowName, windowsOf } from "../src/core/limits"
import { antigravityProvider } from "../src/providers/antigravity"
import { simProvider } from "../src/providers/sim"
import { makeLab, tempDir } from "./helpers"

const clock = (ms: number) => new Date(ms).toISOString().slice(11, 16)

describe("usage limits, as the agents report them", () => {
  test("a window's length is said in words", () => {
    expect([300, 1440, 10080, 2880, 120, 45].map(m => windowName(m))).toEqual(["5 h", "day", "week", "2 days", "2 h", "45 min"])
    expect(windowName(undefined)).toBeUndefined(); expect(windowName(0)).toBeUndefined()
  })
  test("Codex: both windows, seconds made milliseconds, and the kind of limit reached", () => {
    // the shape of account/rateLimits/updated in Codex 0.174 (RateLimitSnapshot)
    const snap = { limitId: "codex", primary: { usedPercent: 34, windowDurationMins: 300, resetsAt: 1_765_000_000 }, secondary: { usedPercent: 12.5, windowDurationMins: 10080, resetsAt: 1_765_400_000 }, rateLimitReachedType: null }
    expect(codexLimits(snap)).toEqual({ windows: [{ name: "5 h", usedPercent: 34, resetsAt: 1_765_000_000_000 }, { name: "week", usedPercent: 12.5, resetsAt: 1_765_400_000_000 }], reached: null })
    expect(codexLimits({ primary: { usedPercent: 100, windowDurationMins: 300 }, secondary: null, rateLimitReachedType: "rate_limit_reached" })).toMatchObject({ reached: "rate limit reached" })
    // a sparse update with nothing in it says nothing; one at its limit without a kind leaves "reached" as it was
    expect(codexLimits({ primary: null, secondary: null })).toBeUndefined(); expect(codexLimits("nope")).toBeUndefined()
    expect(codexLimits({ primary: { usedPercent: 100, windowDurationMins: 300 } })).toEqual({ windows: [{ name: "5 h", usedPercent: 100 }] })
  })
  test("Claude Code: one window at a time, a share of one, and a refusal", () => {
    expect(claudeLimits({ status: "allowed_warning", rateLimitType: "five_hour", utilization: 0.83, resetsAt: 1_765_000_000 })).toEqual({ windows: [{ name: "5 h", usedPercent: 83, resetsAt: 1_765_000_000_000 }], reached: null })
    expect(claudeLimits({ status: "rejected", rateLimitType: "seven_day", resetsAt: 1_765_400_000 })).toEqual({ windows: [], reached: "week limit" })
    expect(claudeLimits({ status: "allowed", rateLimitType: "seven_day_opus", utilization: 0.1 })!.windows[0]!.name).toBe("week (Opus)")
    expect(claudeLimits({})).toBeUndefined(); expect(claudeLimits(null)).toBeUndefined()
  })
  test("updates are merged by window, a passed reset drops its window, and reached is kept until it is said to be over", () => {
    let l = mergeLimits(undefined, { windows: [{ name: "5 h", usedPercent: 40, resetsAt: 5000 }, { name: "week", usedPercent: 10, resetsAt: 90_000 }], reached: null }, 1000)
    l = mergeLimits(l, { windows: [{ name: "5 h", usedPercent: 100, resetsAt: 5000 }], reached: "rate limit reached" }, 2000)
    expect(l).toEqual({ windows: [{ name: "5 h", usedPercent: 100, resetsAt: 5000 }, { name: "week", usedPercent: 10, resetsAt: 90_000 }], reached: "rate limit reached", at: 2000 })
    expect(mergeLimits(l, { windows: [] }, 3000).reached).toBe("rate limit reached")
    l = mergeLimits(l, { windows: [{ name: "week", usedPercent: 11, resetsAt: 90_000 }], reached: null }, 6000)
    expect(l).toEqual({ windows: [{ name: "week", usedPercent: 11, resetsAt: 90_000 }], at: 6000 })
  })
  test("the status line: every window, the reset when nearly used up, and a reached limit first", () => {
    const at = Date.UTC(2026, 11, 5, 20, 0)
    const l = (windows: Array<{ name: string; usedPercent: number; resetsAt?: number }>, reached?: string) => ({ windows, at, ...(reached ? { reached } : {}) })
    expect(limitsLine("Codex", undefined, at, clock)).toBeUndefined()
    expect(limitsLine("Codex", l([{ name: "5 h", usedPercent: 34.4 }, { name: "week", usedPercent: 12 }]), at, clock)).toEqual({ text: "Codex 34% of 5 h, 12% of week", short: "Codex 34% of 5 h", urgent: false })
    expect(limitsLine("Codex", l([{ name: "5 h", usedPercent: 92, resetsAt: at + 3_600_000 }]), at, clock)).toEqual({ text: "Codex 92% of 5 h (resets 21:00)", short: "Codex 92% of 5 h (resets 21:00)", urgent: true })
    expect(limitsLine("Claude Code", l([{ name: "5 h", usedPercent: 100, resetsAt: at + 1_800_000 }], "5 h limit"), at, clock)).toEqual({ text: "Claude Code limit reached, resets 20:30", short: "Claude Code limit reached, resets 20:30", urgent: true })
    // the short form is the most used window alone, with its reset when it is nearly used up
    expect(limitsLine("Antigravity", l([{ name: "Gemini week", usedPercent: 36 }, { name: "Gemini 5 h", usedPercent: 85, resetsAt: at + 3_600_000 }, { name: "Claude and GPT week", usedPercent: 50 }]), at, clock)!.short).toBe("Antigravity 85% of Gemini 5 h (resets 21:00)")
    // a window whose reset has passed says nothing any more
    expect(limitsLine("Codex", l([{ name: "5 h", usedPercent: 92, resetsAt: at - 1 }]), at, clock)).toBeUndefined()
  })
  test("Antigravity: a used-up allowance written as a reply is a limit, and an answer that speaks of limits is not", () => {
    // the line as Antigravity wrote it on 2026-12-07, after 53 tool steps of a research path
    const l = antigravityLimit("\n⚠ Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 142h41m40s.\n", 1000)!
    expect(l.reached).toBe("individual quota")
    expect(l.windows).toEqual([{ name: "quota", usedPercent: 100, resetsAt: 1000 + (142 * 3600 + 41 * 60 + 40) * 1000 }])
    expect(l.said.startsWith("Individual quota reached.")).toBe(true)
    expect(antigravityLimit("Quota exceeded.", 0)).toMatchObject({ windows: [], reached: "quota" })
    expect(antigravityLimit("I searched the n=265 packing and the rate limit was reached twice by the solver, so I lowered the step.", 0)).toBeUndefined()
    expect(antigravityLimit("No genuine improvement was found on 26 sizes.", 0)).toBeUndefined()
    expect(antigravityLimit(undefined, 0)).toBeUndefined(); expect(antigravityLimit("", 0)).toBeUndefined()
  })
  test("a reached limit holds until its reset has passed, and an answer takes it back", () => {
    const l = mergeLimits(undefined, antigravityLimit("⚠ Individual quota reached. Resets in 2h.", 0)!, 0)
    expect(stillReached(l, 3_600_000)).toBe(true); expect(stillReached(l, 7_200_001)).toBe(false)
    expect(limitsLine("Antigravity", l, 3_600_000, clock)!.text).toBe("Antigravity limit reached, resets 02:00")
    expect(limitsLine("Antigravity", l, 7_200_001, clock)).toBeUndefined()
    // no reset named: it holds until the agent says otherwise
    expect(stillReached(mergeLimits(undefined, { windows: [], reached: "week limit" }, 0), 9e12)).toBe(true)
    expect(stillReached(undefined, 0)).toBe(false)
    // said to an agent that chooses: with the time it named, or with how long ago it was said when it named none
    expect(limitWords(l, 3_600_000)).toBe("it said its usage limit is reached: individual quota")
    const once = mergeLimits(undefined, { windows: [], reached: "request limit" }, 1_000_000)
    expect(limitWords(once, 1_000_000 + 4 * 3_600_000 + 12 * 60_000)).toBe("4 h 12 min ago it said a limit was reached (request limit) and named no time: whether that holds now is not known")
    expect([agoWords(40_000), agoWords(12 * 60_000), agoWords(3_600_000), agoWords(3 * 86_400_000)]).toEqual(["40 s", "12 min", "1 h", "3 days"])
    expect(mergeLimits(l, { windows: [], reached: null }, 1000)).toEqual({ windows: [], at: 1000 })
  })
})

describe("Antigravity's allowance, as agy usage prints it", () => {
  // the shape of `agy usage` on 2026-12-17: the group of models, the window, what is left, when it starts afresh
  const printed = [
    "Gemini Models\tWeekly Limit Remaining\t64%\t2026-12-23T12:02:48Z",
    "Gemini Models\tFive Hour Limit Remaining\t56%\t2026-12-17T10:39:42Z",
    "Claude and GPT models\tWeekly Limit Remaining\t50%\t2026-12-23T15:38:36Z",
    "Claude and GPT models\tFive Hour Limit Remaining\t100%\t",
  ].join("\n")

  test("each line a window named by its group and its length, what is used of it, and its reset", () => {
    expect(antigravityUsage(printed)).toEqual({
      windows: [
        { name: "Gemini week", usedPercent: 36, resetsAt: Date.parse("2026-12-23T12:02:48Z") },
        { name: "Gemini 5 h", usedPercent: 44, resetsAt: Date.parse("2026-12-17T10:39:42Z") },
        { name: "Claude and GPT week", usedPercent: 50, resetsAt: Date.parse("2026-12-23T15:38:36Z") },
        { name: "Claude and GPT 5 h", usedPercent: 0 },
      ],
      reached: null,
    })
    // one group used up says nothing of the whole: the other group's models still work
    const spent = antigravityUsage(printed.replace("100%\t", "0%\t2026-12-17T12:00:00Z"))!
    expect(spent.windows.at(-1)).toEqual({ name: "Claude and GPT 5 h", usedPercent: 100, resetsAt: Date.parse("2026-12-17T12:00:00Z") })
    expect(spent).not.toHaveProperty("reached")
    // other lengths, and lines that are not a window
    expect(antigravityUsage("Gemini Models\tDaily Limit Remaining\t10%\nModels\tTwelve Hour Limit Remaining\t75%")!.windows.map(w => w.name)).toEqual(["Gemini day", "Models 12 h"])
    for (const none of ["", "Signed out. Run agy auth login.", "Gemini Models\tWeekly Limit\t64%", "a\tb remaining\tmany"]) expect(antigravityUsage(none)).toBeUndefined()
  })

  test("the status line says each window, and the one that leads is told of a window used up while the agent is not held", () => {
    const now = Date.parse("2026-12-17T09:00:00Z")
    const l = mergeLimits(undefined, antigravityUsage(printed)!, now)
    expect(limitsLine("Antigravity", l, now, clock)!.text).toBe("Antigravity 36% of Gemini week, 44% of Gemini 5 h, 50% of Claude and GPT week, 0% of Claude and GPT 5 h")
    expect(fullWindowsWords(l, now, clock)).toBe("")
    const spent = mergeLimits(l, antigravityUsage(printed.replace("100%\t", "0%\t2026-12-17T12:00:00Z"))!, now)
    expect(stillReached(spent, now)).toBe(false)
    expect(fullWindowsWords(spent, now, clock)).toBe("; its Claude and GPT 5 h window is used up, back 12:00")
    // past its reset it is no longer said
    expect(fullWindowsWords(spent, Date.parse("2026-12-17T12:00:01Z"), clock)).toBe("")
  })

  test("the windows said are those of the model in use: its group's, and every window of no group", () => {
    const now = Date.parse("2026-12-17T09:00:00Z")
    const l = mergeLimits(undefined, antigravityUsage(printed)!, now)
    const said = (model?: string) => limitsLine("Antigravity", windowsOf(l, model), now, clock)!.text
    expect(said("gemini-4-neon-low")).toBe("Antigravity 36% of Gemini week, 44% of Gemini 5 h")
    expect(said("claude-opus-5-5-low")).toBe("Antigravity 50% of Claude and GPT week, 0% of Claude and GPT 5 h")
    expect(said("gpt-6.3-astra")).toBe("Antigravity 50% of Claude and GPT week, 0% of Claude and GPT 5 h")
    // a model of no group named, or none known, keeps every window
    for (const model of [undefined, "default", "orchestrator"]) expect(said(model)).toBe("Antigravity 36% of Gemini week, 44% of Gemini 5 h, 50% of Claude and GPT week, 0% of Claude and GPT 5 h")
    // the group used up of the model in use is what is pressing; the other group's is not
    const spent = mergeLimits(l, antigravityUsage(printed.replace("56%\t", "0%\t"))!, now)
    expect(limitsLine("Antigravity", windowsOf(spent, "gemini-4-neon-low"), now, clock)).toMatchObject({ short: "Antigravity 100% of Gemini 5 h (resets 10:39)", urgent: true })
    expect(limitsLine("Antigravity", windowsOf(spent, "claude-sonnet-5-5-low"), now, clock)!.urgent).toBe(false)
    // Codex names no group: every window holds for any model. Claude Code's week of one model holds for that model.
    const codex = { windows: [{ name: "5 h", usedPercent: 10 }, { name: "week", usedPercent: 20 }], at: now }
    expect(windowsOf(codex, "gpt-6.3-astra")).toEqual(codex)
    const claude = { windows: [{ name: "5 h", usedPercent: 10 }, { name: "week (Opus)", usedPercent: 70 }, { name: "week (Sonnet)", usedPercent: 30 }], at: now }
    expect(windowsOf(claude, "claude-sonnet-5-5")!.windows.map(w => w.name)).toEqual(["5 h", "week (Sonnet)"])
    expect(windowsOf(claude, "default")).toEqual(claude)
  })

  test("Antigravity's check hands on what agy usage printed, and the lab keeps it as the agent's allowance", async () => {
    const bin = tempDir()
    // a here-document, so the text comes as printed: printf would read the % of "64%" as its own
    writeFileSync(join(bin, "agy"), `#!/bin/sh\nif [ "$1" = usage ]; then cat <<'END'\n${printed}\nEND\nfi\n`)
    chmodSync(join(bin, "agy"), 0o755)
    const was = process.env.PATH
    process.env.PATH = `${bin}:${was}`
    try {
      const a = await antigravityProvider.availability()
      expect(a.auth).toBe("ok")
      expect(a.limits?.windows.map(w => [w.name, w.usedPercent])).toEqual([["Gemini week", 36], ["Gemini 5 h", 44], ["Claude and GPT week", 50], ["Claude and GPT 5 h", 0]])
    } finally { process.env.PATH = was }
    // a service whose check says its windows: the lab holds them as it holds what Codex sends, and keeps them
    const told = { windows: [{ name: "Gemini 5 h", usedPercent: 44, resetsAt: Date.now() + 3_600_000 }], reached: null }
    const { lab, store } = await makeLab({}, [{ ...simProvider, id: "told", name: "Told", availability: async () => ({ installed: true, auth: "ok" as const, detail: "", limits: told }) }])
    expect(lab.limits.get("told")?.windows).toEqual(told.windows)
    expect(store.get<{ windows: unknown[] } | null>("limits:told", null)?.windows).toEqual(told.windows)
  })
})

