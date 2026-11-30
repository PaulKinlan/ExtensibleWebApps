// Every host sends the site's page policy (public/_headers): Trusted Types,
// scripts only from the site's files, and the Permissions-Policy, on the front
// page, a folder's page, an app's page and an app opened in a space; and the
// plugin workers' runtime keeps its own policy alone, not joined with the
// pages'; and every file comes with a day of Strict-Transport-Security.
// tests/checks/page-policy.mjs and transport-security.mjs check the same against `vite preview`.

import { readdirSync } from "node:fs";

/** @param {string} base @param {(what: string, ok: unknown, detail?: string) => void} check @param {string} cookie a member of the space "family" */
export async function pagePolicyChecks(base, check, cookie) {
  const pages = ["/", "/docs/", "/demos/habits/app.html", "/s/family/demos/habits/app.html"];
  const seen = [];
  for (const path of pages) {
    const response = await fetch(`${base}${path}`, { headers: { cookie } }).catch(() => undefined);
    const csp = response?.headers.get("content-security-policy") ?? "";
    seen.push({ path, at: response && new URL(response.url).pathname, status: response?.status, csp: !!csp, permissions: !!response?.headers.get("permissions-policy") });
    void response?.body?.cancel();
    if (!/require-trusted-types-for 'script'/.test(csp) || !/script-src 'self'/.test(csp) || !response?.headers.get("permissions-policy")) {
      check("page policy: every page is sent with Trusted Types, its script sources and the Permissions-Policy", false, JSON.stringify(seen));
      return;
    }
  }
  check("page policy: every page is sent with Trusted Types, its script sources and the Permissions-Policy", true, JSON.stringify(seen));
  // And the day of https-only (Strict-Transport-Security), on pages and on every other file: this host alone, not preloaded.
  const files = ["/", "/demos/habits/app.html", "/s/family/demos/habits/app.html", "/platform/host.js", "/sw.js"];
  const transport = [];
  for (const path of files) {
    const response = await fetch(`${base}${path}`, { headers: { cookie } }).catch(() => undefined);
    transport.push([path, response?.headers.get("strict-transport-security") ?? ""]);
    void response?.body?.cancel();
  }
  check("page policy: every page and file is sent with a day of Strict-Transport-Security, for this host only", transport.every(([, value]) => value === "max-age=86400"), JSON.stringify(transport));
  const runtime = readdirSync("dist/assets").find((f) => /^runtime-[\w-]+\.js$/.test(f));
  const worker = await fetch(`${base}/assets/${runtime}`);
  const policy = worker.headers.get("content-security-policy") ?? "";
  void worker.body?.cancel();
  check("page policy: the plugin workers' runtime has its own policy, not the pages' joined to it", /connect-src 'none'/.test(policy) && !/trusted-types/.test(policy), policy);
}
