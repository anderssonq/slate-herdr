// [critical: data] AC-B2-UI-5: the sizes and states of the sections live in shared() per module (ADR-0008), never in the layout.
// The store is lib/sections.js (pure). Herdr persists shared() as JSON, so a restart is simulated by a JSON round trip.
//   - damaged, old and foreign records give the defaults and never throw
//   - the last shown section cannot be hidden
//   - maximize then restore gives the sizes from before
//   - hide / collapse / drag: sizes and states survive a restart (a new view over the same shared)
//   - source scan: no mod and no lib file calls layout.set or names layouts/.state (AC-FND-12 stays)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const MODULES = {
  vault: [
    { id: "context", title: "Context", size: 150, shown: true },
    { id: "notes", title: "Notes", size: 220, shown: true },
    { id: "note", title: "Note", size: null, shown: true },
    { id: "graph", title: "Graph", size: 200, shown: false },
  ],
  files: [{ id: "tree", title: "Tree", size: 240, shown: true }, { id: "preview", title: "Preview", size: null, shown: true }],
  changes: [{ id: "lists", title: "Lists", size: 220, shown: true }, { id: "diff", title: "Diff", size: null, shown: true }],
  git: [{ id: "history", title: "History", size: null, shown: true }, { id: "detail", title: "Detail", size: 260, shown: true }],
};
// What Herdr does with shared(): it keeps JSON.
const persist = (v) => JSON.parse(JSON.stringify(v));

test("AC-B2-UI-5 every module has its own key, so one record never shows under another module", async () => {
  const { sectionsKey } = await load("lib/sections.js");
  const keys = Object.keys(MODULES).map(sectionsKey);
  assert.equal(new Set(keys).size, keys.length);
  for (const k of keys) assert.match(k, /^slate-herdr\.sections\.[a-z]+$/);
});

test("AC-B2-UI-5 no record, an old record and a foreign record give the defaults of the spec", async () => {
  const { readSections } = await load("lib/sections.js");
  for (const [name, spec] of Object.entries(MODULES)) {
    const defaults = readSections(undefined, spec);
    assert.equal(defaults.epoch, 0, name);
    assert.deepEqual(readSections({ v: 0, sizes: { [spec[0].id]: 999 } }, spec), defaults, `${name}: old version`);
    assert.deepEqual(readSections({ v: 99, sizes: { [spec[0].id]: 999 } }, spec), defaults, `${name}: newer version`);
    // The vault record read by the files module (ids do not match): nothing of it is kept.
    const foreign = readSections(persist(readSections({ v: 1, sizes: { notes: 500, context: 300 }, collapsed: ["notes"], hidden: ["graph"], epoch: 6 }, MODULES.vault)), spec);
    if (name !== "vault") {
      assert.deepEqual(foreign.collapsed, [], `${name}: foreign collapsed`);
      assert.equal(Object.keys(foreign.sizes).some((id) => !spec.some((s) => s.id === id)), false, `${name}: foreign ids dropped`);
    }
  }
});

test("AC-B2-UI-5 damaged records never throw and give the defaults", async () => {
  const { readSections } = await load("lib/sections.js");
  const spec = MODULES.vault;
  const defaults = readSections(undefined, spec);
  const loop = {}; loop.self = loop; loop.sizes = loop;
  const bad = [
    null, undefined, 0, NaN, "", "{", "x", true, [], [[]], {}, { v: "1" }, { v: 1, sizes: null }, { v: 1, sizes: { notes: "big" } }, { v: 1, sizes: { notes: NaN } },
    { v: 1, collapsed: [1, 2, {}] }, { v: 1, hidden: "all" }, { v: 1, hidden: [null] }, { v: 1, max: 7 }, { v: 1, before: "no" }, { v: 1, epoch: "3" }, { v: 1, epoch: -1 }, loop,
    new Proxy({}, { get() { throw new Error("hostile"); }, has() { throw new Error("hostile"); }, ownKeys() { throw new Error("hostile"); } }),
  ];
  for (const [i, raw] of bad.entries()) {
    let got;
    assert.doesNotThrow(() => { got = readSections(raw, spec); }, `case ${i}`);
    assert.equal(got.v, 1);
    assert.ok(Array.isArray(got.collapsed) && Array.isArray(got.hidden));
    assert.ok(Number.isInteger(got.epoch) && got.epoch >= 0, `epoch of case ${i}`);
    for (const px of Object.values(got.sizes)) assert.ok(Number.isFinite(px) && px >= 0, `a stored size is a finite number: ${px}`);
  }
  assert.deepEqual(readSections({ v: 1, sizes: { notes: "big" } }, spec), defaults, "a non-number size");
  assert.deepEqual(readSections("x", spec), defaults);
});

test("AC-B2-UI-5 the stored record holds ids and numbers only (never file text) and has the fixed shape", async () => {
  const { readSections, toggleMax, applyResize } = await load("lib/sections.js");
  const spec = MODULES.vault;
  let s = readSections(undefined, spec);
  s = applyResize(s, spec, [150, 220, 400]);
  s = toggleMax(s, "notes", spec);
  assert.deepEqual(Object.keys(s).sort(), ["before", "collapsed", "epoch", "hidden", "max", "sizes", "v"]);
  const ids = new Set(spec.map((x) => x.id));
  const check = (v, path) => {
    if (typeof v === "number" || v === null || typeof v === "boolean") return;
    if (typeof v === "string") { assert.ok(ids.has(v) || path.endsWith(".v"), `${path}: a string must be a section id, got ${JSON.stringify(v)}`); return; }
    if (Array.isArray(v)) { v.forEach((x, i) => check(x, `${path}[${i}]`)); return; }
    for (const [k, x] of Object.entries(v)) { if (path !== "$") assert.ok(ids.has(k) || ["sizes", "collapsed"].includes(k), `${path}: key ${k}`); check(x, `${path}.${k}`); }
  };
  check(s, "$");
});

test("AC-B2-UI-5 the last shown section cannot be hidden, whatever the order of the presses", async () => {
  const { readSections, toggleHidden } = await load("lib/sections.js");
  const spec = MODULES.vault; // graph starts hidden: three shown
  const order = [["context", "notes", "note"], ["note", "context", "notes"], ["notes", "note", "context"]];
  for (const ids of order) {
    let s = readSections(undefined, spec);
    s = toggleHidden(s, ids[0], spec);
    assert.ok(s, `${ids[0]} can go: two are still shown`);
    s = toggleHidden(s, ids[1], spec);
    assert.ok(s, `${ids[1]} can go: one is still shown`);
    assert.equal(toggleHidden(s, ids[2], spec), null, `${ids[2]} is the last shown section`);
  }
  // Showing the graph first makes four shown: one more can go.
  let s = toggleHidden(readSections(undefined, spec), "graph", spec);
  assert.deepEqual(s.hidden, []);
  s = toggleHidden(s, "note", spec);
  assert.ok(s);
  for (const spec1 of [MODULES.files, MODULES.changes]) {
    const one = readSections({ v: 1, sizes: {}, collapsed: [], hidden: [spec1[0].id], epoch: 0 }, spec1);
    assert.equal(toggleHidden(one, spec1[1].id, spec1), null, "the only shown section of a two-section module");
  }
});

test("AC-B2-UI-5 a stored record that hides every section cannot come back: something is always drawn", async () => {
  const { readSections, panelsOf } = await load("lib/sections.js");
  for (const spec of Object.values(MODULES)) {
    const s = readSections({ v: 1, sizes: {}, collapsed: [], hidden: spec.map((x) => x.id), epoch: 1 }, spec);
    assert.ok(panelsOf(s, spec).length >= 1, "at least one panel is drawn");
  }
});

test("AC-B2-UI-5 maximize then restore gives the sizes and the collapsed list from before (also after a drag and a restart in between)", async () => {
  const { readSections, toggleMax, toggleCollapsed, applyResize, panelsOf } = await load("lib/sections.js");
  const spec = MODULES.vault;
  let s = readSections(undefined, spec);
  s = applyResize(s, spec, [180, 260, 510]);
  s = toggleCollapsed(s, "context");
  const before = { sizes: { ...s.sizes }, collapsed: [...s.collapsed] };
  const sizesBefore = panelsOf(s, spec).map((p) => [p.id, p.size, p.collapsed]);
  s = toggleMax(s, "note", spec);
  assert.equal(s.max, "note");
  s = readSections(persist(s), spec); // the app restarts while one section is maximized
  assert.equal(s.max, "note", "maximized survives a restart");
  s = toggleMax(s, "note", spec);
  assert.equal(s.max, null);
  assert.deepEqual(s.sizes, before.sizes);
  assert.deepEqual(s.collapsed, before.collapsed);
  assert.deepEqual(panelsOf(s, spec).map((p) => [p.id, p.size, p.collapsed]), sizesBefore);
});

test("AC-B2-UI-5 a collapse, a hide and a drag come back after a restart (a new view over the same shared)", async () => {
  const { readSections, toggleCollapsed, toggleHidden, applyResize, panelsOf, groupId, sectionsKey } = await load("lib/sections.js");
  for (const [module, spec] of Object.entries(MODULES)) {
    const shared = {}; // what Herdr keeps
    const write = (next) => { shared[sectionsKey(module)] = persist(next); };
    let s = readSections(shared[sectionsKey(module)], spec);
    const ids = spec.map((x) => x.id);
    s = applyResize(s, spec, panelsOf(s, spec).map((_, i) => 120 + i * 40));
    write(s);
    s = toggleCollapsed(readSections(shared[sectionsKey(module)], spec), ids[0]);
    write(s);
    const hid = toggleHidden(readSections(shared[sectionsKey(module)], spec), ids[1], spec);
    if (hid) { s = hid; write(s); }
    // A new view: nothing but shared is kept.
    const again = readSections(shared[sectionsKey(module)], spec);
    assert.deepEqual(again, s, `${module}: the record reads back as written`);
    assert.deepEqual(panelsOf(again, spec), panelsOf(s, spec), `${module}: the same panels`);
    assert.equal(groupId(module, again), groupId(module, s), `${module}: the same group id`);
    assert.equal(again.collapsed.includes(ids[0]), true, `${module}: the collapse is back`);
    if (hid) assert.equal(again.hidden.includes(ids[1]), true, `${module}: the hide is back`);
  }
});

test("AC-B2-UI-5 the sizes of a drag survive a hide and show of another section", async () => {
  const { readSections, toggleHidden, applyResize } = await load("lib/sections.js");
  const spec = MODULES.vault;
  let s = applyResize(readSections(undefined, spec), spec, [170, 290, 450]);
  const hidden = toggleHidden(s, "context", spec);
  const shown = toggleHidden(hidden, "context", spec);
  assert.equal(shown.sizes.notes, 290);
  assert.equal(shown.sizes.context, 170);
  assert.notEqual(shown.epoch, s.epoch, "a press that must move sizes changes the group id");
  s = readSections(persist(shown), spec);
  assert.equal(s.sizes.notes, 290);
});

test("AC-B2-UI-5 the stack changes nothing by itself: building it twice gives the same group and never writes shared", async () => {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const k = await b2kit();
  const ui = await load("lib/ui.js");
  const { readSections } = await load("lib/sections.js");
  const spec = MODULES.files;
  const state = readSections(undefined, spec);
  const bodies = { tree: k.el("div"), preview: k.el("div") };
  const before = JSON.stringify(k.state.shared);
  const a = ui.sectionStack(k.t, { module: "files", state, spec, bodies, headers: {}, onResize() {} });
  const b = ui.sectionStack(k.t, { module: "files", state, spec, bodies, headers: {}, onResize() {} });
  assert.equal(k.groups(a)[0].arg, k.groups(b)[0].arg);
  assert.equal(JSON.stringify(k.state.shared), before, "render writes nothing");
});

// ---- source scan: AC-FND-12 stays ----
const sources = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  if (n === "node_modules" || n.startsWith(".")) return [];
  return statSync(p).isDirectory() ? sources(p) : p.endsWith(".js") ? [p] : [];
});
const codeLines = (file) => readFileSync(file, "utf8").split("\n").map((l, i) => [i + 1, l.replace(/\/\*.*?\*\//g, "").replace(/^\s*(\/\/|\*|\/\*).*$/, "").replace(/\s\/\/.*$/, "")]);

test("AC-B2-UI-5 no module mod and no lib file calls layout.set or names layouts/.state", () => {
  const files = [...sources(new URL("mods/", root).pathname), ...sources(new URL("lib/", root).pathname)];
  assert.ok(files.length > 20, "the scan found the sources");
  for (const f of files) for (const [n, line] of codeLines(f)) {
    assert.doesNotMatch(line, /layout\.set\b/, `${f}:${n}`);
    assert.doesNotMatch(line, /["'`\/]\.state\b/, `${f}:${n}`);
  }
});

test("AC-B2-UI-5 lib/sections.js exists and keeps the sizes only in the returned record (no host import, no storage call, no layout call)", () => {
  const src = codeLines(new URL("lib/sections.js", root).pathname).map(([, l]) => l).join("\n");
  assert.doesNotMatch(src, /\blocalStorage\b|\bsetShared\b|\blayout\b|\bwriteTextFile\b|\bexec\b/);
});

test("AC-B2-UI-5 a stack built from a resized, persisted state gives every panel .size(px) equal to panelsOf; hide then show gives a new group id; a drag reaches onResize", async () => {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const k = await b2kit();
  const ui = await load("lib/ui.js");
  const { readSections, applyResize, toggleHidden, panelsOf, groupId } = await load("lib/sections.js");
  const spec = MODULES.vault;
  const bodies = Object.fromEntries(spec.map((s) => [s.id, k.el("div")]));
  const stackOf = (state, onResize = () => {}) => ui.sectionStack(k.t, { module: "vault", state, spec, bodies, headers: {}, onResize });
  let s = applyResize(readSections(undefined, spec), spec, [170, 290, 450]);
  s = readSections(persist(s), spec); // restart
  const [group] = k.groups(stackOf(s));
  const rows = panelsOf(s, spec);
  const ps = k.panels(group);
  assert.equal(ps.length, rows.length);
  ps.forEach((p, i) => {
    if (rows[i].size == null) assert.equal(k.callsOf(p, "size").filter(([n]) => typeof n === "number").length, 0, `${rows[i].id}: the last open panel has no size`);
    else assert.ok(k.has(p, "size", rows[i].size), `${rows[i].id}: .size(${rows[i].size})`);
  });
  assert.ok(k.has(ps[0], "size", 170) && k.has(ps[1], "size", 290), "the stored sizes are the initial sizes");
  const hidden = toggleHidden(s, "context", spec);
  const shown = toggleHidden(hidden, "context", spec);
  assert.notEqual(groupId("vault", shown), groupId("vault", s), "hide then show: a new group id");
  assert.equal(k.groups(stackOf(shown))[0].arg, groupId("vault", shown));
  const got = [];
  const c = k.cx();
  k.dragEnd(k.groups(stackOf(s, (sizes, cx) => got.push([sizes, cx])))[0], [160, 300, 440], c);
  assert.deepEqual(got, [[[160, 300, 440], c]]);
});
