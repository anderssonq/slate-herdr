// R26 (live cx): in the real Herdr window a host-call cx is valid only during that call, and a kept one throws when used later
// ("stale context"). Each module runs here through tests/support/live-cx.js: init, every render and every click handler get a
// cx that dies when the call returns, while a task from cx.spawn gets a cx that outlives the call (as the app does).
// The stub host answers from real scratch folders (a git repo, a vault) through real exec/readTextFile, so the first read
// really lands. A Herdr repaint only happens after cx.notify(), so the tests render again only after a notify: a read that
// lands without one (or whose notify throws) leaves the view on "Loading…" exactly as in the real window.
// Every test asserts: the view leaves "Loading…" and shows ready content; no stale-context error is raised, swallowed
// (cx.spawn, take()-style catch blocks show it as text) or left as an unhandled rejection / console error.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

// ---- errors raised anywhere during a test: unhandled rejections and console errors ----
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });
const realConsoleError = console.error;
console.error = (...args) => { errors.push(new Error(`console.error: ${args.map(String).join(" ")}`)); };
const messages = () => errors.map((e) => String(e?.message ?? e));

// ---- the scratch world ----
const scratch = (name) => realpathSync(mkdtempSync(join(tmpdir(), `herdsidian-livecx-${name}-`)));
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { cwd, stdio: "pipe" });

function makeRepo() {
  const dir = scratch("repo");
  git(dir, "init", "-q", "-b", "main");
  writeFileSync(join(dir, "a.txt"), "one\n");
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "sub", "inner.txt"), "inside\n");
  git(dir, "add", "a.txt", "sub/inner.txt");
  git(dir, "commit", "-q", "-m", "first commit");
  writeFileSync(join(dir, "a.txt"), "one\ntwo\n");
  writeFileSync(join(dir, "b.txt"), "new\n");
  return dir;
}

function makeVault() {
  const dir = scratch("vault");
  writeFileSync(join(dir, "Alpha.md"), "text of Alpha [[Beta]]\n");
  writeFileSync(join(dir, "Beta.md"), "text of Beta\n");
  mkdirSync(join(dir, "sub"));
  writeFileSync(join(dir, "sub", "Gamma.md"), "text of Gamma\n");
  return dir;
}

const world = { repo: null, vault: null, spaces: [], focus: null, down: { git: false, files: false, vault: false } };
const layoutOf = (active) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active, children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

// The stubs are read when the first mod loads, so every hook is set once, before any mod is imported, and answers from `world`.
let stubs;
async function kit() {
  if (stubs) return stubs;
  stubs = await load("tests/support/mod-stubs.js");
  const g = globalThis.__herdsidianStubs, h = g.herdr;
  h.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
  h.spaces = () => world.spaces;
  h.panes = () => [];
  h.agents = () => [];
  h.focused = () => world.focus;
  h.checking = () => false;
  h.window = () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: true });
  h.home = () => "/nowhere";
  h.appHome = () => "/nowhere/app";
  h.pickFolder = async () => null;
  // As Herdr's FolderWatch: a promise with cancel(); nothing ever changes here.
  h.watchFolder = () => Object.assign(new Promise(() => {}), { cancel() {} });
  g["gpui-base"].Button = { new: (id) => stubs.element("button", id) };
  // The resizable stack of lib/ui.js (R36): recorded elements, so their children are walked like any other.
  g["gpui-base"].v_resizable = (id) => stubs.element("v_resizable", id);
  g["gpui-base"].resizable_panel = () => stubs.element("resizable_panel");
  stubs.state.exec = (cmd, args, opts = {}) => new Promise((resolve) => {
    const down = (cmd === "git" && args.includes("log") && world.down.git)
      || (cmd === "sh" && args[2] === "files" && world.down.files)
      || (cmd === "sh" && args[2] === "sh-vault" && world.down.vault);
    if (down) { resolve({ code: 1, stdout: "", stderr: "boom" }); return; }
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
  stubs.state.readTextFile = async (path) => {
    // Herdr answers null for a file that does not exist; any other failure throws.
    try { return readFileSync(path, "utf8"); } catch (e) { if (e?.code === "ENOENT") return null; throw e; }
  };
  // Compare-and-swap as Herdr: written only while the file still holds `expected` (null: it does not exist yet).
  stubs.state.writeTextFile = async (path, text, expected) => {
    let current = null;
    try { current = readFileSync(path, "utf8"); } catch (e) { if (e?.code !== "ENOENT") throw e; }
    if (current !== expected) throw new Error(`stale snapshot ${path}`);
    writeFileSync(path, text);
  };
  return stubs;
}

function reset(active, down = {}) {
  errors.length = 0;
  world.repo = makeRepo();
  world.vault = makeVault();
  world.down = { git: false, files: false, vault: false, ...down };
  world.spaces = [{ id: "s1", active: true, folder: world.repo }];
  world.focus = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: world.repo };
  stubs.state.layout = layoutOf(active);
  stubs.state.shared = { "herdsidian.vault": world.vault };
}

// ---- driving a module as the app does ----
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const textsOf = (tree) => stubs.walk(tree).flatMap((n) => n.kids.filter((c) => typeof c === "string"));

// Starts a module with a cx that dies after each call. The view is drawn again only after a cx.notify(), as Herdr does.
async function mount(modulePath, active, until, down, seed) {
  const k = await kit();
  // Work a module of the test before left running (its late failures) must not count for this one.
  await sleep(700);
  reset(active, down);
  if (seed) Object.assign(stubs.state.shared, seed);
  const { default: Module } = await load(modulePath);
  const host = { notifies: 0 };
  const cx = k.fakeCx();
  cx.notify = () => { host.notifies++; };
  // A spawn task gets the long-lived cx; an error inside it is recorded instead of swallowed.
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  // Polls (a second or more) never fire; a short wait (debounce, theme loop) really waits, on a timer that does not hold the process.
  cx.sleep = (ms) => (ms >= 1000 ? new Promise(() => {}) : new Promise((resolve) => { setTimeout(resolve, ms).unref(); }));
  const view = new Module();
  const { during } = await load("tests/support/live-cx.js");
  const draw = () => during(cx, (c) => view.render(c));
  during(cx, (c) => view.init({}, c));
  const out = { view, cx, host, during, draw, tree: draw(), seen: -1 };
  out.settle = async (done, ms = 4000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      await sleep(50);
      if (host.notifies !== out.seen) { out.seen = host.notifies; out.tree = draw(); }
      if (done(textsOf(out.tree))) break;
    }
    await sleep(150);
  };
  await out.settle(until);
  return out;
}

// The node of a button whose label is `text` (or whose id is `text`), with its handler.
function pressable(tree, text) {
  const node = stubs.walk(tree).find((n) => n.onClick && (n.nodeId === text || n.arg === text || stubs.walk(n).some((m) => m.kids.includes(text))));
  assert.ok(node, `a button "${text}" is drawn`);
  return node;
}
const press = (m, text) => m.during(m.cx, (c) => pressable(m.tree, text).onClick({}, c));

// A click as Herdr delivers it: the element's on_click handler, run with a cx that dies when the handler returns.
// Then the view is drawn again, as after a repaint.
async function click(m, id, done) {
  const node = stubs.walk(m.tree).find((n) => n.nodeId === id);
  assert.ok(node?.onClick, `a clickable element "${id}" is drawn; ids: ${JSON.stringify(stubs.walk(m.tree).map((n) => n.nodeId).filter(Boolean))}`);
  m.during(m.cx, (c) => node.onClick({}, c));
  // done = null: nothing to wait for, only let the work the click started finish.
  await m.settle(done ?? (() => false), done ? 4000 : 300);
  m.tree = m.draw();
}

const noStale = (m) => {
  const all = [...messages(), ...textsOf(m.tree)];
  assert.deepEqual(all.filter((s) => /stale context/i.test(s)), [], "no stale-context error raised, swallowed or shown");
  assert.deepEqual(messages(), [], "no unhandled rejection or console error");
};
const notLoading = (m) => assert.ok(!textsOf(m.tree).includes("Loading…"), "the view left Loading…");

// ---- Changes ----

test("AC-CHG-1 R26 Changes: the first read lands through a render cx that dies, leaves Loading… and lists the changed files", async () => {
  // The diff of the selected row loads after the list: wait for it too.
  const m = await mount("mods/sh-changes/main.js", "changes", (t) => t.some((s) => s.includes("a.txt")) && !t.includes("Loading…"));
  assert.ok(textsOf(m.tree).some((s) => s.includes("a.txt")), `the changed file is listed; drawn: ${JSON.stringify(textsOf(m.tree))}`);
  notLoading(m);
  noStale(m);
});

test("AC-CHG-1 R26 Changes: Refresh (a click handler whose cx dies) reads again and shows the new file without a stale-context error", async () => {
  const m = await mount("mods/sh-changes/main.js", "changes", (t) => t.some((s) => s.includes("a.txt")));
  writeFileSync(join(world.repo, "c.txt"), "later\n");
  press(m, "changes-refresh");
  await m.settle((t) => t.some((s) => s.includes("c.txt")));
  assert.ok(textsOf(m.tree).some((s) => s.includes("c.txt")), "the new file shows after Refresh");
  noStale(m);
});

// ---- Git ----

// R90: the Commit detail starts collapsed with no record; the Git reads below start from an open record, seeded before the mount.
const GIT_OPEN = { "slate-herdr.sections.git": { v: 1, sizes: {}, collapsed: [], hidden: [], max: null, before: null, epoch: 0 } };

test("AC-GIT-1 R26 Git: the first read lands through a render cx that dies, leaves Loading… and lists the commit", async () => {
  const m = await mount("mods/sh-git/main.js", "git", (t) => t.some((s) => s.includes("first commit")) && !t.includes("Loading…"), undefined, GIT_OPEN);
  assert.ok(textsOf(m.tree).some((s) => s.includes("first commit")), `the commit is listed; drawn: ${JSON.stringify(textsOf(m.tree))}`);
  notLoading(m);
  noStale(m);
});

test("AC-GIT-1 R26 Git: Retry (a click handler whose cx dies) reads again and shows the commit without a stale-context error", async () => {
  const m = await mount("mods/sh-git/main.js", "git", (t) => t.includes("Retry"), { git: true }, GIT_OPEN);
  assert.ok(textsOf(m.tree).includes("Retry"), `the failed read offers Retry; drawn: ${JSON.stringify(textsOf(m.tree))}`);
  world.down.git = false;
  press(m, "git-retry");
  await m.settle((t) => t.some((s) => s.includes("first commit")) && !t.includes("Loading…"));
  assert.ok(textsOf(m.tree).some((s) => s.includes("first commit")), "the commit shows after Retry");
  notLoading(m);
  noStale(m);
});

// ---- Files ----

test("AC-FILES-1 R26 Files: the first listing lands through a render cx that dies, leaves Loading… and shows the folder rows", async () => {
  const m = await mount("mods/sh-files/main.js", "files", (t) => t.some((s) => s.includes("a.txt")));
  assert.ok(textsOf(m.tree).some((s) => s.includes("a.txt")), `the file row is drawn; drawn: ${JSON.stringify(textsOf(m.tree))}`);
  notLoading(m);
  noStale(m);
});

test("AC-FILES-1 R26 Files: Retry (a click handler whose cx dies) lists again and shows the rows without a stale-context error", async () => {
  const m = await mount("mods/sh-files/main.js", "files", (t) => t.includes("Retry"), { files: true });
  assert.ok(textsOf(m.tree).includes("Retry"), `the failed listing offers Retry; drawn: ${JSON.stringify(textsOf(m.tree))}`);
  world.down.files = false;
  press(m, "files-retry");
  await m.settle((t) => t.some((s) => s.includes("a.txt")));
  assert.ok(textsOf(m.tree).some((s) => s.includes("a.txt")), "the rows show after Retry");
  notLoading(m);
  noStale(m);
});

// ---- Vault ----

test("AC-VLT-1 R26 Vault: the first listing lands through a render cx that dies, leaves Loading… and shows the notes", async () => {
  const m = await mount("mods/sh-vault/main.js", "vault", (t) => t.some((s) => s.includes("Alpha")));
  assert.ok(textsOf(m.tree).some((s) => s.includes("Alpha")), `the notes are drawn; drawn: ${JSON.stringify(textsOf(m.tree))}`);
  notLoading(m);
  noStale(m);
});

test("AC-VLT-1 R26 Vault: Retry (a click handler whose cx dies) lists again and shows the notes without a stale-context error", async () => {
  const m = await mount("mods/sh-vault/main.js", "vault", (t) => t.includes("Retry"), { vault: true });
  assert.ok(textsOf(m.tree).includes("Retry"), `the failed listing offers Retry; drawn: ${JSON.stringify(textsOf(m.tree))}`);
  world.down.vault = false;
  press(m, "Retry");
  await m.settle((t) => t.some((s) => s.includes("Alpha")));
  assert.ok(textsOf(m.tree).some((s) => s.includes("Alpha")), "the notes show after Retry");
  notLoading(m);
  noStale(m);
});

// ---- Clicks on tree rows (the handler's cx dies when it returns) ----

const hasText = (m, part) => textsOf(m.tree).some((s) => s.includes(part));

test("AC-FILES-1 R26 Files: clicking a folder row expands it and its children render, also on the next render", async () => {
  const m = await mount("mods/sh-files/main.js", "files", (t) => t.some((s) => s.includes("a.txt")));
  await click(m, "file-sub", (t) => t.some((s) => s.includes("inner.txt")));
  assert.ok(hasText(m, "inner.txt"), `the child row is drawn; drawn: ${JSON.stringify(textsOf(m.tree))}`);
  m.tree = m.draw();
  assert.ok(hasText(m, "inner.txt"), "still drawn on the next render");
  noStale(m);
});

test("AC-FILES-1 R26 Files: clicking a file row selects it and the preview shows its text, also on the next render", async () => {
  const m = await mount("mods/sh-files/main.js", "files", (t) => t.some((s) => s.includes("a.txt")));
  // The native Editor draws the text itself: read the value of the EditorState the Editor element was made from.
  const editorText = () => stubs.walk(m.tree).filter((n) => n.kind === "editor").map((n) => n.arg?.value?.());
  await click(m, "file-a.txt", (t) => editorText().includes("one\ntwo\n") && !t.includes("Loading…"));
  assert.equal(m.view.tree.selected, "a.txt", "the file is selected");
  assert.ok(editorText().includes("one\ntwo\n"), `the preview Editor holds the file text; editors: ${JSON.stringify(editorText())}`);
  m.tree = m.draw();
  assert.ok(editorText().includes("one\ntwo\n"), "still held on the next render");
  noStale(m);
});

test("AC-VLT-1 R26 Vault: clicking a folder row expands it and its notes render, also on the next render", async () => {
  const m = await mount("mods/sh-vault/main.js", "vault", (t) => t.some((s) => s.includes("Alpha")));
  await click(m, "note-sub", (t) => t.some((s) => s.includes("Gamma")));
  assert.ok(hasText(m, "Gamma"), `the child note is drawn; drawn: ${JSON.stringify(textsOf(m.tree))}`);
  m.tree = m.draw();
  assert.ok(hasText(m, "Gamma"), "still drawn on the next render");
  noStale(m);
});

test("AC-VLT-1 R26 Vault: clicking a note row opens it in the reader, also on the next render", async () => {
  const m = await mount("mods/sh-vault/main.js", "vault", (t) => t.some((s) => s.includes("Alpha")));
  await click(m, "note-Alpha.md", null);
  await sleep(300);
  m.tree = m.draw();
  assert.equal(m.view.note, "Alpha.md", "the note is open");
  assert.match(m.view.text, /text of Alpha/, "its text is read");
  m.tree = m.draw();
  assert.equal(m.view.note, "Alpha.md", "still open on the next render");
  noStale(m);
});

test("AC-CHG-1 R26 Changes: clicking a file row selects it and the diff header shows that file, also on the next render", async () => {
  const m = await mount("mods/sh-changes/main.js", "changes", (t) => t.some((s) => s.includes("a.txt")) && t.some((s) => s.includes("b.txt")) && !t.includes("Loading…"));
  const target = m.view.selected?.path === "a.txt" ? "b.txt" : "a.txt";
  const row = stubs.walk(m.tree).find((n) => n.nodeId?.startsWith("change-") && stubs.walk(n).some((k) => k.kids.includes(target)));
  assert.ok(row, `a row for ${target} is drawn`);
  await click(m, row.nodeId, (t) => t.includes(target) && !t.includes("Loading…"));
  const header = () => textsOf(stubs.findById(m.tree, "diff-header"));
  assert.equal(m.view.selected?.path, target, "the row is selected");
  assert.ok(header().includes(target), `the diff header shows ${target}; drawn: ${JSON.stringify(header())}`);
  m.tree = m.draw();
  assert.ok(header().includes(target), "still shown on the next render");
  noStale(m);
});

// ---- Vault: the question "Unsaved changes." and the deferred action it runs (Save, Discard) ----

// Opens Alpha by a click, types an edit (the note is dirty), and clicks Beta: the question shows.
async function askedAfterEdit() {
  const m = await mount("mods/sh-vault/main.js", "vault", (t) => t.some((s) => s.includes("Alpha")));
  await click(m, "note-Alpha.md", null);
  await sleep(300);
  m.tree = m.draw();
  assert.equal(m.view.note, "Alpha.md", "Alpha is open");
  m.during(m.cx, (c) => {
    m.view.toggleEdit(c);
    m.view.editor.set_value("my unsaved edit");
    m.view.editor.fire("change", {}, c);
  });
  m.tree = m.draw();
  assert.equal(m.view.dirty, true, "Alpha has unsaved edits");
  await click(m, "note-Beta.md", (t) => t.includes("Unsaved changes."));
  assert.ok(hasText(m, "Unsaved changes."), `the question is drawn; drawn: ${JSON.stringify(textsOf(m.tree))}`);
  assert.equal(m.view.note, "Alpha.md", "Alpha stays open until the answer");
  return m;
}

test("AC-VLT-4 R26 Vault: Discard on the question opens the clicked note in the reader and it survives the next render", async () => {
  const m = await askedAfterEdit();
  await click(m, "vault-ask-discard", null);
  await sleep(300);
  m.tree = m.draw();
  assert.equal(m.view.note, "Beta.md", "Beta is open");
  assert.equal(m.view.text, "text of Beta\n", "its text is read");
  m.tree = m.draw();
  assert.equal(m.view.note, "Beta.md", "still open on the next render");
  noStale(m);
});

test("AC-VLT-4 R26 Vault: Save on the question saves the edit, then opens the clicked note in the reader", async () => {
  const m = await askedAfterEdit();
  await click(m, "vault-ask-save", null);
  await sleep(500);
  m.tree = m.draw();
  assert.equal(readFileSync(join(world.vault, "Alpha.md"), "utf8"), "my unsaved edit", "the edit is saved");
  assert.equal(m.view.note, "Beta.md", `Beta is open after the save; errors: ${JSON.stringify(messages())}`);
  assert.equal(m.view.text, "text of Beta\n", "its text is read");
  m.tree = m.draw();
  assert.equal(m.view.note, "Beta.md", "still open on the next render");
  noStale(m);
});

test("AC-VLT-4 R26 Vault: a vault switch queued behind the question is applied after Discard", async () => {
  const m = await mount("mods/sh-vault/main.js", "vault", (t) => t.some((s) => s.includes("Alpha")));
  await click(m, "note-Alpha.md", null);
  await sleep(300);
  m.tree = m.draw();
  m.during(m.cx, (c) => {
    m.view.toggleEdit(c);
    m.view.editor.set_value("my unsaved edit");
    m.view.editor.fire("change", {}, c);
  });
  m.tree = m.draw();
  const first = world.vault;
  const next = scratch("vault2");
  writeFileSync(join(next, "Delta.md"), "text of Delta\n");
  stubs.state.shared["herdsidian.vault"] = next;
  m.tree = m.draw();
  await m.settle((t) => t.includes("Unsaved changes."));
  assert.equal(m.view.vault, first, "the old vault stays until the answer");
  await click(m, "vault-ask-discard", null);
  await m.settle((t) => t.some((s) => s.includes("Delta")));
  assert.equal(m.view.vault, next, "the vault switched");
  assert.ok(hasText(m, "Delta"), `the new vault's notes are drawn; drawn: ${JSON.stringify(textsOf(m.tree))}`);
  noStale(m);
});

// ---- Rail ----

test("AC-FND-4 R26 Rail: the Changes badge count lands through a render cx that dies, with no stale-context error", async () => {
  const m = await mount("mods/sh-rail/main.js", "files", (t) => t.includes("2"));
  assert.ok(textsOf(m.tree).includes("2"), `the badge shows the 2 changed files; drawn: ${JSON.stringify(textsOf(m.tree))}`);
  noStale(m);
});

test.after(() => { console.error = realConsoleError; });
