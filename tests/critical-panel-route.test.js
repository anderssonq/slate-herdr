// AC-RAIL-2 [critical: access]: the route for a request for module M.
//   shown on M = hide side-panel; hidden = select M then show side-panel; shown on another = select only.
// Pure: lib/panel.js (plan 2.4). Only layout.select, layout.show and layout.hide, never layout.set.
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const MODULES = ["files", "search", "changes", "git", "vault"];
const HIDE = ["layout.hide", { id: "side-panel" }];
const SHOW = ["layout.show", { id: "side-panel" }];
const select = (child) => ["layout.select", { stack: "side-body", child }];

// A layout() tree as Herdr gives it after the clicks are applied.
const tree = ({ hidden = false, active = "files" } = {}) => ({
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

const deepFreeze = (o) => { for (const v of Object.values(o)) if (v && typeof v === "object") deepFreeze(v); return Object.freeze(o); };

async function route(treeIn, want) {
  const { panelState, routeModule } = await load("lib/panel.js");
  return routeModule(panelState(treeIn), want);
}

// Applies the three click commands to a copy of the tree, as Herdr does.
function apply(treeIn, commands) {
  const next = JSON.parse(JSON.stringify(treeIn));
  const find = (n, id) => (n.id === id ? n : (n.children ?? []).map((c) => find(c, id)).find(Boolean));
  for (const [name, args] of commands) {
    if (name === "layout.select") find(next, args.stack).active = args.child;
    else if (name === "layout.show") find(next, args.id).hidden = false;
    else if (name === "layout.hide") find(next, args.id).hidden = true;
    else throw new Error(`unexpected command ${name}`);
  }
  return next;
}

test("AC-RAIL-2 panel shown on M: the request for M hides side-panel and nothing else", async () => {
  for (const m of MODULES) {
    assert.deepEqual(await route(tree({ hidden: false, active: m }), m), [HIDE], m);
  }
});

test("AC-RAIL-2 panel hidden: the request for M selects M, then shows side-panel (select first)", async () => {
  for (const active of ["files", "git"]) {
    for (const m of MODULES) {
      assert.deepEqual(await route(tree({ hidden: true, active }), m), [select(m), SHOW], `${active} -> ${m}`);
    }
  }
});

test("AC-RAIL-2 hidden-on-same-M: a hidden panel whose saved module is M shows again (select M, show), it does not stay hidden", async () => {
  for (const m of MODULES) {
    assert.deepEqual(await route(tree({ hidden: true, active: m }), m), [select(m), SHOW], m);
  }
});

test("AC-RAIL-2 panel shown on another module: select M only, no hide and no show", async () => {
  for (const active of MODULES) {
    for (const m of MODULES.filter((x) => x !== active)) {
      assert.deepEqual(await route(tree({ hidden: false, active }), m), [select(m)], `${active} -> ${m}`);
    }
  }
});

test("AC-RAIL-2 an unknown module id gives no command, hidden or shown", async () => {
  for (const hidden of [true, false]) {
    for (const want of ["nope", "", undefined, null, "side-panel", "FILES"]) {
      assert.deepEqual(await route(tree({ hidden }), want), [], `hidden=${hidden} want=${String(want)}`);
    }
  }
});

test("AC-RAIL-2 only layout.select, layout.show and layout.hide are ever returned (never layout.set)", async () => {
  const names = new Set();
  for (const hidden of [true, false]) {
    for (const active of MODULES) {
      for (const m of MODULES) for (const [name] of await route(tree({ hidden, active }), m)) names.add(name);
    }
  }
  assert.deepEqual([...names].sort(), ["layout.hide", "layout.select", "layout.show"]);
});

test("AC-RAIL-2 the route does not change the state it reads", async () => {
  const { panelState, routeModule } = await load("lib/panel.js");
  const state = deepFreeze(panelState(deepFreeze(tree({ hidden: true, active: "git" }))));
  assert.doesNotThrow(() => routeModule(state, "files"));
});

test("AC-RAIL-2 two presses of the same key: shown, then hidden; module kept (applied to a tree)", async () => {
  for (const m of MODULES) {
    const one = apply(tree({ hidden: true, active: "vault" }), await route(tree({ hidden: true, active: "vault" }), m));
    const state1 = (await load("lib/panel.js")).panelState(one);
    assert.equal(state1.hidden, false, `${m} shown after first press`);
    assert.equal(state1.active, m);
    const two = apply(one, await route(one, m));
    assert.equal((await load("lib/panel.js")).panelState(two).hidden, true, `${m} hidden after second press`);
  }
});

test("AC-RAIL-2 shown on files, press git then git again: switch, then hide", async () => {
  const { panelState } = await load("lib/panel.js");
  const start = tree({ hidden: false, active: "files" });
  const a = apply(start, await route(start, "git"));
  assert.deepEqual([panelState(a).hidden, panelState(a).active], [false, "git"]);
  const b = apply(a, await route(a, "git"));
  assert.equal(panelState(b).hidden, true);
});

test("AC-RAIL-2 a side-panel node with no hidden key counts as shown: M hides it, another module only selects", async () => {
  const bare = tree({ active: "git" });
  delete bare.children[2].hidden;
  assert.equal("hidden" in bare.children[2], false);
  assert.deepEqual(await route(bare, "git"), [HIDE]);
  assert.deepEqual(await route(bare, "files"), [select("files")]);
});
