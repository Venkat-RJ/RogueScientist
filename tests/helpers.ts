import { expect } from "bun:test"
import { mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Lab } from "../src/core/lab"
import { Store } from "../src/store/db"
import { DEFAULT_CONFIG, type Config } from "../src/config/schema"
import { simProvider } from "../src/providers/sim"
import type { Provider } from "../src/core/types"

process.env.ROGUESCIENTIST_SIM_SPEED = "200"

/** A message as it was written, without the time Rogue Scientist puts in front of every message it sends (clockLine). */
export const untimed = (sent: string) => sent.replace(/^Now: [^\n]*\n\n/, "")
/** What a model is sent for `text`, as a matcher: the line of the time first (Lab.send), then the text. */
export const timed = (text: string) => expect.stringMatching(new RegExp(`^Now: [^\\n]*\\n\\n${text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`))
export function tempDir(prefix = "roguescientist-test-") { return mkdtempSync(join(tmpdir(), prefix)) }

export async function makeLab(overrides: Partial<Config> = {}, providers: Provider[] = [simProvider], dir = tempDir()) {
  const store = new Store(join(dir, "roguescientist.db"))
  // A test's conversations ask before acting unless the test says otherwise: most of them are about what happens
  // when a person is asked. The default of a real installation, allow-all, has its own tests.
  const config: Config = { ...structuredClone(DEFAULT_CONFIG), permission_mode: "ask", ...overrides, limits: { ...DEFAULT_CONFIG.limits, ...(overrides.limits ?? {}) } }
  const lab = new Lab({ store, config: { config, issues: [], path: join(dir, "config.yaml"), exists: false }, providers })
  await lab.refreshProviders()
  return { lab, store, dir }
}
export const until = async (fn: () => boolean, ms = 4000) => {
  const end = Date.now() + ms
  while (Date.now() < end) { if (fn()) return; await new Promise(r => setTimeout(r, 5)) }
  throw new Error("condition not met in time")
}
