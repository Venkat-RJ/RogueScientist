import { describe, expect, test } from "bun:test"
import { lastRound, skeleton, skeletonLine } from "../src/ui/kit/others"

const t = (h: number, m: number, s = 0) => new Date(2026, 11, 12, h, m, s).getTime()
const ask = (id: string, at: number, end: number) => ({ id, at, end })

describe("the Sub agents pane, of what is not at work", () => {
  test("the last round is the sub agents that worked beside the newest one, and no earlier round", () => {
    const asks = [
      ask("deep", t(19, 52, 15), t(19, 54, 16)), ask("engine", t(19, 52, 15), t(19, 57, 19)), ask("wall", t(19, 52, 15), t(19, 56, 47)),
      ask("mind-a", t(19, 22, 12), t(19, 22, 14)), ask("mind-b", t(19, 22, 12), t(19, 27, 3)),
      ask("fall", t(19, 17, 47), t(19, 29, 34)), ask("sched", t(19, 17, 47), t(19, 41, 0)),
    ]
    expect(lastRound(asks).map(a => a.id)).toEqual(["deep", "engine", "wall"])
    // one that was still at work when the newest began worked beside it, whenever it began
    expect(lastRound(asks.slice(3)).map(a => a.id)).toEqual(["mind-a", "mind-b", "fall", "sched"])
    // one alone is a round of one, and no sub agent is no round
    expect(lastRound(asks.slice(6)).map(a => a.id)).toEqual(["sched"]); expect(lastRound([])).toEqual([])
  })
  test("while the newest is at work its round holds what ended beside it", () => {
    const now = t(20, 30)
    const asks = [ask("a", t(20, 10), now), ask("b", t(20, 10), t(20, 14)), ask("c", t(20, 10), now), ask("old", t(19, 52), t(19, 57))]
    expect(lastRound(asks).map(a => a.id)).toEqual(["a", "b", "c"])
  })
  test("the skeleton is the tree with nothing in it: the one that leads and three paths, each row as wide as the pane", () => {
    for (const inner of [40, 67, 100]) {
      const rows = skeleton(inner)
      expect(rows.map(r => r.guide)).toEqual(["● ", "│", "├─ ", "├─ ", "└─ "])
      for (const r of rows.filter(r => r.name)) expect(Bun.stringWidth(skeletonLine(r))).toBe(inner)
      // nothing in it is a word: bars only
      for (const r of rows) expect(`${r.name}${r.doing}${r.time}`.replace(/[░ ]/g, "")).toBe("")
      // the paths are not all of one length, as rows of what paths do are not
      expect(new Set(rows.slice(2).map(r => r.doing.trimEnd().length)).size).toBe(3)
    }
  })
})
