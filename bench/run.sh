#!/bin/sh
# Run Terminal-Bench 2.0 tasks through Rogue Scientist, pinned to one commit.
#
#   bench/run.sh <job-name> [harbor run options...]
#
# Example: every task once, with Codex signed in from a ChatGPT sign-in file, two at a time
#   bench/run.sh roguescientist-openai-full --ak inner=openai --env-file ./bench.env -n 2
#
# The source that runs inside the task containers is a snapshot of HEAD taken when this script
# starts, so work in the repository during a long run cannot change what is being measured.
set -eu
REPO=$(cd "$(dirname "$0")/.." && pwd)
JOB=${1:?job name}; shift
OUT=${ROGUESCIENTIST_BENCH_OUT:-/tmp/harbor-jobs}
COMMIT=$(git -C "$REPO" rev-parse --short HEAD)
SNAP=$(mktemp -d "${TMPDIR:-/tmp}/roguescientist-bench-src-$COMMIT-XXXXXX")
git -C "$REPO" archive HEAD | tar -x -C "$SNAP"
mkdir -p "$OUT"
echo "$COMMIT" > "$OUT/$JOB.commit"
echo "Rogue Scientist $COMMIT snapshot: $SNAP"
export ROGUESCIENTIST_BENCH_SOURCE="$SNAP"
export PYTHONPATH="$SNAP/bench/harbor"
cd "$OUT"
exec caffeinate -i harbor run -d terminal-bench@2.0 --agent roguescientist_harbor:RogueScientistAgent --job-name "$JOB" -o "$OUT" -y "$@"
