// Rough-handling pass: drive the real program through odd input and check it survives.
import { AGENTS_FOUND, buildFixtureHome } from "../tests/fixture-home"
import { mkdtempSync, realpathSync, readFileSync, existsSync, writeFileSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
const root = resolve(dirname(import.meta.path), "..")
const L = (...k: string[]) => [{ key: "ctrl+g" }, ...k.map(x => (x.length === 1 ? { type: x } : { key: x })), { wait: 150 }]
const say = (t: string) => [{ type: t }, { key: "enter" }]
const done = [{ wait: 300 }, { waitFor: "Reply…", timeout: 15000 }, { wait: 200 }]
const big = "lorem ipsum dolor sit amet ".repeat(400)
const scenarios: Record<string, { steps: any[]; size?: string; pre?: (home: string) => void; env?: Record<string, string> }> = {
  unicode: { steps: [{ waitFor: AGENTS_FOUND }, ...say("héllo 日本語 のテスト 🚀🔥 العربية ñ — “quotes” 👨‍👩‍👧"), ...done, { shot: "s" }] },
  hugepaste: { steps: [{ waitFor: AGENTS_FOUND }, { paste: big }, { wait: 500 }, { shot: "pasted" }, { key: "enter" }, ...done, { shot: "s" }] },
  multiline_paste: { steps: [{ waitFor: AGENTS_FOUND }, { paste: "line one\nline two\n\tindented\n```js\nconst x = 1\n```" }, { wait: 300 }, { shot: "pasted" }, { key: "enter" }, ...done, { shot: "s" }] },
  resize_while_streaming: { steps: [{ waitFor: AGENTS_FOUND }, ...say("long answer please"), { wait: 300 }, { resize: [60, 18] }, { wait: 200 }, { resize: [180, 50] }, { wait: 200 }, { resize: [40, 10] }, { wait: 200 }, { resize: [120, 36] }, ...done, { shot: "s" }] },
  many_panes: { steps: [{ waitFor: AGENTS_FOUND }, ...say("one"), ...done, ...L("p", "r"), ...L("p", "d"), ...L("p", "r"), ...L("p", "d"), ...L("p", "r"), ...L("p", "d"), ...L("p", "r"), { wait: 300 }, { shot: "eight" }, ...L("z"), { wait: 200 }, ...L("z"), ...L("p", "x"), ...L("p", "x"), ...L("p", "x"), ...L("p", "x"), ...L("p", "x"), ...L("p", "x"), ...L("p", "x"), ...L("p", "x"), ...L("p", "x"), { wait: 300 }, { shot: "s" }] },
  close_while_running: { steps: [{ waitFor: AGENTS_FOUND }, ...say("slow count please"), { wait: 500 }, ...L("p", "x"), { wait: 500 }, { shot: "closed" }, { key: "f2" }, { wait: 500 }, { shot: "s" }, { key: "esc" }] },
  key_mash: { steps: [{ waitFor: AGENTS_FOUND }, { key: "esc", times: 5 }, { key: "f1" }, { key: "f2" }, { key: "f3" }, { key: "f4" }, { key: "f5" }, { key: "esc", times: 6 }, { key: "ctrl+p" }, { type: "zzzzqqq" }, { key: "enter" }, { key: "esc" }, { key: "ctrl+g" }, { type: "q" }, { key: "ctrl+g" }, { key: "ctrl+g" }, { key: "tab", times: 6 }, { key: "up", times: 5 }, { key: "down", times: 5 }, { key: "pageup" }, { key: "pagedown" }, { key: "backspace", times: 10 }, { key: "ctrl+f" }, { type: "x" }, { key: "esc" }, { key: "ctrl+r" }, { wait: 300 }, { shot: "s" }] },
  click_everywhere: { steps: [{ waitFor: AGENTS_FOUND }, ...say("edit the cache module"), { waitFor: "Permission needed" }, ...Array.from({ length: 40 }, (_, i) => ({ click: [(i * 37) % 120, (i * 11) % 36] })), { scroll: [60, 15, -10] }, { scroll: [60, 15, 10] }, { drag: [10, 5, 100, 30] }, { wait: 300 }, { shot: "s" }] },
  bad_config: { pre: h => { mkdirSync(join(h, ".roguescientist"), { recursive: true }); writeFileSync(join(h, ".roguescientist/config.yaml"), "theme: [not, a, theme\nkeys: 7\n  bad indent: {{{\n") }, steps: [{ wait: 2500 }, { shot: "s" }] },
  wrong_types_config: { pre: h => { mkdirSync(join(h, ".roguescientist"), { recursive: true }); writeFileSync(join(h, ".roguescientist/config.yaml"), "theme: 42\nlimits:\n  max_concurrent_agents: banana\nkeys:\n  palette: ctrl+g\n  leader: ctrl+g\nendpoints:\n  x:\n    base_url: 12\ndefault_agent: nonexistent\n") }, steps: [{ wait: 2500 }, { shot: "s" }, ...say("hello"), { wait: 1500 }, { shot: "after" }] },
  tiny_terminal: { size: "20x6", steps: [{ wait: 2000 }, { shot: "s" }, { type: "hi" }, { key: "enter" }, { wait: 1500 }, { key: "f2" }, { wait: 300 }, { key: "esc" }, { key: "ctrl+p" }, { wait: 300 }, { shot: "after" }] },
  queue_and_cancel_spam: { steps: [{ waitFor: AGENTS_FOUND }, ...say("slow count please"), ...say("second"), ...say("third"), { key: "ctrl+c" }, { wait: 200 }, ...say("fourth"), { key: "ctrl+c" }, { wait: 5000 }, { shot: "s" }] },
  history_and_search: { steps: [{ waitFor: AGENTS_FOUND }, ...say("alpha"), ...done, ...say("beta"), ...done, { key: "up" }, { key: "up" }, { key: "up" }, { key: "up" }, { key: "down" }, { wait: 200 }, { shot: "hist" }, { key: "ctrl+f" }, { type: "port" }, { key: "enter" }, { key: "enter" }, { wait: 200 }, { shot: "s" }] },
  missing_cwd_tab: { steps: [{ waitFor: AGENTS_FOUND }, ...L("t", "n"), { wait: 200 }, { key: "backspace", times: 80 }, { type: "/definitely/not/here" }, { key: "enter" }, { wait: 500 }, { shot: "prompt" }, ...say("hello"), { wait: 1500 }, { shot: "s" }] },
}
const only = process.argv.slice(2)
for (const [name, sc] of Object.entries(scenarios)) {
  if (only.length && !only.includes(name)) continue
  const home = realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-rough-")))
  const { projects } = buildFixtureHome(home)
  sc.pre?.(home)
  const out = join(process.env.ROUGH_OUT ?? "/tmp/roguescientist-rough", name)
  const env = { HOME: home, ROGUESCIENTIST_HOME: join(home, ".roguescientist"), ROGUESCIENTIST_SIM_STANDINS: "1", ROGUESCIENTIST_SIM_SPEED: "4", SHELL: "/bin/dash", ...(sc.env ?? {}) }
  const args = ["bun", join(root, "tools/shot.ts"), "--size", sc.size ?? "120x36", "--out", out, "--cwd", projects.webshop!, "--quiet", "--script", JSON.stringify(sc.steps), ...Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`])]
  const p = Bun.spawnSync(args, { stdout: "pipe", stderr: "pipe" })
  const log = join(home, ".roguescientist/logs/roguescientist.log")
  const errs = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").slice(-6).join("\n") : ""
  const stderr = p.stderr.toString().trim()
  console.log(`${p.exitCode === 0 && !errs ? "ok  " : "FAIL"} ${name}${stderr ? `\n   tool: ${stderr.slice(0, 300)}` : ""}${errs ? `\n   log: ${errs.slice(0, 900)}` : ""}`)
}
