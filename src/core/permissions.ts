/**
 * An "always allow" answer that still holds, and what it covers in words.
 */
import type { PermissionOption, PermissionRequest } from "./types"

/** One "always allow" answer that still holds. */
export interface Standing {
  /** What it covers, in words. */
  what: string
  /** The tool Rogue Scientist itself answers for from then on, when the answer is kept by Rogue Scientist. */
  tool?: string
  /** The agent was told too and may hold a record of its own, which lasts as long as its process. */
  agent: boolean
}
/**
 * What an "always allow" answer to a request covers, as a phrase. An agent that keeps the answer itself
 * (Codex) remembers exactly what it asked about; otherwise Rogue Scientist answers for the whole tool from then on.
 */
export function standingScope(req: PermissionRequest, option: PermissionOption | undefined, agent: string): string {
  if (req.covers) return req.covers
  if (req.agentRemembers) {
    const what = option?.label.match(/^Always allow (.+?)(?: this session)?$/i)?.[1]
    return `${what ?? "what was asked here"}, for the rest of this ${agent} session`
  }
  return `every later ${req.tool} request in this conversation`
}
