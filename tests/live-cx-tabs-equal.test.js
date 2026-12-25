// "Even out panes" in the tab row (mods/sh-tabs), as Herdr drives it: every cx dies when its call returns.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const stubs = await import(new URL("support/mod-stubs.js", import.meta.url));
const { during } = await import(new URL("support/live-cx.js", import.meta.url));
const { RUN_MAX } = await import(new URL("mods/sh-tabs/equal-panes.js", root));
const g = globalThis.__herdsidianStubs;
const { state } = stubs;
const W = {};
Object.assign(g.herdr, {
  theme: () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : "#101010") }),
  spaces: () => [{ id: "s1", name: "api", active: true, machine: null, tabs: [{ id: "t1", active: true }, { id: "t2", active: false }] }],
  panes: () => W.panes, checking: () => false,
});
g["gpui-base"].Button = { new: (id) => stubs.element("button", id) };

async function open({ panes = 2, commands = [], props = null, fails = false } = {}) {
  W.panes = [...Array.from({ length: panes }, (_, i) => ({ pane: `p${i}`, tab: "t1", title: "" })), { pane: "q", tab: "t2", title: "" }];
  const children = Array.from({ length: panes }, (_, i) => ({ id: `p${i}`, type: "block", size: { weight: i + 1 } }));
  const doc = { spaces: [{ id: "s1", tabs: [{ id: "t1", root: { id: "t1", type: "row", children } }] }] };
  const writes = [], errors = [];
  Object.assign(state, { props, commands, toasts: [], runs: [], shared: {}, layout: { id: "root", children: [] } });
  state.exec = async (_cmd, args) => {
    const { method, params } = JSON.parse(args[3]);
    if (fails) return { code: 1, stdout: "", stderr: "no core" };
    if (method === "doc.set") writes.push(params.value.spaces[0].tabs[0].root.children.map((c) => c.size.weight));
    return { code: 0, stdout: JSON.stringify({ result: { version: 1, value: doc } }), stderr: "" };
  };
  const { default: Tabs } = await import(new URL("mods/sh-tabs/main.js", root));
  const base = stubs.fakeCx();
  base.spawn = (task) => Promise.resolve().then(() => task(base)).catch((e) => { errors.push(e); });
  const view = new Tabs();
  during(base, (cx) => view.init({}, cx));
  const draw = () => during(base, (cx) => view.render(cx));
  return { writes, errors, button: () => stubs.findById(draw(), "even-panes"), press: (node) => during(base, (cx) => node.onClick({}, cx)) };
}

test("the button is there only while the shown tab is split", async () => {
  assert.equal((await open({ panes: 1 })).button(), null);
  assert.ok((await open({ panes: 2 })).button());
});

test("a press evens out the panes, and a second press at once does not run twice", async () => {
  const m = await open({ panes: 3 });
  m.press(m.button());
  m.press(m.button());
  await stubs.settle();
  assert.deepEqual(m.writes, [[1, 1, 1]]);
  m.press(m.button());
  await stubs.settle();
  assert.equal(m.writes.length, 2, "it runs again after it ended");
  assert.deepEqual(m.errors, []);
});

test("a call that Herdr never answers does not stop the button for ever, and its late answer says nothing", async (t) => {
  const m = await open({ panes: 3 });
  const answer = state.exec;
  let fail;
  state.exec = () => new Promise((_ok, no) => { fail = no; });
  t.mock.method(Date, "now", () => 1_000_000);
  m.press(m.button());
  await stubs.settle();
  state.exec = answer;
  m.press(m.button());
  await stubs.settle();
  assert.deepEqual(m.writes, [], "the first run can still answer");
  Date.now.mock.mockImplementation(() => 1_000_000 + RUN_MAX);
  m.press(m.button());
  await stubs.settle();
  assert.deepEqual(m.writes, [[1, 1, 1]]);
  fail(new Error("late"));
  await stubs.settle();
  assert.deepEqual(state.toasts, []);
  assert.deepEqual(m.errors, []);
});

test("the command does the same as the button; another command does nothing", async () => {
  const m = await open({ commands: ["other", "equal"] });
  await stubs.settle();
  assert.deepEqual(m.writes, [[1, 1]]);
  assert.deepEqual(m.errors, []);
});

test("the popup copy with the hidden tabs does not take the command", async () => {
  const m = await open({ commands: ["equal"], props: { hidden: ["t2"] } });
  await stubs.settle();
  assert.deepEqual(m.writes, []);
  assert.deepEqual(state.commands, ["equal"]);
});

test("a failure is a notice", async () => {
  const m = await open({ fails: true });
  m.press(m.button());
  await stubs.settle();
  assert.deepEqual(state.toasts.map((n) => [n.level, n.body]), [["error", "no core"]]);
});

test("the palette entry and the key name the same command", () => {
  const read = (rel) => JSON.parse(readFileSync(new URL(rel, root), "utf8"));
  assert.equal(read("mods/sh-tabs/mod.json").palette[0].command, "sh-tabs.equal");
  assert.equal(read("keys.json")["layout:slate-herdr"]["cmd-shift-b"], "sh-tabs.equal");
});
