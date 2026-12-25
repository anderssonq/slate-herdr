// AC-RAIL-4: keys.json holds the layout:slate-herdr section (plan 2.5), and each key gives the same route as the click.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
function keys() {
  let text;
  try { text = readFileSync(new URL("keys.json", root), "utf8"); } catch (e) { throw new Error(`cannot read keys.json: ${e.message}`); }
  return JSON.parse(text);
}

const BINDINGS = {
  "cmd-shift-e": "sh-rail.files",
  "cmd-shift-f": "sh-rail.search",
  "cmd-shift-g": "sh-rail.changes",
  "cmd-shift-h": "sh-rail.git",
  "cmd-shift-o": "sh-rail.vault",
  "cmd-shift-m": "sh-rail.full",
  "cmd-shift-b": "sh-tabs.equal", // the panes of the tab get the same size
  "cmd-shift-u": "sh-usage.open", // usage plan Q1 and A7b: the Usage dialog
  "cmd-shift-p": "mod.open:sh-palette", // the palette with spaces and agents, over app.palette in this layout only
};
const MODULES = ["files", "search", "changes", "git", "vault"];

test("AC-RAIL-4 keys.json has the layout:slate-herdr section with the six rail chords, the panes chord, the Usage chord and the palette chord", () => {
  assert.deepEqual(keys()["layout:slate-herdr"], BINDINGS);
});

test("AC-RAIL-4 the repo keys.json holds exactly four sections: layout:slate-herdr, mod:sh-files, mod:sh-search and mod:sh-vault (the install merges them, other sections stay)", () => {
  assert.deepEqual(Object.keys(keys()).sort(), ["layout:slate-herdr", "mod:sh-files", "mod:sh-search", "mod:sh-vault"]);
});

test("R64 AC-C-GATE-1 the mod:sh-search section binds only tab to sh-search.expand (Enter, cmd-enter, arrows and Esc reach the card's on_key_down and are not bound)", () => {
  assert.deepEqual(keys()["mod:sh-search"], { tab: "sh-search.expand" });
});

test("R32 the mod:sh-files section binds only cmd-s to sh-files.save", () => {
  assert.deepEqual(keys()["mod:sh-files"], { "cmd-s": "sh-files.save" });
});

test("R21 the mod:sh-vault section binds cmd-enter send, cmd-s save, cmd-e mode, all as sh-vault.<cmd>", () => {
  const section = keys()["mod:sh-vault"];
  assert.deepEqual(section, { "cmd-enter": "sh-vault.send", "cmd-s": "sh-vault.save", "cmd-e": "sh-vault.mode" });
  for (const action of Object.values(section)) assert.match(action, /^sh-vault\.[a-z]+$/);
});

test("AC-RAIL-4 every action names the rail mod and a command it handles; the three exceptions are the panes chord, the Usage chord (usage plan A7b) and the palette chord", () => {
  for (const [chord, action] of Object.entries(keys()["layout:slate-herdr"])) {
    if (chord === "cmd-shift-u") { assert.equal(action, "sh-usage.open"); continue; }
    if (chord === "cmd-shift-b") { assert.equal(action, "sh-tabs.equal"); continue; }
    if (chord === "cmd-shift-p") { assert.equal(action, "mod.open:sh-palette"); continue; }
    assert.match(action, /^sh-rail\.(files|search|changes|git|vault|full|toggle)$/);
  }
});

test("AC-RAIL-4 no chord is bound twice and each one is shift+cmd", () => {
  const chords = Object.keys(keys()["layout:slate-herdr"]);
  assert.equal(new Set(chords).size, chords.length);
  for (const c of chords) assert.match(c, /^cmd-shift-[a-z]$/);
});

async function press(command, layout) {
  const stubs = await load("tests/support/mod-stubs.js");
  globalThis.__herdsidianStubs.herdr.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
  const { default: Rail } = await load("mods/sh-rail/main.js");
  stubs.state.layout = layout;
  stubs.state.commands = command ? [command] : [];
  stubs.state.runs = [];
  stubs.state.shared = {};
  const view = new Rail(), cx = stubs.fakeCx();
  view.init({}, cx);
  await stubs.settle();
  const out = view.render(cx);
  const buttons = stubs.walk(out).filter((n) => /^rail-/.test(n.nodeId ?? ""));
  return { runs: stubs.state.runs, buttons, out, cx, stubs };
}

const tree = ({ hidden, active }) => ({
  id: "root", type: "row",
  children: [
    { id: "sidebar", type: "column", children: [] },
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden, size: { px: 348 }, children: [
      { id: "side-body", type: "stack", active, children: MODULES.map((id) => ({ id, type: "block" })) },
      { id: "side-gutter", type: "row", children: [] },
    ] },
    { id: "rail", type: "block" },
  ],
});

test("AC-RAIL-4 each module key gives the same commands as the click, in all three panel states", async () => {
  for (const state of [{ hidden: true, active: "files" }, { hidden: false, active: "files" }, { hidden: false, active: "vault" }]) {
    for (const [i, m] of MODULES.entries()) {
      const byKey = await press(m, tree(state));
      const byClick = await press(null, tree(state));
      // R47: a module button has no on_click; the press is on the button, the release on the rail root (window mouse up).
      const fn = (node, name) => node.calls.find(([n]) => n === name)?.[1].find((x) => typeof x === "function");
      const pos = { x: 24, y: 100 + i * 44 };
      fn(byClick.buttons[i], "on_mouse_down")?.({ position: pos, button: "left", click_count: 1, pressed_button: "left" }, byClick.cx);
      fn(byClick.out, "on_window_mouse_up")?.({ position: pos, button: "left", click_count: 1 }, byClick.cx);
      assert.ok(byKey.runs.length > 0, `${m} key runs something (${JSON.stringify(state)})`);
      assert.deepEqual(byKey.runs, byClick.stubs.state.runs, `${m} ${JSON.stringify(state)}`);
    }
  }
});

test("AC-RAIL-4 a key for the module that is shown hides the panel; for a hidden panel it selects then shows", async () => {
  assert.deepEqual((await press("git", tree({ hidden: false, active: "git" }))).runs, [["layout.hide", { id: "side-panel" }]]);
  assert.deepEqual((await press("git", tree({ hidden: true, active: "files" }))).runs, [["layout.select", { stack: "side-body", child: "git" }], ["layout.show", { id: "side-panel" }]]);
});

test("the rail gives its buttons the same padding on the left and right", async () => {
  const { out } = await press(null, tree({ hidden: false, active: "files" }));
  const { RAIL_GEOMETRY: g } = await load("lib/rail-order.js");
  const horizontal = (g.width - g.button) / 2;
  assert.ok(out.calls.some(([name, args]) => name === "px" && args[0] === horizontal));
  assert.ok(!out.calls.some(([name]) => name === "pr"));
});
