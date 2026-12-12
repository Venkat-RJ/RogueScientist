/**
 * A search of the web for any agent, whatever its own service can do.
 *
 * Not every service a model is reached through has a search built in. So the search is Rogue Scientist's: an agent
 * asks for it as a tool, and it is carried by one of the signed-in services that can search. Which one is decided
 * at the moment of the search from what is so then: a service that is there, that the person did not exclude, and
 * that answers. One that fails (not signed in, at its limit) is passed over for the next, and what each said is
 * told when none of them searched.
 *
 * ROGUESCIENTIST_SEARCH limits the services to those it names ("claude-cli"), switches the search off ("off"), or
 * gives a simulated one that asks nothing of the web ("sim"). ROGUESCIENTIST_PROVIDERS holds here as for agents: a
 * service that is not loaded carries no search, so a test can never reach a real one.
 */
import { claudeSearchRoute } from "../providers/claude-search"
import type { Link } from "./store"

export interface Searched {
  links: Link[]
  /** What the search service wrote of what it found. */
  said: string
  /** The words it searched with, where it says them. */
  sent?: string
  model?: string
}
export interface SearchRoute {
  /** The service that carries the search, by the id it has as an agent ("claude-cli"). */
  id: string
  name: string
  /** Why this service cannot be asked now, or nothing when it can. */
  unready(): Promise<string | undefined>
  search(query: string, signal: AbortSignal): Promise<Searched>
}

/** A search that asks nothing of the web, for tests and for looking at the screen: "fail" in the words fails, "nothing" finds nothing. */
export const simSearchRoute: SearchRoute = {
  id: "sim", name: "Simulated search",
  async unready() { return undefined },
  async search(query) {
    if (/\bfail\b/i.test(query)) throw new Error("The simulated search failed, as asked.")
    const slug = query.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "search"
    const links = /\bnothing\b/i.test(query) ? [] : [1, 2, 3].map(n => ({ title: `Simulated result ${n} for ${query}`, url: `https://example.org/sim/${slug}/${n}` }))
    return { links, said: "A simulated search: nothing was asked of the web.", sent: query, model: "sim" }
  },
}

const named = (value: string | undefined) => value?.split(",").map(x => x.trim()).filter(Boolean) ?? []
/** The services that can carry a search here, in the order they are asked. */
export function searchRoutes(): SearchRoute[] {
  const wanted = named(process.env.ROGUESCIENTIST_SEARCH), loaded = named(process.env.ROGUESCIENTIST_PROVIDERS)
  if (wanted.includes("off")) return []
  if (wanted.includes("sim")) return [simSearchRoute]
  return [claudeSearchRoute].filter(r => (!wanted.length || wanted.includes(r.id)) && (!loaded.length || loaded.includes(r.id)))
}

/** No service searched: what each one said, in the order they were asked. */
export class NoSearch extends Error {}

/**
 * One search of the web, through the first service that answers. Says which service carried it, how long it took,
 * and what the services asked before it said.
 */
export async function searchWeb(query: string, signal: AbortSignal, routes: SearchRoute[] = searchRoutes()): Promise<{ route: SearchRoute; searched: Searched; seconds: number; passed: string[] }> {
  if (!routes.length) throw new NoSearch("No signed-in service that can search the web is available here.")
  const passed: string[] = []
  for (const route of routes) {
    const began = Date.now()
    try {
      const why = await route.unready()
      if (why) { passed.push(`${route.name}: ${why}`); continue }
      const searched = await route.search(query, signal)
      return { route, searched, seconds: Math.max(1, Math.round((Date.now() - began) / 1000)), passed }
    } catch (err) {
      if (signal.aborted) throw err
      passed.push(`${route.name}: ${(err as Error).message.replace(/\s+/g, " ").slice(0, 400)}`)
    }
  }
  throw new NoSearch(`No service searched the web. ${passed.join(" ")}`)
}
