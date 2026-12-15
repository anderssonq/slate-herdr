// The upper part of the Git module: the header context (the branch button and ahead or behind in words), the five action pills,
// and the history, a virtual list of 48 px commit rows with the lane graph, the author's initials, the ref chips and the last row.
// Pure functions of a plain model plus callbacks `on`; main.js owns the state. Colors are theme names read from `t`.
// No `herdr` import: its `window` shadows the gpui global, so the lane strokes go through globalThis.window.
import { PathBuilder, div, svg } from "gpui-kit";
import { v_virtual_list, Scrollbar } from "gpui-base";
import { RADIUS, TYPE, dotFill } from "./tokens.js";
import { GRAPH_ROW, MAX_LANES, laneSegments } from "./git-lanes.js";
import { Button, inset } from "./ui.js";

const MONO = "Menlo";
const ROW_H = 48;
const FOOTER_H = 36;
// The lane cell: 36 wide for two lanes (rail-reference.html); the first lane at x 14.5, the next ones 14 px further.
const LANE_PITCH = 14;
const LANE_FIRST = 14.5;
const CELL_MIN = 36;
const CELL_MAX = MAX_LANES * LANE_PITCH + 8;
const DOT = 9;
// The author's circle, and the width of the list under which it goes.
const CIRCLE = 20;
const NARROW = 300;

// The geometry of a lane cell for `width` lanes: up to 6 lanes keep their pitch, more lanes share the widest cell.
const geometryOf = (width) => {
  const pitch = width <= MAX_LANES ? LANE_PITCH : (MAX_LANES * LANE_PITCH) / width;
  return { pitch, cell: Math.min(CELL_MAX, Math.max(CELL_MIN, Math.round(width * pitch + 8))) };
};
// lib's lane x is 13 + pitch * lane (a pad of 6 and half a pitch); the stroke layer is moved to the 14.5 of the reference.
const laneCenter = (col, geo) => LANE_FIRST + col * geo.pitch;
const LAYER_SHIFT = LANE_FIRST - 13;

// ---- header ----

// The context text of the module header: the branch name at the left, a button for the branch list (`toggle(cx)`), and
// "N ahead of origin" at the right. A long name is cut, the chevron and the words at the right are not.
export function headerContext(t, model, toggle) {
  const branch = div().id("git-branch").min_w(0).h(25).flex().items_center().gap(4).px(6.5).rounded(RADIUS.row)
    .text_size(TYPE.title).font_weight(400).text_color(t.foreground)
    .tooltip(`${model.badge}: show the branches`).cursor_pointer().hover((s) => s.bg(t.hover)).on_click((_e, cx) => toggle(cx))
    .child(div().min_w(0).truncate().child(model.badge))
    .child(svg("mods/sh-git/chevron-down.svg").size(12).flex_none().text_color(t.muted));
  return div().flex().items_center().w_full().min_w(0)
    .child(branch)
    .child(div().flex_1())
    .child(div().flex_none().text_size(TYPE.caption).text_color(t.muted).child(model.sync));
}

// ---- action pills ----

// One Button outline sm (the same as Stage in Changes). Disabled: the Button's disabled look, the reason as its tooltip, no press.
// model = pillsOf(...); on = { press(action, cx) }.
export const pillRow = (t, pills, on) =>
  div().id("git-pills").flex().flex_wrap().flex_none().items_center().gap(4).px(12).pb(14).children(pills.map((p) => Button(`git-pill-${p.action}`, t, {
    label: p.label, variant: "outline", size: "sm", disabled: p.disabled ? (p.reason || true) : false, onClick: (_e, cx) => on.press(p.action, cx),
  })));

// ---- history ----

// The strokes of one row: lib's segments in a GRAPH_ROW high cell, stretched to the 48 px row. A bend is an elbow (the
// reference draws a horizontal line at the row's center), so lib's curve is a line to its control point and one to its end.
function strokeOf(t, row, geo) {
  const scale = ROW_H / GRAPH_ROW;
  let path = PathBuilder.stroke(1);
  for (const { ops } of laneSegments(row, geo)) {
    for (const [op, ...n] of ops) {
      if (op === "M") path = path.move_to(n[0], n[1] * scale);
      else if (op === "L") path = path.line_to(n[0], n[1] * scale);
      else path = path.line_to(n[0], n[1] * scale).line_to(n[2], n[3] * scale);
    }
  }
  return globalThis.window.paint_path(path.build(), t.input).absolute().top(0).left(0).size_full();
}

// HEAD: filled `foreground`. Every other commit: a `muted` ring of 1.5 px on the card fill (H2).
function dotOf(t, dark, row, geo) {
  const base = div().absolute().left(laneCenter(row.lane.col, geo) - DOT / 2).top((ROW_H - DOT) / 2).size(DOT).rounded_full();
  return row.dot === "head" ? base.bg(t.foreground) : base.bg(dotFill(t, dark)).border(1.5).border_color(t.muted);
}

function laneCell(t, dark, row, geo) {
  return div().relative().w(geo.cell).flex_none().self_stretch()
    .child(div().absolute().top(0).bottom(0).left(LAYER_SHIFT).w(geo.cell).child(strokeOf(t, row.lane, geo)))
    .child(dotOf(t, dark, row, geo));
}

// The row above the commits has no lane: a dashed ring in the first one, in place of the dot.
const dashedCell = (t, geo) => div().relative().w(geo.cell).flex_none().self_stretch()
  .child(div().absolute().left(laneCenter(0, geo) - DOT / 2).top((ROW_H - DOT) / 2).size(DOT).rounded_full().border(1.5).border_dashed().border_color(t.muted));

// The fill is also the one of the selected row: the border keeps the circle visible there.
const circle = (t, initials) => div().flex_none().size(CIRCLE).rounded_full().flex().items_center().justify_center()
  .bg(t.hover).border(1).border_color(t.input).text_size(9).font_weight(600).text_color(t.foreground).child(initials);

// 20 high, 1 px `input` outline, the ref name and, when the commit has more refs, how many.
function chip(t, c) {
  return div().flex_none().h(20).max_w(120).flex().items_center().gap(4).px(8).rounded_full().border(1).border_color(t.input)
    .text_size(TYPE.caption).font_weight(500).text_color(t.foreground)
    .child(div().min_w(0).truncate().child(c.label))
    .when(c.more > 0, (el) => el.child(div().flex_none().font_weight(400).text_color(t.muted).child(`+${c.more}`)));
}

// The side of a comparison this commit is, in a word.
const sideMark = (t, word) => div().flex_none().h(20).flex().items_center().px(6).rounded(RADIUS.row).border(1).border_color(t.foreground)
  .text_size(TYPE.caption).font_weight(600).text_color(t.foreground).child(word);

// A row built inside the list renderer has no id, no hover and no handler: the click is the list's on_item_click.
function commitRow(t, dark, geo, row, narrow) {
  return div().w_full().h(ROW_H).flex_none().flex().items_center().px(8)
    .child(div().flex().items_center().gap(8).size_full().pr(8).rounded(RADIUS.row).when(row.selected, (el) => el.bg(t.raised))
      .child(row.kind === "commit" ? laneCell(t, dark, row, geo) : dashedCell(t, geo))
      .child(div().flex_1().min_w(0)
        .child(div().truncate().text_size(TYPE.ui).text_color(t.foreground).child(row.message))
        .child(div().truncate().mt(2).font_family(MONO).text_size(TYPE.codeSmall).text_color(t.muted).child(row.meta)))
      .when(Boolean(row.mark), (el) => el.child(sideMark(t, row.mark)))
      .when(row.kind === "commit" && !narrow, (el) => el.child(circle(t, row.initials)))
      .when(Boolean(row.chip), (el) => el.child(chip(t, row.chip))));
}

const footerRow = (t, footer) =>
  div().w_full().h(FOOTER_H).flex_none().flex().items_center().pl(52).pr(16).text_size(TYPE.caption).text_color(t.muted)
    .when(footer.kind === "more", (el) => el.text_color(t.foreground)).child(footer.text);

// The bar over the history of one file.
export const fileLogBar = (t, dark, path, close) => inset(t, dark,
  div().flex_1().min_w(0).truncate().text_size(TYPE.ui).text_color(t.foreground).tooltip(path).child(`History of ${path.slice(path.lastIndexOf("/") + 1)}`),
  Button("git-filelog-close", t, { icon: "mods/sh-git/close.svg", variant: "ghost", size: "sm", tip: "Show the whole history", onClick: (_e, cx) => close(cx) }),
).id("git-filelog-bar").flex().flex_none().items_center().gap(8).pl(10).pr(4).h(28).mb(6);

// m = historyModel(...) (empty: no commit); handle = a VirtualListScrollHandle; narrow: no room for the circles;
// bar = fileLogBar(...) | null. on = { down(event), item(key, cx), menu(key, event, cx), narrow(is, cx) }: the key is a commit hash,
// "uncommitted", "more" or "end". `down` comes before `item` and is the one that has the modifier keys.
export function historyView(t, dark, m, handle, narrow, bar, on) {
  const geo = geometryOf(m.width);
  const items = [...m.rows.map((r) => ({ key: r.key, row: r })), ...(m.footer ? [{ key: m.footer.kind, footer: m.footer }] : [])];
  const sizes = items.map((i) => (i.row ? ROW_H : FOOTER_H));
  const list = v_virtual_list("git-rows", items.length, sizes, (i) => items[i].key,
    (range) => items.slice(range.start, range.end).map((i) => (i.row ? commitRow(t, dark, geo, i.row, narrow) : footerRow(t, i.footer))))
    .id("git-rows").size_full().track_scroll(handle)
    .on_item_click((key, cx) => on.item(key, cx)).on_item_secondary_click((key, e, cx) => on.menu(key, e, cx));
  return div().id("git-history").relative().flex().flex_col().flex_1().min_h(0).py(8).on_size_change((size, cx) => on.narrow(size.width < NARROW, cx))
    .on_mouse_down("left", (e) => on.down(e))
    .when(Boolean(bar), (el) => el.child(bar))
    .child(div().relative().flex_1().min_h(0).w_full().child(list).child(Scrollbar.vertical("git-rows").absolute().inset_0()));
}
