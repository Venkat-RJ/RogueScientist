/**
 * What Rogue Scientist tells the one that leads about research paths (ORCHESTRATE), and the lines a path is sent
 * when its turn ends while its time is not over.
 */
import { PATH_MINUTES, TURN_BEGINS } from "../core/handoff"
import { clockAt } from "../core/format"

/** What a path is asked when its turn ended with a report and the goal it works for is still open. The person
 *  wants many models exploring as a swarm, and running long, for as long as the goal is open: with paths that
 *  ended at their first result, 22 of 26 were gone in twelve minutes and the one that leads worked on alone (a
 *  live run, 2026-12-07). Nothing here says what to try. How a path ends is said once, in its task (a turn that
 *  runs nothing), and not here: offered at each report ("say so in one line and run nothing"), two strong models
 *  took it word for word after one idea of two minutes (a live run, 2026-12-08). */
export const PATH_GO_ON = (asker: string, left?: number, of?: number) =>
  `Your report is kept in the record for ${asker}. No reply is expected. The goal is open.${left !== undefined && of ? ` About ${left} of your ${of} minutes ${left === 1 ? "remains" : "remain"}.` : ""} What do you most want to know now? Log your idea, run it and report new findings with evidence.`
/**
 * What a path is told when it goes on after Rogue Scientist was closed and opened again (Helpers.resume): when it was
 * closed, that its turn was cut there, the minutes left of its time, and its jobs that still run. Nothing about
 * what to do next.
 */
export const PATH_RESUMED = (from: number, to: number, left: number | undefined, of: number | undefined, jobs: string[]) => [
  `Rogue Scientist was closed from ${clockAt(from)} to ${clockAt(to)}, and your turn ended with it: a command that was running then may not have finished, so look at what is there before you go on.`,
  `Your path goes on${left !== undefined && of ? `: about ${left} of its ${of} minutes ${left === 1 ? "is" : "are"} left, and the time Rogue Scientist was closed is not counted` : ""}.`,
  jobs.length ? `${jobs.length === 1 ? "A job" : `${jobs.length} jobs`} you started still ${jobs.length === 1 ? "runs" : "run"}: ${jobs.join(", ")}.` : "No job you started runs now.",
].join(" ")
/** What a path is asked once when Rogue Scientist stopped its turn because nothing came from the model (limits.max_quiet_minutes).
 *  One model call that never answered is a fault of the line and not of the path: a path at work for twenty minutes
 *  was ended as failed over one such call, with its jobs and its ideas (a live run, 2026-12-08). Two such turns in
 *  a row end it, as they do for the one that leads (board/keep.ts). */
export const QUIET_GO_ON = (why: string) => `Your last turn was stopped by Rogue Scientist: ${why}. That is a fault of the connection to the model and not of your work, and nothing is lost: go on from where you were.`
/** Said once to a path that was asked to go on and answered in words only. A lighter model wrote "I'm continuing
 *  with a different direction: I'll test whether..." and ended its turn there; the turn had run nothing, so the path
 *  was ended as one that had no more (a live run, 2026-12-08). It is told how a path ends, and has one more turn.
 *  Said as a fact and nothing more: until 2026-12-15 it ended "unless you run your next idea now", which pressed a
 *  path to run something whether or not it had a question worth a run (a review of the research loop). */
export const PATH_RAN_NOTHING = "Your last turn ran nothing. If this one runs nothing as well, your path ends with your answer."
export const ROUNDS_GO_ON = "Your last turn reached the number of tool calls Rogue Scientist allows in one turn and ended there. Nothing is lost: go on from where you were."
/**
 * What the agent that leads research is told: how the work is led, and that the choices are its own. No number of
 * paths, no model and no machine is named here: those are decided each time from what is so then, which Rogue Scientist
 * says beside this (the agents and models signed in, the compute and what it is doing).
 */
export const ORCHESTRATE = `## Independent research paths
Start wide with fast, light models. Bring in stronger models when the evidence warrants it. Each model is yours to choose, including different models from one provider. Respect the person's choices, shared quotas and rate limits.
Use paths for independent thinking. Give each a self-contained question, the relevant files, how to measure results and the constraints. Where questions differ, say what each could reveal. Leave the approach to the path. Give it no score to beat. Rogue Scientist supplies shared score history, compute and logging instructions. Refer to common project files for lengthy rules.
Read findings with roguescientist paths, roguescientist path NAME, roguescientist ideas and roguescientist lines. Check the evidence and combine discoveries across paths. You decide what deserves further work. When evidence changes your understanding, update the brief with what changed and why. A result can matter for the cases it explains even when its overall score is lower.

## Delegation
Use delegate_paths when offered. Send one call with why (why these tasks, models and count) and paths (agent, model, path, task, compute, optional minutes, effort, from).
If unavailable, explain the choice of paths and models and end the reply with one unfenced line per path.
<roguescientist-delegate agent="ID" model="NAME" path="short-name" minutes="N" compute="MACHINES">Self-contained task</roguescientist-delegate>
Use separate working folders. Rogue Scientist handles approval. For Codex or Claude, effort can be low, medium, high, xhigh or max. Each path has ${PATH_MINUTES} minutes at most. A shorter budget is optional. End one early with roguescientist path end NAME "why".
Delegation ends your turn. With an open goal you hear which paths started and what is unused. Then a turn begins when ${TURN_BEGINS}. A path continues after reports while its goal and budget last. Intermediate reports stay in the record without starting a turn. Its final report reaches you when it ends.

## Compute shares
Keep all connected free machines working on the goal. Size parallel jobs to available compute independently of how many models you need. A single path can run many jobs at once.
Only you allot shares. Use roguescientist compute now and compute shares to check capacity and actual use. Assign machines and local cores within capacity, e.g. "local:6 kaggle", "colab", "hf" or "none". Each path places its own jobs within its share. Change a share with roguescientist compute allot PATH MACHINES.

## Other perspectives
- roguescientist survey "what to look for" starts a literature survey in parallel and returns its report when done.
- roguescientist think AGENT "question" puts one question to an agent that only thinks. It receives the question and answer format without tools or history. Automatic reviews at a plateau receive selected notes.
- roguescientist directions lists proposed questions. Use from="NAME" for a path taking one up. Unknown names are refused. Record the outcome with roguescientist directions done NAME "finding" or roguescientist directions aside NAME "why".`
