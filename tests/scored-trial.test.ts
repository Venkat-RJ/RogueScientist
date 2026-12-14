import { expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { Store } from "../src/store/db"
import { ComputeService } from "../src/compute/service"
import { writeState } from "../src/compute/state"
import { compareScores, trialOutcome, type TrialPlan } from "../src/compute/trial"
import { evidence, verifyRun } from "../src/research/evidence"
import { computeCharts } from "../src/board/compute-scores"

test("a CPU trial binds an actual lead and helper to its project, baseline and measured result", async () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-scored-trial-")))
  const previous = process.env.ROGUESCIENTIST_HOME
  process.env.ROGUESCIENTIST_HOME = join(project, "home")
  try {
    const store = new Store()
    const record = { title: "trial", cwd: project, origin: "roguescientist" as const, status: "idle" as const, createdAt: Date.now(), updatedAt: Date.now() }
    store.saveSession({ ...record, id: "lead", provider: "a", model: "alpha" })
    store.saveSession({ ...record, id: "helper", parentId: "lead", role: "helper", provider: "b", model: "beta" })
    store.close()
    const svc = new ComputeService()
    const run = async (score: number, trial?: TrialPlan) => {
      const job = await svc.submit({ project, runtimeId: "local", trial, outputs: ["result.txt"], argv: [process.execPath, "-e",
        'await Bun.write(process.env.ROGUESCIENTIST_METRICS_FILE,' + JSON.stringify(JSON.stringify({score})) + ');await Bun.write("result.txt",' + JSON.stringify(String(score)) + ')'] })
      return svc.wait(job.id, 5000)
    }
    const baseline = await run(9)
    const plan: TrialPlan = { session: "lead", helpers: ["helper"], baseline: baseline.id,
      modelReason: "Independent packing review", machineReason: "Small CPU workload", direction: "min" }
    const job = await run(7, plan)
    expect(job.decision).toMatchObject({ lead: { model: "alpha" }, helpers: [{ session: "helper", model: "beta" }], baseline: {job: baseline.id, score: 9}, machine: {id: "local"} })
    expect((await evidence(job.id)).job.outcome).toEqual({status: "improved", score: 7, improvement: 2})
    const charts = () => computeCharts(svc, project, "lead", [])
    const chartScores = (source: string) => charts()?.data.get(source)?.runs[0]?.table?.rows.map(row => row.score)
    expect(chartScores("compute:verified:min")).toEqual([9])
    // a score a job printed that no check confirmed is no card of the Board
    expect(chartScores("compute:local")).toBeUndefined()
    expect(computeCharts(svc, project, "other-session", [])).toBeUndefined()
    for (const [id, score] of [[baseline.id, 9], [job.id, 10]] as const) {
      const metric = { subjectJob: id, scoreKind: "verified_local", score, coverage: { accepted: 2, total: 5, fallback: 3, unit: "cases" } }
      const checker = await svc.submit({ project, runtimeId: "local", inputs: [".roguescientist-compute/" + id + "/result.txt"],
        argv: [process.execPath, "-e", "await Bun.write(process.env.ROGUESCIENTIST_METRICS_FILE," + JSON.stringify(JSON.stringify(metric)) + ")"] })
      await svc.wait(checker.id, 5000)
      await verifyRun(id, checker.id)
    }
    expect((await evidence(job.id)).verifiedComparison).toMatchObject({status:"worse",baselineScore:9,score:10,improvement:-1})
    expect(chartScores("compute:verified:min")).toEqual([9, 10])
    expect(chartScores("compute:local")).toBeUndefined()
    expect(charts()?.activity.join("\n")).toContain("2 of 5 cases accepted · 3 fallback")
    writeFileSync(join(job.outputDir, "result.txt"), "changed")
    expect(chartScores("compute:verified:min")).toEqual([9])
    expect(charts()?.activity.join("\n")).toContain("Needs verification again")
    const failed = await svc.submit({ project, runtimeId: "local", trial: plan, name: "overlap check",
      argv: [process.execPath, "-e", 'console.error("two rectangles overlap"); process.exit(1)'] })
    await svc.wait(failed.id, 5000)
    expect(charts()?.activity.join("\n")).toContain("two rectangles overlap")
    await run(11, { ...plan, direction: "max" })
    expect(charts()?.panels.filter(p => p.type === "score").map(p => p.goal).sort()).toEqual(["max", "min"])
    // a second baseline is no second chart: its jobs go on in the one chart of their way of counting
    const second = await run(8)
    await run(6, { ...plan, baseline: second.id })
    expect(charts()?.panels.filter(p => p.type === "score").map(p => p.source).sort()).toEqual(["compute:verified:max", "compute:verified:min"])
    // the copy of a job's inputs is removed when the job has ended, and what each file was stays on record
    const staged = await svc.submit({ project, runtimeId: "local", inputs: [".roguescientist-compute/" + baseline.id + "/result.txt"], argv: [process.execPath, "-e", ""] })
    await svc.wait(staged.id, 5000)
    for (let i = 0; i < 100 && existsSync(join(svc.root, "jobs", staged.id, "input")); i++) await Bun.sleep(20)
    expect(existsSync(join(svc.root, "jobs", staged.id, "input"))).toBe(false)
    expect(Object.keys(JSON.parse(readFileSync(join(svc.root, "jobs", staged.id, "inputs.json"), "utf8")))).toEqual([".roguescientist-compute/" + baseline.id + "/result.txt"])
    await expect(run(7, {...plan, helpers: ["lead"]})).rejects.toThrow("helper sessions")
    expect(compareScores(9, 7, "max").status).toBe("worse")
    expect(compareScores(9, 9, "min").status).toBe("tied")
    expect(trialOutcome({...job,status:"failed"},job.decision!).status).toBe("unscored")
    writeFileSync(job.metricsPath, '{"score":1}\n{"broken"')
    expect(trialOutcome(job,job.decision!).status).toBe("unscored")
  } finally {
    if (previous === undefined) delete process.env.ROGUESCIENTIST_HOME
    else process.env.ROGUESCIENTIST_HOME = previous
    rmSync(project, {recursive:true, force:true})
  }
}, 15000)

test("the charts of the jobs are held while nothing they are made from was written, and made anew when something was", async () => {
  const project = realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-held-charts-")))
  const previous = process.env.ROGUESCIENTIST_HOME
  process.env.ROGUESCIENTIST_HOME = join(project, "home")
  try {
    const store = new Store()
    store.saveSession({ title: "trial", cwd: project, origin: "roguescientist", status: "idle", createdAt: Date.now(), updatedAt: Date.now(), id: "lead", provider: "a", model: "alpha" })
    store.close()
    const svc = new ComputeService(), jobsAt = join(svc.root, "jobs")
    const run = async (score: number, trial?: TrialPlan) => {
      const job = await svc.submit({ project, runtimeId: "local", trial, outputs: ["result.txt"], argv: [process.execPath, "-e",
        'await Bun.write(process.env.ROGUESCIENTIST_METRICS_FILE,' + JSON.stringify(JSON.stringify({score})) + ');await Bun.write("result.txt",' + JSON.stringify(String(score)) + ')'] })
      return svc.wait(job.id, 5000)
    }
    const check = async (id: string, score: number) => {
      const metric = { subjectJob: id, scoreKind: "verified_local", score }
      const checker = await svc.submit({ project, runtimeId: "local", inputs: [".roguescientist-compute/" + id + "/result.txt"],
        argv: [process.execPath, "-e", "await Bun.write(process.env.ROGUESCIENTIST_METRICS_FILE," + JSON.stringify(JSON.stringify(metric)) + ")"] })
      await svc.wait(checker.id, 5000)
      await verifyRun(id, checker.id)
    }
    // a folder written in the last two seconds is not gone by: the test says how long ago everything was written
    let ago = 100
    const settle = () => { const at = new Date(Date.now() - (ago += 10) * 1000); for (const id of readdirSync(jobsAt)) utimesSync(join(jobsAt, id), at, at); utimesSync(jobsAt, at, at) }
    const baseline = await run(9)
    const plan: TrialPlan = { session: "lead", helpers: [], baseline: baseline.id, modelReason: "One model", machineReason: "Small CPU workload", direction: "min" }
    const job = await run(7, plan)
    await check(baseline.id, 9)
    const charts = () => computeCharts(svc, project, "lead", [])
    const scores = () => charts()?.data.get("compute:verified:min")?.runs[0]?.table?.rows.map(row => row.score)
    // just written: every look reads the jobs, and gives charts of its own
    expect(charts()).not.toBe(charts())
    settle()
    const held = charts()
    expect(held).toBeDefined()
    expect(charts()).toBe(held)
    expect(scores()).toEqual([9])

    // a check of a job that ended long ago, written as a command of an agent writes it: on the charts at the next look
    await check(job.id, 8)
    settle()
    expect(scores()).toEqual([9, 8])
    const checked = charts()
    expect(charts()).toBe(checked)

    // an artifact changed by a hand leaves no mark: it is found when the job's turn to be read again comes
    writeFileSync(join(job.outputDir, "result.txt"), "changed")
    expect(charts()).toBe(checked)
    let looks = 0
    while (looks < 16 * 16 + 16 && !charts()?.activity.join("\n").includes("Needs verification again")) looks++
    expect(looks).toBeGreaterThan(0)
    expect(charts()?.activity.join("\n")).toContain("Needs verification again")
    expect(scores()).toEqual([9])

    // a job that runs is on the charts as running, and one that lost its worker as disconnected at the next look, with no record written
    const gone = Bun.spawn([process.execPath, "-e", ""]); await gone.exited
    const id = "job-" + "0".repeat(16), folder = join(jobsAt, id)
    mkdirSync(folder)
    writeState(join(folder, "record.json"), { ...svc.job(baseline.id), id, name: "long job", status: "running", sessionId: "lead", endedAt: undefined, decision: undefined })
    writeState(join(folder, "worker.json"), { pid: process.pid, at: Date.now() })
    settle()
    const working = svc.listMark()
    expect(charts()?.activity.join("\n")).toContain("long job · running")
    expect(charts()).toBe(charts())
    writeState(join(folder, "worker.json"), { pid: gone.pid, at: Date.now() })
    utimesSync(folder, new Date(Date.now() - 50_000), new Date(Date.now() - 50_000))
    expect(svc.listMark()).not.toBe(working)
    expect(charts()?.activity.join("\n")).toContain("long job · disconnected")
  } finally {
    if (previous === undefined) delete process.env.ROGUESCIENTIST_HOME
    else process.env.ROGUESCIENTIST_HOME = previous
    rmSync(project, {recursive:true, force:true})
  }
}, 20000)
