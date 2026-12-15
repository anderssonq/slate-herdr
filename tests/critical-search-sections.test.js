// AC-C-SRCH-25 [critical: data] (R59): the state of the Results section (collapsed, open, maximized) lives only in
// shared("slate-herdr.sections.search"), written once at the end of a gesture, and comes back after a module switch and a restart.
// With no record, a damaged record or a record that names an id other than `results`, the first draw has Results open and not
// maximized and nothing throws. No layout.set and no layouts/.state (AC-B2-UI-5, AC-FND-12, lint L8). There is no Preview and no
// section that starts collapsed (R59 removed Q-C-1).
// Contract: search-model.js exports SECTIONS ([{ id: "results", title: "Results", size: null, shown: true }]) and SECTIONS_KEY; the view
// draws lib/ui.js sectionStack for the module "search": header "results", Maximize "max-results", group id "search-stack-<epoch>".
//   - store: first draw, JSON round trip (a restart), damaged and foreign records
//   - view: render writes nothing; one setShared per gesture and only to the Search key; the record keeps ids and numbers only
//   - source scan of mods/sh-search
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchKit, mountSearch, recordShared, searchSources } from "./support/search-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const KEY = "slate-herdr.sections.search";
const persist = (v) => JSON.parse(JSON.stringify(v));

async function boot({ stored, shared } = {}) {
  const k = await searchKit();
  if (stored !== undefined) k.state.shared[KEY] = stored;
  const writes = recordShared(k);
  for (const [key, value] of Object.entries(shared ?? {})) k.state.shared[key] = value;
  writes.length = 0;
  const m = await mountSearch(k);
  assert.ok(await m.settle((x) => x.node("results")), `the card draws; drawn: ${JSON.stringify(m.words())}`);
  m.writes = writes;
  m.mine = () => writes.to(KEY);
  m.panel = () => k.panels(k.groups(m.tree)[0])[0];
  return m;
}
const collapsedPanel = (m) => JSON.stringify(m.k.callsOf(m.panel(), "size_range")) === JSON.stringify([[28, 28]]);

// ---- the store ----

test("AC-C-SRCH-25 the first draw is Results open and not maximized: no collapsed list, no hidden id, no max", async () => {
  const { SECTIONS, SECTIONS_KEY } = await load("mods/sh-search/search-model.js");
  const { readSections, panelsOf } = await load("lib/sections.js");
  assert.equal(SECTIONS_KEY, KEY);
  assert.deepEqual(SECTIONS, [{ id: "results", title: "Results", size: null, shown: true }]);
  const s = readSections(undefined, SECTIONS);
  assert.deepEqual([s.collapsed, s.hidden, s.max, s.before], [[], [], null, null]);
  assert.deepEqual(panelsOf(s, SECTIONS).map((p) => [p.id, p.collapsed, p.size]), [["results", false, null]]);
});

test("AC-C-SRCH-25 a collapse, a Maximize and a restore come back after a restart (the record goes through JSON as Herdr keeps it)", async () => {
  const { SECTIONS } = await load("mods/sh-search/search-model.js");
  const { readSections, toggleCollapsed, toggleMax, panelsOf } = await load("lib/sections.js");
  let s = readSections(undefined, SECTIONS);
  s = toggleCollapsed(s, "results");
  assert.deepEqual(readSections(persist(s), SECTIONS), s, "collapsed survives a restart");
  s = toggleMax(readSections(persist(s), SECTIONS), "results", SECTIONS);
  assert.equal(readSections(persist(s), SECTIONS).max, "results", "maximized survives a restart");
  s = toggleMax(readSections(persist(s), SECTIONS), "results", SECTIONS);
  assert.deepEqual(readSections(persist(s), SECTIONS).collapsed, ["results"], "Restore brings back the state from before");
  assert.deepEqual(panelsOf(readSections(persist(s), SECTIONS), SECTIONS).map((p) => p.collapsed), [true]);
});

test("AC-C-SRCH-25 no record, a damaged record and a record of another module (other ids) give Results open, not maximized, and never throw", async () => {
  const { SECTIONS } = await load("mods/sh-search/search-model.js");
  const { readSections, panelsOf } = await load("lib/sections.js");
  const hostile = new Proxy({}, { get() { throw new Error("hostile"); }, has() { throw new Error("hostile"); }, ownKeys() { throw new Error("hostile"); } });
  const files = { v: 1, sizes: { tree: 300, preview: 200 }, collapsed: ["preview"], hidden: [], max: "preview", before: { sizes: {}, collapsed: [] }, epoch: 4 };
  const vault = { v: 1, sizes: { notes: 500 }, collapsed: ["notes", "note"], hidden: ["graph"], max: "note", before: null, epoch: 2 };
  const bad = [undefined, null, 0, NaN, "", "{", "x", true, [], [[]], {}, { v: 0 }, { v: 99, collapsed: ["results"] }, { v: 1, sizes: null }, { v: 1, sizes: { results: "big" } },
    { v: 1, collapsed: [1, {}] }, { v: 1, hidden: ["results"] }, { v: 1, max: 7 }, { v: 1, epoch: -1 }, files, vault, hostile];
  for (const [i, raw] of bad.entries()) {
    let s;
    assert.doesNotThrow(() => { s = readSections(raw, SECTIONS); }, `case ${i}`);
    const rows = panelsOf(s, SECTIONS);
    assert.deepEqual(rows.map((p) => [p.id, p.collapsed]), [["results", false]], `case ${i}: Results is drawn and open`);
    assert.equal(s.max, null, `case ${i}: not maximized`);
    assert.deepEqual(s.hidden, [], `case ${i}: not hidden`);
    assert.ok(Number.isInteger(s.epoch) && s.epoch >= 0, `case ${i}`);
  }
});

// ---- the view ----

test("AC-C-SRCH-25 render writes nothing: no record, no setShared at all, in any state of the card", async () => {
  const m = await boot();
  m.draw(); m.draw();
  assert.deepEqual(m.writes, []);
  assert.equal(m.k.state.shared[KEY], undefined);
  assert.deepEqual(m.k.counts.writes, [], "no file written either");
});

test("AC-C-SRCH-25 one gesture is one setShared, and only to slate-herdr.sections.search: collapse, open, Maximize, Restore", async () => {
  const m = await boot();
  const gestures = [["results", {}], ["results", {}], ["max-results", {}], ["max-results", {}]];
  for (const [i, [id, event]] of gestures.entries()) {
    m.press(m.node(id), event);
    m.draw();
    assert.equal(m.writes.length, i + 1, `gesture ${i + 1}: exactly one write so far (${JSON.stringify(m.writes.map(([key]) => key))})`);
  }
  assert.ok(m.writes.every(([key]) => key === KEY), "only the Search sections key");
  const { toggleCollapsed, toggleMax, readSections } = await load("lib/sections.js");
  const { SECTIONS } = await load("mods/sh-search/search-model.js");
  let expected = readSections(undefined, SECTIONS);
  expected = toggleCollapsed(expected, "results");
  expected = toggleCollapsed(expected, "results");
  expected = toggleMax(expected, "results", SECTIONS);
  assert.deepEqual(m.writes[2][1], expected);
  expected = toggleMax(expected, "results", SECTIONS);
  assert.deepEqual(m.writes[3][1], expected);
});

test("AC-C-SRCH-25 the stored record holds ids and numbers only: no query, no hit text, no path", async () => {
  const m = await boot({ shared: { "herdsidian.vault": "/vaults/secret-vault" } });
  m.type("needle-in-the-query");
  m.press(m.node("results"), {});
  m.press(m.node("max-results"), {});
  const record = m.mine().at(-1)[1];
  assert.deepEqual(Object.keys(record).sort(), ["before", "collapsed", "epoch", "hidden", "max", "sizes", "v"]);
  const text = JSON.stringify(record);
  for (const leak of ["needle", "secret-vault", "/work/proj", "rg", "git"]) assert.equal(text.includes(leak), false, leak);
  for (const [key] of m.writes) assert.notEqual(key, "slate-herdr.open", "a section gesture opens nothing");
});

test("AC-C-SRCH-25 a record written by a gesture comes back in a new view over the same shared (module switch and restart)", async () => {
  const first = await boot();
  first.press(first.node("results"), {});
  const stored = persist(first.k.state.shared[KEY]);
  assert.deepEqual(stored.collapsed, ["results"]);
  const again = await boot({ stored });
  assert.equal(collapsedPanel(again), true, "Results is collapsed after the restart");
  assert.equal(again.k.groups(again.tree)[0].arg, `search-stack-${stored.epoch}`);
  assert.deepEqual(again.writes, [], "reading it back writes nothing");
  const maxed = await boot({ stored: { ...stored, collapsed: [], max: "results", before: { sizes: {}, collapsed: ["results"] }, epoch: 3 } });
  assert.match(maxed.k.walk(maxed.node("max-results")).find((n) => n.kind === "svg").arg, /restore\.svg$/, "maximized: Restore shows");
});

test("AC-C-SRCH-25 a damaged or foreign record in shared() draws Results open and writes nothing on its own", async () => {
  const foreign = { v: 1, sizes: { tree: 300, preview: 200 }, collapsed: ["preview"], hidden: ["tree"], max: "preview", before: null, epoch: 9 };
  for (const stored of ["junk", 42, [], { v: 1, collapsed: 5 }, foreign, { v: 2 }]) {
    const m = await boot({ stored });
    assert.equal(collapsedPanel(m), false, JSON.stringify(stored));
    assert.ok(m.node("results"), JSON.stringify(stored));
    assert.deepEqual(m.mine(), [], "nothing rewrites it until a gesture");
  }
});

test("AC-C-SRCH-25 a gesture sends no layout command and writes no file; the open-request and menu keys stay untouched", async () => {
  const m = await boot();
  m.press(m.node("results"), {});
  m.press(m.node("max-results"), {});
  m.press(m.node("results"), { click_count: 2 });
  assert.deepEqual(m.k.state.runs.filter(([name]) => /^layout\./.test(name)), []);
  assert.deepEqual(m.k.counts.writes, []);
  assert.deepEqual(m.writes.filter(([key]) => key !== KEY), []);
});

// ---- the source ----

test("AC-C-SRCH-25 AC-B2-UI-5 mods/sh-search calls no layout.set, names no layouts/.state folder, and keeps the sections key only for itself", () => {
  const files = searchSources();
  assert.ok(["main.js", "search-model.js", "search-io.js"].every((name) => files.some(([n]) => n === name)), "the scan found the module files");
  for (const [file, n, line] of files) {
    assert.doesNotMatch(line, /layout\.set\b/, `${file}:${n}`);
    assert.doesNotMatch(line, /["'`/]\.state\b/, `${file}:${n}`);
    assert.doesNotMatch(line, /slate-herdr\.sections\.(?!search\b)\w+/, `${file}:${n}: another module's sections key`);
  }
});
