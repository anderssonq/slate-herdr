// The copied listing helpers that sh-files stands on: lib/files-tree.js (and the sort of lib/note-order.js).
// AC-FILES-2/3/5 and the Files edge cases read through them: the folder shown, the listing, the limits, paths.
// The module carries a byte-identical copy of each helper (AC-MOD-2). `markOf` of the copy is NOT used for marks (F13, U9):
// it gives "A" for untracked; sh-files has its own markFor.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const tree = () => load("lib/files-tree.js");

test("AC-MOD-2 sh-files carries a byte-identical copy of every shared file it uses (plan 3.3)", () => {
  for (const name of ["notes.js", "note-order.js", "files-tree.js", "changes.js", "context.js", "send.js", "panel.js", "tokens.js", "ui.js"]) {
    let copy;
    try { copy = readFileSync(new URL(`mods/sh-files/${name}`, root), "utf8"); } catch (e) { throw new Error(`mods/sh-files/${name} is missing: ${e.message}`); }
    assert.equal(copy, readFileSync(new URL(`lib/${name}`, root), "utf8"), `${name} equals lib/${name}`);
  }
});

test("AC-MOD-2 R22 sh-files holds no copy it does not use (git-log.js, states.js)", () => {
  for (const name of ["git-log.js", "states.js"]) {
    assert.throws(() => readFileSync(new URL(`mods/sh-files/${name}`, root)), /ENOENT/, `mods/sh-files/${name} is gone`);
  }
});

test("AC-FILES-1 locate: the focused pane's folder first, then the focused folder, then the space folder", async () => {
  const { locate } = await tree();
  const space = { id: "s1", folder: "/space" };
  assert.equal(locate({ space, focus: { pane: "p1", cwd: "/focus" }, panes: [{ pane: "p1", cwd: "/pane" }] }).cwd, "/pane");
  assert.equal(locate({ space, focus: { pane: "p2", cwd: "/focus" }, panes: [{ pane: "p1", cwd: "/pane" }] }).cwd, "/focus");
  assert.equal(locate({ space, focus: null, panes: [] }).cwd, "/space");
});

test("edge: locate with no space and no focus has no folder", async () => {
  const { locate } = await tree();
  assert.equal(locate({ space: undefined, focus: null, panes: [] }).cwd, undefined);
});

test("AC-FILES-3 parseListing reads the NUL separated kind and name pairs", async () => {
  const { parseListing } = await tree();
  assert.deepEqual(parseListing("d\0src\0f\0a.js\0f\0my file.md\0"), [
    { name: "src", dir: true }, { name: "a.js", dir: false }, { name: "my file.md", dir: false },
  ]);
  assert.deepEqual(parseListing(""), []);
});

test("AC-FILES-3 capEntries lists folders first, then files, by name (not by case)", async () => {
  const { capEntries } = await tree();
  const { list, limited } = capEntries([
    { name: "b.js", dir: false }, { name: "zdir", dir: true }, { name: "A.js", dir: false }, { name: "adir", dir: true },
  ], 0);
  assert.deepEqual(list.map((e) => e.name), ["adir", "zdir", "A.js", "b.js"]);
  assert.equal(limited, false);
});

test("edge: capEntries cuts one folder at 500 entries and all folders at 5000, and says so", async () => {
  const { capEntries, PER_FOLDER, TOTAL } = await tree();
  assert.equal(PER_FOLDER, 500);
  assert.equal(TOTAL, 5000);
  const many = Array.from({ length: 600 }, (_, i) => ({ name: `f${String(i).padStart(3, "0")}`, dir: false }));
  const out = capEntries(many, 0);
  assert.equal(out.list.length, 500);
  assert.equal(out.limited, true);
  const left = capEntries(many, 4900);
  assert.equal(left.list.length, 100);
  assert.equal(left.limited, true);
});

test("AC-FILES-3 languageOf maps a file to the grammar of the preview", async () => {
  const { languageOf } = await tree();
  assert.equal(languageOf("README.md"), "md");
  assert.equal(languageOf("a/b/app.ts"), "js");
  assert.equal(languageOf("Makefile"), "txt");
});

test("AC-FILES-3 relativeTo gives the path below the root, empty for the root, null for another place", async () => {
  const { relativeTo } = await tree();
  assert.equal(relativeTo("/r", "/r/src/a.js"), "src/a.js");
  assert.equal(relativeTo("/r", "/r"), "");
  assert.equal(relativeTo("/r", "/r/"), "");
  assert.equal(relativeTo("/r", "/rr/a.js"), null);
  assert.equal(relativeTo(null, "/r/a.js"), null);
});

test("AC-SRCH-7 ancestors lists the folders above a path, nearest to the root first", async () => {
  const { ancestors } = await tree();
  assert.deepEqual(ancestors("a/b/c.txt"), ["a", "a/b"]);
  assert.deepEqual(ancestors("top.txt"), []);
});

test("AC-FILES-1 tildePath shows the home folder as ~ and leaves other paths", async () => {
  const { tildePath } = await tree();
  assert.equal(tildePath("/fake/me/code", "/fake/me"), "~/code");
  assert.equal(tildePath("/fake/me", "/fake/me"), "~");
  assert.equal(tildePath("/other/x", "/fake/me"), "/other/x");
  assert.equal(tildePath("/other/x", undefined), "/other/x");
});

test("AC-FILES-2 the copy's markOf is not the Files mark: untracked is A there, and sh-files must not use it", async () => {
  const { markOf } = await tree();
  assert.equal(markOf("??"), "A");
  const files = ["main.js", "files-tree-view.js", "files-preview-view.js", "files-io.js", "files-model.js"];
  for (const f of files) {
    let src;
    try { src = readFileSync(new URL(`mods/sh-files/${f}`, root), "utf8"); } catch (e) { throw new Error(`mods/sh-files/${f} is missing: ${e.message}`); }
    assert.ok(!/import\s*\{[^}]*\bmarkOf\b[^}]*\}\s*from\s*"\.\/files-tree\.js"/.test(src), `${f} does not import markOf`);
    assert.ok(!/import\s*\{[^}]*\bparseMarks\b[^}]*\}\s*from\s*"\.\/files-tree\.js"/.test(src), `${f} does not import parseMarks from the copy`);
  }
});
