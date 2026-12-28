// A page with an agent draws as soon as a page without one.
//
// Agent pages were the slow ones: the homepage's first view took 764 ms where Habits took 272. Measured
// (npm run first-draw), none of that was the agents, the model or the tools starting. It was three waits:
//
//   - the agent loop (std/agents/runner.js) was asked for once per agent, and a browser sends a second request
//     for an address only when the first has answered: an app with three agents waited two round trips more.
//     The page now asks once (src/shared/agent-runner.ts, loopOf).
//   - the part of the kernel that reads agent files imports a small file of its own, which no page named, so it
//     was asked for a round trip after the reader arrived. The build now names it too (vite.preload.ts).
//   - a tab shows only its own app's views, and was told which plugins those are only when every one of them had
//     started: the first view waited for the slowest plugin, an agent that draws nothing included. The kernel now
//     says so as soon as each is installed and its worker asked for, and again at the end (src/kernel/apps.ts).
//
// The third means a person can press something before every plugin has started. What they do is kept until the
// app has opened (src/kernel/kernel.ts), so nothing they did is acted on before a plugin that checks it is
// listening. So this also holds that the first press on Chat, made before the agent it is for is running, is
// answered, and that a form sent before the agent that checks its writes has started is still checked.
import { readFileSync } from "node:fs";
import { watchErrors } from "../page-errors.mjs";

const DIST = new globalThis.URL("../../dist/", import.meta.url);
/** How long the agents' loop is held back here, so they start well after everything else. */
const LATE = 2500;

/** A model that answers at once, in place of the app's own: sent as the source of the plugin the app links. */
function model(ctx) {
  ctx.on("llm:providers", (value) => ({ providers: [...value.providers, { id: "fake-model", name: "Scripted model", ready: true }] }));
  ctx.on("llm:complete", (request) => (request.provider === "fake-model" ? { text: "Answered after starting late", stop: "end", usage: { input: 1, output: 1 } } : undefined));
}
const MODEL = `export const manifest = { id: "fake-model", name: "Scripted model", permissions: ["provide:llm"] };\nexport default ${model.toString()};`;

export default async function ({ check, context, URL, errors }) {
  // ---- What the build names ----
  const platform = JSON.parse(readFileSync(new globalThis.URL("platform/preload.json", DIST), "utf8"));
  const reader = platform.agents.find((file) => /\/file-[\w-]{8}\.js$/.test(file));
  const imports = reader ? [...readFileSync(new globalThis.URL(`.${reader}`, DIST), "utf8").matchAll(/\bfrom\s*"\.\/([\w.-]+\.js)"|\bimport\s*"\.\/([\w.-]+\.js)"/g)].map((m) => `/assets/${m[1] ?? m[2]}`).filter((file) => !/\/browser-/.test(file)) : [];
  const page = readFileSync(new globalThis.URL("demos/assistant/app.html", DIST), "utf8");
  const unnamed = [reader, ...imports].filter((file) => !file || !platform.agents.includes(file) || !page.includes(`href="${file}"`));
  check("a page that links an agent names the kernel's agent file reader and every file the reader imports, so none is asked for after another", !!reader && !unnamed.length, unnamed.length ? `not named: ${unnamed.join(", ")}` : [reader, ...imports].join(", "));

  // ---- In a browser: the assistant demo, with its agents' loop arriving late and a scripted model ----
  // (No service worker, so the page's own requests can be counted and rewritten.)
  const own = await context.browser().newContext({ serviceWorkers: "block" });
  try {
    let loops = 0;
    await own.route(`${URL}std/agents/runner.js`, async (route) => {
      loops++;
      const response = await route.fetch();
      // The loop waits before it does anything: both agents start, and listen, well after the rest of the app.
      await route.fulfill({ response, body: `await new Promise((r) => setTimeout(r, ${LATE}));\n${await response.text()}` });
    });
    // The page's hint for the loop is taken out: a hinted file held back here is asked for again by the page's
    // own fetch, which would hide whether each agent asked.
    await own.route(`${URL}demos/assistant/app.html`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(/[ \t]*<link\b[^>]*agents\/runner\.js[^>]*data-preload[^>]*>\r?\n?/g, "") });
    });
    await own.route(`${URL}std/llm/anthropic.js`, (route) => route.fulfill({ contentType: "text/javascript", body: MODEL }));
    const tab = await own.newPage();
    watchErrors(tab, errors, "agent-first-view");
    const chat = '[data-key^="chat@"]';
    /** The agents whose workers have said they are ready, as the kernel's trace has it. */
    const ready = () => tab.evaluate(() => window.__host.traces.filter((e) => e.name === "plugin:ready" && /^(assistant|builder)\b/.test(e.plugin ?? "")).map((e) => e.plugin));
    await tab.goto(`${URL}demos/assistant/app.html`);
    const drawn = await tab.waitForSelector('[data-key="library:books"], [data-key^="library"]', { timeout: 10000 }).then(() => true, () => false);
    const atFirstView = await ready();
    check("an app's first view is drawn while its agents are still starting: it no longer waits for the slowest plugin", drawn && !atFirstView.length, `drawn ${drawn}, agents ready by then: ${atFirstView.join() || "none"}`);

    // The first press, before the agent it is for is running.
    const listed = await tab.waitForFunction((s) => [...document.querySelectorAll(`${s} select[data-action="agent"] option`)].some((o) => o.value === "assistant"), chat, { timeout: 10000 }).then(() => true, () => false);
    if (listed) {
      await tab.selectOption(`${chat} select[data-action="agent"]`, "assistant");
      await tab.fill(`${chat} input[name="text"]`, "Are you there?");
      await tab.click(`${chat} button[type="submit"]`);
    }
    const atPress = await ready();
    const answered = await tab.waitForSelector(`${chat} >> text=Answered after starting late`, { timeout: 20000 }).then(() => true, () => false);
    // (The trace reaches the page a little after what it tells of.)
    await tab.waitForFunction(() => window.__host.traces.some((e) => e.name === "plugin:ready" && /^assistant\b/.test(e.plugin ?? "")), null, { timeout: 8000 }).catch(() => {});
    const after = await ready();
    check(
      "the first press on Chat, made before the agent has started, is answered once it has",
      listed && !atPress.includes("assistant") && answered && after.includes("assistant"),
      `agent listed ${listed}, ready at the press: ${atPress.join() || "none"}, answered ${answered}, ready after: ${after.join() || "none"}`,
    );
    check("the agent loop two agents run is asked for once, not once each", loops === 1, `${loops} requests for /std/agents/runner.js`);
  } finally {
    await own.close();
  }

  // ---- What the person does waits for the app to have opened ----
  // The security demo's agent is asked before a book that holds a long run of digits is saved, and blocks when it
  // can't answer. Drawn early, the form can be sent before that agent is listening: the write must wait for it,
  // not go through unchecked. Here the agent starts late and has no model that answers, so the write is refused.
  const guarded = await context.browser().newContext({ serviceWorkers: "block" });
  try {
    await guarded.route(`${URL}std/agents/runner.js`, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: `await new Promise((r) => setTimeout(r, ${LATE}));\n${await response.text()}` });
    });
    const silent = `export const manifest = { id: "fake-model", name: "Scripted model", permissions: ["provide:llm"] };
export default (ctx) => {
  ctx.on("llm:providers", (value) => ({ providers: [...value.providers, { id: "fake-model", name: "Scripted model", ready: true }] }));
  ctx.on("llm:complete", (request) => (request.provider === "fake-model" ? { text: "I have nothing to say.", stop: "end", usage: { input: 1, output: 1 } } : undefined));
};`;
    await guarded.route(`${URL}std/llm/anthropic.js`, (route) => route.fulfill({ contentType: "text/javascript", body: silent }));
    const tab = await guarded.newPage();
    watchErrors(tab, errors, "agent-first-view");
    const form = '[data-key="library:books"] ui-form';
    const ready = () => tab.evaluate(() => window.__host.traces.some((e) => e.name === "plugin:ready" && /^security\b/.test(e.plugin ?? "")));
    await tab.goto(`${URL}demos/security/app.html`);
    await tab.waitForSelector(`${form} input[name="title"]`, { timeout: 10000 });
    await tab.fill(`${form} input[name="title"]`, "Sent early");
    await tab.fill(`${form} input[name="author"]`, "4111 1111 1111 1111");
    await tab.click(`${form} button[type="submit"]`);
    const sentBefore = !(await ready());
    const said = () => tab.evaluate((sel) => (document.querySelector(sel)?.shadowRoot?.textContent ?? "") + (document.querySelector(sel)?.textContent ?? ""), form);
    await tab.waitForFunction((sel) => /Security/.test((document.querySelector(sel)?.shadowRoot?.textContent ?? "") + (document.querySelector(sel)?.textContent ?? "")), form, { timeout: 30000 }).catch(() => {});
    const refused = /Security[^.]*/.exec(await said())?.[0] ?? "";
    const saved = await tab.waitForSelector('[data-key="library:books"] ui-table >> text=Sent early', { timeout: 1500 }).then(() => true, () => false);
    check(
      "a form sent before the agent that checks its writes has started waits for that agent: the write is checked, not let through",
      sentBefore && !!refused && !saved,
      `sent before the agent was ready: ${sentBefore}, the form said: ${String(refused).replace(/\s+/g, " ").slice(0, 160) || "nothing"}, saved: ${saved}`,
    );
  } finally {
    await guarded.close();
  }
}
