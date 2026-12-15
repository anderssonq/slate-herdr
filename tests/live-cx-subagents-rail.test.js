// Live-cx tests of the rail with the Subagents button (mods/sh-rail/main.js): the Working count, the notice, show-subagents and the sixth
// module in the rail's ordinary work. Criteria: AC-SUB-15, 16, 17 (live), 19 (rail), 20 (live), AC-SUB-1 (rail), plus R161, R166, R170, R172.
// The rail reads with the real /bin/sh list script on a fixture home; every handler runs through during() (the kit does it).
//
// CONTRACT these tests rely on (plan SUB.1 (c), (i), (n), (o), SUB.2):
//   button         the element "rail-subagents" (label and tooltip "Subagents", icon mods/sh-rail/subagents.svg), last in the default order.
//                  Its badge is a text child of that element: the number, "99+" above 99, nothing at 0. The count is the Working rows of the
//                  focused pane's agent, less the quiet ones (R166).
//   reads          the rail runs only the list script (no transcript read), every RAIL_MS (5000 ms) while the window is visible, not
//                  checking, the layout has the module, the pane is a Claude pane on this Mac; at once when the focus changes.
//   notice         one notify() per cycle: title "<type> finished" and body the description for one, title "<N> subagents finished" and
//                  no body for several; level "info"; action { name: "sh-rail.show-subagents" }. Baseline per "<terminal>|<sessionId>".
//   show-subagents panel hidden: select then show; another module shown: select; already shown: nothing. Never a hide or a toggle.
//   storing        a reorder stores moveRail(storedOrder(stored, modules in the layout)): six ids with six modules, five with five.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, deps, stage, pane, mountRail, mountSubagents, SIX } from "./support/subagents-kit.js";

const REAL = Date.now;
const KEY = "slate-herdr.rail-order";
const FULL_KEY = "slate-herdr.full";
const FIVE = SIX.filter((id) => id !== "subagents");
const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

let current = null;
const test = (name, fn) => nodeTest(name, async (t) => {
  current = null;
  await fn(t);
  if (current) assert.deepEqual(current.errors.map((e) => String(e?.message ?? e)), [], "no error thrown inside a cx task or a handler");
});

// ---- the world of a test (the same as live-cx-subagents.test.js) ----

function world() {
  const start = REAL();
  const fx = fixture();
  const d = deps(fx);
  const me = { start, fx, d, panes: [], sess: {} };
  me.agent = (terminal, { pid = 4242, sessionId = `sess-${terminal}`, cwd = "/fakehome/work/app", key = "claude", name = "Claude Code", agent = true } = {}) => {
    me.panes.push(pane({ pane: `p-${terminal}`, terminal, cwd, key, name, agent }));
    d.terminal(terminal, { pid, cwd, name: key });
    me.sess[terminal] = fx.session({ pid, sessionId, cwd, startedAt: start - 3_600_000, version: "2.1.999" });
  };
  me.sub = (terminal, id, { state = "working", description = `Task ${id}`, type = "general-purpose", ago = null } = {}) => {
    const at = { working: start - 5000, finished: start - 120_000, stopped: start - 120_000, interrupted: start - 3_700_000 }[state] - (ago ?? 0);
    const flags = { finished: { finished: true }, stopped: { stoppedByUser: true, finished: true } }[state] ?? {};
    return fx.subagent(me.sess[terminal], id, { meta: { agentType: type, description, ...flags }, metaMs: at, logMs: at });
  };
  me.go = async (t, { focus = "T1", modules, active = "files", hidden, visible = true } = {}) => {
    const w = await stage({ fx, deps: d, modules, active, hidden, visible, start: REAL() });
    t.after(() => { w.close(); fx.remove(); });
    w.setPanes(me.panes);
    w.focusOn = (terminal) => w.setFocus(terminal, { cwd: null });
    if (focus) w.focusOn(focus);
    current = w;
    return w;
  };
  return me;
}

const hostCalls = (d) => d.calls.hc.length + d.calls.read.length + d.calls.exec.filter((e) => e.command !== "git").length;
const readsOf = (d) => d.calls.exec.filter((e) => e.command === "/bin/sh" && /\.jsonl$/.test(e.args?.[3] ?? ""));
const tick = async (w, ms = 5000) => { w.clock.advance(ms); await w.pass(w.waiting.length, { advance: false }); };
const rewriteMeta = (sa, patch) => writeFileSync(sa.metaFile, JSON.stringify({ ...JSON.parse(readFileSync(sa.metaFile, "utf8")), ...patch }));
const finish = (sa) => rewriteMeta(sa, { finished: true });

async function rail(w) {
  const m = await mountRail(w);
  m.draw();
  await w.idle();
  m.draw();
  return m;
}
const order = (w, m) => w.k.walk(m.tree).map((n) => n.nodeId).filter((id) => /^rail-/.test(id ?? "") && id !== "rail-toggle").map((id) => id.slice(5));
const badge = (m) => m.texts(m.byId("rail-subagents"));
async function badgeIs(w, m, want, what = "") {
  assert.ok(await m.until(() => JSON.stringify(badge(m)) === JSON.stringify(want), 3000), `badge ${JSON.stringify(want)}${what}, drawn ${JSON.stringify(badge(m))}`);
}
const notices = (w) => w.toasts.filter((n) => n.action?.name === "sh-rail.show-subagents");

// ---- the mouse as Herdr sends it (probe P-B3-1): a press on the button, a move, a release on the rail root ----

let G = null;
const WIN_X = 1000, WIN_Y = 28;
const centerY = (i) => G.top + G.button / 2 + i * G.pitch;
const ev = (x, y, extra = {}) => ({ position: { x: WIN_X + x, y: WIN_Y + y }, local_position: { x, y }, ...extra });
async function geometry() {
  G = (await load("lib/rail-order.js")).RAIL_GEOMETRY;
}
const down = (m, id, y) => m.fire(m.byId(`rail-${id}`), "on_mouse_down", ev(24, y, { button: "left", click_count: 1, pressed_button: "left" }), "left");
const move = (m, y) => m.fire(m.tree, "on_window_mouse_move", ev(24, y, { pressed_button: "left" }));
const up = (m, y) => m.fire(m.tree, "on_window_mouse_up", ev(24, y, { button: "left", click_count: 1 }), "left");
const storedKeys = (w) => w.sets.filter(([key]) => key === KEY);

// ---- AC-SUB-20: six modules in the rail's ordinary work ----

test("AC-SUB-20: the rail draws a Subagents button last, with its label and tooltip", async (t) => {
  const me = world();
  me.agent("T1");
  const w = await me.go(t);
  const m = await rail(w);
  assert.deepEqual(order(w, m), SIX);
  const button = m.byId("rail-subagents");
  assert.ok(button.calls.some(([n, [v]]) => n === "tooltip" && v === "Subagents"));
  assert.ok(button.calls.some(([n, [v]]) => n === "accessibility_label" && v === "Subagents"));
  assert.ok(w.k.walk(button).some((n) => n.kind === "svg" && n.arg === "mods/sh-rail/subagents.svg"), "its icon is the rail's own subagents.svg");
});

test("AC-SUB-20: a layout of five modules draws five buttons and no Subagents", async (t) => {
  const me = world();
  me.agent("T1");
  const w = await me.go(t, { modules: FIVE });
  const m = await rail(w);
  assert.deepEqual(order(w, m), FIVE);
  assert.equal(m.byId("rail-subagents"), null);
});

test("AC-SUB-20: a stored order of five keeps its order and Subagents comes last", async (t) => {
  const me = world();
  me.agent("T1");
  const w = await me.go(t);
  const stored = ["vault", "git", "changes", "search", "files"];
  w.state.shared[KEY] = stored;
  const m = await rail(w);
  assert.deepEqual(order(w, m), [...stored, "subagents"]);
});

test("AC-SUB-20: a click on Subagents routes once in each panel state, as for every module", async (t) => {
  await geometry();
  for (const [name, opts, want] of [
    ["another module shown", { active: "files" }, [["layout.select", { stack: "side-body", child: "subagents" }]]],
    ["panel hidden", { active: "files", hidden: true }, [["layout.select", { stack: "side-body", child: "subagents" }], ["layout.show", { id: "side-panel" }]]],
    ["already shown", { active: "subagents" }, [["layout.hide", { id: "side-panel" }]]],
  ]) {
    const me = world();
    me.agent("T1");
    const w = await me.go(t, opts);
    const m = await rail(w);
    const y = centerY(order(w, m).indexOf("subagents"));
    down(m, "subagents", y);
    assert.deepEqual(w.runs, [], `${name}: the press alone runs nothing`);
    up(m, y);
    await w.idle();
    assert.deepEqual(w.runs, want, name);
    w.close();
  }
});

test("AC-SUB-20: with six modules a reorder stores all six ids", async (t) => {
  await geometry();
  const me = world();
  me.agent("T1");
  const w = await me.go(t);
  const m = await rail(w);
  const from = centerY(order(w, m).indexOf("subagents"));
  down(m, "subagents", from);
  move(m, centerY(0));
  up(m, centerY(0));
  await w.idle();
  assert.deepEqual(w.runs, [], "a reorder routes nothing");
  assert.deepEqual(storedKeys(w).at(-1)[1], ["subagents", ...FIVE]);
  assert.deepEqual(w.sets.filter(([key]) => key !== KEY), [], "no other shared key is written");
});

test("AC-SUB-20: with five modules a reorder stores five ids", async (t) => {
  await geometry();
  const me = world();
  me.agent("T1");
  const w = await me.go(t, { modules: FIVE });
  const m = await rail(w);
  down(m, "vault", centerY(4));
  move(m, centerY(0));
  up(m, centerY(0));
  await w.idle();
  assert.deepEqual(storedKeys(w).at(-1)[1], ["vault", "files", "search", "changes", "git"]);
});

test("AC-SUB-20: full width and the panel toggle work with six modules", async (t) => {
  const me = world();
  me.agent("T1");
  const w = await me.go(t, { active: "subagents" });
  const m = await rail(w);
  await m.command("full");
  assert.ok(w.runs.some(([name, args]) => name === "layout.hide" && args?.id === "work"), "the work area hides");
  assert.ok(w.sets.some(([key, value]) => key === FULL_KEY && value?.px > 0), "the width before is kept");
  w.runs.length = 0;
  m.click(m.byId("rail-toggle"));
  await w.idle();
  assert.ok(w.runs.length > 0 && w.runs.every(([name]) => name.startsWith("layout.")), "the toggle runs layout commands");
});

// ---- AC-SUB-15: the badge ----

test("AC-SUB-15: the badge counts the Working subagents of the focused pane and nothing else", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1");
  me.sub("T1", "w2");
  me.sub("T1", "f1", { state: "finished" });
  me.sub("T1", "s1", { state: "stopped" });
  me.sub("T1", "i1", { state: "interrupted" });
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["2"]);
});

test("AC-SUB-15: no badge at 0, and none while the pane is not an agent", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "f1", { state: "finished" });
  me.agent("T2", { key: "zsh", name: "zsh", agent: false });
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, [], " at 0");
  w.focusOn("T2");
  m.draw();
  await tick(w);
  await badgeIs(w, m, [], " on a shell");
});

test("AC-SUB-15: 99 shows 99 and 100 shows 99+", async (t) => {
  const me = world();
  me.agent("T1");
  for (let i = 0; i < 99; i++) me.sub("T1", `n${i}`);
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["99"]);
  me.sub("T1", "n99");
  await tick(w);
  await badgeIs(w, m, ["99+"], " at 100");
});

test("AC-SUB-15 (R166): a Working subagent quiet for 10 minutes is left out of the count", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1");
  me.sub("T1", "q1", { ago: 12 * 60_000 });
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["1"]);
});

test("AC-SUB-15: the number is the same with the panel hidden and with each module shown", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1");
  me.sub("T1", "w2");
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["2"]);
  for (const over of [{ hidden: true }, ...SIX.map((active) => ({ hidden: false, active }))]) {
    w.setLayout(over);
    await tick(w);
    await badgeIs(w, m, ["2"], ` with ${JSON.stringify(over)}`);
  }
});

test("AC-SUB-15: the rail number equals the module's Working number", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1");
  me.sub("T1", "w2");
  me.sub("T1", "w3");
  me.sub("T1", "f1", { state: "finished" });
  const w = await me.go(t, { active: "subagents" });
  const r = await rail(w);
  const s = await mountSubagents(w);
  s.draw();
  await w.idle();
  await tick(w);
  s.draw();
  await badgeIs(w, r, ["3"]);
  assert.ok(s.texts().includes("Working · 3"), "the module counts the same rows");
});

test("AC-SUB-1 (rail): the count follows the focus at once, and a late answer of the first pane is dropped", async (t) => {
  const me = world();
  me.agent("T1");
  me.agent("T2", { pid: 4343 });
  me.sub("T1", "a1");
  me.sub("T1", "a2");
  me.sub("T2", "b1");
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["2"]);
  me.sub("T1", "a3");
  const hold = me.d.hold("exec", ([, args]) => args?.[5] === "sess-T1");
  await tick(w);
  assert.equal(hold.hits.length, 1, "pane T1's list answer is held back");
  w.focusOn("T2");
  m.draw();
  await w.idle();
  hold.release();
  await w.idle();
  for (let i = 0; i < 3; i++) {
    await tick(w);
    m.draw();
    assert.notDeepEqual(badge(m), ["3"], "the held answer of T1 is never drawn once the focus is on T2");
  }
  await badgeIs(w, m, ["1"]);
});

test("AC-SUB-15: the rail reads the list only, never a transcript, and asks again every RAIL_MS", async (t) => {
  const lib = await load("lib/subagents.js");
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1");
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["1"]);
  assert.ok(w.slept.includes(lib.RAIL_MS), `the rail sleeps RAIL_MS (${lib.RAIL_MS})`);
  await tick(w, lib.RAIL_MS);
  assert.deepEqual(readsOf(me.d), [], "no transcript is read by the rail");
  assert.deepEqual(me.d.refused.filter((r) => !/exec "git"/.test(r)), [], "only allowed calls were made");
});

// ---- AC-SUB-16 and 17: the notice ----

test("AC-SUB-16: one subagent that goes from Working to Finished posts one notice with its type, description and action", async (t) => {
  const me = world();
  me.agent("T1");
  const sa = me.sub("T1", "w1", { type: "Explore", description: "Map the old module" });
  me.sub("T1", "w2");
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["2"]);
  assert.equal(w.counts.toast, 0, "the first read posts nothing");
  finish(sa);
  await tick(w);
  await badgeIs(w, m, ["1"]);
  assert.equal(w.counts.toast, 1);
  const [toast] = notices(w);
  assert.equal(toast.title, "Explore finished");
  assert.equal(toast.body, "Map the old module");
  assert.equal(toast.level, "info");
  assert.equal(toast.action.name, "sh-rail.show-subagents");
  await tick(w);
  await tick(w);
  assert.equal(w.counts.toast, 1, "the same finish is not posted again");
});

test("AC-SUB-16: several that finish in one cycle make one notice with the count and no body", async (t) => {
  const me = world();
  me.agent("T1");
  const subs = ["w1", "w2", "w3"].map((id) => me.sub("T1", id));
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["3"]);
  for (const sa of subs) finish(sa);
  await tick(w);
  await badgeIs(w, m, []);
  assert.equal(w.counts.toast, 1);
  const [toast] = notices(w);
  assert.equal(toast.title, "3 subagents finished");
  assert.ok(toast.body == null, "no body for several");
  assert.equal(toast.action.name, "sh-rail.show-subagents");
});

test("AC-SUB-17: what had already finished at the first read posts nothing", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "f1", { state: "finished" });
  me.sub("T1", "w1");
  me.sub("T1", "s1", { state: "stopped" });
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["1"]);
  for (let i = 0; i < 3; i++) await tick(w);
  assert.equal(w.counts.toast, 0);
});

test("AC-SUB-17: Stopped and Interrupted post none", async (t) => {
  const me = world();
  me.agent("T1");
  const stopped = me.sub("T1", "w1");
  const quitter = me.sub("T1", "w2");
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["2"]);
  rewriteMeta(stopped, { stoppedByUser: true });
  w.fx.touch(quitter.metaFile, me.start - 3_700_000);
  w.fx.touch(quitter.logFile, me.start - 3_700_000);
  await tick(w);
  await badgeIs(w, m, []);
  for (let i = 0; i < 2; i++) await tick(w);
  assert.equal(w.counts.toast, 0);
});

test("AC-SUB-17 (R161): a finish in a pane that is not focused posts nothing, and a change of focus posts nothing for what finished meanwhile", async (t) => {
  const me = world();
  me.agent("T1");
  me.agent("T2", { pid: 4343 });
  const a = me.sub("T1", "a1");
  const b = me.sub("T2", "b1");
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["1"]);
  finish(b);
  await tick(w);
  await tick(w);
  assert.equal(w.counts.toast, 0, "T2 is not the focused pane");
  w.focusOn("T2");
  m.draw();
  await tick(w);
  await badgeIs(w, m, []);
  assert.equal(w.counts.toast, 0, "the first read of T2 posts nothing for what had finished");
  finish(a);
  w.focusOn("T1");
  m.draw();
  await tick(w);
  await badgeIs(w, m, []);
  await tick(w);
  assert.equal(w.counts.toast, 0, "a1 finished while the focus was elsewhere: no notice on coming back");
});

test("AC-SUB-16: show-subagents selects and shows when hidden, selects when another module is shown, and does nothing when shown; it never hides", async (t) => {
  for (const [name, opts, want] of [
    ["panel hidden", { active: "files", hidden: true }, [["layout.select", { stack: "side-body", child: "subagents" }], ["layout.show", { id: "side-panel" }]]],
    ["another module shown", { active: "files" }, [["layout.select", { stack: "side-body", child: "subagents" }]]],
    ["already shown", { active: "subagents" }, []],
  ]) {
    const me = world();
    me.agent("T1");
    const w = await me.go(t, opts);
    const m = await rail(w);
    await m.command("show-subagents");
    assert.deepEqual(w.runs, want, name);
    await m.command("show-subagents");
    assert.ok(w.runs.every(([n]) => n !== "layout.hide" && n !== "layout.toggle"), `${name}: never a hide`);
    w.close();
  }
});

// ---- AC-SUB-19: the rail reads nothing when it must not ----

async function quietOver(t, { setup, layout, focus = "T1", visible = true }) {
  const me = world();
  me.agent("T1");
  me.agent("T2", { key: "zsh", name: "zsh", agent: false });
  me.sub("T1", "w1");
  const w = await me.go(t, { ...layout, focus, visible });
  setup?.(w);
  const m = await mountRail(w);
  m.draw();
  for (let i = 0; i < 3; i++) await tick(w);
  m.draw();
  return { me, w, m };
}

test("AC-SUB-19: window not visible, or checking: the rail reads nothing over three ticks, then reads when allowed", async (t) => {
  const hidden = await quietOver(t, { visible: false });
  assert.equal(hostCalls(hidden.me.d), 0, "window not visible");
  hidden.w.setVisible(true);
  await tick(hidden.w);
  await hidden.w.idle();
  assert.ok(hostCalls(hidden.me.d) > 0, "visible: it reads");
  hidden.w.close();
  const checking = await quietOver(t, { setup: (w) => { w.checking = true; } });
  assert.equal(hostCalls(checking.me.d), 0, "checking");
  checking.w.checking = false;
  await tick(checking.w);
  await checking.w.idle();
  assert.ok(hostCalls(checking.me.d) > 0, "not checking: it reads");
});

test("AC-SUB-19 (R170): a layout with no Subagents module makes the rail read nothing", async (t) => {
  const { me, m, w } = await quietOver(t, { layout: { modules: FIVE } });
  assert.equal(hostCalls(me.d), 0);
  assert.equal(m.byId("rail-subagents"), null);
  w.close();
});

test("AC-SUB-19: no terminal, no agent in the pane, or another machine: the rail reads nothing", async (t) => {
  for (const [name, opts] of [["no focused terminal", { focus: null }], ["a shell pane", { focus: "T2" }]]) {
    const { me, w } = await quietOver(t, opts);
    assert.equal(hostCalls(me.d), 0, name);
    w.close();
  }
  const remote = await quietOver(t, { setup: (w) => w.remoteSpace("s1") });
  assert.equal(hostCalls(remote.me.d), 0, "another machine");
  assert.deepEqual(badge(remote.m), []);
});

// ---- R177 (M1): the notice baseline belongs to the followed pane ----

const awayAndBack = async (t, { away, hideWindow = false }) => {
  const me = world();
  me.agent("T1");
  me.agent("T2", { pid: 4343, key: "zsh", name: "zsh", agent: false });
  const x = me.sub("T1", "x1", { description: "Left alone" });
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["1"]);
  if (hideWindow) w.setVisible(false);
  away(w, me);
  m.draw();
  await tick(w);
  finish(x);
  await tick(w);
  await tick(w);
  w.focusOn("T1");
  m.draw();
  if (hideWindow) w.setVisible(true);
  await tick(w);
  await badgeIs(w, m, []);
  await tick(w);
  return w;
};

test("R177 (M1): Working in pane A, focus on a plain shell, A's subagent finishes meanwhile, focus back to A: no notice", async (t) => {
  const w = await awayAndBack(t, { away: (world) => world.focusOn("T2") });
  assert.equal(w.counts.toast, 0);
});

test("R177 (M1): the same when the pane in between is in a remote space", async (t) => {
  const w = await awayAndBack(t, { away: (world, me) => {
    world.world.spaces = [...world.world.spaces, { id: "s2", index: 1, name: "far", named: true, folder: "/fakehome", machine: "other-mac", branch: null, active: false, status: null, tabs: [] }];
    world.setFocus("T2", { space: "s2", cwd: null });
    assert.ok(me);
  } });
  assert.equal(w.counts.toast, 0);
});

test("R177 (M1): the same when the window is hidden while the focus moves away and back", async (t) => {
  const w = await awayAndBack(t, { away: (world) => world.focusOn("T2"), hideWindow: true });
  assert.equal(w.counts.toast, 0);
});

test("R177 (M1): a words cycle for the same pane keeps the baseline, so a finish seen across it still posts its notice", async (t) => {
  const me = world();
  me.agent("T1");
  const x = me.sub("T1", "x1", { type: "Explore", description: "Seen across" });
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["1"]);
  me.d.forget("T1");
  await tick(w);
  finish(x);
  await tick(w);
  assert.equal(w.counts.toast, 0, "the words cycle posts nothing");
  me.d.terminal("T1", { pid: 4242, cwd: "/fakehome/work/app", name: "claude" });
  await tick(w);
  await badgeIs(w, m, []);
  assert.equal(w.counts.toast, 1);
  assert.equal(notices(w)[0].title, "Explore finished");
});

// ---- Delivery 1b (R180, R181, AC-SUB-24): the SubagentStop hook's end records ----

const endRecord = (me, sessionId, id, at, type = "general-purpose") => {
  const dir = join(me.fx.home, ".local", "state", "slate-herdr", "subagents");
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, `${sessionId}.jsonl`), `${JSON.stringify({ v: 1, agent_id: id, agent_type: type, at })}\n`);
};

test("AC-SUB-24: a meta with no finished and an end record drops the badge and posts exactly one notice, and the same id later posts nothing more", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1", { type: "Explore", description: "Ended by the hook" });
  me.sub("T1", "w2");
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["2"]);
  endRecord(me, "sess-T1", "w1", me.start + 1000, "Explore");
  await tick(w);
  await badgeIs(w, m, ["1"]);
  assert.equal(w.counts.toast, 1);
  const [toast] = notices(w);
  assert.equal(toast.title, "Explore finished");
  assert.equal(toast.body, "Ended by the hook");
  assert.equal(toast.action.name, "sh-rail.show-subagents");
  endRecord(me, "sess-T1", "w1", me.start + 9000, "Explore");
  await tick(w);
  await tick(w);
  assert.equal(w.counts.toast, 1, "a second record of the same id posts nothing");
  await badgeIs(w, m, ["1"]);
});

test("AC-SUB-24: a record for an id with no meta changes nothing", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1");
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["1"]);
  endRecord(me, "sess-T1", "ghost", me.start + 1000);
  await tick(w);
  await tick(w);
  await badgeIs(w, m, ["1"]);
  assert.equal(w.counts.toast, 0);
});

test("AC-SUB-24: an end record that was there at the first read posts nothing, and no record file behaves as in delivery 1", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1");
  me.sub("T1", "w2");
  endRecord(me, "sess-T1", "w1", me.start - 1000);
  const w = await me.go(t);
  const m = await rail(w);
  await badgeIs(w, m, ["1"]);
  await tick(w);
  assert.equal(w.counts.toast, 0, "what had ended before the first read posts nothing");
  const plain = world();
  plain.agent("T1");
  plain.sub("T1", "w1");
  const w2 = await plain.go(t);
  const m2 = await rail(w2);
  for (let i = 0; i < 3; i++) await tick(w2);
  await badgeIs(w2, m2, ["1"]);
  assert.equal(w2.counts.toast, 0, "with no record file a quiet Working row stays Working");
});
