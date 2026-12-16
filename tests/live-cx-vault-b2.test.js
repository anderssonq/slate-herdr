// R26 live cx for the Wave B2 Vault (AC-B2-VLT-1 to 18): every new handler runs through tests/support/live-cx.js. init, every render and
// every handler get a cx that dies when the call returns (Herdr throws "stale context" when a kept one is used later); a task from cx.spawn
// gets the long-lived cx. The module runs on a real scratch vault (real exec, real reads and writes; the Trash is realHost's FakeTrash).
// Handlers covered: section collapse, Maximize (icon and double click), divider drag, Views and Sort buttons, tree right-click, popup rows,
// the name prompt (OK, Cancel, Enter), the delete card (Move to Trash, Cancel), the unsaved question, Properties toggle, reader link click.
// Contract fixed here for the code author (on top of the contracts in vault-b2-*.test.js):
//   Menu requests (shared "slate-herdr.menu", mod "sh-vault", fresh and never replayed) run from render:
//     new-note / new-folder with target { path, kind } -> a name prompt: an Input bound to `view.nameInput`, the folder label (lib/note-name.js
//       folderLabel: "in sub", "in the vault root") and, for a folder, the words "Name the folder"; Buttons "name-ok" ("OK") and "name-cancel"
//       ("Cancel"); the Input's "submit" event is OK. A refused name shows its reason as text and keeps the prompt (and the typed text).
//     rename -> the same prompt, `nameInput` prefilled with the name (a note without .md), same Buttons.
//     delete -> a confirm card with the item name, for a folder "and N items inside", Buttons "delete-confirm" ("Move to Trash") and "delete-cancel" ("Cancel").
//     Nothing runs before the press: no write, no mkdir, no mv, no trash.
//   Open note with unsaved edits and a request that deletes or renames it (or a folder that holds it): the existing question "Unsaved changes." with the
//     Buttons "vault-ask-save", "vault-ask-discard", "vault-ask-cancel" comes first; Save writes, then the card or prompt opens; Discard drops the edits,
//     then it opens; Cancel stops and writes nothing. A request for another item opens at once.
//   A request in a remote space (the focused space has `machine`) opens nothing and says "this Mac" in words.
//   After a delete or a rename the tree lists again; the open note that was renamed (or whose folder was renamed) stays open under the new path and the
//   Vault says "Links to this note were not updated."; a deleted open note closes.
//   R31: typing again while a save runs must not drop the deferred action: the question shows again when the save ends.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { realHost } from "./support/real-host.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });

const KEY = "slate-herdr.sections.vault";
// R90: the Note starts collapsed with no record. Tests that collapse or fold Notes start from an open record, seeded before the first press.
const OPEN = { v: 1, sizes: {}, collapsed: [], hidden: ["graph"], max: null, before: null, epoch: 0 }; // Graph is hidden by default
const MENU_KEY = "slate-herdr.menu";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
const FILES = { "Alpha.md": "text of Alpha [[Beta]]\n", "Beta.md": "text of Beta\n", "sub/Gamma.md": "text of Gamma\n" };

async function boot({ files = FILES, remote = false, trash = "ok", noVault = false } = {}) {
  errors.length = 0;
  const { b2kit } = await load("tests/support/b2-kit.js");
  const { during } = await load("tests/support/live-cx.js");
  const k = await b2kit();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vlx-")));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault);
  for (const [rel, text] of Object.entries(files)) { mkdirSync(dirname(join(vault, rel)), { recursive: true }); writeFileSync(join(vault, rel), text); }
  const host = realHost({ root: base, trash });
  k.state.exec = (cmd, args = [], opts = {}) => {
    k.counts.exec++; k.counts.execCalls.push([cmd, args]);
    if (cmd === "sh" && String(args[1]).includes("XDG_STATE_HOME")) return Promise.resolve({ code: 0, stdout: join(base, "state"), stderr: "" });
    return host.exec(cmd, args, opts);
  };
  k.state.readTextFile = async (p) => { k.counts.reads.push(p); return host.readTextFile(p); };
  k.state.writeTextFile = async (p, text, expected) => { k.counts.writes.push([p, text, expected]); return host.writeTextFile(p, text, expected); };
  if (!noVault) k.state.shared["herdsidian.vault"] = vault;
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: join(base, "proj"), ...(remote ? { machine: "box" } : {}) }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: join(base, "proj") };
  const { default: Vault } = await load("mods/sh-vault/main.js");
  const view = new Vault();
  const cx = k.cx();
  cx.spawn = (task) => { k.counts.spawns++; return Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); }); };
  during(cx, (c) => view.init({}, c));
  const m = { k, view, cx, during, vault, base, host, tree: null };
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.words = () => k.texts(m.tree);
  m.inputs = () => k.walk(m.tree).filter((n) => n.kind === "input").length;
  m.group = () => k.groups(m.tree)[0] ?? null;
  m.record = () => k.state.shared[KEY];
  m.settle = async (done, ms = 4000) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await sleep(25);
    }
  };
  // A press as Herdr delivers it: the element's handler, run with a cx that dies when the handler returns.
  m.press = (id, event = {}) => {
    const node = m.node(id);
    assert.ok(node && k.handlerOf(node), `a pressable "${id}" is drawn; ids: ${JSON.stringify(k.walk(m.tree).map((n) => n.nodeId).filter(Boolean).slice(0, 60))}`);
    during(cx, (c) => k.handlerOf(node)(event, c));
    m.draw();
  };
  m.rightClick = (id, position = { x: 40, y: 90 }) => {
    const node = m.node(id);
    assert.ok(node, `${id} is drawn`);
    during(cx, (c) => k.rightClick(node, { position }, c));
    return k.state.overlays.at(-1);
  };
  m.popupPress = async (itemId, overlay = k.state.overlays.at(-1)) => {
    const { MenuPopup } = await load("lib/menu-view.js");
    const pcx = k.cx();
    const tree = during(pcx, (c) => MenuPopup.render(k.t, false, { overlay: overlay.id, menu: overlay.spec.props.menu }, c));
    const row = k.walk(tree).find((n) => n.nodeId === `menu-${itemId}`);
    assert.ok(row, `the popup has the row ${itemId}`);
    during(pcx, (c) => k.handlerOf(row)({}, c));
    return pcx;
  };
  m.post = async (op, target, over = {}, until = null) => {
    const { menuRequest } = await load("lib/menu.js");
    k.state.shared[MENU_KEY] = { ...menuRequest({ mod: "sh-vault", op, target, now: Date.now() }), ...over };
    m.draw();
    await sleep(150);
    m.draw();
    // Wait for the outcome the caller expects (its next assert still judges it); with none, wait for a draw that no longer changes.
    let last = null;
    await m.settle(until ?? ((x) => { const now = JSON.stringify(x.words()); const same = now === last; last = now; return same; }), until ? 4000 : 1000);
  };
  m.type = (text) => { during(cx, (c) => view.nameInput.set_value(text)); };
  m.open = async (path) => {
    m.press(`note-${path}`);
    assert.ok(await m.settle((x) => x.view.note === path && x.view.text !== ""), `${path} opens`);
  };
  m.edit = async (text) => {
    m.press("vault-edit");
    m.draw();
    assert.ok(view.editor, "the editor is open");
    during(cx, (c) => view.editor.type(text, c));
    m.draw();
    assert.equal(view.dirty, true, "the note has unsaved edits");
  };
  m.inVault = (rel) => join(vault, rel);
  m.trashed = () => k.counts.execCalls.filter(([c, a]) => /(^|\/)trash$/i.test(c) || a.some((x) => /(^|\/)trash$/i.test(String(x))));
  m.moved = () => k.counts.execCalls.filter(([c, a]) => /\bmv\b/.test([c, ...a].join(" ")));
  m.has = (part) => m.words().some((w) => w.includes(part));
  if (!noVault) assert.ok(await m.settle((x) => x.words().includes("Alpha")), `the notes are listed; drawn: ${JSON.stringify(m.words())}`);
  return m;
}
const noStale = (m) => {
  const all = [...errors.map((e) => String(e?.message ?? e)), ...m.words()];
  assert.deepEqual(all.filter((s) => /stale context/i.test(s)), [], "no stale-context error raised, swallowed or shown");
  assert.deepEqual(errors.map((e) => String(e?.message ?? e)), [], "no unhandled rejection");
};

// ---- sections ----

test("AC-B2-VLT-2 R26 sections: collapse, Maximize (icon and double click) and a divider drag run with a cx that dies and store the record", async () => {
  const m = await boot();
  m.k.state.shared[KEY] = OPEN;
  await m.open("Alpha.md"); // with no note open the Note is folded and its Maximize is off
  m.press("notes");
  assert.deepEqual(m.record().collapsed, ["notes"]);
  m.draw();
  assert.equal(m.node("vault-tree"), null, "collapsed");
  m.press("notes");
  assert.deepEqual(m.record().collapsed, []);
  m.draw();
  m.press("max-note");
  assert.equal(m.record().max, "note");
  m.draw();
  m.press("max-note");
  assert.equal(m.record().max, null);
  m.draw();
  m.press("notes", { click_count: 2 });
  assert.equal(m.record().max, "notes");
  m.draw();
  m.press("max-notes");
  assert.equal(m.record().max, null);
  m.draw();
  m.during(m.cx, (c) => m.k.dragEnd(m.group(), [250, 300], c));
  assert.equal(m.record().sizes.notes, 250);
  m.draw();
  assert.equal(m.group().arg, `vault-stack-${m.record().epoch}`);
  noStale(m);
});

test("AC-B2-VLT-4 AC-B2-VLT-8 R26 Views and Sort: the buttons open popups and the popup rows (cx that dies) turn Graph on and store the order", async () => {
  const m = await boot();
  m.press("vault-views", { position: { x: 300, y: 40 } });
  assert.equal(m.k.state.overlays.length, 1);
  await m.popupPress("view-graph");
  m.draw();
  assert.ok(m.node("graph"), "Graph is drawn");
  assert.deepEqual(m.record().hidden, []);
  m.press("vault-sort", { position: { x: 300, y: 60 } });
  await m.popupPress("sort-alphabetical");
  m.draw();
  assert.equal(m.k.state.shared["slate-herdr.vault.sort"], "alphabetical");
  noStale(m);
});

// ---- the tree menu ----

test("AC-B2-VLT-5 AC-B2-VLT-18 R26 tree menu: right-click, a Copy row and a New note row run with a cx that dies; the request opens the prompt on the next render", async () => {
  const m = await boot();
  const overlay = m.rightClick("note-sub");
  assert.equal(overlay.spec.props.menu.target.path, "sub");
  const pcx = await m.popupPress("copy-rel", overlay);
  assert.deepEqual(pcx.clipboard, ["sub"]);
  m.rightClick("note-sub");
  await m.popupPress("new-note");
  assert.equal(m.inputs(), 0, "the prompt opens from render, not in the popup");
  m.draw();
  assert.equal(m.inputs(), 1, "a name prompt is drawn");
  assert.ok(m.has("in sub"), `the prompt names the folder; drawn: ${JSON.stringify(m.words())}`);
  noStale(m);
});

// ---- New note and New folder ----

test("AC-B2-VLT-6 R26 New note: the name is made in the clicked folder, create-only, and opens in the reader", async () => {
  const m = await boot();
  await m.post("new-note", { path: "sub", kind: "dir" }, {}, (x) => x.inputs() === 1);
  assert.equal(m.inputs(), 1);
  m.type("Fresh");
  m.press("name-ok");
  assert.ok(await m.settle((x) => x.view.note === "sub/Fresh.md"), `the new note opens; note: ${m.view.note}`);
  assert.equal(readFileSync(m.inVault("sub/Fresh.md"), "utf8"), "");
  assert.deepEqual(m.k.counts.writes.map(([p, , prev]) => [p, prev]), [[m.inVault("sub/Fresh.md"), null]]);
  assert.equal(m.inputs(), 0, "the prompt closes");
  noStale(m);
});

test("AC-B2-VLT-6 R26 New note: an empty name makes the next Untitled N; the header button opens the prompt for the vault root", async () => {
  const m = await boot();
  m.press("vault-new");
  m.draw();
  assert.equal(m.inputs(), 1);
  assert.ok(m.has("in the vault root"), `drawn: ${JSON.stringify(m.words())}`);
  m.type("");
  m.press("name-ok");
  assert.ok(await m.settle((x) => existsSync(x.inVault("Untitled.md"))), "Untitled.md is made");
  m.press("vault-new");
  m.draw();
  m.type("   ");
  m.during(m.cx, (c) => m.view.nameInput.fire("submit", {}, c));
  assert.ok(await m.settle((x) => existsSync(x.inVault("Untitled 2.md"))), "Enter does the same as OK: Untitled 2.md");
  noStale(m);
});

test("AC-B2-VLT-6 AC-B2-VLT-7 R26 New note: a refused name shows its reason and keeps the prompt; nothing is written; a good name then works", async () => {
  const m = await boot();
  await m.post("new-note", { path: "", kind: "root" }, {}, (x) => x.inputs() === 1);
  for (const [typed, reason] of [["a/b", /\//], ["..", /\.\./], ["Beta", /already exists|taken/i], ["beta", /already exists|taken/i]]) {
    m.type(typed);
    m.press("name-ok");
    assert.ok(await m.settle((x) => reason.test(x.words().join(" "))), `${typed}: the reason shows; drawn: ${JSON.stringify(m.words())}`);
    assert.equal(m.inputs(), 1, `${typed}: the prompt stays`);
  }
  assert.deepEqual(m.k.counts.writes, [], "nothing was written");
  assert.deepEqual(readdirSync(m.vault).sort(), ["Alpha.md", "Beta.md", "sub"]);
  m.type("Good");
  m.press("name-ok");
  assert.ok(await m.settle((x) => x.view.note === "Good.md"), "the prompt still works");
  noStale(m);
});

test("AC-B2-VLT-6 R26 New note: Cancel closes the prompt and writes nothing", async () => {
  const m = await boot();
  await m.post("new-note", { path: "", kind: "root" }, {}, (x) => x.inputs() === 1);
  m.type("Never");
  m.press("name-cancel");
  m.draw();
  assert.equal(m.inputs(), 0);
  await sleep(100);
  assert.deepEqual(m.k.counts.writes, []);
  assert.equal(existsSync(m.inVault("Never.md")), false);
  noStale(m);
});

test("AC-B2-VLT-7 R26 New folder: the prompt says Name the folder; OK makes the folder (mkdir without -p); an existing name, any case, is refused", async () => {
  const m = await boot();
  await m.post("new-folder", { path: "", kind: "root" }, {}, (x) => x.inputs() === 1);
  assert.ok(m.has("Name the folder"), `drawn: ${JSON.stringify(m.words())}`);
  for (const typed of ["SUB", "a/b", ".."]) {
    m.type(typed);
    m.press("name-ok");
    await sleep(150);
    m.draw();
    assert.equal(m.inputs(), 1, `${typed}: the prompt stays`);
  }
  assert.ok(m.words().some((w) => /\.\./.test(w)), "the last reason shows");
  assert.deepEqual(readdirSync(m.vault).sort(), ["Alpha.md", "Beta.md", "sub"], "nothing was made");
  m.type("Made");
  m.press("name-ok");
  assert.ok(await m.settle((x) => existsSync(x.inVault("Made")) && x.node("note-Made") !== null), "the folder exists and the tree shows it");
  assert.equal(m.inputs(), 0);
  const mkdirs = m.k.counts.execCalls.filter(([c]) => /(^|\/)mkdir$/.test(c));
  assert.ok(mkdirs.length >= 1 && mkdirs.every(([, a]) => !a.includes("-p")), "mkdir never has -p");
  noStale(m);
});

// ---- Delete ----

test("AC-B2-VLT-14 R26 Delete: the request opens a confirm card and runs nothing; Cancel closes it; Move to Trash sends /usr/bin/trash -s <absolute path>", async () => {
  const m = await boot();
  await m.post("delete", { path: "Alpha.md", kind: "note" }, {}, (x) => x.words().includes("Move to Trash"));
  const words = m.words();
  assert.ok(words.includes("Move to Trash") && words.includes("Cancel"), `the card is drawn; drawn: ${JSON.stringify(words)}`);
  assert.ok(words.join(" ").includes("Alpha"), "the card names the item");
  assert.deepEqual(m.trashed(), [], "nothing runs before the press");
  m.press("delete-cancel");
  m.draw();
  assert.ok(!m.words().includes("Move to Trash"));
  assert.deepEqual(m.trashed(), []);
  assert.equal(existsSync(m.inVault("Alpha.md")), true);
  await m.post("delete", { path: "Alpha.md", kind: "note" }, {}, (x) => x.words().includes("Move to Trash"));
  m.press("delete-confirm");
  assert.ok(await m.settle((x) => !existsSync(x.inVault("Alpha.md")) && x.node("note-Alpha.md") === null), "Alpha is gone from the vault and from the tree");
  assert.deepEqual(m.trashed(), [["/usr/bin/trash", ["-s", m.inVault("Alpha.md")]]]);
  assert.equal(readdirSync(join(m.base, "FakeTrash")).length, 1);
  const bad = m.k.counts.execCalls.filter(([c, a]) => /(^|\/)(rm|unlink|rmdir)$/.test(c) || a.some((x) => /(^|[\s;/])(rm|unlink|rmdir)\s/.test(String(x))));
  assert.deepEqual(bad, [], "never rm or unlink");
  assert.ok(!m.words().includes("Move to Trash"), "the card closes");
  noStale(m);
});

test("AC-B2-VLT-14 R26 Delete: a folder's card says how many items it holds; two requests in a row show one card and trash nothing", async () => {
  const m = await boot();
  await m.post("delete", { path: "sub", kind: "dir" }, {}, (x) => x.words().includes("Move to Trash"));
  assert.ok(/and 1 item inside/.test(m.words().join(" ")), `the card counts the items; drawn: ${JSON.stringify(m.words())}`);
  await m.post("delete", { path: "sub", kind: "dir" }, {}, (x) => x.words().includes("Move to Trash"));
  m.draw();
  assert.equal(m.words().filter((w) => w === "Move to Trash").length, 1, "one card");
  assert.deepEqual(m.trashed(), []);
  m.press("delete-confirm");
  assert.ok(await m.settle((x) => !existsSync(x.inVault("sub"))), "the folder is gone");
  assert.deepEqual(m.trashed(), [["/usr/bin/trash", ["-s", m.inVault("sub")]]]);
  noStale(m);
});

test("AC-B2-VLT-14 R26 Delete: the open note that is deleted closes; a Trash that leaves the item says so in words", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  await m.post("delete", { path: "Alpha.md", kind: "note" }, {}, (x) => x.words().includes("Move to Trash"));
  m.press("delete-confirm");
  assert.ok(await m.settle((x) => !existsSync(x.inVault("Alpha.md"))));
  assert.equal(m.view.note, null, "the reader closes");
  noStale(m);
  const stuck = await boot({ trash: "stuck" });
  await stuck.post("delete", { path: "Beta.md", kind: "note" }, {}, (x) => x.words().includes("Move to Trash"));
  stuck.press("delete-confirm");
  assert.ok(await stuck.settle((x) => /still/i.test(x.words().join(" "))), `the reason shows; drawn: ${JSON.stringify(stuck.words())}`);
  assert.equal(existsSync(stuck.inVault("Beta.md")), true);
  noStale(stuck);
});

test("AC-B2-VLT-13 AC-B2-VLT-14 R26 a remote space: Delete and Rename requests open no card or prompt, say why, and run nothing", async () => {
  const m = await boot({ remote: true });
  for (const op of ["delete", "rename"]) {
    await m.post(op, { path: "Alpha.md", kind: "note" });
    assert.ok(m.words().some((w) => /this Mac/i.test(w)), `${op}: the reason is in words; drawn: ${JSON.stringify(m.words())}`);
    assert.ok(!m.words().includes("Move to Trash"));
    assert.equal(m.inputs(), 0);
  }
  await sleep(100);
  assert.deepEqual(m.trashed(), []);
  assert.deepEqual(m.moved(), []);
  assert.equal(existsSync(m.inVault("Alpha.md")), true);
  noStale(m);
});

// ---- the unsaved question (AC-B2-VLT-15) ----

test("AC-B2-VLT-15 R26 Delete of the open note with unsaved edits: the question comes first; Cancel stops and writes nothing", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  await m.edit("my unsaved edit");
  await m.post("delete", { path: "Alpha.md", kind: "note" }, {}, (x) => x.words().includes("Unsaved changes."));
  assert.ok(m.words().includes("Unsaved changes."), `the question is drawn; drawn: ${JSON.stringify(m.words())}`);
  assert.ok(!m.words().includes("Move to Trash"), "the card waits for the answer");
  assert.deepEqual(m.trashed(), []);
  m.press("vault-ask-cancel");
  m.draw();
  assert.ok(!m.words().includes("Unsaved changes.") && !m.words().includes("Move to Trash"), "Cancel stops the action");
  assert.deepEqual(m.k.counts.writes, [], "nothing was written");
  assert.equal(m.view.dirty, true, "the edits are still there");
  assert.equal(readFileSync(m.inVault("Alpha.md"), "utf8"), "text of Alpha [[Beta]]\n");
  assert.deepEqual(m.trashed(), []);
  noStale(m);
});

test("AC-B2-VLT-15 R26 Delete with unsaved edits: Discard drops them and shows the card; Save writes them first, then shows the card", async () => {
  const d = await boot();
  await d.open("Alpha.md");
  await d.edit("edit to drop");
  await d.post("delete", { path: "Alpha.md", kind: "note" }, {}, (x) => x.words().includes("Unsaved changes."));
  d.press("vault-ask-discard");
  assert.ok(await d.settle((x) => x.words().includes("Move to Trash")), `the card follows Discard; drawn: ${JSON.stringify(d.words())}`);
  assert.deepEqual(d.k.counts.writes, [], "Discard writes nothing");
  assert.deepEqual(d.trashed(), [], "and trashes nothing yet");
  noStale(d);
  const s = await boot();
  await s.open("Alpha.md");
  await s.edit("edit to keep");
  await s.post("delete", { path: "Alpha.md", kind: "note" }, {}, (x) => x.words().includes("Unsaved changes."));
  s.press("vault-ask-save");
  assert.ok(await s.settle((x) => x.words().includes("Move to Trash")), `the card follows Save; drawn: ${JSON.stringify(s.words())}`);
  assert.deepEqual(s.k.counts.writes, [[s.inVault("Alpha.md"), "edit to keep", "text of Alpha [[Beta]]\n"]], "one compare-and-swap write");
  assert.deepEqual(s.trashed(), []);
  noStale(s);
});

test("AC-B2-VLT-15 R26 unsaved edits in a note that is not touched do not ask; a folder that holds the open note does", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  await m.edit("unsaved");
  await m.post("delete", { path: "Beta.md", kind: "note" }, {}, (x) => x.words().includes("Move to Trash"));
  assert.ok(m.words().includes("Move to Trash"), "another note: the card opens at once");
  assert.ok(!m.words().includes("Unsaved changes."));
  m.press("delete-cancel");
  noStale(m);
  const g = await boot();
  g.press("note-sub");
  assert.ok(await g.settle((x) => x.node("note-sub/Gamma.md") !== null));
  await g.open("sub/Gamma.md");
  await g.edit("unsaved in the folder");
  await g.post("delete", { path: "sub", kind: "dir" }, {}, (x) => x.words().includes("Unsaved changes."));
  assert.ok(g.words().includes("Unsaved changes."), `the folder holds the open note: the question first; drawn: ${JSON.stringify(g.words())}`);
  assert.ok(!g.words().includes("Move to Trash"));
  await g.post("rename", { path: "sub", kind: "dir" });
  assert.equal(g.inputs(), 0, "no prompt before the answer");
  noStale(g);
});

test("AC-B2-VLT-15 R26 Rename of the open note with unsaved edits: the question first; Cancel writes nothing and opens no prompt; Save then opens the prompt", async () => {
  const c = await boot();
  await c.open("Alpha.md");
  await c.edit("edit");
  await c.post("rename", { path: "Alpha.md", kind: "note" });
  assert.ok(c.words().includes("Unsaved changes.") && c.inputs() === 0, `the question, no prompt; drawn: ${JSON.stringify(c.words())}`);
  c.press("vault-ask-cancel");
  c.draw();
  assert.equal(c.inputs(), 0);
  assert.deepEqual(c.k.counts.writes, []);
  assert.deepEqual(c.moved(), []);
  noStale(c);
  const s = await boot();
  await s.open("Alpha.md");
  await s.edit("edit to keep");
  await s.post("rename", { path: "Alpha.md", kind: "note" }, {}, (x) => x.words().includes("Unsaved changes."));
  s.press("vault-ask-save");
  assert.ok(await s.settle((x) => x.inputs() === 1), "the prompt follows Save");
  assert.equal(s.k.counts.writes.length, 1);
  assert.equal(s.view.dirty, false);
  noStale(s);
});

test("AC-B2-VLT-15 R31 typing again while the save runs does not drop the pending question: it shows again when the save ends", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  await m.edit("first edit");
  m.press("note-Beta.md");
  assert.ok(m.words().includes("Unsaved changes."), "the question is asked");
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  m.k.state.writeTextFile = async (p, text, expected) => { m.k.counts.writes.push([p, text, expected]); await gate; return m.host.writeTextFile(p, text, expected); };
  m.press("vault-ask-save");
  await sleep(60);
  assert.equal(m.k.counts.writes.length, 1, "the save is running");
  m.during(m.cx, (c) => m.view.editor.type("second edit, typed during the save", c));
  release();
  assert.ok(await m.settle((x) => x.words().includes("Unsaved changes.") && readFileSync(x.inVault("Alpha.md"), "utf8") === "first edit"), `the question shows again; drawn: ${JSON.stringify(m.words())}`);
  assert.equal(m.view.note, "Alpha.md", "Beta did not open over the new edits");
  assert.equal(m.view.dirty, true);
  m.k.state.writeTextFile = async (p, text, expected) => { m.k.counts.writes.push([p, text, expected]); return m.host.writeTextFile(p, text, expected); };
  m.press("vault-ask-save");
  assert.ok(await m.settle((x) => x.view.note === "Beta.md"), "after the second save the deferred open runs");
  assert.equal(readFileSync(m.inVault("Alpha.md"), "utf8"), "second edit, typed during the save");
  noStale(m);
});

// ---- Rename ----

test("AC-B2-VLT-16 R26 Rename: the prompt is prefilled with the name (a note without .md); OK moves it create-only; the tree shows the new name", async () => {
  const m = await boot();
  await m.post("rename", { path: "Beta.md", kind: "note" }, {}, (x) => x.inputs() === 1);
  assert.equal(m.inputs(), 1);
  assert.equal(m.view.nameInput.value(), "Beta");
  assert.deepEqual(m.moved(), [], "nothing moves before OK");
  m.type("Renamed");
  m.press("name-ok");
  assert.ok(await m.settle((x) => x.node("note-Renamed.md") !== null && x.node("note-Beta.md") === null), `the tree shows the new name; drawn: ${JSON.stringify(m.words())}`);
  assert.equal(readFileSync(m.inVault("Renamed.md"), "utf8"), "text of Beta\n");
  assert.equal(existsSync(m.inVault("Beta.md")), false);
  assert.ok(m.moved().length >= 1 && m.moved().every(([c, a]) => /mv -n/.test([c, ...a].join(" "))), "every move is mv -n");
  assert.equal(m.inputs(), 0);
  noStale(m);
});

test("AC-B2-VLT-16 R26 Rename: a name that exists, a case-only change, a name with / or .. are refused with the reason; the prompt stays and nothing moves", async () => {
  const m = await boot();
  await m.post("rename", { path: "Alpha.md", kind: "note" }, {}, (x) => x.inputs() === 1);
  for (const [typed, reason] of [["beta", /already exists/i], ["alpha", /case/i], ["a/b", /\//], ["..", /\.\./], ["", /empty/i]]) {
    m.type(typed);
    m.press("name-ok");
    assert.ok(await m.settle((x) => reason.test(x.words().join(" "))), `${JSON.stringify(typed)}: the reason shows; drawn: ${JSON.stringify(m.words())}`);
    assert.equal(m.inputs(), 1, `${JSON.stringify(typed)}: the prompt stays`);
  }
  assert.deepEqual(m.moved(), [], "nothing moved");
  assert.equal(existsSync(m.inVault("Alpha.md")), true);
  m.press("name-cancel");
  m.draw();
  assert.equal(m.inputs(), 0);
  noStale(m);
});

test("AC-B2-VLT-17 R26 the open note that is renamed stays open under the new name; links are not rewritten and the Vault says so", async () => {
  const m = await boot();
  await m.open("Beta.md");
  await m.post("rename", { path: "Beta.md", kind: "note" }, {}, (x) => x.inputs() === 1);
  m.type("Renamed");
  m.press("name-ok");
  assert.ok(await m.settle((x) => x.view.note === "Renamed.md"), `the note stays open under the new name; note: ${m.view.note}`);
  assert.equal(m.view.text, "text of Beta\n");
  assert.ok(await m.settle((x) => x.words().includes("Links to this note were not updated.")), `the Vault says so; drawn: ${JSON.stringify(m.words())}`);
  assert.equal(readFileSync(m.inVault("Alpha.md"), "utf8"), "text of Alpha [[Beta]]\n", "[[Beta]] in Alpha is left as written");
  assert.deepEqual(m.k.counts.writes, [], "no note was written");
  assert.equal(m.view.dirty, false);
  noStale(m);
});

test("AC-B2-VLT-17 R26 a folder that holds the open note is renamed: the note stays open under the new path", async () => {
  const m = await boot();
  m.press("note-sub");
  assert.ok(await m.settle((x) => x.node("note-sub/Gamma.md") !== null));
  await m.open("sub/Gamma.md");
  await m.post("rename", { path: "sub", kind: "dir" }, {}, (x) => x.inputs() === 1);
  assert.equal(m.view.nameInput.value(), "sub");
  m.type("moved");
  m.press("name-ok");
  assert.ok(await m.settle((x) => x.view.note === "moved/Gamma.md"), `the note follows its folder; note: ${m.view.note}`);
  assert.equal(readFileSync(m.inVault("moved/Gamma.md"), "utf8"), "text of Gamma\n");
  assert.ok(await m.settle((x) => x.words().includes("Links to this note were not updated.")));
  noStale(m);
});

// ---- the reader ----

test("AC-B2-VLT-9 R26 reader: a link click and the Properties toggle run with a cx that dies", async () => {
  const m = await boot({ files: { ...FILES, "Plan.md": "---\nstatus: draft\n---\nSee [[Beta]]\n" } });
  await m.open("Plan.md");
  const tv = m.k.walk(m.tree).find((n) => n.kind === "text-view");
  assert.ok(tv, "the reader draws a TextView");
  m.press("vault-props-toggle");
  m.draw();
  assert.ok(!m.words().includes("draft"), "the Properties rows fold");
  m.press("vault-props-toggle");
  m.draw();
  assert.ok(m.words().includes("draft"));
  const fresh = m.k.walk(m.tree).find((n) => n.kind === "text-view");
  m.during(m.cx, (c) => m.k.linkClick(fresh, "note:Beta", c));
  assert.ok(await m.settle((x) => x.view.note === "Beta.md"), "the link opens the note");
  noStale(m);
});

// ---- R37: a question that guards data is drawn at card level, whatever the sections show ----

for (const [how, change] of [["hidden", { hidden: ["note", "graph"] }], ["collapsed", { collapsed: ["note"] }]]) {
  test(`AC-B2-VLT-15 R37 the unsaved question is still drawn with the Note section ${how}; Discard then shows the Delete card`, async () => {
    const m = await boot();
    await m.open("Alpha.md");
    await m.edit("edit while folded");
    const { readSections } = await load("lib/sections.js");
    const spec = [{ id: "notes", title: "Notes", size: 220, shown: true },
      { id: "note", title: "Note", size: null, shown: true }, { id: "graph", title: "Graph", size: 200, shown: false }];
    m.k.state.shared[KEY] = { ...readSections(undefined, spec), ...change };
    await m.post("delete", { path: "Alpha.md", kind: "note" }, {}, (x) => x.words().includes("Unsaved changes."));
    assert.ok(m.words().includes("Unsaved changes."), `the question is drawn; drawn: ${JSON.stringify(m.words())}`);
    m.press("vault-ask-discard");
    assert.ok(await m.settle((x) => x.words().includes("Move to Trash")), "Discard works and the card follows");
    assert.deepEqual(m.k.counts.writes, []);
    noStale(m);
  });
}

test("AC-B2-VLT-15 R37 Save works on the unsaved question with the Note section collapsed", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  await m.edit("kept edit");
  const { readSections } = await load("lib/sections.js");
  m.k.state.shared[KEY] = { ...readSections(undefined, [{ id: "notes", title: "Notes", size: 220, shown: true },
    { id: "note", title: "Note", size: null, shown: true }]), collapsed: ["note"] };
  await m.post("rename", { path: "Alpha.md", kind: "note" }, {}, (x) => x.words().includes("Unsaved changes."));
  assert.ok(m.words().includes("Unsaved changes."));
  m.press("vault-ask-save");
  assert.ok(await m.settle((x) => x.inputs() === 1), "the prompt follows Save");
  assert.equal(readFileSync(m.inVault("Alpha.md"), "utf8"), "kept edit");
  noStale(m);
});

test("AC-B2-VLT-14 R37 with the Notes section collapsed, a Delete from the menu still shows its confirm card", async () => {
  const m = await boot();
  m.k.state.shared[KEY] = OPEN;
  m.press("notes");
  assert.deepEqual(m.record().collapsed, ["notes"]);
  assert.equal(m.node("vault-tree"), null);
  await m.post("delete", { path: "Beta.md", kind: "note" }, {}, (x) => x.words().includes("Move to Trash"));
  assert.ok(m.words().includes("Move to Trash"), `the card is drawn; drawn: ${JSON.stringify(m.words())}`);
  assert.deepEqual(m.trashed(), []);
  m.press("delete-confirm");
  assert.ok(await m.settle((x) => !existsSync(x.inVault("Beta.md"))), "the confirm works");
  noStale(m);
});

test("AC-B2-VLT-10 R37 the Properties open state is kept in its own shared key slate-herdr.vault.props", async () => {
  const m = await boot({ files: { ...FILES, "Plan.md": "---\nstatus: draft\n---\nBody\n" } });
  await m.open("Plan.md");
  assert.equal(m.k.state.shared["slate-herdr.vault.props"], undefined, "render alone writes nothing");
  m.press("vault-props-toggle");
  const folded = m.k.state.shared["slate-herdr.vault.props"];
  assert.notEqual(folded, undefined, "the toggle stores the state");
  assert.ok(!m.words().includes("draft"));
  m.press("vault-props-toggle");
  assert.notDeepEqual(m.k.state.shared["slate-herdr.vault.props"], folded, "and stores the change back");
  assert.ok(m.words().includes("draft"));
  assert.equal(m.record()?.props, undefined, "not in the sections record");
  noStale(m);
});

// ---- R43 ----

test("AC-B2-VLT-15 R43 [data] a note typed in AFTER the Delete card opened is not discarded: Move to Trash asks first, with the delete pending, and trashes nothing", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  await m.post("delete", { path: "Alpha.md", kind: "note" }, {}, (x) => x.words().includes("Move to Trash"));
  assert.ok(m.words().includes("Move to Trash"), "the card opens on a clean note");
  await m.edit("typed after the card opened");
  m.press("delete-confirm");
  await sleep(150);
  m.draw();
  assert.deepEqual(m.trashed(), [], "nothing was trashed");
  assert.equal(existsSync(m.inVault("Alpha.md")), true);
  assert.ok(m.words().includes("Unsaved changes."), `the question is asked; drawn: ${JSON.stringify(m.words())}`);
  assert.equal(m.view.dirty, true, "the edits are not discarded");
  m.press("vault-ask-cancel");
  m.draw();
  assert.deepEqual(m.trashed(), []);
  assert.equal(m.view.dirty, true);
  noStale(m);
});

// (R32: "the Context links load after the vault is published" is gone with the Context section; see critical-vault-b3-context.test.js)

test("AC-VLT-4 R43 while a vault switch is declined the module says why in words, and Rename and Delete refuse in words (no silent no-op)", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  await m.edit("unsaved");
  const other = join(m.base, "vault2");
  mkdirSync(other);
  writeFileSync(join(other, "Delta.md"), "d\n");
  m.k.state.shared["herdsidian.vault"] = other;
  assert.ok(await m.settle((x) => x.words().includes("Unsaved changes.")), "the switch asks first");
  m.press("vault-ask-cancel");
  await sleep(100);
  m.draw();
  const before = m.words();
  assert.ok(before.some((w) => /switch|another vault|different vault|Herdsidian/i.test(w)), `the Vault says why it stays on the old vault; drawn: ${JSON.stringify(before)}`);
  for (const op of ["delete", "rename"]) {
    await m.post(op, { path: "Beta.md", kind: "note" });
    assert.ok(!m.words().includes("Move to Trash") && m.inputs() === 0, `${op}: no card, no prompt`);
    assert.ok(m.words().some((w) => !before.includes(w) && /vault|switch/i.test(w)), `${op}: refused in words; drawn: ${JSON.stringify(m.words())}`);
  }
  assert.deepEqual(m.trashed(), []);
  assert.deepEqual(m.moved(), []);
  noStale(m);
});

for (const [how, change] of [["collapsed", { collapsed: ["note"] }], ["hidden", { hidden: ["note", "graph"] }]]) {
  test(`AC-B2-VLT-15 R43 (R37) with the Note section ${how}, the Save bar and the outside-change banner are still drawn and work`, async () => {
    const m = await boot();
    await m.open("Alpha.md");
    await m.edit("my edit");
    writeFileSync(m.inVault("Alpha.md"), "changed outside\n");
    const { readSections } = await load("lib/sections.js");
    const spec = [{ id: "notes", title: "Notes", size: 220, shown: true },
      { id: "note", title: "Note", size: null, shown: true }, { id: "graph", title: "Graph", size: 200, shown: false }];
    m.k.state.shared[KEY] = { ...readSections(undefined, spec), ...change };
    m.draw();
    assert.ok(m.node("vault-save"), `the Save bar is drawn; ids: ${JSON.stringify(m.k.walk(m.tree).map((n) => n.nodeId).filter(Boolean))}`);
    m.press("vault-save");
    assert.ok(await m.settle((x) => x.words().includes("Changed outside Herdr since you opened it.")), `the conflict banner is drawn; drawn: ${JSON.stringify(m.words())}`);
    assert.ok(m.node("vault-reload") && m.node("vault-overwrite"), "its choices are drawn");
    assert.equal(readFileSync(m.inVault("Alpha.md"), "utf8"), "changed outside\n", "nothing was overwritten");
    noStale(m);
  });
}
