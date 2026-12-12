import { localClientSearchPath } from "../discovery/local-login"

/** What the Claude command is given of the person's environment: where its sign-in is, and nothing else of theirs. */
export function claudeEnv(): Record<string, string> {
  const env: Record<string, string> = {}
  for (const name of ["HOME", "USER", "LOGNAME", "PATH", "TMPDIR", "LANG", "LC_ALL", "CLAUDE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN"]) {
    if (process.env[name]) env[name] = process.env[name]!
  }
  env.PATH = localClientSearchPath()
  env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1"
  return env
}
