// What a person turned on isn't lost when two parts of the kernel ask for the list at the same moment.
//
// Which of a person's plugins are on is one list, read from the data folder the first time anyone asks
// (src/kernel/user-plugins.ts). As a kernel starts, several ask at once: the app that is opening lists the
// person's plugins while the account's copy turns on the ones that arrived from another device (std/follow).
// Each asker that found the list not read yet used to read it for itself, and the last to finish replaced the
// list the others had already changed. A model for every app then arrived on a second device turned off,
// and the next round with the account sent that on as if the person had done it ("follow: in a space her
// every-app models are there and on" failed now and then).
//
// No browser is needed to show it: the kernel's own code (bundled here with esbuild, as the kernel's files name
// each other without ".ts") runs against a data folder that answers slowly.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

export default async function ({ check }) {
  const dir = mkdtempSync(join(tmpdir(), "user-plugins-"));
  try {
    const built = await build({ entryPoints: [fileURLToPath(new URL("../../src/kernel/user-plugins.ts", import.meta.url))], bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent" });
    writeFileSync(join(dir, "user-plugins.mjs"), built.outputFiles[0].text);
    const { userPlugins } = await import(pathToFileURL(join(dir, "user-plugins.mjs")).href);
    await lostUpdate(check, userPlugins);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function lostUpdate(check, userPlugins) {
  let written;
  let reads = 0;
  /** A data folder with nothing in it, whose every read takes a moment, as a real one's does. */
  const store = {
    readJson: async (_name, fallback) => {
      reads++;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return fallback;
    },
    writeJson: async (_name, value) => void (written = JSON.parse(JSON.stringify(value))),
    listFiles: async () => [],
    readText: async () => undefined,
    changed: new Set(),
  };
  const plugins = userPlugins(store, "http://localhost");
  // All at once, before the list has been read: a mark, an app listing its plugins, and a second mark.
  await Promise.all([plugins.mark("_everywhere", "model-a", true), plugins.list("demos/trip"), plugins.mark("_everywhere", "model-b", true)]);
  check(
    "two plugins turned on while the list of what is on was still being read are both on, and the list was read once",
    JSON.stringify(written) === '{"_everywhere":["model-a","model-b"]}' && reads === 1,
    `${JSON.stringify(written)}, read ${reads} time${reads === 1 ? "" : "s"}`,
  );
  await plugins.mark("_everywhere", "model-a", false);
  check("and turning one off afterwards leaves the other", JSON.stringify(written) === '{"_everywhere":["model-b"]}', JSON.stringify(written));
}
