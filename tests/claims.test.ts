import { describe, expect, test } from "bun:test"
import { claimProblems, claimText, claimed } from "../src/board/claims"
import { readScore } from "../src/ui/kit/board"

const file = (...rows: Array<Record<string, unknown>>) => readScore(rows.map((row, i) => ({ n: i + 1, row })))
const said = (reply: string, name?: string) => claimed(reply, name).map(s => s.text)

describe("what a reply claims", () => {
  test("a number that follows best or score closely, with four or more significant digits, outside code", () => {
    expect(said("The best is 2.1818 bits per character.")).toEqual(["2.1818"])
    expect(said("Best (row 7): 2.1818, 0.2694 better than the baseline")).toEqual(["2.1818"])
    expect(said("It scored 0.9123 on the held-out set")).toEqual(["0.9123"])
    expect(said("best so far: 2.18")).toEqual([]) // too few digits to be read as one exact number
    expect(said("best: `2.1818`\n```\nscore = 2.1818\n```")).toEqual([])
    expect(said("lr 0.0003 gave the best result")).toEqual([])
    expect(said("version 1.2.3 is the best")).toEqual([])
  })
  test("a reported score and a gap to a target in the same reply stay distinct", () => {
    expect(said("The candidate scored **25.6644774767**. The score is still **3.6293540657** above the target.")).toEqual(["25.6644774767"])
    expect(said("Our score was 2.4531 percentage points below the baseline.")).toEqual([])
    expect(said("The score was 25.6645, above the target.")).toEqual(["25.6645"])
  })
  test("a word that names another measure between them makes it no claim, unless it is the score's own name", () => {
    expect(said("the best train loss was 0.5123")).toEqual([])
    expect(said("the best val loss was 1.1234", "val_loss")).toEqual(["1.1234"])
    expect(said("best val_bpb 2.1818", "val_bpb")).toEqual(["2.1818"])
  })
})

describe("a claim held against the score file", () => {
  const rows = file({ goal: "min", name: "val_bpb", baseline: 2.4512 }, { score: 2.3001, note: "wider", train: 2.0101 }, { score: 2.2345, note: "lr 3e-4" })
  test("a number some row holds, the baseline, or another field of a row, is backed", () => {
    expect(claimProblems("The best is 2.2345.", rows)).toEqual([])
    expect(claimProblems("The best is 2.23450.", rows)).toEqual([]) // written to more decimals than the row: still the row's number
    expect(claimProblems("Beat the baseline score of 2.4512.", rows)).toEqual([])
    expect(claimProblems("best: 2.0101", rows)).toEqual([])
  })
  test("one better than every attempt is said first, and one that no row holds after it", () => {
    const found = claimProblems("Best: 2.1818. Score of the second try: 2.2999.", rows)
    expect(found.map(f => f.beyond)).toEqual([true, false])
    expect(found[0]!.text).toBe("The reply gives 2.1818, better than every attempt in roguescientist-score.jsonl (the best there is 2.2345, row 3).")
    expect(found[1]!.text).toBe("The reply gives 2.2999, which no row of roguescientist-score.jsonl holds (the best there is 2.2345, row 3).")
  })
  test("a number far from the size of the scores is a measure of some other kind", () => {
    expect(claimProblems("best: 1234.5678", rows)).toEqual([])
    expect(claimProblems("best: 0.0012345", rows)).toEqual([])
  })
  test("the score of a row taken back is said as one that no longer counts", () => {
    const back = file({ goal: "min" }, { score: 2.3001 }, { score: 2.1001 }, { retracts: 3, note: "leaked the test set" })
    expect(claimProblems("The best is 2.1001.", back)[0]!.text).toBe("The reply gives 2.1001, the score of row 3 of roguescientist-score.jsonl, which no longer counts (taken back: leaked the test set).")
  })
  test("a percent can stand for a share", () => {
    const acc = file({ goal: "max" }, { score: 0.9123 })
    expect(claimProblems("Best accuracy score: 91.23%", acc)).toEqual([])
    const found = claimProblems("The best is 93.45%", acc)
    expect(found[0]).toMatchObject({ said: "93.45%", beyond: true })
  })
  test("nothing is said about a file with no score, and the agent is asked in its own words", () => {
    expect(claimProblems("The best is 2.1818.", file({ goal: "min" }))).toEqual([])
    const [p] = claimProblems("The best is 2.1818.", rows)
    expect(claimText(p!)).toStartWith("Rogue Scientist: Your reply gives 2.1818, better than every attempt")
    expect(claimText(p!)).toContain("Write the attempt that gave it to roguescientist-score.jsonl")
  })
})

test("a score named as somebody else's, from a leaderboard, is no claim of the agent's", () => {
  expect(claimed("The verified local score is still 28.93767. The leading public score is 22.03512, a gap of 6.90255 points.").map(c => c.text)).toEqual(["28.93767"])
  expect(claimed("The leaderboard best is 22.03512.")).toEqual([])
  // its own best, said plainly, still is one
  expect([...new Set(claimed("The best score is 22.03512.").map(c => c.text))]).toEqual(["22.03512"])
})

test("a figure taken over several attempts is nobody's score", () => {
  // Experiment 032: the reply compared two halves of a sweep, and the first figure was said to be in no row
  expect(claimed("One-pixel shifts had the largest effect, reducing average best validation error from 1.910% to 0.608%.", "Validation error (%)")).toEqual([])
  expect(claimed("The mean score of the last five runs was 2.3456.")).toEqual([])
  expect(claimed("The median of the best scores is 0.8125.").map(s => s.text)).toEqual([])
  // and a plain claim beside one still counts
  expect([...new Set(claimed("The average score was 2.3456; the best score is 2.1818.").map(s => s.text))]).toEqual(["2.1818"])
})
