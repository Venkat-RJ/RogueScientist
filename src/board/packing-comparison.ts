import { closeSync, fstatSync, openSync, readSync, readFileSync } from "node:fs"
import type { ComputeArtifact } from "../compute/types"
import { splitDelimited } from "./feed"
import type { Square } from "../ui/kit/board"

const columns = ["n", "square_id", "x", "y", "angle"]
const maxBytes = 64 * 1024 * 1024
const header = (line: string) => splitDelimited(line.trim(), ",").map(s => s.trim())
export interface PackingPair { before: string; after: string; baseline: string; candidate: string; key: string }
export interface PackingChange { n: number; before: Square[]; after: Square[] }
/** `same` holds the puzzles the two runs placed alike, as the later run wrote them: every puzzle of that run is in `changed` or in `same`. */
export interface PackingComparison { changed: PackingChange[]; unchanged: number; same: Array<{ n: number; after: Square[] }> }

function layoutFile(file: ComputeArtifact) {
  if (!file.path.toLowerCase().endsWith(".csv") || file.size > maxBytes) return
  const fd = openSync(file.absolutePath, "r")
  try {
    const buf = Buffer.alloc(4096)
    const text = buf.subarray(0, readSync(fd, buf)).toString("utf8").split("\n")[0]!
    if (!columns.every(c => header(text).includes(c))) return
    const st = fstatSync(fd, { bigint: true })
    return { file, stamp: [st.ino, st.size, st.ctimeNs].join("/") }
  } finally { closeSync(fd) }
}

/** Require both a measured baseline and checked candidate bytes before choosing a packing comparison. */
export function choosePacking(before: ComputeArtifact[], after: ComputeArtifact[], baseline: string, candidate: string): PackingPair | undefined {
  const left = before.map(layoutFile).filter(v => v !== undefined)
  const right = after.map(layoutFile).filter(v => v !== undefined)
  for (const b of right) {
    const a = left.find(l => l.file.path === b.file.path) ?? (left.length === 1 && right.length === 1 ? left[0] : undefined)
    if (a) return { before: a.file.absolutePath, after: b.file.absolutePath, baseline, candidate,
      key: JSON.stringify([a.file.absolutePath, a.stamp, b.file.absolutePath, b.stamp]) }
  }
}

/** Called on a worker. Read every placement including the last line, independently of chart feed truncation. */
function layouts(path: string) {
  const text = readFileSync(path, "utf8")
  const end = text.indexOf("\n"), names = header(text.slice(0, end))
  const [ni, ii, xi, yi, ai] = columns.map(c => names.indexOf(c)) as [number, number, number, number, number]
  if (end < 0 || Math.min(ni, ii, xi, yi, ai) < 0) throw new Error("Missing packing columns.")
  const groups = new Map<number, Map<number, Square>>()
  for (let at = end + 1; at < text.length;) {
    const newline = text.indexOf("\n", at), next = newline < 0 ? text.length : newline
    const line = text.slice(at, next).trim()
    at = next + 1
    if (!line) continue
    const cells = splitDelimited(line, ",")
    const number = (i: number) => cells[i]?.trim() ? Number(cells[i]) : NaN
    const n = number(ni), id = number(ii), x = number(xi), y = number(yi), angle = number(ai)
    if (!Number.isSafeInteger(n) || n < 1 || !Number.isSafeInteger(id) || ![x, y, angle].every(Number.isFinite)) throw new Error("Invalid packing row.")
    let group = groups.get(n)
    if (!group) { group = new Map(); groups.set(n, group) }
    if (group.has(id)) throw new Error("Repeated square ID in puzzle " + n)
    group.set(id, { x, y, angle })
  }
  for (const [n, group] of groups) if (group.size !== n) throw new Error("Incomplete layout for puzzle " + n)
  return groups
}

export function comparePackings(before: string, after: string): PackingComparison {
  const left = layouts(before), right = layouts(after)
  const changed: PackingChange[] = []
  const same: PackingComparison["same"] = []
  let unchanged = 0
  // Row order and square labels carry no geometry. Match occupied poses, including rotations modulo a quarter turn.
  const pose = (s: Square) => s.angle - Math.floor(s.angle / (Math.PI / 2)) * (Math.PI / 2)
  const order = (a: Square, b: Square) => a.x - b.x || a.y - b.y || pose(a) - pose(b)
  for (const n of [...new Set([...left.keys(), ...right.keys()])].sort((a, b) => a - b)) {
    const a = [...(left.get(n)?.values() ?? [])].sort(order), b = [...(right.get(n)?.values() ?? [])].sort(order)
    if (a.length === b.length && a.every((s, i) => s.x === b[i]!.x && s.y === b[i]!.y && pose(s) === pose(b[i]!))) { unchanged++; same.push({ n, after: b }) }
    else changed.push({ n, before: a, after: b })
  }
  return { changed, unchanged, same }
}
