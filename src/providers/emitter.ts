import pkg from "../../package.json"
import type { AgentEvent } from "../core/types"

/** How Rogue Scientist names itself to the agents it starts. The version is the one in package.json, read here and nowhere else in the adapters. */
export const CLIENT_INFO: { name: string; title: string; version: string } = { name: "roguescientist", title: "Rogue Scientist", version: pkg.version }

/** Minimal typed fan-out used by every adapter. A throwing listener never breaks the adapter. */
export class Emitter {
  private listeners = new Set<(e: AgentEvent) => void>()
  subscribe = (listener: (e: AgentEvent) => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  emit(event: AgentEvent) {
    for (const l of [...this.listeners]) {
      try { l(event) } catch (err) { console.error("listener failed", err) }
    }
  }
}

export function reportUnread(em: Emitter, seen: Set<string>, agent: string, kind: string, unlogged?: string) {
  if (unlogged !== undefined) em.emit({ type: "raw", direction: "in", data: unlogged })
  if (seen.has(kind)) return
  seen.add(kind)
  em.emit({ type: "notice", level: "warn", text: `Rogue Scientist could not read a message from ${agent} (${kind}) and left it out. The line is in the execution log. If more of this kind cannot be read, they are left out without another notice.` })
}

/** What stands in the execution log for a value that is kept out of it. */
export const REMOVED = "[removed]"
/**
 * The settings of MCP servers as the execution log may keep them. An MCP server is given its keys through its
 * environment, so every value there is left out: the log says which names were set, not what they hold.
 */
export function withoutEnvValues<T extends { env?: Record<string, string> }>(servers: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(servers).map(([name, m]) => [name, m.env ? { ...m, env: Object.fromEntries(Object.keys(m.env).map(k => [k, REMOVED])) } : m]))
}

