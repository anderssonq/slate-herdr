// AC-AG-17, 18, 19, 20, 21 (model): where each subagent is drawn in the timeline and its state
// (mods/sh-subagents/agents-timeline.js, plan AG.2; rulings R194, R196, R197, R214). Pure model: no gpui, no host.
// launchesOf(steps, rows) -> { byStep: Map<step id, row>, nested: Map<top row id, row[]>, loose: row[], top: Map<row id, top row id> }.
// Assumption: the fields of an item other than `key` and `kind` have no fixed name, so a test looks for the exact value anywhere in the item
// (`says`). The second line of a card is one string.
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyDetail } from "../lib/subagents-claude.js";
import { rowsOf } from "../lib/subagents.js";
import { launchesOf, pressOf, timelineOf, turnsOf } from "../mods/sh-subagents/agents-timeline.js";

const T0 = 1_800_000_000_000;
const SEC = 1000;
const MIN = 60_000;
const NOW = T0 + 60 * MIN;
const FROM = "from another subagent";

const step = (id, tool, over = {}) => ({ id, tool, text: `Invented ${id}`, done: true, failed: false, ...over });
const agent = (id) => step(id, "Agent");
const turn = (text) => ({ turn: true, text });

// The entries are 10 s apart, in transcript order: entry i is at T0 + i * 10 s.
function mainDetail(...entries) {
  const steps = [];
  const turns = [];
  entries.forEach(({ turn: isTurn, ...e }, i) => {
    const atMs = T0 + i * 10 * SEC;
    if (isTurn) turns.push({ at: steps.length, atMs, text: e.text, image: false, command: false, replies: 1 });
    else steps.push({ ...e, atMs, doneMs: atMs + 2 * SEC });
  });
  return { ...emptyDetail(), offset: 1000, rev: 1, steps, talk: { turns, title: null, model: "claude-test-model" }, firstMs: T0, lastMs: NOW };
}
const row = (id, over = {}) => ({
  id, type: "general-purpose", description: `Invented task ${id}`, model: "claude-test-model", depth: 1, parent: null, toolUseId: null,
  state: "finished", quiet: false, startedMs: T0 + 15 * SEC, activityMs: T0 + MIN, size: 0, known: true, ...over,
});
const child = (id, parent, over = {}) => row(id, { parent, depth: 2, toolUseId: `inside-${parent}-${id}`, ...over });
const draw = (detail, rows, over = {}) => timelineOf({
  detail, rows, details: {}, now: NOW, cwd: "/work/invented-app", live: false, folds: {}, shownAll: [], failedOnly: false, selected: null, ...over,
});

const valuesOf = (v) => (v !== null && typeof v === "object" ? Object.values(v).flatMap(valuesOf) : [v]);
const says = (item, value) => valuesOf(item).includes(value);
const mentions = (item, text) => valuesOf(item).some((v) => typeof v === "string" && v.includes(text));
const keys = (t) => t.items.map((i) => i.key);
const itemOf = (t, key) => {
  const found = t.items.find((i) => i.key === key);
  assert.ok(found, `no item ${key} in ${keys(t).join(" ")}`);
  return found;
};
const drawn = (t) => keys(t).filter((k) => /^[cn]:/.test(k)).map((k) => k.slice(2));
const placed = (l) => [...[...l.byStep.values()], ...[...l.nested.values()].flat(), ...l.loose].map((r) => r.id);
const ids = (rows) => rows.map((r) => r.id);

const ONE = mainDetail(turn("One"), step("r1", "Read"), agent("call1"), step("b1", "Bash"));

// ---- a subagent with its launch ----

test("AC-AG-17 a card is under the activity that came before its Agent call, in the right turn", () => {
  const detail = mainDetail(turn("One"), step("r1", "Read"), turn("Two"), step("r2", "Read"), agent("call1"), step("b2", "Bash"), turn("Three"), step("r3", "Read"));
  const t = draw(detail, [row("s1", { toolUseId: "call1" })]);
  assert.deepEqual(keys(t), ["t:1", "a:r1", "t:2", "a:r2", "c:s1", "a:b2", "t:3", "a:r3"]);
});

test("AC-AG-17 the launch decides the place, not the start time and not the order of the rows", () => {
  const detail = mainDetail(turn("One"), agent("call1"), turn("Two"), agent("call2"));
  const rows = [row("s2", { toolUseId: "call2", startedMs: T0 }), row("s1", { toolUseId: "call1", startedMs: NOW })];
  assert.deepEqual(keys(draw(detail, rows)), ["t:1", "c:s1", "t:2", "c:s2"]);
});

test("AC-AG-17 two launched one after the other keep the launch order", () => {
  const detail = mainDetail(turn("One"), step("r1", "Read"), agent("call1"), agent("call2"));
  const rows = [row("s2", { toolUseId: "call2", startedMs: T0 + 1 }), row("s1", { toolUseId: "call1", startedMs: T0 + 2 })];
  assert.deepEqual(keys(draw(detail, rows)), ["t:1", "a:r1", "c:s1", "c:s2"]);
});

test("AC-AG-17 a launch before the first turn puts the card under 'Session start'", () => {
  const t = draw(mainDetail(agent("call1"), turn("One"), step("r1", "Read")), [row("s1", { toolUseId: "call1" })]);
  assert.deepEqual(keys(t), ["t:0", "c:s1", "t:1", "a:r1"]);
});

test("AC-AG-17 / G4 a subagent that works again stays in its first place", () => {
  const detail = mainDetail(turn("One"), step("r1", "Read"), agent("call1"), agent("call2"), step("b1", "Bash"));
  const rows = (state) => [row("s1", { toolUseId: "call1", state, activityMs: state === "working" ? NOW : T0 + MIN }), row("s2", { toolUseId: "call2" })];
  const before = draw(detail, rows("finished"));
  const after = draw(detail, rows("working"));
  assert.deepEqual(keys(after), keys(before));
  assert.deepEqual([itemOf(before, "c:s1").kind, itemOf(after, "c:s1").kind], ["card", "card-live"]);
});

// ---- no id, no match ----

for (const [name, toolUseId] of [["no toolUseId", null], ["a toolUseId that is not in the transcript", "gone"]]) {
  test(`AC-AG-18 a subagent with ${name} is drawn once, in the turn open at its start, in time order`, () => {
    const detail = mainDetail(turn("One"), step("r1", "Read"), step("b1", "Bash"), turn("Two"), step("r2", "Read"));
    const t = draw(detail, [row("s1", { toolUseId, startedMs: T0 + 15 * SEC })]);
    assert.deepEqual(keys(t), ["t:1", "a:r1", "c:s1", "a:b1", "t:2", "a:r2"]);
    assert.ok(!mentions(itemOf(t, "c:s1"), FROM), "nothing says that it is nested");
  });
}

test("AC-AG-18 a row with no toolUseId field at all is drawn once", () => {
  const { toolUseId, ...old } = row("s1");
  assert.equal(toolUseId, null);
  assert.deepEqual(drawn(draw(ONE, [old])), ["s1"]);
});

test("AC-AG-18 one that started after everything is the last item of the last turn", () => {
  const detail = mainDetail(turn("One"), step("r1", "Read"), turn("Two"), step("r2", "Read"));
  assert.deepEqual(keys(draw(detail, [row("s1", { startedMs: NOW })])), ["t:1", "a:r1", "t:2", "a:r2", "c:s1"]);
});

test("AC-AG-18 / G2 one that started before the first turn goes with the activity of 'Session start'", () => {
  const detail = mainDetail(step("r0", "Read"), step("b0", "Bash"), turn("One"), step("r1", "Read"));
  assert.deepEqual(keys(draw(detail, [row("s1", { startedMs: T0 + 5 * SEC })])), ["t:0", "a:r0", "c:s1", "a:b0", "t:1", "a:r1"]);
});

test("AC-AG-18 several with no launch are in time order", () => {
  const rows = [row("late", { startedMs: T0 + 18 * SEC }), row("early", { startedMs: T0 + 12 * SEC }), row("middle", { startedMs: T0 + 15 * SEC })];
  assert.deepEqual(keys(draw(mainDetail(turn("One"), step("r1", "Read"), step("b1", "Bash")), rows)), ["t:1", "a:r1", "c:early", "c:middle", "c:late", "a:b1"]);
});

test("AC-AG-18 one with no start time is still drawn once", () => {
  assert.deepEqual(drawn(draw(ONE, [row("s1", { startedMs: null })])), ["s1"]);
});

// ---- nested ----

test("AC-AG-19 a nested subagent is drawn once, right after the card of its parent", () => {
  const t = draw(ONE, [child("n1", "s1"), row("s1", { toolUseId: "call1" })]);
  assert.deepEqual(keys(t), ["t:1", "a:r1", "c:s1", "n:n1", "a:b1"]);
  assert.equal(itemOf(t, "n:n1").kind, "nested");
  assert.ok(!mentions(itemOf(t, "n:n1"), FROM));
});

test("AC-AG-19 nested in a nested one: both are in the card at the top", () => {
  const rows = [row("s1", { toolUseId: "call1" }), child("n1", "s1"), child("n2", "n1", { depth: 3 })];
  assert.deepEqual(keys(draw(ONE, rows)), ["t:1", "a:r1", "c:s1", "n:n1", "n:n2", "a:b1"]);
  const l = launchesOf(ONE.steps, rows);
  assert.deepEqual(ids(l.nested.get("s1")), ["n1", "n2"]);
  assert.deepEqual([l.top.get("n1"), l.top.get("n2")], ["s1", "s1"]);
});

test("AC-AG-19 a nested subagent whose parent has no launch is in the card of that parent", () => {
  assert.deepEqual(keys(draw(ONE, [row("s1"), child("n1", "s1", { startedMs: NOW })])), ["t:1", "a:r1", "c:s1", "n:n1", "a:call1", "a:b1"]);
});

test("AC-AG-19 each parent has its own nested ones", () => {
  const detail = mainDetail(turn("One"), agent("call1"), agent("call2"));
  const rows = [row("s1", { toolUseId: "call1" }), row("s2", { toolUseId: "call2" }), child("n2", "s2"), child("n1", "s1")];
  assert.deepEqual(keys(draw(detail, rows)), ["t:1", "c:s1", "n:n1", "c:s2", "n:n2"]);
});

test("AC-AG-19 a missing parent makes a card of its own that says 'from another subagent'", () => {
  const t = draw(ONE, [child("n1", "gone")]);
  assert.deepEqual(drawn(t), ["n1"]);
  const card = itemOf(t, "c:n1");
  assert.ok(mentions(card, FROM), JSON.stringify(card));
  assert.deepEqual(ids(launchesOf(ONE.steps, [child("n1", "gone")]).loose), ["n1"]);
});

test("AC-AG-19 / R194 a depth above 1 with no parent id says 'from another subagent' too", () => {
  assert.ok(mentions(itemOf(draw(ONE, [row("n1", { depth: 2 })]), "c:n1"), FROM));
});

const CYCLES = [
  ["one that is its own parent", [child("a", "a")]],
  ["two", [child("a", "b"), child("b", "a")]],
  ["three", [child("a", "c"), child("b", "a"), child("c", "b")]],
];
for (const [name, rows] of CYCLES) {
  test(`AC-AG-19 a cycle of ${name} ends: each is a card of its own with 'from another subagent'`, () => {
    const t = draw(ONE, [row("s1", { toolUseId: "call1" }), ...rows]);
    assert.deepEqual(drawn(t).sort(), [...ids(rows), "s1"].sort());
    for (const r of rows) assert.ok(mentions(itemOf(t, `c:${r.id}`), FROM), r.id);
    const l = launchesOf(ONE.steps, rows);
    assert.deepEqual(ids(l.loose).sort(), ids(rows).sort());
    assert.deepEqual([l.byStep.size, l.nested.size], [0, 0]);
  });
}

test("AC-AG-19 one that hangs below a cycle is drawn once", () => {
  assert.deepEqual(drawn(draw(ONE, [child("a", "b"), child("b", "a"), child("x", "a")])).sort(), ["a", "b", "x"]);
});

test("AC-AG-19 whatever the parents and the launches are, every subagent is placed once (a fixed pseudo-random set of 200 tangles)", () => {
  let seed = 7;
  const next = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 65536) % n; };
  const states = ["working", "finished", "stopped", "interrupted"];
  const calls = Array.from({ length: 6 }, (_, i) => agent(`call${i}`));
  const detail = mainDetail(step("r0", "Read"), turn("One"), ...calls.slice(0, 3), turn("Two"), ...calls.slice(3));
  for (let round = 0; round < 200; round++) {
    const names = Array.from({ length: 1 + next(12) }, (_, i) => `r${i}`);
    const rows = names.map((id) => row(id, {
      depth: 1 + next(3), parent: next(3) === 0 ? null : next(5) === 0 ? "missing" : names[next(names.length)],
      toolUseId: next(2) === 0 ? null : `call${next(8)}`, state: states[next(4)], startedMs: next(6) === 0 ? null : T0 + next(100) * SEC,
    }));
    assert.deepEqual(placed(launchesOf(detail.steps, rows)).sort(), [...names].sort(), `round ${round}: launchesOf`);
    assert.deepEqual(drawn(draw(detail, rows)).sort(), [...names].sort(), `round ${round}: timelineOf`);
  }
});

test("AC-AG-19 / AC-AG-22 a chain of 60 is one card with 59 nested ones, and no 'more' item", () => {
  const rows = [row("s0", { toolUseId: "call1" }), ...Array.from({ length: 59 }, (_, i) => child(`s${i + 1}`, `s${i}`, { depth: i + 2 }))];
  const t = draw(ONE, rows);
  assert.equal(drawn(t).length, 60);
  assert.deepEqual(keys(t).filter((k) => k.startsWith("c:")), ["c:s0"]);
  assert.ok(!keys(t).some((k) => k.startsWith("m:")));
});

// ---- launchesOf alone (R214) ----

test("R194 / R214 launchesOf alone puts each row in exactly one place: at its step, under its top card, or loose", () => {
  const rows = [row("s1", { toolUseId: "call1" }), child("n1", "s1"), row("free"), row("lost", { toolUseId: "gone" })];
  const l = launchesOf(ONE.steps, rows);
  assert.deepEqual([...l.byStep].map(([id, r]) => [id, r.id]), [["call1", "s1"]]);
  assert.deepEqual([...l.nested].map(([id, list]) => [id, ids(list)]), [["s1", ["n1"]]]);
  assert.deepEqual(ids(l.loose).sort(), ["free", "lost"]);
  assert.equal(l.top.get("n1"), "s1");
});

test("R194 two rows with the same toolUseId are both placed", () => {
  const rows = [row("s1", { toolUseId: "call1" }), row("s2", { toolUseId: "call1" })];
  assert.deepEqual(placed(launchesOf(ONE.steps, rows)).sort(), ["s1", "s2"]);
  assert.deepEqual(drawn(draw(ONE, rows)).sort(), ["s1", "s2"]);
});

// ---- the states ----

const about = (word, over = "") => `${over}${word} · Explore · claude-test-model · 3k tokens`;
const SPENT = { ...emptyDetail(), rev: 1, usage: { m1: [1000, 1000, 9000, 1500] }, steps: [{ ...step("q1", "Bash", { text: "an invented command" }), atMs: T0, doneMs: null, done: false }] };

for (const [state, word, shape, kind] of [
  ["working", "Working", "working", "card-live"],
  ["finished", "Finished", "check", "card"],
  ["stopped", "Stopped", "close", "card"],
  ["interrupted", "Interrupted", "blocked", "card"],
]) {
  test(`AC-AG-20 a ${state} subagent has the shape "${shape}" and the word "${word}"`, () => {
    const s1 = row("s1", { toolUseId: "call1", type: "Explore", state, startedMs: NOW - 9 * MIN, activityMs: NOW });
    const card = itemOf(draw(ONE, [s1], { details: { s1: SPENT } }), "c:s1");
    assert.equal(card.kind, kind);
    assert.ok(says(card, shape), JSON.stringify(card));
    assert.ok(says(card, about(word)), JSON.stringify(card));
    assert.ok(says(card, "Invented task s1"), "its title");
    assert.ok(says(card, "9 min"), "its duration");
  });
}

test("AC-AG-20 / section 5 a Working card has its last step", () => {
  const s1 = row("s1", { toolUseId: "call1", state: "working", activityMs: NOW });
  assert.ok(says(itemOf(draw(ONE, [s1], { details: { s1: SPENT } }), "c:s1"), "Bash: an invented command"));
});

test("AC-AG-20 / R194 the words 'from another subagent' come first in the second line", () => {
  const t = draw(ONE, [child("n1", "gone", { type: "Explore" })], { details: { n1: SPENT } });
  assert.ok(says(itemOf(t, "c:n1"), about("Finished", `${FROM} · `)), JSON.stringify(itemOf(t, "c:n1")));
});

test("AC-AG-20 a subagent that its parent cancelled is Stopped", () => {
  const item = { id: "s1", meta: { type: "Explore", description: "Invented task s1", model: "claude-test-model", depth: 1, parent: null }, metaMs: T0, logMs: NOW - MIN, bornMs: T0, size: 100, cut: true };
  const [cancelled] = rowsOf([item], { startedAt: T0 - MIN }, NOW);
  const card = itemOf(draw(ONE, [{ ...cancelled, toolUseId: "call1" }], { details: { s1: SPENT } }), "c:s1");
  assert.ok(says(card, "close"), JSON.stringify(card));
  assert.ok(says(card, about("Stopped")), JSON.stringify(card));
});

// ---- no duration bar (R268) ----

const lasting = (minutes, over = {}) => row(`d${minutes}`, { startedMs: T0, activityMs: T0 + minutes * MIN, ...over });

test("R268 the cards of the timeline have no bar", () => {
  const detail = mainDetail(turn("One"), agent("call9"), agent("call3"), agent("call0"));
  const t = draw(detail, [9, 3, 0].map((m) => lasting(m, { toolUseId: `call${m}` })));
  for (const m of [9, 3, 0]) assert.ok(!("bar" in itemOf(t, `c:d${m}`)), `${m} min: ${JSON.stringify(itemOf(t, `c:d${m}`))}`);
});

test("R268 a Working card in another turn has no bar, and no other card has one", () => {
  const detail = mainDetail(turn("One"), agent("call1"), turn("Two"), agent("call2"));
  const rows = [
    row("s1", { toolUseId: "call1", startedMs: NOW - 40 * MIN, activityMs: NOW - 30 * MIN }),
    row("s2", { toolUseId: "call2", state: "working", startedMs: NOW - 20 * MIN, activityMs: NOW - 19 * MIN }),
  ];
  const t = draw(detail, rows);
  assert.ok(!("bar" in itemOf(t, "c:s1")), JSON.stringify(itemOf(t, "c:s1")));
  assert.ok(!("bar" in itemOf(t, "c:s2")), JSON.stringify(itemOf(t, "c:s2")));
});

// ---- the presses ----

test("AC-AG-19 / R197 each key gives its press; a card and a nested one open their own subagent", () => {
  assert.deepEqual(pressOf("t:3"), { kind: "turn", n: 3 });
  assert.deepEqual(pressOf("t:0"), { kind: "turn", n: 0 });
  assert.deepEqual(pressOf("a:toolu_1"), { kind: "step", id: "toolu_1" });
  assert.deepEqual(pressOf("c:s1"), { kind: "agent", id: "s1" });
  assert.deepEqual(pressOf("n:n1"), { kind: "agent", id: "n1" });
  assert.deepEqual(pressOf("m:2"), { kind: "more", n: 2 });
});

test("R197 any other key gives null", () => {
  for (const key of ["", "t", "t:", "t:x", "m:", "m:x", "a:", "c:", "n:", "z:1", "s1"]) assert.equal(pressOf(key), null, JSON.stringify(key));
});

// ---- totality ----

const JUNK = [undefined, null, 0, NaN, -1, "", "x", true, [], {}, [null], [undefined, 5, "x", {}, []], () => 1];

test("totality: launchesOf returns its three places for null, undefined and wrong types", () => {
  const check = (l) => {
    assert.ok(l.byStep instanceof Map && l.nested instanceof Map && l.top instanceof Map);
    assert.ok(Array.isArray(l.loose));
  };
  check(launchesOf());
  for (const a of JUNK) {
    for (const b of JUNK) check(launchesOf(a, b));
    check(launchesOf(ONE.steps, a));
    assert.deepEqual(placed(launchesOf(a, [row("s1", { toolUseId: "call1" })])), ["s1"], `steps = ${String(a)}`);
    for (const field of ["toolUseId", "parent", "startedMs", "depth"]) {
      assert.deepEqual(placed(launchesOf(ONE.steps, [row("s1", { [field]: a })])), ["s1"], `${field} = ${String(a)}`);
    }
  }
});

test("totality: turnsOf returns an array for null, undefined and wrong types", () => {
  assert.ok(Array.isArray(turnsOf()));
  for (const a of JUNK) {
    for (const b of JUNK) assert.ok(Array.isArray(turnsOf(a, b)));
    assert.ok(Array.isArray(turnsOf({ turns: a }, ONE.steps)));
  }
});

test("totality: pressOf gives null for null, undefined and wrong types", () => {
  assert.equal(pressOf(), null);
  for (const j of JUNK) assert.equal(pressOf(j), null, String(j));
});
