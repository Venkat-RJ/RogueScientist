#!/usr/bin/env bun
/**
 * The Analytics page on a screen in about half a minute, with no real agent and no plan use.
 *
 *   bun tools/sim-lines.ts                     multi-model sample paths, attempts and ideas
 *   bun tools/sim-lines.ts --size 170x48
 *   bun tools/sim-lines.ts --attempts 100000   the same, with that many attempts more in the score file
 *
 * With --attempts the paths keep trying variations of their own notes (other settings and seeds), and each path's
 * best climbs now and then, so the page is seen as it stands after a long run.
 *
 * Captures the page (the map coloured by score), the pointer on a try of the best approach after z zoomed onto it
 * (hover), the map zoomed in with the wheel, the map coloured by model and by approach, and two narrower sizes.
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
appendFileSync(join(home, ".roguescientist/config.yaml"), "\ndefault_mode: laboratory\n")
const env: Record<string, string> = { HOME: home, ROGUESCIENTIST_HOME: join(home, ".roguescientist"), ROGUESCIENTIST_SIM_STANDINS: "1", ROGUESCIENTIST_SIM_SPEED: "2", SHELL: "/bin/dash" }
const out = mkdtempSync(join(tmpdir(), "roguescientist-simlines-out-"))
const size = opt("size") ?? "170x48"
const extra = Math.max(0, Math.floor(Number(opt("attempts") ?? 0)) || 0)
// a long score file takes longer to be read and laid out before the page is captured
const settle = 6500 + Math.ceil(extra / 10_000) * 1000
const steps = [
  { waitFor: AGENTS_FOUND }, { type: "optimize temporal classification auc" }, { key: "enter" }, { wait: 9000 },
  { clickText: "Analytics", dx: 2 }, { waitFor: "Map of what was tried", timeout: 8000 + settle }, { wait: settle }, { shot: "page" },
  // z zooms onto the approach that came nearest the goal: the middle of the map is then its tries, and one is under the pointer
  { type: "z" }, { wait: 1500 + Math.ceil(extra / 20_000) * 500 },
  { moveText: "Map of what was tried", dx: 30, dy: 16 }, { wait: 700 }, { shot: "hover" },
  { type: "0" }, { wait: 800 },
  { scrollText: "Map of what was tried", dx: 30, dy: 16, n: -9 }, { wait: 1500 + Math.ceil(extra / 20_000) * 500 }, { shot: "zoomed" },
  { type: "0" }, { wait: 800 },
  { type: "c" }, { wait: 800 }, { shot: "models" },
  { type: "c" }, { wait: 800 }, { shot: "approaches" },
  { type: "c" }, { resize: [110, 36] }, { wait: 1500 }, { shot: "110x36" },
  { resize: [80, 30] }, { wait: 1500 }, { shot: "80x30" },
]
const shot = Bun.spawn(["bun", join(root, "tools/shot.ts"), "--size", size, "--out", out, "--cwd", cwd, "--quiet", "--script", JSON.stringify(steps), ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`])], { stdout: "pipe", stderr: "pipe" })

let lead: string | undefined
for (let i = 0; i < 300 && !lead; i++) {
  await Bun.sleep(200)
  try {
    const db = new Database(join(env.ROGUESCIENTIST_HOME!, "roguescientist.db"), { readonly: true })
    lead = (db.query("SELECT id FROM sessions WHERE parent_id IS NULL AND space = 'laboratory' ORDER BY created_at DESC LIMIT 1").get() as any)?.id
    db.close()
  } catch { /* wait */ }
}
console.log("lead:", lead)

if (lead) {
  process.env.ROGUESCIENTIST_HOME = env.ROGUESCIENTIST_HOME
  const { Store } = await import("../src/store/db")
  const store = new Store(join(env.ROGUESCIENTIST_HOME!, "roguescientist.db"))
  const t0 = Date.now() - 3 * 3600_000, at = (m: number) => t0 + m * 60_000

  const samplePaths = [
    {
      name: "gbdt-time", provider: "google", model: "gemini-4-flash", status: "working" as const, t: at(0),
      task: "Explore temporal validation and gradient boosted trees.",
      rows: [
        { score: 0.812, note: "temporal year-split LightGBM baseline with target encoding" },
        { score: 0.828, note: "out-of-fold target encoding on year-split folds" },
        { score: 0.841, note: "out-of-fold target encoding + monotone age constraint on LightGBM" },
        { score: 0.848, note: "OOF target encoding on year-split folds + monotone age and depth 6" },
      ],
    },
    {
      name: "xgb-folds", provider: "claude-cli", model: "claude-opus-5-5", status: "idle" as const, t: at(10),
      task: "Try XGBoost with interaction features and rolling cohort statistics.",
      rows: [
        { score: 0.819, note: "XGBoost year-split baseline with cohort target encoding" },
        { score: 0.834, note: "XGBoost depth 5 with pairwise feature interactions and OOF encoding" },
        { score: 0.844, note: "XGBoost regularized interaction terms on year-split folds" },
      ],
    },
    {
      name: "spline-res", provider: "google", model: "gemini-4-pro", status: "idle" as const, t: at(25),
      task: "Explore periodic Fourier splines and smooth residual models.",
      rows: [
        { score: 0.801, note: "periodic Fourier spline basis on continuous seasonal features" },
        { score: 0.832, note: "periodic Fourier spline ridge regression + tree residuals" },
        { score: 0.845, note: "Fourier spline trend + GBDT residual stacking blend" },
      ],
    },
    {
      name: "mlp-wide", provider: "codex-cli", model: "gpt-6.2-sol", status: "idle" as const, t: at(35),
      task: "Train wide tabular MLP with cosine learning rate schedule.",
      rows: [
        { score: 0.818, note: "deep tabular MLP with batch norm and cosine decay" },
        { score: 0.824, note: "deep tabular MLP with dropout 0.3 and cosine learning rate decay" },
        { score: 0.821, note: "deep tabular MLP wider hidden layer 512 with cosine decay" },
        { score: 0.820, note: "deep tabular MLP residual blocks with weight decay" },
        { score: 0.819, note: "deep tabular MLP label smoothing 0.05 with cosine decay" },
      ],
    },
    {
      name: "rank-cal", provider: "claude-cli", model: "claude-opus-5-5", status: "working" as const, t: at(55),
      task: "Investigate probability calibration and rank averaging across families.",
      rows: [
        { score: 0.829, note: "isotonic calibration on fold-averaged probabilities" },
        { score: 0.836, note: "temperature scaling calibration per year cohort" },
      ],
    },
  ]

  const scoreLines: string[] = [JSON.stringify({ score: 0.78, goal: "max", name: "val_auc", noise: 0.002, note: "logistic regression baseline", time: new Date(at(-5)).toISOString() })]
  const ideas: Array<{ from: string; path: string; agent: string; text: string; at: number }> = []
  let minute = 2
  samplePaths.forEach((p, i) => {
    const id = `ssim${String(i).padStart(4, "0")}`
    store.saveSession({ id, title: `↳ ${p.name} · ${p.task.slice(0, 36)}`, provider: p.provider, model: p.model, cwd, origin: "roguescientist", status: p.status, createdAt: p.t, updatedAt: p.t + 1800_000, parentId: lead!, space: "laboratory" })
    store.set(`compute:share:${id}`, { lead, path: p.name, machines: [{ id: "local", cores: 2 }], at: p.t })
    store.saveItems(id, [{ seq: 1, item: { kind: "user", id: `${id}-1`, ts: p.t, source: "collab", text: `You are helping another agent inside Rogue Scientist.\n\nTask:\n${p.task}` } }])
    for (const r of p.rows) {
      minute += 4
      scoreLines.push(JSON.stringify({ path: p.name, score: r.score, note: r.note, time: new Date(at(minute)).toISOString() }))
    }
    ideas.push({ from: id, path: p.name, agent: p.provider, text: `next: test ${p.name} sensitivity across cohorts`, at: at(minute + 2) })
  })
  // --attempts N: a long run, each path trying variations of its own notes, its best climbing now and then
  if (extra) {
    const from = at(minute + 1), span = 3 * 3600_000 - (minute + 1) * 60_000
    const best = samplePaths.map(p => Math.max(...p.rows.map(r => r.score)))
    let seed = 11
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff
    for (let i = 0; i < extra; i++) {
      const k = i % samplePaths.length, p = samplePaths[k]!, r = p.rows[Math.floor(rnd() * p.rows.length)]!
      const climbs = rnd() < 40 / extra
      if (climbs) best[k] = best[k]! + 0.0005 + rnd() * 0.001
      const score = climbs ? best[k]! : best[k]! - 0.002 - rnd() * 0.03
      scoreLines.push(JSON.stringify({ path: p.name, score: Math.round(score * 1e5) / 1e5, note: `${r.note}, depth ${3 + (i % 6)}, rate 0.0${1 + (i % 9)}, seed ${i}`, time: new Date(from + Math.floor(span * i / extra)).toISOString() }))
    }
  }
  store.set(`ideas:${lead}`, ideas)
  store.close()
  appendFileSync(join(cwd, "roguescientist-score.jsonl"), scoreLines.join("\n") + "\n")
  console.log(`wrote ${samplePaths.length} paths, ${scoreLines.length} attempts, and ${ideas.length} ideas`)
}

const [err, code] = await Promise.all([new Response(shot.stderr).text(), shot.exited])
console.log("capture exit", code, err.slice(0, 600))
for (const name of ["page", "hover", "zoomed", "models", "approaches", "110x36", "80x30", "timeout"]) {
  try { console.log(`\n===== ${name}\n` + readFileSync(join(out, `${name}.txt`), "utf8")) } catch { /* not captured */ }
}
console.log("home", home, "out", out)
console.log("pictures:", ["page", "hover", "zoomed", "models", "approaches", "110x36", "80x30"].map(n => join(out, n + ".png")).join(" "))
