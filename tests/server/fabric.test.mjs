// Fabric (src/server/cloudflare/fabric.ts) end to end on an in-memory SQLite: node --test tests/server/fabric.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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

const TOKEN = "a-long-enough-owner-token";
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
    ownerToken: TOKEN,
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
const basic = { authorization: `Basic ${btoa(`me:${TOKEN}`)}` };

test("only /_fabric paths are Fabric's", () => {
  assert.ok(isFabricPath("/_fabric") && isFabricPath("/_fabric/inbox"));
  assert.ok(!isFabricPath("/_fabrics") && !isFabricPath("/"));
});

test("describes itself as text and as JSON", async () => {
  const { call } = setup();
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

  const page = await (await call("/admin", { headers: basic })).text();
  assert.ok(!page.includes("<script>") && !page.includes("<b>it") && !page.includes("\u202e"));

  const form = new URLSearchParams({ pr: id, status: "accepted", answer: "Thanks", public: "on" });
  const saved = await post("/admin", form, { ...basic, origin: "https://site.test" });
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
  await post("/admin", form, basic);
  const answered = await call(address);
  assert.equal(answered.status, 200);
  assert.match(await answered.text(), /Owner, .*\nHi/);
  const etag = answered.headers.get("etag");
  assert.equal((await call(address, { headers: { "if-none-match": etag } })).status, 304);
  assert.equal((await call(`/inbox/${crypto.randomUUID()}`)).status, 404);
});

test("the owner page needs the token, a long one, and this site's own form", async () => {
  assert.equal((await setup({ ownerToken: undefined }).call("/admin")).status, 404);
  assert.equal((await setup({ ownerToken: "short" }).call("/admin")).status, 404);
  const { call, post } = setup();
  assert.equal((await call("/admin")).status, 401);
  const wrong = { authorization: `Basic ${btoa("me:wrong")}` };
  assert.equal((await call("/admin", { headers: wrong })).status, 401);
  const evil = { ...basic, origin: "https://evil.test" };
  assert.equal((await post("/admin", new URLSearchParams({ pr: 1 }), evil)).status, 403);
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
