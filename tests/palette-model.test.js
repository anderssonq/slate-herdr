// mods/sh-palette/palette-model.js: spaces, agents and commands in one list. Pure: plain data in, rows out.
import { test } from "node:test";
import assert from "node:assert/strict";
import { match, placeEntries, rowsOf } from "../mods/sh-palette/palette-model.js";

const program = (name) => ({ name, key: name.toLowerCase(), icon: `icons/${name}.svg`, tint: true, agent: true });
const space = (id, name, o = {}) => ({ id, name, named: true, branch: null, machine: null, active: false, tabs: [], ...o });
const agent = (address, o = {}) => ({ address, pane: `p-${address}`, space: "s1", space_name: "api", tab: "t1", tab_index: 1, tab_name: "1", title: "", status: "idle", program: program("Claude"), ...o });
const named = (list, names) => new Map(list.map((a, i) => [a.address, names[i]]));
const NONE = { spaces: [], agents: [] };
const command = (title, group = "App", o = {}) => ({ id: `c:${title}`, name: `c.${title}`, args: {}, group, title, words: "", ...o });
const places = (spaces, agents = [], names = [], store = NONE) => placeEntries({ spaces, agents, names: named(agents, names), store });
const find = (query, entries, recent = []) => rowsOf({ query, places: entries.filter((e) => e.kind), commands: entries.filter((e) => !e.kind), recent });
const titles = (rows) => rows.map((r) => r.e.title);

test("a space runs space.select with its id, an agent runs pane.focus with its pane", () => {
  const [s, a] = places([space("s1", "api")], [agent("a1")], ["Fix login"]);
  assert.deepEqual([s.name, s.args, s.group, s.title], ["space.select", { id: "s1" }, "Space", "api"]);
  assert.deepEqual([a.name, a.args, a.group, a.title], ["pane.focus", { pane: "p-a1" }, "Agent", "Fix login"]);
});

test("a space is found by its name, its branch and its machine", () => {
  const all = places([space("s1", "api", { branch: "feat/login" }), space("box/s2", "shop", { machine: "box" })]);
  assert.deepEqual(titles(find("api", all)), ["api"]);
  assert.deepEqual(titles(find("login", all)), ["api"]);
  assert.deepEqual(titles(find("box", all)), ["shop"]);
});

test("an agent is found by its title, its space, its program and its state in words", () => {
  const list = [agent("a1", { status: "blocked" }), agent("a2", { space: "s2", space_name: "shop", status: "working", program: program("Codex") })];
  const all = places([], list, ["Fix login", "Pay page"]);
  assert.deepEqual(titles(find("fix log", all)), ["Fix login"]);
  assert.deepEqual(titles(find("shop", all)), ["Pay page"]);
  assert.deepEqual(titles(find("codex", all)), ["Pay page"]);
  assert.deepEqual(titles(find("needs you", all)), ["Fix login"]);
  assert.deepEqual(titles(find("working", all)), ["Pay page"]);
});

test("words of different fields work together: the program and the space", () => {
  const list = [agent("a1"), agent("a2", { space: "s2", space_name: "shop" })];
  assert.deepEqual(titles(find("claude shop", places([], list, ["One", "Two"]))), ["Two"]);
});

test("accents and capitals do not matter", () => {
  const all = places([space("s1", "Sesión Diseño")]);
  assert.deepEqual(titles(find("sesion", all)), ["Sesión Diseño"]);
  assert.deepEqual(titles(find("DISEÑO", all)), ["Sesión Diseño"]);
});

test("the matched letters are counted as drawn characters, also after an emoji", () => {
  const [row] = find("api", places([space("s1", "🖥 api")]));
  const drawn = [...row.e.title];
  assert.equal(row.hits.map((i) => drawn[i]).join(""), "api");
});

test("letters side by side win over the first scattered ones", () => {
  assert.deepEqual(match("api", "a plan: api").hits, [8, 9, 10]);
});

test("an agent with only a number for a name shows its program", () => {
  const [got] = placeEntries({ spaces: [], agents: [agent("a1")], names: new Map([["a1", "1"]]), store: NONE });
  assert.equal(got.title, "Claude");
});

test("two agents that read the same get their tab, so they can be told apart", () => {
  const list = [agent("a1", { tab: "t1", tab_index: 1 }), agent("a2", { tab: "t2", tab_index: 2 }), agent("a3", { space: "s2", space_name: "shop" })];
  const notes = places([], list, ["Claude", "Claude", "Claude"]).map((e) => e.note);
  assert.equal(new Set(notes).size, 3);
  assert.match(notes[0], /tab 1/);
  assert.match(notes[1], /tab 2/);
  assert.doesNotMatch(notes[2], /tab/);
});

test("two agents that read the same in one tab get a number, or the name of their pane", () => {
  const notes = (list) => places([], list, list.map(() => "Claude")).map((e) => e.note);
  const [one, two] = notes([agent("a1"), agent("a2")]);
  assert.match(one, /tab 1 · pane 1/);
  assert.match(two, /tab 1 · pane 2/);
  assert.match(notes([agent("a1"), agent("a2", { pane_name: "tests" })])[1], /tab 1 · tests/);
});

test("archived spaces and agents stay findable, say Archived and come after the others", () => {
  const store = { spaces: ["s1"], agents: ["a2"] };
  const list = [agent("a1"), agent("a2", { space: "s2" }), agent("a3", { space: "s2" })];
  const all = places([space("s1", "old"), space("s2", "new")], list, ["In old", "Alone", "Open"], store);
  assert.deepEqual(all.map((e) => [e.title, e.archived]), [["new", false], ["old", true], ["Open", false], ["In old", true], ["Alone", true]]);
  assert.deepEqual(titles(find("archived", all)).sort(), ["Alone", "In old", "old"]);
});

test("empty query: Recent, Spaces, Agents, then the commands in their groups", () => {
  const commands = [command("Quit", "App"), command("New tab", "Tab"), command("Odd", "Mine")];
  const rows = rowsOf({ query: "  ", places: places([space("s1", "api")], [agent("a1")], ["Fix"]), commands, recent: ["c:Quit"] });
  assert.deepEqual(rows.map((r) => [r.head, r.e.title]), [["Recent", "Quit"], ["Spaces", "api"], ["Agents", "Fix"], ["Tab", "New tab"], ["Mine", "Odd"]]);
});

test("a recent entry that is gone is left out and five recent ones are the most", () => {
  const commands = Array.from({ length: 7 }, (_, i) => command(`C${i}`));
  const rows = rowsOf({ query: "", places: [], commands, recent: ["c:gone", ...commands.map((c) => c.id)] });
  assert.equal(rows.filter((r) => r.head === "Recent").length, 5);
  assert.equal(rows.length, 7);
});

test("on an equal match the space comes first, then the agent, then the command", () => {
  const all = [command("api"), ...places([space("s1", "api")], [agent("a1", { space_name: "x" })], ["api"])];
  assert.deepEqual(find("api", all).map((r) => r.e.group), ["Space", "Agent", "App"]);
});

test("an exact command name is not buried under places that only share letters", () => {
  const all = [command("Zoom in"), ...places([space("s1", "z o o m something i n")])];
  assert.equal(find("zoom in", all)[0].e.title, "Zoom in");
});

test("between two equal commands the recent one comes first", () => {
  const rows = find("copy", [command("Copy", "Tab", { id: "one" }), command("Copy", "Pane", { id: "two" })], ["two"]);
  assert.equal(rows[0].e.id, "two");
});

test("nothing matches: an empty list, and odd text never throws", () => {
  const all = places([space("s1", "api")]);
  assert.deepEqual(find("qqqq", all), []);
  for (const q of ["(", "[a", "\\", "🖥", "*"]) assert.ok(Array.isArray(find(q, all)), q);
});
