// One ruler of the usage dialog (plan 2.9): the percent in the mono font, the level, the pace and reset words, and a 20 px
// bar with the fill to `pct`, a hatch from `pct` to `hatchTo` and a tick at the even pace. Pure view: gpui only, no status
// color (a triangle marks tight / over / out, a check marks ok, always with a word).
import { div, svg, PathBuilder, Background } from "gpui-kit";
import { alpha } from "./tokens.js";
import { clamp100, percentWidth } from "./usage-geom.js";

const LEVEL_WORD = { ok: "ok", tight: "tight", over: "over", out: "out" };

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? clamp100(v) : null);

// A fill of the whole box with the slash pattern (a Background goes through paint_path; `.bg(Background)` throws).
function hatchBox(t, from, to) {
  const path = PathBuilder.fill().move_to("0%", "0%").line_to("100%", "0%").line_to("100%", "100%").line_to("0%", "100%").close().build();
  return div().absolute().top(0).left(percentWidth(from)).w(percentWidth(to - from)).h_full()
    .child(globalThis.window.paint_path(path, Background.pattern_slash(alpha(t.foreground, 0.4), 1.5, 6)).absolute().top(0).left(0).size_full());
}

export function ruler(t, r, mono) {
  const fillTo = num(r.pct) ?? 0;
  const hatchTo = num(r.hatchTo);
  const even = num(r.even);
  const word = LEVEL_WORD[r.level] ?? null;
  const mark = r.level === "ok" ? "mods/sh-usage/check.svg" : word ? "mods/sh-usage/blocked.svg" : null;

  const bar = div().relative().h(20).w_full().flex_none()
    .child(div().absolute().top(0).left(0).size_full().rounded(4).overflow_hidden().bg(t.raised)
      .when(hatchTo !== null && hatchTo > fillTo, (el) => el.child(hatchBox(t, fillTo, hatchTo)))
      .child(div().absolute().top(0).left(0).h_full().w(percentWidth(fillTo)).bg(t.foreground)))
    .when(even !== null, (el) => el.child(div().absolute().top(-3).left(percentWidth(even)).w(2).h(26).bg(t.foreground)));

  const head = div().flex().items_center().gap(12)
    .child(div().flex_none().w(28 + 56).text_size(28).font_family(mono).text_color(t.foreground).child(r.pctText))
    .child(div().flex().flex_col().flex_1().min_w(0).gap(2)
      .child(div().flex().items_center().gap(6).text_size(12).text_color(t.foreground)
        .child(div().text_color(t.muted).child(r.label))
        .when(mark !== null, (el) => el.child(svg(mark).size(12).flex_none().text_color(t.foreground)))
        .when(word !== null, (el) => el.child(word))
        .child(div().text_color(t.muted).truncate().child(r.paceText)))
      .child(div().text_size(11).text_color(t.muted).truncate().child(r.resetText)));

  return div().flex().flex_col().w_full().gap(8).child(head).child(bar);
}
