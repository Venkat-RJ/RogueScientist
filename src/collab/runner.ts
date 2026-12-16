/**
 * Configurable collaboration between agents. Deliberately small:
 *
 *   - a workflow is an ordered list of steps; steps sharing a `parallel` label run together
 *   - each role gets its own ordinary Rogue Scientist session, visible in a pane like any other
 *   - context moves between agents only through what a step's template names
 *     ({{input}}, {{steps.x.output}}, {{diff}}) or through explicit messages
 *   - everything is bounded: retries, review rounds, messages, wall-clock time
 *
 * There is no planner here. Rogue Scientist runs what the configuration says.
 */
import { existsSync, mkdirSync, realpathSync, rmdirSync } from "node:fs"
import { lstat } from "node:fs/promises"
import { basename, join, sep } from "node:path"
import type { Lab } from "../core/lab"
import { uid, type Item } from "../core/types"
import type { AgentRoleConfig, LimitsConfig, StepConfig, WorkflowConfig } from "../config/schema"
import { capture, childEnv } from "../core/process"
import { StoreError } from "../store/db"
import { tildify, worktreeDir } from "../store/paths"

export type StepStatus = "pending" | "running" | "completed" | "failed" | "blocked" | "cancelled" | "skipped"
export interface StepState { id: string; agent: string; status: StepStatus; attempts: number; rounds: number; output?: string; error?: string; sessionId?: string; startedAt?: number; endedAt?: number }
export type RunStatus = "running" | "completed" | "failed" | "blocked" | "cancelled" | "interrupted"
export interface Run {
  id: string; name: string; input: string; cwd: string; status: RunStatus; startedAt: number; endedAt?: number
  steps: StepState[]; sessions: Record<string, string>; worktrees: Record<string, string>; messages: number; note?: string
  workflow: WorkflowConfig; agents: Record<string, AgentRoleConfig>
  /** The mark of the Rogue Scientist process carrying the run out, while it is in progress (see Store.mark). */
  owner?: string
}
export interface WorkflowDef { name: string; workflow: WorkflowConfig; agents: Record<string, AgentRoleConfig> }

const RUNTIME_ALIASES: Record<string, string> = { "claude-code": "claude", claudecode: "claude", "openai-codex": "codex", simulated: "sim" }
/** An entry that is really in a map. Every object also answers to "constructor" and the like, and agents choose the names they write. */
const own = <T>(map: Record<string, T>, name: string): T | undefined => (Object.hasOwn(map, name) ? map[name] : undefined)
export const providerForRuntime = (runtime: string) => own(RUNTIME_ALIASES, runtime) ?? runtime
const stepId = (s: StepConfig, i: number) => s.id ?? `step${i + 1}`

// Both readers go through the text once, by position. A pattern that looks ahead for the closing tag starts over
// at every opening tag, so a reply full of tags that are never closed took time with the square of its length.
export function parseMessages(text: string): Array<{ to: string; type: string; body: string }> {
  const out: Array<{ to: string; type: string; body: string }> = []
  const open = "<roguescientist-message", close = "</roguescientist-message>"
  for (let at = text.indexOf(open); at >= 0; ) {
    const attrs = at + open.length
    if (!/\s/.test(text.charAt(attrs))) { at = text.indexOf(open, attrs); continue } // another tag that only starts the same way
    const gt = text.indexOf(">", attrs), end = gt < 0 ? -1 : text.indexOf(close, gt + 1)
    if (end < 0) break // not closed, and then nothing after it is either
    const head = text.slice(attrs, gt), body = text.slice(gt + 1, end).trim()
    const to = /to="([^"]+)"/.exec(head)?.[1], type = /type="([^"]+)"/.exec(head)?.[1] ?? "message"
    if (to && body) out.push({ to, type, body })
    at = text.indexOf(open, end + close.length)
  }
  return out
}
export function parseBlocker(text: string): string | undefined {
  const open = "<roguescientist-blocker>", close = "</roguescientist-blocker>"
  const at = text.indexOf(open), end = at < 0 ? -1 : text.indexOf(close, at + open.length)
  return end < 0 ? undefined : text.slice(at + open.length, end).trim()
}

type End = { reason: string; error?: string; output: string }
type Reply = { ok: boolean; output: string; error?: string; stopped?: boolean; final?: boolean }

/** What the agent last said in answer to one prompt, and to nothing that was sent after it. */
function replyTo(items: Item[], promptId: string): string {
  let reply = ""
  for (let i = items.findLastIndex(x => x.kind === "user" && x.id === promptId) + 1; i > 0 && i < items.length && items[i]!.kind !== "user"; i++) {
    const it = items[i]!
    if (it.kind === "assistant" && it.text.trim()) reply = it.text.trim()
  }
  return reply
}

/** Whether something finished within the time given. */
function within(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([work.then(() => true), new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), ms) })]).finally(() => clearTimeout(timer))
}

/** The line of git's complaint that says what is wrong, without the advice it prints after it, to be put inside a sentence. */
function complaint(err: string): string {
  const lines = err.split("\n").map(l => l.trim()).filter(Boolean)
  return (lines.find(l => /^(fatal|error):/.test(l)) ?? lines[0] ?? "git gave no reason").replace(/^(fatal|error):\s*/, "").slice(0, 200).replace(/[\s.;:,]+$/, "")
}
/**
 * Run git and wait for the answer. Only for the two quick questions asked before a run starts; the rest goes through
 * capture(). In git's own English, because the answer is read here and not only passed on.
 */
function gitNow(...args: string[]): { ok: boolean; out: string; err: string } {
  try {
    const p = Bun.spawnSync(["git", ...args], { stdout: "pipe", stderr: "pipe", stdin: "ignore", env: childEnv({ LC_ALL: "C" }), timeout: 5000 })
    return { ok: p.exitCode === 0, out: p.stdout.toString().trim(), err: p.stderr.toString().trim() }
  } catch (e) {
    return { ok: false, out: "", err: (e as Error).message }
  }
}
/** The repository a directory belongs to, or why its agents cannot each have a worktree of their own, in words. */
function repository(cwd: string): { top: string; base: string; problem?: undefined } | { top?: undefined; problem: string } {
  const top = gitNow("-C", cwd, "rev-parse", "--show-toplevel")
  if (!top.ok) return { problem: /not a git repository/i.test(top.err)
    ? `Separate worktrees need a git repository, and ${tildify(cwd)} is not inside one. Start the run inside a git repository, or let the agents share the directory.`
    : `Separate worktrees are not possible in ${tildify(cwd)}: ${complaint(top.err)}.` }
  const base = gitNow("-C", top.out, "rev-parse", "--verify", "--quiet", "HEAD^{commit}")
  if (!base.ok)
    return { problem: `Separate worktrees need a commit to start from, and the repository at ${tildify(top.out)} has none yet. Make a first commit, or let the agents share the directory.` }
  return { top: top.out, base: base.out }
}
const DIFF_LIMIT = 20_000
/** Changes to tracked files and new files, without staging anything in the person's checkout. */
async function workDiff(dir: string, base: string): Promise<string> {
  const git = ["git", "-C", dir]
  const diff = [...git, "diff", "--no-ext-diff", "--no-textconv"]
  const [tracked, untracked] = await Promise.all([
    capture([...diff, base, "--"], 15_000),
    capture([...git, "ls-files", "--others", "--exclude-standard", "-z"], 15_000, { rawOutput: true }),
  ])
  if (!tracked.ok) return "(no git diff available)"
  let output = tracked.out
  if (!untracked.ok) output += "\n(Could not list untracked files.)"
  const paths = untracked.out.split("\0").filter(Boolean)
  const deadline = Date.now() + 15_000
  for (const path of paths) {
    if (output.length >= DIFF_LIMIT || Date.now() >= deadline) {
      output += "\n… more untracked changes omitted …"
      break
    }
    const file = await lstat(join(dir, path)).catch(() => undefined)
    const patch = file && (file.isFile() || file.isSymbolicLink()) && file.size <= DIFF_LIMIT
      ? await capture([...diff, "--no-index", "--", "/dev/null", path], Math.max(1, deadline - Date.now()), { exitCodes: [0, 1] })
      : undefined
    output += (output ? "\n\n" : "") + (patch?.ok && patch.out ? patch.out : `Untracked file: ${JSON.stringify(path)} (patch unavailable)`)
  }
  return (output.length > DIFF_LIMIT ? output.slice(0, DIFF_LIMIT) + "\n… diff truncated …" : output) || "(no changes)"
}
/** What a worktree holds that would be lost with it, in words: files that are not committed, or commits the project does not have. Nothing when it holds nothing of its own. */
async function holds(top: string, dir: string, branch: string): Promise<string | undefined> {
  // Asked for in full, whatever the person's git settings show by default. Ignored files count too: git would
  // delete those along with the worktree without a word.
  const status = await capture(["git", "-C", dir, "status", "--porcelain", "--untracked-files=normal", "--ignored"], 15_000)
  if (!status.ok) return `it could not be checked: ${complaint(status.err)}`
  if (status.out) return "it holds files that are not committed"
  // what is checked out there and the branch made for it must both be part of what the project has checked out
  const head = await capture(["git", "-C", dir, "rev-parse", "HEAD"])
  const ahead = head.ok ? await capture(["git", "-C", top, "rev-list", "--count", head.out, branch, "--not", "HEAD"]) : head
  if (!ahead.ok) return `it could not be checked: ${complaint(ahead.err)}`
  return ahead.out === "0" ? undefined : ahead.out === "1" ? "it has a commit that is not merged" : `it has ${ahead.out} commits that are not merged`
}
/** A directory under the name the system itself gives it, links followed. */
const real = (dir: string) => { try { return realpathSync(dir) } catch { return dir } }
/** The branch made for a worktree. Read from the directory name, so it also holds for runs recorded earlier. */
const branchOf = (run: Run, dir: string) => `roguescientist/${run.id}/${basename(dir)}`
/** One worktree a run left behind, as the person can find it. */
const place = (run: Run, role: string, dir: string, why?: string) => `"${role}" in ${tildify(dir)} on branch ${branchOf(run, dir)}${why ? ` (${why})` : ""}`
const keptNote = (run: Run, kept: string[]) => `Worktrees kept: ${kept.join("; ")}. Remove one you no longer need with "git worktree remove" and "git branch -d" in ${tildify(run.cwd)}.`

export class Collab {
  runs = new Map<string, Run>()
  private cancelled = new Set<string>()
  private timers = new Map<string, ReturnType<typeof setTimeout>>()
  /** Runs stopped by their own time limit rather than by a person. */
  private timedOut = new Set<string>()
  /** Turns a run has started and not yet seen end, by session: the prompt's own transcript item, and who waits for the end. */
  private asked = new Map<string, { prompt: string; done: (end: End) => void }>()
  /** Each role's session from the moment it is first asked for, so two steps of one agent share it instead of making two. */
  private opening = new WeakMap<Run, Map<string, Promise<string>>>()
  /** For each run whose agents have worktrees of their own: the project's repository, and the directory the worktrees are made in. */
  private repos = new WeakMap<Run, { top: string; base: string; trees: string }>()
  /** Runs another Rogue Scientist process is carrying out. They are shown here as that process records them, and never driven from here. */
  private elsewhere = new Set<string>()
  private lookedAt = 0
  /** Called when a role's session is created so the UI can show it. */
  onSession?: (run: Run, role: string, sessionId: string) => void

  constructor(private lab: Lab) {
    // The end of a turn is taken as it happens, with the reply it ended on. Asked for afterwards, a message the
    // person had queued has already started the next turn, and a turn stopped before it began looks finished.
    lab.onTurnEnd.push((s, end) => {
      const mine = this.asked.get(s.record.id)
      if (!mine) return
      this.asked.delete(s.record.id)
      mine.done({ ...end, output: replyTo(s.items, mine.prompt) })
    })
    for (const row of lab.store.runs(30)) {
      const run = row.data as Run | null
      if (!run) continue
      // the worktrees of its agents that are still there, in case the run never got to say so itself
      const kept = Object.entries(run.worktrees ?? {}).filter(([, dir]) => existsSync(dir)).map(([role, dir]) => place(run, role, dir))
      if (run.status === "running" && lab.store.heldElsewhere(run.owner)) {
        // another window or command is carrying it out at this moment: it is not this process's to end
        this.elsewhere.add(run.id)
      } else if (run.status === "running") {
        // a run cannot continue across restarts; record that instead of pretending
        this.interrupt(run)
      } else if (kept.length && !run.note?.includes("Worktrees kept:")) {
        // it ended as Rogue Scientist was being closed, or before Rogue Scientist took worktrees away again at all: nothing looked at what it left
        run.note = [...(run.note ? [run.note] : []), keptNote(run, kept)].join("\n")
        this.persist(run)
      }
      this.runs.set(run.id, run)
    }
  }
  /** Record that a run was left in progress by a process that is gone, and say where its agents were working. */
  private interrupt(run: Run) {
    // nothing is cleaned up for a run nobody watched end
    const kept = Object.entries(run.worktrees ?? {}).filter(([, dir]) => existsSync(dir)).map(([role, dir]) => place(run, role, dir))
    run.status = "interrupted"
    run.owner = undefined
    run.note = ["Rogue Scientist was closed while this run was in progress.", ...(kept.length ? [keptNote(run, kept)] : [])].join("\n")
    for (const s of run.steps) if (s.status === "running") s.status = "cancelled"
    this.persist(run)
  }
  /**
   * Bring the runs another process is carrying out up to what it last recorded, at most twice a second. One whose
   * process ended without finishing it is recorded as interrupted, as it would be at the next start.
   */
  private follow() {
    if (!this.elsewhere.size || this.lab.store.closed || Date.now() - this.lookedAt < 500) return
    this.lookedAt = Date.now()
    let rows: ReturnType<Lab["store"]["runs"]>
    try { rows = this.lab.store.runs(60) } catch { return } // asked again the next time
    const waiting = new Set(this.elsewhere)
    for (const row of rows) {
      const run = row.data as Run | null
      if (!run || !waiting.delete(run.id)) continue
      this.runs.set(run.id, run)
      if (run.status !== "running") this.elsewhere.delete(run.id)
      else if (!this.lab.store.heldElsewhere(run.owner)) { this.elsewhere.delete(run.id); this.interrupt(run) }
    }
    // no longer among the recent runs at all: nothing more is learned about it here
    for (const id of waiting) { this.elsewhere.delete(id); this.runs.delete(id) }
  }
  /** Whether another Rogue Scientist window or command is carrying this run out. It can be watched from here, and stopped only there. */
  runsElsewhere(runId: string): boolean { this.follow(); return this.elsewhere.has(runId) }
  /** One run as it stands now. */
  get(runId: string): Run | undefined { this.follow(); return this.runs.get(runId) }
  list(): Run[] { this.follow(); return [...this.runs.values()].sort((a, b) => b.startedAt - a.startedAt) }
  private limits(run: Run): LimitsConfig { return { ...this.lab.config.limits, ...(run.workflow.limits ?? {}) } }
  /**
   * A write made on behalf of a run. A database that cannot be written does not stop the run or throw into whoever
   * started it: each of its conversations says what is wrong, and its steps fail with that reason.
   */
  private stored(write: () => void) {
    if (this.lab.store.closed) return // a step can still end while the program is shutting down
    try { write() } catch (err) { if (!(err instanceof StoreError)) throw err }
  }
  private persist(run: Run) {
    this.stored(() => this.lab.store.saveRun({ id: run.id, workflow: run.name, input: run.input, status: run.status, startedAt: run.startedAt, endedAt: run.endedAt ?? null, data: run }))
    if (!this.lab.store.closed) this.lab.bus.emit("collab")
  }
  private event(run: Run, type: string, summary: string, data?: unknown) {
    this.stored(() => this.lab.store.logEvent({ runId: run.id, type: `collab.${type}`, source: "collab", summary, data }))
    if (!this.lab.store.closed) this.lab.bus.emitSoon("events", 150)
  }
  private message(run: Run, from: string, to: string, type: string, body: string, step?: string) {
    if (this.lab.store.closed) return // a step can still end while the program is shutting down
    this.stored(() => this.lab.store.addCollabMessage({ runId: run.id, ts: Date.now(), from, to, type, body, step: step ?? null }))
    this.event(run, "message", `${from} → ${to} (${type}): ${body.replace(/\s+/g, " ").slice(0, 160)}`)
  }

  /**
   * Check a definition against what is actually available before spending anything. Given the directory the run
   * would start in, this also says when its agents cannot each have a worktree of their own there.
   */
  validate(def: WorkflowDef, cwd?: string): string[] {
    const problems: string[] = []
    for (const [i, step] of def.workflow.steps.entries()) {
      const role = own(def.agents, step.agent)
      if (!role) { problems.push(`Step ${stepId(step, i)}: agent "${step.agent}" is not defined.`); continue }
      const provider = this.lab.providers.get(providerForRuntime(role.runtime))
      if (!provider) { problems.push(`Agent "${step.agent}": runtime "${role.runtime}" is not a configured provider.`); continue }
      const a = this.lab.availability.get(provider.id)
      if (a && (!a.installed || a.blocked)) problems.push(`Agent "${step.agent}": ${provider.name} is unavailable (${a.blocked ?? a.detail}).`)
    }
    const repo = cwd !== undefined && def.workflow.isolation === "worktree" ? repository(cwd) : undefined
    if (repo?.problem) problems.push(repo.problem)
    return [...new Set(problems)]
  }

  start(def: WorkflowDef, input: string, cwd: string): Run {
    const run: Run = {
      id: uid("r"), name: def.name, input, cwd, status: "running", startedAt: Date.now(), sessions: {}, worktrees: {}, messages: 0,
      workflow: def.workflow, agents: def.agents, owner: this.lab.store.mark(),
      steps: def.workflow.steps.map((s, i) => ({ id: stepId(s, i), agent: s.agent, status: "pending", attempts: 0, rounds: 0 })),
    }
    this.runs.set(run.id, run)
    this.persist(run)
    this.event(run, "started", `Workflow "${def.name}" started with ${def.workflow.steps.length} steps`, { input })
    const minutes = this.limits(run).max_run_minutes
    if (minutes > 0) {
      // A limit longer than one timer can hold (about 24 days) is waited for in pieces: given whole, the timer fires at once.
      const due = run.startedAt + minutes * 60_000
      const arm = () => this.timers.set(run.id, setTimeout(() => {
        if (run.status !== "running") return
        if (Date.now() < due) { arm(); return }
        this.timedOut.add(run.id); run.note = `Stopped at the ${minutes} minute run limit.`; void this.cancel(run.id, "roguescientist")
      }, Math.min(due - Date.now(), 2 ** 31 - 1)))
      arm()
    }
    void this.execute(run).catch(err => this.finish(run, "failed", (err as Error).message))
      // every turn the run started is over here, however it ended: a stop still being carried out is already decided,
      // and what the run put into the project's repository can be dealt with
      .then(() => { this.finish(run, "cancelled", run.note); return this.tidy(run) })
      .catch(err => { try { this.event(run, "isolation", `Tidying up after the run failed: ${(err as Error).message}`) } catch { /* the store is gone as well */ } })
    return run
  }

  private finish(run: Run, status: RunStatus, note?: string) {
    if (run.status !== "running") return
    run.status = status
    run.owner = undefined
    run.endedAt = Date.now()
    if (note) run.note = note
    clearTimeout(this.timers.get(run.id))
    this.timers.delete(run.id)
    for (const s of run.steps) if (s.status === "pending") s.status = status === "completed" ? "skipped" : "cancelled"
    this.persist(run)
    this.event(run, status, `Workflow "${run.name}" ${status}${note ? `: ${note}` : ""}`)
    // a person who stops a run knows that it stopped; a run that ran into its time limit has to say so
    const limit = this.timedOut.delete(run.id) && status === "cancelled"
    const first = Object.values(run.sessions)[0]
    if (first && (status !== "cancelled" || limit)) this.lab.raise({
      sessionId: run.steps.findLast(s => s.sessionId)?.sessionId ?? first, kind: status === "completed" ? "completed" : status === "blocked" ? "blocked" : "failed",
      title: limit ? `Workflow ${run.name} stopped at its time limit` : `Workflow ${run.name} ${status === "completed" ? "finished" : status}`,
      detail: note ?? run.steps.map(s => `${s.id} (${s.agent}): ${s.status}`).join("\n"),
    })
  }

  private async execute(run: Run) {
    if (run.workflow.isolation === "worktree") {
      // every agent has its own checkout before any of them starts, or nothing starts: never the shared directory instead
      const problem = await this.isolate(run)
      if (problem) { this.finish(run, "failed", `Nothing was started. ${problem}`); return }
    }
    const steps = run.workflow.steps
    for (let i = 0; i < steps.length; ) {
      if (this.cancelled.has(run.id)) return
      // a group is a maximal run of adjacent steps with the same parallel label
      let j = i + 1
      const label = steps[i]!.parallel
      if (label) while (j < steps.length && steps[j]!.parallel === label) j++
      const group = steps.slice(i, j).map((s, k) => ({ config: s, state: run.steps[i + k]! }))
      await Promise.all(group.map(g => this.runStep(run, g.config, g.state)))
      if (this.cancelled.has(run.id)) return
      const blocked = group.find(g => g.state.status === "blocked")
      if (blocked) { this.finish(run, "blocked", `Stopped at ${blocked.state.id} (${blocked.state.agent}): ${blocked.state.error}`); return }
      const failed = group.find(g => g.state.status === "failed" && !g.config.optional)
      if (failed) { this.finish(run, "failed", `Step ${failed.state.id} failed: ${failed.state.error}`); return }
      // stopping one agent is a decision about the run: its result is missing, so what follows cannot go ahead
      const stopped = group.find(g => g.state.status === "cancelled")
      if (stopped) { this.finish(run, "cancelled", `${stopped.state.agent} was ${stopped.state.error ?? "stopped"}. Agents working alongside it were left to finish.`); return }
      i = j
    }
    this.finish(run, "completed")
  }

  /** The one session of a role in a run. Asked for twice at the same moment, it is still made once. */
  private sessionFor(run: Run, role: string): Promise<string> {
    let made = this.opening.get(run)
    if (!made) this.opening.set(run, made = new Map())
    let session = made.get(role)
    if (!session) made.set(role, session = this.open(run, role))
    return session
  }
  private async open(run: Run, role: string): Promise<string> {
    const cfg = own(run.agents, role)
    if (!cfg) throw new Error(`agent "${role}" is not defined`)
    // with isolation an agent works in a worktree of its own or not at all
    const cwd = run.workflow.isolation === "worktree" ? own(run.worktrees, role) ?? await this.worktree(run, role) : run.cwd
    const session = this.lab.createSession({
      target: { provider: providerForRuntime(cfg.runtime), model: cfg.model }, cwd, title: `${role} · ${run.name}`, runId: run.id, role,
      permissionMode: cfg.permission_mode,
    })
    run.sessions[role] = session.record.id
    this.persist(run)
    this.onSession?.(run, role, session.record.id)
    return session.record.id
  }

  /** Give every agent that has a step a worktree of its own. Returns why not, in words, when that cannot be done. */
  private async isolate(run: Run): Promise<string | undefined> {
    const repo = repository(run.cwd)
    if (repo.top === undefined) return repo.problem
    // Rogue Scientist's home is read here, while start() is still running, and not again for the agents that follow
    this.repos.set(run, { top: repo.top, base: repo.base, trees: join(worktreeDir(), run.id) })
    for (const role of new Set(run.workflow.steps.map(s => s.agent))) {
      if (this.cancelled.has(run.id)) return undefined
      if (!own(run.agents, role)) continue // its step fails by itself, saying so
      try { await this.worktree(run, role) } catch (err) { return (err as Error).message }
    }
    return undefined
  }

  /** A private git worktree for a role, so agents editing the same files cannot collide. Throws, in words, when git will not make one. */
  private async worktree(run: Run, role: string): Promise<string> {
    const at = this.repos.get(run)
    if (!at) throw new Error(`Could not give "${role}" its own worktree: the run has no repository.`)
    // a name git accepts as part of a branch, and that no other agent of the run already has
    const taken = new Set(Object.values(run.worktrees).map(d => basename(d))), plain = role.replace(/[^\w-]/g, "_") || "agent"
    let name = plain
    for (let n = 2; taken.has(name); n++) name = `${plain}-${n}`
    const dir = join(at.trees, name), branch = branchOf(run, dir)
    mkdirSync(at.trees, { recursive: true })
    const made = await capture(["git", "-C", at.top, "worktree", "add", "-b", branch, dir, at.base], 30_000)
    if (!made.ok || !existsSync(dir)) {
      await capture(["git", "-C", at.top, "branch", "-d", branch]) // a branch git made before it gave up; -d only ever takes one that holds nothing
      throw new Error(`Could not give "${role}" its own worktree: ${complaint(made.err)}.`)
    }
    run.worktrees[role] = dir
    this.persist(run) // recorded at once: if Rogue Scientist is closed now, the next start can still say where it is
    this.event(run, "isolation", `Created worktree for "${role}" at ${dir} on branch ${branch}`)
    return dir
  }

  /**
   * What a run put into the project's repository is taken out again once the run is over, as far as nothing can be
   * lost by it: a worktree nobody worked in always, the others when the run finished and its agent left nothing
   * behind. Everything else stays, and the run says where it is. Nothing is forced: when git refuses, that is the answer.
   */
  private async tidy(run: Run) {
    const at = this.repos.get(run), made = Object.entries(run.worktrees)
    if (!at) return
    const kept: string[] = []
    for (const [role, dir] of made) {
      // nothing more is taken away once the program is closing: the next start says what is still there
      if (this.lab.store.closed) return
      const there = existsSync(dir)
      // whatever goes wrong while looking at one, it stays and the run says where it is
      const left = await this.discard(run, at.top, role, dir).catch(err => place(run, role, dir, `it could not be checked: ${(err as Error).message}`))
      if (left) kept.push(left)
      if (!existsSync(dir)) { delete run.worktrees[role]; this.event(run, "isolation", there ? `Removed the worktree of "${role}" at ${dir}: nothing was left in it` : `The worktree of "${role}" at ${dir} had already been deleted`) }
    }
    try { rmdirSync(at.trees) } catch { /* something was kept in it, or it was never made */ }
    if (!made.length) return
    if (kept.length) run.note = [...(run.note ? [run.note] : []), keptNote(run, kept)].join("\n")
    this.persist(run)
    if (kept.length) this.event(run, "isolation", keptNote(run, kept))
  }

  /** Take one worktree and its branch away again. Returns what stays instead and why, in words, when anything does. */
  private async discard(run: Run, top: string, role: string, dir: string): Promise<string | undefined> {
    const branch = branchOf(run, dir), id = own(run.sessions, role), s = id ? this.lab.session(id) : undefined
    const working = () => s?.record.status === "working" || s?.record.status === "waiting"
    if (existsSync(dir)) {
      // the directory under both of its names, where a link leads to it: a conversation can have been opened under either
      const here = [...new Set([dir, real(dir)])]
      /** Who is using the worktree at this moment, in words. */
      const inUse = () =>
        working() ? "its agent is still working there"
        // asked outside a turn, as an agent with work going on in the background does
        : s?.pending.length ? "its agent is waiting for your answer there"
        // a conversation the person has there is theirs, whether its agent runs or not, and whatever state the directory is in
        : this.lab.recentSessions(200).some(r => r.id !== id && here.some(d => r.cwd === d || r.cwd.startsWith(d + sep))) ? "another conversation uses it"
        : undefined
      // looking at the files takes a moment, and a message from the person in that moment puts the agent to work again
      const look = async () => inUse() ?? await holds(top, dir, branch) ?? inUse()
      // a run that did not finish is something to carry on from, in the conversations that worked on it
      let why = s && run.status !== "completed" ? "the run did not finish" : await look(), stopped = false
      if (!why && s?.conn) {
        // an agent must not be left running in a directory that is gone
        stopped = await within(this.lab.terminate(id!), 5000)
        // and it is all looked at once more now that nothing of the agent runs: it can have written something on its way out
        why = stopped ? await look() : "its agent could not be stopped"
        if (!stopped) this.lab.addNotice(id!, "warn", "Rogue Scientist tried to stop this agent to remove its worktree now that the run is over, and the agent did not stop within 5 seconds. The worktree stays.")
      }
      if (!why) {
        const gone = await capture(["git", "-C", top, "worktree", "remove", dir], 30_000)
        if (existsSync(dir)) why = `git would not remove it: ${complaint(gone.err)}`
      }
      if (why) {
        // stopped for nothing: its conversation should not leave the person guessing why
        if (stopped && !working()) this.lab.addNotice(id!, "info", `Rogue Scientist stopped this agent to remove its worktree now that the run is over, and the worktree stays after all (${why}). The agent starts again with your next message.`)
        return place(run, role, dir, why)
      }
      if (s) this.lab.addNotice(id!, "info", `The run is over and this agent left nothing in its worktree, so Rogue Scientist removed the worktree (${tildify(dir)}). The agent has no directory to work in any more: this conversation stays for reading, and to go on with the work you can start a new conversation in ${tildify(run.cwd)}.`)
    } else await capture(["git", "-C", top, "worktree", "remove", dir], 30_000) // deleted by hand: only git's record of it is left to clear
    if (!(await capture(["git", "-C", top, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`])).ok) return undefined
    const dropped = await capture(["git", "-C", top, "branch", "-d", branch])
    return dropped.ok ? undefined : `the branch ${branch} of "${role}" (git would not delete it: ${complaint(dropped.err)})`
  }

  private async render(run: Run, step: StepConfig): Promise<string> {
    let text = step.task
    const diffNeeded = /\{\{\s*diff\s*\}\}/.test(text) || step.share?.includes("diff")
    let diff = ""
    if (diffNeeded) {
      const prior = run.steps.slice(0, run.workflow.steps.indexOf(step)).filter(s => s.status === "completed")
      const named = new Set([...(step.share ?? []).map(id => id.replace(/\.output$/, "")), ...[...step.task.matchAll(/\{\{\s*steps\.([\w-]+)\.output\s*\}\}/g)].map(m => m[1])])
      const producer = run.steps.find(s => s.id === step.revise) ?? prior.findLast(s => named.has(s.id)) ?? prior.at(-1)
      const repo = this.repos.get(run)
      const dir = own(run.worktrees, producer?.agent ?? step.agent) ?? run.cwd
      diff = await workDiff(dir, repo?.base ?? "HEAD")
      if (repo) diff = `Worktree: ${dir}\nStarting commit: ${repo.base}\n\n${diff}`
    }
    const output = (id: string) => run.steps.find(s => s.id === id)?.output ?? ""
    text = text.replace(/\{\{\s*(input|cwd|diff|steps\.([\w-]+)\.output)\s*\}\}/g, (_m, key: string, id?: string) => (key === "input" ? run.input : key === "cwd" ? run.cwd : key === "diff" ? diff : output(id!)))
    const shared: string[] = []
    for (const item of step.share ?? []) {
      if (item === "diff") shared.push(`Current diff:\n\n${diff}`)
      else if (item === "input") { if (!step.task.includes("{{input}}")) shared.push(`Original request:\n\n${run.input}`) }
      else { const id = item.replace(/\.output$/, ""); const o = output(id); if (o) shared.push(`Output of ${id}:\n\n${o}`) }
    }
    // only the first step is given the request unasked. By position: a step written without an id has no id to be found by
    if (!/\{\{\s*input\s*\}\}/.test(step.task) && !step.share?.length && run.workflow.steps.indexOf(step) <= 0) shared.push(`Request:\n\n${run.input}`)
    const roles = Object.keys(run.agents).filter(r => r !== step.agent)
    const preamble = [`You are "${step.agent}" in the Rogue Scientist workflow "${run.name}".`]
    const instructions = own(run.agents, step.agent)?.instructions?.trim()
    if (instructions) preamble.push(instructions)
    if (run.workflow.peer_messages && roles.length)
      preamble.push(`You may message another agent (${roles.join(", ")}) by ending your reply with <roguescientist-message to="NAME" type="message|delegate|request_review">text</roguescientist-message>. Use it sparingly; messages are limited.`)
    preamble.push(`If you cannot proceed without a person, reply with <roguescientist-blocker>reason</roguescientist-blocker>.`)
    return [preamble.join(" "), text, ...shared].join("\n\n")
  }

  /**
   * One turn of one role. `stopped` means a person stopped this agent or the run; `final` means Rogue Scientist's own time
   * limit did, or that the agent cannot be given a conversation at all. Neither is retried: starting the agent again
   * would undo the stop, or simply run into the same thing again.
   */
  private async turn(run: Run, role: string, prompt: string, from = "roguescientist"): Promise<Reply> {
    let sessionId: string
    try { sessionId = await this.sessionFor(run, role) } catch (err) { return { ok: false, output: "", error: (err as Error).message, final: true } }
    // Wait our turn: a person may be talking to this agent in its pane, or another step may be using it.
    let s = this.lab.session(sessionId)
    while (s && (s.record.status === "working" || s.record.status === "waiting")) { await this.lab.waitForTurn(sessionId); s = this.lab.session(sessionId) }
    // the run can have been stopped while this waited, and a stopped run sends nothing more
    if (this.cancelled.has(run.id)) return { ok: false, output: "", error: "the run was stopped", stopped: true }
    const live = s
    if (!live) return { ok: false, output: "", error: `the conversation of "${role}" no longer exists`, final: true }
    const end = await new Promise<End>(done => {
      const before = live.items.length
      void this.lab.send(sessionId, prompt, { source: "collab", from })
      // an idle session takes a prompt at once, so the user item that just appeared is this prompt: its reply is read from there
      const mine = live.items.slice(before).findLast(i => i.kind === "user")
      if (mine) this.asked.set(sessionId, { prompt: mine.id, done })
      else done({ reason: "error", error: "the prompt could not be sent", output: "" })
    })
    if (end.reason === "completed") return { ok: true, output: end.output }
    return { ok: false, output: end.output, error: end.error ?? `turn ${end.reason}`, stopped: end.reason === "cancelled", final: end.reason === "limit" }
  }

  private async runStep(run: Run, step: StepConfig, state: StepState) {
    const limits = this.limits(run)
    state.status = "running"; state.startedAt = Date.now()
    this.persist(run)
    this.event(run, "step.started", `${state.id}: ${state.agent} started`)
    const attempt = async (): Promise<boolean> => {
      for (;;) {
        if (this.cancelled.has(run.id)) { state.status = "cancelled"; return false }
        state.attempts++
        const prompt = await this.render(run, step)
        this.message(run, "roguescientist", state.agent, state.attempts > 1 ? "retry" : "task", prompt, state.id)
        const res = await this.turn(run, state.agent, prompt)
        state.sessionId = own(run.sessions, state.agent)
        if (this.cancelled.has(run.id)) { state.status = "cancelled"; return false }
        if (res.ok) {
          state.output = res.output
          this.message(run, state.agent, "roguescientist", "result", res.output, state.id)
          const blocker = parseBlocker(res.output)
          if (blocker) { state.status = "blocked"; state.error = blocker; return false }
          return true
        }
        state.error = res.error
        if (res.stopped) { state.status = "cancelled"; state.error = "stopped by you before it finished"; return false }
        if (res.final || state.attempts > limits.max_retries) { state.status = "failed"; return false }
        this.event(run, "step.retry", `${state.id} failed (${res.error}); retrying (${state.attempts}/${limits.max_retries})`)
      }
    }
    let ok = await attempt()
    // review loop: send the feedback back to the step being revised until the reviewer approves or rounds run out
    while (ok && step.until && step.revise && state.output!.trimEnd().split(/\r?\n/).at(-1)?.trim() !== step.until.trim()) {
      if (state.rounds >= limits.max_review_rounds) {
        // the reviewer never approved: that is a blocked run for a person to look at, not a success
        state.status = "blocked"; state.error = `the reviewer had not replied "${step.until}" after ${state.rounds} review round${state.rounds === 1 ? "" : "s"}`
        this.event(run, "review.limit", `${state.id}: ${state.error}`)
        ok = false; break
      }
      state.rounds++
      const target = run.steps.find(s => s.id === step.revise)!
      this.message(run, state.agent, target.agent, "request_changes", state.output!, state.id)
      const fix = await this.turn(run, target.agent, `Review feedback from "${state.agent}" (round ${state.rounds} of at most ${limits.max_review_rounds}):\n\n${state.output}\n\nAddress this feedback, then summarize what you changed.`, state.agent)
      if (this.cancelled.has(run.id)) { state.status = "cancelled"; ok = false; break }
      if (fix.stopped) { state.status = "cancelled"; state.error = `${target.agent} was stopped by you while revising`; ok = false; break }
      if (!fix.ok) { state.status = "failed"; state.error = `revision by ${target.agent} failed: ${fix.error}`; ok = false; break }
      target.output = fix.output
      this.message(run, target.agent, state.agent, "result", fix.output, target.id)
      state.attempts = 0
      ok = await attempt()
    }
    if (ok) {
      state.status = "completed"
      if (run.workflow.peer_messages) await this.route(run, state.agent, state.output ?? "", limits)
    }
    state.endedAt = Date.now()
    this.persist(run)
    this.event(run, `step.${state.status}`, `${state.id}: ${state.agent} ${state.status}${state.error && state.status !== "completed" ? ` (${state.error})` : ""}`)
  }

  /** Deliver agent-to-agent messages found in a reply, within the run's message budget. */
  private async route(run: Run, from: string, text: string, limits: LimitsConfig) {
    const queue = parseMessages(text).map(m => ({ ...m, from }))
    while (queue.length) {
      const m = queue.shift()!
      if (this.cancelled.has(run.id)) return
      if (run.messages >= limits.max_messages) { this.event(run, "message.limit", `Message budget of ${limits.max_messages} reached; "${m.from}" → "${m.to}" was not delivered`); return }
      if (!own(run.agents, m.to) || m.to === m.from) { this.event(run, "message.dropped", `"${m.from}" addressed unknown agent "${m.to}"`); continue }
      run.messages++
      this.message(run, m.from, m.to, m.type, m.body)
      const reply = await this.turn(run, m.to, `Message from "${m.from}" (${m.type}):\n\n${m.body}`, m.from)
      if (!reply.ok) { this.event(run, "message.failed", `"${m.to}" could not answer: ${reply.error}`); continue }
      queue.push(...parseMessages(reply.output).map(x => ({ ...x, from: m.to })))
      if (m.type !== "message" && run.messages < limits.max_messages) {
        run.messages++
        this.message(run, m.to, m.from, "result", reply.output)
        const back = await this.turn(run, m.from, `Reply from "${m.to}":\n\n${reply.output}`, m.to)
        if (back.ok) queue.push(...parseMessages(back.output).map(x => ({ ...x, from: m.from })))
      }
      this.persist(run)
    }
  }

  /** Stop a run and every turn of it. `by`: the person (the default) or Rogue Scientist, at the run's limit, as the activity log says. */
  async cancel(runId: string, by: "user" | "roguescientist" = "user") {
    const run = this.get(runId)
    // a run another process is carrying out is stopped there: ending it here would only change what this window shows
    if (!run || run.status !== "running" || this.elsewhere.has(runId)) return
    this.cancelled.add(runId)
    await Promise.all(Object.values(run.sessions).map(id => this.lab.cancel(id, by)))
    for (const s of run.steps) if (s.status === "running") s.status = "cancelled"
    this.finish(run, "cancelled", run.note)
  }
  /** Start the same workflow again with the same input. */
  retry(runId: string): Run | undefined {
    const run = this.runs.get(runId)
    if (!run || run.status === "running") return undefined
    return this.start({ name: run.name, workflow: run.workflow, agents: run.agents }, run.input, run.cwd)
  }

  /**
   * Explicit, user-initiated message between two sessions: the selected text
   * and nothing else is sent to the other agent.
   */
  async share(fromSessionId: string, toSessionId: string, text: string, note?: string) {
    const from = this.lab.session(fromSessionId), to = this.lab.session(toSessionId)
    if (!from || !to || !text.trim()) return
    const fromName = from.record.role ?? this.lab.providers.get(from.record.provider)?.name ?? from.record.provider
    this.lab.store.addCollabMessage({ runId: from.record.runId ?? "manual", ts: Date.now(), from: fromName, to: to.record.title, type: "share", body: text, step: null })
    this.lab.store.logEvent({ sessionId: toSessionId, type: "collab.share", source: "collab", summary: `Shared ${text.length} characters from "${from.record.title}"` })
    await this.lab.send(toSessionId, `${note ? note + "\n\n" : ""}Shared from ${fromName} ("${from.record.title}"):\n\n${text}`, { source: "collab", from: fromName })
  }
}

/** Ready-made patterns the collaboration screen offers. They are plain workflow configs. */
export function patternWorkflow(pattern: "sequential" | "parallel" | "review" | "independent", roles: string[]): WorkflowConfig {
  const [a, b] = roles as [string, string]
  switch (pattern) {
    case "sequential":
      return { description: "Each agent continues from the previous agent's result", steps: roles.map((r, i) => ({ id: `s${i + 1}`, agent: r, task: i === 0 ? "{{input}}" : `Continue this work.\n\nOriginal request:\n{{input}}\n\nPrevious agent's result:\n{{steps.s${i}.output}}` })) }
    case "parallel":
      return { description: "Agents work on the same request at once, then the first one compares the results", steps: [
        ...roles.map((r, i) => ({ id: `p${i + 1}`, agent: r, parallel: "all", task: "{{input}}" })),
        { id: "compare", agent: a, task: `Other agents answered the same request. Compare their answers with yours and give one final answer.\n\n${roles.slice(1).map((r, i) => `${r}:\n{{steps.p${i + 2}.output}}`).join("\n\n")}` },
      ] }
    case "independent":
      return { description: "Agents work on the same request separately; nothing is shared", steps: roles.map((r, i) => ({ id: `p${i + 1}`, agent: r, parallel: "all", task: "{{input}}" })) }
    case "review":
      return { description: "One agent implements, another reviews independently; feedback goes back until approved", steps: [
        { id: "implement", agent: a, task: "{{input}}" },
        { id: "review", agent: b, task: "Independently review the work described below. Check the supplied diff and the files in the named worktree when there is one. For approval, write APPROVED alone on the final line. Otherwise, write CHANGES_REQUESTED followed by specific issues.\n\nRequest:\n{{input}}\n\nImplementer's summary:\n{{steps.implement.output}}", share: ["diff"], until: "APPROVED", revise: "implement" },
      ] }
  }
}
