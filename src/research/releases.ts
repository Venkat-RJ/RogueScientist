import { copyFileSync, mkdirSync, realpathSync, rmSync, statSync } from "node:fs"
import { randomUUID } from "node:crypto"
import { basename, join } from "node:path"
import { homedir } from "node:os"
import { ComputeService } from "../compute/service"
import { fileDigest } from "../compute/input-manifest"
import { atomically, childPath, entries, readState, writeState } from "../compute/state"
import { evidence } from "./evidence"

import { releaseDir as dir, releaseRecord as record, releaseRoot as root, type Release } from "./release-state"

export async function prepareRelease(kind: string, destination: string, jobId: string, artifact: string, remotePath?: string, project = process.cwd(), sample?: string, note?: string, /** The noise of the measure of the project's score file now, where it says one (Release.noise). */ noise?: number) {
  if (kind !== "kaggle" && kind !== "model" && kind !== "dataset") throw new Error("Choose kaggle, model or dataset.")
  if (!(kind === "kaggle" ? /^[a-z\d][a-z\d_-]*$/i : /^[\w.-]+\/[\w.-]+$/).test(destination)) throw new Error("Invalid destination.")
  const proof = await evidence(jobId)
  if (proof.job.status !== "completed" || proof.job.project !== realpathSync(project)) throw new Error("Choose a completed job in this project.")
  if ("stale" in proof && proof.stale) throw new Error("Verified artifacts changed. Verify the current bytes before preparing a release.")
  const file = new ComputeService().artifacts(jobId).find(f => f.path === artifact)
  if (!file) throw new Error("Choose a file listed by compute artifacts.")
  if (kind === "kaggle" && remotePath) throw new Error("Kaggle uses the artifact filename.")
  const path = childPath(remotePath ?? basename(artifact))
  let visibility = "competition submission", parent: string | undefined
  if (kind !== "kaggle") {
    const result = await runHelper(["inspect", kind, destination])
    if (typeof result.private !== "boolean") throw new Error("Could not verify repository visibility.")
    visibility = result.private ? "private" : "public"
    parent = result.revision
    if (!parent) throw new Error("Could not verify the current target revision.")
  }
  const id = "release-" + randomUUID()
  const payloadDir = join(dir(id), "payload")
  mkdirSync(payloadDir, { recursive: true, mode: 0o700 })
  try {
    const payload = join(payloadDir, basename(artifact))
    copyFileSync(file.absolutePath, payload)
    const sha256 = await fileDigest(payload)
    if (sha256 !== proof.artifacts[artifact]) throw new Error("Artifact changed during preparation.")
    const verifiedHash = proof.verification?.evidence[artifact]
    if (verifiedHash && sha256 !== verifiedHash) throw new Error("The artifact changed since verification. Verify the current bytes before preparing a release.")
    let validation: Release["validation"]
    if (kind === "kaggle") {
      if (!artifact.toLowerCase().endsWith(".csv")) throw new Error("This version supports CSV competition submissions.")
      const proc = Bun.spawn([Bun.which("uv") ?? join(homedir(), ".local/bin/uv"), "run", "--no-project", "--no-config", "--python", ">=3.11", "python", "-I",
        join(import.meta.dir,"validate_csv.py"), proof.job.project, destination, payload, ...(sample ? [sample] : [])],
        { stdin:"ignore", stdout:"pipe", stderr:"pipe" })
      const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
      if (code) throw new Error(err.trim() || "Could not validate the competition CSV.")
      validation = JSON.parse(out)
    }
    const request: Release = { id, project: proof.job.project, jobId, kind, destination, artifact, remotePath: path,
      visibility, parent, validation, sha256, bytes: statSync(payload).size, status: "pending",
      ...(note?.trim() ? { note: note.replace(/\s+/g, " ").trim().slice(0, 160) } : {}),
      ...(typeof noise === "number" && Number.isFinite(noise) && noise >= 0 ? { noise } : {}) }
    writeState(join(dir(id), "evidence.json"), proof)
    // One request waits for a destination, the newest: those that waited for it are withdrawn in the same step
    // that writes this one, so that no moment holds two and none is lost where the writing fails.
    return atomically(root(), () => {
      const older = entries(root()).flatMap(x => readState<Release>(record(x)) ?? []).filter(r =>
        r.id !== id && r.status === "pending" && r.project === request.project && r.kind === kind && r.destination === destination && r.remotePath === path)
      for (const r of older) writeState(record(r.id), { ...r, status: "withdrawn", replacedBy: id })
      if (older.length) request.replaces = older.length
      writeState(record(id), request)
      return request
    })
  } catch (error) { rmSync(dir(id), { recursive: true, force: true }); throw error }
}

async function runHelper(args: string[], interactive = false) {
  const uv = Bun.which("uv") ?? join(homedir(), ".local/bin/uv")
  const proc = Bun.spawn([uv, "run", "--no-project", "--no-config", "--script", join(import.meta.dir,"release.py"), ...args],
    { stdin: interactive ? "inherit" : "ignore", stdout: "pipe", stderr: "pipe" })
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  if (code) throw new Error(err.trim().slice(-700) || "Provider request failed.")
  return JSON.parse(out)
}

// Only the interactive workspace imports this transport. Tests must inject a local transport.
export async function dispatchFromWorkspace(path: string) {
  if (!process.stdin.isTTY || process.env.NODE_ENV === "test") throw new Error("Open Laboratory to approve this request.")
  return runHelper(["send", path], true)
}

// Called by the workspace confirmation. A crash after dispatch leaves the request locked.
export async function sendApproved(reviewed: Release, dispatch: (recordPath: string) => Promise<Record<string, unknown>>) {
  const req = atomically(root(), () => {
    const current = readState<Release>(record(reviewed.id))
    if (!current || current.status !== "pending" || JSON.stringify(current) !== JSON.stringify(reviewed)) throw new Error("Request changed. Review it again.")
    if (current.kind === "kaggle" && !current.validation) throw new Error("Prepare this request again to validate the CSV against the official sample.")
    current.status = "sending"
    writeState(record(current.id), current)
    return current
  })
  try {
    req.remote = await dispatch(record(req.id))
    req.status = "sent"
    req.sentAt = Date.now()
  } catch (error) {
    req.status = "unknown"
    req.error = String(error)
    throw error
  } finally { writeState(record(req.id), req) }
}

export function withdrawRelease(id: string, project: string) {
  return atomically(root(), () => {
    const req = readState<Release>(record(id))
    if (!req || req.project !== realpathSync(project) || req.status !== "pending") throw new Error("Choose a pending request in this project.")
    req.status = "withdrawn"
    writeState(record(id),req)
    return req
  })
}

export async function refreshScores(id: string) {
  const req = readState<Release>(record(id))
  if (!req || req.kind !== "kaggle" || req.status !== "sent" || !req.remote?.ref) throw new Error("Choose a confirmed Kaggle submission.")
  const scores = await runHelper(["scores", String(req.remote.ref)])
  writeState(join(dir(id), "scores.json"), scores)
  return scores
}
