#!/usr/bin/env bun
/**
 * Drive the real Rogue Scientist process inside a pseudo-terminal and capture its screen.
 *
 *   bun tools/shot.ts --size 120x36 --out screenshots/x --script tools/scripts/home.json
 *
 * The app runs exactly as it would in a terminal emulator: its output stream is
 * interpreted by xterm's headless emulator (the same parser xterm.js uses), and
 * the resulting cell grid is rasterized to PNG by tools/render_png.py.
 *
 * Script steps (JSON array):
 *   {"wait": ms}                     sleep
 *   {"waitFor": "text", "timeout"}   wait until the screen contains text
 *   {"waitFor": ["text", "other"]}   wait until the screen contains one of them
 *   {"type": "text"}                 type characters
 *   {"key": "enter|esc|tab|up|down|left|right|backspace|space|pgup|pgdn|home|end|f1..f12|ctrl+x|alt+x|shift+tab"}
 *   {"click": [col, row]}            left click (0-based cell)
 *   {"clickText": "text", "dx": n}   left click on the first place the screen shows that text (dx columns in)
 *   {"drag": [c1, r1, c2, r2]}       left drag
 *   {"scroll": [col, row, n]}        wheel, n<0 up
 *   {"move": [col, row]}             the pointer moved there with no button held (hover)
 *   {"moveText": "text", "dx": n, "dy": n}            the pointer moved to where the screen shows that text, dx columns in, dy rows down
 *   {"scrollText": "text", "dx": n, "dy": n, "n": n}  the wheel turned n times there (n<0 up)
 *   {"resize": [cols, rows]}
 *   {"shot": "name"}                 write <out>/<name>.png and .txt
 *   {"paste": "text"}                bracketed paste
 *   {"spawn": ["bun", "x.ts"]}       start a program in the working directory and go on; it is stopped at the end
 * Any step may carry "when": "text" (or "unless": "text"): it then runs only if the screen
 * shows (does not show) that text at that moment, for flows that depend on timing.
 *
 * SHOT_SLOW=n stretches every wait and every time limit n times, for a machine slower than the one the
 * steps were timed on (the checks on GitHub run with it).
 */
import { Terminal } from "@xterm/headless"
import { mkdirSync, writeFileSync, readFileSync } from "node:fs"
import { join, resolve, dirname } from "node:path"

type Step = Record<string, any>
const args = process.argv.slice(2)
const opt = (name: string, fallback?: string) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : fallback
}
const root = resolve(dirname(import.meta.path), "..")
const [cols0, rows0] = (opt("size", "120x36") as string).split("x").map(Number) as [number, number]
const outDir = resolve(opt("out", join(root, "screenshots")) as string)
const scriptArg = opt("script")
const steps: Step[] = scriptArg ? JSON.parse(scriptArg.trim().startsWith("[") ? scriptArg : readFileSync(scriptArg, "utf8")) : [{ wait: 1500 }, { shot: "shot" }]
const cmd = (opt("cmd", `bun ${join(root, "src/main.tsx")}`) as string).split(" ")
const cwd = opt("cwd", root) as string
const extraEnv = Object.fromEntries(args.flatMap((a, i) => (a === "--env" ? [args[i + 1]!.split(/=(.*)/s).slice(0, 2) as [string, string]] : [])))
const quiet = args.includes("--quiet")
mkdirSync(outDir, { recursive: true })

let cols = cols0, rows = rows0
const term = new Terminal({ cols, rows, allowProposedApi: true, scrollback: 0 })
const env: Record<string, string> = { ...(process.env as Record<string, string>), TERM: "xterm-256color", COLORTERM: "truecolor", ...extraEnv }
for (const k of Object.keys(env)) if (/^CLAUDE(CODE|_CODE_|_PID|_EFFORT)/.test(k) || k === "NO_COLOR" || k === "CI") delete env[k]

let exited = false
const proc = Bun.spawn(cmd, {
  cwd, env,
  terminal: { cols, rows, data(_t: unknown, data: Uint8Array) { term.write(data) } },
  onExit() { exited = true },
} as any)
const pty = (proc as any).terminal as { write(d: string | Uint8Array): void; resize(c: number, r: number): void; close(): void }
term.onData(d => { if (!exited) pty.write(d) }) // answers capability queries the app sends

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
/** How many times longer this machine is given than the steps say. */
const slow = Math.max(1, Number(process.env.SHOT_SLOW) || 1)
const flush = () => new Promise<void>(r => term.write("", () => r()))
const KEYS: Record<string, string> = {
  enter: "\r", esc: "\x1b", tab: "\t", "shift+tab": "\x1b[Z", backspace: "\x7f", space: " ",
  up: "\x1b[A", down: "\x1b[B", right: "\x1b[C", left: "\x1b[D", home: "\x1b[H", end: "\x1b[F",
  pgup: "\x1b[5~", pgdn: "\x1b[6~", delete: "\x1b[3~",
  "shift+up": "\x1b[1;2A", "shift+down": "\x1b[1;2B", "shift+right": "\x1b[1;2C", "shift+left": "\x1b[1;2D",
  f1: "\x1bOP", f2: "\x1bOQ", f3: "\x1bOR", f4: "\x1bOS", f5: "\x1b[15~", f6: "\x1b[17~", f7: "\x1b[18~", f8: "\x1b[19~",
  f9: "\x1b[20~", f10: "\x1b[21~", f11: "\x1b[23~", f12: "\x1b[24~", "ctrl+space": "\x00",
}
function keySeq(k: string): string {
  if (KEYS[k]) return KEYS[k]!
  let m = /^ctrl\+([a-z\]\\\[])$/.exec(k)
  if (m) return String.fromCharCode(m[1]!.toUpperCase().charCodeAt(0) - 64)
  m = /^alt\+(.+)$/.exec(k)
  if (m) return "\x1b" + (KEYS[m[1]!] ?? m[1])
  throw new Error(`unknown key ${k}`)
}
const mouse = (btn: number, c: number, r: number, press: boolean) => `\x1b[<${btn};${c + 1};${r + 1}${press ? "M" : "m"}`

function screenText(): string {
  const b = term.buffer.active
  const lines: string[] = []
  for (let y = 0; y < rows; y++) lines.push(b.getLine(y)?.translateToString(true, 0, cols) ?? "")
  return lines.join("\n")
}
const hex = (n: number) => "#" + n.toString(16).padStart(6, "0")
const ANSI16 = ["#000000","#cd3131","#0dbc79","#e5e510","#2472c8","#bc3fbc","#11a8cd","#e5e5e5","#666666","#f14c4c","#23d18b","#f5f543","#3b8eea","#d670d6","#29b8db","#ffffff"]
function pal(i: number): string {
  if (i < 16) return ANSI16[i]!
  if (i < 232) { const n = i - 16, v = (k: number) => (k ? 55 + k * 40 : 0); return hex((v(Math.floor(n / 36)) << 16) | (v(Math.floor(n / 6) % 6) << 8) | v(n % 6)) }
  const g = 8 + (i - 232) * 10
  return hex((g << 16) | (g << 8) | g)
}
function dump() {
  const b = term.buffer.active
  const cells: any[][] = []
  const counts = new Map<string, number>()
  for (let y = 0; y < rows; y++) {
    const line = b.getLine(y), row: any[] = []
    for (let x = 0; line && x < cols; x++) {
      const cell = line.getCell(x)
      if (!cell || cell.getWidth() === 0) continue
      const out: any = { x }
      const ch = cell.getChars()
      if (ch && ch !== " ") out.c = ch
      if (cell.getWidth() > 1) out.w = cell.getWidth()
      if (cell.isFgRGB()) out.fg = hex(cell.getFgColor()); else if (cell.isFgPalette()) out.fg = pal(cell.getFgColor())
      if (cell.isBgRGB()) out.bg = hex(cell.getBgColor()); else if (cell.isBgPalette()) out.bg = pal(cell.getBgColor())
      const a = (cell.isBold() ? "b" : "") + (cell.isItalic() ? "i" : "") + (cell.isDim() ? "d" : "") + (cell.isInverse() ? "v" : "") + (cell.isUnderline() ? "u" : "") + (cell.isStrikethrough() ? "s" : "")
      if (a) out.a = a
      if (out.bg) counts.set(out.bg, (counts.get(out.bg) ?? 0) + 1)
      if (out.c || out.bg || out.a) row.push(out)
    }
    cells.push(row)
  }
  // the app paints its own background; use the dominant one as the canvas colour
  const bg = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  return { cols, rows, bg, cells, cursor: { x: b.cursorX, y: b.cursorY, visible: !(term as any)._core.coreService.isCursorHidden }, cursorColor: "#E9B47B" }
}
async function shot(name: string) {
  await flush()
  const json = join(outDir, `${name}.cells.json`)
  writeFileSync(json, JSON.stringify(dump()))
  writeFileSync(join(outDir, `${name}.txt`), screenText() + "\n")
  const r = Bun.spawnSync(["python3", join(root, "tools/render_png.py"), json, join(outDir, `${name}.png`)])
  if (r.exitCode !== 0) console.error(r.stderr.toString())
  Bun.spawnSync(["rm", json])
  if (!quiet) console.log(`shot ${join(outDir, name)}.png`)
}

let failed = false
/** Programs a script started beside the application: something that writes files while the screen is watched. */
const beside: Array<{ kill(): void }> = []
// a capture run must never hang a suite: give up after two minutes
setTimeout(() => { console.error("capture timed out"); try { proc.kill("SIGKILL") } catch {} process.exit(1) }, Number(process.env.SHOT_WATCHDOG_MS ?? 120_000) * slow).unref?.()
try {
  for (const s of steps) {
    if (exited && !("shot" in s) && !("waitExit" in s)) { console.error("process exited early"); failed = true; break }
    if ("when" in s || "unless" in s) { await flush(); const now = screenText(); if (("when" in s && !now.includes(s.when)) || ("unless" in s && now.includes(s.unless))) continue }
    if ("wait" in s) await sleep(s.wait * slow)
    else if ("waitFor" in s) {
      const until = Date.now() + (s.timeout ?? 8000) * slow
      let ok = false
      while (Date.now() < until) { await flush(); const now = screenText(); if ([s.waitFor].flat().some((text: string) => now.includes(text))) { ok = true; break } await sleep(50) }
      if (!ok) { console.error(`waitFor timed out: ${JSON.stringify(s.waitFor)}`); failed = true; if (s.required !== false) { await shot("timeout"); break } }
    } else if ("waitGone" in s) {
      const until = Date.now() + (s.timeout ?? 8000) * slow
      while (Date.now() < until) { await flush(); if (!screenText().includes(s.waitGone)) break; await sleep(50) }
    } else if ("type" in s) { for (const ch of s.type as string) { pty.write(ch); await sleep(s.delay ?? 4) } await sleep(60) }
    else if ("paste" in s) { pty.write(`\x1b[200~${s.paste}\x1b[201~`); await sleep(80) }
    else if ("raw" in s) { pty.write(s.raw); await sleep(s.delay ?? 80) } // several keys in one write, as a macro or a slow link delivers them
    else if ("key" in s) { for (let i = 0; i < (s.times ?? 1); i++) { pty.write(keySeq(s.key)); await sleep(s.delay ?? 70) } }
    else if ("click" in s) { const [c, r] = s.click; pty.write(mouse(0, c, r, true)); await sleep(30); pty.write(mouse(0, c, r, false)); await sleep(90) }
    else if ("clickText" in s) {
      await flush()
      const lines = screenText().split("\n"), r = lines.findIndex(l => l.includes(s.clickText))
      if (r < 0) { console.error(`clickText not on screen: ${JSON.stringify(s.clickText)}`); failed = true; await shot("timeout"); break }
      const c = Bun.stringWidth(lines[r]!.slice(0, lines[r]!.indexOf(s.clickText))) + (s.dx ?? 1)
      pty.write(mouse(0, c, r, true)); await sleep(30); pty.write(mouse(0, c, r, false)); await sleep(90)
    }
    else if ("drag" in s) {
      const [c1, r1, c2, r2] = s.drag
      pty.write(mouse(0, c1, r1, true)); await sleep(30)
      const n = Math.max(Math.abs(c2 - c1), Math.abs(r2 - r1))
      for (let i = 1; i <= n; i++) { pty.write(mouse(32, Math.round(c1 + ((c2 - c1) * i) / n), Math.round(r1 + ((r2 - r1) * i) / n), true)); await sleep(12) }
      pty.write(mouse(0, c2, r2, false)); await sleep(90)
    } else if ("move" in s) { const [c, r] = s.move; pty.write(mouse(35, c, r, true)); await sleep(90) }
    else if ("moveText" in s || "scrollText" in s) {
      await flush()
      const text: string = s.moveText ?? s.scrollText
      const lines = screenText().split("\n"), r0 = lines.findIndex(l => l.includes(text))
      if (r0 < 0) { console.error(`text not on screen: ${JSON.stringify(text)}`); failed = true; await shot("timeout"); break }
      const c = Bun.stringWidth(lines[r0]!.slice(0, lines[r0]!.indexOf(text))) + (s.dx ?? 1), r = r0 + (s.dy ?? 0)
      if ("moveText" in s) { pty.write(mouse(35, c, r, true)); await sleep(90) }
      else { const n = s.n ?? -1; for (let i = 0; i < Math.abs(n); i++) { pty.write(mouse(n < 0 ? 64 : 65, c, r, true)); await sleep(15) } await sleep(80) }
    }
    else if ("scroll" in s) { const [c, r, n] = s.scroll; for (let i = 0; i < Math.abs(n); i++) { pty.write(mouse(n < 0 ? 64 : 65, c, r, true)); await sleep(15) } await sleep(80) }
    else if ("resize" in s) { [cols, rows] = s.resize; term.resize(cols, rows); pty.resize(cols, rows); await sleep(250) }
    else if ("shot" in s) await shot(s.shot)
    else if ("waitExit" in s) {
      // the answer is the race's own: the note that the program ended is set a moment after its promise resolves,
      // so a program that quit at once used to be called one that did not
      const gone = await Promise.race([proc.exited.then(() => true), sleep(s.waitExit * slow).then(() => false)])
      if (gone) exited = true
      // what the screen shows says why: a question still open, or a program that never drew
      if (!exited) { await flush(); console.error(`process did not exit. The screen:\n${screenText()}`); failed = true }
    }
    else if ("print" in s) { await flush(); console.log(screenText()) }
    else if ("spawn" in s) beside.push(Bun.spawn(s.spawn as string[], { cwd, env, stdout: "ignore", stderr: "ignore" }))
  }
} finally {
  for (const p of beside) { try { p.kill() } catch { /* already ended */ } }
  if (!exited) { try { proc.kill("SIGTERM") } catch {} }
  await Promise.race([proc.exited, sleep(1500)])
  try { pty.close() } catch {}
}
process.exit(failed ? 1 : 0)
