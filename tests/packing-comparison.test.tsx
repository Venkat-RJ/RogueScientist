import { expect, test } from "bun:test"
import { join } from "node:path"
import { writeFileSync } from "node:fs"
import { testRender } from "@opentui/react/test-utils"
import { act } from "react"
import { choosePacking, comparePackings } from "../src/board/packing-comparison"
import { LayoutsCard } from "../src/ui/packing-comparison"
import { tempDir } from "./helpers"

test("artifact columns select the packing visual, matching shapes regardless of row order or label", async () => {
  const root = tempDir("roguescientist-packing-board-")
  const file = (path: string, text: string) => {
    const absolutePath = join(root, path)
    writeFileSync(absolutePath, text)
    return { path, absolutePath, size: text.length }
  }
  const cols = "n,square_id,x,y,angle\n"
  const a = file("baseline.csv", cols + "1,0,1,1,0\n2,0,1,1,0\n2,1,2,1,0")
  const b = file("candidate.csv", cols + "2,0,2,1,0\n2,1,1,1,0\n1,0,1,1,0.5\n3,0,1,1,0\n3,1,2,1,0\n3,2,3,1,0")
  expect(choosePacking([a], [file("score.csv", "step,score\n1,2")], "grid", "motif")).toBeUndefined()
  const pair = choosePacking([a], [b], "grid", "motif")!
  const result = comparePackings(pair.before, pair.after)
  expect(result.unchanged).toBe(1)
  expect(result.changed.map(p => p.n)).toEqual([1, 3])
  expect(result.changed[1]!.before).toEqual([])
  ;(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true
  let view!: Awaited<ReturnType<typeof testRender>>
  expect(result.same.map(p => p.n)).toEqual([2])
  await act(async () => { view = await testRender(<LayoutsCard pair={pair} result={result} layouts={[]} width={80} height={30} />, { width:80, height:30 }) })
  try {
    await view.renderOnce()
    // every puzzle of the later run, in its order: a step with N or P ends the playing
    expect(view.captureCharFrame()).toContain("Layouts")
    expect(view.captureCharFrame()).toContain("Puzzle 1 · side")
    await act(async () => { view.mockInput.pressKey("n"); await Bun.sleep(25) })
    await view.renderOnce()
    expect(view.captureCharFrame()).toContain("Puzzle 2 · side 2")
    expect(view.captureCharFrame()).toContain("M plays")
    await act(async () => { view.mockInput.pressKey("p"); await Bun.sleep(25) })
    await view.renderOnce()
    expect(view.captureCharFrame()).toContain("Puzzle 1")
    // only the puzzle whose side is not what it was: puzzle 3 has no layout before and is not one of them
    expect(view.captureCharFrame()).toContain("1 of 3 changed side")
    await act(async () => { view.mockInput.pressKey("c"); await Bun.sleep(25) })
    await view.renderOnce()
    expect(view.captureCharFrame()).toContain("Puzzle 1 · side 1 to ")
    expect(view.captureCharFrame()).toContain("C shows all")
  } finally { await act(async () => view.renderer.destroy()) }
  writeFileSync(b.absolutePath, cols + "2,0,1,1,0")
  expect(() => comparePackings(pair.before, pair.after)).toThrow("Incomplete layout")
})
