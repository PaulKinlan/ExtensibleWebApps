// How much of the keys the site holds (deployment secrets, src/kernel/secrets-managed.ts) one space, and
// one account's spaces together, may spend in a day. A space's kernel already counts for each of its
// plugins, but a limit a space counts for itself grows with every space someone makes: ten spaces, ten
// times the requests on the site's key. So the accounts count too, where every space's use is seen:
//
// - a space, all its plugins and keys together: 1000 requests a day (`DEPLOYMENT_SECRET_SPACE_DAILY_CAP`);
// - the spaces one account owns, together: 2000 a day (`DEPLOYMENT_SECRET_ACCOUNT_DAILY_CAP`).
//
// A day is a UTC day. The space's kernel asks before each request (`env().deploymentSecretUse`), on Node
// through serve.ts and on Cloudflare through the Worker, and a request past either limit is refused
// there with the words below, which the plugin gets as its error. A limit that isn't a whole number
// refuses every request, saying which setting to fix: a mistyped limit must not mean no limit.

import type { Files } from "../../seams/index.ts";

/** The most requests with the site's keys in a day, for one space and for one account's spaces together. */
export interface SecretCaps {
  space: number;
  account: number;
}

export const SPACE_DAILY_CAP = 1000;
export const ACCOUNT_DAILY_CAP = 2000;

/**
 * The limits a deployment set (the Worker's vars, or the Node server's environment), or the usual ones.
 * Given a setting that isn't a whole number, the answer is the words that say so.
 */
export function secretCapsFrom(vars: Record<string, unknown>): SecretCaps | string {
  const one = (name: string, usual: number): number | string => {
    const raw = vars[name];
    if (raw === undefined || raw === "") return usual;
    if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) return raw;
    if (typeof raw === "string" && /^\d{1,9}$/.test(raw.trim())) return Number(raw.trim());
    return `The site's keys can't be used until its setting ${name} is fixed: it must be a whole number of requests a day (0 turns the keys off), and it is ${JSON.stringify(raw)}. Whoever runs this site can change it; a plugin can ask the person for a key of their own instead, with secrets.request.`;
  };
  const space = one("DEPLOYMENT_SECRET_SPACE_DAILY_CAP", SPACE_DAILY_CAP);
  if (typeof space === "string") return space;
  const account = one("DEPLOYMENT_SECRET_ACCOUNT_DAILY_CAP", ACCOUNT_DAILY_CAP);
  if (typeof account === "string") return account;
  return { space, account };
}

/** What a plugin is told when a host couldn't ask the accounts: the request isn't sent, so a fault never means no limit. */
export const NOT_COUNTED = "This request with one of the site's keys wasn't sent, because the server couldn't count it against the day's limits just now. Try again in a moment; if it keeps happening, whoever runs this site should look at the server's log.";

/** What a plugin is told when the day's count on file couldn't be read. */
const UNREADABLE = "The site's keys are off until midnight UTC, because the server's count of today's requests with them couldn't be read, and a count that is lost must not become a count of nothing. Until then a plugin can ask the person for a key of their own, with secrets.request; whoever runs this site should look at the server's log.";

const FILE = "secret-use.json";
const WAY_OUT = "It starts again at midnight UTC. Until then a plugin can ask the person for a key of their own, with secrets.request, or whoever runs this site can raise";

/** Today's counts, kept with the accounts: by space, and by the account that owns each. */
interface Kept {
  /** The count on file couldn't be read: the keys are off until the day ends, since what was spent is unknown. */
  unreadable?: true;
  day: string;
  spaces: Record<string, number>;
  owners: Record<string, number>;
}

/**
 * The count, for the accounts to offer a host. `ownerOf` says whose a space is (null when there is no such space).
 * `use` counts one request by a space, or answers the words to refuse it with.
 */
export function secretUse(files: Files, ownerOf: (space: string) => Promise<string | null>) {
  let queue: Promise<unknown> = Promise.resolve();
  let kept: Kept | undefined;
  return {
    use(space: string, caps: SecretCaps | string): Promise<string | undefined> {
      const run = queue.then(async (): Promise<string | undefined> => {
        if (typeof caps === "string") return caps;
        const owner = await ownerOf(space);
        if (!owner) return "The site's keys are only for a space's plugins, and there is no such space";
        const day = new Date().toISOString().slice(0, 10);
        if (!kept || kept.day !== day) {
          const text = await files.readText(FILE);
          let saved: Partial<Kept> | null = null;
          let unreadable = false;
          try {
            saved = text ? (JSON.parse(text) as Partial<Kept>) : null;
            if (text && (!saved || typeof saved !== "object" || Array.isArray(saved))) unreadable = true;
          } catch {
            unreadable = true;
          }
          const counts = (value: unknown): Record<string, number> => Object.assign(Object.create(null), saved?.day === day && value && typeof value === "object" && !Array.isArray(value) ? value : {});
          // A count that can't be read (a file cut short) is not a count of nothing: a space past its limit would
          // start again. The keys are off for the rest of the day, which is written down, and start fresh tomorrow.
          if (unreadable) {
            kept = { unreadable: true, day, spaces: Object.create(null), owners: Object.create(null) };
            await files.write(FILE, JSON.stringify(kept));
          } else kept = { ...(saved?.unreadable === true && saved.day === day ? { unreadable: true as const } : {}), day, spaces: counts(saved?.spaces), owners: counts(saved?.owners) };
        }
        if (kept.unreadable) return UNREADABLE;
        const here = Number(kept.spaces[space]) || 0;
        const theirs = Number(kept.owners[owner]) || 0;
        if (here >= caps.space)
          return `The space ${space} has made ${caps.space} requests with this site's keys today, which is the most one space may. ${WAY_OUT} DEPLOYMENT_SECRET_SPACE_DAILY_CAP.`;
        if (theirs >= caps.account)
          return `The spaces that ${space}'s owner has have together made ${caps.account} requests with this site's keys today, which is the most one account's spaces may. ${WAY_OUT} DEPLOYMENT_SECRET_ACCOUNT_DAILY_CAP.`;
        kept.spaces[space] = here + 1;
        kept.owners[owner] = theirs + 1;
        await files.write(FILE, JSON.stringify(kept));
        return undefined;
      });
      queue = run.catch(() => {});
      return run;
    },
  };
}
