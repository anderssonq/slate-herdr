// R26 live cx for the B4 fix loop, on the same harness as tests/live-cx-b4.test.js and tests/live-cx-vault-b4.test.js.
//   R56a / AC-B4-GIT-2: on a repo whose history fits one page the list footer key is "end" ("Start of history"). The key is read from
//        the rendered virtual list (a recording v_virtual_list), never hard-coded. A click on that item leaves a closed detail section
//        closed (collapsed, hidden, covered by a Maximize on History), writes no sections record and keeps the selected commit.
//        A click on a commit row still opens the detail.
//   R55 / AC-B4-VLT-1: Vault with unsaved edits and the Note collapsed: a click on a note asks first; Save through a cx that dies
//        writes the file first, then opens the Note on the clicked note.
import "./support/repo-kit.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeRepo } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";
import { realHost } from "./support/real-host.js";

const root = new URL("../", import.meta.url);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });
const noStale = (extra = []) => assert.deepEqual([...errors.map((e) => String(e?.message ?? e)), ...extra].filter((s) => /stale context/i.test(s)), [], "no stale-context error");

// ---- Git: the footer item ----
const record = (over) => ({ v: 1, sizes: {}, collapsed: [], hidden: [], max: null, before: null, epoch: 2, ...over });
const CLOSED = {
  collapsed: record({ sizes: { history: 300 }, collapsed: ["detail"] }),
  hidden: record({ sizes: { history: 300 }, hidden: ["detail"] }),
  maximized: record({ sizes: { history: 500 }, collapsed: ["detail"], max: "history", before: { sizes: { history: 180 }, collapsed: [] } }),
};
const layoutOf = (active) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active, children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

// The kit's virtual list is an "anything" proxy. This one records its arguments and its on_item_click, so the test reads what is drawn.
const lists = [];
let wired = false;
function wireList(k) {
  if (wired) return;
  wired = true;
  globalThis.__herdsidianStubs["gpui-base"].v_virtual_list = (id, count, sizes, keyOf, render) => {
    const node = k.el("virtual_list", id);
    lists.push({ id, count, keyOf, render, node });
    return node;
  };
}

async function mountGit(stored) {
  errors.length = 0;
  lists.length = 0;
  const k = await b2kit();
  wireList(k);
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  repo.put("a.txt", "one\ntwo\n");
  repo.git("commit", "-q", "-am", "second commit");
  k.state.exec = (cmd, args, opts = {}) => new Promise((resolve) => {
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
  k.state.readTextFile = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  k.state.layout = layoutOf("git");
  const key = "slate-herdr.sections.git";
  k.state.shared[key] = structuredClone(stored);
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL("mods/sh-git/main.js", root));
  const cx = k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const draw = () => { lists.length = 0; return during(cx, (c) => view.render(c)); };
  let tree = draw();
  for (let i = 0; i < 120; i++) {
    await sleep(40);
    tree = draw();
    if (k.groups(tree).length > 0 && view.selected && k.walk(tree).some((n) => n.nodeId === "git-pill-fetch")) break;
  }
  await sleep(150);
  draw();
  return { k, view, cx, draw, rec: () => k.state.shared[key] };
}

// The items of the drawn list: { key, text } for each index, the keys from keyOf and the texts from the render callback.
function items(m) {
  const list = lists.at(-1);
  assert.ok(list, "the history list is drawn");
  const keys = Array.from({ length: list.count }, (_, i) => list.keyOf(i));
  const shown = list.render({ start: 0, end: list.count });
  const texts = shown.map((el) => m.k.walk(el).flatMap((n) => n.kids.filter((c) => typeof c === "string")));
  const click = list.node.calls.find(([n]) => n === "on_item_click")?.[1][0];
  assert.equal(typeof click, "function", "the list has on_item_click");
  return { keys, texts, click };
}

for (const [name, stored] of Object.entries(CLOSED)) {
  test(`AC-B4-GIT-2 R56a R26 detail ${name}: a click on the drawn footer item ("end") leaves it closed, writes no record, keeps the commit selected`, async () => {
    const m = await mountGit(stored);
    const { keys, texts, click } = items(m);
    const footer = keys.length - 1;
    assert.deepEqual(texts[footer], ["Start of history"], "the last drawn item is the end-of-history footer");
    assert.ok(!keys.slice(0, footer).includes(keys[footer]), "its key is not a commit key");
    const selected = m.view.selected;
    assert.ok(selected, "a commit is selected");
    during(m.cx, (c) => click(keys[footer], c));
    await sleep(400);
    assert.deepEqual(m.rec(), stored, "the stored record is untouched");
    assert.equal(m.view.selected, selected, "the selected commit stays selected");
    const panels = m.k.panels(m.k.groups(m.draw())[0]);
    assert.ok(!panels.some((p) => m.k.walk(p).some((n) => n.nodeId === "git-detail")), "the detail card is still not drawn");
    noStale();
  });
}

test("AC-B4-GIT-1 R56a R26 a click on a drawn commit row (list on_item_click, cx that dies) still opens a closed detail section", async () => {
  const m = await mountGit(CLOSED.collapsed);
  const { keys, click } = items(m);
  const other = keys.find((key) => key !== m.view.selected && m.view.commits().some((c) => c.hash === key));
  assert.ok(other, "another commit row is drawn");
  during(m.cx, (c) => click(other, c));
  await sleep(300);
  const r = m.rec();
  assert.equal(m.view.selected, other, "that commit is selected");
  assert.ok(!r.collapsed.includes("detail"), "detail is no longer collapsed");
  assert.ok(r.epoch > CLOSED.collapsed.epoch);
  assert.ok(m.k.panels(m.k.groups(m.draw())[0]).some((p) => m.k.walk(p).some((n) => n.nodeId === "git-detail")), "the detail card is drawn");
  noStale();
});

// ---- Vault: Save with a dying cx (R55) ----
const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });
const KEY = "slate-herdr.sections.vault";

async function bootVault() {
  errors.length = 0;
  const k = await b2kit();
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vlfix-")));
  bases.push(base);
  const vault = join(base, "vault");
  mkdirSync(vault);
  writeFileSync(join(vault, "Alpha.md"), "text of Alpha\n");
  writeFileSync(join(vault, "Beta.md"), "text of Beta\n");
  const host = realHost({ root: base });
  const events = [];
  k.state.exec = (cmd, args = [], opts = {}) => host.exec(cmd, args, opts);
  k.state.readTextFile = async (p) => host.readTextFile(p);
  k.state.writeTextFile = async (p, text, expected) => { await host.writeTextFile(p, text, expected); events.push(["write", p, text]); };
  k.state.shared["herdsidian.vault"] = vault;
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: join(base, "proj") }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: join(base, "proj") };
  const { default: Vault } = await import(new URL("mods/sh-vault/main.js", root));
  const view = new Vault();
  const cx = k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  during(cx, (c) => view.init({}, c));
  const m = { k, view, cx, vault, events, tree: null };
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.words = () => k.texts(m.tree);
  m.settle = async (done, ms = 3000) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await sleep(25);
    }
  };
  m.press = (id) => {
    const node = m.node(id);
    assert.ok(node && k.handlerOf(node), `a pressable "${id}" is drawn`);
    during(k.cx(), (c) => k.handlerOf(node)({}, c));
    m.draw();
  };
  m.shows = (path) => k.walk(m.tree).find((n) => n.kind === "text-view")?.arg.id === `vault-md-${path}`;
  assert.ok(await m.settle((x) => x.words().includes("Alpha")), "the notes are listed");
  return m;
}

test("AC-B4-VLT-1 R55 R26 unsaved edits and Note collapsed: Save (cx that dies) writes the file first, then opens the Note on the clicked note", async () => {
  const m = await bootVault();
  m.press("note-Alpha.md");
  assert.ok(await m.settle((x) => x.view.note === "Alpha.md" && x.view.text !== ""), "Alpha is open");
  m.press("vault-edit");
  during(m.cx, (c) => m.view.editor.type("unsaved edit", c));
  m.draw();
  m.press("note");
  assert.deepEqual(m.k.state.shared[KEY].collapsed, ["note"], "the Note is collapsed");
  // From here on the order of the file write and of the sections record is logged.
  let stored = m.k.state.shared[KEY];
  Object.defineProperty(m.k.state.shared, KEY, { configurable: true, enumerable: true, get: () => stored, set: (v) => { stored = v; m.events.push(["sections", v]); } });
  m.press("note-Beta.md");
  assert.ok(m.words().includes("Unsaved changes."), "the question comes first");
  assert.deepEqual(m.events, [], "nothing written, nothing opened before the answer");
  m.press("vault-ask-save");
  assert.ok(await m.settle((x) => x.shows("Beta.md")), "the Note shows the clicked note");
  const order = m.events.map((e) => e[0]);
  assert.equal(order[0], "write", "the file is written first");
  assert.ok(order.includes("sections"), "the Note section is opened");
  assert.ok(order.indexOf("write") < order.indexOf("sections"), "write before the section opens");
  assert.equal(readFileSync(join(m.vault, "Alpha.md"), "utf8"), "unsaved edit", "the edit is on disk");
  assert.deepEqual(stored.collapsed, [], "the Note is open");
  assert.equal(m.view.note, "Beta.md");
  noStale(m.words());
});
