# Research in Laboratory mode

How a distributed research run works in Rogue Scientist, from the first
sentence to verified results and submissions. For principles, see
[philosophy.md](philosophy.md). For machine setup, see [compute.md](compute.md).

## A run in six steps

1. Open a project, pick a lead model (`F3`), switch to Laboratory mode
   (`Ctrl+G` `o`), and state your objective and metric in one sentence.
2. **Structural order:** The lead writes a **brief** on the Board, measures a
   **baseline** in `roguescientist-score.jsonl`.
3. **Parallel research paths:** Once those two records exist, the lead
   launches independent sub agents across models (`delegate_paths`
   or `<roguescientist-delegate ... path="NAME">`). A **compute manager**,
   an agent of its own, starts with the first path and gives each path its
   machines.
4. **Independent exploration:** Each path announces ideas (`roguescientist ideas`),
   runs experiments (`roguescientist compute submit` / `batch`), waits at zero
   token cost (`wait_for_job`), and logs attempts (`roguescientist score add`).
5. **Synthesis and steering:** The lead wakes on actionable events (path end or
   failure, real gain, standstill), reads reports
   (`roguescientist paths`, `path NAME`, `lines`), combines findings, and
   launches further paths. It is told nothing about idle machines or models.
6. **Verification and delivery:** Independent checks verify artifacts before
   any external submission is staged for your explicit approval in the Inbox.

The Board draws the score file automatically. Run `roguescientist help blocks`
for optional tables, plots, images, layouts and other panel examples.

## Research paths

- **Curiosity and independence:** A path is given the problem, measure, and
  constraints rather than a single prescribed method, so different models bring
  genuinely different ideas.
- **One-hour budget:** Every path runs for up to 60 minutes (less if requested
  by the lead, or ended earlier via `roguescientist path end NAME "why"`).
  Within its hour, it continues after each report while the goal is open.
- **Survives restarts:** Closing Rogue Scientist pauses active paths; reopening
  with `ROGUESCIENTIST_STARTUP=restore` resumes each path with its remaining
  active minutes intact.
- **Quiet reporting:** Intermediate path reports stay in the record rather than
  waking the lead on every turn.
- **Sub agents of a path:** A path can spawn sub agents of its own inside its
  compute share (up to two levels below the person's conversation).

## Who decides where a job runs

Choose paths for independent questions or perspectives. A single path can
run several jobs in parallel with `roguescientist compute batch`. Agents with
`wait_for_job` can wait for multiple job IDs in one call. Other agents can use
`roguescientist compute wait ID [ID ...]`.

The lead decides what is studied and writes no machines into a task. It is
given no list of the machines and is told to start no compute job itself:
work that needs machines goes to a path. The
compute manager gives machines to work that is ready to run
(`src/collab/manager.ts`, `src/compute/share.ts`). It is one conversation of
the lead's agent, on that agent's model with the lowest list price.

- A path starts with no machine. When it has something ready to run it says
  what: `roguescientist compute ask "what runs, how many at the same time, for
  about how long"`. The command waits for the answer, which takes seconds.
- The manager answers with `roguescientist compute allot PATH MACHINES
  --minutes N`: machines for that piece of work and its length. When the time
  is over the machines are free again by themselves; a job that runs then
  goes on to its end, and the next piece of work is asked for.
- Its first turn holds the list of every machine: what each has, costs and
  suits, and for Kaggle that each job has a machine of 4 processor cores and
  at most 5 run on processors at once. A path given Kaggle is told the same
  with its answer.
- The manager's turns begin with an ask and with nothing else. It is there
  from the first path on and is not told when a path starts or ends. Each ask
  comes with how every path stands, including what each path's programs keep
  busy, measured from the process table (also programs of its own shell,
  which are no jobs) and, where any failed, how many of its jobs of the last
  hour failed on each machine and why the latest did. `allot` answers with
  how many cores of this computer stand given. `allot --say "..."` adds a
  word the path reads.
- A path at work hears at once, before its next step, when the manager
  changes what it holds without its ask, and when the time its machines were
  given for is over. A path can read `roguescientist compute shares` too.
- An ask the manager changes nothing for is answered too: the path reads that
  nothing changed. Of a path that asked again before its answer, the newest
  ask is told. Asks of a path that is no longer at work are closed, and
  `allot` gives no machine to a path that has ended.
- Asks and news go between the agents whatever the screen shows: a lead whose
  chat is in no pane is found by its paths at work.
- `tests/compute-flow.test.ts` checks this flow with no model: the app's own
  loop and command line run as in a live run, and what the manager and the
  paths are told is recorded and compared with what is expected. Each case is
  a fault a live run showed.
- A program of a path is found by the id in its environment, or, where macOS
  shows none (its own programs such as `sh` and `xargs`), by the nearest
  process above it that shows one.
- `roguescientist compute shares` shows what each path holds and until when,
  active jobs, idle time, and actual core use, plus unallocated cores and
  machines.
- Within what it holds, the path chooses which machine each job targets
  (`--runtime`). Jobs outside it are refused.
- Not limited by this: programs a path starts in its own shell. They are
  measured and shown, and a path given machines is told to run its work as
  jobs.
- The manager ends with the goal. Where it cannot be started, or its turn
  fails twice, the lead is told and allots shares itself. Outside the
  Laboratory there is no manager and the lead allots.

## The score, its measure and its noise

Every attempt is a JSON line in `roguescientist-score.jsonl`. Use
`roguescientist score add` for locked, validated appends with accurate
timestamps:

```sh
roguescientist score add --score 0.842 --baseline 0.842 --goal max --name val_auc --noise 0.002 --note "baseline"
roguescientist score add --score 0.851 --path lgb-v1 --note "target encoding"
roguescientist score add --retracts 2 --note "leaked validation fold"
```

- **Noise:** For sample-based metrics, `noise` is the threshold below which two
  scores cannot be reliably told apart (`0` only for exact, non-sampled
  measures). Gains inside the noise are not counted as real gains.
- **Retractions:** Never edit or delete earlier rows. Append `--retracts N` to
  exclude row `N` from the best score while keeping the record honest.
- **Outside results:** External baselines or public files held in the project
  must carry `--origin outside --source "..."` so they stay clearly labelled
  apart from own work. A checked file can lead the Board. Only work made here
  can reach a stopping target. A reported number without the file uses
  `--origin reference --source "..."` and is excluded from the best score.

Use `roguescientist goal --as SESSION` to select a lead or one of its paths.
Use `--cwd DIR` to look for a study in that directory or a parent directory.
An agent's own command says the goal of its lead, and where its lead keeps
none, the goal of the work in its directory; with `--as` it says only that
session's.

## When the best score stands still

Rogue Scientist tracks standstills using the run's own record: time since the
last real gain (from observed ledger times, not untrusted row timestamps) and
pace toward any known reference score (`src/board/pace.ts`).

When a standstill is detected and the lead can receive input:
1. The lead receives a concise standstill summary: duration, attempts since
   last gain, job/path counts, latest brief findings, and path reports.
2. Thinker models (configured in Settings under **Agents in research**) are
   consulted automatically with the study's findings and asked for missed
   assumptions or new directions.
3. Directions are stored in `roguescientist directions` (and shown in the Ideas
   pane). The lead can assign one to a path (`from="NAME"`), mark one answered
   (`directions done`), or set one aside with a reason (`directions aside`).
4. At any time, the lead can also ask a single thinker directly via
   `roguescientist think AGENT "question"`.

## What ends a goal

A goal set via `/goal` or the lead's brief has no default time limit unless the
person specifies one (duration or clock time). A goal ends when:
- The person's explicitly named target score is reached (and confirmed by the
  judge, if one is configured).
- The person's named time or turn limit is reached.
- The agent declares `Finished:` or `Cannot be reached:` and a second model
  reviews the claim against the remaining time and record.
- The person ends it (`/goal clear`, stop key, stopping research paths, or
  "Stop keeping this agent working").
- A repeated fault occurs (two failed turns, two limit hits, or eight idle
  turns).

Whenever a goal ends, Rogue Scientist stops its active sub agents and their
running jobs (the lead's own jobs continue).

## The web, and the record of prior work

Every agent has three read-only research tools that write only to
`.roguescientist-research/prior-work/record.jsonl`:
- `search_web`: runs a web search through a signed-in search-capable provider.
- `open_page`: fetches a public `http`/`https` page directly as plain text.
- `note_source`: records a structured citation (authors, year, line of work,
  contribution, claims) shared across all paths and shown on the **Prior work**
  page.

When the lead judges a broader literature review is worthwhile, it runs
`roguescientist survey "what to look for"`. That launches a dedicated survey
agent (up to 60 minutes, non-blocking) whose findings are saved beside the
prior-work record and delivered when complete.

## Record the choice behind a scored trial

For competition and release workflows (`roguescientist research`), scored
compute jobs can carry a `--decision` JSON file recording why the model and
configuration were chosen (`session`, `helpers`, `modelReason`,
`selectionReason`), paired with independent verification:

```sh
roguescientist research verify SUBJECT_JOB_ID VERIFIER_JOB_ID
```

The verifier job must emit a `verified_local` metric naming the subject job and
matching the staged artifact bytes (and `subjectFile` when multiple files are
staged). `roguescientist research experiments` compares verified trials, and
`roguescientist research evidence JOB_ID` inspects the full provenance chain.

## Jobs on Kaggle, Colab and Hugging Face

| Machine | Who starts jobs |
|---|---|
| Local Mac | Agents, within allotted core share |
| Kaggle CPU / free GPU | Agents, within allotted share and weekly GPU quota |
| Google Colab free machine | Agents (`roguescientist compute allocate`) |
| Google Colab on compute units | Agents (`roguescientist compute allocate`), any machine Colab offers, within the units on the account |
| Hugging Face (prepaid credit) | Agents, within available prepaid balance |
| Post-billed HF | Person approves each job in **Compute** |

### Kaggle

Submit with `--runtime kaggle` (add `--needs gpu` for GPU, `--minutes N` for
timeout, default 10 min).

- Runs as a private, versioned Kaggle script with internet disabled.
- **Limits:** inline inputs up to 768 KiB script size (~0.4 MiB files); larger
  inputs up to 1 GiB uploaded as a temporary private dataset (deleted after the
  job ends); retrieved outputs up to 1 GiB; final logs 32 KiB.
- **A named output that was not written, or that passes the limit, fails the
  job and is named in its error.** The other outputs and what the command
  printed still come back. A script that ended in an error on Kaggle is said
  with the exception of its traceback, not with Kaggle's own last log line. A
  command that exits with an error says its exit code as a local job does,
  with the last line it wrote beside it.
- **"Too many requests" to a send is "not now".** The job shows as queued and
  the same send is made again after a wait that grows to two minutes, until a
  stop or the job's time limit. Any other refusal fails the job at once.
- **Attach existing Kaggle data** directly on Kaggle without uploading:
  `--competition NAME` and `--dataset OWNER/NAME` (mounted under `/kaggle/input`).
- Stopping a Kaggle job removes the generated notebook and staged dataset.
  Use `roguescientist compute recover JOB_ID` to reconcile a disconnected job.

### Colab on compute units

```sh
roguescientist compute allocate --accelerator NAME --minutes N   # prints a lease ID
roguescientist compute submit --runtime LEASE_ID -- COMMAND
roguescientist compute release LEASE_ID
```

- **Units safety:** the same as Hugging Face's prepaid credit. Colab names no
  rate for a machine before it is taken, so Rogue Scientist reads the
  account's usage rate before the request and once the machine answers: the
  difference is that machine's rate. A machine whose rate times the time left
  is more than the units free (the balance less what the leases held now keep
  back to their deadlines) is given back at once. One that cannot be measured
  is given back too. Where a kind was measured before, an ask that would not
  fit is refused before Colab is asked. Machines are taken one at a time, so
  each reads only its own rate.
- `roguescientist compute resources` says the units on the account, what the
  machines held keep back, and the rates measured so far.
- The person's word, 2026-12-17: Colab works for agents the way the other
  compute does, like Hugging Face's prepaid credit.

### Run on Hugging Face compute

Requires a connected Hugging Face account with prepaid credit (or manual
approval for post-billed accounts). Check balance and hardware prices with
`roguescientist compute credit` and `roguescientist compute prices`.

```sh
roguescientist compute submit --runtime hf --flavor NAME --image IMAGE --minutes N
```

- **Inputs and outputs:** Packed up to 1 GiB via a private dataset repository
  (`roguescientist-jobs`) and cleaned up after completion; final 200 console
  lines (up to 32 KiB) are saved to `hf-output.txt`. The target image needs
  Python 3 for artifact transfer.
- **Rate limits:** Hugging Face limits dataset repositories to 320 commits per
  hour. Each job makes at most 3 commits (inputs, combined outputs/result, and
  cleanup; 0 upload commits if nothing was written). Refused for the rate
  (HTTP 429), the inputs, sent from this Mac, wait the time Hugging Face names
  (at least 1 s, doubling on each repeat), while the job's time lasts and until
  it is stopped; after a wait the price is checked again before any paid
  machine starts. In the container a refused commit is not waited for, since
  its machine is paid: the job ends at once, and its result names what was not
  sent back and the wait Hugging Face named.
- **Folders left behind:** a job's folder is removed when it ends. Where that
  removal did not go through, the next job sent from the same home (at most
  once an hour) removes, in one commit, every folder whose job has ended: no
  unfinished job of the account names it, and it has not changed for an hour.
  A sweep that Hugging Face refuses is said in the job's log and never stops
  the job. `uv run --script src/compute/hf-job.py sweep` does the same by hand;
  on December 17 it removed the 133 folders, 162 MB, left from earlier runs.
- **Prepaid safety:** Before dispatch, Rogue Scientist checks live credit minus
  maximum worst-case spend of currently running jobs and refuses any job that
  could exceed the remaining balance.

## External submissions and publication

Agents can prepare and verify a submission file (`roguescientist research
prepare`), but never send files out automatically. Every external submission
waits in the **Inbox** with its verified local score, file hash, and checker
receipt until you explicitly approve it.
