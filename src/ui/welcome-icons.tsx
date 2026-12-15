/**
 * The pictures of the welcome screen's cards: an icon at the head of each card, and the marks of the agents and of
 * the places where work runs, each on a tile of its own. Where the terminal shows no real pictures each is a
 * character in its colour: the same place, the same meaning.
 */
import { useTheme } from "./context"
import { RenderedPicture, useImageMode } from "./kit/chart"
import { openPicture, type Opened } from "./kit/pictures"
import { hexRgb, type RGB } from "./kit/raster"
import { drawMark, drawShape, drawTile, markAlone } from "./kit/tiles"
import { agentMark } from "../core/marks"
import { iconFile } from "./agent-icon"
import { serviceMark } from "./service-icon"

export type IconKind = "gear" | "sparkles" | "chip" | "folder" | "clock" | "key" | "bulb" | "chevron"
/** What stands for each icon where there are no pictures. */
const GLYPH: Record<IconKind, string> = { gear: "◆", sparkles: "✦", chip: "▦", folder: "▰", clock: "◷", key: "◈", bulb: "•", chevron: "❯" }

const files = new Map<string, ReturnType<typeof Bun.file>>()
const open = (path: string): Opened | undefined => {
  let f = files.get(path)
  if (!f) { f = Bun.file(new URL(`../../assets/${path}`, import.meta.url)); files.set(path, f) }
  const art = f.name ? openPicture(f.name, 0, f.size) : { error: "no file" }
  return "error" in art ? undefined : art
}
const pictures = () => process.env.ROGUESCIENTIST_AGENT_ICONS !== "off"

/** A card's icon, `cols` by `rows` cells, in `color`. */
export function CardIcon({ kind, color, cols = 2, rows = 1 }: { kind: IconKind; color: string; cols?: number; rows?: number }) {
  const c = useTheme()
  const mode = useImageMode()
  const art = mode.protocol === "blocks" || !pictures() ? undefined : open(`icons/${kind}.png`)
  if (!art) return <box width={cols} height={rows} flexShrink={0} justifyContent="center"><text fg={color} selectable={false} wrapMode="none">{GLYPH[kind]}</text></box>
  return <RenderedPicture mode={mode} draw={(w, h) => drawShape(art, w, h, hexRgb(color), hexRgb(c.bg))} id={`card-icon-${kind}-${color}-${c.bg}-${cols}x${rows}`} width={cols} height={rows} />
}

/** Anthropic's mark is drawn in its own colour; other dark marks in the colour of the text. */
const INK: Record<string, string> = { "anthropic.png": "#D97757" }

/**
 * A mark on a tile four columns wide and two rows tall: an agent's, by its name (`agent`), or a place's where work
 * runs, by its id (`place`). `big` false: the mark alone, two columns by one row, for a card with one row to give.
 */
export function MarkTile({ agent, place, big = true }: { agent?: string; place?: string; big?: boolean }) {
  const c = useTheme()
  const mode = useImageMode()
  const svc = place ? serviceMark(place) : undefined, am = agent ? agentMark(agent) : undefined
  const file = agent ? iconFile(agent) : svc?.file
  const path = !file ? undefined : agent ? `agents/${file}` : `services/${file}`
  const cols = big ? 4 : 2, rows = big ? 2 : 1
  const art = mode.protocol === "blocks" || !pictures() || !path ? undefined : open(path)
  if (!art) return <box width={cols} height={rows} flexShrink={0} alignItems="center" justifyContent="center">
    <text fg={am?.color ?? svc?.color ?? c.muted} selectable={false} wrapMode="none">{am?.glyph ?? svc?.glyph ?? "▪"}</text>
  </box>
  const ink: RGB = hexRgb(INK[file!.replace(/^.*\//, "")] ?? c.text), paper = hexRgb(c.bg)
  // made only when the picture is drawn: the place memoises it by its id
  const draw = big ? (w: number, h: number) => drawTile(markAlone(art, ink), w, h, paper, hexRgb(c.panel), hexRgb(c.border)) : (w: number, h: number) => drawMark(markAlone(art, ink), w, h, paper)
  return <RenderedPicture mode={mode} draw={draw} id={`mark-tile-${path}-${c.bg}-${big ? "tile" : "bare"}`} width={cols} height={rows} />
}
