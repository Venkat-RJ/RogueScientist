import type { ReactNode } from "react"
import { useContext } from "react"
import { PaneCloseContext, useTheme } from "./context"
import { BOLD } from "./primitives"
import { sectionBottom, sectionTop } from "./kit/section"

/**
 * One function of a pane in a frame of its own (see kit/section.ts). Its contents have `width - 4` columns, the
 * same as a pane that keeps two columns free at each side. `active`: the pane has the keyboard, which its edge
 * says in the accent colour, as the bar of a pane says it with a mark. `grow`: it takes the rows that are left.
 */
export function Section({ title, right, glyph, tone = "agent", width, grow, active, pad = 1, children }: {
  title: string; right?: string; glyph?: string; width: number; grow?: boolean; active?: boolean; pad?: number; children?: ReactNode
  /** The colour of the icon: each section has its own, so that sections are told apart before a word is read. */
  tone?: "agent" | "good" | "warn" | "accent" | "error" | "muted"
}) {
  const c = useTheme()
  // the pane that has the keyboard has the lighter edge, and no colour: a yellow edge said nothing (the person, 2026-12-09)
  const edge = active ? c.muted : c.border
  // the mark that closes the pane takes six columns of the edge, seven after words at its right: "─ × ─╮"
  const close = useContext(PaneCloseContext), marked = !!close && width >= 24
  const top = sectionTop((glyph ? glyph + " " : "") + title, right, marked ? width - 4 : width)
  return <box width={width} flexGrow={grow ? 1 : 0} flexShrink={grow ? 1 : 0} minHeight={grow ? 3 : undefined}>
    <box height={1} flexShrink={0} flexDirection="row">
      <text wrapMode="none" selectable={false} height={1} flexShrink={0}>
        <span fg={edge}>{top.open}</span>{glyph && top.title.startsWith(glyph + " ") ? <span fg={c[tone]}>{glyph + " "}</span> : null}<span fg={c.accent} attributes={BOLD}>{glyph && top.title.startsWith(glyph + " ") ? top.title.slice(glyph.length + 1) : top.title}</span><span fg={edge}>{top.rule}</span><span fg={c.faint}>{top.right}</span><span fg={edge}>{marked ? (top.right ? " ─" : "─") : top.close}</span>
      </text>
      {marked ? <box width={3} height={1} flexShrink={0} onMouseDown={e => { if (e.button === 0) { e.stopPropagation(); close!() } }}><text wrapMode="none" selectable={false} fg={c.muted}>{" × "}</text></box> : null}
      {marked ? <text wrapMode="none" selectable={false} flexShrink={0} fg={edge}>─╮</text> : null}
    </box>
    <box flexGrow={grow ? 1 : 0} flexShrink={grow ? 1 : 0} minHeight={grow ? 1 : undefined} border={["left", "right"]} borderColor={edge} paddingLeft={pad} paddingRight={pad} overflow="hidden">{children}</box>
    <text wrapMode="none" selectable={false} height={1} flexShrink={0} fg={edge}>{sectionBottom(width)}</text>
  </box>
}
