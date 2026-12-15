// AC-MOD-4 (module header) and AC-LSB-3 (field radius) on lib/ui.js and lib/tokens.js (plan 3.1, 0.1 H1 H2 H12).
// The HTML wins over the old text: the module header is 44 px with the name, a context text and the module's
// icon buttons. No key hint and no Full width button (Full width is only the key, plan U12).
// Assumed signatures (the plan names the functions, not the arguments):
//   moduleHeader(t, { name, context, buttons: [element] })      iconButton(id, t, icon, tip, action)
//   card(t, dark, ...children)                                    field(t, dark, ...children)
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

// Loads the stub runtimes first, then the module under test. A theme whose every name answers "c:<name>".
async function kit() {
  const stubs = await load("tests/support/mod-stubs.js");
  const g = globalThis.__herdsidianStubs;
  g.herdr.theme = () => new Proxy({}, { get: (_t, k) => (k === "then" ? undefined : `c:${String(k)}`) });
  g["gpui-base"].Button = { new: (id) => stubs.element("button", id) };
  const ui = await load("lib/ui.js");
  const tokens = await load("lib/tokens.js");
  return { ...stubs, ui, tokens, t: g.herdr.theme() };
}

const callsOf = (node, name) => node.calls.filter(([n]) => n === name).map(([, a]) => a);
const has = (node, name, ...args) => callsOf(node, name).some((a) => JSON.stringify(a) === JSON.stringify(args));
const sized = (node, n) => has(node, "size", n) || (has(node, "h", n) && has(node, "w", n));
const texts = (walk, node) => walk(node).flatMap((n) => n.kids.filter((c) => typeof c === "string"));

test("AC-MOD-4 moduleHeader is 44 px high and shows the module name and its context text", async () => {
  const { ui, walk, t } = await kit();
  const header = ui.moduleHeader(t, { name: "Files", context: "slate-herdr", buttons: [] });
  assert.ok(has(header, "h", 44), "height 44");
  const words = texts(walk, header);
  assert.ok(words.includes("Files"));
  assert.ok(words.includes("slate-herdr"));
});

test("AC-MOD-4 moduleHeader has no key hint and no Full width button (H1, U12)", async () => {
  const { ui, walk, t } = await kit();
  for (const name of ["Files", "Search", "Changes", "Git", "Vault"]) {
    const header = ui.moduleHeader(t, { name, context: "ctx", buttons: [] });
    const all = texts(walk, header).join("|");
    assert.doesNotMatch(all, /[⇧⌘⌥⌃]/, name);
    assert.doesNotMatch(all, /full width/i, name);
    assert.equal(walk(header).filter((n) => n.onClick).length, 0, `${name} has no button of its own`);
  }
});

test("AC-MOD-4 moduleHeader puts only the module's own icon buttons in the header, in order", async () => {
  const { ui, walk, t } = await kit();
  // R32: iconButton is superseded by the shared Button (AC-B2-UI-1, AC-B2-UI-2): the same header, built with Button.
  const mk = (id) => ui.Button(id, t, { icon: "mods/sh-files/new.svg", variant: "ghost", size: "md", tip: id, onClick: () => {} });
  const header = ui.moduleHeader(t, { name: "Files", context: "x", buttons: [mk("new-file"), mk("collapse-all")] });
  const ids = walk(header).filter((n) => n.onClick).map((n) => n.nodeId);
  assert.deepEqual(ids, ["new-file", "collapse-all"]);
});

// R32: was "iconButton is 28 px ..."; superseded by AC-B2-UI-1 (the icon-only md Button is 28 x 28, same action and tooltip).
test("AC-MOD-4 AC-B2-UI-1 the icon-only md Button is 28 px, calls its action, and has a tooltip", async () => {
  const { ui, t } = await kit();
  let pressed = 0;
  const b = ui.Button("x", t, { icon: "mods/sh-files/new.svg", variant: "ghost", size: "md", tip: "New file", onClick: () => { pressed++; } });
  assert.ok(sized(b, 28), "28 x 28");
  assert.deepEqual(callsOf(b, "tooltip"), [["New file"]]);
  b.onClick({}, {});
  assert.equal(pressed, 1);
});

test("AC-MOD-4 card: radius 8, 1 px border in `border`, fill is the card fill of the appearance", async () => {
  const { ui, tokens, t } = await kit();
  for (const dark of [true, false]) {
    const card = ui.card(t, dark);
    assert.ok(has(card, "rounded", 8), "radius 8");
    assert.ok(has(card, "border", 1), "border 1");
    assert.ok(has(card, "border_color", "c:border"));
    assert.ok(has(card, "bg", tokens.cardFill(t, dark)));
  }
});

test("AC-LSB-3 field: radius 4, 1 px input outline, minimum height 40, fill is the card fill", async () => {
  const { ui, tokens, t } = await kit();
  const f = ui.field(t, true);
  assert.ok(has(f, "rounded", 4));
  assert.ok(has(f, "border", 1));
  assert.ok(has(f, "border_color", "c:input"));
  assert.ok(has(f, "min_h", 40));
  assert.ok(has(f, "bg", tokens.cardFill(t, true)));
});

test("AC-MOD-4 tokens: RADIUS is mark 2, field 4, row 4, tabButton 6, card 8", async () => {
  const { RADIUS } = await load("lib/tokens.js");
  assert.deepEqual(RADIUS, { mark: 2, field: 4, row: 4, tabButton: 6, card: 8 });
});

test("AC-MOD-4 tokens: cardFill is surface in dark and canvas in light; dotFill is the other way (H2)", async () => {
  const { cardFill, dotFill } = await load("lib/tokens.js");
  const t = { surface: "S", canvas: "C" };
  assert.equal(cardFill(t, true), "S");
  assert.equal(cardFill(t, false), "C");
  assert.equal(dotFill(t, true), "C");
  assert.equal(dotFill(t, false), "S");
});

test("AC-MOD-4 tokens: COLORS is the closed list and holds no background, no ansi, no status color", async () => {
  const { COLORS, CLEAR } = await load("lib/tokens.js");
  assert.ok(Array.isArray(COLORS) || COLORS instanceof Set);
  const names = [...COLORS];
  for (const need of ["foreground", "muted", "raised", "surface", "canvas", "border", "input", "solid", "solid_foreground", "ring", "hover", "selected"]) {
    assert.ok(names.includes(need), need);
  }
  for (const bad of ["background", "ansi0", "red", "green", "yellow", "success", "danger", "warning", "error"]) assert.equal(names.includes(bad), false, bad);
  assert.match(CLEAR, /^#0{8}$/);
});

test("AC-MOD-4 tokens: alpha makes an 8-digit color from a 6-digit one and never changes the rgb part", async () => {
  const { alpha } = await load("lib/tokens.js");
  const out = alpha("#14120B", 0.5);
  assert.match(out, /^#14120B[0-9a-fA-F]{2}$/i);
});
