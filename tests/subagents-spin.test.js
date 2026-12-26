// Nothing moves by itself while agents work, unless the option "Animations" is on (motion.test.js): one endless native animation makes Herdr draw the whole window about 30 times a second.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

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

test("the pulse of a Working subagent stays still, quiet or not", () => {
  assert.deepEqual(spins({}), { icon: ICONS.working, turns: [] });
  assert.deepEqual(spins({ quiet: true }), { icon: ICONS.working, turns: [] });
});

test("finished, stopped and interrupted shapes stay still", () => {
  for (const state of ["finished", "stopped", "interrupted"]) assert.deepEqual(spins({ state }).turns, [], state);
});

// The bar of a page that loads in Browser may pulse: it ends when the page is there.
// The others are behind the option: the turn of motion.js, and the light of the pane.
test("no mod has an endless animation, but for the loading bar of Browser and what the option turns on", () => {
  const mods = new URL("../mods/", import.meta.url), found = [];
  const folders = readdirSync(mods, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  for (const mod of folders) for (const name of readdirSync(new URL(`${mod}/`, mods))) {
    if (!name.endsWith(".js")) continue;
    const text = readFileSync(new URL(`${mod}/${name}`, mods), "utf8");
    for (const [call] of text.matchAll(/\.(spin|loop|frames)\(/g)) found.push(`${mod}/${name} ${call}`);
  }
  const turns = ["pane", "side", "subagents", "tabs"].map((mod) => `sh-${mod}/motion.js .spin(`);
  assert.deepEqual(found.sort(), ["sh-browser/browser-bar-view.js .loop(", "sh-pane/main.js .loop(", ...turns].sort());
});
