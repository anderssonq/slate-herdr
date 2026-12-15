// AC-B2-UI-4 (Section and the resizable stack) and the 84 px clamp of AC-B2-CHG-1, on lib/sections.js (pure) and
// lib/ui.js `sectionHeader` / `sectionStack` (plan B2.2). Contracts the tests fix:
//   spec = [{ id, title, size, shown }] (size null = the panel takes the rest); state = readSections(raw, spec)
//   sectionHeader(t, { id, title, collapsed, collapsible, buttons, onToggle, onMax }): the element carries `id`
//   sectionStack(t, { module, state, spec, bodies: { id: element }, headers: { id: { buttons, onToggle, onMax, collapsible } }, onResize })
//     draws one v_resizable(groupId) with one resizable_panel per panelsOf row; each header element carries the section id
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const SPEC = [
  { id: "a", title: "Alpha", size: 200, shown: true },
  { id: "b", title: "Beta", size: 220, shown: true },
  { id: "c", title: "Gamma", size: null, shown: true },
];
const clone = (v) => JSON.parse(JSON.stringify(v));

test("AC-B2-UI-4 SECTION: header 28, minimum 84 (header plus two rows), chevron 12", async () => {
  const { SECTION } = await load("lib/sections.js");
  assert.deepEqual(SECTION, { header: 28, min: 84, chevron: 12 });
});

test("AC-B2-UI-4 sectionsKey names the module", async () => {
  const { sectionsKey } = await load("lib/sections.js");
  assert.equal(sectionsKey("vault"), "slate-herdr.sections.vault");
  assert.equal(sectionsKey("files"), "slate-herdr.sections.files");
});

test("AC-B2-UI-4 readSections: no record gives the defaults (sizes of the spec, a not-shown id hidden, epoch 0)", async () => {
  const { readSections } = await load("lib/sections.js");
  const s = readSections(undefined, [...SPEC, { id: "d", title: "Delta", size: 150, shown: false }]);
  assert.equal(s.v, 1);
  assert.equal(s.sizes.a, 200);
  assert.equal(s.sizes.b, 220);
  assert.equal(s.sizes.d, 150);
  assert.deepEqual(s.collapsed, []);
  assert.deepEqual(s.hidden, ["d"]);
  assert.equal(s.max, null);
  assert.equal(s.before, null);
  assert.equal(s.epoch, 0);
});

test("AC-B2-UI-4 readSections: a good record is read back as stored", async () => {
  const { readSections } = await load("lib/sections.js");
  const raw = { v: 1, sizes: { a: 300, b: 130 }, collapsed: ["b"], hidden: ["c"], max: null, before: null, epoch: 4 };
  const s = readSections(raw, SPEC);
  assert.equal(s.sizes.a, 300);
  assert.equal(s.sizes.b, 130);
  assert.deepEqual(s.collapsed, ["b"]);
  assert.deepEqual(s.hidden, ["c"]);
  assert.equal(s.epoch, 4);
});

test("AC-B2-UI-4 readSections: unknown ids, negative and non-finite sizes are dropped; a hidden list naming every id is dropped", async () => {
  const { readSections } = await load("lib/sections.js");
  const s = readSections({ v: 1, sizes: { a: -5, b: Number.POSITIVE_INFINITY, zzz: 99 }, collapsed: ["zzz", "c"], hidden: [], max: "zzz", epoch: 1 }, SPEC);
  assert.equal(s.sizes.a, 200, "a negative size falls back to the default");
  assert.equal(s.sizes.b, 220, "an infinite size falls back to the default");
  assert.equal("zzz" in s.sizes, false);
  assert.deepEqual(s.collapsed, ["c"]);
  assert.equal(s.max, null, "max names an unknown id");
  const all = readSections({ v: 1, sizes: {}, collapsed: [], hidden: ["a", "b", "c"], epoch: 0 }, SPEC);
  assert.deepEqual(all.hidden, [], "a hidden list that names every id leaves nothing to draw");
});

test("AC-B2-UI-4 readSections: damaged input gives the defaults and never throws", async () => {
  const { readSections } = await load("lib/sections.js");
  const defaults = readSections(undefined, SPEC);
  const bad = [null, 0, 7, "x", true, [], [1, 2], {}, { v: 2 }, { v: "1" }, { v: 1, sizes: "x" }, { v: 1, sizes: [] }, { v: 1, collapsed: "a" }, { v: 1, hidden: 5 }];
  for (const raw of bad) assert.deepEqual(readSections(raw, SPEC), defaults, JSON.stringify(raw));
  const trap = new Proxy({}, { get() { throw new Error("boom"); } });
  assert.deepEqual(readSections(trap, SPEC), defaults, "a record that throws on read");
});

test("AC-B2-UI-4 toggleCollapsed collapses and opens again, clears max, adds 1 to the epoch and does not change its input", async () => {
  const { readSections, toggleCollapsed } = await load("lib/sections.js");
  const s0 = readSections({ v: 1, sizes: {}, collapsed: [], hidden: [], max: "a", before: { sizes: {}, collapsed: [] }, epoch: 2 }, SPEC);
  const frozen = clone(s0);
  const s1 = toggleCollapsed(s0, "b");
  assert.deepEqual(s1.collapsed, ["b"]);
  assert.equal(s1.max, null);
  assert.equal(s1.epoch, 3);
  assert.deepEqual(s0, frozen, "input untouched");
  const s2 = toggleCollapsed(s1, "b");
  assert.deepEqual(s2.collapsed, []);
  assert.equal(s2.epoch, 4);
});

test("AC-B2-UI-4 toggleHidden hides a section (epoch + 1) and shows it again; the last shown section cannot be hidden (null)", async () => {
  const { readSections, toggleHidden } = await load("lib/sections.js");
  const s0 = readSections(undefined, SPEC);
  const s1 = toggleHidden(s0, "a", SPEC);
  assert.deepEqual(s1.hidden, ["a"]);
  assert.equal(s1.epoch, s0.epoch + 1);
  const s2 = toggleHidden(s1, "b", SPEC);
  assert.deepEqual([...s2.hidden].sort(), ["a", "b"]);
  assert.equal(toggleHidden(s2, "c", SPEC), null, "c is the last shown section");
  const back = toggleHidden(s2, "a", SPEC);
  assert.deepEqual(back.hidden, ["b"], "a hidden section shows again");
});

test("AC-B2-UI-4 toggleHidden of the maximized section clears max", async () => {
  const { readSections, toggleMax, toggleHidden } = await load("lib/sections.js");
  const maxed = toggleMax(readSections(undefined, SPEC), "b", SPEC);
  assert.equal(maxed.max, "b");
  const hidden = toggleHidden(maxed, "b", SPEC);
  assert.equal(hidden.max, null);
  assert.ok(hidden.hidden.includes("b"));
});

test("AC-B2-UI-4 toggleMax: on keeps the sizes from before and collapses every other shown section; the second press restores them", async () => {
  const { readSections, toggleMax, toggleCollapsed, applyResize } = await load("lib/sections.js");
  let s = readSections(undefined, SPEC);
  s = applyResize(s, SPEC, [260, 180, 300]);
  s = toggleCollapsed(s, "a");
  const before = { sizes: clone(s.sizes), collapsed: [...s.collapsed] };
  const on = toggleMax(s, "b", SPEC);
  assert.equal(on.max, "b");
  assert.deepEqual([...on.collapsed].sort(), ["a", "c"], "all shown ids but b");
  assert.deepEqual(on.before, before);
  assert.equal(on.epoch, s.epoch + 1);
  const off = toggleMax(on, "b", SPEC);
  assert.equal(off.max, null);
  assert.equal(off.before, null);
  assert.deepEqual(off.sizes, before.sizes, "the sizes from before");
  assert.deepEqual(off.collapsed, before.collapsed);
  assert.equal(off.epoch, on.epoch + 1);
});

test("AC-B2-UI-4 toggleMax does not collapse or list a hidden section", async () => {
  const { readSections, toggleMax } = await load("lib/sections.js");
  const spec = [...SPEC, { id: "d", title: "Delta", size: 100, shown: false }];
  const on = toggleMax(readSections(undefined, spec), "a", spec);
  assert.deepEqual([...on.collapsed].sort(), ["b", "c"]);
});

test("AC-B2-UI-4 applyResize stores the px of each open panel in the order of the drawn panels, clamped to 84, with no epoch change", async () => {
  const { readSections, applyResize, toggleCollapsed } = await load("lib/sections.js");
  const s0 = toggleCollapsed(readSections(undefined, SPEC), "b");
  const s1 = applyResize(s0, SPEC, [310, 28, 400]);
  assert.equal(s1.sizes.a, 310);
  assert.equal(s1.sizes.c, 400);
  assert.equal(s1.sizes.b, s0.sizes.b, "a collapsed panel keeps its open size");
  assert.equal(s1.epoch, s0.epoch);
  const small = applyResize(s0, SPEC, [20, 28, 50]);
  assert.equal(small.sizes.a, 84);
  assert.equal(small.sizes.c, 84);
});

test("AC-B2-UI-4 applyResize: a hidden section is not in the array; the order is the drawn panels", async () => {
  const { readSections, applyResize, toggleHidden } = await load("lib/sections.js");
  const hidden = toggleHidden(readSections(undefined, SPEC), "a", SPEC);
  const s = applyResize(hidden, SPEC, [150, 500]);
  assert.equal(s.sizes.b, 150);
  assert.equal(s.sizes.c, 500);
  assert.equal(s.sizes.a, 200, "the hidden section keeps its size");
});

test("AC-B2-UI-4 applyResize: a wrong-length or non-finite array changes nothing", async () => {
  const { readSections, applyResize } = await load("lib/sections.js");
  const s = readSections(undefined, SPEC);
  const frozen = clone(s);
  for (const sizes of [[1, 2], [1, 2, 3, 4], [100, Number.NaN, 300], [100, Infinity, 300], null, undefined, "x", [100, "200", 300]]) {
    assert.deepEqual(applyResize(s, SPEC, sizes), frozen, JSON.stringify(sizes));
  }
});

test("AC-B2-UI-4 panelsOf: the drawn panels in spec order; hidden left out; collapsed 28 / 28 / 28; open min 84; the last open panel has no size", async () => {
  const { readSections, panelsOf, toggleCollapsed, toggleHidden } = await load("lib/sections.js");
  const rows = panelsOf(readSections(undefined, SPEC), SPEC);
  assert.deepEqual(rows.map((r) => r.id), ["a", "b", "c"]);
  assert.deepEqual(rows.map((r) => r.title), ["Alpha", "Beta", "Gamma"]);
  assert.deepEqual(rows.map((r) => r.size), [200, 220, null]);
  assert.ok(rows.every((r) => r.min === 84 && r.collapsed === false));

  const folded = panelsOf(toggleCollapsed(readSections(undefined, SPEC), "b"), SPEC);
  const b = folded.find((r) => r.id === "b");
  assert.deepEqual([b.collapsed, b.size, b.min, b.max], [true, 28, 28, 28]);

  const noA = panelsOf(toggleHidden(readSections(undefined, SPEC), "a", SPEC), SPEC);
  assert.deepEqual(noA.map((r) => r.id), ["b", "c"]);
  assert.equal(noA.at(-1).size, null);
});

test("AC-B2-UI-4 panelsOf: when the last panel is collapsed the last open one takes the rest", async () => {
  const { readSections, panelsOf, toggleCollapsed } = await load("lib/sections.js");
  const rows = panelsOf(toggleCollapsed(readSections(undefined, SPEC), "c"), SPEC);
  assert.equal(rows.find((r) => r.id === "b").size, null);
  assert.equal(rows.find((r) => r.id === "c").size, 28);
  assert.equal(rows.find((r) => r.id === "a").size, 200);
});

test("AC-B2-UI-4 groupId is \"<module>-stack-<epoch>\": a press that moves sizes changes it, a drag does not", async () => {
  const { readSections, groupId, toggleCollapsed, applyResize } = await load("lib/sections.js");
  const s = readSections(undefined, SPEC);
  assert.equal(groupId("vault", s), "vault-stack-0");
  assert.equal(groupId("vault", toggleCollapsed(s, "a")), "vault-stack-1");
  assert.equal(groupId("vault", applyResize(s, SPEC, [250, 250, 250])), "vault-stack-0");
});

test("AC-B2-UI-4 sections.js is pure: it imports nothing", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("lib/sections.js", root), "utf8");
  assert.doesNotMatch(src, /^\s*import\b/m, "no import: Node tests read it without gpui or herdr");
});

// ---- the elements ----
async function kit() {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const k = await b2kit();
  const ui = await load("lib/ui.js");
  const sections = await load("lib/sections.js");
  return { ...k, ui, ...sections };
}
const body = (k, id) => k.el("div", `body-${id}`).id(`body-${id}`);

test("AC-B2-UI-4 sectionHeader: 28 px, the title as an overline in muted 12, a chevron-down when open and chevron-right when collapsed", async () => {
  const { ui, t, has, texts, walk, svgPaths } = await kit();
  const open = ui.sectionHeader(t, { id: "notes", title: "Notes", collapsed: false, collapsible: true, buttons: [] });
  assert.equal(open.nodeId, "notes");
  assert.ok(has(open, "h", 28), "28 px");
  assert.ok(texts(open).includes("Notes") || walk(open).some((n) => n.kids.includes("Notes")), "the title");
  assert.ok(svgPaths(open).some((p) => /chevron-down/.test(p)), "chevron-down");
  const shut = ui.sectionHeader(t, { id: "notes", title: "Notes", collapsed: true, collapsible: true, buttons: [] });
  assert.ok(svgPaths(shut).some((p) => /chevron-right/.test(p)), "chevron-right");
  const chevron = walk(open).find((n) => n.kind === "svg" && /chevron/.test(n.arg));
  assert.ok(has(chevron, "size", 12), "chevron 12");
  const title = walk(open).find((n) => n.kids.includes("Notes"));
  assert.ok(has(title, "text_size", 12) && has(title, "text_color", "c:muted"), "overline 12 muted");
});

test("AC-B2-UI-4 sectionHeader: the icon buttons sit at the right of the header", async () => {
  const { ui, t, walk } = await kit();
  const sort = ui.Button("sort", t, { icon: "mods/sh-vault/sort.svg", variant: "ghost", size: "sm", tip: "Sort", onClick() {} });
  const header = ui.sectionHeader(t, { id: "notes", title: "Notes", collapsed: false, collapsible: true, buttons: [sort] });
  const ids = walk(header).filter((n) => n.nodeId).map((n) => n.nodeId);
  assert.ok(ids.indexOf("sort") > ids.indexOf("notes"), "the button is inside the header, after the header itself");
});

test("AC-B2-UI-4 sectionHeader: a click toggles; a double click (click_count 2) maximizes", async () => {
  const { ui, t, cx } = await kit();
  const calls = [];
  const h = ui.sectionHeader(t, { id: "notes", title: "Notes", collapsed: false, collapsible: true, buttons: [], onToggle: () => calls.push("toggle"), onMax: () => calls.push("max") });
  h.onClick({ click_count: 1 }, cx());
  assert.deepEqual(calls, ["toggle"]);
  h.onClick({ click_count: 2 }, cx());
  assert.ok(calls.includes("max"), "the double click maximizes");
  assert.equal(calls.filter((c) => c === "max").length, 1);
});

test("AC-B2-UI-4 sectionStack: one v_resizable with the group id, one panel per drawn section, sizes and ranges from panelsOf", async () => {
  const k = await kit();
  const { ui, t, groups, panels, has, callsOf, readSections, panelsOf, groupId, toggleCollapsed } = k;
  const state = toggleCollapsed(readSections(undefined, SPEC), "b");
  const bodies = { a: body(k, "a"), b: body(k, "b"), c: body(k, "c") };
  const stack = ui.sectionStack(t, { module: "vault", state, spec: SPEC, bodies, headers: {}, onResize() {} });
  const [group] = groups(stack);
  assert.ok(group, "a v_resizable group is drawn");
  assert.equal(group.arg, groupId("vault", state));
  const rows = panelsOf(state, SPEC);
  const ps = panels(group);
  assert.equal(ps.length, rows.length);
  ps.forEach((p, i) => {
    const row = rows[i];
    if (row.size == null) assert.equal(callsOf(p, "size").filter(([n]) => typeof n === "number").length, 0, `${row.id} has no size`);
    else assert.ok(has(p, "size", row.size), `${row.id} size ${row.size}`);
    assert.ok(callsOf(p, "size_range").some(([lo]) => lo === row.min), `${row.id} min ${row.min}`);
  });
  const collapsed = ps[1];
  assert.ok(has(collapsed, "size_range", 28, 28), "a collapsed panel is 28 to 28");
});

test("AC-B2-UI-4 sectionStack: an open panel holds its header and its body; a collapsed panel holds the header only", async () => {
  const k = await kit();
  const { ui, t, groups, panels, walk, readSections, toggleCollapsed } = k;
  const state = toggleCollapsed(readSections(undefined, SPEC), "b");
  const bodies = { a: body(k, "a"), b: body(k, "b"), c: body(k, "c") };
  const stack = ui.sectionStack(t, { module: "vault", state, spec: SPEC, bodies, headers: {}, onResize() {} });
  const [pa, pb, pc] = panels(groups(stack)[0]);
  const ids = (p) => walk(p).map((n) => n.nodeId).filter(Boolean);
  assert.ok(ids(pa).includes("a") && ids(pa).includes("body-a"), "open: header a and body a");
  assert.ok(ids(pb).includes("b") && !ids(pb).includes("body-b"), "collapsed: header b, no body");
  assert.ok(ids(pc).includes("c") && ids(pc).includes("body-c"));
});

test("AC-B2-UI-4 sectionStack: a hidden section is not drawn at all", async () => {
  const k = await kit();
  const { ui, t, groups, panels, walk, readSections, toggleHidden } = k;
  const state = toggleHidden(readSections(undefined, SPEC), "a", SPEC);
  const bodies = { a: body(k, "a"), b: body(k, "b"), c: body(k, "c") };
  const stack = ui.sectionStack(t, { module: "vault", state, spec: SPEC, bodies, headers: {}, onResize() {} });
  assert.equal(panels(groups(stack)[0]).length, 2);
  assert.equal(walk(stack).some((n) => n.nodeId === "a" || n.nodeId === "body-a"), false);
});

test("AC-B2-UI-4 sectionStack: the end of a drag reaches onResize once with the sizes and the cx", async () => {
  const k = await kit();
  const { ui, t, groups, dragEnd, readSections, cx } = k;
  const got = [];
  const bodies = { a: body(k, "a"), b: body(k, "b"), c: body(k, "c") };
  const stack = ui.sectionStack(t, { module: "vault", state: readSections(undefined, SPEC), spec: SPEC, bodies, headers: {}, onResize: (sizes, c) => got.push([sizes, c]) });
  const c = cx();
  dragEnd(groups(stack)[0], [260, 180, 300], c);
  assert.equal(got.length, 1);
  assert.deepEqual(got[0][0], [260, 180, 300]);
  assert.equal(got[0][1], c);
});

test("AC-B2-UI-4 sectionStack: the header props of a section reach its header (toggle and maximize)", async () => {
  const k = await kit();
  const { ui, t, walk, readSections, cx } = k;
  const calls = [];
  const bodies = { a: body(k, "a"), b: body(k, "b"), c: body(k, "c") };
  const headers = { b: { collapsible: true, onToggle: () => calls.push("toggle-b"), onMax: () => calls.push("max-b") } };
  const stack = ui.sectionStack(t, { module: "vault", state: readSections(undefined, SPEC), spec: SPEC, bodies, headers, onResize() {} });
  const h = walk(stack).find((n) => n.nodeId === "b" && n.onClick);
  assert.ok(h, "the header of b is pressable");
  h.onClick({ click_count: 1 }, cx());
  h.onClick({ click_count: 2 }, cx());
  assert.deepEqual(calls, ["toggle-b", "max-b"]);
});

test("AC-B2-UI-4 the fake group rule: a resizable_panel outside a v_resizable throws (so a stack that forgets the group fails here too)", async () => {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const { el } = await b2kit();
  assert.throws(() => el("div").child(el("resizable_panel")), /outside a v_resizable group/);
  assert.doesNotThrow(() => el("v_resizable", "g").child(el("resizable_panel")));
});

test("AC-B2-CHG-1 panelsOf: no open panel is smaller than 84 px, whatever size was stored", async () => {
  const { readSections, panelsOf } = await load("lib/sections.js");
  const rows = panelsOf(readSections({ v: 1, sizes: { a: 10, b: 30 }, collapsed: [], hidden: [], epoch: 0 }, SPEC), SPEC);
  for (const r of rows) if (r.size != null) assert.ok(r.size >= 84, `${r.id} ${r.size}`);
  assert.ok(rows.every((r) => r.min === 84));
});

test("R43 a double click on a header (click_count 1, then 2) ends maximized with `before` from before the first click, and Restore returns the section open", async () => {
  const k = await kit();
  const { ui, t, walk, readSections, toggleCollapsed, toggleMax, cx } = k;
  let state = readSections(undefined, SPEC);
  const start = JSON.parse(JSON.stringify(state));
  const bodies = () => ({ a: body(k, "a"), b: body(k, "b"), c: body(k, "c") });
  const headers = { b: { collapsible: true, onToggle: () => { state = toggleCollapsed(state, "b"); }, onMax: () => { state = toggleMax(state, "b", SPEC); } } };
  const header = () => walk(ui.sectionStack(t, { module: "vault", state, spec: SPEC, bodies: bodies(), headers, onResize() {} })).find((n) => n.nodeId === "b" && n.onClick);
  header().onClick({ click_count: 1 }, cx());
  header().onClick({ click_count: 2 }, cx());
  assert.equal(state.max, "b", "the double click maximizes");
  assert.equal(state.collapsed.includes("b"), false, "b is not collapsed while maximized");
  assert.equal(state.before.collapsed.includes("b"), false, "`before` holds the state from before the first click (b open)");
  assert.deepEqual(state.before.sizes, start.sizes);
  state = toggleMax(state, "b", SPEC);
  assert.equal(state.max, null);
  assert.equal(state.collapsed.includes("b"), false, "Restore returns the section open");
  assert.deepEqual(state.collapsed, start.collapsed);
});
