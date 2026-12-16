import { describe, expect, test } from "bun:test"
import { actsOf, commandSaid, isDid, looksSaid, toolLooks, toolSaid, toolsChanged, turnChanged, type Place } from "../src/ui/kit/acts"
import type { Item } from "../src/core/types"

type Tool = Extract<Item, { kind: "tool" }>

const NAMES: Record<Place, string> = { local: "this Mac", kaggle: "Kaggle", colab: "Google Colab", hf: "Hugging Face" }
const name = (p: Place) => NAMES[p]
const said = (command: string, output?: string) => commandSaid(command, output, name)

describe("what a command did to the run, in words", () => {
  test("a job is said with where it runs, the minutes it was given and its name", () => {
    const s = said(`R='/var/tmp/code/bin/roguescientist'; $R compute submit --cwd . --runtime local --minutes 26 --name 'lead: annealer on the three freshest programs' -- python3 walk.py 2>&1 | tail -1`, "job-c7c9f1370a3e5ba8\n")
    expect(s).toMatchObject({ title: "Started a job on this Mac · 26 min", about: "annealer on the three freshest programs", did: true })
    expect(said(`roguescientist compute submit --runtime kaggle --name "sweep" -- python3 a.py`, "job-0123456789abcdef queued")?.title).toBe("Started a job on Kaggle")
    expect(said(`"$D" compute submit --runtime hf --flavor cpu --minutes 30 -- python3 a.py`, "job-0123456789abcdef")?.title).toBe("Started a job on Hugging Face · 30 min")
    // a machine named by the id of what Colab lent is Colab's; no machine named is none said
    expect(said(`roguescientist compute submit --runtime lease-4f2a -- python3 a.py`, "job-0123456789abcdef")?.title).toBe("Started a job on Google Colab")
    expect(said(`roguescientist compute submit -- python3 a.py`, "job-0123456789abcdef")?.title).toBe("Started a job")
  })
  test("a loop over named values starts a job for each, and a name that holds a variable keeps its words", () => {
    const s = said(`for SH in 0 1 2 3 4; do $R compute submit --cwd . --runtime local --minutes 8 --name "lead: pair sums from merged · SH=$SH" -- ./rrd3 in.csv out_$SH.csv; done`, "job-aaaaaaaaaaaaaaaa\njob-bbbbbbbbbbbbbbbb\n")
    expect(s).toMatchObject({ title: "5 jobs started on this Mac · 8 min", about: "pair sums from merged · SH=…", did: true })
    // a loop that has ended before the command does not count for it
    expect(said(`for f in a b c; do echo $f; done; $R compute submit --runtime local -- ./x`, "job-aaaaaaaaaaaaaaaa")?.title).toBe("Started a job on this Mac")
  })
  test("a job that nothing printed names is said as asked for, unless what was printed went to a file", () => {
    expect(said(`$R compute submit --runtime local -- ./x 2>&1 | tail -1`, "Your share of this computer is in use.")?.title).toBe("Asked for a job on this Mac")
    expect(said(`$R compute submit --runtime local -- ./x > /tmp/submit.out 2>&1; echo done`, "done")?.title).toBe("Started a job on this Mac")
    // an entry that kept no output says nothing against it
    expect(said(`$R compute submit --runtime local -- ./x`)?.title).toBe("Started a job on this Mac")
  })
  test("shares, stops, an ended path, directions, a file made ready and a check are each said", () => {
    expect(said(`$R compute allot near-fit local:3 kaggle 2>&1 | tail -1`)?.title).toBe("Gave near-fit 3 cores of this Mac and Kaggle")
    expect(said(`$R compute allot mac-gpu local:1`)?.title).toBe("Gave mac-gpu 1 core of this Mac")
    expect(said(`$R compute allot "$p" local:2`)?.title).toBe("Set a share of the machines")
    expect(said(`$R compute stop job-c7c9f1370a3e5ba8 2>&1 | tail -1`)?.title).toBe("Stopped a job")
    expect(said(`for id in job-a1b2c3d4 job-e5f6a7b8 job-c9d0e1f2; do $R compute stop $id; done`)?.title).toBe("3 jobs stopped")
    expect(said(`roguescientist path end front-polish 'The person wants no more of it'`)?.title).toBe("Ended the research path front-polish")
    expect(said(`$R directions add 'Where the maker keeps a reserve' 'engine-source: a private best file'`)).toMatchObject({ title: "Named a direction", about: "Where the maker keeps a reserve", did: true })
    expect(said(`$R directions aside 'Learned set ranker' 'Kept for later'`)).toMatchObject({ title: "Set a direction aside", about: "Learned set ranker", did: true })
    expect(said(`$R directions done "Hub rip rebuild" "It showed nothing"`)?.title).toBe("Answered a direction")
    expect(said(`$R research prepare kaggle santa-2026 $J submission.csv --sample data/sample.csv > /tmp/p.out 2>&1`)?.title).toBe("Made a file ready to send to Kaggle")
    expect(said(`$R research verify $J $V 2>&1 | tail -6`)?.title).toBe("Checked a result with a separate job")
    expect(said(`roguescientist think gemini "Is there a bound?"`)?.title).toBe("Asked gemini a question")
    // with no agent named it only lists who can be asked
    expect(said(`$R think 2>&1 | head -c 5000`)).toMatchObject({ title: "Read who can be asked", did: false })
    expect(said(`$R think --model glm-5 zai "Is there a bound?"`)?.title).toBe("Asked zai a question")
    expect(said(`"$R" ideas "lead: squeeze search, hold the box side fixed"`)).toMatchObject({ title: "Said what it is about to try", about: "lead: squeeze search, hold the box side fixed", did: true })
  })
  test("several acts in one command are said in their order, and those alike that name nothing are one", () => {
    const s = said(`$R compute stop job-a1b2c3d4; $R compute stop job-e5f6a7b8; $R directions aside 'LLL' 'no'; $R compute submit --runtime local --minutes 10 -- ./x`, "Stopped by request.\njob-aaaaaaaaaaaaaaaa")
    expect(s?.title).toBe("2 jobs stopped · Set a direction aside · Started a job on this Mac · 10 min")
    expect(s?.about).toBe("LLL")
  })
  test("a command that only reads how the run stands says what it read", () => {
    expect(said(`$R compute jobs 2>&1 | tail -5; $R compute shares | head -3; $R goal; $R compute jobs`)).toMatchObject({ title: "Read jobs ×2 · shares · the goal", did: false })
    expect(said(`"$R" paths 2>&1 | grep -E 'near|far' | cut -c1-200; sleep 30; echo ----; "$R" ideas | tail -4`)?.title).toBe("Read paths · ideas")
    expect(said(`roguescientist compute wait job-a1b2c3d4 --seconds 60; roguescientist compute logs job-a1b2c3d4 | tail -3`)?.title).toBe("Read a job · job logs")
    expect(said(`for j in $JOBS; do $R compute status $j | sed -n '1p'; done`)?.title).toBe("Read a job")
    expect(said(`/opt/tools/bin/roguescientist directions | head -1; $R path near-fit all | tail -40; $R research kaggle notebook $ref`)?.title).toBe("Read directions · a path · Kaggle")
  })
  test("a command that looked and also ran something of its own is not said as a look", () => {
    expect(said(`$R ideas | grep gpu; python3 -I tools/check.py data/puzzles.csv merged/best.csv`)).toBeUndefined()
    expect(said(`$R compute jobs | tail -2\npython3 -I - <<'EOF'\nimport json\nprint(1)\nEOF`)).toBeUndefined()
    expect(said(`cd lead && make -j4 && $R goal`)).toBeUndefined()
    // what stands in quotes and in a here-document is text, not a program
    expect(said(`$R compute jobs | grep -E 'python3|make'; echo "python3 ran; make too"`)?.title).toBe("Read jobs")
    expect(said(`cat <<'EOF'\npython3 x.py\nEOF\n$R goal`)?.title).toBe("Read the goal")
    // an act is said whatever else ran beside it
    expect(said(`python3 merge.py && $R compute submit --runtime local -- ./x`, "job-aaaaaaaaaaaaaaaa")?.title).toBe("Started a job on this Mac")
  })
  test("a command that is none of Rogue Scientist's own says nothing here", () => {
    expect(said(`python3 train.py --epochs 3`)).toBeUndefined()
    expect(said(`$PY compute.py; ls paths`)).toBeUndefined()
    // a variable is the program only before one of its commands, and a word that begins like one is not one
    expect(actsOf(`$X compute_all; $R pathsfinder; roguescientist-old goal`).acts).toEqual([])
    expect(actsOf(`echo roguescientist compute jobs`).acts.filter(isDid)).toEqual([])
  })
  test("what a turn changed is one line, and nothing when it changed nothing", () => {
    const turn = [
      { command: `$R compute jobs | tail -3`, output: "job-aaaaaaaaaaaaaaaa running" },
      { command: `for S in 1 2 3; do $R compute submit --runtime local --minutes 8 -- ./x $S; done`, output: "job-aaaaaaaaaaaaaaaa\njob-bbbbbbbbbbbbbbbb\njob-cccccccccccccccc" },
      { command: `$R compute submit --runtime kaggle -- python3 k.py`, output: "job-dddddddddddddddd queued" },
      { command: `$R compute allot near-fit local:3; $R compute allot far-fit local:2 kaggle` },
      { command: `$R directions add 'Exact deep chains' 'why'; $R directions aside 'Learned ranker' 'why'` },
      { command: `$R research prepare kaggle santa-2026 $J submission.csv > /tmp/p.out 2>&1` },
      { command: `"$R" ideas "about to try the squeeze"` },
    ]
    expect(turnChanged(turn, name)).toBe("4 jobs started on this Mac and Kaggle · 2 shares given · 1 direction named · 1 direction set aside · a file made ready to send")
    expect(turnChanged([{ command: `$R compute jobs; python3 check.py` }, { command: `$R goal` }], name)).toBe("")
    expect(turnChanged([{ command: `$R compute submit --runtime local -- ./x | tail -1`, output: "refused" }, { command: `$R compute stop job-a1b2c3d4` }], name)).toBe("1 job asked for · 1 job stopped")
  })
  test("an entry says it only once its command has ended well, and every mark is one column", () => {
    const tool = (o: Partial<Tool>): Tool => ({ kind: "tool", id: "t1", ts: 1, tool: "run_command", toolKind: "exec", title: "$R compute stop job-a1b2c3d4", status: "ok", ...o })
    expect(toolSaid(tool({}))).toMatchObject({ title: "Stopped a job", did: true, mark: "■" })
    expect(toolSaid(tool({ status: "running" }))).toBeUndefined()
    expect(toolSaid(tool({ status: "error", exitCode: 1 }))).toBeUndefined()
    expect(toolSaid(tool({ toolKind: "read" }))).toBeUndefined()
    // the whole command is read where the title could not hold it, and a subagent's name before it is not part of it
    expect(toolSaid(tool({ title: "for id in a b…", command: "for id in job-a1b2c3d4 job-e5f6a7b8; do $R compute stop $id; done" }))?.title).toBe("2 jobs stopped")
    // an agent that keeps the whole command only in what the tool was given: the title is its first 120 characters
    expect(toolSaid(tool({ title: "$R compute jobs | tail -3; echo ---", input: { command: "$R compute jobs | tail -3; echo ---; python3 merge.py; $R compute submit --runtime kaggle -- python3 k.py" }, output: "job-aaaaaaaaaaaaaaaa" }))?.title).toBe("Started a job on Kaggle")
    // half a command is not read for what it did
    expect(toolSaid(tool({ title: "$R compute jobs | tail -3; python3 -I - <<'E…" }))).toBeUndefined()
    expect(toolSaid(tool({ by: "sweep_a", title: "↳ sweep_a: $R goal" }))).toMatchObject({ title: "Read the goal", mark: "◌" })
    expect(toolLooks(tool({ title: "$R compute jobs; $R goal" }))).toEqual(["jobs", "the goal"])
    expect(toolLooks(tool({}))).toBeUndefined()
    expect(toolsChanged([tool({}), tool({ id: "t2", title: "$R compute jobs" }), tool({ id: "t3", status: "error" })])).toBe("1 job stopped")
    for (const command of ["$R compute submit -- x", "$R compute batch -- x", "$R compute allot a local:1", "$R compute ask", "$R compute stop j", "$R path end a", "$R directions add 'abc'", "$R directions aside 'abc'", "$R directions done 'abc'", '$R ideas "abc"', "$R research prepare kaggle", "$R research verify", "$R think zai", "$R goal"])
      expect(Bun.stringWidth(commandSaid(command, undefined, name)!.mark)).toBe(1)
  })
  // In a live run (2026-12-16) the agent asked how `research verify` is used, and its row said "Checked a result
  // with a separate job". Nothing was checked: a command asked for its help did nothing to the run.
  test("a command asked how it is used did nothing, and its row says that it read the help", () => {
    const tool = (o: Partial<Tool>): Tool => ({ kind: "tool", id: "t1", ts: 1, tool: "run_command", toolKind: "exec", title: "", status: "ok", ...o })
    for (const [command, name] of [["$R research verify --help 2>&1 | head -40", "research verify"], ["$R compute submit -h", "compute submit"], ["roguescientist compute stop --help", "compute stop"], ["$R path end --help", "path end"], ["$R directions add --help", "directions add"], ["$R think --help", "think"], ["$R ideas -h", "ideas"]] as const) {
      expect([command, said(command)?.title, said(command)?.did]).toEqual([command, `Read help for ${name}`, false])
      expect(toolsChanged([tool({ title: command })])).toBe("")
    }
    // beside a look it is one more thing read
    expect(toolLooks(tool({ title: "$R research experiments 2>&1 | head -30; $R research verify --help 2>&1 | head -40" }))).toEqual(["help for research verify"])
    // the words of a job's own command, of a quoted note, and of what the output is piped to are not the command's own
    expect(said(`$R compute submit --runtime local --minutes 5 --name 'fit' -- python3 fit.py --help`, "job-0123456789abcdef queued")?.title).toBe("Started a job on this Mac · 5 min")
    expect(said(`$R directions add 'What -h means' 'the flag --help of the trainer'`)).toMatchObject({ title: "Named a direction", did: true })
    expect(said(`$R research verify $J $V 2>&1 | grep -h score`)?.title).toBe("Checked a result with a separate job")
  })
  test("looks are named once each with how often", () => {
    expect(looksSaid(["jobs", "shares", "jobs", "the goal", "jobs"])).toBe("jobs ×3 · shares · the goal")
    expect(looksSaid([])).toBe("")
  })
})
