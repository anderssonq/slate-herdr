// [critical: data] AC-C-SOLO-2 on scripts/solo.js: it writes only inside a home below the real temp folder, and refuses
// (words in stderr, exit code not 0, zero writes) when the target is:
//   - the real Herdr app home, a folder inside it, or a folder that holds it (HERDR_APP_HOME, XDG_CONFIG_HOME/herdr-app, <HOME>/.config/herdr-app)
//   - a path outside the temp folder, a path that climbs out with .., or a link inside the temp folder that leaves it
//   - the temp folder itself
//   - a folder that exists, is not empty and has no `.slate-herdr-solo` marker
// It also never deletes, never starts Herdr and never reads or writes outside the home it makes.
// Safety of the test itself: every run uses a sandbox under the temp folder. HOME and TMPDIR always point into the sandbox;
// HERDR_APP_HOME points there too unless a test removes it, and XDG_CONFIG_HOME is unset unless a test sets it into the sandbox.
// So even a bug in solo.js cannot reach the real ~/.config/herdr-app. `herdr` and `herdr-app` are shims on PATH that record a
// call. The runs start in a sandbox folder (cwd) and name the script by absolute path, so a write to the cwd or to the repo
// would show. The only read of the real home is of two files and two names, to prove they did not change (Herdr itself may
// run and touch its home, so no mtime or listing is compared).
// Assumed contract of the pure guard: soloTarget({ target, tmp, homes }) returns { ok: true, target } or { ok: false, reason },
// or throws an Error whose message is the reason; both forms count as a refusal.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const MARKER = ".slate-herdr-solo";
const sandboxes = [];
after(() => { for (const d of sandboxes) rmSync(d, { recursive: true, force: true }); });

const dirOf = (p) => p.slice(0, p.lastIndexOf("/"));

// A sandbox: tmp (the TMPDIR of the run), outside (a folder next to tmp, not below it), a fake HOME with a fake real app home,
// and shims for herdr. `appInTmp` puts the fake HOME below tmp, so the "real app home" is below the temp folder.
function sandbox({ appInTmp = false } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-guard-")));
  sandboxes.push(root);
  const s = { root, tmp: join(root, "tmp"), outside: join(root, "outside"), bin: join(root, "bin"), cwd: join(root, "cwd"), calls: join(root, "shim-calls.txt") };
  s.home = appInTmp ? join(s.tmp, "fakehome") : join(root, "fakehome");
  s.appHome = join(s.home, ".config", "herdr-app");
  for (const d of [s.tmp, s.outside, s.bin, s.cwd, join(s.appHome, "mods", "x"), join(s.outside, "keep")]) mkdirSync(d, { recursive: true });
  writeFileSync(join(s.appHome, "mods", "x", "main.js"), "// fake real app home\n");
  writeFileSync(join(s.appHome, "keys.json"), "{}\n");
  writeFileSync(join(s.outside, "keep", "data.txt"), "outside data\n");
  for (const name of ["herdr", "herdr-app"]) {
    writeFileSync(join(s.bin, name), `#!/bin/sh\necho "${name} $*" >> "${s.calls}"\n`);
    chmodSync(join(s.bin, name), 0o755);
  }
  return s;
}
// `extra` overrides the env; a key set to undefined is removed (HERDR_APP_HOME absent, not empty).
function envOf(s, extra = {}) {
  const env = { PATH: `${s.bin}:/usr/bin:/bin:${dirOf(process.execPath)}`, HOME: s.home, TMPDIR: s.tmp, HERDR_APP_HOME: s.appHome, ...extra };
  for (const k of Object.keys(env)) if (env[k] === undefined) delete env[k];
  return env;
}
// The script is named by absolute path and the run starts in a sandbox folder: solo.js must find the repo by import.meta.url (R62).
const solo = (s, args, extra) => spawnSync(process.execPath, [join(rootDir, "scripts/solo.js"), ...args], { cwd: s.cwd, encoding: "utf8", env: envOf(s, extra) });
const mark = (...dirs) => { for (const d of dirs) { mkdirSync(d, { recursive: true }); writeFileSync(join(d, MARKER), ""); } };

// A full picture of a folder: every path, kind, size, mtime, link target and file text. `skip` names top-level entries to leave out.
function snap(dir, skip = []) {
  const out = [];
  const go = (d, top) => {
    for (const n of readdirSync(d).sort()) {
      if (top && skip.includes(n)) continue;
      const p = join(d, n), st = lstatSync(p);
      if (st.isSymbolicLink()) out.push(`${p} -> ${readlinkSync(p)}`);
      else if (st.isDirectory()) { out.push(`${p}/ ${st.mtimeMs}`); go(p, false); }
      else out.push(`${p} ${st.size} ${st.mtimeMs} ${readFileSync(p, "utf8")}`);
    }
  };
  go(dir, true);
  return out.join("\n");
}
// The whole sandbox minus the temp folder and the shim log (tmp is where the script may write; the log is checked on its own),
// plus the fake HOME (it is below tmp in the appInTmp sandboxes): nothing there may change.
const guarded = (s) => [snap(s.root, ["tmp", "shim-calls.txt"]), snap(s.home)].join("\n--\n");
// The real app home is read-only here. Herdr may be running, so no mtime or listing: only two files by bytes and two names.
const realAppHome = join(homedir(), ".config", "herdr-app");
const realBytes = (rel) => { try { return readFileSync(join(realAppHome, rel), "utf8"); } catch { return null; } };
const realState = () => {
  assert.equal(existsSync(join(realAppHome, MARKER)), false, `a ${MARKER} file appeared in the real app home`);
  assert.equal(existsSync(join(realAppHome, "run.sh")), false, "a run.sh appeared in the real app home");
  return JSON.stringify([realBytes("layouts/slate-herdr.json"), realBytes("keys.json")]);
};

// One refusal: exit not 0, words on stderr, nothing written outside tmp, tmp unchanged, no Herdr started.
function refused(s, args, reason, extra) {
  assert.ok(existsSync(join(rootDir, "scripts/solo.js")), "scripts/solo.js does not exist yet (task C4 writes it)");
  const g0 = guarded(s), t0 = snap(s.tmp), real0 = realState();
  const r = solo(s, args, extra);
  assert.notEqual(r.status, 0, `solo.js should refuse ${JSON.stringify(args)} but exited 0:\n${r.stdout}`);
  assert.doesNotMatch(r.stderr, /Cannot find module|MODULE_NOT_FOUND|SyntaxError|TypeError|ReferenceError|at .*\(node:/, `the script crashed instead of refusing:\n${r.stderr}`);
  assert.match(r.stderr, reason, `the refusal does not say why (${reason}):\n${r.stderr}`);
  assert.equal(guarded(s), g0, "a refused run wrote or changed something outside the temp folder");
  assert.equal(snap(s.tmp), t0, "a refused run wrote something under the temp folder");
  assert.equal(existsSync(s.calls), false, "a refused run started Herdr");
  assert.equal(realState(), real0, "the real app home changed");
  return r;
}

test("AC-C-SOLO-2 the fake real app home as target is refused", () => {
  const s = sandbox();
  // The app home is outside tmp here, so the temp rule may also name the fault: either reason is true.
  refused(s, ["files", "--home", s.appHome], /app home|temp/i);
});

test("AC-C-SOLO-2 a folder inside the fake real app home is refused (existing and not yet existing)", () => {
  // Below tmp and marked, so only the app home rule can refuse.
  const s = sandbox({ appInTmp: true });
  mark(s.appHome);
  // mods/x exists and has no marker, so either rule may refuse it first (rule order is free).
  refused(s, ["files", "--home", join(s.appHome, "mods", "x")], /app home|marker|not empty/i);
  refused(s, ["files", "--home", join(s.appHome, "inner")], /app home/i);
  refused(s, ["files", "--home", join(s.appHome, "inner", "deeper")], /app home/i);
});

test("AC-C-SOLO-2 the fake real app home below the temp folder is refused as target, inside it, and as the folder that holds it", () => {
  const s = sandbox({ appInTmp: true });
  mark(s.appHome);
  refused(s, ["files", "--home", s.appHome], /app home/i);
  refused(s, ["files", "--home", join(s.appHome, "inner")], /app home/i);
  // The holders carry the marker, so only the "holds an app home" rule can refuse them.
  mark(s.home, join(s.home, ".config"));
  refused(s, ["files", "--home", s.home], /app home/i);
  refused(s, ["files", "--home", join(s.home, ".config")], /app home/i);
});

test("AC-C-SOLO-2 the app home taken from XDG_CONFIG_HOME/herdr-app is refused (HERDR_APP_HOME absent)", () => {
  const s = sandbox();
  const xdg = join(s.tmp, "xdg");
  mark(join(xdg, "herdr-app"), xdg);
  const env = { XDG_CONFIG_HOME: xdg, HERDR_APP_HOME: undefined };
  refused(s, ["files", "--home", join(xdg, "herdr-app")], /app home/i, env);
  refused(s, ["files", "--home", join(xdg, "herdr-app", "inner")], /app home/i, env);
  refused(s, ["files", "--home", xdg], /app home/i, env);
});

test("AC-C-SOLO-2 the app home built from HOME/.config/herdr-app is refused (HERDR_APP_HOME and XDG_CONFIG_HOME absent)", () => {
  const s = sandbox({ appInTmp: true });
  mark(s.appHome);
  const env = { HERDR_APP_HOME: undefined, XDG_CONFIG_HOME: undefined };
  refused(s, ["files", "--home", s.appHome], /app home/i, env);
  refused(s, ["files", "--home", join(s.appHome, "inner")], /app home/i, env);
  // All three app homes are refused together: HERDR_APP_HOME set elsewhere does not hide the HOME/.config one.
  refused(s, ["files", "--home", join(s.appHome, "inner")], /app home/i, { HERDR_APP_HOME: join(s.tmp, "elsewhere"), XDG_CONFIG_HOME: undefined });
});

test("AC-C-SOLO-2 a path outside the temp folder is refused, also when it does not exist yet", () => {
  const s = sandbox();
  refused(s, ["files", "--home", join(s.outside, "new-home")], /temp/i);
  refused(s, ["files", "--home", join(s.outside, "keep")], /temp/i);
  refused(s, ["files", "--home", s.outside], /temp/i);
  assert.equal(existsSync(join(s.outside, "new-home")), false);
});

test("AC-C-SOLO-2 a path that climbs out of the temp folder with .. is refused", () => {
  const s = sandbox();
  // A raw string: path.join would fold the .. parts before the script sees them.
  refused(s, ["files", "--home", `${s.tmp}/a/../../outside/climb`], /temp|outside/i);
  assert.equal(existsSync(join(s.outside, "climb")), false);
});

test("AC-C-SOLO-2 the temp folder itself is refused (the target must be below it)", () => {
  const s = sandbox();
  refused(s, ["files", "--home", s.tmp], /temp|below|inside/i);
});

test("AC-C-SOLO-2 a link inside the temp folder that leaves it is refused, as target and as a parent", () => {
  const s = sandbox();
  symlinkSync(s.outside, join(s.tmp, "link"));
  refused(s, ["files", "--home", join(s.tmp, "link")], /temp|link|outside/i);
  refused(s, ["files", "--home", join(s.tmp, "link", "newhome")], /temp|link|outside/i);
  assert.equal(readdirSync(join(s.outside)).join(","), "keep");
  assert.equal(readFileSync(join(s.outside, "keep", "data.txt"), "utf8"), "outside data\n");
});

test("AC-C-SOLO-2 a link that points at the fake real app home is refused", () => {
  const s = sandbox();
  symlinkSync(s.appHome, join(s.tmp, "applink"));
  refused(s, ["files", "--home", join(s.tmp, "applink")], /app home|herdr-app|temp|link/i);
});

test("AC-C-SOLO-2 a non-empty folder without the marker is refused and keeps every file", () => {
  const s = sandbox();
  const dir = join(s.tmp, "mine");
  mkdirSync(join(dir, "docs"), { recursive: true });
  writeFileSync(join(dir, "docs", "note.md"), "my note\n");
  writeFileSync(join(dir, "run.sh"), "not ours\n");
  refused(s, ["files", "--home", dir], /marker|not empty|\.slate-herdr-solo/i);
  assert.equal(readFileSync(join(dir, "docs", "note.md"), "utf8"), "my note\n");
});

test("AC-C-SOLO-2 an empty folder and a folder with the marker are accepted, and a marked folder keeps its stale files", () => {
  const s = sandbox();
  const empty = join(s.tmp, "empty");
  mkdirSync(empty);
  const g0 = guarded(s);
  const r1 = solo(s, ["files", "--home", empty]);
  assert.equal(r1.status, 0, `an empty folder below the temp folder is a good target:\n${r1.stderr}`);
  assert.ok(existsSync(join(empty, "mods", "sh-files")), "the home was not made in the empty folder");
  const marked = join(s.tmp, "marked");
  mkdirSync(marked);
  writeFileSync(join(marked, MARKER), "");
  writeFileSync(join(marked, "stale.txt"), "stale\n");
  const r2 = solo(s, ["git", "--home", marked]);
  assert.equal(r2.status, 0, `a marked folder is a good target:\n${r2.stderr}`);
  assert.equal(readFileSync(join(marked, "stale.txt"), "utf8"), "stale\n", "the script deleted a stale file");
  assert.equal(guarded(s), g0, "a good run changed something outside the temp folder (cwd, repo side, outside, HOME)");
  assert.deepEqual(readdirSync(s.tmp).sort(), ["empty", "marked"], "a run left an extra entry under the temp folder");
  assert.equal(existsSync(s.calls), false, "a good run started Herdr");
});

test("AC-C-SOLO-2 put() checks the real target again: links inside a marked home that point out are never written through", () => {
  assert.ok(existsSync(join(rootDir, "scripts/solo.js")), "scripts/solo.js does not exist yet (task C4 writes it)");
  const s = sandbox();
  const home = join(s.tmp, "linked");
  mark(home);
  symlinkSync(s.outside, join(home, "mods"));
  symlinkSync(join(s.outside, "keep", "data.txt"), join(home, "run.sh"));
  const g0 = guarded(s);
  const r = solo(s, ["files", "--home", home]);
  assert.doesNotMatch(r.stderr, /Cannot find module|MODULE_NOT_FOUND|SyntaxError|TypeError|ReferenceError/, `the script crashed:\n${r.stderr}`);
  // A refusal or a run that replaces nothing outside are both fine; a write through a link is not.
  assert.equal(guarded(s), g0, "a write went through a link out of the home");
  assert.equal(readFileSync(join(s.outside, "keep", "data.txt"), "utf8"), "outside data\n");
  assert.equal(existsSync(s.calls), false, "Herdr was started");
});

test("AC-C-SOLO-2 a good run without --home writes only one new folder below the real temp folder", () => {
  const s = sandbox();
  const g0 = guarded(s), real0 = realState();
  const r = solo(s, ["vault"]);
  assert.equal(r.status, 0, r.stderr);
  const made = readdirSync(s.tmp);
  assert.equal(made.length, 1, `expected one folder under the temp folder, found: ${made.join(", ")}`);
  assert.match(made[0], /^slate-herdr-solo-/);
  assert.ok(existsSync(join(s.tmp, made[0], MARKER)), "the home has no marker");
  assert.equal(guarded(s), g0, "something outside the temp folder changed");
  assert.equal(realState(), real0, "the real app home changed");
  assert.equal(existsSync(s.calls), false, "Herdr was started");
  // Every path that the run made is below the new home (no link leaves it).
  const bad = [];
  const go = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (lstatSync(p).isSymbolicLink()) bad.push(p); else if (lstatSync(p).isDirectory()) go(p); } };
  go(join(s.tmp, made[0]));
  assert.deepEqual(bad, [], "the home holds a link");
});

test("AC-C-SOLO-2 the Vault run leaves a fake context.json untouched and copies nothing of it into the home", () => {
  const s = sandbox();
  mkdirSync(join(s.home, ".config", "herdsidian"), { recursive: true });
  writeFileSync(join(s.home, ".config", "herdsidian", "context.json"), '{"vault":"/secret"}\n');
  const g0 = guarded(s);
  const r = solo(s, ["vault"]);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(guarded(s), g0, "the fake context.json was touched");
  const home = join(s.tmp, readdirSync(s.tmp)[0]);
  const hold = [];
  const go = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (lstatSync(p).isDirectory()) go(p); else if (readFileSync(p, "utf8").includes("/secret")) hold.push(p); } };
  go(home);
  assert.deepEqual(hold, [], "the secret of the fake context.json leaked into the home");
});

// ---- the pure guard ----
async function load() {
  try { return await import(new URL("../scripts/solo.js", import.meta.url)); } catch (e) { throw new Error(`cannot load scripts/solo.js: ${e.message}`); }
}
function verdict(fn) {
  try {
    const v = fn();
    if (v && typeof v === "object" && v.ok === false) return { ok: false, reason: String(v.reason ?? "") };
    return { ok: true, value: v };
  } catch (e) { return { ok: false, reason: String(e.message) }; }
}

test("AC-C-SOLO-2 soloTarget (pure) refuses every bad target with a reason and accepts the good ones", async () => {
  const { soloTarget } = await load();
  assert.equal(typeof soloTarget, "function");
  const s = sandbox({ appInTmp: true });
  symlinkSync(s.outside, join(s.tmp, "link"));
  const filled = join(s.tmp, "filled");
  mkdirSync(filled);
  writeFileSync(join(filled, "a.txt"), "a");
  const marked = join(s.tmp, "marked");
  mkdirSync(marked);
  writeFileSync(join(marked, "a.txt"), "a");
  writeFileSync(join(marked, MARKER), "");
  // The app home and its holders carry the marker, so each is refused by the app home rule alone.
  mark(s.appHome, s.home, join(s.home, ".config"));
  const tmp = s.tmp, homes = [s.appHome];
  const bad = {
    "app home": s.appHome, "inside app home (not yet there)": join(s.appHome, "inner"), "deeper inside app home": join(s.appHome, "inner", "deeper"),
    "holds app home": s.home, "holds app home (.config)": join(s.home, ".config"),
    "outside temp": join(s.outside, "x"), "link out": join(s.tmp, "link", "x"), "climb": `${s.tmp}/a/../../outside/climb`, "no marker": filled,
  };
  for (const [what, target] of Object.entries(bad)) {
    const v = verdict(() => soloTarget({ target, tmp, homes }));
    assert.equal(v.ok, false, `${what}: should be refused`);
    assert.match(v.reason, /\S{4}/, `${what}: the reason is empty`);
  }
  for (const target of [join(s.tmp, "fresh"), marked]) {
    const v = verdict(() => soloTarget({ target, tmp, homes }));
    assert.equal(v.ok, true, `${target}: should be accepted (${v.reason})`);
  }
  assert.equal(existsSync(join(s.tmp, "fresh")), false, "the pure guard wrote something");
  // The temp folder itself, when it is empty: only the "strictly below" rule can refuse it.
  const e = sandbox();
  const v = verdict(() => soloTarget({ target: e.tmp, tmp: e.tmp, homes: [e.appHome] }));
  assert.equal(v.ok, false, "an empty temp folder itself should be refused");
});

// ---- the source ----
const src = () => readFileSync(join(rootDir, "scripts/solo.js"), "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");

test("AC-C-SOLO-2 source: no delete call, no Herdr start, no literal path of the real app home", () => {
  const text = src();
  assert.doesNotMatch(text, /(?<![\w$])(?:rmSync|rmdirSync|unlinkSync|rm|unlink|rmdir|trashItem)\s*\(/, "solo.js deletes");
  assert.doesNotMatch(text, /["'`]rm["'`]|["'`]trash["'`]|find\b.*-delete/, "solo.js names a delete program");
  assert.doesNotMatch(text, /child_process/, "solo.js starts programs (it must never start Herdr)");
  assert.doesNotMatch(text, /["'`][^"'`\n]*\.config\/herdr-app[^"'`\n]*["'`]/, "a literal path of the real app home (build it from homedir())");
  assert.doesNotMatch(text, /\/Users\/|\/home\/[a-z]/, "an absolute home path");
});

test("AC-C-SOLO-2 source: one put() helper is the only write call, and it checks the real target again", () => {
  const text = src();
  assert.match(text, /function\s+put\s*\(|const\s+put\s*=/, "no put(rel, data) helper");
  for (const call of ["writeFileSync", "appendFileSync", "copyFileSync", "cpSync", "renameSync", "symlinkSync", "linkSync", "createWriteStream", "writeFile"]) {
    const n = text.split(new RegExp(`(?<![\\w$])${call}\\s*\\(`)).length - 1;
    assert.ok(n <= 1, `${call} is called ${n} times (put() is the only write call)`);
  }
  const writes = ["writeFileSync", "copyFileSync", "cpSync"].reduce((a, c) => a + text.split(new RegExp(`(?<![\\w$])${c}\\s*\\(`)).length - 1, 0);
  assert.equal(writes, 1, "exactly one write call is expected, inside put()");
  assert.match(text, /realpathSync/, "the guard must compare real paths");
});

test("AC-C-SOLO-2 source: solo.js exports soloTarget and soloLayout and the import does not run it", async () => {
  const before = readdirSync(tmpdir()).filter((n) => n.startsWith("slate-herdr-solo-")).length;
  const mod = await load();
  assert.equal(typeof mod.soloTarget, "function");
  assert.equal(typeof mod.soloLayout, "function");
  assert.equal(readdirSync(tmpdir()).filter((n) => n.startsWith("slate-herdr-solo-")).length, before, "importing solo.js made a home");
});
