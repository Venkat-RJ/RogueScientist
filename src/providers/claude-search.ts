/**
 * A search of the web carried by Claude's own search, through the installed command and the person's subscription.
 *
 * As a language model for Rogue Scientist, Claude is started with every tool of its own switched off
 * (claude-model.ts). Here it is started with one of them switched on, its web search, and nothing else: no file
 * tool, no command, no MCP server, in an empty folder. The command is ended the moment the search returns. What the
 * search found is all there by then (the links, and what the search service wrote of them), so the model that
 * wraps the search writes nothing and the search costs the plan little: measured on 2026-12-12 with one request,
 * the result was there after 5 seconds, where letting the model restate it took 13 and 1,400 tokens more.
 *
 * It is checked, as for a reply, that the command had that one tool and was signed in by the subscription: a search
 * is never paid for through a key.
 */
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { localClientPath } from "../discovery/local-login"
import type { SearchRoute, Searched } from "../prior/search"
import type { Link } from "../prior/store"
import { claudeEnv } from "./claude-env"

const TOOL = "WebSearch"
const SYSTEM = "You carry out one web search for another program. Call the web search once, with the words you are given exactly as they are, and do nothing else. Write no answer of your own."
/** How long a search may take before it is given up. */
export const SEARCH_MS = 120_000
/**
 * The model that wraps the search. It only passes the words on, so the lightest of the service is asked.
 * ROGUESCIENTIST_SEARCH_MODEL names another.
 */
export const claudeSearchModel = () => process.env.ROGUESCIENTIST_SEARCH_MODEL?.trim() || "haiku"

/**
 * Reads the events of the command as they come, and says when the search is in hand. `done` is true once there is
 * nothing more to wait for: the search returned, or it failed, or the command ended without one.
 */
export function searchReader() {
  let init: any, sent: string | undefined, spoke = "", found: Searched | undefined, failed: string | undefined
  const text = (content: unknown): string => typeof content === "string" ? content : Array.isArray(content) ? content.map(p => (typeof p?.text === "string" ? p.text : "")).join("\n") : ""
  return {
    /** Takes one line of the command's output. True when the search is in hand or has failed. */
    take(line: string): boolean {
      let e: any
      try { e = JSON.parse(line) } catch { return false }
      if (e?.type === "system" && e.subtype === "init") {
        init = e
        const own: unknown[] = Array.isArray(e.tools) ? e.tools : ["?"]
        const off = [
          own.length !== 1 || own[0] !== TOOL ? `it had ${own.length} tools of its own where only its web search was asked for` : "",
          e.mcp_servers?.length !== 0 ? `it had ${e.mcp_servers?.length ?? "an unknown number of"} MCP servers` : "",
          e.apiKeySource !== "none" ? `it was signed in by ${String(e.apiKeySource ?? "an unknown way")} and not by the subscription` : "",
        ].filter(Boolean)
        if (off.length) failed = `Claude was not started as asked: ${off.join(", ")}`
      } else if (e?.type === "assistant") {
        for (const part of Array.isArray(e.message?.content) ? e.message.content : []) {
          if (part?.type === "tool_use" && part.name === TOOL && typeof part.input?.query === "string") sent = part.input.query
          else if (part?.type === "text" && typeof part.text === "string" && part.text.trim()) spoke = part.text.trim()
        }
      } else if (e?.type === "user") {
        const part = (Array.isArray(e.message?.content) ? e.message.content : []).find((p: any) => p?.type === "tool_result")
        if (!part) return false
        const r = e.tool_use_result
        if (part.is_error || !r || typeof r !== "object" || !Array.isArray(r.results)) failed = `Claude's web search failed: ${(text(part.content) || String(r ?? "it said nothing")).replace(/\s+/g, " ").slice(0, 400)}`
        else {
          const links: Link[] = [], said: string[] = []
          for (const entry of r.results) {
            if (typeof entry === "string") { if (entry.trim()) said.push(entry.trim()) }
            else for (const link of Array.isArray(entry?.content) ? entry.content : []) if (typeof link?.url === "string" && link.url) links.push({ title: typeof link.title === "string" ? link.title : "", url: link.url })
          }
          found = { links, said: said.join("\n\n"), ...(sent ? { sent } : {}), ...(typeof init?.model === "string" ? { model: init.model } : {}) }
        }
      } else if (e?.type === "result" && !found && !failed) {
        failed = e.is_error || e.subtype !== "success"
          ? `Claude did not search: ${String(e.result || e.subtype || "the command ended with an error").replace(/\s+/g, " ").slice(0, 400)}`
          : `Claude answered without searching${spoke || e.result ? `: ${String(spoke || e.result).replace(/\s+/g, " ").slice(0, 300)}` : ""}`
      }
      return !!found || !!failed
    },
    get found() { return failed ? undefined : found },
    get failed() { return failed },
  }
}

/** One search of the web through Claude. Throws with what Claude or its command said where there is no result. */
export async function claudeSearch(query: string, signal: AbortSignal): Promise<Searched> {
  const cli = localClientPath("claude")
  if (!cli) throw new Error("Claude Code was not found.")
  const args = ["-p", "--safe-mode", "--setting-sources", "", "--no-session-persistence", "--disable-slash-commands",
    "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--tools", TOOL, "--allowedTools", TOOL, "--max-turns", "2",
    "--output-format", "stream-json", "--verbose", "--model", claudeSearchModel(), "--system-prompt", SYSTEM]
  const cwd = await mkdtemp(join(tmpdir(), "roguescientist-search-"))
  try {
    signal.throwIfAborted()
    const proc = Bun.spawn([cli, ...args], { cwd, env: claudeEnv(), stdin: new Blob([`Search the web for: ${query}`]), stdout: "pipe", stderr: "ignore" })
    const stop = () => proc.kill("SIGKILL")
    const late = setTimeout(stop, SEARCH_MS)
    signal.addEventListener("abort", stop, { once: true })
    try {
      const reader = searchReader(), decoder = new TextDecoder()
      let rest = "", done = false
      for await (const chunk of proc.stdout as unknown as AsyncIterable<Uint8Array>) {
        rest += decoder.decode(chunk, { stream: true })
        const lines = rest.split("\n")
        rest = lines.pop() ?? ""
        for (const line of lines) if (line.trim() && reader.take(line)) { done = true; break }
        if (done) break
      }
      if (!done && rest.trim()) reader.take(rest)
      // the search is in hand: the command is ended before the model goes on to restate it
      if (proc.exitCode === null) stop()
      await proc.exited
      signal.throwIfAborted()
      if (reader.found) return reader.found
      throw new Error(reader.failed ?? "Claude's command ended and said nothing of a search: check the installed Claude CLI and its sign-in")
    } finally {
      clearTimeout(late)
      signal.removeEventListener("abort", stop)
      if (proc.exitCode === null) stop()
      await proc.exited
    }
  } finally { await rm(cwd, { recursive: true, force: true }) }
}

export const claudeSearchRoute: SearchRoute = {
  id: "claude-cli", name: "Claude subscription",
  // whether it is signed in is said by the search itself: asking the command first would cost every search seconds
  async unready() { return localClientPath("claude") ? undefined : "Claude Code is not installed" },
  search: claudeSearch,
}
