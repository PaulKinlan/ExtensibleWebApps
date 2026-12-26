#!/usr/bin/env bash
# What the "Keep PRs current" workflow runs each time main changes (.github/workflows/keep-prs-current.yml
# says why). For every open pull request whose branch is in this repository:
#
#   - it already has main: nothing to do.
#   - main merges cleanly: nothing is pushed. The checks a pull request needs (.github/pr-checks.txt) are
#     started on the branch, where each merges main in on its runner (.github/actions/with-main), so the
#     pull request's head commit shows results against the newest main. If the pull request's own runs are
#     still going on that commit, it waits for them, so none is stopped and left showing as cancelled.
#   - the only conflicts are generated files, or the branch carries generated files: settle them (main's
#     docs/api.md; the registry files leave the repo), push the merge, and start the checks on it.
#   - anything else conflicts: leave the branch alone and keep one comment on the pull request up to date
#     with the files that need a person.
#
# Why it doesn't push a clean merge: a push made with a workflow's token leaves the pull request's own runs
# waiting for someone to approve them ("action_required"), which GitHub does on purpose and only another
# kind of token avoids. They never ran, and the pull request showed as unstable. Not pushing leaves none.
#
# Needs: REPO (owner/name), GH_TOKEN, and a full checkout of main as the working folder. SETTLE is how many
# seconds to wait first, so merges that land close together are handled once, by the last one's run.
#
# Everything is inside main(), which bash reads whole before running it: the script checks out other
# branches as it goes, which would otherwise change this file under it.

main() {
  set -u
  # Generated files no pull request should carry (regenerate-reference.yml, scripts/generated.mjs).
  GENERATED="docs/api.md packages/catalog.json packages/index.html packages/index.json"
  MARKER="<!-- keep-prs-current -->"
  LIST=".github/pr-checks.txt"

  # Main's list of checks, read now, before any other branch is checked out.
  if [ ! -f "$LIST" ]; then echo "::error::$LIST is missing: it names the checks to start on each pull request. Put it back (one workflow file name to a line)."; exit 1; fi
  # (Lines that start with "!" are workflows left out on purpose.)
  CHECKS=$(grep -v '^[[:space:]]*[#!]' "$LIST" | grep -v '^[[:space:]]*$' | tr -d '\r')
  if [ -z "$CHECKS" ]; then echo "::error::$LIST names no checks. Add the workflow files that run on pull requests, one to a line."; exit 1; fi

  # Merges that land close together: wait, then leave the work to the newest merge's run if there is one.
  # (Asked of the runs, not of main: a commit this repository's workflows push to main starts no run.)
  if [ "${SETTLE:-0}" -gt 0 ]; then
    echo "Waiting ${SETTLE}s in case another merge is about to land."
    sleep "$SETTLE"
  fi
  if [ -n "${GITHUB_RUN_NUMBER:-}" ]; then
    newer=$(gh api "repos/$REPO/actions/workflows/keep-prs-current.yml/runs?per_page=30" --jq "[.workflow_runs[] | select(.run_number > $GITHUB_RUN_NUMBER and .status != \"completed\")] | length") || newer=0
    if [ "${newer:-0}" -gt 0 ]; then
      echo "::notice::Main has changed again since this run began. The run for the newest change updates the pull requests, once."
      exit 0
    fi
  fi

  # The comment this workflow keeps on a PR: written, replaced, or removed.
  note() {
    local pr="$1" body="$2" id
    id=$(gh api "repos/$REPO/issues/$pr/comments?per_page=100" --jq ".[] | select(.body | startswith(\"$MARKER\")) | .id" | head -1)
    if [ -n "$body" ]; then
      if [ -n "$id" ]; then gh api -X PATCH "repos/$REPO/issues/comments/$id" -f body="$MARKER
$body" >/dev/null
      else gh api "repos/$REPO/issues/$pr/comments" -f body="$MARKER
$body" >/dev/null; fi
    elif [ -n "$id" ]; then gh api -X DELETE "repos/$REPO/issues/comments/$id" >/dev/null; fi
  }

  # Every check a pull request needs, once, on the branch as GitHub has it now.
  start_checks() {
    local checks
    for checks in $CHECKS; do
      if gh api -X POST "repos/$REPO/actions/workflows/$checks/dispatches" -f ref="$branch" >/dev/null; then echo "started $checks on $branch"
      else echo "::warning::Couldn't start $checks on $branch (pull request #$pr). Start it by hand: Actions, that workflow, Run workflow, branch $branch."; fi
    done
  }

  # Is a pull request's own run still going on this branch's head? Starting the same check again would stop
  # it, and the stopped run would stay on the pull request as "cancelled", beside the new one.
  busy() {
    local sha going
    sha=$(git rev-parse "origin/$1")
    going=$(gh api "repos/$REPO/actions/runs?head_sha=$sha&event=pull_request&per_page=100" --jq '[.workflow_runs[] | select(.status != "completed")] | length') || going=0
    [ "${going:-0}" -gt 0 ]
  }

  # A branch that merges cleanly: start its checks now, or once the runs already going on it have finished.
  WAITING="$(mktemp)"
  start_checks_when_free() {
    if busy "$branch"; then
      echo "checks are still running on $branch: its checks against the newest main start when they finish"
      echo "$pr $branch $(git rev-parse "origin/$branch")" >> "$WAITING"
    else
      start_checks
    fi
  }

  # GitHub won't let this workflow's token push a change to .github/workflows,
  # so a merge that brings one in is left for a person.
  push() {
    if git push -q origin "$branch"; then
      note "$pr" ""
      # A push made with this workflow's token starts no check that runs: the pull request's own runs wait for
      # an approval. So the merge commit, now the pull request's head, gets its checks started here.
      start_checks
    else
      git reset -q --hard "origin/$branch"
      note "$pr" "Main has moved on and merges cleanly into this branch, but this bot couldn't push the merge (main changed \`.github/workflows\`, which its token can't do). Merge main into this branch once by hand."
    fi
  }

  # After a merge: the branch's generated files go back to main's (docs/api.md) or out of the repo
  # (the rest), folded into the merge commit, so the branch carries none of them.
  # Says "tidied" when the branch carried any, which is when the merge has to be pushed.
  tidy() {
    local f
    tidied=""
    git checkout -q origin/main -- docs/api.md
    for f in $GENERATED; do [ "$f" = "docs/api.md" ] || git rm -q --cached --ignore-unmatch -- "$f"; done
    if ! git diff --cached --quiet; then git commit -q --amend --no-edit && tidied="yes"; fi
  }

  gh api "repos/$REPO/pulls?state=open&per_page=100" \
    --jq '.[] | select(.head.repo.full_name == .base.repo.full_name) | "\(.number) \(.head.ref)"' |
  while read -r pr branch; do
    echo "::group::#$pr ($branch)"
    git fetch -q origin "$branch" main
    git checkout -q -B "$branch" "origin/$branch"
    if git merge-base --is-ancestor origin/main HEAD; then echo "already current"; note "$pr" ""; echo "::endgroup::"; continue; fi

    # A branch from before the checks could be started with main merged in has to be given main by a push.
    if git cat-file -e "HEAD:$LIST" 2>/dev/null && git cat-file -e "HEAD:.github/actions/with-main/action.yml" 2>/dev/null; then tests_with_main="yes"; else tests_with_main=""; fi

    if git merge -q --no-edit origin/main; then
      tidy
      if [ -n "$tests_with_main" ] && [ -z "$tidied" ]; then
        # Nothing to push: the checks merge main in themselves.
        git reset -q --hard "origin/$branch"
        echo "main merges cleanly: nothing pushed"
        note "$pr" ""
        start_checks_when_free
      else
        push
      fi
    else
      conflicts=$(git diff --name-only --diff-filter=U)
      others=$(for f in $conflicts; do case " $GENERATED " in *" $f "*) ;; *) echo "$f";; esac; done)
      if [ -z "$others" ]; then
        for f in $conflicts; do
          if [ "$f" = "docs/api.md" ]; then git checkout -q origin/main -- "$f"; else git rm -q --cached --ignore-unmatch -- "$f"; rm -f -- "$f"; fi
        done
        git commit -q --no-edit && tidy && push
      else
        git merge --abort
        list=$(echo "$others" | sed 's/^/- `/; s/$/`/')
        note "$pr" "Main has moved on and these files conflict with this branch, so they need a person to merge:

$list

Generated files (\`docs/api.md\`, \`packages/index.*\`, \`packages/catalog.json\`) never need a person: take main's \`docs/api.md\` and \`git rm\` the others."
      fi
    fi
    echo "::endgroup::"
  done

  # The branches whose own runs were still going: look again each minute. A branch that has been pushed to
  # since needs nothing (that push's runs test it with the newest main), and if main changes again the run
  # for that change takes over. After WAIT_MINUTES the checks are started whatever is still going.
  local minutes=0 left pr branch sha
  while [ -s "$WAITING" ]; do
    sleep "${WAIT_SECONDS:-60}"
    minutes=$((minutes + 1))
    if [ -n "${GITHUB_RUN_NUMBER:-}" ]; then
      newer=$(gh api "repos/$REPO/actions/workflows/keep-prs-current.yml/runs?per_page=30" --jq "[.workflow_runs[] | select(.run_number > $GITHUB_RUN_NUMBER and .status != \"completed\")] | length") || newer=0
      if [ "${newer:-0}" -gt 0 ]; then echo "::notice::Main has changed again. The run for that change starts the checks that were waiting."; exit 0; fi
    fi
    left="$(mktemp)"
    while read -r pr branch sha; do
      git fetch -q origin "$branch"
      if [ "$(git rev-parse "origin/$branch")" != "$sha" ]; then echo "$branch has been pushed to since: its own runs test it"; continue; fi
      if [ "$minutes" -lt "${WAIT_MINUTES:-30}" ] && busy "$branch"; then echo "$pr $branch $sha" >> "$left"; continue; fi
      start_checks
    done < "$WAITING"
    mv "$left" "$WAITING"
  done
}

main "$@"
