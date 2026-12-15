// D2a, the Changes view, driven through mods/sh-changes/main.js on a real scratch repo with a cx that dies after each call (R26).
// Covers AC-D2-WIDE-1..3, DIFF-1, DIFF-3, DIFF-6 (live part), VIEW-1..3, KEYS-1 and the missing theme keys of DIFF-5.
// Written from the spec before the code; red until it is built.
//
// ELEMENT IDS (the contract; the old ones stay: changes-lists, changes-commit, diff-header, diff-scroll, change-<section>:<path>, pill-/discard-<key>,
// commit-button, stage-all-button, changes-confirm, changes-refresh). New, defined here and nowhere else:
//   changes-wide  the root of the wide layout (the column of the lists and the commit area, and the diff, side by side)
//   diff-files    the "Files" toggle in the diff header: wide layout only
//   diff-mode     the Split / Unified toggle in the diff header (tooltip says "Split needs a wider panel" while the diff is too narrow)
//   diff-wrap     the Wrap toggle in the diff header
//   diff-viewed   the Viewed toggle in the diff header
// OTHER ASSUMPTIONS (tell me if the code reads the spec differently):
//   - the width comes from `on_size_change` of the module root: every element that has one gets the same { width, height }; the diff width is
//     the module width, less LIST_W (260) while the file column is shown in the wide layout.
//   - the rows of the diff are a `v_virtual_list` inside `diff-scroll` (R118: only the visible rows are built in Herdr; the stub here builds all),
//     each text a leaf element (so the joined text of a row reads in order).
//   - the lists column has a 260 px width as `w(260)`; the commit area is below the lists inside that column.
//   - a click on a file row or in the diff gives the keyboard (`cx.focus_handle()` made in init: `focus()` on a click, `is_focused()` on a key);
//     the keys are an `on_key_down` handler of the card, event.keystroke = "j", "k", "up", "down", "s", "w", "v".
//   - the Viewed check is an svg whose path has "check" in it (or a "✓" text); the progress is the text "N of M viewed" with M = rows of both lists.
//   - the stored values: shared("slate-herdr.changes.diff") = { v: 1, mode, wrap, files }; shared("slate-herdr.changes.viewed") as changes-viewed.js says.
import "./support/repo-kit.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { makeRepo } from "./support/repo-kit.js";
import { b2kit } from "./support/b2-kit.js";
import { during } from "./support/live-cx.js";

const ID = { wide: "changes-wide", files: "diff-files", mode: "diff-mode", wrap: "diff-wrap", viewed: "diff-viewed" };
const DIFF_KEY = "slate-herdr.changes.diff", VIEWED_KEY = "slate-herdr.changes.viewed", SECTIONS = "slate-herdr.sections.changes";
const root = new URL("../", import.meta.url);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const errors = [];
process.on("unhandledRejection", (e) => { errors.push(e); });

const OPEN = { v: 1, sizes: { lists: 220 }, collapsed: [], hidden: [], max: null, before: null, epoch: 0 };
const PREFS = (over = {}) => ({ v: 1, mode: "split", wrap: true, files: true, ...over });

// ---- the harness ----

const themeState = { missing: new Set() };
let patched = false;
// Before the first import of a mod: the theme answers "c:<key>" except the keys a test takes away, and `image` is recorded.
function patchStubs(k) {
  if (patched) return;
  patched = true;
  const g = globalThis.__herdsidianStubs;
  g.herdr.theme = () => new Proxy({}, { get: (_t, key) => (key === "then" || themeState.missing.has(key) ? undefined : `c:${String(key)}`) });
  g["gpui-kit"].image = (arg) => k.el("image", arg);
  g["gpui-base"].v_virtual_list = (id, count, _size, _key, rows) => k.el("virtual", id).children(rows({ start: 0, end: count }));
}

const layoutOf = (full) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", hidden: full, children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [
      { id: "side-body", type: "stack", active: "changes", children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) }] },
    { id: "rail", type: "block" },
  ],
});

const STD = {
  files: { "a.txt": "ctx1\nold1\nctx2\n" },
  edit(repo) { repo.put("a.txt", "ctx1\nnew1\nctx2\n"); repo.put("b.txt", "bee\n"); repo.put("c.txt", "sea\n"); },
};

// A fake focus handle: focus() takes the focus from the others, is_focused() answers.
function handleGroup() {
  const group = [];
  const make = () => {
    const h = { focused: false, focus() { for (const o of group) o.focused = false; h.focused = true; }, blur() { h.focused = false; }, is_focused: () => h.focused };
    group.push(h);
    return h;
  };
  return { make, group };
}

// Mounts sh-changes. `setup` = { files, edit(repo) }; `sections`, `diff`, `viewed` seed the shared records; `full` = the layout has `work` hidden.
async function mount({ setup = STD, sections, diff, viewed, full = false, first = "a.txt" } = {}) {
  errors.length = 0;
  const k = await b2kit();
  patchStubs(k);
  themeState.missing = new Set();
  const repo = makeRepo({ files: setup.files, commit: true });
  setup.edit?.(repo);
  const m = { k, repo, log: [], hook: null, writes: [], full };
  const real = (cmd, args, opts = {}) => new Promise((resolve) => {
    execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    });
  });
  m.exec = (cmd, args, opts) => {
    m.log.push([cmd, args]);
    const hooked = m.hook?.(cmd, args);
    return hooked === undefined ? real(cmd, args, opts) : Promise.resolve(hooked);
  };
  k.state.exec = m.exec;
  k.state.readTextFile = async (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } };
  k.state.layout = layoutOf(full);
  k.state.shared = new Proxy({}, { set(target, key, value) { m.writes.push(key); target[key] = structuredClone(value); return true; } });
  for (const [key, value] of [[SECTIONS, sections], [DIFF_KEY, diff], [VIEWED_KEY, viewed]]) if (value !== undefined) k.state.shared[key] = value;
  m.writes.length = 0;
  k.world.spaces = [{ id: "s1", active: true, folder: repo.dir }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: repo.dir };
  m.first = first;
  Object.assign(m, await openView(m));
  await m.until((t) => k.groups(t).length + k.walk(t).filter((n) => n.nodeId === ID.wide).length > 0 && !k.texts(t).includes("Loading…") && k.texts(t).includes(first) && m.view.body);
  m.size(m.width ?? (full ? 954 : 340));
  return m;
}

// A view of the module on the world of `m` (a second view = a restart of Herdr with the same shared records).
async function openView(m) {
  const { k } = m;
  const { default: Module } = await import(new URL("mods/sh-changes/main.js", root));
  const handles = handleGroup();
  const cx = k.cx();
  cx.focus_handle = () => handles.make();
  cx.spawn = (task) => Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); });
  const view = new Module();
  during(cx, (c) => view.init({}, c));
  const state = { view, cx, handles, tree: null };
  const draw = () => (state.tree = during(cx, (c) => view.render(c)));
  draw();
  const until = async (done, ms = 5000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const t = draw();
      if (done(t)) return true;
      if (Date.now() > deadline) return false;
      await sleep(40);
    }
  };
  // Fires on_size_change on every element that has one, with this width, and draws again.
  const size = (width, height = 900) => {
    m.width = width;
    for (const fn of k.walk(draw()).flatMap((n) => k.callsOf(n, "on_size_change").map((a) => a[0]))) during(cx, (c) => fn({ width, height }, c));
    return draw();
  };
  return { view, cx, draw, until, size, handles, tree: () => state.tree };
}

// A restart of Herdr: a new view on the same world and records, drawn once its lists are there, then told its width.
async function restart(m, width) {
  const view = await openView(m);
  assert.ok(await view.until((t) => !m.k.texts(t).includes("Loading…") && m.k.texts(t).includes(m.first)), "the restarted view shows its lists");
  view.size(width);
  return view;
}

const ids = (k, node) => k.walk(node).map((n) => n.nodeId).filter(Boolean);
const byId = (k, tree, id) => k.walk(tree).find((n) => n.nodeId === id) ?? null;
const need = (k, tree, id) => { const n = byId(k, tree, id); assert.ok(n, `"${id}" is drawn; ids: ${JSON.stringify(ids(k, tree))}`); return n; };
const call1 = (node, name) => node.calls.filter(([n]) => n === name).at(-1)?.[1] ?? null;
const textOf = (k, node) => k.texts(node).join("");

function pathTo(rootNode, target) {
  const visit = (n, trail) => {
    const next = [...trail, n];
    if (n === target) return next;
    for (const c of n.kids ?? []) if (c && typeof c === "object" && "kids" in c) { const hit = visit(c, next); if (hit) return hit; }
    return null;
  };
  return visit(rootNode, []);
}
// The press handler of the node or, failing that, of the nearest ancestor that has one (a click in a row or in the diff).
function pressAt(m, id, { own = false } = {}) {
  const tree = m.draw();
  const node = need(m.k, tree, id);
  const trail = own ? [node] : pathTo(tree, node).reverse();
  const hit = trail.find((n) => m.k.handlerOf(n));
  assert.ok(hit, `a press handler on "${id}"${own ? "" : " or above it"}`);
  during(m.cx, (c) => m.k.handlerOf(hit)({ click_count: 1 }, c));
  return m.draw();
}
const click = (m, id) => pressAt(m, id, { own: true });
// A key to the card: the first element of the tree that has an on_key_down handler.
function key(m, keystroke) {
  const tree = m.draw();
  const holder = m.k.walk(tree).find((n) => m.k.callsOf(n, "on_key_down").length > 0);
  assert.ok(holder, "an element with on_key_down is drawn");
  const [fn] = call1(holder, "on_key_down");
  during(m.cx, (c) => fn({ keystroke, key: keystroke }, c));
  return m.draw();
}
const picked = (m) => (m.view.selected ? `${m.view.selected.section}:${m.view.selected.path}` : null);
const rowNode = (m, k) => byId(m.k, m.draw(), `change-${k}`);
const rowKeys = (m) => m.k.walk(m.draw()).map((n) => n.nodeId).filter((id) => id?.startsWith("change-"));
const stored = (m, name) => structuredClone(m.k.state.shared[name]);
const sectionWrites = (m) => m.writes.filter((w) => w === SECTIONS).length;
const rootOf = (m) => m.view.read.root;
const marks = (m) => {
  const raw = m.k.state.shared[VIEWED_KEY];
  return raw?.repos?.[rootOf(m)] ?? {};
};
const blob = (repo, path) => repo.git("hash-object", "--no-filters", "--", path).trim();
const scrollTexts = (m) => { const s = byId(m.k, m.draw(), "diff-scroll"); return s ? m.k.texts(s) : null; };
const count = (list, text) => list.filter((t) => t === text).length;
// "split" when a context line is drawn on both sides, "unified" when once (the fixture has the context line "ctx1").
const shown = (m) => { const t = scrollTexts(m); assert.ok(t, "the diff body is drawn"); const n = count(t, "ctx1"); assert.ok(n === 1 || n === 2, `ctx1 drawn ${n} times`); return n === 2 ? "split" : "unified"; };
const tips = (m, id) => m.k.callsOf(need(m.k, m.draw(), id), "tooltip").map((a) => String(a[0]));
const noStale = () => {
  assert.deepEqual(errors.map((e) => String(e?.message ?? e)).filter((s) => /stale context/i.test(s)), [], "no stale-context error");
  assert.deepEqual(errors.map((e) => String(e?.message ?? e)), [], "no error in a started task");
};
const diffReady = (m) => m.until((t) => byId(m.k, t, "diff-scroll"));

// ================= WIDE =================

test("AC-D2-WIDE-1 expanded and 700 px wide: a 260 px column with the lists and, below them, the commit area; the diff beside it", async () => {
  const m = await mount({ full: true });
  const tree = m.draw();
  const wide = need(m.k, tree, ID.wide);
  const inside = ids(m.k, wide);
  for (const id of ["changes-lists", "changes-commit", "diff-header", "diff-scroll"]) assert.ok(inside.includes(id), `${id} is inside changes-wide`);
  const lists = need(m.k, tree, "changes-lists"), commit = need(m.k, tree, "changes-commit"), header = need(m.k, tree, "diff-header");
  // The column: the smallest element that holds the lists and the commit area; it has the diff on neither side.
  const column = m.k.walk(wide).filter((n) => m.k.walk(n).includes(lists) && m.k.walk(n).includes(commit)).at(-1);
  assert.ok(column && column !== wide, "the lists and the commit area share a column that is not the whole layout");
  assert.ok(!m.k.walk(column).includes(header), "the diff is not in the column");
  assert.ok(m.k.callsOf(column, "w").some((a) => a[0] === 260), `the column is 260 px wide: ${JSON.stringify(m.k.callsOf(column, "w"))}`);
  const order = m.k.walk(wide);
  assert.ok(order.indexOf(lists) < order.indexOf(commit), "the commit area is below the lists");
  assert.ok(order.indexOf(commit) < order.indexOf(header), "the column is at the left of the diff");
  assert.ok(m.k.callsOf(lists, "overflow_y_scrollbar").length > 0, "the lists scroll on their own");
  for (const id of [ID.files, ID.viewed]) assert.ok(ids(m.k, header).includes(id), `${id} is in the diff header`);
  for (const id of [ID.mode, ID.wrap]) assert.ok(inside.includes(id), `${id} is drawn in the wide layout`);
  noStale();
});

test("AC-D2-WIDE-1 the border is 700 px: 699.9 and not expanded stay the stack, with the same ids, panel sizes and sections record", async () => {
  const m = await mount({ sections: OPEN });
  const stackOf = () => { const t = m.draw(); return { ids: ids(m.k, t), sizes: m.k.groups(t).map((g) => m.k.panels(g).map((p) => [call1(p, "size"), call1(p, "size_range")])) }; };
  const baseline = stackOf();
  assert.ok(baseline.ids.includes("changes-lists") && baseline.ids.includes("diff-header") && baseline.ids.includes("changes-commit"), "control: the stack is drawn");
  assert.equal(baseline.sizes.length, 1);
  for (const [width, full] of [[340, false], [954, false], [1400, false], [699.9, true], [320, true]]) {
    m.k.state.layout = layoutOf(full);
    m.size(width);
    assert.equal(byId(m.k, m.draw(), ID.wide), null, `${width} px, expanded ${full}: no wide layout`);
    assert.deepEqual(stackOf(), baseline, `${width} px, expanded ${full}: the same stack`);
    assert.equal(byId(m.k, m.draw(), ID.files), null, "the Files toggle is for the wide layout only");
    for (const id of [ID.mode, ID.wrap, ID.viewed]) assert.ok(byId(m.k, m.draw(), id), `${id} is in the stack too`);
  }
  m.k.state.layout = layoutOf(true);
  m.size(700);
  assert.ok(byId(m.k, m.draw(), ID.wide), "control: expanded at 700 px is wide");
  assert.equal(m.writes.filter((w) => w === SECTIONS).length, 0, "no change of layout wrote the sections record");
  assert.deepEqual(stored(m, SECTIONS), OPEN);
  noStale();
});

test("AC-D2-WIDE-1 until a width is known the layout is the stack (a first frame never flashes the wide one)", async () => {
  const m = await mount({ full: true });
  m.width = undefined;
  const fresh = await openView(m);
  assert.ok(await fresh.until((t) => !m.k.texts(t).includes("Loading…") && m.k.texts(t).includes("a.txt")), "the lists are drawn");
  assert.equal(byId(m.k, fresh.tree(), ID.wide), null, "no size reported yet: the stack");
  assert.ok(byId(m.k, fresh.tree(), "changes-lists") && byId(m.k, fresh.tree(), "changes-commit"), "and it is a layout with the lists");
  fresh.size(954);
  assert.ok(byId(m.k, fresh.tree(), ID.wide), "control: after the size it is wide");
});

test("AC-D2-WIDE-2 the Files toggle hides the column and the commit area and shows them again, and the choice is kept", async () => {
  const m = await mount({ full: true });
  const lists = () => byId(m.k, m.draw(), "changes-lists"), commit = () => byId(m.k, m.draw(), "changes-commit");
  assert.ok(lists() && commit(), "control: the column is drawn");
  assert.equal(m.k.state.shared[DIFF_KEY]?.files ?? true, true);
  click(m, ID.files);
  assert.equal(lists(), null, "the lists are hidden");
  assert.equal(commit(), null, "and the commit area with them");
  assert.ok(byId(m.k, m.draw(), "diff-header") && byId(m.k, m.draw(), "diff-scroll"), "the diff stays, with its header and the toggle");
  assert.ok(byId(m.k, m.draw(), ID.files), "the toggle stays to bring the column back");
  assert.deepEqual(stored(m, DIFF_KEY), PREFS({ files: false }), "kept in the shared record");
  const again = await restart(m, 954);
  assert.ok(await again.until((t) => byId(m.k, t, "diff-header")), "the restarted view is wide");
  assert.equal(byId(m.k, again.tree(), "changes-lists"), null, "a restart keeps it hidden");
  click(m, ID.files);
  assert.ok(lists() && commit(), "pressed again, both are back");
  assert.deepEqual(stored(m, DIFF_KEY), PREFS({ files: true }));
  noStale();
});

test("AC-D2-WIDE-2 a stored `files: false` starts hidden, and the stack is not affected by it", async () => {
  const m = await mount({ full: true, diff: PREFS({ files: false }), sections: OPEN });
  assert.equal(byId(m.k, m.draw(), "changes-lists"), null);
  m.k.state.layout = layoutOf(false);
  m.size(340);
  assert.ok(byId(m.k, m.draw(), "changes-lists") && byId(m.k, m.draw(), "changes-commit"), "in the stack the lists and the commit area are always there");
  noStale();
});

test("AC-D2-WIDE-2 in the wide layout the hover actions, the selection and the icons work as in the stack", async () => {
  const m = await mount({ full: true });
  assert.ok(byId(m.k, m.draw(), ID.wide), "control: this is the wide layout");
  assert.ok(await m.until(() => rowKeys(m).length >= 3));
  const b = "not-staged:b.txt";
  assert.equal(byId(m.k, m.draw(), `pill-${b}`), null, "control: no pill before the hover");
  during(m.cx, (c) => call1(rowNode(m, b), "on_hover")[0](true, c));
  m.draw();
  assert.ok(byId(m.k, m.tree(), `pill-${b}`) && byId(m.k, m.tree(), `discard-${b}`), "the Stage pill and Discard show on hover");
  during(m.cx, (c) => call1(rowNode(m, b), "on_hover")[0](false, c));
  assert.equal(byId(m.k, m.draw(), `pill-${b}`), null, "and go when the pointer leaves");
  assert.equal(m.k.has(rowNode(m, b), "bg", "c:raised"), false, "control: b is not selected");
  assert.equal(picked(m), "not-staged:a.txt");
  pressAt(m, `change-${b}`);
  assert.ok(await m.until(() => picked(m) === b), `b.txt is selected, now ${picked(m)}`);
  assert.equal(m.k.has(rowNode(m, b), "bg", "c:raised"), true, "the selected row has the raised fill");
  assert.ok(await m.until((t) => textOf(m.k, byId(m.k, t, "diff-header")).includes("b.txt")), "the diff header shows it");
  const icons = m.k.walk(need(m.k, m.draw(), "changes-lists")).filter((n) => n.kind === "image").map((n) => String(n.arg));
  assert.ok(icons.length >= 3, `an icon on each row: ${icons.length}`);
  for (const path of icons) assert.match(path, /^mods\/sh-files\/icons\/[\w.-]+\.svg$/);
  noStale();
});

test("AC-D2-WIDE-2 the cap of the lists is the same in the wide layout as in the stack", async () => {
  const many = { files: { "a.txt": "x\n" }, edit(repo) { for (let i = 0; i < 520; i++) repo.put(`many/f${String(i).padStart(4, "0")}.txt`, `${i}\n`); } };
  const m = await mount({ setup: many, first: "many/f0000.txt" });
  const rows = () => rowKeys(m).length;
  const note = () => m.k.texts(m.draw()).filter((t) => /^Showing the first 500 files of each list$/.test(t)).length;
  const stackRows = rows();
  assert.equal(stackRows, 500, "control: the stack shows 500 rows");
  assert.equal(note(), 1, "control: and says so");
  m.k.state.layout = layoutOf(true);
  m.size(954);
  assert.ok(byId(m.k, m.draw(), ID.wide), "wide now");
  assert.equal(rows(), stackRows);
  assert.equal(note(), 1);
  noStale();
});

test("AC-D2-WIDE-3 between wide and stack the selected file, the message, an open commit card and the sections record stay", async () => {
  const setup = { files: STD.files, edit(repo) { STD.edit(repo); repo.git("add", "a.txt"); } };
  const m = await mount({ setup, sections: OPEN });
  pressAt(m, "change-not-staged:b.txt");
  assert.ok(await m.until(() => picked(m) === "not-staged:b.txt"));
  m.view.input.set_value("hello world");
  m.draw();
  click(m, "commit-button");
  assert.ok(await m.until((t) => byId(m.k, t, "changes-confirm")), "the commit card is open");
  const phase = (name) => {
    assert.equal(picked(m), "not-staged:b.txt", `${name}: the selected file`);
    assert.equal(m.view.input.value(), "hello world", `${name}: the message text`);
    assert.ok(byId(m.k, m.draw(), "changes-confirm"), `${name}: the commit card`);
    assert.ok(m.k.texts(byId(m.k, m.tree(), "changes-confirm")).some((s) => s.includes("hello world")), `${name}: and it is about that message`);
    assert.deepEqual(stored(m, SECTIONS), OPEN, `${name}: the sections record`);
  };
  phase("stack");
  m.k.state.layout = layoutOf(true);
  m.size(954);
  assert.ok(byId(m.k, m.draw(), ID.wide), "control: it is wide now");
  phase("wide");
  m.k.state.layout = layoutOf(false);
  m.size(340);
  assert.equal(byId(m.k, m.draw(), ID.wide), null, "control: back in the stack");
  phase("stack again");
  assert.equal(sectionWrites(m), 0, "no change of layout wrote the sections record");
  noStale();
});

test("AC-D2-WIDE-3 in the wide layout a collapsed Diff section does not hide the diff, and nothing writes the sections record, also on a file click", async () => {
  const m = await mount({ full: true });
  assert.equal(m.k.state.shared[SECTIONS], undefined, "control: the Diff starts collapsed (R90), no record");
  assert.ok(byId(m.k, m.draw(), "diff-header"), "the diff is drawn in the wide layout");
  pressAt(m, "change-not-staged:b.txt");
  assert.ok(await m.until(() => picked(m) === "not-staged:b.txt"));
  assert.ok(await diffReady(m), "the diff body of b.txt is drawn");
  assert.ok(textOf(m.k, need(m.k, m.draw(), "diff-header")).includes("b.txt"));
  assert.equal(sectionWrites(m), 0, "a file click wrote no sections record");
  assert.equal(m.k.state.shared[SECTIONS], undefined);
  m.k.state.layout = layoutOf(false);
  m.size(340);
  assert.equal(byId(m.k, m.draw(), "diff-header"), null, "back in the stack the Diff is as collapsed as it was");
  assert.ok(byId(m.k, m.draw(), "changes-lists"));
  assert.equal(picked(m), "not-staged:b.txt", "and the file is still selected");
  noStale();
});

// ================= DIFF-1 =================

test("AC-D2-DIFF-1 the first time the diff is Split; the toggle (diff-mode) changes it, flips back, and the choice is kept for a restart", async () => {
  const m = await mount({ sections: OPEN });
  assert.ok(await diffReady(m));
  m.size(800);
  assert.equal(m.k.state.shared[DIFF_KEY] === undefined || m.k.state.shared[DIFF_KEY].mode === "split", true, "nothing stored or split");
  assert.equal(shown(m), "split", "the first time: Split");
  click(m, ID.mode);
  assert.equal(shown(m), "unified");
  assert.deepEqual(stored(m, DIFF_KEY), PREFS({ mode: "unified" }));
  const restarted = await restart(m, 800);
  assert.ok(await restarted.until((t) => byId(m.k, t, "diff-scroll")), "the restarted view draws the diff");
  const t2 = m.k.texts(byId(m.k, restarted.tree(), "diff-scroll"));
  assert.equal(count(t2, "ctx1"), 1, "a restart keeps Unified");
  click(m, ID.mode);
  assert.equal(shown(m), "split", "pressed again: Split");
  assert.deepEqual(stored(m, DIFF_KEY), PREFS({ mode: "split" }));
  noStale();
});

test("AC-D2-DIFF-1 Split needs 520 px: under it the diff is unified and the toggle says so in its tooltip; 520 is split", async () => {
  const m = await mount({ sections: OPEN });
  assert.ok(await diffReady(m));
  m.size(800);
  assert.equal(shown(m), "split");
  assert.ok(!tips(m, ID.mode).some((s) => /wider/i.test(s)), "control: wide enough, no such tooltip");
  m.size(519);
  assert.equal(shown(m), "unified", "519 px: unified");
  assert.ok(tips(m, ID.mode).some((s) => /Split needs a wider panel/.test(s)), `the tooltip: ${JSON.stringify(tips(m, ID.mode))}`);
  assert.equal(m.k.state.shared[DIFF_KEY] === undefined || m.k.state.shared[DIFF_KEY].mode === "split", true, "the choice is still Split: it comes back when there is room");
  m.size(520);
  assert.equal(shown(m), "split", "520 px: split");
  assert.ok(!tips(m, ID.mode).some((s) => /wider/i.test(s)));
  noStale();
});

test("AC-D2-DIFF-1 the diff width is the module width less the 260 px column: at 700 px wide with the column shown it is narrow, with the column hidden it is Split", async () => {
  const m = await mount({ full: true, sections: OPEN });
  assert.ok(await diffReady(m));
  m.size(954);
  assert.equal(shown(m), "split", "954 - 260 = 694 px of diff: split");
  m.size(700);
  assert.equal(shown(m), "unified", "700 - 260 = 440 px of diff: unified");
  assert.ok(tips(m, ID.mode).some((s) => /Split needs a wider panel/.test(s)));
  click(m, ID.files);
  assert.equal(shown(m), "split", "the column hidden: the diff has 700 px");
  noStale();
});

// ================= DIFF-3 =================

const LONGLINE = "abcdefghij".repeat(40);
const WRAPPED = { files: { "a.txt": "ctx1\nctx2\n" }, edit(repo) { repo.put("a.txt", `ctx1\nctx2\n${LONGLINE}\n`); } };
// The pieces of the long line: the text leaves made of the letters a to j only.
const piecesOf = (m) => scrollTexts(m).filter((t) => /^[a-j]+$/.test(t));

for (const [mode, width, most] of [["unified", 400, 60], ["split", 1000, 80]]) {
  test(`AC-D2-DIFF-3 ${mode}: Wrap on (the first time) a long line goes on in the next rows with no number and no sign and no text lost; Wrap off cuts it as today`, async () => {
    const m = await mount({ setup: WRAPPED, sections: OPEN, diff: mode === "split" ? undefined : PREFS({ mode: "unified" }) });
    assert.ok(await diffReady(m));
    m.size(width);
    assert.equal(shown(m), mode);
    assert.equal(m.k.state.shared[DIFF_KEY]?.wrap ?? true, true, "wrap starts on");
    const on = piecesOf(m);
    assert.ok(on.length >= 4, `a 400-character line at ${width} px is cut in several rows, got ${on.length}`);
    assert.ok(on.every((p) => p.length <= most), `no row is longer than the width allows (${Math.max(...on.map((p) => p.length))})`);
    assert.equal(on.join(""), LONGLINE, "every character, in order");
    const texts = scrollTexts(m);
    assert.equal(count(texts, "+"), 1, "one sign for the line, not one per row");
    assert.equal(count(texts, "3"), 1, "one number for the line, not one per row");
    click(m, ID.wrap);
    assert.equal(stored(m, DIFF_KEY).wrap, false, "Wrap is kept off");
    assert.deepEqual(piecesOf(m), [LONGLINE], "off: the line is one element, cut by the view as today");
    click(m, ID.wrap);
    assert.equal(stored(m, DIFF_KEY).wrap, true);
    assert.equal(piecesOf(m).join(""), LONGLINE);
    assert.ok(piecesOf(m).length >= 4, "on again: cut again");
    noStale();
  });
}

// ================= DIFF-6 (live part) =================

test("AC-D2-DIFF-6 the hunk header says `Line N` and no raw @@ text; the rows are built once per body, mode and width, not per render", async () => {
  const m = await mount({ sections: OPEN });
  assert.ok(await diffReady(m));
  m.size(800);
  const texts = scrollTexts(m);
  assert.ok(texts.includes("Line 1"), `a hunk row says "Line 1": ${JSON.stringify(texts.slice(0, 6))}`);
  assert.ok(!texts.some((t) => /@@/.test(t)), "no @@ is drawn");
  // The same body with its lines counted: a new width builds once, then any number of renders does not.
  const box = { reads: 0 };
  m.view.body = { ...m.view.body, hunks: m.view.body.hunks.map((h) => { const lines = h.lines; const c = { ...h }; Object.defineProperty(c, "lines", { get() { box.reads += 1; return lines; }, enumerable: true }); return c; }) };
  m.size(860);
  m.draw();
  assert.ok(box.reads > 0, "control: the new width built the rows");
  const built = box.reads;
  for (let i = 0; i < 12; i++) { m.draw(); m.size(860); }
  assert.equal(box.reads, built, "12 more renders and the same width read the lines again 0 times");
  noStale();
});

// ================= VIEW =================

const hasCheck = (m, row) => m.k.walk(row).some((n) => (n.kind === "svg" || n.kind === "image") && /check/i.test(String(n.arg))) || m.k.texts(row).some((s) => /[✓✔]/.test(s));
const nameColors = (m, row, name) => m.k.walk(row).filter((n) => n.kids.some((c) => typeof c === "string" && c.includes(name))).flatMap((n) => m.k.callsOf(n, "text_color").map((a) => a[0]));
const progressText = (m) => m.k.texts(m.draw()).map((t) => /\d+ of \d+ viewed/.exec(t)?.[0]).find(Boolean) ?? null;
const viewedKeys = (m) => Object.keys(marks(m)).sort();

test("AC-D2-VIEW-1 the Viewed toggle marks the file: its row gets a check and a muted name, the Files section says N of M viewed; pressed again it all goes", async () => {
  const m = await mount({ sections: OPEN });
  assert.ok(await diffReady(m));
  const a = "not-staged:a.txt";
  assert.equal(hasCheck(m, rowNode(m, a)), false, "control: no check before");
  assert.ok(nameColors(m, rowNode(m, a), "a.txt").includes("c:foreground") && !nameColors(m, rowNode(m, a), "a.txt").includes("c:muted"), "control: the name is foreground");
  assert.equal(progressText(m), null, "control: no progress while nothing is marked");
  click(m, ID.viewed);
  assert.ok(await m.until(() => progressText(m) === "1 of 3 viewed"), `progress: ${progressText(m)}`);
  assert.deepEqual(viewedKeys(m), [a]);
  assert.ok(marks(m)[a].includes(blob(m.repo, "a.txt")), "the signature holds the blob id of the work tree file");
  assert.ok(hasCheck(m, rowNode(m, a)), "the row has a check");
  assert.ok(nameColors(m, rowNode(m, a), "a.txt").includes("c:muted"), "and a muted name");
  assert.equal(hasCheck(m, rowNode(m, "not-staged:b.txt")), false, "another row has none");
  assert.equal(picked(m), a, "the header toggle does not move the selection");
  click(m, ID.viewed);
  assert.ok(await m.until(() => progressText(m) === null), "pressed again: the progress goes");
  assert.deepEqual(viewedKeys(m), []);
  assert.equal(hasCheck(m, rowNode(m, a)), false);
  assert.ok(nameColors(m, rowNode(m, a), "a.txt").includes("c:foreground"));
  noStale();
});

test("AC-D2-VIEW-1 the marks are per repo and per list, and they are kept after a restart", async () => {
  const setup = { files: STD.files, edit(repo) { repo.put("a.txt", "ctx1\nnew1\nctx2\n"); repo.git("add", "a.txt"); repo.put("a.txt", "ctx1\nnewer\nctx2\n"); repo.put("b.txt", "bee\n"); } };
  const m = await mount({ setup, sections: OPEN, first: "a.txt" });
  assert.ok(m.view.rows().some((r) => r.section === "staged" && r.path === "a.txt") && m.view.rows().some((r) => r.section === "not-staged" && r.path === "a.txt"), "control: a.txt is in both lists");
  pressAt(m, "change-staged:a.txt");
  assert.ok(await m.until(() => picked(m) === "staged:a.txt"));
  assert.ok(await diffReady(m));
  click(m, ID.viewed);
  assert.ok(await m.until(() => viewedKeys(m).length === 1));
  assert.deepEqual(viewedKeys(m), ["staged:a.txt"], "only the staged row");
  assert.ok(hasCheck(m, rowNode(m, "staged:a.txt")));
  assert.equal(hasCheck(m, rowNode(m, "not-staged:a.txt")), false, "the not staged a.txt is another row");
  assert.ok(Object.keys(m.k.state.shared[VIEWED_KEY].repos).includes(rootOf(m)), "stored under its repo root");
  const again = await restart(m, 340);
  assert.ok(await again.until((t) => hasCheck(m, byId(m.k, t, "change-staged:a.txt"))), "after a restart the row has its check");
  assert.equal(hasCheck(m, byId(m.k, again.tree(), "change-not-staged:a.txt")), false);
  assert.ok(await again.until((t) => m.k.texts(t).some((s) => /1 of 3 viewed/.test(s))), "and the progress");
  noStale();
});

// Seeds the viewed record with the real signatures of `paths` (not staged), as a person who had marked them.
async function seedViewed(m, paths) {
  const read = await import(new URL("mods/sh-changes/changes-read.js", root));
  const { withViewed } = await import(new URL("mods/sh-changes/changes-viewed.js", root));
  const io = { exec: (cmd, args, opts) => real(cmd, args, opts), readTextFile: async (p) => readFileSync(p, "utf8") };
  const out = await read.readChanges(io, { cwd: m.repo.dir, on: null });
  const rows = out.notStaged.filter((r) => paths.includes(r.path));
  const sigs = await read.readSignatures(io, { root: out.root, on: null }, rows);
  let raw = null;
  for (const r of rows) raw = withViewed(raw, out.root, `${r.section}:${r.path}`, sigs.get(`${r.section}:${r.path}`));
  return { raw, root: out.root, io };
}
const real = (cmd, args, opts = {}) => new Promise((resolve) => {
  execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
    resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
  });
});

// A mount whose viewed record is seeded after the repo exists (the signatures need it).
async function mountMarked(paths, options = {}) {
  const probe = await mount({ ...options, sections: OPEN });
  const seeded = await seedViewed(probe, paths);
  probe.k.state.shared[VIEWED_KEY] = seeded.raw;
  Object.assign(probe, await restart(probe, 340));
  await probe.until((t) => probe.k.texts(t).some((s) => /\d+ of \d+ viewed/.test(s)));
  return probe;
}

test("AC-D2-VIEW-2 a viewed file whose content changed loses its mark at the next read, also when it is not the selected one; the others keep theirs", async () => {
  const m = await mountMarked(["a.txt", "b.txt"]);
  assert.equal(picked(m), "not-staged:a.txt");
  assert.deepEqual(viewedKeys(m), ["not-staged:a.txt", "not-staged:b.txt"], "control: both are marked");
  assert.equal(progressText(m), "2 of 3 viewed");
  m.repo.put("b.txt", "bee, edited\n");
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => progressText(m) === "1 of 3 viewed"), `progress: ${progressText(m)}`);
  assert.deepEqual(viewedKeys(m), ["not-staged:a.txt"], "b.txt lost its mark in the record");
  assert.equal(hasCheck(m, rowNode(m, "not-staged:b.txt")), false);
  assert.ok(hasCheck(m, rowNode(m, "not-staged:a.txt")), "a.txt keeps its check");
  m.repo.put("b.txt", "bee\n");
  await m.view.refresh(m.cx);
  await m.until(() => true);
  assert.equal(hasCheck(m, rowNode(m, "not-staged:b.txt")), false, "back to the old content does not bring the mark back");
  noStale();
});

test("AC-D2-VIEW-2 with no mark in the repo a refresh runs no extra git call; with marks, at most 3 more in total; the reads write nothing", async () => {
  const m = await mount({ sections: OPEN });
  assert.ok(await diffReady(m));
  const read = await import(new URL("mods/sh-changes/changes-read.js", root));
  const gitCount = async (run) => { const before = m.log.filter(([c]) => String(c).endsWith("git")).length; await run(); return m.log.filter(([c]) => String(c).endsWith("git")).length - before; };
  const io = { exec: (cmd, args, opts) => m.exec(cmd, args, opts), readTextFile: async (p) => readFileSync(p, "utf8") };
  // What a refresh costs today: the status read and the patch of the selected file.
  const baseline = await gitCount(async () => { const out = await read.readChanges(io, { cwd: m.repo.dir, on: null }); await read.readPatch(io, { root: out.root, on: null }, m.view.selected, m.view.selected.section); });
  assert.ok(baseline >= 5, `control: the baseline is ${baseline} git calls`);
  assert.equal(await gitCount(() => m.view.refresh(m.cx)), baseline, "no mark anywhere: a refresh costs the baseline");
  m.k.state.shared[VIEWED_KEY] = { v: 1, repos: { "/some/other/repo": { "not-staged:a.txt": "sig" } } };
  assert.equal(await gitCount(() => m.view.refresh(m.cx)), baseline, "a mark in another repo costs nothing here");
  const seeded = await seedViewed(m, ["a.txt", "b.txt", "c.txt"]);
  m.k.state.shared[VIEWED_KEY] = seeded.raw;
  const extra = (await gitCount(() => m.view.refresh(m.cx))) - baseline;
  assert.ok(extra >= 1, `control: with marks the signatures are read (${extra} extra)`);
  assert.ok(extra <= 3, `at most 3 extra git calls in total, got ${extra}`);
  assert.ok(!m.log.some(([, args]) => args.includes("-w")), "no -w anywhere");
  noStale();
});

test("AC-D2-VIEW-2 the reads write nothing: the index file and the objects folder stay the same after marks are read", async () => {
  const m = await mountMarked(["a.txt", "b.txt"]);
  const objects = () => execFileSync("find", [".git/objects", "-type", "f"], { cwd: m.repo.dir, encoding: "utf8" }).split("\n").filter(Boolean).sort();
  const indexBefore = m.repo.indexBytes();
  const objectsBefore = objects();
  await m.view.refresh(m.cx);
  await m.view.refresh(m.cx);
  assert.ok(m.repo.indexBytes().equals(indexBefore), "the index file is the same bytes");
  assert.deepEqual(objects(), objectsBefore, "no object was written");
  m.repo.git("hash-object", "-w", "c.txt");
  assert.notDeepEqual(objects(), objectsBefore, "control: a hash-object -w would have been seen");
  noStale();
});

test("AC-D2-VIEW-2 a failed read keeps the stored mark and shows the file as not viewed; when git answers again the mark is back", async () => {
  const m = await mountMarked(["a.txt", "b.txt"]);
  assert.ok(hasCheck(m, rowNode(m, "not-staged:b.txt")), "control: b.txt is viewed");
  const before = JSON.stringify(m.k.state.shared[VIEWED_KEY]);
  m.hook = (cmd, args) => (args.includes("changes-sign") ? { code: 128, stdout: "", stderr: "fatal: boom" } : undefined);
  await m.view.refresh(m.cx);
  await m.until(() => true);
  assert.equal(JSON.stringify(m.k.state.shared[VIEWED_KEY]), before, "the stored marks are untouched");
  assert.equal(hasCheck(m, rowNode(m, "not-staged:b.txt")), false, "the file shows as not viewed");
  assert.equal(hasCheck(m, rowNode(m, "not-staged:a.txt")), false);
  assert.equal(progressText(m), null, "and nothing counts as viewed");
  m.hook = (cmd, args) => (args.includes("changes-sign") ? Promise.reject(new Error("cannot run git")) : undefined);
  await m.view.refresh(m.cx);
  assert.equal(JSON.stringify(m.k.state.shared[VIEWED_KEY]), before, "a rejected exec keeps them too");
  m.hook = null;
  await m.view.refresh(m.cx);
  assert.ok(await m.until(() => progressText(m) === "2 of 3 viewed"), `the marks are back: ${progressText(m)}`);
  noStale();
});

test("AC-D2-VIEW-3 key v marks the file and selects the next one that is not viewed; on a viewed file it only takes the mark off", async () => {
  const m = await mount({ sections: OPEN });
  assert.ok(await diffReady(m));
  pressAt(m, "change-not-staged:a.txt");
  assert.equal(picked(m), "not-staged:a.txt");
  // b.txt is viewed first, by the header toggle (which does not move the selection).
  pressAt(m, "change-not-staged:b.txt");
  assert.ok(await m.until(() => picked(m) === "not-staged:b.txt"));
  assert.ok(await diffReady(m));
  click(m, ID.viewed);
  assert.ok(await m.until(() => viewedKeys(m).length === 1));
  assert.equal(picked(m), "not-staged:b.txt", "the header toggle did not move the selection");
  pressAt(m, "change-not-staged:a.txt");
  assert.ok(await m.until(() => picked(m) === "not-staged:a.txt" && m.view.body), "its diff is on screen");
  key(m, "v");
  assert.ok(await m.until(() => viewedKeys(m).length === 2), "a.txt is marked");
  assert.ok(await m.until(() => picked(m) === "not-staged:c.txt"), `the next file that is not viewed (b.txt is, so c.txt): ${picked(m)}`);
  assert.deepEqual(viewedKeys(m), ["not-staged:a.txt", "not-staged:b.txt"]);
  // On a viewed file: only the mark goes, the selection stays.
  pressAt(m, "change-not-staged:b.txt");
  assert.ok(await m.until(() => picked(m) === "not-staged:b.txt"));
  key(m, "v");
  assert.ok(await m.until(() => viewedKeys(m).length === 1), "the mark of b.txt is off");
  assert.deepEqual(viewedKeys(m), ["not-staged:a.txt"]);
  await m.until(() => true);
  assert.equal(picked(m), "not-staged:b.txt", "the selection did not move");
  noStale();
});

// ================= KEYS =================

test("AC-D2-KEYS-1 j and down go to the next file, k and up to the previous one, after a click gave the focus; with no focus they do nothing", async () => {
  const m = await mount({ sections: OPEN });
  assert.ok(await diffReady(m));
  const holder = m.k.walk(m.draw()).find((n) => m.k.callsOf(n, "on_key_down").length > 0);
  assert.ok(holder, "an element with on_key_down is drawn");
  const handle = m.k.callsOf(holder, "track_focus").at(-1)?.[0];
  assert.ok(handle && typeof handle.is_focused === "function", "and it is tracked with the focus handle of the module");
  key(m, "j");
  await m.until(() => true);
  assert.equal(picked(m), "not-staged:a.txt", "no click yet: nobody has the focus, j does nothing");
  pressAt(m, "change-not-staged:a.txt");
  assert.equal(picked(m), "not-staged:a.txt");
  for (const [stroke, want] of [["j", "b.txt"], ["down", "c.txt"], ["k", "b.txt"], ["up", "a.txt"], ["down", "b.txt"]]) {
    key(m, stroke);
    assert.ok(await m.until(() => picked(m) === `not-staged:${want}`), `${stroke} goes to ${want}, now ${picked(m)}`);
  }
  assert.ok(await m.until((t) => textOf(m.k, byId(m.k, t, "diff-header")).includes("b.txt")), "and the diff follows");
  noStale();
});

test("AC-D2-KEYS-1 a click in the diff gives the focus too; s, w and v act on the diff", async () => {
  const m = await mount({ sections: OPEN });
  assert.ok(await diffReady(m));
  m.size(800);
  pressAt(m, "diff-scroll");
  assert.equal(shown(m), "split", "control: Split first");
  key(m, "s");
  assert.equal(shown(m), "unified");
  assert.equal(stored(m, DIFF_KEY).mode, "unified");
  key(m, "s");
  assert.equal(shown(m), "split");
  assert.equal(stored(m, DIFF_KEY).mode, "split");
  key(m, "w");
  assert.equal(stored(m, DIFF_KEY).wrap, false, "w turns Wrap off");
  key(m, "w");
  assert.equal(stored(m, DIFF_KEY).wrap, true, "and on");
  key(m, "v");
  assert.ok(await m.until(() => viewedKeys(m).includes("not-staged:a.txt")), "v marks the selected file");
  noStale();
});

test("AC-D2-KEYS-1 with the focus anywhere else (the message field) the keys are text: nothing moves, nothing is stored", async () => {
  const m = await mount({ sections: OPEN });
  assert.ok(await diffReady(m));
  pressAt(m, "change-not-staged:a.txt");
  key(m, "j");
  assert.ok(await m.until(() => picked(m) === "not-staged:b.txt"), "control: with the focus in the lists j moves");
  const elsewhere = m.handles.make();
  elsewhere.focus();
  const diffBefore = JSON.stringify(m.k.state.shared[DIFF_KEY]), viewedBefore = JSON.stringify(m.k.state.shared[VIEWED_KEY]);
  const writes = m.writes.length;
  for (const stroke of ["j", "k", "down", "up", "s", "w", "v"]) key(m, stroke);
  await m.until(() => true);
  assert.equal(picked(m), "not-staged:b.txt", "the selection did not move");
  assert.equal(JSON.stringify(m.k.state.shared[DIFF_KEY]), diffBefore, "no s or w was kept");
  assert.equal(JSON.stringify(m.k.state.shared[VIEWED_KEY]), viewedBefore, "no v was kept");
  assert.equal(m.writes.length, writes, "nothing was written at all");
  assert.ok(await diffReady(m), "the diff of b.txt is drawn");
  pressAt(m, "diff-scroll");
  key(m, "k");
  assert.ok(await m.until(() => picked(m) === "not-staged:a.txt"), "control: a click in the diff gives the focus back");
  noStale();
});

test("AC-D2-KEYS-1 keys.json does not change: no mod:sh-changes section and no plain j, k, s, w or v binding", () => {
  const keys = JSON.parse(readFileSync(new URL("keys.json", root), "utf8"));
  assert.equal("mod:sh-changes" in keys, false);
  for (const [section, bindings] of Object.entries(keys)) {
    for (const chord of Object.keys(bindings)) assert.ok(!["j", "k", "s", "w", "v", "up", "down"].includes(chord), `${section} binds ${chord}`);
  }
  assert.deepEqual(Object.keys(keys).sort(), ["layout:slate-herdr", "mod:sh-files", "mod:sh-search", "mod:sh-vault"]);
});

// ================= missing theme keys =================

const JS = { files: { "a.js": "const a = 1; // c\n" }, edit(repo) { repo.put("a.js", 'const b = "two"; // c\n'); } };
const NEW_KEYS = ["code_comment", "code_string", "code_number", "code_keyword", "diff_add_word", "diff_del_word"];
const colorsOf = (m, scroll, text) => m.k.walk(scroll).filter((n) => n.kids.includes(text)).map((n) => m.k.callsOf(n, "text_color").map((a) => a[0]));
const fillsIn = (m, scroll) => m.k.walk(scroll).flatMap((n) => m.k.callsOf(n, "bg").map((a) => a[0]));

test("AC-D2-DIFF-5 with the theme keys present the code has its colors and the changed words their fill (the control of the next test)", async () => {
  const m = await mount({ setup: JS, sections: OPEN, first: "a.js" });
  assert.ok(await diffReady(m));
  m.size(900);
  const scroll = need(m.k, m.draw(), "diff-scroll");
  const keyword = colorsOf(m, scroll, "const");
  assert.ok(keyword.length >= 2 && keyword.every((c) => c.includes("c:code_keyword")), `const on both lines: ${JSON.stringify(keyword)}`);
  assert.ok(colorsOf(m, scroll, '"two"').some((c) => c.includes("c:code_string")), "a string");
  assert.ok(colorsOf(m, scroll, "// c").some((c) => c.includes("c:code_comment")), "a comment");
  assert.ok(colorsOf(m, scroll, "1").some((c) => c.includes("c:code_number")), "a number");
  const fills = fillsIn(m, scroll);
  assert.ok(fills.includes("c:diff_add_word") && fills.includes("c:diff_del_word"), `the word fills: ${JSON.stringify([...new Set(fills)])}`);
  noStale();
});

test("AC-D2-DIFF-5 a theme without the new keys: the code is foreground, no word fill, nothing throws", async () => {
  const m = await mount({ setup: JS, sections: OPEN, first: "a.js" });
  themeState.missing = new Set(NEW_KEYS);
  assert.ok(await diffReady(m));
  assert.doesNotThrow(() => m.size(900));
  const scroll = need(m.k, m.draw(), "diff-scroll");
  assert.ok(m.k.texts(scroll).includes("const"), "control: the code is drawn");
  for (const text of ["const", '"two"', "// c"]) {
    for (const colors of colorsOf(m, scroll, text)) {
      for (const c of colors) assert.ok(c === "c:foreground", `${text} is drawn in ${c}, not the foreground`);
    }
  }
  for (const node of m.k.walk(scroll)) {
    for (const [name, args] of node.calls) {
      if (name === "text_color" || name === "bg") assert.notEqual(args[0], undefined, `${name}(undefined) in the diff`);
    }
  }
  const fills = fillsIn(m, scroll);
  assert.ok(!fills.some((f) => /word/.test(String(f))), "no word fill");
  assert.ok(fills.includes("c:diff_add_bg") && fills.includes("c:diff_del_bg"), "the line fills stay");
  for (const toggle of [ID.mode, ID.wrap]) assert.doesNotThrow(() => click(m, toggle));
  noStale();
});

test("AC-D2-DIFF-4 an unknown language has no code color at all, with the keys present", async () => {
  const m = await mount({ sections: OPEN });
  assert.ok(await diffReady(m));
  m.size(900);
  const scroll = need(m.k, m.draw(), "diff-scroll");
  const used = m.k.walk(scroll).flatMap((n) => n.calls.flatMap(([, args]) => args.filter((a) => typeof a === "string")));
  assert.ok(!used.some((a) => /code_/.test(a)), "a .txt file uses none of the code colors");
  assert.ok(used.includes("c:diff_add_bg"), "control: the diff is drawn with its fills");
  noStale();
});
