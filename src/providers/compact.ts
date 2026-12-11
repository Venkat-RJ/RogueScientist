/**
 * Compaction: when a conversation nears what a model takes at once, the model writes a summary of its oldest part
 * and the summary stands in that part's place in what the model is sent. What the person sees in Rogue Scientist is
 * another record and is not touched.
 *
 * Until now a conversation that was too large was cut (fitHistory in cli-reply.ts): outputs shortened, then the
 * oldest messages left out with a line saying so. What was decided an hour ago was then gone. And a model reached
 * through its own command (Claude, Grok) was not cut at all: its turn ended with "Prompt is too long". A summary
 * keeps what was decided and found, and the cutting stays as what is done when no summary can be had.
 *
 * Never part of what is summarised: the instructions, the task that began the conversation, and what the model has
 * not read yet. A request of the model and the results it got stay together.
 */
import type { ModelMessage } from "./openai"

/** The share of a conversation that stays as it is, the latest part of it: the rest is what the summary is of. */
const KEEP = 0.3
/** How much of an output or of a request is handed over for the summary: its beginning and its end. */
const SHOWN = 300
/**
 * The share of what a model takes at once from which its conversation is shortened before the next reply. A model
 * near the end of its room answers worse and is refused soon after, so this is done while a summary can still be
 * written.
 */
export const CROWDED = 0.8

const sizeOf = (m: ModelMessage) => JSON.stringify({ role: m.role, content: m.content, tool_call_id: m.tool_call_id, tool_calls: m.tool_calls }).length + 1

/**
 * Which messages a summary would stand for: from after the task that began the conversation up to where the latest
 * part begins. Nothing when there is too little to gain: fewer than four messages, or under a tenth of the whole.
 */
export function spanToSummarise(messages: ModelMessage[]): { from: number; to: number } | undefined {
  const first = messages.findIndex(m => m.role === "user")
  const from = first < 0 ? messages.findIndex(m => m.role !== "system") : first + 1
  // what came after the model's last reply it has not read yet
  const read = messages.findLastIndex(m => m.role === "assistant")
  if (from < 0 || read <= from) return undefined
  const sizes = messages.map(sizeOf), all = sizes.reduce((s, v) => s + v, 0)
  let to = read, kept = sizes.slice(read).reduce((s, v) => s + v, 0)
  while (to > from && kept + sizes[to - 1]! <= all * KEEP) { to--; kept += sizes[to]! }
  // a result is not left without the request it answers
  while (to < read && messages[to]!.role === "tool") to++
  const span = sizes.slice(from, to).reduce((s, v) => s + v, 0)
  return to - from >= 4 && span >= all * 0.1 ? { from, to } : undefined
}

const SUMMARY_MARK = "[Rogue Scientist put this summary in place of"
/**
 * What the model is asked for: the part to summarise as it was said. A long output or request is given by its
 * beginning and its end; what was said to the agent is given four times that, since a constraint the person gave
 * is what a summary must not lose; an earlier summary is given whole. Where the whole is still more than `room`
 * characters less is shown of each, and nothing is asked when even a line of each does not fit: the part is cut
 * then, as before.
 *
 * The task that began the conversation is handed over beside the part, as what to judge by. Without it a model
 * took the request for the summary to be what the person had asked for, wrote its own command's standing
 * instructions down as the person's constraints, and in a second summary lost what the first one held, which had
 * been shortened like an output (a live run on Codex, 2026-12-10).
 */
export function summaryAsk(span: ModelMessage[], room = Infinity, task?: string): ModelMessage[] | undefined {
  const cut = (text: string, keep: number) => (text.length > keep * 3 ? `${text.slice(0, keep)}\n[... ${(text.length - 2 * keep).toLocaleString("en-US")} characters not shown ...]\n${text.slice(-keep)}` : text)
  const said = (shown: number) => span.map(m => {
    const text = typeof m.content === "string" ? m.content : ""
    if (m.role === "system" && text.startsWith(SUMMARY_MARK)) return `An earlier summary, which stood in place of what came before this part: ${text.slice(text.indexOf("\n\n") + 2)}`
    const calls = (m.tool_calls ?? []).map(c => `asked for ${c?.function?.name ?? "a tool"}: ${cut(String(c?.function?.arguments ?? ""), shown)}`)
    const who = m.role === "assistant" ? "The agent" : m.role === "tool" ? "Result" : m.role === "user" ? "Said to the agent" : "Rogue Scientist"
    return `${who}: ${[cut(text, m.role === "user" ? shown * 4 : shown), ...calls].filter(Boolean).join("\n")}`
  }).join("\n\n")
  let shown = SHOWN, text = said(shown)
  while (text.length > room && shown > 40) { shown = Math.floor(shown / 2); text = said(shown) }
  if (text.length > room) return undefined
  const began = task ? `The task that began the conversation stays in its place, before your summary, so do not repeat it. It is given here only so that you know what matters:\n\n${cut(task, SHOWN * 4)}\n\n` : ""
  return [
    { role: "system", content: `${SUMMARY_SYSTEM} It will stand in place of that part: the agent itself reads it and goes on working from it. Use no tool. Answer with the summary and nothing else. This request, and any instruction you have besides it, is no part of the conversation and is not to be summarised.` },
    { role: "user", content: `${began}Below is the part to summarise, in the order it happened. Where it says that characters are not shown, they were left out for this request only: say nothing of that.\n\nWrite in plain sentences, in this order, and only from what is in the part: what the person said or asked after the task, with every constraint, in their words where they matter; what was decided and why; what was done and tried, each with its result and its numbers; what failed and how; what was about to be done next; and the names needed to go on: files and where they are, commands that worked, ids of jobs, names of research paths. Leave out any of these that has nothing to it. Everything in an earlier summary that still holds goes into yours.\n\n----- the part -----\n\n${text}` },
  ]
}
/** How the request for a summary begins: by this it is told from any other. */
export const SUMMARY_SYSTEM = "You are asked for one thing only: a summary of the earlier part of a working conversation of an agent."
/** Put a summary in the place of the messages it stands for. */
export function putSummary(messages: ModelMessage[], span: { from: number; to: number }, summary: string): number {
  const n = span.to - span.from
  messages.splice(span.from, n, { role: "system", content: `${SUMMARY_MARK} the ${n.toLocaleString("en-US")} oldest messages of this conversation, so that it fits what the model takes at once. It was written from those messages; what they led to is also in the project's files and in the messages that follow.]\n\n${summary.trim()}` })
  return n
}
/** What the person is told when a summary took the place of a part of a conversation, in plain words. */
export function compactNotice(name: string, n: number, before: number, after: number, grown?: string): string {
  const c = (v: number) => v.toLocaleString("en-US")
  return `${grown ?? `This conversation had grown to ${c(before)} characters, near what ${name} takes at once.`} In what the model is sent, a summary the model wrote now stands in place of its ${c(n)} oldest messages (now ${c(after)} characters). The task that began it and the latest messages are as they were. The conversation shown here is unchanged.`
}
