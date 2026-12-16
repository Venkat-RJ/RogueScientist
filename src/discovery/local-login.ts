import { execFile } from "node:child_process"
import { homedir } from "node:os"
import { delimiter, isAbsolute } from "node:path"
import { promisify } from "node:util"
import { childEnv } from "../core/process"
import { claudeEnv } from "./claude-env"

const run = promisify(execFile)

export const localClientSearchPath = () => (process.env.PATH ?? "").split(delimiter).filter(dir => isAbsolute(dir)).join(delimiter)

export function localClientPath(name: "codex" | "claude" | "agy" | "grok") {
  const path = localClientSearchPath()
  return path ? Bun.which(name, { PATH: path }) : null
}

/** Ask the installed client only for sign-in status. Keep a display label, never its raw output. */
const probes = new Map<string, Promise<string | undefined>>()
export function detectLocalLogin(provider: string): Promise<string | undefined> {
  const pending = probes.get(provider)
  if (pending) return pending
  const result = probeLogin(provider).finally(() => probes.delete(provider))
  probes.set(provider, result)
  return result
}

async function probeLogin(provider: string): Promise<string | undefined> {
  if (provider !== "openai" && provider !== "anthropic") return undefined
  const codex = provider === "openai"
  const command = localClientPath(codex ? "codex" : "claude")
  if (!command) return undefined
  try {
    const args = codex ? ["login", "status"] : ["auth", "status", "--json"]
    const env = codex ? childEnv({ PATH: localClientSearchPath() }) : { ...claudeEnv(), PATH: localClientSearchPath() }
    const { stdout, stderr } = await run(command, args, {
      cwd: homedir(), env, timeout: 3500, killSignal: "SIGKILL", maxBuffer: 65536,
    })
    if (codex) {
      if (/^Logged in using ChatGPT\s*$/im.test(stdout + "\n" + stderr)) return "ChatGPT in Codex"
    } else {
      const status = JSON.parse(stdout)
      if (status?.loggedIn === true && status.apiProvider === "firstParty" && ["oauth_token", "claude.ai"].includes(status.authMethod)) return "Claude in Claude Code"
    }
  } catch { /* Missing, signed out or unreadable. Only show confirmed logins. */ }
  return undefined
}
