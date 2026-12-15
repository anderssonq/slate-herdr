// R78 fix loop for scripts/solo.js and scripts/compare.js (tests/critical-solo-guard.test.js is locked and not edited here).
//   run.sh        unsets the Herdr terminal variables, names a solo session, points updates at a dead port, turns tracking off,
//                 and really aborts: marker missing, SOLO_HOME is or is inside the original HOME's .config/herdr-app.
//   put()         home made with a non-recursive mkdir, writes with O_NOFOLLOW, a destination with nlink > 1 is refused.
//   guard         the temp folder that is, is inside or holds an app home is refused before any folder is made;
//                 a raw --home with a .. part reaches the guard (no resolve() first); importing solo.js with a bad argv[1] is quiet.
//   home content  shared.json selects the slate-herdr layout, keys.json holds the repo sections, stdout has Switch: and Start: lines.
//   compare.js    after the merge the repo footer is sh-usage: an installed copy equal to the repo exits 0 and prints no "accepted" line; any other diff exits 1.
// Same sandbox style as the guard test: TMPDIR, HOME and HERDR_APP_HOME point into a sandbox; `herdr` and `herdr-app` are shims
// on PATH that record a call. Assumed contracts (the code author must meet them or tell me):
//   - shared.json of the solo home has "layout": "slate-herdr" (R78a); run.sh writes SOLO_HOME as a literal;
//   - keys.json of the solo home holds every section of the repo keys.json, deep-equal;
//   - stdout has a "Start:" line (the home run.sh and herdr-app, no " do ") and a "Switch:" line (layout.switch, slate-herdr);
//   - a refusal for a .. part says ".." in its words; a refusal for a link says "link".
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const MARKER = ".slate-herdr-solo";
const sandboxes = [];
after(() => { for (const d of sandboxes) rmSync(d, { recursive: true, force: true }); });
const dirOf = (p) => p.slice(0, p.lastIndexOf("/"));

function sandbox() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-r78-")));
  sandboxes.push(root);
  const s = { root, tmp: join(root, "tmp"), outside: join(root, "outside"), bin: join(root, "bin"), cwd: join(root, "cwd"), home: join(root, "fakehome"), calls: join(root, "shim-calls.txt") };
  s.appHome = join(s.home, ".config", "herdr-app");
  for (const d of [s.tmp, s.outside, s.bin, s.cwd, join(s.appHome, "mods", "x"), join(s.outside, "keep")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(s.appHome, "mods", "x", "main.js"), "// fake real app home\n");
  writeFileSync(join(s.outside, "keep", "data.txt"), "outside data\n");
  for (const name of ["herdr", "herdr-app"]) {
    writeFileSync(join(s.bin, name), `#!/bin/sh\necho "${name} $*" >> "${s.calls}"\n`);
    chmodSync(join(s.bin, name), 0o755);
  }
  return s;
}
function envOf(s, extra = {}) {
  const env = { PATH: `${s.bin}:/usr/bin:/bin:${dirOf(process.execPath)}`, HOME: s.home, TMPDIR: s.tmp, HERDR_APP_HOME: s.appHome, ...extra };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  return env;
}
const script = join(rootDir, "scripts/solo.js");
const needScript = () => assert.ok(existsSync(script), "scripts/solo.js does not exist");
const CRASH = /Cannot find module|MODULE_NOT_FOUND|SyntaxError|TypeError|ReferenceError|at .*\(node:/;
const solo = (s, args, extra) => spawnSync(process.execPath, [script, ...args], { cwd: s.cwd, encoding: "utf8", env: envOf(s, extra) });
const homesIn = (s) => readdirSync(s.tmp).filter((n) => n.startsWith("slate-herdr-solo-")).map((n) => join(s.tmp, n));
function made(s, module = "files") {
  needScript();
  const r = solo(s, [module]);
  assert.equal(r.status, 0, `solo.js exited ${r.status}\n${r.stderr}`);
  const home = homesIn(s)[0];
  assert.ok(home, "no home was made");
  return { home, r, run: join(home, "run.sh") };
}
const runSh = (s, file, args = [], extra) => spawnSync(file, args, { cwd: s.cwd, encoding: "utf8", env: envOf(s, extra) });

function snap(dir) {
  const out = [];
  const go = (d) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n), st = lstatSync(p);
      if (st.isSymbolicLink()) out.push(`${p} -> ${readlinkSync(p)}`);
      else if (st.isDirectory()) { out.push(`${p}/`); go(p); }
      else out.push(`${p} ${st.size} ${readFileSync(p, "utf8")}`);
    }
  };
  go(dir);
  return out.join("\n");
}

// ---- run.sh ----
test("R78 run.sh unsets the four Herdr terminal variables and sets the solo session, a dead update address and no tracking", () => {
  const { run } = made(sandbox());
  const sh = readFileSync(run, "utf8");
  for (const k of ["HC_TERMINAL_SOCKET", "HC_TERMINAL_ID", "HC_RUNTIME", "HC_SCOPE"]) assert.match(sh, new RegExp(`unset[^\\n]*\\b${k}\\b`), `run.sh does not unset ${k}`);
  assert.match(sh, /HC_SESSION=["']?solo-/);
  assert.match(sh, /HERDR_RELEASES_URL=["']?http:\/\/127\.0\.0\.1:9\b/);
  assert.match(sh, /DO_NOT_TRACK=["']?1/);
});

test("R78 run.sh run: the child sees the solo environment, never the caller's terminal variables", () => {
  const s = sandbox();
  const { home, run } = made(s);
  const r = runSh(s, run, ["/usr/bin/env"], { HC_TERMINAL_SOCKET: "/real/socket", HC_TERMINAL_ID: "1", HC_RUNTIME: "x", HC_SCOPE: "y" });
  assert.equal(r.status, 0, r.stderr);
  const env = Object.fromEntries(r.stdout.split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  for (const k of ["HC_TERMINAL_SOCKET", "HC_TERMINAL_ID", "HC_RUNTIME", "HC_SCOPE"]) assert.equal(k in env, false, `${k} leaked into the child`);
  assert.match(env.HC_SESSION ?? "", /^solo-/);
  assert.equal(env.HERDR_RELEASES_URL, "http://127.0.0.1:9");
  assert.equal(env.DO_NOT_TRACK, "1");
  assert.equal(env.HERDR_APP_HOME, home);
  assert.ok(env.HOME.startsWith(home + "/"), "HOME is not inside the solo home");
});

test("R78 run.sh aborts when the marker is missing", () => {
  const s = sandbox();
  const { home, run } = made(s);
  rmSync(join(home, MARKER));
  const r = runSh(s, run, ["/usr/bin/true"]);
  assert.notEqual(r.status, 0, "run.sh ran without the marker");
  assert.match(r.stderr, /\S/);
});

test("R78 run.sh aborts when SOLO_HOME is inside the original HOME's .config/herdr-app", () => {
  const s = sandbox();
  const { home, run } = made(s);
  const inner = join(s.appHome, "solo-inside");
  mkdirSync(inner, { recursive: true });
  writeFileSync(join(inner, MARKER), "");
  // Every mention of the home moves to inner, so the script's own HERDR_APP_HOME check agrees and only the app home check can abort.
  const copy = join(s.root, "run-inside.sh");
  writeFileSync(copy, readFileSync(run, "utf8").split(home).join(inner), { mode: 0o755 });
  assert.equal(runSh(s, join(home, "run.sh"), ["/usr/bin/true"]).status, 0, "the original run.sh should run");
  assert.match(readFileSync(copy, "utf8"), new RegExp(`SOLO_HOME='${inner}'`), "the test could not point SOLO_HOME inside the app home");
  const before = snap(s.appHome);
  const r = runSh(s, copy, ["/usr/bin/true"]);
  assert.notEqual(r.status, 0, "run.sh ran inside the original app home");
  assert.equal(snap(s.appHome), before, "run.sh wrote into the original app home");
});

test("R78a run.sh with no arguments and the marker present starts nothing and writes nothing (its exit code is free)", () => {
  const s = sandbox();
  const { home, run } = made(s);
  const before = [snap(home), snap(s.outside), snap(s.cwd), snap(s.appHome)].join("\n--\n");
  runSh(s, run, []);
  assert.equal(existsSync(s.calls), false, "run.sh started a herdr program");
  assert.equal([snap(home), snap(s.outside), snap(s.cwd), snap(s.appHome)].join("\n--\n"), before, "run.sh wrote something");
});

// ---- put() ----
test("R78 source: the home is made by a non-recursive mkdir, writes use O_NOFOLLOW, nlink is checked", () => {
  needScript();
  const text = readFileSync(script, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
  assert.match(text, /O_NOFOLLOW/, "writes do not use O_NOFOLLOW");
  assert.match(text, /nlink/, "a hard-linked destination is not checked");
  const plain = text.split("\n").filter((l) => /mkdirSync\(/.test(l) && !/recursive/.test(l));
  assert.ok(plain.length >= 1, "no mkdirSync( call without recursive (the new home is made non-recursively)");
});

test("R78 a destination with a hard link (nlink > 1) in a marked home is refused and the linked outside file keeps its bytes", () => {
  needScript();
  const s = sandbox();
  const home = join(s.tmp, "hard");
  mkdirSync(home);
  writeFileSync(join(home, MARKER), "");
  linkSync(join(s.outside, "keep", "data.txt"), join(home, "run.sh"));
  const before = snap(s.outside);
  const r = solo(s, ["files", "--home", home]);
  assert.doesNotMatch(r.stderr, CRASH, `the script crashed:\n${r.stderr}`);
  assert.notEqual(r.status, 0, "a hard-linked destination was accepted");
  assert.match(r.stderr.replaceAll(home, ""), /link/i);
  assert.equal(readFileSync(join(s.outside, "keep", "data.txt"), "utf8"), "outside data\n");
  assert.equal(snap(s.outside), before);
  assert.equal(existsSync(s.calls), false);
});

test("R78 a hard link on a nested destination (a mod file) is refused too", () => {
  needScript();
  const s = sandbox();
  const home = join(s.tmp, "hard2");
  mkdirSync(join(home, "mods", "sh-files"), { recursive: true });
  writeFileSync(join(home, MARKER), "");
  linkSync(join(s.outside, "keep", "data.txt"), join(home, "mods", "sh-files", "main.js"));
  const r = solo(s, ["files", "--home", home]);
  assert.notEqual(r.status, 0);
  assert.equal(readFileSync(join(s.outside, "keep", "data.txt"), "utf8"), "outside data\n");
});

test("R78 a home that is itself a link (lstat) is refused, also when the link stays inside the temp folder", () => {
  needScript();
  const s = sandbox();
  // Only the home itself is judged: a parent that is a link (/var on macOS) is fine.
  mkdirSync(join(s.tmp, "real-home"));
  const target = join(s.tmp, "home-link");
  symlinkSync(join(s.tmp, "real-home"), target);
  const before = snap(s.tmp);
  const r = solo(s, ["files", "--home", target]);
  assert.doesNotMatch(r.stderr, CRASH, r.stderr);
  assert.notEqual(r.status, 0, "a home that is a link was accepted");
  assert.match(r.stderr.replaceAll(target, ""), /link/i);
  assert.equal(snap(s.tmp), before, "something was written through the link");
});

// ---- guard ----
test("R78 TMPDIR that is, is inside or holds the app home is refused and no folder is made there", () => {
  needScript();
  const s = sandbox();
  mkdirSync(join(s.appHome, "tmpx"));
  for (const tmp of [s.appHome, join(s.appHome, "tmpx"), s.home]) {
    const before = snap(s.home);
    const r = solo(s, ["files"], { TMPDIR: tmp });
    assert.doesNotMatch(r.stderr, CRASH, `${tmp}: crashed:\n${r.stderr}`);
    assert.notEqual(r.status, 0, `${tmp}: a TMPDIR at the app home was accepted`);
    assert.match(r.stderr.replaceAll(tmp, ""), /app home/i, `${tmp}: the refusal does not say why`);
    assert.equal(snap(s.home), before, `${tmp}: a folder was made under the fake HOME`);
    assert.equal(readdirSync(tmp).some((n) => n.startsWith("slate-herdr-solo-")), false, `${tmp}: a solo folder was made`);
  }
});

test("R78 a raw --home with a .. part reaches the guard and is refused for the .. part", () => {
  needScript();
  const s = sandbox();
  const target = `${s.tmp}/a/../b`;
  const r = solo(s, ["files", "--home", target]);
  assert.doesNotMatch(r.stderr, CRASH, r.stderr);
  assert.notEqual(r.status, 0, "a .. path was folded and accepted");
  // The words only: the echoed path itself holds the .. part.
  assert.match(r.stderr.replaceAll(target, ""), /\.\./, "the refusal does not name the .. part");
  assert.equal(existsSync(join(s.tmp, "b")), false);
  assert.equal(readdirSync(s.tmp).length, 0);
});

test("R78 importing solo.js when argv[1] is a path that does not exist does not throw", () => {
  needScript();
  const s = sandbox();
  const loader = join(s.root, "loader.mjs");
  writeFileSync(loader, `process.argv[1] = ${JSON.stringify(join(s.root, "no-such-file.js"))};\nconst m = await import(${JSON.stringify(script)});\nconsole.log(typeof m.soloTarget);\n`);
  const r = spawnSync(process.execPath, [loader], { cwd: s.cwd, encoding: "utf8", env: envOf(s) });
  assert.equal(r.status, 0, `the import threw:\n${r.stderr}`);
  assert.match(r.stdout, /function/);
  assert.equal(readdirSync(s.tmp).length, 0, "importing made a home");
});

// ---- home content ----
test("R78a the solo home has shared.json with layout slate-herdr (where Herdr keeps the shown layout)", () => {
  const { home } = made(sandbox());
  const file = join(home, "shared.json");
  assert.ok(existsSync(file), "shared.json is missing");
  assert.equal(JSON.parse(readFileSync(file, "utf8")).layout, "slate-herdr");
});

test("R78 the solo home has keys.json with every section of the repo keys.json", () => {
  const { home } = made(sandbox());
  const file = join(home, "keys.json");
  assert.ok(existsSync(file), "keys.json is missing");
  const got = JSON.parse(readFileSync(file, "utf8"));
  const want = JSON.parse(readFileSync(join(rootDir, "keys.json"), "utf8"));
  for (const [k, v] of Object.entries(want)) assert.deepEqual(got[k], v, `keys.json section ${k} differs from the repo`);
});

test("R78a stdout has a Start: line with the home's run.sh and herdr-app, and no do command", () => {
  const { home, r } = made(sandbox(), "vault");
  const line = r.stdout.split("\n").find((l) => l.startsWith("Start:"));
  assert.ok(line, `no Start: line in stdout:\n${r.stdout}`);
  assert.ok(line.includes(join(home, "run.sh")), "the Start: line does not name the home's run.sh");
  assert.match(line, /herdr-app/);
  assert.doesNotMatch(line, / do /);
});

test("R78a stdout has a Switch: line with the layout.switch command for slate-herdr", () => {
  const { r } = made(sandbox(), "git");
  const line = r.stdout.split("\n").find((l) => l.startsWith("Switch:"));
  assert.ok(line, `no Switch: line in stdout:\n${r.stdout}`);
  assert.match(line, /layout\.switch/);
  assert.match(line, /slate-herdr/);
});

// ---- compare.js ----
const compare = (installed) => spawnSync(process.execPath, [join(rootDir, "scripts/compare.js"), installed], { encoding: "utf8" });
function installedCopy(edit) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-cmp-")));
  sandboxes.push(dir);
  const tree = JSON.parse(readFileSync(join(rootDir, "layouts/slate-herdr.json"), "utf8"));
  const find = (n, id) => (n.id === id ? n : (n.children ?? []).map((c) => find(c, id)).find(Boolean));
  edit(tree, (id) => find(tree, id));
  const file = join(dir, "slate-herdr.json");
  writeFileSync(file, JSON.stringify(tree, null, 2));
  return file;
}
const footerMod = () => {
  const tree = JSON.parse(readFileSync(join(rootDir, "layouts/slate-herdr.json"), "utf8"));
  const f = (n) => (n.id === "sidebar-footer" ? n : (n.children ?? []).map(f).find(Boolean));
  return f(tree).content.mod;
};

test("R78 compare.js: the repo footer is sh-usage (merged) and an installed copy equal to the repo exits 0 with no accepted line", () => {
  assert.equal(footerMod(), "sh-usage", "the repo layout footer is not sh-usage (feat/agent-usage merged)");
  const r = compare(installedCopy(() => {}));
  assert.equal(r.status, 0, `an installed copy equal to the repo should pass:\n${r.stderr}${r.stdout}`);
  assert.doesNotMatch(`${r.stdout}${r.stderr}`, /accepted/i, "no difference is accepted any more");
});

test("R78 compare.js: an identical installed layout still exits 0", () => {
  const r = compare(installedCopy(() => {}));
  assert.equal(r.status, 0, `${r.stderr}${r.stdout}`);
});

test("R78 compare.js: the footer difference plus any other diff exits 1", () => {
  for (const edit of [
    (_t, at) => { at("sidebar-footer").content.mod = "sh-usage"; at("side-panel").min = 281; },
    (_t, at) => { at("sidebar-footer").content.mod = "sh-usage"; at("sidebar-footer").size = { px: 33 }; },
    (_t, at) => { at("sidebar-footer").content.mod = "sh-usage"; at("sidebar-footer").content.props = { part: "other" }; },
  ]) {
    const r = compare(installedCopy(edit));
    assert.equal(r.status, 1, `another diff must fail:\n${r.stderr}${r.stdout}`);
  }
});

test("R78 compare.js: a footer that is neither sh-usage nor the repo module, or a diff elsewhere with no footer diff, exits 1", () => {
  for (const edit of [
    (_t, at) => { at("sidebar-footer").content.mod = "sh-other"; },
    (_t, at) => { at("spaces").content.mod = "sh-usage"; },
    (_t, at) => { at("side-panel").min = 281; },
  ]) {
    const r = compare(installedCopy(edit));
    assert.equal(r.status, 1, `must fail:\n${r.stderr}${r.stdout}`);
  }
});
