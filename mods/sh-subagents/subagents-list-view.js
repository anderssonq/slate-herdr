// The two lists of the Subagents module (Working and Finished): one virtual list each, 66 px rows. A row has no id and no handler of its
// own: the press is the list's on_item_click, and its key is the subagent id (Herdr throws on a handler inside a row).
// State is a shape and a word, in `foreground` or `muted` only (ADR-0003). Pure functions of a plain model.
import { div, svg } from "gpui-kit";
import { v_virtual_list, Scrollbar } from "gpui-base";
import { animated, workingMark } from "./motion.js";
import { RADIUS, TYPE } from "./tokens.js";
import { rowView, tokensOf, tokensTip } from "./subagents-model.js";

export const ICONS = {
  working: "mods/sh-subagents/working.svg",
  check: "mods/sh-subagents/check.svg",
  close: "mods/sh-subagents/close.svg",
  blocked: "mods/sh-subagents/blocked.svg",
  idle: "mods/sh-subagents/idle.svg",
};

// The mark of a state, for every view of the module: the shape, turning (with the Animations option) for one that works.
export function mark(shape, works, moves, size, ink) {
  const el = works ? workingMark(ICONS.working, "mods/sh-subagents/turning.svg", moves) : svg(ICONS[shape]);
  return el.size(size).flex_none().text_color(ink);
}
const ROW_H = 66;
const INDENT = 14;
const ICON = 14;

// The rows of sectionsOf (with `selected` set) as what is drawn; `tip` names the cache reads that the token count leaves out, and `works` is a
// subagent that works now (a quiet one stays still).
export function listRows(rows, details, now) {
  return rows.map((r) => {
    const tokens = tokensOf(details[r.id]);
    return { ...rowView(r, details[r.id], now), works: r.state === "working" && r.quiet !== true, tip: tokens ? tokensTip(tokens.cacheRead) : null };
  });
}

function row(t, v, moves) {
  const second = [v.from, v.meta].filter(Boolean).join(" · ");
  const meta = div().truncate().text_size(TYPE.caption).text_color(t.muted).child(second);
  const icon = mark(v.shape, v.works, moves, ICON, v.shape === "working" ? t.foreground : t.muted);
  const head = div().flex().items_center().gap(6)
    .child(icon)
    .child(div().flex_1().min_w(0).truncate().text_size(TYPE.ui).text_color(t.foreground).child(v.title))
    .child(div().flex_none().text_size(TYPE.caption).text_color(t.muted).child(v.time));
  return div().w_full().h(ROW_H).flex_none().flex().items_center().px(8)
    .child(div().flex().flex_col().justify_center().gap(2).size_full().pl(8 + v.indent * INDENT).pr(8).rounded(RADIUS.row)
      .when(v.selected, (el) => el.bg(t.raised))
      .child(head)
      .child(v.tip ? meta.tooltip(v.tip) : meta)
      .child(div().truncate().text_size(TYPE.caption).text_color(t.muted).child(v.last)));
}

// rows = listRows(...); handle = a VirtualListScrollHandle; onItem(key, cx) gets the subagent id of the row pressed.
export function listView(t, { id, rows, handle, onItem }) {
  const moves = animated();
  const list = v_virtual_list(id, rows.length, ROW_H, (i) => rows[i].key, (range) => rows.slice(range.start, range.end).map((r) => row(t, r, moves)))
    .size_full().track_scroll(handle).on_item_click((key, cx) => onItem(key, cx));
  return div().relative().flex_1().min_h(0).w_full().child(list).child(Scrollbar.vertical(id).absolute().inset_0());
}
