// R85: run.sh (executed with /usr/bin/env, marker present, sandbox)
//   - prints `solo runtime folder: <XDG_RUNTIME_DIR>` on stderr (it lands in app.log), the path equal to the child's XDG_RUNTIME_DIR;
//   - exports XDG_DATA_HOME and XDG_CACHE_HOME inside the solo home, also when the caller exported them elsewhere, and makes them.
// Same sandbox style as tests/solo-r83.test.js. Cleanup: only the /private/tmp/shs.XXXXXX folder the child named, by its exact path,
// and only when it matches the pattern and is empty. Nothing else outside the sandbox is listed, written or removed.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const script = join(rootDir, "scripts/solo.js");
const SHS = /^\/private\/tmp\/shs\.[A-Za-z0-9]{6}$/;
const sandboxes = [];
after(() => { for (const d of sandboxes) rmSync(d, { recursive: true, force: true }); });
const dirOf = (p) => p.slice(0, p.lastIndexOf("/"));

function sandbox() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-r85-")));
  sandboxes.push(root);
  const s = { root, tmp: join(root, "tmp"), bin: join(root, "bin"), cwd: join(root, "cwd"), outside: join(root, "outside"), home: join(root, "fakehome") };
  s.appHome = join(s.home, ".config", "herdr-app");
  for (const d of [s.tmp, s.bin, s.cwd, s.outside, join(s.appHome, "mods")]) mkdirSync(d, { recursive: true });
  return s;
}
const envOf = (s, extra = {}) => ({ PATH: `${s.bin}:/usr/bin:/bin:${dirOf(process.execPath)}`, HOME: s.home, TMPDIR: s.tmp, HERDR_APP_HOME: s.appHome, ...extra });
function made(s) {
  assert.ok(existsSync(script), "scripts/solo.js does not exist");
  const r = spawnSync(process.execPath, [script, "files"], { cwd: s.cwd, encoding: "utf8", env: envOf(s) });
  assert.equal(r.status, 0, r.stderr);
  const home = join(s.tmp, readdirSync(s.tmp)[0]);
  return { home, run: join(home, "run.sh") };
}
const parse = (stdout) => Object.fromEntries(stdout.split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
// Remove only the shs folder the child named, by exact path.
const cleanup = (dir) => { if (dir && SHS.test(dir) && existsSync(dir) && readdirSync(dir).length === 0) rmdirSync(dir); };

test("R85 run.sh prints `solo runtime folder: <XDG_RUNTIME_DIR>` on stderr, equal to the child's XDG_RUNTIME_DIR", () => {
  const s = sandbox();
  const { run } = made(s);
  const r = spawnSync(run, ["/usr/bin/env"], { cwd: s.cwd, encoding: "utf8", env: envOf(s) });
  const dir = parse(r.stdout).XDG_RUNTIME_DIR;
  try {
    assert.equal(r.status, 0, r.stderr);
    const line = r.stderr.split("\n").find((l) => l.startsWith("solo runtime folder: "));
    assert.ok(line, `no "solo runtime folder:" line on stderr:\n${r.stderr}`);
    assert.match(line.slice("solo runtime folder: ".length), SHS);
    assert.equal(line.slice("solo runtime folder: ".length), dir, "the printed folder is not the child's XDG_RUNTIME_DIR");
  } finally { cleanup(dir); }
});

test("R85 XDG_DATA_HOME and XDG_CACHE_HOME are inside the solo home, also when the caller exported them elsewhere, and the folders exist", () => {
  const s = sandbox();
  const { home, run } = made(s);
  const r = spawnSync(run, ["/usr/bin/env"], {
    cwd: s.cwd, encoding: "utf8",
    env: envOf(s, { XDG_DATA_HOME: join(s.outside, "data"), XDG_CACHE_HOME: join(s.outside, "cache") }),
  });
  const env = parse(r.stdout);
  try {
    assert.equal(r.status, 0, r.stderr);
    for (const k of ["XDG_DATA_HOME", "XDG_CACHE_HOME"]) {
      assert.ok(env[k], `the child has no ${k}`);
      assert.ok(env[k].startsWith(home + "/"), `${k}=${env[k]} is not inside the solo home`);
      assert.ok(existsSync(env[k]) && statSync(env[k]).isDirectory(), `${k} folder does not exist`);
    }
    assert.deepEqual(readdirSync(s.outside), [], "something was made at the caller's XDG paths");
  } finally { cleanup(env.XDG_RUNTIME_DIR); }
});

test("R85 with no XDG_DATA_HOME or XDG_CACHE_HOME in the caller env, the child still gets both inside the home", () => {
  const s = sandbox();
  const { home, run } = made(s);
  const r = spawnSync(run, ["/usr/bin/env"], { cwd: s.cwd, encoding: "utf8", env: envOf(s) });
  const env = parse(r.stdout);
  try {
    for (const k of ["XDG_DATA_HOME", "XDG_CACHE_HOME"]) assert.ok((env[k] ?? "").startsWith(home + "/"), `${k}=${env[k]} is not inside the solo home`);
  } finally { cleanup(env.XDG_RUNTIME_DIR); }
});
