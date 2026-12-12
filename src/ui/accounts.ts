/**
 * The accounts research goes out through besides the agents' own: where a job runs and where a file is sent.
 * They are connected in Settings, and the welcome screen says which one is not connected yet.
 *
 * Connecting Kaggle was a button of the Research library, a window of searches that went away with the requests it
 * held (2026-12-12): the person said an account belongs in the settings, or in what is asked at the start.
 */
import { useEffect, useState } from "react"
import { join } from "node:path"
import { uid } from "../core/types"
import type { App } from "./context"

export const ACCOUNTS = [{ id: "kaggle", name: "Kaggle" }, { id: "hf", name: "Hugging Face" }] as const
export type AccountId = (typeof ACCOUNTS)[number]["id"]
/** How an account stands: not asked yet, connected, not connected, or not usable on this computer (with what is missing). */
export type AccountState = { state: "checking" } | { state: "connected" } | { state: "not connected" } | { state: "unavailable"; why: string }

/** A row's words for it. */
export const accountSaid = (a: AccountState | undefined): string =>
  !a || a.state === "checking" ? "checking…" : a.state === "connected" ? "● connected" : a.state === "not connected" ? "○ not connected" : `○ ${a.why || "cannot be used on this computer"}`

/** How the accounts stand, asked once as the view opens: the answer is whether credentials are on this computer, and nothing is sent anywhere for it. */
export function useAccounts(app: Pick<App, "compute" | "workspace">, ids: readonly AccountId[] = ACCOUNTS.map(a => a.id)): Partial<Record<AccountId, AccountState>> {
  const [states, setStates] = useState<Partial<Record<AccountId, AccountState>>>({})
  useEffect(() => {
    const compute = app.compute
    if (!compute) return
    let gone = false
    for (const id of ids) {
      void compute.discover(app.workspace.tab.cwd, id).then(([r]) => {
        if (gone || !r) return
        const state: AccountState = r.status === "available" ? { state: "connected" } : r.status === "connect" ? { state: "not connected" } : { state: "unavailable", why: (r.message ?? "").replace(/\.$/, "") }
        setStates(had => ({ ...had, [id]: state }))
      }).catch(() => { /* said as still checking: the Compute pane says what went wrong */ })
    }
    return () => { gone = true }
  }, [app.compute])
  return states
}

/** Open the sign-in of an account in a pane of its own: the person answers it there. */
export function connectAccount(app: Pick<App, "workspace" | "did">, id: AccountId) {
  const launcher = join(import.meta.dir, "../../bin/roguescientist")
  app.did(app.workspace.openReadable({ type: "terminal", termId: uid("term"), argv: [launcher, "research", id, "connect"] }, { w: 60, h: 14 }))
}
