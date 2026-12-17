/**
 * Interface parts drawn into OpenTUI's test renderer: no terminal and no application around them.
 * What can only be seen in the running program is in e2e.test.ts.
 */
import { afterEach, describe, expect, test } from "bun:test"
import { useState } from "react"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { homeWhere, tildify } from "../src/store/paths"

const home = mkdtempSync(join(tmpdir(), "roguescientist-ui-test-"))
process.env.ROGUESCIENTIST_HOME = home
const { testRender } = await import("@opentui/react/test-utils")
const { Boundary, Crashed, PaneError } = await import("../src/ui/boundary")
const { ActiveContext, AppContext } = await import("../src/ui/context")
const { Composer, composerFoot, draftPaging, draftPlace, historyStep, newlineBinding } = await import("../src/ui/composer")
const { ART, NAME_BLOCK, allowancesSaid, conversationStatus, detectedCount, detectedShown, doingNow, gitFacts, messageRows, modeEscape, recentPlan, span, standingOf, statusHints, statusInfo, foldRepeats, welcomeShape, welcomeBoard, welcomeTop, BOARD_MIN, BOARD_MARGIN, KEY_ROWS, PILL_W, mascotCols, nameCols, STAGE_NAME, taglineRows, TAGLINE } = await import("../src/ui/status-text")
const { nameRows, nameWidth } = await import("../src/ui/kit/welcome-art")
const { diffKinds, diffStat } = await import("../src/ui/diff-text")

const { act } = await import("react")

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const open: Array<{ renderer: { destroy(): void } }> = []
afterEach(() => {
  // each renderer turns React's test mode off as it goes; the next one still needs it to unmount
  for (const t of open.splice(0)) { try { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; act(() => t.renderer.destroy()) } catch { /* already gone */ } }
})
async function draw(node: React.ReactNode, width = 70, height = 12) {
  // what a part does as it first appears (a draft put into a text box reports its cursor a tick later) is part of drawing it
  let t!: Awaited<ReturnType<typeof testRender>>
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  await act(async () => { t = await testRender(node, { width, height }); await sleep(0) })
  open.push(t)
  /** Do something, let the timers and state changes it sets off run, and draw the result. */
  const press = async (fn: () => void | Promise<void> = () => {}, ms = 0) => { await act(async () => { await fn(); await sleep(ms) }); await t.renderOnce() }
  await press()
  return { ...t, press, text: () => t.captureCharFrame() }
}
/** React reports an error it caught to the console; keep that out of the test output and return what was said. */
async function quietly<T>(fn: () => Promise<T>): Promise<{ result: T; reported: string }> {
  const real = console.error, said: string[] = []
  console.error = (...args: unknown[]) => { said.push(args.map(a => (a instanceof Error ? a.message : String(a))).join(" ")) }
  try { return { result: await fn(), reported: said.join("\n") } } finally { console.error = real }
}
/**
 * app.did as the application has it, with the toast replaced by a list: what the workspace refused is said, and the
 * answer is whether the action was carried out.
 */
const didSaying = (said: string[]) => (result: unknown) => {
  const refused = result && typeof result === "object" && "refused" in result ? String((result as { refused: unknown }).refused) : undefined
  if (refused) said.push(refused)
  return !refused
}
function Broken({ when }: { when: boolean }): React.ReactNode { if (when) throw new Error("Invalid width for Renderable box-142: -3"); return <text>pane contents</text> }

describe("an error while drawing stays where it happened", () => {
  test("a pane that throws shows the error in its own place, the rest keeps drawing, and it is written to the log", async () => {
    const { result: t } = await quietly(() => draw(<box width={70} height={12}>
      <text>tab bar stays</text>
      <ActiveContext.Provider value={true}>
        <Boundary where="pane session" fallback={(error, retry) => <PaneError error={error} retry={retry} width={60} />}><Broken when={true} /></Boundary>
      </ActiveContext.Provider>
      <text>status bar stays</text>
    </box>))
    const screen = t.text().replace(/\s+/g, " ") // the message wraps to the pane's width
    expect(screen).toContain("tab bar stays"); expect(screen).toContain("status bar stays")
    expect(screen).toContain("This pane could not be drawn: Invalid width for Renderable box-142: -3")
    expect(screen).toContain("Enter tries again")
    expect(screen).not.toContain("at validateOptions") // no stack trace on screen
    const log = readFileSync(join(home, "logs", "roguescientist.log"), "utf8")
    expect(log).toContain("interface error in pane session: Error: Invalid width for Renderable box-142: -3")
  })

  test("it tries again when what it depends on changes, such as the pane's size", async () => {
    function Host({ w }: { w: number }) {
      return <ActiveContext.Provider value={true}><Boundary where="pane new" resetKey={w} fallback={(error, retry) => <PaneError error={error} retry={retry} width={40} />}><Broken when={w < 4} /></Boundary></ActiveContext.Provider>
    }
    let resize: (w: number) => void = () => {}
    function Sized() { const [w, set] = useState(2); resize = set; return <Host w={w} /> }
    const { result: t } = await quietly(() => draw(<Sized />))
    expect(t.text()).toContain("This pane could not be drawn")
    await t.press(() => resize(3)) // still too small: it fails again and says so again
    expect(t.text()).toContain("This pane could not be drawn")
    await t.press(() => resize(20)) // a size that works: the contents are back without anybody pressing Enter
    expect(t.text()).toContain("pane contents"); expect(t.text()).not.toContain("could not be drawn")
  })

  test("when the whole interface fails, a plain screen takes over that can still quit and try again", async () => {
    let quits = 0, retries = 0
    const t = await draw(<Crashed error={new Error("database is locked")} retry={() => retries++} quit={() => quits++} quitKey="ctrl+q" width={70} height={12} />)
    expect(t.text()).toContain("Rogue Scientist's interface hit an error and stopped drawing."); expect(t.text()).toContain("database is locked")
    expect(t.text()).toContain("Ctrl+Q quits")
    await t.press(() => t.mockInput.pressKey("x"))
    expect(quits).toBe(0)
    await t.press(() => t.mockInput.pressEnter())
    expect(retries).toBe(1)
    await t.press(() => t.mockInput.pressKey("q", { ctrl: true }))
    expect(quits).toBe(1)
    await t.press(() => t.mockInput.pressKey("c", { ctrl: true }))
    expect(quits).toBe(2) // Ctrl+C quits too when nothing else can
  })
})

describe("the message box", () => {
  /** Just enough of the application for a Composer: its keys and the earlier prompts. */
  const fakeApp = (keys: Record<string, string>, prompts: string[]) => ({ keys: { models: "f3", ...keys }, lab: { store: { prompts: () => prompts } } }) as any
  async function box(opts: { keys?: Record<string, string>; prompts?: string[]; width?: number; draft?: string; draftAt?: "start" | "end"; pageKeys?: boolean } = {}) {
    const state = { draft: "", sent: [] as string[] }
    const width = opts.width ?? 34 // as in a pane: the box is as wide as what holds it
    const t = await draw(<AppContext.Provider value={fakeApp(opts.keys ?? {}, opts.prompts ?? [])}>
      <box width={width}><Composer width={width} placeholder="Message" targetLabel="Sim" draft={opts.draft} draftAt={opts.draftAt} pageKeys={opts.pageKeys}
        onSubmit={text => state.sent.push(text)} onDraft={text => { state.draft = text }} /></box>
    </AppContext.Provider>, Math.max(60, width), 14)
    if (opts.draft) await t.press(() => {}, 170) // a draft that is put in is measured again once it has been laid out
    const press = (fn: () => void | Promise<void>) => t.press(fn, 70) // the box measures itself again a moment after a change
    return { ...t, state, press, up: () => press(() => t.mockInput.pressArrow("up")), down: () => press(() => t.mockInput.pressArrow("down")), type: (text: string) => press(() => t.mockInput.typeText(text)) }
  }
  const paragraph = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen"

  test("Up inside a paragraph that wraps moves the cursor; only from the first row does it bring back an earlier prompt", async () => {
    const b = await box({ prompts: ["the latest prompt", "an older prompt"] })
    await b.type(paragraph)
    expect(b.text().split("\n").filter(l => /\b(one|six|eleven|sixteen)\b/.test(l)).length).toBeGreaterThanOrEqual(3) // it does wrap
    await b.up()
    expect(b.state.draft).toBe(paragraph) // still the paragraph, not an old prompt
    await b.type("X")
    expect(b.state.draft).not.toBe(paragraph + "X"); expect(b.state.draft.replace("X", "")).toBe(paragraph) // typed where the cursor went: a row up
    for (let i = 0; i < 6 && b.state.draft.includes("one two"); i++) await b.up()
    expect(b.state.draft).toBe("the latest prompt") // from the first row, Up recalls
    await b.up(); expect(b.state.draft).toBe("an older prompt")
    await b.up(); expect(b.state.draft).toBe("an older prompt") // nothing older
    await b.down(); expect(b.state.draft).toBe("the latest prompt")
    await b.down(); expect(b.state.draft.replace("X", "")).toBe(paragraph) // what was being written comes back
  })

  test("a recalled prompt that was edited is not thrown away by Down", async () => {
    const b = await box({ prompts: ["alpha"] })
    await b.up(); expect(b.state.draft).toBe("alpha")
    await b.type(" plus a careful edit")
    await b.down(); await b.down()
    expect(b.state.draft).toBe("alpha plus a careful edit")
    await b.up(); expect(b.state.draft).toBe("alpha") // it is now the draft set aside
    await b.down(); expect(b.state.draft).toBe("alpha plus a careful edit")
  })

  test("Enter sends whatever the newline key is set to", async () => {
    for (const newline of ["shift+return", "meta+return", "option+return", "alt+return", "return", "enter", "ctrl+j"]) {
      const b = await box({ keys: { newline } })
      await b.type("hello there")
      await b.press(() => b.mockInput.pressEnter())
      expect([newline, b.state.sent]).toEqual([newline, ["hello there"]])
      expect([newline, b.state.draft]).toEqual([newline, ""])
    }
  })

  test("the box grows with wide characters by what they take on screen", async () => {
    const b = await box({ width: 34 })
    const cjk = "漢字仮名交じり文".repeat(6) // 48 characters, 96 columns: four rows of the 30 or so columns the box has
    await b.press(() => b.mockInput.pasteBracketedText(cjk))
    const rows = b.text().split("\n").filter(l => /[\u3040-\u30ff\u4e00-\u9fff]/.test(l))
    expect(rows.length).toBe(4)
    expect(rows[0]).toContain("漢字仮名") // the start of the message is on screen while it is written
  })

  const thirty = Array.from({ length: 30 }, (_, i) => `row ${i + 1} of the summary`).join("\n")
  /** The rows of the draft on screen, by their number. */
  const shown = (screen: string) => [...screen.matchAll(/row (\d+) of the summary/g)].map(m => Number(m[1]))
  const PGDN = "\u001B[6~", PGUP = "\u001B[5~"

  test("a message with more rows than the box shows says which rows these are, and the count follows the cursor", async () => {
    const b = await box({ width: 60, draft: thirty })
    expect(shown(b.text())).toEqual([23, 24, 25, 26, 27, 28, 29, 30]) // what was being written is where it was left: at its end
    expect(b.text()).toContain("lines 23 to 30 of 30 · ⏎ send")
    expect(b.text()).not.toContain("newline") // the place stands where the key hints were
    for (let i = 0; i < 9; i++) await b.up()
    const rows = shown(b.text())
    expect(rows.length).toBe(8); expect(rows[0]).toBeLessThan(23)
    expect(b.text()).toContain(`lines ${rows[0]} to ${rows[7]} of 30`) // what it says is what is shown
    // PgDn belongs to the conversation in a pane that has one: the message box leaves it alone unless told otherwise
    await b.press(() => b.mockInput.pressKey(PGDN))
    expect(shown(b.text())).toEqual(rows)
  })

  test("a short message keeps the key hints; the place appears with the ninth row and goes when the message is sent", async () => {
    const b = await box({ width: 60 })
    await b.press(() => b.mockInput.pasteBracketedText(thirty.split("\n").slice(0, 8).join("\n")))
    expect(b.text()).toContain("⏎ send · Ctrl+J newline"); expect(b.text()).not.toContain("lines 1")
    await b.press(() => b.mockInput.pressKey("j", { ctrl: true }))
    await b.type("row 9 of the summary")
    expect(b.text()).toContain("lines 2 to 9 of 9 · ⏎ send")
    await b.press(() => b.mockInput.pressEnter())
    expect(b.state.sent.length).toBe(1); expect(b.state.sent[0]!.split("\n").length).toBe(9)
    expect(b.text()).toContain("⏎ send · Ctrl+J newline"); expect(b.text()).not.toContain(" of 9")
  })

  test("a draft written to be read first opens at its first line, PgDn and PgUp read through it, and Enter sends all of it", async () => {
    const b = await box({ width: 70, draft: thirty, draftAt: "start", pageKeys: true })
    expect(shown(b.text())).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(b.text()).toContain("lines 1 to 8 of 30 · PgUp PgDn to read · ⏎ send")
    await b.press(() => b.mockInput.pressKey(PGDN))
    expect(shown(b.text())).toEqual([8, 9, 10, 11, 12, 13, 14, 15]) // the last row read stays in sight
    expect(b.text()).toContain("lines 8 to 15 of 30")
    for (let i = 0; i < 5; i++) await b.press(() => b.mockInput.pressKey(PGDN))
    expect(shown(b.text())).toEqual([23, 24, 25, 26, 27, 28, 29, 30]) // it stops at the end, with the box still full
    expect(b.text()).toContain("lines 23 to 30 of 30")
    await b.press(() => b.mockInput.pressKey(PGUP))
    expect(shown(b.text())).toEqual([16, 17, 18, 19, 20, 21, 22, 23])
    for (let i = 0; i < 5; i++) await b.press(() => b.mockInput.pressKey(PGUP))
    expect(shown(b.text())).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(b.state.draft).toBe(thirty) // reading changed nothing
    await b.press(() => b.mockInput.pressEnter())
    expect(b.state.sent).toEqual([thirty])
  })

  test("the place of a long message is said in the longest form the footer has room for", () => {
    expect(draftPlace(0, 30, 60, true)).toBe("lines 1 to 8 of 30 · PgUp PgDn to read · ⏎ send")
    expect(draftPlace(0, 30, 60, false)).toBe("lines 1 to 8 of 30 · ⏎ send")
    // where the keys read through it, they are kept longer than the words around them
    expect(draftPlace(7, 30, 44, true)).toBe("lines 8 to 15 of 30 · PgUp PgDn · ⏎ send")
    expect(draftPlace(7, 30, 32, true)).toBe("lines 8 to 15 of 30 · PgUp PgDn")
    expect(draftPlace(7, 30, 30, true)).toBe("8 to 15 of 30 · PgUp PgDn")
    expect(draftPlace(22, 30, 22, true)).toBe("23 to 30 of 30")
    expect(draftPlace(22, 30, 22, false)).toBe("lines 23 to 30 of 30")
    expect(draftPlace(22, 30, 15, false)).toBe("23 to 30 of 30")
    expect(draftPlace(22, 30, 10, true)).toBe("") // no room: the caller keeps what it had
    expect(draftPlace(25, 30, 60, false)).toBe("lines 26 to 30 of 30 · ⏎ send") // never past the last row
    expect(draftPlace(0, 100, 60, false, 20)).toBe("lines 1 to 20 of 100 · ⏎ send") // a box that was given more rows
  })

  test("under the message the agent's name stays whole and the keys give way: the new line key, then the picker's, then the one that sends", async () => {
    const foot = (room: number, label = "Sim Claude · sim-1", more: Partial<Parameters<typeof composerFoot>[1]> = {}) => composerFoot(room, { label, chord: "F3", hints: ["⏎ send", "Ctrl+J newline"], ...more })
    const line = (f: ReturnType<typeof composerFoot>) => [f.label, f.chord, f.hint].filter(Boolean).join(" | ")
    expect(line(foot(47))).toBe("Sim Claude · sim-1 | F3 | ⏎ send · Ctrl+J newline")
    // the case that was wrong on screen: in a pane of 47 columns the name was cut to "Sim Claude ·…" so that the new line key could stay
    expect(line(foot(44))).toBe("Sim Claude · sim-1 | F3 | ⏎ send")
    expect(line(foot(30))).toBe("Sim Claude · sim-1 | F3 | ⏎ send")
    expect(line(foot(29))).toBe("Sim Claude · sim-1 | ⏎ send"); expect(line(foot(26))).toBe("Sim Claude · sim-1 | ⏎ send")
    expect(line(foot(25))).toBe("Sim Claude · sim-1"); expect(line(foot(18))).toBe("Sim Claude · sim-1")
    expect(line(foot(17))).toBe("Sim Claude · sim…") // only a name wider than the whole row is cut, and with its mark
    // at every width, for names short and long: nothing past the edge, a name that fits is whole, and a hint is never half a hint
    const whole = ["", "⏎ send", "⏎ send · Ctrl+J newline"]
    for (const label of ["Sim", "Sim Claude · sim-1", "OpenRouter · anthropic/claude-sonnet-4.5", "漢字のモデル · 大きい"]) for (let room = 1; room <= 120; room++) {
      const f = foot(room, label), w = Bun.stringWidth
      expect(w(f.label) + (f.chord ? 2 + w(f.chord) : 0) + (f.hint ? 2 + w(f.hint) : 0)).toBeLessThanOrEqual(room)
      if (w(label) <= room) expect(f.label).toBe(label); else expect(f.label.endsWith("…")).toBe(true)
      expect(whole).toContain(f.hint); expect(["", "F3"]).toContain(f.chord)
      if (f.chord) expect(f.hint).not.toBe("") // the picker's key goes before the key that sends
    }
    // which rows of a long message are shown stands where the keys were, and the picker's key makes room for it
    const place = { at: (room: number) => draftPlace(22, 30, room, false) }
    expect(foot(60, "Sim", { place })).toEqual({ label: "Sim", chord: "", hint: "lines 23 to 30 of 30 · ⏎ send", place: true })
    expect(foot(25, "Sim", { place })).toEqual({ label: "Sim", chord: "", hint: "lines 23 to 30 of 30", place: true })
    expect(foot(18, "Sim", { place })).toEqual({ label: "Sim", chord: "", hint: "⏎ send", place: false }) // no room to say it: the key that sends is kept
    // The one thing the name is cut for: the keys that read on through a message that is about to be sent.
    // A summary handed to "Sim Claude · sim-small" in a pane 50 columns wide: 18 of its 336 rows are shown.
    const reading = { at: (room: number) => draftPlace(0, 336, room, true, 18), keyed: draftPaging(0, 336, 18) }
    expect(foot(47, "Sim Claude · sim-small", { place: reading })).toEqual({ label: "Sim Claude · sim-s…", chord: "", hint: "1 to 18 of 336 · PgUp PgDn", place: true })
    expect(foot(50, "Sim Claude · sim-small", { place: reading })).toEqual({ label: "Sim Claude · sim-small", chord: "", hint: "1 to 18 of 336 · PgUp PgDn", place: true }) // with room, whole
    expect(foot(90, "Sim Claude · sim-small", { place: reading })).toEqual({ label: "Sim Claude · sim-small", chord: "", hint: "lines 1 to 18 of 336 · PgUp PgDn to read · ⏎ send", place: true })
    expect(foot(36, "Sim Claude · sim-small", { place: reading })).toEqual({ label: "Sim Cla…", chord: "", hint: "1 to 18 of 336 · PgUp PgDn", place: true })
    expect(foot(35, "Sim Claude · sim-small", { place: reading })).toEqual({ label: "Sim Claude · sim-small", chord: "", hint: "⏎ send", place: false }) // never below eight columns of name: then the name is whole again
    for (let room = 1; room <= 120; room++) { const f = foot(room, "Sim Claude · sim-small", { place: reading }); expect(Bun.stringWidth(f.label) + (f.hint ? 2 + Bun.stringWidth(f.hint) : 0)).toBeLessThanOrEqual(room) }
    // and drawn: the row of a pane 47 columns wide
    const t = await draw(<AppContext.Provider value={fakeApp({}, [])}><box width={47}><Composer width={47} placeholder="Reply…" targetLabel="Sim Claude · sim-1" onTarget={() => {}} onSubmit={() => {}} /></box></AppContext.Provider>, 60, 8)
    const row = t.text().split("\n").find(l => l.includes("Sim Claude"))!
    expect(row).toContain("Sim Claude · sim-1  F3"); expect(row).toContain("⏎ send"); expect(row).not.toContain("newline"); expect(row).not.toContain("…")
    expect(Bun.stringWidth(row.trimEnd())).toBeLessThanOrEqual(46) // inside the pane, a column free at its right
  })

  test("the newline key keeps its modifiers, and a bare Enter is never the newline key", () => {
    expect(newlineBinding("ctrl+j")).toEqual({ name: "j", ctrl: true, shift: false, meta: false })
    expect(newlineBinding("shift+return")).toEqual({ name: "return", ctrl: false, shift: true, meta: false })
    for (const alt of ["alt", "meta", "option"]) expect(newlineBinding(`${alt}+return`)).toEqual({ name: "return", ctrl: false, shift: false, meta: true })
    expect(newlineBinding("Shift+Enter")).toEqual({ name: "return", ctrl: false, shift: true, meta: false })
    for (const none of ["return", "enter", "", undefined]) expect(newlineBinding(none)).toBeUndefined()
  })

  test("history steps: text that differs from the recalled prompt ends the walk without touching the text", () => {
    const h = { list: [] as string[], index: -1, stash: "" }
    const load = () => ["newest", "older"]
    expect(historyStep(h, "up", "draft", true, load)).toBeUndefined() // the cursor had room to move
    expect(historyStep(h, "down", "draft", false, load)).toBeUndefined() // nothing newer than the draft
    expect(historyStep(h, "up", "draft", false, load)).toBe("newest"); expect(h.stash).toBe("draft")
    expect(historyStep(h, "up", "newest", false, load)).toBe("older")
    expect(historyStep(h, "up", "older", false, load)).toBeUndefined()
    expect(historyStep(h, "down", "older", false, load)).toBe("newest")
    expect(historyStep(h, "down", "newest edited", false, load)).toBeUndefined(); expect(h.index).toBe(-1)
    expect(historyStep(h, "up", "newest edited", false, load)).toBe("newest"); expect(h.stash).toBe("newest edited")
    expect(historyStep(h, "down", "newest", false, load)).toBe("newest edited")
  })
})

describe("the status bar's key hints", () => {
  const keys = { leader: "ctrl+g", palette: "ctrl+p", sessions: "f2", models: "f3", inbox: "f4", help: "f1" }
  test("the menu that leads to every command and the way to help are the last to go", () => {
    expect(statusHints(200, keys)).toBe("Ctrl+G menu  ·  Ctrl+P commands  ·  F2 conversations  ·  F3 model  ·  F4 inbox  ·  F1 help")
    const seen = new Set<string>()
    for (let room = 200; room >= 0; room--) {
      const text = statusHints(room, keys)
      expect(Bun.stringWidth(text)).toBeLessThanOrEqual(room)
      seen.add(text)
      if (text) expect(text.endsWith("F1 help")).toBe(true)                               // help never goes before anything else
      if (text.includes("·")) expect(text.startsWith("Ctrl+G menu")).toBe(true)           // and the menu key goes last but one
    }
    expect([...seen]).toEqual([
      "Ctrl+G menu  ·  Ctrl+P commands  ·  F2 conversations  ·  F3 model  ·  F4 inbox  ·  F1 help",
      "Ctrl+G menu  ·  Ctrl+P commands  ·  F2 conversations  ·  F3 model  ·  F1 help",
      "Ctrl+G menu  ·  Ctrl+P commands  ·  F2 conversations  ·  F1 help",
      "Ctrl+G menu  ·  Ctrl+P commands  ·  F1 help",
      "Ctrl+G menu  ·  F1 help", "F1 help", "",
    ])
  })
  test("with a shell in the pane the bar says who has the keyboard and offers only what still works", () => {
    expect(statusHints(120, keys, { terminal: true })).toBe("Terminal has the keyboard  ·  Ctrl+G menu  ·  F1 help")
    expect(statusHints(40, keys, { terminal: true })).toBe("Ctrl+G menu  ·  F1 help")
    expect(statusHints(120, keys, { terminal: true })).not.toContain("Ctrl+P")
  })
  test("a message too long for the bar is laid out whole on rows, up to a limit that ends in a mark", () => {
    const text = "No agent yet. Install Claude Code or Codex, or press Ctrl+G then e to add a model endpoint."
    expect(messageRows(text, 120)).toEqual([text])
    const rows = messageRows(text, 60)
    expect(rows.length).toBe(2); expect(rows.join(" ")).toBe(text); expect(rows.every(r => Bun.stringWidth(r) <= 58)).toBe(true) // broken at spaces, nothing lost
    const long = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ")
    const cut = messageRows(long, 30)
    expect(cut.length).toBe(4); expect(cut[3]!.endsWith("…")).toBe(true); expect(cut.every(r => Bun.stringWidth(r) <= 28)).toBe(true)
    expect(messageRows("first line\nsecond line", 80)).toEqual(["first line", "second line"]); expect(messageRows("", 80)).toEqual([])
  })

  test("the left end gives way by whole parts, the directory first, and no word is cut while a shorter form fits", () => {
    const all = { dir: "~/code/webshop", panes: "3 panes", zoom: { long: "maximized (Ctrl+G z restores)", short: "maximized" }, mode: "accept-edits" }
    expect(statusInfo(200, all)).toBe("~/code/webshop  ·  3 panes  ·  maximized (Ctrl+G z restores)  ·  accept-edits")
    expect(statusInfo(70, all)).toBe("3 panes  ·  maximized (Ctrl+G z restores)  ·  accept-edits") // the directory goes first
    expect(statusInfo(40, all)).toBe("3 panes  ·  maximized  ·  accept-edits") // then the key that restores
    expect(statusInfo(30, all)).toBe("maximized  ·  accept-edits") // then the number of panes
    expect(statusInfo(14, all)).toBe("accept-edits") // that agents edit without asking is the last to go
    for (let room = 12; room <= 90; room++) expect(Bun.stringWidth(statusInfo(room, all))).toBeLessThanOrEqual(room)
    // a restored layout that does not fit a small terminal: what explains the screen is kept whole
    expect(statusInfo(29, { dir: "~/code/webshop", panes: "3 panes", zoom: all.zoom })).toBe("3 panes  ·  maximized")
    expect(statusInfo(12, { dir: "~/code/webshop", panes: "3 panes", zoom: all.zoom })).toBe("maximized")
    // with nothing unusual the directory is all there is, and it is the caller that shortens a long one
    expect(statusInfo(80, { dir: "~/code/webshop" })).toBe("~/code/webshop"); expect(statusInfo(5, { dir: "~/code/webshop" })).toBe("~/code/webshop")
    expect(statusInfo(10, { dir: "~/code/webshop", panes: "2 panes" })).toBe("2 panes")
  })

  test("a length of time in its two largest units", () => {
    expect([0, 52_000, 412_000, 1_200_000, 3_725_000, 3_600_000, 90_000_000].map(span)).toEqual(["0s", "52s", "6m 52s", "20m", "1h 2m", "1h", "1d 1h"])
  })

  test("what an agent is doing in its turn: the command that runs, writing or thinking, or how long it has said nothing", () => {
    const t0 = 1_000_000
    const user = { kind: "user" as const, id: "u", ts: t0, text: "go", source: "user" as const }
    const tool = (id: string, title: string, at: number, status: "running" | "ok" = "running") => ({ kind: "tool" as const, id, ts: at, tool: "shell", toolKind: "exec" as const, title, status })
    // the latest command that runs, how long, and how many more
    expect(doingNow([user, { ...tool("a", "python train.py", t0 + 1000), outputAt: t0 + 250_000 }], { now: t0 + 251_000, heardAt: t0 + 250_000, agent: "Codex" })).toEqual({ text: "running python train.py for 4m 10s", stalled: false })
    expect(doingNow([user, tool("a", "a", t0), tool("b", "b", t0 + 5000)], { now: t0 + 10_000, heardAt: t0 + 9000, agent: "Codex" })!.text).toBe("running b for 5s (and 1 more)")
    // a command just begun is named without a time
    expect(doingNow([user, tool("a", "make", t0)], { now: t0 + 1000, heardAt: t0 + 900, agent: "Codex" })!.text).toBe("running make")
    // a command that has printed nothing for a while says so, and is not a stall: it is the command that is quiet,
    // counted from its own last output, however often the agent checks on it
    expect(doingNow([user, tool("a", "python train.py", t0)], { now: t0 + 900_000, heardAt: t0 + 890_000, agent: "Codex" })).toEqual({ text: "running python train.py for 15m, no output for 15m", stalled: false })
    expect(doingNow([user, { ...tool("a", "python train.py", t0), outputAt: t0 + 300_000 }], { now: t0 + 900_000, heardAt: t0 + 890_000, agent: "Codex" })!.text).toBe("running python train.py for 15m, no output for 10m")
    expect(doingNow([user, { ...tool("a", "python train.py", t0), outputAt: t0 + 850_000 }], { now: t0 + 900_000, heardAt: t0 + 890_000, agent: "Codex" })!.text).toBe("running python train.py for 15m")
    // an agent that passes no output on while a command runs (Claude Code) is not said to have printed nothing: how
    // long since it last said the command still runs is said, and the time is counted from when it says it began
    const reported = { ...tool("a", "pytest -q", t0 + 60_000), runningSince: t0, reportedAt: t0 + 870_000 }
    expect(doingNow([user, reported], { now: t0 + 900_000, heardAt: t0 + 890_000, agent: "Claude Code" })!.text).toBe("running pytest -q for 15m")
    expect(doingNow([user, { ...reported, reportedAt: t0 + 600_000 }], { now: t0 + 900_000, heardAt: t0 + 890_000, agent: "Claude Code" })!.text).toBe("running pytest -q for 15m, no word on it for 5m")
    // a tool of an earlier turn is not this turn's
    expect(doingNow([tool("old", "make", t0 - 9000), user], { now: t0 + 5000, heardAt: t0 + 4000, agent: "Codex" })).toBeUndefined()
    // nothing from the agent and nothing running: said after a minute, a possible stall after three
    expect(doingNow([user, tool("a", "ls", t0, "ok")], { now: t0 + 90_000, heardAt: t0 + 20_000, agent: "Codex" })).toEqual({ text: "nothing from Codex for 1m 10s", stalled: false })
    expect(doingNow([user], { now: t0 + 400_000, heardAt: t0, agent: "Codex" })).toEqual({ text: "nothing from Codex for 6m 40s", stalled: true })
    // and when Rogue Scientist will stop the turn if nothing comes, once that may matter
    expect(doingNow([user], { now: t0 + 400_000, heardAt: t0, agent: "Codex", quietLimitMs: 1_200_000 })!.text).toBe("nothing from Codex for 6m 40s; Rogue Scientist stops the turn at 20m")
    expect(doingNow([user], { now: t0 + 90_000, heardAt: t0, agent: "Codex", quietLimitMs: 1_200_000 })!.text).toBe("nothing from Codex for 1m 30s")
    // streaming
    expect(doingNow([user, { kind: "assistant", id: "x", ts: t0, text: "Hel", streaming: true }], { now: t0 + 2000, heardAt: t0 + 1900, agent: "Codex" })!.text).toBe("writing")
    expect(doingNow([user, { kind: "reasoning", id: "r", ts: t0, text: "…", streaming: true }], { now: t0 + 2000, heardAt: t0 + 1900, agent: "Codex" })!.text).toBe("thinking")
  })

  test("subagents at work are counted, a command of theirs is said with its name, and a command left in the background in its own words", () => {
    const t0 = 1_000_000
    const user = { kind: "user" as const, id: "u", ts: t0, text: "go", source: "user" as const }
    const spawned = (id: string, name: string, state: "running" | "completed" = "running") => ({ kind: "tool" as const, id, ts: t0, tool: "subagent", toolKind: "agent" as const, title: `Subagent ${name}`, status: "ok" as const, subagent: { name, state } })
    const theirs = { kind: "tool" as const, id: "c", ts: t0 + 1000, tool: "shell", toolKind: "exec" as const, title: "↳ sweep_a: python3 sweep.py", status: "running" as const, by: "sweep_a" }
    const own = { kind: "tool" as const, id: "m", ts: t0 + 2000, tool: "shell", toolKind: "exec" as const, title: "make", status: "running" as const }
    const at = { now: t0 + 9000, heardAt: t0 + 8000, agent: "Codex" }
    expect(doingNow([user, spawned("a", "sweep_a"), spawned("b", "sweep_b"), theirs], at)!.text).toBe("2 subagents working, sweep_a running python3 sweep.py for 8s")
    expect(doingNow([user, spawned("a", "sweep_a"), spawned("b", "sweep_b")], at)!.text).toBe("2 subagents working")
    expect(doingNow([user, spawned("a", "sweep_a"), spawned("b", "sweep_b", "completed"), own], at)!.text).toBe("running make for 7s; 1 subagent working")
    // one closed off without a report is not at work
    expect(doingNow([user, { ...spawned("a", "sweep_a"), status: "unreported" as const }], at)).toBeUndefined()
    // the agent's own words for a background command when it gave them, otherwise the command, and how long it has run
    const job = { kind: "tool" as const, id: "j", ts: t0 - 240_000, tool: "Bash", toolKind: "exec" as const, title: "python train.py &", status: "ok" as const, input: { command: "python train.py &", description: "training" }, job: { id: "bg1", state: "running" as const, startedAt: t0 - 240_000 } }
    expect(doingNow([job, user], { now: t0 + 1000, heardAt: t0 + 900, agent: "Claude Code" })!.text).toBe("training in the background, 4m 1s")
    expect(doingNow([job, user], { now: t0 + 90_000, heardAt: t0, agent: "Claude Code" })!.text).toBe("training in the background, 5m 30s; nothing from Claude Code for 1m 30s")
    expect(doingNow([{ ...job, input: undefined }, user], { now: t0 + 1000, heardAt: t0 + 900, agent: "Codex" })!.text).toBe("python train.py & in the background, 4m 1s")
    expect(doingNow([{ ...job, job: { ...job.job, state: "completed" as const } }, user], { now: t0 + 1000, heardAt: t0 + 900, agent: "Codex" })).toBeUndefined()
    // what an earlier process of the agent left in the background ended with it, whatever its row last said
    expect(doingNow([job, user], { now: t0 + 1000, heardAt: t0 + 900, agent: "Codex", from: 1 })).toBeUndefined()
  })

  test("an agent's allowance, while it is not pressing, stands last and gives way after the directory", () => {
    const p = { dir: "~/code/webshop", panes: "2 panes", limit: "Codex 34% of 5 h, 12% of week" }
    expect(statusInfo(200, p)).toBe("~/code/webshop  ·  2 panes  ·  Codex 34% of 5 h, 12% of week")
    expect(statusInfo(50, p)).toBe("2 panes  ·  Codex 34% of 5 h, 12% of week") // the directory goes first
    expect(statusInfo(30, p)).toBe("2 panes") // then the allowance
    // a long directory beside a mode that is named: the allowance is still shown
    const q = { dir: "/private/tmp/lab.zUiGSP/work/limits-check", mode: "allow-all: agents do not ask", limit: "Codex 2% of week" }
    expect(statusInfo(66, q)).toBe("allow-all: agents do not ask  ·  Codex 2% of week")
    expect(statusInfo(80, { dir: "~/x", limit: "Codex 34% of 5 h" })).toBe("~/x  ·  Codex 34% of 5 h")
    expect(statusInfo(12, { dir: "~/x", limit: "Codex 34% of 5 h" })).toBe("Codex 34% of 5 h") // the caller crops
    // four windows, as Antigravity reports, are too long beside the mode: the most used one stands in for them
    const four = { dir: "/private/tmp/rs-usage-check/proj", mode: "allow-all: agents do not ask",
      limit: "Antigravity 36% of Gemini week, 44% of Gemini 5 h, 50% of Claude and GPT week, 0% of Claude and GPT 5 h", limitShort: "Antigravity 50% of Claude and GPT week" }
    expect(statusInfo(111, four)).toBe("allow-all: agents do not ask  ·  Antigravity 50% of Claude and GPT week")
    expect(statusInfo(200, four)).toBe(`${four.dir}  ·  ${four.mode}  ·  ${four.limit}`)
    expect(statusInfo(40, four)).toBe("allow-all: agents do not ask")
  })

  test("a limit another agent reached comes first, and the allowance of the agent in focus is still said beside it", () => {
    const codex = { id: "codex-cli", urgent: true }, gemini = { id: "antigravity", urgent: false }, claude = { id: "claude-cli", urgent: false }
    // run sr2: Codex at its limit for hours, the lead on Antigravity
    expect(allowancesSaid([codex, gemini, claude], "antigravity")).toEqual({ urgent: codex, calm: gemini })
    // nothing pressing: the agent in focus, or with none in focus the first known
    expect(allowancesSaid([gemini, claude], "claude-cli")).toEqual({ calm: claude })
    expect(allowancesSaid([gemini, claude], undefined)).toEqual({ calm: gemini })
    // the agent in focus is the one pressing: said once, first, and its limit before another's
    const own = { id: "antigravity", urgent: true }
    expect(allowancesSaid([codex, own], "antigravity")).toEqual({ urgent: own })
    // another agent pressing and none in focus: that one alone, as before
    expect(allowancesSaid([codex, gemini], undefined)).toEqual({ urgent: codex })
    expect(allowancesSaid([], "antigravity")).toEqual({})
  })

  test("changed keys are shown as set, and Esc is called what it does in each mode", () => {
    expect(statusHints(200, { ...keys, leader: "ctrl+b", help: "f9" })).toContain("Ctrl+B menu"); expect(statusHints(9, { ...keys, help: "f9" })).toBe("F9 help")
    expect(["leader", "pane", "tab", "resize", "move"].map(modeEscape)).toEqual(["Esc cancel", "Esc cancel", "Esc cancel", "Esc done", "Esc done"])
  })
})

describe("reading a diff", () => {
  test("file names are headers only where a file starts; inside a hunk the same marks are changes", () => {
    const diff = ["--- a/src/a.c", "+++ b/src/a.c", "@@ -1,1 +1,2 @@", "---i;", "+++i;", "+++j;", " unchanged"]
    expect(diffKinds(diff)).toEqual(["head", "head", "head", "del", "add", "add", "plain"])
    expect(diffStat(diff.join("\n"))).toBe("+2 −1")
  })
  test("a second file in the same diff starts with headers again, with or without a diff line", () => {
    const git = ["diff --git a/x b/x", "index 1..2 100644", "--- a/x", "+++ b/x", "@@ -1 +1 @@", "-old", "+new", "diff --git a/y b/y", "--- a/y", "+++ b/y", "@@ -1 +1 @@", "-was", "+is"]
    expect(diffKinds(git)).toEqual(["head", "plain", "head", "head", "head", "del", "add", "head", "head", "head", "head", "del", "add"])
    const bare = ["--- a/x", "+++ b/x", "@@ -1 +1 @@", "-old", "+new", "--- a/y", "+++ b/y", "@@ -1 +1 @@", "-was", "+is"]
    expect(diffKinds(bare)).toEqual(["head", "head", "head", "del", "add", "head", "head", "head", "del", "add"])
    expect(diffStat(bare.join("\n"))).toBe("+2 −2")
  })
  test("a patch in Codex's form counts its changes, and nothing changed gives no figure", () => {
    const patch = ["*** Begin Patch", "*** Update File: src/a.ts", "@@", "-const a = 1", "+const a = 2", "*** Add File: notes.md", "+hello", "+++ three plus signs", "*** End Patch"]
    expect(diffKinds(patch)).toEqual(["head", "head", "head", "del", "add", "head", "add", "add", "head"])
    expect(diffStat(undefined)).toBe(""); expect(diffStat("--- a/x\n+++ b/x\n")).toBe("")
  })
})

describe("a git diff of several files", () => {
  const { splitGitDiff } = require("../src/ui/diff-text") as typeof import("../src/ui/diff-text")
  const two = [
    "diff --git a/README.md b/README.md", "index 111..222 100644", "--- a/README.md", "+++ b/README.md", "@@ -1,3 +1,4 @@", " # Shop", "+A line about caching.", " ", " Install with bun.",
    "diff --git a/src/cache.ts b/src/cache.ts", "index 333..444 100644", "--- a/src/cache.ts", "+++ b/src/cache.ts",
    "@@ -1,4 +1,4 @@", " const store = new Map()", "-export const get = (k) => store.get(k)", "+export const get = (k: string) => store.get(k)", " ",
    "@@ -20,3 +20,5 @@ export function clear() {", "   store.clear()", " }", "+", "+export const size = () => store.size", "",
  ].join("\n")

  test("every file is there with its own name, counts and hunks", () => {
    const files = splitGitDiff(two)
    expect(files.map(f => [f.path, f.added, f.removed, f.hunks.length, f.note])).toEqual([["README.md", 1, 0, 1, undefined], ["src/cache.ts", 3, 1, 2, undefined]])
    // each hunk can be drawn alone: it carries the file names and exactly one @@ line
    for (const f of files) for (const h of f.hunks) { expect(h.startsWith(`--- a/${f.path}\n+++ b/${f.path}\n@@ `)).toBe(true); expect(h.match(/^@@/gm)!.length).toBe(1) }
    expect(files[1]!.hunks[1]).toContain("+export const size = () => store.size")
    expect(files[1]!.hunks[0]).not.toContain("store.size")
  })

  test("new, deleted, renamed and binary files are named for what happened to them", () => {
    const diff = [
      "diff --git a/notes.md b/notes.md", "new file mode 100644", "index 000..111", "--- /dev/null", "+++ b/notes.md", "@@ -0,0 +1,2 @@", "+one", "+two",
      "diff --git a/old.ts b/old.ts", "deleted file mode 100644", "index 111..000", "--- a/old.ts", "+++ /dev/null", "@@ -1 +0,0 @@", "-gone",
      "diff --git a/src/a name.ts b/src/b name.ts", "similarity index 100%", "rename from src/a name.ts", "rename to src/b name.ts",
      "diff --git a/logo.png b/logo.png", "index 111..222 100644", "Binary files a/logo.png and b/logo.png differ",
      "diff --git a/with space.txt b/with space.txt", "index 1..2 100644", "--- a/with space.txt", "+++ b/with space.txt", "@@ -1 +1 @@", "-a", "+b", "\\ No newline at end of file", "",
    ].join("\n")
    expect(splitGitDiff(diff).map(f => [f.path, f.note, f.from, f.added, f.removed, f.hunks.length])).toEqual([
      ["notes.md", "new file", undefined, 2, 0, 1], ["old.ts", "deleted", undefined, 0, 1, 1], ["src/b name.ts", "renamed", "src/a name.ts", 0, 0, 0],
      ["logo.png", "binary", undefined, 0, 0, 0], ["with space.txt", undefined, undefined, 1, 1, 1],
    ])
  })

  test("lines that look like file headers inside a hunk are changes, and nothing gives no files", () => {
    const diff = ["diff --git a/a.c b/a.c", "--- a/a.c", "+++ b/a.c", "@@ -1,2 +1,3 @@", " int i;", "---i;", "+++i;", "+++j;", ""].join("\n")
    expect(splitGitDiff(diff).map(f => [f.path, f.added, f.removed, f.hunks.length])).toEqual([["a.c", 2, 1, 1]])
    expect(splitGitDiff("")).toEqual([]); expect(splitGitDiff("warning: something unrelated\n")).toEqual([])
    // the last line of a hunk may be a removed line that reads like a header: the hunk's own count says it is a change
    const tail = ["diff --git a/x.sql b/x.sql", "--- a/x.sql", "+++ b/x.sql", "@@ -1,2 +1,1 @@", " select 1", "--- a comment", "diff --git a/y b/y", "--- a/y", "+++ b/y", "@@ -1 +1 @@", "-was", "+is", ""].join("\n")
    expect(splitGitDiff(tail).map(f => [f.path, f.added, f.removed])).toEqual([["x.sql", 0, 1], ["y", 1, 1]])
  })

  test("a diff with no diff lines between its files, and one whose lines lost their trailing space, still split at the files", () => {
    const bare = ["--- a/x", "+++ b/x", "@@ -1,3 +1,3 @@", " keep", "", "-old", "+new", "--- a/y", "+++ b/y", "@@ -1 +1 @@", "-was", "+is"].join("\n")
    expect(splitGitDiff(bare).map(f => [f.path, f.added, f.removed, f.hunks.length])).toEqual([["x", 1, 1, 1], ["y", 1, 1, 1]])
    const patchForm = ["--- a/x", "+++ b/x", "@@", "-old", "+new", "--- a/y", "+++ b/y", "@@", "-was", "+is"].join("\n") // no counts to go by
    expect(splitGitDiff(patchForm).map(f => [f.path, f.added, f.removed])).toEqual([["x", 1, 1], ["y", 1, 1]])
  })
})

describe("an opened tool row", () => {
  const { clipOutput, ItemView, toggleRow, OUTPUT_LINES, OUTPUT_LINES_MORE } = require("../src/ui/transcript") as typeof import("../src/ui/transcript")
  const output = (lines: number) => Array.from({ length: lines }, (_, i) => (i === lines - 3 ? `FAIL line ${i + 1}: expected 2, got 3` : `ok ${String(i + 1).padStart(3, "0")}`)).join("\n")
  const tool = (lines: number) => ({ kind: "tool" as const, id: "t1", ts: 1, tool: "Bash", toolKind: "exec" as const, title: "bun test", status: "error" as const, exitCode: 1, output: output(lines) })

  test("long output keeps its start and its end, where a failure is reported, and says how much is between", () => {
    const cut = clipOutput(output(100))
    expect(cut.head.split("\n").length).toBe(OUTPUT_LINES.head); expect(cut.tail.split("\n").length).toBe(OUTPUT_LINES.tail); expect(cut.hidden).toBe(100 - OUTPUT_LINES.head - OUTPUT_LINES.tail)
    expect(cut.head.startsWith("ok 001")).toBe(true); expect(cut.tail).toContain("FAIL line 98: expected 2, got 3"); expect(cut.tail.endsWith("ok 100")).toBe(true)
    expect(clipOutput(output(40))).toEqual({ head: output(40), tail: "", hidden: 0 }) // what fits is shown whole
    const more = clipOutput(output(1000), OUTPUT_LINES_MORE)
    expect(more.hidden).toBe(1000 - OUTPUT_LINES_MORE.head - OUTPUT_LINES_MORE.tail); expect(more.tail).toContain("FAIL line 998")
  })

  test("on screen: the failing line near the end is there, and the row says lines were left out, not that they are elsewhere", async () => {
    const t = await draw(<ItemView item={tool(100)} expanded selected={false} width={70} onToggle={() => {}} />, 70, 60)
    const screen = t.text()
    expect(screen).toContain("ok 001"); expect(screen).toContain("FAIL line 98: expected 2, got 3"); expect(screen).toContain("ok 100")
    expect(screen).toContain("60 lines in between · open this row again to see more"); expect(screen).not.toContain("ok 050"); expect(screen).not.toContain("in logs")
  })

  test("a row opens, opens further when it left lines out, and closes; a short one opens and closes", () => {
    const none = { expanded: new Set<string>(), full: new Set<string>() }
    const long = tool(100), short = tool(10)
    const once = toggleRow(none, long, "t1"); expect([once.expanded.has("t1"), once.full.has("t1")]).toEqual([true, false])
    const twice = toggleRow(once, long, "t1"); expect([twice.expanded.has("t1"), twice.full.has("t1")]).toEqual([true, true])
    const thrice = toggleRow(twice, long, "t1"); expect([thrice.expanded.has("t1"), thrice.full.has("t1")]).toEqual([false, false])
    const open = toggleRow(none, short, "t1"), shut = toggleRow(open, short, "t1")
    expect([open.expanded.has("t1"), shut.expanded.has("t1"), shut.full.size]).toEqual([true, false, 0])
    expect(none.expanded.size).toBe(0) // the earlier state is not changed in place
  })
})

describe("a command while it runs, and what its output says once it has ended", () => {
  const { ItemView, toggleRow, lastOutputLine, warningLines, warningCount, keysShown, lookedIn, codeLines, clockTime, CODE_LINES } = require("../src/ui/transcript") as typeof import("../src/ui/transcript")
  type Tool = Extract<import("../src/core/types").Item, { kind: "tool" }>
  /** A time today, which a row shows to the second. */
  const today = (h: number, m: number, s: number) => new Date().setHours(h, m, s, 0)
  const command = (over: Partial<Tool> = {}): Tool => ({ kind: "tool", id: "c1", ts: Date.now(), tool: "shell", toolKind: "exec", title: "python train.py", status: "running", ...over })
  const OUTPUT = [
    "epoch 1 loss 0.52",
    "/w/train.py:12: RuntimeWarning: invalid value encountered in divide",
    "  y = a / b",
    "epoch 2 loss nan",
    "Error: 0.12",
    "checking for nan values",
    "Traceback (most recent call last):",
    '  File "/w/train.py", line 3, in <module>',
    "    main()",
    "ValueError: bad shape",
    "WARNING: the cache is cold",
    "done",
  ].join("\n")

  test("the last line a command printed is the one a terminal would show: without colours, and after what a carriage return wrote over", () => {
    expect(lastOutputLine("step 1\nstep 2\n\n  \n")).toBe("step 2")
    expect(lastOutputLine("epoch 1  10%\repoch 1  50%\repoch 1 100%\r\n")).toBe("epoch 1 100%")
    expect(lastOutputLine("\x1b[32mok\x1b[0m\tdone\n\x1b[2K\n")).toBe("ok  done")
    expect(lastOutputLine("")).toBe("")
  })

  test("what in the output says something went wrong is found from plain words, and a traceback counts once", () => {
    expect(warningLines(OUTPUT)).toEqual([
      "/w/train.py:12: RuntimeWarning: invalid value encountered in divide",
      "epoch 2 loss nan",
      "Traceback (most recent call last):",
      "WARNING: the cache is cold",
    ])
    expect(warningCount(warningLines(OUTPUT), OUTPUT, 0)).toBe("exit 0 · 4 warnings")
    expect(warningCount(["UserWarning: x"], "UserWarning: x", 0)).toBe("exit 0 · 1 warning")
    // output too long to keep whole may have had more of them in what was left out
    expect(warningCount(["UserWarning: x"], "UserWarning: x\n… 9000 characters omitted …\nok", 0)).toBe("exit 0 · 1+ warnings")
    expect(warningCount([], "all fine", 0)).toBe("")
    // figures and words that only look like it are not reports
    expect(warningLines(["val_error: 0.12", "0 warnings", "no errors found", "Error rate 3%", "inference took 3s", "info: 12 files"].join("\n"))).toEqual([])
    expect(warningLines(["error: could not compile", "error[E0308]: mismatched types", "src/a.c:3:5: error: expected ';'", "[ERROR] build failed", "loss = inf", "nan"].join("\n"))).toHaveLength(6)
  })

  test("a warning in Python's form counts once: the line of code printed under it is part of it, even when that line names a Warning", () => {
    const python = [
      "/w/sweep.py:8: DeprecationWarning: np.float is deprecated",
      "  x = np.float(3)",
      "/w/sweep.py:12: UserWarning: only 3 samples",
      '  warnings.warn("only 3 samples", UserWarning)',
      "best lr 0.01",
    ].join("\n")
    expect(warningLines(python)).toEqual(["/w/sweep.py:8: DeprecationWarning: np.float is deprecated", "/w/sweep.py:12: UserWarning: only 3 samples"])
    expect(warningCount(warningLines(python), python, 0)).toBe("exit 0 · 2 warnings")
    // pytest's summary indents the warning under the test that gave it, and its last line counts it again in words
    const pytest = [
      "=============================== warnings summary ===============================",
      "tests/test_a.py::test_one",
      "  /w/a.py:3: DeprecationWarning: old api",
      "    old()",
      "",
      "-- Docs: https://docs.pytest.org/en/stable/how-to/capture-warnings.html",
      "======================== 3 passed, 1 warning in 0.12s =========================",
    ].join("\n")
    expect(warningLines(pytest)).toEqual(["/w/a.py:3: DeprecationWarning: old api"])
    // what follows the indented line is read again
    expect(warningLines("/w/a.py:3: UserWarning: x\n  warn()\nValueError: bad shape")).toEqual(["/w/a.py:3: UserWarning: x", "ValueError: bad shape"])
  })

  test("a log level is a warning wherever it stands on its line, a count of none is not one, and a row of nothing but nan is", () => {
    expect(warningLines("2026-12-05 10:00:01,123 - root - WARNING - disk almost full")).toHaveLength(1)
    expect(warningLines("2026-12-05 10:00:02.456 | WARNING  | __main__:run:12 - slow step")).toHaveLength(1)
    // a build's summary that counts none says that nothing went wrong; one that counts some does not
    expect(warningLines(["Build succeeded.", "    0 Warning(s)", "    0 Error(s)", "Time Elapsed 00:00:01.62"].join("\n"))).toEqual([])
    expect(warningLines(["Build succeeded.", "    2 Warning(s)", "    0 Error(s)"].join("\n"))).toEqual(["2 Warning(s)"])
    expect(warningLines("Finished with 0 warnings, 0 errors")).toEqual([])
    // numpy prints an array of nothing but nan without a figure in it
    expect(warningLines("[nan nan nan]")).toEqual(["[nan nan nan]"])
    expect(warningLines("[[ nan  inf]")).toHaveLength(1)
    expect(warningLines("checking for nan values")).toEqual([])
  })

  test("what the agent did about a running command reads as a sentence, with the keys that print nothing named", () => {
    const t1 = today(20, 51, 34), t2 = today(20, 52, 40)
    expect(clockTime(t1)).toBe("20:51:34"); expect(clockTime(0)).toBe("")
    expect(clockTime(new Date(2026, 11, 3, 9, 5, 0).getTime(), new Date(2026, 11, 5, 21, 0, 0).getTime())).toBe("3 Dec") // another day says the day
    expect(keysShown("y\n")).toBe('"y⏎"'); expect(keysShown("\x03")).toBe('"Ctrl+C"'); expect(keysShown("q\x1b")).toBe('"qEsc"')
    expect(lookedIn(command({ checks: { count: 1, at: t1 } }), "Codex")).toBe("Codex checked it at 20:51:34")
    expect(lookedIn(command({ checks: { count: 3, at: t2 } }), "Codex")).toBe("Codex checked it 3 times, last at 20:52:40")
    expect(lookedIn(command({ checks: { count: 3, at: t1 }, typed: [{ at: t2, text: "y\n" }] }), "Codex")).toBe('Codex typed "y⏎" at 20:52:40')
    expect(lookedIn(command({ reportedAt: t1 }), "Claude Code")).toBe("Claude Code said it was still running at 20:51:34")
    expect(lookedIn(command())).toBe("")
  })

  test("a time on another day reads as a day in the sentence, not as a clock", () => {
    const { at } = require("../src/ui/transcript") as typeof import("../src/ui/transcript")
    const now = new Date(2026, 11, 5, 21, 0, 0).getTime()
    expect(at(new Date(2026, 11, 5, 20, 51, 34).getTime(), now)).toBe(" at 20:51:34")
    expect(at(new Date(2026, 11, 4, 9, 5, 0).getTime(), now)).toBe(" on 4 Dec")
    expect(at(new Date(2025, 11, 4, 9, 5, 0).getTime(), now)).toBe(" in Dec 2025")
    expect(at(0, now)).toBe("")
  })

  test("on screen, a running command says how long it has run, the last line it printed and what the agent last did, and its time goes on", async () => {
    const item = command({ ts: Date.now() - 65_000, output: "epoch 1 loss 0.52\nepoch 2 loss 0.48\n", checks: { count: 1, at: today(20, 51, 34) } })
    const t = await draw(<ItemView item={item} expanded={false} selected={false} width={70} onToggle={() => {}} agent="Codex" />, 70, 4)
    const first = t.text(), seconds = (screen: string) => Number(/1m (\d+)s/.exec(screen)?.[1])
    expect(first).toContain("python train.py"); expect(first).toMatch(/1m \d+s/)
    expect(first).toContain("epoch 2 loss 0.48"); expect(first).toContain("Codex checked it at 20:51:34"); expect(first).not.toContain("epoch 1")
    await t.press(() => {}, 1100)
    expect(seconds(t.text())).toBeGreaterThan(seconds(first))
  })

  test("opened, a script of many lines shows its first lines above the output, and all of them when it is opened again", async () => {
    const script = `python - <<'EOF'\n${Array.from({ length: 20 }, (_, i) => `print("step ${i + 1}")`).join("\n")}\nEOF`
    const item = command({ title: "python - <<'EOF'", command: script, output: "loaded 3 files\n", typed: [{ at: today(20, 51, 34), text: "y\n" }] })
    const once = await draw(<ItemView item={item} expanded selected={false} width={70} onToggle={() => {}} agent="Codex" />, 70, 30)
    const screen = once.text()
    expect(screen).toContain('print("step 5")'); expect(screen).not.toContain('print("step 6")')
    expect(screen).toContain("… 16 more lines of the command · open this row again to see them")
    expect(screen).toContain('Codex typed "y⏎" at 20:51:34'); expect(screen).toContain("loaded 3 files")
    const whole = await draw(<ItemView item={item} expanded full selected={false} width={70} onToggle={() => {}} agent="Codex" />, 70, 40)
    expect(whole.text()).toContain('print("step 20")'); expect(whole.text()).not.toContain("more lines of the command")
    // with output this short, the second press is still what shows the rest of the command
    const none = { expanded: new Set<string>(), full: new Set<string>() }
    const opened = toggleRow(none, item, "c1"), again = toggleRow(opened, item, "c1")
    expect([opened.full.has("c1"), again.full.has("c1"), toggleRow(again, item, "c1").expanded.has("c1")]).toEqual([false, true, false])
    expect(codeLines("\na\nb\nc\n")).toEqual({ lines: ["a", "b", "c"], more: 0 })
    expect(codeLines(Array(CODE_LINES.from).fill("x").join("\n")).more).toBe(CODE_LINES.from - CODE_LINES.shown)
  })

  test("a command that ended well but warned says so on its row, and opened, shows the first of what it said", async () => {
    const item = command({ status: "ok", exitCode: 0, ts: Date.now() - 3000, endedAt: Date.now(), output: OUTPUT })
    const shut = await draw(<ItemView item={item} expanded={false} selected={false} width={70} onToggle={() => {}} />, 70, 3)
    expect(shut.text()).toContain("exit 0 · 4 warnings")
    const open = await draw(<ItemView item={item} expanded selected={false} width={70} onToggle={() => {}} />, 70, 30)
    const lines = open.text().split("\n").map(line => line.trim())
    expect(lines.slice(1, 5)).toEqual(["4 warnings in the output. The first three:", "/w/train.py:12: RuntimeWarning: invalid value encountered in di…", "epoch 2 loss nan", "Traceback (most recent call last):"])
    const clean = await draw(<ItemView item={command({ status: "ok", exitCode: 0, output: "all 12 tests passed\n" })} expanded={false} selected={false} width={70} onToggle={() => {}} />, 70, 3)
    expect(clean.text()).not.toContain("warning")
  })
})

describe("what a tool row says it did: whose call it is, what runs on after it, and an exit that answers a question", () => {
  const { ItemView, toolHeading } = require("../src/ui/transcript") as typeof import("../src/ui/transcript")
  type Tool = Extract<import("../src/core/types").Item, { kind: "tool" }>
  const command = (over: Partial<Tool> = {}): Tool => ({ kind: "tool", id: "c1", ts: Date.now() - 3000, tool: "shell", toolKind: "exec", title: "python train.py", status: "ok", exitCode: 0, endedAt: Date.now(), ...over })
  const row = (item: Tool, width = 70, height = 6, more: { attached?: boolean; cwd?: string; agent?: string } = {}) =>
    draw(<ItemView item={item} expanded={false} selected={false} width={width} onToggle={() => {}} {...more} />, width, height)
  /** The rows of a drawing, without the room the frame leaves at their ends. */
  const rows = (screen: string) => screen.split("\n").map(line => line.trimEnd()).filter(Boolean)

  test("the heading gives up 'exit 0' first, then the time, and cuts what is left with its mark; the title keeps a few columns", () => {
    const o = { title: "python train.py", status: "exit 0 · 4 warnings", time: "3.1s" }
    expect(toolHeading(70, o)).toEqual({ by: "", title: "python train.py", note: "", side: "exit 0 · 4 warnings  3.1s", status: "exit 0 · 4 warnings" })
    expect(toolHeading(30, o)).toEqual({ by: "", title: "python …", note: "", side: "4 warnings  3.1s", status: "4 warnings" })
    expect(toolHeading(22, o)).toEqual({ by: "", title: "pytho…", note: "", side: "4 warnings", status: "4 warnings" })
    expect(toolHeading(16, o)).toEqual({ by: "", title: "pyt…", note: "", side: "4 war…", status: "4 war…" })
    // At no width is the heading wider than the room it has: the row's padding and mark take five columns, and the
    // arrow before a subagent's name two more. What is said on the right is either worth reading or left out.
    for (const width of [10, 16, 22, 30, 46, 70]) {
      const h = toolHeading(width, { ...o, by: "hyperparameter_sweep_worker", note: "Train the small model" })
      const used = (h.by ? 3 + Bun.stringWidth(h.by) : 2) + Bun.stringWidth(h.title) + (h.note ? 2 + Bun.stringWidth(h.note) : 0) + (h.side ? 1 + Bun.stringWidth(h.side) : 0)
      expect(used).toBeLessThanOrEqual(width - 5)
      expect(h.side === "" || Bun.stringWidth(h.side) >= 3).toBe(true)
    }
  })

  test("a subagent's name stays whole and its command is cut first; a long name is cut to a third of the row", () => {
    const o = { title: "python3 sweep.py --lr 0.1", by: "sweep_a", time: "2.0s" }
    expect(toolHeading(70, o)).toMatchObject({ by: "sweep_a", title: "python3 sweep.py --lr 0.1" })
    expect(toolHeading(30, o)).toMatchObject({ by: "sweep_a", title: "python3 s…", side: "2.0s" })
    expect(toolHeading(40, { ...o, by: "hyperparameter_sweep_worker" })).toMatchObject({ by: "hyperpara…", title: "python3 sweep.py…" })
    // what a command is for is said beside it when the title is whole and there is room
    expect(toolHeading(70, { title: "pytest -q", note: "Run the unit tests", time: "1.2s" }).note).toBe("Run the unit tests")
    expect(toolHeading(30, { title: "pytest -q", note: "Run the unit tests", time: "1.2s" }).note).toBe("Run the …")
    expect(toolHeading(22, { title: "pytest -q", note: "Run the unit tests", time: "1.2s" }).note).toBe("")
  })

  test("in a pane 16 columns wide nothing is cut at the edge: the title and the last line of output end in their mark", async () => {
    const t = await row(command({ status: "running", exitCode: undefined, endedAt: undefined, ts: Date.now() - 65_000, output: "epoch 2 loss 0.48\n", checks: { count: 1, at: Date.now() } }), 16, 3, { agent: "Codex" })
    const screen = rows(t.text())
    expect(screen[0]).toContain("python tra…"); expect(screen[1]).toContain("epoch 2 lo…")
    // what the agent last did gives way to the output in a row this narrow
    expect(t.text()).not.toContain("Codex")
    for (const line of t.text().split("\n")) expect(Bun.stringWidth(line)).toBeLessThanOrEqual(16)
  })

  test("a subagent's own call is marked with its name, once, also when the agent's title names it", async () => {
    const t = await row(command({ title: "↳ sweep_a: python3 sweep.py --lr 0.1", by: "sweep_a" }), 70, 2)
    const screen = rows(t.text())[0]!
    expect(screen).toContain("↳ sweep_a $ python3 sweep.py --lr 0.1"); expect(screen.split("sweep_a")).toHaveLength(2)
    // what it reported back is its row too, without a second arrow after its name
    const reported = rows((await row(command({ tool: "subagent", toolKind: "agent", title: "↳ sweep_a reported: found no matches", by: "sweep_a" }), 70, 2)).text())[0]!
    expect(reported).toContain("↳ sweep_a · reported: found no matches")
  })

  test("the call that started a subagent shows it: its state, how long, what it was asked, its counts and what it last said", async () => {
    const sub = command({ id: "s1", tool: "subagent", toolKind: "agent", title: "Subagent: Run the sweep", ts: Date.now() - 125_000, subagent: {
      name: "sweep_a", state: "running", task: "Run the learning-rate sweep for 0.1 and 0.01", model: "gpt-5", tokens: 12_400, tools: 7, lastAt: Date.now() - 2000, said: "Started the second run",
    } })
    const live = rows((await row(sub, 70, 5)).text())
    expect(live[0]).toMatch(/sweep_a\s+working  2m \d+s$/)
    expect(live[1]).toContain("Task: Run the learning-rate sweep for 0.1 and 0.01")
    expect(live[2]).toMatch(/^\s*gpt-5 · 12k tokens · 7 tools · last heard at \d\d:\d\d:\d\d$/)
    expect(live[3]).toContain("Last said: Started the second run")
    // finished, it says so and how long it worked
    const done = rows((await row({ ...sub, subagent: { ...sub.subagent!, state: "completed", lastAt: sub.ts + 95_000 } }, 70, 5)).text())
    expect(done[0]).toMatch(/sweep_a\s+finished  1m 35s$/); expect(done.join("\n")).not.toContain("last heard")
    // with its agent's process gone nobody can say how it stands, and the row does not pretend to
    const unheard = rows((await row(sub, 70, 5, { attached: false })).text())
    expect(unheard[0]).toMatch(/\? sweep_a\s+no report/); expect(unheard[0]).not.toContain("working")
  })

  test("a command left running in the background says so, for how long, and where its output goes; one that was killed says that", async () => {
    const started = Date.now() - 250_000
    const job = command({ id: "j1", title: "python train.py > logs/train.log 2>&1 &", ts: started, endedAt: started + 1000, job: { id: "bg1", state: "running", outputFile: "/w/proj/logs/train.log", startedAt: started } })
    const live = rows((await row(job, 70, 3, { cwd: "/w/proj" })).text())
    expect(live[0]).toMatch(/in the background  4m 1\ds$/); expect(live[1]).toContain("Output: logs/train.log")
    const killed = rows((await row({ ...job, job: { ...job.job!, state: "killed", endedAt: started + 240_000 } }, 70, 3, { cwd: "/w/proj" })).text())
    expect(killed[0]).toMatch(/killed  4m$/)
  })

  test("a tool the agent never said the end of is a question mark and 'no report': neither done nor failed", async () => {
    const screen = rows((await row(command({ status: "unreported", exitCode: undefined }), 70, 2)).text())[0]!
    expect(screen).toMatch(/^\s*\? python train\.py\s+no report  3\.0s$/); expect(screen).not.toContain("✗")
  })

  test("rg that found nothing is not a failure: its row says 'no match', and a command that failed still says its exit", async () => {
    const rg = rows((await row(command({ title: "rg no_such_pattern_xyz .", status: "error", exitCode: 1, output: "" }), 70, 2)).text())[0]!
    expect(rg).toMatch(/\$ rg no_such_pattern_xyz \.\s+no match  3\.0s$/); expect(rg).not.toContain("✗"); expect(rg).not.toContain("exit 1")
    const make = rows((await row(command({ title: "make", status: "error", exitCode: 2 }), 70, 2)).text())[0]!
    expect(make).toMatch(/✗ make\s+exit 2  3\.0s$/)
  })

  test("what Claude Code says a command is for is shown beside it, and under it while it runs", async () => {
    const bash = command({ tool: "Bash", title: "pytest -q", input: { command: "pytest -q", description: "Run the unit tests" } })
    expect(rows((await row(bash, 70, 2)).text())[0]).toMatch(/\$ pytest -q  Run the unit tests\s+3\.0s$/)
    const running = rows((await row({ ...bash, status: "running", exitCode: undefined, endedAt: undefined }, 70, 3)).text())
    expect(running[0]).not.toContain("Run the unit tests"); expect(running[1]).toContain("Run the unit tests")
  })
})

describe("what agents write, as it reads", () => {
  const { ItemView } = require("../src/ui/transcript") as typeof import("../src/ui/transcript")
  const { ActivityPane, FilePane, messageHead, messageLines, runHead } = require("../src/ui/other-panes") as typeof import("../src/ui/other-panes")
  const BOLD_BIT = 1

  test("a heading stands out from the text under it: bold at every level, and in the accent colour at the first two", async () => {
    const item = { kind: "assistant" as const, id: "a1", ts: 1, text: "## The plan\n\nbody text here\n\n### Step one\n\nmore body" }
    const t = await draw(<ItemView item={item} expanded={false} selected={false} width={60} onToggle={() => {}} />, 60, 14)
    await t.press(() => {}, 150) // headings are styled once the text has been parsed
    const spans = t.captureSpans().lines.flatMap(l => l.spans).filter(sp => sp.text.trim())
    const of = (text: string) => { const sp = spans.find(x => x.text.includes(text)); if (!sp) throw new Error(`"${text}" is not on screen`); return { bold: (sp.attributes & BOLD_BIT) !== 0, colour: sp.fg.toInts().slice(0, 3).join(",") } }
    const body = of("body text here"), h2 = of("The plan"), h3 = of("Step one")
    expect(body.bold).toBe(false)
    expect(h2.bold).toBe(true); expect(h2.colour).not.toBe(body.colour)
    expect(h3.bold).toBe(true); expect(h3.colour).toBe(body.colour) // a smaller heading is told by weight alone: a long answer is not a wall of colour
    expect(t.text()).not.toContain("##") // the marks themselves are not shown
  })

  test("a message between agents shows the task, not the standing instructions in front of it, and no markup", () => {
    const task = 'You are "implementer" in the Rogue Scientist workflow "Implement, then review". If you cannot proceed without a person, reply with <roguescientist-blocker>reason</roguescientist-blocker>.\n\nAdd a TTL to the cache.\n\nRequest:\n\nmake it configurable'
    const shown = messageLines(task, 60)
    expect(shown.lines[0]).toBe("Add a TTL to the cache."); expect(shown.cut).toBe(false)
    expect(shown.lines.join("\n")).toContain("make it configurable"); expect(shown.lines.join("\n")).not.toContain("You are"); expect(shown.lines.join("\n")).not.toContain("roguescientist-blocker")
    const result = messageLines("## Done\n\n**All** four tests pass.\n\n<roguescientist-blocker>I need the API key</roguescientist-blocker>", 60)
    expect(result.lines).toContain("Done"); expect(result.lines).toContain("All four tests pass.")
    expect(result.lines.join("\n")).toContain("Blocked: I need the API key"); expect(result.lines.join("\n")).not.toMatch(/[<>*#]/)
    // a long one is cut by rows, and says so, instead of ending in the middle of a word
    const long = messageLines(Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of the report.`).join("\n\n"), 60)
    expect(long.cut).toBe(true); expect(long.lines.length).toBeLessThan(12); expect(long.lines[0]).toBe("Line 1 of the report.")
    expect(messageLines("short", 60)).toEqual({ lines: ["short"], cut: false })
  })

  test("the line over a message between agents never ends in half a time, and the line over a run never in half a count", () => {
    const m = { from: "reviewer", to: "implementer", type: "request_changes", step: "review", ts: new Date(2026, 0, 5, 7, 9, 48).getTime() }
    const over = (w: number) => { const h = messageHead(m, w); return `${h.from} → ${h.to}${h.rest ? `  ${h.rest}` : ""}` }
    expect(over(59)).toBe("reviewer → implementer  request_changes · review · 07:09:48") // exactly the room it needs
    expect(over(58)).toBe("reviewer → implementer  request_changes · review") // one column less: the time is left out, not cut to "07:09:4"
    expect(over(47)).toBe("reviewer → implementer  request_changes")
    expect(over(38)).toBe("reviewer → implementer  request_chang…") // what is cut carries the mark
    expect(over(14)).toBe("reviewer → im…") // the narrowest pane there is: who to whom, marked
    expect(messageHead({ ...m, step: undefined }, 80).rest).toBe("request_changes · 07:09:48")
    for (let w = 5; w <= 90; w++) {
      const line = over(w)
      expect(Bun.stringWidth(line)).toBeLessThanOrEqual(w)
      if (/\d/.test(line)) expect(line.endsWith("07:09:48")).toBe(true) // nothing else in it has a digit: a time is whole or absent
    }
    const run = { name: "Implement, then review", status: "running", messages: 3 }
    const top = (w: number, r = run) => { const h = runHead(r, 5, w); return `${h.name}  ${h.status}${h.counts ? `  ${h.counts}` : ""}` }
    expect(top(62)).toBe("Implement, then review  running  5 messages · 3 between agents")
    expect(top(61)).toBe("Implement, then review  running  5 messages")
    expect(top(42)).toBe("Implement, then review  running") // "5 messag…" is not a count
    expect(top(30)).toBe("Implement, then revi…  running") // the name gives way before how the run stands
    expect(top(80, { ...run, messages: 0 })).toBe("Implement, then review  running  5 messages")
    expect(runHead(run, 1, 80).counts).toBe("1 message · 3 between agents")
    for (let w = 14; w <= 90; w++) expect(Bun.stringWidth(top(w))).toBeLessThanOrEqual(w)
  })

  test("a file that is not there is said in words, not as the system reports it", async () => {
    const t = await draw(<ActiveContext.Provider value={true}><FilePane path="/nonexistent-roguescientist-test/src/nope.ts" width={70} height={8} /></ActiveContext.Provider>, 70, 8)
    expect(t.text()).toContain("No such file: /nonexistent-roguescientist-test/src/nope.ts"); expect(t.text()).not.toContain("ENOENT")
  })

  test("a long line of a previewed file is continued on the next row under one line number, not cut at the pane's edge", async () => {
    const file = join(home, "long-line.txt")
    writeFileSync(file, "first\nalpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau upsilon the-end-of-the-line\nlast\n")
    const t = await draw(<ActiveContext.Provider value={true}><box width={50} height={10}><FilePane path={file} width={50} height={10} /></box></ActiveContext.Provider>, 50, 10)
    await t.press(() => {}, 100)
    const rows = t.text().split("\n").map(r => r.trimEnd())
    expect(t.text()).toContain("the-end-of-the-line") // all of the line is on screen
    const second = rows.findIndex(r => /^\s*2 alpha beta/.test(r)), third = rows.findIndex(r => /^\s*3 last$/.test(r))
    expect(second).toBeGreaterThan(-1); expect(third).toBeGreaterThan(second + 1) // it took more than one row
    for (const row of rows.slice(second + 1, third)) expect(row).toMatch(/^\s+[a-z]/) // and the rows it continues on carry no number of their own
    for (const row of rows) expect(Bun.stringWidth(row)).toBeLessThanOrEqual(50)
  })

  /** A collaboration pane over a run that is under way, with just enough of the application around it. */
  async function activity(active: boolean, messages: Array<{ from: string; to: string; body: string }>, elsewhere = false, ended?: { status: string; note?: string }) {
    const calls = { asked: [] as any[], cancelled: [] as string[], toasts: [] as string[], again: [] as string[], shown: [] as unknown[][] }
    const run = { id: "run1", name: "Parallel, then compare", status: ended?.status ?? "running", note: ended?.note, input: "compare the two parsers", messages: 0, steps: [
      { id: "first", agent: "first", status: ended ? "cancelled" : "running", attempts: 1, rounds: 0 }, { id: "second", agent: "second", status: ended ? "cancelled" : "running", attempts: 1, rounds: 0 }, { id: "compare", agent: "first", status: ended ? "cancelled" : "pending", attempts: 0, rounds: 0 }] }
    const app: any = {
      keys: { leader: "ctrl+g" }, confirm: (o: any) => calls.asked.push(o), toast: (text: string) => calls.toasts.push(text),
      collab: { get: (id: string) => (id === "run1" ? run : undefined), runsElsewhere: () => elsewhere, list: () => [run], cancel: async (id: string) => { calls.cancelled.push(id) }, retry: (id: string) => { calls.again.push(id); return { id: "run2" } } },
      workspace: { setContent: (...a: unknown[]) => { calls.shown.push(a) } },
      lab: { bus: { subscribe: () => () => {}, version: () => 0 }, store: { collabMessages: () => messages.map((m, i) => ({ id: `m${i}`, ts: 1_700_000_000_000 + i, type: "task", step: "first", ...m })) } },
    }
    const t = await draw(<AppContext.Provider value={app}><ActiveContext.Provider value={active}><box width={80} height={20}><ActivityPane paneId="pane7" runId="run1" width={80} height={20} /></box></ActiveContext.Provider></AppContext.Provider>, 80, 20)
    return { ...t, calls }
  }

  test("stopping a run that several agents are working on asks first, and the way out of the question is not called Cancel", async () => {
    const t = await activity(true, [{ from: "roguescientist", to: "first", body: "compare the two parsers" }])
    expect(t.text()).toContain("1 message"); expect(t.text()).not.toContain("1 messages")
    expect(t.text()).toContain("X stop this run")
    await t.press(() => t.mockInput.pressKey("x"), 20)
    expect(t.calls.cancelled).toEqual([]) // nothing was stopped by the key alone
    expect(t.calls.asked.length).toBe(1)
    const asked = t.calls.asked[0]
    expect(asked.title).toBe("Stop this run?"); expect(asked.confirm).toBe("Stop the run"); expect(asked.cancel).toBe("Keep running")
    expect(asked.body).toContain("2 agents are working on it and will be stopped")
    asked.onConfirm(); expect(t.calls.cancelled).toEqual(["run1"])
  })

  test("a run another Rogue Scientist is carrying out can be watched but is not offered for stopping, and X says where it can be stopped", async () => {
    const t = await activity(true, [{ from: "roguescientist", to: "first", body: "compare the two parsers" }], true)
    expect(t.text()).toContain("This run is being carried out in another Rogue Scientist window or command.")
    expect(t.text()).not.toContain("X stop this run")
    await act(async () => { t.mockInput.pressKey("x"); await sleep(30) })
    expect(t.calls.asked).toEqual([]); expect(t.calls.cancelled).toEqual([])
    expect(t.calls.toasts).toEqual(["Not stopped. This run is being carried out in another Rogue Scientist window or command. It can only be stopped there."])
  })

  test("a run that could not start says why, whole, and R runs the same work again in this view", async () => {
    const why = "Nothing was started. Separate worktrees need a git repository, and ~/code/webshop is not inside one. Start the run inside a git repository, or let the agents share the directory."
    const t = await activity(true, [], false, { status: "failed", note: why })
    // over as many rows as it needs, because its end is what to do. A path may be broken at a slash, so the rows are compared without their spaces.
    expect(t.text().replace(/\s+/g, "")).toContain(why.replace(/\s+/g, ""))
    expect(t.text()).toContain("R run again"); expect(t.text()).not.toContain("X stop this run")
    await t.press(() => t.mockInput.pressKey("x"), 20)
    expect(t.calls.asked).toEqual([]) // nothing is running, so there is nothing to stop
    await t.press(() => t.mockInput.pressKey("r"), 20)
    expect(t.calls.again).toEqual(["run1"])
    expect(t.calls.shown).toEqual([["pane7", { type: "activity", runId: "run2" }]]) // the view goes over to the new run
  })

  test("a run that is under way is not run again by R", async () => {
    const t = await activity(true, [{ from: "roguescientist", to: "first", body: "a" }])
    await t.press(() => t.mockInput.pressKey("r"), 20)
    expect(t.calls.again).toEqual([]); expect(t.calls.shown).toEqual([])
  })

  test("a pane that does not have the keyboard does not offer its keys", async () => {
    const t = await activity(false, [{ from: "roguescientist", to: "first", body: "a" }, { from: "first", to: "roguescientist", body: "b" }])
    expect(t.text()).toContain("2 messages"); expect(t.text()).not.toContain("X stop this run")
    await t.press(() => t.mockInput.pressKey("x"), 20)
    expect(t.calls.asked).toEqual([])
  })
})

describe("the inbox", () => {
  const { flatRows, inboxEntries, rowsStart } = require("../src/ui/overlays/inbox-rows") as typeof import("../src/ui/overlays/inbox-rows")
  const { Inbox, ANSWERED_ELSEWHERE } = require("../src/ui/overlays/inbox") as typeof import("../src/ui/overlays/inbox")
  const { ARM_MS, NOT_ANSWERED } = require("../src/ui/session-pane") as typeof import("../src/ui/session-pane")
  type Attention = import("../src/core/types").AttentionItem
  let n = 0
  const began = Date.now() - 10_000
  /** Each one a moment later than the one before, as they would arrive. */
  const note = (kind: Attention["kind"], sessionId: string, more: Partial<Attention> = {}): Attention => ({ id: `a${++n}`, sessionId, kind, title: `${kind} in ${sessionId}`, createdAt: began + n, state: "open", ...more })
  /** A permission request whose text is `lines` lines long. */
  const ask = (sessionId: string, lines = 3, more: Partial<Attention> = {}): Attention => {
    const id = `r${++n}`
    const request = { id, tool: "Bash", toolKind: "exec" as const, title: `Run step ${id}`, detail: Array.from({ length: lines }, (_, i) => `echo line ${i + 1} of ${id}`).join("\n"), options: [{ id: "yes", label: "Allow once", kind: "allow" as const }, { id: "no", label: "Deny", kind: "deny" as const }] }
    return note("permission", sessionId, { title: request.title, request, ...more })
  }

  test("what needs the person is first, then what failed, what is running, what finished and what was dealt with", () => {
    const list = [note("completed", "s4"), note("failed", "s3"), ask("s1"), note("question", "s2"), note("failed", "s5", { state: "dismissed" })].reverse() // newest first, as the lab keeps them
    const entries = inboxEntries(list, [{ id: "s6", since: 5 }])
    expect(entries.map(e => `${e.group}:${e.sessionId}`)).toEqual(["needs:s2", "needs:s1", "failed:s3", "working:s6", "finished:s4", "earlier:s5"])
    expect(flatRows(entries).map(r => ("head" in r ? `${r.head} ${r.count}` : r.index))).toEqual(["needs 2", 0, 1, "failed 1", 2, "working 1", 3, "finished 1", 4, "earlier 1", 5])
  })

  test("a conversation that failed three times is one row, and two requests from one conversation stay two", () => {
    const fails = [note("failed", "s1", { detail: "first" }), note("failed", "s1", { detail: "second" }), note("failed", "s1", { detail: "third" })]
    const asks = [ask("s2"), ask("s2")]
    const entries = inboxEntries([...asks, ...fails].reverse(), [])
    expect(entries.map(e => [e.group, e.items.length])).toEqual([["needs", 1], ["needs", 1], ["failed", 3]])
    const failed = entries[2]!
    expect(failed.id).toBe("failed:s1"); expect(failed.items.map(a => a.detail)).toEqual(["third", "second", "first"]); expect(failed.at).toBe(fails[2]!.createdAt)
    // finished turns of one conversation are one row as well, and so is what was dealt with earlier
    const done = inboxEntries([note("completed", "s3"), note("completed", "s3"), note("failed", "s4", { state: "resolved" }), note("failed", "s4", { state: "dismissed" })], [])
    expect(done.map(e => [e.id, e.items.length])).toEqual([["finished:s3", 2], ["earlier:failed:s4", 2]])
  })

  test("a conversation that waits for an answer is not listed as working as well, and an entry keeps its name while others arrive", () => {
    const first = ask("s1")
    const before = inboxEntries([first], [{ id: "s1", since: 1 }, { id: "s2", since: 2 }])
    expect(before.map(e => e.id)).toEqual([first.id, "working:s2"])
    const after = inboxEntries([ask("s3"), note("failed", "s2"), first], [{ id: "s1", since: 1 }, { id: "s2", since: 2 }])
    expect(after.map(e => e.id)).toContain(first.id); expect(after.findIndex(e => e.id === first.id)).toBe(1) // it moved down a row and is still the same entry
    // only so many of the things already dealt with are kept in view
    expect(inboxEntries(Array.from({ length: 50 }, (_, i) => ask(`old${i}`, 1, { state: "resolved" })), []).length).toBe(30)
  })

  test("the rows drawn always include the chosen entry, with its group's heading when it is the first of the group", () => {
    const entries = inboxEntries([...Array.from({ length: 6 }, (_, i) => ask(`n${i}`)), ...Array.from({ length: 6 }, (_, i) => note("failed", `f${i}`)), ...Array.from({ length: 6 }, (_, i) => note("completed", `d${i}`))], [])
    const rows = flatRows(entries)
    expect(rows.length).toBe(21); expect(rowsStart(rows, 0, 30)).toBe(0) // everything fits: nothing to scroll
    for (const count of [2, 3, 4, 6, 9]) for (let chosen = 0; chosen < entries.length; chosen++) {
      const start = rowsStart(rows, chosen, count), shown = rows.slice(start, start + count)
      const at = shown.findIndex(r => "entry" in r && r.index === chosen)
      expect(at).toBeGreaterThanOrEqual(0); expect(start).toBeGreaterThanOrEqual(0); expect(start + count).toBeLessThanOrEqual(rows.length)
      const firstOfGroup = chosen === 0 || entries[chosen - 1]!.group !== entries[chosen]!.group
      if (firstOfGroup) expect("head" in shown[at - 1]!).toBe(true)
    }
  })

  /** The inbox over a stand-in for the application, which records what the inbox asks of it. */
  async function inbox(attention: Attention[], sessions: Record<string, { title: string; status?: string; items?: unknown[]; /** its project folder */ cwd?: string }>, size = { w: 110, h: 36 },
    opts: { /** conversations whose request waits in another Rogue Scientist process */ elsewhere?: string[]; /** the request is gone by the time the answer arrives */ withdrawn?: boolean; /** the workspace has no room */ noRoom?: string } = {}) {
    const calls = { answered: [] as string[][], resolved: [] as string[][], sent: [] as string[][], opened: [] as string[], toasts: [] as string[], closed: 0, asked: [] as Array<{ title: string; body: string; confirm: string; cancel?: string }> }
    const listeners = new Set<() => void>()
    let version = 0
    const changed = () => { version++; for (const fn of [...listeners]) fn() }
    const live = new Map(Object.entries(sessions).map(([id, s]) => [id, { record: { id, title: s.title, provider: "sim", status: s.status ?? "idle", updatedAt: Date.now(), ...(s.cwd ? { cwd: s.cwd } : {}) }, items: s.items ?? [], pending: [], backlog: [], turnStartedAt: s.status === "working" ? Date.now() - 5000 : undefined }]))
    const lab: any = {
      bus: { subscribe: (_topic: string, fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn) } }, version: () => version },
      attention,
      activeSessions: () => [...live.values()],
      // a request waits in the process that was asked: there it is among the conversation's pending requests, anywhere else only in the inbox
      session: (id: string) => { const s = live.get(id); return s && { ...s, pending: opts.elsewhere?.includes(id) ? [] : lab.attention.filter((a: Attention) => a.sessionId === id && a.kind === "permission" && a.state === "open" && a.request).map((a: Attention) => a.request) } },
      providers: new Map([["sim", { name: "Sim Agent" }]]),
      respondPermission: async (sid: string, rid: string, oid: string) => {
        if (opts.withdrawn) return false
        calls.answered.push([sid, rid, oid]); lab.attention = lab.attention.map((a: Attention) => (a.request?.id === rid ? { ...a, state: "resolved", resolution: oid } : a)); changed()
        return true
      },
      resolveAttention: (id: string, resolution: string, state = "resolved") => { calls.resolved.push([id, resolution, state]); lab.attention = lab.attention.map((a: Attention) => (a.id === id ? { ...a, state, resolution } : a)); changed() },
      send: async (id: string, text: string) => { calls.sent.push([id, text]) },
    }
    const app: any = { lab, workspace: { openSession: (id: string) => { if (opts.noRoom) return { refused: opts.noRoom }; calls.opened.push(id); return undefined }, focused: undefined }, close: () => { calls.closed++ }, toast: (text: string) => calls.toasts.push(text), did: didSaying(calls.toasts), keys: {},
      confirm: (o: { title: string; body: string; confirm: string; cancel?: string }) => { calls.asked.push({ title: o.title, body: o.body, confirm: o.confirm, cancel: o.cancel }) } }
    const t = await draw(<AppContext.Provider value={app}><Inbox W={size.w} H={size.h} /></AppContext.Provider>, size.w, size.h)
    const lines = () => t.text().split("\n").map(l => l.replace(/[│╭╮╰╯]/g, " ").trim())
    return {
      ...t, calls, lab, lines,
      key: (k: string) => t.press(() => t.mockInput.pressKey(k as any), 20),
      arrive: (a: Attention) => t.press(() => { lab.attention = [a, ...lab.attention]; changed() }, 20),
      /** The row the cursor is on. */
      cursor: () => lines().find(l => l.startsWith("▸")) ?? "",
      footer: () => lines().filter(l => l && !/^─+$/.test(l)).at(-1) ?? "",
    }
  }

  test("on screen the groups stand in that order, each under a heading with its count, and the cursor starts on what needs an answer", async () => {
    const t = await inbox([note("completed", "s4", { title: "Tidy the docs finished", detail: "All pages now build." }), note("failed", "s3", { title: "Fix the parser failed", detail: "upstream returned 503" }), ask("s1")].reverse(), {
      s1: { title: "Edit the cache" }, s3: { title: "Fix the parser" }, s4: { title: "Tidy the docs" },
      s6: { title: "Run the suite", status: "working", items: [{ kind: "user", id: "u", ts: 1, text: "run every test", source: "user" }, { kind: "tool", id: "t", ts: 2, tool: "Bash", toolKind: "exec", title: "bun test", status: "running" }] },
    })
    const heads = t.lines().filter(l => /^(Needs you|Failed|Working|Finished|Earlier)\s+\d+$/.test(l)).map(l => l.replace(/\s+/g, " "))
    expect(heads).toEqual(["Needs you 1", "Failed 1", "Working 1", "Finished 1"])
    expect(t.cursor()).toContain("Permission"); expect(t.cursor()).toContain("Edit the cache")
    const screen = t.text()
    expect(screen).toContain("Inbox"); expect(screen).toContain("3 open")
    expect(screen).toMatch(/Failed\s+upstream returned 503\s+Fix the parser/)   // the row says what went wrong, not the conversation's name twice
    expect(screen).toMatch(/Finished\s+All pages now build\.\s+Tidy the docs/)
    expect(screen).toMatch(/Working\s+bun test\s+Run the suite\s+5s/)           // what it is doing and for how long
    expect(t.footer()).toContain("A allow once"); expect(t.footer()).toContain("D deny")
  })

  test("A answers the request that was being read, also when a newer one has arrived above it", async () => {
    const first = ask("s1")
    const t = await inbox([first], { s1: { title: "Edit the cache" }, s2: { title: "Edit the parser" } })
    expect(t.cursor()).toContain("Edit the cache")
    const second = ask("s2")
    await t.arrive(second)
    expect(t.text()).toContain("2 open"); expect(t.cursor()).toContain("Edit the cache")
    expect(t.lines().findIndex(l => l.includes("Edit the parser"))).toBeLessThan(t.lines().findIndex(l => l.startsWith("▸"))) // the newer one is listed first
    await t.key("a")
    expect(t.calls.answered).toEqual([["s1", first.request!.id, "yes"]])
    expect(t.cursor()).toContain("Edit the parser") // and the cursor went on to the one that is still open
    // a key held down, or pressed twice, was meant for the first request: the next one is not answered by it
    await t.key("a")
    await t.key("d")
    expect(t.calls.answered).toEqual([["s1", first.request!.id, "yes"]]); expect(t.text()).toContain("1 open")
    await t.press(() => {}, ARM_MS + 50)
    await t.key("d")
    expect(t.calls.answered).toEqual([["s1", first.request!.id, "yes"], ["s2", second.request!.id, "no"]])
  })

  test("a request too long to read here cannot be allowed here: A says where to read it, D still denies it", async () => {
    const long = ask("s1", 80)
    const t = await inbox([long], { s1: { title: "Publish everything" } })
    const screen = t.text()
    expect(screen).toMatch(/… \d+ more lines · ⏎ to read all of it in the conversation/); expect(screen).toContain(`echo line 1 of ${long.request!.id}`); expect(screen).not.toContain(`echo line 80 of`)
    expect(t.footer()).not.toContain("allow"); expect(t.footer()).toContain("D deny")
    await t.key("a")
    expect(t.calls.answered).toEqual([]); expect(t.calls.toasts.join(" ")).toContain("longer than fits here")
    await t.key("RETURN")
    expect(t.calls.opened).toEqual(["s1"]); expect(t.calls.closed).toBe(1)
    await t.key("d")
    expect(t.calls.answered).toEqual([["s1", long.request!.id, "no"]])
  })

  test("a request that fits is given the rows it needs, however long the list of earlier things is", async () => {
    const wanted = ask("s1", 14)
    const t = await inbox([wanted, ...Array.from({ length: 30 }, (_, i) => note("completed", `old${i}`, { state: "dismissed", title: `Old thing ${i}` }))], { s1: { title: "Edit the cache" } })
    const screen = t.text()
    expect(screen).toContain(`echo line 1 of ${wanted.request!.id}`); expect(screen).toContain(`echo line 14 of ${wanted.request!.id}`); expect(screen).not.toContain("more lines")
    expect(t.footer()).toContain("A allow once")
    await t.key("a")
    expect(t.calls.answered).toEqual([["s1", wanted.request!.id, "yes"]])
  })

  test("failures of one conversation are one row: R sends its last message again, X dismisses every one of them", async () => {
    const fails = () => [note("failed", "s1", { title: "Fix the parser failed", detail: "first" }), note("failed", "s1", { title: "Fix the parser failed", detail: "second" }), note("failed", "s1", { title: "Fix the parser failed", detail: "third: upstream returned 503" })].reverse()
    const sessions = { s1: { title: "Fix the parser", status: "error", items: [{ kind: "user", id: "u1", ts: 1, text: "an older message", source: "user" }, { kind: "user", id: "u2", ts: 2, text: "fix the parser please", source: "user" }] } }
    const a = fails()
    const t = await inbox(a, sessions)
    expect(t.lines().filter(l => l.includes("Fix the parser")).length).toBe(1)
    expect(t.cursor()).toMatch(/Failed\s+3 times · third: upstream returned 503/); expect(t.text()).toContain("3 times, latest shown"); expect(t.footer()).toContain("R retry")
    await t.key("r")
    expect(t.calls.sent).toEqual([["s1", "fix the parser please"]])
    expect(t.calls.resolved.map(r => r.slice(1))).toEqual([["Retried", "resolved"], ["Retried", "resolved"], ["Retried", "resolved"]]); expect(new Set(t.calls.resolved.map(r => r[0]))).toEqual(new Set(a.map(x => x.id)))
    const b = fails()
    const u = await inbox(b, sessions)
    await u.key("x")
    expect(u.calls.resolved.map(r => r.slice(1))).toEqual([["Dismissed", "dismissed"], ["Dismissed", "dismissed"], ["Dismissed", "dismissed"]]); expect(u.calls.sent).toEqual([])
    expect(u.text()).toContain("nothing new"); expect(u.lines().some(l => /^Earlier\s+1$/.test(l))).toBe(true)
  })

  test("a permission is answered, never dismissed; C clears what finished and nothing else; Enter goes to the conversation", async () => {
    const wants = ask("s1")
    const t = await inbox([wants, note("completed", "s2", { title: "Tidy the docs finished" }), note("completed", "s3", { title: "Sort the imports finished" }), note("failed", "s4", { title: "Fix the parser failed", detail: "503" })], {
      s1: { title: "Edit the cache" }, s2: { title: "Tidy the docs" }, s3: { title: "Sort the imports" }, s4: { title: "Fix the parser" },
    })
    await t.key("x")
    expect(t.calls.resolved).toEqual([]); expect(t.calls.answered).toEqual([]); expect(t.calls.toasts.join(" ")).toContain("cannot be dismissed")
    await t.key("c")
    expect(t.calls.resolved.map(r => r[1])).toEqual(["Cleared", "Cleared"]); expect(t.text()).toContain("2 open") // the request and the failure are still there
    expect(t.cursor()).toContain("Edit the cache")
    await t.key("ARROW_DOWN")
    expect(t.cursor()).toContain("Fix the parser"); expect(t.footer()).toContain("R retry"); expect(t.footer()).not.toContain("allow")
    await t.key("a") // A and D do nothing on a row that is not a request
    await t.key("d")
    expect(t.calls.answered).toEqual([])
    await t.key("RETURN")
    expect(t.calls.opened).toEqual(["s4"]); expect(t.calls.closed).toBe(1)
  })

  test("a request that waits in another Rogue Scientist window is read here and answered there: no answer key is offered, and A, D and X say where", async () => {
    const theirs = ask("s1"), ours = ask("s2")
    const t = await inbox([ours, theirs], { s1: { title: "Edit the cache", status: "waiting" }, s2: { title: "Edit the parser", status: "waiting" } }, undefined, { elsewhere: ["s1"] })
    await t.key("ARROW_DOWN")
    expect(t.cursor()).toContain("Edit the cache")
    expect(t.footer()).not.toContain("allow"); expect(t.footer()).not.toContain("deny"); expect(t.footer()).toContain("⏎ go to conversation")
    expect(t.lines()).toContain(ANSWERED_ELSEWHERE) // said whole, on a line of its own above what is asked
    expect(t.text()).toContain(`echo line 1 of ${theirs.request!.id}`) // what is asked can still be read
    for (const k of ["a", "d", "x"]) await t.key(k)
    expect(t.calls.answered).toEqual([]); expect(t.calls.resolved).toEqual([])
    expect(t.calls.toasts).toEqual([ANSWERED_ELSEWHERE, ANSWERED_ELSEWHERE, ANSWERED_ELSEWHERE])
    expect(t.cursor()).toContain("Edit the cache") // nothing was decided, so the cursor did not go on
    // the one that waits here is answered as always
    await t.key("ARROW_UP")
    expect(t.footer()).toContain("A allow once"); expect(t.lines()).not.toContain(ANSWERED_ELSEWHERE)
    await t.key("d")
    expect(t.calls.answered).toEqual([["s2", ours.request!.id, "no"]])
  })

  test("an answer that arrives after the request was withdrawn is not passed off as given", async () => {
    const wants = ask("s1")
    const t = await inbox([wants], { s1: { title: "Edit the cache", status: "waiting" } }, undefined, { withdrawn: true })
    await t.key("a")
    expect(t.calls.answered).toEqual([]); expect(t.calls.toasts).toEqual([NOT_ANSWERED])
  })

  test("Enter with no room to show the conversation leaves the inbox open and says why", async () => {
    const noRoom = "No room for another pane in this tab. Close a pane or make the terminal larger."
    const t = await inbox([note("failed", "s1", { title: "Fix the parser failed", detail: "503" })], { s1: { title: "Fix the parser" } }, undefined, { noRoom })
    await t.key("RETURN")
    expect(t.calls.opened).toEqual([]); expect(t.calls.closed).toBe(0); expect(t.calls.toasts).toEqual([noRoom])
    expect(t.cursor()).toContain("Fix the parser")
  })

  test("what an agent wrote is read as text, without its Markdown marks; an error keeps every character", async () => {
    const reply = "Here is **what I found** in `src/app.ts`.\n\n```ts\nstart({ port: 4000 })\n```\n\n## Next\n\n* Add a health check"
    const t = await inbox([note("completed", "s1", { title: "Read the app finished", detail: reply }), note("failed", "s2", { title: "Clean up failed", detail: "rm **/*.tmp: no matches for `**/*.tmp`" })].reverse(), { s1: { title: "Read the app" }, s2: { title: "Clean up" } })
    expect(t.cursor()).toContain("rm **/*.tmp: no matches for `**/*.tmp`") // the failure is first, and is shown as it was reported
    await t.key("ARROW_DOWN")
    expect(t.cursor()).toMatch(/Finished\s+Here is what I found in src\/app\.ts\.\s+Read the app/)
    const under = t.lines().slice(t.lines().findIndex(l => l.startsWith("Finished  Sim Agent")))
    expect(under).toContain("Here is what I found in src/app.ts."); expect(under).toContain("start({ port: 4000 })"); expect(under).toContain("Next"); expect(under).toContain("- Add a health check")
    expect(under.join("\n")).not.toMatch(/\*\*|```|##/)
  })

  test("a file to send out is a row of its own under what needs the person, and once it went a row of what was dealt with", () => {
    const { leadsByFolder, sendGroup } = require("../src/ui/overlays/inbox-rows") as typeof import("../src/ui/overlays/inbox-rows")
    const req = (id: string, status: string) => ({ id, status, kind: "kaggle", destination: "santa-2026", artifact: "submission.csv" }) as any
    const entries = inboxEntries([ask("s1"), note("failed", "s2")], [{ id: "lead", since: 1 }], 30,
      [{ r: req("new", "pending"), sessionId: "lead", at: began + 5000 }, { r: req("old", "sent"), sessionId: "lead", at: began - 5000 }])
    // the newest of what needs the person first; the conversation works on while its file waits, and is listed as working too
    expect(entries.map(e => [e.group, e.id])).toEqual([["needs", "send:new"], ["needs", entries[1]!.id], ["failed", "failed:s2"], ["working", "working:lead"], ["earlier", "send:old"]])
    expect(entries[0]!.send!.id).toBe("new"); expect(entries[0]!.items).toEqual([])
    expect(["pending", "sending", "sent", "unknown"].map(st => sendGroup(req("x", st)))).toEqual(["needs", "earlier", "earlier", "earlier"])
    // a request belongs to a project: it is listed with the conversation that leads there, not one an agent brought in
    const rec = (id: string, cwd: string, updatedAt: number, more: object = {}) => ({ id, cwd, updatedAt, ...more })
    expect(leadsByFolder([rec("a", "/p", 1), rec("sub", "/p", 9, { parentId: "a" }), rec("run", "/p", 9, { runId: "r" }), rec("b", "/p", 3), rec("c", "/q", 2)]))
      .toEqual([{ cwd: "/p", sessionId: "b" }, { cwd: "/q", sessionId: "c" }])
  })

  test("on screen a file to send is answered where it is read: its card under the list, S asks once more and X takes it away", async () => {
    const { mkdirSync, realpathSync } = require("node:fs") as typeof import("node:fs")
    const { releaseDir, releaseRecord, releases } = require("../src/research/release-state") as typeof import("../src/research/release-state")
    const project = realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-send-")))
    const put = (id: string, status: string, score: number, more: object = {}) => {
      mkdirSync(releaseDir(id), { recursive: true })
      writeFileSync(releaseRecord(id), JSON.stringify({ id, project, jobId: "job-1", kind: "kaggle", destination: "santa-2026", artifact: "submission.csv", remotePath: "submission.csv", visibility: "competition submission", sha256: "x", bytes: 1, status, ...more }))
      writeFileSync(join(releaseDir(id), "evidence.json"), JSON.stringify({ job: { name: "stage the best file" }, localMetrics: [{ score, coverage: { accepted: 1000, total: 1000 } }] }))
    }
    put("release-sent", "sent", 124546, { sentAt: Date.now() - 3_600_000 })
    writeFileSync(join(releaseDir("release-sent"), "scores.json"), JSON.stringify({ status: "SubmissionStatus.COMPLETE", publicScore: "124546", privateScore: "None" }))
    await Bun.sleep(15) // the one that waits was made ready after the one that went
    put("release-new", "pending", 124542, { note: "998 public programs as they are, 2 of our own" })
    const t = await inbox([], { lead: { title: "the santa run", status: "working", cwd: project, items: [] } })
    try {
      const heads = t.lines().filter(l => /^(Needs you|Failed|Working|Finished|Earlier)\s+\d+$/.test(l)).map(l => l.replace(/\s+/g, " "))
      expect(heads).toEqual(["Needs you 1", "Working 1", "Earlier 1"])
      expect(t.cursor()).toMatch(/^▸ ▲ Send\s+124,542 to Kaggle\s+the santa run/)
      const screen = t.text()
      expect(screen).toContain("1 open")
      expect(screen).toMatch(/▲ Sent\s+124,546 · Kaggle scored it 124,546/)
      // the card: what is asked and where the file goes, the score and whose it is (the job's own number here: no
      // check of the file's bytes is in the request), what was checked, and the agent's line
      expect(screen).toMatch(/Send to Kaggle\?\s+santa-2026/); expect(screen).toMatch(/124,542\s+✓ valid\s+1,000 of 1,000/); expect(screen).toMatch(/score of its job\s+◷ ready/)
      expect(screen).toContain("998 public programs as they are, 2 of our own"); expect(screen).toMatch(/▶ Send\s+✕ Remove/)
      expect(t.footer()).toBe("S send · X remove · ⏎ go to conversation · Esc close")
      // S asks once more, and says what goes where; nothing is sent by the key alone
      await t.key("s")
      expect(t.calls.asked).toEqual([{ title: "Send to Kaggle?", body: "124,542 · santa-2026\nKaggle scores the file under your account.", confirm: "Send", cancel: "Not now" }])
      expect(releases(project).find(r => r.id === "release-new")!.status).toBe("pending")
      // A and D are for permissions, and R for a conversation that failed: none of them touches a file to send
      for (const k of ["a", "d", "r"]) await t.key(k)
      expect(t.calls.answered).toEqual([]); expect(t.calls.sent).toEqual([]); expect(releases(project).find(r => r.id === "release-new")!.status).toBe("pending")
      // X takes the request away unsent: the row goes, and what was sent before stays to be read
      await t.key("x")
      expect(releases(project).find(r => r.id === "release-new")!.status).toBe("withdrawn")
      expect(t.text()).not.toContain("124,542 to Kaggle"); expect(t.text()).toMatch(/▲ Sent\s+124,546/)
      // on what went, the card says what the provider made of it, and no key sends or removes it
      for (let i = 0; i < 3 && !t.cursor().includes("Sent"); i++) await t.press(() => t.mockInput.pressArrow("down"), 20)
      expect(t.cursor()).toContain("▲ Sent"); expect(t.text()).toMatch(/Sent to Kaggle\s+santa-2026/); expect(t.text()).toMatch(/★ Kaggle\s+124,546/)
      expect(t.footer()).toBe("⏎ go to conversation · Esc close")
      await t.key("s"); await t.key("x")
      expect(t.calls.asked.length).toBe(1); expect(releases(project).find(r => r.id === "release-sent")!.status).toBe("sent")
    } finally { /* the folder is in the temporary directory */ }
  })

  test("with nothing in it the inbox says so, and takes no key for an answer", async () => {
    const t = await inbox([], {})
    expect(t.text()).toContain("Nothing needs you."); expect(t.text()).toContain("all clear")
    for (const k of ["a", "d", "x", "r", "c", "RETURN", "ARROW_DOWN", "ARROW_UP"]) await t.key(k)
    expect(t.calls.answered).toEqual([]); expect(t.calls.resolved).toEqual([]); expect(t.calls.sent).toEqual([]); expect(t.calls.opened).toEqual([])
  })
})

describe("the theme picker", () => {
  const { Themes } = require("../src/ui/overlays/themes") as typeof import("../src/ui/overlays/themes")
  const { THEMES } = require("../src/config/theme") as typeof import("../src/config/theme")
  async function picker(H: number) {
    const calls = { previewed: [] as string[], kept: [] as string[], closed: 0 }
    const app: any = { setTheme: (name: string, preview?: boolean) => { (preview ? calls.previewed : calls.kept).push(name) }, close: () => { calls.closed++ } }
    const t = await draw(<AppContext.Provider value={app}><Themes W={80} H={H} /></AppContext.Provider>, 80, H)
    const lines = () => t.text().split("\n").map(l => l.replace(/[│╭╮╰╯]/g, " ").trim())
    return { ...t, calls, key: (k: string) => t.press(() => t.mockInput.pressKey(k as any), 10), cursor: () => lines().find(l => l.startsWith("▸")) ?? "" }
  }

  test("every theme has a row, the light one too", async () => {
    const t = await picker(30)
    for (const theme of THEMES) expect(t.text()).toContain(theme.label)
    expect(THEMES.filter(x => !x.dark).map(x => x.label)).toEqual(["Lab Coat (light)"]) // the one light theme says so in its name
    expect(t.cursor()).toContain(THEMES[0]!.label)
  })

  test("on a terminal too short for the list it scrolls with the selection, and every theme can be reached and is named", async () => {
    const t = await picker(9)
    expect(THEMES.filter(x => t.text().includes(x.label)).length).toBeLessThan(THEMES.length) // they do not all fit
    for (let i = 1; i < THEMES.length; i++) { await t.key("ARROW_DOWN"); expect(t.cursor()).toContain(THEMES[i]!.label) }
    await t.key("ARROW_DOWN") // past the end: stays on the last
    expect(t.cursor()).toContain("Lab Coat (light)"); expect(t.calls.previewed.at(-1)).toBe("lab-coat")
  })

  test("Enter keeps the theme being looked at; Esc puts back the one that was on", async () => {
    const kept = await picker(30)
    await kept.key("ARROW_DOWN"); await kept.key("RETURN")
    expect(kept.calls.kept).toEqual([THEMES[1]!.name]); expect(kept.calls.closed).toBe(1)
    const left = await picker(30)
    await left.key("ARROW_DOWN"); await left.key("ARROW_DOWN")
    await left.press(() => left.mockInput.pressEscape(), 150) // a lone Esc is told from the start of a key sequence by waiting a moment
    expect(left.calls.kept).toEqual([]); expect(left.calls.previewed.at(-1)).toBe(THEMES[0]!.name); expect(left.calls.closed).toBe(1)
  })
})

describe("searching a conversation", () => {
  const { findAll, findInItem, markRows, occurrences, rowId, segments, MAX_OUTPUT_ROWS } = require("../src/ui/find-text") as typeof import("../src/ui/find-text")
  const { ItemView } = require("../src/ui/transcript") as typeof import("../src/ui/transcript")
  const assistant = (id: string, text: string) => ({ kind: "assistant" as const, id, ts: 1, text })
  const user = (id: string, text: string) => ({ kind: "user" as const, id, ts: 1, text, source: "user" as const })
  const tool = (id: string, title: string, output: string) => ({ kind: "tool" as const, id, ts: 1, tool: "Bash", toolKind: "exec" as const, title, status: "ok" as const, output })

  test("an occurrence is a place in the text: each one is counted, whatever its case, and what is typed is text, not a pattern", () => {
    expect(occurrences("Section 3, section 30 and SECTION 31", "section 3")).toEqual([[0, 9], [11, 20], [26, 35]])
    expect(occurrences("aaaa", "aa")).toEqual([[0, 2], [2, 4]]) // they do not overlap
    expect(occurrences("a.b axb a+b (a) [a] a\\b", "a.b")).toEqual([[0, 3]]); expect(occurrences("cost: $5 (five)", "$5 (")).toEqual([[6, 10]])
    expect(occurrences("İİ needle", "NEEDLE")).toEqual([[3, 9]])   // the place is right after letters whose lower case is longer than they are
    expect(occurrences("anything", "   ")).toEqual([]); expect(occurrences("", "x")).toEqual([])
  })

  test("a line too long for the width becomes rows; an occurrence a row break falls in is marked on both, and counted once", () => {
    const text = "alpha beta gamma delta epsilon zeta eta theta"
    const laid = markRows([{ text }], "not there", 14).rows.map(r => r.text)
    expect(laid.length).toBeGreaterThan(2); expect(laid.join("")).toBe(text); expect(laid.every(r => Bun.stringWidth(r) <= 14)).toBe(true)
    const phrase = `${laid[0]!.trimEnd().split(" ").at(-1)} ${laid[1]!.split(" ")[0]}` // the last word of the first row and the first of the second
    const { rows, rowOf } = markRows([{ text }], phrase, 14)
    const marked = rows.flatMap(r => r.marks.map(m => r.text.slice(m.start, m.end)))
    expect(marked.join("")).toBe(phrase); expect(marked.length).toBe(2); expect(new Set(rows.flatMap(r => r.marks.map(m => m.hit)))).toEqual(new Set([0]))
    expect(rowOf).toEqual([0]) // it is gone to where it starts
    // two in one line, numbered in reading order from where the caller says
    const two = markRows([{ text: "one needle, two needles" }], "needle", 40, 5)
    expect(two.rows[0]!.marks).toEqual([{ start: 4, end: 10, hit: 5 }, { start: 16, end: 22, hit: 6 }]); expect(two.rowOf).toEqual([0, 0])
  })

  test("what an agent wrote is searched as it reads, without its Markdown marks, and its code is kept as code", () => {
    const reply = assistant("a", "## Next **steps**\n\n\n\n```ts\nconst steps = 1\n```\n")
    const phrase = findInItem(reply, "next steps", 80)!
    expect(phrase.hits).toBe(1); expect(phrase.rows.map(r => r.text)).toEqual(["Next steps", "", "  const steps = 1"]); expect(phrase.rows[2]!.code).toBe(true)
    const word = findInItem(reply, "steps", 80)!
    expect(word.hits).toBe(2); expect(word.rowOf).toEqual([0, 2])
    expect(findInItem(reply, "**", 80)).toBeUndefined(); expect(findInItem(reply, "nothing like it", 80)).toBeUndefined(); expect(findInItem(reply, " ", 80)).toBeUndefined()
  })

  test("a tool row: its title, and only the rows of its output that have what is searched for, up to a limit that is stated", () => {
    const output = Array.from({ length: 200 }, (_, i) => (i === 49 || i === 50 || i === 119 ? `FAIL case ${i + 1}` : `ok ${i + 1}`)).join("\n")
    const run = tool("t", "bun test --bail", output)
    const fails = findInItem(run, "fail", 80)!
    expect(fails.rows.map(r => [r.text, !!r.gap])).toEqual([["FAIL case 50", false], ["FAIL case 51", false], ["FAIL case 120", true]]) // a mark where rows were left out
    expect(fails.hits).toBe(3); expect(fails.rowOf).toEqual([0, 1, 2]); expect(fails.title).toEqual([]); expect(fails.more).toBe(false)
    const title = findInItem(run, "BUN", 80)!
    expect(title.title).toEqual([{ start: 0, end: 3, hit: 0 }]); expect(title.rowOf).toEqual([-1]); expect(title.rows).toEqual([])
    const many = findInItem(run, "ok", 80)!
    expect(many.rows.length).toBe(MAX_OUTPUT_ROWS); expect(many.hits).toBe(MAX_OUTPUT_ROWS); expect(many.more).toBe(true)
    expect(rowId("t", -1)).toBe("t"); expect(rowId("t", 2)).toBe("t:f2")
  })

  test("a whole conversation: occurrences oldest first, each with the row it is on; nothing typed finds nothing", () => {
    const items = [user("u1", "find the needle"), assistant("a1", "nothing here"), assistant("a2", "needle one\n\nand a second needle"), tool("t1", "grep needle", "src/a.ts: needle")]
    const all = findAll(items, "needle", 80)
    expect(all.hits).toEqual([{ itemId: "u1", n: 0, row: 0 }, { itemId: "a2", n: 0, row: 0 }, { itemId: "a2", n: 1, row: 2 }, { itemId: "t1", n: 0, row: -1 }, { itemId: "t1", n: 1, row: 0 }])
    expect([...all.byItem.keys()]).toEqual(["u1", "a2", "t1"])
    expect(findAll(items, "", 80).hits).toEqual([]); expect(findAll(items, "  ", 80).byItem.size).toBe(0)
    expect(findAll(items, "needle", 80).byItem.get("a2")).toBe(all.byItem.get("a2")) // an item that did not change is not laid out again
  })

  test("a row is cut into plain runs and marked ones", () => {
    expect(segments("Section 39", [{ start: 0, end: 9, hit: 4 }])).toEqual([{ text: "Section 3", hit: 4 }, { text: "9" }])
    expect(segments("a needle in a needle", [{ start: 14, end: 20, hit: 1 }, { start: 2, end: 8, hit: 0 }])).toEqual([{ text: "a " }, { text: "needle", hit: 0 }, { text: " in a " }, { text: "needle", hit: 1 }])
    expect(segments("plain", [])).toEqual([{ text: "plain" }]); expect(segments("short", [{ start: 3, end: 99, hit: 0 }])).toEqual([{ text: "sho" }, { text: "rt", hit: 0 }])
  })

  test("on screen: a searched reply is plain rows, the occurrence being looked at marked differently from the others", async () => {
    const reply = assistant("a2", "## Findings\n\nThe **needle** is in `src/hay.ts`.\n\nA second needle is in the tests.")
    const find = findInItem(reply, "needle", 60)!
    const t = await draw(<ItemView item={reply} expanded={false} selected={false} width={60} onToggle={() => {}} find={find} current={1} />, 60, 12)
    const screen = t.text()
    expect(screen).toContain("The needle is in src/hay.ts."); expect(screen).not.toContain("**"); expect(screen).not.toContain("##")
    const marks = t.captureSpans().lines.flatMap(l => l.spans).filter(s => s.text === "needle")
    expect(marks.length).toBe(2)
    const [first, second] = marks.map(s => `${s.bg.toInts().join(",")}|${s.attributes}`)
    expect(first).not.toBe(second) // the one being looked at stands apart, in background and in weight
    const plain = t.captureSpans().lines.flatMap(l => l.spans).find(s => s.text.includes("is in the tests"))!
    expect(`${plain.bg.toInts().join(",")}|${plain.attributes}`).not.toBe(first); expect(`${plain.bg.toInts().join(",")}|${plain.attributes}`).not.toBe(second)
  })
})

describe("the list of conversations", () => {
  const { Sessions, projectOf } = require("../src/ui/overlays/sessions") as typeof import("../src/ui/overlays/sessions")
  type Attention = import("../src/core/types").AttentionItem
  const now = Date.now()
  const own = (n: number, title: string, status: string, cwd = "/work/webshop") => ({ id: `s${n}`, title, provider: "sim", cwd, status, origin: "roguescientist", createdAt: now - 60_000, updatedAt: now - n * 1000 })
  /** The list over a stand-in for the application: five conversations of Rogue Scientist's own, each standing differently, and one found in another tool's history. */
  async function list(W = 150, attention: Partial<Attention>[] = [{ id: "a1", sessionId: "s4", kind: "completed", title: "done", createdAt: now, state: "open" }], refuse?: (where: unknown) => string | undefined, undated = false) {
    const records = [own(1, "fail now please", "error"), own(2, "edit the config file", "waiting"), own(3, "slow task one", "working"), own(4, "summarise the tests", "idle"), own(5, "rename the module", "idle", "/work/billing-api")]
    const native = [{ provider: "sim", nativeId: "n1", title: "Explain the ingestion pipeline", cwd: "/work/data-pipeline", updatedAt: now - 86_400_000, sizeBytes: 4300, resumable: true },
      // a history file whose dates could not be read
      ...(undated ? [{ provider: "sim", nativeId: "n2", title: "Notes without a date", cwd: "/work/data-pipeline", updatedAt: 0, sizeBytes: 900, resumable: true }] : [])]
    const calls = { opened: [] as unknown[][], closed: 0, said: [] as string[] }
    const lab: any = {
      bus: { subscribe: () => () => {}, version: () => 0 },
      recentSessions: () => records, openAttention: () => attention,
      providers: new Map([["sim", { name: "Sim Agent", capabilities: { resume: true } }]]),
      store: { native: (q: { cwd?: string }) => native.filter(n => !q.cwd || n.cwd === q.cwd), lastItems: () => [], nativeOne: () => undefined },
      openNative: (n: { nativeId: string }) => ({ record: { id: `opened-${n.nativeId}` } }),
    }
    const app: any = { lab, discovery: { state: { running: false, counts: { sim: 1 } }, load: async () => [] }, workspace: { tab: { cwd: "/work/webshop" }, openSession: (...a: unknown[]) => { const refused = refuse?.(a[1]); if (refused) return { refused }; calls.opened.push(a); return undefined }, state: { tabs: [] } },
      close: () => { calls.closed++ }, toast: () => {}, did: didSaying(calls.said), confirm: () => {}, keys: {} }
    const t = await draw(<AppContext.Provider value={app}><Sessions W={W} H={40} /></AppContext.Provider>, W, 40)
    await t.press(() => {}, 30)
    /** The list's part of the row a conversation is on: what is left of the line between the list and the preview. */
    const row = (title: string) => t.text().split("\n").map(l => l.split("│")[1] ?? "").find(part => part.includes(title)) ?? ""
    // The preview of the conversation the cursor arrives on is read a tick after the key: that tick is part of pressing it.
    const settled = async (fn: () => void) => { await act(async () => { fn(); await sleep(40) }); await act(async () => { await sleep(10) }); await t.renderOnce() }
    return { ...t, calls, row, key: (k: string, mod?: Record<string, boolean>) => settled(() => t.mockInput.pressKey(k as any, mod as any)), enter: () => settled(() => t.mockInput.pressEnter()) }
  }

  test("a project is named by the last part of its directory", () => {
    expect(projectOf("/work/code/webshop")).toBe("webshop"); expect(projectOf("/work/code/webshop/")).toBe("webshop"); expect(projectOf("/")).toBe("/")
    expect(projectOf(process.env.HOME ?? "/")).toBe(process.env.HOME ? "~" : "/")
  })

  test("the keys under the list are whole at every width: a narrow list names fewer of them, never half of one", async () => {
    const { SESSIONS_KEYS } = require("../src/ui/overlays/sessions") as typeof import("../src/ui/overlays/sessions")
    const { fitParts } = require("../src/ui/primitives") as typeof import("../src/ui/primitives")
    for (let w = 9; w <= 150; w++) {
      const foot = fitParts(SESSIONS_KEYS, w)
      expect(Bun.stringWidth(foot)).toBeLessThanOrEqual(w)
      expect(SESSIONS_KEYS.slice(0, foot.split(" · ").length).join(" · ")).toBe(foot) // the first ones, each as it is written
    }
    const foot = (screen: string) => (screen.split("\n").find(l => l.includes("⏎ open")) ?? "").replace(/[│╭╮╰╯]/g, "").trim()
    // the row that was wrong on screen: at 80 columns it ended in a bare "Esc", and said "tab" where the wide one said "new tab"
    expect(foot((await list(80)).text())).toBe("⏎ open · Esc close · Ctrl+S split · Ctrl+T new tab · Tab source")
    expect(foot((await list(150)).text())).toBe("⏎ open · Esc close · Ctrl+S split · Ctrl+T new tab · Tab source · Ctrl+D this directory · Ctrl+X remove")
    expect(foot((await list(50)).text())).toBe("⏎ open · Esc close · Ctrl+S split")
  })

  test("each conversation says how it stands in its own column, and the cursor does not take the mark's place", async () => {
    const t = await list()
    expect(t.row("fail now please")).toContain("▸ ✗ fail now please") // the cursor and the mark, side by side
    expect(t.row("edit the config file")).toContain("● edit the config file"); expect(t.row("slow task one")).toContain("◐ slow task one")
    expect(t.row("summarise the tests")).toContain("✓ summarise the tests") // finished and not looked at yet
    expect(t.row("rename the module")).toContain("· rename the module") // Rogue Scientist's own, at rest
    expect(t.row("Explain the ingestion pipeline")).not.toMatch(/[●◐✗✓·] +Explain/) // found in another tool's history: nothing is known of how it stands
    // the mark is said in words for the conversation being looked at
    expect(t.text()).toContain("✗ Its last turn failed · ✓ Rogue Scientist conversation")
    await t.key("ARROW_DOWN")
    expect(t.row("edit the config file")).toContain("▸ ● edit the config file"); expect(t.text()).toContain("● Waiting for you · ✓ Rogue Scientist conversation")
    await t.key("ARROW_DOWN")
    expect(t.text()).toContain("◐ Working now")
    await t.key("ARROW_DOWN")
    expect(t.text()).toContain("✓ Finished since you last looked")
    await t.key("ARROW_DOWN")
    expect(t.text()).toContain("✓ Rogue Scientist conversation"); expect(t.text()).not.toContain("Finished since") // at rest there is nothing to add
  })

  test("a request that is open counts as waiting whatever the record says, and a failure that was not dismissed as failed", async () => {
    const t = await list(150, [{ id: "a1", sessionId: "s4", kind: "permission", title: "Run it", createdAt: now, state: "open" }, { id: "a2", sessionId: "s5", kind: "failed", title: "boom", createdAt: now, state: "open" }])
    expect(t.row("summarise the tests")).toContain("● summarise the tests"); expect(t.row("rename the module")).toContain("✗ rename the module")
  })

  test("the project is a column where the list is wide enough, and goes when every row would say the same", async () => {
    const wide = await list(150)
    expect(wide.row("rename the module")).toContain("billing-api"); expect(wide.row("Explain the ingestion pipeline")).toContain("data-pipeline"); expect(wide.row("slow task one")).toContain("webshop")
    await wide.key("d", { ctrl: true }) // only this directory
    expect(wide.text()).toContain("only /work/webshop"); expect(wide.text()).not.toContain("rename the module")
    expect(wide.row("slow task one")).toContain("◐ slow task one"); expect(wide.row("slow task one")).not.toContain("webshop")
    const narrow = await list(110)
    expect(narrow.row("rename the module")).toContain("· rename the module"); expect(narrow.row("rename the module")).not.toContain("billing-api")
    expect(narrow.row("rename the module")).toContain("Sim Agent") // the agent and the age stay
  })

  test("a conversation whose time could not be read is listed without an age, not as decades old", async () => {
    const t = await list(150, undefined, undefined, true)
    expect(t.row("Explain the ingestion pipeline")).toMatch(/Sim Agent\s+1d\s*$/)
    expect(t.row("Notes without a date")).toMatch(/Sim Agent\s*$/); expect(t.row("Notes without a date")).not.toMatch(/\d+y/)
    for (let i = 0; i < 6; i++) await t.key("ARROW_DOWN")
    expect(t.row("Notes without a date")).toContain("▸")
    expect(t.text()).not.toMatch(/\d+y ago/); expect(t.text()).toMatch(/Sim Agent · 900B/) // the line over the preview leaves the age out as well
  })

  test("Enter opens the conversation under the cursor in its own directory", async () => {
    const t = await list()
    await t.key("ARROW_DOWN"); await t.enter()
    expect(t.calls.opened).toEqual([["s2", "current", undefined, "/work/webshop"]]); expect(t.calls.closed).toBe(1); expect(t.calls.said).toEqual([])
  })

  test("a conversation there is no room to open beside the others is not opened: the reason is said and the list stays for another way", async () => {
    const noRoom = "No room for another pane in this tab. Close a pane or make the terminal larger."
    const t = await list(150, undefined, where => (where === "split" ? noRoom : undefined))
    await t.key("ARROW_DOWN"); await t.key("s", { ctrl: true })
    expect(t.calls.said).toEqual([noRoom]); expect(t.calls.opened).toEqual([])
    expect(t.calls.closed).toBe(0); expect(t.row("edit the config file")).toContain("▸ ● edit the config file") // still there, on the same row
    await t.key("t", { ctrl: true }) // a tab of its own needs no room in this one
    expect(t.calls.opened).toEqual([["s2", "tab", undefined, "/work/webshop"]]); expect(t.calls.closed).toBe(1); expect(t.calls.said).toEqual([noRoom])
  })
})

describe("settings", () => {
  const { Settings } = require("../src/ui/overlays/settings") as typeof import("../src/ui/overlays/settings")
  const { DEFAULT_KEYS, DEFAULT_LIMITS, MAX_MINUTES } = require("../src/config/schema") as typeof import("../src/config/schema")
  const READ_ONLY = "Not saved: config.yaml is read-only. Make it writable, or change the setting in the file by hand."
  /** The overlay over a stand-in for the application. `refuse`: every change comes back as not written, as from a read-only file. */
  const { Lab } = require("../src/core/lab") as typeof import("../src/core/lab")
  /** `research`: an agent with three models is among those used in research, and this is the person's word for it in the config file. */
  async function settings(opts: { refuse?: boolean; W?: number; H?: number; unread?: string; research?: Record<string, any>; /** how each account for research stands, as the compute service says it */ accounts?: Record<string, "available" | "connect" | "unavailable">; /** the row the settings were opened for */ goTo?: string } = {}) {
    const calls = { edits: [] as Record<string, any>[], toasts: [] as string[], prompts: [] as any[], closed: 0, panes: [] as any[] }
    const lab: any = {
      bus: { subscribe: () => () => {}, version: () => 0 }, discovering: false,
      config: { theme: "midnight", default_agent: "auto", permission_mode: "ask", startup: "new", helpers: "ask", mascot: true, endpoints: {}, limits: { ...DEFAULT_LIMITS }, keys: { ...DEFAULT_KEYS } },
      usable: () => [{ id: "sim", name: "Sim Agent" }], providers: new Map([["claude", { id: "claude", name: "Claude Code", kind: "native", description: "Anthropic's coding agent" }]]),
      availability: new Map([["claude", { installed: true, version: "2.1.0", detail: "ready" }]]),
      loaded: { path: "/home/me/.roguescientist/config.yaml", exists: true, issues: [] }, refreshProviders: async () => {},
      // the agents used in research, and their models: none unless the test is about them
      modelChoices: () => (opts.research ? [{ id: "claude", name: "Claude Code" }] : []),
      models: new Map(opts.research ? [["claude", [{ id: "sim-large", label: "Large", default: true }, { id: "sim-small", label: "Small" }, { id: "sim-mid", label: "Mid" }]]] : []),
    }
    Object.assign(lab.config, opts.research ?? {})
    // what an agent and a model do in research is asked of the session engine's own code, on this stand-in
    for (const k of ["roleOf", "modelRole", "standOf", "thinksOnly", "mayResearch", "mayThink", "modelsFor", "usualFor", "thinkModels"] as const) lab[k] = Lab.prototype[k]
    const app: any = {
      lab, keys: { ...DEFAULT_KEYS },
      discovery: { refresh: async () => {}, state: { sources: [{ provider: "claude", label: "Claude Code", found: true, location: "/home/me/.claude/projects" }, { provider: "codex", label: "Codex", found: false, location: "/home/me/.codex" }], counts: { claude: 41 }, errors: opts.unread ? { claude: opts.unread } : {} } },
      // as the application does it: a change that was not written says why itself, and answers false
      configure: (edit: (raw: Record<string, any>) => void) => { const raw: Record<string, any> = {}; edit(raw); calls.edits.push(raw); if (opts.refuse) { calls.toasts.push(READ_ONLY); return false } return true },
      prompt: (o: any) => calls.prompts.push(o), confirm: () => {}, toast: (text: string) => calls.toasts.push(text), open: () => {}, close: () => { calls.closed++ }, did: didSaying(calls.toasts), workspace: { splitAuto: () => ({ id: "p" }), tab: { cwd: "/work" }, openReadable: (content: any) => { calls.panes.push(content); return { id: "p" } } },
      ...(opts.accounts ? { compute: { discover: async (_cwd: string, id: string) => [{ id, label: id, status: opts.accounts![id], message: "Install uv to use Kaggle." }] } } : {}),
    }
    const W = opts.W ?? 120, H = opts.H ?? 44
    const t = await draw(<AppContext.Provider value={app}><ActiveContext.Provider value={true}><Settings W={W} H={H} props={opts.goTo ? { goTo: opts.goTo } : undefined} /></ActiveContext.Provider></AppContext.Provider>, W, H)
    const lines = () => t.text().split("\n").map(l => l.replace(/[│╭╮╰╯]/g, " ").trim())
    const key = (k: string) => t.press(() => t.mockInput.pressKey(k as any), 15)
    const cursor = () => lines().find(l => l.startsWith("▸")) ?? ""
    /** Move the cursor down to the row with this label, however many rows are above it. */
    const to = async (label: string) => { for (let i = 0; i < 60 && !cursor().startsWith(`▸ ${label}`); i++) await key("ARROW_DOWN"); expect(cursor()).toStartWith(`▸ ${label}`) }
    return { ...t, calls, lines, key, cursor, to, enter: () => t.press(() => t.mockInput.pressEnter(), 20), packed: () => t.text().replace(/[│╭╮╰╯]/g, "").replace(/\s+/g, "") }
  }
  const packed = (text: string) => text.replace(/\s+/g, "")

  test("a change that was not written is not announced as made: the reason stands alone, and the list of endpoints stays open for another try", async () => {
    const t = await settings({ refuse: true })
    await t.to("Add a model endpoint…"); await t.enter()
    expect(t.text()).toContain("Settings · add endpoint")
    await t.enter() // the first preset
    expect(t.calls.edits.length).toBe(1); expect(Object.keys(t.calls.edits[0]!.endpoints)).toHaveLength(1)
    expect(t.calls.toasts).toEqual([READ_ONLY]) // and no "added" over it
    expect(t.text()).toContain("Settings · add endpoint")
    // the same list where the file can be written: the endpoint is announced and the list closes
    const ok = await settings()
    await ok.to("Add a model endpoint…"); await ok.enter(); await ok.enter()
    expect(ok.calls.toasts.length).toBe(1); expect(ok.calls.toasts[0]).toMatch(/ added/); expect(ok.text()).not.toContain("Settings · add endpoint")
  })

  test("a limit longer than a timer can hold is refused where it is typed, and so is a change the file would not take", async () => {
    const t = await settings()
    await t.to("Minutes per turn"); await t.enter()
    const ask = t.calls.prompts[0]
    expect(ask.title).toBe("A turn is cancelled after this many minutes, whatever runs in it (0 = never)")
    expect(ask.onSubmit("lots")).toBe("Enter a whole number, 0 or more.")
    expect(ask.onSubmit(String(MAX_MINUTES + 1))).toBe(`At most ${MAX_MINUTES} minutes (a little under 25 days). Enter 0 for no limit.`)
    expect(t.calls.edits).toEqual([]) // neither reached the file
    expect(ask.onSubmit(String(MAX_MINUTES))).toBeUndefined(); expect(t.calls.edits).toEqual([{ limits: { max_turn_minutes: MAX_MINUTES } }])
    const refused = await settings({ refuse: true })
    await refused.to("Minutes per turn"); await refused.enter()
    expect(refused.calls.prompts[0].onSubmit("30")).toBe("Not changed."); expect(refused.calls.toasts).toEqual([READ_ONLY]) // the prompt stays open, and the reason is where messages are
  })

  test("a key is checked as the config file checks it: not a chord, a chord that types a character, a key already in use, a file that cannot be written", async () => {
    const t = await settings()
    await t.to("Commands"); await t.enter()
    const ask = t.calls.prompts[0]
    expect(ask.title).toBe("Key for the command list")
    expect(ask.onSubmit("nonsense")).toBe('"nonsense" is not a key chord. Use forms like ctrl+g, f2, alt+x.')
    expect(ask.onSubmit("q")).toBe('"q" types a character, so it cannot be a shortcut. Add ctrl or alt, or use a key such as f6.')
    expect(ask.onSubmit("F2")).toBe("F2 is already the key for the list of conversations. Change that one first, or choose another.")
    expect(t.calls.edits).toEqual([])
    expect(ask.onSubmit(" Ctrl+K ")).toBeUndefined(); expect(t.calls.edits).toEqual([{ keys: { palette: "ctrl+k" } }])
    const refused = await settings({ refuse: true })
    await refused.to("Commands"); await refused.enter()
    expect(refused.calls.prompts[0].onSubmit("ctrl+k")).toBe("Not changed.")
  })

  test("histories that could not all be read are marked on their row, and the explanation says how many are missing", async () => {
    const problem = "3 conversations are not listed: their details could not be read."
    const t = await settings({ unread: problem })
    // the row under "Earlier conversations", not the agent of that name further up
    for (let i = 0; i < 40 && !/▸ Claude Code\s+\d+ conversations/.test(t.cursor()); i++) await t.key("ARROW_DOWN")
    expect(t.cursor()).toContain("41 conversations  ·  not all could be read  ·  ")
    expect(t.packed()).toContain(packed(`${problem} Rogue Scientist only reads these files and never writes to them.`))
    const fine = await settings()
    for (let i = 0; i < 40 && !/▸ Claude Code\s+\d+ conversations/.test(fine.cursor()); i++) await fine.key("ARROW_DOWN")
    expect(fine.cursor()).toContain("41 conversations  ·  "); expect(fine.cursor()).not.toContain("not all could be read")
  })

  test("End and Home go to the last and the first row, and every explanation reads to its end in a narrow window", async () => {
    const t = await settings({ W: 66, H: 30 })
    expect(t.cursor()).toStartWith("▸ Theme")
    await t.key("END")
    expect(t.cursor()).toStartWith("▸ Location")
    // the longest explanation there is, at a width where it needs more rows than a wide window gives it
    expect(t.packed()).toContain(packed("A change made in these settings rewrites the file without comments; a file you edited by hand is first kept next to it as config.yaml.bak."))
    expect(t.text()).toContain("config.yaml.bak.") // a file name is not broken across rows
    await t.key("HOME")
    expect(t.cursor()).toStartWith("▸ Theme")
    await t.to("Agents asking") // the label itself is shortened at this width
    expect(t.packed()).toContain(packed("Other choice: off. Applies to agents started from now on."))
    expect(t.text()).toContain("← → change") // the footer is still there under it
  })

  // the person, 2026-12-09: in Claude and Codex what is done in research was to be set by model too, and in
  // Claude every model was to think except the Sonnet models
  test("the accounts for research are rows of the settings: how each stands, and Enter opens its sign-in in a pane", async () => {
    // opened for Kaggle, as from the welcome screen: the cursor is on its row
    const t = await settings({ accounts: { kaggle: "connect", hf: "available" }, goTo: "Kaggle" })
    await t.press(() => {}, 30)
    expect(t.lines()).toContain("ACCOUNTS FOR RESEARCH")
    expect(t.cursor()).toMatch(/^▸ Kaggle\s+○ not connected/); expect(t.lines().some(l => /^Hugging Face\s+● connected/.test(l))).toBe(true)
    expect(t.packed()).toContain(packed("Nothing is sent to a competition until you send it from the Inbox."))
    await t.enter()
    expect(t.calls.closed).toBe(1); expect(t.calls.panes.length).toBe(1)
    expect(t.calls.panes[0].type).toBe("terminal"); expect(t.calls.panes[0].argv.slice(-3)).toEqual(["research", "kaggle", "connect"])
    // one that cannot be used on this computer says what is missing, and Enter opens nothing
    const none = await settings({ accounts: { kaggle: "unavailable", hf: "connect" }, goTo: "Kaggle" })
    await none.press(() => {}, 30)
    expect(none.cursor()).toMatch(/^▸ Kaggle\s+○ Install uv to use Kaggle/)
    await none.enter(); expect(none.calls.panes).toEqual([]); expect(none.calls.closed).toBe(0)
    // without the compute service there are no such rows
    expect((await settings()).lines()).not.toContain("ACCOUNTS FOR RESEARCH")
  })

  test("an agent in research opens its models: each does what its agent does, or has a word of its own, and one that thinks can be marked", async () => {
    const t = await settings({ research: { research_roles: { claude: "think" }, model_roles: { claude: { "sim-small": "paths", "sim-gone": "off" } }, think_models: { claude: ["sim-large", "sim-small"] } } })
    const row = async (re: RegExp) => { for (let i = 0; i < 60 && !re.test(t.cursor()); i++) await t.key("ARROW_DOWN"); expect(t.cursor()).toMatch(re) }
    // the agent's row: what it does, that a model of its does another thing, and the model it thinks with (the mark on one that is given paths only is not used)
    await row(/^▸ Claude Code\s+‹ thinking only/)
    expect(t.cursor()).toMatch(/^▸ Claude Code\s+‹ thinking only\s+·  1 model differs  ·  sim-large ›$/)
    expect(t.text()).toContain("⏎ its models")
    await t.key("ARROW_RIGHT")
    expect(t.calls.edits.at(-1)).toEqual({ research_roles: { claude: "paths" } })
    await t.enter()
    expect(t.text()).toContain("Settings · Claude Code in research")
    const rows = () => t.lines().filter(l => /^▸? ?(All its models|sim-)/.test(l)).map(l => l.replace(/^▸ /, "").replace(/[‹›]/g, "").replace(/\s{2,}/g, " | ").trim())
    expect(rows()).toEqual(["All its models | thinking only", "sim-large | as Claude Code: thinking only | · | ● asked to think", "sim-small | paths only", "sim-mid | as Claude Code: thinking only", "sim-gone | ○ named | · | Claude Code does not list it now"])
    // all its models: the agent's own word
    expect(t.cursor()).toStartWith("▸ All its models")
    await t.key("ARROW_LEFT")
    expect(t.calls.edits.at(-1)).toEqual({ research_roles: {} }) // back to what it does with no word of the person's
    // a model that does what its agent does is given a word of its own, and marked as one that is asked
    await row(/^▸ sim-mid/)
    await t.key("ARROW_RIGHT"); expect(t.calls.edits.at(-1)).toEqual({ model_roles: { claude: { "sim-mid": "both" } } })
    await t.key("ARROW_LEFT"); expect(t.calls.edits.at(-1)).toEqual({ model_roles: { claude: { "sim-mid": "off" } } })
    await t.enter(); expect(t.calls.edits.at(-1)).toEqual({ think_models: { claude: ["sim-large", "sim-small", "sim-mid"] } })
    expect(t.packed()).toContain(packed("sim-mid is asked to think when the best score has hardly moved, and is given no research path. ← → changes that. Enter marks it as one that is asked to think."))
    // one that is given paths only: its word is taken back with ←, and Enter marks nothing
    await t.key("ARROW_UP"); expect(t.cursor()).toMatch(/^▸ sim-small\s+‹ paths only ›$/)
    const before = t.calls.edits.length
    await t.enter(); expect(t.calls.edits.length).toBe(before)
    expect(t.text()).not.toContain("⏎ mark")
    await t.key("ARROW_RIGHT"); expect(t.calls.edits.at(-1)).toEqual({ model_roles: { claude: { "sim-small": "off" } } })
    // the marked one: Enter takes the mark back
    await t.key("ARROW_UP"); expect(t.cursor()).toStartWith("▸ sim-large")
    expect(t.text()).toContain("⏎ take back the mark")
    await t.enter(); expect(t.calls.edits.at(-1)).toEqual({ think_models: { claude: ["sim-small"] } })
    // a name the agent does not list now is taken back
    await row(/^▸ sim-gone/); await t.enter()
    expect(t.calls.edits.at(-1)).toEqual({ model_roles: {} })
    // Esc goes back to the agent's row
    await t.press(() => t.mockInput.pressEscape(), 150)
    expect(t.text()).not.toContain("in research ─"); expect(t.cursor()).toMatch(/^▸ Claude Code\s+‹ thinking only/)
  })
})

describe("the collaboration form", () => {
  const { CollabOverlay } = require("../src/ui/overlays/collab") as typeof import("../src/ui/overlays/collab")
  const NO_REPO = "Separate worktrees need a git repository, and /work/webshop is not inside one. Start the run inside a git repository, or let the agents share the directory."
  async function form(W = 110) {
    const calls = { validated: [] as any[][], started: [] as any[][], tabs: [] as any[][], toasts: [] as string[], closed: 0 }
    const agents = [{ id: "codex", name: "Codex", kind: "native" }, { id: "claude", name: "Claude Code", kind: "native" }]
    const app: any = {
      lab: { bus: { subscribe: () => () => {}, version: () => 0 }, usable: () => agents, providers: new Map(agents.map(a => [a.id, a])), config: { workflows: {}, agents: {}, limits: { max_review_rounds: 2, max_retries: 1, max_run_minutes: 60 } } },
      collab: {
        list: () => [],
        // as the runner answers: separate worktrees are only possible inside a git repository, which this directory is not
        validate: (def: any, cwd?: string) => { calls.validated.push([def.workflow.isolation, cwd]); return def.workflow.isolation === "worktree" ? [NO_REPO] : [] },
        start: (...a: any[]) => { calls.started.push(a); return { id: "run9" } },
      },
      workspace: { tab: { cwd: "/work/webshop" }, newTab: (...a: any[]) => { calls.tabs.push(a) }, splitAuto: () => ({ id: "p" }) },
      toast: (text: string) => calls.toasts.push(text), close: () => { calls.closed++ }, did: didSaying(calls.toasts), keys: { leader: "ctrl+g" },
    }
    const t = await draw(<AppContext.Provider value={app}><ActiveContext.Provider value={true}><CollabOverlay W={W} H={36} /></ActiveContext.Provider></AppContext.Provider>, W, 36)
    const lines = () => t.text().split("\n").map(l => l.replace(/[│╭╮╰╯]/g, " ").trim())
    return { ...t, calls, lines, cursor: () => lines().find(l => l.startsWith("▸")) ?? "", key: (k: string) => t.press(() => t.mockInput.pressKey(k as any), 20), enter: () => t.press(() => t.mockInput.pressEnter(), 30) }
  }
  /** What is on the screen as one run of characters: a sentence that wraps is still that sentence. */
  const packed = (text: string) => text.replace(/[│╭╮╰╯]/g, "").replace(/\s+/g, "")

  test("what stands in the way of starting is checked against the tab's directory and said whole; nothing is started until it is put right", async () => {
    const t = await form()
    await t.enter()
    expect(t.calls.toasts).toEqual(["Describe the work first"]); expect(t.cursor()).toMatch(/^▸ Task/); expect(t.calls.validated).toEqual([])
    await t.press(() => t.mockInput.typeText("add a retry"), 30)
    await t.key("ARROW_UP"); await t.key("ARROW_UP")
    expect(t.cursor()).toMatch(/^▸ Files\s+‹ shared directory ›/)
    await t.key("ARROW_RIGHT")
    expect(t.cursor()).toMatch(/^▸ Files\s+‹ separate git worktree per agent ›/)
    // what choosing it puts into the project's repository is said before it is chosen for a run
    expect(packed(t.text())).toContain(packed(`Each agent gets its own git worktree under ${tildify(join(homeWhere(), "worktrees"))}, on a new branch of this repository. Work left in one after the run is kept, and the run says where.`))
    await t.enter()
    expect(t.calls.validated).toEqual([["worktree", "/work/webshop"]])
    expect(packed(t.text())).toContain(packed(`✗ ${NO_REPO}`)) // to its last word, which is what to do
    expect(t.calls.started).toEqual([]); expect(t.calls.closed).toBe(0); expect(t.calls.tabs).toEqual([])
    // changing the choice takes the complaint about it away
    await t.key("ARROW_LEFT")
    expect(t.cursor()).toMatch(/^▸ Files\s+‹ shared directory ›/); expect(t.text()).not.toContain("✗")
    await t.enter()
    expect(t.calls.validated.at(-1)).toEqual(["shared", "/work/webshop"])
    expect(t.calls.started.map(a => [a[0].name, a[0].workflow.isolation, a[1], a[2]])).toEqual([["Implement, then review", "shared", "add a retry", "/work/webshop"]])
    expect(t.calls.closed).toBe(1); expect(t.calls.tabs).toEqual([["/work/webshop", "collab: implement", { type: "activity", runId: "run9" }]])
  })

  test("in a narrow terminal the complaint and the explanation still read to their end", async () => {
    const t = await form(64)
    await t.enter()
    await t.press(() => t.mockInput.typeText("add a retry"), 30)
    await t.key("ARROW_UP"); await t.key("ARROW_UP"); await t.key("ARROW_RIGHT")
    expect(packed(t.text())).toContain(packed("Work left in one after the run is kept, and the run says where."))
    await t.enter()
    expect(packed(t.text())).toContain(packed(`✗ ${NO_REPO}`))
    expect(t.text()).toContain("⏎ start") // and the frame still has its footer
  })
})

describe("the agent picker", () => {
  const { Models, NOTHING_TO_HAND_OVER } = require("../src/ui/overlays/models") as typeof import("../src/ui/overlays/models")
  async function picker(opts: { handoff?: boolean; session?: { model?: string }; installed?: boolean; unsaved?: string; noRoom?: string; pane?: string; nothingSaid?: boolean } = {}) {
    const calls = { opened: [] as string[], closed: 0, toasts: [] as string[], configured: 0, split: [] as any[] }
    const provider = { id: "sim", name: "Sim Agent", kind: "native", capabilities: { resume: true, cancel: true, permissions: true, usage: true, switchModel: true } }
    const session = opts.session ? { record: { id: "s1", title: "a conversation", provider: "sim", model: opts.session.model, status: "idle" } } : undefined
    const lab: any = {
      bus: { subscribe: () => () => {}, version: () => 0 }, discovering: false,
      providers: new Map([["sim", provider]]),
      availability: new Map([["sim", opts.installed === false ? { installed: false, detail: "not installed" } : { installed: true }]]),
      models: new Map([["sim", [{ id: "default", label: "Default", default: true }, { id: "large", label: "Large" }]]]),
      session: (id: string) => (id === "s1" ? session : undefined), defaultTarget: () => ({ provider: "sim" }),
    }
    lab.handoffDraft = () => (opts.nothingSaid ? "" : "summary of the conversation so far")
    const pane = session ? { id: "p1", content: { type: "session", sessionId: "s1" } } : { id: "p1", content: { type: opts.pane ?? "new" } }
    const app: any = {
      lab, helpers: { enabled: false }, workspace: { focused: pane, setTarget: () => {}, splitAuto: (content: unknown) => { if (opts.noRoom) return { refused: opts.noRoom }; calls.split.push(content); return { id: "p2" } } },
      open: (name: string) => calls.opened.push(name), close: () => { calls.closed++ }, toast: (text: string) => calls.toasts.push(text), did: didSaying(calls.toasts), confirm: () => {},
      // as the application does it: a change that was not written says why itself, and answers false
      configure: () => { calls.configured++; if (opts.unsaved) { calls.toasts.push(opts.unsaved); return false } return true }, keys: { leader: "ctrl+g" },
    }
    const t = await draw(<AppContext.Provider value={app}><Models W={100} H={30} props={opts.handoff ? { handoff: true } : undefined} /></AppContext.Provider>, 100, 30)
    const lines = () => t.text().split("\n").map(l => l.replace(/[│╭╮╰╯]/g, " ").trim())
    return { ...t, calls, lines, cursor: () => lines().find(l => l.startsWith("▸")) ?? "", key: (k: string, mod?: Record<string, boolean>) => t.press(() => t.mockInput.pressKey(k as any, mod as any), 30) }
  }

  test("choosing who works includes choosing that several do: the last usable row leads to the collaboration form", async () => {
    const t = await picker()
    expect(t.text()).toContain("COLLABORATION"); expect(t.text()).toContain("Several agents on one task…")
    expect(t.text()).toContain("implement and review, take turns, or side by side") // said whole, not cut
    await t.key("ARROW_DOWN"); await t.key("ARROW_DOWN")
    expect(t.cursor()).toContain("Several agents on one task…")
    const screen = t.lines().join(" ").replace(/\s+/g, " ") // the sentence under the list wraps
    expect(screen).toContain("Each agent gets its own conversation and pane"); expect(screen).toContain("Also on Ctrl+G then c."); expect(screen).toContain("⏎ set it up")
    expect(screen).not.toContain("use for new conversations") // that key is for an agent, and this row is not one
    await t.key("d", { ctrl: true })
    expect(t.calls.configured).toBe(0); expect(t.calls.toasts).toEqual([])
    await t.press(() => t.mockInput.pressEnter(), 30)
    expect(t.calls.opened).toEqual(["collab"])
  })

  test("making an agent the one new conversations start with says so only when the setting was written", async () => {
    const saved = await picker()
    await saved.key("ARROW_DOWN"); await saved.key("d", { ctrl: true })
    expect(saved.calls.configured).toBe(1); expect(saved.calls.toasts).toEqual(["New conversations now start with Sim Agent · Large"])
    const reason = "Not saved: config.yaml is read-only. Make it writable, or change the setting in the file by hand."
    const refused = await picker({ unsaved: reason })
    await refused.key("ARROW_DOWN"); await refused.key("d", { ctrl: true })
    expect(refused.calls.configured).toBe(1); expect(refused.calls.toasts).toEqual([reason]) // the reason stands, with no "now start with" over it
  })

  test("a new conversation there is no room for is not opened: the reason is said, the picker stays, and nothing claims a summary is waiting", async () => {
    const noRoom = "No room for another pane in this tab. Close a pane or make the terminal larger."
    // from a pane that holds something other than a conversation, choosing an agent opens a conversation beside it
    const beside = await picker({ pane: "terminal" })
    await beside.press(() => beside.mockInput.pressEnter(), 30)
    expect(beside.calls.split).toEqual([{ type: "new", target: { provider: "sim", model: "default" } }]); expect(beside.calls.closed).toBe(1); expect(beside.calls.toasts).toEqual([])
    const full = await picker({ pane: "terminal", noRoom })
    await full.press(() => full.mockInput.pressEnter(), 30)
    expect(full.calls.split).toEqual([]); expect(full.calls.closed).toBe(0); expect(full.calls.toasts).toEqual([noRoom])
    // handing a conversation over: the summary goes into the new pane's message box, so without the pane there is none to review
    const handed = await picker({ handoff: true, session: {} })
    await handed.press(() => handed.mockInput.pressEnter(), 30)
    expect(handed.calls.split).toEqual([{ type: "new", target: { provider: "sim", model: "default" }, draft: "summary of the conversation so far" }])
    expect(handed.calls.closed).toBe(1); expect(handed.calls.toasts).toEqual(["Review the summary, then press Enter to send it"])
    const noHandoff = await picker({ handoff: true, session: {}, noRoom })
    await noHandoff.press(() => noHandoff.mockInput.pressEnter(), 30)
    expect(noHandoff.calls.closed).toBe(0); expect(noHandoff.calls.toasts).toEqual([noRoom])
  })

  test("handing over a conversation in which nothing has been said opens the new one empty, and says there is no summary instead of asking to review one", async () => {
    const t = await picker({ handoff: true, session: {}, nothingSaid: true })
    await t.press(() => t.mockInput.pressEnter(), 30)
    expect(t.calls.split).toEqual([{ type: "new", target: { provider: "sim", model: "default" } }]) // no draft: not an empty one, and not a heading over nothing
    expect(t.calls.closed).toBe(1); expect(t.calls.toasts).toEqual([NOTHING_TO_HAND_OVER])
    expect(NOTHING_TO_HAND_OVER).not.toMatch(/—/)
  })

  test("it is found by what it is for, and is not offered while handing a conversation over or with no agent to do the work", async () => {
    const t = await picker()
    await t.press(() => t.mockInput.typeText("review"), 30)
    expect(t.cursor()).toContain("Several agents on one task…"); expect(t.text()).not.toContain("Sim Agent · Large")
    expect((await picker({ handoff: true, session: {} })).text()).not.toContain("Several agents")
    const none = await picker({ installed: false })
    expect(none.text()).toContain("NOT AVAILABLE"); expect(none.text()).not.toContain("Several agents")
  })

  test("it says what this conversation runs on, also when the agent reports a model that no row is named after", async () => {
    const resolved = await picker({ session: { model: "sim-resolved-9" } })
    expect(resolved.text()).toContain("this conversation: Sim Agent · sim-resolved-9"); expect(resolved.text()).not.toContain("● this conversation")
    const named = await picker({ session: { model: "large" } })
    expect(named.lines().find(l => l.includes("Sim Agent · Large"))).toContain("● this conversation"); expect(named.text()).toContain("this conversation: Sim Agent · large")
    expect((await picker()).text()).not.toContain("this conversation:") // a pane with no conversation yet
  })
})

describe("the row between a conversation and its message box", () => {
  const KEYS = "Tab to inspect tool calls · Ctrl+F search", CONTEXT = "1.4k / 200k context", OUT = "180 out"
  const keys = { status: KEYS, urgent: false, hint: true, context: CONTEXT, out: OUT, cues: [] as string[] }
  const working = { ...keys, status: "Working 12s · Ctrl+C to stop", urgent: true, hint: false }
  const viewOnly = { ...keys, status: "View only: this agent cannot continue earlier conversations", hint: false }
  const failed = { ...keys, status: "Failed · Ctrl+R to retry · the agent stopped answering", urgent: true, hint: false }
  const END = ["↓ more below · End to jump", "↓ more · End", "↓ End"]
  const row = (room: number, o: typeof keys) => { const r = conversationStatus(room, o); return `${r.left}|${r.right}` }

  test("a hint about keys gives way to the token count in whole parts, and the count of output tokens goes first", () => {
    expect(row(71, keys)).toBe(`${KEYS}|${CONTEXT} · ${OUT}`) // exactly the room all of it needs
    expect(row(70, keys)).toBe(`${KEYS}|${CONTEXT}`) // one column less: the hint stays whole and the output count goes
    expect(row(61, keys)).toBe(`${KEYS}|${CONTEXT}`)
    expect(row(60, keys)).toBe(`Tab to inspect tool calls|${CONTEXT}`) // then the second key, whole
    expect(row(45, keys)).toBe(`Tab to inspect tool calls|${CONTEXT}`)
    // the first key stays whole while it can: the count gives up its word for it. In a pane of 40 columns this read "Tab to inspect t… 1.4k / 200k context"
    expect(row(44, keys)).toBe("Tab to inspect tool calls|1.4k / 200k")
    expect(row(37, keys)).toBe("Tab to inspect tool calls|1.4k / 200k")
    // then the hint is left out. Half a hint names no key: this was "Tab to in… 1.4k / 200k context", and before that "Tab to  1.4k / 200k context"
    expect(row(36, keys)).toBe(`|${CONTEXT}`)
    expect(row(30, keys)).toBe(`|${CONTEXT}`)
    expect(row(26, keys)).toBe(`|${CONTEXT}`)
    expect(row(19, keys)).toBe(`|${CONTEXT}`)
    expect(row(18, keys)).toBe("|1.4k / 200k"); expect(row(13, keys)).toBe("|1.4k / 200k") // the narrowest pane there is: the figures without the word
    expect(row(10, keys)).toBe("|") // no room for a count or for a key: the row says nothing rather than half of something
    expect(row(40, { ...keys, context: "", out: "" })).toBe("Tab to inspect tool calls|") // an agent that reports no usage: whole keys all the same
    expect(row(41, { ...keys, context: "", out: "" })).toBe(`${KEYS}|`); expect(row(20, { ...keys, context: "", out: "" })).toBe("|")
    expect(row(40, { ...keys, status: "", hint: false })).toBe(`|${CONTEXT} · ${OUT}`) // nothing to say: the counts have the row
    const inspecting = { ...keys, status: "↑↓ select · ⏎ expand · E all · Y copy answer · Esc back" }
    expect(row(60, inspecting)).toBe(`↑↓ select · ⏎ expand · E all|${CONTEXT}`)
  })

  test("what the agent is doing, and how the conversation stands, outrank the count: it is shown only when both are whole", () => {
    expect(row(60, working)).toBe(`Working 12s · Ctrl+C to stop|${CONTEXT} · ${OUT}`)
    expect(row(50, working)).toBe(`Working 12s · Ctrl+C to stop|${CONTEXT}`)
    expect(row(47, working)).toBe("Working 12s · Ctrl+C to stop|")
    expect(row(20, working)).toBe("Working 12s · Ctrl+…|")
    expect(row(90, viewOnly)).toBe(`${viewOnly.status}|${CONTEXT} · ${OUT}`)
    expect(row(70, viewOnly)).toBe(`${viewOnly.status}|`) // not cut for the sake of a number
    expect(row(40, viewOnly)).toBe("View only: this agent cannot continue e…|")
    expect(row(30, failed)).toBe("Failed · Ctrl+R to retry · th…|") // the way out is before the cause, so it is what stays
  })

  test("more below is said beside what the agent is doing, and in place of a hint that cannot stay whole next to it", () => {
    const up = { ...keys, cues: END }
    expect(conversationStatus(80, up)).toEqual({ left: KEYS, right: "↓ more below · End to jump", cue: true })
    expect(row(60, up)).toBe(`${KEYS}|↓ more · End`)
    expect(row(50, up)).toBe(`${KEYS}|↓ End`)
    expect(row(44, up)).toBe("|↓ more below · End to jump") // the hint gives way whole
    const busy = { ...working, cues: END }
    expect(row(60, busy)).toBe("Working 12s · Ctrl+C to stop|↓ more below · End to jump")
    expect(row(40, busy)).toBe("Working 12s · Ctrl+C to stop|↓ End")
    expect(row(30, busy)).toBe("Working 12s · Ctrl+C to…|↓ End")
    expect(conversationStatus(80, keys).cue).toBe(false)
  })

  test("at no width does the row hold more than the room it was given, so nothing is cut at the pane's edge", () => {
    const cases = [keys, working, viewOnly, failed, { ...keys, cues: END }, { ...working, cues: END }, { ...viewOnly, cues: ["↓ more below", "↓ more"] }, { ...keys, status: "", hint: false },
      { ...keys, context: "", out: "" }, { ...failed, status: "Failed · Ctrl+R to retry · 接続が切れました。もう一度お試しください" }]
    for (const o of cases) for (let room = 10; room <= 130; room++) {
      const r = conversationStatus(room, o)
      const used = Bun.stringWidth(r.left) + Bun.stringWidth(r.right) + (r.left && r.right ? 1 : 0)
      expect([o.status, room, used <= room]).toEqual([o.status, room, true])
      // the left side is all of what was to be said, whole parts of it, or marked as cut
      const whole = r.left === "" || r.left === o.status || r.left.endsWith("…") || (o.status.startsWith(r.left) && o.status.slice(r.left.length).startsWith(" · "))
      expect([o.status, room, r.left, whole]).toEqual([o.status, room, r.left, true])
      if (o.hint) expect([o.status, room, r.left.endsWith("…")]).toEqual([o.status, room, false]) // a key hint is whole keys or nothing
    }
  })
})

describe("the agents that were found, on the welcome screen", () => {
  const names = ["Claude Code", "Codex", "Gemini CLI", "OpenCode", "Qwen Code", "Kimi CLI"]
  const widths = names.map(n => n.length)
  /** The row as it is drawn. */
  const row = (room: number, w = widths) => { const n = detectedShown(w, room); return n ? `Detected  ${names.slice(0, n).map((name, i) => (i ? "   ● " : "● ") + name).join("")}${w.length > n ? `   +${w.length - n}` : ""}` : detectedCount(w.length, room) }

  test("what the welcome screen shows stands a third of the spare rows down, in a tall terminal as in a short one", () => {
    expect(welcomeTop(21, 18)).toBe(1); expect(welcomeTop(33, 23)).toBe(3); expect(welcomeTop(45, 29)).toBe(5)
    expect(welcomeTop(57, 29)).toBe(9) // a terminal of 60 rows: it stopped at 6 here, with 22 rows empty underneath
    expect(welcomeTop(20, 24)).toBe(0) // nothing to spare
    for (let height = 4; height <= 200; height++) for (const used of [12, 18, 29, 37]) {
      const top = welcomeTop(height, used), under = Math.max(0, height - used) - top
      expect(top).toBeGreaterThanOrEqual(0); expect(top).toBeLessThanOrEqual(under) // never lower than the middle
      expect(under).toBeLessThanOrEqual(2 * top + 2) // and never left at the top of an empty screen
    }
  })

  test("as many whole names as the row holds, then how many more; in the narrowest pane only how many", () => {
    expect(row(86)).toBe("Detected  ● Claude Code   ● Codex   ● Gemini CLI   ● OpenCode   ● Qwen Code   +1") // never more than five names
    expect(row(60)).toBe("Detected  ● Claude Code   ● Codex   ● Gemini CLI   +3")
    expect(row(28)).toBe("Detected  ● Claude Code   +5")
    expect(row(27)).toBe("6 agents found") // not "Detected  ●" with the name cut away
    expect(row(12)).toBe("6 agents"); expect(row(5)).toBe("6 ag…")
    expect(row(86, widths.slice(0, 2))).toBe("Detected  ● Claude Code   ● Codex"); expect(row(23, widths.slice(0, 1))).toBe("Detected  ● Claude Code")
    expect(row(22, widths.slice(0, 1))).toBe("1 agent found"); expect(row(10, widths.slice(0, 1))).toBe("1 agent")
    for (let room = 1; room <= 100; room++) for (const w of [widths, widths.slice(0, 2), widths.slice(0, 1)]) expect([room, Bun.stringWidth(row(room, w)) <= room]).toEqual([room, true])
  })
})

describe("the menu of a command mode", () => {
  const { MODE_KEYS, modeMenu } = require("../src/ui/overlays/help") as typeof import("../src/ui/overlays/help")
  const { pad } = require("../src/ui/primitives") as typeof import("../src/ui/primitives")

  test("every key name is shown whole at every width the menu is drawn at, and the menu fits the screen", () => {
    for (const mode of Object.keys(MODE_KEYS)) for (const W of [200, 160, 120, 80, 60, 40, 32]) {
      const menu = modeMenu(mode, W)
      expect(menu.items).toBe(MODE_KEYS[mode]!)
      expect(menu.cols * menu.cellW).toBeLessThanOrEqual(W - 2) // one column of padding on each side
      expect(menu.cols * menu.rows).toBeGreaterThanOrEqual(menu.items.length) // a place for every entry
      for (const [key, what] of menu.items) {
        expect(pad(key, menu.keyW)).toBe(key + " ".repeat(menu.keyW - Bun.stringWidth(key))) // not cut, and a space before what it does
        if (W >= 40) expect(pad(what, menu.cellW - menu.keyW).trimEnd()).toBe(what)
      }
    }
    // the case that was wrong on screen: "⏎ / Esc" in a column of six read "⏎ / E…done"
    const resize = modeMenu("resize", 120)
    expect(pad("⏎ / Esc", resize.keyW) + "done").toBe("⏎ / Esc done")
    expect(modeMenu("leader", 120)).toMatchObject({ keyW: 6, cellW: 24, cols: 4, rows: 6 }) // the main menu is laid out as before
    // a cell is as wide as its longest entry and no wider: at 80 columns the main menu is three columns and covers 8 rows, not 11
    expect(modeMenu("leader", 80)).toMatchObject({ cellW: 24, cols: 3, rows: 8 }); expect(modeMenu("pane", 80)).toMatchObject({ cols: 3, rows: 5 }) // 13 entries since the Agents pane has its key
    expect(modeMenu("resize", 80)).toMatchObject({ keyW: 8, cols: 3, rows: 1 })
    expect(modeMenu("nonsense", 120)).toMatchObject({ items: [], rows: 0 })
  })
})

describe("closing a tab and bringing it back", () => {
  const { buildActions } = require("../src/ui/actions") as typeof import("../src/ui/actions")
  function stage(tabs: string[]) {
    const said: string[] = []
    const ws: any = {
      focused: undefined, sessionsIn: () => [], previous: undefined,
      state: { tabs: tabs.map((name, i) => ({ id: `t${i + 1}`, name, cwd: "/w", floating: [], floatingVisible: true })), closed: [] as any[] },
      get tab() { return ws.state.tabs[0] },
      closeTab(id: string) { const i = ws.state.tabs.findIndex((t: any) => t.id === id); ws.state.closed.unshift(...ws.state.tabs.splice(i, 1)) },
      reopenTab() { const tab = ws.state.closed.shift(); if (!tab) return false; ws.state.tabs.push(tab); return true },
    }
    const app: any = {
      keys: { leader: "ctrl+g", models: "f3", cancel: "ctrl+c", sessions: "f2", inbox: "f4", logs: "f6", help: "f1", quit: "ctrl+q" },
      lab: { activeSessions: () => [], session: () => undefined, config: { permission_mode: "ask" }, providers: new Map() },
      workspace: ws, collab: { list: () => [], runsElsewhere: () => false }, helpers: { running: () => [] }, confirm: () => {}, toast: (text: string) => said.push(text),
    }
    return { said, ws, action: (id: string) => buildActions(app).find(a => a.id === id) }
  }

  test("after a tab is brought back the line under the panes says so, and no longer that it is closed", () => {
    const t = stage(["webshop", "experiments"])
    expect(t.action("tab-reopen")).toBeUndefined() // nothing to bring back yet
    t.action("tab-close")!.run()
    expect(t.said).toEqual(["Tab closed · Ctrl+G t u reopens it"])
    t.action("tab-reopen")!.run()
    expect(t.ws.state.tabs.map((x: any) => x.name)).toEqual(["experiments", "webshop"])
    expect(t.said.at(-1)).toBe("Reopened tab webshop") // a new line takes the place of the old one
    expect(t.action("tab-reopen")).toBeUndefined()
  })
})

describe("stopping everything at once", () => {
  const { buildActions } = require("../src/ui/actions") as typeof import("../src/ui/actions")
  function stage(working: string[], opts: { runs?: Array<{ id: string; status: string }>; helpers?: Record<string, number>; /** turns and runs that another Rogue Scientist process is carrying out */ elsewhere?: string[] } = {}) {
    const calls: string[] = [], asked: any[] = []
    const live = working.map(id => ({ record: { id, title: `task ${id}`, status: id.startsWith("w") ? "waiting" : "working" }, elsewhere: opts.elsewhere?.includes(id) || undefined }))
    const resting = { record: { id: "idle1", title: "resting", status: "idle" }, conn: {} }
    const app: any = {
      keys: { leader: "ctrl+g", models: "f3", cancel: "ctrl+c", sessions: "f2", inbox: "f4", logs: "f6", help: "f1", quit: "ctrl+q" },
      lab: { activeSessions: () => [...live, resting], session: () => undefined, cancel: async (id: string) => { calls.push(`turn ${id}`) }, config: { permission_mode: "ask" }, providers: new Map() },
      workspace: { focused: undefined, tab: { id: "t", name: "t", cwd: "/w", floating: [], floatingVisible: true }, sessionsIn: () => [], state: { tabs: [], closed: [] }, previous: undefined },
      collab: { list: () => opts.runs ?? [], runsElsewhere: (id: string) => !!opts.elsewhere?.includes(id), cancel: async (id: string) => { calls.push(`run ${id}`) } },
      helpers: { running: (id: string) => Array(opts.helpers?.[id] ?? 0).fill({}), stop: async (id: string) => { calls.push(`helpers ${id}`) } },
      confirm: (q: unknown) => asked.push(q), toast: (text: string) => calls.push(`said ${text}`),
    }
    return { calls, asked, action: () => buildActions(app).find(a => a.id === "cancel-all") }
  }

  test("it is offered only while something is working, and says how many", () => {
    expect(stage([]).action()).toBeUndefined()
    expect(stage(["a"]).action()!.title).toBe("Stop every running agent (1)"); expect(stage(["a", "b", "w1"]).action()!.title).toBe("Stop every running agent (3)")
  })

  test("one agent is stopped at once; several are stopped only after a question that names them and whose way out is not called Cancel", () => {
    const one = stage(["a"])
    one.action()!.run()
    expect(one.asked).toEqual([]); expect(one.calls).toEqual(["turn a", "said Stopped 1 agent"])
    const many = stage(["a", "b", "c", "d", "e", "w1"])
    many.action()!.run()
    expect(many.calls).toEqual([]) // nothing is stopped before the answer
    const q = many.asked[0]
    expect(q.title).toBe("Stop all 6 agents?"); expect(q.confirm).toBe("Stop them all"); expect(q.cancel).toBe("Keep running"); expect(q.danger).toBe(true)
    expect(q.body).toContain('"task a", "task b", "task c", "task d" and 2 more will be stopped where they are.'); expect(q.body).toContain("stays in their conversations")
    q.onConfirm()
    expect(many.calls).toEqual(["turn a", "turn b", "turn c", "turn d", "turn e", "turn w1", "said Stopped 6 agents"])
  })

  test("a collaboration is told first so that it starts no next step, then helpers are stopped, then every turn", () => {
    const s = stage(["a", "b"], { runs: [{ id: "r1", status: "running" }, { id: "r0", status: "completed" }], helpers: { a: 2, idle1: 1 } })
    s.action()!.run(); s.asked[0].onConfirm()
    expect(s.calls).toEqual(["run r1", "helpers a", "helpers idle1", "turn a", "turn b", "said Stopped 2 agents"])
  })

  test("what another Rogue Scientist window or command is running is neither counted nor told to stop: it can only be stopped there", () => {
    // nothing of this window's own is working: there is nothing here to stop
    expect(stage(["a", "w1"], { elsewhere: ["a", "w1"] }).action()).toBeUndefined()
    const s = stage(["a", "b", "c"], { elsewhere: ["b", "r2"], runs: [{ id: "r1", status: "running" }, { id: "r2", status: "running" }] })
    expect(s.action()!.title).toBe("Stop every running agent (2)")
    s.action()!.run()
    expect(s.asked[0].title).toBe("Stop all 2 agents?"); expect(s.asked[0].body).toContain('"task a", "task c" will be stopped'); expect(s.asked[0].body).not.toContain("task b")
    s.asked[0].onConfirm()
    expect(s.calls).toEqual(["run r1", "turn a", "turn c", "said Stopped 2 agents"])
  })
})

describe("when a message was sent", () => {
  const { ago, clock } = require("../src/ui/primitives") as typeof import("../src/ui/primitives")
  const { ItemView } = require("../src/ui/transcript") as typeof import("../src/ui/transcript")
  const { findInItem } = require("../src/ui/find-text") as typeof import("../src/ui/find-text")
  const today = (h: number, m: number) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.getTime() }
  const said = (ts: number, text = "add a retry to the cache client", more: Record<string, unknown> = {}) => ({ kind: "user" as const, id: "u1", ts, text, source: "user" as const, ...more })
  const shown = async (item: ReturnType<typeof said>, width: number, find?: any) => {
    const t = await draw(<box width={width}><ItemView item={item as any} expanded={false} selected={false} width={width} onToggle={() => {}} find={find} current={find ? 0 : undefined} /></box>, width, 12)
    return t.text().split("\n").map(l => l.trimEnd()).filter(l => l.trim())
  }

  test("the time for today, the day for this year, the month before that, and nothing for a time that was never recorded", () => {
    const now = new Date(2026, 11, 5, 16, 30).getTime()
    expect(clock(new Date(2026, 11, 5, 9, 7).getTime(), now)).toBe("09:07"); expect(clock(new Date(2026, 11, 5, 0, 0).getTime(), now)).toBe("00:00")
    expect(clock(new Date(2026, 11, 4, 23, 59).getTime(), now)).toBe("4 Dec"); expect(clock(new Date(2026, 0, 31, 12, 0).getTime(), now)).toBe("31 Jan")
    expect(clock(new Date(2025, 5, 14, 12, 0).getTime(), now)).toBe("Jun 2025")
    // the same day of the month is not the same day
    expect(clock(new Date(2026, 10, 5, 9, 7).getTime(), now)).toBe("5 Nov"); expect(clock(new Date(2025, 11, 5, 9, 7).getTime(), now)).toBe("Dec 2025")
    expect(clock(0, now)).toBe(""); expect(clock(1, now)).toBe(""); expect(clock(NaN, now)).toBe(""); expect(clock(undefined as any, now)).toBe("")
    // an age works the same way: a time that was never recorded is not fifty years ago
    expect(ago(now - 90_000, now)).toBe("1m"); expect(ago(now, now)).toBe("now")
    expect(ago(0, now)).toBe(""); expect(ago(NaN, now)).toBe(""); expect(ago(undefined as any, now)).toBe("")
  })

  // The person's message is the one row with a background. It is headed "You", as a reply is headed by its agent.
  // No row of a conversation says the time of day (the person asked for none, 2026-12-16): at any width.
  test("on screen a message is headed You, and says no time of day at any width", async () => {
    for (const width of [70, 59, 120]) {
      const rows = await shown(said(today(14, 32)), width)
      expect(rows.length).toBe(2); expect(rows[0]).toBe("  ▌ You"); expect(rows[1]).toBe("    add a retry to the cache client"); expect(rows.join("\n")).not.toMatch(/\d\d:\d\d/)
    }
  })

  test("a time is never made up: a message whose time was not recorded has none", async () => {
    const rows = await shown(said(0), 70)
    expect(rows.length).toBe(2); expect(rows[0]).toBe("  ▌ You"); expect(rows[1]!.endsWith("cache client")).toBe(true); expect(rows.join("")).not.toMatch(/\d\d:\d\d/)
  })

  test("a long message wraps at spaces inside its row, and every word is still there", async () => {
    const long = Array.from({ length: 40 }, (_, i) => `word${i + 1}`).join(" ")
    const [head, ...rows] = await shown(said(today(8, 5), long), 70)
    expect(head).toBe("  ▌ You"); expect(rows.length).toBeGreaterThan(2); expect(rows[0]!.startsWith("    word1 ")).toBe(true)
    for (const r of rows) expect(r.length).toBeLessThanOrEqual(69) // the row's right edge stays free
    for (const r of rows) expect(r.startsWith("    word")).toBe(true) // every row stands under the heading's words, not under its mark
    expect(rows.join(" ").replace(/\s+/g, " ").trim()).toBe(long)
  })

  test("a message from another agent says who sent it on its first row", async () => {
    const rows = await shown(said(today(9, 41), "Review the cache module and report back.", { source: "collab", from: "roguescientist" }) as any, 70)
    expect(rows[0]).toBe("  ↳ from roguescientist"); expect(rows[1]).toContain("Review the cache module"); expect(rows.join("\n")).not.toContain("09:41")
  })

  test("while the conversation is being searched the rows have the whole width and no time is drawn over them", async () => {
    const item = said(today(14, 32))
    const rows = await shown(item, 70, findInItem(item as any, "retry", 70))
    expect(rows.join("\n")).toContain("add a retry to the cache client"); expect(rows.join("\n")).not.toContain("14:32")
  })
})

describe("the activity log in a narrow pane", () => {
  const { LogsPane, logColumns, logFilters, logSource } = require("../src/ui/other-panes") as typeof import("../src/ui/other-panes")

  test("the columns never add up to more than the pane has; the seconds give way, then part of the event's name, then the time", () => {
    for (let room = 0; room <= 200; room++) {
      const c = logColumns(room)
      expect(c.time + c.source + c.event + c.summary).toBe(room) // the summary has what the others leave, and nothing is drawn past the edge
      if (c.event) expect(c.event).toBeGreaterThanOrEqual(17) // "permission.reso…" and "permission.requ…" are still two different events
      if (c.time || c.source || c.event) expect(c.summary).toBeGreaterThanOrEqual(14) // room to say something
      if (c.time) expect(c.source).toBeGreaterThan(0) // where it came from stays longer than when
    }
    expect(logColumns(118)).toEqual({ time: 9, source: 15, event: 22, summary: 72 })
    expect(logColumns(66)).toEqual({ time: 9, source: 15, event: 22, summary: 20 })
    expect(logColumns(65)).toEqual({ time: 6, source: 7, event: 22, summary: 30 })
    expect(logColumns(44)).toEqual({ time: 6, source: 7, event: 17, summary: 14 }) // the floating log of a terminal 80 columns wide
    expect(logColumns(43)).toEqual({ time: 0, source: 7, event: 22, summary: 14 })
    expect(logColumns(38)).toEqual({ time: 0, source: 7, event: 17, summary: 14 })
    expect(logColumns(37)).toEqual({ time: 0, source: 7, event: 0, summary: 30 })
    expect(logColumns(20)).toEqual({ time: 0, source: 0, event: 0, summary: 20 })
    // the tool's own name is whole where the column holds it, and its mark where it does not; other sources as they are
    expect(logSource("roguescientist", 15)).toBe("roguescientist"); expect(logSource("roguescientist", 7)).toBe("◆"); expect(logSource("agent", 7)).toBe("agent")
  })

  test("what the log is narrowed to is said in whole parts beside the search field", () => {
    const parts: Array<[string, string]> = [["source", "all"], ["scope", "session"], ["+wire", ""]]
    expect(logFilters(40, parts)).toEqual({ shown: parts, width: 32 })
    expect(logFilters(31, parts)).toEqual({ shown: parts.slice(0, 2), width: 25 })
    expect(logFilters(24, parts)).toEqual({ shown: parts.slice(0, 1), width: 10 })
    expect(logFilters(9, parts)).toEqual({ shown: [], width: 0 })
  })

  /** The log over a stand-in for the application, with events whose summaries are longer than a narrow pane. */
  async function log(width: number) {
    const at = new Date(); at.setHours(7, 41, 55, 0)
    const events = [
      { id: 1, ts: at.getTime(), source: "agent", type: "turn.completed", summary: "Agent turn completed after reading the entry point" },
      { id: 2, ts: at.getTime(), source: "user", type: "permission.resolved", summary: "Allowed once: Edit src/cache.ts" },
      { id: 3, ts: at.getTime(), source: "roguescientist", type: "permission.requested", summary: "Edit src/cache.ts was asked for" },
    ]
    const app: any = { lab: { bus: { subscribe: () => () => {}, version: () => 0 }, store: { events: () => events } } }
    const t = await draw(<AppContext.Provider value={app}><ActiveContext.Provider value={true}><box width={width} height={10}><LogsPane sessionId="s1" width={width} height={10} /></box></ActiveContext.Provider></AppContext.Provider>, width + 6, 10)
    return t.text().split("\n").map(l => l.slice(0, width))
  }

  test("drawn in a pane of 46 columns: every row ends in its mark or its last word, and the two permission events read differently", async () => {
    const rows = await log(46)
    const row = (text: string) => rows.find(r => r.includes(text))!
    // the row that was wrong on screen showed five columns of the summary, cut at the pane's edge without a mark
    expect(row("turn.completed").trimEnd()).toBe(" 07:41 agent  turn.completed   Agent turn co…")
    expect(row("permission.reso").trimEnd()).toBe(" 07:41 user   permission.reso… Allowed once:…")
    expect(row("permission.requ").trimEnd()).toBe(" 07:41 ◆      permission.requ… Edit src/cach…")
    expect(rows[1]!.trimEnd()).toBe(" time  source event            summary")
    expect(rows[0]).toContain("source all  scope session")
    for (const r of rows) expect(Bun.stringWidth(r.trimEnd())).toBeLessThanOrEqual(45) // a column free at the pane's right edge
  })

  test("drawn wide it is as it was: the seconds, the source, the event's whole name and the summary", async () => {
    const rows = await log(100)
    expect(rows.find(r => r.includes("permission.resolved"))!.trimEnd()).toBe(" 07:41:55 user           permission.resolved   Allowed once: Edit src/cache.ts")
    expect(rows.find(r => r.includes("permission.requested"))!.trimEnd()).toBe(" 07:41:55 roguescientist permission.requested  Edit src/cache.ts was asked for")
    expect(rows[1]!.trimEnd()).toBe(" time     source         event                 summary")
  })

  test("in a pane too narrow for columns the summary is what is left, cut with its mark", async () => {
    const rows = await log(20)
    expect(rows.find(r => r.includes("Agent"))!.trimEnd()).toBe(" Agent turn comple…")
    for (const r of rows) expect(Bun.stringWidth(r.trimEnd())).toBeLessThanOrEqual(19)
  })
})

describe("a line of the conversation's own, and a row that was just opened", () => {
  const { ItemView, openedRowAlign } = require("../src/ui/transcript") as typeof import("../src/ui/transcript")
  const { findInItem, NOTICE_INSET } = require("../src/ui/find-text") as typeof import("../src/ui/find-text")
  const words = Array.from({ length: 30 }, (_, i) => `word${i + 1}`).join(" ")
  const notice = { kind: "notice" as const, id: "n1", ts: 1, level: "error" as const, text: `The agent stopped: ${words}` }
  const shown = async (width: number, find?: any) => {
    const t = await draw(<box width={width}><ItemView item={notice as any} expanded={false} selected={false} width={width} onToggle={() => {}} find={find} current={find ? 0 : undefined} /></box>, width + 4, 14)
    return t.text().split("\n").map(l => l.trimEnd()).filter(l => l.trim())
  }

  test("an error line that wraps leaves the pane's last column free, as every other row does, and loses no word", async () => {
    for (const width of [40, 47, 80]) {
      const rows = await shown(width)
      expect(rows.length).toBeGreaterThan(1)
      for (const r of rows) expect(Bun.stringWidth(r)).toBeLessThanOrEqual(width - 1) // it used to end in the column the pane's border is drawn beside
      expect(rows.join(" ").replace(/\s+/g, " ").trim()).toBe(`✗ The agent stopped: ${words}`)
    }
  })

  test("while it is searched it is laid out for the same room: no row runs past the column kept free", async () => {
    for (const width of [40, 47, 80]) {
      const find = findInItem(notice as any, "word", width)!
      expect(find.hits).toBe(30)
      for (const row of find.rows) expect(Bun.stringWidth(row.text)).toBeLessThanOrEqual(width - NOTICE_INSET)
      const rows = await shown(width, find)
      for (const r of rows) expect(Bun.stringWidth(r)).toBeLessThanOrEqual(width - 1)
      expect(rows.join(" ").replace(/\s+/g, " ")).toContain("word30")
    }
  })

  test("a row that was opened is brought back whole when the pane has the rows for it, and from its first line when it has not", () => {
    expect(openedRowAlign(5, 18)).toBe("nearest"); expect(openedRowAlign(18, 18)).toBe("nearest")
    expect(openedRowAlign(19, 18)).toBe("start"); expect(openedRowAlign(400, 18)).toBe("start")
  })
})

describe("the welcome screen's layout", () => {
  test("at every size the column fits the pane, and the name and the character fit the column", () => {
    for (let width = 1; width <= 260; width++) for (let height = 1; height <= 80; height++) for (const art of [true, false]) {
      const s = welcomeShape(width, height, art)
      expect(s.mainW).toBeGreaterThanOrEqual(1)
      if (width >= 5) expect(s.mainW).toBeLessThanOrEqual(width - 4)
      if (s.block) expect((s.art ? ART[s.art].cols + (s.art === "medium" ? 4 : 3) : 0) + NAME_BLOCK.cols).toBeLessThanOrEqual(s.mainW - 2)
      if (s.art) expect(ART[s.art].rows).toBeLessThanOrEqual(s.headH)
      if (!art) expect(s.art).toBeUndefined()
      expect(s.headH).toBeLessThanOrEqual(Math.max(2, Math.ceil(height / 2))) // the name never takes more than half the pane
    }
  })
  test("a pane too small for the stage has the name over the list, and a summary to read gets the rows", () => {
    expect(welcomeShape(110, 45, true)).toMatchObject({ mainW: 104, block: true, art: "medium", headH: 16, roomy: true, here: true })
    expect(welcomeShape(110, 29, true)).toMatchObject({ mainW: 104, block: false, art: "small", headH: 12, roomy: false, here: true })
    expect(welcomeShape(110, 33, true)).toMatchObject({ mainW: 104, block: true, art: "small", headH: 12 })
    expect(welcomeShape(110, 33, false)).toMatchObject({ block: true, headH: 7 })
    expect(welcomeShape(80, 33, false)).toMatchObject({ block: true, headH: 8 }) // the line under the name, where it does not fit beside it
    expect(welcomeShape(72, 33, false)).toMatchObject({ block: true, headH: 9 }) // and in two rows, where it does not fit whole
    expect(taglineRows(102)).toEqual({ beside: true, lines: [TAGLINE] })
    expect(taglineRows(80)).toEqual({ beside: false, lines: [TAGLINE] })
    expect(taglineRows(50).lines).toEqual(["An AI research lab running LLMs, CPUs, and GPUs", "across providers at once."])
    expect(welcomeShape(80, 21, true)).toMatchObject({ mainW: 76, block: false, headH: 2, roomy: false, here: false })
    expect(welcomeShape(80, 21, true).art).toBeUndefined() // a small terminal keeps its rows for the message box and the list
    expect(welcomeShape(200, 57, true, true)).toMatchObject({ mainW: 88, block: false, headH: 2, roomy: false })
    expect(welcomeShape(200, 57, true, true).art).toBeUndefined()
  })
  test("the board is there from 110 by 30, and what it holds never takes more rows or columns than the pane has", () => {
    for (let width = 100; width <= 260; width += 3) for (let height = 24; height <= 80; height++) for (const art of [true, false]) for (let said = 0; said <= 4; said++) {
      const b = welcomeBoard(width, height, art, said)
      if (width < BOARD_MIN.cols || height < BOARD_MIN.rows) { expect(b).toBeUndefined(); continue }
      const rows = b!.gaps.reduce((x, y) => x + y, 0) + b!.headH + (b!.example ? 6 : 5) + (b!.tall ? 8 : 4) + said + (b!.list ? b!.list + 3 : 0) + (b!.tip ? 3 : 0)
      expect(rows).toBeLessThanOrEqual(height)
      expect(b!.list).toBeLessThanOrEqual(KEY_ROWS)
      // the character, three columns, the name, and the pill beside it where it stands there, inside the margins
      const inner = width - 2 * BOARD_MARGIN, left = b!.who ? b!.who.cols + 3 : 0
      expect(left + nameCols(b!.size) + (b!.pill === "beside" ? 2 + PILL_W : 0)).toBeLessThanOrEqual(inner)
      if (b!.pill === "under") expect(left + TAGLINE.length + 2 + PILL_W).toBeLessThanOrEqual(inner)
      if (b!.who) { expect(b!.who.rows).toBeLessThanOrEqual(b!.headH); expect(b!.who.cols).toBe(mascotCols(b!.who.rows)) } else expect(art).toBe(false)
      expect((b!.size ? nameRows(b!.size) : NAME_BLOCK.rows + 2) + 2).toBeLessThanOrEqual(b!.headH)
      // a card with tiles needs thirty columns inside the frame: four tiles of eight
      if (b!.tall) expect((inner - 6) / 4).toBeGreaterThanOrEqual(30)
    }
  })
  test("a large pane has a larger character and name, and a low one gives up the tip, the example, and then the tiles", () => {
    expect(welcomeBoard(200, 58, true)).toMatchObject({ who: { cols: 35, rows: 19 }, size: 1.5, headH: 19, pill: "under", example: true, tall: true, list: 10, tip: true })
    expect(welcomeBoard(160, 46, true)).toMatchObject({ who: { cols: 24, rows: 13 }, size: 1, pill: "beside", example: true, tall: true, tip: true }) // the large name needs 146 columns
    expect(welcomeBoard(120, 34, true)).toMatchObject({ who: { cols: 19, rows: 10 }, size: 0, pill: "beside", example: true, tall: false, list: 7, tip: false }) // cards too narrow for tiles: the rows go to the example and the list
    expect(welcomeBoard(200, 58, false)).toMatchObject({ size: 1.5, headH: 10, pill: "beside" }) // the character turned off: the name alone
    expect(welcomeBoard(200, 58, false)!.who).toBeUndefined()
    expect(welcomeBoard(112, 40, true)!.pill).toBe("none") // no room beside the name or the line under it
    expect(welcomeBoard(109, 60, true)).toBeUndefined(); expect(welcomeBoard(200, 29, true)).toBeUndefined()
  })
  test("one thing asked several times is one row with how many more, and a row that stands alone is never folded", () => {
    const rows = [{ id: 1, title: "fix the test" }, { id: 2, title: "explain" }, { id: 3, title: "fix the test" }, { id: 4, title: "fix the test", waiting: true }, { id: 5, title: "fix the test" }]
    const folded = foldRepeats(rows, r => ("waiting" in r ? undefined : r.title))
    expect(folded.map(r => [r.id, r.more])).toEqual([[1, 2], [2, 0], [4, 0]]) // the latest stands for the others, and the one that waits is its own row
    expect(foldRepeats([], () => "x")).toEqual([])
    expect(rows[0]).toEqual({ id: 1, title: "fix the test" }) // what was given is not written on
  })
  test("the rows of the list are shared between this directory and the others, and never more than there are", () => {
    for (let here = 0; here <= 12; here++) for (let elsewhere = 0; elsewhere <= 12; elsewhere++) for (let budget = 0; budget <= 26; budget++) {
      const p = recentPlan(here, elsewhere, budget)
      expect(p.here).toBeLessThanOrEqual(here); expect(p.elsewhere).toBeLessThanOrEqual(elsewhere)
      expect(p.here + p.elsewhere + p.heads).toBeLessThanOrEqual(Math.max(0, budget))
      if (budget >= 2 && here + elsewhere) expect(p.here + p.elsewhere).toBeGreaterThan(0)
      if (p.heads === 2) { expect(p.here).toBeGreaterThan(0); expect(p.elsewhere).toBeGreaterThan(0) }
    }
    expect(recentPlan(4, 9, 10)).toEqual({ here: 4, elsewhere: 4, heads: 2 })
    expect(recentPlan(9, 9, 10)).toEqual({ here: 6, elsewhere: 2, heads: 2 })
    expect(recentPlan(0, 9, 10)).toEqual({ here: 0, elsewhere: 9, heads: 1 })
    expect(recentPlan(5, 9, 3)).toEqual({ here: 2, elsewhere: 0, heads: 1 })
  })
  test("git's own summary is read for the branch and the number of changed files", () => {
    expect(gitFacts("## main...origin/main [ahead 2]\n M src/a.ts\n?? notes.txt\n")).toEqual({ branch: "main", changed: 2 })
    expect(gitFacts("## feature/login\n")).toEqual({ branch: "feature/login", changed: 0 })
    expect(gitFacts("## No commits yet on main\n?? a\n")).toEqual({ branch: "main", changed: 1 })
    expect(gitFacts("## HEAD (no branch)\n")).toEqual({ branch: "no branch", changed: 0 })
    expect(gitFacts("fatal: not a git repository")).toBeUndefined(); expect(gitFacts("")).toBeUndefined()
  })
  test("how a conversation stands is said with the same marks everywhere", () => {
    expect(standingOf("waiting", [])).toMatchObject({ glyph: "●", tone: "warn", short: "waiting for you" })
    expect(standingOf("idle", ["permission"])).toMatchObject({ glyph: "●" })
    expect(standingOf("working", [])).toMatchObject({ glyph: "◐", tone: "agent" })
    expect(standingOf("error", [])).toMatchObject({ glyph: "✗", tone: "error" })
    expect(standingOf("idle", ["completed"])).toMatchObject({ glyph: "✓", tone: "good", short: "finished, not read" })
    expect(standingOf("idle", [])).toMatchObject({ glyph: "·", said: "" })
  })
  test("a table in a reply is as wide as its content, and a wide one wraps inside the pane", async () => {
    const { Markdown } = await import("../src/ui/primitives")
    // two columns stretched across the pane put each value half a screen from its name (Experiment 014)
    const small = (await draw(<Markdown content={"| Setting | Value |\n|---|---:|\n| Width | 64 |\n| Epochs | 11,477 |"} />, 70, 10)).text()
    expect(small).toContain("│ Width   │     64 │"); expect(small.split("\n").find(l => l.includes("┌"))!.trimEnd().length).toBeLessThan(30)
    const long = "| What was tried | What came of it |\n|---|---|\n| a learning rate of three in ten thousand with weight decay | the best validation accuracy of every attempt in the search |"
    const wide = (await draw(<Markdown content={long} />, 40, 14)).text().split("\n")
    // the right border is drawn on every row of the table, so nothing ran past the edge
    expect(wide.filter(l => l.includes("│")).every(l => l.trimEnd().endsWith("│"))).toBe(true); expect(wide.join(" ")).toContain("search")
  })
})
