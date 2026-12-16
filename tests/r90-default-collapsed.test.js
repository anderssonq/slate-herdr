// R90 (Andersson feedback): with no stored sections record every module starts with its preview section collapsed to its header:
// Files Preview, Changes Diff, Git Commit (detail), Vault Note. Contract fixed here for the code author:
//   - lib/sections.js (and the byte-identical copies in the mods): a spec row may carry `collapsed: true`; the defaults (no record, a damaged
//     record, a record of another version) then start with that id in `collapsed`. Other rows, `collapsed: false` and unknown fields change nothing.
//   - the four module specs set it on: files `preview`, changes `diff`, git `detail`, vault `note`. Search has no preview (R59): unchanged.
//   - a stored record always wins, open or closed. Render writes nothing: with no record the key stays undefined.
//   - a click on an item (file row, change row, commit row, note row) runs ensureOpen (R55/R56): the record is then stored with the
//     section open and a new epoch, and the item shows.
//   - the collapsed section is its header only: size_range [28, 28], no body drawn.
// Every render and handler runs with a cx that dies when the call returns (tests/support/live-cx.js).
import "./support/repo-kit.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { makeRepo } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";
import { boot as bootFiles, cleanup as cleanFiles } from "./support/files-b2-harness.js";
import { realHost } from "./support/real-host.js";

const root = new URL("../", import.meta.url);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sections = () => import(new URL("lib/sections.js", root));
const call1 = (node, name) => node.calls.find(([n]) => n === name)?.[1] ?? null;
const ids = (k, node) => k.walk(node).map((n) => n.nodeId);
const byId = (k, tree, id) => k.walk(tree).find((n) => n.nodeId === id) ?? null;
const stored = (over) => ({ v: 1, sizes: {}, collapsed: [], hidden: [], max: null, before: null, epoch: 0, ...over });
const HEADER_ONLY = [28, 28];

const layoutOf = (active) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active, children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

after(cleanFiles);
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });

// ---- lib/sections.js: the spec field `collapsed: true` ----

const SPEC = [
  { id: "tree", title: "Tree", size: 240, shown: true },
  { id: "preview", title: "Preview", size: null, shown: true, collapsed: true },
];

test("R90 defaults: a spec row with collapsed: true starts collapsed (no record, then nothing else changes)", async () => {
  const { readSections } = await sections();
  const state = readSections(undefined, SPEC);
  assert.deepEqual(state.collapsed, ["preview"]);
  assert.deepEqual(state.hidden, []);
  assert.equal(state.max, null);
  assert.equal(state.epoch, 0);
  assert.deepEqual(state.sizes, { tree: 240 });
});

test("R90 defaults: a damaged or foreign record gives the same defaults, preview collapsed", async () => {
  const { readSections } = await sections();
  for (const bad of ["x", 7, null, [], { v: 2 }, { v: 9 }]) {
    assert.deepEqual(readSections(bad, SPEC).collapsed, ["preview"], JSON.stringify(bad));
  }
});

test("R90 defaults: the collapsed default draws the header only for that row, and the other row takes the rest", async () => {
  const { readSections, panelsOf, SECTION } = await sections();
  const [tree, preview] = panelsOf(readSections(undefined, SPEC), SPEC);
  assert.deepEqual([preview.collapsed, preview.size, preview.min, preview.max], [true, SECTION.header, SECTION.header, SECTION.header]);
  assert.equal(tree.collapsed, false);
  assert.equal(tree.size, null, "the only open panel takes the rest");
});

test("R90 defaults: rows without the field, with collapsed: false and with unknown fields start open", async () => {
  const { readSections } = await sections();
  const spec = [
    { id: "a", title: "A", size: 100, shown: true },
    { id: "b", title: "B", size: null, shown: true, collapsed: false, colour: "red", pinned: true },
  ];
  assert.deepEqual(readSections(undefined, spec).collapsed, []);
  assert.deepEqual(readSections(undefined, spec.map((s) => ({ ...s, extra: 1 }))).hidden, []);
});

test("R90 defaults: only a literal true collapses (a truthy string or number does not)", async () => {
  const { readSections } = await sections();
  for (const value of ["true", 1, {}, []]) {
    const spec = [{ id: "a", title: "A", size: 100, shown: true }, { id: "b", title: "B", size: null, shown: true, collapsed: value }];
    assert.deepEqual(readSections(undefined, spec).collapsed, [], JSON.stringify(value));
  }
});

test("R90 a stored record wins over the default: an open record stays open, and its own collapsed list is used as stored", async () => {
  const { readSections } = await sections();
  assert.deepEqual(readSections({ v: 1, sizes: {}, collapsed: [], hidden: [], max: null, before: null, epoch: 0 }, SPEC).collapsed, []);
  assert.deepEqual(readSections({ v: 1, sizes: {}, collapsed: ["tree"], hidden: [], max: null, before: null, epoch: 2 }, SPEC).collapsed, ["tree"]);
  assert.deepEqual(readSections({ v: 1, sizes: {}, collapsed: ["preview"], hidden: [], max: null, before: null, epoch: 1 }, SPEC).collapsed, ["preview"]);
});

test("R90 ensureOpen opens the default-collapsed row with one epoch change and keeps the rest", async () => {
  const { readSections, ensureOpen } = await sections();
  const from = readSections(undefined, SPEC);
  const next = ensureOpen(from, "preview");
  assert.deepEqual(next.collapsed, []);
  assert.equal(next.epoch, from.epoch + 1);
  assert.deepEqual(next.sizes, from.sizes);
  assert.deepEqual(from.collapsed, ["preview"], "the input is not mutated");
});

test("R90 Maximize and its restore from the default: the preview is collapsed again, not open", async () => {
  const { readSections, toggleMax } = await sections();
  const defaults = readSections(undefined, SPEC);
  const on = toggleMax(defaults, "tree", SPEC);
  assert.equal(on.max, "tree");
  const off = toggleMax(on, "tree", SPEC);
  assert.equal(off.max, null);
  assert.deepEqual(off.collapsed, ["preview"]);
  const vault = [
    { id: "notes", title: "Notes", size: 220, shown: true },
    { id: "note", title: "Note", size: null, shown: true, collapsed: true },
    { id: "graph", title: "Graph", size: 200, shown: false },
  ];
  const start = readSections(undefined, vault);
  for (const id of ["notes", "note"]) {
    assert.deepEqual(toggleMax(toggleMax(start, id, vault), id, vault).collapsed, ["note"], `Maximize on ${id} twice`);
  }
});

// ---- Files: Preview ----

const FILE_KEY = "slate-herdr.sections.files";
const filesTree = () => bootFiles({ files: { "a.js": "hello world\n", "b.js": "second\n" } });
const filePanels = (h) => h.k.panels(h.k.groups(h.last)[0]);

test("R90 Files: a fresh mount with no record draws Preview collapsed (28 px header only), the tree open, and stores nothing", async () => {
  const h = await filesTree();
  assert.equal(h.state.shared[FILE_KEY], undefined, "render writes nothing");
  const [tree, preview] = filePanels(h);
  assert.deepEqual(h.k.callsOf(preview, "size_range")[0], HEADER_ONLY);
  assert.deepEqual(h.k.callsOf(tree, "size_range")[0], [84], "the tree stays open");
  assert.ok(h.node("preview"), "the Preview header is drawn");
  assert.equal(h.editor(), null, "no preview body is drawn");
  assert.ok(h.node("file-a.js"), "the tree shows its rows");
});

test("R90 Files: the first click on a file row opens Preview and shows the file; the record is stored open", async () => {
  const h = await filesTree();
  await h.click("a.js");
  const record = h.state.shared[FILE_KEY];
  assert.ok(record, "a record is stored");
  assert.deepEqual(record.collapsed, []);
  assert.equal(record.epoch, 1, "one new epoch: the new group id applies the sizes");
  assert.equal(h.k.groups(h.last)[0].arg, "files-stack-1");
  const [, preview] = filePanels(h);
  assert.deepEqual(h.k.callsOf(preview, "size_range")[0], [84], "not a header-only panel");
  assert.equal(h.editor().value(), "hello world\n", "the file shows");
});

test("R90 Files: a second file click after the first changes no size and writes no new record", async () => {
  const h = await filesTree();
  await h.click("a.js");
  const before = JSON.stringify(h.state.shared[FILE_KEY]);
  await h.click("b.js");
  assert.equal(JSON.stringify(h.state.shared[FILE_KEY]), before);
  assert.equal(h.editor().value(), "second\n");
});

test("R90 Files: a stored record with Preview open stays open, and a stored closed one stays closed", async () => {
  const h = await filesTree();
  h.state.shared[FILE_KEY] = stored({ sizes: { tree: 240 } });
  await h.redraw();
  assert.deepEqual(h.k.callsOf(filePanels(h)[1], "size_range")[0], HEADER_ONLY, "no file is open: folded, with nothing in it");
  assert.deepEqual(h.state.shared[FILE_KEY], stored({ sizes: { tree: 240 } }), "the fold is not stored");
  await h.click("a.js");
  assert.equal(h.k.groups(h.last)[0].arg, "files-stack-0");
  assert.deepEqual(h.k.callsOf(filePanels(h)[1], "size_range")[0], [84], "open");
  assert.deepEqual(h.state.shared[FILE_KEY], stored({ sizes: { tree: 240 } }), "the record is untouched");
  h.state.shared[FILE_KEY] = stored({ collapsed: ["preview"], epoch: 3 });
  await h.redraw();
  assert.deepEqual(h.k.callsOf(filePanels(h)[1], "size_range")[0], HEADER_ONLY, "closed");
});

// ---- Changes: Diff ----

const CHG_KEY = "slate-herdr.sections.changes";

async function mountRepoMod(modName, repoSetup, record, ready) {
  const k = await b2kit();
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  repoSetup(repo);
  k.state.exec = (cmd, args, opts = {}) => new Promise((resolve) => {
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
  k.state.readTextFile = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  k.state.layout = layoutOf(modName);
  const key = `slate-herdr.sections.${modName}`;
  if (record) k.state.shared[key] = structuredClone(record);
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL(`mods/sh-${modName}/main.js`, root));
  const cx = k.cx();
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const draw = () => during(cx, (c) => view.render(c));
  let tree = draw();
  for (let i = 0; i < 120; i++) {
    await sleep(40);
    tree = draw();
    if (ready(view, k, tree)) break;
  }
  await sleep(150);
  return { k, repo, view, cx, draw, key, rec: () => k.state.shared[key], panels: () => k.panels(k.groups(draw())[0]) };
}

const changesSetup = (repo) => { repo.put("a.txt", "one\ntwo\n"); repo.put("b.txt", "new\n"); };
const changesReady = (view, k, tree) => k.groups(tree).length > 0 && k.texts(tree).includes("a.txt") && !k.texts(tree).includes("Loading…") && view.selected;
const mountChanges = (record) => mountRepoMod("changes", changesSetup, record, changesReady);
const otherRow = (m) => m.k.walk(m.draw()).find((n) => n.nodeId?.startsWith("change-") && n.nodeId !== `change-${m.view.selected.section}:${m.view.selected.path}`);

test("R90 Changes: a fresh mount with no record draws Diff collapsed (28 px header only), the lists open, and stores nothing", async () => {
  const m = await mountChanges(undefined);
  assert.equal(m.rec(), undefined, "render writes nothing");
  const [lists, diff] = m.panels();
  assert.deepEqual(call1(diff, "size_range"), HEADER_ONLY);
  assert.deepEqual(call1(lists, "size_range"), [84]);
  assert.ok(ids(m.k, diff).includes("diff"), "the Diff header is drawn");
  assert.ok(!ids(m.k, diff).includes("diff-header"), "no diff body is drawn");
  assert.ok(m.k.texts(m.draw()).includes("a.txt"), "the lists show their rows");
});

test("R90 Changes: the first click on a file row opens Diff and shows that file; the record is stored open", async () => {
  const m = await mountChanges(undefined);
  const row = otherRow(m);
  assert.ok(row, "another row is drawn");
  during(m.cx, (c) => row.onClick({}, c));
  await sleep(300);
  const tree = m.draw();
  const r = m.rec();
  assert.ok(r, "a record is stored");
  assert.deepEqual(r.collapsed, []);
  assert.equal(r.epoch, 1);
  const [group] = m.k.groups(tree);
  assert.equal(group.arg, "changes-stack-1");
  const panels = m.k.panels(group);
  assert.deepEqual(call1(panels[1], "size_range"), [84]);
  assert.ok(ids(m.k, panels[1]).includes("diff-header"), "the diff body is drawn");
  assert.ok(m.k.texts(byId(m.k, tree, "diff-header")).includes(m.view.selected.path), "it shows the clicked file");
});

test("R90 Changes: a stored record with Diff open stays open and is not rewritten", async () => {
  const record = stored({ sizes: { lists: 220 } });
  const m = await mountChanges(record);
  const [group] = m.k.groups(m.draw());
  assert.equal(group.arg, "changes-stack-0");
  const panels = m.k.panels(group);
  assert.deepEqual(call1(panels[1], "size_range"), [84]);
  assert.ok(ids(m.k, panels[1]).includes("diff-header"), "the diff body is drawn");
  assert.deepEqual(m.rec(), record);
});

// ---- Git: Commit (detail) ----

const GIT_KEY = "slate-herdr.sections.git";
const gitSetup = (repo) => { repo.put("a.txt", "one\ntwo\n"); repo.git("commit", "-q", "-am", "second commit"); };
const gitReady = (view, k, tree) => k.groups(tree).length > 0 && view.selected && byId(k, tree, "git-pill-fetch");
const mountGit = (record) => mountRepoMod("git", gitSetup, record, gitReady);

test("R90 Git: a fresh mount with no record draws the Commit detail collapsed (28 px header only), the history open, and stores nothing", async () => {
  const m = await mountGit(undefined);
  assert.equal(m.rec(), undefined, "render writes nothing");
  const [history, detail] = m.panels();
  assert.deepEqual(call1(detail, "size_range"), HEADER_ONLY);
  assert.deepEqual(call1(history, "size_range"), [84]);
  assert.ok(ids(m.k, detail).includes("detail"), "the Commit header is drawn");
  assert.ok(!ids(m.k, detail).includes("git-detail"), "no detail card is drawn");
  assert.ok(ids(m.k, history).includes("git-history"));
});

test("R90 Git: the first click on a commit row opens the detail for that commit; the record is stored open", async () => {
  const m = await mountGit(undefined);
  const other = m.view.commits().find((c) => c.hash !== m.view.selected);
  assert.ok(other, "two commits");
  during(m.cx, (c) => m.view.item(other.hash, c));
  await sleep(300);
  const tree = m.draw();
  const r = m.rec();
  assert.equal(m.view.selected, other.hash, "that commit is selected");
  assert.ok(r, "a record is stored");
  assert.deepEqual(r.collapsed, ["refs"], "only the detail opened: Refs (D4a) stays collapsed");
  assert.equal(r.epoch, 1);
  const [group] = m.k.groups(tree);
  assert.equal(group.arg, "git-stack-1");
  const panels = m.k.panels(group);
  assert.deepEqual(call1(panels[1], "size_range"), [84]);
  assert.ok(ids(m.k, panels[1]).includes("git-detail"), "the detail card is drawn");
});

test("R90 Git: a stored record with the detail open stays open and is not rewritten", async () => {
  const record = stored({ sizes: { history: 300 } });
  const m = await mountGit(record);
  const [group] = m.k.groups(m.draw());
  assert.equal(group.arg, "git-stack-0");
  const panels = m.k.panels(group);
  assert.deepEqual(call1(panels[1], "size_range"), [84]);
  assert.ok(ids(m.k, panels[1]).includes("git-detail"), "the detail card is drawn");
  assert.deepEqual(m.rec(), record);
});

// ---- Vault: Note ----

const VAULT_KEY = "slate-herdr.sections.vault";
const NOTES = { "Alpha.md": "text of Alpha [[Beta]]\n", "Beta.md": "text of Beta\n", "sub/Gamma.md": "text of Gamma\n" };

async function mountVault(record) {
  const k = await b2kit();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-r90-")));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault);
  for (const [rel, text] of Object.entries(NOTES)) { mkdirSync(dirname(join(vault, rel)), { recursive: true }); writeFileSync(join(vault, rel), text); }
  const host = realHost({ root: base });
  k.state.exec = (cmd, args = [], opts = {}) => host.exec(cmd, args, opts);
  k.state.readTextFile = async (p) => host.readTextFile(p);
  k.state.writeTextFile = async (p, text, expected) => host.writeTextFile(p, text, expected);
  k.state.shared["herdsidian.vault"] = vault;
  if (record) k.state.shared[VAULT_KEY] = structuredClone(record);
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: join(base, "proj") }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: join(base, "proj") };
  const { default: Vault } = await import(new URL("mods/sh-vault/main.js", root));
  const view = new Vault();
  const cx = k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch(() => {});
  during(cx, (c) => view.init({}, c));
  const m = { k, view, cx, tree: null };
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.words = () => k.texts(m.tree);
  m.record = () => k.state.shared[VAULT_KEY];
  m.panels = () => { const [group] = k.groups(m.tree); return group ? k.panels(group) : []; };
  m.settle = async (done, ms = 3000) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await sleep(25);
    }
  };
  m.shows = (path) => k.walk(m.tree).find((n) => n.kind === "text-view")?.arg.id === `vault-md-${path}`;
  assert.ok(await m.settle((x) => x.words().includes("Alpha")), "the notes are listed");
  return m;
}

test("R90 Vault: a fresh mount with no record draws the Note collapsed (28 px header only), the Notes open, and stores nothing", async () => {
  const m = await mountVault(undefined);
  assert.equal(m.record(), undefined, "render writes nothing");
  const [notes, note] = m.panels();
  assert.deepEqual(call1(note, "size_range"), HEADER_ONLY);
  assert.deepEqual(call1(notes, "size_range"), [84]);
  assert.equal(call1(notes, "size"), null, "the only open panel takes the rest");
  assert.ok(ids(m.k, note).includes("note"), "the Note header is drawn");
  assert.ok(m.node("vault-tree"), "the tree is drawn");
});

test("R90 Vault: the first click on a note row opens the Note and shows that note; the record is stored open", async () => {
  const m = await mountVault(undefined);
  m.k.press(m.node("note-Alpha.md"), {}, m.cx);
  assert.ok(await m.settle((x) => x.shows("Alpha.md")), `the note shows; words: ${JSON.stringify(m.words())}`);
  const r = m.record();
  assert.ok(r, "a record is stored");
  assert.ok(!r.collapsed.includes("note") && !r.hidden.includes("note"));
  assert.equal(r.epoch, 1);
  assert.equal(m.k.groups(m.tree)[0].arg, "vault-stack-1");
  const [notes, note] = m.panels();
  assert.deepEqual(call1(note, "size_range"), [84]);
  assert.equal(call1(notes, "size_range")[0], 84);
});

test("R90 Vault: a stored record with the Note open stays open and is not rewritten", async () => {
  const record = stored({ sizes: { notes: 220 } });
  const m = await mountVault(record);
  m.k.press(m.node("note-Alpha.md"), {}, m.cx); // with no note open it is folded: nothing in it
  assert.ok(await m.settle((x) => x.shows("Alpha.md")));
  assert.equal(m.k.groups(m.tree)[0].arg, "vault-stack-0");
  const [, note] = m.panels();
  assert.deepEqual(call1(note, "size_range"), [84]);
  assert.deepEqual(m.record(), record);
});
