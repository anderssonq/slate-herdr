// mods/sh-pane/pane-model.js and the shared count of lib/badge.js: what the pane header says and when it may read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { changedCount } from "../lib/badge.js";
import { chipsOf, folderLabel, nameOf, readable } from "../mods/sh-pane/pane-model.js";

const spaces = [
  { id: "s1", active: true, machine: null, tabs: [{ id: "t1", active: true }, { id: "t2", active: false }] },
  { id: "s2", active: false, machine: null, tabs: [{ id: "t3", active: true }] },
];

test("no chip at 0; one chip for each thing there is to see", () => {
  assert.deepEqual(chipsOf({ subagents: 0, changes: 0, wide: true }), []);
  assert.deepEqual(chipsOf({ subagents: 2, changes: 4, wide: true }).map((c) => [c.module, c.text]), [["subagents", "2 subagents"], ["changes", "4 changes"]]);
  assert.deepEqual(chipsOf({ subagents: 0, changes: 1, wide: true }).map((c) => c.text), ["1 change"]);
  assert.deepEqual(chipsOf({ subagents: 1, changes: 0, wide: true }).map((c) => c.text), ["1 subagent"]);
});

test("a narrow pane shows the numbers only; the tooltip keeps the words", () => {
  const chips = chipsOf({ subagents: 2, changes: 140, wide: false });
  assert.deepEqual(chips.map((c) => c.text), ["2", "99+"]);
  assert.deepEqual(chips.map((c) => c.tip), ["2 subagents working. Show Subagents", "140 changed files. Show Changes"]);
});

test("only a pane on screen, on this Mac, is read", () => {
  assert.equal(readable({ tab: "t1" }, spaces), true);
  assert.equal(readable({ tab: "t2" }, spaces), false, "a tab behind another one");
  assert.equal(readable({ tab: "t3" }, spaces), false, "another space");
  assert.equal(readable({ tab: "t1" }, [{ ...spaces[0], machine: "box" }]), false, "another machine");
  assert.equal(readable(undefined, spaces), false);
  const zoomed = [{ ...spaces[0], tabs: [{ id: "t1", active: true, zoomed: true }] }];
  assert.equal(readable({ tab: "t1", zoomed: false }, zoomed), false, "behind a zoomed pane");
  assert.equal(readable({ tab: "t1", zoomed: true }, zoomed), true, "the zoomed pane");
});

test("the name and the folder read as in the shipped header", () => {
  assert.equal(nameOf({ name: "Mine", program: { agent: true, name: "Claude Code" } }), "Mine");
  assert.equal(nameOf({ name: null, title: "x", program: { agent: true, name: "Claude Code" } }), "Claude Code");
  assert.equal(nameOf({ name: null, title: "notes.md", terminal: "t9", program: { name: "nvim" } }), "notes.md");
  assert.equal(nameOf({ name: null, title: "t16", terminal: "t16", program: { name: "nvim" } }), "nvim");
  assert.equal(folderLabel({ cwd: "/fakehome/x/api", branch: "main" }, "/fakehome/x"), "~/api · main");
  assert.equal(folderLabel({ cwd: "/fakehome/xy", branch: null }, "/fakehome/x"), "/fakehome/xy");
  assert.equal(folderLabel({ cwd: null, branch: null }, "/fakehome/x"), "");
});

test("changedCount counts every untracked file, and falls back for a folder with too many", async () => {
  const asked = [];
  const normal = new Set();
  const read = (out) => async (mode) => { asked.push(mode); return out[mode]; };
  assert.equal(await changedCount("/a", normal, read({ all: " M a\0?? b\0" })), 2);
  const many = "?? f\0".repeat(5001);
  assert.equal(await changedCount("/b", normal, read({ all: many, normal: "?? d/\0" })), 1);
  assert.equal(await changedCount("/b", normal, read({ normal: "?? d/\0" })), 1);
  assert.deepEqual(asked, ["all", "all", "normal", "normal"]);
});
