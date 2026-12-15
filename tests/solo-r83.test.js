// R83 / R83a: run.sh gives the Herdr child a short runtime folder (the socket path must stay under the 104-byte limit).
//   (1) run.sh makes it with `mktemp -d /private/tmp/shs.` and exports XDG_RUNTIME_DIR to it, after the marker, app home and
//       no-args checks (line order; the LAST export of XDG_RUNTIME_DIR counts and must not point into the home);
//   (2) run with /usr/bin/env (marker present): XDG_RUNTIME_DIR matches ^/private/tmp/shs\.[A-Za-z0-9]{6}$, exists, mode 0700,
//       owned by the user, empty, and its length + 50 <= 103;
//   (3) a no-args run and a marker-missing run call mktemp never (a logging mktemp shim on PATH records every call);
//   (4) run.sh holds no rm or rmdir;
//   (5) when mktemp fails, run.sh exits non-zero and the command never runs (`D=$(mktemp -d /private/tmp/shs.XXXXXX) || exit 1`).
// Contract: run.sh calls `mktemp` by name (found through PATH), not by an absolute path, so a test can put a shim in front.
// Same sandbox style as tests/solo-r78.test.js. Only test (2) touches /private/tmp, through the real mktemp: it leaves one empty
// shs.* folder, which the test removes by its exact path (rmdir of an empty folder its own run made). Nothing else outside the
// sandbox is listed, written or removed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const script = join(rootDir, "scripts/solo.js");
const MARKER = ".slate-herdr-solo";
const MKTEMP = /mktemp -d ["']?\/private\/tmp\/shs\./;
const sandboxes = [];
after(() => { for (const d of sandboxes) rmSync(d, { recursive: true, force: true }); });
const dirOf = (p) => p.slice(0, p.lastIndexOf("/"));

// failMktemp puts a `mktemp` shim first on PATH: it logs its call to <root>/mktemp-calls.txt and exits 1.
function sandbox({ failMktemp = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-r83-")));
  sandboxes.push(root);
  const s = { root, tmp: join(root, "tmp"), bin: join(root, "bin"), cwd: join(root, "cwd"), home: join(root, "fakehome"), calls: join(root, "shim-calls.txt"), mklog: join(root, "mktemp-calls.txt") };
  s.appHome = join(s.home, ".config", "herdr-app");
  for (const d of [s.tmp, s.bin, s.cwd, join(s.appHome, "mods")]) mkdirSync(d, { recursive: true });
  for (const name of ["herdr", "herdr-app"]) {
    writeFileSync(join(s.bin, name), `#!/bin/sh\necho "${name} $*" >> "${s.calls}"\n`);
    chmodSync(join(s.bin, name), 0o755);
  }
  if (failMktemp) {
    writeFileSync(join(s.bin, "mktemp"), `#!/bin/sh\necho "mktemp $*" >> "${s.mklog}"\nexit 1\n`);
    chmodSync(join(s.bin, "mktemp"), 0o755);
  }
  return s;
}
const envOf = (s) => ({ PATH: `${s.bin}:/usr/bin:/bin:${dirOf(process.execPath)}`, HOME: s.home, TMPDIR: s.tmp, HERDR_APP_HOME: s.appHome });
function made(s) {
  assert.ok(existsSync(script), "scripts/solo.js does not exist");
  const r = spawnSync(process.execPath, [script, "files"], { cwd: s.cwd, encoding: "utf8", env: envOf(s) });
  assert.equal(r.status, 0, r.stderr);
  const home = join(s.tmp, readdirSync(s.tmp)[0]);
  return { home, run: join(home, "run.sh") };
}
const runSh = (s, file, args = []) => spawnSync(file, args, { cwd: s.cwd, encoding: "utf8", env: envOf(s) });

test("R83 run.sh makes the runtime folder with mktemp (by name) and exports XDG_RUNTIME_DIR last, after the three checks", () => {
  const { run } = made(sandbox());
  const lines = readFileSync(run, "utf8").split("\n").filter((l) => !/^\s*#/.test(l));
  const at = (re) => lines.findIndex((l) => re.test(l));
  const mk = at(MKTEMP);
  assert.ok(mk >= 0, "run.sh has no `mktemp -d /private/tmp/shs.` line");
  assert.match(lines[mk], /(^|[^/\w])mktemp -d/, "run.sh must call mktemp by name (PATH), not by an absolute path");
  const exports = lines.map((l, i) => [l, i]).filter(([l]) => /\bexport\b[^\n]*\bXDG_RUNTIME_DIR\b/.test(l));
  assert.ok(exports.length >= 1, "run.sh does not export XDG_RUNTIME_DIR");
  const [lastLine, exp] = exports[exports.length - 1];
  assert.doesNotMatch(lastLine, /SOLO_HOME|xdg-run/, "the last export of XDG_RUNTIME_DIR still points into the home");
  const marker = at(new RegExp(MARKER.replace(/\./g, "\\.")));
  const appHome = at(/\.config\/herdr-app/);
  const noArgs = at(/\$#/);
  for (const [name, i] of [["marker", marker], ["app home", appHome], ["no-args", noArgs]]) {
    assert.ok(i >= 0, `run.sh has no ${name} check line`);
    assert.ok(mk > i, `the runtime folder is made (line ${mk + 1}) before the ${name} check (line ${i + 1})`);
    assert.ok(exp > i, `XDG_RUNTIME_DIR is exported (line ${exp + 1}) before the ${name} check (line ${i + 1})`);
  }
});

test("R83 run.sh run: XDG_RUNTIME_DIR is a short /private/tmp/shs.XXXXXX folder, mode 0700, owned by the user, empty", () => {
  const s = sandbox();
  const { run } = made(s);
  const r = runSh(s, run, ["/usr/bin/env"]);
  assert.equal(r.status, 0, r.stderr);
  const dir = r.stdout.split("\n").find((l) => l.startsWith("XDG_RUNTIME_DIR="))?.slice("XDG_RUNTIME_DIR=".length);
  assert.ok(dir, "the child has no XDG_RUNTIME_DIR");
  try {
    assert.match(dir, /^\/private\/tmp\/shs\.[A-Za-z0-9]{6}$/);
    assert.ok(existsSync(dir), "the folder does not exist");
    const st = statSync(dir);
    assert.ok(st.isDirectory());
    assert.equal(st.mode & 0o777, 0o700, "the folder is not 0700");
    assert.equal(st.uid, process.getuid(), "the folder is not owned by the user");
    assert.deepEqual(readdirSync(dir), [], "the folder is not empty");
    // Margin 50: the longest socket under the folder is herdr-core/<session>.holder.<8 hex>.sock, and the limit is 103 bytes.
    assert.ok(dir.length + 50 <= 103, `a socket path would be ${dir.length + 50} bytes (limit 103)`);
  } finally {
    // Only the exact folder this run made, and only when it matches the pattern and is empty.
    if (dir && /^\/private\/tmp\/shs\.[A-Za-z0-9]{6}$/.test(dir) && existsSync(dir) && readdirSync(dir).length === 0) rmdirSync(dir);
  }
});

test("R83a a no-args run and a marker-missing run never call mktemp", () => {
  const s = sandbox({ failMktemp: true });
  const { home, run } = made(s);
  // Red until run.sh calls mktemp at all (then the log below guards the early exits).
  assert.match(readFileSync(run, "utf8"), MKTEMP, "run.sh does not make a runtime folder yet");
  runSh(s, run, []);
  rmSync(join(home, MARKER));
  const r = runSh(s, run, ["/usr/bin/true"]);
  assert.notEqual(r.status, 0, "run.sh ran without the marker");
  assert.equal(existsSync(s.mklog) ? readFileSync(s.mklog, "utf8") : "", "", "an early exit called mktemp");
});

test("R83a when mktemp fails, run.sh exits non-zero and the command never runs", () => {
  const s = sandbox({ failMktemp: true });
  const { run } = made(s);
  const r = runSh(s, run, [join(s.bin, "herdr-app"), "status"]);
  assert.ok(existsSync(s.mklog), "run.sh never called mktemp (by name, through PATH)");
  assert.notEqual(r.status, 0, "run.sh went on after a failed mktemp");
  assert.equal(existsSync(s.calls), false, "the command ran although mktemp failed");
});

test("R83 run.sh has no rm or rmdir (the folder is never removed by the script)", () => {
  const { run } = made(sandbox());
  const code = readFileSync(run, "utf8").split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
  assert.doesNotMatch(code, /(^|[^\w-])(rm|rmdir)(\s|$)/m);
});
