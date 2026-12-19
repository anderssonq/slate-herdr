// Wave D1 Files menu model (task T2), written from the spec: AC-D1-MENU-1, 2, 3, MENU-6 (the writers of the two requests) and MENU-7 (argv).
// Contract (plan "D1.2 Contracts", mods/sh-files/files-menu-model.js, pure; files-model.js re-exports treeMenu):
//   treeMenu({ row, root, remote, picked, modules, repo, changed }) -> { items, texts, target }
//     row = { path, dir, root? } (path relative, "" = root); picked = the outermost selected rows [{ path, dir }] when the row is one of 2 or more,
//     else []; modules = the module ids of the layout; repo / changed come from the git read (changed = the file has a mark).
//     items = [{ id, label, disabled (the reason in words, or null), local }]; local is true only for copy-path and copy-relative.
//     texts = what the local rows copy (several rows: one path per line, in the order of `picked`).
//     target = { path, dir } for one row ({ path, dir, into } on a file: `into` is its folder), { paths: [{ path, dir }] } for several rows.
//   readTargets(raw) -> [{ path, dir }] or null (the readTarget rules for each item)
//   findRequest / changesRequest({ root, path, state, now }) -> { ok: true, request, commands } or { ok: false, reason }
//     state = panelState(layout()) (hidden, active, modules, full); commands = [] when the target module is active and shown, else routeModule(state, target, null)
//     request = { id, at: now, module: "search", folder: <abs> } | { id, at: now, module: "changes", path: <abs> }
//   APPS, openWithMenu({ dir, installed }), openArgs({ app, abs }) -> ["/usr/bin/open", [...]], revealArgs(abs) -> ["/usr/bin/open", ["-R", abs]]
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const menu = async () => load("mods/sh-files/files-menu-model.js");
const need = (m, name) => { assert.equal(typeof m[name], "function", `files-menu-model.js exports ${name}`); return m[name]; };

const ROOT = "/work/proj";
const ALL = ["files", "search", "changes", "git", "vault"];
const MAC_ONLY = "Works on this Mac only";
const LABELS = {
  "open-window": "Open in new Slate window", "open-with": "Open with…", "open-changes": "Open in Changes", history: "History of this file", reveal: "Reveal in Finder", "new-file": "New file here",
  "new-folder": "New folder here", duplicate: "Duplicate", copy: "Copy", paste: "Paste", "copy-path": "Copy path",
  "copy-relative": "Copy relative path", rename: "Rename…", delete: "Delete…", find: "Find in folder",
};
const FILE_IDS = ["open-window", "open-with", "open-changes", "history", "reveal", "new-file", "new-folder", "duplicate", "copy", "paste", "copy-path", "copy-relative", "rename", "delete"];
const FOLDER_IDS = ["open-with", "find", "reveal", "new-file", "new-folder", "duplicate", "copy", "paste", "copy-path", "copy-relative", "rename", "delete"];
const ROOT_IDS = ["new-file", "new-folder", "paste", "find", "reveal", "copy-path"];
const MULTI_IDS = ["copy", "copy-path", "copy-relative", "delete"];
const PATH_COPIES = ["copy-path", "copy-relative"];

const FILE = { path: "src/a.js", dir: false };
const FOLDER = { path: "src", dir: true };
const ROOT_ROW = { path: "", dir: true, root: true };
const build = async (row, extra = {}) => need(await menu(), "treeMenu")({ row, root: ROOT, remote: false, picked: [], modules: ALL, repo: true, changed: true, ...extra });
const ids = (out) => out.items.map((i) => i.id);
const item = (out, id) => out.items.find((i) => i.id === id);

// ---- AC-D1-MENU-1: the rows, in order ----
test("AC-D1-MENU-1 a file row: Open with, Open in Changes, History of this file (D4b), Reveal, New file, New folder, Duplicate, Copy, Paste, Copy path, Copy relative path, Rename, Delete", async () => {
  assert.deepEqual(ids(await build(FILE)), FILE_IDS);
});

test("AC-D1-MENU-1 a folder row is the same list with Find in folder in the place of Open in Changes and History of this file", async () => {
  assert.deepEqual(ids(await build(FOLDER)), FOLDER_IDS);
});

test("AC-D1-MENU-1 the root row or the empty area: New file, New folder, Paste, Find, Reveal, Copy path; never Duplicate, Copy, Rename or Delete", async () => {
  const out = await build(ROOT_ROW);
  assert.deepEqual(ids(out), ROOT_IDS);
  for (const never of ["duplicate", "copy", "rename", "delete", "copy-relative", "open-with"]) assert.equal(item(out, never), undefined, never);
});

test("AC-D1-MENU-1 the labels are the words of the spec", async () => {
  for (const row of [FILE, FOLDER, ROOT_ROW]) {
    for (const i of (await build(row)).items) assert.equal(i.label, LABELS[i.id], `${row.path || "root"} ${i.id}`);
  }
});

test("AC-D1-MENU-1 only Copy path and Copy relative path are local (done in the popup); every other row posts a request", async () => {
  for (const row of [FILE, FOLDER, ROOT_ROW]) {
    for (const i of (await build(row)).items) assert.equal(i.local, PATH_COPIES.includes(i.id), `${row.path || "root"} ${i.id}`);
  }
});

test("AC-D1-MENU-1 the local rows copy the absolute path and the path below the root", async () => {
  const out = await build(FILE);
  assert.equal(out.texts["copy-path"], `${ROOT}/src/a.js`);
  assert.equal(out.texts["copy-relative"], "src/a.js");
  assert.equal((await build(ROOT_ROW)).texts["copy-path"], ROOT);
  assert.equal((await build({ path: "b.js", dir: false })).texts["copy-relative"], "b.js");
});

test("AC-D1-MENU-1 the target of one row is its path and kind; on a file New file, New folder and Paste name its folder", async () => {
  const file = (await build(FILE)).target;
  assert.equal(file.path, "src/a.js");
  assert.equal(file.dir, false);
  const { targetOf } = await load("mods/sh-files/files-drag-model.js");
  assert.equal(targetOf(file), "src");
  assert.equal(targetOf((await build({ path: "b.js", dir: false })).target), "", "a file in the root: its folder is the root");
  assert.equal(targetOf((await build({ path: "src/lib/d.js", dir: false })).target), "src/lib");
  const folder = (await build(FOLDER)).target;
  assert.equal(folder.path, "src");
  assert.equal(folder.dir, true);
  const rootTarget = (await build(ROOT_ROW)).target;
  assert.equal(rootTarget.path, "");
  assert.equal(rootTarget.dir, true);
});

test("AC-D1-MENU-1 files-model re-exports the same treeMenu", async () => {
  const model = await load("mods/sh-files/files-model.js");
  assert.equal(model.treeMenu, (await menu()).treeMenu);
});

// ---- AC-D1-MENU-2: a selection of two or more ----
const PICKED = [{ path: "src", dir: true }, { path: "b.js", dir: false }, { path: "c/d.md", dir: false }];

test("AC-D1-MENU-2 a row of a selection of two or more: Copy, Copy path, Copy relative path, Delete N items", async () => {
  const out = await build(PICKED[1], { picked: PICKED });
  assert.deepEqual(ids(out), MULTI_IDS);
  assert.equal(item(out, "delete").label, "Delete 3 items…");
  assert.equal(item(out, "copy").label, "Copy");
  assert.equal(item(out, "copy-path").label, "Copy path");
  assert.equal(item(out, "copy-relative").label, "Copy relative path");
});

test("AC-D1-MENU-2 N is the number of outermost items it was given", async () => {
  const out = await build(PICKED[0], { picked: PICKED.slice(0, 2) });
  assert.equal(item(out, "delete").label, "Delete 2 items…");
});

test("AC-D1-MENU-2 the two path copies put one path per line, in the order of the rows; the target holds every row", async () => {
  const out = await build(PICKED[1], { picked: PICKED });
  assert.equal(out.texts["copy-path"], `${ROOT}/src\n${ROOT}/b.js\n${ROOT}/c/d.md`);
  assert.equal(out.texts["copy-relative"], "src\nb.js\nc/d.md");
  assert.deepEqual(out.target, { paths: PICKED });
  assert.equal(item(out, "copy-path").local, true);
  assert.equal(item(out, "copy-relative").local, true);
  assert.equal(item(out, "copy").local, false);
  assert.equal(item(out, "delete").local, false);
});

test("AC-D1-MENU-2 with no picked rows (or one) the menu is the single menu of the row", async () => {
  assert.deepEqual(ids(await build(FILE, { picked: [] })), FILE_IDS);
});

// ---- AC-D1-MENU-3: a row that cannot run is disabled with the reason in words ----
const reasons = (out) => Object.fromEntries(out.items.map((i) => [i.id, i.disabled ?? null]));
const enabledExcept = (out, ...except) => {
  for (const i of out.items) if (!except.includes(i.id)) assert.equal(i.disabled ?? null, null, `${i.id} stays enabled`);
};

test("AC-D1-MENU-3 with a git change in a repo and every module in the layout, no row is disabled", async () => {
  for (const row of [FILE, FOLDER, ROOT_ROW]) enabledExcept(await build(row));
});

test("AC-D1-MENU-3 Open in Changes on a file with no git change says: No changes in this file", async () => {
  const out = await build(FILE, { repo: true, changed: false });
  assert.equal(item(out, "open-changes").disabled, "No changes in this file");
  enabledExcept(out, "open-changes");
});

test("AC-D1-MENU-3 Open in Changes outside a git repository says: Not a git repository", async () => {
  const out = await build(FILE, { repo: false, changed: false });
  assert.equal(item(out, "open-changes").disabled, "Not a git repository");
  enabledExcept(out, "open-changes");
});

test("AC-D1-MENU-3 Open in Changes when Changes is not in the layout says: Changes is not in this layout", async () => {
  const out = await build(FILE, { modules: ["files", "search", "git", "vault"] });
  assert.equal(item(out, "open-changes").disabled, "Changes is not in this layout");
  enabledExcept(out, "open-changes");
});

test("AC-D1-MENU-3 Find in folder when Search is not in the layout says: Search is not in this layout", async () => {
  for (const row of [FOLDER, ROOT_ROW]) {
    const out = await build(row, { modules: ["files", "changes", "git"] });
    assert.equal(item(out, "find").disabled, "Search is not in this layout", row.path || "root");
    enabledExcept(out, "find");
  }
});

test("AC-D1-MENU-3 a module missing from the layout disables only its own row", async () => {
  const noSearch = await build(FILE, { modules: ["files", "changes"] });
  assert.equal(item(noSearch, "history").disabled, "Git is not in this layout", "and Git is missing here too (D4b)");
  enabledExcept(noSearch, "history");
  const noChanges = await build(FOLDER, { modules: ["files", "search"] });
  enabledExcept(noChanges);
});

test("AC-D1-MENU-3 Paste stays enabled on a file, a folder and the root, in a repo or not", async () => {
  for (const row of [FILE, FOLDER, ROOT_ROW]) {
    for (const extra of [{ repo: false, changed: false }, { modules: ["files"] }]) assert.equal(item(await build(row, extra), "paste").disabled ?? null, null);
  }
});

// ---- AC-D1-MENU-4 (the words of the menu; the refusals before any host call are in the critical file) ----
test("AC-D1-MENU-4 on a remote space every row but the two path copies is disabled: Works on this Mac only", async () => {
  for (const [row, expected] of [[FILE, FILE_IDS], [FOLDER, FOLDER_IDS], [ROOT_ROW, ROOT_IDS]]) {
    const out = await build(row, { remote: true });
    assert.deepEqual(ids(out), expected);
    for (const i of out.items) {
      assert.equal(i.disabled ?? null, PATH_COPIES.includes(i.id) ? null : MAC_ONLY, `${row.path || "root"} ${i.id}`);
    }
  }
});

test("AC-D1-MENU-4 on a remote space the menu of several rows keeps the two path copies and disables Copy and Delete", async () => {
  const out = await build(PICKED[0], { remote: true, picked: PICKED });
  assert.deepEqual(reasons(out), { copy: MAC_ONLY, "copy-path": null, "copy-relative": null, delete: MAC_ONLY });
});

// ---- readTargets ----
test("AC-D1-MENU-2 readTargets reads a list of rows as the single readTarget does: path below the root, dir from the flag or the kind", async () => {
  const readTargets = need(await menu(), "readTargets");
  assert.deepEqual(readTargets([{ path: "src", dir: true }, { path: "b.js", dir: false }, { path: "c.js", kind: "file" }, { path: "d", kind: "dir" }]), [
    { path: "src", dir: true }, { path: "b.js", dir: false }, { path: "c.js", dir: false }, { path: "d", dir: true },
  ]);
});

test("AC-D1-MENU-2 readTargets refuses the whole list when one item is not a path below the root", async () => {
  const readTargets = need(await menu(), "readTargets");
  const good = { path: "a.js", dir: false };
  for (const bad of [{ path: "/etc/passwd", dir: false }, { path: "../x", dir: false }, { path: "a/../../x", dir: true }, { path: "a\0b", dir: false }, { path: 7 }, null, "a.js"]) {
    assert.equal(readTargets([good, bad]), null, JSON.stringify(bad));
  }
  for (const raw of [null, undefined, "a.js", 3, { path: "a.js" }]) assert.equal(readTargets(raw), null, String(raw));
});

// ---- AC-D1-MENU-6: the two requests ----
const STATE = (extra = {}) => ({ hidden: false, active: "files", modules: ALL, full: false, ...extra });
const NOW = 1700000000000;

test("AC-D1-MENU-6 findRequest: one request for Search with the absolute folder, fresh (at = now), and the route to Search", async () => {
  const findRequest = need(await menu(), "findRequest");
  const { routeModule } = await load("lib/panel.js");
  const out = findRequest({ root: ROOT, path: "src/lib", state: STATE(), now: NOW });
  assert.equal(out.ok, true);
  const { id, ...rest } = out.request;
  assert.equal(typeof id, "string");
  assert.ok(id.length > 0);
  assert.deepEqual(rest, { at: NOW, module: "search", folder: `${ROOT}/src/lib` });
  assert.deepEqual(out.commands, routeModule(STATE(), "search", null));
  assert.ok(out.commands.length > 0, "Search is not shown: the panel switches to it");
});

test("AC-D1-MENU-6 findRequest on the root row names the root itself", async () => {
  const findRequest = need(await menu(), "findRequest");
  const out = findRequest({ root: ROOT, path: "", state: STATE(), now: NOW });
  assert.equal(out.ok, true);
  assert.equal(out.request.folder, ROOT);
});

test("AC-D1-MENU-6 findRequest: no route commands when Search is the active module and shown", async () => {
  const findRequest = need(await menu(), "findRequest");
  const out = findRequest({ root: ROOT, path: "src", state: STATE({ active: "search" }), now: NOW });
  assert.equal(out.ok, true);
  assert.deepEqual(out.commands, []);
});

test("AC-D1-MENU-6 findRequest: a hidden panel is shown and Search is selected (the route of the rail)", async () => {
  const findRequest = need(await menu(), "findRequest");
  const { routeModule } = await load("lib/panel.js");
  for (const active of ["files", "search"]) {
    const state = STATE({ hidden: true, active });
    const out = findRequest({ root: ROOT, path: "src", state, now: NOW });
    assert.deepEqual(out.commands, routeModule(state, "search", null), active);
    assert.ok(out.commands.length > 0);
  }
});

test("AC-D1-MENU-6 findRequest: Search is not in the layout gives the reason and no request", async () => {
  const findRequest = need(await menu(), "findRequest");
  const out = findRequest({ root: ROOT, path: "src", state: STATE({ modules: ["files", "changes", "git"] }), now: NOW });
  assert.deepEqual(out, { ok: false, reason: "Search is not in this layout" });
});

test("AC-D1-MENU-6 changesRequest: one request for Changes with the absolute path of the file, fresh, and the route to Changes", async () => {
  const changesRequest = need(await menu(), "changesRequest");
  const { routeModule } = await load("lib/panel.js");
  const out = changesRequest({ root: ROOT, path: "src/a.js", state: STATE(), now: NOW });
  assert.equal(out.ok, true);
  const { id, ...rest } = out.request;
  assert.equal(typeof id, "string");
  assert.ok(id.length > 0);
  assert.deepEqual(rest, { at: NOW, module: "changes", path: `${ROOT}/src/a.js` });
  assert.deepEqual(out.commands, routeModule(STATE(), "changes", null));
  assert.ok(out.commands.length > 0);
});

test("AC-D1-MENU-6 changesRequest: no route commands when Changes is the active module and shown", async () => {
  const changesRequest = need(await menu(), "changesRequest");
  const out = changesRequest({ root: ROOT, path: "a.js", state: STATE({ active: "changes" }), now: NOW });
  assert.equal(out.ok, true);
  assert.deepEqual(out.commands, []);
  assert.equal(out.request.path, `${ROOT}/a.js`);
});

test("AC-D1-MENU-6 changesRequest: Changes is not in the layout gives the reason and no request", async () => {
  const changesRequest = need(await menu(), "changesRequest");
  const out = changesRequest({ root: ROOT, path: "a.js", state: STATE({ modules: ["files", "search"] }), now: NOW });
  assert.deepEqual(out, { ok: false, reason: "Changes is not in this layout" });
});

// ---- AC-D1-MENU-7: Reveal in Finder and Open with (argv: every path is its own argument) ----
const ODD = [`${ROOT}/a b.txt`, `${ROOT}/it's "q".txt`, `${ROOT}/$(x).txt`, `${ROOT}/-dash.txt`, `${ROOT}/new\nline.txt`, `${ROOT}/ñ 😀;ls.txt`];

test("AC-D1-MENU-7 revealArgs: /usr/bin/open -R with the absolute path as one argument", async () => {
  const revealArgs = need(await menu(), "revealArgs");
  for (const abs of ODD) assert.deepEqual(revealArgs(abs), ["/usr/bin/open", ["-R", abs]], abs);
});

test("AC-D1-MENU-7 the fixed app list has Default app, Visual Studio Code, Obsidian and TextEdit", async () => {
  const { APPS } = await menu();
  assert.ok(Array.isArray(APPS) && APPS.length >= 4);
  const text = JSON.stringify(APPS);
  for (const name of ["Default app", "Visual Studio Code", "Obsidian", "TextEdit"]) assert.ok(text.includes(name), name);
});

test("AC-D1-MENU-7 openArgs: the default app is /usr/bin/open <abs>; every other app is /usr/bin/open -a <app> <abs>; the path stays one argument", async () => {
  const { APPS, openArgs } = await menu();
  assert.equal(typeof openArgs, "function");
  let plain = 0;
  for (const app of APPS) {
    for (const abs of ODD) {
      const [cmd, args] = openArgs({ app, abs });
      assert.equal(cmd, "/usr/bin/open");
      assert.equal(args.at(-1), abs, "the path is the last argument, whole");
      assert.equal(args.filter((a) => a === abs).length, 1);
      if (args.length === 1) continue;
      assert.equal(args.length, 3, "-a <app path> <abs>");
      assert.equal(args[0], "-a");
      assert.equal(typeof args[1], "string");
      assert.ok(args[1].length > 0);
    }
    if (openArgs({ app, abs: ODD[0] })[1].length === 1) plain += 1;
  }
  assert.equal(plain, 1, "exactly one entry of the list is the default app");
});

test("AC-D1-MENU-7 openWithMenu: Default app is always a choice; an app that was not found is not", async () => {
  const { openWithMenu } = await menu();
  assert.equal(typeof openWithMenu, "function");
  const items = openWithMenu({ dir: false, installed: [] });
  assert.ok(Array.isArray(items) && items.length >= 1);
  const text = JSON.stringify(items);
  assert.ok(text.includes("Default app"));
  for (const name of ["Visual Studio Code", "Obsidian", "TextEdit"]) assert.ok(!text.includes(name), `${name} was not found`);
});
