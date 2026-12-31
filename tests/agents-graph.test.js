// The session map (mods/sh-subagents/agents-graph.js, plan AG.16; rulings R259 to R265): time to x, the ticks, the branch and the lane of each
// subagent, the words, and the paths in px. Pure: no gpui, no host. The module is loaded inside each test. The expected numbers come from the
// formulas of the rulings, written again here.
// Choices, where a ruling is not exact:
//   C1  The first span starts at the first agent start when that is earlier than turn 1; the tick of turn 1 is then at its own time.
//   C2  A turn with no time is no span and no tick. With no turn at all there is one span and no tick.
//   C3  D = 0: equal shares. A time on a border is in the newest span that starts there.
//   C4  x0 and x1 are final: they include MIN_W. At the right edge x0 moves left (0.98 to 1).
//   C5  Lanes: the ends count, so two branches that touch overlap, and a parent that ends at x0 is still there. A stub blocks no lane.
//   C6  Start order; at an equal start the input order. A parent that comes later in it is not drawn yet: from 0.
//   C7  The child of a branch on lane 4 has from 4 and is a stub on lane 4.
//   C8  words: the duration is of the whole session; n counts each agent with an id, also one with no known start; "at once" is in time, and one
//       that ends when another starts is not at once with it. A missing end counts as no time.
//   C9  Durations are in minutes, as on the cards: "<1 min", "17 min", "1 h", "1 h 5 min".
//   C10 tip: a part that is not known (no title, no end) is left out. An unknown state says "Finished". The failed state is "failed".
//   C11 mapHeight(lanes) is the export with the height of R265. A box that is too small for the map gives [].
//   C12 Paint order: fin, cut, live, then the strong branch, then main; one entry for each style and thickness, none empty.
//   C13 A stub goes 12 px to the right at most and has no bar.
//   C14 R273: `to` is the lane that a Finished branch returns to: `from`, or 0 when its parent is over (by the drawn x1) before its own x1.
import { test } from "node:test";
import assert from "node:assert/strict";

const load = () => import("../mods/sh-subagents/agents-graph.js");
async function modelOf(input) {
  const { mapOf } = await load();
  assert.equal(typeof mapOf, "function", "agents-graph.js exports mapOf");
  return mapOf(deepFreeze(input));
}
async function painter() {
  const { mapOf, mapOps, mapHeight } = await load();
  for (const [name, fn] of Object.entries({ mapOf, mapOps, mapHeight })) assert.equal(typeof fn, "function", `agents-graph.js exports ${name}`);
  return { mapOf, mapOps, mapHeight };
}

const T0 = 1_800_000_000_000;
const SEC = 1000;
const MAIN_ID = "@main";
const MIN = 1 / 18;
const SPANS = 18;
const MIN_W = 0.02;
const LANES = 4;
const EPS = 1e-9;

const at = (seconds) => T0 + seconds * SEC;
const turn = (n, seconds) => ({ n, atMs: seconds === null ? null : at(seconds) });
const agent = (id, start, end, over = {}) => ({
  id, parent: null, startMs: start === null ? null : at(start), endMs: end === null ? null : at(end), state: "finished", title: `Task ${id}`, ...over,
});
const working = (id, start, over = {}) => agent(id, start, null, { state: "working", ...over });
// One turn of 100 s: x is the second divided by 100.
const HUNDRED = { turns: [turn(1, 0)], now: at(100), selected: null };
const inHundred = (agents, over = {}) => modelOf({ ...HUNDRED, agents, ...over });

function deepFreeze(v) {
  if (v !== null && typeof v === "object") Object.values(Object.freeze(v)).forEach(deepFreeze);
  return v;
}
const near = (a, b, eps = EPS) => Math.abs(a - b) < eps;
const assertNear = (actual, expected, name) => assert.ok(near(actual, expected), `${name}: ${actual}, expected ${expected}`);
const branch = (map, id) => {
  const found = map.branches.filter((b) => b.id === id);
  assert.equal(found.length, 1, `one branch ${id}`);
  return found[0];
};
function assertBranch(map, id, expected) {
  const b = branch(map, id);
  for (const [key, value] of Object.entries(expected)) {
    if (key === "x0" || key === "x1") assertNear(b[key], value, `${id}.${key}`);
    else assert.deepEqual(b[key], value, `${id}.${key}`);
  }
}
function assertTicks(map, expected) {
  assert.deepEqual(map.ticks.map(({ x, ...rest }) => rest), expected.map(({ x, ...rest }) => rest));
  map.ticks.forEach((tick, i) => assertNear(tick.x, expected[i].x, `tick ${i}`));
}

// ---- the formulas of R260 to R263 ----

// -> { xOf(ms), ticks } for turns in time order.
function axisOf({ turns, agents, now }) {
  const timed = turns.filter((t) => t.atMs !== null);
  const starts = agents.map((a) => a.startMs).filter((ms) => ms !== null);
  const drawn = timed.slice(-SPANS);
  const edges = drawn.length > 0 ? drawn.map((t) => t.atMs) : [Math.min(...starts)];
  if (timed.length <= SPANS) edges[0] = Math.min(edges[0], ...starts);
  const k = edges.length;
  const lengths = edges.map((from, i) => (edges[i + 1] ?? now) - from);
  const total = now - edges[0];
  const shares = lengths.map((d) => (total === 0 ? 1 / k : MIN + (1 - k * MIN) * (d / total)));
  const bases = shares.map((_, i) => shares.slice(0, i).reduce((sum, s) => sum + s, 0));
  const inSpan = (i, ms) => bases[i] + (lengths[i] === 0 ? 0 : (shares[i] * (ms - edges[i])) / lengths[i]);
  const xOf = (ms) => {
    if (ms < edges[0]) return 0;
    return ms >= now ? 1 : inSpan(edges.findLastIndex((edge) => edge <= ms), ms);
  };
  const earlier = timed.length > SPANS ? [{ earlier: timed.length - SPANS, x: 0 }] : [];
  return { xOf, ticks: [...earlier, ...drawn.map((t, i) => ({ n: t.n, x: inSpan(i, t.atMs) }))] };
}

const STYLE = { working: "live", stopped: "cut", interrupted: "cut", failed: "cut" };

// -> { out: [{ id, from, lane, stub, x0, x1, style }], close }, in start order; `close`: two ends are so near that rounding decides the lane.
function branchesOf(input) {
  const { xOf } = axisOf(input);
  const out = [];
  let close = false;
  const crosses = (b, x) => {
    if (near(b.x1, x) && b.x1 !== x) close = true;
    return b.x0 <= x && b.x1 >= x;
  };
  const known = input.agents.filter((a) => a.startMs !== null);
  for (const a of known.sort((one, two) => one.startMs - two.startMs)) {
    const style = STYLE[a.state] ?? "fin";
    const start = xOf(a.startMs);
    const end = style === "live" ? 1 : Math.max(start, a.endMs === null ? start : xOf(a.endMs));
    const x0 = Math.min(start, 1 - MIN_W);
    const x1 = Math.min(1, Math.max(end, x0 + MIN_W));
    const parent = out.find((b) => b.id === a.parent);
    const from = parent && crosses(parent, x0) ? parent.lane : 0;
    // The branches come in start order, so one overlaps when it is not over at x0.
    const busy = out.filter((b) => !b.stub && crosses(b, x0)).map((b) => b.lane);
    const free = [1, 2, 3, 4].find((lane) => lane > from && !busy.includes(lane));
    out.push({ id: a.id, from, lane: free ?? LANES, stub: free === undefined, x0, x1, style });
  }
  return { out, close };
}

// ---- no map, and the shape ----

test("R259 no subagent gives null", async () => {
  for (const agents of [[], undefined, null]) assert.equal(await modelOf({ ...HUNDRED, agents }), null);
});

test("R259 the map has its five fields and each branch has the fields of R262", async () => {
  const map = await inHundred([agent("a", 10, 30)]);
  assert.deepEqual(Object.keys(map).sort(), ["branches", "lanes", "main", "ticks", "words"]);
  for (const key of ["id", "lane", "from", "x0", "x1", "style", "strong", "open", "cut", "back", "title", "tip"]) assert.ok(key in map.branches[0], key);
});

test("R258 the lane column is gone", async () => {
  const module = await load();
  for (const name of ["graphOf", "graphOps", "graphWidth"]) assert.equal(name in module, false, name);
});

// ---- time to x and the ticks (R260, R261) ----

test("R260 one turn takes the whole width, and x is linear in time", async () => {
  const map = await inHundred([agent("a", 10, 30), agent("b", 50, 75)]);
  assertTicks(map, [{ n: 1, x: 0 }]);
  assertBranch(map, "a", { x0: 0.1, x1: 0.3 });
  assertBranch(map, "b", { x0: 0.5, x1: 0.75 });
});

test("R260 of two turns the short one keeps its minimum share", async () => {
  // 1 s and 999 s: the first gets 1/18 + 16/18 * 1/1000.
  const map = await modelOf({ turns: [turn(1, 0), turn(2, 1)], agents: [agent("a", 0.5, 1), agent("b", 500.5, 1000)], now: at(1000), selected: null });
  const first = 1 / 18 + (16 / 18) * 0.001;
  assertTicks(map, [{ n: 1, x: 0 }, { n: 2, x: first }]);
  assertBranch(map, "a", { x0: first / 2, x1: first });
  assertBranch(map, "b", { x0: first + (1 - first) / 2, x1: 1 });
});

test("R260 18 turns get 1/18 each, whatever their length", async () => {
  const starts = Array.from({ length: 18 }, (_, i) => i * i * 7);
  const map = await modelOf({ turns: starts.map((s, i) => turn(i + 1, s)), agents: [agent("a", starts[4], starts[9])], now: at(5000), selected: null });
  assertTicks(map, starts.map((_, i) => ({ n: i + 1, x: i / 18 })));
  assertBranch(map, "a", { x0: 4 / 18, x1: 9 / 18 });
});

test("R260 with more than 18 turns only the newest 18 are drawn, after an `earlier` tick", async () => {
  for (const count of [19, 40]) {
    const turns = Array.from({ length: count }, (_, i) => turn(i + 1, i * 10));
    const hidden = count - 18;
    const agents = [agent("old", 0, 5), agent("across", hidden * 10 - 5, hidden * 10 + 15), agent("new", hidden * 10 + 25, hidden * 10 + 40)];
    const map = await modelOf({ turns, agents, now: at(count * 10), selected: null });
    assertTicks(map, [{ earlier: hidden, x: 0 }, ...turns.slice(hidden).map((t, i) => ({ n: t.n, x: i / 18 }))]);
    assertBranch(map, "old", { x0: 0, x1: MIN_W });
    assertBranch(map, "across", { x0: 0, x1: 1.5 / 18 });
    assertBranch(map, "new", { x0: 2.5 / 18, x1: 4 / 18 });
  }
});

test("R260 (C1) an agent that started before the first turn moves the start of the session", async () => {
  // Spans: -20 to 50 and 50 to 80.
  const map = await modelOf({ turns: [turn(1, 0), turn(2, 50)], agents: [agent("a", -20, 15)], now: at(80), selected: null });
  const first = 1 / 18 + (16 / 18) * 0.7;
  assertTicks(map, [{ n: 1, x: (first * 20) / 70 }, { n: 2, x: first }]);
  assertBranch(map, "a", { x0: 0, x1: first / 2 });
  assert.match(map.words, /^1 min · /, "100 s");
});

test("R260 a time after `now` is at 1", async () => {
  const map = await inHundred([agent("a", 50, 500), agent("b", 300, 400)]);
  assertBranch(map, "a", { x0: 0.5, x1: 1 });
  assertBranch(map, "b", { x0: 1 - MIN_W, x1: 1 });
});

test("R260 (C2) a turn with no time has no tick and no span; with no turn the session starts at the first agent", async () => {
  const map = await modelOf({ turns: [turn(0, null), turn(1, 0), turn(2, null), turn(3, 50)], agents: [agent("a", 25, 75)], now: at(100), selected: null });
  assertTicks(map, [{ n: 1, x: 0 }, { n: 3, x: 0.5 }]);
  assertBranch(map, "a", { x0: 0.25, x1: 0.75 });
  for (const turns of [[], null, undefined]) {
    const bare = await modelOf({ turns, agents: [agent("a", 0, 50), agent("b", 20, 100)], now: at(100), selected: null });
    assert.deepEqual(bare.ticks, []);
    assertBranch(bare, "a", { x0: 0, x1: 0.5 });
    assertBranch(bare, "b", { x0: 0.2, x1: 1 });
  }
});

test("R260 (C3) a turn of no length keeps its share, and a session of no length gives equal shares", async () => {
  const map = await modelOf({ turns: [turn(1, 0), turn(2, 40), turn(3, 40)], agents: [agent("a", 40, 100)], now: at(100), selected: null });
  const [one, two] = [1 / 18 + (15 / 18) * 0.4, 1 / 18];
  assertTicks(map, [{ n: 1, x: 0 }, { n: 2, x: one }, { n: 3, x: one + two }]);
  assertBranch(map, "a", { x0: one + two, x1: 1 });
  const still = await modelOf({ turns: [turn(1, 0), turn(2, 0)], agents: [agent("a", 0, 0)], now: at(0), selected: null });
  assertTicks(still, [{ n: 1, x: 0 }, { n: 2, x: 0.5 }]);
});

test("R261 the main line is the whole width, strong only when the main agent is the selected one", async () => {
  for (const [selected, strong] of [[MAIN_ID, true], ["a", false], [null, false], [undefined, false], ["main", false]]) {
    const map = await inHundred([agent("a", 10, 30)], { selected });
    assert.deepEqual(map.main, { x0: 0, x1: 1, strong }, String(selected));
  }
});

// ---- the branches (R262) ----

test("R262 each state has its style and its end", async () => {
  const cases = [
    ["finished", { style: "fin", open: false, cut: false, back: true, x1: 0.4 }],
    ["working", { style: "live", open: true, cut: false, back: false, x1: 1 }],
    ["stopped", { style: "cut", open: false, cut: true, back: false, x1: 0.4 }],
    ["interrupted", { style: "cut", open: false, cut: true, back: false, x1: 0.4 }],
    ["failed", { style: "cut", open: false, cut: true, back: false, x1: 0.4 }],
    ["invented", { style: "fin", open: false, cut: false, back: true, x1: 0.4 }],
    [undefined, { style: "fin", open: false, cut: false, back: true, x1: 0.4 }],
    ["constructor", { style: "fin", open: false, cut: false, back: true, x1: 0.4 }],
  ];
  for (const [state, expected] of cases) assertBranch(await inHundred([agent("a", 10, 40, { state })]), "a", { ...expected, x0: 0.1, lane: 1, from: 0, strong: false });
  assertBranch(await inHundred([working("a", 10, { endMs: at(40) })]), "a", { x1: 1, open: true });
});

test("R262 the branches are in start order, and an agent with no known start has none", async () => {
  const map = await inHundred([agent("c", 60, 70), agent("x", null, 50), agent("a", 10, 20), working("y", null), agent("b", 30, 40), agent("b2", 30, 35)]);
  assert.deepEqual(map.branches.map((b) => b.id), ["a", "b", "b2", "c"]);
});

test("R262 a missing or an inverted end is an end at the start, drawn MIN_W wide", async () => {
  for (const state of ["finished", "stopped", "failed"]) {
    for (const end of [null, 5, 40]) assertBranch(await inHundred([agent("a", 40, end, { state })]), "a", { x0: 0.4, x1: 0.4 + MIN_W });
  }
});

test("R262 (C4) a branch is MIN_W wide at least, inside the map", async () => {
  assertBranch(await inHundred([agent("a", 40, 41)]), "a", { x0: 0.4, x1: 0.42 });
  assertBranch(await inHundred([agent("a", 40, 43)]), "a", { x0: 0.4, x1: 0.43 });
  for (const one of [agent("a", 99, 100), agent("a", 100, null), working("a", 99.5), working("a", 100)]) assertBranch(await inHundred([one]), "a", { x0: 1 - MIN_W, x1: 1 });
});

test("R262 only the selected branch is strong", async () => {
  const agents = [agent("a", 10, 30), working("b", 20), agent("c", 40, 60, { state: "stopped" })];
  for (const selected of ["a", "b", "c", MAIN_ID, "not-here", null, undefined]) {
    const map = await inHundred(agents, { selected });
    assert.deepEqual(map.branches.map((b) => b.strong), ["a", "b", "c"].map((id) => id === selected), String(selected));
  }
});

test("R262 a nested branch leaves from the lane of its parent while that one is drawn", async () => {
  const map = await inHundred([agent("p", 10, 80), agent("n", 20, 40, { parent: "p" }), agent("m", 30, 35, { parent: "n" })]);
  assertBranch(map, "p", { from: 0, lane: 1 });
  assertBranch(map, "n", { from: 1, lane: 2 });
  assertBranch(map, "m", { from: 2, lane: 3 });
});

test("R262 a nested branch leaves from 0 when its parent has ended, has no known start or is not there", async () => {
  const ended = await inHundred([agent("p", 10, 30), agent("n", 50, 60, { parent: "p" })]);
  assertBranch(ended, "n", { from: 0, lane: 1 });
  const unknown = await inHundred([agent("p", null, 90), agent("n", 50, 60, { parent: "p" })]);
  assertBranch(unknown, "n", { from: 0, lane: 1 });
  assertBranch(await inHundred([agent("n", 50, 60, { parent: "not-here" })]), "n", { from: 0, lane: 1 });
  // C5: a parent that ends at the start of its child is still there.
  assertBranch(await inHundred([agent("p", 10, 50), agent("n", 50, 60, { parent: "p" })]), "n", { from: 1, lane: 2 });
});

test("R262 (C6) a parent that is itself, or that comes later, is not drawn yet: from 0", async () => {
  assertBranch(await inHundred([agent("a", 10, 30, { parent: "a" })]), "a", { from: 0, lane: 1 });
  const cycle = await inHundred([agent("a", 10, 60, { parent: "b" }), agent("b", 20, 50, { parent: "a" })]);
  assertBranch(cycle, "a", { from: 0, lane: 1 });
  assertBranch(cycle, "b", { from: 1, lane: 2 });
});

test("R262 the tip is the title, the state word and the duration", async () => {
  const cases = [
    [agent("a", 0, 180), "Task a · Finished · 3 min"],
    [working("a", 600), "Task a · Working · 1 h 10 min"],
    [agent("a", 0, 3600, { state: "stopped" }), "Task a · Stopped · 1 h"],
    [agent("a", 0, 119, { state: "interrupted" }), "Task a · Interrupted · 1 min"],
    [agent("a", 0, 59, { state: "failed" }), "Task a · Failed · <1 min"],
    [agent("a", 60, 0), "Task a · Finished · <1 min"],
    // C10
    [agent("a", 0, null), "Task a · Finished"],
    [agent("a", 0, 120, { state: "invented" }), "Task a · Finished · 2 min"],
    [agent("a", 0, 120, { title: "" }), "Finished · 2 min"],
    [agent("a", 0, 120, { title: null }), "Finished · 2 min"],
  ];
  for (const [one, tip] of cases) assert.equal(branch(await modelOf({ turns: [turn(1, 0)], agents: [one], now: at(4800), selected: null }), "a").tip, tip);
});

test("R262 the tip is one line, whatever the title has", async () => {
  const map = await inHundred([agent("a", 0, 70, { title: "  Write\r\n the\t\tdocs\n" }), agent("b", 0, 70, { title: "a\u0007b\u001b[31mc\u2028d\u0085e\u0000" })]);
  assert.equal(branch(map, "a").tip, "Write the docs · Finished · 1 min");
  assert.doesNotMatch(branch(map, "b").tip, /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
});

// ---- the lanes (R263) ----

test("R263 a branch takes the lowest free lane, and `lanes` is the highest one used", async () => {
  const map = await inHundred([agent("a", 10, 40), agent("b", 20, 90), agent("c", 50, 60), agent("d", 55, 95), agent("e", 70, 80)]);
  assert.deepEqual(map.branches.map((b) => b.lane), [1, 2, 1, 3, 1]);
  assert.equal(map.lanes, 3);
  assert.equal((await inHundred([agent("a", 10, 40), agent("b", 50, 60)])).lanes, 1);
});

test("R263 (C5) two branches that touch overlap, also through MIN_W", async () => {
  assert.deepEqual((await inHundred([agent("a", 10, 50), agent("b", 50, 60)])).branches.map((b) => b.lane), [1, 2]);
  assert.deepEqual((await inHundred([agent("a", 10, 50), agent("b", 50.1, 60)])).branches.map((b) => b.lane), [1, 1]);
  assert.deepEqual((await inHundred([agent("a", 10, 10), agent("b", 11, 20)])).branches.map((b) => b.lane), [1, 2], "a is drawn from 0.10 to 0.12");
});

test("R263 a nested branch is under its parent, also when a lane above is free", async () => {
  const map = await inHundred([agent("a", 10, 30), agent("p", 20, 90), agent("n", 50, 60, { parent: "p" })]);
  assertBranch(map, "p", { lane: 2 });
  assertBranch(map, "n", { from: 2, lane: 3 });
  assert.equal(map.lanes, 3);
});

test("R263 the fifth at once is a stub on lane 4, and a stub takes no lane", async () => {
  const four = ["a", "b", "c", "d"].map((id, i) => agent(id, 10 + i, 50));
  const map = await inHundred([...four, working("e", 20), working("f", 25), agent("g", 60, 70), agent("h", 61, 70), agent("i", 62, 70), agent("j", 63, 70)]);
  assert.equal(map.lanes, LANES);
  assert.deepEqual(map.branches.map((b) => b.lane), [1, 2, 3, 4, 4, 4, 1, 2, 3, 4]);
  assert.deepEqual(map.branches.map((b) => b.stub === true), [false, false, false, false, true, true, false, false, false, false]);
  assertBranch(map, "e", { from: 0, x0: 0.2, x1: 1, style: "live" });
});

test("R263 (C7) the child of a branch on lane 4 is a stub on lane 4", async () => {
  const chain = ["a", "b", "c", "d", "e"].map((id, i, ids) => agent(id, 10 + i, 50, { parent: ids[i - 1] ?? null }));
  const map = await inHundred(chain);
  assert.deepEqual(map.branches.map((b) => [b.from, b.lane, b.stub === true]), [[0, 1, false], [1, 2, false], [2, 3, false], [3, 4, false], [4, 4, true]]);
});

test("R263 60 at once stay in 4 lanes", async () => {
  const map = await inHundred(Array.from({ length: 60 }, (_, i) => working(`s${i}`, i)));
  assert.equal(map.lanes, LANES);
  assert.deepEqual(map.branches.map((b) => b.lane), Array.from({ length: 60 }, (_, i) => Math.min(i + 1, LANES)));
  assert.equal(map.branches.filter((b) => b.stub === true).length, 56);
});

// ---- the words (R264) ----

test("R264 the words: the duration, the subagents, and how many at once from 2", async () => {
  const words = async (agents, seconds, turns = [turn(1, 0)]) => (await modelOf({ turns, agents, now: at(seconds), selected: null })).words;
  assert.equal(await words([agent("a", 10, 20)], 17 * 60 + 40), "17 min · 1 subagent");
  assert.equal(await words([agent("a", 10, 20), agent("b", 30, 40)], 60), "1 min · 2 subagents");
  assert.equal(await words([agent("a", 10, 30), agent("b", 20, 40), agent("c", 25, 28), agent("d", 50, 55)], 59), "<1 min · 4 subagents · 3 at once");
  assert.equal(await words([agent("a", 10, 20), working("b", 12), working("c", 3000)], 3900), "1 h 5 min · 3 subagents · 2 at once");
  // C8
  assert.equal(await words([agent("a", 10, 20), agent("b", 20, 40)], 3600), "1 h · 2 subagents", "one ends when the other starts");
  assert.equal(await words([agent("a", 10, null), agent("b", 10, null)], 60), "1 min · 2 subagents", "no known end");
  assert.equal(await words([agent("a", 10, 20), agent("b", null, 20)], 60), "1 min · 2 subagents", "no known start");
  const many = Array.from({ length: 40 }, (_, i) => turn(i + 1, i * 60));
  assert.equal(await words([agent("a", 10, 90), agent("b", 20, 90)], 2400, many), "40 min · 2 subagents · 2 at once", "the turns that are not drawn count");
});

test("R264 (C8) agents with no known start still give a map, with no branch", async () => {
  const map = await inHundred([agent("a", null, null)]);
  assert.deepEqual([map.lanes, map.branches, map.words], [0, [], "1 min · 1 subagent"]);
});

// ---- the paths (R265) ----

const INSET = 12;
const xPx = (x, width) => INSET + x * (width - 2 * INSET);
const yPx = (lane) => 24 + 22 * lane;
const heightOf = (lanes) => 34 + 22 * lanes + 20;
const WIDTH = 424; // 400 px of map
const same = ([x, y], [x2, y2]) => near(x, x2, 0.01) && near(y, y2, 0.01);
const pointsOf = (ops) => ops.map((op) => op.slice(-2));
const pick = (groups, style, strong = false) => {
  const found = groups.filter((g) => g.style === style && g.strong === strong);
  assert.equal(found.length, 1, `one ${style} ${strong} in ${JSON.stringify(groups.map((g) => [g.style, g.strong]))}`);
  return found[0].ops;
};
async function painted(agents, over = {}, width = WIDTH) {
  const { mapOf, mapOps } = await painter();
  const map = mapOf({ ...HUNDRED, agents, ...over });
  return { map, groups: mapOps(deepFreeze(map), width, heightOf(map.lanes)) };
}

function assertOps(groups, width, height, name) {
  assert.ok(Array.isArray(groups), name);
  for (const { style, strong, ops } of groups) {
    assert.ok(["main", "fin", "live", "cut"].includes(style), `${name}: ${style}`);
    assert.equal(typeof strong, "boolean", name);
    assert.ok(ops.length > 0, `${name}: an empty path`);
    assert.equal(ops[0][0], "M", `${name}: a path starts with a move`);
    for (const [op, ...n] of ops) {
      assert.equal(n.length, { M: 2, L: 2, Q: 4 }[op], `${name}: ${op}`);
      n.forEach((v, i) => assert.ok(Number.isFinite(v) && v >= 0 && v <= (i % 2 === 0 ? width : height), `${name}: ${style} ${op} ${n.join(" ")} in ${width} x ${height}`));
    }
  }
}

test("R265 the height of the map is 34 px, 22 px for each lane and 20 px for the words", async () => {
  const { mapHeight } = await painter();
  assert.deepEqual([0, 1, 2, 3, 4].map((n) => mapHeight(n)), [54, 76, 98, 120, 142]);
});

test("R265 the main line is straight at y 24, from inset to inset", async () => {
  for (const width of [280, WIDTH, 1200]) {
    const { groups } = await painted([agent("a", 10, 30)], {}, width);
    const ops = pick(groups, "main");
    assert.ok(ops.every(([op]) => op !== "Q") && pointsOf(ops).every(([, y]) => near(y, 24, 0.01)));
    assert.ok(same(ops[0].slice(1), [12, 24]) && same(ops.at(-1).slice(-2), [width - 12, 24]));
  }
  assert.ok(pick((await painted([agent("a", 10, 30)], { selected: MAIN_ID })).groups, "main", true));
});

test("R265 a Finished branch leaves its `from` line, runs on its lane and returns with a curve", async () => {
  const { groups } = await painted([working("p", 0), agent("a", 10, 60, { parent: "p" })]);
  const ops = pick(groups, "fin");
  assert.ok(same(ops[0].slice(1), [xPx(0.1, WIDTH), yPx(1)]), JSON.stringify(ops));
  assert.ok(same(ops.at(-1).slice(-2), [xPx(0.6, WIDTH), yPx(1)]));
  assert.equal(ops.filter(([op]) => op === "Q").length, 2);
  const run = pointsOf(ops).filter(([, y]) => near(y, yPx(2), 0.01)).map(([x]) => x);
  assert.ok(Math.max(...run) - Math.min(...run) > 150, "most of the 200 px are on its lane");
  assert.ok(pointsOf(ops).every(([x]) => x >= xPx(0.1, WIDTH) - 0.01 && x <= xPx(0.6, WIDTH) + 0.01));
});

test("R273 a branch returns to its parent's lane while the parent is there, else to lane 0", async () => {
  const child = (end) => agent("c", 20, end, { parent: "p" });
  const cases = [
    ["a top one", [agent("c", 20, 70)], { from: 0, to: 0 }],
    ["the parent ends later", [agent("p", 10, 90), child(70)], { from: 1, to: 1 }],
    ["the parent works", [working("p", 10), child(70)], { from: 1, to: 1 }],
    ["both end at once", [agent("p", 10, 70), child(70)], { from: 1, to: 1 }],
    ["the parent ends before", [agent("p", 10, 30), child(70)], { from: 1, to: 0 }],
    ["the parent is stopped before", [agent("p", 10, 30, { state: "stopped" }), child(70)], { from: 1, to: 0 }],
    ["the parent is over before the start", [agent("p", 5, 10), child(70)], { from: 0, to: 0 }],
    ["MIN_W draws the child past its parent", [agent("p", 10, 21), child(21)], { from: 1, to: 0 }],
  ];
  for (const [name, agents, expected] of cases) {
    const { from, to } = branch(await inHundred(agents), "c");
    assert.deepEqual({ from, to }, expected, name);
  }
  // A grandparent that goes on does not count.
  const deep = await inHundred([agent("g", 5, 90), agent("p", 10, 30, { parent: "g" }), child(70)]);
  assertBranch(deep, "p", { from: 1, to: 1 });
  assertBranch(deep, "c", { from: 2, to: 0 });
});

test("R273 a branch does not return into another one that has the old lane of its parent", async () => {
  const agents = [agent("p", 100, 300), agent("c", 200, 700, { parent: "p" }), agent("q", 400, 900, { state: "stopped" })];
  const { map, groups } = await painted(agents, { now: at(1000), selected: "c" });
  assertBranch(map, "p", { lane: 1, from: 0, to: 0 });
  assertBranch(map, "c", { lane: 2, from: 1, to: 0 });
  assertBranch(map, "q", { lane: 1, from: 0 });
  const ops = pick(groups, "fin", true);
  assert.ok(same(ops[0].slice(1), [xPx(0.2, WIDTH), yPx(1)]), "it leaves from the lane of its parent");
  assert.ok(same(ops.at(-1).slice(-2), [xPx(0.7, WIDTH), yPx(0)]), `it returns to the main line: ${JSON.stringify(ops)}`);
  assert.equal(ops.at(-1)[0], "Q");
});

test("R265 a Working branch leaves with a curve and is open at the right end of its lane", async () => {
  const ops = pick((await painted([working("a", 25)])).groups, "live");
  assert.ok(same(ops[0].slice(1), [xPx(0.25, WIDTH), yPx(0)]));
  assert.ok(same(ops.at(-1).slice(-2), [WIDTH - INSET, yPx(1)]));
  assert.equal(ops.filter(([op]) => op === "Q").length, 1);
});

test("R265 a cut branch is 3 px on and 3 px off, with a 10 px bar at its end and no return", async () => {
  for (const state of ["stopped", "interrupted", "failed"]) {
    const ops = pick((await painted([agent("a", 25, 75, { state })])).groups, "cut");
    assert.deepEqual(ops.map(([op]) => op), ops.map((_, i) => (i % 2 === 0 ? "M" : "L")), "pairs only");
    const pairs = ops.flatMap((op, i) => (i % 2 === 1 ? [[ops[i - 1].slice(1), op.slice(1)]] : []));
    const [x, y] = [xPx(0.75, WIDTH), yPx(1)];
    const isBar = ([a, b]) => near(a[0], x, 0.01) && near(b[0], x, 0.01) && near(Math.min(a[1], b[1]), y - 5, 0.01) && near(Math.max(a[1], b[1]), y + 5, 0.01);
    assert.equal(pairs.filter(isBar).length, 1, `${state}: one bar`);
    const dashes = pairs.filter((p) => !isBar(p));
    assert.ok(same(dashes[0][0], [xPx(0.25, WIDTH), yPx(0)]), "it starts on the main line");
    for (const [a, b] of dashes) assert.ok(Math.hypot(b[0] - a[0], b[1] - a[1]) <= 3.01);
    const flat = dashes.filter(([a, b]) => near(a[1], y, 0.01) && near(b[1], y, 0.01));
    assert.ok(flat.length > 25, `${flat.length} dashes on 200 px`);
    // The first and the last dash can be cut by the curve and by the end.
    flat.slice(1).forEach(([a], i) => assert.ok(near(a[0] - flat[i][1][0], 3, 0.02), `the gap ${i}`));
    flat.slice(1, -1).forEach(([a, b], i) => assert.ok(near(b[0] - a[0], 3, 0.02), `the dash ${i}`));
    assert.ok(pointsOf(ops).every(([px]) => px <= x + 0.01));
    assert.ok(dashes.slice(-5).every(([a, b]) => near(a[1], y, 0.01) && near(b[1], y, 0.01)), "it does not go back");
  }
});

test("R265 (C13) a stub is a short leave to lane 4, with no run, no return and no bar", async () => {
  const four = ["a", "b", "c", "d"].map((id, i) => working(id, 10 + i));
  for (const [state, style] of [["finished", "fin"], ["stopped", "cut"]]) {
    const { map, groups } = await painted([...four, agent("e", 30, 80, { state })]);
    assert.equal(branch(map, "e").stub, true);
    const points = pointsOf(pick(groups, style));
    const x = xPx(0.3, WIDTH);
    assert.ok(same(points[0], [x, yPx(0)]), state);
    assert.ok(points.every(([px]) => px >= x - 0.01 && px <= x + 12.01), `${state}: 12 px at most`);
    const low = Math.max(...points.map(([, y]) => y));
    // The last dash can end 3 px before the lane.
    assert.ok(low <= yPx(4) + 0.01 && low > yPx(4) - 3.01, `${state}: it gets to lane 4 and no lower: ${low}`);
    assert.ok(points.at(-1)[1] > yPx(3), `${state}: it does not go back`);
  }
});

test("R265 (C12) one entry for each style and thickness: fin, cut, live, the strong branch, main", async () => {
  const agents = [agent("a", 5, 20), agent("b", 30, 50), working("c", 35), working("d", 40), agent("e", 60, 70, { state: "stopped" }), agent("f", 75, 85, { state: "failed" })];
  const order = async (selected) => (await painted(agents, { selected })).groups.map((g) => `${g.style}${g.strong ? "!" : ""}`);
  assert.deepEqual(await order(null), ["fin", "cut", "live", "main"]);
  assert.deepEqual(await order("a"), ["fin", "cut", "live", "fin!", "main"]);
  assert.deepEqual(await order("e"), ["fin", "cut", "live", "cut!", "main"]);
  assert.deepEqual(await order(MAIN_ID), ["fin", "cut", "live", "main!"]);
  assert.deepEqual((await painted([working("c", 35)], { selected: "c" })).groups.map((g) => [g.style, g.strong]), [["live", true], ["main", false]]);
});

test("R265 (C11) a bad size gives an empty list", async () => {
  const { mapOf, mapOps } = await painter();
  const map = mapOf({ ...HUNDRED, agents: [agent("a", 10, 30), agent("b", 20, 40, { state: "stopped" })] });
  assert.equal(map.lanes, 2);
  for (const bad of [0, -1, -500, NaN, Infinity, -Infinity, null, undefined, "424", {}, []]) {
    assert.deepEqual(mapOps(map, bad, 98), [], `width ${String(bad)}`);
    assert.deepEqual(mapOps(map, WIDTH, bad), [], `height ${String(bad)}`);
  }
  for (const [width, height] of [[24, 98], [10, 98], [WIDTH, 20], [WIDTH, 50]]) assert.deepEqual(mapOps(map, width, height), [], `${width} x ${height}`);
  assert.notDeepEqual(mapOps(map, WIDTH, 98), []);
});

// ---- many sessions ----

// Park and Miller: the same sessions in each run.
function randomOf(seed) {
  let s = seed;
  return (n) => {
    s = (s * 48271) % 2147483647;
    return s % n;
  };
}
const STATES = ["finished", "finished", "working", "stopped", "interrupted", "failed", "invented"];
function sessionOf(seed) {
  const random = randomOf(seed);
  let now = 0;
  const turns = Array.from({ length: random(45) }, (_, i) => {
    now += random(5) === 0 ? 0 : random(400);
    return turn(i + 1, now);
  });
  now += 1 + random(500);
  const agents = Array.from({ length: 1 + random(30) }, (_, i) => {
    const start = random(12) === 0 ? null : random(now + 20) - 10;
    const end = random(8) === 0 ? null : (start ?? 0) - 5 + random(1 + Math.floor(now / 3));
    return agent(`s${i}`, start, end, { state: STATES[random(STATES.length)], parent: random(3) === 0 ? `s${random(30)}` : null });
  });
  return { turns, agents, now: at(now), selected: `s${random(30)}` };
}

test("R260 to R263 300 sessions have the ticks, the places and the lanes of the formulas", async () => {
  let compared = 0;
  for (let seed = 1; seed <= 300; seed++) {
    const input = sessionOf(seed);
    if (input.agents.every((a) => a.startMs === null)) continue;
    const { out, close } = branchesOf(input);
    if (close) continue;
    compared += 1;
    const map = await modelOf(input);
    assertTicks(map, axisOf(input).ticks);
    assert.deepEqual(
      map.branches.map((b) => [b.id, b.from, b.lane, b.stub === true, b.style, b.strong]),
      out.map((b) => [b.id, b.from, b.lane, b.stub, b.style, b.id === input.selected]),
      `seed ${seed}`,
    );
    map.branches.forEach((b, i) => {
      assertNear(b.x0, out[i].x0, `seed ${seed} ${b.id}.x0`);
      assertNear(b.x1, out[i].x1, `seed ${seed} ${b.id}.x1`);
    });
    assert.equal(map.lanes, Math.max(0, ...out.map((b) => b.lane)));
  }
  assert.ok(compared > 200, `${compared} sessions compared`);
});

test("R265 300 sessions: every number of every path is finite and inside the box", async () => {
  const { mapOf, mapOps } = await painter();
  for (let seed = 1; seed <= 300; seed++) {
    const map = mapOf(sessionOf(seed));
    for (const width of [25, 40, 280, 500, 1337.5]) {
      const height = heightOf(map.lanes);
      const groups = mapOps(map, width, height);
      assertOps(groups, width, height, `seed ${seed}`);
      assert.ok(groups.length > 0 && groups.length <= 5, `seed ${seed}: ${groups.length} paints`);
    }
    for (const height of [1, 30, 60, 90]) assertOps(mapOps(map, 280, height), 280, height, `seed ${seed}, ${height} px high`);
  }
});

test("the same input gives an equal map and equal paths, and nothing is changed", async () => {
  const { mapOf, mapOps } = await painter();
  for (const seed of [3, 7, 21]) {
    // `sessionOf` builds new objects each time; a write to a frozen one throws.
    const [one, two] = [mapOf(deepFreeze(sessionOf(seed))), mapOf(sessionOf(seed))];
    assert.deepEqual(one, two);
    assert.deepEqual(mapOps(deepFreeze(one), 500, 200), mapOps(two, 500, 200));
  }
});

// ---- totality ----

const WRONG = [undefined, null, true, 0, -1, 1.5, NaN, Infinity, -Infinity, "", "x", [], {}, () => 1, Symbol("s"), 10n];

function assertMap(map, name) {
  if (map === null) return;
  assert.ok(Number.isInteger(map.lanes) && map.lanes >= 0 && map.lanes <= LANES, name);
  assert.equal(typeof map.words, "string", name);
  for (const tick of map.ticks) assert.ok(tick.x >= 0 && tick.x <= 1, `${name}: tick ${tick.x}`);
  for (const b of map.branches) {
    assert.ok(b.x0 >= 0 && b.x1 <= 1 + EPS && b.x1 - b.x0 >= MIN_W - EPS, `${name}: ${b.x0} to ${b.x1}`);
    assert.ok(b.lane >= 1 && b.lane <= map.lanes && b.from >= 0 && b.from <= b.lane, `${name}: lane ${b.lane} from ${b.from}`);
    assert.equal(typeof b.tip, "string", name);
    assert.doesNotMatch(b.tip, /undefined|NaN|null|\[object/, name);
  }
}

test("mapOf is total: wrong inputs, wrong entries and wrong fields never throw", async () => {
  const { mapOf, mapOps } = await painter();
  const check = (input, name) => {
    const map = mapOf(input);
    assertMap(map, name);
    if (map) assertOps(mapOps(map, WIDTH, heightOf(map.lanes)), WIDTH, heightOf(map.lanes), name);
    return map;
  };
  assert.equal(mapOf(), null);
  const good = { turns: [turn(1, 0), turn(2, 50)], agents: [agent("a", 10, 30), working("b", 20, { parent: "a" })], now: at(100), selected: "a" };
  for (const [i, wrong] of WRONG.entries()) {
    assert.equal(mapOf(/** @type {any} */ (wrong)), null, `input ${i}`);
    if (!Array.isArray(wrong)) assert.equal(mapOf({ ...good, agents: wrong }), null, `agents ${i}`);
    for (const key of ["turns", "now", "selected"]) assert.ok(check({ ...good, [key]: wrong }, `${key} ${i}`));
    assert.equal(check({ ...good, agents: [wrong] }, `only agent ${i}`), null, "an entry with no id is no subagent");
    assert.equal(check({ ...good, agents: [wrong, ...good.agents] }, `agent ${i}`).branches.length, 2);
    assert.equal(check({ ...good, turns: [wrong, ...good.turns] }, `turn ${i}`).ticks.length, 2);
    for (const key of ["id", "parent", "startMs", "endMs", "state", "title"]) check({ ...good, agents: [agent("a", 10, 30, { [key]: wrong }), good.agents[1]] }, `${key} ${i}`);
    for (const key of ["n", "atMs"]) check({ ...good, turns: [{ ...turn(1, 0), [key]: wrong }, good.turns[1]] }, `turn.${key} ${i}`);
  }
  check({ ...good, turns: [turn(1, 80), turn(2, 10)] }, "turns out of order");
  check({ ...good, now: at(-100) }, "now before the session");
  check({ ...good, agents: [agent("a", 10, 30), agent("a", 15, 40), agent("a", 20, 25, { parent: "a" })] }, "an id three times");
});

test("mapOps is total: a wrong map gives an empty list", async () => {
  const { mapOps } = await painter();
  for (const [i, wrong] of WRONG.entries()) assert.deepEqual(mapOps(/** @type {any} */ (wrong), WIDTH, 142), [], `map ${i}`);
});
