// Shared look tokens of the Slate Herdr modules. Canonical copy: lib/tokens.js.
// Each mod that uses it carries a byte-identical copy as mods/<mod>/tokens.js (`npm run lint` checks it).
// Pure: no gpui-kit / herdr imports, so Node tests import it. Colors are theme names, never hex (ADR-0003).

// Corner radii: mark = space color mark, field = text field, row = tree and list row, tabButton = New tab button, card = card.
export const RADIUS = { mark: 2, field: 4, row: 4, tabButton: 6, card: 8 };

// Sizes read from design/rail-reference.html.
export const SIZE = { header: 44, iconButton: 28, icon: 14, treeRow: 26, changeRow: 28, commitRow: 48, field: 40, footer: 32, gutter: 8, card: 340 };

// Type scale (px): UI 13, strong 13/600, module title 14/600, overline 12, captions 11, code 12 and 11.
export const TYPE = { ui: 13, strong: 13, title: 14, overline: 12, caption: 11, code: 12, codeSmall: 11 };

// The shared Button (AC-B2-UI-1): sm 24 and md 28 high, `box` is the side of an icon-only button, 14 px icon,
// weight 500, 70 % opacity when disabled, 2 px focus ring.
export const BUTTON = {
  sm: { h: 24, px: 10, text: 12, box: 24 },
  md: { h: 28, px: 12, text: 13, box: 28 },
  icon: 14, weight: 500, disabled: 0.7, ring: 2,
};

// Hover on a filled button is 90 % opacity (SIDEBAR-SPEC 11.13).
const HOVER_OPACITY = 0.9;

// The look of one Button as plain values (null = none), so Node tests read it without gpui. `pressed` is a toggle:
// true = the secondary row, false = the outline row with muted ink. An unknown variant is secondary, an unknown size sm.
/** @param {any} t @param {{ variant?: string, size?: string, pressed?: boolean, disabled?: any, iconOnly?: boolean }} [look] */
export function buttonStyle(t, { variant, size, pressed, disabled, iconOnly } = {}) {
  const dim = BUTTON[size === "md" ? "md" : "sm"];
  const named = ["primary", "secondary", "outline", "ghost"].includes(variant) ? variant : "secondary";
  const kind = pressed === true ? "secondary" : pressed === false ? "outline" : named;
  const rows = {
    primary: { fill: t.solid, ink: t.solid_foreground, border: null, hoverFill: null, hoverInk: null, hoverOpacity: HOVER_OPACITY },
    secondary: { fill: t.raised, ink: t.foreground, border: null, hoverFill: null, hoverInk: null, hoverOpacity: HOVER_OPACITY },
    outline: { fill: null, ink: t.foreground, border: t.input, hoverFill: t.hover, hoverInk: null, hoverOpacity: null },
    ghost: { fill: null, ink: t.muted, border: null, hoverFill: t.hover, hoverInk: t.foreground, hoverOpacity: null },
  };
  const row = { ...rows[kind] };
  if (pressed === false) { row.ink = t.muted; row.hoverInk = t.foreground; }
  if (disabled) { row.hoverFill = null; row.hoverInk = null; row.hoverOpacity = null; }
  return {
    h: iconOnly ? dim.box : dim.h,
    w: iconOnly ? dim.box : null,
    px: iconOnly ? 0 : dim.px,
    text: dim.text,
    weight: BUTTON.weight,
    ...row,
    opacity: disabled ? BUTTON.disabled : 1,
    ring: BUTTON.ring,
  };
}

// The closed list of theme color names a mod may read. No `background` (the layout clears it), no ANSI slot,
// no status color: state is shown with shapes and words.
export const COLORS = [
  "foreground", "muted", "dim", "canvas", "chrome", "surface", "popover", "raised", "hover", "selected",
  "border", "input", "accent", "accent_foreground", "solid", "solid_foreground", "ring",
  "working", "blocked", "done", "idle", "unknown", "link", "mark_1", "mark_2", "mark_3", "mark_4",
  "code_comment", "code_string", "code_number", "code_keyword", "diff_add_word", "diff_del_word",
];

// A fully transparent color: the layout's root and theme `background` when the window glass is on.
export const CLEAR = "#00000000";

// "#rrggbb" or "#rrggbbaa" in, "#rrggbb" + two hex digits of round(a * 255) out.
export function alpha(color, a) {
  const level = Math.min(255, Math.max(0, Math.round(a * 255)));
  return color.slice(0, 7) + level.toString(16).padStart(2, "0");
}

// Fill of a card, inset box and field: surface in dark, canvas in light (U13). dotFill is the other one (H2).
export const cardFill = (t, dark) => (dark ? t.surface : t.canvas);
export const dotFill = (t, dark) => (dark ? t.canvas : t.surface);

// True when the theme is dark: the `canvas` color is darker than mid grey (the layout clears `background`).
export const isDark = (t) => {
  const hex = typeof t.canvas === "string" ? t.canvas : "";
  if (!/^#[0-9a-f]{6}/i.test(hex)) return true;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.5;
};
