// The host: the only code on the main thread. It draws the views plugins
// send into the page's <slot name> elements, turns the person's actions into
// events, creates plugin workers when it is the spawner tab, and bridges APIs
// that only exist in a page (Web Audio here). It runs no plugin code.
//
// The page is an app: an app.html that links its plugins with
// <link rel="plugin" href="…">. The host fetches each one and asks the
// kernel to run it, along with the plugins the person added to this app
// themselves, and shows only the views those plugins draw: in the page's
// slots, or in places their manifests name (places.ts). The platform's own
// workbench (site/workbench/index.html, the page with the trace) shows every view along
// with the trace and the plugins panel.

// First: the Trusted Types policies, before anything hands the page a string (trusted.ts).
import "./trusted";
import { html as trustedHtml } from "./trusted";
import { folder as appFolder, followLinks, screen } from "./router";
import type { Command, HostToKernel, KernelToHost, Opened, Slot, TraceEvent, View } from "../shared/protocol";
import type { Arranger } from "./arrange";
import { themeCss } from "../shared/theme";
import { isAgentFile } from "../shared/agent-file";
import { places as makePlaces } from "./places";
import { bridges } from "./bridges";
import { audioProbe, audioStats } from "./audio-stats";
// The plugin workers' script, in its two copies (see spawn). By address, so it can be asked for early (below).
import netRuntimeUrl from "../sandbox/net-runtime.ts?worker&url";
import runtimeUrl from "../sandbox/runtime.ts?worker&url";
import { answerElements, connectBindings, receive, setOwner } from "./bindings";
import { defineElementsIn, loadElement, onElementError, syncUserComponents } from "./elements";
import { morphChildren } from "./morph";
import { serviceWorker } from "./service-worker";
import { cleanCss } from "./plugin-styles";
import { fill, forgetFiles, loadedFile, loadFile } from "./templates";
import { loadDrawing, needsDrawing } from "./drawing-gate";
import { whenDrawing } from "./drawing-hooks";
import { listenDrag } from "./drag";
import { listenEditing } from "./editing";
import { drawView } from "./views";
import { elementsIn, warmPlugin } from "./prefetch";
import { reserveSlots } from "./reserve";
import { speculate } from "./speculation";
import { installable } from "./install";

const tab = Math.random().toString(36).slice(2, 8);
const params = new URLSearchParams(location.search);
const useShared = typeof SharedWorker !== "undefined" && params.get("kernel") !== "dedicated";
/**
 * A page at /s/<space>/… is in a space that people share: it gets a kernel of that space's own, with a
 * copy of its data kept apart from the person's own, which syncs with the space (std/spaces/device.ts).
 */
const space = /^\/s\/([a-z0-9][a-z0-9-]{0,62})\//.exec(location.pathname)?.[1];
const kernelName = space ? `kernel:${space}` : "kernel";

let port: MessagePort;
if (useShared) {
  const kernel = new SharedWorker(new URL("../kernel/browser.ts", import.meta.url), { type: "module", name: kernelName });
  port = kernel.port;
} else {
  const kernel = new Worker(new URL("../kernel/browser.ts", import.meta.url), { type: "module", name: kernelName });
  const channel = new MessageChannel();
  kernel.postMessage({ t: "connect" }, [channel.port2]);
  port = channel.port1;
}

/** Messages sent before `hello` (reports, or the workbench's first command) wait so the kernel knows this tab first. */
let introduced = false;
const unsent: [HostToKernel, Transferable[]][] = [];
const send = (message: HostToKernel, transfer: Transferable[] = []) => {
  if (introduced || message.t === "hello") port.postMessage(message, transfer);
  else unsent.push([message, transfer]);
};

// ---- Reporting problems ----
//
// What goes wrong in the page (a plugin file or template that didn't load,
// an uncaught error) is reported to the kernel, which puts it in the trace
// with everything else. A debug console plugin reads it from there. Reports
// wait until the kernel knows this tab, and a page that throws in a loop is
// cut off at 20 a second.

let reportWindow = 0;
let reportCount = 0;
function report(source: string, text: string) {
  const now = Math.floor(Date.now() / 1000);
  if (now !== reportWindow) [reportWindow, reportCount] = [now, 0];
  if (++reportCount > 20) return;
  send({ t: "report", source, text: text.slice(0, 2000) });
}
addEventListener("error", (e) => report("error", `${e.message}${e.filename ? ` (${e.filename}:${e.lineno})` : ""}`));
addEventListener("unhandledrejection", (e) => report("unhandled", e.reason instanceof Error ? e.reason.message : String(e.reason)));
onElementError((name, error) => report("element", `Couldn't load <${name}>: ${error instanceof Error ? error.message : error}`));
let traceCounter = 0;
const newTrace = () => `${tab}-${++traceCounter}`;

// ---- Views ----
//
// Every view, JSON or HTML, becomes DOM whose controls carry `data-action`;
// one set of listeners per drawn entry turns the person's actions into
// events. An update builds the new DOM and morphs the old into it, so focus,
// typing, scroll and open <details> survive.

answerElements(document);
connectBindings((message) => send(message), () => newTrace());

type Entry = { owner: string; order: number; el: HTMLElement };
const slots = new Map<Slot, Map<string, Entry>>();
const canvases = new Map<string, HTMLCanvasElement>();
// Each canvas went to its plugin with the theme (views/canvas.ts); when the theme changes, they hear it again.
// The watch starts with the first view that draws, when drawing.ts loads: until then there is no canvas to tell.
whenDrawing((drawing) =>
  drawing.watchCanvasTheme((theme) => {
    for (const owner of new Set([...canvases.keys()].map((key) => key.slice(0, key.indexOf("/"))))) send({ t: "canvas:theme", owner, theme });
  }),
);

// Each kind of view is drawn by its own file in views/, named after its type.
function element(view: View, owner: string): HTMLElement {
  return drawView(view, { owner, tab, send, canvases, element: (child) => element(child, owner) });
}

/** The value a control holds, as a plugin wants it. */
function valueOf(control: Element): unknown {
  if (control instanceof HTMLInputElement) {
    if (control.type === "checkbox") return control.checked;
    if (control.type === "number" || control.type === "range") return control.valueAsNumber;
    return control.value;
  }
  if (control instanceof HTMLSelectElement && control.multiple) return [...control.selectedOptions].map((o) => o.value);
  return (control as HTMLSelectElement | HTMLTextAreaElement).value;
}

function formValues(form: HTMLFormElement): Record<string, unknown> {
  // No prototype, so a field named __proto__ or constructor is just a field.
  const out: Record<string, unknown> = Object.create(null);
  for (const control of form.elements) {
    const name = (control as HTMLInputElement).name;
    if (!name || control instanceof HTMLButtonElement || control instanceof HTMLFieldSetElement) continue;
    if (control instanceof HTMLInputElement && control.type === "radio") {
      if (control.checked) out[name] = control.value;
      else if (!Object.hasOwn(out, name)) out[name] = null;
      continue;
    }
    out[name] = valueOf(control);
  }
  return out;
}

const CONTROLS = "input, select, textarea";

/** One set of listeners per drawn entry; they look up the owner when an event happens. */
function listen(entry: Entry) {
  const el = entry.el;
  const event = (action: string, value?: unknown) => send({ t: "event", owner: entry.owner, action, value, trace: newTrace() });
  const timers = new WeakMap<Element, ReturnType<typeof setTimeout>>();
  // What a control's last input will send when its pause ends; an editor event sends it first (flush).
  const pending = new WeakMap<Element, () => void>();
  const flush = (target: Element) => {
    clearTimeout(timers.get(target));
    pending.get(target)?.();
  };
  // Another plugin's view inside this one (in a slot it declared, or a transform's place) has its own listeners:
  // its events bubble through here too, and must not reach this entry's plugin.
  const ours = (e: Event) => e.target instanceof Element && e.target.closest("[data-plugin][data-key]") === el;
  el.addEventListener("click", (e) => {
    if (!ours(e)) return;
    const target = (e.target as Element).closest("[data-action]");
    if (!target || !el.contains(target) || target.matches(`${CONTROLS}, form`)) return;
    // A submit button in a form sends its action with the form's fields, on submit.
    if (target instanceof HTMLButtonElement && target.type === "submit" && target.form?.hasAttribute("data-action")) return;
    event(target.getAttribute("data-action")!, target.getAttribute("data-value") ?? undefined);
  });
  el.addEventListener("change", (e) => {
    if (!ours(e)) return;
    const target = e.target as Element;
    if (!target.matches(CONTROLS) || !target.hasAttribute("data-action") || target.hasAttribute("data-live")) return;
    event(target.getAttribute("data-action")!, valueOf(target));
  });
  el.addEventListener("input", (e) => {
    if (!ours(e)) return;
    const target = e.target as Element;
    if (!target.matches(CONTROLS) || !target.hasAttribute("data-action") || !target.hasAttribute("data-live")) return;
    // Read the action and value now: a redraw may change the control before the timer fires.
    const action = target.getAttribute("data-action")!;
    const value = valueOf(target);
    clearTimeout(timers.get(target));
    const fire = () => {
      pending.delete(target);
      event(action, value);
    };
    pending.set(target, fire);
    timers.set(target, setTimeout(fire, 300));
  });
  // Components (a bound table's row, a bound form's save) report through this event.
  el.addEventListener("ui-action", (e) => {
    if (!ours(e)) return;
    const { action, value } = (e as CustomEvent<{ action: string; value: unknown }>).detail;
    event(action, value);
  });
  listenDrag(el, ours, event);
  listenEditing(el, ours, event, flush);
  el.addEventListener("submit", (e) => {
    // Never let a plugin's form navigate the page.
    e.preventDefault();
    if (!ours(e)) return;
    const form = e.target as HTMLFormElement;
    // The button that sent it may name its own action, so one form can be checked or saved.
    if (!form.hasAttribute("data-action")) return;
    const action = (e as SubmitEvent).submitter?.getAttribute("data-action") ?? form.getAttribute("data-action")!;
    const values = formValues(form);
    if (form.hasAttribute("data-reset")) form.reset();
    event(action, values);
  });
}

// ---- The app ----

/** The platform's own page, with the trace. Every other page is an app, even one that links no plugins. */
const isWorkbench = !!document.getElementById("devtools");
/**
 * Every app gets Customize (std/customize.js), where the person adds their own plugins, as if it linked it. An
 * author can leave it out with <meta name="customize" content="off">; the person still has the last word:
 * ?customize brings it back.
 */
const withCustomize = !isWorkbench && (document.querySelector('meta[name="customize"]')?.getAttribute("content")?.trim().toLowerCase() !== "off" || params.has("customize"));
/** The plugins this page's app links, and its agents (Markdown files the kernel runs as plugins); the kernel answers with their ids. */
const links = [...document.querySelectorAll<HTMLLinkElement>('link[rel~="plugin"], link[rel~="agent"]')].map((link) => link.href);
const CUSTOMIZE = new URL("/std/customize.js", location.origin).href;
if (withCustomize && !links.includes(CUSTOMIZE)) {
  links.push(CUSTOMIZE);
  // Its button goes in a slot of its own, which the host marks pinned, so styles.css pins it to a corner without naming it.
  const slot = document.querySelector('slot[name="customize"]') ?? document.body.appendChild(Object.assign(document.createElement("slot"), { name: "customize" }));
  slot.setAttribute("pinned", "");
}
/** The app's folder, which names where the person's own plugins for it are kept: `demos/trip` for /demos/trip/app.html, and for its screens, /demos/trip/day/2. */
const app = appFolder.replace(/^\/s\/[^/]+\//, "/").replace(/^\/+|\/+$/g, "") || "root";
/** The page's own slots hold the room they took last time while the app loads (reserve.ts). */
const reserve = isWorkbench ? undefined : reserveSlots(app, [...document.querySelectorAll<HTMLElement>("slot[name]")].filter((slot) => !slot.closest("[data-plugin]")));
speculate();
/** Whose views this page shows: its app's plugins, or (on the workbench) everyone's. */
let shown: Set<string> | "all" = isWorkbench ? "all" : new Set();
/** Review cards always show: the person must see what a plugin wants to change. */
const ALWAYS = new Set(["review", "secrets"]);
/** A tab-scoped plugin's views come from an instance such as `drawing@tab1`; the app linked `drawing`. */
const showing = (owner: string) => shown === "all" || shown.has(owner.split("@")[0]) || ALWAYS.has(owner);
/** Views for owners this page doesn't show (yet): kept, in case the app's plugins are still starting. */
const held = new Map<string, Extract<KernelToHost, { t: "render" }>>();

/**
 * The app's plugin files, fetched as soon as the host runs, while the kernel starts. Each one's template
 * files (and their elements) start loading as soon as its source arrives (prefetch.ts).
 */
const linked = links.map((href) => fetchLink(href, "high"));
/**
 * Workers for the app's first plugins, started now, while the kernel starts: a worker takes about as long to start
 * as the kernel takes to ask for it, so the two waits overlap (a tenth off a visit answered from this device).
 * Two at most, and none for Customize, which waits for its button; the kernel says which plugin each runs (spawn),
 * and one left when the app has opened is stopped. They ask for the workers' script at once, on a first visit too.
 */
const spare: Worker[] = Array.from({ length: Math.min(2, links.length - (links.includes(CUSTOMIZE) ? 1 : 0)) }, () => new Worker(runtimeUrl, { type: "module" }));

/**
 * A linked file's source. An agent file comes with the agent loop it runs (its `runner:`, or the standard
 * one), which the kernel puts after the manifest it makes: an agent whose loop didn't load doesn't start.
 */
async function fetchLink(href: string, priority?: RequestPriority): Promise<{ href: string; source: string; runner?: string; why: string }> {
  const response = await fetch(href, { priority }).catch((error: Error) => error);
  if (!(response instanceof Response && response.ok)) return { href, source: "", why: response instanceof Response ? `it answered ${response.status}` : response.message };
  const source = await response.text();
  if (!isAgentFile(href)) {
    warmPlugin(href, source);
    return { href, source, why: "" };
  }
  let loop: string;
  try {
    // Which loop an agent file runs is read by a part only a page that links an agent fetches (src/shared/agent-runner.ts).
    loop = (await import("../shared/agent-runner")).runnerHref(source, href);
  } catch {
    return { href, source: "", why: "its `runner:` isn't an address" };
  }
  const runner = await fetch(loop, { priority }).catch((error: Error) => error);
  if (!(runner instanceof Response && runner.ok)) return { href, source: "", why: `its agent loop ${loop} ${runner instanceof Response ? `answered ${runner.status}` : `didn't load: ${runner.message}`}` };
  return { href, source, runner: await runner.text(), why: "" };
}

async function openApp() {
  const plugins = await Promise.all(linked);
  for (const { href, source, why } of plugins) if (!source) notice(`Couldn't load the plugin at ${href}: ${why}`);
  // ?reset turns this app's plugins back on, for when a person has switched off the very plugin that would do it.
  // It works once: the address loses it, so reloading doesn't reset again.
  const reset = params.has("reset");
  if (reset) {
    const url = new URL(location.href);
    url.searchParams.delete("reset");
    history.replaceState(history.state, "", url);
  }
  // The screen goes with it: a plugin that asks where it is as it starts is told the address the tab was opened at.
  send({ t: "open", plugins: plugins.filter((p) => p.source).map(({ href, source, runner }) => ({ href, source, runner })), reset, app, ...screen() });
}

/** The screen this tab shows (/demos/reading-list/book/42 is `/book/42`). The router service hands it to plugins. */
const sendUrl = () => send({ t: "url", ...screen() });

/** The plugins running for this app, as the kernel last said: the Customize panel lists them. */
let running: Opened[] = [];
/** Arrange mode (arrange.ts) and inspect mode (inspect.ts) load the first time they are used. */
let arranger: Arranger | undefined;
let arranging: Promise<Arranger> | undefined;
const loadArranger = () =>
  (arranging ??= import("./arrange").then(({ arrange }) => (arranger = arrange({ app, command, places: pagePlaces, running: () => running }))));
type Inspector = ReturnType<typeof import("./inspect").inspect>;
let inspector: Inspector | undefined;
let inspecting: Promise<Inspector> | undefined;
const loadInspector = () =>
  (inspecting ??= import("./inspect").then(({ inspect }) => (inspector = inspect({ app, command, places: () => pagePlaces.status() }))));

function opened(plugins: Opened[], components: { tag: string; html: string }[] = []) {
  for (const p of plugins) if (p.error && !running.some((r) => r.href === p.href && r.error === p.error)) notice(`${p.href.split("/").pop()}: ${p.error}`);
  running = plugins;
  // The person may have added a plugin or component again with new files: load templates and custom elements afresh.
  forgetFiles(`${space ? `/s/${space}` : ""}/user/${app}/`);
  const componentsChanged = syncUserComponents(components);
  const before = shown;
  // The workbench shows every running plugin's views, not only the ones it links.
  if (!isWorkbench) {
    const now = new Set(plugins.flatMap((p) => (p.id && !p.error ? [p.id] : [])));
    shown = now;
    // A plugin that is no longer shown (turned off) takes its views with it.
    if (before !== "all") for (const id of before) if (!now.has(id)) clearOwner(id);
  }
  // Places first, so held views that go to a place find it.
  pagePlaces.configure(plugins);
  applyThemes(plugins);
  arranger?.refresh();
  if (componentsChanged) for (const m of [...drawn.values()]) if (showing(m.owner)) render(m.slot, m.key, m.owner, m.order, m.view);
  for (const [id, message] of held) {
    if (!showing(message.owner)) continue;
    held.delete(id);
    render(message.slot, message.key, message.owner, message.order, message.view);
  }
}

/** The design tokens the app's plugins set (ui:theme), in the plugins layer: below the page's own styles. */
function applyThemes(plugins: Opened[]) {
  const css = themeCss(plugins.flatMap((p) => (p.id && !p.error && p.theme ? [p.theme] : [])));
  let style = document.getElementById("plugin-themes");
  if (!css) return void style?.remove();
  if (!style) style = document.head.appendChild(Object.assign(document.createElement("style"), { id: "plugin-themes" }));
  if (style.textContent !== css) style.textContent = css;
}

/**
 * Removes everything a plugin drew in this page. Its views are held, as if they had come while it was
 * hidden: if another tab keeps the plugin running, it won't draw them again when it is shown here again.
 * If it stops, the kernel takes its views away, and they go from what is held too.
 */
function clearOwner(plugin: string) {
  for (const [id, message] of drawn) if (pluginOf(message.owner) === plugin) {
    held.set(id, message);
    drawn.delete(id);
  }
  for (const [id, args] of placeRenders) if (pluginOf(args[2]) === plugin) placeRenders.delete(id);
  for (const [slot, entries] of slots)
    for (const [key, entry] of entries) {
      if (pluginOf(entry.owner) !== plugin) continue;
      entry.el.remove();
      entries.delete(key);
      const container = containerOf.get(entry);
      if (container) afterChange(container, slot);
    }
  // Its views went, and with them the slots it declared and what other plugins' transforms matched in them.
  pagePlaces.redo(plugin);
  syncDeclared(plugin);
}

// ---- Slots ----
//
// A view goes into the <slot name> it names. Whatever the page put inside a
// slot is its fallback, shown until some plugin draws there.

const fallbacks = new Map<HTMLElement, HTMLElement>();
function withFallback(container: HTMLElement): HTMLElement {
  if (!fallbacks.has(container)) {
    const fallback = document.createElement("span");
    fallback.className = "fallback";
    fallback.append(...container.childNodes);
    container.append(fallback);
    fallbacks.set(container, fallback);
  }
  return container;
}

/**
 * Where a view for `name` goes: the page's <slot name>, or else the containers of the owner's place of
 * that name (a place with `each` has one per match). Each comes with the id its entries are kept under.
 */
function slotFor(name: Slot, owner: string): [string, HTMLElement][] {
  // A review card must be seen, wherever the person is on the page: it goes in a dialog of the host's own.
  if (ALWAYS.has(owner)) return [["#review", reviewDialog()]];
  const slot = pageSlot(name);
  if (slot) return [[name, withFallback(slot)]];
  return (pagePlaces.containers(pluginOf(owner), name) ?? declaredSlots(name)).map(([id, c]) => [id, withFallback(c)]);
}

/** The page's own <slot name>, not one a plugin declared in its view. */
const pageSlot = (name: Slot) => [...document.querySelectorAll<HTMLElement>(`slot[name="${CSS.escape(name)}"]`)].find((slot) => !slot.closest("[data-plugin]"));

// ---- Slots plugins declare ----
//
// A plugin's view may hold <slot name="cookbook.recipe.actions" data-id="7">:
// a room other plugins fill, named for the plugin that declared it (the
// sanitiser drops any other name). A render to that name draws in every such
// slot on the page, and a render to `name#2` in the third; page.slots tells
// a plugin each one's data-* attributes. Morphing a view leaves what is in
// its slots alone. When the slots of a name come, go or change, the plugins
// that drew there hear "slot:changed", so they can draw for each again.

/** The slots of a name that plugins declared, in page order, each with the id its entries are kept under. */
function declaredSlots(name: Slot): [string, HTMLElement][] {
  const [base, index] = name.split("#");
  const declarer = base.split(".")[0];
  if (!base.includes(".")) return [];
  const all = [...document.querySelectorAll<HTMLElement>(`slot[name="${CSS.escape(base)}"]`)].filter((slot) => slot.closest<HTMLElement>("[data-plugin]")?.dataset.plugin === declarer);
  const ids = all.map((slot, i): [string, HTMLElement] => [`${base}#${i}`, slot]);
  return index === undefined ? ids : ids.filter((_, i) => String(i) === index);
}

/** What each declared slot of a name holds, for page.slots: its data-* attributes. */
const slotData = (name: Slot) => declaredSlots(name).map(([, slot]) => ({ data: { ...slot.dataset } as Record<string, string> }));

/** The plugins that asked page.slots about a name: they hear when its slots change, even before they draw there. */
const slotWatchers = new Map<Slot, Set<string>>();

/** What the slots of each name were when last drawn into: their data, and the elements themselves. */
const slotsSeen = new Map<Slot, { data: string; elements: HTMLElement[] }>();
/** Plugins being synced right now, so slots inside slots (and their plugins' transforms) can't loop. */
const syncing = new Set<string>();

/**
 * After a plugin's view changed: fill the slots it declares that are new or were replaced, and tell the
 * fillers if what the slots say changed. Fillers whose views went with a slot are synced in turn, so the
 * slots they declared, and the transforms of their views, follow.
 */
function syncDeclared(plugin: string) {
  if (syncing.has(plugin)) return;
  syncing.add(plugin);
  const gone = new Set<string>();
  try {
    const names = new Set<Slot>([...slotsSeen.keys()].filter((name) => name.startsWith(`${plugin}.`)));
    for (const slot of document.querySelectorAll<HTMLElement>(`[data-plugin="${CSS.escape(plugin)}"] slot[name^="${CSS.escape(plugin)}."]`)) names.add(slot.getAttribute("name")!);
    for (const name of names) {
      const elements = declaredSlots(name).map(([, slot]) => slot);
      const data = JSON.stringify(slotData(name));
      const before = slotsSeen.get(name);
      const moved = !before || before.elements.length !== elements.length || before.elements.some((el, i) => el !== elements[i]);
      if (!moved && data === before?.data) continue;
      if (elements.length) slotsSeen.set(name, { data, elements });
      else slotsSeen.delete(name);
      const now = new Map(declaredSlots(name));
      // Entries whose slot went, or now has another index, go; they are drawn again below.
      for (const [id, entries] of slots) {
        if (!id.startsWith(`${name}#`)) continue;
        for (const [key, entry] of entries)
          if (now.get(id) !== containerOf.get(entry)) {
            entry.el.remove();
            entries.delete(key);
            gone.add(pluginOf(entry.owner));
          }
        if (!entries.size) slots.delete(id);
      }
      const owners = new Set<string>();
      for (const args of [...placeRenders.values()])
        if (args[0].split("#")[0] === name) {
          owners.add(args[2]);
          render(...args);
        }
      // Only a change in what the slots say is news to the fillers; new elements saying the same are just filled again.
      if (data === before?.data) continue;
      // A plugin that asked by its id is told by its id, unless one of its instances drew here.
      for (const asked of slotWatchers.get(name) ?? []) if (![...owners].some((o) => pluginOf(o) === asked)) owners.add(asked);
      for (const owner of owners) send({ t: "event", owner, action: "slot:changed", value: { slot: name }, trace: newTrace() });
    }
  } finally {
    syncing.delete(plugin);
  }
  for (const filler of gone)
    if (filler !== plugin) {
      pagePlaces.redo(filler);
      syncDeclared(filler);
    }
}

// ---- Places ----
//
// A render to a name the page has no slot for may be for one of the
// owner's places. Those renders are remembered, so the view can be drawn
// once the place is ready (after a review card, say) and drawn again if it
// is set up anew (the person unlocked it).

const placeRenders = new Map<string, [Slot, string, string, number, View]>();
const containerOf = new WeakMap<Entry, HTMLElement>();
const pagePlaces = makePlaces({
  ask: (plugin, place, target, what) => command("place:ask", { app, plugin, place, target, what }).then(Boolean),
  changed: (plugin, name, moved) => {
    // That place's containers are new: forget the entries that were in its old ones, then draw it again.
    for (const id of [...slots.keys()]) if (id.startsWith(`${plugin}/${name}#`)) slots.delete(id);
    const owners = new Set<string>();
    for (const args of [...placeRenders.values()])
      if (pluginOf(args[2]) === plugin && args[0].split("#")[0] === name) {
        owners.add(args[2]);
        render(...args);
      }
    // What it matches changed (a transformed view drew again): the plugin may want to draw for each match anew.
    if (moved) for (const owner of owners.size ? owners : [plugin]) send({ t: "event", owner, action: "place:changed", value: { place: name }, trace: newTrace() });
  },
  report: (text) => report("place", text),
});

/**
 * The dialog that holds review cards. It isn't modal, so the person can still read the page (and the
 * code being reviewed) while it is open, but it stays in view, and focus moves to it when a card arrives.
 */
function reviewDialog(): HTMLDialogElement {
  const found = document.getElementById("review");
  if (found instanceof HTMLDialogElement) return found;
  const dialog = Object.assign(document.createElement("dialog"), { id: "review" });
  dialog.setAttribute("aria-label", "Waiting for your answer");
  return document.body.appendChild(dialog);
}

/** Opens the review dialog when it holds a card, and closes it when the last one is answered. */
function syncReview(dialog: HTMLDialogElement, count: number) {
  if (count && !dialog.open) {
    // Also a popover, so it is in the top layer: above anything else open over the page, such as Customize's panel.
    if (!dialog.popover && "showPopover" in dialog) dialog.popover = "manual";
    dialog.show();
    if (dialog.popover && !dialog.matches(":popover-open")) dialog.showPopover();
    // Focus Decline/Cancel rather than Accept, so a key pressed just as a card arrives never accepts by accident.
    (dialog.querySelector<HTMLElement>("button:not(.primary)") ?? dialog.querySelector<HTMLElement>("button"))?.focus();
  } else if (!count && dialog.open) {
    if (dialog.popover && dialog.matches(":popover-open")) dialog.hidePopover();
    dialog.close();
  }
}

/** After a container's entries change: show its fallback when empty, and tell its place. */
function afterChange(container: HTMLElement, _slot: string) {
  const count = container.querySelectorAll(":scope > [data-key]").length;
  if (container.id === "review" && container instanceof HTMLDialogElement) return syncReview(container, count);
  const fallback = fallbacks.get(container);
  if (fallback) fallback.hidden = count > 0;
  reserve?.changed(container);
  pagePlaces.sync(container, count);
}

/** The plugin an owner is an instance of: "month@tab-1" is an instance of "month". */
const pluginOf = (owner: string) => owner.split("@")[0];

/** Every template file a view uses, including inside stacks. */
function templateFiles(view: View): string[] {
  if (view.type === "template") return [view.src];
  if (view.type === "stack") return view.children.flatMap(templateFiles);
  return [];
}

/** The ui-* elements a view's markup uses. */
function elementsOf(view: View): string[] {
  if (view.type === "html") return elementsIn(view.html);
  if (view.type === "template") {
    const template = [...(loadedFile(view.src)?.querySelectorAll("template") ?? [])].find((t) => t.id === view.id);
    return template ? elementsIn(template.innerHTML) : [];
  }
  if (view.type === "stack") return view.children.flatMap(elementsOf);
  return [];
}
/** Elements that didn't load in time, or at all: views stop waiting for them. */
const gaveUpOn = new Set<string>();
/** How long a view waits for its elements before it is drawn anyway. */
const ELEMENT_WAIT = 1500;

const waitingForFile = new Map<string, [Slot, string, string, number, View]>();
/** The views drawn in this page, as they came, so a plugin turned off here can be shown again. */
const drawn = new Map<string, Extract<KernelToHost, { t: "render" }>>();

/** A plugin a link to this app asked to add (#add=<id>, the registry page's "Add to an app"): Customize hears it once it has drawn. */
let asked = withCustomize ? /^#add=([a-z0-9-]{1,64})$/.exec(location.hash)?.[1] : undefined;

function render(slot: Slot, key: string, owner: string, order: number, view: View | null) {
  const id = `${slot}/${key}`;
  // Once its panel is on the page and working: the answer opens the panel, which one not yet set up would miss.
  if (asked && view && owner.split("@")[0] === "customize")
    void customElements.whenDefined("ui-panel").then(() =>
      requestAnimationFrame(() => {
        if (!asked || !document.querySelector('ui-panel[toggle="panel"]')?.shadowRoot) return;
        send({ t: "event", owner, action: "add", value: asked, trace: newTrace() });
        asked = undefined;
        // Loading the page again doesn't ask again.
        history.replaceState(history.state, "", location.pathname + location.search);
      }),
    );
  if (!showing(owner)) {
    if (view) held.set(id, { t: "render", slot, key, owner, order, view });
    else held.delete(id);
    return;
  }
  // A view taken down (as when its plugin stops, to restart with new code) lets go of its template files,
  // so the next view drawn from them loads them afresh rather than from what this page read before.
  const before = drawn.get(id)?.view;
  if (!view && before) for (const src of templateFiles(before)) forgetFiles(new URL(src, location.href).pathname);
  // A template view (or a stack holding one) waits for its files; the latest view for this slot and key is drawn once they load.
  const missing = view ? templateFiles(view).filter((src) => !loadedFile(src)) : [];
  if (missing.length) {
    waitingForFile.set(id, [slot, key, owner, order, view!]);
    Promise.all(missing.map(loadFile)).then(
      () => {
        const latest = waitingForFile.get(id);
        waitingForFile.delete(id);
        if (latest) render(...latest);
      },
      (error) => {
        // Only if this view is still the one waiting: the key may since have been removed or redrawn.
        const latest = waitingForFile.get(id);
        if (latest?.[4] !== view) return;
        waitingForFile.delete(id);
        const [s, k, o, n] = latest;
        const text = `Couldn't load ${missing.join(", ")}: ${error instanceof Error ? error.message : error}`;
        report("template", `${o}: ${text}`);
        render(s, k, o, n, { type: "text", text, tone: "error" });
      },
    );
    return;
  }
  // Its elements, the first time each is used: a view drawn before its <ui-*> are defined jumps when they are.
  const undefinedElements = view ? elementsOf(view).filter((name) => !customElements.get(name) && !gaveUpOn.has(name)) : [];
  if (undefinedElements.length) {
    waitingForFile.set(id, [slot, key, owner, order, view!]);
    void Promise.race([Promise.all(undefinedElements.map(loadElement)), new Promise((resolve) => setTimeout(resolve, ELEMENT_WAIT))]).then(() => {
      for (const name of undefinedElements) if (!customElements.get(name)) gaveUpOn.add(name);
      const latest = waitingForFile.get(id);
      waitingForFile.delete(id);
      if (latest) render(...latest);
    });
    return;
  }
  // SVG and canvas support, the first time a view has an <svg> or <canvas> (drawing-gate.ts).
  if (view && needsDrawing(view)) {
    waitingForFile.set(id, [slot, key, owner, order, view]);
    void loadDrawing().then(() => {
      const latest = waitingForFile.get(id);
      waitingForFile.delete(id);
      if (latest) render(...latest);
    });
    return;
  }
  waitingForFile.delete(id);
  if (view) drawn.set(id, { t: "render", slot, key, owner, order, view });
  else drawn.delete(id);
  const targets = slotFor(slot, owner);
  // Not a slot in this page: remember it, in case it is for a place that isn't ready yet.
  const isPlace = !ALWAYS.has(owner) && !pageSlot(slot);
  if (isPlace) {
    // A view to every match replaces what was drawn to one of them, so drawing again later gives the same page.
    if (!slot.includes("#")) for (const [other, args] of placeRenders) if (args[1] === key && pluginOf(args[2]) === pluginOf(owner) && args[0].startsWith(`${slot}#`)) placeRenders.delete(other);
    // Latest last: it is drawn again in this order.
    placeRenders.delete(id);
    if (view) placeRenders.set(id, [slot, key, owner, order, view]);
  }
  // A view to `name` also clears what was drawn to `name#i`, and the other way round, so keys stay unique per container.
  for (const [slotId, container] of targets) drawIn(slotId, container, key, owner, order, view);
  if (isPlace && !view && !slot.includes("#")) for (const [slotId, entries] of slots) if ((slotId.startsWith(`${pluginOf(owner)}/${slot}#`) || slotId.startsWith(`${slot}#`)) && entries.has(key)) {
    const entry = entries.get(key)!;
    entry.el.remove();
    entries.delete(key);
    afterChange(containerOf.get(entry)!, slotId);
  }
}

function drawIn(slot: string, container: HTMLElement, key: string, owner: string, order: number, view: View | null) {
  const entries = slots.get(slot) ?? new Map<string, Entry>();
  slots.set(slot, entries);
  const old = entries.get(key);
  const plugin = pluginOf(owner);
  if (!view) {
    old?.el.remove();
    entries.delete(key);
    afterChange(container, slot);
    pagePlaces.redo(plugin);
    syncDeclared(plugin);
    return;
  }
  const next = document.createElement("div");
  next.append(element(view, owner));
  let entry = old;
  // Which plugin's stylesheet applies here. Instances of one plugin share it.
  next.dataset.plugin = pluginOf(owner);
  if (entry) {
    setOwner(entry.el, owner);
    entry.el.dataset.plugin = next.dataset.plugin;
    // Other plugins' changes to this view come off while it updates, and go back on after.
    pagePlaces.lift(plugin);
    morphChildren(entry.el, next);
    entry.owner = owner;
    entry.order = order;
  } else {
    next.dataset.key = key;
    setOwner(next, owner);
    entry = { owner, order, el: next };
    containerOf.set(entry, container);
    listen(entry);
    reserve?.observe(next, container);
    entries.set(key, entry);
    const sorted = [...entries.values()].sort((a, b) => a.order - b.order);
    container.append(...sorted.map((e) => e.el));
    afterChange(container, slot);
  }
  defineElementsIn(entry.el);
  for (const placeholder of entry.el.querySelectorAll<HTMLCanvasElement>("canvas[data-canvas]")) {
    const live = canvases.get(placeholder.dataset.canvas!);
    if (live && live !== placeholder) placeholder.replaceWith(live);
  }
  pagePlaces.redo(plugin);
  syncDeclared(plugin);
}

// ---- Plugin workers (spawner tab only) ----

const workers = new Map<string, Worker>();

/** The file that starts plugins whose code is beside their manifest, once one has been asked for. */
let coded: Promise<typeof import("./plugin-code")> | undefined;
function spawn(plugin: string, source: string, network: boolean) {
  workers.get(plugin)?.terminate();
  // Two copies of the runtime, served with different content security policies.
  const worker = (!network && spare.pop()) || new Worker(network ? netRuntimeUrl : runtimeUrl, { type: "module", name: plugin });
  const channel = new MessageChannel();
  worker.postMessage({ t: "init", source }, [channel.port2]);
  workers.set(plugin, worker);
  send({ t: "spawned", plugin, port: channel.port1 }, [channel.port1]);
}

// ---- Bridges to page-only APIs: a file each in bridges/ ----

const bridge = bridges({
  tab,
  workers,
  places: pagePlaces,
  running: () => running,
  inspect: withCustomize ? () => loadInspector().then((i) => i.start()) : undefined,
  arrange: withCustomize ? loadArranger : undefined,
  declared: (plugin, name) => {
    slotWatchers.set(name, (slotWatchers.get(name) ?? new Set()).add(plugin));
    return slotData(name);
  },
  command: (name, arg) => command(name as Command, arg),
});

function notice(text: string, reported = true) {
  if (reported) report("notice", text);
  const p = document.createElement("p");
  p.textContent = text;
  const area = document.getElementById("notice") ?? document.body.appendChild(Object.assign(document.createElement("div"), { id: "notice", role: "status" }));
  area.append(p);
  setTimeout(() => p.remove(), 4000);
}

/**
 * The service worker found this page is from before the site's last deploy, and a part of that older version it
 * asked for is no longer on the server (sw.js). A page still starting has nothing to lose, so it loads again,
 * once; a page in use says so and leaves the moment to the person, since a reload would drop what they are doing.
 */
let toldOutOfDate = false;
/** The kernel has welcomed this tab: the page is running, and may hold something the person would lose. */
let kernelWelcomed = false;
function outOfDate() {
  const KEY = "platform:reloaded-for-a-newer-version";
  const stored = (() => {
    try {
      return Number(sessionStorage.getItem(KEY)) || 0;
    } catch {
      return Date.now();
    }
  })();
  if (!kernelWelcomed && Date.now() - stored > 60_000) {
    sessionStorage.setItem(KEY, String(Date.now()));
    return location.reload();
  }
  if (toldOutOfDate) return;
  toldOutOfDate = true;
  report("notice", "This page is from before the site was last updated, and part of that older version is no longer there. Reload the page.");
  const p = document.createElement("p");
  p.id = "out-of-date";
  p.textContent = "This page is older than the site is now, so part of it can't load. ";
  const button = Object.assign(document.createElement("button"), { type: "button", textContent: "Reload" });
  button.addEventListener("click", () => location.reload());
  p.append(button);
  (document.getElementById("notice") ?? document.body.appendChild(Object.assign(document.createElement("div"), { id: "notice", role: "status" }))).append(p);
}

// ---- Commands (devtools and tests) ----

let commandId = 0;
const waiting = new Map<number, (value: unknown) => void>();
function command(name: Command, arg?: unknown): Promise<unknown> {
  const id = ++commandId;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    send({ t: "command", name, arg, id });
  });
}

/** The trace, benchmarks and demo links, on the workbench page only. */
// Its code is fetched on that page only; what the kernel says meanwhile is shown, in order, once it has arrived.
const benchLoaded = isWorkbench ? import("./workbench").then((m) => m.workbench(command)) : undefined;
type Bench = ReturnType<typeof import("./workbench").workbench>;
const bench: Bench | undefined = benchLoaded && {
  mode: (text) => void benchLoaded.then((b) => b.mode(text)),
  trace: (events) => void benchLoaded.then((b) => b.trace(events)),
};
/** Settles once the kernel has welcomed this tab: it answers commands from then on. */
let welcomed!: () => void;
const welcome = new Promise<void>((resolve) => (welcomed = resolve));
void welcome.then(() => (kernelWelcomed = true));
serviceWorker(command, report, welcome, outOfDate);
installable();
const traces: TraceEvent[] = [];
function showTrace(events: TraceEvent[]) {
  traces.push(...events);
  // The first 2,000 events (what each plugin did as it started: the gate, its policy) and the last 5,000 are
  // kept, so a look back after a long run still finds how things began; the ones between go.
  if (traces.length > 7000) traces.splice(2000, traces.length - 7000);
  bench?.trace(events);
}

// ---- Kernel messages ----

let spawner = false;
port.onmessage = async (e: MessageEvent<KernelToHost>) => {
  const message = e.data;
  if (receive(message)) return;
  switch (message.t) {
    case "welcome":
      welcomed();
      spawner = message.spawner;
      bench?.mode(`Kernel in a ${message.mode} worker · tab ${tab}${spawner ? " · runs the plugin workers" : ""}`);
      return;
    case "opened":
      for (const worker of spare.splice(0)) worker.terminate();
      return opened(message.plugins, message.components);
    case "render":
      return render(message.slot, message.key, message.owner, message.order, message.view);
    case "spawn":
      // The kernel decides which tab runs which plugin instance.
      // A plugin that is only its manifest: its code is read after it, and the two start as one file (plugin-code.ts).
      // One whose code doesn't arrive doesn't start, and the kernel tells the person so (remote.ts).
      if (message.code) void (coded ??= import("./plugin-code")).then((file) => file.start(message, spawn), () => {});
      else spawn(message.plugin, message.source, message.network);
      return;
    case "terminate":
      // (One still waiting for its code doesn't start.)
      void coded?.then((file) => file.stop(message.plugin), () => {});
      workers.get(message.plugin)?.terminate();
      workers.delete(message.plugin);
      return;
    case "bridge":
      try {
        send({ t: "bridge:result", id: message.id, ok: true, value: await bridge(message.service, message.method, message.args) });
      } catch (error) {
        send({ t: "bridge:result", id: message.id, ok: false, error: String(error instanceof Error ? error.message : error) });
      }
      return;
    case "trace":
      return showTrace(message.events);
    case "notice":
      // The kernel's own notices are in its trace already.
      return notice(message.text, false);
    case "command:result":
      waiting.get(message.id)?.(message.value);
      waiting.delete(message.id);
      return;
  }
};
port.start();

addEventListener("pagehide", () => send({ t: "bye", tab }));

// Hold a lock for this tab's lifetime and open the data folder in parallel, so hello waits on only the slower one.
const [, folder] = await Promise.all([
  new Promise<void>((held) => {
    void navigator.locks.request(`ewa-tab-${tab}`, () => {
      held();
      return new Promise(() => {});
    });
  }),
  navigator.storage
    .getDirectory()
    .then(async (root) => (space ? (await root.getDirectoryHandle("spaces", { create: true })).getDirectoryHandle(space, { create: true }) : root))
    .catch(() => undefined),
]);
send({ t: "hello", tab, folder });
introduced = true;
for (const [message, transfer] of unsent.splice(0)) send(message, transfer);
// The workbench is an app too: it links the demo plugins in plugins/, which no other page runs.
await openApp();
sendUrl();
addEventListener("popstate", sendUrl);
resetLinks();
followLinks();

/**
 * A link on the app's own page to ?reset (the homepage's "turn everything back on") would be a screen change,
 * which the router follows without loading the page, so the host's ?reset on load never runs. The person's own
 * click on such a link turns the app's plugins back on here, in place, as a load would. Only a real click:
 * router.go("/?reset") from a plugin, which needs no more than `router`, changes nothing (`plugins:manage`
 * switches plugins). Registered before followLinks, so the router sees the click as handled.
 */
function resetLinks() {
  addEventListener("click", (event: MouseEvent) => {
    if (!event.isTrusted || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.composedPath().find((el): el is HTMLAnchorElement => el instanceof HTMLAnchorElement && el.hasAttribute("href"));
    if (!link || (link.target && link.target !== "_self") || link.hasAttribute("download")) return;
    const url = new URL(link.href);
    if (url.origin !== location.origin || url.pathname !== location.pathname || !url.searchParams.has("reset")) return;
    event.preventDefault();
    // Every plugin's code, or none: the kernel treats a plugin left out of `open` as gone, and would stop it.
    void Promise.all(links.map((href) => fetchLink(href))).then((plugins) => {
      const missing = plugins.filter((p) => !p.source);
      if (missing.length) return notice(`Couldn't turn the plugins back on: ${missing.map((p) => p.href).join(", ")} didn't load. Try again, or reload the page.`);
      send({ t: "open", plugins: plugins.map(({ href, source, runner }) => ({ href, source, runner })), reset: true, app });
    });
  });
}

// For tests and poking around in the console.
// Tests reach the template filler and the CSS cleaner here, to check them without a plugin, and parse a
// template file as the host does (through its Trusted Types policy: trusted.ts).
Object.assign(window, { __host: { tab, app, command, traces, audioStats, audioProbe, workers, fill, cleanCss, report, parse: (text: string) => new DOMParser().parseFromString(trustedHtml(text), "text/html"), places: () => pagePlaces.status(), inspect: () => loadInspector().then((i) => i.start()), get spawner() { return spawner; } } });
