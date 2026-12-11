/**
 * The file tools Rogue Scientist gives to models it runs directly keep every path in the session's working directory.
 * These tests build small folder trees with symbolic links and check both directions: what leads outside is
 * refused before anything is read or written, and what is really inside is still accepted.
 */
import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { inside, TOOLS } from "../src/providers/tools"
import { tempDir } from "./helpers"

/** work/ is the working directory, outside/ is its neighbour. Paths are the real ones (macOS keeps /tmp behind a link). */
function tree() {
  const base = realpathSync(tempDir("roguescientist-paths-")), work = join(base, "work"), outside = join(base, "outside")
  mkdirSync(join(work, "dir", "deep"), { recursive: true }); mkdirSync(outside, { recursive: true })
  writeFileSync(join(work, "dir", "file.txt"), "inside"); writeFileSync(join(outside, "secret.txt"), "outside")
  return { base, work, outside }
}
const tool = (name: string) => TOOLS.find(t => t.name === name)!
const signal = new AbortController().signal
const refusal = (fn: () => unknown) => { try { fn() } catch (e) { return (e as Error).message } return "accepted" }
/** Runs a tool the way the agent loop does: a refused path comes back as the error text. */
const run = async (name: string, args: unknown, cwd: string) => { try { return (await tool(name).run(args, cwd, signal)).output } catch (e) { return `Error: ${(e as Error).message}` } }

describe("file tools: paths that lead outside the working directory are refused", () => {
  test("a link to a file that does not exist yet outside is refused, and nothing is created there", async () => {
    const { work, outside } = tree()
    symlinkSync(join(outside, "not-there-yet.txt"), join(work, "notes.txt"))   // a dangling link, as a cloned repository can contain
    symlinkSync("../outside/also-not-there.txt", join(work, "relative.txt"))
    for (const name of ["notes.txt", "relative.txt", "./dir/../notes.txt", join(work, "notes.txt")]) {
      expect(refusal(() => inside(work, name))).toBe(`${name} goes through a link that leads outside the working directory`)
      expect(await run("write_file", { path: name, content: "planted" }, work)).toContain("leads outside the working directory")
      expect(await run("read_file", { path: name }, work)).toContain("leads outside the working directory")
      expect(await run("edit_file", { path: name, old_text: "", new_text: "planted" }, work)).toContain("leads outside the working directory")
      // no preview either: the request shown to the person must not look like a new file in the working directory
      expect(tool("write_file").preview!({ path: name, content: "planted" }, work)).toBeUndefined()
      expect(tool("edit_file").preview!({ path: name, old_text: "", new_text: "planted" }, work)).toBeUndefined()
    }
    expect(readdirSync(outside)).toEqual(["secret.txt"])
  })

  test("a link to a folder that does not exist yet outside is refused, and the folder is not made", async () => {
    const { work, outside } = tree()
    symlinkSync(join(outside, "new-folder"), join(work, "build"))
    symlinkSync("../../outside/deeper/still", join(work, "dir", "cache"))
    for (const name of ["build/out.txt", "build/a/b/out.txt", "dir/cache/out.txt", "build"]) {
      expect(refusal(() => inside(work, name))).toContain("leads outside the working directory")
      expect(await run("write_file", { path: name, content: "planted" }, work)).toContain("leads outside the working directory")
    }
    expect(await run("list_dir", { path: "build" }, work)).toContain("leads outside the working directory")
    expect(readdirSync(outside)).toEqual(["secret.txt"])
  })

  test("a chain of links is followed to its end, wherever in the chain the missing part is", async () => {
    const { work, outside } = tree()
    symlinkSync("second", join(work, "first")); symlinkSync("dir/third", join(work, "second")); symlinkSync(join(outside, "end.txt"), join(work, "dir", "third"))
    symlinkSync("gone/../../outside/behind-a-missing-folder.txt", join(work, "climb"))
    symlinkSync("..", join(work, "up"))
    for (const name of ["first", "second", "dir/third", "climb", "up/outside/new.txt", "up/outside/secret.txt", "up/up/x", "up"]) {
      expect(refusal(() => inside(work, name))).toContain("leads outside the working directory")
      expect(await run("write_file", { path: name, content: "planted" }, work)).toContain("leads outside the working directory")
    }
    expect(readdirSync(outside)).toEqual(["secret.txt"]); expect(readFileSync(join(outside, "secret.txt"), "utf8")).toBe("outside")
    // the same link is fine when it comes back in
    expect(inside(work, "up/work/dir/new.txt")).toBe(join(work, "dir", "new.txt"))
  })

  test("links that lead to each other are refused instead of followed for ever", async () => {
    const { work } = tree()
    symlinkSync("loop-b", join(work, "loop-a")); symlinkSync("loop-a", join(work, "loop-b")); symlinkSync("self", join(work, "self"))
    for (const name of ["loop-a", "loop-b/x.txt", "self", "self/self/x"]) {
      expect(refusal(() => inside(work, name))).toBe(`${name} goes through too many symbolic links`)
      expect(await run("write_file", { path: name, content: "x" }, work)).toContain("too many symbolic links")
    }
  })

  test("links to things that exist outside, '..' and absolute paths are refused as before", () => {
    const { base, work, outside } = tree()
    symlinkSync(outside, join(work, "link-out")); symlinkSync(join(outside, "secret.txt"), join(work, "file-out"))
    for (const name of ["link-out", "link-out/secret.txt", "link-out/new.txt", "file-out"]) expect(refusal(() => inside(work, name))).toBe(`${name} goes through a link that leads outside the working directory`)
    for (const name of ["..", "../outside/secret.txt", "dir/../../outside", "dir/deep/../../../x", join(outside, "secret.txt"), base, "/", "/etc/passwd"]) expect(refusal(() => inside(work, name))).toBe(`${name} is outside the working directory`)
    for (const nothing of ["", null, undefined, 5, {}, ["dir"]]) expect(refusal(() => inside(work, nothing))).toBe("A path is required")
  })
})

describe("file tools: paths that are really inside the working directory are accepted", () => {
  test("a link to a file that does not exist yet inside is accepted, and the write lands where the link points", async () => {
    const { work, outside } = tree()
    symlinkSync("dir/not-yet.txt", join(work, "later.txt"))
    symlinkSync(join(work, "dir", "deep", "absolute-not-yet.txt"), join(work, "absolute.txt"))
    symlinkSync("dir/made", join(work, "new-folder"))
    expect(inside(work, "later.txt")).toBe(join(work, "dir", "not-yet.txt"))
    expect(inside(work, "absolute.txt")).toBe(join(work, "dir", "deep", "absolute-not-yet.txt"))
    expect(inside(work, "new-folder/a/b.txt")).toBe(join(work, "dir", "made", "a", "b.txt"))
    expect(tool("write_file").preview!({ path: "later.txt", content: "one\n" }, work)).toContain("+one")
    expect(await run("write_file", { path: "later.txt", content: "one\n" }, work)).toBe("Wrote 4 characters to later.txt")
    expect(await run("write_file", { path: "new-folder/a/b.txt", content: "two" }, work)).toBe("Wrote 3 characters to new-folder/a/b.txt")
    expect(readFileSync(join(work, "dir", "not-yet.txt"), "utf8")).toBe("one\n"); expect(readFileSync(join(work, "dir", "made", "a", "b.txt"), "utf8")).toBe("two")
    // the link now leads to a file, and reading and editing go through it
    expect(await run("read_file", { path: "later.txt" }, work)).toBe("one\n")
    expect(await run("edit_file", { path: "later.txt", old_text: "one", new_text: "1" }, work)).toBe("Edited later.txt")
    expect(readFileSync(join(work, "dir", "not-yet.txt"), "utf8")).toBe("1\n")
    expect(readdirSync(outside)).toEqual(["secret.txt"])
  })

  test("new files, new folders, '..' that stays inside and links to things inside resolve to their real place", () => {
    const { base, work } = tree()
    symlinkSync(join(work, "dir"), join(work, "link-in")); symlinkSync("dir/file.txt", join(work, "file-in"))
    symlinkSync(work, join(base, "work-by-another-name"))
    for (const [given, real] of [["dir/new.txt", "dir/new.txt"], ["dir/deep/../file.txt", "dir/file.txt"], ["missing/deeper/new.txt", "missing/deeper/new.txt"], ["./dir", "dir"], [".", ""],
      ["link-in/new.txt", "dir/new.txt"], ["link-in/deep/x/y.txt", "dir/deep/x/y.txt"], ["file-in", "dir/file.txt"], ["dir/file.txt/below", "dir/file.txt/below"],
      [join(work, "dir", "file.txt"), "dir/file.txt"], [join(base, "work-by-another-name", "dir", "new.txt"), "dir/new.txt"], ["a b/日本/new.txt", "a b/日本/new.txt"]] as const)
      expect(inside(work, given)).toBe(join(work, real))
    // the working directory itself may be given through a link
    expect(inside(join(base, "work-by-another-name"), "link-in/file.txt")).toBe(join(work, "dir", "file.txt"))
  })

  test("a name that only starts with two dots is a name, not a way out", async () => {
    const { work } = tree()
    mkdirSync(join(work, "..data")); writeFileSync(join(work, "..data", "token"), "kept")
    for (const name of ["..data", "..data/token", "...", ".../x.txt", "..hidden.txt", "dir/..rc", "..data/../..data/token"]) expect(refusal(() => inside(work, name))).toBe("accepted")
    expect(inside(work, "..data/token")).toBe(join(work, "..data", "token")); expect(inside(work, "...")).toBe(join(work, "..."))
    expect(await run("read_file", { path: "..data/token" }, work)).toBe("kept")
    expect(await run("write_file", { path: "..hidden.txt", content: "x" }, work)).toBe("Wrote 1 characters to ..hidden.txt")
    expect(existsSync(join(work, "..hidden.txt"))).toBe(true)
  })

  // macOS keeps letter case but does not tell names apart by it; Linux does, and has nothing to check here
  test.skipIf(!existsSync(import.meta.path.toUpperCase()))("on a file system that ignores letter case, another spelling of a path inside is still inside", () => {
    const { work } = tree()
    expect(inside(work, join(work.toUpperCase(), "DIR", "FILE.TXT"))).toBe(join(work, "dir", "file.txt"))
    expect(inside(work, "DIR/new.txt")).toBe(join(work, "dir", "new.txt"))
  })
})
