// The pictures of a changed file in the Changes diff (AC-D2-IMG-1, IMG-2): each side with its label, its size in pixels and bytes and the
// picture, or the words that say why it does not show. Side by side when Split fits, else one above the other. Pure function of a model.
import { div, image } from "gpui-kit";
import { TYPE } from "./tokens.js";
import { fitSize, imageSizeText } from "./changes-image-model.js";
import { stateLine } from "./ui.js";

const caption = (t, text) => div().text_size(TYPE.caption).text_color(t.muted).child(text);

function sideView(t, side, column) {
  const box = div().flex().flex_col().flex_1().min_w(0).gap(4)
    .child(div().text_size(TYPE.ui).font_weight(600).text_color(t.foreground).child(side.label));
  if (side.words) return box.child(caption(t, side.words));
  const size = fitSize(side, column);
  return box.child(caption(t, imageSizeText(side))).child(image(side.image).w(size.width).h(size.height).flex_none());
}

// m = { sides: [Side] | null (still read), row: side by side, column: the width a picture may take }.
export function pictureView(t, m) {
  if (!m.sides) return stateLine(t, "Loading…");
  return div().id("diff-pictures").flex().when(!m.row, (el) => el.flex_col()).gap(12).p(12).size_full().overflow_y_scrollbar()
    .children(m.sides.map((side) => sideView(t, side, m.column)));
}
