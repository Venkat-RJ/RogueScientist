import { describe, expect, test } from "bun:test"
import { join } from "node:path"
import { Bus } from "../src/core/bus"
import { Store } from "../src/store/db"
import { MIN_H, MIN_W, equalize, gripOf, evenOut, weighOut, leaf, minSize, neighbor, panesOf, place, readFloating, readNode, removePane, resizeToward, setRatio, shareBefore, splitPane, swapPanes, type Node, type Pane } from "../src/workspace/layout"
import { BOARD_ROWS, Workspace } from "../src/workspace/workspace"
import { tooShort } from "../src/board/seen"
import { tempDir } from "./helpers"

const pane = (id: string): Pane => ({ id, content: { type: "new" } })
const B = { x: 0, y: 0, w: 120, h: 40 }

describe("layout tree", () => {
  test("splits tile the whole area without overlap", () => {
    let root: Node = leaf(pane("a"))
    root = splitPane(root, "a", pane("b"), "right")
    root = splitPane(root, "b", pane("c"), "down")
    const { tiles, dividers } = place(root, B)
    expect(tiles.map(t => t.panes[0]!.id)).toEqual(["a", "b", "c"])
    const area = tiles.reduce((n, t) => n + t.rect.w * t.rect.h, 0) + dividers.reduce((n, d) => n + d.bar.w * d.bar.h, 0)
    expect(area).toBe(B.w * B.h)
    for (const t of tiles) { expect(t.rect.w).toBeGreaterThan(0); expect(t.rect.x + t.rect.w).toBeLessThanOrEqual(B.w); expect(t.rect.y + t.rect.h).toBeLessThanOrEqual(B.h) }
  })
  test("stack shares one tile", () => {
    let root: Node = leaf(pane("a"))
    root = splitPane(root, "a", pane("b"), "stack")
    const { tiles } = place(root, B)
    expect(tiles).toHaveLength(1)
    expect(tiles[0]!.panes.map(p => p.id)).toEqual(["a", "b"])
  })
  test("removing a pane collapses its split; removing the last leaves nothing", () => {
    let root: Node | null = splitPane(leaf(pane("a")), "a", pane("b"), "right")
    root = removePane(root!, "a")
    expect(panesOf(root).map(p => p.id)).toEqual(["b"])
    expect(removePane(root!, "b")).toBeNull()
  })
  test("directional neighbours follow geometry", () => {
    let root: Node = splitPane(leaf(pane("a")), "a", pane("b"), "right")
    root = splitPane(root, "b", pane("c"), "down")
    expect(neighbor(root, "a", "right", B)?.id).toBe("b")
    expect(neighbor(root, "c", "up", B)?.id).toBe("b")
    expect(neighbor(root, "c", "left", B)?.id).toBe("a")
    expect(neighbor(root, "a", "left", B)).toBeUndefined()
  })
  test("resize moves the shared border and respects limits; equalize resets", () => {
    let root: Node = splitPane(leaf(pane("a")), "a", pane("b"), "right")
    const before = place(root, B).tiles[0]!.rect.w
    root = resizeToward(root, "a", "right", 0.1)
    expect(place(root, B).tiles[0]!.rect.w).toBeGreaterThan(before)
    for (let i = 0; i < 40; i++) root = resizeToward(root, "a", "right", 0.1)
    expect(place(root, B).tiles[1]!.rect.w).toBeGreaterThanOrEqual(minSize(leaf(pane("x"))).w)
    root = equalize(root)
    const t = place(root, B).tiles
    expect(Math.abs(t[0]!.rect.w - t[1]!.rect.w)).toBeLessThanOrEqual(1)
    const id = (root as any).id
    expect(place(setRatio(root, id, 0.25), B).tiles[0]!.rect.w).toBeLessThan(t[0]!.rect.w)
  })
  test("swap exchanges positions, not identities", () => {
    let root: Node = splitPane(leaf(pane("a")), "a", pane("b"), "right")
    root = swapPanes(root, "a", "b")
    expect(place(root, B).tiles.map(t => t.panes[0]!.id)).toEqual(["b", "a"])
  })
  test("a layout too small for its panes still returns positive sizes", () => {
    let root: Node = leaf(pane("a"))
    for (const id of ["b", "c", "d", "e"]) root = splitPane(root, "a", pane(id), "right")
    for (const t of place(root, { x: 0, y: 0, w: 30, h: 6 }).tiles) { expect(t.rect.w).toBeGreaterThanOrEqual(1); expect(t.rect.h).toBeGreaterThanOrEqual(1) }
  })
  test("in an area with no room left a pane gets no cells, never a negative size, and its divider is not drawn", () => {
    const pair = splitPane(leaf(pane("a")), "a", pane("b"), "right")
    expect(place(pair, { x: 0, y: 0, w: 1, h: 5 })).toEqual({ tiles: [{ rect: { x: 0, y: 0, w: 1, h: 5 }, panes: [pane("a")], active: 0 }, { rect: { x: 1, y: 0, w: 0, h: 5 }, panes: [pane("b")], active: 0 }], dividers: [] })
    for (const t of place(pair, { x: 3, y: 2, w: -5, h: -5 }).tiles) expect(t.rect).toEqual({ x: 3, y: 2, w: 0, h: 0 })
    // nine panes side by side in 120 columns: the first keep what they need, the last get what is left
    let row: Node = leaf(pane("p0"))
    for (let i = 1; i < 9; i++) row = splitPane(row, `p${i - 1}`, pane(`p${i}`), "right")
    const { tiles, dividers } = place(row, { x: 0, y: 0, w: 120, h: 34 })
    expect(tiles.map(t => t.rect.w)).toEqual([16, 16, 16, 16, 16, 16, 16, 1, 0])
    for (const t of tiles) expect(t.rect.x + t.rect.w).toBeLessThanOrEqual(120)
    expect(dividers.map(d => d.bar.x)).toEqual([16, 33, 50, 67, 84, 101, 118]) // none between the last two
  })
  test("a ratio that is not a number is laid out as a half, and a divider is not moved by one", () => {
    const root = splitPane(leaf(pane("a")), "a", pane("b"), "right"), id = (root as any).id
    expect(place({ ...root, ratio: NaN } as Node, B).tiles.map(t => t.rect.w)).toEqual([60, 59])
    for (const ratio of [NaN, Infinity, -Infinity]) expect(setRatio(root, id, ratio)).toBe(root)
    expect(resizeToward(root, "a", "right", NaN)).toBe(root)
    expect((setRatio(root, id, 7) as any).ratio).toBe(0.95) // a number out of range still means "as far as it goes"
  })
  test("panes that share room evenly differ by one cell at most at any size, until a divider is moved by hand", () => {
    let row: Node = leaf(pane("p0"))
    for (let i = 1; i < 5; i++) row = splitPane(row, `p${i - 1}`, pane(`p${i}`), "right")
    const even = equalize(row)
    for (let w = minSize(even).w; w <= 200; w++) {
      const widths = place(even, { x: 0, y: 0, w, h: 10 }).tiles.map(t => t.rect.w)
      expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1)
      expect(widths.reduce((sum, n) => sum + n, 4)).toBe(w) // with the four dividers, the whole width
    }
    expect((even as any).even).toBe(true)
    expect((setRatio(even, (even as any).id, 0.5) as any).even).toBeUndefined() // a share of cells again, as dragged
  })
  test("the share of the split a pane was opened by can be set, and a tree without such a split is left as it was", () => {
    const root = splitPane(leaf(pane("a")), "a", pane("b"), "down")
    const set = shareBefore(root, "b", 0.25)
    const [a, b] = place(set, B).tiles.map(t => t.rect.h)
    expect(a! + b! + 1).toBe(B.h)
    expect(Math.abs(a! - (B.h - 1) * 0.25)).toBeLessThanOrEqual(1)
    expect(shareBefore(root, "a", 0.25)).toBe(root) // "a" is the side that keeps the share, not a pane opened by it
    expect(shareBefore(leaf(pane("a")), "a", 0.25).type).toBe("pane")
  })
  test("the pane in front of a stack stays in front when another one is removed", () => {
    const stack: Node = { type: "stack", panes: [pane("a"), pane("b"), pane("c")], active: 1 } // "b" in front
    const front = (n: Node | null) => (n?.type === "stack" ? n.panes[n.active]!.id : undefined)
    expect(front(removePane(stack, "a"))).toBe("b") // one place further up, still in front
    expect(front(removePane(stack, "c"))).toBe("b")
    expect(front(removePane(stack, "b"))).toBe("c") // the one in front is removed: the pane that moves into its place
  })
  test("a saved tree is read without trusting it: what cannot be understood is repaired or left out", () => {
    const seen = () => ({ panes: new Set<string>(), splits: new Set<string>() })
    const saved = (id: string, content: unknown = { type: "new" }) => ({ type: "pane", pane: { id, content } })
    const a = leaf(pane("a")), b = leaf(pane("b"))
    // a split: no ratio or one that is no number is a half, one out of range is clamped, a lost side leaves the other
    expect(readNode({ type: "split", id: "s", axis: "x", a: saved("a"), b: saved("b") }, seen())).toEqual({ type: "split", id: "s", axis: "x", ratio: 0.5, a, b })
    expect(readNode({ type: "split", id: "s", axis: "y", ratio: "wide", a: saved("a"), b: saved("b") }, seen())).toEqual({ type: "split", id: "s", axis: "y", ratio: 0.5, a, b })
    expect((readNode({ type: "split", id: "s", axis: "x", ratio: 7, a: saved("a"), b: saved("b") }, seen()) as any).ratio).toBe(0.95)
    expect((readNode({ type: "split", id: "s", axis: "x", ratio: 0.3, even: true, a: saved("a"), b: saved("b") }, seen()) as any)).toEqual({ type: "split", id: "s", axis: "x", ratio: 0.3, even: true, a, b })
    expect(readNode({ type: "split", id: "s", axis: "x", ratio: 0.5, a: saved("a"), b: { type: "grid" } }, seen())).toEqual(a)
    expect(readNode({ type: "split", id: "s", axis: "x", ratio: 0.5, a: saved("a") }, seen())).toEqual(a)
    // two splits may not share an id (a divider is moved by it), two panes neither
    const twice = readNode({ type: "split", id: "s", axis: "x", ratio: 0.5, a: saved("a"), b: { type: "split", id: "s", axis: "y", ratio: 0.5, a: saved("b"), b: saved("a") } }, seen())
    expect(twice).toEqual({ type: "split", id: "s", axis: "x", ratio: 0.5, a, b })
    const nested = readNode({ type: "split", id: "s", axis: "x", ratio: 0.5, a: saved("a"), b: { type: "split", id: "s", axis: "y", ratio: 0.5, a: saved("b"), b: saved("c") } }, seen()) as any
    expect(nested.id).not.toBe(nested.b.id); expect([nested.id, nested.b.id].every(id => typeof id === "string" && id)).toBe(true)
    // a stack keeps the panes that can be read and its front; with fewer than two it is no stack
    expect(readNode({ type: "stack", panes: [saved("a").pane, null, saved("b").pane, 5], active: 2 }, seen())).toEqual({ type: "stack", panes: [pane("a"), pane("b")], active: 1 })
    expect(readNode({ type: "stack", panes: [saved("a").pane, saved("b").pane], active: 9 }, seen())).toEqual({ type: "stack", panes: [pane("a"), pane("b")], active: 0 })
    expect(readNode({ type: "stack", panes: [saved("a").pane], active: 0 }, seen())).toEqual(a)
    expect(readNode({ type: "stack", panes: "many", active: 0 }, seen())).toBeNull()
    // a pane: content that cannot be shown becomes a fresh pane, a pane without an id of its own is left out
    for (const content of [undefined, null, "text", { type: "hologram" }, { type: "session" }, { type: "file", path: 5 }, { type: "terminal", termId: "t1" }]) expect(readNode(saved("a", content), seen())).toEqual(a)
    expect(readNode(saved("a", { type: "new", draft: "half a thought", target: { provider: "sim", model: "m1", junk: 1 } }), seen())).toEqual(leaf({ id: "a", content: { type: "new", draft: "half a thought", target: { provider: "sim", model: "m1" } } }))
    for (const node of [null, 5, "pane", [], {}, { type: "pane" }, { type: "pane", pane: { content: { type: "new" } } }, { type: "pane", pane: { id: "", content: { type: "new" } } }, { type: "pane", pane: { id: 7 } }]) expect(readNode(node, seen())).toBeNull()
    // nesting deeper than any layout that was arranged ends there instead of exhausting the stack
    let deep: unknown = saved("bottom")
    for (let i = 0; i < 20_000; i++) deep = { type: "split", id: `s${i}`, axis: "x", ratio: 0.5, a: saved(`p${i}`), b: deep }
    const read = readNode(deep, seen())
    expect(panesOf(read).length).toBeGreaterThan(50); expect(panesOf(read).length).toBeLessThan(200)
    expect(Number.isFinite(minSize(read!).w)).toBe(true)
    // a floating pane: a position or size that is no number becomes the smallest one a floating pane opens with
    expect(readFloating({ pane: saved("f").pane, x: "left", y: null, w: 50, h: {} }, seen())).toEqual({ pane: pane("f"), x: 1, y: 1, w: 50, h: 10 })
    expect(readFloating({ pane: { id: "f" }, x: 3, y: 4, w: 30, h: 8 }, seen())).toEqual({ pane: pane("f"), x: 3, y: 4, w: 30, h: 8 })
    for (const f of [null, 5, {}, { x: 1, y: 1, w: 40, h: 10 }, { pane: null }]) expect(readFloating(f, seen())).toBeUndefined()
  })
})

describe("workspace", () => {
  const make = (dir = tempDir()) => { const store = new Store(join(dir, "w.db")); return { ws: new Workspace(store, new Bus(), "/work/app"), store, dir } }
  test("tabs: create, rename, reorder, close, reopen", () => {
    const { ws } = make()
    expect(ws.state.tabs).toHaveLength(1)
    const first = ws.tab.id
    const second = ws.newTab("/work/other")
    expect(ws.tab.id).toBe(second.id); expect(ws.tab.cwd).toBe("/work/other"); expect(ws.tab.name).toBe("other")
    ws.renameTab(second.id, "experiments")
    ws.moveTab(second.id, -1)
    expect(ws.state.tabs.map(t => t.name)).toEqual(["experiments", "app"])
    ws.closeTab(second.id)
    expect(ws.state.tabs.map(t => t.id)).toEqual([first])
    expect(ws.reopenTab()).toBe(true)
    expect(ws.state.tabs.map(t => t.name)).toContain("experiments")
    ws.closeTab(ws.state.tabs[0]!.id); ws.closeTab(ws.state.tabs[0]!.id)
    expect(ws.state.tabs.length).toBeGreaterThanOrEqual(1) // never left without a tab
  })
  test("pane identity is separate from the session it shows", () => {
    const { ws } = make()
    const p = ws.focused!
    ws.setContent(p.id, { type: "session", sessionId: "s1" })
    expect(ws.locate("s1")?.pane.id).toBe(p.id)
    ws.setContent(p.id, { type: "session", sessionId: "s2" })
    expect(ws.locate("s1")).toBeUndefined()
    expect(ws.focused!.id).toBe(p.id)
  })
  test("split, focus, zoom, float, break to tab, close", () => {
    const { ws } = make()
    const a = ws.focused!
    const b = ws.split("right") as Pane
    expect(ws.focused!.id).toBe(b.id)
    ws.bounds = { x: 0, y: 0, w: 120, h: 40 }
    expect(ws.focusDir("left")).toBe(true); expect(ws.focused!.id).toBe(a.id)
    ws.toggleZoom(); expect(ws.tab.zoomed).toBe(true); ws.toggleZoom()
    const f = ws.float()
    expect(ws.isFloating(f.id)).toBe(true)
    ws.toggleFloat(f.id); expect(ws.isFloating(f.id)).toBe(false)
    expect(ws.allPanes()).toHaveLength(3)
    ws.focus(b.id); ws.breakToTab()
    expect(ws.state.tabs).toHaveLength(2); expect(ws.allPanes().map(p => p.id)).toEqual([b.id])
    ws.closePane(b.id) // closing a tab's last pane closes the tab
    expect(ws.state.tabs).toHaveLength(1); expect(ws.allPanes()).toHaveLength(2)
  })
  test("opening a session that is already visible jumps to it instead of duplicating", () => {
    const { ws } = make()
    ws.setContent(ws.focused!.id, { type: "session", sessionId: "s1" })
    ws.newTab("/work/b")
    ws.openSession("s1", "split")
    expect(ws.state.tabs.flatMap(t => ws.sessionsIn(t))).toEqual(["s1"])
    expect(ws.tab.cwd).toBe("/work/app")
  })
  test("layout survives a restart; terminals do not pretend to", () => {
    const { ws, dir } = make()
    ws.setContent(ws.focused!.id, { type: "session", sessionId: "s1" })
    ws.split("right", { type: "terminal", termId: "t1" })
    ws.split("down", { type: "diff", cwd: "/work/app" })
    ws.newTab("/work/b", "second")
    ws.save()
    const again = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/elsewhere")
    expect(again.restored).toBe(true)
    expect(again.state.tabs.map(t => t.name)).toEqual(["app", "second"])
    const kinds = again.allPanes(again.state.tabs[0]).map(p => p.content.type)
    expect(kinds).toEqual(["session", "new", "diff"])
  })

  test("a layout that cannot be written is not an error out of nowhere: the next change writes it, and saving on the way out says why", async () => {
    const { ws, store, dir } = make()
    const uncaught: unknown[] = [], onError = (e: unknown) => { uncaught.push(e) }
    process.on("uncaughtException", onError)
    try {
      store.db.exec("PRAGMA query_only = ON") // every write fails from here on, as with a read-only file or a full disk
      ws.split("right", { type: "terminal", termId: "t1" })
      await new Promise(r => setTimeout(r, 400)) // the save that follows a change by itself: it used to throw from its timer
      expect(uncaught).toEqual([])
      expect(() => ws.save()).toThrow(`Could not write to Rogue Scientist's database (${join(dir, "w.db")})`) // asked for outright, it says why
      store.db.exec("PRAGMA query_only = OFF")
      ws.split("down", { type: "diff", cwd: "/work/app" })
      await new Promise(r => setTimeout(r, 400))
      const again = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/elsewhere")
      expect(again.allPanes(again.state.tabs[0]).map(p => p.content.type)).toEqual(["new", "new", "diff"]) // a shell is not kept across a restart
    } finally { process.off("uncaughtException", onError) }
  })

  // ── panes Rogue Scientist opens on its own: helpers an agent asked for, the agents of a run ──
  const session = (id: string) => ({ type: "session" as const, sessionId: id })
  const rects = (ws: Workspace) => Object.fromEntries(place(ws.tab.root!, ws.bounds).tiles.flatMap(t => t.panes.map(p => [p.content.type === "session" ? p.content.sessionId : p.id, t.rect])))
  /** The tiles as "columns x rows : panes stacked in it". */
  const shape = (ws: Workspace) => place(ws.tab.root!, ws.bounds).tiles.map(t => `${t.rect.w}x${t.rect.h}:${t.panes.length}`)
  const roomy = (ws: Workspace) => place(ws.tab.root!, ws.bounds).tiles.every(t => t.rect.w >= MIN_W && t.rect.h >= MIN_H + t.panes.length - 1)
  test("a pane Rogue Scientist opens leaves the focus alone, and can land in a tab that is not in front", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 120, h: 34 }
    const lead = ws.focused!
    ws.setContent(lead.id, session("lead"))
    const opened = ws.attach("right", session("h1"), lead.id)!
    expect(ws.focused!.id).toBe(lead.id) // the person keeps typing where they were
    expect(ws.locate("h1")?.pane.id).toBe(opened.id)
    const first = ws.tab.id
    ws.newTab("/work/other")
    ws.attach("down", session("h2"), opened.id) // the owning tab is in the background now
    expect(ws.tab.id).not.toBe(first); expect(ws.tab.cwd).toBe("/work/other")
    expect(ws.sessionsIn(ws.state.tabs[0]!)).toEqual(["lead", "h1", "h2"]); expect(ws.state.tabs[0]!.focus).toBe(lead.id)
    expect(ws.attach("right", session("nowhere"), "no-such-pane")).toBeUndefined()
  })
  test("opening a pane for a maximized conversation brings the others back into view", () => {
    const { ws } = make()
    const lead = ws.focused!
    ws.toggleZoom()
    ws.attach("right", session("h1"), lead.id)
    expect(ws.tab.zoomed).toBe(false); expect(ws.sessionVisible("h1")).toBe(true)
  })
  test("helpers form an even column beside a wide owner", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 120, h: 34 }
    const lead = ws.focused!
    ws.setContent(lead.id, session("lead"))
    const group: string[] = []
    for (const id of ["h1", "h2", "h3"]) group.push(ws.adopt(lead.id, session(id), group)!.id)
    const r = rects(ws)
    expect(r.lead).toEqual({ x: 0, y: 0, w: 60, h: 34 }) // the owner keeps its half
    for (const id of ["h1", "h2", "h3"]) { expect(r[id]!.x).toBe(61); expect(r[id]!.w).toBe(59) }
    expect([r.h1!.h, r.h2!.h, r.h3!.h].sort()).toEqual([10, 11, 11]) // equal shares, not 16 / 8 / 8
    expect(ws.focused!.id).toBe(lead.id)
  })
  test("under a narrow owner helpers go below, side by side", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 90, h: 30 }
    const lead = ws.focused!
    ws.setContent(lead.id, session("lead"))
    const group: string[] = []
    for (const id of ["h1", "h2"]) group.push(ws.adopt(lead.id, session(id), group)!.id)
    const r = rects(ws)
    expect(r.lead!.w).toBe(90); expect(r.h1!.y).toBeGreaterThan(r.lead!.h); expect(r.h2!.y).toBe(r.h1!.y)
    expect(r.h1!.w + r.h2!.w + 1).toBe(90)
  })
  test("when one more pane would be too small to read, it is stacked instead", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 120, h: 22 }
    const lead = ws.focused!
    ws.setContent(lead.id, session("lead"))
    const group: string[] = []
    for (const id of ["h1", "h2", "h3", "h4"]) group.push(ws.adopt(lead.id, session(id), group)!.id)
    const tiles = place(ws.tab.root!, ws.bounds).tiles
    expect(tiles).toHaveLength(3) // owner, h1, and one tile shared by the rest
    expect(tiles.map(t => t.panes.length).sort()).toEqual([1, 1, 3])
    for (const t of tiles) expect(t.rect.h).toBeGreaterThanOrEqual(9)
    expect(ws.sessionsIn(ws.tab)).toEqual(["lead", "h1", "h2", "h3", "h4"]) // none was dropped
  })
  test("a small terminal stacks a helper on its owner rather than making two unreadable panes", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 70, h: 16 }
    const lead = ws.focused!
    ws.setContent(lead.id, session("lead"))
    ws.adopt(lead.id, session("h1"))
    expect(place(ws.tab.root!, ws.bounds).tiles).toHaveLength(1)
    expect(ws.focused!.id).toBe(lead.id); expect(ws.locate("h1")).toBeDefined()
    expect(ws.sessionVisible("h1")).toBe(false) // behind its owner it is a title row: when it ends, the inbox says so
  })

  // ── a board an agent drew: a chart in a pane too short for it shows nothing (src/board/seen.ts, Experiment 015) ──
  const board = (id: string) => ({ type: "board" as const, sessionId: id })
  const rowsOf = (ws: Workspace, id: string) => place(ws.tab.root!, ws.bounds).tiles.find(t => t.panes.some(p => p.id === id))!.rect.h
  test("a board is opened only where a chart can be read: its body is the first height seen.ts does not call too short", () => {
    expect(tooShort({ rows: BOARD_ROWS - 1, pictures: [{ panel: 1, rows: BOARD_ROWS - 1 }] })).toBe(false)
    expect(tooShort({ rows: BOARD_ROWS - 2, pictures: [{ panel: 1, rows: BOARD_ROWS - 2 }] })).toBe(true)
  })
  test("at 80x24 a board goes onto a stack with its conversation, which stays in front, and has the whole tile when it is shown", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 80, h: 22 } // what an 80x24 terminal leaves for panes
    const lead = ws.focused!
    ws.setContent(lead.id, session("lead"))
    const opened = ws.adopt(lead.id, board("lead"))!
    const tiles = place(ws.tab.root!, ws.bounds).tiles
    expect(tiles).toHaveLength(1)
    expect(tiles[0]!.panes.map(p => p.id)).toEqual([lead.id, opened.id])
    expect(ws.focused!.id).toBe(lead.id) // the person keeps reading the conversation
    expect(tiles[0]!.rect.h - 2).toBeGreaterThanOrEqual(BOARD_ROWS - 1) // in front: two title rows, the rest for the chart
  })
  test("where the conversation can give rows and stay readable, the board goes below it with the rows a chart needs", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 100, h: 28 }
    const lead = ws.focused!
    ws.setContent(lead.id, session("lead"))
    const opened = ws.adopt(lead.id, board("lead"))!
    expect(place(ws.tab.root!, ws.bounds).tiles).toHaveLength(2)
    expect(rowsOf(ws, opened.id)).toBeGreaterThanOrEqual(BOARD_ROWS) // an even split would have given it 13
    expect(rowsOf(ws, lead.id)).toBeGreaterThanOrEqual(9)
    expect(rowsOf(ws, lead.id) + rowsOf(ws, opened.id) + 1).toBe(28)
  })
  test("beside a wide conversation a board is as tall as the conversation, as before", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 120, h: 34 }
    const lead = ws.focused!
    ws.setContent(lead.id, session("lead"))
    ws.adopt(lead.id, board("lead"))
    expect(shape(ws)).toEqual(["60x34:1", "59x34:1"])
  })
  test("a helper below its owner still shares the room evenly: only a board asks for rows", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 80, h: 22 }
    const lead = ws.focused!
    ws.setContent(lead.id, session("lead"))
    ws.adopt(lead.id, session("h1"))
    expect(shape(ws)).toEqual(["80x11:1", "80x10:1"])
  })

  // ── the Agents pane: a list read across, opened by the person ──
  test("the Agents pane opens to the right, below, or in front on a stack, where it can be read, and takes the keyboard", () => {
    const open = (w: number, h: number) => {
      const { ws } = make()
      ws.bounds = { x: 0, y: 0, w, h }
      ws.setContent(ws.focused!.id, session("lead"))
      const p = ws.openReadable({ type: "agents" }, { w: 80, h: 13 }) as Pane
      expect(ws.focused!.id).toBe(p.id)
      expect(ws.allPanes().map(x => x.content.type)).toEqual(["session", "agents"])
      return shape(ws)
    }
    expect(open(200, 58)).toEqual(["100x58:1", "99x58:1"]) // 200x60: beside, as wide as a table needs
    expect(open(120, 34)).toEqual(["120x17:1", "120x16:1"]) // 120x36: below, every line as wide as the screen
    expect(open(80, 22)).toEqual(["80x22:2"]) // 80x24: in front, with all of the room
  })
  test("an Agents pane is refused with the reason only when there is no room even to stack it", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 20, h: 3 }
    const before = JSON.stringify(ws.tab.root)
    const opened = ws.openReadable({ type: "agents" }, { w: 80, h: 13 })
    expect("refused" in opened && opened.refused).toContain("No room")
    expect(JSON.stringify(ws.tab.root)).toBe(before)
  })
  test("an Agents pane comes back after a restart", () => {
    const { ws, dir } = make()
    ws.split("right", { type: "agents" })
    ws.save()
    const again = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/elsewhere")
    expect(again.allPanes(again.state.tabs[0]).map(p => p.content.type)).toEqual(["new", "agents"])
  })
  test("evening out a group leaves every other split as the person set it", () => {
    let root: Node = leaf(pane("a"))
    root = splitPane(root, "a", pane("b"), "right")
    root = setRatio(root, (root as any).id, 0.7) // the person's own choice
    root = splitPane(root, "b", pane("c"), "down")
    root = splitPane(root, "c", pane("d"), "down")
    const evened = evenOut(root, ["b", "c", "d"])
    const t = Object.fromEntries(place(evened, B).tiles.map(x => [x.panes[0]!.id, x.rect]))
    expect((evened as any).ratio).toBe(0.7); expect(t.a!.w).toBe(place(root, B).tiles[0]!.rect.w)
    expect([t.b!.h, t.c!.h, t.d!.h].sort()).toEqual([12, 13, 13])
    expect(evenOut(root, ["a", "c"])).toBe(root) // not a group of neighbours: nothing changes
    expect(evenOut(leaf(pane("a")), ["a"])).toEqual(leaf(pane("a")))
  })
  test("a helper of a floating conversation joins the tiles where there is room, and is stacked when there is none", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 50, h: 12 }
    ws.split("right"); ws.split("right") // three panes of 16 columns: the row is full
    const lead = ws.float(session("lead"))
    ws.adopt(lead.id, session("h1")) // not to the right, where it would get no columns: below the last tile
    expect(shape(ws)).toEqual(["16x12:1", "16x12:1", "16x6:1", "16x5:1"])
    expect(rects(ws).h1).toEqual({ x: 34, y: 7, w: 16, h: 5 })
    ws.adopt(lead.id, session("h2")) // no room below either
    expect(shape(ws)).toEqual(["16x12:1", "16x12:1", "16x6:1", "16x5:2"])
    expect(ws.sessionsIn(ws.tab)).toEqual(["h1", "h2", "lead"]); expect(ws.focused!.id).toBe(lead.id)
  })

  // ── room: no command leaves a pane under its minimum size ──
  test("a split that would leave a pane under its minimum size is refused with the reason, and changes nothing", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 120, h: 34 }
    for (let i = 0; i < 6; i++) expect("id" in ws.split("right")).toBe(true) // seven panes of 16 columns and six dividers: 118 of 120
    const state = ws.state
    expect(ws.split("right")).toEqual({ refused: "No room for a pane to the right. Close a pane or make the terminal larger." })
    expect(ws.state).toBe(state) // not a pane more, and the focus where it was
    expect(roomy(ws)).toBe(true)
    expect("id" in ws.split("down")).toBe(true) // the same pane can still be split the way there is room for
    expect(roomy(ws)).toBe(true)
  })
  test("a pane below and a stacked pane are refused the same way", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 120, h: 34 }
    for (let i = 0; i < 6; i++) expect("id" in ws.split("down")).toBe(true) // seven panes of 4 rows and six dividers: all 34 rows
    const state = ws.state
    expect(ws.split("down")).toEqual({ refused: "No room for a pane below. Close a pane or make the terminal larger." })
    expect(ws.split("stack")).toEqual({ refused: "No room to stack a pane here. Close a pane or make the terminal larger." }) // a stacked pane takes a row for its title
    expect(ws.split("down", { type: "diff", cwd: "/work/app" }, panesOf(ws.tab.root)[0]!.id)).toEqual({ refused: "No room for a pane below. Close a pane or make the terminal larger." })
    expect(ws.state).toBe(state)
  })
  test("in a terminal that became too small, a split is refused only when it would make a pane too small that was not already", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 120, h: 30 }
    const a = ws.focused!
    for (let i = 0; i < 3; i++) ws.split("right")
    ws.bounds = { x: 0, y: 0, w: 60, h: 30 } // four panes need 67 columns: the last one is left with 9
    expect(shape(ws)).toEqual(["16x30:1", "16x30:1", "16x30:1", "9x30:1"])
    expect(ws.split("right", undefined, a.id)).toEqual({ refused: "No room for a pane to the right. Close a pane or make the terminal larger." })
    expect("id" in ws.split("down", undefined, a.id)).toBe(true) // takes nothing from the others
    expect(shape(ws)).toEqual(["16x15:1", "16x14:1", "16x30:1", "16x30:1", "9x30:1"])
  })
  test("a pane opened where it fits best goes right, below or onto a stack, and is refused only when none has room", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 40, h: 12 }
    ws.splitAuto(); expect(shape(ws)).toEqual(["20x12:1", "19x12:1"])
    ws.splitAuto(); expect(shape(ws)).toEqual(["20x12:1", "19x6:1", "19x5:1"])
    ws.splitAuto(); expect(shape(ws)).toEqual(["20x12:1", "19x6:1", "19x5:2"]) // no room beside or below: stacked on the focused pane
    ws.splitAuto(); ws.splitAuto()
    expect(shape(ws)).toEqual(["20x12:1", "19x4:1", "19x7:4"]); expect(roomy(ws)).toBe(true)
    const state = ws.state
    expect(ws.splitAuto()).toEqual({ refused: "No room for another pane in this tab. Close a pane or make the terminal larger." })
    expect(ws.state).toBe(state)
  })
  test("embedding a floating pane goes beside the first tile, below it or onto it, and is refused when none has room", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 20, h: 10 }
    const a = ws.float(); expect(ws.toggleFloat(a.id)).toBeUndefined()
    expect(shape(ws)).toEqual(["20x5:1", "20x4:1"]) // too narrow for two side by side
    const b = ws.float(); expect(ws.toggleFloat(b.id)).toBeUndefined()
    expect(shape(ws)).toEqual(["20x5:2", "20x4:1"]); expect(ws.focused!.id).toBe(b.id)
    const c = ws.float(), state = ws.state
    expect(ws.toggleFloat(c.id)).toEqual({ refused: "No room to embed this pane. Close a pane or make the terminal larger." })
    expect(ws.state).toBe(state); expect(ws.isFloating(c.id)).toBe(true) // it stays as it was, floating
  })
  test("a tab follows the directory of the one conversation opened in it, and keeps a name it was given", () => {
    // a tab started in one directory kept its name over a conversation of another, picked from "Elsewhere" (Experiment 032)
    const { ws } = make()
    expect(ws.tab).toMatchObject({ name: "app", cwd: "/work/app" })
    ws.openSession("d1", "current", undefined, "/work/digits")
    expect(ws.tab).toMatchObject({ name: "digits", cwd: "/work/digits" })
    // a second conversation beside it, of yet another directory: the tab is no longer that of one conversation, and stays
    ws.openSession("t1", "split", undefined, "/work/titanic"); ws.follow("/work/titanic")
    expect(ws.tab).toMatchObject({ name: "digits", cwd: "/work/digits" })
    // a name the person gave is kept; the directory still follows
    const named = make().ws
    named.renameTab(named.tab.id, "night run"); named.openSession("d1", "current", undefined, "/work/digits")
    expect(named.tab).toMatchObject({ name: "night run", cwd: "/work/digits" })
    // no directory said, or the same one: nothing changes
    const same = make().ws, before = (same.openSession("a1"), same.state)
    same.follow(undefined); same.follow("/work/app"); expect(same.state).toBe(before)
  })
  test("a conversation that was to open in a new pane is refused when there is room for none, and takes over no other pane", () => {
    const { ws } = make()
    ws.bounds = { x: 0, y: 0, w: 20, h: 4 }
    ws.setContent(ws.focused!.id, session("here"))
    const state = ws.state
    expect(ws.openSession("other", "split")).toEqual({ refused: "No room for another pane in this tab. Close a pane or make the terminal larger." })
    expect(ws.state).toBe(state); expect(ws.locate("other")).toBeUndefined()
    expect(ws.openSession("other")).toBeUndefined() // in the current pane, as asked
    expect(ws.sessionsIn(ws.tab)).toEqual(["other"])
  })

  // ── focus: always on a pane that is drawn, and moved only by what is meant to move it ──
  test("floating panes that are all a tab has stay in view", () => {
    const { ws } = make()
    const tile = ws.focused!, f = ws.float()
    expect(ws.toggleFloatingLayer()).toBeUndefined()
    expect(ws.tab.floatingVisible).toBe(false); expect(ws.focused!.id).toBe(tile.id)
    ws.closePane(tile.id) // the last tile goes while the floating pane is hidden
    expect(ws.tab.root).toBeNull(); expect(ws.tab.floatingVisible).toBe(true); expect(ws.focused!.id).toBe(f.id)
    const state = ws.state
    expect(ws.toggleFloatingLayer()).toEqual({ refused: "This tab has only floating panes, so they stay in view. Open a pane or embed one of them first." })
    expect(ws.state).toBe(state)
    expect("id" in ws.split("right")).toBe(true) // as the message says: with a pane open ...
    expect(ws.toggleFloatingLayer()).toBeUndefined(); expect(ws.tab.floatingVisible).toBe(false) // ... they can be hidden
  })
  test("closing the last pane of a tab closes the tab also when that pane floats, and the only tab gets a fresh pane", () => {
    const { ws } = make()
    const first = ws.tab.id
    ws.newTab("/work/other")
    const tile = ws.focused!, f = ws.float()
    ws.closePane(tile.id); ws.closePane(f.id)
    expect(ws.state.tabs.map(t => t.id)).toEqual([first]); expect(ws.state.closed).toHaveLength(1)
    const only = ws.focused!, g = ws.float()
    ws.closePane(only.id); ws.closePane(g.id)
    expect(ws.state.tabs.map(t => t.id)).toEqual([first]); expect(ws.allPanes()).toHaveLength(1)
    expect(ws.tab.root).not.toBeNull(); expect(ws.focused!.content).toEqual({ type: "new" }); expect(ws.tab.focus).toBe(ws.focused!.id)
  })
  test("closing or hiding a floating pane gives the focus back to the tile that had it", () => {
    const { ws } = make()
    const b = ws.split("right") as Pane
    ws.toggleZoom() // the second pane maximized
    const f = ws.float()
    ws.closePane(f.id)
    expect(ws.focused!.id).toBe(b.id); expect(ws.tab.zoomed).toBe(true) // not the first tile: the maximized pane stays the one on screen
    ws.float(); ws.float()
    ws.toggleFloatingLayer()
    expect(ws.focused!.id).toBe(b.id)
    ws.toggleFloatingLayer() // shown again: the one on top takes the focus
    expect(ws.isFloating(ws.tab.focus)).toBe(true)
    const [g, h] = ws.tab.floating.map(x => x.pane.id) as [string, string]
    ws.focus(b.id); ws.closePane(g) // a floating pane that does not have the focus
    expect(ws.focused!.id).toBe(b.id); expect(ws.tab.floating.map(x => x.pane.id)).toEqual([h])
  })
  test("focusing a floating pane while they are hidden brings them into view", () => {
    const { ws } = make()
    const one = ws.float(session("A"))
    ws.float(session("B"))
    ws.toggleFloatingLayer()
    ws.focus(one.id)
    expect(ws.tab.floatingVisible).toBe(true); expect(ws.focused!.id).toBe(one.id)
  })
  test("a conversation counts as in front of the person only when a pane that is drawn in full shows it", () => {
    const { ws } = make()
    ws.setContent(ws.focused!.id, session("a"))
    ws.split("stack", session("b")) // in front of "a" in one stack
    expect(ws.sessionVisible("b")).toBe(true); expect(ws.sessionVisible("a")).toBe(false) // "a" is a title row now
    ws.split("right", session("c"))
    expect(ws.sessionVisible("b")).toBe(true) // the front of its stack, though the focus is elsewhere
    ws.toggleZoom() // "c" maximized
    expect(ws.sessionVisible("c")).toBe(true); expect(ws.sessionVisible("b")).toBe(false)
    ws.float(session("f")) // while a floating pane has the focus, every tile is drawn again
    expect(["f", "b", "c", "a"].map(id => ws.sessionVisible(id))).toEqual([true, true, true, false])
    ws.toggleFloatingLayer() // hidden: the floating pane draws nothing, and "c" is maximized again
    expect(["f", "b", "c", "a"].map(id => ws.sessionVisible(id))).toEqual([false, false, true, false])
  })
  test("a conversation in a pane the terminal has no room left for does not count as in front of the person", () => {
    const { ws } = make()
    ws.setContent(ws.focused!.id, session("left"))
    ws.split("right", session("right"))
    ws.bounds = { x: 0, y: 0, w: 20, h: 10 } // the terminal shrank: the first pane keeps its 16 columns, the second has 3
    expect(place(ws.tab.root!, ws.bounds).tiles.map(t => t.rect.w)).toEqual([16, 3])
    expect(ws.sessionVisible("left")).toBe(true); expect(ws.sessionVisible("right")).toBe(false) // though "right" has the focus
    ws.toggleZoom() // maximized, the focused pane has the whole area
    expect(ws.sessionVisible("right")).toBe(true); expect(ws.sessionVisible("left")).toBe(false)
    // a stack needs a row for each pane behind the front one: with fewer, the front pane has no room to be read
    const stack = make().ws
    stack.setContent(stack.focused!.id, session("s1")); stack.split("stack", session("s2")); stack.split("stack", session("s3"))
    stack.bounds = { x: 0, y: 0, w: 40, h: MIN_H + 2 }; expect(stack.sessionVisible("s3")).toBe(true)
    stack.bounds = { x: 0, y: 0, w: 40, h: MIN_H + 1 }; expect(stack.sessionVisible("s3")).toBe(false)
  })
  test("numbers that are not whole or not finite move tabs, focus and floating panes by nothing unexpected", () => {
    const { ws } = make()
    const first = ws.tab.id
    const second = ws.newTab("/work/b").id, third = ws.newTab("/work/c").id
    ws.cycleTab(-7); expect(ws.state.active).toBe(second) // seven back from the third of three
    ws.cycleTab(1.9); expect(ws.state.active).toBe(third)
    for (const n of [NaN, Infinity, -Infinity]) { ws.cycleTab(n); expect(ws.state.active).toBe(third) }
    ws.moveTab(third, -1.5); expect(ws.state.tabs.map(t => t.id)).toEqual([first, third, second])
    for (const n of [NaN, Infinity, 0.5]) { const state = ws.state; ws.moveTab(third, n); expect(ws.state).toBe(state) }
    ws.moveTabTo(third, NaN); ws.moveTabTo(third, 0.9); expect(ws.state.tabs.map(t => t.id)).toEqual([third, first, second])
    const a = ws.focused!, b = ws.split("right") as Pane
    ws.split("down")
    ws.focusNext(-100); expect(ws.focused!.id).toBe(b.id) // a hundred back from the third of three
    ws.focusNext(NaN); expect(ws.focused!.id).toBe(b.id)
    ws.focusNext(-1.5); expect(ws.focused!.id).toBe(a.id)
    const f = ws.float(), was = ws.tab.floating[0]!
    ws.moveFloating(f.id, NaN, -5, Infinity)
    expect(ws.tab.floating[0]).toEqual({ ...was, y: 0 })
    const ratios = () => JSON.stringify(ws.tab.root).match(/"ratio":[^,]+/g)
    const before = ratios()
    ws.focus(a.id); ws.resize("right", NaN); ws.setRatio((ws.tab.root as any).id, NaN); ws.setRatio((ws.tab.root as any).id, Infinity)
    expect(ratios()).toEqual(before)
  })
})

describe("saved layouts", () => {
  const session = (id: string) => ({ type: "session" as const, sessionId: id })
  const saved = (id: string, content: unknown = { type: "new" }) => ({ id, content })
  const leafOf = (id: string, content?: unknown) => ({ type: "pane", pane: saved(id, content) })
  const tabOf = (root: unknown, more: Record<string, unknown> = {}) => ({ id: "t1", name: "app", cwd: "/work/app", root, floating: [], floatingVisible: true, focus: "a", zoomed: false, ...more })
  /** A workspace started over a store that holds `value` as its saved layout. */
  const over = (value: unknown, restore = true) => { const store = new Store(join(tempDir(), "w.db")); store.set("workspace", value); return new Workspace(store, new Bus(), "/work/app", restore) }
  const usable = (ws: Workspace) => {
    expect(ws.state.tabs.length).toBeGreaterThan(0)
    expect(ws.state.tabs.map(t => t.id)).toContain(ws.state.active)
    for (const t of ws.state.tabs) {
      const all = ws.allPanes(t)
      expect(all.map(p => p.id)).toContain(t.focus)
      expect(new Set(all.map(p => p.id)).size).toBe(all.length)
      for (const p of all) expect(["session", "new", "logs", "file", "diff", "activity"]).toContain(p.content.type)
      if (t.root) for (const tile of place(t.root, B).tiles) expect(Object.values(tile.rect).every(Number.isFinite)).toBe(true)
      for (const f of t.floating) expect([f.x, f.y, f.w, f.h].every(Number.isFinite)).toBe(true)
      expect(t.floatingVisible || !t.floating.some(f => f.pane.id === t.focus)).toBe(true)
    }
    // and it goes on working
    ws.bounds = B
    expect("id" in ws.splitAuto()).toBe(true)
    ws.focusNext(); ws.equalize(); ws.closePane(); ws.save()
  }
  const split = (a: unknown, b: unknown, more: Record<string, unknown> = {}) => ({ type: "split", id: "s1", axis: "x", ratio: 0.5, a, b, ...more })
  let deep: unknown = leafOf("bottom")
  for (let i = 0; i < 20_000; i++) deep = { type: "split", id: `s${i}`, axis: "x", ratio: 0.5, a: leafOf(`p${i}`), b: deep }
  const damaged: Array<[string, unknown]> = [
    ["tabs that are text", { tabs: "x", active: "t1" }],
    ["tabs that are no tabs", { tabs: [null, 5, "x", [], {}], active: "t1" }],
    ["no tabs at all", {}],
    ["a number", 42],
    ["text", "layout"],
    ["a list", [tabOf(leafOf("a"))]],
    ["a pane without content", { tabs: [tabOf({ type: "pane", pane: { id: "a" } })], active: "t1" }],
    ["a kind of pane this version does not know", { tabs: [tabOf(leafOf("a", { type: "hologram", depth: 3 }))], active: "t1" }],
    ["a split without a ratio", { tabs: [tabOf({ type: "split", id: "s1", axis: "x", a: leafOf("a"), b: leafOf("b") })], active: "t1" }],
    ["a split whose ratio is text", { tabs: [tabOf(split(leafOf("a"), leafOf("b"), { ratio: "half" }))], active: "t1" }],
    ["a split with one side", { tabs: [tabOf({ type: "split", id: "s1", axis: "x", ratio: 0.5, a: leafOf("a") })], active: "t1" }],
    ["a split with no side", { tabs: [tabOf({ type: "split", id: "s1", axis: "x", ratio: 0.5 }), tabOf(leafOf("b"), { id: "t2", focus: "b" })], active: "t1" }],
    ["a node of an unknown kind", { tabs: [tabOf({ type: "grid", cells: [] }, { floating: [{ pane: saved("f"), x: 1, y: 1, w: 40, h: 10 }], focus: "f" })], active: "t1" }],
    ["a stack whose front does not exist", { tabs: [tabOf({ type: "stack", panes: [saved("a"), saved("b")], active: 7 })], active: "t1" }],
    ["a stack of one", { tabs: [tabOf({ type: "stack", panes: [saved("a"), null], active: 1 })], active: "t1" }],
    ["the same pane twice", { tabs: [tabOf(split(leafOf("a"), leafOf("a"))), tabOf(leafOf("a"), { id: "t2" })], active: "t2" }],
    ["the same tab twice", { tabs: [tabOf(leafOf("a")), tabOf(leafOf("b"), { focus: "b" })], active: "t1" }],
    ["floating panes that are no floating panes", { tabs: [tabOf(leafOf("a"), { floating: [null, 3, { pane: saved("f"), x: "left", y: null, w: {}, h: [] }, { x: 1, y: 1, w: 40, h: 10 }] })], active: "t1" }],
    ["floating that is text", { tabs: [tabOf(leafOf("a"), { floating: "none" })], active: "t1" }],
    ["a focus and a selected tab that do not exist", { tabs: [tabOf(split(leafOf("a"), leafOf("b")), { focus: "gone" })], active: "gone" }],
    ["the focus on a floating pane that is hidden", { tabs: [tabOf(leafOf("a"), { floating: [{ pane: saved("f"), x: 1, y: 1, w: 40, h: 10 }], floatingVisible: false, focus: "f" })], active: "t1" }],
    ["only floating panes, and those hidden", { tabs: [tabOf(null, { floating: [{ pane: saved("f"), x: 1, y: 1, w: 40, h: 10 }], floatingVisible: false, focus: "f" })], active: "t1" }],
    ["a tab without a name, a directory or an id", { tabs: [{ root: leafOf("a") }], active: 7 }],
    ["flags that are text", { tabs: [tabOf(split(leafOf("a"), leafOf("b")), { zoomed: "yes", floatingVisible: "no", lastTile: 9 })], active: "t1", closed: "junk" }],
    ["a tree nested twenty thousand deep", { tabs: [tabOf(deep, { focus: "bottom" })], active: "t1" }],
  ]
  for (const [what, value] of damaged) test(`${what} never stops a launch, restored or kept aside`, () => {
    usable(over(value))
    const fresh = over(value, false)
    expect(fresh.restored).toBe(false); expect(fresh.allPanes()).toHaveLength(1)
    if (fresh.previous) { expect(fresh.restorePrevious()).toBe(true); usable(fresh) } else { expect(fresh.restorePrevious()).toBe(false); usable(fresh) }
  })
  test("what can be read of a damaged layout is kept, the rest is repaired or left out", () => {
    // a pane that cannot be shown is a fresh pane in the same place; a terminal is one too, as before
    const kinds = over({ tabs: [tabOf(split(leafOf("a", { type: "hologram" }), split(leafOf("b", session("s1")), leafOf("c", { type: "terminal", termId: "t9" }), { id: "s2" })))], active: "t1" })
    expect(kinds.restored).toBe(true); expect(kinds.allPanes()).toEqual([{ id: "a", content: { type: "new" } }, { id: "b", content: session("s1") }, { id: "c", content: { type: "new" } }])
    // a split without a ratio is a half, and its panes are laid out in whole cells
    const half = over({ tabs: [tabOf({ type: "split", id: "s1", axis: "x", a: leafOf("a"), b: leafOf("b") })], active: "t1" })
    expect(place(half.tab.root!, B).tiles.map(t => t.rect)).toEqual([{ x: 0, y: 0, w: 60, h: 40 }, { x: 61, y: 0, w: 59, h: 40 }])
    // the second copy of a pane is left out, and a tab that keeps no pane is left out with it
    const twice = over({ tabs: [tabOf(split(leafOf("a"), leafOf("a"))), tabOf(leafOf("a"), { id: "t2" })], active: "t2" })
    expect(twice.state.tabs.map(t => t.id)).toEqual(["t1"]); expect(twice.state.active).toBe("t1"); expect(twice.tab.root).toEqual(leaf({ id: "a", content: { type: "new" } }))
    // two tabs with one id: the second gets an id of its own, so each can be selected and closed
    const tabs = over({ tabs: [tabOf(leafOf("a")), tabOf(leafOf("b"), { focus: "b" })], active: "t1" })
    expect(tabs.state.tabs).toHaveLength(2); expect(tabs.state.tabs[1]!.id).not.toBe("t1")
    // a focus that names no pane goes to the first one, a hidden floating pane does not hold it, floating panes that are all a tab has are shown
    expect(over({ tabs: [tabOf(split(leafOf("a"), leafOf("b")), { focus: "gone" })], active: "gone" }).tab.focus).toBe("a")
    const hidden = over({ tabs: [tabOf(split(leafOf("a"), leafOf("b")), { floating: [{ pane: saved("f"), x: 1, y: 1, w: 40, h: 10 }], floatingVisible: false, focus: "f", lastTile: "b" })], active: "t1" })
    expect(hidden.tab.focus).toBe("b"); expect(hidden.tab.floatingVisible).toBe(false)
    const floats = over({ tabs: [tabOf(null, { floating: [{ pane: saved("f"), x: "left", y: 2, w: 40, h: null }], floatingVisible: false, focus: "f" })], active: "t1" })
    expect(floats.tab.floatingVisible).toBe(true); expect(floats.tab.floating).toEqual([{ pane: { id: "f", content: { type: "new" } }, x: 1, y: 2, w: 40, h: 10 }])
    // a tab that lost its name and directory gets the ones a new tab would have
    const bare = over({ tabs: [{ root: leafOf("a") }], active: 7 })
    expect(bare.tab.cwd).toBe("/work/app"); expect(bare.tab.name).toBe("app"); expect(typeof bare.tab.id).toBe("string"); expect(bare.state.active).toBe(bare.tab.id)
    // nothing that can be read: a fresh start, with nothing kept aside
    const none = over({ tabs: "x" })
    expect(none.restored).toBe(false); expect(none.previous).toBeUndefined(); expect(none.allPanes()).toHaveLength(1)
  })
  test("a change made just before the database is closed is not written after it, and throws nothing from its timer", async () => {
    const dir = tempDir(), store = new Store(join(dir, "w.db")), ws = new Workspace(store, new Bus(), "/work/app")
    ws.setContent(ws.focused!.id, session("s1")); ws.save() // what the way out writes
    ws.split("right", { type: "logs" }) // and a change after it, as a turn that ends while the program closes makes
    store.close()
    await new Promise(r => setTimeout(r, 450)) // past the delayed save: an error thrown there would fail this test
    const again = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/elsewhere")
    expect(again.allPanes().map(p => p.content)).toEqual([session("s1")]) // what was saved on the way out is what comes back
  })
  test("a layout that was saved in good order comes back exactly as it was", () => {
    const dir = tempDir(), ws = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/work/app")
    ws.setContent(ws.focused!.id, session("s1"))
    const b = ws.split("right", { type: "new", draft: "half a thought", target: { provider: "sim", model: "m1" } }) as Pane
    ws.split("stack", { type: "file", path: "/work/app/a.ts" }); ws.split("down", { type: "logs" }); ws.equalize()
    ws.setRatio((ws.tab.root as any).id, 0.3)
    ws.float({ type: "activity", runId: "r1" }); ws.moveFloating(ws.tab.focus, 3, 4, 50, 12)
    ws.focus(b.id); ws.toggleFloatingLayer(); ws.toggleZoom()
    ws.newTab("/work/other", "second", { type: "diff", cwd: "/work/other" })
    ws.save()
    const again = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/elsewhere")
    expect(again.state).toEqual(JSON.parse(JSON.stringify({ ...ws.state, closed: [] })))
  })
  test("a saved layout that does not fit this terminal opens with its focused pane maximized, and nothing is lost", () => {
    const dir = tempDir(), ws = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/work/app")
    ws.bounds = { x: 0, y: 0, w: 200, h: 50 } // arranged in a large terminal
    for (let i = 0; i < 7; i++) ws.split("right") // eight panes side by side: 135 columns
    const focus = ws.tab.focus
    ws.newTab("/work/other"); ws.split("right"); ws.switchTab(ws.state.tabs[0]!.id)
    ws.save()
    const again = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/work/app")
    const tab = again.tab // what the view has in hand when it tells the size, in the middle of drawing
    expect(tab.zoomed).toBe(false)
    again.bounds = { x: 0, y: 0, w: 120, h: 34 }
    expect(tab.zoomed).toBe(true); expect(tab.focus).toBe(focus) // the frame being drawn is the repaired one
    expect(again.tab).toBe(tab); expect(again.allPanes()).toHaveLength(8)
    expect(again.state.tabs[1]!.zoomed).toBe(false) // the tab that fits is as it was
    again.toggleZoom() // one command away: the panes as they were arranged
    expect(panesOf(again.tab.root).map(p => p.id)).toEqual(panesOf(ws.state.tabs[0]!.root).map(p => p.id))
    // un-maximized they are squeezed into the 120 columns: seven keep their minimum, the last has the one column that is left
    expect(place(again.tab.root!, again.bounds).tiles.map(t => t.rect.w)).toEqual([16, 16, 16, 16, 16, 16, 16, 1])
    // the same layout in a terminal it fits is left alone
    const large = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/work/app")
    large.bounds = { x: 0, y: 0, w: 200, h: 50 }
    expect(large.tab.zoomed).toBe(false)
    again.save()
  })
  test("a floating pane does not keep a layout that does not fit from being maximized, and the previous layout is fitted too", () => {
    const dir = tempDir(), ws = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/work/app")
    ws.bounds = { x: 0, y: 0, w: 200, h: 50 }
    for (let i = 0; i < 7; i++) ws.split("right")
    const tile = ws.tab.focus
    ws.float() // the focus is on the floating pane: only a focused tile is maximized
    ws.save()
    const again = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/work/app")
    again.bounds = { x: 0, y: 0, w: 120, h: 34 }
    expect(again.tab.zoomed).toBe(true); expect(again.tab.focus).toBe(tile); expect(again.tab.floating).toHaveLength(1)
    // started fresh, the layout of last time is kept aside; brought back, it meets the size that is known by then
    const fresh = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/work/app", false)
    fresh.bounds = { x: 0, y: 0, w: 120, h: 34 }
    expect(fresh.restorePrevious()).toBe(true)
    expect(fresh.tab.zoomed).toBe(true); expect(fresh.tab.focus).toBe(tile); expect(fresh.allPanes()).toHaveLength(9)
    again.save(); fresh.save()
  })
  test("bringing back the previous layout keeps the tabs of this launch within reach", () => {
    const dir = tempDir(), ws = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/work/app")
    ws.setContent(ws.focused!.id, session("old")); ws.save()
    const fresh = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/work/app", false)
    fresh.setContent(fresh.focused!.id, session("today"))
    fresh.newTab("/work/other") // a blank tab: nothing to bring back
    fresh.newTab("/work/third", "third", session("later"))
    expect(fresh.restorePrevious()).toBe(true)
    expect(fresh.state.tabs.map(t => fresh.sessionsIn(t))).toEqual([["old"]])
    expect(fresh.state.closed.map(t => fresh.sessionsIn(t))).toEqual([["later"], ["today"]]) // the tab that was in front first
    expect(fresh.reopenTab()).toBe(true); expect(fresh.sessionsIn(fresh.tab)).toEqual(["later"])
    fresh.save()
  })
})

describe("the mode of a tab: General or Laboratory", () => {
  test("a tab starts in the mode Rogue Scientist was given, a new one can be made in the other, and switching keeps its panes", () => {
    const dir = tempDir()
    const ws = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/work/app", true, "general")
    expect(ws.spaceOf()).toBe("general")
    const first = ws.tab
    const panes = panesOf(first.root).map(p => p.id)
    ws.setSpace(first.id, "laboratory")
    expect(ws.spaceOf()).toBe("laboratory"); expect(panesOf(ws.tab.root).map(p => p.id)).toEqual(panes) // nothing was closed or replaced
    ws.newTab("/work/other", "notes", undefined, "general")
    expect(ws.spaceOf()).toBe("general"); expect(ws.state.tabs.map(t => ws.spaceOf(t))).toEqual(["laboratory", "general"]) // two tabs, two modes
  })
  test("the mode of each tab is there again after Rogue Scientist is closed and opened", () => {
    const dir = tempDir()
    const ws = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/work/app", true, "laboratory")
    expect(ws.spaceOf()).toBe("laboratory")
    ws.newTab("/work/other", "notes", undefined, "general")
    ws.save()
    const again = new Workspace(new Store(join(dir, "w.db")), new Bus(), "/elsewhere")
    expect(again.state.tabs.map(t => again.spaceOf(t))).toEqual(["laboratory", "general"])
  })
})

describe("a group of panes shares its room by weight", () => {
  const pane = (id: string): Pane => ({ id, content: { type: "compute" } })
  const column = () => { let root: Node = leaf(pane("a")); for (const [at, id] of [["a", "b"], ["b", "c"], ["c", "d"]] as const) root = splitPane(root, at, pane(id), "down"); return root }
  const heights = (root: Node) => Object.fromEntries(place(root, { x: 0, y: 0, w: 70, h: 55 }).tiles.map(t => [t.panes[0]!.id, t.rect.h]))
  test("one pane takes a few rows and the others share the rest alike", () => {
    const h = heights(weighOut(column(), { a: 1, b: 1, c: 1, d: 0.3 }))
    expect(h.d).toBeGreaterThanOrEqual(4); expect(h.d).toBeLessThanOrEqual(6)
    expect(Math.max(h.a!, h.b!, h.c!) - Math.min(h.a!, h.b!, h.c!)).toBeLessThanOrEqual(1)
    expect(h.a).toBeGreaterThanOrEqual(15)
  })
  test("with another pane among them nothing changes, and neither does a split outside the group", () => {
    const root = column()
    expect(weighOut(root, { a: 1, b: 1, d: 0.3 })).toBe(root)
    const beside = splitPane(root, "a", pane("z"), "right"), before = place(beside, { x: 0, y: 0, w: 70, h: 55 }).tiles.find(t => t.panes[0]!.id === "z")!.rect
    const out = weighOut(beside, { b: 1, c: 1, d: 0.3 })
    expect(place(out, { x: 0, y: 0, w: 70, h: 55 }).tiles.find(t => t.panes[0]!.id === "z")!.rect).toEqual(before)
    expect(heights(out).d).toBeLessThan(heights(beside).d!)
  })
})

describe("the edges a divider is dragged by", () => {
  const bounds = { x: 0, y: 0, w: 100, h: 40 }
  test("between columns, the frame edge at each framed side is taken with the gap", () => {
    const d = { id: "a", axis: "x" as const, bar: { x: 40, y: 0, w: 1, h: 40 }, bounds, min: 16, max: 83 }
    expect(gripOf(d, true, true)).toEqual({ x: 39, y: 0, w: 3, h: 40 })
    expect(gripOf(d, true, false)).toEqual({ x: 39, y: 0, w: 2, h: 40 })
    expect(gripOf(d, false, false)).toEqual(d.bar)
  })
  test("between rows, the bottom edge above is taken, never the title row below", () => {
    const d = { id: "b", axis: "y" as const, bar: { x: 0, y: 14, w: 100, h: 1 }, bounds, min: 4, max: 35 }
    expect(gripOf(d, true, true)).toEqual({ x: 0, y: 13, w: 100, h: 2 })
    expect(gripOf(d, false, true)).toEqual(d.bar)
  })
  test("never outside the bounds of the split", () => {
    const d = { id: "c", axis: "x" as const, bar: { x: 0, y: 0, w: 1, h: 10 }, bounds: { x: 0, y: 0, w: 1, h: 10 }, min: 0, max: 0 }
    expect(gripOf(d, true, true)).toEqual({ x: 0, y: 0, w: 1, h: 10 })
  })
})
