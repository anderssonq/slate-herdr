// The worktree bar of the modules (AC-WT-8, 10) and what Search does after a pick. Drawn with the stubs, no git.
import { findById, walk, state, fakeCx, element } from "./support/mod-stubs.js";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const h = globalThis.__herdsidianStubs.herdr;
// The stubs are bound when a mod loads: the folder of the pane is a value they read.
let paneCwd = "/w/main";
h.focused = () => ({ space: "s1", pane: "p1", terminal: "t1", cwd: paneCwd });
h.spaces = () => [{ id: "s1", active: true, folder: "/w/main", machine: null }];
h.panes = () => [{ pane: "p1", cwd: paneCwd }, { pane: "p2", cwd: "/w/feat/src" }];
h.agents = () => [{ space: "s1", pane: "p2", status: "working", program: { name: "Claude" } }];
h.checking = () => false;
globalThis.__herdsidianStubs["gpui-base"].v_resizable = (id) => element("resizable", id);
const { WorktreeBar } = await import("../mods/sh-search/worktree-bar.js");
const { STARTED } = await import("../mods/sh-search/worktrees.js");
const { WorktreesWatch } = await import("../mods/sh-side/worktrees-watch.js");
const { default: Search } = await import("../mods/sh-search/main.js");

const PIN = "slate-herdr.worktree-pin", LIST = "slate-herdr.worktrees", OPEN = "slate-herdr.open";
const t = h.theme();
const tree = (name, more) => ({ path: `/w/${name}`, branch: name, head: "a".repeat(40), count: 0, add: 0, del: 0, ahead: 0, active: false, ...more });
const listOf = (...trees) => ({ cwd: "/w/main", root: "/w/main", also: [], not: [], trees });
const layoutOf = (...ids) => ({ id: "root", children: [{ id: "side-panel", children: [{ id: "side-body", active: "changes", children: ids.map((id) => ({ id })) }] }] });
const texts = (node) => walk(node).flatMap((n) => n.kids.filter((kid) => typeof kid === "string"));
const key = (node, keystroke, cx) => node.calls.find(([name]) => name === "on_key_down")[1][0]({ keystroke }, cx);

let cx, bar;
beforeEach(() => {
  paneCwd = "/w/main";
  Object.assign(state, { shared: { [LIST]: listOf(tree("main"), tree("feat", { count: 2, ahead: 1, active: true })) }, runs: [], toasts: [], layout: layoutOf("changes", "git") });
  cx = fakeCx();
  globalThis[STARTED] = true; // a run that goes on; its start has tests of its own
  bar = new WorktreeBar("mods/sh-search", cx);
});
const press = (id, cwd = "/w/main") => findById(bar.render(t, cwd), id).onClick({}, cx);

test("nothing is drawn with one worktree, with no list, or for a folder of another repo", () => {
  assert.ok(bar.render(t, "/w/main"), "two worktrees: drawn");
  assert.equal(bar.render(t, "/x/other"), null);
  for (const list of [null, listOf(tree("main"))]) {
    state.shared[LIST] = list;
    assert.equal(bar.render(t, "/w/main"), null);
  }
});

test("a press on a row picks it and closes the list; x and the first row follow the pane again", () => {
  press("worktree-toggle");
  press("worktree-row-/w/feat");
  assert.deepEqual(state.shared[PIN], { path: "/w/feat", roots: ["/w/main", "/w/feat"], not: [] });
  assert.equal(findById(bar.render(t, "/w/main"), "worktree-list"), null);
  press("worktree-follow");
  assert.equal(state.shared[PIN], null);
  press("worktree-toggle");
  press("worktree-row-/w/feat");
  press("worktree-toggle");
  press("worktree-row-follow");
  assert.equal(state.shared[PIN], null);
});

test("escape closes the list", () => {
  press("worktree-toggle");
  key(findById(bar.render(t, "/w/main"), "worktree-list"), "escape", cx);
  assert.equal(findById(bar.render(t, "/w/main"), "worktree-list"), null);
});

test("Search: while the list of worktrees has the keyboard its keys do not touch the results", () => {
  const view = new Search();
  view.init({}, cx);
  view.groups = [{ key: "g", hits: [{ scope: "files", path: "a.txt", line: 1 }] }];
  view.worktrees.open = true;
  let focusedList = true;
  view.worktrees.handle = { is_focused: () => focusedList };
  view.keyDown({ keystroke: "down" }, cx);
  assert.equal(view.selected, null);
  focusedList = false;
  view.keyDown({ keystroke: "down" }, cx);
  assert.notEqual(view.selected, null);
});

test("the list says the agent, the files and the commits, and the bar how many changed", () => {
  assert.ok(texts(bar.render(t, "/w/main")).includes("1 changed"));
  press("worktree-toggle");
  const row = texts(findById(bar.render(t, "/w/main"), "worktree-row-/w/feat"));
  assert.ok(row.includes("Claude, working"), row.join("|"));
  assert.ok(row.some((text) => text.includes("2 files · 1 commit")), row.join("|"));
});

test("the bar names the worktree of the pane at once, also before the rail read it", () => {
  const drawn = texts(findById(bar.render(t, "/w/feat/src"), "worktree-toggle"));
  assert.ok(drawn.includes("feat") && !drawn.includes("main"), drawn.join("|"));
});

test("a module that stays behind the pick is named by what it shows, never by the pick", () => {
  state.shared[PIN] = { path: "/w/feat", roots: ["/w/main", "/w/feat"], not: [] };
  for (const now of ["/w/main", "/w/main/src"]) {
    const drawn = texts(findById(bar.render(t, "/w/main", now), "worktree-toggle"));
    assert.ok(drawn.includes("main") && drawn.includes("not on feat yet"), drawn.join("|"));
  }
  const there = texts(findById(bar.render(t, "/w/main", "/w/feat"), "worktree-toggle"));
  assert.deepEqual(there.slice(0, 2), ["feat", "feat"]);
});

test("in the container of a bare repo, while Files stays on a worktree, the bar still draws", () => {
  state.shared[LIST] = { cwd: "/w", root: null, also: ["/w"], not: [], trees: [tree("main"), tree("feat")] };
  const drawn = texts(findById(bar.render(t, "/w", "/w/feat"), "worktree-toggle"));
  assert.ok(drawn.includes("feat") && drawn.includes("not on w yet"), drawn.join("|"));
});

test("Review is offered with commits only; it picks the worktree and asks Git for it", () => {
  press("worktree-toggle");
  assert.equal(findById(bar.render(t, "/w/main"), "worktree-review-/w/main"), null);
  press("worktree-review-/w/feat");
  assert.equal(state.shared[PIN].path, "/w/feat");
  assert.equal(state.shared[OPEN].module, "git");
  assert.equal(state.shared[OPEN].review, "/w/feat");
  assert.ok(state.runs.some(([name, args]) => name === "layout.select" && args.child === "git"));
});

test("Review in a layout without Git says so and picks nothing", () => {
  state.layout = layoutOf("changes");
  press("worktree-toggle");
  press("worktree-review-/w/feat");
  assert.equal(state.shared[PIN] ?? null, null);
  assert.equal(state.shared[OPEN], undefined);
  assert.equal(state.toasts.length, 1);
});

test("Search: after a pick a Replace of the old results is off, and the search runs again in the picked worktree", async () => {
  const view = new Search(), tasks = [];
  view.init({}, cx);
  view.field.set_value("foo");
  view.engine = "rg";
  const asked = [];
  view.queue = { ask: (request) => { asked.push(request); return {}; }, settle: () => ({}) };
  view.runNow(cx);
  view.land({ parts: [{ scope: "files", ok: true, hits: [{ scope: "files", path: "a.txt", line: 1, text: "foo", root: "/w/main" }] }] }, asked[0]);
  assert.equal(asked[0].place.cwd, "/w/main");
  const before = view.reviewReason();
  state.shared[PIN] = { path: "/w/feat", roots: ["/w/main", "/w/feat"], not: [] };
  assert.equal(view.reviewReason(), "Searching this worktree");
  assert.notEqual(before, "Searching this worktree");
  cx.spawn = (task) => { tasks.push(task); };
  view.followWorktree(cx);
  view.followWorktree(cx);
  assert.equal(tasks.length, 1, "asked once");
  await tasks[0](cx);
  assert.equal(asked.at(-1).place.cwd, "/w/feat");
});

// A search that ran in `from` while the place was `cwd`, then the place of now.
for (const [what, trees, from, to, off] of [
  ["beside it", ["main", "feat"], "/w/main/src", "/w/feat/src", true],
  ["nested in it", ["main", "main/trees/x"], "/w/main", "/w/main/trees/x", true],
  ["around it", ["main", "main/trees/x"], "/w/main/trees/x", "/w/main", true],
  ["the same one, another folder", ["main", "feat"], "/w/main/src", "/w/main/lib", false],
]) {
  test(`Search: the pane goes to the worktree ${what}, with no pick: a Replace of the old results is ${off ? "off" : "still on"}`, () => {
    state.shared[LIST] = { ...listOf(...trees.map((name) => tree(name))), cwd: "/w/main/none" };
    const view = new Search(), asked = [];
    paneCwd = from;
    view.init({}, cx);
    view.field.set_value("foo");
    view.queue = { ask: (request) => { asked.push(request); return {}; }, settle: () => ({}) };
    view.runNow(cx);
    view.land({ parts: [] }, asked[0]);
    assert.equal(view.moved(), false);
    paneCwd = to;
    assert.equal(view.moved(), off);
    assert.equal(view.reviewReason() === "Searching this worktree", off);
  });
}

test("the first bar of a run drops the pick and the list of the last run, the next ones leave the new ones", () => {
  const pick = { path: "/w/feat", roots: ["/w/main", "/w/feat"], not: [] }, list = state.shared[LIST];
  delete globalThis[STARTED];
  state.shared[PIN] = pick;
  new WorktreeBar("mods/sh-search", cx);
  assert.equal(state.shared[PIN], null);
  assert.equal(state.shared[LIST], null);
  Object.assign(state.shared, { [PIN]: pick, [LIST]: list });
  new WorktreeBar("mods/sh-search", cx);
  assert.equal(state.shared[PIN], pick);
  assert.equal(state.shared[LIST], list);
});

test("a bar that comes after the sidebar started leaves its list", () => {
  const list = state.shared[LIST];
  delete globalThis[STARTED];
  new WorktreesWatch(cx);
  state.shared[LIST] = list;
  new WorktreeBar("mods/sh-search", cx);
  assert.equal(state.shared[LIST], list);
});
