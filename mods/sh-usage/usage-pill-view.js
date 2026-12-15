// The Usage pill of the sidebar footer and the card that opens above it (plan 2.9, amendments A4 and A7).
// Pure views: the caller passes the theme, the models and the handlers. No hex, no status color: a triangle (blocked.svg)
// says tight, a check (check.svg) says ok, and the words say the rest.
import { div, svg } from "gpui-kit";
import { HoverCard, h_flex, v_flex } from "gpui-base";
import { RADIUS, cardFill } from "./tokens.js";
import { LABELS } from "./usage-copy.js";
import { percentWidth } from "./usage-geom.js";

const MARKS = { tight: "mods/sh-usage/blocked.svg", ok: "mods/sh-usage/check.svg" };
const PILL = { h: 20, px: 8, gap: 4, text: 11, mark: 11, compactW: 22 };
const CARD_W = 280;

// model: { text, label, mark: "tight" | "ok" | null, tip }. `card` is the element shown while hovering.
export function usagePill(t, { model, compact, card, onHover, onOpen }) {
  const text = compact ? String(model.text).replace(/%$/, "") : model.text;
  let pill = h_flex().id("usage-pill").h(PILL.h).flex_none().items_center().justify_center().gap(PILL.gap)
    .rounded_full().bg(t.raised).text_color(t.foreground).cursor_pointer();
  pill = compact ? pill.w(PILL.compactW) : pill.px(PILL.px);
  pill = pill.tooltip(model.tip).on_hover((on) => onHover?.(on))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((e, cx) => onOpen?.(e, cx));
  if (MARKS[model.mark]) pill = pill.child(svg(MARKS[model.mark]).size(PILL.mark).flex_none().text_color(t.foreground));
  pill = pill.child(div().flex_none().text_size(PILL.text).font_weight(500).child(text));

  let hover = HoverCard.new("usage-card").open_delay(0).close_delay(150).anchor("bottom_left").trigger(pill);
  if (card) hover = hover.content(card);
  return hover;
}

// One limit window: label and percent, a 4 px bar, the reset text.
function windowRow(t, line) {
  const hasBar = typeof line.percent === "number" && Number.isFinite(line.percent);
  return v_flex().gap(4)
    .child(h_flex().items_center().justify_between().gap(8).text_size(11)
      .child(div().flex_none().text_color(t.muted).child(line.label))
      .child(div().flex_none().text_color(t.foreground).child(line.percentText)))
    .when(hasBar, (el) => el.child(div().h(4).w_full().rounded_full().bg(t.raised).overflow_hidden()
      .child(div().h(4).w(percentWidth(line.percent)).rounded_full().bg(t.foreground))))
    .when(Boolean(line.resetText), (el) => el.child(div().text_size(11).text_color(t.muted).child(line.resetText)));
}

function section(t, s) {
  return v_flex().gap(6)
    .child(h_flex().items_center().gap(6).text_size(12)
      .child(div().font_weight(600).text_color(t.foreground).child(s.name))
      .when(Boolean(s.plan), (el) => el.child(div().text_color(t.muted).child(s.plan)))
      .when(Boolean(s.focused), (el) => el.child(div().px(6).rounded_full().bg(t.raised).text_size(10).text_color(t.muted).child(LABELS.focusedPane))))
    .children(s.lines.map((line) => windowRow(t, line)))
    .when(Boolean(s.forecast), (el) => el.child(div().text_size(11).text_color(t.foreground).child(s.forecast)));
}

// model: { note } or { sections: [...] } (cardModel).
export function usageCard(t, dark, model) {
  const box = v_flex().w(CARD_W).p(12).gap(12).rounded(RADIUS.card).border(1).border_color(t.border).bg(cardFill(t, dark));
  if (model.note) return box.child(div().text_size(11).text_color(t.muted).child(model.note));
  return box.children(model.sections.map((s) => section(t, s)));
}
