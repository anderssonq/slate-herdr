// Live-cx tests of the horizontal session map of the Agents module (plan AG.16; rulings R258, R261 to R267), through the mounted module
// mods/sh-subagents/main.js. What is asserted is what the map paints and draws. Every text is invented.
//
// CONTRACT these tests rely on: the map is an element with the id `ag-map`, between the view buttons and the list "ag-timeline", with its
// height as a numeric h(); its boxes `ag-map-b-<i>` (i from 0, the branches) and `ag-map-t-<n>` (the turn number) and its words are inside it.
// Its width comes from on_size_change (or is fixed). Each group of mapOps is one stroke path, in px from the left and top of the map.
// The timeline object has `map`.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { paints } from "./support/agents-graph-kit.js";
import { fixture, deps, stage, pane, mountSubagents, toolUse } from "./support/subagents-kit.js";
import { writeMain, human, reply, agentCall, result } from "./support/agents-kit.js";

const CWD = "/fakehome/work/app";
// Just after a minute begins: the timeline is built again in a new minute, and the quiet cycles of a test must stay in one.
const START = Math.floor(Date.now() / 60_000) * 60_000 + 2000;
const FG = "c:foreground";
const MUTED = "c:muted";
// The width the map is told it has: the narrow panel less its padding.
const WIDTH = 476;
const MAIN_Y = 24;

let current = null;
const test = (name, fn) => nodeTest(name, async (t) => {
  current = null;
  await fn(t);
  if (current) assert.deepEqual(current.errors.map((e) => String(e?.message ?? e)), [], "no error thrown inside a cx task or a handler");
});

// ---- the scroll handles: every new() is its own object that records each call made on it ----

let instrumented = false;
function instrument() {
  if (instrumented) return;
  instrumented = true;
  globalThis.__herdsidianStubs["gpui-base"].VirtualListScrollHandle = {
    new: () => {
      const log = [];
      return new Proxy({}, { get: (_t, key) => (key === "log" ? log : key === "then" || typeof key === "symbol" ? undefined
        : (...args) => { log.push([key, args]); return globalThis.__herdsidianAnything(); }) });
    },
  };
}

// ---- the world of a test ----

// Seconds before START.
const ago = (s) => START - s * 1000;
const turn = (n, s) => human({ text: `ask[${n}] invented question`, at: ago(s) });
const step = (id, name, input, s) => [reply({ at: ago(s), content: [toolUse(id, name, input)] }), result({ toolUseId: id, at: ago(s) + 100 })];
const bash = (id, command, s) => step(id, "Bash", { command }, s);
const launch = (id, s) => agentCall(`toolu_${id}`, { at: ago(s), description: `Job[${id}]` });

// state: working | finished | stopped. It starts `from` and ends (or was last active) `to` seconds before START.
function subagent(fx, sess, id, { state = "finished", from, to }) {
  const flags = { finished: { finished: true }, stopped: { stoppedByUser: true, finished: true } }[state] ?? {};
  const made = fx.subagent(sess, id, { meta: { description: `Job[${id}]`, ...flags }, lines: [], metaMs: ago(from), logMs: ago(from) });
  // The first time sets the birth of the files (macOS lowers it with an older mtime), the second their last activity.
  for (const file of [made.metaFile, made.logFile]) fx.touch(file, ago(to));
}

// Three turns; in turn 1 a Finished and a Stopped subagent that overlap, in turn 3 a Working one.
const session = () => ({
  status: "working",
  lines: [turn(1, 900), launch("f1", 890), launch("k1", 880), turn(2, 600), bash("s2", "cmd two", 590), turn(3, 310), launch("w1", 300)],
  subs: [["f1", { from: 890, to: 650 }], ["k1", { state: "stopped", from: 880, to: 640 }], ["w1", { state: "working", from: 300, to: 5 }]],
});

async function scene(t, { lines, subs = [], status = "done", wide = false, width = WIDTH }) {
  const fx = fixture(), d = deps(fx);
  d.terminal("T1", { pid: 4242, cwd: CWD });
  const sess = fx.session({ pid: 4242, sessionId: "sess-T1", cwd: CWD, startedAt: ago(3600) });
  writeMain(fx, sess, lines.flat());
  for (const [id, opts] of subs) subagent(fx, sess, id, opts);
  const w = await stage({ fx, deps: d, start: START });
  instrument();
  t.after(() => { w.close(); fx.remove(); });
  w.setPanes([{ ...pane({ pane: "p1", terminal: "T1", cwd: CWD }), status }]);
  w.setFocus("T1");
  w.state.layout.children.find((c) => c.id === "work").hidden = wide;
  current = w;
  const m = await mountSubagents(w);
  // As the app does once the elements have a size.
  const measure = () => {
    for (const node of w.k.walk(m.tree)) if (node.calls.some(([name]) => name === "on_size_change")) m.fire(node, "on_size_change", { width, height: 140 });
  };
  const settle = async () => { m.draw(); measure(); await w.idle(); m.draw(); };
  const tick = async (ms = 2000) => { w.clock.advance(ms); await w.pass(w.waiting.length, { advance: false }); m.draw(); };
  for (let i = 0; i < 20 && !(m.list("ag-timeline") && m.keys("ag-timeline").length); i++) { await settle(); await tick(); }
  // The reads for the totals go on for some cycles.
  for (let i = 0; i < 3; i++) { await tick(); await settle(); }
  const keys = () => m.keys("ag-timeline");
  const click = async (id) => { assert.ok(m.byId(id), `the element ${id} is drawn`); m.click(m.byId(id)); await settle(); };
  const press = async (key) => { m.press("ag-timeline", key); await settle(); };
  return { w, m, settle, tick, keys, click, press };
}

// ---- reading the map ----

const mapNode = (v) => {
  const map = v.m.byId("ag-map");
  assert.ok(map, "the map (ag-map) is drawn");
  return map;
};
const nodesOf = (v, node = v.m.tree) => v.w.k.walk(node);
const boxes = (v, kind) => nodesOf(v).filter((n) => typeof n.nodeId === "string" && n.nodeId.startsWith(`ag-map-${kind}-`));
const tipOf = (node) => node.calls.find(([name]) => name === "tooltip")?.[1][0];
const boxOf = (v, title) => {
  const box = boxes(v, "b").find((n) => String(tipOf(n)).startsWith(`${title} · `));
  assert.ok(box, `the box of ${title}: ${boxes(v, "b").map(tipOf).join(" / ")}`);
  return box;
};
const words = (v) => v.m.texts(mapNode(v)).find((s) => s.includes("subagent")) ?? "";

// The paints of the map: { width, ink, points, dashed, curved, main }. Every op is checked on the way.
function strokes(v) {
  return paints(mapNode(v)).map(({ path, background }) => {
    assert.equal(path.mode, "stroke", "the map is strokes");
    const points = [];
    let at = null, pieces = 0, curved = false;
    for (const [op, ...n] of path.ops) {
      assert.ok(["move_to", "line_to", "curve_to"].includes(op), `an op of the map: ${op}`);
      assert.ok(n.every(Number.isFinite), `every number is finite: ${op} ${n.join(" ")}`);
      for (let i = 0; i < n.length; i += 2) points.push([n[i], n[i + 1]]);
      if (op === "curve_to") curved = true;
      if (op === "line_to" && Math.abs(n[1] - at[1]) < 0.5 && Math.abs(n[0] - at[0]) <= 8) pieces++;
      at = [n[0], n[1]];
    }
    assert.ok(background === FG || background === MUTED, `ink ${background}`);
    for (const [x, y] of points) assert.ok(x >= -0.5 && x <= WIDTH + 0.5 && y >= -0.5 && y <= 142.5, `inside the map: ${x}, ${y}`);
    return {
      width: path.width, ink: background, points, curved, dashed: path.dash !== null || pieces >= 3,
      main: points.every(([, y]) => Math.abs(y - MAIN_Y) < 0.5),
    };
  });
}

const kindOf = (s) => (s.main ? "main" : `${s.width} ${s.ink} ${s.dashed ? "dashed" : "solid"}`);

// ---- R258: the rows ----

test("R258: no timeline row paints or has a lane column, and the timeline has no graph", async (t) => {
  const v = await scene(t, session());
  mapNode(v);
  assert.ok(v.keys().length >= 6, v.keys().join(" "));
  for (const key of v.keys()) assert.deepEqual(paints(v.m.row("ag-timeline", key)), [], `${key} paints nothing`);
  assert.equal(v.m.view.model(Date.now(), v.m.view.sections()).timeline.graph, undefined);
});

test("R258: the map is drawn once, between the view buttons and the list, narrow and full width", async (t) => {
  for (const wide of [false, true]) {
    const v = await scene(t, { ...session(), wide });
    const all = nodesOf(v);
    assert.equal(all.filter((n) => n.nodeId === "ag-map").length, 1, "one map");
    const map = all.indexOf(mapNode(v));
    assert.ok(all.indexOf(v.m.byId("ag-view-timeline")) < map, "after the view buttons");
    assert.ok(map < all.indexOf(v.m.list("ag-timeline")), "before the list");
    assert.ok(!nodesOf(v, mapNode(v)).includes(v.m.list("ag-timeline")), "the list is not inside it");
    assert.equal(paints(v.m.tree).length, paints(mapNode(v)).length, "nothing else paints");
  }
});

test("R258: no map in the Subagents view, and it is back with the Timeline", async (t) => {
  const v = await scene(t, session());
  mapNode(v);
  await v.click("ag-view-subagents");
  assert.equal(v.m.byId("ag-map"), null);
  assert.deepEqual(boxes(v, "b"), []);
  await v.click("ag-view-timeline");
  mapNode(v);
});

test("R258: no map with no subagent", async (t) => {
  const some = await scene(t, session());
  mapNode(some);
  const v = await scene(t, { lines: [turn(1, 900), bash("s1", "cmd one", 890)] });
  assert.equal(v.m.byId("ag-map"), null);
  assert.deepEqual([...boxes(v, "b"), ...boxes(v, "t")], []);
  assert.deepEqual(paints(v.m.tree), []);
});

// ---- the paints ----

test("R262 / R265: one main stroke and one for each branch style, in two inks, in a map of its height", async (t) => {
  const v = await scene(t, session());
  const all = strokes(v);
  assert.deepEqual(all.map(kindOf).sort(), [`1.5 ${FG} solid`, `1.5 ${MUTED} dashed`, `1.5 ${MUTED} solid`, "main"].sort());
  const main = all.find((s) => s.main);
  assert.equal(main.width, 2.5);
  assert.equal(main.ink, FG);
  const xs = main.points.map(([x]) => x);
  assert.deepEqual([Math.min(...xs), Math.max(...xs)], [12, WIDTH - 12], "from inset to inset");
  // The two of turn 1 overlap (2 lanes), the Working one starts when both have ended.
  const lanes = new Set(all.filter((s) => !s.main).flatMap((s) => s.points.map(([, y]) => y)));
  assert.ok(lanes.has(MAIN_Y + 22) && lanes.has(MAIN_Y + 44), `two lanes: ${[...lanes]}`);
  assert.ok(mapNode(v).calls.some(([name, args]) => name === "h" && args[0] === 34 + 22 * 2 + 20), "34 + 22 x lanes + 20 px");
});

// ---- R264: the words ----

test("R264: the words say the duration, the subagents and how many ran at once", async (t) => {
  const v = await scene(t, session());
  assert.match(words(v), /^\S.* · 3 subagents · 2 at once$/);
});

test("R264: one subagent is in the singular, with no `at once`", async (t) => {
  const v = await scene(t, { lines: [turn(1, 900), launch("f1", 890)], subs: [["f1", { from: 890, to: 650 }]] });
  assert.match(words(v), /^\S.* · 1 subagent$/);
});

// ---- R266: the boxes and their presses ----

test("R266: each branch and each turn has a box with an id, a tooltip and a press", async (t) => {
  const v = await scene(t, session());
  mapNode(v);
  assert.deepEqual(boxes(v, "b").map((n) => n.nodeId).sort(), ["ag-map-b-0", "ag-map-b-1", "ag-map-b-2"]);
  assert.deepEqual(boxes(v, "t").map((n) => n.nodeId).sort(), ["ag-map-t-1", "ag-map-t-2", "ag-map-t-3"]);
  assert.match(tipOf(boxOf(v, "Job[f1]")), /^Job\[f1\] · Finished · [^\n]+$/);
  assert.match(tipOf(boxOf(v, "Job[k1]")), /^Job\[k1\] · Stopped · [^\n]+$/);
  assert.match(tipOf(boxOf(v, "Job[w1]")), /^Job\[w1\] · Working · [^\n]+$/);
  for (const n of [1, 2, 3]) assert.equal(tipOf(v.m.byId(`ag-map-t-${n}`)), `Turn ${n}`);
  const inside = nodesOf(v, mapNode(v));
  for (const box of [...boxes(v, "b"), ...boxes(v, "t")]) {
    assert.ok(inside.includes(box), `${box.nodeId} is in the map`);
    assert.ok(box.onClick || box.calls.some(([name]) => name === "on_mouse_down"), `${box.nodeId} takes a press`);
  }
});

test("R266: a press on a branch opens the same detail as a press on its card; no map under it in the narrow panel", async (t) => {
  const v = await scene(t, session());
  await v.press("c:f1");
  assert.ok(v.m.byId("sub-back"), "the detail of the card");
  const byCard = v.m.texts();
  await v.click("sub-back");
  await v.click(boxOf(v, "Job[f1]").nodeId);
  assert.ok(v.m.byId("sub-back"), "a detail");
  assert.deepEqual(v.m.texts(), byCard, "the same detail");
  assert.equal(v.m.byId("ag-map"), null, "no map under a detail");
  await v.click("sub-back");
  mapNode(v);
});

test("R265 / R266: at full width the branch pressed is 2.5 px, and the map stays", async (t) => {
  const v = await scene(t, { ...session(), wide: true });
  const thick = () => strokes(v).filter((s) => !s.main && s.width === 2.5);
  assert.deepEqual(thick(), [], "nothing is selected");
  await v.click(boxOf(v, "Job[f1]").nodeId);
  assert.ok(v.m.texts().join(" ").includes("Job[f1]") && (v.m.byId("sub-result") || v.m.byId("sub-tab-result")), "the detail of f1");
  assert.equal(thick().length, 1, "one strong stroke");
  assert.ok(thick()[0].curved, "a branch");
  assert.equal(strokes(v).filter((s) => s.main).length, 1);
});

test("R266: a press on a turn number scrolls the list to that turn and unfolds nothing", async (t) => {
  const lines = [...session().lines, turn(4, 100), bash("s4", "cmd four", 90)];
  const v = await scene(t, { ...session(), status: "done", lines, subs: session().subs.slice(0, 2) });
  mapNode(v);
  const list = v.m.list("ag-timeline");
  const handle = list.calls.find(([name]) => name === "track_scroll")[1][0];
  const before = v.keys();
  assert.ok(!before.includes("c:f1"), `turn 1 is folded: ${before.join(" ")}`);
  for (const n of [1, 3]) {
    handle.log.length = 0;
    await v.click(`ag-map-t-${n}`);
    const scrolls = handle.log.filter(([name]) => name === "scroll_to_item");
    assert.equal(scrolls.length, 1, `one scroll: ${handle.log.map(([name]) => name).join(" ")}`);
    assert.equal(scrolls[0][1][0], before.indexOf(`t:${n}`), `to the header of turn ${n}`);
  }
  assert.deepEqual(v.keys(), before, "nothing is unfolded");
  assert.equal(v.m.byId("sub-back"), null, "no detail");
});

// ---- R271: the turn numbers never overlap ----

// `count` turns, 20 s each, and one subagent in the first so that there is a map.
const manyTurns = (count) => ({
  lines: Array.from({ length: count }, (_, i) => [turn(i + 1, (count - i) * 20), ...(i === 0 ? [launch("f1", count * 20 - 1)] : [])]).flat(),
  subs: [["f1", { from: count * 20 - 1, to: count * 20 - 10 }]],
});

const px = (node, name) => node.calls.find(([call, args]) => call === name && typeof args[0] === "number")?.[1][0];
const numbersOf = (v) => v.m.texts(mapNode(v)).filter((s) => /^\d+$/.test(s)).map(Number).sort((a, b) => a - b);

// The drawn turn numbers, left to right: each with its turn, its left and its width.
function tickBoxes(v) {
  mapNode(v);
  return boxes(v, "t").map((node) => ({ node, n: Number(node.nodeId.slice("ag-map-t-".length)), left: px(node, "left"), w: px(node, "w") }))
    .sort((a, b) => a.left - b.left || a.n - b.n);
}

for (const width of [348, 476]) {
  for (const count of [19, 25, 40, 120]) {
    test(`R271: ${count} turns at ${width} px: no number is on another, the newest and the +n mark are drawn`, async (t) => {
      const v = await scene(t, { ...manyTurns(count), width });
      const drawn = tickBoxes(v);
      const at = drawn.map((b) => `${b.n}@${Math.round(b.left * 10) / 10}`).join(" ");
      assert.ok(drawn.length >= 3, `numbers are drawn: ${at}`);
      for (let i = 1; i < drawn.length; i++) assert.ok(drawn[i].left - drawn[i - 1].left >= 22 - 1e-6, `${drawn[i - 1].n} and ${drawn[i].n} are 22 px apart: ${at}`);
      assert.deepEqual(drawn.map((b) => b.n), drawn.map((b) => b.n).sort((a, b) => a - b), "in turn order");
      assert.equal(drawn.at(-1).n, count, `the newest is drawn: ${at}`);
      for (const b of drawn) assert.ok(b.left >= 0 && b.left + b.w <= width + 1e-6, `${b.n} is inside the map`);
      // A number with no box is not drawn, and a box shows its number.
      assert.deepEqual(numbersOf(v), drawn.map((b) => b.n).sort((a, b) => a - b));

      const text = `+${count - 18}`;
      const mark = nodesOf(v, mapNode(v)).slice(1).find((n) => px(n, "left") === 0 && v.m.texts(n).includes(text));
      assert.ok(mark, `${text} is drawn at the left edge`);
      const w = px(mark, "w");
      // 11 px digits are about 6 px each; with no stated width the box is as wide as its text.
      assert.ok(w === undefined || w >= 6 * text.length, `the box of ${text} is as wide as its text: ${w} px`);
      assert.ok(drawn[0].left >= (w ?? 6 * text.length) - 1e-6, `the first number starts after ${text}: ${at}`);
    });
  }
}

test("R271: with 5 turns every number is drawn", async (t) => {
  for (const width of [348, 476]) {
    const v = await scene(t, { ...manyTurns(5), width });
    assert.deepEqual(tickBoxes(v).map((b) => b.n), [1, 2, 3, 4, 5], `${width} px`);
    assert.deepEqual(numbersOf(v), [1, 2, 3, 4, 5], `${width} px`);
  }
});

// ---- R272: stubs at one place ----

// `count` subagents launched at the same moment: 4 take a lane each, the others are stubs at the same x.
const together = (count) => {
  const ids = Array.from({ length: count }, (_, i) => `s${String(i).padStart(2, "0")}`);
  return { lines: [turn(1, 900), ...ids.map((id) => launch(id, 800))], subs: ids.map((id) => [id, { from: 800, to: 500 }]) };
};
const branchesOf = (v) => v.m.view.model(Date.now(), v.m.view.sections()).timeline.map.branches;
const pressable = (node) => Boolean(node.onClick) || node.calls.some(([name]) => name === "on_mouse_down");

test("R272: stubs within 8 px share one box, with their count and no press", async (t) => {
  const v = await scene(t, together(12));
  mapNode(v);
  const branches = branchesOf(v);
  const stubs = branches.flatMap((b, i) => (b.stub ? [i] : []));
  assert.equal(stubs.length, 8, "the fixture has 8 stubs");
  const own = branches.flatMap((b, i) => (b.stub ? [] : [`ag-map-b-${i}`]));
  assert.deepEqual(boxes(v, "b").map((n) => n.nodeId).sort(), own.sort(), "a box for each branch with a lane, none for a stub");
  for (const box of boxes(v, "b")) assert.ok(pressable(box), `${box.nodeId} takes a press`);
  const shared = boxes(v, "more");
  assert.deepEqual(shared.map((n) => n.nodeId), [`ag-map-more-${stubs[0]}`], "one box, named by its first stub");
  assert.equal(tipOf(shared[0]), "8 more subagents started here");
  assert.ok(!pressable(shared[0]), "no press");
  assert.ok(nodesOf(v, mapNode(v)).includes(shared[0]), "in the map");
});

test("R272: a single stub keeps its own box, tooltip and press", async (t) => {
  const v = await scene(t, together(5));
  mapNode(v);
  const branches = branchesOf(v);
  const at = branches.findIndex((b) => b.stub);
  assert.equal(branches.filter((b) => b.stub).length, 1, "the fixture has one stub");
  assert.equal(boxes(v, "b").length, 5);
  assert.deepEqual(boxes(v, "more"), []);
  const box = v.m.byId(`ag-map-b-${at}`);
  assert.equal(tipOf(box), branches[at].tip);
  assert.match(tipOf(box), /^Job\[s\d\d\] · Finished · /);
  await v.click(`ag-map-b-${at}`);
  assert.ok(v.m.byId("sub-back"), "a detail");
  assert.ok(v.m.texts().join(" ").includes(branches[at].title), "of that subagent");
});

// ---- R267: the cost, and no write ----

test("R267: quiet cycles keep the same map object, notify nothing, and nothing is written", async (t) => {
  const v = await scene(t, session());
  const map = () => v.m.view.model(Date.now(), v.m.view.sections()).timeline.map;
  const before = map();
  assert.ok(before !== null && typeof before === "object", "the timeline has its map");
  const notifies = v.w.counts.cxNotify;
  for (let i = 0; i < 3; i++) await v.tick();
  assert.equal(map(), before, "the same object");
  assert.equal(v.w.counts.cxNotify, notifies, "nothing notified");
  await v.click("ag-map-t-1");
  await v.click(boxOf(v, "Job[f1]").nodeId);
  assert.deepEqual(v.w.sets, [], "nothing stored or shared");
  assert.equal(v.w.writes.length, 0);
  assert.equal(v.w.clipboard.length, 0);
});
