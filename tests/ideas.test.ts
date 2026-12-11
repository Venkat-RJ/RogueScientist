import { expect, test } from "bun:test"
import { closeTo, ideaWords, saidNotRun } from "../src/collab/ideas"

test("an idea is compared by the words that say what it is", () => {
  expect([...ideaWords("Try measuring the tilted bands for each n")]).toEqual(["tilt", "band"])
})

test("what is close to an idea is shown to the path that states it, said or measured, and nothing far from it", () => {
  // the ideas four agents of one run each had, without knowing of the others (2026-12-08)
  const others = [
    { who: 'said by the agent that leads', text: "Certified per-puzzle merge: combine amber diagonal bands, cropped catalogue seeds and accepted layouts" },
    { who: 'said by path "cedar"', text: "Build a verified per-puzzle portfolio from the independent candidate files, selecting the best layout" },
    { who: 'said by path "ochre"', text: "Optimize exact continuous layouts for n=3..15 with scipy differential evolution" },
    { who: 'measured by path "cedar"', text: "verified axis-aligned grid, no improvement", result: "score 28.93766992" },
  ]
  // the same idea in the same words is found; the lead's, which says "merge" where this says "portfolio", is not
  expect(closeTo("Portfolio all existing verified layouts per puzzle, including the lead's", others)).toEqual([
    'said by path "cedar": Build a verified per-puzzle portfolio from the independent candidate files, selecting the best layout',
  ])
  expect(closeTo("Measure a strictly axis-aligned grid against the baseline", others)).toEqual(['measured by path "cedar": verified axis-aligned grid, no improvement (score 28.93766992)'])
  expect(closeTo("Search generalized staircase families with a 45-degree band", others)).toEqual([])
  // one word is too little to compare
  expect(closeTo("bands", others)).toEqual([])
})

test("ideas said one after another with no experiment between them are counted back to the one that said them", () => {
  const now = 1_000_000_000_000, min = 60_000
  const idea = (from: string, at: number) => ({ from, path: from, text: "an idea", at })
  const ideas = [idea("luna", now - 8 * min), idea("amber", now - 7 * min), idea("luna", now - 5 * min), idea("luna", now - 1 * min)]
  // the first idea of a path is only noted
  expect(saidNotRun(ideas.slice(0, 2), "luna", undefined, now)).toBeUndefined()
  expect(saidNotRun(ideas, "luna", undefined, now)).toBe("That is 3 ideas you have said in 8 min, and you have started no experiment yet.")
  // an experiment started since: what was said before it is not counted
  expect(saidNotRun(ideas, "luna", now - 6 * min, now)).toBe("That is 2 ideas you have said since you last started an experiment, 5 min of them.")
  expect(saidNotRun(ideas, "luna", now - 2 * min, now)).toBeUndefined()
  expect(saidNotRun(ideas, "amber", undefined, now)).toBeUndefined()
})
