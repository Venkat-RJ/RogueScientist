/**
 * Trouble a person can cause and repair: a damaged, foreign or read-only database, a home directory that cannot be
 * used, a saved layout that can no longer be read. Each is said in a few plain lines that name the file and what
 * to do. A stack trace is for defects in Rogue Scientist; where one helps here, it goes to roguescientist.log and not to the screen.
 * Nothing that was found damaged is deleted or replaced.
 */
import { Database } from "bun:sqlite"
import { afterEach, describe, expect, test } from "bun:test"
import { chmodSync, closeSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, writeFileSync, writeSync } from "node:fs"
import { join } from "node:path"
import { roguescientist, fixture, stopAll, stored, terminal, until, type Fixture, type Run } from "./cli-helpers"

afterEach(stopAll)
const T = 90_000
const asRoot = process.getuid?.() === 0 // file permissions do not hold the superuser back, so those cases cannot be set up
const dbFile = (fx: Fixture) => join(fx.env.ROGUESCIENTIST_HOME!, "roguescientist.db")
const trace = /SQLiteError|TypeError|^\s+at .+|\.tsx?:\d+|^\s*\d+ \| /m

/** A headless command that failed in plain words: status 1, nothing on stdout, a few lines, none from a stack trace. */
function saidPlainly(what: unknown, r: Run, ...has: string[]) {
  expect([what, r.code, r.stdout]).toEqual([what, 1, ""])
  expect(r.stderr.trim().split("\n").length).toBeLessThanOrEqual(3)
  expect(r.stderr).not.toMatch(trace)
  for (const text of has) expect(r.stderr).toContain(text)
}
/** The interface, which must not come up: it ends with status 1 before it takes over the screen, and says why. */
async function doesNotOpen(fx: Fixture, ...has: string[]) {
  const t = terminal(fx)
  expect(await t.exit(20_000)).toBe(1)
  const said = t.raw().replaceAll("\r\n", "\n")
  expect(said).not.toContain("\x1b[?1049h"); expect(said).not.toMatch(trace)
  for (const text of has) expect(said).toContain(text)
  t.close()
}

describe("a database that cannot be used", () => {
  test("a file that is not a database: every command names it and says how to start afresh, and leaves it alone", async () => {
    const fx = fixture()
    mkdirSync(fx.env.ROGUESCIENTIST_HOME!, { recursive: true })
    const junk = Buffer.alloc(65536, "this is not a database. ")
    writeFileSync(dbFile(fx), junk)
    const said = ["Rogue Scientist's database is damaged and cannot be read", `${dbFile(fx)} (file is not a database)`, `move roguescientist.db out of ${fx.env.ROGUESCIENTIST_HOME}`]
    for (const args of [["status"], ["status", "--json"], ["sessions"], ["sessions", "--json"], ["run", "--agent", "sim", "hello"], ["run", "--json", "hello"], ["resume", "abc", "more"]]) saidPlainly(args, await roguescientist(fx, args), ...said)
    await doesNotOpen(fx, ...said)
    expect(readFileSync(dbFile(fx)).equals(junk)).toBe(true)
    // commands that need no database are not held up by it
    for (const args of [["config", "check"], ["version"], ["help", "run"]]) expect([args, (await roguescientist(fx, args)).code]).toEqual([args, 0])
  }, T)

  test("a database damaged further in is reported the same way", async () => {
    const fx = fixture()
    expect((await roguescientist(fx, ["run", "--agent", "sim", "seed"])).code).toBe(0)
    const db = new Database(dbFile(fx)); db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); db.close() // everything into the one file
    const size = statSync(dbFile(fx)).size
    expect(size).toBeGreaterThan(8192)
    const fd = openSync(dbFile(fx), "r+"); writeSync(fd, Buffer.alloc(size - 4096, 0xab), 0, size - 4096, 4096); closeSync(fd) // the first page stays whole
    const said = ["Rogue Scientist's database is damaged and cannot be read", dbFile(fx), "move roguescientist.db out of"]
    for (const args of [["status"], ["sessions"], ["run", "--agent", "sim", "hello"]]) saidPlainly(args, await roguescientist(fx, args), ...said)
    await doesNotOpen(fx, ...said)
    expect(statSync(dbFile(fx)).size).toBe(size)
  }, T)

  test("a database some other program made: the start fails in plain words and the details are in the log", async () => {
    const fx = fixture()
    mkdirSync(fx.env.ROGUESCIENTIST_HOME!, { recursive: true })
    const theirs = new Database(dbFile(fx)); theirs.exec("CREATE TABLE sessions (id INTEGER PRIMARY KEY, note TEXT); INSERT INTO sessions(note) VALUES ('kept by another program')"); theirs.close()
    const log = join(fx.env.ROGUESCIENTIST_HOME!, "logs", "roguescientist.log")
    const said = ["Rogue Scientist could not start: ", `The full error is in ${log}.`, `moving roguescientist.db out of ${fx.env.ROGUESCIENTIST_HOME}`]
    for (const args of [["status"], ["sessions"], ["run", "--agent", "sim", "hello"]]) saidPlainly(args, await roguescientist(fx, args), ...said)
    await doesNotOpen(fx, ...said)
    const logged = readFileSync(log, "utf8")
    expect(logged.match(/^\S+ start \w*Error: /gm)).toHaveLength(4) // one entry for each of the four starts above
    expect(logged).toMatch(/^\s+at .+\.ts:\d+/m) // with the trace a developer needs
    const check = new Database(dbFile(fx), { readonly: true })
    expect(check.query("SELECT note FROM sessions").all()).toEqual([{ note: "kept by another program" }])
    check.close()
  }, T)

  test.skipIf(asRoot)("a read-only database: a run says so and starts nothing, and what only reads still works", async () => {
    const fx = fixture()
    const seed = await roguescientist(fx, ["run", "--agent", "sim", "--json", "seed"])
    expect(seed.code).toBe(0)
    const id = JSON.parse(seed.stdout.trim().split("\n").at(-1)!).sessionId as string
    const files = readdirSync(fx.env.ROGUESCIENTIST_HOME!).filter(f => f.startsWith("roguescientist.db")).map(f => join(fx.env.ROGUESCIENTIST_HOME!, f))
    for (const f of files) chmodSync(f, 0o400)
    try {
      const said = [`Rogue Scientist cannot write to its database ${dbFile(fx)}: it is read-only`, `Make ${fx.env.ROGUESCIENTIST_HOME} and the roguescientist.db files in it writable`]
      for (const args of [["run", "--agent", "sim", "hello"], ["run", "--json", "hello"], ["resume", id, "more"]]) saidPlainly(args, await roguescientist(fx, args), ...said)
      const status = await roguescientist(fx, ["status", "--json"])
      expect(status.code).toBe(0); expect(JSON.parse(status.stdout).sessions.roguescientist).toBe(1)
      const list = await roguescientist(fx, ["sessions", "--json", "--provider", "roguescientist"])
      expect(list.code).toBe(0); expect(JSON.parse(list.stdout).map((s: { title: string }) => s.title)).toEqual(["seed"])
    } finally { for (const f of files) chmodSync(f, 0o600) }
    expect(stored(fx).sessions.map(s => `${s.title}: ${s.status}`)).toEqual(["seed: idle"]) // the refused turns left nothing behind
  }, T)
})

describe("a home directory that cannot be used", () => {
  test("a file where a directory is needed is named", async () => {
    const fx = fixture()
    const file = join(fx.home, "a-file")
    writeFileSync(file, "x")
    for (const home of [file, join(file, "sub"), join(file, "sub", "deeper")])
      saidPlainly(home, await roguescientist(fx, ["status"], { env: { ROGUESCIENTIST_HOME: home } }), `Rogue Scientist needs the directory ${home} for its files, and a file is in the way there.`, "set ROGUESCIENTIST_HOME to another directory")
    expect(readFileSync(file, "utf8")).toBe("x")
    mkdirSync(dbFile(fx), { recursive: true }) // and the other way round: a directory where the database file belongs
    const said = `Rogue Scientist keeps its database in the file ${dbFile(fx)}, and a directory of that name is in the way.`
    for (const args of [["status"], ["run", "--agent", "sim", "hello"]]) saidPlainly(args, await roguescientist(fx, args), said)
    await doesNotOpen(fx, said)
  }, T)

  test.skipIf(asRoot)("a directory that may not be written to is named, with what to change", async () => {
    const fx = fixture()
    const locked = join(fx.home, "locked")
    mkdirSync(locked); chmodSync(locked, 0o500)
    try {
      saidPlainly("one level", await roguescientist(fx, ["status"], { env: { ROGUESCIENTIST_HOME: join(locked, "roguescientist") } }), `Rogue Scientist needs the directory ${join(locked, "roguescientist")} for its files and cannot create it (permission denied).`, `Make ${locked} writable, or set ROGUESCIENTIST_HOME to another directory you can write to.`)
      saidPlainly("two levels", await roguescientist(fx, ["run", "--agent", "sim", "hello"], { env: { ROGUESCIENTIST_HOME: join(locked, "a", "roguescientist") } }), `Rogue Scientist needs the directory ${join(locked, "a")} for its files and cannot create it (permission denied).`, `Make ${locked} writable`)
      saidPlainly("config path", await roguescientist(fx, ["config", "path"], { env: { ROGUESCIENTIST_HOME: join(locked, "roguescientist") } }), "cannot create it (permission denied)")
      // the directory is there but nothing can be created in it
      saidPlainly("no database", await roguescientist(fx, ["status"], { env: { ROGUESCIENTIST_HOME: locked } }), `Rogue Scientist cannot open or create its database ${join(locked, "roguescientist.db")}`, `Check that you may read and write ${locked}`)
    } finally { chmodSync(locked, 0o700) }
  }, T)
})

describe("a saved layout that cannot be read", () => {
  test("it never puts a stack trace on the screen, and headless commands are not affected", async () => {
    const fx = fixture()
    expect((await roguescientist(fx, ["status"])).code).toBe(0) // creates the database
    const db = new Database(dbFile(fx)); db.query("INSERT INTO kv(key, value) VALUES('workspace', ?)").run('{"tabs":"x"}'); db.close()
    const t = terminal(fx)
    expect(await until(() => t.proc.exitCode !== null || t.screen().includes("What should we work on?"), 20_000)).toBe(true)
    const ended = t.proc.exitCode === null ? undefined : await t.exit()
    const said = t.raw().replaceAll("\r\n", "\n")
    expect(said).not.toMatch(trace)
    if (ended !== undefined) {
      // The start failed: said plainly, the trace in the log, the row untouched. (Once the workspace falls back to
      // a fresh layout for a row like this one, the interface opens instead and the other branch applies.)
      const log = join(fx.env.ROGUESCIENTIST_HOME!, "logs", "roguescientist.log")
      expect(ended).toBe(1); expect(said).not.toContain("\x1b[?1049h")
      expect(said).toContain("Rogue Scientist could not start: "); expect(said).toContain(`The full error is in ${log}.`); expect(said).toContain(`moving roguescientist.db out of ${fx.env.ROGUESCIENTIST_HOME}`)
      expect(readFileSync(log, "utf8")).toMatch(/^\S+ start TypeError: [^\n]*\n\s+at /m)
      expect(stored(fx).layout).toEqual({ tabs: "x" })
    } else {
      t.write("\x11") // Ctrl+Q
      expect(await t.exit()).toBe(0)
    }
    t.close()
    for (const args of [["status"], ["sessions"], ["run", "--agent", "sim", "hello"]]) expect([args, (await roguescientist(fx, args)).code]).toEqual([args, 0])
  }, T)
})
