// The palette of Slate Herdr (mods/sh-palette) and the field that opens it, driven as Herdr drives them: every cx dies when its call returns.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const stubs = await import(new URL("support/mod-stubs.js", import.meta.url));
const { during } = await import(new URL("support/live-cx.js", import.meta.url));
const H = globalThis.__herdsidianStubs.herdr;
const { state } = stubs;

const program = { name: "Claude Code", key: "claude", icon: "icons/claude.svg", tint: true, agent: true };
const W = {
  spaces: [
    { id: "s1", name: "api", branch: "main", machine: null, active: true, tabs: [{ id: "t1", name: "1", named: false }] },
    { id: "s2", name: "shop", branch: null, machine: null, active: false, tabs: [{ id: "t2", name: "Checkout", named: true }] },
  ],
  agents: [{ address: "a1", pane: "p1", space: "s2", space_name: "shop", tab: "t2", tab_index: 1, tab_name: "Checkout", title: "", status: "blocked", program }],
  commands: [{ name: "tab.new", args: [], about: "" }, { name: "app.settings", args: [], about: "" }, { name: "space.select", args: [], about: "" }],
  keys: [
    { section: "global", keys: "cmd-shift-p", action: "app.palette" },
    { section: "layout:slate-herdr", keys: "cmd-shift-p", action: "mod.open:sh-palette" },
    { section: "global", keys: "cmd-t", action: "tab.new" },
  ],
};
Object.assign(H, {
  theme: () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : "#101010") }),
  spaces: () => W.spaces, agents: () => W.agents, terminals: () => [], panes: () => [], commands: () => W.commands, keys: () => W.keys,
  layouts: () => ["slate-herdr"], themes: () => [], appHome: () => "/nowhere", checking: () => false,
  window: () => ({ platform: "macos", titlebar: "none", fullscreen: true, visible: true }),
});

const textsOf = (node) => stubs.walk(node).flatMap((n) => n.kids.filter((c) => typeof c === "string")).map((s) => s.replaceAll(" ", " "));
const handler = (node, name) => node.calls.find(([n]) => n === name)?.[1].find((a) => typeof a === "function");

async function open() {
  Object.assign(state, { shared: { layout: "slate-herdr" }, runs: [], overlays: [], closed: [], props: { overlay: "o1" } });
  localStorage.removeItem("recent");
  const { default: Palette } = await import(new URL("mods/sh-palette/main.js", root));
  const errors = [];
  const base = stubs.fakeCx();
  base.spawn = (task) => Promise.resolve().then(() => task(base)).catch((e) => { errors.push(e); });
  const view = new Palette();
  during(base, (cx) => view.init({}, cx));
  await stubs.settle();
  const m = { view, errors };
  m.draw = () => during(base, (cx) => view.render(cx));
  m.type = (text) => { view.input.set_value(text); during(base, (cx) => view.input.fire("change", {}, cx)); };
  m.enter = () => during(base, (cx) => view.input.fire("submit", {}, cx));
  m.key = (key) => during(base, (cx) => handler(stubs.findById(m.draw(), "palette"), "on_key_down")({ key, modifiers: {} }, cx));
  m.rows = () => stubs.walk(m.draw()).filter((n) => /^pl-\d+$/.test(n.nodeId ?? ""));
  return m;
}

test("it opens with the spaces and the agents above the commands", async () => {
  const m = await open();
  const texts = textsOf(m.draw());
  const at = (s) => { const i = texts.indexOf(s); assert.ok(i >= 0, `"${s}" is drawn (${texts.join(" | ")})`); return i; };
  assert.ok(at("Spaces") < at("api") && at("api") < at("Agents") && at("Agents") < at("Checkout") && at("Checkout") < at("New tab"));
  assert.deepEqual(m.errors, []);
});

test("type a space name and press Enter: the palette closes and the space is shown", async () => {
  const m = await open();
  m.type("shop");
  m.draw();
  m.enter();
  assert.deepEqual(state.closed, ["o1"]);
  assert.deepEqual(state.runs, [["space.select", { id: "s2" }]]);
});

test("type an agent name and press Enter: its pane gets the focus", async () => {
  const m = await open();
  m.type("checkout");
  m.draw();
  m.enter();
  assert.deepEqual(state.runs, [["pane.focus", { pane: "p1" }]]);
});

test("a blocked agent says Needs you, and the words find it", async () => {
  const m = await open();
  m.type("needs you");
  const rows = m.rows();
  assert.equal(rows.length, 1);
  assert.ok(textsOf(rows[0]).some((s) => s.includes("Needs you")));
});

test("a command still runs, shows its key and becomes recent; a place does not", async () => {
  const m = await open();
  m.type("shop");
  m.draw();
  m.enter();
  assert.equal(localStorage.getItem("recent"), null);
  m.type("new tab");
  assert.ok(textsOf(m.rows()[0]).includes("⌘T"));
  m.enter();
  assert.deepEqual(state.runs.at(-1), ["tab.new", {}]);
  assert.equal(JSON.parse(localStorage.getItem("recent")).length, 1);
});

test("a press on a row goes there", async () => {
  const m = await open();
  m.type("shop");
  m.rows()[0].onClick({}, stubs.fakeCx());
  assert.deepEqual(state.runs, [["space.select", { id: "s2" }]]);
});

test("the arrows stop at the ends and Esc closes without running anything", async () => {
  const m = await open();
  m.key("up");
  assert.equal(m.view.at, 0);
  m.key("down");
  assert.equal(m.view.at, 1);
  m.key("escape");
  assert.deepEqual([state.closed, state.runs], [["o1"], []]);
});

test("the choice follows its row when the list changes above it", async () => {
  const m = await open();
  for (let i = 0; i < 2; i++) m.key("down"); // api, shop, then the agent
  m.draw();
  const all = W.spaces;
  try {
    W.spaces = all.slice(1);
    m.draw();
    m.enter();
    assert.deepEqual(state.runs, [["pane.focus", { pane: "p1" }]]);
  } finally { W.spaces = all; }
});

test("Enter on a row that just went away runs nothing else", async () => {
  const m = await open();
  for (let i = 0; i < 2; i++) m.key("down");
  m.draw();
  const all = W.agents;
  try {
    W.agents = [];
    m.enter();
    assert.deepEqual([state.runs, state.closed], [[], []]);
  } finally { W.agents = all; }
});

test("with no match it says so and Enter does nothing", async () => {
  const m = await open();
  m.type("qqqq");
  assert.ok(textsOf(m.draw()).some((s) => s.includes('Nothing matches "qqqq"')));
  m.enter();
  assert.deepEqual([state.closed, state.runs], [[], []]);
});

test("entries of other mods come from their mod.json; a broken one or a mod.open of a missing mod is left out", async () => {
  const files = {
    "/nowhere/mods/good/mod.json": JSON.stringify({ palette: [{ title: "Open good", command: "good.open" }, { title: "Open gone", command: "mod.open", args: { name: "gone" } }, { title: "Other mod", command: "bad.open" }] }),
    "/nowhere/mods/bad/mod.json": "{",
  };
  state.exec = async (cmd, args) => ({ code: 0, stdout: cmd === "/bin/ls" && args.at(-1) === "/nowhere/mods" ? "bad\ngood\n" : "", stderr: "" });
  state.readTextFile = async (path) => files[path] ?? null;
  const m = await open();
  m.type("open");
  const texts = textsOf(m.draw());
  assert.ok(texts.includes("Mod"), texts.join(" | "));
  for (const gone of ["Open gone", "Other mod"]) assert.ok(!texts.includes(gone), gone);
  m.enter();
  assert.deepEqual(state.runs, [["good.open", {}]]);
  assert.deepEqual(m.errors, []);
});

test("a broken recent list does not stop the palette", async () => {
  await open();
  const { default: Palette } = await import(new URL("mods/sh-palette/main.js", root));
  for (const bad of ["{", "null", '{"a":1}']) {
    localStorage.setItem("recent", bad);
    const view = new Palette();
    view.init({}, stubs.fakeCx());
    assert.ok(view.render(stubs.fakeCx()), bad);
  }
});

test("mod.json: a popup of its own at the top, never docked", () => {
  const mod = JSON.parse(readFileSync(new URL("mods/sh-palette/mod.json", root), "utf8"));
  assert.equal(mod.place, "none");
  assert.deepEqual(mod.overlay, { kind: "popup", at: "top", offset: 40, width: 640, height: 0.8 });
});

test("the Search or run field opens this palette and shows the key that opens it", async () => {
  Object.assign(state, { runs: [], props: { part: "top" }, layout: { id: "root", children: [{ id: "sidebar", size: { px: 268 } }] } });
  const { default: Side } = await import(new URL("mods/sh-side/main.js", root));
  const view = new Side(), cx = stubs.fakeCx();
  view.init({}, cx);
  const field = stubs.findById(view.render(cx), "sheet-search");
  assert.ok(textsOf(field).includes("⇧⌘P"), textsOf(field).join(" | "));
  field.onClick({}, cx);
  assert.deepEqual(state.runs, [["mod.open", { name: "sh-palette" }]]);
});
