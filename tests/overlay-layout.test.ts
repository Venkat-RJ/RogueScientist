import { describe, expect, test } from "bun:test"
import { fit, scrollThumb } from "../src/ui/overlays/fit"
import { previewLines, unmark, wrap } from "../src/ui/preview-text"

describe("overlay size", () => {
  test("an overlay never leaves a sliver of the screen behind it at the sides", () => {
    for (let W = 20; W <= 240; W++) for (const want of [46, 76, 84, 92, 96, 104, 134, 150]) {
      const f = fit(W, 40, want, 30)
      const margin = (W - f.w) / 2
      expect(f.w).toBeLessThanOrEqual(W)
      expect(f.x).toBeGreaterThanOrEqual(0)
      expect(f.x + f.w).toBeLessThanOrEqual(W)
      expect(margin === 0 || margin >= 6).toBe(true)
    }
  })
  test("it keeps the size it asked for when there is room, and the full width when there is not", () => {
    expect(fit(200, 60, 150, 44)).toMatchObject({ w: 150, h: 44, x: 25, inner: 146 })
    expect(fit(120, 36, 150, 44)).toMatchObject({ w: 120, h: 34, x: 0, y: 1 })
    expect(fit(120, 36, 76, 26)).toMatchObject({ w: 76, x: 22 })
    expect(fit(80, 24, 76, 26)).toMatchObject({ w: 80, h: 22, x: 0, y: 1 })
  })
  test("the tab bar and the status line stay visible above and below", () => {
    for (let H = 8; H <= 80; H++) { const f = fit(120, H, 100, 60); expect(f.y).toBeGreaterThanOrEqual(1); expect(f.y + f.h).toBeLessThanOrEqual(H - 1) }
  })
})

describe("list position marker", () => {
  test("nothing is drawn when the whole list is visible", () => {
    expect(scrollThumb(undefined, 20)).toBeUndefined()
    expect(scrollThumb({ start: 0, shown: 20, total: 20 }, 20)).toBeUndefined()
    expect(scrollThumb({ start: 0, shown: 20, total: 5 }, 20)).toBeUndefined()
  })
  test("it starts at the top, ends at the bottom and never fills the track", () => {
    for (const total of [21, 44, 200, 5000]) {
      const top = scrollThumb({ start: 0, shown: 20, total }, 20)!
      const end = scrollThumb({ start: total - 20, shown: 20, total }, 20)!
      expect(top.top).toBe(0)
      expect(end.top + end.size).toBe(20)
      expect(top.size).toBeGreaterThanOrEqual(1)
      expect(top.size).toBeLessThan(20) // a full track would say "nothing more", which is false
    }
  })
  test("it moves down as the list moves down and stays inside the track", () => {
    let last = -1
    for (let start = 0; start <= 180; start++) {
      const t = scrollThumb({ start, shown: 20, total: 200 }, 20)!
      expect(t.top).toBeGreaterThanOrEqual(last)
      expect(t.top + t.size).toBeLessThanOrEqual(20)
      last = t.top
    }
    expect(scrollThumb({ start: 999, shown: 20, total: 200 }, 20)!.top).toBe(18) // an out-of-range start is clamped
  })
})

describe("session preview text", () => {
  const text = (md: string) => unmark(md).map(l => l.text)
  test("markup is removed and what it says is kept", () => {
    expect(text("Here is **bold**, __also bold__, *italic*, _more italic_ and ~~gone~~.")).toEqual(["Here is bold, also bold, italic, more italic and gone."])
    expect(text("Use `bun test` to run them.")).toEqual(["Use bun test to run them."])
    expect(text("See [the guide](https://example.com/guide \"title\") and ![a picture](pic.png).")).toEqual(["See the guide and a picture."])
    expect(text("## Next steps\n* one\n+ two\n- three")).toEqual(["Next steps", "- one", "- two", "- three"])
  })
  test("ordinary text that only looks like markup is left alone", () => {
    expect(text("2 * 3 * 4 = 24 and 5*6 = 30")).toEqual(["2 * 3 * 4 = 24 and 5*6 = 30"])
    expect(text("rename my_var_name in __init__.py, keep _id_ and __all__")).toEqual(["rename my_var_name in __init__.py, keep _id_ and __all__"])
    expect(text("snake_case_name stays, so does a_b")).toEqual(["snake_case_name stays, so does a_b"])
    expect(text("`a*b*c` and `x_y_z` are code")).toEqual(["a*b*c and x_y_z are code"])
    expect(text("# not a heading without a space? #hashtag")).toEqual(["not a heading without a space? #hashtag"])
  })
  test("fence lines go, the code between them stays and is marked as code", () => {
    const lines = unmark("Before\n```ts\nconst a = **1**\n```\nAfter `x`\n~~~\nraw _text_\n~~~")
    expect(lines).toEqual([
      { text: "Before", code: false }, { text: "const a = **1**", code: true }, { text: "After x", code: false }, { text: "raw _text_", code: true },
    ])
  })
  test("an unclosed fence keeps the rest as code instead of losing it", () => {
    expect(unmark("Look:\n```\nline one\nline two")).toEqual([{ text: "Look:", code: false }, { text: "line one", code: true }, { text: "line two", code: true }])
  })
  test("prose is wrapped to the width, code is cut at the edge, and the height is capped", () => {
    const lines = previewLines("Here is what I found for **the project**.\n\n```ts\nimport { start } from \"./a-very-long-module-name-that-does-not-fit\"\n```\n\n" + "More. ".repeat(60), 30, 6)
    expect(lines.length).toBe(6)
    expect(lines[lines.length - 1]).toEqual({ text: "…", code: false })
    for (const l of lines) expect(Bun.stringWidth(l.text)).toBeLessThanOrEqual(30)
    expect(lines[0]!.text).toBe("Here is what I found for the")
    expect(lines.find(l => l.code)!.text).toBe("  import { start } from \"./a-v")
    expect(lines.some(l => l.text.includes("```") || l.text.includes("**"))).toBe(false)
  })
  test("a short answer is shown whole, without blank lines at the ends or doubled", () => {
    expect(previewLines("\n\nDone.\n\n\n\nAll 12 tests pass.\n\n", 40, 8).map(l => l.text)).toEqual(["Done.", "", "All 12 tests pass."])
    expect(previewLines("", 40, 8)).toEqual([])
  })
  test("wide characters and long words never overflow the width", () => {
    for (const l of wrap("日本語のテキストは幅が二倍です。".repeat(4) + " " + "x".repeat(95), 20, 50)) expect(Bun.stringWidth(l)).toBeLessThanOrEqual(20)
    expect(wrap("a".repeat(45), 20, 5)).toEqual(["a".repeat(20), "a".repeat(20), "a".repeat(5)])
    expect(wrap("one two three four five six seven", 9, 3)).toEqual(["one two", "three", "…"])
  })
})
