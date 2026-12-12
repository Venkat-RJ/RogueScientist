#!/usr/bin/env bun
/**
 * A live screen of the Ideas pane in half a minute, with no real agent and no plan use.
 *
 *   bun tools/sim-ideas.ts [--size 200x56]
 *
 * Rogue Scientist runs in a pseudo-terminal on a throwaway home with its simulated agents, and one of them is given
 * a task in the Laboratory. This script then writes answers of minds from outside into that home's record as they
 * would have come (directions named, and directions thought of and left out), has one taken up and one set aside,
 * and adds a direction as the one that leads would (roguescientist directions add). Then it prints the command's
 * rows and the screen: the pane under the sub agents, with an idea opened, and at two smaller sizes.
 *
 * What to look for: only what waits is listed, the latest first; the edge says how many wait and how many are
 * answered; an idea a mind left out says so under its name; an opened idea is read whole.
 */
import { Database } from "bun:sqlite"
import { appendFileSync, mkdtempSync, readFileSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { AGENTS_FOUND, buildFixtureHome } from "../tests/fixture-home"
const root = join(import.meta.dir, ".."), args = process.argv.slice(2)
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined }
const home = realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-simideas-")))
const { projects } = buildFixtureHome(home), cwd = projects.webshop!
appendFileSync(join(home, ".roguescientist/config.yaml"), "\ndefault_mode: laboratory\n")
const env: Record<string, string> = { HOME: home, ROGUESCIENTIST_HOME: join(home, ".roguescientist"), ROGUESCIENTIST_SIM_STANDINS: "1", ROGUESCIENTIST_SIM_SPEED: "2", SHELL: "/bin/dash" }
const out = mkdtempSync(join(tmpdir(), "roguescientist-simideas-out-"))
const size = opt("size") ?? "200x56"
const steps = [
  { waitFor: AGENTS_FOUND }, { type: "find shorter programs for the puzzles" }, { key: "enter" }, { wait: 9000 },
  { waitFor: "Ideas", timeout: 8000 }, { wait: 5000 }, { shot: "pane" },
  { clickText: "Simulated annealing", dx: 2 }, { wait: 1200 }, { shot: "opened" },
  { resize: [150, 46] }, { wait: 1500 }, { shot: "150x46" },
  { resize: [110, 36] }, { wait: 1500 }, { shot: "110x36" },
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
  const { setShare } = await import("../src/compute/share")
  const store = new Store()
  const t0 = Date.now() - 3600_000
  const mind = (n: number, name: string, provider: string, model: string, text: string) => {
    const id = `sim-mind-${n}`
    store.saveSession({ id, title: `↳ ${name} · What has not been looked at`, provider, model, cwd, origin: "roguescientist", status: "idle", createdAt: t0 + n * 60_000, updatedAt: t0 + n * 60_000 + 30_000, parentId: lead!, space: "laboratory" } as never)
    store.saveItems(id, [{ seq: 1, item: { kind: "assistant", id: `${id}-a`, ts: t0 + n * 60_000, text } as never }])
    store.logEvent({ sessionId: id, type: "turn.completed", source: "agent", summary: "done" })
  }
  mind(1, "fresh-mind-grok", "grok-cli", "grok-4.7", "Direction: Prime-birth skeleton (integer complexity): factor the targets and introduce each missing prime by one addition.\nLeft out: Tabu search (operations research): forbid the last moves so that the search cannot walk back.")
  mind(2, "think-huggingface", "huggingface", "Qwen/Qwen3.8-2.4T-A95B", "Direction: Greedy anchor pool (compilers): build a shared pool of forty numbers by what covers most targets.\nLeft out: Simulated annealing (optimization): accept a longer program now and then, with a temperature that falls, so that the search can leave a low point it would otherwise stay in.")
  mind(3, "think-huggingface", "huggingface", "moonshotai/Kimi-K3.1-Pro", "Direction: Costed proof collisions (shared-DAG synthesis): choose among whole backward proofs so that shared stems are emitted once.\nLeft out: Annealing, simulated (optimization): anneal the choice of proofs.")
  mind(4, "fresh-mind-groq", "groq", "openai/gpt-oss-120b", "Direction: Constraint solver encoding (SMT): encode one puzzle as a model and let a solver look for the least count.")
  store.saveSession({ id: "sim-path-1", title: "↳ prime-birth · Factor the targets", provider: "codex-cli", cwd, origin: "roguescientist", status: "idle", createdAt: t0 + 10 * 60_000, updatedAt: t0 + 40 * 60_000, parentId: lead, space: "laboratory" } as never)
  setShare(store, "sim-path-1", { lead, path: "prime-birth", machines: [{ id: "local" }], at: t0 + 10 * 60_000, from: "Prime-birth skeleton" } as never)
  store.close()
  console.log("--- add:\n" + await cli(lead, "directions", "add", "Anneal the merged program", "start the annealing from the merged best and not from each path's own file"))
  console.log("--- aside:\n" + await cli(lead, "directions", "aside", "Constraint solver encoding", "an exact model of 1,000 puzzles is too large to solve"))
  console.log("--- roguescientist directions:\n" + await cli(lead, "directions"))
}
const [err, code] = await Promise.all([new Response(shot.stderr).text(), shot.exited])
console.log("capture exit", code, err.slice(0, 600))
for (const name of ["pane", "opened", "150x46", "110x36", "timeout"]) { try { console.log(`\n===== ${name}\n` + readFileSync(join(out, `${name}.txt`), "utf8")) } catch {} }
console.log("home", home, "out", out)
