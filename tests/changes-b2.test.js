// B2-8 test author: Changes on the shared resizable stack and the shared Button (AC-B2-CHG-1..3, AC-B2-UI-2, ADR-0006, ADR-0008).
// Contracts the code must meet (the names are from plan B2.2 / B2.3 and the Wave B element ids that stay):
//   - key `slate-herdr.sections.changes`; spec ids `lists` (default 220) and `diff` (rest); no collapse and no hide are asserted here
//   - the stack is lib/ui.js sectionStack: one v_resizable "changes-stack-<epoch>", panel 1 holds #changes-lists, panel 2 #diff-header
//   - the commit area (#changes-commit) is a sibling of the stack, not inside it
//   - element ids are unchanged: commit-button, stage-all-button, diff-pill, pill-<section>:<path>, changes-refresh,
//     discard-<section>:<path>, changes-confirm-yes / -no, changes-retry
//   - Commit primary md (h 28, fill solid), Stage all secondary md (h 28, fill raised, no border), Stage / Unstage outline sm
//     (h 24, 1 px input border, no fill), Refresh and Discard ghost icon-only (square, h <= 28, no fill)
import "./support/repo-kit.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { makeRepo } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";

const root = new URL("../", import.meta.url);
const KEY = "slate-herdr.sections.changes";
// R90: the Diff starts collapsed with no record. These tests need it open on first draw, so they seed an open record.
const OPEN = { v: 1, sizes: {}, collapsed: [], hidden: [], max: null, before: null, epoch: 0 };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const layoutOf = (active) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active, children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

function repoWithChanges() {
  const repo = makeRepo({ files: { "a.txt": "one\n" }, commit: true });
  repo.put("a.txt", "one\ntwo\n");
  repo.put("b.txt", "new\n");
  return repo;
}

// Mounts sh-changes on a real scratch repo, with a cx that dies after each call. `stored` = the shared sections record.
async function mount(stored) {
  const k = await b2kit();
  const repo = repoWithChanges();
  k.state.exec = (cmd, args, opts = {}) => new Promise((resolve) => {
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
  k.state.readTextFile = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  k.state.layout = layoutOf("changes");
  if (stored !== undefined) k.state.shared[KEY] = stored;
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  const { default: Module } = await import(new URL("mods/sh-changes/main.js", root));
  const cx = k.cx();
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const draw = () => during(cx, (c) => view.render(c));
  let tree = draw();
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    await sleep(40);
    tree = draw();
    if (k.groups(tree).length && k.texts(tree).some((s) => s === "a.txt") && !k.texts(tree).includes("Loading…")) break;
  }
  await sleep(100);
  tree = draw();
  return { k, repo, view, cx, draw, tree: () => draw() };
}

const byId = (k, tree, id) => k.walk(tree).find((n) => n.nodeId === id) ?? null;
const call1 = (node, name) => node.calls.find(([n]) => n === name)?.[1] ?? null;
const callsNamed = (node, name) => node.calls.filter(([n]) => n === name).map(([, a]) => a);
const record = (m) => m.k.state.shared[KEY];

// ---- AC-B2-CHG-1: the list/diff split is the shared resizable stack ----

test("AC-B2-CHG-1 the lists and the diff are two panels of one v_resizable group, each with a minimum of 84 px", async () => {
  const m = await mount(OPEN);
  const groups = m.k.groups(m.tree());
  assert.equal(groups.length, 1, "exactly one resizable group");
  assert.equal(groups[0].arg, "changes-stack-0", "group id = <module>-stack-<epoch>");
  const panels = m.k.panels(groups[0]);
  assert.equal(panels.length, 2);
  for (const p of panels) assert.deepEqual(call1(p, "size_range"), [84], "size_range(84) at least: header plus 2 rows");
  assert.deepEqual(call1(panels[0], "size"), [220], "lists default 220");
  assert.equal(call1(panels[1], "size"), null, "the diff panel is the last open one: it takes the rest");
});

test("AC-B2-CHG-1 panel 1 holds the lists, panel 2 the diff, and the commit area is outside the stack", async () => {
  const m = await mount(OPEN);
  const tree = m.tree();
  const [group] = m.k.groups(tree);
  const [lists, diff] = m.k.panels(group);
  const ids = (n) => m.k.walk(n).map((x) => x.nodeId);
  assert.ok(ids(lists).includes("changes-lists"), "the lists are in panel 1");
  assert.ok(ids(diff).includes("diff-header"), "the diff is in panel 2");
  assert.ok(!ids(group).includes("changes-commit"), "the commit area is not a panel");
  assert.ok(ids(tree).includes("changes-commit"), "the commit area is still drawn");
  assert.ok(ids(group).some((id) => id === "lists") && ids(group).some((id) => id === "diff"), "each panel has its section header (id = section id)");
});

test("AC-B2-CHG-1 render writes nothing: the record appears only at the end of a gesture", async () => {
  const m = await mount();
  m.tree(); m.tree();
  assert.equal(record(m), undefined);
});

test("AC-B2-CHG-1 the end of a drag stores both sizes under the module key; the epoch stays (a drag never changes the group id)", async () => {
  const m = await mount(OPEN);
  const [group] = m.k.groups(m.tree());
  during(m.cx, (c) => m.k.dragEnd(group, [300, 400], c));
  assert.equal(record(m).v, 1);
  assert.equal(record(m).sizes.lists, 300);
  assert.equal(record(m).epoch ?? 0, 0);
  const [next] = m.k.groups(m.tree());
  assert.equal(next.arg, "changes-stack-0");
  assert.deepEqual(call1(m.k.panels(next)[0], "size"), [300], "the next render passes the stored size as the initial size");
});

test("AC-B2-CHG-1 the stack clamps: a drag under 84 px is stored as 84, and a damaged array changes nothing", async () => {
  const m = await mount();
  const [group] = m.k.groups(m.tree());
  during(m.cx, (c) => m.k.dragEnd(group, [30, 600], c));
  assert.equal(record(m).sizes.lists, 84);
  const before = JSON.stringify(record(m));
  for (const bad of [[100], [100, 200, 300], [NaN, 200], ["a", "b"], null]) during(m.cx, (c) => m.k.dragEnd(group, bad, c));
  assert.equal(JSON.stringify(record(m)), before, "wrong length or non-finite input is ignored");
});

test("AC-B2-CHG-1 sizes persist across hide/show and restart: a new instance reads the record (store first, then the epoch group id)", async () => {
  const first = await mount(OPEN);
  const [g1] = first.k.groups(first.tree());
  during(first.cx, (c) => first.k.dragEnd(g1, [310, 400], c));
  const saved = structuredClone(record(first));
  // "Hide and show" and "restart" both build a new view over the same shared store.
  const again = await mount(saved);
  const [g2] = again.k.groups(again.tree());
  assert.equal(g2.arg, "changes-stack-0");
  assert.deepEqual(call1(again.k.panels(g2)[0], "size"), [310]);
});

test("AC-B2-CHG-1 a record with epoch 3 names the group changes-stack-3 and its sizes apply as initial sizes", async () => {
  const m = await mount({ v: 1, sizes: { lists: 333 }, collapsed: [], hidden: [], max: null, before: null, epoch: 3 });
  const [group] = m.k.groups(m.tree());
  assert.equal(group.arg, "changes-stack-3");
  assert.deepEqual(call1(m.k.panels(group)[0], "size"), [333]);
});

test("AC-B2-CHG-1 a damaged record gives the defaults and does not throw", async () => {
  for (const bad of ["x", 7, { v: 2 }, { v: 1, sizes: { lists: -5, diff: "a" }, epoch: -1 }]) {
    const m = await mount(bad);
    const [group] = m.k.groups(m.tree());
    assert.equal(group.arg, "changes-stack-0");
    // R90: the defaults start with the Diff collapsed, so the lists are the only open panel and take the rest.
    const [lists, diff] = m.k.panels(group);
    assert.equal(call1(lists, "size"), null);
    assert.deepEqual(call1(diff, "size_range"), [28, 28]);
  }
});

// ---- AC-B2-CHG-2: the buttons are the shared Button with params ----

test("AC-B2-CHG-2 Commit is primary md: 28 px, round, solid fill, solid_foreground ink, no border", async () => {
  const m = await mount();
  const b = byId(m.k, m.tree(), "commit-button");
  assert.ok(b, "commit-button is drawn");
  assert.deepEqual(call1(b, "h"), [28]);
  assert.ok(b.calls.some(([n]) => n === "rounded_full"));
  assert.deepEqual(call1(b, "bg"), ["c:solid"]);
  assert.deepEqual(call1(b, "text_color"), ["c:solid_foreground"]);
  assert.equal(call1(b, "border"), null);
  assert.deepEqual(call1(b, "text_size"), [13], "md text is 13");
});

test("AC-B2-CHG-2 Stage all is secondary md: 28 px, raised fill, foreground ink, no border, enabled with a not staged file", async () => {
  const m = await mount();
  const b = byId(m.k, m.tree(), "stage-all-button");
  assert.ok(b);
  assert.deepEqual(call1(b, "h"), [28]);
  assert.deepEqual(call1(b, "bg"), ["c:raised"]);
  assert.deepEqual(call1(b, "text_color"), ["c:foreground"]);
  assert.equal(call1(b, "border"), null);
  assert.ok(b.onClick, "a press handler");
});

test("AC-B2-CHG-2 Commit with no message is disabled through Button: 70 % opacity, the reason in the tooltip, no action", async () => {
  const m = await mount();
  const b = byId(m.k, m.tree(), "commit-button");
  assert.deepEqual(call1(b, "opacity"), [0.7]);
  assert.match(String(call1(b, "tooltip")?.[0]), /\S/, "a reason in words");
  const reason = String(call1(b, "tooltip")[0]);
  assert.ok(m.k.texts(m.tree()).some((s) => reason.includes(s) || s.includes(reason.split(": ").pop())), "the same reason is also written under the buttons (AC-CHG unchanged)");
  const gate = m.view.gate;
  during(m.cx, (c) => b.onClick({}, c));
  assert.equal(gate.card, null, "a disabled Commit opens no card");
});

test("AC-B2-CHG-2 Stage in the diff header is outline sm: 24 px, 1 px input border, no fill", async () => {
  const m = await mount(OPEN);
  const b = byId(m.k, m.tree(), "diff-pill");
  assert.ok(b, "diff-pill is drawn");
  assert.deepEqual(call1(b, "h"), [24]);
  assert.deepEqual(call1(b, "border_color"), ["c:input"]);
  assert.equal(call1(b, "bg"), null);
  assert.ok(b.calls.some(([n]) => n === "rounded_full"));
});

test("AC-B2-CHG-2 the Stage pill of a hovered row is the same outline sm Button as the diff pill", async () => {
  const m = await mount(OPEN);
  const row = m.k.walk(m.tree()).find((n) => n.nodeId?.startsWith("change-"));
  const [onHover] = call1(row, "on_hover") ?? [];
  assert.ok(onHover, "the row reports hover");
  during(m.cx, (c) => onHover(true, c));
  const tree = m.tree();
  const pill = m.k.walk(tree).find((n) => n.nodeId?.startsWith("pill-"));
  assert.ok(pill, "the hovered row shows its pill");
  assert.deepEqual(call1(pill, "h"), [24]);
  assert.deepEqual(call1(pill, "border_color"), ["c:input"]);
  assert.equal(call1(pill, "bg"), null);
  const diffPill = byId(m.k, tree, "diff-pill");
  assert.deepEqual(callsNamed(pill, "px"), callsNamed(diffPill, "px"), "same padding as the other Stage button");
  assert.deepEqual(callsNamed(pill, "text_size"), callsNamed(diffPill, "text_size"), "same text size");
});

test("AC-B2-CHG-2 Refresh and Discard are ghost icon-only: square, 28 px at most, no fill, muted ink, hover fill", async () => {
  const m = await mount();
  const refresh = byId(m.k, m.tree(), "changes-refresh");
  assert.ok(refresh);
  const row = m.k.walk(m.tree()).find((n) => n.nodeId?.startsWith("change-"));
  during(m.cx, (c) => call1(row, "on_hover")[0](true, c));
  const discard = m.k.walk(m.tree()).find((n) => n.nodeId?.startsWith("discard-"));
  assert.ok(discard, "the hovered row shows Discard");
  for (const b of [refresh, discard]) {
    const [h] = call1(b, "h"), [w] = call1(b, "w");
    assert.ok(h <= 28 && w === h, `square and at most 28 (got ${w} x ${h})`);
    assert.equal(call1(b, "bg"), null);
    assert.deepEqual(call1(b, "text_color"), ["c:muted"]);
    assert.ok(b.calls.some(([n]) => n === "hover"), "hover fill");
    assert.ok(b.calls.some(([n]) => n === "rounded_full"));
  }
});

test("AC-B2-CHG-2 a button press runs the same behavior as before: Stage all asks first (AC-CHG-6 unchanged)", async () => {
  const m = await mount();
  during(m.cx, (c) => byId(m.k, m.tree(), "stage-all-button").onClick({}, c));
  assert.ok(m.view.gate.card, "the confirm card is open");
  const tree = m.tree();
  const yes = byId(m.k, tree, "changes-confirm-yes"), no = byId(m.k, tree, "changes-confirm-no");
  assert.ok(yes && no, "the card's buttons keep their ids");
  for (const b of [yes, no]) assert.deepEqual(call1(b, "h"), [24], "card buttons are sm");
  assert.deepEqual(call1(yes, "bg"), ["c:solid"], "Yes is primary");
  assert.deepEqual(call1(no, "border_color"), ["c:input"], "Cancel is outline");
});

// ---- AC-B2-CHG-3: the 280 px width ----

test("AC-B2-CHG-3 at 280 px nothing asks for more width and the buttons wrap instead of overlapping", async () => {
  const m = await mount();
  const tree = m.tree();
  for (const n of m.k.walk(tree)) {
    for (const name of ["w", "min_w"]) for (const [px] of callsNamed(n, name)) assert.ok(!(typeof px === "number" && px > 280), `${n.nodeId ?? n.kind}.${name}(${px})`);
  }
  const commit = byId(m.k, tree, "changes-commit");
  const row = m.k.walk(commit).find((n) => n.kids.includes(byId(m.k, tree, "commit-button")));
  assert.ok(row, "Commit and Stage all share one row");
  assert.ok(row.kids.includes(byId(m.k, tree, "stage-all-button")));
  assert.ok(row.calls.some(([n]) => n === "flex_wrap"), "the row wraps");
  assert.ok(commit.calls.some(([n]) => n === "flex_none"), "the commit area keeps its height");
  const [group] = m.k.groups(tree);
  assert.ok(group.calls.some(([n]) => n === "flex_1") && call1(group, "min_h")?.[0] === 0, "the stack takes the rest and can shrink");
});

// ---- AC-B2-UI-2 / AC-B2-CHG-2: source check, no button of its own in the Changes mod ----

const CHANGES_FILES = ["main.js", "changes-commit-view.js", "changes-list-view.js", "changes-diff-view.js"];
const read = (file) => readFileSync(new URL(`mods/sh-changes/${file}`, root), "utf8");
const codeLines = (src) => src.split("\n").filter((l) => !/^\s*\/\//.test(l));

test("AC-B2-UI-2 the Changes views import Button from ./ui.js and use it", () => {
  for (const file of ["changes-commit-view.js", "changes-list-view.js", "changes-diff-view.js"]) {
    const src = read(file);
    assert.match(src, /import\s*\{[^}]*\bButton\b[^}]*\}\s*from\s*"\.\/ui\.js"/, `${file} imports Button`);
    assert.match(src, /\bButton\(/, `${file} calls Button`);
  }
  assert.match(read("main.js"), /\bButton\(|\bsectionStack\(/, "main.js uses the shared pieces");
});

test("AC-B2-UI-2 no own pill or button in the Changes mod: no rounded_full or clickable taller than 28 outside ui.js (lint L16)", () => {
  for (const file of CHANGES_FILES) {
    for (const line of codeLines(read(file))) {
      const clickable = /\.id\(|\.on_click\(/.test(line);
      assert.ok(!(clickable && /\.rounded_full\(\)/.test(line)), `${file}: a round control of its own: ${line.trim()}`);
      const h = /\.h\((\d+(?:\.\d+)?)\)/.exec(line);
      assert.ok(!(clickable && h && Number(h[1]) > 28), `${file}: a clickable ${h?.[1]} px high: ${line.trim()}`);
    }
    assert.doesNotMatch(read(file), /\b(largeButton|smallButton|stagePill|discardButton)\b|\bh\(43\)/, `${file}: the old builders are gone`);
  }
});

test("AC-B2-UI-2 the Changes mod no longer uses the superseded pill and iconButton builders", () => {
  for (const file of CHANGES_FILES) {
    assert.doesNotMatch(read(file), /import\s*\{[^}]*\b(pill|iconButton)\b[^}]*\}\s*from\s*"\.\/ui\.js"/, file);
  }
});

test("AC-B2-CHG-1 main.js keeps no fixed scroll box for the lists (the LISTS_MAX of 260 px is replaced by the stack)", () => {
  assert.doesNotMatch(read("main.js"), /LISTS_MAX|changes-lists-scroll/);
  assert.match(read("main.js"), /sectionStack\(/);
  assert.match(read("main.js"), /sectionsKey\(|slate-herdr\.sections\./);
});
