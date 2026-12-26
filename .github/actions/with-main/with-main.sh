#!/usr/bin/env bash
# Merges main into the checkout it is run in, without pushing anything (see action.yml beside this file).
set -euo pipefail

# A checkout is usually one commit deep: a merge needs the history both sides share.
shallow=$(git rev-parse --is-shallow-repository)
if [ "$shallow" = "true" ]; then
  git fetch --quiet --no-tags --unshallow origin "+refs/heads/main:refs/remotes/origin/main"
else
  git fetch --quiet --no-tags origin "+refs/heads/main:refs/remotes/origin/main"
fi

if git merge-base --is-ancestor origin/main HEAD; then
  echo "This branch already has main ($(git rev-parse --short origin/main)): testing it as it is."
  exit 0
fi

if git -c user.name="github-actions[bot]" -c user.email="41898282+github-actions[bot]@users.noreply.github.com" merge --quiet --no-edit origin/main; then
  echo "Testing this branch ($(git rev-parse --short HEAD^1)) with main ($(git rev-parse --short origin/main)) merged in, as a pull request's run does."
  exit 0
fi

files=$(git diff --name-only --diff-filter=U | tr '\n' ' ')
git merge --abort || true
echo "::error::Main no longer merges into this branch, so it can't be tested with main. These files conflict: ${files}. Merge main into the branch (git fetch origin main && git merge origin/main), settle those files, and push."
exit 1
