// The checks a pull request needs are one list, .github/pr-checks.txt, and nothing can be left off it.
//
// The keep-prs-current bot starts every workflow on that list on a pull request's branch when main moves on
// (.github/scripts/keep-prs-current.sh). A workflow that runs on pull requests and isn't on the list would be
// missing from the results a pull request is merged on; one that is on the list and can't be started by the
// bot, or tests the branch without main, would say less than a pull request's own run. Both fail here, with
// what to add. No browser.
import { readdirSync, readFileSync } from "node:fs";

const ROOT = new URL("../../", import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), "utf8");

/** The `on:` block of a workflow, as written. */
const triggers = (text) => /^on:[ \t]*(.*)\n((?:[ \t]+.*\n|[ \t]*\n)*)/m.exec(text)?.slice(1).join("\n") ?? "";
/** A workflow's jobs: each one's name and its text. */
const jobs = (text) => {
  const body = text.slice(text.search(/^jobs:[ \t]*$/m));
  return [...body.matchAll(/^ {2}([\w-]+):[ \t]*\n((?:(?: {3,}.*)?\n)*)/gm)].map((m) => ({ name: m[1], text: m[2] }));
};

export default async function ({ check }) {
  const lines = read(".github/pr-checks.txt")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  const list = lines.filter((line) => !line.startsWith("!"));
  // Left out on purpose: "!name", with the reason in the comment above it.
  const leftOut = lines.filter((line) => line.startsWith("!")).map((line) => line.slice(1).trim());
  const files = readdirSync(new URL(".github/workflows/", ROOT)).filter((f) => /\.ya?ml$/.test(f)).sort();
  const onPullRequests = files.filter((f) => /^\s*pull_request(_target)?\s*:?/m.test(triggers(read(`.github/workflows/${f}`))));

  const unlisted = onPullRequests.filter((f) => !list.includes(f) && !leftOut.includes(f));
  check(
    "every workflow that runs on pull requests is in .github/pr-checks.txt, so the bot starts it too when main moves on",
    onPullRequests.length >= 5 && unlisted.length === 0,
    unlisted.length ? `add to .github/pr-checks.txt (or, with a reason, as "!name"): ${unlisted.join(", ")}` : `${onPullRequests.length} workflows`,
  );

  const strangers = [...list, ...leftOut].filter((f) => !onPullRequests.includes(f));
  const twice = [...list, ...leftOut].filter((f, i, both) => both.indexOf(f) !== i);
  check(
    "everything in .github/pr-checks.txt, started or left out, is a workflow here that runs on pull requests, named once",
    strangers.length === 0 && twice.length === 0,
    `not a pull request workflow: ${strangers.join(", ") || "none"}; named twice: ${twice.join(", ") || "none"}`,
  );

  // The bot can start it, and what it starts tests the branch with main, as a pull request's run does.
  const problems = [];
  for (const file of list.filter((f) => files.includes(f))) {
    const text = read(`.github/workflows/${file}`);
    if (!/^\s*workflow_dispatch\s*:?/m.test(triggers(text))) problems.push(`${file}: add workflow_dispatch under on:`);
    for (const job of jobs(text)) {
      // A checkout of the branch (one with no `ref:`) is followed by the step that merges main in.
      const steps = job.text.split(/\n(?= {6}- )/);
      steps.forEach((step, i) => {
        if (!/uses:\s*actions\/checkout@/.test(step) || /^\s+ref:/m.test(step)) return;
        if (!/uses:\s*\.\/\.github\/actions\/with-main\s*$/m.test(steps[i + 1] ?? "")) problems.push(`${file}, job ${job.name}: put "- uses: ./.github/actions/with-main" straight after its checkout`);
      });
    }
  }
  check("each of those can be started by the bot (workflow_dispatch) and merges main in after its checkout (.github/actions/with-main)", problems.length === 0, problems.join("; "));

  // The workflow that writes to main must not do so when the bot starts it on a branch.
  const reference = jobs(read(".github/workflows/regenerate-reference.yml"));
  const writer = reference.find((j) => j.name === "reference")?.text ?? "";
  const reader = reference.find((j) => j.name === "untouched")?.text ?? "";
  check(
    "started on a branch, Regenerate API reference only checks the branch (untouched): the job that writes docs/api.md runs on main alone",
    /^\s+if:.*github\.ref == 'refs\/heads\/main'/m.test(writer) && /^\s+if:.*github\.ref != 'refs\/heads\/main'/m.test(reader),
  );

  const bot = read(".github/workflows/keep-prs-current.yml");
  check("the bot runs .github/scripts/keep-prs-current.sh, which reads the list", /bash \.github\/scripts\/keep-prs-current\.sh/.test(bot) && read(".github/scripts/keep-prs-current.sh").includes('LIST=".github/pr-checks.txt"'));
}
