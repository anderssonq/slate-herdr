// R227: the words of an empty Steps tab of the main agent, and of a Prompt tab whose parent transcript is not read to its end.
import { test } from "node:test";
import assert from "node:assert/strict";

// The stubs register the fake runtimes, so the mod files load after them.
const stubs = await import("./support/mod-stubs.js");
const { detailModel, detailPane } = await import("../mods/sh-subagents/subagents-detail-view.js");
const { mainRow } = await import("../mods/sh-subagents/agents-summary.js");
const { rowView } = await import("../mods/sh-subagents/subagents-model.js");

const T = new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : "#101010") });
const words = (m) => stubs.walk(detailPane(T, m, { copy() {}, open() {}, tab() {} }, {})).flatMap((n) => (n.kids ?? []).filter((k) => typeof k === "string"));
const sub = (prompt, promptLoading) => detailModel({ id: "a", state: "finished", size: 5 }, { title: "A" }, { steps: [], offset: 5 }, 0, { tab: "prompt", prompt, promptLoading });

test("R227: a main agent with no step says so in its own words", () => {
  const detail = { steps: [], offset: 10 };
  const row = mainRow({ snap: { main: { size: 10 } }, pane: { status: "done" }, detail });
  const said = words(detailModel(row, rowView(row, detail, 0), detail, 0, { tab: "steps" }));
  assert.ok(said.includes("The main agent took no step"), said.join(" | "));
  assert.ok(!said.includes("This subagent took no step"));
});

test("R227: a prompt that is still being read says Loading, and not found only after", () => {
  const loading = words(sub(null, true));
  assert.ok(loading.includes("Loading…") && !loading.includes("The prompt of this subagent was not found"), loading.join(" | "));
  assert.ok(words(sub(null, false)).includes("The prompt of this subagent was not found"));
  const tree = detailPane(T, sub("Invented order", false), { copy() {}, open() {}, tab() {} }, {});
  assert.equal(stubs.walk(stubs.findById(tree, "sub-prompt")).find((n) => n.kind === "text-view")?.arg.markdown, "Invented order");
});
