// AC-D1-MOVE-2, MOVE-3, MOVE-4, MOVE-5 [critical: data]: a move never overwrites, never goes into itself, checks a whole batch before it
// changes anything, and acts on links as links; nothing leaves or enters the Files root. Real temp folders (tests/support/d1-host.js).
// Layout of every test: <host root> = a temp folder; <host root>/proj = the Files root; <host root>/outside = a folder next to it.
// Contract used (plan.md D1.2; "abs" = absolute path; the folder names in the words are relative to the Files root):
//   files-ops-io.js    moveItem({ root, from, toDir, remote, deps }) -> { ok: true, path, id } | { ok: false, reason }   (from, toDir: abs)
//   files-ops-model.js planMove({ items: [{ path, dir }], dir, names }), planPaste({ sources, rootAbs, dir, names }), runBatch, batchReport
//   files-io.js        trashItem({ root, abs, remote, deps }) -> { ok: true, trashed, id } | { ok: false, reason }; argv ["-s", "-v", abs] (R101)
// Assumptions: toDir is absolute; `names` of planMove/planPaste is an array of name strings; `done` of batchReport is the array that
// runBatch returns; a step of runBatch carries `name`, `from` and `to`; batchReport returns an array of lines.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, renameSync, symlinkSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import { d1Host, cleanup, tempRoot } from "./support/d1-host.js";
import { installD1, load } from "./support/d1-kit.js";

after(cleanup);

async function mods() {
  await installD1();
  const io = await load("mods/sh-files/files-ops-io.js");
  const model = await load("mods/sh-files/files-ops-model.js");
  const base = await load("mods/sh-files/files-io.js");
  for (const [m, names] of [[io, ["moveItem", "copyItem"]], [model, ["planMove", "planPaste", "runBatch", "batchReport"]], [base, ["trashItem"]]]) {
    for (const n of names) assert.equal(typeof m[n], "function", `${n} is exported`);
  }
  return { ...io, ...model, trashItem: base.trashItem };
}

function world(options = {}) {
  const base = tempRoot();
  const root = join(base, "proj");
  mkdirSync(root);
  mkdirSync(join(base, "outside"));
  const host = d1Host({ root: base, ...options });
  const w = {
    base, root, host,
    deps: { exec: host.exec },
    p: (...a) => join(root, ...a),
    o: (...a) => join(base, "outside", ...a),
    put: (rel, text = "x") => host.make(join("proj", rel), text),
    dir: (rel) => host.makeDir(join("proj", rel)),
    putOut: (rel, text = "x") => host.make(join("outside", rel), text),
    link: (target, rel) => { symlinkSync(target, join(root, rel)); return join(root, rel); },
  };
  return w;
}

// Every item below `dir`: path, kind, device:inode, bytes (files) or link target (links). Compared before and after.
function snapshot(dir) {
  const out = [];
  const walk = (abs) => {
    for (const name of readdirSync(abs).sort()) {
      const p = join(abs, name);
      const s = lstatSync(p);
      const rel = relative(dir, p);
      const id = `${s.dev}:${s.ino}`;
      if (s.isSymbolicLink()) out.push(`${rel}|link|${id}|${readlinkSync(p)}`);
      else if (s.isDirectory()) { out.push(`${rel}|dir|${id}`); walk(p); }
      else out.push(`${rel}|file|${id}|${readFileSync(p).toString("hex")}`);
    }
  };
  walk(dir);
  return out;
}

const isLink = (p) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };
const MV = /(^|[\s/;&|(])mv\s/;
const text = (cmd, args) => [cmd, ...args].join(" ");
// Runs `make` once, right before the next host call that looks like a move. Returns a function that tells whether it ran.
function raceBeforeMove(w, make) {
  let fired = false;
  w.host.before((cmd, args) => MV.test(text(cmd, args)), () => { fired = true; make(); });
  return () => fired;
}

// ---------------------------------------------------------------- MOVE-2: create-only
test("AC-D1-MOVE-2 a file moves into a folder: same item (inode, bytes), the source is gone, the result names the new path and an id", async () => {
  const { moveItem } = await mods();
  const w = world();
  const src = w.put("a.txt", "AAA");
  w.dir("sub");
  const inode = w.host.inode(src);
  const r = await moveItem({ root: w.root, from: src, toDir: w.p("sub"), remote: false, deps: w.deps });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.path, w.p("sub", "a.txt"));
  assert.equal(typeof r.id, "string");
  assert.ok(r.id.startsWith(`${inode}:`), `the id starts with device:inode, got ${r.id}`);
  assert.equal(w.host.exists(src), false);
  assert.equal(w.host.text(w.p("sub", "a.txt")), "AAA");
  assert.equal(w.host.inode(w.p("sub", "a.txt")), inode);
});

test("AC-D1-MOVE-2 a folder moves with everything in it", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.put("d/one.txt", "1");
  w.put("d/deep/two.txt", "2");
  w.dir("sub");
  const inode = w.host.inode(w.p("d"));
  const r = await moveItem({ root: w.root, from: w.p("d"), toDir: w.p("sub"), remote: false, deps: w.deps });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(w.host.exists(w.p("d")), false);
  assert.equal(w.host.inode(w.p("sub", "d")), inode);
  assert.equal(w.host.text(w.p("sub", "d", "deep", "two.txt")), "2");
});

const TAKEN = [
  { label: "a file", src: (w) => w.put("a.txt", "NEW"), taken: (w) => w.put("sub/a.txt", "OLD") },
  { label: "a folder onto a folder (never merged, never nested)", src: (w) => { w.put("a.txt/n.txt", "n"); return w.p("a.txt"); }, taken: (w) => w.put("sub/a.txt/o.txt", "o") },
  { label: "a file onto a folder", src: (w) => w.put("a.txt", "NEW"), taken: (w) => w.put("sub/a.txt/o.txt", "o") },
  { label: "a folder onto a file", src: (w) => { w.put("a.txt/n.txt", "n"); return w.p("a.txt"); }, taken: (w) => w.put("sub/a.txt", "OLD") },
  { label: "a link", src: (w) => w.put("a.txt", "NEW"), taken: (w) => { w.put("elsewhere.txt", "E"); w.link(w.p("elsewhere.txt"), "sub/a.txt"); } },
  { label: "a broken link", src: (w) => w.put("a.txt", "NEW"), taken: (w) => { w.link(w.p("missing"), "sub/a.txt"); } },
];
for (const c of TAKEN) {
  test(`AC-D1-MOVE-2 a taken name (${c.label}) is refused in words; the existing item and the source stay byte for byte`, async () => {
    const { moveItem } = await mods();
    const w = world();
    w.dir("sub");
    c.taken(w);
    const src = c.src(w);
    const before = snapshot(w.base);
    const r = await moveItem({ root: w.root, from: src, toDir: w.p("sub"), remote: false, deps: w.deps });
    assert.equal(r.ok, false);
    assert.equal(r.reason, "a.txt already exists in sub");
    assert.deepEqual(snapshot(w.base), before);
  });
}

test("AC-D1-MOVE-2 the folder in the words is the Files root when the target is the root", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.put("a.txt", "ROOT");
  const src = w.put("sub/a.txt", "SUB");
  const before = snapshot(w.base);
  const r = await moveItem({ root: w.root, from: src, toDir: w.root, remote: false, deps: w.deps });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "a.txt already exists in the folder root");
  assert.deepEqual(snapshot(w.base), before);
});

test("AC-D1-MOVE-2 the folder in the words is the relative folder, also two levels down", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.put("sub/in/a.txt", "OLD");
  const src = w.put("a.txt", "NEW");
  const r = await moveItem({ root: w.root, from: src, toDir: w.p("sub", "in"), remote: false, deps: w.deps });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "a.txt already exists in sub/in");
});

test("AC-D1-MOVE-2 a name that differs only in letter case is a taken name (file and folder)", async () => {
  const { moveItem } = await mods();
  const cases = [
    { taken: "A.TXT", name: "a.txt", build: (w) => [w.put("sub/A.TXT", "KEEP"), w.put("a.txt", "NEW")][1] },
    { taken: "Docs", name: "docs", build: (w) => { w.put("sub/Docs/keep.txt", "KEEP"); w.put("docs/new.txt", "NEW"); return w.p("docs"); } },
  ];
  for (const { taken, name, build } of cases) {
    const w = world();
    const src = build(w);
    const before = snapshot(w.base);
    const r = await moveItem({ root: w.root, from: src, toDir: w.p("sub"), remote: false, deps: w.deps });
    assert.equal(r.ok, false, `${name} over ${taken}`);
    assert.equal(r.reason, `${name} already exists in sub`);
    assert.deepEqual(snapshot(w.base), before);
  }
});

test("AC-D1-MOVE-2 the same letter with a different Unicode form (NFC against NFD) is a taken name", async () => {
  const { moveItem } = await mods();
  const nfc = "ñ.txt", nfd = "ñ.txt";
  for (const [existing, moving] of [[nfc, nfd], [nfd, nfc]]) {
    const w = world();
    w.put(join("sub", existing), "OLD");
    const src = w.put(moving, "NEW");
    const before = snapshot(w.base);
    const r = await moveItem({ root: w.root, from: src, toDir: w.p("sub"), remote: false, deps: w.deps });
    assert.equal(r.ok, false);
    assert.equal(r.reason.normalize("NFC"), "ñ.txt already exists in sub");
    assert.deepEqual(snapshot(w.base), before);
  }
});

const RACERS = [
  { label: "a file", make: (w) => w.put("sub/a.txt", "RACER") },
  { label: "a folder with a file in it", make: (w) => w.put("sub/a.txt/racer.txt", "RACER") },
  { label: "a broken link", make: (w) => w.link(w.p("nothing"), "sub/a.txt") },
  { label: "a name in another letter case", make: (w) => w.put("sub/A.TXT", "RACER") },
];
for (const c of RACERS) {
  test(`AC-D1-MOVE-2 a target created between the check and the move (${c.label}) is refused; it is not replaced and the source stays`, async () => {
    const { moveItem } = await mods();
    const w = world();
    w.dir("sub");
    const src = w.put("a.txt", "SOURCE");
    let after;
    const fired = raceBeforeMove(w, () => { c.make(w); after = snapshot(w.base); });
    const r = await moveItem({ root: w.root, from: src, toDir: w.p("sub"), remote: false, deps: w.deps });
    assert.equal(fired(), true, "the race hook ran: the move is a host call");
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.match(r.reason, /already exists/);
    assert.deepEqual(snapshot(w.base), after);
  });
}

test("AC-D1-MOVE-2 a folder that is the source never lands inside a folder of the same name that appears at the last moment", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.dir("sub");
  w.put("d/n.txt", "n");
  let after;
  raceBeforeMove(w, () => { w.put("sub/d/o.txt", "o"); after = snapshot(w.base); });
  const r = await moveItem({ root: w.root, from: w.p("d"), toDir: w.p("sub"), remote: false, deps: w.deps });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.deepEqual(snapshot(w.base), after);
  assert.equal(w.host.exists(w.p("sub", "d", "d")), false, "no d/d");
});

test("AC-D1-MOVE-2 every host call that moves an item is a no-clobber mv (-n, never -f)", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.dir("sub");
  const src = w.put("a.txt", "A");
  const r = await moveItem({ root: w.root, from: src, toDir: w.p("sub"), remote: false, deps: w.deps });
  assert.equal(r.ok, true, JSON.stringify(r));
  const mvs = w.host.calls.filter(([cmd, args]) => MV.test(text(cmd, args)));
  assert.ok(mvs.length > 0, "a mv call was made");
  for (const [cmd, args] of mvs) {
    assert.match(text(cmd, args), /mv\s+-\w*n/);
    assert.doesNotMatch(text(cmd, args), /mv\s+-\w*f/);
  }
});

test("AC-D1-MOVE-2 a taken name that is already known (also in another letter case) runs no mv call", async () => {
  const { moveItem } = await mods();
  for (const taken of ["a.txt", "A.TXT"]) {
    const w = world();
    w.put(`sub/${taken}`, "OLD");
    const src = w.put("a.txt", "NEW");
    const r = await moveItem({ root: w.root, from: src, toDir: w.p("sub"), remote: false, deps: w.deps });
    assert.equal(r.ok, false, taken);
    assert.deepEqual(w.host.calls.filter(([cmd, args]) => MV.test(text(cmd, args))), [], taken);
  }
});

test("AC-D1-MOVE-5 a Files root that is reached through a link works for a move", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.dir("sub");
  w.put("a.txt", "A");
  const via = join(w.base, "plink");
  symlinkSync(w.root, via);
  const r = await moveItem({ root: via, from: join(via, "a.txt"), toDir: join(via, "sub"), remote: false, deps: w.deps });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(w.host.text(w.p("sub", "a.txt")), "A");
  assert.equal(w.host.exists(w.p("a.txt")), false);
});

test("AC-D1-MOVE-4 runBatch: a step whose run throws is a failed item, the others go on", async () => {
  const { runBatch } = await mods();
  const out = await runBatch({
    steps: [{ name: "a", from: "a" }, { name: "b", from: "b" }],
    run: async (s) => { if (s.name === "a") throw new Error("boom"); return { ok: true }; },
  });
  assert.equal(out.done.length, 1);
  assert.deepEqual(out.failed, [{ name: "a", reason: "boom" }]);
});

test("AC-D1-MOVE-2 a source that goes away between the check and the move is reported and nothing is made at the target", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.dir("sub");
  const src = w.put("a.txt", "SOURCE");
  raceBeforeMove(w, () => renameSync(src, w.o("moved-away.txt")));
  const r = await moveItem({ root: w.root, from: src, toDir: w.p("sub"), remote: false, deps: w.deps });
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.equal(w.host.exists(w.p("sub", "a.txt")), false);
  assert.equal(w.host.text(w.o("moved-away.txt")), "SOURCE");
});

test("AC-D1-MOVE-2 a move that fails (the host call fails) is reported and changes nothing", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.dir("sub");
  const src = w.put("a.txt", "SOURCE");
  const before = snapshot(w.base);
  w.host.failOn((cmd, args) => MV.test(text(cmd, args)));
  const r = await moveItem({ root: w.root, from: src, toDir: w.p("sub"), remote: false, deps: w.deps });
  assert.equal(r.ok, false);
  assert.equal(typeof r.reason, "string");
  assert.deepEqual(snapshot(w.base), before);
});

test("AC-D1-MOVE-2 a read-only target folder refuses the move; the source stays", async () => {
  const { moveItem } = await mods();
  const w = world();
  const sub = w.dir("sub");
  const src = w.put("a.txt", "SOURCE");
  const before = snapshot(w.base);
  chmodSync(sub, 0o555);
  try {
    const r = await moveItem({ root: w.root, from: src, toDir: sub, remote: false, deps: w.deps });
    assert.equal(r.ok, false);
    assert.equal(typeof r.reason, "string");
  } finally {
    chmodSync(sub, 0o755);
  }
  assert.deepEqual(snapshot(w.base), before);
});

const ODD = [
  "a b.txt", "it's \"q\".txt", "$(touch PWNED).txt", "`touch PWNED2`.txt", "-dash.txt", "-n", "line\nbreak.txt", "emoji \u{1F600}.txt",
  "ñ.txt", "ñ.txt", "semi;colon&and|pipe.txt", "star*.txt", "[ab].txt", "tab\there.txt", "back\\slash.txt",
];
for (const name of ODD) {
  test(`AC-D1-MOVE-2 odd name ${JSON.stringify(name)} moves as that one item and nothing else happens`, async () => {
    const { moveItem } = await mods();
    const w = world();
    w.dir("sub");
    const src = w.put(name, "BYTES");
    const inode = w.host.inode(src);
    const r = await moveItem({ root: w.root, from: src, toDir: w.p("sub"), remote: false, deps: w.deps });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.path.normalize("NFC"), join(w.p("sub"), name).normalize("NFC"));
    assert.deepEqual(readdirSync(w.root), ["sub"]);
    assert.deepEqual(readdirSync(w.p("sub")).map((n) => n.normalize("NFC")), [name.normalize("NFC")]);
    assert.equal(readFileSync(r.path, "utf8"), "BYTES");
    assert.equal(w.host.inode(r.path), inode);
    assert.deepEqual(snapshot(w.base).filter((s) => /PWNED/.test(s) && !s.startsWith(`proj/sub/`)), [], "no command inside a name ran");
    assert.equal(readdirSync(w.base).sort().join(","), "outside,proj", "nothing appeared beside the root");
  });
}

// ---------------------------------------------------------------- MOVE-3: never into itself
test("AC-D1-MOVE-3 a folder is refused as its own target and as a target below itself; nothing changes", async () => {
  const { moveItem } = await mods();
  for (const to of [["d"], ["d", "e"], ["d", "e", "f"]]) {
    const w = world();
    w.put("d/e/f/x.txt", "x");
    const before = snapshot(w.base);
    const r = await moveItem({ root: w.root, from: w.p("d"), toDir: w.p(...to), remote: false, deps: w.deps });
    assert.equal(r.ok, false, to.join("/"));
    assert.equal(r.reason, "Cannot move d into itself");
    assert.deepEqual(snapshot(w.base), before);
  }
});

test("AC-D1-MOVE-3 also through a link: a link to the folder, a link below it, a link in another folder that points into it", async () => {
  const { moveItem } = await mods();
  const cases = [
    { label: "link to the folder", make: (w) => w.link(w.p("d"), "lnk"), to: ["lnk"] },
    { label: "link to a folder below it", make: (w) => w.link(w.p("d", "e"), "lnk"), to: ["lnk"] },
    { label: "link in another folder", make: (w) => { w.dir("other"); w.link(w.p("d", "e"), "other/lnk"); }, to: ["other", "lnk"] },
    { label: "link below the folder", make: (w) => w.link(w.p("d", "e"), "d/via"), to: ["d", "via"] },
    { label: "a link to a link", make: (w) => { w.link(w.p("d"), "first"); w.link(w.p("first"), "second"); }, to: ["second"] },
  ];
  for (const c of cases) {
    const w = world();
    w.put("d/e/x.txt", "x");
    c.make(w);
    const before = snapshot(w.base);
    const r = await moveItem({ root: w.root, from: w.p("d"), toDir: w.p(...c.to), remote: false, deps: w.deps });
    assert.equal(r.ok, false, c.label);
    assert.equal(r.reason, "Cannot move d into itself", c.label);
    assert.deepEqual(snapshot(w.base), before, c.label);
  }
});

test("AC-D1-MOVE-3 a folder whose name only starts like the item is not 'itself' (d into d-old)", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.put("d/x.txt", "x");
  w.dir("d-old");
  const r = await moveItem({ root: w.root, from: w.p("d"), toDir: w.p("d-old"), remote: false, deps: w.deps });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(w.host.text(w.p("d-old", "d", "x.txt")), "x");
});

test("AC-D1-MOVE-3 a link to a folder, moved into that folder, is the link that moves (the link is not the folder)", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.put("d/x.txt", "x");
  w.link(w.p("d"), "lnk");
  const r = await moveItem({ root: w.root, from: w.p("lnk"), toDir: w.p("d"), remote: false, deps: w.deps });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(isLink(w.p("d", "lnk")), true);
  assert.equal(readlinkSync(w.p("d", "lnk")), w.p("d"));
  assert.equal(w.host.exists(w.p("lnk")), false);
});

test("AC-D1-MOVE-3 a paste of a folder into itself or below itself is refused in words (the plan and the copy)", async () => {
  const { planPaste, copyItem } = await mods();
  const w = world();
  w.put("d/e/x.txt", "x");
  w.link(w.p("d", "e"), "lnk");
  for (const dir of ["d", "d/e"]) {
    const plan = planPaste({ sources: [w.p("d")], rootAbs: w.root, dir, names: [] });
    assert.equal(plan.ok, false, dir);
    assert.equal(plan.reason, "Cannot copy d into itself");
  }
  const before = snapshot(w.base);
  for (const toDir of [w.p("d"), w.p("d", "e"), w.p("lnk")]) {
    for (const mode of ["keep", "duplicate"]) {
      const r = await copyItem({ root: w.root, source: w.p("d"), toDir, mode, remote: false, deps: w.deps });
      assert.equal(r.ok, false, `${toDir} ${mode}`);
      assert.equal(r.reason, "Cannot copy d into itself");
      assert.deepEqual(snapshot(w.base), before);
    }
  }
});

test("AC-D1-MOVE-3 planMove refuses an item into itself and below itself, and names the item", async () => {
  const { planMove } = await mods();
  for (const dir of ["d", "d/e"]) {
    const plan = planMove({ items: [{ path: "d", dir: true }], dir, names: [] });
    assert.equal(plan.ok, false, dir);
    assert.equal(plan.reason, "Cannot move d into itself");
  }
  const ok = planMove({ items: [{ path: "d", dir: true }], dir: "d-old", names: [] });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.moves, [{ from: "d", to: "d-old/d" }]);
});

// ---------------------------------------------------------------- MOVE-4: a batch is checked first, then run
test("AC-D1-MOVE-4 planMove: the moves of a good batch, each from and to", async () => {
  const { planMove } = await mods();
  const plan = planMove({ items: [{ path: "a.txt", dir: false }, { path: "x/y/b.txt", dir: false }, { path: "d", dir: true }], dir: "sub", names: ["other.txt"] });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.moves, [{ from: "a.txt", to: "sub/a.txt" }, { from: "x/y/b.txt", to: "sub/b.txt" }, { from: "d", to: "sub/d" }]);
});

test("AC-D1-MOVE-4 planMove: the root is the target, the paths have no leading slash", async () => {
  const { planMove } = await mods();
  const plan = planMove({ items: [{ path: "sub/a.txt", dir: false }], dir: "", names: [] });
  assert.equal(plan.ok, true);
  assert.deepEqual(plan.moves, [{ from: "sub/a.txt", to: "a.txt" }]);
});

test("AC-D1-MOVE-4 planMove: an item that already is in the target folder is left out; only that is 'nothing to do'", async () => {
  const { planMove } = await mods();
  const only = planMove({ items: [{ path: "sub/a.txt", dir: false }], dir: "sub", names: ["a.txt"] });
  assert.equal(only.ok, true);
  assert.deepEqual(only.moves, []);
  const mixed = planMove({ items: [{ path: "sub/a.txt", dir: false }, { path: "x/b.txt", dir: false }], dir: "sub", names: ["a.txt"] });
  assert.equal(mixed.ok, true);
  assert.deepEqual(mixed.moves, [{ from: "x/b.txt", to: "sub/b.txt" }]);
});

test("AC-D1-MOVE-4 planMove refuses the whole batch for a taken name (also in another letter case) and names the item", async () => {
  const { planMove } = await mods();
  const items = [{ path: "a.txt", dir: false }, { path: "b.txt", dir: false }, { path: "c.txt", dir: false }];
  for (const names of [["b.txt"], ["B.TXT"]]) {
    const plan = planMove({ items, dir: "sub", names });
    assert.equal(plan.ok, false);
    assert.equal(plan.reason, "b.txt already exists in sub");
    assert.equal(plan.moves, undefined);
  }
  const root = planMove({ items: [{ path: "x/a.txt", dir: false }], dir: "", names: ["a.txt"] });
  assert.equal(root.ok, false);
  assert.equal(root.reason, "a.txt already exists in the folder root");
});

test("AC-D1-MOVE-4 planMove: NFC against NFD is a taken name", async () => {
  const { planMove } = await mods();
  const plan = planMove({ items: [{ path: "ñ.txt", dir: false }], dir: "sub", names: ["ñ.txt"] });
  assert.equal(plan.ok, false);
  assert.equal(plan.reason.normalize("NFC"), "ñ.txt already exists in sub");
});

test("AC-D1-MOVE-4 planMove refuses two items with one name, and a case difference between them too", async () => {
  const { planMove } = await mods();
  const same = planMove({ items: [{ path: "x/a.txt", dir: false }, { path: "y/a.txt", dir: false }], dir: "sub", names: [] });
  assert.equal(same.ok, false);
  assert.equal(same.reason, "Two items are named a.txt");
  const cased = planMove({ items: [{ path: "x/a.txt", dir: false }, { path: "y/A.TXT", dir: false }], dir: "sub", names: [] });
  assert.equal(cased.ok, false);
});

test("AC-D1-MOVE-4 planMove refuses the whole batch when one item goes into itself, even when the others are fine", async () => {
  const { planMove } = await mods();
  const plan = planMove({ items: [{ path: "a.txt", dir: false }, { path: "d", dir: true }, { path: "b.txt", dir: false }], dir: "d", names: [] });
  assert.equal(plan.ok, false);
  assert.equal(plan.reason, "Cannot move d into itself");
  assert.equal(plan.moves, undefined);
});

// The way a flow runs a drop: plan first, then every step through moveItem.
async function dropFlow(w, m, items, dirRel) {
  const dirAbs = dirRel ? w.p(dirRel) : w.root;
  const names = existsSync(dirAbs) ? readdirSync(dirAbs) : [];
  const plan = m.planMove({ items, dir: dirRel, names });
  if (!plan.ok) return { plan, ran: null };
  const steps = plan.moves.map((mv) => ({ ...mv, name: basename(mv.from) }));
  const ran = await m.runBatch({
    steps,
    run: (s) => m.moveItem({ root: w.root, from: w.p(s.from), toDir: dirAbs, remote: false, deps: w.deps }),
  });
  return { plan, ran };
}

test("AC-D1-MOVE-4 a batch that is known to fail runs nothing: the whole tree (names, bytes, inodes) is the same and no host call was made", async () => {
  const m = await mods();
  const cases = [
    { label: "taken name", build: (w) => { w.put("sub/b.txt", "OLD"); }, items: [["a.txt", false], ["b.txt", false], ["c.txt", false]], dir: "sub" },
    { label: "taken name, other letter case", build: (w) => { w.put("sub/B.TXT", "OLD"); }, items: [["a.txt", false], ["b.txt", false]], dir: "sub" },
    { label: "an item into itself", build: () => {}, items: [["a.txt", false], ["d", true], ["c.txt", false]], dir: "d" },
    { label: "two items with one name", build: (w) => { w.put("x/c.txt", "XC"); }, items: [["c.txt", false], ["x/c.txt", false], ["a.txt", false]], dir: "sub" },
  ];
  for (const c of cases) {
    const w = world();
    w.dir("sub");
    w.put("a.txt", "A"); w.put("b.txt", "B"); w.put("c.txt", "C"); w.put("d/in.txt", "IN");
    c.build(w);
    const before = snapshot(w.base);
    const { plan, ran } = await dropFlow(w, m, c.items.map(([path, dir]) => ({ path, dir })), c.dir);
    assert.equal(plan.ok, false, c.label);
    assert.equal(typeof plan.reason, "string");
    assert.equal(ran, null);
    assert.deepEqual(snapshot(w.base), before, c.label);
    assert.deepEqual(w.host.calls, [], `${c.label}: no host call`);
  }
});

test("AC-D1-MOVE-4 a good batch runs every item and the tree shows each one moved", async () => {
  const m = await mods();
  const w = world();
  w.dir("sub");
  w.put("a.txt", "A"); w.put("d/in.txt", "IN"); w.put("x/c.txt", "C");
  const { plan, ran } = await dropFlow(w, m, [{ path: "a.txt", dir: false }, { path: "d", dir: true }, { path: "x/c.txt", dir: false }], "sub");
  assert.equal(plan.ok, true);
  assert.equal(ran.failed.length, 0);
  assert.equal(ran.done.length, 3);
  assert.deepEqual(readdirSync(w.p("sub")).sort(), ["a.txt", "c.txt", "d"]);
  assert.equal(w.host.text(w.p("sub", "d", "in.txt")), "IN");
});

test("AC-D1-MOVE-4 an item that fails during the run does not stop the others; the failed one is named with its reason and stays", async () => {
  const m = await mods();
  const w = world();
  w.dir("sub");
  w.put("a.txt", "A"); w.put("b.txt", "B"); w.put("c.txt", "C");
  let racer;
  w.host.before((cmd, args) => MV.test(text(cmd, args)) && text(cmd, args).includes(w.p("b.txt")), () => { w.put("sub/b.txt", "RACER"); racer = true; });
  const { ran } = await dropFlow(w, m, [{ path: "a.txt", dir: false }, { path: "b.txt", dir: false }, { path: "c.txt", dir: false }], "sub");
  assert.equal(racer, true, "the race hook ran");
  assert.equal(ran.done.length, 2);
  assert.equal(ran.failed.length, 1);
  assert.equal(ran.failed[0].name, "b.txt");
  assert.match(ran.failed[0].reason, /already exists/);
  assert.equal(w.host.text(w.p("b.txt")), "B", "the failed item stays where it was");
  assert.equal(w.host.text(w.p("sub", "b.txt")), "RACER");
  assert.equal(w.host.text(w.p("sub", "a.txt")), "A");
  assert.equal(w.host.text(w.p("sub", "c.txt")), "C");
  const lines = m.batchReport({ verb: "Moved", total: 3, done: ran.done, failed: ran.failed });
  assert.equal(lines[0], "Moved 2 of 3 items");
  assert.equal(lines[1], `b.txt: ${ran.failed[0].reason}`);
  assert.equal(lines.length, 2);
});

test("AC-D1-MOVE-4 runBatch runs the steps one after another, goes on after a failure, and gives done and failed", async () => {
  const { runBatch } = await mods();
  const steps = [{ name: "a", from: "a", to: "s/a" }, { name: "b", from: "b", to: "s/b" }, { name: "c", from: "c", to: "s/c" }];
  let running = 0, most = 0;
  const seen = [];
  const out = await runBatch({
    steps,
    run: async (step) => {
      running++; most = Math.max(most, running); seen.push(step.name);
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      running--;
      return step.name === "b" ? { ok: false, reason: "boom" } : { ok: true, path: `/x/${step.name}` };
    },
  });
  assert.deepEqual(seen, ["a", "b", "c"]);
  assert.equal(most, 1, "never two at once");
  assert.deepEqual(out.done, [{ step: steps[0], result: { ok: true, path: "/x/a" } }, { step: steps[2], result: { ok: true, path: "/x/c" } }]);
  assert.deepEqual(out.failed, [{ name: "b", reason: "boom" }]);
});

const failures = (n) => Array.from({ length: n }, (_, i) => ({ name: `f${i + 1}.txt`, reason: `reason ${i + 1}` }));
const doneOf = (n) => Array.from({ length: n }, (_, i) => ({ step: { name: `d${i}` }, result: { ok: true } }));

test("AC-D1-MOVE-4 batchReport: 5 failed items are listed, no 'and N more'", async () => {
  const { batchReport } = await mods();
  const lines = batchReport({ verb: "Moved", total: 8, done: doneOf(3), failed: failures(5) });
  assert.deepEqual(lines, ["Moved 3 of 8 items", "f1.txt: reason 1", "f2.txt: reason 2", "f3.txt: reason 3", "f4.txt: reason 4", "f5.txt: reason 5"]);
});

test("AC-D1-MOVE-4 batchReport: 5 lines, then 'and N more' for the rest", async () => {
  const { batchReport } = await mods();
  const six = batchReport({ verb: "Moved", total: 10, done: doneOf(4), failed: failures(6) });
  assert.deepEqual(six, ["Moved 4 of 10 items", "f1.txt: reason 1", "f2.txt: reason 2", "f3.txt: reason 3", "f4.txt: reason 4", "f5.txt: reason 5", "and 1 more"]);
  const seven = batchReport({ verb: "Moved", total: 10, done: doneOf(3), failed: failures(7) });
  assert.equal(seven.at(-1), "and 2 more");
  assert.equal(seven.length, 7);
});

test("AC-D1-MOVE-4 batchReport: nothing done is not a success line", async () => {
  const { batchReport } = await mods();
  const lines = batchReport({ verb: "Moved", total: 3, done: [], failed: failures(3) });
  assert.deepEqual(lines, ["Moved 0 of 3 items", "f1.txt: reason 1", "f2.txt: reason 2", "f3.txt: reason 3"]);
});

// ---------------------------------------------------------------- MOVE-5: links are items, nothing crosses the root
const LINKS = [
  { label: "a link to a file", make: (w) => { w.put("target.txt", "T"); return w.link(w.p("target.txt"), "ln"); } },
  { label: "a relative link", make: (w) => { w.put("target.txt", "T"); return w.link("target.txt", "ln"); } },
  { label: "a broken link", make: (w) => w.link(w.p("missing"), "ln") },
  { label: "a link to a folder", make: (w) => { w.put("tdir/in.txt", "IN"); return w.link(w.p("tdir"), "ln"); } },
  { label: "a link to something outside the root", make: (w) => { w.putOut("far.txt", "FAR"); return w.link(w.o("far.txt"), "ln"); } },
  { label: "a link to a folder outside the root", make: (w) => { w.putOut("fardir/in.txt", "FAR"); return w.link(w.o("fardir"), "ln"); } },
];
for (const c of LINKS) {
  test(`AC-D1-MOVE-5 ${c.label} is moved as a link: same link, same target, what it points to is untouched`, async () => {
    const { moveItem } = await mods();
    const w = world();
    w.dir("sub");
    const src = c.make(w);
    const target = readlinkSync(src);
    const inode = w.host.inode(src);
    const others = snapshot(w.base).filter((s) => !s.startsWith("proj/ln|"));
    const r = await moveItem({ root: w.root, from: src, toDir: w.p("sub"), remote: false, deps: w.deps });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(isLink(w.p("sub", "ln")), true, "it is still a link");
    assert.equal(readlinkSync(w.p("sub", "ln")), target);
    assert.equal(w.host.inode(w.p("sub", "ln")), inode);
    assert.equal(w.host.exists(src), false);
    assert.deepEqual(snapshot(w.base).filter((s) => !s.startsWith("proj/sub/ln|")), others);
  });
}

test("AC-D1-MOVE-5 a taken name that is a link (also a broken one) is refused: the link is not followed", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.dir("sub");
  w.link(w.p("missing"), "sub/ln");
  const src = w.put("ln", "FILE");
  const before = snapshot(w.base);
  const r = await moveItem({ root: w.root, from: src, toDir: w.p("sub"), remote: false, deps: w.deps });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "ln already exists in sub");
  assert.deepEqual(snapshot(w.base), before);
});

test("AC-D1-MOVE-5 a source outside the root is refused with nothing changed: directly, and through a link in a parent folder", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.dir("sub");
  w.putOut("x.txt", "OUT");
  w.putOut("dir/y.txt", "OUT2");
  w.link(w.o(), "jump");
  const before = snapshot(w.base);
  for (const from of [w.o("x.txt"), w.o("dir"), w.p("jump", "x.txt"), w.p("jump", "dir")]) {
    const r = await moveItem({ root: w.root, from, toDir: w.p("sub"), remote: false, deps: w.deps });
    assert.equal(r.ok, false, from);
    assert.equal(r.reason, "That item is outside the folder shown", from);
    assert.deepEqual(snapshot(w.base), before, from);
  }
});

test("AC-D1-MOVE-5 a source that leaves the root after .. resolves is refused with nothing changed", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.dir("sub");
  w.putOut("x.txt", "OUT");
  w.put("a.txt", "A");
  const before = snapshot(w.base);
  for (const from of [`${w.root}/../outside/x.txt`, `${w.root}/sub/../../outside/x.txt`]) {
    const r = await moveItem({ root: w.root, from, toDir: w.p("sub"), remote: false, deps: w.deps });
    assert.equal(r.ok, false, JSON.stringify(from));
    assert.deepEqual(snapshot(w.base), before, JSON.stringify(from));
  }
});

test("AC-D1-MOVE-5 the Files root itself as the source is refused", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.dir("sub");
  w.put("a.txt", "A");
  const before = snapshot(w.base);
  const r = await moveItem({ root: w.root, from: w.root, toDir: w.p("sub"), remote: false, deps: w.deps });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "That is the folder shown, not an item in it");
  for (const from of [`${w.root}/`, `${w.root}/.`, `${w.root}/sub/..`]) {
    const again = await moveItem({ root: w.root, from, toDir: w.p("sub"), remote: false, deps: w.deps });
    assert.equal(again.ok, false, from);
  }
  assert.deepEqual(snapshot(w.base), before);
});

test("AC-D1-MOVE-5 a target folder outside the root is refused: directly, and through a link; nothing changes", async () => {
  const { moveItem } = await mods();
  const w = world();
  const src = w.put("a.txt", "A");
  w.link(w.o(), "jump");
  w.link(w.base, "up");
  w.putOut("keep.txt", "K");
  const before = snapshot(w.base);
  for (const toDir of [w.o(), w.base, w.p("jump"), w.p("up")]) {
    const r = await moveItem({ root: w.root, from: src, toDir, remote: false, deps: w.deps });
    assert.equal(r.ok, false, toDir);
    assert.equal(r.reason, "That folder is outside the folder shown", toDir);
    assert.deepEqual(snapshot(w.base), before, toDir);
  }
});

test("AC-D1-MOVE-5 a target folder written with .. is refused; a target folder that is gone is reported", async () => {
  const { moveItem } = await mods();
  const w = world();
  const src = w.put("a.txt", "A");
  w.dir("sub");
  const before = snapshot(w.base);
  const dotted = await moveItem({ root: w.root, from: src, toDir: `${w.root}/sub/../../outside`, remote: false, deps: w.deps });
  assert.equal(dotted.ok, false);
  const gone = await moveItem({ root: w.root, from: src, toDir: w.p("not-there"), remote: false, deps: w.deps });
  assert.equal(gone.ok, false);
  assert.equal(gone.reason, "The target folder no longer exists");
  assert.deepEqual(snapshot(w.base), before);
  assert.equal(w.host.exists(w.p("not-there")), false, "no folder is made");
});

test("AC-D1-MOVE-5 a source that is gone is reported", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.dir("sub");
  const r = await moveItem({ root: w.root, from: w.p("gone.txt"), toDir: w.p("sub"), remote: false, deps: w.deps });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "The item no longer exists");
});

test("AC-D1-MOVE-5 moveItem never throws on odd input", async () => {
  const { moveItem } = await mods();
  const w = world();
  for (const args of [{}, { root: w.root }, { root: w.root, from: null, toDir: null }, { root: 5, from: 5, toDir: 5 }, { root: w.root, from: "a\0b", toDir: w.root }]) {
    const r = await moveItem({ remote: false, deps: w.deps, ...args });
    assert.equal(r.ok, false);
  }
});

// Trash acts on the link too (R101: argv ["-s", "-v", abs]; the fake Trash prints where it put the item).
const trashCalls = (w) => w.host.calls.filter(([cmd]) => /(^|\/)trash$/i.test(cmd));
for (const c of LINKS.slice(0, 4)) {
  test(`AC-D1-MOVE-5 Trash of ${c.label} sends the link, not what it points to`, async () => {
    const { trashItem } = await mods();
    const w = world();
    const src = c.make(w);
    const target = readlinkSync(src);
    const inode = w.host.inode(src);
    const others = snapshot(w.base).filter((s) => !s.startsWith("proj/ln|"));
    const r = await trashItem({ root: w.root, abs: src, remote: false, deps: w.deps });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(trashCalls(w), [["/usr/bin/trash", ["-s", "-v", src]]]);
    assert.equal(r.trashed, join(w.host.trashDir, "ln"));
    assert.equal(typeof r.id, "string");
    assert.ok(r.id.startsWith(`${inode}:`));
    assert.equal(w.host.exists(src), false);
    assert.equal(isLink(join(w.host.trashDir, "ln")), true);
    assert.equal(readlinkSync(join(w.host.trashDir, "ln")), target);
    assert.deepEqual(snapshot(w.base).filter((s) => !s.startsWith("proj/ln|") && !s.startsWith("FakeTrash")), others.filter((s) => !s.startsWith("FakeTrash")));
  });
}

test("AC-D1-MOVE-5 Trash refuses a source outside the root, one reached through a link, and the root itself, before any Trash call", async () => {
  const { trashItem } = await mods();
  const w = world();
  w.putOut("x.txt", "OUT");
  w.link(w.o(), "jump");
  const before = snapshot(w.base);
  for (const abs of [w.o("x.txt"), w.p("jump", "x.txt"), w.root, `${w.root}/`, `${w.root}/sub/..`]) {
    const r = await trashItem({ root: w.root, abs, remote: false, deps: w.deps });
    assert.equal(r.ok, false, abs);
  }
  assert.deepEqual(trashCalls(w), []);
  assert.deepEqual(snapshot(w.base), before);
});

test("AC-D1-MOVE-5 the Files root is a subfolder of the host root: a source in the host root beside it is outside", async () => {
  const { moveItem } = await mods();
  const w = world();
  w.dir("sub");
  const beside = w.host.make("beside.txt", "BESIDE");
  const r = await moveItem({ root: w.root, from: beside, toDir: w.p("sub"), remote: false, deps: w.deps });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "That item is outside the folder shown");
  assert.equal(dirname(beside), w.base);
  assert.equal(w.host.text(beside), "BESIDE");
});
