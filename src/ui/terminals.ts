import { existsSync } from "node:fs"
import { HubSignInLink, isHubSignIn } from "./terminal-links"
import { childEnv } from "../providers/emitter"

/**
 * The shells behind terminal panes. They live here, outside the interface tree: a pane is taken off
 * screen whenever its tab is not the one shown or a neighbour is maximized, and a shell (with a dev
 * server or a test watcher in it) must not die with the pane's picture. A shell ends when its pane
 * is closed, when it exits by itself, or when Rogue Scientist does.
 */

/** Output kept per shell, so a pane that comes back on screen can redraw what was there. */
const KEEP_BYTES = 1_500_000

interface ColabAuthPrompt {
  pending: string
  decoder: TextDecoder
  url?: string
  awaitingCode: boolean
  browserRequested?: boolean
  submitted?: boolean
  failed?: boolean
}

function colabOutput(prompt: ColabAuthPrompt, data: Uint8Array, final = false): Uint8Array {
  if (prompt.awaitingCode && prompt.url) return data
  // A PTY can split the URL, its ANSI styling and even its UTF-8 bytes across writes.
  const text = prompt.pending + prompt.decoder.decode(data, { stream: !final })
  const end = text.lastIndexOf("\n") + 1
  const lines = text.slice(0, end).match(/[^\n]*\n/g) ?? []
  prompt.pending = text.slice(end)
  let visible = ""
  for (const line of lines) {
    const url = /^[ \t]*(https:\/\/accounts\.google\.com\/o\/oauth2\/(?:v2\/)?auth\?[^\s\x00-\x1f\x7f]+)\r?\n$/.exec(Bun.stripANSI(line))?.[1]
    if (url) {
      prompt.url = url
      visible += "Use the Google sign-in link above.\r\n"
    } else {
      visible += line
    }
  }
  prompt.awaitingCode ||= Bun.stripANSI(visible + prompt.pending).includes("Enter the authorization code:")
  if (final || (prompt.url && prompt.awaitingCode) || prompt.pending.length > 16_384) {
    visible += prompt.pending
    prompt.pending = ""
  }
  return new TextEncoder().encode(visible)
}

export interface Shell {
  id: string
  proc: any
  cols: number
  rows: number
  /** Why the shell is gone, when it is. */
  dead?: string
  log: Uint8Array[]
  bytes: number
  hubAuth?: HubSignInLink
  colabAuth?: ColabAuthPrompt
  /** The emulator on screen, while there is one. */
  sink?: (data: Uint8Array) => void
  onChange?: () => void
}

const shells = new Map<string, Shell>()

function record(shell: Shell, data: Uint8Array, final = false) {
  const previousHubUrl = shell.hubAuth?.url
  const previousHubCode = shell.hubAuth?.code
  shell.hubAuth?.read(data)
  const auth = shell.colabAuth
  const url = auth?.url, awaitingCode = auth?.awaitingCode
  const output = auth ? colabOutput(auth, data, final) : data
  if (output.length) appendOutput(shell, output.slice())
  if (shell.hubAuth?.url !== previousHubUrl || shell.hubAuth?.code !== previousHubCode || (auth && (auth.url !== url || auth.awaitingCode !== awaitingCode))) shell.onChange?.()
}

function appendOutput(shell: Shell, data: Uint8Array) {
  shell.log.push(data); shell.bytes += data.length
  while (shell.bytes > KEEP_BYTES && shell.log.length > 1) shell.bytes -= shell.log.shift()!.length
  shell.sink?.(data)
}

/** The shell for a terminal pane: the one already running under this id, or a new one. */
export function openShell(id: string, cwd: string, cols: number, rows: number, argv?: string[], colabSignIn = false): Shell {
  const known = shells.get(id)
  if (known) return known
  const shell: Shell = { id, proc: undefined, cols, rows, log: [], bytes: 0 }
  if (isHubSignIn(argv)) shell.hubAuth = new HubSignInLink()
  if (colabSignIn) shell.colabAuth = { pending: "", decoder: new TextDecoder(), awaitingCode: false }
  shells.set(id, shell)
  try {
    let command = argv ?? [process.env.SHELL || "/bin/zsh", "-l"]
    // Colab CLI reads the code with input(). Disable local PTY echo so it never reaches the pane's scrollback.
    if (colabSignIn) command = ["/bin/sh", "-c", 'stty -echo && exec "$@"', "colab-sign-in", ...command]
    shell.proc = Bun.spawn(command, {
      cwd: existsSync(cwd) ? cwd : process.cwd(), env: childEnv({ TERM: "xterm-256color", COLORTERM: "truecolor" }),
      terminal: { cols, rows, data(_t: unknown, data: Uint8Array) { record(shell, data) } },
      onExit(_p: unknown, code: number | null) {
        if (shell.colabAuth) record(shell, new Uint8Array(), true)
        if (shell.colabAuth && code !== 0) {
          shell.colabAuth.failed = true
          shell.dead = Buffer.concat(shell.log).includes("invalid_grant")
            ? "Google rejected the code. Retry to get a fresh sign-in link."
            : "Colab sign-in did not finish. You can retry here."
        } else {
          shell.dead = `${argv ? "Command" : "Shell"} exited${code ? ` with code ${code}` : ""}. Press Enter to close this pane.`
        }
        shell.onChange?.()
      },
    } as any)
  } catch (err) {
    if (shell.colabAuth) shell.colabAuth.failed = true
    shell.dead = `Could not start the ${argv ? "command" : "shell"}: ${(err as Error).message}`
  }
  return shell
}

export function resizeShell(shell: Shell, cols: number, rows: number) {
  if (shell.dead || (shell.cols === cols && shell.rows === rows)) return
  shell.cols = cols; shell.rows = rows
  try { shell.proc?.terminal?.resize(cols, rows) } catch { /* gone */ }
}

/** A full-screen program redraws itself when told the size changed: used when a fresh emulator takes over. */
export function nudgeShell(shell: Shell) {
  if (shell.dead || shell.rows < 3) return
  try { shell.proc?.terminal?.resize(shell.cols, shell.rows - 1); shell.proc?.terminal?.resize(shell.cols, shell.rows) } catch { /* gone */ }
}

export function writeShell(shell: Shell, data: Uint8Array) {
  try { shell.proc?.terminal?.write(data) } catch { /* closed */ }
}

export function closeShell(id: string) {
  const shell = shells.get(id)
  if (!shell) return
  shells.delete(id)
  shell.sink = undefined; shell.onChange = undefined
  try { shell.proc?.kill() } catch { /* gone */ }
  try { shell.proc?.terminal?.close() } catch { /* gone */ }
}

/** End the shells whose panes no longer exist anywhere in the workspace. */
export function sweepShells(alive: Set<string>) {
  for (const id of [...shells.keys()]) if (!alive.has(id)) closeShell(id)
}

export const shellCount = () => shells.size
export function closeAllShells() { for (const id of [...shells.keys()]) closeShell(id) }
process.on("exit", closeAllShells)
