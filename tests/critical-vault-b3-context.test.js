// AC-B3-VLT-2 [critical: data]: Herdsidian's context.json is never touched by sh-vault. Whatever the user does in the Vault (open, edit, save,
// New note, New folder, Rename, Delete, Send), the module never reads, writes, moves, deletes, stats or watches that file or its folder, and the
// file's bytes and mtime are the same after. It has no code path to it: no context.json path, no state-folder lookup, no link reader or writer,
// no follow of the context revision.
// The world is a temp folder: the state folder (<temp>/state/herdsidian/context.json, old mtime) sits beside the vault. Every exec, read, write, watch and
// shared() read the module makes is recorded.
// Locked-test check (B3): none of the locked tests pins Context; critical-vault-send keeps sendNotes(notes) untouched.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { realHost } from "./support/real-host.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const bases = [];
const realEnv = { XDG_STATE_HOME: process.env.XDG_STATE_HOME, HOME: process.env.HOME };
after(() => {
  for (const [k, v] of Object.entries(realEnv)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  for (const b of bases) rmSync(b, { recursive: true, force: true });
});

// ---- the source has no way to the file ----

test("AC-B3-VLT-2 no sh-vault source file names context.json, the state folder, the context revision or a link reader or writer", () => {
  const dir = new URL("mods/sh-vault/", root);
  const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
  assert.ok(files.includes("main.js"));
  const bad = [
    [/context\.json/, "the context.json path"],
    [/XDG_STATE_HOME|\.local\/state/, "the state folder lookup"],
    [/SHARED_REV|herdsidian\.context-rev/, "the context revision"],
    [/\b(saveContext|loadContext|readLinks|writeLink|stateDir|applyChange|renamePaths|removePaths|serializeContext|parseContext|findEntry|contextNotes|autoLinks|followContext|loadLinks)\b/, "a link reader or writer"],
  ];
  for (const file of files) {
    const src = readFileSync(new URL(file, dir), "utf8");
    for (const [pattern, what] of bad) assert.doesNotMatch(src, pattern, `${file} has ${what}`);
  }
});

// ---- every action, recorded ----

// The stub binds these names once, at the first import of "herdr": the first boot installs functions that fill these module-level lists;
// every boot empties them (a new closure per boot would be ignored after the first).
const watched = [];
const world = { agents: [] };

async function boot() {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const k = await b2kit();
  const g = globalThis.__herdsidianStubs.herdr;
  watched.length = 0;
  // Set before any mod or lib module imports "herdr" (the stub binds these names once).
  g.agents = () => world.agents;
  g.watchFolder = (p) => { watched.push(p); return Object.assign(new Promise(() => {}), { cancel() {} }); };
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-ctx-")));
  bases.push(base);
  // A module that still looked the state folder up must find the temp one, never the real home.
  process.env.XDG_STATE_HOME = join(base, "state");
  process.env.HOME = base;
  const vault = join(base, "vault");
  const state = join(base, "state", "herdsidian");
  mkdirSync(vault);
  mkdirSync(state, { recursive: true });
  const files = { "Alpha.md": "text of Alpha\n", "Beta.md": "text of Beta\n", "sub/Gamma.md": "text of Gamma\n" };
  for (const [rel, text] of Object.entries(files)) { mkdirSync(dirname(join(vault, rel)), { recursive: true }); writeFileSync(join(vault, rel), text); }
  const context = join(state, "context.json");
  writeFileSync(context, JSON.stringify({ version: 1, spaces: [{ space: "s1", name: "api", folder: join(base, "proj"), vault, notes: ["Alpha.md", "Beta.md", "sub/Gamma.md"] }] }));
  utimesSync(context, 1000, 1000);
  const host = realHost({ root: base });
  k.state.exec = (cmd, args = [], opts = {}) => {
    k.counts.exec++; k.counts.execCalls.push([cmd, args]);
    return host.exec(cmd, args, opts);
  };
  k.state.readTextFile = async (p) => { k.counts.reads.push(p); return host.readTextFile(p); };
  k.state.writeTextFile = async (p, text, expected) => { k.counts.writes.push([p, text, expected]); return host.writeTextFile(p, text, expected); };
  const sharedReads = [];
  k.state.shared = new Proxy({ "herdsidian.vault": vault }, { get(t, key) { sharedReads.push(String(key)); return t[key]; } });
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: join(base, "proj") }];
  world.agents = [{ address: "t1", pane: "p1", space: "s1", focused: true, program: { key: "claude" }, app: "claude" }];
  k.focus.current = { space: "s1", tab: "t1", pane: "p1", terminal: "t1", shown: null, agent: null, cwd: join(base, "proj") };
  const { default: Vault } = await load("mods/sh-vault/main.js");
  const view = new Vault();
  const cx = k.cx();
  view.init({}, cx);
  const m = { k, view, cx, base, vault, state, context, watched, sharedReads, tree: null };
  m.draw = () => (m.tree = view.render(cx));
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.words = () => k.texts(m.tree);
  m.settle = async (done, ms = 4000) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await sleep(25);
    }
  };
  m.press = (id, event = {}) => { k.press(m.node(id), event, cx); m.draw(); };
  m.post = async (op, target) => {
    const { menuRequest } = await load("lib/menu.js");
    k.state.shared[MENU_KEY] = menuRequest({ mod: "sh-vault", op, target, now: Date.now() });
    m.draw();
    await sleep(150);
    m.draw();
  };
  return m;
}
const MENU_KEY = "slate-herdr.menu";

async function useEverything(m) {
  const { k, view } = m;
  assert.ok(await m.settle((x) => x.words().includes("Alpha")), `the notes are listed; drawn: ${JSON.stringify(m.words())}`);
  // open, edit, save
  m.press("note-Alpha.md");
  assert.ok(await m.settle((x) => view.note === "Alpha.md"), "open");
  m.press("vault-edit");
  view.editor.type("edited text\n", m.cx);
  m.draw();
  m.press("vault-save");
  assert.ok(await m.settle(() => readFileSync(join(m.vault, "Alpha.md"), "utf8") === "edited text\n"), "save");
  // New note and New folder
  m.press("vault-new");
  view.nameInput.set_value("Fresh");
  m.press("name-ok");
  assert.ok(await m.settle(() => existsSync(join(m.vault, "Fresh.md"))), "New note");
  await m.post("new-folder", { path: "", kind: "root" });
  view.nameInput.set_value("Made");
  m.press("name-ok");
  assert.ok(await m.settle(() => existsSync(join(m.vault, "Made"))), "New folder");
  // Rename and Delete
  await m.post("rename", { path: "Beta.md", kind: "note" });
  view.nameInput.set_value("Renamed");
  m.press("name-ok");
  assert.ok(await m.settle(() => existsSync(join(m.vault, "Renamed.md"))), "Rename");
  await m.post("delete", { path: "sub", kind: "dir" });
  m.press("delete-confirm");
  assert.ok(await m.settle(() => !existsSync(join(m.vault, "sub"))), "Delete");
  // Send (button and key path)
  view.send(m.cx);
  await sleep(250);
  m.draw();
}

test("AC-B3-VLT-2 using every Vault action leaves context.json with the same bytes and mtime, and no state folder path is touched", async () => {
  const m = await boot();
  const before = { bytes: readFileSync(m.context, "utf8"), mtime: statSync(m.context).mtimeMs, names: readdirSync(m.state) };
  await useEverything(m);
  assert.equal(readFileSync(m.context, "utf8"), before.bytes, "the bytes are the same");
  assert.equal(statSync(m.context).mtimeMs, before.mtime, "the mtime is the same");
  assert.deepEqual(readdirSync(m.state), before.names, "the folder holds the same entries");
  const seen = JSON.stringify([m.k.counts.execCalls, m.k.counts.reads, m.k.counts.writes.map(([p]) => p), m.watched]);
  assert.ok(!seen.includes("context.json"), "no call names context.json");
  assert.ok(!seen.includes(join(m.base, "state")), "no call names the state folder");
  assert.ok(!/XDG_STATE_HOME|\.local\/state/.test(seen), "no call looks up the state folder");
  assert.ok(!m.sharedReads.includes("herdsidian.context-rev"), "the context revision is never followed");
});

test("AC-B3-VLT-2 every read, write and watch of the module is inside the vault", async () => {
  const m = await boot();
  await useEverything(m);
  const inside = (p) => p === m.vault || p.startsWith(`${m.vault}/`);
  assert.ok(m.k.counts.reads.length > 0, "control: the module read something");
  assert.deepEqual(m.k.counts.reads.filter((p) => !inside(p)), [], "reads");
  assert.deepEqual(m.k.counts.writes.map(([p]) => p).filter((p) => !inside(p)), [], "writes");
  assert.ok(m.watched.length > 0, "control: the vault is watched");
  assert.deepEqual(m.watched.filter((p) => !inside(p)), [], "watches");
  const paths = m.k.counts.execCalls.flatMap(([, args]) => args.filter((a) => typeof a === "string" && a.startsWith(`${m.base}/`)));
  assert.deepEqual(paths.filter((p) => !inside(p) && !p.includes("/FakeTrash")), [], "commands touch only the vault");
});

test("AC-B3-VLT-2 when Herdsidian never ran (no state folder at all) the Vault does not create one", async () => {
  const m = await boot();
  rmSync(join(m.base, "state"), { recursive: true });
  await useEverything(m);
  assert.equal(existsSync(join(m.base, "state")), false, "no state folder was made");
  assert.ok(!m.k.counts.execCalls.some(([c, a]) => c === "mkdir" && a.some((x) => String(x).includes("herdsidian"))));
  const stateRoot = join(m.base, "state");
  assert.deepEqual(m.k.counts.reads.filter((p) => p.startsWith(stateRoot)), [], "no read of the state path");
  assert.deepEqual(m.k.counts.execCalls.flatMap(([, a]) => a).filter((x) => typeof x === "string" && x.includes(stateRoot)), [], "no command names the state path");
  assert.deepEqual(m.watched.filter((p) => p.startsWith(stateRoot)), [], "no watch of the state path");
});
