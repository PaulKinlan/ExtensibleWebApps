// A wait in the checks really waits. Playwright's `waitForFunction` does not wait for a promise: given an
// `async` function it returns at once, so the check goes on before the thing it reads has happened, and
// fails only when the machine is slow (the space sync check did, once in a while). Those waits are
// written with `until` (tests/until.mjs) instead. This reads the checks' own files, and needs no browser.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";

const TESTS = fileURLToPath(new URL("..", import.meta.url));

function files(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : files(path);
    return /\.m?js$/.test(entry.name) ? [path] : [];
  });
}

/** The lines of `source` where waitForFunction is given an async function. */
export function asyncWaits(source) {
  const found = [];
  for (const match of source.matchAll(/waitForFunction\(\s*async\b/g)) found.push(source.slice(0, match.index).split("\n").length);
  return found;
}

export default async function ({ check }) {
  // Not this file, whose sample below has two on purpose.
  const found = files(TESTS).filter((path) => path !== fileURLToPath(import.meta.url)).flatMap((path) => asyncWaits(readFileSync(path, "utf8")).map((line) => `${relative(TESTS, path)}:${line}`));
  check("checks: no wait hands waitForFunction an async function, which it would not wait for (use until from tests/until.mjs)", found.length === 0, found.join(", "));
  // The reading above finds one on a line of its own, and one written across two lines.
  const sees = asyncWaits("a\nawait page.waitForFunction(async () => 1);\nawait page\n  .waitForFunction(\n    async () => 2);\npage.waitForFunction(() => 3);");
  check("checks: the reading that finds such a wait finds one on one line and one across lines, and not a plain one", JSON.stringify(sees) === "[2,4]", JSON.stringify(sees));
}
