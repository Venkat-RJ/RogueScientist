#!/usr/bin/env bun
/**
 * A stand-in for a program that trains: it appends one line for every step to runs/<name>/metrics.jsonl, the way
 * a real training script logs. It exists so that a board can be watched, captured and tested without a model, a
 * GPU or an agent that costs anything. Every figure it writes is made up by a formula, and the same every time.
 *
 *   bun tools/board-demo.ts [directory] [--interval ms] [--steps n]
 *   bun tools/board-demo.ts [directory] --search [--interval ms] [--steps n]     a search instead: roguescientist-score.jsonl
 *   bun tools/board-demo.ts [directory] --pictures [--interval ms] [--steps n]   training that also saves samples/epoch-NN.png
 *
 * In Rogue Scientist, ask the simulated agent for "a board" in that directory, then start this beside it.
 */
import { appendFileSync, mkdirSync, renameSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { encodePng } from "../src/ui/kit/raster"

const args = process.argv.slice(2)
const num = (name: string, fallback: number) => { const i = args.indexOf(`--${name}`); return i >= 0 ? Number(args[i + 1]) : fallback }
const dir = resolve(args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--")) ?? ".")
const interval = num("interval", 300), steps = num("steps", 40)

/** Three settings of one sweep: one learns slowly, one well, and one too fast, which shows as a loss that stops falling. */
export const RUNS = [
  { name: "r1-lr1e-4", lr: 1e-4, rate: 0.045, floor: 0.52, wobble: 0.01 },
  { name: "r2-lr3e-4", lr: 3e-4, rate: 0.11, floor: 0.21, wobble: 0.015 },
  { name: "r3-lr1e-3", lr: 1e-3, rate: 0.2, floor: 0.38, wobble: 0.06 },
]
/** What a run logs at a step. No chance in it: a capture taken twice shows the same figures. */
export function stepOf(run: (typeof RUNS)[number], step: number) {
  const loss = run.floor + (2.3 - run.floor) * Math.exp(-run.rate * step) + run.wobble * Math.sin(step * 1.7 + run.lr * 1e4)
  const round = (v: number) => Math.round(v * 1e4) / 1e4
  return { step, epoch: Math.floor(step / 5) + 1, lr: run.lr, loss: round(loss), val_acc: round(Math.max(0.1, Math.min(0.99, 1.02 - loss * 0.42))) }
}

/**
 * What a search for a better score writes after each experiment: when it ended, what was tried, and the score
 * (lower is better). Most experiments end where the best already was, a few are worse, one is far worse, and
 * three find something better. No chance in it. The clock in the file runs faster than the one on the wall:
 * four minutes for every experiment, from `start`.
 */
const METHODS = ["kick and relax", "shape deformation", "swap two", "anneal", "round and soft"]
export function experimentOf(n: number, start: number) {
  const best = n >= 17 ? 22.0838 : n >= 15 ? 22.0959 : n >= 13 ? 22.1022 : 22.1124
  const found = n === 13 || n === 15 || n === 17
  const score = found ? best : n === 9 ? 22.431 : n % 4 === 2 ? Math.round((best + 0.003 + (n % 5) * 0.002) * 1e4) / 1e4 : best
  return { time: new Date(start + (n - 1) * 240_000).toISOString(), experiment: n, method: METHODS[n % METHODS.length]!, score }
}

/**
 * What a classifier's picture of itself looks like after an epoch: the two classes it is learning to tell apart,
 * as points, over the boundary it has drawn between them so far, which starts blurred and off and sharpens onto
 * the true one. No chance in it: the same epoch gives the same picture.
 */
export function samplePicture(epoch: number, size = 96): Uint8Array {
  const px = new Uint8Array(size * size * 4), sharp = 0.2 * epoch * epoch, off = 1.6 / epoch
  const inside = [244, 196, 160], outside = [170, 196, 236]
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = (x / size) * 2 - 1, v = (y / size) * 2 - 1
    const d = (u - off * 0.3) ** 2 + 1.4 * (v + off * 0.2) ** 2 - 0.42 + (0.5 * Math.sin(3 * u + 2 * v)) / epoch
    const s = 1 / (1 + Math.exp(-sharp * d * 6)), i = (y * size + x) * 4
    for (let k = 0; k < 3; k++) px[i + k] = Math.round(inside[k]! * (1 - s) + outside[k]! * s)
    px[i + 3] = 255
  }
  // the points, on a jittered grid, each the colour of its true class
  for (let n = 0; n < 90; n++) {
    const u = ((n * 37) % 90) / 45 - 1 + 0.02 * Math.sin(n * 12.9898), v = ((n * 53) % 89) / 44.5 - 1 + 0.02 * Math.cos(n * 78.233)
    const cls = u * u + 1.4 * v * v < 0.42, cx = Math.round(((u + 1) / 2) * size), cy = Math.round(((v + 1) / 2) * size)
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = cx + dx, y = cy + dy
      if (x < 0 || y < 0 || x >= size || y >= size) continue
      const i = (y * size + x) * 4; px[i] = cls ? 196 : 40; px[i + 1] = cls ? 52 : 70; px[i + 2] = cls ? 40 : 190
    }
  }
  return encodePng(px, size, size)
}

if (import.meta.main && args.includes("--search")) {
  const start = Date.now()
  for (let n = 1; n <= steps; n++) {
    // the score file: Rogue Scientist draws it without a board (src/ui/kit/board.ts, SCORE_FILE). The baseline is where this search begins.
    appendFileSync(join(dir, "roguescientist-score.jsonl"), JSON.stringify((e => ({ ...e, goal: "min", baseline: 22.1124, name: "Packing score", note: `${e.method}, experiment ${e.experiment}` }))(experimentOf(n, start))) + "\n")
    await new Promise(r => setTimeout(r, interval))
  }
} else if (import.meta.main) {
  const pictures = args.includes("--pictures")
  for (const run of RUNS) mkdirSync(join(dir, "runs", run.name), { recursive: true })
  if (pictures) mkdirSync(join(dir, "samples"), { recursive: true })
  for (let step = 1; step <= steps; step++) {
    for (const run of RUNS) appendFileSync(join(dir, "runs", run.name, "metrics.jsonl"), JSON.stringify(stepOf(run, step)) + "\n")
    // at the end of each epoch, a picture: written beside its place and moved there, so it is never seen half written
    if (pictures && step % 5 === 0) { const name = join(dir, "samples", `epoch-${String(step / 5).padStart(2, "0")}.png`); writeFileSync(name + ".part", samplePicture(step / 5)); renameSync(name + ".part", name) }
    await new Promise(r => setTimeout(r, interval))
  }
}
