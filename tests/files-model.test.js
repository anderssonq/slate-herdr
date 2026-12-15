// Files module, pure model: mods/sh-files/files-model.js (plan 3.3). AC-FILES-2, 3, 4, 5, the Files edge cases,
// and the open request that Search writes (plan 2.6, AC-SRCH-7 Files side).
// Contract fixed here for the code author (the plan names the functions, not the arguments). All named exports:
//   markFor(xy)                       "??" -> "U"; any other change -> "M"; blank, "!!" or missing -> null (U9)
//   parseMarks(top, stdout)           `git status --porcelain=v1 -z --no-renames` -> { "<top>/<path>": "M" | "U" }
//   emptyTree()                       { folders: Set, selected: null }
//   toggleFolder(tree, path)          opens a closed folder; closing a folder closes the folders below it
//   collapseAll(tree)                 every folder closed, the selection kept (AC-FILES-5)
//   selectFile(tree, path)            the selection moves, folders stay
//   revealPath(tree, rel)             opens the folders above `rel` and selects it
//   treeRows({ root, entries, folders, selected, marks })
//                                     entries: Map<"" | folder path, [{ name, dir }]>; rows depth first:
//                                     { path, name, dir, depth, open, selected, mark }
//   filesState({ folder, loading, error, rowCount })   the words of the edge cases; a git repo is not needed
//   LEGEND, PREVIEW_LIMIT, formatSize(bytes), previewModel({ name, text, size, line })
//   copyPathText({ root, path, full }), folderName(root)
//   newFileError(name, siblings), sendPlan({ root, path, agent, space }), openRequest(request, { handled, now, root })
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const model = () => load("mods/sh-files/files-model.js");

// ---- AC-FILES-2: marks, U9 ----
test("AC-FILES-2 markFor: untracked is U", async () => {
  const { markFor } = await model();
  assert.equal(markFor("??"), "U");
});

test("AC-FILES-2 markFor: every other change is M (modified, staged, added, deleted, conflict)", async () => {
  const { markFor } = await model();
  for (const xy of [" M", "M ", "MM", "A ", "AM", " D", "D ", "R ", "UU", "AA", "DD", "UD", "T "]) assert.equal(markFor(xy), "M", xy);
});

test("AC-FILES-2 markFor: no change, an ignored file or no value has no mark", async () => {
  const { markFor } = await model();
  for (const xy of ["  ", "", "!!", undefined, null]) assert.equal(markFor(xy), null, String(xy));
});

test("AC-FILES-2 parseMarks maps git status to absolute paths with M or U (never A or D)", async () => {
  const { parseMarks } = await model();
  const out = parseMarks("/r", "?? new.txt\0 M src/a.js\0A  b.js\0UU c.js\0 D d.js\0?? dir/deep/x.md\0");
  assert.deepEqual(out, {
    "/r/new.txt": "U", "/r/src/a.js": "M", "/r/b.js": "M", "/r/c.js": "M", "/r/d.js": "M", "/r/dir/deep/x.md": "U",
  });
});

test("AC-FILES-2 parseMarks keeps names with spaces and ignores an empty status", async () => {
  const { parseMarks } = await model();
  assert.deepEqual(parseMarks("/r", " M my file.md\0"), { "/r/my file.md": "M" });
  assert.deepEqual(parseMarks("/r", ""), {});
});

// ---- AC-FILES-5: tree state ----
const open = (...paths) => ({ folders: new Set(paths), selected: null });

test("AC-FILES-5 collapseAll closes every folder and keeps the selected file", async () => {
  const { collapseAll } = await model();
  const tree = { folders: new Set(["a", "a/b", "c"]), selected: "a/b/x.txt" };
  const out = collapseAll(tree);
  assert.equal(out.folders.size, 0);
  assert.equal(out.selected, "a/b/x.txt");
});

test("AC-FILES-5 collapseAll does not change the tree it was given", async () => {
  const { collapseAll } = await model();
  const tree = open("a", "b");
  collapseAll(tree);
  assert.deepEqual([...tree.folders].sort(), ["a", "b"]);
});

test("AC-FILES-5 collapseAll on a tree with nothing open is still an empty tree", async () => {
  const { collapseAll, emptyTree } = await model();
  const out = collapseAll(emptyTree());
  assert.equal(out.folders.size, 0);
  assert.equal(out.selected, null);
});

test("AC-FILES-5 toggleFolder opens a folder and a second toggle closes it", async () => {
  const { toggleFolder, emptyTree } = await model();
  const opened = toggleFolder(emptyTree(), "a");
  assert.deepEqual([...opened.folders], ["a"]);
  assert.equal(toggleFolder(opened, "a").folders.size, 0);
});

test("AC-FILES-5 closing a folder closes the folders below it and leaves its siblings (a/b is not a/bc)", async () => {
  const { toggleFolder } = await model();
  const out = toggleFolder(open("a", "a/b", "a/b/c", "ab", "z"), "a");
  assert.deepEqual([...out.folders].sort(), ["ab", "z"]);
});

test("AC-FILES-3 selectFile moves the selection and keeps the open folders", async () => {
  const { selectFile } = await model();
  const out = selectFile(open("a"), "a/x.txt");
  assert.equal(out.selected, "a/x.txt");
  assert.deepEqual([...out.folders], ["a"]);
});

test("AC-SRCH-7 revealPath opens the folders above a file and selects it", async () => {
  const { revealPath, emptyTree } = await model();
  const out = revealPath(emptyTree(), "a/b/c.txt");
  assert.deepEqual([...out.folders].sort(), ["a", "a/b"]);
  assert.equal(out.selected, "a/b/c.txt");
  assert.equal(revealPath(emptyTree(), "top.txt").folders.size, 0);
});

// ---- tree rows ----
const entries = () => new Map([
  ["", [{ name: "src", dir: true }, { name: "tmp", dir: true }, { name: "new.txt", dir: false }, { name: "a.js", dir: false }]],
  ["src", [{ name: "deep", dir: true }, { name: "inner.js", dir: false }]],
  ["src/deep", [{ name: "x.md", dir: false }]],
]);

test("AC-FILES-2 treeRows lists open folders depth first with depth, open flag, selection and marks", async () => {
  const { treeRows } = await model();
  const rows = treeRows({
    root: "/r", entries: entries(), folders: new Set(["src", "src/deep"]), selected: "src/inner.js",
    marks: { "/r/new.txt": "U", "/r/src/inner.js": "M", "/r/src/deep/x.md": "U" },
  });
  assert.deepEqual(rows.map((r) => [r.path, r.depth]), [
    ["src", 0], ["src/deep", 1], ["src/deep/x.md", 2], ["src/inner.js", 1], ["tmp", 0], ["new.txt", 0], ["a.js", 0],
  ]);
  const by = Object.fromEntries(rows.map((r) => [r.path, r]));
  assert.equal(by.src.dir, true);
  assert.equal(by.src.open, true);
  assert.equal(by.tmp.open, false);
  assert.equal(by["src/inner.js"].selected, true);
  assert.equal(by["new.txt"].selected, false);
  assert.equal(by["new.txt"].name, "new.txt");
  assert.equal(by["new.txt"].mark, "U");
  assert.equal(by["src/inner.js"].mark, "M");
  assert.equal(by["src/deep/x.md"].mark, "U");
  assert.ok(!by["a.js"].mark, "a clean file has no mark");
});

test("AC-FILES-2 treeRows hides the children of a closed folder", async () => {
  const { treeRows } = await model();
  const rows = treeRows({ root: "/r", entries: entries(), folders: new Set(), selected: null, marks: {} });
  assert.deepEqual(rows.map((r) => r.path), ["src", "tmp", "new.txt", "a.js"]);
});

test("edge: a folder that is not a git repo shows the tree without marks", async () => {
  const { treeRows } = await model();
  const rows = treeRows({ root: "/r", entries: entries(), folders: new Set(), selected: null, marks: {} });
  assert.ok(rows.every((r) => !r.mark));
});

// ---- edge cases: the words ----
test("edge: Files with no folder says 'No folder for this space'", async () => {
  const { filesState } = await model();
  for (const folder of [null, undefined, ""]) {
    const s = filesState({ folder, loading: false, error: null, rowCount: 3 });
    assert.equal(s.kind, "no-folder");
    assert.equal(s.text, "No folder for this space");
  }
});

test("R22 a remote space says 'Works on this Mac only'; no folder still wins", async () => {
  const { filesState } = await model();
  const s = filesState({ folder: "/r", remote: true, loading: false, error: null, rowCount: 3 });
  assert.equal(s.kind, "remote");
  assert.equal(s.text, "Works on this Mac only");
  assert.equal(filesState({ folder: null, remote: true, loading: false, error: null, rowCount: 0 }).kind, "no-folder");
  assert.equal(filesState({ folder: "/r", remote: false, loading: false, error: null, rowCount: 3 }).kind, "ready");
});

test("edge: a folder that is not a git repo is not a Files state (the tree shows)", async () => {
  const { filesState } = await model();
  const s = filesState({ folder: "/r", loading: false, error: null, rowCount: 2 });
  assert.equal(s.kind, "ready");
  assert.notEqual(s.text, "Not a git repository");
});

test("edge: an empty folder says 'Empty folder'", async () => {
  const { filesState } = await model();
  const s = filesState({ folder: "/r", loading: false, error: null, rowCount: 0 });
  assert.equal(s.kind, "empty");
  assert.equal(s.text, "Empty folder");
});

test("edge: loading says 'Loading…' only while no rows are known; old rows stay", async () => {
  const { filesState } = await model();
  const first = filesState({ folder: "/r", loading: true, error: null, rowCount: 0 });
  assert.equal(first.kind, "loading");
  assert.equal(first.text, "Loading…");
  assert.equal(filesState({ folder: "/r", loading: true, error: null, rowCount: 4 }).kind, "ready");
});

test("edge: a file error is shown in words with a Retry action", async () => {
  const { filesState } = await model();
  const s = filesState({ folder: "/r", loading: false, error: "Cannot list this folder", rowCount: 0 });
  assert.equal(s.kind, "error");
  assert.equal(s.text, "Cannot list this folder");
  assert.equal(s.action, "Retry");
});

// ---- AC-FILES-3: preview model ----
test("AC-FILES-3 formatSize: bytes, kB and MB with one decimal (SI), as the reference shows '5.4 kB'", async () => {
  const { formatSize } = await model();
  assert.equal(formatSize(0), "0 B");
  assert.equal(formatSize(812), "812 B");
  assert.equal(formatSize(5400), "5.4 kB");
  assert.equal(formatSize(2_500_000), "2.5 MB");
});

// R32 (AC-B2-FILES-2, cleanup 5): the Editor draws the lines, so previewModel is { kind, message, footer, legend } only.
test("AC-FILES-3 previewModel of a text file is { kind: 'text', footer, legend }: no own lines (the Editor draws them)", async () => {
  const { previewModel } = await model();
  const m = previewModel({ name: "a.js", text: "one\ntwo\n\nfour\n", size: 14 });
  assert.equal(m.kind, "text");
  assert.equal(m.footer, "JavaScript · 14 B");
  assert.ok(!("lines" in m), "no lines");
});

test("AC-FILES-3 previewModel footer is the file type and size; the legend is 'M modified · U untracked'", async () => {
  const { previewModel, LEGEND } = await model();
  assert.equal(LEGEND, "M modified · U untracked");
  const md = previewModel({ name: "SPEC.md", text: "# T\n", size: 5400 });
  assert.equal(md.footer, "Markdown · 5.4 kB");
  assert.equal(md.legend, LEGEND);
  assert.equal(previewModel({ name: "a.js", text: "x\n", size: 812 }).footer, "JavaScript · 812 B");
  assert.equal(previewModel({ name: "package.json", text: "{}", size: 2 }).footer, "JSON · 2 B");
});

// R32 (AC-B2-FILES-2): headings are styled by the Editor's markdown syntax, not by a bold flag of the model.
test("AC-FILES-3 previewModel of a Markdown file keeps kind and footer; no heading or bold data", async () => {
  const { previewModel } = await model();
  const md = previewModel({ name: "SPEC.md", text: "# Title\n## Sub\nbody\n#nospace\n", size: 40 });
  assert.equal(md.kind, "text");
  assert.equal(md.footer, "Markdown · 40 B");
  assert.ok(!("lines" in md) && !("bold" in md));
});

test("AC-FILES-3 previewModel says 'Binary file' for text with a NUL byte; no lines", async () => {
  const { previewModel } = await model();
  const m = previewModel({ name: "x.bin", text: "ab\0cd", size: 5 });
  assert.equal(m.kind, "message");
  assert.equal(m.message, "Binary file");
  assert.ok(!("lines" in m), "no lines"); // R32 (cleanup 5): the field is gone
});

test("AC-FILES-3 previewModel says 'File too large to preview (N MB)' above the limit and keeps the footer", async () => {
  const { previewModel, PREVIEW_LIMIT } = await model();
  assert.equal(PREVIEW_LIMIT, 1_000_000);
  const big = previewModel({ name: "big.log", text: "x", size: 2_500_000 });
  assert.equal(big.kind, "message");
  assert.equal(big.message, "File too large to preview (2.5 MB)");
  assert.ok(big.footer.includes("2.5 MB"));
  assert.equal(previewModel({ name: "ok.log", text: "x", size: PREVIEW_LIMIT }).kind, "text");
  assert.equal(previewModel({ name: "no.log", text: "x", size: PREVIEW_LIMIT + 1 }).kind, "message");
});

test("AC-FILES-3 previewModel never reads the text of a file that is too large (it may be empty or null)", async () => {
  const { previewModel } = await model();
  const m = previewModel({ name: "big.log", text: null, size: 5_000_000 });
  assert.equal(m.message, "File too large to preview (5.0 MB)");
});

// R32 (AC-B2-FILES-9, cleanup 5): the hit line is selected in the Editor with hitRange (tests/files-b2-model.test.js), not carried by the model.
test("AC-SRCH-7 previewModel takes no line: it has no focus field", async () => {
  const { previewModel } = await model();
  const m = previewModel({ name: "a.js", text: "a\nb\nc\n", size: 6, line: 2 });
  assert.ok(!("focus" in m));
  assert.equal(m.kind, "text");
});

// ---- AC-FILES-4: Copy path ----
test("AC-FILES-4 copyPathText is the absolute path of the selected file", async () => {
  const { copyPathText } = await model();
  assert.equal(copyPathText({ root: "/work/slate-herdr", path: "src/a.js" }), "/work/slate-herdr/src/a.js");
  assert.equal(copyPathText({ root: "/work/slate-herdr", path: "top.md" }), "/work/slate-herdr/top.md");
});

test("AC-FILES-4 copyPathText gives the full path as is for a file outside the root", async () => {
  const { copyPathText } = await model();
  assert.equal(copyPathText({ root: "/r", path: "/etc/hosts", full: "/etc/hosts" }), "/etc/hosts");
});

test("AC-FILES-1 folderName is the last part of the folder, ignoring a trailing slash", async () => {
  const { folderName } = await model();
  assert.equal(folderName("/work/slate-herdr"), "slate-herdr");
  assert.equal(folderName("/work/slate-herdr/"), "slate-herdr");
  assert.equal(folderName(null), "");
});

// ---- AC-FILES-6 is the critical file; the plain reasons are pinned there ----

// ---- AC-MOD-5: the plan; the flow is in critical-files-send ----
test("AC-MOD-5 sendPlan: a disabled button has a reason in words and no text", async () => {
  const { sendPlan } = await model();
  const agent = { address: "t1", program: { key: "claude", name: "claude" } };
  const none = sendPlan({ root: "/r", path: "a.js", agent: null, space: {} });
  assert.equal(none.ok, false);
  assert.match(none.reason, /agent/i);
  const nofile = sendPlan({ root: "/r", path: null, agent, space: {} });
  assert.equal(nofile.ok, false);
  assert.match(nofile.reason, /file/i);
});

// ---- Search -> Files open request (plan 2.6) ----
const NOW = 1_000_000;
const req = (over = {}) => ({ id: "r1", at: NOW - 1000, module: "files", path: "src/a.js", line: 12, ...over });

test("AC-SRCH-7 openRequest: a fresh request for Files gives the path and line", async () => {
  const { openRequest } = await model();
  assert.deepEqual(openRequest(req(), { handled: null, now: NOW, root: "/r" }), { id: "r1", path: "src/a.js", line: 12 });
});

test("AC-SRCH-7 openRequest: an absolute path under the root becomes relative; the line is optional", async () => {
  const { openRequest } = await model();
  assert.deepEqual(openRequest(req({ path: "/r/src/a.js", line: undefined }), { handled: null, now: NOW, root: "/r" }), { id: "r1", path: "src/a.js", line: null });
});

test("AC-SRCH-7 openRequest: stale (older than 5 s), handled, other module, no path, outside the root or with .. is ignored", async () => {
  const { openRequest } = await model();
  const ctx = { handled: null, now: NOW, root: "/r" };
  assert.equal(openRequest(req({ at: NOW - 6000 }), ctx), null);
  assert.equal(openRequest(req(), { ...ctx, handled: "r1" }), null);
  assert.equal(openRequest(req({ module: "git" }), ctx), null);
  assert.equal(openRequest(req({ path: "" }), ctx), null);
  assert.equal(openRequest(req({ path: undefined }), ctx), null);
  assert.equal(openRequest(req({ path: "/elsewhere/a.js" }), ctx), null);
  assert.equal(openRequest(req({ path: "../secret.txt" }), ctx), null);
  assert.equal(openRequest(req({ path: "src/../../x" }), ctx), null);
  assert.equal(openRequest(null, ctx), null);
});

test("AC-SRCH-7 openRequest: a line that is not a positive whole number is dropped to null", async () => {
  const { openRequest } = await model();
  for (const line of [0, -3, 1.5, "7", NaN]) assert.equal(openRequest(req({ line }), { handled: null, now: NOW, root: "/r" }).line, null, String(line));
});
