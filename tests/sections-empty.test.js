// A section with nothing in it is drawn folded to its header, and opens as it was when something comes. The stored record never knows.
import "./support/mod-stubs.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { walk, element } from "./support/mod-stubs.js";

const { applyResize, endEmptyMax, foldEmpty, groupId, panelsOf, readSections, toggleCollapsed, toggleMax } = await import("../lib/sections.js");
const base = globalThis.__herdsidianStubs["gpui-base"];
base.v_resizable = (id) => element("stack", id);
base.resizable_panel = () => element("panel");
const { sectionStack } = await import("../mods/sh-git/ui.js");

const SPEC = [{ id: "a", title: "A", size: 200, shown: true }, { id: "b", title: "B", size: 150, shown: true }, { id: "c", title: "C", size: null, shown: true }];
const stored = readSections(undefined, SPEC);
const open = (state) => panelsOf(state, SPEC).filter((p) => !p.collapsed).map((p) => p.id);

test("nothing empty: the same record", () => {
  assert.equal(foldEmpty(stored, []), stored);
});

test("an empty section is folded, the last open one takes the rest, and the record is not changed", () => {
  const was = JSON.stringify(stored), drawn = foldEmpty(stored, ["c"]);
  assert.deepEqual(open(drawn), ["a", "b"]);
  assert.equal(panelsOf(drawn, SPEC)[1].size, null);
  assert.equal(panelsOf(drawn, SPEC)[2].size, 28);
  assert.equal(JSON.stringify(stored), was);
  assert.deepEqual(open(stored), ["a", "b", "c"], "something came: as it was");
});

test("the group id changes with what is folded, so the sizes apply again; not when the section was folded by the person", () => {
  const ids = [stored, foldEmpty(stored, ["a"]), foldEmpty(stored, ["b"]), foldEmpty(stored, ["a", "b"])].map((s) => groupId("git", s));
  assert.equal(new Set(ids).size, 4);
  const closed = { ...stored, collapsed: ["b"] };
  assert.equal(groupId("git", foldEmpty(closed, ["b"])), groupId("git", closed));
});

test("a maximized section that is empty gives the others back; a maximize of another one stays", () => {
  const max = toggleMax({ ...stored, collapsed: ["b"] }, "c", SPEC);
  assert.deepEqual(open(max), ["c"]);
  assert.deepEqual(open(foldEmpty(max, ["c"])), ["a"], "b was closed before");
  assert.deepEqual(open(foldEmpty(max, ["a"])), ["c"]);
});

test("a drag keeps the size of a folded section", () => {
  assert.deepEqual(applyResize(stored, SPEC, [300, 28, 400], ["b"]).sizes, { a: 300, b: 150, c: 400 });
  assert.deepEqual(applyResize(stored, SPEC, [300, 100, 400]).sizes, { a: 300, b: 100, c: 400 });
});

test("the header of an empty section does nothing on a press; the others do", () => {
  const pressed = [];
  const header = (id) => ({ onToggle: () => pressed.push(`toggle ${id}`), onMax: () => pressed.push(`max ${id}`) });
  const t = new Proxy({}, { get: () => "#808080" });
  const tree = sectionStack(t, { module: "git", state: foldEmpty(stored, ["b"]), spec: SPEC, headers: { a: header("a"), b: header("b"), c: header("c") } });
  const press = (id, count) => walk(tree).find((n) => n.nodeId === id).onClick({ click_count: count }, {});
  press("b", 1);
  press("b", 2);
  assert.deepEqual(pressed, []);
  press("a", 1);
  press("a", 2);
  assert.deepEqual(pressed, ["toggle a", "max a"]);
});

test("a press while the maximized section is empty counts for what is drawn: one press folds one section", () => {
  const max = toggleMax({ ...stored, collapsed: ["c"] }, "b", SPEC), empty = ["b"];
  assert.deepEqual(open(foldEmpty(max, empty)), ["a"]);
  const next = toggleCollapsed(endEmptyMax(max, empty), "a");
  assert.deepEqual(open(foldEmpty(next, empty)), []);
  assert.deepEqual(next.collapsed, ["c", "a"]);
  assert.equal(next.max, null);
  assert.deepEqual(applyResize(endEmptyMax(max, empty), SPEC, [321, 28, 28], empty).sizes.a, 321);
  assert.equal(endEmptyMax(max, ["a"]), max, "another one is empty: the maximize stays");
});
