/**
 * Deterministic simulated agent. It exists for automated tests and for
 * exploring the interface without spending anything. It never calls a model
 * and never touches the filesystem; everything it "does" is scripted.
 *
 * Prompt keywords select a script:
 *   permission | edit   asks before a (pretend) file edit
 *   fail                ends the turn with an error
 *   many steps          ends the turn at the number of tool calls one turn allows, as a model endpoint does
 *   slow                streams for a long time (for cancel tests)
 *   long                produces a long answer
 *   review              replies as a reviewer (requests changes once, then APPROVED)
 *   implement           replies as an implementer: reads the module, runs the tests, says what it built
 *   question            asks the user a clarifying question
 *   delegate            asks Rogue Scientist for helpers: delegate @codex "task one" @claude "task two" (@codex#name "task" asks for a research path of that name, with this computer as its compute; @codex#name!none leaves the compute out)
 *   delegate forever    the same, and asks again every time results come back (to test the limits)
 *   chart | plot        a reply that carries a table and charts as data
 *   search, score       hands over no board and sits in a long command: its program would write roguescientist-score.jsonl,
 *                       which Rogue Scientist draws by itself. tools/board-demo.ts --search plays that program
 *   board               hands over a board over runs/<name>/metrics.jsonl, then sits in a long command. It writes no
 *                       files itself: tools/board-demo.ts plays the program that does
 *   board plan          hands over the same board and runs nothing
 *   board ... samples   the same, with the pictures a classifier saves after each epoch (board-demo --pictures)
 *
 * When Rogue Scientist hands it a helper's task or a step of a workflow, the task alone selects the script, not
 * Rogue Scientist's words around it. Handed a reviewer's findings, it answers as the one who has to act on them.
 */
import type { AgentEvent, AgentSession, Availability, ModelInfo, OpenOptions, Provider } from "../core/types"
import { Emitter } from "./emitter"

class AtRoundLimit extends Error {}
const speed = () => Number(process.env.ROGUESCIENTIST_SIM_SPEED ?? 1)
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms / Math.max(0.001, speed())))

class SimSession implements AgentSession {
  private em = new Emitter()
  private turn = 0
  private running = false
  private cancelled = false
  private pending = new Map<string, (option: string) => void>()
  private reviews = 0
  /** Requests for help to repeat whenever results come back, for the "delegate forever" script. */
  private again?: string
  private wordsOnly?: "once" | "always"
  /** It was told it will need the person: its next answer to "go on" ends with a line that says so. */
  private needsPerson = false
  private isFinished = false
  private nativeId = `sim-${Math.random().toString(36).slice(2, 10)}`
  /** Part of every item id. The turn count starts again with each connection, and an id that repeats in a conversation would write a new answer into an old item. */
  private tag = Math.random().toString(36).slice(2, 8)
  constructor(private opts: OpenOptions) {}
  subscribe = this.em.subscribe

  async send(prompt: string) {
    if (this.running) throw new Error("The simulated agent is still working")
    this.running = true
    this.cancelled = false
    const n = ++this.turn
    const emit = (e: AgentEvent) => this.em.emit(e)
    emit({ type: "session", nativeId: this.opts.resume ?? this.nativeId, model: this.opts.model ?? "sim-1", cwd: this.opts.cwd, contextWindow: 200_000 })
    emit({ type: "turn-start" })
    // like the real adapters, send() only starts the turn; events arrive afterwards
    void (async () => {
      await sleep(1)
      try {
        await this.script(prompt, n, emit)
        if (this.cancelled) emit({ type: "turn-end", reason: "cancelled" })
        else {
          emit({ type: "usage", usage: { inputTokens: 1200 * n, outputTokens: 180 * n, contextTokens: 1380 * n, contextWindow: 200_000 } })
          emit({ type: "turn-end", reason: "completed" })
        }
      } catch (err) {
        if (err instanceof AtRoundLimit) emit({ type: "turn-end", reason: "limit", error: err.message })
        else emit({ type: "turn-end", reason: "error", error: (err as Error).message })
      } finally {
        this.running = false
      }
    })()
  }

  private async stream(id: string, text: string, emit: (e: AgentEvent) => void, chunkMs = 18) {
    for (const piece of text.match(/\S+\s*|\s+/g) ?? []) {
      if (this.cancelled) return
      emit({ type: "text-delta", id, text: piece })
      await sleep(chunkMs)
    }
    if (!this.cancelled) emit({ type: "text", id, text })
  }

  private async script(sent: string, n: number, emit: (e: AgentEvent) => void) {
    const id = (s: string) => `t${this.tag}-${n}-${s}`
    // the time every message begins with (clockLine) selects nothing: the script reads what comes after it
    const whole = sent.replace(/^Now: [^\n]*\n\n/, "")
    // what helpers it asked for have reported back: wrap up, and do not ask again
    if (/^The agents? you asked for ha(s|ve) finished\./.test(whole)) {
      const reports = [...whole.matchAll(/^## (.+?) \([^)]*\): (finished|stopped|failed)/gm)].map(m => `${m[1]} ${m[2]}`)
      if (this.again) await this.stream(id("a"), `That is not enough yet, I need more help.\n\n${this.again}`, emit)
      else await this.stream(id("a"), `Thanks. ${reports.length === 1 ? "One report" : `${reports.length} reports`} came back (${reports.join(", ")}). I have put the results together and the work is complete.`, emit)
      return
    }
    // Rogue Scientist's own words around a task never select the script: not the wrapper of a helper's task, and not the
    // paragraph that opens a workflow step (a workflow named "Implement, then review" made every step a review)
    const step = /^You are "[^"\n]*" in the Rogue Scientist workflow "/.test(whole) ? whole.indexOf("\n\n") : -1
    const prompt = /\n\nTask:\n([\s\S]+)$/.exec(whole)?.[1] ?? (step > 0 ? whole.slice(step + 2) : whole)
    const p = prompt.toLowerCase()
    // a path that answers a request to go on in words only: once ("then only announces") or every time ("then only talks")
    if (/\bthen only (announces|talks)\b/.test(p)) this.wordsOnly = /\bthen only talks\b/.test(p) ? "always" : "once"
    if (this.wordsOnly && (p.startsWith("your report is kept in the record") || p.startsWith("your last turn ran nothing"))) {
      if (this.wordsOnly === "once") this.wordsOnly = undefined
      await this.stream(id("a"), "I am continuing with a different direction: I will test it next.", emit)
      return
    }
    // Rogue Scientist's continuation can mention long commands and previous failures.
    // one that cannot go on without the person: said once, at the next request to go on
    if (/\bthen needs you\b/.test(p)) this.needsPerson = true
    if (this.needsPerson && p.startsWith("rogue scientist keeps you working")) {
      this.needsPerson = false
      await this.stream(id("a"), "I cannot start that without a name.\nNeed from you: the name of the model to use.", emit)
      return
    }
    // one that holds its work to be finished: said at every request to go on, so also after another model has looked
    if (/\bthen is finished\b/.test(p)) this.isFinished = true
    if (this.isFinished && p.startsWith("rogue scientist keeps you working")) {
      await this.stream(id("a"), "The last three attempts moved the score by less than its noise.\nFinished: the gains have shrunk to inside the noise of the measure.", emit)
      return
    }
    if (p.startsWith("rogue scientist keeps you working")) {
      await this.stream(id("a"), "Going on (simulated): I tried nothing new, so there is no new attempt in the score file.", emit)
      return
    }
    if (/^delegate\b/.test(p)) {
      const asks = [...prompt.matchAll(/@([\w:.-]+)(?:#([\w-]+)(!none)?(?:~(\d+))?)?\s+"([^"]+)"/g)].map(m => `<roguescientist-delegate agent="${m[1]}"${m[2] ? ` path="${m[2]}"${m[3] ? "" : ' compute="local:4 kaggle"'}${m[4] ? ` minutes="${m[4]}"` : ""}` : ""}>${m[5]}</roguescientist-delegate>`).join("\n") || '<roguescientist-delegate agent="codex">Review the change and report problems.</roguescientist-delegate>'
      this.again = /^delegate forever\b/.test(p) ? asks : undefined
      await this.stream(id("a"), `I will keep the main part and ask for help with the rest.\n\n${asks}`, emit)
      return
    }
    if (/\bmany steps\b/.test(p)) {
      await this.stream(id("a"), "Working through it step by step.", emit)
      throw new AtRoundLimit("Stopped after 80 tool rounds (limits.max_tool_rounds).")
    }
    if (/\bfail\b/.test(p)) {
      await this.stream(id("a"), "Starting on that now.", emit)
      await sleep(120)
      throw new Error("Simulated provider failure: upstream returned 503")
    }
    if (/\bslow\b/.test(p)) {
      await this.stream(id("a"), Array.from({ length: 400 }, (_, i) => `Working through step ${i + 1} of the slow task.`).join(" "), emit, 40)
      return
    }
    if (/\blong\b/.test(p)) {
      const body = Array.from({ length: 40 }, (_, i) => `### Section ${i + 1}\n\nParagraph ${i + 1} explains one part of the answer in a couple of sentences so the transcript grows long enough to scroll.\n\n- first point\n- second point\n`).join("\n")
      await this.stream(id("a"), body, emit, 1)
      return
    }
    // Rogue Scientist's note that a board could not be drawn. This agent writes no files, so it can only say so.
    if (p.startsWith("rogue scientist could not draw") || p.startsWith("rogue scientist drew the board")) {
      await this.stream(id("a"), "Understood. I write no files myself (simulated), so the board stays as it is until a program writes them.", emit)
      return
    }
    // a search: it hands over no board. Its program writes the score file, and Rogue Scientist draws the score from that
    if (/\b(search|score)\b/.test(p)) {
      await this.stream(id("a"), "I will try one change after another and keep what lowers the score. Each experiment appends a line to `roguescientist-score.jsonl` when it ends, and Rogue Scientist draws the score from that file by itself (simulated: this agent writes no files itself).\n\nStarting the search now.", emit)
      if (this.cancelled) return
      emit({ type: "tool-start", id: id("search"), tool: "shell", toolKind: "exec", title: "python search.py --hours 2", input: { command: "python search.py --hours 2" } })
      for (let i = 1; i <= 8 && !this.cancelled; i++) { await sleep(900); emit({ type: "tool-update", id: id("search"), appendOutput: `experiment ${i * 3} ended\n` }) }
      if (this.cancelled) return
      emit({ type: "tool-end", id: id("search"), status: "ok", exitCode: 0, output: "search ended (simulated)" })
      await this.stream(id("b"), "The search has ended (simulated). The board beside this conversation shows what its file holds.", emit)
      return
    }
    // a board over files a program would write, then a long command during which nothing is said: the board is
    // what there is to watch meanwhile
    if (/\bboard\b/.test(p)) {
      const source = "runs/*/metrics.jsonl"
      const board = /\b(samples?|pictures?|images?)\b/.test(p) ? { type: "board", title: "Classifier training", panels: [
        { type: "images", title: "Decision boundary after each epoch", source: "samples/*.png", most: 6 },
        { type: "plot", title: "Loss", source, y: ["loss"], x: "step", scale: "log", smooth: 0.9 },
      ] } : { type: "board", title: "Learning rate sweep", panels: [
        { type: "metrics", source, items: [{ label: "best val acc", column: "val_acc", take: "max" }, { label: "lowest loss", column: "loss", take: "min" }, { label: "rows logged", take: "count" }] },
        { type: "runs", source, metric: "val_acc", goal: "max", show: ["lr", "epoch"] },
        { type: "plot", title: "Loss", source, y: ["loss"], x: "step", scale: "log", smooth: 0.9 },
      ] }
      const pictures = board.title === "Classifier training"
      await this.stream(id("a"), `${pictures ? "I will train the classifier at three learning rates. Each run appends one line for every step to `runs/<name>/metrics.jsonl`, and after every epoch it saves what it has learned as `samples/epoch-NN.png`" : "I will train three settings of the learning rate. Each run appends one line for every step to `runs/<name>/metrics.jsonl`"}, and this board follows them (simulated: this agent writes no files itself).\n\n\`\`\`roguescientist\n${JSON.stringify(board, null, 1)}\n\`\`\`\n\nStarting the runs now.`, emit, 10)
      if (this.cancelled || /\bboard plan\b/.test(p)) return
      emit({ type: "tool-start", id: id("train"), tool: "shell", toolKind: "exec", title: "python train.py --sweep lr", input: { command: "python train.py --sweep lr" } })
      for (let i = 1; i <= 8 && !this.cancelled; i++) { await sleep(900); emit({ type: "tool-update", id: id("train"), appendOutput: `epoch ${i * 5}/40 logged\n` }) }
      if (this.cancelled) return
      emit({ type: "tool-end", id: id("train"), status: "ok", exitCode: 0, output: "3 runs finished (simulated)" })
      await this.stream(id("b"), "The three runs have finished (simulated). The board beside this conversation shows what their files hold.", emit)
      return
    }
    // a reply that carries a table and charts as data, written out slowly enough to watch them being drawn
    if (/\b(chart|plot)\b/.test(p)) {
      const blocks = [
        { type: "table", title: "Test runs", columns: ["Suite", "Tests", "Failed", "Time"], rows: [["core", 212, 0, "4.1s"], ["store", 96, 0, "2.7s"], ["interface", 141, 2, "38.2s"], ["end to end", 43, 0, "212s"]] },
        { type: "bars", title: "Time by suite", unit: "s", items: [{ label: "core", value: 4.1 }, { label: "store", value: 2.7 }, { label: "interface", value: 38.2 }, { label: "end to end", value: 212 }] },
        { type: "plot", title: "Failures over the last 24 runs", x: "run", y: "failed tests", series: [{ name: "interface", values: [9, 9, 8, 8, 7, 9, 6, 6, 5, 5, 5, 4, 6, 4, 3, 3, 3, 2, 4, 2, 2, 2, 1, 2] }, { name: "end to end", values: [3, 3, 3, 2, 2, 2, 2, 1, 1, 2, 1, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0] }] },
      ]
      const fenced = blocks.map(b => "```roguescientist\n" + JSON.stringify(b, null, 1) + "\n```")
      await this.stream(id("a"), `Here are the figures (simulated).\n\n${fenced[0]}\n\nThe end to end suite takes most of the time:\n\n${fenced[1]}\n\nAnd the failures have been going down:\n\n${fenced[2]}\n\nTwo interface tests still fail.`, emit, 12)
      return
    }
    if (/\bquestion\b/.test(p)) {
      await this.stream(id("a"), "Before I continue: should the cache be per-project or global?", emit)
      return
    }
    // what a reviewer found, handed back in a collaboration: the answer of the one who did the work, not another review
    if (/^review feedback from\b/.test(p)) {
      await this.stream(id("a"), "Addressed the review.\n\n1. `get()` now leaves out an entry whose time has passed.\n2. Added a test that covers eviction.\n\nAll 13 tests pass.", emit)
      return
    }
    if (/\breview\b/.test(p)) {
      this.reviews++
      emit({ type: "tool-start", id: id("diff"), tool: "git", toolKind: "exec", title: "git diff --stat", input: { command: "git diff --stat" } })
      await sleep(160)
      emit({ type: "tool-end", id: id("diff"), status: "ok", exitCode: 0, output: " src/cache.ts | 24 ++++++++++++++++++------\n 1 file changed, 18 insertions(+), 6 deletions(-)" })
      if (this.reviews === 1 && /\bstrict\b/.test(p))
        await this.stream(id("a"), "**Changes requested.**\n\n1. `get()` returns stale entries after `ttl` expires.\n2. No test covers eviction.\n\nCHANGES_REQUESTED", emit)
      else
        await this.stream(id("a"), "Reviewed the change independently.\n\n- Eviction order is correct.\n- The TTL check is now covered by a test.\n\nAPPROVED", emit)
      return
    }
    if (/\bdeploy\b/.test(p)) {
      // a command worth reading before it runs: long, with the agent's own warning, and (as with Claude Code)
      // asked about under an id of its own that points at the tool call
      await this.stream(id("a"), "I'll build the release and publish it.", emit)
      const toolId = id("run"), askId = id("ask")
      const services = /\bevery service\b/.test(p) ? Array.from({ length: 28 }, (_, i) => `  && ./scripts/publish.sh --service svc-${String(i + 1).padStart(2, "0")} --region eu-west-${(i % 3) + 1} \\`).join("\n") + "\n" : ""
      const command = `docker run --rm -v "$PWD":/work -w /work node:22 sh -c 'npm ci && npm run build && npm test -- --coverage --reporter=dot' \\\n  && tar -czf release.tgz dist package.json README.md \\\n${services}  && curl -fsS -X POST https://deploy.example.test/releases -H "Authorization: Bearer $DEPLOY_TOKEN" -F bundle=@release.tgz \\\n  && rm -rf dist release.tgz`
      const reason = "This command sends files to another machine and deletes the build output."
      emit({ type: "tool-start", id: toolId, tool: "shell", toolKind: "exec", title: "Build and publish the release", input: { command } })
      const choice = await new Promise<string>(resolve => {
        this.pending.set(askId, resolve)
        emit({ type: "permission", request: { id: askId, toolId, tool: "shell", toolKind: "exec", title: "Build and publish the release", reason, detail: `${reason}\n\n${command}`, options: [
          { id: "allow", label: "Allow once", kind: "allow" }, { id: "always", label: "Always allow shell commands", kind: "allow-always" }, { id: "deny", label: "Deny", kind: "deny" } ] } })
      })
      if (this.cancelled) return
      if (choice === "deny") {
        emit({ type: "tool-end", id: toolId, status: "denied" })
        await this.stream(id("b"), "Understood, nothing was run.", emit)
        return
      }
      await sleep(120)
      emit({ type: "tool-end", id: toolId, status: "ok", exitCode: 0, output: "published release.tgz (simulated)" })
      await this.stream(id("b"), "Done. The release is published.", emit)
      return
    }
    if (/\b(permission|edit)\b/.test(p)) {
      await this.stream(id("a"), "I'll update the cache module.", emit)
      const toolId = id("edit")
      const diff = "--- a/src/cache.ts\n+++ b/src/cache.ts\n@@ -1,5 +1,7 @@\n export function get(key: string) {\n-  return store.get(key)\n+  const hit = store.get(key)\n+  if (hit && hit.expires < Date.now()) return undefined\n+  return hit?.value\n }\n"
      emit({ type: "tool-start", id: toolId, tool: "edit", toolKind: "edit", title: "Edit src/cache.ts", input: { path: "src/cache.ts" }, paths: ["src/cache.ts"] })
      emit({ type: "tool-update", id: toolId, diff })
      const choice = await new Promise<string>(resolve => {
        this.pending.set(toolId, resolve)
        emit({ type: "permission", request: { id: toolId, tool: "edit", toolKind: "edit", title: "Edit src/cache.ts", detail: diff, options: [
          { id: "allow", label: "Allow once", kind: "allow" }, { id: "always", label: "Always allow edits", kind: "allow-always" }, { id: "deny", label: "Deny", kind: "deny" } ] } })
      })
      if (this.cancelled) return
      if (choice === "deny") {
        emit({ type: "tool-end", id: toolId, status: "denied" })
        await this.stream(id("b"), "Understood, I left the file unchanged.", emit)
        return
      }
      await sleep(120)
      emit({ type: "tool-end", id: toolId, status: "ok", output: "Applied 1 hunk to src/cache.ts (simulated)" })
      await this.stream(id("b"), "Done. `get()` now ignores expired entries.", emit)
      return
    }
    if (/\bimplement\b/.test(p)) {
      emit({ type: "reasoning", id: id("r"), text: "Read the module, make the change, then run the tests." })
      emit({ type: "tool-start", id: id("read"), tool: "read", toolKind: "read", title: "Read src/cache.ts", input: { path: "src/cache.ts" }, paths: ["src/cache.ts"] })
      await sleep(140)
      emit({ type: "tool-end", id: id("read"), status: "ok", output: "export function get(key: string) {\n  return store.get(key)\n}\n" })
      emit({ type: "tool-start", id: id("exec"), tool: "shell", toolKind: "exec", title: "bun test", input: { command: "bun test" } })
      await sleep(160)
      emit({ type: "tool-end", id: id("exec"), status: "ok", exitCode: 0, output: "bun test v1.3\n\n 12 pass\n 0 fail\n Ran 12 tests across 3 files. [212ms]" })
      await this.stream(id("a"), "Implemented it.\n\n- `set()` takes a time to live and records when the entry expires.\n- `get()` returns the stored value.\n\nAll 12 tests pass.", emit)
      return
    }
    // default: a small, representative coding turn
    emit({ type: "reasoning", id: id("r"), text: "The user wants a summary; read the entry point, run the tests, then answer." })
    emit({ type: "tool-start", id: id("read"), tool: "read", toolKind: "read", title: "Read src/main.ts", input: { path: "src/main.ts" }, paths: ["src/main.ts"] })
    await sleep(140)
    emit({ type: "tool-end", id: id("read"), status: "ok", output: 'import { start } from "./app"\n\nstart({ port: 4000 })\n' })
    emit({ type: "tool-start", id: id("exec"), tool: "shell", toolKind: "exec", title: "bun test", input: { command: "bun test" } })
    await sleep(100)
    emit({ type: "tool-update", id: id("exec"), appendOutput: "bun test v1.3\n\n" })
    await sleep(160)
    emit({ type: "tool-end", id: id("exec"), status: "ok", exitCode: 0, output: "bun test v1.3\n\n 12 pass\n 0 fail\n Ran 12 tests across 3 files. [212ms]" })
    await this.stream(id("a"), `Here is what I found for **${prompt.split("\n")[0]!.slice(0, 60)}**.\n\nThe entry point starts the app on port 4000 and all 12 tests pass.\n\n\`\`\`ts\nimport { start } from "./app"\n\nstart({ port: 4000 })\n\`\`\`\n\nNext steps:\n\n1. Add a health check\n2. Document the port setting\n`, emit)
  }

  async cancel() {
    if (!this.running) return
    this.cancelled = true
    for (const resolve of this.pending.values()) resolve("deny")
    this.pending.clear()
  }
  async respondPermission(requestId: string, optionId: string) {
    const resolve = this.pending.get(requestId)
    if (!resolve) return
    this.pending.delete(requestId)
    this.em.emit({ type: "permission-resolved", id: requestId, optionId, by: "user" })
    resolve(optionId)
  }
  async setModel(model: string) { this.opts = { ...this.opts, model } }
  async close() { await this.cancel(); this.em.emit({ type: "closed" }) }
}

export const simProvider: Provider = {
  id: "sim",
  name: "Simulated agent",
  kind: "simulated",
  category: "simulated",
  description: "Scripted responses for testing the interface. Never calls a model.",
  capabilities: { resume: true, cancel: true, steer: false, permissions: true, models: true, switchModel: true, usage: true, cost: false, streaming: true },
  async availability(): Promise<Availability> { return { installed: true, auth: "ok", detail: "Built in. Scripted, not a real model." } },
  async listModels(): Promise<ModelInfo[]> { return [{ id: "sim-1", label: "sim-1", default: true }, { id: "sim-2", label: "sim-2" }] },
  open: options => new SimSession(options),
}
