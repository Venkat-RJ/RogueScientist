import { describe, expect, test } from "bun:test"
import { agoWords, antigravityLimit, claudeLimits, codexLimits, limitWords, limitsLine, mergeLimits, stillReached, windowName } from "../src/providers/limits"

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
    expect(limitsLine("Codex", l([{ name: "5 h", usedPercent: 34.4 }, { name: "week", usedPercent: 12 }]), at, clock)).toEqual({ text: "Codex 34% of 5 h, 12% of week", urgent: false })
    expect(limitsLine("Codex", l([{ name: "5 h", usedPercent: 92, resetsAt: at + 3_600_000 }]), at, clock)).toEqual({ text: "Codex 92% of 5 h (resets 21:00)", urgent: true })
    expect(limitsLine("Claude Code", l([{ name: "5 h", usedPercent: 100, resetsAt: at + 1_800_000 }], "5 h limit"), at, clock)).toEqual({ text: "Claude Code limit reached, resets 20:30", urgent: true })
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
