// lib/agent-labels.js: the words the sidebar and the palette give an agent. One source, so a search finds the name that is on screen.
import { test } from "node:test";
import assert from "node:assert/strict";
import { helpersIn, labelsFor, sidebarNames } from "../lib/agent-labels.js";

const claude = { name: "Claude Code", key: "claude", agent: true };
const agent = (address, o = {}) => ({ address, pane: `p-${address}`, space: "s1", space_name: "api", tab: "t1", tab_name: "1", title: "", program: claude, ...o });
const space = (tabs) => [{ id: "s1", name: "api", tabs }];
const paneOf = (a) => ({ pane: a.pane, terminal: a.address, tab: a.tab, title: a.title, program: a.program, focused: false });
const labelOf = (list, tabs) => labelsFor(list, list.map(paneOf), space(tabs));

test("an unnamed tab takes the live title of its agent, without the status mark in front", () => {
  const a = agent("a1", { title: "✳ Fix the login" });
  assert.equal(labelOf([a], [{ id: "t1", name: "1", named: false }]).get("a1").label, "Fix the login");
});

test("a tab someone named keeps its name", () => {
  const a = agent("a1", { title: "✳ Fix the login" });
  assert.equal(labelOf([a], [{ id: "t1", name: "Release", named: true }]).get("a1").label, "Release");
});

test("two agents in one tab each take their own title, also in a named tab", () => {
  const list = [agent("a1", { title: "First job" }), agent("a2", { title: "Second job" })];
  const got = labelOf(list, [{ id: "t1", name: "Release", named: true }]);
  assert.deepEqual([got.get("a1").label, got.get("a2").label], ["First job", "Second job"]);
});

test("a title that is only a folder, the program or the terminal says nothing: the tab name stays", () => {
  for (const title of ["~/work/api", "Claude Code", "a1", "me@host"]) {
    const a = agent("a1", { title });
    const got = labelOf([a], [{ id: "t1", name: "2", named: false }]).get("a1");
    assert.deepEqual([got.label, got.detail], ["2", null], title);
  }
});

test("an agent with no known tab falls back to its title, then its program", () => {
  assert.equal(labelsFor([agent("a1", { title: "Alone" })], [], []).get("a1").label, "Alone");
  assert.equal(labelsFor([agent("a1")], [], []).get("a1").label, "Claude Code");
});

// ---- the names in the sidebar, helpers included ----

const term = (address, o = {}) => ({ address, parent: null, state: "live", name: null, template: null, program: claude, ...o });
const NONE = { spaces: [], agents: [] };
const released = [{ id: "t1", name: "Release", named: true }];
const namesOf = (list, terminals, store = NONE) => sidebarNames({ agents: list, terminals, panes: list.map(paneOf), spaces: space(released), store });

test("a helper in the same tab does not change the name of its agent, and has its own name", () => {
  const list = [agent("a1", { title: "Main job" }), agent("a2", { title: "Helper title" })];
  const names = namesOf(list, [term("a1"), term("a2", { parent: "a1", name: "reviewer" })]);
  assert.deepEqual([names.get("a1"), names.get("a2")], ["Release", "reviewer"]);
});

test("a helper with no name of its own takes its template, then its program", () => {
  const list = [agent("a1"), agent("a2"), agent("a3")];
  const names = namesOf(list, [term("a1"), term("a2", { parent: "a1", template: "tests" }), term("a3", { parent: "a1" })]);
  assert.deepEqual([names.get("a2"), names.get("a3")], ["tests", "Claude Code"]);
});

test("a pinned helper is a row of its own, so it counts for the names as in the sidebar", () => {
  const list = [agent("a1", { title: "Main job" }), agent("a2", { title: "Helper title", pinned: true })];
  const names = namesOf(list, [term("a1"), term("a2", { parent: "a1", name: "reviewer" })]);
  assert.deepEqual([names.get("a1"), names.get("a2")], ["Main job", "Helper title"]);
});

test("helpersIn: deep ones count, ended ones and the ones archived on their own do not, and a loop ends", () => {
  const list = [agent("a1"), agent("a2"), agent("a3")];
  const got = (terminals, store = NONE) => [...helpersIn({ agents: list, terminals, store })].sort();
  assert.deepEqual(got([term("a1"), term("x", { parent: "a1" }), term("a2", { parent: "x" })]), ["a2", "x"]);
  assert.deepEqual(got([term("a1"), term("a2", { parent: "a1", state: "ended" })]), []);
  assert.deepEqual(got([term("a1"), term("a2", { parent: "a1" })], { spaces: [], agents: ["a2"] }), []);
  assert.deepEqual(got([term("a1", { parent: "a2" }), term("a2", { parent: "a1" })]), ["a1", "a2"]);
});
