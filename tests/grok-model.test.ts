/** Grok through xAI's own command (src/providers/grok-model.ts): what is read of its sign-in, its models and its plan. */
import { expect, test } from "bun:test"
import { grokLimits, grokLimitSaid, grokModels, grokSent, grokUsage } from "../src/providers/grok-model"
import { familyOf } from "../src/board/second"
import { agentMark } from "../src/ui/kit/marks"

test("the sign-in and the models, as `grok models` says them (grok 2.0.15, 2026-12-09)", () => {
  const said = "You are logged in with cursor.com.\n\nDefault model: grok-4.7\n\nAvailable models:\n  * grok-4.7 (default)\n"
  expect(grokModels(said)).toEqual({ signedIn: true, models: ["grok-4.7"] })
  // the usual model first, whatever the order of the list
  expect(grokModels("You are logged in with x.com.\n\nAvailable models:\n  grok-build-0.1\n  * grok-4.7 (default)\n  grok-4.7-fast\n").models).toEqual(["grok-4.7", "grok-build-0.1", "grok-4.7-fast"])
  expect(grokModels("You are not logged in. Run grok login.\n")).toEqual({ signedIn: false, models: [] })
  expect(grokModels("")).toEqual({ signedIn: false, models: [] })
})

test("the plan as `grok usage` says it: its name, the share used and when it starts afresh", () => {
  const now = new Date(2026, 11, 9, 10, 40).getTime()
  const u = grokUsage("Plan: Free\nUsage: 10%\nNext reset: December 10, 23:04\n", now)
  expect(u).toEqual({ plan: "Free", usedPercent: 10, resetsAt: new Date(2026, 11, 10, 23, 4).getTime() })
  expect(grokLimits(u)).toEqual({ windows: [{ name: "plan", usedPercent: 10, resetsAt: new Date(2026, 11, 10, 23, 4).getTime() }], reached: null })
  // used up: a limit that is reached, until the time it names
  expect(grokLimits(grokUsage("Plan: Free\nUsage: 100%\nNext reset: December 10, 23:04\n", now))!.reached).toBe("usage limit")
  // a time with no year is the next such time: in the last days of a year it lies in the next one
  expect(grokUsage("Usage: 3%\nNext reset: January 2, 08:00\n", new Date(2026, 11, 30).getTime()).resetsAt).toBe(new Date(2027, 0, 2, 8, 0).getTime())
  // nothing is made up where the command said nothing
  expect(grokUsage("", now)).toEqual({}); expect(grokLimits({})).toBeUndefined()
  // a failed call that says the allowance is used up is a limit, whatever the count of the plan says at that moment
  expect(grokLimitSaid("Error: You've hit your usage limit: Premium gives you more Agent usage, plus Grok Bot, Grok, and X.")).toBe(true)
  expect(grokLimitSaid("The usage limit has been reached for this plan.")).toBe(true)
  for (const other of ["", "error_during_execution", "check the installed Grok command and its sign-in", "The solver hit its iteration limit twice."]) expect(grokLimitSaid(other)).toBe(false)
})

test("what a reply was sent, in the words of the other routes", () => {
  expect(grokSent({ inputTokens: 91, outputTokens: 20, cacheReadTokens: 33280, cacheWriteTokens: 0, reasoningTokens: 19 })).toBe(". The whole conversation was sent: 33,371 input tokens, 33,280 of them read from cache")
  expect(grokSent({ input_tokens: 26598, cache_read_input_tokens: 6784 })).toBe(". The whole conversation was sent: 33,382 input tokens, 6,784 of them read from cache")
  expect(grokSent(undefined)).toBe("")
})

test("Grok is a family of its own, with a mark of its own, and is not taken for Groq", () => {
  expect(familyOf({ id: "grok-cli", name: "Grok via Grok Build" })).toBe("xai")
  expect(familyOf({ id: "groq", name: "Groq" })).toBe("groq")
  expect(agentMark("Grok via Grok Build").short).toBe("Grok"); expect(agentMark("grok-cli").short).toBe("Grok")
  expect(agentMark("Groq").short).not.toBe("Grok")
})
