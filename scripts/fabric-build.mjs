// Writes the source snapshot that /_fabric/source serves. Part of the build.
//
//   <out>/manifest.json   the version, and the SHA-256 of each file
//   <out>/src-<xx>.json   { sha256: text } for every hash that starts with <xx>
//
// Only text files that Git tracks are included, so an ignored file (.dev.vars, say) can't be
// published. Files are grouped because a Worker may have at most 20,000 assets.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export function buildFabricSnapshot(root, out) {
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const version = git("rev-parse", "HEAD").trim().slice(0, 12);
  const files = {};
  const groups = new Map();
  for (const path of git("ls-files", "-z").split("\0").filter(Boolean).sort()) {
    const full = join(root, path);
    // A symbolic link could point outside the repository.
    if (!lstatSync(full, { throwIfNoEntry: false })?.isFile()) continue;
    const bytes = readFileSync(full);
    const text = bytes.toString("utf8");
    if (bytes.includes(0) || !Buffer.from(text, "utf8").equals(bytes)) continue; // not text
    const hash = createHash("sha256").update(bytes).digest("hex");
    files[path] = hash;
    const group = hash.slice(0, 2);
    if (!groups.has(group)) groups.set(group, {});
    groups.get(group)[hash] = text;
  }
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  for (const [group, texts] of groups) {
    writeFileSync(join(out, `src-${group}.json`), JSON.stringify(texts));
  }
  writeFileSync(join(out, "manifest.json"), JSON.stringify({ version, files }));
  console.log(`fabric-build: ${Object.keys(files).length} files at ${version} -> ${out}`);
}

// node scripts/fabric-build.mjs <repository> <output folder>
if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [root, out] = [resolve(process.argv[2]), resolve(process.argv[3])];
  // Installed as a package there is no Git checkout to list, and no site to serve it.
  if (existsSync(join(root, ".git"))) buildFabricSnapshot(root, out);
}
