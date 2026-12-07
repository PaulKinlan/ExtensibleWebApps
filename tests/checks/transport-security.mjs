// Strict-Transport-Security (public/_headers): every file the site sends says "come back over https for
// the next day", for this host only. These hold it to exactly that: sent once, for every path, one day,
// with no includeSubDomains and no preload. Those two reach every other host under the domain and a list
// built into browsers, so they are the domain owner's decision, not something a change here slips in.
// tests/server/page-policy.mjs checks the Node and Cloudflare hosts send it too.
import { readFileSync } from "node:fs";

const ROOT = new globalThis.URL("../../", import.meta.url);

export default async function ({ check, context, URL }) {
  const headers = readFileSync(new globalThis.URL("public/_headers", ROOT), "utf8");
  const rules = [...headers.matchAll(/^(\/[^\n]*)\n((?:[ \t]+[^\n]+\n?)+)/gm)].map((m) => ({ path: m[1].trim(), body: m[2] }));
  const sent = rules.flatMap((r) => [...r.body.matchAll(/^\s*Strict-Transport-Security:\s*(.*)$/gim)].map((m) => ({ path: r.path, value: m[1].trim() })));
  check("_headers sends Strict-Transport-Security once, for every path (a second rule would be joined to the first on Cloudflare)", sent.length === 1 && sent[0].path === "/*", JSON.stringify(sent));
  const value = sent[0]?.value ?? "";
  check(
    "Strict-Transport-Security is one day for this host only: no includeSubDomains and no preload, which are the domain owner's to decide",
    value === "max-age=86400" && !/includeSubDomains|preload/i.test(headers.replace(/^#.*$/gm, "")),
    value,
  );
  // The development and preview servers send it as Cloudflare and the Node server do, on pages and on other files.
  const got = await Promise.all(["", "demos/habits/app.html", "platform/host.js", "sw.js"].map((p) => context.request.get(`${URL}${p}`).then((r) => [p || "/", r.headers()["strict-transport-security"] ?? ""])));
  check("vite preview sends Strict-Transport-Security with pages and with other files", got.every(([, v]) => v === "max-age=86400"), JSON.stringify(got));
}
