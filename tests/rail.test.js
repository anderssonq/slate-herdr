// The right rail, mods/sh-rail (plan 2.4, 3.3): AC-RAIL-1, 3, 5, 6, 8; AC-MOD-4 (Full width key), AC-MOD-7 (status read).
// Assumed contract for the view (the plan does not fix it): default export class Rail extends View, with
// init(props, cx) and render(cx); it draws six clickable nodes top to bottom (Files, Search, Changes, Git, Vault,
// sidebar toggle); each draws one svg file of mods/sh-rail; icon buttons are 32 px (R123), icons 18 px.
// A badge is a text child with the count on the Changes button.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("../", import.meta.url);
const rootPath = root.pathname;
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const MODULES = ["files", "search", "changes", "git", "vault"];
const PATHS = {
  files: "M15 3H10a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8zM15 3v5h5M8 7H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-2",
  search: "M4 11a7 7 0 1 0 14 0a7 7 0 1 0-14 0M21 21l-4.3-4.3",
  changes: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M9 12h6M12 9v6M9 18h6",
  git: "M6 3v12M15 6a3 3 0 1 0 6 0a3 3 0 1 0-6 0M3 18a3 3 0 1 0 6 0a3 3 0 1 0-6 0M18 9a9 9 0 0 1-9 9",
  vault: "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8.5 12a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0M12 8.5v-2M12 17.5v-2M8.5 12h-2M17.5 12h-2",
  // The sidebar toggle path is the one of design/rail-reference.html (the spec text has no path for it).
  toggle: "M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM15 4v16",
};
const ORDER = [...MODULES, "toggle"];
const HIDE = ["layout.hide", { id: "side-panel" }];
const SHOW = ["layout.show", { id: "side-panel" }];
const select = (child) => ["layout.select", { stack: "side-body", child }];

const tree = ({ hidden = false, active = "files", full = false, px = 348 } = {}) => ({
  id: "root", type: "row",
  children: [
    { id: "sidebar", type: "column", children: [] },
    { id: "work", type: "column", hidden: full, children: [] },
    { id: "side-panel", type: "row", hidden, size: { px }, children: [
      { id: "side-body", type: "stack", active, children: MODULES.map((id) => ({ id, type: "block" })) },
      { id: "side-gutter", type: "row", children: [] },
    ] },
    { id: "rail", type: "block" },
  ],
});

// Loads the stubs (a theme whose every name answers "c:<name>"), then the rail.
// themeNow and focusedNow let a test change what theme() and focused() answer after the mod was loaded.
let themeNow = null, focusedNow = null, windowNow = { platform: "macos" }, spacesNow = [];
async function kit() {
  const stubs = await load("tests/support/mod-stubs.js");
  windowNow = { platform: "macos" }; spacesNow = [];
  globalThis.__herdsidianStubs.herdr.window = () => windowNow;
  globalThis.__herdsidianStubs.herdr.spaces = () => spacesNow;
  const named = new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
  const h = globalThis.__herdsidianStubs.herdr;
  h.theme = () => themeNow ?? named;
  h.focused = () => focusedNow;
  h.appHome = () => "/fake/app-home";
  h.checking = () => false;
  const { default: Rail } = await load("mods/sh-rail/main.js");
  return { ...stubs, Rail };
}

// Renders the rail over a layout. `commands` are delivered to nextCommand() before init, as a key would.
async function draw({ layout = tree(), commands = [], shared = {} } = {}) {
  const k = await kit();
  themeNow = null; focusedNow = null;
  k.state.layout = layout;
  k.state.commands = [...commands];
  k.state.runs = [];
  k.state.shared = { ...shared };
  const view = new k.Rail(), cx = k.fakeCx();
  view.init({}, cx);
  await k.settle();
  const out = view.render(cx);
  const buttons = k.walk(out).filter((n) => /^rail-/.test(n.nodeId ?? ""));
  return { ...k, view, cx, out, buttons, redraw: () => view.render(cx) };
}

// A click on the i-th rail button (R47). A module button has no on_click: the press stores it and the window mouse up on the
// rail root runs the click. The toggle (index 5) keeps its on_click.
function pressButton(d, i) {
  const node = d.buttons[i];
  if (i === 5) { node.onClick({}, d.cx); return; }
  const fn = (target, name) => target.calls.find(([n]) => n === name)?.[1].find((x) => typeof x === "function");
  const pos = { x: 24, y: 100 + i * 44 };
  const down = fn(node, "on_mouse_down"), up = fn(d.out, "on_window_mouse_up");
  assert.ok(down, `button ${i} has on_mouse_down`);
  assert.ok(up, "the rail root has on_window_mouse_up");
  down({ position: pos, button: "left", click_count: 1, pressed_button: "left" }, d.cx);
  up({ position: pos, button: "left", click_count: 1 }, d.cx);
}

const callsOf = (node, name) => node.calls.filter(([n]) => n === name).map(([, a]) => a);
const has = (node, name, ...args) => callsOf(node, name).some((a) => JSON.stringify(a) === JSON.stringify(args));
const sized = (node, n) => has(node, "size", n) || (has(node, "h", n) && has(node, "w", n));
const noSet = (runs) => assert.equal(runs.some(([name]) => name === "layout.set"), false);

function svgFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...svgFiles(p));
    else if (name.endsWith(".svg")) out.push(p);
  }
  return out;
}

test("AC-RAIL-1 the mod folder holds one SVG file per icon with the section 5 path (24 x 24, stroke 1.5, round, no fill)", () => {
  let files;
  try { files = svgFiles(join(rootPath, "mods/sh-rail")); } catch (e) { throw new Error(`cannot read mods/sh-rail: ${e.message}`); }
  const texts = files.map((f) => readFileSync(f, "utf8"));
  for (const name of ORDER) {
    const hit = texts.find((s) => s.includes(`d="${PATHS[name]}"`));
    assert.ok(hit, `an svg file in mods/sh-rail has the ${name} path`);
    assert.match(hit, /viewBox="0 0 24 24"/, name);
    assert.match(hit, /stroke-width="1\.5"/, name);
    assert.match(hit, /stroke-linecap="round"/, name);
    assert.match(hit, /fill="none"/, name);
  }
});

test("AC-RAIL-1 the rail draws five module buttons then the toggle, in the order Files, Search, Changes, Git, Vault", async () => {
  const { buttons, out, walk } = await draw();
  assert.equal(buttons.length, 6);
  const used = walk(out).filter((n) => n.kind === "svg").map((n) => n.arg);
  assert.equal(used.length, 6);
  ORDER.forEach((name, i) => {
    const file = readFileSync(join(rootPath, used[i]), "utf8");
    assert.ok(file.includes(`d="${PATHS[name]}"`), `${i + 1}th icon is ${name}`);
  });
});

test("AC-RAIL-1 R123 buttons are 32 px and icons 18 px", async () => {
  const { buttons, walk } = await draw();
  for (const b of buttons) {
    assert.ok(sized(b, 32), "button 32 x 32");
    const icon = walk(b).find((n) => n.kind === "svg");
    assert.ok(icon && has(icon, "size", 18), "icon 18");
  }
});

test("AC-RAIL-3 a click on a module button when the panel is hidden runs select then show, in that turn", async () => {
  for (const [i, m] of MODULES.entries()) {
    const d = await draw({ layout: tree({ hidden: true, active: "files" }) });
    pressButton(d, i);
    assert.deepEqual(d.state.runs, [select(m), SHOW], m);
    noSet(d.state.runs);
  }
});

test("AC-RAIL-3 a click on the shown module hides side-panel", async () => {
  for (const [i, m] of MODULES.entries()) {
    const d = await draw({ layout: tree({ hidden: false, active: m }) });
    pressButton(d, i);
    assert.deepEqual(d.state.runs, [HIDE], m);
  }
});

test("AC-RAIL-3 a click on another module when the panel is shown only selects it", async () => {
  const d = await draw({ layout: tree({ hidden: false, active: "files" }) });
  pressButton(d, 3);
  assert.deepEqual(d.state.runs, [select("git")]);
});

test("AC-RAIL-3 the rail keeps no copy of the state: after Herdr applies a click, the next click reads layout() again", async () => {
  const d = await draw({ layout: tree({ hidden: true, active: "files" }) });
  pressButton(d, 2);
  assert.deepEqual(d.state.runs, [select("changes"), SHOW]);
  d.state.runs = [];
  d.state.layout = tree({ hidden: false, active: "changes" });
  pressButton(d, 2);
  assert.deepEqual(d.state.runs, [HIDE]);
});

test("AC-RAIL-5 shown on M: only M's button has fill raised and a foreground icon; the others have muted icons", async () => {
  for (const [i, m] of MODULES.entries()) {
    const d = await draw({ layout: tree({ hidden: false, active: m }) });
    MODULES.forEach((_n, j) => {
      const icon = d.walk(d.buttons[j]).find((n) => n.kind === "svg");
      const fill = JSON.stringify(d.buttons[j].calls);
      if (j === i) {
        assert.ok(fill.includes("c:raised"), `${m} raised`);
        assert.ok(JSON.stringify([...icon.calls, ...d.buttons[j].calls]).includes("c:foreground"), `${m} foreground icon`);
      } else {
        assert.equal(fill.includes("c:raised"), false, `button ${j} not filled while ${m} is shown`);
        assert.ok(JSON.stringify([...icon.calls, ...d.buttons[j].calls]).includes("c:muted"), `button ${j} muted icon`);
      }
    });
  }
});

test("AC-RAIL-5 panel hidden: no module button has the active fill", async () => {
  const d = await draw({ layout: tree({ hidden: true, active: "git" }) });
  for (const b of d.buttons.slice(0, 5)) assert.equal(JSON.stringify(b.calls).includes("c:raised"), false);
});

test("AC-RAIL-8 the toggle button runs one layout.toggle on side-panel and leaves the module alone", async () => {
  for (const hidden of [true, false]) {
    const d = await draw({ layout: tree({ hidden, active: "vault" }) });
    pressButton(d, 5);
    assert.deepEqual(d.state.runs, [["layout.toggle", { id: "side-panel" }]], `hidden=${hidden}`);
  }
});

test("AC-RAIL-8 the toggle command (nextCommand) gives the same route as the toggle button", async () => {
  for (const hidden of [true, false]) {
    const d = await draw({ layout: tree({ hidden, active: "search" }), commands: ["toggle"] });
    assert.deepEqual(d.state.runs, [["layout.toggle", { id: "side-panel" }]], `hidden=${hidden}`);
  }
});

test("AC-RAIL-8 the toggle while full width leaves full width, then hides", async () => {
  const d = await draw({ layout: tree({ full: true, px: 900 }), shared: { "slate-herdr.full": { px: 400 } }, commands: ["toggle"] });
  assert.deepEqual(d.state.runs, [["layout.show", { id: "work" }], ["layout.resize", { id: "side-panel", px: 400 }], HIDE]);
});

test("AC-MOD-4 the full command widens the panel: resize weight 1, hide work, record the px", async () => {
  const d = await draw({ layout: tree({ px: 348 }), commands: ["full"] });
  assert.deepEqual(d.state.runs, [["layout.resize", { id: "side-panel", weight: 1 }], ["layout.hide", { id: "work" }]]);
  assert.deepEqual(d.state.shared["slate-herdr.full"], { px: 348 });
  noSet(d.state.runs);
});

test("AC-MOD-4 the full command a second time (after a restart: tree full, record kept) returns the panel", async () => {
  const d = await draw({ layout: tree({ full: true, px: 900 }), shared: { "slate-herdr.full": { px: 360 } }, commands: ["full"] });
  assert.deepEqual(d.state.runs, [["layout.show", { id: "work" }], ["layout.resize", { id: "side-panel", px: 360 }]]);
  assert.equal(d.state.shared["slate-herdr.full"] ?? null, null);
});

test("AC-RAIL-3 an unknown command does nothing", async () => {
  const d = await draw({ commands: ["nope"] });
  assert.deepEqual(d.state.runs, []);
});

test("AC-RAIL-3 the rail source never calls layout.set and never touches layouts/.state", () => {
  const dir = join(rootPath, "mods/sh-rail");
  let names;
  try { names = readdirSync(dir).filter((n) => n.endsWith(".js")); } catch (e) { throw new Error(`cannot read mods/sh-rail: ${e.message}`); }
  assert.ok(names.includes("main.js"));
  for (const n of names) assert.doesNotMatch(readFileSync(join(dir, n), "utf8"), /layout\.set|layouts\/\.state/, n);
});

// AC-RAIL-6 and AC-MOD-7: mods/sh-rail/badge.js (pure).
test("AC-RAIL-6 countOf counts the changed files of a porcelain v1 -z status (one entry per NUL)", async () => {
  const { countOf } = await load("mods/sh-rail/badge.js");
  assert.equal(countOf("M  a.js\0 M b.js\0?? c.js\0"), 3);
  assert.equal(countOf("A  one\0"), 1);
  assert.equal(countOf("UU conflict.js\0"), 1);
});

test("AC-RAIL-6 countOf gives 0 for a clean repo, no output, or an error (no repo): no pill", async () => {
  const { countOf } = await load("mods/sh-rail/badge.js");
  for (const out of ["", "\0", undefined, null]) assert.equal(countOf(out), 0, String(out));
});

test("AC-RAIL-6 countOf counts a name with a space or a newline once", async () => {
  const { countOf } = await load("mods/sh-rail/badge.js");
  assert.equal(countOf("?? my file.js\0?? a\nb.js\0"), 2);
});

// R27/R28: the badge counts what the Changes header counts: every untracked file, renames detected, no --branch.
test("AC-MOD-7 statusArgs: no optional locks, fsmonitor off, porcelain v1 -z, all untracked files, renames detected, for the root", async () => {
  const { statusArgs } = await load("mods/sh-rail/badge.js");
  assert.deepEqual(statusArgs("/work/repo"), ["--no-optional-locks", "-c", "core.fsmonitor=false", "-C", "/work/repo", "status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  assert.deepEqual(statusArgs("/work/repo", "normal").slice(-1), ["--untracked-files=normal"]);
  assert.equal(statusArgs("/r").includes("--no-renames"), false);
  assert.equal(statusArgs("/r").includes("--branch"), false);
});

test("AC-MOD-7 statusArgs holds only read options (no add, no commit, no refresh)", async () => {
  const { statusArgs } = await load("mods/sh-rail/badge.js");
  const args = statusArgs("/r");
  for (const bad of ["add", "commit", "reset", "checkout", "--refresh", "-uall"]) assert.equal(args.includes(bad), false, bad);
  assert.ok(args.indexOf("--no-optional-locks") < args.indexOf("status"));
});

test("AC-RAIL-6 badge.js is pure: no herdr or gpui import", () => {
  let src;
  try { src = readFileSync(join(rootPath, "mods/sh-rail/badge.js"), "utf8"); } catch (e) { throw new Error(`cannot load mods/sh-rail/badge.js: ${e.message}`); }
  assert.doesNotMatch(src, /from\s+"(herdr|gpui-kit|gpui-base)"/);
});

// ---- Opus review of Wave A ----

const DARK_THEME = { canvas: "#14120B", foreground: "#EDECEC", raised: "#2D2B26", hover: "#2D2B26", muted: "#969592", solid: "#EDECEC", solid_foreground: "#14120B" };
const STALE = "#F1F1F1D6";
const glassTree = (color) => {
  const t = tree();
  for (const node of t.children) if (["sidebar", "work", "side-panel", "rail"].includes(node.id)) node.background = color;
  return t;
};
const layoutText = (color) => JSON.stringify(glassTree(color), null, 2);

// A rail over a layout file in the fake file system. `writes` records each write attempt; the first `failFirst` throw.
async function glassRail({ name = "slate-herdr", failFirst = 0 } = {}) {
  const k = await kit();
  themeNow = DARK_THEME; focusedNow = null;
  k.state.layout = glassTree(STALE);
  k.state.commands = [];
  k.state.runs = [];
  k.state.shared = { layout: name };
  const path = `/fake/app-home/layouts/${name}.json`;
  k.state.files = { [path]: layoutText(STALE) };
  const writes = [];
  k.state.writeTextFile = async (p, text, expected) => {
    writes.push(p);
    if (writes.length <= failFirst) throw new Error("stale snapshot");
    if (k.state.files[p] !== expected) throw new Error("stale snapshot");
    k.state.files[p] = text;
  };
  const view = new k.Rail(), cx = k.fakeCx();
  view.init({}, cx);
  return { ...k, view, cx, writes, path };
}

test("AC-FND-4 rail glass sync: a failed write is tried again on the next render (the synced marker is set only after success)", async () => {
  const g = await glassRail({ failFirst: 1 });
  g.view.render(g.cx); await g.settle();
  assert.equal(g.writes.length, 1, "first attempt");
  g.view.render(g.cx); await g.settle();
  assert.equal(g.writes.length, 2, "second render tries again although the appearance did not change");
  assert.match(g.state.files[g.path], /#14120Bbd/i);
});

test("AC-FND-4 rail glass sync: after a good write and a reloaded layout, no more writes", async () => {
  const g = await glassRail();
  g.view.render(g.cx); await g.settle();
  assert.equal(g.writes.length, 1);
  g.state.layout = glassTree("#14120Bbd");
  g.view.render(g.cx); await g.settle();
  g.view.render(g.cx); await g.settle();
  assert.equal(g.writes.length, 1);
});

test("AC-FND-4 rail glass sync: layout() glass fields that differ from the target start a sync again on a later render", async () => {
  const g = await glassRail();
  g.view.render(g.cx); await g.settle();
  assert.equal(g.writes.length, 1);
  // Herdr reloaded an older file: the fields differ from the target again, the appearance is the same.
  g.state.files[g.path] = layoutText(STALE);
  g.state.layout = glassTree(STALE);
  g.view.render(g.cx); await g.settle();
  assert.equal(g.writes.length, 2);
});

test("AC-FND-4 rail glass sync writes to layouts/<shared layout>.json, not a fixed slate-herdr.json", async () => {
  const g = await glassRail({ name: "my-clone" });
  g.view.render(g.cx); await g.settle();
  assert.deepEqual(g.writes, ["/fake/app-home/layouts/my-clone.json"]);
  assert.match(g.state.files["/fake/app-home/layouts/my-clone.json"], /#14120Bbd/i);
  assert.equal("/fake/app-home/layouts/slate-herdr.json" in g.state.files, false);
});

test("AC-RAIL-6 a git status result for an old cwd is dropped when the focused cwd changed during the await", async () => {
  const k = await kit();
  themeNow = null;
  k.state.layout = tree();
  k.state.commands = [];
  k.state.runs = [];
  k.state.shared = {};
  const pending = [];
  k.state.exec = (_cmd, _args, opts) => new Promise((resolve) => pending.push({ cwd: opts?.cwd, resolve }));
  const view = new k.Rail(), cx = k.fakeCx();
  view.init({}, cx);
  focusedNow = { cwd: "/a" };
  view.render(cx);
  focusedNow = { cwd: "/b" };
  view.render(cx);
  assert.equal(pending.length, 2, "one read per cwd");
  pending.find((p) => p.cwd === "/b").resolve({ code: 0, stdout: "" });
  await k.settle();
  pending.find((p) => p.cwd === "/a").resolve({ code: 0, stdout: "M  a\0M  b\0M  c\0" });
  await k.settle();
  const words = k.walk(view.render(cx)).flatMap((n) => n.kids.filter((c) => typeof c === "string"));
  assert.equal(words.includes("3"), false, "the count of /a must not show while /b is focused");
});

test("AC-FND-4 rail glass sync: an unfixable difference is not read again on every render; it retries only when the layout() glass fields or the appearance change", async () => {
  const g = await glassRail();
  const target = "#14120Bbd";
  g.state.files[g.path] = layoutText(target); // the file already equals the target: syncSheet has nothing to write
  let reads = 0;
  g.state.readTextFile = async (p) => { reads++; return g.state.files[p]; };
  for (let i = 0; i < 5; i++) { g.view.render(g.cx); await g.settle(); }
  assert.ok(reads <= 1, `read ${reads} times in 5 renders with the same layout() and appearance`);
  assert.equal(g.writes.length, 0);
  const before = reads;
  g.state.layout = glassTree("#ABCDEF80"); // the glass fields of layout() changed
  g.view.render(g.cx); await g.settle();
  assert.equal(reads, before + 1, "one more read after the layout() glass fields changed");
  g.view.render(g.cx); await g.settle();
  assert.equal(reads, before + 1);
  themeNow = { ...DARK_THEME, canvas: "#F1F1F1", foreground: "#121212" }; // the appearance changed
  g.view.render(g.cx); await g.settle();
  assert.equal(reads, before + 2, "one more read after the appearance changed");
});

// ---- A9 live check: the appearance changes without a render ----

const LIGHT_THEME = { ...DARK_THEME, canvas: "#F1F1F1", foreground: "#121212", solid: "#26251E", solid_foreground: "#F7F7F4" };

function themeMs() {
  const src = readFileSync(join(rootPath, "mods/sh-rail/main.js"), "utf8");
  const m = src.match(/const THEME_MS\s*=\s*(\d+)/);
  assert.ok(m, "mods/sh-rail/main.js defines const THEME_MS");
  return Number(m[1]);
}

// A cx whose sleeps wait until the test lets a tick through.
function tickingCx(k) {
  const cx = k.fakeCx(), sleeping = [];
  cx.sleep = (ms) => new Promise((resolve) => sleeping.push({ ms, resolve }));
  const tick = async (ms) => {
    const now = sleeping.splice(0).filter((s) => { if (s.ms === ms) { s.resolve(); return false; } return true; });
    sleeping.push(...now);
    await k.settle();
  };
  return { cx, tick, sleeping };
}

test("AC-FND-4 THEME_MS is defined in sh-rail main.js and is at most 1000 ms", () => {
  const ms = themeMs();
  assert.ok(ms > 0 && ms <= 1000, `THEME_MS = ${ms}`);
});

test("AC-FND-4 rail glass sync: when theme() turns light without a render, one tick of the theme loop writes the light glass values", async () => {
  const ms = themeMs();
  const k = await kit();
  themeNow = DARK_THEME; focusedNow = null;
  k.state.layout = glassTree(STALE); k.state.commands = []; k.state.runs = []; k.state.shared = { layout: "slate-herdr" };
  const path = "/fake/app-home/layouts/slate-herdr.json";
  k.state.files = { [path]: layoutText(STALE) };
  const writes = [];
  k.state.writeTextFile = async (p, text, expected) => {
    writes.push(text);
    if (k.state.files[p] !== expected) throw new Error("stale snapshot");
    k.state.files[p] = text;
  };
  const t = tickingCx(k);
  const view = new k.Rail();
  view.init({}, t.cx);
  view.render(t.cx); await k.settle();
  assert.equal(writes.length, 1, "dark target written by the first render");
  assert.match(k.state.files[path], /#14120Bbd/i);
  k.state.layout = glassTree("#14120Bbd");
  themeNow = LIGHT_THEME; // the appearance changes; nothing renders the rail
  await t.tick(ms);
  assert.equal(writes.length, 2, "one tick wrote the light target");
  assert.match(k.state.files[path], /#F1F1F1d6/i);
  assert.doesNotMatch(k.state.files[path], /#14120Bbd/i);
});

test("AC-FND-4 rail glass sync: ticks while theme() is unchanged do no I/O (no layout read per tick)", async () => {
  const ms = themeMs();
  const k = await kit();
  themeNow = DARK_THEME; focusedNow = null;
  k.state.layout = glassTree("#14120Bbd"); k.state.commands = []; k.state.runs = []; k.state.shared = { layout: "slate-herdr" };
  const path = "/fake/app-home/layouts/slate-herdr.json";
  k.state.files = { [path]: layoutText("#14120Bbd") };
  let reads = 0;
  k.state.readTextFile = async (p) => { reads++; return k.state.files[p]; };
  const t = tickingCx(k);
  const view = new k.Rail();
  view.init({}, t.cx);
  view.render(t.cx); await k.settle();
  const before = reads;
  for (let i = 0; i < 4; i++) await t.tick(ms);
  assert.equal(reads, before, "no read while the theme did not change");
  assert.ok(t.sleeping.some((s) => s.ms === ms), "the theme loop is still waiting for its next tick");
});

test("AC-FND-4 rail glass sync: an appearance flip while a sync is in flight is not lost; the next tick after it finishes writes the light values", async () => {
  const ms = themeMs();
  const k = await kit();
  themeNow = DARK_THEME; focusedNow = null;
  k.state.layout = glassTree(STALE); k.state.commands = []; k.state.runs = []; k.state.shared = { layout: "slate-herdr" };
  const path = "/fake/app-home/layouts/slate-herdr.json";
  k.state.files = { [path]: layoutText(STALE) };
  const writes = [], release = [];
  k.state.writeTextFile = (p, text, expected) => new Promise((resolve, reject) => {
    writes.push(text);
    release.push(() => {
      if (k.state.files[p] !== expected) return reject(new Error("stale snapshot"));
      k.state.files[p] = text;
      resolve();
    });
  });
  const t = tickingCx(k);
  const view = new k.Rail();
  view.init({}, t.cx);
  view.render(t.cx); await k.settle();
  assert.equal(writes.length, 1, "the dark sync is in flight (its write is pending)");
  themeNow = LIGHT_THEME;
  await t.tick(ms); // the sync is busy: this tick cannot write
  assert.equal(writes.length, 1);
  release[0](); await k.settle(); // the dark write lands
  assert.match(k.state.files[path], /#14120Bbd/i);
  k.state.layout = glassTree("#14120Bbd");
  await t.tick(ms);
  assert.equal(writes.length, 2, "the light target was written after the busy sync ended");
  release[1](); await k.settle();
  assert.match(k.state.files[path], /#F1F1F1d6/i);
});

// ---- R27 / R28: the badge count equals the Changes header count ----

async function gitCount(repo, mode) {
  const { statusArgs, countOf } = await load("mods/sh-rail/badge.js");
  const { execFileSync } = await import("node:child_process");
  const args = mode ? statusArgs(repo.dir, mode) : statusArgs(repo.dir);
  return countOf(execFileSync("git", args, { encoding: "utf8" }));
}

test("AC-RAIL-6 (R27a) an untracked folder with 3 files counts 3 (all untracked files, as Changes lists them)", async () => {
  const { makeRepo } = await load("tests/support/repo-kit.js");
  const repo = makeRepo({ files: { README: "x\n" }, commit: true });
  for (const f of ["new/a.txt", "new/b.txt", "new/c.txt"]) repo.put(f, "text\n");
  assert.equal(await gitCount(repo), 3);
});

test("AC-RAIL-6 (R27b) a staged rename counts 1, not 2 (renames detected; one entry has two NUL fields)", async () => {
  const { makeRepo } = await load("tests/support/repo-kit.js");
  const repo = makeRepo({ files: { "a.txt": "line of text\n".repeat(30) }, commit: true });
  repo.git("mv", "a.txt", "b.txt");
  assert.equal(await gitCount(repo), 1);
});

test("AC-RAIL-6 (R27b) countOf counts entries, not NUL fields: a rename or copy entry is one", async () => {
  const { countOf } = await load("mods/sh-rail/badge.js");
  assert.equal(countOf("R  b.txt\0a.txt\0"), 1);
  assert.equal(countOf("R  b.txt\0a.txt\0 M c.txt\0C  y.txt\0x.txt\0?? d.txt\0"), 4);
  assert.equal(countOf("RM b.txt\0a.txt\0"), 1);
});

// The rail over a fake git. `answer(args)` gives the stdout; every call is recorded as { cwd, mode, resolve }.
async function badgeRail({ visible = false } = {}) {
  const k = await kit();
  themeNow = null; focusedNow = null;
  windowNow = { platform: "macos", visible };
  k.state.layout = tree(); k.state.commands = []; k.state.runs = []; k.state.shared = {};
  const calls = [];
  const t = tickingCx(k);
  return { ...k, calls, t, view: new k.Rail() };
}
const modeOf = (args) => (args.find((a) => a.startsWith("--untracked-files=")) ?? "").split("=")[1];
const badgeWords = (k, view, cx) => k.walk(view.render(cx)).flatMap((n) => n.kids.filter((c) => typeof c === "string"));

test("AC-RAIL-6 (R27c) above UNTRACKED_LIMIT the rail reads normal, shows that count, and keeps normal for the same root", async () => {
  const { UNTRACKED_LIMIT } = await load("lib/changes.js");
  const g = await badgeRail({ visible: true });
  const many = Array.from({ length: UNTRACKED_LIMIT + 1 }, (_v, i) => `?? f${i}.txt\0`).join("");
  g.state.exec = async (_cmd, args) => {
    g.calls.push(modeOf(args));
    return { code: 0, stdout: modeOf(args) === "all" ? many : "?? big/\0?? one.txt\0", stderr: "" };
  };
  g.view.init({}, g.t.cx);
  focusedNow = { cwd: "/r" };
  g.view.render(g.t.cx); await g.settle();
  assert.deepEqual(g.calls, ["all", "normal"], "all first, then the fallback to normal");
  assert.ok(badgeWords(g, g.view, g.t.cx).includes("2"), "the badge shows the normal count");
  g.calls.length = 0;
  await g.t.tick(10000); // the poll loop reads the same root again
  assert.equal(g.calls.includes("all"), false, "sticky: the same root is not read with all again");
  assert.ok(g.calls.includes("normal"));
  assert.ok(badgeWords(g, g.view, g.t.cx).includes("2"));
});

test("AC-RAIL-6 (R28) an older answer for folder A landing after a newer one for A does not change the count (A, B, A)", async () => {
  const g = await badgeRail();
  const pending = [];
  g.state.exec = (_cmd, args, opts) => new Promise((resolve) => pending.push({ cwd: opts?.cwd, resolve, mode: modeOf(args) }));
  g.view.init({}, g.t.cx);
  for (const cwd of ["/a", "/b", "/a"]) { focusedNow = { cwd }; g.view.render(g.t.cx); }
  assert.deepEqual(pending.map((p) => p.cwd), ["/a", "/b", "/a"]);
  pending[2].resolve({ code: 0, stdout: "?? one\0", stderr: "" }); // the newer answer for A: 1
  await g.settle();
  assert.ok(badgeWords(g, g.view, g.t.cx).includes("1"));
  pending[0].resolve({ code: 0, stdout: "?? x\0?? y\0?? z\0", stderr: "" }); // the older answer for A: 3
  pending[1].resolve({ code: 0, stdout: "?? q\0?? r\0", stderr: "" });
  await g.settle();
  const words = badgeWords(g, g.view, g.t.cx);
  assert.ok(words.includes("1"), "the count stays 1");
  assert.equal(words.includes("3"), false);
  assert.equal(words.includes("2"), false);
});

test("AC-RAIL-6 (R28) on a remote space the rail runs no git and shows no count", async () => {
  const g = await badgeRail({ visible: true });
  g.state.exec = async (_cmd, args) => { g.calls.push(args); return { code: 0, stdout: "?? a\0?? b\0", stderr: "" }; };
  spacesNow = [{ id: "s1", machine: null }, { id: "s2", machine: "box" }];
  g.view.init({}, g.t.cx);
  focusedNow = { space: "s1", cwd: "/local" };
  g.view.render(g.t.cx); await g.settle();
  assert.ok(badgeWords(g, g.view, g.t.cx).includes("2"), "a local space shows its count");
  g.calls.length = 0;
  focusedNow = { space: "s2", cwd: "/remote" };
  g.view.render(g.t.cx); await g.settle();
  await g.t.tick(10000);
  assert.deepEqual(g.calls, [], "no git call for the remote space, not even from the poll");
  const words = badgeWords(g, g.view, g.t.cx);
  assert.equal(words.includes("2"), false, "the local count is gone");
});
