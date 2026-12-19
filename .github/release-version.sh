#!/usr/bin/env bash
set -euo pipefail

# Include dependencies, build inputs and new packaged files by default.
inputs=(. ':!*.md' ':!docs' ':!images/screenshots' ':!images/icon.svg'
  ':!src/test' ':!.github' ':!.vscode' ':!.gitignore')
changed=$(git diff --name-only --no-renames "$1" HEAD -- "${inputs[@]}")
if [[ -z "$changed" ]]; then
  exit 0
fi

# Count mainline changes, not individual commits on a merged branch. Two
# merges that finish CI out of order must not both choose the same patch.
tag=$(git describe --tags --first-parent --abbrev=0 --match 'v[0-9]*.[0-9]*.[0-9]*' --exclude '*-*' HEAD^)
if [[ ! $tag =~ ^v([0-9]+)\.([0-9]+)\.([0-9]+)$ ]]; then
  echo "Expected a stable Courier version tag, got $tag" >&2
  exit 1
fi
major=${BASH_REMATCH[1]}
minor=${BASH_REMATCH[2]}
patch=${BASH_REMATCH[3]}
count=$(git rev-list --count --first-parent "$tag..HEAD" -- "${inputs[@]}")
echo "$major.$minor.$((patch + count))"
