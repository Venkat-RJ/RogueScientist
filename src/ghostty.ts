import { accessSync, constants } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export function insideGhostty() {
  return process.env.TERM_PROGRAM === "ghostty" || process.env.TERM === "xterm-ghostty"
}

export async function launchInGhostty(cwd: string, argv: string[]) {
  const root = join(import.meta.dir, "..")
  const resources = join(root, "..")
  const apps = [
    join(resources, "Ghostty.app"),
    join(homedir(), "Applications", "Rogue Scientist.app", "Contents", "Resources", "Ghostty.app"),
    "/Applications/Rogue Scientist.app/Contents/Resources/Ghostty.app",
    "/Applications/Ghostty.app",
    join(homedir(), "Applications", "Ghostty.app"),
  ]
  const executable = apps.map(app => join(app, "Contents", "MacOS", "ghostty")).find(path => {
    try { accessSync(path, constants.X_OK); return true } catch { return false }
  }) ?? Bun.which("ghostty")
  if (!executable) throw new Error("Rogue Scientist’s workspace needs Ghostty. Open the Rogue Scientist Mac app, which includes it, or install Ghostty.")

  const bundledConfig = join(resources, "ghostty.conf")
  const config = await Bun.file(bundledConfig).exists() ? bundledConfig : join(root, "tools", "macos", "ghostty.conf")
  const child = Bun.spawn([
    executable, "--config-default-files=false", `--config-file=${config}`, `--working-directory=${cwd}`,
    "-e", join(root, "bin", "roguescientist"), ...argv,
  ], { cwd, detached: true, stdin: "ignore", stdout: "ignore", stderr: "ignore" })
  const earlyExit = await Promise.race([child.exited, Bun.sleep(300).then(() => undefined)])
  if (earlyExit !== undefined && earlyExit !== 0) throw new Error(`Ghostty could not open Rogue Scientist (exit ${earlyExit}).`)
  child.unref()
}
