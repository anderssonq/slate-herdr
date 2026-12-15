// AC-SUB-6 / C7 / R170: how a nested subagent is drawn. sectionsOf(rows) (mods/sh-subagents/subagents-model.js, plan SUB.2) gives
// { working, finished }. A row whose parent is in the same section goes after it, indented (1, 2, 3 at most); any other row is at
// indent 0 and says "from <type>" (the parent's type) or "from another subagent" when the parent is not in the list.
// A missing parent or a cycle never hides a row and never loops.
// Assumption: each entry of a section carries the row fields plus `indent` and `from` (an entry that wraps the row as `row` also works).
import { test } from "node:test";
import assert from "node:assert/strict";
import { sectionsOf } from "../mods/sh-subagents/subagents-model.js";

const row = (id, over = {}) => ({
  id, type: "general-purpose", description: `Invented task ${id}`, model: "claude-test-model", depth: 1, parent: null,
  state: "working", startedMs: 1000, activityMs: 2000, size: 0, known: true, ...over,
});
const flat = (e) => ({ ...(e.row ?? e), indent: e.indent, from: e.from });
const ids = (section) => section.map((e) => flat(e).id);
const at = (section, id) => flat(section.find((e) => flat(e).id === id));
const ALL = (s) => [...s.working, ...s.finished].map((e) => flat(e).id);

test("AC-SUB-6 a row with no parent is at indent 0 and says nothing about a parent", () => {
  const s = sectionsOf([row("a")]);
  assert.equal(at(s.working, "a").indent, 0);
  assert.ok(!at(s.working, "a").from);
});

test("AC-SUB-6 a child whose parent is in the same section goes right after it, indented by one", () => {
  const s = sectionsOf([
    row("p", { startedMs: 1000 }), row("other", { startedMs: 2000 }),
    row("c", { depth: 2, parent: "p", startedMs: 3000 }),
  ]);
  assert.deepEqual(ids(s.working), ["p", "c", "other"]);
  assert.equal(at(s.working, "c").indent, 1);
  assert.equal(at(s.working, "p").indent, 0);
  assert.ok(!at(s.working, "c").from, "a nested row in the same section needs no 'from' words");
});

test("AC-SUB-6 a child whose parent is in the other section is at indent 0 and says 'from <parent type>'", () => {
  const s = sectionsOf([
    row("p", { state: "finished", type: "Explore", startedMs: 1000, activityMs: 1500 }),
    row("c", { depth: 2, parent: "p", state: "working", startedMs: 3000 }),
  ]);
  assert.deepEqual(ids(s.working), ["c"]);
  assert.deepEqual(ids(s.finished), ["p"]);
  assert.equal(at(s.working, "c").indent, 0);
  assert.match(String(at(s.working, "c").from), /Explore/);
});

test("AC-SUB-6 / R170 a parent that is not in the list gives 'from another subagent'", () => {
  const s = sectionsOf([row("c", { depth: 2, parent: "gone" })]);
  assert.deepEqual(ids(s.working), ["c"]);
  assert.equal(at(s.working, "c").indent, 0);
  assert.equal(at(s.working, "c").from, "from another subagent");
});

test("AC-SUB-6 a child that is in the other section from its parent in the Finished side also says 'from <type>'", () => {
  const s = sectionsOf([
    row("p", { state: "working", type: "Plan", startedMs: 1000 }),
    row("c", { depth: 2, parent: "p", state: "stopped", activityMs: 5000 }),
  ]);
  assert.deepEqual(ids(s.finished), ["c"]);
  assert.match(String(at(s.finished, "c").from), /Plan/);
});

test("AC-SUB-6 depth 3: indent 1 then 2, each after its own parent", () => {
  const s = sectionsOf([
    row("a", { startedMs: 1000 }),
    row("b", { depth: 2, parent: "a", startedMs: 2000 }),
    row("c", { depth: 3, parent: "b", startedMs: 3000 }),
  ]);
  assert.deepEqual(ids(s.working), ["a", "b", "c"]);
  assert.deepEqual(s.working.map((e) => flat(e).indent), [0, 1, 2]);
});

test("AC-SUB-6 indent stops at 3 however deep the chain goes", () => {
  const chain = ["a", "b", "c", "d", "e", "f"];
  const rows = chain.map((id, i) => row(id, { depth: i + 1, parent: i ? chain[i - 1] : null, startedMs: 1000 + i }));
  const s = sectionsOf(rows);
  assert.deepEqual(ids(s.working), chain);
  assert.ok(s.working.every((e) => flat(e).indent <= 3), "no indent above 3");
  assert.equal(at(s.working, "f").indent, 3);
});

test("AC-SUB-6 a cycle of two ends: both rows are drawn once", () => {
  const s = sectionsOf([row("a", { parent: "b", depth: 2 }), row("b", { parent: "a", depth: 2 })]);
  assert.deepEqual(ALL(s).sort(), ["a", "b"]);
});

test("AC-SUB-6 a cycle of three ends: all three rows are drawn once", () => {
  const s = sectionsOf([
    row("a", { parent: "c", depth: 2 }), row("b", { parent: "a", depth: 2 }), row("c", { parent: "b", depth: 2 }),
  ]);
  assert.deepEqual(ALL(s).sort(), ["a", "b", "c"]);
});

test("AC-SUB-6 a row that is its own parent is drawn once", () => {
  const s = sectionsOf([row("a", { parent: "a", depth: 2 })]);
  assert.deepEqual(ALL(s), ["a"]);
});

test("AC-SUB-6 a cycle that hangs below a normal root still draws every row", () => {
  const s = sectionsOf([
    row("root"), row("x", { parent: "root", depth: 2 }),
    row("y", { parent: "z", depth: 2 }), row("z", { parent: "y", depth: 2 }),
  ]);
  assert.deepEqual(ALL(s).sort(), ["root", "x", "y", "z"]);
});

test("AC-SUB-6 a cycle across the two sections hides no row", () => {
  const s = sectionsOf([
    row("a", { parent: "b", depth: 2, state: "working" }), row("b", { parent: "a", depth: 2, state: "finished" }),
  ]);
  assert.deepEqual(ALL(s).sort(), ["a", "b"]);
});

test("AC-SUB-6 whatever the parents are, every row is drawn exactly once (a fixed pseudo-random set of 200 tangles)", () => {
  let seed = 7;
  const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed; };
  const states = ["working", "finished", "stopped", "interrupted"];
  for (let round = 0; round < 200; round++) {
    const n = 1 + (next() % 12);
    const names = Array.from({ length: n }, (_, i) => `r${i}`);
    const rows = names.map((id, i) => row(id, {
      depth: 1 + (next() % 3), parent: next() % 3 === 0 ? null : (next() % 5 === 0 ? "missing" : names[next() % n]),
      state: states[next() % 4], startedMs: 1000 + (next() % 50), activityMs: 2000 + (next() % 50),
    }));
    const s = sectionsOf(rows);
    assert.deepEqual(ALL(s).sort(), [...names].sort(), `round ${round}: every row once`);
    for (const e of [...s.working, ...s.finished]) assert.ok(flat(e).indent >= 0 && flat(e).indent <= 3);
  }
});

test("AC-SUB-6 the sections hold the states they should: Working alone in Working, the rest in Finished", () => {
  const s = sectionsOf([
    row("w"), row("f", { state: "finished" }), row("s", { state: "stopped" }), row("i", { state: "interrupted" }),
  ]);
  assert.deepEqual(ids(s.working), ["w"]);
  assert.deepEqual(ids(s.finished).sort(), ["f", "i", "s"]);
});

test("AC-SUB-6 Working is oldest first and Finished is newest first", () => {
  const s = sectionsOf([
    row("w2", { startedMs: 2000 }), row("w1", { startedMs: 1000 }), row("w3", { startedMs: 3000 }),
    row("f1", { state: "finished", activityMs: 100 }), row("f3", { state: "stopped", activityMs: 300 }), row("f2", { state: "interrupted", activityMs: 200 }),
  ]);
  assert.deepEqual(ids(s.working), ["w1", "w2", "w3"]);
  assert.deepEqual(ids(s.finished), ["f3", "f2", "f1"]);
});

test("AC-SUB-6 no rows give two empty sections", () => {
  const s = sectionsOf([]);
  assert.deepEqual([s.working.length, s.finished.length], [0, 0]);
});
