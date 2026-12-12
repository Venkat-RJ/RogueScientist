/**
 * Loaded before every test file (bunfig.toml). A test that sets no home of its own gets a throwaway one, so that
 * nothing a test runs can make or write the real ~/.roguescientist of whoever runs the suite. A test that sets ROGUESCIENTIST_HOME and
 * puts back what was there before puts back this one. And no test reaches a real service for a search of the web.
 */
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

if (!process.env.ROGUESCIENTIST_HOME) {
  const home = mkdtempSync(join(tmpdir(), "roguescientist-test-home-"))
  process.env.ROGUESCIENTIST_HOME = home
  process.on("exit", () => { try { rmSync(home, { recursive: true, force: true }) } catch { /* left for the system to clear */ } })
}

// No test searches the web through a real service unless it says so itself: a search is a request to a person's
// subscription. A test of the search sets ROGUESCIENTIST_SEARCH itself or gives its own routes.
process.env.ROGUESCIENTIST_SEARCH ??= "off"
