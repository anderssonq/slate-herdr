// B3 test author: AC-B3-UI-1, AC-B3-UI-3, AC-B3-UI-4 for Changes, Git and Search.
// Contracts: the module header is the first child of the card. Its only pressable is #full-width (Expand); name and context text stay.
// Changes: #changes-refresh (id unchanged) is drawn inside the section header with id `lists`. Section header buttons are
// flex_none icon Buttons of at least 24 x 24; the title is flex_1, min_w(0) and truncates, so it gives way first at 280 px.
import "./support/repo-kit.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { makeRepo } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";

const root = new URL("../", import.meta.url);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const layoutOf = (active) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active, children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

async function mount(mod) {
  const k = await b2kit();
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  repo.put("a.txt", "one\ntwo\n");
  k.state.exec = (cmd, args, opts = {}) => new Promise((resolve) => {
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
  k.state.readTextFile = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  k.state.layout = layoutOf(mod);
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL(`mods/sh-${mod}/main.js`, root));
  const cx = k.cx();
  const view = new Module();
  if (typeof view.init === "function") during(cx, (c) => view.init({}, c));
  const draw = () => during(cx, (c) => view.render(c));
  let tree = draw();
  for (let i = 0; i < 100; i++) {
    await sleep(40);
    tree = draw();
    if (mod === "search" || (k.groups(tree).length && !k.texts(tree).includes("Loading…"))) break;
  }
  await sleep(100);
  return { k, tree: draw() };
}

const header = (tree) => tree.kids[0];
const call1 = (node, name) => node.calls.find(([n]) => n === name)?.[1] ?? null;

// Git has one more since D4a (AC-D4-BR-1, OK by Andersson 2026-12-13): the branch name, a button that opens the branch list.
const HEADER_IDS = { files: ["full-width"], changes: ["full-width"], git: ["git-branch", "full-width"], search: ["full-width"] };

// R58b: a render check that no scan can dodge (a `buttons` shorthand variable passes a source scan): ANY element with an id in the module header
// (pressable or not) is Expand, for Files too.
for (const mod of ["files", "changes", "git", "search"]) {
  test(`AC-B3-UI-1 R58b ${mod}: the rendered module header holds no element with an id but ${HEADER_IDS[mod].join(", ")}`, async () => {
    const m = await mount(mod);
    const h = header(m.tree);
    assert.deepEqual(m.k.walk(h).map((n) => n.nodeId).filter(Boolean), HEADER_IDS[mod]);
    assert.deepEqual(m.k.walk(h).filter((n) => m.k.handlerOf(n)).map((n) => n.nodeId), HEADER_IDS[mod], "and they are the only pressables (click or left press)");
  });
}

for (const mod of ["changes", "git", "search"]) {
  test(`AC-B3-UI-1 ${mod}: the module header holds only the name, the context text and ${HEADER_IDS[mod].join(", ")}`, async () => {
    const m = await mount(mod);
    const h = header(m.tree);
    assert.ok(h, "a header is the first child of the card");
    const pressable = m.k.walk(h).filter((n) => n.onClick);
    assert.deepEqual(pressable.map((n) => n.nodeId), HEADER_IDS[mod], "no other button");
    assert.ok(m.k.texts(h).some((s) => /\S/.test(s)), "the module name is there");
  });
}

test("AC-B3-UI-3 changes: Refresh is in the Lists section header, not in the module header", async () => {
  const m = await mount("changes");
  const refresh = m.k.walk(m.tree).find((n) => n.nodeId === "changes-refresh");
  assert.ok(refresh, "Refresh is drawn");
  assert.ok(!m.k.walk(header(m.tree)).includes(refresh), "not in the module header");
  const lists = m.k.walk(m.tree).find((n) => n.nodeId === "lists");
  assert.ok(m.k.walk(lists).includes(refresh), "in the section header with id lists");
});

test("AC-B3-UI-3 changes: Refresh in its new place still reads again (AC-CHG-1)", async () => {
  const m = await mount("changes");
  assert.ok(m.k.walk(m.tree).find((n) => n.nodeId === "changes-refresh")?.onClick, "pressable");
});

test("AC-B3-UI-3 git: no header buttons and the action row stays in the body", async () => {
  const m = await mount("git");
  assert.ok(!m.k.walk(header(m.tree)).some((n) => /^git-pill-/.test(n.nodeId ?? "")), "no pill in the header");
  assert.ok(m.k.walk(m.tree).some((n) => n.nodeId === "git-pills"), "the action row is drawn");
});

test("AC-B3-UI-1 source: Changes, Git and Search pass no buttons to moduleHeader", () => {
  for (const mod of ["changes", "git", "search"]) {
    const src = readFileSync(new URL(`mods/sh-${mod}/main.js`, root), "utf8");
    assert.doesNotMatch(src, /moduleHeader\([^)]*buttons\s*:\s*\[\s*[^\]\s]/s, `sh-${mod} main.js: buttons empty or absent`);
  }
});

test("AC-B3-UI-4 changes at 280 px: the section header title truncates first; its buttons are flex_none and at least 24 x 24", async () => {
  const m = await mount("changes");
  const lists = m.k.walk(m.tree).find((n) => n.nodeId === "lists");
  const title = m.k.walk(lists).find((n) => n.kids.includes("Files") || n.kids.some((s) => typeof s === "string" && /files/i.test(s)));
  assert.ok(title, "the section is titled Files");
  assert.ok(title.calls.some(([n]) => n === "truncate") && call1(title, "min_w")?.[0] === 0, "the title truncates");
  const refresh = m.k.walk(lists).find((n) => n.nodeId === "changes-refresh");
  assert.ok(refresh.calls.some(([n]) => n === "flex_none"), "the button never shrinks");
  assert.ok(call1(refresh, "w")[0] >= 24 && call1(refresh, "h")[0] >= 24, "24 x 24 hit area");
  assert.ok(!lists.calls.some(([n]) => n === "flex_wrap"), "the header does not wrap");
});

test("AC-B3-UI-4 the module header at 280 px: name and Expand never shrink, the context text truncates", async () => {
  for (const mod of ["changes", "git", "search"]) {
    const m = await mount(mod);
    const expand = m.k.walk(header(m.tree)).find((n) => n.nodeId === "full-width");
    assert.ok(expand.calls.some(([n]) => n === "flex_none"), `${mod}: Expand is flex_none`);
    assert.ok(call1(expand, "w")[0] >= 24 && call1(expand, "h")[0] >= 24, `${mod}: 24 x 24`);
    assert.ok(!header(m.tree).calls.some(([n]) => n === "flex_wrap"), `${mod}: header does not wrap`);
  }
});

// R52: Refresh is size md (28 x 28, like the Files header buttons, R46) and drawn in every state, not only with ready lists.
import { scratchDir } from "./support/repo-kit.js";

async function mountState(kind) {
  const k = await b2kit();
  const dir = kind === "norepo" ? scratchDir("sh-b3-plain-") : makeRepo({ files: { "a.txt": "one\n" }, commit: true }).dir;
  k.state.exec = (cmd, args, opts = {}) => new Promise((resolve) => {
    if (kind === "error") { resolve({ code: 128, stdout: "", stderr: "fatal: boom" }); return; }
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
  k.state.readTextFile = async () => null;
  k.state.layout = layoutOf("changes");
  k.world.spaces = [{ id: "s1", active: true, folder: dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: dir };
  const { default: Module } = await import(new URL("mods/sh-changes/main.js", root));
  const cx = k.cx();
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const draw = () => during(cx, (c) => view.render(c));
  let tree = draw();
  for (let i = 0; i < 60; i++) { await sleep(40); tree = draw(); if (!k.texts(tree).includes("Loading…")) break; }
  await sleep(100);
  return { k, tree: draw() };
}

for (const kind of ["empty", "norepo", "error"]) {
  test(`AC-B3-UI-3 R52 changes (${kind}): Refresh is drawn, pressable, md (28 x 28) and not in the module header`, async () => {
    const m = await mountState(kind);
    const refresh = m.k.walk(m.tree).find((n) => n.nodeId === "changes-refresh");
    assert.ok(refresh?.onClick, "Refresh is drawn and pressable in this state");
    assert.deepEqual([call1(refresh, "h"), call1(refresh, "w")], [[28], [28]], "size md");
    assert.ok(!m.k.walk(header(m.tree)).includes(refresh), "not in the module header");
    assert.deepEqual(m.k.walk(header(m.tree)).filter((n) => n.onClick).map((n) => n.nodeId), ["full-width"]);
  });
}

test("AC-B3-UI-3 R52 changes (ready): Refresh is md, 28 x 28", async () => {
  const m = await mount("changes");
  const refresh = m.k.walk(m.tree).find((n) => n.nodeId === "changes-refresh");
  assert.deepEqual([call1(refresh, "h"), call1(refresh, "w")], [[28], [28]]);
});
