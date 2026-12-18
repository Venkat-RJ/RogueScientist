# Compute

Running jobs on this Mac, Kaggle, Google Colab and Hugging Face: what each
costs, how to start a job, and where its files end up.

On this page:
[The Compute pane](#the-compute-pane) ·
[Accounts and spending](#accounts-and-spending) ·
[Train a model locally](#train-a-model-locally) ·
[What a job reads and writes](#what-a-job-reads-and-writes) ·
[Google Colab](#google-colab)

[Try a job with no model account](#try-a-job-with-no-model-account) · [Research and compute shares](research.md#who-decides-where-a-job-runs)

## The Compute pane

Open **Compute** in a Laboratory tab to see the Mac, Colab, Kaggle and
Hugging Face.

Under each machine at work is a row for every job it runs, with how long it
has run. When the rows are more than the pane holds, its last line says
"↓ more below" and the mouse wheel scrolls to the rest. Drag the edge of its
frame to make it taller.

Under **Last jobs**, a job that was stopped says why: "stopped: goal ended",
"stopped by agent", "stopped by you", "stopped at quit", "stopped: time
limit" or "stopped: machine gone" (its Colab machine was given back). A
Kaggle notebook that Kaggle ended at its time limit says "stopped: time
limit" too. A narrow pane says it shorter, as "goal ended". A job stopped
before Rogue Scientist kept who stopped it says only "stopped".

| View | What it shows |
| --- | --- |
| **Resources** | What each machine can run |
| **Runtimes** | Colab leases |
| **Jobs** | The command, status, resource readings, metrics, logs and retrieved files |

Job and lease workers can outlive the Rogue Scientist window. Read their
state from the same project and Rogue Scientist home when you reopen it.
A quit with `Ctrl+Q` asks about the jobs that a conversation of the window
started and that still run: "Quit and stop jobs" stops them, "Quit, jobs go
on" leaves them. A window closed from outside leaves them, and says so in
its last line. `roguescientist compute jobs` lists what runs, and
`roguescientist compute stop ID` ends one.

## Accounts and spending

| Machine | What it uses |
| --- | --- |
| This Mac | This computer |
| Kaggle | The connected account's free quota |
| Google Colab | The compute units on the account, or its free runtimes on an account without units. Rogue Scientist measures what a machine uses an hour as it comes, and gives back one that does not fit the units free |
| Hugging Face | Prepaid credit, on eligible accounts. Rogue Scientist quotes the job's cost limit from the price it can see and the time requested |

Hugging Face jobs outside the route for prepaid credit are reviewed
through the Compute pane. The person can also take a Colab machine there.

> **A job stopped at its time limit can lose its files.** When a Kaggle or
> Hugging Face job is stopped at its time limit, the worker may have no
> chance to collect the files the job wrote. Arrange for the command to
> finish before its deadline if you need those files.

[Connect Kaggle](research.md#kaggle) · [Run a Hugging Face job](research.md#run-on-hugging-face-compute)

## Try a job with no model account

This runs one job on your Mac, in a throwaway home and project, with no model
account and no Ghostty window. Paste it into a new terminal window:

```sh
# A throwaway home and project, with no model and no remote machines
export ROGUESCIENTIST_HOME="$(mktemp -d)" ROGUESCIENTIST_PROVIDERS=sim
export ROGUESCIENTIST_DISCOVERY=off ROGUESCIENTIST_LOCAL_CPU_ONLY=1
cd "$(mktemp -d)"

# Start a job on this Mac, and keep its ID
id=$(roguescientist compute submit --runtime local --name "Sum 1 to 100" -- \
  sh -c 'echo $((100 * 101 / 2)) > "$ROGUESCIENTIST_ARTIFACT_DIR/sum.txt"' | cut -f1)

# Wait for it, then read the file it wrote
roguescientist compute wait "$id"
cat ".roguescientist-compute/$id/sum.txt"
```

It prints `5050`.

## Train a model locally

Open a project containing the code and data. In **Compute → Resources**,
choose **Run locally**. The job takes a JSON object with an `argv` array
and optional `name`, `inputs`, `outputs`, and `maxMinutes`.

Any agent with shell access can also use the same operations:

```sh
roguescientist compute resources --json
roguescientist compute submit --runtime local --name baseline --input train.py --input data.csv \
  --output best.pt --output checkpoint.pt -- python3 -u train.py train --data data.csv --device mps
roguescientist compute wait JOB_ID --json
roguescientist compute logs JOB_ID
roguescientist compute artifacts JOB_ID --json
```

To try it with the example:

1. Copy [the spiral example](../examples/compute-spiral/train.py) to your
   project as `train.py`, and install PyTorch in the Python environment
   you use for the job.
2. Generate the data with `python3 train.py generate --data data.csv`.
3. Run the commands above. Use `--device cpu` in the training command if
   you are running without Apple MPS.
4. To verify a retrieved model independently, run
   `python3 train.py verify --data data.csv --checkpoint PATH_TO_BEST_PT --device cpu`.

The optimizer checkpoint can continue a configuration through
`train --resume`.

## What a job reads and writes

| What | How |
| --- | --- |
| Inputs | When `inputs` are specified, Rogue Scientist copies those project-relative paths into the job's working directory. Colab jobs always use a staged directory |
| Metrics | Write JSON Lines such as `{"epoch":1,"score":0.6,"loss":0.7}` to `ROGUESCIENTIST_METRICS_FILE` |
| Outputs | Save them under `ROGUESCIENTIST_ARTIFACT_DIR` or declare files relative to the working directory |

**The copy of the inputs** is removed when the job has ended;
`inputs.json` in the job's folder keeps what each file was, by its digest.
A job that can still be recovered keeps its copy.

**The metrics on a board.** The same file appears under
`.roguescientist-compute/JOB_ID/metrics.jsonl` for existing project
boards. Use the job's exact project-relative path as the board source.

## Google Colab

Colab is optional.

### Connect it

Install the CLI version Rogue Scientist supports:

```sh
uv tool install --python 3.12 google-colab-cli==0.8.1
```

1. Click the Colab tile in the Compute card of the welcome screen (in a
   smaller pane, **Set up Google Colab**), or choose **Set up Google Colab**
   in commands (`Ctrl+P`). **Compute → Resources → Connect Colab** opens the same setup.
2. Approve access in the Google tab Rogue Scientist opens. Copy the authorization code
   Google displays and paste it into Rogue Scientist. Press **Enter** to connect.
   If the browser stays closed, choose **Open Google sign-in** or **Copy link**.
   If Google rejects the code, choose **Retry sign-in** and use the new tab.
3. When Rogue Scientist shows **Google Colab is connected**, choose **Done**.

### Run a CPU job

1. Open **Compute → Resources** in Laboratory mode.
2. Select **CPU** under Google Colab, choose **Allocate**, and approve a
   time limit.
3. In **Runtimes**, select the ready lease and choose **Run job**.

Agents take a machine themselves with
`roguescientist compute allocate --accelerator NAME --minutes N`, which
prints a lease ID, and submit with
`roguescientist compute submit --runtime LEASE_ID`.

- A lease runs one job at a time.
- On an account with compute units, an agent may take any machine Colab
  offers (`cpu`, `t4`, `l4`, `g4`, `h100`, `a100`, `v5e1`, `v6e1`) within
  the units on the account.
- An account with no paid units can request a free CPU or an available T4.

### See the result

Open **Compute → Jobs** (`3`), select the job, and press `L` for **Logs**
or `A` for **Artifacts**. Files stay under
`.roguescientist-compute/JOB_ID/` in the project after you release the
runtime. When finished, choose **Release** in **Runtimes**.

### What it costs and who releases it

Rogue Scientist displays the account's balance and aggregate burn rate.
Colab provides no per-job charge, no rate for a machine before it is
taken, and no enforceable compute-unit or dollar ceiling. So for a machine
an agent takes on an account with units, Rogue Scientist works the cost
out the way it does for Hugging Face's prepaid credit:

| Step | What happens |
| --- | --- |
| Units held | Each Colab lease still held keeps back its rate times the time left to its deadline. The units free are the balance less that |
| Before the request | Where a machine of that kind was measured before, the ask is refused when that rate times the minutes asked for is more than the units free |
| As it comes | Colab's usage rate is read before the request and again once the machine answers. The difference is the machine's rate, kept with the lease and, for each kind, in `sessions.json.rates.json` beside Colab's state for the next time |
| Once it is there | When the measured rate times the time left is more than the units free, the machine is given back at once, and the agent is told what it would hold and what it used. When the rate cannot be measured (Colab does not answer, or the rate reads no change), it is given back at once too |
| One at a time | While one Colab machine is being taken, another ask is refused: a second machine coming at the same time would read in the first one's rate |
| When the goal ends | A machine keeps the name of the conversation that took it. When a goal ends, the machines its research paths took are given back with their jobs |

Both checks run inside the same coordination lock as the Hugging Face
credit check, so two agents cannot spend the same units. The person's own
allocation in **Resources** is unchanged: it is not checked against the
units, and it counts in the units held at the rate measured for its kind,
where one was. Rogue Scientist also:

- rejects hard compute-unit caps;
- makes no purchases;
- requests runtime release at the lease deadline.

If Google cannot be reached, the release remains unconfirmed and the lease
worker retries while the Mac is running. Release any remaining runtime in
Colab's account UI if the Mac is unavailable.

### How it is connected

| Part | What it supplies |
| --- | --- |
| The CLI | Allocation, execution, transfers, account usage, and runtime release |
| The REST API | Account-specific runtime eligibility and short-lived Jupyter connection details |

Eligibility is shown when the API responds. Availability can change
independently. Rogue Scientist's Colab adapter mirrors logs and metrics
and verifies artifact downloads with SHA-256. Initial transfers support
regular files up to 64 MiB per file.

[Colab CLI](https://github.com/googlecolab/google-colab-cli/tree/v0.8.1/docs) · [Colab REST API](https://developers.google.com/colab/api/reference/rest) · [Runtime limits](https://research.google.com/colaboratory/faq.html#resource-limits)

### Notebooks

Rogue Scientist's initial integration runs commands and reuses the
existing board renderer for metrics. Interactive cells and notebook
session browsing are future notebook capabilities.

What exists outside Rogue Scientist:

- The Colab CLI can execute an entire `.ipynb` and export execution
  history.
- The official local Colab MCP project attaches to a scratch notebook
  through a browser connection.
- Google's hosted Colab MCP exposes Jupyter sessions, including sessions
  opened in the browser, and can execute Python in a selected session.
- Existing Jupyter notebooks can also use the Jupyter runtime's own
  session, kernel, and contents APIs.

[Colab CLI](https://github.com/googlecolab/google-colab-cli/tree/v0.8.1/docs) · [Local Colab MCP](https://github.com/googlecolab/colab-mcp) · [Hosted Colab MCP](https://developers.google.com/colab/api/reference/mcp)
