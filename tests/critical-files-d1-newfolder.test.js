// AC-D1-MENU-5 [critical: data]: New folder here follows the name rules of New file (AC-FILES-6, case-insensitive) and is create-only:
// a name taken at any moment before the create is refused in words and nothing is replaced. Real temp folders (tests/support/d1-host.js).
// Contract used (plan.md D1.2): files-ops-io.js makeFolder({ root, dir, name, siblings, remote, deps }) -> { ok: true, path } | { ok: false, reason }
//   the name rules are newFileError(name, siblings) of files-model.js (the same words); the create is `mkdir` without -p; a name that exists
//   (on disk, at that moment) gives "<name> already exists". `dir` is absolute and inside the root; `siblings` = the names in `dir`.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, statSync, symlinkSync } from "node:fs";
import { join, relative } from "node:path";
import { d1Host, cleanup, tempRoot } from "./support/d1-host.js";
import { installD1, load } from "./support/d1-kit.js";

after(cleanup);

async function mods() {
  await installD1();
  const io = await load("mods/sh-files/files-ops-io.js");
  const model = await load("mods/sh-files/files-model.js");
  assert.equal(typeof io.makeFolder, "function", "makeFolder is exported");
  return { makeFolder: io.makeFolder, newFileError: model.newFileError };
}

function world() {
  const base = tempRoot();
  const root = join(base, "proj");
  mkdirSync(root);
  mkdirSync(join(base, "outside"));
  const host = d1Host({ root: base });
  return {
    base, root, host,
    deps: { exec: host.exec },
    p: (...a) => join(root, ...a),
    put: (rel, text = "x") => host.make(join("proj", rel), text),
    dir: (rel) => host.makeDir(join("proj", rel)),
  };
}

function snapshot(dir) {
  const out = [];
  const walk = (abs) => {
    for (const name of readdirSync(abs).sort()) {
      const p = join(abs, name);
      const s = lstatSync(p);
      const rel = relative(dir, p);
      const id = `${s.dev}:${s.ino}`;
      if (s.isSymbolicLink()) { out.push(`${rel}|link|${id}|${readlinkSync(p)}`); } else if (s.isDirectory()) { out.push(`${rel}|dir|${id}`); walk(p); } else out.push(`${rel}|file|${id}|${readFileSync(p).toString("hex")}`);
    }
  };
  walk(dir);
  return out;
}

const make = (w, m, name, { dir = w.root, siblings = [] } = {}) => m.makeFolder({ root: w.root, dir, name, siblings, remote: false, deps: w.deps });
const text = (cmd, args) => [cmd, ...args].join(" ");
const MKDIR = /(^|[\s/;&|(])mkdir\s/;

test("AC-D1-MENU-5 New folder makes an empty folder with that name in the folder and gives its path", async () => {
  const m = await mods();
  const w = world();
  w.put("keep.txt", "K");
  const before = snapshot(w.base);
  const r = await make(w, m, "fresh", { siblings: ["keep.txt"] });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.path, w.p("fresh"));
  assert.equal(statSync(r.path).isDirectory(), true);
  assert.deepEqual(readdirSync(r.path), []);
  assert.deepEqual(snapshot(w.base).filter((s) => !s.startsWith("proj/fresh")), before, "nothing else changed");
});

test("AC-D1-MENU-5 New folder inside a subfolder, two levels down", async () => {
  const m = await mods();
  const w = world();
  const dir = w.dir("a/b");
  const r = await make(w, m, "c", { dir });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.path, w.p("a", "b", "c"));
  assert.equal(statSync(w.p("a", "b", "c")).isDirectory(), true);
});

test("AC-D1-MENU-5 the create is create-only: the call is mkdir, never with -p", async () => {
  const m = await mods();
  const w = world();
  const r = await make(w, m, "fresh");
  assert.equal(r.ok, true, JSON.stringify(r));
  const mkdirs = w.host.calls.filter(([cmd, args]) => MKDIR.test(text(cmd, args)));
  assert.ok(mkdirs.length >= 1, "a mkdir call was made");
  for (const [cmd, args] of mkdirs) assert.doesNotMatch(text(cmd, args), /(^|\s)-\w*p\b/, "mkdir without -p");
});

test("AC-D1-MENU-5 the name rules are those of New file: the same words for an empty name, a blank name, '.', '..' and a name with /", async () => {
  const m = await mods();
  const w = world();
  const before = snapshot(w.base);
  for (const name of ["", "   ", ".", "..", "a/b", "/", "a/"]) {
    const r = await make(w, m, name);
    assert.equal(r.ok, false, JSON.stringify(name));
    assert.equal(r.reason, m.newFileError(name, []), JSON.stringify(name));
    assert.equal(typeof r.reason, "string");
  }
  assert.deepEqual(snapshot(w.base), before);
});

test("AC-D1-MENU-5 a name that is not a string is refused without a throw", async () => {
  const m = await mods();
  const w = world();
  for (const name of [undefined, null, 5, {}]) {
    const r = await make(w, m, name);
    assert.equal(r.ok, false);
  }
  assert.deepEqual(readdirSync(w.root), []);
});

test("AC-D1-MENU-5 a name in the listing is refused in words, also in another letter case and in another Unicode form", async () => {
  const m = await mods();
  const w = world();
  w.dir("docs");
  const before = snapshot(w.base);
  for (const [name, siblings] of [["docs", ["docs"]], ["DOCS", ["docs"]], ["docs", ["Docs"]], ["ñ", ["ñ"]], ["ñ", ["ñ"]]]) {
    const r = await make(w, m, name, { siblings });
    assert.equal(r.ok, false, `${name} vs ${siblings}`);
    assert.equal(r.reason, m.newFileError(name, siblings));
    assert.match(r.reason, /already exists/);
  }
  assert.deepEqual(snapshot(w.base), before);
});

const EXISTING = [
  { label: "a folder with content", make: (w) => w.put("fresh/inner.txt", "KEEP") },
  { label: "a file", make: (w) => w.put("fresh", "KEEP") },
  { label: "a link to a folder", make: (w) => { w.dir("real"); symlinkSync(w.p("real"), w.p("fresh")); } },
  { label: "a broken link", make: (w) => symlinkSync(w.p("missing"), w.p("fresh")) },
];
for (const c of EXISTING) {
  test(`AC-D1-MENU-5 a name that exists on disk (${c.label}) is refused in words even when the listing was old; nothing is replaced`, async () => {
    const m = await mods();
    const w = world();
    c.make(w);
    const before = snapshot(w.base);
    const r = await make(w, m, "fresh", { siblings: [] });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "fresh already exists");
    assert.deepEqual(snapshot(w.base), before);
  });

  test(`AC-D1-MENU-5 a name taken at the last moment (${c.label}) is refused; what appeared is not replaced`, async () => {
    const m = await mods();
    const w = world();
    let after;
    let fired = false;
    w.host.before((cmd, args) => MKDIR.test(text(cmd, args)), () => { fired = true; c.make(w); after = snapshot(w.base); });
    const r = await make(w, m, "fresh", { siblings: [] });
    assert.equal(fired, true, "the race hook ran: the create is a mkdir call");
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(r.reason, "fresh already exists");
    assert.deepEqual(snapshot(w.base), after);
  });
}

test("AC-D1-MENU-5 a folder shown outside the root is refused in words (directly, through a link, with ..); nothing is made", async () => {
  const m = await mods();
  const w = world();
  symlinkSync(join(w.base, "outside"), w.p("jump"));
  symlinkSync(w.base, w.p("up"));
  const before = snapshot(w.base);
  for (const dir of [join(w.base, "outside"), w.base, w.p("jump"), w.p("up"), `${w.root}/../outside`]) {
    const r = await make(w, m, "fresh", { dir });
    assert.equal(r.ok, false, dir);
    assert.equal(r.reason, "That folder is outside the folder shown", dir);
    assert.deepEqual(snapshot(w.base), before, dir);
  }
});

test("AC-D1-MENU-5 a folder shown that is the Files root reached through a link works", async () => {
  const m = await mods();
  const w = world();
  const via = join(w.base, "plink");
  symlinkSync(w.root, via);
  const r = await m.makeFolder({ root: via, dir: via, name: "fresh", siblings: [], remote: false, deps: w.deps });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(statSync(w.p("fresh")).isDirectory(), true);
});

test("AC-D1-MENU-5 a folder that is gone is reported and no parent folder is made", async () => {
  const m = await mods();
  const w = world();
  const r = await make(w, m, "fresh", { dir: w.p("gone", "deeper") });
  assert.equal(r.ok, false);
  assert.equal(typeof r.reason, "string");
  assert.deepEqual(readdirSync(w.root), []);
});

test("AC-D1-MENU-5 the folder shown moved away at the last moment: nothing is made in its place", async () => {
  const m = await mods();
  const w = world();
  const dir = w.dir("sub");
  w.host.before((cmd, args) => MKDIR.test(text(cmd, args)), () => renameSync(dir, w.p("moved")));
  const r = await make(w, m, "fresh", { dir });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.deepEqual(readdirSync(w.p("moved")), []);
  assert.equal(w.host.exists(w.p("sub")), false);
});

test("AC-D1-MENU-5 a forced mkdir failure is reported and nothing is made", async () => {
  const m = await mods();
  const w = world();
  const before = snapshot(w.base);
  w.host.failOn((cmd, args) => MKDIR.test(text(cmd, args)));
  const r = await make(w, m, "fresh");
  assert.equal(r.ok, false);
  assert.equal(typeof r.reason, "string");
  assert.deepEqual(snapshot(w.base), before);
});

const ODD = ["a b", "it's \"q\"", "$(touch PWNED)", "`touch PWNED2`", "-dash", "-p", "line\nbreak", "emoji \u{1F600}", "ñ", "ñ", "semi;colon&and|pipe", "star*", "[ab]", "tab\there", "back\\slash", "..dots", ".hidden"];
for (const name of ODD) {
  test(`AC-D1-MENU-5 odd name ${JSON.stringify(name)} makes exactly that one folder and nothing else`, async () => {
    const m = await mods();
    const w = world();
    const r = await make(w, m, name);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.path.normalize("NFC"), join(w.root, name).normalize("NFC"));
    assert.deepEqual(readdirSync(w.root).map((n) => n.normalize("NFC")), [name.normalize("NFC")]);
    assert.equal(statSync(r.path).isDirectory(), true);
    assert.deepEqual(readdirSync(r.path), []);
    assert.equal(readdirSync(w.base).sort().join(","), "outside,proj", "nothing appeared beside the root");
  });
}

test("AC-D1-MENU-5 two New folders with one name: the second is refused and the first keeps its content", async () => {
  const m = await mods();
  const w = world();
  const first = await make(w, m, "fresh");
  assert.equal(first.ok, true);
  w.put("fresh/inner.txt", "KEEP");
  const before = snapshot(w.base);
  const second = await make(w, m, "fresh");
  assert.equal(second.ok, false);
  assert.equal(second.reason, "fresh already exists");
  assert.deepEqual(snapshot(w.base), before);
});

test("AC-D1-MENU-5 makeFolder never throws on odd input", async () => {
  const m = await mods();
  const w = world();
  for (const args of [{}, { root: w.root }, { root: 5, dir: 5, name: 5 }, { root: w.root, dir: "x\0y", name: "a" }, { root: w.root, dir: w.root, name: "a\0b" }]) {
    const r = await m.makeFolder({ siblings: [], remote: false, deps: w.deps, ...args });
    assert.equal(r.ok, false);
  }
});
