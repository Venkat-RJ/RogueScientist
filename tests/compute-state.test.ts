import { expect, test } from "bun:test"
import { mkdirSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { entries, forgetSeen, records, seenState, writeState } from "../src/compute/state"
import { ComputeService } from "../src/compute/service"
import { tempDir } from "./helpers"

test("a record is read from disk again only when its file is another one", () => {
  const dir = tempDir(), file = join(dir, "record.json")
  expect(seenState(file)).toBeUndefined()
  writeState(file, { id: "job-a", status: "queued" })
  const first = seenState<{ status: string }>(file)
  expect(first).toEqual({ id: "job-a", status: "queued" } as any)
  // the same file: the same value, not a second reading of it
  expect(seenState(file)).toBe(first)
  // every write puts a new file in its place, of the same size here and within the same moment
  writeState(file, { id: "job-a", status: "failed" })
  expect(seenState<{ status: string }>(file)?.status).toBe("failed")
  rmSync(file)
  expect(seenState(file)).toBeUndefined()
  forgetSeen(dir, new Set())
})

test("the folders of a folder follow what is added and removed, at once and after the folder has stood a while", () => {
  const dir = tempDir()
  expect(entries(join(dir, "none"))).toEqual([])
  mkdirSync(join(dir, "one"))
  expect(entries(dir)).toEqual(["one"])
  mkdirSync(join(dir, "two"))
  expect(entries(dir).sort()).toEqual(["one", "two"])
  // a folder last changed long ago: its list is kept, and still follows the next change
  const long = new Date(Date.now() - 60_000)
  utimesSync(dir, long, long)
  const kept = entries(dir)
  expect(kept.sort()).toEqual(["one", "two"])
  kept.push("not there") // the list handed out is the caller's own
  expect(entries(dir).sort()).toEqual(["one", "two"])
  rmSync(join(dir, "one"), { recursive: true })
  expect(entries(dir)).toEqual(["two"])
  utimesSync(dir, long, long)
  expect(entries(dir)).toEqual(["two"])
  mkdirSync(join(dir, "three"))
  expect(entries(dir).sort()).toEqual(["three", "two"])
})

test("the list of jobs follows the records on disk, and a row handed out is the caller's own", () => {
  const root = tempDir(), service = new ComputeService(root)
  const record = (id: string, status: string, createdAt: number) => {
    // the states are written as text here: the list hands on whatever the record says
    mkdirSync(join(root, "jobs", id), { recursive: true })
    writeState(join(root, "jobs", id, "record.json"), { id, project: "/p", status, createdAt, provider: "local" })
  }
  expect(service.listJobs()).toEqual([])
  record("job-a", "completed", 1)
  record("job-b", "failed", 2)
  expect(service.listJobs().map(j => `${j.id} ${j.status}`)).toEqual(["job-b failed", "job-a completed"])
  const rows = service.listJobs()
  ;(rows[0] as any).status = "changed by the caller"
  expect(service.listJobs().map(j => j.status)).toEqual(["failed", "completed"])
  record("job-a", "cancelled", 1)
  record("job-c", "completed", 3)
  expect(service.listJobs().map(j => `${j.id} ${j.status}`)).toEqual(["job-c completed", "job-b failed", "job-a cancelled"])
  // a job that should be running and has no worker is said to have lost it, at every look and not from what was kept
  record("job-d", "running", 4)
  expect(service.listJobs()[0]).toMatchObject({ id: "job-d", status: "disconnected" })
  rmSync(join(root, "jobs", "job-b"), { recursive: true })
  expect(service.listJobs().map(j => j.id)).toEqual(["job-d", "job-c", "job-a"])
  expect(service.job("job-a").status).toBe("cancelled")
})

test("the jobs of a project are those sent from its folder and from folders inside it, and no others", () => {
  // a lead sent a Hugging Face job from lead/hf1 inside the project, and the Compute pane of the project did not list it (a live run, 2026-12-17)
  const root = tempDir(), service = new ComputeService(join(root, "home"))
  const project = join(root, "santa"), inside = join(project, "lead", "hf1"), beside = join(root, "santa-2"), elsewhere = join(root, "other")
  for (const dir of [inside, beside, elsewhere]) mkdirSync(dir, { recursive: true })
  const record = (id: string, folder: string, createdAt: number) => {
    mkdirSync(join(root, "home", "jobs", id), { recursive: true })
    writeState(join(root, "home", "jobs", id, "record.json"), { id, project: realpathSync(folder), status: "completed", createdAt, provider: "local" })
  }
  record("job-here", project, 1)
  record("job-inside", inside, 2)
  record("job-beside", beside, 3)
  record("job-elsewhere", elsewhere, 4)
  expect(service.listJobs(project).map(j => j.id)).toEqual(["job-inside", "job-here"])
  expect(service.listJobs(inside).map(j => j.id)).toEqual(["job-inside"])
  expect(service.listJobs().length).toBe(4)
})

/** A record written as another process writes it: a new file in the place of the old one, which this process is told nothing about. */
function writtenElsewhere(file: string, value: unknown) {
  writeFileSync(file + ".elsewhere", JSON.stringify(value) + "\n")
  renameSync(file + ".elsewhere", file)
}

test("a list of records asks at every look only about those that can still be written", () => {
  const dir = tempDir(), folder = join(dir, "jobs")
  type Row = { id: string; status: string }
  const settled = (row: Row) => row.status === "completed"
  const file = (id: string) => join(folder, id, "record.json")
  const look = () => records<Row>(folder, settled)
  const says = () => [...look().rows.values()].map(r => `${r.id} ${r.status}`).sort()
  // no folder yet: nothing, and no fault
  expect(says()).toEqual([])
  for (let n = 0; n < 200; n++) { const id = `job-${String(n).padStart(3, "0")}`; mkdirSync(join(folder, id), { recursive: true }); writtenElsewhere(file(id), { id, status: "completed" }) }
  mkdirSync(join(folder, "job-run")); writtenElsewhere(file("job-run"), { id: "job-run", status: "running" })
  mkdirSync(join(folder, "job-bare")) // a folder whose record is not written yet
  expect(look().rows.size).toBe(201)
  const stood = look().version
  // nothing was written: the same rows, by identity, and the same version
  const first = look().rows.get("job-000")
  expect(look().rows.get("job-000")).toBe(first as Row)
  expect(look().version).toBe(stood)
  // a record that can still be written is followed at the very next look, whoever wrote it
  writtenElsewhere(file("job-run"), { id: "job-run", status: "completed" })
  expect(look().rows.get("job-run")?.status).toBe("completed")
  expect(look().version).toBeGreaterThan(stood)
  // so is one whose record came after its folder
  writtenElsewhere(file("job-bare"), { id: "job-bare", status: "running" })
  expect(look().rows.get("job-bare")?.status).toBe("running")
  // a record this process writes is seen at once, also one that had ended
  writeState(file("job-007"), { id: "job-007", status: "running" })
  expect(look().rows.get("job-007")?.status).toBe("running")
  // one that had ended and is written by something else is found once the looks have gone round the folder
  writtenElsewhere(file("job-150"), { id: "job-150", status: "failed" })
  let looks = 0
  while (look().rows.get("job-150")?.status !== "failed" && looks < 20) looks++
  expect(looks).toBeLessThan(8)
  // folders that come and go are followed at once
  mkdirSync(join(folder, "job-new")); writtenElsewhere(file("job-new"), { id: "job-new", status: "completed" })
  rmSync(join(folder, "job-001"), { recursive: true })
  const now = look().rows
  expect(now.has("job-new")).toBe(true)
  expect(now.has("job-001")).toBe(false)
  expect(now.size).toBe(202)
  // the folder gone: nothing is held of it
  rmSync(folder, { recursive: true })
  expect(says()).toEqual([])
})

test("the list of jobs sees a job that ended elsewhere, one recovered elsewhere, and says when the jobs changed", () => {
  const root = tempDir(), service = new ComputeService(root)
  const file = (id: string) => join(root, "jobs", id, "record.json")
  const record = (id: string, more: Record<string, unknown>) => { mkdirSync(join(root, "jobs", id), { recursive: true }); writtenElsewhere(file(id), { id, project: "/p", provider: "hf", createdAt: 1, ...more }) }
  record("job-done", { status: "completed" })
  record("job-lost", { status: "disconnected", createdAt: 2 })
  record("job-again", { status: "failed", recoverable: true, createdAt: 3 })
  expect(service.listJobs().map(j => `${j.id} ${j.status}`)).toEqual(["job-again failed", "job-lost disconnected", "job-done completed"])
  const stood = service.jobsVersion()
  expect(service.jobsVersion()).toBe(stood)
  // a lost job and one that can be recovered are written again by the worker that takes them up, in another process
  record("job-lost", { status: "completed", createdAt: 2 })
  record("job-again", { status: "completed", createdAt: 3 })
  expect(service.listJobs().map(j => `${j.id} ${j.status}`)).toEqual(["job-again completed", "job-lost completed", "job-done completed"])
  expect(service.jobsVersion()).toBeGreaterThan(stood)
})

test("what the conversations of a goal still hold: their jobs that wait or run and the Colab machines they took that are still held", () => {
  // at the end of a goal the jobs of its paths were stopped and an L4 one of them took stood held at 2.73 units an hour
  // with nothing on it (a live run, 2026-12-17): a machine now carries the conversation that took it
  const root = tempDir(), service = new ComputeService(root), at = Date.now()
  const job = (id: string, sessionId: string | undefined, status: string) => {
    mkdirSync(join(root, "jobs", id), { recursive: true })
    writeState(join(root, "jobs", id, "record.json"), { id, project: "/p", status, createdAt: at, provider: "kaggle", ...(sessionId ? { sessionId } : {}) })
    // this test's own process stands for the worker that watches it
    if (status === "queued") writeFileSync(join(root, "jobs", id, "worker.json"), JSON.stringify({ pid: process.pid, at }))
  }
  const machine = (id: string, sessionId: string | undefined, status: string, worker = true) => {
    mkdirSync(join(root, "runtimes", id), { recursive: true })
    writeState(join(root, "runtimes", id, "record.json"), { id, provider: "colab", accelerator: "l4", status, createdAt: at, deadlineAt: at + 3_600_000, ...(sessionId ? { sessionId } : {}) })
    if (worker) writeFileSync(join(root, "runtimes", id, "worker.json"), JSON.stringify({ pid: process.pid, at }))
  }
  job("job-path", "s-path", "queued"); job("job-path-done", "s-path", "completed"); job("job-lead", "s-lead", "queued")
  machine("rs-path", "s-path", "ready"); machine("rs-path-gone", "s-path", "released"); machine("rs-path-going", "s-path", "releasing")
  machine("rs-lead", "s-lead", "ready"); machine("rs-person", undefined, "ready")
  // one whose worker was lost while it was being given back still holds the machine, and is given back again
  machine("rs-path-lost", "s-path", "releasing", false)
  const held = service.heldBy(id => id === "s-path")
  expect(held.jobs.map(j => j.id)).toEqual(["job-path"])
  expect(held.machines.map(m => m.id).sort()).toEqual(["rs-path", "rs-path-lost"])
  // a machine the person took has no conversation on it and is no goal's to give back
  expect(service.heldBy(() => true).machines.map(m => m.id).sort()).toEqual(["rs-lead", "rs-path", "rs-path-lost"])
})

