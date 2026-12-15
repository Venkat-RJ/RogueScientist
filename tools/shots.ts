#!/usr/bin/env bun
/**
 * Visual regression suite. Launches the real application in a pseudo-terminal
 * for each scenario and size, drives it with keys and mouse, and writes PNG and
 * text captures to screenshots/<size>/.
 *
 *   bun tools/shots.ts                 every scenario at every size
 *   bun tools/shots.ts welcome splits  only the scenarios whose names have these words
 *   bun tools/shots.ts --size 80x24    only this size
 *
 * Everything runs against a throwaway HOME with sample histories and the
 * scripted stand-in agents ("Sim Claude", "Sim Codex"): no real agent is
 * contacted and no private session appears in a capture.
 */
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve, dirname } from "node:path"
import { AGENTS_FOUND, buildFixtureHome } from "../tests/fixture-home"

const root = resolve(dirname(import.meta.path), "..")
const args = process.argv.slice(2)
const sizeAt = args.indexOf("--size")
const SIZES = sizeAt >= 0 ? [args[sizeAt + 1]!] : ["80x24", "120x36", "160x48", "200x60"]
// the words that are not an option or the size: with no --size there is no size to leave out (the first name used to be dropped for it)
const only = args.filter((a, i) => !a.startsWith("--") && (sizeAt < 0 || i !== sizeAt + 1))

type Step = Record<string, any>
const say = (text: string): Step[] => [{ type: text }, { key: "enter" }]
const leader = (...keys: string[]): Step[] => [{ key: "ctrl+g" }, ...keys.map(k => (k.length === 1 ? { type: k } : { key: k })), { wait: 250 }]
const done = (ms = 12000): Step[] => [{ wait: 400 }, { waitGone: "Working", timeout: ms }, { wait: 350 }]
// A request takes the keyboard only once the keys have been still for a moment, and takes no answer while it is
// still arriving. "Esc to type" is what its bar says when a letter will be read as an answer.
const asked = (heading = "Permission needed"): Step[] => [{ waitFor: heading, timeout: 15000 }, { waitFor: "Esc to type", timeout: 12000 }, { wait: 150 }]
// Move a list's cursor to the row that starts with this text, however many rows are above it: a script that counts rows breaks when one is added.
// On a screen too narrow for two panes side by side the board is a title row above the conversation until it is opened.
const boardOpen = (cols: number): Step[] => (cols < 100 ? [{ waitFor: "▦ Board", timeout: 15000 }, { clickText: "▦ Board" }, { wait: 300 }] : [])
const chatOpen = (cols: number): Step[] => (cols < 100 ? [{ clickText: "Sim Claude" }, { wait: 300 }] : [])
const downTo = (row: string, max = 45): Step[] => [...Array.from({ length: max }, () => ({ key: "down", unless: `▸ ${row}` })), { waitFor: `▸ ${row}` }]

interface Scenario { name: string; env?: Record<string, string>; empty?: boolean; config?: string; setup?: (home: string, cwd: string) => void; steps: (cols: number, rows: number) => Step[] }
// Jobs that have ended, written as the compute service keeps them, so the Compute pane has something to say without
// any machine being used: three that ended well and two that failed, each failed one with the log its reason is read from.
const endedJobs = (home: string, cwd: string) => {
  const add = (n: number, name: string, status: "completed" | "failed", seconds: number, cpu: number | undefined, log: string, error?: string) => {
    const id = `job-${String(n).padStart(16, "0")}`, dir = join(home, ".roguescientist/compute/jobs", id), outputDir = join(cwd, ".roguescientist-compute", id)
    mkdirSync(dir, { recursive: true }); mkdirSync(outputDir, { recursive: true })
    const endedAt = Date.now() - (6 - n) * 90_000
    writeFileSync(join(outputDir, "run.log"), `Starting ${name} on local.\n${log}${error ? error + "\n" : ""}`)
    writeFileSync(join(dir, "record.json"), JSON.stringify({
      id, provider: "local", runtimeId: "local", project: cwd, name, argv: ["python3", "search.py"], inputs: [], outputs: [], status,
      createdAt: endedAt - seconds * 1000, startedAt: endedAt - seconds * 1000, endedAt, exitCode: status === "completed" ? 0 : 1, ...(error ? { error } : {}),
      metricsPath: join(outputDir, "metrics.jsonl"), logPath: join(outputDir, "run.log"), outputDir,
      usage: { elapsedMs: seconds * 1000, ...(cpu ? { cpuAveragePercent: cpu, cpuPeakPercent: cpu } : {}) },
    }))
  }
  add(1, "grid-baseline", "completed", 4, undefined, "score 28.937670\n")
  add(2, "corridor-merge", "completed", 203, 180, "score 23.256565\n")
  add(3, "delete-and-relax", "failed", 0, undefined, "", '"python" is not a program on this computer. It has python3 (/usr/bin/python3).')
  add(4, "fine-phase-search", "completed", 808, 270, "score 23.229540\n")
  add(5, "delete-large-cores", "failed", 2, undefined, 'Traceback (most recent call last):\n  File "delete_large.py", line 4, in <module>\n    from scipy.optimize import minimize\nModuleNotFoundError: No module named \'scipy\'\n', "Command exited with code 1.")
}
const S: Scenario[] = [
  { name: "01-welcome-first-launch", empty: true, steps: () => [{ waitFor: AGENTS_FOUND }, { wait: 500 }, { shot: "01-welcome-first-launch" }] },
  { name: "02-welcome-no-agents", empty: true, env: { ROGUESCIENTIST_SIM_STANDINS: "0", ROGUESCIENTIST_PROVIDERS: "none" }, steps: () => [{ waitFor: "No agent available" }, { wait: 300 }, { shot: "02-welcome-no-agents" }] },
  { name: "03-welcome-returning", steps: () => [{ waitFor: "Recent" }, { wait: 800 }, { shot: "03-welcome-returning" }] },
  { name: "04-welcome-default-unavailable", config: "default_agent: acp:gemini\n", steps: () => [{ waitFor: "No agent available" }, { wait: 300 }, { shot: "04-welcome-default-unavailable" }] },
  { name: "05-conversation", steps: () => [{ waitFor: AGENTS_FOUND }, ...say("Summarise what this project does"), { wait: 250 }, { shot: "05a-conversation-streaming" }, ...done(), { shot: "05b-conversation-done" },
    { key: "tab" }, { wait: 150 }, { key: "up" }, { key: "enter" }, { wait: 250 }, { shot: "05c-tool-expanded" }, { key: "esc" },
    ...say("long answer please"), ...done(20000), { shot: "05d-long-answer" }, { key: "pgup", times: 3 }, { wait: 200 }, { shot: "05e-scrolled-up" },
    { key: "ctrl+f" }, { type: "paragraph 3" }, { wait: 250 }, { shot: "05f-search" }, { key: "esc" }] },
  { name: "06-permission", steps: () => [{ waitFor: AGENTS_FOUND }, ...say("edit the cache module"), ...asked(), { shot: "06a-permission-request" },
    { key: "f4" }, { wait: 300 }, { shot: "06b-permission-in-inbox" }, { key: "esc" }, ...asked(), { type: "d" }, ...done(), { shot: "06c-permission-denied" },
    ...say("edit it again"), { waitFor: "Tab to answer" }, { shot: "06d-permission-while-typing" }, ...asked(), { type: "a" }, ...done(), { shot: "06e-permission-allowed" },
    ...say("one more edit please"), ...asked(), { type: "s" }, { waitFor: "Always allow, without asking again" }, { wait: 150 }, { shot: "06f-always-allow-confirm" },
    { type: "s" }, { waitFor: "Always allowed from here on", timeout: 10000 }, ...done(), { shot: "06g-always-allowed" }] },
  { name: "07-failure-and-cancel", steps: () => [{ waitFor: AGENTS_FOUND }, ...say("this will fail"), ...done(), { shot: "07a-failed-turn" },
    ...leader("n"), ...say("slow count please"), { wait: 900 }, { shot: "07b-running" }, { key: "ctrl+c" }, ...done(), { shot: "07c-cancelled" }] },
  { name: "08-multiline-and-history", steps: () => [{ waitFor: AGENTS_FOUND }, { type: "First line of a longer prompt" }, { key: "ctrl+j" }, { type: "second line with details" }, { key: "ctrl+j" }, { type: "third line" }, { wait: 200 }, { shot: "08a-multiline-composer" },
    { key: "enter" }, ...done(), { key: "up" }, { wait: 200 }, { shot: "08b-prompt-history" }] },
  { name: "09-palette", steps: () => [{ waitFor: AGENTS_FOUND }, { key: "ctrl+p" }, { wait: 300 }, { shot: "09a-command-palette" }, { type: "split" }, { wait: 200 }, { shot: "09b-palette-filtered" }] },
  { name: "10-models", steps: () => [{ waitFor: AGENTS_FOUND }, { key: "f3" }, { wait: 400 }, { shot: "10a-model-picker" }, { type: "codex" }, { wait: 200 }, { shot: "10b-model-search" }, { key: "enter" }, { wait: 300 }, { shot: "10c-model-selected" },
    ...say("hello from the other agent"), ...done(), { key: "f3" }, { wait: 300 }, { type: "sim-large" }, { key: "enter" }, { wait: 400 }, { shot: "10d-handoff-confirm" }, { type: "y" }, { wait: 500 }, { shot: "10e-handoff-draft" }] },
  { name: "11-sessions", steps: () => [{ waitFor: "Recent" }, { key: "f2" }, { wait: 900 }, { shot: "11a-session-browser" }, { type: "cache" }, { wait: 500 }, { shot: "11b-session-search" }, { key: "backspace", times: 5 }, { key: "tab" }, { key: "tab" }, { wait: 400 }, { shot: "11c-session-filter" },
    { key: "tab", times: 2 }, { key: "enter" }, { wait: 900 }, { shot: "11d-native-session-opened" }, ...say("continue from the earlier conversation"), ...done(), { shot: "11e-native-session-resumed" }] },
  { name: "12-splits", steps: (c) => [{ waitFor: AGENTS_FOUND }, ...say("first pane"), ...done(), ...leader("p", "r"), ...say("second pane"), ...done(), { shot: "12a-split-right" }, ...leader("p", "d"), ...say("third pane"), ...done(), { shot: "12b-split-nested" },
    ...leader("left"), { shot: "12c-focus-left" }, ...leader("r"), { key: "right", times: 4 }, { wait: 200 }, { shot: "12d-resize-mode" }, { type: "=" }, { key: "esc" }, { wait: 200 },
    { drag: [Math.floor(c / 2), 8, Math.floor(c / 2) - Math.max(6, Math.floor(c / 10)), 8] }, { wait: 250 }, { shot: "12e-mouse-resize" },
    ...leader("z"), { shot: "12f-maximized" }, ...leader("z"), ...leader("m"), { key: "right" }, { key: "esc" }, { wait: 200 }, { shot: "12g-moved" },
    ...leader("x"), { shot: "12h-pane-closed" }, ...leader("p", "s"), ...say("stacked pane"), ...done(), { shot: "12i-stacked" }] },
  { name: "13-floating-terminal-logs", steps: () => [{ waitFor: AGENTS_FOUND }, ...say("edit something"), ...asked(), { type: "a" }, ...done(), ...leader("p", "a"), { wait: 300 }, { shot: "13a-floating-pane" }, ...leader("w"), { shot: "13b-floating-hidden" }, ...leader("w"), ...leader("x"),
    { key: "f5" }, { wait: 500 }, { shot: "13c-logs" }, ...leader("x"), ...leader("p", "t"), { wait: 1200 }, { type: "echo hello from the terminal pane" }, { key: "enter" }, { wait: 600 }, { shot: "13d-terminal-pane" },
    ...leader("x"), ...leader("p", "g"), { wait: 700 }, { shot: "13e-diff-pane" }, ...leader("x"), { key: "ctrl+p" }, { type: "preview a file" }, { key: "enter" }, { wait: 200 }, { type: "src/cache.ts" }, { key: "enter" }, { wait: 600 }, { shot: "13f-file-preview" }] },
  { name: "14-tabs", steps: () => [{ waitFor: AGENTS_FOUND }, ...say("work in the first tab"), ...done(), ...leader("t"), { shot: "14a-tab-mode" }, { type: "n" }, { wait: 300 }, { shot: "14b-new-tab-prompt" }, { key: "enter" }, { wait: 400 },
    ...leader("t", "r"), { key: "backspace", times: 30 }, { type: "experiments" }, { key: "enter" }, { wait: 300 }, { type: "summarise the repository in the background" }, { key: "enter" }, { wait: 60 }, { key: "ctrl+g" }, { type: "1" }, { wait: 120 }, { shot: "14c-background-tab-working" },
    { waitFor: "1 done", timeout: 20000 }, { wait: 300 }, { shot: "14d-background-finished" }, { key: "f4" }, { wait: 300 }, { shot: "14e-inbox-finished" }, { key: "enter" }, { wait: 400 }, { shot: "14f-jumped-to-session" },
    ...leader("t", "x"), { wait: 300 }, { shot: "14g-tab-closed" }, ...leader("t", "u"), { wait: 300 }, { shot: "14h-tab-reopened" }] },
  { name: "15-collaboration", steps: () => [{ waitFor: AGENTS_FOUND }, ...leader("c"), { wait: 400 }, { shot: "15a-collab-setup" }, { key: "down", times: 5 }, { type: "implement expiry for the cache module (strict)" }, { wait: 200 }, { shot: "15b-collab-task" },
    { key: "enter" }, { wait: 1500 }, { shot: "15c-collab-running" }, { waitFor: "R run again", timeout: 60000 }, { wait: 500 }, { shot: "15d-collab-finished" },
    { type: "r" }, { waitFor: "X stop this run", timeout: 10000 }, { wait: 1200 }, { shot: "15e-collab-run-again" }, { waitFor: "R run again", timeout: 60000 }] },
  { name: "16-settings-help-themes", steps: () => [{ waitFor: AGENTS_FOUND }, ...leader("e"), { wait: 400 }, { shot: "16a-settings" }, ...downTo("Add a model endpoint"), { key: "enter" }, { wait: 300 }, { shot: "16b-add-endpoint" }, { key: "esc" }, { wait: 150 },
    // what each agent does in research, and the models of one of them: the agent set to thinking only, its second
    // model given paths only, its first marked as the one that is asked to think
    ...downTo("Rescan"), { key: "down" }, { wait: 250 }, { key: "right" }, { wait: 250 }, { key: "enter" }, { wait: 350 },
    { key: "down" }, { wait: 150 }, { key: "enter" }, { wait: 250 }, { key: "down" }, { wait: 150 }, { key: "right" }, { wait: 200 }, { key: "right" }, { wait: 200 }, { key: "right" }, { wait: 300 },
    // the first change rewrote the config file and said so: the shots wait until that notice is gone from over the footer
    { wait: 6500 }, { shot: "16g-models-of-an-agent" }, { key: "esc" }, { wait: 250 }, { shot: "16f-agents-in-research" },
    { key: "esc" }, { wait: 150 },
    { key: "f1" }, { wait: 300 }, { shot: "16c-help" }, { key: "esc" }, { key: "ctrl+g" }, { wait: 250 }, { shot: "16d-command-mode" }, { type: "p" }, { wait: 200 }, { shot: "16e-pane-mode" }, { key: "esc" },
    { key: "ctrl+p" }, { type: "theme" }, { key: "enter" }, { wait: 300 }, { shot: "16f-theme-picker" },
    ...["gruvbox", "catppuccin", "tokyo-night", "nord", "rose-pine", "lab-coat"].flatMap(t => [{ key: "down" }, { wait: 250 }, { shot: `16g-theme-${t}` }]), { key: "esc" }] },
  { name: "17-restart-restore", steps: () => [{ waitFor: AGENTS_FOUND }, ...say("remember this layout"), ...done(), ...leader("p", "r"), ...say("second conversation"), ...done(), { shot: "17a-before-restart" }, { key: "ctrl+q" }, { waitExit: 4000 }] },
  { name: "18-restored", env: { ROGUESCIENTIST_STARTUP: "restore" }, steps: () => [{ wait: 1500 }, { shot: "18-after-restart" }] },
  { name: "19-resize-terminal", steps: () => [{ waitFor: AGENTS_FOUND }, ...say("first"), ...done(), ...leader("p", "r"), ...say("second"), ...done(), { resize: [60, 20] }, { wait: 400 }, { shot: "19a-shrunk-to-60x20" }, { resize: [140, 40] }, { wait: 400 }, { shot: "19b-grown-to-140x40" }] },
  { name: "20-helpers-on-request", steps: () => [{ waitFor: AGENTS_FOUND }, ...say('delegate @codex "review the cache module" @claude "summarise the test suite"'), ...asked("Help requested"), { shot: "20a-help-requested" },
    { type: "a" }, { waitFor: "agents for help", timeout: 10000 }, { wait: 700 }, { shot: "20b-helpers-working" }, { waitFor: "reports came back", timeout: 60000 }, { wait: 400 }, { shot: "20c-helpers-reported" }] },
  { name: "21-queued-message-and-quit", steps: () => [{ waitFor: AGENTS_FOUND }, ...say("slow task please"), { waitFor: "Working", timeout: 10000 }, { wait: 300 },
    ...say("and then add a test for the retry"), { waitFor: "1 queued" }, { wait: 200 }, { shot: "21a-message-queued" },
    { type: "half a thought" }, { wait: 200 }, { key: "ctrl+q" }, { waitFor: "Quit Rogue Scientist?" }, { wait: 150 }, { shot: "21b-quit-asks-first" }, { key: "enter" }, { wait: 300 },
    { key: "ctrl+c" }, { waitFor: "Not sent, because the turn was stopped" }, { wait: 500 }, { shot: "21c-queued-message-handed-back" }] },
  { name: "22-stop-every-agent", steps: () => [{ waitFor: AGENTS_FOUND }, ...say("slow task one"), { waitFor: "Working", timeout: 10000 }, ...leader("n"), { wait: 300 }, ...say("slow task two"), { wait: 900 },
    { key: "ctrl+p" }, { wait: 250 }, { type: "stop every" }, { wait: 300 }, { shot: "22a-stop-every-command" }, { key: "enter" }, { waitFor: "Stop all 2 agents?" }, { wait: 150 }, { shot: "22b-stop-every-asks" },
    { type: "y" }, { waitFor: "Stopped 2 agents" }, { waitGone: "Working", timeout: 10000 }, { wait: 400 }, { shot: "22c-all-stopped" }] },
  { name: "23-no-room-for-a-pane", steps: () => [{ waitFor: AGENTS_FOUND }, ...Array.from({ length: 14 }, () => leader("p", "r")).flat(), { waitFor: "No room" }, { wait: 150 }, { shot: "23-split-refused" }] },
  { name: "24-read-only", config: "permission_mode: read-only\n", steps: () => [{ waitFor: AGENTS_FOUND }, ...say("edit the cache module"), ...done(15000), { wait: 300 }, { shot: "24-read-only-refuses-edit" }] },
  // A board: the stand-in agent hands one over and then sits in a long command, and a program beside it writes the
  // files the board names. Nothing is waited for by the clock: each capture is taken when the screen says what it shows.
  { name: "25-board", steps: cols => [{ waitFor: AGENTS_FOUND }, ...say("board for the training runs"), ...boardOpen(cols), { waitFor: "Waiting for files", timeout: 15000 }, { wait: 300 }, { shot: "25a-board-waiting" },
    { spawn: ["bun", join(root, "tools/board-demo.ts"), ".", "--interval", "220"] }, { waitFor: "being written now", timeout: 15000 }, { waitFor: "Best", timeout: 15000 }, { wait: 2600 }, { shot: "25b-board-live" },
    { waitFor: "last written", timeout: 40000 }, ...done(30000), { shot: "25c-board-finished" }, ...chatOpen(cols), ...leader("z"), { shot: "25d-conversation-maximized" }, ...leader("z"),
    // the board is beside the conversation on a wide screen and under it on a narrow one: one of the two steps reaches it
    ...leader("right"), ...leader("down"), ...leader("z"), { wait: 300 }, { shot: "25e-board-maximized" }] },
  // no program writes the board's files: when the agent's command has ended, Rogue Scientist tells it what could not be drawn
  { name: "26-board-told", steps: () => [{ waitFor: AGENTS_FOUND }, ...say("board for the training runs"), { waitFor: "Understood.", timeout: 60000 }, ...done(30000), { shot: "26a-board-told" },
    ...leader("z"), { wait: 300 }, { shot: "26b-board-told-maximized" }] },
  // a search that writes the score file: the board opens from it with no board handed over, names what the latest attempts
  // tried, and the agent is kept working until the score has stood still for five turns
  { name: "27-score-kept", env: { ROGUESCIENTIST_KEEP_WAIT_MS: "400" }, steps: cols => [{ waitFor: AGENTS_FOUND }, ...say("search for a better score"),
    { spawn: ["bun", join(root, "tools/board-demo.ts"), ".", "--search", "--interval", "150", "--steps", "20"] }, ...boardOpen(cols), { waitFor: "20 tried", timeout: 20000 }, ...done(30000), { wait: 3500 }, { shot: "27a-score-from-file" }, ...chatOpen(cols),
    { key: "ctrl+p" }, { wait: 250 }, { type: "working while I am away" }, { wait: 300 }, { key: "enter" }, { waitFor: "Keep it working for how long?" }, { wait: 200 }, { shot: "27b-keep-how-long" },
    { key: "enter" }, { waitFor: "stopped keeping the agent", timeout: 60000 }, { wait: 500 }, { shot: "27c-keep-ended" }] },
  // the pictures a training run saves after each epoch, beside its loss
  { name: "28-board-pictures", steps: cols => [{ waitFor: AGENTS_FOUND }, ...say("board with samples for the training"), ...boardOpen(cols), { waitFor: "Waiting for pictures", timeout: 15000 },
    { spawn: ["bun", join(root, "tools/board-demo.ts"), ".", "--pictures", "--interval", "120", "--steps", "40"] }, { waitFor: "8 pictures", timeout: 20000 }, { wait: 1500 }, { shot: "28a-board-pictures" }] },
  { name: "29-laboratory-compute", config: "default_mode: laboratory\n", setup: endedJobs, steps: () => [{ waitFor: AGENTS_FOUND }, ...say("Summarise what this project does"), ...done(), ...leader("p", "c"), { waitFor: ["Last jobs", "more below"], timeout: 15000 }, { wait: 800 }, { shot: "29-laboratory-compute" }] },
  // ten jobs at once on this computer: each has its row in Compute, and the pane scrolls to the rest
  { name: "29c-laboratory-many-jobs", config: "default_mode: laboratory\n", setup: endedJobs, steps: () => [{ waitFor: AGENTS_FOUND }, ...say("Summarise what this project does"), ...done(), ...leader("p", "c"), { waitFor: ["Last jobs", "more below"], timeout: 15000 },
    { spawn: ["sh", "-c", `for i in 1 2 3 4 5 6 7 8 9 10; do "${join(root, "bin/roguescientist")}" compute submit --runtime local --name "search-shard-$i" -- sleep 40 >/dev/null; done`] },
    { waitFor: ["search-shard-8", "8 jobs on", "9 jobs on", "10 jobs on"], timeout: 30000 }, { wait: 2500 }, { shot: "29c-many-jobs" }, { scroll: [100, 8, 8] }, { wait: 400 }, { shot: "29c-many-jobs-scrolled" }] },
  // the edges of the Laboratory's frames are dragged with the mouse: Compute's bottom edge down, the conversation's right edge to the right
  { name: "29b-laboratory-drag", config: "default_mode: laboratory\n", setup: endedJobs, steps: () => [{ waitFor: AGENTS_FOUND }, ...say("Summarise what this project does"), ...done(), ...leader("p", "c"), { waitFor: ["Last jobs", "more below"], timeout: 15000 }, { wait: 800 }, { shot: "29b-before" },
    { drag: [100, 13, 100, 23] }, { wait: 400 }, { shot: "29b-compute-taller" }, { drag: [65, 30, 80, 30] }, { wait: 400 }, { shot: "29b-chat-wider" }] },
]

const run = async (argv: string[], env: Record<string, string>) => { const p = Bun.spawn(argv, { env: { ...process.env, ...env } as any, stdout: "pipe", stderr: "pipe" }); const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]); return { code: await p.exited, out, err } }

let failures = 0
for (const size of SIZES) {
  const [cols, rows] = size.split("x").map(Number) as [number, number]
  const out = join(root, "screenshots", size)
  mkdirSync(out, { recursive: true })
  let shared: string | undefined // 17 and 18 share one home to prove restoration
  for (const sc of S) {
    if (only.length && !only.some(o => sc.name.includes(o))) continue
    const home = sc.name.startsWith("18") && shared ? shared : realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-shots-")))
    if (sc.name.startsWith("17")) shared = home
    const fresh = !(sc.name.startsWith("18") && shared)
    let cwd = home
    if (fresh) {
      if (sc.empty) { mkdirSync(join(home, "code/webshop"), { recursive: true }); cwd = join(home, "code/webshop") }
      else cwd = buildFixtureHome(home).projects.webshop!
      await run(["git", "init", "-q"], {}).catch(() => {})
      Bun.spawnSync(["git", "init", "-q"], { cwd }); Bun.spawnSync(["git", "add", "-A"], { cwd }); Bun.spawnSync(["git", "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "init", "--allow-empty"], { cwd })
      if (!sc.empty) writeFileSync(join(cwd, "src/cache.ts"), "// expiry added\n" + (await Bun.file(join(cwd, "src/cache.ts")).text()).replace("ttlSeconds = 300", "ttlSeconds = 600"))
      if (sc.config) { mkdirSync(join(home, ".roguescientist"), { recursive: true }); writeFileSync(join(home, ".roguescientist/config.yaml"), sc.config) }
      sc.setup?.(home, cwd)
    } else cwd = join(home, "code/webshop")
    const env = { HOME: home, ROGUESCIENTIST_HOME: join(home, ".roguescientist"), ROGUESCIENTIST_SIM_STANDINS: "1", ROGUESCIENTIST_SIM_SPEED: "1", SHELL: "/bin/dash", PS1: "$ ", ...(sc.env ?? {}) }
    const argv = ["bun", join(root, "tools/shot.ts"), "--size", size, "--out", out, "--cwd", cwd, "--quiet", "--script", JSON.stringify(sc.steps(cols, rows)), ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`])]
    const started = Date.now()
    const r = await run(argv, {})
    const ok = r.code === 0
    if (!ok) failures++
    console.log(`${ok ? "ok  " : "FAIL"} ${size.padEnd(7)} ${sc.name}  ${((Date.now() - started) / 1000).toFixed(1)}s${ok ? "" : "\n     " + (r.err + r.out).trim().split("\n").slice(-4).join("\n     ")}`)
    if (!sc.name.startsWith("17")) { try { rmSync(home, { recursive: true, force: true }) } catch { /* temp dir */ } }
  }
}
console.log(failures ? `\n${failures} scenario(s) failed` : "\nall scenarios captured")
process.exit(failures ? 1 : 0)
