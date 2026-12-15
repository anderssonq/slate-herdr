// B7 fix loop (rulings R21, R22): Opus findings 3, 4, 6, 9, 11 and cleanup 1 for mods/sh-vault, plus the keys.json section.
// main.js runs in Node on the stub host (tests/support/mod-stubs.js) with a scripted world: files, watches and reads
// that the test settles by hand. Contract fixed here for the code author:
//   3  shared("herdsidian.vault") changes or goes absent while the open note has unsaved edits: the edits stay, `asking`
//      is set (the leave/ask path), and the old vault stays shown until Save or Discard runs `asking`.
//   4  watchFolder(...).cancel() is called for every open watch of a vault when the vault switches (also to no vault).
//   6  a reload queued while a load runs carries the changed paths (the index is updated for those notes only).
//   9  read() takes a ticket: only the newest read may show; an edit typed while a read is in flight is not lost silently
//      (either the read is dropped, or `asking` is set).
//   11 readerModel caps paragraphs and words (READER_CAP = { paragraphs, words }, result.truncated), and the model is not
//      built again for each keystroke while the editor is open.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const V1 = "/v1", V2 = "/v2";
const world = { notes: [], texts: {}, watches: [], awk: [], gateFind: null };
let stubs, Vault;

const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

async function kit() {
  if (Vault) return stubs;
  stubs = await load("tests/support/mod-stubs.js");
  const g = globalThis.__herdsidianStubs, h = g.herdr;
  h.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : "#808080") });
  h.checking = () => false;
  h.home = () => "/nowhere";
  h.pickFolder = async () => null;
  h.watchFolder = (path) => {
    const d = deferred();
    const handle = Object.assign(d.promise, { path, cancelled: false, settled: false });
    handle.deliver = (changed) => { handle.settled = true; d.resolve(changed); };
    handle.cancel = () => { handle.cancelled = true; handle.settled = true; d.resolve([]); };
    world.watches.push(handle);
    return handle;
  };
  g["gpui-base"].Button = { new: (id) => stubs.element("button", id) };
  stubs.state.exec = async (cmd, args) => {
    if (cmd === "sh" && args[0] === "-c" && args[2] === "sh-vault") {
      const out = world.notes.map((n) => `f\0${n}\0`).join("");
      return { code: 0, stdout: out, stderr: "" };
    }
    if (cmd === "sh") return { code: 0, stdout: "/state", stderr: "" };
    if (cmd === "find") {
      if (world.gateFind) await world.gateFind;
      return { code: 0, stdout: world.notes.map((n) => `${args[0]}/${n}\n`).join(""), stderr: "" };
    }
    if (cmd === "awk") {
      const files = args.slice(1);
      world.awk.push(files);
      return { code: 0, stdout: files.map((f) => `F\t${f}\n`).join(""), stderr: "" };
    }
    return { code: 0, stdout: "", stderr: "" };
  };
  stubs.state.readTextFile = async (path) => {
    if (path.endsWith("workspace.json")) return null;
    const entry = world.texts[path];
    if (typeof entry === "function") return entry();
    if (entry === undefined) throw new Error(`no file ${path}`);
    return entry;
  };
  Vault = (await load("mods/sh-vault/main.js")).default;
  return stubs;
}

function reset() {
  world.notes = ["A.md", "B.md", "C.md"];
  world.texts = { "/v1/A.md": "text of A [[B]]", "/v1/B.md": "text of B", "/v1/C.md": "text of C", "/v2/A.md": "other A" };
  world.watches = [];
  world.awk = [];
  world.gateFind = null;
}

// A shown vault with the three notes loaded.
async function boot() {
  const s = await kit();
  reset();
  s.state.shared["herdsidian.vault"] = V1;
  const cx = s.fakeCx();
  cx.sleep = () => Promise.resolve();
  const v = new Vault();
  v.init({}, cx);
  v.render(cx);
  await s.settle();
  return { s, cx, v };
}

// Open a note, then type into the editor like a person.
async function openAndEdit(f, path, text) {
  f.v.open(path, f.cx);
  await f.s.settle();
  f.v.toggleEdit(f.cx);
  f.v.editor.set_value(text);
  f.v.editor.fire("change", {}, f.cx);
}

test("fixes: the harness shows the vault and opens a note (guard for the tests below)", async () => {
  const f = await boot();
  assert.equal(f.v.vault, V1);
  assert.deepEqual(f.v.all, ["A.md", "B.md", "C.md"]);
  f.v.open("A.md", f.cx);
  await f.s.settle();
  assert.equal(f.v.note, "A.md");
  assert.equal(f.v.text, "text of A [[B]]");
});

// ---- 3: a vault change with unsaved edits

for (const [label, next] of [["changes", V2], ["goes absent", undefined]]) {
  test(`fix 3 the shared vault ${label} while the open note has unsaved edits: the edits stay and the leave path asks`, async () => {
    const f = await boot();
    await openAndEdit(f, "A.md", "my unsaved edit");
    assert.equal(f.v.dirty, true);
    f.s.state.shared["herdsidian.vault"] = next;
    f.v.render(f.cx);
    await f.s.settle();
    assert.equal(f.v.text, "my unsaved edit");
    assert.equal(f.v.note, "A.md");
    assert.ok(f.v.asking, "the leave path must be asking");
    assert.equal(f.v.vault, V1);
  });
}

test("fix 3 Discard on that question then switches the vault and closes the note", async () => {
  const f = await boot();
  await openAndEdit(f, "A.md", "my unsaved edit");
  f.s.state.shared["herdsidian.vault"] = V2;
  f.v.render(f.cx);
  await f.s.settle();
  f.v.callbacks().discard(null, f.cx);
  await f.s.settle();
  assert.equal(f.v.vault, V2);
  assert.equal(f.v.note, null);
});

test("fix 3 with no unsaved edits the vault switches at once", async () => {
  const f = await boot();
  f.v.open("A.md", f.cx);
  await f.s.settle();
  f.s.state.shared["herdsidian.vault"] = V2;
  f.v.render(f.cx);
  await f.s.settle();
  assert.equal(f.v.vault, V2);
  assert.equal(f.v.note, null);
});

// ---- R24: a vault change that was asked about is not forgotten

// Edits in A, then Herdsidian's vault moves to V2: the module asks and keeps V1 for now.
async function askedAboutVault() {
  const f = await boot();
  await openAndEdit(f, "A.md", "my unsaved edit");
  f.s.state.shared["herdsidian.vault"] = V2;
  f.v.render(f.cx);
  await f.s.settle();
  assert.ok(f.v.asking, "the vault change asks first");
  assert.equal(f.v.vault, V1);
  return f;
}
// The vault moved on, or the module asks again; never "still V1 and silent".
const settled = (f) => f.v.vault === V2 || Boolean(f.v.asking);
async function again(f) { f.v.render(f.cx); await f.s.settle(); f.v.render(f.cx); await f.s.settle(); }

test("R24 Cancel on the vault question, then Discard later: the pending vault change is applied or asked again", async () => {
  const f = await askedAboutVault();
  f.v.callbacks().cancel(null, f.cx);
  assert.equal(f.v.asking, null);
  assert.equal(f.v.vault, V1, "Cancel keeps the old vault for now");
  assert.equal(f.v.text, "my unsaved edit");
  f.v.callbacks().discard(null, f.cx);
  await again(f);
  assert.ok(settled(f), `vault ${f.v.vault}, asking ${Boolean(f.v.asking)}`);
});

test("R24 Cancel on the vault question, then Save later: the pending vault change is applied or asked again", async () => {
  const f = await askedAboutVault();
  f.v.callbacks().cancel(null, f.cx);
  f.s.state.files["/v1/A.md"] = "text of A [[B]]";
  f.v.save(false, f.cx);
  await f.s.settle();
  assert.equal(f.v.dirty, false, "the save landed");
  await again(f);
  assert.ok(settled(f), `vault ${f.v.vault}, asking ${Boolean(f.v.asking)}`);
});

test("R24 opening another note replaces the vault question; after Discard the pending vault change is not lost", async () => {
  const f = await askedAboutVault();
  f.v.open("B.md", f.cx);
  assert.ok(f.v.asking, "the question is now about opening B");
  f.v.callbacks().discard(null, f.cx);
  await again(f);
  assert.ok(settled(f), `vault ${f.v.vault}, asking ${Boolean(f.v.asking)}`);
});

test("R24 a vault change asked about and then undone by Herdsidian (back to V1) leaves nothing pending", async () => {
  const f = await askedAboutVault();
  f.s.state.shared["herdsidian.vault"] = V1;
  f.v.render(f.cx);
  await f.s.settle();
  f.v.callbacks().cancel(null, f.cx);
  f.v.callbacks().discard(null, f.cx);
  await again(f);
  assert.equal(f.v.vault, V1);
  assert.equal(f.v.asking, null);
});

// ---- 4: the old watch is cancelled

test("fix 4 every watch of the old vault is cancelled when the vault changes", async () => {
  const f = await boot();
  const old = world.watches.filter((w) => w.path === V1);
  assert.ok(old.length >= 1, "a watch was started");
  f.s.state.shared["herdsidian.vault"] = V2;
  f.v.render(f.cx);
  await f.s.settle();
  assert.equal(f.v.vault, V2);
  assert.equal(world.watches.filter((w) => w.path === V1 && !w.settled).length, 0);
  assert.equal(world.watches.filter((w) => w.path === V1).every((w) => w.cancelled || w.settled), true);
  assert.equal(world.watches.filter((w) => w.path === V1 && !w.cancelled && w.settled).length, 0, "settled only by cancel");
});

test("fix 4 the watch is cancelled when the vault goes absent, and none runs for it", async () => {
  const f = await boot();
  f.s.state.shared["herdsidian.vault"] = undefined;
  f.v.render(f.cx);
  await f.s.settle();
  assert.equal(f.v.vault, null);
  assert.equal(world.watches.filter((w) => w.path === V1 && !w.cancelled).length, 0);
  const live = world.watches.filter((w) => !w.settled);
  assert.equal(live.length, 0);
});

// ---- 6: a queued reload keeps the changed paths

test("fix 6 two quick saves of one note during a load index that note only, never the whole vault again", async () => {
  const f = await boot();
  assert.deepEqual(world.awk.at(-1), ["A.md", "B.md", "C.md"], "the first index reads every note");
  world.awk = [];
  const gate = deferred();
  world.gateFind = gate.promise;
  const watch = () => world.watches.filter((w) => w.path === V1 && !w.settled).at(-1);
  watch().deliver([`${V1}/A.md`]);
  await f.s.settle();
  watch().deliver([`${V1}/A.md`]);
  await f.s.settle();
  world.gateFind = null;
  gate.resolve();
  await f.s.settle();
  await f.s.settle();
  assert.ok(world.awk.length >= 1, "the note was indexed again");
  for (const files of world.awk) assert.deepEqual(files, ["A.md"]);
});

// ---- 9: read() tickets and edits during a read

test("fix 9 open A then B: when A's read lands last, B stays shown", async () => {
  const f = await boot();
  const a = deferred(), b = deferred();
  world.texts["/v1/A.md"] = () => a.promise;
  world.texts["/v1/B.md"] = () => b.promise;
  f.v.open("A.md", f.cx);
  f.v.open("B.md", f.cx);
  b.resolve("text of B");
  await f.s.settle();
  a.resolve("text of A");
  await f.s.settle();
  assert.equal(f.v.note, "B.md");
  assert.equal(f.v.text, "text of B");
});

test("fix 9 edits typed while a read is in flight are not dropped silently", async () => {
  const f = await boot();
  await openAndEdit(f, "A.md", "text of A [[B]]");
  f.v.editor.set_value("text of A [[B]]");
  f.v.editor.fire("change", {}, f.cx);
  assert.equal(f.v.dirty, false);
  const b = deferred();
  world.texts["/v1/B.md"] = () => b.promise;
  f.v.open("B.md", f.cx);
  f.v.editor.set_value("typed during the read");
  f.v.editor.fire("change", {}, f.cx);
  b.resolve("text of B");
  await f.s.settle();
  const kept = f.v.note === "A.md" && f.v.text === "typed during the read";
  assert.ok(kept || f.v.asking, "the edit stays, or the person is asked");
  if (!kept) assert.equal(f.v.text, "typed during the read");
});

// ---- 11: reader cost

test("fix 11 (AC-B2-VLT-9, cut) readerDoc cuts a note of 1 MiB or more and says so; a normal note is not cut", async () => {
  const { readerDoc } = await load("mods/sh-vault/vault-model.js");
  assert.equal(readerDoc("A.md", "a".repeat(1048576)).cut, true);
  assert.equal(readerDoc("A.md", "short note").cut, false);
});

test("fix 11 (AC-B2-VLT-11) readerMemo builds once for the same note and text, and again for a new text", async () => {
  const { readerMemo } = await load("mods/sh-vault/vault-model.js");
  let builds = 0;
  const memo = readerMemo((note, text) => { builds++; return { note, text }; });
  memo.get("A.md", "one");
  memo.get("A.md", "one");
  assert.equal(builds, 1);
  memo.get("A.md", "two");
  assert.equal(builds, 2);
});

test("fix 11 while the editor is open the reader is not drawn again for each keystroke (no TextView of the typed text)", async () => {
  const f = await boot();
  f.v.open("A.md", f.cx);
  await f.s.settle();
  f.v.toggleEdit(f.cx);
  f.v.render(f.cx);
  let tree;
  for (let i = 0; i < 10; i++) {
    f.v.editor.set_value(`typed ${i} words`);
    f.v.editor.fire("change", {}, f.cx);
    tree = f.v.render(f.cx);
  }
  const drawn = f.s.walk(tree).filter((n) => n.kind === "text-view").map((n) => String(n.arg?.markdown ?? ""));
  assert.equal(drawn.some((m) => m.includes("typed")), false, "the markdown view does not follow the keystrokes");
});

// ---- R21 and cleanup

test("R21 no sh-vault code builds a word from parts to dodge a lint rule", () => {
  const lib = new Set(readdirSync(new URL("lib/", root)));
  const dir = new URL("mods/sh-vault/", root);
  const own = readdirSync(dir).filter((f) => f.endsWith(".js") && !lib.has(f));
  assert.ok(own.includes("main.js"));
  for (const file of own) {
    const src = readFileSync(new URL(file, dir), "utf8");
    assert.doesNotMatch(src, /\[\s*(["'])[^"']*\1\s*(,\s*(["'])[^"']*\3\s*)+\]\s*\.join\(\s*(""|'')\s*\)/, `${file}: joined literals`);
    assert.doesNotMatch(src, /(["'])[a-z]{1,6}\1\s*\+\s*(["'])[a-z]{1,6}\2/, `${file}: concatenated literals`);
  }
});

test("cleanup vault-source.js does not export SHARED_VAULT (only vaultPath uses it)", () => {
  const src = readFileSync(new URL("mods/sh-vault/vault-source.js", root), "utf8");
  assert.doesNotMatch(src, /export\s+const\s+SHARED_VAULT/);
  assert.match(src, /SHARED_VAULT/);
});

// ---- keys

test("keys.json has a mod:sh-vault section: cmd-enter sends, cmd-s saves, cmd-e switches the mode", () => {
  const keys = JSON.parse(readFileSync(new URL("keys.json", root), "utf8"));
  assert.deepEqual(keys["mod:sh-vault"], { "cmd-enter": "sh-vault.send", "cmd-s": "sh-vault.save", "cmd-e": "sh-vault.mode" });
});
