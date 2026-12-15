// The Results body of the Search card: the hit groups (file name, folder, count pill), the hit rows (line number, the line with the match
// marked: foreground, 600, raised fill), the ⇥ expansion of a hit, the cap line and the words of the states (SIDEBAR-SPEC 11.8, the #modules
// Search scenes). Pure functions of a plain model plus callbacks; main.js owns the state. No button of its own: a row or a group header is a
// press target, not a Button. Colors are theme names read from `t`.
import { div, svg, image } from "gpui-kit";
import { RADIUS, TYPE, CLEAR } from "./tokens.js";
import { ICON_PX } from "./file-icons.js";
import { inset, stateLine } from "./ui.js";

const ICONS = "mods/sh-search";

// The line cut into plain and marked pieces; the indent is dropped and the marks move with it.
export function segments(text, marks) {
  const lead = text.length - text.trimStart().length;
  const body = text.slice(lead);
  const list = (Array.isArray(marks) ? marks : [])
    .filter((m) => Number.isFinite(m?.start) && Number.isFinite(m?.end))
    .map((m) => ({ ...m, start: Math.max(0, m.start - lead), end: Math.min(body.length, m.end - lead) }))
    .filter((m) => m.end > m.start)
    .sort((a, b) => a.start - b.start);
  const out = [];
  let at = 0;
  for (const m of list) {
    if (m.start < at) continue;
    if (m.start > at) out.push({ text: body.slice(at, m.start), mark: false });
    out.push({ text: body.slice(m.start, m.end), mark: true, ...(m.to === undefined ? {} : { to: m.to }) });
    at = m.end;
  }
  if (at < body.length) out.push({ text: body.slice(at), mark: false });
  return out;
}

const mono = (el, font) => (font ? el.font_family(font) : el);
const muted = (t, size, text) => div().flex_none().text_size(size).text_color(t.muted).child(text);

const marked = (t, text) => div().flex_none().font_weight(600).text_color(t.foreground).bg(t.raised).rounded(2).px(2).child(text);
const struck = (t, text) => div().flex_none().text_color(t.muted).bg(t.raised).rounded(2).px(2).line_through().child(text);

// The line of a hit: muted text, the match in foreground 600 on the raised fill. With `replacing` a match that has a new text is struck
// through and the new text, if any, is beside it.
function lineText(t, hit, font, replacing = false) {
  const row = div().flex_1().min_w(0).flex().items_center().overflow_hidden().whitespace_nowrap().text_size(TYPE.code).text_color(t.muted);
  const parts = segments(hit.text ?? "", hit.marks).flatMap((s) => {
    if (!s.mark) return [div().flex_none().child(s.text)];
    if (!replacing || s.to === undefined) return [marked(t, s.text)];
    return [struck(t, s.text), ...(s.to ? [marked(t, s.to)] : [])];
  });
  return mono(parts.reduce((acc, part) => acc.child(part), row), font);
}

// One hit row, 24 px. The selected row has the 1 px `input` outline (SIDEBAR-SPEC 11.8); a click opens the hit, a right click opens its menu.
function hitRow(t, row, on, font, replacing) {
  const { hit } = row;
  const commit = hit.scope === "commits";
  const el = div().id(`hit-${row.key}`).flex().items_center().flex_none().h(24).mx(8).pl(12).pr(8).gap(10)
    .rounded(RADIUS.row).border(1).border_color(row.selected ? t.input : CLEAR).cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click((e, cx) => on.hit(hit, cx))
    .on_mouse_down("right", (e, cx) => on.hitMenu(hit, e, cx));
  if (commit) {
    return el
      .child(mono(div().w(52).flex_none().text_size(TYPE.codeSmall).text_color(t.muted).child(String(hit.hash).slice(0, 7)), font))
      .child(lineText(t, hit, font))
      .child(muted(t, TYPE.codeSmall, hit.age ?? ""));
  }
  return el
    .child(mono(div().w(30).flex_none().flex().justify_end().text_size(TYPE.codeSmall).text_color(t.muted).child(String(hit.line)), font))
    .child(lineText(t, hit, font, replacing));
}

// A group header, 28 px: chevron, file icon (Files and Vault groups, when `g.icon` is set), name, folder, count pill. A click folds or opens that group only.
function groupHead(t, g, on, font) {
  return div().id(`group-${g.key}`).flex().items_center().flex_none().h(28).px(16).gap(6).cursor_pointer()
    .hover((s) => s.bg(t.hover))
    .on_click((e, cx) => on.group(g, cx))
    .on_mouse_down("right", (e, cx) => on.groupMenu(g, e, cx))
    .child(svg(`${ICONS}/${g.folded ? "chevron-right" : "chevron-down"}.svg`).size(12).flex_none().text_color(t.muted))
    .children(g.icon ? [image(g.icon).size(ICON_PX).flex_none()] : [])
    .child(div().flex_none().max_w(160).truncate().text_size(TYPE.ui).font_weight(600).text_color(t.foreground).child(g.title))
    .child(mono(div().flex_1().min_w(0).truncate().text_size(TYPE.codeSmall).text_color(t.muted).child(g.folder), font))
    .child(div().flex_none().min_w(18).h(18).px(5).flex().items_center().justify_center().rounded_full().bg(t.raised)
      .text_size(TYPE.caption).font_weight(600).text_color(t.foreground).child(String(g.count)));
}

const contextLine = (t, n, text, hit, font) => div().flex().items_center().h(20).gap(10).pl(12).pr(8)
  .child(mono(div().w(26).flex_none().flex().justify_end().text_size(TYPE.codeSmall).text_color(t.muted).child(String(n)), font))
  .child(mono(div().flex_1().min_w(0).truncate().text_size(TYPE.code).text_color(hit ? t.foreground : t.muted).child(text), font));

// The ⇥ expansion under a hit: its lines (the hit line in foreground), a commit's message lines, or the words of a file that cannot be shown.
function contextBlock(t, dark, key, ctx, font) {
  const box = (...children) => inset(t, dark, ...children).id(`ctx-${key}`).py(4).mt(2).mb(4);
  const word = (text) => div().px(12).h(20).flex().items_center().text_size(TYPE.caption).text_color(t.muted).child(text);
  if (ctx.kind === "lines") return box(...ctx.lines.map((l) => contextLine(t, l.n, l.text, l.hit, font)));
  if (ctx.kind === "commit") return box(...(ctx.lines.length ? ctx.lines.map((l) => contextLine(t, "", l, false, font)) : [word("Nothing more in the message")]));
  return box(word(ctx.message ?? "Loading…"));
}

const noteLine = (t, text) => div().px(16).py(2).text_size(TYPE.caption).text_color(t.muted).child(text);

// m = { kind, text, font, replacing (the Replace field is open), groups: [{ key, scope, title, folder, icon, count, folded, rows: [{ key, hit, selected, context, notice }] }], cap, notes: [{ scope, text }] }
// on = { group(g, cx), groupMenu(g, e, cx), hit(hit, cx), hitMenu(hit, e, cx) }. `scroll` is the ScrollHandle of the list.
// -> { view, indexOf } where indexOf[key] is the position of a hit row among the children of the list (for scroll_to_item).
export function resultsBody(t, dark, m, on, scroll) {
  const notes = m.notes.map((n) => div().flex().items_center().flex_none().px(16).py(2).gap(8)
    .child(div().flex_none().text_size(TYPE.caption).font_weight(600).text_color(t.muted).child(n.label))
    .child(div().flex_1().min_w(0).text_size(TYPE.caption).text_color(t.muted).child(n.text)));
  if (m.kind === "loading") return { view: stateLine(t, m.text), indexOf: {} };
  if (m.kind === "idle") return { view: div().flex().flex_col().flex_1().min_h(0), indexOf: {} };
  if (m.kind === "error" || m.kind === "empty") {
    const lines = m.kind === "empty" ? [stateLine(t, m.text)] : [];
    return { view: div().id("search-results").flex().flex_col().flex_1().min_h(0).children([...lines, ...notes]), indexOf: {} };
  }
  const items = [], indexOf = {};
  for (const g of m.groups) {
    items.push(groupHead(t, g, on, m.font));
    if (g.folded) continue;
    for (const row of g.rows) {
      indexOf[row.key] = items.length;
      items.push(hitRow(t, row, on, m.font, m.replacing));
      if (row.context) items.push(contextBlock(t, dark, row.key, row.context, m.font));
      if (row.notice) items.push(div().id(`note-${row.key}`).px(24).py(2).text_size(TYPE.caption).text_color(t.muted).child(row.notice));
    }
  }
  if (m.cap) items.push(noteLine(t, m.cap));
  items.push(...notes);
  const view = div().id("search-results").flex().flex_col().flex_1().min_h(0).overflow_y_scrollbar().track_scroll(scroll).pb(8).children(items);
  return { view, indexOf };
}
