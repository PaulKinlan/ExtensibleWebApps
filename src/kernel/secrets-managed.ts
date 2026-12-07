// Keys the site holds (deployment secrets): the half of secrets.ts that only a space's server uses, in a
// file of its own, so a browser's kernel never downloads it. A server plugin may use a key the site was
// given (`env().deploymentSecrets`) behind the same `secret:<name>` capability and host allowlist as a
// key a person typed. secrets.ts fetches this the first time such a key is asked about, and only where
// the host provides them.
//
// Three limits keep one key from being spent by one corner of the site, each counted for a day (UTC):
//
// - for each plugin in a space, here, in the space's own folder (500 a day unless the key says otherwise);
// - for the space as a whole, and
// - for all the spaces one account owns together, both kept by the host with the accounts
//   (`env().deploymentSecretUse`, src/server/auth/secret-use.ts), because a space can't count what
//   other spaces spend, and a limit a space counts for itself grows with every space someone makes.

import { env } from "./env";
import type { ManagedSecret } from "./secrets";
import type { Store } from "./store";
import { record } from "./trace";

const USAGE = "server/secrets-usage.json";
const DAILY_CAP = 500;
const NAME = /^[a-z][a-z0-9-]{0,40}$/;
const HOST = /^(?:[a-z0-9-]+\.)*[a-z0-9-]+(?::\d{1,5})?$/;

const base = (instance: string) => instance.split("@")[0];

export function managedSecrets(store: Store, originOf?: (plugin: string) => string | undefined) {
  /** The key the site holds by this name, if this plugin is one the site's own files gave the space. */
  async function managed(name: string, plugin?: string): Promise<ManagedSecret | undefined> {
    if (!NAME.test(name) || !plugin) return undefined;
    const where = env();
    const origin = originOf?.(base(plugin));
    if (where.kind === "server" ? origin !== "server" : origin !== "app" && origin !== "server") return undefined;
    const found = (await where.deploymentSecrets?.(name)) as { value?: unknown; hosts?: unknown; dailyCap?: unknown } | undefined;
    if (!found || typeof found.value !== "string" || !found.value || !Array.isArray(found.hosts)) return undefined;
    const allowed = found.hosts.filter((h): h is string => typeof h === "string").map((h) => h.trim().toLowerCase()).filter((h) => HOST.test(h));
    if (!allowed.length) return undefined;
    const cap = typeof found.dailyCap === "number" && Number.isFinite(found.dailyCap) && found.dailyCap >= 0 ? Math.floor(found.dailyCap) : undefined;
    return { value: found.value, hosts: allowed, managed: true, ...(cap !== undefined && { dailyCap: cap }) };
  }

  let usageQueue: Promise<void> = Promise.resolve();
  let usage: { day: string; used: Record<string, number> } | undefined;
  /** Counts one request by `plugin` with a key the site holds, or refuses it with words that say which limit was reached. */
  function countManaged(instance: string, trace?: string, cap = DAILY_CAP): Promise<void> {
    const id = base(instance);
    const run = usageQueue.then(async () => {
      const day = new Date().toISOString().slice(0, 10);
      if (!usage) {
        const s = await store.readJson<{ day?: string; used?: Record<string, number> }>(USAGE, {});
        usage = { day, used: Object.assign(Object.create(null), s?.day === day && s.used && typeof s.used === "object" && !Array.isArray(s.used) ? s.used : {}) };
      } else if (usage.day !== day) usage = { day, used: Object.create(null) };
      const n = Number(usage.used[id]) || 0;
      if (n >= cap) {
        record({ kind: "denied", name: "secret:limit", plugin: id, trace, detail: `${cap} a day` });
        throw new Error(`Plugin ${id} has reached the daily limit (${cap}) for deployment secrets`);
      }
      // The space's and its owner's limits, which the host counts: a request refused there isn't counted here.
      const refused = await env().deploymentSecretUse?.();
      if (refused) {
        record({ kind: "denied", name: "secret:limit", plugin: id, trace, detail: refused });
        throw new Error(refused);
      }
      usage.used[id] = n + 1;
      await store.writeJson(USAGE, usage).catch(() => {});
    });
    usageQueue = run.catch(() => {});
    return run;
  }

  return { managed, countManaged };
}
