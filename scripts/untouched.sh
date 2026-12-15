#!/bin/sh
# AC-LINT-6: main.json, shipped mods, herdsidian* files, keys.json and layouts/.state/* are unchanged
# against .spec/baseline.sha256. The rail clicks change layouts/.state/slate-herdr.json by design (R3), so it is skipped.
cd "$(dirname "$0")/.." || exit 2
grep -v 'layouts/\.state/slate-herdr\.json' .spec/baseline.sha256 | shasum -a 256 -c --quiet - && echo "untouched ok"
