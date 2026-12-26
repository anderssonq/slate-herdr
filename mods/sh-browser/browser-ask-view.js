// The question after a press on a web link: here, in the person's browser, or only copy it.
import { div, svg } from "gpui-kit";
import { RADIUS, TYPE } from "./tokens.js";
import { shortAddress } from "./browser-model.js";

const row = (t, id, icon, label, onClick) =>
  div().id(id).flex().items_center().h(28).w_full().flex_none().px(8).gap(8).rounded(RADIUS.row).cursor_pointer()
    .text_size(TYPE.ui).text_color(t.foreground).hover((s) => s.bg(t.hover)).on_click(onClick)
    .child(svg(`mods/sh-browser/${icon}.svg`).size(14).flex_none().text_color(t.muted)).child(label);

export const askView = (t, url, on) =>
  div().flex().flex_col().size_full().p(8).gap(2).bg(t.popover)
    // The whole address: a link can say one place and go to another.
    .child(div().id("ask-url").px(8).pt(4).pb(6).flex_none().max_h(56).overflow_y_scroll().text_size(TYPE.caption).text_color(t.muted).child(shortAddress(url)))
    .child(row(t, "ask-here", "browser", "Open here", (_e, cx) => on.here(cx)))
    .child(row(t, "ask-external", "external", "Open in your browser", (_e, cx) => on.external(cx)))
    .child(row(t, "ask-copy", "copy", "Copy the link", (_e, cx) => on.copy(cx)));
