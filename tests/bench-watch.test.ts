/**
 * The benchmark viewer (bench/watch.ts), run for real against made-up jobs directories.
 * A job is a directory with a config.json; a trial is "<task>__<id>" inside it with a result.json once it has ended.
 */
import { describe, expect, test } from "bun:test"
import { mkdirSync, utimesSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "./helpers"

const watch = join(import.meta.dir, "../bench/watch.ts")
type Trial = { task: string; id?: string; reward?: number; exception?: string; valid?: boolean; running?: boolean; says?: string }

/** Write one job. `at` (seconds) is when it last started a trial: the viewer takes the highest as the newest. */
function job(root: string, name: string, at: number, trials: Trial[]) {
  const dir = join(root, name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, "config.json"), JSON.stringify({ job_name: name }))
  for (const t of trials) {
    const trial = join(dir, `${t.task}__${t.id ?? "aaaaaaa"}`)
    mkdirSync(join(trial, "agent"), { recursive: true })
    if (t.says) writeFileSync(join(trial, "agent/roguescientist.jsonl"), JSON.stringify({ type: "assistant", text: t.says }) + "\n")
    if (t.running) continue
    writeFileSync(join(trial, "result.json"), JSON.stringify({
      task_name: t.task, finished_at: "2026-12-01T00:10:00Z",
      ...(t.reward === undefined ? {} : { verifier_result: { rewards: { reward: t.reward } } }),
      ...(t.exception ? { exception_info: { exception_type: t.exception, exception_message: "made up" } } : {}),
      ...(t.valid === undefined ? {} : { reward_valid: t.valid }),
    }))
  }
  utimesSync(dir, at, at)
}
/** What the viewer prints once, colours removed. */
function view(root: string, ...jobs: string[]) {
  const p = Bun.spawnSync([process.execPath, watch, root, ...jobs, "--once"], { stdout: "pipe", stderr: "pipe" })
  if (p.exitCode !== 0) throw new Error(`the viewer failed: ${p.stderr.toString()}`)
  const lines = p.stdout.toString().replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").split("\n")
  return { lines, title: lines[0]!, score: lines[1]!, text: lines.join("\n") }
}

describe("benchmark viewer", () => {
  test("a job is a Rogue Scientist job by its own name, not by the directory it is in", () => {
    const root = join(tempDir(), "roguescientist-results")
    job(root, "claude-code-alone", 1000, [{ task: "t1", reward: 1 }, { task: "t2", reward: 1 }])
    const v = view(root)
    expect(v.title).toBe("Rogue Scientist benchmark  no job here has roguescientist in its name")
    expect(v.score).toBe("0 passed  0 failed  0 errors  of 0 finished · 0 running")
    expect(v.lines[2]).toStartWith("1 job here is not counted: claude-code-alone. ")
  })

  test("a task that passed although the agent hit an exception counts as passed, with the exception beside it", () => {
    const root = tempDir()
    job(root, "roguescientist-a", 1000, [{ task: "slow", reward: 1, exception: "AgentTimeoutError" }, { task: "bad", reward: 0, exception: "NonZeroAgentExitCodeError" }, { task: "plain", reward: 0 }])
    const v = view(root)
    expect(v.score).toBe("1 passed  2 failed  0 errors  of 3 finished · 33% so far · 0 running")
    expect(v.text).toContain("✓ slow AgentTimeoutError")
    expect(v.text).toContain("✗ bad NonZeroAgentExitCodeError")
  })

  test("an exception is an error when it left no reward, or one that Harbor does not count", () => {
    const root = tempDir()
    job(root, "roguescientist-a", 1000, [{ task: "nosetup", exception: "EnvironmentStartTimeoutError" }, { task: "api", reward: 1, valid: false, exception: "ApiRateLimitError" }, { task: "fine", reward: 1, valid: true }])
    const v = view(root)
    expect(v.score).toBe("1 passed  0 failed  2 errors  of 3 finished · 33% so far · 0 running")
    expect(v.text).toContain("! nosetup EnvironmentStartTimeoutError")
    expect(v.text).toContain("! api ApiRateLimitError")
  })

  test("earlier jobs are not added to the newest one, and the view says they are there", () => {
    const root = tempDir()
    job(root, "roguescientist-monday", 1000, [{ task: "t1", reward: 1 }, { task: "t2", reward: 0 }])
    job(root, "roguescientist-tuesday", 2000, [{ task: "t1", reward: 0 }, { task: "t2", reward: 1 }, { task: "t3", reward: 1 }])
    job(root, "oracle-check", 3000, [{ task: "t1", reward: 1 }])
    const v = view(root)
    expect(v.title).toBe("Rogue Scientist benchmark  roguescientist-tuesday")
    expect(v.score).toBe("2 passed  1 failed  0 errors  of 3 finished · 67% so far · 0 running")
    expect(v.lines[2]).toStartWith("2 other jobs here are not counted: oracle-check, roguescientist-monday. ")
    expect(v.lines[2]).toEndWith(`bun bench/watch.ts ${root} <job> [<job> ...]`)
  })

  test("a run made in several jobs is added up when they are named", () => {
    const root = tempDir()
    job(root, "roguescientist-part1", 1000, [{ task: "t1", reward: 1 }, { task: "t2", reward: 0 }])
    job(root, "roguescientist-part2", 2000, [{ task: "t3", reward: 1 }])
    job(root, "roguescientist-part3", 3000, [{ task: "t4", reward: 1 }, { task: "t5", running: true, says: "looking  at the\nfailing test" }])
    job(root, "roguescientist-older-run", 500, [{ task: "t1", reward: 0 }])
    const v = view(root, "roguescientist-part3", "roguescientist-part1", "roguescientist-part2")
    expect(v.title).toBe("Rogue Scientist benchmark  roguescientist-part1, roguescientist-part2, roguescientist-part3")
    expect(v.score).toBe("3 passed  1 failed  0 errors  of 4 finished · 75% so far · 1 running")
    expect(v.text).not.toContain("not counted")
    expect(v.text).toContain("▶ t5")
    expect(v.text).toContain("says looking at the failing test")
  })

  test("a task that ran again in a later job counts once, as the later job had it", () => {
    const root = tempDir()
    job(root, "roguescientist-monday", 1000, [{ task: "t1", reward: 1 }, { task: "t2", reward: 0 }, { task: "t3", reward: 1 }])
    job(root, "roguescientist-tuesday", 2000, [{ task: "t1", reward: 0 }, { task: "t2", running: true }])
    const v = view(root, "roguescientist-monday", "roguescientist-tuesday")
    expect(v.score).toBe("1 passed  1 failed  0 errors  of 2 finished · 50% so far · 1 running")
    expect(v.lines[2]).toBe("2 earlier trials are not counted: the same task ran again in a later job")
  })

  test("tasks whose names start alike are not taken for one task", () => {
    const root = tempDir()
    job(root, "roguescientist-monday", 1000, [{ task: "two__parts", reward: 1 }, { task: "two__halves", reward: 0 }])
    job(root, "roguescientist-tuesday", 2000, [{ task: "two__parts", reward: 0 }])
    const v = view(root, "roguescientist-monday", "roguescientist-tuesday")
    expect(v.score).toBe("0 passed  2 failed  0 errors  of 2 finished · 0% so far · 0 running")
    expect(v.lines[2]).toBe("1 earlier trial is not counted: the same task ran again in a later job")
    expect(v.text).toContain("✗ two__halves")
  })

  test("every attempt at a task within one job counts", () => {
    const root = tempDir()
    job(root, "roguescientist-k3", 1000, [{ task: "t1", id: "aaaaaaa", reward: 1 }, { task: "t1", id: "bbbbbbb", reward: 0 }, { task: "t1", id: "ccccccc", reward: 1 }])
    expect(view(root).score).toBe("2 passed  1 failed  0 errors  of 3 finished · 67% so far · 0 running")
  })

  test("any job can be named, and a name that is not there is said", () => {
    const root = tempDir()
    job(root, "claude-code-alone", 1000, [{ task: "t1", reward: 1 }])
    job(root, "roguescientist-a", 2000, [{ task: "t1", reward: 0 }])
    const v = view(root, "claude-code-alone", "roguescientist-b")
    expect(v.title).toBe("Benchmark  claude-code-alone")
    expect(v.score).toBe("1 passed  0 failed  0 errors  of 1 finished · 100% so far · 0 running")
    expect(v.lines[2]).toBe(`not found in ${root}: roguescientist-b`)
    // as shell completion writes it
    expect(view(root, "claude-code-alone/").title).toBe("Benchmark  claude-code-alone")
    expect(view(root, join(root, "roguescientist-a")).title).toBe("Rogue Scientist benchmark  roguescientist-a")
    const none = view(root, "roguescientist-b")
    expect(none.title).toBe("Rogue Scientist benchmark  none of the jobs named is here")
    expect(none.score).toBe("0 passed  0 failed  0 errors  of 0 finished · 0 running")
    expect(none.lines[2]).toBe(`not found in ${root}: roguescientist-b`)
  })

  test("a directory with no job yet", () => {
    const v = view(join(tempDir(), "not-made-yet"))
    expect(v.title).toBe("Rogue Scientist benchmark  no runs yet")
    expect(v.score).toBe("0 passed  0 failed  0 errors  of 0 finished · 0 running")
  })

  test("finished tasks stay in columns with or without an exception beside them", () => {
    const root = tempDir()
    job(root, "roguescientist-a", 1000, [{ task: "a", reward: 1, exception: "AgentTimeoutError" }, { task: "b", exception: "CancelledError" }, { task: "c", reward: 0 }])
    const row = view(root).lines.find(l => l.includes("AgentTimeoutError"))!
    expect([...row.matchAll(/[✓✗!] /g)].map(m => m.index)).toEqual([2, 36, 70])
  })
})
