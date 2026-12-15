// AC-B2-VLT-6 (not critical): the New note name prompt rules and the Untitled N naming. Moved out of critical-vault-create.test.js.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realHost } from "./support/real-host.js";

const hooks = `export const resolve = (s, c, n) => s === "herdr" ? { url: "data:text/javascript,export const exec=0,readTextFile=0,writeTextFile=0", shortCircuit: true } : n(s, c);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const roots = [];
after(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });
const model = () => load("mods/sh-vault/vault-model.js");

async function setup(files = {}) {
  const temp = mkdtempSync(join(tmpdir(), "slate-herdr-names-"));
  roots.push(temp);
  const vault = join(temp, "vault");
  mkdirSync(join(vault, "Notes"), { recursive: true });
  for (const [rel, text] of Object.entries(files)) writeFileSync(join(vault, rel), text);
  const host = realHost({ root: temp });
  const io = await load("lib/vault-io.js");
  const writes = [];
  const deps = {
    listNames: (dir) => io.listNames(dir, host),
    writeTextFile: async (path, body, previous) => { writes.push([path, body, previous]); return host.writeTextFile(path, body, previous); },
  };
  return { temp, vault, deps, writes };
}

test("AC-B2-VLT-6 the name prompt: empty or blank means the next Untitled N; a refused name has its reason; a name gets .md", async () => {
  const { checkNoteName, folderLabel } = await load("lib/note-name.js");
  assert.deepEqual(checkNoteName(""), { kind: "untitled" });
  assert.deepEqual(checkNoteName("   "), { kind: "untitled" });
  assert.deepEqual(checkNoteName("Plan"), { kind: "named", name: "Plan.md" });
  assert.deepEqual(checkNoteName("Plan.md"), { kind: "named", name: "Plan.md" });
  const slash = checkNoteName("a/b");
  assert.equal(slash.kind, "refused");
  assert.ok(slash.reason.includes("/"));
  assert.ok(checkNoteName("..").reason.includes(".."));
  assert.equal(checkNoteName(".hidden").kind, "refused");
  assert.equal(folderLabel(""), "in the vault root");
  assert.equal(folderLabel("Notes"), "in Notes");
});

// ---- createUntitled ----

test("AC-B2-VLT-6 createUntitled: the first free Untitled name, as an empty note, in the vault root or a folder; never a name that is taken", async () => {
  const { createUntitled } = await model();
  const s = await setup();
  const one = await createUntitled({ vault: s.vault, dir: "", deps: s.deps });
  assert.deepEqual([one.ok, one.path], [true, "Untitled.md"]);
  assert.equal(readFileSync(join(s.vault, "Untitled.md"), "utf8"), "");
  const two = await createUntitled({ vault: s.vault, dir: "", deps: s.deps });
  assert.deepEqual([two.ok, two.path], [true, "Untitled 2.md"]);
  const inner = await createUntitled({ vault: s.vault, dir: "Notes", deps: s.deps });
  assert.deepEqual([inner.ok, inner.path], [true, "Notes/Untitled.md"]);
  assert.equal(readFileSync(join(s.vault, "Notes", "Untitled.md"), "utf8"), "");
  assert.ok(s.writes.every(([, body, previous]) => body === "" && previous === null), "every write is create-only");
});

test("AC-B2-VLT-6 createUntitled: it fills the first gap and counts a name in another case as taken", async () => {
  const { createUntitled } = await model();
  const s = await setup({ "Untitled.md": "a", "Untitled 3.md": "c" });
  const r = await createUntitled({ vault: s.vault, dir: "", deps: s.deps });
  assert.equal(r.path, "Untitled 2.md");
  const t = await setup({ "untitled.md": "lower" });
  assert.equal((await createUntitled({ vault: t.vault, dir: "", deps: t.deps })).path, "Untitled 2.md");
  assert.equal(readFileSync(join(t.vault, "untitled.md"), "utf8"), "lower");
});


// ---- R43/R44: a path whose parent folder leaves the vault is refused (a note link that points outside is refused too: pinned by critical-vault-trash-rename) ----

async function linked() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-names-")));
  roots.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault);
  mkdirSync(join(base, "outside"));
  writeFileSync(join(base, "outside", "secret.md"), "outside the vault");
  symlinkSync(join(base, "outside", "secret.md"), join(vault, "leak.md"));
  symlinkSync(join(base, "outside"), join(vault, "escape"));
  const host = realHost({ root: base });
  const io = await load("lib/vault-io.js");
  const log = [];
  const rec = { exec: async (cmd, args) => { log.push([cmd, args]); return host.exec(cmd, args); } };
  const deps = {
    realPath: async (p) => realpathSync(p),
    trashItem: (abs) => io.trashItem(abs, rec),
    listNames: (d) => io.listNames(d, rec),
    moveItem: (a, b) => io.moveItem(a, b, rec),
  };
  return { base, vault, deps, log };
}

test("AC-B2-VLT-14 R43 a path whose PARENT folder leaves the vault is still refused, and nothing is trashed", async () => {
  const { trashNote } = await model();
  const s = await linked();
  const r = await trashNote({ vault: s.vault, rel: "escape/secret.md", remote: false, deps: s.deps });
  assert.equal(r.ok, false);
  assert.deepEqual(s.log.filter(([c]) => /(^|\/)trash$/i.test(c)), []);
  assert.equal(readFileSync(join(s.base, "outside", "secret.md"), "utf8"), "outside the vault");
});
