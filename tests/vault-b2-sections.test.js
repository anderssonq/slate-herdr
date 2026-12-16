// Wave B2, Vault sections (AC-B2-VLT-1 to 4; R32 B3: the Context section and the header buttons moved out, see tests/vault-b3.test.js).
// The Vault card draws lib/ui.js sectionStack for the module "vault". Contract fixed here for the code author (mods/sh-vault/main.js):
//   spec (id: title, default px, shown): notes "Notes" 220, note "Note" rest (null), graph "Graph" 200 (hidden).
//   record in shared("slate-herdr.sections.vault"), group id "vault-stack-<epoch>", section header element ids "context", "notes", "note", "graph".
//   Every section header has a ghost icon-only Maximize Button with element id "max-<id>"; a double click on the header (click_count 2) does the same.
//   Module header: "vault-views" (the Views menu, R58; before Expand). Note header: "vault-new", "vault-edit", "vault-send". Notes header: "vault-sort".
//   Views menu = a popup overlay of mod "sh-vault" with the items view-notes, view-note, view-graph (label = the title, `checked`
//   when shown; the item of the last shown view has `disabled` = a reason text). A popup row posts ONE request in shared("slate-herdr.menu")
//   whose op is the item id; the module runs it from render with toggleHidden. Nothing is written to shared() by render alone.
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

const SPEC = [
  { id: "notes", title: "Notes", size: 220, shown: true },
  { id: "note", title: "Note", size: null, shown: true },
  { id: "graph", title: "Graph", size: 200, shown: false },
];
const KEY = "slate-herdr.sections.vault";
const MENU_KEY = "slate-herdr.menu";
const IDS = SPEC.map((s) => s.id);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
const FILES = { "Alpha.md": "text of Alpha [[Beta]]\n", "Beta.md": "text of Beta\n", "sub/Gamma.md": "text of Gamma\n" };

async function boot(files = FILES) {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const k = await b2kit();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vb2-")));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault);
  for (const [rel, text] of Object.entries(files)) { mkdirSync(dirname(join(vault, rel)), { recursive: true }); writeFileSync(join(vault, rel), text); }
  const host = realHost({ root: base });
  k.state.exec = (cmd, args = [], opts = {}) => {
    k.counts.exec++; k.counts.execCalls.push([cmd, args]);
    if (cmd === "sh" && String(args[1]).includes("XDG_STATE_HOME")) return Promise.resolve({ code: 0, stdout: join(base, "state"), stderr: "" });
    return host.exec(cmd, args, opts);
  };
  k.state.readTextFile = async (p) => { k.counts.reads.push(p); return host.readTextFile(p); };
  k.state.writeTextFile = async (p, text, expected) => { k.counts.writes.push([p, text, expected]); return host.writeTextFile(p, text, expected); };
  k.state.shared["herdsidian.vault"] = vault;
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: join(base, "proj") }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: join(base, "proj") };
  return { k, base, vault, host };
}

async function mount(k, wait = (w) => w.includes("Alpha")) {
  const { default: Vault } = await load("mods/sh-vault/main.js");
  const view = new Vault();
  const cx = k.cx();
  view.init({}, cx);
  const m = { k, view, cx, tree: null };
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
  m.group = () => k.groups(m.tree)[0] ?? null;
  m.panels = () => (m.group() ? k.panels(m.group()) : []);
  // The section ids in drawn order, read from the header element of each panel.
  m.order = () => m.panels().map((p) => k.walk(p).find((n) => IDS.includes(n.nodeId))?.nodeId ?? null);
  m.record = () => k.state.shared[KEY];
  assert.ok(await m.settle((x) => wait(x.words())), `the module draws; drawn: ${JSON.stringify(m.words())}`);
  return m;
}

// With no note open the Note and the Graph are folded to their headers (nothing in them): the tests of open sections open one first.
async function openNote(m, path = "Alpha.md") {
  m.k.press(m.node(`note-${path}`), {}, m.cx);
  assert.ok(await m.settle((x) => x.view.note === path), "the note opens");
}

const sections = () => load("lib/sections.js");
const defaults = async () => (await sections()).readSections(undefined, SPEC);
const sizeOf = (k, panel) => k.callsOf(panel, "size");
const rangeOf = (k, panel) => k.callsOf(panel, "size_range");
const headerOf = (m, id) => m.node(id);

// Opens a popup overlay (the last one made) the way Herdr would draw it, and presses the row `id`.
async function pressMenuRow(m, id) {
  const { MenuPopup } = await load("lib/menu-view.js");
  const overlay = m.k.state.overlays.at(-1);
  assert.ok(overlay, "a popup overlay was opened");
  const tree = MenuPopup.render(m.k.t, false, { overlay: overlay.id, menu: overlay.spec.props.menu }, m.cx);
  const row = m.k.walk(tree).find((n) => n.nodeId === `menu-${id}`);
  assert.ok(row, `the popup has the row ${id}; rows: ${JSON.stringify(m.k.walk(tree).map((n) => n.nodeId).filter(Boolean))}`);
  m.k.press(row, {}, m.cx);
  return overlay;
}

// ---- AC-B2-VLT-1: the views are Sections, in order; dividers drag (R32: no Context section after B3) ----

test("AC-B2-VLT-1 by default the card draws Notes, Note in that order, in one v_resizable group; Graph is not drawn", async () => {
  const { k } = await boot();
  const m = await mount(k);
  assert.equal(k.groups(m.tree).length, 1, "one resizable stack");
  assert.equal(m.group().arg, "vault-stack-0");
  assert.deepEqual(m.order(), ["notes", "note"]);
  assert.equal(m.node("graph"), null, "no Graph header");
  assert.equal(m.node("vault-graph"), null, "no Graph body");
  const titles = m.order().map((id) => k.texts(headerOf(m, id)));
  assert.deepEqual(titles, [["Notes"], ["Note"]]);
});

test("AC-B2-VLT-1 with Graph on, the three views are drawn in the order Notes, Note, Graph", async () => {
  const { k } = await boot();
  const { readSections } = await sections();
  k.state.shared[KEY] = { ...readSections(undefined, SPEC), hidden: [] };
  const m = await mount(k);
  await openNote(m);
  assert.deepEqual(m.order(), ["notes", "note", "graph"]);
  assert.ok(m.node("vault-graph"), "the Graph body is drawn");
});

test("AC-B2-VLT-1 the default sizes: Notes 220, the Note takes the rest; every panel has a minimum of 84", async () => {
  const { k } = await boot();
  k.state.shared[KEY] = await defaults(); // R90: the Note starts collapsed with no record; this test starts from the open default (old effective state)
  const m = await mount(k);
  await openNote(m);
  const [notes, note] = m.panels();
  assert.deepEqual(sizeOf(k, notes), [[220]]);
  assert.deepEqual(sizeOf(k, note), [], "the last open panel has no size: it takes the rest");
  for (const p of [notes, note]) assert.equal(rangeOf(k, p)[0][0], 84);
});

test("AC-B2-VLT-1 stored sizes come back as the initial sizes of the panels", async () => {
  const { k } = await boot();
  const { readSections } = await sections();
  k.state.shared[KEY] = { ...readSections(undefined, SPEC), sizes: { notes: 300, note: 180, graph: 200 } };
  const m = await mount(k);
  await openNote(m);
  assert.deepEqual(sizeOf(k, m.panels()[0]), [[300]]);
});

test("AC-B2-VLT-1 (AC-B2-UI-5) a divider drag stores the sizes of the drawn panels once, in shared; the group id stays", async () => {
  const { k } = await boot();
  const m = await mount(k);
  assert.equal(m.record(), undefined, "render alone writes nothing");
  k.state.shared[KEY] = await defaults(); // R90: the Note starts collapsed; the drag below needs both panels open, so the open default is seeded after the no-write check
  m.draw();
  await openNote(m);
  k.dragEnd(m.group(), [240, 400], m.cx);
  const { applyResize } = await sections();
  assert.deepEqual(m.record(), applyResize(await defaults(), SPEC, [240, 400]));
  assert.equal(m.record().sizes.notes, 240);
  m.draw();
  assert.equal(m.group().arg, "vault-stack-0", "a drag does not change the epoch");
  assert.equal(m.record().epoch, 0);
});

test("AC-B2-VLT-1 a drag with a wrong-length array changes nothing; the sizes never go under 84", async () => {
  const { k } = await boot();
  k.state.shared[KEY] = await defaults(); // R90: seed the open default
  const m = await mount(k);
  await openNote(m);
  k.dragEnd(m.group(), [240], m.cx);
  assert.ok(m.record() === undefined || JSON.stringify(m.record()) === JSON.stringify(await defaults()), "unchanged");
  k.dragEnd(m.group(), [10, 20], m.cx);
  assert.deepEqual([m.record().sizes.notes, m.record().sizes.note], [84, 84]);
});

test("AC-B2-VLT-1 the old fixed heights are gone: no max height 220 on the tree and no minimum height 80 on the reader", async () => {
  const { k } = await boot();
  const m = await mount(k);
  m.k.press(m.node("note-Alpha.md"), {}, m.cx);
  assert.ok(await m.settle((x) => x.view.note === "Alpha.md"));
  const bad = k.walk(m.tree).filter((n) => k.has(n, "max_h", 220) || k.has(n, "min_h", 80));
  assert.equal(bad.length, 0, `fixed heights left on: ${bad.map((n) => n.nodeId ?? n.kind).join(", ")}`);
});

// ---- AC-B2-VLT-2: collapse ----

test("AC-B2-VLT-2 a click on a section header collapses it to its 28 px header (its body is not drawn); a second click opens it again", async () => {
  const { k } = await boot();
  k.state.shared[KEY] = await defaults(); // R90: seed the open default
  const m = await mount(k);
  await openNote(m, "Beta.md"); // not Alpha: its title would be read as the row of the tree
  assert.ok(m.node("vault-tree"), "the tree is drawn");
  assert.ok(k.has(headerOf(m, "notes"), "h", 28), "the header is 28 px");
  k.press(headerOf(m, "notes"), {}, m.cx);
  const { toggleCollapsed } = await sections();
  const once = toggleCollapsed(await defaults(), "notes");
  assert.deepEqual(m.record(), once);
  m.draw();
  assert.equal(m.group().arg, "vault-stack-1", "the epoch is part of the group id so the sizes apply");
  const [notes, note] = m.panels();
  assert.deepEqual(sizeOf(k, notes), [[28]]);
  assert.deepEqual(rangeOf(k, notes), [[28, 28]]);
  assert.equal(m.node("vault-tree"), null, "the tree is not drawn while collapsed");
  assert.ok(!m.words().includes("Alpha"));
  assert.deepEqual(sizeOf(k, note), [], "the last open panel takes the freed height");
  k.press(headerOf(m, "notes"), {}, m.cx);
  assert.deepEqual(m.record(), toggleCollapsed(once, "notes"));
  m.draw();
  assert.ok(m.node("vault-tree") && m.words().includes("Alpha"), "open again");
  assert.deepEqual(sizeOf(k, m.panels()[0]), [[220]]);
});

test("AC-B2-VLT-2 every one of the three views collapses and opens by its header", async () => {
  const { k } = await boot();
  const { readSections, toggleCollapsed } = await sections();
  k.state.shared[KEY] = { ...readSections(undefined, SPEC), hidden: [] };
  const m = await mount(k);
  await openNote(m);
  let expected = k.state.shared[KEY];
  for (const id of IDS) {
    k.press(headerOf(m, id), {}, m.cx);
    expected = toggleCollapsed(expected, id);
    assert.deepEqual(m.record(), expected, id);
    m.draw();
  }
  assert.ok(m.panels().every((p) => rangeOf(k, p)[0][0] === 28 && rangeOf(k, p)[0][1] === 28), "all three are headers only");
});

// ---- AC-B2-VLT-3: maximize ----

test("AC-B2-VLT-3 the Maximize icon on a header: that view takes all the height, the others collapse to headers; a second press restores", async () => {
  const { k } = await boot();
  k.state.shared[KEY] = await defaults(); // R90: seed the open default
  const m = await mount(k);
  await openNote(m);
  const { toggleMax } = await sections();
  const d = await defaults();
  const c = m.cx;
  const button = m.node("max-notes");
  assert.ok(button, "Maximize button in the Notes header");
  k.press(button, {}, c);
  const on = toggleMax(d, "notes", SPEC);
  assert.deepEqual(m.record(), on);
  assert.equal(c.stopped >= 1, true, "the press stays on the button: the header does not also collapse");
  m.draw();
  const [notes, note] = m.panels();
  assert.deepEqual(rangeOf(k, note), [[28, 28]]);
  assert.equal(rangeOf(k, notes)[0][0], 84, "the maximized view stays open");
  k.press(m.node("max-notes"), {}, c);
  assert.deepEqual(m.record(), toggleMax(on, "notes", SPEC));
  assert.deepEqual(m.record().collapsed, [], "restored: nothing is collapsed");
  assert.equal(m.record().max, null);
  m.draw();
  assert.deepEqual(sizeOf(k, m.panels()[0]), [[220]], "the sizes from before");
});

test("AC-B2-VLT-3 a double click on a header (click_count 2) maximizes the same way as the icon; a single click only collapses", async () => {
  const { k } = await boot();
  k.state.shared[KEY] = await defaults(); // R90: seed the open default
  const m = await mount(k);
  await openNote(m);
  const { toggleMax, toggleCollapsed } = await sections();
  const d = await defaults();
  k.press(headerOf(m, "note"), { click_count: 2 }, m.cx);
  assert.deepEqual(m.record(), toggleMax(d, "note", SPEC));
  m.draw();
  k.press(headerOf(m, "note"), { click_count: 2 }, m.cx);
  assert.deepEqual(m.record().max, null);
  assert.deepEqual(m.record().collapsed, []);
  const b = await boot();
  b.k.state.shared[KEY] = await defaults(); // R90: seed the open default
  const m2 = await mount(b.k);
  b.k.press(headerOf(m2, "notes"), { click_count: 1 }, m2.cx);
  assert.deepEqual(m2.record(), toggleCollapsed(d, "notes"));
});

test("AC-B2-VLT-3 every section header has a Maximize icon button", async () => {
  const { k } = await boot();
  const { readSections } = await sections();
  k.state.shared[KEY] = { ...readSections(undefined, SPEC), hidden: [] };
  const m = await mount(k);
  for (const id of IDS) assert.ok(m.node(`max-${id}`), `max-${id}`);
});

// ---- AC-B2-VLT-4: the Views menu (R32 B3: Notes, Note, Graph; the Note row is disabled, AC-B3-VLT-5) ----

test("AC-B2-VLT-4 the Views button opens a popup with the three views and a check mark on the shown ones (Graph unchecked by default)", async () => {
  const { k } = await boot();
  const m = await mount(k);
  const c = m.cx;
  k.press(m.node("vault-views"), { position: { x: 300, y: 40 } }, c);
  assert.equal(k.state.overlays.length, 1);
  const { spec } = k.state.overlays[0];
  assert.equal(spec.mod, "sh-vault");
  assert.equal(spec.kind, "popup");
  const items = spec.props.menu.items;
  assert.deepEqual(items.map((i) => [i.id, i.label, Boolean(i.checked)]), [["view-notes", "Notes", true], ["view-note", "Note", true], ["view-graph", "Graph", false]]);
  assert.equal(spec.props.menu.mod, "sh-vault");
});

test("AC-B2-VLT-4 a popup row turns a view on or off: an unchecked view is not drawn at all; the sections record is stored", async () => {
  const { k } = await boot();
  k.state.shared[KEY] = await defaults(); // R90: seed the open default
  const m = await mount(k);
  const { toggleHidden } = await sections();
  const d = await defaults();
  k.press(m.node("vault-views"), { position: { x: 300, y: 40 } }, m.cx);
  const overlay = await pressMenuRow(m, "view-graph");
  assert.ok(k.state.closed.includes(overlay.id), "the popup closes");
  assert.equal(k.state.shared[MENU_KEY].op, "view-graph");
  assert.equal(k.state.shared[MENU_KEY].mod, "sh-vault");
  m.draw();
  const on = toggleHidden(d, "graph", SPEC);
  assert.deepEqual(m.record(), on);
  assert.deepEqual(m.order(), ["notes", "note", "graph"]);
  k.press(m.node("vault-views"), { position: { x: 300, y: 40 } }, m.cx);
  assert.equal(k.state.overlays.at(-1).spec.props.menu.items.find((i) => i.id === "view-graph").checked, true, "now checked");
  await pressMenuRow(m, "view-notes");
  m.draw();
  assert.deepEqual(m.order(), ["note", "graph"]);
  assert.equal(m.node("notes"), null);
  assert.equal(m.node("vault-tree"), null, "its body is not drawn");
  assert.ok(!m.words().includes("Alpha"), "no tree row text");
});

test("AC-B2-VLT-4 an unchecked Notes is not drawn: no header and no tree", async () => {
  const { k } = await boot();
  const { readSections } = await sections();
  k.state.shared[KEY] = { ...readSections(undefined, SPEC), hidden: ["notes", "graph"] };
  const m = await mount(k, (w) => w.length > 0);
  assert.deepEqual(m.order(), ["note"]);
  assert.equal(m.node("vault-tree"), null);
});

test("AC-B2-VLT-4 the last shown view cannot be hidden: the Note row is disabled with a reason, and a replayed request changes nothing", async () => {
  const { k } = await boot();
  const { readSections } = await sections();
  const only = { ...readSections(undefined, SPEC), hidden: ["notes", "graph"] };
  k.state.shared[KEY] = only;
  const m = await mount(k, (w) => w.length > 0);
  assert.deepEqual(m.order(), ["note"]);
  k.press(m.node("vault-views"), { position: { x: 300, y: 40 } }, m.cx);
  const items = k.state.overlays[0].spec.props.menu.items;
  const last = items.find((i) => i.id === "view-note");
  assert.equal(typeof last.disabled, "string");
  assert.ok(last.disabled.length > 0, "the reason is in words");
  assert.ok(items.filter((i) => i.id !== "view-note").every((i) => !i.disabled), "the others can turn on");
  const { menuRequest } = await load("lib/menu.js");
  k.state.shared[MENU_KEY] = menuRequest({ mod: "sh-vault", op: "view-note", target: { kind: "views" }, now: Date.now() });
  m.draw();
  m.draw();
  assert.deepEqual(m.record()?.hidden ?? only.hidden, only.hidden, "still hidden: notes, graph");
  assert.deepEqual(m.order(), ["note"], "something is always drawn");
});

// ---- the Sort button (AC-B2-VLT-12 kept the part that B3 did not move) ----

async function looksLike(k, node, variant, size, iconOnly, what) {
  const { buttonStyle } = await load("lib/tokens.js");
  assert.ok(node, `${what}: drawn`);
  const s = buttonStyle(k.t, { variant, size, iconOnly });
  assert.ok(k.has(node, "h", s.h), `${what}: height ${s.h}`);
  assert.ok(k.has(node, "text_color", s.ink), `${what}: ink ${s.ink}`);
  assert.equal(k.callsOf(node, "bg").length, 0, `${what}: no fill`);
  assert.ok(k.has(node, "w", s.w), `${what}: a square ${s.w}`);
}

test("AC-B2-VLT-12 Sort stays a ghost icon-only Button in the Notes header", async () => {
  const { k } = await boot();
  const m = await mount(k);
  const sort = m.node("vault-sort");
  assert.ok(sort, "the Sort button is in the Notes header");
  assert.ok(k.walk(headerOf(m, "notes")).includes(sort), "inside the Notes header");
  await looksLike(k, sort, "ghost", k.has(sort, "h", 24) ? "sm" : "md", true, "vault-sort");
});
