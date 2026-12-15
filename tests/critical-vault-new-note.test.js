// AC-VLT-7 [critical: data]: New note with a name that exists, contains "/" or is ".." writes nothing and says why.
// createNote in mods/sh-vault/vault-model.js; the folder is listed and written through the real-host harness (temp folder only).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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

async function setup() {
  const temp = mkdtempSync(join(tmpdir(), "slate-herdr-newnote-"));
  roots.push(temp);
  const vault = join(temp, "vault");
  mkdirSync(join(vault, "Notes"), { recursive: true });
  writeFileSync(join(vault, "Existing.md"), "keep me");
  writeFileSync(join(vault, "Notes", "Inside.md"), "inside");
  writeFileSync(join(temp, "outside.md"), "outside the vault");
  const host = realHost({ root: temp });
  const io = await load("lib/vault-io.js");
  const writes = [];
  const deps = {
    listNames: (dir) => io.listNames(dir, host),
    writeTextFile: async (path, body, previous) => { writes.push([path, body, previous]); return host.writeTextFile(path, body, previous); },
  };
  return { temp, vault, deps, writes };
}

test("AC-VLT-7 a name that exists writes nothing and says it is taken", async () => {
  const { createNote } = await load("mods/sh-vault/vault-model.js");
  const s = await setup();
  const before = tree(s.temp);
  const r = await createNote({ vault: s.vault, dir: "", typed: "Existing", deps: s.deps });
  assert.equal(r.ok, false);
  assert.match(r.reason, /taken|exists/i);
  assert.deepEqual(tree(s.temp), before);
  assert.deepEqual(s.writes, []);
});

test("AC-VLT-7 the same name in another case, with .md typed, or in another Unicode form is also taken", async () => {
  const { createNote } = await load("mods/sh-vault/vault-model.js");
  const s = await setup();
  writeFileSync(join(s.vault, "Café.md"), "accent");
  const before = tree(s.temp);
  for (const typed of ["existing", "EXISTING", "Existing.md", "  Existing  ", "Café"]) {
    const r = await createNote({ vault: s.vault, dir: "", typed, deps: s.deps });
    assert.equal(r.ok, false, JSON.stringify(typed));
    assert.match(r.reason, /taken|exists/i);
  }
  assert.deepEqual(tree(s.temp), before);
  assert.deepEqual(s.writes, []);
});

test('AC-VLT-7 a name with "/" writes nothing and the reason mentions "/"', async () => {
  const { createNote } = await load("mods/sh-vault/vault-model.js");
  const s = await setup();
  const before = tree(s.temp);
  for (const typed of ["a/b", "Notes/New", "/abs", "x/", "sub/../x", "../outside"]) {
    const r = await createNote({ vault: s.vault, dir: "", typed, deps: s.deps });
    assert.equal(r.ok, false, typed);
    assert.ok(r.reason.includes("/"), `${typed}: ${r.reason}`);
  }
  assert.deepEqual(tree(s.temp), before);
  assert.deepEqual(s.writes, []);
});

test('AC-VLT-7 a name that is ".." or "." writes nothing and the reason mentions ".."', async () => {
  const { createNote } = await load("mods/sh-vault/vault-model.js");
  const s = await setup();
  const before = tree(s.temp);
  for (const typed of ["..", " .. ", "."]) {
    const r = await createNote({ vault: s.vault, dir: "", typed, deps: s.deps });
    assert.equal(r.ok, false, JSON.stringify(typed));
    assert.ok(r.reason.includes(".."), `${typed}: ${r.reason}`);
  }
  assert.deepEqual(tree(s.temp), before);
  assert.equal(existsSync(join(s.temp, "vault.md")), false);
  assert.deepEqual(s.writes, []);
});

test("AC-VLT-7 an empty name, a hidden name, a colon or a control character also write nothing and give a reason", async () => {
  const { createNote } = await load("mods/sh-vault/vault-model.js");
  const s = await setup();
  const before = tree(s.temp);
  for (const typed of ["", "   ", ".hidden", "a:b", "a\u0000b", "a\nb", "node_modules"]) {
    const r = await createNote({ vault: s.vault, dir: "", typed, deps: s.deps });
    assert.equal(r.ok, false, JSON.stringify(typed));
    assert.equal(typeof r.reason, "string");
    assert.ok(r.reason.length > 0);
  }
  assert.deepEqual(tree(s.temp), before);
  assert.deepEqual(s.writes, []);
});

test("AC-VLT-7 a folder that leaves the vault is refused; a folder that does not exist is refused and not created", async () => {
  const { createNote } = await load("mods/sh-vault/vault-model.js");
  const s = await setup();
  const before = tree(s.temp);
  for (const dir of ["..", "../x", "/etc", "Notes/../..", "Missing"]) {
    const r = await createNote({ vault: s.vault, dir, typed: "Fresh", deps: s.deps });
    assert.equal(r.ok, false, dir);
    assert.ok(r.reason.length > 0);
  }
  assert.deepEqual(tree(s.temp), before);
  assert.deepEqual(s.writes, []);
});

test("AC-VLT-7 a free name makes one empty .md file, in the vault root or a folder, and nothing else", async () => {
  const { createNote } = await load("mods/sh-vault/vault-model.js");
  const s = await setup();
  const root = await createNote({ vault: s.vault, dir: "", typed: "Fresh", deps: s.deps });
  assert.deepEqual([root.ok, root.path], [true, "Fresh.md"]);
  assert.equal(readFileSync(join(s.vault, "Fresh.md"), "utf8"), "");
  const inner = await createNote({ vault: s.vault, dir: "Notes", typed: "Deep.md", deps: s.deps });
  assert.deepEqual([inner.ok, inner.path], [true, "Notes/Deep.md"]);
  assert.equal(readFileSync(join(s.vault, "Notes", "Deep.md"), "utf8"), "");
  assert.deepEqual(s.writes.map(([p, body, prev]) => [p, body, prev]), [[`${s.vault}/Fresh.md`, "", null], [`${s.vault}/Notes/Deep.md`, "", null]]);
});

test("AC-VLT-7 a name taken in another folder is free here; a second try with the same name is refused", async () => {
  const { createNote } = await load("mods/sh-vault/vault-model.js");
  const s = await setup();
  assert.equal((await createNote({ vault: s.vault, dir: "", typed: "Inside", deps: s.deps })).ok, true);
  const again = await createNote({ vault: s.vault, dir: "", typed: "Inside", deps: s.deps });
  assert.equal(again.ok, false);
  assert.match(again.reason, /taken|exists/i);
});

test("AC-VLT-7 a file that appears after the folder was listed is kept: the write is create-only", async () => {
  const { createNote } = await load("mods/sh-vault/vault-model.js");
  const s = await setup();
  writeFileSync(join(s.vault, "Race.md"), "someone else wrote this");
  const deps = { ...s.deps, listNames: async () => [] }; // a stale listing
  const r = await createNote({ vault: s.vault, dir: "", typed: "Race", deps });
  assert.equal(r.ok, false);
  assert.equal(readFileSync(join(s.vault, "Race.md"), "utf8"), "someone else wrote this");
  assert.equal(s.writes.every(([, , previous]) => previous === null), true);
});

test("AC-VLT-7 a listing that fails stops before any write", async () => {
  const { createNote } = await load("mods/sh-vault/vault-model.js");
  const s = await setup();
  const deps = { ...s.deps, listNames: async () => { throw new Error("Cannot list the folder"); } };
  const r = await createNote({ vault: s.vault, dir: "", typed: "Fresh", deps });
  assert.equal(r.ok, false);
  assert.match(r.reason, /Cannot list the folder/);
  assert.deepEqual(s.writes, []);
  assert.equal(existsSync(join(s.vault, "Fresh.md")), false);
});
