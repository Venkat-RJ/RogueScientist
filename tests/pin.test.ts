// The copy of the code agents' commands run (src/core/pin.ts): a change to the checkout does not reach agents at work.
import { expect, test } from "bun:test"
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { CHECKOUT, CURRENT, codeHash, pinCode, touchPin } from "../src/core/pin"
import { tempDir } from "./helpers"

function checkout() {
  const root = tempDir("roguescientist-pin-root-")
  for (const dir of ["bin", "src/prior/skills/literature-survey", "node_modules/some", "node_modules/.bin"]) mkdirSync(join(root, dir), { recursive: true })
  writeFileSync(join(root, "node_modules", "some", "index.js"), "module.exports = 1\n")
  symlinkSync("../some/index.js", join(root, "node_modules", ".bin", "some"))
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
  // the scripts and skill files go with it, and the packages too: a copy of their own, not a link into the checkout.
  // Through a link, every command of agents read the checkout's folder, which on this Mac is under ~/Documents, a
  // folder macOS guards: from 04:25 to 09:02 every one of them waited while the screen was locked (a run, 2026-12-16).
  expect(readFileSync(join(copy, "src/prior/skills/literature-survey/SKILL.md"), "utf8")).toBe("how\n")
  expect(readFileSync(join(copy, "node_modules", "some", "index.js"), "utf8")).toBe("module.exports = 1\n")
  expect(lstatSync(join(copy, "node_modules")).isSymbolicLink()).toBe(false)
  expect(readlinkSync(join(copy, "node_modules", ".bin", "some"))).toBe("../some/index.js") // a package's own link stays as it was
  writeFileSync(join(root, "node_modules", "some", "index.js"), "module.exports = 2\n")
  expect(readFileSync(join(copy, "node_modules", "some", "index.js"), "utf8")).toBe("module.exports = 1\n")
  // a change to the checkout after the start does not reach the copy agents run
  writeFileSync(join(root, "src", "main.tsx"), "console.log(2)\n")
  expect(readFileSync(join(copy, "src", "main.tsx"), "utf8")).toBe("console.log(1)\n")
  // the next start runs the code as it is then, and the copy before stays for jobs started from it
  const next = pinCode(home, root, now + 1000)
  expect(next).not.toBe(bin); expect(existsSync(bin)).toBe(true)
  expect(pinCode(home, root, now + 2000)).toBe(next) // the same code: the same copy
  // a week after any start took it, the old copy is removed
  pinCode(home, root, now + 8 * 24 * 3_600_000)
  expect(readdirSync(join(home, "code")).sort()).toEqual([CURRENT, codeHash(root)].sort())
  // and the copy a start took is named as the one the window runs now
  expect(readFileSync(join(home, "code", CURRENT), "utf8")).toBe(`${codeHash(root)}\n`)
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
  expect(readdirSync(join(home, "code")).sort()).toEqual([CURRENT, codeHash(root)].sort())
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

test("a command run through the launcher of a copy before runs the copy the window runs now", async () => {
  // after a restart on new code, a lead ran the launcher of the copy before by the path in its history, and so the old code (a live run, 2026-12-16)
  const home = tempDir("roguescientist-pin-forward-")
  const bin = pinCode(home, CHECKOUT)
  const run = async (env: Record<string, string> = {}) => {
    const p = Bun.spawn([join(bin, "roguescientist"), "--version"], { cwd: home, env: { ...process.env, ROGUESCIENTIST_HOME: home, ...env }, stdout: "pipe", stderr: "pipe" })
    const out = (await new Response(p.stdout).text()).trim()
    await p.exited
    return out
  }
  // a later start took another copy: it stands whole beside this one, and is named as the one the window runs
  const later = join(home, "code", "later0000000000a")
  mkdirSync(join(later, "bin"), { recursive: true })
  writeFileSync(join(later, ".complete"), "x\n")
  writeFileSync(join(later, "bin", "roguescientist"), '#!/bin/sh\necho "the later copy: $*"\n', { mode: 0o755 })
  writeFileSync(join(home, "code", CURRENT), "later0000000000a\n")
  expect(await run()).toBe("the later copy: --version")
  // handed on once at most, and never to a copy that is not whole
  expect(await run({ ROGUESCIENTIST_FORWARDED: "1" })).toMatch(/^\d+\.\d+\.\d+$/)
  rmSync(join(later, ".complete"))
  expect(await run()).toMatch(/^\d+\.\d+\.\d+$/)
  // the copy that is current runs itself
  writeFileSync(join(home, "code", CURRENT), `${codeHash(CHECKOUT)}\n`)
  expect(await run()).toMatch(/^\d+\.\d+\.\d+$/)
}, 60_000)

test("the copy of this Rogue Scientist reads nothing of the checkout, whose folder macOS may guard", async () => {
  // In a run on soil photos (2026-12-16) the checkout was under ~/Documents, and every command of agents, `--help`
  // too, read it through the link to its packages: from 04:25 each one waited until the screen was unlocked at 09:02,
  // while their other commands ran. Here the first touch of the checkout's folder ends the command at once.
  if (process.platform !== "darwin" || !existsSync("/usr/bin/sandbox-exec")) return
  const home = tempDir("roguescientist-pin-closed-"), project = tempDir("roguescientist-pin-closed-project-")
  const bin = pinCode(home, CHECKOUT)
  const closed = `(version 1)(allow default)(deny file-read* (subpath ${JSON.stringify(realpathSync(CHECKOUT))}) (with send-signal SIGKILL))`
  const run = async (...argv: string[]) => {
    // as an agent's command has it: its folder is the project, and so is PWD (main.tsx sets it at the window's start);
    // a shell that is handed a PWD looks at that folder, and the test runs with the checkout in it
    const { OLDPWD: _, ...env } = process.env
    const p = Bun.spawn(["/usr/bin/sandbox-exec", "-p", closed, ...argv], { cwd: project, env: { ...env, PWD: project, ROGUESCIENTIST_HOME: home }, stdout: "pipe", stderr: "pipe" })
    const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    return { out, err, code, killed: p.signalCode === "SIGKILL" || code === 137 }
  }
  // the fence holds: a touch of the checkout ends what touched it
  expect((await run("/bin/cat", join(CHECKOUT, "package.json"))).killed).toBe(true)
  const help = await run(join(bin, "roguescientist"), "--help")
  expect(help.killed).toBe(false); expect(help.code).toBe(0); expect(help.out).toContain("roguescientist")
  const jobs = await run(join(bin, "roguescientist"), "compute", "jobs")
  expect(jobs.killed).toBe(false); expect(jobs.code).toBe(0)
  const paths = await run(join(bin, "roguescientist"), "paths")
  expect(paths.killed).toBe(false); expect(paths.err).toContain("cannot tell which conversation this is")
}, 60_000)
