// AC-B2-UI-1 (the shared Button: variants, sizes, icon-only, toggle, states) and AC-B2-UI-3 (hit area 24 x 24) on
// lib/tokens.js `BUTTON` + `buttonStyle` (pure) and lib/ui.js `Button` (plan B2.2). Contracts the tests fix:
//   buttonStyle(t, { variant, size, pressed, disabled, iconOnly }) -> { h, w, px, text, weight, fill, ink, border, hoverFill, hoverInk, opacity, ring }
//   "no fill", "no border" and "no hover" are null (or undefined); colors are the theme's own values (t.solid ...).
//   Button(id, t, { label, icon, variant, size, pressed, disabled, tip, onClick }): one element with the id, `disabled` is the reason text.
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const none = (v) => v == null;
const VARIANTS = ["primary", "secondary", "outline", "ghost"];
const SIZES = { sm: { h: 24, px: 10, text: 12, box: 24 }, md: { h: 28, px: 12, text: 13, box: 28 } };

async function kit() {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const k = await b2kit();
  const tokens = await load("lib/tokens.js");
  return { ...k, tokens };
}

test("AC-B2-UI-1 tokens: BUTTON holds the two sizes, the 14 px icon, weight 500, 70 % disabled and the 2 px ring", async () => {
  const { BUTTON } = await load("lib/tokens.js");
  assert.deepEqual(BUTTON, { sm: SIZES.sm, md: SIZES.md, icon: 14, weight: 500, disabled: 0.7, ring: 2 });
});

test("AC-B2-UI-1 buttonStyle: sm is 24 high with padding 0 10 and text 12; md is 28 with 0 12 and 13; weight 500", async () => {
  const { t, tokens } = await kit();
  for (const [size, want] of Object.entries(SIZES)) for (const variant of VARIANTS) {
    const s = tokens.buttonStyle(t, { variant, size });
    assert.equal(s.h, want.h, `${variant} ${size} h`);
    assert.equal(s.px, want.px, `${variant} ${size} px`);
    assert.equal(s.text, want.text, `${variant} ${size} text`);
    assert.equal(s.weight, 500, `${variant} ${size} weight`);
  }
});

test("AC-B2-UI-1 buttonStyle: primary is solid fill with solid_foreground ink; secondary is raised fill with foreground ink", async () => {
  const { t, tokens } = await kit();
  const p = tokens.buttonStyle(t, { variant: "primary", size: "md" });
  assert.equal(p.fill, t.solid);
  assert.equal(p.ink, t.solid_foreground);
  assert.ok(none(p.border), "primary has no border");
  const s = tokens.buttonStyle(t, { variant: "secondary", size: "md" });
  assert.equal(s.fill, t.raised);
  assert.equal(s.ink, t.foreground);
  assert.ok(none(s.border), "secondary has no border");
});

test("AC-B2-UI-1 buttonStyle: outline has no fill and a 1 px input border; ghost has no fill, no border, muted ink and hover fill `hover`", async () => {
  const { t, tokens } = await kit();
  const o = tokens.buttonStyle(t, { variant: "outline", size: "sm" });
  assert.ok(none(o.fill), "outline has no fill");
  assert.equal(o.border, t.input);
  assert.equal(o.ink, t.foreground);
  const g = tokens.buttonStyle(t, { variant: "ghost", size: "sm" });
  assert.ok(none(g.fill) && none(g.border), "ghost has no fill and no border");
  assert.equal(g.ink, t.muted);
  assert.equal(g.hoverFill, t.hover);
  assert.equal(g.hoverInk, t.foreground);
});

test("AC-B2-UI-1 buttonStyle: pressed true is the secondary row, pressed false is the outline row with muted ink", async () => {
  const { t, tokens } = await kit();
  const on = tokens.buttonStyle(t, { variant: "outline", size: "sm", pressed: true });
  const secondary = tokens.buttonStyle(t, { variant: "secondary", size: "sm" });
  assert.equal(on.fill, secondary.fill);
  assert.equal(on.ink, secondary.ink);
  assert.ok(none(on.border));
  const off = tokens.buttonStyle(t, { variant: "ghost", size: "sm", pressed: false });
  assert.ok(none(off.fill), "off has no fill");
  assert.equal(off.border, t.input);
  assert.equal(off.ink, t.muted);
});

test("AC-B2-UI-1 buttonStyle: icon-only is 24 x 24 (sm) or 28 x 28 (md) with no padding", async () => {
  const { t, tokens } = await kit();
  for (const [size, want] of Object.entries(SIZES)) for (const variant of VARIANTS) {
    const s = tokens.buttonStyle(t, { variant, size, iconOnly: true });
    assert.deepEqual([s.w, s.h, s.px], [want.box, want.box, 0], `${variant} ${size}`);
  }
});

test("AC-B2-UI-1 buttonStyle: disabled is 70 % opaque with no hover; enabled is fully opaque; the focus ring is 2 px", async () => {
  const { t, tokens } = await kit();
  for (const variant of VARIANTS) {
    const d = tokens.buttonStyle(t, { variant, size: "sm", disabled: true });
    assert.equal(d.opacity, 0.7, variant);
    assert.ok(none(d.hoverFill) && none(d.hoverInk), `${variant} has no hover when disabled`);
    const e = tokens.buttonStyle(t, { variant, size: "sm" });
    assert.equal(e.opacity, 1, variant);
    assert.equal(e.ring, 2, variant);
  }
});

test("AC-B2-UI-1 buttonStyle: an unknown variant falls back to secondary and an unknown size to sm", async () => {
  const { t, tokens } = await kit();
  const odd = tokens.buttonStyle(t, { variant: "huge", size: "xl" });
  const base = tokens.buttonStyle(t, { variant: "secondary", size: "sm" });
  assert.deepEqual(odd, base);
  assert.deepEqual(tokens.buttonStyle(t, {}), base, "no options at all");
});

test("AC-B2-UI-3 buttonStyle: every variant, size and form has a hit area of at least 24 x 24", async () => {
  const { t, tokens } = await kit();
  for (const size of Object.keys(SIZES)) for (const variant of VARIANTS) for (const iconOnly of [false, true]) {
    const s = tokens.buttonStyle(t, { variant, size, iconOnly });
    assert.ok(s.h >= 24, `${variant} ${size} iconOnly=${iconOnly} h ${s.h}`);
    if (iconOnly) assert.ok(s.w >= 24, `${variant} ${size} w ${s.w}`);
  }
});

test("AC-B2-UI-1 Button: one round element with the id, the label, the height of its size, calling onClick", async () => {
  const { t, walk, has, texts, cx } = await kit();
  const ui = await load("lib/ui.js");
  let pressed = 0;
  for (const [size, want] of Object.entries(SIZES)) {
    const b = ui.Button("stage", t, { label: "Stage", variant: "outline", size, onClick: () => { pressed++; } });
    assert.equal(b.nodeId, "stage");
    assert.ok(has(b, "h", want.h), `${size} height ${want.h}`);
    assert.ok(has(b, "rounded_full"), "radius full");
    assert.ok(has(b, "flex_none"), "does not shrink");
    assert.ok(texts(b).includes("Stage"), "label");
    b.onClick({}, cx());
  }
  assert.equal(pressed, 2);
  assert.equal(walk(ui.Button("x", t, { label: "x" })).filter((n) => n.nodeId === "x").length, 1, "one element carries the id");
});

test("AC-B2-UI-1 Button: variants paint the fill and the ink of the style table", async () => {
  const { t, has } = await kit();
  const ui = await load("lib/ui.js");
  const primary = ui.Button("a", t, { label: "Commit", variant: "primary", size: "md", onClick() {} });
  assert.ok(has(primary, "bg", "c:solid") && has(primary, "text_color", "c:solid_foreground"));
  const secondary = ui.Button("b", t, { label: "Stage all", variant: "secondary", size: "md", onClick() {} });
  assert.ok(has(secondary, "bg", "c:raised") && has(secondary, "text_color", "c:foreground"));
  const outline = ui.Button("c", t, { label: "Fetch", variant: "outline", size: "sm", onClick() {} });
  assert.ok(has(outline, "border", 1) && has(outline, "border_color", "c:input"), "outline border");
  const ghost = ui.Button("d", t, { icon: "mods/sh-files/new.svg", variant: "ghost", size: "md", tip: "New", onClick() {} });
  assert.ok(has(ghost, "text_color", "c:muted"), "ghost ink is muted");
});

test("AC-B2-UI-1 Button: the toggle is the secondary look when pressed and the outline look with muted text when not", async () => {
  const { t, has } = await kit();
  const ui = await load("lib/ui.js");
  const on = ui.Button("edit", t, { label: "Edit", size: "sm", pressed: true, onClick() {} });
  assert.ok(has(on, "bg", "c:raised"), "on = raised fill");
  const off = ui.Button("edit", t, { label: "Edit", size: "sm", pressed: false, onClick() {} });
  assert.ok(has(off, "border_color", "c:input") && has(off, "text_color", "c:muted"), "off = outline with muted text");
});

test("AC-B2-UI-1 Button: icon-only is a square of the size with a 14 px icon and a tooltip", async () => {
  const { t, has, callsOf, walk } = await kit();
  const ui = await load("lib/ui.js");
  for (const [size, want] of Object.entries(SIZES)) {
    const b = ui.Button("i", t, { icon: "mods/sh-files/new.svg", variant: "ghost", size, tip: "New file", onClick() {} });
    assert.ok((has(b, "w", want.box) && has(b, "h", want.box)) || has(b, "size", want.box), `${size} is ${want.box} x ${want.box}`);
    assert.deepEqual(callsOf(b, "tooltip"), [["New file"]]);
    const icon = walk(b).find((n) => n.kind === "svg");
    assert.equal(icon?.arg, "mods/sh-files/new.svg");
    assert.ok(has(icon, "size", 14), "icon 14");
  }
});

test("AC-B2-UI-1 Button: disabled puts the reason in the tooltip (\"<tip>: <reason>\") and the click does nothing", async () => {
  const { t, callsOf, cx } = await kit();
  const ui = await load("lib/ui.js");
  let pressed = 0;
  const b = ui.Button("commit", t, { label: "Commit", variant: "primary", size: "md", tip: "Commit", disabled: "Nothing is staged", onClick: () => { pressed++; } });
  assert.deepEqual(callsOf(b, "tooltip"), [["Commit: Nothing is staged"]]);
  b.onClick?.({}, cx());
  assert.equal(pressed, 0);
  const ok = ui.Button("commit", t, { label: "Commit", variant: "primary", size: "md", tip: "Commit", onClick: () => { pressed++; } });
  assert.deepEqual(callsOf(ok, "tooltip"), [["Commit"]]);
  ok.onClick({}, cx());
  assert.equal(pressed, 1);
});

test("AC-B2-UI-3 Button: a label button and an icon-only button are never smaller than 24 x 24", async () => {
  const { t, callsOf } = await kit();
  const ui = await load("lib/ui.js");
  const make = [
    ui.Button("a", t, { label: "x", size: "sm", onClick() {} }),
    ui.Button("b", t, { icon: "mods/sh-files/new.svg", size: "sm", tip: "x", onClick() {} }),
    ui.Button("c", t, { label: "x", size: "md", onClick() {} }),
    ui.Button("d", t, { icon: "mods/sh-files/new.svg", size: "md", tip: "x", onClick() {} }),
  ];
  for (const b of make) {
    const heights = [...callsOf(b, "h"), ...callsOf(b, "size")].map(([n]) => n).filter((n) => typeof n === "number");
    assert.ok(heights.length > 0 && Math.min(...heights) >= 24, `${b.nodeId} has a fixed height of at least 24: ${heights}`);
  }
});
