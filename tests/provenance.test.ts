/** Where each row of the score file came from (src/board/provenance.ts): the ledger, the code behind a new best, a rewrite, and what is said of them. */
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import { LEDGER_FILE, dirKey, noteCode, provenanceOf, record, resultsDir, rowHash, type Best, type CodeSaved, type Cut, type News, type Recorded, type Writer } from "../src/board/provenance"
import { bestNotice, cutNotice, cutText, provenanceLine, rowsText } from "../src/board/provenance-text"
import { saveCode } from "../src/board/save-code"
import { RESULT_LIMITS, saveResults, sizeWords } from "../src/board/save-results"
import { tildify } from "../src/store/paths"
import { SCORE_FILE } from "../src/core/name"
import { tempDir } from "./helpers"
import { Store } from "../src/store/db"
import { setShare } from "../src/compute/share"
import { pathTimeKey } from "../src/collab/reports"

const was = process.env.ROGUESCIENTIST_HOME
let home = ""
beforeEach(() => { home = tempDir("roguescientist-prov-home-"); process.env.ROGUESCIENTIST_HOME = home })
afterEach(() => { if (was === undefined) delete process.env.ROGUESCIENTIST_HOME; else process.env.ROGUESCIENTIST_HOME = was })

const W = (id: string, turn: number, title = "Tune the learning rate", agent = "Codex"): Writer => ({ id, title, agent, turn })
const row = (score: number, note: string, first = false) => JSON.stringify({ score, ...(first ? { goal: "min" } : {}), note }) + "\n"
const news = (r: Recorded): News => { if (r.kind !== "news") throw new Error(`expected news, got ${r.kind}`); return r.news }
/** A rewrite is recorded when a second look finds the same: the first says unsure, the second confirms. */
const confirmed = (cwd: string, now: number, by: Writer[] = []) => {
  const first = record(cwd, { now, by: () => by })
  if (first.kind !== "unsure") throw new Error(`expected unsure, got ${first.kind}`)
  return news(record(cwd, { now: now + 600, by: () => by, confirmed: first.sig }))
}
const t0 = new Date(2026, 11, 5, 3, 12).getTime()

describe("the ledger of a directory", () => {
  test("a directory's folder in the home, and a row known by what it says", () => {
    expect(dirKey("/work/My Project")).toMatch(/^My_Project-[0-9a-f]{10}$/)
    expect(dirKey("/a/lab")).not.toBe(dirKey("/b/lab")); expect(dirKey("/")).toMatch(/^dir-[0-9a-f]{10}$/)
    expect(resultsDir("/a/lab")).toBe(join(home, "results", dirKey("/a/lab")))
    // the same row written with its keys in another order is the same row; NaN and an infinity are told apart
    expect(rowHash({ score: 1, note: "a" })).toBe(rowHash({ note: "a", score: 1 })); expect(rowHash({ score: NaN })).not.toBe(rowHash({ score: Infinity }))
    expect(rowHash({ score: 1 })).toHaveLength(16)
  })

  test("a best within the noise of the measure is recorded with the last best that was beyond it, and its code is saved all the same", () => {
    const cwd = tempDir("roguescientist-prov-noise-"), file = join(cwd, SCORE_FILE)
    writeFileSync(file, JSON.stringify({ score: 0.8419, goal: "max", name: "AUC", noise: 0.0004, note: "baseline" }) + "\n" + JSON.stringify({ score: 0.8425, note: "wider" }) + "\n")
    expect(news(record(cwd, { now: t0, by: () => [] })).best).toMatchObject({ n: 2, score: 0.8425 })
    appendFileSync(file, JSON.stringify({ score: 0.8427, note: "seed 7" }) + "\n")
    const near = news(record(cwd, { now: t0 + 60_000, by: () => [W("c1", 3)] })).best!
    expect(near).toMatchObject({ n: 3, score: 0.8427, prev: { n: 2, score: 0.8425 }, within: { noise: 0.0004, n: 2, score: 0.8425 }, folder: "row-3" })
    expect(bestNotice(near, undefined, "c1", 3)).toStartWith("Best within the noise, not counted as a gain: row 3 of roguescientist-score.jsonl, AUC 0.8427 (higher is better; the last best beyond the noise was 0.8425, row 2, and the noise this row is read against is 0.0004).")
    // beyond the noise of the last gain it is a new best again
    appendFileSync(file, JSON.stringify({ score: 0.843, note: "target encoding" }) + "\n")
    const real = news(record(cwd, { now: t0 + 120_000, by: () => [W("c1", 4)] })).best!
    expect(real.within).toBeUndefined(); expect(bestNotice(real, undefined, "c1", 4)).toStartWith("New best: row 4 of ")
  })

  test("rows are recorded once, with the conversations working when they were first seen", () => {
    const cwd = tempDir("roguescientist-prov-"), file = join(cwd, SCORE_FILE)
    expect(record(cwd, { now: t0, by: () => [] })).toEqual({ kind: "none" })
    expect(existsSync(join(home, "results"))).toBe(false) // a directory with no score file gets no folder in the home
    writeFileSync(file, row(2.5, "baseline", true) + row(2.4, "lr 3e-4") + '{"score": 2.3, "no')
    // what was there when Rogue Scientist first looked: nobody is named, and its best gets no code, which may have changed since
    const first = news(record(cwd, { now: t0, by: () => [] }))
    expect(first).toMatchObject({ added: [1, 2], by: [], best: { n: 2, first: 2, score: 2.4, goal: "min" } }); expect(first.best!.folder).toBeUndefined()
    // rows seen in one look: the best before it is the best of the rows before it, never said to be the best (Experiment 030)
    expect(first.best).toMatchObject({ earlier: 1, prev: { n: 1, score: 2.5 } })
    // the line that was being written is a row once it is whole
    writeFileSync(file, row(2.5, "baseline", true) + row(2.4, "lr 3e-4") + row(2.2, "lr 1e-3"))
    let asked = 0
    const second = news(record(cwd, { now: t0 + 60_000, by: () => { asked++; return [W("c1", 14)] } }))
    expect(second).toMatchObject({ added: [3], by: [W("c1", 14)], back: [], best: { n: 3, first: 3, score: 2.2, goal: "min", tried: 3, prev: { n: 2, score: 2.4 }, folder: "row-3", by: [W("c1", 14)] } })
    expect(existsSync(join(resultsDir(cwd), "row-3"))).toBe(true)
    // nothing new: nothing recorded, and nobody is asked who was working
    expect(record(cwd, { now: t0 + 61_000, by: () => { asked++; return [] } })).toEqual({ kind: "none" }); expect(asked).toBe(1)

    const p3 = provenanceOf(cwd, 3)!
    expect(p3).toMatchObject({ n: 3, first: 3, score: 2.2, seen: t0 + 60_000, by: [W("c1", 14)], best: t0 + 60_000, saving: true })
    expect(provenanceLine(p3)).toBe("row 3, written by Codex in turn 14 of 'Tune the learning rate', code being saved")
    const dir = join(resultsDir(cwd), "row-3")
    noteCode(cwd, 3, p3.hash, { dir, at: t0 + 60_000, git: { head: "3f2a1c9e77", changed: 2, added: 1 }, files: 1, bytes: 120, left: 0, sum: "s" })
    expect(provenanceLine(provenanceOf(cwd, 3)!)).toBe("row 3, written by Codex in turn 14 of 'Tune the learning rate', code saved")
    expect(provenanceLine(provenanceOf(cwd, 3)!, { at: true, where: true, now: t0 })).toBe(`row 3, written by Codex in turn 14 of 'Tune the learning rate' at 03:13, code saved in ${tildify(dir)}`)
    // under the board of the conversation that wrote it: its own title is not said again, and what a narrow pane cuts is not whether the code is saved
    expect(provenanceLine(provenanceOf(cwd, 3)!, { at: true, now: t0, here: "c1", codeFirst: true })).toBe("row 3, code saved, written by Codex in turn 14 of this conversation at 03:13")
    expect(provenanceLine(provenanceOf(cwd, 3)!, { at: true, now: t0, here: "c9", codeFirst: true })).toBe("row 3, code saved, written by Codex in turn 14 of 'Tune the learning rate' at 03:13")
    expect(provenanceLine(provenanceOf(cwd, 1)!, { now: t0 })).toBe("row 1, already there when Rogue Scientist looked at 03:12")
    expect(provenanceLine(provenanceOf(cwd, 2)!, { now: t0 })).toBe("row 2, already there when Rogue Scientist looked at 03:12, code not saved")
    // on another day the date is said with the time
    expect(provenanceLine(provenanceOf(cwd, 1)!, { now: t0 + 86_400_000 })).toBe("row 1, already there when Rogue Scientist looked at 2026-12-05 03:12")
    // a row as the score panel holds it is found by what it says
    expect(provenanceOf(cwd, { n: 3, row: { note: "lr 1e-3", score: 2.2 } })?.first).toBe(3); expect(provenanceOf(cwd, 9)).toBeUndefined()
    // a line for each row, the file's rows as recorded, the conversation, the best rows and the code
    const kinds = readFileSync(join(resultsDir(cwd), LEDGER_FILE), "utf8").trim().split("\n").map(l => JSON.parse(l).k)
    expect(kinds).toEqual(["dir", "row", "row", "view", "best", "conv", "row", "view", "best", "code"])
  })

  test("a rewrite is said when a second look finds it too, every row it took is kept, and rows put back are no rewrite", () => {
    const cwd = tempDir("roguescientist-prov-"), file = join(cwd, SCORE_FILE)
    writeFileSync(file, row(2.5, "baseline", true) + row(2.3, "lr 1e-3") + row(2.1, "lr 3e-3"))
    record(cwd, { now: t0, by: () => [] })
    // replaced by its last row: unsure at first, since a program that writes its file anew is caught half way at times
    writeFileSync(file, row(2.1, "lr 3e-3"))
    const first = record(cwd, { now: t0 + 1000, by: () => [W("c1", 3)] })
    expect(first.kind).toBe("unsure")
    expect(record(cwd, { now: t0 + 1100, by: () => [], confirmed: "something else" }).kind).toBe("unsure")
    const n = news(record(cwd, { now: t0 + 1600, by: () => [W("c1", 3)], confirmed: first.kind === "unsure" ? first.sig : "" }))
    const cut = n.cut!
    expect(cut).toMatchObject({ was: 3, now: 1, gone: [{ n: 1, text: '{"score":2.5,"goal":"min","note":"baseline"}' }, { n: 2, text: '{"score":2.3,"note":"lr 1e-3"}' }], moved: [[3, 1]], missing: false })
    expect(n.best).toBeUndefined() // the row that moved is the same row, and was the best already
    expect(readFileSync(cut.file!, "utf8")).toBe(row(2.5, "baseline", true) + row(2.3, "lr 1e-3") + row(2.1, "lr 3e-3"))
    expect(basename(cut.file!)).toMatch(/^rewritten-20261205-\d{6}\.jsonl$/); expect(dirname(cut.file!)).toBe(resultsDir(cwd))
    expect(cutNotice(cut)).toBe(`roguescientist-score.jsonl was rewritten: it had 3 rows and now has 1. Rows 1 and 2 are gone: row 1 held score 2.5 ("baseline"); row 2 held score 2.3 ("lr 1e-3"). Row 3 is now row 1. Rogue Scientist keeps the old rows in its ledger, and the file as it was is in ${tildify(cut.file!)}.`)
    const told = cutText(cut, true)
    expect(told.startsWith("Rogue Scientist: roguescientist-score.jsonl was rewritten during your turn: it had 3 rows and now has 1. Rows 1 and 2 are gone:")).toBe(true)
    expect(told).toContain("Rows of roguescientist-score.jsonl are appended, never rewritten or removed")
    // Rogue Scientist knows who was working, not what changed the file: the agent is not told it was the one
    expect(told).toContain(`Put back what was removed: the file as it was is in ${cut.file}, and its rows go first again, in their order, followed by any rows written since. If they had to go, say why in one line.`)
    expect(cutText(cut, false)).toContain("was rewritten between your turns"); expect(cutText(cut, false)).toContain("Put back what was removed:")
    // where the row now first came from does not change with its number
    const moved = provenanceOf(cwd, 1)!
    expect(moved).toMatchObject({ n: 1, first: 3 }); expect(provenanceLine(moved, { now: t0 })).toBe("row 1, already there when Rogue Scientist looked at 03:12 (first seen as row 3), code not saved")
    // put back, followed by a new row: the rows that came back are said, and the row that moved down is in its own place again
    writeFileSync(file, row(2.5, "baseline", true) + row(2.3, "lr 1e-3") + row(2.1, "lr 3e-3") + row(2.0, "lr 5e-3"))
    const again = news(record(cwd, { now: t0 + 5000, by: () => [W("c1", 4)] }))
    expect(again).toMatchObject({ back: [1, 2], added: [4], best: { n: 4, folder: "row-4", prev: { n: 3, score: 2.1 } } }); expect(again.cut).toBeUndefined()
    expect(provenanceOf(cwd, 3)).toMatchObject({ n: 3, first: 3 }); expect(provenanceOf(cwd, 4)!.by).toEqual([W("c1", 4)])
  })

  test("rows put in another order, a row changed in place, a file emptied", () => {
    const cwd = tempDir("roguescientist-prov-"), file = join(cwd, SCORE_FILE)
    writeFileSync(file, row(2.5, "baseline", true) + row(2.3, "lr 1e-3") + row(2.1, "lr 3e-3"))
    record(cwd, { now: t0, by: () => [] })
    writeFileSync(file, row(2.1, "lr 3e-3") + row(2.5, "baseline", true) + row(2.3, "lr 1e-3"))
    const sorted = confirmed(cwd, t0 + 1000).cut!
    expect(sorted.gone).toEqual([]); expect(cutNotice(sorted)).toContain("it had 3 rows and still has 3. The rows are in another order: row 1 is now row 2, row 2 is now row 3, row 3 is now row 1.")
    writeFileSync(file, row(2.1, "lr 3e-3") + row(2.5, "baseline", true) + row(2.25, "lr 1e-3"))
    const changed = confirmed(cwd, t0 + 3000).cut!
    expect(cutNotice(changed)).toContain('Row 3 changed: it held score 2.3 ("lr 1e-3") and holds score 2.25 ("lr 1e-3") now.')
    writeFileSync(file, "")
    const emptied = confirmed(cwd, t0 + 5000).cut!
    expect(cutNotice(emptied)).toMatch(/^roguescientist-score\.jsonl was emptied: it had 3 rows\. Rows 1 to 3 are gone: row 1 held score 2\.1 \("lr 3e-3"\); /)
    // a second rewrite in the same second keeps what it took beside the first, not over it
    writeFileSync(file, row(1.9, "again", true)); record(cwd, { now: t0 + 5000, by: () => [] }); rmSync(file)
    const removed = confirmed(cwd, t0 + 5000).cut!
    expect(basename(removed.file!)).toBe(basename(emptied.file!).replace(/\.jsonl$/, "-2.jsonl"))
    expect(readFileSync(emptied.file!, "utf8").split("\n")).toHaveLength(4); expect(readFileSync(removed.file!, "utf8")).toBe(row(1.9, "again", true))
  })

  test("a score file moved away to begin anew is rows that went: they are asked back, and the file goes on as one record", () => {
    const cwd = tempDir("roguescientist-prov-"), file = join(cwd, SCORE_FILE), aside = join(cwd, "roguescientist-score-run1.jsonl")
    writeFileSync(file, row(2.5, "baseline", true) + row(2.3, "lr 1e-3"))
    record(cwd, { now: t0, by: () => [] })
    renameSync(file, aside)
    const put = confirmed(cwd, t0 + 1000).cut!
    expect(put).toMatchObject({ to: "roguescientist-score-run1.jsonl", missing: true, was: 2 })
    // said to the person as rows that are to go back, and to the agent with where they are and that the file is one record
    expect(cutNotice(put)).toBe(`roguescientist-score.jsonl was moved to roguescientist-score-run1.jsonl, with its 2 rows. The score file is one record of every attempt made here, so its rows are to go back into it. Rogue Scientist keeps them in its ledger, and the file as it was is in ${tildify(put.file!)}.`)
    const told = cutText(put, true)
    expect(told).toStartWith("Rogue Scientist: roguescientist-score.jsonl was moved to roguescientist-score-run1.jsonl during your turn, with its 2 rows.")
    expect(told).toContain("never moved away or begun again"); expect(told).toContain("Put the rows back: they go first again, in their order as roguescientist-score-run1.jsonl has them, followed by any rows written since")
    expect(told).toContain('"name" says what the number is now')
    // a new file begun meanwhile, then the rows put back before its row: the two are back, and the new one is row 3
    writeFileSync(file, row(3, "measured another way", true))
    record(cwd, { now: t0 + 5000, by: () => [W("c1", 2)] })
    writeFileSync(file, row(2.5, "baseline", true) + row(2.3, "lr 1e-3") + row(3, "measured another way", true)); rmSync(aside)
    const back = record(cwd, { now: t0 + 9000, by: () => [W("c1", 3)] })
    // back as they were, and nothing is said of the row written since having a new number: putting back is not a second rewrite
    expect(news(back).back).toEqual([1, 2]); expect(news(back).cut).toBeUndefined()
    // one that is removed with nothing kept elsewhere is a loss, said as one
    rmSync(file)
    const gone = confirmed(cwd, t0 + 12000).cut!
    expect(gone.to).toBeUndefined()
    expect(cutNotice(gone)).toMatch(/^roguescientist-score\.jsonl was removed: it had 3 rows\. /)
  })

  test("the ledger is written by one process at a time: a lock whose process ended is taken over, one in use is waited for", () => {
    const cwd = tempDir("roguescientist-prov-"), file = join(cwd, SCORE_FILE)
    writeFileSync(file, row(1, "a", true))
    const owner = { mark: () => "me", live: (mark: string) => mark === "alive" }
    mkdirSync(resultsDir(cwd), { recursive: true })
    const lock = join(resultsDir(cwd), "ledger.lock")
    writeFileSync(lock, JSON.stringify({ mark: "ended", pid: 1, at: Date.now() }))
    expect(news(record(cwd, { now: t0, by: () => [] }, owner)).added).toEqual([1]); expect(existsSync(lock)).toBe(false)
    appendFileSync(file, row(0.5, "b"))
    writeFileSync(lock, JSON.stringify({ mark: "alive", pid: 1, at: Date.now() }))
    expect(record(cwd, { now: t0 + 1, by: () => [] }, owner)).toEqual({ kind: "none" }) // looked at again at the next change
    expect(existsSync(lock)).toBe(true)
    // a lock that names no process is taken over once it is old
    writeFileSync(lock, "{}"); const old = (Date.now() - 60_000) / 1000; utimesSync(lock, old, old)
    expect(news(record(cwd, { now: t0 + 2, by: () => [] }, owner)).added).toEqual([2])
  })
})

describe("the code behind a new best", () => {
  test("in a git repository: the commit, what changed and the new code files, and nothing in the repository changes or runs", async () => {
    const repo = tempDir("roguescientist-prov-git-")
    const git = (...args: string[]) => {
      const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: repo })
      if (r.exitCode !== 0) throw new Error(r.stderr.toString())
      return r.stdout.toString()
    }
    git("init", "-q", "-b", "main")
    writeFileSync(join(repo, "train.py"), "lr = 0.1\n"); writeFileSync(join(repo, "README.md"), "# lab\n")
    git("add", "."); git("commit", "-q", "-m", "first")
    const head = git("rev-parse", "HEAD").trim()
    // what the agent did: changed the program and added one, with files that are not code or are too large
    writeFileSync(join(repo, "train.py"), "lr = 0.03\n"); writeFileSync(join(repo, "sweep.py"), "for lr in (0.1, 0.03): print(lr)\n")
    mkdirSync(join(repo, "tools")); writeFileSync(join(repo, "tools/prep.sh"), "echo prep\n")
    writeFileSync(join(repo, "notes.txt"), "not code\n"); writeFileSync(join(repo, "big.py"), "x = 1\n".repeat(40_000))
    writeFileSync(join(repo, ".gitattributes"), "*.py filter=evil\n")
    const status = git("status", "--porcelain")
    // a filter the repository names would run a program of the agent's: git is kept from starting it
    const marker = join(dirname(repo), `ran-${basename(repo)}`)
    git("config", "filter.evil.clean", `touch '${marker}'`)
    const index = statSync(join(repo, ".git/index")).mtimeMs
    const out = tempDir("roguescientist-prov-out-"), into = join(out, "row-3")
    const saved = await saveCode(repo, into, { row: { n: 3 } })
    expect(existsSync(marker)).toBe(false); expect(statSync(join(repo, ".git/index")).mtimeMs).toBe(index)
    expect(saved.failed).toBeUndefined()
    expect(saved).toMatchObject({ dir: into, git: { head, branch: "main", changed: 1, added: 3 }, files: 2, left: 1 })
    expect(readFileSync(join(into, "diff.patch"), "utf8")).toContain("-lr = 0.1\n+lr = 0.03")
    expect(readFileSync(join(into, "status.txt"), "utf8")).toContain(" M train.py\n")
    expect(readFileSync(join(into, "files/sweep.py"), "utf8")).toBe("for lr in (0.1, 0.03): print(lr)\n"); expect(existsSync(join(into, "files/tools/prep.sh"))).toBe(true)
    expect(existsSync(join(into, "files/big.py"))).toBe(false); expect(existsSync(join(into, "files/notes.txt"))).toBe(false)
    const snap = JSON.parse(readFileSync(join(into, "snapshot.json"), "utf8"))
    expect(snap).toMatchObject({ directory: repo, row: { n: 3 }, git: { head, branch: "main", changed: 1, added: 3, status: "status.txt", diff: "diff.patch" }, left: [{ path: "big.py", why: "larger than 200 KB" }] })
    // nothing in the repository changed
    expect(git("-c", "filter.evil.clean=", "status", "--porcelain")).toBe(status); expect(git("rev-parse", "HEAD").trim()).toBe(head); expect(git("stash", "list")).toBe("")
    // the same code once more: only a pointer to the folder that has it
    const again = await saveCode(repo, join(out, "row-4"), { before: saved })
    expect(again.same).toBe("row-3"); expect(readdirSync(join(out, "row-4"))).toEqual(["snapshot.json"])
    expect(existsSync(marker)).toBe(false)
  })

  test("outside git, the code files changed in the last hour", async () => {
    const dir = tempDir("roguescientist-prov-plain-")
    writeFileSync(join(dir, "train.py"), "print(1)\n")
    writeFileSync(join(dir, "old.py"), "print(0)\n"); const past = (Date.now() - 2 * 3_600_000) / 1000; utimesSync(join(dir, "old.py"), past, past)
    mkdirSync(join(dir, "node_modules/x"), { recursive: true }); writeFileSync(join(dir, "node_modules/x/index.js"), "x")
    mkdirSync(join(dir, ".cache")); writeFileSync(join(dir, ".cache/y.py"), "y")
    mkdirSync(join(dir, "src")); writeFileSync(join(dir, "src/model.ts"), "export {}\n"); writeFileSync(join(dir, "results.csv"), "a,b\n")
    // named like code: a link to a file elsewhere, a link to a folder elsewhere, and a pipe that would never be read to its end
    const elsewhere = tempDir("roguescientist-prov-elsewhere-"); writeFileSync(join(elsewhere, "secret.py"), "token = 1\n")
    symlinkSync(join(elsewhere, "secret.py"), join(dir, "link.py")); symlinkSync(elsewhere, join(dir, "linked"))
    expect(Bun.spawnSync(["mkfifo", join(dir, "pipe.py")]).exitCode).toBe(0)
    // Rogue Scientist's own home inside the directory is not the experiment's code
    process.env.ROGUESCIENTIST_HOME = join(dir, "roguescientist-home"); mkdirSync(join(dir, "roguescientist-home")); writeFileSync(join(dir, "roguescientist-home/config.yaml"), "theme: nord\n")
    const into = join(tempDir("roguescientist-prov-out-"), "row-1")
    const saved = await saveCode(dir, into)
    expect(saved.git).toBeUndefined(); expect(saved).toMatchObject({ files: 2, left: 0 })
    expect(readdirSync(join(into, "files")).sort()).toEqual(["src", "train.py"]); expect(existsSync(join(into, "files/src/model.ts"))).toBe(true)
    expect(existsSync(join(into, "status.txt"))).toBe(false)
  })
  test("a program keeps its place before the results written after it", async () => {
    // a sweep's results are JSON, newer than the script that made them, and more than the limits hold (Experiment 032)
    const dir = tempDir("roguescientist-prov-sweep-")
    writeFileSync(join(dir, "train.py"), "print(1)\n"); const past = (Date.now() - 600_000) / 1000; utimesSync(join(dir, "train.py"), past, past)
    mkdirSync(join(dir, "runs")); for (let k = 0; k < 405; k++) writeFileSync(join(dir, `runs/sweep-${k}.json`), `{"k": ${k}}\n`)
    const into = join(tempDir("roguescientist-prov-out-"), "row-1")
    const saved = await saveCode(dir, into)
    expect(existsSync(join(into, "files/train.py"))).toBe(true)
    expect(saved).toMatchObject({ files: 400, left: 6 })
  })
  test("what the attempt wrote is saved beside its code, for the newest bests", async () => {
    const dir = tempDir("roguescientist-prov-results-"), out = tempDir("roguescientist-prov-out-")
    writeFileSync(join(dir, "solve.py"), "print(1)\n"); writeFileSync(join(dir, SCORE_FILE), '{"score": 1}\n'); writeFileSync(join(dir, "run.log"), "step 1\n")
    writeFileSync(join(dir, "best.csv"), "x,y\n".repeat(300_000)) // larger than a code file may be
    mkdirSync(join(dir, "out")); writeFileSync(join(dir, "out/model.bin"), Buffer.alloc(2048, 7))
    writeFileSync(join(dir, "baseline.csv"), "old\n"); const past = (Date.now() - 2 * 3_600_000) / 1000; utimesSync(join(dir, "baseline.csv"), past, past)
    // a link to a file elsewhere is not followed, and a hidden folder is not searched
    const elsewhere = tempDir("roguescientist-prov-elsewhere-"); writeFileSync(join(elsewhere, "secret.csv"), "token\n"); symlinkSync(join(elsewhere, "secret.csv"), join(dir, "link.csv"))
    mkdirSync(join(dir, ".cache")); writeFileSync(join(dir, ".cache/blob.bin"), "x")
    const saved = await saveResults(dir, join(out, "row-1"))
    expect(saved).toEqual({ files: 2, bytes: 1_200_000 + 2048, left: 0 })
    expect(readdirSync(join(out, "row-1/results")).sort()).toEqual(["best.csv", "out"])
    expect(readFileSync(join(out, "row-1/results/best.csv"), "utf8")).toBe(readFileSync(join(dir, "best.csv"), "utf8"))
    expect(readFileSync(join(out, "row-1/results/out/model.bin")).equals(Buffer.alloc(2048, 7))).toBe(true)
    expect(JSON.parse(readFileSync(join(out, "row-1/results.json"), "utf8"))).toMatchObject({ directory: dir, files: expect.arrayContaining([{ path: "best.csv", bytes: 1_200_000 }, { path: "out/model.bin", bytes: 2048 }]), left: [] })
    // the answer is written over, as an agent does: each best keeps its own, and only the newest keep theirs
    for (let n = 2; n <= RESULT_LIMITS.keep + 2; n++) {
      writeFileSync(join(dir, "best.csv"), `answer ${n}\n`)
      await new Promise(r => setTimeout(r, 15))
      expect((await saveResults(dir, join(out, `row-${n}`))).files).toBe(2)
    }
    const last = RESULT_LIMITS.keep + 2
    expect(readFileSync(join(out, `row-${last}/results/best.csv`), "utf8")).toBe(`answer ${last}\n`); expect(readFileSync(join(out, `row-${last - 1}/results/best.csv`), "utf8")).toBe(`answer ${last - 1}\n`)
    expect(existsSync(join(out, "row-1/results"))).toBe(false); expect(existsSync(join(out, "row-2/results"))).toBe(false); expect(existsSync(join(out, "row-3/results"))).toBe(true)
    expect(readFileSync(join(out, "row-1/results-removed.txt"), "utf8")).toContain("were removed when 3 later bests had theirs saved"); expect(existsSync(join(out, "row-1/results.json"))).toBe(true)
    // nothing that is not code: nothing is written
    const bare = tempDir("roguescientist-prov-bare-"); writeFileSync(join(bare, "solve.py"), "print(1)\n")
    expect(await saveResults(bare, join(out, "bare/row-1"))).toEqual({ files: 0, bytes: 0, left: 0 }); expect(existsSync(join(out, "bare"))).toBe(false)
  })
})

describe("what is said", () => {
  const w = W("c1", 14)
  const b: Best = { n: 37, first: 37, hash: "h", score: 2.1818, goal: "min", name: "val_loss", tried: 37, prev: { n: 30, score: 2.1923 }, by: [w], folder: "row-37", text: "" }
  const code: CodeSaved = { dir: "/lab/results/x/row-37", at: 0, git: { head: "3f2a1c9d0e", changed: 2, added: 1 }, files: 1, bytes: 10, left: 0 }
  test("a new best in one row, for the conversation: its figures, and whether its code is saved", () => {
    const { bestInShort } = require("../src/board/provenance-text") as typeof import("../src/board/provenance-text")
    expect(bestInShort(bestNotice(b, code, "c1", 14))).toBe("New best 2.1818 · was 2.1923 · row 37 · code saved")
    expect(bestInShort(bestNotice({ ...b, prev: undefined, tried: 1 }, undefined, "c1", 14))).toBe("New best 2.1818 · the first attempt · row 37 · code not saved")
    expect(bestInShort("The score is still unverified.")).toBeUndefined()
    // a result from outside that is held here is the best like any other, and the note says where it is from
    const brought = bestNotice({ ...b, outside: "a public file" }, code, "c1", 14)
    expect(brought).toEndWith(" It is a result from outside: a public file."); expect(brought).toStartWith("New best: row 37 of ")
    expect(bestInShort(brought)).toBe("New best 2.1818 · from outside · was 2.1923 · row 37 · code saved")
    expect(bestNotice({ ...b, outside: "" }, code, "c1", 14)).toEndWith(" It is a result from outside.")
  })
  test("a best within the noise of the measure is said as that, and is no new best in the conversation", () => {
    const { bestInShort, withinInShort } = require("../src/board/provenance-text") as typeof import("../src/board/provenance-text")
    const near: Best = { ...b, score: 0.8427095, goal: "max", name: "AUC", prev: { n: 30, score: 0.8427 }, within: { noise: 0.0004, n: 12, score: 0.8425 } }
    const said = bestNotice(near, code, "c1", 14)
    expect(said).toBe(`Best within the noise, not counted as a gain: row 37 of roguescientist-score.jsonl, AUC 0.8427095 (higher is better; the last best beyond the noise was 0.8425, row 12, and the noise this row is read against is 0.0004). Written in this turn; the code it ran is saved: git 3f2a1c9 with 2 changed files and 1 new file, in ${tildify("/lab/results/x/row-37")}.`)
    expect(bestInShort(said)).toBeUndefined()
    expect(withinInShort(said)).toBe("Within the noise 0.8427095 · last gain 0.8425 · row 37 · code saved")
    expect(withinInShort(bestNotice(b, code, "c1", 14))).toBeUndefined()
    expect(said).not.toContain("—")
  })
  test("a new best, in each conversation that hears it", () => {
    expect(bestNotice(b, code, "c1", 14)).toBe("New best: row 37 of roguescientist-score.jsonl, val_loss 2.1818 (lower is better; it was 2.1923, row 30). Written in this turn; the code it ran is saved: git 3f2a1c9 with 2 changed files and 1 new file, in /lab/results/x/row-37.")
    expect(bestNotice(b, code, "c1", 15)).toContain(". Written in turn 14 of this conversation;")
    // in the conversation that asked for the helper that wrote it, and in another one at work in the directory
    const helper: Best = { ...b, by: [{ ...w, id: "h1", title: "Try warmup", lead: { id: "c1", title: "Tune the learning rate" } }] }
    expect(bestNotice(helper, code, "c1")).toContain(". Written by its helper 'Try warmup' (Codex);")
    expect(bestNotice(b, code, "c9")).toContain(". Written by Codex in 'Tune the learning rate';")
    expect(bestNotice({ ...b, by: [w, W("c2", 3, "Sweep batch size", "Claude Code")] }, code, "c1")).toContain(". Written while this conversation and 'Sweep batch size' (Claude Code) were working here;")
    // outside git, the same code as an earlier best, nothing to save, saving failed, files left out
    expect(bestNotice(b, { ...code, git: undefined, files: 3 }, "c1", 14)).toContain("; the code it ran is saved: 3 code files changed in the last hour, in /lab/results/x/row-37.")
    expect(bestNotice(b, { ...code, same: "row-30" }, "c1", 14)).toContain("; the code it ran is saved: git 3f2a1c9 with 2 changed files and 1 new file, the same as for row 30, in /lab/results/x/row-30.")
    expect(bestNotice({ ...b, prev: undefined, earlier: 2 }, code, "c1", 14)).toContain("(lower is better; no attempt before it counted).")
    expect(bestNotice({ ...b, prev: undefined, tried: 1, name: undefined, goal: "max" }, { ...code, git: undefined, files: 0 }, "c1", 14)).toBe("New best: row 37 of roguescientist-score.jsonl, score 2.1818 (higher is better; the first attempt). Written in this turn; no code file here changed in the last hour, so no code was saved.")
    expect(bestNotice(b, { ...code, failed: "git status failed: not a repository." }, "c1", 14)).toContain("; its code could not be saved: git status failed: not a repository.")
    expect(bestNotice(b, { ...code, left: 2 }, "c1", 14).endsWith(" 2 files were left out: larger than 200 KB, or past 2 MB in all.")).toBe(true)
    expect(bestNotice(b, { ...code, git: { changed: 0, added: 2 } }, "c1", 14)).toContain("saved: git with no commit yet, 2 new files, in")
    // what it wrote, saved beside the code
    const withResults = bestNotice(b, { ...code, results: { files: 2, bytes: 33_105_896, left: 1 } }, "c1", 14)
    expect(withResults.endsWith(", in /lab/results/x/row-37. What it wrote is saved with it: 2 result files, 31.6 MB. 1 result file was left out: results.json in that folder says why.")).toBe(true)
    const { bestInShort } = require("../src/board/provenance-text") as typeof import("../src/board/provenance-text")
    expect(bestInShort(withResults)).toBe("New best 2.1818 · was 2.1923 · row 37 · code and results saved")
    expect(sizeWords(512)).toBe("512 bytes"); expect(sizeWords(57_812)).toBe("56.5 KB"); expect(sizeWords(300 * 1024 * 1024)).toBe("300 MB")
  })
  test("row numbers as a person reads them, and no dash in any text", () => {
    expect(rowsText([7, 1, 2, 3, 5, 8])).toBe("1 to 3, 5, 7 and 8"); expect(rowsText([4])).toBe("4"); expect(rowsText([2, 1])).toBe("1 and 2")
    const cut: Cut = { was: 3, now: 1, gone: [{ n: 1, text: "not json at all" }], moved: [[3, 1]], file: "/x/rewritten.jsonl", missing: false }
    for (const text of [bestNotice(b, code, "c1", 14), cutText(cut, true), cutText({ ...cut, to: "roguescientist-score-a.jsonl" }, false), cutNotice({ ...cut, to: "roguescientist-score-a.jsonl" })]) expect(text).not.toContain("—")
  })
})

/**
 * Whose a row is, where a path name was used twice (case B of the review of 2026-12-16). The plateau message asked
 * the ledger who was writing when a row came (rowWriters); `roguescientist paths`, `roguescientist path NAME` and
 * `roguescientist lines` went by the name in the row, so a path that wrote 0.61 was said to have the 0.99 of an
 * earlier path of its name.
 */
describe("the commands say a path's rows by who wrote them", () => {
  const cli = async (cwd: string, ...args: string[]) => {
    const p = Bun.spawn([join(import.meta.dir, "..", "bin", "roguescientist"), ...args], { cwd, env: { ...process.env, ROGUESCIENTIST_HOME: home, ROGUESCIENTIST_SESSION_ID: "lead" }, stdout: "pipe", stderr: "pipe" })
    const [out, err, exit] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited])
    return { out, err, exit }
  }
  const acc = (score: number, more: Record<string, unknown> = {}) => JSON.stringify({ name: "accuracy", goal: "max", score, path: "weights", ...more }) + "\n"
  /** A lead with an earlier path and a current one of the same name, and another lead in the folder with a path of that name too. */
  const reused = (cwd: string, goalSince: number) => {
    const store = new Store(join(home, "roguescientist.db"))
    try {
      const session = (id: string, more: Record<string, unknown> = {}) => store.saveSession({ id, title: id, provider: "sim", cwd, origin: "roguescientist", status: "idle", createdAt: t0, updatedAt: t0, ...more } as never)
      session("lead", { space: "laboratory" }); session("other", { space: "laboratory", createdAt: t0 + 1 })
      const path = (id: string, lead: string, at: number, status = "idle") => {
        session(id, { parentId: lead, title: "↳ weights · a task", status, createdAt: at, updatedAt: at + 60_000 })
        setShare(store, id, { lead, path: "weights", machines: [{ id: "local" }], at })
        store.set(pathTimeKey(id), { started: at })
      }
      path("old", "lead", goalSince - 3_600_000); path("cur", "lead", goalSince + 60_000, "working"); path("theirs", "other", goalSince + 90_000)
      store.set("kept:lead", { since: goalSince, until: goalSince + 86_400_000, asked: 1, objective: "a new study" })
    } finally { store.close() }
  }
  test("a reused name: the current path has its own row, an earlier path keeps its own, and a row nobody can place is said as that", async () => {
    const cwd = tempDir("roguescientist-prov-paths-"), file = join(cwd, SCORE_FILE), since = Date.now() - 10 * 60_000
    reused(cwd, since)
    writeFileSync(file, acc(0.99, { note: "the earlier study" }))
    record(cwd, { now: since - 3_000_000, by: () => [W("lead", 1), W("old", 1)] })
    appendFileSync(file, acc(0.61, { note: "the new one" }))
    record(cwd, { now: since + 120_000, by: () => [W("lead", 2), W("cur", 1)] })
    appendFileSync(file, acc(0.7, { note: "the other lead's" }))
    record(cwd, { now: since + 130_000, by: () => [W("theirs", 1)] })
    // a row that came while two of the name were writing is nobody's to claim
    appendFileSync(file, acc(0.95, { note: "whose?" }))
    record(cwd, { now: since + 140_000, by: () => [W("cur", 2), W("theirs", 2)] })
    const json = JSON.parse((await cli(cwd, "paths", "--json")).out).paths as Array<{ sessionId: string; rows: number; best?: number; unsure?: number }>
    expect(json.find(p => p.sessionId === "cur")).toMatchObject({ rows: 1, best: 0.61, unsure: 1 })
    expect(json.find(p => p.sessionId === "old")).toMatchObject({ rows: 1, best: 0.99 }); expect(json.find(p => p.sessionId === "old")!.unsure).toBeUndefined()
    const plain = (await cli(cwd, "paths", "all")).out.split("\n")
    const now = plain.find(l => l.includes("at work for"))!, earlier = plain.find(l => l.includes("not at work since"))!
    expect(now).toContain("1 row of its own in the score file, 1 with a score, the best of them 0.61; 1 more carries its name and cannot be told from another path's of that name.")
    expect(now).not.toContain("0.99"); expect(now).not.toContain("before this goal began")
    // the earlier result stays there to read, said as of before the goal that is open now
    expect(earlier).toStartWith("- weights, started before this goal began: "); expect(earlier).toContain("the best of them 0.99")
    // the name alone means the path at work
    const one = (await cli(cwd, "path", "weights")).out
    expect(one).toContain("the best of them 0.61"); expect(one).not.toContain("0.99")
    // in the lines of work a name is one path: its attempts are those of both, each once, and never the row
    // another lead's path of that name is known to have written
    const lines = JSON.parse((await cli(cwd, "lines", "--json")).out) as { paths: Array<{ name: string; rows: number }>; lines: Array<{ own?: { best: number } }>; rows: number }
    expect(lines.paths.map(p => [p.name, p.rows])).toEqual([["weights", 3]]); expect(lines.rows).toBe(3)
    expect(lines.lines[0]!.own!.best).toBe(0.99)
  }, 60_000)
  test("with no ledger a reused name has no row said as its own, and a name used once keeps its rows", async () => {
    const cwd = tempDir("roguescientist-prov-bare-"), file = join(cwd, SCORE_FILE), since = Date.now() - 10 * 60_000
    reused(cwd, since)
    writeFileSync(file, acc(0.99) + acc(0.61) + acc(0.5, { path: "solo" }))
    const store = new Store(join(home, "roguescientist.db"))
    try {
      store.saveSession({ id: "solo", title: "↳ solo · a task", provider: "sim", cwd, origin: "roguescientist", status: "working", parentId: "lead", createdAt: since + 1, updatedAt: since + 1 } as never)
      setShare(store, "solo", { lead: "lead", path: "solo", machines: [{ id: "local" }], at: since + 1 })
    } finally { store.close() }
    const json = JSON.parse((await cli(cwd, "paths", "--json")).out).paths as Array<{ sessionId: string; rows: number; best?: number; unsure?: number }>
    const cur = json.find(p => p.sessionId === "cur")!
    expect([cur.rows, cur.best, cur.unsure]).toEqual([0, undefined, 2])
    expect(json.find(p => p.sessionId === "solo")).toMatchObject({ rows: 1, best: 0.5 })
    const plain = (await cli(cwd, "paths", "all")).out
    expect(plain).toContain("2 rows carry its name, and whether they are its own or another path's of that name cannot be told.")
    expect(plain).not.toContain("the best of them 0.99"); expect(plain).not.toContain("No row of its own is in the score file. No report yet.\n- weights")
  }, 60_000)
})
