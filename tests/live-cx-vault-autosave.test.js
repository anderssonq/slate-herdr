// Back to reading saves the note: the pencil, Done and the key run the same toggle. Real files in a temp vault; every cx dies when its call returns.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realHost } from "./support/real-host.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";

// Herdr stops the tasks of a view when it closes, at their next host call; a task with `owner: null` goes on.
const owner = new AsyncLocalStorage();
const alive = (value) => (owner.getStore()?.closed ? new Promise(() => {}) : value);
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function boot() {
  const k = await b2kit();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vas-")));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault);
  writeFileSync(join(vault, "Alpha.md"), "first\n");
  writeFileSync(join(vault, "Beta.md"), "beta\n");
  k.state.afterWrite = null;
  const host = realHost({ root: base }), writes = [], gate = { wait: null, read: null };
  k.state.exec = (...args) => host.exec(...args);
  k.state.readTextFile = async (p) => { await gate.read; return alive(await host.readTextFile(p)); };
  k.state.writeTextFile = async (p, text, expected) => { await alive(); writes.push(text); await gate.wait; const r = await host.writeTextFile(p, text, expected); k.state.afterWrite?.(); return alive(r); };
  k.state.shared["herdsidian.vault"] = vault;
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: base }];
  const errors = [];
  const { default: Vault } = await import("../mods/sh-vault/main.js");
  const view = new Vault(), cx = k.cx();
  cx.spawn = (task, options) => owner.run(options?.owner === null ? null : view, () => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); }));
  during(cx, (c) => view.init({}, c));
  const m = { k, view, cx, errors, writes, gate, tree: null };
  m.file = (name) => join(vault, name);
  m.disk = (name) => readFileSync(m.file(name), "utf8");
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.press = (id) => { m.draw(); assert.ok(m.node(id), `${id} is drawn`); during(cx, (c) => k.handlerOf(m.node(id))({}, c)); m.draw(); };
  m.type = (text) => { during(cx, (c) => view.editor.type(text, c)); m.draw(); };
  m.until = async (done, what) => { for (let i = 0; i < 200; i++) { m.draw(); if (done()) return; await sleep(10); } assert.fail(`never: ${what}`); };
  m.close = () => { view.closed = true; return view.close(); };
  m.open = async (name) => { m.press(`note-${name}`); await m.until(() => view.note === name, name); };
  await m.until(() => view.all.length === 2, "the notes are listed");
  return m;
}

test("a new note: write, press the pencil, and it is on disk", async () => {
  const m = await boot();
  m.press("vault-new");
  m.view.nameInput.set_value("Fresh");
  m.press("name-ok");
  await m.until(() => m.view.note === "Fresh.md" && m.view.editor, "the editor of the new note");
  m.type("hello\n");
  m.press("vault-edit");
  assert.equal(m.view.editor, null, "back to reading at once");
  await m.until(() => !m.view.dirty, "saved");
  assert.equal(m.disk("Fresh.md"), "hello\n");
  assert.deepEqual(m.errors, []);
});

test("Done saves an old note too, and a toggle without a change writes nothing", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.press("vault-edit");
  m.press("vault-edit");
  await sleep(30);
  assert.deepEqual(m.writes, []);
  m.press("vault-edit");
  m.type("second\n");
  m.press("vault-done");
  await m.until(() => !m.view.dirty, "saved");
  assert.equal(m.disk("Alpha.md"), "second\n");
});

test("a note that changed on disk is not overwritten: the choice shows while reading, and the text typed stays", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.press("vault-edit");
  m.type("mine\n");
  writeFileSync(m.file("Alpha.md"), "theirs\n");
  m.press("vault-edit");
  await m.until(() => m.node("vault-overwrite"), "Reload or Overwrite");
  assert.equal(m.disk("Alpha.md"), "theirs\n");
  assert.equal(m.view.text, "mine\n");
  m.press("vault-overwrite");
  await m.until(() => m.disk("Alpha.md") === "mine\n", "overwritten when asked");
});

test("Save and then the pencil while the first write runs: no false conflict, and the newest text is the one on disk", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.press("vault-edit");
  m.type("one\n");
  let open;
  m.gate.wait = new Promise((resolve) => { open = resolve; });
  m.press("vault-save");
  await m.until(() => m.writes.length === 1, "the first write started");
  m.type("two\n");
  m.press("vault-edit");
  await sleep(30);
  assert.deepEqual(m.writes, ["one\n"], "the second one waits");
  open();
  await m.until(() => !m.view.dirty, "saved");
  assert.equal(m.view.conflict, null);
  assert.equal(m.disk("Alpha.md"), "two\n");
  assert.deepEqual(m.errors, []);
});

test("another note opened while the save runs: it opens by itself when the save ends", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.press("vault-edit");
  m.type("kept\n");
  m.press("vault-edit");
  m.press("note-Beta.md");
  await m.until(() => m.view.note === "Beta.md", "Beta opens");
  assert.equal(m.disk("Alpha.md"), "kept\n");
});

// Holds the host at `name` until the returned function runs.
function hold(m, name) {
  let open;
  m.gate[name] = new Promise((resolve) => { open = resolve; });
  return () => { m.gate[name] = null; open(); };
}

test("the text goes back to the old one while the first write runs: the old text is what stays on disk", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.press("vault-edit");
  m.type("one\n");
  const go = hold(m, "wait");
  m.press("vault-save");
  await m.until(() => m.writes.length === 1, "the first write started");
  m.type("first\n");
  m.press("vault-edit");
  go();
  await m.until(() => !m.view.saving, "saved");
  assert.equal(m.disk("Alpha.md"), "first\n");
  assert.deepEqual([m.view.text, m.view.dirty], ["first\n", false]);
});

test("the copy closes right after the pencil: the note is still written", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.press("vault-edit");
  m.type("kept\n");
  const go = hold(m, "read");
  m.press("vault-edit");
  await sleep(5);
  await m.close();
  go();
  await sleep(50);
  assert.equal(m.disk("Alpha.md"), "kept\n");
});

test("the copy closes with a second save in the queue: the newest text is written", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.press("vault-edit");
  m.type("one\n");
  const go = hold(m, "wait");
  m.press("vault-save");
  await m.until(() => m.writes.length === 1, "the first write started");
  m.type("two\n");
  m.press("vault-edit");
  await m.close();
  go();
  await sleep(50);
  assert.equal(m.disk("Alpha.md"), "two\n");
});

test("Overwrite pressed twice does not overwrite a change that came between the two", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.press("vault-edit");
  m.type("mine\n");
  writeFileSync(m.file("Alpha.md"), "theirs\n");
  m.press("vault-save");
  await m.until(() => m.node("vault-overwrite"), "Reload or Overwrite");
  const go = hold(m, "wait"), before = m.writes.length;
  m.press("vault-overwrite");
  await m.until(() => m.writes.length === before + 1, "the write started");
  m.press("vault-overwrite");
  m.k.state.afterWrite = () => writeFileSync(m.file("Alpha.md"), "theirs 2\n");
  go();
  await m.until(() => !m.view.saving, "saved");
  await sleep(30);
  assert.equal(m.disk("Alpha.md"), "theirs 2\n");
  assert.equal(m.writes.length, before + 1, "the second press has nothing left to write");
});

test("a change on disk that is seen while a save runs does not replace the text typed", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.press("vault-edit");
  m.type("one\n");
  const go = hold(m, "wait");
  m.press("vault-save");
  await m.until(() => m.writes.length === 1, "the first write started");
  m.type("first\n");
  writeFileSync(m.file("Alpha.md"), "one\n");
  during(m.cx, (c) => m.view.refreshNote(c, [m.file("Alpha.md")]));
  await sleep(30);
  assert.equal(m.view.text, "first\n");
  go();
  await m.until(() => !m.view.saving, "ended");
});

// Alpha is open with "one" typed, and the write of it waits. -> the function that lets it go
async function saving(m) {
  await m.open("Alpha.md");
  m.press("vault-edit");
  m.type("one\n");
  const go = hold(m, "wait");
  m.press("vault-save");
  await m.until(() => m.writes.length === 1, "the first write started");
  return go;
}

test("the text goes back to the old one while a write runs and another note is pressed: it asks, and nothing is lost", async () => {
  const m = await boot(), go = await saving(m);
  m.type("first\n");
  m.press("note-Beta.md");
  go();
  await m.until(() => !m.view.saving, "saved");
  await sleep(30);
  assert.deepEqual([m.view.note, m.view.text, m.view.dirty], ["Alpha.md", "first\n", true]);
  assert.ok(m.view.asking, "the question stays");
});

test("a forced write that is refused is not forced again by a second press", async () => {
  const m = await boot();
  await m.open("Alpha.md");
  m.press("vault-edit");
  m.type("mine\n");
  writeFileSync(m.file("Alpha.md"), "theirs\n");
  m.press("vault-save");
  await m.until(() => m.node("vault-overwrite"), "Reload or Overwrite");
  const go = hold(m, "wait"), before = m.writes.length;
  m.press("vault-overwrite");
  await m.until(() => m.writes.length === before + 1, "the write started");
  m.press("vault-overwrite");
  writeFileSync(m.file("Alpha.md"), "theirs 2\n");
  go();
  await m.until(() => !m.view.saving, "ended");
  assert.equal(m.disk("Alpha.md"), "theirs 2\n");
  assert.ok(m.node("vault-overwrite"), "the choice is still there");
  assert.equal(m.view.text, "mine\n");
});

test("a rename pressed while a write runs waits for it: the text is in the renamed note", async () => {
  const m = await boot(), go = await saving(m);
  during(m.cx, (c) => m.view.openPrompt({ op: "rename", rel: "Alpha.md", kind: "note", dir: "", prefill: "Alpha" }, c));
  m.view.nameInput.set_value("Gamma");
  m.press("name-ok");
  await sleep(30);
  go();
  await m.until(() => m.view.note === "Gamma.md", "renamed");
  assert.equal(m.disk("Gamma.md"), "one\n");
  assert.equal(m.view.dirty, false);
});

test("Discard while a write runs puts the old text back on disk, then opens the other note", async () => {
  const m = await boot(), go = await saving(m);
  m.press("note-Beta.md");
  during(m.cx, (c) => m.view.discard(c));
  go();
  await m.until(() => m.view.note === "Beta.md", "Beta opens");
  assert.equal(m.disk("Alpha.md"), "first\n");
});

test("Reload while a write runs never leaves a screen that differs from the disk", async () => {
  const m = await boot(), go = await saving(m);
  during(m.cx, (c) => m.view.read("Alpha.md", c, true, true));
  await sleep(30);
  go();
  await m.until(() => !m.view.saving && !m.view.asking, "ended");
  await sleep(30);
  assert.deepEqual([m.view.text, m.disk("Alpha.md"), m.view.dirty], ["one\n", "one\n", false]);
});

test("Discard after an Overwrite that waits: the change from outside stays", async () => {
  const m = await boot(), go = await saving(m);
  writeFileSync(m.file("Alpha.md"), "theirs\n");
  m.press("note-Beta.md");
  during(m.cx, (c) => m.view.save(true, c));
  during(m.cx, (c) => m.view.discard(c));
  go();
  await m.until(() => m.view.note === "Beta.md", "Beta opens");
  assert.equal(m.disk("Alpha.md"), "theirs\n");
});

test("text typed while the other note is read again after a save is asked about, not lost", async () => {
  const m = await boot(), go = await saving(m);
  during(m.cx, (c) => m.view.read("Beta.md", c));
  await m.until(() => m.view.asking, "it waits for the save");
  const goRead = hold(m, "read");
  go();
  await sleep(30);
  m.type("two\n");
  goRead();
  await sleep(30);
  assert.deepEqual([m.view.note, m.view.text], ["Alpha.md", "two\n"]);
});
