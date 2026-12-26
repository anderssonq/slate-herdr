// The option "Animations" (Settings > Look): off, and with a layout that does not know it, every mark of a working agent is a still pulse; on,
// an arc turns and the light of the pane breathes.
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const stubs = await import(new URL("support/mod-stubs.js", import.meta.url));
const { during } = await import(new URL("support/live-cx.js", import.meta.url));
const g = globalThis.__herdsidianStubs;
const T = new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : "#101010") });
const W = {};
Object.assign(g.herdr, {
  layoutOptions: () => W.options, theme: () => T, checking: () => false, home: () => "/fakehome",
  spaces: () => [{ id: "s1", name: "api", active: true, machine: null, tabs: [{ id: "t1", active: true, status: W.status }] }],
  panes: () => [{ pane: "p1", terminal: "x1", tab: "t1", title: "", name: null, cwd: "/fakehome/api", status: W.status, focused: true,
    program: { name: "Codex", key: "codex", agent: true, shell: false, icon: null } }],
  hc: async () => ({ code: 1, stdout: "", stderr: "" }),
});
g["gpui-base"].Button = { new: (id) => stubs.element("button", id) };
g["gpui-base"].v_virtual_list = (_id, count, _size, _key, rows) => { W.rows = rows; return stubs.element("list").children(rows({ start: 0, end: count })); };

const { AgentList } = await import(new URL("mods/sh-side/agents.js", root));
const { listRows, listView } = await import(new URL("mods/sh-subagents/subagents-list-view.js", root));
const { default: Tabs } = await import(new URL("mods/sh-tabs/main.js", root));
const { default: Pane } = await import(new URL("mods/sh-pane/main.js", root));

beforeEach(() => { W.status = "working"; });
const calls = (tree, name) => stubs.walk(tree).flatMap((n) => n.calls.filter(([c]) => c === name).map(([, args]) => args));
async function drawn(Mod, props) {
  Object.assign(stubs.state, { props, runs: [], shared: {} });
  const base = stubs.fakeCx();
  base.sleep = (ms) => (ms === 30 ? Promise.resolve() : new Promise(() => {})); // only the fade of the light; the readers wait for ever
  base.spawn = (task) => { Promise.resolve().then(() => task(base)).catch(() => {}); };
  const view = new Mod();
  during(base, (cx) => view.init({}, cx));
  const draw = () => during(base, (cx) => view.render(cx));
  draw();
  await stubs.settle();
  return draw();
}
const side = (status = "working") => AgentList.mark(T, status, true);
const subagent = (row = {}) => listView(T, { id: "sub", rows: listRows([{ id: "a1", state: "working", description: "Job", ...row }], {}, 1000), handle: {}, onItem() {} });
const pane = () => drawn(Pane, { pane: "p1", terminal: "x1" });
const tabs = () => drawn(Tabs, null);
const popup = () => drawn(Tabs, { hidden: ["t1"] }); // the tabs that do not fit in the row

test("on: the arcs of the sidebar, the tabs and the subagents turn, and the light breathes", async () => {
  W.options = { animations: "on" };
  assert.deepEqual(calls(side(), "spin"), [[900]]);
  assert.deepEqual(calls(subagent(), "spin"), [[900]]);
  assert.deepEqual(calls(await tabs(), "spin"), [[900]]);
  assert.deepEqual(calls(await popup(), "spin"), [[900]]);
  const light = await pane();
  assert.deepEqual(calls(light, "loop"), [["opacity", { from: 0.08, to: 0.75, period: 3000 }]]);
  assert.deepEqual(calls(light, "opacity"), [[1]], "only the fade sets a fixed opacity");
});

test("the still shape is the pulse, and the shape that turns is the arc", async () => {
  const shown = async () => [side(), subagent(), await tabs(), await popup()].map((tree) => stubs.svgPaths(tree).filter((p) => /working|turning|spinner/.test(p)));
  W.options = {};
  assert.deepEqual(await shown(), [["mods/sh-side/working.svg"], ["mods/sh-subagents/working.svg"], ["mods/sh-tabs/working.svg"], ["mods/sh-tabs/working.svg"]]);
  W.options = { animations: "on" };
  assert.deepEqual(await shown(), [["mods/sh-side/turning.svg"], ["mods/sh-subagents/turning.svg"], ["mods/workspace-chrome/spinner.svg"], ["mods/workspace-chrome/spinner.svg"]]);
});

test("a list of subagents reads the option while it renders, not later in its rows", () => {
  W.options = { animations: "on" };
  subagent();
  W.options = {};
  assert.deepEqual(W.rows({ start: 0, end: 1 }).flatMap((r) => calls(r, "spin")), [[900]]);
});

test("off, or not known by the layout: nothing moves, and the light is at half strength", async () => {
  for (const options of [{ animations: "off" }, {}]) {
    W.options = options;
    for (const tree of [side(), subagent(), await tabs(), await pane()]) assert.deepEqual([...calls(tree, "spin"), ...calls(tree, "loop")], []);
    assert.deepEqual(calls(await pane(), "opacity"), [[1], [0.5]]);
  }
});

test("on: only what works moves", async () => {
  W.options = { animations: "on" };
  for (const status of ["blocked", "done", "idle"]) {
    W.status = status;
    for (const tree of [side(status), await tabs(), await pane()]) assert.deepEqual([...calls(tree, "spin"), ...calls(tree, "loop")], [], status);
  }
  assert.deepEqual(calls(subagent({ quiet: true }), "spin"), []);
  assert.deepEqual(calls(subagent({ state: "finished" }), "spin"), []);
});

test("the layout offers the option, off by default", () => {
  const { animations } = JSON.parse(readFileSync(new URL("layouts/slate-herdr.json", root), "utf8")).options;
  assert.equal(animations.default, "off");
  assert.deepEqual(animations.choices.map((c) => c.value), ["off", "on"]);
});
