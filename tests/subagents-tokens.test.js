// AC-SUB-12 / S4 / R163: tokens of a subagent.
//   total = input + cache creation + output, once per message.id; cache reads are left out of the number and named in the tooltip.
//   One API message is written as several assistant lines that repeat the same usage: it counts once.
//   A usage with extra objects (cache_creation, server_tool_use, service_tier) is ignored beyond the four numbers.
//   A subagent with no usage shows no number.
// The first group runs the REAL read script (lib/subagents-claude.js, /usr/bin/jq) over fixture transcripts, then tokensOf.
// The second group feeds tokensOf and the labels directly.
import { test } from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { fixture, deps, assistant, textBlock, toolUse, blob, MIB } from "./support/subagents-kit.js";
import { emptyDetail, read } from "../lib/subagents-claude.js";
import { tokensOf, tokensLabel, tokensTip, rowView } from "../mods/sh-subagents/subagents-model.js";

const T0 = 1_800_000_000_000;
const fx = fixture();
const sess = fx.session({ pid: 4242, sessionId: "sess-tokens", cwd: "/fakehome/work/app" });
let count = 0;

// Writes a transcript, reads it whole through the real script and gives the detail.
async function detailOfLines(lines) {
  const sub = fx.subagent(sess, `tok${++count}`, { lines });
  const d = deps(fx);
  const size = statSync(sub.logFile).size;
  assert.ok(size < MIB, "the fixture stays small");
  return read({ file: sub.logFile, detail: emptyDetail(), size, alive: () => true }, d);
}

test("AC-SUB-12 one message.id on four lines counts once", async () => {
  const line = (i) => assistant({ id: "msg_one", at: T0 + i, usage: [100, 200, 5000, 40], content: [textBlock(`part ${i}`)] });
  const detail = await detailOfLines([line(0), line(1), line(2), line(3)]);
  assert.deepEqual(tokensOf(detail), { total: 100 + 200 + 40, cacheRead: 5000 });
});

test("AC-SUB-12 two different messages add up", async () => {
  const detail = await detailOfLines([
    assistant({ id: "msg_a", at: T0, usage: [10, 20, 300, 4], content: [textBlock("a")] }),
    assistant({ id: "msg_a", at: T0 + 1, usage: [10, 20, 300, 4], content: [toolUse("toolu_1", "Bash", { command: "ls" })] }),
    assistant({ id: "msg_b", at: T0 + 2, usage: [1, 2, 30, 4], content: [textBlock("b")] }),
  ]);
  assert.deepEqual(tokensOf(detail), { total: 10 + 20 + 4 + 1 + 2 + 4, cacheRead: 300 + 30 });
});

test("AC-SUB-12 / R163 a usage with extra objects is read for its four numbers and the extras are ignored", async () => {
  // the kit's usage already holds cache_creation, server_tool_use and service_tier next to the four numbers
  const withExtras = assistant({ id: "msg_x", at: T0, usage: [7, 11, 1000, 5], content: [textBlock("x")] });
  assert.ok(withExtras.message.usage.cache_creation && withExtras.message.usage.server_tool_use && withExtras.message.usage.service_tier);
  const detail = await detailOfLines([withExtras]);
  assert.deepEqual(tokensOf(detail), { total: 7 + 11 + 5, cacheRead: 1000 });
});

test("AC-SUB-12 api-request-blob lines carry no tokens", async () => {
  const detail = await detailOfLines([
    assistant({ id: "msg_a", at: T0, usage: [10, 0, 0, 5], content: [toolUse("toolu_1", "Bash", { command: "ls" })] }),
    blob({ calls: [{ id: "toolu_1", name: "Bash", input: { command: "ls" } }] }),
    blob({ calls: [{ id: "toolu_1", name: "Bash", input: { command: "ls" } }] }),
  ]);
  assert.deepEqual(tokensOf(detail), { total: 15, cacheRead: 0 });
});

test("AC-SUB-12 a subagent whose lines carry no usage has no number", async () => {
  const detail = await detailOfLines([assistant({ id: "msg_n", at: T0, usage: null, content: [textBlock("no usage here")] })]);
  assert.equal(tokensOf(detail), null);
});

test("AC-SUB-12 a transcript with no assistant line has no number", async () => {
  assert.equal(tokensOf(await detailOfLines([])), null);
});

// ---- tokensOf on a detail as it is ----

const detailWith = (usage) => ({ ...emptyDetail(), usage });

test("AC-SUB-12 / R163 cache reads are not in the total", () => {
  assert.deepEqual(tokensOf(detailWith({ m1: [100, 50, 999_999, 10] })), { total: 160, cacheRead: 999_999 });
});

test("AC-SUB-12 no usage at all is null, never 0", () => {
  assert.equal(tokensOf(detailWith({})), null);
  assert.equal(tokensOf(emptyDetail()), null);
  assert.equal(tokensOf(undefined), null);
});

test("AC-SUB-12 / S9 a part that is not a finite number counts 0 and the rest still counts", () => {
  assert.deepEqual(tokensOf(detailWith({ m1: [100, "x", null, 7] })), { total: 107, cacheRead: 0 });
  assert.deepEqual(tokensOf(detailWith({ m1: [NaN, 5, Infinity, 7] })), { total: 12, cacheRead: 0 });
});

test("AC-SUB-12 a usage of 0 on every part is a number (0), not 'no usage'", () => {
  assert.deepEqual(tokensOf(detailWith({ m1: [0, 0, 0, 0] })), { total: 0, cacheRead: 0 });
});

// ---- labels and tooltip ----

test("AC-SUB-12 tokensLabel: 950 tokens, 182k tokens, 1.2M tokens", () => {
  assert.equal(tokensLabel(950), "950 tokens");
  assert.equal(tokensLabel(182_345), "182k tokens");
  assert.equal(tokensLabel(1_234_567), "1.2M tokens");
  assert.equal(tokensLabel(1000), "1k tokens");
  assert.equal(tokensLabel(1999), "1k tokens");
  assert.equal(tokensLabel(999_999), "999k tokens");
  assert.equal(tokensLabel(1_000_000), "1M tokens");
  assert.equal(tokensLabel(1_999_999), "1.9M tokens");
});

test("AC-SUB-12 / R163 the tooltip names the cache reads that the number leaves out", () => {
  assert.equal(tokensTip(300), "Input, cache writes and output. Cache reads (300) are not counted.");
  assert.equal(tokensTip(1_234_567), "Input, cache writes and output. Cache reads (1.2M) are not counted.");
  assert.equal(tokensTip(45_678), "Input, cache writes and output. Cache reads (45k) are not counted.");
  assert.equal(tokensTip(1_000_000), "Input, cache writes and output. Cache reads (1M) are not counted.");
});

test("AC-SUB-12 a row shows the tokens in its second line; with no usage it shows none", () => {
  const row = { id: "a1", type: "general-purpose", description: "Invented task a1", model: "claude-test-model", depth: 1, parent: null, state: "working", startedMs: T0, activityMs: T0, size: 10, known: true };
  assert.equal(rowView(row, detailWith({ m1: [100_000, 80_000, 5, 2_345] }), T0).meta, "general-purpose · claude-test-model · 182k tokens");
  assert.equal(rowView(row, detailWith({}), T0).meta, "general-purpose · claude-test-model");
});
