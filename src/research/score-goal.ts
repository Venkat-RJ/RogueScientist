import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ComputeService } from "../compute/service"
import { evidence, verifiedScores } from "./evidence"

/** Only a request to carry out a competition, not a question about one. */
export function requestsCompetitionRun(prompt: string) {
  return /(?:^|\n)\s*(?:(?:can|could|would) you\s+)?(?:please\s+)?(?:try to\s+)?(?:solve|enter|compete in|run)\b/i.test(prompt)
    && /https:\/\/(?:www\.)?kaggle\.com\/competitions\/[\w-]+/i.test(prompt)
}

export const experimentSkill = readFileSync(join(import.meta.dir, "skills/scored-experiment/SKILL.md"), "utf8").split("---\n").at(-1)!.trim()

export const scoreGoalInstructions = "The requested competition run needs a verified local score. Use Rogue Scientist Compute for the candidate and a separate checker. Stage the candidate artifact as a checker input. The checker writes a verified_local score naming subjectJob to ROGUESCIENTIST_METRICS_FILE. Attach the result with roguescientist research verify SUBJECT CHECKER. Only claim the scope that the checker actually measured. If execution is genuinely blocked, start your answer with 'Blocked:' and describe the attempted action and the concrete failure."

export async function scoreForRun(project: string, started: number, seen: Set<string>) {
  const service = new ComputeService()
  for (const job of service.listJobs(project)) {
    if (job.createdAt < started || job.status !== "completed" || !seen.has(job.id)) continue
    const receipt = verifiedScores(service, job).verification
    if (!receipt || !seen.has(receipt.verifier) || !Number.isFinite(receipt.score)) continue
    const proof = service.job(receipt.verifier)
    if (proof.id === job.id || proof.project !== job.project || proof.status !== "completed") continue
    const [subject, checker] = await Promise.all([evidence(job.id), evidence(proof.id)])
    const staged = new Set(Object.values(checker.inputs ?? {}))
    const files = Object.entries(receipt.evidence)
    if (files.length && files.every(([file, hash]) => subject.artifacts[file] === hash && staged.has(hash))
        && checker.localMetrics.some(m => m.subjectJob === job.id && m.scoreKind === "verified_local" && m.score === receipt.score)) {
      return { score: receipt.score, job: job.id, verifier: proof.id }
    }
  }
}
