// The app maker can't say "Done." with nothing saved (std/maker/module.ts,
// "finishing"; std/agents/runner.js). A real model sometimes stops early:
// its answer is cut off by its own length limit while it writes the files,
// or it just says it is done. Either way the person asked for an app and
// has none.
//
// A stand-in model, added as the person's own plugin for /new/, plays each
// of those: it says "Done." and never saves; its only save is one the maker
// refuses; its answer is cut off, then it says "Done.", and only then
// saves; it saves a page that lists a plugin it didn't write; and it is
// asked a question, where nothing should be saved. The person must never
// see a bare "Done." beside no app: the agent is sent back a fixed number of
// times, and after that they are told what happened and what to try.

/** The stand-in model. Sent as a plugin's source, so everything it needs is inside it. */
function model(ctx) {
  const page = (title, plugins) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <link rel="stylesheet" href="/platform/host.css">
  <script type="module" src="/platform/host.js"></script>
${plugins.map((p) => `  <link rel="plugin" href="${p}">`).join("\n")}
</head>
<body>
  <main><slot name="main"><p>Loading…</p></slot></main>
</body>
</html>`;
  const plugin = (id) => `export const manifest = {
  id: "${id}",
  name: "Hello",
  description: "Says hello.",
  version: "1.0.0",
  permissions: ["ui"],
};

export default function (ctx) {
  ctx.ui.render("main", "hello", { type: "text", text: "Hello from ${id}" });
}`;

  ctx.on("llm:providers", (value) => ({ providers: [...value.providers, { id: "stand-in-model", name: "Stand-in model", ready: true }] }));
  ctx.on("llm:complete", async (request) => {
    if (request.provider !== "stand-in-model") return;
    const usage = { input: 10, output: 2 };
    if (!request.system.startsWith("You make small web apps")) return { text: "Nothing to do.", stop: "end", usage };
    const first = String(request.messages[0].content);
    const last = request.messages.at(-1);
    const told = last.role === "user" ? String(last.content) : "";
    const tools = request.messages.filter((m) => m.role === "tool").map((m) => m.name);
    const call = (name, args) => ({ text: "", toolCalls: [{ id: `c${request.messages.length}`, name, args }], stop: "tool", usage });
    const done = { text: "Done.", stop: "end", usage };
    ctx.log("stand-in-asked " + JSON.stringify({ about: first.slice(first.indexOf(": ") + 2, first.indexOf(": ") + 40), turn: request.messages.length, told: told.slice(0, 160), tools }));

    // Says it is done, whatever it is told, and never saves.
    if (first.includes("never saved")) return done;
    // Its only save is a page the maker refuses, each time it is sent back.
    if (first.includes("refused page")) {
      if (last.role !== "tool") return call("maker_save", { app: "refused-page", files: [{ name: "app.html", text: page("Refused", []).replace("</head>", "<script>alert(1)</script></head>") }] });
      return done;
    }
    // Cut off by its length limit, then "Done." with nothing saved, and only then the app.
    if (first.includes("third time lucky")) {
      if (request.messages.length === 1) return { text: "", toolCalls: [], stop: "length", usage };
      if (told.startsWith("Your last answer was cut off")) return done;
      if (told.startsWith("You can't finish yet")) return call("maker_save", { app: "third-time", files: [{ name: "app.html", text: page("Third time", ["hello.js"]) }, { name: "hello.js", text: plugin("third-time-hello") }], note: "Says hello" });
      return { text: "Made it: /apps/third-time/. It says hello.", stop: "end", usage };
    }
    // Saves a page that lists a plugin it didn't write, then is told, and writes it.
    if (first.includes("half an app")) {
      if (request.messages.length === 1) return call("maker_save", { app: "half-app", files: [{ name: "app.html", text: page("Half", ["hello.js", "ghost.js"]) }, { name: "hello.js", text: plugin("half-app-hello") }], note: "Half of it" });
      if (told.includes("ghost.js")) return call("maker_save", { app: "half-app", files: [{ name: "ghost.js", text: plugin("half-app-ghost").replace('"main", "hello"', '"main", "ghost"') }], note: "The other half" });
      if (tools.filter((t) => t === "maker_save").length === 2) return { text: "Made it: /apps/half-app/.", stop: "end", usage };
      return done;
    }
    // A question: nothing is to be made, and it says so.
    if (first.includes("what can you make")) {
      if (request.messages.length === 1) return call("maker_nothing", { why: "They asked a question" });
      return { text: "Small apps: lists, trackers, reminders.", stop: "end", usage };
    }
    return { text: "Nothing to do.", stop: "end", usage };
  });
}
const MODEL = `export const manifest = { id: "stand-in-model", name: "Stand-in model", permissions: ["provide:llm"] };\nexport default ${model.toString()};`;

export default async function ({ check, context, URL }) {
  // A person of its own: the stand-in model and the apps it makes stay out of the other checks' way.
  const own = await context.browser().newContext();
  const page = await own.newPage();
  const review = '[data-key^="review:"]';
  const make = '[data-key^="your-apps@"][data-key$=":make"]';
  const yours = '[data-key^="your-apps@"][data-key$=":apps"]';
  const accept = async (text) => {
    const card = await page.waitForSelector(`${review} >> text=${text}`, { timeout: 15000 }).then(() => true, () => false);
    if (card) await page.click(`${review} >> text="Accept"`);
    return card;
  };
  /** Asks the app maker, and gives what it answered once it has. */
  const ask = async (text, during = async () => true) => {
    await page.fill(`${make} textarea[name="text"]`, text);
    await page.click(`${make} button[type="submit"]`);
    // The answer before this one goes as the app maker starts, and this one comes when it stops.
    await page.waitForSelector(`${make} .answer`, { state: "detached", timeout: 10000 }).catch(() => {});
    const met = await during();
    await page.waitForSelector(`${make} .answer`, { timeout: 30000 }).catch(() => {});
    return {
      met,
      answer: ((await page.textContent(`${make} .answer`).catch(() => "")) ?? "").trim(),
      tone: (await page.getAttribute(`${make} ui-card:has(> .answer)`, "tone").catch(() => "")) ?? "",
    };
  };
  /** The stand-in's turns for one request, once the trace has as many as expected. */
  const turns = async (about, expected) => {
    const read = ([about]) =>
      window.__host.traces
        .filter((e) => e.plugin === "stand-in-model" && e.detail?.startsWith("stand-in-asked"))
        .map((e) => JSON.parse(e.detail.slice(15)))
        .filter((t) => t.about.startsWith(about));
    await page.waitForFunction(([about, expected]) => window.__host.traces.filter((e) => e.plugin === "stand-in-model" && e.detail?.startsWith("stand-in-asked") && e.detail.includes(about)).length >= expected, [about, expected], { timeout: 5000 }).catch(() => {});
    return page.evaluate(read, [about]);
  };
  /** The apps in the person's folder, read as the service worker would: each with the files it has. */
  const saved = () =>
    page.evaluate(async () => {
      const out = {};
      try {
        let dir = await navigator.storage.getDirectory();
        for (const part of ["made", "apps"]) dir = await dir.getDirectoryHandle(part);
        for await (const [name, folder] of dir.entries()) {
          out[name] = [];
          for await (const [file] of folder.entries()) out[name].push(file);
          out[name].sort();
        }
      } catch {
        // No folder: nothing was made.
      }
      return out;
    });

  try {
    await page.goto(`${URL}new/`);
    await page.waitForFunction(() => window.__host);
    await page.waitForSelector(`${make} textarea`, { timeout: 10000 });
    await page.evaluate((data) => window.__host.command("user:add", { app: "new", files: [{ name: "stand-in-model.js", data }] }), MODEL);
    await page.evaluate(() => window.__host.command("user:on", { app: "new", id: "stand-in-model" }));
    await page.waitForFunction(() => window.__host.traces.some((e) => e.name === "plugin:ready" && e.plugin?.startsWith("stand-in-model")), null, { timeout: 10000 }).catch(() => {});

    // "Done." with nothing saved.
    const never = await ask("an app that is never saved");
    const neverTurns = await turns("an app that is never saved", 3);
    check("a model that says Done without saving is sent back, twice and no more", neverTurns.length === 3 && neverTurns.slice(1).every((t) => t.told.startsWith("You can't finish yet. Nothing was saved in this turn")), JSON.stringify(neverTurns.map((t) => t.told.slice(0, 60))));
    check("then the person is told nothing was saved and what to try, not Done", /No app was saved/.test(never.answer) && /Try asking again, ask for something smaller, or pick a different model/.test(never.answer) && !/^Done\.?$/.test(never.answer) && never.tone === "warn", `${never.tone}: ${never.answer}`);
    check("…and nothing is in their apps, not even a stray file", JSON.stringify(await saved()) === "{}", JSON.stringify(await saved()));

    // A save the maker refuses.
    const refused = await ask("an app with a refused page");
    const refusedTurns = await turns("an app with a refused page", 6);
    check("a model whose save is refused is sent back with why", refusedTurns.some((t) => t.told.includes("the last save was refused") && /script/.test(t.told)), JSON.stringify(refusedTurns.map((t) => t.told.slice(0, 120))));
    check("then the person is told no app was saved, and why the save was turned down", /No app was saved/.test(refused.answer) && /script/.test(refused.answer) && /Try asking again/.test(refused.answer) && refused.tone === "warn", `${refused.tone}: ${refused.answer}`);
    check("…and the refused page is nowhere in their apps", JSON.stringify(await saved()) === "{}", JSON.stringify(await saved()));

    // Cut off, then "Done.", then the app.
    const third = await ask("an app that is third time lucky", () => accept("makes Third time, at /apps/third-time/, with app.html, hello.js"));
    const thirdTurns = await turns("an app that is third time lucky", 4);
    check("an answer cut off by the model's length limit is no answer: the model is told and goes on", thirdTurns[1]?.told.startsWith("Your last answer was cut off"), JSON.stringify(thirdTurns.map((t) => t.told.slice(0, 60))));
    check("sent back, the model saves the app, after the review card as ever", third.met && JSON.stringify((await saved())["third-time"]) === '["app.html","hello.js"]', JSON.stringify(await saved()));
    check("and then it may finish, with what it said", third.answer.startsWith("Made it: /apps/third-time/") && third.tone === "ok", `${third.tone}: ${third.answer}`);

    // A page that lists a plugin nobody wrote.
    const half = await ask("half an app", async () => (await accept("makes Half, at /apps/half-app/, with app.html, hello.js")) && (await accept("your app Half: changes ghost.js")));
    const halfTurns = await turns("half an app", 4);
    check("an app whose page lists a plugin that was never saved isn't finished: the model is told which file", halfTurns.some((t) => t.told.startsWith("You can't finish yet. half-app isn't whole") && t.told.includes("ghost.js")), JSON.stringify(halfTurns.map((t) => t.told.slice(0, 100))));
    check("it saves the missing plugin and finishes", half.met && JSON.stringify((await saved())["half-app"]) === '["app.html","ghost.js","hello.js"]' && half.answer.startsWith("Made it: /apps/half-app/"), `${half.answer} ${JSON.stringify(await saved())}`);

    // A question: nothing to make.
    const before = JSON.stringify(await saved());
    const question = await ask("what can you make?");
    const questionTurns = await turns("what can you make?", 2);
    check("a turn that only answers a question finishes without being sent back", questionTurns.length === 2 && question.answer === "Small apps: lists, trackers, reminders." && question.tone === "ok", `${questionTurns.length} turns; ${question.tone}: ${question.answer}`);
    check("…and changes nothing", JSON.stringify(await saved()) === before, JSON.stringify(await saved()));
    check("the apps the person has are the ones that were really saved", await page.waitForSelector(`${yours} >> text=Third time`, { timeout: 10000 }).then(() => true, () => false));
  } finally {
    await own.close();
  }
}
