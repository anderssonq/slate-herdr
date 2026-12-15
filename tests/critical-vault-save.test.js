// AC-VLT-6 [critical: data]: a note changed outside since it was opened is never overwritten by a save.
// saveNote in mods/sh-vault/vault-model.js, on the real-host harness (compare-and-swap writes, temp folder only).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realHost } from "./support/real-host.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const MESSAGE = "Changed outside Herdr since you opened it.";
const roots = [];
after(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

// A temp vault with Plan.md on disk, and a host whose writes are recorded.
function setup(text = "opened text") {
  const temp = mkdtempSync(join(tmpdir(), "slate-herdr-save-"));
  roots.push(temp);
  const vault = join(temp, "vault");
  mkdirSync(vault);
  writeFileSync(join(vault, "Plan.md"), text);
  const host = realHost({ root: temp });
  const writes = [];
  const deps = {
    readTextFile: host.readTextFile,
    writeTextFile: async (path, body, previous) => { writes.push([path, body, previous]); return host.writeTextFile(path, body, previous); },
  };
  return { temp, vault, file: join(vault, "Plan.md"), deps, writes };
}
const read = (file) => readFileSync(file, "utf8");

test("AC-VLT-6 a note changed outside since it was opened: nothing is written and the message and a choice show", async () => {
  const { saveNote, OUTSIDE_MESSAGE } = await load("mods/sh-vault/vault-model.js");
  const s = setup();
  writeFileSync(s.file, "changed by another program");
  const r = await saveNote({ vault: s.vault, note: "Plan.md", text: "my edit", loaded: "opened text", deps: s.deps });
  assert.equal(read(s.file), "changed by another program");
  assert.equal(r.ok, false);
  assert.equal(r.conflict, true);
  assert.equal(r.message, MESSAGE);
  assert.equal(OUTSIDE_MESSAGE, MESSAGE);
  assert.deepEqual(r.choices, ["Reload", "Overwrite"]);
});

test("AC-VLT-6 a refused save never writes without a baseline: no write has previous null, none carries the outside text as previous", async () => {
  const { saveNote } = await load("mods/sh-vault/vault-model.js");
  const s = setup();
  writeFileSync(s.file, "changed by another program");
  await saveNote({ vault: s.vault, note: "Plan.md", text: "my edit", loaded: "opened text", deps: s.deps });
  assert.equal(s.writes.every(([, , previous]) => typeof previous === "string"), true);
  assert.equal(s.writes.every(([, , previous]) => previous === "opened text"), true);
  assert.equal(read(s.file), "changed by another program");
});

test("AC-VLT-6 a change that only touches whitespace or the end of the file still counts as outside", async () => {
  const { saveNote } = await load("mods/sh-vault/vault-model.js");
  for (const outside of ["opened text\n", " opened text", "opened  text"]) {
    const s = setup();
    writeFileSync(s.file, outside);
    const r = await saveNote({ vault: s.vault, note: "Plan.md", text: "my edit", loaded: "opened text", deps: s.deps });
    assert.equal(r.ok, false, JSON.stringify(outside));
    assert.equal(r.conflict, true);
    assert.equal(read(s.file), outside);
  }
});

test("AC-VLT-6 an unchanged note saves, returns the new baseline, and a second save from that baseline works", async () => {
  const { saveNote } = await load("mods/sh-vault/vault-model.js");
  const s = setup();
  const r = await saveNote({ vault: s.vault, note: "Plan.md", text: "first edit", loaded: "opened text", deps: s.deps });
  assert.deepEqual([r.ok, r.loaded], [true, "first edit"]);
  assert.equal(read(s.file), "first edit");
  const again = await saveNote({ vault: s.vault, note: "Plan.md", text: "second edit", loaded: r.loaded, deps: s.deps });
  assert.equal(again.ok, true);
  assert.equal(read(s.file), "second edit");
});

test("AC-VLT-6 after our own save, a save from the old baseline is a conflict and keeps our text", async () => {
  const { saveNote } = await load("mods/sh-vault/vault-model.js");
  const s = setup();
  await saveNote({ vault: s.vault, note: "Plan.md", text: "first edit", loaded: "opened text", deps: s.deps });
  const stale = await saveNote({ vault: s.vault, note: "Plan.md", text: "late edit", loaded: "opened text", deps: s.deps });
  assert.equal(stale.conflict, true);
  assert.equal(read(s.file), "first edit");
});

test("AC-VLT-6 Overwrite (force) is the choice: it writes after reading the current text, and only then", async () => {
  const { saveNote } = await load("mods/sh-vault/vault-model.js");
  const s = setup();
  writeFileSync(s.file, "changed by another program");
  const r = await saveNote({ vault: s.vault, note: "Plan.md", text: "my edit", loaded: "opened text", force: true, deps: s.deps });
  assert.deepEqual([r.ok, r.loaded], [true, "my edit"]);
  assert.equal(read(s.file), "my edit");
  assert.equal(s.writes.at(-1)[2], "changed by another program");
});

test("AC-VLT-6 a note deleted outside is not made again by a normal save", async () => {
  const { saveNote } = await load("mods/sh-vault/vault-model.js");
  const s = setup();
  rmSync(s.file);
  const r = await saveNote({ vault: s.vault, note: "Plan.md", text: "my edit", loaded: "opened text", deps: s.deps });
  assert.equal(r.ok, false);
  assert.equal(existsSync(s.file), false);
});

test("AC-VLT-6 a write that fails for another reason is an error with its cause, not a conflict, and the file is unchanged", async () => {
  const { saveNote } = await load("mods/sh-vault/vault-model.js");
  const s = setup();
  const deps = { readTextFile: s.deps.readTextFile, writeTextFile: async () => { throw new Error("disk full"); } };
  const r = await saveNote({ vault: s.vault, note: "Plan.md", text: "my edit", loaded: "opened text", deps });
  assert.equal(r.ok, false);
  assert.equal(r.conflict, false);
  assert.match(r.error, /Cannot save/);
  assert.match(r.error, /disk full/);
  assert.equal(read(s.file), "opened text");
});

test("AC-VLT-6 a note path that leaves the vault is refused and nothing is read or written", async () => {
  const { saveNote } = await load("mods/sh-vault/vault-model.js");
  const s = setup();
  for (const note of ["../escape.md", "a/../../escape.md", "/abs.md", ""]) {
    const r = await saveNote({ vault: s.vault, note, text: "x", loaded: "", force: true, deps: s.deps });
    assert.equal(r.ok, false, note);
  }
  assert.deepEqual(s.writes, []);
  assert.equal(existsSync(join(s.temp, "escape.md")), false);
});

test("AC-VLT-6 the model writes only through deps.writeTextFile (no direct file or shell call)", async () => {
  await load("mods/sh-vault/vault-model.js");
  const src = readFileSync(new URL("mods/sh-vault/vault-model.js", root), "utf8");
  assert.doesNotMatch(src, /from\s+"(herdr|gpui-kit|gpui-base|node:[^"]*|fs[^"]*)"/);
  assert.doesNotMatch(src, /\bexec\s*\(/);
});
