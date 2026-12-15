// Wave B2, Vault tree menu (AC-B2-VLT-5, 13, 18). A right-click on a tree row (or on the empty tree area = the vault root) opens the
// shared popup (lib/menu-view.js openMenu) for the mod "sh-vault".
// Contract fixed here for the code author (mods/sh-vault/vault-model.js, pure, no herdr import):
//   noteMenu(kind, { remote = false } = {}) -> [{ id, label, disabled, checked, local }]   kind = "root" | "dir" | "note" (else [])
//     root: new-note "New note", new-folder "New folder", copy-path "Copy path" (local), copy-rel "Copy relative path" (local)
//     dir:  the root rows, then rename "Rename", delete "Delete"
//     note: copy-path, copy-rel, rename, delete
//     remote: rename and delete have `disabled` = a reason text that says "this Mac" (the root never has them); no row is hidden.
//   menuTexts(vault, rel) -> { "copy-path": absolute path, "copy-rel": rel without a leading "/" or "./" }  ("" for the vault root itself)
// main.js: right-click handler on every tree row (element id "note-<path>") and on the tree container (id "vault-tree", the root area):
//   openMenu(event, cx, { mod: "sh-vault", items: noteMenu(kind, { remote }), target: { path, kind }, texts: menuTexts(vault, path) }).
//   remote = the focused space has a `machine`. Popup rows post a request whose op is the item id and whose target is { path, kind }.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { realHost } from "./support/real-host.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const model = () => load("mods/sh-vault/vault-model.js");
const MENU_KEY = "slate-herdr.menu";

// ---- pure: the menu model ----

const row = (items, id) => items.find((i) => i.id === id);
const ids = (items) => items.map((i) => i.id);

test("AC-B2-VLT-5 a folder row and the vault root give New note, New folder and Copy path (Copy path is local); a note gives Copy path", async () => {
  const { noteMenu } = await model();
  for (const kind of ["dir", "root"]) {
    const items = noteMenu(kind);
    assert.deepEqual(ids(items).slice(0, 3), ["new-note", "new-folder", "copy-path"], kind);
    assert.deepEqual(items.slice(0, 3).map((i) => i.label), ["New note", "New folder", "Copy path"]);
    assert.equal(row(items, "copy-path").local, true);
    assert.ok(!row(items, "new-note").local && !row(items, "new-folder").local, "the writes are done by the module, not the popup");
  }
  assert.equal(ids(noteMenu("note"))[0], "copy-path");
  assert.equal(row(noteMenu("note"), "new-note"), undefined, "a note has no New note");
});

test("AC-B2-VLT-13 the full menus: folder = New note, New folder, Copy path, Copy relative path, Rename, Delete; note = Copy path, Copy relative path, Rename, Delete; root has no Rename and no Delete", async () => {
  const { noteMenu } = await model();
  assert.deepEqual(noteMenu("dir").map((i) => [i.id, i.label]), [
    ["new-note", "New note"], ["new-folder", "New folder"], ["copy-path", "Copy path"], ["copy-rel", "Copy relative path"], ["rename", "Rename"], ["delete", "Delete"],
  ]);
  assert.deepEqual(noteMenu("note").map((i) => [i.id, i.label]), [
    ["copy-path", "Copy path"], ["copy-rel", "Copy relative path"], ["rename", "Rename"], ["delete", "Delete"],
  ]);
  assert.deepEqual(noteMenu("root").map((i) => [i.id, i.label]), [
    ["new-note", "New note"], ["new-folder", "New folder"], ["copy-path", "Copy path"], ["copy-rel", "Copy relative path"],
  ]);
  for (const kind of ["dir", "note", "root"]) assert.equal(row(noteMenu(kind), "copy-rel").local, true, `${kind}: Copy relative path is local`);
  assert.ok(noteMenu("dir").every((i) => !i.disabled), "nothing is disabled in a local space");
});

test("AC-B2-VLT-13 in a remote space Rename and Delete are disabled with the reason in words; the other rows stay; the root has none to disable", async () => {
  const { noteMenu } = await model();
  for (const kind of ["dir", "note"]) {
    const items = noteMenu(kind, { remote: true });
    for (const id of ["rename", "delete"]) {
      const r = row(items, id);
      assert.ok(r, `${kind}: ${id} is still listed`);
      assert.equal(typeof r.disabled, "string");
      assert.match(r.disabled, /this Mac/i);
    }
    for (const r of items.filter((i) => !["rename", "delete"].includes(i.id))) assert.ok(!r.disabled, `${kind}: ${r.id} stays`);
  }
  assert.deepEqual(ids(noteMenu("root", { remote: true })), ["new-note", "new-folder", "copy-path", "copy-rel"]);
  assert.deepEqual(noteMenu("nothing"), []);
});

test("AC-B2-VLT-18 menuTexts: the absolute path, and the path relative to the vault with no leading / or ./", async () => {
  const { menuTexts } = await model();
  assert.deepEqual(menuTexts("/vaults/main", "02-Standards/Git Workflow.md"), {
    "copy-path": "/vaults/main/02-Standards/Git Workflow.md", "copy-rel": "02-Standards/Git Workflow.md",
  });
  assert.equal(menuTexts("/v", "sub")["copy-rel"], "sub");
  assert.equal(menuTexts("/v", "./a/b.md")["copy-rel"], "a/b.md");
  assert.equal(menuTexts("/v", "/a/b.md")["copy-rel"], "a/b.md");
  const rootTexts = menuTexts("/v", "");
  assert.equal(rootTexts["copy-path"], "/v");
  assert.doesNotMatch(rootTexts["copy-rel"], /^(\/|\.\/)/);
});

// ---- the module ----

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
const FILES = { "Alpha.md": "text of Alpha\n", "Beta.md": "text of Beta\n", "sub/Gamma.md": "text of Gamma\n", "02-Standards/Git Workflow.md": "git\n" };

async function boot({ remote = false } = {}) {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const k = await b2kit();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vb2-")));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault);
  for (const [rel, text] of Object.entries(FILES)) { mkdirSync(dirname(join(vault, rel)), { recursive: true }); writeFileSync(join(vault, rel), text); }
  const host = realHost({ root: base });
  k.state.exec = (cmd, args = [], opts = {}) => {
    k.counts.exec++; k.counts.execCalls.push([cmd, args]);
    if (cmd === "sh" && String(args[1]).includes("XDG_STATE_HOME")) return Promise.resolve({ code: 0, stdout: join(base, "state"), stderr: "" });
    return host.exec(cmd, args, opts);
  };
  k.state.readTextFile = async (p) => { k.counts.reads.push(p); return host.readTextFile(p); };
  k.state.writeTextFile = async (p, text, expected) => { k.counts.writes.push([p, text, expected]); return host.writeTextFile(p, text, expected); };
  k.state.shared["herdsidian.vault"] = vault;
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: join(base, "proj"), ...(remote ? { machine: "box" } : {}) }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: join(base, "proj") };
  const { default: Vault } = await load("mods/sh-vault/main.js");
  const view = new Vault();
  const cx = k.cx();
  view.init({}, cx);
  const m = { k, view, cx, vault, tree: null };
  m.draw = () => (m.tree = view.render(cx));
  m.settle = async (done, ms = 3000) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await sleep(25);
    }
  };
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.words = () => k.texts(m.tree);
  assert.ok(await m.settle((x) => x.words().includes("Alpha")), `the notes are listed; drawn: ${JSON.stringify(m.words())}`);
  return m;
}

// The popup as Herdr draws it from the overlay's props.
async function popup(m, overlay = m.k.state.overlays.at(-1)) {
  const { MenuPopup } = await load("lib/menu-view.js");
  const cx = m.k.cx();
  return { tree: MenuPopup.render(m.k.t, false, { overlay: overlay.id, menu: overlay.spec.props.menu }, cx), cx, overlay };
}
const rightClickOn = (m, id, position = { x: 40, y: 90 }) => {
  const node = m.node(id);
  assert.ok(node, `${id} is drawn`);
  const cx = m.k.cx();
  m.k.rightClick(node, { position }, cx);
  return { cx, overlay: m.k.state.overlays.at(-1), menu: m.k.state.overlays.at(-1)?.spec.props.menu };
};

test("AC-B2-VLT-5 a right-click on a folder row opens the popup at the pointer with the folder rows, Copy path as the absolute path", async () => {
  const m = await boot();
  const { cx, overlay, menu } = rightClickOn(m, "note-sub");
  assert.equal(m.k.state.overlays.length, 1);
  assert.equal(overlay.spec.mod, "sh-vault");
  assert.equal(overlay.spec.kind, "popup");
  assert.equal(overlay.spec.frame, "none");
  assert.equal(cx.stopped >= 1, true, "the click stops here (no row below reacts)");
  assert.deepEqual(menu.items.map((i) => i.id), ["new-note", "new-folder", "copy-path", "copy-rel", "rename", "delete"]);
  assert.deepEqual(menu.target, { path: "sub", kind: "dir" });
  assert.equal(menu.texts["copy-path"], join(m.vault, "sub"));
});

test("AC-B2-VLT-13 a right-click on a note row gives Copy path, Copy relative path, Rename, Delete for that note", async () => {
  const m = await boot();
  const { menu } = rightClickOn(m, "note-Alpha.md");
  assert.deepEqual(menu.items.map((i) => i.id), ["copy-path", "copy-rel", "rename", "delete"]);
  assert.deepEqual(menu.target, { path: "Alpha.md", kind: "note" });
  assert.equal(menu.texts["copy-path"], join(m.vault, "Alpha.md"));
  assert.equal(menu.texts["copy-rel"], "Alpha.md");
});

test("AC-B2-VLT-5 a right-click on the empty tree area is the vault root: New note, New folder, Copy path, Copy relative path (no Rename, no Delete)", async () => {
  const m = await boot();
  const { menu } = rightClickOn(m, "vault-tree");
  assert.deepEqual(menu.items.map((i) => i.id), ["new-note", "new-folder", "copy-path", "copy-rel"]);
  assert.deepEqual(menu.target, { path: "", kind: "root" });
  assert.equal(menu.texts["copy-path"], m.vault);
});

test("AC-B2-VLT-18 Copy relative path is relative to the vault with no leading / or ./, for a note in a folder with spaces", async () => {
  const m = await boot();
  m.k.press(m.node("note-02-Standards"), {}, m.cx);
  assert.ok(await m.settle((x) => x.node("note-02-Standards/Git Workflow.md") !== null), "the folder opens");
  const { menu } = rightClickOn(m, "note-02-Standards/Git Workflow.md");
  assert.equal(menu.texts["copy-rel"], "02-Standards/Git Workflow.md");
  assert.equal(menu.texts["copy-path"], join(m.vault, "02-Standards/Git Workflow.md"));
  const { cx, tree } = await popup(m);
  const copy = m.k.walk(tree).find((n) => n.nodeId === "menu-copy-rel");
  assert.ok(copy, "the popup has the Copy relative path row");
  m.k.press(copy, {}, cx);
  assert.deepEqual(cx.clipboard, ["02-Standards/Git Workflow.md"], "the clipboard gets the relative path");
  assert.ok(m.k.state.closed.includes(m.k.state.overlays[0].id), "the popup closes");
  assert.equal(m.k.state.shared[MENU_KEY], undefined, "a copy is local: no request is posted");
});

test("AC-B2-VLT-5 Copy path in the popup puts the absolute path on the clipboard", async () => {
  const m = await boot();
  rightClickOn(m, "note-Beta.md");
  const { cx, tree } = await popup(m);
  m.k.press(m.k.walk(tree).find((n) => n.nodeId === "menu-copy-path"), {}, cx);
  assert.deepEqual(cx.clipboard, [join(m.vault, "Beta.md")]);
});

test("AC-B2-VLT-5 a popup row that writes (New note, New folder, Rename, Delete) posts one request with the op and the clicked target", async () => {
  const m = await boot();
  for (const [row, op, target] of [["note-sub", "new-note", { path: "sub", kind: "dir" }], ["note-sub", "new-folder", { path: "sub", kind: "dir" }],
    ["note-Alpha.md", "rename", { path: "Alpha.md", kind: "note" }], ["note-Alpha.md", "delete", { path: "Alpha.md", kind: "note" }], ["vault-tree", "new-note", { path: "", kind: "root" }]]) {
    m.k.state.shared[MENU_KEY] = undefined;
    rightClickOn(m, row);
    const { cx, tree } = await popup(m);
    m.k.press(m.k.walk(tree).find((n) => n.nodeId === `menu-${op}`), {}, cx);
    const request = m.k.state.shared[MENU_KEY];
    assert.equal(request.mod, "sh-vault");
    assert.equal(request.op, op);
    assert.deepEqual(request.target, target);
    assert.ok(!("text" in request) && JSON.stringify(request).length < 300, "ids and paths only");
  }
});

test("AC-B2-VLT-13 in a remote space the popup shows Rename and Delete disabled with the reason, and a press on them posts nothing and keeps the popup", async () => {
  const m = await boot({ remote: true });
  const { menu } = rightClickOn(m, "note-Alpha.md");
  for (const id of ["rename", "delete"]) {
    const item = menu.items.find((i) => i.id === id);
    assert.ok(item, id);
    assert.equal(typeof item.disabled, "string");
    assert.match(item.disabled, /this Mac/i);
  }
  const { cx, tree } = await popup(m);
  for (const id of ["rename", "delete"]) {
    const node = m.k.walk(tree).find((n) => n.nodeId === `menu-${id}`);
    assert.ok(m.k.has(node, "opacity", 0.7), `${id} is drawn at 70 %`);
    m.k.press(node, {}, cx);
  }
  assert.equal(m.k.state.shared[MENU_KEY], undefined, "nothing posted");
  assert.deepEqual(m.k.state.closed, [], "the popup stays");
  const folder = rightClickOn(m, "note-sub");
  assert.ok(folder.menu.items.find((i) => i.id === "new-note" && !i.disabled), "New note is not disabled");
});
