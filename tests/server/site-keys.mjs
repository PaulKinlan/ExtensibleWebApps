// The keys a site holds for its server plugins (deployment secrets) have a limit for each space and for
// all the spaces one account owns, counted with the accounts (src/server/auth/secret-use.ts), the same on
// every host: a space past its day's limit is refused with words that say what to do, a second space of
// the same owner doesn't start a fresh count, someone else's space is untouched, and the count outlives
// a restart. tests/fixtures/server-app/site-keys.js is the plugin that spends the key.
//
// The API is a stand-in that keeps what it was sent and repeats the key back, which the kernel must take out.

import { createServer } from "node:http";
import { secretCapsFrom, secretUse } from "../../src/server/auth/secret-use.ts";

/** The key the site holds. Only the API should ever be sent it. */
export const SITE_KEY = "sk-site-0123456789abcdefghijKLMNOP";
/** The limits the hosts are started with: small, so the checks reach them. */
export const SPACE_CAP = 3;
export const ACCOUNT_CAP = 5;

/** An API that keeps each request's Authorization header and says it back. */
export async function fakeApi() {
  const received = [];
  /** The path of each request, in order: a redirect that was followed would show as a second one. */
  const paths = [];
  const server = createServer((req, res) => {
    received.push(String(req.headers.authorization ?? ""));
    paths.push(req.url);
    req.resume();
    if (req.url === "/moved") return void req.on("end", () => res.writeHead(302, { location: "/v1/ask" }).end());
    req.on("end", () => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ heard: req.headers.authorization ?? "" })));
  });
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  const host = `127.0.0.1:${server.address().port}`;
  return {
    host,
    received,
    paths,
    /** What a host is started with: the key, the one host it may be sent to, and the limits. */
    vars: { EWA_SECRET_SITE_TEST: SITE_KEY, EWA_SECRET_SITE_TEST_HOSTS: host, DEPLOYMENT_SECRET_SPACE_DAILY_CAP: String(SPACE_CAP), DEPLOYMENT_SECRET_ACCOUNT_DAILY_CAP: String(ACCOUNT_CAP) },
    close: () => server.close(),
  };
}

/**
 * @param {string} base @param {(what: string, ok: unknown, detail?: string) => void} check
 * @param {() => any} person makes a new person @param {Function} device a device in a space (tests/server/run.mjs)
 * @param {Awaited<ReturnType<typeof fakeApi>>} api @param {() => Promise<string>} restart
 */
export async function siteKeyChecks(base, check, person, device, api, restart) {
  const first = await person().account("Keys One");
  const second = await person().account("Keys Two");
  await first.call("/auth/spaces", { name: "keys-a" });
  await first.call("/auth/spaces", { name: "keys-b" });
  await second.call("/auth/spaces", { name: "keys-c" });

  /** Opens the app in a space, so its server plugins start, and waits for the route. */
  const open = async (space, who) => {
    const d = await device(base, space, who.cookie);
    await d.hello();
    d.app("server-app");
    for (let i = 0; i < 50; i++) {
      const res = await fetch(`${base}/s/${space}/server-app/site-key`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).catch(() => undefined);
      const type = res?.headers.get("content-type") ?? "";
      void res?.body?.cancel();
      if (res?.ok && type.includes("application/json")) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    d.close?.();
  };
  const spend = async (space, path = "/v1/ask") => {
    const res = await fetch(`${base}/s/${space}/server-app/site-key`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: `http://${api.host}${path}` }) });
    return res.json().catch(() => ({ ok: false, error: `status ${res.status}` }));
  };

  await open("keys-a", first);
  await open("keys-b", first);
  await open("keys-c", second);
  const before = api.received.length;

  const a = [];
  for (let i = 0; i < SPACE_CAP + 1; i++) a.push(await spend("keys-a"));
  check(
    "site keys: a space's server plugin makes requests with a key the site holds, which only the API is sent, up to the space's limit for the day",
    a.slice(0, SPACE_CAP).every((r) => r.ok && r.status === 200 && !JSON.stringify(r).includes(SITE_KEY)) && api.received.slice(before).length === SPACE_CAP && api.received.slice(before).every((h) => h === `Bearer ${SITE_KEY}`),
    JSON.stringify(a).split(SITE_KEY).join("<the key>"),
  );
  const over = a[SPACE_CAP];
  check(
    "site keys: past the space's limit a request is refused before it is sent, with words that say whose limit, when it starts again and what to do",
    over.ok === false && over.error.includes(`The space keys-a has made ${SPACE_CAP} requests`) && /midnight UTC/.test(over.error) && /secrets\.request/.test(over.error) && /DEPLOYMENT_SECRET_SPACE_DAILY_CAP/.test(over.error) && api.received.length === before + SPACE_CAP,
    JSON.stringify(over),
  );

  // The owner's other space doesn't start from nothing: together they have the account's limit.
  const b = [];
  for (let i = 0; i < ACCOUNT_CAP - SPACE_CAP + 1; i++) b.push(await spend("keys-b"));
  const last = b.at(-1);
  check(
    "site keys: a second space of the same owner shares the account's limit, so making spaces doesn't make more requests",
    b.slice(0, -1).every((r) => r.ok) && last.ok === false && /one account's spaces may/.test(last.error) && /DEPLOYMENT_SECRET_ACCOUNT_DAILY_CAP/.test(last.error) && api.received.length === before + ACCOUNT_CAP,
    JSON.stringify(b),
  );
  const other = await spend("keys-c");
  check("site keys: someone else's space is not held back by another account's use", other.ok === true && api.received.length === before + ACCOUNT_CAP + 1, JSON.stringify(other));

  // A redirect would carry the key to an address nobody named: it is refused, not followed, on every host
  // (Cloudflare's fetch can't be told to fail on one, so the kernel takes it unfollowed and refuses it itself).
  const moved = await spend("keys-c", "/moved");
  check(
    "site keys: an API that answers with a redirect is not followed, and the plugin is told to ask for the address it ends at",
    moved.ok === false && /doesn't follow a redirect/.test(moved.error) && /302/.test(moved.error) && api.paths.at(-1) === "/moved",
    JSON.stringify(moved),
  );
  const sentSoFar = api.received.length;

  // The count is kept with the accounts, not in memory.
  base = await restart();
  await open("keys-a", first);
  const again = await spend("keys-a");
  check("site keys: the day's count outlives a restart of the server", again.ok === false && /most one space may/.test(again.error) && api.received.length === sentSoFar, JSON.stringify(again));

  // A mistyped limit is not "no limit": every request is refused, and the words name the setting.
  const bad = secretCapsFrom({ DEPLOYMENT_SECRET_SPACE_DAILY_CAP: "lots" });
  const kept = new Map();
  const files = { readText: async (path) => kept.get(path) ?? null, write: async (path, text) => void kept.set(path, text) };
  const counted = secretUse(files, async (space) => (space === "x" ? "owner-1" : null));
  const refused = await counted.use("x", bad);
  const usual = secretCapsFrom({});
  check(
    "site keys: a limit that isn't a whole number refuses every request and names the setting to fix; with none set, the usual limits apply; a space that doesn't exist gets nothing",
    typeof bad === "string" && refused === bad && /DEPLOYMENT_SECRET_SPACE_DAILY_CAP/.test(bad) && /whole number/.test(bad) && typeof usual === "object" && usual.space === 1000 && usual.account === 2000 && (await counted.use("x", usual)) === undefined && typeof (await counted.use("nowhere", usual)) === "string",
    JSON.stringify({ bad, usual }),
  );
  // A count on file that can't be read (cut short by a fault) is not a count of nothing: the keys are off for the day.
  kept.set("secret-use.json", '{"day":"20');
  const afterFault = secretUse(files, async () => "owner-1");
  const off = await afterFault.use("x", usual);
  const stillOff = await secretUse(files, async () => "owner-1").use("x", usual);
  check(
    "site keys: a count that can't be read turns the keys off until the day ends, with words that say so, and doesn't start every space again from nothing",
    typeof off === "string" && /off until midnight UTC/.test(off) && /secrets\.request/.test(off) && stillOff === off && JSON.parse(kept.get("secret-use.json")).unreadable === true,
    JSON.stringify({ off, stillOff }),
  );
  return base;
}
