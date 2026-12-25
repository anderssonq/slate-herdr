// The notes tree of the Vault: 26 px rows, a chevron on folders, a right-click menu on every row and on the empty area (the
// vault root). A pure function of the rows treeRows() gives, callbacks `on` and the scroll handle.
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { RADIUS, SIZE, TYPE } from "./tokens.js";
import { stateLine } from "./ui.js";

const CHEVRON = 12;
const INDENT = 14;

function row(t, r, on) {
  return h_flex().id(`note-${r.path}`).h(SIZE.treeRow).flex_none().mx(8).pl(8 + r.depth * INDENT).pr(10).gap(6).items_center().rounded(RADIUS.row)
    .cursor_pointer().when(r.selected, (el) => el.bg(t.raised)).when(!r.selected, (el) => el.hover((s) => s.bg(t.hover)))
    .on_click((_e, cx) => (r.dir ? on.toggle(r.path, cx) : on.open(r.path, cx)))
    .on_mouse_down("right", (e, cx) => on.menu({ path: r.path, kind: r.dir ? "dir" : "note" }, e, cx))
    .child(r.dir
      ? svg(`mods/sh-vault/chevron-${r.open ? "down" : "right"}.svg`).size(CHEVRON).flex_none().text_color(t.muted)
      : div().w(CHEVRON).flex_none())
    .child(div().flex_1().min_w(0).truncate().text_size(TYPE.ui).text_color(t.foreground).child(r.label));
}

export function treeView(t, rows, on, scroll) {
  return v_flex().id("vault-tree").flex_1().min_h(0).gap(1).pb(6).overflow_y_scrollbar().track_scroll(scroll)
    .on_mouse_down("right", (e, cx) => on.menu({ path: "", kind: "root" }, e, cx))
    .when(rows.length === 0, (el) => el.child(stateLine(t, "Empty folder")))
    .children(rows.map((r) => row(t, r, on)));
}
