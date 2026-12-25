// The Vault keeps its scroll: the tree has one handle, the reader one for each note, and the editor opens near the lines that were read.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { realHost } from "./support/real-host.js";
import { KEEP_SCROLLS, lineAtView, noteScrolls } from "../mods/sh-vault/vault-scroll.js";

const { b2kit } = await import("./support/b2-kit.js");
const { during } = await import("./support/live-cx.js");
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const handle = (y = 0) => ({ y, released: false, offset() { return { x: 0, y: this.y }; }, content_size: () => ({ width: 300, height: 1000 }), viewport_size: () => ({ width: 300, height: 100 }), release() { this.released = true; return true; } });
const screen = { zoom: 1, drawing: false }; // what settings() says: a mod keeps the function it imported first
const TEXT = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");

async function boot() {
  const k = await b2kit();
  globalThis.__herdsidianStubs.herdr.settings = () => ({ zoom: screen.zoom });
  globalThis.__herdsidianStubs["gpui-base"].ScrollHandle = { new: () => {
    if (screen.drawing) throw new Error("ScrollHandle.new() cannot run during render");
    return handle();
  } };
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vlsc-")));
  bases.push(base);
  const vaults = ["vault", "second"].map((name) => join(base, name));
  for (const vault of vaults) for (const rel of ["Alpha.md", "Beta.md"]) { mkdirSync(dirname(join(vault, rel)), { recursive: true }); writeFileSync(join(vault, rel), TEXT); }
  const host = realHost({ root: base });
  k.state.exec = (cmd, args = [], opts = {}) => host.exec(cmd, args, opts);
  k.state.readTextFile = async (p) => host.readTextFile(p);
  k.state.writeTextFile = async (p, text, expected) => host.writeTextFile(p, text, expected);
  k.state.shared["herdsidian.vault"] = vaults[0];
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: base }];
  const errors = [];
  const { default: Vault } = await import("../mods/sh-vault/main.js");
  const view = new Vault(), cx = k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  during(cx, (c) => view.init({}, c));
  const m = { k, view, vaults, errors, tree: null };
  m.draw = () => {
    screen.drawing = true;
    try { return (m.tree = during(cx, (c) => view.render(c))); } finally { screen.drawing = false; }
  };
  m.run = (fn) => { during(cx, fn); m.draw(); };
  m.until = async (done, what) => {
    for (let i = 0; i < 200; i++) { m.draw(); if (done()) return; await sleep(20); }
    assert.fail(`never: ${what}`);
  };
  m.tracked = (id) => k.walk(m.tree).find((n) => n.nodeId === id)?.calls.find(([name]) => name === "track_scroll")?.[1][0];
  m.open = async (path) => { m.run((c) => view.open(path, c)); await m.until(() => view.note === path && m.tracked("vault-read"), path); };
  await m.until(() => view.all.length === 2, "the notes are listed");
  return m;
}

test("the tree keeps one handle when the first note opens and the sections are drawn anew", async () => {
  const m = await boot();
  const before = m.tracked("vault-tree");
  assert.ok(before);
  await m.open("Alpha.md");
  assert.equal(m.tracked("vault-tree"), before);
  assert.deepEqual(m.errors, []);
});

test("Edit, Save and Done come back to the same place of the reader", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  const before = m.tracked("vault-read");
  before.y = 400;
  m.run((c) => m.view.toggleEdit(c));
  const editor = m.view.editor;
  m.run((c) => editor.type(`${TEXT}\nmore`, c));
  m.run((c) => m.view.save(false, c));
  await m.until(() => !m.view.dirty, "saved");
  assert.equal(m.view.editor, editor, "Save keeps the editor");
  assert.ok(!editor.calls.some(([name]) => name === "set_value"), "and does not write its text again");
  m.run((c) => m.view.toggleEdit(c));
  assert.equal(m.tracked("vault-read"), before);
  assert.equal(before.y, 400);
  assert.deepEqual(m.errors, []);
});

test("Edit puts the cursor on the last line that was in view; at the top it leaves it alone", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.run((c) => m.view.toggleEdit(c));
  assert.ok(!m.view.editor.calls.some(([name]) => name === "set_selected_range"));
  m.run((c) => m.view.toggleEdit(c));
  m.tracked("vault-read").y = 400;
  m.run((c) => m.view.toggleEdit(c));
  const at = TEXT.indexOf("line 50");
  assert.deepEqual(m.view.editor.calls.find(([name]) => name === "set_selected_range")[1], { start: at, end: at });
});

test("each note has its own place, and a note opened again comes back to it", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  const alpha = m.tracked("vault-read");
  await m.open("Beta.md");
  assert.notEqual(m.tracked("vault-read"), alpha);
  await m.open("Alpha.md");
  assert.equal(m.tracked("vault-read"), alpha);
});

test("the height of the text is kept for the frames in which Herdr has not built it yet, and follows a shorter text", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  const all = () => m.k.walk(m.tree), callOf = (node, name) => node.calls.find(([n]) => n === name)?.[1][0];
  const box = () => all().find((n) => n.kids.some((c) => c?.kids?.some((k) => k?.kind === "text-view")));
  const measure = (height) => m.run((c) => callOf(box().kids[0], "on_size_change")({ width: 300, height }, c));
  assert.equal(callOf(box(), "min_h"), 0);
  measure(4310);
  assert.equal(callOf(box(), "min_h"), 4310);
  m.run((c) => m.view.toggleEdit(c));
  m.run((c) => m.view.toggleEdit(c));
  measure(0);
  assert.equal(callOf(box(), "min_h"), 4310, "0 px is a text that is not built");
  measure(900);
  assert.equal(callOf(box(), "min_h"), 900);
  await m.open("Beta.md");
  assert.equal(callOf(box(), "min_h"), 0, "another note has its own");
  assert.deepEqual(m.errors, []);
});

test("a change on disk while the editor is open keeps the cursor, inside the new text", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.run((c) => m.view.toggleEdit(c));
  m.view.editor.selected_range = () => ({ start: 300, end: 310 });
  writeFileSync(join(m.vaults[0], "Alpha.md"), "short");
  m.run((c) => m.view.refreshNote(c, [join(m.vaults[0], "Alpha.md")]));
  await m.until(() => m.view.text === "short", "reloaded");
  assert.deepEqual(m.view.editor.calls.filter(([name]) => name === "set_selected_range").at(-1)[1], { start: 5, end: 5 });
  assert.deepEqual(m.errors, []);
});

test("another vault starts with new handles", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  const tree = m.tracked("vault-tree"), alpha = m.tracked("vault-read");
  m.k.state.shared["herdsidian.vault"] = m.vaults[1];
  m.run((c) => m.view.setVault(m.vaults[1], c));
  assert.ok(tree.released && alpha.released);
  await m.until(() => m.view.all.length === 2, "the second vault is listed");
  await m.open("Alpha.md");
  assert.notEqual(m.tracked("vault-read"), alpha);
  assert.deepEqual(m.errors, []);
});

test("a rename moves the place with the note, also under a folder; a delete drops it", () => {
  const s = noteScrolls(() => handle());
  const a = s.of("dir/a.md"), b = s.of("dirt/b.md");
  a.height = 700;
  s.moved("dir", "new");
  assert.equal(s.of("new/a.md"), a);
  assert.equal(s.of("dirt/b.md"), b);
  s.forget("new");
  assert.ok(a.handle.released && !b.handle.released);
  assert.notEqual(s.of("new/a.md"), a);
});

test("a rename onto a name that still has an old place keeps the one of the renamed note", () => {
  const s = noteScrolls(() => handle());
  const a = s.of("a.md"), stale = s.of("b.md");
  s.moved("a.md", "b.md");
  assert.equal(s.of("b.md"), a);
  assert.ok(stale.handle.released && !a.handle.released);
  s.moved("b.md", "B.md");
  assert.equal(s.of("B.md"), a, "only the case changes");
});

test("in the view: a renamed open note stays where it was, and a deleted one gives its place back", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  const alpha = m.tracked("vault-read");
  m.run((c) => m.view.requestRename({ path: "Alpha.md", kind: "note" }, c));
  await m.until(() => m.k.walk(m.tree).some((n) => n.nodeId === "name-ok"), "the prompt");
  m.view.nameInput.set_value("Gamma");
  m.run((c) => m.view.submitName(c));
  await m.until(() => m.view.note === "Gamma.md", "renamed");
  assert.equal(m.tracked("vault-read"), alpha);
  m.run((c) => m.view.requestDelete({ path: "Gamma.md", kind: "note" }, c));
  await m.until(() => m.k.walk(m.tree).some((n) => n.nodeId === "delete-confirm"), "the card");
  m.run((c) => m.view.deleteConfirm(c));
  await m.until(() => alpha.released, "released");
  assert.deepEqual(m.errors, []);
});

test("the height is kept in the pixels of the layout, whatever the zoom", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  try {
    screen.zoom = 1.25;
    const place = m.view.readScrolls.of("Alpha.md");
    m.run((c) => m.view.callbacks().textHeight(place, 1000, c));
    assert.equal(place.height, 800);
  } finally { screen.zoom = 1; }
});

test("only the newest notes are kept, and the one asked for last is never the one released", () => {
  const s = noteScrolls(() => handle());
  const first = s.of("0.md"), second = s.of("1.md");
  for (let i = 2; i < KEEP_SCROLLS; i++) s.of(`${i}.md`);
  s.of("0.md");
  const last = s.of("last.md");
  assert.ok(second.handle.released && !first.handle.released && !last.handle.released);
});

test("the line in view: null at the top or before the first frame, and never past the last line", () => {
  assert.equal(lineAtView(TEXT, handle(0)), null);
  assert.equal(lineAtView(TEXT, { ...handle(10), content_size: () => ({ width: 0, height: 0 }) }), null);
  assert.equal(lineAtView(TEXT, handle(900)), TEXT.indexOf("line 99"));
});
