// Wave C Search, the Results section (task C1a): AC-C-SRCH-24 (R59). Results is the only Section of the card; its header is 28 px with the
// chevron, the overline "Results" and a Maximize icon. A click on the header collapses or opens Results; Maximize (or a double click) opens a
// collapsed Results at full body height and shows Restore; a second press brings back the state from before (collapsed or open).
// The record is read in render and written at the end of a gesture (the store itself is tests/critical-search-sections.test.js).
// Contract (the same ids as the Vault and Files cards): the section header element id is "results", its Maximize button "max-results", the
// group id is "search-stack-<epoch>", the panel of an open Results has no size (it takes the rest) and size_range(84); collapsed = size 28.
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchKit, mountSearch } from "./support/search-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const KEY = "slate-herdr.sections.search";
const SPEC = [{ id: "results", title: "Results", size: null, shown: true }];

async function boot(stored) {
  const k = await searchKit();
  if (stored !== undefined) k.state.shared[KEY] = stored;
  const m = await mountSearch(k);
  assert.ok(await m.settle((x) => x.node("results")), `the card draws the Results header; drawn: ${JSON.stringify(m.words())}`);
  m.record = () => k.state.shared[KEY];
  m.panel = () => k.panels(k.groups(m.tree)[0])[0];
  m.maxPath = () => k.walk(m.node("max-results")).find((n) => n.kind === "svg")?.arg ?? "";
  return m;
}
const sections = () => load("lib/sections.js");

test("AC-C-SRCH-24 the spec is one row: results, no size, shown; the key is slate-herdr.sections.search", async () => {
  const { SECTIONS, SECTIONS_KEY } = await load("mods/sh-search/search-model.js");
  const { sectionsKey, readSections } = await sections();
  assert.deepEqual(SECTIONS, SPEC);
  assert.equal(SECTIONS_KEY, KEY);
  assert.equal(sectionsKey("search"), KEY);
  const first = readSections(undefined, SECTIONS);
  assert.deepEqual([first.collapsed, first.hidden, first.max, first.epoch], [[], [], null, 0]);
});

test("AC-C-SRCH-24 the header is 28 px with the chevron, the overline title 'Results' and a Maximize icon; Results is open on the first draw", async () => {
  const m = await boot();
  const { k } = m;
  const header = m.node("results");
  assert.ok(k.has(header, "h", 28), "28 px");
  assert.deepEqual(k.texts(header), ["Results"]);
  assert.match(k.walk(header).find((n) => n.kind === "svg").arg, /chevron-down\.svg$/, "open: chevron down");
  assert.match(m.maxPath(), /maximize\.svg$/);
  assert.equal(k.groups(m.tree).length, 1);
  assert.equal(k.groups(m.tree)[0].arg, "search-stack-0");
  assert.equal(k.panels(k.groups(m.tree)[0]).length, 1, "one section, no divider");
  assert.deepEqual(k.callsOf(m.panel(), "size").filter(([n]) => typeof n === "number"), [], "the open panel takes the rest");
  assert.equal(k.callsOf(m.panel(), "size_range")[0][0], 84);
  assert.equal(m.record(), undefined, "render alone writes nothing");
});

test("AC-C-SRCH-24 a click on the header collapses Results to its header (chevron right, 28 px); a second click opens it again", async () => {
  const m = await boot();
  const { k } = m;
  const { toggleCollapsed, readSections } = await sections();
  m.press(m.node("results"), {});
  const once = toggleCollapsed(readSections(undefined, SPEC), "results");
  assert.deepEqual(m.record(), once);
  m.draw();
  assert.equal(k.groups(m.tree)[0].arg, "search-stack-1", "the epoch is part of the group id");
  assert.deepEqual(k.callsOf(m.panel(), "size"), [[28]]);
  assert.deepEqual(k.callsOf(m.panel(), "size_range"), [[28, 28]]);
  assert.match(k.walk(m.node("results")).find((n) => n.kind === "svg").arg, /chevron-right\.svg$/);
  m.press(m.node("results"), {});
  assert.deepEqual(m.record(), toggleCollapsed(once, "results"));
  m.draw();
  assert.deepEqual(k.callsOf(m.panel(), "size").filter(([n]) => typeof n === "number"), []);
});

test("AC-C-SRCH-24 Maximize on an open Results gives the whole body and shows Restore; a second press brings back the open state", async () => {
  const m = await boot();
  const { toggleMax, readSections } = await sections();
  const d = readSections(undefined, SPEC);
  m.press(m.node("max-results"), {});
  assert.equal(m.cx.stopped >= 1, true, "the press stays on the button: the header does not also collapse");
  assert.deepEqual(m.record(), toggleMax(d, "results", SPEC));
  m.draw();
  assert.match(m.maxPath(), /restore\.svg$/);
  m.press(m.node("max-results"), {});
  assert.equal(m.record().max, null);
  assert.deepEqual(m.record().collapsed, []);
  m.draw();
  assert.match(m.maxPath(), /maximize\.svg$/);
});

test("AC-C-SRCH-24 Maximize on a COLLAPSED Results opens it at full body height; Restore puts it back collapsed", async () => {
  const m = await boot();
  const { k } = m;
  m.press(m.node("results"), {});
  m.draw();
  assert.deepEqual(k.callsOf(m.panel(), "size_range"), [[28, 28]], "collapsed first");
  m.press(m.node("max-results"), {});
  assert.equal(m.record().max, "results");
  assert.deepEqual(m.record().collapsed, [], "Maximize opens it");
  m.draw();
  assert.deepEqual(k.callsOf(m.panel(), "size").filter(([n]) => typeof n === "number"), [], "full body: it takes the rest");
  assert.equal(k.callsOf(m.panel(), "size_range")[0][0], 84);
  assert.match(m.maxPath(), /restore\.svg$/);
  m.press(m.node("max-results"), {});
  assert.equal(m.record().max, null);
  assert.deepEqual(m.record().collapsed, ["results"], "the state from before: collapsed");
  m.draw();
  assert.deepEqual(k.callsOf(m.panel(), "size_range"), [[28, 28]]);
});

test("AC-C-SRCH-24 a double click on the header maximizes like the icon (open and collapsed); a single click only collapses", async () => {
  const open = await boot();
  const { toggleMax, toggleCollapsed, readSections } = await sections();
  const d = readSections(undefined, SPEC);
  open.press(open.node("results"), { click_count: 2 });
  assert.deepEqual(open.record(), toggleMax(d, "results", SPEC));
  open.draw();
  open.press(open.node("results"), { click_count: 2 });
  assert.equal(open.record().max, null);
  assert.deepEqual(open.record().collapsed, []);
  const single = await boot();
  single.press(single.node("results"), { click_count: 1 });
  assert.deepEqual(single.record(), toggleCollapsed(d, "results"));
  const collapsed = await boot();
  collapsed.press(collapsed.node("results"), { click_count: 1 });
  collapsed.draw();
  collapsed.press(collapsed.node("results"), { click_count: 2 });
  assert.equal(collapsed.record().max, "results", "click 1 of the double click collapsed it; the double click opens it at full height");
  assert.deepEqual(collapsed.record().collapsed, []);
});

test("AC-C-SRCH-24 the Find area never collapses: no collapse or Maximize press touches it, and Maximize does not fold it (Q-C-6)", async () => {
  const m = await boot();
  const { k } = m;
  const field = () => k.walk(m.tree).filter((n) => n.kind === "input").length;
  assert.equal(field(), 1);
  m.press(m.node("max-results"), {});
  m.draw();
  assert.equal(field(), 1, "the Find field is still drawn with Results maximized");
  m.press(m.node("max-results"), {});
  m.press(m.node("results"), {});
  m.draw();
  assert.equal(field(), 1, "and with Results collapsed");
  for (const id of ["toggle-case", "toggle-word", "toggle-regex", "scope-files", "scope-vault", "scope-commits"]) assert.ok(m.node(id), `${id} stays`);
});
