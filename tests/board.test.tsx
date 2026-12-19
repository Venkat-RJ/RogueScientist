/**
 * The board: the checks on what an agent may name (src/core/blocks.ts), the reading of the files it names
 * (src/board/feed.ts), what is drawn from them (src/ui/kit/board.ts, src/ui/board-pane.tsx), and the pane Rogue Scientist
 * opens beside the conversation (src/boot.ts).
 */
import { afterAll, afterEach, describe, expect, spyOn, test } from "bun:test"
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { boot } from "../src/boot"
import { FEED_LIMITS, Feed, groupRuns, parseRow, pickPictures, splitDelimited, type Run, type SourceData } from "../src/board/feed"
import { bestRow, readScoreFile } from "../src/board/judge"
import { rowHash } from "../src/board/row-identity"
import { FEEDBACK_LAYOUT, FEEDBACK_OPENING, boardProblems, dataFiles, feedbackText, refusedBoards, seenHint } from "../src/board/feedback"
import { boardFacts, layoutProblems } from "../src/board/seen"
import { boardText } from "../src/ui/board-text"
import { addedByOthers, helperScoreHint, isScoreFile, triedHere } from "../src/board/memory"
import { inflateSync } from "node:zlib"
import type { Item } from "../src/core/types"
import { BLOCKS_HINT, BLOCK_LIMITS, latestBoard, parseBlock, parsePartial, sourceProblem, type Board, type Panel } from "../src/core/blocks"
import { bestSoFar, boardShown, boardTotals, columnAll, medianOf, panelLine, pictureSources, sameDecimals, scoreFileFault, scorePanel, shortAll, spreadSources, thin, thinAt, wideSources } from "../src/ui/kit/board"
import { HEAT_MOST, barsView, heatmapView, imagesView, squaresView } from "../src/ui/kit/cells"
import { attemptsOf, scoreView } from "../src/ui/kit/score-view"
import { RUNS_SHOWN, metricsView, metricsWarnings, runsView } from "../src/ui/kit/runs"
import { plotView } from "../src/ui/kit/plot"
import { SCORE_FILE } from "../src/core/name"
import { numbers, oddNotes, panelData, rowsOf, sourcesOf, statsOf, waiting, waitingOf } from "../src/board/panels"
import { bestSteps, beyond, breaksOf, onlyCounted, readScore } from "../src/board/score"
import { clock, precise, preciseAll, written } from "../src/core/format"
import { scaleEnds, tableLines, wrapText } from "../src/ui/kit/layout"
import { encodePng, hexRgb, lightness, mixRgb, rasterPlot, rasterShapes, rasterTiles, rgbHex, scaleOf, shapesPlace, smooth, ticks } from "../src/ui/kit/raster"
import { THEMES } from "../src/config/theme"
import { RUNS, stepOf } from "../tools/board-demo"
import { tempDir, until } from "./helpers"

const { testRender } = await import("@opentui/react/test-utils")
const { act, useState } = await import("react")
const { BlockView } = await import("../src/ui/kit/components")
const { BoardView, attemptLines, barText, boardFooter, boardRoom, captionOf, heatRows, heatTall, imagesLayout, imagesPlan, numberIn, plotHeightFor, saveSeen } = await import("../src/ui/board-pane")
const { Chart, chartExtra, legendItems, legendRows, markRow, snapScale, tickLabels, tickRows } = await import("../src/ui/kit/chart")

const W = (s: string) => Bun.stringWidth(s)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const open: Array<{ renderer: { destroy(): void } }> = []
afterEach(() => { for (const t of open.splice(0)) { try { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; act(() => t.renderer.destroy()) } catch { /* already gone */ } } })
async function draw(node: React.ReactNode, width = 80, height = 40): Promise<string> {
  let t!: Awaited<ReturnType<typeof testRender>>
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  await act(async () => { t = await testRender(<box width={width} height={height}>{node}</box>, { width, height }); await sleep(0) })
  open.push(t)
  await act(async () => { await sleep(0) }); await t.renderOnce()
  return t.captureCharFrame().split("\n").map(l => l.trimEnd()).join("\n").replace(/\n+$/, "")
}

const fence = (o: unknown) => "```roguescientist\n" + JSON.stringify(o) + "\n```"
const SRC = "runs/*/metrics.jsonl"
const BOARD = { type: "board", title: "Sweep", panels: [
  { type: "metrics", source: SRC, items: [{ label: "best", column: "val_acc", take: "max" }, { label: "steps", take: "count" }] },
  { type: "runs", source: SRC, metric: "val_acc", goal: "max", show: ["lr"] },
  { type: "plot", title: "Loss", source: SRC, y: "loss", x: "step" },
] }
const board = () => { const p = parseBlock(JSON.stringify(BOARD)); if (!("block" in p) || p.block.type !== "board") throw new Error("not a board"); return p.block }
const panelOf = <T extends Panel["type"]>(type: T) => board().panels.find(p => p.type === type) as Extract<Panel, { type: T }>

/** A directory with the files a program would write, and the feed that reads them. */
function place(files: Record<string, string> = {}) {
  const dir = tempDir("roguescientist-board-")
  const write = (rel: string, text: string, add = false) => { mkdirSync(join(dir, rel, ".."), { recursive: true }); (add ? appendFileSync : writeFileSync)(join(dir, rel), text) }
  for (const [rel, text] of Object.entries(files)) write(rel, text)
  return { dir, write, feed: new Feed(dir) }
}
const jsonl = (rows: object[]) => rows.map(r => JSON.stringify(r)).join("\n") + "\n"
/** What a feed would hold of runs given as rows, without a file: for what is drawn from data. */
const data = (runs: Record<string, Array<Record<string, number | string>>>, extra: Partial<SourceData> = {}, mtime = 1000): SourceData => ({
  runs: Object.entries(runs).map(([name, rows]): Run => ({ name, table: { columns: [...new Set(rows.flatMap(r => Object.keys(r)))], rows, total: rows.length, cut: false, mtime, files: 1 } })), more: 0, ...extra,
})
const demo = (steps: number) => data(Object.fromEntries(RUNS.map(r => [r.name, Array.from({ length: steps }, (_, i) => stepOf(r, i + 1))])))
/** A Rogue Scientist home of its own, for what reads one (the rows a judge disproved): never the person's. */
function ownHome<T>(run: (home: string) => T): T {
  const was = process.env.ROGUESCIENTIST_HOME, home = tempDir("roguescientist-home-")
  process.env.ROGUESCIENTIST_HOME = home
  try { return run(home) } finally { if (was === undefined) delete process.env.ROGUESCIENTIST_HOME; else process.env.ROGUESCIENTIST_HOME = was }
}

describe("a board as an agent hands it over", () => {
  test("is read with its panels, and one column may be given as it is", () => {
    const b = board()
    expect(b.title).toBe("Sweep"); expect(b.panels.map(p => p.type)).toEqual(["metrics", "runs", "plot"])
    expect(panelOf("plot")).toMatchObject({ y: ["loss"], x: "step", source: SRC }); expect(panelOf("runs")).toMatchObject({ metric: "val_acc", goal: "max", show: ["lr"] })
    expect(panelOf("metrics").items).toEqual([{ label: "best", column: "val_acc", take: "max" }, { label: "steps", column: undefined, take: "count" }])
    expect(sourcesOf(b)).toEqual([SRC])
  })
  test("names only places under the conversation's directory", () => {
    for (const ok of ["a.csv", "runs/a/log.jsonl", "runs/*/log.jsonl", "scratch/*/*.tsv", "out/r?.csv", "a b/c.tsv"]) expect(sourceProblem(ok)).toBeUndefined()
    for (const bad of ["/etc/passwd", "~/secrets.csv", "../other/a.csv", "runs/../../a.csv", "runs/**/a.csv", "runs\\a.csv", "C:/a.csv", "runs//a.csv", "runs/{a,b}.csv", "runs/[ab].csv", "x".repeat(BLOCK_LIMITS.path + 1)]) expect(sourceProblem(bad)).toBeString()
    const refused = (source: string) => parseBlock(JSON.stringify({ type: "board", panels: [{ type: "plot", source, y: "loss" }] }))
    expect(refused("../a.csv")).toEqual({ error: "panel 1: source must stay under the conversation's directory" })
    expect(refused("/var/log/x.csv")).toMatchObject({ error: expect.stringContaining("not one from the root") })
    // "./runs/a.csv" is the same place as "runs/a.csv"
    expect(refused("./runs/a.csv")).toMatchObject({ block: { panels: [{ source: "runs/a.csv" }] } })
  })
  test("is refused when a panel is not one, asks for nothing to take, or there are too many", () => {
    const one = (panel: unknown) => parseBlock(JSON.stringify({ type: "board", panels: [panel] }))
    expect(one({ type: "button", source: "a.csv" })).toEqual({ error: 'panel 1: "button" is not a kind of panel' })
    expect(one({ type: "runs", source: "a.csv", metric: "loss" })).toMatchObject({ error: expect.stringContaining("goal must be one of min, max") })
    expect(one({ type: "metrics", source: "a.csv", items: [{ label: "best", take: "min" }] })).toEqual({ error: "panel 1: item 1 needs a column to take the min value of" })
    expect(one({ type: "plot", source: "a.csv", y: ["a", "b", "c", "d", "e"] })).toMatchObject({ error: expect.stringContaining("more than 4") })
    expect(one({ type: "plot", y: "loss" })).toEqual({ error: "panel 1: source is missing" })
    expect(one({ type: "plot", source: "a.csv", y: "loss", scale: "log", smooth: 0.6 })).toMatchObject({ block: { panels: [{ scale: "log", smooth: 0.6 }] } })
    expect(one({ type: "plot", source: "a.csv", y: "loss", scale: "cubic" })).toEqual({ error: "panel 1: scale must be one of linear, log" })
    for (const smooth of [1, -0.1, "much"]) expect(one({ type: "plot", source: "a.csv", y: "loss", smooth })).toEqual({ error: "panel 1: smooth must be a number from 0 to 0.99" })
    expect(one({ type: "plot", source: "a.csv", y: "loss", goal: "down" })).toEqual({ error: "panel 1: goal must be one of min, max" })
    expect(parseBlock(JSON.stringify({ type: "board", panels: Array.from({ length: BLOCK_LIMITS.panels + 1 }, () => ({ type: "plot", source: "a.csv", y: "v" })) }))).toMatchObject({ error: expect.stringContaining("more than") })
    expect(parseBlock(JSON.stringify({ type: "board", panels: [] }))).toEqual({ error: "panels is empty" })
  })
  test("is told to agents, and is read while it is still arriving", () => {
    expect(BLOCKS_HINT).toContain('"type":"board"'); expect(BLOCKS_HINT).not.toContain("—")
    const whole = JSON.stringify(BOARD), half = whole.slice(0, whole.indexOf('{"type":"runs"') + 5)
    expect(parsePartial(half)).toMatchObject({ type: "board", panels: [{ type: "metrics" }] })
  })
  test("is found in a conversation: the last one counts, one still arriving does not, and old ones can be left out", () => {
    const say = (id: string, text: string, streaming = false): Item => ({ kind: "assistant", id, ts: 1, text, streaming })
    const first = fence(BOARD), second = fence({ ...BOARD, title: "Second" })
    expect(latestBoard([say("a", "no board here")])).toBeUndefined()
    expect(latestBoard([say("a", `One.\n\n${first}`), say("b", "text"), say("c", `Two.\n\n${second}\n\nGo.`)])).toMatchObject({ itemId: "c", board: { title: "Second" } })
    expect(latestBoard([say("a", first), say("b", second, true)])).toMatchObject({ itemId: "a", board: { title: "Sweep" } })
    expect(latestBoard([say("a", first), { kind: "user", id: "u", ts: 2, text: "next", source: "user" } as Item, say("b", "nothing")], 1)).toBeUndefined()
    // a block that fails its checks is not a board
    expect(latestBoard([say("a", fence({ type: "board", panels: [{ type: "plot", source: "/etc/x", y: "v" }] }))])).toBeUndefined()
  })
})

describe("reading the files a board names", () => {
  test("one panel that cannot be read does not cost the board: the others are drawn, the one left out is named, and the agent is told its number", () => {
    const { panelNumber } = require("../src/core/blocks") as typeof import("../src/core/blocks")
    const { boardProblems } = require("../src/board/feedback") as typeof import("../src/board/feedback")
    const text = JSON.stringify({ type: "board", title: "Search", panels: [
      { type: "plot", title: "A", source: "a.jsonl", y: ["loss"] },
      { type: "runs", title: "no metric", source: "a.jsonl" },
      { type: "plot", title: "B", source: "b.jsonl", y: ["loss"] },
    ] })
    const got = parseBlock(text) as { block: Board }
    expect(got.block.panels.map(p => p.title)).toEqual(["A", "B"]); expect(got.block.left).toEqual([{ panel: 2, why: "panel 2: metric is missing" }])
    expect([0, 1].map(i => panelNumber(got.block, i))).toEqual([1, 3])
    const said = boardProblems(got.block, () => ({ runs: [], more: 0 }), true).map(p => p.text)
    expect(said[0]).toBe("Panel 2 was left out, and the other panels are drawn: metric is missing."); expect(said[2]).toStartWith("Panel 3 (B")
    // a board of which nothing can be drawn is still refused, with the first reason
    expect(parseBlock(JSON.stringify({ type: "board", panels: [{ type: "runs", source: "a.jsonl" }] }))).toEqual({ error: "panel 1: metric is missing" })
    // the score panel reads the column "score" when none is named, as the score file has it
    const score = parseBlock(JSON.stringify({ type: "board", panels: [{ type: "score", source: "scratch/score.jsonl", goal: "min" }] })) as { block: Board }
    expect(score.block.panels[0]).toMatchObject({ type: "score", column: "score" }); expect(score.block.left).toBeUndefined()
  })
  test("seconds since 1970 that two programs wrote a little out of order are still read as times along the bottom", () => {
    const t0 = 1796497829.8, at = [0, 1, 0.5, 2, 3, 4, 5, 6].map(d => t0 + d * 30) // the third row was written before the second
    const view = plotView({ type: "plot", source: "s.jsonl", y: ["score"], x: "time" }, data({ s: at.map((time, i) => ({ time, score: 10 - i })) }))
    expect(view.marks.length).toBeGreaterThan(1)
    for (const m of view.marks) expect(m.label).toMatch(/^\d\d:\d\d(:\d\d)?$/)
  })
  test("a file two panels name, one by a pattern and one by its path, is counted anew for both when it grows", async () => {
    const { write, feed } = place({ "runs/a/log.jsonl": "" })
    const sources = ["runs/*/log.jsonl", "runs/a/log.jsonl"], t = Date.now()
    await feed.refresh(sources, t)
    expect(sources.map(s => feed.data(s).runs[0]?.table.total)).toEqual([0, 0])
    write("runs/a/log.jsonl", '{"step":1,"loss":2}\n{"step":2,"loss":1}\n', true)
    expect(await feed.refresh(sources, t + 100)).toBe(true)
    expect(sources.map(s => feed.data(s).runs[0]?.table.total)).toEqual([2, 2]) // the second source was left at 0 rows before
  })
  test("an in-place correction of the same length replaces rows, and subsequent appends extend them", async () => {
    const path = "log.jsonl", { dir, feed, write } = place({ [path]: '{"loss":2}\n{"loss":1' })
    const file = join(dir, path)
    utimesSync(file, 1000, 1000)
    await feed.refresh([path])
    expect(feed.data(path).runs[0]!.table.rows).toEqual([{ loss: 2 }])

    write(path, '{"loss":3}\n{"loss":4')
    utimesSync(file, 1001, 1001)
    expect(await feed.refresh([path])).toBe(true)
    expect(feed.data(path).runs[0]!.table.rows).toEqual([{ loss: 3 }])
    expect(await feed.refresh([path])).toBe(false)

    write(path, '}\n{"loss":5}\n', true)
    expect(await feed.refresh([path])).toBe(true)
    const t = feed.data(path).runs[0]!.table
    expect(t.rows).toEqual([{ loss: 3 }, { loss: 4 }, { loss: 5 }])
    expect(t.stats?.get("loss")).toMatchObject({ count: 3, min: 3, last: 5 })
  })
  test("JSON lines: one row for each object, figures one level down under their own name", async () => {
    const { feed } = place({ "log.jsonl": jsonl([{ step: 1, loss: 2.5, phase: "warm" }, { step: 2, loss: 1.5, val: { acc: 0.4 }, ok: true, skip: null, list: [1, 2] }]) + "not json\n[1,2]\n" })
    expect(await feed.refresh(["log.jsonl"])).toBe(true)
    const [run] = feed.data("log.jsonl").runs
    expect(run!.name).toBe("log.jsonl"); expect(run!.table.columns).toEqual(["step", "loss", "phase", "val.acc", "ok"]); expect(run!.table.total).toBe(2)
    expect(run!.table.rows).toEqual([{ step: 1, loss: 2.5, phase: "warm" }, { step: 2, loss: 1.5, "val.acc": 0.4, ok: "true" }])
  })
  test("NaN and the infinities as Python writes them are numbers: a run that diverged keeps its rows, numbered as in its file", async () => {
    // json.dumps writes a loss that diverged as a bare NaN, which JSON.parse refuses: a log of five steps was read as two rows
    expect(parseRow('{"step": 3, "loss": NaN, "note": "NaN in words, \\"Infinity\\" quoted"}')).toEqual({ step: 3, loss: NaN, note: 'NaN in words, "Infinity" quoted' })
    expect(parseRow("[Infinity, -Infinity]")).toEqual([Infinity, -Infinity]); expect(parseRow('{"loss": NaNa}')).toBeUndefined(); expect(parseRow("not json")).toBeUndefined()
    const { feed } = place({ "log.jsonl": '{"step": 1, "loss": 2.5}\n{"step": 2, "loss": 1.9}\nhalf a line\n{"step": 3, "loss": NaN}\n{"step": 4, "loss": NaN}\n{"step": 5, "loss": Infinity, "grad": -Infinity}\n', "a.csv": "step,loss\n1,0.5\n2,nan\n3,inf\n4,-Infinity\n" })
    await feed.refresh(["log.jsonl", "a.csv"])
    const t = feed.data("log.jsonl").runs[0]!.table
    expect(t.total).toBe(5); expect(t.rows.map(r => r.loss)).toEqual([2.5, 1.9, NaN, NaN, Infinity]); expect(t.rows[4]!.grad).toBe(-Infinity)
    // every line that holds something is a row of the file, the one that is not JSON too: as the judge and the agent count them
    expect(t.lines).toEqual([1, 2, 4, 5, 6]); expect(numbers(t, "loss")).toEqual([2.5, 1.9])
    expect(t.stats!.get("loss")).toMatchObject({ count: 5, min: 1.9, max: 2.5, bad: 3, badAt: 4, before: 2 })
    expect(feed.data("a.csv").runs[0]!.table.rows.map(r => r.loss)).toEqual([0.5, NaN, Infinity, -Infinity]); expect(feed.data("a.csv").runs[0]!.table.lines).toEqual([1, 2, 3, 4])
  })
  test("a long file is counted whole: the lowest and highest of a column and how many rows, those no longer held among them", async () => {
    const saved = { ...FEED_LIMITS }
    try {
      Object.assign(FEED_LIMITS, { rows: 200 })
      // a score file of 25,000 rows said "best so far 100, tried 20,000": the best, 1, was row 11
      const { feed, dir } = place({ [SCORE_FILE]: jsonl(Array.from({ length: 2500 }, (_, i) => ({ score: i === 10 ? 1 : 100, goal: "min" }))) })
      await feed.refresh([SCORE_FILE])
      const d = feed.data(SCORE_FILE), t = d.runs[0]!.table
      expect(t.cut).toBe(true); expect(t.rows.length).toBeLessThanOrEqual(1200); expect(t.total).toBe(2500); expect(t.lines!.at(-1)).toBe(2500)
      expect(t.stats!.get("score")).toMatchObject({ count: 2500, min: 1, minAt: 11, max: 100 })
      const v = scoreView(scorePanel(d)!, d)
      expect(v.figures.map(f => [f.label, f.value])).toEqual([["best so far", "1"], ["tried", "2,500"]])
      expect(v.plot.lines[0]!.values.every(x => x === 1)).toBe(true) // the best line starts from the best of the rows no longer held
      // the judge, the board and the memory of the directory name the same best row
      ownHome(() => { expect(bestRow(dir)).toMatchObject({ best: { n: 11, score: 1 }, tried: 2500 }); expect(triedHere(dir)).toContain("2,500 attempts, lower is better. The best is 1.") })
    } finally { Object.assign(FEED_LIMITS, saved) }
  })
  test("CSV and TSV: a header row, quoted cells, and a first row of figures that is already data", async () => {
    expect(splitDelimited('a,"b,c","say ""hi""",', ",")).toEqual(["a", "b,c", 'say "hi"', ""])
    const { feed } = place({ "a.csv": 'step,loss,note\r\n1,2.5,"warm, slow"\r\n2,1e-3,\r\n', "b.tsv": "trial\tside\tstatus\n1\t16.889730105387768\tdiscard\n", "c.csv": "1,2.5\n2,1.5\n" })
    await feed.refresh(["a.csv", "b.tsv", "c.csv"])
    expect(feed.data("a.csv").runs[0]!.table.rows).toEqual([{ step: 1, loss: 2.5, note: "warm, slow" }, { step: 2, loss: 0.001 }])
    expect(feed.data("b.tsv").runs[0]!.table.rows).toEqual([{ trial: 1, side: 16.889730105387768, status: "discard" }])
    expect(feed.data("c.csv").runs[0]!.table).toMatchObject({ columns: ["column 1", "column 2"], rows: [{ "column 1": 1, "column 2": 2.5 }, { "column 1": 2, "column 2": 1.5 }] })
  })
  test("only what was added is read, and a line is taken when it is whole", async () => {
    const { feed, write } = place({ "log.jsonl": jsonl([{ step: 1, loss: 2 }]) })
    await feed.refresh(["log.jsonl"])
    expect(await feed.refresh(["log.jsonl"])).toBe(false) // nothing was written: nothing changed
    write("log.jsonl", '{"step":2,"lo', true)
    await feed.refresh(["log.jsonl"])
    expect(feed.data("log.jsonl").runs[0]!.table.total).toBe(1) // half a line is not a row
    write("log.jsonl", 'ss":1.5}\n{"step":3,"loss":1}\n', true)
    expect(await feed.refresh(["log.jsonl"])).toBe(true)
    expect(numbers(feed.data("log.jsonl").runs[0]!.table, "loss")).toEqual([2, 1.5, 1])
    // written anew and shorter: read from its beginning again
    write("log.jsonl", jsonl([{ step: 1, loss: 9 }]))
    await feed.refresh(["log.jsonl"])
    expect(numbers(feed.data("log.jsonl").runs[0]!.table, "loss")).toEqual([9])
  })
  test("a pattern names runs: a run is what its first wildcard stands for", async () => {
    expect(groupRuns("runs/*/log.jsonl", ["runs/b/log.jsonl", "runs/a/log.jsonl"])).toEqual([{ name: "a", files: ["runs/a/log.jsonl"] }, { name: "b", files: ["runs/b/log.jsonl"] }])
    expect(groupRuns("out/*.tsv", ["out/r10.tsv", "out/r2.tsv"]).map(g => g.name)).toEqual(["r2", "r10"]) // numbered names in the order of their numbers, without what they all end in
    expect(groupRuns("a.csv", ["a.csv"])).toEqual([{ name: "a.csv", files: ["a.csv"] }]); expect(groupRuns("a.csv", [])).toEqual([])
    // several files of one directory are one run, read in the order of their names: what a solver writes that starts a new file for every attempt
    const { feed, write } = place({ "scratch/codex/r2.tsv": "trial\tside\n3\t16.5\n", "scratch/codex/r1.tsv": "trial\tside\n1\t17\n2\t16.9\n", "scratch/claude/r1.tsv": "trial\tside\tnote\n1\t16.8\tx\n" })
    await feed.refresh(["scratch/*/*.tsv"])
    const d = feed.data("scratch/*/*.tsv")
    expect(d.runs.map(r => [r.name, r.table.files, numbers(r.table, "side")])).toEqual([["claude", 1, [16.8]], ["codex", 2, [17, 16.9, 16.5]]])
    expect(d.runs[0]!.table.columns).toEqual(["trial", "side", "note"])
    // a file that appears later joins its run at the next look at the directory
    write("scratch/codex/r3.tsv", "trial\tside\n4\t16.4\n")
    await feed.refresh(["scratch/*/*.tsv"], Date.now() + FEED_LIMITS.rescan + 1)
    expect(numbers(feed.data("scratch/*/*.tsv").runs[1]!.table, "side")).toEqual([17, 16.9, 16.5, 16.4])
  })
  test("a file that is not there yet is waited for, not an error; one that goes away is let go", async () => {
    const { feed, write, dir } = place()
    expect(await feed.refresh(["runs/*/m.jsonl", "later.csv"])).toBe(true)
    expect(feed.data("runs/*/m.jsonl")).toEqual({ runs: [], more: 0 }); expect(feed.data("later.csv")).toEqual({ runs: [], more: 0 }); expect(feed.data("never asked for")).toEqual({ runs: [], more: 0 })
    write("later.csv", "a,b\n1,2\n")
    await feed.refresh(["runs/*/m.jsonl", "later.csv"])
    expect(feed.data("later.csv").runs).toHaveLength(1)
    const { rmSync } = await import("node:fs"); rmSync(join(dir, "later.csv"))
    await feed.refresh(["runs/*/m.jsonl", "later.csv"])
    expect(feed.data("later.csv").runs).toEqual([])
  })
  test("nothing is read through a link that leads out of the conversation's directory", async () => {
    const outside = tempDir("roguescientist-outside-")
    writeFileSync(join(outside, "secret.csv"), "key,value\n1,42\n"); mkdirSync(join(outside, "dir")); writeFileSync(join(outside, "dir", "m.csv"), "a\n7\n")
    const { feed, dir } = place({ "mine.csv": "a\n1\n" })
    symlinkSync(join(outside, "secret.csv"), join(dir, "link.csv")); symlinkSync(join(outside, "dir"), join(dir, "linked"))
    await feed.refresh(["link.csv", "linked/m.csv", "*.csv", "mine.csv"])
    expect(feed.data("link.csv").runs).toEqual([]); expect(feed.data("linked/m.csv").runs).toEqual([])
    expect(feed.data("*.csv").runs.map(r => r.name)).toEqual(["mine"]); expect(feed.data("mine.csv").runs).toHaveLength(1)
  })
  test("is bounded: the later part of a large file, the latest of many rows and runs, and text without control codes", async () => {
    const saved = { ...FEED_LIMITS }
    try {
      Object.assign(FEED_LIMITS, { first: 600, rows: 20, runs: 2 })
      const big = "step,loss\n" + Array.from({ length: 2000 }, (_, i) => `${i + 1},${(2000 - i) / 1000}`).join("\n") + "\n"
      const { feed } = place({ "big.csv": big, "r/a.csv": "v\n1\n", "r/b.csv": "v\n2\n", "r/c.csv": "v\n3\n", "odd.jsonl": jsonl([{ name: "\u001b[31mred\u001b[0m\u0007 text", v: 1 }]) })
      await feed.refresh(["big.csv", "r/*.csv", "odd.jsonl"])
      const t = feed.data("big.csv").runs[0]!.table
      expect(t.cut).toBe(true); expect(t.columns).toEqual(["step", "loss"]) // the names of the columns are still the first line's
      expect(t.rows[t.rows.length - 1]).toEqual({ step: 2000, loss: 0.001 }); expect(t.rows.length).toBeLessThan(120); expect(t.rows.every(r => typeof r.step === "number" && typeof r.loss === "number")).toBe(true)
      expect(feed.data("r/*.csv")).toMatchObject({ more: 1, runs: [{ name: "b" }, { name: "c" }] })
      expect(feed.data("odd.jsonl").runs[0]!.table.rows[0]!.name).toBe("red text")
    } finally { Object.assign(FEED_LIMITS, saved) }
  })
})

describe("what is drawn from the rows", () => {
  test("figures keep the digits that tell two results apart", () => {
    expect(precise(16.889730105387768)).toBe("16.88973011"); expect(precise(16.889730095)).not.toBe(precise(16.889730105)); expect(precise(12000)).toBe("12,000"); expect(precise(0.9)).toBe("0.9")
    // a run that diverged says so in its figures: NaN, not nothing
    expect(precise(1.5e-9)).toBe("1.5e-9"); expect(precise(NaN)).toBe("NaN"); expect(precise(-Infinity)).toBe("-Infinity")
    // the two ends of a scale are never written as the same number
    const [top, bottom] = scaleEnds(16.88973010538, 16.88973010537)
    expect(top).not.toBe(bottom); expect(scaleEnds(2.226, 0.227)).toEqual(["2.226", "0.227"]); expect(scaleEnds(3, 3)).toEqual(["3", "3"])
  })
  test("the best value so far, and a long line as a shorter one with the same lowest and highest", () => {
    expect(bestSoFar([5, 7, 3, 4, 1], "min")).toEqual([5, 5, 3, 3, 1]); expect(bestSoFar([1, 3, 2], "max")).toEqual([1, 3, 3]); expect(bestSoFar([], "min")).toEqual([])
    const long = Array.from({ length: 10_000 }, (_, i) => Math.sin(i / 50) + (i === 4321 ? 9 : 0))
    const short = thin(long, 200)
    expect(short.length).toBeLessThanOrEqual(200); expect(Math.max(...short)).toBe(Math.max(...long)); expect(Math.min(...short)).toBe(Math.min(...long)); expect(thin([1, 2, 3], 200)).toEqual([1, 2, 3])
  })
  test("a panel says in words why it has nothing to draw yet", () => {
    const plot = panelOf("plot"), one = { ...plot, source: "log.jsonl" }
    expect(waiting(plot, { runs: [], more: 0 })).toBe("Waiting for files: nothing matches runs/*/metrics.jsonl yet.")
    expect(waiting(one, { runs: [], more: 0 })).toBe("Waiting for log.jsonl: the file is not there yet.")
    expect(waiting(plot, { runs: [], more: 0, error: "Could not read x: denied" })).toBe("Could not read x: denied")
    expect(waiting(plot, data({ a: [] }))).toBe("Waiting for rows: the file has none yet.")
    expect(waiting(plot, data({ a: [{ step: 1, Loss: 2 }], b: [{ step: 1, acc: 1 }] }))).toBe('No numbers in column "loss" yet. Columns there: step, Loss, acc.')
    expect(waiting(plot, data({ a: [{ loss: "high" }] }))).toContain('No numbers in column "loss"')
    expect(waiting(plot, demo(3))).toBeUndefined()
  })
  test("lines: one for each column of one run, one for each run when there are several", () => {
    const one = plotView({ type: "plot", source: "a.jsonl", y: ["loss", "val_acc", "missing"] }, data({ a: [{ loss: 2, val_acc: 0.1 }, { loss: 1, val_acc: 0.5 }] }))
    expect(one.series).toEqual([{ name: "loss", values: [2, 1] }, { name: "val_acc", values: [0.1, 0.5] }]); expect(one).toMatchObject({ y: "loss, val_acc, missing", count: 2, notes: [] })
    const many = plotView(panelOf("plot"), demo(10))
    expect(many.series.map(s => s.name)).toEqual(RUNS.map(r => r.name)); expect(many.series[0]!.values).toHaveLength(10); expect(many).toMatchObject({ x: "step", y: "loss", count: 10 })
    // more runs than a chart can tell apart by colour: every run is drawn, the last by name in colour and the rest in grey, and that is said
    const six = plotView({ type: "plot", source: SRC, y: ["v", "w"], best: "min" }, data(Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`r${i + 1}`, [{ v: 5 - i, w: 1 }, { v: 9, w: 1 }, { v: 1, w: 1 }]]))))
    expect(six.series.map(s => s.name)).toEqual(["r3", "r4", "r5", "r6"]); expect(six.series[0]!.values).toEqual([3, 3, 1]); expect(six.y).toBe("best v so far")
    expect(six.others!.map(l => l.name)).toEqual(["r1", "r2"])
    expect(six.notes).toEqual(["every run is drawn: in colour the last 4 by name, the other 2 in grey", "with several runs, one column is drawn: v"])
    // a sweep of 16 (Experiment 011): with a goal, the runs that reached the best values have the colours, in the order of their names, and the scale holds the grey ones
    const sweep = data(Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`w${i}`, [{ step: 0, acc: 50 }, { step: 1, acc: 50 + ((i * 7) % 16) * 3 }]])))
    const top = plotView({ type: "plot", source: SRC, y: ["acc"], x: "step", goal: "max" }, sweep)
    expect(top.lines.map(l => l.name)).toEqual(["w2", "w4", "w9", "w11"]); expect(top.others).toHaveLength(12)
    expect(top.notes).toEqual(["every run is drawn: in colour the 4 that reached the highest acc, the other 12 in grey"])
    expect(top.range).toEqual({ lo: 50, hi: 95 })
    const losses = data(Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`w${i}`, [{ loss: 2 }, { loss: 1 / (1 + ((i * 7) % 16)) }]])))
    expect(plotView({ type: "plot", source: SRC, y: ["loss"], goal: "min" }, losses).lines.map(l => l.name)).toEqual(["w2", "w4", "w9", "w11"])
    // four runs or fewer: all in colour, none in grey
    expect(plotView(panelOf("plot"), demo(10)).others).toBeUndefined()
    // times written within one thousandth of a second cannot be spread along the bottom, and are still written as a clock (Experiment 011)
    const instant = "2026-12-05T14:11:32.534084+00:00"
    const burst = plotView({ type: "plot", source: "a.jsonl", y: ["score"], x: "time" }, data({ a: [0, 1, 2, 3, 4, 5].map(i => ({ time: instant.replace("534084", `53408${i}`), score: i })) }))
    expect(burst.marks.map(m => m.label)).toEqual([clock(Date.parse(instant), 0)])
    // a long line is thinned for drawing, and still counted as what it is
    // smoothing and the scale: as the board says, or as the person looking asks; and never of the best value so far
    const calm = plotView({ ...panelOf("plot"), smooth: 0.9, scale: "log" }, demo(40))
    expect(calm).toMatchObject({ smooth: 0.9, log: true, notes: [] }); expect(calm.lines[0]!.smoothed).toHaveLength(40); expect(calm.lines[0]!.values).toEqual(plotView(panelOf("plot"), demo(40)).lines[0]!.values)
    expect(calm.lines.map(l => l.last)).toEqual(RUNS.map(r => stepOf(r, 40).loss)) // the latest value is the file's, not the smoothed one
    expect(plotView(panelOf("plot"), demo(40))).toMatchObject({ smooth: 0, log: false }); expect(plotView(panelOf("plot"), demo(40)).lines[0]!.smoothed).toBeUndefined()
    expect(plotView(panelOf("plot"), demo(40), { smooth: 0.6, log: true })).toMatchObject({ smooth: 0.6, log: true }); expect(plotView({ ...panelOf("plot"), smooth: 0.9, scale: "log" }, demo(40), { smooth: 0, log: false })).toMatchObject({ smooth: 0, log: false })
    expect(plotView({ ...panelOf("plot"), best: "min", smooth: 0.9 }, demo(40))).toMatchObject({ smooth: 0 })
    const zero = plotView({ type: "plot", source: "a.jsonl", y: ["v"], scale: "log" }, data({ a: [{ v: 1 }, { v: 0 }, { v: 2 }] }))
    expect(zero.log).toBe(false); expect(zero.notes).toEqual(["a scale by powers of ten needs every value above zero: the scale is straight"])
    // a run with fewer rows ends where it ends, and what stands along the bottom is what the x column says
    const uneven = plotView(panelOf("plot"), data({ a: Array.from({ length: 21 }, (_, i) => ({ step: i * 10, loss: 1 })), b: Array.from({ length: 11 }, (_, i) => ({ step: i * 10, loss: 2 })) }))
    expect(uneven.lines.map(l => l.across)).toEqual([1, 0.5]); expect(uneven.marks).toEqual([{ at: 0, label: "0" }, { at: 0.25, label: "50" }, { at: 0.5, label: "100" }, { at: 0.75, label: "150" }, { at: 1, label: "200" }]); expect(uneven.x).toBe("step")
    const unnamed = plotView({ type: "plot", source: "a.jsonl", y: ["v"], x: "t" }, data({ a: [{ v: 1 }, { v: 2 }, { v: 3 }] }))
    expect(unnamed.marks.map(m => m.label)).toEqual(["1", "2", "3"]); expect(unnamed.x).toBe("row")
    // a score over time: every experiment a dot where its time says, the best so far a stepped line, the scale kept to where the steps are
    const T = Date.parse("2026-12-05T10:00:00"), tried = [22.112, 22.112, 22.3, 22.102, 22.5, 22.096, 22.084, 22.084, 30, 22.084]
    const minutes = [0, 4, 9, 35, 36, 42, 45, 60, 90, 120]
    const score = plotView({ type: "plot", source: "e.jsonl", y: ["score"], x: "time", best: "min" }, data({ e: tried.map((v, i) => ({ time: new Date(T + minutes[i]! * 60_000).toISOString(), score: v })) }))
    const line = score.lines[0]!
    expect(line.values).toEqual([22.112, 22.112, 22.112, 22.102, 22.102, 22.096, 22.084, 22.084, 22.084, 22.084]); expect(line.every).toEqual(tried); expect(line.step).toBe(true); expect(line.last).toBe(22.084)
    expect(line.at![0]).toBe(0); expect(line.at![9]).toBe(1); expect(line.at![3]).toBeCloseTo(35 / 120, 9) // where its time says, not a tenth of the way for each
    expect(score.marks.map(m => m.label)).toEqual([0, 30, 60, 90, 120].map(m => clock(T + m * 60_000, 120 * 60_000))); expect(score.marks[0]!.label).toMatch(/^\d\d:\d\d$/)
    expect(score.range!.lo).toBe(22.084); expect(score.range!.hi).toBeCloseTo(22.14, 9); expect(score.notes).toEqual(["3 values far above the scale are drawn at its edge"]) // 22.3, 22.5 and 30
    expect(score).toMatchObject({ x: "time", y: "best score so far", smooth: 0, count: 10 })
    // nothing better found yet: there are no steps to keep in view, and every value is on the scale
    expect(plotView({ type: "plot", source: "e.jsonl", y: ["score"], best: "min" }, data({ e: [{ score: 5 }, { score: 7 }, { score: 6 }] })).range).toBeUndefined()
    // a best that never moved, and a few values far from where the rest gather (a real run: 3,821 trials near 22.15 and some at 730):
    // the scale reaches twice as far from the best as the middle value, and what is beyond is counted
    const stuck = plotView({ type: "plot", source: "e.jsonl", y: ["score"], best: "min" }, data({ e: [22.15, 22.153, 22.152, 22.151, 730, 22.154, 22.156, 200, 22.153].map(score => ({ score })) }))
    expect(stuck.range!.lo).toBe(22.15); expect(stuck.range!.hi).toBeCloseTo(22.156, 9); expect(stuck.notes).toEqual(["2 values far above the scale are drawn at its edge"])
    const up = plotView({ type: "plot", source: "e.jsonl", y: ["acc"], best: "max" }, data({ e: [0.9, 0.88, 0.89, 0.1, 0.87, 0.89].map(acc => ({ acc })) }))
    expect(up.range!.hi).toBe(0.9); expect(up.range!.lo).toBeCloseTo(0.86, 9); expect(up.notes).toEqual(["1 value far below the scale is drawn at its edge"])
    // two lines that are the same line are said to be
    expect(plotView({ type: "plot", source: "e.jsonl", y: ["a", "b", "c"] }, data({ e: [{ a: 1, b: 1, c: 2 }, { a: 1, b: 1, c: 3 }] })).notes).toEqual(["a and b have the same value at every row: one line covers the other"])
    expect(plotView({ type: "plot", source: "e.jsonl", y: ["a", "b"] }, data({ e: [{ a: 1, b: 1 }, { a: 1, b: 1 }, { a: 1, b: 1 }] })).notes).toEqual(["no line changes from its first row to its last", "a and b have the same value at every row: one line covers the other"])
    expect([...tickRows(22.150005504170053, 22.150005504170053, false, 9, 18, 1).values()]).toEqual(["22.1500055"]) // one value, written as it is and not as 22.2
    // times as seconds since 1970 are read as times, and a column that goes back is not something to place values by
    const seconds = plotView({ type: "plot", source: "e.jsonl", y: ["v"], x: "t" }, data({ e: [{ t: T / 1000, v: 1 }, { t: T / 1000 + 600, v: 2 }, { t: T / 1000 + 3600, v: 3 }] }))
    expect(seconds.marks[0]!.label).toBe(clock(T, 3_600_000)); expect(seconds.lines[0]!.at).toEqual([0, 1 / 6, 1])
    const back = plotView({ type: "plot", source: "e.jsonl", y: ["v"], x: "t" }, data({ e: [{ t: 5, v: 1 }, { t: 3, v: 2 }, { t: 9, v: 3 }] }))
    expect(back.lines[0]!.at).toBeUndefined(); expect(back.marks.map(m => m.label)).toEqual(["5", "3", "9"])
    expect(clock(T, 60_000)).toBe("10:00:00"); expect(clock(T, 3_600_000)).toBe("10:00"); expect(clock(T, 3 * 24 * 3_600_000)).toBe("5 Dec 10:00")
    expect(thinAt([5, 1, 9, 3], 10)).toEqual([0, 1, 2, 3]); expect(thinAt([5, 1, 9, 3, 4, 4, 8, 0], 4)).toEqual([1, 2, 6, 7]); expect(thin([5, 1, 9, 3, 4, 4, 8, 0], 4)).toEqual([1, 9, 8, 0])
    const long = plotView({ type: "plot", source: "a.jsonl", y: ["v"] }, data({ a: Array.from({ length: 5000 }, (_, i) => ({ v: i % 7 })) }))
    const longCalm = plotView({ type: "plot", source: "a.jsonl", y: ["v"], smooth: 0.9 }, data({ a: Array.from({ length: 5000 }, (_, i) => ({ v: i % 7 })) }))
    expect(longCalm.lines[0]!.smoothed).toHaveLength(longCalm.lines[0]!.values.length); expect(Math.max(...longCalm.lines[0]!.smoothed!.slice(100))).toBeLessThan(4) // the values reach 6
    expect(long.count).toBe(5000); expect(long.series[0]!.values.length).toBeLessThanOrEqual(1200)
  })
  test("a long search is not drawn dot for dot, and the chart says how many of its values are dots", async () => {
    const panel = { type: "plot" as const, source: "e.jsonl", y: ["score"], best: "max" as const }
    const few = data({ e: Array.from({ length: 300 }, (_, i) => ({ score: Math.sin(i) })) }), many = data({ e: Array.from({ length: 5000 }, (_, i) => ({ score: Math.sin(i) + i / 5000 })) })
    expect(plotView(panel, few).dots).toEqual({ drawn: 300, of: 300 }); expect(plotView(panel, few).notes.join(" ")).not.toContain("the dots are")
    const long = plotView(panel, many)
    expect(long.dots!.of).toBe(5000); expect(long.dots!.drawn).toBeLessThanOrEqual(1200); expect(long.dots!.drawn).toBe(long.lines[0]!.every!.length)
    expect(long.notes).toContain("the dots are the lowest and the highest value of each stretch of the run, and the line is the best of every value")
    // the line still ends at the best of every value, also when that value is not one of the dots
    expect(long.lines[0]!.last).toBe(Math.max(...many.runs[0]!.table.rows.map(r => r.score as number)))
    const b = { type: "board" as const, title: "Search", panels: [panel] }
    const all = await draw(<BoardView board={b} data={() => few} width={100} height={30} now={1500} />, 100, 40), part = await draw(<BoardView board={b} data={() => many} width={100} height={30} now={1500} />, 100, 40)
    expect(all).toContain("every value a dot · 300 values"); expect(part).toContain(`${long.dots!.drawn.toLocaleString("en-US")} of 5,000 values as dots`); expect(part).not.toContain("every value a dot")
    // what is noted under a chart is counted in its height: the board still ends inside its pane
    const rows = (screen: string) => screen.split("\n").findLastIndex(r => r.trim()) + 1
    expect(part.replace(/\s*\n▌?\s*/g, " ")).toContain("and the line is the best of every value"); expect(rows(part)).toBeLessThanOrEqual(30); expect(rows(part)).toBeGreaterThanOrEqual(28)
  })
  test("runs: the best is marked, and in a narrow pane the name and the best value are what stay", () => {
    const d = demo(40), panel = { ...panelOf("runs"), show: ["lr", "epoch"] }
    const wide = runsView(panel, d, 3000, 120)
    expect(wide.columns).toEqual(["", "Run", "Rows", "lr", "epoch", "Latest val_acc", "Best", "Trend", "Written"]); expect(wide.best).toBe(1)
    expect(wide.rows.map(r => r[0])).toEqual(["", "★", ""]); expect(wide.rows[1]!.slice(1, 5)).toEqual(["r2-lr3e-4", "40", "3e-4", "9"]) /* learning rates below a thousandth, with exponents */; expect(wide.rows[1]![8]).toBe("now")
    const best = Math.max(...Array.from({ length: 40 }, (_, i) => stepOf(RUNS[1]!, i + 1).val_acc))
    expect(wide.rows[1]![6]).toBe(precise(best))
    const widthOf = (v: typeof wide) => v.columns.reduce((n, c, i) => n + Math.max(W(c), ...v.rows.map(r => W(r[i]!)), 1), 0) + 2 * (v.columns.length - 1)
    for (const width of [100, 72, 56, 44, 34, 28]) {
      const v = runsView(panel, d, 3000, width)
      expect(v.columns).toContain("Run"); expect(v.columns).toContain("Best"); expect(v.rows.map(r => r[0])).toEqual(["", "★", ""])
      if (v.columns.length > 3) expect(widthOf(v)).toBeLessThanOrEqual(width)
    }
    expect(runsView(panel, d, 3000, 60).columns).not.toContain("Trend") // the shape goes first
    // what the agent named outlasts a column that says the same in every row (40 rows each)
    expect(runsView(panel, d, 3000, 28).columns).toEqual(["", "Run", "lr", "Best"]); expect(runsView(panel, d, 3000, 22).columns).toEqual(["", "Run", "Best"])
    expect(runsView(panel, d, 3000, 22).notes).toContain("lr, epoch: no room at this width")
    // Experiment 013: a summary file of one row for each run, ranked. "Rows" 1, "Written" now, "Latest" as "Best" and no
    // trend say nothing, so they go and the four settings it named stay; before, two of them went and it took them all off
    const one = data({
      "w32-lr0.02-wd0": [{ width: 32, lr: 0.02, decay: 0, behind_pp: 0, val_pct: 98.3 }],
      "w32-lr0.02-wd0.0003": [{ width: 32, lr: 0.02, decay: 0.0003, behind_pp: 0.2, val_pct: 98.1 }],
      "w128-lr0.005-wd0.0003": [{ width: 128, lr: 0.005, decay: 0.0003, behind_pp: 0.4, val_pct: 97.9 }],
    })
    const summary = runsView({ type: "runs", source: SRC, metric: "val_pct", goal: "max", show: ["width", "lr", "decay", "behind_pp"], order: "best" }, one, 3000, 66)
    // one row each is a value, not the best of several: the column is called by the metric
    expect(summary.columns).toEqual(["", "Run", "width", "lr", "decay", "behind_pp", "val_pct"]); expect(summary.notes).toEqual([])
    // the named numbers are written with the same decimals down the column
    expect(summary.rows.map(r => r.slice(3, 6))).toEqual([["0.020", "0", "0.0"], ["0.020", "3e-4", "0.2"], ["0.005", "3e-4", "0.4"]])
    // Experiment 014: a best of 98.69999999999999 beside 99 read 98.700 and 99.000; weight decays read 0.0000082566
    expect(columnAll([99, 98.69999999999999, 88.80000000000001])).toEqual(["99.0", "98.7", "88.8"])
    expect(columnAll([99, 98.69999999999999, 87.4, 86.65])).toEqual(["99.00", "98.70", "87.40", "86.65"]) // float noise and exact values together
    expect(columnAll([0.0010382836, 0.0006762, 0.0000082566], 4)).toEqual(["1.038e-3", "6.762e-4", "8.257e-6"])
    expect(columnAll([0.023066, 0.0028672], 4)).toEqual(["0.02307", "0.002867"]) // above a thousandth, as they are
    // with room, still no count, latest or shape for one row each
    expect(runsView({ type: "runs", source: SRC, metric: "val_pct", goal: "max", show: ["width"], order: "best" }, one, 3000, 120).columns).toEqual(["", "Run", "width", "val_pct", "Written"])
    // lower is better: the smallest value wins, and a run without a number in the column has no best
    const low = runsView({ type: "runs", source: SRC, metric: "side", goal: "min", show: [] }, data({ claude: [{ side: 16.9 }, { side: 16.8 }], codex: [{ side: 16.7 }, { side: 17 }], empty: [{ other: 1 }] }, { more: 3 }), 0, 100)
    expect(low.best).toBe(1); expect(low.rows[2]!.slice(-3, -1)).toEqual(["", ""]); expect(low.notes).toEqual(["3 more runs are not shown: the last 3 by name are"])
    // ranked, best first, and the run without a number last: Codex copied every log under names that began with the rank to have this (Experiment 011)
    const ranked = runsView({ type: "runs", source: SRC, metric: "side", goal: "min", show: [], order: "best" }, data({ claude: [{ side: 16.9 }, { side: 16.8 }], codex: [{ side: 16.7 }, { side: 17 }], empty: [{ other: 1 }] }, { more: 3 }), 0, 100)
    expect(ranked.rows.map(r => r[1])).toEqual(["codex", "claude", "empty"]); expect(ranked.best).toBe(0); expect(ranked.rows[0]![0]).toBe("★")
    expect(ranked.notes).toEqual(["3 more runs are not shown: the best 3 of the last 3 by name are"])
    // runs that share the best value: the star is on one, and that they share it is said (Experiment 011: seven runs at 100 %)
    const even = runsView({ type: "runs", source: SRC, metric: "acc", goal: "max", show: [] }, data({ a: [{ acc: 90 }], b: [{ acc: 100 }], c: [{ acc: 100 }] }), 0, 100)
    expect(even.best).toBe(1); expect(even.notes).toEqual(["2 runs share the best acc, 100: the star is on the first of them"])
    // one row each and written at different times: the star is on the run that had the value first, as the score panel
    // counts a tie (it starred #9 sweep-03 while this table starred cnn-long, Experiment 032)
    const later = data({ "cnn-long": [{ acc: 100 }], "sweep-02": [{ acc: 90 }], "sweep-03": [{ acc: 100 }] })
    later.runs[0]!.table.mtime = 9000; later.runs[2]!.table.mtime = 4000
    const first = runsView({ type: "runs", source: SRC, metric: "acc", goal: "max", show: [] }, later, 0, 100)
    expect(first.best).toBe(2); expect(first.rows.map(r => r[0])).toEqual(["", "", "★"])
    expect(first.notes).toEqual(["2 runs share the best acc, 100: the star is on the one written first"])
    const firstBar = barsView({ type: "bars", source: SRC, value: "acc", goal: "max" }, later)
    expect(firstBar.bars.map(b => b.best)).toEqual([false, false, true]); expect(firstBar.notes).toContain("2 bars share the best value, 100: the star is on the one written first")
    // runs of many rows are still written after their best: when a file was written says nothing of who had it first
    const long = data({ a: [{ acc: 100 }, { acc: 90 }], b: [{ acc: 100 }, { acc: 80 }] }); long.runs[1]!.table.mtime = 10
    expect(runsView({ type: "runs", source: SRC, metric: "acc", goal: "max", show: [] }, long, 1500, 100)).toMatchObject({ best: 0, notes: ["2 runs share the best acc, 100: the star is on the first of them"] })
    // a minute after the last of them was written they are over, and the one that ended first has it
    expect(runsView({ type: "runs", source: SRC, metric: "acc", goal: "max", show: [] }, long, 61_000, 100)).toMatchObject({ best: 1, notes: ["2 runs share the best acc, 100: the star is on the one written first"] })
    const tie = heatmapView({ type: "heatmap", source: SRC, x: "lr", y: "w", value: "acc", goal: "max" }, data({ a: [{ lr: 0.1, w: 8, acc: 100 }], b: [{ lr: 0.01, w: 8, acc: 90 }], c: [{ lr: 0.1, w: 32, acc: 100 }] }))
    expect(tie.notes).toContain("2 cells share the best value, 100: the star is on the first of them")
    expect(parseBlock(JSON.stringify({ type: "board", panels: [{ type: "runs", source: SRC, metric: "side", goal: "min", order: "worst" }] }))).toEqual({ error: "panel 1: order must be one of name, best" })
    expect(runsView({ type: "runs", source: SRC, metric: "nope", goal: "min", show: [] }, d, 0, 100)).toMatchObject({ best: -1, notes: ['no run has a number in "nope" yet'] })
    // two runs whose best values differ far behind the point: the one marked is the smaller, and the figures show it
    // a legend is read at a glance: five digits, more only where two lines would read alike (Experiment 009 wrote 0.0008183255515)
    expect(shortAll([0.0008183255515, 0.007037333398])).toEqual(["0.00081833", "0.0070373"]); expect(shortAll([22.0838, 22.0839])).toEqual(["22.0838", "22.0839"])
    expect(shortAll([123456.789, 40, undefined, NaN])).toEqual(["123,457", "40", "", "NaN"]); expect(shortAll([2.5e-9])).toEqual(["2.5e-9"])
    expect(preciseAll([16.8897301053718, 16.8897301053724, undefined, 3])).toEqual(["16.8897301053718", "16.8897301053724", "", "3"]); expect(preciseAll([0.5, 0.25, 0.5])).toEqual(["0.5", "0.25", "0.5"])
    const close = runsView({ type: "runs", source: SRC, metric: "side", goal: "min", show: [] }, data({ claude: [{ side: 16.8897301053718 }], codex: [{ side: 16.8897301053724 }] }), 0, 100)
    expect(close.best).toBe(0); expect(close.rows.map(r => r[close.columns.indexOf("side")])).toEqual(["16.8897301053718", "16.8897301053724"])
    // a run of one row has no count, no latest beside its best and no shape (Experiment 013)
    expect(close.columns).toEqual(["", "Run", "side", "Written"])
    // a long text in one column asked for does not take a short one with it
    const texts = runsView({ type: "runs", source: SRC, metric: "side", goal: "min", show: ["method", "status"] }, data({ a: [{ side: 1.5, method: "smooth solver: rounded squares with pressure, radius 0.24", status: "discard" }] }), 0, 70)
    expect(texts.columns).toContain("status"); expect(texts.columns).not.toContain("method")
  })
  test("figures: the best over every run, the latest of the run written last, and counts", () => {
    const d = data({ a: [{ loss: 2, acc: 0.1 }, { loss: 1.5, acc: 0.3 }], b: [{ loss: 1.2 }, { loss: 1.9 }] })
    d.runs[1]!.table.mtime = 5000
    const items = metricsView({ type: "metrics", source: SRC, items: [
      { label: "lowest", column: "loss", take: "min" }, { label: "highest", column: "loss", take: "max" }, { label: "latest", column: "loss", take: "last" },
      { label: "latest acc", column: "acc", take: "last" }, { label: "rows", take: "count" }, { label: "with acc", column: "acc", take: "count" }, { label: "none", column: "nope", take: "min" },
    ] }, d)
    expect(items.map(i => i.value)).toEqual(["1.2", "2", "1.9", "0.3", "4", "2", "no value yet"])
    expect(items[0]!.trend).toEqual([2, 1.5, 1.2, 1.2]); expect(items[6]!.tone).toBe("faint"); expect(items[4]!.trend).toBeUndefined()
  })
  test("a run that diverged is seen as one: a warning says from where and in how many rows, and its latest value is NaN", async () => {
    // five steps at a learning rate too high: two numbers, then NaN (Experiment 023)
    const steps = (bad: number[]) => [{ step: 1, loss: 2.5 }, { step: 2, loss: 1.9 }, ...bad.map((loss, i) => ({ step: i + 3, loss }))]
    const gone = data({ "log.jsonl": steps([NaN, NaN, NaN]) }), fine = data({ "log.jsonl": steps([1.2, 0.9, 0.7]) })
    const plot = { type: "plot" as const, source: "log.jsonl", y: ["loss"], x: "step" }
    const v = plotView(plot, gone)
    expect(v.warnings).toEqual(["loss is NaN from step 3, 3 rows"]); expect(v.notes[0]).toBe(v.warnings[0]); expect(plotView(plot, fine).warnings).toEqual([])
    // the line ends where its numbers end, a quarter of the way along steps 1 to 5, and what is written beside it is NaN, not 1.9
    expect(v.count).toBe(5); expect(v.lines[0]!.at).toEqual([0, 0.25]); expect(v.lines[0]!.last).toBeNaN(); expect(v.marks.at(-1)!.label).toBe("5")
    const mixed = plotView(plot, data({ "log.jsonl": steps([NaN, 0.8, Infinity]) }))
    expect(mixed.warnings).toEqual(["loss is NaN or Infinity in 2 rows, the first at step 3, and in the last row"]); expect(mixed.lines[0]!.last).toBe(Infinity)
    expect(oddNotes(data({ a: steps([0.8, NaN, 0.7]) }), ["loss"])).toEqual(["loss is NaN in 1 row, at step 4"])
    // a column that is nothing but NaN has nothing to draw, and that is not "no numbers"
    expect(waiting(plot, data({ "log.jsonl": [{ step: 1, loss: NaN }, { step: 2, loss: NaN }] }))).toBe("Nothing to draw yet: loss is NaN from step 1, 2 rows.")
    // a table of runs: the latest is NaN, the best is of the numbers, and the warning names the run
    const runs = runsView({ type: "runs", source: "runs/*.jsonl", metric: "loss", goal: "min", show: [] }, data({ a: steps([NaN, NaN, NaN]), b: steps([1.2, 0.9, 0.7]) }), 0, 100)
    expect(runs.warnings).toEqual(["a: loss is NaN from step 3, 3 rows"]); expect(runs.notes[0]).toBe(runs.warnings[0])
    expect(runs.rows[0]![runs.columns.indexOf("Latest loss")]).toBe("NaN"); expect(runs.rows[0]![runs.columns.indexOf("Best")]).toBe("1.9"); expect(runs.best).toBe(1)
    // figures: the latest is NaN in the colour of a warning, the lowest is of the numbers, every row is counted
    const figures = { type: "metrics" as const, source: "log.jsonl", items: [{ label: "latest", column: "loss", take: "last" as const }, { label: "lowest", column: "loss", take: "min" as const }, { label: "rows", take: "count" as const }] }
    expect(metricsView(figures, gone).map(m => [m.value, m.tone])).toEqual([["NaN", "warn"], ["1.9", undefined], ["5", undefined]]); expect(metricsWarnings(figures, gone)).toEqual(["loss is NaN from step 3, 3 rows"])
    // on screen, under the figures and the chart, and the chart gives up the rows the warnings take
    const b: Board = { type: "board", panels: [figures, plot] }
    const screen = await draw(<BoardView board={b} data={() => gone} width={90} height={34} now={1500} />, 90, 40)
    expect(screen.split("\n").filter(l => l.includes("loss is NaN from step 3, 3 rows"))).toHaveLength(2); expect(screen).toContain("NaN")
    expect(plotHeightFor(b, () => fine, 34, 90) - plotHeightFor(b, () => gone, 34, 90)).toBe(2)
  })
  test("a chart of many runs says how many it could not read, and one with a goal is read as wide as a ranked table", () => {
    // "every run is drawn" stood under a chart that had read 24 of 30
    const many = data(Object.fromEntries(Array.from({ length: 24 }, (_, i) => [`r${String(i + 7).padStart(2, "0")}`, [{ v: i }, { v: i + 1 }]])), { more: 6 })
    expect(plotView({ type: "plot", source: "runs/*.jsonl", y: ["v"] }, many).notes).toEqual(["every run read is drawn: in colour the last 4 by name, the other 20 in grey", "6 more runs match runs/*.jsonl and are not read: the last 24 by name are"])
    expect(wideSources({ type: "board", panels: [{ type: "plot", source: "runs/*.jsonl", y: ["v"], goal: "min" }] })).toEqual(["runs/*.jsonl"]); expect(wideSources({ type: "board", panels: [{ type: "plot", source: "runs/*.jsonl", y: ["v"] }] })).toEqual([])
  })
  test("when a file was written is said in words, and a board sums up what it read", () => {
    expect(written(0, 1000)).toBe(""); expect(written(9000, 10_000)).toBe("now"); expect(written(1000, 71_000)).toBe("1m 10s ago")
    const d = demo(40), b = board()
    expect(boardTotals(b, () => d)).toEqual({ runs: 3, files: 3, rows: 120, mtime: 1000, pictures: 0 })
    // a file two sources name is one run: every run, and the runs of one width (Experiment 011 counted 16 as 32)
    const two = data({ a: [{ v: 1 }], b: [{ v: 2 }] }); for (const r of two.runs) r.paths = [`runs/${r.name}/log.jsonl`]
    const crossing = { ...b, panels: [{ type: "plot" as const, source: "runs/*/log.jsonl", y: ["v"] }, { type: "plot" as const, source: "runs/a*/log.jsonl", y: ["v"] }] }
    expect(boardTotals(crossing, s => (s === "runs/*/log.jsonl" ? two : { ...two, runs: two.runs.slice(0, 1) }))).toMatchObject({ runs: 2, rows: 2 })
    // the runs again through a summary of each, and a score file: still 2 runs, read from 5 files (Experiment 012 said 33 runs for 16)
    const summaries = data({ "01 a": [{ v: 1 }], "02 b": [{ v: 2 }] }); for (const r of summaries.runs) r.paths = [`ranked/${r.name}.json`]
    const score = data({ "roguescientist-score": [{ score: 1 }] }); score.runs[0]!.paths = ["roguescientist-score.jsonl"]
    const again = { ...b, panels: [crossing.panels[0]!, { type: "runs" as const, source: "ranked/*.json", metric: "v", goal: "max" as const, show: [] }, { type: "score" as const, source: "roguescientist-score.jsonl", column: "score", goal: "max" as const }] }
    const of = (s: string) => (s === "runs/*/log.jsonl" ? two : s === "ranked/*.json" ? summaries : score)
    expect(boardTotals(again, of)).toMatchObject({ runs: 2, files: 5, rows: 5 })
    expect(boardFooter(again, of, 0, 100, false)).toStartWith("2 runs · 5 files · 5 rows")
    expect(boardFooter(b, () => d, 1500, 100, true)).toBe("3 runs · 120 rows · being written now · R read again · L scale · S smoothing · PgUp PgDn")
    // a board without a chart offers no keys for one, and the best value so far has no noise to take out
    expect(boardFooter({ ...b, panels: b.panels.filter(p => p.type !== "plot") }, () => d, 1500, 100, true)).toBe("3 runs · 120 rows · being written now · R read again · PgUp PgDn")
    expect(boardFooter({ ...b, panels: b.panels.map(p => (p.type === "plot" ? { ...p, best: "min" as const } : p)) }, () => d, 1500, 100, true)).toBe("3 runs · 120 rows · being written now · R read again · L scale · Z close up or whole · PgUp PgDn")
    expect(boardFooter(b, () => d, 61_000, 100, false)).toBe("3 runs · 120 rows · last written 1m 00s ago"); expect(boardFooter(b, () => ({ runs: [], more: 0 }), 0, 100, false)).toBe("nothing read yet")
    expect(boardFooter(b, () => d, 1500, 20, true)).toBe("3 runs · 120 rows")
    // more of the board is below what the pane shows: said first, with the key only where the keyboard is
    expect(boardFooter(b, () => d, 1500, 100, true, true)).toBe("↓ more below, PgDn · 3 runs · 120 rows · being written now · R read again · L scale · S smoothing"); expect(boardFooter(b, () => d, 1500, 100, false, true)).toBe("↓ more below · 3 runs · 120 rows · being written now")
    expect(b.panels.map(panelLine)).toEqual(["Figures · from runs/*/metrics.jsonl", "Runs · from runs/*/metrics.jsonl", "Loss · lines · from runs/*/metrics.jsonl"])
  })
})

describe("the score of an experiment", () => {
  const T = Date.parse("2026-12-05T10:00:00Z")
  const panel = { type: "score" as const, title: "Full score", source: "e.jsonl", column: "score", goal: "min" as const, baseline: 22.15, x: "time" }
  const rows = (scores: number[]) => data({ e: scores.map((v, i) => ({ time: new Date(T + i * 60_000).toISOString(), score: v })) })
  test("a score panel is checked like every panel: a way that is better, a baseline that is a number, and a column that is \"score\" when none is named", () => {
    const ok = parseBlock(JSON.stringify({ type: "board", panels: [panel] }))
    expect("block" in ok && ok.block.type === "board" && ok.block.panels[0]).toEqual(panel)
    const bad = (p: object) => { const r = parseBlock(JSON.stringify({ type: "board", panels: [{ ...panel, ...p }] })); return "error" in r ? r.error : "" }
    expect(bad({ goal: "down" })).toContain("panel 1: goal"); expect(bad({ baseline: "22" })).toBe("panel 1: baseline must be a number"); expect(bad({ column: "" })).toContain("panel 1: column")
    // a score panel that names no column reads "score", the column of the score file
    expect(bad({ column: undefined })).toBe("")
    // twelve panels are a board, thirteen are not
    const many = (n: number) => parseBlock(JSON.stringify({ type: "board", panels: Array.from({ length: n }, () => panel) }))
    expect("block" in many(12)).toBe(true); expect(many(13)).toEqual({ error: "panels has more than 12 entries" })
  })
  test("its figures are counted from the rows, and a gain is written only when there is one", () => {
    const none = scoreView(panel, rows([22.15, 22.3, 22.15, 22.9]))
    expect(none.figures.map(f => [f.label, f.value])).toEqual([["best so far", "22.15"], ["baseline", "22.15"], ["gain", "none yet"], ["tried", "4"], ["below the baseline", "0"]])
    expect(none).toMatchObject({ beaten: false, verdict: "4 tried, none below the baseline", baseline: 22.15 })
    const won = scoreView(panel, rows([22.15, 22.3, 22.1, 22.9, 22.05]))
    expect(won.figures.map(f => [f.label, f.value])).toEqual([["best so far", "22.05"], ["baseline", "22.15"], ["gain (0.451 %)", "0.10"], ["tried", "5"], ["below the baseline", "2"]])
    expect(won).toMatchObject({ beaten: true, verdict: "the baseline is beaten by 0.10" })
    // best and baseline that would read alike are written with the digits that tell them apart
    const close = scoreView({ ...panel, baseline: 6.598619609244 }, rows([6.598619620441606]))
    expect(close.figures.slice(0, 2).map(f => f.value)).toEqual(["6.59861962", "6.598619609"])
    // side by side they have the same decimals, with zeros added and nothing rounded: Python writes 2.188190 as 2.18819 (Experiment 010)
    expect(sameDecimals(["2.18819", "2.609624", "0.421434"])).toEqual(["2.188190", "2.609624", "0.421434"])
    expect(sameDecimals(["22", "21.5", "1,204", "1.5e-7", "", "no value yet"])).toEqual(["22.0", "21.5", "1,204.0", "1.5e-7", "", "no value yet"])
    expect(sameDecimals(["100", "99.83333333", "88.33333333"])).toEqual(["100", "99.83333333", "88.33333333"]) // worked out, not written: no zeros added (Experiment 011)
    // a column of runs is read down: short, and zeros only after a number written exactly (Experiment 012)
    expect(columnAll([100, 599 / 6, 530 / 6, 65, undefined])).toEqual(["100.000", "99.833", "88.333", "65.000", ""])
    expect(columnAll([123456.78, 99.83333])).toEqual(["123,457", "99.833"]) // a rounded number gets no zeros
    expect(columnAll([2.1924171, 2.1924172])).toEqual(["2.1924171", "2.1924172"]) // two runs never read alike
    expect(columnAll([0.9150012, 0.67851234, 0.5146])).toEqual(["0.91500", "0.67851", "0.51460"]) // rounded to five digits, zeros kept
    // higher is better, and no baseline: no gain is claimed and nothing is compared
    const up = scoreView({ ...panel, goal: "max", baseline: undefined }, rows([0.2, 0.5, 0.4]))
    expect(up.figures.map(f => [f.label, f.value])).toEqual([["best so far", "0.5"], ["tried", "3"]]); expect(up.verdict).toBe("3 tried")
    expect(scoreView(panel, data({ e: [] })).verdict).toBe("nothing tried yet")
  })
  test("the baseline stays in view, also when every attempt is far from it", () => {
    const far = scoreView(panel, rows([23, 22.9, 22.8]))
    expect(far.plot.range!.lo).toBeLessThanOrEqual(22.15); expect(far.plot.range!.hi).toBeGreaterThanOrEqual(22.8)
    const flat = scoreView(panel, rows([22.15, 22.15]))
    expect(flat.plot.range).toEqual({ lo: 22.15, hi: 22.15 })
  })
  test("it is drawn as figures over a chart, with the baseline named under it, and ends inside its pane", async () => {
    const b = { type: "board" as const, title: "Search", panels: [panel] }
    const screen = await draw(<BoardView board={b} data={() => rows([22.15, 22.3, 22.1, 22.9, 22.05])} width={100} height={30} now={1500} />, 100, 40)
    for (const text of ["Full score", "lower is better", "the baseline is beaten by 0.1", "best so far", "22.05", "gain (0.451 %)", "below the baseline", "─ baseline 22.15"]) expect(screen).toContain(text)
    if (process.env.SHOW) console.log(screen)
    const last = screen.split("\n").findLastIndex(r => r.trim()) + 1
    expect(last).toBeLessThanOrEqual(30); expect(last).toBeGreaterThanOrEqual(28)
    if (process.env.SHOW) console.log(screen)
  })
})

describe("a layout of squares", () => {
  const panel = { type: "squares" as const, title: "Five squares", source: "best.csv", x: "x", y: "y", angle: "angle", size: 1 }
  const R = 2.2071067811865475, M = 1.3535533905932737
  const FIVE = [{ x: 0.5, y: 0.5, angle: 0 }, { x: R, y: 0.5, angle: 0 }, { x: 0.5, y: R, angle: 0 }, { x: R, y: R, angle: Math.PI / 2 }, { x: M, y: M, angle: -Math.PI / 4 }]
  test("a squares panel is checked, and what it leaves out is filled in", () => {
    const read = (o: object) => parseBlock(JSON.stringify({ type: "board", panels: [o] }))
    expect(read({ type: "squares", source: "best.csv" })).toEqual({ block: { type: "board", title: undefined, panels: [{ type: "squares", title: undefined, source: "best.csv", x: "x", y: "y", angle: undefined, size: 1, degrees: undefined }] } })
    expect(read({ ...panel, size: 0 })).toEqual({ error: "panel 1: size must be a number above 0" }); expect(read({ ...panel, degrees: "yes" })).toEqual({ error: "panel 1: degrees must be true or false" })
  })
  test("the square around them, how many are turned and how much they cover are worked out from the rows", () => {
    const v = squaresView(panel, data({ best: FIVE }))
    expect(v.squares).toHaveLength(5); expect(v.turned).toBe(1) // a quarter turn is a square that stands straight
    expect(v.box.x).toBeCloseTo(0, 12); expect(v.box.side).toBeCloseTo(2 + Math.SQRT1_2, 12); expect(v.covered).toBeCloseTo(5 / (2 + Math.SQRT1_2) ** 2, 12); expect(v.notes).toEqual([])
    // degrees when the board says so, no angle column at all, and a row without a place
    expect(squaresView({ ...panel, degrees: true }, data({ best: [{ x: 0, y: 0, angle: 45 }] })).box.side).toBeCloseTo(Math.SQRT2, 12)
    expect(squaresView({ ...panel, angle: undefined }, data({ best: FIVE })).turned).toBe(0)
    const holes = squaresView(panel, data({ best: [...FIVE, { x: "left", y: 1, angle: 0 }] }))
    expect(holes.squares).toHaveLength(5); expect(holes.notes).toEqual(["1 row has no number in x or y and is not drawn"])
    expect(squaresView({ ...panel, size: 2 }, data({ best: [{ x: 0, y: 0, angle: 0 }] })).box).toEqual({ x: -1, y: -1, side: 2 })
    // of several files the one written last is the layout
    const two = squaresView(panel, { runs: [...data({ a: FIVE }, {}, 1000).runs, ...data({ b: FIVE.slice(0, 2) }, {}, 2000).runs], more: 0 })
    expect(two.squares).toHaveLength(2); expect(two.run).toBe("b"); expect(two.notes).toEqual(["2 files match: the one written last is drawn"])
    expect(squaresView(panel, { runs: [], more: 0 })).toMatchObject({ squares: [], covered: 0, box: { side: 0 } })
  })
  test("a layout written anew in place is read from its start, and a history is not", async () => {
    const { feed, write } = place({ "best.csv": "x,y,angle\n0.5,0.5,0\n1.5,0.5,0\n", "log.jsonl": '{"v":1}\n' })
    await feed.refresh(["best.csv", "log.jsonl"], 1000, ["best.csv"])
    expect(feed.data("best.csv").runs[0]!.table.rows).toHaveLength(2)
    await sleep(15)
    write("best.csv", "x,y,angle\n0.5,0.5,0\n1.5,0.5,0\n0.5,1.5,0\n2.5,2.5,0.3\n"); write("log.jsonl", '{"v":2}\n', true)
    await feed.refresh(["best.csv", "log.jsonl"], 2000, ["best.csv"])
    expect(feed.data("best.csv").runs[0]!.table.rows.map(r => r.x)).toEqual([0.5, 1.5, 0.5, 2.5]); expect(feed.data("log.jsonl").runs[0]!.table.rows.map(r => r.v)).toEqual([1, 2])
  })
  test("it is drawn to scale with its side beside the heading, and what is missing is said to the agent", async () => {
    const b = { type: "board" as const, title: "Packing", panels: [panel] }
    const screen = await draw(<BoardView board={b} data={() => data({ best: FIVE })} width={100} height={30} now={1500} />, 100, 40)
    for (const text of ["Five squares", "5 squares · side 2.707106781", "■ 4 straight", "■ 1 turned", "drawn to scale", "cover 68.2275 %"]) expect(screen).toContain(text)
    expect(screen.split("\n").findLastIndex(r => r.trim()) + 1).toBeLessThanOrEqual(30)
    expect(boardProblems(b, () => data({ best: [{ px: 1, py: 2 }] }), false).map(p => p.text)).toEqual(['Panel 1 (Five squares, squares drawn to scale, from best.csv): no numbers in columns "x", "y", and column "angle" is in no row. Columns there: px, py.'])
    if (process.env.SHOW) console.log(screen)
  })
})

describe("a sweep of two settings: the heat map", () => {
  const HEAT = { type: "heatmap" as const, title: "Validation loss", source: "sweep/*.jsonl", x: "lr", y: "batch", value: "val_loss", goal: "min" as const }
  const run = (lr: number, batch: number, losses: number[]) => losses.map((val_loss, i) => ({ epoch: i + 1, lr, batch, val_loss }))
  const sweep = data({ "lr0.001-b32": run(0.001, 32, [0.9, 0.48, 0.5]), "lr0.0001-b32": run(0.0001, 32, [0.9, 0.56]), "lr0.001-b64": run(0.001, 64, [0.7, 0.5]), "lr0.01-b64": run(0.01, 64, [0.58]) })
  test("it is checked like every panel, and names the setting across, the one down and the value", () => {
    expect(parseBlock(JSON.stringify({ type: "board", panels: [HEAT] }))).toEqual({ block: { type: "board", title: undefined, panels: [HEAT] } })
    expect(parseBlock(JSON.stringify({ type: "board", panels: [{ ...HEAT, goal: "lower" }] }))).toMatchObject({ error: expect.stringContaining("panel 1: goal") })
    expect(parseBlock(JSON.stringify({ type: "board", panels: [{ ...HEAT, value: undefined }] }))).toMatchObject({ error: expect.stringContaining("panel 1: value") })
    expect(panelLine(HEAT)).toBe("Validation loss · a cell for each pair of settings · from sweep/*.jsonl"); expect(panelLine({ ...HEAT, title: undefined })).toBe("val_loss by batch and lr · a cell for each pair of settings · from sweep/*.jsonl")
    expect(BLOCKS_HINT).toContain('"type":"heatmap"'); expect(BLOCKS_HINT).toContain("A sweep of two settings")
    // Experiment 011: told nothing of either, Codex made eight plots to show 16 runs, then drew its charts into one picture
    expect(BLOCKS_HINT).toContain("draws every run it reads (up to 24): four in colour"); expect(BLOCKS_HINT).toContain("An images panel is for what only a picture can show")
    expect(BLOCKS_HINT).toContain("gives up its own columns (the row count, the latest value, the trend, when written) before any show column")
  })
  test("each cell holds the best value of its pair, numbers in their order, a pair without rows not run", () => {
    const v = heatmapView(HEAT, sweep)
    expect(v.xs).toEqual(["0.0001", "0.001", "0.01"]); expect(v.ys).toEqual(["32", "64"])
    expect(v.cells).toEqual([[0.56, 0.48, undefined], [undefined, 0.5, 0.58]]); expect(v.best).toEqual({ row: 0, col: 1, value: 0.48 }); expect([v.lo, v.hi]).toEqual([0.48, 0.58])
    expect(v.texts).toEqual([["0.56", "0.48", ""], ["", "0.50", "0.58"]]) // the same decimals down the cells
    // higher is better: the best of each pair is its largest value
    expect(heatmapView({ ...HEAT, goal: "max" }, sweep).cells[0]).toEqual([0.9, 0.9, undefined])
    // settings written as words stand in the order they first appear
    expect(heatmapView({ ...HEAT, x: "opt" }, data({ a: [{ opt: "sgd", batch: 1, val_loss: 2 }, { opt: "adam", batch: 1, val_loss: 1 }, { opt: "sgd", batch: 2, val_loss: 3 }] })).xs).toEqual(["sgd", "adam"])
    // more values than are drawn are said
    const wide = data({ a: Array.from({ length: 15 }, (_, i) => ({ lr: i, batch: 1, val_loss: i })) })
    expect(heatmapView(HEAT, wide).xs).toHaveLength(HEAT_MOST); expect(heatmapView(HEAT, wide).notes).toEqual([`${HEAT_MOST} of 15 values of lr are drawn: the first`])
    expect(numberIn(0.521872, "0.521872", 6)).toBe("0.5219"); expect(numberIn(123456789, "123,456,789", 5)).toBe("1.2e8"); expect(numberIn(0.5, "0.5", 3)).toBe("0.5")
  })
  test("a sweep with a file for each pair is read whole, up to twelve values of each setting, and a table of the same runs lists the last", async () => {
    // a real sweep (Experiment 007) wrote 72 files and the map stopped at 24 without a word
    const files: Record<string, string> = {}
    for (let c = 1; c <= 6; c++) for (let a = 1; a <= 12; a++) files[`runs/c${c}-a${String(a).padStart(2, "0")}.jsonl`] = jsonl([{ context: c, alpha: a, val_bpc: 3 - c * 0.1 - a * 0.01 }])
    const p = place(files), b: Board = { type: "board", panels: [{ ...HEAT, source: "runs/*.jsonl", x: "alpha", y: "context", value: "val_bpc" }, { type: "runs", source: "runs/*.jsonl", metric: "val_bpc", goal: "min", show: [] }] }
    expect(wideSources(b)).toEqual(["runs/*.jsonl"])
    await p.feed.refresh(sourcesOf(b), 1000, [], wideSources(b))
    const d = p.feed.data("runs/*.jsonl"), v = heatmapView(b.panels[0] as typeof HEAT, d)
    expect(d.runs).toHaveLength(72); expect(d.more).toBe(0); expect(v.cells.flat().filter(x => x !== undefined)).toHaveLength(72); expect(v.notes).toEqual([])
    expect(v.xv).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]); expect(v.best).toMatchObject({ row: 5, col: 11 })
    const r = runsView(b.panels[1] as Extract<Panel, { type: "runs" }>, d, 1000, 100)
    expect(r.rows).toHaveLength(RUNS_SHOWN); expect(r.notes).toEqual([`48 more runs are not shown: the last ${RUNS_SHOWN} by name are`])
    // read as a chart's source, the same files stop at 24, and the map says so and what to do
    const narrow = place(files); await narrow.feed.refresh(["runs/*.jsonl"], 1000)
    expect(heatmapView(b.panels[0] as typeof HEAT, narrow.feed.data("runs/*.jsonl")).notes).toEqual(["48 more runs are not read: the last 24 by name are. Write the sweep to one file, or to fewer files"])
    // a table ranked best first reads them all and shows the best 24: of 30 attempts it read the last 24 by name (Experiment 014)
    const ranked: Board = { type: "board", panels: [{ type: "runs", source: "runs/*.jsonl", metric: "val_bpc", goal: "min", show: [], order: "best" }, { type: "plot", source: "runs/*.jsonl", y: ["val_bpc"], goal: "min" }] }
    expect(wideSources(ranked)).toEqual(["runs/*.jsonl"])
    const all = place(files); await all.feed.refresh(sourcesOf(ranked), 1000, [], wideSources(ranked))
    const rd = all.feed.data("runs/*.jsonl"), best = runsView(ranked.panels[0] as Extract<Panel, { type: "runs" }>, rd, 1000, 100)
    expect(best.rows[0]![1]).toBe("c6-a12"); expect(best.notes).toEqual([`48 more runs are not shown: the best ${RUNS_SHOWN} are`])
    // a chart of the same source draws 24 of the 72, the best, and says so
    const pv = plotView(ranked.panels[1] as Extract<Panel, { type: "plot" }>, rd)
    expect(pv.lines.length + (pv.others?.length ?? 0)).toBe(RUNS_SHOWN); expect(pv.lines.map(l => l.name)).toContain("c6-a12")
    expect(pv.notes).toContain("24 of 72 runs are drawn, the best: in colour the 4 that reached the lowest val_bpc, the other 20 in grey")
  })
  test("it is drawn whole at every width, with the best cell marked and named, and said in words for its agent", async () => {
    const b: Board = { type: "board", panels: [HEAT] }
    for (const w of [44, 60, 84]) {
      const out = await draw(<BoardView board={b} data={() => sweep} width={w} height={20} now={1500} />, w, 20)
      for (const line of out.split("\n")) expect(W(line)).toBeLessThanOrEqual(w)
      expect(out).toContain("★ best"); expect(out).toContain("★ best 0.48 at batch 32, lr 0.001"); expect(out).toContain(" · ")
      expect(out.split("\n").filter(l => l.trim()).length).toBe(heatRows(HEAT, sweep, w) - 1) // the row above the card is blank
    }
    const text = boardText(b, () => sweep, { cols: 84, rows: 30, tall: 14, pictures: [], panels: 1 }, 1500)
    expect(text).toContain("Panel 1: Validation loss (a cell for each pair of settings, from sweep/*.jsonl)"); expect(text).toContain("2 values of batch down, 3 of lr across; each cell is the lowest val_loss of its pair, the best marked *")
    expect(text).toContain("0.48 *"); expect(text).toContain("not run"); expect(text).toContain("best: 0.48 at batch 32, lr 0.001")
    // the settings it names have to be in the rows
    expect(boardProblems(b, () => data({ a: [{ learning_rate: 1, batch: 2, val_loss: 3 }] }), true)).toEqual([{ panel: 1, kind: "column", text: expect.stringContaining('column "lr" is in no row') }])
  })
  test("in a pane too short for cells two rows tall, every value is one row and the best has its star beside it; its agent reads values whole", async () => {
    // Experiment 008: twelve values of lambda in a pane 14 rows tall under two helpers ran off the bottom, and board.txt broke each value over two lines
    const rows: Array<Record<string, number>> = []
    for (let l = 1; l <= 12; l++) for (let c = 1; c <= 8; c++) rows.push({ lambda: l / 13, max_context: c, val_bpc: 2 + Math.abs(l - 8) * 0.07 + Math.abs(c - 6) * 0.11 + l * c * 1e-7 })
    const big = data({ a: rows }), b: Board = { type: "board", panels: [{ ...HEAT, source: "a", x: "max_context", y: "lambda", value: "val_bpc" }] }
    expect(heatTall(b, () => big, 40, 84)).toBe(true); expect(heatTall(b, () => big, 14, 84)).toBe(false)
    const short = await draw(<BoardView board={b} data={() => big} width={84} height={14} now={1500} />, 84, 16)
    const lines = short.split("\n").filter(l => /^▌\s+0\.\d/.test(l))
    expect(lines).toHaveLength(12); expect(short).toMatch(/ ★2 /); expect(short).not.toContain("★ best")
    const tall = await draw(<BoardView board={b} data={() => big} width={84} height={40} now={1500} />, 84, 40)
    expect(tall).toContain("★ best"); expect(tall.split("\n").filter(l => l.trim() === "▌").length).toBeGreaterThanOrEqual(11)
    const text = boardText(b, () => big, { cols: 84, rows: 14, tall: 30, pictures: [], panels: 1 }, 1500)
    const table = text.split("\n").filter(l => /^\s+0\.\d+\s/.test(l))
    expect(table).toHaveLength(12); for (const l of table) expect(l.trim().split(/\s+/).filter(x => x !== "*")).toHaveLength(9) // the setting and eight values, the best marked *
  })
})

describe("pictures the work makes: the images panel", () => {
  /** A picture of one colour, `w` by `h`, as a PNG file holds it. */
  const png = (w: number, h: number, rgb = [200, 80, 40]) => { const px = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) px.set([...rgb, 255], i * 4); return encodePng(px, w, h) }
  const IMAGES = { type: "images" as const, title: "Samples", source: "samples/*", most: 3 }
  function samples(n: number) {
    const p = place({ "samples/notes.txt": "not a picture" })
    for (let e = 1; e <= n; e++) writeFileSync(join(p.dir, "samples", `epoch-${e}.png`), png(32 + e, 32))
    return p
  }
  test("it is asked for with a source of pictures and how many to show, from 1 to 12", () => {
    const ask = (panel: object) => parseBlock(JSON.stringify({ type: "board", panels: [panel] }))
    expect(ask({ type: "images", source: "samples/*.png" })).toEqual({ block: { type: "board", panels: [{ type: "images", title: undefined, source: "samples/*.png", most: undefined }] } })
    expect(ask({ type: "images", source: "samples/*.png", most: 12 })).toMatchObject({ block: { panels: [{ most: 12 }] } })
    for (const most of [0, 13, 2.5, "6"]) expect(ask({ type: "images", source: "s/*.png", most })).toEqual({ error: "panel 1: most must be a whole number from 1 to 12" })
    expect(BLOCKS_HINT).toContain('{"type":"images","title":"...","source":"samples/*.png","most":6,"pick":"last|spread"}'); expect(BLOCKS_HINT).toContain("Save a figure with a background of its own")
  })
  test("the feed lists the last pictures by name, never reads them, leaves out what is not a picture and says when nothing is", async () => {
    const p = samples(14), b: Board = { type: "board", panels: [IMAGES] }
    expect(pictureSources(b)).toEqual(["samples/*"])
    await p.feed.refresh(sourcesOf(b), 1000, [], [], pictureSources(b))
    const d = p.feed.data("samples/*")
    // by name as a person counts: epoch-10 comes after epoch-9
    expect(d.runs).toEqual([]); expect(d.pictures!.map(f => f.name)).toEqual(Array.from({ length: 12 }, (_, k) => `epoch-${k + 3}.png`)); expect(d.more).toBe(2)
    expect(waiting(IMAGES, d)).toBeUndefined()
    const v = imagesView(IMAGES, d)
    expect(v.files.map(f => f.name)).toEqual(["epoch-12.png", "epoch-13.png", "epoch-14.png"]); expect(v.notes).toEqual(["11 earlier pictures are not shown: the last 3 by name are"])
    // a picture written anew is a change, and the newest is the one written last, whatever its name
    utimesSync(join(p.dir, "samples/epoch-12.png"), new Date(), new Date(Date.now() + 60_000))
    expect(await p.feed.refresh(sourcesOf(b), 1500, [], [], pictureSources(b))).toBe(true)
    expect(imagesView(IMAGES, p.feed.data("samples/*")).newest).toBe(0)
    // nothing yet, and only files that are not pictures
    const none = place(), only = place({ "samples/a.txt": "x", "samples/b.csv": "a\n1\n" })
    await none.feed.refresh(["samples/*"], 1000, [], [], ["samples/*"]); await only.feed.refresh(["samples/*"], 1000, [], [], ["samples/*"])
    expect(waiting(IMAGES, none.feed.data("samples/*"))).toBe("Waiting for pictures: nothing matches samples/* yet.")
    expect(waiting(IMAGES, only.feed.data("samples/*"))).toBe("None of the 2 files that match samples/* is a picture: PNG, JPEG, WebP and GIF files are shown.")
    expect(boardProblems(b, s => none.feed.data(s), true)).toEqual([{ panel: 1, kind: "empty", text: "Panel 1 (Samples, pictures, from samples/*): no picture matches that source." }])
    expect(boardProblems(b, s => p.feed.data(s), true)).toEqual([])
  })
  test("chosen evenly from the whole run, the first and the newest among them, the course of a run is seen and not only its end", async () => {
    // Experiment 009: the boundary changed most in the first ten seconds, and the last three of 57 frames showed none of it
    expect(pickPictures([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4, true)).toEqual([1, 4, 7, 10]); expect(pickPictures([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4, false)).toEqual([7, 8, 9, 10])
    expect(pickPictures([1, 2, 3], 6, true)).toEqual([1, 2, 3]); expect(pickPictures([1, 2, 3], 1, true)).toEqual([3])
    const p = samples(57), panel = { ...IMAGES, most: 4, pick: "spread" as const }, b: Board = { type: "board", panels: [panel] }
    expect(spreadSources(b)).toEqual(["samples/*"]); expect(spreadSources({ type: "board", panels: [IMAGES] })).toEqual([])
    await p.feed.refresh(sourcesOf(b), 1000, [], [], pictureSources(b), spreadSources(b))
    const d = p.feed.data("samples/*"), v = imagesView(panel, d)
    expect(d.pictures!.map(f => f.name)[0]).toBe("epoch-1.png"); expect(d.pictures!.at(-1)!.name).toBe("epoch-57.png"); expect(d.pictures).toHaveLength(12)
    expect(v.files.map(f => f.name)).toEqual(["epoch-1.png", "epoch-21.png", "epoch-37.png", "epoch-57.png"]); expect(v.notes).toEqual(["57 pictures in all: 4 chosen evenly from the first to the last are shown"])
    expect(parseBlock(JSON.stringify({ type: "board", panels: [{ type: "images", source: "s/*.png", pick: "first" }] }))).toEqual({ error: "panel 1: pick must be one of last, spread" })
    expect(BLOCKS_HINT).toContain('"pick":"last|spread"')
  })
  test("a picture whose link leads out of the directory is not shown", async () => {
    const p = samples(1), outside = tempDir("roguescientist-outside-")
    writeFileSync(join(outside, "secret.png"), png(8, 8)); symlinkSync(join(outside, "secret.png"), join(p.dir, "samples", "zz.png"))
    await p.feed.refresh(["samples/*"], 1000, [], [], ["samples/*"])
    expect(p.feed.data("samples/*").pictures!.map(f => f.name)).toEqual(["epoch-1.png"])
  })
  test("as many go across as makes each the largest, a row of pictures no taller than its pictures need", () => {
    expect(imagesLayout(6, 82, 18)).toEqual({ cols: 3, rows: 2, cellW: 26, picH: 8 })
    expect(imagesLayout(6, 82, 7)).toMatchObject({ cols: 6, rows: 1, picH: 6 })
    expect(imagesLayout(1, 82, 30)).toEqual({ cols: 1, rows: 1, cellW: 82, picH: 29 })
    // a wide figure takes fewer rows than a square one
    expect(imagesLayout(1, 82, 30, 0.5).picH).toBe(21); expect(imagesLayout(2, 82, 30, 0.5)).toMatchObject({ cols: 1, rows: 2 })
    // a name too long for its place loses its kind of file before its number (Experiment 009: "frame-000.p…")
    expect(captionOf("frame-000.png", 13)).toBe("frame-000.png"); expect(captionOf("frame-000.png", 12)).toBe("frame-000"); expect(captionOf("decision-boundary-000.png", 12)).toBe("decision-bo…")
  })
  test("pressed small, the newest picture is drawn alone and larger, the footer says how to enlarge, and the agent is told the size drawn", async () => {
    // six in 40 by 10 would be 4 rows each; the newest alone is 9
    expect(imagesPlan(6, 4, 1, 40, 10)).toMatchObject({ shown: [4], alone: 4, layout: { picH: 9 } })
    expect(imagesPlan(6, 4, 1, 40, 14).shown).toHaveLength(6) // 6 rows each are read
    expect(imagesPlan(6, 4, 1, 117, 4).shown).toHaveLength(6) // one alone would be no taller: all stay
    const b: Board = { type: "board", panels: [IMAGES] }, p = samples(2)
    await p.feed.refresh(sourcesOf(b), 1000, [], [], pictureSources(b))
    expect(boardFooter(b, s => p.feed.data(s), Date.now(), 100, true, false, { rows: 3, keys: "Ctrl+G z" })).toStartWith("charts pressed to 3 rows · Ctrl+G z to enlarge")
    const text = boardText(b, s => p.feed.data(s), { cols: 84, rows: 30, tall: 20, pictures: [], images: [{ panel: 1, across: 2, down: 1, cols: 40, rows: 12 }], panels: 1 }, Date.now())
    expect(text).toContain("  drawn 2 across and 1 down, each 40 characters wide and 12 rows tall")
    expect(boardText({ type: "board", panels: [{ ...IMAGES, pick: "spread" }] }, s => p.feed.data(s), { cols: 84, rows: 30, tall: 20, pictures: [], panels: 1 }, Date.now())).toContain("chosen evenly from all of them by name, the first and the last among them")
  })
  test("each picture is drawn with its name under it, a file that cannot be opened says so, and its agent is told which are shown", async () => {
    const p = samples(4); writeFileSync(join(p.dir, "samples", "epoch-5.png"), "half written")
    const b: Board = { type: "board", panels: [IMAGES] }
    await p.feed.refresh(sourcesOf(b), 1000, [], [], pictureSources(b))
    for (const w of [44, 84]) {
      const out = await draw(<BoardView board={b} data={s => p.feed.data(s)} width={w} height={24} now={Date.now()} />, w, 24)
      for (const line of out.split("\n")) expect(W(line)).toBeLessThanOrEqual(w)
      expect(out).toContain("3 of 5 pictures"); expect(out).toContain("epoch-3.png"); expect(out).toContain("epoch-4.png"); expect(out).toContain("2 earlier pictures are not shown")
      expect(out).toMatch(/cannot be\s/)
    }
    expect(boardFooter(b, s => p.feed.data(s), Date.now(), 100, false)).toBe("5 pictures · being written now")
    const text = boardText(b, s => p.feed.data(s), { cols: 84, rows: 30, tall: 20, pictures: [], panels: 1 }, Date.now())
    expect(text).toContain("Panel 1: Samples (pictures, from samples/*)"); expect(text).toContain("3 pictures, the last by name, oldest first")
    expect(text).toContain("    samples/epoch-3.png: 35 by 32 pixels, written now"); expect(text).toContain("    samples/epoch-5.png: cannot be read as a picture, written now (the newest, marked)")
  })
})

describe("the score file: a score that is drawn without a board", () => {
  const T = Date.parse("2026-12-05T10:00:00Z")
  const file = (rows: Array<Record<string, number | string>>) => data({ [SCORE_FILE]: rows })
  const tried = file([22.15, 22.3, 22.1].map((v, i) => ({ time: new Date(T + i * 60_000).toISOString(), score: v, goal: "min", baseline: 22.15, name: "Full score" })))
  test("what its rows say about themselves is the panel: which way is better, the baseline and a name", () => {
    expect(scorePanel(tried)).toEqual({ type: "score", title: "Full score", source: SCORE_FILE, column: "score", goal: "min", baseline: 22.15, x: "time" })
    expect(scorePanel(file([{ score: 1, goal: "max" }]))).toEqual({ type: "score", title: "Score", source: SCORE_FILE, column: "score", goal: "max", baseline: undefined, x: undefined })
    // what was said last counts, and nothing is guessed: without a way that is better there is no panel
    expect(scorePanel(file([{ score: 1, goal: "max", baseline: 2 }, { score: 2, goal: "min", baseline: 3 }]))).toMatchObject({ goal: "min", baseline: 3 })
    expect(scorePanel(file([{ score: 1 }]))).toBeUndefined(); expect(scorePanel(file([{ score: 1, goal: "down" }]))).toBeUndefined(); expect(scorePanel({ runs: [], more: 0 })).toBeUndefined()
  })
  test("a baseline row does not claim to beat itself, and batched results use attempt order", () => {
    const first = { goal: "max", score: 0.78, note: "baseline", baseline: 0, time: 1796569017.123 }
    const single = file([first])
    expect(scoreView(scorePanel(single)!, single)).toMatchObject({ beaten: false, baseline: 0.78 })
    expect(scorePanel(file([{ ...first, note: "alternative" }]))?.baseline).toBe(0)
    expect(scorePanel(file([first, { score: 0.79, goal: "max" }]))?.baseline).toBe(0.78)
    expect(scorePanel(file([first, { score: 0.79, baseline: 0, goal: "max" }]))?.baseline).toBe(0)
    expect(scorePanel(file([first, { ...first, score: 0.82, baseline: 0.78, time: 1796569017.124 }]))?.x).toBeUndefined()
  })
  test("a tie against the previous winner still shows progress from the measured start", () => {
    for (const [goal, start, best, direction] of [["min", 30, 26, "lower"], ["max", 26, 30, "higher"]] as const) {
      const rows: Array<Record<string, number | string>> = [{ score: start, baseline: start, goal }, { score: best }, { score: best, baseline: best }]
      const results = file(rows)
      const view = scoreView(scorePanel(results)!, results)
      const note = `Best is 4 ${direction} than the starting score of ${start}.`
      expect(view.beaten).toBe(false)
      expect(view.plot.notes).toContain(note)
      const corrected = file([...rows, { retracts: 1, note: "bad measurement" }])
      expect(scoreView(scorePanel(corrected)!, corrected).plot.notes).not.toContain(note)
    }
  })
  test("what each attempt tried is named under the chart: the latest three, newest first, and the best one", () => {
    const noted = file([[22.15, "baseline"], [22.3, "kick 0.2"], [22.1, "remove square 7"], [22.4, "kick 0.4"], [22.2, "kick  0.1\n"], [22.5, ""]].map(([v, note]) => ({ score: v as number, goal: "min", note: note as string })))
    const panel = scorePanel(noted)!
    expect(attemptsOf(panel, noted)).toEqual([{ n: 6, score: "22.5", note: "", best: false }, { n: 5, score: "22.2", note: "kick 0.1", best: false }, { n: 4, score: "22.4", note: "kick 0.4", best: false }, { n: 3, score: "22.1", note: "remove square 7", best: true }])
    // the best among the latest is marked where it stands, and is not named twice
    expect(attemptsOf(panel, file([{ score: 3, goal: "min", note: "a" }, { score: 1, goal: "min", note: "b" }])).map(a => [a.n, a.best])).toEqual([[2, true], [1, false]])
    // no row says what it tried: nothing is listed, the dots of the chart say as much
    expect(attemptsOf(scorePanel(tried)!, tried)).toEqual([]); expect(scoreView(scorePanel(tried)!, tried).attempts).toEqual([])
    // a board's own score panel names the column that says it
    expect(attemptsOf({ type: "score", source: "t.jsonl", column: "side", goal: "min", note: "method" }, data({ t: [{ side: 2, method: "quench" }, { side: 1.5, method: "pressure" }] })).map(a => a.note)).toEqual(["pressure", "quench"])
    expect(parseBlock(JSON.stringify({ type: "board", panels: [{ type: "score", source: "t.jsonl", column: "side", goal: "min", note: "method" }] }))).toMatchObject({ block: { panels: [{ note: "method" }] } })
    // a row of a long file keeps the number it has in the file
    const long = data({ [SCORE_FILE]: [{ score: 2, goal: "min", note: "x" }, { score: 1, goal: "min", note: "y" }] }); long.runs[0]!.table.total = 5000
    expect(attemptsOf(scorePanel(long)!, long).map(a => a.n)).toEqual([5000, 4999])
    const lines = attemptLines(attemptsOf(panel, noted), 40)
    expect(lines.map(l => l.mark + l.score + l.note)).toEqual(["  #6  22.5  (nothing said)", "  #5  22.2  kick 0.1", "  #4  22.4  kick 0.4", "★ #3  22.1  remove square 7"])
    expect(attemptLines([{ n: 10, score: "2.38", note: "a", best: false }, { n: 9, score: "2.34", note: "b", best: true }], 30).map(l => l.mark)).toEqual(["  #10  ", "★  #9  "])
    // by the decimal point, as a person saw they were not: 2.29992 under 2.269851
    expect(attemptLines([{ n: 29, score: "2.269851", note: "a", best: true }, { n: 27, score: "2.29992", note: "b", best: false }, { n: 3, score: "12.5", note: "c", best: false }], 40).map(l => l.score)).toEqual([" 2.269851", " 2.29992 ", "12.5     "])
    expect(attemptLines(attemptsOf(panel, noted), 22)[3]!.note).toBe("  remove sq…"); for (const l of attemptLines(attemptsOf(panel, noted), 22)) expect(W(l.mark + l.score + l.note)).toBeLessThanOrEqual(22)
    // the rows it takes are counted, so the chart gives them up and nothing is pushed out of the pane
    const b: Board = { type: "board", panels: [panel] }
    const bare = file(noted.runs[0]!.table.rows.map(({ note: _note, ...r }) => r))
    expect(plotHeightFor(b, () => bare, 40, 80) - plotHeightFor(b, () => noted, 40, 80)).toBe(4)
  })
  test("the noise of a measure: what a row says of it, for which measure, and which bests lie within it", () => {
    const at = (list: Array<Record<string, unknown>>) => readScore(list.map((row, i) => ({ n: i + 1, row })))
    // said with the baseline, it is the noise of the file's measure; with none said there is none, and 0 is an answer
    expect(at([{ score: 0.84, goal: "max", name: "AUC", noise: 0.0004 }, { score: 0.85 }]).noise).toBe(0.0004)
    expect(at([{ score: 0.84, goal: "max", name: "AUC" }, { score: 0.85 }]).noise).toBeUndefined()
    expect(at([{ score: 22.3, goal: "min", noise: 0 }]).noise).toBe(0)
    expect(at([{ score: 22.3, goal: "min", noise: -1 }, { score: 22.2, noise: "small" }]).noise).toBeUndefined()
    // each measure has its own: a new measure has none until a row of it says one, and going back finds the first again
    const two = [{ score: 0.9, goal: "max", name: "Holdout", noise: 0.002 }, { score: 0.84, name: "Development", baseline: 0.84 }]
    expect(at(two).noise).toBeUndefined()
    expect(at([...two, { score: 0.85, noise: 0.0004 }]).noise).toBe(0.0004)
    expect(at([...two, { score: 0.85, noise: 0.0004 }, { score: 0.91, name: "Holdout" }]).noise).toBe(0.002)
    // a row with no score says it for the measure there is, or for one it names that was measured before; a name of its own names none
    expect(at([{ score: 0.84, goal: "max", name: "AUC" }, { noise: 0.0003, note: "Noise: five seeds of the baseline" }]).noise).toBe(0.0003)
    expect(at([...two, { name: "Holdout", noise: 0.003, note: "Noise of the holdout, again" }]).noise).toBeUndefined()
    expect(at([{ score: 0.84, goal: "max", name: "AUC" }, { name: "Seed study", noise: 0.0003, note: "Seed study: five seeds" }]).noise).toBe(0.0003)
    // one that was taken back says nothing, and rows before any name was said are of the measure there is
    expect(at([{ score: 0.84, goal: "max", name: "AUC", noise: 0.0004 }, { noise: 0.5, note: "Noise: wrong" }, { retracts: 2, note: "measured on another file" }]).noise).toBe(0.0004)
    expect(at([{ score: 1, goal: "max", noise: 0.1 }, { score: 2, name: "Accuracy" }]).noise).toBe(0.1)
    // the bests of a file: the first row, each that is beyond the noise of the last such, and those that are not
    const read = at([{ score: 0.8419, goal: "max", name: "AUC", noise: 0.0004 }, { score: 0.8425 }, { score: 0.8426 }, { score: 0.8420 }, { score: 0.8428 }, { score: 0.84295 }, { score: 0.8431 }])
    const steps = bestSteps(read)
    expect([...steps.real]).toEqual([1, 2, 6]); expect(steps.first).toBe(1)
    // small steps add up: row 6 stands 0.00045 above row 2, the last that was a gain; row 7 is within the noise of row 6
    expect([...steps.near].map(([n, over]) => [n, over.n])).toEqual([[3, 2], [5, 2], [7, 6]])
    expect([...bestSteps({ ...read, noise: undefined }).real]).toEqual([1, 2, 3, 5, 6, 7])
    // a row is read against the noise it says itself: a later row with another noise decides nothing about the rows
    // before it (a checker wrote the noise of every score into its row, and each row of a path read the file anew)
    const own = [{ score: 0.8376, goal: "max", name: "AUC", noise: 0.0013 }, { score: 0.8394, noise: 0.0002 }, { score: 0.8399, noise: 0.0002 }, { score: 0.8400, noise: 0.0002 }]
    expect([...bestSteps(at(own)).real]).toEqual([1, 2, 3])
    expect([...bestSteps(at(own)).near.keys()]).toEqual([4])
    const later = at([...own, { score: 0.8300, noise: 0.002 }])
    expect([...bestSteps(later).real]).toEqual([1, 2, 3])
    // the noise of the measure stays what the baseline's row said: a later row with a score says its own only. A row
    // that says none is read against the measure's (a path wrote steps of 0.00008 with no noise after a row whose own
    // was 0.00006, and each was a gain)
    expect(later.noise).toBe(0.0013)
    const path = [...own, { score: 0.8300, noise: 0.002 }, { score: 0.8410 }]
    expect([...bestSteps(at(path)).near.keys()]).toEqual([4, 6])
    // until a row with no score says the noise of the measure anew: then every row that says none is read against that
    const anew = at([...path, { noise: 0.0002, note: "Noise: paired, over five seeds" }])
    expect(anew.noise).toBe(0.0002)
    expect([...bestSteps(anew).real]).toEqual([1, 2, 3, 6])
    expect(beyond(0.8427, 0.8425, "max", 0.0004)).toBe(false); expect(beyond(0.8430, 0.8425, "max", 0.0004)).toBe(true); expect(beyond(0.8427, 0.8425, "max")).toBe(true)
    // under the chart: the noise, and how many bests lay within it
    const f = file([{ score: 0.8419, goal: "max", name: "AUC", noise: 0.0004 }, { score: 0.8425 }, { score: 0.8426 }, { score: 0.8428 }])
    expect(scoreView(scorePanel(f)!, f).plot.notes).toContain("The noise of this measure is 0.0004, as the score file says: 2 bests were better than the last gain by no more than the noise their rows are read against and are not counted as gains.")
    expect(scoreView(scorePanel(f)!, f).plot.lines[0]!.near).toEqual([false, false, true, true])
    const exact = file([{ score: 22.3, goal: "min", noise: 0 }, { score: 22.1 }])
    expect(scoreView(scorePanel(exact)!, exact).plot.notes).toContain("The noise of this measure is 0, as the score file says.")
    const none = file([{ score: 22.3, goal: "min" }, { score: 22.1 }])
    expect(scoreView(scorePanel(none)!, none).plot.notes.join("\n")).not.toContain("noise")
  })
  test("a row that does not count says nothing of the file: not the way that is better, the baseline or the name", () => {
    // two accuracies of the one that leads, 0.80 the best of them (an outside review of the reader, 2026-12-15)
    const base: Array<Record<string, number | string>> = [{ score: 0.7, goal: "max", name: "accuracy", baseline: 0.7, noise: 0.01 }, { score: 0.8, name: "accuracy" }]
    const read = (...more: Array<Record<string, unknown>>) => readScore([...base, ...more].map((row, i) => ({ n: i + 1, row: row as Record<string, unknown> })))
    // a path's row of another measure, with the way of that measure: read for its "goal", it made 0.70 the best
    const path = read({ path: "x", name: "loss", score: 0.1, goal: "min", baseline: 0.1 })
    expect(path).toMatchObject({ goal: "max", name: "accuracy", baseline: 0.7, best: { n: 2, score: 0.8 } }); expect(path.rows[2]!.out).toEqual({ by: "measure", why: "loss" })
    // a row of another measure that was taken back: it named the measure of the file, and no accuracy counted
    const taken = read({ name: "loss", score: 1, goal: "min", baseline: 1 }, { retracts: 3, note: "wrong" })
    expect(taken).toMatchObject({ goal: "max", name: "accuracy", baseline: 0.7, best: { n: 2, score: 0.8 } }); expect(taken.rows.filter(r => r.out).map(r => [r.n, r.out!.by])).toEqual([[3, "file"]])
    // a number that was only reported outside, under a name of its own
    const reported = read({ name: "loss", score: 0.2, goal: "min", origin: "reference", source: "a paper" })
    expect(reported).toMatchObject({ goal: "max", name: "accuracy", best: { n: 2, score: 0.8 } }); expect(reported.rows.filter(r => r.out).map(r => [r.n, r.out!.by])).toEqual([[3, "reference"]])
    // the Board reads the same: its heading, its way and its baseline are the reader's
    for (const more of [[{ path: "x", name: "loss", score: 0.1, goal: "min", baseline: 0.1 }], [{ name: "loss", score: 0.2, goal: "min", origin: "reference", source: "a paper" }]] as Array<Array<Record<string, number | string>>>)
      expect(scorePanel(file([...base, ...more]))).toMatchObject({ title: "accuracy", goal: "max", baseline: 0.7 })
    // a first row that held the only "goal" and was taken back for its number: the way it said still stands
    const only = readScore([{ score: 9, goal: "min" }, { score: 5 }, { retracts: 1, note: "wrong file" }, { score: 4 }].map((row, i) => ({ n: i + 1, row })))
    expect(only).toMatchObject({ goal: "min", best: { n: 4, score: 4 } })
    // one who works alone and begins to measure another way says the way of the new measure, as before
    expect(read({ name: "loss", score: 0.3, goal: "min", baseline: 0.3 }, { name: "loss", score: 0.2 })).toMatchObject({ goal: "min", name: "loss", baseline: 0.3, best: { n: 4, score: 0.2 } })
  })
  test("one file, measured more than one way: the rows of another measure stay in the record and count toward nothing", () => {
    // a holdout first, with higher numbers, then a later window of the same data: the best is of the measure the file names last
    const list: Array<Record<string, number | string>> = [
      { score: 0.9, goal: "max", name: "Holdout", baseline: 0.9, note: "Baseline: first model" }, { score: 0.95, note: "Wider model: holdout" },
      { score: 0.84, name: "Development", baseline: 0.84, note: "Baseline: measured on the later window" }, { score: 0.85, note: "Wider model: development" },
      { score: 0.97, name: "Holdout", note: "Late holdout row of a path" }, { score: 0.845, name: "Development", note: "Another idea" },
    ]
    const read = readScore(list.map((row, i) => ({ n: i + 1, row })))
    expect(read).toMatchObject({ name: "Development", baseline: 0.84, best: { n: 4, score: 0.85 }, tried: 6 })
    expect(read.rows.map(r => r.out?.by)).toEqual(["measure", "measure", undefined, undefined, "measure", undefined])
    expect(read.rows[4]!.out).toEqual({ by: "measure", why: "Holdout" }); expect(read.rows.map(r => r.of)).toEqual(["Holdout", "Holdout", "Development", "Development", "Holdout", "Development"])
    // the file goes back to the first measure: its rows count again, and those of the other do not
    const again = readScore([...list, { score: 0.91, name: "Holdout", note: "Back on the holdout" }].map((row, i) => ({ n: i + 1, row })))
    expect(again).toMatchObject({ name: "Holdout", best: { n: 5, score: 0.97 } }); expect(again.rows.filter(r => r.out).map(r => r.n)).toEqual([3, 4, 6])
    // Where an agent leads research paths, the measure is the one its own rows name: a row that names a path and gives
    // a number under another name stays in the record and changes nothing (a live run of ShareChat, 2026-12-11: a
    // path wrote a difference of 0.000033 as a score under a name of its own, and the file was read as that measure)
    const led: Array<Record<string, string | number>> = [
      { score: 0.7466, goal: "max", name: "Development ROC-AUC", baseline: 0.7466, noise: 0.0014 },
      { score: 0.8413, name: "Development ROC-AUC", path: "stable-screen" },
      { score: 0.8416, name: "Development ROC-AUC", path: "cross-family-panel", noise: 0.000002 },
      { score: 0.000033, name: "Teacher-swap pooled delta AUC", baseline: 0, path: "shared-residual", noise: 0.00001 },
      { name: "Teacher-swap pooled delta AUC", path: "shared-residual", note: "Secondary diagnostic, same jobs" },
      { score: 0.00004, name: "Teacher-swap pooled delta AUC", path: "shared-residual" },
    ]
    const ledRead = readScore(led.map((row, i) => ({ n: i + 1, row })))
    expect(ledRead).toMatchObject({ name: "Development ROC-AUC", best: { n: 3, score: 0.8416 }, noise: 0.0014 })
    expect(ledRead.rows.filter(r => r.out).map(r => [r.n, r.out])).toEqual([[4, { by: "measure", why: "Teacher-swap pooled delta AUC" }], [6, { by: "measure", why: "Teacher-swap pooled delta AUC" }]])
    expect(scorePanel(file(led))!.title).toBe("Development ROC-AUC")
    expect(scoreView(scorePanel(file(led))!, file(led)).plot.notes).toContain("2 rows were measured another way and are not counted here: Teacher-swap pooled delta AUC (2)")
    // the one that leads takes that measure up with a number of its own: then it is the measure, and the paths' rows under it count
    const taken = readScore([...led, { score: 0.00002, name: "Teacher-swap pooled delta AUC", note: "Measured again by the one that leads" }].map((row, i) => ({ n: i + 1, row })))
    expect(taken).toMatchObject({ name: "Teacher-swap pooled delta AUC", best: { n: 6, score: 0.00004 } }); expect(taken.rows.filter(r => r.out).map(r => r.n)).toEqual([1, 2, 3])
    // Until a row that names no path has given a number a name, every such row counts as before: paths that write
    // first, and an agent that names a line of its work in "path"
    const first = readScore([{ score: 1, goal: "max", name: "A", path: "one" }, { score: 2, name: "B", path: "two" }, { score: 3, name: "B", path: "one" }].map((row, i) => ({ n: i + 1, row })))
    expect(first).toMatchObject({ name: "B", best: { n: 3 } }); expect(first.rows.filter(r => r.out).map(r => r.n)).toEqual([1])
    // a row with a note and no score may carry a name of its own: it names no measure, and the scores before it go on counting
    const noted = readScore([{ score: 22.3, goal: "min", name: "Full score" }, { score: 22.1 }, { name: "Ring-offset diagnostic", note: "Ring offsets: no layout came of it" }].map((row, i) => ({ n: i + 1, row })))
    expect(noted).toMatchObject({ name: "Full score", best: { n: 2, score: 22.1 }, tried: 3, unscored: 1 }); expect(noted.rows.some(r => r.out)).toBe(false)
    expect(scorePanel(file([{ score: 22.3, goal: "min", name: "Full score" }, { name: "Ring-offset diagnostic", note: "Ring offsets: nothing" }]))!.title).toBe("Full score")
    // rows written before any name was said are of the measure there is, and a file that never names it has one measure
    expect(readScore([{ score: 1, goal: "max" }, { score: 3 }, { score: 2, name: "Accuracy" }].map((row, i) => ({ n: i + 1, row }))).best).toMatchObject({ n: 2 })
    // the panel: the figures, the scale and the chart are of the measure now, and one line says what is left out
    const f = file(list), v = scoreView(scorePanel(f)!, f)
    expect(v.figures.map(m => [m.label, m.value])).toEqual(expect.arrayContaining([["best so far", "0.85"], ["baseline", "0.84"], ["tried", "6"]]))
    expect(v.plot.notes).toContain("3 rows were measured another way and are not counted here: Holdout (3)"); expect(v.plot.lines[0]!.every).toEqual([0.84, 0.85, 0.845])
    expect(v.plot.notes.join("\n")).not.toContain("far below"); expect(v.plot.notes.join("\n")).not.toContain("far above")
    // the latest attempts are listed whatever their measure, those of the other one with what their number was
    expect(attemptsOf(scorePanel(f)!, f).map(a => [a.n, a.best])).toEqual([[6, false], [5, false], [4, true]])
    expect(attemptsOf(scorePanel(f)!, f).find(a => a.n === 5)!.note).toContain("measured another way, not counted: Holdout")
  })

  test("a result that breaks a rule of the task is a result, and says so beside its score", () => {
    // the ShareChat run, 2026-12-11: the row-only work under one measure, the work across rows under another
    const rows: Array<Record<string, string | number>> = [
      { score: 0.7466, goal: "max", name: "Development ROC-AUC", baseline: 0.7466, noise: 0.0014 },
      { score: 0.8416, name: "Development ROC-AUC", path: "cross-family-panel" },
      { score: 0.8793, goal: "max", name: "Unrestricted development ROC-AUC", baseline: 0.8793, noise: 0.0015, breaks: "reads other rows of the same request.  " },
      { score: 0.9223, name: "Unrestricted development ROC-AUC", path: "crossrow-post-trace", breaks: "reads later rows of the same post and viewer" },
    ]
    const read = readScore(rows.map((row, i) => ({ n: i + 1, row })))
    // it counts: the best of its measure, drawn and compared like any other
    expect(read).toMatchObject({ name: "Unrestricted development ROC-AUC", best: { n: 4, score: 0.9223 }, breaks: "reads later rows of the same post and viewer" })
    expect(scoreView(scorePanel(file(rows))!, file(rows)).plot.notes).toContain("The best row says it breaks a rule of the task: reads later rows of the same post and viewer. It is a result of the work, and not one the task counts.")
    // the measure that keeps the rule says no such thing, and neither does a best that says none
    const kept = readScore(rows.slice(0, 2).map((row, i) => ({ n: i + 1, row })))
    expect(kept.breaks).toBeUndefined(); expect(scoreView(scorePanel(file(rows.slice(0, 2)))!, file(rows.slice(0, 2))).plot.notes.join(" ")).not.toContain("breaks a rule")
    expect(breaksOf({ breaks: "  " })).toBeUndefined(); expect(breaksOf({ breaks: 3 })).toBeUndefined(); expect(breaksOf(undefined)).toBeUndefined()
  })
  test("one reader of the file: a row taken back, or disproved by the judge, is not the best, and an attempt that wrote NaN failed", () => {
    const three: Array<Record<string, number | string>> = [{ score: 2.2, goal: "min", note: "lr 0.1" }, { score: 1.5, note: "lr 0.3" }, { score: 2.18, note: "correction of row 2" }]
    const rows = three.map((row, i) => ({ n: i + 1, row }))
    // told to append a corrected row, an agent did: the wrong row stayed the best for the judge, the board and the next conversation
    expect(readScore(rows).best).toMatchObject({ n: 2, score: 1.5 })
    const back = [...rows, { n: 4, row: { retracts: 2, note: "copied the wrong number" } }]
    expect(readScore(back)).toMatchObject({ goal: "min", best: { n: 3, score: 2.18 }, tried: 3, failed: 0 }); expect(readScore(back).rows[1]!.out).toEqual({ by: "file", why: "copied the wrong number" })
    // only an earlier row can be taken back, and a list takes back several
    expect(readScore([...rows, { n: 4, row: { retracts: 9 } }]).best).toMatchObject({ n: 2 }); expect(readScore([{ n: 1, row: { score: 1, goal: "min", retracts: 1 } }]).best).toMatchObject({ n: 1 })
    expect(readScore([...rows, { n: 4, row: { retracts: [1, 2] } }]).best).toMatchObject({ n: 3 })
    // A verdict belongs to the specific attempt that the judge measured.
    const disproved = [{ n: 2, score: 1.5, judged: "2.41", hash: rowHash(three[1]!) }]
    expect(readScore(rows, { disproved })).toMatchObject({ best: { n: 3 }, rows: [{}, { out: { by: "judge", why: "2.41" } }, {}] })
    expect(readScore(rows.map(r => r.n === 2 ? { ...r, row: { ...r.row, note: "another attempt" } } : r), { disproved }).best).toMatchObject({ n: 2 })
    expect(readScore([...rows, { n: 4, row: { score: NaN, note: "lr 3" } }])).toMatchObject({ tried: 4, failed: 1, best: { n: 2 } })
    // the panel reads it the same way: the best, what was tried and what failed, and why a row is not drawn
    const f = file([...back.map(b => b.row), { score: NaN, note: "lr 3" }]), v = scoreView(scorePanel(f)!, f)
    expect(v.figures.map(m => [m.label, m.value])).toEqual([["best so far", "2.18"], ["tried", "4"], ["failed", "1"]]); expect(v.verdict).toBe("4 tried")
    expect(v.plot.notes).toContain("row 2 (1.5) is taken back: copied the wrong number"); expect(v.plot.lines[0]!.every).toEqual([2.2, 2.18])
    // along the bottom a row is named by its row of the file, as the attempts name it: the one taken back is not drawn, and 3 is not called 2
    expect(v.plot.marks.map(m => m.label)).toEqual(["1", "3", "5"])
    expect(attemptsOf(scorePanel(f)!, f).map(a => [a.n, a.score, a.note, a.best])).toEqual([[5, "NaN", "lr 3", false], [3, "2.18", "correction of row 2", true], [2, "1.50", "lr 0.3 · taken back: copied the wrong number", false]])
    const judged = scoreView(scorePanel(file(rows.map(r => r.row)))!, { ...file(rows.map(r => r.row)), disproved })
    expect(judged.figures[0]!.value).toBe("2.18"); expect(judged.plot.notes).toContain("row 2 (1.5) does not count: the judge printed 2.41")
    // A number that was only reported outside is shown beside the work and is no result held here.
    const outside = [...rows, { n: 4, row: { score: 1.1, origin: "reference", source: "published packings", note: "Published records import" } }]
    expect(readScore(outside)).toMatchObject({ best: { n: 2, score: 1.5 }, tried: 4 }); expect(readScore(outside).rows[3]!.out).toEqual({ by: "reference", why: "published packings" })
    const o = file(outside.map(r => r.row)), ov = scoreView(scorePanel(o)!, o)
    expect(ov.figures.map(m => [m.label, m.value])).toEqual([["best so far", "1.5"], ["reported outside", "1.1"], ["tried", "4"]])
    expect(ov.plot.notes.some(n => n.includes("row 4"))).toBe(false); expect(ov.plot.lines[0]!.every).toEqual([2.2, 1.5, 2.18])
    expect(attemptsOf(scorePanel(o)!, o)[0]).toMatchObject({ n: 4, note: "Published records import · a number reported outside, not held here: published packings", best: false })
    // A result from outside that is held here is knowledge like any other: it counts, it is the best while nothing is
    // better, and the label says where it is from. The best that was made here stands beside it.
    const held = [...rows, { n: 4, row: { score: 1.1, origin: "outside", source: "published packings", note: "Published records, replayed here" } }]
    const hr = readScore(held)
    expect(hr).toMatchObject({ best: { n: 4, score: 1.1, outside: { source: "published packings" } }, own: { n: 2, score: 1.5 }, tried: 4 }); expect(hr.rows[3]!.out).toBeUndefined()
    const h = file(held.map(r => r.row)), hv = scoreView(scorePanel(h)!, h)
    expect(hv.figures.map(m => [m.label, m.value])).toEqual([["best so far, from outside", "1.1"], ["made here", "1.5"], ["tried", "4"]])
    expect(hv.plot.lines[0]!.every).toEqual([2.2, 1.5, 2.18, 1.1])
    expect(attemptsOf(scorePanel(h)!, h)[0]).toMatchObject({ n: 4, note: "Published records, replayed here · from outside: published packings", best: true })
    // what was made from it by work here is the best like any attempt, and the held result then stands beside it
    const built = [...held, { n: 5, row: { score: 1.05, note: "made from the published packings" } }], br = readScore(built)
    expect(br).toMatchObject({ best: { n: 5, score: 1.05 }, own: { n: 5, score: 1.05 } }); expect(br.best!.outside).toBeUndefined()
    const bf = file(built.map(r => r.row))
    expect(scoreView(scorePanel(bf)!, bf).figures.map(m => [m.label, m.value])).toEqual([["best so far", "1.05"], ["from outside", "1.1"], ["tried", "5"]])
    // one that a later row took back does not count, from outside or not
    expect(readScore([...held, { n: 5, row: { retracts: 4, note: "the file was not valid" } }])).toMatchObject({ best: { n: 2, score: 1.5 }, own: { n: 2 } })
    // two totals that agree in their first twelve digits are one result, in the line of the best as in the best row
    expect(bestSoFar([22.08151351088039, 22.08151351088036, 22.07], "min")).toEqual([22.08151351088039, 22.08151351088039, 22.07])
    // every attempt failed: tried, and none that counts
    const failed = file([{ score: NaN, goal: "min" }, { score: Infinity }])
    expect(scoreView(scorePanel(failed)!, failed)).toMatchObject({ verdict: "2 tried, none that counts" })
    expect(rowsOf(f.runs[0]!.table).map(r => r.n)).toEqual([1, 2, 3, 4, 5])
  })
  test("what others added while a path works says each best new row with where it is from, and a note with no score did not fail", () => ownHome(() => {
    const acc = { name: "accuracy", goal: "max" }
    const p = place({ [SCORE_FILE]: jsonl([
      { ...acc, score: 0.78, note: "baseline" },
      { ...acc, path: "one", score: 0.96, note: "household smoothing" },
      { retracts: 2, note: "same households crossed the split" },
      { ...acc, path: "two", score: 0.9, origin: "outside", source: "a published notebook", note: "their model" },
      { path: "two", note: "predictions did not change" },
    // a failed attempt as a program writes it: JSON has no NaN, and the reader takes the literal
    ]) + '{"name":"accuracy","goal":"max","path":"three","score":NaN,"note":"ran out of memory"}\n' + jsonl([
      { ...acc, path: "three", score: 0.85, breaks: "no external data", note: "with external data" },
    ]) })
    // row 2 was taken back and row 6 failed: two. The note of row 5 gave no score, and is neither
    expect(addedByOthers(p.dir, 1, "mine")).toEqual({ upTo: 7, line: `Since your last compute command, 5 attempts were added to ${SCORE_FILE} by others (2 failed or do not count). The best new one of each: path "two": 0.9, from outside: a published notebook (their model); path "three": 0.85, breaks: no external data (with external data). The best of all attempts is 0.9 from outside. Best made here: 0.85.` })
    expect(triedHere(p.dir)).toContain("The best is 0.9 from outside. Best made here: 0.85.")
    // the number of a row that was taken back is said nowhere
    expect(addedByOthers(p.dir, 1, "mine").line).not.toContain("0.96")
  }))
  test("prior work separates close scores, discarded imports and numbers only reported elsewhere", () => ownHome(() => {
    const p = place({ [SCORE_FILE]: jsonl([
      { score: 1.00000000004, goal: "min", origin: "outside", source: "checked file" },
      { score: 0.5, origin: "outside", source: "bad file" },
      { retracts: 2, note: "invalid" },
      { score: 0.1, origin: "reference", source: "public claim" },
    ]) })
    expect(triedHere(p.dir)).toContain("from outside. Best made here: none yet.")
    appendFileSync(join(p.dir, SCORE_FILE), jsonl([{ score: 1.00000000003, note: "new construction" }]))
    expect(triedHere(p.dir)).toContain("The best is 1.00000000003 made here. Best from outside: 1.00000000004.")
  }))
  test("what was tried in a directory before is told to the next agent there, and a helper is told where its asker keeps the score", () => ownHome(() => {
    expect(isScoreFile("roguescientist-score.jsonl")).toBe(true); expect(isScoreFile("roguescientist-score-2026-12-01.jsonl")).toBe(true); expect(isScoreFile("roguescientist-scores.jsonl")).toBe(false); expect(isScoreFile("roguescientist-score.json")).toBe(false)
    const p = place()
    expect(triedHere(p.dir)).toBeUndefined(); expect(triedHere(join(p.dir, "not-there"))).toBeUndefined(); expect(helperScoreHint(p.dir)).toBeUndefined()
    p.write(SCORE_FILE, jsonl([{ score: 22.15, goal: "min", baseline: 22.15, name: "Full score", note: "baseline" }, { score: 22.3, note: "kick 0.2" }, { score: 22.1, note: "remove square 7" }, { score: 22.1, note: "remove square 7" }, { score: 22.4, note: "kick 0.4" }, { score: 22.2, note: "kick 0.1" }]) + "not json\n")
    p.write("roguescientist-score-old.jsonl", jsonl([{ score: 0.5, goal: "max", note: "lr 3e-4" }, { score: 0.7, goal: "max", note: "lr 1e-3" }]))
    p.write("roguescientist-score-empty.jsonl", jsonl([{ loss: 1 }])); p.write("other.jsonl", jsonl([{ score: 1, goal: "min" }]))
    utimesSync(join(p.dir, "roguescientist-score-old.jsonl"), new Date(Date.now() - 86_400_000), new Date(Date.now() - 86_400_000))
    const told = triedHere(p.dir)!.split("\n")
    expect(told[0]).toBe(`What was tried in this directory before, by the score files in ${p.dir}:`)
    expect(told[1]).toMatch(/^- roguescientist-score\.jsonl, last written \d{4}-\d\d-\d\d \d\d:\d\d: 6 attempts at "Full score", lower is better\. The best is 22\.1, which beats the baseline of 22\.15 by 0\.05\.$/)
    // of two attempts that tried the same thing, one is named
    expect(told[2]).toBe("  The best attempts: row 3: 22.1, remove square 7; row 1: 22.15, baseline; row 6: 22.2, kick 0.1.")
    expect(told[3]).toBe("  The last attempts: row 4: 22.1, remove square 7; row 5: 22.4, kick 0.4.")
    expect(told[4]).toMatch(/^- roguescientist-score-old\.jsonl, last written .*: 2 attempts, higher is better\. The best is 0\.7\.$/); expect(told[5]).toBe("  The best attempt: row 2: 0.7, lr 1e-3.")
    expect(told[6]).toBe("Leave archived roguescientist-score-*.jsonl files intact. Other project files can change as the task requires."); expect(told).toHaveLength(7)
    expect(helperScoreHint(p.dir)).toContain(`keeps the score of its experiment in ${join(p.dir, SCORE_FILE)}`)
    expect(helperScoreHint(p.dir)).toContain("roguescientist score add")
    expect(helperScoreHint(p.dir)).toContain('--retracts N --note "why" (rows start at 1)')
    const bare = place({ [SCORE_FILE]: jsonl([{ score: 3, goal: "max", baseline: 5 }]) })
    expect(triedHere(bare.dir)!.split("\n").slice(1, 3)).toEqual([expect.stringMatching(/1 attempt, higher is better\. The best is 3, and the baseline of 5 was not beaten\.$/), "  No row says what it tried (there is no note in them)."])
    // read as the judge reads it: a row taken back is said and is not the best, an attempt that wrote NaN failed
    const wrong = place({ [SCORE_FILE]: jsonl([{ score: 2.2, goal: "min", note: "lr 0.1" }, { score: 1.5, note: "lr 0.3" }, { score: 2.18, note: "correction of row 2" }, { retracts: 2, note: "copied the wrong number" }]) + '{"score": NaN, "note": "lr 3"}\n' })
    const fixed = triedHere(wrong.dir)!.split("\n")
    expect(fixed[1]).toMatch(/: 4 attempts, lower is better\. 1 of them failed: its score is NaN or infinite\. The best is 2\.18\.$/)
    expect(fixed[2]).toBe("  The best attempts: row 3: 2.18, correction of row 2; row 1: 2.2, lr 0.1.")
    expect(fixed[3]).toBe("  The last attempts: row 2: 1.5, lr 0.3 (taken back: copied the wrong number); row 5: NaN, lr 3.")
    expect(fixed.at(-1)).toContain("Leave archived roguescientist-score-*.jsonl files intact.")
    // Retractions are explained once with the score command, independent of whether history was available.
    expect(helperScoreHint(wrong.dir)).toContain('Correct a row with --retracts N --note "why" (rows start at 1)')
    // a row with a note and no score is a trial that gave none: it is counted, and it is not said to have failed
    const notes = place({ [SCORE_FILE]: jsonl([{ score: 2.5, goal: "min", note: "grid" }, { score: null, note: "crop of layout 12: no gain" }, { note: "crop of layout 13: no gain" }]) + '{"score": NaN, "note": "diverged"}\n' })
    const noted = triedHere(notes.dir)!.split("\n")
    expect(noted[1]).toMatch(/: 4 attempts, lower is better\. 2 of them have no score\. 1 of them failed: its score is NaN or infinite\. The best is 2\.5\.$/)
    expect(noted[3]).toBe("  The last attempts: row 2: no score, crop of layout 12: no gain; row 3: no score, crop of layout 13: no gain; row 4: NaN, diverged.")
    expect(triedHere(place({ [SCORE_FILE]: jsonl([{ goal: "min", note: "nothing came of it" }]) }).dir)).toContain("1 attempt, lower is better. It has no score. None has a score that counts.")
    const read = readScore([{ n: 1, row: { score: 2.5 } }, { n: 2, row: { score: null, note: "none" } }, { n: 3, row: { score: NaN } }])
    expect([read.tried, read.failed, read.unscored]).toEqual([3, 1, 1])
    // every attempt failed, or was taken back: there is no best to build on, and that is said
    expect(triedHere(place({ [SCORE_FILE]: '{"score": NaN, "goal": "max"}\n' }).dir)).toContain("1 attempt, higher is better. It failed: its score is NaN or infinite. None has a score that counts.")
  }))
  test("a file that cannot be drawn says why, and one that is not there says nothing", () => {
    expect(scoreFileFault({ runs: [], more: 0 })).toBeUndefined(); expect(scoreFileFault(tried)).toBeUndefined()
    expect(scoreFileFault(file([{ score: 1 }]))).toBe(`${SCORE_FILE} has rows, and none says which way is better: write "goal":"min" or "goal":"max" in a row.`)
    expect(scoreFileFault(file([{ value: 1, goal: "min" }]))).toBe(`${SCORE_FILE} has rows, and none has a number in "score".`)
  })
  test("the score stands first on the board that is drawn, and alone when no board was handed over", () => {
    const none = { runs: [], more: 0 }
    expect(boardShown(undefined, none)).toBeUndefined(); expect(boardShown(board(), none)).toEqual(board())
    expect(boardShown(undefined, tried)).toMatchObject({ type: "board", title: "Full score", panels: [{ type: "score", source: SCORE_FILE }] })
    const both = boardShown(board(), tried)!
    expect(both.title).toBe("Sweep"); expect(both.panels.map(p => p.type)).toEqual(["score", "metrics", "runs", "plot"])
    // a board that draws the score file as a score keeps its own panel, and one that is full stays at twelve
    const own = { ...board(), panels: [{ type: "score" as const, source: SCORE_FILE, column: "score", goal: "min" as const }] }
    expect(boardShown(own, tried)).toEqual(own)
    // a score panel of another file is another number: the score of the score file still stands first
    const other = { ...board(), panels: [{ type: "score" as const, source: "other.jsonl", column: "v", goal: "max" as const }] }
    expect(boardShown(other, tried)!.panels.map(p => p.source)).toEqual([SCORE_FILE, "other.jsonl"])
    // a plot of the score file, whole, is that chart already: it is the one left out (Experiment 014)
    const plotted = { ...board(), panels: [{ type: "plot" as const, source: SCORE_FILE, x: "time", y: ["score"], best: "max" as const }] }
    expect(boardShown(plotted, tried)!.panels).toMatchObject([{ type: "score", source: SCORE_FILE }])
    // the score file drawn another way (by path, some rows, as bars) does not take the score and its attempts off the Board
    const byPath = { ...board(), panels: [
      { type: "bars" as const, source: SCORE_FILE, value: "score", by: "path", take: "max" as const, goal: "max" as const, where: { path: ["a", "b"] } },
      { type: "plot" as const, source: SCORE_FILE, x: "time", y: ["score"], by: "path", best: "max" as const, where: { path: ["a", "b"] } },
    ] }
    expect(boardShown(byPath, tried)!.panels.map(p => p.type)).toEqual(["score", "bars", "plot"])
    expect(boardShown({ ...board(), panels: Array.from({ length: 12 }, () => board().panels[0]!) }, tried)!.panels).toHaveLength(12)
  })
  test("a board that was refused is found in a reply, with why", () => {
    const block = (o: object) => "Here it is.\n\n```roguescientist\n" + JSON.stringify(o) + "\n```\n\nDone."
    expect(refusedBoards(block(BOARD))).toEqual([]); expect(refusedBoards("no block here")).toEqual([])
    expect(refusedBoards(block({ type: "board", panels: Array.from({ length: 13 }, () => BOARD.panels[0]) }))).toEqual(["panels has more than 12 entries"])
    // a block of another kind that is not valid is not a board that was refused
    expect(refusedBoards(block({ type: "table", title: "the board", columns: [] }))).toEqual([])
    const text = feedbackText(undefined, [], [], { refused: ["panels has more than 12 entries"] })
    expect(text.startsWith(`${FEEDBACK_OPENING} a board you handed over: the block was not valid`)).toBe(true); expect(text).toContain("- panels has more than 12 entries"); expect(text).toContain("Hand the board over again as a valid block.")
    const fault = feedbackText(undefined, [], [], { fault: scoreFileFault(file([{ score: 1 }])) })
    expect(fault.startsWith(`${FEEDBACK_OPENING} the score of this experiment:`)).toBe(true); expect(fault).toContain('write "goal":"min" or "goal":"max" in a row')
  })
})

describe("a long score file, counted as the judge counts it", () => {
  /** A score file of 2,500 rows, of which the feed holds the latest: row 11 is the best, and says what it tried. */
  const rowsWith = (at: Record<number, object>, length = 2500): object[] => Array.from({ length }, (_, i) => at[i + 1] ?? (i === 0 ? { score: 100, goal: "min", name: "Loss", baseline: 50, note: "start" } : { score: 100 + (i % 7), note: `try ${i + 1}` }))
  async function long(rows: object[], limits: Partial<typeof FEED_LIMITS> = { rows: 200 }) {
    const saved = { ...FEED_LIMITS }
    Object.assign(FEED_LIMITS, limits)
    try { const p = place({ [SCORE_FILE]: jsonl(rows) }); await p.feed.refresh([SCORE_FILE]); return { ...p, d: p.feed.data(SCORE_FILE) } } finally { Object.assign(FEED_LIMITS, saved) }
  }
  test("metrics and bars count only the scores that survive retraction", async () => {
    const { feed } = place({ [SCORE_FILE]: '{"score":5,"goal":"min"}\n{"score":4}\n{"score":NaN}\n{"retracts":[2,3]}\n' })
    await feed.refresh([SCORE_FILE])
    const d = feed.data(SCORE_FILE)
    const metrics = { type: "metrics", source: SCORE_FILE, items: [{ label: "Scores", column: "score", take: "count" }] } as const
    const m: Panel = { ...metrics, items: [...metrics.items] }
    expect(metricsView(m, panelData(m, d))).toEqual([{ label: "Scores", value: "1" }])
    expect(metricsWarnings(m, panelData(m, d))).toEqual([])
    const bars = { type: "bars", source: SCORE_FILE, value: "score", take: "count" } as const
    expect(barsView(bars, panelData(bars, d)).bars[0]?.value).toBe(1)
    expect(d.runs[0]?.table.stats?.get("score")?.count).toBe(3)
  })
  test("retained totals follow late retractions of an evicted score and a non-finite value", async () => {
    const saved = FEED_LIMITS.rows
    FEED_LIMITS.rows = 20
    try {
      const prefix = '{"score":NaN,"goal":"min"}\n{"score":42}\n{"score":Infinity}\n'
      const { feed, write } = place({ [SCORE_FILE]: prefix + jsonl(Array.from({ length: 1100 }, (_, i) => ({ score: i % 2 ? 100 : 1 }))) })
      await feed.refresh([SCORE_FILE])
      expect(feed.data(SCORE_FILE).runs[0]!.table.lines?.[0]).toBeGreaterThan(3)
      write(SCORE_FILE, '{"retracts":[1,2]}\n', true)
      await feed.refresh([SCORE_FILE])
      const result = () => statsOf(onlyCounted(feed.data(SCORE_FILE)).runs[0]!.table, "score")
      expect(result()).toMatchObject({ count: 1101, bad: 1, badAt: 3, before: 0, kinds: [Infinity], min: 1, max: 100, last: 100 })
      write(SCORE_FILE, '{"score":200}\n', true)
      await feed.refresh([SCORE_FILE])
      expect(result()).toMatchObject({ count: 1102, bad: 1, max: 200, last: 200 })
      // rows that do not count and came with no score were never counted in this column: leaving them out takes
      // nothing from it. A live run had written 12 layouts of others as rows with a note and no score, and its
      // Board said "score is non-finite in -7 rows" (2026-12-09).
      write(SCORE_FILE, '{"origin":"reference","source":"a forum","note":"a layout others published"}\n{"origin":"reference","source":"a forum","note":"another one"}\n{"note":"nothing to count"}\n{"retracts":1108,"note":"written twice"}\n', true)
      await feed.refresh([SCORE_FILE])
      expect(result()).toMatchObject({ count: 1102, bad: 1, badAt: 3, max: 200, last: 200 })
      expect(oddNotes(onlyCounted(feed.data(SCORE_FILE)), ["score"], null)).toEqual(["score is Infinity in 1 row, at row 3"])
    } finally { FEED_LIMITS.rows = saved }
  })
  test("non-score panels exclude a hashed judge disproof outside the retained rows and extrema", async () => {
    const saved = FEED_LIMITS.rows
    FEED_LIMITS.rows = 20
    try {
      const judged = { score: 50, goal: "min", details: { seed: 7 } }, retracted = { score: 51 }
      const counts = [{ label: "Scores", column: "score", take: "count" as const }]
      const metrics = { type: "metrics", source: SCORE_FILE, items: counts } as const
      const { feed, write } = place({ [SCORE_FILE]: jsonl([judged, retracted, ...Array.from({ length: 1100 }, (_, i) => ({ score: i % 2 ? 100 : 1 })), { retracts: 2 }]) })
      const look = (list: Array<{ n: number; score: number; hash: string }> = []) => feed.refresh([SCORE_FILE], Date.now(), [], [], [], [], list)
      const value = () => metricsView(metrics, panelData(metrics, feed.data(SCORE_FILE)))[0]?.value
      await look()
      const t = feed.data(SCORE_FILE).runs[0]!.table, raw = statsOf(t, "score")
      expect(t.lines?.[0]).toBeGreaterThan(2)
      expect([...(raw.lows ?? []), ...(raw.highs ?? [])].some(e => e.at <= 2)).toBe(false)
      expect(value()).toBe("1,101")

      const wrong = { n: 1, score: 50, hash: rowHash({ ...judged, details: { seed: 8 } }) }
      await look([wrong])
      expect(value()).toBe("1,101")

      const list = [{ ...wrong, hash: rowHash(judged) }, { n: 2, score: 51, hash: rowHash(retracted) }]
      expect(await look(list)).toBe(true)
      expect(value()).toBe("1,100")
      expect(await look(list.map(d => ({ ...d })).reverse())).toBe(false)

      write(SCORE_FILE, '{"score":200}\n', true)
      expect(await look(list)).toBe(true)
      expect(value()).toBe("1,101")
      expect(await look()).toBe(true)
      expect(value()).toBe("1,102")
    } finally { FEED_LIMITS.rows = saved }
  })
  test("merged histories count each file's local retractions after clipping the table", async () => {
    const saved = FEED_LIMITS.rows
    FEED_LIMITS.rows = 2
    try {
      const source = "runs/*/*.jsonl"
      const { feed } = place({
        "runs/a/01.jsonl": jsonl([{ score: 3 }, { score: 4 }, { retracts: 2 }]),
        "runs/a/02.jsonl": jsonl([{ score: 2 }, { score: 1 }, { retracts: 2 }]),
      })
      await feed.refresh([source])
      const d = feed.data(source)
      expect(d.runs[0]!.table.lines).toEqual([5, 6])
      expect(statsOf(onlyCounted(d).runs[0]!.table, "score")).toMatchObject({ count: 2, min: 2, minAt: 4, max: 3, last: 2, lastAt: 4 })
    } finally { FEED_LIMITS.rows = saved }
  })
  test("the best row no longer held is the one marked, with what it tried, and the goal of the first row still counts", async () => {
    const { d } = await long(rowsWith({ 11: { score: 1, note: "warmup 200" } }))
    expect(d.runs[0]!.table.cut).toBe(true)
    // the goal, the baseline and the name were written once, in row 1, which is no longer held
    const panel = scorePanel(d)!
    expect(panel).toMatchObject({ title: "Loss", goal: "min", baseline: 50 })
    const v = scoreView(panel, d), held = d.runs[0]!.table.rows.filter(r => typeof r.score === "number").length
    expect(v.figures.map(f => [f.label, f.value])).toEqual([["best so far", "1"], ["baseline", "50"], ["gain (98 %)", "49"], ["tried", "2,500"], [`below the baseline in the latest ${precise(held)}`, "0"]])
    // the star was on the best of the rows held; it is on row 11, named with the note the feed kept of it
    expect(v.attempts.map(a => [a.n, a.score, a.note, a.best])).toEqual([[2500, "100", "try 2500", false], [2499, "106", "try 2499", false], [2498, "105", "try 2498", false], [11, "1", "warmup 200", true]])
    expect(v.attempts.filter(a => a.best)).toHaveLength(1)
  })
  test("a best row taken back after it is no longer held: the next best counts, on the board as for the judge, and it is said", async () => ownHome(async () => {
    const back = await long(rowsWith({ 11: { score: 1, note: "warmup 200" }, 12: { retracts: 11, note: "a leak in the split" }, 13: { score: 2, note: "lr 3e-4" } }))
    let v = scoreView(scorePanel(back.d)!, back.d)
    expect(v.figures[0]).toMatchObject({ label: "best so far", value: "2" }); expect(bestRow(back.dir)).toMatchObject({ best: { n: 13, score: 2 } })
    expect(v.plot.notes).toContain("row 11 (1) is taken back: a leak in the split")
    expect(v.attempts.find(a => a.best)).toEqual({ n: 13, score: "2", note: "lr 3e-4", best: true })
    expect(v.plot.lines[0]!.values.every(x => x === 2)).toBe(true) // the best line does not start from the row taken back
    // taken back by the last row, long after: row 12 is the best
    const late = await long(rowsWith({ 11: { score: 1, note: "warmup 200" }, 12: { score: 2, note: "lr 3e-4" }, 2500: { retracts: 11, note: "a leak" } }))
    v = scoreView(scorePanel(late.d)!, late.d)
    expect(v.figures[0]!.value).toBe("2"); expect(v.attempts.find(a => a.best)?.n).toBe(12); expect(bestRow(late.dir)).toMatchObject({ best: { n: 12, score: 2 } })
    expect(v.plot.notes).toContain("row 11 (1) is taken back: a leak")
    // a list takes back several, also through the feed
    const list = await long(rowsWith({ 11: { score: 1 }, 12: { score: 2 }, 13: { score: 3 }, 2500: { retracts: [11, 12], note: "both leaked" } }))
    expect([...list.d.runs[0]!.table.taken!.keys()]).toEqual([11, 12])
    expect(scoreView(scorePanel(list.d)!, list.d).figures[0]!.value).toBe("3"); expect(bestRow(list.dir)).toMatchObject({ best: { n: 13, score: 3 } })
    // a plot of the score file draws what the judge counts: the row taken back is not its best
    const plot: Panel = { type: "plot", source: SCORE_FILE, y: ["score"], best: "min" }
    expect(Math.min(...plotView(plot, panelData(plot, back.d)).lines[0]!.values)).toBe(2)
    expect(Math.min(...plotView(plot, back.d).lines[0]!.values)).toBe(1) // read raw, it was 1
  }))
  test("the score file is read whole up to the judge's limit, and a long file read from its later part keeps its row numbers", async () => {
    const saved = { ...FEED_LIMITS }
    try {
      Object.assign(FEED_LIMITS, { first: 600 })
      const { feed } = place({ [SCORE_FILE]: jsonl(Array.from({ length: 100 }, (_, i) => ({ score: i, goal: "max", note: "a few words of what was tried" }))), "big.jsonl": jsonl(Array.from({ length: 2000 }, (_, i) => ({ step: i + 1, loss: 1 / (i + 1) }))) })
      await feed.refresh([SCORE_FILE, "big.jsonl"])
      expect(feed.data(SCORE_FILE).runs[0]!.table).toMatchObject({ cut: false, total: 100 })
      const t = feed.data("big.jsonl").runs[0]!.table
      expect(t.cut).toBe(true); expect(t.rows.length).toBeLessThan(2000)
      // the lines before the part read are counted: row 1990 of the file is called 1990, as the judge and the agent call it
      expect(t.lines!.at(-1)).toBe(2000); expect(t.rows.every((r, i) => r.step === t.lines![i])).toBe(true)
    } finally { Object.assign(FEED_LIMITS, saved) }
  })
  test("a run made of more files than a source reads says that its first files are not read", async () => {
    const saved = { ...FEED_LIMITS }
    try {
      Object.assign(FEED_LIMITS, { files: 2 })
      const { feed } = place(Object.fromEntries([1, 2, 3, 4, 5].map(k => [`scratch/codex/r${k}.tsv`, `trial\tside\n${k}\t${20 - k}\n`])))
      await feed.refresh(["scratch/*/*.tsv"])
      const d = feed.data("scratch/*/*.tsv")
      expect(d.runs[0]).toMatchObject({ name: "codex", left: 3 })
      const note = "the first 3 files of the run are not read: a run is read from its last files by name"
      expect(plotView({ type: "plot", source: "scratch/*/*.tsv", y: ["side"] }, d).notes).toContain(note)
      expect(runsView({ type: "runs", source: "scratch/*/*.tsv", metric: "side", goal: "min", show: [] }, d, 3000, 80).notes).toContain(note)
    } finally { Object.assign(FEED_LIMITS, saved) }
  })
  test("where a row stands is said as the person reads it: a time in seconds since 1970 is a clock", () => {
    const t0 = 1764928920
    const notes = oddNotes(data({ r: [{ time: t0, loss: 1 }, { time: t0 + 60, loss: NaN }] }), ["loss"], "time")
    expect(notes[0]).toContain(clock((t0 + 60) * 1000, 0)); expect(notes[0]).not.toContain("1,764,928,980")
    // a column that is all NaN is a warning, drawn as one; a file not there yet is not
    const plot: Panel = { type: "plot", source: "r.jsonl", y: ["loss"] }
    expect(waitingOf(plot, data({ r: [{ loss: NaN }] }))).toMatchObject({ warn: true }); expect(waitingOf(plot, { runs: [], more: 0 })).toEqual({ text: "Waiting for r.jsonl: the file is not there yet.", warn: false })
  })
  test("a table of more runs than it draws takes the lines it draws, and the charts get the rest", () => {
    const many = data(Object.fromEntries(Array.from({ length: 30 }, (_, k) => [`run-${String(k).padStart(2, "0")}`, [{ loss: 3 - k / 100 }, { loss: 2 - k / 100 }]])))
    const runs: Panel = { type: "runs", source: SRC, metric: "loss", goal: "min", show: [] }
    const v = runsView(runs, many, 3000, 97), t = tableLines(v.columns, v.rows, 97)
    expect(v.rows).toHaveLength(RUNS_SHOWN)
    const lines = 2 + t.head.length + 1 + t.rows.reduce((n, l) => n + l.length, 0) + v.notes.reduce((n, note) => n + wrapText(note, 97).length, 0)
    expect(boardRoom({ type: "board", panels: [runs] }, () => many, 60, 100).used).toBe(lines); expect(lines).toBeLessThan(4 + 30)
  })
})

describe("research that is not training: a benchmark of methods over sizes", () => {
  // two ways to sum a list, at four sizes, each measured three times: one file, a row for each measurement
  const t3 = (v: number) => Number(v.toPrecision(3))
  const rows = [1000, 10000, 100000, 1000000].flatMap(size => ([["loop", 6e-8], ["builtin", 1.1e-8]] as const).flatMap(([method, per]) => [1, 7 / 6, 5 / 6].map(k => ({ method, size, seconds: t3(per * size * k) }))))
  const bench = data({ "bench.jsonl": rows })
  const parse = (panels: object[]) => { const p = parseBlock(JSON.stringify({ type: "board", title: "Sums", panels })); if (!("block" in p) || p.block.type !== "board") throw new Error("error" in p ? p.error : "not a board"); return p.block }
  const B = parse([
    { type: "plot", title: "Time by size", source: "bench.jsonl", x: "size", y: ["seconds"], by: "method", xscale: "log", scale: "log" },
    { type: "bars", title: "At a million", source: "bench.jsonl", value: "seconds", by: "method", where: { size: 1000000 }, take: "median", goal: "min" },
    { type: "runs", source: "bench.jsonl", metric: "seconds", goal: "min", show: [], by: "method", where: { size: 1000000 }, take: "median", relative: true },
    { type: "metrics", source: "bench.jsonl", items: [{ label: "median seconds", column: "seconds", take: "median" }], by: "method", where: { size: [1000000] } },
  ])
  const [plot, bars, runs, metrics] = B.panels as [Extract<Panel, { type: "plot" }>, Extract<Panel, { type: "bars" }>, Extract<Panel, { type: "runs" }>, Extract<Panel, { type: "metrics" }>]
  test("a board says it with by, where, a bottom by powers of ten, bars, medians and how many times the best; what does not fit is refused", () => {
    expect(plot).toMatchObject({ xscale: "log", by: "method" }); expect(bars).toMatchObject({ where: { size: 1000000 }, take: "median" }); expect(runs).toMatchObject({ take: "median", relative: true })
    const refused = (panel: object) => { const p = parseBlock(JSON.stringify({ type: "board", panels: [panel] })); return "error" in p ? p.error : "" }
    expect(refused({ type: "plot", source: "b.jsonl", y: "s", xscale: "log" })).toBe('panel 1: xscale "log" needs x, the column written along the bottom')
    expect(refused({ type: "bars", source: "b.jsonl", value: "s", order: "best" })).toBe('panel 1: order "best" needs a goal, min or max, to rank the bars by')
    expect(refused({ type: "bars", source: "b.jsonl", value: "s", where: {} })).toBe("panel 1: where is empty")
    expect(refused({ type: "bars", source: "b.jsonl", value: "s", where: [1] })).toContain("panel 1: where must be an object of columns and the values to keep")
    expect(refused({ type: "runs", source: "b.jsonl", metric: "s", goal: "min", relative: "yes" })).toBe("panel 1: relative must be true or false")
    expect(refused({ type: "runs", source: "b.jsonl", metric: "s", goal: "min", take: "mean" })).toBe("panel 1: take must be one of best, median")
    expect(medianOf([3, 1, 2])).toBe(2); expect(medianOf([4, 1, 2, 3])).toBe(2.5); expect(medianOf([])).toBeUndefined()
    // the agent is told how, and the sentences about limits and taking a row back stay
    for (const s of ['"xscale":"log"', '"by":"method"', '"take":"median"', '"relative":true', "do not write medians you worked out yourself to a second file"]) expect(BLOCKS_HINT).toContain(s)
    expect(BLOCKS_HINT).toContain('{"retracts": N, "note": "why"}'); expect(BLOCKS_HINT).toContain("The limits of a block"); expect(BLOCKS_HINT).not.toContain("—")
  })
  test("one file is a line for each method, from the smallest size to the largest, marked at the powers of ten", () => {
    const d = panelData(plot, bench)
    expect(d.runs.map(r => [r.name, r.table.rows.length])).toEqual([["loop", 12], ["builtin", 12]])
    const v = plotView(plot, d)
    expect(v.xlog).toBe(true); expect(v.log).toBe(true); expect(v.lines.map(l => l.name)).toEqual(["loop", "builtin"])
    expect(v.marks.map(m => m.label)).toEqual(["1,000", "10,000", "100,000", "1,000,000"]); expect(v.marks.map(m => Number(m.at.toFixed(3)))).toEqual([0, 0.333, 0.667, 1])
    expect(v.lines[0]!.at!.every((a, i, all) => i === 0 || a >= all[i - 1]!)).toBe(true)
    // the repeats at a size are one point, their median: Codex asked for it on its own plot (Experiment 028)
    const mid = plotView({ ...plot, take: "median" }, d)
    expect(mid.lines.map(l => l.values)).toEqual([[0.00006, 0.0006, 0.006, 0.06], [0.000011, 0.00011, 0.0011, 0.011]])
    expect(mid.y).toBe("median seconds"); expect(mid.count).toBe(4); expect(mid.notes).toContain("each point is the median of the rows that share a size")
    const refused = (panel: object) => { const p = parseBlock(JSON.stringify({ type: "board", panels: [panel] })); return "error" in p ? p.error : "" }
    expect(refused({ type: "plot", source: "b.jsonl", y: "s", take: "median" })).toBe("panel 1: take needs x: the rows that share a value of x are one point")
    expect(refused({ type: "plot", source: "b.jsonl", y: "s", x: "n", take: "median", best: "min" })).toBe("panel 1: take and best do not go together: best draws every attempt")
    // a size that is not above zero cannot stand on such a bottom: it is straight, and that is said
    const zero = plotView(plot, panelData(plot, data({ b: [{ method: "a", size: 0, seconds: 1 }, { method: "a", size: 10, seconds: 2 }] })))
    expect(zero.xlog).toBe(false); expect(zero.notes).toContain("a bottom by powers of ten needs every size to be a number above zero: it is straight")
  })
  test("bars, a table and figures at one size: the median of the repeats, the best marked, and how many times the best each is", () => {
    const v = barsView(bars, panelData(bars, bench))
    expect(v).toMatchObject({ what: "median seconds", hi: 0.06 }); expect(v.bars).toEqual([{ name: "loop", value: 0.06, text: "0.060", best: false }, { name: "builtin", value: 0.011, text: "0.011", best: true }])
    expect(barText(0.06, 0.06, 10)).toBe("██████████"); expect(barText(0.011, 0.06, 10)).toBe("█▉"); expect(barText(0, 0.06, 10)).toBe("")
    // far apart, the bars start at zero and nothing is said of where they start
    expect(v.base).toBe(0); expect(v.notes.join("\n")).not.toContain("start at")
    const r = runsView(runs, panelData(runs, bench), 3000, 100)
    expect(r.columns).toEqual(expect.arrayContaining(["method", "Median", "vs best"])); expect(r.best).toBe(1)
    const at = (head: string) => r.rows.map(row => row[r.columns.indexOf(head)])
    expect(at("method")).toEqual(["loop", "builtin"]); expect(at("Median")).toEqual(["0.060", "0.011"]); expect(at("vs best")).toEqual(["× 5.45", "× 1"])
    expect(metricsView(metrics, panelData(metrics, bench)).map(m => [m.label, m.value])).toEqual([["median seconds · loop", "0.06"], ["median seconds · builtin", "0.011"]])
    // a size the program has not reached yet: waited for, and said to the agent once the work is done, with the sizes there are
    const far = { ...bars, where: { size: 10000000 } }
    expect(waitingOf(far, panelData(far, bench))?.text).toBe("Waiting for rows with size 10,000,000: none of the 24 rows read has that value yet.")
    const told = boardProblems({ type: "board", panels: [far] }, () => bench, true)[0]!.text
    expect(told).toContain("no row has size 10,000,000: size holds 1,000, 10,000, 100,000, 1,000,000"); expect(boardProblems({ type: "board", panels: [far] }, () => bench, false)).toEqual([])
    expect(boardProblems({ type: "board", panels: [{ ...bars, by: "algo" }] }, () => bench, false)[0]!.text).toContain('column "algo" is in no row')
  })
  test("it is drawn whole at 120 columns and said in words for its agent", async () => {
    const out = await draw(<BoardView board={B} data={() => bench} width={120} height={70} now={3000} />, 120, 70)
    for (const s of ["both scales by powers of ten", "1,000,000", "★ builtin", "median seconds", "rows with size 1,000,000", "× 5.45", "median seconds · builtin"]) expect(out).toContain(s)
    // a heading with no room for all it says keeps its first parts, and not nothing (Experiment 028, a pane 59 wide)
    const narrow = await draw(<BoardView board={{ ...B, panels: [plot] }} data={() => bench} width={59} height={30} now={3000} />, 59, 30)
    expect(narrow).toContain("Time by size"); expect(narrow).toContain("both scales by powers of ten")
    for (const line of out.split("\n")) expect(W(line)).toBeLessThanOrEqual(120)
    const text = boardText(B, () => bench, { cols: 120, rows: 70, tall: 60, pictures: [{ panel: 1, rows: 14 }], panels: 4 }, 3000)
    for (const s of ["Panel 1: Time by size (a line for each method, from bench.jsonl)", "along the bottom (size): 1,000 to 1,000,000, by powers of ten (marked at 1,000, 10,000, 100,000, 1,000,000)",
      "Panel 2: At a million (a bar for each method, from bench.jsonl, only the rows with size 1,000,000)", "  each bar is the median seconds of its method, drawn from zero; the longest stands for 0.06, lower is better and the best is marked", "    builtin: 0.011   (marked as the best)",
      "Files read, and when each was last written:"]) expect(text).toContain(s)
    expect(text).not.toContain("—")
  })
})

describe("bars that would say nothing, and a chart of a part", () => {
  // four paths within 0.00015 of each other, and a fifth the board does not name (the ShareChat run, 2026-12-10)
  const scores = data({ "s.jsonl": ([["qwen", 0.8426243], ["openrouter", 0.84264678], ["haiku", 0.8425024], ["sol", 0.8425443], ["astra", 0.84269342], ["astra", 0.8426]] as const).map(([path, score]) => ({ path, score })) })
  const named: Extract<Panel, { type: "bars" }> = { type: "bars", source: "s.jsonl", value: "score", by: "path", take: "max", goal: "max", where: { path: ["qwen", "openrouter", "haiku", "sol"] } }
  test("values too close to tell apart from zero start under the lowest, and the note says where", () => {
    const v = barsView(named, panelData(named, scores))
    expect(v.bars.map(b => b.name)).toEqual(["qwen", "openrouter", "haiku", "sol"])
    expect(v.hi).toBe(0.84264678); expect(v.base).toBeCloseTo(0.8425024 - (0.84264678 - 0.8425024), 12)
    expect(v.notes.some(n => n.startsWith(`the bars start at ${precise(v.base)}, not at zero: the highest is ${precise(0.84264678 - 0.8425024)} above the lowest`))).toBe(true)
    // the lowest is half the length of the highest, where from zero both were the whole room
    expect(barText(0.8425024, 0.84264678, 20)).toBe("█".repeat(20)); expect(barText(0.8425024 - v.base, v.hi - v.base, 20)).toBe("█".repeat(10)); expect(barText(v.hi - v.base, v.hi - v.base, 20)).toBe("█".repeat(20))
    // one bar, or bars of one value, start at zero
    expect(barsView({ ...named, where: { path: ["qwen"] } }, panelData({ ...named, where: { path: ["qwen"] } }, scores)).base).toBe(0)
  })
  test("a chart that names some values of the column it is split by says which others have rows", () => {
    expect(barsView(named, panelData(named, scores)).notes).toContain("1 other value of path has rows here and is not drawn: astra")
    const two: typeof named = { ...named, where: { path: ["qwen"] } }
    expect(barsView(two, panelData(two, scores)).notes).toContain("4 other values of path have rows here and are not drawn: openrouter, haiku, sol and 1 more")
    // nothing is said where every value is drawn, or where the rows are kept by another column
    const all: typeof named = { ...named, where: undefined }
    expect(barsView(all, panelData(all, scores)).notes.join("\n")).not.toContain("not drawn")
    const plot: Panel = { type: "plot", source: "s.jsonl", y: ["score"], by: "path", where: { path: ["qwen", "sol"] } }
    expect(plotView(plot, panelData(plot, scores)).notes.some(n => n.startsWith("3 other values of path have rows here and are not drawn: openrouter, haiku, astra"))).toBe(true)
  })
})

describe("what a board looks like, saved for its agent", () => {
  const T = Date.parse("2026-12-05T10:00:00Z")
  const scoreP = { type: "score" as const, title: "Full score", source: "e.jsonl", column: "score", goal: "min" as const, baseline: 22.15, x: "time" }
  const squaresP = { type: "squares" as const, title: "Layout", source: "best.csv", x: "x", y: "y", angle: "angle", size: 1 }
  const b = { type: "board" as const, title: "Search", panels: [scoreP, squaresP, panelOf("runs")] }
  const of = (source: string) => source === "e.jsonl" ? data({ e: [22.15, 22.3, 22.1].map((v, i) => ({ time: new Date(T + i * 60_000).toISOString(), score: v })) })
    : source === "best.csv" ? data({ best: [{ x: 0.5, y: 0.5, angle: 0 }, { x: 1.5, y: 0.5, angle: 0.3 }] }) : demo(5)
  test("a picture is a PNG file that holds the pixels it was given", () => {
    const px = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 255, 255]), png = encodePng(px, 3, 2)
    expect([...png.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    const view = new DataView(png.buffer), at = (type: string) => { for (let i = 8; i < png.length;) { const n = view.getUint32(i); if (String.fromCharCode(...png.subarray(i + 4, i + 8)) === type) return { from: i + 8, n }; i += 12 + n } throw new Error(type) }
    const head = at("IHDR"); expect([view.getUint32(head.from), view.getUint32(head.from + 4), png[head.from + 8], png[head.from + 9]]).toEqual([3, 2, 8, 6])
    const body = at("IDAT"), raw = new Uint8Array(inflateSync(png.subarray(body.from, body.from + body.n)))
    expect([...raw]).toEqual([0, ...px.subarray(0, 12), 0, ...px.subarray(12)])
    expect(view.getUint32(head.from + head.n)).toBe(Bun.hash.crc32(png.subarray(head.from - 4, head.from + head.n)))
  })
  test("a board that does not fit its pane, or whose pictures are small, is said to be hard to read", () => {
    const fits = { item: "i", cols: 90, rows: 46, tall: 40, pictures: [{ panel: 1, rows: 14 }], panels: 3, dir: "/d", at: 0 }
    expect(layoutProblems(fits)).toEqual([])
    expect(layoutProblems({ ...fits, tall: 45 })).toEqual([]); // the last row of the pane is its footer
    const bad = layoutProblems({ ...fits, tall: 78, panels: 8, merge: 5, pictures: [{ panel: 2, rows: 5 }, { panel: 4, rows: 5 }, { panel: 6, rows: 12 }], fixed: 30, drawings: 3 })
    expect(bad).toEqual([
      "The board is 78 rows tall and the pane the person has shows 45: they have to scroll to see the lower 33 rows.",
      "The pictures of panels 2, 4 are only 5 rows tall: too small to read more than a trend from.",
      "A board of 8 panels in a pane of 90 by 46 characters: fewer panels read better. A chart or a set of pictures needs 8 rows to be read; beside the rest of the board (30 rows) this pane has room for 1 of the 3 it has. Leave out nothing the person asked to see: a panel that repeats another can go, and what is long can be scrolled to. Never put quantities of different units on one scale to save a panel.",
    ])
    // one source with a * is advised only where it would merge panels: one column plotted from different files
    const plotOf = (source: string, y: string) => ({ type: "plot" as const, source, y: [y] })
    const facts = { ...fits, tall: 78, panels: 2, pictures: [{ panel: 1, rows: 5 }], fixed: 30, drawings: 2 }
    expect(layoutProblems(facts, { type: "board", panels: [plotOf("a.jsonl", "loss"), plotOf("b.jsonl", "loss")] }).at(-1)).toContain("One source with a * gives one plot a line for each file")
    expect(layoutProblems(facts, { type: "board", panels: [plotOf("a.jsonl", "loss"), plotOf("a.jsonl", "acc")] }).at(-1)).not.toContain("One source with a *")
    // a pane too short for any chart is the person's to change: the agent is told nothing (Experiment 015)
    expect(layoutProblems({ ...facts, rows: 12 })).toEqual([])
    // what fits is said in numbers, so that the agent need not find out how a pane is shared (Experiment 011 read Rogue Scientist's code for it)
    expect(layoutProblems({ ...fits, tall: 78, panels: 4, pictures: [{ panel: 1, rows: 5 }], fixed: 50, drawings: 1 }).at(-1)).toContain("Its other panels, with the headings and labels of its charts, take 50 rows by themselves, more than the pane shows.")
    expect(layoutProblems({ ...fits, tall: 78, panels: 4, pictures: [{ panel: 1, rows: 5 }], fixed: 40, drawings: 9 }).at(-1)).toContain("this pane has room for none of the 9 it has.")
    // a board that is only taller than its pane is not hard to read: the person scrolls. Told it was, Codex cut a sweep
    // down (Experiment 008) and drew its charts into one picture (Experiment 011)
    expect(layoutProblems({ ...fits, cols: 84, rows: 14, tall: 22, panels: 2, merge: 0, pictures: [] })).toEqual([])
    expect(layoutProblems({ ...fits, tall: 150, panels: 7, pictures: [{ panel: 2, rows: 14 }, { panel: 3, rows: 14 }] })).toEqual([])
  })
  test("the description says what every panel shows, in the figures the board shows", () => {
    const text = boardText(b, of, { cols: 100, rows: 40, tall: 36, pictures: [{ panel: 1, rows: 12 }, { panel: 2, rows: 12 }], panels: 3 }, 1500)
    // the clock it was drawn at, so the agent can tell a file written after it from one it was drawn from
    for (const line of [`Board "Search" as Rogue Scientist drew it at ${clock(1500, 0)}, in a pane of 100 by 40 characters.`, "It is 36 rows tall and all of it is shown.", "Panel 1: Full score (score over time, from e.jsonl), 12 rows tall, picture panel-1.png", "  beside the heading: the baseline is beaten by 0.05", "  best so far: 22.1", "  baseline: 22.15", "  the baseline is drawn as a level across the chart", "  along the bottom (attempt): 1 to 3", "  line score: 3 points drawn, ends at 22.1, with 3 values as dots",
      "Panel 2: Layout (squares drawn to scale, from best.csv), 12 rows tall, picture panel-2.png", "  2 squares, 1 straight and 1 turned", `Panel 3: Runs (a row for each run, from ${SRC})`, "(marked as the best)"]) expect(text).toContain(line)
    expect(text).not.toContain("hard to read"); expect(text).not.toContain("\u2014")
    const cramped = boardText(b, s => (s === "best.csv" ? { runs: [], more: 0 } : of(s)), { cols: 100, rows: 20, tall: 36, pictures: [{ panel: 1, rows: 5 }], panels: 3 }, 1500)
    expect(cramped).toContain("It is 36 rows tall and 19 are shown: the person has to scroll for the rest."); expect(cramped).toContain("  nothing is drawn: Waiting for best.csv: the file is not there yet."); expect(cramped).toContain("What makes it hard to read:")
  })
  test("the pane's pictures and its description are written where the agent is told to look, and the message names the place", async () => {
    process.env.ROGUESCIENTIST_HOME = tempDir("roguescientist-seen-")
    const facts = await saveSeen(THEMES[0]!, "s-1", "item-1", b, of, { cols: 100, rows: 40, tall: 36 }, 12, {}, 1500)
    expect(facts).toMatchObject({ item: "item-1", cols: 100, rows: 40, tall: 36, panels: 3, pictures: [{ panel: 1, rows: 12 }, { panel: 2, rows: 12 }] }); expect(boardFacts.get("s-1")).toEqual(facts)
    expect(readdirSync(facts.dir).sort()).toEqual(["board.txt", "panel-1.png", "panel-2.png"])
    expect(readFileSync(join(facts.dir, "board.txt"), "utf8")).toContain("picture panel-2.png"); expect([...readFileSync(join(facts.dir, "panel-1.png")).subarray(1, 4)]).toEqual([80, 78, 71])
    // a panel that is no longer a picture leaves no picture behind
    await saveSeen(THEMES[0]!, "s-1", "item-2", { ...b, panels: [scoreP] }, of, { cols: 100, rows: 40, tall: 20 }, 20, {}, 1600)
    expect(readdirSync(facts.dir).sort()).toEqual(["board.txt", "panel-1.png"])
    const told = feedbackText(b, [], [], { layout: layoutProblems({ ...facts, tall: 78, pictures: [{ panel: 1, rows: 5 }] }), seen: facts.dir })
    expect(told.startsWith(`${FEEDBACK_LAYOUT} "Search", and it is hard to read in the pane the person has:`)).toBe(true); expect(told).toContain(`saved for you to look at: ${facts.dir}/board.txt`); expect(told).toContain("Hand over a board whose charts are tall enough to read")
    expect(seenHint("/x/boards/s")).toContain("Rogue Scientist saves it in /x/boards/s: board.txt")
  })
})

describe("what an agent is told about a board it cannot see", () => {
  const b = () => board()
  test("nothing, while everything the board names is there", () => {
    expect(boardProblems(b(), () => demo(5), true)).toEqual([])
  })
  test("a file that is not there is a problem once the work is done, and not before", () => {
    const none = { runs: [], more: 0 }
    expect(boardProblems(b(), () => none, false)).toEqual([])
    const after = boardProblems(b(), () => none, true)
    expect(after.map(p => [p.panel, p.kind])).toEqual([[1, "empty"], [2, "empty"], [3, "empty"]]); expect(after[2]!.text).toBe(`Panel 3 (Loss, lines, from ${SRC}): no file matches that source.`)
    expect(boardProblems(b(), () => data({ a: [] }), true)[0]!.text).toContain("the files it names hold no rows")
  })
  test("a column the program does not write is a problem at once, and the columns that are there are named", () => {
    const d = data({ a: [{ step: 1, train_loss: 2, val_acc: 0.5, lr: 0.1 }] })
    const found = boardProblems(b(), () => d, false)
    expect(found.map(p => [p.panel, p.kind])).toEqual([[3, "column"]])
    expect(found[0]!.text).toBe(`Panel 3 (Loss, lines, from ${SRC}): no numbers in column "loss". Columns there: step, train_loss, val_acc, lr.`)
    // a column that is only shown beside a run, or written along the bottom, has to be there too
    const bare = boardProblems(b(), () => data({ a: [{ loss: 1, val_acc: 0.5 }] }), false)
    expect(bare.map(p => p.text)).toEqual([`Panel 2 (Runs, a row for each run, from ${SRC}): column "lr" is in no row. Columns there: loss, val_acc.`, `Panel 3 (Loss, lines, from ${SRC}): column "step" is in no row. Columns there: loss, val_acc.`])
    expect(boardProblems(b(), () => ({ runs: [], more: 0, error: "Could not read runs: denied" }), false)[0]).toMatchObject({ kind: "read", text: expect.stringContaining("Could not read runs: denied") })
  })
  test("the message says what is missing, what there is instead and what to do, and files are listed by name only", async () => {
    const none = { runs: [], more: 0 }
    const all = feedbackText(b(), boardProblems(b(), () => none, true), ["out/log.csv"])
    expect(all.startsWith(`${FEEDBACK_OPENING} the board "Sweep" you handed over.`)).toBe(true); expect(all).toContain("- Panel 1 ("); expect(all).toContain("Files with rows that are under this directory: out/log.csv."); expect(all).toContain("a later board replaces this one")
    const part = feedbackText(b(), boardProblems(b(), () => data({ a: [{ step: 1, val_acc: 0.5, lr: 1 }] }), false), [])
    expect(part.startsWith(`${FEEDBACK_OPENING} part of the board`)).toBe(true); expect(part).not.toContain("Files with rows"); expect(part).not.toContain("\u2014")
    expect(feedbackText(b(), boardProblems(b(), () => none, true), [])).toContain("There is no JSON lines, CSV or TSV file under this directory.")
    const { dir } = place({ "runs/a/log.jsonl": '{"v":1}\n', "notes.csv": "a\n1\n", "empty.tsv": "", ".hidden/x.csv": "a\n1\n", "node_modules/p/y.csv": "a\n1\n", "readme.md": "x" })
    expect((await dataFiles(dir)).sort()).toEqual(["notes.csv", "runs/a/log.jsonl"]); expect(await dataFiles(join(dir, "missing"))).toEqual([])
  })
})

describe("a chart as a picture", () => {
  const BG = [10, 10, 10] as const, RED = [200, 0, 0] as const
  const at = (px: Uint8Array, w: number, x: number, y: number) => [px[(y * w + x) * 4]!, px[(y * w + x) * 4 + 1]!, px[(y * w + x) * 4 + 2]!]

  test("the chart redraws reordered values and changes to step rendering", async () => {
    const { NativeImage } = await import("@opentui/core")
    const raster = spyOn(NativeImage, "fromRgba")
    const first = [0, 2, 4, 3, 1, 5], second = [0, 4, 2, 1, 3, 5]
    let update!: (state: { values: number[]; step?: boolean }) => void
    function Subject() {
      const [state, setState] = useState<{ values: number[]; step?: boolean }>({ values: first })
      update = setState
      return <Chart lines={[{ ...state, name: "score", last: 5, across: 1 }]} marks={[]} width={50} height={10} />
    }
    try {
      await draw(<Subject />)
      expect(raster).toHaveBeenCalledTimes(1)
      await act(async () => update({ values: [...first] }))
      expect(raster).toHaveBeenCalledTimes(1)
      await act(async () => update({ values: second }))
      expect(raster).toHaveBeenCalledTimes(2)
      await act(async () => update({ values: second, step: true }))
      expect(raster).toHaveBeenCalledTimes(3)
    } finally { raster.mockRestore() }
  })

  test("a line is smoothed from every value before it, starts where the values start, and a line without noise stays itself", () => {
    expect(smooth([3, 3, 3, 3], 0.9).map(v => Number(v.toFixed(9)))).toEqual([3, 3, 3, 3])
    const noisy = Array.from({ length: 200 }, (_, i) => 1 + (i % 2 ? 0.5 : -0.5)), calm = smooth(noisy, 0.9)
    expect(calm[0]).toBeCloseTo(noisy[0]!, 9); expect(calm).toHaveLength(200)
    expect(Math.max(...calm.slice(50)) - Math.min(...calm.slice(50))).toBeLessThan(0.1) // the values swing by 1
    expect(smooth([1, 2, 3], 0)).toEqual([1, 2, 3])
    const gap = smooth([1, NaN, 3], 0.5); expect(gap[1]).toBeNaN(); expect(gap[2]).toBeGreaterThan(1)
  })
  test("a scale runs straight or by powers of ten, and its round numbers are 1, 2 and 5", () => {
    expect(scaleOf(0, 10)(5)).toBe(0.5); expect(scaleOf(0.1, 10, true)(1)).toBeCloseTo(0.5, 9); expect(scaleOf(2, 2)(2)).toBe(0.5)
    // powers of ten are not possible from zero: the scale is straight
    expect(scaleOf(0, 10, true)(5)).toBe(0.5)
    expect(ticks(0.195, 2.226, true)).toEqual([0.2, 0.5, 1, 2]); expect(ticks(0, 100)).toEqual([0, 20, 40, 60, 80, 100]); expect(ticks(3, 3)).toEqual([3])
    // over many powers of ten, the powers themselves
    expect(ticks(1e-4, 1e4, true)).toEqual([0.0001, 0.001, 0.01, 0.1, 1, 10, 100, 1000, 10000])
    // a search that moves in the thirteenth digit still gets numbers that differ
    const fine = ticks(16.8897301053718, 16.8897301053724)
    expect(fine.length).toBeGreaterThanOrEqual(2); expect(new Set(tickLabels(fine)).size).toBe(fine.length)
  })
  test("pixels: the largest value is at the top, the smallest at the bottom, and a short run ends where it ends", () => {
    const w = 40, h = 20
    const px = rasterPlot({ width: w, height: h, lo: 0, hi: 1, background: BG, pad: 1, lines: [{ values: [1, 1, 1, 1], color: RED, thick: 1 }] })
    expect(px).toHaveLength(w * h * 4)
    expect(at(px, w, 20, 1)).toEqual([...RED]); expect(at(px, w, 20, 10)).toEqual([...BG]); expect(at(px, w, 20, 18)).toEqual([...BG])
    const low = rasterPlot({ width: w, height: h, lo: 0, hi: 1, background: BG, pad: 1, lines: [{ values: [0, 0], color: RED, thick: 1 }] })
    expect(at(low, w, 20, 18)).toEqual([...RED]); expect(at(low, w, 20, 1)).toEqual([...BG])
    const half = rasterPlot({ width: w, height: h, lo: 0, hi: 1, background: BG, pad: 1, lines: [{ values: [1, 1, 1], color: RED, thick: 1, across: 0.5 }] })
    expect(at(half, w, 10, 1)).toEqual([...RED]); expect(at(half, w, 30, 1)).toEqual([...BG])
    // a faint line lets the background through, and a grid is drawn under the lines
    const faint = rasterPlot({ width: w, height: h, lo: 0, hi: 1, background: BG, pad: 1, lines: [{ values: [1, 1], color: RED, thick: 1, alpha: 0.5 }] })
    expect(at(faint, w, 20, 1)[0]).toBeGreaterThan(BG[0]); expect(at(faint, w, 20, 1)[0]).toBeLessThan(RED[0])
    const grid = rasterPlot({ width: w, height: h, lo: 0, hi: 1, background: BG, pad: 1, lines: [], grid: { values: [0.5], at: [0.5], color: hexRgb("#404040") } })
    expect(at(grid, w, 5, Math.round(1 + 0.5 * 17))).toEqual([64, 64, 64]); expect(at(grid, w, Math.round(1 + 0.5 * 37), 3)).toEqual([64, 64, 64]); expect(at(grid, w, 5, 3)).toEqual([...BG])
    // dots are not joined, a stepped line goes along before it drops, and what is under it is tinted
    const dots = rasterPlot({ width: w, height: h, lo: 0, hi: 1, background: BG, pad: 2, lines: [{ values: [1, 1], at: [0.25, 0.75], color: RED, dots: 2 }] })
    expect(at(dots, w, Math.round(2 + 0.25 * 35), 2)).toEqual([...RED]); expect(at(dots, w, Math.round(2 + 0.75 * 35), 2)).toEqual([...RED]); expect(at(dots, w, 20, 2)).toEqual([...BG])
    const steps = rasterPlot({ width: w, height: h, lo: 0, hi: 1, background: BG, pad: 1, lines: [{ values: [1, 0], color: RED, thick: 1, step: true, under: 0.5 }] })
    expect(at(steps, w, 20, 1)).toEqual([...RED]); expect(at(steps, w, 38, 10)).toEqual([...RED]); expect(at(steps, w, 20, 18)).not.toEqual([...RED]) // along the top, down at the right end, not across the bottom
    const tint = at(steps, w, 20, 10)[0]!; expect(tint).toBeGreaterThan(BG[0]); expect(tint).toBeLessThan(RED[0])
    const sloped = rasterPlot({ width: w, height: h, lo: 0, hi: 1, background: BG, pad: 1, lines: [{ values: [1, 0], color: RED, thick: 1 }] })
    expect(at(sloped, w, 20, 1)).toEqual([...BG])
    // a value beyond the scale is drawn at the edge it is beyond
    const beyond = rasterPlot({ width: w, height: h, lo: 0, hi: 1, background: BG, pad: 2, lines: [{ values: [50], at: [0.5], color: RED, dots: 1.5 }] })
    expect(at(beyond, w, Math.round(2 + 0.5 * 35), 2)).toEqual([...RED])
    // a value that is not a number breaks the line and is not drawn as zero
    const broken = rasterPlot({ width: w, height: h, lo: 0, hi: 1, background: BG, pad: 1, lines: [{ values: [1, NaN, 1], color: RED, thick: 1 }] })
    expect(at(broken, w, 20, 10)).toEqual([...BG])
  })
  test("the numbers up the side stand beside their own rows, differ from one another, and fall back to the two ends", () => {
    const rows = [...tickRows(0.195, 2.226, true, 20, 40, 1)].sort((a, b) => a[0] - b[0])
    expect(rows.map(r => r[1])).toEqual(["2", "1", "0.5", "0.2"]) // the largest at the top
    expect(rows[0]![0]).toBeLessThan(3); expect(rows[3]![0]).toBeGreaterThan(16)
    expect([...tickRows(5, 5, false, 9, 18, 1)]).toEqual([[4, "5"]])
    // The scale is moved so that every round number's line runs through the middle of a row of text: there the number stands beside it.
    // (A person looking at a real run saw 3.5 under its line and 2.5 over its own.)
    for (const [lo, hi, rows, px, pad] of [[2.301732, 3.660748, 33, 32, 8], [0.2499, 2.3, 19, 2, 2], [22.15, 22.1565, 18, 32, 6], [-3, 12, 24, 30, 4], [0, 1, 8, 2, 2]] as number[][]) {
      const high = rows! * px!, snapped = snapScale(lo!, hi!, rows!, high, pad!)
      expect(snapped.lo).toBeLessThanOrEqual(lo!); expect(snapped.hi).toBeGreaterThanOrEqual(hi!); expect(snapped.hi - snapped.lo).toBeLessThanOrEqual((hi! - lo!) * 1.25); expect(snapped.values.length).toBeGreaterThanOrEqual(2)
      for (const v of snapped.values) { const y = pad! + (1 - (v - snapped.lo) / (snapped.hi - snapped.lo)) * (high - 1 - 2 * pad!); expect((y / px!) % 1).toBeCloseTo(0.5, 6) }
      // and the numbers written are those lines, one row each
      expect(tickRows(snapped.lo, snapped.hi, false, rows!, high, pad!, snapped.values).size).toBe(snapped.values.length)
    }
    expect(snapScale(2.301732, 3.660748, 33, 33 * 32, 8).values).toEqual([2.5, 3, 3.5]); expect(snapScale(22.15, 22.1565, 18, 18 * 32, 6).values).toEqual([22.15, 22.152, 22.154, 22.156])
    // A search whose first gains were large and whose later ones are small: drawn whole, the later ones would be a few pixels.
    // Then the chart is close up by itself, says so, and Z shows the whole run; the baseline, far above, is said and not drawn.
    const steps = [3.66, 2.97, 2.45, 2.43, 2.49, 2.42, 2.35, 2.33, 2.32, 2.31, 2.305, 2.3, 2.302, 2.299, 2.271, 2.28]
    const run = data({ [SCORE_FILE]: steps.map(score => ({ score, goal: "min", baseline: 3.660748 })) })
    const scoreP = scorePanel(run)!, near = scoreView(scoreP, run)
    expect(near.plot.close).toBe(true); expect(near.plot.range!.lo).toBe(2.271); expect(near.plot.range!.hi).toBeCloseTo(2.271 + 2 * (2.32 - 2.271), 9) // 2.32 is the middle of the 16 values
    expect(near.baseline).toBeUndefined(); expect(near.plot.notes).toContain("close up: the baseline (3.660748) is above the scale, and Z shows the whole run")
    const whole = scoreView(scoreP, run, { zoom: false })
    expect(whole.plot.close).toBe(false); expect(whole.baseline).toBe(3.660748); expect(whole.plot.range!.hi).toBeGreaterThanOrEqual(3.660748)
    // a search that has not come far is drawn whole without being asked
    const young = data({ [SCORE_FILE]: [3.66, 2.97, 3.1, 2.45].map(score => ({ score, goal: "min" })) })
    expect(scoreView(scorePanel(young)!, young).plot.close).toBe(false)
    // a scale that would have to grow by more than a quarter, or has one round number, is left as it is
    expect(snapScale(0.1, 0.99, 12, 12 * 28, 5)).toMatchObject({ lo: 0.1, hi: 0.99 }); expect(snapScale(5, 7, 5, 10, 2)).toMatchObject({ lo: 5, hi: 7 }); expect(snapScale(4, 4, 9, 18, 1)).toEqual({ lo: 4, hi: 4, values: [] })
    const ends = tickRows(0.31, 0.39, true, 8, 16, 1) // no 1, 2 or 5 between them
    expect([...ends.keys()]).toEqual([0, 7]); expect(ends.get(0)).toBe(scaleEnds(0.39, 0.31)[0])
    expect(tickLabels([0.1, 0.2, 0.30000000000000004])).toEqual(["0.1", "0.2", "0.3"]); expect(tickLabels([16.88973010537, 16.889730105371])).toEqual(["16.88973010537", "16.889730105371"])
  })
  test("what stands along the bottom and under the chart fits: no label over another, the runs in as many rows as they need", () => {
    const row = markRow([{ at: 0, label: "1" }, { at: 0.25, label: "60" }, { at: 0.5, label: "120" }, { at: 0.75, label: "180" }, { at: 1, label: "240" }], 40)
    expect(row).toHaveLength(40); expect(row.startsWith("1")).toBe(true); expect(row.endsWith("240")).toBe(true); expect(row.trim().split(/ +/)).toEqual(["1", "60", "120", "180", "240"])
    // in a narrow chart a label that would touch the one before it is left out, not written over it
    expect(markRow([{ at: 0, label: "1000" }, { at: 0.1, label: "2000" }, { at: 1, label: "9000" }], 14).trim().split(/ +/)).toEqual(["1000", "9000"])
    const v = plotView(panelOf("plot"), demo(40))
    const items = legendItems(v.lines)
    expect(items).toEqual(["● r1-lr1e-4 0.8131", "● r2-lr3e-4 0.2499", "● r3-lr1e-3 0.4115"])
    expect(legendRows(items, 80)).toEqual([[0, 1, 2]]); expect(legendRows(items, 45)).toEqual([[0, 1], [2]]); expect(legendRows(items, 10)).toEqual([[0], [1], [2]])
    expect(chartExtra(v.lines, 100)).toBe(2); expect(chartExtra(v.lines, 30)).toBe(4)
  })
})

describe("shapes and small pictures as pixels", () => {
  const BG = [10, 10, 10] as const, RED = [200, 0, 0] as const, BLUE = [0, 0, 200] as const
  const at = (px: Uint8Array, w: number, x: number, y: number) => [px[(y * w + x) * 4]!, px[(y * w + x) * 4 + 1]!, px[(y * w + x) * 4 + 2]!]
  const unit = (x: number, y: number, turn = 0) => [[0.5, 0.5], [-0.5, 0.5], [-0.5, -0.5], [0.5, -0.5]].map(([a, b]) => [x + a! * Math.cos(turn) - b! * Math.sin(turn), y + a! * Math.sin(turn) + b! * Math.cos(turn)] as const)

  test("shapes are drawn to scale: up is up, a unit is as wide as it is tall, and a wide picture does not stretch them", () => {
    const w = 80, h = 40, place = shapesPlace(w, h, 4)
    expect(place.size).toBe(36); expect(place.left).toBe(22); expect(place.top).toBe(2); expect(place.scale).toBe(9) // a square in the middle, nine pixels a unit
    // one square in the lower left corner of a 4 by 4 view, one in the upper right
    const px = rasterShapes({ width: w, height: h, background: BG, view: { x: 0, y: 0, side: 4 }, shapes: [{ points: unit(0.5, 0.5), fill: RED }, { points: unit(3.5, 3.5), fill: BLUE }] })
    expect(at(px, w, 22 + 4, 2 + 36 - 5)).toEqual([...RED]); expect(at(px, w, 22 + 31, 2 + 4)).toEqual([...BLUE])
    expect(at(px, w, 22 + 18, 2 + 18)).toEqual([...BG]); expect(at(px, w, 5, 20)).toEqual([...BG]); expect(at(px, w, 75, 20)).toEqual([...BG]) // nothing in the middle, nothing beside the square shown
    // corners given the other way round are the same shape
    const back = rasterShapes({ width: w, height: h, background: BG, view: { x: 0, y: 0, side: 4 }, shapes: [{ points: [...unit(0.5, 0.5)].reverse(), fill: RED }] })
    expect(at(back, w, 22 + 4, 2 + 36 - 5)).toEqual([...RED])
  })
  test("a turned square has its corners where they are, an edge at an angle is smooth, and two that touch are told apart", () => {
    const w = 60, h = 60
    const px = rasterShapes({ width: w, height: h, background: BG, view: { x: -1, y: -1, side: 2 }, shapes: [{ points: unit(0, 0, Math.PI / 4), fill: RED }] })
    expect(at(px, w, 30, 30)).toEqual([...RED]) // its middle
    expect(at(px, w, 30, 12)).toEqual([...RED]); expect(at(px, w, 12, 12)).toEqual([...BG]) // its corner points up: above the middle it is there, in the picture's corner it is not
    // pixels an edge passes through take part of the colour, by how much of them is covered
    const tilted = rasterShapes({ width: w, height: h, background: BG, view: { x: -1, y: -1, side: 2 }, shapes: [{ points: unit(0, 0, 0.3), fill: RED }] })
    const partly = new Set<number>(); for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) { const r = at(tilted, w, x, y)[0]!; if (r > BG[0] && r < RED[0]) partly.add(r) }
    expect(partly.size).toBeGreaterThan(5)
    const two = rasterShapes({ width: 80, height: 40, background: BG, view: { x: 0, y: 0, side: 2 }, gap: 2, shapes: [{ points: unit(0.5, 0.5), fill: RED }, { points: unit(1.5, 0.5), fill: RED }] })
    const seam = at(two, 80, 40, 30)[0]!, inside = at(two, 80, 30, 30)[0]!
    expect(inside).toBe(RED[0]); expect(seam).toBeLessThan(RED[0])
    const framed = rasterShapes({ width: 40, height: 40, background: BG, view: { x: 0, y: 0, side: 1 }, shapes: [], frame: BLUE })
    expect(at(framed, 40, 1, 20)).toEqual([...BLUE]); expect(at(framed, 40, 20, 1)).toEqual([...BLUE]); expect(at(framed, 40, 20, 20)).toEqual([...BG])
  })
  test("small pictures stand side by side, each pixel a sharp square where there is room and an average where there is not", () => {
    const tile = (edge?: readonly [number, number, number]) => ({ width: 2, height: 2, gray: [1, 0, 0, 1], edge })
    const px = rasterTiles({ width: 40, height: 20, background: BG, tiles: [tile(), tile(RED)], across: 2, paper: [0, 0, 0], ink: [255, 255, 255], margin: 2 })
    // each has a place 20 wide and is made 8 times larger: 16 pixels, from 2 to 17
    expect(at(px, 40, 3, 3)).toEqual([255, 255, 255]); expect(at(px, 40, 9, 9)).toEqual([255, 255, 255]); expect(at(px, 40, 10, 9)).toEqual([0, 0, 0]); expect(at(px, 40, 16, 16)).toEqual([255, 255, 255])
    expect(at(px, 40, 0, 0)).toEqual([...BG]); expect(at(px, 40, 21, 10)).toEqual([...RED]); expect(at(px, 40, 1, 10)).toEqual([...BG]) // a line round the second only
    const small = rasterTiles({ width: 3, height: 3, background: BG, tiles: [{ width: 4, height: 4, gray: new Array(16).fill(0).map((_, i) => (i % 2 ? 1 : 0)) }], across: 1, paper: [0, 0, 0], ink: [200, 200, 200], margin: 0 })
    const mid = at(small, 3, 1, 1)[0]!
    expect(mid).toBeGreaterThan(0); expect(mid).toBeLessThan(200)
  })
  test("colours between two, as text, and how light they are to the eye", () => {
    expect(mixRgb([0, 0, 0], [200, 100, 50], 0.5)).toEqual([100, 50, 25]); expect(mixRgb([0, 0, 0], [200, 100, 50], 2)).toEqual([200, 100, 50])
    expect(rgbHex([255, 0, 16])).toBe("#ff0010"); expect(hexRgb(rgbHex([12, 34, 56]))).toEqual([12, 34, 56])
    expect(lightness([255, 255, 255])).toBeCloseTo(1, 9); expect(lightness([0, 0, 0])).toBe(0); expect(lightness([0, 255, 0])).toBeGreaterThan(lightness([255, 0, 0]))
  })
})

describe("the board on screen", () => {
  test("is drawn whole at every width: figures, a row for each run, and lines, and nothing runs past the edge", async () => {
    const d = demo(40), b = board()
    for (const width of [120, 80, 60, 44, 30]) {
      const screen = await draw(<BoardView board={b} data={() => d} width={width} height={36} now={1500} />, width, 60)
      for (const row of screen.split("\n")) expect(W(row)).toBeLessThanOrEqual(width)
      for (const word of ["Figures", "Runs", "Loss", "r2-lr3e-4", "★", "0.9247"]) expect(screen).toContain(word)
      expect(screen).toMatch(/[▀▄]/) // lines were drawn: where a terminal shows no pictures, in halves of characters
    }
    const wide = await draw(<BoardView board={b} data={() => d} width={120} height={36} now={1500} />, 120, 60)
    for (const word of ["best", "steps", "120", "3 runs · higher val_acc is better", "Trend", "Written", "40 values", "● r1-lr1e-4 0.8131", "● r3-lr1e-3 0.4115", "  step"]) expect(wide).toContain(word)
    // how the lines are drawn is said beside the heading, and follows what the person looking asked for
    expect(wide).not.toContain("smoothed"); expect(wide).not.toContain("powers of ten")
    const asked = await draw(<BoardView board={b} data={() => d} width={120} height={36} now={1500} ask={{ smooth: 0.6, log: true }} />, 120, 60)
    expect(asked).toContain("scale by powers of ten · smoothed 0.6 · 40 values"); expect(asked).toMatch(/ 0\.5 ┤/)
    // along the bottom stands what the x column says, from its first row to its last
    expect(wide).toMatch(/step 1 +10 +20 +30 +40/)
  })
  test("fills its pane: the lines take the rows the other panels leave", () => {
    const d = demo(40), b = board(), none = { runs: [], more: 0 }
    expect(plotHeightFor(b, () => d, 32)).toBe(15); expect(plotHeightFor(b, () => d, 60)).toBe(36); expect(plotHeightFor(b, () => d, 20)).toBe(8); expect(plotHeightFor(b, () => d, 12)).toBe(3) // a short pane: figures on one line, and the chart may be smaller
    // a board that cannot fit with its charts readable scrolls, and its charts keep a height they can be read at (Experiment 011)
    const crowded = { ...b, panels: [...b.panels, ...b.panels, ...b.panels, ...b.panels] }
    expect(plotHeightFor(crowded, () => d, 46)).toBe(14); expect(plotHeightFor(crowded, () => d, 24)).toBe(9)
    expect(plotHeightFor({ ...b, panels: b.panels.filter(p => p.type !== "plot") }, () => d, 32)).toBe(8); expect(plotHeightFor(b, () => none, 32)).toBe(8)
  })
  test("says once what the whole board waits for, and in each panel what only that panel lacks", async () => {
    const b = board()
    const waitingAll = await draw(<BoardView board={b} data={() => ({ runs: [], more: 0 })} width={60} height={30} now={0} />, 60, 30)
    expect(waitingAll.match(/Waiting for files/g)).toHaveLength(1); expect(waitingAll).toContain("The 3 panels are drawn as soon as there is a row to draw.")
    const partly = await draw(<BoardView board={b} data={() => data({ a: [{ val_acc: 0.5 }, { val_acc: 0.6 }] })} width={70} height={30} now={0} />, 70, 40)
    expect(partly).toContain('No numbers in column "loss" yet. Columns there: val_acc.'); expect(partly).toContain("0.6"); expect(partly).toContain("★")
    const failed = await draw(<BoardView board={b} data={() => ({ runs: [], more: 0, error: "Could not read runs/*/metrics.jsonl: denied" })} width={60} height={30} now={0} />, 60, 30)
    expect(failed).toContain("Could not read"); expect(failed).not.toContain("as soon as")
  })
  test("in a short pane the figures are one line, so the runs under them are still in view", async () => {
    const d = demo(40), b = board()
    const short = await draw(<BoardView board={b} data={() => d} width={80} height={8} now={1500} short />, 80, 30)
    const rows = short.split("\n")
    expect(rows.find(r => r.includes("best"))).toContain("0.9247 best   120 steps"); expect(short).not.toContain("Figures")
    expect(rows.findIndex(r => r.includes("r3-lr1e-3"))).toBeLessThan(8) // every run is within the first eight rows
    for (const row of rows) expect(W(row)).toBeLessThanOrEqual(80)
    // many figures in a narrow pane go on to a second line and are not cut
    const narrow = await draw(<BoardView board={b} data={() => d} width={24} height={8} now={1500} short />, 24, 30)
    expect(narrow).toContain("0.9247 best"); expect(narrow).toContain("120 steps"); for (const row of narrow.split("\n")) expect(W(row)).toBeLessThanOrEqual(24)
  })
  test("in the reply it is a card that says what it is made of and where it is drawn", async () => {
    const card = await draw(<BlockView block={board()} width={70} />, 70, 12)
    // one row in the reply: the panels themselves are read on the board, and a click lists them here
    expect(card).toContain("▦ Sweep"); expect(card).toContain("in the board pane"); expect(card).toContain(`${board().panels.length} panels`); expect(card).not.toContain("Loss · lines · from runs/*/metrics.jsonl")
    const narrow = await draw(<BlockView block={board()} width={30} />, 30, 12)
    for (const row of narrow.split("\n")) expect(W(row)).toBeLessThanOrEqual(30)
  })
})

// boot reads its home from the environment: a throwaway one, with the scripted agent only
const NAMES = ["ROGUESCIENTIST_HOME", "ROGUESCIENTIST_PROVIDERS", "ROGUESCIENTIST_DISCOVERY", "ROGUESCIENTIST_SIM_SPEED", "ROGUESCIENTIST_BOARD_FEEDBACK"] as const
const before = NAMES.map(name => process.env[name])
afterAll(() => { NAMES.forEach((name, i) => { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i] }) })

describe("the pane Rogue Scientist opens for a board", () => {
  test("opens once beside the conversation that handed the board over, and shares that side with its helpers", async () => {
    // no program writes the board's files here, and what Rogue Scientist then tells the agent has its own tests below
    Object.assign(process.env, { ROGUESCIENTIST_HOME: tempDir("roguescientist-boot-"), ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_SIM_SPEED: "200", ROGUESCIENTIST_BOARD_FEEDBACK: "off" })
    const core = boot({ cwd: tempDir(), ui: true }), ws = core.workspace, lab = core.lab
    ws.bounds = { x: 0, y: 0, w: 200, h: 50 }
    await lab.refreshProviders() // which agents can be asked for is known once they have been looked for
    const boards = () => ws.state.tabs.flatMap(t => ws.allPanes(t)).filter(p => p.content.type === "board")
    const idle = (id: string) => until(() => lab.session(id)!.record.status === "idle" && !core.helpers.active(id), 20_000)
    const s = lab.createSession({ target: { provider: "sim" }, cwd: ws.tab.cwd, permissionMode: "allow-all" })
    ws.openSession(s.record.id, "current")
    const id = s.record.id

    // a reply without a board opens nothing
    await lab.send(id, "summarise the project"); await idle(id)
    expect(boards()).toEqual([])

    // the board arrives in the middle of a turn, before the long command: the pane is there while the agent still works
    void lab.send(id, "a board for the training runs")
    await until(() => boards().length === 1, 10_000)
    expect(lab.session(id)!.record.status).toBe("working")
    expect(boards()[0]!.content).toEqual({ type: "board", sessionId: id })
    expect(ws.focused?.content).toEqual({ type: "session", sessionId: id }) // the keyboard stays where the person is
    await idle(id)
    expect(boards()).toHaveLength(1)

    // a later board changes that pane and opens no second one; a reply after it opens nothing either
    await lab.send(id, "another board please"); await idle(id)
    await lab.send(id, "summarise again"); await idle(id)
    expect(boards()).toHaveLength(1)

    // closed by the person, it stays closed until a board is handed over again
    const paneId = boards()[0]!.id
    ws.closePane(paneId)
    await lab.send(id, "summarise once more"); await idle(id)
    expect(boards()).toEqual([])
    await lab.send(id, "one more board"); await idle(id)
    expect(boards()).toHaveLength(1)

    // helpers join the side the board is on, and never take the board's pane for their own
    const boardPane = boards()[0]!.id
    await lab.send(id, 'delegate @sim "review the cache module" @sim "summarise the test suite"'); await idle(id)
    const panes = ws.allPanes(ws.tab)
    expect(panes.find(p => p.id === boardPane)?.content).toEqual({ type: "board", sessionId: id })
    // two at once are listed in one pane with how each stands, between the conversation and its board: a conversation
    // of one of them there would hide the other (a click on its row opens it)
    expect(panes.filter(p => p.content.type === "session" && lab.session(p.content.sessionId)?.record.parentId === id)).toHaveLength(0)
    expect(panes.filter(p => p.content.type === "others")).toEqual([expect.objectContaining({ content: { type: "others", sessionId: id } })])
    expect(panes).toHaveLength(3)
    await core.shutdown(); core.store.close()
  }, 60_000)

  test("an agent is told once what of its board could not be drawn, and not when the board can be drawn", async () => {
    const home = () => Object.assign(process.env, { ROGUESCIENTIST_HOME: tempDir("roguescientist-boot-"), ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_SIM_SPEED: "200" })
    delete process.env.ROGUESCIENTIST_BOARD_FEEDBACK
    const notes = (lab: ReturnType<typeof boot>["lab"], id: string) => lab.session(id)!.items.filter(i => i.kind === "user" && i.from === "Rogue Scientist" && i.text.startsWith(FEEDBACK_OPENING)) as Array<Extract<Item, { kind: "user" }>>
    const settled = (lab: ReturnType<typeof boot>["lab"], id: string) => until(() => lab.session(id)!.record.status === "idle", 20_000)

    // the work is done and no file is there: the agent is told, with the files that are there instead, and answers
    home()
    let cwd = tempDir("roguescientist-work-")
    mkdirSync(join(cwd, "out"), { recursive: true }); writeFileSync(join(cwd, "out", "log.csv"), "step,loss\n1,2\n")
    let core = boot({ cwd, ui: true }), lab = core.lab
    core.workspace.bounds = { x: 0, y: 0, w: 200, h: 50 }
    let s = lab.createSession({ target: { provider: "sim" }, cwd, permissionMode: "allow-all" }); core.workspace.openSession(s.record.id, "current")
    await lab.send(s.record.id, "a board for the training runs")
    await until(() => notes(lab, s.record.id).length === 1, 20_000)
    const note = notes(lab, s.record.id)[0]!
    expect(note.source).toBe("collab")
    expect(note.text).toContain('the board "Learning rate sweep"'); expect(note.text).toContain("Panel 3 (Loss, lines, from runs/*/metrics.jsonl): no file matches that source."); expect(note.text).toContain("Files with rows that are under this directory: out/log.csv.")
    await until(() => lab.session(s.record.id)!.items.some(i => i.kind === "assistant" && i.text.startsWith("Understood.")), 20_000); await settled(lab, s.record.id)
    // its answer is not looked at as a board again, and a reply without a board is not either
    await lab.send(s.record.id, "summarise the project"); await settled(lab, s.record.id); await sleep(300)
    expect(notes(lab, s.record.id)).toHaveLength(1)
    await core.shutdown(); core.store.close()

    // a board handed over before any work is done is left alone, and looked at when the agent has run something
    home()
    cwd = tempDir("roguescientist-work-")
    core = boot({ cwd, ui: true }); lab = core.lab
    core.workspace.bounds = { x: 0, y: 0, w: 200, h: 50 }
    s = lab.createSession({ target: { provider: "sim" }, cwd, permissionMode: "allow-all" }); core.workspace.openSession(s.record.id, "current")
    await lab.send(s.record.id, "a board plan for the training runs"); await settled(lab, s.record.id); await sleep(500)
    expect(lab.session(s.record.id)!.items.some(i => i.kind === "tool")).toBe(false); expect(notes(lab, s.record.id)).toHaveLength(0)
    await lab.send(s.record.id, "summarise the project")
    await until(() => notes(lab, s.record.id).length === 1, 20_000)
    expect(notes(lab, s.record.id)[0]!.text).toContain("There is no JSON lines, CSV or TSV file under this directory.")
    await until(() => lab.session(s.record.id)!.items.some(i => i.kind === "assistant" && i.text.startsWith("Understood.")), 20_000); await settled(lab, s.record.id); await sleep(300)
    expect(notes(lab, s.record.id)).toHaveLength(1)
    await core.shutdown(); core.store.close()

    // the files hold what the board names: nothing is said
    home()
    cwd = tempDir("roguescientist-work-")
    for (const r of RUNS) { mkdirSync(join(cwd, "runs", r.name), { recursive: true }); writeFileSync(join(cwd, "runs", r.name, "metrics.jsonl"), jsonl([1, 2, 3].map(i => stepOf(r, i)))) }
    core = boot({ cwd, ui: true }); lab = core.lab
    core.workspace.bounds = { x: 0, y: 0, w: 200, h: 50 }
    s = lab.createSession({ target: { provider: "sim" }, cwd, permissionMode: "allow-all" }); core.workspace.openSession(s.record.id, "current")
    await lab.send(s.record.id, "a board for the training runs"); await settled(lab, s.record.id); await sleep(500)
    expect(notes(lab, s.record.id)).toHaveLength(0); expect(lab.session(s.record.id)!.record.status).toBe("idle")
    await core.shutdown(); core.store.close()
  }, 90_000)

  test("a conversation opened again in a new Rogue Scientist gets its board pane back, once: closed by the person, it stays closed", async () => {
    const home = tempDir("roguescientist-boot-"), cwd = tempDir()
    Object.assign(process.env, { ROGUESCIENTIST_HOME: home, ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_SIM_SPEED: "200", ROGUESCIENTIST_BOARD_FEEDBACK: "off" })
    const first = boot({ cwd, ui: true })
    first.workspace.bounds = { x: 0, y: 0, w: 200, h: 50 }
    const s = first.lab.createSession({ target: { provider: "sim" }, cwd, permissionMode: "allow-all", space: "laboratory" }); first.workspace.openSession(s.record.id, "current")
    const id = s.record.id
    await first.lab.send(id, "board plan"); await until(() => first.lab.session(id)!.record.status === "idle", 10_000)
    await first.shutdown(); first.store.close()

    const again = boot({ cwd, ui: true }), ws = again.workspace
    ws.bounds = { x: 0, y: 0, w: 200, h: 50 }
    const boards = () => ws.state.tabs.flatMap(t => ws.allPanes(t)).filter(p => p.content.type === "board")
    expect(boards()).toEqual([]) // nothing is opened for a conversation that is not shown
    ws.openSession(id, "current")
    expect(boards().map(p => p.content)).toEqual([{ type: "board", sessionId: id }])
    expect(ws.focused?.content).toEqual({ type: "session", sessionId: id }) // the keyboard stays in the conversation
    // closed on purpose, it is not opened again by showing the conversation somewhere else
    ws.closePane(boards()[0]!.id); expect(boards()).toEqual([])
    ws.newTab(cwd); ws.openSession(id, "current")
    expect(boards()).toEqual([])
    await again.shutdown(); again.store.close()
  }, 40_000)

  test("a board that was refused leaves its reason where the agent looks for what was drawn, while it is still at work", async () => {
    Object.assign(process.env, { ROGUESCIENTIST_HOME: tempDir("roguescientist-boot-"), ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_SIM_SPEED: "200", ROGUESCIENTIST_BOARD_FEEDBACK: "off" })
    const core = boot({ cwd: tempDir(), ui: true }), ws = core.workspace, lab = core.lab
    ws.bounds = { x: 0, y: 0, w: 200, h: 50 }
    const s = lab.createSession({ target: { provider: "sim" }, cwd: ws.tab.cwd, permissionMode: "allow-all", space: "laboratory" }); ws.openSession(s.record.id, "current")
    const said = (id: string, text: string) => { s.items.push({ kind: "assistant", id, ts: Date.now(), text, streaming: false } as never); for (const f of lab.onReply) f(s as never) }
    const file = join(process.env.ROGUESCIENTIST_HOME!, "boards", s.record.id, "board.txt")
    s.items.push({ kind: "user", id: "u1", ts: Date.now(), text: "watch the search" } as never)
    said("a1", "Here.\n\n```roguescientist\n" + JSON.stringify({ type: "board", panels: [{ type: "runs", source: "a.jsonl" }] }) + "\n```")
    expect(existsSync(file)).toBe(true)
    const text = readFileSync(file, "utf8")
    expect(text).toStartWith("No board is drawn."); expect(text).toContain("- panel 1: metric is missing"); expect(text).not.toContain("\u2014")
    expect(ws.state.tabs.flatMap(t => ws.allPanes(t)).filter(p => p.content.type === "board")).toEqual([])
    // a board of which one panel is wrong is drawn, and opens its pane
    said("a2", "Again.\n\n```roguescientist\n" + JSON.stringify({ type: "board", panels: [{ type: "runs", source: "a.jsonl" }, { type: "plot", source: "a.jsonl", y: ["loss"] }] }) + "\n```")
    expect(ws.state.tabs.flatMap(t => ws.allPanes(t)).filter(p => p.content.type === "board")).toHaveLength(1)
    await core.shutdown(); core.store.close()
  }, 30_000)

  test("a program that writes the score file gets the board pane without handing a board over, and a faulty file is said", async () => {
    Object.assign(process.env, { ROGUESCIENTIST_HOME: tempDir("roguescientist-boot-"), ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_SIM_SPEED: "200" })
    delete process.env.ROGUESCIENTIST_BOARD_FEEDBACK
    const cwd = tempDir("roguescientist-work-")
    // what an earlier conversation left in the directory opens nothing
    writeFileSync(join(cwd, SCORE_FILE), '{"score":1,"goal":"min"}\n'); utimesSync(join(cwd, SCORE_FILE), new Date(Date.now() - 60_000), new Date(Date.now() - 60_000))
    const core = boot({ cwd, ui: true }), ws = core.workspace, lab = core.lab
    ws.bounds = { x: 0, y: 0, w: 200, h: 50 }
    const s = lab.createSession({ target: { provider: "sim" }, cwd, permissionMode: "allow-all", space: "laboratory" }); ws.openSession(s.record.id, "current")
    const boards = () => ws.state.tabs.flatMap(t => ws.allPanes(t)).filter(p => p.content.type === "board")
    // an agent in Laboratory mode is told when it starts where what its board looks like is saved, and a helper is not
    expect(lab.instructionsFor!(s)).toContain(`Rogue Scientist saves it in ${join(process.env.ROGUESCIENTIST_HOME!, "boards", s.record.id)}: board.txt`); expect(lab.instructionsFor!(s)).toContain("roguescientist-score.jsonl")
    // and what the directory's score file says was tried there before
    expect(lab.instructionsFor!(s)).toContain(`What was tried in this directory before, by the score files in ${cwd}:\n- roguescientist-score.jsonl, last written`)
    await sleep(2000); expect(boards()).toHaveLength(0)
    await lab.send(s.record.id, "search for a better score")
    expect(lab.session(s.record.id)!.items.some(i => i.kind === "assistant" && i.text.includes("```roguescientist"))).toBe(false)
    // the program's first row: no way that is better in it yet
    writeFileSync(join(cwd, SCORE_FILE), '{"time":"2026-12-05T10:00:00Z","score":22.15}\n')
    await until(() => boards().length === 1, 10_000)
    expect(boards()[0]!.content).toEqual({ type: "board", sessionId: s.record.id })
    const notes = () => lab.session(s.record.id)!.items.filter(i => i.kind === "user" && i.from === "Rogue Scientist") as Array<Extract<Item, { kind: "user" }>>
    await until(() => notes().length === 1, 30_000)
    expect(notes()[0]!.text).toContain(`${FEEDBACK_OPENING} the score of this experiment:`); expect(notes()[0]!.text).toContain("none says which way is better")
    await until(() => lab.session(s.record.id)!.record.status === "idle", 20_000)
    await core.shutdown(); core.store.close()
  }, 90_000)

  test("a pane of a board is kept across a restart, and one whose conversation is unknown is still a pane", async () => {
    Object.assign(process.env, { ROGUESCIENTIST_HOME: tempDir("roguescientist-boot-"), ROGUESCIENTIST_PROVIDERS: "sim", ROGUESCIENTIST_DISCOVERY: "off", ROGUESCIENTIST_SIM_SPEED: "200" })
    const core = boot({ cwd: tempDir(), ui: true }), ws = core.workspace
    ws.bounds = { x: 0, y: 0, w: 160, h: 44 }
    const made = ws.split("right", { type: "board", sessionId: "s-gone" })
    expect("refused" in made).toBe(false)
    const saved = JSON.parse(JSON.stringify(ws.state))
    expect(JSON.stringify(saved)).toContain('"type":"board","sessionId":"s-gone"')
    await core.shutdown(); core.store.close()
  })
})

describe("the brief's share of the Board", () => {
  test("a third of the pane, and never fewer than six rows", async () => {
    const { briefShare } = await import("../src/ui/kit/board")
    expect(briefShare(55)).toBe(18)
    expect(briefShare(38)).toBe(12)
    expect(briefShare(14)).toBe(6)
    // it had half: with a long brief the chart under it was out of sight
    for (const h of [20, 30, 40, 55, 80]) expect(briefShare(h)).toBeLessThan(h / 2)
  })
  test("beside Compute it is as tall as Compute, so the two end on one line, and never more than its share", async () => {
    const { briefBeside, briefShare } = await import("../src/ui/kit/board")
    // the Board has a title row of its own above its body: the brief ends where Compute ends
    expect(briefBeside({ y: 1, h: 47 }, 46, { y: 1, h: 13 })).toBe(12)
    // a Compute the person made tall does not push the chart out: the brief keeps to its share
    expect(briefBeside({ y: 1, h: 47 }, 46, { y: 1, h: 30 })).toBe(briefShare(46))
    // no Compute on the screen, one that does not stand level with the Board, or one of a few rows: its share, said by nothing here
    expect(briefBeside({ y: 1, h: 47 }, 46, undefined)).toBeUndefined()
    expect(briefBeside({ y: 1, h: 47 }, 46, { y: 20, h: 13 })).toBeUndefined()
    expect(briefBeside({ y: 1, h: 47 }, 46, { y: 1, h: 5 })).toBeUndefined()
    // a Board shown larger than its tile (zoomed) is not beside Compute
    expect(briefBeside({ y: 1, h: 47 }, 54, { y: 1, h: 13 })).toBeUndefined()
    expect(briefBeside(undefined, 46, { y: 1, h: 13 })).toBeUndefined()
  })
  test("a press: a brief that is cut opens whole, then shuts, then is as it was", async () => {
    const { briefNext } = await import("../src/ui/kit/board")
    // longer than its share, beside a list of attempts
    expect(briefNext("part", true, true)).toBe("whole")
    expect(briefNext("whole", true, true)).toBe("shut")
    expect(briefNext("shut", true, true)).toBe("part")
    // one that fits has nothing more to open: it shuts and opens
    expect(briefNext("part", false, true)).toBe("shut")
    expect(briefNext("shut", false, true)).toBe("part")
    // with no list beside it there is nothing to make room for: it is never shut
    expect(briefNext("part", true, false)).toBe("whole")
    expect(briefNext("whole", true, false)).toBe("part")
    expect(briefNext("part", false, false)).toBe("part")
  })
})
