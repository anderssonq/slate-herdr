// The arc of a Working subagent turns, as in the sidebar; a quiet one and the finished shapes stay still.
import { test } from "node:test";
import assert from "node:assert/strict";

const stubs = await import("./support/mod-stubs.js");
// Draws every row of the list, so the test can read them.
globalThis.__herdsidianStubs["gpui-base"].v_virtual_list = (_id, count, _size, _key, rows) => stubs.element("list").children(rows({ start: 0, end: count }));
const { ICONS, listRows, listView } = await import("../mods/sh-subagents/subagents-list-view.js");

const T = new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : "#101010") });
const spins = (row) => {
  const rows = listRows([{ id: "a1", state: "working", description: "Job", ...row }], {}, 1000);
  const icon = stubs.walk(listView(T, { id: "sub", rows, handle: {}, onItem() {} })).find((n) => n.kind === "svg");
  return { icon: icon.arg, turns: icon.calls.filter(([name]) => name === "spin").map(([, args]) => args) };
};

test("the arc of a Working subagent turns once every 900 ms", () => {
  assert.deepEqual(spins({}), { icon: ICONS.working, turns: [[900]] });
});

test("a quiet Working subagent stays still", () => {
  assert.deepEqual(spins({ quiet: true }), { icon: ICONS.working, turns: [] });
});

test("finished, stopped and interrupted shapes stay still", () => {
  for (const state of ["finished", "stopped", "interrupted"]) assert.deepEqual(spins({ state }).turns, [], state);
});
