// Listing tools starts nothing (docs/layers.md, "Methods in the manifest").
// An agent's tools are every service method its plugin may call. A kernel
// module that hasn't started has no methods to read, and listing tools once
// started every module to read them, so a page with an agent, or one open to
// outside agents, fetched and ran the whole kernel before its first view.
// Now a module describes its methods in its manifest, the build makes the
// tool index from the manifests, and a list of tools reads a waiting service
// from the index.
//
// Checked here, in a kernel of its own:
//
// - listing tools starts no module but `tools` itself, and calling one tool
//   starts the one module it belongs to;
// - the tools listed before any module started are the tools listed once
//   every module runs: same names, descriptions, arguments and reviews, so
//   nothing changes for an agent, and a method with `params` written in a
//   module's code (where the index can't see it) fails here;
// - the index is a file of its own, no part of the kernel's, and an app that
//   lists no tools never fetches it;
// - a manifest's `methods` the build doesn't understand stops it;
// - nothing in the kernel but its reference starts every module, and the
//   pages that once did (the front page, the Markdown editor, the reading
//   list) open without asking for the reference.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { coreMethods, describedMethods, moduleManifest, moduleManifests, toolIndex } from "../../vite.kernel-modules.ts";
import { watchErrors } from "../page-errors.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

/** Every .ts file under a folder of the repo, as paths from the repo's top. */
const sources = (dir) =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? sources(`${dir}/${entry.name}`) : entry.name.endsWith(".ts") ? [`${dir}/${entry.name}`] : []));

export default async function ({ check, context, URL: site, errors }) {
  const { modules } = JSON.parse(readFileSync(join(ROOT, "kernel.json"), "utf8"));
  const manifests = moduleManifests(ROOT);
  const inBrowser = modules.filter((name) => manifests[name].only !== "server");
  const index = toolIndex(inBrowser, manifests, ROOT);

  // ---- The manifests ----
  const outcome = (run) => {
    try {
      run();
      return "";
    } catch (error) {
      return error.message;
    }
  };
  const method = { args: "()", returns: "true", description: "Does it." };
  const refused = {
    unknownKey: outcome(() => describedMethods({ bus: { post: { ...method, permission: "bus" } } }, ["bus"], "x")),
    noDescription: outcome(() => describedMethods({ bus: { post: { args: "()", returns: "true" } } }, ["bus"], "x")),
    notItsService: outcome(() => describedMethods({ llm: { post: method } }, ["bus"], "x")),
    badParam: outcome(() => describedMethods({ bus: { post: { ...method, params: [{ name: "topic", type: "string" }] } } }, ["bus"], "x")),
    badSchema: outcome(() => describedMethods({ bus: { post: { ...method, params: [{ name: "kind", schema: { type: "string", enum: "csv" } }] } } }, ["bus"], "x")),
    listSchema: outcome(() => describedMethods({ bus: { post: { ...method, params: [{ name: "kind", schema: [] }] } } }, ["bus"], "x")),
    optionalFirst: outcome(() => describedMethods({ bus: { post: { ...method, params: [{ name: "a", schema: {}, optional: true }, { name: "b", schema: {} }] } } }, ["bus"], "x")),
  };
  check(
    "a manifest whose methods the build doesn't understand stops it: a key it doesn't know, a method with no description, a service the module doesn't list, an argument with no schema or a schema the kernel wouldn't take, an optional argument before a required one",
    /isn't something it may say/.test(refused.unknownKey) && /needs description/.test(refused.noDescription) && /isn't one of its services/.test(refused.notItsService) && /isn't something it may say/.test(refused.badParam) && /only trailing arguments/.test(refused.optionalFirst) && /enum must be a list/.test(refused.badSchema) && /schema must be an object/.test(refused.listSchema) && !outcome(() => describedMethods({ bus: { post: { ...method, needs: "bus", reviewed: true, params: [{ name: "topic", schema: { type: "string" } }] } } }, ["bus"], "x")),
    JSON.stringify(refused),
  );
  const always = modules.filter((name) => manifests[name].starts === "always");
  check(
    "a module that starts with every kernel keeps its methods in its code: its manifest has none, so they add nothing to the kernel's own file",
    always.length > 0 && always.every((name) => !manifests[name].methods),
    always.filter((name) => manifests[name].methods).join(", "),
  );
  check(
    "the core's services that are fetched when first used describe their methods beside their code, and the index has them",
    Object.keys(coreMethods("authoring", ROOT)).length > 0 && !!index.authoring?.save && !!index.net?.fetch && moduleManifest("router", ROOT).methods?.router?.go?.params?.length === 1 && !!index.router?.go,
    Object.keys(index).join(", "),
  );

  // ---- The build ----
  const assets = join(ROOT, "dist", "assets");
  const parts = join(ROOT, "dist", "platform", "parts.json");
  const built = existsSync(parts) ? JSON.parse(readFileSync(parts, "utf8")).files.filter((f) => f.startsWith("/assets/")).map((f) => f.slice("/assets/".length)) : [];
  const read = (pattern) => {
    const file = built.find((f) => pattern.test(f));
    return file ? readFileSync(join(assets, file), "utf8") : "";
  };
  const kernel = read(/^browser-[\w-]+\.js$/);
  // A description only a module's manifest has: the app maker's `save`.
  const words = manifests.maker.methods.maker.save.description.slice(0, 40);
  const holders = built.filter((f) => f.endsWith(".js") && readFileSync(join(assets, f), "utf8").includes(words));
  const indexFile = holders.find((f) => !/^kernel-/.test(f));
  check(
    "the tool index is a file of its own: the kernel's file has no method of a module that waits to start, and names no module's methods in the manifests it starts with",
    !!kernel && !kernel.includes(words) && !/manifest:\{[^}]*methods:/.test(kernel) && !!indexFile && holders.every((f) => f === indexFile || f.startsWith("kernel-maker-")),
    `held by: ${holders.join(", ") || "no file"}`,
  );
  const toolsFile = read(/^kernel-tools-[\w-]+\.js$/);
  const outsideFile = read(/^kernel-outside-[\w-]+\.js$/);
  const escaped = (indexFile ?? "none").replace(/[.]/g, "\\.");
  check(
    "the tools module fetches the index when tools are first listed, and the outside module, which lists them as it starts, brings it with its own file",
    new RegExp(`import\\("\\./${escaped}"\\)`).test(toolsFile) && !new RegExp(`from\\s*"\\./${escaped}"`).test(toolsFile) && new RegExp(`from\\s*"\\./${escaped}"`).test(outsideFile),
    `index file: ${indexFile}`,
  );

  // ---- Nothing but the reference starts every module ----
  const code = [...sources("src/kernel"), ...sources("std")].map((file) => [file, readFileSync(join(ROOT, file), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")]);
  const startsAll = code.filter(([, text]) => /\bkernelModules\.all\(|\bwhole\(\)/.test(text)).map(([file]) => file);
  const describes = code.filter(([file, text]) => /\bdescribing\(\)|\.describe\(\)|\bdescribe\(\)/.test(text) && !file.endsWith(".d.ts")).map(([file]) => file).sort();
  check(
    "only the kernel's reference starts every module: one place in the kernel does, and only the reference's own callers reach it (the kernel service, the reference command, the app maker's check of an agent file)",
    startsAll.join() === "src/kernel/kernel.ts" && describes.join() === ["src/kernel/kernel.ts", "src/kernel/services/index.ts", "src/kernel/services/kernel.ts", "std/maker/module.ts"].join(),
    `starts every module: ${startsAll.join(", ")}; asks for the reference: ${describes.join(", ")}`,
  );

  // ---- A kernel of its own: what listing and calling start ----
  const fresh = await context.browser().newContext();
  const page = await fresh.newPage();
  watchErrors(page, errors, "tool-index");
  // What the kernel itself fetched: its modules and parts (a page doesn't see a shared worker's requests).
  const fetchedFiles = async () => (await page.evaluate(() => window.__host.command("fetched"))).map((url) => new globalThis.URL(url).pathname);
  const running = async () => (await page.evaluate(() => window.__host.command("modules"))).filter((m) => m.running).map((m) => m.name).sort();
  const install = (src) => page.evaluate((source) => window.__host.command("install", source), src);
  const log = (id, prefix) =>
    page
      .waitForFunction(([i, p]) => window.__host.traces.findLast((e) => e.plugin === i && e.detail?.startsWith(p))?.detail, [id, prefix], { timeout: 15000 })
      .then((h) => h.jsonValue(), () => "")
      .then((text) => text.slice(prefix.length));
  // Every permission a method in the index needs, so the lister is offered every tool there is.
  const needs = [...new Set(Object.values(index).flatMap((service) => Object.values(service).map((doc) => doc.needs)).filter(Boolean))].map((need) => need.replace(/<[^>]+>/, need.startsWith("network:") ? "example.com" : "news")).sort();
  // Each tool by name with a short hash of all a model is told of it, in the order listed.
  const lister = (id) => `export const manifest = { id: '${id}', name: 'Tool lister', permissions: ${JSON.stringify(needs)} };
export default async (ctx) => {
  const hash = (text) => { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return (h >>> 0).toString(36); };
  try {
    const tools = await ctx.call('tools', 'list');
    ctx.log('listed ' + JSON.stringify(tools.map((t) => [t.service + '.' + t.name, hash(JSON.stringify(t))])));
  } catch (error) { ctx.log('listed failed: ' + error.message); }
};`;
  try {
    await page.goto(`${site}demos/habits/`);
    await page.waitForFunction(() => window.__host?.traces.some((e) => e.name === "kernel:start"), null, { timeout: 15000 });
    await page.waitForTimeout(500);
    const atStart = await running();
    const indexPath = `/assets/${indexFile}`;
    const fetchedAtStart = await fetchedFiles();
    check("an app that lists no tools never fetches the tool index", !!indexFile && !fetchedAtStart.includes(indexPath), fetchedAtStart.join(", "));

    const installed = await install(lister("tool-lister"));
    const first = await log("tool-lister", "listed ");
    const afterList = await running();
    const startedByList = afterList.filter((name) => !atStart.includes(name));
    const before = first.startsWith("[") ? JSON.parse(first) : [];
    const servicesListed = new Set(before.map(([name]) => name.split(".")[0]));
    const missing = Object.keys(index).filter((service) => !servicesListed.has(service));
    check(
      "listing tools starts no kernel module but tools itself, and still offers the methods of every module that hasn't started",
      installed?.ok !== false && before.length > 0 && startedByList.join() === "tools" && !missing.length,
      `started by the list: ${startedByList.join(", ") || "none"}; tools: ${before.length}; no tool from: ${missing.join(", ") || "none"}; ${first.slice(0, 200)}`,
    );
    const fetchedByList = (await fetchedFiles()).filter((file) => !fetchedAtStart.includes(file));
    check("the index is fetched when tools are first listed, with the tools module and nothing else", fetchedByList.includes(indexPath) && fetchedByList.every((file) => file === indexPath || /^\/assets\/kernel-tools-/.test(file)), fetchedByList.join(", "));

    await install(`export const manifest = { id: 'tool-caller', name: 'Tool caller', permissions: ['router'] };
export default async (ctx) => {
  try { ctx.log('called ' + JSON.stringify(await ctx.call('tools', 'call', 'router_current', {}))); } catch (error) { ctx.log('called failed: ' + error.message); }
};`);
    const called = await log("tool-caller", "called ");
    const afterCall = await running();
    const startedByCall = afterCall.filter((name) => !afterList.includes(name));
    check("calling one tool starts the one module it belongs to", /"path":"\/"/.test(called) && startedByCall.join() === "router", `started by the call: ${startedByCall.join(", ") || "none"}; ${called}`);

    // A tool the caller's manifest doesn't grant is refused before its module starts.
    await install(`export const manifest = { id: 'tool-refused', name: 'Tool refused', permissions: [] };
export default async (ctx) => {
  try { ctx.log('refused ' + JSON.stringify(await ctx.call('tools', 'call', 'maker_list', {}))); } catch (error) { ctx.log('refused failed: ' + error.message); }
};`);
    const refusedCall = await log("tool-refused", "refused ");
    check("a tool the caller's manifest doesn't grant isn't one of its tools, and asking for it starts nothing", /failed: No tool named maker_list/.test(refusedCall) && (await running()).join() === afterCall.join(), refusedCall);

    // Every module running: the same tools, to the letter.
    await page.evaluate(() => window.__host.command("reference"));
    const all = await running();
    await install(lister("tool-lister-after"));
    const second = await log("tool-lister-after", "listed ");
    const after = second.startsWith("[") ? JSON.parse(second) : [];
    const was = new Map(before);
    const now = new Map(after);
    const differ = [...new Set([...was.keys(), ...now.keys()])].filter((name) => was.get(name) !== now.get(name));
    check(
      "the tools listed before any module started are the tools listed once every module runs: same names, descriptions, arguments and reviews, in the same order",
      inBrowser.every((name) => all.includes(name)) && after.length > 0 && !differ.length && before.map(([name]) => name).join() === after.map(([name]) => name).join(),
      differ.length ? `differ (a method with params must be in its module.json, or src/kernel/<name>.json for the core's): ${differ.join(", ")}` : `before ${before.length}, after ${after.length}; not running: ${inBrowser.filter((name) => !all.includes(name)).join(", ")}`,
    );
    for (const id of ["tool-lister", "tool-lister-after", "tool-caller", "tool-refused"]) await page.evaluate((id) => window.__host.command("uninstall", id), id).catch(() => {});
  } finally {
    await fresh.close();
  }

  // ---- The pages that once started every module open without the reference ----
  for (const path of ["", "demos/markdown-editor/", "demos/reading-list/"]) {
    const own = await context.browser().newContext();
    const visit = await own.newPage();
    watchErrors(visit, errors, `tool-index ${path || "front page"}`);
    try {
      await visit.goto(`${site}${path}`);
      await visit.waitForFunction(() => window.__host?.traces.some((e) => e.name === "kernel:start"), null, { timeout: 15000 });
      await visit.waitForSelector("[data-key]", { timeout: 15000 }).catch(() => {});
      await visit.waitForTimeout(1500);
      const state = await visit.evaluate(() => window.__host.command("modules"));
      const waiting = state.filter((m) => !m.running).map((m) => m.name);
      const asked = await visit.evaluate(() => window.__host.traces.filter((e) => e.name === "kernel.reference").map((e) => e.plugin));
      check(
        `${path || "the front page"} opens without starting every kernel module: nothing asks for the reference, and the modules it doesn't use wait`,
        !asked.length && waiting.length >= 8,
        `asked for the reference: ${asked.join(", ") || "nobody"}; waiting: ${waiting.length} of ${state.length}`,
      );
    } finally {
      await own.close();
    }
  }
}
