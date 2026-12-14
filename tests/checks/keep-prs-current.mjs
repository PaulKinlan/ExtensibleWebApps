// What the keep-prs-current bot does to each open pull request when main moves on, run for real against a
// repository made here (.github/scripts/keep-prs-current.sh), with a stand-in for `gh` that writes down what
// it was asked. And the step that merges main into a check's checkout (.github/actions/with-main).
//
// The point of both: a push made with a workflow's token leaves a pull request's own runs held for an approval
// nobody gives, so the bot pushes only when it has to, and otherwise starts every check on the branch, where
// each merges main in for itself. No browser; skipped on Windows, where the bot never runs.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SCRIPT = join(ROOT, ".github/scripts/keep-prs-current.sh");
const WITH_MAIN = join(ROOT, ".github/actions/with-main/with-main.sh");
const LIST = readFileSync(join(ROOT, ".github/pr-checks.txt"), "utf8");
const CHECKS = LIST.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#") && !l.startsWith("!"));

// `gh api`, as far as the script uses it: answers from files in $GH_FAKE, and writes each call to calls.log.
const GH = `#!/usr/bin/env bash
echo "$*" >> "$GH_FAKE/calls.log"
case "$*" in
  *"/pulls?state=open"*) cat "$GH_FAKE/pulls" ;;
  *"keep-prs-current.yml/runs"*) cat "$GH_FAKE/newer" ;;
  *"/actions/runs?head_sha="*) if [ -s "$GH_FAKE/busy" ]; then echo 1; sed -i 1d "$GH_FAKE/busy"; else echo 0; fi ;;
  *"-X POST"*"/dispatches"*) [ ! -f "$GH_FAKE/refuse-dispatch" ] ;;
  *) : ;;
esac
`;

export default async function ({ check }) {
  if (process.platform === "win32") return;
  const dir = mkdtempSync(join(tmpdir(), "keep-prs-"));
  try {
    const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.test", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.test", GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" };
    const origin = join(dir, "origin.git");
    const work = join(dir, "work");
    const fake = join(dir, "gh");
    const git = (cwd, ...args) => execFileSync("git", args, { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
    const write = (cwd, path, text) => (mkdirSync(dirname(join(cwd, path)), { recursive: true }), writeFileSync(join(cwd, path), text));
    const commit = (cwd, message, files) => {
      for (const [path, text] of Object.entries(files)) write(cwd, path, text);
      git(cwd, "add", "-A");
      git(cwd, "commit", "-q", "-m", message);
    };
    const NEW = { ".github/pr-checks.txt": LIST, ".github/actions/with-main/action.yml": "name: With main\n" };

    mkdirSync(fake);
    writeFileSync(join(fake, "gh"), GH);
    chmodSync(join(fake, "gh"), 0o755);
    git(dir, "init", "-q", "--bare", "-b", "main", origin);
    git(dir, "clone", "-q", origin, work);
    git(work, "checkout", "-q", "-b", "main");

    // main as it was when the branches left it. `old` leaves before the checks could merge main in themselves.
    commit(work, "start", { "a.txt": "a\n", "shared.txt": "one\n", "docs/api.md": "api 1\n" });
    git(work, "branch", "old");
    commit(work, "the list and the step", NEW);
    for (const name of ["clean", "conflict", "generated", "current"]) git(work, "branch", name);
    const on = (name, message, files) => (git(work, "checkout", "-q", name), commit(work, message, files));
    on("old", "old's work", { "old.txt": "old\n" });
    on("clean", "clean's work", { "clean.txt": "clean\n" });
    on("conflict", "conflict's work", { "shared.txt": "theirs\n" });
    on("generated", "generated's work", { "generated.txt": "g\n", "docs/api.md": "api from a branch\n" });
    // main moves on.
    on("main", "main moves on", { "shared.txt": "two\n", "docs/api.md": "api 2\n", "new-on-main.txt": "n\n" });
    on("current", "current's work", { "current.txt": "c\n" });
    git(work, "merge", "-q", "--no-edit", "main");
    git(work, "checkout", "-q", "main");
    git(work, "push", "-q", "origin", "--all");

    const branches = ["clean", "old", "conflict", "generated", "current"];
    writeFileSync(join(fake, "pulls"), branches.map((b, i) => `${i + 1} ${b}\n`).join(""));
    const heads = () => Object.fromEntries(branches.map((b) => [b, git(origin, "rev-parse", b)]));
    const hasMain = (b) => spawnSync("git", ["merge-base", "--is-ancestor", "main", b], { cwd: origin, env }).status === 0;
    const run = (newer) => {
      writeFileSync(join(fake, "newer"), `${newer}\n`);
      writeFileSync(join(fake, "calls.log"), "");
      git(work, "checkout", "-q", "main");
      const done = spawnSync("bash", [SCRIPT], { cwd: work, env: { ...env, PATH: `${fake}:${process.env.PATH}`, GH_FAKE: fake, REPO: "o/r", GITHUB_RUN_NUMBER: "7", SETTLE: "0", WAIT_SECONDS: "0" }, encoding: "utf8" });
      const log = readFileSync(join(fake, "calls.log"), "utf8");
      const calls = log.split("\n").filter(Boolean);
      const started = (b) => calls.filter((c) => c.includes("/dispatches") && c.endsWith(`ref=${b}`)).map((c) => /workflows\/([^/]+)\/dispatches/.exec(c)?.[1]);
      return { ...done, log, calls, started, out: `${done.stdout}\n${done.stderr}` };
    };
    const all = (list) => list.length === CHECKS.length && CHECKS.every((c) => list.includes(c));

    // A newer merge's run is waiting: this one leaves everything to it.
    const before = heads();
    const waiting = run(1);
    check(
      "keep-prs-current: when a newer merge's run is waiting, this run pushes nothing and starts no checks (one update for a burst of merges)",
      waiting.status === 0 && JSON.stringify(heads()) === JSON.stringify(before) && !waiting.calls.some((c) => c.includes("/dispatches") || c.includes("/pulls")),
      waiting.out.slice(-400),
    );

    const first = run(0);
    const after = heads();
    check("keep-prs-current: the run ends well", first.status === 0, first.out.slice(-600));
    check(
      "keep-prs-current: a branch main merges into cleanly is not pushed to (so none of its runs is held), and every check on the list is started on it, once each",
      after.clean === before.clean && all(first.started("clean")) && first.started("clean").length === CHECKS.length,
      `head ${before.clean.slice(0, 7)} then ${after.clean.slice(0, 7)}; started: ${first.started("clean").join(", ")}`,
    );
    check(
      "keep-prs-current: a branch that already has main is left alone, with no checks started",
      after.current === before.current && first.started("current").length === 0,
      first.started("current").join(", "),
    );
    check(
      "keep-prs-current: a branch from before checks merged main in themselves is given main by a push, then every check is started",
      after.old !== before.old && hasMain("old") && all(first.started("old")),
      `started: ${first.started("old").join(", ")}`,
    );
    const comment = /issues\/3\/comments -f body=[^]*?(?=\napi |$)/.exec(first.log)?.[0];
    check(
      "keep-prs-current: a branch that really conflicts is left alone, and its pull request is told which files need a person",
      after.conflict === before.conflict && first.started("conflict").length === 0 && !!comment && comment.includes("shared.txt"),
      comment ?? "no comment",
    );
    check(
      "keep-prs-current: a branch whose only conflict is a generated file is settled with main's copy and pushed, then every check is started",
      after.generated !== before.generated && hasMain("generated") && git(origin, "show", "generated:docs/api.md") === "api 2" && git(origin, "show", "generated:generated.txt") === "g" && all(first.started("generated")),
      `started: ${first.started("generated").join(", ")}`,
    );

    // The same main again (a run started by hand, say): nothing is pushed a second time.
    const again = run(0);
    check("keep-prs-current: run again with nothing new, it pushes nothing", JSON.stringify(heads()) === JSON.stringify(after) && again.status === 0, again.out.slice(-300));

    // A pull request's own runs are still going on the clean branch (asked twice, busy both times, then free).
    writeFileSync(join(fake, "busy"), "going\ngoing\n");
    const waited = run(0);
    const asked = waited.calls.findIndex((c) => c.includes("/actions/runs?head_sha="));
    const began = waited.calls.findIndex((c) => c.includes("/dispatches"));
    check(
      "keep-prs-current: while a pull request's own runs are still going on its head, the bot waits, so it stops none of them; then it starts every check once",
      waited.status === 0 && waited.calls.filter((c) => c.includes("/actions/runs?head_sha=")).length === 3 && asked < began && waited.started("clean").length === CHECKS.length && all(waited.started("clean")),
      waited.out.slice(-400),
    );

    // A check it can't start is said, with what to do, and the others are still started.
    writeFileSync(join(fake, "refuse-dispatch"), "");
    const refused = run(0);
    rmSync(join(fake, "refuse-dispatch"));
    check("keep-prs-current: a check that can't be started is a warning that says how to start it by hand", refused.status === 0 && /::warning::Couldn't start .* on clean .*Run workflow/.test(refused.out), refused.out.slice(-300));

    // The step in each check: a one-commit checkout of the branch becomes the branch with main merged in.
    const shallow = (branch) => {
      const at = join(dir, `checkout-${branch}`);
      git(dir, "clone", "-q", "--depth", "1", "--branch", branch, `file://${origin}`, at);
      const done = spawnSync("bash", [WITH_MAIN], { cwd: at, env, encoding: "utf8" });
      return { at, ...done, out: `${done.stdout}\n${done.stderr}` };
    };
    const merged = shallow("clean");
    check(
      "with-main: a check started on a branch tests the branch with main merged in, without pushing",
      merged.status === 0 && existsSync(join(merged.at, "new-on-main.txt")) && existsSync(join(merged.at, "clean.txt")) && git(origin, "rev-parse", "clean") === after.clean,
      merged.out.slice(-300),
    );
    const has = shallow("current");
    check("with-main: a branch that already has main is tested as it is", has.status === 0 && git(has.at, "rev-parse", "HEAD") === after.current, has.out.slice(-300));
    const clash = shallow("conflict");
    check(
      "with-main: when main no longer merges, the check fails and says which files and what to do",
      clash.status === 1 && /::error::Main no longer merges into this branch.*shared\.txt.*git merge origin\/main/.test(clash.out),
      clash.out.slice(-300),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
