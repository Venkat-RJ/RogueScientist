import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { createHash } from "node:crypto"
import { scoreForRun } from "../src/research/score-goal"
import { ComputeService } from "../src/compute/service"
import { AMBIGUOUS_CHECK, evidence, verifyRun } from "../src/research/evidence"
import { dispatchFromWorkspace, prepareRelease, sendApproved } from "../src/research/releases"
import { APPROVAL, approvalSaid, preparedAt, releaseDir, releaseFacts, releaseRecord, releases, gapSaid, requestFacts, requestRow, scoreSaid, scoreStep, shownOf, type Release } from "../src/research/release-state"
import { readState, writeState } from "../src/compute/state"

let root: string
const priorHome = process.env.ROGUESCIENTIST_HOME
beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "roguescientist-release-")))
  process.env.ROGUESCIENTIST_HOME = join(root, "home")

})
afterEach(() => {
  if (priorHome !== undefined) process.env.ROGUESCIENTIST_HOME = priorHome
  else delete process.env.ROGUESCIENTIST_HOME
  rmSync(root, { recursive: true, force: true })
})
async function run(name: string, inputs: string[], code: string, outputs: string[] = []) {
  const svc = new ComputeService()
  const job = await svc.submit({ name, runtimeId:"local", project:root, inputs, outputs, argv:[process.execPath,"-e",code] })
  const end = Date.now() + 4500
  while (Date.now() < end && ["running","queued"].includes(svc.job(job.id).status)) await Bun.sleep(25)
  expect(svc.job(job.id).status).toBe("completed")
  return job
}
test("verified scores require separate jobs and matching artifact bytes", async () => {
  writeFileSync(join(root,"input.txt"), "input")
  const subject = await run("train", ["input.txt"], 'await Bun.write("predictions.csv","1,1")', ["predictions.csv"])
  const metric = JSON.stringify({subjectJob:subject.id,scoreKind:"verified_local",score:1})
  const code = 'await Bun.write(process.env.ROGUESCIENTIST_METRICS_FILE,' + JSON.stringify(metric) + ')'
  const unrelated = await run("unrelated",["input.txt"],code)
  await expect(verifyRun(subject.id, unrelated.id)).rejects.toThrow("No subject artifact")
  const verifier = await run("verify",[".roguescientist-compute/"+subject.id+"/predictions.csv"],code)
  expect(await verifyRun(subject.id,verifier.id)).toMatchObject({verifier:verifier.id,score:1})
  expect((await evidence(subject.id)).inputs?.["input.txt"]).toHaveLength(64)
  const observed = new Set([subject.id, verifier.id])
  expect(await scoreForRun(root, subject.createdAt, observed)).toMatchObject({ score: 1, verifier: verifier.id })
  expect(await scoreForRun(root, subject.createdAt + 1, observed)).toBeUndefined()
  expect(await scoreForRun(root, subject.createdAt, new Set([subject.id]))).toBeUndefined()
  writeFileSync(join(subject.outputDir, "predictions.csv"), "changed")
  expect(await scoreForRun(root, subject.createdAt, observed)).toBeUndefined()
  await expect(prepareRelease("kaggle", "titanic", subject.id, "predictions.csv", undefined, root)).rejects.toThrow("Verified artifacts changed")
})
test("a request shows the score of its own bytes: a check of another file of the job is no score of it", async () => {
  // One job wrote two files of opposite predictions. A check staged only the first and gave it 1. The request for
  // the second showed 1 as its score, where the same check would have given it 0 (an outside review, 2026-12-15).
  const revision = "a".repeat(64), sample = "id,label\n1,0\n", download = join(root, ".roguescientist-research", "kaggle", "fixture")
  mkdirSync(join(download, revision), { recursive: true })
  writeFileSync(join(download, "latest.json"), JSON.stringify(revision)); writeFileSync(join(download, revision, "sample_submission.csv"), sample)
  writeFileSync(join(download, revision, "manifest.json"), JSON.stringify({ competition: "fixture", archiveSha256: revision, files: [{ path: "sample_submission.csv", sha256: createHash("sha256").update(sample).digest("hex") }] }))
  const two = await run("two predictions", [], 'const d=process.env.ROGUESCIENTIST_ARTIFACT_DIR; await Bun.write(d+"/a.csv","id,label\\n1,1\\n"); await Bun.write(d+"/b.csv","id,label\\n1,0\\n"); await Bun.write(d+"/a-again.csv","id,label\\n1,1\\n")')
  const staged = ".roguescientist-compute/" + two.id + "/a.csv"
  const check = await run("check a", [staged], 'await Bun.write(process.env.ROGUESCIENTIST_METRICS_FILE,' + JSON.stringify(JSON.stringify({ subjectJob: two.id, scoreKind: "verified_local", score: 1 })) + ')')
  // the check is of the bytes it was given: the first file, and the same bytes under another name
  expect(Object.keys((await verifyRun(two.id, check.id)).evidence).sort()).toEqual(["a-again.csv", "a.csv"])
  const a = await prepareRelease("kaggle", "fixture", two.id, "a.csv", undefined, root, undefined, undefined, 0.004)
  expect(requestFacts(a)).toMatchObject({ score: 1, scoreOf: "check" }); expect(a.noise).toBe(0.004)
  const again = await prepareRelease("kaggle", "fixture", two.id, "a-again.csv", undefined, root)
  expect(requestFacts(again)).toMatchObject({ score: 1, scoreOf: "check" }); expect(again.noise).toBeUndefined()
  // the other file was checked by nobody, and the job wrote no score of its own: no score is shown for it
  const b = await prepareRelease("kaggle", "fixture", two.id, "b.csv", undefined, root)
  expect(b.sha256).not.toBe(a.sha256); expect(requestFacts(b).score).toBeUndefined(); expect(requestFacts(b).scoreOf).toBeUndefined()
  // sent and scored by the provider: what is news for the one that leads holds no score here for it, so no gap is said
  writeState(releaseRecord(b.id), { ...readState<Release>(releaseRecord(b.id))!, status: "sent", sentAt: Date.now(), remote: { ref: 7 } })
  writeFileSync(join(releaseDir(b.id), "scores.json"), JSON.stringify({ status: "COMPLETE", publicScore: "0.75" }))
  writeState(releaseRecord(a.id), { ...readState<Release>(releaseRecord(a.id))!, status: "sent", sentAt: Date.now(), remote: { ref: 8 } })
  writeFileSync(join(releaseDir(a.id), "scores.json"), JSON.stringify({ status: "COMPLETE", publicScore: "0.75" }))
  const news = scoreStep(root, () => false).say
  expect(news.find(x => x.id === b.id)).toMatchObject({ given: 0.75 }); expect(news.find(x => x.id === b.id)!.here).toBeUndefined()
  // the checked file's news holds its own score, what that is a score of, and the noise kept when it was prepared
  expect(news.find(x => x.id === a.id)).toMatchObject({ given: 0.75, here: 1, hereOf: "check", noise: 0.004 })
  // a job that wrote a score of its own and one file: the number is the job's, and is given as that
  const own = await run("train", [], 'await Bun.write(process.env.ROGUESCIENTIST_ARTIFACT_DIR+"/c.csv","id,label\\n1,0\\n"); await Bun.write(process.env.ROGUESCIENTIST_METRICS_FILE, JSON.stringify({score:0.8492}))')
  expect(requestFacts(await prepareRelease("kaggle", "fixture", own.id, "c.csv", undefined, root))).toMatchObject({ score: 0.8492, scoreOf: "job" })
})
test("a check that staged several files that differ is of the one its metric names, and of none where it names none: no checked score reaches a file that was only staged", async () => {
  // One job wrote a.csv and b.csv, of opposite predictions. A check staged both, read a.csv and gave 1. Every staged
  // file was taken as checked, and the request for b.csv showed 1 as its checked score, where the same calculation
  // on b.csv gives 0 (a review, 2026-12-16).
  const revision = "a".repeat(64), sample = "id,label\n1,0\n", download = join(root, ".roguescientist-research", "kaggle", "fixture")
  mkdirSync(join(download, revision), { recursive: true })
  writeFileSync(join(download, "latest.json"), JSON.stringify(revision)); writeFileSync(join(download, revision, "sample_submission.csv"), sample)
  writeFileSync(join(download, revision, "manifest.json"), JSON.stringify({ competition: "fixture", archiveSha256: revision, files: [{ path: "sample_submission.csv", sha256: createHash("sha256").update(sample).digest("hex") }] }))
  const two = await run("two predictions", [], 'const d=process.env.ROGUESCIENTIST_ARTIFACT_DIR; await Bun.write(d+"/a.csv","id,label\\n1,1\\n"); await Bun.write(d+"/b.csv","id,label\\n1,0\\n"); await Bun.write(d+"/a-again.csv","id,label\\n1,1\\n")')
  const dir = ".roguescientist-compute/" + two.id + "/", jobs = join(new ComputeService().root, "jobs")
  const metric = (more: Record<string, unknown> = {}) => 'await Bun.write(process.env.ROGUESCIENTIST_METRICS_FILE,' + JSON.stringify(JSON.stringify({ subjectJob: two.id, scoreKind: "verified_local", score: 1, ...more })) + ')'
  const draft = async (file: string) => requestFacts(await prepareRelease("kaggle", "fixture", two.id, file, undefined, root))
  // both staged and neither named: refused in so many words, kept as refused, and nothing is attached to the job
  const both = await run("a and b staged", [dir + "a.csv", dir + "b.csv"], metric())
  await expect(verifyRun(two.id, both.id)).rejects.toThrow(AMBIGUOUS_CHECK + ' The bytes the checker staged are those of 3 files of the subject (a-again.csv, a.csv, b.csv), which hold 2 different contents, and its metric names none of them. Stage the one file that was checked, or name it in the metric as "subjectFile".')
  expect(readState<{ status: string; reason: string }>(join(jobs, both.id, "check-result.json"))).toMatchObject({ subject: two.id, status: "rejected", reason: expect.stringContaining(AMBIGUOUS_CHECK) })
  expect((await evidence(two.id)).verification).toBeNull()
  for (const file of ["a.csv", "b.csv"]) { const f = await draft(file); expect(f.scoreOf).toBeUndefined(); expect(f.score).toBeUndefined() }
  // a file it names and did not stage is no file it checked
  const wrong = await run("names c", [dir + "a.csv", dir + "b.csv"], metric({ subjectFile: "c.csv" }))
  await expect(verifyRun(two.id, wrong.id)).rejects.toThrow(AMBIGUOUS_CHECK + ' The checker\'s metric names "c.csv" as the file it checked, and that is none of the subject\'s files it staged (a-again.csv, a.csv, b.csv).')
  expect((await evidence(two.id)).verification).toBeNull()
  // the file it names, among those staged, is the one checked, with the same bytes under another name
  const named = await run("names a", [dir + "a.csv", dir + "b.csv", dir + "a-again.csv"], metric({ subjectFile: "a.csv" }))
  expect(Object.keys((await verifyRun(two.id, named.id)).evidence).sort()).toEqual(["a-again.csv", "a.csv"])
  expect(await draft("a.csv")).toMatchObject({ score: 1, scoreOf: "check" }); expect(await draft("a-again.csv")).toMatchObject({ score: 1, scoreOf: "check" })
  const b = await draft("b.csv")
  expect(b.scoreOf).toBeUndefined(); expect(b.score).toBeUndefined()
  // a check kept from before, with both files that differ: it says of neither that it was the one checked
  const sums = (await evidence(two.id)).artifacts
  writeState(join(jobs, two.id, "verification.json"), { verifier: named.id, score: 1, evidence: { "a.csv": sums["a.csv"], "b.csv": sums["b.csv"] } })
  for (const file of ["a.csv", "b.csv"]) { const f = await draft(file); expect(f.scoreOf).toBeUndefined(); expect(f.score).toBeUndefined() }
}, 30_000)
test("approval binds immutable file bytes, one destination and one provider receipt", async () => {
  const revision = "a".repeat(64)
  const download = join(root,".roguescientist-research","kaggle","titanic")
  mkdirSync(join(download,revision),{recursive:true})
  const sample = "id,label\n1,0\n"
  const csv = "id,label\n1,1\n"
  writeFileSync(join(download,"latest.json"),JSON.stringify(revision))
  writeFileSync(join(download,revision,"sample_submission.csv"),sample)
  writeFileSync(join(download,revision,"manifest.json"),JSON.stringify({competition:"titanic",archiveSha256:revision,
    files:[{path:"sample_submission.csv",sha256:createHash("sha256").update(sample).digest("hex")}]}))
  const job = await run("train",[], 'await Bun.write(process.env.ROGUESCIENTIST_ARTIFACT_DIR+"/submission.csv","predictions")')
  await expect(prepareRelease("kaggle","titanic",job.id,"submission.csv",undefined,root)).rejects.toThrow("columns")
  writeFileSync(join(job.outputDir,"submission.csv"),csv)
  let r = await prepareRelease("kaggle","titanic",job.id,"submission.csv",undefined,root)
  const first = r
  expect(r.replaces).toBeUndefined(); expect(approvalSaid(r)).toStartWith(APPROVAL); expect(approvalSaid({ note: "a file" })).toBe(APPROVAL)
  const copy = join(root, "data", "sample.csv")
  mkdirSync(join(root, "data"))
  writeFileSync(copy, sample)
  for (const path of ["data/sample.csv", copy]) {
    const draft = await prepareRelease("kaggle","titanic",job.id,"submission.csv",undefined,root,path,"  the first\n try ")
    expect(draft.validation).toMatchObject({sample:"sample_submission.csv",rows:1})
    expect(draft.status).toBe("pending")
    // one request waits for a destination, the newest: it takes the place of the one that waited, and says so
    expect(draft.replaces).toBe(1); expect(readState<Release>(releaseRecord(r.id))).toMatchObject({ status: "withdrawn", replacedBy: draft.id })
    expect(releases(root).filter(x => x.status === "pending").map(x => x.id)).toEqual([draft.id])
    expect(approvalSaid(draft)).toEndWith(" One request waits for a destination, the newest: this one took the place of the request that waited before it, and that one is withdrawn.")
    r = draft
  }
  // a file of another name for the same competition takes the place of the one that waited, as the agent is told
  writeFileSync(join(job.outputDir, "other.csv"), csv)
  const other = await prepareRelease("kaggle","titanic",job.id,"other.csv",undefined,root)
  expect(other.replaces).toBe(1); expect(readState<Release>(releaseRecord(r.id))).toMatchObject({ status: "withdrawn", replacedBy: other.id })
  expect(releases(root).filter(x => x.status === "pending").map(x => x.id)).toEqual([other.id])
  r = await prepareRelease("kaggle","titanic",job.id,"submission.csv",undefined,root,copy,"  the first\n try ")
  // what the card of a request reads: the line the agent gave, the rows of the file, the job, and that one waits
  expect(requestFacts(r)).toMatchObject({ job: "train", note: "the first try", rows: 1 }); expect(requestFacts(r).score).toBeUndefined(); expect(requestFacts(r).given).toBeUndefined()
  expect(shownOf(root).map(x => [x.r.id, x.r.status])).toEqual([[r.id, "pending"]]); expect(approvalSaid(first)).toContain('say that line with --note "..."'); expect(approvalSaid(r)).not.toContain("--note")
  // a request that was replaced can no longer be sent
  await expect(sendApproved(first, async () => ({}))).rejects.toThrow("changed")
  writeFileSync(copy, csv)
  await expect(prepareRelease("kaggle","titanic",job.id,"submission.csv",undefined,root,copy)).rejects.toThrow("reference CSV")
  let calls = 0
  const fakeSend = async () => { calls++; return {ref:123} }
  expect(releases(root).find(x => x.id === r.id)?.status).toBe("pending")
  expect(calls).toBe(0)
  await expect(dispatchFromWorkspace("unused")).rejects.toThrow("approve")
  writeFileSync(join(job.outputDir,"submission.csv"),"changed")
  expect(readFileSync(join(releaseDir(r.id),"payload","submission.csv"),"utf8")).toBe(csv)
  await expect(sendApproved({...r,destination:"other"}, fakeSend)).rejects.toThrow("changed")
  const results = await Promise.allSettled([sendApproved(r,fakeSend),sendApproved(r,fakeSend)])
  expect(results.filter(v => v.status === "fulfilled")).toHaveLength(1)
  expect(calls).toBe(1)
  expect((await evidence(job.id)).releases.find(release => release.id === r.id)).toMatchObject({remote:{ref:123},status:"sent"})
  // once it is sent nothing waits, and the card reads when it was sent
  expect(shownOf(root).map(x => [x.r.id, x.r.status])).toEqual([[r.id, "sent"]]); expect(shownOf(root)[0]!.at).toBeGreaterThan(Date.now() - 60_000); expect(requestFacts(releases(root).find(x => x.id === r.id)!).sentAt).toBeGreaterThan(Date.now() - 60_000)
  // a request is told from the others by the job its file came from and when it was prepared
  expect(releaseFacts(r.id)).toMatchObject({ job: "train" }); expect(releaseFacts(r.id).at).toBeGreaterThan(Date.now() - 60_000)
  expect(requestRow(r.id)).toMatch(new RegExp(`^train · prepared \\d\\d:\\d\\d · ${r.id.slice(-6)}$`))
  expect(preparedAt(Date.UTC(2026, 11, 10, 12), Date.UTC(2026, 11, 11, 12))).toMatch(/^1\d Dec \d\d:\d\d$/)
  // the score of what the person sent: asked of the provider until it is final, then said once to the one that leads
  const told = new Set<string>(), said = (id: string) => told.has(id)
  expect(scoreStep(root, said)).toEqual({ say: [], ask: [r.id] })
  writeFileSync(join(releaseDir(r.id), "scores.json"), JSON.stringify({ ref: 123, status: "PENDING" }))
  expect(scoreStep(root, said)).toEqual({ say: [], ask: [r.id] })
  writeFileSync(join(releaseDir(r.id), "scores.json"), JSON.stringify({ ref: 123, status: "COMPLETE", publicScore: "0.91424", privateScore: "0.91523" }))
  const step = scoreStep(root, said)
  expect(step.ask).toEqual([]); expect(step.say).toEqual([{ id: r.id, text: `Kaggle has scored the submission the person sent to titanic (request ${r.id.slice(-6)}, submission.csv of the job "train"): public 0.91424, private 0.91523. These are scores Kaggle gave that file, not local scores.`, given: 0.91424 }])
  // How far that is from the score the file had here, with the noise of the measure here: a fact. On Kaggle Titanic
  // the agent's cross-validation said 0.8492 and Kaggle 0.79904 (2026-12-15).
  expect(gapSaid(0.79904, 0.8492, 0.004)).toBe("The file scored 0.8492 here when it was prepared: Kaggle's public score is 0.05016 below that, 13 times the noise of the measure here when the file was prepared (0.004).")
  expect(gapSaid(0.86, 0.85, 0.004)).toBe("The file scored 0.85 here when it was prepared: Kaggle's public score is 0.01 above that, 2.5 times the noise of the measure here when the file was prepared (0.004).")
  expect(gapSaid(0.85, 0.85)).toBe("The file scored 0.85 here when it was prepared, the same as Kaggle's public score.")
  expect(gapSaid(0.8, 0.85)).toBe("The file scored 0.85 here when it was prepared: Kaggle's public score is 0.05 below that.")
  // the last score of the job that made the file is the job's, and is said as that
  expect(gapSaid(0.79904, 0.8492, 0.004, "job")).toBe("The job that made the file wrote 0.8492 as its score here: Kaggle's public score is 0.05016 below that, 13 times the noise of the measure here when the file was prepared (0.004).")
  expect(gapSaid(0.85, 0.85, undefined, "job")).toBe("The job that made the file wrote 0.85 as its score here, the same as Kaggle's public score.")
  told.add(r.id); expect(scoreStep(root, said)).toEqual({ say: [], ask: [] })
  expect(requestFacts(releases(root).find(x => x.id === r.id)!).given).toEqual({ final: true, public: "0.91424", private: "0.91523" })
  // a competition still open shows no private score, and a file Kaggle could not score is said as that
  const sent = releases(root).find(x => x.id === r.id)!
  expect(scoreSaid(sent, { status: "SubmissionStatus.COMPLETE", publicScore: "0.5", privateScore: "" })).toContain("public 0.5. Kaggle shows no private score of it yet.")
  expect(scoreSaid(sent, { status: "ERROR" })).toBe(`Kaggle has not scored the submission the person sent to titanic (request ${r.id.slice(-6)}, submission.csv): it says "ERROR".`)
  expect(scoreSaid(sent, { status: "PENDING" })).toBeUndefined(); expect(scoreSaid(sent, null)).toBeUndefined()
  expect(APPROVAL).toContain('Inbox under "Needs you"'); expect(APPROVAL).not.toContain("Research library")
})
