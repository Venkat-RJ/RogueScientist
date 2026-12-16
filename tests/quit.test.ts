/**
 * What a quit is asked about of the jobs: which of them are this window's, and how they are said. Seven jobs of a
 * window that was quit ran on for 14 minutes on about two cores each while another run was at work on the same
 * computer, and nothing had said so at the quit (a live run, 2026-12-16).
 */
import { describe, expect, test } from "bun:test"
import { jobsAtQuit, jobsLeftSaid, jobsQuitSaid, jobsStoppedSaid, ownedHere } from "../src/ui/kit/quit"

describe("the jobs a quit is asked about", () => {
  const job = (id: string, status: string, sessionId?: string, provider = "local") => ({ id, status, provider, ...(sessionId ? { sessionId } : {}) })
  test("those still at work that a conversation open in this window, or one below it, started", () => {
    // lead is open here; path is a sub agent of it that is no longer open; other is run by another window; lone has no conversation at all
    const parents: Record<string, string | undefined> = { lead: undefined, path: "lead", deep: "path", other: undefined, theirs: "other" }
    const mine = ownedHere({ openHere: id => id === "lead", store: { session: (id: string) => (id in parents ? { parentId: parents[id] } : undefined) } })
    expect(["lead", "path", "deep", "other", "theirs", "nobody"].map(mine)).toEqual([true, true, true, false, false, false])
    const jobs = [job("a", "running", "lead"), job("b", "queued", "deep"), job("c", "completed", "lead"), job("d", "running", "theirs"), job("e", "running"), job("f", "cancelled", "path")]
    expect(jobsAtQuit(jobs, mine).map(j => j.id)).toEqual(["a", "b"])
    // a chain that goes round ends
    const round = ownedHere({ openHere: () => false, store: { session: (id: string) => ({ parentId: id === "x" ? "y" : "x" }) } })
    expect(round("x")).toBe(false)
  })
  test("said by how many and where they run, with what the quit can do", () => {
    expect(jobsQuitSaid([])).toBe("")
    expect(jobsQuitSaid([job("a", "running", "s")])).toMatch(/^1 job started from here is still running on this (Mac|computer)\. Quit can stop it, or let it go on without the window\.$/)
    expect(jobsQuitSaid([job("a", "running", "s"), job("b", "running", "s"), job("c", "queued", "s", "kaggle")]))
      .toMatch(/^3 jobs started from here are still running: 2 on this (Mac|computer), 1 on Kaggle\. Quit can stop them, or let them go on without the window\.$/)
    expect(jobsQuitSaid([job("a", "running", "s", "hf"), job("b", "running", "s", "hf")])).toBe("2 jobs started from here are still running on Hugging Face. Quit can stop them, or let them go on without the window.")
  })
  test("and said on the way out: how many were stopped, how many had not confirmed it, how many go on and how to end them", () => {
    expect(jobsStoppedSaid(0, 0)).toBe("")
    expect(jobsStoppedSaid(1, 0)).toBe("1 job was stopped.")
    expect(jobsStoppedSaid(7, 0)).toBe("7 jobs were stopped.")
    expect(jobsStoppedSaid(5, 2)).toBe("5 jobs were stopped. 2 more were asked to stop and had not confirmed it yet: roguescientist compute jobs says how they stand.")
    expect(jobsStoppedSaid(0, 1)).toBe("1 job was asked to stop and had not confirmed it yet: roguescientist compute jobs says how it stands.")
    expect(jobsLeftSaid(0)).toBe("")
    expect(jobsLeftSaid(1)).toBe("1 job goes on without the window: roguescientist compute jobs lists it, and roguescientist compute stop ID ends it.")
    expect(jobsLeftSaid(7)).toBe("7 jobs go on without the window: roguescientist compute jobs lists them, and roguescientist compute stop ID ends one.")
  })
})
