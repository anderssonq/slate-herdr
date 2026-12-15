// AC-FND-8 and AC-RAIL-8 on mods/sh-tabs (clone of sheet-tabs, plan 3.3): no Files or Changes button, no panel code,
// one sidebar toggle at the right end that runs routeToggle and has fill raised while side-panel is shown.
// Assumed contract: the toggle element has the id "side-panel-toggle"; mods/sh-tabs/panel.js is a byte copy of lib/panel.js.
// The tab row look (30 px tabs, top radius 8, 1 px joint) is checked by screenshot, not here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
function source(rel) {
  try { return readFileSync(new URL(rel, root), "utf8"); } catch (e) { throw new Error(`cannot read ${rel}: ${e.message}`); }
}

test("AC-FND-8 the clone has none of the panel code of sheet-tabs", () => {
  const src = source("mods/sh-tabs/main.js");
  for (const gone of ["savedPanels", "savePanel", "showPanel", "choosePanel", "syncPanel", "panelButton", "workspace.panels", "panel-files", "panel-changes", "panel-body", "mods/files/file.svg", "mods/changes/changes.svg"]) {
    assert.equal(src.includes(gone), false, `${gone} is still in main.js`);
  }
  assert.doesNotMatch(src, /layout\.show",\s*\{\s*id:\s*"panel"/);
});

test("AC-FND-8 the toggle runs the shared route (toggleCommands) from a byte copy of lib/panel.js", () => {
  const src = source("mods/sh-tabs/main.js");
  assert.match(src, /import\s*\{[^}]*\btoggleCommands\b[^}]*\}\s*from\s*"\.\/panel\.js"/);
  assert.match(src, /\bpanelState\b/);
  assert.equal(source("mods/sh-tabs/panel.js"), source("lib/panel.js"));
});

test("AC-FND-8 the clone never calls layout.set and has exactly one toggle id", () => {
  const src = source("mods/sh-tabs/main.js");
  assert.doesNotMatch(src, /layout\.set|layouts\/\.state/);
  assert.equal(src.split('"side-panel-toggle"').length - 1, 1);
});

test("AC-FND-8 the tab height is 30 px", () => {
  assert.match(source("mods/sh-tabs/main.js"), /const TAB_HEIGHT = 30;/);
});

const MODULES = ["files", "search", "changes", "git", "vault"];
const tree = ({ hidden = false, active = "files", full = false, px = 348 } = {}) => ({
  id: "root", type: "row",
  children: [
    { id: "sidebar", type: "column", children: [] },
    { id: "work", type: "column", hidden: full, children: [{ id: "tabs", type: "block" }] },
    { id: "side-panel", type: "row", hidden, size: { px }, children: [
      { id: "side-body", type: "stack", active, children: MODULES.map((id) => ({ id, type: "block" })) },
      { id: "side-gutter", type: "row", children: [] },
    ] },
    { id: "rail", type: "block" },
  ],
});

async function draw(layout, shared = {}) {
  const stubs = await load("tests/support/mod-stubs.js");
  const g = globalThis.__herdsidianStubs;
  g.herdr.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
  g.herdr.spaces = () => [{ id: "s1", name: "alpha", active: true, tabs: [] }];
  g.herdr.panes = () => [];
  g.herdr.checking = () => false;
  g["gpui-base"].Button = { new: (id) => stubs.element("button", id) };
  const { default: Tabs } = await load("mods/sh-tabs/main.js");
  stubs.state.layout = layout;
  stubs.state.runs = [];
  stubs.state.shared = { ...shared };
  const view = new Tabs(), cx = stubs.fakeCx();
  view.init({}, cx);
  const out = view.render(cx);
  const all = stubs.walk(out);
  const toggle = all.find((n) => n.nodeId === "side-panel-toggle") ?? null;
  return { ...stubs, cx, out, all, toggle };
}

const fillOf = (node) => JSON.stringify(node.calls);

test("AC-FND-8 the tab row has no Files or Changes button", async () => {
  const d = await draw(tree());
  const words = d.all.flatMap((n) => n.kids.filter((c) => typeof c === "string"));
  assert.equal(words.includes("Files"), false);
  assert.equal(words.includes("Changes"), false);
  assert.equal(d.all.some((n) => /^panel-/.test(n.nodeId ?? "")), false);
});

test("AC-FND-8 one toggle: raised fill while side-panel is shown, no raised fill while it is hidden", async () => {
  const shown = await draw(tree({ hidden: false }));
  assert.ok(shown.toggle, "toggle exists");
  assert.ok(fillOf(shown.toggle).includes("c:raised"));
  const hidden = await draw(tree({ hidden: true }));
  assert.ok(hidden.toggle);
  assert.equal(fillOf(hidden.toggle).includes("c:raised"), false);
});

test("AC-FND-8 the toggle sits at the right end of the row (after every tab control)", async () => {
  const d = await draw(tree());
  const clickable = d.all.filter((n) => n.onClick);
  assert.equal(clickable[clickable.length - 1], d.toggle);
});

test("AC-RAIL-8 pressing the toggle runs one layout.toggle on side-panel and keeps the module", async () => {
  for (const hidden of [true, false]) {
    const d = await draw(tree({ hidden, active: "vault" }));
    d.toggle.onClick({}, d.cx);
    assert.deepEqual(d.state.runs, [["layout.toggle", { id: "side-panel" }]], `hidden=${hidden}`);
  }
});

test("AC-RAIL-8 pressing the toggle in full width leaves full width, then hides", async () => {
  const d = await draw(tree({ full: true, px: 900 }), { "slate-herdr.full": { px: 400 } });
  d.toggle.onClick({}, d.cx);
  assert.deepEqual(d.state.runs, [["layout.show", { id: "work" }], ["layout.resize", { id: "side-panel", px: 400 }], ["layout.hide", { id: "side-panel" }]]);
});
