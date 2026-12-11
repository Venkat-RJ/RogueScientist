import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { createHash } from "node:crypto"
import { scoreForRun } from "../src/research/score-goal"
import { ComputeService } from "../src/compute/service"
import { evidence, verifyRun } from "../src/research/evidence"
import { dispatchFromWorkspace, prepareRelease, sendApproved } from "../src/research/releases"
import { APPROVAL, preparedAt, releaseDir, releaseFacts, releases, requestRow, scoreSaid, scoreStep } from "../src/research/release-state"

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
  const r = await prepareRelease("kaggle","titanic",job.id,"submission.csv",undefined,root)
  const copy = join(root, "data", "sample.csv")
  mkdirSync(join(root, "data"))
  writeFileSync(copy, sample)
  for (const path of ["data/sample.csv", copy]) {
    const draft = await prepareRelease("kaggle","titanic",job.id,"submission.csv",undefined,root,path)
    expect(draft.validation).toMatchObject({sample:"sample_submission.csv",rows:1})
    expect(draft.status).toBe("pending")
  }
  writeFileSync(copy, csv)
  await expect(prepareRelease("kaggle","titanic",job.id,"submission.csv",undefined,root,copy)).rejects.toThrow("reference CSV")
  let calls = 0
  const fakeSend = async () => { calls++; return {ref:123} }
  expect(releases(root)[0]?.status).toBe("pending")
  expect(calls).toBe(0)
  await expect(dispatchFromWorkspace("unused")).rejects.toThrow("approve")
  writeFileSync(join(job.outputDir,"submission.csv"),"changed")
  expect(readFileSync(join(releaseDir(r.id),"payload","submission.csv"),"utf8")).toBe(csv)
  await expect(sendApproved({...r,destination:"other"}, fakeSend)).rejects.toThrow("changed")
  const results = await Promise.allSettled([sendApproved(r,fakeSend),sendApproved(r,fakeSend)])
  expect(results.filter(v => v.status === "fulfilled")).toHaveLength(1)
  expect(calls).toBe(1)
  expect((await evidence(job.id)).releases.find(release => release.id === r.id)).toMatchObject({remote:{ref:123},status:"sent"})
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
  expect(step.ask).toEqual([]); expect(step.say).toEqual([{ id: r.id, text: `Kaggle has scored the submission the person sent to titanic (request ${r.id.slice(-6)}, submission.csv of the job "train"): public 0.91424, private 0.91523. These are scores Kaggle gave that file, not local scores.` }])
  told.add(r.id); expect(scoreStep(root, said)).toEqual({ say: [], ask: [] })
  // a competition still open shows no private score, and a file Kaggle could not score is said as that
  const sent = releases(root).find(x => x.id === r.id)!
  expect(scoreSaid(sent, { status: "SubmissionStatus.COMPLETE", publicScore: "0.5", privateScore: "" })).toContain("public 0.5. Kaggle shows no private score of it yet.")
  expect(scoreSaid(sent, { status: "ERROR" })).toBe(`Kaggle has not scored the submission the person sent to titanic (request ${r.id.slice(-6)}, submission.csv): it says "ERROR".`)
  expect(scoreSaid(sent, { status: "PENDING" })).toBeUndefined(); expect(scoreSaid(sent, null)).toBeUndefined()
  expect(APPROVAL).toContain("Research library"); expect(APPROVAL).toContain("not in the Inbox")
})
