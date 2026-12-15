import { useEffect, useMemo, useRef, useState } from "react"
import { MAX_LINK_URL_BYTES, TextAttributes } from "@opentui/core"
import { usePaste, useRenderer } from "@opentui/react"
import { matches, plain, useActive, useApp, useKeys, useTheme } from "./context"
import { copyTerminalText } from "./terminal-links"
import { openSignInUrl } from "../core/process"
import { BOLD } from "./primitives"
import { openShell, writeShell } from "./terminals"

export function ColabSetup({ termId, cwd, width, height, argv, onExit, onRetry }: {
  termId: string; cwd: string; width: number; height: number; argv: string[]; onExit: () => void; onRetry?: () => void
}) {
  const app = useApp(), c = useTheme(), active = useActive(), renderer = useRenderer()
  const shell = useMemo(() => openShell(termId, cwd, width, height, argv, true), [termId])
  const auth = shell.colabAuth!
  const [, redraw] = useState(0)
  const [hint, setHint] = useState("")
  const code = useRef("")
  const mac = process.platform === "darwin"
  const url = auth.url
  const awaiting = auth.awaitingCode && !shell.dead && !auth.submitted
  useEffect(() => {
    shell.onChange = () => redraw(n => n + 1)
    redraw(n => n + 1)
    return () => { shell.onChange = undefined; code.current = "" }
  }, [shell])
  const openSignIn = async (automatic = false) => {
    if (!url) return
    try {
      // LaunchServices can otherwise just activate an existing browser instance without delivering the URL.
      await openSignInUrl(url)
      if (!automatic) app.toast("Opening Google sign-in in your browser", "good")
    } catch { app.toast("Could not open the browser. Use Copy link to open Google sign-in.", "error") }
  }
  const copyLink = async () => {
    if (!url) return
    try {
      await copyTerminalText(url, renderer)
      renderer.clearSelection()
      app.toast("Copied the Google sign-in link", "good")
    } catch { app.toast("Could not copy the Google sign-in link. Try opening it directly.", "error") }
  }
  useEffect(() => {
    if (!active || !url || shell.dead || auth.browserRequested) return
    auth.browserRequested = true
    void openSignIn(true)
  }, [active, shell, url])

  function acceptPaste(text: string) {
    if (!awaiting || auth.submitted || shell.dead) return
    const value = text.trim()
    const issue = /^https?:\/\//i.test(value) ? "That is a link. Copy the code Google shows after approval." :
      !value || value.length > 4096 || /[\s\x00-\x1f\x7f]/.test(value) ? "Paste one authorization code from Google." : ""
    code.current = issue ? "" : value
    setHint(issue || "Code pasted. Press Enter to connect.")
  }
  usePaste(event => {
    if (!active || !awaiting || event.defaultPrevented) return
    event.preventDefault()
    acceptPaste(new TextDecoder().decode(event.bytes))
  })
  async function pasteCode() {
    try {
      const proc = Bun.spawn(["/usr/bin/pbpaste"], { stdin: "ignore", stdout: "pipe", stderr: "ignore" })
      const [value, status] = await Promise.all([new Response(proc.stdout).text(), proc.exited])
      if (status !== 0) throw new Error()
      acceptPaste(value)
    } catch { setHint("Copy the authorization code from Google and try again.") }
  }
  function submit() {
    if (!awaiting || auth.submitted || !code.current) return
    auth.submitted = true
    writeShell(shell, new TextEncoder().encode(code.current + "\r"))
    code.current = ""
    setHint("")
    redraw(n => n + 1)
  }
  useKeys(e => {
    if (plain(e, "escape")) { e.preventDefault(); onExit(); return }
    if (shell.dead && plain(e, "return")) { e.preventDefault(); onExit(); return }
    if (auth.failed && plain(e, "r")) { e.preventDefault(); onRetry?.(); return }
    if (!url || shell.dead || auth.submitted) return
    if (matches(e, "ctrl+shift+o")) { e.preventDefault(); void openSignIn() }
    else if (matches(e, "ctrl+shift+c") || (mac && e.super && e.name === "c")) { e.preventDefault(); void copyLink() }
    else if (mac && matches(e, "ctrl+shift+v")) { e.preventDefault(); void pasteCode() }
    else if (awaiting && plain(e, "return")) { e.preventDefault(); submit() }
    else if (awaiting && plain(e, "backspace")) {
      e.preventDefault(); code.current = code.current.slice(0, -1)
      setHint(code.current ? "Press Enter to connect." : "")
    } else if (awaiting && !e.ctrl && !e.meta && !e.super && /^[!-~]$/.test(e.sequence)) {
      e.preventDefault()
      if (code.current.length < 4096) code.current += e.sequence
      setHint("Press Enter to connect.")
    }
  })
  const authButton = (label: string, run: () => Promise<void> | void, href?: string) => <box paddingX={1} flexShrink={0}
    onMouseDown={e => { if (e.button === 0) { e.preventDefault(); e.stopPropagation(); void run() } }}>
    <text wrapMode="none" selectable={false}>
      <span fg={href ? c.agent : c.accent} attributes={href ? BOLD | TextAttributes.UNDERLINE : BOLD}
        link={href && Buffer.byteLength(href) <= MAX_LINK_URL_BYTES ? { url: href } : undefined}>{label}</span>
    </text>
  </box>
  const done = !!shell.dead && !auth.failed
  const status = auth.failed ? shell.dead : done ? "Google Colab is connected." :
    auth.submitted ? "Checking the code with Google…" : !url ? "Checking your Colab connection…" :
    "Finish sign-in in your browser, then copy the code Google displays."
  return <box flexGrow={1} paddingX={1} paddingTop={height >= 10 ? 1 : 0}>
    <text fg={c.text} attributes={BOLD}>Google Colab setup</text>
    <text fg={auth.failed ? c.warn : done ? c.good : c.text} wrapMode="word">{status}</text>
    {auth.failed && Buffer.concat(shell.log).includes("uv tool install") ?
      <text fg={c.text} wrapMode="word">{Buffer.concat(shell.log).toString().split("\n").find(line => line.includes("uv tool install"))?.trim()}</text> : null}
    {url && !shell.dead && !auth.submitted ? <>
      <box flexDirection="row" flexWrap="wrap">
        {authButton("Open Google sign-in ↗", openSignIn, url)}
        {authButton("Copy link", copyLink)}
      </box>
      {awaiting ? <box paddingTop={height >= 10 ? 1 : 0}>
        <text fg={c.text} attributes={BOLD}>Authorization code</text>
        <text fg={c.muted} wrapMode="word">{hint || "Paste the code from this sign-in attempt here."}</text>
        <box flexDirection="row" flexWrap="wrap">
          {mac ? authButton("Paste code", pasteCode) : null}
          {code.current ? authButton("Connect", submit) : null}
        </box>
      </box> : null}
    </> : null}
    <box flexDirection="row" flexWrap="wrap">
      {auth.failed && onRetry ? authButton("Retry sign-in (R)", onRetry) : null}
      {authButton(done ? "Done" : "Back (Esc)", onExit)}
    </box>
  </box>
}
