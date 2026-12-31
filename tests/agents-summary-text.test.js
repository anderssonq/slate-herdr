// The summary of the Agents module without its token bar (plan AG.14, ruling R237): summaryOf of mods/sh-subagents/agents-summary.js gives no
// `bar`, the view agents-summary-view.js draws none, and line 3 stays the tokens text with its tooltip. Every text is invented.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { emptyDetail } from "../lib/subagents-claude.js";
import { summaryOf } from "../mods/sh-subagents/agents-summary.js";
import { tokensTip } from "../mods/sh-subagents/subagents-model.js";

const NOW = 1_800_000_000_000;
const viewSource = () => readFileSync(new URL("../mods/sh-subagents/agents-summary-view.js", import.meta.url), "utf8");
const row = (id) => ({ id, state: "finished", quiet: false, parent: null, depth: 1, size: 100, activityMs: NOW, startedMs: NOW - 60_000 });
const read = () => ({ ...emptyDetail(), offset: 100 });
const used = (tokens) => ({ ...read(), usage: { m1: [tokens, 0, 0, 0] } });
const summary = (rows, details) => summaryOf({
  snap: { kind: "ok", key: "t1|sess-1", session: { sessionId: "sess-1", cwd: "/fakehome/work/app", startedAt: NOW }, rows, main: { size: 100 } },
  pane: { terminal: "t1", status: "idle" }, details,
});

const CASES = [
  ["both parts", [row("a")], { "@main": used(3000), a: used(1000) }, "Main 3k · Subagents 1k · 4k tokens", tokensTip(0)],
  ["one part", [row("a")], { "@main": used(412_000), a: read() }, "Main 412k · 412k tokens", tokensTip(0)],
  ["no usage", [row("a")], { "@main": read(), a: read() }, "", ""],
  ["not all read", [row("a"), row("b")], { "@main": used(412_000), a: used(372_000) }, "Main 412k · Subagents 372k+ · 784k+ tokens", `1 of 2 subagents read. ${tokensTip(0)}`],
];

test("R237: summaryOf has no bar", () => {
  for (const [name, rows, details] of CASES) assert.ok(!("bar" in summary(rows, details)), name);
  assert.ok(!("bar" in summaryOf()), "with no input");
});

test("R237: the tokens text and its tooltip stay, for two parts, one, none and the +", () => {
  for (const [name, rows, details, tokens, tip] of CASES) {
    const s = summary(rows, details);
    assert.equal(s.tokens, tokens, name);
    assert.equal(s.tip, tip, name);
  }
});

test("R237: the view draws no token bar", () => {
  const source = viewSource();
  assert.doesNotMatch(source, /tokenBar/);
  assert.doesNotMatch(source, /BAR_H/);
});

test("R237: the view still draws the tokens text with its tooltip", () => {
  const source = viewSource();
  assert.match(source, /\.child\(m\.tokens\)/);
  assert.match(source, /\.tooltip\(m\.tip\)/);
});
