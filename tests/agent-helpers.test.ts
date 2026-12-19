/**
 * Helpers on request: an agent asks Rogue Scientist to bring in other agents, and Rogue Scientist stays in charge.
 * Every test uses the scripted agents under the ids of the real ones, so nothing real is contacted.
 */
import { describe, expect, test } from "bun:test"
import { DIRECTION_FORM } from "../src/board/directions"
import { asksOf, changeAsks, managerOf, pathEndedKey, pathOverKey, setShare, shareOf, standing, type PathOver } from "../src/compute/share"
import { Database } from "bun:sqlite"
import { join } from "node:path"
import { pathAskKey, pathLine, pathPausedKey, pathReports, pathTimeKey, pathsNow, reportsOf, type PathAsk } from "../src/collab/reports"
import { HELPER_TOOL, Helpers, MAX_HELPERS_PER_REQUEST } from "../src/collab/helpers"
import { COMPUTE_MANAGER, ORCHESTRATE } from "../src/collab/prompts"
import { NEED_FORM, decisionsOf, lightest } from "../src/collab/manager"
import { MANAGER_TITLE, OWN_START, pathOf } from "../src/core/name"
import { PATH_MINUTES, parseDelegates, pathName, presentHandoff, presentable, type HelperAsk } from "../src/core/handoff"
import { mkdirSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { KEEP_OPENING, Keeper, keeping, kept, restartNote, savedOpen, type KeptSaved } from "../src/board/keep"
import { clockAt } from "../src/core/format"
import { readScoreFile } from "../src/board/judge"
import { CROSS, chooseFresh, chooseFreshAll, chooseSecond, freshAsk, freshAsks, freshTask, lastThought } from "../src/collab/second"
import { Collab, patternWorkflow } from "../src/collab/runner"
import { simProvider } from "../src/providers/sim"
import { Store } from "../src/store/db"
import type { Config } from "../src/config/schema"
import type { OpenOptions, Provider } from "../src/core/types"
import type { LiveSession } from "../src/core/session-types"
import { makeLab, tempDir, until, untimed } from "./helpers"

const claude: Provider = { ...simProvider, id: "claude", name: "Sim Claude", kind: "native", category: "native" }
const codex: Provider = { ...simProvider, id: "codex", name: "Sim Codex", kind: "native", category: "native" }

async function setup(overrides: Partial<Config> = {}, providers: Provider[] = [claude, codex]) {
  const made = await makeLab(overrides, providers)
  const helpers = new Helpers(made.lab)
  const opened: Array<{ lead: string; helper: string; index: number }> = []
  helpers.onHelper = (lead, helper, index) => opened.push({ lead, helper, index })
  const start = (prompt: string, provider = "claude") => {
    const s = made.lab.createSession({ target: { provider }, cwd: made.dir, title: "lead" })
    void made.lab.send(s.record.id, prompt)
    return s
  }
  // the sub agents of a conversation. The compute manager is a conversation beside them (src/collab/manager.ts), and no sub agent that was asked for
  const children = (lead: LiveSession) => made.lab.recentSessions(100).filter(r => r.parentId === lead.record.id && r.title !== MANAGER_TITLE).sort((a, b) => a.createdAt - b.createdAt || a.title.localeCompare(b.title))
  const manager = (lead: LiveSession) => made.lab.recentSessions(100).filter(r => r.parentId === lead.record.id && r.title === MANAGER_TITLE).sort((a, b) => a.createdAt - b.createdAt)
  /** What the compute manager of a conversation was told, turn by turn. */
  const managed = (lead: LiveSession) => manager(lead).flatMap(r => (made.lab.session(r.id)?.items ?? []).filter(i => i.kind === "user").map(i => (i as { text: string }).text))
  const idle = (s: LiveSession) => s.record.status === "idle" || s.record.status === "error"
  const asked = (s: LiveSession) => until(() => s.pending.some(p => p.tool === HELPER_TOOL), 6000)
  const answer = (s: LiveSession, option: "allow" | "always" | "deny") => made.lab.respondPermission(s.record.id, s.pending.find(p => p.tool === HELPER_TOOL)!.id, option)
  /** The conversation has heard back from its helpers and finished its own turn after that. */
  const reported = (s: LiveSession) => until(() => !helpers.active(s.record.id) && idle(s) && s.items.some(i => i.kind === "user" && i.source === "collab" && i.from === "Rogue Scientist") && s.items[s.items.length - 1]!.kind !== "user", 10_000)
  const reports = (s: LiveSession) => s.items.filter(i => i.kind === "user" && i.source === "collab").map(i => (i as { text: string }).text)
  const notices = (s: LiveSession) => s.items.filter(i => i.kind === "notice").map(i => (i as { text: string }).text)
  const answers = (s: LiveSession) => s.items.filter(i => i.kind === "assistant").map(i => (i as { text: string }).text)
  return { ...made, helpers, opened, start, children, manager, managed, idle, asked, answer, reported, reports, notices, answers }
}
const settle = (ms = 60) => new Promise(r => setTimeout(r, ms))

describe("what an agent writes to ask for help", () => {
  test("each request names an agent and carries a task; anything else is not a request", () => {
    expect(parseDelegates('Done.\n<roguescientist-delegate agent="codex">Write the tests.</roguescientist-delegate>\n<roguescientist-delegate agent="claude" model="opus">Review\nthe design.</roguescientist-delegate>')).toEqual([
      { agent: "codex", model: undefined, task: "Write the tests." }, { agent: "claude", model: "opus", task: "Review\nthe design." },
    ])
    expect(parseDelegates("no request here")).toEqual([])
    // A path's name is kept in at most 24 letters, and two names stay two: cut at 24, these were one name, one
    // path's rows were counted for both, and both were given one folder (an outside review, 2026-12-15).
    const folds = pathName("Gradient boosted trees with folds")!, groups = pathName("gradient-boosted-trees-with-groups")!
    expect(folds).not.toBe(groups); expect([folds, groups].every(n => n.length <= 24 && /^gradient-boosted-tr-[a-z0-9]{4}$/.test(n))).toBe(true)
    // the same name is the same path every time, a short one is kept as it is, and a kept name is kept again as it is
    expect(pathName("gradient-boosted-trees-with-folds")).toBe(folds); expect(pathName(folds)).toBe(folds); expect(pathName(" Stable Screen ")).toBe("stable-screen"); expect(pathName("  ")).toBeUndefined()
    expect(parseDelegates('<roguescientist-delegate agent="codex" path="Gradient boosted trees with folds">work</roguescientist-delegate>')[0]!.path).toBe(folds)
    expect(parseDelegates('<roguescientist-delegate agent="codex">   </roguescientist-delegate>')).toEqual([]) // no task
    expect(parseDelegates("<roguescientist-delegate>task without an agent</roguescientist-delegate>")).toEqual([])
    expect(parseDelegates('<roguescientist-delegate agent="codex">never closed')).toEqual([])
  })
  test("a request reads as a sentence in the transcript, also while it is still arriving", () => {
    expect(presentable("plain **markdown** stays as it is")).toBe("plain **markdown** stays as it is")
    const shown = presentable('I will ask.\n\n<roguescientist-delegate agent="codex">Write the\ntests.</roguescientist-delegate>\n<roguescientist-delegate agent="claude">Check the docs.</roguescientist-delegate>')
    expect(shown).toContain("> **Asks codex for help:** Write the tests."); expect(shown).toContain("> **Asks claude for help:** Check the docs.")
    expect(shown).not.toContain("<roguescientist"); expect(shown.startsWith("I will ask.")).toBe(true)
    // streaming: an unfinished request, and a tag cut in the middle, never show as markup
    expect(presentable('Asking.\n\n<roguescientist-delegate agent="codex">Write the te')).toBe("Asking.\n\n> **Asks codex for help:** Write the te")
    expect(presentable('Asking.\n\n<roguescientist-delegate agent="codex">Write the tests.</roguescientist-del')).toBe("Asking.\n\n> **Asks codex for help:** Write the tests.")
    expect(presentable('Asking.\n\n<roguescientist-delegate agent="co')).toBe("Asking.")
    expect(presentable('First.\n<roguescientist-delegate agent="codex">One.</roguescientist-delegate>\n<roguescientist-delegate agent="claude">Two is st')).toContain("> **Asks claude for help:** Two is st")
    // the other protocol lines agents may write in a workflow
    expect(presentable('Fine.\n<roguescientist-message to="reviewer" type="request_review">Please look.</roguescientist-message>')).toContain("> **To reviewer:** Please look.")
    expect(presentable("<roguescientist-blocker>No access to the database.</roguescientist-blocker>")).toBe("> **Blocked:** No access to the database.")
  })
})

describe("helpers on request", () => {
  test("a person can pick a helper model without switching leads or granting tool permissions", async () => {
    const t = await setup({ permission_mode: "read-only" })
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir })
    await t.helpers.askSelected(lead.record.id, { agent: "codex", model: "sim-large", task: "Check the baseline." })
    const child = t.children(lead)[0]!
    expect(child).toMatchObject({ provider: "codex", role: "helper", cwd: t.dir, parentId: lead.record.id })
    expect(t.lab.session(child.id)?.permissionMode).toBe("read-only")
    expect(lead.record.provider).toBe("claude")
    expect(t.reports(lead).some(report => presentHandoff(report)?.label === "results")).toBe(true)
    expect(t.lab.session(child.id)?.items.some(i => i.kind === "user" && i.from === "you")).toBe(true)
  })

  test("nothing starts until the person allows it; then both agents work at the same time and report back together", async () => {
    const t = await setup()
    const lead = t.start('delegate @codex "write the tests" @claude "check the docs"')
    await t.asked(lead)
    const req = lead.pending[0]!
    expect(req.heading).toBe("Help requested"); expect(req.title).toContain("2 agents"); expect(req.title).toContain("Sim Codex and Sim Claude")
    expect(req.detail).toContain("→ Sim Codex\nwrite the tests"); expect(req.detail).toContain("→ Sim Claude\ncheck the docs") // each task whole, under the agent it is for
    expect(req.options.map(o => o.kind)).toEqual(["allow", "allow-always", "deny"])
    expect(lead.record.status).toBe("idle") // the agent's own turn is over; only the request is open
    expect(t.lab.openAttention().some(a => a.kind === "permission" && a.sessionId === lead.record.id)).toBe(true) // reachable from the inbox
    await settle()
    expect(t.children(lead)).toEqual([]); expect(t.opened).toEqual([]) // asked is not started

    await t.answer(lead, "allow")
    await until(() => t.helpers.running(lead.record.id).length === 2)
    const kids = t.children(lead)
    expect(kids.map(k => k.provider).sort()).toEqual(["claude", "codex"])
    for (const k of kids) { expect(k.role).toBe("helper"); expect(k.cwd).toBe(lead.record.cwd); expect(k.runId).toBeUndefined(); expect(k.title.startsWith("↳ ")).toBe(true) }
    expect(t.opened.map(o => [o.lead, o.index])).toEqual([[lead.record.id, 0], [lead.record.id, 1]])
    expect(t.opened.map(o => o.helper).sort()).toEqual(kids.map(k => k.id).sort())
    await until(() => kids.every(k => t.lab.session(k.id)!.record.status === "working")) // both at once, not one after the other

    await t.reported(lead)
    expect(t.reports(lead)).toHaveLength(1) // one message, not one per helper
    const report = t.reports(lead)[0]!
    expect(report).toStartWith("The agents you asked for have finished.")
    expect(report).toContain("## Sim Codex (codex): finished"); expect(report).toContain("Task: write the tests"); expect(report).toContain("Here is what I found for **write the tests**")
    expect(report).toContain("## Sim Claude (claude): finished"); expect(report).toContain("Here is what I found for **check the docs**")
    expect(report).toContain("not checked by anyone")
    expect(t.answers(lead).at(-1)).toContain("2 reports came back (Sim Codex finished, Sim Claude finished)")
    // each helper was told what it is and got only its own task
    const brief = t.lab.session(kids.find(k => k.provider === "codex")!.id)!.items.find(i => i.kind === "user") as { text: string; source: string; from?: string }
    expect(brief.source).toBe("collab"); expect(brief.from).toBe("Sim Claude")
    expect(brief.text).toContain("You are helping another agent inside Rogue Scientist"); expect(brief.text).toEndWith("Task:\nwrite the tests"); expect(brief.text).not.toContain("check the docs")
    expect(lead.pending).toEqual([])
  })

  test("in a conversation that allows everything the helpers start without anyone being asked, and each one allows everything too", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.start('delegate @codex "edit the cache module" @claude "check the docs"')
    await t.reported(lead)
    expect(lead.pending).toEqual([]); expect(t.lab.attention.filter(a => a.kind === "permission")).toEqual([])
    const kids = t.children(lead)
    expect(kids.map(k => k.provider).sort()).toEqual(["claude", "codex"])
    // the helper that edits was not asked either: its edit went through
    const editor = t.lab.session(kids.find(k => k.provider === "codex")!.id)!
    expect(editor.permissionMode).toBe("allow-all"); expect(editor.items.find(i => i.kind === "tool" && i.toolKind === "edit")).toMatchObject({ status: "ok" })
    expect(t.store.events({ sessionId: lead.record.id, type: "permission.auto" }).map(e => e.summary)).toEqual([expect.stringContaining("Allowed, this conversation allows everything")])
  })

  test("helpers whose tasks begin alike are titled by where their tasks differ", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.start('delegate @codex "Try one idea of your own in the early-word area" @claude "Try one idea of your own in the word-ending area"')
    await t.reported(lead)
    expect(t.children(lead).map(k => k.title).sort()).toEqual(["↳ … early-word area", "↳ … word-ending area"])
    // tasks that differ from their first words keep their own first line
    const other = t.start('delegate @codex "write the tests" @claude "check the docs"')
    await t.reported(other)
    expect(t.children(other).map(k => k.title).sort()).toEqual(["↳ check the docs", "↳ write the tests"])
  })

  test("denying starts nothing and sends nothing to the agent", async () => {
    const t = await setup()
    const lead = t.start('delegate @codex "write the tests"')
    await t.asked(lead)
    expect(lead.pending[0]!.title).toBe("Bring in Sim Codex: write the tests")
    await t.answer(lead, "deny")
    await settle(120)
    expect(t.children(lead)).toEqual([]); expect(t.reports(lead)).toEqual([]); expect(t.helpers.active(lead.record.id)).toBeUndefined()
    expect(lead.record.status).toBe("idle"); expect(lead.pending).toEqual([])
    expect(t.notices(lead).join("\n")).toContain("You declined the request for help")
    expect(t.lab.openAttention().filter(a => a.kind === "permission")).toEqual([])
  })

  test("always allow covers this conversation only", async () => {
    const t = await setup()
    const lead = t.start('delegate @codex "first task"')
    await t.asked(lead)
    await t.answer(lead, "always")
    await t.reported(lead)
    void t.lab.send(lead.record.id, 'delegate @codex "second task"')
    await until(() => t.children(lead).length === 2, 8000) // started without asking again
    expect(lead.pending).toEqual([])
    await until(() => t.reports(lead).length === 2 && t.idle(lead), 10_000)
    const other = t.start('delegate @codex "someone else"')
    await t.asked(other) // a different conversation is asked again
    expect(t.children(other)).toEqual([])
  })

  test("stopping from the asking conversation stops every helper and sends nothing back", async () => {
    const t = await setup()
    const lead = t.start('delegate @codex "slow one" @claude "slow two"')
    await t.asked(lead)
    await t.answer(lead, "allow")
    await until(() => t.helpers.running(lead.record.id).length === 2 && t.children(lead).every(k => t.lab.session(k.id)!.record.status === "working"))
    await t.helpers.stop(lead.record.id)
    await until(() => !t.helpers.active(lead.record.id), 8000)
    for (const k of t.children(lead)) {
      const helper = t.lab.session(k.id)!
      expect(helper.record.status).toBe("idle")
      expect(t.answers(helper).join(" ")).not.toContain("step 400 of the slow task") // stopped, not left to run out
    }
    expect(t.reports(lead)).toEqual([]); expect(lead.record.status).toBe("idle")
    expect(t.notices(lead).join("\n")).toContain("You stopped the agents this conversation asked for")
    await settle(150)
    expect(t.reports(lead)).toEqual([]) // and nothing arrives late
  })

  test("stopping the paths ends the goal the conversation was kept at, so nothing sends it on after", async () => {
    const t = await setup()
    const was = keeping.keeper, keeper = new Keeper(t.lab, 20, 60)
    keeping.keeper = keeper
    try {
      const lead = t.start('delegate @codex "slow one" @claude "slow two"')
      await t.asked(lead)
      await t.answer(lead, "allow")
      await until(() => t.helpers.running(lead.record.id).length === 2)
      keeper.start(lead.record.id, { minutes: 50, turns: 50 })
      expect(kept.has(lead.record.id)).toBe(true)
      const sentOn = () => lead.items.filter(i => i.kind === "user" && i.text.includes(KEEP_OPENING)).length
      await t.helpers.stop(lead.record.id)
      // the same stop key that ends the goal when it stops a turn ends it here too
      expect(kept.has(lead.record.id)).toBe(false)
      await until(() => !t.helpers.active(lead.record.id), 8000)
      const said = t.notices(lead).join("\n")
      expect(said).toMatch(/Rogue Scientist no longer keeps this agent working: you stopped its research paths\. It was asked to go on/)
      expect(said).toContain("You stopped the agents this conversation asked for. Nothing was sent back; reply to tell the agent how to go on.")
      const n = sentOn()
      await settle(400)
      expect(sentOn()).toBe(n) // and it waits for the person's word, as it was said
      expect(lead.record.status).toBe("idle")
    } finally { keeper.dispose(); keeping.keeper = was }
  })

  test("stopping one helper in its own pane lets the other finish; the agent is told which was stopped", async () => {
    const t = await setup()
    const lead = t.start('delegate @codex "slow one" @claude "quick summary"')
    await t.asked(lead)
    await t.answer(lead, "allow")
    await until(() => t.children(lead).length === 2)
    const slow = t.children(lead).find(k => k.provider === "codex")!
    await until(() => t.lab.session(slow.id)!.record.status === "working")
    await t.lab.cancel(slow.id)
    await t.reported(lead)
    const report = t.reports(lead)[0]!
    expect(report).toContain("## Sim Codex (codex): stopped by the person before it finished")
    expect(report).toContain("## Sim Claude (claude): finished"); expect(report).toContain("Here is what I found for **quick summary**")
    expect(t.answers(lead).at(-1)).toContain("Sim Codex stopped, Sim Claude finished")
  })

  test("one helper failing does not take the other with it", async () => {
    const t = await setup({ limits: { max_retries: 0 } as Config["limits"] })
    const lead = t.start('delegate @codex "this will fail" @claude "quick summary"')
    await t.asked(lead)
    await t.answer(lead, "allow")
    await t.reported(lead)
    const report = t.reports(lead)[0]!
    expect(report).toContain("## Sim Codex (codex): failed: Simulated provider failure"); expect(report).toContain("## Sim Claude (claude): finished")
    expect(t.lab.openAttention().some(a => a.kind === "failed")).toBe(true) // and the failure is in the inbox like any other
  })

  test("a helper may bring in a helper of its own, which may not; the person is asked in their own conversation", async () => {
    const t = await setup()
    const lead = t.start(`delegate @codex "delegate @claude 'do even more'"`)
    await t.asked(lead)
    await t.answer(lead, "allow")
    // the helper asks in its turn: that is put to the person where they read, not in the helper's conversation
    await t.asked(lead)
    const [kid] = t.children(lead)
    const helper = t.lab.session(kid!.id)!
    expect(helper.pending).toEqual([]); expect(lead.pending.find(p => p.tool === HELPER_TOOL)!.title).toStartWith("Sim Codex, a sub agent here, asks: Bring in ")
    await t.answer(lead, "allow")
    await t.reported(lead)
    const [grand] = t.children(helper)
    expect(grand).toBeDefined(); expect(t.children(t.lab.session(grand!.id)!)).toEqual([]) // the tree ends there
    expect(t.lab.recentSessions(100)).toHaveLength(3)
    // what goes back to the asking agent is what the helper said after its own helper had reported to it
    expect(t.reports(helper).some(r => r.startsWith("The agent you asked for has finished."))).toBe(true)
    expect(t.reports(lead).at(-1)).toContain(t.answers(helper).at(-1)!.trim().slice(0, 40))
    // the helper's helper was told that it cannot ask, and the helper was not
    const briefOf = (id: string) => (t.lab.session(id)!.items.find(i => i.kind === "user") as { text: string }).text
    expect(briefOf(grand!.id)).toContain("You are not able to bring in further agents."); expect(briefOf(kid!.id)).not.toContain("You are not able to bring in further agents.")
  })

  test("a research path has a name and a time: both are said to its sub agent, and Rogue Scientist ends it at its time", async () => {
    expect(parseDelegates('<roguescientist-delegate agent="codex" model="sim-2" path="Contact LP!" minutes="15">Try it.</roguescientist-delegate>')).toEqual([{ agent: "codex", model: "sim-2", task: "Try it.", path: "contact-lp", minutes: 15 }])
    expect(parseDelegates('<roguescientist-delegate agent="codex" minutes="soon">Try it.</roguescientist-delegate>')).toEqual([{ agent: "codex", model: undefined, task: "Try it." }])
    // an effort of its own for one path, as the person asked a lead for it (2026-12-08); a word that is no level is left out
    expect(parseDelegates('<roguescientist-delegate agent="claude-cli" model="fable" effort="XHigh" path="deep">Try it.</roguescientist-delegate>')).toEqual([{ agent: "claude-cli", model: "fable", task: "Try it.", path: "deep", minutes: PATH_MINUTES, effort: "xhigh" }])
    // every path has its time: the hour where none is named, and never more than the hour (the person, 2026-12-09)
    expect(PATH_MINUTES).toBe(60)
    expect(parseDelegates('<roguescientist-delegate agent="codex" path="long" minutes="240">Try it.</roguescientist-delegate>')[0]!.minutes).toBe(60)
    expect(parseDelegates('<roguescientist-delegate agent="codex" path="short" minutes="59">Try it.</roguescientist-delegate>')[0]!.minutes).toBe(59)
    expect(ORCHESTRATE).toContain("Each path has 60 minutes at most. A shorter budget is optional.")
    expect(parseDelegates('<roguescientist-delegate agent="codex" effort="very hard">Try it.</roguescientist-delegate>')).toEqual([{ agent: "codex", model: undefined, task: "Try it." }])
    expect(ORCHESTRATE).toContain('For Codex or Claude, effort can be low, medium, high, xhigh or max.')
    // what begins a turn of the one that leads is said as the code does it: the report a path ends with, never what
    // it reports while it goes on working, which is read with roguescientist paths (an outside review, 2026-12-15)
    expect(ORCHESTRATE).toContain("Intermediate reports stay in the record without starting a turn. Its final report reaches you when it ends.")
    expect(ORCHESTRATE).not.toContain("comes to you when it is written")
    expect(pathOf("↳ contact-lp · Try the linear program")).toBe("contact-lp"); expect(pathOf("↳ Try the linear program")).toBeUndefined()
    expect(ORCHESTRATE).toContain('path="short-name" minutes="N"'); expect(ORCHESTRATE).toContain("Each model is yours to choose, including different models from one provider."); expect(ORCHESTRATE).not.toMatch(/light, fast model|heavy one/)
    const t = await setup()
    t.helpers.machine = () => "This Mac now: 3% of its 15 processor cores busy, 16.9 of 24.0 GB memory in use, no job running here."
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead" })
    await t.helpers.askSelected(lead.record.id, { agent: "codex", task: "say hello", path: "anneal", minutes: 15 })
    await t.reported(lead)
    const [kid] = t.children(lead)
    expect(kid!.title).toBe("↳ anneal · say hello")
    const brief = (t.lab.session(kid!.id)!.items.find(i => i.kind === "user") as { text: string }).text
    expect(brief).toContain("Models often make the same first guess"); expect(brief).toContain("countering it is yours")
    expect(brief).toContain('## Research path anneal'); expect(brief).toContain('roguescientist score add --path anneal --note "what changed" for every attempt')
    expect(brief).not.toContain("roguescientist goal")
    expect(brief).toContain("This Mac now: 3% of its 15 processor cores busy"); expect(brief).toContain("You have about 15 minutes: Rogue Scientist ends your work then")
    expect(brief.endsWith("\n\nTask:\nsay hello")).toBe(true)
    // what a sub agent could not know: whose session a scored trial names, and that its first reply without a tool ends its work
    expect(brief).toContain(`"session" is "${lead.record.id}" (the conversation that leads this research) and "helpers" is ["${kid!.id}"] (you).`)
    expect(brief).toContain("The first reply without tools ends it.")
    // it hears its task and nothing after it: its reply is its report, and Rogue Scientist does not ask whether it meant it
    const told = t.lab.session(kid!.id)!.items.filter(i => i.kind === "user").map(i => (i as { text: string }).text)
    expect(told).toHaveLength(1)
  })
  test("a path ended at the end of its time is said in the activity log to be stopped by Rogue Scientist, not by the person", async () => {
    // in a run on soil photos (2026-12-16) a path's hour ended it, and the log said the person had asked for the stop
    const t = await setup()
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead" })
    await t.helpers.askSelected(lead.record.id, { agent: "codex", task: "slow work", path: "brief", minutes: 0.001 })
    const kid = () => t.children(lead)[0]
    await until(() => !!kid() && t.store.events({ sessionId: kid()!.id, type: "cancel.requested" }).length > 0, 6000)
    expect(t.store.events({ sessionId: kid()!.id, type: "cancel.requested" }).map(e => [e.source, e.summary])).toEqual([["roguescientist", "Rogue Scientist stopped the turn"]])
    expect(t.store.events({ type: "cancel.requested" }).filter(e => e.source === "user")).toEqual([])
    // and its end is written where a compute command reads it, so that one it left running starts no job for it
    await until(() => t.store.get<PathOver | null>(pathOverKey(kid()!.id), null) !== null, 6000)
    expect(t.store.get<PathOver | null>(pathOverKey(kid()!.id), null)).toEqual({ at: expect.any(Number), why: "Rogue Scientist ended it after the 0.001 minutes its task gave it" })
  })

  test("Rogue Scientist says nothing to the one that leads or to its paths beyond the task and the report, and holds the order at the request", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const besides: string[] = []
    t.helpers.beside = id => besides.push(id)
    const lead = t.start('delegate @codex#anneal "say hello" @claude#tilt "say hello too"')
    await t.reported(lead)
    // That its paths started asks nothing of the one that leads where the request left nothing unused: no turn of it
    // begins for that, and it is said with the next thing that does (26 such turns in a live run, 2026-12-09)
    expect(besides).toEqual([])
    const told = t.reports(lead)
    // the report of the path that ended first came when it ended, while the other was at work; the round's report does not say it again
    expect(told).toHaveLength(2)
    expect(told[0]).toMatch(/^Path "(anneal|tilt)" \(.+\) has ended, 1 other path is still at work\. It worked for [\dhms ]+ of its 60 minutes\. It wrote no row of its own in the score file\. Its compute \(local:4 kaggle\) is not in use\. Its report, as it wrote it and not checked by anyone:\n\n/)
    // which models have no path is said to nobody of itself: read with every end of a path, it was answered with a new path
    expect(told.join(" ")).not.toMatch(/has no path now|with no path/)
    expect(told[1]).toStartWith("The agents you asked for have finished."); expect(told[1]).toContain("You were given its report when it ended.")
    expect(told.join(" ")).not.toContain("Standing idle")
    for (const kid of t.children(lead)) expect(t.lab.session(kid.id)!.items.filter(i => i.kind === "user")).toHaveLength(1)
    // a request that comes before the steps it needs is not started, and what comes back names what is missing, as an error does
    t.helpers.gate = () => ['the goal ("goal" in the brief)', "a baseline (no attempt is in the score file yet)"]
    const early = t.start('delegate @codex#grow "say hello"')
    await until(() => t.reports(early).length > 0 && t.idle(early), 6000)
    expect(t.children(early)).toHaveLength(0)
    expect(t.reports(early)[0]).toBe('Rogue Scientist: the sub agents were not started. Missing before research paths can start: the goal ("goal" in the brief) and a baseline (no attempt is in the score file yet).')
    expect(t.notices(early).join(" ")).toContain("The agent asked for sub agents before the work was ready for them.")
    // Compute is the compute manager's to give: a path asked for with none named starts with no machine, and is told
    // whom to ask. Compute that was named and cannot be read still holds the request back.
    t.helpers.gate = () => []
    t.helpers.machine = () => "MACHINE FACTS Standing idle: This Mac has about 14 of its 15 processor cores free."
    // in the Laboratory, where a compute manager gives the machines
    const bare = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    void t.lab.send(bare.record.id, 'delegate @codex#grow!none "say hello"')
    await until(() => t.children(bare).length === 1, 6000)
    const grown = t.children(bare)[0]!
    expect(shareOf(t.lab.store, grown.id)).toMatchObject({ owner: grown.id, share: { path: "grow", machines: [] } })
    const grownTask = (t.lab.session(grown.id)!.items.find(i => i.kind === "user") as { text: string }).text
    // no machine at the start: it says what it has ready to run when it has it (compute/share.ts)
    expect(grownTask).toContain('You hold no machine at the start. A compute manager, another agent, gives machines to work that is ready to run: when a program is written and has run on a small case, say what is to run, roguescientist compute ask "what runs, how many at the same time, for about how long". It answers in seconds, for that piece of work and its length, and the next piece is asked for the same way. In an earlier run a path asked first, was given 14 cores, and wrote its program for 5 minutes while they stood unused. Programs you start in your own shell use this computer\'s cores as jobs do, so they are asked for too. No more of your jobs run on this computer at once than the cores you were given. While you write or read code, a longer run of your best program can go on beside it, and is asked for the same way: in the last runs this computer stood about half unused while every path was writing or reading code. roguescientist compute mine says what you hold.')
    expect(grownTask).not.toContain("keep it busy")
    // what stands free is not said beside it: a path that read "about 14 of its 15 processor cores free" there started
    // 14 programs in its own shell and asked nobody (a fresh live run, 2026-12-18)
    expect(grownTask).toContain("Programs you start in your own shell use this computer's cores as jobs do, so they are asked for too.")
    expect(grownTask).not.toContain("MACHINE FACTS")
    // its reports reach the one that leads, which reads nothing of machines: two reports said "hold no machines" and
    // "no machine since 00:26"; and a path stopped its programs with pkill NAME beside paths with programs of that name (r13)
    expect(grownTask).toContain("Leave machines out of a report: they are the compute manager's to give, and the one that leads reads nothing of them. What you need to run is asked of the manager.")
    expect(grownTask).toContain("Stop a program you started by its process id, never by name: other paths run programs of the same names.")
    const heldBack = (t.helpers as unknown as { held(lead: unknown, asks: unknown[]): string[] }).held(bare, [{ agent: "codex", path: "moonshot", task: "find what limits it", compute: "moon" }])
    expect(heldBack.join(" ")).toContain('"moonshot": "moon" names no machine')
    // outside the Laboratory no manager gives the machines: the one that leads names each path's compute, as before, and
    // a path started with none named was told of a compute manager that was not there (2026-12-18)
    const general = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead" })
    const unnamed = (t.helpers as unknown as { held(lead: unknown, asks: unknown[]): string[] }).held(t.lab.session(general.record.id), [{ agent: "codex", path: "sweep", task: "measure the sweep" }])
    expect(unnamed.join(" ")).toContain('the compute each path may use, on its request as compute="..."')
    expect(unnamed.join(" ")).toContain('"sweep": none was given')
    // in the Laboratory, where the manager gives them, none named is the usual request
    expect((t.helpers as unknown as { held(lead: unknown, asks: unknown[]): string[] }).held(t.lab.session(bare.record.id), [{ agent: "codex", path: "sweep", task: "measure the sweep" }])).toEqual([])
    const named = t.start('delegate @codex#sweep "measure the sweep"')
    await until(() => t.children(named).length === 1, 6000)
    const namedTask = (t.lab.session(t.children(named)[0]!.id)!.items.find(i => i.kind === "user") as { text: string }).text
    expect(namedTask).toContain('Yours for this path: this computer (4 cores), Kaggle. Run only there.')
    expect(namedTask).toContain("asks the one that leads this work for other or more.")
    expect(namedTask).not.toContain("compute manager")
    expect(namedTask).not.toContain("Leave machines out of a report")
    expect(namedTask).toContain("never by name")
    expect(namedTask).toContain("MACHINE FACTS")
    // a task of one word is no task, since a path sees nothing of the conversation that asked (a live run, 2026-12-16:
    // four paths started on the task "TASK_PLACEHOLDER")
    const word = t.start('delegate @codex#grow "TASK_PLACEHOLDER"')
    await until(() => t.reports(word).length > 0 && t.idle(word), 6000)
    expect(t.children(word)).toHaveLength(0)
    expect(t.reports(word)[0]).toBe('Rogue Scientist: the sub agents were not started. Missing before research paths can start: a task for "grow": it was given one word ("TASK_PLACEHOLDER"), and a path sees nothing of this conversation, so its task is all it is told.')
    const kid = t.children(lead)[0]!
    expect(shareOf(t.lab.store, kid.id)).toMatchObject({ owner: kid.id, share: { lead: lead.record.id, path: "anneal", machines: [{ id: "local", cores: 4 }, { id: "kaggle" }] } })
    expect(t.lab.session(kid.id)!.items.find(i => i.kind === "user")).toMatchObject({ text: expect.stringContaining("Yours for this path: this computer (4 cores), Kaggle.") })
    // a helper that is no research path is not held by the order
    t.helpers.gate = () => ["never asked for a plain helper"]
    // a helper that is no research path is not asked, and the one that asked for it waits as before
    const plain = t.start('delegate @codex "say hello"')
    await t.reported(plain)
    expect(t.reports(plain)).toHaveLength(1)
    expect(t.lab.session(t.children(plain)[0]!.id)!.items.filter(i => i.kind === "user")).toHaveLength(1)
  })

  test("a path that fails beside others is said at once, and the one that leads starts a further path beside those at work", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.start('delegate @codex#steady "slow work on the steady idea" @claude#broken "this will fail"')
    // a job the failed path started and left running is said with it
    t.helpers.jobsNow = () => t.children(lead).filter(c => c.title.startsWith("↳ broken")).map(c => ({ id: "job-left", sessionId: c.id, machine: "colab" }))
    // the failure of one path comes while the other is still at work, with the compute it leaves unused
    await until(() => t.reports(lead).some(r => r.startsWith('Path "broken"')), 8000)
    expect(t.reports(lead).find(r => r.startsWith('Path "broken"'))).toMatch(/^Path "broken" \(.+\) failed: .+ A job it started still runs: job-left on colab\. Beyond that, its compute \(local:4 kaggle\) is not in use\.\n\nKept until now, since nothing in it asked for you:\n- The 2 research paths you asked for have started: [^\n]+$/)
    expect(t.helpers.active(lead.record.id)?.helpers.filter(h => h.status === "running").map(h => h.path)).toEqual(["steady"])
    // a further path, asked for while that one runs, starts beside it and is part of the same round
    await until(() => t.idle(lead), 6000)
    void t.lab.send(lead.record.id, 'delegate @claude#instead "say hello"')
    await until(() => t.children(lead).length === 3, 8000)
    expect(t.helpers.active(lead.record.id)?.helpers.map(h => h.path)).toEqual(["steady", "broken", "instead"])
    expect(shareOf(t.lab.store, t.children(lead).find(c => c.title.startsWith("↳ instead"))!.id)?.share.path).toBe("instead")
    // one with the name of a path at work is not started, and the one that asked is told why
    await until(() => t.idle(lead), 6000)
    void t.lab.send(lead.record.id, 'delegate @claude#steady "say hello again"')
    await until(() => t.reports(lead).some(r => r.includes("at work already")), 8000)
    expect(t.children(lead)).toHaveLength(3)
    await t.helpers.stop(lead.record.id)
  }, 40_000)

  test("a path goes on past the number of tool calls of one turn, since its time is its limit, and an agent asked without a path ends there", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.start('delegate @codex#timed~5 "many steps of search" @claude#untimed "many steps of search"')
    await until(() => t.reports(lead).some(r => r.includes("have finished")), 10_000)
    const pathOf = (name: string) => t.children(lead).find(c => c.title.startsWith(`↳ ${name}`))!
    const timed = pathOf("timed"), untimed = pathOf("untimed")
    const said = (id: string) => t.lab.session(id)!.items.filter(i => i.kind === "user").map(i => (i as { text: string }).text)
    expect(said(timed.id)).toHaveLength(2)
    expect(said(timed.id)[1]).toBe("Your last turn reached the number of tool calls Rogue Scientist allows in one turn and ended there. Nothing is lost: go on from where you were.")
    // a path that names no time has the hour every path has, and goes on as well
    expect(said(untimed.id)).toHaveLength(2)
    const report = t.reports(lead).find(r => r.includes("have finished"))!
    expect(report).toMatch(/## Sim Codex \(codex\)[^\n]*: finished/)
    expect(report).toMatch(/## Sim Claude \(claude\)[^\n]*: finished/)
    expect(report).not.toContain("Stopped after 80 tool rounds")
    // an agent brought in without a path has no time of its own: the limit of one turn ends it
    const plain = t.start('delegate @codex "many steps of search"')
    await until(() => t.reports(plain).some(r => r.includes("failed: Stopped after 80 tool rounds (limits.max_tool_rounds).")), 10_000)
  }, 30_000)

  test("in the Laboratory a request starts as many paths as it names, several of them with the same agent", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    void t.lab.send(lead.record.id, 'delegate ' + Array.from({ length: 7 }, (_, i) => `@${i % 2 ? "claude" : "codex"}#idea-${i + 1} "slow work on idea ${i + 1}"`).join(" "))
    await until(() => t.children(lead).length === 7, 8000)
    // outside the Laboratory a request of the person's own chat starts four at most, as before
    const plain = t.start('delegate ' + Array.from({ length: 6 }, (_, i) => `@codex "slow task ${i + 1}"`).join(" "))
    await until(() => t.children(plain).length === 4, 8000)
    expect(t.helpers.active(lead.record.id)?.helpers.map(h => h.path)).toEqual(["idea-1", "idea-2", "idea-3", "idea-4", "idea-5", "idea-6", "idea-7"])
    await t.helpers.stop(lead.record.id); await t.helpers.stop(plain.record.id)
  }, 30_000)

  // Case F of the review of 2026-12-16: a path that goes on was told to write when it has learned something, and
  // two sentences later to "reply when it is done or your time is nearly up", with "When you are done, reply with
  // the result" after that. What each kind of task is told, as it is assembled.
  test("what a path that goes on is told does not ask it to hold its report until the end, and a task that ends with one reply keeps its words", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    const brief = (ask: Record<string, unknown>) => (t.helpers as unknown as { brief(lead: unknown, ask: unknown, id: string): string }).brief(lead, ask, "child-1")
    const path = { agent: "codex", task: "Find what limits accuracy on unseen households.", path: "amber", minutes: 60 }
    const once = "Report the result when done or nearly out of time."
    const done = "When you are done, reply with the result in a form the other agent can use directly."
    // a path while no goal is open ends with its one reply, and a helper with no path is a single task: as they were
    expect(brief(path)).toContain(once); expect(brief(path)).toContain(done)
    const helper = brief({ agent: "codex", task: "Review the split code for leaks." })
    expect(helper).toContain(done); expect(helper).not.toContain("research path")
    // a path of an open goal goes on after each report
    kept.set(lead.record.id, { since: Date.now(), until: Date.now() + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "the best held-out accuracy" })
    try {
      const going = brief(path)
      expect(going).toContain("Report new findings as you learn them. While the goal is open your path continues after reports. A turn that runs nothing can end it.")
      expect(going).toContain("Your first reply without tool requests ends this turn and records your report for Sim Claude.")
      for (const not of [once, done, "nothing you name there as a next step is done afterwards"]) expect(going).not.toContain(not)
      // its hour is still said, and that Rogue Scientist ends it then
      expect(going).toContain("You have about 60 minutes: Rogue Scientist ends your work then, so reply with where it stands before that.")
      // it is given the problem as its task and no method: the approach is its own, and what reads like its idea is its to judge
      expect(going).toContain("Choose your own approach within the task")
      expect(going).toContain("roguescientist ideas")
      expect(going).toContain("roguescientist compute batch")
      expect(going).toContain("roguescientist score add --path amber")
      expect(going).toContain("Distinguish a failed test from evidence against an idea.")
      expect(going).not.toContain("give each to a sub agent")
      expect(going.length).toBeLessThan(2800)
      expect(going).toContain("Whether yours is the same experiment or another is yours to judge.")
      expect(going).not.toContain("so that no two of you run the same experiment"); expect(going).not.toContain("take a different one")
      expect(going).toEndWith("\n\nTask:\nFind what limits accuracy on unseen households.")
      expect(going).not.toMatch(/[\u2013\u2014]/)
    } finally { kept.delete(lead.record.id) }
    // the one that leads: what it reads, that the judgement is its own, and no claim that a like idea is the same experiment
    expect(ORCHESTRATE).toContain("You decide what deserves further work. When evidence changes your understanding, update the brief with what changed and why")
    expect(ORCHESTRATE).toContain("A result can matter for the cases it explains even when its overall score is lower.")
    for (const not of ["so that no two run the same experiment", "do not run the same experiment twice", "is not started. The same holds while the best score stands still", "When the paths report, compare what they reached"]) expect(ORCHESTRATE).not.toContain(not)
    expect(ORCHESTRATE).toContain("Use delegate_paths when offered")
    expect(ORCHESTRATE).toContain("Start wide with fast, light models. Bring in stronger models when the evidence warrants it.")
    expect(ORCHESTRATE).toContain("Leave the approach to the path. Give it no score to beat.")
    // Nothing in it is an order about machines, and it names no command that allots them: those are the compute
    // manager's (COMPUTE_MANAGER). In a run of eight hours the one that led gave freed cores or unused GPU hours as
    // its reason for 10 of its 18 requests for paths (Santa 2026, 2026-12-18).
    for (const not of ["Keep all connected free machines working", "Only you allot shares", "what is unused", "compute allot", "compute shares", 'compute="MACHINES"', "asks for compute"]) expect(ORCHESTRATE).not.toContain(not)
    expect(ORCHESTRATE).toContain("A compute manager, another agent, gives machines to each piece of work a path has ready to run, when the path asks it.")
    // and it writes none into a task: in the first run with a manager it wrote "at most 6 cores" into 16 of 19 tasks,
    // and was invited to ("Where a question needs particular compute, say so in its task")
    expect(ORCHESTRATE).toContain("write no cores, machines or services into a task or into a file the paths read")
    expect(ORCHESTRATE).not.toContain("say so in its task")
    // and why a service named in a task misleads the path: it was written into every task after that (a live run)
    expect(ORCHESTRATE).toContain('"free Kaggle runs are available" into them, and a path holds no machine until the manager gives it one, so a job on Kaggle it was not given is refused.')
    // the manager gives machines to work that is ready, for its length, and is told of no path that only started
    for (const has of ["A path holds no machine until it has something ready to run.", "roguescientist compute allot PATH MACHINES --minutes N gives a path machines for one piece of work.", "When the time is over the machines are free again by themselves", "A turn of yours begins with what a path asks for", "Your next turn comes with the next ask and with nothing else, not when machines are free again"]) expect(COMPUTE_MANAGER("FORM", "REPLY", "NEEDS")).toContain(has)
    expect(COMPUTE_MANAGER("FORM", "REPLY", "NEEDS")).not.toMatch(/paths that started|a path that ended/)
    // what it did in a live run, said as a fact: it left 4 cores with a path that ran nothing on them twice (Santa, r13)
    expect(COMPUTE_MANAGER("FORM", "REPLY", "NEEDS")).toContain('In the last run you answered "no change" to a path that asked for 9 processes while another path had held 4 cores for 5 minutes and started nothing on them')
    for (const has of ["roguescientist compute now", "roguescientist compute shares", "roguescientist compute allot PATH MACHINES", "You start no path and change no task.", "## Known model drawbacks", "do not wait, sleep or look again inside a turn", "REPLY", "WHY is NEEDS.", "and no other word of yours"]) expect(COMPUTE_MANAGER("FORM", "REPLY", "NEEDS")).toContain(has)
    // the reason names the work: the first live replies gave the machines as the reason for the machines
    expect(NEED_FORM).toContain("It names the work and never the machines")
    expect(COMPUTE_MANAGER("FORM", "REPLY", "NEEDS")).not.toMatch(/—|should|best score|leaderboard|stands unused|what you changed and why/)
    // and what it needs to act is all still there: the request, the commands and the time
    for (const has of ['<roguescientist-delegate agent="ID" model="NAME" path="short-name" minutes="N">', "roguescientist path end NAME", "Read findings with roguescientist paths, roguescientist path NAME", 'roguescientist directions aside NAME "why"', 'Use from="NAME" for a path taking one up. Unknown names are refused.', 'roguescientist survey "what to look for"', 'roguescientist think AGENT "question"']) expect(ORCHESTRATE).toContain(has)
  })
  test("a path of an open goal goes on after each report until the one that leads ends it, and a path that ran nothing ends with its answer", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    kept.set(lead.record.id, { since: Date.now(), until: Date.now() + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "the lowest score" })
    try {
      writeFileSync(join(t.dir, "roguescientist-score.jsonl"), '{"score":24.1,"path":"another","note":"not its own"}\n')
      void t.lab.send(lead.record.id, 'delegate @codex#climb "summarise the module" @claude#words "a long answer"')
      // what Rogue Scientist has to say while the lead's turn runs comes as one message: read across them
      const all = () => t.reports(lead).join("\n\n")
      const climbId = () => t.children(lead).find(k => k.title.startsWith("↳ climb"))?.id
      // What it reports is kept in the record and sent to nobody: the one that leads is not woken to read it (the
      // person wanted nothing to go to the lead and the paths to explore by themselves, 2026-12-09)
      await until(() => !!climbId() && reportsOf(t.lab.store, climbId()!).length >= 2, 15_000)
      expect(all()).not.toContain('Path "climb" (Sim Codex) reported')
      const climb = t.children(lead).find(k => k.title.startsWith("↳ climb"))!
      // it was told so at its start, and asked each time in the same words, with what is left of its time
      const asked = t.lab.session(climb.id)!.items.filter(i => i.kind === "user").map(i => (i as { text: string }).text)
      expect(asked[0]).toContain("records your report for Sim Claude. Report new findings as you learn them. While the goal is open your path continues after reports.")
      expect(asked[1]).toStartWith("Your report is kept in the record for Sim Claude. No reply is expected. The goal is open. About 60 of your 60 minutes remain. What do you most want to know now?")
      expect(asked[1]).not.toContain("best score")
      // the path asked only for words ran nothing: it ended with its answer, and its end is said with what it did
      await until(() => all().includes('Path "words" (Sim Claude) has ended, 1 other path is still at work.'), 8000)
      expect(all()).toMatch(/Path "words" \(Sim Claude\) has ended, 1 other path is still at work\. It worked for [\dhms ]+ of its 60 minutes\. It wrote no row of its own in the score file\./)
      // the one that leads ends it (roguescientist path end): the turn it is in is its last
      t.lab.store.set(pathEndedKey(climb.id), { at: Date.now(), why: "does not pay" })
      await until(() => t.helpers.active(lead.record.id)?.helpers.find(h => h.path === "climb")?.status !== "running", 10_000)
      const n = reportsOf(t.lab.store, climb.id).length
      await settle(600)
      expect(reportsOf(t.lab.store, climb.id).length).toBe(n)
      // roguescientist paths: every path in a line, read from the record by another process
      const now = pathsNow(t.lab.store, lead.record.id, readScoreFile(t.dir))
      // (two paths of one request began in the same millisecond: either may be listed first)
      expect(now.map(p => p.path).sort()).toEqual(["climb", "words"])
      const mine = now.find(p => p.path === "climb")!
      expect(mine.minutes).toBe(60)
      expect(pathLine(mine)).toMatch(/^climb(?: \([^)]+\))?: not at work since \d\d:\d\d, after [\dhms ]+ \(ended: does not pay\)\. No row of its own is in the score file\. Reported \d+ times, last at \d\d:\d\d: \S/)
      expect(pathReports(mine, false).join("\n")).toMatch(/Report 1 of \d+, at \d\d:\d\d, how it begins \(roguescientist path climb all gives every report whole\):/)
    } finally { kept.delete(lead.record.id); await t.helpers.stop(lead.record.id) }
  }, 40_000)

  test("a path begins no further turn once the goal's time is up, also where no turn has ended yet to say so", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    kept.set(lead.record.id, { since: Date.now(), until: Date.now() + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "the lowest score" })
    try {
      void t.lab.send(lead.record.id, 'delegate @codex#climb "summarise the module"')
      const climb = () => t.children(lead).find(k => k.title.startsWith("↳ climb"))
      const turns = () => t.lab.session(climb()!.id)!.items.filter(i => i.kind === "user").length
      // the goal is open and the path goes on: it has been asked for its next idea at least once
      await until(() => !!climb() && reportsOf(t.lab.store, climb()!.id).length >= 1 && turns() >= 2, 15_000)
      // the goal's time runs out, and the goal is still kept: the turn of the one that leads that would end it has not ended
      kept.get(lead.record.id)!.until = Date.now() - 1
      await until(() => t.helpers.active(lead.record.id)?.helpers.find(h => h.path === "climb")?.status !== "running", 10_000)
      expect(kept.has(lead.record.id)).toBe(true)
      // the turn it was in was its last: it is asked nothing more
      const asked = turns()
      await settle(900)
      expect(turns()).toBe(asked)
    } finally { kept.delete(lead.record.id); await t.helpers.stop(lead.record.id) }
  }, 40_000)

  test("a research path at work when Rogue Scientist closes goes on at the next start, in its own conversation, for the minutes it had left; one the lead ended does not", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    const leadId = lead.record.id, end = Date.now() + 3_600_000
    kept.set(leadId, { since: Date.now(), until: end, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "the lowest score" })
    let again: Awaited<ReturnType<typeof makeLab>> | undefined, next: Helpers | undefined
    try {
      // what the keeper writes for the next start (board/keep.ts save)
      t.lab.store.set(`kept:${leadId}`, { since: Date.now(), until: end, asked: 1, still: 0, objective: "the lowest score" })
      void t.lab.send(leadId, 'delegate @codex#steady~30 "slow work on steady" @claude#done~30 "slow work on done"')
      const idOf = (path: string) => t.children(lead).find(k => k.title.startsWith(`↳ ${path}`))?.id
      await until(() => !!idOf("steady") && !!idOf("done") && t.lab.session(idOf("steady")!)?.record.status === "working" && t.lab.session(idOf("done")!)?.record.status === "working", 8000)
      const steady = idOf("steady")!, done = idOf("done")!
      // what each was asked is kept beside it, so that it can go on
      expect(t.lab.store.get<PathAsk | null>(pathAskKey(steady), null)).toMatchObject({ lead: leadId, ask: { agent: "codex", path: "steady", minutes: 30 }, minutes: 30 })
      // the one that leads ends "done" (roguescientist path end) while its turn is still running
      t.lab.store.set(pathEndedKey(done), { at: Date.now(), why: "does not pay" })
      // Rogue Scientist closes: the paths at work are written down as paused, and their record is not cleared
      const paused = Date.now()
      t.helpers.pause(paused)
      await t.lab.shutdown()
      await settle(100)
      expect(t.lab.store.get<unknown>(pathPausedKey(steady), null)).toEqual({ at: paused })
      expect(t.lab.store.get<PathAsk | null>(pathAskKey(steady), null)?.ask.path).toBe("steady")
      // twelve of its thirty minutes had gone by when it closed
      t.lab.store.set(pathAskKey(steady), { ...t.lab.store.get<PathAsk>(pathAskKey(steady), {} as PathAsk), started: paused - 12 * 60_000 })
      // opened again five minutes later, on the same home
      again = await makeLab({ permission_mode: "allow-all" }, [claude, codex], t.dir)
      next = new Helpers(again.lab)
      const opened = paused + 5 * 60_000
      const went = next.resume(opened)
      expect([...went]).toEqual([[leadId, ["steady"]]])
      // the one the lead ended does not go on, and nothing of it is kept to go on later
      expect(again.store.get(pathAskKey(done), null)).toBeNull()
      expect(again.store.get(pathPausedKey(done), null)).toBeNull()
      // the time closed is not counted: its clock starts again where it stood
      expect(again.store.get<unknown>(pathTimeKey(steady), null)).toEqual({ started: opened - 12 * 60_000, minutes: 30 })
      expect(again.store.get<unknown>(pathPausedKey(steady), null)).toBeNull()
      expect(next.active(leadId)?.helpers.map(h => [h.path, h.minutes, h.status])).toEqual([["steady", 18, "running"]])
      // it is told in its own conversation what happened and what is left
      const told = () => again!.lab.session(steady)?.items.filter(i => i.kind === "user" && i.source === "collab").map(i => (i as { text: string }).text) ?? []
      await until(() => told().some(x => x.startsWith("Rogue Scientist was closed from")), 6000)
      expect(told().at(-1)).toBe(`Rogue Scientist was closed from ${clockAt(paused)} to ${clockAt(opened)}, and your turn ended with it: a command that was running then may not have finished, so look at what is there before you go on. Your path goes on: about 18 of its 30 minutes are left, and the time Rogue Scientist was closed is not counted. No job you started runs now.`)
      // a second look finds it at work already, and starts nothing
      expect(next.resume(opened).size).toBe(0)
      // what the one that leads is told of the restart names it
      expect(restartNote({ plan: [], jobs: [], went: ["steady"] })).toContain("A research path of yours was at work when it closed, and goes on where it was, for the minutes it had left: steady.")
      // the goal is open, so it goes on after each report; once the one that leads ends it, its record of what it was
      // asked is cleared and it does not go on again
      again.store.set(pathEndedKey(steady), { at: Date.now(), why: "enough" })
      await until(() => next!.active(leadId)?.helpers[0]?.status !== "running", 15_000)
      expect(again.store.get(pathAskKey(steady), null)).toBeNull()
    } finally { kept.delete(leadId); await next?.stop(leadId); await again?.lab.shutdown() }
  }, 40_000)

  test("a path does not go on when its time was used up, the goal has ended, or the one that leads is gone", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    const leadId = lead.record.id, now = Date.now()
    const path = (name: string, started: number, of = leadId) => {
      const s = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: `↳ ${name} · work`, parentId: leadId, role: "helper" })
      t.lab.store.set(pathAskKey(s.record.id), { lead: of, ask: { agent: "codex", task: "work", path: name, minutes: 30 }, started, minutes: 30 } satisfies PathAsk)
      t.lab.store.set(pathPausedKey(s.record.id), { at: now - 60_000 })
      return s.record.id
    }
    try {
      t.lab.store.set(`kept:${leadId}`, { since: now, until: now + 3_600_000, asked: 1, still: 0, objective: "the lowest score" })
      const late = path("late", now - 31 * 60_000), open = path("open", now - 5 * 60_000), orphan = path("orphan", now - 60_000, "gone")
      // thirty of its thirty minutes had gone by: it does not go on; the one whose lead is gone neither
      expect([...t.helpers.resume(now)]).toEqual([[leadId, ["open"]]])
      for (const id of [late, orphan]) expect(t.lab.store.get(pathAskKey(id), null)).toBeNull()
      await t.helpers.stop(leadId)
      // the goal has ended: nothing goes on, and nothing is kept to go on later
      t.lab.store.set(`kept:${leadId}`, null)
      const after = path("after", now - 60_000)
      expect(t.helpers.resume(now).size).toBe(0)
      expect(t.lab.store.get(pathAskKey(after), null)).toBeNull()
      expect(open).toBeTruthy()
    } finally { await t.helpers.stop(leadId) }
  }, 30_000)

  test("a saved goal is open for its paths as it is for the keeper: a score reached meanwhile takes up neither, and a goal that waited still waits", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    const leadId = lead.record.id, now = Date.now(), key = `kept:${leadId}`
    const was = keeping.keeper, keeper = new Keeper(t.lab, 20, 60)
    keeping.keeper = keeper
    const sentOn = () => lead.items.filter(i => i.kind === "user" && i.text.includes(KEEP_OPENING)).length
    try {
      // the score the goal names was reached while Rogue Scientist was closed (an outside review, 2026-12-15: the
      // path was started again, and the keeper dropped the goal a moment later)
      writeFileSync(join(t.dir, "roguescientist-score.jsonl"), [{ score: 0.7, goal: "max" }, { score: 0.95 }].map(r => JSON.stringify(r)).join("\n") + "\n")
      const saved: KeptSaved = { since: now - 60_000, until: now + 3_600_000, asked: 1, still: 0, objective: "reach 0.9", target: { value: 0.9, way: "max" } }
      t.lab.store.set(key, saved)
      const path = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: "↳ done · work", parentId: leadId, role: "helper" }).record.id
      t.lab.store.set(pathAskKey(path), { lead: leadId, ask: { agent: "codex", task: "work", path: "done", minutes: 30 }, started: now - 5 * 60_000, minutes: 30 } satisfies PathAsk)
      t.lab.store.set(pathPausedKey(path), { at: now - 60_000 })
      expect(savedOpen(saved, t.dir, now)).toBe(false); expect(savedOpen({ ...saved, target: { value: 0.99, way: "max" } }, t.dir, now)).toBe(true)
      expect(t.helpers.resume(now).size).toBe(0); expect(t.lab.store.get(pathAskKey(path), null)).toBeNull()
      expect(keeper.restore(now)).toBe(0); expect(t.lab.store.get(key, null)).toBeNull(); expect(t.lab.session(path)!.record.status).not.toBe("working")
      // a goal that waited for the person when Rogue Scientist was closed is taken up waiting, and is not asked to go on
      t.lab.store.set(key, { since: now - 60_000, until: now + 3_600_000, asked: 1, still: 0, objective: "the best accuracy", waiting: "the name of the account" } satisfies KeptSaved)
      expect(keeper.restore(now)).toBe(1); expect(kept.get(leadId)).toMatchObject({ waiting: "the name of the account" })
      await settle(200)
      expect(sentOn()).toBe(0); expect(t.lab.store.get<KeptSaved | null>(key, null)).toMatchObject({ waiting: "the name of the account" })
    } finally { keeper.dispose(); keeping.keeper = was; kept.delete(leadId); await t.helpers.stop(leadId) }
  }, 30_000)

  test("the person's stop ends the literature survey too, and what it comes to afterwards begins no turn", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    const leadId = lead.record.id
    const told = () => lead.items.filter(i => i.kind === "user" && i.source === "collab").map(i => (i.kind === "user" ? i.text : ""))
    let ended = 0
    const ask = (task: string) => t.helpers.askSurvey(leadId, { agent: "codex", task }, "Sim Codex", 60_000, () => {}, () => { ended++; return "The literature survey has ended." })
    // A survey is a conversation of its own beside the paths. The stop did not reach it, and when it ended it woke
    // the one that leads after its goal had been ended (an outside review, 2026-12-15).
    expect(ask("slow survey of prior work")).toBeUndefined(); expect(t.helpers.surveys(leadId)).toBeTruthy()
    await t.helpers.stop(leadId)
    await until(() => !t.helpers.surveys(leadId), 8000)
    await settle(200)
    // its end is kept (the record of the project is written by what was handed in), and nothing is said to the one that leads
    expect(ended).toBe(1); expect(told()).toEqual([])
    // one that ends with no stop between is said to it, as before
    expect(ask("survey of prior work")).toBeUndefined()
    await until(() => told().length === 1, 8000)
    expect(told()[0]).toBe("The literature survey has ended.")
  }, 20_000)

  test("a goal that is reached ends what was at work for it: the paths, the survey and their jobs, said to the one that leads once", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    // The person's word (2026-12-15): in a run on Kaggle Titanic ten jobs of a path ran on with every conversation
    // idle, and two paths asked for in the lead's last reply worked on for minutes after the goal.
    let asked: string[] = []
    t.helpers.endJobs = async ids => { asked = ids; return 3 }
    const lead = t.start('delegate @codex#anneal "slow work on annealing" @claude#tilt "slow work on tilting"')
    await until(() => t.children(lead).filter(k => k.status === "working").length === 2, 8000)
    let surveyEnded = 0
    expect(t.helpers.askSurvey(lead.record.id, { agent: "codex", task: "slow survey of prior work" }, "Sim Codex", 60_000, () => {}, () => { surveyEnded++; return "The literature survey has ended." })).toBeUndefined()
    await t.helpers.endAtGoal(lead.record.id)
    await t.reported(lead)
    await until(() => !t.helpers.surveys(lead.record.id), 8000)
    // every sub agent is stopped in the middle of its work, not left to run out
    for (const kid of t.children(lead)) { expect(kid.status).not.toBe("working"); expect(t.answers(t.lab.session(kid.id)!).join(" ")).not.toContain("step 400 of the slow task") }
    // the jobs asked to be stopped are those of the two paths and the survey
    expect(asked).toHaveLength(3); expect(asked.slice(0, 2).sort()).toEqual(t.children(lead).filter(k => k.title.startsWith("\u21b3 anneal") || k.title.startsWith("\u21b3 tilt")).map(k => k.id).sort())
    expect(t.notices(lead)).toContain("The goal is reached: Rogue Scientist ended the 2 research paths at work and the literature survey and stopped the 3 jobs they had started and that had not ended. The jobs of the agent that leads are its own and were not stopped.")
    // the end of each begins no turn of its own: the report of the round says each, once, and the survey's end is kept and said to nobody
    const told = t.reports(lead)
    expect(told.filter(x => x.startsWith('Path "'))).toEqual([])
    const round = told.filter(x => x.startsWith("The goal is reached, and Rogue Scientist ended the agents you had asked for that were at work for it. How each stands:"))
    expect(round).toHaveLength(1)
    // each is said by its path and its model, with what it did, and not by its whole task under a heading like the others'
    expect(round[0]).toMatch(/## Path "anneal" \(Sim Codex, [\w.-]+\) was ended by Rogue Scientist because the goal is reached\. It worked for [\dhms ]+ of its 60 minutes\. It wrote no row of its own in the score file\. (?:It had written no report\.|What it had written, not checked by anyone:\n\nWorking)/)
    expect(round[0]).toMatch(/## Path "tilt" \(Sim Claude, [\w.-]+\) was ended by Rogue Scientist because the goal is reached\./)
    expect(round[0]).not.toContain("slow work on annealing"); expect(round[0]).not.toContain("(no reply)")
    expect(surveyEnded).toBe(1); expect(told.join(" ")).not.toContain("The literature survey has ended.")
    expect(told.join(" ")).not.toContain("\u2014")
  }, 30_000)

  test("paths asked for in the reply of the turn in which the goal was reached are not started, and that is said", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const late = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead" })
    let once = false
    t.lab.onReply.push(s => { if (s.record.id === late.record.id && !once) { once = true; void t.helpers.endAtGoal(late.record.id) } })
    void t.lab.send(late.record.id, 'delegate @codex#grow "say hello" @claude#lean "say hello too"')
    await t.reported(late)
    expect(once).toBe(true); expect(t.children(late)).toEqual([])
    expect(t.reports(late).at(-1)).toBe('Nothing of what you asked for was started.\n\nNot started, because the goal was reached in the turn that asked for them: "grow", "lean".')
    expect(t.notices(late).join(" ")).toContain('The agent asked for 2 sub agents ("grow" and "lean") in the reply of the turn in which the goal was reached. They were not started.')
    // what it asks for after it has been told is started as ever
    void t.lab.send(late.record.id, 'delegate @codex#grow "say hello"')
    await until(() => t.children(late).length === 1, 8000)
    await t.reported(late)
  }, 30_000)

  test("a goal that ends in another way ends them too, and the words say that it ended, not that it was reached", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    // the person's word, 2026-12-15
    t.helpers.endJobs = async () => 3
    const timed = t.start('delegate @codex#drift "slow work on drifting"')
    await until(() => t.children(timed).filter(k => k.status === "working").length === 1, 8000)
    await t.helpers.endAtGoal(timed.record.id, "ended")
    await t.reported(timed)
    expect(t.notices(timed)).toContain("The goal has ended: Rogue Scientist ended the research path at work and stopped the 3 jobs it had started and that had not ended. The jobs of the agent that leads are its own and were not stopped.")
    expect(t.reports(timed).at(-1)).toStartWith("The goal has ended, and Rogue Scientist ended the agents you had asked for that were at work for it. How each stands:")
    expect(t.reports(timed).at(-1)).toMatch(/## Path "drift" \(Sim Codex, [\w.-]+\) was ended by Rogue Scientist because the goal has ended\./)
  }, 30_000)

  test("where the person ended the goal, the sub agents end and nothing is sent to the one that leads: no turn of it begins", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    t.helpers.endJobs = async () => 3
    const own = t.start('delegate @codex#shore "slow work on the shore"')
    await until(() => t.children(own).filter(k => k.status === "working").length === 1, 8000)
    const before = t.reports(own).length
    await t.helpers.endAtGoal(own.record.id, "person")
    await until(() => !t.helpers.active(own.record.id) && t.children(own).every(k => k.status !== "working"), 8000)
    await settle(200)
    expect(t.reports(own)).toHaveLength(before); expect(t.idle(own)).toBe(true)
    expect(t.notices(own)).toContain("The goal has ended: Rogue Scientist ended the research path at work and stopped the 3 jobs it had started and that had not ended. The jobs of the agent that leads are its own and were not stopped. Nothing was sent to the agent; reply to tell it how to go on.")
  }, 30_000)

  test("the person's own stop of the paths ends the goal with them, and what was at work is ended once", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const asked: string[][] = []
    t.helpers.endJobs = async ids => { asked.push(ids); return 2 }
    const was = keeping.keeper, keeper = new Keeper(t.lab, 20, 60)
    keeping.keeper = keeper
    // as src/boot.ts wires the end of a goal to what was at work for it
    keeper.onEnded = (id, how) => { void t.helpers.endAtGoal(id, how) }
    const twice = t.start('delegate @codex#reef "slow work on the reef"')
    try {
      await until(() => t.children(twice).filter(k => k.status === "working").length === 1, 8000)
      expect(keeper.start(twice.record.id, { minutes: 10, turns: 50 }, Date.now(), { objective: "the lowest score", quiet: true })).toBeUndefined()
      expect(t.helpers.askSurvey(twice.record.id, { agent: "codex", task: "slow survey of prior work" }, "Sim Codex", 60_000, () => {}, () => "The literature survey has ended.")).toBeUndefined()
      await t.helpers.stop(twice.record.id)
      await until(() => !t.helpers.active(twice.record.id) && !t.helpers.surveys(twice.record.id), 8000)
      await settle(300)
      // the goal ended with the stop, and nothing was sent to the one that leads
      expect(kept.has(twice.record.id)).toBe(false); expect(t.reports(twice)).toEqual([])
      expect(t.notices(twice).filter(n => n.startsWith("Rogue Scientist no longer keeps this agent working: you stopped its research paths."))).toHaveLength(1)
      // the end of the goal ended nothing a second time: the survey was already being stopped by this very stop
      expect(t.notices(twice).filter(n => n.startsWith("The goal"))).toEqual([])
      // the jobs of what was stopped are stopped, once, as at every end of a goal (they ran on: the stop had ended
      // the path before the end of the goal looked for what was at work)
      expect(asked).toHaveLength(1); expect(asked[0]).toHaveLength(2); expect(asked[0]![0]).toBe(t.children(twice).find(k => k.title.startsWith("\u21b3 reef"))!.id)
      expect(t.notices(twice)).toContain("Rogue Scientist stopped the 2 jobs that the agents you stopped had started and that had not ended. The jobs of the agent that leads are its own and were not stopped.")
    } finally { keeper.dispose(); keeping.keeper = was; kept.delete(twice.record.id); await t.helpers.stop(twice.record.id) }
  }, 30_000)

  test("a path whose share of compute cannot be kept is not started, and the one that leads is told which and why", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    // the share of the first path cannot be written, every later one can
    const set = t.lab.store.set.bind(t.lab.store)
    let fails = 1
    t.lab.store.set = ((key: string, value: unknown) => { if (key.startsWith("compute:share:") && fails-- > 0) throw new Error("database is locked"); return set(key, value) }) as typeof t.lab.store.set
    const lead = t.start('delegate @codex#anneal "say hello" @claude#tilt "say hello too"')
    await t.reported(lead)
    // one path at work, never two: the one with no share kept has no conversation either
    expect(t.children(lead).map(k => k.title)).toEqual(["↳ tilt · say hello too"])
    const told = t.reports(lead).join("\n")
    expect(told).toContain('Not started, because Rogue Scientist could not keep its share of compute, and a path is not started with a share that is not kept: "anneal" (database is locked). Ask for it again.')
    expect(told).not.toContain("—")
    // where none of a request could be kept, the report says that nothing was started and no agent is said to have finished
    fails = 2
    const none = t.start('delegate @codex#grow "say hello" @claude#lean "say hello too"')
    await t.reported(none)
    expect(t.children(none)).toEqual([])
    const last = t.reports(none).at(-1)!
    expect(last).toStartWith("Nothing of what you asked for was started.")
    expect(last).toContain('"grow" (database is locked), "lean" (database is locked). Ask for them again.')
    expect(last).not.toContain("have finished")
    t.lab.store.set = set
  })

  test("a fresh mind is asked when the score has hardly moved: another family, the highest effort, nothing to run, and its one answer wakes the one that leads", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: "lead", space: "laboratory" })
    void t.lab.send(lead.record.id, "say hello to the squares")
    await until(() => t.idle(lead) && t.answers(lead).length > 0, 6000)
    const fact = "The best score has hardly moved for 8h 50m: it was 22.07733488 at 00:00 and is 22.07728985 now, after 14,262 attempts. roguescientist goal says how the goal stands."
    // who and what, from the record: the other family than the one that leads, at the highest effort (the person, 2026-12-09)
    const fresh = freshAsk(t.lab, lead, fact)!
    expect(fresh.ask.agent).toBe("claude"); expect(fresh.ask.effort).toBe("max"); expect(fresh.who).toBe("Sim Claude")
    expect(chooseFresh(t.lab, t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "other lead" }))!.provider.id).toBe("codex")
    expect(fresh.ask.task).toStartWith("A view from outside is wanted, and only that. You are asked to think: run no command, open no file, change nothing.")
    // how long is the record's to say, and the sentence before it says no length of its own: "for a long time" was
    // said of a plateau 11 minutes into a run (2026-12-16)
    expect(fresh.ask.task).toContain("Several agents work on the problem below. How its best score stands: The best score has hardly moved for 8h 50m: it was 22.07733488 at 00:00 and is 22.07728985 now, after 14,262 attempts.")
    expect(fresh.ask.task).not.toContain("for a long time")
    expect(freshTask(t.lab, lead, fact, true)).toContain("Several agents work on the problem below. How its best score stands: The best score has hardly moved for 8h 50m")
    expect(freshTask(t.lab, lead, fact, true)).not.toContain("for a long time")
    expect(fresh.ask.task).toContain("What the person first asked for, in their words: say hello to the squares")
    // it is given no score to beat, and is asked for an explanation that can be told apart: no count of approaches
    expect(fresh.ask.task).toContain("You were given selected notes of this work, not the work itself, and cannot run anything. Do not aim at a score. Which assumption or unanswered question could explain these results?")
    expect(fresh.ask.task).not.toContain("seen none"); expect(fresh.ask.task).not.toContain("three to five")
    expect(fresh.ask.task).not.toContain("roguescientist goal")
    expect(t.helpers.askFresh(lead.record.id, [fresh], fact, 60_000)).toBeUndefined()
    expect(t.helpers.askFresh(lead.record.id, [fresh], fact, 60_000)).toBe("a fresh mind is thinking already")
    // what it was given is said as it is: selected notes of the work, not nothing (a review of the research loop, 2026-12-15)
    expect(t.notices(lead).join(" ")).toContain("Rogue Scientist asked Sim Claude what could explain the results. It was given selected notes of this work and can run nothing.")
    await until(() => t.reports(lead).some(r => r.includes("It was given selected notes of this work")), 8000)
    const told = t.reports(lead).find(r => r.includes("It was given selected notes of this work"))!
    expect(told).toStartWith(`${fact}\n\nRogue Scientist asked Sim Claude what could explain the results. It was given selected notes of this work and ran nothing: it only thought. What it says, as it wrote it and not checked by anyone:\n\n`)
    const kid = t.children(lead).find(k => k.title.startsWith("↳ fresh-mind"))!
    expect(kid.provider).toBe("claude")
    expect(t.lab.session(kid.id)!.permissionMode).toBe("read-only")
    // an agent whose service said its limit is reached is not asked: with none of another family, nobody is
    t.lab.limits.set("claude", { provider: "claude", at: Date.now(), reached: "weekly", windows: [{ label: "weekly", usedPercent: 100, resetsAt: Date.now() + 3_600_000 }] } as never)
    expect(freshAsk(t.lab, lead, fact)).toBeUndefined()
    // Nor is it asked to check a claim: in the race of 2026-12-15 Codex, at its limit until January, was asked to
    // look at the record twice and gave no answer either time. The other model of the lead's family is taken instead.
    expect(chooseSecond(t.lab, lead)).toMatchObject({ provider: { id: "codex" }, same: true })
    // The service of the one that leads is held to a limit that names its time too: with every service at such a
    // limit nobody is asked, where the look at the record was asked of the lead's own all the same (an outside review, 2026-12-15).
    t.lab.limits.set("codex", { provider: "codex", at: Date.now(), reached: "weekly", windows: [{ label: "weekly", usedPercent: 100, resetsAt: Date.now() + 3_600_000 }] } as never)
    expect(chooseSecond(t.lab, lead)).toBeUndefined()
    // a limit that names no time is not held against the one that has just answered a turn
    t.lab.limits.set("codex", { provider: "codex", at: Date.now(), reached: "request limit", windows: [] } as never)
    expect(chooseSecond(t.lab, lead)).toMatchObject({ provider: { id: "codex" }, same: true })
    t.lab.limits.delete("codex")
    t.lab.limits.delete("claude")
    expect(chooseSecond(t.lab, lead)).toMatchObject({ provider: { id: "claude" }, same: false })
  }, 30_000)

  // The person, 2026-12-09, of three ways to keep the paths of a run from all asking alike: all three were to be built.
  // The views before the first paths became the judgement of the one that leads on 2026-12-15 (roguescientist think);
  // the view across fields stays in what a mind is asked at a plateau.
  test("the question at a plateau asks for the view across fields, in both its lengths", async () => {
    const t = await setup({ permission_mode: "allow-all" }, [claude, codex])
    const lead = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: "lead", space: "laboratory" })
    void t.lab.send(lead.record.id, "say hello to the squares")
    await until(() => t.idle(lead) && t.answers(lead).length > 0, 6000)
    const fact = "The best score has hardly moved for 8h 50m."
    expect(freshTask(t.lab, lead, fact)).toEndWith(`${CROSS} ${DIRECTION_FORM}`)
    expect(freshTask(t.lab, lead, fact, true)).toContain(`${CROSS} A few lines and no more`)
  }, 30_000)

  // The person, 2026-12-09, of their Grok sign-in: the model from Grok was to be used, as one more fresh mind
  test("with Grok signed in two fresh minds are asked at the same time, neither sees the other, and their answers wake the one that leads once", async () => {
    const grok: Provider = { ...simProvider, id: "grok-cli", name: "Grok via Grok Build", kind: "native", category: "native" }
    const t = await setup({ permission_mode: "allow-all" }, [claude, codex, grok])
    const lead = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: "lead", space: "laboratory" })
    void t.lab.send(lead.record.id, "say hello to the squares")
    await until(() => t.idle(lead) && t.answers(lead).length > 0, 6000)
    const fact = "The best score has hardly moved for 8h 50m: it was 22.07733488 at 00:00 and is 22.07728985 now, after 14,262 attempts. roguescientist goal says how the goal stands."
    // one of each family the person named, other than the family of the one that leads
    expect(chooseFreshAll(t.lab, lead).map(c => c.provider.id)).toEqual(["claude", "grok-cli"])
    expect(chooseFreshAll(t.lab, t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "other lead" })).map(c => c.provider.id)).toEqual(["codex", "grok-cli"])
    const asks = freshAsks(t.lab, lead, fact)
    expect(asks.map(a => a.who)).toEqual(["Sim Claude", "Grok via Grok Build"]); expect(asks[0]!.ask.task).toBe(asks[1]!.ask.task)
    expect(t.helpers.askFresh(lead.record.id, asks, fact, 60_000)).toBeUndefined()
    expect(t.notices(lead).join(" ")).toContain("Rogue Scientist asked Sim Claude and Grok via Grok Build what could explain the results. They were given selected notes of this work and can run nothing. They only think, each without the other")
    await until(() => t.reports(lead).some(r => r.includes("Each was given selected notes of this work")), 8000)
    const told = t.reports(lead).filter(r => r.includes("Each was given selected notes of this work"))
    expect(told.length).toBe(1)
    expect(told[0]).toStartWith(`${fact}\n\nRogue Scientist asked Sim Claude and Grok via Grok Build what could explain the results. Each was given selected notes of this work and not what the other says, and ran nothing: they only thought. What they say, as written and not checked by anyone:\n\nFrom Sim Claude:\n\n`)
    expect(told[0]).toContain("\n\nFrom Grok via Grok Build:\n\n")
    const kids = t.children(lead).filter(k => k.title.startsWith("↳ fresh-mind"))
    expect(kids.map(k => k.title.split(" · ")[0]).sort()).toEqual(["↳ fresh-mind-claude", "↳ fresh-mind-grok"])
    for (const k of kids) expect(t.lab.session(k.id)!.permissionMode).toBe("read-only")
    // A further round of the same plateau, an hour on: a few lines of each on its usual effort, and the question
    // says how each earlier answer began, so that the same direction is not given twice
    // when minds were last heard is when the last of them ended, not when it was asked: the hour to the next round
    // is for the paths started on what they said
    expect(lastThought(t.lab, lead.record.id)).toBe(Math.max(...kids.map(k => k.updatedAt)))
    expect(Math.max(...kids.map(k => k.updatedAt))).toBeGreaterThan(Math.max(...kids.map(k => k.createdAt)))
    expect(lastThought(t.lab, "nobody")).toBeUndefined()
    // nobody had been asked before that first round, and its question and what was said of it said nothing of earlier answers
    expect(asks.every(a => a.before === undefined)).toBe(true); expect(told[0]).not.toContain("was told how the answers of minds asked before began")
    const again = freshAsks(t.lab, lead, fact, true)
    expect(again.map(a => a.who)).toEqual(["Sim Claude", "Grok via Grok Build"]); expect(again.every(a => a.before === true)).toBe(true)
    for (const a of again) { expect(a.ask.effort).toBeUndefined(); expect(a.ask.task).toStartWith("A view from outside is wanted, and only that. You are asked to think: you have no tools here") }
    expect(again[0]!.ask.task).toContain("What minds from outside said when they were asked before, newest first, as each began:\n- fresh-mind-")
    expect(again[0]!.ask.task).toMatch(/\n- fresh-mind-claude: \S/); expect(again[0]!.ask.task).toMatch(/\n- fresh-mind-grok: \S/)
    expect(freshTask(t.lab, lead, fact)).toContain("What minds from outside said when they were asked before")
    // What Rogue Scientist says of such a round says that each was shown how earlier answers began, beside the notes of the work
    expect(t.helpers.askFresh(lead.record.id, again, fact, 60_000)).toBeUndefined()
    expect(t.notices(lead).at(-1)).toContain("what could explain the results. They were given selected notes of this work and can run nothing. Each was told how the answers of minds asked before began, a line each. They only think, each without the other")
    await until(() => t.reports(lead).some(r => r.includes("they only thought. Each was told how the answers of minds asked before began, a line each. What they say")), 8000)
    // A mind that Rogue Scientist ended at its time gave no answer, and the half that had come is not handed to the next as
    // what it said: the one that leads was told that none came
    const late = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "↳ fresh-mind-late · What has not been looked at", parentId: lead.record.id, role: "helper", permissionMode: "read-only", thinks: true })
    void t.lab.send(late.record.id, "slow think about the squares", { source: "collab", from: "Rogue Scientist" })
    await until(() => late.items.some(i => i.kind === "assistant" && i.text.trim().length > 0), 6000)
    await t.lab.cancel(late.record.id)
    await until(() => t.idle(late), 6000)
    expect(late.items.some(i => i.kind === "assistant" && i.text.trim().length > 0)).toBe(true)
    expect(freshTask(t.lab, lead, fact)).not.toContain("- fresh-mind-late:"); expect(freshTask(t.lab, lead, fact)).toContain("- fresh-mind-claude:")
    // with the limit of one of them reached, the other is asked alone
    t.lab.limits.set("claude", { provider: "claude", at: Date.now(), reached: "weekly", windows: [{ label: "weekly", usedPercent: 100, resetsAt: Date.now() + 3_600_000 }] } as never)
    expect(freshAsks(t.lab, lead, fact).map(a => a.who)).toEqual(["Grok via Grok Build"])
    // Grok is kept for the fresh mind (thinks_only in the settings): it is not among the agents a path can be given
    // to, and a request for one on it is told why
    expect(t.lab.thinksOnly("grok-cli")).toBe(true); expect(t.lab.pathChoices().map(p => p.id).sort()).toEqual(["claude", "codex"])
    const asker = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "asker" })
    kept.set(asker.record.id, { since: Date.now(), until: Date.now() + 60_000, turns: 5, asked: 1, still: 0, failed: 0, idle: 0, cut: 0 })
    try {
      void t.lab.send(asker.record.id, 'delegate @grok-cli "summarise"')
      await until(() => t.reports(asker).some(r => r.startsWith("Rogue Scientist: the helpers you asked for were not started")), 6000)
      expect(t.reports(asker).find(r => r.startsWith("Rogue Scientist: the helpers"))).toBe('Rogue Scientist: the helpers you asked for were not started, because "grok-cli" is not available here. "grok-cli" is kept by the person for the view from outside that Rogue Scientist asks for when the best score has hardly moved, and is given no path. Go on without them.')
    } finally { kept.delete(asker.record.id) }
  }, 40_000)

  // The person, 2026-12-09, of the services with a small free allowance: used only to run experiments like the
  // others, their diversity might not be fully used. The person then asked for the agents kept for thinking to be built.
  test("the agents kept for thinking are asked beside the fresh minds, with a short question and no tools, and none of them is a path", async () => {
    const opened: Array<{ provider: string; thinks?: boolean; instructions?: string }> = []
    const wrap = (p: Provider): Provider => ({ ...p, open: (o: OpenOptions) => { opened.push({ provider: p.id, thinks: o.thinks, instructions: o.instructions }); return simProvider.open(o) } })
    const grok = wrap({ ...simProvider, id: "grok-cli", name: "Grok via Grok Build", kind: "native", category: "native" })
    const groq = wrap({ ...simProvider, id: "groq", name: "Groq", kind: "native", category: "native" })
    const zai = wrap({ ...simProvider, id: "zai", name: "Z.ai", kind: "native", category: "native" })
    // a service that reaches many models marks the ones it is asked with (Hugging Face: the two dearest, of two makers)
    const hf: Provider = { ...wrap({ ...simProvider, id: "huggingface", name: "Hugging Face", kind: "native", category: "native" }), listModels: async () => [{ id: "maker-a/big", label: "big", default: true, thinks: true }, { id: "maker-a/small", label: "small" }, { id: "maker-b/large", label: "large", thinks: true }] }
    const t = await setup({ permission_mode: "allow-all" }, [wrap(claude), codex, grok, groq, zai, hf])
    await until(() => (t.lab.models.get("huggingface")?.length ?? 0) === 3, 6000)
    const lead = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: "lead", space: "laboratory" })
    void t.lab.send(lead.record.id, "say hello to the squares")
    await until(() => t.idle(lead) && t.answers(lead).length > 0, 6000)
    const fact = "The best score has hardly moved for 8h 50m: it was 22.07733488 at 00:00 and is 22.07728985 now, after 14,262 attempts. roguescientist goal says how the goal stands."
    // the strong ones of the other families first and in full, then every agent kept for thinking, in short
    expect(chooseFreshAll(t.lab, lead).map(c => [c.provider.id, !!c.short])).toEqual([["claude", false], ["grok-cli", false], ["groq", true], ["zai", true], ["huggingface", true], ["huggingface", true]])
    expect(t.lab.pathChoices().map(p => p.id).sort()).toEqual(["claude", "codex"])
    const asks = freshAsks(t.lab, lead, fact)
    expect(asks.map(a => a.who)).toEqual(["Sim Claude", "Grok via Grok Build", "Groq", "Z.ai", "Hugging Face (maker-a/big)", "Hugging Face (maker-b/large)"])
    expect(asks.slice(4).map(a => a.ask.model)).toEqual(["maker-a/big", "maker-b/large"]); expect(asks[4]!.ask.task).toBe(asks[2]!.ask.task)
    expect(asks[2]!.ask.task).toBe(asks[3]!.ask.task); expect(asks[2]!.ask.task).not.toBe(asks[0]!.ask.task)
    expect(asks[2]!.ask.task).toStartWith("A view from outside is wanted, and only that. You are asked to think: you have no tools here and need none.")
    expect(asks[2]!.ask.task).toContain("Name the assumption or unanswered question that could most explain these results")
    expect(asks[2]!.ask.task).toEndWith(`A few lines and no more: several models are asked this at the same time, and their answers are read together. ${DIRECTION_FORM}`)
    expect(asks[2]!.ask.task.length).toBeLessThan(asks[0]!.ask.task.length)
    expect(t.helpers.askFresh(lead.record.id, asks, fact, 60_000)).toBeUndefined()
    await until(() => t.reports(lead).some(r => r.includes("Each was given selected notes of this work")), 10_000)
    const told = t.reports(lead).filter(r => r.includes("Each was given selected notes of this work"))
    expect(told.length).toBe(1)
    for (const who of ["Sim Claude", "Grok via Grok Build", "Groq", "Z.ai", "Hugging Face (maker-a/big)", "Hugging Face (maker-b/large)"]) expect(told[0]).toContain(`\n\nFrom ${who}:\n\n`)
    // each of them only thinks: opened with no tools and none of the project's instructions
    const kids = t.children(lead).filter(k => k.title.startsWith("↳ fresh-mind"))
    expect(kids.map(k => k.title.split(" · ")[0]).sort()).toEqual(["↳ fresh-mind-claude", "↳ fresh-mind-grok", "↳ fresh-mind-groq", "↳ fresh-mind-hugging-face-big", "↳ fresh-mind-hugging-face-large", "↳ fresh-mind-z-ai"])
    const minds = opened.filter(o => o.thinks)
    expect(minds.map(o => o.provider).sort()).toEqual(["claude", "grok-cli", "groq", "huggingface", "huggingface", "zai"])
    for (const o of minds) expect(o.instructions).toBeUndefined()
    // and the next one asked is not told of them as paths that were taken
    // (they are named apart, where it says how each earlier answer began)
    const part = (text: string, start: string) => text.split("\n\n").filter(p => p.startsWith(start)).join("\n")
    for (const text of [freshTask(t.lab, lead, fact), freshTask(t.lab, lead, fact, true)]) {
      expect(part(text, "Every path that was taken") + part(text, "The paths that were taken")).not.toContain("fresh-mind")
      expect(part(text, "What minds from outside said when they were asked before")).toContain("\n- fresh-mind-")
    }
    // the one that leads is told who is kept for thinking, and how one of them is asked a question
    const catalog = (t.lab as unknown as { leadCatalog(s: LiveSession): string }).leadCatalog(lead)
    expect(catalog).toContain('Not on that list, and given no path: grok-cli (Grok via Grok Build), groq (Groq), zai (Z.ai), huggingface (Hugging Face), which the person keeps for thinking.')
    expect(catalog).toContain('roguescientist think AGENT "question" puts one question to one of them at any time and prints its answer.')
  }, 40_000)

  // A review of the research loop, 2026-12-15: a late answer is no new instruction. Asked for one goal, it is said only
  // while that goal is still the one kept: after the goal ended or the person set another, it stays in the record.
  test("a view from outside that comes after its goal ended, or after another goal was set, begins no turn", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: "lead", space: "laboratory" }), id = lead.record.id
    const goal = (since: number, objective: string) => kept.set(id, { since, until: Date.now() + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective })
    const ask = [{ ask: { agent: "claude", task: "slow think about the squares" }, who: "Sim Claude" }]
    const keptSaid = () => t.store.events({ sessionId: id, type: "fresh.kept" }).map(e => e.summary).sort()
    const heard = (fact: string) => t.reports(lead).filter(r => r.startsWith(fact))
    try {
      // the goal ends while the mind thinks
      goal(1, "the lowest score")
      expect(t.helpers.askFresh(id, ask, "FACT_ONE", 60_000)).toBeUndefined()
      kept.delete(id)
      await until(() => !t.helpers.thinks(id), 15_000)
      // the person sets another goal while it thinks
      goal(2, "the lowest score")
      expect(t.helpers.askFresh(id, ask, "FACT_TWO", 60_000)).toBeUndefined()
      goal(2, "the shortest program")
      await until(() => !t.helpers.thinks(id), 15_000)
      await settle(100)
      expect(heard("FACT_ONE")).toEqual([]); expect(heard("FACT_TWO")).toEqual([])
      expect(keptSaid()).toEqual(["The views from outside ended after the goal they were asked for had ended: said to nobody", "The views from outside ended after the goal they were asked for was replaced by another: said to nobody"])
      // the goal it was asked for goes on: its answer is said, once
      expect(t.helpers.askFresh(id, ask, "FACT_THREE", 60_000)).toBeUndefined()
      await until(() => heard("FACT_THREE").length === 1, 15_000)
      expect(heard("FACT_THREE")[0]).toContain("It was given selected notes of this work")
    } finally { kept.delete(id) }
  }, 60_000)

  test("answers said after a real gain ended the standstill they were asked about give the sentence as it stood when they were asked, and the gain", async () => {
    // answers were said under "has hardly moved ... is 0.8100558659 now" three minutes after a real gain to 0.8212 (a live run, 2026-12-16)
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: "lead", space: "laboratory" }), id = lead.record.id
    kept.set(id, { since: 1, until: Date.now() + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "the lowest score" })
    const asked: number[] = []
    const gain = 'Since then a real gain ended that standstill: path "w" wrote 0.8212 at 00:47 (row 5).'
    try {
      t.helpers.since = (_, at) => { asked.push(at); return gain }
      const before = Date.now()
      expect(t.helpers.askFresh(id, [{ ask: { agent: "claude", task: "think" }, who: "Sim Claude" }], "FACT_GAIN", 60_000)).toBeUndefined()
      await until(() => t.reports(lead).some(r => r.includes("FACT_GAIN")), 15_000)
      const told = t.reports(lead).find(r => r.includes("FACT_GAIN"))!
      expect(asked[0]).toBeGreaterThanOrEqual(before)
      const hhmm = new Date(asked[0]!).toTimeString().slice(0, 5)
      expect(told).toStartWith(`As it stood at ${hhmm}, when they were asked: FACT_GAIN ${gain}\n\nRogue Scientist asked Sim Claude what could explain the results.`)
      // with no gain since, the sentence is said as it was
      t.helpers.since = () => undefined
      await until(() => !t.helpers.thinks(id), 6000)
      expect(t.helpers.askFresh(id, [{ ask: { agent: "claude", task: "think" }, who: "Sim Claude" }], "FACT_STILL", 60_000)).toBeUndefined()
      await until(() => t.reports(lead).some(r => r.includes("FACT_STILL")), 15_000)
      expect(t.reports(lead).find(r => r.includes("FACT_STILL"))!).toStartWith("FACT_STILL\n\nRogue Scientist asked Sim Claude")
      // What the paths reported after the minds were asked is said with their answers: what was found is read when
      // they are asked, and in a live run (2026-12-16) the slowest of nine took eleven minutes, in which a path
      // reported three times and none of it was in what the one that led was told.
      const since: number[] = []
      t.helpers.reported = (_, at) => { since.push(at); return "REPORTS_SINCE" }
      await until(() => !t.helpers.thinks(id), 6000)
      const then = Date.now()
      expect(t.helpers.askFresh(id, [{ ask: { agent: "claude", task: "think" }, who: "Sim Claude" }], "FACT_LATER", 60_000)).toBeUndefined()
      await until(() => t.reports(lead).some(r => r.includes("FACT_LATER")), 15_000)
      const later = t.reports(lead).find(r => r.includes("FACT_LATER"))!
      expect(since.at(-1)).toBeGreaterThanOrEqual(then)
      expect(later).toEndWith(`What the paths of this goal reported since the question was put, at ${new Date(since.at(-1)!).toTimeString().slice(0, 5)}, which those asked did not have:\nREPORTS_SINCE`)
      expect(later.indexOf("Rogue Scientist asked Sim Claude")).toBeLessThan(later.indexOf("REPORTS_SINCE"))
      // and where nothing was reported since, nothing is added
      t.helpers.reported = () => ""
      await until(() => !t.helpers.thinks(id), 6000)
      expect(t.helpers.askFresh(id, [{ ask: { agent: "claude", task: "think" }, who: "Sim Claude" }], "FACT_NONE", 60_000)).toBeUndefined()
      await until(() => t.reports(lead).some(r => r.includes("FACT_NONE")), 15_000)
      expect(t.reports(lead).find(r => r.includes("FACT_NONE"))!).not.toContain("since the question was put")
    } finally { kept.delete(id); t.helpers.reported = undefined }
  }, 60_000)
  test("answers that come while the one that leads cannot take them are held: said once it can, kept where a gain ended the standstill or the time is up, and no other round is asked meanwhile", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: "lead", space: "laboratory" }), id = lead.record.id
    kept.set(id, { since: 1, until: Date.now() + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "the lowest score" })
    let can = false
    t.helpers.hears = () => can
    const ask = (task = "think about the squares") => [{ ask: { agent: "claude", task }, who: "Sim Claude" }]
    const heard = (fact: string) => t.reports(lead).filter(r => r.startsWith(fact))
    const logged = (type: string) => t.store.events({ sessionId: id, type }).map(e => e.summary)
    try {
      // it waits for the person (or a judge, or out a usage limit) when the answer comes: held, quietly, and counted as thinking
      expect(t.helpers.askFresh(id, ask(), "FACT_HELD", 60_000)).toBeUndefined()
      await until(() => t.helpers.holds(id), 15_000)
      await settle(100)
      expect(heard("FACT_HELD")).toEqual([])
      expect(t.helpers.thinks(id)).toBe(true)
      expect(t.helpers.askFresh(id, ask(), "FACT_AGAIN", 60_000)).toBe("what minds from outside said waits until the agent can take it")
      t.helpers.settle(id, false, () => true)
      expect(t.helpers.holds(id)).toBe(true)
      // once it can, and the best still stands as it did: said once
      can = true
      t.helpers.settle(id, true, () => true)
      await until(() => heard("FACT_HELD").length === 1, 6000)
      t.helpers.settle(id, true, () => true)
      await settle(100)
      expect(heard("FACT_HELD")).toHaveLength(1)
      expect(t.helpers.thinks(id)).toBe(false)
      expect(logged("fresh.said")).toHaveLength(1)
      // a real gain ended the standstill before it could take them: said to nobody
      can = false
      expect(t.helpers.askFresh(id, ask(), "FACT_STALE", 60_000)).toBeUndefined()
      await until(() => t.helpers.holds(id), 15_000)
      can = true
      t.helpers.settle(id, true, () => false)
      // the time of the goal is up while they are held: said to nobody, however it stands
      can = false
      expect(t.helpers.askFresh(id, ask(), "FACT_LATE", 60_000)).toBeUndefined()
      await until(() => t.helpers.holds(id), 15_000)
      kept.get(id)!.until = Date.now() - 1
      t.helpers.settle(id, false, () => true)
      // and where the mind failed and the time was up when that came back: no turn either
      kept.get(id)!.until = Date.now() + 3_600_000
      can = true
      expect(t.helpers.askFresh(id, ask("fail think about the squares"), "FACT_FAILED", 60_000)).toBeUndefined()
      kept.get(id)!.until = Date.now() - 1
      await until(() => !t.helpers.thinks(id), 15_000)
      await settle(100)
      for (const fact of ["FACT_STALE", "FACT_LATE", "FACT_FAILED", "FACT_AGAIN"]) expect(heard(fact)).toEqual([])
      expect(t.helpers.holds(id)).toBe(false)
      expect(logged("fresh.kept").sort()).toEqual([
        "The views from outside ended after the time of the goal they were asked for was up: said to nobody",
        "The views from outside that were held ended after the time of the goal they were asked for was up: said to nobody",
        "The views from outside that were held were not said: a real gain ended the standstill they were asked about before the agent could take them",
      ])
    } finally { kept.delete(id); t.helpers.hears = undefined }
  }, 60_000)

  test("what is kept for the one that leads until it is woken: the same sentence once, and of the same thing only the newest", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: "lead", space: "laboratory" })
    const unused = (min: number) => `Compute you gave out stands unused: "amber" has local:5 and has started no job in the ${min} min since it began.`
    const same = (kept: string) => kept.startsWith("Compute you gave out stands unused:")
    t.helpers.later(lead.record.id, unused(2), same); t.helpers.later(lead.record.id, "Another fact."); t.helpers.later(lead.record.id, "Another fact.")
    t.helpers.later(lead.record.id, unused(5), same)
    t.helpers.wake(lead.record.id, "A path has ended.")
    await until(() => t.reports(lead).some(r => r.startsWith("A path has ended.")), 6000)
    expect(t.reports(lead).find(r => r.startsWith("A path has ended."))).toBe(`A path has ended.\n\nKept until now, since nothing in it asked for you:\n- Another fact.\n- ${unused(5)}`)
  }, 20_000)

  test("a path that answers a request to go on in words only is told how a path ends, once, before it is ended", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    kept.set(lead.record.id, { since: Date.now(), until: Date.now() + 3_600_000, turns: 50, asked: 1, still: 0, failed: 0, idle: 0, cut: 0, objective: "the lowest score" })
    try {
      void t.lab.send(lead.record.id, 'delegate @codex#plans "summarise the module, then only announces" @claude#talk "summarise the module, then only talks"')
      const said = (path: string) => { const k = t.children(lead).find(c => c.title.startsWith(`↳ ${path}`)); return k ? t.lab.session(k.id)!.items.filter(i => i.kind === "user").map(i => (i as { text: string }).text) : [] }
      const nothing = "Your last turn ran nothing. If this one runs nothing as well, your path ends with your answer."
      // it only announced its next idea: told once, it ran it, and went on as before
      await until(() => said("plans").filter(x => x.startsWith("Your report is kept in the record")).length >= 2, 15_000)
      expect(said("plans").slice(1, 4)).toEqual([expect.stringMatching(/^Your report is kept in the record/), nothing, expect.stringMatching(/^Your report is kept in the record/)])
      // it answered in words again: the path ends there, and it was told only once
      await until(() => t.reports(lead).join("\n").includes('Path "talk" (Sim Claude) has ended'), 15_000)
      expect(said("talk").filter(x => x === nothing).length).toBe(1)
    } finally { kept.delete(lead.record.id); await t.helpers.stop(lead.record.id) }
  }, 40_000)

  test("a path on an agent whose usage limit is reached is not started, and the one that leads is told until when", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const now = Date.now()
    t.lab.limits.set("claude", { windows: [{ name: "requests", usedPercent: 100, resetsAt: now + 6 * 3_600_000 }], reached: "request limit", at: now })
    // a limit with no time to it is not held against an agent: it may have passed
    t.lab.limits.set("codex", { windows: [], reached: "request limit", at: now })
    // the one that leads is on the other agent: an agent that answers a turn begun after its limit was said is no longer held to it
    const lead = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: "lead", space: "laboratory" })
    void t.lab.send(lead.record.id, 'delegate @codex#one "slow work" @claude#two "slow work" @claude#three "slow work"')
    await until(() => t.reports(lead).some(r => r.startsWith("Rogue Scientist: 2 sub agents were not started, because the usage limit of the agent is reached.")), 8000)
    const told = t.reports(lead).find(r => r.startsWith("Rogue Scientist: 2 sub agents were not started"))!
    expect(told).toContain("Sim Claude: it said on ")
    expect(told).toContain('that a usage limit of its is reached (request limit), back ')
    expect(told).toContain('(asked for: "two" and "three")')
    expect(told).toEndWith("The other one was asked for as you wrote.")
    await until(() => t.children(lead).length === 1, 8000)
    expect(t.children(lead)[0]!.title).toStartWith("↳ one")
    await t.helpers.stop(lead.record.id)
  }, 30_000)

  test("a path whose turn Rogue Scientist stopped because the model gave nothing is asked once to go on, and is not ended as failed", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const speed = process.env.ROGUESCIENTIST_SIM_SPEED
    try {
      const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
      // Rogue Scientist looks for a quiet turn once a second (watchTurn in src/core/lab.ts), so it is sure to find one
      // only where nothing comes for the 0.6 s allowed and a second more. At a third of its pace the simulated search prints
      // a line every 3 s, and a look falls in every gap. At a line every 0.9 s a look fell in a gap only by how the
      // two clocks stood: on the slower computer of the checks none did in the 7 s of the search (2026-12-14).
      process.env.ROGUESCIENTIST_SIM_SPEED = "0.3"; t.lab.config.limits.max_quiet_minutes = 0.01
      void t.lab.send(lead.record.id, 'delegate @codex#stalls "search the folds"')
      await until(() => t.children(lead).length === 1, 8000)
      const path = t.children(lead)[0]!
      await until(() => t.lab.session(path.id)!.items.some(i => i.kind === "user" && (i as { text: string }).text.startsWith("Your last turn was stopped by Rogue Scientist: nothing came from Sim Codex for 0.01 minutes")), 15_000)
      // the turn that goes on has its time again, and the agent its pace: slowed, it would say nothing for half a second
      t.lab.config.limits.max_quiet_minutes = 20; process.env.ROGUESCIENTIST_SIM_SPEED = "1"
      await until(() => t.helpers.active(lead.record.id)?.helpers[0]?.status !== "running" || !t.helpers.active(lead.record.id), 15_000)
      // asked once, went on, and ended well: nothing was said to the one that leads of a failure
      expect(t.lab.session(path.id)!.items.filter(i => i.kind === "user" && (i as { text: string }).text.startsWith("Your last turn was stopped by Rogue Scientist")).length).toBe(1)
      expect(t.reports(lead).join("\n")).not.toContain('Path "stalls" (Sim Codex) failed')
    } finally { if (speed === undefined) delete process.env.ROGUESCIENTIST_SIM_SPEED; else process.env.ROGUESCIENTIST_SIM_SPEED = speed; await t.helpers.stop(t.lab.recentSessions(5).find(r => r.title === "lead")?.id ?? "") }
  }, 45_000)

  test("kept working while the person is away, a request that started nothing is told to the agent, which goes on without it", async () => {
    const t = await setup()
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead" })
    kept.set(lead.record.id, { since: Date.now(), until: Date.now() + 60_000, turns: 5, asked: 1, still: 0, failed: 0, idle: 0, cut: 0 })
    try {
      void t.lab.send(lead.record.id, 'delegate @gemini "summarise"')
      await until(() => t.reports(lead).some(r => r.startsWith("Rogue Scientist: the helpers you asked for were not started")), 6000)
      expect(t.reports(lead).find(r => r.startsWith("Rogue Scientist:"))).toBe('Rogue Scientist: the helpers you asked for were not started, because "gemini" is not available here. Go on without them.')
      // not kept: only the person is told, who decides what comes next
      const other = t.start('delegate @gemini "summarise"')
      await until(() => t.idle(other) && t.notices(other).length > 0); await settle(100)
      expect(t.reports(other)).toEqual([])
    } finally { kept.delete(lead.record.id) }
  })

  test("agents that do not exist here are left out, and said to be", async () => {
    const t = await setup()
    const nobody = t.start('delegate @gemini "summarise"')
    await until(() => t.idle(nobody) && t.notices(nobody).length > 0)
    expect(t.notices(nobody).join("\n")).toContain('The agent asked for "gemini", which is not available here. Nothing was started.')
    expect(nobody.pending).toEqual([]); expect(t.children(nobody)).toEqual([])

    const some = t.start('delegate @gemini "summarise" @codex "write the tests"')
    await t.asked(some)
    expect(some.pending[0]!.detail).toContain("Not available here, so left out: gemini")
    await t.answer(some, "allow")
    await t.reported(some)
    expect(t.children(some).map(k => k.provider)).toEqual(["codex"])
    expect(t.reports(some)[0]).toContain("Not available here, so never started: gemini.")
  })

  test("a request cannot start more agents than may run at once", async () => {
    const t = await setup()
    const many = Array.from({ length: MAX_HELPERS_PER_REQUEST + 2 }, (_, i) => `@codex "task ${i + 1}"`).join(" ")
    const lead = t.start(`delegate ${many}`)
    await t.asked(lead)
    expect(lead.pending[0]!.detail).toContain("2 more were asked for than may start at once and are left out.")
    await t.answer(lead, "allow")
    await t.reported(lead)
    expect(t.children(lead)).toHaveLength(MAX_HELPERS_PER_REQUEST)
    expect(t.reports(lead)[0]).toContain("2 more helpers were asked for than may start at once and were not started.")
    expect(presentHandoff(t.reports(lead)[0]!)!.text).toContain("2 more helpers were asked for than may start at once and were not started.")
  })

  test("what Rogue Scientist carries between agents is shown short, and stored whole", async () => {
    const t = await setup({ limits: { max_retries: 0 } as Config["limits"] })
    const lead = t.start('delegate @codex "this will fail" @claude "quick summary" @gemini "not here"')
    await t.asked(lead)
    await t.answer(lead, "allow")
    await t.reported(lead)
    // the helper's pane shows its task, not the standing preamble around it
    const brief = (t.lab.session(t.children(lead).find(k => k.provider === "claude")!.id)!.items.find(i => i.kind === "user") as { text: string }).text
    expect(brief.length).toBeGreaterThan(300)
    expect(presentHandoff(brief)).toEqual({ label: "task", text: "quick summary" })
    // the asking pane shows one line per helper; every reply is in that helper's own conversation
    const report = t.reports(lead)[0]!
    expect(report).toContain("Here is what I found for **quick summary**") // the agent received the reply itself
    const shown = presentHandoff(report)!
    expect(shown.label).toBe("results")
    expect(shown.text.split("\n")).toEqual([
      "✗ Sim Codex failed: Simulated provider failure: upstream returned 503 · this will fail",
      "  Starting on that now.", // what it had said before it failed
      "✓ Sim Claude finished · quick summary",
      "  Here is what I found for quick summary. The entry point starts the app on port 4000 and all 12 tests pass. Next steps: Add a health check · Document the port setting",
      "Not available here, so never started: gemini.",
      "The full replies are in those agents' own conversations.",
    ])
    // anything else an agent is sent by another is left exactly as it is
    expect(presentHandoff("Please review the diff.")).toBeUndefined()
    expect(presentHandoff("You are helping another agent inside Rogue Scientist. But there is no task here.")).toBeUndefined()
    expect(presentHandoff("The agents you asked for have finished.\n\nNothing structured follows.")).toBeUndefined()
  })

  test("an agent that keeps asking runs into the limit instead of going on forever", async () => {
    const t = await setup({ limits: { max_messages: 3 } as Config["limits"] })
    const lead = t.start('delegate forever @codex "one more thing"')
    await t.asked(lead)
    await t.answer(lead, "always") // even with standing permission
    await until(() => t.notices(lead).some(n => n.includes("already used its 3 helper tasks")), 15_000)
    await until(() => t.idle(lead) && !t.helpers.active(lead.record.id))
    expect(t.children(lead)).toHaveLength(3); expect(t.reports(lead)).toHaveLength(3)
    await settle(150)
    expect(t.children(lead)).toHaveLength(3) // it stopped there
    // the person speaking gives a fresh allowance
    void t.lab.send(lead.record.id, 'delegate @codex "after you spoke"')
    await until(() => t.children(lead).length === 4, 8000)
  })

  test("the limit on agents running at once holds for helpers too", async () => {
    const t = await setup({ limits: { max_concurrent_agents: 1 } as Config["limits"] })
    const lead = t.start('delegate @codex "first" @claude "second"')
    await t.asked(lead)
    await t.answer(lead, "allow")
    await until(() => t.children(lead).length === 2)
    let most = 0
    const watch = setInterval(() => { most = Math.max(most, t.children(lead).filter(k => { const s = t.lab.session(k.id)!; return s.record.status === "working" && !s.queued }).length) }, 2)
    await t.reported(lead)
    clearInterval(watch)
    expect(most).toBe(1)
    expect(t.reports(lead)[0]).toContain("## Sim Codex (codex): finished"); expect(t.reports(lead)[0]).toContain("## Sim Claude (claude): finished")
  })

  // The person, 2026-12-09, wanted every model able to think by default and each of them open to change: Codex set
  // to think, Claude taken out of research, or the same for a model of Gemini. The person then asked for the rows
  // "Agents in research" of the settings to be built.
  test("what each agent does in research, and the model it thinks with, are the person's to set", async () => {
    const grok: Provider = { ...simProvider, id: "grok-cli", name: "Grok via Grok Build", kind: "native", category: "native" }
    const groq: Provider = { ...simProvider, id: "groq", name: "Groq", kind: "native", category: "native", listModels: async () => [{ id: "oss-120b", label: "120b", default: true }, { id: "oss-20b", label: "20b" }, { id: "kimi", label: "kimi" }] }
    const google: Provider = { ...simProvider, id: "google", name: "Gemini API", kind: "native", category: "native" }
    const zai: Provider = { ...simProvider, id: "zai", name: "Z.ai", kind: "native", category: "native" }
    // with no word of the person's: Claude and GPT are given paths and think, the ones with a small allowance only think
    const usual = await setup({ permission_mode: "allow-all" }, [claude, codex, grok, groq, google, zai])
    expect(["claude", "codex", "grok-cli", "groq", "google", "zai"].map(id => usual.lab.roleOf(id))).toEqual(["both", "both", "think", "think", "think", "think"])
    expect(usual.lab.pathChoices().map(p => p.id).sort()).toEqual(["claude", "codex"])
    // Claude to think only, Gemini to research too, Z.ai not at all, Grok given paths and not asked; Groq on two models of its own
    const t = await setup({ permission_mode: "allow-all", research_roles: { claude: "think", google: "both", zai: "off", "grok-cli": "paths" }, think_models: { groq: ["oss-20b", "kimi", "gone"], claude: ["sim-2"] } }, [claude, codex, grok, groq, google, zai])
    await until(() => (t.lab.models.get("groq")?.length ?? 0) === 3, 6000)
    expect(["claude", "codex", "grok-cli", "groq", "google", "zai"].map(id => t.lab.roleOf(id))).toEqual(["think", "both", "paths", "think", "both", "off"])
    expect(t.lab.pathChoices().map(p => p.id).sort()).toEqual(["codex", "google", "grok-cli"])
    const lead = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: "lead", space: "laboratory" })
    // asked to think: Claude at length on the model named for it, Groq once for each model named that it has, and
    // Gemini in short though it is given paths too. Not Grok (paths only), not Z.ai (not used), not the one that leads
    expect(chooseFreshAll(t.lab, lead).map(c => [c.provider.id, c.model, !!c.short])).toEqual([["claude", "sim-2", false], ["groq", "oss-20b", true], ["groq", "kimi", true], ["google", undefined, true]])
    // ROGUESCIENTIST_FRESH_MODEL, where it is set, still names the model of the long question
    expect(chooseFreshAll(t.lab, lead, Date.now(), "sim-1").map(c => [c.provider.id, c.model])[0]).toEqual(["claude", "sim-1"])
    // the one that leads is told who is kept for thinking; the one not used is not named to it
    const catalog = (t.lab as unknown as { leadCatalog(s: LiveSession): string }).leadCatalog(lead)
    expect(catalog).toContain("Not on that list, and given no path: claude (Sim Claude), groq (Groq), which the person keeps for thinking.")
    expect(catalog).not.toContain("zai")
    // a path asked for on one that only thinks, or is not used, is not started, and the reason is said
    const note = (t.helpers as unknown as { keptNote(names: string[]): string }).keptNote(["claude", "zai", "google"])
    expect(note).toBe(' "claude" is kept by the person for the view from outside that Rogue Scientist asks for when the best score has hardly moved, and is given no path. "zai" is not used in research here, by the person\'s setting.')
    expect((t.helpers as unknown as { find(name: string): Provider | undefined }).find("zai")).toBeUndefined()
    expect((t.helpers as unknown as { find(name: string): Provider | undefined }).find("google")?.id).toBe("google")
  })

  // the person, 2026-12-09, of those rows: in Claude and Codex this was to be set by model too, and in Claude every
  // model was to think except the Sonnet models
  test("a model can be set apart from its agent: Claude thinks, and one model of its is given paths", async () => {
    // Claude thinks; its second model is given paths and is not asked. The mark on that model is then not used
    const t = await setup({ permission_mode: "allow-all", research_roles: { claude: "think" }, model_roles: { claude: { "sim-2": "paths" } }, think_models: { claude: ["sim-2"] } })
    await until(() => (t.lab.models.get("claude")?.length ?? 0) === 2, 6000)
    expect([t.lab.roleOf("claude"), t.lab.modelRole("claude", "sim-1"), t.lab.modelRole("claude", "sim-2"), t.lab.standOf("claude")]).toEqual(["think", "think", "paths", "both"])
    expect([t.lab.thinksOnly("claude"), t.lab.mayResearch("claude"), t.lab.mayResearch("claude", "sim-1"), t.lab.mayThink("claude"), t.lab.mayThink("claude", "sim-2")]).toEqual([false, true, false, true, false])
    expect([t.lab.modelsFor("claude", "paths"), t.lab.modelsFor("claude", "think")]).toEqual([["sim-2"], ["sim-1"]])
    // the model named where none was: the one that may, for Claude. Nothing for an agent none of whose models is held back
    expect([t.lab.usualFor("claude", "paths"), t.lab.usualFor("claude", "think"), t.lab.usualFor("codex", "paths"), t.lab.usualFor("codex", "think")]).toEqual(["sim-2", "sim-1", undefined, undefined])
    expect(t.lab.pathChoices().map(p => p.id).sort()).toEqual(["claude", "codex"])
    // the one that leads is told only the model of Claude that is given paths, and that this is the person's setting
    const lead = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: "lead", space: "laboratory" })
    const catalog = (t.lab as unknown as { leadCatalog(s: LiveSession): string }).leadCatalog(lead)
    expect(catalog).toContain("claude (Sim Claude; models: sim-2)"); expect(catalog).toContain("codex (Sim Codex; models: sim-1, sim-2)")
    expect(catalog).toContain("Of claude (Sim Claude) only the models listed are given a path, by the person's setting: a path asked for on another model of its is not started.")
    expect(catalog).not.toContain("Not on that list")
    // asked to think: Claude on the model that may, not on the one marked that is given paths only
    expect(chooseFreshAll(t.lab, lead).map(c => [c.provider.id, c.model, !!c.short])).toEqual([["claude", "sim-1", false]])
    // a path on the model that only thinks is not started, and the reason names the models that are given paths
    const h = t.helpers as unknown as { findFor(ask: HelperAsk): Provider | undefined; notStarted(ask: HelperAsk): string; keptNote(names: string[]): string }
    expect(h.findFor({ agent: "claude", model: "sim-1", task: "x" })).toBeUndefined(); expect(h.findFor({ agent: "claude", model: "sim-2", task: "x" })?.id).toBe("claude"); expect(h.findFor({ agent: "claude", task: "x" })?.id).toBe("claude")
    expect(h.notStarted({ agent: "claude", model: "sim-1", task: "x" })).toBe("claude on sim-1"); expect(h.notStarted({ agent: "nobody", model: "sim-1", task: "x" })).toBe("nobody")
    expect(h.keptNote(["claude on sim-1"])).toBe(' "claude on sim-1" is given no path: by the person\'s setting that model of Sim Claude is asked to think only. Its models that are given paths: sim-2.')
    await expect(t.helpers.askSelected(lead.record.id, { agent: "claude", model: "sim-1", task: "Check the baseline." })).rejects.toThrow("This helper is unavailable.")
    // with no model named, the path starts on the model that is given paths
    await t.helpers.askSelected(lead.record.id, { agent: "claude", task: "Check the baseline." })
    expect(t.children(lead).map(c => [c.provider, c.model])).toEqual([["claude", "sim-2"]])

    // every model of an agent set to think: the agent then stands as one kept for thinking, though its own word says paths too
    const all = await setup({ permission_mode: "allow-all", model_roles: { claude: { "sim-1": "think", "sim-2": "off" } } })
    await until(() => (all.lab.models.get("claude")?.length ?? 0) === 2, 6000)
    expect([all.lab.roleOf("claude"), all.lab.standOf("claude"), all.lab.thinksOnly("claude")]).toEqual(["both", "think", true])
    expect(all.lab.pathChoices().map(p => p.id)).toEqual(["codex"])
    const lead2 = all.lab.createSession({ target: { provider: "codex" }, cwd: all.dir, title: "lead", space: "laboratory" })
    expect((all.lab as unknown as { leadCatalog(s: LiveSession): string }).leadCatalog(lead2)).toContain("Not on that list, and given no path: claude (Sim Claude), which the person keeps for thinking.")
    expect(chooseFreshAll(all.lab, lead2).map(c => [c.provider.id, c.model])).toEqual([["claude", "sim-1"]])
  }, 40_000)

  test("one that only thinks holds no slot: with every slot taken it is asked at once and answers within its time", async () => {
    const t = await setup({ limits: { max_concurrent_agents: 1 } as Config["limits"] })
    const lead = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: "lead", space: "laboratory" })
    // the one slot is held by an agent at work, as paths hold theirs for an hour
    const busy = t.start("slow work on the first idea")
    await until(() => busy.record.status === "working" && !busy.queued, 4000)
    expect(t.helpers.askFresh(lead.record.id, [{ ask: { agent: "claude", task: "what has not been looked at" }, who: "Sim Claude" }], "The best score has hardly moved.", 3000)).toBeUndefined()
    await until(() => t.reports(lead).length > 0, 8000)
    // it answered, and was not left in line until its time was over ("none came within 1 minutes")
    expect(t.reports(lead)[0]).toContain("What it says, as it wrote it and not checked by anyone:"); expect(t.reports(lead)[0]).not.toContain("none came")
    const mind = t.children(lead).find(k => k.title.startsWith("↳ fresh-mind"))!
    expect(t.lab.session(mind.id)!.items.some(i => i.kind === "notice" && i.text.startsWith("Waiting for a free slot"))).toBe(false)
    // and it gave no slot on that it never held: an agent that is counted still waits its turn
    const next = t.start("hello", "codex")
    await until(() => !!next.queued || t.idle(busy), 4000)
    if (!t.idle(busy)) expect(next.queued).toBe(true)
    await t.lab.cancel(busy.record.id); await t.lab.cancel(next.record.id)
  })

  test("a helper's own permission request is the person's to answer, like any other", async () => {
    const t = await setup()
    const lead = t.start('delegate @codex "edit the cache module"')
    await t.asked(lead)
    await t.answer(lead, "allow")
    await until(() => t.children(lead).length === 1)
    const helper = t.lab.session(t.children(lead)[0]!.id)!
    await until(() => helper.pending.length === 1, 6000)
    expect(helper.pending[0]!.tool).toBe("edit"); expect(helper.record.status).toBe("waiting")
    expect(t.helpers.running(lead.record.id)).toHaveLength(1) // still waited for
    await t.lab.respondPermission(helper.record.id, helper.pending[0]!.id, "deny")
    await t.reported(lead)
    expect(t.reports(lead)[0]).toContain("I left the file unchanged")
  })

  test("helpers inherit the asking conversation's permission mode", async () => {
    const t = await setup()
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", permissionMode: "read-only" })
    void t.lab.send(lead.record.id, 'delegate @codex "edit the cache module"')
    await t.asked(lead)
    await t.answer(lead, "allow")
    await t.reported(lead)
    const helper = t.lab.session(t.children(lead)[0]!.id)!
    expect(helper.permissionMode).toBe("read-only")
    expect(t.reports(lead)[0]).toContain("I left the file unchanged") // the edit was refused by policy, nobody was asked
  })

  test("replying in words instead of answering closes the request", async () => {
    const t = await setup()
    const lead = t.start('delegate @codex "write the tests"')
    await t.asked(lead)
    void t.lab.send(lead.record.id, "no, just summarise it yourself")
    await until(() => t.idle(lead) && !t.helpers.active(lead.record.id), 8000)
    expect(lead.pending).toEqual([]); expect(t.children(lead)).toEqual([])
    expect(t.notices(lead).join("\n")).toContain("You replied instead, so the earlier request for help was closed.")
    expect(t.lab.openAttention().filter(a => a.kind === "permission")).toEqual([])
  })

  test("a message the person had queued goes first; the request it overtook is dropped, and said to be", async () => {
    const t = await setup()
    const lead = t.start('delegate @codex "write the tests"')
    void t.lab.send(lead.record.id, "also summarise the project") // typed while the first turn is still running
    await until(() => t.notices(lead).some(n => n.includes("the message you had queued was sent first")), 8000)
    await until(() => t.idle(lead))
    expect(lead.pending).toEqual([]); expect(t.children(lead)).toEqual([])
    expect(t.answers(lead).at(-1)).toContain("also summarise the project")
  })

  test("research paths that were asked for are started all the same when a queued message goes first", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.start('delegate @codex#anneal "say hello" @claude#tilt "say hello too"')
    void t.lab.send(lead.record.id, "also summarise the project") // typed while the first turn is still running
    await until(() => t.children(lead).length === 2, 8000)
    await until(() => t.idle(lead) && !t.helpers.active(lead.record.id), 8000)
    expect(t.notices(lead).some(n => n.includes("the message you had queued was sent first"))).toBe(false)
    // the person's message was answered, and the paths reported to the one that leads
    expect(t.answers(lead).some(a => a.includes("also summarise the project"))).toBe(true)
    expect(t.reports(lead).join("\n")).toContain("has ended")
  })

  test("closing an open request, and removing the asking conversation, both leave nothing running", async () => {
    const t = await setup()
    const lead = t.start('delegate @codex "write the tests"')
    await t.asked(lead)
    await t.helpers.stop(lead.record.id)
    expect(lead.pending).toEqual([]); expect(t.helpers.active(lead.record.id)).toBeUndefined()
    expect(t.notices(lead).join("\n")).toContain("You closed the request for help")

    const gone = t.start('delegate @codex "slow one"')
    await t.asked(gone)
    await t.answer(gone, "allow")
    await until(() => t.children(gone).length === 1 && t.lab.session(t.children(gone)[0]!.id)!.record.status === "working")
    const helperId = t.children(gone)[0]!.id
    t.lab.deleteSession(gone.record.id)
    await until(() => t.lab.session(helperId)!.record.status === "idle", 8000)
    await until(() => !t.helpers.active(gone.record.id))
    expect(t.answers(t.lab.session(helperId)!).join(" ")).not.toContain("step 400 of the slow task") // stopped, not left to run out
  })

  test("results wait their turn when the person is talking to the asking agent", async () => {
    const t = await setup()
    const lead = t.start('delegate @codex "quick summary"')
    await t.asked(lead)
    await t.answer(lead, "allow")
    void t.lab.send(lead.record.id, "long answer please") // the person carries on while the helper works
    await t.reported(lead)
    const kinds = lead.items.filter(i => i.kind === "user").map(i => (i as { source: string; text: string }).source)
    expect(kinds).toEqual(["user", "user", "collab"]) // their message was not displaced, and the report came after its answer
    expect(t.answers(lead).at(-1)).toContain("One report came back (Sim Codex finished)")
  })

  test("switched off, a request is just text; and agents in a workflow run cannot ask", async () => {
    const off = await setup({ helpers: "off" })
    const lead = off.start('delegate @codex "write the tests"')
    await until(() => off.idle(lead) && off.answers(lead).length > 0)
    await settle(120)
    expect(lead.pending).toEqual([]); expect(off.children(lead)).toEqual([]); expect(off.helpers.enabled).toBe(false)

    const t = await setup()
    const collab = new Collab(t.lab)
    const run = collab.start({ name: "seq", workflow: patternWorkflow("independent", ["a", "b"]), agents: { a: { runtime: "claude" }, b: { runtime: "codex" } } }, 'delegate @codex "write the tests"', tempDir())
    await until(() => run.status !== "running", 8000)
    for (const id of Object.values(run.sessions)) { expect(t.lab.session(id)!.pending).toEqual([]); expect(t.children(t.lab.session(id)!)).toEqual([]) }
  })
})

describe("what agents are told", () => {
  /** Providers that record the standing instructions each agent process was started with. */
  function recording() {
    const seen: Array<{ provider: string; instructions?: string }> = []
    const wrap = (p: Provider): Provider => ({ ...p, open: (o: OpenOptions) => { seen.push({ provider: p.id, instructions: o.instructions }); return simProvider.open(o) } })
    return { seen, providers: [wrap(claude), wrap(codex)] }
  }
  test("a person's own conversation learns how to ask and who is there, and so does a helper of it", async () => {
    const rec = recording()
    const t = await setup({ instructions: "Prefer small changes." }, rec.providers)
    const lead = t.start('delegate @codex "write the tests"')
    await t.asked(lead)
    await t.answer(lead, "allow")
    await t.reported(lead)
    const [toLead, toHelper] = [rec.seen.find(s => s.provider === "claude")!, rec.seen.find(s => s.provider === "codex")!]
    expect(toLead.instructions).toStartWith("Prefer small changes.") // the person's own instructions come first and are kept
    expect(toLead.instructions).toContain('<roguescientist-delegate agent="ID">'); expect(toLead.instructions).toContain("claude (Sim Claude; models: sim-1, sim-2)"); expect(toLead.instructions).toContain("codex (Sim Codex; models: sim-1, sim-2)")
    // no agent is marked or preferred, and the person's reason for several models is said
    expect(toLead.instructions).not.toContain("the same kind of agent as you"); expect(toLead.instructions).toContain("Rogue Scientist prefers none of them"); expect(toLead.instructions).toContain("different models have different ideas and take different approaches")
    expect(toLead.instructions).toContain("never ask the person to approve a helper yourself")
    expect(toLead.instructions).toContain('add model="NAME" after the agent')
    expect(toLead.instructions).toContain("a helper brought in this way works in a pane of its own that they can watch")
    // a helper may ask once more, so it is told how and who is here; that the agents it brings in cannot is said too
    expect(toHelper.instructions).toStartWith("Prefer small changes."); expect(toHelper.instructions).toContain('<roguescientist-delegate agent="ID">')
    expect(toHelper.instructions).toContain("Agents here: claude (Sim Claude; models: sim-1, sim-2), codex (Sim Codex; models: sim-1, sim-2). The agents you bring in cannot bring in others.")
  })
  // The person asked, 2026-12-15, whether Rogue Scientist has a file of its own like the AGENTS.md of other agents:
  // it had none, and nothing could be said to it for one project alone.
  test("the project's AGENTS.md is given to the one that leads and to its helper, after the person's own instructions, and said once in the activity log", async () => {
    const rec = recording()
    const t = await setup({ instructions: "Prefer small changes." }, rec.providers)
    writeFileSync(join(t.dir, "AGENTS.md"), "\n# This project\n\nThe held-out rows are never trained on.\n")
    const lead = t.start('delegate @codex "write the tests"')
    await t.asked(lead)
    await t.answer(lead, "allow")
    await t.reported(lead)
    const [toLead, toHelper] = [rec.seen.find(s => s.provider === "claude")!, rec.seen.find(s => s.provider === "codex")!]
    for (const told of [toLead, toHelper]) {
      expect(told.instructions).toStartWith("Prefer small changes.\n\nThe person keeps instructions for the agents that work in this project in AGENTS.md")
      expect(told.instructions).toContain("The file reads:\n\n# This project\n\nThe held-out rows are never trained on.\n\n") // whole, and before what Rogue Scientist says itself
    }
    expect(toLead.instructions!.indexOf("never trained on")).toBeLessThan(toLead.instructions!.indexOf('<roguescientist-delegate agent="ID">'))
    const logged = t.store.events({ type: "instructions.project" })
    // how much was given, and the beginning of its SHA-256: the same text for both, so the same letters
    expect(logged.map(e => e.summary)).toEqual(Array(2).fill(`AGENTS.md of the project given to the agent, 55 characters (SHA-256 ${createHash("sha256").update("# This project\n\nThe held-out rows are never trained on.").digest("hex").slice(0, 12)})`))
    expect(new Set(logged.map(e => e.sessionId))).toEqual(new Set([lead.record.id, t.children(lead)[0]!.id]))
  })
  test("a folder with no AGENTS.md, or an empty one, adds nothing and logs nothing", async () => {
    const rec = recording()
    const t = await setup({ instructions: "Prefer small changes." }, rec.providers)
    writeFileSync(join(t.dir, "AGENTS.md"), "  \n\n")
    const lead = t.start("hello")
    await until(() => t.idle(lead) && lead.items.some(i => i.kind === "assistant"), 6000)
    expect(rec.seen[0]!.instructions).toStartWith("Prefer small changes.")
    expect(rec.seen[0]!.instructions).not.toContain("AGENTS.md")
    expect(t.store.events({ type: "instructions.project" })).toEqual([])
    expect(t.store.events({ type: "instructions.unread" })).toEqual([])
  })
  test("an AGENTS.md that is there and cannot be read is said in the activity log, and is not taken as none", async () => {
    const rec = recording()
    const t = await setup({ instructions: "Prefer small changes." }, rec.providers)
    mkdirSync(join(t.dir, "AGENTS.md")) // a folder of that name: there, and no file to read
    const lead = t.start("hello")
    await until(() => t.idle(lead) && lead.items.some(i => i.kind === "assistant"), 6000)
    expect(rec.seen[0]!.instructions).not.toContain("AGENTS.md")
    expect(t.store.events({ type: "instructions.unread" }).map(e => e.summary)).toEqual(["AGENTS.md of the project could not be read (EISDIR) and was not given to the agent"])
    expect(t.store.events({ type: "instructions.project" })).toEqual([])
  })
  test("alone, an agent may still ask for another of its own kind; with helpers off it still knows the available models", async () => {
    // Experiment 006 ran Rogue Scientist with Codex only: Codex was never told it could ask, and used a subagent of its own the person could not watch
    const alone = recording()
    const one = await setup({}, [alone.providers[0]!])
    const a = one.start("summarise")
    await until(() => one.idle(a) && one.answers(a).length > 0)
    expect(alone.seen[0]!.instructions).toContain("Agents available here: claude (Sim Claude; models: sim-1, sim-2).")
    expect(alone.seen[0]!.instructions).toContain("Every agent and model listed is yours to bring in")
    expect(alone.seen[0]!.instructions).toContain("roguescientist research experiments")
    // told that the person approves each request, Codex once asked them to approve helpers already at work in a
    // conversation that allows everything (Experiment 010): the words given at the start hold whatever the permissions become
    const free = recording()
    const all = await setup({ permission_mode: "allow-all" }, [free.providers[0]!])
    const c = all.start("summarise")
    await until(() => all.idle(c) && all.answers(c).length > 0)
    expect(free.seen[0]!.instructions).toContain("Rogue Scientist asks the person when that is needed, and tells you when a helper was not started")
    expect(free.seen[0]!.instructions).not.toContain("approves each request")

    const rec = recording()
    const off = await setup({ helpers: "off" }, rec.providers)
    const b = off.start("summarise")
    await until(() => off.idle(b) && off.answers(b).length > 0)
    expect(rec.seen[0]!.instructions).toContain("Agents available here:")
    expect(rec.seen[0]!.instructions).not.toContain("<roguescientist-delegate")
    expect(rec.seen[0]!.instructions).not.toContain("Pick an individual model")
  })
  test("each model in the lead's list carries its list price where one is known, so a light model is told from a heavy one", async () => {
    // a lead read "sonnet, opus, haiku, fable" with nothing beside them and started fable as a light model (2026-12-16)
    const rec = recording()
    const priced: Provider = { ...rec.providers[0]!, async listModels() { return [{ id: "haiku", label: "haiku", default: true }, { id: "fable", label: "fable" }, { id: "sim-1", label: "sim-1" }] } }
    const t = await setup({}, [priced])
    const a = t.start("summarise")
    await until(() => t.idle(a) && t.answers(a).length > 0)
    const told = rec.seen[0]!.instructions!
    expect(told).toContain("models: haiku ($0.10 in, $0.50 out), fable ($8.00 in, $40.00 out), sim-1)")
    expect(told).toContain("Beside a model is its list price where Rogue Scientist knows one")
    expect(told).toContain("A subscription is not billed by the token")
    // where no model has a price, nothing is said of prices
    const plain = recording()
    const u = await setup({}, [plain.providers[0]!])
    const b = u.start("summarise")
    await until(() => u.idle(b) && u.answers(b).length > 0)
    expect(plain.seen[0]!.instructions).toContain("models: sim-1, sim-2)")
    expect(plain.seen[0]!.instructions).not.toContain("list price")
  })
  test("a lead learns every model, then receives catalog changes on the same connection", async () => {
    let ids = Array.from({ length: 12 }, (_, i) => `choice-${i + 1}`)
    const models = () => ids.map(id => ({ id, label: id }))
    const rec = recording()
    const prompts: string[] = []
    const leadProvider = { ...rec.providers[0]!, open(opts: OpenOptions) {
      const conn = rec.providers[0]!.open(opts)
      const send = conn.send.bind(conn)
      conn.send = text => { prompts.push(untimed(text)); return send(text) }
      return conn
    } }
    const other = { ...rec.providers[1]!, listModels: async () => { await settle(20); return models() } }
    const t = await setup({}, [leadProvider, other])
    const lead = t.start("hello")
    await until(() => t.idle(lead) && t.answers(lead).length > 0)
    expect(rec.seen[0]!.instructions).toContain("choice-12")
    expect(prompts).toEqual(["hello"])

    ids = ["new-choice"]
    const refresh = t.lab.refreshProviders()
    await t.lab.ask(lead.record.id, "second turn")
    await refresh
    expect(rec.seen).toHaveLength(1)
    expect(prompts[1]).toContain("new-choice")
    expect(prompts[1]).not.toContain("choice-12")
    await t.lab.ask(lead.record.id, "third turn")
    expect(prompts[2]).toBe("third turn")
    other.availability = async () => ({ installed: true, auth: "missing" as const, detail: "signed out", blocked: "signed out" })
    await t.lab.refreshProviders()
    await t.lab.ask(lead.record.id, "fourth turn")
    expect(prompts[3]).toContain("Rogue Scientist refreshed the model list")
    expect(prompts[3]).not.toContain("new-choice")
    expect(lead.items.filter(i => i.kind === "user").map(i => i.text)).toEqual(["hello", "second turn", "third turn", "fourth turn"])
  })
  test("the scripted agent is offered only when no real agent is", async () => {
    const rec = recording()
    const t = await setup({}, [...rec.providers, simProvider])
    const lead = t.start('delegate @sim "summarise"')
    await until(() => t.idle(lead) && t.notices(lead).length > 0)
    expect(rec.seen[0]!.instructions).not.toContain("sim (")
    expect(t.notices(lead).join("\n")).toContain('"sim", which is not available here')
  })
})

describe("where a helper is recorded", () => {
  test("the link to the asking conversation survives a restart, and an older database gains the column", async () => {
    const dir = tempDir()
    const path = join(dir, "roguescientist.db")
    const store = new Store(path)
    const now = Date.now()
    store.saveSession({ id: "s-lead", title: "lead", provider: "claude", cwd: dir, origin: "roguescientist", status: "idle", createdAt: now, updatedAt: now })
    store.saveSession({ id: "s-kid", title: "↳ task", provider: "codex", cwd: dir, origin: "roguescientist", status: "idle", createdAt: now, updatedAt: now, parentId: "s-lead", role: "helper" })
    store.close()
    const again = new Store(path)
    expect(again.session("s-kid")!.parentId).toBe("s-lead"); expect(again.session("s-lead")!.parentId).toBeUndefined()
    again.close()

    // a database written before helpers existed has no such column
    const raw = new Database(path)
    raw.exec("ALTER TABLE sessions DROP COLUMN parent_id")
    expect((raw.query("PRAGMA table_info(sessions)").all() as Array<{ name: string }>).some(c => c.name === "parent_id")).toBe(false)
    raw.close()
    const upgraded = new Store(path)
    expect(upgraded.session("s-kid")!.title).toBe("↳ task"); expect(upgraded.session("s-kid")!.parentId).toBeUndefined()
    upgraded.saveSession({ ...upgraded.session("s-kid")!, parentId: "s-lead" })
    expect(upgraded.session("s-kid")!.parentId).toBe("s-lead")
    upgraded.close()
  })
})

// The person, 2026-12-18, of a run of eight hours in which the one that led started paths 18 times and gave freed
// cores or unused GPU hours as its reason for 10: "it is in pressure to use always more sub agents", and then that
// the one that leads does the research as a scientist does and another agent makes the best use of the compute.
describe("the compute manager", () => {
  const COMPUTE_WORDS = /This computer has|Given to no path|is not in use|has no path now|with no path|stands unused|compute allot|GPU hours/
  test("in the Laboratory a compute manager is there from the first path on and is told nothing until a path asks, and the one that leads reads nothing of machines", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    t.helpers.computeLeft = () => ["This computer has 10 cores: 8 are given to the 2 paths at work.", "Given to no path at work: colab, hf."]
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    void t.lab.send(lead.record.id, 'delegate @codex#anneal "say hello" @claude#tilt "say hello too"')
    await until(() => t.manager(lead).length === 1, 8000)
    // one conversation of its own beside the paths, which is no path and may allot for the one it was started beside
    const m = t.manager(lead)[0]!
    expect(m.title).toBe(MANAGER_TITLE); expect(OWN_START.test(m.title)).toBe(true); expect(pathsNow(t.lab.store, lead.record.id, undefined).map(p => p.path).sort()).toEqual(["anneal", "tilt"])
    expect(managerOf(t.lab.store, lead.record.id)).toBe(m.id)
    expect(standing(t.lab.store, m.id)).toEqual({ leads: lead.record.id, manages: true })
    expect(t.lab.canDelegate?.(t.lab.session(m.id)!)).toBe(false)
    await t.reported(lead)
    // Neither the paths that started nor a path that ended began a turn of it. Until 2026-12-18 it was told each
    // path with the words of its task and gave each a share from them, ten seconds after the path began: the one that
    // led had written "at most 6 cores" into the tasks, and so still allotted (Santa, the first run with a manager).
    expect(t.managed(lead)).toEqual([])
    // what a path asks for begins its first turn, after what is its to decide; and an ask it sets no share for is
    // answered when that turn ends, so that the path which waits for it reads that nothing changed
    const ask = 'Path "anneal" asks you for compute: 6 solver runs at the same time, about 50 minutes each. It has: none.\nHow the paths stand now:\nanneal (at work): has none; runs now no job'
    changeAsks(t.lab.store, lead.record.id, asks => [...asks, { id: "ask-1", from: "p-anneal", path: "anneal", text: "6 solver runs at the same time, about 50 minutes each", at: Date.now() }, { id: "ask-2", from: "p-tilt", path: "tilt", text: "came while it worked", at: Date.now() }])
    // with every machine there is, what each has and suits: it knew Kaggle, Colab and Hugging Face by name only (r12)
    t.helpers.manager.machines = () => "Compute there is to plan with:\n- Kaggle (--runtime kaggle): signed in and costs nothing. It starts in minutes, not seconds."
    expect(t.helpers.manager.tell(lead.record.id, ask, ["ask-1"])).toBe(true)
    await until(() => t.managed(lead).length === 1 && !!asksOf(t.lab.store, lead.record.id).find(a => a.id === "ask-1")?.answeredAt, 8000)
    expect(asksOf(t.lab.store, lead.record.id).find(a => a.id === "ask-2")?.answeredAt).toBeUndefined()
    const first = t.managed(lead)[0]!
    expect(first).toStartWith("## Compute manager\nYou give the machines of one research goal to the work that is ready to run.")
    expect(first).toContain("\n\n## The machines\nCompute there is to plan with:\n- Kaggle (--runtime kaggle): signed in and costs nothing. It starts in minutes, not seconds.\n\n" + ask)
    expect(first).toEndWith(ask)
    // the one that leads heard of its paths and their reports, and nothing of machines or of models with no path
    const told = t.reports(lead)
    expect(told.some(r => /^Path "(anneal|tilt)" \(.+\) has ended, 1 other path is still at work\./.test(r))).toBe(true)
    expect(told.join("\n")).toContain("The 2 research paths you asked for have started: anneal")
    expect(told.join("\n")).not.toMatch(COMPUTE_WORDS)
    // a turn of the manager that ended is no row of the Inbox: it asks nothing of the person
    await until(() => t.idle(t.lab.session(m.id)!), 8000)
    expect(t.lab.attention.filter(a => a.sessionId === m.id)).toEqual([])
    // it ends with the person's stop, and the next path of the conversation starts a new one
    await t.helpers.stop(lead.record.id)
    expect(managerOf(t.lab.store, lead.record.id)).toBeUndefined(); expect(t.helpers.manager.sessionOf(lead.record.id)).toBeUndefined()
    expect(standing(t.lab.store, m.id)).toEqual({})
  }, 40_000)

  test("what a path asks for is the manager's to hear, one thing after another, and no conversation outside the Laboratory has a manager", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    const ask = 'Path "prism" asks you for compute: a GPU for the search over 200 seeds. It has: local:2.'
    expect(t.helpers.manager.tell(lead.record.id, ask)).toBe(true)
    // said while its turn runs, a fact waits for the turn to end, and the same fact is kept once
    expect(t.helpers.manager.tell(lead.record.id, 'Compute you gave out stands unused: "cedar" has kaggle and has run no job for 12 min.')).toBe(true)
    expect(t.helpers.manager.tell(lead.record.id, 'Compute you gave out stands unused: "cedar" has kaggle and has run no job for 12 min.')).toBe(true)
    await until(() => t.managed(lead).length === 2, 20_000)
    expect(t.manager(lead)).toHaveLength(1)
    expect(t.managed(lead)[0]).toEndWith(ask)
    expect(t.managed(lead)[1]).toBe('Compute you gave out stands unused: "cedar" has kaggle and has run no job for 12 min.')
    expect(t.reports(lead)).toEqual([])
    // a chat of the person's own, and a path, have no manager: the fact is the caller's to say
    const plain = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "plain" })
    expect(t.helpers.manager.tell(plain.record.id, ask)).toBe(false)
    const path = t.lab.createSession({ target: { provider: "codex" }, cwd: t.dir, title: "↳ prism · find it", parentId: lead.record.id, role: "helper", space: "laboratory" })
    expect(t.helpers.manager.tell(path.record.id, ask)).toBe(false)
    expect(t.manager(plain)).toEqual([]); expect(t.manager(path)).toEqual([])
    // where there is none the fact is kept for the one that leads, and said with the next thing that asks for it
    t.helpers.tellCompute(plain.record.id, ask)
    t.helpers.wake(plain.record.id, "A path has ended.")
    await until(() => t.reports(plain).length === 1, 6000)
    expect(t.reports(plain)[0]).toBe(`A path has ended.\n\nKept until now, since nothing in it asked for you:\n- ${ask}`)
    await t.helpers.manager.end(lead.record.id)
  }, 40_000)

  test("a share that stands unused wakes no compute manager, and is kept for the one that leads only where none can work", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const unused = 'Compute you gave out stands unused: "cedar" has kaggle and has run no job for 12 min.'
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    t.helpers.tellUnused(lead.record.id, unused)
    t.helpers.wake(lead.record.id, "A path has ended.")
    await until(() => t.reports(lead).length === 1, 6000)
    // no manager was started for it, and the one that leads hears nothing of it
    expect(t.manager(lead)).toEqual([]); expect(t.reports(lead)[0]).toBe("A path has ended.")
    const plain = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "plain" })
    t.helpers.tellUnused(plain.record.id, unused)
    t.helpers.wake(plain.record.id, "A path has ended.")
    await until(() => t.reports(plain).length === 1, 6000)
    expect(t.reports(plain)[0]).toBe(`A path has ended.\n\nKept until now, since nothing in it asked for you:\n- ${unused}`)
  }, 20_000)

  test("a manager whose turn fails twice gives the machines back to the one that leads, with what it had not taken", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    // the scripted agent ends a turn with an error where its prompt says "fail"
    const ask = 'Path "prism" asks you for compute: without a GPU the fit will fail. It has: none.'
    expect(t.helpers.manager.tell(lead.record.id, ask)).toBe(true)
    await until(() => t.reports(lead).some(r => r.startsWith("The compute manager is not at work: its turn failed twice")), 20_000)
    const said = t.reports(lead).find(r => r.startsWith("The compute manager is not at work"))!
    expect(said).toContain("Until it is, the machines are yours to give: roguescientist compute shares says how every path stands, and roguescientist compute allot PATH MACHINES sets a path's share.")
    expect(said).toEndWith(ask)
    // from then on the one that leads allots, as it did before there was a manager
    expect(managerOf(t.lab.store, lead.record.id)).toBeUndefined()
    expect(standing(t.lab.store, lead.record.id)).toEqual({ leads: lead.record.id })
    expect(t.helpers.manager.tell(lead.record.id, "another fact")).toBe(false)
    expect(t.manager(lead)).toHaveLength(1)
  }, 40_000)

  test("it runs on the model of the lead's agent with the lowest list price, and on the agent's usual one where no price is known", () => {
    const lab = (ids: string[]) => ({ modelsFor: () => ids, models: new Map([["a", ids.map(id => ({ id, label: id }))]]) }) as unknown as Parameters<typeof lightest>[0]
    expect(lightest(lab(["opus", "sonnet", "haiku", "fable"]), "a")).toBe("haiku")
    expect(lightest(lab(["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6-luna"]), "a")).toBe("gpt-6-luna")
    expect(lightest(lab(["sim-1", "sim-2"]), "a")).toBeUndefined()
    expect(lightest(lab([]), "a")).toBeUndefined()
  })

  test("decisionsOf handles markdown emphasis around path names and machines", () => {
    expect(decisionsOf([
      "- **hub-swap**: 4 solver runs, 10 min -> **local:4**",
      "**anneal:** trains a model -> `kaggle`",
      "no change",
    ].join("\n"))).toEqual([
      { path: "hub-swap", need: "4 solver runs, 10 min", machines: "local:4" },
      { path: "anneal", need: "trains a model", machines: "kaggle" },
      {},
    ])
  })

  test("duplicate queued facts merge their ask IDs, thrown ask forwards in-flight facts, and unexpected cancellation unblocks asks and drains later facts", async () => {
    const t = await setup({ permission_mode: "allow-all" })
    const lead = t.lab.createSession({ target: { provider: "claude" }, cwd: t.dir, title: "lead", space: "laboratory" })
    const origAsk = t.lab.ask.bind(t.lab)
    const calls: string[] = []
    let releaseFirst!: () => void
    const firstGate = new Promise<void>(r => { releaseFirst = r })
    let turn = 0
    t.lab.ask = (async (sid: string, prompt: string, opts?: unknown) => {
      if (sid !== t.helpers.manager.sessionOf(lead.record.id)) return origAsk(sid, prompt, opts as never)
      calls.push(prompt)
      const n = ++turn
      if (n === 1) { await firstGate; return { reason: "cancelled" as const, items: [] } }
      if (n === 2) return { reason: "completed" as const, items: [] }
      throw new Error("socket closed")
    }) as typeof t.lab.ask
    const now = Date.now()
    changeAsks(t.lab.store, lead.record.id, () => [
      { id: "a1", from: "p1", path: "p1", text: "first", at: now },
      { id: "a2", from: "p2", path: "p2", text: "dup", at: now + 1 },
      { id: "a3", from: "p2", path: "p2", text: "dup", at: now + 2 },
    ])
    expect(t.helpers.manager.tell(lead.record.id, "first ask", ["a1"])).toBe(true)
    await until(() => calls.length === 1, 5000)
    // identical text queued twice while busy: both ask IDs must be preserved
    expect(t.helpers.manager.tell(lead.record.id, "dup ask", ["a2"])).toBe(true)
    expect(t.helpers.manager.tell(lead.record.id, "dup ask", ["a3"])).toBe(true)
    releaseFirst()
    // turn 1 cancelled outside end(): a1 gets answeredAt and turn 2 drains the merged dup ask (answering a2 and a3)
    await until(() => asksOf(t.lab.store, lead.record.id).every(a => !!a.answeredAt), 5000)
    expect(calls).toHaveLength(2)
    // turn 3 throws: the in-flight fact must be forwarded to the lead, not dropped
    expect(t.helpers.manager.tell(lead.record.id, "in-flight ask that threw")).toBe(true)
    await until(() => t.reports(lead).some(r => r.includes("in-flight ask that threw")), 8000)
    const fallback = t.reports(lead).find(r => r.includes("socket closed"))!
    expect(fallback).toContain("in-flight ask that threw")
  }, 30_000)
})
