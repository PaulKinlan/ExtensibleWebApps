// The kernel: Cordis core plus the bridge, the gate and the trace tap. It
// runs in a shared worker so every open tab talks to the same kernel, or in
// a dedicated worker where shared workers aren't available, or on a server
// as a space's kernel. An entry sets where (env.ts) before importing this:
// browser.ts in the browser.
//
// Nothing in here draws UI or knows about any app. It runs no plugins of its
// own: each page runs the ones it links (the notes app is site/workbench/plugins/notes.js,
// which only the workbench links).

import { part } from "./part";
import { Context } from "cordis";
import { env } from "./env";
import { defineHook, hooks, PLUGIN_HOOKS } from "./hooks";
import { Hosts } from "./hosts";
import { apps as makeApps } from "./apps";
import { makeRoutes, type RouteRequest, type RouteResponse } from "./routes";
import { catalog } from "./catalog";
import { changeLog } from "./changes";
import { allowed, reviews as makeReviews } from "./review";
import { grants } from "./gate";
import { readManifest, RESERVED } from "./manifest";
import { collections } from "./records";
import { RemotePlugins, standIn, type ServiceProvider } from "./remote";
import { loadServices } from "./services";
import { loadModules, SIGNED_IN, type Seams } from "./modules";
import modules, { hookLimits } from "virtual:kernel-modules";
import { secrets as makeSecrets } from "./secrets";
import { Store } from "./store";
import { switches } from "./switches";
import { isolateHost } from "./isolate-host";
import { agentFiles, asPlugin } from "./agents/linked";
import type { MovesStore } from "./moves";
import { record, recent, setSink, startedAt, tap } from "./trace";
import { checkApp, EVERYWHERE, userPlugins } from "./user-plugins";
import type { Opened } from "../shared/protocol";


const where = env();
const shared = where.kind === "shared";
// The limits on plugins' own hooks, as the site set them in kernel.json (checked by the build).
Object.assign(PLUGIN_HOOKS, hookLimits);

const root: any = new Context();
tap(root);

// Hooks the kernel defines here; its services define more, each collection has its own, and plugins define
// theirs in their manifests (`<plugin>:<key>`).
defineHook("debug:trace", { mode: "emit", needs: "debug:read", args: "[{ seq, at, kind, name, plugin?, trace?, ms?, detail? }]", description: "New trace events, in batches at most ten times a second. They name every plugin and what it did, so listening needs debug:read." });
defineHook("net:chunk", { mode: "emit", quiet: true, args: "{ streamId, chunk, done }", description: "Incremental text chunks of a streaming net.fetch call, delivered only to the caller." });

const hosts = new Hosts(where.kind);
setSink((events) => {
  // A page's tabs see its kernel's trace. A space's server keeps its own to itself: a member's debugger asks to hear
  // it (std/spaces/trace.ts), and other members' devices don't get it.
  if (hosts.mode !== "server") hosts.broadcast({ t: "trace", events });
  root.emit("debug:trace", events);
});

// The kernel's own mistakes go in the trace too, so a debug console can show them.
where.onError((name, detail) => record({ kind: "error", name, detail }));

// Wire up connections first, so no tab's connect event is missed.
// On a server, the kernel's own client that starts its plugins in isolates. It connects with the first
// client (or request), not as the kernel loads: on Cloudflare, a module's top level can't read storage.
let isolates = where.isolates;
const wake = () => {
  if (isolates) isolateHost(isolates, (own) => hosts.connect(own, { isolates: true }));
  isolates = undefined;
};
where.boot?.(wake);
where.connect((port) => {
  wake();
  hosts.connect(port);
});

// The data folder. Constructing it directly (rather than root.plugin) keeps it synchronous;
// it is still a Cordis service on root.
const store = new Store(root);

const log = changeLog(store);
const reviews = makeReviews(store, hosts, log);
const base = (instance: string) => instance.split("@")[0];

/** Asks the person to review a write by `instance`; throws unless they allow it. */
async function reviewed(instance: string, place: string, target: string, before: string, after: string, reason: unknown, dispatch: { trace?: string }, options: { once?: boolean } = {}) {
  const id = base(instance);
  const outcome = await reviews.ask(
    { plugin: id, instance, name: remote.installed.get(id)?.manifest.name ?? id, place, target, before, after, reason: String(reason ?? "").slice(0, 300), ...(options.once ? { once: true } : {}) },
    dispatch,
  );
  if (!allowed(outcome)) throw new Error(outcome === "rejected" ? "The person declined the change" : "Nobody answered the review, so nothing changed");
  return outcome;
}

// Services set here belong to a module made below; every other service is a file in services/.
const services: Record<string, ServiceProvider> = {};

/**
 * A core service whose code is fetched when it is first used: a stand-in whose `load` makes the real one and puts
 * it in the table (remote.ts awaits `load` before a call). Only for a service most apps never call.
 */
const later = (name: string, make: () => Promise<ServiceProvider>): ServiceProvider => {
  let loading: Promise<void> | undefined;
  return standIn(
    name,
    () =>
      (loading ??= part(`the ${name} service`, make).then(
        (made) => void (services[name] = made),
        (error) => {
          loading = undefined;
          throw error;
        },
      )),
  );
};

const remote = new RemotePlugins(root, hosts, services);
const secrets = makeSecrets(
  store,
  hosts,
  (instance) => remote.installed.get(base(instance))?.manifest.name ?? base(instance),
  (instance) => remote.installed.get(base(instance))?.origin,
);
services.secrets = secrets.service;
// net.fetch is fetched the first time a plugin makes a request through it (net.ts): most apps never do.
services.net = later("net", async () =>
  (await import("./net")).net(
    secrets,
    (instance) => remote.installed.get(base(instance))?.caps ?? new Set(),
    (instance, value, trace) => remote.emitTo(instance, "net:chunk", value, trace),
  ),
);
const plugins = catalog(remote, store, hosts, log, reviews);
remote.onDispose = (instance) => {
  reviews.cancelInstance(instance);
  secrets.cancelInstance(instance);
  // Kernel modules hear it as internal/stopped on their own context (root.on), so their listener goes with them.
  root.emit("internal/stopped", instance);
};
services.settings = plugins.service;
const records = collections(root, store, hosts, remote, reviewed);
const apps = makeApps(remote, hosts, plugins.isOff);
const userAdded = userPlugins(store, where.origin, where.kind === "server" ? undefined : where.space);
/**
 * Where the person moved plugins' views in each app (moves.ts). Most apps are opened with nothing moved, so the
 * code that reads, checks, applies and keeps moves is fetched when an app that has one opens, or the person
 * makes the first: until then all the core knows is that the app's file of moves isn't there, or is empty.
 */
let mover: MovesStore | undefined;
const moving = () => part("where you moved things", () => import("./moves")).then((m) => (mover ??= m.moves(store)));
const moved: MovesStore = {
  async get(app) {
    if (mover) return mover.get(app);
    const kept = await store.readJson<object | undefined>(`moves/${app.replace(/\//g, "~")}.json`, undefined);
    return kept && Object.keys(kept).length ? (await moving()).get(app) : {};
  },
  set: async (app, plugin, place, to) => (await moving()).set(app, plugin, place, to),
  // (Moves to apply came from `get`, which fetched the part.)
  apply: (places, moves) => (moves && mover ? mover.apply(places, moves) : places),
};
/**
 * Spaces (sync with a space, its server's apps, members' shared plugins and reviews) are the spaces module's
 * (std/spaces/module.ts): it answers `sync` messages and lends the core what a space adds, here.
 */
const seams: Seams = { messages: new Map(), space: {} };
const space = () => seams.space.current;

/** For each tab with an app open: the app's folder and the plugins its app.html links, to open it again. */
const openApps = new Map<string, { app?: string; links: { href: string; source: string }[] }>();
/** Each tab's address as it last sent it, for a module that starts later (loadModules' onLate). */
const addresses = new Map<string, { path: unknown; query: unknown; at: number; opening?: boolean }>();
/** Tabs whose app is still opening: their address waits for it (see the `url` message). */
const opening = new Map<string, Promise<void>>();
// The authoring service is what Customize works through (authoring.ts). Its code is fetched when it is first
// called (the panel opening), not with the kernel: until then a stand-in holds its place, as for a kernel module.
// Its hook is the kernel's from the start, so a checker can listen before anyone opens the panel.
defineHook("plugins:beforeAdd", {
  mode: "serial",
  timeoutMs: 2000,
  agentTimeoutMs: 20_000,
  onFailure: "open",
  args: "{ app, id, name, permissions, code, how, by }",
  description:
    "Before one of the person's own plugins is added or changed (how: save, add or pick), and before they see its review card: a checker gets its code and the permissions it asks for, and may return { block: reason } to stop it. by is the plugin that asked. It carries the code, so listening needs hook:intercept:plugins:beforeAdd.",
});
services.authoring = later("authoring", async () =>
  (await import("./authoring")).authoring(remote, apps, {
    check: (value, dispatch) => root.serial(dispatch, "plugins:beforeAdd", value),
    store,
    userAdded,
    appIn: (tab) => openApps.get(tab)?.app,
    ask: (request, dispatch) => reviews.ask(request, dispatch),
    reopen: (app) => reopen(app),
    turnOn: (ids) => plugins.turnOn(ids),
    shared: () => space()?.sharing,
    origin: where.origin,
    services: () => Object.keys(services),
    page: (tab, method, args, dispatch) => {
      const host = hosts.list.find((h) => h.tab === tab);
      if (!host) throw new Error("That tab has closed");
      return hosts.bridge("customize", method, args, dispatch, host);
    },
    unlock: async (app, plugin, place, on) => {
      const grant = `unlock:${app}#${place}`;
      if (on) await reviews.grant(plugin, grant);
      else await reviews.forget(plugin, grant);
      await reopen(app);
    },
    move: async (app, plugin, place, to) => {
      await moved.set(app, plugin, place, to);
      await reopen(app);
    },
  }),
);

/** A link's manifest (an agent file's is the one the kernel makes for it), or undefined for one that can't be read: opening it says why. */
const manifestOf = (link: { href: string; source: string; runner?: string }) => {
  try {
    return readManifest(asPlugin(link.href, link.source, link.runner));
  } catch {
    return undefined;
  }
};

/**
 * Opens an app in a tab: the plugins its app.html links, and the person's own plugins for it that are
 * on. The tab hears each plugin's places, and which locked places the person let it into.
 */
async function openApp(host: (typeof hosts.list)[number], links: { href: string; source: string; runner?: string }[], app?: string) {
  // A device new to a space gets what the space has before its app starts, so the app sees the space's data.
  // (The modules that start with the kernel are running by then: the spaces module, in a kernel for a space.)
  await kernelModules.ready;
  await space()?.ready?.();
  if (!hosts.list.includes(host)) return;
  /** The kernel modules some links' plugins say they use (their manifests' `services`) that aren't running yet, each starting. */
  const starting = (list: { href: string; source: string; runner?: string }[]) =>
    Promise.all(
      [...new Set(list.flatMap((link) => manifestOf(link)?.services ?? []))]
        .filter((name) => Object.hasOwn(services, name) && services[name].load)
        .map((name) => services[name].load?.().catch(() => undefined)),
    );
  // The app's own plugins' modules are fetched while what the person added to the app is read, not after: on a
  // visit answered from this device, those two waits one after the other were a sixth of the time to the first view.
  void starting(links);
  let mine: { href: string; source: string; everywhere?: boolean }[] = [];
  let ids = new Set<string>();
  let moves: Awaited<ReturnType<typeof moved.get>> = {};
  let components: { tag: string; html: string }[] = [];
  try {
    if (app !== undefined) {
      // (The folder for the plugins a person uses in every app is no app's own.)
      if (checkApp(app) === EVERYWHERE) throw 0;
      // In a space, the space hears which app is open, so the plugins of it that run on the server start there.
      space()?.use?.(app);
      // Four reads of the data folder, side by side.
      let added: { tag: string; html: string }[];
      [mine, ids, moves, added] = await Promise.all([userAdded.links(app), userAdded.ids(app), moved.get(app), userAdded.components(app)]);
      components = added.map(({ tag, html }) => ({ tag, html }));
    }
  } catch {
    app = undefined;
  }
  // An app that links an agent has the agent file reader fetched before its links are read (agents/linked.ts).
  // If it can't be fetched, each agent's link says so when it is read, and the rest of the app opens.
  const fetching = agentFiles([...links, ...mine]);
  if (fetching) {
    await fetching.catch((error) => record({ kind: "error", name: "agents:reader", detail: error instanceof Error ? error.message : String(error) }));
    if (!hosts.list.includes(host)) return;
  }
  openApps.set(host.tab, { app, links });
  // A person's plugin with the id of one the app links replaces it in this app: the app's copy isn't started.
  // (Turning theirs off, or removing it, brings the app's back.)
  const idOf = (link: { href: string; source: string; runner?: string }) => manifestOf(link)?.id;
  // One the person uses in every app gives way to the app's own plugin of that id: the app runs as its author wrote it.
  const own = new Set(links.map(idOf));
  mine = mine.filter((link) => !link.everywhere || !own.has(idOf(link)));
  const replaced = new Set(mine.map(idOf).filter((id): id is string => !!id));
  const linked: { href: string; source: string; runner?: string }[] = [...links.filter((link) => !replaced.has(idOf(link) ?? "")), ...mine];
  // A copy of a plugin with other code or from another address (the app's, where the person's now replaces it, or the person's, where
  // they turned it off) is stopped first, when only tabs with this app open use it: the new code then starts
  // under the same id. A copy another app still runs stays, and this one is refused as a clash, as before.
  if (app !== undefined) {
    for (const link of linked) {
      const id = idOf(link);
      const running = id ? remote.installed.get(id) : undefined;
      // The same code from the same address is the same plugin; the person's copy of the app's, with the same code but
      // its own templates beside it, isn't.
      if (!id || running?.origin !== "app" || (running.source === asPlugin(link.href, link.source, link.runner) && running.href === link.href)) continue;
      if (apps.tabsWith(id).every((tab) => tab === host.tab || openApps.get(tab)?.app === app)) remote.uninstall(id);
    }
  }
  // Every kernel module the app's plugins say they use (their manifests' `services`) is running before the first
  // plugin starts: a module that keeps what happens (history's undo list) misses nothing an earlier plugin did.
  await starting(linked);
  if (!hosts.list.includes(host)) return void openApps.delete(host.tab);
  const describe = (o: Opened): Opened => {
    if (!o.id) return o;
    const installed = remote.installed.get(o.id);
    // A plugin turned off (in the workbench, say) changes nothing in the page.
    const manifest = installed?.enabled ? installed.manifest : undefined;
    const unlocked = app ? reviews.grantsFor(o.id).flatMap((g) => (g.startsWith(`unlock:${app}#`) ? [g.split("#")[1]] : [])) : [];
    // The places the person moved go where they put them (moves.ts).
    const places = moved.apply(manifest?.places, moves[o.id]);
    const shifted = Object.keys(moves[o.id] ?? {}).filter((name) => manifest?.places?.[name] && places?.[name] !== manifest.places[name]);
    return { ...o, name: installed?.manifest.name, places, theme: manifest?.theme, unlocked, user: ids.has(o.id), ...(shifted.length && { moved: shifted }) };
  };
  await apps.open(host, linked, describe, components);
}

/** Opens an app again in every tab that has it open, after its user plugins or places changed. */
async function reopen(app: string) {
  // A change to a plugin the person uses in every app reaches every app that is open.
  const changed = (open?: { app?: string }): open is { app: string; links: { href: string; source: string }[] } => open?.app !== undefined && (app === EVERYWHERE || open.app === app);
  // Every tab lets go of what the app no longer links first, so nothing a plugin replaces is still held by another tab.
  for (const host of hosts.list) {
    const open = openApps.get(host.tab);
    if (changed(open)) apps.drop(host, [...open.links, ...(await userAdded.links(open.app).catch(() => []))]);
  }
  // One of the person's plugins that changed (other code, or kept in another folder now) while several apps run it
  // is stopped before any app opens again, when every tab that runs it is about to: the first to open then starts the
  // new one, in place of being refused because another app still held the old.
  const reopening = new Set(hosts.list.filter((host) => changed(openApps.get(host.tab))).map((host) => host.tab));
  for (const tab of reopening) {
    for (const link of await userAdded.links(openApps.get(tab)!.app!).catch(() => [])) {
      try {
        const source = asPlugin(link.href, link.source, link.runner);
        const id = readManifest(source).id;
        const running = remote.installed.get(id);
        if (running?.origin === "app" && (running.source !== source || running.href !== link.href) && apps.tabsWith(id).every((t) => reopening.has(t))) remote.uninstall(id);
      } catch {}
    }
  }
  for (const host of hosts.list) {
    const open = openApps.get(host.tab);
    if (changed(open)) {
      await openApp(host, open.links, open.app);
      // What the app links changed, and its plugins are running now: plugins.app() and llm.providers() answer differently.
      pluginSwitches.opened(host.tab);
    }
  }
}

// A plugin turned on or off anywhere: the tabs whose apps use it hear again, so its places come or go.
const notify = remote.onChange;
remote.onChange = (change, id) => {
  notify?.(change, id);
  if (change !== "enable" && change !== "disable") return;
  for (const host of hosts.list) {
    const open = openApps.get(host.tab);
    if (open && apps.linkedBy(host.tab)?.includes(id)) void openApp(host, open.links, open.app);
  }
};

const routes = makeRoutes(root, remote, shared, where.space);
// On a server, the host passes on HTTP requests for the routes its plugins added: public, so a form or a
// webhook can reach the space. A route that isn't there yet may be one a plugin of a space just woken is
// about to add, so the request waits while the space's apps are starting (and a little after), up to 10 s.
where.serve?.(async (request) => {
  wake();
  // A door the host let in (an MCP request from a member's agent, src/server/mcp.ts): the module that answers
  // it answers that door (ModuleKernel.door). Its plugins may still be starting, as for a route.
  if (typeof request.door === "string") {
    await kernelModules.door(request.door)?.catch(() => {});
    const answer = doors.get(request.door);
    if (!answer) return null;
    const deadline = Date.now() + 10_000;
    while (space()?.server?.starting() && Date.now() < deadline) await Promise.race([space()!.server!.settled(), new Promise((r) => setTimeout(r, 250))]);
    return (await answer(request)) as RouteResponse | null;
  }
  // A HEAD request is answered by a HEAD route if a plugin has one, else by its GET route.
  const keys = request.method === "HEAD" ? [`HEAD ${request.path}`, `GET ${request.path}`] : [`${request.method} ${request.path}`];
  const found = () => keys.find((key) => remote.routes.includes(key));
  const deadline = Date.now() + 10_000;
  let starting = !found() && space()?.server?.starting();
  while (!found() && Date.now() < deadline) {
    const finished = Number((await Promise.race([space()?.server?.settled(), new Promise<undefined>((r) => setTimeout(r, 250))])) ?? 0);
    starting = space()?.server?.starting();
    // Settled, and long enough since for a plugin's code to have added its routes: there's no such route.
    if (!starting && Date.now() - (finished || space()?.server?.finishedAt() || 0) > 3000) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const key = found();
  if (!key) return starting ? { status: 503, text: "The space is still starting: try again in a moment" } : null;
  return routes.answer({ ...request, method: key.slice(0, key.indexOf(" ")) });
});
remote.onManifest = records.register;
remote.readable = (instance, name) => {
  const owner = records.registry.get(name)?.owner;
  const plugin = remote.installed.get(base(instance));
  // A collection no plugin has made yet is readable by a plugin that may read it, so it can listen ahead.
  return !!plugin && (owner === plugin.id || grants(plugin.caps, `data:read:${name}`));
};
remote.collectionOwner = (name) => records.registry.get(name)?.owner;
services.data = records.service;
const pluginSwitches = switches(root, remote, apps);
services.plugins = pluginSwitches.service;

/**
 * The kernel's API reference, built from the registries above; the code that writes it is fetched only when
 * someone asks (reference.ts). It describes the whole kernel, so it first starts every module the site lists and
 * makes every service whose code waits to be used. Only the reference does that, and the reference is itself
 * asked for (a `kernel.reference` call, the `reference` page command), never part of an app opening. What lists
 * tools reads the tool index instead (std/tools/described.ts), and tests/checks/tool-index.mjs fails if
 * anything else starts the whole kernel.
 */
const describing = () => Promise.all([part("the kernel's reference", () => import("./reference")), kernelModules.all(), ...Object.values(services).map((s) => s.load?.().catch(() => {}))]).then(([made]) => made);
const describe = async () => (await describing()).reference(services, remote);

// The rest of the core's services are a file each in services/, found by name.
const parts = { root, store, hosts, remote, apps, reviewed, describe, collections: records, reviews, userAdded, moved, secrets, reopen, appIn: (tab: string) => openApps.get(tab)?.app, started: () => started };
Object.assign(services, loadServices(parts));
// Then the kernel modules the site lists in kernel.json (docs/layers.md): each may add services and page commands.
/** The page commands the kernel answers itself; a module's commands (loadModules) can't take these names. */
const CORE_COMMANDS = new Set(["changes", "fetched", "install", "modules", "reference", "reload", "restart-module", "route", "trace", "uninstall"]);

const commands = new Map<string, (arg: unknown) => unknown>();
/** What the modules answer at the server's doors (ModuleKernel.door). */
const doors = new Map<string, (request: RouteRequest) => Promise<RouteResponse | null> | RouteResponse | null>();
const kernelModules = loadModules(modules, parts, services, commands, doors, (name) => CORE_COMMANDS.has(name) || /^(user|place):/.test(name), seams, {
  // A space's server runs every module from the start. A browser's kernel starts each when it is first used
  // (modules.ts), so an app's kernel is the core and the modules that app uses.
  eager: where.kind === "server",
  space: where.kind !== "server" && !!where.space,
  // Signed in: a member of the space this kernel is for, or the account app left its mark on this device (std/account).
  account: async () => where.kind !== "server" && (!!where.space || (await store.readText(SIGNED_IN)) !== undefined),
  // A module that started after the tabs said where they are hears it now (the router keeps each tab's screen).
  onLate: () => {
    for (const host of hosts.list) {
      const at = addresses.get(host.tab);
      // One whose app is still opening has only said where it opens: the router keeps that, and raises nothing yet.
      if (at?.opening) root.emit("internal/screen", host, at.path, at.query, at.at);
      else if (at) root.emit("internal/url", host, at.path, at.query, openApps.get(host.tab)?.app, at.at);
    }
  },
});
// A space's server is nothing without its spaces: no module answering sync is a site that can't serve one. Fail, never go without.
if (hosts.mode === "server") void kernelModules.ready.then(() => {
  if (!seams.messages.has("sync")) record({ kind: "error", name: "kernel:no-spaces", detail: "This is a space's server, but kernel.json lists no module that answers sync (std/spaces)" });
});
// The person signed in on this device (the account module says so): the modules that wait for that start now.
root.on("internal/account", () => kernelModules.account());
// A plugin can't take a service's name as its id, whichever way the service was added.
for (const name of Object.keys(services)) RESERVED.add(name);


let started = false;
let loaded = false;
hosts.onHello = (host, folder) => {
  if (!started) {
    started = true;
    store.use(where.folder ?? folder);
    // Modules that wait for the data folder (the spaces module's sync with a space) start their part now.
    root.emit("internal/started");
    return;
  }
  remote.hostJoined(host);
};

hosts.onLeave = (host) => {
  remote.hostLeft(host);
  records.hostLeft(host);
  apps.hostLeft(host);
  root.emit("internal/left", host);
  openApps.delete(host.tab);
  addresses.delete(host.tab);
};

hosts.onSpawnerChange = (host) => {
  if (!host) return;
  if (!loaded) {
    loaded = true;
    // The kernel has no plugins of its own: a page links the ones it uses (the workbench links plugins/).
    void plugins.load([]);
  } else {
    record({ kind: "lifecycle", name: "spawner:handover", detail: host.tab });
    remote.spawnerChanged(host);
  }
};

hosts.onMessage = async (host, message) => {
  switch (message.t) {
    case "event":
      // What the person does waits until their app has opened and its plugins have started up. Its views are drawn
      // as each plugin starts (apps.ts), so they can press before the last has: a plugin or agent that checks what
      // the others do (a listener to data:beforeWrite, say) must be listening before anything they did is acted on.
      await opening.get(host.tab);
      if (message.owner === "review") return reviews.event(message.action, message.trace);
      if (message.owner === "secrets") return secrets.event(message.action, message.value);
      if (message.owner === "plugins") return void plugins.event(message.action, message.value, message.trace);
      {
        // The page may name a plugin rather than its instance (it tells a plugin its place changed): a tab-scoped one is this tab's.
        const owner = remote.live.has(message.owner) || message.owner.includes("@") ? message.owner : `${message.owner}@${host.tab}`;
        return remote.deliver(remote.live.has(owner) ? owner : message.owner, { t: "event", action: message.action, value: message.value, trace: message.trace });
      }
    case "spawned":
      // On a server only the kernel's own isolate host starts plugins; a member's client can't hand it one.
      if (hosts.mode === "server" && host !== hosts.spawner) return;
      return remote.attach(message.plugin, host, message.port);
    case "canvas":
      return remote.deliver(message.owner, { t: "canvas", id: message.id, canvas: message.canvas, theme: message.theme }, [message.canvas]);
    case "canvas:theme":
      return remote.deliver(message.owner, { t: "canvas:theme", theme: message.theme });
    case "bind":
      return records.bind(host, message.id, message.owner, message.collection);
    case "unbind":
      return records.unbind(host, message.id);
    case "record":
      // As for an event: a form's write waits for the app's last plugin, which may be the one that checks it.
      await opening.get(host.tab);
      return records.fromView(host, message.id, message.owner, message.collection, message.recordId, message.fields, message.trace);
    case "open": {
      // The tab's first screen waits for this, so router:changed knows the app and its plugins.
      let opened!: () => void;
      const mine = new Promise<void>((resolve) => (opened = resolve));
      opening.set(host.tab, mine);
      // The screen the tab opens at comes with the app, so a plugin that asks router.current() as it starts is told
      // that screen, not the app's front one. (It used to be known only from `url`, after the app had opened: a plugin
      // that started in between read "/", and could miss router:changed by listening a moment too late.)
      if (typeof message.path === "string" && !addresses.has(host.tab)) {
        addresses.set(host.tab, { path: message.path, query: message.query, at: Date.now(), opening: true });
        root.emit("internal/screen", host, message.path, message.query);
      }
      try {
        // An app's plugins may read collections whose owners aren't running: know those first.
        await agentFiles(message.plugins)?.catch(() => {});
        // Opened with ?reset: the app's plugins the person turned off come back on first.
        // Only plugins this app may load: not one whose id belongs to a different running plugin.
        if (message.reset) await plugins.turnOn(message.plugins.flatMap(({ href, source: linked, runner }) => {
          try {
            const source = asPlugin(href, linked, runner);
            const id = readManifest(source).id;
            const running = remote.installed.get(id);
            return !running || running.source === source ? [id] : [];
          } catch {
            return [];
          }
        }));
        await records.ready;
        // openApp checks the tab is still open: it may have closed while waiting.
        await openApp(host, message.plugins, message.app);
        // Its tab-scoped plugins may have started before the app said what it links: tell them it has.
        return pluginSwitches.opened(host.tab);
      } finally {
        // Once the plugins have finished starting up too: a worker says it is ready before its plugin's own first
        // line runs, and what the person did meanwhile (below) must find a plugin that checks it already listening.
        void remote.setUp().then(() => {
          opened();
          if (opening.get(host.tab) === mine) opening.delete(host.tab);
        });
      }
    }
    case "url":
      await opening.get(host.tab);
      if (hosts.list.includes(host)) addresses.set(host.tab, { path: message.path, query: message.query, at: Date.now() });
      // The router module, if the site runs it, keeps the screen with the tab and tells plugins (std/router/module.ts).
      return void root.emit("internal/url", host, message.path, message.query, openApps.get(host.tab)?.app);
    case "report":
      return record({ kind: "error", name: `page:${String(message.source).slice(0, 40)}`, detail: `tab ${host.tab}: ${String(message.text).slice(0, 2000)}` });
    case "command": {
      // The workbench asks for its plugins panel, which no app's page shows: it is drawn from now on (catalog.ts).
      if (message.name === "plugins-panel") {
        host.bench = true;
        plugins.drawAll();
        return hosts.send(host, { t: "command:result", id: message.id, value: true });
      }
      // A command that fails (its part of the kernel couldn't be fetched: part.ts) still answers, saying why, as the
      // panel's commands do: a page that asked is never left waiting.
      const value = await command(message.name, message.arg).catch((error: unknown) => ({ ok: false, error: error instanceof Error ? error.message : String(error) }));
      return hosts.send(host, { t: "command:result", id: message.id, value });
    }
    default: {
      // A message a module answers (ModuleKernel.message): `sync`, from a device in a space.
      const type = (message as { t: string }).t;
      // Its module may not be running yet: it starts, then answers.
      if (!seams.messages.has(type)) await kernelModules.message(type)?.catch(() => {});
      const answer = seams.messages.get(type);
      if (answer) return answer(host, message);
    }
  }
};

async function command(name: string, arg: unknown): Promise<unknown> {
  // A module's command starts its module, if it isn't running yet.
  if (!commands.has(name)) await kernelModules.command(name)?.catch(() => {});
  const added = commands.get(name);
  if (added) return added(arg);
  if (name === "reload") return remote.reload(String(arg));
  // Stops a kernel module and the ones that use it, then starts them again: what it added must come and go with it.
  if (name === "restart-module") return kernelModules.restart(String(arg)).then(() => ({ ok: true }), (error) => ({ ok: false, error: String(error?.message ?? error) }));
  // Which modules are running, for tests and developer tools: an app's kernel runs only the ones it uses.
  if (name === "modules") return kernelModules.state();
  // What the kernel fetched itself (the modules it started): on a first visit it did so before the service worker
  // was there to keep them, so the page asks and has them kept (src/host/service-worker.ts).
  if (name === "fetched") return (globalThis.performance?.getEntriesByType?.("resource") ?? []).map((entry) => entry.name).filter((url) => url.startsWith(`${where.origin}/`));
  if (name === "install") return plugins.install(String(arg));
  if (name === "uninstall") return plugins.remove(String(arg));
  if (name === "trace") return recent();
  if (name === "route") return routes.answer(arg);
  if (name === "changes") return log.list();
  // (One that fails is answered { ok: false, error } where commands are answered, like any other, so the page always hears back.)
  if (name.startsWith("user:") || name.startsWith("place:")) return customize(name, arg);
  if (name === "reference") {
    const { reference, toMarkdown } = await describing();
    const data = reference(services, remote);
    return { data, markdown: toMarkdown(data), live: toMarkdown(data, { live: true }) };
  }
  return undefined;
}

/**
 * The Customize panel's commands (`user:` the person's own plugins for an app, `place:` the places they let
 * plugins into): panel-commands.ts, fetched the first time one is run.
 */
let panel: Promise<(name: string, arg: unknown) => Promise<unknown>> | undefined;
const customize = async (name: string, arg: unknown): Promise<unknown> =>
  (
    await (panel ??= part("the part that changes your plugins", () => import("./panel-commands")).then(
      (m) => m.panelCommands({ userAdded, moved, reviews, remote, services, reopen, space }),
      (error) => {
        // A file that didn't load is asked for again by the next command.
        panel = undefined;
        throw error;
      },
    ))
  )(name, arg);

record({ kind: "lifecycle", name: "kernel:start", detail: { shared: "shared worker", dedicated: "dedicated worker", server: "space kernel" }[where.kind] });
