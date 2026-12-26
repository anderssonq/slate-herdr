// scripts/types.js: what it does with the answer of tsc. A stand-in tsc answers, so no TypeScript is needed here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../scripts/types.js", import.meta.url));
const OWN = "lib/panel.js(3,1): error TS2339: Property 'a' does not exist on type '{}'.";
const UPSTREAM = "lib/send.js(58,14): error TS2554: Expected 0 arguments, but got 1.\n  A line that explains it.";

// answer: { out, code } of the stand-in (or `end`, its last shell line, in place of `code`), or null for a PATH without tsc.
function types(answer) {
  const bin = mkdtempSync(join(tmpdir(), "slate-herdr-types-"));
  try {
    if (answer) writeFileSync(join(bin, "tsc"), `#!/bin/sh\ncat <<'END'\n${answer.out}\nEND\n${answer.end ?? `exit ${answer.code}`}\n`, { mode: 0o755 });
    const r = spawnSync(process.execPath, [script], { encoding: "utf8", env: { PATH: answer ? `${bin}:/usr/bin:/bin` : bin } });
    return { code: r.status, out: r.stdout, err: r.stderr };
  } finally { rmSync(bin, { recursive: true, force: true }); }
}

test("no fault passes", () => {
  assert.equal(types({ out: "", code: 0 }).code, 0);
});

test("a fault in an upstream copy is counted and passes", () => {
  const r = types({ out: UPSTREAM, code: 2 });
  assert.equal(r.code, 0);
  assert.match(r.out, /1 known/);
});

test("a fault in an own file fails and is the only one shown", () => {
  const r = types({ out: `${UPSTREAM}\n${OWN}`, code: 2 });
  assert.equal(r.code, 1);
  assert.equal(r.err.trim(), OWN);
});

test("a fault outside lib/ (the config) fails", () => {
  assert.equal(types({ out: "tsconfig.json(2,3): error TS5023: Unknown compiler option.", code: 1 }).code, 1);
});

test("a tsc that fails with no words is not clean", () => {
  assert.equal(types({ out: "", code: 1 }).code, 2);
});

test("a tsc that dies after some known faults is not clean", () => {
  for (const end of ["exit 134", "kill -9 $$", "echo panic >&2; exit 2"]) assert.equal(types({ out: UPSTREAM, end }).code, 2, end);
});

test("no tsc in PATH says so", () => {
  const r = types(null);
  assert.equal(r.code, 2);
  assert.match(r.err, /not in PATH/);
});
