import { readFileSync, readdirSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"

// `bun tools/layers.ts` lists what breaks the rule; tests/layers.test.ts holds it.
// Which folder of src/ may import which. The base (core, store, config) holds
// the stream, the database and the settings, and reaches up to nothing. The
// screen (ui) is read by the program's doors and by nothing under it. No two
// folders import each other. A folder's own files are free.

const SRC = resolve(import.meta.dir, "../src")
const BASE = new Set(["core", "store", "config"])
const UI_READERS = new Set(["ui", "workspace", "."])

type Edge = { from: string; to: string; at: string }

function files(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path)
    return /\.tsx?$/.test(name) ? [path] : []
  })
}

function folderOf(path: string): string {
  const rel = relative(SRC, path)
  return rel.includes("/") ? rel.split("/")[0]! : "."
}

export function edges(): Edge[] {
  const out: Edge[] = []
  for (const file of files(SRC)) {
    const from = folderOf(file)
    readFileSync(file, "utf8").split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return
      for (const m of line.matchAll(/(?:from\s+|import\(\s*)"(\.{1,2}\/[^"]+)"/g)) {
        const to = folderOf(resolve(dirname(file), m[1]!))
        if (to !== from) out.push({ from, to, at: `${relative(SRC, file)}:${i + 1}` })
      }
    })
  }
  return out
}

export function breaches(all: Edge[] = edges()): string[] {
  const said: string[] = []
  for (const e of all) {
    if (BASE.has(e.from) && !BASE.has(e.to)) said.push(`${e.at}: ${e.from} is the base and imports ${e.to}`)
    if (e.to === "ui" && !UI_READERS.has(e.from)) said.push(`${e.at}: ${e.from} imports ui`)
  }
  const pairs = new Map<string, Edge>()
  for (const e of all) if (e.from !== "." && e.to !== ".") pairs.set(`${e.from}>${e.to}`, e)
  for (const [, e] of pairs) {
    if (BASE.has(e.from) && BASE.has(e.to)) continue
    const back = pairs.get(`${e.to}>${e.from}`)
    if (back && e.from < e.to) said.push(`${e.from} and ${e.to} import each other: ${e.at} and ${back.at}`)
  }
  return said
}

if (import.meta.main) for (const line of breaches()) console.log(line)
