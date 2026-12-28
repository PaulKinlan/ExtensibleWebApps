// Waits for something that takes an `await` to find out, in a page.
//
// Playwright's `page.waitForFunction` does not wait for a promise: given an `async` function it sees the
// promise itself, which counts as true, and returns at once with whatever the first try resolved to. So a
// wait written that way never waits. `until` asks again from here instead, with `page.evaluate`, which
// does wait for the promise: it resolves with the first truthy answer, or `false` when the time is up.
// A try that throws (the page is between two addresses, say) counts as "not yet".

/**
 * @template T, A
 * @param {import("playwright").Page} page
 * @param {(arg: A) => T | Promise<T>} ask run in the page; may be async
 * @param {A} [arg]
 * @param {{ timeout?: number, every?: number }} [options] milliseconds
 * @returns {Promise<T | false>}
 */
export async function until(page, ask, arg, { timeout = 10000, every = 100 } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const answer = await page.evaluate(ask, arg).catch(() => false);
    if (answer) return answer;
    if (Date.now() >= end) return false;
    await new Promise((done) => setTimeout(done, every));
  }
}
