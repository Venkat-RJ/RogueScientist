import { Component, type ReactNode } from "react"
import { appendFileSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { useKeyboard } from "@opentui/react"
import { logDir, tildify } from "../store/paths"
import { chordLabel, matches, plain, useKeys, useTheme } from "./context"
import { BOLD } from "./primitives"
import { THEMES } from "../config/theme"

const logFile = () => join(logDir(), "roguescientist.log")
/** Write an interface error where it can be found later. Never throws: this runs while something is already wrong. */
export function logUiError(where: string, error: unknown) {
  try { mkdirSync(logDir(), { recursive: true }); appendFileSync(logFile(), `${new Date().toISOString()} interface error in ${where}: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`) } catch { /* nowhere to write */ }
}

interface Props {
  children: ReactNode
  /** Where this is, for the log. */
  where: string
  /** A change here clears the error and tries again (a pane that was resized, a different conversation). */
  resetKey?: unknown
  fallback: (error: Error, retry: () => void) => ReactNode
}

/**
 * Catches an error thrown while drawing what is inside it. Without one, a single broken part replaces the whole
 * interface with a stack trace and takes the quit keys with it, while the agents keep running out of sight.
 */
export class Boundary extends Component<Props, { error?: Error }> {
  override state: { error?: Error } = {}
  static getDerivedStateFromError(error: Error) { return { error } }
  override componentDidCatch(error: Error) { logUiError(this.props.where, error) }
  override componentDidUpdate(prev: Props) { if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: undefined }) }
  override render() { return this.state.error ? this.props.fallback(this.state.error, () => this.setState({ error: undefined })) : this.props.children }
}

const brief = (error: Error) => (error.message || String(error)).split("\n")[0]!.slice(0, 200)

/** In place of a pane that could not be drawn. The rest of the workspace is untouched. */
export function PaneError({ error, retry, width }: { error: Error; retry: () => void; width: number }) {
  const c = useTheme()
  useKeys(e => { if (plain(e, "return")) { e.preventDefault(); retry() } })
  return <box flexGrow={1} minHeight={0} paddingX={1} overflow="hidden">
    <text fg={c.error} wrapMode="word" width={Math.max(1, width - 2)}>{`This pane could not be drawn: ${brief(error)}`}</text>
    <text fg={c.muted} wrapMode="word" width={Math.max(1, width - 2)}>{`Enter tries again. The other panes and your agents are not affected. Details are in ${tildify(logFile())}.`}</text>
  </box>
}

/**
 * In place of the whole interface, when the error was outside any pane. It keeps its own key handling,
 * because the application's is gone with the part that failed: quitting must always work.
 */
export function Crashed({ error, retry, quit, quitKey, width, height }: { error: Error; retry: () => void; quit: () => void; quitKey: string; width: number; height: number }) {
  const c = THEMES[0]!
  useKeyboard(e => {
    if (matches(e, quitKey) || (e.ctrl && (e.name === "q" || e.name === "c"))) { e.preventDefault(); quit() }
    else if (plain(e, "return")) { e.preventDefault(); retry() }
  })
  const w = Math.max(1, width - 4)
  return <box width={Math.max(1, width)} height={Math.max(1, height)} backgroundColor={c.bg} paddingX={2} paddingY={1} overflow="hidden">
    <text fg={c.error} attributes={BOLD} wrapMode="word" width={w}>Rogue Scientist's interface hit an error and stopped drawing.</text>
    <text fg={c.text} wrapMode="word" width={w}>{brief(error)}</text>
    <text fg={c.muted} wrapMode="word" width={w}>{`\nEnter tries to draw it again. ${chordLabel(quitKey)} quits and stops the agents cleanly. Conversations are saved as they happen, so nothing already shown is lost.\nDetails are in ${tildify(logFile())}.`}</text>
  </box>
}
