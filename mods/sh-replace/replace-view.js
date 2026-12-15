// The Replace dialog, drawn: the review (words, checks, one virtual list), the run, the outcome and the way back. Pure functions of plain
// values plus callbacks; main.js owns what they show. Colors are theme names read from `t`. A state is always a shape or a word too.
import { div, svg } from "gpui-kit";
import { Scrollbar, v_virtual_list } from "gpui-base";
import { CLEAR, RADIUS, TYPE } from "./tokens.js";
import { Button, divider, footer, stateLine } from "./ui.js";
import { endOf, fileState, fileWords, headline, matchWords, startOf } from "./replace-model.js";

const ROW = 26;
// How many characters a row draws of the line before the match, of the old text, and of the new text and the rest of the line. The first two
// are short so that the new text is always in view.
const BEFORE = 40;
const OLD = 60;
const SHOWN = 300;

const mono = (el, font) => (font ? el.font_family(font) : el);

// all = a check, some = a bar, none = an empty box.
function checkBox(t, value) {
  const box = div().size(14).flex_none().flex().items_center().justify_center().rounded(RADIUS.mark).border(1).border_color(t.input).text_color(t.foreground);
  if (value === "all") return box.child(svg("mods/sh-replace/check.svg").size(12).flex_none());
  return value === "some" ? box.child(div().w(8).h(2).bg(t.foreground)) : box;
}

const row = (t, current) => div().w_full().h(ROW).flex().items_center().gap(8).px(12).overflow_hidden().whitespace_nowrap()
  .rounded(RADIUS.row).border(1).border_color(current ? t.input : CLEAR);

const fileRow = (t, file, current) => row(t, current)
  .child(checkBox(t, fileState(file)))
  .child(div().flex_1().min_w(0).truncate().text_size(TYPE.ui).font_weight(600).text_color(t.foreground).child(file.path))
  .child(div().flex_none().text_size(TYPE.caption).text_color(t.muted).child(matchWords(file.matches.length)));

function matchRow(t, m, current, font) {
  const lead = endOf(m.text.slice(0, m.start).trimStart(), BEFORE), tail = startOf(m.text.slice(m.end), SHOWN);
  const part = (text) => div().flex_none().text_color(t.muted).child(text);
  const line = mono(div().flex_1().min_w(0).flex().items_center().overflow_hidden().text_size(TYPE.code), font)
    .when(lead !== "", (el) => el.child(part(lead)))
    .child(part(startOf(m.text.slice(m.start, m.end), OLD)).bg(t.raised).rounded(2).px(2).line_through())
    .when(m.to !== "", (el) => el.child(div().flex_none().font_weight(600).text_color(t.foreground).bg(t.raised).rounded(2).px(2).child(startOf(m.to, SHOWN))))
    .when(tail !== "", (el) => el.child(part(tail)));
  return row(t, current).pl(28)
    .child(checkBox(t, m.checked ? "all" : "none"))
    .child(mono(div().w(44).flex_none().flex().justify_end().text_size(TYPE.codeSmall).text_color(t.muted).child(String(m.line)), font))
    .child(line);
}

const titleRow = (t, current) => row(t, current).text_size(TYPE.overline).font_weight(600).text_color(t.foreground).child("These files will not be changed");

const apartRow = (t, item, current) => row(t, current).opacity(0.7)
  .child(div().min_w(0).truncate().text_size(TYPE.ui).text_color(t.foreground).child(item.path))
  .child(div().flex_none().text_size(TYPE.caption).text_color(t.muted).child(item.reason));

function drawRow(t, r, current, font) {
  if (r.kind === "file") return fileRow(t, r.file, current);
  if (r.kind === "match") return matchRow(t, r.match, current, font);
  return r.kind === "title" ? titleRow(t, current) : apartRow(t, r.item, current);
}

const button = (t, id, label, variant, press, more) => Button(id, t, { label, variant, size: "md", onClick: (_e, cx) => press(cx), ...more });
const bar = (t, words, ...buttons) => div().flex().flex_col().flex_none().child(divider(t)).child(footer(t, div().flex_1().min_w(0).truncate().child(words), ...buttons).h(44));
const body = () => div().flex().flex_col().flex_1().min_h(0).w_full();
const heading = (t, text) => div().flex_1().min_w(0).text_size(TYPE.ui).font_weight(600).text_color(t.foreground).child(text);

// m = { tree, rows: rowsOf(tree), at: the row the keys are on (-1: none), checked: how many matches, notes: [words], font, handle }.
// on = { row(key, cx), all(cx), none(cx), write(cx), cancel(cx) }. A row has no handler: a press on it comes from the list, with its key.
export function reviewView(t, m, on) {
  const list = v_virtual_list("replace-rows", m.rows.length, ROW, (i) => m.rows[i].key,
    (range) => m.rows.slice(range.start, range.end).map((r, i) => drawRow(t, r, range.start + i === m.at, m.font)))
    .id("replace-rows").size_full().track_scroll(m.handle).on_item_click((key, cx) => on.row(key, cx));
  return body()
    .child(div().flex().flex_none().items_center().gap(6).px(16).pb(8).child(heading(t, headline(m.tree)))
      .child(button(t, "replace-all", "Select all", "outline", on.all, { size: "sm" }))
      .child(button(t, "replace-none", "Select none", "outline", on.none, { size: "sm" })))
    .when(m.notes.length > 0, (el) => el.child(div().flex().flex_col().flex_none().gap(2).px(16).pb(8)
      .children(m.notes.map((text) => div().text_size(TYPE.caption).text_color(t.foreground).child(text)))))
    .child(div().relative().flex_1().min_h(0).mx(4).child(list).child(Scrollbar.vertical("replace-rows").absolute().inset_0()))
    .child(bar(t, "↑ ↓ Move · Space Check · Esc Cancel",
      button(t, "replace-cancel", "Cancel", "outline", on.cancel),
      button(t, "replace-run", `Replace ${matchWords(m.checked)}`, "primary", on.write, { tip: "Write the checked matches", disabled: m.checked ? null : m.tree.files.length ? "Check a match first" : "These files cannot be changed" })));
}

// Only words and a way out.
export const wordsView = (t, words, close) => body().child(stateLine(t, words)).child(bar(t, "", button(t, "replace-close", "Close", "outline", close)));

// The way out while a write may still be on its way: what was written stays written, and stays in the way back.
const leaveButton = (t, close) => button(t, "replace-leave", "Close", "outline", close, { tip: "Close; what was started goes on by itself" });

export const undoingView = (t, close) => body().child(stateLine(t, "Putting the files back…")).child(bar(t, "", leaveButton(t, close)));

// While it writes. stopping: Stop was pressed; then the dialog can be closed, also when the last write never answers.
export const writeView = (t, { done, stopping }, stop, close) => body()
  .child(stateLine(t, stopping ? "Stopping after this file…" : `Writing… ${fileWords(done)} done`))
  .child(bar(t, "", stopping && leaveButton(t, close), button(t, "replace-stop", "Stop", "outline", stop, { tip: "End after the file that is being written", disabled: stopping ? "Stopping" : null })));

// The end of a run or of an undo, and the offer of the way back: a title and one line for each file.
// undo: what the Undo button does, or null when there is no way back.
export const reportView = (t, { title, lines }, undo, close) => body()
  .child(div().flex().flex_none().px(16).pb(8).child(heading(t, title)))
  .child(div().id("replace-lines").flex().flex_col().flex_1().min_h(0).overflow_y_scrollbar().px(16).pb(8).gap(4)
    .children(lines.map((text) => div().flex_none().text_size(TYPE.caption).text_color(t.foreground).child(text))))
  .child(bar(t, "",
    undo && button(t, "replace-undo", "Undo", "outline", undo, { tip: "Put back the files that did not change since" }),
    button(t, "replace-close", "Close", "primary", close)));
