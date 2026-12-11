#!/usr/bin/env bun
/**
 * Sample conversations for looking at Rogue Scientist UI on work other than the recorded experiment. Development only.
 *
 *   bun tools/samples.ts /tmp/roguescientist-samples        writes a Rogue Scientist home there with two conversations
 *   ROGUESCIENTIST_HOME=/tmp/roguescientist-samples ROGUESCIENTIST_DISCOVERY=off bin/roguescientist resume sample-software
 *   ROGUESCIENTIST_HOME=/tmp/roguescientist-samples ROGUESCIENTIST_DISCOVERY=off bin/roguescientist resume sample-trip
 *
 * Both conversations are written by hand and say so in their titles: no agent ran, no model was called, and the
 * commands, files and figures in them are made up for the purpose. They are stored the way real conversations are,
 * so the application draws them with exactly the code it uses for real ones.
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import type { Item, SessionRecord } from "../src/core/types"
import { Store } from "../src/store/db"

const home = resolve(process.argv[2] ?? "")
if (!process.argv[2]) { console.error("Say where to write the sample home: bun tools/samples.ts <directory>"); process.exit(2) }
mkdirSync(home, { recursive: true })
writeFileSync(join(home, "config.yaml"), "default_agent: claude\n")

const T0 = Date.UTC(2026, 11, 5, 4, 30, 0)
const block = (o: unknown) => "```roguescientist\n" + JSON.stringify(o, null, 2) + "\n```"
let n = 0, at = T0
const step = (seconds: number) => (at += seconds * 1000)
const user = (text: string): Item => ({ kind: "user", id: `u${++n}`, ts: step(0), text, source: "user" })
const says = (text: string, after = 4): Item => ({ kind: "assistant", id: `a${++n}`, ts: step(after), text })
const thinks = (text: string): Item => ({ kind: "reasoning", id: `r${++n}`, ts: step(2), text })
const tool = (toolKind: "exec" | "edit" | "read" | "search" | "fetch" | "think", name: string, title: string, took: number, extra: Record<string, unknown> = {}): Item => {
  const ts = step(1)
  return { kind: "tool", id: `t${++n}`, ts, endedAt: step(took), tool: name, toolKind, title, status: "ok", ...extra } as Item
}

// ── a software development conversation ─────────────────────────────────────────────────────────────────────────

const plan = (states: string[]) => ({ todos: ["Reproduce the failing test", "Find where the retry delay is set", "Back off between attempts", "Run the whole suite"].map((content, i) => ({ content, status: states[i] })) })
const DIFF = `--- a/src/retry.ts
+++ b/src/retry.ts
@@ -10,9 +10,11 @@ export async function withRetry<T>(send: () => Promise<Res<T>>, max = 5) {
   let last: Res<T> | undefined
   for (let attempt = 0; attempt < max; attempt++) {
-    await sleep(1000)
+    // back off: 1s, 2s, 4s, capped at 30s; nothing to wait for before the first attempt
+    if (attempt > 0) await sleep(Math.min(30_000, 1000 * 2 ** (attempt - 1)))
     last = await send()
+    if (last.ok) return last
   }
   return last
 }`
const TEST_DIFF = `--- /dev/null
+++ b/tests/retry-backoff.test.ts
@@ -0,0 +1,14 @@
+import { expect, test } from "bun:test"
+import { withRetry } from "../src/retry"
+
+test("waits longer after each failure", async () => {
+  const waits: number[] = []
+  await withRetry(fail, 4, ms => waits.push(ms))
+  expect(waits).toEqual([1000, 2000, 4000])
+})
+
+test("stops as soon as an attempt succeeds", async () => {
+  let calls = 0
+  await withRetry(async () => ({ ok: ++calls === 2 }))
+  expect(calls).toBe(2)
+})`
const FAIL = `bun test v1.3.14

tests/retry.test.ts:
(pass) retry > returns the last response when every attempt fails [5003.1ms]
(fail) retry > stops as soon as an attempt succeeds [5002.4ms]
  expected 2 calls, received 5

 1 pass
 1 fail
Ran 2 tests across 1 file. [10.01s]`
const PASS = `bun test v1.3.14

 41 pass
 0 fail
Ran 41 tests across 6 files. [7.42s]`

n = 0; at = T0
const software: Item[] = [
  user("The retry test fails on CI: \"stops as soon as an attempt succeeds\". Find out why and fix it. Keep the public signature of withRetry."),
  thinks("The test name says the loop should end on the first success. I should run it first and then read the loop."),
  tool("think", "TodoWrite", "Update plan", 0, { input: plan(["in_progress", "pending", "pending", "pending"]) }),
  tool("exec", "Bash", "bun test tests/retry.test.ts", 10, { status: "error", exitCode: 1, output: FAIL, input: { command: "bun test tests/retry.test.ts" } }),
  tool("read", "Read", "Read src/retry.ts", 1, { paths: ["src/retry.ts"], input: { file_path: "src/retry.ts" } }),
  tool("search", "Grep", "Search \"withRetry(\" in src", 1, { output: "src/http.ts:41:  return withRetry(() => fetchJson(url))\nsrc/queue.ts:88:    await withRetry(() => push(job), 3)", input: { pattern: "withRetry\\(" } }),
  says("The test is right and the code is wrong. `withRetry` never looks at the response inside the loop, so it always makes all five attempts, and it sleeps a full second before the first one. That is also why the test file takes ten seconds.\n\nThere are two callers, `src/http.ts` and `src/queue.ts`. Neither depends on the extra attempts."),
  tool("think", "TodoWrite", "Update plan", 0, { input: plan(["completed", "completed", "in_progress", "pending"]) }),
  tool("edit", "Edit", "Edit src/retry.ts", 2, { diff: DIFF, paths: ["src/retry.ts"] }),
  tool("edit", "Write", "Write tests/retry-backoff.test.ts", 2, { diff: TEST_DIFF, paths: ["tests/retry-backoff.test.ts"] }),
  tool("exec", "Bash", "bun test", 8, { exitCode: 0, output: PASS, input: { command: "bun test" } }),
  tool("think", "TodoWrite", "Update plan", 0, { input: plan(["completed", "completed", "completed", "completed"]) }),
  says(`Fixed. \`withRetry\` now returns on the first successful attempt and backs off between failures. The signature is unchanged.

${block({ type: "decision", title: "How the delay grows", selected: "Double the delay after each failure, capped at 30 seconds",
    reason: "Both callers talk to services that recover in seconds. Doubling reaches the cap after six failures, and the default of five attempts never gets there.",
    alternatives: [{ option: "Keep a fixed one second delay", why: "hammers a service that is already struggling" }, { option: "Add random jitter", why: "only one process retries here, so there is no herd to spread out" }],
    constraints: ["The public signature of withRetry stays as it is", "No wait before the first attempt"] })}

${block({ type: "table", title: "Test runs", columns: ["Run", "Passed", "Failed", "Time"], rows: [["Before, tests/retry.test.ts", 1, 1, "10.01s"], ["After, whole suite", 41, 0, "7.42s"]] })}

One thing I did not do: \`src/queue.ts\` passes \`3\` as the number of attempts, and with back-off its worst case is still 3 seconds of waiting (1 + 2 where it was 1 + 1 + 1), so I left it alone.`, 3),
]

// ── a conversation that has nothing to do with code ─────────────────────────────────────────────────────────────

n = 100; at = T0 + 3_600_000
const trip: Item[] = [
  user("I want to take my parents to Hampi for a long weekend from Bengaluru, 3 nights, in January. They are in their sixties, so nothing rushed. Budget around 40,000 rupees for the three of us. Plan it."),
  thinks("Three things decide this trip: how they get there, where they sleep and how much walking each day has. I should compare the ways of getting there first."),
  tool("fetch", "WebSearch", "Search: Bengaluru to Hosapete overnight train January", 3, { output: "Hampi Express (16592), departs KSR Bengaluru 22:00, arrives Hosapete 07:10. 2A fare about 1,150 per person." }),
  tool("fetch", "WebSearch", "Search: Hampi stays near Virupaksha temple ground floor rooms", 4, { output: "Three guesthouses in Kamalapur and Hampi Bazaar list ground floor rooms between 2,800 and 4,500 a night." }),
  tool("fetch", "WebFetch", "Read: Karnataka tourism, Hampi monument timings", 2, { output: "Monuments open 06:00 to 18:00. Vittala temple battery cars run 07:00 to 17:30. Entry 40 per person, one ticket covers Vittala, the Zenana enclosure and the Elephant Stables on the same day." }),
  says(`Here is a plan that keeps every day to one area and puts the walking in the cool hours.

${block({ type: "table", title: "Getting there", columns: ["Way", "Door to door", "Cost for three", "Comfort"], rows: [["Overnight train, 2A", "11 h", "6,900 return", "Flat berths, arrive rested"], ["Hired car with driver", "7 h", "16,000 return", "Stops when you like, long sitting"], ["Flight to Vidyanagar", "4 h", "21,000 return", "Short, but two transfers"]] })}

${block({ type: "decision", selected: "Overnight train both ways",
    reason: "Your parents sleep through the journey, it leaves most of the budget for a good room, and Hosapete station is 25 minutes from Hampi by taxi.",
    alternatives: [{ option: "Hired car", why: "seven hours of sitting each way" }, { option: "Flight", why: "takes half the budget" }],
    constraints: ["Nothing rushed", "About 40,000 for three people"] })}

**Day by day**

1. **Friday**: arrive 07:10, rest until lunch. Late afternoon at Virupaksha temple and the bazaar street, which is flat. Sunset from the foot of Hemakuta hill, not the top.
2. **Saturday**: Vittala temple at 07:30 by battery car, back by 11:00. Afternoon rest. Coracle ride at 16:30.
3. **Sunday**: the Royal Enclosure, Lotus Mahal and Elephant Stables by auto, with the driver waiting. Train home at 20:40.

${block({ type: "metrics", title: "Budget for three", items: [{ value: "6,900", label: "train" }, { value: "12,600", label: "room, 3 nights" }, { value: "9,000", label: "food" }, { value: "6,500", label: "autos, entry, guide" }, { value: "35,000", label: "total", tone: "good" }] })}

${block({ type: "checklist", title: "To do before you go", items: [{ label: "Book the train: tickets open 60 days ahead", state: "queued", note: "first" }, { label: "Ask the guesthouse for a ground floor room in writing", state: "queued" }, { label: "Carry your parents' ID cards for the monument tickets", state: "queued" }, { label: "Pack a light jacket: January mornings are about 15 degrees", state: "queued" }] })}

The prices are what the search results showed today and will have moved by January. I have not booked or reserved anything.`, 5),
]

// ── stored the way real conversations are ───────────────────────────────────────────────────────────────────────

const store = new Store(join(home, "roguescientist.db"))
const save = (id: string, title: string, provider: string, model: string, items: Item[]) => {
  const record: SessionRecord = { id, title, provider, model, cwd: home, origin: "roguescientist", status: "idle", createdAt: items[0]!.ts, updatedAt: items[items.length - 1]!.ts } as SessionRecord
  store.saveSession(record)
  store.saveItems(id, items.map((item, i) => ({ seq: i + 1, item })))
}
save("sample-software", "Sample: fix a failing retry test", "claude", "claude-fable-5-2", software)
save("sample-trip", "Sample: plan a weekend in Hampi", "codex", "gpt-6.2-sol", trip)
store.close()
console.log(`Wrote two sample conversations to ${home}\n  ROGUESCIENTIST_HOME=${home} ROGUESCIENTIST_DISCOVERY=off bin/roguescientist resume sample-software\n  ROGUESCIENTIST_HOME=${home} ROGUESCIENTIST_DISCOVERY=off bin/roguescientist resume sample-trip`)
