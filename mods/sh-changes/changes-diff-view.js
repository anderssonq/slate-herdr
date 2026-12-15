// The diff of the Changes module: a header (file name, the Files, Split, Wrap, Whole file and Viewed toggles, the Stage or Unstage pill)
// and the rows of the diff in an inset box, unified or split, as a virtual list with one row height; a picture shows its two sides
// instead (changes-image-view.js). Pure functions of a model.
// Colors are theme names: the fills of a change and its word, and the colors of code, are read here (AC-B4-DIFF-1, AC-D2-DIFF-5).
// A row built inside the list renderer has no id, no handler and no tooltip (the host throws): the handlers sit outside it.
import { div } from "gpui-kit";
import { v_virtual_list, Scrollbar } from "gpui-base";
import { TYPE } from "./tokens.js";
import { MAX_LINES, ROW_H, SIGN_W, cellCols, numWidth } from "./diff.js";
import { language, pieces, spans } from "./syntax.js";
import { lineOf } from "./changes-diff-model.js";
import { Button, inset, stateLine } from "./ui.js";
import { pictureView } from "./changes-image-view.js";

const MONO = "Menlo";
const SIGNS = { add: "+", del: "−", context: "" };
// The host draws a tab as nothing: it gets the spaces the wrap counts.
const TAB = " ".repeat(cellCols("\t"));

// The look of a changed line by its kind: the line fill, the sign and the changed-word fill. A theme without a key: none of it,
// and the sign in foreground (AC-B4-THEME-1, AC-D2-DIFF-5).
const looks = (t) => ({
  add: { fill: t.diff_add_bg, sign: t.diff_add, word: t.diff_add_word },
  del: { fill: t.diff_del_bg, sign: t.diff_del, word: t.diff_del_word },
});

const toneColor = (t, tone) => ({ comment: t.code_comment, string: t.code_string, number: t.code_number, keyword: t.code_keyword })[tone] ?? t.foreground;

// The colors of the part [at, at + length) of a line: a piece of a cut line has the colors of the whole one.
const spansIn = (found, at, length) => found.filter((s) => s.end > at && s.start < at + length)
  .map((s) => ({ ...s, start: Math.max(0, s.start - at), end: Math.min(length, s.end - at) }));

// A line over this many characters has no colors: scanning it would cost more than it shows (R119.4).
const MAX_COLORED = 10000;

// The colors of a whole line, found once for all the rows it was cut into.
const found = new WeakMap();
function spansOfLine(id, text, grammar) {
  if (!found.has(id)) found.set(id, text.length > MAX_COLORED ? [] : spans(text, grammar));
  return found.get(id);
}

// The pieces of one line, made only when the list asks for its row and kept for it (a row is never changed).
const made = new WeakMap();
function piecesOf(line, grammar) {
  if (!made.has(line)) {
    const { id, text, at } = lineOf(line);
    made.set(line, pieces(line.text, line.word ?? null, spansIn(spansOfLine(id, text, grammar), at, line.text.length)));
  }
  return made.get(line);
}

// The pieces that start inside the first `cols` characters: a piece past them is clipped anyway (Wrap off), so it is not built.
function visible(parts, cols) {
  let at = 0;
  return parts.filter((p) => { const keep = at < cols; at += p.text.length; return keep; });
}

// The code of one line, clipped; a line too long for the cell already comes cut into rows (wrapRows).
function code(c, look, line) {
  const { t } = c;
  const parts = visible(piecesOf(line, c.grammar), c.cols).map((p) => div().flex_none().whitespace_nowrap().text_color(toneColor(t, p.tone))
    .when(p.word && Boolean(look?.word), (el) => el.bg(look.word)).child(p.text.replaceAll("\t", TAB)));
  return div().flex_1().min_w(0).h_full().overflow_hidden().child(div().flex().h_full().flex_none().items_center().children(parts));
}

const numCell = (t, width, n) => div().w(width).flex_none().flex().justify_end().px(4).text_color(t.muted).child(n === null || n === undefined ? "" : String(n));

// A row that goes on from the line above (cont) shows no sign.
const signCell = (t, look, kind, cont) =>
  div().w(SIGN_W).flex_none().flex().justify_center().text_color(look?.sign ?? t.foreground).child(cont ? "" : SIGNS[kind] ?? "");

const row = () => div().flex().w_full().h(ROW_H).flex_none().items_center();

const banner = (t, text) => row().px(8).truncate().text_color(t.muted).child(text);

// Unified: one number column (the new number, else the old one), the sign, the code.
function unified(c, line) {
  const { t } = c, look = looks(t)[line.kind];
  return row().when(Boolean(look?.fill), (el) => el.bg(look.fill))
    .child(numCell(t, c.nw, line.new ?? line.old)).child(signCell(t, look, line.kind, line.cont)).child(code(c, look, line));
}

// One side of a split row; a null cell is the side that has no line, filled with `raised`.
function side(c, cell) {
  const { t, nw } = c;
  if (!cell) return div().flex_1().min_w(0).h_full().bg(t.raised);
  if (cell.kind === "note") return div().flex().flex_1().min_w(0).h_full().items_center().child(div().w(nw + SIGN_W).flex_none()).child(div().truncate().text_color(t.muted).child(cell.text));
  const look = looks(t)[cell.kind];
  return div().flex().flex_1().min_w(0).h_full().items_center().when(Boolean(look?.fill), (el) => el.bg(look.fill))
    .child(numCell(t, nw, cell.no)).child(signCell(t, look, cell.kind, cell.cont)).child(code(c, look, cell));
}

// The title of the picked hunk: the `selected` fill and its number, before the line it starts at.
const pickedTitle = (t, r, hunk) => row().px(8).truncate().bg(t.selected).text_color(t.foreground).child(`Hunk ${hunk.at + 1} of ${hunk.total} · ${r.title}`);

// `c` = { t, nw, grammar, cols, hunk }: the theme, the number column, the language, the columns that show and the picked hunk.
function drawRow(c, r, i) {
  const { t, nw } = c;
  if (r.type === "hunk") return c.hunk?.row === i ? pickedTitle(t, r, c.hunk) : banner(t, r.title);
  if (r.type === "tail") return banner(t, r.text);
  // Show and Hide of the lines between hunks: words that a press acts on (on_item_click of the list).
  if (r.type === "gap" || r.type === "hide") return row().px(8).truncate().text_color(t.accent).child(r.text);
  if (r.type === "note") return row().child(div().w(nw + SIGN_W).flex_none()).child(div().truncate().text_color(t.muted).child(r.text));
  if (r.type === "pair") return row().child(side(c, r.left)).child(div().w(1).h_full().flex_none().bg(t.border)).child(side(c, r.right));
  return unified(c, r);
}

// The rows of the body and, last, the note of a body cut at MAX_LINES. Only an index is mapped, nothing is copied.
function listing(m) {
  const tail = m.more > 0 ? { type: "tail", key: "more", text: `Showing the first ${MAX_LINES} of ${m.more} lines` } : null;
  return { count: m.rows.length + (tail ? 1 : 0), at: (i) => (i < m.rows.length ? m.rows[i] : tail) };
}

// The key of a row is the row (R159.2): a press arrives with the key of what was clicked, wherever it is drawn now.
function lines(t, m, on) {
  const list = listing(m), c = { t, nw: numWidth(m.rows), grammar: language(m.file.path), cols: m.cols ?? Infinity, hunk: m.hunk };
  const items = v_virtual_list("diff-lines", list.count, ROW_H, (i) => String(list.at(i).key ?? i),
    (range) => Array.from({ length: Math.max(0, range.end - range.start) }, (_, i) => drawRow(c, list.at(range.start + i), range.start + i)))
    .id("diff-lines").size_full().track_scroll(m.handle).on_item_click((key, cx) => on.row(key, cx));
  return div().id("diff-scroll").relative().flex_1().min_h(0).overflow_hidden().font_family(MONO).text_size(TYPE.code).text_color(t.foreground)
    .child(items).child(Scrollbar.vertical("diff-lines").absolute().inset_0());
}

// `reason`: why it is off (a disabled Button says it in its tooltip and does nothing), or null.
const toggle = (t, id, label, on, tip, press, reason = null) =>
  Button(id, t, { label, variant: "outline", size: "sm", pressed: on, tip, disabled: reason, onClick: (_e, cx) => press(cx) });

// The toggles of the header. Files (the file column) is for the wide layout only.
function toggles(t, m, on) {
  const { prefs } = m;
  return [
    ...(m.wide ? [toggle(t, "diff-files", "Files", prefs.files, "Show or hide the file list", on.files)] : []),
    // Lit while the diff is in two columns, so a Split that has no room is not lit.
    toggle(t, "diff-mode", "Split", prefs.mode === "split" && !m.note, "Two columns or one (s)", on.mode, m.splitReason ?? null),
    toggle(t, "diff-wrap", "Wrap", prefs.wrap, "Wrap long lines (w)", on.wrap, m.wrapReason ?? null),
    toggle(t, "diff-whole", "Whole file", Boolean(m.whole), "Show every line of the file (f)", on.whole, m.wholeReason ?? null),
    toggle(t, "diff-viewed", "Viewed", m.viewed, m.viewed ? "Take the viewed mark off (v)" : "Mark the file as viewed (v)", on.viewed, m.viewReason ?? null),
  ];
}

// m = { file: row | null, pill: { action, label, reason } | null, prefs: { mode, wrap, files }, wide, oneBar, note, viewed: boolean, whole: boolean,
//   splitReason, wrapReason, wholeReason, viewReason: why those toggles are off | null, cols: the characters that show (Wrap off),
//   rows: [viewRows, each with its key] | null, picture: pictureView's model | null, notice: string | null, more: number,
//   focus: FocusHandle, handle: VirtualListScrollHandle, hunk: the picked one { at, total, row: its title's place in rows, label, reason } | null }.
// on = { act, files, mode, wrap, whole, viewed, hunk, row, key, press }: each toggle has one handler of the cx that asks; hunk(cx) stages the
// picked hunk; row(key, cx) is a click on a row of the diff; key(event, cx), press(cx).
export function diffView(t, dark, m, on) {
  const name = div().flex_1().min_w(0).truncate().text_size(TYPE.ui).font_weight(600).text_color(t.foreground).child(m.file?.path ?? "");
  // Stage or Unstage, of the picked hunk and of the file: the shared Button, outline sm.
  const action = (id, { label, reason }, press) => Button(id, t, { label, variant: "outline", size: "sm", disabled: reason, tip: label, onClick: (_e, cx) => press(cx) });
  const pills = [
    ...(m.hunk ? [action("diff-hunk-pill", m.hunk, on.hunk)] : []),
    ...(m.file && m.pill ? [action("diff-pill", m.pill, (cx) => on.act(m.file, m.pill.action, cx))] : []),
  ];
  const choices = m.file ? toggles(t, m, on) : [];
  const bar = (children) => div().flex().items_center().min_h(28).flex_none().gap(6).children(children);
  // One bar when there is room; in the panel the name and the pills come first and the toggles have their own bar.
  const header = div().id("diff-header").flex().flex_col().flex_none().pl(16).pr(12).py(2).gap(2)
    .children(m.oneBar ? [bar([name, ...choices, ...pills])] : [bar([name, ...pills]), ...(choices.length ? [bar(choices)] : [])]);
  const body = m.picture ? pictureView(t, m.picture) : m.rows ? lines(t, m, on) : stateLine(t, m.notice ?? "Loading…");
  return div().id("changes-diff").flex().flex_col().flex_1().min_w(0).min_h(0)
    .track_focus(m.focus).on_key_down((e, cx) => on.key(e, cx)).on_mouse_down("left", (_e, cx) => on.press(cx))
    .child(header)
    .child(inset(t, dark).flex_1().min_h(0).overflow_hidden().flex().flex_col().child(body));
}
