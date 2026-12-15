// AC-D1-MOVE-6 [critical: data]: Duplicate and Paste copy; the source is never changed; a copy name is claimed create-only; a copy that fails
// half way is not reported as done and is never deleted for good. Real temp folders (tests/support/d1-host.js).
// Layout of every test: <host root> = a temp folder; <host root>/proj = the Files root; <host root>/outside = a folder next to it.
// Contract used (plan.md D1.2):
//   files-ops-io.js    copyItem({ root, source, toDir, mode, remote, deps }) -> { ok: true, path, name } | { ok: false, reason }
//                      mode "duplicate" = the first free "<stem> copy<ext>", "<stem> copy 2<ext>"...; mode "keep" = the same name or the taken-name words
//                      source: absolute, may be outside the root (read only); toDir: absolute, inside the root
//   files-ops-model.js planPaste({ sources, rootAbs, dir, names }) -> { ok: true, copies: [{ source, mode }] } | { ok: false, reason }
// Assumption: `names` of planPaste is an array of name strings; dir is relative to the Files root ("" = the root).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { d1Host, cleanup, tempRoot } from "./support/d1-host.js";
import { installD1, load } from "./support/d1-kit.js";

after(cleanup);

async function mods() {
  await installD1();
  const io = await load("mods/sh-files/files-ops-io.js");
  const model = await load("mods/sh-files/files-ops-model.js");
  assert.equal(typeof io.copyItem, "function", "copyItem is exported");
  assert.equal(typeof model.planPaste, "function", "planPaste is exported");
  return { ...io, ...model };
}

function world(options = {}) {
  const base = tempRoot();
  const root = join(base, "proj");
  mkdirSync(root);
  mkdirSync(join(base, "outside"));
  const host = d1Host({ root: base, ...options });
  return {
    base, root, host,
    deps: { exec: host.exec },
    p: (...a) => join(root, ...a),
    o: (...a) => join(base, "outside", ...a),
    put: (rel, text = "x") => host.make(join("proj", rel), text),
    dir: (rel) => host.makeDir(join("proj", rel)),
    putOut: (rel, text = "x") => host.make(join("outside", rel), text),
    link: (target, rel) => { symlinkSync(target, join(root, rel)); return join(root, rel); },
  };
}

// Every item below `dir`: path, kind, device:inode, bytes (files) or link target (links).
function snapshot(dir, { inodes = true } = {}) {
  const out = [];
  const walk = (abs) => {
    for (const name of readdirSync(abs).sort()) {
      const p = join(abs, name);
      const s = lstatSync(p);
      const rel = relative(dir, p);
      const id = inodes ? `${s.dev}:${s.ino}` : "";
      if (s.isSymbolicLink()) { out.push(`${rel}|link|${id}|${readlinkSync(p)}`); } else if (s.isDirectory()) { out.push(`${rel}|dir|${id}`); walk(p); } else out.push(`${rel}|file|${id}|${readFileSync(p).toString("hex")}`);
    }
  };
  walk(dir);
  return out;
}

const isLink = (p) => { try { return lstatSync(p).isSymbolicLink(); } catch { return false; } };
const text = (cmd, args) => [cmd, ...args].join(" ");
// The first host call that creates something: a folder, a link, a copy or a no-clobber create.
const WRITER = /(^|[\s/;&|(])(cp|mkdir|ln|touch)\s|set\s+-\w*C|noclobber|>\|/;
function raceBeforeWrite(w, make) {
  let fired = false;
  w.host.before((cmd, args) => WRITER.test(text(cmd, args)), () => { fired = true; make(); });
  return () => fired;
}
const dup = (w, io, source, toDir = dirOf(source)) => io.copyItem({ root: w.root, source, toDir, mode: "duplicate", remote: false, deps: w.deps });
const keep = (w, io, source, toDir) => io.copyItem({ root: w.root, source, toDir, mode: "keep", remote: false, deps: w.deps });
const dirOf = (abs) => abs.slice(0, abs.lastIndexOf("/"));

// ---------------------------------------------------------------- Duplicate: the names
test("AC-D1-MOVE-6 Duplicate of a file makes 'a copy.txt', then 'a copy 2.txt', then 'a copy 3.txt', each with the same bytes", async () => {
  const io = await mods();
  const w = world();
  const src = w.put("a.txt", "BYTES");
  const inode = w.host.inode(src);
  for (const name of ["a copy.txt", "a copy 2.txt", "a copy 3.txt"]) {
    const r = await dup(w, io, src);
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.equal(r.name, name);
    assert.equal(r.path, w.p(name));
    assert.equal(w.host.text(r.path), "BYTES");
    assert.notEqual(w.host.inode(r.path), inode, "a copy, not the same item");
  }
  assert.equal(w.host.text(src), "BYTES");
  assert.equal(w.host.inode(src), inode);
  assert.deepEqual(readdirSync(w.root).sort(), ["a copy 2.txt", "a copy 3.txt", "a copy.txt", "a.txt"]);
});

const NAMES = [
  { label: "a.tar.gz keeps the last extension only", src: "a.tar.gz", first: "a.tar copy.gz", second: "a.tar copy 2.gz" },
  { label: "a file with no extension", src: "Makefile", first: "Makefile copy", second: "Makefile copy 2" },
  { label: "a dotfile is all stem", src: ".env", first: ".env copy", second: ".env copy 2" },
  { label: "a name with spaces", src: "my file.txt", first: "my file copy.txt", second: "my file copy 2.txt" },
  { label: "quotes", src: "it's \"q\".txt", first: "it's \"q\" copy.txt", second: "it's \"q\" copy 2.txt" },
  { label: "$(x) is only text", src: "$(touch PWNED).txt", first: "$(touch PWNED) copy.txt", second: "$(touch PWNED) copy 2.txt" },
  { label: "a leading dash", src: "-dash.txt", first: "-dash copy.txt", second: "-dash copy 2.txt" },
  { label: "a newline", src: "line\nbreak.txt", first: "line\nbreak copy.txt", second: "line\nbreak copy 2.txt" },
  { label: "an emoji", src: "emoji \u{1F600}.txt", first: "emoji \u{1F600} copy.txt", second: "emoji \u{1F600} copy 2.txt" },
  { label: "n with a tilde, NFC", src: "ñ.txt", first: "ñ copy.txt", second: "ñ copy 2.txt" },
  { label: "n with a tilde, NFD", src: "ñ.txt", first: "ñ copy.txt", second: "ñ copy 2.txt" },
  { label: "glob characters", src: "star*[ab].txt", first: "star*[ab] copy.txt", second: "star*[ab] copy 2.txt" },
];
for (const c of NAMES) {
  test(`AC-D1-MOVE-6 Duplicate names the copy of ${c.label}: ${JSON.stringify(c.first)}, then ${JSON.stringify(c.second)}; no command in a name runs`, async () => {
    const io = await mods();
    const w = world();
    const src = w.put(c.src, "BYTES");
    const first = await dup(w, io, src);
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(first.name.normalize("NFC"), c.first.normalize("NFC"));
    const second = await dup(w, io, src);
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(second.name.normalize("NFC"), c.second.normalize("NFC"));
    assert.equal(readFileSync(first.path, "utf8"), "BYTES");
    assert.equal(readFileSync(second.path, "utf8"), "BYTES");
    assert.equal(readdirSync(w.root).length, 3, "the source and two copies, nothing else");
    assert.equal(readdirSync(w.base).sort().join(","), "outside,proj");
  });
}

test("AC-D1-MOVE-6 Duplicate of a folder (also one with a dot in its name) is all stem: 'src copy', 'v1.2 copy'", async () => {
  const io = await mods();
  const w = world();
  w.put("src/a.txt", "A");
  w.put("v1.2/b.txt", "B");
  const one = await dup(w, io, w.p("src"));
  const two = await dup(w, io, w.p("v1.2"));
  assert.equal(one.name, "src copy");
  assert.equal(two.name, "v1.2 copy");
  const again = await dup(w, io, w.p("v1.2"));
  assert.equal(again.name, "v1.2 copy 2");
});

test("AC-D1-MOVE-6 Duplicate takes the first FREE name: a gap is used, and a letter-case difference counts as taken", async () => {
  const io = await mods();
  const gap = world();
  const src = gap.put("a.txt", "S");
  gap.put("a copy 2.txt", "TWO");
  const first = await dup(gap, io, src);
  assert.equal(first.name, "a copy.txt");
  assert.equal(gap.host.text(gap.p("a copy 2.txt")), "TWO");

  const cased = world();
  const src2 = cased.put("a.txt", "S");
  cased.put("A COPY.TXT", "UPPER");
  const r = await dup(cased, io, src2);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.name, "a copy 2.txt");
  assert.equal(cased.host.text(cased.p("A COPY.TXT")), "UPPER");
});

test("AC-D1-MOVE-6 Duplicate of a folder copies everything below it, dotfiles and empty folders too, and keeps the file mode", async () => {
  const io = await mods();
  const w = world();
  w.put("src/a.txt", "A");
  w.put("src/.hidden", "H");
  w.put("src/deep/er/b.txt", "B");
  w.dir("src/empty");
  const exe = w.put("src/run.sh", "#!/bin/sh\n");
  chmodSync(exe, 0o755);
  const before = snapshot(w.p("src"));
  const r = await dup(w, io, w.p("src"));
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(snapshot(w.p("src"), { inodes: false }), snapshot(r.path, { inodes: false }));
  assert.equal(statSync(join(r.path, "run.sh")).mode & 0o777, 0o755);
  assert.deepEqual(snapshot(w.p("src")), before, "the source did not change");
});

// ---------------------------------------------------------------- Paste: names, sources outside the root
test("AC-D1-MOVE-6 Paste keeps the name: a copy from another folder, and from outside the root (read only)", async () => {
  const io = await mods();
  const w = world();
  w.put("x/a.txt", "FROM-X");
  w.putOut("far.txt", "FAR");
  w.putOut("fardir/in.txt", "FARIN");
  w.dir("sub");
  const outsideBefore = snapshot(w.o());
  const one = await keep(w, io, w.p("x", "a.txt"), w.p("sub"));
  const two = await keep(w, io, w.o("far.txt"), w.p("sub"));
  const three = await keep(w, io, w.o("fardir"), w.p("sub"));
  for (const r of [one, two, three]) assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(one.path, w.p("sub", "a.txt"));
  assert.equal(two.name, "far.txt");
  assert.equal(w.host.text(w.p("sub", "far.txt")), "FAR");
  assert.equal(w.host.text(w.p("sub", "fardir", "in.txt")), "FARIN");
  assert.deepEqual(snapshot(w.o()), outsideBefore, "the source outside the root did not change");
  assert.equal(w.host.text(w.p("x", "a.txt")), "FROM-X");
});

test("AC-D1-MOVE-6 Paste into the root keeps the name too ('the folder root')", async () => {
  const io = await mods();
  const w = world();
  w.putOut("far.txt", "FAR");
  const r = await keep(w, io, w.o("far.txt"), w.root);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.path, w.p("far.txt"));
});

test("AC-D1-MOVE-6 Paste with a taken name is refused in words; the existing item and the source stay (file, folder, other letter case)", async () => {
  const io = await mods();
  const cases = [
    { label: "file", existing: (w) => w.put("sub/a.txt", "OLD"), src: (w) => w.putOut("a.txt", "NEW"), name: "a.txt" },
    { label: "folder over folder", existing: (w) => w.put("sub/d/o.txt", "o"), src: (w) => { w.putOut("d/n.txt", "n"); return w.o("d"); }, name: "d" },
    { label: "letter case", existing: (w) => w.put("sub/A.TXT", "OLD"), src: (w) => w.putOut("a.txt", "NEW"), name: "a.txt" },
    { label: "a link", existing: (w) => { w.link(w.p("nothing"), "sub/a.txt"); }, src: (w) => w.putOut("a.txt", "NEW"), name: "a.txt" },
  ];
  for (const c of cases) {
    const w = world();
    w.dir("sub");
    c.existing(w);
    const src = c.src(w);
    const before = snapshot(w.base);
    const r = await keep(w, io, src, w.p("sub"));
    assert.equal(r.ok, false, c.label);
    assert.equal(r.reason, `${c.name} already exists in sub`, c.label);
    assert.deepEqual(snapshot(w.base), before, c.label);
  }
  const w = world();
  w.put("a.txt", "OLD");
  const out = w.putOut("a.txt", "NEW");
  const r = await keep(w, io, out, w.root);
  assert.equal(r.ok, false);
  assert.equal(r.reason, "a.txt already exists in the folder root");
});

test("AC-D1-MOVE-6 a copy target created between the check and the claim is never replaced (Paste: refused)", async () => {
  const io = await mods();
  for (const [label, make] of [
    ["a file", (w) => w.put("sub/a.txt", "RACER")],
    ["a folder with a file", (w) => w.put("sub/a.txt/racer.txt", "RACER")],
    ["a broken link", (w) => w.link(w.p("nothing"), "sub/a.txt")],
  ]) {
    const w = world();
    w.dir("sub");
    const src = w.putOut("a.txt", "SOURCE");
    let after;
    const fired = raceBeforeWrite(w, () => { make(w); after = snapshot(w.base); });
    const r = await keep(w, io, src, w.p("sub"));
    assert.equal(fired(), true, `${label}: the race hook ran`);
    assert.equal(r.ok, false, `${label}: ${JSON.stringify(r)}`);
    assert.match(r.reason, /already exists/);
    assert.deepEqual(snapshot(w.base), after, label);
  }
});

test("AC-D1-MOVE-6 a folder pasted onto a folder that appears at the last moment is not merged and not nested", async () => {
  const io = await mods();
  const w = world();
  w.dir("sub");
  w.putOut("d/n.txt", "n");
  let after;
  raceBeforeWrite(w, () => { w.put("sub/d/o.txt", "o"); after = snapshot(w.base); });
  const r = await keep(w, io, w.o("d"), w.p("sub"));
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.deepEqual(snapshot(w.base), after);
  assert.equal(w.host.exists(w.p("sub", "d", "d")), false);
});

test("AC-D1-MOVE-6 Duplicate: a copy name taken at the last moment is not replaced (the copy is refused or goes to the next free name)", async () => {
  const io = await mods();
  for (const [label, make] of [
    ["a file", (w) => w.put("a copy.txt", "RACER")],
    ["a folder with a file", (w) => w.put("a copy.txt/racer.txt", "RACER")],
    ["a broken link", (w) => w.link(w.p("nothing"), "a copy.txt")],
  ]) {
    const w = world();
    const src = w.put("a.txt", "SOURCE");
    let raced;
    const fired = raceBeforeWrite(w, () => { make(w); raced = snapshot(w.base).filter((s) => s.startsWith("proj/a copy.txt")); });
    const r = await dup(w, io, src);
    assert.equal(fired(), true, `${label}: the race hook ran`);
    assert.deepEqual(snapshot(w.base).filter((s) => s.startsWith("proj/a copy.txt")), raced, `${label}: the racer is as it was`);
    assert.equal(w.host.text(src), "SOURCE");
    if (r.ok) {
      assert.notEqual(r.name, "a copy.txt");
      assert.equal(w.host.text(r.path), "SOURCE");
    } else {
      assert.equal(typeof r.reason, "string");
    }
  }
});

test("AC-D1-MOVE-6 the source is never changed by Duplicate or Paste: inode, bytes and names stay", async () => {
  const io = await mods();
  const w = world();
  w.put("src/a.txt", "A");
  w.put("src/b/c.txt", "C");
  w.dir("sub");
  const before = snapshot(w.p("src"));
  await dup(w, io, w.p("src"));
  await keep(w, io, w.p("src"), w.p("sub"));
  assert.deepEqual(snapshot(w.p("src")), before);
});

// ---------------------------------------------------------------- planPaste
test("AC-D1-MOVE-6 planPaste: a source already in the target folder is a Duplicate; another source keeps its name", async () => {
  const { planPaste } = await mods();
  const root = "/work/proj";
  const inSub = planPaste({ sources: [`${root}/sub/a.txt`], rootAbs: root, dir: "sub", names: ["a.txt"] });
  assert.equal(inSub.ok, true);
  assert.deepEqual(inSub.copies, [{ source: `${root}/sub/a.txt`, mode: "duplicate" }]);
  const atRoot = planPaste({ sources: [`${root}/a.txt`], rootAbs: root, dir: "", names: ["a.txt"] });
  assert.deepEqual(atRoot.copies, [{ source: `${root}/a.txt`, mode: "duplicate" }]);
  const other = planPaste({ sources: [`${root}/x/b.txt`, "/elsewhere/c.txt"], rootAbs: root, dir: "sub", names: ["a.txt"] });
  assert.equal(other.ok, true);
  assert.deepEqual(other.copies, [{ source: `${root}/x/b.txt`, mode: "keep" }, { source: "/elsewhere/c.txt", mode: "keep" }]);
});

test("AC-D1-MOVE-6 planPaste: a Duplicate is not refused for the copy names that already exist", async () => {
  const { planPaste } = await mods();
  const plan = planPaste({ sources: ["/work/proj/sub/a.txt"], rootAbs: "/work/proj", dir: "sub", names: ["a.txt", "a copy.txt", "a copy 2.txt"] });
  assert.equal(plan.ok, true);
  assert.equal(plan.copies[0].mode, "duplicate");
});

test("AC-D1-MOVE-6 planPaste: a taken name is refused as in a move (also letter case, NFC against NFD), a batch with one such name pastes nothing", async () => {
  const { planPaste } = await mods();
  const root = "/work/proj";
  for (const names of [["b.txt"], ["B.TXT"]]) {
    const plan = planPaste({ sources: [`${root}/x/a.txt`, `${root}/x/b.txt`], rootAbs: root, dir: "sub", names });
    assert.equal(plan.ok, false);
    assert.equal(plan.reason, "b.txt already exists in sub");
    assert.equal(plan.copies, undefined);
  }
  const rootPlan = planPaste({ sources: ["/elsewhere/a.txt"], rootAbs: root, dir: "", names: ["a.txt"] });
  assert.equal(rootPlan.reason, "a.txt already exists in the folder root");
  const nfd = planPaste({ sources: ["/elsewhere/ñ.txt"], rootAbs: root, dir: "sub", names: ["ñ.txt"] });
  assert.equal(nfd.ok, false);
  assert.equal(nfd.reason.normalize("NFC"), "ñ.txt already exists in sub");
});

test("AC-D1-MOVE-6 planPaste: two sources with one name are refused", async () => {
  const { planPaste } = await mods();
  const plan = planPaste({ sources: ["/work/proj/x/a.txt", "/elsewhere/a.txt"], rootAbs: "/work/proj", dir: "sub", names: [] });
  assert.equal(plan.ok, false);
  assert.equal(plan.reason, "Two items are named a.txt");
});

test("AC-D1-MOVE-6 planPaste: no source is 'No files on the clipboard'", async () => {
  const { planPaste } = await mods();
  const plan = planPaste({ sources: [], rootAbs: "/work/proj", dir: "", names: [] });
  assert.equal(plan.ok, false);
  assert.equal(plan.reason, "No files on the clipboard");
});

// ---------------------------------------------------------------- links (MOVE-5 for copies)
test("AC-D1-MOVE-5 Duplicate and Paste of a link make a link with the same target; a broken link works the same; the target is not copied", async () => {
  const io = await mods();
  const cases = [
    { label: "a link to a file", make: (w) => { w.put("target.txt", "T"); return w.link(w.p("target.txt"), "ln"); } },
    { label: "a relative link", make: (w) => { w.put("target.txt", "T"); return w.link("target.txt", "ln"); } },
    { label: "a broken link", make: (w) => w.link(w.p("missing"), "ln") },
    { label: "a link to a folder", make: (w) => { w.put("tdir/in.txt", "IN"); return w.link(w.p("tdir"), "ln"); } },
    { label: "a link to a file outside the root", make: (w) => { w.putOut("far.txt", "FAR"); return w.link(w.o("far.txt"), "ln"); } },
  ];
  for (const c of cases) {
    const w = world();
    w.dir("sub");
    const src = c.make(w);
    const target = readlinkSync(src);
    const before = snapshot(w.base);
    const d = await dup(w, io, src);
    assert.equal(d.ok, true, `${c.label}: ${JSON.stringify(d)}`);
    assert.equal(d.name, "ln copy");
    assert.equal(isLink(d.path), true, `${c.label}: the duplicate is a link`);
    assert.equal(readlinkSync(d.path), target);
    const p = await keep(w, io, src, w.p("sub"));
    assert.equal(p.ok, true, `${c.label}: ${JSON.stringify(p)}`);
    assert.equal(isLink(p.path), true, `${c.label}: the paste is a link`);
    assert.equal(readlinkSync(p.path), target);
    const after = snapshot(w.base).filter((s) => !s.startsWith("proj/ln copy|") && !s.startsWith("proj/sub/ln|"));
    assert.deepEqual(after, before, `${c.label}: nothing else changed`);
  }
});

test("AC-D1-MOVE-5 links inside a copied folder stay links (relative, absolute, to outside, broken, to a folder)", async () => {
  const io = await mods();
  const w = world();
  w.put("src/real.txt", "REAL");
  w.putOut("far.txt", "FAR");
  w.putOut("fardir/in.txt", "FARIN");
  symlinkSync("real.txt", w.p("src", "rel"));
  symlinkSync(w.o("far.txt"), w.p("src", "far"));
  symlinkSync(w.o("fardir"), w.p("src", "fardir"));
  symlinkSync("missing", w.p("src", "broken"));
  symlinkSync("..", w.p("src", "up"));
  const outsideBefore = snapshot(w.o());
  const srcBefore = snapshot(w.p("src"));
  const d = await dup(w, io, w.p("src"));
  assert.equal(d.ok, true, JSON.stringify(d));
  for (const name of ["rel", "far", "fardir", "broken", "up"]) {
    assert.equal(isLink(join(d.path, name)), true, `${name} is still a link in the copy`);
    assert.equal(readlinkSync(join(d.path, name)), readlinkSync(w.p("src", name)), name);
  }
  assert.equal(readFileSync(join(d.path, "real.txt"), "utf8"), "REAL");
  assert.deepEqual(snapshot(w.o()), outsideBefore, "what the links point to is untouched");
  assert.deepEqual(snapshot(w.p("src")), srcBefore);
  const sub = w.dir("sub");
  const p = await keep(w, io, w.p("src"), sub);
  assert.equal(p.ok, true, JSON.stringify(p));
  for (const name of ["rel", "far", "fardir", "broken", "up"]) assert.equal(isLink(join(p.path, name)), true, `${name} (paste)`);
});

// ---------------------------------------------------------------- where a copy may go
test("AC-D1-MOVE-6 a copy target folder outside the root is refused (directly, through a link, with ..); nothing is made", async () => {
  const io = await mods();
  const w = world();
  const src = w.put("a.txt", "A");
  w.link(w.o(), "jump");
  const before = snapshot(w.base);
  for (const toDir of [w.o(), w.base, w.p("jump"), `${w.root}/../outside`]) {
    for (const mode of ["keep", "duplicate"]) {
      const r = await io.copyItem({ root: w.root, source: src, toDir, mode, remote: false, deps: w.deps });
      assert.equal(r.ok, false, `${toDir} ${mode}`);
      assert.deepEqual(snapshot(w.base), before, `${toDir} ${mode}`);
    }
  }
});

test("AC-D1-MOVE-6 a copy target folder that is gone is reported and no folder is made", async () => {
  const io = await mods();
  const w = world();
  const src = w.put("a.txt", "A");
  const r = await keep(w, io, src, w.p("not-there"));
  assert.equal(r.ok, false);
  assert.equal(r.reason, "The target folder no longer exists");
  assert.equal(w.host.exists(w.p("not-there")), false);
});

test("AC-D1-MOVE-6 a source that is gone is reported", async () => {
  const io = await mods();
  const w = world();
  w.dir("sub");
  const r = await keep(w, io, w.p("gone.txt"), w.p("sub"));
  assert.equal(r.ok, false);
  assert.equal(typeof r.reason, "string");
  assert.deepEqual(readdirSync(w.p("sub")), []);
});

test("AC-D1-MOVE-6 copyItem never throws on odd input", async () => {
  const io = await mods();
  const w = world();
  for (const args of [{}, { root: w.root }, { root: w.root, source: null, toDir: null }, { root: 5, source: 5, toDir: 5, mode: 5 }, { root: w.root, source: "a\0b", toDir: w.root, mode: "keep" }]) {
    const r = await io.copyItem({ remote: false, deps: w.deps, ...args });
    assert.equal(r.ok, false);
  }
});

// ---------------------------------------------------------------- a copy that fails half way
// A real failing cp: a file inside the source that cannot be read (mode 000). The other files are copied; cp exits with an error.
function lockedSource(w, kind) {
  if (kind === "folder") {
    w.put("src/ok.txt", "OK");
    const locked = w.put("src/locked.txt", "SECRET");
    chmodSync(locked, 0o000);
    return { source: w.p("src"), locked, undo: () => chmodSync(locked, 0o644), name: "src" };
  }
  const locked = w.put("locked.txt", "SECRET");
  chmodSync(locked, 0o000);
  return { source: locked, locked, undo: () => chmodSync(locked, 0o644), name: "locked.txt" };
}
const trashCalls = (w) => w.host.calls.filter(([cmd]) => /(^|\/)trash$/i.test(cmd));

for (const kind of ["file", "folder"]) {
  test(`AC-D1-MOVE-6 a copy of a ${kind} that fails half way is not reported as done; the words name it; it goes to the Trash`, async () => {
    const io = await mods();
    const w = world();
    const l = lockedSource(w, kind);
    let r;
    try {
      r = await dup(w, io, l.source);
    } finally { l.undo(); }
    assert.equal(r.ok, false, JSON.stringify(r));
    const copyName = kind === "folder" ? "src copy" : "locked copy.txt";
    assert.equal(r.reason, `The copy of ${l.name} is not complete and went to the Trash`);
    assert.equal(w.host.exists(w.p(copyName)), false, "the incomplete copy is no longer in the folder");
    assert.equal(readdirSync(w.host.trashDir).length, 1, "it is in the (fake) Trash, not deleted");
    const calls = trashCalls(w);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1][0], "-s");
    assert.equal(calls[0][1].at(-1), w.p(copyName));
  });

  test(`AC-D1-MOVE-6 a copy of a ${kind} that fails half way stays, named, when the Trash fails`, async () => {
    const io = await mods();
    const w = world({ trash: "fail" });
    const l = lockedSource(w, kind);
    let r;
    try {
      r = await dup(w, io, l.source);
    } finally { l.undo(); }
    assert.equal(r.ok, false, JSON.stringify(r));
    const copyName = kind === "folder" ? "src copy" : "locked copy.txt";
    assert.equal(r.reason, `The copy of ${l.name} is not complete and was left as ${copyName}`);
    assert.equal(w.host.exists(w.p(copyName)), true, "the incomplete copy stays: it is never deleted");
    assert.equal(w.host.exists(w.host.trashDir) ? readdirSync(w.host.trashDir).length : 0, 0);
  });

  test(`AC-D1-MOVE-6 a Trash that says yes and leaves the incomplete ${kind} is not believed: the words say it stayed`, async () => {
    const io = await mods();
    const w = world({ trash: "stuck" });
    const l = lockedSource(w, kind);
    let r;
    try {
      r = await dup(w, io, l.source);
    } finally { l.undo(); }
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.match(r.reason, /is not complete and was left as /);
    assert.doesNotMatch(r.reason, /went to the Trash/);
    assert.equal(w.host.exists(w.p(kind === "folder" ? "src copy" : "locked copy.txt")), true);
  });
}

const CP = /(^|[\s/;&|(])cp\s/;

for (const kind of ["file", "folder"]) {
  test(`AC-D1-MOVE-6 a full disk (cp exits 1 with 'No space left on device', the target half written) for a ${kind}: incomplete, the source is untouched, nothing is deleted for good`, async () => {
    const io = await mods();
    const w = world();
    let src;
    if (kind === "folder") { w.put("src/a.txt", "AAAA"); src = w.p("src"); } else src = w.put("big.txt", "AAAAAAAA");
    const copyName = kind === "folder" ? "src copy" : "big copy.txt";
    const srcName = kind === "folder" ? "src" : "big.txt";
    const before = snapshot(w.base);
    w.host.after((cmd, args) => CP.test(text(cmd, args)), (_call, result) => {
      writeFileSync(kind === "folder" ? w.p(copyName, "a.txt") : w.p(copyName), "AA");
      result.code = 1;
      result.stderr = "cp: No space left on device";
    });
    const r = await dup(w, io, src);
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.match(r.reason, new RegExp(`^The copy of ${srcName.replace(/\./g, "\\.")} is not complete and (went to the Trash|was left as ${copyName.replace(/\./g, "\\.")})$`));
    const inFolder = w.host.exists(w.p(copyName));
    const inTrash = w.host.exists(w.host.trashDir) && readdirSync(w.host.trashDir).length === 1;
    assert.equal(inFolder !== inTrash, true, "the half-written copy is in exactly one of the folder and the Trash");
    const after = snapshot(w.base).filter((s) => !s.startsWith(`proj/${copyName}`) && !s.startsWith("FakeTrash"));
    assert.deepEqual(after, before.filter((s) => !s.startsWith(`proj/${copyName}`) && !s.startsWith("FakeTrash")));
    if (kind === "file") assert.equal(w.host.text(src), "AAAAAAAA");
  });
}

test("AC-D1-MOVE-6 a copy whose cp is stopped by the exec timeout (the call rejects) is incomplete, named, and does not throw; the timeout is 600000", async () => {
  const io = await mods();
  const w = world();
  w.put("src/a.txt", "A");
  w.host.after((cmd, args) => CP.test(text(cmd, args)), () => { throw new Error("cp took longer than 600 s and was stopped"); });
  const r = await dup(w, io, w.p("src"));
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.match(r.reason, /^The copy of src is not complete and (went to the Trash|was left as src copy)$/);
  const inFolder = w.host.exists(w.p("src copy"));
  const inTrash = w.host.exists(w.host.trashDir) && readdirSync(w.host.trashDir).length === 1;
  assert.equal(inFolder !== inTrash, true, "kept in exactly one place, never deleted");
  assert.equal(w.host.text(w.p("src", "a.txt")), "A");
  const cpAt = w.host.calls.findIndex(([cmd, args]) => CP.test(text(cmd, args)));
  assert.ok(cpAt >= 0, "a cp call was made");
  assert.equal(w.host.execOptions[cpAt]?.timeout, 600000);
});

test("AC-D1-MOVE-6 a known taken name (also in another letter case) runs no copy, claim or create call", async () => {
  const io = await mods();
  for (const taken of ["a.txt", "A.TXT"]) {
    const w = world();
    w.dir("sub");
    w.put(`sub/${taken}`, "OLD");
    const src = w.put("a.txt", "NEW");
    const r = await keep(w, io, src, w.p("sub"));
    assert.equal(r.ok, false, taken);
    assert.deepEqual(w.host.calls.filter(([cmd, args]) => WRITER.test(text(cmd, args))), [], taken);
  }
});

for (const mode of ["keep", "duplicate"]) {
  test(`AC-D1-MOVE-6 the copy of a LINK never replaces what appears at the last moment (${mode})`, async () => {
    const io = await mods();
    const w = world();
    w.dir("sub");
    w.put("t.txt", "T");
    symlinkSync("t.txt", w.p("ln"));
    const dir = mode === "keep" ? w.p("sub") : w.root;
    const target = join(dir, mode === "keep" ? "ln" : "ln copy");
    const fired = raceBeforeWrite(w, () => { w.host.make(relative(w.base, target), "RACER"); });
    const r = await io.copyItem({ root: w.root, source: w.p("ln"), toDir: dir, mode, remote: false, deps: w.deps });
    assert.equal(fired(), true, "the race hook ran");
    assert.equal(lstatSync(target).isFile(), true, "what appeared is still a file, not a link");
    assert.equal(readFileSync(target, "utf8"), "RACER");
    if (mode === "keep") assert.equal(r.ok, false);
  });
}

test("AC-D1-MOVE-6 Duplicate of one file keeps its mode and its modification time; of a folder, the time of the folder", async () => {
  const io = await mods();
  const w = world();
  const s = w.put("run.sh", "x");
  chmodSync(s, 0o755);
  utimesSync(s, 1600000000, 1600000000);
  const dir = w.dir("src");
  w.put("src/in.txt", "i");
  utimesSync(join(dir, "in.txt"), 1500000000, 1500000000);
  utimesSync(dir, 1500000000, 1500000000);
  const r = await dup(w, io, s);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(statSync(r.path).mode & 0o777, 0o755);
  assert.equal(Math.round(statSync(r.path).mtimeMs / 1000), 1600000000);
  const d = await dup(w, io, dir);
  assert.equal(d.ok, true, JSON.stringify(d));
  assert.equal(Math.round(statSync(d.path).mtimeMs / 1000), 1500000000);
  assert.equal(Math.round(statSync(join(d.path, "in.txt")).mtimeMs / 1000), 1500000000);
});

test("AC-D1-MOVE-6 no call that makes a folder uses mkdir -p", async () => {
  const io = await mods();
  const w = world();
  w.put("src/a.txt", "A");
  w.dir("sub");
  await dup(w, io, w.p("src"));
  await keep(w, io, w.p("src"), w.p("sub"));
  assert.ok(w.host.calls.some(([cmd, args]) => /mkdir\s/.test(text(cmd, args))), "a mkdir call was made");
  for (const [cmd, args] of w.host.calls) assert.doesNotMatch(text(cmd, args), /mkdir\s+-\w*p\b/);
});

test("AC-D1-MOVE-6 a Paste whose copy fails half way is reported the same way, and the source outside the root is not changed", async () => {
  const io = await mods();
  const w = world();
  w.dir("sub");
  const locked = w.putOut("locked.txt", "SECRET");
  chmodSync(locked, 0o000);
  let r;
  try {
    r = await keep(w, io, locked, w.p("sub"));
  } finally { chmodSync(locked, 0o644); }
  assert.equal(r.ok, false, JSON.stringify(r));
  assert.match(r.reason, /^The copy of locked\.txt is not complete and (went to the Trash|was left as locked\.txt)$/);
  assert.equal(w.host.text(locked), "SECRET");
  const inFolder = w.host.exists(w.p("sub", "locked.txt"));
  const inTrash = w.host.exists(w.host.trashDir) && readdirSync(w.host.trashDir).length === 1;
  assert.equal(inFolder !== inTrash, true, "the incomplete copy is in exactly one of the folder and the Trash");
});

test("AC-D1-MOVE-6 a failing copy leaves the source as it was (names, bytes, inodes)", async () => {
  const io = await mods();
  const w = world();
  const l = lockedSource(w, "folder");
  let r;
  chmodSync(l.locked, 0o644);
  const before = snapshot(w.p("src"));
  chmodSync(l.locked, 0o000);
  try {
    r = await dup(w, io, l.source);
  } finally { l.undo(); }
  assert.equal(r.ok, false);
  assert.deepEqual(snapshot(w.p("src")), before);
});
