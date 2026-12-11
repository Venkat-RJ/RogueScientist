import { expect, test } from "bun:test"
import { sectionBottom, sectionTop } from "../src/ui/kit/section"

const whole = (t: ReturnType<typeof sectionTop>) => t.open + t.title + t.rule + t.right + t.close

test("the top edge of a framed section carries its title, and what is said of it at the right end", () => {
  const t = sectionTop("◌ Sub agents", "none at work", 40)
  expect(whole(t)).toBe("╭─ ◌ Sub agents ──────── none at work ─╮")
  expect(Bun.stringWidth(whole(t))).toBe(40)
  expect(sectionBottom(40)).toBe("╰" + "─".repeat(38) + "╯")
  // with nothing to say at the right the rule runs to the corner
  expect(whole(sectionTop("Last jobs", undefined, 20))).toBe("╭─ Last jobs ──────╮")
})

test("the title is what stays where the edge is short: what is said at the right goes first, then the title is cut", () => {
  const gone = sectionTop("Research paths", "2 at work · 137 ended", 30)
  expect(gone.right).toBe(""); expect(whole(gone)).toBe("╭─ Research paths ───────────╮")
  const cut = sectionTop("Research paths", "137 ended", 14)
  expect(cut.right).toBe(""); expect(Bun.stringWidth(whole(cut))).toBe(14); expect(cut.title.endsWith("…")).toBe(true)
  for (const w of [8, 9, 17, 52, 80, 120]) expect(Bun.stringWidth(whole(sectionTop("▦ Compute", "nothing running", w)))).toBe(w)
})
