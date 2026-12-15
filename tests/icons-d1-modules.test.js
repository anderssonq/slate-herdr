// D1 (R93, ADR-0017) AC-D1-ICON-5 and the "no icon without Files in the layout" rule (problem C1, R100): live-cx on sh-files, sh-search,
// sh-changes and sh-git. Every render and handler runs through `during` (tests/support/live-cx.js), so the cx dies when the call returns.
// Contract of the code author (plan "D1.2 Contracts", "Icons in the three modules", "Element ids"):
//   - an icon is an `image` element (gpui-kit `image(path)`; recorded here as kind "image", arg = the path) with size(16), drawn in its own
//     colors (no text_color), flex_none (or inside a flex_none wrapper), BEFORE the name, in: a Files tree row, a Search file group header
//     (Files and Vault scopes), a Changes file row and a Git commit file row. The path is iconFor(...) of lib/file-icons.js.
//   - the same file name gives the same icon in the four modules; row heights do not change; a Search Commits group has no file icon.
//   - sh-search, sh-changes and sh-git draw it only when the layout has the `files` module (iconsOn(panelState(layout()).modules));
//     without it they draw the rows as before D1: no image element and no svg of mods/sh-files/icons.
//   - every icon path a module draws exists on disk.
// Element ids as the existing tests: Search "group-<scope>:<path>", Changes "change-<key>", Git "git-file-<path>", Files "file-<path>".
import "./support/repo-kit.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { makeRepo, cleanTemps } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";
import { searchKit, mountSearch, rgJson, commitsOut, hashOf } from "./support/search-kit.js";
import { boot, cleanup } from "./support/files-b2-harness.js";

after(() => { cleanTemps(); cleanup(); });

const root = new URL("../", import.meta.url);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const icon = (name) => `mods/sh-files/icons/${name}.svg`;
const NODEJS = icon("nodejs"), MARKDOWN = icon("markdown"), JS = icon("javascript");
const WITH_FILES = ["files", "search", "changes", "git", "vault"];
const NO_FILES = ["search", "changes", "git", "vault"];
const OPEN = { v: 1, sizes: {}, collapsed: [], hidden: [], max: null, before: null, epoch: 0 };
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });

const layoutOf = (active, modules) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [{ id: "side-body", type: "stack", active, children: modules.map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

// b2kit plus the `image` element of gpui-kit. It must be set before any mod is imported: the runtime stub binds what it finds then.
async function kit() {
  const k = await b2kit();
  globalThis.__herdsidianStubs["gpui-kit"].image = (path) => k.el("image", path);
  return k;
}

const imagesIn = (k, node) => k.walk(node).filter((n) => n.kind === "image");
const drawnIcons = (k, tree) => k.walk(tree).filter((n) => n.kind === "image" || (n.kind === "svg" && String(n.arg).startsWith("mods/sh-files/icons/"))).map((n) => n.arg);
const parentOf = (k, tree, node) => k.walk(tree).find((n) => n.kids.includes(node)) ?? null;

// The icon of a row: one image, 16 px, its own colors, kept (not cut) at 280 px, before the name; its file exists.
function checkIcon(k, tree, row, name, expected, label) {
  const images = imagesIn(k, row);
  assert.equal(images.length, 1, `${label}: one icon in the row`);
  const [image] = images;
  assert.equal(image.arg, expected, `${label}: the icon path`);
  assert.ok(k.callsOf(image, "size").some(([px]) => px === 16), `${label}: size(16); calls: ${JSON.stringify(image.calls)}`);
  assert.deepEqual(k.callsOf(image, "text_color"), [], `${label}: drawn in its own colors (no tint)`);
  const kept = (n) => k.callsOf(n, "flex_none").length > 0 || k.callsOf(n, "flex_shrink_0").length > 0;
  assert.ok(kept(image) || kept(parentOf(k, tree, image) ?? { calls: [] }), `${label}: the icon is not shrunk when the name is cut`);
  const order = k.walk(row);
  const nameNode = order.find((n) => n.kids.includes(name));
  assert.ok(nameNode, `${label}: the name "${name}" is drawn`);
  assert.ok(order.indexOf(image) < order.indexOf(nameNode), `${label}: the icon comes before the name`);
  assert.ok(existsSync(new URL(image.arg, root)), `${label}: ${image.arg} exists`);
}

// ---- Search ----

const FILE_HITS = [
  { path: "src/package.json", line: 2, text: "needle in json", match: "needle" },
  { path: "lib/b.js", line: 5, text: "// needle here", match: "needle" },
];
const VAULT = "/work/vault";
const VAULT_HITS = [{ path: "Notes/idea.md", line: 3, text: "a needle in my notes", match: "needle" }];
const COMMIT = { hash: hashOf(0xabc123), subject: "needle fix" };

async function startSearch(modules) {
  errors.length = 0;
  await kit();
  const k = await searchKit();
  k.state.layout = layoutOf("search", modules);
  k.state.shared["herdsidian.vault"] = VAULT;
  k.files["/work/proj/src/package.json"] = "{ \"needle\": 1 }\n";
  k.host.install("rg", (args, o) => (args.includes("--version") ? { stdout: "ripgrep 15.2.0\n" } : { stdout: rgJson(o.cwd === VAULT ? VAULT_HITS : FILE_HITS) }));
  k.host.install("git", (args) => {
    const sub = k.host.gitSub({ args });
    if (sub === "log") return { stdout: commitsOut([COMMIT]) };
    if (sub === "rev-parse") return { stdout: "true\n" };
    return { stdout: "", code: 1 };
  });
  const m = await mountSearch(k);
  m.draw();
  m.groups = () => k.walk(m.tree).filter((n) => String(n.nodeId ?? "").startsWith("group-"));
  m.rows = () => k.walk(m.tree).filter((n) => String(n.nodeId ?? "").startsWith("hit-"));
  m.group = (title) => m.groups().find((g) => k.texts(g).includes(title)) ?? null;
  m.search = async () => {
    m.type("needle");
    return m.settle((x) => x.groups().length > 0);
  };
  return m;
}

test("AC-D1-ICON-5 Search Files scope: a file group header draws the icon of its file at 16 px, before the name; the same name as Files gives nodejs", async () => {
  const m = await startSearch(WITH_FILES);
  assert.ok(await m.search(), "the Files hits are grouped");
  assert.ok(await m.settle((x) => x.group("package.json") && x.group("b.js")), `group headers: ${JSON.stringify(m.groups().map((g) => g.nodeId))}`);
  checkIcon(m.k, m.tree, m.group("package.json"), "package.json", NODEJS, "Search group package.json");
  checkIcon(m.k, m.tree, m.group("b.js"), "b.js", JS, "Search group b.js");
  assert.deepEqual(drawnIcons(m.k, m.tree).filter((p) => !existsSync(new URL(p, root))), [], "every drawn icon exists");
});

test("AC-D1-ICON-5 Search Vault scope: its file group header draws the icon too (idea.md is markdown)", async () => {
  const m = await startSearch(WITH_FILES);
  await m.search();
  m.click(m.node("scope-vault"));
  assert.ok(await m.settle((x) => x.group("idea.md")), `group headers: ${JSON.stringify(m.groups().map((g) => g.nodeId))}`);
  checkIcon(m.k, m.tree, m.group("idea.md"), "idea.md", MARKDOWN, "Search vault group idea.md");
});

test("AC-D1-ICON-5 Search: the group header keeps its 28 px and the same calls as without Files in the layout, plus the icon", async () => {
  const withFiles = await startSearch(WITH_FILES);
  await withFiles.search();
  await withFiles.settle((x) => x.group("package.json"));
  const heights = withFiles.k.callsOf(withFiles.group("package.json"), "h");
  const without = await startSearch(NO_FILES);
  await without.search();
  await without.settle((x) => x.group("package.json"));
  assert.deepEqual(without.k.callsOf(without.group("package.json"), "h"), heights);
  assert.ok(heights.some(([px]) => px === 28), "28 px");
});

test("AC-D1-ICON-5 Search: a Commits group has no file icon, and the commit hit row has none", async () => {
  const m = await startSearch(WITH_FILES);
  await m.search();
  m.click(m.node("scope-commits"));
  assert.ok(await m.settle((x) => x.rows().some((r) => x.k.texts(r).join("").includes("needle fix"))), "the commit hit is drawn");
  const commits = m.groups().filter((g) => /^group-commits/.test(g.nodeId));
  assert.ok(commits.length >= 1, "the Commits group header is drawn");
  for (const g of commits) assert.deepEqual(imagesIn(m.k, g), [], "no file icon in the Commits group header");
  const commitRow = m.rows().find((r) => m.k.texts(r).join("").includes("needle fix"));
  assert.deepEqual(imagesIn(m.k, commitRow), [], "no file icon in the commit hit row");
});

test("AC-D1-ICON-4 C1 Search with no Files in the layout draws no file icon (no image, no svg of mods/sh-files/icons)", async () => {
  const m = await startSearch(NO_FILES);
  await m.search();
  await m.settle((x) => x.group("package.json"));
  assert.ok(m.group("package.json"), "control: the group header is drawn");
  assert.deepEqual(drawnIcons(m.k, m.tree), []);
});

// ---- Changes and Git, on a real scratch repo ----

function realRepo() {
  const repo = makeRepo({ files: { "package.json": "{}\n", "a.txt": "one\n" }, commit: true });
  repo.put("package.json", "{ \"name\": \"x\" }\n");
  repo.put("a.txt", "one\ntwo\n");
  repo.git("commit", "-q", "-am", "second commit");
  repo.put("package.json", "{ \"name\": \"y\" }\n");
  repo.put("a.txt", "one\ntwo\nthree\n");
  return repo;
}

async function mountReal(modName, active, modules, sectionsKey) {
  errors.length = 0;
  const k = await kit();
  const repo = realRepo();
  k.state.exec = (cmd, args, opts = {}) => new Promise((resolve) => {
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
  k.state.readTextFile = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  k.state.layout = layoutOf(active, modules);
  k.state.shared[sectionsKey] = structuredClone(OPEN);
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL(`mods/${modName}/main.js`, root));
  const cx = k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const m = { k, repo, view, tree: null };
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.until = async (done, ms = 6000) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await sleep(40);
    }
  };
  return m;
}

const changesRow = (m) => m.k.walk(m.tree).find((n) => /^change-/.test(String(n.nodeId ?? "")) && m.k.texts(n).includes("package.json")) ?? null;

test("AC-D1-ICON-5 Changes: a file row draws the icon at 16 px before the path; the same file gives nodejs, and every drawn icon exists", async () => {
  const m = await mountReal("sh-changes", "changes", WITH_FILES, "slate-herdr.sections.changes");
  assert.ok(await m.until(() => changesRow(m)), "the package.json row is drawn");
  checkIcon(m.k, m.tree, changesRow(m), "package.json", NODEJS, "Changes row package.json");
  assert.deepEqual(drawnIcons(m.k, m.tree).filter((p) => !existsSync(new URL(p, root))), []);
});

test("AC-D1-ICON-5 Changes: the row height is the same as without Files in the layout", async () => {
  const withFiles = await mountReal("sh-changes", "changes", WITH_FILES, "slate-herdr.sections.changes");
  await withFiles.until(() => changesRow(withFiles));
  const heights = withFiles.k.callsOf(changesRow(withFiles), "h");
  const without = await mountReal("sh-changes", "changes", NO_FILES, "slate-herdr.sections.changes");
  await without.until(() => changesRow(without));
  assert.deepEqual(without.k.callsOf(changesRow(without), "h"), heights);
  assert.equal(heights.length, 1);
});

test("AC-D1-ICON-4 C1 Changes with no Files in the layout draws no file icon", async () => {
  const m = await mountReal("sh-changes", "changes", NO_FILES, "slate-herdr.sections.changes");
  assert.ok(await m.until(() => changesRow(m)), "control: the row is drawn");
  assert.deepEqual(drawnIcons(m.k, m.tree), []);
});

const gitRow = (m) => m.node("git-file-package.json");

test("AC-D1-ICON-5 Git: a commit file row draws the icon at 16 px before the name; the same file gives nodejs", async () => {
  const m = await mountReal("sh-git", "git", WITH_FILES, "slate-herdr.sections.git");
  assert.ok(await m.until(() => gitRow(m)), "the package.json row of the commit is drawn");
  checkIcon(m.k, m.tree, gitRow(m), "package.json", NODEJS, "Git commit file package.json");
  assert.deepEqual(drawnIcons(m.k, m.tree).filter((p) => !existsSync(new URL(p, root))), []);
});

test("AC-D1-ICON-5 Git: the file row height is the same as without Files in the layout", async () => {
  const withFiles = await mountReal("sh-git", "git", WITH_FILES, "slate-herdr.sections.git");
  await withFiles.until(() => gitRow(withFiles));
  const heights = withFiles.k.callsOf(gitRow(withFiles), "h");
  const without = await mountReal("sh-git", "git", NO_FILES, "slate-herdr.sections.git");
  await without.until(() => gitRow(without));
  assert.deepEqual(without.k.callsOf(gitRow(without), "h"), heights);
  assert.equal(heights.length, 1);
});

test("AC-D1-ICON-4 C1 Git with no Files in the layout draws no file icon", async () => {
  const m = await mountReal("sh-git", "git", NO_FILES, "slate-herdr.sections.git");
  assert.ok(await m.until(() => gitRow(m)), "control: the row is drawn");
  assert.deepEqual(drawnIcons(m.k, m.tree), []);
});

// ---- Files ----

test("AC-D1-ICON-5 Files: a file row draws the icon at 16 px before the name; package.json is nodejs", async () => {
  await kit();
  const h = await boot({ files: { "package.json": "{}\n", "src/main.js": "x\n", "zzz/a.txt": "t\n" } });
  checkIcon(h.k, h.last, h.require("file-package.json"), "package.json", NODEJS, "Files row package.json");
});

test("AC-D1-ICON-2 Files: a known folder has its own icon, another name the default folder; an open folder the open variant; the chevron stays", async () => {
  await kit();
  const h = await boot({ files: { "package.json": "{}\n", "src/main.js": "x\n", "zzz/a.txt": "t\n" } });
  const chevrons = (row) => h.k.walk(row).filter((n) => n.kind === "svg" && /chevron-(right|down)\.svg$/.test(String(n.arg)));
  checkIcon(h.k, h.last, h.require("file-src"), "src", icon("folder-src"), "closed src");
  checkIcon(h.k, h.last, h.require("file-zzz"), "zzz", icon("folder"), "closed zzz");
  assert.equal(chevrons(h.require("file-src")).length, 1, "the chevron stays on a closed folder");
  await h.click("src");
  checkIcon(h.k, h.last, h.require("file-src"), "src", icon("folder-src-open"), "open src");
  assert.equal(chevrons(h.require("file-src")).length, 1, "the chevron stays on an open folder");
  checkIcon(h.k, h.last, h.require("file-src/main.js"), "main.js", JS, "src/main.js");
});

// ---- the same name, the same icon, in the four modules ----

test("AC-D1-ICON-5 the same file name gives the same icon path in Files, Search, Changes and Git", async () => {
  const paths = {};
  await kit();
  const files = await boot({ files: { "package.json": "{}\n" } });
  paths.files = imagesIn(files.k, files.require("file-package.json"))[0]?.arg;
  const search = await startSearch(WITH_FILES);
  await search.search();
  await search.settle((x) => x.group("package.json"));
  paths.search = imagesIn(search.k, search.group("package.json"))[0]?.arg;
  const changes = await mountReal("sh-changes", "changes", WITH_FILES, "slate-herdr.sections.changes");
  await changes.until(() => changesRow(changes));
  paths.changes = imagesIn(changes.k, changesRow(changes))[0]?.arg;
  const git = await mountReal("sh-git", "git", WITH_FILES, "slate-herdr.sections.git");
  await git.until(() => gitRow(git));
  paths.git = imagesIn(git.k, gitRow(git))[0]?.arg;
  assert.deepEqual(paths, { files: NODEJS, search: NODEJS, changes: NODEJS, git: NODEJS });
});
