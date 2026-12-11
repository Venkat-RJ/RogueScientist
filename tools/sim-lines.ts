#!/usr/bin/env bun
/**
 * The Analytics page on a screen in about half a minute, with no real agent and no plan use.
 *
 *   bun tools/sim-lines.ts                     a few sample paths
 *   bun tools/sim-lines.ts --tasks FILE.json   the paths of a real run: {"paths": [{"name", "task", "t", "rows", "gains"}]}
 *   bun tools/sim-lines.ts --size 200x57
 *
 * Rogue Scientist runs in a pseudo-terminal on a throwaway home with its simulated agents, and one of them is given a
 * task in the Laboratory. This script then writes research paths into that home's record as that agent would have
 * started them (a conversation, its share and the task it was handed) and their attempts into the score file, and
 * opens the page. It prints the screen with the first line chosen, with another chosen, and at two smaller sizes.
 *
 * What to look for: every row inside its width, the bar and the share agreeing, the chosen line's paths under it,
 * the map beside the rows where there is room and gone where there is not.
 */
import { Database } from "bun:sqlite"
import { appendFileSync, mkdtempSync, readFileSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { AGENTS_FOUND, buildFixtureHome } from "../tests/fixture-home"
const root = join(import.meta.dir, ".."), args = process.argv.slice(2)
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
const home = realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-simlines-")))
const { projects } = buildFixtureHome(home), cwd = projects.webshop!
// the page is of the Laboratory: a conversation there leads research paths
appendFileSync(join(home, ".roguescientist/config.yaml"), "\ndefault_mode: laboratory\n")
const env: Record<string, string> = { HOME: home, ROGUESCIENTIST_HOME: join(home, ".roguescientist"), ROGUESCIENTIST_SIM_STANDINS: "1", ROGUESCIENTIST_SIM_SPEED: "2", SHELL: "/bin/dash" }
const out = mkdtempSync(join(tmpdir(), "roguescientist-simlines-out-"))
const size = opt("size") ?? "170x48"
const steps = [
  { waitFor: AGENTS_FOUND }, { type: "find tighter packings of squares" }, { key: "enter" }, { wait: 9000 },
  { clickText: "Analytics", dx: 2 }, { waitFor: "Lines of work", timeout: 8000 }, { wait: 6500 }, { shot: "page" },
  { type: "j" }, { type: "j" }, { wait: 800 }, { shot: "third" },
  { resize: [110, 36] }, { wait: 1500 }, { shot: "110x36" },
  { resize: [80, 30] }, { wait: 1500 }, { shot: "80x30" },
]
const shot = Bun.spawn(["bun", join(root, "tools/shot.ts"), "--size", size, "--out", out, "--cwd", cwd, "--quiet", "--script", JSON.stringify(steps), ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`])], { stdout: "pipe", stderr: "pipe" })

// the conversation that leads, once it is there
let lead: string | undefined
for (let i = 0; i < 300 && !lead; i++) {
  await Bun.sleep(200)
  try { const db = new Database(join(env.ROGUESCIENTIST_HOME!, "roguescientist.db"), { readonly: true }); lead = (db.query("SELECT id FROM sessions WHERE parent_id IS NULL AND space = 'laboratory' ORDER BY created_at DESC LIMIT 1").get() as any)?.id; db.close() } catch {}
}
console.log("lead:", lead)
type Given = { name: string; task: string; t: number; rows: number; gains: number }
const SAMPLE: Given[] = (() => {
  const t0 = Date.now() - 5 * 3600_000, at = (m: number) => t0 + m * 60_000
  const anneal = "Run simulated annealing with a slow cooling schedule on the incumbent layout and report the temperature that worked", tile = "Build a periodic tiling from rigid bands and report where the seam between the bands leaves a void", bound = "Rank the counts by their gap to the published marks and find which bound each one misses"
  return [
    { name: "anneal-squares", task: anneal + " for counts near a square number", t: at(0), rows: 420, gains: 2 }, { name: "anneal-gaps", task: anneal + " for the counts whose gap is widest", t: at(12), rows: 310, gains: 0 },
    { name: "anneal-random", task: anneal + " from random starts and compare the cooling", t: at(25), rows: 1250, gains: 3 }, { name: "bands-two", task: tile + " for bands of two widths", t: at(40), rows: 64, gains: 0 },
    { name: "bands-sheared", task: tile + " when the bands are sheared", t: at(61), rows: 38, gains: 1 }, { name: "bands-corner", task: tile + " at the corner of the box", t: at(90), rows: 12, gains: 0 },
    { name: "gap-ranking", task: bound + " and say which construction is published for it", t: at(120), rows: 9, gains: 0 }, { name: "gap-followup", task: bound + ", continuing from gap-ranking with the twenty widest", t: at(150), rows: 77, gains: 0 },
    { name: "lower-bound", task: "Prove a lower bound for the side of the box by a counting argument on the perimeter", t: at(180), rows: 0, gains: 0 }, { name: "survey", task: "Read the published records and list which counts have a known optimal construction", t: at(200), rows: 5, gains: 0 },
  ]
})()
const given: Given[] = opt("tasks") ? JSON.parse(readFileSync(opt("tasks")!, "utf8")).paths : SAMPLE
if (lead) {
  process.env.ROGUESCIENTIST_HOME = env.ROGUESCIENTIST_HOME
  const { Store } = await import("../src/store/db")
  const store = new Store(join(env.ROGUESCIENTIST_HOME!, "roguescientist.db"))
  const lines: string[] = [JSON.stringify({ score: 30, goal: "min", name: "Full packing score", note: "where the run began" })]
  let best = 30
  given.forEach((p, i) => {
    const id = `ssim${String(i).padStart(4, "0")}`
    store.saveSession({ id, title: `↳ ${p.name} · ${p.task.slice(0, 40)}`, provider: "codex-cli", cwd, origin: "roguescientist", status: "idle", createdAt: p.t, updatedAt: p.t + 3600_000, parentId: lead!, space: "laboratory" })
    store.set(`compute:share:${id}`, { lead, path: p.name, machines: [{ id: "local", cores: 2 }], at: p.t })
    store.saveItems(id, [{ seq: 1, item: { kind: "user", id: `${id}-1`, ts: p.t, source: "collab", text: `You are helping another agent inside Rogue Scientist. The agent is leading the conversation. Rogue Scientist assigned you the task below.\n\nTask:\n${p.task}` } }])
    for (let k = 0; k < p.rows; k++) lines.push(JSON.stringify(k < p.gains ? { path: p.name, score: (best -= 0.001), note: "a new best" } : { path: p.name, score: best + 1 + k / 1000, note: "tried" }))
  })
  store.close()
  appendFileSync(join(cwd, "roguescientist-score.jsonl"), lines.join("\n") + "\n")
  console.log(`wrote ${given.length} paths and ${lines.length} attempts`)
}
const [err, code] = await Promise.all([new Response(shot.stderr).text(), shot.exited])
console.log("capture exit", code, err.slice(0, 600))
for (const name of ["page", "third", "110x36", "80x30", "timeout"]) { try { console.log(`\n===== ${name}\n` + readFileSync(join(out, `${name}.txt`), "utf8")) } catch {} }
console.log("home", home, "out", out)
console.log("pictures:", ["page", "third", "110x36", "80x30"].map(n => join(out, n + ".png")).join(" "))
