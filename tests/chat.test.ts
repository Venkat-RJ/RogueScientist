import { describe, expect, test } from "bun:test"
import { bar, bestMoved, bestValue, hourOf, isSurveyNote, isViewsNote, pathSaid, sameDay, spark, surveyCard, surveyNoteWho, viewSaid, viewsOf, withHeadline } from "../src/ui/kit/chat"
import { placedParts } from "../src/ui/chat-cards"
import type { SessionRecord } from "../src/core/types"
import type { PriorRow } from "../src/prior/store"

const span = (ms: number) => `${Math.round(ms / 1000)}s`

describe("the conversation's own design, as plain functions", () => {
  test("the first sentence of a reply is its headline, and a reply that opens with anything else is left alone", () => {
    expect(withHeadline("The best is 124,523. It came from the merge.\n\nMore.")).toBe("**The best is 124,523.** It came from the merge.\n\nMore.")
    expect(withHeadline("One sentence only")).toBe("**One sentence only**")
    // a number with a point in it does not end the sentence
    expect(withHeadline("It fell to 3.877 today. Then stood.")).toBe("**It fell to 3.877 today.** Then stood.")
    for (const left of ["```roguescientist\n{}\n```", "# Heading\n\ntext", "- one\n- two", "1. one\n2. two", "| a | b |\n|---|---|\n| 1 | 2 |", "I ran `check.py` first. Then more.", "See **this** now. Then more.", ""]) expect(withHeadline(left)).toBe(left)
  })

  test("a new best says how far it moved, and the last few bests are a small chart", () => {
    expect(bestValue("New best 124,523 · from outside · row 1")).toBe(124523); expect(bestValue("New best 25.61642944 · was 25.63")).toBe(25.61642944); expect(bestValue("Goal reached")).toBeUndefined()
    expect(bestMoved(124523, 124546)).toBe("▼23"); expect(bestMoved(0.92, 0.9)).toBe("▲0.02"); expect(bestMoved(5, undefined)).toBe(""); expect(bestMoved(5, 5)).toBe("")
    expect(spark([3, 2, 1])).toBe("█▅▁"); expect(spark([1])).toBe(""); expect(spark([2, 2, 2])).toBe("")
  })

  test("a bar says how far into its time something is, and never more than its cells", () => {
    expect(bar(0)).toEqual({ gone: "", left: "▱▱▱▱▱▱▱▱▱▱" }); expect(bar(0.5).gone).toBe("▰▰▰▰▰"); expect(bar(7).left).toBe(""); expect(bar(NaN).gone).toBe("")
    expect(pathSaid("running", 12 * 60_000, 60, span)).toBe("720s of 60m"); expect(pathSaid("queued", undefined, 60, span)).toBe("not started")
    expect(pathSaid("done", 41_000, 60, span)).toBe("ended at 41s"); expect(pathSaid("failed", 5000, 60, span)).toBe("failed"); expect(pathSaid("stopped", 0, 60, span)).toBe("stopped")
  })

  test("a time is its hour and minute whatever its day, and nothing when it was never recorded", () => {
    expect(hourOf(new Date(2026, 11, 4, 9, 7).getTime())).toBe("09:07"); expect(hourOf(0)).toBe("")
    expect(sameDay(new Date(2026, 11, 4, 23, 59).getTime(), new Date(2026, 11, 5, 0, 1).getTime())).toBe(false); expect(sameDay(new Date(2026, 11, 4, 0, 1).getTime(), new Date(2026, 11, 4, 23, 59).getTime())).toBe(true)
  })

  test("the views from outside are the conversations Rogue Scientist started with the note, each with how it stands", () => {
    const at = 1_800_000_000_000
    const rec = (id: string, title: string, status: SessionRecord["status"], createdAt: number, updatedAt: number, provider = "groq", model?: string): SessionRecord => ({ id, title, provider, ...(model ? { model } : {}), cwd: "/p", origin: "roguescientist", status, createdAt, updatedAt } as SessionRecord)
    const kids = [rec("a", "↳ fresh-mind-groq · A view before the work begins", "idle", at + 1000, at + 46_000, "groq", "openai/gpt-oss-120b"), rec("b", "↳ fresh-mind-grok · A view before the work begins", "working", at + 1000, at + 5000, "grok-cli"),
      rec("c", "↳ fresh-mind-z-ai · A view before the work begins", "error", at + 1000, at + 3000, "zai"), rec("d", "↳ sat-regions · a path", "working", at + 2000, at + 2000), rec("e", "↳ fresh-mind-late · A view", "idle", at + 3_600_000, at + 3_700_000)]
    const views = viewsOf(kids, at, at + 61_000, p => (p === "groq" ? "Groq" : p === "zai" ? "Z.ai" : "Grok via Grok Build"))
    expect(views.map(v => [v.agent, v.model, v.state])).toEqual([["Groq", "openai/gpt-oss-120b", "answered"], ["Grok via Grok Build", undefined, "thinking"], ["Z.ai", undefined, "failed"]])
    expect(views.map(v => viewSaid(v, span))).toEqual(["answered in 45s", "thinking · 60s", "failed"])
    // a turn stopped at a usage limit leaves the conversation idle with the service's words as its error: it gave no answer
    const limit = { ...rec("f", "↳ fresh-mind-gpt · A view before the work begins", "idle", at + 1000, at + 8000, "codex-cli", "gpt-6-luna"), error: "Codex said its usage limit is reached" }
    expect(viewsOf([limit], at, at + 61_000, () => "GPT via Codex").map(v => viewSaid(v, span))).toEqual(["failed"])
    expect(isViewsNote("Before the first research paths, Rogue Scientist asked GPT via Codex and Grok what an agent beginning on this problem would be least likely to take.")).toBe(true)
    expect(isSurveyNote("Before the first research paths, Rogue Scientist started a literature survey with Claude subscription (claude-opus-5-5): it searches the web")).toBe(true); expect(isViewsNote("Goal, as the agent set it")).toBe(false)
    // the survey is now started when the agent asks for it, and the note says so: a run of before still reads as one
    const asked = "Rogue Scientist started the literature survey the agent asked for, with Claude subscription (claude-opus-5-5): it searches the web"
    expect(isSurveyNote(asked)).toBe(true)
    expect(surveyNoteWho(asked)).toBe("Claude subscription (claude-opus-5-5)")
    expect(surveyNoteWho("Before the first research paths, Rogue Scientist started a literature survey with Codex (gpt-6): it searches the web")).toBe("Codex (gpt-6)")
  })

  test("the survey's card counts what the survey did between its start and its end, and says what it did last", () => {
    const rows: PriorRow[] = [
      { kind: "search", at: 50, by: "lead", query: "before the survey", found: [] },
      { kind: "survey", at: 100, by: "s1", state: "started", ends: 4000 },
      { kind: "search", at: 110, by: "s1", query: "addition chains", found: [] }, { kind: "page", at: 120, by: "s1", url: "https://www.example.org/paper", title: "Short chains" },
      { kind: "search", at: 125, by: "lead", query: "the lead's own", found: [] }, { kind: "note", at: 130, by: "s1", url: "https://example.org/paper", title: "Short chains" },
    ]
    expect(surveyCard(rows, 101)).toEqual({ state: "started", began: 100, at: 100, by: "s1", searches: 1, pages: 1, notes: 1, last: "noted: Short chains" })
    expect(surveyCard([...rows, { kind: "survey", at: 200, by: "s1", state: "ended" }, { kind: "search", at: 300, by: "s1", query: "after", found: [] }])).toMatchObject({ state: "ended", at: 200, searches: 1, pages: 1, notes: 1 })
    expect(surveyCard(rows.slice(0, 3))).toMatchObject({ last: "searching: addition chains" }); expect(surveyCard([rows[0]!])).toBeUndefined()
  })

  test("the place a row names is found in its words, so that its icon can stand before its name", () => {
    expect(placedParts("1 job started on Kaggle · 2 on this Mac")).toEqual(["1 job started on ", { place: "kaggle", name: "Kaggle" }, " · 2 on ", { place: "local", name: process.platform === "darwin" ? "this Mac" : "this computer" }])
    expect(placedParts("3 directions named")).toEqual(["3 directions named"])
  })
})

describe("the plate an icon stands on", () => {
  test("a white mark stands on a dark plate and every other on white: a white mark on white was a blank square", async () => {
    const { openPicture, plateFor, fitPicture, DARK_PLATE } = await import("../src/ui/kit/pictures")
    const { statSync } = await import("node:fs")
    const { join } = await import("node:path")
    const open = (name: string) => { const abs = join(import.meta.dir, "../assets/agents", name), art = openPicture(abs, 0, statSync(abs).size); if ("error" in art) throw new Error(`${name}: ${art.error}`); return art }
    for (const name of ["groq.png", "zai.png", "grok.png", "openrouter.png"]) expect([name, plateFor(open(name))]).toEqual([name, DARK_PLATE])
    for (const name of ["openai.png", "anthropic.png", "gemini.png", "nvidia.png", "roguescientist.png"]) expect([name, plateFor(open(name))]).toEqual([name, [255, 255, 255]])
    // drawn small, the white mark is no longer one flat colour
    const art = open("groq.png"), px = fitPicture(art, 32, 32, [0, 0, 0], plateFor(art)), seen = new Set<number>()
    for (let i = 0; i < px.length; i += 4) seen.add(px[i]!)
    expect(seen.size).toBeGreaterThan(1)
    const flat = fitPicture(art, 32, 32, [0, 0, 0]), was = new Set<number>()
    for (let i = 0; i < flat.length; i += 4) was.add(flat[i]!)
    expect([...was]).toEqual([255]) // as it was: every pixel white
  })
})
