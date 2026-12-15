// Live fix of D2c pictures: on macOS TMPDIR is /var/folders/…/T/ and /var is a link to /private/var. sips prints the REAL path of a file,
// so a size looked up by the given path was never found and every picture said "Cannot show this picture".
// Here TMPDIR is given through a link to a real temp folder, as macOS does; the sides must show, twice (the app home link is kept).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { symlinkSync, lstatSync, readFileSync, realpathSync, mkdirSync, readdirSync, readlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { makeRepo, scratchDir, put, commitAll, png, blobId } from "./support/d2c-kit.js";
import { cleanTemps } from "./support/repo-kit.js";
import { readChanges } from "../mods/sh-changes/changes-read.js";
import { readSides } from "../mods/sh-changes/changes-image-io.js";

after(cleanTemps);

test("AC-D2-IMG-1 a TMPDIR reached through a link (macOS /var -> /private/var) still shows both sides, and a second read keeps the app home link", async () => {
  const real = scratchDir("d2c-realtmp-"), links = scratchDir("d2c-linktmp-"), appHome = scratchDir("d2c-app-");
  const linked = join(links, "T");
  symlinkSync(real, linked);
  process.env.TMPDIR = `${linked}/`;
  const repo = makeRepo();
  const A = png({ shade: 10 }), B = png({ shade: 200, width: 9, height: 7 });
  put(repo, "p.png", A);
  commitAll(repo);
  put(repo, "p.png", B);
  const r = await readChanges(repo.io, { cwd: repo.dir, on: null });
  const row = r.notStaged.find((x) => x.path === "p.png");
  for (const round of [1, 2]) {
    const sides = await readSides(repo.io, { root: r.root, on: null, appHome }, row);
    assert.deepEqual(sides.map((s) => s.words ?? null), [null, null], `round ${round}: both sides show`);
    assert.deepEqual(sides.map((s) => s.oid), [blobId(A), blobId(B)]);
    assert.deepEqual([sides[1].width, sides[1].height], [9, 7]);
    assert.deepEqual(readFileSync(join(appHome, sides[1].image)), B);
  }
  const link = join(appHome, "slate-herdr-images");
  assert.ok(lstatSync(link).isSymbolicLink());
  assert.equal(realpathSync(link), join(realpathSync(real), "slate-herdr-images"));
});

// A repo with p.png changed (Before shade 1, After `next`), read through readChanges. -> { repo, row, root, next }.
async function picture(next = png({ shade: 120, width: 12 })) {
  const repo = makeRepo();
  put(repo, "p.png", png({ shade: 1 }));
  commitAll(repo);
  put(repo, "p.png", next);
  const r = await readChanges(repo.io, { cwd: repo.dir, on: null });
  return { repo, root: r.root, row: r.notStaged.find((x) => x.path === "p.png"), next };
}

test("AC-D2-IMG-1 R160 (4) an app home link made with the linked spelling of TMPDIR (/var/…) is ours: the pictures show", async () => {
  const real = scratchDir("d2c-realtmp-"), links = scratchDir("d2c-linktmp-"), appHome = scratchDir("d2c-app-");
  symlinkSync(real, join(links, "T"));
  process.env.TMPDIR = `${join(links, "T")}/`;
  mkdirSync(join(real, "slate-herdr-images"));
  // What the first build made: a link that names the folder through the link of TMPDIR.
  symlinkSync(join(links, "T", "slate-herdr-images"), join(appHome, "slate-herdr-images"));
  const { repo, root, row } = await picture();
  const sides = await readSides(repo.io, { root, on: null, appHome }, row);
  assert.deepEqual(sides.map((s) => s.words ?? null), [null, null]);
  assert.equal(readlinkSync(join(appHome, "slate-herdr-images")), join(links, "T", "slate-herdr-images"), "the link is left as it was");
});

test("AC-D2-IMG-3 R160 (2) a link to a folder planted at the name of a copy: nothing goes into that folder", async () => {
  const tmp = scratchDir("d2c-tmp-"), appHome = scratchDir("d2c-app-"), victim = scratchDir("d2c-victim-");
  process.env.TMPDIR = tmp;
  const { repo, root, row, next } = await picture();
  mkdirSync(join(tmp, "slate-herdr-images"));
  symlinkSync(victim, join(tmp, "slate-herdr-images", `${blobId(next)}.png`));
  const sides = await readSides(repo.io, { root, on: null, appHome }, row);
  assert.deepEqual(readdirSync(victim), [], "the folder behind the link is untouched");
  assert.equal(sides[1].words, "Cannot show this picture");
  assert.equal(sides[0].words ?? null, null, "the other side still shows");
});

test("AC-D2-IMG-3 R160 (3) a temp folder inside the repo is refused: nothing is written in the repo", async () => {
  const { repo, root, row } = await picture();
  const inside = join(realpathSync(repo.dir), "build");
  mkdirSync(inside);
  process.env.TMPDIR = inside;
  const sides = await readSides(repo.io, { root, on: null, appHome: scratchDir("d2c-app-") }, row);
  assert.deepEqual(sides.map((s) => s.words), ["Cannot show this picture", "Cannot show this picture"]);
  assert.deepEqual(readdirSync(inside), []);
});

test("AC-D2-IMG-3 R160 (5) a copy already checked in this run is not hashed again at the next read", async () => {
  const tmp = scratchDir("d2c-tmp-"), appHome = scratchDir("d2c-app-");
  process.env.TMPDIR = tmp;
  const { repo, root, row, next } = await picture(png({ shade: 77, width: 13 }));
  const first = await readSides(repo.io, { root, on: null, appHome }, row);
  const file = join(tmp, "slate-herdr-images", `${blobId(next)}.png`);
  // Bytes changed behind the back of the run: a check at every read would make the copy again.
  writeFileSync(file, Buffer.concat([next, Buffer.from([0])]));
  const second = await readSides(repo.io, { root, on: null, appHome }, row);
  assert.equal(second[1].image, first[1].image);
  assert.deepEqual(readFileSync(file), Buffer.concat([next, Buffer.from([0])]), "the copy was not hashed and made again");
});
