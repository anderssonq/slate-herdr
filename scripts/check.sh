#!/bin/sh
# Fast checks in order, stops at the first failure: lint, types, unit suite, live-cx, locked tests.
# Exit 0 when all pass, 1 when one fails, 2 when it cannot start. It asks nothing and writes no files of its own.
# Run it alone: a second suite at the same time makes the timing tests fail.
cd "$(dirname "$0")/.." || exit 2
command -v npm >/dev/null || { echo "check: npm is not in PATH" >&2; exit 2; }

start=$(date +%s)

# step <name> <command...>: one line when it passes, the useful lines of its output when it fails.
step() {
  name=$1; shift
  t=$(date +%s)
  if out=$("$@" </dev/null 2>&1); then
    echo "ok    $name ($(($(date +%s) - t)) s)"
    return
  fi
  echo "FAIL  $name ($(($(date +%s) - t)) s): $*" >&2
  # Test runs print thousands of lines: show the red tests and where they are, or else the end of the output.
  red=$(printf '%s\n' "$out" | grep -E -A 4 "^ *(not ok |✖ |test at |location: |error: |# fail )")
  if [ -n "$red" ]; then printf '%s\n' "$red" | head -n 40 >&2
  else printf '%s\n' "$out" | tail -n 40 >&2
  fi
  exit 1
}

# The lock file has the shasum format, so a machine without test-lock.sh (CI) can still verify it.
locks() {
  if command -v test-lock.sh >/dev/null; then test-lock.sh verify
  else shasum -a 256 -c --quiet .test-lock
  fi
}

step lint npm run -s lint
# tsc is the only tool here that Node does not bring: without it the step is left out, and it says so.
if command -v tsc >/dev/null; then step types npm run -s types; else echo "skip  types (tsc is not in PATH)"; fi
step unit npm test
step live-cx node --test --test-timeout=30000 tests/live-cx.test.js
if [ -f .test-lock ]; then step locks locks; fi
echo "check ok ($(($(date +%s) - start)) s)"
