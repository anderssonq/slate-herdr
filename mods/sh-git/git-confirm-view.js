// What a Git write shows between the pills and the history: its confirm card (nothing runs before its yes), and the outcome of a write
// that ran, did not run or failed, with the command that brings back what it took away. Pure functions of a plain model `m` and
// callbacks `on`; main.js owns the state and the gate. Colors are theme names read from `t`.
import { div } from "gpui-kit";
import { Input } from "gpui-base";
import { RADIUS, TYPE, cardFill } from "./tokens.js";
import { Button, field } from "./ui.js";

// A Button sm of a card. `reason` set: the Button's disabled look, the reason as its tooltip, no press.
// A card can open under the pointer: the second click of a double click never confirms it.
const button = (t, id, label, solid, reason, run) => Button(id, t, {
  label, variant: solid ? "primary" : "outline", size: "sm", disabled: reason || false,
  onClick: (e, cx) => { if (!(e?.click_count > 1)) run(cx); },
});

const box = (t, dark, id) =>
  div().id(id).flex().flex_col().flex_none().gap(8).mx(12).mb(14).p(12).rounded(RADIUS.row).border(1).border_color(t.border).bg(cardFill(t, dark));
const textLine = (t, text) => div().text_size(TYPE.ui).text_color(t.foreground).child(text);

// m = { text, notes: more lines in words, yes, input: InputState | null, error: string | null, busyReason: string | null }; on = { confirm, cancel }.
function confirmCard(t, dark, m, on) {
  return box(t, dark, "git-confirm")
    .child(textLine(t, m.text))
    .children(m.notes.map((note) => textLine(t, note)))
    .when(Boolean(m.input), (el) => el.child(field(t, dark, Input.new(m.input).flex_1().min_w(0).text_size(TYPE.ui).text_color(t.foreground))))
    .when(Boolean(m.error), (el) => el.child(div().id("git-confirm-error").text_size(TYPE.caption).text_color(t.foreground).child(m.error)))
    .child(div().flex().items_center().justify_end().gap(8)
      .child(button(t, "git-confirm-no", "Cancel", false, null, (cx) => on.cancel(cx)))
      .child(button(t, "git-confirm-yes", m.yes, true, m.busyReason, (cx) => on.confirm(cx))));
}

// m = { title, lines, back?: { command } }: the outcome of lib (done, failed, did not run, git did not answer).
function outcome(t, dark, m, on) {
  return box(t, dark, "git-result")
    .child(div().text_size(TYPE.ui).font_weight(600).text_color(t.foreground).child(m.title))
    .children(m.lines.map((line) => textLine(t, line)))
    .when(Boolean(m.back), (el) => el.child(div().font_family("Menlo").text_size(TYPE.codeSmall).text_color(t.foreground).child(m.back.command)))
    .child(div().flex().items_center().justify_end().gap(8)
      .when(Boolean(m.back), (el) => el.child(button(t, "git-result-copy", "Copy", false, null, (cx) => on.copy(m.back.command, cx))))
      .child(button(t, "git-result-dismiss", "Dismiss", false, null, (cx) => on.dismiss(cx))));
}

// card: the confirm model or null; result: the outcome or null. The card wins: a new press clears the outcome.
export function noticeView(t, dark, { card, result }, on) {
  if (card) return confirmCard(t, dark, card, on);
  if (result) return outcome(t, dark, result, on);
  return null;
}
