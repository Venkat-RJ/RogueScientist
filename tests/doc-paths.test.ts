import { describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"

// The pages an agent reads first name the files of the code. A file that moved and a page that still names its
// old place sends the next agent looking for something that is not there. AGENTS.md: "If the code and this page
// disagree, the code is right; fix the page in the same change."

const ROOT = resolve(import.meta.dir, "..")
const PAGES = ["AGENTS.md", "docs/architecture.md"]
const TOP = /^(src|tests|docs|tools|site|bin|bench|assets)\//

function named(page: string): string[] {
  const text = readFileSync(join(ROOT, page), "utf8")
  const inTicks = [...text.matchAll(/`([^`\s]+)`/g)].map(m => m[1]!).filter(p => TOP.test(p))
  const linked = [...text.matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)].map(m => m[1]!).filter(p => !/^[a-z]+:/.test(p))
    .map(p => join(dirname(page), p))
  return [...new Set([...inTicks, ...linked].map(p => p.replace(/:\d+(-\d+)?$/, "").replace(/[.,;:]+$/, "")))]
}

describe("the files the documents name", () => {
  for (const page of PAGES) {
    test(`every path in ${page} is there`, () => {
      const missing = named(page).filter(p => !p.startsWith("internal/") && !existsSync(join(ROOT, p)))
      expect(missing).toEqual([])
    })
  }
})
