import { useEffect, useState } from "react"
import { useActive, useTheme } from "./context"
import { RenderedPicture, useImageMode, type ImageMode } from "./kit/chart"
import { fitPicture, openPicture, type Opened } from "./kit/pictures"
import { hexRgb } from "./kit/raster"
import { Mascot, mascotCols, mascotRows, type MascotSize } from "./primitives"
import { insideGhostty } from "../ghostty"

const path = new URL("../../assets/roguescientist-portrait.png", import.meta.url)
const portrait = Bun.file(path)

type Frame = { kind: "still" | "glint" | "blink"; amount: number }
const STILL: Frame = { kind: "still", amount: 0 }
const GLINT: Frame[] = [0, 0.18, 0.38, 0.58, 0.78, 1].map(amount => ({ kind: "glint", amount }))
const BLINK: Frame[] = [0.55, 1, 0.55].map(amount => ({ kind: "blink", amount }))

function usePortraitMotion(active: boolean): Frame {
  const [frame, setFrame] = useState<Frame>(STILL)
  useEffect(() => {
    setFrame(STILL)
    if (!active || process.env.ROGUESCIENTIST_REDUCE_MOTION === "1") return
    let timer: ReturnType<typeof setTimeout>
    function play(sequence: Frame[], stepMs: number, index = 0) {
      const next = sequence[index]
      setFrame(next ?? STILL)
      timer = next
        ? setTimeout(() => play(sequence, stepMs, index + 1), stepMs)
        : setTimeout(() => play(BLINK, 65), 9000)
    }
    timer = setTimeout(() => play(GLINT, 80), 500)
    return () => clearTimeout(timer)
  }, [active])
  return frame
}

// Keep the artwork still. Change only colored reflections and highlights inside the goggles.
function drawPortrait(art: Opened, width: number, height: number, background: ReturnType<typeof hexRgb>, frame: Frame) {
  const rgba = fitPicture(art, width, height, background, background)
  if (frame.kind === "still") return rgba

  const scale = Math.min(width / art.width, height / art.height)
  const w = Math.round(art.width * scale), h = Math.round(art.height * scale)
  const x0 = Math.floor((width - w) / 2), y0 = Math.floor((height - h) / 2)
  for (let y = Math.floor(h * 0.36); y < Math.ceil(h * 0.56); y++) {
    for (let x = Math.floor(w * 0.27); x < Math.ceil(w * 0.74); x++) {
      const i = ((y + y0) * width + x + x0) * 4
      const r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!
      const u = x / w, v = y / h
      if (frame.kind === "glint") {
        if (g < 150 || g < r + 60 || g < b + 40) continue // only the green of the lenses
        const travel = 0.27 + frame.amount * 0.50
        const strength = Math.max(0, 1 - Math.abs(u + (v - 0.46) * 0.6 - travel) / 0.027) * 0.72
        rgba[i] = Math.round(r + (225 - r) * strength)
        rgba[i + 1] = Math.round(g + (255 - g) * strength)
        rgba[i + 2] = Math.round(b + (235 - b) * strength)
      } else {
        const left = u > 0.31 && u < 0.385 && v > 0.38 && v < 0.47
        const right = u > 0.555 && u < 0.63 && v > 0.38 && v < 0.47
        if ((!left && !right) || r < 175 || g < 185 || b < 165) continue
        if (Math.abs(v - 0.425) <= 0.034 * (1 - frame.amount)) continue
        rgba[i] = 88
        rgba[i + 1] = 228
        rgba[i + 2] = 132
      }
    }
  }
  return rgba
}

export function MascotPicture({ size }: { size: MascotSize }) {
  const mode = useImageMode()
  if (mode.protocol === "blocks") {
    // Ghostty reports its pixel dimensions after startup. Keep the picture's space while we wait.
    if (insideGhostty() && process.env.ROGUESCIENTIST_CHARTS !== "blocks") return <box width={mascotCols(size)} height={mascotRows(size)} flexShrink={0} />
    return <Mascot size={size} />
  }
  const art = openPicture(portrait.name!, 0, portrait.size)
  if ("error" in art) return <Mascot size={size} />
  return <Portrait art={art} mode={mode} size={size} />
}

function Portrait({ size, art, mode }: { size: MascotSize; art: Opened; mode: ImageMode }) {
  const { bg } = useTheme()
  const active = useActive()
  const frame = usePortraitMotion(active)
  const background = hexRgb(bg)
  return <RenderedPicture
    mode={mode}
    draw={(width, height) => drawPortrait(art, width, height, background, frame)}
    id={`roguescientist-mascot-${size}-${bg}-${frame.kind}-${frame.amount}`}
    width={mascotCols(size)}
    height={mascotRows(size)}
  />
}
