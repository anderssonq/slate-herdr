// AC-AG-13, 14, 15, 22, 39 (model): the steps of the main agent as activity lines, the folds, the limit of 20 cards and "Only failed"
// (mods/sh-subagents/agents-timeline.js, plan AG.2; rulings R195 to R198, R207, R211). Pure model: no gpui, no host.
// Assumptions, where the plan names no shape:
//   - `lineWords().text` is the whole line, with " · n failed" at its end; `failed` is the count of failed steps.
//   - `folds` is a plain object { [turn number]: open } and `shownAll` an array of turn numbers.
//   - the fields of an item other than `key` and `kind` have no fixed name: a test looks for the exact string anywhere in the item (`says`).
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyDetail } from "../lib/subagents-claude.js";
import * as timeline from "../mods/sh-subagents/agents-timeline.js";
import { ITEM_H, groupOf, lineWords, timelineOf } from "../mods/sh-subagents/agents-timeline.js";

const T0 = 1_800_000_000_000;
const SEC = 1000;
const MIN = 60_000;
const NOW = T0 + 60 * MIN;
const CWD = "/work/invented-app";

const step = (id, tool, over = {}) => ({ id, tool, text: `Invented ${id}`, done: true, failed: false, ...over });
const read = (id, over = {}) => step(id, "Read", { path: `${CWD}/src/${id}.js`, ...over });
const bash = (id, over = {}) => step(id, "Bash", over);
const edit = (id, over = {}) => step(id, "Edit", { path: `${CWD}/lib/${id}.js`, ...over });
const write = (id, over = {}) => step(id, "Write", { path: `${CWD}/docs/${id}.md`, ...over });
const turn = (text) => ({ turn: true, text });
const FAILED = { failed: true };
const PENDING = { done: false, doneMs: null };

// The entries are 10 s apart, in transcript order; a result comes 2 s after its call.
const timed = (entries) => entries.map((e, i) => {
  const atMs = e.atMs ?? T0 + i * 10 * SEC;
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
  state: "finished", quiet: false, startedMs: T0, activityMs: T0 + MIN, size: 0, known: true, ...over,
});
const subDetail = (...steps) => ({ ...emptyDetail(), rev: 1, steps: timed(steps) });
const draw = (detail, over = {}) => timelineOf({
  detail, rows: [], details: {}, now: NOW, cwd: CWD, live: false, folds: {}, shownAll: [], failedOnly: false, selected: null, ...over,
});

const valuesOf = (v) => (v !== null && typeof v === "object" ? Object.values(v).flatMap(valuesOf) : [v]);
const says = (item, text) => valuesOf(item).includes(text);
const keys = (t) => t.items.map((i) => i.key);
const itemOf = (t, key) => {
  const found = t.items.find((i) => i.key === key);
  assert.ok(found, `no item ${key} in ${keys(t).join(" ")}`);
  return found;
};
const words = (...steps) => lineWords(timed(steps), { cwd: CWD, live: false });

// ---- G3: the words of each group ----

test("AC-AG-14 each tool is in its group; any other tool is a group of its own name", () => {
  for (const tool of ["Read", "Grep", "Glob"]) assert.equal(groupOf(tool), "look", tool);
  for (const tool of ["Edit", "Write", "NotebookEdit"]) assert.equal(groupOf(tool), "change", tool);
  assert.equal(groupOf("Bash"), "run");
  assert.equal(groupOf("WebFetch"), "other:WebFetch");
  assert.equal(groupOf("Agent"), "other:Agent");
});

const TABLE = [
  ["Look, 1 read", [read("a")], "Read 1 file"],
  ["Look, 14 reads", Array.from({ length: 14 }, (_, i) => read(`f${i}`)), "Read 14 files"],
  ["Look, the same file twice", [read("a"), read("b", { path: `${CWD}/src/a.js` })], "Read 1 file"],
  ["Look, 1 search", [step("g", "Grep")], "Searched 1 pattern"],
  ["Look, Grep and Glob", [step("g", "Grep"), step("h", "Glob")], "Searched 2 patterns"],
  ["Look, the same pattern twice counts two steps (C8)", [step("g", "Grep", { text: "invented" }), step("h", "Grep", { text: "invented" })], "Searched 2 patterns"],
  ["Look, reads and searches", [...Array.from({ length: 14 }, (_, i) => read(`f${i}`)), ...Array.from({ length: 6 }, (_, i) => step(`g${i}`, "Grep"))], "Read 14 files, searched 6 patterns"],
  ["Look, a search before the read", [step("g", "Glob"), read("a")], "Read 1 file, searched 1 pattern"],
  ["Look, a failed read", [read("a", FAILED)], "Read 1 file · 1 failed"],
  ["Look, 3 reads and 2 failed", [read("a", FAILED), read("b"), read("c", FAILED)], "Read 3 files · 2 failed"],
  ["Change, 1 edit", [edit("idle")], "Edited lib/idle.js"],
  ["Change, 1 write", [write("a")], "Wrote docs/a.md"],
  ["Change, 1 notebook", [step("n", "NotebookEdit", { path: `${CWD}/n.ipynb` })], "Edited n.ipynb"],
  ["Change, 3 edits", [edit("a"), edit("b"), edit("c")], "Edited 3 files"],
  ["Change, 3 writes", [write("a"), write("b"), write("c")], "Wrote 3 files"],
  ["Change, writes and one edit", [write("a"), edit("b"), write("c")], "Edited 3 files"],
  ["Change, the same file 3 times", [edit("idle"), edit("x", { path: `${CWD}/lib/idle.js` }), edit("y", { path: `${CWD}/lib/idle.js` })], "Edited lib/idle.js"],
  ["Change, a write and an edit of one file", [write("a"), edit("x", { path: `${CWD}/docs/a.md` })], "Edited docs/a.md"],
  ["Change, steps with no path count one file each", [edit("a", { path: undefined }), edit("b", { path: undefined })], "Edited 2 files"],
  ["Change, a file outside the folder keeps its path", [edit("a", { path: "/work/other/a.js" })], "Edited /work/other/a.js"],
  ["Change, a failed edit", [edit("idle", FAILED)], "Edited lib/idle.js · 1 failed"],
  ["Change, 3 writes and 1 failed", [write("a"), write("b", FAILED), write("c")], "Wrote 3 files · 1 failed"],
  ["Run, 1 command", [bash("a", { text: "Run the invented tests" })], "Ran Run the invented tests"],
  ["Run, the same text twice", [bash("a", { text: "npm test" }), bash("b", { text: "npm test" })], "Ran npm test twice"],
  ["Run, the same text 3 times", ["a", "b", "c"].map((id) => bash(id, { text: "npm test" })), "Ran npm test 3 times"],
  ["Run, 2 texts", [bash("a"), bash("b")], "Ran 2 commands"],
  ["Run, 12 commands, two of them the same", [...Array.from({ length: 11 }, (_, i) => bash(`c${i}`)), bash("z", { text: "Invented c0" })], "Ran 12 commands"],
  ["Run, a failed command", [bash("a", { text: "npm test", ...FAILED })], "Ran npm test · 1 failed"],
  ["Run, the same text twice and 1 failed", [bash("a", { text: "npm test", ...FAILED }), bash("b", { text: "npm test" })], "Ran npm test twice · 1 failed"],
  ["Run, 12 commands and 2 failed", Array.from({ length: 12 }, (_, i) => bash(`c${i}`, { failed: i < 2 })), "Ran 12 commands · 2 failed"],
  ["Other, 1 step", [step("w", "WebFetch", { text: "an invented page" })], "WebFetch: an invented page"],
  ["Other, 2 steps", [step("w", "WebFetch"), step("x", "WebFetch")], "WebFetch · 2 times"],
  ["Other, 4 steps", ["a", "b", "c", "d"].map((id) => step(id, "SendMessage")), "SendMessage · 4 times"],
  ["Other, a failed step", [step("w", "WebFetch", { text: "an invented page", ...FAILED })], "WebFetch: an invented page · 1 failed"],
  ["Other, 4 steps and 1 failed", ["a", "b", "c", "d"].map((id, i) => step(id, "SendMessage", { failed: i === 3 })), "SendMessage · 4 times · 1 failed"],
];
for (const [name, steps, text] of TABLE) {
  test(`AC-AG-14 ${name}: "${text}"`, () => {
    const line = words(...steps);
    assert.equal(line.text, text);
    assert.equal(line.failed, steps.filter((s) => s.failed).length);
  });
}

test("AC-AG-14 the text of a line is one line with no control character and no ANSI", () => {
  const dirty = "first\u001b[31m red\nsecond\u0007";
  for (const steps of [[bash("a", { text: dirty })], [step("w", "WebFetch", { text: dirty })], [edit("e", { path: `${CWD}/a\nb\u001b[31m.js` })], [step("t", "Ba\u001b[31md\nTool")]]) {
    const { text } = words(...steps);
    assert.doesNotMatch(text, /[\u0000-\u001f\u007f]/);
    assert.ok(!text.includes("[31m"), text);
  }
});

test("AC-AG-14 the right end is the time from the first step to the last result", () => {
  const steps = [bash("a", { atMs: T0, doneMs: T0 + 5 * SEC }), bash("b", { atMs: T0 + 10 * SEC, doneMs: T0 + 71 * SEC })];
  assert.equal(lineWords(steps, { cwd: CWD, live: false }).right, "1 min 11 s");
  assert.equal(lineWords([bash("a", { atMs: T0, doneMs: T0 + 200 })], { cwd: CWD, live: true }).right, "<1 s");
});

test("AC-AG-14 / G3 the last result is the latest one, not the one of the last step", () => {
  const steps = [bash("a", { atMs: T0, doneMs: T0 + 48 * SEC }), bash("b", { atMs: T0 + SEC, doneMs: T0 + 3 * SEC })];
  assert.equal(lineWords(steps, { cwd: CWD, live: false }).right, "48 s");
});

test("AC-AG-14 / C6 a run with no result says 'running' while the main agent works, and nothing when it is at rest", () => {
  const steps = [bash("a", { atMs: T0, ...PENDING })];
  assert.equal(lineWords(steps, { cwd: CWD, live: true }).right, "running");
  assert.equal(lineWords(steps, { cwd: CWD, live: false }).right, "");
});

test("AC-AG-14 the timeline draws those words on its activity line, with the same right end", () => {
  const detail = mainDetail(turn("Invented request"), bash("a", { text: "npm test", ...FAILED }), bash("b", { text: "npm test" }));
  const line = itemOf(draw(detail), "a:a");
  assert.equal(line.kind, "act");
  assert.ok(says(line, "Ran npm test twice · 1 failed"), JSON.stringify(line));
  assert.ok(says(line, "12 s"), JSON.stringify(line));
});

test("AC-AG-14 / C6 the timeline says 'running' only when `live` is true", () => {
  const detail = mainDetail(turn("Invented request"), bash("a", PENDING));
  assert.ok(says(itemOf(draw(detail, { live: true }), "a:a"), "running"));
  assert.ok(!says(itemOf(draw(detail, { live: false }), "a:a"), "running"));
});

// ---- the borders ----

test("AC-AG-15 Read, Read, Bash, Read are three lines in that order", () => {
  const t = draw(mainDetail(turn("Invented request"), read("r1"), read("r2"), bash("b1"), read("r3")));
  assert.deepEqual(keys(t), ["t:1", "a:r1", "a:b1", "a:r3"]);
  assert.ok(says(itemOf(t, "a:r1"), "Read 2 files"));
  assert.ok(says(itemOf(t, "a:b1"), "Ran Invented b1"));
  assert.ok(says(itemOf(t, "a:r3"), "Read 1 file"));
});

test("AC-AG-15 a new turn between two reads makes two lines", () => {
  const t = draw(mainDetail(turn("First"), read("r1"), turn("Second"), read("r2")));
  assert.deepEqual(keys(t), ["t:1", "a:r1", "t:2", "a:r2"]);
});

test("AC-AG-15 the launch of a subagent between two reads makes two lines, and the launch is a card, never a line", () => {
  const detail = mainDetail(turn("Invented request"), read("r1"), step("call", "Agent"), read("r2"));
  const t = draw(detail, { rows: [row("s1", { toolUseId: "call" })] });
  assert.deepEqual(keys(t), ["t:1", "a:r1", "c:s1", "a:r2"]);
});

test("AC-AG-15 / R195 an Agent call with no subagent is a border too, and says 'Agent: <text>'", () => {
  const t = draw(mainDetail(turn("Invented request"), read("r1"), step("call", "Agent", { text: "an invented task" }), read("r2")));
  assert.deepEqual(keys(t), ["t:1", "a:r1", "a:call", "a:r2"]);
  assert.ok(says(itemOf(t, "a:call"), "Agent: an invented task"));
});

test("AC-AG-15 / R195 the launch of a subagent by a tool with an old name is a border and a card", () => {
  const detail = mainDetail(turn("Invented request"), read("r1"), step("call", "Task"), read("r2"));
  const t = draw(detail, { rows: [row("s1", { toolUseId: "call" })] });
  assert.deepEqual(keys(t), ["t:1", "a:r1", "c:s1", "a:r2"]);
});

test("AC-AG-15 two other tools side by side are two lines", () => {
  const t = draw(mainDetail(turn("Invented request"), step("w", "WebFetch"), step("m", "SendMessage")));
  assert.deepEqual(keys(t), ["t:1", "a:w", "a:m"]);
});

test("AC-AG-15 / G2 a read before the first turn is under 'Session start' and is not joined with the one after it", () => {
  const t = draw(mainDetail(read("r0"), turn("First"), read("r1")));
  assert.deepEqual(keys(t), ["t:0", "a:r0", "t:1", "a:r1"]);
  assert.equal(t.items[0].kind, "start");
  assert.equal(t.items[2].kind, "turn");
  assert.ok(says(t.items[0], "Session start"));
});

// ---- the folds ----

const FIVE = [
  turn("One"), read("r1"), bash("b1", FAILED), bash("c1"), turn("Two"), read("r2"), turn("Three"), read("r3"), turn("Four"), read("r4"), turn("Five"), read("r5"),
];
const inTurnOne = (over = {}) => row("s1", { startedMs: T0 + 35 * SEC, ...over }); // turn 1 runs from T0 to T0 + 40 s
const openTurns = (t) => [1, 2, 3, 4, 5, 6].filter((n) => keys(t).includes(`a:r${n}`));

test("AC-AG-13 of 5 turns the newest 3 are open; the two older ones are one item each", () => {
  const t = draw(mainDetail(...FIVE));
  assert.deepEqual(keys(t), ["t:1", "t:2", "t:3", "a:r3", "t:4", "a:r4", "t:5", "a:r5"]);
});

test("AC-AG-13 / G6 a folded header has its counts; a part with 0 is left out", () => {
  const t = draw(mainDetail(...FIVE), { rows: [inTurnOne()] });
  assert.ok(says(itemOf(t, "t:1"), "3 steps · 1 subagent · 1 failed"), JSON.stringify(itemOf(t, "t:1")));
  assert.ok(says(itemOf(t, "t:2"), "1 step"), JSON.stringify(itemOf(t, "t:2")));
  const two = draw(mainDetail(...FIVE), { rows: [inTurnOne(), inTurnOne({ id: "s2" })] });
  assert.ok(says(itemOf(two, "t:1"), "3 steps · 2 subagents · 1 failed"));
});

test("AC-AG-13 a Working subagent in turn 1 opens it, and only it", () => {
  const t = draw(mainDetail(...FIVE), { rows: [inTurnOne({ state: "working", activityMs: NOW })] });
  assert.deepEqual(openTurns(t), [1, 3, 4, 5]);
  assert.ok(keys(t).includes("c:s1"));
  assert.deepEqual(openTurns(draw(mainDetail(...FIVE), { rows: [inTurnOne()] })), [3, 4, 5], "a finished one does not");
});

test("AC-AG-13 / R198 a Working nested subagent opens the turn of its card", () => {
  const rows = [inTurnOne(), row("n1", { parent: "s1", depth: 2, state: "working", startedMs: T0 + 36 * SEC, activityMs: NOW })];
  assert.deepEqual(openTurns(draw(mainDetail(...FIVE), { rows })), [1, 3, 4, 5]);
});

test("AC-AG-13 a choice changes one turn", () => {
  assert.deepEqual(openTurns(draw(mainDetail(...FIVE), { folds: { 1: true } })), [1, 3, 4, 5]);
  assert.deepEqual(openTurns(draw(mainDetail(...FIVE), { folds: { 4: false } })), [3, 5]);
});

test("AC-AG-13 / R198 a choice to fold wins over a Working subagent", () => {
  const t = draw(mainDetail(...FIVE), { rows: [inTurnOne({ state: "working", activityMs: NOW })], folds: { 1: false } });
  assert.deepEqual(openTurns(t), [3, 4, 5]);
});

test("AC-AG-13 the choice stays when the next cycle brings a new turn; a turn with no choice follows the newest 3", () => {
  const next = { ...mainDetail(...FIVE, turn("Six"), read("r6")), rev: 2 };
  assert.deepEqual(openTurns(draw(next)), [4, 5, 6]);
  assert.deepEqual(openTurns(draw(next, { folds: { 1: true, 5: false } })), [1, 4, 6]);
  assert.deepEqual(openTurns(draw(next, { folds: { 3: true } })), [3, 4, 5, 6]);
});

test("AC-AG-13 / R198 'Session start' is the oldest header: open with 2 turns, folded with 3", () => {
  const two = draw(mainDetail(read("r0"), turn("One"), read("r1"), turn("Two"), read("r2")));
  assert.deepEqual(keys(two), ["t:0", "a:r0", "t:1", "a:r1", "t:2", "a:r2"]);
  const entries = [read("r0"), turn("One"), read("r1"), turn("Two"), read("r2"), turn("Three"), read("r3")];
  assert.deepEqual(keys(draw(mainDetail(...entries))), ["t:0", "t:1", "a:r1", "t:2", "a:r2", "t:3", "a:r3"]);
  assert.ok(keys(draw(mainDetail(...entries), { folds: { 0: true } })).includes("a:r0"));
});

// ---- the limit of 20 cards ----

const launches = (n) => Array.from({ length: n }, (_, i) => step(`call${i}`, "Agent"));
const launched = (n, over = () => ({})) => Array.from({ length: n }, (_, i) => row(`s${i}`, { toolUseId: `call${i}`, startedMs: T0 + (i + 1) * 10 * SEC, ...over(i) }));
const cardsOf = (t) => keys(t).filter((k) => k.startsWith("c:"));

test("AC-AG-22 60 subagents in one turn with 2 Working: both of them and the newest 18, in transcript order, then 'Show 40 more subagents'", () => {
  const rows = launched(60, (i) => (i === 3 || i === 7 ? { state: "working", activityMs: NOW } : {}));
  const t = draw(mainDetail(turn("Many"), ...launches(60)), { rows });
  assert.deepEqual(cardsOf(t), ["c:s3", "c:s7", ...Array.from({ length: 18 }, (_, i) => `c:s${42 + i}`)]);
  assert.deepEqual([itemOf(t, "c:s3").kind, itemOf(t, "c:s7").kind, itemOf(t, "c:s59").kind], ["card-live", "card-live", "card"]);
  const last = t.items.at(-1);
  assert.deepEqual([last.key, last.kind], ["m:1", "more"]);
  assert.ok(says(last, "Show 40 more subagents"), JSON.stringify(last));
});

test("AC-AG-22 after 'show more' the turn draws all 60 and no 'more' item", () => {
  const t = draw(mainDetail(turn("Many"), ...launches(60)), { rows: launched(60), shownAll: [1] });
  assert.deepEqual(cardsOf(t), Array.from({ length: 60 }, (_, i) => `c:s${i}`));
  assert.ok(!keys(t).includes("m:1"));
});

test("AC-AG-22 'show more' of one turn leaves the limit of another", () => {
  const second = Array.from({ length: 30 }, (_, i) => step(`late${i}`, "Agent"));
  const detail = mainDetail(turn("One"), ...launches(30), turn("Two"), ...second);
  const rows = [...launched(30), ...second.map((s, i) => row(`z${i}`, { toolUseId: s.id, startedMs: T0 + (32 + i) * 10 * SEC }))];
  const t = draw(detail, { rows, shownAll: [2] });
  assert.equal(cardsOf(t).filter((k) => k.startsWith("c:s")).length, 20);
  assert.equal(cardsOf(t).filter((k) => k.startsWith("c:z")).length, 30);
  assert.deepEqual(keys(t).filter((k) => k.startsWith("m:")), ["m:1"]);
});

test("AC-AG-22 20 subagents need no 'more' item; 21 say 'Show 1 more subagent'", () => {
  const t20 = draw(mainDetail(turn("Many"), ...launches(20)), { rows: launched(20) });
  assert.equal(cardsOf(t20).length, 20);
  assert.ok(!keys(t20).includes("m:1"));
  const t21 = draw(mainDetail(turn("Many"), ...launches(21)), { rows: launched(21) });
  assert.equal(cardsOf(t21).length, 20);
  assert.ok(!cardsOf(t21).includes("c:s0"), "the oldest is the one left out");
  assert.ok(says(itemOf(t21, "m:1"), "Show 1 more subagent"));
});

test("AC-AG-22 / R198 the newest are those that started last, not those that are last in the transcript", () => {
  const rows = launched(25, (i) => ({ startedMs: T0 + (100 - i) * 10 * SEC }));
  const t = draw(mainDetail(turn("Many"), ...launches(25)), { rows });
  assert.deepEqual(cardsOf(t), Array.from({ length: 20 }, (_, i) => `c:s${i}`));
});

test("AC-AG-22 / R198 a nested subagent goes with its card and does not count for the 20", () => {
  const nested = (n, parent) => row(n, { parent, depth: 2, startedMs: T0 + 15 * SEC });
  const full = draw(mainDetail(turn("Many"), ...launches(20)), { rows: [...launched(20), nested("n1", "s0"), nested("n2", "s19")] });
  assert.equal(cardsOf(full).length, 20);
  assert.ok(keys(full).includes("n:n1") && keys(full).includes("n:n2"));
  assert.ok(!keys(full).includes("m:1"));
  const cut = draw(mainDetail(turn("Many"), ...launches(21)), { rows: [...launched(21), nested("n1", "s0"), nested("n2", "s20")] });
  assert.ok(!keys(cut).includes("n:n1"), "its card is not drawn");
  assert.ok(keys(cut).includes("n:n2"));
});

// ---- only failed ----

const MIXED = mainDetail(
  turn("Clean"), read("r1"), bash("b1"),
  turn("Main fails"), bash("x1"), bash("x2", { text: "npm test", ...FAILED }), bash("x3", { text: "npm test", ...FAILED }), read("r2"),
  turn("Subagents"), step("callA", "Agent"), step("callB", "Agent"), step("callC", "Agent"),
);
const MIXED_ROWS = [row("sa", { toolUseId: "callA" }), row("sb", { toolUseId: "callB", state: "stopped" }), row("sc", { toolUseId: "callC", state: "interrupted" })];
const MIXED_DETAILS = { sa: subDetail(bash("q1", FAILED), bash("q2")), sb: subDetail(bash("q3")), sc: subDetail(bash("q4")) };

test("AC-AG-39 'Only failed' keeps the turns with a failed step, each failed step on its own line, and the cards that have one", () => {
  const t = draw(MIXED, { rows: MIXED_ROWS, details: MIXED_DETAILS, failedOnly: true });
  assert.deepEqual(keys(t), ["t:2", "a:x2", "a:x3", "t:3", "c:sa"]);
  assert.ok(says(itemOf(t, "a:x2"), "Ran npm test · 1 failed"), JSON.stringify(itemOf(t, "a:x2")));
  assert.ok(says(itemOf(t, "a:x3"), "Ran npm test · 1 failed"));
});

test("AC-AG-39 a second press shows everything again", () => {
  const over = { rows: MIXED_ROWS, details: MIXED_DETAILS };
  const before = draw(MIXED, over);
  draw(MIXED, { ...over, failedOnly: true });
  assert.deepEqual(draw(MIXED, { ...over, failedOnly: false }).items, before.items);
  assert.deepEqual(keys(before), ["t:1", "a:r1", "a:b1", "t:2", "a:x1", "a:r2", "t:3", "c:sa", "c:sb", "c:sc"]);
});

test("AC-AG-39 Stopped and Interrupted are not failed steps", () => {
  const t = draw(MIXED, { rows: MIXED_ROWS, details: { ...MIXED_DETAILS, sa: subDetail(bash("q1")) }, failedOnly: true });
  assert.deepEqual(keys(t), ["t:2", "a:x2", "a:x3"]);
});

test("AC-AG-39 a nested subagent with a failed step is drawn, and one with none is not", () => {
  const rows = [...MIXED_ROWS, row("n1", { parent: "sa", depth: 2 }), row("n2", { parent: "sa", depth: 2 })];
  const t = draw(MIXED, { rows, details: { ...MIXED_DETAILS, n1: subDetail(bash("q5", FAILED)), n2: subDetail(bash("q6")) }, failedOnly: true });
  assert.deepEqual(keys(t), ["t:2", "a:x2", "a:x3", "t:3", "c:sa", "n:n1"]);
});

test("AC-AG-39 a failed step before the first turn stays under 'Session start'", () => {
  const t = draw(mainDetail(bash("b0", FAILED), read("r0"), turn("One"), read("r1")), { failedOnly: true });
  assert.deepEqual(keys(t), ["t:0", "a:b0"]);
});

test("AC-AG-39 with no failed step 'Only failed' leaves nothing", () => {
  assert.deepEqual(draw(mainDetail(turn("One"), read("r1")), { failedOnly: true }).items, []);
});

// ---- the heights and the key ----

const fullFixture = () => {
  const rows = [...launched(30, (i) => (i === 0 ? { state: "working", activityMs: NOW } : {})), row("n1", { parent: "s0", depth: 2 })];
  return draw(mainDetail(read("r0"), turn("Many"), read("r1"), bash("b1"), edit("e1"), ...launches(30)), { rows, stepsOpen: [], filesOpen: [1] });
};

test("R196 every item has the stated height of its kind and a key of its own", () => {
  assert.deepEqual(ITEM_H, { turn: 50, start: 32, act: 28, card: 56, "card-live": 72, nested: 30, more: 28, sum: 28, files: 28, file: 24 });
  const t = fullFixture();
  assert.deepEqual(new Set(t.items.map((i) => i.kind)), new Set(Object.keys(ITEM_H)), "the fixture has every kind");
  assert.deepEqual(t.heights, t.items.map((i) => ITEM_H[i.kind]));
  assert.equal(new Set(keys(t)).size, t.items.length);
});

test("R268 there is no duration bar: no barOf export and no item with a bar field", () => {
  assert.ok(!("barOf" in timeline), "barOf is exported");
  const t = fullFixture();
  assert.ok(t.items.some((i) => i.kind === "card-live"), "the fixture has cards (control)");
  for (const item of t.items) assert.ok(!("bar" in item), JSON.stringify(item));
});

test("R207 the key is a string that stays inside a minute and moves with the detail, the rows, the folds, the filter and the minute", () => {
  const detail = mainDetail(...FIVE);
  const over = { rows: [inTurnOne()], now: NOW + 5 * SEC };
  const { key } = draw(detail, over);
  assert.equal(typeof key, "string");
  assert.equal(draw(detail, over).key, key);
  assert.equal(draw(detail, { ...over, now: NOW + 35 * SEC }).key, key, "30 s later");
  assert.notEqual(draw(detail, { ...over, now: NOW + 5 * SEC + MIN }).key, key, "a minute later");
  assert.notEqual(draw({ ...detail, rev: 2 }, over).key, key, "new bytes");
  assert.notEqual(draw(detail, { ...over, rows: [inTurnOne({ state: "stopped" })] }).key, key, "another state");
  assert.notEqual(draw(detail, { ...over, folds: { 1: true } }).key, key, "a fold");
  assert.notEqual(draw(detail, { ...over, shownAll: [1] }).key, key, "show more");
  assert.notEqual(draw(detail, { ...over, failedOnly: true }).key, key, "the filter");
});

test("AC-AG-14 a session with nothing yet has no item", () => {
  const t = draw(mainDetail());
  assert.deepEqual([t.items, t.heights], [[], []]);
});

// ---- totality ----

const JUNK = [undefined, null, 0, NaN, -1, "", "x", true, [], {}, [null], [undefined, 5, "x", {}, []], () => 1];

test("totality: groupOf and lineWords return a value for null, undefined and wrong types", () => {
  assert.equal(typeof groupOf(), "string");
  for (const a of JUNK) {
    assert.equal(typeof groupOf(a), "string");
    for (const b of JUNK) {
      const line = lineWords(a, b);
      assert.deepEqual([typeof line.text, typeof line.right, typeof line.failed], ["string", "string", "number"]);
    }
  }
});

test("totality: timelineOf returns items and as many heights for null, undefined and wrong types in each field", () => {
  const good = { detail: MIXED, rows: MIXED_ROWS, details: MIXED_DETAILS, now: NOW, cwd: CWD, live: true, folds: {}, shownAll: [], failedOnly: false, selected: null };
  const check = (t, name) => {
    assert.ok(Array.isArray(t.items), name);
    assert.equal(t.heights.length, t.items.length, name);
    assert.ok(t.heights.every((h) => typeof h === "number"), name);
    assert.equal(typeof t.key, "string", name);
  };
  check(timelineOf(), "no argument");
  for (const j of JUNK) {
    check(timelineOf(j), String(j));
    for (const field of Object.keys(good)) check(timelineOf({ ...good, [field]: j }), `${field} = ${String(j)}`);
    for (const field of ["steps", "talk"]) check(timelineOf({ ...good, detail: { ...MIXED, [field]: j } }), `detail.${field} = ${String(j)}`);
    check(timelineOf({ ...good, detail: { ...MIXED, talk: { turns: j } } }), `turns = ${String(j)}`);
    check(timelineOf({ ...good, details: { sa: j, sb: { steps: j, usage: j } } }), `a detail = ${String(j)}`);
  }
});
