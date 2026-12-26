// Shared gpui pieces of the Slate Herdr modules. Canonical copy: lib/ui.js.
// Each mod that uses it carries a byte-identical copy as mods/<mod>/ui.js (`npm run lint` checks it).
// Imports gpui-kit, so Node tests do not import it without the stubs.
import { div, svg } from "gpui-kit";
import { v_resizable, resizable_panel } from "gpui-base";
import { BUTTON, RADIUS, SIZE, TYPE, buttonStyle, cardFill } from "./tokens.js";
import { SECTION, groupId, panelsOf } from "./sections.js";

const withChildren = (el, children) => children.reduce((acc, child) => (child == null || child === false || child === 0 ? acc : acc.child(child)), el);

// The one Button of every module (AC-B2-UI-1): variant primary, secondary, outline or ghost; size sm (24) or md (28);
// `label` and/or `icon` (a path in the mod's own folder; no label = icon-only, a square). `pressed` is a toggle.
// `disabled` is the reason text: it goes into the tooltip ("<tip>: <reason>") and the press does nothing.
/**
 * @param {string} id @param {any} t
 * @param {{ label?: string, icon?: string, variant?: string, size?: string, pressed?: boolean, disabled?: any, tip?: string, onClick?: any }} [look]
 */
export const Button = (id, t, { label, icon, variant, size, pressed, disabled, tip, onClick } = {}) => {
  const iconOnly = icon != null && label == null;
  const s = buttonStyle(t, { variant, size, pressed, disabled: Boolean(disabled), iconOnly });
  const reason = typeof disabled === "string" && disabled ? disabled : null;
  const hint = reason ? (tip ? `${tip}: ${reason}` : reason) : tip;
  let el = div().id(id).h(s.h).flex_none().flex().items_center().justify_center().gap(6).rounded_full()
    .text_size(s.text).font_weight(s.weight).text_color(s.ink);
  el = iconOnly ? el.w(s.w) : el.px(s.px);
  if (s.fill) el = el.bg(s.fill);
  if (s.border) el = el.border(1).border_color(s.border);
  if (s.opacity !== 1) el = el.opacity(s.opacity);
  if (hint) el = el.tooltip(hint);
  if (iconOnly && hint) el = el.accessibility_label(hint);
  if (s.hoverFill || s.hoverInk || s.hoverOpacity) {
    el = el.hover((h) => {
      if (s.hoverFill) h.bg(s.hoverFill);
      if (s.hoverInk) h.text_color(s.hoverInk);
      if (s.hoverOpacity) h.opacity(s.hoverOpacity);
      return h;
    });
  }
  if (icon != null) el = el.child(svg(icon).size(BUTTON.icon).flex_none());
  if (label != null) el = el.child(label);
  // The press stays on the button: a button inside a header row must not also press the row.
  return el.cursor_pointer().on_click((e, cx) => {
    cx?.stop_propagation?.();
    if (!disabled) onClick?.(e, cx);
  });
};

// The card of a module: radius 8, 1 px border, fill by appearance.
export const card = (t, dark, ...children) =>
  withChildren(div().flex().flex_col().size_full().overflow_hidden().rounded(RADIUS.card).border(1).border_color(t.border).bg(cardFill(t, dark)), children);

// The first thing in the card: 44 px, the name, a context text and the module's own buttons. With `full` = { on, onToggle }
// the Expand button comes last (AC-B2-FULL-4). `inset` is the left padding (16 by default; more clears the window buttons).
// `dir` is the folder of the mod's icons; it defaults to "mods/sh-<name>".
/** @param {any} t @param {{ name?: string, context?: any, buttons?: any[], full?: any, inset?: number, dir?: string }} [head] */
export const moduleHeader = (t, { name, context, buttons = [], full, inset, dir } = {}) => {
  const all = full
    ? [...buttons, Button("full-width", t, {
      icon: `${dir ?? `mods/sh-${String(name).toLowerCase()}`}/${full.on ? "restore" : "expand"}.svg`,
      variant: "ghost", size: "md", tip: full.on ? "Restore width" : "Full width", onClick: full.onToggle,
    })]
    : buttons;
  const left = typeof inset === "number" && Number.isFinite(inset) ? inset : 16;
  return withChildren(
    div().flex().items_center().h(SIZE.header).flex_none().w_full().pl(left).pr(all.length ? 10 : 16).gap(8)
      .child(div().flex_none().text_size(TYPE.title).font_weight(600).text_color(t.foreground).child(name))
      .child(div().flex_1().min_w(0).truncate().text_size(TYPE.caption).text_color(t.muted).child(context ?? "")),
    all,
  );
};

// The header of a section (AC-B2-UI-4): 28 px, a chevron (down open, right collapsed), the title as a muted overline and
// the section's buttons at the right. A press toggles (when `collapsible`); a double press (click_count 2) maximizes.
// `dir` is the folder of the mod's icons (sectionStack passes it).
/**
 * @param {any} t
 * @param {{ id?: string, title?: any, collapsed?: boolean, collapsible?: boolean, buttons?: any[], onToggle?: any, onMax?: any, dir?: string }} [head]
 */
export const sectionHeader = (t, { id, title, collapsed = false, collapsible = true, buttons = [], onToggle, onMax, dir = "lib/icons" } = {}) =>
  withChildren(
    div().id(id).flex().items_center().h(SECTION.header).flex_none().w_full().pl(8).pr(4).gap(6)
      // Only a header that takes a press looks like it.
      .when(collapsible || Boolean(onMax), (el) => el.cursor_pointer().hover((s) => s.bg(t.raised)))
      .on_click((e, cx) => {
        if ((e?.click_count ?? 1) >= 2) {
          // Click 1 of the double click already toggled the collapse: undo it, so `before` holds the state from before it.
          if (collapsible && collapsed) onToggle?.(e, cx);
          onMax?.(e, cx);
        } else if (collapsible) onToggle?.(e, cx);
      })
      .child(svg(`${dir}/${collapsed ? "chevron-right" : "chevron-down"}.svg`).size(SECTION.chevron).flex_none().text_color(t.muted))
      .child(div().flex_1().min_w(0).truncate().text_size(TYPE.overline).font_weight(600).text_color(t.muted).child(title)),
    buttons,
  );

// The resizable stack of a module (AC-B2-UI-4): one v_resizable per module, one panel per drawn section. The stored sizes
// go in as initial sizes and the group id carries the epoch, so a press that moves sizes applies them (ADR-0008). The last
// open panel has no size (it takes the rest). `bodies[id]` is the content, `headers[id]` the props of its header.
// `onResize(sizes, cx)` runs once per ended drag.
/** @param {any} t @param {{ module?: string, state?: any, spec?: any[], bodies?: any, headers?: any, onResize?: any }} [stack] */
export const sectionStack = (t, { module, state, spec, bodies = {}, headers = {}, onResize } = {}) => {
  const dir = `mods/sh-${module}`;
  const panels = panelsOf(state, spec).map((row) => {
    // A section with nothing in it (foldEmpty) stays folded: its header takes no press, its buttons do.
    const still = state.empty?.includes(row.id) ? { collapsible: false, onMax: undefined } : {};
    const header = sectionHeader(t, { dir, ...headers[row.id], ...still, id: row.id, title: row.title, collapsed: row.collapsed });
    const head = div().flex().flex_col().size_full().min_h(0).child(header);
    const inner = row.collapsed || bodies[row.id] == null ? head : head.child(div().flex().flex_col().flex_1().min_h(0).child(bodies[row.id]));
    let panel = resizable_panel();
    if (row.size != null) panel = panel.size(row.size);
    panel = row.max == null ? panel.size_range(row.min) : panel.size_range(row.min, row.max);
    return panel.child(inner);
  });
  return withChildren(
    v_resizable(groupId(module, state)).flex_1().min_h(0).w_full().on_resize((sizes, cx) => onResize?.(sizes, cx)),
    panels,
  );
};

// A text field box: radius 4, 1 px input outline, min height 40, card fill.
export const field = (t, dark, ...children) =>
  withChildren(div().flex().items_center().min_h(SIZE.field).px(12).py(8).rounded(RADIUS.field).border(1).border_color(t.input).bg(cardFill(t, dark)), children);

// An inset box (preview, diff, cards): margin 0 12, radius 4, 1 px border.
export const inset = (t, dark, ...children) =>
  withChildren(div().mx(12).rounded(RADIUS.row).border(1).border_color(t.border).bg(cardFill(t, dark)), children);

// A 1 px line in `border`, full width.
export const divider = (t) => div().h(1).w_full().flex_none().bg(t.border);

// The footer: 32 high, padding 0 16, caption muted.
export const footer = (t, ...children) =>
  withChildren(div().flex().items_center().h(SIZE.footer).flex_none().px(16).gap(12).text_size(TYPE.caption).text_color(t.muted), children);

// A state in words (loading, empty, error): centered caption in muted.
export const stateLine = (t, text) =>
  div().flex().flex_1().items_center().justify_center().px(16).text_size(TYPE.ui).text_color(t.muted).child(text);
