#!/bin/sh
# Stage what Pages publishes into $1 (default _site): the checkout minus dev files.
# An exclude-list, not an allow-list: a new asset ships by default, and the test checks
# every page reference resolves inside the staged copy.
set -eu
out=${1:-_site}
rm -rf "$out"
mkdir -p "$out"
rsync -a \
  --exclude=/.git --exclude=/.github --exclude=/.gitignore --exclude=/.claude \
  --exclude=/node_modules --exclude=/package.json --exclude=/package-lock.json \
  --exclude=/README.md --exclude=/test --exclude=/scripts --exclude=/_site \
  --exclude=.DS_Store \
  ./ "$out"/
