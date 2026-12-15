/**
 * The Harbor adapter's own checks (bench/harbor/tests/test_agent.py), run from here so that `bun test` covers them.
 * They are in Python because the adapter is: its run() is driven against a throwaway directory that stands in for
 * a task container. No Harbor, no container, no network; the only agent is Rogue Scientist's scripted stand-in.
 * Each Python check is one test here. Without python3 3.9 or newer they are skipped, and the skip says so.
 */
import { beforeAll, describe, test } from "bun:test"
import { join } from "node:path"

const checks = join(import.meta.dir, "../bench/harbor/tests/test_agent.py")
const python = Bun.which("python3")
const version = python ? Bun.spawnSync([python, "-c", "import sys; print('%d.%d' % sys.version_info[:2])"]).stdout.toString().trim() : ""
const [major = 0, minor = 0] = version.split(".").map(Number)
const usable = major > 3 || (major === 3 && minor >= 9)
// the checks start Rogue Scientist once with its scripted agent: with this bun, in their own throwaway home
const env = { ...process.env, ROGUESCIENTIST_TEST_BUN: process.execPath }
// -I: Python takes nothing from the environment or the current directory, only its own library and this one file
const listed = usable ? Bun.spawnSync([python!, "-I", checks, "--list"], { env, stdout: "pipe", stderr: "pipe" }) : undefined
const names = listed?.exitCode === 0 ? listed.stdout.toString().trim().split("\n") : []
const title = (name: string) => name.replace(/^SignIn\.test_/, "sign-in file: ").replace(/^Shipped\.test_/, "what is packed: ").replace(/^Collected\.test_/, "what is collected: ").replace(/^Packages\.test_/, "system packages: ").replace(/^RealRogueScientist\.test_/, "with Rogue Scientist itself: ").replaceAll("_", " ")

describe("benchmark adapter", () => {
  if (!usable) { test.skip(`not run: the adapter's checks need python3 3.9 or newer (${python ? `found ${version || "one that does not start"}` : "found none"})`, () => {}); return }
  let outcome: Record<string, string | null> = {}, trouble = ""
  beforeAll(async () => {
    const run = Bun.spawn([python!, "-I", checks, "--json"], { env, stdout: "pipe", stderr: "pipe" })
    const [out, err] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited])
    try { outcome = JSON.parse(out.trim().split("\n").at(-1) ?? "") } catch { trouble = `the checks did not report (exit ${run.exitCode}):\n${err || out}` }
  }, 120_000)

  test("the checks can be listed", () => {
    if (!names.length) throw new Error(`python3 ${checks} --list failed:\n${listed?.stderr.toString()}`)
  })
  for (const name of names) test(title(name), () => {
    if (trouble) throw new Error(trouble)
    if (!(name in outcome)) throw new Error("this check did not report a result")
    if (outcome[name] !== null) throw new Error(outcome[name]!)
  })
})
