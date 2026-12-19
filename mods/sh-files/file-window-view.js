// A standalone native window of sh-files: fixed file header, the ordinary preview/editor and its cards.
// Pure drawing: main.js owns the document, Save and close behavior. Controls stop presses so they never reach the backdrop.
import { div } from "gpui-kit";
import { RADIUS, TYPE } from "./tokens.js";

const stop = (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation());

export function fileWindowView(t, { name, path, focus, onKey, buttons, cards, body }) {
  return div().id("files-file-window").size_full().flex().flex_col().min_h(0).track_focus(focus).on_key_down(onKey)
    .p(12).gap(8).rounded(RADIUS.card).bg(t.popover)
    .child(div().flex_none().flex().items_center().gap(8)
      .child(div().flex_1().min_w(0).flex().flex_col().gap(2)
        .child(div().text_size(TYPE.title).font_weight(600).text_color(t.foreground).truncate().child(name))
        .child(div().text_size(TYPE.caption).text_color(t.muted).truncate().child(path)))
      .child(stop(div().flex_none().flex().items_center().gap(6).children(buttons))))
    .child(stop(div().id("files-file-window-body").flex().flex_col().flex_1().min_h(0).gap(6)
      .children(cards)
      .child(body)));
}
