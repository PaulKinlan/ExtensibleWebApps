// Your apps: where a person makes an app by describing it, and keeps the
// apps they made. It sends what they write to the app maker
// (app-maker.agent.md) and shows what it is doing; lists the apps they made,
// each a working app at /apps/<name>/; shows the one picked running, in a
// preview (<ui-preview>); and lists each of its files with its earlier
// versions, any of which can be put back, after a review.
//
// Add it to a page beside the app maker and a model (std/llm/):
//
//   <link rel="agent" href="/std/maker/app-maker.agent.md">
//   <link rel="plugin" href="/std/maker/your-apps.js">
//   <slot name="make"></slot> <slot name="apps"></slot>
//
// Without a model it still lists, previews and restores the apps already
// made: they are plain files, and none of them needs the model to run.
// "Save to a folder" writes a copy of an app's files to the person's disk,
// and "Open from a folder" makes an app from one, after a review, so an app
// can go to another device or into a checkout.
//
// "Share a link" makes a link that is the app, its files without any of its
// data, for anyone to open, signed in or not. A page opened with such a link
// says what it holds first; the app is added only once the person accepts a
// review of every file.
//
// In a space (/s/<space>/new/) it also lists the apps the space's members
// shared, each to accept before it runs here (a review of its files), and
// offers "Share with the space" for the person's own, and to copy in one
// they made outside the space.

export const manifest = {
  id: "your-apps",
  name: "Your apps",
  description: "Describe an app to make it, or a change to one you made; see each app running, and go back to an earlier version of any file.",
  version: "1.0.0",
  permissions: ["ui", "apps:read", "apps:make", "bus:send:app-maker", "hook:listen:agent:toolResult", "llm"],
  services: ["maker", "bus", "llm"],
  // Each tab has its own preview and conversation.
  scope: "tab",
};

/** What the app maker's tools are called, in words for the steps list. */
const STEPS = { maker_list: "Looked at your apps", maker_read: "Read a file", maker_save: "Saved files", maker_check: "Checked the app", maker_history: "Looked at a file's history", maker_nothing: "Found nothing to save", bus_ask: "Asked you something" };
/** Why a run stopped short, when the app maker left no words of its own. */
const STOPPED = {
  steps: "It ran out of steps before it finished. Try asking for something smaller, or ask it to carry on.",
  budget: "It has reached its limit for now, so it stopped. Try again in a while.",
};

export default function (ctx) {
  const views = ctx.ui.views("your-apps.html");
  let apps = [];
  /** The app being shown, its files with their versions, and the file whose history is open. */
  let picked = "";
  let files = [];
  let open = "";
  let revision = 0;
  /** What the app maker is doing: the request, its steps, its answer. */
  let working = false;
  let request = "";
  let steps = [];
  let answer = null;
  /** Whether anything of the person's apps changed since they last asked. */
  let changed = false;
  let target = "";
  /** The models to pick from: [{ id, name, picked }]. */
  let models = [];
  /** What the last folder save or open said. */
  let folder = null;
  /** In a space: the apps its members shared, and what the last share or accept said. */
  let shared = { space: false, apps: [] };
  let sharing = null;
  /** In a space: the apps the person made outside it, on this device, to copy in. */
  let own = [];
  /** The app this page was opened with a link to, if any, and what the last link made or taken said. */
  let arrived = null;
  let linking = null;

  /** The app's language models, for the picker: shown when there is more than one to pick from. */
  const readModels = async () => {
    const list = await ctx.call("llm", "providers").catch(() => []);
    const on = list.find((p) => p.preferred) ?? list.find((p) => p.ready) ?? list[0];
    models = list.map((p) => ({ id: p.id, name: p.ready ? p.name : `${p.name} (asks for your key)`, picked: p === on }));
  };

  const draw = () => {
    const app = apps.find((a) => a.name === picked);
    views.render("make", "make", {
      working,
      request,
      models: models.length > 1 ? models : [],
      steps,
      answer,
      targets: [{ name: "", title: "A new app", picked: !target }, ...apps.map((a) => ({ name: a.name, title: `Change ${a.title}`, picked: a.name === target }))],
    });
    const inSpace = !!shared.space;
    const mine = app && shared.apps.find((a) => a.name === app.name && a.state === "same");
    const waiting = shared.apps.filter((a) => a.state !== "same");
    views.render("apps", "apps", {
      none: !apps.length,
      space: inSpace ? { name: shared.space, offline: !!shared.offline, waiting: waiting.map((a) => ({ ...a, changed: a.state === "changed", when: new Date(a.at).toLocaleString(), label: a.state === "new" ? "Accept" : a.state === "changed" ? "Accept the new version" : "Accept, replacing yours" })), sharedHere: !!mine, own: own.filter((a) => !a.here) } : null,
      sharing,
      arrived: arrived && !arrived.error ? { ...arrived, list: arrived.files.join(", ") } : null,
      damaged: arrived?.error ?? "",
      linking,
      apps: apps.map((a) => ({ ...a, picked: a.name === picked })),
      app: app ? { ...app, revision } : null,
      folder,
      files: files.map((f) => ({ ...f, open: f.name === open, versions: f.versions.map((v) => ({ ...v, when: new Date(v.at).toLocaleString(), current: v.version === f.latest })) })),
    });
  };

  const loadShared = async () => {
    shared = await ctx.call("maker", "shared").catch(() => ({ space: false, apps: [] }));
    own = shared.space ? await ctx.call("maker", "ownApps").catch(() => []) : [];
  };
  const load = async () => {
    apps = await ctx.call("maker", "list").catch(() => []);
    await readModels();
    await loadShared();
    arrived = await ctx.call("maker", "linked").catch(() => null);
    if (picked && !apps.some((a) => a.name === picked)) picked = "";
    if (!picked && apps.length) picked = apps[0].name;
    await loadFiles();
    draw();
  };
  const loadFiles = async () => {
    const app = apps.find((a) => a.name === picked);
    files = [];
    for (const name of app?.files ?? []) {
      const versions = (await ctx.call("maker", "history", picked, name).catch(() => [])).slice().reverse();
      files.push({ name, versions, latest: versions[0]?.version ?? 0, count: versions.length, label: versions.length === 1 ? "1 version" : `${versions.length} versions` });
    }
  };

  const make = async (text, app) => {
    const message = String(text ?? "").trim().slice(0, 4000);
    if (!message || working) return;
    request = message;
    target = app ?? "";
    steps = [];
    answer = null;
    changed = false;
    working = true;
    draw();
    try {
      const said = target ? `Change my app "${target}" (/apps/${target}/): ${message}` : `Make me an app: ${message}`;
      const reply = await ctx.call("bus", "send", "app-maker", { text: said }, { reply: true });
      const stopped = reply.stopReason !== "completed";
      // What it says is what is true: never "Done." with nothing saved, and a run that stopped short says so in words.
      let words = reply.text || (stopped ? STOPPED[reply.stopReason] || "It stopped before it finished. Try asking again." : changed ? "Done." : "Nothing was saved or changed.");
      if (stopped && !changed && reply.stopReason !== "unfinished") words += " Nothing was saved.";
      answer = { text: words, tone: stopped ? "warn" : "ok" };
    } catch (error) {
      answer = { text: error instanceof Error ? error.message : String(error), tone: "danger" };
    }
    working = false;
    await load();
  };

  // Opens the preview again. A save and the check after it come close together: they open it once.
  let soon;
  const reload = () => {
    clearTimeout(soon);
    soon = setTimeout(() => {
      revision++;
      draw();
    }, 300);
  };

  ctx.on("agent:toolResult", ({ agent, tool, ok }) => {
    if (agent !== "app-maker" || !working) return;
    steps = [...steps, { n: steps.length + 1, text: STEPS[tool] ?? tool, ok }];
    draw();
  });
  // A save shows at once: the list, the file versions, and the preview opened again.
  ctx.on("maker:changed", async ({ app }) => {
    changed = true;
    if (!picked || app === picked || !apps.some((a) => a.name === app)) picked = app;
    await load();
    reload();
  });
  // The app maker checks the app as it runs: open it (again) in the preview.
  ctx.on("maker:check", async ({ app }) => {
    if (picked !== app) {
      picked = app;
      await load();
    }
    reload();
  });

  // In a space: a member shared an app, or a new version of one.
  ctx.on("maker:shared", async () => {
    await loadShared();
    draw();
  });

  ctx.ui.onEvent(async (action, value) => {
    if (action === "make") return make(value?.text, value?.app);
    if (action === "model" && typeof value === "string") {
      // The person's pick, for every app: the one that answers until they pick another.
      await ctx.call("llm", "prefer", value).catch(() => {});
      await readModels();
      return draw();
    }
    if (action === "pick") {
      picked = String(value);
      open = "";
      await loadFiles();
      return draw();
    }
    if (action === "reload") return reload();
    if (action === "folder" && picked) {
      const result = await ctx.call("maker", "saveToFolder", picked).catch((error) => ({ ok: false, error: error.message }));
      folder = result.ok ? { text: `Saved ${result.files.length} files to the folder ${result.folder}.`, tone: "ok" } : { text: `Not saved: ${result.error}`, tone: "warn" };
      return draw();
    }
    if (action === "open-folder") {
      const result = await ctx.call("maker", "openFolder").catch((error) => ({ ok: false, error: error.message }));
      folder = result.ok
        ? { text: `Opened ${result.app} from the folder${result.skipped?.length ? `, leaving out ${result.skipped.join(", ")}` : ""}.`, tone: "ok" }
        : { text: `Not opened: ${result.error}`, tone: "warn" };
      if (result.ok) picked = result.app;
      return load();
    }
    if (action === "link" && picked) {
      const result = await ctx.call("maker", "link", picked).catch((error) => ({ ok: false, error: error.message }));
      linking = !result.ok
        ? { text: `No link was made: ${result.error}`, tone: "warn" }
        : {
            text: `${result.via === "clipboard" ? "The link is copied: paste it to whoever should have the app." : result.via === "share" ? "The link is shared." : "Here is the link: copy it and send it to whoever should have the app."} It holds the app's ${result.files.length} files and none of your data. Anyone who opens it sees every file before it is added.${result.length > 4000 ? " It is a long link, and some chat apps cut long links short: if it won't open for someone, use Save to a folder." : ""}`,
            tone: "ok",
            url: result.via ? "" : result.url,
          };
      return draw();
    }
    if (action === "take-link") {
      const result = await ctx.call("maker", "takeLink").catch((error) => ({ ok: false, error: error.message }));
      linking = result.ok ? { text: `Added. It is yours now: changing it changes only your copy.`, tone: "ok", url: "" } : { text: `Not added: ${result.error}`, tone: "warn", url: "" };
      if (result.ok) picked = result.app;
      return load();
    }
    if (action === "drop-link") {
      await ctx.call("maker", "dropLink").catch(() => {});
      linking = null;
      return load();
    }
    if (action === "share" && picked) {
      const result = await ctx.call("maker", "share", picked).catch((error) => ({ ok: false, error: error.message }));
      sharing = result.ok ? { text: `Shared with the space. Each member sees it in their apps, to accept.`, tone: "ok" } : { text: `Not shared: ${result.error}`, tone: "warn" };
      return load();
    }
    if (action === "unshare" && picked) {
      const result = await ctx.call("maker", "unshare", picked).catch((error) => ({ ok: false, error: error.message }));
      sharing = result.ok ? { text: `No longer shared. Members who accepted it keep their copy.`, tone: "ok" } : { text: `Still shared: ${result.error}`, tone: "warn" };
      return load();
    }
    if (action === "copy-in") {
      const result = await ctx.call("maker", "copyIn", String(value)).catch((error) => ({ ok: false, error: error.message }));
      sharing = result.ok ? { text: `Copied into this space. Share it with the space when you're ready.`, tone: "ok" } : { text: `Not copied: ${result.error}`, tone: "warn" };
      if (result.ok) picked = String(value);
      return load();
    }
    if (action === "accept") {
      const result = await ctx.call("maker", "accept", String(value)).catch((error) => ({ ok: false, error: error.message }));
      sharing = result.ok ? null : { text: `Not accepted: ${result.error}`, tone: "warn" };
      if (result.ok) picked = String(value);
      return load();
    }
    if (action === "history") {
      open = open === value ? "" : String(value);
      return draw();
    }
    const restore = /^restore:(.+):(\d+)$/.exec(action);
    if (restore) {
      const result = await ctx.call("maker", "restore", picked, restore[1], Number(restore[2])).catch((error) => ({ ok: false, error: error.message }));
      if (!result.ok) answer = { text: `Not restored: ${result.error}`, tone: "warn" };
      await load();
    }
  });

  void load();
  // The models start beside it, some a little later: read them again as they come.
  for (const wait of [500, 1500, 4000]) setTimeout(() => readModels().then(draw), wait);
}
