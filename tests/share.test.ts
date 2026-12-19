import { afterEach, beforeEach, expect, test } from "bun:test"
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Store } from "../src/store/db"
import { busyBySession } from "../src/compute/now"
import { computeLeft, idleSaid, modelsLeft, standFacts, waitsNow, exploringSaid } from "../src/collab/left"
import { pathTimeKey } from "../src/collab/reports"
import { MANAGER_TITLE } from "../src/core/name"
import { pathEndedKey, pathOverKey, asksOf, asksToTell, changeAsks, managerOf, parseShare, readsMachines, refusal, setManager, setManagerNone, setShare, shareNews, shareOf, sharesOf, standsNow, sharesNow, sharesNowLines, shareText, shareWritten, standing, unusedLine, type PathOver, type Share } from "../src/compute/share"

let dir: string, project: string, home: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "roguescientist-share-")); project = join(dir, "project"); home = join(dir, "home"); mkdirSync(project); mkdirSync(home) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

async function roguescientist(as: string | undefined, ...args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, ROGUESCIENTIST_HOME: home }
  if (as) env.ROGUESCIENTIST_SESSION_ID = as; else delete env.ROGUESCIENTIST_SESSION_ID
  const cli = Bun.spawn([join(import.meta.dir, "..", "bin", "roguescientist"), ...args], { cwd: project, env, stdout: "pipe", stderr: "pipe" })
  const [out, err, exit] = await Promise.all([new Response(cli.stdout).text(), new Response(cli.stderr).text(), cli.exited])
  return { out, err, exit }
}
const command = (as: string | undefined, ...args: string[]) => roguescientist(as, "compute", ...args)
const session = (id: string, more: Record<string, unknown> = {}) => ({ id, title: id, provider: "sim", cwd: project, origin: "roguescientist", status: "working", createdAt: Date.now(), updatedAt: Date.now(), ...more }) as any

test("a share is read as an agent writes it, and said back in words", () => {
  expect(parseShare("local:6 kaggle")).toEqual({ machines: [{ id: "local", cores: 6 }, { id: "kaggle" }] })
  expect(parseShare("Mac, Colab; hf")).toEqual({ machines: [{ id: "local" }, { id: "colab" }, { id: "hf" }] })
  expect(parseShare("none")).toEqual({ machines: [] })
  for (const bad of [undefined, "", "  ", "moon", "kaggle:4", "local:0", "local local", "local:6 none"]) expect(parseShare(bad)).toHaveProperty("error")
  const { machines } = parseShare("local:6 kaggle") as { machines: Share["machines"] }
  expect(shareText(machines)).toBe("this computer (6 cores), Kaggle"); expect(shareWritten(machines)).toBe("local:6 kaggle")
  expect(shareText([])).toBe("no machine"); expect(shareWritten([])).toBe("none")
  const share: Share = { lead: "lead", path: "strips", machines, at: 1 }
  expect(refusal(share, "local")).toBeUndefined(); expect(refusal(share, "kaggle")).toBeUndefined()
  // a Colab machine is named by the id it was taken with
  expect(refusal(share, "roguescientist-1234")).toContain('Google Colab is not in the compute this path ("strips") was given: it has this computer (6 cores), Kaggle.')
})

test("the compute manager allots, a path's job runs only inside its share, a path's own sub agent works inside it, and an ask is answered by a new share", async () => {
  const store = new Store(join(home, "roguescientist.db"))
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" })) // between turns: the brief gate looks at a lead in the middle of one
    store.saveSession(session("path", { parentId: "lead", title: "↳ strips · try strips" }))
    store.saveSession(session("nested", { parentId: "path" }))
    setShare(store, "path", { lead: "lead", path: "strips", machines: [{ id: "local", cores: 4 }], at: Date.now() - 1000 })
    expect(standing(store, "lead")).toEqual({ leads: "lead" })
    // the compute manager is a conversation beside the paths, and allots for the one it was started beside
    store.saveSession(session("dean", { parentId: "lead", title: MANAGER_TITLE }))
    expect(standing(store, "dean")).toEqual({})
    // one that leads in the Laboratory reads nothing of machines when it asks how its goal stands, also before its
    // first path and after a stop, when no manager is at work yet: there it read "Standing idle: about 14 of its 15
    // processor cores free" in the turn in which it chose its next paths (a live run, 2026-12-18)
    expect(readsMachines(store, "lead")).toBe(false)
    // one outside the Laboratory has no manager and reads them, and so does one whose manager was given up
    store.saveSession(session("chat", { status: "idle" }))
    expect(readsMachines(store, "chat")).toBe(true)
    setManagerNone(store, "lead", true)
    expect(readsMachines(store, "lead")).toBe(true)
    setManagerNone(store, "lead", false)
    setManager(store, "lead", "dean")
    expect(managerOf(store, "lead")).toBe("dean")
    // with one at work it reads nothing of machines: in a live run the lead read "Standing idle" from roguescientist goal and said it on
    expect(readsMachines(store, "lead")).toBe(false)
    expect(standing(store, "dean")).toEqual({ leads: "lead", manages: true })
    expect(shareOf(store, "nested")).toMatchObject({ owner: "path", share: { path: "strips" } })
    expect(standing(store, "nobody")).toEqual({})
  } finally { store.close() }

  // the path and its own sub agent may use this computer, and nothing else
  expect((await command("path", "mine")).out).toContain('Your compute ("strips")'); expect((await command("nested", "mine")).out).toContain("this computer (4 cores)")
  const outside = await command("nested", "submit", "--runtime", "kaggle", "--", "true")
  expect(outside.exit).not.toBe(0); expect(outside.err).toContain("Kaggle is not in the compute this path"); expect(outside.err).toContain("Nothing was started.")
  // the only machine of a share needs no naming
  const inside = await command("path", "submit", "--json", "--", process.execPath, "-e", "console.log(1)")
  expect(inside.exit).toBe(0); expect(JSON.parse(inside.out).provider).toBe("local")
  // the one that leads names its machine: nothing is chosen for it
  const unnamed = await command("lead", "submit", "--", "true")
  expect(unnamed.exit).not.toBe(0); expect(unnamed.err).toContain("Name the machine with --runtime")
  // outside the Laboratory a job with no machine named still runs here
  expect((await command(undefined, "submit", "--json", "--", process.execPath, "-e", "console.log(1)")).exit).toBe(0)

  // a path does not allot; it asks, and the ask waits for the new share
  expect((await command("path", "allot", "strips", "local", "kaggle")).err).toContain("Compute is allotted by the compute manager of this work")
  expect((await command("dean", "mine")).out).toContain("You manage the compute of this work")
  expect((await command("lead", "mine")).out).toContain("A compute manager, another agent, gives the paths their machines")
  const asking = command("path", "ask", "a GPU for 20 minutes:", "the search is 40 times faster on one", "--seconds", "20")
  await Bun.sleep(1500)
  // the manager reads what was asked and answers it with a share: the one that leads has no part in it
  const seen = await command("dean", "shares")
  expect(seen.out).toContain("strips (at work): has local:4"); expect(seen.out).toContain("not answered: a GPU for 20 minutes: the search is 40 times faster on one")
  // a path may read how every path stands, and may not allot
  expect((await command("path", "shares")).out).toContain("strips (at work): has local:4")
  // for that piece of work and its length, with a word to the path, and with what stands given on this computer after it, as a fact
  const gave = (await command("dean", "allot", "strips", "local:8", "kaggle", "--minutes", "20", "--say", "Kaggle for the long runs")).out
  expect(gave).toMatch(/^"strips" may now use: this computer \(8 cores\), Kaggle, until \d\d:\d\d\.\nThis computer has \d+ cores: 8 are given to the 1 path at work/)
  const answered = await asking
  expect(answered.exit).toBe(0); expect(answered.out).toMatch(/^You were given: this computer \(8 cores\), Kaggle, until \d\d:\d\d\. Written as: local:8 kaggle\. The compute manager says: Kaggle for the long runs\. On Kaggle: Each job there has a machine of 4 processor cores to itself, and Kaggle runs at most 5 jobs on processors at once: more are refused \("Maximum batch CPU session count of 5 reached"\)\. Several runs can share one job's 4 cores\. Start this work as jobs/)
  // and it is told to start that work as jobs: a path given 12 cores ran 12 programs in its own shell, was listed as
  // running no job, and lost 6 of them to the next path that asked (a live run, 2026-12-18)
  expect(answered.out).toEndWith("Start this work as jobs (roguescientist compute batch, or submit): what you start in your own shell is not tracked as a Compute job, and machines with no jobs running look idle to the next path that asks.\n")
  // the path that was answered has heard it; a change it did not ask for is said with its next command, once
  expect((await command("path", "jobs")).err).not.toContain("changed this path's compute")
  await command("lead", "allot", "strips", "kaggle")
  expect((await command("path", "jobs")).err).toContain("This path's compute was changed: it is now Kaggle. Written as: kaggle.")
  expect((await command("path", "jobs")).err).not.toContain("changed this path's compute")
  expect((await command("path", "mine")).out).toContain("Kaggle. Written as: kaggle.")
  // what the paths beside it logged since its last command is said with its next one, once; its own rows are not
  const score = join(project, "roguescientist-score.jsonl")
  writeFileSync(score, '{"score":28.9,"goal":"min","note":"baseline"}\n')
  expect((await command("path", "jobs")).err).not.toContain("added to roguescientist-score.jsonl")
  appendFileSync(score, '{"score":24.1,"path":"frames","note":"nested frames"}\n{"score":25,"path":"strips","note":"my own"}\n{"score":23.5,"note":"public layouts"}\n')
  const heard = (await command("path", "jobs")).err
  expect(heard).toContain('Since your last compute command, 2 attempts were added to roguescientist-score.jsonl by others. The best new one of each: path "frames": 24.1 (nested frames); the agent that leads: 23.5 (public layouts). The best of all attempts is 23.5.')
  expect((await command("path", "jobs")).err).not.toContain("added to roguescientist-score.jsonl")
  expect((await command("lead", "allot", "nowhere", "local")).err).toContain('No path named "nowhere"')
  expect((await command("lead", "allot", "strips", "moon")).err).toContain('"moon" names no machine')
  const after = new Store(join(home, "roguescientist.db"))
  try { expect(asksOf(after, "lead")).toMatchObject([{ path: "strips", from: "path", answeredAt: expect.any(Number) }]) } finally { after.close() }
}, 60_000)

test("machines are given to work that is ready: a path holds none until it asks, what it is given is free again when its time is over, and an ask the manager changes nothing for is answered", async () => {
  // In the first run with a manager each path got a share ten seconds after it started, from the words of its task,
  // held it with nothing running two thirds of the time, and no path asked for 97 minutes (Santa, 2026-12-18).
  const at = Date.now()
  const store = new Store(join(home, "roguescientist.db"))
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("dean", { parentId: "lead", title: MANAGER_TITLE }))
    setManager(store, "lead", "dean")
    store.saveSession(session("fresh", { parentId: "lead", title: "↳ bands · try bands" }))
    store.saveSession(session("spent", { parentId: "lead", title: "↳ strips · try strips" }))
    setShare(store, "fresh", { lead: "lead", path: "bands", machines: [], at })
    // given for a piece of work of ten minutes, eleven minutes ago
    setShare(store, "spent", { lead: "lead", path: "strips", machines: [{ id: "local", cores: 6 }], at: at - 11 * 60_000, changedAt: at - 11 * 60_000, until: at - 60_000 })
    expect(standsNow({ lead: "lead", path: "p", machines: [{ id: "local", cores: 6 }], at, until: at + 1 }, at)).toMatchObject({ machines: [{ id: "local", cores: 6 }] })
    expect(standsNow({ lead: "lead", path: "p", machines: [{ id: "local", cores: 6 }], at, until: at }, at)).toMatchObject({ machines: [], freedAt: at })
    expect(shareOf(store, "spent")?.share).toMatchObject({ machines: [], freedAt: at - 60_000 })
    expect(sharesOf(store, "lead").map(x => [x.share.path, x.share.machines.length])).toEqual([["bands", 0], ["strips", 0]])
  } finally { store.close() }
  // no machine at the start: a job is not started, and the path is told to say what it has ready
  const early = await command("fresh", "submit", "--", "true")
  expect(early.exit).not.toBe(0)
  expect(early.err).toContain('This path ("bands") holds no machine yet. Say what you have ready to run and for about how long, and the compute manager answers in seconds: roguescientist compute ask "what runs, how many at the same time, for about how long". Nothing was started.')
  expect((await command("fresh", "mine")).out).toContain('This path ("bands") holds no machine now. When you have something ready to run, say what: roguescientist compute ask')
  // its time is over: the machines are free again by themselves, and the next piece of work is asked for
  const late = await command("spent", "submit", "--", "true")
  expect(late.exit).not.toBe(0); expect(late.err).toMatch(/^The machines this path \("strips"\) was given for its last piece of work were free again at \d\d:\d\d\. Say what you have ready to run/m)
  expect((await command("spent", "mine")).out).toMatch(/holds no machine now: those of its last piece of work were free again at \d\d:\d\d\./)
  expect((await command("dean", "shares")).out).toContain("strips (at work): has none; runs now no job")
  // given again for the next piece, it holds them until then, and the manager reads until when
  expect((await command("dean", "allot", "strips", "local:4", "--minutes", "30")).out).toMatch(/until \d\d:\d\d\./)
  expect((await command("dean", "shares")).out).toMatch(/strips \(at work\): has local:4 until \d\d:\d\d; runs now no job/)
  expect((await command("spent", "mine")).out).toMatch(/this computer \(4 cores\), until \d\d:\d\d\. Written as: local:4\./)
  expect((await command("spent", "submit", "--json", "--", process.execPath, "-e", "console.log(1)")).exit).toBe(0)
  // an ask whose turn ended with no share set is answered with that (collab/manager.ts): the path does not wait it out
  const asking = command("fresh", "ask", "one short check, 2 minutes", "--seconds", "30")
  await Bun.sleep(1500)
  const again = new Store(join(home, "roguescientist.db"))
  try { changeAsks(again, "lead", asks => asks.map(a => a.from === "fresh" ? { ...a, answeredAt: Date.now() } : a)) } finally { again.close() }
  const nothing = await asking
  expect(nothing.exit).toBe(0); expect(nothing.out).toBe("The compute manager changed nothing: you have no machine.\n")
  // an answer to an ask is marked as that, and so is the same answer given again: in a live run the manager ran one
  // answer twice, four seconds apart, and the path was told the second as a change it had not asked for
  const asked = command("fresh", "ask", "6 runs, 3 minutes", "--seconds", "30")
  await Bun.sleep(1500)
  await command("dean", "allot", "bands", "local:6", "--minutes", "3")
  await asked
  await command("dean", "allot", "bands", "local:6", "--minutes", "3")
  const read = new Store(join(home, "roguescientist.db"))
  try {
    const held = shareOf(read, "fresh")!.share
    expect(held).toMatchObject({ machines: [{ id: "local", cores: 6 }], asked: true })
    expect(shareNews(read, "lead", "fresh", held)).toBeUndefined()
  } finally { read.close() }
  // and a change the path did not ask for is news for it
  await command("dean", "allot", "bands", "local:2", "--minutes", "3")
  const after = new Store(join(home, "roguescientist.db"))
  try { const held = shareOf(after, "fresh")!.share; expect(held.asked).toBe(false); expect(shareNews(after, "lead", "fresh", held)?.text).toContain("and not on an ask of yours: it now has this computer (2 cores)") } finally { after.close() }
  // and one that is given nothing reads that as its answer
  const refused = command("fresh", "ask", "8 runs, an hour", "--seconds", "30")
  await Bun.sleep(1500)
  await command("dean", "allot", "bands", "none")
  expect((await refused).out).toStartWith("You were given no machine for this now: what there is, is in use.")
}, 60_000)

test("asks are told for paths at work, the newest of each path for the ones before it, and a path that has ended is given nothing", async () => {
  // a live run: an ask a path left open an hour and a half before it was stopped was told after a restart, and the
  // manager gave Kaggle for 50 minutes to a path that ran nothing; two paths whose asks waited had asked five times
  const at = Date.now()
  const store = new Store(join(home, "roguescientist.db"))
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("dean", { parentId: "lead", title: MANAGER_TITLE }))
    setManager(store, "lead", "dean")
    store.saveSession(session("hub", { parentId: "lead", title: "↳ hub · swap hubs" }))
    store.saveSession(session("build", { parentId: "lead", title: "↳ build · pool search", status: "idle" }))
    setShare(store, "hub", { lead: "lead", path: "hub", machines: [], at })
    setShare(store, "build", { lead: "lead", path: "build", machines: [{ id: "local", cores: 6 }], at: at - 90 * 60_000 })
    changeAsks(store, "lead", () => [
      { id: "b1", from: "build", path: "build", text: "6 cores for the pool search, about 50 minutes", at: at - 90 * 60_000 },
      { id: "h1", from: "hub", path: "hub", text: "12 processes at once, about 10 minutes", at: at - 8 * 60_000 },
      { id: "h2", from: "hub", path: "hub", text: "8 at a time is fine, about 10 minutes", at: at - 5 * 60_000 },
      { id: "h0", from: "hub", path: "hub", text: "told to a manager of this process", at: at - 9 * 60_000, toldAt: at + 1 },
    ])
    expect(asksToTell(store, "lead", at)).toEqual({ asks: [expect.objectContaining({ id: "h2" })], ids: ["h1", "h2"], closed: ["b1"] })
    changeAsks(store, "lead", asks => asks.map(a => a.id === "b1" ? { ...a, closedAt: at } : a))
    expect(asksToTell(store, "lead", at).closed).toEqual([])
  } finally { store.close() }
  // a closed ask waits for nothing
  expect((await command("dean", "shares")).out).not.toContain("pool search")
  // a path that has ended is given no machine, and what it holds may be taken back
  const refused = await command("dean", "allot", "build", "kaggle", "--minutes", "50")
  expect(refused.exit).not.toBe(0)
  expect(refused.err).toContain('"build" is not at work: it has ended, and runs nothing. A path that has work ready asks for it. Nothing was given.')
  expect((await command("dean", "allot", "build", "none")).exit).toBe(0)
  const read = new Store(join(home, "roguescientist.db"))
  try { expect(shareOf(read, "build")!.share.machines).toEqual([]) } finally { read.close() }
})

test("a path at work hears at once what concerns its machines: a change it did not ask for, and the end of the time they were given for, each once", () => {
  const store = new Store(join(home, "roguescientist.db"))
  try {
    const at = new Date(2026, 11, 18, 17, 55, 13).getTime()
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("cut", { parentId: "lead", title: "↳ register-bound · q" }))
    store.saveSession(session("asked", { parentId: "lead", title: "↳ near-cap · q" }))
    // in one turn the manager cut one path to answer another's ask: only the one that did not ask is told
    setShare(store, "cut", { lead: "lead", path: "register-bound", machines: [{ id: "local", cores: 6 }], at, changedAt: at, until: at + 12 * 60_000 })
    setShare(store, "asked", { lead: "lead", path: "near-cap", machines: [{ id: "local", cores: 6 }], at, changedAt: at, until: at + 15 * 60_000 })
    changeAsks(store, "lead", () => [{ id: "a1", from: "asked", path: "near-cap", text: "6 runs, 15 min", at: at - 6000, answeredAt: at }])
    // read as stored: shareOf reads it at the real time, and from 18:07 that day the time it was given for was over
    const stored = (id: string) => store.get<Share>(`compute:share:${id}`, null as unknown as Share)
    const cut = shareNews(store, "lead", "cut", stored("cut"), at + 1000)!
    expect(cut.text).toBe('The compute manager changed this path\'s machines at 17:55, and not on an ask of yours: it now has this computer (6 cores) until 18:07. Run no more than that from now on, also in your own shell, outside Compute jobs. roguescientist compute ask "what runs, how many at the same time, for about how long" asks for other or more. This needs no answer, and your reports leave it out.')
    expect(shareNews(store, "lead", "asked", stored("asked"), at + 1000)).toBeUndefined()
    cut.told()
    expect(shareNews(store, "lead", "cut", stored("cut"), at + 2000)).toBeUndefined()
    // and the end of its time, once: what it held is said, and that its jobs go on
    const over = standsNow(store.get("compute:share:cut", null as unknown as Share), at + 13 * 60_000)
    expect(over).toMatchObject({ machines: [], freedAt: at + 12 * 60_000, freed: [{ id: "local", cores: 6 }] })
    const freed = shareNews(store, "lead", "cut", over, at + 13 * 60_000)!
    expect(freed.text).toStartWith("The machines this path was given for its last piece of work (local:6) were free again at 18:07, the time they were given for. It holds none now. Jobs that still run go on to their end.")
    // a path that had nothing ready answered it with a report that it needed no machine (live run, 2026-12-18)
    expect(freed.text).toEndWith("With nothing ready to run, this needs no answer.")
    freed.told()
    expect(shareNews(store, "lead", "cut", over, at + 14 * 60_000)).toBeUndefined()
    // what is read is never written back: setShare keeps no freed machines
    setShare(store, "cut", over)
    expect(store.get<Record<string, unknown>>("compute:share:cut", {})).not.toHaveProperty("freed")
  } finally { store.close() }
})

test("the standing says what the programs of each path keep busy, measured, also those of its own shell, and counts the paths that ended", () => {
  // read from the process table: a program carries the id of its conversation, and a job's program its job's id too
  const table = [
    "1180.0 ./anneal_rl in/a.txt out/a.tsv 45 ROGUESCIENTIST_SESSION_ID=cut HOME=/x",
    "  99.5 ./sa in/b.txt ROGUESCIENTIST_JOB_ID=job-1 ROGUESCIENTIST_SESSION_ID=job",
    "   2.0 sh -c ./sa ROGUESCIENTIST_SESSION_ID=job",
    "  50.0 /usr/local/bin/claude --print ROGUESCIENTIST_SESSION_ID=cut",
    "  20.0 /x/bin/roguescientist compute shares ROGUESCIENTIST_SESSION_ID=cut",
    "  80.0 ./other ROGUESCIENTIST_SESSION_ID=nested",
    "   0.0 sleep 100 ROGUESCIENTIST_SESSION_ID=cut",
    "  70.0 ./mine HOME=/x",
  ].join("\n")
  const busy = busyBySession(table)
  expect(busy.get("cut")).toEqual({ cores: 11.8, programs: 1, outsideCores: 11.8, outside: 1 })
  // macOS shows no environment of its own programs: one is the conversation's of the nearest process above it that
  // shows one, a job's under a job's program or the worker, and nobody's under a command of Rogue Scientist
  const tree = busyBySession([
    "  10     1   5.0 /usr/local/bin/claude --print ROGUESCIENTIST_SESSION_ID=agent HOME=/x",
    "  11    10   0.0 /bin/zsh -c ./run.sh",
    "  12    11  98.0 /usr/bin/yes",
    "  13    11  45.0 /usr/bin/awk -f x.awk",
    "  20    10   3.0 /x/bin/roguescientist compute shares ROGUESCIENTIST_SESSION_ID=agent",
    "  21    20  40.0 /bin/ps -A -E",
    "  22    20  25.0 /x/bun /x/src/cli.ts ROGUESCIENTIST_SESSION_ID=agent",
    "  30     1   1.0 /x/bun /x/src/compute/worker.ts ROGUESCIENTIST_SESSION_ID=agent",
    "  31    30  90.0 /bin/sh -c ./anneal",
    "  35     1   2.0 /x/bun /x/src/main.tsx",
    "  36    35   0.0 /bin/sh -c python3 search.py",
    "  37    36  80.0 /usr/bin/python3 search.py ROGUESCIENTIST_SESSION_ID=built",
    "  40     1  70.0 /usr/bin/yes",
  ].join("\n"))
  expect(tree.get("agent")).toEqual({ cores: 2.33, programs: 3, outsideCores: 1.43, outside: 2 })
  expect(tree.get("built")).toEqual({ cores: 0.8, programs: 1, outsideCores: 0.8, outside: 1 })
  expect(busy.get("job")).toEqual({ cores: 1.015, programs: 2, outsideCores: 0.02, outside: 1 })
  const store = new Store(join(home, "roguescientist.db"))
  try {
    const now = Date.now()
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("cut", { parentId: "lead", title: "↳ register-bound · q", createdAt: now - 16 * 60_000 }))
    store.saveSession(session("nested", { parentId: "cut" }))
    // given when it began, as in the run this was seen in
    setShare(store, "cut", { lead: "lead", path: "register-bound", machines: [{ id: "local", cores: 6 }], at: now - 16 * 60_000 })
    for (const n of ["a", "b", "c", "d", "e"]) { store.saveSession(session(`old-${n}`, { parentId: "lead", status: "idle", title: `↳ old-${n} · q` })); setShare(store, `old-${n}`, { lead: "lead", path: `old-${n}`, machines: [], at: now }) }
    const lines = sharesNowLines(sharesNow(store, "lead", [], [], now, busy), 15)
    // a path running no job is not taken for idle: in a live run the manager gave away 6 of 12 cores that 12 programs used
    expect(lines[0]).toBe("register-bound (at work): has local:6; runs now no job, and has started none in the 16 min since it began; measured now, the programs it started keep 12.6 cores busy, 12.6 of them in 2 programs of its own shell, outside jobs")
    expect(lines).toContain("Ended, and running nothing: 5 paths, the latest old-c, old-d, old-e.")
    // a shell program that only waits is not said as work of its own shell: "3.0 cores busy, 0.0 of them in 1 program of its own shell" (a live run)
    store.saveSession(session("job", { parentId: "lead", title: "↳ annealer · q", createdAt: now - 60_000 }))
    setShare(store, "job", { lead: "lead", path: "annealer", machines: [{ id: "local", cores: 3 }], at: now })
    expect(sharesNowLines(sharesNow(store, "lead", [], [], now, busy), 15).find(l => l.startsWith("annealer"))).toEndWith("; measured now, the programs it started keep 1.0 core busy")
    // what came of its jobs of the last hour, where any failed, with why the latest did: in a live run the manager gave
    // Kaggle sixteen times when none of the five Kaggle jobs had completed, the reasons being the paths' own
    const jobs = [
      { sessionId: "job", machine: "kaggle", status: "failed", createdAt: now - 50 * 60_000, endedAt: now - 40 * 60_000, error: "Command exited with code 2." },
      { sessionId: "job", machine: "kaggle", status: "completed", createdAt: now - 30 * 60_000, endedAt: now - 20 * 60_000 },
      { sessionId: "job", machine: "kaggle", status: "failed", createdAt: now - 15 * 60_000, endedAt: now - 5 * 60_000, error: "Missing or invalid artifact: out (roguescientist compute logs job-3 has what it printed)" },
      { sessionId: "job", machine: "kaggle", status: "failed", createdAt: now - 3 * 60 * 60_000, endedAt: now - 2 * 60 * 60_000, error: "long ago" },
      { sessionId: "job", machine: "local", status: "completed", createdAt: now - 9 * 60_000, endedAt: now - 8 * 60_000 },
    ]
    expect(sharesNowLines(sharesNow(store, "lead", jobs, [], now), 15).find(l => l.startsWith("annealer"))).toEndWith("; 2 of its 3 Kaggle jobs of the last hour failed, the latest: Missing or invalid artifact: out")
    expect(sharesNowLines(sharesNow(store, "lead", jobs.filter(j => j.status !== "failed"), [], now), 15).find(l => l.startsWith("annealer"))).not.toContain("failed")
  } finally { store.close() }
})

test("no job is started for a path after its end, by a command it left running; set going again, it starts jobs as before", async () => {
  // In a run on soil photos (2026-12-16) commands a path had left running went on four hours after its hour, and
  // started twelve jobs on this computer for a path that had ended.
  const ended = new Date(2026, 11, 16, 5, 14).getTime()
  const store = new Store(join(home, "roguescientist.db"))
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("path", { parentId: "lead", title: "↳ strips · try strips", status: "idle" }))
    setShare(store, "path", { lead: "lead", path: "strips", machines: [{ id: "local", cores: 4 }], at: ended - 3_600_000 })
    store.set(pathOverKey("path"), { at: ended, why: "Rogue Scientist ended it after the 60 minutes its task gave it" } satisfies PathOver)
  } finally { store.close() }
  const late = await command("path", "submit", "--json", "--", process.execPath, "-e", "console.log(1)")
  expect(late.exit).not.toBe(0)
  // the hour as the command reads it: the test and the command it starts may read the clock in other zones
  expect(late.err).toMatch(/^This path \("strips"\) ended at \d\d:\d\d: Rogue Scientist ended it after the 60 minutes its task gave it\. Rogue Scientist starts no job for a path after its end\. Nothing was started\.$/m)
  const many = await command("path", "batch", "--name", "late", "--vary", "K=a,b", "--", process.execPath, "-e", "console.log(1)")
  expect(many.exit).not.toBe(0); expect(many.err).toMatch(/This path \("strips"\) ended at \d\d:\d\d: /)
  expect(JSON.parse((await command("lead", "jobs", "--json")).out)).toEqual([])
  // the person wrote to it in its own conversation, and it is at work again: its jobs start inside its share as before
  const again = new Store(join(home, "roguescientist.db"))
  try { again.saveSession(session("path", { parentId: "lead", title: "↳ strips · try strips", status: "working" })) } finally { again.close() }
  const going = await command("path", "submit", "--json", "--", process.execPath, "-e", "console.log(1)")
  expect(going.exit).toBe(0); expect(JSON.parse(going.out).provider).toBe("local")
}, 60_000)

test("a path says the idea it takes up and is shown what the others are on, so that no two run the same experiment", async () => {
  const store = new Store(join(home, "roguescientist.db"))
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("one", { parentId: "lead", title: "↳ strips · explore", model: "gpt-a" }))
    store.saveSession(session("two", { parentId: "lead", title: "↳ frames · explore", model: "opus" }))
    store.saveSession(session("nested", { parentId: "two", title: "↳ an idea of frames" }))
    setShare(store, "one", { lead: "lead", path: "strips", machines: [{ id: "local" }], at: Date.now() })
    setShare(store, "two", { lead: "lead", path: "frames", machines: [{ id: "kaggle" }], at: Date.now() })
  } finally { store.close() }
  expect((await roguescientist("lead", "ideas")).out).toContain("No path has said an idea yet.")
  const first = await roguescientist("one", "ideas", "tilted strips between perfect squares")
  expect(first.out).toContain('Noted for path "strips": tilted strips between perfect squares'); expect(first.out).toContain("No other path has said an idea yet.")
  // the other path is shown it when it says its own, and not its own; a path's own sub agent speaks for that path
  const second = await roguescientist(undefined, "ideas", "nested", "frames", "around", "a", "core", "--as", "two")
  expect(second.out).toContain('Noted for path "frames": nested frames around a core')
  expect(second.out).toContain('The others are on:\n  path "strips" (gpt-a): tilted strips between perfect squares (just now)'); expect(second.out).not.toContain("nested frames around a core (")
  expect((await roguescientist("nested", "ideas", "frames with a sheared core")).out).toContain('Noted for path "frames": frames with a sheared core')
  // the one that leads reads all of it, and says its own without a path
  const all = (await roguescientist("lead", "ideas")).out
  expect(all).toContain('path "strips" (gpt-a): tilted strips between perfect squares (just now)'); expect(all).toContain("frames with a sheared core (just now); nested frames around a core (just now)")
  expect((await roguescientist("lead", "ideas", "combine strips with frames")).out).toContain("Noted: combine strips with frames")
  expect((await roguescientist("one", "ideas")).out).toContain("the agent that leads (sim): combine strips with frames (just now)")
  // who says it has to be known
  const unknown = await roguescientist(undefined, "ideas", "something")
  expect(unknown.exit).not.toBe(0); expect(unknown.err + unknown.out).toContain("Add --as")
  // the one that leads ends a path by name; a path cannot end another, and a name of no path is said
  const notLead = await roguescientist("one", "path", "end", "frames")
  expect(notLead.exit).not.toBe(0); expect(notLead.err + notLead.out).toContain("Only the conversation that leads work in the Laboratory ends its paths.")
  expect((await roguescientist("lead", "path", "end", "nowhere")).err).toContain('No path named "nowhere" was started by this conversation. Its paths: strips, frames.')
  expect((await roguescientist("lead", "path", "end", "frames", "does not pay")).out).toContain('"frames" ends with the turn it is in: it reports and is asked for nothing further.')
  const after = new Store(join(home, "roguescientist.db"))
  try { expect(after.get<{ why?: string } | null>(pathEndedKey("two"), null)).toMatchObject({ why: "does not pay" }) } finally { after.close() }
}, 60_000)

// The person, 2026-12-15: the literature survey is the judgement of the one that leads, which is told it is there
test("the one that leads asks for a literature survey with what to look for; alone, the command says how it stands", async () => {
  const { surveyWantedKey } = await import("../src/prior/survey")
  const store = new Store(join(home, "roguescientist.db"))
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("one", { parentId: "lead", title: "↳ strips · explore" }))
    setShare(store, "one", { lead: "lead", path: "strips", machines: [{ id: "local" }], at: Date.now() })
  } finally { store.close() }
  expect((await roguescientist("lead", "survey")).out).toContain('No literature survey has been made in this project. To ask for one: roguescientist survey "what to look for".')
  // a path does not ask for it: the one that leads does
  const path = await roguescientist("one", "survey", "the bounds")
  expect(path.exit).toBe(1); expect(path.err).toContain("Only the conversation that leads work in the Laboratory asks for a literature survey.")
  const asked = await roguescientist("lead", "survey", "packings proved optimal,", "and the bounds")
  expect(asked.exit).toBe(0)
  expect(asked.out).toContain("Asked. Rogue Scientist starts the literature survey as your turn goes on, on your agent and model: it searches the web for what is published on this, reads the works and notes each in the project's record, 60 minutes at most. Nothing waits for it, and its report reaches you when it ends.")
  const after = new Store(join(home, "roguescientist.db"))
  try { expect(after.get<{ focus: string } | null>(surveyWantedKey("lead"), null)).toMatchObject({ focus: "packings proved optimal, and the bounds" }) } finally { after.close() }
  // one at work is said, and a second ask is refused while it is
  mkdirSync(join(project, ".roguescientist-research/prior-work"), { recursive: true })
  writeFileSync(join(project, ".roguescientist-research/prior-work/record.jsonl"), JSON.stringify({ kind: "survey", at: Date.now(), by: "s", lead: "lead", state: "started", ends: Date.now() + 3_600_000 }) + "\n")
  expect((await roguescientist("lead", "survey")).out).toMatch(/^A literature survey is at work since \d\d:\d\d, until \d\d:\d\d at the latest: its report reaches the agent that leads when it ends\./)
  const again = await roguescientist("lead", "survey", "more")
  expect(again.exit).toBe(1); expect(again.err).toContain("A literature survey is at work since")
}, 30_000)

test("how the paths use what they were given is said in numbers: what runs nothing, what was used, what is given to none", () => {
  const store = new Store(join(home, "roguescientist.db")), now = Date.now(), min = 60_000
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("a", { parentId: "lead", createdAt: now - 12 * min }))
    store.saveSession(session("b", { parentId: "lead", createdAt: now - 12 * min }))
    store.saveSession(session("c", { parentId: "lead", createdAt: now - 12 * min, status: "idle" }))
    store.saveSession(session("b2", { parentId: "b" }))
    setShare(store, "a", { lead: "lead", path: "thinks", machines: [{ id: "local", cores: 6 }, { id: "kaggle" }], at: now - 12 * min })
    setShare(store, "b", { lead: "lead", path: "runs", machines: [{ id: "local", cores: 12 }], at: now - 12 * min })
    setShare(store, "c", { lead: "lead", path: "over", machines: [{ id: "colab" }], at: now - 12 * min })
    const jobs = [
      { sessionId: "b2", machine: "local", status: "running", createdAt: now - min },
      { sessionId: "b", machine: "local", status: "completed", createdAt: now - 9 * min, endedAt: now - 5 * min, cores: 2.5 },
      { sessionId: "b", machine: "local", status: "completed", createdAt: now - 9 * min, endedAt: now - 4 * min, cores: 3.5 },
    ]
    const used = sharesNow(store, "lead", jobs, ["local", "kaggle", "colab", "hf"], now)
    expect(sharesNowLines(used, 15)).toEqual([
      "thinks (at work): has local:6 kaggle; runs now no job, and has started none in the 12 min since it began",
      "runs (at work): has local:12; runs now local 1; its jobs here used about 3.0 of the 12 cores it was given in the last quarter of an hour",
      "Ended, and running nothing: over.",
      "This computer has 15 cores: 18 are given to the 2 paths at work, 3 more than it has.",
      "Given to no path at work: colab, hf.",
    ])
    expect(unusedLine(used)).toBe("Allotted and running nothing now: thinks (local:6 kaggle, no job in the 12 min since it began).")
    expect(unusedLine(sharesNow(store, "lead", [{ sessionId: "a", machine: "kaggle", status: "running", createdAt: now }, ...jobs], [], now))).toBeUndefined()
  } finally { store.close() }
})

// Santa, r12, 2026-12-18: a path given 14 cores 75 seconds before was said to have "started none in the 5 min since it
// began", and the manager took 4 back with "no job has started in 5 min"; two paths that failed on one agent and were
// started again on another were said both at work and ended; and "1 are given to none".
test("what runs nothing is counted from when its machines were given, a name at work is not said as ended, and one core is", () => {
  const store = new Store(join(home, "roguescientist.db")), now = Date.now(), min = 60_000
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("lns-old", { parentId: "lead", createdAt: now - 6 * min, status: "failed" }))
    store.saveSession(session("lns", { parentId: "lead", createdAt: now - 5 * min }))
    store.saveSession(session("scan", { parentId: "lead", createdAt: now - 5 * min }))
    store.saveSession(session("gone", { parentId: "lead", createdAt: now - 9 * min, status: "idle" }))
    setShare(store, "lns-old", { lead: "lead", path: "native-lns", machines: [], at: now - 6 * min })
    setShare(store, "lns", { lead: "lead", path: "native-lns", machines: [{ id: "local", cores: 14 }], at: now - 75_000, asked: true })
    setShare(store, "scan", { lead: "lead", path: "structure-analysis", machines: [], at: now - 5 * min })
    setShare(store, "gone", { lead: "lead", path: "public-harvest", machines: [], at: now - 9 * min })
    const used = sharesNow(store, "lead", [], ["local", "kaggle"], now)
    expect(sharesNowLines(used, 15)).toEqual([
      "native-lns (at work): has local:14; runs now no job, and has started none in the 1 min since it was given them",
      "structure-analysis (at work): has none; runs now no job",
      "Ended, and running nothing: public-harvest.",
      "This computer has 15 cores: 14 are given to the 2 paths at work, 1 is given to none.",
      "Given to no path at work: kaggle.",
    ])
    expect(unusedLine(used)).toBeUndefined()
    expect(unusedLine(sharesNow(store, "lead", [], [], now + 2 * min))).toBe("Allotted and running nothing now: native-lns (local:14, no job in the 3 min since it was given them).")
  } finally { store.close() }
})

test("what a request for paths leaves unused is said as facts: the models with no path and the machines given to none", () => {
  const store = new Store(join(home, "roguescientist.db")), now = Date.now(), min = 60_000
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle", createdAt: now - 20 * min }))
    store.saveSession(session("a", { parentId: "lead", provider: "codex-cli", model: "gpt-6-luna", createdAt: now - min }))
    store.saveSession(session("b", { parentId: "lead", provider: "claude-cli", model: "claude-haiku-5-5", createdAt: now - min }))
    store.saveSession(session("old", { parentId: "lead", provider: "antigravity", createdAt: now - 60 * min, status: "idle" }))
    store.set("offered:lead", [
      { id: "codex-cli", name: "GPT via Codex", models: ["gpt-6.2-astra", "gpt-6-luna", "gpt-6.2-sol"] },
      { id: "claude-cli", name: "Claude", models: ["haiku", "sonnet"] },
      { id: "antigravity", name: "Gemini" },
      { id: "openrouter", name: "OpenRouter", models: ["x/free-a", "y/free-b"], router: true },
    ])
    store.set("limits:antigravity", { windows: [{ name: "5h", usedPercent: 100, resetsAt: now + 3_600_000 }], reached: "5h", at: now })
    setShare(store, "a", { lead: "lead", path: "cedar", machines: [{ id: "local", cores: 4 }], at: now - min })
    setShare(store, "b", { lead: "lead", path: "amber", machines: [{ id: "local", cores: 4 }, { id: "kaggle" }], at: now - min })
    // a path of before the goal began is no path of this goal, and a model listed by a short name ran under its full one
    expect(modelsLeft(store, "lead", now - 10 * min, now)).toEqual([
      "Signed in and with no path: antigravity (it said its usage limit is reached: 5h), openrouter (a router to other makers' models).",
      "Of the 3 models of codex-cli, with no path: gpt-6.2-astra, gpt-6.2-sol.",
      "Of the 2 models of claude-cli, with no path: sonnet.",
    ])
    // what stands given to no path is the compute manager's to hear: the machines alone, and no model
    const left = computeLeft(store, "lead", [], ["local", "kaggle", "colab"], now)
    expect(left.length).toBe(2)
    expect(left[0]).toStartWith("This computer has ")
    expect(left[1]).toBe("Given to no path at work: colab.")
    expect(left.join(" ")).not.toMatch(/with no path:|codex-cli|claude-cli/)
    // what a service said of too many requests in the last ten minutes is said to the one that leads, and it alone
    expect(waitsNow(store, "lead", now)).toEqual([])
    store.set("waits:codex-cli", [{ at: now - 11 * min, seconds: 30, tooMany: true, model: "gpt-6-luna" }, { at: now - 3 * min, seconds: 20, tooMany: true, model: "gpt-5.6-luna" }, { at: now - min, seconds: 36, tooMany: true, model: "gpt-5.6-luna" }, { at: now - min, seconds: 5, tooMany: false }])
    const waits = waitsNow(store, "lead", now)
    expect(waits.length).toBe(1)
    expect(waits[0]).toStartWith('codex-cli: its service answered "too many requests at once" 2 times in the last 10 min (gpt-5.6-luna 2), and the calls waited 56 s in all. ')
    expect(waits.join(" ")).not.toMatch(/This computer has|Given to no path|with no path:/)
  } finally { store.close() }
})

test("what the work was made of while the best stood: how long the jobs ran and the minutes the paths had, and nothing of unused compute", () => {
  const store = new Store(join(home, "roguescientist.db")), now = Date.now(), min = 60_000, since = now - 120 * min
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("a", { parentId: "lead", createdAt: now - 50 * min }))
    store.saveSession(session("b", { parentId: "lead", createdAt: now - 40 * min }))
    store.saveSession(session("old", { parentId: "lead", createdAt: now - 300 * min, status: "done" }))
    store.saveSession(session("other", { createdAt: now - 50 * min }))
    setShare(store, "a", { lead: "lead", path: "ochre", machines: [{ id: "local", cores: 4 }], at: now - 50 * min })
    setShare(store, "b", { lead: "lead", path: "cedar", machines: [{ id: "local", cores: 2 }], at: now - 40 * min })
    setShare(store, "old", { lead: "lead", path: "first", machines: [{ id: "local", cores: 2 }], at: now - 300 * min })
    store.set(pathTimeKey("a"), { started: now - 50 * min, minutes: 16 }); store.set(pathTimeKey("b"), { started: now - 40 * min, minutes: 45 }); store.set(pathTimeKey("old"), { started: now - 300 * min })
    let k = 0
    const job = (sessionId: string, ranMs: number, endedAgo: number, more: Record<string, unknown> = {}) => ({ id: `job-${++k}`, sessionId, provider: "local", runtimeId: "local", name: "x", status: "completed", createdAt: now - endedAgo - ranMs, startedAt: now - endedAgo - ranMs, endedAt: now - endedAgo, ...more }) as any
    const jobs = [
      job("a", 900, 30 * min), job("a", 1300, 29 * min), job("b", 1300, 20 * min), job("b", 4000, 10 * min), job("lead", 14 * min, 5 * min),
      job("old", 60 * min, 200 * min), // ended before the best last moved
      job("other", 50 * min, 5 * min), // of another conversation
      job("a", 0, 0, { status: "running", endedAt: undefined }),
    ]
    const said = standFacts(store, "lead", since, jobs, 60, now)
    // the machines given to no path and the GPU hours left are the compute manager's: the one that leads reads how the work was done
    expect(said).toBe("5 runs ended since then: half of them ran 1.3 s or less, and the longest ran 14 min. 2 research paths were started since then, with 16 to 45 minutes each: a path may have 60.")
    // nor whether a job asked for a GPU: "None of them asked for a GPU" reached it with a plateau (Santa, r13)
    expect(said).not.toMatch(/This computer has|Given to no path|GPU|jobs?\b/)
    expect(said).not.toContain("—"); expect(said).not.toMatch(/should|try |consider|could/)
    // one job, one path with the whole of its time, a job that asked for a GPU, and nothing at all
    expect(standFacts(store, "lead", now - 45 * min, [job("b", 95_000, 10 * min, { needs: "gpu" })], 60, now)).not.toContain("GPU")
    expect(standFacts(store, "lead", now - 45 * min, [job("b", 95_000, 10 * min, { needs: "gpu" })], 60, now)).toStartWith("1 run ended since then, after 2 min. 1 research path was started since then, with 45 minutes: a path may have 60.")
    expect(standFacts(store, "lead", now - min, [], 60, now)).toStartWith("No run ended since then.")
    expect(standFacts(store, "lead", now - 400 * min, [job("a", 3 * 3600_000, 10 * min), job("a", 20_000, 9 * min)], 60, now)).toStartWith("2 runs ended since then: half of them ran 20 s or less, and the longest ran 3 h. 3 research paths were started since then, with 16 to 60 minutes each: a path may have 60.")
  } finally { store.close() }
})

test("compute given to a path that stands unused is said once for each stretch of it", () => {
  const store = new Store(join(home, "roguescientist.db")), now = Date.now(), min = 60_000
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("a", { parentId: "lead", createdAt: now - 5 * min }))
    store.saveSession(session("b", { parentId: "lead", createdAt: now - 5 * min }))
    setShare(store, "a", { lead: "lead", path: "ochre", machines: [{ id: "local", cores: 4 }, { id: "kaggle" }], at: now - 5 * min })
    setShare(store, "b", { lead: "lead", path: "cedar", machines: [{ id: "local", cores: 4 }], at: now - 5 * min })
    const job = (sessionId: string, more: Record<string, unknown>) => ({ id: "job-" + sessionId, sessionId, provider: "local", runtimeId: "local", name: "x", createdAt: now - 4 * min, ...more }) as any
    const said = new Map<string, number>()
    // cedar runs a job, ochre has started none in five minutes
    const running = [job("b", { status: "running" })]
    expect(idleSaid(store, "lead", running, said, now)).toBe('Compute you gave out stands unused: "ochre" has local:4 kaggle and has started no job in the 5 min since it began. roguescientist compute shares says how every path stands, and roguescientist compute allot PATH MACHINES moves it.')
    // said once: the next looks say nothing while it is still so, until it has stood unused twice as long
    expect(idleSaid(store, "lead", running, said, now + min)).toBeUndefined()
    expect(idleSaid(store, "lead", running, said, now + 4 * min)).toBeUndefined()
    expect(idleSaid(store, "lead", running, said, now + 5 * min)).toContain('"ochre" has local:4 kaggle and has started no job in the 10 min since it began')
    // ochre runs a job and stops again: the minutes an agent takes to write its next experiment are not said
    expect(idleSaid(store, "lead", [...running, job("a", { status: "running" })], said, now + 6 * min)).toBeUndefined()
    const ended = [...running, job("a", { status: "completed", endedAt: now + 7 * min })]
    expect(idleSaid(store, "lead", ended, said, now + 10 * min)).toBeUndefined()
    expect(idleSaid(store, "lead", ended, said, now + 26 * min)).toBeUndefined()
    // only a stretch longer than any said before is
    expect(idleSaid(store, "lead", ended, said, now + 27 * min)).toContain('"ochre" has local:4 kaggle and has run no job for 20 min')
  } finally { store.close() }
})

test("the paths at work are counted without the survey and the views Rogue Scientist starts of itself", () => {
  const row = (title: string, state: string, model: string, agent = "claude-cli", error?: string) => ({ title, agent, model, state, ...(error ? { error } : {}) })
  const own = [row("↳ prior-work · A literature survey", "ended", "claude-opus-5-5"), row("↳ fresh-mind-groq · A view before the work begins", "ended", "openai/gpt-oss-120b", "groq"), row("↳ fresh-mind-gpt · A view before the work begins", "failed", "gpt-6-luna", "codex-cli", "Codex said its usage limit is reached")]
  const four = ["amber", "birch", "cedar", "dune"].map(n => row(`↳ ${n} · an idea`, "at work", "claude-opus-5-5"))
  // every path is at work: nothing is said, whatever else stands under the conversation
  expect(exploringSaid([...own, ...four])).toBeUndefined(); expect(exploringSaid(own)).toBeUndefined(); expect(exploringSaid([])).toBeUndefined()
  // paths have ended: counted among the paths only, and a model named as free had a path
  const ended = [row("↳ elm · an idea", "ended", "glm-5.3", "zai"), row("↳ fir · an idea", "ended", "claude-opus-5-5"), row("↳ gum · an idea", "failed", "gpt-6-luna", "codex-cli", "Codex said its usage limit is reached")]
  expect(exploringSaid([...own, ...four, ...ended])).toBe("At work now: 4 of the 7 paths started. Their paths ended, and they have none now: glm-5.3.")
  expect(exploringSaid([...own, ...four, ended[1]!])).toBe("At work now: 4 of the 5 paths started.")
})

test("sharesNow uses its explicit now for expiring shares, and goal/modelsLeft exclude the compute manager", async () => {
  const store = new Store(join(home, "roguescientist.db"))
  const t0 = Date.now()
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle", provider: "claude", model: "opus", createdAt: t0 - 60_000 }))
    store.saveSession(session("mgr", { parentId: "lead", title: MANAGER_TITLE, provider: "claude", model: "haiku", status: "working", createdAt: t0 - 30_000 }))
    store.saveSession(session("p1", { parentId: "lead", title: "↳ strips · try strips", provider: "codex", model: "gpt-a", status: "working", createdAt: t0 - 20_000 }))
    setManager(store, "lead", "mgr")
    setShare(store, "p1", { lead: "lead", path: "strips", machines: [{ id: "local", cores: 4 }], at: t0, until: t0 + 10 * 60_000 })
    store.set("offered:lead", [
      { id: "claude", name: "Claude", models: ["opus", "haiku"] },
      { id: "codex", name: "Codex", models: ["gpt-a"] },
    ])
    store.set("kept:lead", { objective: "lower score", since: t0 - 60_000, until: t0 + 60 * 60_000 })
    // deterministic expiry relative to explicit `now`
    expect(sharesNow(store, "lead", [], [], t0 + 5 * 60_000).localCores).toBe(4)
    expect(sharesNow(store, "lead", [], [], t0 + 15 * 60_000).localCores).toBe(0)
    // modelsLeft does not count the compute manager's provider/model as having had a path
    expect(modelsLeft(store, "lead", t0 - 60_000, t0)).toEqual(["Signed in and with no path: claude."])
  } finally { store.close() }
  // roguescientist goal hides compute-manager from Sub agents and does not count it as a claude path
  const goal = await roguescientist("lead", "goal")
  expect(goal.exit).toBe(0)
  expect(goal.out).toContain("No path yet in this goal for: claude.")
  expect(goal.out).toContain("Sub agents: strips (codex gpt-a) at work.")
  expect(goal.out).not.toContain("compute-manager")
  // when the compute manager is given up (fallback), compute mine and ask truthfully say the lead allots
  const fb = new Store(join(home, "roguescientist.db"))
  try { setManager(fb, "lead", undefined); setManagerNone(fb, "lead", true) } finally { fb.close() }
  expect((await command("lead", "mine")).out).toContain("You lead this work: compute is yours to allot")
  expect((await command("lead", "ask", "more")).err).toContain("You lead this work: compute is yours to allot")
}, 30_000)

// A path given 8 cores started 12 jobs at once (Santa, r16, 2026-12-19): it was told so at submit, and nothing held it
// to the 8. No more of a path's jobs run on this computer at once than the cores it was given.
test("a path runs no more jobs on this computer at once than the cores it was given: one more is refused, and a batch starts what fits", async () => {
  const store = new Store(join(home, "roguescientist.db"))
  try {
    store.saveSession(session("lead", { space: "laboratory", status: "idle" }))
    store.saveSession(session("path", { parentId: "lead", title: "↳ strips · try strips" }))
    store.saveSession(session("other", { parentId: "lead", title: "↳ frames · try frames" }))
    setShare(store, "path", { lead: "lead", path: "strips", machines: [{ id: "local", cores: 2 }], at: Date.now() - 1000 })
    setShare(store, "other", { lead: "lead", path: "frames", machines: [{ id: "local", cores: 1 }], at: Date.now() - 1000 })
  } finally { store.close() }
  const long = [process.execPath, "-e", "await Bun.sleep(20000)"]
  // two of three experiments fit in 2 cores: those two start, and the third is refused with why
  const batch = await command("path", "batch", "--name", "seeds", "--json", "--seconds", "1", "--vary", "s=1,2,3", "--", ...long, "{s}")
  const rows = JSON.parse(batch.out)
  expect(rows.experiments).toHaveLength(2)
  expect(rows.refused).toEqual([{ label: expect.any(String), why: expect.stringContaining("beyond the cores this path was given here") }])
  // with both cores in use, one more job is refused and nothing is started
  const more = await command("path", "submit", "--", ...long)
  expect(more.exit).not.toBe(0)
  expect(more.err).toContain('This path ("strips") was given 2 cores of this computer and 2 of its jobs run here now: one more would run beyond them.')
  expect(more.err).toContain("roguescientist compute ask"); expect(more.err).toContain("Nothing was started.")
  // another path's jobs are its own: its one core is free
  const theirs = await command("other", "submit", "--json", "--", process.execPath, "-e", "console.log(1)")
  expect(theirs.exit).toBe(0)
  // given more, the path starts more
  const again = new Store(join(home, "roguescientist.db"))
  try { setShare(again, "path", { lead: "lead", path: "strips", machines: [{ id: "local", cores: 4 }], at: Date.now() }) } finally { again.close() }
  expect((await command("path", "submit", "--json", "--", process.execPath, "-e", "console.log(1)")).exit).toBe(0)
  for (const id of rows.experiments.map((e: { id: string }) => e.id)) await command("path", "stop", id)
}, 60_000)
