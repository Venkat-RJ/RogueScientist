import type { ReactNode } from "react"
import { useTheme } from "../context"
import { BOLD, crop } from "../primitives"
import { fit, scrollThumb, type ScrollPosition } from "./fit"

export { fit, scrollThumb, type ScrollPosition }

export interface OverlayProps { W: number; H: number; props?: Record<string, any> }

/**
 * The one surface every overlay sits on.
 * A list that is longer than its window passes `scroll`, and the frame draws its position in the right margin,
 * so "there is more below" never has to be guessed. `onWheel` lets the mouse wheel move through that list.
 */
export function Frame({ W, H, width, height, title, right, footer, children, scroll, onWheel }: {
  W: number; H: number; width: number; height: number; title: string; right?: string; footer?: string; children: ReactNode
  scroll?: ScrollPosition; onWheel?: (step: 1 | -1) => void
}) {
  const c = useTheme()
  const f = fit(W, H, width, height)
  if (right && Bun.stringWidth(title) + Bun.stringWidth(right) + 2 > f.inner) right = undefined // the title is what must stay
  const track = f.h - 3 - (footer ? 1 : 0) // rows between the title and the footer
  const thumb = scrollThumb(scroll, track)
  return <box position="absolute" left={f.x} top={f.y} width={f.w} height={f.h} zIndex={100} backgroundColor={c.panel} border borderStyle="rounded" borderColor={c.border} paddingX={1}
    onMouseDown={e => e.stopPropagation()}
    onMouseScroll={e => { const d = e.scroll?.direction; if (onWheel && (d === "up" || d === "down")) { e.stopPropagation(); onWheel(d === "up" ? -1 : 1) } }}>
    <box height={1} flexShrink={0} flexDirection="row" justifyContent="space-between">
      <text fg={c.accent} attributes={BOLD} selectable={false} wrapMode="none">{crop(title, f.inner - (right ? right.length + 2 : 0))}</text>
      {right ? <text fg={c.faint} selectable={false} wrapMode="none">{right}</text> : null}
    </box>
    <box flexGrow={1} minHeight={0} overflow="hidden">{children}</box>
    {footer ? <box height={1} flexShrink={0}><text fg={c.faint} selectable={false} wrapMode="none">{crop(footer, f.inner)}</text></box> : null}
    {thumb ? <box position="absolute" right={0} top={1 + thumb.top} width={1} height={thumb.size} backgroundColor={c.border} /> : null}
  </box>
}

/** A selectable list row with a mouse target. */
export function Row({ selected, onPress, children, height = 1 }: { selected?: boolean; onPress?: () => void; children: ReactNode; height?: number }) {
  const c = useTheme()
  return <box height={height} flexShrink={0} backgroundColor={selected ? c.raised : undefined}
    onMouseDown={e => { if (e.button === 0 && onPress) { e.stopPropagation(); onPress() } }}>{children}</box>
}
