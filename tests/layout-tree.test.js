import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { CLEAR } from "./support/themes.js";

const repoUrl = (rel) => new URL(`../${rel}`, import.meta.url);
const layout = () => JSON.parse(readFileSync(repoUrl("layouts/slate-herdr.json"), "utf8"));

const nodes = (n, out = []) => {
  out.push(n);
  for (const c of n.children ?? []) nodes(c, out);
  return out;
};
const find = (tree, id) => nodes(tree).find((n) => n.id === id);
const need = (tree, id) => {
  const n = find(tree, id);
  assert.ok(n, `node "${id}" is missing from layouts/slate-herdr.json`);
  return n;
};
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

const GLASS_IDS = ["sidebar", "work", "side-panel", "rail"];
const MODULES = ["files", "search", "changes", "git", "vault", "subagents", "browser"];
const SHEET_DARK = "#14120BBD";

test("AC-FND-3 the root follows the system appearance with the two theme names", () => {
  assert.deepEqual(layout().theme, { dark: "slate_herdr", light: "slate_herdr_light" });
});

test("AC-FND-4 glass on: the root clears background, colors.background, and keeps the terminal on the pane frame", () => {
  const root = layout();
  assert.equal(root.window_blur, true, "root window_blur must be true");
  assert.equal(root.terminal_opacity, 0, "root terminal_opacity must be 0");
  assert.ok(same(root.background, CLEAR), `root background must be clear (${CLEAR}), got ${root.background}`);
  assert.ok(same(root.colors?.background, CLEAR), `root colors.background must be clear (${CLEAR}), got ${root.colors?.background}`);
});

test("AC-FND-4 glass on: the pane frame of main is filled with surface", () => {
  const main = need(layout(), "main");
  assert.equal(main.content?.pane?.background, "surface");
});

test("AC-FND-4 glass on: the 4 glass nodes (sidebar, work, side-panel, rail) carry the dark sheet #14120BBD", () => {
  const root = layout();
  for (const id of GLASS_IDS) {
    assert.ok(same(need(root, id).background, SHEET_DARK), `${id}.background must be ${SHEET_DARK}, got ${need(root, id).background}`);
  }
});

test("AC-FND-4 glass on: the sheet and the main block hold no own background, and the sheet has no corners or divider", () => {
  const root = layout();
  const sheet = need(root, "sheet");
  assert.ok(!("background" in sheet), "sheet must not have a background (the pane frame draws the fill)");
  assert.ok(!("corners" in sheet), "sheet must not have corners (corners are off with blur)");
  assert.ok(!("divider" in sheet), "sheet must not have a divider");
  assert.ok(!("background" in need(root, "main")), "main must not have a background");
});

test("AC-FND-4 pane frame look: 1 px surface border, radius 8, no header program_background", () => {
  const pane = need(layout(), "main").content.pane;
  assert.deepEqual(pane.border, { width: 1, color: "surface" });
  assert.equal(pane.radius, 8);
  assert.ok(!("program_background" in (pane.header ?? {})), "pane header must not have program_background");
});

test("AC-FND-6 the glass option follows SPEC rule 4: key regex, 2 to 6 choices, default is a choice value", () => {
  const options = layout().options ?? {};
  assert.ok(options.glass, "root.options.glass is missing");
  for (const [key, opt] of Object.entries(options)) {
    assert.match(key, /^[a-z_][a-z0-9_]*$/, `option key ${key}`);
    assert.ok(opt.choices.length >= 2 && opt.choices.length <= 6, `option ${key} has ${opt.choices.length} choices`);
    assert.ok(opt.choices.some((c) => c.value === opt.default), `option ${key} default ${opt.default} is not a choice value`);
  }
  const glass = options.glass;
  assert.equal(glass.kind, "choice");
  assert.equal(glass.label, "Window glass");
  assert.equal(glass.default, "on");
  assert.deepEqual(glass.choices.map((c) => c.value), ["on", "off"]);
});

test("AC-FND-6 glass Off patches root and the 4 glass nodes to the matte chrome, and nothing else", () => {
  const off = layout().options?.glass?.set?.off;
  assert.ok(off, "options.glass.set.off is missing");
  assert.deepEqual(Object.keys(off).sort(), ["root", ...GLASS_IDS].sort());
  for (const [id, patch] of Object.entries(off)) {
    assert.deepEqual(patch, { background: "chrome" }, `glass off patch of ${id} (it must never patch hidden or size)`);
  }
});

test("AC-FND-6 every option set patch names a node that exists in the tree", () => {
  const root = layout();
  const ids = new Set(nodes(root).map((n) => n.id));
  assert.ok(root.options?.glass?.set?.off, "options.glass.set.off is missing, so its node ids cannot be checked");
  for (const [key, opt] of Object.entries(root.options ?? {})) {
    for (const [value, patch] of Object.entries(opt.set ?? {})) {
      for (const id of Object.keys(patch)) assert.ok(ids.has(id), `option ${key}=${value} patches unknown node "${id}"`);
    }
  }
});

test("AC-FND-6 pane_gaps patches only main.content.pane.gap (sheet and panel entries are gone)", () => {
  const set = layout().options?.pane_gaps?.set;
  assert.ok(set, "options.pane_gaps.set is missing");
  for (const n of ["4", "8", "12"]) {
    assert.deepEqual(set[n], { main: { content: { pane: { gap: Number(n) } } } }, `pane_gaps ${n}`);
  }
});

test("AC-FND-7 tabs.content.mod is the clone sh-tabs and the row stays 46 px", () => {
  const tabs = need(layout(), "tabs");
  assert.equal(tabs.content?.mod, "sh-tabs");
  assert.deepEqual(tabs.size, { px: 46 });
});

test("AC-FND-10 there is no panel and no panel-body node, and every id is unique", () => {
  const ids = nodes(layout()).map((n) => n.id);
  assert.ok(!ids.includes("panel"), 'node "panel" must be deleted');
  assert.ok(!ids.includes("panel-body"), 'node "panel-body" must be deleted');
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], "duplicate node ids");
});

test("AC-FND-10 the sheet holds only main", () => {
  assert.deepEqual(need(layout(), "sheet").children.map((c) => c.id), ["main"]);
});

// 2026-12-25: Andersson asked for the sidebar border to move too. Before, only the work/panel one did (05ffc95).
test("AC-FND-10 the sidebar and the work/panel boundaries are draggable; the rail boundary stays fixed", () => {
  const root = layout(), body = need(root, "body"), nested = need(root, "work-panel");
  assert.deepEqual(root.children.map((c) => c.id), ["body", "rail"]);
  assert.equal(root.resizable, false);
  assert.deepEqual(body.children.map((c) => c.id), ["sidebar", "work-panel"]);
  assert.equal(body.resizable, true);
  assert.deepEqual(nested.children.map((c) => c.id), ["work", "side-panel"]);
  assert.equal(nested.resizable, true);
  const { min, max } = need(root, "sidebar");
  assert.deepEqual([min, max], [44, 480]);
});

// R32: "max 900" and "children side-body, side-gutter" are superseded by AC-B2-FULL-3 (ADR-0009): max >= 10000 and the hidden left gutter.
test("AC-FND-10 side-panel is 348 px, min 280, max 10000 (AC-B2-FULL-3), not resizable, shown, padding [8, 0], with the hidden left gutter, side-body and no right gap", () => {
  const panel = need(layout(), "side-panel");
  assert.equal(panel.type, "row");
  assert.deepEqual(panel.size, { px: 348 });
  assert.equal(panel.min, 280);
  assert.ok(panel.max >= 10000, `side-panel.max must be at least 10000, got ${panel.max}`);
  assert.equal(panel.resizable, false);
  assert.equal(panel.hidden, false);
  assert.deepEqual(panel.padding, [8, 0]);
  assert.deepEqual(panel.children.map((c) => c.id), ["side-gutter-left", "side-body", "side-gutter"]);
  assert.deepEqual(need(layout(), "side-gutter").size, { px: 0 });
});

test("AC-FND-10 side-body is a stack of files, search, changes, git, vault, subagents, browser in that order, active files", () => {
  const body = need(layout(), "side-body");
  assert.equal(body.type, "stack");
  assert.equal(body.active, "files");
  assert.deepEqual(body.children.map((c) => c.id), MODULES);
});

test("AC-FND-10 each module child is a block that points to its own mod sh-<module>; Browser is a column with that block alone", () => {
  const body = need(layout(), "side-body");
  for (const child of body.children) {
    if (child.id === "browser") {
      // The page comes under the bar only while one is open (browser-model.js withPage).
      assert.equal(child.type, "column");
      assert.deepEqual(child.children, [{ id: "browser-bar", type: "block", content: { mod: "sh-browser" } }]);
      continue;
    }
    assert.equal(child.type, "block", `${child.id} type`);
    assert.equal(child.content?.mod, `sh-${child.id}`, `${child.id} content.mod`);
  }
});

test("AC-FND-10 R123 rail is a 40 px block of sh-rail that cannot be resized (min = max = 40)", () => {
  const rail = need(layout(), "rail");
  assert.equal(rail.type, "block");
  assert.equal(rail.content?.mod, "sh-rail");
  assert.deepEqual(rail.size, { px: 40 });
  assert.equal(rail.min, 40);
  assert.equal(rail.max, 40);
});

test("AC-LINT-5 the root preview points to layouts/slate-herdr.svg and that file exists", () => {
  const preview = layout().preview;
  assert.equal(preview, "layouts/slate-herdr.svg");
  assert.ok(existsSync(repoUrl("layouts/slate-herdr.svg")), "layouts/slate-herdr.svg is missing (the preview picture)");
});
