// A plugin that asks where it is as it starts is told the screen its tab opened at.
//
// A tab says its screen to the kernel twice: with its app as it opens, and again once the app is open (and on every
// move after). It used to be only the second, so a plugin that called router.current() while its app was still
// opening was told "/", the app's front screen, and had to hear router:changed to find out better. One that
// listened a moment after the kernel raised it never did: the reading list opened from a shared link to a book
// sometimes showed the list instead (about one first visit in thirty; "a first visit to a screen's address gets the
// server's 404.html" in tests/demos/reading-list.mjs failed that often).
//
// The fixture (tests/fixtures/first-screen-app/) asks once and never listens, so it shows what the first answer
// was. It is put in the browser as an app made there (/apps/where/), as launch-late.mjs does. And so the order
// doesn't depend on the machine, every page here holds its second telling (the `url` message) back for a second and
// a half: the plugin has always started and asked by then, as the reading list's did when the race was lost.
import { readFileSync } from "node:fs";
import { watchErrors } from "../page-errors.mjs";

const fixture = (name) => readFileSync(new URL(`../fixtures/first-screen-app/${name}`, import.meta.url), "utf8");
const FILES = Object.fromEntries(["app.html", "where.js"].map((name) => [name, fixture(name)]));

export default async function ({ check, context, URL, errors }) {
  const own = await context.browser().newContext();
  const view = '[data-key^="where@"]';
  await own.addInitScript(() => {
    const post = MessagePort.prototype.postMessage;
    MessagePort.prototype.postMessage = function (message, ...rest) {
      if (message?.t === "url" && !window.__urlHeld) {
        window.__urlHeld = true; // only the first: the one that follows the app's opening
        return void setTimeout(() => post.call(this, message, ...rest), 1500);
      }
      return post.call(this, message, ...rest);
    };
  });
  try {
    const page = await own.newPage();
    watchErrors(page, errors, "first-screen");
    await page.goto(`${URL}demos/habits/app.html`);
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => {});
    await page.waitForLoadState("load");
    await page.evaluate(async (files) => {
      let dir = await navigator.storage.getDirectory();
      for (const part of ["made", "apps", "where"]) dir = await dir.getDirectoryHandle(part, { create: true });
      for (const [name, text] of Object.entries(files)) {
        const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
        await writable.write(text);
        await writable.close();
      }
    }, FILES);

    /** What the plugin was told first, in a tab opened at `address` inside the app. */
    const firstAnswer = async (tab, address) => {
      await tab.goto(`${URL}apps/where/${address}`);
      return tab.waitForSelector(`${view} >> text=first answer`, { timeout: 15000 }).then((el) => el.textContent(), () => "nothing drawn");
    };
    // The same tab, so the kernel (and its router) is already running, then a tab of its own with a kernel still to start.
    const warm = await firstAnswer(page, "thing/42?tab=notes");
    check("a plugin's first router.current() is the screen its tab opened at, with the kernel already running", warm === 'first answer /thing/42 {"tab":"notes"}', warm);
    const front = await firstAnswer(page, "");
    check("opened at the app's own address, the first answer is the front screen", front === "first answer / {}", front);

    // Each time in a tab of its own, as a link opened from elsewhere: the answer never depends on what started first.
    const answers = [];
    for (let i = 0; i < 5; i++) {
      const tab = await own.newPage();
      watchErrors(tab, errors, "first-screen");
      answers.push(await firstAnswer(tab, `thing/${i}`));
      await tab.close({ runBeforeUnload: true });
    }
    check("and so it is in a new tab each time", answers.every((a, i) => a === `first answer /thing/${i} {}`), answers.join("; "));

    // The app's plugins are still told once the app is open: a plugin that only listens draws as before.
    await page.goto(`${URL}apps/where/thing/7`);
    await page.waitForSelector(`${view} >> text=first answer`, { timeout: 15000 }).catch(() => {});
    const told = await page
      .waitForFunction(() => window.__host?.traces.filter((e) => e.kind === "dispatch" && e.name === "router:changed").length === 1, null, { timeout: 8000 })
      .then(() => true, () => false);
    check("router:changed is still raised once for the screen a tab opens at, after its app has opened", told, told ? "" : await page.evaluate(() => JSON.stringify(window.__host.traces.filter((e) => /router/.test(e.name)).map((e) => `${e.kind}:${e.name}`))));
  } finally {
    await own.close();
  }
}
