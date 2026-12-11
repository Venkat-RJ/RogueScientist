import { homedir } from "node:os"
import { realpathSync } from "node:fs"
import { join } from "node:path"
import { mkdirSync } from "node:fs"

/** Where everything Rogue Scientist writes lives, without making it. */
export const homeWhere = (): string => process.env.ROGUESCIENTIST_HOME || join(homedir(), ".roguescientist")
/** Everything Rogue Scientist writes lives under one directory. ROGUESCIENTIST_HOME redirects it (tests, sandboxes). */
export function rogueScientistHome(): string {
  const dir = homeWhere()
  mkdirSync(dir, { recursive: true })
  return dir
}
/** The database in a home. */
export const dbIn = (home: string) => join(home, "roguescientist.db")
export const dbPath = () => dbIn(rogueScientistHome())
export const configPath = () => join(rogueScientistHome(), "config.yaml")
export const logDir = () => { const d = join(rogueScientistHome(), "logs"); mkdirSync(d, { recursive: true }); return d }
/** Where what a conversation's board looks like is saved for its agent to look at: a description and pictures, written over each time. */
export const boardDir = (sessionId: string) => join(rogueScientistHome(), "boards", sessionId.replace(/[^A-Za-z0-9_-]/g, "_"))
export const worktreeDir = () => { const d = join(rogueScientistHome(), "worktrees"); mkdirSync(d, { recursive: true }); return d }

/** Home as given and as resolved: on macOS a temp or symlinked home differs from the path the kernel reports for cwd. */
const homes = (): string[] => { const h = homedir(); let real = h; try { real = realpathSync(h) } catch { /* keep */ } return real === h ? [h] : [real, h] }
export const tildify = (p: string) => { for (const h of homes()) { if (p === h) return "~"; if (p.startsWith(h + "/")) return "~" + p.slice(h.length) } return p }
export const expandHome = (p: string) => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p)
