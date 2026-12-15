// Files module views and shell: mods/sh-files (plan 3.3, 10 row B1). AC-FILES-1 (header ids), AC-FILES-2 (marks drawn),
// AC-FILES-3 (tree and preview together), AC-FILES-4, 5, AC-MOD-2 (copies), AC-MOD-4 (header 44, card), R4 (closed colors).
// Contract fixed here for the code author:
//   mods/sh-files/main.js            default class Module extends View: init(props, cx) and render(cx); card(t, dark, header, ...)
//   files-tree-view.js               filesHeader(t, { folder, onNew, onCollapse })      -> moduleHeader; buttons ids "files-new", "files-collapse"
//                                    treeList(t, rows, { onToggle(path), onSelect(path) }) -> rows with id `file-<relative path>`
//                                    newFileRow(t, dark, { input, error, onCreate, onCancel }) -> Input.new(input); `error` is a text child
//   files-preview-view.js            previewHeader(t, { name, onCopy, onSend, sendReason }) -> ids "files-copy-path", "files-send"
//                                    previewBody(t, dark, model)  previewFooter(t, model)   (model = previewModel(...))
//   icons in mods/sh-files/          plus.svg collapse-all.svg chevron-right.svg chevron-down.svg copy.svg send.svg (file and folder icons: icons/, R93)
//   listing: exec("sh", ["-c", script, "files", <abs folder>]) printing "<d|f>\0<name>\0" pairs (lib/files-tree.js parseListing);
//   marks: git rev-parse --show-toplevel, then git status --porcelain=v1 -z; the preview size is the byte length of the text read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const rootPath = root.pathname;
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

// The world the stubbed host answers from; a test sets it before it renders.
const world = { spaces: [], agents: [], repo: true, status: "", listings: {}, texts: {}, calls: [], watches: [] };
let stubs;
async function kit() {
  stubs = await load("tests/support/mod-stubs.js");
  const g = globalThis.__herdsidianStubs, h = g.herdr;
  h.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
  h.spaces = () => world.spaces;
  h.panes = () => [];
  h.agents = () => world.agents;
  h.focused = () => null;
  h.checking = () => false;
  h.window = () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: true });
  h.watchFolder = (folder) => new Promise((resolve) => world.watches.push({ root: folder, resolve, done: false }));
  h.home = () => "/nowhere";
  g["gpui-kit"].image = (arg) => stubs.element("image", arg);
  g["gpui-base"].Button = { new: (id) => stubs.element("button", id) };
  // R32 (AC-B2-UI-4): the card draws its sections in a v_resizable stack, which the old stubs did not have.
  g["gpui-base"].v_resizable = (id) => stubs.element("v_resizable", id);
  g["gpui-base"].resizable_panel = () => stubs.element("resizable_panel");
  stubs.state.exec = async (cmd, args) => {
    world.calls.push([cmd, args]);
    if (cmd === "sh") return { code: 0, stdout: world.listings[args[args.length - 1]] ?? "", stderr: "" };
    if (cmd === "git" && args.includes("rev-parse")) return world.repo ? { code: 0, stdout: "/work/proj\n", stderr: "" } : { code: 128, stdout: "", stderr: "fatal: not a git repository" };
    if (cmd === "git" && args.includes("status")) return { code: 0, stdout: world.status, stderr: "" };
    return { code: 0, stdout: "", stderr: "" };
  };
  stubs.state.layout = world.layout ?? sideLayout();
  stubs.state.readTextFile = async (path) => { if (path in world.texts) return world.texts[path]; throw new Error(`no file ${path}`); };
  return { ...stubs, t: h.theme(), tokens: await load("lib/tokens.js") };
}
function reset() {
  Object.assign(world, {
    spaces: [{ id: "s1", active: true, folder: "/work/proj" }], agents: [], repo: true, status: "", calls: [], watches: [], layout: null,
    listings: { "/work/proj": "d\0src\0f\0a.js\0f\0b.js\0", "/work/proj/src": "f\0inner.js\0" },
    texts: { "/work/proj/a.js": "hello\nworld\n" },
  });
}

const callsOf = (node, name) => node.calls.filter(([n]) => n === name).map(([, a]) => a);
const has = (node, name, ...args) => callsOf(node, name).some((a) => JSON.stringify(a) === JSON.stringify(args));
const textsOf = (walk, node) => walk(node).flatMap((n) => n.kids.filter((c) => typeof c === "string"));
const svgFile = (path) => readFileSync(`${rootPath}${path}`, "utf8");

// Starts the module as the host does, lets its reads finish, and renders again.
async function boot() {
  const k = await kit();
  const { default: Module } = await load("mods/sh-files/main.js");
  const cx = k.fakeCx();
  // Sleeps wait until a test fires them; timer.every callbacks are kept so a test can run a poll tick.
  const sleeps = [], ticks = [];
  cx.sleep = (ms) => new Promise((res) => sleeps.push({ ms, res }));
  cx.timer.every = (_ms, fn) => { ticks.push(fn); };
  const m = new Module();
  m.init?.({}, cx);
  m.render(cx);
  await k.settle();
  const draw = async () => { const out = m.render(cx); await k.settle(); return m.render(cx) ?? out; };
  // Fires the waits of the debounce (600 ms, capped 2500 ms); the 10 s poll is not one of them.
  const fireDebounce = async () => { for (const s of sleeps.splice(0).filter((x) => x.ms <= 2500)) s.res(); await k.settle(); };
  // One poll tick: the timer callbacks, and the sleeps of a poll loop (5 s and more).
  const tick = async () => {
    for (const fn of ticks) fn(cx);
    for (const s of sleeps.splice(0).filter((x) => x.ms >= 5000)) s.res();
    await k.settle();
  };
  // A batch from the folder watch of `folder`: the oldest watch still waiting gets it.
  const emit = async (folder, batch) => {
    const w = world.watches.find((x) => x.root === folder && !x.done);
    if (w) { w.done = true; w.resolve(batch); }
    await k.settle();
  };
  return { ...k, m, cx, draw, fireDebounce, tick, emit, out: await draw() };
}
// How many times the listing of `folder` ran.
const listings = (folder) => world.calls.filter(([cmd, args]) => cmd === "sh" && args[args.length - 1] === folder).length;
const watchesOf = (folder) => world.watches.filter((w) => w.root === folder).length;
// A layout with the side panel shown or hidden and `active` as the module of the stack.
const sideLayout = ({ hidden = false, active = "files" } = {}) => ({
  id: "root", type: "row", children: [
    { id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden, children: [
      { id: "side-body", type: "stack", active, children: ["files", "search", "changes", "git", "vault"].map((id) => ({ id, type: "block" })) },
    ] },
    { id: "rail", type: "block" },
  ],
});

// ---- the folder holds what the plan says ----
test("AC-MOD-2 the Files mod folder holds the plan 3.3 files", () => {
  for (const f of ["main.js", "mod.json", "files-model.js", "files-io.js", "files-tree-view.js", "files-preview-view.js"]) {
    assert.doesNotThrow(() => readFileSync(`${rootPath}mods/sh-files/${f}`), `mods/sh-files/${f}`);
  }
});

test("AC-FILES-1 each icon of the module is an SVG file with the path of the reference (24 box, stroke 1.5, round, no fill)", () => {
  const PATHS = {
    plus: "M12 5v14M5 12h14",
    "collapse-all": "m7 20 5-5 5 5M7 4l5 5 5-5",
    "chevron-right": "m9 6 6 6-6 6",
    "chevron-down": "m6 9 6 6 6-6",
    copy: "M10 8h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-9a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2zM16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3",
    send: "M5 12h14M13 6l6 6-6 6",
  };
  for (const [name, d] of Object.entries(PATHS)) {
    const text = svgFile(`mods/sh-files/${name}.svg`);
    assert.ok(text.includes(`d="${d}"`), `${name} path`);
    assert.match(text, /viewBox="0 0 24 24"/, name);
    assert.match(text, /stroke-width="1\.5"/, name);
    assert.match(text, /stroke-linecap="round"/, name);
    assert.match(text, /fill="none"/, name);
  }
});

// ---- AC-FILES-1 / AC-MOD-4: header ----
// R32 (AC-B3-UI-1, 2; Q9): the module header holds only the name, the folder and Expand. New file and Collapse all are Buttons of the Tree
// section header: treeButtons(t, { onNew, onCollapse, newReason }) -> an array with the ids "files-new" and "files-collapse".
test("AC-FILES-1 filesHeader: 44 px, 'Files' and the folder name only; New file and Collapse all are not in it (AC-B3-UI-1)", async () => {
  const { walk, findById, t } = await kit();
  const { filesHeader } = await load("mods/sh-files/files-tree-view.js");
  const header = filesHeader(t, { folder: "proj" });
  assert.ok(has(header, "h", 44), "44 px");
  const words = textsOf(walk, header);
  assert.ok(words.includes("Files"));
  assert.ok(words.includes("proj"));
  assert.equal(findById(header, "files-new"), null);
  assert.equal(findById(header, "files-collapse"), null);
});

test("AC-FILES-1 treeButtons: New file and Collapse all are round icon Buttons (24 or 28 px, tooltip) with the plus and collapse-all icons at 14 px; they run their handlers", async () => {
  const { walk, t } = await kit();
  const { treeButtons } = await load("mods/sh-files/files-tree-view.js");
  const log = [];
  const by = buttonsOf(treeButtons(t, { onNew: () => log.push("new"), onCollapse: () => log.push("collapse"), newReason: null }));
  for (const [id, tip] of [["files-new", "New file"], ["files-collapse", "Collapse all"]]) {
    const b = by[id];
    assert.ok(b, `${id} exists`);
    assert.ok([24, 28].some((n) => has(b, "h", n) && has(b, "w", n)), `${id} a 24 or 28 px square`);
    assert.ok(has(b, "rounded_full"), `${id} round`);
    assert.ok(callsOf(b, "tooltip").some(([text]) => String(text).startsWith(tip)), `${id} tooltip`);
  }
  const icon = (id) => walk(by[id]).find((n) => n.kind === "svg");
  assert.ok(svgFile(icon("files-new").arg).includes('d="M12 5v14M5 12h14"'));
  assert.ok(svgFile(icon("files-collapse").arg).includes('d="m7 20 5-5 5 5M7 4l5 5 5-5"'));
  assert.ok(has(icon("files-new"), "size", 14));
  by["files-new"].onClick({}, {});
  by["files-collapse"].onClick({}, {});
  assert.deepEqual(log, ["new", "collapse"]);
});

test("AC-MOD-4 the header of Files has no key hint and no button of its own (Expand is added only with `full`)", async () => {
  const { walk, t } = await kit();
  const { filesHeader } = await load("mods/sh-files/files-tree-view.js");
  const header = filesHeader(t, { folder: "proj" });
  const all = textsOf(walk, header).join("|");
  assert.doesNotMatch(all, /[⇧⌘⌥⌃]/);
  assert.doesNotMatch(all, /full width/i);
  assert.equal(walk(header).filter((n) => n.onClick).length, 0);
});

// ---- tree rows ----
const rowsOf = () => [
  { path: "src", name: "src", dir: true, depth: 0, open: true, selected: false, mark: null },
  { path: "src/inner.js", name: "inner.js", dir: false, depth: 1, open: false, selected: true, mark: "M" },
  { path: "new.txt", name: "a-very-long-name-that-must-be-cut.txt", dir: false, depth: 0, open: false, selected: false, mark: "U" },
  { path: "clean.md", name: "clean.md", dir: false, depth: 0, open: false, selected: false, mark: null },
];

test("AC-FILES-2 a tree row is 26 px high with margin 8, padding-left 8 + 14 per level, gap 6, and the name cut with an ellipsis", async () => {
  const { findById, walk, t } = await kit();
  const { treeList } = await load("mods/sh-files/files-tree-view.js");
  const list = treeList(t, rowsOf(), { onToggle() {}, onSelect() {} });
  const top = findById(list, "file-src"), deep = findById(list, "file-src/inner.js");
  for (const row of [top, deep]) {
    assert.ok(has(row, "h", 26), "26 px");
    assert.ok(has(row, "mx", 8), "margin 0 8");
    assert.ok(has(row, "pr", 10), "padding right 10");
    assert.ok(has(row, "gap", 6), "gap 6");
    assert.ok(has(row, "rounded", 4), "radius 4");
  }
  assert.ok(has(top, "pl", 8), "level 0");
  assert.ok(has(deep, "pl", 22), "level 1");
  const name = walk(findById(list, "file-new.txt")).find((n) => n.kids.includes("a-very-long-name-that-must-be-cut.txt"));
  assert.ok(name && has(name, "truncate"), "the name is cut, never wrapped");
});

test("AC-FILES-2 a git mark shows at the right of the row as M or U, 11 px, muted; a clean row shows none", async () => {
  const { findById, walk, t } = await kit();
  const { treeList } = await load("mods/sh-files/files-tree-view.js");
  const list = treeList(t, rowsOf(), { onToggle() {}, onSelect() {} });
  for (const [id, mark] of [["file-src/inner.js", "M"], ["file-new.txt", "U"]]) {
    const row = findById(list, id);
    const kids = walk(row).filter((n) => n.kids.includes(mark));
    assert.equal(kids.length, 1, `${id} shows ${mark}`);
    assert.ok(has(kids[0], "text_size", 11), "11 px");
    assert.ok(has(kids[0], "text_color", "c:muted"), "muted");
  }
  const clean = textsOf(walk, findById(list, "file-clean.md"));
  assert.deepEqual(clean, ["clean.md"]);
});

test("AC-FILES-3 the selected row has the raised fill; the others do not", async () => {
  const { findById, t } = await kit();
  const { treeList } = await load("mods/sh-files/files-tree-view.js");
  const list = treeList(t, rowsOf(), { onToggle() {}, onSelect() {} });
  assert.ok(has(findById(list, "file-src/inner.js"), "bg", "c:raised"));
  assert.ok(!has(findById(list, "file-src"), "bg", "c:raised"));
});

test("AC-FILES-3 a folder row draws a chevron and the folder icon; a file row draws the file icon; a click toggles or selects", async () => {
  const { findById, walk, t } = await kit();
  const { treeList } = await load("mods/sh-files/files-tree-view.js");
  const log = [];
  const { iconFor } = await load("lib/file-icons.js");
  // D1 (ICON-1, 2): the rows carry `icon` (iconFor of treeRows); the view draws it as an `image`, the chevron stays an svg.
  const rows = rowsOf().map((r) => ({ ...r, icon: iconFor({ name: r.name, parent: "", dir: r.dir, open: r.open, dark: true }) }));
  const list = treeList(t, rows, { onToggle: (p) => log.push(["toggle", p]), onSelect: (p) => log.push(["select", p]) });
  const icons = (id) => walk(findById(list, id)).filter((n) => n.kind === "svg").map((n) => n.arg);
  const images = (id) => walk(findById(list, id)).filter((n) => n.kind === "image").map((n) => n.arg);
  assert.ok(icons("file-src").some((p) => /chevron-down\.svg$/.test(p)), "open folder: chevron down");
  assert.ok(!icons("file-src").some((p) => /folder\.svg$/.test(p)), "the folder icon is no longer an svg");
  assert.deepEqual(images("file-src"), [rows[0].icon]);
  assert.deepEqual(images("file-src/inner.js"), [rows[1].icon]);
  assert.match(rows[0].icon, /^mods\/sh-files\/icons\/.+\.svg$/);
  for (const p of icons("file-src")) assert.ok(p.startsWith("mods/sh-files/"), p);
  findById(list, "file-src").onClick({}, {});
  findById(list, "file-src/inner.js").onClick({}, {});
  assert.deepEqual(log, [["toggle", "src"], ["select", "src/inner.js"]]);
});

// ---- preview ----
// R32 (AC-B2-UI-4, AC-B2-FILES-5): the preview header is the section header of the stack (28 px, the title, the buttons at the right).
// Its buttons come from previewButtons(t, { onCopy, onSend, sendReason, onEdit, editing, editReason, onSave, edited }) -> an array of
// Buttons with the ids "files-copy-path", "files-send", "files-edit" (and "files-save" while editing). The file name and Preview / Edited
// are the section title: checked on the drawn module in tests/files-b2-view.test.js.
const buttonsOf = (list) => Object.fromEntries(list.map((el) => [el.nodeId, el]));

test("AC-FILES-3 previewButtons: Copy path and Send to agent are round Buttons (24 or 28 px square, tooltip, handler)", async () => {
  const { t } = await kit();
  const { previewButtons } = await load("mods/sh-files/files-preview-view.js");
  const log = [];
  const list = previewButtons(t, { onCopy: () => log.push("copy"), onSend: () => log.push("send"), sendReason: null, onEdit() {}, editing: false, editReason: null });
  const by = buttonsOf(list);
  for (const [id, tip] of [["files-copy-path", "Copy path"], ["files-send", "Send to agent"]]) {
    const b = by[id];
    assert.ok(b, id);
    assert.ok(has(b, "rounded_full"), `${id} round`);
    assert.ok([24, 28].some((n) => has(b, "h", n) && has(b, "w", n)), `${id} a 24 or 28 px square`);
    assert.ok(callsOf(b, "tooltip").some(([text]) => String(text).startsWith(tip)), `${id} tooltip`);
  }
  // R32 (R30, the HTML reference): Edit is a text Button (label "Edit", sm 24 px, round, pressed toggle), not an icon-only square.
  const edit = by["files-edit"];
  assert.ok(edit, "files-edit");
  assert.ok(has(edit, "rounded_full") && has(edit, "h", 24), "round, 24 px high");
  assert.ok(!callsOf(edit, "w").length, "not an icon-only square");
  assert.ok(edit.kids.includes("Edit"), "the label is the word Edit");
  by["files-copy-path"].onClick({}, {});
  by["files-send"].onClick({}, {});
  assert.deepEqual(log, ["copy", "send"]);
});

test("edge: Send to agent is disabled with the reason when it cannot run (70 % opacity, reason in the tooltip, the click does nothing)", async () => {
  const { t } = await kit();
  const { previewButtons } = await load("mods/sh-files/files-preview-view.js");
  const log = [];
  const send = buttonsOf(previewButtons(t, { onCopy() {}, onSend: () => log.push("send"), sendReason: "No agent running", onEdit() {}, editing: false, editReason: null }))["files-send"];
  assert.ok(has(send, "opacity", 0.7), "70 % opacity");
  assert.ok(callsOf(send, "tooltip").some(([tip]) => String(tip).includes("No agent running")), "the reason is in words");
  send.onClick?.({}, {});
  assert.deepEqual(log, [], "a disabled button sends nothing");
  const live = buttonsOf(previewButtons(t, { onCopy() {}, onSend: () => log.push("send"), sendReason: null, onEdit() {}, editing: false, editReason: null }))["files-send"];
  assert.ok(!has(live, "opacity", 0.7));
});

// R32 (AC-B2-FILES-2): the lines are drawn by Herdr's Editor, not by our own rows. previewBody(t, dark, model, { state, onMenu }) draws, for a
// text model, a wrapper div (inset box, margin 12) with the right-button handler (it calls onMenu(event, cx)) around Editor.new(state); a message
// model (binary, too large, empty) keeps its box and words and needs no state.
test("AC-FILES-3 previewBody: an inset box (margin 12) holds the native Editor of the state; no own line rows or numbers", async () => {
  const { walk, t } = await kit();
  const { previewModel } = await load("mods/sh-files/files-model.js");
  const { previewBody } = await load("mods/sh-files/files-preview-view.js");
  const state = globalThis.__herdsidianStubs["gpui-base"].EditorState.new({ value: "alpha\nbeta\n", readonly: true });
  const body = previewBody(t, true, previewModel({ name: "a.js", text: "alpha\nbeta\n", size: 11 }), { state, onMenu() {} });
  assert.ok(has(body, "mx", 12) || walk(body).some((n) => has(n, "mx", 12)), "inset margin");
  const editors = walk(body).filter((n) => n.kind === "editor");
  assert.equal(editors.length, 1);
  assert.equal(editors[0].arg, state);
  const words = textsOf(walk, body);
  for (const w of ["1", "2", "alpha", "beta"]) assert.ok(!words.includes(w), `${w} is drawn by the Editor, not by a row of ours`);
});

test("AC-FILES-3 previewBody: the wrapper of the Editor takes the right click (the Editor itself never reports it)", async () => {
  const { walk, t } = await kit();
  const { previewModel } = await load("mods/sh-files/files-model.js");
  const { previewBody } = await load("mods/sh-files/files-preview-view.js");
  const state = globalThis.__herdsidianStubs["gpui-base"].EditorState.new({ value: "x\n", readonly: true });
  const log = [];
  const body = previewBody(t, true, previewModel({ name: "a.js", text: "x\n", size: 2 }), { state, onMenu: (e, cx) => log.push([e.tag, cx.tag]) });
  const wrapper = walk(body).find((n) => n.kind !== "editor" && callsOf(n, "on_mouse_down").some((a) => a[0] === "right") && walk(n).some((m) => m.kind === "editor"));
  assert.ok(wrapper, "a wrapper with a right-button handler");
  assert.ok(!walk(body).filter((n) => n.kind === "editor").some((n) => callsOf(n, "on_mouse_down").length), "none on the Editor");
  callsOf(wrapper, "on_mouse_down").find((a) => a[0] === "right")[1]({ tag: "e" }, { tag: "cx" });
  assert.deepEqual(log, [["e", "cx"]]);
});

test("edge: previewBody shows 'Binary file' and 'File too large to preview (N MB)' in words, no line numbers", async () => {
  const { walk, t } = await kit();
  const { previewModel } = await load("mods/sh-files/files-model.js");
  const { previewBody } = await load("mods/sh-files/files-preview-view.js");
  const bin = textsOf(walk, previewBody(t, true, previewModel({ name: "x.bin", text: "a\0b", size: 3 })));
  assert.ok(bin.includes("Binary file"));
  const big = textsOf(walk, previewBody(t, true, previewModel({ name: "x.log", text: null, size: 2_500_000 })));
  assert.ok(big.includes("File too large to preview (2.5 MB)"));
  assert.ok(!big.includes("1"));
});

test("AC-FILES-3 previewFooter: 32 px, type and size at the left, the legend 'M modified · U untracked' at the right", async () => {
  const { walk, t } = await kit();
  const { previewModel } = await load("mods/sh-files/files-model.js");
  const { previewFooter } = await load("mods/sh-files/files-preview-view.js");
  const foot = previewFooter(t, previewModel({ name: "SPEC.md", text: "# T\n", size: 5400 }));
  assert.ok(has(foot, "h", 32));
  const words = textsOf(walk, foot);
  assert.ok(words.includes("Markdown · 5.4 kB"));
  assert.ok(words.includes("M modified · U untracked"));
  assert.ok(words.indexOf("Markdown · 5.4 kB") < words.indexOf("M modified · U untracked"));
});

// ---- new file row: the reason is shown in words ----
test("AC-FILES-6 newFileRow shows the reason in words when there is one, and nothing when there is none", async () => {
  const { walk, t } = await kit();
  const { newFileRow } = await load("mods/sh-files/files-tree-view.js");
  const input = globalThis.__herdsidianStubs["gpui-base"].InputState.new({ value: "" });
  const bad = newFileRow(t, true, { input, error: "a.txt already exists", onCreate() {}, onCancel() {} });
  assert.ok(walk(bad).some((n) => n.kind === "input"), "an input field");
  assert.ok(textsOf(walk, bad).includes("a.txt already exists"));
  const ok = newFileRow(t, true, { input, error: null, onCreate() {}, onCancel() {} });
  assert.ok(!textsOf(walk, ok).some((s) => /already exists|cannot|Name the file/i.test(s)));
});

// ---- R4: closed colors ----
test("R4 the views use only theme names of the closed list: no background, no ansi slot, no hex", async () => {
  const { walk, t, tokens } = await kit();
  const { previewModel } = await load("mods/sh-files/files-model.js");
  const tv = await load("mods/sh-files/files-tree-view.js");
  const pv = await load("mods/sh-files/files-preview-view.js");
  const input = globalThis.__herdsidianStubs["gpui-base"].InputState.new({ value: "" });
  const model = previewModel({ name: "S.md", text: "# T\nx\n", size: 6 });
  // R32 (AC-B2-UI-4, AC-B2-FILES-2): the preview parts are previewButtons (the section header's buttons) and previewBody with the Editor.
  const state = globalThis.__herdsidianStubs["gpui-base"].EditorState.new({ value: "# T\nx\n", readonly: true });
  const edit = { state, onMenu() {} };
  const parts = [
    tv.filesHeader(t, { folder: "proj" }),
    ...tv.treeButtons(t, { onNew() {}, onCollapse() {}, newReason: null }), // R32 (AC-B3-UI-2)
    tv.treeList(t, rowsOf(), { onToggle() {}, onSelect() {} }),
    tv.newFileRow(t, true, { input, error: "x", onCreate() {}, onCancel() {} }),
    ...pv.previewButtons(t, { onCopy() {}, onSend() {}, sendReason: "No agent running", onEdit() {}, editing: true, editReason: null, onSave() {}, edited: true }),
    pv.previewBody(t, true, model, edit), pv.previewBody(t, false, model, edit), pv.previewFooter(t, model),
  ];
  const used = new Set();
  for (const part of parts) for (const n of walk(part)) for (const [name, args] of n.calls) {
    if (!["text_color", "bg", "border_color"].includes(name)) continue;
    assert.equal(typeof args[0], "string", `${name} gets a theme color`);
    assert.match(args[0], /^c:/, `${name} ${args[0]} is read from the theme, not a literal`);
    used.add(args[0].slice(2));
  }
  assert.ok(used.size > 0);
  for (const name of used) assert.ok(tokens.COLORS.includes(name), `${name} is in COLORS`);
});

// ---- the module, rendered with the stubbed host ----
test("AC-FILES-1 the module shows the header with 'Files' and the folder name of the focused space", async () => {
  reset();
  const { out, walk, findById } = await boot();
  const words = textsOf(walk, out);
  assert.ok(words.includes("Files"));
  assert.ok(words.includes("proj"));
  assert.ok(findById(out, "files-new") && findById(out, "files-collapse"));
});

test("AC-MOD-4 the module is one card: radius 8, 1 px border, 44 px header", async () => {
  reset();
  const { out } = await boot();
  assert.ok(has(out, "rounded", 8), "radius 8");
  assert.ok(has(out, "border", 1), "1 px border");
  assert.ok(has(out, "border_color", "c:border"));
  const { walk } = stubs;
  assert.ok(walk(out).some((n) => has(n, "h", 44)), "a 44 px header");
});

test("edge: no focused space says 'No folder for this space' and the header stays", async () => {
  reset();
  world.spaces = [];
  const { out, walk, findById } = await boot();
  assert.ok(textsOf(walk, out).includes("No folder for this space"));
  assert.ok(textsOf(walk, out).includes("Files"));
  // R32 (AC-B3-UI-2): New file lives in the Tree section header; with no folder there is no tree, so the module header has no button.
  assert.equal(findById(out, "files-new"), null);
});

test("AC-FILES-2 in a git repo a modified file shows M and an untracked file shows U at the right of its row", async () => {
  reset();
  world.status = " M a.js\0?? b.js\0";
  const { out, walk, findById } = await boot();
  const marks = (id) => walk(findById(out, id)).flatMap((n) => n.kids.filter((c) => c === "M" || c === "U"));
  assert.deepEqual(marks("file-a.js"), ["M"]);
  assert.deepEqual(marks("file-b.js"), ["U"]);
  assert.deepEqual(marks("file-src"), []);
});

test("edge: a folder that is not a git repo shows the tree without marks and without a repo message", async () => {
  reset();
  world.repo = false;
  const { out, walk, findById } = await boot();
  assert.ok(findById(out, "file-a.js") && findById(out, "file-src"), "the tree shows");
  const words = textsOf(walk, out);
  assert.ok(!words.includes("Not a git repository"));
  assert.ok(!words.includes("M") && !words.includes("U"));
});

test("edge: an empty folder says 'Empty folder' in words", async () => {
  reset();
  world.listings = { "/work/proj": "" };
  const { out, walk } = await boot();
  assert.ok(textsOf(walk, out).includes("Empty folder"));
});

test("AC-FILES-3 a click on a file keeps the tree and shows the preview with line numbers, type and size, and the legend", async () => {
  reset();
  const { out, draw, cx, walk, findById } = await boot();
  findById(out, "file-a.js").onClick({}, cx);
  const next = await draw();
  assert.ok(findById(next, "file-a.js") && findById(next, "file-src"), "the tree stays");
  const words = textsOf(walk, next);
  // R32 (AC-B2-FILES-2): the numbered lines are drawn by Herdr's Editor now; the footer still shows type, size and legend.
  for (const w of ["JavaScript · 12 B", "M modified · U untracked"]) assert.ok(words.includes(w), w);
  assert.ok(walk(next).some((n) => n.kind === "editor"), "the Editor is drawn for the selected file");
});

test("AC-FILES-4 Copy path puts the absolute path of the selected file on the clipboard", async () => {
  reset();
  const { out, draw, cx, findById } = await boot();
  findById(out, "file-a.js").onClick({}, cx);
  const next = await draw();
  findById(next, "files-copy-path").onClick({}, cx);
  assert.deepEqual(cx.clipboard, ["/work/proj/a.js"]);
});

test("AC-FILES-5 a folder opens on click and Collapse all closes every folder again", async () => {
  reset();
  const { out, draw, cx, findById } = await boot();
  assert.equal(findById(out, "file-src/inner.js"), null, "closed at the start");
  findById(out, "file-src").onClick({}, cx);
  const opened = await draw();
  assert.ok(findById(opened, "file-src/inner.js"), "the folder opened");
  findById(opened, "files-collapse").onClick({}, cx);
  const closed = await draw();
  assert.equal(findById(closed, "file-src/inner.js"), null, "every folder closed");
  assert.ok(findById(closed, "file-src"), "the folder row stays");
});

test("AC-MOD-5 Send to agent is disabled without an agent: 70 % opacity and nothing is copied", async () => {
  reset();
  const { out, draw, cx, findById } = await boot();
  findById(out, "file-a.js").onClick({}, cx);
  const next = await draw();
  const send = findById(next, "files-send");
  assert.ok(has(send, "opacity", 0.7));
  send.onClick?.({}, cx);
  assert.deepEqual(cx.clipboard, []);
});

test("AC-MOD-5 Send to agent with a focused agent copies the path of the selected file with one trailing space and no newline", async () => {
  reset();
  world.agents = [{ address: "t1", focused: true, space: "s1", pane: "p9", program: { key: "claude", name: "claude" } }];
  const { out, draw, cx, findById } = await boot();
  findById(out, "file-a.js").onClick({}, cx);
  const next = await draw();
  assert.ok(!has(findById(next, "files-send"), "opacity", 0.7));
  findById(next, "files-send").onClick({}, cx);
  assert.deepEqual(cx.clipboard, ["@/work/proj/a.js "]);
});

// ---- R22: remote spaces (the focused space has a machine) ----
test("R22 treeButtons: a newReason disables New file (70 % opacity, the reason in the tooltip, the click does nothing)", async () => {
  const { t } = await kit();
  const { treeButtons } = await load("mods/sh-files/files-tree-view.js");
  const log = [];
  const b = buttonsOf(treeButtons(t, { onNew: () => log.push("new"), onCollapse() {}, newReason: "Works on this Mac only" }))["files-new"];
  assert.ok(has(b, "opacity", 0.7));
  assert.ok(callsOf(b, "tooltip").some(([tip]) => String(tip).includes("Works on this Mac only")));
  b.onClick?.({}, {});
  assert.deepEqual(log, []);
  const live = buttonsOf(treeButtons(t, { onNew: () => log.push("new"), onCollapse() {}, newReason: null }))["files-new"];
  assert.ok(!has(live, "opacity", 0.7));
});

test("R22 a remote space shows 'Works on this Mac only', reads no local path, and New file is disabled", async () => {
  reset();
  world.spaces = [{ id: "s1", active: true, folder: "/work/proj", machine: "devbox" }];
  const { out, draw, cx, walk, findById } = await boot();
  assert.ok(textsOf(walk, out).includes("Works on this Mac only"));
  assert.ok(textsOf(walk, out).includes("Files"), "the header stays");
  assert.deepEqual(world.calls, [], "no listing, no git: the local path is never read");
  assert.equal(findById(out, "file-a.js"), null);
  // R32 (AC-B3-UI-2): no tree is drawn in a remote space, so New file is absent (or, if drawn, disabled) and nothing opens.
  const b = findById(out, "files-new");
  assert.ok(!b || has(b, "opacity", 0.7));
  b?.onClick?.({}, cx);
  const next = await draw();
  assert.ok(!walk(next).some((n) => n.kind === "input"), "no name field opens");
  assert.deepEqual(world.calls, []);
});

// ---- R22: the folder watch ----
test("R22 one watch follows the folder: several renders start it once", async () => {
  reset();
  const { draw } = await boot();
  await draw(); await draw();
  assert.equal(watchesOf("/work/proj"), 1);
});

test("R22 watch: batches inside .git/objects, node_modules or dist do not refresh the tree", async () => {
  reset();
  const { emit, fireDebounce } = await boot();
  const base = listings("/work/proj");
  for (const path of ["/work/proj/.git/objects/ab/cdef", "/work/proj/node_modules/x/y.js", "/work/proj/dist/a.js"]) await emit("/work/proj", [path]);
  await fireDebounce();
  assert.equal(listings("/work/proj"), base);
});

test("R22 watch: a change in the tree or .git/index refreshes once, after the quiet period", async () => {
  reset();
  const { emit, fireDebounce } = await boot();
  const base = listings("/work/proj");
  await emit("/work/proj", ["/work/proj/src/a.js"]);
  assert.equal(listings("/work/proj"), base, "not at once: it waits for the quiet period");
  await fireDebounce();
  assert.equal(listings("/work/proj"), base + 1);
  await emit("/work/proj", ["/work/proj/.git/index"]);
  await fireDebounce();
  assert.equal(listings("/work/proj"), base + 2, ".git/index changes the marks");
});

test("R22 watch: a burst of relevant batches is one refresh", async () => {
  reset();
  const { emit, fireDebounce } = await boot();
  const base = listings("/work/proj");
  for (const p of ["a.js", "b.js", "src/c.js", "d.js"]) await emit("/work/proj", [`/work/proj/${p}`]);
  assert.equal(listings("/work/proj"), base, "still waiting");
  await fireDebounce();
  assert.equal(listings("/work/proj"), base + 1);
});

test("R22 watch: on a folder switch the old watch is cancelled and the new folder is watched once", async () => {
  reset();
  world.listings["/work/other"] = "f\0z.js\0";
  const { emit, fireDebounce, draw } = await boot();
  world.spaces = [{ id: "s2", active: true, folder: "/work/other" }];
  await draw();
  await draw();
  assert.equal(watchesOf("/work/other"), 1, "the new folder has one watch");
  const before = listings("/work/proj");
  await emit("/work/proj", ["/work/proj/src/a.js"]);
  await fireDebounce();
  assert.equal(listings("/work/proj"), before, "the old folder is not read again");
  assert.equal(watchesOf("/work/proj"), 1, "the old watch is not started again");
  const other = listings("/work/other");
  await emit("/work/other", ["/work/other/z.js"]);
  await fireDebounce();
  assert.equal(listings("/work/other"), other + 1, "the new watch works");
});

// ---- R22: polls only while shown ----
test("R22 poll: runs while Files is the shown child of side-body and side-panel is visible", async () => {
  reset();
  world.layout = sideLayout({ hidden: false, active: "files" });
  const { tick } = await boot();
  const base = listings("/work/proj");
  await tick();
  assert.equal(listings("/work/proj"), base + 1);
});

test("R22 poll: does not run while another module is the shown child", async () => {
  reset();
  world.layout = sideLayout({ hidden: false, active: "search" });
  const { tick } = await boot();
  const base = listings("/work/proj");
  await tick();
  await tick();
  assert.equal(listings("/work/proj"), base);
});

test("R22 poll: does not run while side-panel is hidden", async () => {
  reset();
  world.layout = sideLayout({ hidden: true, active: "files" });
  const { tick } = await boot();
  const base = listings("/work/proj");
  await tick();
  assert.equal(listings("/work/proj"), base);
});

// ---- R22: io reads ----
const GIT_TOP = { code: 0, stdout: "/r\n", stderr: "" };

test("R22 readMarks: above UNTRACKED_LIMIT untracked entries git status is read again with --untracked-files=normal", async () => {
  const { state } = await kit();
  const { UNTRACKED_LIMIT } = await load("lib/changes.js");
  const io = await load("mods/sh-files/files-io.js");
  const statuses = [];
  state.exec = async (cmd, args) => {
    if (args.includes("rev-parse")) return GIT_TOP;
    statuses.push(args);
    if (args.includes("--untracked-files=normal")) return { code: 0, stdout: " M a.js\0?? bigdir/\0", stderr: "" };
    return { code: 0, stdout: Array.from({ length: UNTRACKED_LIMIT + 1 }, (_, i) => `?? u${i}`).join("\0") + "\0 M a.js\0", stderr: "" };
  };
  const marks = await io.readMarks("/r");
  assert.equal(statuses.length, 2);
  assert.ok(statuses[0].includes("--untracked-files=all"));
  assert.ok(statuses[1].includes("--untracked-files=normal"));
  assert.equal(marks["/r/a.js"], "M");
  assert.equal(marks["/r/u0"], undefined, "the huge answer is dropped");
});

test("R22 readMarks: at exactly UNTRACKED_LIMIT untracked entries the first read is kept", async () => {
  const { state } = await kit();
  const { UNTRACKED_LIMIT } = await load("lib/changes.js");
  const io = await load("mods/sh-files/files-io.js");
  let statuses = 0;
  state.exec = async (cmd, args) => {
    if (args.includes("rev-parse")) return GIT_TOP;
    statuses++;
    return { code: 0, stdout: Array.from({ length: UNTRACKED_LIMIT }, (_, i) => `?? u${i}`).join("\0") + "\0", stderr: "" };
  };
  await io.readMarks("/r");
  assert.equal(statuses, 1);
});

// Herdr's readTextFile returns at most 1 MiB of BYTES of a bigger file, so the text of a 5 MB file is 1,048,576 long.
const HERDR_READ_CAP = 1_048_576;
const herdrRead = (bytes) => async () => "x".repeat(Math.min(bytes, HERDR_READ_CAP));

test("R24 readMarks: the untracked fallback is remembered per root; the next read is ONE status call with normal", async () => {
  const { state } = await kit();
  const { UNTRACKED_LIMIT } = await load("lib/changes.js");
  const io = await load("mods/sh-files/files-io.js");
  const statuses = [];
  state.exec = async (cmd, args) => {
    if (args.includes("rev-parse")) return { code: 0, stdout: "/big\n", stderr: "" };
    statuses.push(args);
    if (args.includes("--untracked-files=normal")) return { code: 0, stdout: " M a.js\0", stderr: "" };
    return { code: 0, stdout: Array.from({ length: UNTRACKED_LIMIT + 1 }, (_, i) => `?? u${i}`).join("\0") + "\0", stderr: "" };
  };
  await io.readMarks("/big");
  assert.equal(statuses.length, 2, "the first read goes all, then normal");
  for (let poll = 0; poll < 3; poll++) {
    statuses.length = 0;
    const marks = await io.readMarks("/big");
    assert.equal(statuses.length, 1, `poll ${poll + 1}: one status call`);
    assert.ok(statuses[0].includes("--untracked-files=normal"));
    assert.equal(marks["/big/a.js"], "M");
  }
});

test("R24 readMarks: another root is not affected by the fallback of a big one", async () => {
  const { state } = await kit();
  const { UNTRACKED_LIMIT } = await load("lib/changes.js");
  const io = await load("mods/sh-files/files-io.js");
  const modes = [];
  state.exec = async (cmd, args) => {
    if (args.includes("rev-parse")) return { code: 0, stdout: `${args[1]}\n`, stderr: "" };
    modes.push([args[args.indexOf("-C") + 1], args.find((a) => a.startsWith("--untracked-files="))]);
    const big = args.includes("/huge") && args.includes("--untracked-files=all");
    return { code: 0, stdout: big ? Array.from({ length: UNTRACKED_LIMIT + 1 }, (_, i) => `?? u${i}`).join("\0") + "\0" : " M a.js\0", stderr: "" };
  };
  await io.readMarks("/huge");
  modes.length = 0;
  await io.readMarks("/small");
  assert.deepEqual(modes, [["/small", "--untracked-files=all"]]);
});

test("R24 watch: a watch-driven refresh does not run while Files is not shown", async () => {
  reset();
  world.layout = sideLayout({ hidden: false, active: "search" });
  const { emit, fireDebounce } = await boot();
  const base = listings("/work/proj");
  await emit("/work/proj", ["/work/proj/src/a.js"]);
  await fireDebounce();
  assert.equal(listings("/work/proj"), base);
});

test("R24 watch: a watch-driven refresh does not run while side-panel is hidden", async () => {
  reset();
  world.layout = sideLayout({ hidden: true, active: "files" });
  const { emit, fireDebounce } = await boot();
  const base = listings("/work/proj");
  await emit("/work/proj", ["/work/proj/src/a.js"]);
  await fireDebounce();
  assert.equal(listings("/work/proj"), base);
});

test("R22 readFile: a 5 MB file read at Herdr's 1 MiB cap still gets its size from a stat call (5.0 MB)", async () => {
  const { state } = await kit();
  const io = await load("mods/sh-files/files-io.js");
  const model = await load("mods/sh-files/files-model.js");
  state.readTextFile = herdrRead(5_000_000);
  const asked = [];
  state.exec = async (cmd, args) => { asked.push([cmd, args]); return { code: 0, stdout: "5000000\n", stderr: "" }; };
  const out = await io.readFile("/r/big.log");
  assert.equal(out.size, 5_000_000);
  assert.ok(asked.some(([, args]) => args.includes("/r/big.log")), "the stat names the file");
  assert.equal(model.previewModel({ name: "big.log", text: out.text, size: out.size }).message, "File too large to preview (5.0 MB)");
});

test("R22 readFile: a failed stat on a big file falls back to the bytes read (the 1 MiB cap) and does not throw", async () => {
  const { state } = await kit();
  const io = await load("mods/sh-files/files-io.js");
  state.readTextFile = herdrRead(5_000_000);
  state.exec = async () => ({ code: 1, stdout: "", stderr: "no" });
  const out = await io.readFile("/r/big.log");
  assert.equal(out.size, HERDR_READ_CAP);
});

test("R24 readFile: a file of exactly 1 MiB reports 1 MiB (the stat agrees)", async () => {
  const { state } = await kit();
  const io = await load("mods/sh-files/files-io.js");
  state.readTextFile = herdrRead(HERDR_READ_CAP);
  state.exec = async () => ({ code: 0, stdout: `${HERDR_READ_CAP}\n`, stderr: "" });
  assert.equal((await io.readFile("/r/edge.log")).size, HERDR_READ_CAP);
});

test("R22 readFile: a small file keeps its text length as the size and is not stat-ed", async () => {
  const { state } = await kit();
  const io = await load("mods/sh-files/files-io.js");
  state.readTextFile = async () => "hello\n";
  let asked = 0;
  state.exec = async () => { asked++; return { code: 0, stdout: "999999\n", stderr: "" }; };
  assert.equal((await io.readFile("/r/a.js")).size, 6);
  assert.equal(asked, 0);
});

test("R22 files-io no longer exports byteLength", async () => {
  await kit();
  const io = await load("mods/sh-files/files-io.js");
  assert.equal("byteLength" in io, false);
});
