#!/usr/bin/env bun
/**
 * Runs the tests and says how long they took: `bun tools/test-times.ts [anything bun test takes]`.
 *
 * Bun runs the tests as it always does and its output comes through unchanged. Beside it Bun writes its own report
 * of the run, and from that this prints the whole, the time of each file, the tests that took longest, and how the
 * run stands against the earlier runs of the same machine. It ends as Bun ended: a run never fails for its time.
 *
 *   --all      every file and every change, not the longest only
 *   --verbose  print every passing test line instead of compact dots on a full run
 *   --waited ASKED BEGAN    runs nothing: says how long a run on GitHub waited for a machine, from the two times
 *                           GitHub gives of it (the checks workflow asks for them)
 *
 * Each run is kept as a line of `.test-times/record.jsonl` in the checkout, which git ignores. Not kept: a run in
 * which only some tests of a file ran (-t, --test-name-pattern, --only), and a run on GitHub, where nothing stays
 * between runs. A run is read against earlier runs in which no test failed, since a test that fails by running out
 * of its time counts that time. On GitHub the rows are written to the page of the run (GITHUB_STEP_SUMMARY).
 */
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { arch, cpus, platform, tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { SHOWN, against, keptOf, markdown, readKept, readReport, said, waitedSaid } from "./test-times-kit"

const ROOT = resolve(import.meta.dir, "..")
const RECORD = join(ROOT, ".test-times", "record.jsonl")
const args = process.argv.slice(2), all = args.includes("--all"), verbose = args.includes("--verbose")
const pass = args.filter(a => a !== "--all" && a !== "--verbose")
const summary = process.env.GITHUB_STEP_SUMMARY
if (args[0] === "--waited") {
  const line = waitedSaid(args[1] ?? "", args[2] ?? "")
  console.log(line)
  if (summary) { try { appendFileSync(summary, `\n${line}\n`) } catch { /* it is in the log all the same */ } }
  process.exit(0)
}
const part = pass.some(a => a === "-t" || a === "--only" || a.startsWith("--test-name-pattern"))
const onGitHub = process.env.GITHUB_ACTIONS === "true"
// flags whose next token is a value, not a test path (e.g. `--timeout 30000` in macos-checks.yml)
const TAKES_VAL = new Set(["-t", "--test-name-pattern", "--timeout", "--bail", "--preload", "--rerun-each", "--concurrency", "--max-concurrency", "--seed", "--path-ignore-patterns", "--reporter", "--reporter-outfile", "--coverage-dir", "--coverage-reporter"])
let hasTargets = false
for (let i = 0; i < pass.length; i++) {
  const a = pass[i]!
  if (TAKES_VAL.has(a)) { i++; continue }
  if (!a.startsWith("-")) { hasTargets = true; break }
}
const hasDots = pass.some(a => a === "--dots" || a === "--reporter=dots")
const dots = !verbose && !hasTargets && !hasDots ? ["--dots"] : []

const dir = mkdtempSync(join(tmpdir(), "roguescientist-test-times-")), report = join(dir, "report.xml")
const run = Bun.spawn([process.execPath, "test", ...dots, ...pass, "--reporter=junit", `--reporter-outfile=${report}`], { stdin: "inherit", stdout: "inherit", stderr: "inherit" })
const code = await run.exited
let xml = ""
try { xml = readFileSync(report, "utf8") } catch { /* Bun was stopped before it wrote one */ }
rmSync(dir, { recursive: true, force: true })
if (!xml.trim()) { console.error("\nTest time: Bun wrote no report of this run, so nothing was measured."); process.exit(code) }

const git = (...words: string[]) => { try { const p = Bun.spawnSync(["git", ...words], { cwd: ROOT, stdout: "pipe", stderr: "ignore" }); return p.exitCode === 0 ? p.stdout.toString().trim() : undefined } catch { return undefined } }
const slow = Math.max(1, Number(process.env.SHOT_SLOW) || 1)
const system = platform() === "darwin" ? "macOS" : platform() === "linux" ? "Linux" : platform()
// what the times depend on beside the code: a run is read only against runs with the same
const machine = `${system} ${arch()}, ${cpus().length} cores${slow > 1 ? `, waits stretched ${slow} times` : ""}`
const r = readReport(xml), shown = all ? { files: Infinity, cases: SHOWN.cases, changes: Infinity } : SHOWN
const now = keptOf(r, { at: new Date().toISOString(), commit: git("rev-parse", "--short", "HEAD") ?? "", changed: !!git("status", "--porcelain"), machine, bun: Bun.version })

let earlier: ReturnType<typeof readKept> = []
if (!onGitHub) { try { earlier = readKept(readFileSync(RECORD, "utf8")) } catch { /* no run was kept yet */ } }
const read = onGitHub ? undefined : against(now, earlier.filter(k => !k.failed))
const named = `${machine}, Bun ${Bun.version}`

console.log(`\n${said(r, named, read, shown).join("\n")}`)
if (onGitHub) console.log("\nOn GitHub a run is not read against the one before it: nothing is kept between runs there.")
else if (part) console.log("\nThis run is not kept: only some tests of each file ran, so the times of its files are not those of the files.")
else {
  try { mkdirSync(join(ROOT, ".test-times"), { recursive: true }); appendFileSync(RECORD, JSON.stringify(now) + "\n"); console.log(`\nKept as run ${earlier.length + 1} in .test-times/record.jsonl.`) }
  catch (err) { console.log(`\nThis run could not be kept: ${(err as Error).message}`) }
}
if (summary) { try { appendFileSync(summary, markdown(r, named, read, shown) + (onGitHub ? "\nOn GitHub a run is not read against the one before it: nothing is kept between runs there.\n" : "")) } catch { /* the rows are in the log all the same */ } }
process.exit(code)
