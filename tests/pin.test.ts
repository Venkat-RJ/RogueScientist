// The copy of the code agents' commands run (src/core/pin.ts): a change to the checkout does not reach agents at work.
import { expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { CHECKOUT, codeHash, pinCode, touchPin } from "../src/core/pin"
import { tempDir } from "./helpers"

function checkout() {
  const root = tempDir("roguescientist-pin-root-")
  for (const dir of ["bin", "src/prior/skills/literature-survey", "node_modules/some"]) mkdirSync(join(root, dir), { recursive: true })
  writeFileSync(join(root, "bin", "roguescientist"), "#!/bin/sh\n")
  writeFileSync(join(root, "src", "main.tsx"), "console.log(1)\n")
  writeFileSync(join(root, "src/prior/skills/literature-survey/SKILL.md"), "how\n")
  writeFileSync(join(root, "package.json"), "{}\n")
  return root
}

test("the code is copied once for what it is, a change makes a new copy, and the old one goes after a week", () => {
  const root = checkout(), home = tempDir("roguescientist-pin-home-"), now = Date.now()
  const bin = pinCode(home, root, now)
  const copy = join(bin, "..")
  expect(bin).toBe(join(home, "code", codeHash(root), "bin")); expect(existsSync(join(bin, "roguescientist"))).toBe(true)
  // the scripts and skill files go with it, and the packages are the checkout's own
  expect(readFileSync(join(copy, "src/prior/skills/literature-survey/SKILL.md"), "utf8")).toBe("how\n")
  expect(existsSync(join(copy, "node_modules", "some"))).toBe(true)
  // a change to the checkout after the start does not reach the copy agents run
  writeFileSync(join(root, "src", "main.tsx"), "console.log(2)\n")
  expect(readFileSync(join(copy, "src", "main.tsx"), "utf8")).toBe("console.log(1)\n")
  // the next start runs the code as it is then, and the copy before stays for jobs started from it
  const next = pinCode(home, root, now + 1000)
  expect(next).not.toBe(bin); expect(existsSync(bin)).toBe(true)
  expect(pinCode(home, root, now + 2000)).toBe(next) // the same code: the same copy
  // a week after any start took it, the old copy is removed
  pinCode(home, root, now + 8 * 24 * 3_600_000)
  expect(readdirSync(join(home, "code"))).toEqual([codeHash(root)])
})

test("the packages and the Bun it runs on are part of what a copy is, and a copy a window runs on is kept", () => {
  const root = checkout(), home = tempDir("roguescientist-pin-home-"), now = Date.now(), week = 7 * 24 * 3_600_000
  // the packages are the checkout's own, linked: installed anew, the same source is another program
  writeFileSync(join(root, "bun.lock"), "one\n")
  const first = codeHash(root)
  writeFileSync(join(root, "bun.lock"), "two\n")
  expect(codeHash(root)).not.toBe(first)
  expect(codeHash(root, "9.9.9")).not.toBe(codeHash(root, "9.9.8")); expect(codeHash(root)).toBe(codeHash(root, Bun.version))
  // a window open for more than a week says its copy is in use, and the start of another code does not remove it
  const bin = pinCode(home, root, now)
  touchPin(bin, now + week + 3_600_000)
  writeFileSync(join(root, "src", "main.tsx"), "console.log(3)\n")
  const next = pinCode(home, root, now + week + 2 * 3_600_000)
  expect(next).not.toBe(bin); expect(existsSync(join(bin, "roguescientist"))).toBe(true)
  // not said again for a week, it goes
  pinCode(home, root, now + 2 * week + 2 * 3_600_000)
  expect(existsSync(bin)).toBe(false)
})

test("a copy that is not whole is not given to agents: it is made again, and where it cannot be the start says so", () => {
  const root = checkout(), home = tempDir("roguescientist-pin-home-")
  // what a start that was cut left in the place of the copy: a folder with something in it and no mark of being whole
  const half = join(home, "code", codeHash(root))
  mkdirSync(join(half, "src"), { recursive: true }); writeFileSync(join(half, "src", "main.tsx"), "half\n")
  const bin = pinCode(home, root)
  expect(readFileSync(join(bin, "..", "src", "main.tsx"), "utf8")).toBe("console.log(1)\n"); expect(existsSync(join(bin, "roguescientist"))).toBe(true)
  // nothing of the attempt is left beside it
  expect(readdirSync(join(home, "code"))).toEqual([codeHash(root)])
  // where no copy can stand there at all (a file is in its place), nothing is handed out as one
  const other = tempDir("roguescientist-pin-home-")
  mkdirSync(join(other, "code"), { recursive: true }); writeFileSync(join(other, "code", codeHash(root)), "not a folder\n")
  chmodSync(join(other, "code"), 0o555)
  try { expect(() => pinCode(other, root)).toThrow() } finally { chmodSync(join(other, "code"), 0o755) }
})

test("the copy of this Rogue Scientist runs", async () => {
  const home = tempDir("roguescientist-pin-real-")
  const bin = pinCode(home, CHECKOUT)
  const run = Bun.spawn([join(bin, "roguescientist"), "--version"], { cwd: home, env: { ...process.env, ROGUESCIENTIST_HOME: home }, stdout: "pipe", stderr: "pipe" })
  expect((await new Response(run.stdout).text()).trim()).toMatch(/^\d+\.\d+\.\d+$/)
  expect(await run.exited).toBe(0)
}, 30_000)
