// The kernel's modules, as the site chose them (docs/layers.md). kernel.json
// lists them by name; each is std/<name>/module.ts. Every build that makes a
// kernel (the browser's, Node's and Cloudflare's) uses this, so the import
// `virtual:kernel-modules` in src/kernel/kernel.ts is the listed modules, in
// order, and nothing else is built in. A name with no module.ts, or one
// listed twice, stops the build.
//
// Each module has a manifest beside it, std/<name>/module.json, which says
// what the module adds (the services it provides, the hooks it defines, the
// page commands, messages and doors it answers) and whether it starts with the
// kernel. The kernel reads the manifests, never the modules, as it starts: in
// the browser each module is a file of its own, fetched the first time
// something it adds is used (src/kernel/modules.ts), so an app downloads only
// the modules it uses. A module with no manifest, or a manifest with a key or
// value the kernel doesn't know, stops the build.
//
// A manifest also describes the methods of the services its module gives
// (`methods`: each one's arguments, what it returns, the permission it needs,
// and its `params` if agents may call it as a tool). The module's code reads
// them from there, so the two can't disagree. They stay out of the kernel's
// own file: from them the build makes the tool index, `virtual:tool-index`,
// which only what lists tools reads (std/tools/described.ts), so a list of
// tools starts no module. The two services of the core that are fetched when
// first used, authoring and net, are described the same way, in
// src/kernel/authoring.json and src/kernel/net.json. A module that starts
// with every kernel (`"starts": "always"`) is never waiting to start, so its
// methods stay in its code: in its manifest they would be read by nothing,
// and add to the kernel's own file.
//
// A module whose manifest says `"only": "server"` adds something only a
// space's server can use (a door). The browser's kernel is built without it:
// not its manifest, not a file to fetch. So such a module costs an app
// nothing, not even its name.
//
// kernel.json may also set the limits on hooks plugins define (`hooks`: see
// PLUGIN_HOOKS in src/kernel/hooks.ts), exported as `hookLimits`. A key the
// kernel doesn't know, or a value that isn't a whole number above 0, stops
// the build too: a site's settings are never quietly ignored.
//
// A project that has the platform as a dependency doesn't build a kernel: it
// uses the ones built here. So each carries a mark (STAMP) where the project's
// own kernel.json goes: scripts/project-kernel.mjs checks the project's file
// by the rules below and writes it after the mark in the project's copies of
// the kernels. A kernel with a kernel.json after its mark runs only the
// modules that one lists, with its hook limits; one with nothing after it (as
// built) runs this site's.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Plugin } from "vite";
import { checkSchema } from "./src/kernel/schema.ts";

const ID = "virtual:kernel-modules";
const TOOLS_ID = "virtual:tool-index";
/** The core's services whose code is fetched when first used (`later` in src/kernel/kernel.ts): each has src/kernel/<name>.json describing its methods. */
const CORE_LATER = ["authoring", "net"];
/** The mark in every built kernel that a project's own kernel.json goes after, as base64 (scripts/project-kernel.mjs). */
export const STAMP = "site:kernel.json=";
const NAME = /^[a-z][a-z0-9-]*$/;

/** What kernel.json may say. */
const KEYS = ["modules", "hooks"];
/** The hook limits a site may change, as PLUGIN_HOOKS names them. */
const HOOK_LIMITS = ["max", "defaultTimeoutMs", "timeoutMs", "agentTimeoutMs", "maxValue"];

function readKernelJson(root: string): Record<string, unknown> {
  const json = JSON.parse(readFileSync(resolve(root, "kernel.json"), "utf8")) as unknown;
  if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error("kernel.json must be an object");
  for (const key of Object.keys(json)) if (!KEYS.includes(key)) throw new Error(`kernel.json: ${JSON.stringify(key)} isn't a setting (it may have ${KEYS.join(" and ")})`);
  return json as Record<string, unknown>;
}

/** The hook limits kernel.json sets, checked: only those PLUGIN_HOOKS has, each a whole number above 0. */
export function hookLimits(root = process.cwd()): Record<string, number> {
  const { hooks } = readKernelJson(root);
  if (hooks === undefined) return {};
  if (!hooks || typeof hooks !== "object" || Array.isArray(hooks)) throw new Error("kernel.json: `hooks` must be an object of limits");
  for (const [key, value] of Object.entries(hooks)) {
    if (!HOOK_LIMITS.includes(key)) throw new Error(`kernel.json: hooks.${key} isn't a limit (they are ${HOOK_LIMITS.join(", ")})`);
    if (!Number.isSafeInteger(value) || (value as number) <= 0) throw new Error(`kernel.json: hooks.${key} must be a whole number above 0`);
  }
  const limits = hooks as Record<string, number>;
  if (limits.defaultTimeoutMs !== undefined && limits.timeoutMs !== undefined && limits.defaultTimeoutMs > limits.timeoutMs) throw new Error("kernel.json: hooks.defaultTimeoutMs can't be more than hooks.timeoutMs");
  return limits;
}

/**
 * The module names kernel.json lists, checked. `platform` is where the modules are when that isn't `root`:
 * a project's kernel.json lists modules of the platform it depends on.
 */
export function listedModules(root = process.cwd(), platform = root): string[] {
  const { modules } = readKernelJson(root);
  if (!Array.isArray(modules)) throw new Error("kernel.json needs a `modules` list");
  const seen = new Set<string>();
  for (const name of modules) {
    if (typeof name !== "string" || !NAME.test(name)) throw new Error(`kernel.json: ${JSON.stringify(name)} isn't a module name`);
    if (seen.has(name)) throw new Error(`kernel.json lists ${name} twice`);
    if (!existsSync(resolve(platform, "std", name, "module.ts"))) throw new Error(`kernel.json lists ${name}, but there is no std/${name}/module.ts`);
    seen.add(name);
  }
  return modules as string[];
}

/** What a module's manifest (std/<name>/module.json) may say: what the module adds, by name. */
const ADDS = ["services", "hooks", "commands", "messages", "doors"] as const;
/** When a module starts by itself: with every kernel, with a kernel that is for a space, or with one on a device where the person is signed in. Otherwise it starts when something it adds is first used. */
const STARTS = ["always", "space", "account"];
export interface ModuleManifest {
  services?: string[];
  hooks?: string[];
  commands?: string[];
  messages?: string[];
  doors?: string[];
  starts?: "always" | "space" | "account";
  only?: "server";
  /** The methods of the services it gives, by service: what the module's code hands the kernel as each service's `methods`. */
  methods?: Record<string, Record<string, MethodDoc>>;
}

/** A method as a manifest describes it: MethodDoc in src/kernel/remote.ts. */
export interface MethodDoc {
  args: string;
  returns: string;
  needs?: string;
  reviewed?: boolean;
  description: string;
  params?: { name: string; schema: Record<string, unknown>; optional?: boolean; names?: string; recordOf?: string }[];
  quiet?: boolean;
}

/** What a method's description must and may have, and each one's type. */
const METHOD: Record<string, { type: string; required?: boolean }> = {
  args: { type: "string", required: true },
  returns: { type: "string", required: true },
  description: { type: "string", required: true },
  needs: { type: "string" },
  reviewed: { type: "boolean" },
  quiet: { type: "boolean" },
  params: { type: "object" },
};
const PARAM: Record<string, { type: string; required?: boolean }> = {
  name: { type: "string", required: true },
  schema: { type: "object", required: true },
  optional: { type: "boolean" },
  names: { type: "string" },
  recordOf: { type: "string" },
};
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** Holds an object to a list of keys and their types: a key that isn't one of them, a wrong type or a missing one throws, saying where. */
function shaped(value: unknown, shape: Record<string, { type: string; required?: boolean }>, where: string): void {
  if (!isObject(value)) throw new Error(`${where} must be an object`);
  for (const [key, v] of Object.entries(value)) {
    if (!Object.hasOwn(shape, key)) throw new Error(`${where}: ${JSON.stringify(key)} isn't something it may say (it may have ${Object.keys(shape).join(", ")})`);
    if (typeof v !== shape[key].type || v === null) throw new Error(`${where}: ${key} must be ${shape[key].type === "object" ? "an object or a list" : `a ${shape[key].type}`}`);
  }
  for (const [key, { required }] of Object.entries(shape)) if (required && !Object.hasOwn(value, key)) throw new Error(`${where} needs ${key}`);
}

/**
 * The `methods` of a manifest, checked: each service is one of `services`, and each method says its args, what it
 * returns and a description, with nothing the kernel doesn't know. `file` names the manifest in what is thrown.
 */
export function describedMethods(methods: unknown, services: string[], file: string): Record<string, Record<string, MethodDoc>> {
  if (!isObject(methods)) throw new Error(`${file}: methods must be an object of services, each an object of its methods`);
  for (const [service, described] of Object.entries(methods)) {
    if (!services.includes(service)) throw new Error(`${file}: methods describes ${service}, which isn't one of its services (${services.join(", ") || "it lists none"})`);
    if (!isObject(described)) throw new Error(`${file}: methods.${service} must be an object of its methods`);
    for (const [method, doc] of Object.entries(described)) {
      const where = `${file}: methods.${service}.${method}`;
      shaped(doc, METHOD, where);
      const params = (doc as { params?: unknown }).params;
      if (params === undefined) continue;
      if (!Array.isArray(params)) throw new Error(`${where}: params must be a list`);
      params.forEach((param, i) => {
        shaped(param, PARAM, `${where}: params[${i}]`);
        // As a collection's schema is checked (src/kernel/schema.ts): a list of tools hands it to a model, and a call is checked against it.
        checkSchema(param.schema, `${where}: params[${i}].schema`);
      });
      const names = params.map((p) => p.name);
      if (new Set(names).size !== names.length) throw new Error(`${where}: params names an argument twice`);
      const late = params.findIndex((p, i) => p.optional && params.slice(i + 1).some((q) => !q.optional));
      if (late >= 0) throw new Error(`${where}: ${names[late]} is optional, but an argument after it isn't (only trailing arguments can be left out)`);
    }
  }
  return methods as Record<string, Record<string, MethodDoc>>;
}

/** A module's manifest, checked: only the keys above, each a list of names (and `starts` one of its values). */
export function moduleManifest(name: string, root = process.cwd()): ModuleManifest {
  const file = resolve(root, "std", name, "module.json");
  if (!existsSync(file)) throw new Error(`std/${name}/module.ts has no manifest: add std/${name}/module.json saying what it adds (docs/layers.md)`);
  const json = JSON.parse(readFileSync(file, "utf8")) as unknown;
  if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error(`std/${name}/module.json must be an object`);
  for (const [key, value] of Object.entries(json)) {
    if (key === "starts") {
      if (!STARTS.includes(value as string)) throw new Error(`std/${name}/module.json: starts must be ${STARTS.map((s) => JSON.stringify(s)).join(" or ")}`);
    } else if (key === "only") {
      if (value !== "server") throw new Error(`std/${name}/module.json: only must be "server" (a module the browser's kernel is built without), or left out`);
    } else if (key === "methods") {
      // A module that starts with every kernel is never waiting to start, so nothing would read its methods from here,
      // and it is part of the kernel's own file, which they would only add to: its code describes them.
      if ((json as ModuleManifest).starts === "always") throw new Error(`std/${name}/module.json: a module that starts with every kernel describes its methods in its code, not in methods here (they would add to the kernel's own file, and no list of tools reads them before it starts)`);
      describedMethods(value, ((json as ModuleManifest).services ?? []) as string[], `std/${name}/module.json`);
    } else if (!(ADDS as readonly string[]).includes(key)) throw new Error(`std/${name}/module.json: ${JSON.stringify(key)} isn't a setting (it may have ${[...ADDS, "starts", "only", "methods"].join(", ")})`);
    else if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || !v) || new Set(value).size !== value.length) throw new Error(`std/${name}/module.json: ${key} must be a list of names, each once`);
  }
  return json as ModuleManifest;
}

/** Every listed module's manifest, checked together: no two modules add the same thing. */
export function moduleManifests(root = process.cwd()): Record<string, ModuleManifest> {
  const manifests = Object.fromEntries(listedModules(root).map((name) => [name, moduleManifest(name, root)]));
  for (const key of ADDS) {
    const owner = new Map<string, string>();
    for (const [name, manifest] of Object.entries(manifests))
      for (const added of manifest[key] ?? []) {
        if (owner.has(added)) throw new Error(`std/${name}/module.json and std/${owner.get(added)}/module.json both add ${added} to ${key}`);
        owner.set(added, name);
      }
  }
  return manifests;
}

/** A core service's description (src/kernel/<name>.json), checked: `methods` for that one service, and nothing else. */
export function coreMethods(name: string, root = process.cwd()): Record<string, MethodDoc> {
  const file = `src/kernel/${name}.json`;
  if (!existsSync(resolve(root, file))) throw new Error(`The ${name} service is fetched when first used, so its methods are described in ${file}: that file is missing`);
  const json = JSON.parse(readFileSync(resolve(root, file), "utf8")) as unknown;
  if (!isObject(json) || Object.keys(json).join() !== "methods") throw new Error(`${file} must be { "methods": { "${name}": { … } } }`);
  const methods = describedMethods(json.methods, [name], file);
  if (!methods[name]) throw new Error(`${file} must describe ${name}`);
  return methods[name];
}

/** A method as a list of tools needs it: no more than a tool is made from. */
export type ToolDoc = Pick<MethodDoc, "returns" | "description" | "needs" | "reviewed" | "params">;

/**
 * The tool index: every method agents may call as a tool (one that describes its `params`) of every service whose
 * code isn't running until it is used, by service. The services of the modules `names` lists, and the core's two.
 * A list of tools reads a service that hasn't started from here, and so starts nothing (std/tools/described.ts).
 */
export function toolIndex(names: string[], manifests: Record<string, ModuleManifest>, root = process.cwd()): Record<string, Record<string, ToolDoc>> {
  const index: Record<string, Record<string, ToolDoc>> = {};
  const add = (service: string, methods: Record<string, MethodDoc>) => {
    const tools = Object.entries(methods)
      .filter(([, doc]) => doc.params)
      .map(([method, { returns, description, needs, reviewed, params }]) => [method, { returns, description, ...(needs === undefined ? {} : { needs }), ...(reviewed === undefined ? {} : { reviewed }), params }]);
    if (tools.length) index[service] = Object.fromEntries(tools);
  };
  for (const name of CORE_LATER) add(name, coreMethods(name, root));
  for (const name of names) for (const [service, methods] of Object.entries(manifests[name].methods ?? {})) add(service, methods);
  return index;
}

/**
 * `split`: each module is a file of its own that the kernel fetches when it is first used (the browser's kernel),
 * but for the ones whose manifests say they start with every kernel, which are part of the kernel's own file.
 * A module that is only for a server (`"only": "server"`) is left out of that kernel altogether.
 * Without it every module is part of the kernel's own file (a server's kernel, which starts them all).
 */
export function kernelModules({ split = false }: { split?: boolean } = {}): Plugin {
  return {
    name: "kernel-modules",
    resolveId: (id) => (id === ID || id === TOOLS_ID ? `\0${id}` : undefined),
    load(id) {
      if (id === `\0${TOOLS_ID}`) {
        const root = process.cwd();
        const listed = listedModules(root);
        const manifests = moduleManifests(root);
        for (const name of listed) this.addWatchFile(resolve(root, "std", name, "module.json"));
        for (const name of CORE_LATER) this.addWatchFile(resolve(root, "src", "kernel", `${name}.json`));
        // As a string the engine reads as JSON: quicker to start than the same text as code.
        return `export default JSON.parse(${JSON.stringify(JSON.stringify(toolIndex(listed.filter((name) => !split || manifests[name].only !== "server"), manifests, root)))});\n`;
      }
      if (id !== `\0${ID}`) return;
      const root = process.cwd();
      this.addWatchFile(resolve(root, "kernel.json"));
      const listed = listedModules(root);
      const manifests = moduleManifests(root);
      // The browser's kernel has no module that is only for a server.
      const names = listed.filter((name) => !split || manifests[name].only !== "server");
      for (const name of listed) this.addWatchFile(resolve(root, "std", name, "module.json"));
      const path = (name: string) => JSON.stringify(resolve(root, "std", name, "module.ts"));
      // A module that starts with every kernel is part of the kernel's own file even when the rest are split:
      // a file of its own would save no app a byte, and cost every first visit a request that can only be
      // made once the kernel has arrived (scripts/first-draw.mjs shows the round trip).
      const within = (name: string) => !split || manifests[name].starts === "always";
      const imports = names.map((name, i) => (within(name) ? `import m${i} from ${path(name)};` : "")).filter(Boolean);
      // What the kernel knows of a module before it runs: what it adds, never how its methods read (the tool index has those).
      const brief = ({ methods: _described, ...adds }: ModuleManifest) => adds;
      const entry = (name: string, i: number) =>
        `{ name: ${JSON.stringify(name)}, manifest: ${JSON.stringify(brief(manifests[name]))}, ${within(name) ? `module: m${i}` : `load: () => import(${path(name)}).then((m) => m.default)`} }`;
      // What a project wrote after the mark, if this copy of the kernel is a project's. The mark is read at
      // run time (never folded away by the build), so the text after it can change in the built file.
      const stamped = `const mark = ${JSON.stringify(STAMP)};\nconst own = mark.slice(${STAMP.length});\nconst site = own ? JSON.parse(atob(own)) : undefined;`;
      return `${imports.join("\n")}\n${stamped}\nconst all = [${names.map(entry).join(", ")}];\nexport default site ? all.filter((m) => site.modules.includes(m.name)) : all;\nexport const hookLimits = site ? site.hooks ?? {} : ${JSON.stringify(hookLimits(root))};\n`;
    },
  };
}
