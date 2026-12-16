// AC-WT-1 [critical: data]: where the modules look when a worktree is picked. readPin, placeOf and pinOf of lib/worktrees.js and nextPlace of
// lib/file-kit.js follow the contract of .spec/worktrees-spec.md: a folder that is not of the picked repo never gets the pin, and one that is
// always does. Every git and file write of the modules goes where these functions say, so a wrong answer is a write in the wrong worktree.
// Pure functions. Written from the spec only.
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";

let lib, nextPlace;
const loaded = Promise.all([import("../lib/worktrees.js"), import("../lib/file-kit.js")]).then(([w, k]) => { lib = w; nextPlace = k.nextPlace; return null; }, (error) => error);
const test = (name, fn) => nodeTest(name, async () => { const error = await loaded; if (error) throw error; return fn(); });
// nextPlace is there today: its tests fail on the rule, not on the missing lib/worktrees.js.
const testKit = (name, fn) => nodeTest(name, async () => { nextPlace ??= (await import("../lib/file-kit.js")).nextPlace; return fn(); });

const MAIN = "/w/repo", LINKED = "/w/linked tree", THIRD = "/w/third", NESTED = "/w/repo/trees/x", LIB = "/w/repo/vendor/lib";
const pinTo = (path, roots, not = []) => ({ path, roots, not });
const at = (cwd, on = null) => ({ cwd, on });
const sorted = (list) => [...list].sort();

// ---- The keys: five mods share them ----

test("AC-WT-1 the two shared keys are the ones of the contract", () => {
  assert.equal(lib.PIN_KEY, "slate-herdr.worktree-pin");
  assert.equal(lib.WORKTREES_KEY, "slate-herdr.worktrees");
});

// ---- readPin ----

for (const roots of [[MAIN], [MAIN, LINKED], [MAIN, LINKED, THIRD]]) {
  test(`AC-WT-1 readPin: a valid pin of ${roots.length} root(s) is read as it was stored, for each path it can hold`, () => {
    for (const path of roots) {
      const pin = lib.readPin(pinTo(path, roots, [LIB]));
      assert.equal(pin?.path, path);
      assert.deepEqual(pin.roots, roots);
      assert.deepEqual(pin.not, [LIB]);
    }
  });
}

test("AC-WT-1 readPin: a `not` that is missing or not an array reads as []", () => {
  for (const not of [undefined, null, "x", 3, {}, true]) {
    const pin = lib.readPin({ path: LINKED, roots: [MAIN, LINKED], not });
    assert.equal(pin?.path, LINKED, JSON.stringify(not));
    assert.deepEqual(pin.not, [], JSON.stringify(not));
  }
  assert.deepEqual(lib.readPin({ path: LINKED, roots: [MAIN, LINKED] })?.not, []);
});

const BROKEN = [
  ["nothing stored", undefined], ["null", null], ["false", false], ["true", true], ["a number", 7], ["a text", LINKED], ["an empty text", ""],
  ["an array", [LINKED]], ["an empty object", {}],
  ["no path", { roots: [MAIN], not: [] }], ["a null path", { path: null, roots: [MAIN, null], not: [] }], ["an empty path", { path: "", roots: ["", MAIN], not: [] }],
  ["a number as path", { path: 1, roots: [1], not: [] }], ["a relative path", { path: "linked", roots: ["linked", MAIN], not: [] }],
  ["a path from home", { path: "~/linked", roots: ["~/linked", MAIN], not: [] }], ["an object as path", { path: {}, roots: [MAIN], not: [] }],
  ["no roots", { path: LINKED, not: [] }], ["null roots", { path: LINKED, roots: null, not: [] }], ["no root in roots", { path: LINKED, roots: [], not: [] }],
  ["a text as roots that holds the path", { path: LINKED, roots: `${MAIN} ${LINKED}`, not: [] }], ["an object as roots", { path: LINKED, roots: { 0: LINKED, length: 1 }, not: [] }],
  ["roots without the path", { path: LINKED, roots: [MAIN, THIRD], not: [] }], ["roots with a folder inside the path only", { path: LINKED, roots: [`${LINKED}/src`], not: [] }],
  ["a relative root", { path: LINKED, roots: [LINKED, "repo"], not: [] }], ["a null root", { path: LINKED, roots: [LINKED, null], not: [] }],
  ["a number as root", { path: LINKED, roots: [LINKED, 4], not: [] }],
];
for (const [what, raw] of BROKEN) {
  test(`AC-WT-1 a stored value that is broken (${what}) is no pin, and nothing moves`, () => {
    assert.equal(lib.readPin(raw), null);
    for (const cwd of [MAIN, LINKED, `${MAIN}/src`]) {
      const place = lib.placeOf(at(cwd), raw);
      assert.equal(place.cwd, cwd);
      assert.equal(place.pin, null);
    }
  });
}

// ---- placeOf ----

// [what, the pin, the focused folder, whether the pin applies]
const PLACES = [
  ["1 root, its own folder", pinTo(MAIN, [MAIN]), MAIN, true],
  ["1 root, a folder below it", pinTo(MAIN, [MAIN]), `${MAIN}/src/a`, true],
  ["1 root, a folder beside it", pinTo(MAIN, [MAIN]), "/w/else", false],
  ["2 roots, the other one", pinTo(LINKED, [MAIN, LINKED]), MAIN, true],
  ["2 roots, a folder of the other one", pinTo(LINKED, [MAIN, LINKED]), `${MAIN}/src`, true],
  ["2 roots, the picked one", pinTo(LINKED, [MAIN, LINKED]), LINKED, true],
  ["2 roots, a folder of the picked one", pinTo(LINKED, [MAIN, LINKED]), `${LINKED}/src`, true],
  ["3 roots, the third", pinTo(LINKED, [MAIN, LINKED, THIRD]), THIRD, true],
  ["3 roots, the first picked and a folder of the third", pinTo(MAIN, [MAIN, LINKED, THIRD]), `${THIRD}/src`, true],
  ["a folder whose name starts with a root's", pinTo(LINKED, [MAIN, LINKED]), `${MAIN}-old`, false],
  ["a folder below one whose name starts with a root's", pinTo(LINKED, [MAIN, LINKED]), `${MAIN}bc/src`, false],
  ["a folder whose name starts with the pick's", pinTo(LINKED, [MAIN, LINKED]), `${LINKED} 2`, false],
  ["the folder that holds the roots", pinTo(LINKED, [MAIN, LINKED]), "/w", false],
  ["the root of the disk", pinTo(LINKED, [MAIN, LINKED]), "/", false],
  ["another repo", pinTo(LINKED, [MAIN, LINKED]), "/other/repo", false],
  ["a nested worktree, from main", pinTo(NESTED, [MAIN, NESTED]), `${MAIN}/src`, true],
  ["main picked, from a nested worktree", pinTo(MAIN, [MAIN, NESTED]), `${NESTED}/src`, true],
  ["a repo inside main that is not of it", pinTo(LINKED, [MAIN, LINKED], [LIB]), LIB, false],
  ["a folder of a repo inside main that is not of it", pinTo(LINKED, [MAIN, LINKED], [LIB]), `${LIB}/src`, false],
  ["main picked, in a repo inside it that is not of it", pinTo(MAIN, [MAIN], [LIB]), `${LIB}/src`, false],
  ["a folder beside that repo, with its name as a start", pinTo(LINKED, [MAIN, LINKED], [LIB]), `${LIB}-two`, true],
  ["the folder above that repo", pinTo(LINKED, [MAIN, LINKED], [LIB]), `${MAIN}/vendor`, true],
  ["a worktree of this repo inside that repo", pinTo(LINKED, [MAIN, LINKED, `${LIB}/wt`], [LIB]), `${LIB}/wt/src`, true],
  ["that repo inside a nested worktree", pinTo(LINKED, [MAIN, LINKED, NESTED], [`${NESTED}/vendor/lib`]), `${NESTED}/vendor/lib/src`, false],
  ["a nested worktree beside a repo inside main", pinTo(LINKED, [MAIN, LINKED, NESTED], [LIB]), `${NESTED}/src`, true],
];
// The deepest folder wins, not the first or the last of the list.
const turned = ({ path, roots, not }) => pinTo(path, [...roots].reverse(), [...not].reverse());
for (const [what, pin, cwd, applies] of PLACES) {
  test(`AC-WT-1 placeOf: ${what}: the pin ${applies ? "applies" : "does not apply"}`, () => {
    for (const raw of [pin, turned(pin)]) {
      assert.deepEqual(lib.placeOf(at(cwd), raw), { cwd: applies ? pin.path : cwd, on: null, pin: applies ? pin.path : null });
    }
  });
}

test("AC-WT-1 placeOf: a `not` that cannot be read takes nothing from the pin", () => {
  assert.equal(lib.placeOf(at(`${MAIN}/src`), { path: LINKED, roots: [MAIN, LINKED], not: "x" }).cwd, LINKED);
});

test("AC-WT-1 placeOf: the same folder on another machine is not of this repo", () => {
  const pin = pinTo(LINKED, [MAIN, LINKED]);
  for (const cwd of [MAIN, `${MAIN}/src`, LINKED]) assert.deepEqual(lib.placeOf(at(cwd, "box"), pin), { cwd, on: "box", pin: null });
  // No machine at all is this one.
  assert.equal(lib.placeOf({ cwd: MAIN }, pin).cwd, LINKED);
  assert.equal(lib.placeOf({ cwd: MAIN, on: undefined }, pin).pin, LINKED);
});

test("AC-WT-1 placeOf: with no focused folder there is no pin", () => {
  for (const cwd of [null, undefined]) {
    const place = lib.placeOf(at(cwd), pinTo(LINKED, [MAIN, LINKED]));
    assert.equal(place.cwd, cwd);
    assert.equal(place.pin, null);
  }
});

test("AC-WT-1 placeOf: every other field of the place stays, and neither argument is changed", () => {
  const pin = Object.freeze({ path: LINKED, roots: Object.freeze([MAIN, LINKED]), not: Object.freeze([LIB]) });
  const where = Object.freeze({ cwd: `${MAIN}/src`, on: null, space: "s1", extra: 4 });
  assert.deepEqual(lib.placeOf(where, pin), { cwd: LINKED, on: null, space: "s1", extra: 4, pin: LINKED });
  assert.deepEqual(lib.placeOf(where, null), { cwd: `${MAIN}/src`, on: null, space: "s1", extra: 4, pin: null });
});

// ---- pinOf: the value a press stores ----

const listOf = (paths, { cwd = paths[0], also = [], not = [] } = {}) => ({
  cwd, root: paths[0], also, not, trees: paths.map((path) => ({ path, branch: "b", head: "0", locked: false, count: 0, add: 0, del: 0, ahead: 0, active: false })),
});

for (const paths of [[MAIN], [MAIN, LINKED], [MAIN, LINKED, THIRD]]) {
  test(`AC-WT-1 pinOf: a press on each of ${paths.length} worktree(s) gives a valid pin of that path, with every worktree as a root`, () => {
    for (const path of paths) {
      const pin = lib.pinOf(listOf(paths, { not: [LIB] }), path, `${MAIN}/src`);
      assert.equal(pin.path, path);
      assert.deepEqual(sorted(pin.roots), sorted(paths));
      assert.deepEqual(pin.not, [LIB]);
      // What is stored is text: it reads back the same, and each worktree of the repo goes to the pick.
      const stored = JSON.parse(JSON.stringify(pin));
      assert.equal(lib.readPin(stored)?.path, path);
      for (const root of paths) assert.equal(lib.placeOf(at(`${root}/src`), stored).cwd, path, root);
      assert.equal(lib.placeOf(at(`${LIB}/src`), stored).pin, null, "not the repo inside main");
    }
  });
}

test("AC-WT-1 pinOf: a press on a path that is no worktree of the list gives null", () => {
  for (const path of ["/w/else", `${MAIN}/src`, `${MAIN}-old`, "", null, undefined]) assert.equal(lib.pinOf(listOf([MAIN, LINKED]), path, MAIN), null, String(path));
  // A folder of the repo that is in no worktree is not one to pick.
  assert.equal(lib.pinOf(listOf([MAIN, LINKED], { also: ["/w/box"] }), "/w/box", MAIN), null);
});

test("AC-WT-1 pinOf: the folders of `also` are roots, so the container of a bare repo keeps the pick", () => {
  const pin = lib.pinOf(listOf(["/box/main", "/box/two"], { cwd: "/box", also: ["/box"] }), "/box/two", "/box");
  assert.deepEqual(sorted(pin.roots), ["/box", "/box/main", "/box/two"]);
  assert.equal(lib.placeOf(at("/box"), pin).cwd, "/box/two");
});

test("AC-WT-1 pinOf: a focused folder that no root holds (a link, a name that only starts the same) becomes a root; one that a root holds does not", () => {
  for (const cwd of ["/link/repo/src", `${MAIN}-old/src`]) {
    const pin = lib.pinOf(listOf([MAIN, LINKED], { cwd }), LINKED, cwd);
    assert.deepEqual(sorted(pin.roots), sorted([MAIN, LINKED, cwd]));
    assert.equal(lib.placeOf(at(cwd), pin).cwd, LINKED, "the press holds in the folder it was made in");
  }
  for (const cwd of [MAIN, `${MAIN}/src`, `${LINKED}/src`]) assert.deepEqual(sorted(lib.pinOf(listOf([MAIN, LINKED]), LINKED, cwd).roots), sorted([MAIN, LINKED]), cwd);
  assert.deepEqual(sorted(lib.pinOf(listOf([MAIN, LINKED], { also: ["/box"] }), LINKED, "/box/any").roots), sorted([MAIN, LINKED, "/box"]), "a folder of `also` holds it");
});

// ---- nextPlace: the place Files and Search keep ----

const TERMINAL = { space: "s1", pane: "p1", terminal: "t1" }, CLICK = { space: "s1", pane: null, terminal: null };
const place = (cwd, asked, space = "s1") => ({ key: JSON.stringify([cwd, null]), cwd, space, ...(asked === undefined ? {} : { asked }) });

const PICKS = [
  ["set", place(MAIN, null), place(LINKED, LINKED)], ["set, and none was known before", place(MAIN), place(LINKED, LINKED)],
  ["moved", place(LINKED, LINKED), place(THIRD, THIRD)], ["cleared", place(LINKED, LINKED), place(MAIN, null)], ["gone", place(LINKED, LINKED), place(MAIN)],
];
for (const [what, current, located] of PICKS) {
  testKit(`AC-WT-1 nextPlace: a pick that is ${what} moves the place, from a click in a module too`, () => {
    for (const focus of [TERMINAL, CLICK, null, undefined]) assert.equal(nextPlace(current, located, focus), located, JSON.stringify(focus));
  });
}

testKit("AC-WT-1 nextPlace: a pick of the worktree that is shown already is taken too, so the next click keeps it", () => {
  const current = place(MAIN, null), located = place(MAIN, MAIN);
  assert.equal(nextPlace(current, located, CLICK), located);
});

testKit("AC-WT-1 nextPlace: with the same pick, or none on both sides, the rules of today hold", () => {
  for (const [was, is] of [[LINKED, LINKED], [null, null], [undefined, null], [null, undefined], [undefined, undefined]]) {
    const current = place(LINKED, was), other = place("/other", is), same = place(LINKED, is), space = place("/other", is, "s2");
    assert.equal(nextPlace(current, other, CLICK), current, "a click in a module keeps the place");
    assert.equal(nextPlace(current, other, null), current);
    assert.equal(nextPlace(current, other, TERMINAL), other, "a terminal moves it");
    assert.equal(nextPlace(current, same, TERMINAL), current, "the same folder is no move");
    assert.equal(nextPlace(current, space, CLICK), space, "another space always moves it");
    assert.equal(nextPlace(null, other, CLICK), other, "the first place");
  }
});
