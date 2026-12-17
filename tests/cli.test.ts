/**
 * The command line: how arguments are read, what each command accepts, and what the text output looks like.
 * The unit tests call the parser; the rest run the real launcher in a throwaway home with the scripted agents.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "../src/commands/args"
import { Stop } from "../src/commands/errors"
import { plain } from "../src/commands/output"
import { dirKey } from "../src/board/provenance"
import { DIRECTION_FORM } from "../src/board/directions"
import { Database } from "bun:sqlite"
import { Store } from "../src/store/db"
import { BLOCKS_HINT } from "../src/core/blocks"
import { roguescientist, fixture, launcher, sleep, spawn, stopAll, stored, terminal, turnRunning, until } from "./cli-helpers"

afterEach(stopAll)
const T = 60_000
const RUN = ["provider", "agent", "model", "cwd", "permission", "allow-all", "json"]
/** The refusal a command line gets, or undefined when it is accepted. */
const refused = (argv: string[], allowed = RUN, command = "run") => { try { parseArgs(command, argv, allowed); return undefined } catch (e) { if (e instanceof Stop) return e; throw e } }
const lastLine = (text: string) => JSON.parse(text.trim().split("\n").at(-1)!)

describe("reading the command line", () => {
  test("--name value and --name=value mean the same", () => {
    const spaced = parseArgs("run", ["--permission", "read-only", "--agent", "codex", "--json", "do it"], RUN)
    expect(spaced).toEqual({ flags: { permission: "read-only", agent: "codex", json: true }, rest: ["do it"], help: false })
    expect(parseArgs("run", ["--permission=read-only", "--agent=codex", "--json", "do it"], RUN)).toEqual(spaced)
    expect(parseArgs("sessions", ["--search=a=b", "--limit=5"], ["search", "limit"]).flags).toEqual({ search: "a=b", limit: "5" })
  })

  test("an option the command does not have is refused, whatever it looks like", () => {
    for (const argv of [["--frobnicate", "hi"], ["--read-only", "x"], ["--readonly", "x"], ["--permision", "read-only", "x"], ["--permission read-only", "x"], ["--JSON", "x"],
      ["-x", "hi"], ["-", "hi"], ["-5"], ["---"], ["--search", "needle", "hi"], ["--here", "hi"], ["--verbose is the flag in doubt"], ["-v\nand more"], ["--constructor"], ["--__proto__=x"]]) {
      const stop = refused(argv)
      expect([argv, stop?.status]).toEqual([argv, 2]); expect(stop!.message).toContain("roguescientist run has no option")
    }
    expect(refused(["--read-only", "x"])!.message).toContain("--permission read-only") // the likely slip gets the right spelling
    expect(refused(["--search", "needle"])!.message).toContain("It belongs to roguescientist sessions.")
    expect(refused(["--verbose is the flag in doubt"])!.message).toContain('put -- before it: roguescientist run -- "<prompt>"')
    expect(refused(["--json"], ["cwd"], "")!.message).toContain("The options of a command follow the command.")
  })

  test("an option stays an option when it arrives with another kind of dash, one hyphen or white space at its start", () => {
    // what a text program makes of two hyphens when a command is copied through it; a hyphen too few or too many; a space left in by quoting
    const slips = [["\u2014permission", "permission"], ["\u2014permission=read-only", "permission"], ["\u2013\u2013permission", "permission"], ["\u2212json", "json"], ["\uFF0D\uFF0Djson", "json"],
      ["-json", "json"], ["---json", "json"], [" --permission=read-only", "permission"], ["\n--json", "json"], ["\t\u2014agent=sim", "agent"]] as const
    for (const [arg, name] of slips) {
      const stop = refused([arg, "x"])
      expect([arg, stop?.status]).toEqual([arg, 2]); expect(stop!.message).toContain(`The option of that name is written --${name}: two hyphens, with nothing before them.`)
    }
    expect(refused(["\u2014read-only", "x"])!.message).toContain("For that permission mode, write: --permission read-only")
    expect(refused(["\u2014search", "needle"])!.message).toContain("roguescientist run has no option --search. It belongs to roguescientist sessions.")
    expect(refused(["\u2014frobnicate", "x"])!.message).toContain("roguescientist run has no option")
    expect(refused(["\u2014help"])!.message).toContain("is written --help"); expect(refused(["\u2014version"], ["cwd"], "")!.message).toContain("is written --version")
    expect(refused(["--help=run"])!.message).not.toContain("is written") // written as an option should be: it is the value that --help does not take
    // as a value it is not taken either: the option before it would swallow what was meant as the next one
    expect(refused(["--agent", "\u2014json", "x"])!.message).toContain("--agent needs a value")
  })

  test("dashes followed by white space start text, which is how a list or a rule begins, and never an option", () => {
    for (const text of ["- first do this", "--- Task ---\ndo it", "---\ntitle: plan\n---\nDo it", "-- and then?", "\n- one\n- two", "\u2014 and after that", "-\tx"])
      expect(parseArgs("run", ["--json", text], RUN)).toEqual({ flags: { json: true }, rest: [text], help: false })
    expect(parseArgs("sessions", ["--search", "- x"], ["search"]).flags).toEqual({ search: "- x" })
  })

  test("a value is never taken from the next option and never left out", () => {
    for (const argv of [["--agent"], ["--agent", "--json", "hi"], ["--agent="], ["--cwd", ""], ["--model", "-x"], ["hi", "--permission"]])
      expect([argv, refused(argv)?.message.split("\n")[0]]).toEqual([argv, expect.stringMatching(/^--\w+ needs a value/)])
    expect(refused(["--agent", "--json", "hi"])!.message).toContain("--agent=<value>")
    expect(parseArgs("sessions", ["--search=-v"], ["search"]).flags).toEqual({ search: "-v" })
  })

  test("a switch takes no value and may be repeated; an option with a value is given once", () => {
    expect(refused(["--json=false", "hi"])!.message).toContain("--json takes no value")
    expect(refused(["--allow-all=1", "hi"])!.status).toBe(2)
    expect(parseArgs("run", ["--json", "hi", "--json"], RUN)).toEqual({ flags: { json: true }, rest: ["hi"], help: false }) // said twice, it still means the same
    // the second of two could undo a restriction the first one asked for
    expect(refused(["--permission", "read-only", "--permission=ask", "hi"])!.message).toContain("--permission is given twice")
    expect(refused(["--agent=sim", "--agent", "sim", "hi"])!.status).toBe(2)
  })

  test("-- ends the options: what follows is words, even when it starts with a dash", () => {
    expect(parseArgs("run", ["--agent", "sim", "--", "--verbose is the flag in doubt", "--help", "-h", "--json", "--"], RUN))
      .toEqual({ flags: { agent: "sim" }, rest: ["--verbose is the flag in doubt", "--help", "-h", "--json", "--"], help: false })
    expect(parseArgs("run", ["first", "--", "-second"], RUN).rest).toEqual(["first", "-second"])
  })

  test("--help and -h before -- ask for help, wherever they stand and whatever else is wrong", () => {
    for (const argv of [["--help"], ["-h"], ["say hi", "--help"], ["--frobnicate", "-h"], ["--agent", "--help"], ["--json", "--json", "-h"]]) expect([argv, parseArgs("run", argv, RUN).help]).toEqual([argv, true])
    expect(parseArgs("run", ["--", "--help"], RUN).help).toBe(false)
  })

  test("text is printed without escape sequences and control characters", () => {
    expect(plain("hello \x1b[31mRED\x1b[0m \x1b]0;window-title-set-by-prompt\x07 and \x1b[2J\x1b[H clear")).toBe("hello RED  and  clear")
    expect(plain("title \x1b]8;;https://example.invalid\x1b\\link\x1b]8;;\x1b\\ end")).toBe("title link end")
    expect(plain("a\tb\nc\r\nd")).toBe("a b c  d")
    expect(plain("x\x00\x07\x08\x1b\x7f\x85\x9b[2Jy")).toBe("x[2Jy") // a sequence that was cut leaves harmless letters, never the control character
    expect(plain("naïve ✓ 日本語 \u{1F642}")).toBe("naïve ✓ 日本語 \u{1F642}") // letters of any script, and characters outside the basic plane, stay
  })
})

describe("headless commands", () => {
  test("help blocks gives the complete drawing reference without starting a session", async () => {
    const fx = fixture()
    const result = await roguescientist(fx, ["help", "blocks"])
    expect(result.code).toBe(0)
    expect(result.stdout.trim()).toBe(BLOCKS_HINT)
    expect(result.stdout).toContain('"type":"heatmap"')
    expect((await roguescientist(fx, ["help", "blocks", "extra"])).code).toBe(2)
    expect(stored(fx).sessions).toHaveLength(0)
  }, T)

  test("score add and status label an imported best alongside what was made here", async () => {
    const fx = fixture()
    const score = async (...args: string[]) => {
      const result = await roguescientist(fx, ["score", ...args])
      expect(result.code).toBe(0)
      return result.stdout
    }
    await score("add", "--goal", "min", "--name", "loss", "--score", "3", "--baseline", "3", "--noise", "0")
    await score("add", "--score", "1", "--origin", "reference", "--source", "published claim")
    expect(await score("add", "--score", "2", "--origin", "outside", "--source", "public file")).toContain("(new best, from outside: public file)")
    const text = await score("status")
    expect(text).toContain("best 2 (row 3, from outside: public file)")
    expect(text).toContain("best made here: 3")
    expect(JSON.parse(await score("status", "--json"))).toMatchObject({
      best: { n: 3, score: 2, outside: { source: "public file" } }, own: { n: 1, score: 3 },
    })
  }, T)

  test("goal resolves --as through the path's lead even with another goal in the same folder, and respects --cwd", async () => {
    const fx = fixture()
    const store = new Store(join(fx.env.ROGUESCIENTIST_HOME!, "roguescientist.db"))
    const now = Date.now()
    try {
      for (const id of ["one", "two", "path"]) {
        store.saveSession({ id, provider: "sim", title: id, cwd: fx.cwd, createdAt: now, updatedAt: now, origin: "roguescientist", status: "idle",
          ...(id === "path" ? { parentId: "one" } : {}) })
        if (id !== "path") store.set(`kept:${id}`, { objective: id, since: now - (id === "one" ? 200 : 100), until: now + 60000, turns: 20, asked: 0 })
      }
    } finally { store.close() }
    const goal = async (...options: string[]) => {
      const result = await roguescientist(fx, ["goal", "--json", ...options], { cwd: fx.home })
      expect(result.code).toBe(0)
      return JSON.parse(result.stdout).goal
    }
    expect(await goal("--as", "path")).toMatchObject({ sessionId: "one" })
    expect(await goal("--cwd", fx.cwd)).toMatchObject({ sessionId: "two" })
    expect(await goal("--as", "path", "--cwd", fx.cwd)).toMatchObject({ sessionId: "one" })
    expect(await goal("--as", "missing", "--cwd", fx.cwd)).toBeNull()
    expect(await goal("--as", "one", "--cwd", fx.home)).toBeNull()
  }, T)

  test("goal run by an agent whose own lead keeps none says the goal of the work in its directory, and --as stays to its own", async () => {
    const fx = fixture()
    const store = new Store(join(fx.env.ROGUESCIENTIST_HOME!, "roguescientist.db"))
    const now = Date.now()
    try {
      for (const id of ["lab", "general"]) store.saveSession({ id, provider: "sim", title: id, cwd: fx.cwd, createdAt: now, updatedAt: now, origin: "roguescientist", status: "idle" })
      store.set("kept:lab", { objective: "lab", since: now - 100, until: now + 60000, turns: 20, asked: 0 })
    } finally { store.close() }
    const goal = async (env: Record<string, string>, ...options: string[]) => {
      const result = await roguescientist(fx, ["goal", "--json", ...options], { cwd: fx.cwd, env })
      expect(result.code).toBe(0)
      return JSON.parse(result.stdout).goal
    }
    // a General conversation in the folder of a Laboratory run, asking as itself
    expect(await goal({ ROGUESCIENTIST_SESSION_ID: "general" })).toMatchObject({ sessionId: "lab" })
    expect(await goal({}, "--as", "general")).toBeNull()
  }, T)

  test("a run asked to be read-only is read-only however that is written, and does not start when it is misspelled", async () => {
    const fx = fixture("permission_mode: accept-edits\n")
    for (const option of [["--permission=read-only"], ["--permission", "read-only"]]) {
      const r = await roguescientist(fx, ["run", "--agent", "sim", ...option, "edit the cache module"])
      expect([option, r.code]).toEqual([option, 0]); expect(r.stderr).toContain("[denied] Edit src/cache.ts"); expect(r.stderr).not.toContain("[ok]")
    }
    // without the option this config allows the edit, so the two runs above were denied by the option and nothing else
    expect((await roguescientist(fx, ["run", "--agent", "sim", "edit the cache module"])).stderr).toContain("[ok] Edit src/cache.ts")
    const before = stored(fx).sessions.length
    // the last four: the long dash a text program makes of two hyphens, one hyphen, and a space left in by quoting
    for (const option of [["--read-only"], ["--readonly"], ["--permission-mode", "read-only"], ["--permision=read-only"], ["--permission read-only"], ["--permission", "readonly"], ["--permission"],
      ["\u2014permission", "read-only"], ["\u2014permission=read-only"], ["-permission=read-only"], [" --permission=read-only"]]) {
      const r = await roguescientist(fx, ["run", "--agent", "sim", ...option, "edit the cache module"])
      expect([option, r.code, r.stdout]).toEqual([option, 2, ""]); expect(r.stderr).not.toContain("Edit src/cache.ts")
    }
    expect((await roguescientist(fx, ["run", "--read-only", "edit the cache module"])).stderr).toContain("For that permission mode, write: --permission read-only")
    expect((await roguescientist(fx, ["run", "\u2014permission=read-only", "edit the cache module"])).stderr).toContain("The option of that name is written --permission: two hyphens, with nothing before them.")
    expect(stored(fx).sessions.length).toBe(before) // none of the refused commands started a session
  }, T)

  test("--cwd=<dir> and --agent=<id> are applied", async () => {
    const fx = fixture()
    const dir = fx.projects["billing-api"]!
    const r = await roguescientist(fx, ["run", "--json", `--cwd=${dir}`, "--agent=codex", "--model=sim-coder", "where am I"])
    expect(r.code).toBe(0); expect(lastLine(r.stdout)).toMatchObject({ type: "result", reason: "completed", provider: "codex", model: "sim-coder" })
    expect(stored(fx).sessions).toEqual([expect.objectContaining({ provider: "codex", cwd: dir, title: "where am I" })])
  }, T)

  // In a live run (2026-12-16) an agent asked how `research verify` is used and was told "Invalid compute ID.":
  // "--help" was taken for the id of a job.
  test("help asked of one of the research actions is help, wherever it stands, and the words of a note are not read for it", async () => {
    const fx = fixture()
    for (const args of [["research", "verify", "--help"], ["research", "verify", "-h"], ["research", "evidence", "job-0123456789abcdef", "--help"], ["research", "experiments", "-h"], ["research", "prepare", "--help"], ["research", "--help"]]) {
      const r = await roguescientist(fx, args)
      expect([args, r.code, r.stderr]).toEqual([args, 0, ""])
      expect(r.stdout).toContain("verify JOB_ID VERIFICATION_JOB_ID"); expect(r.stdout).not.toContain("Invalid compute ID")
    }
    // a note that is the word itself is a note: the action is carried out, and says what it lacks
    const noted = await roguescientist(fx, ["research", "prepare", "kaggle", "titanic", "job-0123456789abcdef", "submission.csv", "--note", "--help"])
    expect(noted.code).not.toBe(0); expect(noted.stdout).not.toContain("verify JOB_ID VERIFICATION_JOB_ID")
  })

  test("an unknown option, an option of another command or a stray word ends the command with status 2 before anything starts", async () => {
    const fx = fixture()
    const cases: string[][] = [
      ["run", "--frobnicate", "hi there"], ["run", "-x", "hi"], ["run", "--search", "needle", "hi"], ["run", "--json=yes", "hi"], ["run", "--agent", "--json", "hi"], ["run", "--limit", "3", "hi"],
      ["resume", "abc", "--agent", "codex", "more"], ["resume", "abc", "--model=sim-2"], ["resume", "abc", "--cwd", fx.cwd, "more"], ["resume", "abc", "--permission", "read-only"], ["resume", "abc", "--json"],
      ["sessions", "--agent", "codex"], ["sessions", "expiry"], ["sessions", "--cwd", fx.cwd], ["sessions", "--permission=ask"], ["status", "--cwd", fx.cwd], ["status", "now"],
      ["config", "frobnicate"], ["config", "path", "--json"], ["config", "check", "path"], ["version", "--json"], ["help", "frobnicate"], ["help", "toString"],
      ["--frobnicate"], ["--json", "status"], ["--cwd", fx.cwd, "run", "hi"], ["--cwd"], ["-x"],
    ]
    for (const args of cases) {
      const r = await roguescientist(fx, args)
      expect([args, r.code, r.stdout]).toEqual([args, 2, ""])
      expect(r.stderr.trim().split("\n").length).toBeLessThanOrEqual(5); expect(r.stderr).not.toMatch(/\bat .*\.tsx?:\d+/)
    }
    expect(existsSync(join(fx.home, ".roguescientist/roguescientist.db"))).toBe(false) // nothing got as far as opening the database
    const unknown = await roguescientist(fx, ["constructor"])
    expect(unknown.code).toBe(2); expect(unknown.stderr).toContain('Unknown command "constructor"')
  }, T)

  test("--cwd must name a directory that exists, for a run, for resume and for the interface", async () => {
    const fx = fixture()
    const file = join(fx.cwd, "README.md")
    for (const args of [["run", "--cwd", "/nonexistent/dir/for/roguescientist", "hi"], ["run", `--cwd=${file}`, "hi"], ["--cwd", "/nonexistent/roguescientist/dir"], [`--cwd=${file}`], ["resume", "abc", "--cwd=/nonexistent/roguescientist/dir"]]) {
      const r = await roguescientist(fx, args)
      expect([args, r.code, r.stdout]).toEqual([args, 2, ""]); expect(r.stderr).toContain("--cwd must name a directory that exists")
    }
    expect((await roguescientist(fx, ["run", `--cwd=${file}`, "hi"])).stderr).toContain("is a file")
    expect(stored(fx).sessions).toEqual([])
    // one that exists is taken, written with ~ as well
    const ok = await roguescientist(fx, ["run", "--agent", "sim", "--json", "--cwd", "~/code/data-pipeline", "hello"])
    expect(ok.code).toBe(0); expect(stored(fx).sessions.map(s => s.cwd)).toEqual([fx.projects["data-pipeline"]!])
  }, T)

  test("the interface opens in the directory given as --cwd=<dir>", async () => {
    const fx = fixture()
    const t = terminal(fx, [`--cwd=${fx.projects["billing-api"]}`])
    expect(await t.shows("What should we work on?")).toBe(true)
    expect(t.screen()).toContain("1 billing-api"); expect(t.screen()).not.toContain("1 webshop")
    t.write("\x11") // Ctrl+Q
    expect(await t.exit()).toBe(0)
    t.close()
  }, T)

  test("every command explains itself with --help or -h, and asking for help never runs anything", async () => {
    const fx = fixture()
    const usage: Record<string, string> = { run: 'roguescientist run [options] "<prompt>"', resume: 'roguescientist resume <id> ["<prompt>"] [options]', sessions: "roguescientist sessions [options]", status: "roguescientist status [--json]", config: "roguescientist config [check] [--json]", version: "roguescientist version" }
    for (const [command, line] of Object.entries(usage)) for (const args of [[command, "--help"], [command, "-h"], ["help", command]]) {
      const r = await roguescientist(fx, args)
      expect([args, r.code, r.stderr, r.stdout.split("\n")[0]]).toEqual([args, 0, "", line])
    }
    // help wins wherever it stands: over a prompt on the command line and over one waiting on standard input
    const withPrompt: Array<[string[], string | undefined]> = [[["run", "say hi", "--help"], undefined], [["run", "--help", "hello there"], undefined], [["run", "--help"], "a prompt from a pipe\n"], [["run", "-h"], "a prompt from a pipe\n"], [["resume", "abc", "more", "-h"], undefined]]
    for (const [args, stdin] of withPrompt) {
      const r = await roguescientist(fx, args, { stdin })
      expect([args, r.code]).toEqual([args, 0]); expect(r.stdout).toContain("--permission <mode>"); expect(r.stdout).not.toContain("Here is what I found")
    }
    for (const args of [["help"], ["--help"], ["-h"], ["help", "--help"]]) expect((await roguescientist(fx, args)).stdout).toContain("roguescientist help [command]")
    expect((await roguescientist(fx, ["--version"])).stdout).toMatch(/^\d+\.\d+\.\d+\n$/)
    expect(existsSync(join(fx.home, ".roguescientist/roguescientist.db"))).toBe(false) // no command above ran: there is not even a database
  }, T)

  test("a prompt that begins the way an option does needs -- before it or comes from standard input; one that begins with a list dash or a rule does not", async () => {
    const fx = fixture()
    const text = "--verbose is the flag in doubt"
    const first = (r: { stdout: string }) => JSON.parse(r.stdout.split("\n")[0]!)
    const bare = await roguescientist(fx, ["run", "--agent", "sim", "--json", text])
    expect([bare.code, bare.stdout]).toEqual([2, ""]); expect(bare.stderr).toContain('put -- before it: roguescientist run -- "<prompt>"')
    const r = await roguescientist(fx, ["run", "--agent", "sim", "--json", "--", text])
    expect(r.code).toBe(0); expect(first(r)).toMatchObject({ type: "user", text })
    const piped = await roguescientist(fx, ["run", "--agent", "sim", "--json"], { stdin: "-x is the other flag in doubt\n" })
    expect(piped.code).toBe(0); expect(first(piped).text).toBe("-x is the other flag in doubt")
    // dashes with white space after them: the whole argument is the prompt, as it was written
    for (const task of ["- look at the cache\n- then at the checkout", "--- Task ---\nList the files"]) {
      const listed = await roguescientist(fx, ["run", "--agent", "sim", "--json", task])
      expect([task, listed.code]).toEqual([task, 0]); expect(first(listed)).toMatchObject({ type: "user", text: task })
    }
    expect(stored(fx).sessions).toHaveLength(4) // the refused command started none
  }, T)

  test("resume continues a session under the options given with it", async () => {
    const fx = fixture("permission_mode: accept-edits\n")
    const first = lastLine((await roguescientist(fx, ["run", "--agent", "sim", "--json", "hello"])).stdout)
    const again = await roguescientist(fx, ["resume", first.sessionId, "--permission=read-only", "edit the cache module"])
    expect(again.code).toBe(0); expect(again.stderr).toContain("[denied] Edit src/cache.ts")
    const dashed = await roguescientist(fx, ["resume", "--json", "--", first.sessionId, "-- and then?"])
    expect(dashed.code).toBe(0); expect(lastLine(dashed.stdout)).toMatchObject({ reason: "completed", sessionId: first.sessionId })
    expect(stored(fx).sessions).toHaveLength(1)
  }, T)

  test("resume without a prompt opens that session in the interface, and says so plainly when there is none", async () => {
    const fx = fixture()
    const first = lastLine((await roguescientist(fx, ["run", "--agent", "sim", "--json", "tell me about the cache"])).stdout)
    const t = terminal(fx, ["resume", first.sessionId.slice(0, 8)]) // the start of the id is enough when only one session begins that way
    expect(await t.shows("Here is what I found for")).toBe(true)
    expect(t.screen()).toContain("tell me about the cache")
    t.write("\x11") // Ctrl+Q
    expect(await t.exit()).toBe(0)
    t.close()
    const none = terminal(fx, ["resume", "no-such-session"])
    expect(await none.exit()).toBe(2)
    expect(none.raw()).toContain('No session matches "no-such-session". List them with: roguescientist sessions'); expect(none.raw()).not.toContain("\x1b[?1049h")
    none.close()
  }, T)

  test("the public launcher opens Ghostty from another terminal, with the project and arguments intact", async () => {
    const fx = fixture()
    const mock = join(fx.home, "Applications/Rogue Scientist.app/Contents/Resources/Ghostty.app/Contents/MacOS")
    mkdirSync(mock, { recursive: true })
    writeFileSync(join(mock, "ghostty"), '#!/bin/sh\nprintf "%s\\n" "$PWD" "$@" > "$HOME/ghostty-args"\n', { mode: 0o700 })
    const project = join(fx.cwd, "Other Project")
    mkdirSync(project)
    const env = { TERM_PROGRAM: "Apple_Terminal" }
    const t = terminal(fx, ["--cwd", "Other Project"], { env })
    expect(await t.exit()).toBe(0)
    t.close()
    const args = readFileSync(join(fx.home, "ghostty-args"), "utf8").trimEnd().split("\n")
    expect(args[0]).toBe(fx.cwd)
    expect(args).toContain(`--working-directory=${fx.cwd}`)
    expect(args.slice(-4)).toEqual(["-e", launcher, "--cwd", "Other Project"])
    const headless = terminal(fx, ["version"], { env })
    expect(await headless.exit()).toBe(0)
    expect(headless.raw()).toMatch(/\d+\.\d+\.\d+/)
    expect(readFileSync(join(fx.home, "ghostty-args"), "utf8").trimEnd().split("\n")).toEqual(args)
    headless.close()
  }, T)

  test("think puts one question to one agent and prints its answer, recorded as a conversation that is no path", async () => {
    const fx = fixture("thinks_only: [codex]\n")
    const alone = await roguescientist(fx, ["think"])
    expect(alone.code).toBe(0)
    expect(alone.stdout).toStartWith("Kept for thinking here: codex (")
    expect(alone.stdout).toContain('One question to one of them: roguescientist think AGENT "question"')
    const asked = await roguescientist(fx, ["think", "codex", "what", "is two and two"])
    expect(asked.stderr).toBe(""); expect(asked.code).toBe(0)
    expect(asked.stdout).toContain("what is two and two")
    const rows = stored(fx).sessions.filter((s: { title: string }) => s.title.startsWith("↳ think-codex"))
    expect(rows.map((s: { title: string; provider: string }) => [s.title, s.provider])).toEqual([["↳ think-codex · what is two and two", "codex"]])
    // it receives the question and the form of its answer, and nothing of the work: what else it hears is the asker's
    // to say (a review of the research loop, 2026-12-15)
    const db = new Database(join(fx.env.ROGUESCIENTIST_HOME!, "roguescientist.db"), { readonly: true })
    try {
      const sent = (db.query("SELECT data FROM items WHERE session_id = ? AND kind = 'user' ORDER BY seq").all((rows[0] as { id: string }).id) as Array<{ data: string }>).map(r => JSON.parse(r.data).text as string)
      expect(sent.map(t => t.replace(/^Now: [^\n]*\n\n/, ""))).toEqual([`what is two and two\n\n${DIRECTION_FORM}`])
    } finally { db.close() }
    // from standard input too, and an agent that is not here is said with the ones that are
    expect((await roguescientist(fx, ["think", "codex"], { stdin: "and three and three\n" })).stdout).toContain("and three and three")
    const none = await roguescientist(fx, ["think", "nobody", "hello"])
    expect(none.code).toBe(2); expect(none.stderr).toStartWith('No agent "nobody" can be asked here. Kept for thinking here: codex (')
    const empty = await roguescientist(fx, ["think", "codex"])
    expect(empty.code).toBe(2); expect(empty.stderr).toContain('Say the question: roguescientist think AGENT "question"')
    // the person's settings: one given research paths only, or not used in research, is not asked, and one that
    // thinks is asked on the model named for it where the question names none
    const set = fixture('research_roles: {codex: paths, claude: think}\nthink_models: {claude: [sim-small]}\n')
    const refused = await roguescientist(set, ["think", "codex", "hello"])
    expect(refused.code).toBe(2); expect(refused.stderr).toStartWith("codex is not asked to think here, by the person's setting (it is given research paths only). Kept for thinking here: claude (")
    expect((await roguescientist(set, ["think", "claude", "which model are you"])).code).toBe(0)
    expect(stored(set).sessions.filter((s: { title: string }) => s.title.startsWith("↳ think-claude")).map(s => s.model)).toEqual(["sim-small"])
    // by model: Claude thinks and its usual model is given paths only, so it is asked on the other, and not on that one where it is named
    const by = fixture('research_roles: {claude: think}\nmodel_roles: {claude: {sim-large: paths}}\n')
    expect((await roguescientist(by, ["think", "claude", "which model are you"])).code).toBe(0)
    expect(stored(by).sessions.filter((s: { title: string }) => s.title.startsWith("↳ think-claude")).map(s => s.model)).toEqual(["sim-small"])
    const held = await roguescientist(by, ["think", "claude", "--model", "sim-large", "hello"])
    expect(held.code).toBe(2); expect(held.stderr).toBe('claude is not asked to think on "sim-large" here, by the person\'s setting (that model is given research paths only). Its models that are asked: sim-small.\n')
  }, T)

  test("sessions: --limit takes a whole number, and times are shown as the local clock has them", async () => {
    const fx = fixture()
    for (const bad of ["2.5", "0", "-3", "many", "1e2", "0x10", " 4"]) {
      const r = await roguescientist(fx, ["sessions", `--limit=${bad}`])
      expect([bad, r.code, r.stdout]).toEqual([bad, 2, ""]); expect(r.stderr).toContain("--limit must be a whole number of 1 or more"); expect(r.stderr).not.toContain("SQLiteError")
    }
    const rows = (text: string) => text.split("\n").filter(l => /^\d{4}-\d\d-\d\d \d\d:\d\d  /.test(l))
    expect(rows((await roguescientist(fx, ["sessions", "--limit", "2"])).stdout)).toHaveLength(2)
    expect(JSON.parse((await roguescientist(fx, ["sessions", "--json", "--limit=3"])).stdout)).toHaveLength(3)
    expect(rows((await roguescientist(fx, ["sessions", "--limit=99999999999"])).stdout)).toHaveLength(9) // every sample session, and no trouble with a large number

    const newest = JSON.parse((await roguescientist(fx, ["sessions", "--json", "--limit", "1"])).stdout)[0]
    const clock = (ms: number, timeZone: string) => {
      const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(ms).map(x => [x.type, x.value]))
      return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`
    }
    const shown = new Set<string>()
    for (const zone of ["Pacific/Kiritimati", "Pacific/Pago_Pago", "Asia/Kolkata", "UTC"]) {
      const line = rows((await roguescientist(fx, ["sessions", "--limit", "1"], { env: { TZ: zone } })).stdout)[0]!
      expect([zone, line.slice(0, 16)]).toEqual([zone, clock(newest.updatedAt, zone)])
      shown.add(line.slice(0, 16))
    }
    expect(shown.size).toBe(4) // four clocks, four different times for the same moment
  }, T)

  test("sessions and status print titles without their control characters; --json keeps what is stored", async () => {
    const fx = fixture()
    const prompt = "hello \x1b[31mRED\x1b[0m \x1b]0;window-title-set-by-prompt\x07 and \x1b[2J\x1b[H clear"
    expect((await roguescientist(fx, ["run", "--agent", "sim"], { stdin: prompt + "\n" })).code).toBe(0)
    for (const command of ["sessions", "status"]) {
      const r = await roguescientist(fx, [command])
      expect([command, r.code]).toEqual([command, 0]); expect(r.stdout).toContain("hello RED  and")
      expect(r.stdout).not.toMatch(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/) // the line feed is the only control character left
    }
    const kept = JSON.parse((await roguescientist(fx, ["sessions", "--json", "--provider", "sim"])).stdout)
    expect(kept).toHaveLength(1); expect(kept[0].title).toContain("hello \x1b[31mRED\x1b[0m \x1b]0;window-title-set-by-prompt\x07")
  }, T)

  test("status says where the best row of a running conversation came from, as the Rogue Scientist that runs it recorded it", async () => {
    const fx = fixture(), lab = join(fx.home, "code", "lab")
    mkdirSync(lab, { recursive: true })
    const git = (...args: string[]) => Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: lab }).stdout.toString()
    git("init", "-q", "-b", "main"); writeFileSync(join(lab, "train.py"), "lr = 0.1\n"); git("add", "."); git("commit", "-q", "-m", "first")
    const head = git("rev-parse", "HEAD").trim()
    // a search turn of about fifteen seconds in another process, its score file looked at every tenth of a second
    const run = spawn(fx, ["run", "--agent", "sim", "--allow-all", "--cwd", lab, "run the search"], { env: { ROGUESCIENTIST_SIM_SPEED: "0.5", ROGUESCIENTIST_SCORE_WATCH_MS: "100" } })
    // a database still being set up by the other process counts as not yet (read too early, it has no tables)
    expect(await until(() => turnRunning(fx))).toBe(true)
    await sleep(600) // the turn's first look at the directory is made as it starts
    const file = join(lab, "roguescientist-score.jsonl"), folder = join(fx.env.ROGUESCIENTIST_HOME!, "results", dirKey(lab), "row-2")
    writeFileSync(file, '{"score":2.5,"goal":"min","note":"baseline"}\n')
    // the code of the first row is saved before the code changes: on a busy computer 400 ms was not always enough,
    // and row 2 was then said to have the same code as row 1
    expect(await until(() => existsSync(join(folder, "..", "row-1", "snapshot.json")))).toBe(true)
    writeFileSync(join(lab, "train.py"), "lr = 0.03\n"); appendFileSync(file, '{"score":2.2,"note":"lr 0.03"}\n')
    expect(await until(() => existsSync(join(folder, "snapshot.json")))).toBe(true)
    const json = JSON.parse((await roguescientist(fx, ["status", "--json"])).stdout)
    const best = json.running.find((r: { cwd: string }) => r.cwd === lab)?.best
    expect(best).toMatchObject({ score: 2.2, goal: "min", tried: 2, note: "lr 0.03", row: 2, provenance: { n: 2, first: 2, by: [{ agent: "Simulated agent", turn: 1 }], code: { dir: folder, git: { head, branch: "main", changed: 1, added: 0 } } } })
    expect(best.from).toMatch(/^row 2, written by Simulated agent in turn 1 of '.+' at \d\d:\d\d, code saved in .+row-2$/)
    const text = (await roguescientist(fx, ["status"])).stdout
    expect(text).toMatch(/\n {6}best: row 2, written by Simulated agent in turn 1 of '.+' at \d\d:\d\d, code saved in .+row-2\n/)
    const done = await run.done
    expect(done.code).toBe(0); expect(done.stderr).toContain("info: New best: row 2 of roguescientist-score.jsonl, score 2.2 (lower is better; it was 2.5, row 1). Written in this turn; the code it ran is saved: git ")
  }, T)
})
