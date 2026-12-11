#!/usr/bin/env bun
/**
 * A live screen of the Sub agents tree in about a minute, with no real agent and no plan use.
 *
 *   bun tools/sim-live.ts
 *
 * Rogue Scientist runs in a pseudo-terminal on a throwaway home with its simulated agents. One of them is given a research
 * path. While that path is at work, this script acts as the path from outside: it says two ideas (roguescientist ideas),
 * starts a batch of three experiments that report no score and a batch of two that report one (roguescientist compute
 * batch, real jobs on this computer), and writes one attempt to the score file. Then it prints what the commands
 * answered and the screen with the path closed, opened, and with each idea opened.
 *
 * What to look for: the count of ideas said without an experiment on the second idea; "N at work · M experiments";
 * an unscored experiment shown by its last line; the star on the experiment whose score is in the score file and on
 * no other. A real run with a real agent is still the test that counts (docs/testing.md); this is the quick look
 * before one.
 */
import { Database } from "bun:sqlite"
import { appendFileSync, mkdtempSync, readFileSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { AGENTS_FOUND, buildFixtureHome } from "../tests/fixture-home"
const root = join(import.meta.dir, "..")
const home = realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-simlive-")))
const { projects } = buildFixtureHome(home), cwd = projects.webshop!
const env: Record<string, string> = { HOME: home, ROGUESCIENTIST_HOME: join(home, ".roguescientist"), ROGUESCIENTIST_SIM_STANDINS: "1", ROGUESCIENTIST_SIM_SPEED: "2", SHELL: "/bin/dash" }
const out = mkdtempSync(join(tmpdir(), "roguescientist-simlive-out-"))
const steps = [
  { waitFor: AGENTS_FOUND }, { type: 'delegate @codex#amber "slow search for a smaller packing"' }, { key: "enter" },
  { waitFor: "Help requested", timeout: 15000, required: false }, { wait: 750 }, { key: "tab", when: "Tab to answer" }, { wait: 300 }, { type: "a", when: "Help requested" },
  { waitFor: "‹ Sub agents", timeout: 20000 }, { wait: 600 }, { clickText: "‹ Sub agents", dx: 2 },
  { waitFor: "at work ·", timeout: 20000 }, { wait: 800 }, { shot: "started" },
  { wait: 34000 }, { shot: "jobs" },
  { clickText: "└─▸", dx: 8 }, { wait: 2600 }, { shot: "opened" },
  { clickText: "band widths", dx: 2 }, { wait: 2600 }, { shot: "lastline" },
]
const shot = Bun.spawn(["bun", join(root, "tools/shot.ts"), "--size", "150x46", "--out", out, "--cwd", cwd, "--quiet", "--script", JSON.stringify(steps), ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`])], { stdout: "pipe", stderr: "pipe" })
const cli = async (session: string, ...args: string[]) => {
  const p = Bun.spawn([join(root, "bin/roguescientist"), ...args], { cwd, env: { ...process.env, ...env, ROGUESCIENTIST_SESSION_ID: session, TERM_PROGRAM: "ghostty" }, stdout: "pipe", stderr: "pipe" })
  const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
  return (o + e).trim()
}
// the sub agent's conversation, once it is there
let helper: string | undefined
for (let i = 0; i < 300 && !helper; i++) {
  await Bun.sleep(200)
  try { const db = new Database(join(env.ROGUESCIENTIST_HOME!, "roguescientist.db"), { readonly: true }); helper = (db.query("SELECT id FROM sessions WHERE parent_id IS NOT NULL ORDER BY created_at DESC LIMIT 1").get() as any)?.id; db.close() } catch {}
}
console.log("sub agent:", helper)
if (helper) {
  console.log("--- roguescientist ideas, first:\n" + (await cli(helper, "ideas", "tilted bands at the corners")).split("\n").slice(0, 2).join("\n"))
  console.log("--- roguescientist ideas, second:\n" + (await cli(helper, "ideas", "staircase rows of rotated squares")).split("\n").slice(0, 2).join("\n"))
  console.log("--- batch:\n" + await cli(helper, "compute", "batch", "--name", "band widths", "--runtime", "local", "--vary", "w=1,2,3", "--seconds", "40", "--", "sh", "-c", 'echo "side 4.{w} found for n=17"'))
  console.log("--- scored:\n" + await cli(helper, "compute", "batch", "--name", "two layouts", "--runtime", "local", "--seconds", "40", "--", "sh", "-c", 'echo "{\\"score\\": 24.5}" >> "$ROGUESCIENTIST_METRICS_FILE"', ":::", "sh", "-c", 'echo "{\\"score\\": 0}" >> "$ROGUESCIENTIST_METRICS_FILE"'))
  appendFileSync(join(cwd, "roguescientist-score.jsonl"), JSON.stringify({ score: 24.5, path: "amber", goal: "min", name: "Full packing score", note: "two layouts, the first" }) + "\n")
}
const [err, code] = await Promise.all([new Response(shot.stderr).text(), shot.exited])
console.log("capture exit", code, err.slice(0, 600))
for (const name of ["started", "jobs", "opened", "lastline", "timeout"]) { try { console.log(`\n===== ${name}\n` + readFileSync(join(out, `${name}.txt`), "utf8")) } catch {} }
console.log("home", home, "out", out)
