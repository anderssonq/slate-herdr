// The wide layout of Changes (AC-D2-WIDE-1..3): the module is expanded and at least 700 px wide, so the two lists and the commit area
// are a 260 px column at the left and the diff takes the rest, full height. It is not a section stack: nothing here reads or writes the
// sections record, and a collapsed Diff section does not hide the diff. Pure function of its parts.
import { div } from "gpui-kit";
import { LIST_W } from "./changes-diff-model.js";
import { divider } from "./ui.js";

// parts = { bar, lists, commit, diff, files: boolean }: the bar (header of the Files column), the lists, the commit area and the diff,
// each an element, and whether the column is shown (the Files toggle). Hidden, the commit area is hidden with it.
export function wideView(t, parts) {
  const column = div().id("changes-column").flex().flex_col().w(LIST_W).flex_none().h_full().min_h(0)
    .child(parts.bar)
    .child(div().flex().flex_col().flex_1().min_h(0).child(parts.lists))
    .child(divider(t))
    .child(parts.commit);
  return div().id("changes-wide").flex().flex_1().w_full().min_h(0)
    .when(parts.files, (el) => el.child(column).child(div().w(1).h_full().flex_none().bg(t.border)))
    .child(parts.diff);
}
