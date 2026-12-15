import { describe, expect, test } from "bun:test"
import { THEMES } from "../src/config/theme"

const channel = (v: number) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
const luminance = (hex: string) => { const [r, g, b] = [1, 3, 5].map(i => channel(parseInt(hex.slice(i, i + 2), 16) / 255)); return 0.2126 * r! + 0.7152 * g! + 0.0722 * b! }
/** WCAG contrast ratio between two colours. */
const contrast = (a: string, b: string) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi! + 0.05) / (lo! + 0.05) }

describe("themes are readable", () => {
  const textRoles = ["text", "muted", "faint", "accent", "agent", "good", "warn", "error"] as const
  for (const theme of THEMES) {
    test(`${theme.name}: every text colour reaches 4.5:1 on the background and on panels`, () => {
      for (const role of textRoles) for (const surface of ["bg", "panel"] as const) {
        const ratio = contrast(theme[role], theme[surface])
        if (ratio < 4.5) throw new Error(`${theme.name}: ${role} ${theme[role]} on ${surface} ${theme[surface]} is ${ratio.toFixed(2)}:1`)
      }
      // selected rows and code blocks: body text stays comfortable, secondary text stays legible
      expect(contrast(theme.text, theme.raised)).toBeGreaterThan(7)
      expect(contrast(theme.muted, theme.raised)).toBeGreaterThan(4.5)
      expect(contrast(theme.faint, theme.raised)).toBeGreaterThan(3)
    })
    test(`${theme.name}: the three text levels stay apart, and diffs keep their text readable`, () => {
      const [text, muted, faint] = [theme.text, theme.muted, theme.faint].map(c => contrast(c, theme.panel))
      expect(text! / muted!).toBeGreaterThan(1.25)
      expect(muted! / faint!).toBeGreaterThan(1.2)
      expect(contrast(theme.text, theme.diffAdd)).toBeGreaterThan(7)
      expect(contrast(theme.text, theme.diffDel)).toBeGreaterThan(7)
      expect(contrast(theme.diffAdd, theme.diffDel)).toBeGreaterThan(1.02) // added and removed lines are not the same shade
    })
  }
  test("all colours are six-digit hex and theme names are unique", () => {
    for (const theme of THEMES) for (const [role, value] of Object.entries(theme)) if (typeof value === "string" && role !== "name" && role !== "label") expect(value).toMatch(/^#[0-9A-Fa-f]{6}$/)
    expect(new Set(THEMES.map(t => t.name)).size).toBe(THEMES.length)
  })
})
