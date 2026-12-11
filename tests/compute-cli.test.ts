import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Feed } from "../src/board/feed"
import { ComputeService } from "../src/compute/service"
import type { ComputeJob } from "../src/compute/types"

let dir: string
let project: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "roguescientist-compute-cli-"))
  project = join(dir, "project")
  mkdirSync(project)
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function command(...args: string[]) {
  const cli = Bun.spawn([join(import.meta.dir, "..", "bin", "roguescientist"), "compute", ...args], {
    cwd: project, env: { ...process.env, ROGUESCIENTIST_HOME: join(dir, "home") },
    stdout: "pipe", stderr: "pipe",
  })
  const [out, err, exit] = await Promise.all([new Response(cli.stdout).text(), new Response(cli.stderr).text(), cli.exited])
  return { out, err, exit }
}

test("a detached job keeps running after submit exits and supplies the project's existing board feed", async () => {
  writeFileSync(join(project, "data.txt"), "dataset payload")
  writeFileSync(join(project, "bunfig.toml"), 'preload = ["./preload.ts"]\n')
  writeFileSync(join(project, "preload.ts"), 'throw new Error("project preload escaped its project")\n')
  const code = `
    await Bun.sleep(400);
    console.log("trained");
    await Bun.write(process.env.ROGUESCIENTIST_METRICS_FILE, '{"epoch":1,"score":0.8}\\n');
    await Bun.write("model.bin", await Bun.file("data.txt").text());
  `
  const result = await command("submit", "--input", "data.txt", "--output", "model.bin", "--json", "--", process.execPath, "-e", code)
  expect(result.exit).toBe(0)
  const job = JSON.parse(result.out) as ComputeJob
  expect(job.status).toBe("queued")
  const finished = await command("wait", job.id, "--seconds", "8", "--json")
  expect(finished.exit).toBe(0)
  expect(JSON.parse(finished.out)).toMatchObject({ status: "completed", exitCode: 0 })
  expect((await command("logs", job.id)).out).toContain("trained")
  const files = JSON.parse((await command("artifacts", job.id, "--json")).out)
  expect(files.map((file: { path: string }) => file.path)).toEqual(["model.bin"])
  expect(readFileSync(files[0].absolutePath, "utf8")).toBe("dataset payload")
  const source = `.roguescientist-compute/${job.id}/metrics.jsonl`
  const boardFeed = new Feed(project)
  await boardFeed.refresh([source])
  expect(boardFeed.data(source).runs[0]?.table.rows).toEqual([expect.objectContaining({ epoch: 1, score: 0.8 })])
})

test("a separate invocation can cancel the worker after the submitter exits", async () => {
  const submitted = await command("submit", "--json", "--", process.execPath, "-e", "await Bun.sleep(15_000)")
  const job = JSON.parse(submitted.out) as ComputeJob
  try {
    const waited = await command("wait", job.id, "--seconds", "0.1", "--json")
    expect(waited.exit).toBe(3)
    const stopped = await command("stop", job.id, "--json")
    expect(JSON.parse(stopped.out).status).toBe("cancelled")
    expect((await command("wait", job.id)).exit).toBe(1)
  } finally {
    await command("stop", job.id)
  }
})

test("hard compute-unit caps fail before there is an allocation record or request", async () => {
  const service = new ComputeService(join(dir, "home"))
  await expect(service.allocate("t4", 5, 1)).rejects.toThrow("cannot enforce a compute-unit cap")
  expect(service.listRuntimes()).toEqual([])
  expect((await command("allocate", "t4")).exit).toBe(2)
})

test("an approved lease expires and the detached worker confirms provider release", async () => {
  const cli = join(dir, "colab"), fixture = join(import.meta.dir, "fixtures", "colab-cli.ts")
  const colabState = join(dir, "sessions")
  writeFileSync(cli, `#!/bin/sh\nexec '${process.execPath}' '${fixture}' "$@"\n`, { mode: 0o700 })
  writeFileSync(colabState + ".scenario", "{}")
  const approval = Bun.spawn([
    process.execPath, "-e",
    'import {ComputeService} from "./src/compute/service"; console.log(JSON.stringify(await new ComputeService().allocate("t4", 0.06)));',
  ], {
    cwd: join(import.meta.dir, ".."),
    env: { ...process.env, ROGUESCIENTIST_HOME: join(dir, "home"), ROGUESCIENTIST_COLAB_COMMAND: cli, ROGUESCIENTIST_COLAB_STATE: colabState },
    stdout: "pipe", stderr: "pipe",
  })
  const [output, code] = await Promise.all([new Response(approval.stdout).text(), approval.exited])
  expect(code).toBe(0)
  const { id, status } = JSON.parse(output)
  expect(status).toBe("ready")
  const service = new ComputeService(join(dir, "home", "compute"))
  const end = Date.now() + 12_000
  while (service.runtime(id).status !== "released" && Date.now() < end) await Bun.sleep(100)
  expect(service.runtime(id).status).toBe("released")
  const calls = readFileSync(colabState + ".calls", "utf8").trim().split("\n").map(line => JSON.parse(line))
  expect(calls.slice(-2)).toEqual([["stop", "-s", id], ["sessions"]])
}, 15_000)

test("headless Hugging Face submission ends before creating a compute job", async () => {
  // a job there is paid by the minute: one that does not say how long it may run is not taken
  const attempt = await command("submit","--runtime","hf","--","echo","hello")
  expect(attempt.exit).toBe(1)
  expect(attempt.err).toContain("say the longest it may run with --minutes")
  const unnamed = await command("submit","--runtime","hf","--minutes","5","--","echo","hello")
  expect(unnamed.exit).toBe(1)
  expect(unnamed.err).toContain("--flavor NAME")
  // data that Kaggle holds is attached on Kaggle only, and by the names Kaggle uses
  const elsewhere = await command("submit","--runtime","local","--competition","some-competition","--","echo","hello")
  expect(elsewhere.exit).toBe(1)
  expect(elsewhere.err).toContain("they go with --runtime kaggle. Nothing was started.")
  const misnamed = await command("submit","--runtime","kaggle","--dataset","no-owner","--","echo","hello")
  expect(misnamed.exit).toBe(1)
  expect(misnamed.err).toContain("a dataset is OWNER/NAME. Nothing was started.")
  expect(JSON.parse((await command("jobs","--json")).out)).toEqual([])
})

test("a batch runs several experiments at once and gives one table back, the best first", async () => {
  writeFileSync(join(project, "roguescientist-score.jsonl"), '{"score":30,"goal":"min","name":"Full score"}\n')
  writeFileSync(join(project, "try.ts"), `
    const width = Number(process.argv[2])
    await Bun.sleep(300)
    if (width === 1.8) { console.log("the band left the container"); process.exit(2) }
    await Bun.write(process.env.ROGUESCIENTIST_METRICS_FILE!, JSON.stringify({ score: 20 + Math.abs(width - 1.4) * 10 }) + "\\n")
  `)
  const began = Date.now()
  const result = await command("batch", "--name", "band widths", "--runtime", "local", "--vary", "width=1.2,1.4,1.6,1.8", "--", process.execPath, "try.ts", "{width}")
  // the four ran together: one after another they would have taken more than a second of sleeping alone
  expect(result.out).toContain('Batch "band widths": 4 experiments at once on this computer')
  const rows = result.out.split("\n").filter(line => line.startsWith("  width="))
  expect(rows.map(r => r.trim().split(/\s+/).slice(0, 2).join(" "))).toEqual(["width=1.4 completed", "width=1.2 completed", "width=1.6 completed", "width=1.8 failed"])
  expect(rows[0]).toContain("score 20")
  expect(rows[3]).toContain("the band left the container")
  expect(result.out).toContain("Best of these: width=1.4, 20 (lower is better).")
  expect(result.out).toContain("These are not in the score file by themselves")
  expect(result.exit).toBe(1) // one of them failed
  expect(Date.now() - began).toBeLessThan(20_000)
  // each experiment is a job of its own that says which batch and which idea it belongs to
  const jobs = new ComputeService(join(dir, "home", "compute")).listJobs()
  expect(jobs.map(j => j.name).sort()).toEqual(["band widths · width=1.2", "band widths · width=1.4", "band widths · width=1.6", "band widths · width=1.8"])
  expect(new Set(jobs.map(j => j.batch?.id)).size).toBe(1)
  expect(jobs[0]!.batch).toMatchObject({ name: "band widths" })
}, 60_000)

test("a batch of different commands, and what is not a batch", async () => {
  const two = await command("batch", "--name", "two ways", "--runtime", "local", "--json", "--", process.execPath, "-e", "console.log('first way')", ":::", process.execPath, "-e", "console.log('second way')")
  const read = JSON.parse(two.out)
  expect(read.experiments.map((e: { label: string; status: string; last: string }) => [e.label, e.status, e.last])).toEqual([["a", "completed", "first way"], ["b", "completed", "second way"]])
  expect(two.exit).toBe(0)
  expect((await command("batch", "--runtime", "local", "--", "echo", "one")).err).toContain("A batch is several experiments at once")
  expect((await command("batch", "--runtime", "local", "--vary", "lr=1,2", "--", "echo", "one")).err).toContain("No {lr} stands in the command")
}, 60_000)
