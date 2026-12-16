// Wave B5, Vault (AC-B5-VLT-1, R58): the Views (eye) button "vault-views" is in the Vault module header, before Expand, and not in the Note header
// (it sets which Vault sections show, not something of the open note). It opens the same Views menu (AC-B2-VLT-4) and works when the Note section is
// collapsed or covered by a Maximize. The Note header keeps New note, Edit, Send in that order. Supersedes the "vault-views" part of AC-B3-VLT-4.
// R58a: AC-B3-VLT-5 stays (the Note is never hidden); the Views button must work while another section is maximized and the Note is covered.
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
const KEY = "slate-herdr.sections.vault";
// R90: the Note starts collapsed with no record. This test collapses it by its header, so it seeds an open record first.
const OPEN = { v: 1, sizes: {}, collapsed: [], hidden: ["graph"], max: null, before: null, epoch: 0 }; // Graph is hidden by default
const MENU_KEY = "slate-herdr.menu";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
const FILES = { "Alpha.md": "text of Alpha\n", "Beta.md": "text of Beta\n", "sub/Gamma.md": "text of Gamma\n" };
const SPEC = [
  { id: "notes", title: "Notes", size: 220, shown: true },
  { id: "note", title: "Note", size: null, shown: true },
  { id: "graph", title: "Graph", size: 200, shown: false },
];

async function boot(stored) {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const k = await b2kit();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vb5-")));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault);
  for (const [rel, text] of Object.entries(FILES)) { mkdirSync(dirname(join(vault, rel)), { recursive: true }); writeFileSync(join(vault, rel), text); }
  const host = realHost({ root: base });
  k.state.exec = (cmd, args = [], opts = {}) => host.exec(cmd, args, opts);
  k.state.readTextFile = async (p) => host.readTextFile(p);
  k.state.writeTextFile = async (p, text, expected) => host.writeTextFile(p, text, expected);
  k.state.shared["herdsidian.vault"] = vault;
  if (stored) {
    const { readSections } = await load("lib/sections.js");
    k.state.shared[KEY] = { ...readSections(undefined, SPEC), ...stored };
  }
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: join(base, "proj") }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: join(base, "proj") };
  const { default: Vault } = await load("mods/sh-vault/main.js");
  const view = new Vault();
  const cx = k.cx();
  view.init({}, cx);
  const m = { k, view, cx, tree: null };
  m.draw = () => (m.tree = view.render(cx));
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.words = () => k.texts(m.tree);
  m.record = () => k.state.shared[KEY];
  m.settle = async (done, ms = 3000) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await sleep(25);
    }
  };
  m.group = () => k.groups(m.tree)[0] ?? null;
  m.order = () => (m.group() ? k.panels(m.group()) : []).map((p) => k.walk(p).find((n) => ["notes", "note", "graph"].includes(n.nodeId))?.nodeId ?? null);
  const needsTree = !stored?.hidden?.includes("notes");
  assert.ok(await m.settle((x) => x.node("vault-views") !== null && (!needsTree || x.words().includes("Alpha"))), `the header and the tree are drawn; drawn: ${JSON.stringify(m.words())}`);
  return m;
}

// The Views popup as Herdr draws it, and a press on one row.
async function pressRow(m, id, overlay = m.k.state.overlays.at(-1)) {
  const { MenuPopup } = await load("lib/menu-view.js");
  const pcx = m.k.cx();
  const tree = MenuPopup.render(m.k.t, false, { overlay: overlay.id, menu: overlay.spec.props.menu }, pcx);
  const row = m.k.walk(tree).find((n) => n.nodeId === `menu-${id}`);
  assert.ok(row, `the popup has the row ${id}`);
  m.k.press(row, {}, pcx);
}
const open = (m) => { const n = m.k.state.overlays.length; m.k.press(m.node("vault-views"), { position: { x: 300, y: 30 } }, m.cx); assert.equal(m.k.state.overlays.length, n + 1, "a popup opened"); };

test("AC-B5-VLT-1 vault-views is in the Vault module header, before Expand, and not in the Note header; ghost icon-only md", async () => {
  const w = await boot();
  const header = w.tree.kids[0];
  const ids = w.k.walk(header).map((n) => n.nodeId).filter(Boolean);
  assert.ok(ids.includes("vault-views"), `Views is in the module header; ids: ${JSON.stringify(ids)}`);
  assert.ok(ids.includes("full-width"), "Expand is drawn");
  assert.ok(ids.indexOf("vault-views") < ids.indexOf("full-width"), "Views is before Expand");
  const noteHeader = w.node("note");
  assert.ok(!w.k.walk(noteHeader).some((n) => n.nodeId === "vault-views"), "not in the Note header");
  assert.deepEqual(w.k.walk(noteHeader).map((n) => n.nodeId).filter((id) => ["vault-new", "vault-edit", "vault-send", "vault-views"].includes(id)), ["vault-new", "vault-edit", "vault-send"]);
  const { buttonStyle } = await load("lib/tokens.js");
  const s = buttonStyle(w.k.t, { variant: "ghost", size: "md", iconOnly: true });
  const node = w.node("vault-views");
  assert.ok(w.k.has(node, "h", s.h) && w.k.has(node, "w", s.w), "ghost md, a square");
  assert.equal(w.k.callsOf(node, "bg").length, 0);
});

test("AC-B5-VLT-1 the Views button opens the same Views menu and a row turns Graph on and off", async () => {
  const m = await boot();
  open(m);
  const { spec } = m.k.state.overlays[0];
  assert.equal(spec.mod, "sh-vault");
  assert.equal(spec.kind, "popup");
  assert.deepEqual(spec.props.menu.items.map((i) => [i.id, i.label, Boolean(i.checked)]), [["view-notes", "Notes", true], ["view-note", "Note", true], ["view-graph", "Graph", false]]);
  await pressRow(m, "view-graph");
  assert.equal(m.k.state.shared[MENU_KEY].op, "view-graph");
  m.draw();
  assert.deepEqual(m.order(), ["notes", "note", "graph"]);
  assert.ok(m.node("vault-views"), "the button stays in the module header");
  open(m);
  assert.equal(m.k.state.overlays.at(-1).spec.props.menu.items.find((i) => i.id === "view-graph").checked, true);
  await pressRow(m, "view-graph");
  m.draw();
  assert.deepEqual(m.order(), ["notes", "note"]);
});

test("AC-B5-VLT-1 with the Note section collapsed (by its header or by Maximize on Notes) the Views button is there and works", async () => {
  for (const how of ["header", "maximize"]) {
    const m = await boot();
    m.k.state.shared[KEY] = OPEN;
    if (how === "header") m.k.press(m.node("note"), {}, m.cx);
    else m.k.press(m.node("max-notes"), {}, m.cx);
    m.draw();
    assert.ok(m.record().collapsed.includes("note"), `${how}: the Note is collapsed`);
    assert.ok(m.k.walk(m.tree.kids[0]).includes(m.node("vault-views")), `${how}: Views stays in the module header`);
    open(m);
    await pressRow(m, "view-graph");
    m.draw();
    assert.ok(m.order().includes("graph"), `${how}: it works`);
  }
});

test("AC-B5-VLT-1 (R58a) while Notes or Graph is maximized and the Note is covered, the Views button is in the module header and opens the menu", async () => {
  for (const id of ["notes", "graph"]) {
    const m = await boot(id === "graph" ? { hidden: [] } : undefined);
    m.draw();
    m.k.press(m.node("note-Alpha.md"), {}, m.cx); // with no note open Graph has nothing to maximize
    assert.ok(await m.settle((x) => x.view.note === "Alpha.md"));
    m.k.press(m.node(`max-${id}`), {}, m.cx);
    m.draw();
    assert.equal(m.record().max, id, `${id} is maximized`);
    assert.ok(m.record().collapsed.includes("note"), "the Note is covered");
    assert.ok(m.k.walk(m.tree.kids[0]).includes(m.node("vault-views")), `${id}: Views is in the module header`);
    open(m);
    const items = m.k.state.overlays.at(-1).spec.props.menu.items;
    assert.deepEqual(items.map((i) => i.id), ["view-notes", "view-note", "view-graph"]);
  }
});

test("AC-B5-VLT-1 with Notes and Graph hidden the Views button still turns Notes back on", async () => {
  const m = await boot({ hidden: ["notes", "graph"] });
  open(m);
  await pressRow(m, "view-notes");
  assert.ok(await m.settle((x) => x.order().includes("notes")), "Notes is drawn again");
});
