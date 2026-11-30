// A returning visitor can still add a plugin and a model after the site has been deployed again.
//
// A plugin from the site is only added if its file matches the fingerprint the site's plugin list
// (/packages/index.json) gives for it. Away from localhost the service worker answers a file it kept on an earlier
// visit from that copy, and one it never kept from the server (sw.js). So after a deploy that changed a plugin,
// a person who came before it can be handed the two from different versions of the site:
//
//   - the list kept from before (they had looked at the plugins), the plugin's file new (never fetched before);
//   - or the file kept from before (an app they opened links it), the list new.
//
// Neither is anything wrong, and both used to be refused with "its file isn't the one the site's plugin list
// describes". Now the kernel asks for both once more, as the server has them at that moment, before it refuses
// (src/kernel/user-plugin-changes.ts), and the worker lets such a request past what it kept. A file that really
// doesn't match the site's own list is refused as before, in words that say what to do.
//
// Two deploys, here, are one built site reached through a relay that, from a moment on, answers the changed
// plugins and the list that goes with them: what the second deploy of a site would serve at the same addresses.
// The site is at a name that isn't this machine's, as a visitor's would be, so the worker keeps files first.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { integrityOf } from "../../scripts/packages.mjs";
import { watchErrors } from "../page-errors.mjs";

const ROOT = new globalThis.URL("../../", import.meta.url);
const INDEX = "/packages/index.json";
/** A plugin of the registry, and a language model: each is one file, with none beside it. */
const PLUGIN = "/packages/clock/clock.js";
const MODEL = "/std/llm/openai-compatible.js";
const MARK = "\n// Changed by the second deploy.\n";
/** A plugin with a file beside it, which the second deploy gives another name. */
const WITH_FILE = "/std/hook-tracer.js";
const BESIDE = ["hook-tracer.html", "hook-tracer-view.html"];

export default async function ({ check, context, URL, errors }) {
  const target = new globalThis.URL(URL);
  const first = JSON.parse(readFileSync(new globalThis.URL(`dist${INDEX}`, ROOT), "utf8"));
  // The second deploy: both plugins' files changed, and the list says so.
  const changed = Object.fromEntries([PLUGIN, MODEL].map((path) => [path, readFileSync(new globalThis.URL(`.${path}`, ROOT), "utf8") + MARK]));
  // And a third whose file beside it was renamed: its own file names the new one, and the old address is gone.
  const beside = readFileSync(new globalThis.URL(`./std/${BESIDE[0]}`, ROOT));
  const renamed = readFileSync(new globalThis.URL(`.${WITH_FILE}`, ROOT), "utf8").replace(`files: ["${BESIDE[0]}"]`, `files: ["${BESIDE[1]}"]`) + MARK;
  // The fingerprint as the build makes it (scripts/packages.mjs), for a file beside it that isn't on disk under its new name.
  const renamedIntegrity = `sha256-${createHash("sha256").update(Buffer.from(renamed, "utf8")).update(Buffer.from(`\0${BESIDE[1]}\0${beside.byteLength}\n`, "utf8")).update(beside).digest("base64")}`;
  const second = {
    ...first,
    packages: first.packages.map((p) => (p.href in changed ? { ...p, integrity: integrityOf(new globalThis.URL(`.${p.href}`, ROOT), changed[p.href]) } : p.href === WITH_FILE ? { ...p, integrity: renamedIntegrity } : p)),
  };
  const before = Object.fromEntries(first.packages.filter((p) => p.href in changed).map((p) => [p.href, p.integrity]));
  /** deploy: which of the two the relay serves. wrongList: the second deploy's list names a fingerprint no file has. */
  const state = { deploy: 1, wrongList: false };
  const relay = createServer((req, res) => {
    const path = new globalThis.URL(req.url, "http://relay/").pathname;
    const send = (type, text) => res.writeHead(200, { "content-type": type, "cache-control": "no-cache" }).end(text);
    if (state.deploy === 2 && path in changed) return send("text/javascript", changed[path]);
    if (state.deploy === 2 && path === WITH_FILE) return send("text/javascript", renamed);
    if (state.deploy === 2 && path === `/std/${BESIDE[1]}`) return send("text/html", beside);
    if (state.deploy === 2 && path === `/std/${BESIDE[0]}`) return void res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
    if (state.deploy === 2 && path === INDEX) {
      const list = state.wrongList ? { ...second, packages: second.packages.map((p) => (p.href === PLUGIN ? { ...p, integrity: "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=" } : p)) } : second;
      return send("application/json", JSON.stringify(list));
    }
    const out = request({ hostname: target.hostname, port: target.port, path: req.url, method: req.method, headers: { ...req.headers, host: target.host } }, (answer) => {
      res.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(res);
    });
    out.on("error", () => res.destroy());
    req.pipe(out);
  });
  await new Promise((ready) => relay.listen(0, "127.0.0.1", ready));
  const SITE = `http://two-deploys.localhost:${relay.address().port}/`;
  const APP = "demos/habits";
  const browser = await context.browser().browserType().launch({ args: ["--host-resolver-rules=MAP two-deploys.localhost 127.0.0.1"] });

  /** A visitor: a browser of their own, at the app, with the service worker in control of the page and of its kernel. */
  const visitor = async (name) => {
    const own = await browser.newContext();
    const page = await own.newPage();
    watchErrors(page, errors, `two-deploys (${name})`);
    const open = async () => {
      await page.goto(`${SITE}${APP}/`);
      await page.waitForFunction(() => window.__host?.traces.some((e) => e.name === "plugin:ready") && navigator.serviceWorker.controller, null, { timeout: 20000 });
    };
    await open();
    return {
      page,
      open,
      /** Fetches a file from the page, as looking at the plugins or opening an app that links one does, and waits until the worker has kept it. */
      keep: (path) =>
        page.evaluate(async (path) => {
          await (await fetch(path)).text();
          for (let i = 0; i < 100 && !(await caches.match(path, { ignoreVary: true })); i++) await new Promise((r) => setTimeout(r, 50));
          return !!(await caches.match(path, { ignoreVary: true }));
        }, path),
      kept: (path) => page.evaluate(async (path) => (await caches.match(path, { ignoreVary: true }))?.text(), path),
      add: (arg) => page.evaluate((arg) => window.__host.command("user:add", arg), arg),
      /** The person's own copy of a plugin, as the kernel kept it, wherever under user/ it is. */
      own: (file) =>
        page.evaluate(async (file) => {
          const find = async (dir) => {
            for await (const [name, handle] of dir.entries()) {
              if (handle.kind === "file" && name === file) return (await handle.getFile()).text();
              const inside = handle.kind === "directory" ? await find(handle) : undefined;
              if (inside !== undefined) return inside;
            }
          };
          const root = await navigator.storage.getDirectory();
          return find(await root.getDirectoryHandle("user").catch(() => root));
        }, file),
      /** Whether the kernel said it fetched the two again (its trace reaches the page a moment after the answer). */
      revalidated: (id) => page.waitForFunction((id) => window.__host.traces.some((e) => e.name === "registry:revalidated" && e.plugin === id), id, { timeout: 5000 }).then(() => true, () => false),
    };
  };

  try {
    // ---- Before the deploy: three visitors, each with something different kept ----
    const looked = await visitor("the list kept");
    const listed = await visitor("the list kept, and passed on");
    const linked = await visitor("the file kept");
    const renamer = await visitor("a file kept that names one since renamed");
    const keptAll = (await looked.keep(INDEX)) && (await listed.keep(INDEX)) && (await linked.keep(MODEL)) && (await renamer.keep(WITH_FILE));
    check(
      "before the deploy, one visitor's service worker has kept the plugin list and another's a plugin's file",
      keptAll && JSON.parse((await looked.kept(INDEX)) ?? "{}").packages?.find((p) => p.href === PLUGIN)?.integrity === before[PLUGIN] && !(await linked.kept(INDEX)) && !(await looked.kept(PLUGIN)),
    );

    // ---- The site is deployed again, with both plugins changed ----
    state.deploy = 2;
    for (const who of [looked, listed, linked, renamer]) await who.open();

    // The list from before, the file new.
    const plugin = await looked.add({ app: APP, url: PLUGIN });
    check(
      "a plugin is added after a deploy changed it, though the plugin list kept on this device is the older one",
      plugin?.ok === true && (await looked.own("clock.js"))?.endsWith(MARK) && (await looked.revalidated("clock")),
      JSON.stringify(plugin).slice(0, 400),
    );
    // The same, with the fingerprint Customize read from the list it showed, which was the older one.
    const passed = await listed.add({ app: APP, url: PLUGIN, integrity: before[PLUGIN] });
    check("and when the page passes on the fingerprint from the older list it showed", passed?.ok === true && (await listed.own("clock.js"))?.endsWith(MARK), JSON.stringify(passed).slice(0, 400));
    // The file from before, the list new: a model, for every app.
    const model = await linked.add({ app: "_everywhere", url: MODEL });
    check(
      "a model is added after a deploy changed it, though its file kept on this device is the older one",
      model?.ok === true && (await linked.own("llm-openai-compatible.js"))?.endsWith(MARK) && (await linked.revalidated("llm-openai-compatible")),
      JSON.stringify(model).slice(0, 400),
    );
    // The plugin's file from before names a file beside it that the site no longer has: reading it fails, and it is read again.
    const moved = await renamer.add({ app: APP, url: WITH_FILE });
    check(
      "a plugin whose kept file names a file the deploy renamed is added, with the file it names now",
      moved?.ok === true && (await renamer.own("hook-tracer.js"))?.endsWith(MARK) && (await renamer.own(BESIDE[1])) !== undefined && (await renamer.revalidated("hook-tracer")),
      JSON.stringify(moved).slice(0, 400),
    );
    check("what was fetched again is what the service worker keeps from now on", (await linked.kept(MODEL))?.endsWith(MARK) && JSON.parse((await looked.kept(INDEX)) ?? "{}").packages?.find((p) => p.href === PLUGIN)?.integrity !== before[PLUGIN]);

    // ---- A file that really isn't the one the site's list describes is still refused ----
    state.wrongList = true;
    const stranger = await visitor("a list that is wrong");
    const refused = await stranger.add({ app: APP, url: PLUGIN });
    check(
      "a plugin whose file doesn't match the site's own list, fetched again, is refused in words that say what to do",
      refused?.ok === false && /Clock wasn't added/.test(refused.error ?? "") && /Reload the page and try again/.test(refused.error ?? "") && (await stranger.own("clock.js")) === undefined,
      JSON.stringify(refused).slice(0, 400),
    );
  } finally {
    await browser.close();
    relay.close();
  }
}
