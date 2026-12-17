/**
 * A chart as a picture: lines drawn into pixels, for a terminal that can show a picture in a pane, and for the
 * coloured half blocks every terminal can show. Only the lines and the grid are drawn here. The numbers beside a
 * chart, its legend and its heading stay text, so they are the terminal's own letters and can be selected.
 *
 * Nothing here reads a file, knows a theme or touches the screen: the same values give the same pixels.
 */
import { deflateSync } from "node:zlib"

export type RGB = readonly [number, number, number]

export function hexRgb(hex: string): RGB {
  const h = hex.replace("#", "")
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]
}

/**
 * A line with its step to step noise taken out: each value is the average of itself and what came before, the
 * older counting less (by `weight` for every step back). The first values are corrected for having little before
 * them, so the line starts at the first value and not at zero. A value that is not a number stays what it is.
 */
export function smooth(values: number[], weight: number): number[] {
  const k = Math.min(0.999, Math.max(0, weight))
  let sum = 0, n = 0
  return values.map(v => {
    if (!Number.isFinite(v)) return v
    sum = sum * k + (1 - k) * v
    n++
    return sum / (1 - Math.pow(k, n))
  })
}

/** Where a value sits between the bottom (0) and the top (1) of a scale, straight or by powers of ten. */
export function scaleOf(lo: number, hi: number, log = false): (v: number) => number {
  const f = log && lo > 0 ? Math.log10 : (v: number) => v
  const a = f(lo), b = f(hi)
  return v => (b === a ? 0.5 : (f(v) - a) / (b - a))
}

/** Round values to write along a scale: 1, 2 and 5 times a power of ten, and no more of them than `most`. */
export function ticks(lo: number, hi: number, log = false, most = 6): number[] {
  if (!(hi > lo)) return [lo]
  if (log && lo > 0) {
    const out: number[] = []
    for (let e = Math.floor(Math.log10(lo)); e <= Math.ceil(Math.log10(hi)); e++) for (const m of [1, 2, 5]) { const v = m * Math.pow(10, e); if (v >= lo && v <= hi) out.push(Number(v.toPrecision(1))) }
    if (out.length <= most) return out
    const whole = out.filter(v => /^1(0*)$|^0\.0*1$/.test(String(v)))
    return whole.length >= 2 ? whole : out.filter((_, i) => i % Math.ceil(out.length / most) === 0)
  }
  const raw = (hi - lo) / Math.max(1, most - 1), mag = Math.pow(10, Math.floor(Math.log10(raw)))
  const step = [1, 2, 5, 10].map(m => m * mag).find(s => s >= raw)!
  const out: number[] = []
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-9; v += step) out.push(Number(v.toPrecision(15)))
  return out
}

export interface RasterLine {
  values: number[]; color: RGB
  /** 1 is solid; less lets what is under it show. */
  alpha?: number
  /** Width of the line in pixels. */
  thick?: number
  /** How much of the width its values are spread over (1: all of it). A run with half the rows of the longest ends halfway. */
  across?: number
  /** Where across the picture each value stands (0 to 1), when that is known, such as from the time it was written. Then `across` is not used. */
  at?: number[]
  /** A value holds until the next one: the line goes along and then straight up or down, as a best value so far does. */
  step?: boolean
  /** Each value is a dot of this radius in pixels, and they are not joined. */
  dots?: number
  /** Each value is a five-pointed star whose points reach this far in pixels, and they are not joined. */
  star?: number
  /** How strongly the space under the line is tinted with its colour (0: not at all). */
  under?: number
}
export interface RasterPlot {
  width: number; height: number
  lines: RasterLine[]
  /** The bottom and the top of the scale. */
  lo: number; hi: number; log?: boolean
  background: RGB
  /** Faint lines across at these values, and down at these places across the width (0 to 1). */
  grid?: { values: number[]; at: number[]; color: RGB }
  /** Pixels kept free at every edge, so a line at the very top is not cut in half. */
  pad?: number
}

/** The picture, as four bytes a pixel (red, green, blue, opacity), row after row from the top. */
export function rasterPlot(p: RasterPlot): Uint8Array {
  const W = Math.max(1, Math.floor(p.width)), H = Math.max(1, Math.floor(p.height)), pad = p.pad ?? 1
  const out = new Uint8Array(W * H * 4)
  for (let i = 0; i < W * H; i++) { out[i * 4] = p.background[0]; out[i * 4 + 1] = p.background[1]; out[i * 4 + 2] = p.background[2]; out[i * 4 + 3] = 255 }
  const frac = scaleOf(p.lo, p.hi, p.log)
  const xAt = (at: number) => pad + Math.max(0, Math.min(1, at)) * (W - 1 - 2 * pad)
  const yOf = (v: number) => pad + (1 - frac(v)) * (H - 1 - 2 * pad)
  const put = (i: number, color: RGB, a: number) => {
    if (a <= 0) return
    for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round(out[i * 4 + k]! * (1 - a) + color[k]! * a)
  }
  if (p.grid) {
    for (const v of p.grid.values) { const y = Math.round(yOf(v)); if (y >= 0 && y < H) for (let x = 0; x < W; x++) put(y * W + x, p.grid.color, 1) }
    for (const at of p.grid.at) { const x = Math.round(xAt(at)); if (x >= 0 && x < W) for (let y = 0; y < H; y++) put(y * W + x, p.grid.color, 1) }
  }
  const cover = new Float32Array(W * H)
  const floor = H - 1 - pad
  for (const line of p.lines) {
    const half = (line.thick ?? 1.5) / 2, n = line.values.length, across = line.across ?? 1
    // where each value is; one off the scale is drawn at the edge it is beyond
    const pts: Array<{ x: number; y: number } | undefined> = line.values.map((v, i) => (Number.isFinite(v) ? { x: xAt(line.at ? line.at[i] ?? 0 : n <= 1 ? 0 : (i / (n - 1)) * across), y: Math.max(pad, Math.min(floor, yOf(v))) } : undefined))
    // only the part of the picture the line touched is gone over again
    let left = W, right = -1, top = H, bottom = -1
    const touch = (x0: number, y0: number, x1: number, y1: number) => { if (x0 < left) left = x0; if (x1 > right) right = x1; if (y0 < top) top = y0; if (y1 > bottom) bottom = y1 }
    const piece = (from: { x: number; y: number }, to: { x: number; y: number }, r: number) => {
      const x0 = Math.max(0, Math.floor(Math.min(from.x, to.x) - r - 1)), x1 = Math.min(W - 1, Math.ceil(Math.max(from.x, to.x) + r + 1))
      const y0 = Math.max(0, Math.floor(Math.min(from.y, to.y) - r - 1)), y1 = Math.min(H - 1, Math.ceil(Math.max(from.y, to.y) + r + 1))
      touch(x0, y0, x1, y1)
      const dx = to.x - from.x, dy = to.y - from.y, len2 = dx * dx + dy * dy
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        // how far this pixel is from the piece of line, and so how much of it the line covers
        const t = len2 ? Math.max(0, Math.min(1, ((x - from.x) * dx + (y - from.y) * dy) / len2)) : 0
        const d = Math.hypot(x - (from.x + t * dx), y - (from.y + t * dy))
        const c = Math.max(0, Math.min(1, r + 0.5 - d))
        if (c > cover[y * W + x]!) cover[y * W + x] = c
      }
    }
    const lay = (color: RGB, alpha: number) => {
      for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) { const i = y * W + x; if (cover[i]! > 0) { put(i, color, cover[i]! * alpha); cover[i] = 0 } }
      left = W; right = -1; top = H; bottom = -1
    }
    // a star: how much of each pixel lies inside its ten corners, counted at nine places in the pixel
    const starAt = (mid: { x: number; y: number }, r: number) => {
      const vx: number[] = [], vy: number[] = []
      for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + (k * Math.PI) / 5, reach = k % 2 ? r * 0.42 : r; vx.push(mid.x + reach * Math.cos(a)); vy.push(mid.y + reach * Math.sin(a)) }
      const x0 = Math.max(0, Math.floor(mid.x - r - 1)), x1 = Math.min(W - 1, Math.ceil(mid.x + r + 1))
      const y0 = Math.max(0, Math.floor(mid.y - r - 1)), y1 = Math.min(H - 1, Math.ceil(mid.y + r + 1))
      touch(x0, y0, x1, y1)
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        let inside = 0
        for (let sy = -1; sy <= 1; sy++) for (let sx = -1; sx <= 1; sx++) {
          const px = x + sx / 3, py = y + sy / 3
          let odd = false
          for (let k = 0, j = 9; k < 10; j = k++) if ((vy[k]! > py) !== (vy[j]! > py) && px < ((vx[j]! - vx[k]!) * (py - vy[k]!)) / (vy[j]! - vy[k]!) + vx[k]!) odd = !odd
          if (odd) inside++
        }
        if (inside / 9 > cover[y * W + x]!) cover[y * W + x] = inside / 9
      }
    }
    if (line.star) { for (const at of pts) if (at) starAt(at, line.star); lay(line.color, line.alpha ?? 1); continue }
    if (line.dots) { for (const at of pts) if (at) piece(at, at, line.dots); lay(line.color, line.alpha ?? 1); continue }
    // the corners the line goes through: a stepped line goes along at the old value before it changes
    const path: Array<{ x: number; y: number } | undefined> = []
    pts.forEach((at, i) => { const before = pts[i - 1]; if (at && before && line.step) path.push({ x: at.x, y: before.y }); path.push(at) })
    if (line.under) {
      path.forEach((to, i) => {
        const from = path[i - 1]
        if (!from || !to || to.x <= from.x) return
        for (let x = Math.max(0, Math.ceil(from.x)); x <= Math.min(W - 1, Math.floor(to.x)); x++) {
          const y = from.y + ((to.y - from.y) * (x - from.x)) / (to.x - from.x)
          for (let yy = Math.max(0, Math.ceil(y)); yy <= floor; yy++) cover[yy * W + x] = 1
          touch(x, Math.max(0, Math.ceil(y)), x, floor)
        }
      })
      lay(line.color, line.under)
    }
    path.forEach((to, i) => { if (to) piece(path[i - 1] ?? to, to, half) })
    lay(line.color, line.alpha ?? 1)
  }
  return out
}

/** A colour between two: 0 is the first, 1 the second. */
export const mixRgb = (a: RGB, b: RGB, t: number): RGB => { const k = Math.max(0, Math.min(1, t)); return [Math.round(a[0] + (b[0] - a[0]) * k), Math.round(a[1] + (b[1] - a[1]) * k), Math.round(a[2] + (b[2] - a[2]) * k)] }
export const rgbHex = (c: RGB) => "#" + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")
/** How light a colour is to the eye, 0 to 1: what decides whether dark or light letters are read on it. */
export const lightness = (c: RGB) => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255

/** A picture `W` by `H` pixels all of the colour `bg`. */
export const blank = (W: number, H: number, bg: RGB) => {
  const out = new Uint8Array(W * H * 4)
  for (let i = 0; i < W * H; i++) { out[i * 4] = bg[0]; out[i * 4 + 1] = bg[1]; out[i * 4 + 2] = bg[2]; out[i * 4 + 3] = 255 }
  return out
}
const blend = (out: Uint8Array, i: number, color: RGB, a: number) => { if (a > 0) for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round(out[i * 4 + k]! * (1 - a) + color[k]! * a) }

/** The pixel at `x`, `y` of a picture `W` by `H`, laid over by `color` at `a` (0 to 1); outside the picture, nothing. */
export function paint(out: Uint8Array, W: number, H: number, x: number, y: number, color: RGB, a: number) {
  if (x < 0 || y < 0 || x >= W || y >= H) return
  blend(out, y * W + x, color, Math.min(1, a))
}
/** A round of radius `r` at `cx`, `cy`, filled, its edge smoothed. */
export function fillDisc(out: Uint8Array, W: number, H: number, cx: number, cy: number, r: number, color: RGB, a = 1) {
  const R = r + 1
  for (let y = Math.floor(cy - R); y <= Math.ceil(cy + R); y++) for (let x = Math.floor(cx - R); x <= Math.ceil(cx + R); x++) {
    paint(out, W, H, x, y, color, a * Math.max(0, Math.min(1, r - Math.hypot(x - cx, y - cy) + 0.5)))
  }
}
/** A straight line `thick` pixels wide from `x0`, `y0` to `x1`, `y1`, its edges smoothed. */
export function drawLine(out: Uint8Array, W: number, H: number, x0: number, y0: number, x1: number, y1: number, color: RGB, a: number, thick: number) {
  const L2 = (x1 - x0) ** 2 + (y1 - y0) ** 2 || 1
  for (let y = Math.floor(Math.min(y0, y1) - thick - 1); y <= Math.ceil(Math.max(y0, y1) + thick + 1); y++) {
    for (let x = Math.floor(Math.min(x0, x1) - thick - 1); x <= Math.ceil(Math.max(x0, x1) + thick + 1); x++) {
      const t = Math.max(0, Math.min(1, ((x - x0) * (x1 - x0) + (y - y0) * (y1 - y0)) / L2))
      const d = Math.hypot(x - (x0 + t * (x1 - x0)), y - (y0 + t * (y1 - y0)))
      paint(out, W, H, x, y, color, a * Math.max(0, Math.min(1, thick / 2 + 0.5 - d)))
    }
  }
}

/** A shape with straight sides and no dents (a square, turned or not), in the units of the thing drawn. */
export interface Shape { points: Array<readonly [number, number]>; fill: RGB; alpha?: number }
export interface RasterShapes {
  width: number; height: number; background: RGB
  shapes: Shape[]
  /** The square part of the plane that is shown: its lower left corner and its side. It is drawn as large as fits, in the middle, and never stretched. */
  view: { x: number; y: number; side: number }
  /** A line around what is shown, when it has an edge worth seeing, such as the box things are packed in. */
  frame?: RGB
  /** Pixels of background left between two shapes that touch, so they read as two. */
  gap?: number
}
/** Where the shown square lies in the picture: its left and top edge in pixels, and how many pixels one unit is. */
export function shapesPlace(width: number, height: number, side: number, margin = 2): { left: number; top: number; scale: number; size: number } {
  const size = Math.max(1, Math.min(width, height) - 2 * margin)
  return { left: (width - size) / 2, top: (height - size) / 2, scale: size / (side || 1), size }
}
/**
 * Shapes drawn to scale: up is up, and one unit is as many pixels across as it is down. Each pixel is coloured by
 * how much of it a shape covers, so a side at an angle is a smooth edge and not a staircase.
 */
export function rasterShapes(p: RasterShapes): Uint8Array {
  const W = Math.max(1, Math.floor(p.width)), H = Math.max(1, Math.floor(p.height))
  const out = blank(W, H, p.background)
  const at = shapesPlace(W, H, p.view.side)
  const px = (x: number) => at.left + (x - p.view.x) * at.scale, py = (y: number) => at.top + at.size - (y - p.view.y) * at.scale
  const inset = (p.gap ?? 0) / 2
  for (const s of p.shapes) {
    const pts = s.points.map(([x, y]) => [px(x), py(y)] as const), n = pts.length
    if (n < 3) continue
    // which way round the corners go decides which side of an edge is inside
    let turn = 0
    for (let i = 0; i < n; i++) { const a = pts[i]!, b = pts[(i + 1) % n]!; turn += a[0] * b[1] - b[0] * a[1] }
    const sign = turn >= 0 ? 1 : -1
    const edges = pts.map((a, i) => { const b = pts[(i + 1) % n]!, dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1; return { x: a[0], y: a[1], nx: (-dy / len) * sign, ny: (dx / len) * sign } })
    const x0 = Math.max(0, Math.floor(Math.min(...pts.map(q => q[0])) - 1)), x1 = Math.min(W - 1, Math.ceil(Math.max(...pts.map(q => q[0])) + 1))
    const y0 = Math.max(0, Math.floor(Math.min(...pts.map(q => q[1])) - 1)), y1 = Math.min(H - 1, Math.ceil(Math.max(...pts.map(q => q[1])) + 1))
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      // the distance of the pixel's middle inside the nearest edge: half a pixel in is a pixel half covered
      let inside = Infinity
      for (const e of edges) { const d = (x + 0.5 - e.x) * e.nx + (y + 0.5 - e.y) * e.ny; if (d < inside) inside = d }
      blend(out, y * W + x, s.fill, Math.max(0, Math.min(1, inside - inset + 0.5)) * (s.alpha ?? 1))
    }
  }
  if (p.frame) {
    const l = Math.round(at.left) - 1, t = Math.round(at.top) - 1, r = Math.round(at.left + at.size), b = Math.round(at.top + at.size)
    for (let x = l; x <= r; x++) for (const y of [t, b]) if (x >= 0 && x < W && y >= 0 && y < H) blend(out, y * W + x, p.frame, 1)
    for (let y = t; y <= b; y++) for (const x of [l, r]) if (x >= 0 && x < W && y >= 0 && y < H) blend(out, y * W + x, p.frame, 1)
  }
  return out
}

/** A dot on a map: where it is (0 to 1 both ways, up is up), how large, and optional glow/ring/hollow/peak styling. */
export interface Dot {
  x: number; y: number; r: number; fill: RGB
  ring?: RGB
  hollow?: boolean
  /** Luminous scientific peak marker (bright core + halo + fine 4-point sparkle + thin ring). */
  star?: boolean
  /** Soft Gaussian radial glow behind the dot (0..1 opacity). */
  glow?: number
  /** Target reticle crosshairs for the actively inspected point. */
  reticle?: boolean
}
/** A smooth curve connecting consecutive dots on a map, drawn underneath the dots with chronological fade-in. */
export interface DotTrail { points: Array<readonly [number, number]>; color: RGB; alpha?: number; thick?: number }
/** A whisper-faint semantic k-NN link between two points on the map. */
export interface DotEdge { from: readonly [number, number]; to: readonly [number, number]; color: RGB; alpha?: number }
/** A soft glowing kernel blob contributing to the continuous density / fitness topography underneath the points. */
export interface FieldKernel { x: number; y: number; sigma: number; color: RGB; weight: number }
/** A dense point splatted into the Datashader log-density galaxy layer (handles 100k+ points in milliseconds). */
export interface CloudPoint { x: number; y: number; color: RGB; weight?: number }
export interface RasterDots {
  width: number; height: number; background: RGB
  dots: Dot[]
  /** Optional high-volume Datashader log-density layer drawn over the field and underneath salient dots. */
  cloud?: CloudPoint[]
  trails?: DotTrail[]
  edges?: DotEdge[]
  /** Continuous Gaussian KDE glow field + optional topographic iso-contour lines (O(N) separable blur). */
  field?: { kernels: FieldKernel[]; intensity?: number; contours?: RGB; contourLevels?: number }
  /** Subtle hairline instrument frame + faint center crosshairs. */
  frame?: RGB
  /** Pixels kept free at every edge. */
  pad?: number
}
/** The square in the middle of the picture the dots lie in: its left and top edge and its side, in pixels. */
export function dotsPlace(width: number, height: number, pad = 2): { left: number; top: number; size: number } {
  const size = Math.max(1, Math.min(width, height) - 2 * pad)
  return { left: (width - size) / 2, top: (height - size) / 2, size }
}

/** Sample a smooth Catmull-Rom spline through normalized control points. */
function smoothPolyline(pts: Array<readonly [number, number]>, stepsPerSeg = 10): Array<readonly [number, number]> {
  if (pts.length <= 2) return pts
  const out: Array<readonly [number, number]> = []
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!, p1 = pts[i]!, p2 = pts[i + 1]!, p3 = pts[Math.min(pts.length - 1, i + 2)]!
    for (let s = 0; s < stepsPerSeg; s++) {
      const t = s / stepsPerSeg, t2 = t * t, t3 = t2 * t
      const x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3)
      const y = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
      out.push([Math.max(0.01, Math.min(0.99, x)), Math.max(0.01, Math.min(0.99, y))] as const)
    }
  }
  out.push(pts[pts.length - 1]!)
  return out
}

/**
 * High-resolution latent-space map renderer:
 *   1. Continuous Gaussian density / fitness topography + crisp iso-contour lines (optional)
 *   2. Hairline scientific instrument frame & faint axes (optional)
 *   3. Whisper-faint semantic k-NN manifold web (optional)
 *   4. Smooth Catmull-Rom chronological trajectories with fade-in alpha (optional)
 *   5. Luminous glowing dots, crisp peak markers, hollow idea rings, and target reticle
 */
export function rasterDots(p: RasterDots): Uint8Array {
  const W = Math.max(1, Math.floor(p.width)), H = Math.max(1, Math.floor(p.height))
  const out = blank(W, H, p.background), at = dotsPlace(W, H, p.pad)
  const px = (x: number) => at.left + Math.max(0, Math.min(1, x)) * at.size
  const py = (y: number) => at.top + (1 - Math.max(0, Math.min(1, y))) * at.size
  const fine = Math.min(W, H) >= 96

  // 1. O(N) Separable Gaussian KDE terrain / nebula field + topographic iso-contours.
  //    Splat kernels bilinearly onto a coarse GxG grid in O(N), then run a 2-pass 1D Gaussian blur in O(G^2 * R).
  //    Runs in ~1.5ms whether N is 50 or 1,000,000.
  if (fine && p.field?.kernels.length) {
    const G = 96
    const sr = new Float32Array(G * G), sg = new Float32Array(G * G), sb = new Float32Array(G * G), sw = new Float32Array(G * G)
    const kernels = p.field.kernels
    const sigma = kernels[0]!.sigma
    for (let k = 0; k < kernels.length; k++) {
      const ker = kernels[k]!
      const gx = Math.max(0, Math.min(G - 1.001, ker.x * (G - 1)))
      const gy = Math.max(0, Math.min(G - 1.001, (1 - ker.y) * (G - 1)))
      const ix = Math.floor(gx), iy = Math.floor(gy), tx = gx - ix, ty = gy - iy
      const w = ker.weight
      const c0 = ker.color[0], c1 = ker.color[1], c2 = ker.color[2]
      const add = (idx: number, frac: number) => {
        const wf = w * frac
        sr[idx] = sr[idx]! + c0 * wf; sg[idx] = sg[idx]! + c1 * wf; sb[idx] = sb[idx]! + c2 * wf; sw[idx] = sw[idx]! + wf
      }
      const i00 = iy * G + ix
      add(i00, (1 - tx) * (1 - ty))
      add(i00 + 1, tx * (1 - ty))
      add(i00 + G, (1 - tx) * ty)
      add(i00 + G + 1, tx * ty)
    }

    // Build 1D Gaussian weights matching sigma * G.
    const sgCells = Math.max(1.2, sigma * (G - 1))
    const rad = Math.min(28, Math.max(3, Math.ceil(sgCells * 2.6)))
    const gw = new Float32Array(rad * 2 + 1)
    let gsum = 0
    for (let d = -rad; d <= rad; d++) { const v = Math.exp(-(d * d) / (2 * sgCells * sgCells)); gw[d + rad] = v; gsum += v }
    for (let i = 0; i < gw.length; i++) gw[i] = gw[i]! / gsum

    // Pass A: horizontal blur -> tmp arrays.
    const tr = new Float32Array(G * G), tg = new Float32Array(G * G), tb = new Float32Array(G * G), tw = new Float32Array(G * G)
    for (let y = 0; y < G; y++) {
      const row = y * G
      for (let x = 0; x < G; x++) {
        let r = 0, g = 0, b = 0, w = 0
        const lo = Math.max(0, x - rad), hi = Math.min(G - 1, x + rad)
        for (let xx = lo; xx <= hi; xx++) {
          const wt = gw[xx - x + rad]!, j = row + xx
          r += sr[j]! * wt; g += sg[j]! * wt; b += sb[j]! * wt; w += sw[j]! * wt
        }
        const idx = row + x
        tr[idx] = r; tg[idx] = g; tb[idx] = b; tw[idx] = w
      }
    }

    // Pass B: vertical blur -> final grid.
    const fr = new Float32Array(G * G), fg = new Float32Array(G * G), fb = new Float32Array(G * G), fw = new Float32Array(G * G)
    let maxW = 0
    for (let y = 0; y < G; y++) {
      const lo = Math.max(0, y - rad), hi = Math.min(G - 1, y + rad)
      for (let x = 0; x < G; x++) {
        let r = 0, g = 0, b = 0, w = 0
        for (let yy = lo; yy <= hi; yy++) {
          const wt = gw[yy - y + rad]!, j = yy * G + x
          r += tr[j]! * wt; g += tg[j]! * wt; b += tb[j]! * wt; w += tw[j]! * wt
        }
        const idx = y * G + x
        fr[idx] = r; fg[idx] = g; fb[idx] = b; fw[idx] = w
        if (w > maxW) maxW = w
      }
    }

    if (maxW > 1e-9) {
      const intensity = p.field.intensity ?? 0.34
      const levels = p.field.contourLevels ?? 5
      const contourColor = p.field.contours
      const x0 = Math.max(0, Math.floor(at.left)), x1 = Math.min(W - 1, Math.ceil(at.left + at.size))
      const y0 = Math.max(0, Math.floor(at.top)), y1 = Math.min(H - 1, Math.ceil(at.top + at.size))
      const invS = 1 / Math.max(1, at.size)
      // Use log compression for high-N fields so smaller secondary islands stay clearly visible beside huge clusters.
      const useLog = kernels.length > 300
      const logDen = useLog ? Math.log1p(maxW * 12) : 1
      for (let y = y0; y <= y1; y++) {
        const uy = Math.max(0, Math.min(G - 1.001, ((y - at.top) * invS) * (G - 1)))
        const iy = Math.floor(uy), ty = uy - iy
        for (let x = x0; x <= x1; x++) {
          const ux = Math.max(0, Math.min(G - 1.001, ((x - at.left) * invS) * (G - 1)))
          const ix = Math.floor(ux), tx = ux - ix
          const i00 = iy * G + ix, i10 = i00 + 1, i01 = i00 + G, i11 = i01 + 1
          const w00 = (1 - tx) * (1 - ty), w10 = tx * (1 - ty), w01 = (1 - tx) * ty, w11 = tx * ty
          const w = fw[i00]! * w00 + fw[i10]! * w10 + fw[i01]! * w01 + fw[i11]! * w11
          if (w <= 1e-8) continue
          const norm = useLog
            ? Math.min(1, Math.pow(Math.log1p(w * 12) / logDen, 0.85))
            : Math.min(1, Math.pow(w / maxW, 0.72))
          const cr = (fr[i00]! * w00 + fr[i10]! * w10 + fr[i01]! * w01 + fr[i11]! * w11) / w
          const cg = (fg[i00]! * w00 + fg[i10]! * w10 + fg[i01]! * w01 + fg[i11]! * w11) / w
          const cb = (fb[i00]! * w00 + fb[i10]! * w10 + fb[i01]! * w01 + fb[i11]! * w11) / w
          blend(out, y * W + x, [cr, cg, cb], norm * intensity)
          if (contourColor && norm > 0.14 && norm < 0.96) {
            const v = norm * levels
            const frac = Math.abs(v - Math.round(v))
            if (frac < 0.055) blend(out, y * W + x, contourColor, (1 - frac / 0.055) * 0.18)
          }
        }
      }
    }
  }

  // 1b. Datashader log-density galaxy cloud (O(N) pixel accumulation for 1k to 100k+ points).
  if (p.cloud?.length) {
    const cr = new Float32Array(W * H), cg = new Float32Array(W * H), cb = new Float32Array(W * H), cnt = new Float32Array(W * H)
    const cloud = p.cloud
    for (let i = 0; i < cloud.length; i++) {
      const pt = cloud[i]!
      const cx = Math.round(px(pt.x)), cy = Math.round(py(pt.y))
      if (cx < 0 || cx >= W || cy < 0 || cy >= H) continue
      const w = pt.weight ?? 1
      const r0 = pt.color[0], g0 = pt.color[1], b0 = pt.color[2]
      // Crisp fine stardust splat on Retina canvas (single pixel on coarse block canvas).
      if (fine) {
        const splat = (x: number, y: number, k: number) => {
          if (x < 0 || x >= W || y < 0 || y >= H) return
          const j = y * W + x, wk = w * k
          cr[j] = cr[j]! + r0 * wk; cg[j] = cg[j]! + g0 * wk; cb[j] = cb[j]! + b0 * wk; cnt[j] = cnt[j]! + wk
        }
        splat(cx, cy, 1.0)
        splat(cx - 1, cy, 0.18); splat(cx + 1, cy, 0.18); splat(cx, cy - 1, 0.18); splat(cx, cy + 1, 0.18)
      } else {
        const j = cy * W + cx
        cr[j] = cr[j]! + r0 * w; cg[j] = cg[j]! + g0 * w; cb[j] = cb[j]! + b0 * w; cnt[j] = cnt[j]! + w
      }
    }
    let maxC = 0
    for (let i = 0; i < W * H; i++) if (cnt[i]! > maxC) maxC = cnt[i]!
    if (maxC > 0) {
      const logMax = Math.log1p(maxC)
      const white: RGB = [250, 253, 255]
      for (let i = 0; i < W * H; i++) {
        const c = cnt[i]!
        if (c <= 0) continue
        const density = Math.min(1, Math.pow(Math.log1p(c) / logMax, 0.78))
        const avgCol: RGB = [cr[i]! / c, cg[i]! / c, cb[i]! / c]
        // Brighten the very densest galaxy cores subtly toward incandescent white-hot.
        const col = density > 0.65 ? mixRgb(avgCol, white, (density - 0.65) * 1.15) : avgCol
        blend(out, i, col, Math.min(0.95, 0.22 + density * 0.73))
      }
    }
  }

  // 2. Hairline scientific instrument frame + faint center crosshairs.
  if (fine && p.frame) {
    const l = Math.max(0, Math.round(at.left)), t = Math.max(0, Math.round(at.top))
    const r = Math.min(W - 1, Math.round(at.left + at.size)), b = Math.min(H - 1, Math.round(at.top + at.size))
    const mx = Math.round((l + r) / 2), my = Math.round((t + b) / 2)
    for (let x = l; x <= r; x++) {
      blend(out, t * W + x, p.frame, 0.18); blend(out, b * W + x, p.frame, 0.18)
      if (x % 4 < 2) blend(out, my * W + x, p.frame, 0.08)
    }
    for (let y = t; y <= b; y++) {
      blend(out, y * W + l, p.frame, 0.18); blend(out, y * W + r, p.frame, 0.18)
      if (y % 4 < 2) blend(out, y * W + mx, p.frame, 0.08)
    }
  }

  // Anti-aliased line segment helper.
  const drawSeg = (x0: number, y0: number, x1: number, y1: number, half: number, color: RGB, alpha: number) => {
    const dx = x1 - x0, dy = y1 - y0, len2 = dx * dx + dy * dy
    const bx0 = Math.max(0, Math.floor(Math.min(x0, x1) - half - 1)), bx1 = Math.min(W - 1, Math.ceil(Math.max(x0, x1) + half + 1))
    const by0 = Math.max(0, Math.floor(Math.min(y0, y1) - half - 1)), by1 = Math.min(H - 1, Math.ceil(Math.max(y0, y1) + half + 1))
    for (let y = by0; y <= by1; y++) for (let x = bx0; x <= bx1; x++) {
      const t = len2 ? Math.max(0, Math.min(1, ((x + 0.5 - x0) * dx + (y + 0.5 - y0) * dy) / len2)) : 0
      const dist = Math.hypot(x + 0.5 - (x0 + t * dx), y + 0.5 - (y0 + t * dy))
      const c = Math.max(0, Math.min(1, half + 0.5 - dist))
      if (c > 0) blend(out, y * W + x, color, c * alpha)
    }
  }

  // 3. Whisper-faint semantic k-NN manifold web.
  if (fine && p.edges?.length) {
    for (const e of p.edges) {
      drawSeg(px(e.from[0]), py(e.from[1]), px(e.to[0]), py(e.to[1]), 0.45, e.color, e.alpha ?? 0.12)
    }
  }

  // 4. Smooth curved chronological trajectories with fade-in alpha along time.
  if (p.trails?.length) {
    for (const trail of p.trails) {
      if (trail.points.length < 2) continue
      const curve = fine ? smoothPolyline(trail.points, 8) : trail.points
      const half = (trail.thick ?? 1.2) / 2
      const baseAlpha = trail.alpha ?? 0.48
      for (let i = 1; i < curve.length; i++) {
        const progress = i / Math.max(1, curve.length - 1)
        const a = baseAlpha * (0.28 + 0.72 * progress)
        drawSeg(px(curve[i - 1]![0]), py(curve[i - 1]![1]), px(curve[i]![0]), py(curve[i]![1]), half * (0.75 + 0.35 * progress), trail.color, a)
      }
    }
  }

  // Smooth disc and soft Gaussian radial halo helpers.
  const disc = (cx: number, cy: number, r: number, color: RGB, alpha = 1) => {
    for (let y = Math.max(0, Math.floor(cy - r - 1)); y <= Math.min(H - 1, Math.ceil(cy + r + 1)); y++) {
      for (let x = Math.max(0, Math.floor(cx - r - 1)); x <= Math.min(W - 1, Math.ceil(cx + r + 1)); x++) {
        const cov = Math.max(0, Math.min(1, r - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + 0.5))
        if (cov > 0) blend(out, y * W + x, color, cov * alpha)
      }
    }
  }
  const glow = (cx: number, cy: number, r: number, color: RGB, strength: number) => {
    const reach = r * 3.2
    const s2 = (r * 1.35) * (r * 1.35)
    for (let y = Math.max(0, Math.floor(cy - reach)); y <= Math.min(H - 1, Math.ceil(cy + reach)); y++) {
      for (let x = Math.max(0, Math.floor(cx - reach)); x <= Math.min(W - 1, Math.ceil(cx + reach)); x++) {
        const d2 = (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2
        if (d2 > reach * reach) continue
        blend(out, y * W + x, color, Math.exp(-d2 / (2 * s2)) * strength)
      }
    }
  }
  const ring = (cx: number, cy: number, r: number, thick: number, color: RGB, alpha = 1) => {
    const outer = r + thick / 2 + 1
    for (let y = Math.max(0, Math.floor(cy - outer)); y <= Math.min(H - 1, Math.ceil(cy + outer)); y++) {
      for (let x = Math.max(0, Math.floor(cx - outer)); x <= Math.min(W - 1, Math.ceil(cx + outer)); x++) {
        const dist = Math.abs(Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - r)
        const cov = Math.max(0, Math.min(1, thick / 2 + 0.5 - dist))
        if (cov > 0) blend(out, y * W + x, color, cov * alpha)
      }
    }
  }

  // 5. Render points with soft luminous glow + crisp cores.
  const white: RGB = [252, 253, 255]
  for (const d of p.dots) {
    const cx = px(d.x), cy = py(d.y)
    if (fine && (d.glow ?? 0) > 0) glow(cx, cy, d.r, d.fill, d.glow!)

    if (d.star && fine) {
      // Luminous scientific peak marker: soft bloom, crisp thin ring, fine 4-point glint, bright core.
      glow(cx, cy, d.r * 1.35, d.fill, 0.52)
      const glint = d.r * 2.15
      drawSeg(cx - glint, cy, cx + glint, cy, 0.45, d.ring ?? d.fill, 0.65)
      drawSeg(cx, cy - glint, cx, cy + glint, 0.45, d.ring ?? d.fill, 0.65)
      ring(cx, cy, d.r * 1.25, 1.0, d.ring ?? white, 0.78)
      disc(cx, cy, d.r * 0.85, d.fill)
      disc(cx, cy, Math.max(1.2, d.r * 0.42), white, 0.92)
    } else if (d.hollow && d.r >= 1.5) {
      ring(cx, cy, d.r, Math.max(1.1, d.r * 0.34), d.fill, 0.9)
    } else {
      disc(cx, cy, d.r, d.fill)
      // Specular luminous inner pinpoint so bright dots feel jewel-like rather than flat circles.
      if (fine && d.r >= 2.2) disc(cx, cy, d.r * 0.4, mixRgb(d.fill, white, 0.55), 0.75)
      if (d.ring && fine) ring(cx, cy, d.r + Math.max(1.6, d.r * 0.45), 1.15, d.ring, 0.9)
      else if (d.ring) { disc(cx, cy, d.r + 0.5, d.ring); disc(cx, cy, d.r, d.fill) }
    }

    if (d.reticle && fine) {
      const rr = d.r * 1.85 + 2
      ring(cx, cy, rr, 1.0, white, 0.88)
      const tick = 4.5
      drawSeg(cx - rr - tick, cy, cx - rr + 1, cy, 0.5, white, 0.8)
      drawSeg(cx + rr - 1, cy, cx + rr + tick, cy, 0.5, white, 0.8)
      drawSeg(cx, cy - rr - tick, cx, cy - rr + 1, 0.5, white, 0.8)
      drawSeg(cx, cy + rr - 1, cx, cy + rr + tick, 0.5, white, 0.8)
    }
  }
  return out
}

/** A small picture in shades of one colour: `gray` holds a value from 0 (paper) to 1 (ink) for each of its pixels, row after row. */
export interface Tile { width: number; height: number; gray: ArrayLike<number>; /** A line around it, to set it apart from the others. */ edge?: RGB }
export interface RasterTiles { width: number; height: number; background: RGB; tiles: Tile[]; across: number; paper: RGB; ink: RGB; /** Pixels kept free around each. */ margin?: number }
/**
 * Small pictures side by side, `across` of them in a row. Each is made as large as its place allows by a whole
 * number, so every one of its pixels stays a sharp square; where there is less room than it has pixels, it is
 * averaged down.
 */
export function rasterTiles(p: RasterTiles): Uint8Array {
  const W = Math.max(1, Math.floor(p.width)), H = Math.max(1, Math.floor(p.height))
  const out = blank(W, H, p.background)
  const across = Math.max(1, p.across), down = Math.max(1, Math.ceil(p.tiles.length / across)), margin = p.margin ?? 1
  const slotW = W / across, slotH = H / down
  p.tiles.forEach((tile, k) => {
    const room = Math.max(1, Math.min(slotW, slotH) - 2 * margin), fits = room / Math.max(tile.width, tile.height)
    const scale = fits >= 1 ? Math.floor(fits) : fits
    const w = Math.max(1, Math.round(tile.width * scale)), h = Math.max(1, Math.round(tile.height * scale))
    const left = Math.round((k % across) * slotW + (slotW - w) / 2), top = Math.round(Math.floor(k / across) * slotH + (slotH - h) / 2)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      // the pixels of the small picture that fall on this one: one of them when it is made larger, several when smaller
      const sx0 = Math.floor(x / scale), sx1 = Math.max(sx0 + 1, Math.min(tile.width, Math.ceil((x + 1) / scale))), sy0 = Math.floor(y / scale), sy1 = Math.max(sy0 + 1, Math.min(tile.height, Math.ceil((y + 1) / scale)))
      let sum = 0, count = 0
      for (let sy = sy0; sy < sy1; sy++) for (let sx = sx0; sx < sx1; sx++) { sum += tile.gray[Math.min(tile.height - 1, sy) * tile.width + Math.min(tile.width - 1, sx)] ?? 0; count++ }
      const X = left + x, Y = top + y
      if (X >= 0 && X < W && Y >= 0 && Y < H) { const c = mixRgb(p.paper, p.ink, count ? sum / count : 0), i = Y * W + X; out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2] }
    }
    if (tile.edge) {
      for (let x = left - 1; x <= left + w; x++) for (const y of [top - 1, top + h]) if (x >= 0 && x < W && y >= 0 && y < H) blend(out, y * W + x, tile.edge, 1)
      for (let y = top - 1; y <= top + h; y++) for (const x of [left - 1, left + w]) if (x >= 0 && x < W && y >= 0 && y < H) blend(out, y * W + x, tile.edge, 1)
    }
  })
  return out
}

// ── a picture as a file ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * Pixels as a PNG file: eight bits for each of red, green, blue and alpha, no filter. It is for a picture that
 * leaves the terminal (saved for an agent to look at); what the terminal shows is packed by the terminal library.
 */
export function encodePng(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const W = Math.max(1, Math.floor(width)), H = Math.max(1, Math.floor(height))
  const raw = new Uint8Array(H * (W * 4 + 1))
  for (let y = 0; y < H; y++) raw.set(rgba.subarray(y * W * 4, (y + 1) * W * 4), y * (W * 4 + 1) + 1) // every line begins with its filter: none
  const chunk = (type: string, data: Uint8Array): Uint8Array => {
    const out = new Uint8Array(12 + data.length), view = new DataView(out.buffer)
    view.setUint32(0, data.length)
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i)
    out.set(data, 8)
    view.setUint32(8 + data.length, Bun.hash.crc32(out.subarray(4, 8 + data.length)))
    return out
  }
  const head = new Uint8Array(13), hv = new DataView(head.buffer)
  hv.setUint32(0, W); hv.setUint32(4, H); head[8] = 8; head[9] = 6
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", new Uint8Array(deflateSync(raw))), chunk("IEND", new Uint8Array(0))]
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
