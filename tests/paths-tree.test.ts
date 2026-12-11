import { expect, test } from "bun:test"
import { ideasOf, pathsTree, type TreeJob, type TreePath } from "../src/ui/kit/paths-tree"

const T = 1_000_000_000_000
const job = (id: string, sessionId: string, over: Partial<TreeJob> = {}): TreeJob => ({ id, sessionId, name: id, status: "completed", machine: "local", createdAt: T, startedAt: T, endedAt: T + 5_000, ...over })
const path = (id: string, over: Partial<TreePath> = {}): TreePath => ({ id, name: id, agent: "Claude", model: "claude-haiku-5-5", startedAt: T, under: [id], ...over })
const text = (l: { prefix: string; parts: Array<{ t: string }> }) => l.prefix + l.parts.map(p => p.t).join("")

test("the experiments of one batch are one idea, and a job alone is one", () => {
  const b = { id: "b1", name: "staircase bands" }
  const ideas = ideasOf([job("j1", "amber", { batch: { ...b, label: "k=3" } }), job("j3", "amber", { createdAt: T + 2 }), job("j2", "amber", { batch: { ...b, label: "k=5" }, createdAt: T + 1 })])
  expect(ideas.map(i => [i.name, i.jobs.map(j => j.id)])).toEqual([["staircase bands", ["j1", "j2"]], ["j3", ["j3"]]])
})

test("a closed path is two lines: what it does now in words, then its idea and how much it has run", () => {
  const now = T + 200_000
  const jobs = [job("j1", "amber"), job("j2", "amber", { status: "running", endedAt: undefined, startedAt: now - 28_000 }), job("j3", "helper-of-cedar", { machine: "kaggle", status: "running", endedAt: undefined, startedAt: now - 60_000 }), job("j4", "lead")]
  const tree = pathsTree({ now, lead: { id: "lead", working: false, since: now - 50_000 }, goal: "min", jobs, paths: [
    path("amber", { idea: "compress the best layout", share: { written: "local:4", machines: [{ id: "local", cores: 4 }] } }),
    path("cedar", { under: ["cedar", "helper-of-cedar"], share: { written: "kaggle", machines: [{ id: "kaggle" }] } }),
    path("ochre", { share: { written: "local:4 kaggle", machines: [{ id: "local", cores: 4 }, { id: "kaggle" }] } }),
  ] }, 60)
  expect(tree.head).toBe("3 at work · 2 experiments")
  expect(tree.who).toBe("1 by the paths · 1 by the lead")
  const lines = tree.lines.map(text)
  expect(lines[0]).toMatch(/^● Lead\s+waits until a path reports\s+50s$/)
  expect(lines[2]).toMatch(/^├─▸ amber\s+running 1 experiment\s+28s$/)
  expect(lines[3]).toMatch(/compress the best layout\s+1 done  █░░░░$/)
  // a job of a sub agent the path brought in is a job of the path, and where it runs is said
  expect(lines[4]).toMatch(/cedar\s+running 1 experiment on Kaggle\s+1m 00s$/)
  expect(lines[5]).toMatch(/█████$/)
  // given compute, at work for more than two minutes, nothing started
  expect(lines[6]).toMatch(/^└─▸ ochre\s+thinking, its compute unused\s+3m 20s$/)
  expect(lines[7]).toMatch(/finding its first idea\s+0 done  ░░░░░$/)
  expect(tree.lines[6]!.parts[1]!.tone).toBe("warn")
  expect(tree.lines[2]!.click).toEqual({ kind: "path", id: "amber" })
  // the icon takes three more columns on a path's first line; with it every line ends at the pane's edge
  for (const l of lines) expect(l.length).toBeLessThanOrEqual(60)
  expect(lines[0]!.length).toBe(60); expect(lines[2]!.length).toBe(57); expect(lines[3]!.length).toBe(60)
})

test("an opened path lists its ideas newest first, the newest opened to its experiments, the best one starred", () => {
  const now = T + 600_000, b = (id: string, name: string, label: string) => ({ batch: { id, name, label } })
  const jobs = [
    job("a1", "amber", { ...b("b1", "staircase bands", "k=3"), score: 24.9 }), job("a2", "amber", { ...b("b1", "staircase bands", "k=5"), score: 25.4 }),
    job("a3", "amber", { ...b("b2", "compress the best", "a"), createdAt: T + 10, score: 24.62 }), job("a4", "amber", { ...b("b2", "compress the best", "b"), createdAt: T + 11, status: "failed", error: "exit code 1" }),
    job("a5", "amber", { ...b("b2", "compress the best", "c"), createdAt: T + 12 }), job("a6", "amber", { ...b("b2", "compress the best", "d"), createdAt: T + 13, last: "side 4.1231 for n=17" }),
  ]
  const input = { now, lead: { id: "lead", working: true, since: now - 5_000 }, goal: "min" as const, jobs, open: "amber",
    paths: [path("amber", { best: 24.62, share: { written: "local:4", machines: [{ id: "local", cores: 4 }] }, report: { at: T + 400_000, text: "**Best 24.62** by compressing the band layout." } })] }
  const tree = pathsTree(input, 64), lines = tree.lines.map(text)
  expect(lines).toContain("   │  claude-haiku-5-5 · has local:4")
  expect(lines.find(l => l.includes("· compute"))).toMatch(/6 done · compute  ░░░░░  nothing on it now$/)
  const second = lines.findIndex(l => /▾\s+2 compress the best/.test(l)), first = lines.findIndex(l => /▸\s+1 staircase bands/.test(l))
  expect(second).toBeGreaterThan(0)
  expect(first).toBeGreaterThan(second)
  expect(lines[second]).toMatch(/4 run  24\.62 ★$/)
  expect(lines[first]).toMatch(/2 run  24\.9$/)
  expect(lines[second + 1]).toMatch(/├─ a\s+24\.62 ★$/)
  expect(lines[second + 2]).toMatch(/├─ b\s+failed: exit code 1$/)
  expect(lines[second + 3]).toMatch(/├─ c\s+done, no score given$/)
  // an experiment that reported no score is shown by the last line it wrote
  expect(lines[second + 4]).toMatch(/└─ d\s+side 4\.1231 for n=17$/)
  expect(lines[second]!.length).toBe(64)
  expect(lines.some(l => l.includes("Best 24.62 by compressing the band layout."))).toBe(true)
  expect(tree.lines.at(-1)!.click).toEqual({ kind: "conversation", id: "amber" })
  // The star follows the score file: an experiment that reported a better number of its own measure has none,
  // and with no attempt of the path in the file there is no star at all.
  const penalty = pathsTree({ ...input, jobs: [...jobs, job("a8", "amber", { createdAt: T + 30, score: 0 })] }, 64).lines.map(text)
  expect(penalty.find(l => l.includes("a8") && l.includes("▾"))).toMatch(/1 run  0$/)
  // an idea that holds both is shown with the starred one
  const both = pathsTree({ ...input, jobs: [...jobs, job("a9", "amber", { batch: { id: "b2", name: "compress the best", label: "z" }, createdAt: T + 14, score: 0 })] }, 64).lines.map(text)
  expect(both.find(l => /▾\s+2 compress the best/.test(l))).toMatch(/5 run  24\.62 ★$/)
  expect(penalty.filter(l => l.includes("★")).every(l => l.includes("24.62"))).toBe(true)
  expect(pathsTree({ ...input, paths: [{ ...input.paths[0]!, best: undefined }] }, 64).lines.map(text).some(l => l.includes("★"))).toBe(false)
  // a job alone is an idea and its one experiment: two rows, and no two rows of the tree share a key
  const alone = pathsTree({ ...input, jobs: [...jobs, job("a7", "amber", { createdAt: T + 20, score: 24.7 })] }, 64)
  expect(alone.lines.map(text).filter(l => l.includes("a7")).length).toBe(2)
  expect(new Set(alone.lines.map(l => l.key)).size).toBe(alone.lines.length)
  // another idea opened by a click closes the newest
  const other = pathsTree({ ...input, openIdea: "amber:b1" }, 64).lines.map(text)
  expect(other.some(l => /▾\s+1 staircase bands/.test(l))).toBe(true)
  expect(other.some(l => /├─ k=3\s+24\.9$/.test(l))).toBe(true)
  expect(other.some(l => /▸\s+2 compress the best/.test(l))).toBe(true)
})

test("a path whose experiments run in more than one place names each place with its number", () => {
  const now = T + 200_000
  const run = (id: string, machine: string) => job(id, "gpu", { machine, status: "running", endedAt: undefined, startedAt: now - 30_000 })
  const row = (jobs: TreeJob[]) => text(pathsTree({ now, lead: { id: "lead", working: false, since: now }, goal: "min", jobs, paths: [path("gpu")] }, 80).lines[2]!)
  // as seen in a live run: one on Colab and one on Kaggle was shown as "running 2 experiments on Colab"
  expect(row([run("a", "colab"), run("b", "kaggle")])).toMatch(/gpu\s+running 1 on Colab, 1 on Kaggle\s+30s$/)
  expect(row([run("a", "kaggle"), run("b", "local"), run("c", "kaggle")])).toMatch(/running 1 here, 2 on Kaggle\s/)
  expect(row([run("a", "colab"), run("b", "colab")])).toMatch(/running 2 experiments on Colab\s/)
  expect(row([run("a", "local"), run("b", "local")])).toMatch(/running 2 experiments\s+30s$/)
})
