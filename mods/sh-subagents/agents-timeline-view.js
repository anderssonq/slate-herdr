// The timeline of the Agents module: ONE virtual list with a stated height for each kind of item (R196). A row has no id and no handler of
// its own: the press is the list's on_item_click, and its key says what it is (R197). State is a shape and a word, in `foreground` or
// `muted` only (ADR-0003). Pure functions of the model of agents-timeline.js.
import { div, svg } from "gpui-kit";
import { v_virtual_list, Scrollbar } from "gpui-base";
import { animated } from "./motion.js";
import { RADIUS, TYPE } from "./tokens.js";
import { stateLine } from "./ui.js";
import { ICONS, mark } from "./subagents-list-view.js";

const LIST = "ag-timeline";
// The column at the left that holds the shapes and the thin line that joins them.
const LANE = 16;
// The space above and below a card.
const GAP = 3;
// From the top of a card row to its shape.
const SHAPE_TOP = 14;

const caption = (t, text) => div().truncate().text_size(TYPE.caption).text_color(t.muted).child(text);
const right = (t, text) => div().flex_none().text_size(TYPE.caption).text_color(t.muted).child(text);
const grow = (t, text, size) => div().flex_1().min_w(0).truncate().text_size(size).text_color(t.foreground).child(text);

const itemMark = (t, item, moves, size) => mark(item.shape, item.works, moves, size, item.shape === "working" ? t.foreground : t.muted);

const line = (t) => div().w(1).flex_1().bg(t.border);

// `top`: the line above the shape is that long, else the shape is in the middle of the row.
function lane(t, shape, top) {
  const el = div().w(LANE).h_full().flex_none().flex().flex_col().items_center();
  if (!shape) return el.child(line(t));
  return el.child(top == null ? line(t) : div().w(1).h(top).flex_none().bg(t.border)).child(shape).child(line(t));
}

const row = (height) => div().w_full().h(height).flex_none().flex().gap(10).px(16);

// The header line of a turn and of the session start: the title and, when folded, the counts.
const header = (t, item) => div().flex().items_center().gap(8)
  .child(div().flex_none().truncate().text_size(TYPE.caption).font_weight(600).text_color(t.muted).child(item.title))
  .child(caption(t, item.counts).flex_1().min_w(0));

function turnRow(t, item, height) {
  const text = div().truncate().text_size(TYPE.ui).font_weight(500).text_color(t.foreground).child(item.text);
  return div().w_full().h(height).flex_none().flex().flex_col().justify_center().gap(2).px(16)
    .child(header(t, item))
    .child(item.tip ? text.tooltip(item.tip) : text);
}

const startRow = (t, item, height) => header(t, item).w_full().h(height).flex_none().px(16);

const smallShape = (t, path) => svg(path).size(12).flex_none().text_color(t.muted);

// One line of muted text behind its shape (null: the lane line only).
const textRow = (t, item, height, shape) => row(height).items_center()
  .child(lane(t, shape))
  .child(div().flex_1().min_w(0).truncate().text_size(TYPE.ui).text_color(t.muted).child(item.text));

function actRow(t, item, height) {
  const shape = item.failed > 0 ? smallShape(t, ICONS.close) : div().size(4).flex_none().rounded_full().bg(t.muted);
  return textRow(t, item, height, shape).child(right(t, item.right));
}

// Right = what it folds is hidden, down = shown.
const chevron = (item) => (item.open ? "mods/sh-subagents/chevron-down.svg" : "mods/sh-subagents/chevron-right.svg");

// The activity lines of a turn, folded into one.
const sumRow = (t, item, height) => textRow(t, item, height, smallShape(t, item.failed > 0 ? ICONS.close : chevron(item)))
  .child(right(t, item.right))
  .tooltip(item.tip);

const filesRow = (t, item, height) => textRow(t, item, height, smallShape(t, chevron(item))).tooltip(item.tip);

// A changed file, under its files line. Muted when its tooltip is not its path: outside the project, or the "and n more" of a cut list.
function fileRow(t, item, height) {
  const text = div().flex_1().min_w(0).truncate().pl(12).text_size(TYPE.overline).text_color(item.tip === item.text ? t.foreground : t.muted).child(item.text);
  return row(height).items_center()
    .child(lane(t, null))
    .child(item.tip ? text.tooltip(item.tip) : text);
}

const moreRow = (t, item, height) => textRow(t, item, height, null);

function cardRow(t, item, height, moves) {
  const head = div().flex().items_center().gap(6).child(grow(t, item.title, TYPE.ui)).child(right(t, item.time));
  let box = div().flex_1().min_w(0).h(height - (item.joined ? GAP : 2 * GAP)).mt(GAP).flex().flex_col().justify_center().gap(2).px(10)
    .border_color(item.selected ? t.input : t.border)
    .when(item.selected, (el) => el.bg(t.raised));
  // A card that a nested item follows leaves its lower border and corners to the last of them.
  box = item.joined ? box.border_t(1).border_l(1).border_r(1).rounded_t(RADIUS.tabButton) : box.border(1).rounded(RADIUS.tabButton);
  box = box.child(head).child(caption(t, item.about));
  if (item.kind === "card-live") box = box.child(caption(t, item.last));
  return row(height)
    .child(lane(t, itemMark(t, item, moves, 14), SHAPE_TOP))
    .child(box);
}

function nestedRow(t, item, height, moves) {
  const inner = div().flex().flex_1().items_center().gap(6).px(10)
    .child(itemMark(t, item, moves, 12))
    // The title keeps its part of the row before the muted words are cut (R269).
    .child(grow(t, item.title, TYPE.overline).min_w("40%"))
    .child(caption(t, item.about).min_w(0))
    .child(right(t, item.time));
  const box = div().flex_1().min_w(0).h(item.end ? height - GAP : height).flex().flex_col()
    .border_l(1).border_r(1).border_color(t.border)
    .when(item.selected, (el) => el.bg(t.raised))
    .when(item.end, (el) => el.border_b(1).rounded_b(RADIUS.tabButton))
    .child(div().h(1).mx(10).flex_none().bg(t.border))
    .child(inner);
  return row(height).child(lane(t, null)).child(box);
}

const ROWS = { turn: turnRow, start: startRow, act: actRow, sum: sumRow, files: filesRow, file: fileRow, card: cardRow, "card-live": cardRow, nested: nestedRow, more: moreRow };

// m = what timelineOf gave, or { words } when there is no timeline to draw. handle = a VirtualListScrollHandle; onItem(key, cx) gets the key
// of the item pressed (read it with pressOf).
export function timelineView(t, m, { handle, onItem }) {
  if (m.words) return stateLine(t, m.words);
  const { items, heights } = m;
  const moves = animated();
  const list = v_virtual_list(LIST, items.length, heights, (i) => items[i].key,
    (range) => items.slice(range.start, range.end).map((item, i) => ROWS[item.kind](t, item, heights[range.start + i], moves)))
    .size_full().track_scroll(handle).on_item_click((key, cx) => onItem(key, cx));
  return div().relative().flex_1().min_h(0).w_full().child(list).child(Scrollbar.vertical(LIST).absolute().inset_0());
}
