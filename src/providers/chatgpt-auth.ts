import { createHash, randomBytes, randomUUID } from "node:crypto"
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { createRemoteJWKSet, jwtVerify } from "jose"
import lockfile from "proper-lockfile"
import { rogueScientistHome } from "../store/paths"
import { openSignInUrl } from "../ui/terminal-links"

const issuer = "https://auth.openai.com"
export const chatGPTResource = "https://api.openai.com/v1"
const direct = "chatgpt.tokens.use.direct"
const keys = createRemoteJWKSet(new URL("/.well-known/jwks.json", issuer))
const random = () => randomBytes(32).toString("base64url")
const folder = () => join(rogueScientistHome(), "chatgpt-auth")
interface Grant {
  client: string; subject: string; idToken: string; access: string; refresh: string; expires: number; scope: string
}
interface Registration { host: string; grant?: Grant }

async function read(): Promise<Registration | undefined> {
  try { return JSON.parse(await readFile(join(folder(), "registration.json"), "utf8")) }
  catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e }
}
async function save(record: Registration) {
  const tmp = join(folder(), randomUUID())
  await writeFile(tmp, JSON.stringify(record), { mode: 0o600, flag: "wx" })
  await rename(tmp, join(folder(), "registration.json"))
}
async function locked<T>(fn: () => Promise<T>) {
  const dir = folder()
  await mkdir(dir, { recursive: true, mode: 0o700 })
  await chmod(dir, 0o700)
  const release = await lockfile.lock(dir, { stale: 60_000, retries: { retries: 80, minTimeout: 100, maxTimeout: 500 } })
  try { return await fn() } finally { await release() }
}
async function exchange(params: Record<string, string>) {
  const res = await fetch(issuer + "/api/accounts/oauth/token", { method: "POST", redirect: "error",
    body: new URLSearchParams({ ...params, resource: chatGPTResource }), signal: AbortSignal.timeout(20_000) })
  const data = await res.json() as Record<string, unknown>
  if (!res.ok) throw new Error(data.error === "invalid_grant" ? "ChatGPT authorization expired. Continue with ChatGPT again." : `ChatGPT token exchange failed (HTTP ${res.status}).`)
  if (typeof data.access_token !== "string" || !data.access_token || typeof data.expires_in !== "number" || data.expires_in <= 0) throw new Error("ChatGPT returned an incomplete access token.")
  return { access: data.access_token, expires: Date.now() + data.expires_in * 1000,
    refresh: typeof data.refresh_token === "string" ? data.refresh_token : undefined,
    scope: typeof data.scope === "string" ? data.scope : undefined,
    idToken: typeof data.id_token === "string" ? data.id_token : undefined }
}
function checkScope(scope?: string) {
  if (!scope?.split(/\s+/).includes(direct)) throw new Error("ChatGPT plan usage was not granted to Rogue Scientist.")
}
export async function chatGPTAccess() {
  const record = await read()
  if (!record?.grant) throw new Error("Continue with ChatGPT to connect your subscription.")
  if (record.grant.expires > Date.now() + 60_000) return record.grant.access
  return locked(async () => {
    const latest = await read()
    const g = latest?.grant
    if (!latest || !g) throw new Error("Connect ChatGPT again.")
    if (g.expires > Date.now() + 60_000) return g.access
    const token = await exchange({ grant_type: "refresh_token", client_id: g.client, refresh_token: g.refresh })
    const scope = token.scope ?? g.scope
    checkScope(scope)
    await save({ ...latest, grant: { ...g, access: token.access, expires: token.expires, scope, refresh: token.refresh ?? g.refresh } })
    return token.access
  })
}
let pending: Promise<void> | undefined
export function connectChatGPT() {
  return pending ??= browserLogin().finally(() => { pending = undefined })
}
async function browserLogin() {
  const record = await locked(async () => {
    const old = await read()
    if (old) return old
    const fresh = { host: "urn:uuid:" + randomUUID() }
    await save(fresh)
    return fresh as Registration
  })
  const verifier = random(), state = random(), nonce = random()
  const result = Promise.withResolvers<{ code: string; client: string }>()
  let settled = false
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
    const url = new URL(req.url), p = url.searchParams
    if (req.method !== "GET" || url.pathname !== "/auth/callback" || p.get("state") !== state || settled) return new Response("Unknown sign-in request.", { status: 400 })
    settled = true
    const client = p.get("client_id") ?? record.grant?.client
    const code = p.get("code")
    if (p.has("error") || !client || client === "dynamic_agent_client" || !code || (record.grant && record.grant.client !== client))
      result.reject(new Error("ChatGPT authorization declined or incomplete."))
    else result.resolve({ client, code })
    return new Response("Return to Rogue Scientist for the sign-in result.", { headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } })
  } })
  const redirect = `http://127.0.0.1:${server.port}/auth/callback`
  const url = new URL("/api/accounts/authorize", issuer)
  url.search = new URLSearchParams({ response_type: "code", redirect_uri: redirect, client_id: record.grant?.client ?? "dynamic_agent_client",
    ...(record.grant ? {} : { agent_name_hint: "Rogue Scientist" }), ext_agent_host_id: record.host, scope: "openid profile email offline_access resource.invoke " + direct,
    resource: chatGPTResource, state, nonce, code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url") }).toString()
  const timer = setTimeout(() => result.reject(new Error("ChatGPT sign-in timed out.")), 600_000)
  try {
    const [{ client, code }] = await Promise.all([result.promise, openSignInUrl(url.href)])
    const token = await exchange({ grant_type: "authorization_code", client_id: client, code, code_verifier: verifier, redirect_uri: redirect })
    checkScope(token.scope)
    if (!token.refresh || !token.idToken) throw new Error("ChatGPT returned an incomplete registration.")
    const { payload } = await jwtVerify(token.idToken, keys, { issuer, audience: client, algorithms: ["RS256"], requiredClaims: ["exp", "sub", "nonce"] })
    if (payload.nonce !== nonce || !payload.sub || (record.grant && record.grant.subject !== payload.sub)) throw new Error("ChatGPT account validation failed.")
    const grant = { client, subject: payload.sub, idToken: token.idToken, access: token.access, expires: token.expires, refresh: token.refresh, scope: token.scope! }
    await locked(async () => {
      const latest = await read()
      if (latest?.host !== record.host || (latest.grant && (latest.grant.subject !== grant.subject || latest.grant.client !== client))) throw new Error("A different ChatGPT account was connected during sign-in.")
      await save({ ...latest, grant })
    })
  } finally { clearTimeout(timer); await server.stop(true) }
}
