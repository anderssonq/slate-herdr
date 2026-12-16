// Wave B3, Vault (AC-B3-VLT-1, 3, 4, 5, 6, 8, 9; AC-B3-UI-1 for sh-vault). The Context section, the "Linked to" card, the note pills, Add note,
// the note picker and the "Linked" tree mark are gone; the Note header holds the actions; the module header holds only name, context text, Views and Expand (R58).
// Contract fixed here for the code author (mods/sh-vault):
//   spec (id: title, default px, shown): notes "Notes" 220, note "Note" rest (null), graph "Graph" 200 (hidden by default: assumption, B2 default kept).
//   The Note section can never be hidden: whatever is stored, it is drawn; the Views row `view-note` is disabled with the text
//   "The Note view holds the Vault actions" and a replayed `view-note` request changes nothing.
//   Note section header (element id "note"), after the title text and in this order: Buttons "vault-new", "vault-edit", "vault-send" (R58: "vault-views" moved to the
//   module header, see tests/vault-b5.test.js), all `ghost` icon-only `md` (28 px, R52); the Maximize button "max-note" is a header button too.
//   Send: when no note is open its tooltip says "Open a note to send it" and a press does nothing.
//   moduleHeader (the first child of the card): R58b: the name, the context text, the Button "vault-views" (only with a vault shown) and the Expand Button
//   "full-width"; no other Button (checked on the rendered header, not on the source).
//   A stored B2 record that holds `context` (sizes, collapsed, hidden, max) is read with that id dropped; Notes, Note and Graph keep their stored state.
//   treeRows({ entries, open, selected }) has no `linked` and no `extra`.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
// R90: the Note starts collapsed with no record. A test that collapses it by its header seeds an open record first.
const OPEN = { v: 1, sizes: {}, collapsed: [], hidden: ["graph"], max: null, before: null, epoch: 0 }; // Graph is hidden by default
const MENU_KEY = "slate-herdr.menu";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
const FILES = { "Alpha.md": "text of Alpha\n", "Beta.md": "text of Beta\n", "sub/Gamma.md": "text of Gamma\n" };

async function boot(files = FILES) {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const k = await b2kit();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vb3-")));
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
  return { k, base, vault };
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
  m.order = () => m.panels().map((p) => k.walk(p).find((n) => ["context", "notes", "note", "graph"].includes(n.nodeId))?.nodeId ?? null);
  m.record = () => k.state.shared[KEY];
  assert.ok(await m.settle((x) => wait(x.words())), `the module draws; drawn: ${JSON.stringify(m.words())}`);
  return m;
}
const sizeOf = (k, panel) => k.callsOf(panel, "size");
const rangeOf = (k, panel) => k.callsOf(panel, "size_range");

async function looksLike(k, node, what) {
  const { buttonStyle } = await load("lib/tokens.js");
  assert.ok(node, `${what}: drawn`);
  const s = buttonStyle(k.t, { variant: "ghost", size: "md", iconOnly: true });
  assert.ok(k.has(node, "h", s.h), `${what}: ghost md height ${s.h}`);
  assert.ok(k.has(node, "w", s.w), `${what}: a square ${s.w}`);
  assert.ok(k.has(node, "text_color", s.ink), `${what}: ghost ink`);
  assert.equal(k.callsOf(node, "bg").length, 0, `${what}: no fill`);
}

// ---- AC-B3-VLT-1, 3: no Context, no card, no pills, no picker, no Linked ----

test("AC-B3-VLT-1 the Vault draws Notes, Note in order (Graph hidden by default); there is no Context section", async () => {
  const { k } = await boot();
  const m = await mount(k);
  assert.deepEqual(m.order(), ["notes", "note"]);
  assert.equal(m.node("context"), null);
  assert.equal(m.node("max-context"), null);
  assert.equal(m.group().arg, "vault-stack-0");
  const { readSections } = await load("lib/sections.js");
  k.state.shared[KEY] = { ...readSections(undefined, SPEC), hidden: [] };
  m.draw();
  assert.deepEqual(m.order(), ["notes", "note", "graph"]);
});

test("AC-B3-VLT-1 no 'Linked to' card, no note pills, no Add note, no note picker, whatever Herdsidian's context.json holds", async () => {
  const { k, base, vault } = await boot();
  const io = await load("lib/io.js");
  await io.saveContext(join(base, "state", "herdsidian"), { type: "link", note: "Alpha.md" }, { space: "s1", name: "api", folder: join(base, "proj"), vault }, ["s1"]);
  const m = await mount(k);
  await sleep(150);
  m.draw();
  const words = m.words().join(" | ");
  assert.doesNotMatch(words, /Linked to|No notes linked|Add note|Find a note|Linked/, words);
  assert.equal(k.walk(m.tree).filter((n) => /^link-/.test(n.nodeId ?? "")).length, 0, "no note pill");
  for (const id of ["vault-add", "vault-pick", "vault-send-card"]) assert.equal(m.node(id), null, id);
  assert.equal(m.view.pickInput, undefined, "no note picker");
  assert.equal(k.walk(m.tree).filter((n) => n.kind === "input").length, 0, "no input is drawn");
});

test("AC-B3-VLT-3 no tree row shows 'Linked' (the mark came from context.json)", async () => {
  const { k } = await boot();
  const m = await mount(k);
  assert.ok(!m.words().some((w) => /Linked/.test(w)));
  const { treeRows } = await load("mods/sh-vault/vault-model.js");
  const entries = new Map([["", [{ name: "Alpha.md", dir: false }]]]);
  const rows = treeRows({ entries, open: new Set(), selected: null });
  assert.equal(rows.length, 1);
  assert.ok(!rows[0].extra);
});

// ---- AC-B3-VLT-4: the header rule ----

test("AC-B3-VLT-4 the Note header holds New note, Edit, Send to agent after the title, all ghost icon-only md (R52); R58: no Views", async () => {
  const { k } = await boot();
  const m = await mount(k);
  const header = m.node("note");
  const walked = k.walk(header);
  const buttons = walked.map((n) => n.nodeId).filter((id) => ["vault-new", "vault-edit", "vault-send", "vault-views"].includes(id));
  assert.deepEqual(buttons, ["vault-new", "vault-edit", "vault-send"]);
  const title = walked.findIndex((n) => n.kids.includes("Note"));
  assert.ok(title >= 0 && title < walked.findIndex((n) => n.nodeId === "vault-new"), "after the title");
  for (const id of buttons) await looksLike(k, m.node(id), id);
});

test("AC-B3-VLT-4 the module header holds only the name, the vault name, Views (R58) and Expand: no note action Button", async () => {
  const { k } = await boot();
  const m = await mount(k);
  const header = m.tree.kids[0];
  const texts = k.texts(header);
  assert.ok(texts.includes("Vault"), `the name; header texts: ${JSON.stringify(texts)}`);
  assert.ok(texts.includes("vault"), "the vault name as the context text");
  const ids = k.walk(header).map((n) => n.nodeId).filter(Boolean);
  assert.deepEqual(ids.filter((id) => !["full-width", "vault-views"].includes(id)), [], `only Views and Expand may be Buttons; ids: ${JSON.stringify(ids)}`);
  for (const id of ["vault-new", "vault-edit", "vault-send"]) assert.ok(!ids.includes(id), id);
});

test("AC-B3-UI-1 R58b the module header (first child of the card) holds exactly the Buttons vault-views then full-width with a vault shown, and only full-width with no vault", async () => {
  const { k } = await boot();
  const m = await mount(k);
  const buttons = (header) => k.walk(header).filter((n) => n.nodeId && k.handlerOf(n)).map((n) => n.nodeId);
  assert.deepEqual(buttons(m.tree.kids[0]), ["vault-views", "full-width"], "with a vault: Views, then Expand, nothing else");
  const none = await boot();
  delete none.k.state.shared["herdsidian.vault"];
  const empty = await mount(none.k, (w) => w.includes("No vault folder set"));
  assert.deepEqual(buttons(empty.tree.kids[0]), ["full-width"], "with no vault: Expand only");
});

test("AC-B3-VLT-4 Send says why it is off: no note open means 'Open a note to send it'", async () => {
  const { k } = await boot();
  const m = await mount(k);
  const send = m.node("vault-send");
  const tips = k.callsOf(send, "tooltip").map(([t]) => t).join(" ");
  assert.match(tips, /Open a note to send it/);
  const spawns = k.counts.spawns, clip = m.cx.clipboard.length;
  k.press(send, {}, m.cx);
  await sleep(100);
  assert.equal(k.counts.spawns, spawns, "nothing started");
  assert.equal(m.cx.clipboard.length, clip, "nothing copied");
  assert.deepEqual(k.state.runs, [], "no host command");
  m.k.press(m.node("note-Alpha.md"), {}, m.cx);
  assert.ok(await m.settle((x) => x.view.note === "Alpha.md"));
  assert.doesNotMatch(k.callsOf(m.node("vault-send"), "tooltip").map(([t]) => t).join(" "), /Open a note to send it/);
});

test("AC-B3-VLT-4 R52 the Notes header buttons (Sort) and the Maximize buttons are ghost icon-only md too, like Files", async () => {
  const { k } = await boot();
  const m = await mount(k);
  await looksLike(k, m.node("vault-sort"), "vault-sort");
  for (const id of ["max-notes", "max-note"]) await looksLike(k, m.node(id), id);
});

test("AC-B3-VLT-4 R52 Send with a note open but no agent focused shows its reason in words (tooltip)", async () => {
  const { k } = await boot();
  const m = await mount(k);
  m.k.press(m.node("note-Alpha.md"), {}, m.cx);
  assert.ok(await m.settle((x) => x.view.note === "Alpha.md"));
  const tips = k.callsOf(m.node("vault-send"), "tooltip").map(([t]) => t).join(" ");
  assert.match(tips, /No agent focused/);
  assert.doesNotMatch(tips, /Open a note to send it/);
});

// ---- AC-B3-VLT-5: the Views menu ----

test("AC-B3-VLT-5 the Views menu lists Notes, Note, Graph with check marks; the Note row is disabled with its reason", async () => {
  const { k } = await boot();
  const m = await mount(k);
  k.press(m.node("vault-views"), { position: { x: 300, y: 40 } }, m.cx);
  const items = k.state.overlays[0].spec.props.menu.items;
  assert.deepEqual(items.map((i) => [i.id, i.label, Boolean(i.checked)]), [["view-notes", "Notes", true], ["view-note", "Note", true], ["view-graph", "Graph", false]]);
  assert.equal(items.find((i) => i.id === "view-note").disabled, "The Note view holds the Vault actions");
  assert.ok(items.filter((i) => i.id !== "view-note").every((i) => !i.disabled));
});

test("AC-B3-VLT-5 the Note section is never hidden: a stored hidden Note is drawn anyway and a replayed view-note request changes nothing", async () => {
  const { k } = await boot();
  const { readSections } = await load("lib/sections.js");
  k.state.shared[KEY] = { ...readSections(undefined, SPEC), hidden: ["note"] };
  const m = await mount(k);
  assert.ok(m.order().includes("note"), `the Note is drawn; drawn: ${JSON.stringify(m.order())}`);
  assert.ok(m.node("vault-new"), "so are its actions");
  const { menuRequest } = await load("lib/menu.js");
  k.state.shared[MENU_KEY] = menuRequest({ mod: "sh-vault", op: "view-note", target: { kind: "views" }, now: Date.now() });
  m.draw();
  m.draw();
  assert.ok(m.order().includes("note"));
});

test("AC-B3-VLT-5 the last shown view rule stays: with Notes and Graph hidden the Note is the only view, and Notes can come back", async () => {
  const { k } = await boot();
  const { readSections } = await load("lib/sections.js");
  k.state.shared[KEY] = { ...readSections(undefined, SPEC), hidden: ["notes", "graph"] };
  const m = await mount(k, (w) => w.length > 0);
  assert.deepEqual(m.order(), ["note"]);
  k.press(m.node("vault-views"), { position: { x: 300, y: 40 } }, m.cx);
  const items = k.state.overlays[0].spec.props.menu.items;
  assert.ok(items.find((i) => i.id === "view-notes").checked === false && !items.find((i) => i.id === "view-notes").disabled);
});

// ---- AC-B3-VLT-6: the Note header survives a collapse ----

test("AC-B3-VLT-6 with the Note section collapsed by its header, the header and its three buttons (and the Views button in the module header) stay drawn", async () => {
  const { k } = await boot();
  k.state.shared[KEY] = OPEN;
  const m = await mount(k);
  k.press(m.node("note"), {}, m.cx);
  m.draw();
  assert.deepEqual(rangeOf(k, m.panels()[1]), [[28, 28]], "the Note is a header only");
  for (const id of ["vault-new", "vault-edit", "vault-send", "vault-views"]) assert.ok(m.node(id), `${id} stays`);
});

test("AC-B3-VLT-6 with the Note section collapsed by Maximize on Notes, its header and three buttons (and the Views button in the module header) stay drawn", async () => {
  const { k } = await boot();
  const m = await mount(k);
  k.press(m.node("max-notes"), {}, m.cx);
  m.draw();
  assert.deepEqual(rangeOf(k, m.panels()[1]), [[28, 28]]);
  for (const id of ["vault-new", "vault-edit", "vault-send", "vault-views"]) assert.ok(m.node(id), `${id} stays`);
});

// ---- AC-B3-VLT-9: an old stored record ----

const OLD = { v: 1, sizes: { context: 150, notes: 300, note: 180, graph: 210 }, collapsed: ["context", "graph"], hidden: ["context"], max: null, before: null, epoch: 4 };

test("AC-B3-VLT-9 readSections with the B3 spec drops `context` and keeps the stored state of Notes, Note and Graph", async () => {
  const { readSections } = await load("lib/sections.js");
  const r = readSections(OLD, SPEC);
  assert.equal(r.sizes.context, undefined);
  assert.deepEqual([r.sizes.notes, r.sizes.note, r.sizes.graph], [300, 180, 210]);
  assert.deepEqual(r.collapsed, ["graph"]);
  assert.deepEqual(r.hidden, []);
  assert.equal(r.epoch, 4);
  const maxed = readSections({ ...OLD, max: "context", before: { sizes: { context: 150 }, collapsed: [] } }, SPEC);
  assert.equal(maxed.max, null);
});

test("AC-B3-VLT-9 a stored B2 record whose Context was SHOWN (and collapsed, or maximized) draws no Context", async () => {
  for (const stored of [{ ...OLD, hidden: ["graph"], collapsed: ["context"] }, { ...OLD, hidden: ["graph"], collapsed: ["notes", "note"], max: "context", before: { sizes: { context: 150 }, collapsed: [] } }]) {
    const { k } = await boot();
    k.state.shared[KEY] = stored;
    const m = await mount(k, (w) => w.length > 0);
    assert.deepEqual(m.order(), ["notes", "note"], JSON.stringify(stored));
    assert.equal(m.node("context"), null);
    assert.ok(await m.settle((x) => x.words().includes("Alpha")), "the tree is not left collapsed by a maximize of a view that is gone");
  }
});

test("AC-B3-VLT-9 the Vault with a stored B2 record that still holds context draws Notes, Note, Graph in their stored state with no error", async () => {
  const { k } = await boot();
  k.state.shared[KEY] = OLD;
  const m = await mount(k);
  k.press(m.node("note-Alpha.md"), {}, m.cx); // with no note open the Note is folded, which is part of the group id
  assert.ok(await m.settle((x) => x.view.note === "Alpha.md"));
  assert.deepEqual(m.order(), ["notes", "note", "graph"]);
  assert.equal(m.node("context"), null);
  assert.equal(m.group().arg, "vault-stack-4", "the stored epoch is kept");
  assert.deepEqual(sizeOf(k, m.panels()[0]), [[300]], "Notes keeps its stored size");
  assert.deepEqual(rangeOf(k, m.panels()[2]), [[28, 28]], "Graph keeps its collapsed state");
  assert.ok(m.words().includes("Alpha"));
});

// ---- AC-B3-VLT-8: New note and Edit in the Note header ----

test("AC-B3-VLT-8 New note in the Note header keeps the target folder, the name prompt and the create-only write", async () => {
  const { k, vault } = await boot();
  const m = await mount(k);
  k.press(m.node("vault-new"), {}, m.cx);
  m.draw();
  assert.equal(k.walk(m.tree).filter((n) => n.kind === "input").length, 1);
  assert.ok(m.words().some((w) => w.includes("in the vault root")), `drawn: ${JSON.stringify(m.words())}`);
  m.view.nameInput.set_value("Beta");
  k.press(m.node("name-ok"), {}, m.cx);
  assert.ok(await m.settle((x) => x.words().some((w) => /already exists|taken/i.test(w))), "a name that exists is refused");
  assert.deepEqual(k.counts.writes.filter(([p]) => p.endsWith("Beta.md")).every(([, , prev]) => prev === null), true);
  assert.equal(readFileSync(join(vault, "Beta.md"), "utf8"), "text of Beta\n", "nothing overwritten");
  m.view.nameInput.set_value("Fresh");
  k.press(m.node("name-ok"), {}, m.cx);
  assert.ok(await m.settle((x) => x.view.note === "Fresh.md"), "the new note opens");
});

test("AC-B3-VLT-8 Edit in the Note header opens the editor for the open note", async () => {
  const { k } = await boot();
  const m = await mount(k);
  m.k.press(m.node("note-Alpha.md"), {}, m.cx);
  assert.ok(await m.settle((x) => x.view.note === "Alpha.md"));
  k.press(m.node("vault-edit"), {}, m.cx);
  m.draw();
  assert.ok(m.view.editor, "the editor is open");
});
