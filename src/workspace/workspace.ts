/**
 * Tabs, panes and focus. Serializable state plus the operations on it.
 * Holds no agent state: panes point at sessions by id, nothing more.
 */
import type { Bus } from "../core/bus"
import type { Space, Target } from "../core/types"
import { uid } from "../core/types"
import { StoreError, type Store } from "../store/db"
import { tooShort } from "../board/seen"
import {
  activateInStack, cramped, equalize, evenOut, weighOut, findPane, firstPane, isRecord, leaf, MIN_H, neighbor, panesOf, place, readFloating, readNode, removePane, resizeToward, setRatio, shareBefore, shownPanes, splitPane, swapPanes, updatePane,
  type Dir, type Floating, type Node, type Pane, type PaneContent, type Rect,
} from "./layout"

export interface Tab {
  id: string
  name: string
  cwd: string
  root: Node | null
  floating: Floating[]
  floatingVisible: boolean
  focus: string
  zoomed: boolean
  /** The tiled pane that last had the focus: where the focus goes back to when the floating panes close or are hidden. */
  lastTile?: string
  /** The mode this tab works in. Not set: general. */
  space?: Space
}
export interface WorkspaceState { tabs: Tab[]; active: string; closed: Tab[] }
/** A command that was not carried out. `refused` says why, in words that can be shown to the person as they are. */
export interface Refusal { refused: string }

const newPane = (content: PaneContent = { type: "new" }): Pane => ({ id: uid("p"), content })
/** The least room a pane needs to be worth opening next to others: below this, new panes are stacked instead. */
const READABLE_W = 40, READABLE_H = 9
/**
 * The fewest rows a board pane needs, its title row included, for a chart on it to be read. src/board/seen.ts says
 * when a pane is too short for that; this is the first height it does not say so of.
 */
export const BOARD_ROWS = (() => { let rows = MIN_H; while (tooShort({ rows, pictures: [{ panel: 1, rows }] })) rows++; return rows + 1 })()
const noRoom = (what: string): Refusal => ({ refused: `No room ${what}. Close a pane or make the terminal larger.` })
/** A number of steps as a command gets it: whole, and none at all when it is not a finite number. */
const steps = (n: number) => (Number.isFinite(n) ? Math.trunc(n) : 0)
const wrap = (i: number, n: number) => ((i % n) + n) % n

export class Workspace {
  state: WorkspaceState
  private area: Rect = { x: 0, y: 0, w: 120, h: 30 }
  /** True once the view has told the size of the tiled area; until then `area` is a guess. */
  private sized = false
  /** True while the tabs on screen came from a saved layout that has not met the size of this terminal yet. */
  private unsettled = false
  private saveTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private store: Store, private bus: Bus, private defaultCwd: string, restore = true, space: Space = "general") {
    this.defaultSpace = space
    const last = this.sanitize(store.get<unknown>("workspace", null))
    if (last && restore) { this.state = last; this.restored = true; this.unsettled = true }
    else {
      // start clean; last time's layout is kept aside so it can be brought back on request
      this.state = this.fresh()
      this.pristine = this.state.tabs[0]!.focus
      this.previous = last
    }
  }
  restored = false
  /** Last session's layout, when this launch started fresh instead of restoring it. */
  previous?: WorkspaceState
  private pristine?: string
  /**
   * Last known size of the tiled area: directional focus and the room for one more pane are judged by real geometry.
   * The view tells it on every frame, which is also when a restored layout meets the terminal it is shown in.
   */
  get bounds(): Rect { return this.area }
  set bounds(area: Rect) {
    this.area = area
    this.sized = true
    if (!this.unsettled) return
    this.unsettled = false
    // The view tells the size while it draws, holding the tab it read a moment before. That very object is repaired,
    // so the frame being drawn is already the repaired one. Everything else hears of it right after: not now,
    // because a notification from inside a frame would restart the drawing it comes from.
    let changed = false
    for (const t of this.state.tabs) { const next = this.settled(t); if (next !== t) { Object.assign(t, next); changed = true } }
    if (!changed) return
    this.bus.emitSoon("workspace")
    this.saveSoon()
  }
  /** True while nothing has been done since a fresh start: saving now would only erase the kept layout. */
  private untouched() {
    const t = this.state.tabs
    return !!this.previous && t.length === 1 && !t[0]!.floating.length && panesOf(t[0]!.root).length === 1 && panesOf(t[0]!.root)[0]!.id === this.pristine && panesOf(t[0]!.root)[0]!.content.type === "new"
  }
  restorePrevious(): boolean {
    if (!this.previous) return false
    const last = this.previous
    this.previous = undefined
    // the tabs of this launch stay within reach of "reopen closed tab", the one in front first; a tab of fresh panes has nothing to bring back
    const mine = this.state.tabs.filter(t => this.allPanes(t).some(p => p.content.type !== "new" || p.content.draft))
    const closed = [...mine.filter(t => t.id === this.state.active), ...mine.filter(t => t.id !== this.state.active), ...this.state.closed].slice(0, 10)
    // with the size of the terminal known the layout is fitted to it now, otherwise when the view first tells the size
    this.unsettled = !this.sized
    this.commit({ ...last, tabs: this.sized ? last.tabs.map(t => this.settled(t)) : last.tabs, closed })
    return true
  }
  private fresh(): WorkspaceState {
    const tab = this.makeTab(this.defaultCwd)
    return { tabs: [tab], active: tab.id, closed: [] }
  }
  /**
   * A saved layout, read without trusting it: each part that cannot be understood is repaired or left out, and
   * nothing in it can stop a launch. Undefined when no tab with a pane is left.
   */
  private sanitize(saved: unknown): WorkspaceState | undefined {
    try {
      if (!isRecord(saved) || !Array.isArray(saved.tabs)) return undefined
      const seen = { panes: new Set<string>(), splits: new Set<string>() }, ids = new Set<string>()
      const tabs = saved.tabs.flatMap((t: unknown): Tab[] => {
        if (!isRecord(t)) return []
        const root = readNode(t.root, seen)
        const floating = (Array.isArray(t.floating) ? t.floating : []).flatMap(f => readFloating(f, seen) ?? [])
        const tiled = panesOf(root), all = [...tiled, ...floating.map(f => f.pane)]
        if (!all.length) return []
        const id = typeof t.id === "string" && t.id && !ids.has(t.id) ? t.id : uid("t")
        ids.add(id)
        const cwd = typeof t.cwd === "string" ? t.cwd : this.defaultCwd
        const lastTile = tiled.find(p => p.id === t.lastTile)?.id
        // the focus is on a pane that is drawn: floating panes that are all a tab has are in view, and hidden ones do not hold the focus
        const floatingVisible = t.floatingVisible !== false || !tiled.length
        const wanted = all.find(p => p.id === t.focus) ?? all[0]!
        const focus = floatingVisible || tiled.includes(wanted) ? wanted.id : lastTile ?? tiled[0]!.id
        return [{ id, name: typeof t.name === "string" ? t.name : defaultName(cwd), cwd, root, floating, floatingVisible, focus, zoomed: t.zoomed === true, ...(lastTile ? { lastTile } : {}), ...(t.space === "laboratory" ? { space: "laboratory" as const } : {}) }]
      })
      if (!tabs.length) return undefined
      return { tabs, active: tabs.find(t => t.id === saved.active)?.id ?? tabs[0]!.id, closed: [] }
    } catch { return undefined } // whatever else is wrong with it, a saved layout is not worth failing to start for
  }
  /**
   * A tab of a saved layout as it is shown in this terminal. When its panes cannot all have their minimum size here,
   * it opens with its focused pane maximized: nothing is rearranged or closed, and the other panes are one command away.
   */
  private settled(t: Tab): Tab {
    if (!t.root || t.root.type === "pane" || !cramped(t.root, this.area).length) return t
    // only a tile can be maximized, so the focus has to be on one
    const focus = findPane(t.root, t.focus) ? t.focus : t.lastTile ?? firstPane(t.root)!.id
    return t.zoomed && focus === t.focus ? t : { ...t, zoomed: true, focus, lastTile: focus, root: activateInStack(t.root, focus) }
  }
  /** The mode a tab made from now on starts in: the one set in the config, until a tab is made in another on purpose. */
  defaultSpace: Space = "general"
  private makeTab(cwd: string, name?: string, content?: PaneContent, space: Space = this.defaultSpace): Tab {
    const pane = newPane(content)
    return { id: uid("t"), name: name ?? defaultName(cwd), cwd, root: leaf(pane), floating: [], floatingVisible: true, focus: pane.id, zoomed: false, ...(space === "laboratory" ? { space } : {}) }
  }
  /** The mode of a tab. Nothing in the tab is closed, stopped or moved by a change of mode. */
  spaceOf(tab: Tab = this.tab): Space { return tab.space ?? "general" }
  setSpace(id: string, space: Space) { this.editTab(id, ({ space: _was, ...t }) => (space === "laboratory" ? { ...t, space } : t)) }

  private commit(next: WorkspaceState) {
    this.state = next
    this.bus.emit("workspace")
    this.saveSoon()
  }
  // A layout that cannot be written now (a database that is read-only or full) is written with the next change or on
  // the way out, where it is said if it still fails. Thrown from a timer it would only be an error nobody asked about.
  // The same for a change made while the program is closing: once the database is closed there is nowhere to write it.
  private saveSoon() {
    clearTimeout(this.saveTimer)
    this.saveTimer = setTimeout(() => {
      if (this.store.closed) return
      try { this.save() } catch (err) { if (!(err instanceof StoreError)) throw err }
    }, 300)
  }
  save() { clearTimeout(this.saveTimer); if (this.untouched()) return; this.store.set("workspace", { ...this.state, closed: [] }) }
  private editTab(id: string, edit: (tab: Tab) => Tab) {
    this.commit({ ...this.state, tabs: this.state.tabs.map(t => {
      if (t.id !== id) return t
      let next = edit(t)
      // a command that moves the focus into a stack brings that pane to the front, as focusing it by hand does
      if (next.focus !== t.focus && next.root) next = { ...next, root: activateInStack(next.root, next.focus) }
      // the tile that has the focus, or had it before a floating pane took it
      const tile = [next.focus, t.focus, next.lastTile].find(p => p && findPane(next.root, p))
      return tile === next.lastTile ? next : { ...next, lastTile: tile }
    }) })
  }

  // ── queries ─────────────────────────────────────────────────────────────
  get tab(): Tab { return this.state.tabs.find(t => t.id === this.state.active) ?? this.state.tabs[0]! }
  allPanes(tab: Tab = this.tab): Pane[] { return [...panesOf(tab.root), ...tab.floating.map(f => f.pane)] }
  pane(id: string, tab: Tab = this.tab): Pane | undefined { return this.allPanes(tab).find(p => p.id === id) }
  get focused(): Pane | undefined { return this.pane(this.tab.focus) ?? this.allPanes()[0] }
  isFloating(id: string, tab: Tab = this.tab) { return tab.floating.some(f => f.pane.id === id) }
  /**
   * Is this session in front of the user right now? Only a pane that is drawn in full, with at least its minimum
   * size, counts: not a floating pane while the floating panes are hidden, not a pane behind another in its stack
   * (a title row), and not a tile the terminal has no room left for. Lab announces in the inbox what ends out of
   * sight, so a yes here has to mean the person can read it.
   */
  sessionVisible(sessionId: string): boolean {
    const tab = this.tab
    const shows = (p: Pane) => p.content.type === "session" && p.content.sessionId === sessionId
    if (tab.floatingVisible && tab.floating.some(f => shows(f.pane))) return true
    // a maximized tab draws its focused tile alone, in the whole area; while a floating pane has the focus the view draws every tile
    const tile = tab.zoomed ? findPane(tab.root, tab.focus) : undefined
    const drawn = tile ? leaf(tile) : tab.root
    const fronts = shownPanes(drawn, tab.focus).filter(shows)
    if (!drawn || !fronts.length) return false
    const tight = cramped(drawn, this.area)
    return fronts.some(p => !tight.some(q => q.id === p.id))
  }
  /** Where a session is shown, if anywhere. */
  locate(sessionId: string): { tab: Tab; pane: Pane } | undefined {
    for (const tab of this.state.tabs) for (const pane of this.allPanes(tab)) if (pane.content.type === "session" && pane.content.sessionId === sessionId) return { tab, pane }
    return undefined
  }
  sessionsIn(tab: Tab): string[] { return this.allPanes(tab).flatMap(p => (p.content.type === "session" ? [p.content.sessionId] : [])) }
  /** May the tiles of `tab` become `next`? Only when that leaves no pane under its minimum size that is not under it already. */
  private roomFor(tab: Tab, next: Node): boolean {
    const tight = new Set(tab.root ? cramped(tab.root, this.area).map(p => p.id) : [])
    return cramped(next, this.area).every(p => tight.has(p.id))
  }

  // ── tabs ────────────────────────────────────────────────────────────────
  newTab(cwd = this.tab.cwd, name?: string, content?: PaneContent, space?: Space): Tab {
    const tab = this.makeTab(cwd, name ?? this.uniqueName(defaultName(cwd)), content, space)
    this.commit({ ...this.state, tabs: [...this.state.tabs, tab], active: tab.id })
    return tab
  }
  private uniqueName(base: string): string {
    const names = new Set(this.state.tabs.map(t => t.name))
    if (!names.has(base)) return base
    for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`
  }
  switchTab(id: string) { if (id !== this.state.active && this.state.tabs.some(t => t.id === id)) this.commit({ ...this.state, active: id }) }
  switchTabIndex(i: number) { const t = this.state.tabs[i]; if (t) this.switchTab(t.id) }
  cycleTab(delta: number) {
    const tabs = this.state.tabs
    this.switchTab(tabs[wrap(tabs.findIndex(t => t.id === this.state.active) + steps(delta), tabs.length)]!.id)
  }
  renameTab(id: string, name: string) { if (name.trim()) this.editTab(id, t => ({ ...t, name: name.trim() })) }
  setTabCwd(id: string, cwd: string) { this.editTab(id, t => ({ ...t, cwd })) }
  moveTab(id: string, delta: number) {
    const tabs = [...this.state.tabs]
    const i = tabs.findIndex(t => t.id === id), j = i + steps(delta)
    if (i < 0 || j === i || j < 0 || j >= tabs.length) return
    ;[tabs[i], tabs[j]] = [tabs[j]!, tabs[i]!]
    this.commit({ ...this.state, tabs })
  }
  moveTabTo(id: string, index: number) {
    const tabs = [...this.state.tabs]
    const i = tabs.findIndex(t => t.id === id)
    if (i < 0 || index === i || !Number.isFinite(index)) return
    const [tab] = tabs.splice(i, 1)
    tabs.splice(Math.max(0, Math.min(tabs.length, Math.trunc(index))), 0, tab!)
    this.commit({ ...this.state, tabs })
  }
  closeTab(id: string) {
    const i = this.state.tabs.findIndex(t => t.id === id)
    if (i < 0) return
    const closing = this.state.tabs[i]!
    const tabs = this.state.tabs.filter(t => t.id !== id)
    const closed = [closing, ...this.state.closed].slice(0, 10)
    if (!tabs.length) { const tab = this.makeTab(closing.cwd); this.commit({ tabs: [tab], active: tab.id, closed }); return }
    this.commit({ tabs, active: this.state.active === id ? tabs[Math.max(0, i - 1)]!.id : this.state.active, closed })
  }
  reopenTab(): boolean {
    const [tab, ...rest] = this.state.closed
    if (!tab) return false
    this.commit({ tabs: [...this.state.tabs, tab], active: tab.id, closed: rest })
    return true
  }

  // ── panes ───────────────────────────────────────────────────────────────
  focus(paneId: string) {
    const tab = this.tab, floats = this.isFloating(paneId)
    if (!this.pane(paneId) || (tab.focus === paneId && (!floats || tab.floatingVisible))) return
    // focusing a floating pane brings the floating panes into view: the focus is never on a pane that is not drawn
    this.editTab(tab.id, t => ({ ...t, focus: paneId, floatingVisible: t.floatingVisible || floats }))
  }
  focusDir(dir: Dir): boolean {
    const tab = this.tab
    if (!tab.root || this.isFloating(tab.focus)) return false
    const next = neighbor(tab.root, tab.focus, dir, this.bounds)
    if (!next) return false
    this.focus(next.id)
    return true
  }
  focusNext(delta = 1) {
    const all = this.allPanes().filter(p => this.tab.floatingVisible || !this.isFloating(p.id))
    if (all.length < 2) return
    this.focus(all[wrap(all.findIndex(p => p.id === this.tab.focus) + steps(delta), all.length)]!.id)
  }
  /**
   * Open a pane beside the focused one (or the one named) and give it the focus. Refused, with the reason, when it
   * would leave a pane under its minimum size: the layout then stays exactly as it was.
   */
  split(how: "right" | "down" | "stack", content: PaneContent = { type: "new" }, targetId = this.tab.focus): Pane | Refusal {
    const tab = this.tab, pane = newPane(content)
    if (!tab.root) { this.editTab(tab.id, t => ({ ...t, root: leaf(pane), focus: pane.id })); return pane }
    const root = splitPane(tab.root, findPane(tab.root, targetId) ? targetId : firstPane(tab.root)!.id, pane, how)
    if (!this.roomFor(tab, root)) return noRoom(how === "stack" ? "to stack a pane here" : how === "right" ? "for a pane to the right" : "for a pane below")
    this.editTab(tab.id, t => ({ ...t, root, focus: pane.id, zoomed: false }))
    return pane
  }
  /**
   * The tiles of `tab` with `pane` opened beside another one; `even` names panes that then share their room equally
   * with it. `share`, for a pane opened alone, is the part of the room the pane it was opened beside keeps.
   */
  private grown(tab: Tab, how: "right" | "down" | "stack", pane: Pane, besideId: string, even: string[] = [], share?: number): Node {
    if (!tab.root) return leaf(pane)
    // a floating pane has no neighbours to split: the new pane joins the tiles behind it
    const tiled = panesOf(tab.root)
    const root = splitPane(tab.root, tiled.some(p => p.id === besideId) ? besideId : tiled[tiled.length - 1]!.id, pane, how)
    if (how === "stack") return root
    if (even.length) return evenOut(root, [...even, pane.id])
    return share === undefined ? root : shareBefore(root, pane.id, share)
  }
  /**
   * Open a pane beside another one, in whichever tab holds it, and leave the focus where it is.
   * This is how Rogue Scientist opens panes on its own: the person keeps typing where they were.
   * `even` names panes (the new one is added) that should share their room equally afterwards.
   * The pane goes where it is told: whether there is room is for the caller to judge, as adopt() does.
   */
  attach(how: "right" | "down" | "stack", content: PaneContent, besideId: string, even: string[] = [], share?: number): Pane | undefined {
    const tab = this.state.tabs.find(t => this.pane(besideId, t))
    if (!tab) return undefined
    const pane = newPane(content)
    this.editTab(tab.id, t => ({ ...t, root: this.grown(t, how, pane, besideId, even, share), zoomed: t.root ? false : t.zoomed }))
    return pane
  }
  /**
   * Open one more pane for something that belongs to another pane: the helpers of a conversation, the agents of a run.
   * The first goes beside its owner (below it, when the owner is too narrow to share its width). The rest
   * share that side equally, as a column or a row. When one more would leave panes too small to read,
   * it is stacked on the last one instead. `group` names the panes already opened for this owner.
   * A board is too small to read below BOARD_ROWS: under its owner it takes those rows when the owner keeps enough
   * to be read, and is stacked on its owner when it does not.
   */
  adopt(ownerId: string, content: PaneContent, group: string[] = []): Pane | undefined {
    const tab = this.state.tabs.find(t => this.pane(ownerId, t))
    if (!tab) return undefined
    const tiles = tab.root ? place(tab.root, this.bounds).tiles : []
    const rectOf = (id: string) => tiles.find(t => t.panes.some(p => p.id === id))?.rect
    const owner = rectOf(ownerId)
    const members = owner ? group.filter(id => rectOf(id)) : []
    const last = members[members.length - 1]
    // each way of opening the pane is tried out on a copy first: the sizes that come out decide, not an estimate of them
    const probe = newPane(content)
    const tried = (how: "right" | "down", besideId: string, even?: string[], share?: number) => this.grown(tab, how, probe, besideId, even, share)
    const room = (next: Node) => !tab.root || this.roomFor(tab, next)
    const rows = (next: Node, id: string) => place(next, this.bounds).tiles.find(t => t.panes.some(p => p.id === id))?.rect.h ?? 0
    // A chart in a pane too short for it shows nothing, and only the person can make the pane taller (Experiment 015).
    // So a board pane opens where a chart can be read: beside its owner, or below it with the owner giving up rows it
    // can spare. Where both cannot stay readable, the board is stacked, and fills the tile when it is in front.
    const chartable = (next: Node) => content.type !== "board" || rows(next, probe.id) >= BOARD_ROWS
    if (!owner || !last) {
      const ways: Array<[boolean, "right" | "down"]> = !owner ? [[true, "right"], [true, "down"]]
        : [[owner.w >= 2 * READABLE_W + 21, "right"], [owner.h >= 2 * READABLE_H + 1, "down"], [owner.w >= 2 * READABLE_W + 1, "right"]]
      const how = ways.find(([wanted, how]) => wanted && room(tried(how, ownerId)))?.[1]
      if (!how || !owner || chartable(tried(how, ownerId))) return this.attach(how ?? "stack", content, ownerId)
      if (how === "down") {
        const share = (owner.h - 1 - BOARD_ROWS) / (owner.h - 1), next = tried("down", ownerId, undefined, share)
        if (share > 0 && chartable(next) && rows(next, ownerId) >= READABLE_H && room(next)) return this.attach("down", content, ownerId, [], share)
      }
      // beside its owner a board is as tall as the owner, and stacked on it two rows shorter still: there it stays
      return this.attach(how === "right" ? "right" : "stack", content, ownerId)
    }
    const first = rectOf(members[0]!)!
    const beside = first.x >= owner.x + owner.w || first.x + first.w <= owner.x
    // one more tile on the side the group grows on, shared equally: every pane of the group has to stay readable
    const how = beside ? "down" : "right", next = tried(how, last, members), theirs = new Set([...members, probe.id])
    const readable = place(next, this.bounds).tiles.every(t => !t.panes.some(p => theirs.has(p.id)) || (beside ? t.rect.h >= READABLE_H : t.rect.w >= READABLE_W))
    return readable && chartable(next) && room(next) ? this.attach(how, content, last, members) : this.attach("stack", content, last)
  }
  /**
   * Open a pane the person asked for where it can be read: to the right of the focused tile when that leaves it
   * `need.w` columns, below when that leaves it `need.h` rows, and otherwise stacked on that tile, where it is drawn
   * in front with all of the tile's room. A pane that has to be read across, such as a list of every agent at work,
   * is no use as a strip 39 columns wide. The new pane takes the focus. Refused, with the reason, only when there is
   * room for none of the three.
   */
  openReadable(content: PaneContent, need: { w: number; h: number }): Pane | Refusal {
    const tab = this.tab
    if (!tab.root) return this.split("right", content)
    const target = findPane(tab.root, tab.focus) ? tab.focus : firstPane(tab.root)!.id
    const rect = place(tab.root, this.bounds).tiles.find(t => t.panes.some(p => p.id === target))?.rect
    const ways = [...(rect && rect.w >= 2 * need.w + 1 ? ["right" as const] : []), ...(rect && rect.h >= 2 * need.h + 1 ? ["down" as const] : []), "stack" as const]
    for (const how of ways) { const opened = this.split(how, content, target); if (!("refused" in opened)) return opened }
    return noRoom("for another pane in this tab")
  }
  /**
   * Open a pane where it fits best: the split direction that keeps panes closest to a readable shape, then the
   * other one, then a stack on the focused pane. Refused, with the reason, only when there is room for none of the three.
   */
  splitAuto(content?: PaneContent): Pane | Refusal {
    const tab = this.tab
    const rect = { w: this.bounds.w, h: this.bounds.h }
    let first: "right" | "down" = "right"
    if (tab.root && !this.isFloating(tab.focus)) {
      // approximate the focused pane's size by walking the tree
      let node: Node = tab.root, w = rect.w, h = rect.h
      while (node.type === "split") {
        const inA = panesOf(node.a).some(p => p.id === tab.focus)
        const r = inA ? node.ratio : 1 - node.ratio
        if (node.axis === "x") w *= r; else h *= r
        node = inA ? node.a : node.b
      }
      first = w >= h * 2.4 ? "right" : "down"
    }
    for (const how of [first, first === "right" ? "down" : "right", "stack"] as const) { const opened = this.split(how, content); if (!("refused" in opened)) return opened }
    return noRoom("for another pane in this tab")
  }
  float(content: PaneContent = { type: "new" }): Pane {
    const pane = newPane(content)
    const n = this.tab.floating.length
    const w = Math.max(40, Math.min(100, Math.round(this.bounds.w * 0.6))), h = Math.max(10, Math.min(30, Math.round(this.bounds.h * 0.6)))
    const f: Floating = { pane, w, h, x: Math.max(1, Math.round((this.bounds.w - w) / 2) + n * 3), y: Math.max(1, Math.round((this.bounds.h - h) / 2) + n * 2) }
    this.editTab(this.tab.id, t => ({ ...t, floating: [...t.floating, f], floatingVisible: true, focus: pane.id }))
    return pane
  }
  /** Show or hide the floating panes. Refused when they are all the tab has: hiding them would leave nothing on screen. */
  toggleFloatingLayer(): Refusal | undefined {
    const tab = this.tab
    if (!tab.floating.length) { this.float(); return }
    if (tab.floatingVisible && !tab.root) return { refused: "This tab has only floating panes, so they stay in view. Open a pane or embed one of them first." }
    const visible = !tab.floatingVisible
    // shown, the one on top takes the focus; hidden, the focus goes back to the tile that had it. A focus already on the right side stays.
    this.editTab(tab.id, t => ({ ...t, floatingVisible: visible, focus: this.isFloating(t.focus, t) === visible ? t.focus : visible ? t.floating[t.floating.length - 1]!.pane.id : t.lastTile ?? firstPane(t.root)!.id }))
  }
  /**
   * Float a tiled pane, or embed a floating one back into the tiles: beside the first tile, below it or stacked on
   * it, whichever there is room for. Refused, with the reason, when there is room for none of the three.
   */
  toggleFloat(paneId = this.tab.focus): Refusal | undefined {
    const tab = this.tab
    const floating = tab.floating.find(f => f.pane.id === paneId)
    if (floating) {
      const anchor = firstPane(tab.root)
      const root = !tab.root || !anchor ? leaf(floating.pane)
        : (["right", "down", "stack"] as const).map(how => splitPane(tab.root!, anchor.id, floating.pane, how)).find(next => this.roomFor(tab, next))
      if (!root) return noRoom("to embed this pane")
      this.editTab(tab.id, t => ({ ...t, floating: t.floating.filter(f => f.pane.id !== paneId), root, focus: paneId }))
      return
    }
    const pane = findPane(tab.root, paneId)
    if (!pane || panesOf(tab.root).length < 2) return
    const w = Math.max(40, Math.round(this.bounds.w * 0.6)), h = Math.max(10, Math.round(this.bounds.h * 0.6))
    this.editTab(tab.id, t => ({ ...t, root: removePane(t.root!, paneId), zoomed: false, floatingVisible: true,
      floating: [...t.floating, { pane, w, h, x: Math.round((this.bounds.w - w) / 2), y: Math.round((this.bounds.h - h) / 2) }] }))
  }
  moveFloating(paneId: string, x: number, y: number, w?: number, h?: number) {
    // a number that is not finite leaves that side of the pane as it is
    const or = (n: number | undefined, old: number) => (n !== undefined && Number.isFinite(n) ? n : old)
    this.editTab(this.tab.id, t => ({ ...t, floating: t.floating.map(f => (f.pane.id === paneId ? { ...f, x: Math.max(0, or(x, f.x)), y: Math.max(0, or(y, f.y)), w: Math.max(24, or(w, f.w)), h: Math.max(6, or(h, f.h)) } : f)) }))
  }
  /**
   * Close a pane. The session it showed keeps running; nothing is terminated here.
   * The focus moves only when the closed pane had it, and a pane that is not in this tab closes nothing.
   */
  closePane(paneId = this.tab.focus) {
    const tab = this.tab, all = this.allPanes(tab)
    if (!all.some(p => p.id === paneId)) return
    if (all.length === 1) {
      // last pane of the tab, tiled or floating: close the tab, or put in a fresh pane rather than leaving nothing
      if (this.state.tabs.length > 1) { this.closeTab(tab.id); return }
      const pane = newPane()
      this.editTab(tab.id, t => ({ ...t, root: leaf(pane), floating: [], floatingVisible: true, focus: pane.id, zoomed: false }))
      return
    }
    const had = tab.focus === paneId
    if (this.isFloating(paneId)) {
      // the focus goes to the floating pane now on top, or back to the tile that had it before the floating panes took it
      this.editTab(tab.id, t => { const floating = t.floating.filter(f => f.pane.id !== paneId); return { ...t, floating, focus: !had ? t.focus : floating[floating.length - 1]?.pane.id ?? t.lastTile ?? firstPane(t.root)!.id } })
      return
    }
    const remaining = panesOf(tab.root).filter(p => p.id !== paneId)
    if (!remaining.length) {
      // the last tile: the floating panes are all the tab has now, so they come into view
      this.editTab(tab.id, t => ({ ...t, root: null, floatingVisible: true, zoomed: false, focus: had ? t.floating[0]!.pane.id : t.focus }))
      return
    }
    const next = neighbor(tab.root!, paneId, "left", this.bounds) ?? neighbor(tab.root!, paneId, "up", this.bounds) ?? remaining[0]!
    this.editTab(tab.id, t => ({ ...t, root: removePane(t.root!, paneId), focus: had ? next.id : t.focus, zoomed: had ? false : t.zoomed }))
  }
  setContent(paneId: string, content: PaneContent) {
    for (const tab of this.state.tabs) if (this.pane(paneId, tab)) {
      this.editTab(tab.id, t => ({ ...t, root: t.root ? updatePane(t.root, paneId, p => ({ ...p, content })) : t.root, floating: t.floating.map(f => (f.pane.id === paneId ? { ...f, pane: { ...f.pane, content } } : f)) }))
      return
    }
  }
  setTarget(paneId: string, target: Target) {
    const pane = this.pane(paneId)
    if (pane?.content.type === "new") this.setContent(paneId, { ...pane.content, target })
  }
  toggleZoom() { this.editTab(this.tab.id, t => ({ ...t, zoomed: !t.zoomed })) }
  resize(dir: Dir, step = 0.04) {
    const tab = this.tab
    const f = tab.floating.find(x => x.pane.id === tab.focus)
    if (f) { this.moveFloating(f.pane.id, f.x, f.y, f.w + (dir === "right" ? 4 : dir === "left" ? -4 : 0), f.h + (dir === "down" ? 2 : dir === "up" ? -2 : 0)); return }
    if (tab.root) this.editTab(tab.id, t => ({ ...t, root: resizeToward(t.root!, t.focus, dir, step) }))
  }
  setRatio(splitId: string, ratio: number) { this.editTab(this.tab.id, t => ({ ...t, root: t.root ? setRatio(t.root, splitId, ratio) : t.root })) }
  equalize() { this.editTab(this.tab.id, t => ({ ...t, root: t.root ? equalize(t.root) : t.root })) }
  /**
   * Share the room of a group of neighbouring panes by weight, in whichever tab holds them (weighOut). Says whether
   * the panes formed a group that could be shared out: with another pane among them nothing changes.
   */
  weigh(weights: Record<string, number>): boolean {
    const ids = Object.keys(weights)
    const tab = this.state.tabs.find(t => ids.every(id => this.pane(id, t)))
    if (!tab?.root) return false
    const root = weighOut(tab.root, weights)
    if (root === tab.root) return false
    this.editTab(tab.id, t => ({ ...t, root }))
    return true
  }
  /** Swap the focused pane with its neighbour in a direction; focus follows the pane. */
  movePane(dir: Dir) {
    const tab = this.tab
    const f = tab.floating.find(x => x.pane.id === tab.focus)
    if (f) { this.moveFloating(f.pane.id, f.x + (dir === "right" ? 4 : dir === "left" ? -4 : 0), f.y + (dir === "down" ? 2 : dir === "up" ? -2 : 0)); return }
    if (!tab.root) return
    const other = neighbor(tab.root, tab.focus, dir, this.bounds)
    if (other) this.editTab(tab.id, t => ({ ...t, root: swapPanes(t.root!, t.focus, other.id) }))
  }
  /** Move the focused pane to another tab (or a new one). */
  breakToTab() {
    const tab = this.tab, pane = this.focused
    if (!pane || this.allPanes().length < 2) return
    this.closePane(pane.id)
    const created = this.makeTab(tab.cwd, this.uniqueName(tab.name), undefined, this.spaceOf(tab))
    created.root = leaf(pane); created.focus = pane.id
    this.commit({ ...this.state, tabs: [...this.state.tabs, created], active: created.id })
  }

  /**
   * Show a session: jump to it if it is already open somewhere, else open it as asked.
   * Refused, with the reason, when it was to open in a new pane and there is room for none: no other pane is taken over for it.
   */
  openSession(sessionId: string, where: "current" | "split" | "tab" | "float" = "current", tabName?: string, cwd?: string, space?: Space): Refusal | undefined {
    const found = this.locate(sessionId)
    if (found) { this.switchTab(found.tab.id); this.focus(found.pane.id); return }
    const content: PaneContent = { type: "session", sessionId }
    if (where === "tab") { this.newTab(cwd ?? this.tab.cwd, tabName, content, space); return }
    if (where === "float") { this.float(content); return }
    const focused = this.focused
    if (where === "split" || !focused) { const opened = this.splitAuto(content); return "refused" in opened ? opened : undefined }
    this.setContent(focused.id, content)
    this.follow(cwd, space)
  }

  /**
   * A tab that holds one conversation and no other takes that conversation's directory, and its name too when it still
   * had the name its own directory gave it. A tab started in titanic kept that name over a conversation of digits
   * picked from "Elsewhere", and a new conversation in it would have started in the wrong directory (Experiment 032).
   * A tab with a name the person gave it keeps it, and so does one that already holds another conversation.
   * It takes the conversation's mode in the same way: a Laboratory conversation picked up again is in a Laboratory tab.
   */
  follow(cwd: string | undefined, space?: Space) {
    const tab = this.tab
    const moved = !!cwd && cwd !== tab.cwd, turned = !!space && space !== this.spaceOf(tab)
    if (!moved && !turned) return
    const held = [...panesOf(tab.root), ...tab.floating.map(f => f.pane)].filter(p => p.content.type === "session")
    if (held.length !== 1) return
    this.editTab(tab.id, ({ space: was, ...t }) => {
      const now = turned ? space! : was
      return { ...t, ...(moved ? { cwd: cwd!, name: t.name === defaultName(t.cwd) ? defaultName(cwd!) : t.name } : {}), ...(now === "laboratory" ? { space: now } : {}) }
    })
  }
}

export function defaultName(cwd: string): string {
  const parts = cwd.split("/").filter(Boolean)
  return parts[parts.length - 1] ?? "home"
}
