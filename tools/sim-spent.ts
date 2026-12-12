#!/usr/bin/env bun
/**
 * A live screen of the Spent pane in half a minute, with no real agent and no plan use.
 *
 *   bun tools/sim-spent.ts [--size 215x57]
 *
 * Rogue Scientist runs in a pseudo-terminal on a throwaway home with its simulated agents, and one of them is given
 * a task in the Laboratory. This script then writes into that home's record what a run of a day would hold:
 * research paths of several services with the tokens each used and the turns each took, and jobs that ran on this
 * computer, on Kaggle and on Hugging Face, some of them paid for. Then it prints the command's rows and the screen:
 * the pane under the sub agents, opened by a click, and at smaller sizes.
 *
 * What to look for: the four figures with a bar each, split in the colours of the services; the time worked in
 * the edge; money as two figures with their words; and, opened, every model with its tokens and its price, and a
 * plain line for what is not known.
 */
import { Database } from "bun:sqlite"
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { AGENTS_FOUND, buildFixtureHome } from "../tests/fixture-home"
const root = join(import.meta.dir, ".."), args = process.argv.slice(2)
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
const home = realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-simspent-")))
const { projects } = buildFixtureHome(home), cwd = realpathSync(projects.webshop!)
appendFileSync(join(home, ".roguescientist/config.yaml"), "\ndefault_mode: laboratory\n")
const env: Record<string, string> = { HOME: home, ROGUESCIENTIST_HOME: join(home, ".roguescientist"), ROGUESCIENTIST_SIM_STANDINS: "1", ROGUESCIENTIST_SIM_SPEED: "2", SHELL: "/bin/dash" }
const out = mkdtempSync(join(tmpdir(), "roguescientist-simspent-out-"))
const size = opt("size") ?? "215x57"
const steps = [
  { waitFor: AGENTS_FOUND }, { type: "find shorter programs for the puzzles" }, { key: "enter" }, { wait: 9000 },
  { waitFor: "Spent", timeout: 12000 }, { wait: 6000 }, { shot: "pane" },
  { clickText: "at list price", dx: 2 }, { wait: 1500 }, { shot: "opened" },
  { clickText: "at list price", dx: 2 }, { wait: 800 },
  { resize: [170, 50] }, { wait: 1500 }, { shot: "170x50" },
  { resize: [130, 46] }, { wait: 1500 }, { shot: "130x46" },
]
const shot = Bun.spawn(["bun", join(root, "tools/shot.ts"), "--size", size, "--out", out, "--cwd", cwd, "--quiet", "--script", JSON.stringify(steps), ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`])], { stdout: "pipe", stderr: "pipe" })
const cli = async (session: string, ...words: string[]) => {
  const p = Bun.spawn([join(root, "bin/roguescientist"), ...words], { cwd, env: { ...process.env, ...env, ROGUESCIENTIST_SESSION_ID: session }, stdout: "pipe", stderr: "pipe" })
  const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return (o + e).trim()
}

// the conversation that leads, once it is there
let lead: string | undefined
for (let i = 0; i < 300 && !lead; i++) {
  await Bun.sleep(200)
  try { const db = new Database(join(env.ROGUESCIENTIST_HOME!, "roguescientist.db"), { readonly: true }); lead = (db.query("SELECT id FROM sessions WHERE parent_id IS NULL AND space = 'laboratory' ORDER BY created_at DESC LIMIT 1").get() as any)?.id; db.close() } catch {}
}
console.log("lead:", lead)
if (lead) {
  process.env.ROGUESCIENTIST_HOME = env.ROGUESCIENTIST_HOME
  const { Store } = await import("../src/store/db")
  const store = new Store()
  const h = 3_600_000, t0 = Date.now() - 20 * h
  // research paths and minds of a day: the service, the model, hours in turns, and tokens sent, from the cache, written, back
  const paths: Array<[string, string, string, number, number, number, number, number, number]> = [
    ["finish-study", "claude-cli", "claude-fable-5-2", 14.2, 96, 210e6, 203e6, 5.1e6, 0.9e6],
    ["middle-builder", "claude-cli", "claude-opus-5-5", 21.5, 180, 190e6, 184e6, 4.4e6, 1.4e6],
    ["upper-chains", "claude-cli", "claude-sonnet-5-5", 18.3, 150, 96e6, 93e6, 2.1e6, 1.1e6],
    ["forward-starts", "claude-cli", "claude-haiku-5-5", 3.1, 40, 9e6, 8.2e6, 0.5e6, 0.2e6],
    ["value-walk", "codex-cli", "gpt-6-luna", 6.4, 50, 62e6, 60e6, 0, 0.3e6],
    ["think-huggingface", "huggingface", "Qwen/Qwen3.8-2.4T-A95B", 1.6, 12, 0.04e6, 0, 0, 0.6e6],
    ["think-nvidia", "nvidia", "moonshotai/kimi-k3.1-pro", 2.9, 10, 0.02e6, 0, 0, 0.2e6],
  ]
  for (const [n, [name, provider, model, hrs, turns, input, cached, written, output]] of paths.entries()) {
    const id = `sim-spent-${n}`
    store.saveSession({ id, title: `↳ ${name} · a task of the run`, provider, model, cwd, origin: "roguescientist", status: "idle", createdAt: t0 + n * 60_000, updatedAt: t0 + 19 * h, parentId: lead!, space: "laboratory", usage: { inputTokens: input, outputTokens: output, cachedTokens: cached, spent: { input, cached, written, output } } } as never)
    const each = (hrs * h) / turns
    for (let k = 0; k < turns; k++) {
      const at = t0 + n * 60_000 + k * each * 1.2
      store.logEvent({ sessionId: id, type: "prompt", source: "user", summary: "go on", ts: at })
      store.logEvent({ sessionId: id, type: "turn.completed", source: "agent", summary: "done", ts: at + each })
    }
  }
  store.close()
  // jobs as their records: where each ran, for how long, and what a paid one came to
  const jobsDir = join(env.ROGUESCIENTIST_HOME!, "compute", "jobs")
  const job = (n: number, provider: string, minutes: number, usd?: number) => {
    const id = `job-simspent${String(n).padStart(6, "0")}`, dir = join(jobsDir, id), startedAt = t0 + n * 40_000
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, "record.json"), JSON.stringify({ id, provider, runtimeId: `${provider}-1`, project: cwd, name: `sim job ${n}`, argv: ["true"], inputs: [], outputs: [], status: "completed", createdAt: startedAt, startedAt, endedAt: startedAt + minutes * 60_000, exitCode: 0, metricsPath: join(dir, "metrics.json"), logPath: join(dir, "log.txt"), outputDir: join(dir, "out"), sessionId: lead, usage: { elapsedMs: minutes * 60_000, ...(usd ? { estimatedUsd: usd, remoteSeconds: minutes * 60 } : {}) } }))
  }
  for (let n = 0; n < 900; n++) job(n, "local", 15)
  for (let n = 900; n < 1100; n++) job(n, "hf", 58, 0.028)
  for (let n = 1100; n < 1140; n++) job(n, "kaggle", 33)
  await Bun.sleep(4000)
  console.log("--- roguescientist spent:\n" + await cli(lead, "spent"))
}
const [err, code] = await Promise.all([new Response(shot.stderr).text(), shot.exited])
console.log("capture exit", code, err.slice(0, 600))
for (const name of ["pane", "opened", "170x50", "130x46", "timeout"]) { try { console.log(`\n===== ${name}\n` + readFileSync(join(out, `${name}.txt`), "utf8")) } catch {} }
console.log("home", home, "out", out)
