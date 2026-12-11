/**
 * Loaded before every test file (bunfig.toml). A test that sets no home of its own gets a throwaway one, so that
 * nothing a test runs can make or write the real ~/.roguescientist of whoever runs the suite. A test that sets ROGUESCIENTIST_HOME and
 * puts back what was there before puts back this one.
 */
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

if (!process.env.ROGUESCIENTIST_HOME) {
  const home = mkdtempSync(join(tmpdir(), "roguescientist-test-home-"))
  process.env.ROGUESCIENTIST_HOME = home
  process.on("exit", () => { try { rmSync(home, { recursive: true, force: true }) } catch { /* left for the system to clear */ } })
}
