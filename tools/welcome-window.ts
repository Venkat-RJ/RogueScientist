#!/usr/bin/env bun
/**
 * The welcome screen on the sample home the captures use, in the terminal this is started in: for the README's
 * picture of it, which needs real pixels and so a Ghostty window, where `tools/shots.ts` draws in a
 * pseudo-terminal with half blocks.
 *
 *   open -na Ghostty.app --args --window-width=160 --window-height=48 -e "bun $PWD/tools/welcome-window.ts"
 *
 * Then take the window with `screencapture -l` and its number. The home is thrown away when the program ends.
 * Its conversations are the sample histories, its agents the scripted stand-ins: nothing private is on it.
 */
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { buildFixtureHome } from "../tests/fixture-home"

const root = resolve(dirname(import.meta.path), "..")
const home = realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-welcome-")))
const cwd = buildFixtureHome(home).projects.webshop!
// a repository with one changed file, as in the captures, so the Folder card has a branch and a change to say
const git = (...a: string[]) => Bun.spawnSync(["git", "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", ...a], { cwd })
git("init", "-q"); git("add", "-A"); git("commit", "-qm", "init", "--allow-empty")
writeFileSync(join(cwd, "src/cache.ts"), "// expiry added\n" + (await Bun.file(join(cwd, "src/cache.ts")).text()).replace("ttlSeconds = 300", "ttlSeconds = 600"))

const env = { ...process.env, HOME: home, ROGUESCIENTIST_HOME: join(home, ".roguescientist"), ROGUESCIENTIST_SIM_STANDINS: "1", SHELL: "/bin/dash" }
const app = Bun.spawn(["bun", join(root, "src/main.tsx")], { cwd, env, stdin: "inherit", stdout: "inherit", stderr: "inherit" })
// the home goes when the program ends, and when the window is closed under it
const gone = () => rmSync(home, { recursive: true, force: true })
for (const signal of ["SIGHUP", "SIGTERM", "SIGINT"] as const) process.on(signal, () => { app.kill(); gone(); process.exit(1) })
const code = await app.exited
gone()
process.exit(code)
