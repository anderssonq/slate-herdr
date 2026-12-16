// AC-WT-12 [critical: data]: Search and the worktree shown. Replace writes in the folder of the results on screen, so while those are of
// another worktree than the one the bar names (a pick, a pick that ends, a focus that moves; beside, nested in main or around it) Replace is
// off, and the search runs again in the worktree shown. The real sh-search, driven by its drawn nodes (tests/support/search-kit.js): a fake
// ripgrep answers one hit in a file that names the worktree it ran in, and a test can hold that answer. The list and the pick are stored with
// the shape of .spec/worktrees-spec.md, after the mount: the first mod with a bar clears the pick of the last run. Written from the spec only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { searchKit, mountSearch, rgJson, place } from "./support/search-kit.js";
import { MENU_KEY, menuRequest } from "../lib/menu.js";

const LIST_KEY = "slate-herdr.worktrees", PIN_KEY = "slate-herdr.worktree-pin";
const TREES = { main: "/work/repo", linked: "/work/linked tree", third: "/work/third", nested: "/work/repo/trees/x" };
const ROOTS = Object.values(TREES);
// The worktree that holds a folder: the deepest one.
const tagOf = (cwd) => Object.entries(TREES).filter(([, dir]) => cwd === dir || cwd.startsWith(`${dir}/`)).sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? "none";
const fileOf = (tag) => `only-${tag}.txt`;

const pin = (s, tag) => { s.k.state.shared[PIN_KEY] = tag && { path: TREES[tag], roots: ROOTS, not: [] }; };
const focus = (s, cwd) => {
  place(s.k, { cwd });
  // The list is of the repo, read from the focused folder, as the sidebar stores it.
  s.k.state.shared[LIST_KEY] = {
    cwd, root: TREES[tagOf(cwd)], also: [], not: [],
    trees: Object.entries(TREES).map(([branch, path]) => ({ path, branch, head: "0".repeat(40), locked: false, count: 0, add: 0, del: 0, ahead: 0, active: false })),
  };
};

const runs = (s) => s.k.host.of("rg").filter((c) => !c.args.includes("--version"));
const reviews = (s) => s.k.state.overlays.filter((o) => o.spec.mod === "sh-replace").map((o) => o.spec.props.replace.root);
const shows = (s, tag) => s.m.words().some((w) => w.includes(fileOf(tag)));
const isOff = (s) => s.k.callsOf(s.m.node("replace-review"), "opacity").length > 0;
const until = async (s, check, what) => assert.ok(await s.m.settle(check, 10000), `never came: ${what}; drawn: ${JSON.stringify(s.m.words())}`);

// Lets the tasks that are ready end: nothing here waits for the clock or for a real command.
const turns = async (n) => { for (let i = 0; i < n; i++) await new Promise((resolve) => { setImmediate(resolve); }); };

// Search with results of `start`, the worktree shown, and the Replace field open.
async function searched({ cwd, picked = null, start }) {
  const k = await searchKit(), s = { k, m: null, held: null };
  k.host.install("rg", async (args, opts) => {
    if (args.includes("--version")) return { stdout: "ripgrep 14.1.0\n" };
    if (s.held) await s.held.promise;
    return { stdout: rgJson([{ path: fileOf(tagOf(opts.cwd)), line: 1, text: "a needle", match: "needle" }]) };
  });
  s.m = await mountSearch(k);
  focus(s, cwd);
  pin(s, picked);
  s.m.draw();
  s.m.type("needle");
  await until(s, () => shows(s, start), `the results of ${start}`);
  const from = runs(s).length;
  s.m.press(s.m.node("replace-toggle"));
  // The open field searches once more: that run is the one of the results from here on.
  await until(s, () => runs(s).length > from, "the search with the Replace field open");
  await turns(5);
  await until(s, () => shows(s, start) && s.m.node("replace-review") && !isOff(s), "Replace on");
  return s;
}

// What a person can do to open the Replace of the results: the button, and the row of the menu of a file.
async function tryReplace(s, node, tag) {
  s.m.press(node);
  s.k.state.shared[MENU_KEY] = menuRequest({ mod: "sh-search", op: "replace-file", target: { scope: "files", path: fileOf(tag) }, now: Date.now() });
  s.m.draw();
  await turns(2);
}

const MOVES = [
  { what: "a worktree beside main is picked", cwd: TREES.main, start: "main", go: (s) => pin(s, "linked"), to: "linked" },
  { what: "a worktree nested in main is picked", cwd: TREES.main, start: "main", go: (s) => pin(s, "nested"), to: "nested" },
  { what: "the pick moves", cwd: TREES.main, picked: "linked", start: "linked", go: (s) => pin(s, "third"), to: "third" },
  { what: "the pick ends", cwd: TREES.main, picked: "linked", start: "linked", go: (s) => pin(s, null), to: "main" },
  { what: "the pick of the nested worktree ends", cwd: TREES.main, picked: "nested", start: "nested", go: (s) => pin(s, null), to: "main" },
  { what: "the focus goes to a worktree beside main", cwd: TREES.main, start: "main", go: (s) => focus(s, TREES.linked), to: "linked" },
  { what: "the focus goes to a worktree nested in main", cwd: TREES.main, start: "main", go: (s) => focus(s, TREES.nested), to: "nested" },
  { what: "the focus goes from the nested worktree to main around it", cwd: TREES.nested, start: "nested", go: (s) => focus(s, TREES.main), to: "main" },
];
for (const { what, cwd, picked, start, go, to } of MOVES) {
  test(`AC-WT-12 ${what}: Replace is off while the results are of ${start}, the search runs again in ${to}, and then Replace is of ${to}`, async () => {
    const s = await searched({ cwd, picked, start }), kept = s.m.node("replace-review"), from = runs(s).length;
    s.held = s.k.host.gate();
    go(s);
    await tryReplace(s, kept, start);
    assert.deepEqual(reviews(s), [], "the button of the last draw opens nothing");
    await until(s, () => runs(s).length > from, `a search in ${to}`);
    assert.equal(tagOf(runs(s).at(-1).opts.cwd), to);
    for (let i = 0; i < 3; i++) {
      s.m.draw();
      assert.ok(shows(s, start), `the results of ${start} are still drawn`);
      assert.ok(isOff(s), "Replace is off");
      await tryReplace(s, s.m.node("replace-review"), start);
    }
    assert.deepEqual(reviews(s), [], "nothing opens the Replace of the old results");
    s.held.open();
    s.held = null;
    await until(s, () => shows(s, to) && !shows(s, start) && !isOff(s), `the results of ${to} with Replace on`);
    await tryReplace(s, s.m.node("replace-review"), to);
    assert.deepEqual(reviews(s), [TREES[to], TREES[to]], `the button and the menu each open one review, in ${to}`);
  });
}

const STAYS = [
  { what: "main", cwd: TREES.main, start: "main", next: `${TREES.main}/src` },
  { what: "the nested worktree", cwd: TREES.nested, start: "nested", next: `${TREES.nested}/src` },
  { what: "another worktree, with linked picked", cwd: TREES.main, picked: "linked", start: "linked", next: `${TREES.third}/src` },
];
for (const { what, cwd, picked, start, next } of STAYS) {
  test(`AC-WT-12 control: the focus goes to a folder of ${what}, and the worktree shown is the same: Replace stays on and nothing is searched again`, async () => {
    const s = await searched({ cwd, picked, start }), from = runs(s).length;
    focus(s, next);
    for (let i = 0; i < 4; i++) {
      s.m.draw();
      assert.ok(shows(s, start) && !isOff(s), "the results and Replace stay");
      await turns(2);
    }
    assert.equal(runs(s).length, from, "no new search");
    s.m.press(s.m.node("replace-review"));
    assert.deepEqual(reviews(s), [TREES[start]]);
  });
}
