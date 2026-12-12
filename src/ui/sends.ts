/**
 * The files that wait to be sent out, and those that went, for the Inbox and the count in the top bar: read from
 * the requests kept with the home, for the project folder of every conversation that leads here.
 *
 * An agent prepares a request from its own command, in its own process, so nothing announces it: it is looked for.
 */
import { shownOf } from "../research/release-state"
import { leadsByFolder, type Sending } from "./overlays/inbox-rows"
import type { App } from "./context"

export function sendsOf(app: Pick<App, "lab" | "workspace">): Sending[] {
  const { lab, workspace: ws } = app
  // the conversations at work, and those on the screen: one that leads and is between turns has a request waiting too
  const shown = (ws.state?.tabs ?? []).flatMap(t => ws.allPanes(t)).flatMap(p => (p.content.type === "session" ? [lab.session(p.content.sessionId)?.record] : []))
  const records = new Map<string, { id: string; cwd: string; parentId?: string | null; runId?: string | null; updatedAt: number }>()
  for (const r of [...lab.activeSessions().map(s => s.record), ...shown]) if (r?.cwd) records.set(r.id, r)
  return leadsByFolder([...records.values()]).flatMap(f => shownOf(f.cwd).map(x => ({ ...x, sessionId: f.sessionId })))
}
