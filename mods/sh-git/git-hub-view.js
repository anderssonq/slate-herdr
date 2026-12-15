// What GitHub says of a branch, drawn (AC-D4-HUB-1): the state of a pull request in words and a shape, for a row of Refs, and the line
// under the pills for the current branch. A mark is one of lib marksOf. Pure functions; colors are theme names read from `t`.
import { div, svg } from "gpui-kit";
import { RADIUS, TYPE } from "./tokens.js";

const SHAPES = { passed: "mods/sh-git/check.svg", failed: "mods/sh-git/blocked.svg", running: "mods/sh-git/working.svg" };

// "Draft", and the checks: one shape for each state, with its words. Nothing for the checks when there are none.
export const prState = (t, mark) => div().flex().flex_none().items_center().gap(4).text_size(TYPE.caption).text_color(t.muted)
  .when(mark.draft, (el) => el.child(div().child("Draft")))
  .when(Boolean(mark.state), (el) => el.child(svg(SHAPES[mark.state]).size(12).flex_none().text_color(t.foreground)).child(div().child(mark.label)));

// open(mark, cx): no press when the link is not a page of the repo.
export function prLine(t, mark, open) {
  const line = div().id("git-pr-line").flex().flex_none().items_center().gap(8).h(26).mx(12).mb(12).px(8).rounded(RADIUS.row)
    .text_size(TYPE.ui).text_color(t.foreground)
    .child(div().flex_none().font_weight(600).child(`#${mark.number}`))
    .child(div().flex_1().min_w(0).truncate().child(mark.title))
    .child(prState(t, mark));
  if (!mark.url) return line;
  return line.tooltip(`Open pull request #${mark.number} in the browser`).cursor_pointer().hover((s) => s.bg(t.hover))
    .on_click((e, cx) => { if (!(e?.click_count > 1)) open(mark, cx); });
}
