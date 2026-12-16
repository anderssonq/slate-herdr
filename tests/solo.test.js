// AC-C-SOLO-1 and AC-MOD-1 (script side) on scripts/solo.js (Wave C, task C4 writes it).
//   AC-C-SOLO-1  soloLayout(tree, module): a deep copy of layouts/slate-herdr.json where only side-body changes:
//                children = that module's block, active = the module. Nothing else changes.
//   AC-MOD-1     `node scripts/solo.js <module>` makes a temp home with that module, sh-rail, sh-tabs, the themes and the cut
//                layout, plus run.sh. The home holds every sh-* mod the layout names (sh-side too, once C4 names it).
// Safety: every run points TMPDIR, HOME and HERDR_APP_HOME at a sandbox under the temp folder, with `herdr` and `herdr-app`
// shims on PATH that record a call. The real ~/.config/herdr-app is never the target or the source of a run.
// Assumed contract: the module argument is the short name (files, search, changes, git, vault); the home holds
// layouts/slate-herdr.json, mods/<name>/, themes/<name>.json, run.sh and the marker file .slate-herdr-solo.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const repo = (rel) => join(rootDir, rel);
const MODULES = ["files", "search", "changes", "git", "vault", "subagents"];
const MARKER = ".slate-herdr-solo";

const sandboxes = [];
after(() => { for (const d of sandboxes) rmSync(d, { recursive: true, force: true }); });

function sandbox() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-solotest-")));
  sandboxes.push(root);
  const dirs = { root, tmp: join(root, "tmp"), home: join(root, "home"), bin: join(root, "bin"), calls: join(root, "shim-calls.txt") };
  for (const d of [dirs.tmp, dirs.home, dirs.bin]) mkdirSync(d, { recursive: true });
  dirs.appHome = join(dirs.home, ".config", "herdr-app");
  mkdirSync(join(dirs.appHome, "mods", "x"), { recursive: true });
  writeFileSync(join(dirs.appHome, "mods", "x", "main.js"), "// fake real app home\n");
  for (const name of ["herdr", "herdr-app"]) {
    writeFileSync(join(dirs.bin, name), `#!/bin/sh\necho "${name} $*" >> "${dirs.calls}"\n`);
    chmodSync(join(dirs.bin, name), 0o755);
  }
  return dirs;
}
const envOf = (s) => ({ PATH: `${s.bin}:/usr/bin:/bin:${dirOf(process.execPath)}`, HOME: s.home, TMPDIR: s.tmp, HERDR_APP_HOME: s.appHome });
const dirOf = (p) => p.slice(0, p.lastIndexOf("/"));
const solo = (s, args) => spawnSync(process.execPath, ["scripts/solo.js", ...args], { cwd: rootDir, encoding: "utf8", env: envOf(s) });

function walk(dir, out = []) {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    out.push(p);
    if (lstatSync(p).isDirectory()) walk(p, out);
  }
  return out;
}
const homesIn = (s) => readdirSync(s.tmp).filter((n) => n.startsWith("slate-herdr-solo-")).map((n) => join(s.tmp, n));
const layout = () => JSON.parse(readFileSync(repo("layouts/slate-herdr.json"), "utf8"));
const walkNodes = (n, out = []) => { out.push(n); for (const c of n.children ?? []) walkNodes(c, out); return out; };

async function load() {
  try { return await import(new URL("../scripts/solo.js", import.meta.url)); } catch (e) { throw new Error(`cannot load scripts/solo.js: ${e.message}`); }
}

test("AC-C-SOLO-1 soloLayout is exported", async () => {
  const mod = await load();
  assert.equal(typeof mod.soloLayout, "function");
});

test("AC-C-SOLO-1 soloLayout: side-body holds only that module as active, nothing else changes (all six)", async () => {
  const { soloLayout } = await load();
  for (const m of MODULES) {
    const tree = layout();
    const before = JSON.stringify(tree);
    const got = soloLayout(tree, m);
    assert.equal(JSON.stringify(tree), before, `${m}: the input tree was changed`);
    const want = JSON.parse(before);
    const body = walkNodes(want).find((n) => n.id === "side-body");
    body.children = body.children.filter((c) => c.id === m);
    body.active = m;
    assert.deepEqual(got, want, `${m}: the solo layout is not the current layout with side-body cut to ${m}`);
  }
});

test("AC-C-SOLO-1 soloLayout is a deep copy (editing the result does not touch the input)", async () => {
  const { soloLayout } = await load();
  const tree = layout();
  const before = JSON.stringify(tree);
  const got = soloLayout(tree, "git");
  walkNodes(got).find((n) => n.id === "side-panel").min = 1;
  walkNodes(got).find((n) => n.id === "rail").id = "changed";
  assert.equal(JSON.stringify(tree), before);
});

test("AC-C-SOLO-1 soloLayout keeps the sidebar, tab row, side-panel (min 280, max >= 10000, gutters) and rail", async () => {
  const { soloLayout } = await load();
  const got = soloLayout(layout(), "vault");
  const byId = new Map(walkNodes(got).map((n) => [n.id, n]));
  for (const id of ["sidebar", "tabs", "side-panel", "side-gutter-left", "side-body", "side-gutter", "rail"]) assert.ok(byId.has(id), `${id} is missing`);
  assert.equal(byId.get("side-panel").min, 280);
  assert.ok(byId.get("side-panel").max >= 10000);
  assert.deepEqual(byId.get("side-body").children.map((c) => c.id), ["vault"]);
  assert.equal(byId.get("side-body").active, "vault");
  assert.deepEqual(got.theme, layout().theme);
});

test("AC-C-SOLO-1 soloLayout refuses a module that is not in side-body", async () => {
  const { soloLayout } = await load();
  assert.throws(() => soloLayout(layout(), "nope"), /nope|module/i);
});

test("AC-MOD-1 script: a run for each of the six makes a home with that module, sh-rail, sh-tabs, themes and the cut layout", () => {
  for (const m of MODULES) {
    const s = sandbox();
    const r = solo(s, [m]);
    assert.equal(r.status, 0, `${m}: solo.js exited ${r.status}\n${r.stderr}${r.stdout}`);
    const homes = homesIn(s);
    assert.equal(homes.length, 1, `${m}: expected one home under the temp folder, found ${homes.length}`);
    const home = homes[0];
    assert.ok(r.stdout.includes(join(home, "run.sh")) || r.stdout.includes(home), `${m}: stdout does not print the home or run.sh`);
    const mods = readdirSync(join(home, "mods")).sort();
    // The extra mods are the sh-* blocks of the repo layout outside side-body (sh-rail, sh-tabs, sh-side, sh-usage, ...), not hard-coded.
    const outside = (n) => (n.id === "side-body" ? [] : [...(typeof n.content?.mod === "string" ? [n.content.mod] : []),
      ...(typeof n.content?.pane?.header?.content?.mod === "string" ? [n.content.pane.header.content.mod] : []), ...(n.children ?? []).flatMap(outside)]);
    const want = [...new Set([`sh-${m}`, "sh-rail", "sh-tabs", ...outside(layout()).filter((x) => x.startsWith("sh-"))])].sort();
    assert.deepEqual(mods, want, `${m}: the home holds the wrong mods`);
    for (const name of mods) {
      const src = repo(`mods/${name}`);
      for (const p of walk(src)) {
        if (statSync(p).isDirectory()) continue;
        const dest = join(home, "mods", name, relative(src, p));
        assert.ok(existsSync(dest), `${m}: ${name}/${relative(src, p)} was not copied`);
        assert.equal(readFileSync(dest, "utf8"), readFileSync(p, "utf8"), `${m}: ${name}/${relative(src, p)} differs from the repo`);
      }
    }
    for (const t of ["slate_herdr", "slate_herdr_light"]) {
      assert.equal(readFileSync(join(home, "themes", `${t}.json`), "utf8"), readFileSync(repo(`themes/${t}.json`), "utf8"), `${m}: theme ${t}`);
    }
  }
});

test("AC-C-SOLO-1 script: the layout in the home is the current layout cut to the module", () => {
  for (const m of MODULES) {
    const s = sandbox();
    assert.equal(solo(s, [m]).status, 0);
    const got = JSON.parse(readFileSync(join(homesIn(s)[0], "layouts", "slate-herdr.json"), "utf8"));
    const want = layout();
    const body = walkNodes(want).find((n) => n.id === "side-body");
    body.children = body.children.filter((c) => c.id === m);
    body.active = m;
    assert.deepEqual(got, want, `${m}: the written layout is not the cut layout`);
  }
});

test("AC-MOD-1 script: every sh-* mod the written layout names is in the home (sh-side too, once the layout names it)", () => {
  const s = sandbox();
  assert.equal(solo(s, ["files"]).status, 0);
  const home = homesIn(s)[0];
  const text = readFileSync(join(home, "layouts", "slate-herdr.json"), "utf8");
  const named = new Set([...text.matchAll(/"mod":\s*"(sh-[a-z-]+)"/g)].map((m) => m[1]));
  assert.ok(named.size >= 3, "the layout names the rail, the tab row and the module");
  for (const n of named) assert.ok(existsSync(join(home, "mods", n, "mod.json")), `the layout names ${n} but the home has no mods/${n}`);
});

test("AC-C-SOLO-1 script: the home has no record of the real home (no context.json, no .state, no herdsidian file, no shared store)", () => {
  for (const m of MODULES) {
    const s = sandbox();
    assert.equal(solo(s, [m]).status, 0);
    const names = walk(homesIn(s)[0]).map((p) => p.split("/").pop());
    assert.equal(names.includes("context.json"), false, `${m}: context.json is in the home`);
    assert.equal(names.includes(".state"), false, `${m}: a .state folder is in the home`);
    assert.equal(names.some((n) => /herdsidian/i.test(n)), false, `${m}: a herdsidian file is in the home`);
  }
});

test("AC-MOD-1 script: run.sh sets the five folders and telemetry off, and aborts when HERDR_APP_HOME is not the home", () => {
  const s = sandbox();
  assert.equal(solo(s, ["git"]).status, 0);
  const home = homesIn(s)[0];
  const sh = readFileSync(join(home, "run.sh"), "utf8");
  assert.match(sh, /^#!\/bin\/sh/);
  for (const k of ["HOME", "HERDR_APP_HOME", "XDG_CONFIG_HOME", "XDG_STATE_HOME", "XDG_RUNTIME_DIR"]) assert.match(sh, new RegExp(`${k}=`), `${k} is not set in run.sh`);
  assert.match(sh, /HERDR_TELEMETRY=0/);
  assert.match(sh, /exit\s+[1-9]/, "run.sh has no abort");
  assert.ok((statSync(join(home, "run.sh")).mode & 0o111) !== 0, "run.sh is not executable");
  assert.ok(sh.includes(home), "run.sh does not name its own home");
});

test("AC-MOD-1 script: a run never starts Herdr and never touches the fake real app home or the fake real HOME", () => {
  const s = sandbox();
  const before = walk(s.home).map((p) => `${p} ${lstatSync(p).mtimeMs} ${lstatSync(p).size}`).join("\n");
  assert.equal(solo(s, ["changes"]).status, 0);
  assert.equal(walk(s.home).map((p) => `${p} ${lstatSync(p).mtimeMs} ${lstatSync(p).size}`).join("\n"), before, "something in the fake HOME changed");
  assert.equal(existsSync(s.calls), false, `a herdr program was started: ${existsSync(s.calls) ? readFileSync(s.calls, "utf8") : ""}`);
});

test("AC-C-SOLO-1 script: the home has the marker so a second run may reuse it, and the second run deletes nothing", () => {
  const s = sandbox();
  assert.equal(solo(s, ["files"]).status, 0);
  const home = homesIn(s)[0];
  assert.ok(existsSync(join(home, MARKER)), "the marker file is missing");
  writeFileSync(join(home, "stale.txt"), "keep me\n");
  const r = solo(s, ["files", "--home", home]);
  assert.equal(r.status, 0, `a second run in a marked home should work:\n${r.stderr}`);
  assert.equal(readFileSync(join(home, "stale.txt"), "utf8"), "keep me\n", "a run deleted a file");
});

test("AC-MOD-1 script: a missing or unknown module is refused with words and nothing is written", () => {
  for (const args of [[], ["nope"]]) {
    const s = sandbox();
    assert.ok(existsSync(repo("scripts/solo.js")), "scripts/solo.js does not exist yet (task C4 writes it)");
    const r = solo(s, args);
    assert.notEqual(r.status, 0, `args ${JSON.stringify(args)} should fail`);
    assert.doesNotMatch(r.stderr, /Cannot find module|MODULE_NOT_FOUND|SyntaxError|TypeError|ReferenceError|at .*\(node:/, `the script crashed instead of refusing:\n${r.stderr}`);
    assert.match(r.stderr, /\S/, "the refusal says nothing");
    assert.equal(readdirSync(s.tmp).length, 0, "something was written under the temp folder");
  }
});

test("AC-MOD-1 script: a TMPDIR that is a link to the temp folder works, and the home is made under the real temp folder", () => {
  assert.ok(existsSync(repo("scripts/solo.js")), "scripts/solo.js does not exist yet (task C4 writes it)");
  const s = sandbox();
  const alias = join(s.root, "tmp-alias");
  symlinkSync(s.tmp, alias);
  const r = spawnSync(process.execPath, ["scripts/solo.js", "files"], { cwd: rootDir, encoding: "utf8", env: { ...envOf(s), TMPDIR: alias } });
  assert.equal(r.status, 0, `a linked TMPDIR is a good temp folder:\n${r.stderr}${r.stdout}`);
  const homes = homesIn(s);
  assert.equal(homes.length, 1, `expected one home under the real temp folder, found ${homes.length}`);
  assert.ok(existsSync(join(homes[0], MARKER)), "the home has no marker");
  assert.equal(readdirSync(alias).length, 1);
});
