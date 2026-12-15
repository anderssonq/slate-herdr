// AC-B2-VLT-6 and AC-B2-VLT-7 [critical: data]: New note with a name prompt, and New folder. The write is create-only: a name that exists
// (checked again right before the write), contains "/", or is "." / ".." writes nothing and says why. Nothing existing is ever overwritten.
// Contract fixed here for the code author (mods/sh-vault/vault-model.js, pure async, no herdr import; extends the locked critical-vault-new-note):
//   createUntitled({ vault, dir, deps }) -> { ok: true, path } | { ok: false, reason }
//     lists the folder, takes nextUntitled(names) ("Untitled.md", "Untitled 2.md", ...), writes it with writeTextFile(abs, "", null).
//     A rejected write lists again and tries the next free name, at most 3 tries in all; then { ok: false, reason }. Never a second write on a name
//     that was refused. dir is checked with safeRel (allowRoot) like createNote. deps: { listNames(absDir), writeTextFile(path, text, expected) }.
//   createFolder({ vault, dir, typed, deps }) -> { ok: true, path } | { ok: false, reason }
//     validateName + safeRel; the folder is LISTED right before the write; a taken name (case-insensitive, any Unicode form; a file counts too)
//     -> reason /already exists/; else exactly one deps.makeFolder(abs) (mkdir without -p: an existing name fails there). A { ok: false, reason }
//     from makeFolder is passed on. No retry. deps: { listNames(absDir), makeFolder(abs) -> { ok, reason } }.
//   lib/note-name.js (existing): checkNoteName / folderLabel are the prompt rules (AC-B2-VLT-6).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realHost } from "./support/real-host.js";

// lib/vault-io.js imports the herdr runtime, which does not exist under node: resolve it to an empty stub.
const hooks = `export const resolve = (s, c, n) => s === "herdr" ? { url: "data:text/javascript,export const exec=0,readTextFile=0,writeTextFile=0", shortCircuit: true } : n(s, c);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const roots = [];
after(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

// Every entry under dir with its content: proof that a refused name changed nothing.
function tree(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((e) => {
    const p = join(dir, e.name), rel = p.slice(base.length + 1);
    return e.isDirectory() ? [`${rel}/`, ...tree(p, base)] : [`${rel}: ${readFileSync(p, "utf8")}`];
  });
}

async function setup(files = {}) {
  const temp = mkdtempSync(join(tmpdir(), "slate-herdr-create-"));
  roots.push(temp);
  const vault = join(temp, "vault");
  mkdirSync(join(vault, "Notes"), { recursive: true });
  writeFileSync(join(vault, "Existing.md"), "keep me");
  writeFileSync(join(vault, "Notes", "Inside.md"), "inside");
  writeFileSync(join(temp, "outside.md"), "outside the vault");
  for (const [rel, text] of Object.entries(files)) writeFileSync(join(vault, rel), text);
  const host = realHost({ root: temp });
  const io = await load("lib/vault-io.js");
  const writes = [], makes = [], order = [];
  const deps = {
    listNames: (dir) => { order.push("list"); return io.listNames(dir, host); },
    writeTextFile: async (path, body, previous) => { order.push("write"); writes.push([path, body, previous]); return host.writeTextFile(path, body, previous); },
    makeFolder: (abs) => { order.push("make"); makes.push(abs); return io.makeFolder(abs, host); },
  };
  return { temp, vault, deps, writes, makes, order };
}
const model = () => load("mods/sh-vault/vault-model.js");

// ---- createUntitled (the non-critical Untitled naming and prompt texts are in tests/vault-b2-names.test.js) ----

test("AC-B2-VLT-7 createUntitled: a file that appears after the listing is kept; the refused write lists again and takes the next name", async () => {
  const { createUntitled } = await model();
  const s = await setup({ "Untitled.md": "someone else wrote this" });
  let calls = 0;
  const deps = { ...s.deps, listNames: async (dir) => (calls++ === 0 ? [] : s.deps.listNames(dir)) }; // a stale first listing
  const r = await createUntitled({ vault: s.vault, dir: "", deps });
  assert.deepEqual([r.ok, r.path], [true, "Untitled 2.md"]);
  assert.equal(readFileSync(join(s.vault, "Untitled.md"), "utf8"), "someone else wrote this");
  assert.ok(s.writes.length >= 1 && s.writes.every(([, , previous]) => previous === null), "no write ever replaces a file");
  assert.ok(calls >= 2, "it listed again after the refusal");
});

test("AC-B2-VLT-7 createUntitled: listings that stay stale stop after 3 tries with a reason; nothing is overwritten", async () => {
  const { createUntitled } = await model();
  const s = await setup({ "Untitled.md": "1", "Untitled 2.md": "2", "Untitled 3.md": "3", "Untitled 4.md": "4" });
  const before = tree(s.temp);
  // Each listing is stale: it only knows the names this call already tried (and was refused), not the files that exist.
  const tried = [];
  const deps = { ...s.deps, listNames: async () => [...tried], writeTextFile: async (path, body, previous) => { tried.push(path.split("/").pop()); return s.deps.writeTextFile(path, body, previous); } };
  const r = await createUntitled({ vault: s.vault, dir: "", deps });
  assert.equal(r.ok, false);
  assert.equal(typeof r.reason, "string");
  assert.ok(r.reason.length > 0);
  assert.ok(s.writes.length >= 1 && s.writes.length <= 3, `at most 3 tries; writes: ${s.writes.length}`);
  assert.equal(new Set(s.writes.map(([p]) => p)).size, s.writes.length, "every try uses a new, unique path");
  assert.ok(s.writes.every(([, , previous]) => previous === null));
  assert.deepEqual(tree(s.temp), before);
});

test("AC-B2-VLT-7 createUntitled: a listing that fails, a folder outside the vault and a missing folder write nothing", async () => {
  const { createUntitled } = await model();
  const s = await setup();
  const before = tree(s.temp);
  const failing = await createUntitled({ vault: s.vault, dir: "", deps: { ...s.deps, listNames: async () => { throw new Error("Cannot list the folder"); } } });
  assert.equal(failing.ok, false);
  assert.match(failing.reason, /Cannot list the folder/);
  for (const dir of ["..", "../x", "/etc", "Notes/../..", "Missing"]) {
    const r = await createUntitled({ vault: s.vault, dir, deps: s.deps });
    assert.equal(r.ok, false, dir);
    assert.ok(r.reason.length > 0);
  }
  assert.deepEqual(s.writes, []);
  assert.deepEqual(tree(s.temp), before);
});

// ---- createFolder ----

test("AC-B2-VLT-7 createFolder: a free name makes one empty folder, in the vault root or a folder, and nothing else", async () => {
  const { createFolder } = await model();
  const s = await setup();
  const root = await createFolder({ vault: s.vault, dir: "", typed: "Fresh", deps: s.deps });
  assert.deepEqual([root.ok, root.path], [true, "Fresh"]);
  assert.equal(statSync(join(s.vault, "Fresh")).isDirectory(), true);
  assert.deepEqual(readdirSync(join(s.vault, "Fresh")), []);
  const inner = await createFolder({ vault: s.vault, dir: "Notes", typed: "  v1.2  ", deps: s.deps });
  assert.deepEqual([inner.ok, inner.path], [true, "Notes/v1.2"]);
  assert.equal(statSync(join(s.vault, "Notes", "v1.2")).isDirectory(), true);
  assert.deepEqual(s.makes, [join(s.vault, "Fresh"), join(s.vault, "Notes", "v1.2")]);
  assert.deepEqual(s.writes, [], "a folder is not made by writing a file");
  assert.equal(existsSync(join(s.vault, "Fresh.md")), false);
});

test("AC-B2-VLT-7 createFolder: a name that exists (a folder or a note, any case, any Unicode form) writes nothing and says it exists", async () => {
  const { createFolder } = await model();
  const s = await setup({ "Caf\u00e9.md": "accent" });
  const before = tree(s.temp);
  for (const typed of ["Notes", "notes", "NOTES", "  Notes  ", "Existing.md", "existing.md", "Café.md", "Cafe\u0301.md"]) {
    const r = await createFolder({ vault: s.vault, dir: "", typed, deps: s.deps });
    assert.equal(r.ok, false, typed);
    assert.match(r.reason, /already exists/i, typed);
  }
  assert.deepEqual(s.makes, [], "no mkdir was tried");
  assert.deepEqual(tree(s.temp), before);
  const free = await createFolder({ vault: s.vault, dir: "", typed: "Existing", deps: s.deps });
  assert.equal(free.ok, true, "a folder 'Existing' is not the note 'Existing.md'");
});

test('AC-B2-VLT-7 createFolder: a name with "/", "." or "..", an empty, hidden or reserved name, and a bad folder write nothing', async () => {
  const { createFolder } = await model();
  const s = await setup();
  const before = tree(s.temp);
  for (const typed of ["a/b", "Notes/New", "/abs", "x/", "sub/../x", "../outside"]) {
    const r = await createFolder({ vault: s.vault, dir: "", typed, deps: s.deps });
    assert.equal(r.ok, false, typed);
    assert.ok(r.reason.includes("/"), `${typed}: ${r.reason}`);
  }
  for (const typed of ["..", " .. ", "."]) {
    const r = await createFolder({ vault: s.vault, dir: "", typed, deps: s.deps });
    assert.equal(r.ok, false, JSON.stringify(typed));
    assert.ok(r.reason.includes(".."), `${typed}: ${r.reason}`);
  }
  for (const typed of ["", "   ", ".hidden", "a:b", "a\u0000b", "node_modules", undefined, null]) {
    const r = await createFolder({ vault: s.vault, dir: "", typed, deps: s.deps });
    assert.equal(r.ok, false, JSON.stringify(typed));
    assert.ok(r.reason.length > 0);
  }
  for (const dir of ["..", "../x", "/etc", "Notes/../..", "Missing"]) {
    const r = await createFolder({ vault: s.vault, dir, typed: "Fresh", deps: s.deps });
    assert.equal(r.ok, false, dir);
    assert.ok(r.reason.length > 0);
  }
  assert.deepEqual(s.makes, [], "no mkdir was tried");
  assert.deepEqual(tree(s.temp), before);
  assert.equal(existsSync(join(s.temp, "outside")), false);
});

test("AC-B2-VLT-7 createFolder: the folder is listed right before the write (not before the prompt), and only then made", async () => {
  const { createFolder } = await model();
  const s = await setup();
  await createFolder({ vault: s.vault, dir: "", typed: "Fresh", deps: s.deps });
  assert.deepEqual(s.order, ["list", "make"]);
});

test("AC-B2-VLT-7 createFolder: a folder or a note that appears after the listing is kept; mkdir has no -p, so it fails and nothing is retried", async () => {
  const { createFolder } = await model();
  const s = await setup();
  mkdirSync(join(s.vault, "Race"));
  writeFileSync(join(s.vault, "Race", "inside.md"), "someone else wrote this");
  writeFileSync(join(s.vault, "RaceFile"), "a file with that name");
  const before = tree(s.temp);
  const stale = { ...s.deps, listNames: async () => [] };
  for (const typed of ["Race", "RaceFile"]) {
    const r = await createFolder({ vault: s.vault, dir: "", typed, deps: stale });
    assert.equal(r.ok, false, typed);
    assert.ok(r.reason.length > 0);
  }
  assert.equal(s.makes.length, 2, "one mkdir for each, no retry");
  assert.deepEqual(tree(s.temp), before);
});

test("AC-B2-VLT-7 createFolder: a failing listing stops before mkdir; a failing mkdir passes its reason on", async () => {
  const { createFolder } = await model();
  const s = await setup();
  const failing = await createFolder({ vault: s.vault, dir: "", typed: "Fresh", deps: { ...s.deps, listNames: async () => { throw new Error("Cannot list the folder"); } } });
  assert.equal(failing.ok, false);
  assert.match(failing.reason, /Cannot list the folder/);
  assert.deepEqual(s.makes, []);
  const refused = await createFolder({ vault: s.vault, dir: "", typed: "Fresh", deps: { ...s.deps, makeFolder: async () => ({ ok: false, reason: "Permission denied" }) } });
  assert.equal(refused.ok, false);
  assert.match(refused.reason, /Permission denied/);
  assert.equal(existsSync(join(s.vault, "Fresh")), false);
});
