/**
 * Headless commands. They use the same Lab, store and providers as the terminal
 * UI, so anything started here shows up in the session browser afterwards.
 */
import { homedir } from "node:os"
import { resolve } from "node:path"
import { configPath, expandHome, tildify } from "./store/paths"
import { connectOpenRouter } from "./providers/openrouter-auth"
import { freeOpenRouterModels } from "./providers/openrouter"
import { connectNvidia, forgetNvidiaKey, nvidiaKey, nvidiaModels, NVIDIA_KEYS_URL } from "./providers/nvidia"
import { connectZai, forgetZaiKey, zaiKey, zaiModels, ZAI_KEYS_URL } from "./providers/zai"
import { connectGroq, forgetGroqKey, groqKey, groqModels, GROQ_KEYS_URL } from "./providers/groq"
import { connectHuggingFace, forgetHuggingFaceKey, huggingFaceKey, huggingFaceModels, HF_TOKENS_URL } from "./providers/huggingface"
import { connectGoogle, forgetGoogleKey, googleKey, googleKeyEnv, googleModels, GOOGLE_KEYS_URL } from "./providers/google"
import { runResearchCli } from "./research/cli"
import { readScoreFile } from "./board/judge"
import { BLOCKS_HINT } from "./core/blocks"
import { runComputeCli } from "./commands/compute"
import { HELP, VERSION } from "./commands/help"
import { err, listed, out, plain, quoted, say } from "./commands/output"
import { Stop, report } from "./commands/errors"
import { COMMANDS, directory, isCommand, optionLike, parseArgs, turnOptions, type Next } from "./commands/args"
import { keyCommand, readYes } from "./commands/keys"
import { directionsNow, goalNow, ideasNow, linesNow, pathEnd, pathsNow, spentNow, survey, think } from "./commands/research"
import { scoreCommand } from "./commands/score"
import { sessions, status } from "./commands/status"
import { turn } from "./commands/turn"

/** Run what the command line asks for. A number is the exit status; anything else means: open the interface. */
export async function runCli(argv: string[]): Promise<Next> {
  try { return await dispatch(argv) } catch (e) { return report(e) }
}

async function dispatch(argv: string[]): Promise<Next> {
  const [command, ...tail] = argv
  if (command === undefined || optionLike(command)) {
    const end = argv.indexOf("--"), head = end < 0 ? argv : argv.slice(0, end)
    if (head.includes("--version") || head.includes("-v")) { out(`${VERSION}\n`); return 0 }
    const { flags, rest, help } = parseArgs("", argv, ["cwd"])
    if (help) { out(HELP); return 0 }
    if (rest.length) throw new Stop(`${quoted(rest[0]!)} comes after an option, where roguescientist does not expect it. The command comes first and its options follow, for example: roguescientist run --cwd <dir> "<prompt>"`, 2)
    return { cwd: directory(flags.cwd) }
  }
  if (!isCommand(command)) { err(`Unknown command ${quoted(command)}.\n\n${HELP}`); return 2 }
  if (command === "research") return runResearchCli(tail, () => readScoreFile(process.cwd())?.noise)
  if (command === "compute") return runComputeCli(tail)
  const { flags, rest, help } = parseArgs(command, tail, COMMANDS[command].options)
  if (help) { out(COMMANDS[command].help); return 0 }
  const json = flags.json === true
  const noWords = (hint = "") => { if (rest.length) throw new Stop(`roguescientist ${command} takes no arguments, and got ${quoted(rest.join(" "))}.${hint}`, 2) }

  switch (command) {
    case "help": {
      const about = rest[0]
      if (about === "blocks" && rest.length === 1) { out(BLOCKS_HINT + "\n"); return 0 }
      if (rest.length > 1 || (about !== undefined && !isCommand(about))) throw new Stop(`roguescientist help takes the name of one command (${listed(Object.keys(COMMANDS))}), and got ${quoted(rest.join(" "))}.`, 2)
      out(about ? COMMANDS[about].help : HELP)
      return 0
    }
    case "openrouter": {
      if (!rest.length) { out(COMMANDS.openrouter.help); return 0 }
      if (rest.length === 1 && rest[0] === "models") {
        for (const m of await freeOpenRouterModels()) say(m.id)
        return 0
      }
      if (rest.length !== 1 || rest[0] !== "login") throw new Stop(COMMANDS.openrouter.help, 2)
      say("Finish OpenRouter sign-in in your browser.")
      await connectOpenRouter()
      say("OpenRouter connected. Run roguescientist run --agent openrouter with your prompt.")
      return 0
    }
    case "nvidia": return keyCommand(rest, { name: "NVIDIA", agent: "nvidia", help: COMMANDS.nvidia.help, url: NVIDIA_KEYS_URL, env: () => (process.env.NVIDIA_API_KEY?.trim() ? "NVIDIA_API_KEY" : undefined), key: nvidiaKey, connect: connectNvidia, forget: forgetNvidiaKey, models: nvidiaModels })
    case "zai": return keyCommand(rest, { name: "Z.ai", agent: "zai", help: COMMANDS.zai.help, url: ZAI_KEYS_URL, env: () => (process.env.ZAI_API_KEY?.trim() ? "ZAI_API_KEY" : undefined), key: zaiKey, forget: forgetZaiKey, models: zaiModels,
      connect: async key => connectZai(key, await readYes("Is this key of a GLM Coding Plan? Press y for yes, any other key for a key paid from the balance of the account: ", process.env.ZAI_CODING_PLAN === "1") ? "coding" : "general") })
    case "huggingface": return keyCommand(rest, { name: "Hugging Face", agent: "huggingface", help: COMMANDS.huggingface.help, url: HF_TOKENS_URL, env: () => (process.env.HF_TOKEN?.trim() ? "HF_TOKEN" : undefined), key: huggingFaceKey, connect: connectHuggingFace, forget: forgetHuggingFaceKey, models: huggingFaceModels, word: "token" })
    case "groq": return keyCommand(rest, { name: "Groq", agent: "groq", help: COMMANDS.groq.help, url: GROQ_KEYS_URL, env: () => (process.env.GROQ_API_KEY?.trim() ? "GROQ_API_KEY" : undefined), key: groqKey, connect: connectGroq, forget: forgetGroqKey, models: groqModels })
    case "google": return keyCommand(rest, { name: "Google", agent: "google", help: COMMANDS.google.help, url: GOOGLE_KEYS_URL, env: googleKeyEnv, key: googleKey, connect: connectGoogle, forget: forgetGoogleKey, models: googleModels })
    case "version": noWords(); out(`${VERSION}\n`); return 0
    case "config": {
      const what = rest[0] ?? "check"
      if (rest.length > 1 || (what !== "path" && what !== "check")) throw new Stop(`roguescientist config takes path or check, and got ${quoted(rest.join(" "))}.`, 2)
      if (what === "path") {
        if (json) throw new Stop("roguescientist config path prints one line of text. --json goes with roguescientist config check.", 2)
        out(configPath() + "\n")
        return 0
      }
      const { loadConfig } = await import("./config/config")
      const loaded = loadConfig()
      const failed = loaded.issues.some(i => i.level === "error") ? 1 : 0
      if (json) { out(JSON.stringify({ path: loaded.path, exists: loaded.exists, issues: loaded.issues }, null, 2) + "\n"); return failed }
      say(`${tildify(loaded.path)}${loaded.exists ? "" : " (not created yet; defaults are in use)"}`)
      for (const i of loaded.issues) say(`  ${i.level === "error" ? "error  " : "warning"}  ${i.path || "(file)"}: ${i.message}`)
      if (!loaded.issues.length) say("  no problems found")
      return failed
    }
    case "status": noWords(); return status(json)
    case "goal": noWords(); return goalNow(json, typeof flags.as === "string" ? flags.as : undefined, flags.cwd ? directory(flags.cwd) : undefined)
    case "spent": noWords(); return spentNow(json)
    case "ideas": return ideasNow(rest.join(" "), typeof flags.as === "string" ? flags.as : undefined, json)
    case "path": return rest[0] === "end" || !rest[0] ? pathEnd(rest, typeof flags.as === "string" ? flags.as : undefined) : pathsNow(rest, typeof flags.as === "string" ? flags.as : undefined, json)
    case "survey": return survey(rest, typeof flags.as === "string" ? flags.as : undefined)
    case "score": return scoreCommand(rest, flags, json)
    case "think": return think(rest, { as: typeof flags.as === "string" ? flags.as : undefined, model: typeof flags.model === "string" ? flags.model : undefined, cwd: directory(flags.cwd) })
    case "paths": return pathsNow(rest[0] === "all" ? ["all"] : [], typeof flags.as === "string" ? flags.as : undefined, json)
    case "lines": return linesNow(rest[0], typeof flags.as === "string" ? flags.as : undefined, json)
    case "directions": return directionsNow(rest, typeof flags.as === "string" ? flags.as : undefined, json)
    case "sessions": {
      noWords(" To filter the list, use --search <text>.")
      const limit = flags.limit === undefined ? 30 : /^\d+$/.test(flags.limit as string) ? Number(flags.limit) : NaN
      if (!Number.isSafeInteger(limit) || limit < 1) throw new Stop(`--limit must be a whole number of 1 or more, not ${quoted(String(flags.limit))}.`, 2)
      if (flags.cwd !== undefined && !flags.here) throw new Stop("--cwd names the directory that --here means, so it needs --here: roguescientist sessions --here --cwd <dir>", 2)
      return sessions(flags, limit, json, typeof flags.cwd === "string" ? resolve(expandHome(flags.cwd)) : process.cwd())
    }
    case "run": {
      if (flags.agent && flags.provider && flags.agent !== flags.provider) throw new Stop("Choose one provider with --provider.", 2)
      // everything that can be wrong with the command line is found before the prompt is read or anything starts
      const how = { ...turnOptions(flags), cwd: directory(flags.cwd), agent: (flags.provider ?? flags.agent) as string | undefined, model: flags.model as string | undefined, json }
      const prompt = rest.join(" ").trim() || (process.stdin.isTTY ? "" : (await Bun.stdin.text()).trim())
      if (!prompt) throw new Stop('roguescientist run needs a prompt: roguescientist run "explain this repository"', 2)
      return turn({ ...how, prompt })
    }
    case "resume": {
      const id = rest[0], prompt = rest.slice(1).join(" ").trim()
      if (!id) throw new Stop("roguescientist resume needs a session id. List them with: roguescientist sessions", 2)
      if (!prompt) {
        // the interface takes its permission mode from the config: an option that would only look applied is refused
        const unused = ["permission", "allow-all", "json", "provider", "model"].filter(k => Object.hasOwn(flags, k)).map(k => `--${k}`)
        if (unused.length) throw new Stop(`Without a prompt, roguescientist resume opens the session in the interface, where ${listed(unused)} would have no effect.\nTo run a turn here instead, add the prompt: roguescientist resume ${plain(id)} "<prompt>"`, 2)
        return { open: id, cwd: directory(flags.cwd) }
      }
      if (flags.cwd !== undefined) throw new Stop("--cwd has no effect on roguescientist resume with a prompt: the session continues in the directory it was started in.", 2)
      return turn({ ...turnOptions(flags), cwd: process.cwd(), json, prompt, resume: id, agent: flags.provider as string | undefined, model: flags.model as string | undefined })
    }
  }
}

delete process.env.ROGUESCIENTIST_HUP_IGNORED // for this start only: a roguescientist started from inside this one is told by its own launcher

