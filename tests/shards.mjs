// Splits the feature checks (tests/checks/*.mjs) across several machines.
//
//   SHARD=2/4 node tests/platform.test.mjs     the second of four shares
//
// Run whole, the browser checks took 13 to 15 of the 20 minutes a job may take, and nearly all of that was the
// feature files, one after another. Each share runs what every check file may rely on (the workbench's own
// checks and every demo, about half a minute) and then its part of the feature files, in name order as before.
// Without SHARD everything runs, as `npm test` always has.
//
// The split is by how long each file takes, so the shares finish together: the longest files are dealt first,
// each to the share with the least so far. LONG says roughly how many seconds the slow ones take on GitHub's
// runners; any file not named counts as OTHER. These are hints for balance only: a new check file needs no line
// here, and a wrong number makes one share slower, never a check missed (every file is in exactly one share,
// whatever the numbers). The run prints each file's time and names any that have outgrown their hint.

/** Seconds, roughly, for the files that take long. Sorted by name, one per line. */
export const LONG = {
  "agent-checks": 20,
  "device-model": 35,
  "glowfall-together": 10,
  "hot-reload-leak": 30,
  "layout-sanity": 120,
  "llm-refused-key": 25,
  "llm-stream": 15,
  "perf-budget": 10,
  "preload-hints": 20,
  "provider-stops": 10,
  "space-model": 35,
  "space-plugins": 10,
  "space-server": 130,
  "space-sync": 10,
  "space-sync-rbac": 15,
};
/** What a file not in LONG counts as. */
export const OTHER = 3;

/** `SHARD` as { index, count }, counting from 1, or undefined when it isn't set. Anything else stops the run. */
export function parse(value) {
  if (value === undefined || value === "") return undefined;
  const match = /^([1-9]\d*)\/([1-9]\d*)$/.exec(value);
  const [index, count] = match ? [Number(match[1]), Number(match[2])] : [0, 0];
  if (!match || index > count) throw new Error(`SHARD is "${value}": write it as which share of how many, like SHARD=2/4. Leave it unset to run every check.`);
  return { index, count };
}

/** The share each name falls in, 1 to `count`: longest first, each to the lightest share so far. The same on every machine. */
export function deal(names, count, long = LONG) {
  const weight = (name) => long[name] ?? OTHER;
  const totals = Array.from({ length: count }, () => 0);
  const dealt = new Map();
  for (const name of [...names].sort((a, b) => weight(b) - weight(a) || (a < b ? -1 : 1))) {
    const lightest = totals.indexOf(Math.min(...totals));
    totals[lightest] += weight(name);
    dealt.set(name, lightest + 1);
  }
  return dealt;
}
