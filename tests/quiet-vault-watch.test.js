// The folder watch of the Vault reads once per quiet period (600 ms, 2.5 s at most), and not while nobody sees the module: what changed
// meanwhile is read once when it shows again. The host is a stand-in that counts; the clock moves only when a test says so.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { state, fakeCx } from "./support/mod-stubs.js";
import { during } from "./support/live-cx.js";

const V1 = "/v1", V2 = "/v2", A = `${V1}/A.md`, B = `${V1}/B.md`;
const herdr = globalThis.__herdsidianStubs.herdr;
let now, waits, watches, finds, awk, reads, texts, visible, find;
Date.now = () => now;

const turn = () => new Promise((resolve) => setImmediate(resolve));
async function flush() { for (let i = 0; i < 40; i++) await turn(); }
// Moves the clock and ends every wait on the way, in order.
async function pass(ms) {
  const end = now + ms;
  for (;;) {
    const next = waits.filter((w) => w.at <= end).sort((a, b) => a.at - b.at)[0];
    if (!next) break;
    waits.splice(waits.indexOf(next), 1);
    now = Math.max(now, next.at);
    next.resolve();
    await flush();
  }
  now = end;
  await flush();
}

// Before the import: a mod takes its functions once.
Object.assign(herdr, {
  checking: () => false, home: () => "/nowhere", window: () => ({ visible }),
  watchFolder: (path) => {
    let settle;
    const watch = Object.assign(new Promise((resolve, reject) => { settle = { resolve, reject }; }), { path, open: true });
    watch.end = (how, value) => { watch.open = false; settle[how](value); };
    watch.cancel = () => watch.end("resolve", []);
    watches.push(watch);
    return watch;
  },
});
const { default: Vault } = await import("../mods/sh-vault/main.js");

beforeEach(() => {
  now = 1_800_000_000_000; waits = []; watches = []; finds = 0; awk = []; reads = []; visible = true; find = null;
  texts = { [A]: "one", [B]: "bee", [`${V2}/A.md`]: "other" };
  Object.assign(state, { shared: { "herdsidian.vault": V1 }, props: {}, layout: { id: "root", children: [{ id: "side-panel", hidden: false, children: [{ id: "side-body", active: "vault", children: [{ id: "vault" }, { id: "files" }] }] }] } });
  state.exec = async (cmd, args) => {
    if (cmd === "find") { finds++; await find; return { code: 0, stdout: Object.keys(texts).filter((p) => p.startsWith(args[0])).join("\n"), stderr: "" }; }
    if (cmd === "awk") { awk.push(args.slice(1)); return { code: 0, stdout: args.slice(1).map((f) => `F\t${f}\n`).join(""), stderr: "" }; }
    return { code: 0, stdout: "", stderr: "" };
  };
  state.readTextFile = async (path) => { reads.push(path); return texts[path] ?? null; };
  state.writeTextFile = async (path, text, expected) => { if (texts[path] !== expected) throw new Error("stale snapshot"); texts[path] = text; };
});

// A shown Vault that has read its folder; the counters start at 0 after it.
async function mount(note = null) {
  const cx = Object.assign(fakeCx(), { notifies: 0, notify() { cx.notifies++; }, sleep: (ms) => new Promise((resolve) => { waits.push({ at: now + ms, resolve }); }) });
  const view = new Vault();
  during(cx, (c) => view.init({}, c));
  const m = {
    view, cx,
    async draw() { during(cx, (c) => view.render(c)); await flush(); },
    async show(child) { state.layout.children[0].children[0].active = child; if (child === "vault" && visible) await m.draw(); },
    edit(text) { view.editor.set_value(text); during(cx, (c) => view.editor.fire("change", {}, c)); },
    zero() { finds = 0; awk = []; reads = []; cx.notifies = 0; },
    readsOf: (path) => reads.filter((p) => p === path).length,
  };
  await flush();
  await m.draw();
  if (note) { during(cx, (c) => view.open(note, c)); await flush(); assert.equal(view.note, note); }
  m.zero();
  return m;
}
const live = (path = V1) => watches.filter((w) => w.path === path && w.open).at(-1);
async function change(...paths) { live().end("resolve", paths); await flush(); }

test("many changes in a row are one read, 600 ms after the last, with every path of them", async () => {
  const m = await mount("A.md");
  texts[A] = "two";
  for (const path of [A, B, A, B, B]) { await change(path); await pass(200); }
  assert.deepEqual([finds, m.readsOf(A), m.cx.notifies], [0, 0, 0], "nothing yet");
  await pass(399);
  assert.equal(finds, 0);
  await pass(1);
  assert.deepEqual([finds, awk, m.readsOf(A), m.view.text], [1, [["A.md", "B.md"]], 1, "two"]);
  assert.ok(m.cx.notifies <= 3, String(m.cx.notifies));
  await pass(10000);
  assert.equal(finds, 1);
});

test("changes that never stop are read every 2.5 s", async () => {
  await mount();
  for (let i = 0; i < 24; i++) { await change(A); await pass(100); }
  assert.equal(finds, 0);
  await change(A);
  await pass(100);
  assert.equal(finds, 1);
});

test("hidden files of the vault start no read, also inside a quiet period", async () => {
  await mount();
  await change(A);
  await pass(500);
  await change(`${V1}/.obsidian/workspace.json`);
  await pass(100);
  assert.equal(finds, 1);
  await change(`${V1}/.obsidian/workspace.json`);
  await pass(5000);
  assert.equal(finds, 1);
});

test("a watch that fails right after a change does not lose the change, and is started again", async () => {
  await mount();
  await change(A);
  live().end("reject", new Error("gone"));
  await pass(600);
  assert.equal(finds, 1);
  await pass(1000);
  assert.ok(live(), "a new watch");
});

for (const [how, hide, show] of [
  ["another module is shown", (m) => m.show("files"), (m) => m.show("vault")],
  ["the side panel is hidden", () => { state.layout.children[0].hidden = true; }, (m) => { state.layout.children[0].hidden = false; return m.draw(); }],
  ["the window is not visible", () => { visible = false; }, (m) => { visible = true; return m.draw(); }],
]) {
  test(`${how}: nothing runs, and one read catches up when Vault shows again`, async () => {
    const m = await mount("A.md");
    await hide(m);
    texts[A] = "two";
    for (const path of [A, B, A]) { await change(path); await pass(5000); }
    assert.deepEqual([finds, awk, reads, m.cx.notifies], [0, [], [], 0]);
    await show(m);
    assert.deepEqual([finds, awk, m.readsOf(A), m.view.text, m.view.loaded], [1, [["A.md", "B.md"]], 1, "two", "two"]);
    await m.draw();
    await pass(5000);
    assert.equal(finds, 1, "once");
  });
}

test("Vault is hidden during the quiet period: the read waits for it to show; shown again with no change: no read", async () => {
  const m = await mount();
  await change(A);
  await m.show("files");
  await pass(600);
  assert.equal(finds, 0);
  await m.show("vault");
  assert.equal(finds, 1);
  await m.show("files");
  await m.show("vault");
  assert.equal(finds, 1);
});

test("a layout without the side panel: Vault counts as shown", async () => {
  await mount();
  state.layout = { id: "root", children: [] };
  await change(A);
  await pass(600);
  assert.equal(finds, 1);
});

test("unsaved edits stay when the note changed on disk while Vault was hidden, and Save asks: nothing is overwritten", async () => {
  const m = await mount("A.md");
  during(m.cx, (c) => m.view.toggleEdit(c));
  m.edit("mine");
  await m.show("files");
  texts[A] = "theirs";
  await change(A);
  await pass(5000);
  await m.show("vault");
  assert.deepEqual([m.view.text, m.view.editor.value(), m.view.loaded, m.view.dirty], ["mine", "mine", "one", true]);
  during(m.cx, (c) => m.view.save(false, c));
  await flush();
  assert.equal(texts[A], "theirs");
  assert.ok(m.view.conflict, "Reload or Overwrite");
  assert.equal(m.view.text, "mine");
});

test("an open editor with no edits has the text of the disk when Vault shows again", async () => {
  const m = await mount("A.md");
  during(m.cx, (c) => m.view.toggleEdit(c));
  await m.show("files");
  texts[A] = "two";
  await change(A);
  await pass(5000);
  await m.show("vault");
  assert.deepEqual([m.view.editor.value(), m.view.text, m.view.dirty], ["two", "two", false]);
});

test("typed before the read of the quiet period: the edit stays, and Save does not overwrite the disk", async () => {
  const m = await mount("A.md");
  during(m.cx, (c) => m.view.toggleEdit(c));
  texts[A] = "theirs";
  await change(A);
  m.edit("mine");
  await pass(600);
  assert.equal(m.view.text, "mine");
  during(m.cx, (c) => m.view.save(false, c));
  await flush();
  assert.deepEqual([texts[A], Boolean(m.view.conflict)], ["theirs", true]);
});

test("another vault: what waited for the old one is dropped", async () => {
  const m = await mount();
  await change(A);
  state.shared["herdsidian.vault"] = V2;
  await m.draw();
  await pass(0);
  assert.equal(m.view.vault, V2);
  m.zero();
  await pass(5000);
  await m.draw();
  assert.equal(finds, 0);
});
