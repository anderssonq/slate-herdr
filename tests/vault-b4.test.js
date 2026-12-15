// Wave B4, Vault (AC-B4-VLT-1, R55): a click on a note (tree row, local graph node, wikilink in the reader) shows that note: when the Note section is
// collapsed, or covered by a Maximize on another section, it opens first (the same rule as Files AC-B3-FILES-1). A folder click does not open it. With
// unsaved edits the existing question comes first and Discard or Save then open the note; the stored sections record changes only after the answer.
// Contract: opening = the sections record gets `note` out of `collapsed` and a Maximize on another view ends (`max` null, the sizes and collapsed states
// from `before` come back), `epoch + 1` (so the sizes apply); a click that finds the Note already open and shown changes the record not at all.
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
const KEY = "slate-herdr.sections.vault";
// R90: the Note starts collapsed with no record. A test that collapses it first seeds an open record.
const OPEN = { v: 1, sizes: {}, collapsed: [], hidden: ["graph"], max: null, before: null, epoch: 0 }; // Graph is hidden by default
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
const FILES = { "Alpha.md": "text of Alpha [[Beta]]\n", "Beta.md": "text of Beta\n", "sub/Gamma.md": "text of Gamma\n" };

async function boot() {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const k = await b2kit();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vb4-")));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault);
  for (const [rel, text] of Object.entries(FILES)) { mkdirSync(dirname(join(vault, rel)), { recursive: true }); writeFileSync(join(vault, rel), text); }
  const host = realHost({ root: base });
  k.state.exec = (cmd, args = [], opts = {}) => host.exec(cmd, args, opts);
  k.state.readTextFile = async (p) => host.readTextFile(p);
  k.state.writeTextFile = async (p, text, expected) => { k.counts.writes.push([p, text, expected]); return host.writeTextFile(p, text, expected); };
  k.state.shared["herdsidian.vault"] = vault;
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: join(base, "proj") }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: join(base, "proj") };
  const { default: Vault } = await load("mods/sh-vault/main.js");
  const view = new Vault();
  const cx = k.cx();
  view.init({}, cx);
  const m = { k, view, cx, vault, tree: null };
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
  m.press = (id, event = {}) => { k.press(m.node(id), event, cx); m.draw(); };
  m.open = async (path) => { m.press(`note-${path}`); assert.ok(await m.settle((x) => x.view.note === path && x.view.text !== ""), path); };
  m.edit = async (text) => { m.press("vault-edit"); m.view.editor.type(text, cx); m.draw(); assert.equal(m.view.dirty, true); };
  m.textView = () => k.walk(m.tree).find((n) => n.kind === "text-view") ?? null;
  m.shows = (path) => m.textView()?.arg.id === `vault-md-${path}`;
  assert.ok(await m.settle((x) => x.words().includes("Alpha")), "the notes are listed");
  return m;
}
const noteOpen = (m) => !m.record()?.collapsed?.includes("note") && m.record()?.max !== "notes";

test("AC-B4-VLT-1 a tree row click with the Note section collapsed opens it and shows the clicked note; the open state is stored", async () => {
  const m = await boot();
  m.k.state.shared[KEY] = OPEN;
  m.press("note");
  assert.deepEqual(m.record().collapsed, ["note"]);
  const epoch = m.record().epoch;
  m.press("note-Beta.md");
  assert.ok(await m.settle((x) => x.shows("Beta.md")), `the reader shows Beta; note: ${m.view.note}`);
  assert.deepEqual(m.record().collapsed, [], "the Note is open in the stored record");
  assert.equal(m.record().epoch, epoch + 1, "the group id changed so the sizes apply");
  assert.equal(m.node("note") !== null && m.k.has(m.node("note"), "h", 28), true);
});

test("AC-B4-VLT-1 Maximize on Notes covers the Note: a note click ends the maximize, brings the sizes from before back and shows the note", async () => {
  const m = await boot();
  m.k.dragEnd(m.k.groups(m.tree)[0], [260, 300], m.cx);
  m.draw();
  m.press("max-notes");
  assert.equal(m.record().max, "notes");
  assert.deepEqual(m.record().collapsed, ["note"]);
  m.press("note-Alpha.md");
  assert.ok(await m.settle((x) => x.shows("Alpha.md")), "the reader shows Alpha");
  assert.equal(m.record().max, null, "the maximize ended");
  assert.deepEqual(m.record().collapsed, [], "the Note is open");
  assert.equal(m.record().sizes.notes, 260, "the sizes from before");
});

test("AC-B4-VLT-1 a click on the note that is already open opens a collapsed Note too", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.press("note");
  assert.deepEqual(m.record().collapsed, ["note"]);
  m.press("note-Alpha.md");
  assert.deepEqual(m.record().collapsed, []);
  assert.ok(await m.settle((x) => x.shows("Alpha.md")));
});

test("AC-B4-VLT-1 a click while the Note is already open and shown, with an open stored record, changes nothing in the stored record", async () => {
  const m = await boot();
  m.k.state.shared[KEY] = structuredClone(OPEN);
  await m.open("Alpha.md");
  await m.open("Beta.md");
  assert.deepEqual(m.record(), OPEN, "no section state was written");
});

test("AC-B4-VLT-1 a folder click only opens or closes the folder: the Note stays collapsed and no note opens", async () => {
  const m = await boot();
  m.k.state.shared[KEY] = structuredClone(OPEN); // R91: start from an open Note, so the press below collapses it
  m.press("note");
  const before = JSON.stringify(m.record());
  m.press("note-sub");
  assert.ok(await m.settle((x) => x.node("note-sub/Gamma.md") !== null), "the folder opens");
  assert.equal(JSON.stringify(m.record()), before, "the record is the same");
  assert.equal(m.view.note, null);
  m.press("max-notes");
  const maxed = JSON.stringify(m.record());
  m.press("note-sub");
  assert.equal(JSON.stringify(m.record()), maxed, "also under a Maximize on Notes");
});

test("AC-B4-VLT-1 a local graph node click opens a collapsed Note and shows the clicked note", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  const { readSections } = await load("lib/sections.js");
  const spec = [{ id: "notes", title: "Notes", size: 220, shown: true }, { id: "note", title: "Note", size: null, shown: true }, { id: "graph", title: "Graph", size: 200, shown: false }];
  m.k.state.shared[KEY] = { ...readSections(undefined, spec), hidden: [] };
  m.draw();
  m.press("note");
  assert.ok(m.record().collapsed.includes("note"));
  assert.ok(await m.settle((x) => x.node("gnode-Beta.md") !== null), `the graph shows Beta; drawn ids: ${JSON.stringify(m.k.walk(m.tree).map((n) => n.nodeId).filter(Boolean))}`);
  m.press("gnode-Beta.md");
  assert.ok(await m.settle((x) => x.shows("Beta.md")), "the reader shows Beta");
  assert.ok(!m.record().collapsed.includes("note"), "the Note is open");
});

test("AC-B4-VLT-1 a wikilink in the reader opens that note and keeps the Note maximized if it was", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.press("max-note");
  assert.equal(m.record().max, "note");
  m.k.linkClick(m.textView(), "note:Beta", m.cx);
  assert.ok(await m.settle((x) => x.shows("Beta.md")), "the link opens Beta");
  assert.equal(m.record().max, "note", "the Note stays maximized");
});

test("AC-B4-VLT-1 with unsaved edits the question comes first: the Note stays collapsed until the answer; Discard then opens the clicked note", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  await m.edit("unsaved edit");
  m.press("note");
  const collapsed = JSON.stringify(m.record());
  m.press("note-Beta.md");
  assert.ok(m.words().includes("Unsaved changes."), `the question is drawn at card level; drawn: ${JSON.stringify(m.words())}`);
  assert.equal(JSON.stringify(m.record()), collapsed, "the Note is not opened before the answer");
  assert.equal(m.view.note, "Alpha.md");
  m.press("vault-ask-discard");
  assert.ok(await m.settle((x) => x.shows("Beta.md")), "the clicked note shows after Discard");
  assert.deepEqual(m.record().collapsed, [], "and the Note is open");
});

test("AC-B4-VLT-1 with unsaved edits Save writes first, then the Note opens on the clicked note; Cancel leaves everything as it was", async () => {
  const s = await boot();
  await s.open("Alpha.md");
  await s.edit("edit to keep");
  s.press("note");
  s.press("note-Beta.md");
  s.press("vault-ask-save");
  assert.ok(await s.settle((x) => x.shows("Beta.md")), "the clicked note shows after Save");
  assert.equal(readFileSync(join(s.vault, "Alpha.md"), "utf8"), "edit to keep");
  assert.deepEqual(s.record().collapsed, []);
  const c = await boot();
  await c.open("Alpha.md");
  await c.edit("unsaved");
  c.press("note");
  const before = JSON.stringify(c.record());
  c.press("note-Beta.md");
  c.press("vault-ask-cancel");
  assert.equal(c.view.note, "Alpha.md");
  assert.equal(JSON.stringify(c.record()), before, "still collapsed");
  assert.deepEqual(c.k.counts.writes, []);
});
