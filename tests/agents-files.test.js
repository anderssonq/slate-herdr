// The files that a turn changed (model): which steps count, the text of a path, the items of the timeline and their presses, and the request
// for Changes (mods/sh-subagents/agents-files.js and agents-timeline.js, plan AG.14; rulings R238 to R243, R252). Pure model: no gpui, no host.
// Assumptions, where the plan leaves it open:
//   - `i` in `p:<n>:<i>` is the place of the file in the list, from 0.
//   - the files line is right after the header (after the summary item when there is one), so before every activity line and card.
//   - "unread" follows the "+" of agents-summary.js (R204): a row with bytes whose detail is missing, failed or older than its size; a Working
//     one that was read once does not count as unread.
//   - when Changes is already shown the commands are [], as `showCommands` and the request of Files: a press never hides the panel.
// The order across lists and the words `1+ files changed` are ruling R253 (plan AG.15).
// Not asserted, because the plan does not say it: the place of a step with no time and no timed step before it, when another list has times,
// the tooltip of the files line and of a file inside the project, and if `jump` is already true while the jump is not built.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emptyDetail } from "../lib/subagents-claude.js";

const root = new URL("..", import.meta.url);
const FILES = "mods/sh-subagents/agents-files.js";
const load = async (rel) => {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
};
const files = () => load(FILES);
const timeline = () => load("mods/sh-subagents/agents-timeline.js");

const T0 = 1_800_000_000_000;
const SEC = 1000;
const MIN = 60_000;
const NOW = T0 + 60 * MIN;
const CWD = "/work/invented-app";
const OUTSIDE = "Outside this project";
const HOME_FILE = "/homes/invented-person/private/notes/plan.md";

const step = (id, tool, over = {}) => ({ id, tool, text: `Invented ${id}`, done: true, failed: false, ...over });
const read = (id, over = {}) => step(id, "Read", { path: `${CWD}/src/${id}.js`, ...over });
const bash = (id, over = {}) => step(id, "Bash", over);
const agent = (id, over = {}) => step(id, "Agent", over);
const edit = (id, over = {}) => step(id, "Edit", { path: `${CWD}/lib/${id}.js`, ...over });
const write = (id, over = {}) => step(id, "Write", { path: `${CWD}/docs/${id}.md`, ...over });
const notebook = (id, over = {}) => step(id, "NotebookEdit", { path: `${CWD}/${id}.ipynb`, ...over });
const edits = (n) => Array.from({ length: n }, (_, i) => edit(`f${i}`));
const turn = (text) => ({ turn: true, text });
const FAILED = { failed: true };
const PENDING = { done: false, doneMs: null };

// The entries are 10 s apart, in transcript order: entry i is at `from` + i * 10 s. A result comes 2 s after its call.
const timed = (entries, from = T0) => entries.map((e, i) => {
  const atMs = from + i * 10 * SEC;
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
const SIZE = 500;
const row = (id, over = {}) => ({
  id, type: "general-purpose", description: `Invented task ${id}`, model: "claude-test-model", depth: 1, parent: null, toolUseId: null,
  state: "finished", quiet: false, startedMs: T0 + 25 * SEC, activityMs: T0 + 30 * MIN, size: SIZE, known: true, ...over,
});
// Read to the listed size; its steps come 10 min after every step of the main agent, so list order and time order agree.
const subDetail = (...steps) => ({ ...emptyDetail(), offset: SIZE, rev: 1, steps: timed(steps, T0 + 10 * MIN) });

const inputOf = (detail, over = {}) => ({
  detail, rows: [], details: {}, now: NOW, cwd: CWD, live: false, folds: {}, shownAll: [], failedOnly: false, selected: null, ...over,
});
// `filesOpen` is [] when a case does not give it: the line is there and its list is hidden.
const draw = async (detail, over = {}) => (await timeline()).timelineOf(inputOf(detail, { filesOpen: [], ...over }));

const keys = (t) => t.items.map((i) => i.key);
const isFiles = (item) => item.kind === "files" || item.kind === "file" || /^[fp]:/.test(item.key);
const fileKeys = (t) => t.items.filter(isFiles).map((i) => i.key);
const itemOf = (t, key) => {
  const found = t.items.find((i) => i.key === key);
  assert.ok(found, `no item ${key} in ${keys(t).join(" ")}`);
  return found;
};
const listed = (t) => t.items.filter((i) => i.kind === "file").map((i) => i.text);
const lib = (...ids) => ids.map((id) => `${CWD}/lib/${id}.js`);
const absOf = (found) => found.map((f) => f.abs);

// ---- R238: the steps that count ----

test("R238 Edit, Write and NotebookEdit count; Read, Grep, Bash, Agent and any other tool do not, with a path or not", async () => {
  const { changedFiles } = await files();
  const others = ["Read", "Grep", "Glob", "Bash", "Agent", "Task", "WebFetch", "edit", "MultiEdit", ""].map((tool, i) => step(`o${i}`, tool, { path: `${CWD}/other/${i}.js` }));
  assert.deepEqual(absOf(changedFiles([[others[0], edit("a"), write("b"), ...others, notebook("c")]], CWD)), [`${CWD}/lib/a.js`, `${CWD}/docs/b.md`, `${CWD}/c.ipynb`]);
});

test("R238 a failed step and a step with no result do not count; only `done === true` does", async () => {
  const { changedFiles } = await files();
  const steps = [edit("failed", FAILED), edit("pending", PENDING), edit("word", { done: "yes" }), edit("none", { done: undefined }), edit("good"), edit("plain", { failed: undefined })];
  assert.deepEqual(absOf(changedFiles([steps], CWD)), lib("good", "plain"));
});

test("R238 a step with no path, an empty path or a path that is no text is not a file", async () => {
  const { changedFiles } = await files();
  const steps = [undefined, null, "", 5, {}, [`${CWD}/lib/x.js`]].map((path, i) => edit(`n${i}`, { path }));
  assert.deepEqual(absOf(changedFiles([[...steps, edit("good")]], CWD)), lib("good"));
});

test("R238 each path is once, at the place of its first edit, also over two lists and two tools", async () => {
  const { changedFiles } = await files();
  const again = (id, tool) => step(`again-${id}`, tool, { path: `${CWD}/lib/${id}.js` });
  assert.deepEqual(absOf(changedFiles([[edit("b"), edit("a"), again("b", "Write")], [again("a", "Edit"), edit("c"), again("b", "Edit")]], CWD)), lib("b", "a", "c"));
});

test("R238 a failed first try does not give the place: the first good edit does", async () => {
  const { changedFiles } = await files();
  assert.deepEqual(absOf(changedFiles([[edit("a", FAILED), edit("b"), edit("a")]], CWD)), lib("b", "a"));
});

test("R238, R239 changedFiles gives every file; the limit of 20 is of the list drawn", async () => {
  const { changedFiles, FILES_MAX } = await files();
  assert.equal(FILES_MAX, 20);
  assert.equal(changedFiles([edits(27)], CWD).length, 27);
});

test("R238 a file has the fields abs, text, tip and jump", async () => {
  const { changedFiles } = await files();
  const [inside, outside] = changedFiles([[edit("a"), edit("b", { path: HOME_FILE })]], CWD);
  for (const file of [inside, outside]) assert.deepEqual(Object.keys(file).sort(), ["abs", "jump", "text", "tip"]);
  assert.deepEqual([inside.abs, inside.text], [`${CWD}/lib/a.js`, "lib/a.js"]);
  assert.deepEqual([typeof inside.tip, typeof inside.jump], ["string", "boolean"]);
  assert.notEqual(inside.tip, OUTSIDE);
  assert.deepEqual(outside, { abs: HOME_FILE, text: "…/notes/plan.md", tip: OUTSIDE, jump: false });
});

// ---- R238 in the timeline: the turn, its subagents and the "+" ----

test("R238 a turn has its own files, and 'Session start' too", async () => {
  const t = await draw(mainDetail(edit("zero"), turn("One"), edit("a"), edit("b"), turn("Two"), edit("a")), { filesOpen: [0, 1, 2] });
  assert.deepEqual(fileKeys(t), ["f:0", "p:0:0", "f:1", "p:1:0", "p:1:1", "f:2", "p:2:0"]);
  assert.deepEqual(listed(t), ["lib/zero.js", "lib/a.js", "lib/b.js", "lib/a.js"]);
});

const FAMILY = mainDetail(turn("One"), edit("main"), agent("call1"));
const FAMILY_ROWS = [row("s1", { toolUseId: "call1" }), row("n1", { parent: "s1", depth: 2, startedMs: T0 + 30 * SEC })];
const FAMILY_DETAILS = { s1: subDetail(edit("card"), edit("main")), n1: subDetail(edit("nested"), edit("card")) };

test("R238 the files of a turn are those of the main agent, then those of its card and nested subagents, each once", async () => {
  const t = await draw(FAMILY, { rows: FAMILY_ROWS, details: FAMILY_DETAILS, filesOpen: [1] });
  assert.equal(itemOf(t, "f:1").text, "3 files changed");
  assert.deepEqual(listed(t), ["lib/main.js", "lib/card.js", "lib/nested.js"]);
});

test("R238 a failed or pending edit of a subagent does not count", async () => {
  const details = { s1: subDetail(edit("x", FAILED), edit("y", PENDING), edit("card")), n1: subDetail(read("r")) };
  assert.deepEqual(listed(await draw(FAMILY, { rows: FAMILY_ROWS, details, filesOpen: [1] })), ["lib/main.js", "lib/card.js"]);
});

test("R238 a subagent of another turn gives its files to that turn only", async () => {
  const detail = mainDetail(turn("One"), edit("a"), turn("Two"), agent("call2"));
  const t = await draw(detail, { rows: [row("s2", { toolUseId: "call2" })], details: { s2: subDetail(edit("b")) }, filesOpen: [1, 2] });
  assert.deepEqual(listed(t), ["lib/a.js", "lib/b.js"]);
  assert.deepEqual(fileKeys(t), ["f:1", "p:1:0", "f:2", "p:2:0"]);
});

test("R238 a subagent with no launch step gives its files to the turn where its card is", async () => {
  const detail = mainDetail(turn("One"), edit("a"), turn("Two"), bash("b"));
  const t = await draw(detail, { rows: [row("loose", { startedMs: T0 + 12 * SEC })], details: { loose: subDetail(edit("c")) }, filesOpen: [1, 2] });
  assert.deepEqual(fileKeys(t), ["f:1", "p:1:0", "p:1:1"]);
  assert.deepEqual(listed(t), ["lib/a.js", "lib/c.js"]);
});

test("R238 a subagent behind 'Show 1 more subagent' is a subagent of the turn: its file counts", async () => {
  const detail = mainDetail(turn("One"), ...Array.from({ length: 21 }, (_, i) => agent(`call${i}`)));
  const rows = Array.from({ length: 21 }, (_, i) => row(`s${i}`, { toolUseId: `call${i}`, startedMs: T0 + (i + 1) * 10 * SEC }));
  const details = Object.fromEntries(rows.map((r) => [r.id, subDetail(r.id === "s0" ? edit("hidden") : read("r"))]));
  const t = await draw(detail, { rows, details, filesOpen: [1] });
  assert.ok(keys(t).includes("m:1") && !keys(t).includes("c:s0"), "control: the oldest card is not drawn");
  assert.deepEqual(listed(t), ["lib/hidden.js"]);
});

const TWO = mainDetail(turn("One"), edit("a"), edit("b"), agent("call1"));
const lineWith = async (rowOver, detail, main = TWO) => {
  const t = await draw(main, { rows: [row("s1", { toolUseId: "call1", ...rowOver })], details: detail === undefined ? {} : { s1: detail } });
  return itemOf(t, "f:1").text;
};

test("R238 / R204 a subagent of the turn that is not read adds '+': no detail, a failed read, or a transcript that grew", async () => {
  assert.equal(await lineWith({}, undefined), "2+ files changed");
  assert.equal(await lineWith({}, { ...emptyDetail(), failed: true }), "2+ files changed");
  assert.equal(await lineWith({ size: SIZE + 400 }, subDetail(read("r"))), "2+ files changed");
});

test("R238 / R204 no '+' when it is read to its size, has no bytes, or works and was read once", async () => {
  assert.equal(await lineWith({}, subDetail(read("r"))), "2 files changed");
  assert.equal(await lineWith({ size: 0 }, undefined), "2 files changed");
  assert.equal(await lineWith({ state: "working", size: SIZE + 400 }, subDetail(read("r"))), "2 files changed");
});

test("R238 an unread nested subagent adds the '+' too; one of another turn does not", async () => {
  const rows = [row("s1", { toolUseId: "call1" }), row("n1", { parent: "s1", depth: 2 })];
  assert.equal(itemOf(await draw(TWO, { rows, details: { s1: subDetail(read("r")) } }), "f:1").text, "2+ files changed");
  const later = mainDetail(turn("One"), edit("a"), edit("b"), turn("Two"), edit("c"), edit("d"), agent("call1"));
  const t = await draw(later, { rows: [row("s1", { toolUseId: "call1" })] });
  assert.deepEqual([itemOf(t, "f:1").text, itemOf(t, "f:2").text], ["2 files changed", "2+ files changed"]);
});

test("R238 / R207 the '+' is not kept from the timeline before: the same details with a new size give the new words", async () => {
  const details = { s1: subDetail(read("r")) };
  const at = async (size) => itemOf(await draw(TWO, { rows: [row("s1", { toolUseId: "call1", size })], details }), "f:1").text;
  assert.deepEqual([await at(SIZE), await at(SIZE + 400), await at(SIZE)], ["2 files changed", "2+ files changed", "2 files changed"]);
});

// ---- R239: the words ----

// ---- R253: the order across the lists, and one file with an unread subagent ----

const at = (sec) => ({ atMs: T0 + sec * SEC });

test("R253 the order is the time of the first edit across the lists, not the order of the lists", async () => {
  const { changedFiles } = await files();
  const lists = [[edit("m1", at(10)), edit("m2", at(40))], [edit("s1", at(30)), edit("s2", at(50))], [edit("n1", at(20))]];
  assert.deepEqual(absOf(changedFiles(lists, CWD)), lib("m1", "n1", "s1", "m2", "s2"));
});

test("R253 a file edited in two lists is once, at its earliest good edit", async () => {
  const { changedFiles } = await files();
  const lists = [[edit("m1", at(20)), edit("both", at(40))], [edit("m1", { ...at(5), ...FAILED }), edit("both", at(10)), edit("s1", at(30))]];
  assert.deepEqual(absOf(changedFiles(lists, CWD)), lib("both", "m1", "s1"));
});

test("R253 at the same time the main agent is first", async () => {
  const { changedFiles } = await files();
  const lists = [[edit("m0", at(10)), edit("m1", at(20))], [edit("s0", at(15)), edit("s1", at(20))]];
  assert.deepEqual(absOf(changedFiles(lists, CWD)), lib("m0", "s0", "m1", "s1"));
});

test("R253 a step with no time takes the time of the step before it in its list, also when that step is no edit", async () => {
  const { changedFiles } = await files();
  for (const atMs of [null, undefined, NaN, "x"]) {
    const lists = [[read("r", at(30)), edit("m1", { atMs }), edit("m2", { atMs })], [edit("s1", at(20)), edit("s2", at(40)), edit("s3", { atMs })], [edit("n1", at(35))]];
    assert.deepEqual(absOf(changedFiles(lists, CWD)), lib("s1", "m1", "m2", "n1", "s2", "s3"), String(atMs));
  }
});

test("R253 the timeline lists a subagent's earlier edit before a later one of the main agent", async () => {
  const detail = mainDetail(turn("One"), edit("m1"), agent("call1"), edit("m2")); // m1 at 10 s, m2 at 30 s
  const sub = { ...emptyDetail(), offset: SIZE, rev: 1, steps: timed([edit("s1"), edit("s2")], T0 + 25 * SEC) }; // 25 s and 35 s
  const t = await draw(detail, { rows: [row("s1", { toolUseId: "call1" })], details: { s1: sub }, filesOpen: [1] });
  assert.deepEqual(listed(t), ["lib/m1.js", "lib/s1.js", "lib/m2.js", "lib/s2.js"]);
});

test("R253 filesWords: one file with '+' says '1+ files changed'", async () => {
  assert.equal((await files()).filesWords(1, true), "1+ files changed");
});

test("R253 the line says '1+ files changed' for one file and an unread subagent", async () => {
  assert.equal(await lineWith({}, undefined, mainDetail(turn("One"), edit("a"), agent("call1"))), "1+ files changed");
});

test("R239 the words of the count and of the rest", async () => {
  const { filesWords, moreWords } = await files();
  assert.deepEqual([filesWords(1, false), filesWords(5, false), filesWords(5, true), filesWords(27, false)], ["1 file changed", "5 files changed", "5+ files changed", "27 files changed"]);
  assert.deepEqual([moreWords(1), moreWords(7)], ["and 1 more file", "and 7 more files"]);
});

test("R239 the line says '1 file changed' for three edits of one file, and '5 files changed' for five", async () => {
  const same = [1, 2, 3].map((i) => edit(`e${i}`, { path: `${CWD}/lib/idle.js` }));
  assert.equal(itemOf(await draw(mainDetail(turn("One"), ...same)), "f:1").text, "1 file changed");
  assert.equal(itemOf(await draw(mainDetail(turn("One"), ...edits(5))), "f:1").text, "5 files changed");
});

// ---- R239, R252: the items ----

test("R239 the line is after the header and before the lines and cards; the list is right under it", async () => {
  const detail = mainDetail(turn("One"), edit("a"), agent("call1"));
  const over = { rows: [row("s1", { toolUseId: "call1" })], details: { s1: subDetail(read("r")) } };
  assert.deepEqual(keys(await draw(detail, over)), ["t:1", "f:1", "a:a", "c:s1"]);
  assert.deepEqual(keys(await draw(detail, { ...over, filesOpen: [1] })), ["t:1", "f:1", "p:1:0", "a:a", "c:s1"]);
});

test("R239 the line is after the summary item, with the lines of the turn hidden and shown", async () => {
  const detail = mainDetail(turn("One"), edit("a"), bash("b"));
  assert.deepEqual(keys(await draw(detail, { stepsOpen: [], filesOpen: [1] })), ["t:1", "s:1", "f:1", "p:1:0"]);
  assert.deepEqual(keys(await draw(detail, { stepsOpen: [1], filesOpen: [1] })), ["t:1", "s:1", "f:1", "p:1:0", "a:a", "a:b"]);
});

test("R239 the fields of a files item and of a file item", async () => {
  const detail = mainDetail(turn("One"), edit("a"), edit("b", { path: HOME_FILE }));
  const closed = itemOf(await draw(detail), "f:1");
  assert.deepEqual(Object.keys(closed).sort(), ["key", "kind", "n", "open", "text", "tip"]);
  assert.deepEqual([closed.kind, closed.n, closed.open, closed.text, typeof closed.tip], ["files", 1, false, "2 files changed", "string"]);
  const t = await draw(detail, { filesOpen: [1] });
  assert.equal(itemOf(t, "f:1").open, true);
  const inside = itemOf(t, "p:1:0");
  assert.deepEqual(Object.keys(inside).sort(), ["abs", "jump", "key", "kind", "n", "text", "tip"]);
  assert.deepEqual([inside.kind, inside.n, inside.abs, inside.text], ["file", 1, `${CWD}/lib/a.js`, "lib/a.js"]);
  assert.deepEqual(itemOf(t, "p:1:1"), { key: "p:1:1", kind: "file", n: 1, text: "…/notes/plan.md", tip: OUTSIDE, abs: HOME_FILE, jump: false });
});

test("R239 `filesOpen` opens the list of its own turn only", async () => {
  const detail = mainDetail(turn("One"), edit("a"), turn("Two"), edit("b"));
  assert.deepEqual(fileKeys(await draw(detail, { filesOpen: [2] })), ["f:1", "f:2", "p:2:0"]);
  assert.deepEqual(fileKeys(await draw(detail)), ["f:1", "f:2"]);
});

test("R239 20 files need no more item; 21 say 'and 1 more file'; 27 say 'and 7 more files'", async () => {
  const open = async (n) => draw(mainDetail(turn("One"), ...edits(n)), { filesOpen: [1] });
  const drawn = Array.from({ length: 20 }, (_, i) => `p:1:${i}`);
  assert.deepEqual(fileKeys(await open(20)), ["f:1", ...drawn]);
  for (const [n, text] of [[21, "and 1 more file"], [27, "and 7 more files"]]) {
    const t = await open(n);
    assert.equal(itemOf(t, "f:1").text, `${n} files changed`);
    assert.deepEqual(fileKeys(t), ["f:1", ...drawn, "p:1:more"]);
    assert.deepEqual(listed(t).slice(0, 20), Array.from({ length: 20 }, (_, i) => `lib/f${i}.js`));
    assert.deepEqual(itemOf(t, "p:1:more"), { key: "p:1:more", kind: "file", n: 1, text, tip: "", abs: null, jump: false });
  }
});

test("R252 the heights are 28 for the line and 24 for a file, the more item too, and every key is its own", async () => {
  const { ITEM_H } = await timeline();
  assert.deepEqual([ITEM_H.files, ITEM_H.file], [28, 24]);
  const t = await draw(mainDetail(turn("One"), ...edits(21)), { filesOpen: [1] });
  assert.equal(t.heights.length, t.items.length);
  assert.deepEqual(t.items.flatMap((item, i) => (isFiles(item) ? [t.heights[i]] : [])), [28, ...Array(21).fill(24)]);
  assert.equal(new Set(keys(t)).size, t.items.length);
});

// ---- R239: when nothing is drawn ----

test("R239 a turn with 0 files has no line, also with an unread subagent", async () => {
  const detail = mainDetail(turn("One"), read("r"), edit("x", FAILED), agent("call1"), turn("Two"), edit("a"));
  const t = await draw(detail, { rows: [row("s1", { toolUseId: "call1" })], filesOpen: [1, 2] });
  assert.deepEqual(fileKeys(t), ["f:2", "p:2:0"]);
});

test("R239 a folded turn has no line and no list, folded by a press or by age", async () => {
  const detail = mainDetail(turn("One"), edit("a"), turn("Two"), edit("b"), turn("Three"), edit("c"), turn("Four"), edit("d"));
  const t = await draw(detail, { folds: { 4: false }, filesOpen: [1, 2, 3, 4] });
  assert.deepEqual(fileKeys(t), ["f:2", "p:2:0", "f:3", "p:3:0"]);
  assert.ok(keys(t).includes("t:1") && keys(t).includes("t:4"), "control: the two headers are drawn");
});

test("R239 'Only failed' draws no line and no list", async () => {
  const detail = mainDetail(turn("One"), edit("a"), bash("bad", FAILED));
  assert.deepEqual(fileKeys(await draw(detail, { filesOpen: [1] })), ["f:1", "p:1:0"], "control: they are there with no filter");
  const t = await draw(detail, { filesOpen: [1], failedOnly: true });
  assert.deepEqual(keys(t), ["t:1", "a:bad"]);
});

test("R239 with no `filesOpen` array there is no files item, and the other items are the same", async () => {
  const detail = mainDetail(turn("One"), edit("a"), bash("b"));
  assert.deepEqual(fileKeys(await draw(detail)), ["f:1"], "control: an array draws the line");
  for (const filesOpen of [undefined, null, true, 1, "1", {}, { 1: true }]) {
    assert.deepEqual(keys(await draw(detail, { filesOpen })), ["t:1", "a:a", "a:b"], JSON.stringify(filesOpen));
  }
});

test("R239 / R207 `filesOpen` is in the key; the same input gives the same object", async () => {
  const detail = mainDetail(turn("One"), edit("a"), turn("Two"), edit("b"));
  const seen = [];
  for (const filesOpen of [undefined, [], [1], [2], [1, 2]]) seen.push((await draw(detail, { filesOpen })).key);
  assert.equal(new Set(seen).size, 5, "absent, [], [1], [2] and [1, 2] are five keys");
  assert.equal(await draw(detail, { filesOpen: [1] }), await draw(detail, { filesOpen: [1] }));
});

// ---- R240: the text of a path ----

const SHORT = [
  ["inside", `${CWD}/lib/idle.js`, CWD, "lib/idle.js", true],
  ["inside, at the top of the folder", `${CWD}/a.js`, CWD, "a.js", true],
  ["inside, the folder has a slash at its end", `${CWD}/lib/idle.js`, `${CWD}/`, "lib/idle.js", true],
  ["inside, the folder has signs of a pattern", "/work/inv+app (x)/lib/a.js", "/work/inv+app (x)", "lib/a.js", true],
  ["inside, the first part starts with a bracket", `${CWD}/(shop)/page.js`, CWD, "(shop)/page.js", true],
  ["outside", HOME_FILE, CWD, "…/notes/plan.md", false],
  ["outside, a folder whose name only starts the same", `${CWD}-two/lib/a.js`, CWD, "…/lib/a.js", false],
  ["outside, the parent folder", "/work/a.js", CWD, "…/work/a.js", false],
  ["outside, it leaves the folder with ..", `${CWD}/../other/a.js`, CWD, "…/other/a.js", false],
  ["outside, the folder is later in the path", `/copy${CWD}/lib/a.js`, CWD, "…/lib/a.js", false],
  ["no session folder", `${CWD}/lib/a.js`, "", "…/lib/a.js", false],
  ["a session folder that is no text", `${CWD}/lib/a.js`, null, "…/lib/a.js", false],
];
for (const [name, abs, cwd, text, inside] of SHORT) {
  test(`R240 shortPath, ${name}: "${text}"`, async () => {
    assert.deepEqual((await files()).shortPath(abs, cwd), { text, inside });
  });
}

test("R240 a file outside is muted by its tooltip and has no jump; its long path is in no text and no tooltip", async () => {
  const { changedFiles } = await files();
  const paths = [HOME_FILE, `${CWD}-two/lib/a.js`, `${CWD}/../other/a.js`];
  for (const file of changedFiles([paths.map((path, i) => edit(`e${i}`, { path }))], CWD)) {
    assert.deepEqual([file.tip, file.jump], [OUTSIDE, false], file.abs);
    assert.ok(file.text.startsWith("…/") && !file.text.includes("invented-person"), file.text);
  }
});

test("R240 every text is one line: no control character, no ANSI, no hidden direction mark, inside and outside", async () => {
  const { changedFiles, shortPath } = await files();
  assert.equal(shortPath(`${CWD}/lib/a\nb\u001b[31m.js`, CWD).text, "lib/a b.js");
  assert.equal(shortPath(`${CWD}/lib/a\u202eb.js`, CWD).text, "lib/a b.js");
  assert.equal(shortPath("/elsewhere/in\tner/a\u0007b.js", CWD).text, "…/in ner/a b.js");
  const paths = [`${CWD}/lib/a\nb\u001b[31m\u0000.js`, "/elsewhere/in\u2028ner/a\u0000b\u001b[1m.js"];
  const found = changedFiles([paths.map((path, i) => edit(`e${i}`, { path }))], CWD);
  assert.equal(found.length, 2);
  for (const { text, tip } of found) for (const words of [text, tip]) assert.doesNotMatch(words, /[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e]|\[31m|\[1m/);
});

test("R240 a very long path is cut to the length of one line", async () => {
  const { shortPath } = await files();
  for (const abs of [`${CWD}/${"d".repeat(300)}/a.js`, `/elsewhere/${"d".repeat(300)}/a.js`]) {
    const points = Array.from(shortPath(abs, CWD).text);
    assert.equal(points.length, 160);
    assert.equal(points.at(-1), "…");
  }
});

// Built from parts: the lint takes a written home path for a personal one. The name is invented.
const homeOf = (base) => ["", base, "someone"].join("/");

test("R240 a path outside the project never draws the home folder: a file directly in it shows its name only", async () => {
  const { changedFiles } = await files();
  for (const base of ["Users", "home"]) {
    const home = homeOf(base);
    for (const cwd of [CWD, `${home}/invented-app`]) {
      const names = [[`${home}/.zshrc`, ".zshrc"], [`/${home}/.profile`, ".profile"], [`${home}/x/../.vimrc`, ".vimrc"], [`${home}/notes/plan.md`, "plan.md"], [`${home}/a/b/c.js`, "c.js"]];
      const found = changedFiles([names.map(([path], i) => edit(`e${i}`, { path }))], cwd);
      assert.equal(found.length, names.length);
      for (const [i, { text, tip, jump: can }] of found.entries()) {
        assert.ok(!text.includes("someone") && !text.split("/").includes(base), `${names[i][0]}: ${text}`);
        assert.ok(text.endsWith(names[i][1]), text);
        assert.deepEqual([tip, can], [OUTSIDE, false], text);
      }
    }
  }
});

test("R240 a file directly in the home folder is relative when the home folder is the session folder", async () => {
  const home = homeOf("Users");
  assert.deepEqual((await files()).shortPath(`${home}/.zshrc`, home), { text: ".zshrc", inside: true });
});

const SAME = ["/p/a.js", "/p/x/../a.js", "/p//a.js", "/p/./a.js"];

test("R238 paths that are one file when '.', '..' and empty parts are applied are one file, in any order and over two lists", async () => {
  const { changedFiles } = await files();
  const textsOf = (lists) => changedFiles(lists.map((paths) => paths.map((path, i) => edit(`e${i}`, { path }))), "/p").map((f) => f.text);
  assert.deepEqual(textsOf([SAME]), ["a.js"]);
  assert.deepEqual(textsOf([[...SAME].reverse()]), ["a.js"]);
  assert.deepEqual(textsOf([SAME.slice(0, 1), SAME.slice(1)]), ["a.js"]);
  assert.deepEqual(textsOf([["/q/lib/b.js", "/q/lib//b.js", "/q/x/../lib/b.js"]]), ["…/lib/b.js"], "outside too");
  assert.deepEqual(textsOf([["/p/a.js", "/p/x/a.js"]]), ["a.js", "x/a.js"], "two files stay two");
});

test("R238, R239 the timeline draws one row and '1 file changed' for one file written in several ways", async () => {
  const t = await draw(mainDetail(turn("One"), ...SAME.map((path, i) => edit(`e${i}`, { path }))), { cwd: "/p", filesOpen: [1] });
  assert.equal(itemOf(t, "f:1").text, "1 file changed");
  assert.deepEqual(listed(t), ["a.js"]);
});

// ---- R241: privacy ----

test("R241 a path in a Bash text, a tool output, a prompt, a result or the text of an Edit is never listed", async () => {
  const hidden = (where) => `${CWD}/hidden/${where}.js`;
  const main = mainDetail(
    turn(`Please edit ${hidden("turn")}`), edit("a", { text: hidden("edit-text"), output: hidden("output"), result: hidden("result") }),
    bash("b", { text: `rm ${hidden("bash")}`, path: hidden("bash-path") }), edit("c", { path: undefined, text: hidden("no-path") }),
    agent("call1", { text: hidden("agent"), ask: `Write ${hidden("ask")}` }),
  );
  main.text = `I changed ${hidden("main-result")}`;
  const sub = { ...subDetail(edit("d", { text: hidden("sub-text") }), bash("e", { text: `touch ${hidden("sub-bash")}` })), text: hidden("sub-result") };
  const over = { rows: [row("s1", { toolUseId: "call1", description: hidden("description") })], details: { s1: sub }, filesOpen: [1] };
  const t = await draw(main, over);
  assert.deepEqual(listed(t), ["lib/a.js", "lib/d.js"]);
  assert.equal(itemOf(t, "f:1").text, "2 files changed");
  assert.ok(!JSON.stringify(t.items.filter(isFiles)).includes("hidden"));
});

test("R241 a detail that is not of a listed subagent of this session is never read", async () => {
  const details = { other: subDetail(edit("foreign")), s1: subDetail(edit("mine")) };
  const t = await draw(FAMILY, { rows: [row("s1", { toolUseId: "call1" })], details, filesOpen: [1] });
  assert.deepEqual(listed(t), ["lib/main.js", "lib/mine.js"]);
});

test("R241, R242 agents-files.js imports its three pure files and names no way out", () => {
  const source = readFileSync(new URL(FILES, root), "utf8");
  const imports = [...source.matchAll(/\b(?:from|import)\s*\(?\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
  const allowed = ["./subagents.js", "./subagents-model.js", "./panel.js"];
  assert.deepEqual(imports.filter((name) => !allowed.includes(name)), []);
  assert.doesNotMatch(source, /\b(?:setShared|localStorage|fetch|console|exec|run|notify|writeFile|readFile)\s*[.(]/);
});

// ---- R243: the request for Changes ----

const SHOWN_OTHER = { modules: ["files", "changes", "subagents"], active: "subagents", hidden: false, full: false };
const SELECT = ["layout.select", { stack: "side-body", child: "changes" }];
const SHOW = ["layout.show", { id: "side-panel" }];
const GOOD = { abs: `${CWD}/lib/idle.js`, cwd: CWD, state: SHOWN_OTHER, now: NOW };
const NOT_IN_LAYOUT = "Changes is not in this layout";
const NOT_INSIDE = "That file is outside this project";
const jump = async (over = {}) => (await files()).changesJump({ ...GOOD, ...over });

test("R243 a file inside the session folder gives a request with exactly id, at, module and path, and an id that starts with 'a'", async () => {
  const r = await jump();
  assert.equal(r.ok, true);
  assert.deepEqual(Object.keys(r).sort(), ["commands", "ok", "request"]);
  assert.deepEqual(Object.keys(r.request).sort(), ["at", "id", "module", "path"]);
  assert.match(r.request.id, /^a./);
  assert.deepEqual([r.request.at, r.request.module, r.request.path], [NOW, "changes", `${CWD}/lib/idle.js`]);
  assert.notEqual((await jump({ now: NOW + 1 })).request.id, r.request.id, "a later press has its own id");
});

test("R243 the commands show Changes, and never hide the panel", async () => {
  assert.deepEqual((await jump()).commands, [SELECT]);
  assert.deepEqual((await jump({ state: { ...SHOWN_OTHER, hidden: true } })).commands, [SELECT, SHOW]);
  assert.deepEqual((await jump({ state: { ...SHOWN_OTHER, active: "changes", hidden: true } })).commands, [SELECT, SHOW]);
  for (const full of [false, true]) {
    const shown = await jump({ state: { ...SHOWN_OTHER, active: "changes", full } });
    assert.deepEqual([shown.ok, shown.commands], [true, []], `already shown, full ${full}`);
  }
});

const REFUSED = [
  ["outside the session folder", { abs: HOME_FILE }],
  ["in a folder whose name only starts the same", { abs: `${CWD}-two/lib/a.js` }],
  ["the session folder itself", { abs: CWD }],
  ["a .. part that leaves the folder", { abs: `${CWD}/../other/a.js` }],
  ["a .. part that stays in the folder", { abs: `${CWD}/lib/../a.js` }],
  ["a .. part at the end", { abs: `${CWD}/lib/..` }],
  ["a . part", { abs: `${CWD}/./lib/a.js` }],
  ["a NUL", { abs: `${CWD}/lib/a\u0000.js` }],
  ["a relative path", { abs: "lib/idle.js" }],
  ["a relative path that names the folder", { abs: `${CWD.slice(1)}/lib/a.js` }],
  ["a relative path and a relative folder", { abs: "work/lib/a.js", cwd: "work" }],
  ["an empty path", { abs: "" }],
  ["no session folder", { cwd: "" }],
];
for (const [name, over] of REFUSED) {
  test(`R243 refused: ${name}`, async () => {
    assert.deepEqual(await jump(over), { ok: false, reason: NOT_INSIDE });
  });
}

test("R243 names that only look like dot parts are good files", async () => {
  for (const rel of [".env.example", "lib/..a.js", "lib/a..b.js", ".github/x.yml", "..."]) {
    const r = await jump({ abs: `${CWD}/${rel}` });
    assert.deepEqual([r.ok, r.request?.path], [true, `${CWD}/${rel}`], rel);
  }
});

test("R243 refused: Changes is not in the layout, or the modules are no list", async () => {
  for (const modules of [["files", "subagents"], [], undefined, null, "changes", { changes: true }]) {
    assert.deepEqual(await jump({ state: { ...SHOWN_OTHER, modules } }), { ok: false, reason: NOT_IN_LAYOUT }, JSON.stringify(modules));
  }
});

test("R243 a file with `jump` true is one that changesJump accepts", async () => {
  const { changedFiles, changesJump } = await files();
  const paths = [...REFUSED.map(([, over]) => over.abs).filter(Boolean), GOOD.abs];
  const found = changedFiles([paths.map((path, i) => edit(`e${i}`, { path }))], CWD);
  // R238: `<cwd>/lib/..` and `<cwd>` are one file, so the 12 strings give 11 files.
  assert.equal(new Set(paths).size, 12);
  assert.equal(found.length, 11);
  for (const { abs, jump: can } of found) if (can) assert.equal(changesJump({ ...GOOD, abs }).ok, true, abs);
});

// ---- R239: the presses ----

test("R239 pressOf: the line, a file, and nothing for the more item", async () => {
  const { pressOf } = await timeline();
  assert.deepEqual(pressOf("f:3"), { kind: "files", n: 3 });
  assert.deepEqual(pressOf("f:0"), { kind: "files", n: 0 });
  assert.deepEqual(pressOf("p:3:0"), { kind: "file", n: 3, i: 0 });
  assert.deepEqual(pressOf("p:12:19"), { kind: "file", n: 12, i: 19 });
  assert.equal(pressOf("p:3:more"), null);
});

test("R239 pressOf: a key that is not whole is no press, and the old presses stay", async () => {
  const { pressOf } = await timeline();
  assert.deepEqual(pressOf("f:1"), { kind: "files", n: 1 }, "control");
  for (const key of ["f:", "f:x", "f:-1", "f:1.5", "f:1:2", "p:", "p:1", "p:1:", "p::1", "p:x:1", "p:1:x", "p:1:-1", "p:1:1:1", "p:1:more:1", "p:more", "f", "p"]) assert.equal(pressOf(key), null, key);
  assert.deepEqual(pressOf("t:2"), { kind: "turn", n: 2 });
  assert.deepEqual(pressOf("a:f:1"), { kind: "step", id: "f:1" });
});

// ---- totality ----

const JUNK = [undefined, null, 0, NaN, -1, "", "x", true, [], {}, [null], [undefined, 5, "x", {}, []], () => 1];

test("totality: changedFiles, shortPath and the words return a value for null, undefined and wrong types", async () => {
  const { changedFiles, shortPath, filesWords, moreWords } = await files();
  assert.deepEqual(changedFiles(), []);
  for (const a of JUNK) {
    for (const b of JUNK) {
      assert.deepEqual(changedFiles(a, b), []);
      assert.deepEqual(changedFiles([a, [a]], b), []);
      const { text, inside } = shortPath(a, b);
      assert.deepEqual([typeof text, inside], ["string", false]);
      assert.deepEqual([typeof filesWords(a, b), typeof moreWords(a)], ["string", "string"]);
    }
    assert.deepEqual(absOf(changedFiles([a, [a, edit("good")]], CWD)), lib("good"), "a good step next to a bad one counts");
  }
});

test("totality: changesJump refuses null, undefined and wrong types with words, and never throws", async () => {
  const { changesJump } = await files();
  const refused = (r, name) => {
    assert.equal(r.ok, false, name);
    assert.ok(typeof r.reason === "string" && r.reason !== "", name);
  };
  refused(changesJump(), "no argument");
  for (const j of JUNK) {
    refused(changesJump(j), String(j));
    for (const field of ["abs", "cwd", "state"]) refused(changesJump({ ...GOOD, [field]: j }), `${field} = ${String(j)}`);
    if (!Number.isFinite(j)) refused(changesJump({ ...GOOD, now: j }), `now = ${String(j)}`);
  }
});

test("totality: timelineOf with `filesOpen` returns items and as many heights for wrong types in each field", async () => {
  const { timelineOf } = await timeline();
  const good = inputOf(FAMILY, { rows: FAMILY_ROWS, details: FAMILY_DETAILS, filesOpen: [1] });
  assert.deepEqual(fileKeys(timelineOf(good)), ["f:1", "p:1:0", "p:1:1", "p:1:2"], "control");
  const check = (t, name) => {
    assert.ok(Array.isArray(t.items), name);
    assert.equal(t.heights.length, t.items.length, name);
    assert.ok(t.heights.every((h) => typeof h === "number"), name);
    assert.equal(typeof t.key, "string", name);
  };
  for (const j of JUNK) {
    for (const field of Object.keys(good)) check(timelineOf({ ...good, [field]: j }), `${field} = ${String(j)}`);
    check(timelineOf({ ...good, filesOpen: [j] }), `filesOpen = [${String(j)}]`);
    check(timelineOf({ ...good, detail: { ...FAMILY, steps: j } }), `steps = ${String(j)}`);
    check(timelineOf({ ...good, details: { s1: j, n1: { steps: j } } }), `a detail = ${String(j)}`);
  }
});

test("totality: pressOf returns null for null, undefined and wrong types", async () => {
  const { pressOf } = await timeline();
  assert.deepEqual(pressOf("f:1"), { kind: "files", n: 1 }, "control");
  for (const j of JUNK) assert.equal(pressOf(j), null, String(j));
});
