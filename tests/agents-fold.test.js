// The fold of the activity lines (model): one summary item in place of the lines of a turn, the presses that show and hide them, "Only failed"
// and the live line (mods/sh-subagents/agents-timeline.js, plan AG.14; rulings R230 to R236, R252). Pure model: no gpui, no host.
// Assumptions, where the plan leaves it open:
//   - `failed` of a `sum` item is a flag or a count: a test reads only if it is truthy. It agrees with the "· n failed" of the words, so a
//     failed step of a subagent of the turn counts too.
//   - the right end is the time of the steps of the main agent: from the first step of the turn (a launch too) to the latest known result.
//   - the fields of an `act` item but for `key` and `kind` have no fixed name: a test looks for the exact string anywhere in it (`says`).
// A case that is true with no fold as well starts with a control on the fold (`assertFolds`), so it cannot pass while there is no fold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyDetail } from "../lib/subagents-claude.js";
import { ITEM_H, pressOf, timelineOf } from "../mods/sh-subagents/agents-timeline.js";

const T0 = 1_800_000_000_000;
const SEC = 1000;
const MIN = 60_000;
const NOW = T0 + 60 * MIN;
const CWD = "/work/invented-app";

const step = (id, tool, over = {}) => ({ id, tool, text: `Invented ${id}`, done: true, failed: false, ...over });
const read = (id, over = {}) => step(id, "Read", { path: `${CWD}/src/${id}.js`, ...over });
const bash = (id, over = {}) => step(id, "Bash", over);
const agent = (id, over = {}) => step(id, "Agent", over);
const turn = (text) => ({ turn: true, text });
const FAILED = { failed: true };
const PENDING = { done: false, doneMs: null };

// The entries are 10 s apart, in transcript order: entry i is at T0 + i * 10 s. A result comes 2 s after its call.
const timed = (entries) => entries.map((e, i) => {
  const atMs = e.atMs === undefined ? T0 + i * 10 * SEC : e.atMs;
  return { ...e, atMs, doneMs: e.doneMs === undefined ? atMs + 2 * SEC : e.doneMs };
});
function mainDetail(...entries) {
  const steps = [];
  const turns = [];
  for (const { turn: isTurn, ...e } of timed(entries)) {
    if (isTurn) turns.push({ at: steps.length, atMs: e.atMs, text: e.text, image: false, command: false, replies: 1 });
    else steps.push(e);
  }
  return { ...emptyDetail(), offset: 1000, rev: 1, steps, talk: { turns, title: null, model: "claude-test-model" }, firstMs: T0, lastMs: NOW };
}
const row = (id, over = {}) => ({
  id, type: "general-purpose", description: `Invented task ${id}`, model: "claude-test-model", depth: 1, parent: null, toolUseId: null,
  state: "finished", quiet: false, startedMs: T0 + 15 * SEC, activityMs: T0 + MIN, size: 0, known: true, ...over,
});
const WORKING = { state: "working", activityMs: NOW };
const subDetail = (...steps) => ({ ...emptyDetail(), rev: 1, steps: timed(steps) });

const inputOf = (detail, over = {}) => ({
  detail, rows: [], details: {}, now: NOW, cwd: CWD, live: false, folds: {}, shownAll: [], failedOnly: false, selected: null, ...over,
});
// `drawAll`: with no `stepsOpen`, as delivery 1. `draw`: as main.js calls it; `stepsOpen` is [] when a case does not give it.
const drawAll = (detail, over) => timelineOf(inputOf(detail, over));
const draw = (detail, over = {}) => timelineOf(inputOf(detail, { stepsOpen: [], ...over }));

const valuesOf = (v) => (v !== null && typeof v === "object" ? Object.values(v).flatMap(valuesOf) : [v]);
const says = (item, text) => valuesOf(item).includes(text);
const keys = (t) => t.items.map((i) => i.key);
const itemOf = (t, key) => {
  const found = t.items.find((i) => i.key === key);
  assert.ok(found, `no item ${key} in ${keys(t).join(" ")}`);
  return found;
};
const assertFolds = (detail, n, over = {}) => assert.ok(keys(draw(detail, over)).includes(`s:${n}`), `control: turn ${n} has a summary with stepsOpen []`);

// One turn: a line, a card, two lines. 4 steps, from 10 s to 42 s.
const MIXED = mainDetail(turn("One"), read("r1"), agent("call1"), bash("b1"), read("r2"));
const MIXED_ROWS = [row("s1", { toolUseId: "call1" })];

// ---- R230: from 2 lines ----

test("R230 a turn with 2 activity lines draws one summary after its header and no line", () => {
  assert.deepEqual(keys(draw(mainDetail(turn("One"), read("r1"), bash("b1")))), ["t:1", "s:1"]);
});

test("R230 a turn with 1 line draws that line and no summary, next to a turn that folds", () => {
  const t = draw(mainDetail(turn("One"), read("r1"), turn("Two"), read("r2"), bash("b2")));
  assert.deepEqual(keys(t), ["t:1", "a:r1", "t:2", "s:2"]);
  assert.equal(itemOf(t, "a:r1").kind, "act");
  assert.ok(says(itemOf(t, "a:r1"), "Read 1 file"));
});

test("R230 lines count, not steps: three reads side by side are 1 line and stay", () => {
  const detail = mainDetail(turn("One"), read("r1"), read("r2"), read("r3"), turn("Two"), read("r4"), bash("b4"));
  assert.deepEqual(keys(draw(detail)), ["t:1", "a:r1", "t:2", "s:2"]);
});

test("R230 a turn with no line draws no summary: a turn with no step, and a turn with cards only", () => {
  const detail = mainDetail(turn("Empty"), turn("Cards"), agent("call1"), agent("call2"), turn("Three"), read("r3"), bash("b3"));
  const rows = [row("s1", { toolUseId: "call1" }), row("s2", { toolUseId: "call2" })];
  assert.deepEqual(keys(draw(detail, { rows })), ["t:1", "t:2", "c:s1", "c:s2", "t:3", "s:3"]);
});

test("R230 the summary is right after the header, before the cards and the nested ones, which stay", () => {
  const rows = [...MIXED_ROWS, row("n1", { parent: "s1", depth: 2 })];
  assert.deepEqual(keys(draw(MIXED, { rows })), ["t:1", "s:1", "c:s1", "n:n1"]);
});

test("R230 lines on the two sides of a card are lines of one turn: 1 and 1 fold", () => {
  const detail = mainDetail(turn("One"), read("r1"), agent("call1"), read("r2"));
  assert.deepEqual(keys(draw(detail, { rows: MIXED_ROWS })), ["t:1", "s:1", "c:s1"]);
});

test("R230 'Session start' folds too, with the key s:0", () => {
  const t = draw(mainDetail(read("r0"), bash("b0"), turn("One"), read("r1")));
  assert.deepEqual(keys(t), ["t:0", "s:0", "t:1", "a:r1"]);
  assert.equal(itemOf(t, "s:0").n, 0);
});

test("R230 the limit of 20 cards and its 'more' item stay as they are", () => {
  const calls = Array.from({ length: 21 }, (_, i) => agent(`call${i}`));
  const rows = calls.map((s, i) => row(`s${i}`, { toolUseId: s.id, startedMs: T0 + (i + 1) * SEC }));
  const drawn = keys(draw(mainDetail(turn("Many"), read("r1"), ...calls, bash("b1")), { rows }));
  assert.deepEqual(drawn, ["t:1", "s:1", ...Array.from({ length: 20 }, (_, i) => `c:s${i + 1}`), "m:1"]);
});

// ---- the item (AG.14.2, R231, R252) ----

test("R231 / AG.14.2 the summary item has exactly its eight fields", () => {
  const item = itemOf(draw(MIXED, { rows: MIXED_ROWS }), "s:1");
  assert.deepEqual(Object.keys(item).sort(), ["failed", "key", "kind", "n", "open", "right", "text", "tip"]);
  const { failed, ...rest } = item;
  assert.deepEqual(rest, { key: "s:1", kind: "sum", n: 1, open: false, text: "4 steps · 1 subagent", right: "32 s", tip: "Show the steps" });
  assert.ok(!failed);
});

test("R231 the words of the plan: '14 steps · 3 subagents · 1 failed'", () => {
  const calls = ["call1", "call2", "call3"].map((id) => agent(id));
  const others = Array.from({ length: 10 }, (_, i) => read(`r${i}`));
  const rows = calls.map((s, i) => row(`s${i}`, { toolUseId: s.id }));
  const t = draw(mainDetail(turn("One"), ...others, ...calls, bash("b1", FAILED)), { rows });
  assert.equal(itemOf(t, "s:1").text, "14 steps · 3 subagents · 1 failed");
});

test("R231 a part with 0 is left out", () => {
  assert.equal(itemOf(draw(mainDetail(turn("One"), read("r1"), bash("b1"))), "s:1").text, "2 steps");
});

test("R231 the words are the counts of the folded header, a nested subagent and its failed step too", () => {
  const rows = [...MIXED_ROWS, row("n1", { parent: "s1", depth: 2 })];
  const over = { rows, details: { n1: subDetail(bash("q1", FAILED)) } };
  const { text } = itemOf(draw(MIXED, over), "s:1");
  assert.equal(text, "4 steps · 2 subagents · 1 failed");
  assert.ok(says(itemOf(draw(MIXED, { ...over, folds: { 1: false } }), "t:1"), text), "the folded header says the same");
});

test("R231 the failed shape: with a failed step, and with a failed step of a subagent; not with none", () => {
  const failedOf = (detail, over) => Boolean(itemOf(draw(detail, over), "s:1").failed);
  assert.equal(failedOf(mainDetail(turn("One"), read("r1"), bash("b1", FAILED))), true);
  assert.equal(failedOf(MIXED, { rows: MIXED_ROWS, details: { s1: subDetail(bash("q1", FAILED)) } }), true, "the words say '1 failed'");
  assert.equal(failedOf(MIXED, { rows: MIXED_ROWS, details: { s1: subDetail(bash("q1")) } }), false);
});

test("R231 a failed step of another turn is not in the summary of this one", () => {
  const t = draw(mainDetail(turn("One"), read("r1"), bash("b1", FAILED), turn("Two"), read("r2"), bash("b2")));
  assert.deepEqual([itemOf(t, "s:1").text, itemOf(t, "s:2").text], ["2 steps · 1 failed", "2 steps"]);
  assert.ok(!itemOf(t, "s:2").failed);
});

const rightOf = (...steps) => itemOf(draw(mainDetail(turn("One"), ...steps), { live: true, rows: MIXED_ROWS }), "s:1").right;

test("R231 the right end goes from the first step of the turn, a launch too, to its last result", () => {
  assert.equal(rightOf(agent("call1", { atMs: T0 }), read("r1"), bash("b1", { doneMs: T0 + 71 * SEC })), "1 min 11 s");
});

test("R231 the last result is the latest one, not the one of the last step", () => {
  assert.equal(rightOf(read("r1", { atMs: T0, doneMs: T0 + 48 * SEC }), bash("b1", { atMs: T0 + SEC, doneMs: T0 + 3 * SEC })), "48 s");
});

test("R231 a step with no result yet leaves the time of the results that are known", () => {
  assert.equal(rightOf(read("r1", { atMs: T0, doneMs: T0 + 5 * SEC }), bash("b1", PENDING)), "5 s");
});

test("R231 the right end is empty when the time is not known: no result at all, or no start", () => {
  assert.equal(rightOf(read("r1", PENDING), bash("b1", PENDING)), "");
  assert.equal(rightOf(read("r1", { atMs: null, doneMs: null }), bash("b1", { atMs: null, doneMs: null })), "");
});

test("R252 a summary is 28 px and every item has the height of its kind", () => {
  assert.equal(ITEM_H.sum, 28);
  const t = draw(MIXED, { rows: MIXED_ROWS });
  assert.deepEqual(keys(t), ["t:1", "s:1", "c:s1"]);
  assert.deepEqual(t.heights, [50, 28, 56]);
});

// ---- R232: shown and hidden ----

test("R232 `stepsOpen` shows the lines in their place between the cards, under the summary", () => {
  const t = draw(MIXED, { rows: MIXED_ROWS, stepsOpen: [1] });
  assert.deepEqual(keys(t), ["t:1", "s:1", "a:r1", "c:s1", "a:b1", "a:r2"]);
  assert.deepEqual(t.heights, [50, 28, 28, 56, 28, 28]);
});

test("R232 / R231 the open summary keeps its words and its time, and says 'Hide the steps'", () => {
  const shut = itemOf(draw(MIXED, { rows: MIXED_ROWS }), "s:1");
  const open = itemOf(draw(MIXED, { rows: MIXED_ROWS, stepsOpen: [1] }), "s:1");
  assert.deepEqual([shut.open, shut.tip], [false, "Show the steps"]);
  assert.deepEqual(open, { ...shut, open: true, tip: "Hide the steps" });
});

test("R232 without the turn in `stepsOpen` the lines are hidden again", () => {
  const over = { rows: MIXED_ROWS };
  const before = draw(MIXED, over).items;
  assert.ok(keys(draw(MIXED, { ...over, stepsOpen: [1] })).includes("a:b1"));
  assert.deepEqual(draw(MIXED, { ...over, stepsOpen: [] }).items, before);
  assert.deepEqual(before.map((i) => i.key), ["t:1", "s:1", "c:s1"]);
});

test("R232 `stepsOpen` of one turn leaves the others folded", () => {
  const detail = mainDetail(turn("One"), read("r1"), bash("b1"), turn("Two"), read("r2"), bash("b2"));
  assert.deepEqual(keys(draw(detail, { stepsOpen: [2] })), ["t:1", "s:1", "t:2", "s:2", "a:r2", "a:b2"]);
});

test("R232 / R230 a turn with 1 line in `stepsOpen` still has no summary", () => {
  const detail = mainDetail(turn("One"), read("r1"), turn("Two"), read("r2"), bash("b2"));
  assert.deepEqual(keys(draw(detail, { stepsOpen: [1, 2] })), ["t:1", "a:r1", "t:2", "s:2", "a:r2", "a:b2"]);
});

test("R232 the shown lines, the cards and the headers are the items of delivery 1, not changed", () => {
  const over = { rows: MIXED_ROWS, live: true };
  const shown = draw(MIXED, { ...over, stepsOpen: [1] }).items;
  assert.equal(shown.filter((i) => i.kind === "sum").length, 1);
  assert.deepEqual(shown.filter((i) => i.kind !== "sum"), drawAll(MIXED, over).items);
});

// ---- R233: no array, no fold ----

test("R233 with no `stepsOpen` every line is drawn and there is no summary, as in delivery 1", () => {
  assertFolds(MIXED, 1, { rows: MIXED_ROWS });
  const t = drawAll(MIXED, { rows: MIXED_ROWS });
  assert.deepEqual(keys(t), ["t:1", "a:r1", "c:s1", "a:b1", "a:r2"]);
  assert.deepEqual(t.heights, [50, 28, 56, 28, 28]);
});

// ---- the key ----

test("AG.14.2 the key moves with `stepsOpen` and stays with an equal one", () => {
  const keyWith = (stepsOpen) => draw(MIXED, { rows: MIXED_ROWS, stepsOpen }).key;
  assert.notEqual(keyWith([1]), keyWith([]));
  assert.equal(keyWith([1]), keyWith([1]));
  assert.notEqual(drawAll(MIXED, { rows: MIXED_ROWS }).key, keyWith([]), "no array and [] draw different items");
});

test("AG.14.2 / R207 an equal `stepsOpen` gives the same object, with the summary in it", () => {
  const first = draw(MIXED, { rows: MIXED_ROWS, stepsOpen: [1] });
  assert.equal(draw(MIXED, { rows: MIXED_ROWS, stepsOpen: [1] }), first);
  assert.ok(keys(first).includes("s:1"));
});

// ---- R234: only failed ----

const FAILS = mainDetail(
  turn("Clean"), read("r1"), bash("b1"),
  turn("Fails"), bash("x1"), bash("x2", { text: "npm test", ...FAILED }), bash("x3", { text: "npm test", ...FAILED }), read("r2"),
);

test("R234 'Only failed' draws no summary and one line for each failed step, whatever `stepsOpen` is", () => {
  assertFolds(FAILS, 2);
  for (const stepsOpen of [[], [2]]) {
    const t = draw(FAILS, { failedOnly: true, stepsOpen });
    assert.deepEqual(keys(t), ["t:2", "a:x2", "a:x3"], JSON.stringify(stepsOpen));
    for (const key of ["a:x2", "a:x3"]) assert.ok(says(itemOf(t, key), "Ran npm test · 1 failed"), key);
  }
});

test("R234 without the filter the summary says how many failed, and its press reaches their line", () => {
  assert.equal(itemOf(draw(FAILS), "s:2").text, "4 steps · 2 failed");
  assert.deepEqual(keys(draw(FAILS, { stepsOpen: [2] })), ["t:1", "s:1", "t:2", "s:2", "a:x1", "a:r2"]);
});

test("R234 / R235 'Only failed' adds no live line", () => {
  assertFolds(FAILS, 2, { live: true });
  assert.deepEqual(keys(draw(FAILS, { failedOnly: true, live: true })), ["t:2", "a:x2", "a:x3"]);
});

// ---- R235: the live line ----

const TWO = [turn("One"), read("r1"), bash("b1"), turn("Two"), read("r2"), agent("call2")];
const TWO_ROWS = [row("s2", { toolUseId: "call2", startedMs: T0 + 51 * SEC, ...WORKING })];
const LAST_LINE = mainDetail(...TWO, bash("b2", { text: "npm test", ...PENDING }));

test("R235 while the main agent works, the last part of the newest turn is drawn when it is a line, in its place", () => {
  const t = draw(LAST_LINE, { rows: TWO_ROWS, live: true });
  assert.deepEqual(keys(t), ["t:1", "s:1", "t:2", "s:2", "c:s2", "a:b2"]);
  assert.deepEqual(t.heights, [50, 28, 50, 28, 72, 28]);
  assert.deepEqual([itemOf(t, "s:2").open, itemOf(t, "s:2").tip], [false, "Show the steps"], "the turn is still folded");
});

test("R235 the live line is the same item as today, with its key", () => {
  const over = { rows: TWO_ROWS, live: true };
  const line = itemOf(draw(LAST_LINE, over), "a:b2");
  assertFolds(LAST_LINE, 2, over);
  assert.equal(line.kind, "act");
  assert.ok(says(line, "Ran npm test") && says(line, "running"), JSON.stringify(line));
  assert.deepEqual(line, itemOf(drawAll(LAST_LINE, over), "a:b2"));
});

test("R235 a last line of several steps has the key of its first step", () => {
  const detail = mainDetail(turn("One"), read("r1"), bash("b1"), bash("b2", PENDING));
  assert.deepEqual(keys(draw(detail, { live: true })), ["t:1", "s:1", "a:b1"]);
});

test("R235 when the last part is a card, no line is added", () => {
  const detail = mainDetail(turn("One"), read("r1"), bash("b1"), agent("call1"));
  assert.deepEqual(keys(draw(detail, { rows: [row("s1", { toolUseId: "call1", ...WORKING })], live: true })), ["t:1", "s:1", "c:s1"]);
});

test("R235 a card with no launch that comes last is the last part too", () => {
  const detail = mainDetail(turn("One"), read("r1"), bash("b1"));
  assert.deepEqual(keys(draw(detail, { rows: [row("s1", { startedMs: T0 + MIN, ...WORKING })], live: true })), ["t:1", "s:1", "c:s1"]);
});

test("R235 no live line when the main agent does not work: `live` false, or not a boolean", () => {
  for (const live of [false, undefined, null, "working", 1]) {
    assert.deepEqual(keys(draw(LAST_LINE, { rows: TWO_ROWS, live })), ["t:1", "s:1", "t:2", "s:2", "c:s2"], String(live));
  }
});

test("R235 an older turn has no live line, also when the newest one has no step yet", () => {
  assert.deepEqual(keys(draw(mainDetail(turn("One"), read("r1"), bash("b1"), turn("Two")), { live: true })), ["t:1", "s:1", "t:2"]);
});

test("R235 the live line is not drawn twice: the lines are shown, or the turn has 1 line", () => {
  assert.deepEqual(keys(draw(LAST_LINE, { rows: TWO_ROWS, live: true, stepsOpen: [2] })), ["t:1", "s:1", "t:2", "s:2", "a:r2", "c:s2", "a:b2"]);
  const single = mainDetail(turn("One"), read("r1"), bash("b1"), turn("Two"), read("r2"));
  assert.deepEqual(keys(draw(single, { live: true })), ["t:1", "s:1", "t:2", "a:r2"]);
});

// ---- R236: the fold of the header ----

test("R236 a folded turn is its header with the counts: no summary, no line, no live line", () => {
  assertFolds(MIXED, 1, { rows: MIXED_ROWS });
  for (const stepsOpen of [[], [1]]) {
    const t = draw(MIXED, { rows: MIXED_ROWS, live: true, folds: { 1: false }, stepsOpen });
    assert.deepEqual(keys(t), ["t:1"], JSON.stringify(stepsOpen));
    assert.ok(says(itemOf(t, "t:1"), "4 steps · 1 subagent"));
  }
});

test("R236 / AC-AG-13 of 5 turns the two older ones have no summary; one that he opens has it", () => {
  const detail = mainDetail(...[1, 2, 3, 4, 5].flatMap((n) => [turn(`Turn ${n}`), read(`r${n}`), bash(`b${n}`)]));
  assert.deepEqual(keys(draw(detail)), ["t:1", "t:2", "t:3", "s:3", "t:4", "s:4", "t:5", "s:5"]);
  assert.deepEqual(keys(draw(detail, { folds: { 1: true } })).slice(0, 3), ["t:1", "s:1", "t:2"]);
});

// ---- the press ----

test("R232 / AG.14.2 pressOf of a summary key", () => {
  assert.deepEqual(pressOf("s:3"), { kind: "steps", n: 3 });
  assert.deepEqual(pressOf("s:0"), { kind: "steps", n: 0 });
  for (const key of ["s", "s:", "s:x", "s:-1", "s:1.5", "s:3x"]) assert.equal(pressOf(key), null, JSON.stringify(key));
});

// ---- totality ----

const NOT_ARRAYS = [undefined, null, 0, 1, NaN, -1, "", "1", "x", true, {}, { 0: 1, length: 1 }, () => [1]];

test("totality: a `stepsOpen` that is not an array draws every line, as with none", () => {
  assertFolds(MIXED, 1, { rows: MIXED_ROWS });
  const all = drawAll(MIXED, { rows: MIXED_ROWS });
  for (const stepsOpen of NOT_ARRAYS) {
    const t = draw(MIXED, { rows: MIXED_ROWS, stepsOpen });
    assert.deepEqual(t.items, all.items, String(stepsOpen));
    assert.deepEqual(t.heights, all.heights, String(stepsOpen));
    assert.equal(typeof t.key, "string", String(stepsOpen));
  }
});

test("totality: an array of things that are not turns of the session folds every turn", () => {
  const folded = draw(MIXED, { rows: MIXED_ROWS }).items;
  assert.deepEqual(folded.map((i) => i.key), ["t:1", "s:1", "c:s1"]);
  for (const junk of [null, undefined, NaN, Infinity, -1, 0, 1.5, 99, "x", {}, [], true]) {
    assert.deepEqual(draw(MIXED, { rows: MIXED_ROWS, stepsOpen: [junk] }).items, folded, String(junk));
  }
  assert.ok(keys(draw(MIXED, { rows: MIXED_ROWS, stepsOpen: [null, "x", 99, 1] })).includes("a:b1"), "a turn number among them still counts");
});

test("totality: with the fold on, wrong types in the other fields give items with a height each", () => {
  assertFolds(MIXED, 1, { rows: MIXED_ROWS });
  const good = inputOf(MIXED, { rows: MIXED_ROWS, stepsOpen: [], live: true });
  const check = (t, name) => {
    assert.equal(t.heights.length, t.items.length, name);
    assert.ok(t.heights.every((h) => Number.isFinite(h)), name);
    assert.equal(typeof t.key, "string", name);
  };
  for (const junk of [...NOT_ARRAYS, [], [null], [undefined, 5, "x", {}, []]]) {
    for (const field of Object.keys(good)) check(timelineOf({ ...good, [field]: junk }), `${field} = ${String(junk)}`);
    check(timelineOf({ ...good, detail: { ...MIXED, steps: junk } }), `steps = ${String(junk)}`);
  }
  check(timelineOf({ ...good, detail: { ...MIXED, steps: [null, 5, "x", {}, []] } }), "steps of wrong types");
});

test("the model does not change the `stepsOpen` it gets", () => {
  const stepsOpen = Object.freeze([1]);
  assert.ok(keys(draw(MIXED, { rows: MIXED_ROWS, stepsOpen })).includes("s:1"));
  assert.deepEqual(stepsOpen, [1]);
});
