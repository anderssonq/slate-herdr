// D2c, pictures: the pure model (AC-D2-IMG-1) and the io on real files and real repos (AC-D2-IMG-1, AC-D2-IMG-2, AC-D2-IMG-3, R156).
// mods/sh-changes/changes-image-model.js and mods/sh-changes/changes-image-io.js; the shapes are fixed in the header of tests/support/d2c-kit.js.
// The io tests run real git and /usr/bin/sips through tests/support/repo-kit.js with a real temp folder given as TMPDIR and a scratch app home.
// The expected bytes of every side come from git and the files themselves (the oracle `expected`), never from the code under test.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  makeRepo, scratchDir, put, commitAll, png, gif, webp, jpeg, indexBlob, headBlob, blobId, world, everyFile, sleep, base,
} from "./support/d2c-kit.js";
import { cleanTemps } from "./support/repo-kit.js";
import { wrapIo } from "./support/repo-kit.js";
import { readChanges } from "../mods/sh-changes/changes-read.js";

after(cleanTemps);
const model = await import("../mods/sh-changes/changes-image-model.js");
const io = await import("../mods/sh-changes/changes-image-io.js");

const CANNOT = "Cannot show this picture", LARGE = "Too large to show";

// ============================== the model ==============================

test("AC-D2-IMG-1 isPicture: png, jpg, jpeg, gif and webp by the last extension, any case; svg and the rest are text", () => {
  for (const name of ["a.png", "A.PNG", "dir/b.jpg", "c.JPEG", "d.Gif", "e.WebP", "x y.png", "q\"uote'.png", "-lead.png", "a.b.c.png", "ü.png", "new\nline.png"]) assert.equal(model.isPicture(name), true, name);
  for (const name of ["a.svg", "a.png.txt", "png", "a.png/", "a.pn", "a.jpg.bak", "dir.png/file.txt", "a.pngx", "a.ico", "a.bmp", "", "a.", "README"]) assert.equal(model.isPicture(name), false, JSON.stringify(name));
  for (const junk of [null, undefined, 3, {}]) assert.equal(model.isPicture(junk), false);
});

const row = (over) => ({ path: "p.png", from: null, xy: " M", section: "not-staged", ...over });
const sidesOf = (r) => model.imageSides(r).map((s) => [s.label, s.from, s.path]);

test("AC-D2-IMG-1 imageSides: not staged = index against work tree; staged = HEAD against index; untracked and added = New; deleted = Deleted", () => {
  assert.deepEqual(sidesOf(row({ xy: " M" })), [["Before", "index", "p.png"], ["After", "work", "p.png"]]);
  assert.deepEqual(sidesOf(row({ xy: "MM", section: "not-staged" })), [["Before", "index", "p.png"], ["After", "work", "p.png"]]);
  assert.deepEqual(sidesOf(row({ xy: "M ", section: "staged" })), [["Before", "head", "p.png"], ["After", "index", "p.png"]]);
  assert.deepEqual(sidesOf(row({ xy: "MM", section: "staged" })), [["Before", "head", "p.png"], ["After", "index", "p.png"]]);
  assert.deepEqual(sidesOf(row({ xy: "??" })), [["New", "work", "p.png"]]);
  assert.deepEqual(sidesOf(row({ xy: "A ", section: "staged" })), [["New", "index", "p.png"]]);
  assert.deepEqual(sidesOf(row({ xy: "AM", section: "not-staged" })), [["Before", "index", "p.png"], ["After", "work", "p.png"]]);
  assert.deepEqual(sidesOf(row({ xy: " D" })), [["Deleted", "index", "p.png"]]);
  assert.deepEqual(sidesOf(row({ xy: "D ", section: "staged" })), [["Deleted", "head", "p.png"]]);
  assert.deepEqual(sidesOf(row({ xy: "R ", section: "staged", from: "old.png", path: "p.png" })), [["Before", "head", "old.png"], ["After", "index", "p.png"]]);
  assert.deepEqual(sidesOf(row({ xy: "RM", section: "staged", from: "old.png", path: "p.png" })), [["Before", "head", "old.png"], ["After", "index", "p.png"]]);
  assert.deepEqual(sidesOf(row({ xy: "RM", section: "not-staged", from: "old.png", path: "p.png" })), [["Before", "index", "p.png"], ["After", "work", "p.png"]]);
});

test("AC-D2-IMG-1 imageSides gives nothing for a name that is no picture, for a conflict, and for junk", () => {
  assert.deepEqual(model.imageSides(row({ path: "p.txt" })), []);
  assert.deepEqual(model.imageSides(row({ path: "p.svg" })), []);
  assert.deepEqual(model.imageSides(row({ xy: "UU", conflict: true })), []);
  for (const junk of [null, undefined, {}, { path: 3 }]) assert.deepEqual(model.imageSides(junk), []);
});

test("AC-D2-IMG-1 imageSizeText: pixels and bytes", () => {
  assert.equal(model.imageSizeText({ width: 120, height: 80, bytes: 1234 }), "120 × 80 px · 1234 bytes");
  assert.equal(model.imageSizeText({ width: 1, height: 1, bytes: 1 }), "1 × 1 px · 1 byte");
  assert.equal(model.imageSizeText({ width: 8000, height: 5000, bytes: 12345678 }), "8000 × 5000 px · 12345678 bytes");
});

test("AC-D2-IMG-1 fitSize: the real size, cut down to the column with the same ratio, never up", () => {
  assert.deepEqual(model.fitSize({ width: 100, height: 50 }, 400), { width: 100, height: 50 });
  assert.deepEqual(model.fitSize({ width: 100, height: 50 }, 100), { width: 100, height: 50 });
  assert.deepEqual(model.fitSize({ width: 100, height: 50 }, 50), { width: 50, height: 25 });
  assert.deepEqual(model.fitSize({ width: 1, height: 1 }, 1000), { width: 1, height: 1 }, "a 1 px picture is not made big");
  const tall = model.fitSize({ width: 40, height: 400 }, 20);
  assert.equal(tall.width, 20);
  assert.equal(tall.height, 200);
  const odd = model.fitSize({ width: 300, height: 100 }, 100);
  assert.equal(odd.width, 100);
  assert.ok(Math.abs(odd.height - 100 / 3) < 1);
  for (const col of [0, -5, NaN, undefined]) {
    const out = model.fitSize({ width: 100, height: 50 }, col);
    assert.ok(out.width <= 100 && out.height <= 50 && out.width >= 0 && out.height >= 0, `a column of ${col}: ${JSON.stringify(out)}`);
    assert.ok(Number.isFinite(out.width) && Number.isFinite(out.height));
  }
});

// ============================== the io, on real repos ==============================

const dims = (bytes, name) => {
  const dir = scratchDir("d2c-sips-");
  const file = join(dir, name);
  writeFileSync(file, bytes);
  try {
    const out = execFileSync("/usr/bin/sips", ["-g", "pixelWidth", "-g", "pixelHeight", file], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    const w = /pixelWidth: (\d+)/.exec(out)?.[1], h = /pixelHeight: (\d+)/.exec(out)?.[1];
    return w && h ? { width: Number(w), height: Number(h) } : null;
  } catch { return null; }
};

const MIB10 = 10 * 1048576;

function setup(over = {}) {
  const tmp = scratchDir("d2c-tmp-"), appHome = scratchDir("d2c-app-");
  process.env.TMPDIR = tmp;
  return { tmp, appHome, ...over };
}

async function read(repo) {
  const r = await readChanges(repo.io, { cwd: repo.dir, on: null });
  assert.equal(r.state, "ready", JSON.stringify(r));
  return r;
}
const pickRow = (r, section, path) => {
  const found = (section === "staged" ? r.staged : r.notStaged).find((x) => x.path === path);
  assert.ok(found, `a ${section} row for ${JSON.stringify(path)}: ${JSON.stringify(r.entries)}`);
  return found;
};

// What each side must hold, from git and the files (not from the code under test).
function sources(repo, r) {
  const work = (p) => { try { return lstatSync(join(repo.dir, p)).isSymbolicLink() ? null : readFileSync(join(repo.dir, p)); } catch { return null; } };
  const x = r.xy;
  if (r.section === "staged") {
    if (x[0] === "A") return [["New", indexBlob(repo, r.path)]];
    if (x[0] === "D") return [["Deleted", headBlob(repo, r.path)]];
    return [["Before", headBlob(repo, r.from ?? r.path)], ["After", indexBlob(repo, r.path)]];
  }
  if (x === "??") return [["New", work(r.path)]];
  if (x[1] === "D") return [["Deleted", indexBlob(repo, r.path)]];
  return [["Before", indexBlob(repo, r.path)], ["After", work(r.path)]];
}

// Reads the sides of a row and checks each one against the oracle. -> the sides.
async function check(repo, env, section, path, { io: use = repo.io, same = null } = {}) {
  const r = await read(repo), rw = pickRow(r, section, path);
  const out = await io.readSides(use, { root: r.root, on: null, appHome: env.appHome }, rw);
  const want = sources(repo, rw);
  assert.deepEqual(out.map((s) => s.label), want.map(([label]) => label), `the sides of ${path}`);
  out.forEach((side, i) => {
    const bytes = want[i][1], ext = path.split(".").pop().toLowerCase();
    const real = bytes && bytes.length > 0 ? dims(bytes, `x.${ext}`) : null;
    if (!real) { assert.equal(side.words, CANNOT, `${path} ${side.label}: not a picture`); assert.equal(side.image ?? null, null); return; }
    if (bytes.length > MIB10 || real.width * real.height > 40_000_000) { assert.equal(side.words, LARGE, `${path} ${side.label}`); return; }
    assert.equal(side.words ?? null, null, `${path} ${side.label}: shown (${side.words})`);
    assert.equal(side.width, real.width);
    assert.equal(side.height, real.height);
    assert.equal(side.bytes, bytes.length);
    assert.equal(side.oid, blobId(bytes), "the name holds the content id");
    assert.match(side.image, new RegExp(`^slate-herdr-images/${side.oid}\\.${ext}$`, "i"), "relative to the app home, <blob id>.<ext>");
    assert.ok(!side.image.startsWith("/"), "never an absolute path");
    const file = join(env.appHome, side.image);
    assert.deepEqual(readFileSync(file), bytes, `${path} ${side.label}: the copy is the stored bytes, verbatim`);
    const folder = join(realpathSync(env.tmp), "slate-herdr-images");
    assert.equal(realpathSync(file), join(folder, side.image.split("/")[1]), "the copy lives in the temp folder");
  });
  return out;
}

// Nothing in the repo moved: work tree, index bytes, HEAD, the top of .git.
const snapshot = (repo) => ({ ...world(repo), indexBytes: repo.indexBytes().toString("base64"), gitTop: readdirSync(join(repo.dir, ".git")).sort() });

test("AC-D2-IMG-1 AC-D2-IMG-3 the four formats, not staged: Before from the index, After from the work tree; the copies are in the temp folder, the repo is untouched", async () => {
  const env = setup();
  const repo = makeRepo();
  const pics = { "a.png": [png({ width: 4, height: 3 }), png({ width: 7, height: 5, shade: 30 })], "b.gif": [gif(), gif()], "c.webp": [webp(), webp()], "d.jpg": [jpeg(), jpeg({ width: 9, height: 6 })] };
  for (const [name, [before]] of Object.entries(pics)) put(repo, name, before);
  commitAll(repo);
  for (const [name, [, after]] of Object.entries(pics)) put(repo, name, Buffer.concat([after, Buffer.alloc(0)]));
  put(repo, "b.gif", Buffer.concat([gif(), Buffer.from([0])]));
  put(repo, "c.webp", Buffer.concat([webp(), Buffer.from([0])]));
  const before = snapshot(repo);
  for (const name of Object.keys(pics)) {
    const sides = await check(repo, env, "not-staged", name);
    assert.equal(sides.length, 2, name);
  }
  assert.deepEqual(snapshot(repo), before, "nothing in the repo moved: no file, no index, no lock");
  assert.deepEqual(everyFile(repo.dir).filter((f) => !f.startsWith(".git/")).sort(), Object.keys(pics).sort());
  const copies = readdirSync(join(env.tmp, "slate-herdr-images"));
  assert.ok(copies.length >= 4 && copies.every((n) => /^[0-9a-f]{40,64}\.(png|gif|webp|jpg)$/.test(n)), `only named copies, no temporary file left: ${copies}`);
});

test("AC-D2-IMG-1 the extension counts in any case (A.PNG, B.JpEg) and the copy keeps a usable extension", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "A.PNG", png());
  put(repo, "B.JpEg", jpeg());
  commitAll(repo);
  put(repo, "A.PNG", png({ shade: 10 }));
  put(repo, "B.JpEg", jpeg({ width: 8, height: 8 }));
  for (const name of ["A.PNG", "B.JpEg"]) {
    const [b, a] = await check(repo, env, "not-staged", name);
    assert.ok(b.image && a.image, name);
    assert.match(b.image, /\.(png|jpe?g)$/i);
  }
});

test("AC-D2-IMG-1 staged = HEAD against the index; not staged = the index against the work tree, in one repo with three versions", async () => {
  const env = setup();
  const repo = makeRepo();
  const A = png({ shade: 10 }), B = png({ shade: 100, width: 6 }), C = png({ shade: 200, width: 9 });
  put(repo, "v.png", A);
  commitAll(repo);
  put(repo, "v.png", B);
  repo.git("add", "--", "v.png");
  put(repo, "v.png", C);
  const staged = await check(repo, env, "staged", "v.png");
  assert.deepEqual([staged[0].oid, staged[1].oid], [blobId(A), blobId(B)], "staged: HEAD (A) and the index (B), never the work tree");
  const notStaged = await check(repo, env, "not-staged", "v.png");
  assert.deepEqual([notStaged[0].oid, notStaged[1].oid], [blobId(B), blobId(C)], "not staged: the index (B) and the work tree (C), never HEAD");
});

test("AC-D2-IMG-1 untracked = New (the work tree); staged added = New (the index, not the later work tree); deleted = Deleted from the index, staged deleted from HEAD", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "gone.png", png({ shade: 1 }));
  put(repo, "gone2.png", png({ shade: 2 }));
  commitAll(repo);
  put(repo, "u.png", png({ shade: 50 }));
  put(repo, "added.png", png({ shade: 60 }));
  repo.git("add", "--", "added.png");
  put(repo, "added.png", png({ shade: 70, width: 11 }));
  repo.rm("gone.png");
  repo.git("rm", "-q", "--", "gone2.png");
  const u = await check(repo, env, "not-staged", "u.png");
  assert.deepEqual(u.map((s) => s.label), ["New"]);
  const added = await check(repo, env, "staged", "added.png");
  assert.equal(added[0].oid, blobId(png({ shade: 60 })), "the index version");
  const del = await check(repo, env, "not-staged", "gone.png");
  assert.deepEqual(del.map((s) => s.label), ["Deleted"]);
  const sdel = await check(repo, env, "staged", "gone2.png");
  assert.deepEqual(sdel.map((s) => s.label), ["Deleted"]);
});

test("AC-D2-IMG-1 a staged rename with a new picture: Before is the old name in HEAD, After the new name in the index; a pure rename is the same picture twice", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "old.png", png({ shade: 5, width: 20, height: 20, pad: 8000 }));
  put(repo, "same.png", png({ shade: 6, width: 30, height: 20 }));
  commitAll(repo);
  repo.git("mv", "old.png", "new.png");
  put(repo, "new.png", png({ shade: 9, width: 21, height: 20, pad: 8000 }));
  repo.git("add", "--", "new.png");
  repo.git("mv", "same.png", "moved.png");
  const r = await read(repo);
  assert.equal(pickRow(r, "staged", "new.png").from, "old.png", "control: git pairs the rename (the two pictures share most bytes)");
  assert.equal(pickRow(r, "staged", "moved.png").from, "same.png");
  const sides = await check(repo, env, "staged", "new.png");
  assert.equal(sides.length, 2);
  const pure = await check(repo, env, "staged", "moved.png");
  assert.equal(pure.length, 2);
  assert.equal(pure[0].oid, pure[1].oid, "the same bytes");
});

test("AC-D2-IMG-1 the same picture in two files, and the same file read again: one copy, written once, never again", async () => {
  const env = setup();
  const repo = makeRepo();
  const A = png({ shade: 33 });
  put(repo, "one.png", png({ shade: 1 }));
  put(repo, "two.png", png({ shade: 2 }));
  commitAll(repo);
  put(repo, "one.png", A);
  put(repo, "two.png", A);
  const [, one] = await check(repo, env, "not-staged", "one.png");
  const file = join(env.appHome, one.image), first = lstatSync(join(realpathSync(env.tmp), "slate-herdr-images", one.oid + file.slice(file.lastIndexOf("."))));
  await sleep(1100);
  const [, two] = await check(repo, env, "not-staged", "two.png");
  assert.equal(two.image, one.image, "the same name for the same content");
  await check(repo, env, "not-staged", "one.png");
  const again = lstatSync(join(realpathSync(env.tmp), "slate-herdr-images", one.oid + file.slice(file.lastIndexOf("."))));
  assert.equal(again.ino, first.ino, "the copy was not replaced");
  assert.equal(again.mtimeMs, first.mtimeMs, "nor written again");
  const copies = readdirSync(join(env.tmp, "slate-herdr-images")).filter((n) => n.startsWith(one.oid));
  assert.equal(copies.length, 1);
});

test("AC-D2-IMG-3 reads in parallel for the same picture all end well and leave one whole copy and no temporary file", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "p.png", png({ shade: 1 }));
  commitAll(repo);
  put(repo, "p.png", png({ shade: 99, width: 40, height: 40 }));
  const r = await read(repo), rw = pickRow(r, "not-staged", "p.png");
  const outs = await Promise.all(Array.from({ length: 6 }, () => io.readSides(repo.io, { root: r.root, on: null, appHome: env.appHome }, rw)));
  for (const out of outs) {
    assert.deepEqual(out.map((s) => s.words ?? null), [null, null]);
    for (const s of out) assert.deepEqual(readFileSync(join(env.appHome, s.image)), sources(repo, rw)[out.indexOf(s)][1]);
  }
  const names = readdirSync(join(env.tmp, "slate-herdr-images"));
  assert.equal(names.length, 2, `two copies, no stray name: ${names}`);
});

test("AC-D2-IMG-3 a copy is never seen half written: the name is whole or not there (a temporary name, then a rename)", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "p.png", png({ shade: 1 }));
  commitAll(repo);
  const big = png({ width: 20, height: 20, shade: 120, pad: 9_000_000 });
  put(repo, "p.png", big);
  const r = await read(repo), rw = pickRow(r, "not-staged", "p.png");
  const folder = join(env.tmp, "slate-herdr-images"), whole = new Map([[`${blobId(big)}.png`, big.length]]);
  let done = false, partial = null, looks = 0;
  const repoBefore = readdirSync(repo.dir).sort().join("|"), strays = [];
  const watch = (async () => {
    while (!done) {
      const now = readdirSync(repo.dir).sort().join("|");
      if (now !== repoBefore) strays.push(now);
      if (existsSync(folder)) {
        for (const name of readdirSync(folder)) {
          if (!whole.has(name)) continue;
          looks += 1;
          try { const size = lstatSync(join(folder, name)).size; if (size !== whole.get(name)) partial = `${name} is ${size} bytes`; } catch { /* moved away */ }
        }
      }
      await new Promise((resolve) => { setImmediate(resolve); });
    }
  })();
  const out = await io.readSides(repo.io, { root: r.root, on: null, appHome: env.appHome }, rw);
  done = true;
  await watch;
  assert.equal(out[1].words ?? null, null);
  assert.equal(partial, null, `seen under its name before it was whole (${looks} looks)`);
  assert.deepEqual(strays, [], "nothing appeared in the repo folder while the copy was made");
});

test("AC-D2-IMG-3 R159 (3) a wrong file of the right size planted under the right name is never shown: the copy is made again or the side says it cannot show", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "p.png", png({ shade: 1 }));
  commitAll(repo);
  const next = png({ width: 12, height: 12, shade: 150 });
  put(repo, "p.png", next);
  const wrong = Buffer.alloc(next.length, 7);
  mkdirSync(join(env.tmp, "slate-herdr-images"));
  writeFileSync(join(env.tmp, "slate-herdr-images", `${blobId(next)}.png`), wrong);
  const r = await read(repo), rw = pickRow(r, "not-staged", "p.png");
  const out = await io.readSides(repo.io, { root: r.root, on: null, appHome: env.appHome }, rw);
  for (const side of out) {
    if (side.words) { assert.equal(side.words, CANNOT); continue; }
    assert.equal(blobId(readFileSync(join(env.appHome, side.image))), side.oid, "what the name says is what the file holds");
  }
  assert.deepEqual(readFileSync(join(env.appHome, out[1].image ?? "x")), next, "After is the real picture (made again over the wrong one)");
});

test("AC-D2-IMG-3 R159 (3) a file edited between the hash and the copy is never shown under the name of the old bytes", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "p.png", png({ shade: 1 }));
  commitAll(repo);
  put(repo, "p.png", png({ width: 12, height: 12, shade: 150 }));
  const r = await read(repo), rw = pickRow(r, "not-staged", "p.png");
  // After every script the work file is replaced by a new picture of the same size: whatever was hashed, the next read finds other bytes.
  let n = 0;
  const swapping = wrapIo(repo.io, async (cmd, args, opts) => {
    if (base(cmd) !== "sh") return undefined;
    const answer = await repo.host.exec(cmd, args, { ...opts, cwd: repo.base });
    n += 1;
    put(repo, "p.png", png({ width: 12, height: 12, shade: 150 + n }));
    return answer;
  });
  for (let round = 0; round < 3; round++) {
    const out = await io.readSides(swapping, { root: r.root, on: null, appHome: env.appHome }, rw);
    for (const side of out) {
      if (side.words) continue;
      assert.equal(blobId(readFileSync(join(env.appHome, side.image))), side.oid, `round ${round}: the copy holds the bytes its name says`);
    }
  }
});

test("AC-D2-IMG-3 R159 (4) the sides read are the ones the diff shows: not staged = index and work tree (there may be no HEAD at all), staged = HEAD and index (the work tree is not needed)", async () => {
  const env = setup();
  const B = png({ shade: 100, width: 9 }), C = png({ shade: 200, width: 11 });
  // Not staged, in a repo with no commit: HEAD does not exist.
  const fresh = makeRepo();
  put(fresh, "p.png", B);
  fresh.git("add", "--", "p.png");
  put(fresh, "p.png", C);
  const r1 = await read(fresh), p = pickRow(r1, "not-staged", "p.png");
  const out = await io.readSides(fresh.io, { root: r1.root, on: null, appHome: env.appHome }, p);
  assert.deepEqual(out.map((s) => s.oid), [blobId(B), blobId(C)]);
  assert.deepEqual(out.map((s) => s.words ?? null), [null, null]);
  // Staged: the work tree file is gone.
  const repo = makeRepo();
  const A2 = png({ shade: 11 });
  put(repo, "q.png", A2);
  commitAll(repo);
  put(repo, "q.png", B);
  repo.git("add", "--", "q.png");
  rmSync(join(repo.dir, "q.png"));
  const r2 = await read(repo), q = pickRow(r2, "staged", "q.png");
  const out2 = await io.readSides(repo.io, { root: r2.root, on: null, appHome: env.appHome }, q);
  assert.deepEqual(out2.map((s) => s.oid), [blobId(A2), blobId(B)]);
  assert.deepEqual(out2.map((s) => s.words ?? null), [null, null]);
});

test("AC-D2-IMG-3 a copy that is gone is made again: the temp folder emptied, or removed, while the picture shows", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "p.png", png({ shade: 1 }));
  commitAll(repo);
  put(repo, "p.png", png({ shade: 120, width: 12 }));
  const first = await check(repo, env, "not-staged", "p.png");
  const folder = join(env.tmp, "slate-herdr-images");
  for (const name of readdirSync(folder)) rmSync(join(folder, name));
  const second = await check(repo, env, "not-staged", "p.png");
  assert.deepEqual(second.map((s) => s.image), first.map((s) => s.image));
  rmSync(folder, { recursive: true, force: true });
  const third = await check(repo, env, "not-staged", "p.png");
  assert.deepEqual(third.map((s) => s.image), first.map((s) => s.image));
  assert.ok(existsSync(join(env.appHome, third[1].image)), "the picture is there again");
  // The whole temp folder gone and made again by someone else (a new empty folder): the link still works.
  rmSync(env.tmp, { recursive: true, force: true });
  mkdirSync(env.tmp, { recursive: true });
  const fourth = await check(repo, env, "not-staged", "p.png");
  assert.equal(fourth[1].words ?? null, null);
});

test("AC-D2-IMG-3 the link in the app home is made when it is not there, and it points to the temp folder", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "p.png", png({ shade: 1 }));
  commitAll(repo);
  put(repo, "p.png", png({ shade: 120, width: 12 }));
  assert.ok(!existsSync(join(env.appHome, "slate-herdr-images")), "control: no link yet");
  await check(repo, env, "not-staged", "p.png");
  const link = join(env.appHome, "slate-herdr-images");
  assert.ok(lstatSync(link).isSymbolicLink(), "a link");
  assert.equal(realpathSync(link), join(realpathSync(env.tmp), "slate-herdr-images"));
  rmSync(link);
  await check(repo, env, "not-staged", "p.png");
  assert.ok(lstatSync(link).isSymbolicLink(), "made again");
});

test("AC-D2-IMG-3 a file, a folder or a link to another place where our link should be is left alone, and the words say the picture cannot show", async () => {
  const repo = makeRepo();
  put(repo, "p.png", png({ shade: 1 }));
  commitAll(repo);
  put(repo, "p.png", png({ shade: 120, width: 12 }));
  const kinds = {
    "a file": (p) => writeFileSync(p, "mine\n"),
    "a folder with a file": (p) => { mkdirSync(p); writeFileSync(join(p, "keep.txt"), "mine\n"); },
    "a link to another folder": (p) => { const other = scratchDir("d2c-other-"); writeFileSync(join(other, "keep.txt"), "mine\n"); symlinkSync(other, p); },
    "a dangling link": (p) => symlinkSync(join(p, "..", "nowhere-at-all"), p),
  };
  for (const [name, make] of Object.entries(kinds)) {
    const env = setup();
    const target = join(env.appHome, "slate-herdr-images");
    make(target);
    const before = lstatSync(target), beforeLink = before.isSymbolicLink() ? readlinkSync(target) : null;
    const r = await read(repo), rw = pickRow(r, "not-staged", "p.png");
    const out = await io.readSides(repo.io, { root: r.root, on: null, appHome: env.appHome }, rw);
    assert.deepEqual(out.map((s) => s.words), [CANNOT, CANNOT], name);
    assert.ok(out.every((s) => !s.image), name);
    const after = lstatSync(target);
    assert.equal(after.isSymbolicLink(), before.isSymbolicLink(), `${name}: same kind`);
    assert.equal(after.ino, before.ino, `${name}: same thing`);
    if (beforeLink !== null) assert.equal(readlinkSync(target), beforeLink, `${name}: link unchanged`);
    if (before.isDirectory()) { assert.equal(readFileSync(join(target, "keep.txt"), "utf8"), "mine\n"); assert.deepEqual(readdirSync(target), ["keep.txt"], "nothing was put inside a folder that is not ours"); }
    if (before.isFile()) assert.equal(readFileSync(target, "utf8"), "mine\n");
    if (name === "a link to another folder") assert.deepEqual(readdirSync(realpathSync(target)), ["keep.txt"], "nothing written through a link that is not ours");
  }
});

test("AC-D2-IMG-3 nothing is written through a link out of the temp folder: a planted link for the copy, or for the folder", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "p.png", png({ shade: 1 }));
  commitAll(repo);
  const next = png({ shade: 120, width: 12 });
  put(repo, "p.png", next);
  const victim = scratchDir("d2c-victim-");
  writeFileSync(join(victim, "secret.txt"), "secret\n");
  // 1. The copy's own name is a link to a file elsewhere.
  mkdirSync(join(env.tmp, "slate-herdr-images"));
  symlinkSync(join(victim, "secret.txt"), join(env.tmp, "slate-herdr-images", `${blobId(next)}.png`));
  const r = await read(repo), rw = pickRow(r, "not-staged", "p.png");
  const out = await io.readSides(repo.io, { root: r.root, on: null, appHome: env.appHome }, rw);
  assert.equal(readFileSync(join(victim, "secret.txt"), "utf8"), "secret\n", "the file behind the link is untouched");
  assert.ok(out.every((s) => s.words === CANNOT || (s.image && !readFileSync(join(env.appHome, s.image)).equals(Buffer.from("secret\n")))), "never the secret as a picture");
  // 2. The temp folder of ours is itself a link to a folder elsewhere.
  rmSync(join(env.tmp, "slate-herdr-images"), { recursive: true });
  symlinkSync(victim, join(env.tmp, "slate-herdr-images"));
  const env2 = { ...env, appHome: scratchDir("d2c-app-") };
  const out2 = await io.readSides(repo.io, { root: r.root, on: null, appHome: env2.appHome }, rw);
  assert.deepEqual(readdirSync(victim), ["secret.txt"], "nothing was written into the folder behind the link");
  assert.ok(out2.every((s) => s.words === CANNOT || s.image));
});

test("AC-D2-IMG-3 TMPDIR missing, empty or a file: no error, nothing in the repo, and each side is shown from a real copy or says it cannot", async () => {
  const repo = makeRepo();
  put(repo, "p.png", png({ shade: 1 }));
  commitAll(repo);
  put(repo, "p.png", png({ shade: 120, width: 12 }));
  const before = snapshot(repo);
  for (const [name, set] of [["missing", () => { delete process.env.TMPDIR; }], ["empty", () => { process.env.TMPDIR = ""; }], ["a file", () => { const f = join(scratchDir("d2c-f-"), "f"); writeFileSync(f, "x"); process.env.TMPDIR = f; }], ["relative", () => { process.env.TMPDIR = "relative-tmp"; }], ["dot", () => { process.env.TMPDIR = "."; }], ["dot slash", () => { process.env.TMPDIR = "./"; }]]) {
    const appHome = scratchDir("d2c-app-");
    set();
    const r = await read(repo), rw = pickRow(r, "not-staged", "p.png");
    const out = await io.readSides(repo.io, { root: r.root, on: null, appHome }, rw);
    assert.equal(out.length, 2, name);
    const want = sources(repo, rw);
    out.forEach((s, i) => {
      if (s.words) { assert.equal(s.words, CANNOT, name); return; }
      assert.ok(!s.image.startsWith("/"), name);
      assert.deepEqual(readFileSync(join(appHome, s.image)), want[i][1], `${name}: a shown side has its real bytes`);
    });
    assert.deepEqual(snapshot(repo), before, `${name}: the repo is untouched`);
  }
  assert.ok(!existsSync(join(process.cwd(), "relative-tmp")), "a relative TMPDIR wrote nothing in the working folder");
});

test("AC-D2-IMG-2 not a picture inside, 0 bytes, a link, an LFS pointer: that side says why and the other side still shows", async () => {
  const env = setup();
  const repo = makeRepo();
  const pointer = "version https://git-lfs.github.com/spec/v1\noid sha256:" + "a".repeat(64) + "\nsize 12345\n";
  put(repo, "text.png", "just text, not a picture\n");
  put(repo, "empty.png", "");
  put(repo, "lfs.png", pointer);
  put(repo, "link.png", png());
  commitAll(repo);
  put(repo, "text.png", png({ shade: 40 }));
  put(repo, "empty.png", png({ shade: 41 }));
  put(repo, "lfs.png", png({ shade: 42 }));
  repo.rm("link.png");
  symlinkSync("text.png", join(repo.dir, "link.png"));
  const text = await check(repo, env, "not-staged", "text.png");
  assert.deepEqual([text[0].words, text[1].words ?? null], [CANNOT, null], "Before is text, After shows");
  const empty = await check(repo, env, "not-staged", "empty.png");
  assert.deepEqual([empty[0].words, empty[1].words ?? null], [CANNOT, null], "0 bytes");
  const lfs = await check(repo, env, "not-staged", "lfs.png");
  assert.deepEqual([lfs[0].words, lfs[1].words ?? null], [CANNOT, null], "an LFS pointer is not a picture: it says so, the real file shows");
  const link = await check(repo, env, "not-staged", "link.png");
  assert.equal(link[1].words, CANNOT, "a link in the work tree is never followed");
  assert.equal(link[0].words ?? null, null, "the committed picture before it still shows");
});

test("AC-D2-IMG-2 a link in the work tree to a real picture outside the repo is not followed", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "l.png", png({ shade: 1 }));
  commitAll(repo);
  const outside = join(scratchDir("d2c-out-"), "real.png");
  writeFileSync(outside, png({ shade: 77, width: 15 }));
  repo.rm("l.png");
  symlinkSync(outside, join(repo.dir, "l.png"));
  const r = await read(repo), rw = pickRow(r, "not-staged", "l.png");
  const out = await io.readSides(repo.io, { root: r.root, on: null, appHome: env.appHome }, rw);
  assert.equal(out.at(-1).words, CANNOT);
  const copies = existsSync(join(env.tmp, "slate-herdr-images")) ? readdirSync(join(env.tmp, "slate-herdr-images")) : [];
  assert.ok(copies.every((n) => !n.startsWith(blobId(readFileSync(outside)))), "the picture behind the link was not copied");
});

test("AC-D2-IMG-2 a staged link and a submodule named like a picture are never drawn as one", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "keep.txt", "k\n");
  commitAll(repo);
  symlinkSync("keep.txt", join(repo.dir, "s.png"));
  repo.git("add", "--", "s.png");
  const staged = await check(repo, env, "staged", "s.png");
  assert.deepEqual(staged.map((s) => s.words), [CANNOT], "a link added: its blob is a path text");
  // A submodule.
  const inner = makeRepo({ files: { "i.txt": "i\n" }, commit: true });
  repo.git("-c", "protocol.file.allow=always", "submodule", "add", "-q", inner.dir, "sub.png");
  repo.git("commit", "-q", "-m", "sub");
  inner.put("i.txt", "i2\n");
  inner.git("commit", "-q", "-am", "next");
  execFileSync("git", ["-C", join(repo.dir, "sub.png"), "pull", "-q"], { stdio: "ignore" });
  const r = await read(repo);
  const subRow = r.notStaged.find((x) => x.path === "sub.png");
  assert.ok(subRow, `control: a row for the submodule: ${JSON.stringify(r.entries)}`);
  const before = snapshot(repo);
  const out = await io.readSides(repo.io, { root: r.root, on: null, appHome: env.appHome }, subRow);
  assert.ok(out.every((s) => !s.image && !s.oid), "no side of a submodule is a picture");
  assert.ok(out.length === 0 || out.every((s) => s.words === CANNOT));
  assert.deepEqual(snapshot(repo), before);
  const copies = existsSync(join(env.tmp, "slate-herdr-images")) ? readdirSync(join(env.tmp, "slate-herdr-images")) : [];
  assert.deepEqual(copies, [], "nothing was copied for a submodule");
});

test("AC-D2-IMG-2 over 10 MB, or over 40 million pixels, says 'Too large to show'; 9 MB and exactly 40 million show", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "big.png", png({ shade: 1 }));
  put(repo, "wide.png", png({ shade: 1 }));
  put(repo, "ok.png", png({ shade: 1 }));
  put(repo, "edge.png", png({ shade: 1 }));
  commitAll(repo);
  put(repo, "big.png", png({ width: 20, height: 20, pad: 12_000_000 }));
  put(repo, "wide.png", png({ width: 8000, height: 5001, gray: true }));
  put(repo, "ok.png", png({ width: 20, height: 20, pad: 9_000_000 }));
  put(repo, "edge.png", png({ width: 8000, height: 5000, gray: true }));
  const big = await check(repo, env, "not-staged", "big.png");
  assert.deepEqual([big[0].words ?? null, big[1].words], [null, LARGE]);
  const wide = await check(repo, env, "not-staged", "wide.png");
  assert.deepEqual([wide[0].words ?? null, wide[1].words], [null, LARGE]);
  const ok = await check(repo, env, "not-staged", "ok.png");
  assert.deepEqual(ok.map((s) => s.words ?? null), [null, null]);
  const edge = await check(repo, env, "not-staged", "edge.png");
  assert.deepEqual(edge.map((s) => s.words ?? null), [null, null]);
});

const HOSTILE = ["with space.png", "q\"uote.png", "it's.png", "new\nline.png", "-lead.png", "--help.png", "-rf.png", "tab\there.png", "ünï.png", "a$(touch pwn1).png", "b`touch pwn2`.png", ";touch pwn3;.png", "*.png", "[x].png", ":(glob)g.png", "a b/c d.png", "back\\slash.png", "A.PNG"];

test("AC-D2-IMG-3 hostile names (spaces, quotes, newline, a leading dash, a glob, shell syntax) are read literally; no command is run from a name", async () => {
  const env = setup();
  const repo = makeRepo();
  const names = HOSTILE;
  names.forEach((n, i) => put(repo, n, png({ shade: i + 1, width: 3 + i })));
  put(repo, "plain.png", png({ shade: 250, width: 30 }));
  commitAll(repo);
  names.forEach((n, i) => put(repo, n, png({ shade: 100 + i, width: 40 + i })));
  const log = [];
  const watched = wrapIo(repo.io, (cmd, args) => { log.push([cmd, args]); return undefined; });
  for (const name of names) await check(repo, env, "not-staged", name, { io: watched });
  for (const hit of ["pwn1", "pwn2", "pwn3"]) {
    assert.ok(!everyFile(repo.dir).some((f) => f.split("/").pop() === hit), `${hit} was not created in the repo`);
    assert.ok(!existsSync(join(repo.base, hit)) && !existsSync(join(process.cwd(), hit)) && !existsSync(join(env.tmp, hit)) && !existsSync(join(env.appHome, hit)), `${hit} was not created`);
  }
  for (const [cmd, args] of log) {
    if (base(cmd) === "git") assert.ok(args.includes("--no-optional-locks"), `a read without --no-optional-locks: ${args.join(" ")}`);
    if (/^(sh|bash|zsh)$/.test(base(cmd))) {
      const at = args.indexOf("-c"), script = String(args[at + 1] ?? "");
      if (/\bgit\b/.test(script)) assert.ok(script.includes("--no-optional-locks"), "a script that runs git reads with --no-optional-locks");
      for (const value of [...names, repo.dir, env.tmp, env.appHome, blobId(png({ shade: 100 }))]) assert.ok(!script.includes(value), `a value in the script text: ${JSON.stringify(value)}`);
      assert.ok(script.length < 4000, "a script, not data");
    }
  }
});

test("AC-D2-IMG-3 a name is never read as an option or a pathspec: '*.png' and 'a.png' hold different pictures and each shows its own", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "*.png", png({ shade: 1, width: 5 }));
  put(repo, "a.png", png({ shade: 2, width: 6 }));
  put(repo, "-n.png", png({ shade: 3, width: 7 }));
  commitAll(repo);
  put(repo, "*.png", png({ shade: 11, width: 15 }));
  put(repo, "a.png", png({ shade: 12, width: 16 }));
  put(repo, "-n.png", png({ shade: 13, width: 17 }));
  for (const name of ["*.png", "a.png", "-n.png"]) {
    const [before, after] = await check(repo, env, "not-staged", name);
    assert.ok(before.width < after.width, name);
  }
});

test("AC-D2-IMG-3 the copies hold what git stores, verbatim: autocrlf, a text attribute and a clean filter change the blob, never the copy", async () => {
  const env = setup();
  const repo = makeRepo();
  repo.git("config", "core.autocrlf", "true");
  put(repo, ".gitattributes", "*.png text\nf.gif filter=up\n");
  repo.git("config", "filter.up.clean", "tr a-z A-Z");
  repo.git("config", "filter.up.smudge", "cat");
  put(repo, "t.png", png({ shade: 1 }));
  put(repo, "f.gif", gif());
  commitAll(repo);
  put(repo, "t.png", png({ shade: 90, width: 9 }));
  put(repo, "f.gif", Buffer.concat([gif(), Buffer.from([0])]));
  const t = await check(repo, env, "not-staged", "t.png");
  const f = await check(repo, env, "not-staged", "f.gif");
  assert.equal(t.length, 2);
  assert.equal(f.length, 2);
});

test("AC-D2-IMG-3 a clean filter that gives every picture the same stored blob does not make two pictures one: the name holds the bytes shown", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, ".gitattributes", "*.png filter=same\n");
  repo.git("config", "filter.same.clean", "echo constant");
  repo.git("config", "filter.same.smudge", "cat");
  put(repo, "one.png", png({ shade: 1 }));
  put(repo, "two.png", png({ shade: 2 }));
  commitAll(repo);
  put(repo, "one.png", png({ shade: 61, width: 21 }));
  put(repo, "two.png", png({ shade: 62, width: 22 }));
  const [, one] = await check(repo, env, "not-staged", "one.png");
  const [, two] = await check(repo, env, "not-staged", "two.png");
  assert.notEqual(one.image, two.image, "two different pictures, two names");
  assert.notEqual(one.width, two.width);
});

test("AC-D2-IMG-1 a picture edited again shows the new bytes at once (no stale copy), also with the same size", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "p.png", png({ shade: 1 }));
  commitAll(repo);
  put(repo, "p.png", png({ shade: 100, width: 10, height: 10 }));
  const first = await check(repo, env, "not-staged", "p.png");
  put(repo, "p.png", png({ shade: 101, width: 10, height: 10 }));
  const second = await check(repo, env, "not-staged", "p.png");
  assert.notEqual(second[1].image, first[1].image);
  put(repo, "p.png", png({ shade: 100, width: 10, height: 10 }));
  const third = await check(repo, env, "not-staged", "p.png");
  assert.equal(third[1].image, first[1].image, "back to the first bytes: the first copy");
});

test("AC-D2-IMG-2 git that fails or throws: each side says it cannot show the picture; nothing is thrown, nothing is written", async () => {
  const env = setup();
  const repo = makeRepo();
  put(repo, "p.png", png({ shade: 1 }));
  commitAll(repo);
  put(repo, "p.png", png({ shade: 120, width: 12 }));
  const r = await read(repo), rw = pickRow(r, "not-staged", "p.png");
  const before = snapshot(repo);
  const failing = wrapIo(repo.io, (cmd) => (base(cmd) === "git" ? { code: 128, stdout: "", stderr: "fatal: no\n" } : undefined));
  const throwing = wrapIo(repo.io, (cmd) => { if (base(cmd) === "git") throw new Error("spawn git ENOENT"); return undefined; });
  const nothing = wrapIo(repo.io, () => ({ code: 1, stdout: "", stderr: "" }));
  const garbage = wrapIo(repo.io, () => ({ code: 0, stdout: "not what was asked", stderr: "" }));
  for (const [name, use] of [["code 128", failing], ["throws", throwing], ["code 1 for everything", nothing], ["code 0 and garbage", garbage]]) {
    const out = await io.readSides(use, { root: r.root, on: null, appHome: env.appHome }, rw);
    assert.equal(out.length, 2, name);
    for (const s of out) {
      assert.ok(s.words === CANNOT || (s.image && existsSync(join(env.appHome, s.image))), `${name}: words, or a real picture: ${JSON.stringify(s)}`);
    }
  }
  assert.deepEqual(snapshot(repo), before);
  const sips = wrapIo(repo.io, (cmd) => (/sips/.test(cmd) ? { code: 1, stdout: "", stderr: "" } : undefined));
  const out = await io.readSides(sips, { root: r.root, on: null, appHome: env.appHome }, rw);
  assert.ok(out.every((s) => s.words === CANNOT), "no size, no picture");
});

test("AC-D2-IMG-1 readSides on a row with no sides gives [] and runs nothing", async () => {
  const env = setup();
  const repo = makeRepo({ files: { "a.txt": "x\n" }, commit: true });
  put(repo, "a.txt", "y\n");
  const r = await read(repo);
  const mark = repo.calls.length;
  assert.deepEqual(await io.readSides(repo.io, { root: r.root, on: null, appHome: env.appHome }, pickRow(r, "not-staged", "a.txt")), []);
  assert.equal(repo.calls.length, mark, "no command for a text file");
});
