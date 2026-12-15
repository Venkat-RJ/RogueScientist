import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react"
import type { KeyEvent } from "@opentui/core"
import { useKeyboard } from "@opentui/react"
import type { Lab } from "../core/lab"
import type { Workspace } from "../workspace/workspace"
import type { Discovery } from "../discovery"
import type { Collab } from "../collab/runner"
import type { Helpers } from "../collab/helpers"
import type { ComputeService } from "../compute/service"
import { THEMES, type Theme } from "../config/theme"
import type { Space, Target } from "../core/types"

export type OverlayName = "palette" | "models" | "sessions" | "inbox" | "settings" | "collab" | "help" | "themes" | "logs"
export interface OverlayState { name: OverlayName; props?: Record<string, any> }
export type Mode = "normal" | "leader" | "pane" | "tab" | "resize" | "move"

/** Everything the UI needs from the application, in one place. */
export interface App {
  lab: Lab
  workspace: Workspace
  discovery: Discovery
  collab: Collab
  helpers: Helpers
  compute?: ComputeService
  overlay: OverlayState | undefined
  mode: Mode
  open(name: OverlayName, props?: Record<string, any>): void
  close(): void
  setMode(mode: Mode): void
  setTheme(name: string, preview?: boolean): void
  toast(text: string, tone?: "info" | "good" | "error"): void
  /** Ask for one line of text (rename, path …). An onSubmit that returns text refuses the answer: the prompt stays open and shows it. */
  prompt(opts: { title: string; initial?: string; placeholder?: string; /** Enter on an empty field is an answer too (the placeholder says what it stands for), not a way out. */ allowEmpty?: boolean; onSubmit: (value: string) => void | string }): void
  /** `cancel` names the way out when "Cancel" would be misread, as in a question about cancelling something. */
  confirm(opts: { title: string; body: string; confirm: string; cancel?: string; danger?: boolean; onConfirm: () => void }): void
  /** Start a conversation from a "new" pane. */
  startConversation(paneId: string, prompt: string, target?: Target): void
  /** Put the tab in front in General or Laboratory mode, with the conversations it shows. Nothing is stopped or closed. */
  setSpace(space: Space): void
  /**
   * For what the workspace may refuse (a split with no room for it, hiding the only panes a tab has): shows the
   * reason when it was refused. True when it was carried out, so a caller can hold back what would follow.
   */
  did(result: unknown): boolean
  /**
   * Edit the config file and apply the result immediately. False when the change was not written: nothing was
   * applied then, and the reason has already been shown, so a caller only has to hold back its own "done".
   */
  configure(edit: (raw: Record<string, any>) => void): boolean
  quit(): void
  keys: Record<string, string>
}

export const AppContext = createContext<App>(null as never)
export const ThemeContext = createContext<Theme>(THEMES[0]!)
/** Whether this subtree currently owns the keyboard. */
export const ActiveContext = createContext(true)
/**
 * `typedAt`: when text was last typed into a message box, anywhere. Something that wants the keyboard checks this
 * first, so it does not land under moving fingers. `inputAt`: when the person last pressed a key or clicked, at all:
 * what happened after it has not been seen, whatever is on the screen.
 */
export const keyboard = { typedAt: 0, inputAt: 0 }

export const useApp = () => useContext(AppContext)
export const useTheme = () => useContext(ThemeContext)
export const useActive = () => useContext(ActiveContext)

/** Whether the pane a component is drawn in stands in a frame the tile drew around it (workspace-view.tsx): what is inside keeps clear of the frame's edge. */
export const PaneFramedContext = createContext(false)

/** How the pane a component is drawn in is closed: set by the tile, read by the frame a pane draws itself (section.tsx), which shows the mark to close it by. */
export const PaneCloseContext = createContext<(() => void) | undefined>(undefined)

/** Re-render when a topic on the Lab's bus changes. */
export function useTopic(topic: string): number {
  const { lab } = useApp()
  return useSyncExternalStore(fn => lab.bus.subscribe(topic, fn), () => lab.bus.version(topic))
}

/**
 * The store's mark of change (Store.stamp), read at each drawing: a pane that looks at the database once a second
 * reads from it again only when something was written. Where the mark cannot be read, `else_` is given, which
 * the caller makes different at each look, so that the pane reads as it always did.
 */
export function useStoreStamp(else_: number | string): string {
  const { lab } = useApp()
  try { return lab.store.stamp() } catch { return `no mark ${else_}` }
}

/** How far apart the drawings of a pane are that reads a conversation without showing its words arrive: a person does not read a count faster. */
export const CALM_MS = 250
/**
 * Re-render when a topic changes, and during a burst of changes no more often than every `ms`. For what reads a
 * conversation and shows nothing of the words as they arrive (the Board, the bar over a pane): a reply that streams
 * changes its topic thirty times a second, and drawing the Board at each was half of what a busy window cost. A
 * change on its own is shown at once, and the last change of a burst is always shown.
 */
export function useTopicAtMost(topic: string, ms = CALM_MS): void {
  const { lab } = useApp()
  const [, again] = useState(0)
  const drawn = useRef(0)
  drawn.current = lab.bus.version(topic)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined, last = 0
    const show = () => { timer = undefined; last = Date.now(); again(n => n + 1) }
    const changed = () => {
      if (timer) return
      const wait = ms - (Date.now() - last)
      if (wait <= 0) show()
      else timer = setTimeout(show, wait)
    }
    const off = lab.bus.subscribe(topic, changed)
    // a change between the drawing and this subscription was told to nobody
    if (lab.bus.version(topic) !== drawn.current) changed()
    return () => { off(); if (timer) clearTimeout(timer) }
  }, [lab, topic, ms])
}

/** Keyboard handler that only fires while this subtree is active and nobody above consumed the key. */
export function useKeys(handler: (e: KeyEvent) => void, enabled = true) {
  const active = useActive()
  useKeyboard(e => { if (active && enabled && !e.defaultPrevented) handler(e) })
}

export const plain = (e: KeyEvent, name: string) => e.name === name && !e.ctrl && !e.meta && !e.option
/** Does a key event match a chord like "ctrl+g", "f2", "alt+x"? */
export function matches(e: KeyEvent, chord: string | undefined): boolean {
  if (!chord) return false
  const parts = chord.toLowerCase().split("+")
  const name = parts.pop()!
  const ctrl = parts.includes("ctrl"), alt = parts.includes("alt") || parts.includes("meta") || parts.includes("option"), shift = parts.includes("shift")
  const key = e.name === "linefeed" ? "j" : e.name.toLowerCase() // legacy terminals report ctrl+j as linefeed
  const eCtrl = e.ctrl || e.name === "linefeed"
  return key === name && eCtrl === ctrl && (e.meta || e.option) === alt && e.shift === shift
}
export const chordLabel = (chord: string | undefined) => (chord ?? "").split("+").filter(Boolean).map(p => p[0]!.toUpperCase() + p.slice(1)).join("+")
