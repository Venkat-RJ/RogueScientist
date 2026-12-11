import { expect, test } from "bun:test"
import { join } from "node:path"

const root = join(import.meta.dir, "..")
/**
 * A reply that grows, drawn again at each step as a streamed one is, in a program of its own: what React has
 * recorded by then depends on what was loaded before React, and one process loads React once.
 */
async function measuresKept(first: string): Promise<number> {
  const script = `${first}
const { testRender } = await import("@opentui/react/test-utils")
const { act, createElement, useEffect, useState } = await import("react")
globalThis.IS_REACT_ACT_ENVIRONMENT = true
function Reply() {
  const [n, setN] = useState(1)
  useEffect(() => { if (n < 25) { const t = setTimeout(() => setN(n + 1), 2); return () => clearTimeout(t) } }, [n])
  return createElement("text", null, "Working through a step of the task. ".repeat(n))
}
let t
await act(async () => { t = await testRender(createElement(Reply), { width: 60, height: 8 }); await Bun.sleep(1) })
for (let i = 0; i < 40; i++) { await act(async () => { await Bun.sleep(3) }); await t.renderOnce() }
console.log("kept=" + performance.getEntriesByType("measure").length)
process.exit(0)`
  const proc = Bun.spawn(["bun", "--no-env-file", "-e", script], { cwd: root, env: { ...process.env, NODE_ENV: "development" }, stdout: "pipe", stderr: "pipe" })
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  const kept = /kept=(\d+)/.exec(out)?.[1]
  if (kept === undefined) throw new Error(`the program said no count: ${out.slice(-300)} ${err.slice(-600)}`)
  return Number(kept)
}

test("React records no renders once Rogue Scientist's first file is loaded, however long a reply is drawn", async () => {
  expect(await measuresKept('await import("./src/ui/no-render-log.ts")')).toBe(0)
}, 60_000)

test("without it React's development build leaves a measurement behind for a render, which is what filled the memory", async () => {
  // If this one fails, React or Bun has stopped keeping them, and src/ui/no-render-log.ts may no longer be needed.
  expect(await measuresKept("")).toBeGreaterThan(0)
}, 60_000)

test("the program's entry loads it before everything else", async () => {
  const main = await Bun.file(join(root, "src/main.tsx")).text()
  const first = main.split("\n").find(line => /\bimport\b/.test(line) && !line.trim().startsWith("//") && !line.trim().startsWith("*"))
  expect(first).toContain("./ui/no-render-log")
})
