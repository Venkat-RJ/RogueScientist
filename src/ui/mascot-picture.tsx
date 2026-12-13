import { useEffect, useState } from "react"
import { useActive, useTheme } from "./context"
import { RenderedPicture, useImageMode, type ImageMode } from "./kit/chart"
import { fitPicture, openPicture, type Opened } from "./kit/pictures"
import { hexRgb } from "./kit/raster"
import { insideGhostty } from "../ghostty"

/**
 * The Rogue Scientist character: the scientist in a framed card, wired to LLM, CPU and GPU. One picture, drawn in
 * the terminal's own pixels where it has them (Ghostty) and in the halves of characters everywhere else. Outside
 * its frame the picture is clear, so it stands on the paper of any theme.
 */
const file = Bun.file(new URL("../../assets/roguescientist-mascot.png", import.meta.url))

/** Where the glint goes: how far across it is, 0 to 1, or nothing while the picture is still. */
type Glint = number | undefined
const SWEEP = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1]

/** A glint across the visor half a second after the picture appears, then every nine seconds. */
function useGlint(active: boolean, moving: boolean): Glint {
  const [at, setAt] = useState<Glint>()
  useEffect(() => {
    setAt(undefined)
    if (!active || !moving || process.env.ROGUESCIENTIST_REDUCE_MOTION === "1") return
    let timer: ReturnType<typeof setTimeout>
    const play = (i: number) => {
      setAt(SWEEP[i])
      timer = setTimeout(() => i + 1 < SWEEP.length ? play(i + 1) : (setAt(undefined), timer = setTimeout(() => play(0), 9000)), 70)
    }
    timer = setTimeout(() => play(0), 500)
    return () => clearTimeout(timer)
  }, [active, moving])
  return at
}

/** The visor, as parts of the picture's width and height: only its orange is lit by the glint. */
const VISOR = { left: 0.29, right: 0.67, top: 0.49, bottom: 0.65 }

/** The picture fitted to `width` by `height` pixels on `paper`, with a band of light across the visor at `glint`. */
export function drawMascot(art: Opened, width: number, height: number, paper: readonly [number, number, number], glint: Glint): Uint8Array {
  const rgba = fitPicture(art, width, height, paper, paper)
  if (glint === undefined) return rgba
  const scale = Math.min(width / art.width, height / art.height)
  const w = Math.round(art.width * scale), h = Math.round(art.height * scale)
  const x0 = Math.floor((width - w) / 2), y0 = Math.floor((height - h) / 2)
  const travel = VISOR.left - 0.06 + glint * (VISOR.right - VISOR.left + 0.12)
  for (let y = Math.floor(h * VISOR.top); y < Math.ceil(h * VISOR.bottom); y++) {
    for (let x = Math.floor(w * VISOR.left); x < Math.ceil(w * VISOR.right); x++) {
      const i = ((y + y0) * width + x + x0) * 4
      const r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!
      if (r < 200 || g < 100 || g > 215 || b > 120) continue // only the orange of the visor
      const u = x / w, v = (y / h - VISOR.top) / (VISOR.bottom - VISOR.top)
      const strength = Math.max(0, 1 - Math.abs(u + (v - 0.5) * 0.08 - travel) / 0.03) * 0.75
      rgba[i] = Math.round(r + (255 - r) * strength)
      rgba[i + 1] = Math.round(g + (248 - g) * strength)
      rgba[i + 2] = Math.round(b + (225 - b) * strength)
    }
  }
  return rgba
}

/** The character in a place `cols` wide and `rows` tall. */
export function MascotPicture({ cols, rows }: { cols: number; rows: number }) {
  const mode = useImageMode()
  const art = openPicture(file.name!, 0, file.size)
  // Ghostty says how large its pixels are a moment after the start: the place is kept while it is asked
  const waiting = mode.protocol === "blocks" && insideGhostty() && process.env.ROGUESCIENTIST_CHARTS !== "blocks"
  if ("error" in art || waiting) return <box width={cols} height={rows} flexShrink={0} />
  return <Portrait art={art} mode={mode} cols={cols} rows={rows} />
}

function Portrait({ art, mode, cols, rows }: { art: Opened; mode: ImageMode; cols: number; rows: number }) {
  const { bg } = useTheme()
  // in the halves of characters the visor is a few cells: a glint there would only flicker
  const glint = useGlint(useActive(), mode.protocol !== "blocks")
  const paper = hexRgb(bg)
  return <RenderedPicture
    mode={mode}
    draw={(width, height) => drawMascot(art, width, height, paper, glint)}
    id={`roguescientist-mascot-${cols}x${rows}-${bg}-${glint ?? "still"}`}
    width={cols}
    height={rows}
  />
}
