/**
 * A framed section of a pane: a box with rounded corners whose title sits in its top edge, with what is said of it
 * at the right end of that edge. The person, 2026-12-09, of a picture with each function of the middle column in a
 * frame of its own, liked the separate boxes for the functions and their rounded corners.
 *
 * The title in the edge costs one row where a title row and a rule under it cost three. Here are the edges as
 * text, in the parts that are drawn in different colours.
 */
import { fit } from "./layout"

/** Below this a pane has no room for frames and is drawn as it was, under its bar. */
export const FRAME_MIN_W = 52, FRAME_MIN_H = 12

export interface SectionTop { open: string; title: string; rule: string; right: string; close: string }

export function sectionTop(title: string, right: string | undefined, width: number): SectionTop {
  const w = Math.max(8, width), wide = (s: string) => Bun.stringWidth(s)
  // "╭─ " title " ───── " right " ─╮": the title is what must stay, so what is said at the right goes first
  let t = title, r = right ?? ""
  if (r && wide(t) + wide(r) + 9 > w) r = ""
  if (wide(t) + 6 > w) t = fit(t, Math.max(1, w - 6)).trimEnd()
  const rule = Math.max(0, w - 6 - wide(t) - (r ? wide(r) + 2 : 0))
  return { open: "╭─ ", title: t, rule: " " + "─".repeat(rule) + (r ? " " : ""), right: r, close: (r ? " " : "") + "─╮" }
}

export const sectionBottom = (width: number) => "╰" + "─".repeat(Math.max(0, width - 2)) + "╯"
