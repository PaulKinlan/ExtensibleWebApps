// Who is calling the owner page, from Cloudflare Access.
//
// Access sits in front of /_fabric/admin and adds a signed token to each request it lets through.
// The signature is checked here, so an address that Access does not cover stays closed.
// ctx.access is not used because a Worker with static assets does not receive it.
//
//   ACCESS_TEAM_DOMAIN  such as "example.cloudflareaccess.com"
//   ACCESS_AUD          the Audience (AUD) tag of the Access application
//   ACCESS_OWNERS       who is the owner, separated by commas: an email address for a person, and a
//                       service token's Client ID (it ends ".access") for an agent
//
// Access admitting someone is not enough: they must be named in ACCESS_OWNERS too, so a policy
// that is widened later does not make everyone it admits the owner. With no list, nobody is.

export interface AccessConfig {
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ACCESS_OWNERS?: string;
}

// A person signs in with an email address. An agent sends a service token, which has none.
export type Role = "owner" | "owner-agent";
export interface Identity {
  role: Role;
  name: string;
  /** What ACCESS_OWNERS names: the email address in lower case, or the service token's Client ID. */
  id: string;
}

interface AccessKey extends JsonWebKey {
  kid?: string;
}

const KEYS_TTL_MS = 60 * 60 * 1000;
const KEYS_RETRY_MS = 60 * 1000;
let cache: { domain: string; keys: AccessKey[]; at: number } | null = null;

export function resetAccessCache(): void {
  cache = null;
}

export function isAccessConfigured(config: AccessConfig): boolean {
  return Boolean(config.ACCESS_TEAM_DOMAIN && config.ACCESS_AUD);
}

// The names in ACCESS_OWNERS, or what is wrong with it. A list that can't be read names nobody:
// one bad entry is not skipped, because the person who wrote it meant somebody.
export function readOwners(config: AccessConfig): { owners: Set<string> } | { problem: string } {
  const entries = (config.ACCESS_OWNERS ?? "").split(",").map((entry) => entry.trim().toLowerCase());
  if (entries.every((entry) => !entry)) return { problem: "ACCESS_OWNERS is not set" };
  const bad = entries.filter((entry) => !/^[^\s@]+@[^\s@]+$/.test(entry) && !/^\S+\.access$/.test(entry));
  if (bad.length) {
    const count = bad.length === 1 ? "One entry" : `${bad.length} entries`;
    return { problem: `${count} in ACCESS_OWNERS is neither an email address nor a Client ID` };
  }
  return { owners: new Set(entries) };
}

async function findKey(
  domain: string,
  kid: unknown,
  fetchImpl: typeof fetch,
): Promise<AccessKey | undefined> {
  const age = cache?.domain === domain ? Date.now() - cache.at : Infinity;
  const known = cache?.domain === domain ? cache.keys.find((k) => k.kid === kid) : undefined;
  if (known && age < KEYS_TTL_MS) return known;
  // Access replaces its keys from time to time, so an unknown one is worth another look.
  if (age < KEYS_RETRY_MS) return undefined;
  const res = await fetchImpl(`https://${domain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Access keys: HTTP ${res.status}`);
  const { keys = [] } = (await res.json()) as { keys?: AccessKey[] };
  cache = { domain, keys, at: Date.now() };
  return keys.find((k) => k.kid === kid);
}

function decodeBytes(part: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(part.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

function decodeJson(part: string): Record<string, unknown> {
  const value: unknown = JSON.parse(new TextDecoder().decode(decodeBytes(part)));
  if (!value || typeof value !== "object") throw new Error("Not an object");
  return value as Record<string, unknown>;
}

// Returns null for anything other than a valid token for this application.
export async function identify(
  request: Request,
  config: AccessConfig,
  fetchImpl: typeof fetch = (input, init) =>
    fetch(input, { signal: AbortSignal.timeout(5000), ...init }),
): Promise<Identity | null> {
  const { ACCESS_TEAM_DOMAIN: domain, ACCESS_AUD: aud } = config;
  const parts = (request.headers.get("cf-access-jwt-assertion") ?? "").split(".");
  if (!domain || !aud || parts.length !== 3) return null;
  try {
    const header = decodeJson(parts[0]);
    const claims = decodeJson(parts[1]);
    if (header.alg !== "RS256") return null;
    const jwk = await findKey(domain, header.kid, fetchImpl);
    if (!jwk) return null;
    const algorithm = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
    const key = await crypto.subtle.importKey("jwk", jwk, algorithm, false, ["verify"]);
    const signed = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    if (!(await crypto.subtle.verify(algorithm.name, key, decodeBytes(parts[2]), signed))) {
      return null;
    }

    const now = Date.now() / 1000;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.includes(aud) || claims.iss !== `https://${domain}`) return null;
    if (typeof claims.exp !== "number" || claims.exp <= now) return null;
    if (typeof claims.nbf === "number" && claims.nbf > now + 60) return null;

    if (typeof claims.email === "string" && claims.email) {
      return { role: "owner", name: claims.email, id: claims.email.toLowerCase() };
    }
    if (typeof claims.common_name === "string" && claims.common_name) {
      return { role: "owner-agent", name: "Owner's agent", id: claims.common_name.toLowerCase() };
    }
    return null;
  } catch {
    return null;
  }
}
