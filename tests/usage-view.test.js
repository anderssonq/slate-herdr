// The pure view functions of the sh-usage mod (plan 2.9, amendments A2 and A3): ids, sizes, the narrow forms (76 and 44),
// the hatch painted by a paint_path fill (never `.bg(Background)`, which Herdr rejects), the dialog root `size_full`.
// Written from the plan before mods/sh-usage/*.js exists: every test is red until those files do.
// The fakes are tests/support/usage-kit.js: HoverCard records its trigger and content; PathBuilder throws on a coordinate
// that is not a finite number or "<finite>%"; `div().bg(Background)` throws a TypeError.
// Assumptions (the plan leaves them open; each is an invariant, not a pixel): the shape of a card `lines` entry is the one of
// windowView() ({ label, percent, percentText, resetText }); icons are drawn by `svg(<path ending in the file name>)`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { usageKit, el, walk, findById, texts, callsOf, has, svgPaths, paints } from "./support/usage-kit.js";
import { alpha } from "../lib/tokens.js";
import { borderOf } from "../lib/glass.js";

const root = new URL("../", import.meta.url);
const load = async (rel) => {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
};
const k = await usageKit();

const subHas = (node, name, ...args) => walk(node).some((n) => has(n, name, ...args));
const subTexts = (node) => texts(node);
const subSvgs = (node) => svgPaths(node);
const endsWith = (list, file) => list.some((p) => typeof p === "string" && p.endsWith(file));

// Every hex color a view draws must be a theme color (or a theme color with an alpha), and never a status color.
function colorsIn(tree) {
  const out = [];
  const scan = (v) => {
    if (typeof v === "string" && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v)) out.push(v);
    else if (Array.isArray(v)) v.forEach(scan);
    else if (v && typeof v === "object") Object.values(v).forEach(scan);
  };
  for (const n of walk(tree)) { scan(n.calls.map(([, a]) => a)); scan(n.arg); }
  return out;
}
function assertThemeColorsOnly(tree, t, what) {
  const base = new Set(Object.values(t));
  const status = ["working", "blocked", "done", "idle", "unknown"].map((n) => t[n]);
  for (const c of colorsIn(tree)) {
    assert.ok(base.has(c) || base.has(c.slice(0, 7)), `${what}: ${c} is not a theme color`);
    assert.ok(!status.includes(c.slice(0, 7)) && !status.includes(c), `${what}: ${c} is a status color (state is shown with shapes and words)`);
  }
}

// The node and its ancestors inside `tree` (nearest first).
function ancestry(tree, target) {
  const path = [];
  const find = (n) => {
    if (n === target) return true;
    if (!n || typeof n !== "object" || !("kids" in n)) return false;
    for (const c of n.kids) if (find(c)) { path.push(n); return true; }
    return false;
  };
  find(tree);
  return [target, ...path];
}

// ---- fixtures ----
const dark = true;
const MODEL = { text: "42%", label: "5 h", mark: "tight", tip: "Claude 5 h: 42%" };
const RULER = { label: "7 d", pct: 42, pctText: "42%", even: 50, hatchTo: 98, level: "tight", paceText: "8 under pace", resetText: "resets Mon 00:00" };
const RULER_OK = { label: "5 h", pct: 30, pctText: "30%", even: 60, hatchTo: 50, level: "ok", paceText: "30 under pace", resetText: "resets today 10:00" };
const CHART = {
  used: [[2, 80], [20, 62], [40, 50]],
  even: [[2, 98], [98, 2]],
  projection: [[40, 50], [98, 10]],
  nowX: 40,
  days: [{ x: 14, label: "Mon" }, { x: 28, label: "Tue" }, { x: 42, label: "Wed" }],
  empty: false,
};
const CARD_SECTION = {
  key: "claude", name: "Claude", icon: "claude.svg", tint: "tint-claude", plan: "Max", focused: true, forecast: "tight: heading for 98%",
  lines: [
    { label: "5 h", percent: 30, percentText: "30%", resetText: "resets in 2 h 0 m" },
    { label: "7 d", percent: 42, percentText: "42%", resetText: "resets in 3 d 0 h" },
  ],
};
const AGENT = {
  key: "claude", name: "Claude", icon: "claude.svg", tint: "tint-claude", plan: "Max", state: "ok", message: null, level: "tight",
  note: { one: "Claude is heading for 98%.", two: "Using 14% a day. 14% would last." },
  rulers: [RULER_OK, RULER], chart: CHART,
};
const OTHER = { key: "opencode", name: "opencode", icon: "opencode.svg", tint: "tint-opencode", text: "$1.23", label: "7 d" };
const READY = { state: "ready", message: null, updatedAt: "updated 5 m ago", agents: [AGENT], others: [OTHER] };

// ================= pill =================

test("AC-USG-6 pill: a HoverCard usage-card (open 0, close 150, bottom_left) whose trigger is usage-pill and whose content is the card", async () => {
  const { usagePill } = await load("mods/sh-usage/usage-pill-view.js");
  const card = el("div");
  const root = usagePill(k.theme, { model: MODEL, compact: false, card, onHover() {}, onOpen() {} });
  assert.equal(root.kind, "hover_card");
  assert.equal(root.arg, "usage-card");
  assert.ok(has(root, "open_delay", 0), "open_delay(0)");
  assert.ok(has(root, "close_delay", 150), "close_delay(150)");
  assert.ok(has(root, "anchor", "bottom_left"), "anchor bottom_left");
  assert.equal(root.slots.trigger?.nodeId, "usage-pill");
  assert.equal(root.slots.content, card);
});

test("AC-USG-6 pill: 20 high, padding 0 8, rounded_full, raised fill, gap 4, text 11 weight 500, mark 11", async () => {
  const { usagePill } = await load("mods/sh-usage/usage-pill-view.js");
  const pill = findById(usagePill(k.theme, { model: MODEL, compact: false, card: null, onHover() {}, onOpen() {} }), "usage-pill");
  assert.ok(has(pill, "h", 20), "h(20)");
  assert.ok(callsOf(pill, "px").some((a) => a[0] === 8) || callsOf(pill, "pl").length > 0, "padding 8 on the sides");
  assert.ok(has(pill, "rounded_full"), "rounded_full");
  assert.ok(has(pill, "bg", k.theme.raised), "raised fill");
  assert.ok(has(pill, "gap", 4), "gap 4");
  assert.ok(subHas(pill, "text_size", 11), "text 11");
  assert.ok(subHas(pill, "font_weight", 500), "weight 500");
  const mark = walk(pill).find((n) => n.kind === "svg");
  assert.ok(mark, "a mark is drawn for a tight reading");
  assert.ok(has(mark, "size", 11), "mark 11");
});

test("AC-USG-6 pill: the mark is a triangle for tight, a check for ok, none without a reading", async () => {
  const { usagePill } = await load("mods/sh-usage/usage-pill-view.js");
  const marks = (mark) => subSvgs(findById(usagePill(k.theme, { model: { ...MODEL, mark }, compact: false, card: null, onHover() {}, onOpen() {} }), "usage-pill"));
  assert.ok(endsWith(marks("tight"), "blocked.svg"));
  assert.ok(endsWith(marks("ok"), "check.svg"));
  assert.deepEqual(marks(null), []);
});

test("AC-USG-6 pill: shows the text; compact is 22 wide with the number and no %", async () => {
  const { usagePill } = await load("mods/sh-usage/usage-pill-view.js");
  const wide = findById(usagePill(k.theme, { model: MODEL, compact: false, card: null, onHover() {}, onOpen() {} }), "usage-pill");
  assert.ok(subTexts(wide).includes("42%"), JSON.stringify(subTexts(wide)));
  const small = findById(usagePill(k.theme, { model: MODEL, compact: true, card: null, onHover() {}, onOpen() {} }), "usage-pill");
  assert.ok(has(small, "w", 22), "w(22)");
  assert.ok(subTexts(small).includes("42"), JSON.stringify(subTexts(small)));
  assert.ok(!subTexts(small).some((s) => s.includes("%")), "no percent sign when compact");
});

test("AC-USG-6 pill: on_hover calls onHover with the flag, on_click calls onOpen, the left mouse down stops propagation", async () => {
  const { usagePill } = await load("mods/sh-usage/usage-pill-view.js");
  const seen = [];
  const pill = findById(usagePill(k.theme, { model: MODEL, compact: false, card: null, onHover: (on) => seen.push(["hover", on]), onOpen: () => seen.push(["open"]) }), "usage-pill");
  const hover = callsOf(pill, "on_hover")[0]?.[0];
  assert.equal(typeof hover, "function", "on_hover handler");
  hover(true, k.cx); hover(false, k.cx);
  assert.deepEqual(seen, [["hover", true], ["hover", false]]);
  assert.equal(typeof pill.onClick, "function", "on_click handler");
  pill.onClick({}, k.cx);
  assert.deepEqual(seen.at(-1), ["open"]);
  const down = callsOf(pill, "on_mouse_down").find((a) => a[0] === "left")?.[1];
  assert.equal(typeof down, "function", "left on_mouse_down handler");
  const before = k.cx.stopped;
  down({}, k.cx);
  assert.equal(k.cx.stopped, before + 1, "stop_propagation");
});

test("AC-USG-8 pill: only theme colors, no status color", async () => {
  const { usagePill } = await load("mods/sh-usage/usage-pill-view.js");
  assertThemeColorsOnly(usagePill(k.theme, { model: MODEL, compact: false, card: null, onHover() {}, onOpen() {} }), k.theme, "pill");
});

// ================= card =================

test("AC-USG-6 card: 280 wide, radius 8, 1 px border, card fill by appearance", async () => {
  const { usageCard } = await load("mods/sh-usage/usage-pill-view.js");
  for (const [isDark, fill] of [[true, k.theme.surface], [false, k.theme.canvas]]) {
    const card = usageCard(k.theme, isDark, { sections: [CARD_SECTION] });
    assert.ok(has(card, "w", 280), `w(280), dark=${isDark}`);
    assert.ok(has(card, "rounded", 8), "rounded 8");
    assert.ok(has(card, "border", 1) && has(card, "border_color", k.theme.border), "1 px border");
    assert.ok(has(card, "bg", fill), `fill ${fill}`);
  }
});

test("AC-USG-6 card: a section shows name, plan, a row per limit window (label, percent, 4 px bar, reset) and the forecast line", async () => {
  const { usageCard } = await load("mods/sh-usage/usage-pill-view.js");
  const card = usageCard(k.theme, dark, { sections: [CARD_SECTION] });
  const all = subTexts(card);
  for (const s of ["Claude", "Max", "5 h", "30%", "resets in 2 h 0 m", "7 d", "42%", "resets in 3 d 0 h", "tight: heading for 98%"]) {
    assert.ok(all.some((x) => x.includes(s)), `"${s}" is drawn; drawn: ${JSON.stringify(all)}`);
  }
  const bars = walk(card).filter((n) => has(n, "h", 4) && has(n, "bg", k.theme.raised));
  assert.equal(bars.length, 2, "one 4 px track (raised) per window");
  for (const [i, bar] of bars.entries()) {
    const fill = walk(bar).find((n) => has(n, "bg", k.theme.foreground) && (has(n, "h", 4) || has(n, "h_full")));
    assert.ok(fill, "the fill is foreground");
    assert.ok(has(fill, "w", `${CARD_SECTION.lines[i].percent}%`), `fill width ${CARD_SECTION.lines[i].percent}%`);
  }
});

test("AC-USG-6 card: a note model shows the note and no bar", async () => {
  const { usageCard } = await load("mods/sh-usage/usage-pill-view.js");
  const card = usageCard(k.theme, dark, { note: "Loading…" });
  assert.ok(subTexts(card).includes("Loading…"));
  assert.equal(walk(card).filter((n) => has(n, "h", 4)).length, 0);
});

test("AC-USG-8 card: only theme colors, no status color", async () => {
  const { usageCard } = await load("mods/sh-usage/usage-pill-view.js");
  assertThemeColorsOnly(usageCard(k.theme, dark, { sections: [CARD_SECTION] }), k.theme, "card");
});

// ================= footer row =================

const footOf = async (width, extra = {}) => {
  const { footRow } = await load("mods/sh-usage/usage-foot-view.js");
  const { usagePill } = await load("mods/sh-usage/usage-pill-view.js");
  const calls = { machines: 0, settings: 0 };
  const pill = usagePill(k.theme, { model: MODEL, compact: width < 160, card: null, onHover() {}, onOpen() {} });
  const row = footRow(k.theme, dark, {
    width, machine: "buildbox", updateDot: false, pill, onMachines: () => { calls.machines++; }, onSettings: () => { calls.settings++; }, ...extra,
  });
  return { row, calls, pill };
};

test("AC-USG-6 foot: 32 high, 1 px top edge borderOf, padding left 16 right 8, gap 8", async () => {
  for (const isDark of [true, false]) {
    const { footRow } = await load("mods/sh-usage/usage-foot-view.js");
    const row = footRow(k.theme, isDark, { width: 268, machine: null, updateDot: false, pill: null, onMachines() {}, onSettings() {} });
    assert.ok(has(row, "h", 32) || has(row, "size", 32), "32 high");
    assert.ok(has(row, "border_t", 1), "1 px top edge");
    assert.ok(has(row, "border_color", borderOf(k.theme, isDark)), `edge color ${borderOf(k.theme, isDark)}`);
    const pad = JSON.stringify(row.calls.filter(([n]) => /^p/.test(n)));
    assert.ok(pad.includes("16") && pad.includes("8"), `padding 16 / 8: ${pad}`);
    assert.ok(has(row, "gap", 8), "gap 8");
  }
});

test("AC-USG-6 foot: usage-machines shows the label (11, muted, truncates) and a server icon; without a machine, This computer and a monitor", async () => {
  const withMachine = (await footOf(268)).row;
  const m = findById(withMachine, "usage-machines");
  assert.ok(m, "usage-machines");
  assert.ok(subTexts(m).includes("buildbox"));
  assert.ok(subHas(m, "text_size", 11) && subHas(m, "text_color", k.theme.muted), "label 11 muted");
  assert.ok(subHas(m, "truncate"), "truncates");
  const icons = subSvgs(m);
  assert.ok(endsWith(icons, "server.svg"), JSON.stringify(icons));
  assert.ok(walk(m).some((n) => n.kind === "svg" && has(n, "size", 14)), "icon 14");
  const none = (await footOf(268, { machine: null })).row;
  const mm = findById(none, "usage-machines");
  assert.ok(subTexts(mm).includes("This computer"));
  assert.ok(endsWith(subSvgs(mm), "monitor.svg"));
});

test("AC-USG-6 foot: usage-settings is a 24 px round icon-only ghost Button with a 14 px icon; the press calls onSettings", async () => {
  const { row, calls } = await footOf(268);
  const s = findById(row, "usage-settings");
  assert.ok(s, "usage-settings");
  assert.ok(has(s, "h", 24) && has(s, "w", 24), "24 x 24");
  assert.ok(has(s, "rounded_full"));
  assert.ok(walk(s).some((n) => n.kind === "svg" && has(n, "size", 14)), "icon 14");
  assert.ok(endsWith(subSvgs(s), "settings.svg"));
  s.onClick({}, k.cx);
  assert.equal(calls.settings, 1);
});

test("AC-USG-6 foot: the machine press calls onMachines", async () => {
  const { row, calls } = await footOf(268);
  findById(row, "usage-machines").onClick({}, k.cx);
  assert.equal(calls.machines, 1);
});

test("AC-USG-6 foot: a dot (accent) sits on Settings only while updateDot", async () => {
  const dotOn = findById((await footOf(268, { updateDot: true })).row, "usage-settings");
  const dotOff = findById((await footOf(268, { updateDot: false })).row, "usage-settings");
  assert.ok(walk(dotOn).some((n) => has(n, "bg", k.theme.accent)), "dot drawn");
  assert.ok(!walk(dotOff).some((n) => has(n, "bg", k.theme.accent)), "no dot");
});

test("AC-USG-6 foot: the pill is in the row", async () => {
  const { row } = await footOf(268);
  assert.ok(findById(row, "usage-pill"));
});

test("AC-USG-6 foot: 160 and over is the wide form, 159 is narrow (centered)", async () => {
  const wide = (await footOf(160)).row;
  const narrow = (await footOf(159)).row;
  assert.ok(!has(wide, "justify_center"), "wide is not centered");
  assert.ok(has(narrow, "justify_center"), "narrow is centered");
  assert.ok(subTexts(wide).includes("buildbox"), "wide shows the machine name");
  assert.ok(!subTexts(narrow).includes("buildbox"), "narrow hides the machine name");
});

test("AC-USG-6 foot: at 76 the machine button stays (no label), the pill is compact, Settings stays", async () => {
  const { row } = await footOf(76);
  assert.ok(has(row, "justify_center"), "centered");
  assert.ok(findById(row, "usage-machines"), "the machine button is drawn at 70 and over");
  assert.ok(!texts(row).includes("buildbox"), "no label");
  assert.ok(has(findById(row, "usage-pill"), "w", 22), "compact pill");
  assert.ok(findById(row, "usage-settings"), "Settings");
});

test("AC-USG-6 foot: at 44 there is no machine button; the name joins the Settings tip", async () => {
  const { row } = await footOf(44);
  assert.equal(findById(row, "usage-machines"), null);
  assert.ok(findById(row, "usage-pill") && has(findById(row, "usage-pill"), "w", 22));
  const settings = findById(row, "usage-settings");
  assert.ok(settings, "Settings");
  const tip = callsOf(settings, "tooltip")[0]?.[0] ?? "";
  assert.ok(tip.includes("Settings") && tip.includes("buildbox"), `tip: ${JSON.stringify(tip)}`);
  const nameless = (await footOf(44, { machine: null })).row;
  const tipNone = callsOf(findById(nameless, "usage-settings"), "tooltip")[0]?.[0] ?? "";
  assert.ok(tipNone.includes("Settings") && tipNone.includes("This computer"), `tip: ${JSON.stringify(tipNone)}`);
});

test("AC-USG-8 foot: only theme colors, no status color, in every width", async () => {
  for (const width of [268, 76, 44]) assertThemeColorsOnly((await footOf(width, { updateDot: true })).row, k.theme, `foot ${width}`);
});

// ================= ruler =================

test("AC-USG-7 ruler: label, percent 28 in the mono font, pace and reset text", async () => {
  const { ruler } = await load("mods/sh-usage/usage-ruler-view.js");
  const tree = ruler(k.theme, RULER, k.mono);
  const all = texts(tree);
  for (const s of ["7 d", "42%", "8 under pace", "resets Mon 00:00"]) assert.ok(all.some((x) => x.includes(s)), `"${s}" in ${JSON.stringify(all)}`);
  const big = walk(tree).find((n) => n.kids.includes("42%"));
  const chain = ancestry(tree, big);
  assert.ok(chain.some((n) => has(n, "text_size", 28)), "percent 28 (on the text node or an ancestor)");
  assert.ok(chain.some((n) => has(n, "font_family", k.mono)), "mono font (on the text node or an ancestor)");
});

test("AC-USG-7 ruler: a 20 px bar with a foreground fill to pct, a raised track and widths as percent strings", async () => {
  const { ruler } = await load("mods/sh-usage/usage-ruler-view.js");
  const tree = ruler(k.theme, RULER, k.mono);
  const bar = walk(tree).find((n) => has(n, "h", 20) && walk(n).some((m) => has(m, "bg", k.theme.raised) || has(n, "bg", k.theme.raised)));
  assert.ok(bar, "a 20 px bar with the raised track");
  const fill = walk(bar).find((n) => has(n, "bg", k.theme.foreground) && has(n, "w", "42%"));
  assert.ok(fill, "the fill is foreground and 42% wide");
});

test("AC-USG-7 ruler: the hatch is a paint_path fill with pattern_slash(foreground 40%, 1.5, 6) from pct to hatchTo, never .bg(Background)", async () => {
  const { ruler } = await load("mods/sh-usage/usage-ruler-view.js");
  const tree = ruler(k.theme, RULER, k.mono); // the kit throws a TypeError if the view calls .bg(Background)
  const hatch = paints(tree).filter((p) => p.background?.__background === true && p.background.type === "pattern_slash");
  assert.equal(hatch.length, 1, "one hatch");
  assert.equal(hatch[0].path.mode, "fill");
  assert.equal(hatch[0].background.color, alpha(k.theme.foreground, 0.4));
  assert.equal(hatch[0].background.width, 1.5);
  assert.equal(hatch[0].background.interval, 6);
  const xs = hatch[0].path.ops.filter(([n]) => n === "move_to" || n === "line_to").map(([, x]) => parseFloat(x));
  const box = walk(tree).some((n) => has(n, "w", "56%"));
  const range = xs.length > 0 && Math.abs(Math.min(...xs) - 42) <= 3 && Math.abs(Math.max(...xs) - 98) <= 3;
  assert.ok(box || range, `the hatch covers pct..hatchTo: a 56% wide box (then a 0..100% fill) or a fill from 42 to 98; fill x: ${xs}`);
});

test("AC-USG-7 ruler: no hatch when hatchTo is null; no tick when even is null", async () => {
  const { ruler } = await load("mods/sh-usage/usage-ruler-view.js");
  const tree = ruler(k.theme, { ...RULER, hatchTo: null, even: null }, k.mono);
  assert.equal(paints(tree).filter((p) => p.background?.type === "pattern_slash").length, 0);
  assert.ok(!walk(tree).some((n) => has(n, "w", 2)), "no tick");
});

test("AC-USG-7 ruler: a 2 px foreground tick at even, reaching 3 px above and below the bar", async () => {
  const { ruler } = await load("mods/sh-usage/usage-ruler-view.js");
  const tick = walk(ruler(k.theme, RULER, k.mono)).find((n) => has(n, "w", 2) && has(n, "bg", k.theme.foreground));
  assert.ok(tick, "the tick");
  assert.ok(JSON.stringify(tick.calls).includes('"50%"'), `placed at even 50%: ${JSON.stringify(tick.calls)}`);
  assert.ok(has(tick, "h", 26) || has(tick, "top", -3), `3 px above and below (h 26 or top -3): ${JSON.stringify(tick.calls)}`);
});

test("AC-USG-7 ruler: the level is a triangle for tight and a check for ok, with the level word beside the percent", async () => {
  const { ruler } = await load("mods/sh-usage/usage-ruler-view.js");
  const tight = ruler(k.theme, RULER, k.mono);
  assert.ok(endsWith(svgPaths(tight), "blocked.svg"));
  assert.ok(texts(tight).some((s) => s.toLowerCase().includes("tight")), JSON.stringify(texts(tight)));
  const ok = ruler(k.theme, RULER_OK, k.mono);
  assert.ok(endsWith(svgPaths(ok), "check.svg"));
  assert.ok(!endsWith(svgPaths(ok), "blocked.svg"));
});

test("AC-USG-7 ruler: over and out show the triangle (never the check), over hatches to 100", async () => {
  const { ruler } = await load("mods/sh-usage/usage-ruler-view.js");
  for (const [level, extra] of [["over", { pct: 60, pctText: "60%", hatchTo: 100 }], ["out", { pct: 100, pctText: "100%", hatchTo: null }]]) {
    const tree = ruler(k.theme, { ...RULER, level, ...extra }, k.mono);
    assert.ok(endsWith(svgPaths(tree), "blocked.svg"), `${level}: triangle`);
    assert.ok(!endsWith(svgPaths(tree), "check.svg"), `${level}: no check`);
  }
});

test("AC-USG-8 ruler: only theme colors, no status color", async () => {
  const { ruler } = await load("mods/sh-usage/usage-ruler-view.js");
  assertThemeColorsOnly(ruler(k.theme, RULER, k.mono), k.theme, "ruler");
});

// ================= week chart =================

const strokes = (tree) => paints(tree).filter((p) => p.path.mode === "stroke");
const pointsOf = (p) => p.path.ops.filter(([n]) => n === "move_to" || n === "line_to").map(([, x, y]) => [parseFloat(x), parseFloat(y)]);
const vertical = (p) => { const xs = pointsOf(p).map(([x]) => x); return xs.length >= 2 && xs.every((x) => x === xs[0]); };
const horizontal = (p) => { const ys = pointsOf(p).map(([, y]) => y); return ys.length >= 2 && ys.every((y) => y === ys[0]); };
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) <= tol, `${what}: ${a} is not within ${tol} of ${b}`);

test("AC-USG-7 chart: a 160 high relative plot, every path through paint_path absolute top 0 left 0 size_full", async () => {
  const { weekChart } = await load("mods/sh-usage/usage-chart-view.js");
  const tree = weekChart(k.theme, CHART);
  const plot = walk(tree).find((n) => has(n, "h", 160) && has(n, "relative"));
  assert.ok(plot, "the plot");
  const made = walk(plot).filter((n) => n.kind === "paint_path");
  assert.ok(made.length >= 6, `used, even, projection, now and three grid lines: ${made.length}`);
  for (const n of made) {
    assert.ok(has(n, "absolute") && has(n, "top", 0) && has(n, "left", 0) && has(n, "size_full"), "absolute, top 0, left 0, size_full");
  }
});

test("AC-USG-7 chart (A8): the plot wrapper pads y as well as x, so strokes at 0 % and 100 % stay inside", async () => {
  const { weekChart } = await load("mods/sh-usage/usage-chart-view.js");
  const tree = weekChart(k.theme, CHART);
  const plot = walk(tree).find((n) => has(n, "h", 160) && has(n, "relative"));
  const wrapper = walk(tree).find((n) => n.kids.includes(plot));
  assert.ok(wrapper, "the element that holds the plot");
  const arg = (name) => callsOf(wrapper, name).map((a) => a[0]);
  const pad = (side) => [...arg("p"), ...arg(side === "x" ? "px" : "py")];
  assert.ok(pad("x").some((v) => v > 0), `x padding on the wrapper: ${JSON.stringify(wrapper.calls)}`);
  assert.ok(pad("y").some((v) => v > 0) || (arg("pt").some((v) => v > 0) && arg("pb").some((v) => v > 0)), `y padding on the wrapper: ${JSON.stringify(wrapper.calls)}`);
});

test("AC-USG-7 chart: used is a 2 px foreground line through the stored points", async () => {
  const { weekChart } = await load("mods/sh-usage/usage-chart-view.js");
  const used = strokes(weekChart(k.theme, CHART)).find((p) => p.path.width === 2 && p.background === k.theme.foreground);
  assert.ok(used, "a 2 px foreground stroke");
  const pts = pointsOf(used);
  assert.equal(pts.length, CHART.used.length);
  CHART.used.forEach(([x, y], i) => { near(pts[i][0], x, 3, `used x${i}`); near(pts[i][1], y, 3, `used y${i}`); });
  assert.equal(used.path.dash, null, "solid");
});

test("AC-USG-7 chart: even is a 1 px muted line; the projection is 1.5 px foreground with dash_array [4, 4]", async () => {
  const { weekChart } = await load("mods/sh-usage/usage-chart-view.js");
  const all = strokes(weekChart(k.theme, CHART));
  const even = all.find((p) => p.path.width === 1 && p.background === k.theme.muted && !vertical(p));
  assert.ok(even, "a 1 px muted non-vertical stroke");
  assert.equal(pointsOf(even).length, CHART.even.length);
  const proj = all.find((p) => p.path.width === 1.5 && p.background === k.theme.foreground);
  assert.ok(proj, "a 1.5 px foreground stroke");
  assert.deepEqual(proj.path.dash, [4, 4]);
  assert.equal(pointsOf(proj).length, CHART.projection.length);
});

test("AC-USG-7 chart: no projection path when projection is null", async () => {
  const { weekChart } = await load("mods/sh-usage/usage-chart-view.js");
  const all = strokes(weekChart(k.theme, { ...CHART, projection: null }));
  assert.ok(!all.some((p) => p.path.width === 1.5));
  assert.ok(!all.some((p) => p.path.dash));
});

test("AC-USG-7 chart: the now marker is a 1 px muted vertical line at nowX over the full height", async () => {
  const { weekChart } = await load("mods/sh-usage/usage-chart-view.js");
  const verticals = strokes(weekChart(k.theme, CHART)).filter(vertical);
  const now = verticals.sort((a, b) => Math.abs(pointsOf(a)[0][0] - CHART.nowX) - Math.abs(pointsOf(b)[0][0] - CHART.nowX))[0];
  assert.ok(now, "a vertical stroke");
  assert.ok(now.path.width === 1 && now.background === k.theme.muted, `the one nearest nowX is 1 px muted: ${now.path.width} ${now.background}`);
  near(pointsOf(now)[0][0], CHART.nowX, 3, "nowX");
  const ys = pointsOf(now).map(([, y]) => y);
  assert.ok(Math.min(...ys) <= 3 && Math.max(...ys) >= 97, `full height: ${ys}`);
});

test("AC-USG-7 chart: a grid at 25, 50 and 75 in border", async () => {
  const { weekChart } = await load("mods/sh-usage/usage-chart-view.js");
  const grid = strokes(weekChart(k.theme, CHART)).filter((p) => p.background === k.theme.border && horizontal(p));
  const ys = grid.map((p) => pointsOf(p)[0][1]);
  for (const y of [25, 50, 75]) assert.ok(ys.some((v) => Math.abs(v - y) <= 3), `a border line near ${y}%; lines: ${ys}`);
});

test("AC-USG-7 chart: a day name under the plot for every day mark", async () => {
  const { weekChart } = await load("mods/sh-usage/usage-chart-view.js");
  const all = texts(weekChart(k.theme, CHART));
  for (const d of CHART.days) assert.ok(all.includes(d.label), `${d.label} in ${JSON.stringify(all)}`);
});

test("AC-USG-7 chart: an empty chart shows the caption; a chart with readings does not", async () => {
  const { weekChart } = await load("mods/sh-usage/usage-chart-view.js");
  const CAPTION = "Collecting readings: the chart fills in over the week.";
  assert.ok(texts(weekChart(k.theme, { ...CHART, empty: true, used: [], projection: null })).includes(CAPTION));
  assert.ok(!texts(weekChart(k.theme, CHART)).includes(CAPTION));
});

test("AC-USG-7 chart: a NaN or Infinity in a chart never reaches PathBuilder (every coordinate stays finite)", async () => {
  const { weekChart } = await load("mods/sh-usage/usage-chart-view.js");
  const dirty = {
    ...CHART,
    used: [[2, 80], [Number.NaN, 62], [30, Number.POSITIVE_INFINITY], [40, 50]],
    even: [[2, 98], [98, Number.NaN]],
    projection: [[40, 50], [Number.NaN, 10]],
    nowX: Number.NaN,
    days: [{ x: Number.NaN, label: "Mon" }, { x: 28, label: "Tue" }],
  };
  const tree = weekChart(k.theme, dirty); // the kit's PathBuilder throws on anything that is not a finite number or "<finite>%"
  for (const p of paints(tree)) {
    for (const [, ...args] of p.path.ops) {
      for (const a of args) if (typeof a === "string" && a.endsWith("%")) assert.ok(Number.isFinite(parseFloat(a)), `coordinate ${a}`);
    }
  }
});

test("AC-USG-8 chart: only theme colors, no status color", async () => {
  const { weekChart } = await load("mods/sh-usage/usage-chart-view.js");
  assertThemeColorsOnly(weekChart(k.theme, CHART), k.theme, "chart");
});

// ================= dialog =================

const dialogOf = async (model, isDark = true, onClose = () => {}) => {
  const { dialogView } = await load("mods/sh-usage/usage-dialog-view.js");
  return dialogView(k.theme, isDark, { model, mono: k.mono, onClose });
};

test("AC-USG-7 dialog: the root usage-dialog is size_full (A2), not a fixed 880 x 620", async () => {
  const tree = await dialogOf(READY);
  const rootNode = findById(tree, "usage-dialog");
  assert.ok(rootNode, "usage-dialog");
  assert.ok(has(rootNode, "size_full"), "size_full");
  assert.ok(!walk(rootNode).some((n) => has(n, "w", 880) || has(n, "h", 620) || has(n, "size", 880)), "no fixed dialog size");
});

test("AC-USG-7 dialog: the card fill follows the appearance", async () => {
  for (const [isDark, fill] of [[true, k.theme.surface], [false, k.theme.canvas]]) {
    const rootNode = findById(await dialogOf(READY, isDark), "usage-dialog");
    assert.ok(walk(rootNode).some((n) => has(n, "bg", fill)), `fill ${fill} (dark=${isDark})`);
  }
});

test("AC-USG-7 dialog: a 44 px header with Usage and the age; usage-close is a Button that calls onClose", async () => {
  let closed = 0;
  const tree = await dialogOf(READY, true, () => { closed++; });
  const header = walk(tree).find((n) => has(n, "h", 44));
  assert.ok(header, "a 44 px header");
  assert.ok(texts(header).includes("Usage"), JSON.stringify(texts(header)));
  assert.ok(texts(header).includes("updated 5 m ago"));
  const close = findById(tree, "usage-close");
  assert.ok(close, "usage-close");
  assert.ok(endsWith(svgPaths(close), "close.svg"));
  close.onClick({}, k.cx);
  assert.equal(closed, 1);
});

test("AC-USG-7 dialog: the body scrolls", async () => {
  const tree = await dialogOf(READY);
  assert.ok(walk(tree).some((n) => n.calls.some(([name]) => /^overflow_y_scroll/.test(name) || name === "overflow_scroll")), "an overflow scroll call");
});

test("AC-USG-7 dialog: the forecast notes of every agent are drawn", async () => {
  const all = texts(await dialogOf(READY));
  assert.ok(all.includes(AGENT.note.one), JSON.stringify(all));
  assert.ok(all.includes(AGENT.note.two));
});

test("AC-USG-7 dialog: an agent block usage-agent-<key> holds the name, plan, a ruler per window and the week chart", async () => {
  const tree = await dialogOf(READY);
  const block = findById(tree, "usage-agent-claude");
  assert.ok(block, "usage-agent-claude");
  const all = texts(block);
  for (const s of ["Claude", "Max", "5 h", "30%", "7 d", "42%"]) assert.ok(all.some((x) => x.includes(s)), `"${s}" in ${JSON.stringify(all)}`);
  assert.ok(paints(block).some((p) => p.path.mode === "stroke"), "the chart is drawn in the block");
  assert.ok(paints(block).some((p) => p.background?.type === "pattern_slash"), "a ruler hatch is drawn in the block");
  assert.ok(walk(block).some((n) => has(n, "font_family", k.mono)), "rulers use the mono font");
  assert.ok(endsWith(svgPaths(block), "claude.svg"), "the agent icon");
});

test("AC-USG-7 dialog: an agent without a chart draws no chart; a failed one keeps its block with the message", async () => {
  const failed = { ...AGENT, state: "error", message: "Not signed in to Claude Code.", level: null, note: null, rulers: [], chart: null };
  const block = findById(await dialogOf({ ...READY, agents: [failed], others: [] }), "usage-agent-claude");
  assert.ok(block, "the block stays");
  assert.ok(texts(block).includes("Not signed in to Claude Code."));
  assert.equal(paints(block).length, 0);
});

test("AC-USG-7 dialog: providers without limits go under No limits", async () => {
  const all = texts(await dialogOf(READY));
  assert.ok(all.includes("No limits"), JSON.stringify(all));
  assert.ok(all.some((s) => s.includes("opencode")));
  assert.ok(all.some((s) => s.includes("$1.23")));
  const none = texts(await dialogOf({ ...READY, others: [] }));
  assert.ok(!none.includes("No limits"), "no heading without rows");
});

test("AC-USG-7 dialog: loading, failed and empty show their message and no agent block", async () => {
  for (const state of ["loading", "failed", "empty"]) {
    const message = `message of ${state}`;
    const tree = await dialogOf({ state, message, updatedAt: "", agents: [], others: [] });
    assert.ok(findById(tree, "usage-dialog"), `usage-dialog in ${state}`);
    assert.ok(texts(tree).includes(message), `${state}: ${JSON.stringify(texts(tree))}`);
    assert.ok(!walk(tree).some((n) => /^usage-agent-/.test(n.nodeId ?? "")), "no agent block");
    assert.ok(findById(tree, "usage-close"), "the close button stays");
  }
});

test("AC-USG-8 dialog: only theme colors, no status color", async () => {
  assertThemeColorsOnly(await dialogOf(READY), k.theme, "dialog");
});
