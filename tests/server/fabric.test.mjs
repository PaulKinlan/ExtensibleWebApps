// Fabric (src/server/cloudflare/fabric.ts) end to end on an in-memory SQLite: node --test tests/server/fabric.test.mjs
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { handleFabric, isFabricPath, LIMITS, sqlDatabase } from "../../src/server/cloudflare/fabric.ts";
import { buildFabricSnapshot } from "../../scripts/fabric-build.mjs";

const root = new URL("../../", import.meta.url).pathname;
const snapshot = mkdtempSync(join(tmpdir(), "fabric-"));
buildFabricSnapshot(root, snapshot);
test.after(() => rmSync(snapshot, { recursive: true, force: true }));

// Cloudflare Access as the Worker sees it: a signed token on the request, and the keys to check it.
const access = {
  ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com",
  ACCESS_AUD: "this-site",
  ACCESS_OWNERS: "Owner@site.test, agent.access",
};
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "k1" };
const realFetch = globalThis.fetch;
globalThis.fetch = (url) => {
  assert.equal(String(url), `https://${access.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
  return Promise.resolve(Response.json({ keys: [jwk] }));
};
test.after(() => (globalThis.fetch = realFetch));

const part = (value) => Buffer.from(value).toString("base64url");
function signIn(claims) {
  const body = [
    part(JSON.stringify({ alg: "RS256", kid: "k1" })),
    part(JSON.stringify({
      iss: `https://${access.ACCESS_TEAM_DOMAIN}`,
      aud: [access.ACCESS_AUD],
      exp: Date.now() / 1000 + 60,
      ...claims,
    })),
  ].join(".");
  const signature = sign("RSA-SHA256", Buffer.from(body), privateKey);
  return { "cf-access-jwt-assertion": `${body}.${part(signature)}` };
}
const owner = signIn({ email: "owner@site.test" });
const ownerForm = { ...owner, origin: "https://site.test" };
const agent = signIn({ common_name: "agent.access" });
const site = {
  name: "test",
  about: "A test site.",
  licence: "Apache-2.0",
  fork: "git clone",
  data: { description: "Data", links: { index: "/data.json" } },
  examplePath: "package.json",
};

function setup(options = {}) {
  const sqlite = new DatabaseSync(":memory:");
  const db = sqlDatabase({
    exec: (query, ...values) => ({
      toArray: () => {
        // node:sqlite binds ?1, ?2 by name, as D1 and Durable Objects do by position.
        const named = Object.fromEntries(values.map((v, i) => [`?${i + 1}`, v]));
        return sqlite.prepare(query).all(named);
      },
    }),
  });
  const host = {
    db,
    peer: "192.0.2.1",
    access,
    asset: (path) => {
      try {
        return Promise.resolve(new Response(readFileSync(join(snapshot, path))));
      } catch {
        return Promise.resolve(new Response(null, { status: 404 }));
      }
    },
    ...options,
  };
  const call = (path, init) =>
    handleFabric(new Request(`https://site.test/_fabric${path}`, init), site, host);
  const post = (path, body, headers = {}) => call(path, { method: "POST", body, headers });
  return { call, post, host, sqlite };
}

/** Calls one of the owner's tools as MCP; returns its result, or its error as `problem`. */
async function tool(post, name, args = {}, headers = agent) {
  const res = await post(
    "/admin/mcp",
    JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    { "content-type": "application/json", ...headers },
  );
  const { result } = await res.json();
  const [{ text }] = result.content;
  return result.isError ? { problem: text } : JSON.parse(text);
}

test("only /_fabric paths are Fabric's", () => {
  assert.ok(isFabricPath("/_fabric") && isFabricPath("/_fabric/inbox"));
  assert.ok(!isFabricPath("/_fabrics") && !isFabricPath("/"));
});

test("describes itself as text and as JSON", async () => {
  const { call } = setup();
  for (const accept of ["*/*", "text/html", "application/json"]) {
    const res = await call("", { headers: { accept } });
    assert.equal(res.headers.get("link"), '</_fabric>; rel="fabric"');
  }
  assert.match(await (await call("")).text(), /^Protocol: https:\/\/fabric\.stevekrouse\.com\/protocol$/m);
  const page = await (await call("", { headers: { accept: "text/html" } })).text();
  assert.ok(page.includes('<a href="https://fabric.stevekrouse.com/protocol">'));
  assert.ok(page.includes('<a href="https://site.test/_fabric/source/live">'));
  const about = await (await call("", { headers: { accept: "application/json" } })).json();
  assert.equal(about.source, `/_fabric/source/${about.version}`);
  assert.equal((await (await call("/data/live")).json()).index, "https://site.test/data.json");
  assert.equal((await call("/nothing")).status, 404);
  assert.equal((await call("/fork", { method: "DELETE" })).status, 405);
});

test("serves files that match their listed hash, and only listed files", async () => {
  const { call } = setup();
  const files = await (await call("/source/live")).json();
  const body = await (await call("/source/live/package.json")).text();
  assert.equal(createHash("sha256").update(body).digest("hex"), files["package.json"]);
  for (const path of ["../package.json", "%2e%2e/x", "node_modules/x", "__proto__", "%zz"]) {
    assert.equal((await call(`/source/live/${path}`)).status, 404, path);
  }
  assert.ok(!Object.keys(files).some((f) => f.startsWith("node_modules/") || f === ".dev.vars"));
});

test("a pull request is checked, then unlisted until the owner publishes it", async () => {
  const { call, post } = setup();
  const send = (changes) =>
    post("/pull-requests", JSON.stringify({ note: "Fix <b>it</b>\u202e", changes }));
  const old = '"type": "module"';
  assert.equal((await send([{ path: "package.json", old: "not there", new: "" }])).status, 422);
  assert.equal((await send([{ path: "../x", new: "" }])).status, 400);
  const res = await send([{ path: "package.json", old, new: "<script>alert(1)</script>" }]);
  assert.equal(res.status, 201);
  const { id, statusUrl } = await res.json();
  const status = new URL(statusUrl).pathname.slice("/_fabric".length);
  assert.equal((await (await call(status)).json()).status, "open");
  assert.equal((await call(`/pull-requests/${id}`)).status, 404);
  assert.deepEqual(await (await call("/pull-requests")).json(), []);

  const page = await (await call("/admin", { headers: owner })).text();
  assert.ok(!page.includes("<script>") && !page.includes("<b>it") && !page.includes("\u202e"));

  const form = new URLSearchParams({ pr: id, status: "accepted", answer: "Thanks", public: "on" });
  const saved = await post("/admin", form, ownerForm);
  assert.equal(saved.status, 303);
  assert.equal((await (await call(status)).json()).answer, "Thanks");
  assert.equal((await (await call(`/pull-requests/${id}`)).json()).status, "accepted");
});

test("a message is answered on its own address", async () => {
  const told = [];
  const { call, post } = setup({
    notify: (subject) => {
      told.push(subject);
      return Promise.reject(new Error("mail is down"));
    },
  });
  const res = await post("/inbox", "Hello?");
  assert.equal(res.status, 202);
  assert.equal(told.length, 1);
  const address = res.headers.get("location").slice("/_fabric".length);
  assert.equal((await call(address)).status, 202);
  const form = new URLSearchParams({ conversation: address.split("/")[2], text: "Hi" });
  await post("/admin", form, ownerForm);
  const answered = await call(address);
  assert.equal(answered.status, 200);
  assert.match(await answered.text(), /Owner, .*\nHi/);
  const etag = answered.headers.get("etag");
  assert.equal((await call(address, { headers: { "if-none-match": etag } })).status, 304);
  assert.equal((await call(`/inbox/${crypto.randomUUID()}`)).status, 404);
});

test("the owner page needs a valid sign-in for this site, and this site's own form", async () => {
  assert.equal((await setup({ access: undefined }).call("/admin", { headers: owner })).status, 404);
  assert.equal((await setup({ access: {} }).call("/admin", { headers: owner })).status, 404);
  const { call, post } = setup();
  const [head, , signature] = owner["cf-access-jwt-assertion"].split(".");
  const forged = part(JSON.stringify({ email: "owner@site.test" }));
  for (
    const headers of [
      {},
      { "cf-access-jwt-assertion": `${head}.${forged}.${signature}` },
      signIn({ email: "owner@site.test", aud: ["another-site"] }),
      signIn({ email: "owner@site.test", exp: 1 }),
      signIn({}),
    ]
  ) {
    assert.equal((await call("/admin", { headers })).status, 403);
    assert.equal((await post("/admin/mcp", "{}", headers)).status, 403);
  }
  assert.match(await (await call("/admin", { headers: owner })).text(), /owner@site\.test/);
  assert.equal((await call("/admin", { headers: agent })).status, 403);
  const form = new URLSearchParams({ pr: 1 });
  assert.equal((await post("/admin", form, { ...owner, origin: "https://evil.test" })).status, 403);
  assert.equal((await post("/admin", form, owner)).status, 403);
  assert.equal((await post("/admin", form, { ...agent, origin: "https://site.test" })).status, 403);
});

test("the owner is someone Access admits and the owner list names, and nobody when there is no list", async () => {
  const { ACCESS_OWNERS: _, ...noList } = access;
  const page = (owners, headers) =>
    setup({ access: owners === undefined ? noList : { ...noList, ACCESS_OWNERS: owners } })
      .call("/admin", { headers });
  const mcp = (owners, headers) =>
    setup({ access: { ...noList, ACCESS_OWNERS: owners } }).post("/admin/mcp", "{}", headers);
  const guest = signIn({ email: "guest@example.com" });
  const otherAgent = signIn({ common_name: "other.access" });

  // Admitted and listed, however the address is capitalised on either side.
  assert.equal((await page("owner@site.test", owner)).status, 200);
  assert.equal((await page("someone@example.com,OWNER@SITE.TEST", owner)).status, 200);
  assert.equal((await page("owner@site.test", signIn({ email: "Owner@Site.Test" }))).status, 200);

  // Admitted and not listed.
  const refused = await page("owner@site.test", guest);
  assert.equal(refused.status, 403);
  const refusedText = await refused.text();
  assert.match(refusedText, /not named as an owner/);
  assert.doesNotMatch(refusedText, /owner@site\.test/);
  assert.equal((await mcp("owner@site.test,agent.access", guest)).status, 403);
  assert.equal((await mcp("owner@site.test,agent.access", otherAgent)).status, 403);
  // An agent's service token is admitted by Access too, so it has to be named as well.
  assert.equal((await mcp("owner@site.test", agent)).status, 403);
  assert.notEqual((await mcp("owner@site.test,agent.access", agent)).status, 403);
  // Part of a listed name is not the name.
  assert.equal((await page("the-owner@site.test", owner)).status, 403);

  // No list, or one that can't be read: closed to everyone, and it says what to set.
  for (const owners of [undefined, "", " , ", "owner@site.test,everyone", "*", "owner@site.test;guest@example.com"]) {
    const closed = await page(owners, owner);
    assert.equal(closed.status, 403, `owners: ${owners}`);
    assert.match(await closed.text(), /Set the secret ACCESS_OWNERS/);
    assert.equal((await mcp(owners ?? "", agent)).status, 403);
  }
  // Someone Access did not admit learns nothing about the list.
  const stranger = await page(undefined, {});
  assert.equal(stranger.status, 403);
  assert.doesNotMatch(await stranger.text(), /ACCESS_OWNERS/);
});

test("the owner's agent reads, replies and records with tools, under its own name", async () => {
  const { call, post } = setup();
  const address = (await post("/inbox", "Hello?")).headers.get("location");
  const sent = await post(
    "/pull-requests",
    JSON.stringify({ note: "Fix", changes: [{ path: "new.txt", new: "x" }] }),
  );
  const { id, statusUrl } = await sent.json();

  const [thread] = await tool(post, "read_inbox");
  assert.equal(thread.waiting, true);
  assert.deepEqual(await tool(post, "reply", { ...thread, text: "Hi" }), { ok: true });
  const answered = await call(address.slice("/_fabric".length));
  assert.equal(answered.status, 200);
  assert.match(await answered.text(), /Owner's agent, .*\nHi/);
  assert.equal((await tool(post, "read_inbox"))[0].waiting, false);
  assert.ok((await tool(post, "reply", { conversation: "none", text: "Hi" })).problem);

  assert.deepEqual((await tool(post, "read_queue"))[0].files, ["new.txt"]);
  assert.equal((await tool(post, "read_pull_request", { id })).changes[0].new, "x");
  assert.ok((await tool(post, "read_pull_request", { id: 99 })).problem);
  assert.ok((await tool(post, "set_pull_request_status", { id, status: "gone" })).problem);
  await tool(post, "set_pull_request_status", { id, status: "accepted", answer: "Thanks" });
  await tool(post, "set_pull_request_status", { id, status: "merged" });
  const status = await (await call(new URL(statusUrl).pathname.slice("/_fabric".length))).json();
  assert.equal(status.status, "merged");
  assert.equal(status.answer, "Thanks");
  assert.equal(status.answeredBy, "owner-agent");
  assert.equal(status.public, false);
});

test("the tools speak MCP, and take only JSON from this site or from no page", async () => {
  const { call, post } = setup();
  const headers = { ...agent, "content-type": "application/json" };
  const ask = (message, more) =>
    post("/admin/mcp", JSON.stringify({ jsonrpc: "2.0", ...message }), { ...headers, ...more });
  const hello = await (await ask({ id: 1, method: "initialize" })).json();
  assert.match(hello.result.instructions, /owner's agent/);
  const { result } = await (await ask({ id: 2, method: "tools/list" })).json();
  assert.equal(result.tools.length, 5);
  assert.ok(result.tools.every((t) => t.inputSchema.type === "object" && !("run" in t)));
  assert.equal((await ask({ method: "notifications/initialized" })).status, 202);
  assert.equal((await (await ask({ id: 3, method: "nothing" })).json()).error.code, -32601);
  assert.equal((await ask({ id: 4, method: "ping" }, { origin: "https://evil.test" })).status, 403);
  assert.equal((await ask({ id: 5, method: "ping" }, { "content-type": "text/plain" })).status, 415);
  assert.equal((await post("/admin/mcp", "null", headers)).status, 400);
  assert.equal((await post("/admin/mcp", "x".repeat(LIMITS.ownerBytes + 1), headers)).status, 413);
  assert.equal((await call("/admin/mcp", { headers })).status, 405);
});

test("a table made before answers had an author gains the column", async () => {
  const { post, sqlite } = setup();
  sqlite.exec(`CREATE TABLE fabric_pull_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, base TEXT NOT NULL,
    note TEXT NOT NULL, changes TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open',
    is_public INTEGER NOT NULL DEFAULT 0, answer TEXT, sender TEXT NOT NULL,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`);
  assert.equal((await post("/pull-requests", "words")).status, 201);
  assert.equal((await tool(post, "read_queue"))[0].answeredBy, null);
});

test("size and rate limits hold, and addresses are stored only as hashes", async () => {
  const { post, host, sqlite } = setup();
  assert.equal((await post("/inbox", "x".repeat(LIMITS.messageBytes + 1))).status, 413);
  host.peer = "2001:db8::1";
  for (let i = 0; i < LIMITS.prsPerAddressPerDay; i++) {
    assert.equal((await post("/pull-requests", "words")).status, 201);
  }
  host.peer = "2001:db8:0:0:ffff::2"; // the same /64
  assert.equal((await post("/pull-requests", "words")).status, 429);
  host.peer = "2001:db8:0:1::1";
  assert.equal((await post("/pull-requests", "words")).status, 201);
  const rows = sqlite.prepare("SELECT DISTINCT sender FROM fabric_pull_requests").all();
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => /^[0-9a-f]{32}$/.test(r.sender)));
});
