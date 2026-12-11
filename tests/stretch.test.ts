import { describe, expect, test } from "bun:test"
import type { Item } from "../src/core/types"
import { quietRows } from "../src/ui/kit/derive"
import { cutRows, isStretch, lineOf, newestReply, stretchRows, stretchSays, type Stretch } from "../src/ui/kit/stretch"
import { conversationRows, lineId, selectableRows } from "../src/ui/transcript"

let n = 0
const at = () => 1_000_000 + ++n * 60_000
const you = (text: string): Item => ({ kind: "user", id: `u${++n}`, ts: at(), text, source: "user" })
const roguescientist = (text: string): Item => ({ kind: "user", id: `d${++n}`, ts: at(), text, source: "collab", from: "Rogue Scientist" })
const path = (name: string, text: string): Item => ({ kind: "user", id: `p${++n}`, ts: at(), text: `Path "${name}" asks you for compute: ${text}`, source: "collab", from: `path ${name}` })
const says = (text: string): Item => ({ kind: "assistant", id: `a${++n}`, ts: at(), text })
const best = (): Item => ({ kind: "notice", id: `n${++n}`, ts: at(), level: "info", text: "New best: row 12 of roguescientist-score.jsonl, score 22.07 (lower is better; it was 22.08, row 9). Written by GPT; the code it ran is saved." })
const REPORT = 'Path "terra" (GPT via Codex) reported and goes on with its next idea (roguescientist path end terra ends it). Its report, as it wrote it and not checked by anyone:  Traced the **side** of puzzle 12.'

/** A run: the person asks, the agent answers, a path and Rogue Scientist speak and are answered, the person asks again, and it goes on. */
const run = () => [
  you("ask the thinkers"), says("I asked all eight."),
  roguescientist(REPORT), says("Terra found nothing new.\n\nMore words."), best(), roguescientist("Compute you gave out stands unused: \"agate\" has local:2."), says("I left it."),
  you("what did arch find"), says("Arch corrected a test."),
  path("prism", "2 more local cores"), says("Left prism's three cores as they are."), roguescientist("Rogue Scientist keeps you working: your turn ended, and the goal is open."), says("Started one path.\n\nIt is grain-boundary-flip."),
]

describe("the conversation is the person and the agent", () => {
  test("what passed between two of the person's messages is one stretch, and what goes on since the last is another", () => {
    const items = run(), parts = stretchRows(quietRows(items))
    expect(parts.map(p => (isStretch(p) ? (p.live ? "live" : "past") : "kind" in p ? p.kind : "steps"))).toEqual(["user", "assistant", "past", "user", "assistant", "live"])
    const [past, live] = parts.filter(isStretch) as [Stretch, Stretch]
    expect({ replies: past.replies, paths: past.paths, roguescientist: past.roguescientist, bests: past.bests }).toEqual({ replies: 2, paths: 1, roguescientist: 1, bests: 1 })
    // five entries, two minutes apart
    expect(past.ms).toBe(8 * 60_000)
    // Rogue Scientist's "go on" is not drawn and is not counted
    expect({ replies: live.replies, paths: live.paths, roguescientist: live.roguescientist }).toEqual({ replies: 2, paths: 1, roguescientist: 0 })
    expect(newestReply(live)?.kind === "assistant" && newestReply(live)!.id).toBe(items[items.length - 1]!.id)
    expect(newestReply(past)).toBeUndefined()
  })

  test("a conversation the person never wrote in has no stretch, and the results of agents asked while answering belong to the answer", () => {
    expect(stretchRows(quietRows([roguescientist(REPORT), says("noted"), roguescientist("more")])).some(isStretch)).toBe(false)
    const results = roguescientist("The agents you asked for have finished.\n\n## Sim GPT (sim): finished\nTask: look\n\nall good")
    const parts = stretchRows(quietRows([you("ask"), says("I will ask."), results, says("They agree.")]))
    expect(parts.some(isStretch)).toBe(false)
  })

  test("a message that is carried to the agent before it has answered the person stands as a line, and the answer stays the person's", () => {
    const parts = stretchRows(quietRows([you("submit it"), roguescientist(REPORT), says("Submitted."), roguescientist("Compute you gave out stands unused."), says("Left it.")]))
    expect(parts.map(p => (isStretch(p) ? (p.mid ? "mid" : p.live ? "live" : "past") : "kind" in p ? p.kind : "steps"))).toEqual(["user", "mid", "assistant", "live"])
    const all = conversationRows([you("submit it"), roguescientist(REPORT), says("Submitted."), you("thanks")], 100)
    expect(all.rows.filter(isStretch).map(p => [p.mid, p.open])).toEqual([[true, true]])
    // it has no heading for the keyboard to go to: only its line
    expect(selectableRows(all.rows, new Set(), 90).filter(id => id.endsWith(".stretch"))).toEqual([])
  })

  test("a line says whose a message is and how it begins", () => {
    expect(lineOf(roguescientist(REPORT))).toEqual({ voice: "path", who: "terra", what: "reported: Traced the side of puzzle 12." })
    expect(lineOf(path("prism", "2 more local cores"))).toEqual({ voice: "path", who: "prism", what: "asks for compute: 2 more local cores" })
    expect(lineOf(roguescientist("Compute you gave out stands unused."))).toEqual({ voice: "roguescientist", who: "Rogue Scientist", what: "Compute you gave out stands unused." })
    expect(lineOf(says("## Result\n\nThe **metallurgy** pilot is running."))?.what).toBe("Result")
    expect(lineOf(says('<roguescientist-delegate agent="codex" path="arch">look</roguescientist-delegate>'))?.what).toBe("asked for a research path: arch")
    expect(lineOf(roguescientist("Rogue Scientist keeps you working: your turn ended."))).toBeUndefined()
    expect(lineOf(says("  "))).toBeUndefined()
  })

  test("a stretch that is shut is one row to load, and one that is drawn can be cut", () => {
    const items = run()
    const shut = conversationRows(items, 4)
    // the live stretch holds 4 entries: with it the limit is reached, and the answer before it is not loaded
    expect(shut.rows.map(p => (isStretch(p) ? `${p.live ? "live" : "past"} from ${p.from}` : "kind" in p ? p.kind : "steps"))).toEqual(["live from 0"])
    expect(shut.hidden).toBe(items.length - 4)
    const all = conversationRows(items, 12)
    expect(all.rows.map(p => (isStretch(p) ? (p.open ? "open" : "shut") : "kind" in p ? p.kind : "steps"))).toEqual(["user", "assistant", "shut", "user", "assistant", "open"])
    expect(all.hidden).toBe(0)
    const cut = cutRows(stretchRows(quietRows(items)), 3)
    expect(cut.rows.length === 1 && isStretch(cut.rows[0]!) && cut.rows[0].from).toBe(1)
    expect(cut.hidden).toBe(items.length - 3)
    // opened by the person: its rows count, and are drawn
    const past = all.rows.find(p => isStretch(p) && !p.live)!
    const opened = conversationRows(items, 100, { open: new Set([past.id]) })
    expect(opened.rows.filter(isStretch).map(p => p.open)).toEqual([true, true])
  })

  test("the keyboard goes to a stretch, and to its lines once it is open; the agent's newest words are no line", () => {
    const items = run(), all = conversationRows(items, 100), past = all.rows.find(p => isStretch(p) && !p.live)!
    const live = all.rows.find(p => isStretch(p) && p.live) as Stretch
    const lines = live.rows.filter(r => "kind" in r && lineOf(r)).map(r => lineId(r.id))
    expect(selectableRows(all.rows, new Set(), 90)).toEqual([past.id, ...lines.slice(0, -1)])
    const open = conversationRows(items, 100, { open: new Set([past.id]) })
    // a note that has more to it keeps its own row among them
    const got = selectableRows(open.rows, new Set([past.id]), 90)
    expect(got.slice(0, got.indexOf(lines[0]!)).filter(id => id === past.id || id.endsWith(".line"))).toEqual([past.id, ...(past as Stretch).rows.filter(r => "kind" in r && lineOf(r)).map(r => lineId(r.id))])
  })

  test("a stretch says what it holds in the room it has, and a new best is the last to go", () => {
    const s = stretchRows(quietRows(run())).find(isStretch) as Stretch
    expect(stretchSays(s, 80).map(p => p.text)).toEqual(["2 replies", "1 from paths", "1 from Rogue Scientist", "★ 1 new best"])
    expect(stretchSays(s, 34).map(p => p.text)).toEqual(["1 from paths", "★ 1 new best"])
    expect(stretchSays(s, 16).map(p => p.text)).toEqual(["★ 1 new best"])
    expect(stretchSays(s, 5)).toEqual([])
  })
})
