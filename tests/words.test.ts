import { describe, expect, test } from "bun:test"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative, resolve } from "node:path"

// The words of the interface and of the documents: no em dash anywhere (AGENTS.md, "The words"). A colon, a comma
// or two sentences say the same. The single checks of one string each, in the tests of every pane, came before
// this one; this reads every file at once.

const ROOT = resolve(import.meta.dir, "..")
const EM_DASH = String.fromCharCode(0x2014)

function files(dir: string, keep: (name: string) => boolean): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return files(path, keep)
    return keep(name) ? [path] : []
  })
}

const read = [
  ...files(join(ROOT, "src"), n => /\.(tsx?|md)$/.test(n)),
  ...files(join(ROOT, "docs"), n => n.endsWith(".md")),
  ...["AGENTS.md", "README.md", "CONTRIBUTING.md", "site/index.html"].map(f => join(ROOT, f)).filter(existsSync),
]

describe("the words", () => {
  test("no em dash in the code, the documents or the public page", () => {
    const found = read.flatMap(file => readFileSync(file, "utf8").split("\n").flatMap((line, i) => (line.includes(EM_DASH) ? [`${relative(ROOT, file)}:${i + 1}`] : [])))
    expect(found).toEqual([])
  })
})
