/**
 * The code agents' commands run: a copy of this Rogue Scientist, made when the interface starts, so that a change
 * to the checkout does not reach agents that are at work. Where `roguescientist` on the PATH links into a checkout,
 * a command an agent ran in a live run used the source as it was at that moment: a change half saved, or one made
 * for the next run, changed what running agents were told and refused (the comparison with the harnesses of
 * Anthropic and OpenAI, 2026-12-15; both pin the version an agent runs).
 *
 * The copy holds `bin/`, `src/` (with its scripts and skill files), `package.json` and `tsconfig.json`, in
 * `ROGUESCIENTIST_HOME/code/<hash of those files>/`, with `node_modules` a link to the checkout's. A start whose
 * code is the same takes the copy there is. A copy that no start has taken for a week is removed: a job's worker
 * started from it has ended long before.
 */
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync, cpSync } from "node:fs"
import { homedir } from "node:os"
import { join, relative } from "node:path"

/** The checkout this code runs from. */
export const CHECKOUT = join(import.meta.dir, "../..")
const PARTS = ["bin", "src", "package.json", "tsconfig.json"]
/** How long a copy no start has taken is kept. */
const KEPT_MS = 7 * 24 * 3_600_000
const DONE = ".complete"

/** Every file of the parts, in a fixed order, as paths from the checkout. */
function filesOf(root: string): string[] {
  const out: string[] = []
  const walk = (path: string) => {
    let st; try { st = statSync(path) } catch { return }
    if (st.isDirectory()) { for (const name of readdirSync(path).sort()) if (name !== "node_modules" && !name.startsWith(".")) walk(join(path, name)) }
    else if (st.isFile()) out.push(relative(root, path))
  }
  for (const part of PARTS) walk(join(root, part))
  return out
}

/** The name of a copy: a hash of every file and its path. */
export function codeHash(root = CHECKOUT): string {
  const h = createHash("sha256")
  for (const file of filesOf(root)) { h.update(file); h.update("\0"); h.update(readFileSync(join(root, file))); h.update("\0") }
  return h.digest("hex").slice(0, 16)
}

/**
 * Makes the copy of the code there is now, or takes the one made before, and returns its `bin` directory. `home` is
 * Rogue Scientist's home. Copies untouched for a week are removed.
 */
export function pinCode(home = process.env.ROGUESCIENTIST_HOME || join(homedir(), ".roguescientist"), root = CHECKOUT, now = Date.now()): string {
  const all = join(home, "code"), hash = codeHash(root), dir = join(all, hash)
  mkdirSync(all, { recursive: true })
  if (!existsSync(join(dir, DONE))) {
    // made beside it and moved into place whole: a second start at the same moment takes one or the other
    const making = join(all, `.making-${hash}-${process.pid}`)
    rmSync(making, { recursive: true, force: true })
    for (const part of PARTS) if (existsSync(join(root, part))) cpSync(join(root, part), join(making, part), { recursive: true })
    if (existsSync(join(root, "node_modules"))) symlinkSync(join(root, "node_modules"), join(making, "node_modules"))
    writeFileSync(join(making, DONE), `${root}\n`)
    try { renameSync(making, dir) } catch { rmSync(making, { recursive: true, force: true }) } // another start put it there first
  }
  try { utimesSync(join(dir, DONE), new Date(now), new Date(now)) } catch { /* it is kept a week from when it was made */ }
  for (const name of readdirSync(all)) {
    if (name === hash) continue
    const at = join(all, name)
    try {
      const made = name.startsWith(".making-") ? statSync(at).mtimeMs : statSync(join(at, DONE)).mtimeMs
      if (now - made > KEPT_MS) rmSync(at, { recursive: true, force: true })
    } catch { /* looked at again at the next start */ }
  }
  return join(dir, "bin")
}
