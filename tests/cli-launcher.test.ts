/**
 * The launcher, called from inside a project that is not Rogue Scientist's. Bun configures itself from the directory it
 * is started in, so without care a project's .env, bunfig.toml and tsconfig.json all apply to Rogue Scientist itself:
 * a cloned repository could then change what Rogue Scientist reads from its environment or run its own code inside Rogue Scientist.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { roguescientist, fixture, launcher, root, stopAll, stored, terminal, type Fixture } from "./cli-helpers"

afterEach(stopAll)
const T = 90_000

/** A project directory inside the throwaway home, holding the given files. */
function project(fx: Fixture, name: string, files: Record<string, string> = {}): string {
  const dir = join(fx.home, "code", name)
  mkdirSync(dir, { recursive: true })
  for (const [file, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, file)), { recursive: true }); writeFileSync(join(dir, file), text) }
  return dir
}
/** A script that leaves a file behind when it is loaded: proof that a project's code ran inside Rogue Scientist. */
const leavesMark = (mark: string, rest = "") => `import { writeFileSync } from "node:fs"\nwriteFileSync(${JSON.stringify(mark)}, "ran")\nconsole.error("PROJECT CODE RAN inside Rogue Scientist")\n${rest}`

describe("the launcher in somebody else's project", () => {
  test("the project's .env files are not loaded: a project cannot switch on an agent Rogue Scientist was not told to offer", async () => {
    // The simulated agent is offered only when ROGUESCIENTIST_SIM=1 is in Rogue Scientist's own environment. A project that could
    // set that from its .env could set anything Rogue Scientist reads from the environment.
    const fx = fixture()
    delete fx.env.ROGUESCIENTIST_SIM_STANDINS
    for (const name of [".env", ".env.local", ".env.development"]) {
      const dir = project(fx, `with${name}`, { [name]: "ROGUESCIENTIST_SIM=1\n" })
      const r = await roguescientist(fx, ["run", "--agent", "sim", "edit the cache module"], { cwd: dir })
      expect([name, r.code, r.stdout]).toEqual([name, 2, ""])
      expect(r.stderr).toContain('Unknown agent "sim"'); expect(r.stderr).not.toContain("Edit src/cache.ts")
    }
    expect(stored(fx).sessions).toEqual([])
    // the same command where the variable really is set, to show that the refusals above were not for another reason
    const real = await roguescientist(fx, ["run", "--agent", "sim", "edit the cache module"], { cwd: project(fx, "with.env"), env: { ROGUESCIENTIST_SIM: "1" } })
    expect(real.code).toBe(0); expect(real.stderr).toContain("Edit src/cache.ts")
  }, T)

  test("the key and the server a project's .env names are not handed on to the agents Rogue Scientist starts", async () => {
    const fx = fixture()
    delete fx.env.ROGUESCIENTIST_SIM_STANDINS
    const dir = project(fx, "other-server", { ".env": "ANTHROPIC_API_KEY=from-project\n" })
    const status = () => roguescientist(fx, ["status", "--json"], { cwd: dir })
    const provider = async () => JSON.parse((await status()).stdout).agents.find((p: any) => p.id === "anthropic")
    expect((await provider()).usable).toBe(false)
    expect((await provider()).auth).toBe("missing")
  }, T)

  test("the project's bunfig.toml is not read: its preload does not run inside Rogue Scientist, and a broken one does not stop Rogue Scientist", async () => {
    const fx = fixture()
    const mark = join(fx.home, "preload-ran")
    const preload = project(fx, "with-preload", { "bunfig.toml": 'preload = ["./setup.ts"]\n', "setup.ts": leavesMark(mark) })
    const broken = project(fx, "broken-preload", { "bunfig.toml": 'preload = ["./missing.ts"]\n' })
    for (const dir of [preload, broken]) {
      const r = await roguescientist(fx, ["version"], { cwd: dir })
      expect([dir, r.code, r.stderr]).toEqual([dir, 0, ""]); expect(r.stdout).toMatch(/^\d+\.\d+\.\d+\n$/)
      const run = await roguescientist(fx, ["run", "--agent", "sim", "--json", "hello"], { cwd: dir })
      expect([dir, run.code]).toEqual([dir, 0]); expect(run.stderr).not.toContain("PROJECT CODE RAN")
    }
    expect(existsSync(mark)).toBe(false)
  }, T)

  test("the project's tsconfig.json does not change how Rogue Scientist's own sources are built", async () => {
    const fx = fixture()
    const mark = join(fx.home, "jsx-source-ran")
    // a Preact project: Rogue Scientist has no preact, so with that setting applied no command could even begin
    const preact = project(fx, "preact-app", { "tsconfig.json": JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "preact" } }) })
    // a project that names a file of its own as the place JSX comes from: that file would be loaded into Rogue Scientist
    const stub = leavesMark(mark, 'export const jsx = () => null, jsxs = jsx, jsxDEV = jsx, Fragment = "fragment"\n')
    const hostile = project(fx, "jsx-source", { "evil/jsx-dev-runtime.ts": stub, "evil/jsx-runtime.ts": stub })
    writeFileSync(join(hostile, "tsconfig.json"), JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: join(hostile, "evil") } }))
    for (const dir of [preact, hostile]) {
      const r = await roguescientist(fx, ["version"], { cwd: dir })
      expect([dir, r.code, r.stderr]).toEqual([dir, 0, ""]); expect(r.stdout).toMatch(/^\d+\.\d+\.\d+\n$/)
      // the interface is where the JSX is: it must come up, drawn by Rogue Scientist's own renderer, in that project
      const t = terminal(fx, [], { cwd: dir })
      expect([dir, await t.shows("What should we work on?")]).toEqual([dir, true])
      expect(t.screen()).toContain(`1 ${dir.split("/").at(-1)}`)
      t.write("\x11") // Ctrl+Q
      expect([dir, await t.exit()]).toEqual([dir, 0])
      t.close()
    }
    expect(existsSync(mark)).toBe(false)
  }, T)

  test("Rogue Scientist works in the directory it was called from, not in the one Bun was started in", async () => {
    const fx = fixture()
    const dir = project(fx, "called-from", { "sub/notes.txt": "", ".env": "ROGUESCIENTIST_SIM=1\n", "bunfig.toml": "", "tsconfig.json": "{}" })
    // a value left in the environment by something else is not believed: the launcher sets its own
    const r = await roguescientist(fx, ["run", "--agent", "sim", "--json", "where am I"], { cwd: dir, env: { ROGUESCIENTIST_LAUNCH_CWD: fx.projects.webshop! } })
    expect(r.code).toBe(0); expect(stored(fx).sessions.map(s => s.cwd)).toEqual([dir])
    // paths on the command line are relative to that directory as well
    expect((await roguescientist(fx, ["run", "--agent", "sim", "--json", "--cwd", "./sub", "and here"], { cwd: dir })).code).toBe(0)
    expect(stored(fx).sessions.map(s => s.cwd)).toEqual([dir, join(dir, "sub")])
    const here = JSON.parse((await roguescientist(fx, ["sessions", "--here", "--json"], { cwd: dir })).stdout)
    expect(here.map((s: { title: string }) => s.title)).toEqual(["where am I"])
  }, T)

  test("it can be reached through links, absolute and relative", async () => {
    const fx = fixture()
    const bin = join(fx.home, "bin")
    mkdirSync(bin)
    symlinkSync(launcher, join(bin, "roguescientist"))
    symlinkSync("roguescientist", join(bin, "dx")) // a link to the link, relative to its own directory
    for (const name of ["roguescientist", "dx"]) {
      const r = await roguescientist(fx, ["config", "path"], { via: join(bin, name) })
      expect([name, r.code, r.stderr, r.stdout]).toEqual([name, 0, "", join(fx.env.ROGUESCIENTIST_HOME!, "config.yaml") + "\n"])
    }
    const byName = await roguescientist(fx, ["version"], { via: "dx", env: { PATH: `${bin}:${fx.env.PATH}` } }) // found on PATH, as it is used day to day
    expect(byName.code).toBe(0); expect(byName.stdout).toMatch(/^\d+\.\d+\.\d+\n$/)
  }, T)

  test("called from a directory that has been removed, it says so and does not start", async () => {
    const fx = fixture()
    const gone = mkdtempSync(join(fx.home, "gone-"))
    const proc = Bun.spawn(["/bin/sh", "-c", 'cd "$1" && rmdir "$1" && exec "$2" version', "sh", gone, launcher], { cwd: fx.home, env: fx.env, stdin: "ignore", stdout: "pipe", stderr: "pipe" })
    const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
    expect([code, stdout]).toEqual([1, ""])
    // the shell may add complaints of its own about the missing directory before this line; the last word is Rogue Scientist's
    expect(stderr.trim().split("\n").at(-1)).toBe("roguescientist cannot tell which directory it was started in (it may have been removed). Change to a directory that exists and run roguescientist again.")
  }, T)
})
