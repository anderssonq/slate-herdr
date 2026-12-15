// R26 live cx for Wave B4 Vault (AC-B4-VLT-1, R55): a click on a note (tree row, graph node, wikilink) opens a collapsed Note section, or ends a Maximize
// on another view, and shows the note. Every render and every handler runs with a cx that dies when the call returns. Contract: tests/vault-b4.test.js.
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
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });
const KEY = "slate-herdr.sections.vault";
// R91: the Note starts collapsed with no record; tests that collapse it by its header seed an open record first.
const OPEN = { v: 1, sizes: {}, collapsed: [], hidden: ["graph"], max: null, before: null, epoch: 0 }; // Graph is hidden by default
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
const FILES = { "Alpha.md": "text of Alpha [[Beta]]\n", "Beta.md": "text of Beta\n", "sub/Gamma.md": "text of Gamma\n" };

async function boot() {
  errors.length = 0;
  const { b2kit } = await load("tests/support/b2-kit.js");
  const { during } = await load("tests/support/live-cx.js");
  const k = await b2kit();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vlb4-")));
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
  cx.spawn = (task) => { k.counts.spawns++; return Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); }); };
  during(cx, (c) => view.init({}, c));
  const m = { k, view, cx, during, vault, tree: null };
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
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
  m.press = (id, event = {}) => {
    const node = m.node(id);
    assert.ok(node && k.handlerOf(node), `a pressable "${id}" is drawn`);
    during(k.cx(), (c) => k.handlerOf(node)(event, c));
    m.draw();
  };
  m.open = async (path) => { m.press(`note-${path}`); assert.ok(await m.settle((x) => x.view.note === path && x.view.text !== ""), path); };
  m.textView = () => k.walk(m.tree).find((n) => n.kind === "text-view") ?? null;
  m.shows = (path) => m.textView()?.arg.id === `vault-md-${path}`;
  assert.ok(await m.settle((x) => x.words().includes("Alpha")), "the notes are listed");
  return m;
}
const noStale = (m) => {
  const all = [...errors.map((e) => String(e?.message ?? e)), ...m.words()];
  assert.deepEqual(all.filter((s) => /stale context/i.test(s)), [], "no stale-context error");
  assert.deepEqual(errors.map((e) => String(e?.message ?? e)), [], "no unhandled rejection");
};

test("AC-B4-VLT-1 R26 a tree row click (cx that dies) opens a collapsed Note and shows the clicked note, also on the next render", async () => {
  const m = await boot();
  m.k.state.shared[KEY] = structuredClone(OPEN);
  m.press("note");
  m.press("note-Beta.md");
  assert.ok(await m.settle((x) => x.shows("Beta.md")));
  assert.deepEqual(m.record().collapsed, []);
  m.draw();
  assert.ok(m.shows("Beta.md"), "still shown on the next render");
  noStale(m);
});

test("AC-B4-VLT-1 R26 Maximize on Notes: a note row click (cx that dies) ends the maximize and shows the note", async () => {
  const m = await boot();
  m.press("max-notes");
  assert.equal(m.record().max, "notes");
  m.press("note-Alpha.md");
  assert.ok(await m.settle((x) => x.shows("Alpha.md")));
  assert.equal(m.record().max, null);
  assert.deepEqual(m.record().collapsed, []);
  noStale(m);
});

test("AC-B4-VLT-1 R26 a folder click (cx that dies) leaves a collapsed Note collapsed", async () => {
  const m = await boot();
  m.k.state.shared[KEY] = structuredClone(OPEN);
  m.press("note");
  const before = JSON.stringify(m.record());
  m.press("note-sub");
  assert.ok(await m.settle((x) => x.node("note-sub/Gamma.md") !== null));
  assert.equal(JSON.stringify(m.record()), before);
  noStale(m);
});

test("AC-B4-VLT-1 R26 a graph node click (cx that dies) opens a collapsed Note and shows the clicked note", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  const { readSections } = await load("lib/sections.js");
  const spec = [{ id: "notes", title: "Notes", size: 220, shown: true }, { id: "note", title: "Note", size: null, shown: true }, { id: "graph", title: "Graph", size: 200, shown: false }];
  m.k.state.shared[KEY] = { ...readSections(undefined, spec), hidden: [] };
  m.draw();
  m.press("note");
  assert.ok(await m.settle((x) => x.node("gnode-Beta.md") !== null), "the graph shows Beta");
  m.press("gnode-Beta.md");
  assert.ok(await m.settle((x) => x.shows("Beta.md")));
  assert.ok(!m.record().collapsed.includes("note"));
  noStale(m);
});

test("AC-B4-VLT-1 R26 a wikilink click (cx that dies) opens the linked note", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.during(m.cx, (c) => m.k.linkClick(m.textView(), "note:Beta", c));
  assert.ok(await m.settle((x) => x.shows("Beta.md")));
  noStale(m);
});

test("AC-B4-VLT-1 R26 unsaved edits: the question comes first with the Note collapsed; Discard (cx that dies) opens the Note on the clicked note", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.press("vault-edit");
  m.during(m.cx, (c) => m.view.editor.type("unsaved edit", c));
  m.draw();
  m.press("note");
  const collapsed = JSON.stringify(m.record());
  m.press("note-Beta.md");
  assert.ok(m.words().includes("Unsaved changes."), "the question is drawn at card level");
  assert.equal(JSON.stringify(m.record()), collapsed, "not opened before the answer");
  m.press("vault-ask-discard");
  assert.ok(await m.settle((x) => x.shows("Beta.md")));
  assert.deepEqual(m.record().collapsed, []);
  noStale(m);
});
