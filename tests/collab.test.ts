import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, sep } from "node:path"
import { Collab, parseBlocker, parseMessages, patternWorkflow, providerForRuntime, type Run, type WorkflowDef } from "../src/collab/runner"
import type { Lab } from "../src/core/lab"
import type { AgentSession, OpenOptions, Provider } from "../src/core/types"
import { Emitter } from "../src/providers/emitter"
import { simProvider } from "../src/providers/sim"
import type { Store } from "../src/store/db"
import { tildify } from "../src/store/paths"
import { makeLab, tempDir, until } from "./helpers"

const roles = (a = "sim", b = "sim") => ({ implementer: { runtime: a }, reviewer: { runtime: b } })
const finished = (c: Collab, id: string) => until(() => c.runs.get(id)!.status !== "running", 8000)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
/** Like until(), but it looks on every turn of the event loop: for a state that lasts only a few milliseconds. */
const asSoonAs = async (fn: () => boolean, ms = 4000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) throw new Error("condition not met in time"); await new Promise(r => setImmediate(r)) } }
/** Every prompt a conversation was sent, in order, whoever sent it. */
const sent = (lab: Lab, id: string) => lab.session(id)!.items.filter(i => i.kind === "user").map(i => (i as any).text as string)
/** What Rogue Scientist itself has said in a conversation. */
const notices = (lab: Lab, id: string) => lab.session(id)!.items.flatMap(i => i.kind === "notice" ? [i.text] : [])
/** Whether a conversation was told that its worktree is gone. */
const toldGone = (lab: Lab, id: string) => notices(lab, id).some(t => t.includes("removed the worktree"))

const git = (cwd: string, ...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...a], { cwd, stdout: "pipe", stderr: "pipe" }).stdout.toString().trim()
/** A throwaway project: one commit, and a rule that makes git ignore build output. */
const project = () => { const d = tempDir("roguescientist-test-repo-"); git(d, "init", "-q"); writeFileSync(join(d, ".gitignore"), "*.log\n"); writeFileSync(join(d, "a.txt"), "a\n"); git(d, "add", "-A"); git(d, "commit", "-qm", "init"); return d }
/** What runs have left in a project's own repository: their branches, and how many worktrees git knows of besides the project itself. */
const leftIn = (repo: string) => ({ branches: git(repo, "branch", "--list", "roguescientist/*", "--format=%(refname:short)").split("\n").filter(Boolean).sort(), worktrees: git(repo, "worktree", "list").split("\n").length - 1 })
/** Run with environment variables set, and put them back as they were whatever happens. */
async function withEnv(vars: Record<string, string>, fn: () => Promise<void>) {
  const before = Object.keys(vars).map(k => [k, process.env[k]] as const)
  Object.assign(process.env, vars)
  try { await fn() } finally { for (const [k, v] of before) { if (v === undefined) delete process.env[k]; else process.env[k] = v } }
}
/** Rogue Scientist's home for the length of one test: worktrees are made under it, and never under the real one. */
const withHome = (fn: (home: string) => Promise<void>) => { const home = tempDir("roguescientist-test-home-"); return withEnv({ ROGUESCIENTIST_HOME: home }, () => fn(home)) }
/** A run with worktrees is over a moment before it has dealt with them. This waits for that as well. */
const tidied = (run: Run) => until(() => !Object.keys(run.worktrees).length || !!run.note?.includes("Worktrees kept:"), 15000)
const isolated = (def: WorkflowDef["workflow"]): WorkflowDef["workflow"] => ({ ...def, isolation: "worktree" })

/**
 * An agent that does what its prompt says, one line each, in the directory it was started in. The simulated
 * agent never touches a file, and what a run leaves behind depends on what its agents did.
 *   do: write <file>      leaves a file there that is not committed
 *   do: commit <file>     commits a file on the branch checked out there
 *   do: merge <project>   brings that branch into the project, as a person would after reading it
 *   do: vanish            deletes the directory itself
 *   do: lock              tells git that the worktree there is to stay
 *   do: say <text>        replies with the text
 *   do: ask               asks for a permission once its turn is over, as an agent with work going on in the background does
 *   do: linger            writes a file that git ignores while it is being stopped, as a program closing its log does
 *   do: cling             does not stop when it is told to
 */
let replies = 0 // counted over every conversation: a reply's id is its own, also after the agent was stopped and started again
const acting: Provider = {
  ...simProvider, id: "acting", name: "Acting agent",
  open(o: OpenOptions): AgentSession {
    const em = new Emitter()
    let linger = false, cling = false
    return {
      subscribe: em.subscribe,
      async send(prompt) {
        em.emit({ type: "turn-start" })
        setTimeout(() => {
          const said: string[] = [], home = process.env.ROGUESCIENTIST_HOME
          let ask = false
          for (const [, verb, rest = ""] of prompt.matchAll(/^do: (\w+) ?(.*)$/gm)) {
            if (verb === "write") writeFileSync(join(o.cwd, rest), "work\n")
            else if (verb === "commit") { writeFileSync(join(o.cwd, rest), "work\n"); git(o.cwd, "add", "-A"); git(o.cwd, "commit", "-qm", `add ${rest}`) }
            else if (verb === "merge") git(rest, "merge", "-q", "--ff-only", git(o.cwd, "rev-parse", "--abbrev-ref", "HEAD"))
            else if (verb === "vanish") { if (home && o.cwd.startsWith(join(home, "worktrees") + sep)) rmSync(o.cwd, { recursive: true }) }
            else if (verb === "lock") git(o.cwd, "worktree", "lock", o.cwd)
            else if (verb === "say") said.push(rest)
            else if (verb === "ask") ask = true
            else if (verb === "linger") linger = true
            else if (verb === "cling") cling = true
          }
          em.emit({ type: "text", id: `a${++replies}`, text: said.join("\n") || "Done." })
          em.emit({ type: "turn-end", reason: "completed" })
          if (ask) em.emit({ type: "permission", request: { id: `ask${replies}`, tool: "shell", toolKind: "exec", title: "Run the tests", options: [{ id: "allow", label: "Allow once", kind: "allow" }, { id: "deny", label: "Deny", kind: "deny" }] } })
        }, 1)
      },
      async cancel() {}, async respondPermission() {},
      async close() {
        if (cling) return new Promise<void>(() => {})
        if (linger && existsSync(o.cwd)) writeFileSync(join(o.cwd, "late.log"), "closed\n")
        em.emit({ type: "closed" })
      },
    }
  },
}

describe("collaboration", () => {
  test("sequential handoff passes only the previous result on", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const def: WorkflowDef = { name: "seq", workflow: patternWorkflow("sequential", ["implementer", "reviewer"]), agents: roles() }
    expect(collab.validate(def)).toEqual([])
    const run = collab.start(def, "describe the project", tempDir())
    await finished(collab, run.id)
    expect(run.status).toBe("completed")
    expect(run.steps.map(s => s.status)).toEqual(["completed", "completed"])
    const second = lab.session(run.sessions.reviewer!)!
    const received = second.items.find(i => i.kind === "user") as any
    expect(received.source).toBe("collab")
    expect(received.text).toContain("describe the project"); expect(received.text).toContain("Here is what I found")
    expect(Object.keys(run.sessions).sort()).toEqual(["implementer", "reviewer"])
    expect(run.sessions.implementer).not.toBe(run.sessions.reviewer)
  })
  test("parallel steps overlap in time and both finish", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const run = collab.start({ name: "par", workflow: patternWorkflow("independent", ["implementer", "reviewer"]), agents: roles() }, "summarise", tempDir())
    await until(() => run.steps.every(s => s.status === "running") || run.status !== "running")
    await finished(collab, run.id)
    expect(run.status).toBe("completed")
    const [a, b] = run.steps
    expect(a!.startedAt!).toBeLessThan(b!.endedAt!); expect(b!.startedAt!).toBeLessThan(a!.endedAt!)
  })
  test("implement and review: feedback goes back until the reviewer approves", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const run = collab.start({ name: "review", workflow: patternWorkflow("review", ["implementer", "reviewer"]), agents: roles() }, "strict review of the cache change", tempDir())
    await finished(collab, run.id)
    expect(run.status).toBe("completed")
    const review = run.steps.find(s => s.id === "review")!
    expect(review.rounds).toBe(1) // one revision was requested, then approved
    expect(review.output).toContain("APPROVED")
    const implementer = lab.session(run.sessions.implementer!)!
    const feedback = implementer.items.filter(i => i.kind === "user") as any[]
    expect(feedback).toHaveLength(2)
    expect(feedback[1].text).toContain("CHANGES_REQUESTED")
    const messages = lab.store.collabMessages(run.id)
    expect(messages.some(m => m.type === "review" || m.body.includes("CHANGES_REQUESTED"))).toBe(true)
  })
  test("the stand-in plays its part by the task, not by the workflow's name: it builds, is reviewed, answers the review and is approved", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    // the built-in pattern's own name has the word "review" in it, which used to make its implementer answer like a reviewer
    const run = collab.start({ name: "Implement, then review", workflow: patternWorkflow("review", ["implementer", "reviewer"]), agents: roles() }, "implement expiry for the cache module (strict)", tempDir())
    await finished(collab, run.id)
    expect(run.status).toBe("completed")
    const said = (role: string) => lab.session(run.sessions[role]!)!.items.filter(i => i.kind === "assistant").map(i => (i as any).text as string)
    const [built, fixed] = said("implementer")
    expect(built).toStartWith("Implemented it."); expect(built).not.toContain("CHANGES_REQUESTED")
    expect(fixed).toStartWith("Addressed the review."); expect(fixed).not.toContain("APPROVED")
    const [first, second] = said("reviewer")
    expect(first).toContain("CHANGES_REQUESTED"); expect(second).toContain("APPROVED")
    expect(run.steps.find(s => s.id === "review")!.rounds).toBe(1)
    // a step in plain words is answered about those words, not about the sentence Rogue Scientist puts in front of them
    const plain = collab.start({ name: "seq", workflow: { steps: [{ id: "a", agent: "implementer", task: "summarise the parser" }] }, agents: roles() }, "x", tempDir())
    await finished(collab, plain.id)
    expect(plain.steps[0]!.output).toContain("Here is what I found for **summarise the parser**")
  })
  test("review rounds are bounded", async () => {
    const { lab } = await makeLab({ limits: { max_review_rounds: 0 } as any })
    const collab = new Collab(lab)
    const run = collab.start({ name: "review", workflow: patternWorkflow("review", ["implementer", "reviewer"]), agents: roles() }, "strict review of the cache change", tempDir())
    await finished(collab, run.id)
    expect(run.status).toBe("blocked") // never reported as success when the reviewer did not approve
    expect(run.note).toMatch(/review round/)
    expect(lab.openAttention().some(a => a.kind === "blocked")).toBe(true)
  })
  test("a review ending in NOT APPROVED blocks the run when no revision rounds remain", async () => {
    const { lab, store } = await makeLab({}, [acting])
    const collab = new Collab(lab)
    try {
      const run = collab.start({ name: "review", agents: roles("acting", "acting"), workflow: { limits: { max_review_rounds: 0 }, steps: [
        { id: "implement", agent: "implementer", task: "do: say Implemented." },
        { id: "review", agent: "reviewer", task: "do: say A test still fails.\ndo: say NOT APPROVED", until: "APPROVED", revise: "implement" },
      ] } }, "x", tempDir())
      await finished(collab, run.id)
      expect(run.status).toBe("blocked")
      expect(run.steps[1]).toMatchObject({ status: "blocked", output: "A test still fails.\nNOT APPROVED", rounds: 0 })
      expect(sent(lab, run.sessions.implementer!)).toHaveLength(1)
    } finally { await lab.shutdown(); store.close() }
  })
  test("a failing step is retried within the limit, then the run fails and reaches the inbox", async () => {
    const { lab } = await makeLab({ limits: { max_retries: 1 } as any })
    const collab = new Collab(lab)
    const run = collab.start({ name: "seq", workflow: { steps: [{ id: "a", agent: "implementer", task: "this must fail" }, { id: "b", agent: "reviewer", task: "{{steps.a.output}}" }] }, agents: roles() }, "x", tempDir())
    await finished(collab, run.id)
    expect(run.status).toBe("failed")
    expect(run.steps[0]!.attempts).toBe(2)
    expect(run.steps[1]!.status).toBe("cancelled")
    expect(lab.openAttention().some(a => a.kind === "failed" && a.title.includes("seq"))).toBe(true)
  })
  test("cancel stops running agents and marks the run", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const run = collab.start({ name: "slow", workflow: { steps: [{ id: "a", agent: "implementer", task: "slow work" }] }, agents: roles() }, "x", tempDir())
    await until(() => run.steps[0]!.status === "running" && !!run.sessions.implementer)
    await collab.cancel(run.id)
    expect(run.status).toBe("cancelled")
    await until(() => lab.session(run.sessions.implementer!)!.record.status === "idle")
  })
  test("a stopped run sends nothing more, also not a step that was waiting for its agent to be free", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const run = collab.start({ name: "par", workflow: { steps: [{ id: "a", agent: "implementer", parallel: "g", task: "slow work one" }, { id: "b", agent: "implementer", parallel: "g", task: "slow work two" }] }, agents: roles() }, "x", tempDir())
    await until(() => lab.session(run.sessions.implementer ?? "")?.record.status === "working")
    await collab.cancel(run.id)
    await until(() => lab.session(run.sessions.implementer!)!.record.status === "idle")
    await sleep(150) // long enough for a prompt that must not be sent to have been sent
    expect(lab.session(run.sessions.implementer!)!.record.status).toBe("idle")
    expect(sent(lab, run.sessions.implementer!)).toHaveLength(1)
    expect(run.status).toBe("cancelled"); expect(run.steps.map(s => s.status)).toEqual(["cancelled", "cancelled"])
  })
  test("a stopped run sends nothing more, also not a step that was waiting behind the person's own message", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const run = collab.start({ name: "seq", workflow: { steps: [{ id: "a", agent: "implementer", task: "summarise" }, { id: "b", agent: "implementer", task: "slow second step" }] }, agents: roles() }, "x", tempDir())
    await asSoonAs(() => lab.session(run.sessions.implementer ?? "")?.record.status === "working")
    const id = run.sessions.implementer!
    void lab.send(id, "slow extra work from the person at the keyboard") // queued: it starts when the first step ends
    await until(() => run.steps[1]!.status === "running" && sent(lab, id).length === 2) // the second step now waits behind it
    await collab.cancel(run.id)
    await until(() => lab.session(id)!.record.status === "idle")
    await sleep(150)
    expect(lab.session(id)!.record.status).toBe("idle")
    expect(sent(lab, id)).toHaveLength(2); expect(sent(lab, id)[1]).toContain("from the person") // the first step and the person's message: the second step was never sent
    expect(run.steps.map(s => s.status)).toEqual(["completed", "cancelled"])
  })
  test("stopping one agent of a run is respected: it is not started again, and the run ends as stopped", async () => {
    const { lab } = await makeLab({ limits: { max_retries: 3 } as any })
    const collab = new Collab(lab)
    const run = collab.start({ name: "seq", workflow: { steps: [{ id: "a", agent: "implementer", task: "slow work" }, { id: "b", agent: "reviewer", task: "{{steps.a.output}}" }] }, agents: roles() }, "x", tempDir())
    await until(() => run.steps[0]!.status === "running" && lab.session(run.sessions.implementer ?? "")?.record.status === "working")
    await lab.cancel(run.sessions.implementer!) // the person presses stop in that agent's pane, not on the run
    await finished(collab, run.id)
    expect(run.status).toBe("cancelled")
    expect(run.steps[0]).toMatchObject({ status: "cancelled", attempts: 1 }) // retries are for failures, never for a stop
    expect(run.steps[1]!.status).toBe("cancelled")
    expect(run.sessions.reviewer).toBeUndefined() // the next agent was never started
    expect(run.note).toContain("implementer"); expect(run.note).toContain("stopped by you")
    const sent = lab.session(run.sessions.implementer!)!.items.filter(i => i.kind === "user")
    expect(sent).toHaveLength(1)
  })
  test("stopping one of two agents working side by side lets the other finish", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const run = collab.start({ name: "par", workflow: { steps: [{ id: "a", agent: "implementer", parallel: "g", task: "slow work" }, { id: "b", agent: "reviewer", parallel: "g", task: "summarise" }] }, agents: roles() }, "x", tempDir())
    await until(() => run.steps.every(s => s.status === "running") && lab.session(run.sessions.implementer ?? "")?.record.status === "working")
    await lab.cancel(run.sessions.implementer!)
    await finished(collab, run.id)
    expect(run.steps.map(s => s.status)).toEqual(["cancelled", "completed"])
    expect(run.steps[1]!.output).toContain("Here is what I found")
    expect(run.status).toBe("cancelled")
  })
  test("an agent stopped while it waited for a free slot is recorded as stopped, not as finished with nothing to say", async () => {
    const { lab } = await makeLab({ limits: { max_concurrent_agents: 1 } as any })
    const collab = new Collab(lab)
    const run = collab.start({ name: "par", workflow: { steps: [
      { id: "a", agent: "implementer", parallel: "g", task: "summarise the parser" },
      { id: "b", agent: "reviewer", parallel: "g", task: "summarise the cache" },
      { id: "c", agent: "implementer", task: "Combine.\nA:\n{{steps.a.output}}\nB:\n{{steps.b.output}}" },
    ] }, agents: roles() }, "x", tempDir())
    await asSoonAs(() => !!lab.session(run.sessions.reviewer ?? "")?.queued)
    await lab.cancel(run.sessions.reviewer!) // the person presses stop in the pane of the agent that has not started yet
    await finished(collab, run.id)
    expect(run.steps.map(s => s.status)).toEqual(["completed", "cancelled", "cancelled"]) // and nothing is combined from a result that is missing
    expect(run.steps[1]!.output).toBeUndefined()
    expect(run.status).toBe("cancelled"); expect(run.note).toContain("reviewer"); expect(run.note).toContain("stopped by you")
    expect(sent(lab, run.sessions.implementer!)).toHaveLength(1)
  })
  test("Rogue Scientist's own time limit on a turn fails the step without starting it again", async () => {
    const { lab } = await makeLab({ limits: { max_retries: 3, max_turn_minutes: 0.0005 } as any }) // 30 ms
    const collab = new Collab(lab)
    const run = collab.start({ name: "one", workflow: { steps: [{ id: "a", agent: "implementer", task: "slow work" }] }, agents: roles() }, "x", tempDir())
    await finished(collab, run.id)
    expect(run.status).toBe("failed") // nobody chose this stop, so it is reported, not filed as a choice
    expect(run.steps[0]).toMatchObject({ status: "failed", attempts: 1 })
    expect(run.note).toContain("the most limits.max_turn_minutes allows")
    expect(lab.openAttention().some(a => a.kind === "failed")).toBe(true)
  })
  test("a person talking to an agent mid-run does not have their answer taken for the step's result", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const run = collab.start({ name: "seq", workflow: { steps: [{ id: "a", agent: "implementer", task: "slow work" }, { id: "b", agent: "implementer", task: "second step: summarise" }] }, agents: roles() }, "x", tempDir())
    await until(() => lab.session(run.sessions.implementer ?? "")?.record.status === "working")
    const id = run.sessions.implementer!
    void lab.send(id, "a question from the person at the keyboard") // typed into the agent's pane while it works: queued
    await finished(collab, run.id)
    expect(run.status).toBe("completed")
    const s = lab.session(id)!
    const prompts = s.items.filter(i => i.kind === "user").map(i => (i as any).text as string)
    expect(prompts).toHaveLength(3)
    expect(prompts[1]).toContain("a question from the person") // it ran right after the first step, as queued messages do
    expect(prompts[2]).toContain("second step") // and the run waited for it instead of piling on
    expect(s.items.some(i => i.kind === "notice" && i.text.includes("second step"))).toBe(false) // the step was never left in the queue
    // the second step's result is the answer to the second step's prompt
    const answers = s.items.filter(i => i.kind === "assistant").map(i => (i as any).text as string)
    expect(run.steps[1]!.output!.trim()).toBe(answers[answers.length - 1]!.trim())
    expect(run.steps[1]!.output).toContain("second step: summarise") // the scripted agent echoes the start of the task it answers
    expect(run.steps[1]!.output).not.toContain("a question from the person")
  })
  test("a message the person queued for an agent does not empty the result of the step it was working on", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const run = collab.start({ name: "seq", workflow: patternWorkflow("sequential", ["implementer", "reviewer"]), agents: roles() }, "summarise the parser", tempDir())
    await asSoonAs(() => lab.session(run.sessions.implementer ?? "")?.record.status === "working")
    const id = run.sessions.implementer!
    void lab.send(id, "a follow-up from the person at the keyboard") // queued, and started the moment the step's turn ends
    await finished(collab, run.id)
    expect(run.status).toBe("completed")
    expect(sent(lab, id)[1]).toBe("a follow-up from the person at the keyboard")
    // the step's result is the agent's answer to the step, whatever was sent to it afterwards
    const answers = lab.session(id)!.items.filter(i => i.kind === "assistant").map(i => ((i as any).text as string).trim())
    expect(run.steps[0]!.output).toBe(answers[0]!); expect(run.steps[0]!.output).toContain("Here is what I found")
    expect(sent(lab, run.sessions.reviewer!)[0]).toContain("Previous agent's result:\nHere is what I found") // and the next agent is handed it
  })
  test("the same while a review is being written: the verdict is read, and no revision is asked for", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const run = collab.start({ name: "review", workflow: patternWorkflow("review", ["implementer", "reviewer"]), agents: roles() }, "look at the cache change", tempDir())
    await asSoonAs(() => lab.session(run.sessions.reviewer ?? "")?.record.status === "working")
    void lab.send(run.sessions.reviewer!, "a follow-up from the person at the keyboard")
    await finished(collab, run.id)
    expect(run.status).toBe("completed")
    const review = run.steps.find(s => s.id === "review")!
    expect(review.output).toContain("APPROVED")
    expect(review.rounds).toBe(0) // approved the first time
    expect(sent(lab, run.sessions.implementer!)).toHaveLength(1) // so the implementer was not sent feedback with nothing in it
    expect(sent(lab, run.sessions.reviewer!)[1]).toBe("a follow-up from the person at the keyboard") // and the person's message did start behind the review
  })
  test("two steps of one agent that run together each keep their own result", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const def: WorkflowDef = { name: "par", workflow: { steps: [
      { id: "first", agent: "implementer", parallel: "g", task: "summarise the parser" },
      { id: "second", agent: "implementer", parallel: "g", task: "one question about the cache" },
      { id: "compare", agent: "reviewer", task: "Compare.\nA:\n{{steps.first.output}}\nB:\n{{steps.second.output}}" },
    ] }, agents: roles() }
    expect(collab.validate(def)).toEqual([])
    const run = collab.start(def, "x", tempDir())
    await finished(collab, run.id)
    expect(run.status).toBe("completed")
    expect(sent(lab, run.sessions.implementer!)).toHaveLength(2) // one after the other, in the one conversation the agent has
    expect(run.steps[0]!.output).toStartWith("Here is what I found")
    expect(run.steps[1]!.output).toBe("Before I continue: should the cache be per-project or global?")
    const compared = sent(lab, run.sessions.reviewer!)[0]!
    expect(compared).toContain("A:\nHere is what I found"); expect(compared).toEndWith("B:\nBefore I continue: should the cache be per-project or global?")
  })
  test("two agents asking at once both reach the inbox and are answered separately", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const run = collab.start({ name: "par", workflow: patternWorkflow("independent", ["implementer", "reviewer"]), agents: roles() }, "edit the cache module", tempDir())
    await until(() => lab.openAttention().filter(a => a.kind === "permission").length === 2)
    const [a, b] = [run.sessions.implementer!, run.sessions.reviewer!]
    expect(lab.session(a)!.record.status).toBe("waiting"); expect(lab.session(b)!.record.status).toBe("waiting")
    await lab.respondPermission(a, lab.session(a)!.pending[0]!.id, "allow")
    await until(() => lab.session(a)!.record.status !== "waiting")
    expect(lab.session(b)!.record.status).toBe("waiting") // one answer never counts for the other agent
    expect(lab.openAttention().filter(x => x.kind === "permission")).toHaveLength(1)
    await lab.respondPermission(b, lab.session(b)!.pending[0]!.id, "deny")
    await finished(collab, run.id)
    expect(run.status).toBe("completed")
    expect(run.steps[0]!.output).toContain("now ignores expired entries"); expect(run.steps[1]!.output).toContain("left the file unchanged")
  })
  test("with room for one agent at a time, agents that would run together take turns and all finish", async () => {
    const { lab } = await makeLab({ limits: { max_concurrent_agents: 1 } as any })
    const collab = new Collab(lab)
    const run = collab.start({ name: "par", workflow: patternWorkflow("independent", ["implementer", "reviewer"]), agents: roles() }, "summarise", tempDir())
    let most = 0
    const watch = setInterval(() => { most = Math.max(most, lab.activeSessions().filter(s => s.record.status === "working" && !s.queued).length) }, 1)
    await finished(collab, run.id)
    clearInterval(watch)
    expect(run.status).toBe("completed")
    expect(most).toBe(1)
  })
  test("one agent failing next to another: the other still finishes and the run reports the failure", async () => {
    const { lab } = await makeLab({ limits: { max_retries: 0 } as any })
    const collab = new Collab(lab)
    const run = collab.start({ name: "par", workflow: { steps: [{ id: "a", agent: "implementer", parallel: "g", task: "this must fail" }, { id: "b", agent: "reviewer", parallel: "g", task: "summarise" }] }, agents: roles() }, "x", tempDir())
    await finished(collab, run.id)
    expect(run.steps.map(s => s.status)).toEqual(["failed", "completed"])
    expect(run.status).toBe("failed"); expect(run.note).toContain("Step a failed")
  })
  test("the run time limit stops every agent of the run", async () => {
    const { lab } = await makeLab({ limits: { max_run_minutes: 0.001 } as any }) // 60 ms
    const collab = new Collab(lab)
    const run = collab.start({ name: "par", workflow: { steps: [{ id: "a", agent: "implementer", parallel: "g", task: "slow work" }, { id: "b", agent: "reviewer", parallel: "g", task: "slow work too" }] }, agents: roles() }, "x", tempDir())
    await finished(collab, run.id)
    expect(run.status).toBe("cancelled"); expect(run.note).toContain("run limit")
    await until(() => Object.values(run.sessions).every(id => lab.session(id)!.record.status === "idle"))
  })
  test("a run stopped by its time limit reaches the inbox; one the person stopped does not", async () => {
    const def: WorkflowDef = { name: "one", workflow: { steps: [{ id: "a", agent: "implementer", task: "slow work" }] }, agents: roles() }
    const { lab, store } = await makeLab({ limits: { max_run_minutes: 0.001 } as any }) // 60 ms
    const collab = new Collab(lab)
    const run = collab.start(def, "x", tempDir())
    await finished(collab, run.id)
    expect(run.status).toBe("cancelled")
    // the activity log says who stopped the turn: here Rogue Scientist did, at the limit, and not the person
    // (a path ended at its hour was logged as stopped by the person, in a run on soil photos, 2026-12-16)
    const stoppedBy = (s: Store, id: string) => s.events({ sessionId: id, type: "cancel.requested" }).map(e => [e.source, e.summary])
    expect(stoppedBy(store, run.sessions.implementer!)).toEqual([["roguescientist", "Rogue Scientist stopped the turn"]])
    const told = lab.openAttention().filter(a => a.title.startsWith("Workflow"))
    expect(told).toHaveLength(1) // nobody chose this stop, so it is reported like a failure, once
    expect(told[0]).toMatchObject({ kind: "failed", title: "Workflow one stopped at its time limit", detail: "Stopped at the 0.001 minute run limit.", sessionId: run.sessions.implementer! })
    // stopped by the person long before the limit: they know, and nothing is added
    const made = await makeLab({ limits: { max_run_minutes: 5 } as any }), other = made.lab, theirs = new Collab(other)
    const stopped = theirs.start(def, "x", tempDir())
    await until(() => other.session(stopped.sessions.implementer ?? "")?.record.status === "working")
    await theirs.cancel(stopped.id)
    await until(() => other.session(stopped.sessions.implementer!)!.record.status === "idle")
    expect(stopped.status).toBe("cancelled"); expect(other.openAttention()).toEqual([])
    expect(stoppedBy(made.store, stopped.sessions.implementer!)).toEqual([["user", "Cancel requested"]])
  })
  test("a run time limit longer than one timer can hold does not stop the run at once", async () => {
    const { lab } = await makeLab({ limits: { max_run_minutes: 99_999 } as any }) // more milliseconds than a timer takes
    const collab = new Collab(lab)
    const run = collab.start({ name: "seq", workflow: patternWorkflow("sequential", ["implementer"]), agents: roles() }, "describe the project", tempDir())
    await finished(collab, run.id)
    expect(run.status).toBe("completed"); expect(run.note).toBeUndefined()
    expect(run.steps[0]!.output).toStartWith("Here is what I found")
  })
  test("validation catches undefined agents and unavailable runtimes before anything runs", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const problems = collab.validate({ name: "x", workflow: { steps: [{ agent: "ghost", task: "a" }, { agent: "implementer", task: "b" }] }, agents: { implementer: { runtime: "not-installed" } } })
    expect(problems).toHaveLength(2)
    expect(problems.join(" ")).toContain("ghost"); expect(problems.join(" ")).toContain("not-installed")
  })
  test("a name that every object answers to is not taken for an agent or a runtime", async () => {
    expect(providerForRuntime("claude-code")).toBe("claude"); expect(providerForRuntime("constructor")).toBe("constructor"); expect(providerForRuntime("toString")).toBe("toString")
    const { lab } = await makeLab({}, [simProvider, acting])
    const collab = new Collab(lab)
    expect(collab.validate({ name: "x", workflow: { steps: [{ agent: "constructor", task: "a" }] }, agents: {} })).toEqual(['Step step1: agent "constructor" is not defined.'])
    // an agent may address a message to any name it likes: one that is no agent of the run is dropped, and the run goes on
    const run = collab.start({ name: "msg", workflow: { peer_messages: true, steps: [{ id: "a", agent: "implementer", task: 'do: say <roguescientist-message to="constructor">hello</roguescientist-message>' }] }, agents: roles("acting") }, "x", tempDir())
    await finished(collab, run.id)
    expect(run.status).toBe("completed"); expect(run.messages).toBe(0)
    expect(Object.keys(run.sessions)).toEqual(["implementer"])
    // and a step for such a name, started without being checked first, fails saying so
    const lost = collab.start({ name: "x", workflow: { steps: [{ agent: "constructor", task: "a" }] }, agents: roles() }, "x", tempDir())
    await finished(collab, lost.id)
    expect(lost).toMatchObject({ status: "failed", note: 'Step step1 failed: agent "constructor" is not defined', sessions: {} })
    expect(lost.steps[0]!.sessionId).toBeUndefined()
  })
  test("steps written without an id: only the first is given the request unasked", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const run = collab.start({ name: "w", workflow: { steps: [
      { agent: "implementer", task: "First task." },
      { agent: "reviewer", task: "Reply with the single word READY. You are given nothing else." },
      { agent: "implementer", task: "Third task." },
      { agent: "reviewer", task: "Fourth task, which asks for it: {{input}}" },
    ] }, agents: roles() }, "the customer list is in customers.csv", tempDir())
    await finished(collab, run.id)
    expect(run.status).toBe("completed"); expect(run.steps.map(s => s.id)).toEqual(["step1", "step2", "step3", "step4"])
    const [first, third] = sent(lab, run.sessions.implementer!), [second, fourth] = sent(lab, run.sessions.reviewer!)
    expect([first, second, third, fourth].map(p => p!.includes("customers.csv"))).toEqual([true, false, false, true])
    expect(second).toEndWith("You are given nothing else.")
  })
  test("explicit share sends exactly the chosen text to the other agent", async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab)
    const a = lab.createSession({ target: { provider: "sim" }, cwd: tempDir(), title: "A" }), b = lab.createSession({ target: { provider: "sim" }, cwd: tempDir(), title: "B" })
    await collab.share(a.record.id, b.record.id, "only this sentence")
    await lab.waitForTurn(b.record.id)
    const got = b.items.find(i => i.kind === "user") as any
    expect(got.source).toBe("collab"); expect(got.text).toContain("only this sentence")
    expect(a.items).toHaveLength(0) // nothing flowed the other way
  })
  test("a message from one agent to another is delivered, and the answer goes back", async () => {
    const { lab } = await makeLab({}, [simProvider, acting])
    const collab = new Collab(lab)
    const run = collab.start({ name: "msg", workflow: { peer_messages: true, steps: [{ id: "a", agent: "implementer", task: 'do: say <roguescientist-message to="reviewer" type="delegate">summarise the cache</roguescientist-message>' }] }, agents: roles("acting") }, "x", tempDir())
    await finished(collab, run.id)
    expect(run.status).toBe("completed"); expect(run.messages).toBe(2) // the message, and the answer to it
    expect(lab.session(run.sessions.reviewer!)!.items.find(i => i.kind === "user")).toMatchObject({ source: "collab", from: "implementer", text: 'Message from "implementer" (delegate):\n\nsummarise the cache' })
    const got = sent(lab, run.sessions.implementer!)
    expect(got).toHaveLength(2); expect(got[1]).toStartWith('Reply from "reviewer":\n\nHere is what I found')
  })
  test("message and blocker markup", () => {
    expect(parseMessages('hi <roguescientist-message to="reviewer" type="question">is X ok?</roguescientist-message> bye')).toEqual([{ to: "reviewer", type: "question", body: "is X ok?" }])
    expect(parseBlocker("I cannot go on <roguescientist-blocker>missing API key</roguescientist-blocker>")).toBe("missing API key")
    expect(parseBlocker("all good")).toBeUndefined()
  })
  test("message and blocker markup is read as it always was, whatever the text around it", () => {
    // the two patterns the readers replaced, kept here as the definition of what counts as a message and as a blocker
    const messages = (text: string) => [...text.matchAll(/<roguescientist-message\s+([^>]*)>([\s\S]*?)<\/roguescientist-message>/g)].flatMap(m => {
      const to = /to="([^"]+)"/.exec(m[1]!)?.[1], type = /type="([^"]+)"/.exec(m[1]!)?.[1] ?? "message"
      return to && m[2]!.trim() ? [{ to, type, body: m[2]!.trim() }] : []
    })
    const blocker = (text: string) => /<roguescientist-blocker>([\s\S]*?)<\/roguescientist-blocker>/.exec(text)?.[1]?.trim()
    const parts = ['<roguescientist-message to="a">', '<roguescientist-message\n type="delegate" to="b">', "<roguescientist-message", "</roguescientist-message>", "</roguescientist-message>", "<roguescientist-blocker>", "</roguescientist-blocker>", ' to="c"', ' type="x"', " to=", '"', ">", "<", " ", "\n", "\u00a0", "some text", "<roguescientist-message>", "<roguescientist-messages"]
    let seed = 7 // the same texts every time
    const next = (n: number) => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n }
    const differ: string[] = []
    let withMessage = 0, withBlocker = 0
    for (let i = 0; i < 20_000; i++) {
      const text = Array.from({ length: next(16) }, () => parts[next(parts.length)]!).join("")
      const want = messages(text), block = blocker(text)
      if (want.length) withMessage++
      if (block !== undefined) withBlocker++
      if (JSON.stringify(parseMessages(text)) !== JSON.stringify(want) || parseBlocker(text) !== block) differ.push(text)
    }
    expect(differ).toEqual([])
    expect(withMessage).toBeGreaterThan(0); expect(withBlocker).toBeGreaterThan(0) // the texts did hold both kinds
  })
  test("a reply full of tags that are never closed is read in a moment", () => {
    const quickest = (fn: () => unknown) => Math.min(...[0, 1, 2].map(() => { const t = performance.now(); fn(); return performance.now() - t }))
    // 32,000 of each took seconds to read before, and four times as long for twice as many
    for (const text of ['<roguescientist-message to="a">', "<roguescientist-message ", "<roguescientist-message", "<roguescientist-blocker>"].map(tag => tag.repeat(32_000))) {
      expect(quickest(() => parseMessages(text))).toBeLessThan(500)
      expect(quickest(() => parseBlocker(text))).toBeLessThan(500)
      expect(parseMessages(text)).toEqual([]); expect(parseBlocker(text)).toBeUndefined()
    }
  }, 120_000)
  test("a run that was in progress when the program stopped is recorded as interrupted on the next start", async () => {
    const dir = tempDir()
    const first = await makeLab({}, undefined, dir)
    const before = new Collab(first.lab)
    const done = before.start({ name: "seq", workflow: patternWorkflow("sequential", ["implementer"]), agents: roles() }, "describe the project", tempDir())
    await finished(before, done.id)
    const run = before.start({ name: "seq", workflow: patternWorkflow("sequential", ["implementer", "reviewer"]), agents: roles() }, "slow count please", tempDir())
    await until(() => run.steps[0]!.status === "running")
    first.store.close() // the program dies here: no shutdown, nothing is told about it

    const second = await makeLab({}, undefined, dir) // the next start, over the same database
    const after = new Collab(second.lab)
    const seen = after.runs.get(run.id)!
    expect(seen.status).toBe("interrupted")
    expect(seen.note).toContain("closed while this run was in progress")
    expect(seen.steps.map(s => s.status)).toEqual(["cancelled", "pending"]) // nothing is shown as still running
    expect(after.runs.get(done.id)!.status).toBe("completed") // finished runs are left as they were
    // and it is recorded, not just corrected in memory: a third start reads the same
    const third = new Collab((await makeLab({}, undefined, dir)).lab)
    expect(third.runs.get(run.id)!.status).toBe("interrupted")
    expect(third.list().map(r => r.id)).toEqual([run.id, done.id])
    await first.lab.shutdown() // stop the first program's agent; it can no longer write anywhere
    expect(third.runs.get(run.id)!.status).toBe("interrupted")
  })
  test("a run another Rogue Scientist is carrying out is shown as running, cannot be stopped from here, and is followed to its end", async () => {
    const dir = tempDir()
    const first = await makeLab({}, undefined, dir)
    const owner = new Collab(first.lab)
    const run = owner.start({ name: "seq", workflow: patternWorkflow("sequential", ["implementer", "reviewer"]), agents: roles() }, "slow count please", tempDir())
    await until(() => run.steps[0]!.status === "running")
    const stored = () => first.store.runs(5).find(r => r.id === run.id)!

    const second = await makeLab({}, undefined, dir) // a second window, or "roguescientist status", over the same database
    const watcher = new Collab(second.lab)
    expect(watcher.get(run.id)!.status).toBe("running") // it used to be recorded as interrupted by whoever started next
    expect(watcher.get(run.id)!.steps[0]!.status).toBe("running")
    expect(watcher.runsElsewhere(run.id)).toBe(true)
    expect(owner.runsElsewhere(run.id)).toBe(false)
    expect(stored().status).toBe("running")
    expect((stored().data as Run).note).toBeUndefined()

    await watcher.cancel(run.id) // not this window's to stop
    expect(watcher.retry(run.id)).toBeUndefined()
    expect(run.status).toBe("running")
    expect(watcher.get(run.id)!.status).toBe("running")
    expect(stored().status).toBe("running")

    await until(() => run.status !== "running", 20_000) // two slow steps
    expect(run.status).toBe("completed")
    await until(() => watcher.get(run.id)!.status !== "running")
    expect(watcher.get(run.id)!.status).toBe("completed")
    expect(watcher.get(run.id)!.steps.map(s => s.status)).toEqual(["completed", "completed"])
    expect(watcher.runsElsewhere(run.id)).toBe(false)
    expect((stored().data as Run).owner).toBeUndefined() // a run that is over is nobody's
    await first.lab.shutdown(); await second.lab.shutdown()
  }, 30_000)
  test("when the Rogue Scientist that was carrying a run out is gone, another one that is open records it as interrupted", async () => {
    const dir = tempDir()
    const first = await makeLab({}, undefined, dir)
    const run = new Collab(first.lab).start({ name: "seq", workflow: patternWorkflow("sequential", ["implementer", "reviewer"]), agents: roles() }, "slow count please", tempDir())
    await until(() => run.steps[0]!.status === "running")
    const second = await makeLab({}, undefined, dir)
    const watcher = new Collab(second.lab)
    expect(watcher.runsElsewhere(run.id)).toBe(true)

    first.store.close() // the first program dies here: no shutdown, nothing is told about it
    await until(() => watcher.get(run.id)!.status === "interrupted")
    expect(watcher.get(run.id)!.note).toContain("closed while this run was in progress")
    expect(watcher.get(run.id)!.steps.map(s => s.status)).toEqual(["cancelled", "pending"])
    expect(watcher.runsElsewhere(run.id)).toBe(false)
    expect(second.store.runs(5).find(r => r.id === run.id)!.status).toBe("interrupted") // recorded, not only shown
    await first.lab.shutdown(); await second.lab.shutdown()
  }, 30_000)
  test("a database that cannot be written does not throw into whoever starts a run: the run fails and says which file", async () => {
    const { lab, store, dir } = await makeLab()
    const collab = new Collab(lab)
    store.db.exec("PRAGMA query_only = ON") // every write fails from here on, as with a read-only file or a full disk
    const run = collab.start({ name: "seq", workflow: patternWorkflow("sequential", ["implementer"]), agents: roles() }, "describe the project", tempDir()) // this used to throw
    await finished(collab, run.id)
    expect(run.status).toBe("failed")
    expect(run.steps[0]!.error).toContain(`Could not write to Rogue Scientist's database (${join(dir, "roguescientist.db")})`)
    expect(collab.list().map(r => r.id)).toEqual([run.id])
    store.db.exec("PRAGMA query_only = OFF")
    await lab.shutdown()
  }, 30_000)
})

describe("collaboration: a worktree for each agent", () => {
  const two = (): WorkflowDef => ({ name: "iso", workflow: isolated(patternWorkflow("independent", ["implementer", "reviewer"])), agents: roles() })

  test("each agent works in its own checkout, and a run that left nothing in them takes them away again", () => withHome(async home => {
    const { lab } = await makeLab()
    const repo = project(), collab = new Collab(lab)
    expect(collab.validate(two(), repo)).toEqual([])
    const seen: Record<string, { cwd: string; file: boolean; branch: string }> = {}
    collab.onSession = (_run, role, id) => { const cwd = lab.session(id)!.record.cwd; seen[role] = { cwd, file: existsSync(join(cwd, "a.txt")), branch: git(cwd, "rev-parse", "--abbrev-ref", "HEAD") } }
    const run = collab.start(two(), "summarise", repo)
    await finished(collab, run.id)
    expect(run.status).toBe("completed")
    for (const role of ["implementer", "reviewer"]) expect(seen[role]).toEqual({ cwd: join(home, "worktrees", run.id, role), file: true, branch: `roguescientist/${run.id}/${role}` })
    // the agents only read, so nothing of the run stays in the project's repository or under Rogue Scientist's home
    await tidied(run)
    expect(run.worktrees).toEqual({})
    expect(leftIn(repo)).toEqual({ branches: [], worktrees: 0 })
    expect(existsSync(join(home, "worktrees", run.id))).toBe(false)
    for (const id of Object.values(run.sessions)) {
      expect(lab.session(id)!.conn).toBeUndefined() // no agent is left running in a directory that is gone
      expect(toldGone(lab, id)).toBe(true) // and its conversation says why it cannot go on from there
    }
    expect((lab.store.runs(5).find(r => r.id === run.id)!.data as Run).worktrees).toEqual({}) // the stored run lists only what exists
  }), 20_000)

  test("two steps of one agent that run together share its one conversation and its one worktree", () => withHome(async home => {
    const { lab } = await makeLab()
    const repo = project(), collab = new Collab(lab)
    const made: string[] = []
    collab.onSession = (_run, _role, id) => { made.push(lab.session(id)!.record.cwd) }
    const run = collab.start({ name: "iso", workflow: { isolation: "worktree", steps: [{ id: "a", agent: "implementer", parallel: "g", task: "summarise one" }, { id: "b", agent: "implementer", parallel: "g", task: "summarise two" }] }, agents: roles() }, "x", repo)
    await finished(collab, run.id)
    expect(run.status).toBe("completed")
    expect(made).toEqual([join(home, "worktrees", run.id, "implementer")]) // made once, and not in the project's own directory
    expect(lab.recentSessions(50).filter(s => s.runId === run.id)).toHaveLength(1)
    expect(run.steps.map(s => s.output?.startsWith("Here is what I found"))).toEqual([true, true])
    await tidied(run)
    expect(leftIn(repo)).toEqual({ branches: [], worktrees: 0 })
  }), 20_000)

  test("the reviewer receives committed and untracked changes from the named producer's worktree", () => withHome(async home => {
    const { lab, store } = await makeLab({}, [acting])
    const repo = project(), base = git(repo, "rev-parse", "HEAD"), collab = new Collab(lab)
    try {
      const run = collab.start({ name: "handoff", agents: { planner: { runtime: "acting" }, ...roles("acting", "acting") }, workflow: { isolation: "worktree", steps: [
        { id: "plan", agent: "planner", task: "do: write plan.txt" },
        { id: "implement", agent: "implementer", task: "do: commit committed.txt\ndo: write draft.txt" },
        { id: "check", agent: "planner", task: "do: say Ready for review." },
        { id: "review", agent: "reviewer", task: "Review the named implementer's result.", share: ["implement", "diff"] },
      ] } }, "x", repo)
      await finished(collab, run.id)
      await tidied(run)
      expect(run.status).toBe("completed")
      const prompt = sent(lab, run.sessions.reviewer!)[0]!
      expect(prompt).toContain(`Worktree: ${join(home, "worktrees", run.id, "implementer")}\nStarting commit: ${base}`)
      for (const name of ["committed.txt", "draft.txt"]) expect(prompt).toContain(`+++ b/${name}\n@@ -0,0 +1 @@\n+work`)
      expect(prompt).not.toContain("plan.txt")
    } finally { await lab.shutdown(); store.close() }
  }), 20_000)

  test("work an agent left behind is kept, and the run says where each piece of it is", () => withHome(async home => {
    const { lab } = await makeLab({}, [simProvider, acting])
    const repo = project(), collab = new Collab(lab)
    const tasks = { writer: "do: write notes.txt", builder: "do: write build.log", committer: "do: commit c.txt", merger: `do: commit m.txt\ndo: merge ${repo}`, reader: "do: say nothing to change" }
    const run = collab.start({ name: "work", workflow: { isolation: "worktree", steps: Object.entries(tasks).map(([agent, task]) => ({ id: agent, agent, task })) }, agents: Object.fromEntries(Object.keys(tasks).map(r => [r, { runtime: "acting" }])) }, "x", repo)
    await finished(collab, run.id); await tidied(run)
    expect(run.status).toBe("completed")
    const dir = (role: string) => join(home, "worktrees", run.id, role)
    const kept = { writer: "it holds files that are not committed", builder: "it holds files that are not committed", committer: "it has a commit that is not merged" }
    expect(run.worktrees).toEqual(Object.fromEntries(Object.keys(kept).map(r => [r, dir(r)])))
    // an untracked file, a file git ignores, and a commit nobody merged: each is still there
    expect(existsSync(join(dir("writer"), "notes.txt"))).toBe(true); expect(existsSync(join(dir("builder"), "build.log"))).toBe(true)
    expect(git(repo, "log", "--format=%s", "-1", `roguescientist/${run.id}/committer`)).toBe("add c.txt")
    expect(leftIn(repo)).toEqual({ branches: Object.keys(kept).map(r => `roguescientist/${run.id}/${r}`).sort(), worktrees: 3 })
    expect(run.note).toBe(`Worktrees kept: ${Object.entries(kept).map(([r, why]) => `"${r}" in ${tildify(dir(r))} on branch roguescientist/${run.id}/${r} (${why})`).join("; ")}. Remove one you no longer need with "git worktree remove" and "git branch -d" in ${tildify(repo)}.`)
    expect((lab.store.runs(5).find(r => r.id === run.id)!.data as Run).note).toBe(run.note!) // and still says so after a restart
    // merged work is in the project, and an agent that changed nothing left nothing: those two are gone
    expect(existsSync(join(repo, "m.txt"))).toBe(true)
    for (const role of ["merger", "reader"]) { expect(existsSync(dir(role))).toBe(false); expect(toldGone(lab, run.sessions[role]!)).toBe(true); expect(lab.session(run.sessions[role]!)!.conn).toBeUndefined() }
    for (const role of Object.keys(kept)) { expect(toldGone(lab, run.sessions[role]!)).toBe(false); expect(lab.session(run.sessions[role]!)!.conn).toBeDefined() } // agents with work to go on from are left alone
  }), 30_000)

  test("a run that did not finish keeps the worktrees its agents used", () => withHome(async home => {
    const { lab } = await makeLab({ limits: { max_retries: 0 } as any })
    const repo = project(), collab = new Collab(lab)
    const run = collab.start({ name: "seq", workflow: { isolation: "worktree", steps: [{ id: "a", agent: "implementer", task: "this must fail" }, { id: "b", agent: "reviewer", task: "{{steps.a.output}}" }] }, agents: roles() }, "x", repo)
    await finished(collab, run.id); await tidied(run)
    expect(run.status).toBe("failed")
    const dir = join(home, "worktrees", run.id, "implementer")
    expect(run.worktrees).toEqual({ implementer: dir }) // the reviewer never started: its worktree held nothing and is gone
    expect(existsSync(join(dir, "a.txt"))).toBe(true); expect(existsSync(join(home, "worktrees", run.id, "reviewer"))).toBe(false)
    expect(leftIn(repo)).toEqual({ branches: [`roguescientist/${run.id}/implementer`], worktrees: 1 })
    const [why, where] = run.note!.split("\n")
    expect(why).toStartWith("Step a failed")
    expect(where).toBe(`Worktrees kept: "implementer" in ${tildify(dir)} on branch roguescientist/${run.id}/implementer (the run did not finish). Remove one you no longer need with "git worktree remove" and "git branch -d" in ${tildify(repo)}.`)
    expect(toldGone(lab, run.sessions.implementer!)).toBe(false)
  }), 20_000)

  test("an agent the person is still talking to keeps its worktree when the run ends", () => withHome(async home => {
    const { lab } = await makeLab()
    const repo = project(), collab = new Collab(lab)
    const run = collab.start({ name: "seq", workflow: isolated(patternWorkflow("sequential", ["implementer", "reviewer"])), agents: roles() }, "summarise the parser", repo)
    await asSoonAs(() => lab.session(run.sessions.implementer ?? "")?.record.status === "working")
    const id = run.sessions.implementer!
    void lab.send(id, "slow extra work from the person at the keyboard") // starts when the step ends, and outlasts the run
    await finished(collab, run.id); await tidied(run)
    expect(run.status).toBe("completed")
    const dir = join(home, "worktrees", run.id, "implementer")
    expect(run.worktrees).toEqual({ implementer: dir })
    expect(run.note).toContain(`"implementer" in ${tildify(dir)} on branch roguescientist/${run.id}/implementer (its agent is still working there)`)
    expect(existsSync(join(dir, "a.txt"))).toBe(true)
    expect(lab.session(id)!.record.status).toBe("working"); expect(lab.session(id)!.conn).toBeDefined() // and it was not stopped
    expect(leftIn(repo)).toEqual({ branches: [`roguescientist/${run.id}/implementer`], worktrees: 1 })
    await lab.cancel(id)
  }), 20_000)

  test("a message from the person that arrives while a worktree is being looked at keeps it, and the agent is not stopped under it", () => withHome(async home => {
    const { lab } = await makeLab()
    const repo = project(), collab = new Collab(lab)
    const run = collab.start(two(), "summarise", repo)
    await asSoonAs(() => run.status === "completed") // the run is over this instant, and git is being asked what the first worktree holds
    const id = run.sessions.implementer!
    expect(lab.session(id)!.record.status).toBe("idle")
    void lab.send(id, "slow extra work from the person at the keyboard")
    await tidied(run)
    const dir = join(home, "worktrees", run.id, "implementer")
    expect(run.worktrees).toEqual({ implementer: dir }); expect(existsSync(join(dir, "a.txt"))).toBe(true)
    expect(run.note).toContain(`"implementer" in ${tildify(dir)} on branch roguescientist/${run.id}/implementer (its agent is still working there)`)
    expect(lab.session(id)!.record.status).toBe("working"); expect(lab.session(id)!.conn).toBeDefined() // the person's turn goes on
    expect(notices(lab, id)).toEqual([])
    await lab.cancel(id)
  }), 20_000)

  test("a worktree in which the person has a conversation of their own is kept, whether they have said anything in it yet or not", () => withHome(async home => {
    const { lab } = await makeLab()
    const repo = project(), collab = new Collab(lab)
    const names = ["talking", "opened", "inside", "none"], theirs: Record<string, string> = {}
    collab.onSession = (_run, role, id) => {
      const cwd = lab.session(id)!.record.cwd
      // one the person is talking in; one only opened, under the name the system itself has for the directory; one in a directory further in
      const where = role === "talking" ? cwd : role === "opened" ? realpathSync(cwd) : role === "inside" ? join(cwd, "src") : undefined
      if (!where) return
      theirs[role] = lab.createSession({ target: { provider: "sim" }, cwd: where, title: "mine" }).record.id
      if (role === "talking") void lab.send(theirs[role]!, "summarise the parser")
    }
    const run = collab.start({ name: "iso", workflow: isolated(patternWorkflow("independent", names)), agents: Object.fromEntries(names.map(n => [n, { runtime: "sim" }])) }, "summarise", repo)
    await finished(collab, run.id); await tidied(run)
    expect(run.status).toBe("completed")
    const dir = (role: string) => join(home, "worktrees", run.id, role)
    expect(run.worktrees).toEqual(Object.fromEntries(Object.keys(theirs).map(r => [r, dir(r)])))
    for (const role of ["talking", "opened", "inside"]) {
      expect(existsSync(join(dir(role), "a.txt"))).toBe(true)
      expect(run.note).toContain(`"${role}" in ${tildify(dir(role))} on branch roguescientist/${run.id}/${role} (another conversation uses it)`)
      expect(lab.session(run.sessions[role]!)!.conn).toBeDefined() // and the run's own agent there was not stopped either
    }
    expect(lab.session(theirs.talking!)!.conn).toBeDefined(); expect(lab.session(theirs.opened!)!.conn).toBeUndefined()
    // the one nobody else has a conversation in is gone, as it would be without the others
    expect(existsSync(dir("none"))).toBe(false); expect(run.note).not.toContain('"none"')
    expect(leftIn(repo)).toEqual({ branches: ["inside", "opened", "talking"].map(r => `roguescientist/${run.id}/${r}`), worktrees: 3 })
  }), 20_000)

  test("an agent with a request still open when the run ends keeps its worktree, and is not stopped", () => withHome(async home => {
    const { lab } = await makeLab({}, [simProvider, acting])
    const repo = project(), collab = new Collab(lab)
    const run = collab.start({ name: "open", workflow: { isolation: "worktree", steps: [{ id: "a", agent: "asker", task: "do: ask" }] }, agents: { asker: { runtime: "acting" } } }, "x", repo)
    await finished(collab, run.id); await tidied(run)
    expect(run.status).toBe("completed")
    const dir = join(home, "worktrees", run.id, "asker"), s = lab.session(run.sessions.asker!)!
    expect(s.record.status).toBe("idle"); expect(s.pending).toHaveLength(1) // its turn is over and it asks all the same: something of it is still at work
    expect(run.worktrees).toEqual({ asker: dir }); expect(existsSync(join(dir, "a.txt"))).toBe(true)
    expect(run.note).toBe(`Worktrees kept: "asker" in ${tildify(dir)} on branch roguescientist/${run.id}/asker (its agent is waiting for your answer there). Remove one you no longer need with "git worktree remove" and "git branch -d" in ${tildify(repo)}.`)
    expect(s.conn).toBeDefined(); expect(notices(lab, s.record.id)).toEqual([])
    expect(leftIn(repo)).toEqual({ branches: [`roguescientist/${run.id}/asker`], worktrees: 1 })
  }), 20_000)

  test("what an agent writes while it is being stopped is not lost: its worktree stays, and its conversation says why it was stopped", () => withHome(async home => {
    const { lab } = await makeLab({}, [simProvider, acting])
    const repo = project(), collab = new Collab(lab)
    const run = collab.start({ name: "late", workflow: { isolation: "worktree", steps: [{ id: "a", agent: "logger", task: "do: linger" }] }, agents: { logger: { runtime: "acting" } } }, "x", repo)
    await finished(collab, run.id); await tidied(run)
    expect(run.status).toBe("completed")
    const dir = join(home, "worktrees", run.id, "logger"), id = run.sessions.logger!
    // a file git ignores: removing the worktree would have deleted it without a word
    expect(existsSync(join(dir, "late.log"))).toBe(true)
    expect(run.worktrees).toEqual({ logger: dir }); expect(leftIn(repo)).toEqual({ branches: [`roguescientist/${run.id}/logger`], worktrees: 1 })
    expect(run.note).toBe(`Worktrees kept: "logger" in ${tildify(dir)} on branch roguescientist/${run.id}/logger (it holds files that are not committed). Remove one you no longer need with "git worktree remove" and "git branch -d" in ${tildify(repo)}.`)
    expect(lab.session(id)!.conn).toBeUndefined()
    expect(notices(lab, id)).toEqual(["Rogue Scientist stopped this agent to remove its worktree now that the run is over, and the worktree stays after all (it holds files that are not committed). The agent starts again with your next message."])
    // and it does
    await lab.send(id, "do: say here again")
    await until(() => lab.session(id)!.record.status === "idle")
    expect(lab.session(id)!.items.findLast(i => i.kind === "assistant")).toMatchObject({ text: "here again" })
  }), 20_000)

  test("an agent that does not stop when told to keeps its worktree, and its conversation says what was tried", () => withHome(async home => {
    const { lab } = await makeLab({}, [simProvider, acting])
    const repo = project(), collab = new Collab(lab)
    const run = collab.start({ name: "stay", workflow: { isolation: "worktree", steps: [{ id: "a", agent: "stayer", task: "do: cling" }] }, agents: { stayer: { runtime: "acting" } } }, "x", repo)
    await finished(collab, run.id); await tidied(run) // it is given 5 seconds to stop
    expect(run.status).toBe("completed")
    const dir = join(home, "worktrees", run.id, "stayer")
    expect(run.worktrees).toEqual({ stayer: dir }); expect(existsSync(join(dir, "a.txt"))).toBe(true)
    expect(run.note).toBe(`Worktrees kept: "stayer" in ${tildify(dir)} on branch roguescientist/${run.id}/stayer (its agent could not be stopped). Remove one you no longer need with "git worktree remove" and "git branch -d" in ${tildify(repo)}.`)
    expect(notices(lab, run.sessions.stayer!)).toEqual(["Rogue Scientist tried to stop this agent to remove its worktree now that the run is over, and the agent did not stop within 5 seconds. The worktree stays."])
    expect(leftIn(repo)).toEqual({ branches: [`roguescientist/${run.id}/stayer`], worktrees: 1 })
  }), 30_000)

  test("a worktree whose directory was deleted meanwhile: git's record of it is cleared, and a branch with work on it stays", () => withHome(async home => {
    const { lab } = await makeLab({}, [simProvider, acting])
    const repo = project(), collab = new Collab(lab)
    const run = collab.start({ name: "gone", workflow: { isolation: "worktree", steps: [{ id: "a", agent: "empty", task: "do: vanish" }, { id: "b", agent: "worked", task: "do: commit c.txt\ndo: vanish" }] }, agents: { empty: { runtime: "acting" }, worked: { runtime: "acting" } } }, "x", repo)
    await finished(collab, run.id); await tidied(run)
    expect(run.status).toBe("completed")
    expect(run.worktrees).toEqual({}); expect(existsSync(join(home, "worktrees", run.id))).toBe(false)
    expect(leftIn(repo)).toEqual({ branches: [`roguescientist/${run.id}/worked`], worktrees: 0 })
    expect(git(repo, "log", "--format=%s", "-1", `roguescientist/${run.id}/worked`)).toBe("add c.txt")
    expect(run.note).toStartWith(`Worktrees kept: the branch roguescientist/${run.id}/worked of "worked" (git would not delete it: `)
    expect(run.note).not.toContain('"empty"')
    for (const id of Object.values(run.sessions)) expect(toldGone(lab, id)).toBe(false) // Rogue Scientist removed neither directory, and does not say it did
  }), 20_000)

  test("a worktree git will not remove stays, and the agent that was stopped for it is told why", () => withHome(async home => {
    const { lab } = await makeLab({}, [simProvider, acting])
    const repo = project(), collab = new Collab(lab)
    const run = collab.start({ name: "lock", workflow: { isolation: "worktree", steps: [{ id: "a", agent: "keeper", task: "do: lock" }] }, agents: { keeper: { runtime: "acting" } } }, "x", repo)
    await finished(collab, run.id); await tidied(run)
    expect(run.status).toBe("completed")
    const dir = join(home, "worktrees", run.id, "keeper")
    expect(run.worktrees).toEqual({ keeper: dir }); expect(existsSync(join(dir, "a.txt"))).toBe(true)
    expect(leftIn(repo)).toEqual({ branches: [`roguescientist/${run.id}/keeper`], worktrees: 1 })
    expect(run.note).toStartWith(`Worktrees kept: "keeper" in ${tildify(dir)} on branch roguescientist/${run.id}/keeper (git would not remove it: `)
    // nothing in it and nothing to merge, so its agent had been stopped before git said no
    const s = lab.session(run.sessions.keeper!)!
    expect(s.conn).toBeUndefined()
    const told = notices(lab, s.record.id)
    expect(told).toHaveLength(1)
    expect(told[0]).toStartWith("Rogue Scientist stopped this agent to remove its worktree now that the run is over, and the worktree stays after all (git would not remove it: ")
    expect(told[0]).toEndWith("). The agent starts again with your next message.")
  }), 20_000)

  test("agents whose names differ only in characters a branch name cannot hold still get a worktree each", () => withHome(async home => {
    const { lab } = await makeLab()
    const repo = project(), collab = new Collab(lab)
    const names = ["a b", "a_b", "a/b"]
    const run = collab.start({ name: "iso", workflow: { isolation: "worktree", steps: names.map((agent, i) => ({ id: `s${i}`, agent, parallel: "g", task: "summarise" })) }, agents: Object.fromEntries(names.map(n => [n, { runtime: "sim" }])) }, "x", repo)
    await finished(collab, run.id)
    expect(run.status).toBe("completed")
    expect(names.map(n => lab.session(run.sessions[n]!)!.record.cwd)).toEqual(["a_b", "a_b-2", "a_b-3"].map(d => join(home, "worktrees", run.id, d)))
    await tidied(run)
    expect(run.worktrees).toEqual({}); expect(leftIn(repo)).toEqual({ branches: [], worktrees: 0 })
  }), 20_000)

  test("an agent that is only ever sent a message gets a worktree of its own as well", () => withHome(async home => {
    const { lab } = await makeLab({}, [simProvider, acting])
    const repo = project(), collab = new Collab(lab)
    const run = collab.start({ name: "msg", workflow: { isolation: "worktree", peer_messages: true, steps: [{ id: "a", agent: "implementer", task: 'do: say <roguescientist-message to="reviewer">summarise the cache</roguescientist-message>' }] }, agents: roles("acting") }, "x", repo)
    await finished(collab, run.id)
    expect(run.status).toBe("completed"); expect(run.messages).toBe(1)
    expect(lab.session(run.sessions.reviewer!)!.record.cwd).toBe(join(home, "worktrees", run.id, "reviewer"))
    await tidied(run)
    expect(run.worktrees).toEqual({}); expect(leftIn(repo)).toEqual({ branches: [], worktrees: 0 })
  }), 20_000)

  test("outside a git repository: said before the run when asked, and a run started all the same starts nothing", () => {
    const dir = tempDir("roguescientist-test-plain-"), home = tempDir("roguescientist-test-home-")
    // git looks no further up than the directory itself, wherever this machine keeps its temporary files
    return withEnv({ ROGUESCIENTIST_HOME: home, GIT_CEILING_DIRECTORIES: dirname(realpathSync(dir)) }, async () => {
      const { lab } = await makeLab()
      const collab = new Collab(lab)
      const problem = `Separate worktrees need a git repository, and ${tildify(dir)} is not inside one. Start the run inside a git repository, or let the agents share the directory.`
      expect(collab.validate(two())).toEqual([]) // nothing to say without knowing where the run would start
      expect(collab.validate(two(), dir)).toEqual([problem])
      expect(collab.validate({ ...two(), workflow: patternWorkflow("independent", ["implementer", "reviewer"]) }, dir)).toEqual([]) // sharing the directory needs no repository
      const run = collab.start(two(), "summarise", dir)
      await finished(collab, run.id)
      expect(run.status).toBe("failed"); expect(run.note).toBe(`Nothing was started. ${problem}`)
      // no agent was quietly put into the one directory instead
      expect(run.sessions).toEqual({}); expect(run.worktrees).toEqual({}); expect(run.steps.map(s => s.status)).toEqual(["cancelled", "cancelled"])
      expect(lab.recentSessions(50)).toEqual([])
    })
  }, 20_000)

  test("in a repository without a commit: refused in words, and nothing is started", () => withHome(async () => {
    const { lab } = await makeLab()
    const collab = new Collab(lab), dir = tempDir("roguescientist-test-repo-")
    git(dir, "init", "-q")
    const problem = `Separate worktrees need a commit to start from, and the repository at ${tildify(realpathSync(dir))} has none yet. Make a first commit, or let the agents share the directory.`
    expect(collab.validate(two(), dir)).toEqual([problem])
    const run = collab.start(two(), "summarise", dir)
    await finished(collab, run.id)
    expect(run.status).toBe("failed"); expect(run.note).toBe(`Nothing was started. ${problem}`)
    expect(run.sessions).toEqual({}); expect(lab.recentSessions(50)).toEqual([])
  }), 20_000)

  test("when one agent cannot be given a worktree, nothing is started and what was made for the others is taken away again", () => withHome(async home => {
    const { lab } = await makeLab()
    const repo = project(), collab = new Collab(lab)
    const run = collab.start(two(), "summarise", repo)
    // something is in the way of the second agent's worktree before git gets to it
    const inTheWay = join(home, "worktrees", run.id, "reviewer", "mine.txt")
    mkdirSync(dirname(inTheWay), { recursive: true }); writeFileSync(inTheWay, "mine\n")
    await finished(collab, run.id); await tidied(run)
    expect(run.status).toBe("failed"); expect(run.note).toMatch(/^Nothing was started\. Could not give "reviewer" its own worktree: .+\.$/)
    expect(run.sessions).toEqual({}); expect(run.steps.map(s => s.status)).toEqual(["cancelled", "cancelled"]); expect(lab.recentSessions(50)).toEqual([])
    expect(run.worktrees).toEqual({}); expect(leftIn(repo)).toEqual({ branches: [], worktrees: 0 })
    expect(existsSync(inTheWay)).toBe(true) // what was in the way is not Rogue Scientist's to remove
  }), 20_000)

  test("a run interrupted by the program closing says where its agents' worktrees are", () => withHome(async home => {
    const dir = tempDir(), repo = project()
    const first = await makeLab({}, undefined, dir)
    const before = new Collab(first.lab)
    const run = before.start({ name: "seq", workflow: isolated(patternWorkflow("sequential", ["implementer", "reviewer"])), agents: roles() }, "edit the cache module", repo)
    await until(() => first.lab.session(run.sessions.implementer ?? "")?.record.status === "waiting") // its first agent asks before it edits, and nobody answers
    first.store.close() // the program dies here, and nothing is cleaned up for a run nobody watched end
    const seen = new Collab((await makeLab({}, undefined, dir)).lab).runs.get(run.id)!
    expect(seen.status).toBe("interrupted")
    const at = (role: string) => `"${role}" in ${tildify(join(home, "worktrees", run.id, role))} on branch roguescientist/${run.id}/${role}`
    expect(seen.note).toBe(`Rogue Scientist was closed while this run was in progress.\nWorktrees kept: ${at("implementer")}; ${at("reviewer")}. Remove one you no longer need with "git worktree remove" and "git branch -d" in ${tildify(repo)}.`)
    for (const role of ["implementer", "reviewer"]) expect(existsSync(join(home, "worktrees", run.id, role, "a.txt"))).toBe(true) // and they are there
  }), 20_000)

  test("a run that ended just as the program was closed says on the next start which of its worktrees are still there", () => withHome(async home => {
    const dir = tempDir(), repo = project()
    const first = await makeLab({}, undefined, dir)
    const before = new Collab(first.lab)
    const run = before.start(two(), "summarise", repo)
    // the program dies the moment the run is recorded as finished: its record says nothing yet about what it left
    first.lab.bus.subscribe("collab", () => { if (run.status === "completed" && !first.store.closed) first.store.close() })
    await finished(before, run.id); await sleep(500) // long enough to take a worktree away, if anything still did
    const at = (role: string) => join(home, "worktrees", run.id, role)
    for (const role of ["implementer", "reviewer"]) {
      expect(existsSync(join(at(role), "a.txt"))).toBe(true) // nothing is taken away that the record still lists
      expect(first.lab.session(run.sessions[role]!)!.conn).toBeDefined() // and no agent is stopped for it
    }
    rmSync(at("reviewer"), { recursive: true }) // one of them the person deletes by hand before starting Rogue Scientist again
    const seen = new Collab((await makeLab({}, undefined, dir)).lab).runs.get(run.id)!
    expect(seen.status).toBe("completed")
    const note = `Worktrees kept: "implementer" in ${tildify(at("implementer"))} on branch roguescientist/${run.id}/implementer. Remove one you no longer need with "git worktree remove" and "git branch -d" in ${tildify(repo)}.`
    expect(seen.note).toBe(note)
    // said once: a start after that reads the same and adds nothing
    expect(new Collab((await makeLab({}, undefined, dir)).lab).runs.get(run.id)!.note).toBe(note)
  }), 20_000)
})
