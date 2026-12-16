import { join } from "node:path"
import { prepareRelease, refreshScores, withdrawRelease } from "./releases"
import { approvalSaid, type Release } from "./release-state"
import { projectReceipts } from "./release-state"
import { evidence, experiments, verifyRun } from "./evidence"
import { homedir } from "node:os"

export const RESEARCH_HELP = `roguescientist research <provider> <action> [arguments]

  kaggle connect | search [query] [--joined] [--active] [--page N]
  kaggle inspect | files | download | notebooks | discussions | submissions | leaderboard COMPETITION
  kaggle notebook OWNER/NOTEBOOK[/VERSION]
  kaggle discussion COMPETITION TOPIC_ID
  kaggle download COMPETITION --refresh
  hf connect | account | cache | hardware
  hf search model|dataset QUERY
  hf inspect|card|estimate model|dataset REPO [--revision SHA]
  hf download model|dataset REPO FILE... [--revision SHA] [--stage]
  hf preview dataset REPO [--revision SHA] [--config CONFIG] [--split SPLIT] [--limit N] [--stream]

  prepare kaggle|model|dataset DESTINATION JOB_ID ARTIFACT [REMOTE_PATH | --sample SAMPLE_CSV] [--note "WORDS"]
                                      --note: what the file is, in one line for the person who is asked
                                      one request waits for a competition, or a file of a repository: it takes the place of an earlier one
  requests                            review local requests and receipts
  withdraw RELEASE_ID                 withdraw a pending local request
  scores RELEASE_ID                   refresh provider scores for a confirmed submission

  experiments                         compare the current project's local results
  evidence JOB_ID                     code and data hashes, argv, scores and artifact hashes
  verify JOB_ID VERIFICATION_JOB_ID    attach a separately computed score

Run in the project directory. Downloads return immutable snapshot paths and checksums.
Use roguescientist compute submit to run an experiment with the selected inputs.
`

/** The actions Rogue Scientist carries out itself, with no client of a provider. */
const OWN_ACTIONS = ["prepare", "requests", "scores", "withdraw", "experiments", "evidence", "verify"]

/** `noise`: the noise of the measure of this directory's score file now, read by what calls this (the score file is not read from here). */
export async function runResearchCli(args: string[], noise?: () => number | undefined): Promise<number> {
  if (!args.length || args[0] === "--help") { console.log(RESEARCH_HELP); return 0 }
  const [provider, ...tail] = args
  // Help asked of one of Rogue Scientist's own actions is help: `research verify --help` took "--help" for the id of
  // a job and answered "Invalid compute ID." (a live run, 2026-12-16). The words of a note and the name of a sample
  // are not read for it, and what Kaggle's and Hugging Face's own clients are asked stays theirs to answer.
  if (OWN_ACTIONS.includes(provider ?? "") && tail.some((a, i) => (a === "--help" || a === "-h") && tail[i - 1] !== "--note" && tail[i - 1] !== "--sample")) { console.log(RESEARCH_HELP); return 0 }
  try {
    if (["prepare","requests","scores","withdraw"].includes(provider ?? "")) {
      // the options of prepare may stand anywhere after the action: each is taken out with its value
      const take = (name: string) => { const i = provider === "prepare" ? tail.indexOf(name) : -1; return i < 0 ? undefined : tail.splice(i, 2)[1] }
      const sample = take("--sample"), note = take("--note")
      const value = provider === "prepare" ? await prepareRelease(tail[0] ?? "",tail[1] ?? "",tail[2] ?? "",tail[3] ?? "",tail[4], process.cwd(), sample, note, (() => { try { return noise?.() } catch { return undefined } })()) :
        provider === "withdraw" ? withdrawRelease(tail[0] ?? "", process.cwd()) :
        provider === "requests" ? projectReceipts(process.cwd()) : await refreshScores(tail[0] ?? "")
      console.log(JSON.stringify(provider === "prepare" ? { ...value, approval: approvalSaid(value as Release) } : value, null, 2))
      return 0
    }
    if (provider === "experiments" || provider === "evidence" || provider === "verify") {
      const value = provider === "experiments" ? experiments(process.cwd()) :
        provider === "evidence" ? await evidence(tail[0] ?? "") : await verifyRun(tail[0] ?? "", tail[1] ?? "")
      console.log(JSON.stringify(value, null, 2))
      return 0
    }
  } catch (error) { console.error(error instanceof Error ? error.message : String(error)); return 1 }
  if (provider !== "kaggle" && provider !== "hf") { console.error(RESEARCH_HELP); return 2 }
  const uv = Bun.which("uv") ?? Bun.which(join(homedir(), ".local/bin/uv"))
  if (!uv) { console.error("Install uv to run the official research provider clients."); return 1 }
  const preview = provider === "hf" && tail[0] === "preview"
  const script = join(import.meta.dir, preview ? "hf-preview.py" : provider + "_adapter.py")
  return await Bun.spawn([uv, "run", "--no-config", "--no-project", "--script", script, ...(preview ? tail.slice(1) : tail)], {
    stdin: "inherit", stdout: "inherit", stderr: "inherit",
  }).exited
}
