/**
 * Pictures from files: what an images panel draws. A file is opened once and kept, made smaller when it is large,
 * by its path, the time it was written and its size, so that a file written anew is opened again and one that is
 * not is never read twice. Fitting a picture into a place keeps its proportions; what it does not fill is the
 * panel's own colour.
 */
import { readFileSync } from "node:fs"
import { NativeImage, type RawImage } from "@opentui/core"

export const PICTURE_LIMITS = {
  /** A file larger than this is not opened. */
  bytes: 64 * 1024 * 1024,
  /** The longer side of what is kept, in pixels: more than a pane's picture has, in any terminal. */
  side: 640,
  /** How many opened pictures are kept. */
  kept: 32,
}

export interface Opened {
  rgba: Uint8Array
  width: number
  height: number
  /** The size of the file's picture before it was made smaller. */
  source: { width: number; height: number }
}
export type PictureState = Opened | { error: string }

const kept = new Map<string, PictureState>()

/** Pixels in rows of exactly `width * 4` bytes, copied out of the native image before it is let go. */
function tight(raw: RawImage): Uint8Array {
  const row = raw.width * 4
  if (raw.stride === row) return new Uint8Array(raw.data.subarray(0, row * raw.height))
  const out = new Uint8Array(row * raw.height)
  for (let y = 0; y < raw.height; y++) out.set(raw.data.subarray(y * raw.stride, y * raw.stride + row), y * row)
  return out
}

/** A picture file, opened. What cannot be shown says why in a few words. */
export function openPicture(abs: string, mtime: number, size: number): PictureState {
  const key = `${abs}\0${mtime}\0${size}`
  const hit = kept.get(key)
  if (hit) { kept.delete(key); kept.set(key, hit); return hit }
  let out: PictureState
  if (size > PICTURE_LIMITS.bytes) out = { error: `${Math.round(size / 1048576)} MB, too large to show` }
  else {
    let img: NativeImage | undefined, small: NativeImage | undefined
    try {
      img = NativeImage.decode(readFileSync(abs))
      const s = Math.min(1, PICTURE_LIMITS.side / Math.max(img.width, img.height))
      small = s < 1 ? img.resize({ width: Math.max(1, Math.round(img.width * s)), height: Math.max(1, Math.round(img.height * s)), kernel: "area" }) : img
      out = { rgba: tight(small.raw("rgba8")), width: small.width, height: small.height, source: { width: img.width, height: img.height } }
    } catch {
      // also a file that is still being written: when it is done, its time or size is new and it is opened again
      out = { error: "cannot be read as a picture" }
    } finally {
      if (small && small !== img) small.dispose()
      img?.dispose()
    }
  }
  kept.set(key, out)
  while (kept.size > PICTURE_LIMITS.kept) kept.delete(kept.keys().next().value!)
  return out
}

/** The plate a light mark stands on: near black, as a dark mark stands on white. */
export const DARK_PLATE: readonly [number, number, number] = [22, 22, 22]
/**
 * What an icon with a see-through ground is laid on. White, as for every dark or coloured mark, unless the mark
 * itself is white or nearly so: a white mark on white was a blank square (the icons of Groq, Z.ai, Grok and
 * OpenRouter in the Sub agents pane of a real run, 2026-12-13). Then it is the dark plate.
 */
export function plateFor(p: Opened): readonly [number, number, number] {
  let seen = 0, light = 0
  for (let i = 0; i < p.rgba.length; i += 4) {
    if (p.rgba[i + 3]! < 128) continue
    seen++
    if (p.rgba[i]! > 235 && p.rgba[i + 1]! > 235 && p.rgba[i + 2]! > 235) light++
  }
  const clear = p.rgba.length / 4 - seen
  return seen > 0 && clear > 0 && light / seen > 0.9 ? DARK_PLATE : [255, 255, 255]
}

/**
 * A picture in a place `width` by `height` pixels: as large as fits with its proportions kept, in the middle. A
 * small picture (a sample of 28 by 28) is made larger pixel by pixel, so that it stays sharp. Transparent pixels
 * are composited on the requested matte. Figures use white by default.
 */
export function fitPicture(p: Opened, width: number, height: number, background: readonly [number, number, number],
  matte: readonly [number, number, number] = [255, 255, 255]): Uint8Array {
  const out = new Uint8Array(width * height * 4)
  for (let i = 0; i < width * height; i++) { out[i * 4] = background[0]; out[i * 4 + 1] = background[1]; out[i * 4 + 2] = background[2]; out[i * 4 + 3] = 255 }
  const s = Math.min(width / p.width, height / p.height)
  const fw = Math.max(1, Math.min(width, Math.round(p.width * s))), fh = Math.max(1, Math.min(height, Math.round(p.height * s)))
  const src = NativeImage.fromRgba(p.rgba, p.width, p.height)
  let sized: NativeImage | undefined
  try {
    sized = fw === p.width && fh === p.height ? src : src.resize({ width: fw, height: fh, kernel: s < 1 ? "area" : "nearest" })
    const px = tight(sized.raw("rgba8")), left = Math.floor((width - fw) / 2), top = Math.floor((height - fh) / 2)
    for (let y = 0; y < fh; y++) for (let x = 0; x < fw; x++) {
      const i = (y * fw + x) * 4, o = ((top + y) * width + left + x) * 4, a = px[i + 3]! / 255
      out[o] = Math.round(px[i]! * a + matte[0] * (1 - a))
      out[o + 1] = Math.round(px[i + 1]! * a + matte[1] * (1 - a))
      out[o + 2] = Math.round(px[i + 2]! * a + matte[2] * (1 - a))
    }
  } finally {
    if (sized && sized !== src) sized.dispose()
    src.dispose()
  }
  return out
}
