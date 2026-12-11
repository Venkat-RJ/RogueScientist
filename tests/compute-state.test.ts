import { expect, test } from "bun:test"
import { mkdirSync, rmSync, utimesSync } from "node:fs"
import { join } from "node:path"
import { entries, forgetSeen, seenState, writeState } from "../src/compute/state"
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
