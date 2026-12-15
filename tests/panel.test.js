// lib/panel.js (plan 2.4): panelState, routeToggle (AC-RAIL-8), routeFull (AC-MOD-4). AC-RAIL-2 is in
// critical-panel-route.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const MODULES = ["files", "search", "changes", "git", "vault"];
const HIDE = ["layout.hide", { id: "side-panel" }];

// Assumption: the full-width state is read from the tree: `work` is hidden while the panel is full.
const tree = ({ hidden = false, active = "files", full = false, px = 348 } = {}) => ({
  id: "root", type: "row",
  children: [
    { id: "sidebar", type: "column", children: [] },
    { id: "work", type: "column", hidden: full, children: [] },
    { id: "side-panel", type: "row", hidden, size: { px }, children: [
      { id: "side-body", type: "stack", active, children: MODULES.map((id) => ({ id, type: "block" })) },
      { id: "side-gutter", type: "row", children: [] },
    ] },
    { id: "rail", type: "block" },
  ],
});

test("AC-RAIL-8 panelState reads hidden, active and the module ids from the tree", async () => {
  const { panelState } = await load("lib/panel.js");
  const shown = panelState(tree({ hidden: false, active: "changes" }));
  assert.equal(shown.hidden, false);
  assert.equal(shown.active, "changes");
  assert.deepEqual(shown.modules, MODULES);
  const hidden = panelState(tree({ hidden: true, active: "vault" }));
  assert.equal(hidden.hidden, true);
  assert.equal(hidden.active, "vault");
});

test("AC-RAIL-8 a node without a hidden field counts as shown", async () => {
  const { panelState } = await load("lib/panel.js");
  const t = tree();
  delete t.children[2].hidden;
  assert.equal(panelState(t).hidden, false);
});

test("AC-MOD-4 panelState.full is true only while work is hidden", async () => {
  const { panelState } = await load("lib/panel.js");
  assert.equal(panelState(tree({ full: false })).full, false);
  assert.equal(panelState(tree({ full: true })).full, true);
});

test("AC-RAIL-8 routeToggle (not full): one layout.toggle on side-panel, hidden or shown, no select", async () => {
  const { panelState, routeToggle } = await load("lib/panel.js");
  for (const hidden of [true, false]) {
    for (const active of MODULES) {
      const cmds = routeToggle(panelState(tree({ hidden, active })), null);
      assert.deepEqual(cmds, [["layout.toggle", { id: "side-panel" }]], `hidden=${hidden} active=${active}`);
      assert.equal(cmds.some(([name]) => name === "layout.select"), false);
    }
  }
});

test("AC-RAIL-8 routeToggle while full: leave full width first (routeFull off commands), then hide", async () => {
  const { panelState, routeToggle, routeFull } = await load("lib/panel.js");
  const state = panelState(tree({ full: true, px: 900 }));
  const record = { px: 420 };
  const off = routeFull(state, record).commands;
  assert.deepEqual(routeToggle(state, record), [...off, HIDE]);
  assert.deepEqual(routeToggle(state, record), [["layout.show", { id: "work" }], ["layout.resize", { id: "side-panel", px: 420 }], HIDE]);
});

test("AC-RAIL-8 routeToggle never changes the module and never uses layout.set", async () => {
  const { panelState, routeToggle } = await load("lib/panel.js");
  for (const full of [true, false]) {
    const cmds = routeToggle(panelState(tree({ full })), { px: 400 });
    for (const [name] of cmds) assert.notEqual(name, "layout.set");
    assert.equal(cmds.some(([name]) => name === "layout.select"), false);
  }
});

test("AC-MOD-4 routeFull on: panel takes all the weight, work is hidden, the current px is recorded", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  const out = routeFull(panelState(tree({ px: 348 })), null);
  assert.deepEqual(out.commands, [["layout.resize", { id: "side-panel", weight: 1 }], ["layout.hide", { id: "work" }]]);
  assert.deepEqual(out.record, { px: 348 });
});

test("AC-MOD-4 routeFull on records the size the panel has now", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  assert.deepEqual(routeFull(panelState(tree({ px: 512 })), null).record, { px: 512 });
});

test("AC-MOD-4 routeFull off: work comes back, the panel returns to the recorded px, the record is cleared", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  const out = routeFull(panelState(tree({ full: true, px: 900 })), { px: 420 });
  assert.deepEqual(out.commands, [["layout.show", { id: "work" }], ["layout.resize", { id: "side-panel", px: 420 }]]);
  assert.equal(out.record, null);
});

test("AC-MOD-4 routeFull off after a restart: the record alone (a saved number) restores the size", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  // After a restart the tree still says full (clicks are saved) and the stored record is the only memory of the size.
  const out = routeFull(panelState(tree({ full: true, px: 900 })), { px: 360 });
  assert.deepEqual(out.commands[1], ["layout.resize", { id: "side-panel", px: 360 }]);
});

test("AC-MOD-4 routeFull off without a usable record falls back to 348 px", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  for (const record of [{}, { px: undefined }]) {
    const out = routeFull(panelState(tree({ full: true })), record);
    assert.deepEqual(out.commands[1], ["layout.resize", { id: "side-panel", px: 348 }]);
    assert.equal(out.record, null);
  }
});

test("AC-MOD-4 routeFull twice returns to the start (on, then off)", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  const on = routeFull(panelState(tree({ px: 380 })), null);
  const off = routeFull(panelState(tree({ full: true, px: 900 })), on.record);
  assert.deepEqual(off.commands[1], ["layout.resize", { id: "side-panel", px: 380 }]);
});

test("AC-MOD-4 routeFull uses only layout.show, layout.hide and layout.resize", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  const names = new Set();
  for (const full of [true, false]) {
    for (const [name] of routeFull(panelState(tree({ full })), full ? { px: 400 } : null).commands) names.add(name);
  }
  assert.deepEqual([...names].sort(), ["layout.hide", "layout.resize", "layout.show"]);
});

// ---- Opus review of Wave A ----

const FULL_ID = ["layout.show", { id: "side-panel" }];
const apply = (treeIn, commands) => {
  const next = JSON.parse(JSON.stringify(treeIn));
  const find = (n, id) => (n.id === id ? n : (n.children ?? []).map((c) => find(c, id)).find(Boolean));
  for (const [name, args] of commands) {
    if (name === "layout.select") find(next, args.stack).active = args.child;
    else if (name === "layout.show") find(next, args.id).hidden = false;
    else if (name === "layout.hide") find(next, args.id).hidden = true;
    else if (name === "layout.resize") find(next, args.id).size = args.px ? { px: args.px } : { weight: args.weight };
  }
  return next;
};

test("AC-MOD-4 routeFull with the panel hidden also shows side-panel, widens it and hides work", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  const out = routeFull(panelState(tree({ hidden: true, px: 348 })), null);
  assert.ok(out.commands.some((c) => JSON.stringify(c) === JSON.stringify(FULL_ID)), "layout.show side-panel is in the commands");
  assert.ok(out.commands.some((c) => JSON.stringify(c) === JSON.stringify(["layout.resize", { id: "side-panel", weight: 1 }])));
  assert.ok(out.commands.some((c) => JSON.stringify(c) === JSON.stringify(["layout.hide", { id: "work" }])));
  assert.deepEqual(out.record, { px: 348 });
});

test("AC-MOD-4 routeFull with the panel hidden never leaves work and side-panel both hidden (applied to a tree)", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  const start = tree({ hidden: true });
  const after = apply(start, routeFull(panelState(start), null).commands);
  const s = panelState(after);
  assert.equal(s.hidden, false, "panel shown");
  assert.equal(s.full, true, "work hidden");
});

test("AC-MOD-4 routeFull with the panel shown keeps the old commands (no layout.show needed)", async () => {
  const { panelState, routeFull } = await load("lib/panel.js");
  assert.deepEqual(routeFull(panelState(tree({ hidden: false, px: 348 })), null).commands, [["layout.resize", { id: "side-panel", weight: 1 }], ["layout.hide", { id: "work" }]]);
});

test("AC-RAIL-2 contract: routeModule(state, want, record) in full mode, request for the ACTIVE module, gives the toggle commands (leave full, restore, hide)", async () => {
  const { panelState, routeModule, toggleCommands } = await load("lib/panel.js");
  const state = panelState(tree({ full: true, active: "git", px: 900 }));
  const record = { px: 400 };
  const cmds = routeModule(state, "git", record);
  assert.deepEqual(cmds, toggleCommands(state, record).commands);
  assert.deepEqual(cmds, [["layout.show", { id: "work" }], ["layout.resize", { id: "side-panel", px: 400 }], ["layout.hide", { id: "side-panel" }]]);
});

test("AC-RAIL-2 routeModule in full mode on the active module never leaves work and side-panel both hidden", async () => {
  const { panelState, routeModule } = await load("lib/panel.js");
  const start = tree({ full: true, active: "files", px: 900 });
  const after = panelState(apply(start, routeModule(panelState(start), "files", { px: 400 })));
  assert.equal(after.full, false, "work is shown again");
});

test("AC-RAIL-2 contract: moduleCommands(state, want, record) -> { commands, clearFull }; the active module in full mode clears the full record", async () => {
  const { panelState, moduleCommands } = await load("lib/panel.js");
  const state = panelState(tree({ full: true, active: "git", px: 900 }));
  const out = moduleCommands(state, "git", { px: 400 });
  assert.equal(out.clearFull, true);
  assert.equal(out.commands.some(([n]) => n === "layout.show"), true);
});

test("AC-RAIL-2 routeModule in full mode, request for ANOTHER module: select only, the record stays", async () => {
  const { panelState, routeModule, moduleCommands } = await load("lib/panel.js");
  const state = panelState(tree({ full: true, active: "git", px: 900 }));
  assert.deepEqual(routeModule(state, "files", { px: 400 }), [["layout.select", { stack: "side-body", child: "files" }]]);
  assert.equal(moduleCommands(state, "files", { px: 400 }).clearFull, false);
});

test("AC-RAIL-2 moduleCommands outside full mode: same commands as routeModule, clearFull false", async () => {
  const { panelState, routeModule, moduleCommands } = await load("lib/panel.js");
  for (const hidden of [true, false]) {
    const state = panelState(tree({ hidden, active: "git" }));
    for (const m of ["git", "files"]) {
      const out = moduleCommands(state, m, null);
      assert.deepEqual(out.commands, routeModule(state, m));
      assert.equal(out.clearFull, false);
    }
  }
});

test("AC-MOD-4 lib/panel.js exports FULL_KEY = slate-herdr.full", async () => {
  const { FULL_KEY } = await load("lib/panel.js");
  assert.equal(FULL_KEY, "slate-herdr.full");
});

test("AC-RAIL-8 toggleCommands(state, record) -> { commands, clearFull }: plain toggle when not full, record kept", async () => {
  const { panelState, toggleCommands } = await load("lib/panel.js");
  for (const hidden of [true, false]) {
    assert.deepEqual(toggleCommands(panelState(tree({ hidden })), null), { commands: [["layout.toggle", { id: "side-panel" }]], clearFull: false });
  }
});

test("AC-RAIL-8 toggleCommands while full: the routeToggle commands and clearFull true", async () => {
  const { panelState, toggleCommands, routeToggle } = await load("lib/panel.js");
  const state = panelState(tree({ full: true, px: 900 }));
  const out = toggleCommands(state, { px: 420 });
  assert.deepEqual(out.commands, routeToggle(state, { px: 420 }));
  assert.equal(out.clearFull, true);
});

test("AC-MOD-4 sh-rail and sh-tabs main.js do not define their own full key string; they import FULL_KEY and toggleCommands", async () => {
  const { readFileSync } = await import("node:fs");
  for (const mod of ["sh-rail", "sh-tabs"]) {
    let src;
    try { src = readFileSync(new URL(`mods/${mod}/main.js`, root), "utf8"); } catch (e) { throw new Error(`cannot read mods/${mod}/main.js: ${e.message}`); }
    assert.doesNotMatch(src, /slate-herdr\.full/, `${mod} has the key as a literal`);
    assert.doesNotMatch(src, /(const|let|var)\s+FULL_KEY\b/, `${mod} defines FULL_KEY`);
    assert.match(src, /import\s*\{[^}]*\bFULL_KEY\b[^}]*\}\s*from\s*"\.\/panel\.js"/, `${mod} imports FULL_KEY`);
    assert.match(src, /import\s*\{[^}]*\btoggleCommands\b[^}]*\}\s*from\s*"\.\/panel\.js"/, `${mod} imports toggleCommands`);
  }
});
