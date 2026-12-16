import { afterEach, beforeEach, expect, test } from "bun:test"
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store } from "../src/store/db"
import { idleSaid, leftNow, modelsLeft, standFacts, waitsNow, exploringSaid } from "../src/collab/left"
import { pathTimeKey } from "../src/collab/reports"
import { pathEndedKey, pathOverKey, asksOf, parseShare, refusal, setShare, shareOf, sharesNow, sharesNowLines, shareText, shareWritten, standing, unusedLine, type PathOver, type Share } from "../src/compute/share"

let dir: string, project: string, home: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "roguescientist-share-")); project = join(dir, "project"); home = join(dir, "home"); mkdirSync(project); mkdirSync(home) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function roguescientist(as: string | undefined, ...args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, ROGUESCIENTIST_HOME: home }
  if (as) env.ROGUESCIENTIST_SESSION_ID = as; else delete env.ROGUESCIENTIST_SESSION_ID
  const cli = Bun.spawn([join(import.meta.dir, "..", "bin", "roguescientist"), ...args], { cwd: project, env, stdout: "pipe", stderr: "pipe" })
  const [out, err, exit] = await Promise.all([new Response(cli.stdout).text(), new Response(cli.stderr).text(), cli.exited])
  return { out, err, exit }
}
const command = (as: string | undefined, ...args: string[]) => roguescientist(as, "compute", ...args)
const session = (id: string, more: Record<string, unknown> = {}) => ({ id, title: id, provider: "sim", cwd: project, origin: "roguescientist", status: "working", createdAt: Date.now(), updatedAt: Date.now(), ...more }) as any

test("a share is read as an agent writes it, and said back in words", () => {
  expect(parseShare("local:6 kaggle")).toEqual({ machines: [{ id: "local", cores: 6 }, { id: "kaggle" }] })
  expect(parseShare("Mac, Colab; hf")).toEqual({ machines: [{ id: "local" }, { id: "colab" }, { id: "hf" }] })
  expect(parseShare("none")).toEqual({ machines: [] })
  for (const bad of [undefined, "", "  ", "moon", "kaggle:4", "local:0", "local local", "local:6 none"]) expect(parseShare(bad)).toHaveProperty("error")
  const { machines } = parseShare("local:6 kaggle") as { machines: Share["machines"] }
  expect(shareText(machines)).toBe("this computer (6 cores), Kaggle"); expect(shareWritten(machines)).toBe("local:6 kaggle")
  expect(shareText([])).toBe("no machine"); expect(shareWritten([])).toBe("none")
  const share: Share = { lead: "lead", path: "strips", machines, at: 1 }
  expect(refusal(share, "local")).toBeUndefined(); expect(refusal(share, "kaggle")).toBeUndefined()
  // a Colab machine is named by the id it was taken with
  expect(refusal(share, "roguescientist-1234")).toContain('Google Colab is not in the compute this path ("strips") was given: it has this computer (6 cores), Kaggle.')
})

test("the lead allots, a path's job runs only inside its share, a path's own sub agent works inside it, and an ask is answered by a new share", async () => {
  const store = new Store(join(home, "roguescientist.db"))
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" })) // between turns: the brief gate looks at a lead in the middle of one
    store.saveSession(session("path", { parentId: "lead", title: "↳ strips · try strips" }))
    store.saveSession(session("nested", { parentId: "path" }))
    setShare(store, "path", { lead: "lead", path: "strips", machines: [{ id: "local", cores: 4 }], at: Date.now() - 1000 })
    expect(standing(store, "lead")).toEqual({ leads: "lead" })
    expect(shareOf(store, "nested")).toMatchObject({ owner: "path", share: { path: "strips" } })
    expect(standing(store, "nobody")).toEqual({})
  } finally { store.close() }

  // the path and its own sub agent may use this computer, and nothing else
  expect((await command("path", "mine")).out).toContain('Your compute ("strips")'); expect((await command("nested", "mine")).out).toContain("this computer (4 cores)")
  const outside = await command("nested", "submit", "--runtime", "kaggle", "--", "true")
  expect(outside.exit).not.toBe(0); expect(outside.err).toContain("Kaggle is not in the compute this path"); expect(outside.err).toContain("Nothing was started.")
  // the only machine of a share needs no naming
  const inside = await command("path", "submit", "--json", "--", process.execPath, "-e", "console.log(1)")
  expect(inside.exit).toBe(0); expect(JSON.parse(inside.out).provider).toBe("local")
  // the one that leads names its machine: nothing is chosen for it
  const unnamed = await command("lead", "submit", "--", "true")
  expect(unnamed.exit).not.toBe(0); expect(unnamed.err).toContain("Name the machine with --runtime")
  // outside the Laboratory a job with no machine named still runs here
  expect((await command(undefined, "submit", "--json", "--", process.execPath, "-e", "console.log(1)")).exit).toBe(0)

  // only the lead allots; a path asks, and the ask waits for the new share
  expect((await command("path", "allot", "strips", "local", "kaggle")).err).toContain("Compute is allotted by the agent that leads")
  const asking = command("path", "ask", "a GPU for 20 minutes:", "the search is 40 times faster on one", "--seconds", "20")
  await Bun.sleep(1500)
  const seen = await command("lead", "shares")
  expect(seen.out).toContain("strips (at work): has local:4"); expect(seen.out).toContain("not answered: a GPU for 20 minutes: the search is 40 times faster on one")
  expect((await command("lead", "allot", "strips", "local:8", "kaggle")).out).toContain('"strips" may now use: this computer (8 cores), Kaggle.')
  const answered = await asking
  expect(answered.exit).toBe(0); expect(answered.out).toContain("changed your compute: this computer (8 cores), Kaggle")
  // the path that was answered has heard it; a change it did not ask for is said with its next command, once
  expect((await command("path", "jobs")).err).not.toContain("changed this path's compute")
  await command("lead", "allot", "strips", "kaggle")
  expect((await command("path", "jobs")).err).toContain("The agent that leads changed this path's compute: it is now Kaggle. Written as: kaggle.")
  expect((await command("path", "jobs")).err).not.toContain("changed this path's compute")
  expect((await command("path", "mine")).out).toContain("Kaggle. Written as: kaggle.")
  // a look at the compute is written down by the command itself, for the order of the work
  await command("lead", "now")
  const lookedAt = new Store(join(home, "roguescientist.db"))
  try { expect(lookedAt.get<number | null>("compute:looked:lead", null)).toBeGreaterThan(0); expect(lookedAt.get<number | null>("compute:looked:path", null)).toBeNull() } finally { lookedAt.close() }
  // what the paths beside it logged since its last command is said with its next one, once; its own rows are not
  const score = join(project, "roguescientist-score.jsonl")
  writeFileSync(score, '{"score":28.9,"goal":"min","note":"baseline"}\n')
  expect((await command("path", "jobs")).err).not.toContain("added to roguescientist-score.jsonl")
  appendFileSync(score, '{"score":24.1,"path":"frames","note":"nested frames"}\n{"score":25,"path":"strips","note":"my own"}\n{"score":23.5,"note":"public layouts"}\n')
  const heard = (await command("path", "jobs")).err
  expect(heard).toContain('Since your last compute command, 2 attempts were added to roguescientist-score.jsonl by others. The best new one of each: path "frames": 24.1 (nested frames); the agent that leads: 23.5 (public layouts). The best of all attempts is 23.5.')
  expect((await command("path", "jobs")).err).not.toContain("added to roguescientist-score.jsonl")
  expect((await command("lead", "allot", "nowhere", "local")).err).toContain('No path named "nowhere"')
  expect((await command("lead", "allot", "strips", "moon")).err).toContain('"moon" names no machine')
  const after = new Store(join(home, "roguescientist.db"))
  try { expect(asksOf(after, "lead")).toMatchObject([{ path: "strips", from: "path", answeredAt: expect.any(Number) }]) } finally { after.close() }
}, 60_000)

test("no job is started for a path after its end, by a command it left running; set going again, it starts jobs as before", async () => {
  // In a run on soil photos (2026-12-16) commands a path had left running went on four hours after its hour, and
  // started twelve jobs on this computer for a path that had ended.
  const ended = new Date(2026, 11, 16, 5, 14).getTime()
  const store = new Store(join(home, "roguescientist.db"))
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("path", { parentId: "lead", title: "↳ strips · try strips", status: "idle" }))
    setShare(store, "path", { lead: "lead", path: "strips", machines: [{ id: "local", cores: 4 }], at: ended - 3_600_000 })
    store.set(pathOverKey("path"), { at: ended, why: "Rogue Scientist ended it after the 60 minutes its task gave it" } satisfies PathOver)
  } finally { store.close() }
  const late = await command("path", "submit", "--json", "--", process.execPath, "-e", "console.log(1)")
  expect(late.exit).not.toBe(0)
  // the hour as the command reads it: the test and the command it starts may read the clock in other zones
  expect(late.err).toMatch(/^This path \("strips"\) ended at \d\d:\d\d: Rogue Scientist ended it after the 60 minutes its task gave it\. Rogue Scientist starts no job for a path after its end\. Nothing was started\.$/m)
  const many = await command("path", "batch", "--name", "late", "--vary", "K=a,b", "--", process.execPath, "-e", "console.log(1)")
  expect(many.exit).not.toBe(0); expect(many.err).toMatch(/This path \("strips"\) ended at \d\d:\d\d: /)
  expect(JSON.parse((await command("lead", "jobs", "--json")).out)).toEqual([])
  // the person wrote to it in its own conversation, and it is at work again: its jobs start inside its share as before
  const again = new Store(join(home, "roguescientist.db"))
  try { again.saveSession(session("path", { parentId: "lead", title: "↳ strips · try strips", status: "working" })) } finally { again.close() }
  const going = await command("path", "submit", "--json", "--", process.execPath, "-e", "console.log(1)")
  expect(going.exit).toBe(0); expect(JSON.parse(going.out).provider).toBe("local")
}, 60_000)

test("a path says the idea it takes up and is shown what the others are on, so that no two run the same experiment", async () => {
  const store = new Store(join(home, "roguescientist.db"))
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("one", { parentId: "lead", title: "↳ strips · explore", model: "gpt-a" }))
    store.saveSession(session("two", { parentId: "lead", title: "↳ frames · explore", model: "opus" }))
    store.saveSession(session("nested", { parentId: "two", title: "↳ an idea of frames" }))
    setShare(store, "one", { lead: "lead", path: "strips", machines: [{ id: "local" }], at: Date.now() })
    setShare(store, "two", { lead: "lead", path: "frames", machines: [{ id: "kaggle" }], at: Date.now() })
  } finally { store.close() }
  expect((await roguescientist("lead", "ideas")).out).toContain("No path has said an idea yet.")
  const first = await roguescientist("one", "ideas", "tilted strips between perfect squares")
  expect(first.out).toContain('Noted for path "strips": tilted strips between perfect squares'); expect(first.out).toContain("No other path has said an idea yet.")
  // the other path is shown it when it says its own, and not its own; a path's own sub agent speaks for that path
  const second = await roguescientist(undefined, "ideas", "nested", "frames", "around", "a", "core", "--as", "two")
  expect(second.out).toContain('Noted for path "frames": nested frames around a core')
  expect(second.out).toContain('The others are on:\n  path "strips" (gpt-a): tilted strips between perfect squares (just now)'); expect(second.out).not.toContain("nested frames around a core (")
  expect((await roguescientist("nested", "ideas", "frames with a sheared core")).out).toContain('Noted for path "frames": frames with a sheared core')
  // the one that leads reads all of it, and says its own without a path
  const all = (await roguescientist("lead", "ideas")).out
  expect(all).toContain('path "strips" (gpt-a): tilted strips between perfect squares (just now)'); expect(all).toContain("frames with a sheared core (just now); nested frames around a core (just now)")
  expect((await roguescientist("lead", "ideas", "combine strips with frames")).out).toContain("Noted: combine strips with frames")
  expect((await roguescientist("one", "ideas")).out).toContain("the agent that leads (sim): combine strips with frames (just now)")
  // who says it has to be known
  const unknown = await roguescientist(undefined, "ideas", "something")
  expect(unknown.exit).not.toBe(0); expect(unknown.err + unknown.out).toContain("Add --as")
  // the one that leads ends a path by name; a path cannot end another, and a name of no path is said
  const notLead = await roguescientist("one", "path", "end", "frames")
  expect(notLead.exit).not.toBe(0); expect(notLead.err + notLead.out).toContain("Only the conversation that leads work in the Laboratory ends its paths.")
  expect((await roguescientist("lead", "path", "end", "nowhere")).err).toContain('No path named "nowhere" was started by this conversation. Its paths: strips, frames.')
  expect((await roguescientist("lead", "path", "end", "frames", "does not pay")).out).toContain('"frames" ends with the turn it is in: it reports and is asked for nothing further.')
  const after = new Store(join(home, "roguescientist.db"))
  try { expect(after.get<{ why?: string } | null>(pathEndedKey("two"), null)).toMatchObject({ why: "does not pay" }) } finally { after.close() }
}, 60_000)

// The person, 2026-12-15: the literature survey is the judgement of the one that leads, which is told it is there
test("the one that leads asks for a literature survey with what to look for; alone, the command says how it stands", async () => {
  const { surveyWantedKey } = await import("../src/prior/survey")
  const store = new Store(join(home, "roguescientist.db"))
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("one", { parentId: "lead", title: "↳ strips · explore" }))
    setShare(store, "one", { lead: "lead", path: "strips", machines: [{ id: "local" }], at: Date.now() })
  } finally { store.close() }
  expect((await roguescientist("lead", "survey")).out).toContain('No literature survey has been made in this project. To ask for one: roguescientist survey "what to look for".')
  // a path does not ask for it: the one that leads does
  const path = await roguescientist("one", "survey", "the bounds")
  expect(path.exit).toBe(1); expect(path.err).toContain("Only the conversation that leads work in the Laboratory asks for a literature survey.")
  const asked = await roguescientist("lead", "survey", "packings proved optimal,", "and the bounds")
  expect(asked.exit).toBe(0)
  expect(asked.out).toContain("Asked. Rogue Scientist starts the literature survey as your turn goes on, on your agent and model: it searches the web for what is published on this, reads the works and notes each in the project's record, 60 minutes at most. Nothing waits for it, and its report reaches you when it ends.")
  const after = new Store(join(home, "roguescientist.db"))
  try { expect(after.get<{ focus: string } | null>(surveyWantedKey("lead"), null)).toMatchObject({ focus: "packings proved optimal, and the bounds" }) } finally { after.close() }
  // one at work is said, and a second ask is refused while it is
  mkdirSync(join(project, ".roguescientist-research/prior-work"), { recursive: true })
  writeFileSync(join(project, ".roguescientist-research/prior-work/record.jsonl"), JSON.stringify({ kind: "survey", at: Date.now(), by: "s", lead: "lead", state: "started", ends: Date.now() + 3_600_000 }) + "\n")
  expect((await roguescientist("lead", "survey")).out).toMatch(/^A literature survey is at work since \d\d:\d\d, until \d\d:\d\d at the latest: its report reaches the agent that leads when it ends\./)
  const again = await roguescientist("lead", "survey", "more")
  expect(again.exit).toBe(1); expect(again.err).toContain("A literature survey is at work since")
}, 30_000)

test("how the paths use what they were given is said in numbers: what runs nothing, what was used, what is given to none", () => {
  const store = new Store(join(home, "roguescientist.db")), now = Date.now(), min = 60_000
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("a", { parentId: "lead", createdAt: now - 12 * min }))
    store.saveSession(session("b", { parentId: "lead", createdAt: now - 12 * min }))
    store.saveSession(session("c", { parentId: "lead", createdAt: now - 12 * min, status: "idle" }))
    store.saveSession(session("b2", { parentId: "b" }))
    setShare(store, "a", { lead: "lead", path: "thinks", machines: [{ id: "local", cores: 6 }, { id: "kaggle" }], at: now - 12 * min })
    setShare(store, "b", { lead: "lead", path: "runs", machines: [{ id: "local", cores: 12 }], at: now - 12 * min })
    setShare(store, "c", { lead: "lead", path: "over", machines: [{ id: "colab" }], at: now - 12 * min })
    const jobs = [
      { sessionId: "b2", machine: "local", status: "running", createdAt: now - min },
      { sessionId: "b", machine: "local", status: "completed", createdAt: now - 9 * min, endedAt: now - 5 * min, cores: 2.5 },
      { sessionId: "b", machine: "local", status: "completed", createdAt: now - 9 * min, endedAt: now - 4 * min, cores: 3.5 },
    ]
    const used = sharesNow(store, "lead", jobs, ["local", "kaggle", "colab", "hf"], now)
    expect(sharesNowLines(used, 15)).toEqual([
      "thinks (at work): has local:6 kaggle; runs now no job, and has started none in the 12 min since it began",
      "runs (at work): has local:12; runs now local 1; its jobs here used about 3.0 of the 12 cores it was given in the last quarter of an hour",
      "Ended, and running nothing: over.",
      "This computer has 15 cores: 18 are given to the 2 paths at work, 3 more than it has.",
      "Given to no path at work: colab, hf.",
    ])
    expect(unusedLine(used)).toBe("Allotted and running nothing now: thinks (local:6 kaggle, no job in the 12 min since it began).")
    expect(unusedLine(sharesNow(store, "lead", [{ sessionId: "a", machine: "kaggle", status: "running", createdAt: now }, ...jobs], [], now))).toBeUndefined()
  } finally { store.close() }
})

test("what a request for paths leaves unused is said as facts: the models with no path and the machines given to none", () => {
  const store = new Store(join(home, "roguescientist.db")), now = Date.now(), min = 60_000
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle", createdAt: now - 20 * min }))
    store.saveSession(session("a", { parentId: "lead", provider: "codex-cli", model: "gpt-6-luna", createdAt: now - min }))
    store.saveSession(session("b", { parentId: "lead", provider: "claude-cli", model: "claude-haiku-5-5", createdAt: now - min }))
    store.saveSession(session("old", { parentId: "lead", provider: "antigravity", createdAt: now - 60 * min, status: "idle" }))
    store.set("offered:lead", [
      { id: "codex-cli", name: "GPT via Codex", models: ["gpt-6.2-astra", "gpt-6-luna", "gpt-6.2-sol"] },
      { id: "claude-cli", name: "Claude", models: ["haiku", "sonnet"] },
      { id: "antigravity", name: "Gemini" },
      { id: "openrouter", name: "OpenRouter", models: ["x/free-a", "y/free-b"], router: true },
    ])
    store.set("limits:antigravity", { windows: [{ name: "5h", usedPercent: 100, resetsAt: now + 3_600_000 }], reached: "5h", at: now })
    setShare(store, "a", { lead: "lead", path: "cedar", machines: [{ id: "local", cores: 4 }], at: now - min })
    setShare(store, "b", { lead: "lead", path: "amber", machines: [{ id: "local", cores: 4 }, { id: "kaggle" }], at: now - min })
    // a path of before the goal began is no path of this goal, and a model listed by a short name ran under its full one
    expect(modelsLeft(store, "lead", now - 10 * min, now)).toEqual([
      "Signed in and with no path: antigravity (it said its usage limit is reached: 5h), openrouter (a router to other makers' models).",
      "Of the 3 models of codex-cli, with no path: gpt-6.2-astra, gpt-6.2-sol.",
      "Of the 2 models of claude-cli, with no path: sonnet.",
    ])
    const left = leftNow(store, "lead", now - 10 * min, [], ["local", "kaggle", "colab"], now)
    expect(left.slice(0, 3)).toEqual(modelsLeft(store, "lead", now - 10 * min, now))
    expect(left.at(-2)).toStartWith("This computer has ")
    expect(left.at(-1)).toBe("Given to no path at work: colab.")
    // what a service said of too many requests in the last ten minutes is part of it
    expect(waitsNow(store, "lead", now)).toEqual([])
    store.set("waits:codex-cli", [{ at: now - 11 * min, seconds: 30, tooMany: true, model: "gpt-6-luna" }, { at: now - 3 * min, seconds: 20, tooMany: true, model: "gpt-5.6-luna" }, { at: now - min, seconds: 36, tooMany: true, model: "gpt-5.6-luna" }, { at: now - min, seconds: 5, tooMany: false }])
    const waits = waitsNow(store, "lead", now)
    expect(waits.length).toBe(1)
    expect(waits[0]).toStartWith('codex-cli: its service answered "too many requests at once" 2 times in the last 10 min (gpt-5.6-luna 2), and the calls waited 56 s in all. ')
    expect(leftNow(store, "lead", now - 10 * min, [], ["local", "kaggle", "colab"], now)).toContain(waits[0]!)
  } finally { store.close() }
})

test("what the work was made of while the best stood: how long the jobs ran, the minutes the paths had, the compute unused", () => {
  const store = new Store(join(home, "roguescientist.db")), now = Date.now(), min = 60_000, since = now - 120 * min
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("a", { parentId: "lead", createdAt: now - 50 * min }))
    store.saveSession(session("b", { parentId: "lead", createdAt: now - 40 * min }))
    store.saveSession(session("old", { parentId: "lead", createdAt: now - 300 * min, status: "done" }))
    store.saveSession(session("other", { createdAt: now - 50 * min }))
    setShare(store, "a", { lead: "lead", path: "ochre", machines: [{ id: "local", cores: 4 }], at: now - 50 * min })
    setShare(store, "b", { lead: "lead", path: "cedar", machines: [{ id: "local", cores: 2 }], at: now - 40 * min })
    setShare(store, "old", { lead: "lead", path: "first", machines: [{ id: "local", cores: 2 }], at: now - 300 * min })
    store.set(pathTimeKey("a"), { started: now - 50 * min, minutes: 16 }); store.set(pathTimeKey("b"), { started: now - 40 * min, minutes: 45 }); store.set(pathTimeKey("old"), { started: now - 300 * min })
    let k = 0
    const job = (sessionId: string, ranMs: number, endedAgo: number, more: Record<string, unknown> = {}) => ({ id: `job-${++k}`, sessionId, provider: "local", runtimeId: "local", name: "x", status: "completed", createdAt: now - endedAgo - ranMs, startedAt: now - endedAgo - ranMs, endedAt: now - endedAgo, ...more }) as any
    const jobs = [
      job("a", 900, 30 * min), job("a", 1300, 29 * min), job("b", 1300, 20 * min), job("b", 4000, 10 * min), job("lead", 14 * min, 5 * min),
      job("old", 60 * min, 200 * min), // ended before the best last moved
      job("other", 50 * min, 5 * min), // of another conversation
      job("a", 0, 0, { status: "running", endedAt: undefined }),
    ]
    const machines = [{ id: "local", status: "available" }, { id: "kaggle", status: "available", gpuHoursLeft: 28.4, gpuHoursAllowed: 30 }, { id: "colab", status: "connect" }]
    const said = standFacts(store, "lead", since, jobs, machines, 60, now)
    expect(said).toStartWith("5 jobs ended since then: half of them ran 1.3 s or less, and the longest ran 14 min. None of them asked for a GPU. 2 research paths were started since then, with 16 to 45 minutes each: a path may have 60. This computer has ")
    expect(said).toContain(" Given to no path at work: kaggle.")
    expect(said).toEndWith(" Kaggle: 28.4 of its 30 GPU hours of this week are left.")
    expect(said).not.toContain("—"); expect(said).not.toMatch(/should|try |consider|could/)
    // one job, one path with the whole of its time, a job that asked for a GPU, and nothing at all
    expect(standFacts(store, "lead", now - 45 * min, [job("b", 95_000, 10 * min, { needs: "gpu" })], [], 60, now)).toStartWith("1 job ended since then, after 2 min, and it asked for a GPU. 1 research path was started since then, with 45 minutes: a path may have 60.")
    expect(standFacts(store, "lead", now - min, [], [], 60, now)).toStartWith("No job ended since then.")
    expect(standFacts(store, "lead", now - 400 * min, [job("a", 3 * 3600_000, 10 * min), job("a", 20_000, 9 * min)], [], 60, now)).toStartWith("2 jobs ended since then: half of them ran 20 s or less, and the longest ran 3 h. None of them asked for a GPU. 3 research paths were started since then, with 16 to 60 minutes each: a path may have 60.")
  } finally { store.close() }
})

test("compute given to a path that stands unused is said once for each stretch of it", () => {
  const store = new Store(join(home, "roguescientist.db")), now = Date.now(), min = 60_000
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("a", { parentId: "lead", createdAt: now - 5 * min }))
    store.saveSession(session("b", { parentId: "lead", createdAt: now - 5 * min }))
    setShare(store, "a", { lead: "lead", path: "ochre", machines: [{ id: "local", cores: 4 }, { id: "kaggle" }], at: now - 5 * min })
    setShare(store, "b", { lead: "lead", path: "cedar", machines: [{ id: "local", cores: 4 }], at: now - 5 * min })
    const job = (sessionId: string, more: Record<string, unknown>) => ({ id: "job-" + sessionId, sessionId, provider: "local", runtimeId: "local", name: "x", createdAt: now - 4 * min, ...more }) as any
    const said = new Map<string, number>()
    // cedar runs a job, ochre has started none in five minutes
    const running = [job("b", { status: "running" })]
    expect(idleSaid(store, "lead", running, said, now)).toBe('Compute you gave out stands unused: "ochre" has local:4 kaggle and has started no job in the 5 min since it began. roguescientist compute shares says how every path stands, and roguescientist compute allot PATH MACHINES moves it.')
    // said once: the next looks say nothing while it is still so, until it has stood unused twice as long
    expect(idleSaid(store, "lead", running, said, now + min)).toBeUndefined()
    expect(idleSaid(store, "lead", running, said, now + 4 * min)).toBeUndefined()
    expect(idleSaid(store, "lead", running, said, now + 5 * min)).toContain('"ochre" has local:4 kaggle and has started no job in the 10 min since it began')
    // ochre runs a job and stops again: the minutes an agent takes to write its next experiment are not said
    expect(idleSaid(store, "lead", [...running, job("a", { status: "running" })], said, now + 6 * min)).toBeUndefined()
    const ended = [...running, job("a", { status: "completed", endedAt: now + 7 * min })]
    expect(idleSaid(store, "lead", ended, said, now + 10 * min)).toBeUndefined()
    expect(idleSaid(store, "lead", ended, said, now + 26 * min)).toBeUndefined()
    // only a stretch longer than any said before is
    expect(idleSaid(store, "lead", ended, said, now + 27 * min)).toContain('"ochre" has local:4 kaggle and has run no job for 20 min')
  } finally { store.close() }
})

test("the paths at work are counted without the survey and the views Rogue Scientist starts of itself", () => {
  const row = (title: string, state: string, model: string, agent = "claude-cli", error?: string) => ({ title, agent, model, state, ...(error ? { error } : {}) })
  const own = [row("↳ prior-work · A literature survey", "ended", "claude-opus-5-5"), row("↳ fresh-mind-groq · A view before the work begins", "ended", "openai/gpt-oss-120b", "groq"), row("↳ fresh-mind-gpt · A view before the work begins", "failed", "gpt-6-luna", "codex-cli", "Codex said its usage limit is reached")]
  const four = ["amber", "birch", "cedar", "dune"].map(n => row(`↳ ${n} · an idea`, "at work", "claude-opus-5-5"))
  // every path is at work: nothing is said, whatever else stands under the conversation
  expect(exploringSaid([...own, ...four])).toBeUndefined(); expect(exploringSaid(own)).toBeUndefined(); expect(exploringSaid([])).toBeUndefined()
  // paths have ended: counted among the paths only, and a model named as free had a path
  const ended = [row("↳ elm · an idea", "ended", "glm-5.3", "zai"), row("↳ fir · an idea", "ended", "claude-opus-5-5"), row("↳ gum · an idea", "failed", "gpt-6-luna", "codex-cli", "Codex said its usage limit is reached")]
  expect(exploringSaid([...own, ...four, ...ended])).toBe("At work now: 4 of the 7 paths started. Their paths ended, and they have none now: glm-5.3.")
  expect(exploringSaid([...own, ...four, ended[1]!])).toBe("At work now: 4 of the 5 paths started.")
})
