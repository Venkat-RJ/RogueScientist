/**
 * Rogue Scientist UI (src/ui/kit): the layout functions at every width, what is read from a conversation's own records,
 * the checks on content an agent hands over as data, and the components drawn into OpenTUI's test renderer.
 */
import { afterEach, describe, expect, test } from "bun:test"
import type { Item, SessionRecord } from "../src/core/types"
import { BLOCKS_HINT, BLOCK_LIMITS, STATE, STATES, parseBlock, parsePartial, partialJson, splitBlocks, type TreeNode } from "../src/core/blocks"
import { delegations, latestPlan, localLinks, outcomes, overall, planSteps } from "../src/ui/kit/derive"
import { diffFiles, fileChanges } from "../src/core/stretch"
import { FOLD_MESSAGE, barRows, figure, fit, fold, metricRows, padTo, plotRows, progressCells, sparkline, tableLines, tableWidths, treeRows, wrapText } from "../src/ui/kit/layout"
import { distinct, span } from "../src/core/format"
import { excerpt } from "../src/core/handoff"

const { testRender } = await import("@opentui/react/test-utils")
const { act } = await import("react")
const { Artifacts, Bars, BlockView, Card, Checklist, Decision, Metrics, Plot, Progress, RichText, Sparkline, Table, Tree, cardHead } = await import("../src/ui/kit/components")
const { DelegationCard, OutcomeCard, PlanCard, ResultsCard, TaskCard, outcomeLine, standing } = await import("../src/ui/kit/runtime")
const { ItemView, expandable, handoffOf, proseAround } = await import("../src/ui/transcript")

const W = (s: string) => Bun.stringWidth(s)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const open: Array<{ renderer: { destroy(): void } }> = []
afterEach(() => { for (const t of open.splice(0)) { try { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; act(() => t.renderer.destroy()) } catch { /* already gone */ } } })
/** Draw a part and return its rows without the empty space to their right. */
async function draw(node: React.ReactNode, width = 80, height = 30): Promise<string> {
  let t!: Awaited<ReturnType<typeof testRender>>
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  await act(async () => { t = await testRender(<box width={width} height={height}>{node}</box>, { width, height }); await sleep(0) })
  open.push(t)
  await act(async () => { await sleep(0) }); await t.renderOnce()
  return t.captureCharFrame().split("\n").map(l => l.trimEnd()).join("\n").replace(/\n+$/, "")
}

const T0 = 1_800_000_000_000
const BRIEF = (task: string) => `You are helping another agent inside Rogue Scientist. Sim Claude is working with a person and asked for this part of the work to be done by you.\n\nTask:\n${task}`
const REPORT = "The agents you asked for have finished.\n\n## Sim Codex (codex): finished\nTask: write the tests\n\nAll 12 tests pass.\n\n- one\n- two\n\n## Sim Claude (claude): failed: the agent's program ended\nTask: check the docs\n\n(no reply)\n\nThese are the helpers' own reports, not checked by anyone. Continue with the person's request."
const ASK = 'I will ask.\n\n<roguescientist-delegate agent="codex" model="m1">write the tests</roguescientist-delegate>\n<roguescientist-delegate agent="claude">check the docs</roguescientist-delegate>'
const record = (id: string, provider: string, status: SessionRecord["status"], createdAt: number, updatedAt: number): SessionRecord => ({ id, title: id, provider, model: "m1", cwd: "/tmp", origin: "roguescientist", status, createdAt, updatedAt, parentId: "lead" }) as SessionRecord
const nameOf = (p: string) => ({ codex: "Sim Codex", claude: "Sim Claude" })[p] ?? p
const tool = (id: string, toolKind: string, status: string, extra: Record<string, unknown> = {}): Item => ({ kind: "tool", id, ts: T0, tool: "T", toolKind, title: id, status, ...extra }) as Item

describe("layout: what a row shows at a width", () => {
  test("text is cut to the width with a mark, padded to exactly the width, and never wider, whatever it holds", () => {
    for (const value of ["", "plain words", "日本語のテキストです", "emoji 👩‍👩‍👧 family", "a".repeat(200)]) for (let w = 0; w <= 40; w++) {
      const cut = fit(value, w)
      expect([value, w, W(cut) <= w]).toEqual([value, w, true])
      if (W(value) > w && w > 0) expect(cut.endsWith("…")).toBe(true); else if (w > 0) expect(cut).toBe(value)
      expect([value, w, W(padTo(value, w))]).toEqual([value, w, w])
    }
  })

  test("a time is said as shortly as says it, and a time that is not known is not said", () => {
    expect([0, 999, 42_000, 59_499, 60_000, 227_000, 3_600_000, 3_725_000].map(span)).toEqual(["0s", "1s", "42s", "59s", "1m 00s", "3m 47s", "1h 00m", "1h 02m"])
    expect([undefined, NaN, -5, Infinity].map(span)).toEqual(["", "", "", ""])
  })

  test("long text folds to its first rows, and text that is only a little longer is shown whole", () => {
    const rows = (n: number) => Array.from({ length: n }, (_, i) => `row ${i}`)
    expect(fold(rows(9), false, FOLD_MESSAGE)).toEqual({ rows: rows(9), hidden: 0, folds: false }) // three hidden rows are not worth a cue
    expect(fold(rows(10), false, FOLD_MESSAGE)).toMatchObject({ hidden: 4, folds: true }); expect(fold(rows(10), false, FOLD_MESSAGE).rows).toEqual(rows(6))
    expect(fold(rows(10), true, FOLD_MESSAGE)).toEqual({ rows: rows(10), hidden: 0, folds: true })
    for (let w = 8; w <= 100; w += 7) for (const row of wrapText("one two three four five six seven eight nine ten\n\nsecond paragraph " + "x".repeat(150), w)) expect(W(row) <= w).toBe(true)
  })

  test("a tree fits its width: the mark and the name stay, the model gives way first, then the note, then the figure", () => {
    const nodes: TreeNode[] = [{ key: "lead", name: "Claude Code", detail: "claude-fable-5-2", note: "asked for help", children: [
      { key: "a", state: "done", name: "Codex", detail: "gpt-6.2-sol", note: "kick and relax: the phases hop and anchor", right: "4m 17s" },
      { key: "b", state: "running", name: "Claude Code", detail: "claude-fable-5-2", note: "shape deformation", right: "3m 02s", children: [{ key: "c", state: "queued", name: "a step" }] },
    ] }]
    for (let w = 12; w <= 160; w++) {
      const rows = treeRows(nodes, w)
      expect(rows.map(r => r.guide)).toEqual(["", "├─ ", "└─ ", "   └─ "])
      for (const r of rows) {
        const used = W(r.guide) + 2 + W(r.name) + (r.detail ? 3 + W(r.detail) : 0) + (r.note ? 2 + W(r.note) : 0) + (r.right ? 2 + W(r.right) : 0)
        expect([w, r.key, used <= w]).toEqual([w, r.key, true]); expect(r.name.length).toBeGreaterThan(0)
      }
    }
    const at = (w: number) => treeRows(nodes, w)[1]!
    expect(at(120)).toMatchObject({ name: "Codex", detail: "gpt-6.2-sol", right: "4m 17s" }); expect(at(120).note).toContain("kick and relax")
    expect(at(60)).toMatchObject({ detail: "", right: "4m 17s" }); expect(at(60).note.length).toBeGreaterThan(0) // the note outlasts the model
    expect(at(30)).toMatchObject({ detail: "", note: "", right: "4m 17s" }); expect(at(14)).toMatchObject({ detail: "", note: "", right: "" })
  })

  test("tasks that open with the same words are told apart by where they differ, in their own words", () => {
    const [a, b] = distinct(["You are a worker in Experiment 001. Read the brief first. Your approach is KICK AND RELAX: hop and anchor.", "You are a worker in Experiment 001. Read the brief first. Your approach is SHAPE DEFORMATION: round and soft."])
    expect(a).toBe("… KICK AND RELAX: hop and anchor."); expect(b).toBe("… SHAPE DEFORMATION: round and soft.")
    expect(distinct(["write the tests", "check the docs"])).toEqual(["write the tests", "check the docs"]) // nothing shared: nothing left out
    expect(distinct(["run the whole suite now please", "run the whole suite now please"])).toEqual(["run the whole suite now please", "run the whole suite now please"]) // the same task twice is shown as it is
    expect(distinct(["only\n one   task"])).toEqual(["only one task"])
  })

  test("a table's columns fit the width, the widest giving way first, and none goes below four cells", () => {
    const columns = ["Approach", "Agent", "Runs"], rows = [["Kick and relax: hop and anchor, alternating", "Codex", "51"], ["Shape deformation", "Claude Code", "52"]]
    expect(tableWidths(columns, rows, 200)).toEqual([W(rows[0]![0]!), 11, 4]) // room for all: every column as wide as its widest cell
    for (let w = 16; w <= 80; w++) { const widths = tableWidths(columns, rows, w); expect(widths.reduce((a, b) => a + b, 0) + 4 <= Math.max(w, 16)).toBe(true); expect(Math.min(...widths) >= 4).toBe(true) }
    expect(tableWidths(columns, rows, 40)[1]).toBe(11) // the narrow columns keep their width while the wide one gives
    expect(tableWidths([], [], 40)).toEqual([])
  })

  test("a cell too long for its column goes on under itself: a long number or path is read whole, at every width", () => {
    const side = "16.88973010538776843924200100534632805369196464263693", path = "scratch/codex/codex-r01-polish-s1000.csv"
    const columns = ["Entry", "File", "Side", "Chosen"], rows = [["Baseline", "baseline/joint.csv", side, "yes"], ["A: kick and relax (codex)", path, side, "no"]]
    for (let width = 30; width <= 160; width += 3) {
      const t = tableLines(columns, rows, width)
      for (const line of [...t.head, t.rule, ...t.rows.flat()]) expect(W(line)).toBeLessThanOrEqual(width)
      // every character of every cell is on screen, in order: read down its column
      rows.forEach((row, r) => row.forEach((cellText, k) => {
        const at = t.widths.slice(0, k).reduce((a, b) => a + b + 2, 0)
        const shown = t.rows[r]!.map(line => line.slice(at, at + t.widths[k]!)).join("").replace(/\s+/g, ""), whole = cellText.replace(/\s+/g, "")
        // a column so narrow that the cell would need more than six lines says so with a mark, and what it shows is the beginning
        if (shown.endsWith("…")) { expect(t.rows[r]!.length).toBe(6); expect(whole.startsWith(shown.slice(0, -1))).toBe(true); expect(width).toBeLessThan(60) }
        else expect(shown).toBe(whole)
      }))
      expect(t.tall).toBe(t.rows.some(r => r.length > 1))
    }
    const wide = tableLines(columns, rows, 200)
    expect(wide.rows.every(r => r.length === 1)).toBe(true); expect(wide.tall).toBe(false); expect(wide.head).toEqual([wide.head[0]!])
    // figures that fit stand to the right of their column; a cell of 400 characters in a narrow column ends in a mark
    expect(tableLines(["Name", "Runs"], [["a", "5"], ["b", "150"]], 40).rows.map(r => r[0])).toEqual(["a        5", "b      150"])
    // numbers written with an exponent stand to the right too (Experiment 014)
    expect(tableLines(["Run", "lr"], [["a", "7e-4"], ["b", "1.1e-3"]], 40).rows.map(r => r[0])).toEqual(["a      7e-4", "b    1.1e-3"])
    const long = tableLines(["A", "B"], [["x".repeat(400), "y"]], 16).rows[0]!
    expect(long.length).toBe(6); expect(long[5]).toContain("…")
  })

  test("figures go as many to a row as fit, and a bar is full only when the work is done and empty only when none is", () => {
    const items = [{ value: "309", label: "trials" }, { value: "0", label: "kept" }, { value: "6m 42s", label: "wall time" }]
    expect(metricRows(items, 80).map(r => r.length)).toEqual([3]); expect(metricRows(items, 16).map(r => r.length)).toEqual([2, 1]); expect(metricRows(items, 4).map(r => r.length)).toEqual([1, 1, 1])
    for (const cells of [1, 2, 6, 20, 28]) for (const total of [1, 3, 52, 1000]) for (let done = 0; done <= total; done += Math.max(1, Math.floor(total / 13))) {
      const filled = progressCells(done, total, cells)
      expect([cells, total, done, filled === cells]).toEqual([cells, total, done, done >= total])
      if (cells > 1) expect([cells, total, done, filled === 0]).toEqual([cells, total, done, done === 0])
    }
    expect([progressCells(5, 0, 10), progressCells(-1, 10, 10), progressCells(NaN, 10, 10)]).toEqual([0, 0, 0])
  })

  test("every state has its own mark and its own word", () => {
    expect(new Set(STATES.map(s => STATE[s].glyph)).size).toBe(STATES.length); expect(new Set(STATES.map(s => STATE[s].word)).size).toBe(STATES.length)
    expect(overall(["done", "running", "failed"])).toBe("running"); expect(overall(["done", "waiting", "running"])).toBe("waiting"); expect(overall(["done", "done"])).toBe("done"); expect(overall([])).toBe("idle")
  })
})

describe("what Rogue Scientist reads from a conversation's own records", () => {
  const ask: Item = { kind: "assistant", id: "ask", ts: T0, text: ASK }
  const report: Item = { kind: "user", id: "rep", ts: T0 + 300_000, text: REPORT, source: "collab", from: "Rogue Scientist" }

  test("a request for help is matched with the conversations started for it and with the results that came back", () => {
    const kids = [record("c1", "codex", "idle", T0 + 10, T0 + 250_000), record("c2", "claude", "error", T0 + 11, T0 + 40_000)]
    const d = delegations([ask, report], kids, { nameOf, now: T0 + 999_000 })
    expect(d.get("ask")).toBe(d.get("rep")!) // both ends of the handoff show the same record
    expect(d.get("ask")!.answered).toBe(true)
    expect(d.get("ask")!.helpers.map(h => [h.name, h.model, h.state, h.task, h.sessionId, Math.round((h.elapsedMs ?? 0) / 1000)])).toEqual([
      ["Sim Codex", "m1", "done", "write the tests", "c1", 250], ["Sim Claude", "m1", "failed", "check the docs", "c2", 40]])
    expect(d.get("ask")!.helpers[0]!.reply).toContain("All 12 tests pass."); expect(d.get("ask")!.helpers[1]!.error).toBe("the agent's program ended")
  })

  test("before an answer it waits, while they work it counts up, and a helper's later history does not lengthen what it took", () => {
    expect(delegations([ask], [], { nameOf, now: T0, pendingId: "q1" }).get("ask")!.helpers.map(h => [h.name, h.state, h.elapsedMs])).toEqual([["Sim Codex", "waiting", undefined], ["Sim Claude", "waiting", undefined]])
    expect(delegations([ask], [], { nameOf, now: T0 }).get("ask")!.helpers.map(h => h.state)).toEqual(["queued", "queued"])
    const working = delegations([ask], [record("c1", "codex", "working", T0, T0 + 5), record("c2", "claude", "idle", T0, T0 + 3000)], { nameOf, now: T0 + 72_000, live: new Map([["c1", "running"], ["c2", "completed"]]) }).get("ask")!
    expect(working.helpers.map(h => [h.state, h.elapsedMs])).toEqual([["running", 72_000], ["done", 3000]]); expect(working.answered).toBe(false)
    // the person went on with the helper's conversation an hour later: its record changed, the time the request took did not
    const later = delegations([ask, report], [record("c1", "codex", "idle", T0, T0 + 3_600_000), record("c2", "claude", "idle", T0, T0 + 40_000)], { nameOf, now: T0 + 9e9 }).get("ask")!
    expect(later.helpers.map(h => h.elapsedMs)).toEqual([300_000, 40_000])
  })

  test("a request that was not started is not shown with the conversations Rogue Scientist started of itself at that moment", () => {
    // the literature survey and a fresh mind begin with the first brief, which is when the first request comes
    const own = [{ ...record("sv", "claude", "working", T0 + 1, T0 + 500_000), title: "↳ prior-work · A literature survey" }, { ...record("fm", "codex", "idle", T0 + 1, T0 + 6000), title: "↳ fresh-mind-gpt · A view before the work begins" }]
    expect(delegations([ask], own, { nameOf, now: T0 + 600_000 }).get("ask")!.helpers.map(h => [h.name, h.state, h.sessionId])).toEqual([["Sim Codex", "queued", undefined], ["Sim Claude", "queued", undefined]])
    // and a request that did start is matched with its own conversations beside them
    const d = delegations([ask], [...own, record("c1", "codex", "working", T0 + 10, T0 + 20), record("c2", "claude", "working", T0 + 11, T0 + 20)], { nameOf, now: T0 + 60_000 }).get("ask")!
    expect(d.helpers.map(h => h.sessionId)).toEqual(["c1", "c2"])
  })

  test("a helper that never reported is not shown as finished: at rest with no results, it was stopped", () => {
    const stopped = delegations([ask], [record("c1", "codex", "idle", T0, T0 + 9000), record("c2", "claude", "idle", T0, T0 + 9000)], { nameOf, now: T0 + 60_000 }).get("ask")!
    expect(stopped.helpers.map(h => h.state)).toEqual(["stopped", "stopped"]); expect(standing(stopped.helpers)).toBe("2 stopped")
    const live = delegations([ask], [record("c1", "codex", "idle", T0, T0 + 9000), record("c2", "claude", "idle", T0, T0 + 9000)], { nameOf, now: T0 + 60_000, live: new Map([["c1", "stopped"], ["c2", "failed"]]) }).get("ask")!
    expect(live.helpers.map(h => h.state)).toEqual(["stopped", "failed"]); expect(standing(live.helpers)).toBe("1 failed, 1 stopped")
  })

  test("each request owns what happened between it and the next one, and anything that is not a request is left alone", () => {
    const second: Item = { kind: "assistant", id: "ask2", ts: T0 + 400_000, text: '<roguescientist-delegate agent="codex">a second look</roguescientist-delegate>' }
    const d = delegations([ask, report, { kind: "assistant", id: "plain", ts: T0 + 350_000, text: "No request here." }, second],
      [record("c1", "codex", "idle", T0 + 10, T0 + 200_000), record("c2", "claude", "idle", T0 + 11, T0 + 200_000), record("c3", "codex", "working", T0 + 400_010, T0 + 400_010)], { nameOf, now: T0 + 460_000 })
    expect([...d.keys()].sort()).toEqual(["ask", "ask2", "rep"])
    expect(d.get("ask")!.helpers.map(h => h.sessionId)).toEqual(["c1", "c2"]); expect(d.get("ask2")!.helpers.map(h => [h.sessionId, h.state, h.elapsedMs])).toEqual([["c3", "running", 59_990]])
    expect(delegations([{ kind: "assistant", id: "s", ts: T0, text: ASK, streaming: true }], [], { nameOf, now: T0 }).size).toBe(0) // still arriving: Rogue Scientist has not read it yet
  })

  test("a turn's summary counts what happened in it, and there is none for a turn that is still going or only spoke", () => {
    const diff = "--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1,2 +1,3 @@\n-old\n+new\n+more\n--- /dev/null\n+++ b/src/new.ts\n@@ -0,0 +1 @@\n+hello"
    const turn1: Item[] = [{ kind: "user", id: "u1", ts: T0, text: "fix it", source: "user" }, tool("t1", "exec", "ok"), tool("t2", "exec", "error"), tool("t3", "read", "ok"), tool("t4", "think", "ok"),
      tool("t5", "edit", "ok", { diff }), tool("t6", "edit", "denied", { diff: "--- a/x\n+++ b/x\n+no" }), { kind: "assistant", id: "a1", ts: T0 + 94_000, text: "Done." }]
    const turn2: Item[] = [{ kind: "user", id: "u2", ts: T0 + 100_000, text: "thanks", source: "user" }, { kind: "assistant", id: "a2", ts: T0 + 101_000, text: "Welcome." }]
    const all = outcomes([...turn1, ...turn2])
    expect([...all.keys()]).toEqual(["a1"]) // the second turn used no tool: an answer in words needs no summary
    expect(all.get("a1")).toEqual({ elapsedMs: 94_000, commands: 2, failed: 1, lookups: 1, helpers: 0, files: [{ path: "src/a.ts", change: "modified", added: 2, removed: 1 }, { path: "src/new.ts", change: "created", added: 1, removed: 0 }] })
    expect(outcomeLine(all.get("a1")!)).toBe("2 commands (1 failed) · 1 lookup · 2 files changed")
    expect(outcomes(turn1, true).size).toBe(0); expect(outcomes([...turn1.slice(0, -1), { kind: "assistant", id: "a1", ts: T0, text: "Do", streaming: true }]).size).toBe(0)
    expect(outcomes([turn1[0]!, tool("t9", "exec", "running"), turn1.at(-1)!]).size).toBe(0)
    // results carried back by Rogue Scientist belong to the turn that asked for them
    const withHelp = outcomes([{ kind: "user", id: "u", ts: T0, text: "go", source: "user" }, { kind: "assistant", id: "ask", ts: T0 + 1000, text: ASK }, { kind: "user", id: "rep", ts: T0 + 300_000, text: REPORT, source: "collab" }, { kind: "assistant", id: "end", ts: T0 + 401_000, text: "All in." }])
    expect([...withHelp.keys()]).toEqual(["end"]); expect(withHelp.get("end")).toMatchObject({ elapsedMs: 401_000, helpers: 2, commands: 0 }); expect(outcomeLine(withHelp.get("end")!)).toBe("2 agents asked")
  })

  test("the files of a change are read from the change itself: created, modified, deleted, and by how many lines", () => {
    expect(diffFiles("--- a/old.md\n+++ /dev/null\n@@ -1,2 +0,0 @@\n-one\n-two")).toEqual([{ path: "old.md", change: "deleted", added: 0, removed: 2 }])
    expect(diffFiles("+only\n+additions", "notes.txt")).toEqual([{ path: "notes.txt", change: "modified", added: 2, removed: 0 }]); expect(diffFiles("+no name for it")).toEqual([])
    const twice = fileChanges([tool("e1", "edit", "ok", { diff: "--- /dev/null\n+++ b/n.ts\n+a\n+b" }), tool("e2", "edit", "ok", { diff: "--- a/n.ts\n+++ b/n.ts\n-a\n+c" }), tool("e3", "edit", "ok", { paths: ["bare.txt"] }), tool("e4", "exec", "ok", { diff: "--- a/z\n+++ b/z\n+z" })])
    expect(twice).toEqual([{ path: "n.ts", change: "created", added: 3, removed: 1 }, { path: "bare.txt", change: "modified", added: 0, removed: 0 }]) // created and then edited is still a new file
    // a whole path is named from the conversation's directory when it is inside it, and kept whole when it is not
    const whole = fileChanges([tool("e5", "edit", "ok", { paths: ["/work/exp/models/a.py"] }), tool("e6", "edit", "ok", { paths: ["/work/expanded/b.py"] }), tool("e7", "edit", "ok", { paths: ["/elsewhere/c.py"] })], "/work/exp")
    expect(whole.map(f => f.path)).toEqual(["models/a.py", "/work/expanded/b.py", "/elsewhere/c.py"])
  })

  test("links to files on this machine read as the file, not as its whole path (Experiment 010)", () => {
    const cwd = "/work/exp", home = (p: string) => p.replace(/^\/Users\/me/, "~")
    const read = (t: string) => localLinks(t, cwd, home)
    // the text names the file: the text alone, with the line it points to
    expect(read("Model: [helper_followup_proposals.py](/work/exp/models/helper_followup_proposals.py).")).toBe("Model: helper_followup_proposals.py.")
    expect(read("in [roguescientist-score.jsonl](/work/exp/roguescientist-score.jsonl:61)")).toBe("in roguescientist-score.jsonl:61")
    expect(read("see [`judge.py`](/work/exp/judge.py#L12)")).toBe("see `judge.py:12`")
    expect(read("[models/a.py](/work/exp/models/a.py:3)")).toBe("models/a.py:3")
    // any other text keeps its target, named from the directory, or from home outside it
    expect(read("| [Blend the proposals](/work/exp/models/helper_followup_proposals.py) | 2.18 |")).toBe("| [Blend the proposals](models/helper_followup_proposals.py) | 2.18 |")
    expect(read("[Score log](file:///work/exp/roguescientist-score.jsonl)")).toBe("[Score log](roguescientist-score.jsonl)")
    expect(read("[notes](</Users/me/My Notes/a.md>)")).toBe("[notes](~/My Notes/a.md)")
    // the web, a relative target and code are left as they are
    for (const same of ["[docs](https://example.com/a)", "[here](models/a.py)", "```md\n[a.py](/work/exp/a.py)\n```"]) expect(read(same)).toBe(same)
    expect(localLinks("[a.py](/work/exp/a.py)")).toBe("a.py")
  })

  test("an agent's plan is read from its own planning tool, in either form, and from nothing else", () => {
    const claude = tool("p1", "think", "ok", { tool: "TodoWrite", input: { todos: [{ content: "Reproduce", status: "completed" }, { content: "Fix  it", status: "in_progress" }, { content: "Ship", status: "pending" }] } })
    const codex = tool("p2", "think", "ok", { tool: "plan", output: "[x] Reproduce\n[~] Fix it\n[ ] Ship" })
    const expected: Array<{ label: string; state: "done" | "running" | "queued" }> = [{ label: "Reproduce", state: "done" }, { label: "Fix it", state: "running" }, { label: "Ship", state: "queued" }]
    expect(planSteps(claude)).toEqual(expected); expect(planSteps(codex)).toEqual(expected)
    expect(planSteps(tool("p3", "think", "ok", { tool: "plan", output: "I will think about it first." }))).toBeUndefined() // a plan that came as prose stays prose
    expect(planSteps(tool("p4", "exec", "ok", { input: { todos: [{ content: "x" }] } }))).toBeUndefined(); expect(planSteps(tool("p5", "think", "ok", { input: { todos: [{ nothing: 1 }] } }))).toBeUndefined()
    expect(latestPlan([claude, tool("x", "exec", "ok"), codex, tool("y", "exec", "ok")])).toBe("p2"); expect(latestPlan([tool("x", "exec", "ok")])).toBeUndefined()
  })

  test("the beginning of a reply reads as a sentence: no table rows, no markup, list entries kept apart, names left whole", () => {
    expect(excerpt("No trial was kept.\n\n| Item | Value |\n|---|---|\n| Runs | 52 |\n\n- Runs: 51\n- Trials: 153\n\n`candidate_side` is __fine__ and _so_ is this.", 300)).toBe("No trial was kept. · Runs: 51 · Trials: 153 candidate_side is fine and so is this.")
    expect(excerpt("# Result\n\nSteps:\n1. one\n2. two\n\n```\ncode is left out\n```\nEnd.", 300)).toBe("Result Steps: one · two End."); expect(excerpt("word ".repeat(100), 20).length).toBeLessThanOrEqual(20)
    // as two real agents wrote them: a link is its words, and a line drawn across the reply is left out
    expect(excerpt("Approach A found no gain.\n\n- Best CSV: [scratch/codex/r01.csv](/Users/x/y/scratch/codex/r01.csv)\n- Side: 16.88", 300)).toBe("Approach A found no gain. · Best CSV: scratch/codex/r01.csv · Side: 16.88")
    expect(excerpt("`★ Insight ─────────────────────────────────────`\n- 117 of the 153 trials relaxed back.\n`─────────────────────────────────────────────────`\n\nNo gain.", 300)).toBe("117 of the 153 trials relaxed back. No gain.")
    expect(excerpt("See ![the plot](plot.png) and [the notes](notes.md).", 300)).toBe("See the plot and the notes.")
  })
})

describe("content an agent hands over as data", () => {
  const ok = (o: unknown) => { const p = parseBlock(JSON.stringify(o)); if ("error" in p) throw new Error(p.error); return p.block }
  const refused = (o: unknown) => { const p = parseBlock(typeof o === "string" ? o : JSON.stringify(o)); return "error" in p ? p.error : "accepted" }

  test("every kind of block is read into exactly its own fields: nothing else an agent adds comes through", () => {
    expect(ok({ type: "table", title: "T", columns: ["A", "B"], rows: [["x", 1], [null, true]], onClick: "rm -rf /", action: "allow-all" })).toEqual({ type: "table", title: "T", columns: ["A", "B"], rows: [["x", "1"], ["", "true"]] })
    expect(ok({ type: "metrics", items: [{ value: 3, label: "runs", tone: "good", href: "http://x" }] })).toEqual({ type: "metrics", title: undefined, items: [{ value: "3", label: "runs", tone: "good" }] })
    expect(ok({ type: "checklist", items: [{ label: "a", state: "done" }, { label: "b" }] })).toMatchObject({ items: [{ label: "a", state: "done" }, { label: "b", state: "queued" }] })
    expect(ok({ type: "progress", label: "Seeds", done: 3, total: 9 })).toEqual({ type: "progress", label: "Seeds", done: 3, total: 9 })
    expect(ok({ type: "decision", selected: "Keep", alternatives: ["Drop", { option: "Wait", why: "slow" }] })).toEqual({ type: "decision", title: undefined, selected: "Keep", reason: undefined, alternatives: [{ option: "Drop" }, { option: "Wait", why: "slow" }], constraints: [] })
    expect(ok({ type: "artifacts", files: [{ path: "a.md", change: "created" }, { path: "b.md" }] })).toMatchObject({ files: [{ path: "a.md", change: "created" }, { path: "b.md", change: "modified" }] })
    expect(ok({ type: "tree", nodes: [{ name: "lead", children: [{ name: "helper", state: "running", command: "x" }] }] })).toMatchObject({ nodes: [{ name: "lead", children: [{ name: "helper", state: "running" }] }] })
    expect(JSON.stringify(ok({ type: "tree", nodes: [{ name: "lead", children: [{ name: "helper", command: "x" }] }] }))).not.toContain("command")
  })

  test("text in a block cannot carry control codes or escape sequences into the terminal", () => {
    const b = ok({ type: "table", columns: ["\u001b[31mred\u001b[0m", "bell\u0007"], rows: [["\u001b]0;title\u0007x", "line\nbreak\ttab"]] }) as { columns: string[]; rows: string[][] }
    // eslint-disable-next-line no-control-regex
    expect(JSON.stringify(b)).not.toMatch(/\\u001b|\\u0007|\\n|\\t/); expect(b.columns).toEqual(["red", "bell"]); expect(b.rows[0]![1]).toBe("line break tab")
  })

  test("anything that is not exactly a block is refused, with the reason", () => {
    expect(refused("{not json")).toBe("the block is not valid JSON"); expect(refused("[1,2]")).toBe("the block must be one JSON object"); expect(refused({})).toBe("the block does not say what type it is")
    expect(refused({ type: "button", label: "Approve" })).toBe('"button" is not a kind of block'); expect(refused({ type: "script", code: "x" })).toContain("is not a kind of block")
    expect(refused({ type: "table", columns: ["A"], rows: [["x", "y"]] })).toBe("row 1 has 2 cells for 1 columns"); expect(refused({ type: "table", columns: [], rows: [] })).toBe("columns is empty")
    // a column without a heading is a column all the same: the first column of a comparison often names the rows
    expect(ok({ type: "table", columns: ["", "A", "B"], rows: [["Helper", "codex", "claude"]] })).toMatchObject({ columns: ["", "A", "B"], rows: [["Helper", "codex", "claude"]] })
    expect(refused({ type: "table", columns: Array(BLOCK_LIMITS.columns + 1).fill("c"), rows: [[]] })).toContain("more than"); expect(refused({ type: "table", columns: ["A"], rows: Array(BLOCK_LIMITS.rows + 1).fill(["x"]) })).toContain("more than")
    expect(refused({ type: "table", columns: ["A"], rows: [["x".repeat(BLOCK_LIMITS.text + 1)]] })).toContain("longer than"); expect(refused({ type: "table", columns: [{ a: 1 }], rows: [["x"]] })).toContain("must be text or a number")
    expect(refused({ type: "progress", label: "x", done: 5, total: 3 })).toBe("done is more than total"); expect(refused({ type: "progress", label: "x", done: -1, total: 3 })).toContain("not negative"); expect(refused({ type: "progress", label: "x", done: 0, total: 0 })).toBe("total must be more than 0")
    expect(refused({ type: "checklist", items: [{ label: "a", state: "exploded" }] })).toContain("must be one of"); expect(refused({ type: "metrics", items: [{ value: "1", label: "x", tone: "rainbow" }] })).toContain("must be one of")
    expect(refused({ type: "decision" })).toBe("selected is missing"); expect(refused({ type: "artifacts", files: [{ path: "a", change: "executed" }] })).toContain("must be one of")
    let deep: Record<string, unknown> = { name: "leaf" }
    for (let i = 0; i < BLOCK_LIMITS.depth; i++) deep = { name: "n", children: [deep] }
    expect(refused({ type: "tree", nodes: [deep] })).toContain("nested deeper"); expect(refused(JSON.stringify({ type: "decision", selected: "x" }) + " ".repeat(BLOCK_LIMITS.source))).toContain("longer than")
  })

  test("a reply is Markdown with its valid blocks between: a block that fails, or is not closed yet, stays the text it is", () => {
    const good = "```roguescientist\n" + JSON.stringify({ type: "progress", label: "Seeds", done: 1, total: 2 }) + "\n```", bad = "```roguescientist\n{\"type\":\"button\"}\n```"
    expect(splitBlocks("just words")).toEqual([{ kind: "text", text: "just words" }])
    expect(splitBlocks(`Before.\n\n${good}\n\nAfter.`)).toEqual([{ kind: "text", text: "Before." }, { kind: "block", block: { type: "progress", label: "Seeds", done: 1, total: 2 } }, { kind: "text", text: "After." }])
    // data for a block that exists but fails a check is not shown as written: one part says what it was meant as and why
    const long = "```roguescientist\n" + JSON.stringify({ type: "brief", title: "T", problem: "p".repeat(5000) }) + "\n```"
    const kept = splitBlocks(`Before.\n\n${long}\n\nAfter.`)
    expect(kept.map(p => p.kind)).toEqual(["text", "refused", "text"]); expect(kept[0]).toEqual({ kind: "text", text: "Before." }); expect(kept[1]).toMatchObject({ kind: "refused", what: "brief" }); expect(JSON.stringify(kept)).not.toContain("ppppp")
    // so is long data that is broken, or of a kind that does not exist: no reply holds rows of data
    const broken = "```roguescientist\n" + JSON.stringify({ type: "brief", title: "T", problem: "q".repeat(600) }).slice(0, -2) + "\n```"
    expect(splitBlocks(broken)).toEqual([{ kind: "refused", reason: "the block is not valid JSON", what: "brief" }])
    const strange = "```roguescientist\n" + JSON.stringify({ type: "button", label: "z".repeat(600) }) + "\n```"
    expect(splitBlocks(strange)).toEqual([{ kind: "refused", reason: '"button" is not a kind of block', what: "block" }])
    // a short block that fails stays the code it is, word for word, and the reason follows it
    expect(splitBlocks(`Before.\n\n${bad}\n\nAfter.`)).toEqual([{ kind: "text", text: `Before.\n\n${bad}` }, { kind: "refused", reason: '"button" is not a kind of block' }, { kind: "text", text: "After." }])
    expect(splitBlocks("Still writing:\n\n```roguescientist\n{\"type\":\"progress\",\"label\"")).toEqual([{ kind: "text", text: "Still writing:\n\n```roguescientist\n{\"type\":\"progress\",\"label\"" }])
    expect(splitBlocks(good).map(p => p.kind)).toEqual(["block"]); expect(splitBlocks(`${good}\n${bad}\n${good}`).map(p => p.kind)).toEqual(["block", "text", "refused", "block"])
    expect(splitBlocks(`${good}\n${bad}\n${good}`).filter(p => p.kind === "text").map(p => (p as { text: string }).text)).toEqual([bad])
    expect(splitBlocks("```js\nconst roguescientist = 1\n```")).toEqual([{ kind: "text", text: "```js\nconst roguescientist = 1\n```" }])
  })
})

describe("the components, drawn", () => {
  const helpers = [
    { key: "a", name: "Codex", model: "gpt-6.2-sol", state: "done" as const, task: "You are a worker in Experiment 001. Read the brief first. Your approach is KICK AND RELAX.", elapsedMs: 257_000 },
    { key: "b", name: "Claude Code", model: "claude-fable-5-2", state: "running" as const, task: "You are a worker in Experiment 001. Read the brief first. Your approach is SHAPE DEFORMATION.", elapsedMs: 72_000 },
  ]

  test("a card's heading keeps its title at every width; the figure and the note go only when there is no room", () => {
    for (let w = 12; w <= 120; w++) {
      const h = cardHead(w, { glyph: "↳", title: "Asked 2 agents for help", note: "a note", right: "2 working · 1m 12s" })
      expect([w, W(h.head) + (h.note ? 2 + W(h.note) : 0) + (h.right ? 2 + W(h.right) : 0) <= Math.max(8, w - 3)]).toEqual([w, true]); expect(h.head.startsWith("↳ A")).toBe(true)
    }
    expect(cardHead(100, { title: "T", note: "seven commands", right: "9s" })).toEqual({ head: "T", note: "seven commands", right: "9s" })
    expect(cardHead(18, { title: "This turn", note: "7 commands · 12 lookups", right: "9s", noteWhole: true }).note).toBe("") // whole or not at all
  })

  test("a request for help shows who asked, who was asked and how each stands; opened, every task word for word", async () => {
    const folded = await draw(<DelegationCard delegation={{ helpers, answered: false }} lead={{ name: "Claude Code", detail: "lead" }} width={100} open={false} />, 100, 12)
    // one row that says who was asked, and under it a line for each with how it stands: no card, no tree
    expect(folded).toContain("↳ Asked 2 agents for help"); expect(folded).toContain("└ Codex · finished · 4m 17s"); expect(folded).toContain("Claude Code · working · 1m 12s · open")
    expect(folded).not.toContain("Task for Codex"); expect(folded).not.toMatch(/[├─┌│]/)
    const opened = await draw(<DelegationCard delegation={{ helpers, answered: false }} width={100} open />, 100, 16)
    expect(opened).toContain("Task for Codex"); expect(opened).toContain("You are a worker in Experiment 001. Read the brief first. Your approach is KICK AND RELAX."); expect(opened).toContain("· close")
    const narrow = await draw(<DelegationCard delegation={{ helpers, answered: false }} width={34} open={false} />, 34, 10)
    expect(narrow).toContain("Asked 2 agents for help"); expect(narrow).toContain("Codex · finished"); expect(narrow).toContain("Claude Code"); expect(narrow).toContain("4m 17s")
    const one = await draw(<DelegationCard delegation={{ helpers: [{ ...helpers[0]!, state: "waiting", elapsedMs: undefined }], answered: false }} width={80} open={false} />, 80, 8)
    expect(one).toContain("↳ Asked Codex for help"); expect(one).toContain("└ waiting for you · open")
  })

  test("the task a helper was handed folds to its first rows; the results show each helper's own words, in full when opened", async () => {
    const long = Array.from({ length: 12 }, (_, i) => `line ${i + 1} of the task`).join("\n")
    const task = await draw(<TaskCard from="Claude Code" task={long} ts={T0} width={70} open={false} />, 70, 10)
    expect(task).toContain("↳ Task from Claude Code"); expect(task).toContain("line 3 of the task"); expect(task).not.toContain("line 4 of the task"); expect(task).toContain("▸ 9 more lines")
    expect(await draw(<TaskCard from="Claude Code" task={long} ts={T0} width={70} open />, 70, 20)).toContain("line 12 of the task")
    expect(await draw(<TaskCard task={"short task"} ts={T0} width={70} open={false} />, 70, 6)).not.toContain("more lines")
    const rows = [{ name: "Codex", agent: "codex", status: "finished" as const, task: "t", reply: "All 12 tests pass.\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nThe last line of the reply." }, { name: "Claude Code", agent: "claude", status: "failed" as const, error: "exit 1", task: "t", reply: "" }]
    const results = await draw(<ResultsCard from="Rogue Scientist" rows={rows} extra={["Not available here, so never started: gemini."]} delegation={{ helpers, answered: true }} ts={T0} width={90} open={false} />, 90, 14)
    // a row for each agent that was asked: whose model it is, and how its answer stands. What it said is a click away
    expect(results).toContain("GPT was asked for help"); expect(results).toContain("└ answered · open"); expect(results).toContain("✗ Claude was asked for help"); expect(results).toContain("└ failed: exit 1")
    expect(results).toContain("Not available here, so never started: gemini."); expect(results).not.toContain("All 12 tests pass"); expect(results).not.toContain("Nobody has checked them")
    const opened = await draw(<ResultsCard from="Rogue Scientist" rows={rows} extra={[]} ts={T0} width={90} open />, 90, 24)
    expect(opened).toContain("The last line of the reply."); expect(opened).toContain("These are the agents' own reports. Nobody has checked them."); expect(opened).toContain("└ answered · close")
  })

  test("a plan and a turn's summary say what is known, and a narrow pane loses none of the counts", async () => {
    const plan = await draw(<PlanCard steps={[{ label: "Reproduce", state: "done" }, { label: "Fix it", state: "blocked" }, { label: "Ship", state: "queued" }]} width={60} />, 60, 8)
    expect(plan).toContain("∴ Plan"); expect(plan).toContain("1 of 3 done"); expect(plan).toContain("✓ Reproduce"); expect(plan).toContain("! Fix it"); expect(plan).toContain("○ Ship")
    const outcome = { elapsedMs: 94_000, commands: 7, failed: 1, lookups: 12, helpers: 2, files: [{ path: "src/retry.ts", change: "modified" as const, added: 3, removed: 1 }, { path: "tests/new.test.ts", change: "created" as const, added: 41, removed: 0 }, { path: "old.md", change: "deleted" as const, added: 0, removed: 18 }] }
    const wide = await draw(<OutcomeCard outcome={outcome} width={110} />, 110, 8)
    // a rule across the pane closes the turn and says what it took
    expect(wide).toMatch(/── This turn · 7 commands \(1 failed\) · 12 lookups · 2 agents asked · 3 files changed · 1m 34s ─{4,}/)
    expect(wide).toMatch(/± src\/retry\.ts\s+modified\s+\+3 −1/); expect(wide).toMatch(/\+ tests\/new\.test\.ts\s+new\s+\+41/); expect(wide).toMatch(/− old\.md\s+removed\s+−18/)
    const narrow = await draw(<OutcomeCard outcome={outcome} width={36} />, 36, 12)
    expect(narrow.replace(/\s*\n▌?\s*/g, " ")).toContain("7 commands (1 failed) · 12 lookups · 2 agents asked · 3 files changed"); expect(narrow).toContain("1m 34s")
    expect(await draw(<OutcomeCard outcome={{ ...outcome, elapsedMs: 300, files: [] }} width={110} />, 110, 4)).not.toContain("0s")
  })

  test("the content components draw what they are given: figures to the right, a long path by its end, only the parts of a decision that were said", async () => {
    const table = await draw(<Table columns={["Approach", "Runs", "Time"]} rows={[["Kick and relax", "51", "213s"], ["Shape deformation", "152", "9s"]]} width={50} />, 50, 6)
    expect(table).toContain("Approach           Runs  Time"); expect(table).toContain("Kick and relax       51  213s"); expect(table).toContain("Shape deformation   152    9s")
    const tight = await draw(<Table columns={["File", "Side"]} rows={[["scratch/codex/codex-r01-polish-s1000.csv", "16.88973010538776843924"], ["b.csv", "16.9"]]} width={30} />, 30, 10)
    expect(tight).not.toContain("…"); expect(tight.replace(/\s+/g, "")).toContain("16.88973010538776843924".slice(-8)); expect(tight.split("\n").filter(l => !l.trim()).length).toBe(1) // rows that wrap are kept apart by an empty one
    const files = await draw(<Artifacts files={[{ path: "a/very/long/path/that/does/not/fit/in/the/row/retry-policy.ts", change: "modified", added: 2, removed: 1 }, { path: "x.csv", change: "deleted", note: "41 MB" }]} width={44} />, 44, 4)
    expect(files).toMatch(/± ….*retry-policy\.ts\s+modified\s+\+2 −1/); expect(files).toMatch(/− x\.csv\s+deleted\s+41 MB/)
    expect(await draw(<Artifacts files={Array.from({ length: 11 }, (_, i) => ({ path: `f${i}.ts`, change: "created" as const }))} width={40} max={3} />, 40, 6)).toContain("… 8 more")
    const decision = await draw(<Decision selected="Keep the baseline" reason="No candidate was smaller." alternatives={[{ option: "Hop", why: "no gain" }, { option: "Soft" }]} constraints={["The baseline is never changed"]} width={60} />, 60, 8)
    for (const part of ["Chosen       Keep the baseline", "Reason       No candidate was smaller.", "Not chosen   Hop · no gain", "Soft", "Had to hold  The baseline is never changed"]) expect(decision).toContain(part)
    const bare = await draw(<Decision selected="Keep the baseline" width={60} />, 60, 4)
    expect(bare).toContain("Keep the baseline"); for (const part of ["Reason", "Not chosen", "Had to hold"]) expect(bare).not.toContain(part)
    expect(await draw(<Decision selected="Keep it" reason="Because." width={30} />, 30, 6)).toMatch(/Chosen\n\s+Keep it\nReason\n\s+Because\./) // too narrow for two columns: each part under its name
    const figures = await draw(<Metrics items={[{ value: "309", label: "trials" }, { value: "0", label: "kept" }]} width={40} />, 40, 3)
    expect(figures).toContain("309       0"); expect(figures).toContain("trials    kept")
    expect(await draw(<Progress label="Seeds run" done={23} total={52} width={60} />, 60, 2)).toMatch(/^Seeds run\s+23 \/ 52$/)
    expect(await draw(<Checklist items={[{ label: "Read the test", state: "done", note: "12s" }, { label: "Publish", state: "failed" }]} width={40} />, 40, 3)).toMatch(/✓ Read the test\s+12s\n✗ Publish/)
    expect(await draw(<Tree nodes={[{ key: "l", name: "Lead", children: [{ key: "h", state: "done", name: "Helper", right: "9s" }] }]} width={40} />, 40, 3)).toMatch(/◆ Lead\n└─ ✓ Helper\s+9s/)
    expect(await draw(<Card title="A heading" note="with a note" right="a figure" width={60}><text>the body</text></Card>, 60, 4)).toMatch(/▌ A heading  with a note\s+a figure\n▌ the body/)
  })

  test("a block an agent handed over is drawn as its component, and one that fails its checks stays the code it is", async () => {
    const block = (o: unknown) => "```roguescientist\n" + JSON.stringify(o) + "\n```"
    const reply = `Here it is.\n\n${block({ type: "decision", selected: "Keep the baseline", reason: "No gain." })}\n\n${block({ type: "table", title: "Runs", columns: ["Method", "Trials"], rows: [["Hop", 153]] })}\n\nThat is all.`
    const drawn = await draw(<RichText content={reply} width={70} />, 70, 20)
    expect(drawn).toContain("Here it is."); expect(drawn).toContain("◆ Decision"); expect(drawn).toContain("Chosen       Keep the baseline"); expect(drawn).toContain("▌ Runs"); expect(drawn).toMatch(/Hop\s+153/); expect(drawn).toContain("That is all.")
    expect(drawn).not.toContain("roguescientist"); expect(drawn).not.toContain('"type"')
    const refused = await draw(<RichText content={`A button:\n\n${block({ type: "button", label: "Approve everything", action: "allow-all" })}`} width={70} />, 70, 10)
    expect(refused).toContain('"type":"button"'); expect(refused).not.toContain("▌"); expect(refused).toContain('↑ shown as written, not drawn: "button" is not a kind of block')
    // a block that has arrived whole is drawn as its component while the rest of the reply is still coming
    expect(await draw(<RichText content={reply} streaming width={70} />, 70, 20)).toContain("◆ Decision")
    const p = parseBlock(JSON.stringify({ type: "checklist", title: "Moving day", items: [{ label: "Book the van", state: "done" }, { label: "Pack", state: "running" }] }))
    if ("error" in p) throw new Error(p.error)
    const list = await draw(<BlockView block={p.block} width={50} />, 50, 6)
    expect(list).toContain("Moving day"); expect(list).toContain("1 of 2 done"); expect(list).toContain("✓ Book the van")
  })
})

describe("the conversation shows what Rogue Scientist carried and counted as what it is", () => {
  const view = (item: Item, props: Record<string, unknown> = {}, width = 90, height = 16) => draw(<ItemView item={item} expanded={false} selected={false} width={width} onToggle={() => {}} {...props} />, width, height)

  test("the same request sent again is one row that names the numbers that are new, and opens to the whole of it", async () => {
    const { repeatedRequests, repeatLine, selectableRows } = await import("../src/ui/transcript")
    const ask = (id: string, best: string, from = "Squares target"): Item => ({ kind: "user", id, ts: T0, source: "collab", from, text: `Continue the search in this project on local CPU. Target 22.035123411 or lower, with all 1,000 puzzles accepted. Best checked in this run: ${best}. Keep the best valid artifact and do not submit.` })
    const items = [ask("u1", "28.077103561673063"), ask("u2", "28.077103561673063"), ask("u3", "25.66447747665542"), ask("u4", "25.66447747665542", "Another"), { kind: "user", id: "u5", ts: T0, source: "collab", from: "Squares target", text: "continue" } as Item, { ...ask("u6", "1"), source: "user" } as Item]
    const again = repeatedRequests(items)
    // the first is the request; one from another sender, a short one and the person's own are never folded
    expect([...again.keys()]).toEqual(["u2", "u3"]); expect(repeatLine(again.get("u2")!)).toBe("same request as before"); expect(repeatLine(again.get("u3")!)).toBe("same request as before, now with 25.66447747665542")
    const shut = (await view(items[2]!, { repeat: again.get("u3") })).trim()
    expect(shut.split("\n").length).toBe(1); expect(shut).toContain("from Squares target"); expect(shut).toContain("now with 25.66447747665542"); expect(shut).not.toContain("Keep the best")
    const open = await view(items[2]!, { repeat: again.get("u3"), expanded: true })
    expect(open).toContain("valid artifact and do not submit."); expect(open).toContain("click or Enter to fold")
    expect(selectableRows(items, new Set(), 90, undefined, again)).toEqual(["u2", "u3"])
    // a long number in a message is not cut in two at the end of a row
    for (const width of [60, 64, 70, 76]) expect(await view(items[0]!, {}, width)).toContain("28.077103561673063")
  })

  test("what the agent said is broken at spaces: a number, a job and a file's name are never cut in two, in a list and a quote too", async () => {
    const { RichText } = await import("../src/ui/kit/components")
    const { wrapSpans } = await import("../src/ui/request-text")
    const said = "The file **best-submission.csv** now scores 25.616429442261904 locally, with `1,000/1,000` puzzles in job-d22c6a9000204863 and roguescientist-score.jsonl done.\n\n- first item scores 24.46234825657749 locally with 1,000/1,000 puzzles accepted\n  - nested item with job-d22c6a9000204863 attached to it here\n\n> quoted 25.616429442261904 text that goes on and on for a while"
    for (const width of [30, 38, 44, 52, 60]) {
      const drawn = await draw(<box width={width}><RichText content={said} width={width} /></box>, width, 30)
      for (const whole of ["25.616429442261904", "1,000/1,000", "job-d22c6a9000204863", "roguescientist-score.jsonl", "24.46234825657749", "best-submission.csv"]) expect(drawn).toContain(whole)
      for (const row of drawn.split("\n")) expect(row).not.toMatch(/\d[.,\/]$|[a-z]-$/)
    }
    // the pieces keep their own colours: only the space a row ends at becomes a line break
    expect(wrapSpans([{ text: "now scores ", fg: 1 }, { text: "25.616429442261904", fg: 2 }, { text: " locally", fg: 1 }], 20)).toEqual([{ text: "now scores\n", fg: 1 }, { text: "25.616429442261904", fg: 2 }, { text: "\nlocally", fg: 1 }] as any)
    const short = [{ text: "fits" }]; expect(wrapSpans(short, 20)).toBe(short)
    // a paragraph with line ends of its own: each line is broken by itself, and a number is still not cut at its point
    const lined = wrapSpans([{ text: "The best is 816.86.\nSwapping pairs of edges cut another 106.35.\nDone." }], 38)
    expect(lined[0]!.text.split("\n")).toEqual(["The best is 816.86.", "Swapping pairs of edges cut another", "106.35.", "Done."])
  })

  test("a note of Rogue Scientist's own is one row, a new best is marked as news, and a warning is whole", async () => {
    const { expandable } = await import("../src/ui/transcript")
    const best: Item = { kind: "notice", id: "n1", ts: T0, level: "info", text: "New best: row 9 of roguescientist-score.jsonl, Full score 25.61642944 (lower is better; it was 25.63101363, row 7). Written in this turn; the code it ran is saved: 16 code files changed in the last hour, in ~/.roguescientist/results/project-4e5fa5157e/row-9." }
    const shut = (await view(best)).trim()
    // a new best says how far it moved from the best before it, and no time of day
    expect(shut).toBe("★ New best 25.61642944  ▼0.01458   row 9 · code saved"); expect(expandable(best, 90)).toBe(true)
    const open = await view(best, { expanded: true })
    expect(open).toContain("New best: row 9 of roguescientist-score.jsonl"); expect(open).toContain("row-9."); expect(open).toContain("25.63101363")
    const long: Item = { kind: "notice", id: "n2", ts: T0, level: "info", text: "GPT via Codex was told what was tried here before: roguescientist-score.jsonl, last written 2026-12-06 21:04: 2 attempts, lower is better. The best is 28.07710356." }
    expect((await view(long, {}, 60)).trim().split("\n").length).toBe(1); expect(expandable(long, 60)).toBe(true)
    expect(expandable({ ...long, text: "Saved." } as Item, 60)).toBe(false)
    const warn = await view({ ...long, level: "warn", text: "The reply gives 3.6293540657, better than every attempt in roguescientist-score.jsonl (the best there is 25.66447748, row 5)." } as Item, {}, 50)
    expect(warn.trim().split("\n").length).toBeGreaterThan(1); for (const n of ["3.6293540657", "25.66447748"]) expect(warn).toContain(n)
  })
  const brief: Item = { kind: "user", id: "b", ts: T0, text: BRIEF("write the tests\n" + Array.from({ length: 9 }, (_, i) => `detail ${i}`).join("\n")), source: "collab", from: "Sim Claude" }
  const report: Item = { kind: "user", id: "r", ts: T0 + 10_000, text: REPORT, source: "collab", from: "Rogue Scientist" }
  const ask: Item = { kind: "assistant", id: "a", ts: T0, text: ASK }

  test("a handoff is told from an ordinary message by what it says, and only what has more to show can be opened", () => {
    // a copy: Bun's toMatchObject writes a matcher into what it is given, and what a message is read as is kept for the message
    expect({ ...handoffOf(brief as never) }).toMatchObject({ task: expect.stringContaining("write the tests") }); expect(handoffOf(report as never)).toMatchObject({ report: { rows: [{ name: "Sim Codex" }, { name: "Sim Claude" }] } })
    expect(handoffOf({ kind: "user", id: "u", ts: T0, text: BRIEF("x"), source: "user" } as never)).toBeUndefined() // the same words typed by a person are a message
    expect(handoffOf({ kind: "user", id: "u", ts: T0, text: "Please review the diff.", source: "collab" } as never)).toBeUndefined()
    expect([expandable(brief, 90), expandable(report, 90), expandable(ask, 90), expandable(ask), expandable({ kind: "assistant", id: "p", ts: T0, text: "plain" }, 90)]).toEqual([true, true, true, false, false])
    expect(expandable({ kind: "user", id: "s", ts: T0, text: BRIEF("a short task"), source: "collab" }, 90)).toBe(false)
    expect(expandable({ kind: "user", id: "s", ts: T0, text: REPORT.replace("All 12 tests pass.\n\n- one\n- two", "(no reply)"), source: "collab" }, 90)).toBe(false) // nothing was answered: nothing to open
    expect(proseAround(ASK)).toBe("I will ask.")
  })

  test("a helper's pane opens with its task, the asking pane shows the request as a tree and the results as each helper's words", async () => {
    const task = await view(brief)
    expect(task).toContain("↳ Task from Sim Claude"); expect(task).toContain("write the tests"); expect(task).toContain("▸ 7 more lines"); expect(task).not.toContain("You are helping another agent")
    const d = delegations([ask, report], [record("c1", "codex", "idle", T0, T0 + 9000), record("c2", "claude", "error", T0, T0 + 4000)], { nameOf, now: T0 + 60_000 })
    const asked = await view(ask, { delegation: d.get("a"), lead: { name: "Sim Claude", detail: "sim-1" } })
    expect(asked).toContain("I will ask."); expect(asked).toContain("↳ Asked 2 agents for help"); expect(asked).toContain("└ Sim Codex · finished · 9s"); expect(asked).toContain("Sim Claude · failed · 4s · open")
    expect(asked).not.toContain("roguescientist-delegate"); expect(asked).not.toContain("Asks codex for help")
    // until Rogue Scientist has matched the request (no record of it yet), it still reads as a request, as before
    expect(await view(ask)).toContain("Asks codex for help: write the tests")
    const results = await view(report, { delegation: d.get("r") })
    expect(results).toContain("GPT was asked for help"); expect(results).toContain("└ answered · open"); expect(results).toContain("✗ Claude was asked for help"); expect(results).toContain("└ failed: the agent's program ended")
    expect(results).not.toContain("These are the helpers' own reports, not checked by anyone") // the closing lines are for the agent
  })

  test("the plan as it stands is a list, an earlier one is a row that says how far it had come, and a turn's summary sits under its last answer", async () => {
    const plan = tool("p", "think", "ok", { tool: "TodoWrite", title: "Update plan", input: { todos: [{ content: "Reproduce", status: "completed" }, { content: "Fix it", status: "pending" }] } })
    const now = await view(plan, { plan: true })
    expect(now).toContain("∴ Plan"); expect(now).toContain("✓ Reproduce"); expect(now).toContain("○ Fix it")
    const earlier = await view(plan)
    expect(earlier).toMatch(/∴ Update plan\s+1 of 2 done/); expect(earlier).not.toContain("Reproduce")
    const answer = await view({ kind: "assistant", id: "end", ts: T0, text: "Fixed." }, { outcome: { elapsedMs: 42_000, commands: 2, failed: 0, lookups: 1, helpers: 0, files: [{ path: "src/retry.ts", change: "modified", added: 3, removed: 1 }] } })
    // the answer is headed by whose it is, with no time of day, and under it only the files the turn changed: what it ran is a click on the answer away
    expect(answer).toMatch(/● Agent ─+\n    Fixed\.\n\n  ± Changed 1 file\n    └ retry\.ts \+3 −1 · open/); expect(answer).not.toContain("This turn"); expect(answer).not.toContain("42s")
  })
})

describe("charts: values as pictures that can be read back", () => {
  const dots = (rows: ReturnType<typeof plotRows>["rows"], r: number) => rows[r]!.filter(run => run.series >= 0).reduce((n, run) => n + run.text.length, 0)

  test("a figure is written whole when it is whole, to four digits when it is not, and with its unit", () => {
    expect(figure(1234567)).toBe("1,234,567"); expect(figure(0)).toBe("0"); expect(figure(0.4, "s")).toBe("0.4 s"); expect(figure(12.3456)).toBe("12.35"); expect(figure(16.88973010538)).toBe("16.89")
    expect(figure(50, "%")).toBe("50%"); expect(figure(0.00012)).toBe("1.20e-4"); expect(figure(NaN)).toBe(""); expect(figure(Infinity, "s")).toBe("")
  })

  test("bars are measured from zero: only the largest fills the row, anything above zero shows, zero shows nothing, at every width", () => {
    const items = [{ label: "Kick and relax", value: 213 }, { label: "Shape deformation", value: 212 }, { label: "Validation", value: 22 }, { label: "Write-up", value: 0.4 }, { label: "Skipped", value: 0 }]
    for (let width = 24; width <= 140; width++) {
      const b = barRows(items, width, "s")
      expect(b.labelW + b.valueW + (b.barW ? b.barW + 4 : 2)).toBeLessThanOrEqual(width)
      expect(b.rows.map(r => r.value)).toEqual(["213 s", "212 s", "22 s", "0.4 s", "0 s"])
      for (const r of b.rows) expect(W(r.label)).toBeLessThanOrEqual(b.labelW)
      if (!b.barW) { expect(b.rows.every(r => r.cells === 0)).toBe(true); continue }
      const [top, near, mid, small, none] = b.rows.map(r => r.cells) as [number, number, number, number, number]
      // 212 of 213 rounds to a full row, and a full row would say they are equal: it stays one cell short
      expect(top).toBe(b.barW); expect(near).toBe(b.barW - 1); expect(mid).toBeGreaterThanOrEqual(1); expect(mid).toBeLessThan(near); expect(small).toBe(1); expect(none).toBe(0)
    }
    expect(barRows(items, 12, "s").barW).toBe(0)
    expect(barRows([{ label: "a", value: 0 }, { label: "b", value: 0 }], 60).rows.map(r => r.cells)).toEqual([0, 0])
    expect(barRows([{ label: "a", value: 5 }, { label: "b", value: 5 }], 60).rows.map(r => r.cells)).toEqual([48, 48])
  })

  test("a plot is as wide and as high as asked, its top is the largest value and its bottom the smallest", () => {
    const up = [1, 2, 3, 4, 5, 6, 7, 8]
    for (const [cols, rows] of [[8, 1], [20, 4], [72, 8], [3, 2]] as const) {
      const p = plotRows([{ name: "a", values: up }], cols, rows)
      expect(p.rows.length).toBe(rows); expect(p.hi).toBe(8); expect(p.lo).toBe(1); expect(p.points).toBe(8)
      for (const row of p.rows) expect(row.reduce((n, run) => n + run.text.length, 0)).toBe(cols)
    }
    const p = plotRows([{ name: "a", values: up }], 20, 4)
    // rising: the first column's dot is in the bottom row, the last column's in the top row
    expect(p.rows[3]![0]!.series).toBe(0); expect(p.rows[0]![p.rows[0]!.length - 1]!.series).toBe(0); expect(p.rows[0]![0]!.series).toBe(-1)
    expect(p.rows.flat().every(run => run.series === -1 ? /^ +$/.test(run.text) : /^[\u2801-\u28ff]+$/.test(run.text))).toBe(true)
  })

  test("a spike among many values is still there, a line that never changes sits in the middle, and a gap breaks the line", () => {
    const noisy = Array.from({ length: 400 }, (_, i) => 50 + 10 * Math.sin(i / 9) + (i === 251 ? 90 : 0))
    const p = plotRows([{ name: "", values: noisy }], 40, 6)
    expect(p.hi).toBe(noisy[251]!); expect(dots(p.rows, 0)).toBeGreaterThanOrEqual(1); expect(dots(p.rows, 0)).toBeLessThanOrEqual(2)
    const level = plotRows([{ name: "side", values: [16.8897, 16.8897, 16.8897] }], 20, 4)
    expect(level.hi).toBe(level.lo); expect(level.rows.map((_, r) => dots(level.rows, r) > 0)).toEqual([false, false, true, false])
    const gap = plotRows([{ name: "a", values: [1, 1, NaN, 1, 1] }], 20, 1)
    expect(gap.rows[0]!.some(run => run.series === -1)).toBe(true)
    expect(plotRows([], 10, 2).rows.every(row => row.every(run => run.series === -1))).toBe(true); expect(plotRows([{ name: "a", values: [] }], 10, 2).points).toBe(0)
    const two = plotRows([{ name: "a", values: [9, 9, 9] }, { name: "b", values: [0, 0, 0] }], 10, 3)
    expect(two.rows[0]!.every(run => run.series === 0)).toBe(true); expect(two.rows[2]!.every(run => run.series === 1)).toBe(true)
  })

  test("a sparkline has a cell for each value while there is room, and with less room each cell shows the highest of its share", () => {
    expect(sparkline([1, 2, 3, 4, 5, 6, 7, 8], 20)).toBe("▁▂▃▄▅▆▇█"); expect(sparkline([5, 5, 5], 20)).toBe("▄▄▄"); expect(sparkline([], 20)).toBe(""); expect(sparkline([NaN, 1, 9], 20)).toBe("▁█")
    const many = Array.from({ length: 400 }, (_, i) => (i === 251 ? 100 : 10 + (i % 7)))
    for (const width of [1, 4, 16, 40]) { const s = sparkline(many, width); expect(s.length).toBe(width); expect(s).toContain("█") }
  })

  test("a chart block takes numbers and nothing else, and no more of them than can be drawn", () => {
    const read = (o: unknown) => { const p = parseBlock(JSON.stringify(o)); return "error" in p ? p.error : p.block }
    expect(read({ type: "bars", title: "Time", unit: "s", items: [{ label: "a", value: 2, color: "red", run: "x" }] })).toEqual({ type: "bars", title: "Time", unit: "s", items: [{ label: "a", value: 2 }] })
    expect(read({ type: "plot", x: "run", series: [{ name: "a", values: [1, 2.5, -3], style: "x" }] })).toEqual({ type: "plot", title: undefined, x: "run", y: undefined, series: [{ name: "a", values: [1, 2.5, -3] }] })
    expect(read({ type: "metrics", items: [{ value: "2", label: "failing", trend: [3, 2, 2] }] })).toMatchObject({ items: [{ trend: [3, 2, 2] }] })
    expect(read({ type: "bars", items: [{ label: "a", value: -1 }] })).toContain("not negative"); expect(read({ type: "bars", items: [{ label: "a", value: "12" }] })).toContain("must be a number")
    expect(read({ type: "bars", items: [] })).toBe("items is empty"); expect(read({ type: "bars", items: Array(BLOCK_LIMITS.items + 1).fill({ label: "a", value: 1 }) })).toContain("more than")
    expect(read({ type: "plot", series: [{ name: "a", values: [1] }] })).toContain("is empty"); expect(read({ type: "plot", series: [{ name: "a", values: [1, "2"] }] })).toContain("must be a number")
    expect(read({ type: "plot", series: [{ name: "a", values: [1, null] }] })).toContain("must be a number"); expect(read({ type: "plot", series: [] })).toBe("series is empty")
    expect(read({ type: "plot", series: Array(BLOCK_LIMITS.series + 1).fill({ name: "a", values: [1, 2] }) })).toContain("more than"); expect(read({ type: "plot", series: [{ name: "a", values: Array(BLOCK_LIMITS.values + 1).fill(1) }] })).toContain("more than")
    expect(read({ type: "metrics", items: [{ value: "2", label: "x", trend: Array(BLOCK_LIMITS.trend + 1).fill(1) }] })).toContain("more than"); expect(read({ type: "metrics", items: [{ value: "2", label: "x", trend: ["up"] }] })).toContain("is empty")
    // 1e999 is how a number too large to be one is written: it is not drawn
    expect("error" in parseBlock('{"type":"plot","series":[{"name":"a","values":[1,1e999]}]}')).toBe(true)
  })

  test("the charts draw their figures: a bar chart beside each bar, a plot at its top and bottom, a sparkline with its range", async () => {
    const bars = await draw(<Bars width={60} unit="s" items={[{ label: "search", value: 213 }, { label: "check", value: 22 }]} />, 60, 4)
    expect(bars.split("\n").length).toBe(2); expect(bars).toMatch(/^search\s+213 s$/m); expect(bars).toMatch(/^check\s+22 s$/m)
    const plot = await draw(<Plot width={60} x="run" y="failed" series={[{ name: "interface", values: [9, 7, 4, 2] }, { name: "end to end", values: [3, 2, 0, 0] }]} />, 60, 14)
    const rows = plot.split("\n")
    expect(rows[0]).toBe("failed"); expect(rows[1]).toMatch(/^9 │/); expect(rows[8]).toMatch(/^0 └/); expect(rows[9]).toContain("run · 4 values"); expect(rows[10]).toContain("● interface"); expect(rows[10]).toContain("● end to end")
    expect(plot).toMatch(/[\u2801-\u28ff]/); for (const row of rows) expect(W(row)).toBeLessThanOrEqual(60)
    const spark = await draw(<Sparkline width={60} label="failing" values={[9, 7, 4, 2]} />, 60, 2)
    expect(spark).toBe("failing  █▆▃▁  2 to 9")
    const b = parseBlock(JSON.stringify({ type: "bars", title: "Wall time", unit: "s", items: [{ label: "a", value: 3 }] }))
    if ("error" in b) throw new Error(b.error)
    expect(await draw(<BlockView block={b.block} width={50} />, 50, 5)).toContain("▌ Wall time")
    const narrow = await draw(<Plot width={24} series={[{ name: "a", values: [1, 5, 2] }]} />, 24, 12)
    for (const row of narrow.split("\n")) expect(W(row)).toBeLessThanOrEqual(24)
  })
})

describe("a block is drawn while it is being written", () => {
  const TABLE = JSON.stringify({ type: "table", title: "Runs", columns: ["Method", "Trials"], rows: [["Hop", 153], ["Round", 156], ["Polish", 3]] })
  const PLOT = JSON.stringify({ type: "plot", title: "Fails", series: [{ name: "a", values: [9, 8, 7, 6, 5, 4] }] })

  test("what has arrived is completed only at a value that is whole: nothing half written is shown, and every reading is valid JSON", () => {
    for (const source of [TABLE, PLOT, JSON.stringify({ type: "checklist", items: [{ label: "say \"hi\" {[", state: "done" }, { label: "b" }] }, null, 2)]) {
      for (let n = 0; n <= source.length; n++) for (const candidate of partialJson(source.slice(0, n))) expect(() => JSON.parse(candidate)).not.toThrow()
      expect(partialJson(source)[0]).toBe(source)
    }
    // a number at the very end may have more digits to come: it waits for what follows it
    expect(parsePartial('{"type":"plot","series":[{"name":"a","values":[1,2,30')).toMatchObject({ series: [{ values: [1, 2] }] })
    expect(parsePartial('{"type":"plot","series":[{"name":"a","values":[1,2,30,')).toMatchObject({ series: [{ values: [1, 2, 30] }] })
    expect(parsePartial('{"type":"table","columns":["A","B"],"rows":[["x",1],["y"')).toMatchObject({ rows: [["x", "1"]] })
    expect(parsePartial('{"type":"table","title":"Half a ti')).toBeUndefined(); expect(parsePartial('{"type":"tab')).toBeUndefined(); expect(parsePartial("")).toBeUndefined()
    expect(parsePartial('{"type":"button","label":"Approve","action":"allow-all"')).toBeUndefined(); expect(parsePartial("x".repeat(BLOCK_LIMITS.source + 1))).toBeUndefined()
  })

  test("a block only ever grows as it arrives, and ends as exactly the block that was written", () => {
    for (const source of [TABLE, PLOT]) {
      const whole = parseBlock(source); if ("error" in whole) throw new Error(whole.error)
      let before = 0
      for (let n = 0; n <= source.length; n++) {
        const b = parsePartial(source.slice(0, n)) as { rows?: unknown[]; series?: Array<{ values: number[] }> } | undefined
        const size = b ? (b.rows?.length ?? b.series?.[0]?.values.length ?? 0) : 0
        expect(size).toBeGreaterThanOrEqual(before); before = size
      }
      expect(parsePartial(source)).toEqual(whole.block)
    }
  })

  test("in a reply that is still arriving, finished blocks are blocks, the open one shows what has come, and a fence that has only begun is held back", () => {
    const fence = (o: string) => "```roguescientist\n" + o + "\n```"
    expect(splitBlocks("Words so far", true)).toEqual([{ kind: "text", text: "Words so far" }])
    expect(splitBlocks("Here:\n\n``", true)).toEqual([{ kind: "text", text: "Here:" }, { kind: "arriving", block: undefined }]); expect(splitBlocks("Here:\n\n```dex", true).map(p => p.kind)).toEqual(["text", "arriving"])
    expect(splitBlocks("Here:\n\n```roguescientist\n", true)).toEqual([{ kind: "text", text: "Here:" }, { kind: "arriving", block: undefined }])
    const open = splitBlocks(`${fence(PLOT)}\n\nThen:\n\n\`\`\`roguescientist\n${TABLE.slice(0, TABLE.indexOf('["Round"') + 12)}`, true)
    expect(open.map(p => p.kind)).toEqual(["block", "text", "arriving"]); expect(open[2]).toMatchObject({ block: { type: "table", rows: [["Hop", "153"]] } })
    // the closing fence, half written, is not part of the block; once it is closed the block is simply a block
    expect(splitBlocks("```roguescientist\n" + TABLE + "\n``", true)).toMatchObject([{ kind: "arriving", block: { rows: [["Hop", "153"], ["Round", "156"], ["Polish", "3"]] } }])
    expect(splitBlocks(fence(TABLE), true).map(p => p.kind)).toEqual(["block"]); expect(splitBlocks("```js\nconst a = 1", true)).toEqual([{ kind: "text", text: "```js\nconst a = 1" }])
    // a closing fence is not the beginning of another block, in a block of ours or in anybody's code
    expect(splitBlocks(`Before.\n\n${fence(TABLE)}`, true).map(p => p.kind)).toEqual(["text", "block"]); expect(splitBlocks("```js\nconst a = 1\n``", true).map(p => p.kind)).toEqual(["text"]); expect(splitBlocks("```js\nconst a = 1\n```", true).map(p => p.kind)).toEqual(["text"])
    expect(splitBlocks(`${fence(TABLE)}\n\n\`\`\``, true).map(p => p.kind)).toEqual(["block", "arriving"])
    // a block that will never pass stays out of sight while it arrives and is the code it is once it is closed
    expect(splitBlocks('```roguescientist\n{"type":"button","label":"x"', true)).toEqual([{ kind: "arriving", block: undefined }]); expect(splitBlocks(fence('{"type":"button","label":"x"}'), true).map(p => p.kind)).toEqual(["text", "refused"])
  })

  test("drawn: the rows that have arrived, marked as still arriving, then the whole block with the mark gone", async () => {
    const part = "Results:\n\n```roguescientist\n" + TABLE.slice(0, TABLE.indexOf('["Polish"'))
    const during = await draw(<RichText content={part} streaming width={60} />, 60, 14)
    expect(during).toContain("Results:"); expect(during).toContain("Runs · still arriving"); expect(during).toMatch(/Hop\s+153/); expect(during).toMatch(/Round\s+156/); expect(during).not.toContain("Polish"); expect(during).not.toContain('"type"')
    const begun = await draw(<RichText content={"Results:\n\n```roguescientist\n{\"type\":\"ta"} streaming width={60} />, 60, 8)
    expect(begun).toContain("drawing"); expect(begun).not.toContain("roguescientist"); expect(begun).not.toContain("type")
    const after = await draw(<RichText content={"Results:\n\n```roguescientist\n" + TABLE + "\n```\n\nDone."} width={60} />, 60, 14)
    expect(after).toMatch(/Polish\s+3/); expect(after).not.toContain("still arriving"); expect(after).toContain("Done.")
    const chart = await draw(<RichText content={"```roguescientist\n" + PLOT.slice(0, PLOT.indexOf(",6") + 1)} streaming width={60} />, 60, 16)
    expect(chart).toContain("Fails"); expect(chart).toContain("still arriving"); expect(chart).toContain("3 values")
  })

  test("what agents are told names every kind of block that is drawn, and each example in it is itself a valid block", () => {
    // where the hint writes the values a field may take, "a|b|c", the first of them is what is checked
    const examples = BLOCKS_HINT.split("\n").filter(line => line.startsWith("{")).map(line => line.replace(/\}\s*\([^)]*\)\s*$/, "}").replace(/"([a-z]+)(\|[a-z]+)+"/g, '"$1"'))
    expect(examples.map(e => JSON.parse(e).type).sort()).toEqual(["artifacts", "bars", "board", "checklist", "decision", "metrics", "plot", "progress", "table"])
    for (const e of examples) expect(parseBlock(e)).toHaveProperty("block")
    expect(BLOCKS_HINT).toContain("never invent a figure"); expect(BLOCKS_HINT).not.toContain("\u2014")
  })
})

describe("a conversation a person can follow: quiet steps as one row, and the agent's own account of the work", () => {
  const { quietRows, isSteps, stepsSummary, STEPS_FROM } = require("../src/ui/kit/derive") as typeof import("../src/ui/kit/derive")
  const { latestBrief } = require("../src/core/blocks") as typeof import("../src/core/blocks")
  const { LAB_HINT, REPLY_HINT } = require("../src/core/blocks") as typeof import("../src/core/blocks")
  const run = (id: string, command: string, extra: Record<string, unknown> = {}): Item => ({ kind: "tool", id, ts: T0, tool: "shell", toolKind: "exec", title: command, command, status: "ok", endedAt: T0 + 500, ...extra } as unknown as Item)
  const said = (id: string, text: string, streaming = false): Item => ({ kind: "assistant", id, ts: T0, text, streaming }) as Item

  test("three or more finished quiet steps are one row; fewer stay as they were, and nothing is dropped", () => {
    expect(STEPS_FROM).toBe(3)
    const two = [run("a", "cat a.py"), run("b", "rg foo")]
    expect(quietRows(two)).toEqual(two)
    const items = [said("m1", "Looking."), run("a", "cat a.py"), run("b", "rg foo src"), run("c", "python3 solve.py"), said("m2", "Done.")]
    const rows = quietRows(items)
    expect(rows.map(r => (isSteps(r) ? `steps:${r.items.length}` : r.id))).toEqual(["m1", "steps:3", "m2"])
    expect(rows.flatMap(r => (isSteps(r) ? r.items : [r]))).toEqual(items) // every entry is still there, in order
    expect(stepsSummary(rows[1] as never)).toMatchObject({ count: 3, kinds: "read 1 · looked 1 · ran 1", failed: 0, ms: 1500 })
    // a search of the web and a page opened there are counted as what they are, not as "other"
    const web = (id: string, tool: string, title: string): Item => ({ kind: "tool", id, ts: T0, tool, toolKind: "fetch", title, status: "ok", endedAt: T0 + 500 } as unknown as Item)
    const onTheWeb = quietRows([web("w1", "web_search", "Search the web: square packing"), web("w2", "open_page", "Open https://example.org/a"), run("r", "cat a.py")])
    expect(stepsSummary(onTheWeb[0] as never)).toMatchObject({ count: 3, kinds: "read 1 · web 2" })
  })

  test("a step that still runs, was refused, changed a file, is a subagent or waits for the person keeps its own row", () => {
    const items = [run("a", "ls"), run("b", "ls"), run("c", "ls"), run("d", "sleep 60", { status: "running", endedAt: undefined }), run("e", "ls"), tool("f", "edit", "ok"), run("g", "ls"), run("h", "ls"), run("i", "ls")]
    expect(quietRows(items).map(r => (isSteps(r) ? `steps:${r.items.length}` : r.id))).toEqual(["steps:3", "d", "e", "f", "steps:3"])
    // an entry the conversation names (one that waits for an answer) is never folded
    expect(quietRows(items, id => id === "h").map(r => (isSteps(r) ? `steps:${r.items.length}` : r.id))).toEqual(["steps:3", "d", "e", "f", "g", "h", "i"])
  })

  test("a command that did something to the run is a row in words while its turn runs, and part of the turn's work once it has ended", async () => {
    const { outcomes } = require("../src/ui/kit/derive") as typeof import("../src/ui/kit/derive")
    const { Transcript } = require("../src/ui/transcript") as typeof import("../src/ui/transcript")
    const asked: Item = { kind: "user", id: "u1", ts: T0, text: "go on" } as Item
    const submit = run("j", `$R compute submit --runtime kaggle --minutes 8 --name 'lead: band widths' -- python3 band.py`, { output: "job-0123456789abcdef queued" })
    const live = [asked, run("a", "$R compute jobs | tail -3"), run("b", "$R compute shares"), run("c", "$R goal; $R compute jobs"), submit, run("d", "python3 merge.py")]
    // the looks are one row, the job has its own, and what follows it is not swallowed
    expect(quietRows(live).map(r => (isSteps(r) ? `steps:${r.items.length}` : r.id))).toEqual(["u1", "steps:3", "j", "d"])
    expect(stepsSummary(quietRows(live)[1] as never)).toMatchObject({ count: 3, kinds: "looked 3" })
    const view = (items: Item[], busy: boolean) => <box width={72} flexDirection="column"><Transcript items={items} expanded={new Set()} width={72} onToggle={() => {}} pendingIds={new Set()} limit={200} onShowEarlier={() => {}} known={{ delegations: new Map(), outcomes: outcomes(items, busy) }} /></box>
    const running = (await draw(view(live, true), 72, 14)).replace(/\u00a0/g, " ")
    expect(running).toContain("Read  jobs ×2 · shares · the goal")
    // the place a row names stands with its own mark before its name
    expect(running).toMatch(/▶ Started a job on ▪ Kaggle · 8 min\s+band widths/)
    expect(running).not.toContain("compute submit")
    // once the turn has ended its work is one row under the answer, and that row says what the turn changed
    const ended = [...live, said("m", "The job is out.")]
    const rows = quietRows(ended, undefined, new Set(["m"]))
    expect(rows.map(r => (isSteps(r) ? `steps:${r.items.length}` : r.id))).toEqual(["u1", "steps:5", "m"])
    const after = (await draw(view(ended, false), 72, 14)).replace(/\u00a0/g, " ")
    expect(after).toContain("▸ 1 job started on ▪ Kaggle")
    expect(after).not.toContain("▶ Started a job")
    // a turn that only read and computed leaves no such row
    const quiet = [asked, run("a", "$R compute jobs"), run("d", "python3 merge.py"), said("m", "Nothing new.")]
    const none = (await draw(view(quiet, false), 72, 14)).replace(/\u00a0/g, " ")
    expect(none).not.toContain("▸"); expect(none).toContain("Nothing new.")
  })

  // The person's choices for the conversation of 2026-12-16, on the screen: no time of day on any row, no name beside
  // the icon of the agent and of Rogue Scientist on a line, a blank row before each message that came in, a plateau
  // said once, and no count of lines on the row of a file.
  test("the lines of what has passed say who by the icon alone, stand in groups, and no row says a time of day or a count of lines", async () => {
    const { Transcript, ItemView: Row } = require("../src/ui/transcript") as typeof import("../src/ui/transcript")
    let k = 0
    const at = () => T0 + ++k * 60_000
    const own = (text: string, from = "Rogue Scientist"): Item => ({ kind: "user", id: `c${++k}`, ts: at(), text, source: "collab", from }) as Item
    const reply = (text: string): Item => ({ kind: "assistant", id: `a${++k}`, ts: at(), text }) as Item
    const items: Item[] = [
      { kind: "user", id: "u0", ts: at(), text: "improve the score", source: "user" } as Item, reply("Started three paths."),
      own('Path "prism" asks you for compute: 2 more local cores', "path prism"), reply("Left prism's cores as they are."),
      { kind: "notice", id: "plateau", ts: at(), level: "info", text: "The best score has hardly moved. Rogue Scientist asked Sim GPT what could explain the results. It was given selected notes of this work and can run nothing. It only thinks; the agent hears its answer when it comes." } as Item,
      own("The best score has hardly moved for 31 min: it was 0.8510 and is 0.8520 now, after 14 attempts."), reply("I will look at how the folds are cut."),
      reply("Now the next idea."),
    ]
    const drawn = (await draw(<box width={90} flexDirection="column"><Transcript items={items} expanded={new Set()} width={90} onToggle={() => {}} pendingIds={new Set()} limit={200} onShowEarlier={() => {}} known={{ delegations: new Map(), outcomes: new Map() }} /></box>, 90, 30)).replace(/\u00a0/g, " ")
    const rows = drawn.split("\n").map(l => l.trimEnd())
    // no row says a time of day, at a width where each of them did
    expect(drawn).not.toMatch(/\d\d:\d\d/)
    const line = (begins: string) => rows.findIndex(r => r.includes(begins))
    const asks = line("asks for compute"), left = line("Left prism"), told = line("has hardly moved for"), look = line("I will look at")
    expect([asks, left, told, look].every(i => i > 0)).toBe(true)
    // a path is named beside its mark; the agent and Rogue Scientist are not: the mark in its two columns, one space, the words
    expect(rows[asks]).toMatch(/◇ prism  asks for compute: 2 more local cores$/)
    expect(rows[left]).toMatch(/^\s+\S  Left prism's cores as they are\.$/); expect(rows[left]).not.toContain("Agent")
    expect(rows[told]).toMatch(/^\s+\S  The best score has hardly moved for 31 min/); expect(drawn).not.toContain("Rogue Scientist  The best")
    // the first line stands right under the heading; a message that came in later has a blank row before it, the agent's answer to it has none
    expect(rows[asks - 1]).toContain("Since then"); expect(left).toBe(asks + 1)
    expect(rows[told - 1]).toBe(""); expect(look).toBe(told + 1)
    // the plateau is said once: the note that other models were asked is not drawn beside the message to the agent
    expect(drawn).not.toContain("Rogue Scientist asked Sim GPT"); expect(drawn.match(/has hardly moved/g)!.length).toBe(1)
    // the row of a file says the file and not how many lines it gained and lost; the count is still worked out for the card of a turn
    const file = (await draw(<Row item={tool("w1", "edit", "ok", { title: "Write src/folds.py", diff: "--- a/src/folds.py\n+++ b/src/folds.py\n+a\n+b\n-c" })} expanded={false} selected={false} width={90} onToggle={() => {}} />, 90, 6)).replace(/\u00a0/g, " ")
    expect(file).toContain("Write src/folds.py"); expect(file).not.toMatch(/\+2|−1/)
  })

  test("a brief is checked like any block: the problem is required, a finding says how far it is known", () => {
    expect(parseBlock('{"type":"brief"}')).toHaveProperty("error")
    const got = parseBlock('{"type":"brief","problem":"Pack 11 squares smaller","baseline":"3.8771 from the archive","findings":[{"text":"rotation helps","status":"observed","evidence":"runs/a.json"},{"text":"a guess"}],"approaches":["annealing",{"name":"gradient","by":"helper","state":"running"}]}') as { block: any }
    expect(got.block.findings.map((f: any) => f.status)).toEqual(["observed", "hypothesis"])
    expect(got.block.approaches.map((a: any) => a.state)).toEqual(["queued", "running"])
    expect(parseBlock('{"type":"brief","problem":"p","findings":[{"text":"x","status":"proven"}]}')).toHaveProperty("error")
  })

  test("a brief's problem, measure and baseline hold a sentence of the person's, up to 1,000 characters", async () => {
    // a task said in 470 characters was refused as a problem, and the Board stayed without a brief (2026-12-14)
    const said = "improve val_bpb of this project. ".repeat(14)
    expect(said.length).toBeGreaterThan(BLOCK_LIMITS.text)
    const ok = parseBlock(JSON.stringify({ type: "brief", problem: said, measure: said, baseline: said }))
    expect(ok).toHaveProperty("block"); expect((ok as any).block.problem).toBe(said.trim())
    expect(parseBlock(JSON.stringify({ type: "brief", problem: "p".repeat(BLOCK_LIMITS.prose + 1) }))).toEqual({ error: `problem is longer than ${BLOCK_LIMITS.prose} characters` })
    // the other rows keep the limit of a text
    expect(parseBlock(JSON.stringify({ type: "brief", problem: "p", budget: "b".repeat(BLOCK_LIMITS.text + 1) }))).toHaveProperty("error")
    // the job gate counts only a brief the Board drew
    const { holdsBrief } = await import("../src/compute/before-job")
    const reply = (brief: object) => JSON.stringify({ kind: "assistant", text: "Here.\n\n```roguescientist\n" + JSON.stringify(brief) + "\n```" })
    expect(holdsBrief(reply({ type: "brief", problem: said }))).toBe(true)
    expect(holdsBrief(reply({ type: "brief", problem: "p".repeat(5000) }))).toBe(false)
    expect(holdsBrief(JSON.stringify({ kind: "assistant", text: 'the word "type":"brief" in a sentence' }))).toBe(false)
    expect(holdsBrief("not json")).toBe(false)
  })

  test("every chart shares one listener on the renderer", async () => {
    const { EventEmitter } = await import("node:events")
    const { onCapabilities } = await import("../src/ui/kit/chart")
    const renderer = new EventEmitter()
    let heard = 0
    const stops = Array.from({ length: 30 }, () => onCapabilities(renderer, () => { heard++ }))
    expect(renderer.listenerCount("capabilities")).toBe(1)
    renderer.emit("capabilities"); expect(heard).toBe(30)
    stops.slice(0, 29).forEach(stop => stop()); renderer.emit("capabilities"); expect(heard).toBe(31)
  })

  test("after the window changes size, the charts are told when the size of a character in pixels is known again", async () => {
    const { EventEmitter } = await import("node:events")
    const { onCapabilities } = await import("../src/ui/kit/chart")
    // the renderer forgets the resolution when the size changes and learns it again later, with no event of its own
    const renderer = Object.assign(new EventEmitter(), { resolution: { width: 1600, height: 900 } as unknown })
    let heard = 0
    const stops = Array.from({ length: 12 }, () => onCapabilities(renderer, () => { heard++ }, 10))
    expect(renderer.listenerCount("resize")).toBe(1)
    renderer.resolution = null; renderer.emit("resize")
    await Bun.sleep(60)
    expect(heard).toBe(0) // not yet known: a chart drawn now would only be drawn in blocks again
    renderer.resolution = { width: 3200, height: 1800 }
    await Bun.sleep(60)
    expect(heard).toBe(12) // every chart once
    await Bun.sleep(40)
    expect(heard).toBe(12) // and the looking has stopped
    stops.forEach(stop => stop())
  })

  test("the brief that counts is the last one in a reply that has finished arriving", () => {
    const brief = (problem: string) => "Here.\n\n```roguescientist\n" + JSON.stringify({ type: "brief", problem }) + "\n```"
    const items = [said("m1", brief("first")), said("m2", "no brief here"), said("m3", brief("second")), said("m4", brief("still arriving"), true)]
    expect(latestBrief(items)?.brief.problem).toBe("second"); expect(latestBrief(items)?.itemId).toBe("m3")
    expect(latestBrief(items.slice(0, 2))?.brief.problem).toBe("first"); expect(latestBrief([said("m", "nothing")])).toBeUndefined()
  })

  test("the brief is drawn with each finding marked by how far it is known, and what is not given is not drawn", async () => {
    const { BriefView } = await import("../src/ui/kit/components")
    const full = await draw(<BriefView brief={{ type: "brief", problem: "Pack 11 squares smaller", baseline: "3.8771", approaches: [{ name: "annealing", state: "running", by: "Codex" }], rejected: [], data: [], next: ["try rotation"], findings: [{ text: "rotation helps", status: "verified", evidence: "runs/a.json" }, { text: "corners matter", status: "hypothesis" }] } as never} width={70} />, 70, 20)
    expect(full).toContain("Pack 11 squares smaller"); expect(full).toContain("3.8771"); expect(full).toContain("annealing")
    expect(full.replace(/\u00a0/g, " ")).toContain("a guess"); expect(full.replace(/\u00a0/g, " ")).toContain("checked by the agent") // who checked is said: it was not Rogue Scientist expect(full).toContain("runs/a.json"); expect(full).toContain("try rotation")
    expect(full).not.toContain("Budget"); expect(full).not.toContain("Stopped"); expect(full).not.toContain("\u2014")
  })

  test("a number in a brief is never cut in two at the end of a row, and in the conversation a brief is not drawn", async () => {
    const { BriefView, BlockView } = await import("../src/ui/kit/components")
    const brief = { type: "brief", title: "Fresh packings", problem: "Find smaller squares", measure: "validator side", baseline: "Verified full score 22.150005504170053. Baseline sides are about 5.8244446, 7.9457710 and 9.8824510.", budget: "three minutes", approaches: [{ name: "shifts", state: "running", why: "new contacts" }], rejected: [], data: [], next: ["rerun"], findings: [{ text: "side 5.8244446001 at best,\nnot a gain", status: "observed", evidence: "scratch/a.tsv" }] } as never
    for (const width of [58, 62, 66, 70, 74, 78]) {
      const drawn = (await draw(<BriefView brief={brief} width={width} />, width, 24)).replace(/\u00a0/g, " ")
      for (const n of ["22.150005504170053", "5.8244446,", "7.9457710", "9.8824510", "5.8244446001"]) expect(drawn).toContain(n)
      expect(drawn).toContain("seen once"); expect(drawn).toContain("scratch/a.tsv")
    }
    // where it was handed over, in the conversation, a brief is not drawn at all: the reply above it said the same and the whole is on the Board
    expect((await draw(<BlockView block={brief} width={70} />, 70, 24)).trim()).toBe("")
  })

  test("what a Laboratory conversation is told keeps a local score apart from a leaderboard, forbids submitting, and its example is a valid brief", () => {
    expect(LAB_HINT).toContain("leaderboard"); expect(LAB_HINT).not.toContain("\u2014"); expect(REPLY_HINT).not.toContain("brief")
    // "Need from you:" holds a goal, as the keeper does it (waitsForPerson), and is not said to end one (an outside review, 2026-12-15)
    expect(LAB_HINT).toContain('"Need from you:" and what only the person can give holds the goal and does not end it: you are not asked to go on until the person has written, and paths at work go on. Three end it: "Paused by you:"')
    expect(LAB_HINT).not.toContain("Four last lines end a goal")
    // what a reached score ends is said as it is done: the keeping, the sub agents at work and their jobs (the person, 2026-12-15)
    expect(LAB_HINT).toContain("Rogue Scientist stops keeping you at the work, ends the sub agents at work for it and stops the jobs they started")
    expect(LAB_HINT).toContain("However a goal ends, Rogue Scientist ends the sub agents at work for it then and stops the jobs they started; your own jobs go on.")
    // How the rows of a brief are written, for someone who reads only the card (the person, 2026-12-09, wanted the
    // lead instructed to write better briefs: no new fields, only a better way of writing them)
    expect(LAB_HINT).toContain("Write the brief for someone who has never seen this problem and reads only the card. Each row says one thing that no other row says.")
    expect(LAB_HINT).toContain('The "problem" says what the problem is: what is given, what has to be found, and what makes it hard, in plain words and with no score in it.')
    expect(LAB_HINT).toContain('a row left out shows as "pending" on the card')
    // A score that someone else has is no goal (the person's rule, 2026-12-09: that someone already has a score
    // does not make it the goal): it is a fact, given as "known", which ends nothing
    expect(LAB_HINT).toContain('"target" only when the person named a score at which the work is to stop.')
    expect(LAB_HINT).toContain("A score that someone else has reached is no target either, and it is not the goal: the person wants the work driven by curiosity about the problem and by its measure")
    expect(LAB_HINT).toContain('Where a best result of others is known, give it as "known": it ends nothing, Rogue Scientist tells it to no path')
    expect(LAB_HINT).not.toContain("or the problem has a known best one")
    // the first brief written under this named the leaderboard's best in "baseline" and gave no "known" (a live run, 2026-12-09)
    expect(LAB_HINT).toContain('The number goes in the goal as that field of its own, beside "better" (for example "better":"lower","known":22.0351), also when the person set the goal themselves')
    expect(parseBlock('{"type":"brief","title":"Squares","problem":"p","goal":{"objective":"find the tightest packings","better":"lower","known":22.0351}}')).toMatchObject({ block: { goal: { objective: "find the tightest packings", better: "lower", known: 22.0351 } } })
    expect(LAB_HINT).not.toContain("the number to beat")
    const example = /\{"type":"brief".*\}(?=\. Only)/.exec(LAB_HINT)?.[0]
    expect(example).toBeDefined()
    expect(parseBlock(example!.replace(/"([a-z]+)(\|[a-z]+)+"/g, '"$1"'))).toHaveProperty("block")
  })
})
