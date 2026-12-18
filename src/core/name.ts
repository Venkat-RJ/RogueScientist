/** The product's name, as the interface and the messages to an agent say it. */
export const NAME = "Rogue Scientist"

/** The file an experiment writes its score to, in the directory of the conversation. */
export const SCORE_FILE = "roguescientist-score.jsonl"
/** The compute manager's conversation, by its title (collab/manager.ts). */
export const MANAGER_NAME = "compute-manager"
export const MANAGER_TITLE = `↳ ${MANAGER_NAME} · Compute for the research paths`
/** A conversation that is no research path, by its title: a mind that only thought (THOUGHT in collab/second.ts), the literature survey (SURVEY in prior/survey.ts) or the compute manager. */
export const OWN_START = /^↳ (fresh-mind|think-|prior-work · |compute-manager · )/
/** The name of the path in a helper's title ("↳ contact-lp · Try the..."), or nothing when it has none. */
export const pathOf = (title: string) => /^↳ ([a-z0-9][a-z0-9-]*) · /.exec(title)?.[1]
