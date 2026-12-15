import type { Effort, ModelCategory, PermissionMode } from "../core/types"

export interface EndpointConfig {
  name?: string
  base_url: string
  /** Name of the environment variable holding the key. Keys themselves never go in this file. */
  api_key_env?: string
  category?: ModelCategory
  /** Models to offer. If omitted Rogue Scientist asks the endpoint's /models. */
  models?: string[]
  /** Extra HTTP headers (no secrets; use api_key_env). */
  headers?: Record<string, string>
  context_window?: number
}
export interface AcpAgentConfig { name?: string; command: string; args?: string[]; env?: Record<string, string> }
export interface McpServerConfig { command: string; args?: string[]; env?: Record<string, string> }

/** A named role used by collaboration workflows. */
export interface AgentRoleConfig {
  /** Model provider ID for this Rogue Scientist role. */
  runtime: string
  model?: string
  instructions?: string
  permission_mode?: PermissionMode
}
export interface StepConfig {
  id?: string
  agent: string
  /** Prompt template. {{input}}, {{steps.<id>.output}}, {{diff}} are available. */
  task: string
  /** Steps sharing a `parallel` label run concurrently. */
  parallel?: string
  /** What to pass along explicitly: diff, input, or the id of an earlier step. Nothing is shared unless named here or in the template. */
  share?: string[]
  /** Re-run the `revise` step until the reviewer's final line matches this marker. */
  until?: string
  revise?: string
  optional?: boolean
}
export interface WorkflowConfig {
  description?: string
  /** shared: all agents work in the tab's directory. worktree: each writing agent gets its own git worktree. */
  isolation?: "shared" | "worktree"
  steps: StepConfig[]
  /** Allow agents to address each other with <roguescientist-message to="..."> blocks. */
  peer_messages?: boolean
  limits?: Partial<LimitsConfig>
}
/** A timer takes at most 2^31 - 1 ms and one set for longer fires at once. This is that bound in whole minutes: a limit in minutes above it is lowered to it. */
export const MAX_MINUTES = Math.floor((2 ** 31 - 1) / 60_000)
export interface LimitsConfig {
  /** Agents allowed to run a turn at the same time across Rogue Scientist. */
  max_concurrent_agents: number
  /** A single turn is cancelled after this many minutes, whatever runs in it. 0 disables (the default: training can take hours). */
  max_turn_minutes: number
  /** A turn is cancelled when nothing at all has come from the agent for this many minutes: no word, no tool output, no sign of a model call. 0 disables. */
  max_quiet_minutes: number
  /** Times a failed workflow step is retried. */
  max_retries: number
  /** Upper bound on agent-to-agent messages in one workflow run. */
  max_messages: number
  /** Upper bound on review/revise rounds. */
  max_review_rounds: number
  /** A workflow run is cancelled after this many minutes. 0 disables. */
  max_run_minutes: number
  /** Tool-call rounds allowed in one direct-model turn. */
  max_tool_rounds: number
}
/** What an agent does in research: see `research_roles`. */
export const RESEARCH_ROLES = ["both", "think", "paths", "off"] as const
export type ResearchRole = typeof RESEARCH_ROLES[number]
export interface Config {
  theme: string
  default_agent: string
  default_model?: string
  /** How hard every model Rogue Scientist starts is asked to think. A model that does not offer it runs at the nearest one below. */
  reasoning_effort: Effort
  permission_mode: PermissionMode
  /** Shown on first paint; false hides the mascot everywhere. */
  mascot: boolean
  /**
   * While an agent or a job is at work, the computer is kept from going to sleep (macOS). A Mac left alone slept 22
   * minutes into a run and through the hour of every research path (a live run, 2026-12-11; src/core/awake.ts).
   */
  keep_awake: boolean
  /**
   * Agents' commands, searches and jobs on this computer write only in their project, Rogue Scientist's home, the
   * temporary folders and the caches (macOS, src/core/sandbox.ts). What they read and the network are not fenced.
   */
  sandbox: boolean
  /** What a launch opens: a fresh conversation, or the tabs and panes from last time. */
  startup: "new" | "restore"
  /** The mode a new tab starts in. */
  default_mode: "general" | "laboratory"
  /** Whether an agent may ask Rogue Scientist to bring in another agent. ask: you approve each request. off: agents are not told they can. */
  helpers: "ask" | "off"
  /**
   * Agents kept for the fresh mind Rogue Scientist asks when a score has hardly moved: no research path is given to them and
   * the one that leads is not offered them. For an agent whose allowance is enough for a reply now and then and not
   * for a path. The person wanted Grok, on a plan that gives about 25 replies until it starts afresh, used as one
   * more fresh mind (2026-12-09).
   */
  thinks_only: string[]
  /**
   * What an agent does in research, where the person chose it: given research paths and asked to think ("both"),
   * asked to think and given no path ("think"), given paths and not asked ("paths"), or neither ("off"). An agent
   * with no word here is "think" when `thinks_only` names it and "both" otherwise. The person wanted, 2026-12-09,
   * every model able to think by default and each of them changeable: Codex set to think, Claude taken out of
   * research, and the same for the Gemini models.
   */
  research_roles: Record<string, ResearchRole>
  /**
   * What one model of an agent does in research, where the person set it apart from its agent: by agent, then by
   * model, one of the same four words. A model with no word here does what its agent does. The person wanted,
   * 2026-12-09, to set it by model in Claude and Codex too, for example every model of Claude to think except the
   * Sonnet models. Each model is named itself and no rule goes by a part of a name: a model the service adds later
   * would otherwise change what it does with nobody having chosen it.
   */
  model_roles: Record<string, Record<string, ResearchRole>>
  /**
   * The models an agent is asked on when it only thinks: at a plateau, before the first path, and by `roguescientist think`
   * with no model named. Each one named gives an answer of its own. An agent with no word here is asked on its
   * usual model (Claude on "fable" for the long question, Hugging Face on two models read from its price list).
   */
  think_models: Record<string, string[]>
  instructions?: string
  keys: Record<string, string>
  endpoints: Record<string, EndpointConfig>
  acp_agents: Record<string, AcpAgentConfig>
  mcp_servers: Record<string, McpServerConfig>
  agents: Record<string, AgentRoleConfig>
  workflows: Record<string, WorkflowConfig>
  limits: LimitsConfig
  /** Per-provider settings, e.g. providers.sim.enabled. */
  providers: Record<string, Record<string, unknown>>
}

export const DEFAULT_KEYS: Record<string, string> = {
  leader: "ctrl+g",
  palette: "ctrl+p",
  sessions: "f2",
  models: "f3",
  inbox: "f4",
  logs: "f5",
  help: "f1",
  cancel: "ctrl+c",
  newline: "ctrl+j",
  quit: "ctrl+q",
}

export const DEFAULT_LIMITS: LimitsConfig = {
  max_concurrent_agents: 24,
  max_turn_minutes: 0,
  max_quiet_minutes: 20,
  max_retries: 1,
  max_messages: 12,
  max_review_rounds: 2,
  max_run_minutes: 60,
  max_tool_rounds: 0,
}

export const DEFAULT_CONFIG: Config = {
  theme: "roguescientist",
  default_agent: "auto",
  reasoning_effort: "high",
  permission_mode: "allow-all",
  mascot: true,
  keep_awake: true,
  sandbox: true,
  startup: "new",
  default_mode: "general",
  helpers: "ask",
  // Grok on its small plan, and the services reached with a free allowance: the person's word, 2026-12-09
  thinks_only: ["grok-cli", "antigravity", "openrouter", "nvidia", "google", "zai", "groq", "huggingface"],
  research_roles: {},
  model_roles: {},
  think_models: {},
  keys: DEFAULT_KEYS,
  endpoints: {},
  acp_agents: {},
  mcp_servers: {},
  agents: {},
  workflows: {},
  limits: DEFAULT_LIMITS,
  providers: {},
}

/** Well-known OpenAI-compatible endpoints. OpenAI and Anthropic are built in. Additional presets can be enabled in Settings. */
export const ENDPOINT_PRESETS: Record<string, EndpointConfig> = {
  openai: { name: "OpenAI", base_url: "https://api.openai.com/v1", api_key_env: "OPENAI_API_KEY", category: "hosted" },
  anthropic: { name: "Anthropic", base_url: "https://api.anthropic.com/v1", api_key_env: "ANTHROPIC_API_KEY", category: "hosted" },
  google: { name: "Google Gemini", base_url: "https://generativelanguage.googleapis.com/v1beta/openai", api_key_env: "GEMINI_API_KEY", category: "hosted" },
  deepseek: { name: "DeepSeek", base_url: "https://api.deepseek.com/v1", api_key_env: "DEEPSEEK_API_KEY", category: "open-weight" },
  qwen: { name: "Qwen (DashScope)", base_url: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1", api_key_env: "DASHSCOPE_API_KEY", category: "open-weight" },
  kimi: { name: "Kimi (Moonshot)", base_url: "https://api.moonshot.ai/v1", api_key_env: "MOONSHOT_API_KEY", category: "open-weight" },
  ollama: { name: "Ollama", base_url: "http://localhost:11434/v1", category: "local" },
  lmstudio: { name: "LM Studio", base_url: "http://localhost:1234/v1", category: "local" },
  mlx: { name: "MLX server", base_url: "http://localhost:8080/v1", category: "local" },
}
