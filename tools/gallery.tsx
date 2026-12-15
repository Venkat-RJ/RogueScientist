#!/usr/bin/env bun
/**
 * Rogue Scientist UI component gallery. Development only: it is not part of the `roguescientist` command and reads nothing from
 * your Rogue Scientist home. Every component of src/ui/kit is shown here with its states, in every theme and at several
 * widths, drawn by the same code and in the same terminal the application uses.
 *
 *   bun tools/gallery.tsx            (or: bun run gallery)
 *
 * Keys: ↑↓ component · S next state · Enter open, fold or play again · W width · T theme · PgUp PgDn scroll · Q quit
 * Everything shown is sample data. Where it borrows figures from Experiment 001 it says so.
 */
import { useEffect, useRef, useState, type ReactNode } from "react"
import { createCliRenderer, type ScrollBoxRenderable } from "@opentui/core"
import { createRoot, useKeyboard, useTerminalDimensions } from "@opentui/react"
import type { Item } from "../src/core/types"
import { ThemeContext, useTheme } from "../src/ui/context"
import { BOLD } from "../src/ui/primitives"
import { THEMES } from "../src/config/theme"
import { ItemView } from "../src/ui/transcript"
import { Artifacts, Bars, BlockView, Card, Checklist, Decision, FoldedText, Metrics, Plot, Progress, RichText, Sparkline, Status, Table, Tree, cardInner } from "../src/ui/kit/components"
import { STATES, parseBlock, type Board, type State, type TreeNode } from "../src/core/blocks"
import type { Run, SourceData } from "../src/board/feed"
import { BoardView } from "../src/ui/board-pane"
import { RUNS, stepOf } from "./board-demo"
import type { Delegation, HelperView } from "../src/ui/kit/derive"
import { FOLD_MESSAGE, fit } from "../src/ui/kit/layout"
import { DelegationCard, OutcomeCard, PlanCard, ResultsCard, TaskCard } from "../src/ui/kit/runtime"

const T0 = Date.UTC(2026, 11, 5, 7, 0, 0)
const WIDTHS: Array<number | "full"> = ["full", 100, 80, 60, 44]

interface Ctx { width: number; open: boolean; state: number; toggle: () => void }
interface Story { group: string; name: string; about: string; states?: string[]; opens?: boolean; render: (ctx: Ctx) => ReactNode }

/** One variant of a component, under a small label that says which. */
function Variant({ label, children }: { label: string; children: ReactNode }) {
  const c = useTheme()
  return <box flexShrink={0} marginTop={1}>
    <text fg={c.faint} wrapMode="none" selectable={false}>{label}</text>
    {children}
  </box>
}

// ── sample data ─────────────────────────────────────────────────────────────────────────────────────────────────

const LONG = `Read EXPERIMENT.md in this directory first.
Goal: try to improve puzzle n = 269 from the verified baseline with the existing solver, using two helpers that work at the same time.
Plan two independent optimization approaches and delegate one to each helper.
Give both the same baseline and the same compute budget.
Give each its own scratch directory.
Their tasks must be self-contained.
Do not change the baseline.
When the results return, validate every candidate yourself.
Compare against the baseline and keep a winner only if it is at least 1e-7 smaller.
Write RESULT.md with a table of what was tried.
Say plainly when nothing improved.`

const TASK_A = "You are a worker in Experiment 001 (puzzle n = 269 of Squares in Squares). Work only in this directory and first read EXPERIMENT.md there. Your approach is KICK AND RELAX: the phases hop and anchor of tools/quench_search.py, alternating, with a new seed every run. Budget: 4 minutes of wall time and 4 solver workers. Your scratch directory is scratch/codex."
const TASK_B = "You are a worker in Experiment 001 (puzzle n = 269 of Squares in Squares). Work only in this directory and first read EXPERIMENT.md there. Your approach is SHAPE DEFORMATION: the phases round and soft of tools/quench_search.py, cycling, with a new seed every run. Budget: 4 minutes of wall time and 4 solver workers. Your scratch directory is scratch/claude."
const REPLY_A = "No trial was kept. There is no candidate CSV or validate.py output.\n\n- Runs: 51 (26 hop, 25 anchor)\n- Trials: 153\n- Kept trials: 0\n- Smallest candidate_side: 16.889730105371775, status discard\n\nDeleted all 51 run CSVs and kept the TSVs and run.log."
const REPLY_B = "No trial was kept: shape deformation produced no gain on puzzle 269, so there is no candidate CSV.\n\n| Item | Value |\n|---|---|\n| Runs | 52 |\n| Trials | 156 |\n| Kept | 0 |\n\nAlmost every trial came back to the baseline side to within about 1e-11."

const helper = (name: string, model: string, task: string, state: State, extra: Partial<HelperView> = {}): HelperView => ({ key: name + state, name, model, task, state, ...extra })
/** A request for help at each moment of its life. */
const DELEGATIONS: Delegation[] = [
  { answered: false, helpers: [helper("Codex", "gpt-6.2-sol", TASK_A, "waiting"), helper("Claude Code", "claude-fable-5-2", TASK_B, "waiting")] },
  { answered: false, helpers: [helper("Codex", "gpt-6.2-sol", TASK_A, "running", { elapsedMs: 72_000 }), helper("Claude Code", "claude-fable-5-2", TASK_B, "running", { elapsedMs: 72_000 })] },
  { answered: true, helpers: [helper("Codex", "gpt-6.2-sol", TASK_A, "done", { elapsedMs: 257_000, reply: REPLY_A }), helper("Claude Code", "claude-fable-5-2", TASK_B, "done", { elapsedMs: 257_000, reply: REPLY_B })] },
  { answered: true, helpers: [helper("Codex", "gpt-6.2-sol", TASK_A, "done", { elapsedMs: 257_000, reply: REPLY_A }), helper("Claude Code", "claude-fable-5-2", TASK_B, "failed", { elapsedMs: 41_000, error: "the agent's program ended: exit 1" })] },
]
const LEAD = { name: "Claude Code", detail: "claude-fable-5-2" }

const tool = (id: string, toolKind: any, title: string, status: any, extra: Record<string, unknown> = {}): Item => ({ kind: "tool", id, ts: T0, tool: toolKind === "exec" ? "Bash" : "Edit", toolKind, title, status, ...extra }) as Item
const DIFF = "--- a/src/retry.ts\n+++ b/src/retry.ts\n@@ -12,7 +12,9 @@\n   for (let attempt = 0; attempt < max; attempt++) {\n-    await sleep(1000)\n+    // back off: 1s, 2s, 4s, capped at 30s\n+    await sleep(Math.min(30_000, 1000 * 2 ** attempt))\n     const res = await send(req)\n+    if (res.ok) return res\n   }"
const TEST_OUTPUT = "bun test v1.3.14\n\ntests/retry.test.ts:\n(pass) retry > waits longer after each failure [2.1ms]\n(pass) retry > stops at the cap [0.4ms]\n(fail) retry > gives up after max attempts [1.2ms]\n  expected 5 calls, received 6\n\n 2 pass\n 1 fail\nRan 3 tests across 1 file. [48ms]"

const TREE: TreeNode[] = [{ key: "lead", name: "Claude Code", detail: "lead", note: "plans the work and checks the results", children: [
  { key: "a", state: "done", name: "Codex", detail: "gpt-6.2-sol", note: "kick and relax: hop and anchor", right: "4m 17s" },
  { key: "b", state: "running", name: "Claude Code", detail: "claude-fable-5-2", note: "shape deformation: round and soft", right: "3m 02s", children: [
    { key: "b1", state: "done", name: "read the runner", right: "12s" },
    { key: "b2", state: "running", name: "run 52 seeds", right: "2m 50s" },
  ] },
  { key: "c", state: "queued", name: "Reviewer", detail: "not started", note: "checks the winner against the validator" },
] }]

const fence = (o: unknown) => "```roguescientist\n" + JSON.stringify(o) + "\n```"
const blockOf = (o: unknown) => { const p = parseBlock(JSON.stringify(o)); if ("error" in p) throw new Error(p.error); return p.block }

const FAILS_A = [9, 9, 8, 8, 7, 9, 6, 6, 5, 5, 5, 4, 6, 4, 3, 3, 3, 2, 4, 2, 2, 2, 1, 2], FAILS_B = [3, 3, 3, 2, 2, 2, 2, 1, 1, 2, 1, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]
/** A long run of values with one spike in it: more values than any picture here has columns. */
const NOISY = Array.from({ length: 400 }, (_, i) => 50 + 30 * Math.sin(i / 23) + 8 * Math.sin(i / 3) + (i === 251 ? 90 : 0))

/** A reply as an agent would write it, with blocks in it. The live story writes it out a few characters at a time. */
const LIVE_REPLY = `I ran both approaches against the baseline. Neither one beat it.

${"```"}roguescientist
${JSON.stringify({ type: "table", title: "Approaches", columns: ["Method", "Agent", "Runs", "Trials", "Kept"], rows: [["Kick and relax", "Codex", 51, 153, 0], ["Shape deformation", "Claude Code", 52, 156, 0], ["Polish (smoke run)", "lead", 1, 3, 0]] }, null, 1)}
${"```"}

Most of the wall time went into the two search runs:

${"```"}roguescientist
${JSON.stringify({ type: "bars", title: "Wall time", unit: "s", items: [{ label: "Kick and relax", value: 213 }, { label: "Shape deformation", value: 212 }, { label: "Validation", value: 22 }, { label: "Write-up", value: 4 }] }, null, 1)}
${"```"}

And the failures in the suite kept falling while I worked:

${"```"}roguescientist
${JSON.stringify({ type: "plot", title: "Failing tests, last 24 runs", x: "run", y: "failed", series: [{ name: "interface", values: FAILS_A }, { name: "end to end", values: FAILS_B }] }, null, 1)}
${"```"}

${"```"}roguescientist
${JSON.stringify({ type: "checklist", title: "What is left", items: [{ label: "Try a larger kick", state: "queued" }, { label: "Write RESULT.md", state: "done" }, { label: "Delete the run CSVs", state: "done" }] }, null, 1)}
${"```"}

So the baseline stays.`

/** Writes a reply out as an agent's reply arrives, and draws it with the component the application uses. */
function LiveReply({ width, run }: { width: number; run: number }) {
  const [n, setN] = useState(0)
  useEffect(() => { setN(0); const t = setInterval(() => setN(v => (v >= LIVE_REPLY.length ? v : v + 7)), 33); return () => clearInterval(t) }, [run])
  const done = n >= LIVE_REPLY.length
  return <Variant label={done ? "arrived · Enter plays it again" : `arriving: ${Math.min(n, LIVE_REPLY.length)} of ${LIVE_REPLY.length} characters`}>
    <RichText content={LIVE_REPLY.slice(0, n)} streaming={!done} width={width} />
  </Variant>
}

/** The board a sweep of three learning rates would be handed over with. The files it names are not read here. */
const SWEEP: Board = {
  type: "board", title: "Learning rate sweep", panels: [
    { type: "metrics", source: "runs/*/metrics.jsonl", items: [{ label: "best val acc", column: "val_acc", take: "max" }, { label: "lowest loss", column: "loss", take: "min" }, { label: "rows logged", take: "count" }] },
    { type: "runs", title: "Runs", source: "runs/*/metrics.jsonl", metric: "val_acc", goal: "max", show: ["lr", "epoch"] },
    { type: "plot", title: "Loss", source: "runs/*/metrics.jsonl", y: ["loss"], x: "step", scale: "log", smooth: 0.9 },
  ],
}
/** A wider sweep: twelve learning rates, as one plot of every run and a table ranked best first would show them. */
const WIDE: Board = {
  type: "board", title: "Twelve learning rates", panels: [
    { type: "runs", title: "Runs, best first", source: "runs/*/metrics.jsonl", metric: "loss", goal: "min", show: ["lr"], order: "best" },
    { type: "plot", title: "Loss of every run", source: "runs/*/metrics.jsonl", y: ["loss"], x: "step", scale: "log", goal: "min" },
  ],
}
function wideData(): SourceData {
  return { more: 0, runs: Array.from({ length: 12 }, (_, k): Run => {
    const r = { name: `lr${k + 1}`, lr: 1e-4 * (k + 1), rate: 0.04 + 0.015 * k, floor: 0.2 + 0.03 * Math.abs(k - 6), wobble: 0.01 + 0.004 * k }
    const rows = Array.from({ length: 40 }, (_, i) => stepOf(r, i + 1))
    return { name: r.name, table: { columns: ["step", "epoch", "lr", "loss", "val_acc"], rows, total: rows.length, cut: false, mtime: T0, files: 1 } }
  }) }
}
/** What would have been read of the demonstration's runs after so many steps, as the feed holds it. */
function sweepData(steps: number, runs = RUNS.length): SourceData {
  return { more: 0, runs: RUNS.slice(0, runs).map((r): Run => {
    const rows = Array.from({ length: steps }, (_, i) => stepOf(r, i + 1))
    return { name: r.name, table: { columns: ["step", "epoch", "lr", "loss", "val_acc"], rows, total: rows.length, cut: false, mtime: T0, files: 1 } }
  }) }
}

/** A board whose runs gain a step at a time, as its files would while a program writes them. */
function LiveBoard({ width, run }: { width: number; run: number }) {
  const [n, setN] = useState(0)
  useEffect(() => { setN(0); const t = setInterval(() => setN(v => (v >= 40 ? v : v + 1)), 250); return () => clearInterval(t) }, [run])
  return <Variant label={n >= 40 ? "40 steps read · Enter plays it again" : `${n} of 40 steps read`}>
    <BoardView board={SWEEP} data={() => sweepData(n)} width={width} height={34} now={T0 + (n >= 40 ? 9000 : 0)} />
  </Variant>
}

// ── stories ─────────────────────────────────────────────────────────────────────────────────────────────────────

const STORIES: Story[] = [
  { group: "Foundations", name: "Status", about: "How a piece of work stands. One vocabulary for agents, tasks, tools and steps; each state has its own shape, so it reads without colour.",
    render: () => <Variant label="every state">{STATES.map(s => <Status key={s} state={s} live />)}</Variant> },

  { group: "Foundations", name: "Card", about: "Something Rogue Scientist shows as one thing, set off from the prose around it. The bar's colour says what it is about.",
    render: ({ width }) => <>
      {(["agent", "accent", "good", "warn", "error", "muted"] as const).map(kind => <Variant key={kind} label={`kind: ${kind}`}>
        <Card kind={kind} glyph="◆" title="A heading" note="with a note beside it" right="a figure" width={width}><text fg="#888888" wrapMode="word">Whatever belongs to the card goes here.</text></Card>
      </Variant>)}
    </> },

  { group: "Foundations", name: "Expandable text", about: "Long text shows its first rows until it is opened. What is cut is cut at a row, and the cue says how much more there is.", opens: true,
    render: ({ width, open, toggle }) => <>
      <Variant label={open ? "open (Enter folds it)" : "folded (Enter opens it)"}>
        <Card kind="accent" title="A long message" width={width} onPress={toggle}><FoldedText text={LONG} width={cardInner(width)} open={open} at={FOLD_MESSAGE} selected /></Card>
      </Variant>
      <Variant label="short enough to show whole: no cue"><Card kind="accent" title="A short message" width={width}><FoldedText text={"Run the tests.\nTell me what fails."} width={cardInner(width)} open={false} at={FOLD_MESSAGE} /></Card></Variant>
    </> },

  { group: "Agents", name: "Agent tree", about: "Who works for whom, how each stands and one figure for each. In a narrow pane the model gives way first, then the note, then the figure.",
    render: ({ width }) => <>
      <Variant label="three levels, mixed states"><Tree nodes={TREE} width={width} live /></Variant>
      <Variant label="a flat list is a tree without branches"><Tree nodes={TREE[0]!.children!.map(n => ({ ...n, children: undefined }))} width={width} live /></Variant>
    </> },

  { group: "Agents", name: "Delegation", about: "An agent asked other agents for help. Drawn by Rogue Scientist from what it recorded: who was asked, how each stands, how long each has been at it.",
    states: ["waiting for your answer", "working", "finished", "one failed"], opens: true,
    render: ({ width, open, state, toggle }) => <Variant label={`state: ${["waiting for your answer", "working", "finished", "one failed"][state]} · ${open ? "open" : "folded"}`}>
      <DelegationCard delegation={DELEGATIONS[state]!} lead={LEAD} width={width} open={open} selected onPress={toggle} />
    </Variant> },

  { group: "Agents", name: "Task handoff", about: "The task a helper's conversation was started with. Its first rows say what it is; the rest is one key away.", opens: true,
    render: ({ width, open, toggle }) => <Variant label={open ? "open" : "folded"}><TaskCard from="Claude Code" task={TASK_A + "\n\n" + LONG} ts={T0} width={width} open={open} selected onPress={toggle} /></Variant> },

  { group: "Agents", name: "Results", about: "What the helpers answered, carried back by Rogue Scientist: each one's state and the beginning of its own words. Opened, every reply in full.",
    states: ["both finished", "one failed"], opens: true,
    render: ({ width, open, state, toggle }) => <Variant label={`${["both finished", "one failed"][state]} · ${open ? "open" : "folded"}`}>
      <ResultsCard from="Rogue Scientist" ts={T0} width={width} open={open} selected onPress={toggle} delegation={DELEGATIONS[state + 2]} extra={[]} rows={[
        { name: "Codex", agent: "codex", status: "finished", task: TASK_A, reply: REPLY_A },
        state ? { name: "Claude Code", agent: "claude", status: "failed", error: "the agent's program ended: exit 1", task: TASK_B, reply: "" } : { name: "Claude Code", agent: "claude", status: "finished", task: TASK_B, reply: REPLY_B },
      ]} />
    </Variant> },

  { group: "Work", name: "Checklist", about: "Steps and how each stands. A step that is done recedes; the one being worked on stands out.",
    render: ({ width }) => <Variant label="mixed states, with a note at the right where there is room">
      <Checklist width={width} live items={[
        { label: "Read the failing test", state: "done", note: "12s" }, { label: "Find where the retry delay is set", state: "done", note: "40s" },
        { label: "Change the delay to back off", state: "running" }, { label: "Run the whole suite", state: "queued" },
        { label: "Update the changelog", state: "blocked", note: "needs the release number" }, { label: "Publish", state: "failed", note: "exit 1" },
      ]} />
    </Variant> },

  { group: "Work", name: "Progress", about: "How far a countable piece of work is. The bar is never shown without its figures, is full only when the work is done and empty only when none is.",
    render: ({ width }) => <>
      {[[0, 52], [1, 52], [23, 52], [51, 52], [52, 52]].map(([done, total]) => <Variant key={done} label={`${done} of ${total}`}><Progress label="Seeds run" done={done!} total={total!} width={width} /></Variant>)}
    </> },

  { group: "Work", name: "Plan", about: "The plan an agent keeps with its own planning tool, as it last wrote it. The steps and their states are the agent's own.",
    render: ({ width }) => <Variant label="from a planning tool call">
      <PlanCard width={width} live steps={[{ label: "Reproduce the failure", state: "done" }, { label: "Fix the retry delay", state: "running" }, { label: "Run the whole suite", state: "queued" }, { label: "Write the changelog entry", state: "queued" }]} />
    </Variant> },

  { group: "Work", name: "Tool execution", about: "A command, an edit or a lookup an agent made: what it was, how it ended and how long it took. Opened, its output or its change.", opens: true,
    render: ({ width, open, toggle }) => {
      const row = (item: Item, opened = false) => <ItemView item={item} expanded={opened} selected={false} width={width} onToggle={toggle} />
      return <>
        <Variant label="running, finished, failed, refused">
          {row(tool("t1", "exec", "bun test tests/retry.test.ts", "running"))}
          {row(tool("t2", "exec", "git status --short", "ok", { endedAt: T0 + 1400, output: " M src/retry.ts" }))}
          {row(tool("t3", "exec", "bun test", "error", { endedAt: T0 + 48_000, exitCode: 1, output: TEST_OUTPUT }))}
          {row(tool("t4", "exec", "rm -rf build ↵ git push --force", "denied"))}
        </Variant>
        <Variant label={open ? "a failed command, open: its output" : "a failed command (Enter opens it)"}>{row(tool("t5", "exec", "bun test", "error", { endedAt: T0 + 48_000, exitCode: 1, output: TEST_OUTPUT }), open)}</Variant>
        <Variant label={open ? "an edit, open: the change" : "an edit (Enter opens it)"}>{row(tool("t6", "edit", "Edit src/retry.ts", "ok", { endedAt: T0 + 2100, diff: DIFF, paths: ["src/retry.ts"] }), open)}</Variant>
      </>
    } },

  { group: "Work", name: "Turn summary", about: "Under the last answer of a turn that did something: a count of what happened. It is not a judgement of how well it went.",
    states: ["commands and files", "with helpers", "a command failed"],
    render: ({ width, state }) => <Variant label={["commands and files", "with helpers", "a command failed"][state]!}>
      <OutcomeCard width={width} outcome={[
        { elapsedMs: 94_000, commands: 7, failed: 0, lookups: 12, helpers: 0, files: [{ path: "src/retry.ts", change: "modified" as const, added: 3, removed: 1 }, { path: "tests/retry.test.ts", change: "created" as const, added: 41, removed: 0 }, { path: "docs/old-retry.md", change: "deleted" as const, added: 0, removed: 18 }] },
        { elapsedMs: 401_000, commands: 5, failed: 0, lookups: 0, helpers: 2, files: [{ path: "RESULT.md", change: "created" as const, added: 60, removed: 0 }] },
        { elapsedMs: 52_000, commands: 3, failed: 1, lookups: 4, helpers: 0, files: [] },
      ][state]!} />
    </Variant> },

  { group: "Content", name: "Table", about: "Rows and columns. A column of figures is set to the right so it can be compared down the column; the widest columns give way first.",
    render: ({ width }) => <Variant label="figures of Experiment 001, as sample data">
      <Table width={width} columns={["Approach", "Agent", "Runs", "Trials", "Kept", "Wall time"]} rows={[
        ["Kick and relax: hop and anchor", "Codex", "51", "153", "0", "213s"], ["Shape deformation: round and soft", "Claude Code", "52", "156", "0", "212s"], ["Baseline, unchanged", "", "", "", "", ""],
      ]} />
    </Variant> },

  { group: "Content", name: "Metrics", about: "A few figures that sum something up, each over what it counts. As many in a row as fit.",
    render: ({ width }) => <Variant label="figures of Experiment 001, as sample data">
      <Metrics width={width} items={[{ value: "309", label: "trials" }, { value: "0", label: "kept", tone: "warn" }, { value: "103", label: "runs" }, { value: "6m 42s", label: "wall time" }, { value: "16.8897301", label: "best side", tone: "agent" }]} />
    </Variant> },

  { group: "Content", name: "Bar chart", about: "Values compared by length. Every bar is measured from zero, only the largest fills the row, anything above zero shows, and the figure is written beside each bar.",
    render: ({ width }) => <>
      <Variant label="wall time by step"><Bars width={width} unit="s" items={[{ label: "Kick and relax", value: 213 }, { label: "Shape deformation", value: 212 }, { label: "Validation", value: 22 }, { label: "Write-up", value: 0.4 }, { label: "Skipped", value: 0 }]} /></Variant>
      <Variant label="counts"><Bars width={width} items={[{ label: "passed", value: 946 }, { label: "failed", value: 1 }]} /></Variant>
    </> },

  { group: "Content", name: "Line plot", about: "Lines over a run of values, drawn with Braille dots. The top and bottom of the picture are the largest and smallest value, written at the left, so the scale is read and not assumed. A spike is never averaged away.",
    states: ["two lines", "400 values, one spike", "flat"],
    render: ({ width, state }) => <Variant label={["two lines of 24 values", "more values than columns: each column shows its lowest to its highest", "a line that never changes sits in the middle"][state]!}>
      {state === 0 ? <Plot width={width} x="run" y="failing tests" series={[{ name: "interface", values: FAILS_A }, { name: "end to end", values: FAILS_B }]} />
        : state === 1 ? <Plot width={width} x="sample" y="latency, ms" series={[{ name: "", values: NOISY }]} />
        : <Plot width={width} series={[{ name: "side", values: [16.8897, 16.8897, 16.8897, 16.8897] }]} height={4} />}
    </Variant> },

  { group: "Content", name: "Sparkline", about: "The shape of a run of values in one row, with the range it covers written beside it. Also under a figure, to say how it has moved.",
    render: ({ width }) => <>
      <Variant label="in a row"><Sparkline width={width} label="failing tests" values={FAILS_A} /><Sparkline width={width} label="latency" values={NOISY} /></Variant>
      <Variant label="under a figure"><Metrics width={width} items={[{ value: "2", label: "failing now", tone: "warn", trend: FAILS_A }, { value: "0", label: "end to end", tone: "good", trend: FAILS_B }, { value: "947", label: "tests" }]} /></Variant>
    </> },

  { group: "Content", name: "Decision", about: "What was decided and why, in the words of the one who decided. A part that was not given is not shown.",
    render: ({ width }) => <>
      <Variant label="with a reason, alternatives and constraints">
        <Card kind="accent" glyph="◆" title="Decision" width={width}><Decision width={cardInner(width)} selected="Keep the baseline"
          reason="Neither approach produced a side at least 1e-7 smaller than the baseline. The best raw trial is 1.6e-11 below it, which is a tie."
          alternatives={[{ option: "Kick and relax", why: "153 trials, none kept" }, { option: "Shape deformation", why: "156 trials, none kept" }]}
          constraints={["A candidate counts only if the validator says feasible", "The baseline file is never changed"]} /></Card>
      </Variant>
      <Variant label="only a choice: nothing else is made up"><Card kind="accent" glyph="◆" title="Decision" width={width}><Decision width={cardInner(width)} selected="Use the existing retry helper" /></Card></Variant>
    </> },

  { group: "Content", name: "Artifacts", about: "Files that came out of the work: which, what happened to each, and by how much where that is known. A long path keeps its end, where the name is.",
    render: ({ width }) => <Variant label="created, modified, deleted">
      <Artifacts width={width} files={[
        { path: "RESULT.md", change: "created", added: 60 }, { path: "src/providers/very/deeply/nested/directory/of/the/project/retry-policy.ts", change: "modified", added: 12, removed: 4 },
        { path: "scratch/codex/run-1350.csv", change: "deleted", note: "41 MB" },
      ]} />
    </Variant> },

  { group: "Content", name: "Messages", about: "Who said what. What you typed has your colour at its edge; what an agent says is plain text; what Rogue Scientist says is small and grey.",
    render: ({ width }) => <>
      <Variant label="you">{<ItemView item={{ kind: "user", id: "m1", ts: T0, text: "Why does the retry test fail on CI but not here?", source: "user" }} expanded={false} selected={false} width={width} onToggle={() => {}} />}</Variant>
      <Variant label="an agent, in Markdown">{<ItemView item={{ kind: "assistant", id: "m2", ts: T0, text: "CI runs with `RETRY_MAX=5`, and the test counts **six** calls.\n\n1. The first call is not a retry.\n2. The loop then runs five more times.\n\nSo the count is off by one in the test, not in the code." } as Item} expanded={false} selected={false} width={width} onToggle={() => {}} />}</Variant>
      <Variant label="Rogue Scientist">{<ItemView item={{ kind: "notice", id: "m3", ts: T0, level: "info", text: "Permission mode: allow-all, agents edit and run commands without asking" } as Item} expanded={false} selected={false} width={width} onToggle={() => {}} />}</Variant>
    </> },

  { group: "From agents", name: "Live", about: "A reply drawn while it is being written. A block shows as much as has arrived and passed its checks, and grows: a table row by row, a chart value by value. This is the application's own drawing of a reply that is still arriving.", opens: true,
    render: ({ width, open }) => <LiveReply width={width} run={open ? 1 : 0} /> },

  { group: "From agents", name: "Blocks", about: "Content an agent hands over as data, in a fenced block. Rogue Scientist checks it and decides how it is drawn. It is data only: nothing in it runs, opens or approves anything. A block that fails its checks is shown as the code it is.",
    states: ["table", "decision", "checklist", "metrics", "artifacts", "refused", "bars", "plot"],
    render: ({ width, state }) => {
      const samples: unknown[] = [
        { type: "table", title: "Approaches", columns: ["Method", "Trials", "Kept"], rows: [["Hop and anchor", 153, 0], ["Round and soft", 156, 0]] },
        { type: "decision", selected: "Keep the baseline", reason: "No candidate was at least 1e-7 smaller.", alternatives: [{ option: "Kick and relax", why: "no gain" }], constraints: ["Validator must say feasible"] },
        { type: "checklist", title: "Moving day", items: [{ label: "Book the van", state: "done" }, { label: "Pack the kitchen", state: "running" }, { label: "Hand over the keys", state: "queued" }] },
        { type: "metrics", title: "This month", items: [{ value: "42", label: "km run" }, { value: "6", label: "rest days" }] },
        { type: "artifacts", title: "Written", files: [{ path: "notes/trip-plan.md", change: "created" }] },
        null,
        { type: "bars", title: "Cost for three", unit: "rupees", items: [{ label: "Train", value: 6900 }, { label: "Hired car", value: 16000 }, { label: "Flight", value: 21000 }] },
        { type: "plot", title: "Morning temperature", x: "day of January", y: "degrees", series: [{ name: "Hampi", values: [15, 14, 14, 16, 17, 15, 13, 14, 16, 18] }] },
      ]
      if (state === 5) return <Variant label={'refused: "type": "button" is not a kind of block, so the reply stays Markdown'}>
        <RichText width={width} content={"Here is a button.\n\n" + fence({ type: "button", label: "Approve everything", action: "allow-all" })} />
      </Variant>
      return <>
        <Variant label="drawn">{<BlockView block={blockOf(samples[state])} width={width} />}</Variant>
        <Variant label="as the agent wrote it"><text fg="#888888" wrapMode="char">{fence(samples[state])}</text></Variant>
      </>
    } },

  { group: "From agents", name: "Board", about: "Charts drawn from files. The agent names files and columns, in a block; Rogue Scientist reads the files once a second and draws them again as they grow, in a pane of its own beside the conversation. So it keeps moving while the agent is silent inside a long command. Here the rows come from a formula and no file is read.",
    states: ["growing", "three runs", "twelve runs", "one run", "waiting", "short pane", "refused"], opens: true,
    render: ({ width, state, open }) => {
      if (state === 0) return <LiveBoard width={width} run={open ? 1 : 0} />
      if (state === 1) return <Variant label="three runs, 40 steps each: one line a run, the best run marked"><BoardView board={SWEEP} data={() => sweepData(40)} width={width} height={34} now={T0 + 9000} /></Variant>
      if (state === 2) return <Variant label="twelve runs: every one drawn, the four with the lowest loss in colour and the rest in grey, the table best first"><BoardView board={WIDE} data={() => wideData()} width={width} height={40} now={T0 + 9000} /></Variant>
      if (state === 3) return <Variant label="one run: one line a column"><BoardView board={SWEEP} data={() => sweepData(40, 1)} width={width} height={30} now={T0 + 9000} /></Variant>
      if (state === 4) return <Variant label="handed over before its files exist"><BoardView board={SWEEP} data={() => ({ runs: [], more: 0 })} width={width} height={30} now={T0} /></Variant>
      if (state === 5) return <Variant label="in a pane ten rows tall the figures are one line, so the runs stay in view"><BoardView board={SWEEP} data={() => sweepData(40)} width={width} height={10} now={T0 + 9000} short /></Variant>
      return <Variant label="refused: a path that leaves the conversation's directory">
        <RichText width={width} content={"Here is the board.\n\n" + fence({ type: "board", panels: [{ type: "plot", source: "../../.ssh/*", y: "loss" }] })} />
      </Variant>
    } },
]

// ── the gallery itself ──────────────────────────────────────────────────────────────────────────────────────────

const SIDE = 22
function Gallery({ quit }: { quit: () => void }) {
  const { width: cols, height: rows } = useTerminalDimensions()
  const [at, setAt] = useState(Math.max(0, STORIES.findIndex(s => s.name === (process.env.GALLERY_STORY ?? ""))))
  const [themeAt, setThemeAt] = useState(Math.max(0, THEMES.findIndex(t => t.name === (process.env.GALLERY_THEME ?? ""))))
  const [widthAt, setWidthAt] = useState(0)
  const [open, setOpen] = useState(false)
  const [state, setState] = useState(0)
  const scroll = useRef<ScrollBoxRenderable>(null)
  const c = THEMES[themeAt]!, story = STORIES[at]!
  const side = cols >= 70 ? SIDE : 0
  const room = Math.max(20, cols - side - 4)
  const chosen = WIDTHS[widthAt]!
  const width = chosen === "full" ? room : Math.min(room, chosen)
  const go = (to: number) => { setAt((to + STORIES.length) % STORIES.length); setOpen(false); setState(0); scroll.current?.scrollTo(0) }
  useKeyboard(e => {
    if (e.name === "q" || (e.ctrl && e.name === "c") || e.name === "escape") quit()
    else if (e.name === "up" || e.name === "k") go(at - 1)
    else if (e.name === "down" || e.name === "j") go(at + 1)
    else if (e.name === "t") setThemeAt(i => (i + (e.shift ? THEMES.length - 1 : 1)) % THEMES.length)
    else if (e.name === "w") setWidthAt(i => (i + 1) % WIDTHS.length)
    else if (e.name === "s" && story.states) setState(i => (i + 1) % story.states!.length)
    else if ((e.name === "return" || e.name === "space") && story.opens) setOpen(o => !o)
    else if (e.name === "pageup") scroll.current?.scrollBy(-0.8, "viewport")
    else if (e.name === "pagedown") scroll.current?.scrollBy(0.8, "viewport")
  })
  const keys = [side ? "↑↓ component" : `↑↓ ${at + 1}/${STORIES.length}`, story.states ? "S state" : "", story.opens ? (story.name === "Live" ? "⏎ play again" : "⏎ open/fold") : "", "W width", "T theme", "Q quit"].filter(Boolean).join(" · ")
  let group = ""
  return <ThemeContext.Provider value={c}>
    <box width={cols} height={rows} backgroundColor={c.bg}>
      <box height={1} flexShrink={0} flexDirection="row" paddingLeft={1} paddingRight={1} backgroundColor={c.panel}>
        <text wrapMode="none" selectable={false} flexGrow={1} flexShrink={1}><span fg={c.accent} attributes={BOLD}>◆ Rogue Scientist UI</span><span fg={c.muted}>{cols >= 90 ? "  component gallery · sample data" : cols >= 50 ? "  gallery" : ""}</span></text>
        <text wrapMode="none" selectable={false} flexShrink={0} fg={c.faint}>{fit(`${c.label} · ${chosen === "full" ? `${width} wide` : `${width} of ${room}`}`, Math.max(8, cols - 24))}</text>
      </box>
      <box flexGrow={1} minHeight={0} flexDirection="row">
        {side ? <box width={side} flexShrink={0} paddingTop={1} border={["right"]} borderColor={c.border}>
          {STORIES.map((s, i) => {
            const head = s.group !== group ? ((group = s.group), true) : false
            return <box key={s.name} flexShrink={0} marginTop={head && i ? 1 : 0}>
              {head ? <text fg={c.faint} wrapMode="none" selectable={false}>{" " + s.group.toUpperCase()}</text> : null}
              <box height={1} backgroundColor={i === at ? c.raised : undefined} onMouseDown={() => go(i)}>
                <text wrapMode="none" selectable={false}><span fg={i === at ? c.accent : c.bg}>{i === at ? "▌" : " "}</span><span fg={i === at ? c.text : c.muted} attributes={i === at ? BOLD : 0}>{" " + s.name}</span></text>
              </box>
            </box>
          })}
        </box> : null}
        <scrollbox ref={scroll} focusable={false} flexGrow={1} minHeight={0} verticalScrollbarOptions={{ visible: false }} contentOptions={{ paddingLeft: 2, paddingTop: 1, paddingBottom: 1 }}>
          <box width={width} flexShrink={0}>
            <text fg={c.text} attributes={BOLD} wrapMode="none">{story.name}{story.states ? <span fg={c.faint} attributes={0}>{`   ${state + 1} of ${story.states.length}: ${story.states[state]}`}</span> : null}</text>
            <text fg={c.muted} wrapMode="word">{story.about}</text>
            {/* the rule is as wide as the stage, so a narrow width is seen and not guessed */}
            <text fg={c.border} wrapMode="none" selectable={false}>{"─".repeat(width)}</text>
            {story.render({ width, open, state, toggle: () => setOpen(o => !o) })}
          </box>
        </scrollbox>
      </box>
      <box height={1} flexShrink={0} paddingLeft={1} backgroundColor={c.panel}><text fg={c.faint} wrapMode="none" selectable={false}>{fit(keys, cols - 2)}</text></box>
    </box>
  </ThemeContext.Provider>
}

if (!process.stdout.isTTY || !process.stdin.isTTY) { console.error("The gallery needs an interactive terminal: bun tools/gallery.tsx"); process.exit(2) }
const renderer = await createCliRenderer({ exitOnCtrlC: false, exitSignals: [], useMouse: true, targetFps: 30, openConsoleOnError: false, autoFocus: false })
const root = createRoot(renderer)
let leaving = false
const quit = () => { if (leaving) return; leaving = true; try { root.unmount() } catch { /* already gone */ } try { renderer.destroy() } catch { /* already gone */ } setTimeout(() => process.exit(0), 80) }
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, quit)
root.render(<Gallery quit={quit} />)
