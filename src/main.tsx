#!/usr/bin/env bun
/**
 * Rogue Scientist entry point.
 *   roguescientist [--cwd dir]           open the terminal workspace
 *   roguescientist run|sessions|resume|status|config …   headless commands (see src/cli.ts)
 */

// before anything that loads React: see the file
await import("./ui/no-render-log")

// bin/roguescientist starts Bun in Rogue Scientist's own directory, so that Bun configures itself from there and not from the
// project's .env, bunfig.toml and tsconfig.json, and passes on the directory roguescientist was called from.
// Stepping into it comes before everything else: nothing below may see the directory Bun started in.
const calledFrom = process.env.ROGUESCIENTIST_LAUNCH_CWD
delete process.env.ROGUESCIENTIST_LAUNCH_CWD // for this start only: a Rogue Scientist started from inside this one finds its own
if (calledFrom) {
  try { process.chdir(calledFrom) }
  catch { console.error(`roguescientist cannot enter the directory it was started in: ${calledFrom}\nChange to a directory that exists and run roguescientist again.`); process.exit(1) }
  process.env.PWD = process.cwd() // agents inherit the environment, and the launcher's own step left Rogue Scientist's directory in it
}

const { runCli } = await import("./cli")
const { logError, report, start, Stop } = await import("./commands/errors")
const { findSession } = await import("./commands/status")
const args = process.argv.slice(2)
const next = await runCli(args)
if (typeof next === "number") {
  // what was printed is given time to leave: read by another program, a long answer (a list of jobs as JSON) was cut
  // off at the size of the pipe when the exit came first
  await new Promise<void>(done => { process.stdout.write("", () => done()) })
  process.exit(next)
}
if (!process.stdout.isTTY || !process.stdin.isTTY) {
  console.error("roguescientist needs an interactive terminal. For scripts use: roguescientist run \"prompt\", roguescientist sessions, roguescientist status --json")
  process.exit(2)
}
// The public launcher opens the workspace in Ghostty. The direct Bun entry point is used by terminal UI tests.
if (calledFrom) {
  const { insideGhostty, launchInGhostty } = await import("./ghostty")
  if (!insideGhostty()) {
    try {
      // Keep the original cwd so relative arguments such as --cwd ../project resolve the same way in Ghostty.
      await launchInGhostty(process.cwd(), args)
      process.exit(0)
    } catch (error) { process.exit(report(new Stop(error instanceof Error ? error.message : String(error)))) }
  }
}

const { createCliRenderer } = await import("@opentui/core")
const { createRoot, extend } = await import("@opentui/react")
const { App } = await import("./ui/app")
const { jobsAtQuit, jobsLeftSaid, jobsStoppedSaid, ownedHere } = await import("./ui/kit/quit")
const { themeByName } = await import("./config/theme")

// Agents' commands run a copy of this code made now, so that a change to the checkout does not reach them while
// they work (core/pin.ts). Where no copy can be made they run the checkout, as before.
let unpinned: string | undefined
try {
  const [{ pinCode, touchPin }, { useBin }] = await Promise.all([import("./core/pin"), import("./core/process")])
  const bin = pinCode()
  useBin(bin)
  // a copy in use is never a week old, however long the window stays open
  setInterval(() => touchPin(bin), 3_600_000).unref?.()
} catch (err) { logError("pin", err); unpinned = err instanceof Error ? err.message : String(err) }

let core: ReturnType<typeof start>
try {
  core = start({ cwd: next.cwd, ui: true })
  // said where the person reads what Rogue Scientist did: with no copy, a change to the checkout reaches agents at work
  if (unpinned) { try { core.lab.store.logEvent({ type: "code.unpinned", source: "roguescientist", summary: `Agents' commands run the code of the checkout as it is now, not a copy made at this start: the copy could not be made (${unpinned.replace(/\s+/g, " ").replace(/[.\s]+$/, "")}). A change to the checkout reaches agents at work.` }) } catch (err) { logError("pin", err) } }
  if (next.open) {
    await core.discovery.refresh()
    const record = findSession(core, next.open)
    if (!record) throw new Stop(`No session matches "${next.open}". List them with: roguescientist sessions`, 2)
    core.workspace.openSession(record.id, "current")
  }
} catch (err) { process.exit(report(err)) }

let renderer: Awaited<ReturnType<typeof createCliRenderer>> | undefined
let root: ReturnType<typeof createRoot> | undefined
let quitting = false
async function quit(code = 0, jobs?: "stop" | "keep") {
  if (quitting) return
  quitting = true
  const working = core.lab.activeSessions().filter(s => (s.record.status === "working" || s.record.status === "waiting") && !s.elsewhere).length
  // one step at a time: a layout that cannot be saved (a read-only database) must not keep the agents from being stopped
  let unsaved: string | undefined
  try { core.workspace.save() } catch (err) { unsaved = err instanceof Error ? err.message : String(err); logError("shutdown", err) }
  // The screen is given back first. Stopping agents can take a moment, and a still picture of the interface
  // that no longer answers says nothing about it.
  try { root?.unmount() } catch (err) { logError("shutdown", err) }
  // The renderer hands the terminal back on its own time, so it is waited for: a line written before the normal
  // screen is back would go to the screen that is being thrown away.
  let back: Promise<unknown> = Promise.resolve()
  try { renderer?.destroy(); back = renderer?.closed.catch(() => {}) ?? back } catch { /* already gone */ }
  // The jobs still at work that a conversation here started (ui/kit/quit.ts): stopped where the person said so at the
  // quit, and else left to go on, as they do when the window is closed from outside. Either way it is said.
  let stopped = 0, pending = 0, left = 0
  try {
    const mine = jobsAtQuit(core.compute.listJobs(), ownedHere(core.lab))
    if (jobs === "stop") { const ended = await Promise.all(mine.map(j => core.compute.stop(j.id, "quit").then(() => true, () => false))); stopped = ended.filter(Boolean).length; pending = ended.length - stopped }
    else left = mine.length
  } catch (err) { logError("shutdown", err) }
  try { await core.shutdown() } catch (err) { logError("shutdown", err) }
  await Promise.race([back, new Promise(resolve => setTimeout(resolve, 500))])
  // Said on the way out, because it is the one thing leaving changes: Rogue Scientist keeps no agent running behind it.
  const said = [
    working ? `Rogue Scientist closed. ${working === 1 ? "The agent that was working was stopped; its conversation is" : `The ${working} agents that were working were stopped; their conversations are`} saved up to that point.` : "",
    jobsStoppedSaid(stopped, pending), jobsLeftSaid(left),
    unsaved ? `The layout of tabs and panes could not be saved: ${unsaved}` : "",
  ].filter(Boolean)
  if (said.length) { try { process.stderr.write(said.join("\n") + "\n") } catch { /* nobody is reading */ } }
  process.exit(code)
}
// OpenTUI's own handling of a signal only puts the terminal back and leaves the program running with no screen,
// so it is turned off (exitSignals) and every signal that ends Rogue Scientist takes the same way out as the quit key.
// These are in place before the screen is taken over, so there is no moment in which a signal finds neither.
process.on("SIGTERM", () => void quit(0))
process.on("SIGHUP", () => void quit(0))
process.on("SIGINT", () => void quit(130))
process.on("SIGQUIT", () => void quit(131))
// openConsoleOnError: the renderer would lay its developer console over the interface for any error nobody caught.
// Such an error is written to roguescientist.log below, and a pane that fails says so in its own place.
// autoFocus: a click would hand the keyboard to whatever is under it. Which part has the keyboard is decided by the
// interface (the focused pane, the open dialog), and a click changes it by changing that.
renderer = await createCliRenderer({ exitOnCtrlC: false, exitSignals: [], useMouse: true, targetFps: 30, openConsoleOnError: false, autoFocus: false, backgroundColor: themeByName(core.lab.config.theme).bg } as any)
// Every chart and every pane that follows the size of the terminal listens for a resize, and a full Laboratory holds
// more than ten of them. The runtime then warns of a leak ("11 resize listeners added"), and its warning was written
// into the screen, over the last rows of the panes: at every start on a copy of a long run (2026-12-14), after the
// charts had been given one listener for what the terminal can show (kit/chart.tsx). The count is no limit of
// anything: this only ends the warning.
renderer.setMaxListeners(0)
void extend
process.on("uncaughtException", err => logError("uncaught", err))
process.on("unhandledRejection", err => logError("unhandled", err))

root = createRoot(renderer)
root.render(<App lab={core.lab} workspace={core.workspace} discovery={core.discovery} collab={core.collab} helpers={core.helpers} compute={core.compute} configure={core.configure} onQuit={jobs => void quit(0, jobs)} />)
void core.lab.refreshProviders()
void core.discovery.refresh()
