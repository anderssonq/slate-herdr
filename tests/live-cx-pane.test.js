// The pane header (mods/sh-pane) as Herdr drives it: the light while the agent works, the two buttons and what they run. Every cx dies
// when its call returns. The reader of subagents has its own tests; here the files it needs are missing, or a count is set by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const stubs = await import(new URL("support/mod-stubs.js", import.meta.url));
const { during } = await import(new URL("support/live-cx.js", import.meta.url));
const H = globalThis.__herdsidianStubs.herdr;
const { state } = stubs;
const W = { n: 0 };
const MODULES = ["files", "search", "changes", "git", "vault", "subagents"];
const tree = ({ hidden = false, active = "files" } = {}) => ({ id: "root", children: [{ id: "work", children: [] }, { id: "side-panel", hidden, children: [{ id: "side-body", active, children: MODULES.map((id) => ({ id })) }] }] });
Object.assign(H, {
  theme: () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : "#101010") }),
  panes: () => [W.pane], spaces: () => W.spaces, home: () => "/fakehome", checking: () => false, layout: () => W.layout,
  window: () => ({ visible: W.visible }), hc: async () => { W.hc++; return { code: 1, stdout: "", stderr: "" }; },
});

async function open({ status = "idle", visible = true, shown = true, changed = " M a\0?? b\0", agent = true } = {}) {
  Object.assign(W, { visible, hc: 0, git: [], layout: tree(), spaces: [{ id: "s1", active: true, machine: null, tabs: [{ id: "t1", active: shown }] }],
    pane: { pane: "p1", terminal: "x1", tab: "t1", title: "", name: null, cwd: `/fakehome/api${++W.n}`, branch: "main", status, focused: true, zoomed: false,
      program: { name: "Codex", key: agent ? "codex" : "zsh", agent, shell: !agent, icon: null } } });
  Object.assign(state, { runs: [], props: { pane: "p1", terminal: "x1" } });
  W.gate = null;
  state.exec = async (cmd, args) => { if (cmd === "git") { W.git.push(args); await W.gate; } return { code: 0, stdout: cmd === "git" ? changed : "", stderr: "" }; };
  const { default: Pane } = await import(new URL("mods/sh-pane/main.js", root));
  const errors = [], sleeps = [];
  const base = stubs.fakeCx();
  base.sleep = (ms) => new Promise((done) => sleeps.push({ ms, done }));
  base.spawn = (task) => Promise.resolve().then(() => task(base)).catch((e) => { errors.push(e); });
  const view = new Pane();
  during(base, (cx) => view.init({}, cx));
  const m = { view, base, errors };
  m.draw = () => during(base, (cx) => view.render(cx));
  m.wake = async (ms) => { for (const s of sleeps.splice(0).filter((s) => s.ms === ms || (sleeps.push(s), false))) s.done(); await stubs.settle(); };
  view.width = 900;
  m.draw();
  await stubs.settle();
  await m.wake(250);
  return m;
}
const callsOf = (node, name) => node.calls.filter(([n]) => n === name).map(([, a]) => a);
const light = (out) => stubs.walk(out).find((n) => callsOf(n, "transition").length) ?? null;
const textsOf = (node) => stubs.walk(node).flatMap((n) => n.kids.filter((c) => typeof c === "string"));
const press = (m, id) => during(m.base, (cx) => stubs.findById(m.draw(), id).onClick({}, cx));

test("no light on an idle pane; a working one gets it dark first, then lit", async () => {
  const m = await open();
  assert.equal(light(m.draw()), null);
  W.pane.status = "working";
  assert.deepEqual(callsOf(light(m.draw()), "opacity"), [[0]]);
  await stubs.settle();
  await m.wake(30);
  assert.deepEqual(callsOf(light(m.draw()), "opacity"), [[1]]);
  assert.deepEqual(m.errors, []);
});

test("a working pane has the light and no turning arc", async () => {
  const m = await open({ status: "working" });
  const out = m.draw();
  assert.ok(light(out));
  assert.ok(stubs.walk(out).every((n) => callsOf(n, "spin").length === 0));
});

test("when the agent stops the light fades and then is no longer drawn", async () => {
  const m = await open({ status: "working" });
  await m.wake(30);
  W.pane.status = "done";
  assert.deepEqual(callsOf(light(m.draw()), "opacity"), [[0]]);
  await stubs.settle();
  await m.wake(700);
  assert.equal(light(m.draw()), null);
});

test("an agent that starts again while the light leaves keeps it", async () => {
  const m = await open({ status: "working" });
  await m.wake(30);
  W.pane.status = "idle"; m.draw(); await stubs.settle();
  W.pane.status = "working"; m.draw(); await stubs.settle();
  await m.wake(700);
  await m.wake(30);
  assert.deepEqual(callsOf(light(m.draw()), "opacity"), [[1]]);
});

test("the changes button shows the number of files and opens Changes on this pane", async () => {
  const m = await open();
  assert.ok(textsOf(m.draw()).includes("2 changes"));
  press(m, "ph-changes-p1");
  assert.deepEqual(state.runs, [["pane.focus", { pane: "p1" }], ["layout.select", { stack: "side-body", child: "changes" }]]);
  assert.deepEqual(m.errors, []);
});

test("the subagents button is there only while some work, and opens Subagents, also from a hidden panel", async () => {
  const m = await open();
  assert.equal(stubs.findById(m.draw(), "ph-subagents-p1"), null);
  m.view.subagents = 2;
  W.layout = tree({ hidden: true });
  press(m, "ph-subagents-p1");
  assert.deepEqual(state.runs, [["pane.focus", { pane: "p1" }], ["layout.select", { stack: "side-body", child: "subagents" }], ["layout.show", { id: "side-panel" }]]);
});

test("a press never hides a module that is already shown", async () => {
  const m = await open();
  W.layout = tree({ active: "changes" });
  press(m, "ph-changes-p1");
  assert.deepEqual(state.runs, [["pane.focus", { pane: "p1" }]]);
});

test("a hidden window or a tab behind another one reads nothing", async () => {
  for (const o of [{ visible: false }, { shown: false }]) {
    await open(o);
    assert.deepEqual([W.git.length, W.hc], [0, 0], JSON.stringify(o));
  }
});

test("another folder drops the old number at once and reads the new one", async () => {
  const m = await open();
  W.pane = { ...W.pane, cwd: "/fakehome/web" };
  const before = W.git.length;
  assert.equal(stubs.findById(m.draw(), "ph-changes-p1"), null);
  await stubs.settle();
  await m.wake(250);
  assert.ok(W.git.length > before);
  assert.ok(stubs.findById(m.draw(), "ph-changes-p1"));
});

test("the new buttons stay at the right edge: what the pointer brings in is drawn before them, so a press never lands on Close", async () => {
  const m = await open({ status: "working" });
  m.view.subagents = 2;
  const ids = () => m.draw().kids.flatMap((k) => stubs.walk(k).map((n) => n.nodeId)).filter((id) => /^ph-/.test(id ?? ""));
  const kinds = () => m.draw().kids.slice(-2).map((k) => k.nodeId);
  assert.deepEqual(kinds(), ["ph-subagents-p1", "ph-changes-p1"]);
  m.view.hovered = true;
  assert.deepEqual(kinds(), ["ph-subagents-p1", "ph-changes-p1"]);
  assert.deepEqual(ids(), ["ph-r-p1", "ph-d-p1", "ph-z-p1", "ph-x-p1", "ph-subagents-p1", "ph-changes-p1"]);
});

test("two panes of one folder ask git once, and not again within 10 s", async () => {
  const m = await open();
  assert.equal(W.git.length, 1);
  const { default: Pane } = await import(new URL("mods/sh-pane/main.js", root));
  const twin = new Pane();
  twin.init({}, m.base);
  twin.render(m.base);
  await stubs.settle();
  await m.wake(250);
  assert.equal(twin.changes, 2);
  await m.wake(5000);
  assert.equal(W.git.length, 1);
  const real = Date.now;
  try {
    Date.now = () => real() + 11000;
    await m.wake(5000);
    assert.equal(W.git.length, 2);
  } finally { Date.now = real; }
});

test("a slow git does not hold back the subagents", async () => {
  const m = await open();
  let free;
  W.gate = new Promise((done) => { free = done; });
  W.pane = { ...W.pane, cwd: "/fakehome/slow" };
  m.view.subagents = 5;
  m.draw();
  await stubs.settle();
  await m.wake(250);
  await m.wake(5000);
  assert.equal(m.view.subagents, 0, "answered while git still runs");
  assert.equal(m.view.changes, 0);
  free();
  await stubs.settle();
  assert.equal(m.view.changes, 2);
});

test("folders that change quickly ask git only for the one that stays", async () => {
  const m = await open();
  const before = W.git.length;
  for (const name of ["q1", "q2", "q3", "q4"]) { W.pane = { ...W.pane, cwd: `/fakehome/${name}` }; m.draw(); await stubs.settle(); }
  await m.wake(250);
  assert.equal(W.git.length - before, 1);
  assert.ok(W.git.at(-1).includes("/fakehome/q4"));
  assert.equal(m.view.changes, 2);
});

test("a slow git in the old folder does not hold back the new one", async () => {
  const m = await open();
  W.gate = new Promise(() => {});
  W.pane = { ...W.pane, cwd: "/fakehome/huge" };
  m.draw();
  await stubs.settle();
  await m.wake(250);
  W.gate = null;
  W.pane = { ...W.pane, cwd: "/fakehome/small" };
  m.draw();
  await stubs.settle();
  await m.wake(250);
  assert.equal(m.view.changes, 2);
});

test("a git answer that never comes (its pane closed) is asked again after 30 s", async () => {
  const m = await open();
  W.gate = new Promise(() => {});
  W.pane = { ...W.pane, cwd: "/fakehome/lost" };
  m.draw();
  await stubs.settle();
  await m.wake(250);
  W.gate = null;
  const asked = W.git.length, real = Date.now;
  await m.wake(5000);
  assert.equal(W.git.length, asked, "still waiting for the first one");
  try {
    Date.now = () => real() + 31000;
    await m.wake(5000);
  } finally { Date.now = real; }
  assert.equal(m.view.changes, 2);
});

test("a button that loses its number stays under the pointer, and goes when the pointer leaves", async () => {
  const m = await open();
  m.view.subagents = 1;
  m.draw();
  m.view.hovered = true;
  m.draw();
  m.view.subagents = 0;
  assert.ok(stubs.findById(m.draw(), "ph-subagents-p1"));
  m.view.hovered = false;
  assert.equal(stubs.findById(m.draw(), "ph-subagents-p1"), null);
});

test("with the pointer on the header nothing from the split button to the edge moves: no button comes, and the state is at their left", async () => {
  const m = await open({ changed: "" });
  m.draw();
  m.view.hovered = true;
  const right = () => { const kids = m.draw().kids; return kids.slice(kids.findIndex((k) => k.nodeId === "ph-r-p1")).map((k) => k.nodeId); };
  const before = right();
  assert.deepEqual(before, ["ph-r-p1", "ph-d-p1", "ph-z-p1", "ph-x-p1"]);
  m.view.changes = 2;
  W.pane = { ...W.pane, status: "blocked" };
  assert.deepEqual(right(), before);
  assert.ok(textsOf(m.draw()).includes("Needs you"));
  m.view.hovered = false;
  assert.ok(stubs.findById(m.draw(), "ph-changes-p1"));
});

test("a pane too narrow for every button shows none of the new ones; a narrow one leaves out its state under the pointer", async () => {
  const m = await open({ status: "blocked" });
  m.view.width = 299;
  assert.equal(stubs.findById(m.draw(), "ph-changes-p1"), null);
  m.view.width = 300;
  assert.ok(stubs.findById(m.draw(), "ph-changes-p1"));
  assert.ok(textsOf(m.draw()).includes("Needs you"));
  m.view.hovered = true;
  assert.ok(!textsOf(m.draw()).includes("Needs you"));
  m.view.width = 900;
  assert.ok(textsOf(m.draw()).includes("Needs you"));
});

test("another terminal in the pane drops the old number of subagents", async () => {
  const m = await open();
  m.view.subagents = 3;
  W.pane = { ...W.pane, terminal: "x2" };
  m.draw();
  assert.equal(m.view.subagents, 0);
});

test("git is asked read only, and a folder with no repository shows no button", async () => {
  const m = await open({ changed: "" });
  assert.equal(stubs.findById(m.draw(), "ph-changes-p1"), null);
  for (const args of W.git) assert.ok(args.includes("--no-optional-locks") && args.includes("status"));
});

test("the layout draws this header on the terminal panes", () => {
  const text = readFileSync(new URL("layouts/slate-herdr.json", root), "utf8");
  assert.match(text, /"mod": "sh-pane"/);
  assert.doesNotMatch(text, /"mod": "sheet-pane"/);
});
