// The wide layout of Changes (AC-D2-WIDE-1..3): the module is expanded and at least 700 px wide, so the two lists and the commit area
// are a column at the left (260 px, or what the person dragged) and the diff takes the rest, full height. It is not a section stack: nothing here reads or writes the
// sections record, and a collapsed Diff section does not hide the diff. Pure function of its parts.
import { div } from "gpui-kit";
import { divider } from "./ui.js";

// 7 px to grab, centered on the 1 px line. It is the last child of the diff's side, so it is over both.
const GRAB = 7;
const handle = (t, on) => div().id("changes-column-handle").absolute().left(-(GRAB + 1) / 2).top(0).bottom(0).w(GRAB).cursor_col_resize()
  .hover((s) => s.bg(t.hover)).tooltip("Drag to resize, double click to reset")
  .on_mouse_down("left", (e, cx) => on.down(e, cx)).on_window_mouse_move((e, cx) => on.move(e, cx)).on_window_mouse_up("left", (e, cx) => on.up(e, cx));

// parts = { bar, lists, commit, diff, files: boolean, width, drag: { down, move, up } }: the bar (header of the Files column), the lists, the commit area and the diff,
// each an element, and whether the column is shown (the Files toggle). Hidden, the commit area is hidden with it.
export function wideView(t, parts) {
  const column = div().id("changes-column").flex().flex_col().w(parts.width).flex_none().h_full().min_h(0)
    .child(parts.bar)
    .child(div().flex().flex_col().flex_1().min_h(0).child(parts.lists))
    .child(divider(t))
    .child(parts.commit);
  return div().id("changes-wide").flex().flex_1().w_full().min_h(0)
    .when(parts.files, (el) => el.child(column).child(div().w(1).h_full().flex_none().bg(t.border)))
    .child(parts.files ? div().relative().flex().flex_1().min_w(0).h_full().child(parts.diff).child(handle(t, parts.drag)) : parts.diff);
}
