#!/bin/bash
# Used by the GitHub workflows: commit the given paths if they changed, then push, retrying if another job pushed first.
# usage: tools/publish.sh "commit message" path [path ...]
set -u
msg="$1"; shift
git config user.name "ballknowledge bot"
git config user.email "bot@users.noreply.github.com"
git add -A -- "$@" || exit 1
if git diff --cached --quiet; then echo "nothing changed"; exit 0; fi
git commit -q -m "$msg" || exit 1
for i in 1 2 3 4 5; do
  if git pull -q --rebase --autostash && git push -q; then echo "pushed"; exit 0; fi
  git rebase --abort 2>/dev/null
  sleep $((i * 5))
done
echo "could not push after 5 tries"; exit 1
