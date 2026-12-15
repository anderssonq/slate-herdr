// R26 live cx for Wave B4 (AC-B4-CHG-1..3, AC-B4-GIT-1..2): every click handler runs with a cx that dies when the call returns
// (tests/support/live-cx.js), on a real scratch repo. The closed-section states are stored records of the section model (ADR-0008):
//   collapsed = { collapsed: [id] }; maximized = { max: <the other id>, collapsed: [id], before: { sizes, collapsed: [] } }; hidden = { hidden: [id] }.
// Contract: a click that opens the section removes the id from collapsed and hidden, ends the maximize (max null, `before` sizes back),
// bumps the epoch (a new group id) and stores the record; clicks that must not open it write nothing. The Git commit click is the mod's
// `item(hash, cx)` method (the virtual list's on_item_click). Element ids as in tests/changes-b2.test.js and tests/git-b2.test.js.
import "./support/repo-kit.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { makeRepo } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";

const root = new URL("../", import.meta.url);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });

const layoutOf = (active) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active, children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});
const record = (over) => ({ v: 1, sizes: {}, collapsed: [], hidden: [], max: null, before: null, epoch: 2, ...over });

async function mount(modName, repoSetup, stored, ready) {
  errors.length = 0;
  const k = await b2kit();
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  repoSetup(repo);
  k.state.exec = (cmd, args, opts = {}) => new Promise((resolve) => {
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
  k.state.readTextFile = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  k.state.layout = layoutOf(modName);
  const key = `slate-herdr.sections.${modName}`;
  if (stored) k.state.shared[key] = structuredClone(stored);
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL(`mods/sh-${modName}/main.js`, root));
  const cx = k.cx();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const draw = () => during(cx, (c) => view.render(c));
  let tree = draw();
  for (let i = 0; i < 120; i++) {
    await sleep(40);
    tree = draw();
    if (ready(view, k, tree)) break;
  }
  await sleep(150);
  return { k, repo, view, cx, draw, key, rec: () => k.state.shared[key] };
}

const noStale = () => assert.deepEqual(errors.map((e) => String(e?.message ?? e)).filter((s) => /stale context/i.test(s)), [], "no stale-context error");
const ids = (k, node) => k.walk(node).map((n) => n.nodeId);
const call1 = (node, name) => node.calls.find(([n]) => n === name)?.[1] ?? null;
const byId = (k, tree, id) => k.walk(tree).find((n) => n.nodeId === id) ?? null;

// ---- Changes ----
const changesSetup = (repo) => { repo.put("a.txt", "one\ntwo\n"); repo.put("b.txt", "new\n"); };
const changesReady = (view, k, tree) => k.groups(tree).length > 0 && k.texts(tree).includes("a.txt") && !k.texts(tree).includes("Loading…") && view.selected;
const CHANGES_CLOSED = {
  collapsed: record({ sizes: { lists: 220 }, collapsed: ["diff"] }),
  maximized: record({ sizes: { lists: 400 }, collapsed: ["diff"], max: "lists", before: { sizes: { lists: 150 }, collapsed: [] } }),
  hidden: record({ sizes: { lists: 220 }, hidden: ["diff"] }),
};
const mountChanges = (stored) => mount("changes", changesSetup, stored, changesReady);
const otherRow = (m) => m.k.walk(m.draw()).find((n) => n.nodeId?.startsWith("change-") && n.nodeId !== `change-${m.view.selected.section}:${m.view.selected.path}`);

for (const [name, stored] of Object.entries(CHANGES_CLOSED)) {
  test(`AC-B4-CHG-1 R26 Diff ${name}: a click on a file row opens the Diff section, shows that file, and stores it`, async () => {
    const m = await mountChanges(stored);
    const before = m.k.panels(m.k.groups(m.draw())[0]).length;
    const row = otherRow(m);
    assert.ok(row, "another row is drawn");
    during(m.cx, (c) => row.onClick({}, c));
    await sleep(300);
    const tree = m.draw();
    const r = m.rec();
    assert.ok(!r.collapsed.includes("diff") && !r.hidden.includes("diff"), "diff is neither collapsed nor hidden in the stored record");
    assert.equal(r.max, null, "no maximize");
    assert.ok(r.epoch > stored.epoch, "a new epoch: the new group id applies the sizes");
    const [group] = m.k.groups(tree);
    assert.equal(group.arg, `changes-stack-${r.epoch}`);
    const panels = m.k.panels(group);
    assert.equal(panels.length, 2);
    assert.ok(ids(m.k, panels[1]).includes("diff-header"), "the diff body is drawn");
    assert.deepEqual(call1(panels[1], "size_range"), [84], "not a 28 px header-only panel");
    assert.ok(m.k.texts(byId(m.k, tree, "diff-header")).includes(m.view.selected.path), "it shows the clicked file");
    if (name === "maximized") assert.equal(r.sizes.lists, 150, "the sizes from before come back");
    assert.ok(before <= 2);
    noStale();
  });
}

test("AC-B4-CHG-1 R26 the same click twice does not collapse the section again", async () => {
  const m = await mountChanges(CHANGES_CLOSED.collapsed);
  const row = otherRow(m);
  during(m.cx, (c) => row.onClick({}, c));
  await sleep(200);
  const again = m.k.walk(m.draw()).find((n) => n.nodeId === row.nodeId);
  during(m.cx, (c) => again.onClick({}, c));
  assert.ok(!m.rec().collapsed.includes("diff"));
  noStale();
});

for (const [name, stored] of [["collapsed", CHANGES_CLOSED.collapsed], ["hidden", CHANGES_CLOSED.hidden]]) {
  test(`AC-B4-CHG-2 R26 Diff ${name}: Stage and Discard on a row leave the section closed and the record unchanged`, async () => {
    const m = await mountChanges(stored);
    const row = m.k.walk(m.draw()).find((n) => n.nodeId?.startsWith("change-"));
    during(m.cx, (c) => call1(row, "on_hover")[0](true, c));
    const tree = m.draw();
    const discard = m.k.walk(tree).find((n) => n.nodeId?.startsWith("discard-"));
    during(m.cx, (c) => discard.onClick({}, c));
    const pill = m.k.walk(m.draw()).find((n) => n.nodeId?.startsWith("pill-"));
    assert.ok(pill, "the Stage pill is drawn");
    during(m.cx, (c) => pill.onClick({}, c));
    await sleep(500);
    assert.deepEqual(m.rec(), stored, "the stored record is untouched");
    const panels = m.k.panels(m.k.groups(m.draw())[0]);
    assert.ok(!panels.some((p) => ids(m.k, p).includes("diff-header")), "the Diff body is still not drawn");
    noStale();
  });
}

test("AC-B4-CHG-3 R26 Diff open: a click on another file row changes no section size and writes no record", async () => {
  const m = await mountChanges(record({ sizes: { lists: 260 }, epoch: 0 }));
  const stored = JSON.stringify(m.rec());
  const [g0] = m.k.groups(m.draw());
  const sizes0 = JSON.stringify(m.k.panels(g0).map((p) => [call1(p, "size"), call1(p, "size_range")]));
  const row = otherRow(m);
  during(m.cx, (c) => row.onClick({}, c));
  await sleep(300);
  const [g1] = m.k.groups(m.draw());
  assert.equal(g1.arg, g0.arg, "same group id");
  assert.equal(JSON.stringify(m.k.panels(g1).map((p) => [call1(p, "size"), call1(p, "size_range")])), sizes0);
  assert.equal(JSON.stringify(m.rec()), stored);
  noStale();
});

test("AC-B4-CHG-3 R26 Diff open with an open stored record: a row click stores nothing new", async () => {
  const seed = record({ epoch: 0 });
  const m = await mountChanges(seed);
  const row = otherRow(m);
  during(m.cx, (c) => row.onClick({}, c));
  await sleep(300);
  assert.deepEqual(m.rec(), seed);
  noStale();
});

// ---- Git ----
const gitSetup = (repo) => { repo.put("a.txt", "one\ntwo\n"); repo.git("commit", "-q", "-am", "second commit"); };
const gitReady = (view, k, tree) => k.groups(tree).length > 0 && view.selected && byId(k, tree, "git-pill-fetch");
const GIT_CLOSED = {
  collapsed: record({ sizes: { history: 300 }, collapsed: ["detail"] }),
  maximized: record({ sizes: { history: 500 }, collapsed: ["detail"], max: "history", before: { sizes: { history: 180 }, collapsed: [] } }),
  hidden: record({ sizes: { history: 300 }, hidden: ["detail"] }),
};
const mountGit = (stored) => mount("git", gitSetup, stored, gitReady);

for (const [name, stored] of Object.entries(GIT_CLOSED)) {
  test(`AC-B4-GIT-1 R26 detail ${name}: a click on a commit row opens the detail section for that commit, and stores it`, async () => {
    const m = await mountGit(stored);
    const other = m.view.commits().find((c) => c.hash !== m.view.selected);
    assert.ok(other, "two commits");
    during(m.cx, (c) => m.view.item(other.hash, c));
    await sleep(300);
    const tree = m.draw();
    const r = m.rec();
    assert.equal(m.view.selected, other.hash, "that commit is selected");
    assert.ok(!r.collapsed.includes("detail") && !r.hidden.includes("detail"));
    assert.equal(r.max, null);
    assert.ok(r.epoch > stored.epoch);
    const [group] = m.k.groups(tree);
    assert.equal(group.arg, `git-stack-${r.epoch}`);
    const panels = m.k.panels(group);
    assert.equal(panels.length, 3); // history, detail and Refs (D4a)
    assert.ok(ids(m.k, panels[1]).includes("git-detail"), "the detail card is drawn");
    assert.deepEqual(call1(panels[1], "size_range"), [84]);
    if (name === "maximized") assert.equal(r.sizes.history, 180, "the sizes from before come back");
    noStale();
  });
}

test("AC-B4-GIT-1 R26 a click on the commit that is already selected also opens a closed detail section", async () => {
  const m = await mountGit(GIT_CLOSED.collapsed);
  during(m.cx, (c) => m.view.item(m.view.selected, c));
  await sleep(200);
  assert.ok(!m.rec().collapsed.includes("detail"));
  noStale();
});

for (const [name, stored] of [["collapsed", GIT_CLOSED.collapsed], ["hidden", GIT_CLOSED.hidden]]) {
  test(`AC-B4-GIT-2 R26 detail ${name}: Load more and the five action buttons leave it closed and the record unchanged`, async () => {
    const m = await mountGit(stored);
    during(m.cx, (c) => m.view.item("more", c));
    for (const action of ["fetch", "pull", "push", "branch", "stash"]) {
      during(m.cx, (c) => byId(m.k, m.draw(), `git-pill-${action}`).onClick?.({}, c));
      if (m.view.gate.card) during(m.cx, (c) => m.view.cancel(c));
    }
    await sleep(400);
    assert.deepEqual(m.rec(), stored, "the stored record is untouched");
    assert.ok(!m.k.panels(m.k.groups(m.draw())[0]).some((p) => ids(m.k, p).includes("git-detail")), "the detail card is still not drawn");
    noStale();
  });
}
