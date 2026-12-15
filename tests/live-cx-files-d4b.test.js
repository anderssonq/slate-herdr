// D4b live cx for Files (AC-D4-FH-1, R137, R139, R141): the row "History of this file" of the tree menu, through mods/sh-files on the harness of
// Wave B2 (tests/support/files-b2-harness.js: ids, fake host). Contract FIXED HERE (the unit side is in tests/git-file-log.test.js):
//   - the menu of a file row has the row { id: "history", label: "History of this file" } right after "open-changes" (popup row `menu-history`);
//     its press posts one request for this mod, { op: "history", target: { path, dir: false } }, as every row that is not a copy does.
//   - the request run by the module writes shared("slate-herdr.open") = { id, at, module: "git", historyOf: <absolute path> } with `at` from
//     Date.now(), and shows Git (layout.select of the child "git") unless it is shown already. It runs once.
//   - a remote space draws no tree (its dimmed row is in files-d1-menu); a posted request writes nothing. A folder, the root: no row, and a posted request for a folder
//     writes nothing. Git not in the layout: the row is dimmed "Git is not in this layout" (a press posts nothing); a posted request writes nothing and the words are drawn.
//     A path that leaves the folder shown writes nothing. A folder that is no repo does not dim the row (R141): Git says the words of FH-2.
// TIME: Date.now() is FROZEN in this file; the harness waits on real tasks only.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { boot, cleanup } from "./support/files-b2-harness.js";

after(cleanup);
const NOW = Date.now();
Date.now = () => NOW;

const MENU_KEY = "slate-herdr.menu";
const OPEN_KEY = "slate-herdr.open";
const idsOf = (pop) => pop.items.map((i) => i.id);
const tree = (over = {}) => boot({ files: { "a.js": "hello\n", "src/main.js": "main\n" }, ...over });
const post = (h, target, op = "history") => { h.state.shared[MENU_KEY] = { id: `m${Math.random().toString(36).slice(2)}`, at: NOW, mod: "sh-files", op, target }; };
const selects = (h, id) => h.state.runs.filter(([name, args]) => name === "layout.select" && args?.child === id);
const withModules = (h, modules, active = "files") => {
  h.state.layout = {
    id: "root", type: "row", children: [
      { id: "work", type: "column", children: [] },
      { id: "side-panel", type: "row", hidden: false, children: [{ id: "side-body", type: "stack", active, children: modules.map((id) => ({ id, type: "block" })) }] },
      { id: "rail", type: "block" },
    ],
  };
};

test("AC-D4-FH-1 the menu of a file has History of this file right after Open in Changes; its press posts one request for this mod and nothing else", async () => {
  const h = await tree();
  h.rightClick(h.require("file-a.js"));
  const pop = await h.popup();
  const ids = idsOf(pop);
  assert.equal(ids[ids.indexOf("open-changes") + 1], "history", ids.join("|"));
  const row = pop.items.find((i) => i.id === "history");
  assert.deepEqual([row.label, row.disabled ?? null, Boolean(row.local)], ["History of this file", null, false]);
  h.pressNode(pop.require("menu-history"), { click_count: 1 });
  const request = h.state.shared[MENU_KEY];
  assert.deepEqual([request.mod, request.op, request.target], ["sh-files", "history", { path: "a.js", dir: false }]);
  assert.equal(h.state.shared[OPEN_KEY], undefined, "the popup only posts: the module runs it");
  assert.deepEqual(h.state.closed, [pop.overlay.id]);
});

test("AC-D4-FH-1 R137 the request is run once: the open request of Git with the absolute path, a fresh time and an id, and Git is shown", async () => {
  const h = await tree();
  await h.click("src");
  await h.menu("src/main.js", "history");
  const req = h.state.shared[OPEN_KEY];
  assert.deepEqual(Object.keys(req).sort(), ["at", "historyOf", "id", "module"]);
  assert.equal(req.module, "git");
  assert.equal(req.historyOf, h.abs("src/main.js"));
  assert.equal(req.at, NOW);
  assert.ok(typeof req.id === "string" && req.id.length > 0);
  assert.equal(selects(h, "git").length, 1, "Git is shown");
  await h.redraw();
  await h.redraw();
  assert.equal(h.state.shared[OPEN_KEY].id, req.id, "the same request");
  assert.equal(selects(h, "git").length, 1, "it ran once");
});

test("AC-D4-FH-1 when Git is shown already the request is written and nothing is shown again", async () => {
  const h = await tree();
  withModules(h, ["files", "search", "changes", "git", "vault"], "git");
  await h.menu("a.js", "history");
  assert.equal(h.state.shared[OPEN_KEY]?.historyOf, h.abs("a.js"));
  assert.equal(selects(h, "git").length, 0);
});

test("AC-D4-FH-1 a remote space draws no tree (the dimmed row is in files-d1-menu); a posted request writes nothing and shows nothing", async () => {
  const h = await tree({ remote: true });
  assert.equal(h.node("file-a.js"), null, "no tree to right-click");
  post(h, { path: "a.js", dir: false });
  await h.redraw();
  await h.redraw();
  assert.equal(h.state.shared[OPEN_KEY], undefined);
  assert.equal(selects(h, "git").length, 0);
});

test("AC-D4-FH-1 a folder and the root have no row, and a request for a folder writes nothing", async () => {
  const h = await tree();
  h.rightClick(h.require("file-src"));
  assert.ok(!idsOf(await h.popup()).includes("history"));
  post(h, { path: "src", dir: true });
  await h.redraw();
  await h.redraw();
  assert.equal(h.state.shared[OPEN_KEY], undefined);
  assert.equal(selects(h, "git").length, 0);
});

test("AC-D4-FH-1 a layout without Git: the row is dimmed Git is not in this layout, its press posts nothing, and a posted request writes nothing and says why", async () => {
  const h = await tree();
  withModules(h, ["files", "search", "changes", "vault"]);
  h.rightClick(h.require("file-a.js"));
  const pop = await h.popup();
  assert.equal(pop.items.find((i) => i.id === "history")?.disabled, "Git is not in this layout");
  h.pressNode(pop.require("menu-history"), { click_count: 1 });
  assert.equal(h.state.shared[MENU_KEY], undefined, "a dimmed row posts nothing");
  assert.deepEqual(h.state.closed, [], "and the popup stays");
  post(h, { path: "a.js", dir: false });
  await h.redraw();
  await h.redraw();
  assert.equal(h.state.shared[OPEN_KEY], undefined);
  assert.equal(selects(h, "git").length, 0);
  assert.ok(h.shows("Git is not in this layout"), h.texts().join("|"));
});

test("AC-D4-FH-1 a path that leaves the folder shown writes no request", async () => {
  const h = await tree();
  for (const path of ["../x.js", "/etc/hosts", "a/../../x", "a\0b"]) {
    post(h, { path, dir: false });
    await h.redraw();
    await h.redraw();
    assert.equal(h.state.shared[OPEN_KEY], undefined, JSON.stringify(path));
  }
});
