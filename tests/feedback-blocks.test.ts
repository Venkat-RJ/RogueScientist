import { describe, expect, test } from "bun:test"
import { FEEDBACK_OPENING, feedbackText, refusedBlocks, refusedBoards } from "../src/board/feedback"
import { BLOCKS_HINT, BLOCK_LIMITS, blockLimitsText } from "../src/ui/kit/blocks"

const block = (o: object | string) => "Here it is.\n\n```roguescientist\n" + (typeof o === "string" ? o : JSON.stringify(o)) + "\n```\n\nDone."

describe("a block that was not drawn is said to the agent, whatever it was", () => {
  test("every refused block is found, with what it was meant to be and why", () => {
    const wide = { type: "table", title: "Runs", columns: Array.from({ length: 9 }, (_, i) => `c${i}`), rows: [] }
    expect(refusedBlocks(block(wide))).toEqual([{ what: "table", why: "columns has more than 8 entries" }])
    expect(refusedBlocks(block("{not json"))).toMatchObject([{ what: "block" }])
    expect(refusedBlocks(block({ type: "table", title: "ok", columns: ["a"], rows: [["x"]] }))).toEqual([])
    // a board names the type of its panels as well: it is a board wherever it says so
    const board = `{"title":"Search","panels":[${Array.from({ length: 13 }, () => '{"type":"plot","source":"a.jsonl","y":["loss"]}').join(",")}],"type":"board"}`
    expect(refusedBlocks(block(board))).toEqual([{ what: "board", why: "panels has more than 12 entries" }])
    expect(refusedBoards(block(board))).toEqual(["panels has more than 12 entries"])
    expect(refusedBoards(block(wide))).toEqual([])
  })
  test("the agent is told the limits, and is not asked to write a table again", () => {
    const text = feedbackText(undefined, [], [], { blocks: [{ what: "table", why: "columns has more than 8 entries" }] })
    expect(text.startsWith(`${FEEDBACK_OPENING} a table block of your reply: not valid, so the person sees it as the text you wrote.`)).toBe(true)
    expect(text).toContain("- columns has more than 8 entries")
    expect(text).toContain(blockLimitsText())
    expect(text).toContain("Nothing needs to be written again for it")
    // with a refused board as well, the board is what is asked for again
    const both = feedbackText(undefined, [], [], { refused: ["panels has more than 12 entries"], blocks: [{ what: "table", why: "x" }, { what: "plot", why: "y" }] })
    expect(both).toContain("- table: x"); expect(both).toContain("- plot: y"); expect(both).toContain("Hand the board over again as a valid block.")
  })
  test("the limits are told from the start, as the reader holds them", () => {
    expect(BLOCKS_HINT).toContain(blockLimitsText())
    expect(blockLimitsText()).toContain(`a table of ${BLOCK_LIMITS.columns} columns and ${BLOCK_LIMITS.rows} rows`)
  })
})
