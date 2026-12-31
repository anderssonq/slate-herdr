// The bottom of the Changes module: the Commit message field with Commit (primary) and Stage all (secondary), or, in its
// place, the confirm card of a write that asks first (Discard, Stage all, Commit), or the outcome of a write that did not
// run or failed. Pure functions of a plain model `m` and callbacks `on`; main.js owns the state and the gate.
import { div } from "gpui-kit";
import { Input } from "gpui-base";
import { RADIUS, TYPE, cardFill } from "./tokens.js";
import { cardView } from "./changes-model.js";
import { runningText } from "./commit.js";
import { Button, field } from "./ui.js";

const MONO = "Menlo";

// A card or outcome button: the shared Button, sm. A card can open under the pointer: the second click of a double click never confirms it.
const small = (t, id, label, variant, reason, run) =>
  Button(id, t, { label, variant, size: "sm", disabled: reason, onClick: (e, cx) => { if (!(e?.click_count > 1)) run(cx); } });

const box = (t, dark, id) => div().id(id).flex().flex_col().flex_none().gap(8).mx(16).p(12).rounded(RADIUS.row).border(1).border_color(t.border).bg(cardFill(t, dark));

const textLine = (t, text) => div().text_size(TYPE.ui).text_color(t.foreground).child(text);
const pathLine = (t, text) => div().min_w(0).truncate().font_family(MONO).text_size(TYPE.caption).text_color(t.muted).child(text);

function confirmCard(t, dark, m, on) {
  const view = cardView(m.card);
  const reason = m.busy ? runningText(m.busy) : null;
  return box(t, dark, "changes-confirm")
    .when(Boolean(m.repo), (el) => el.child(pathLine(t, m.repo)))
    .child(textLine(t, view.text))
    .children(view.lines.map((line) => pathLine(t, line)))
    .child(div().flex().items_center().justify_end().gap(8)
      .child(small(t, "changes-confirm-no", "Cancel", "outline", null, (cx) => on.cancel(cx)))
      .child(small(t, "changes-confirm-yes", view.yes, "primary", reason, (cx) => on.confirm(cx))));
}

function outcome(t, dark, m, on) {
  return box(t, dark, "changes-result")
    .child(div().text_size(TYPE.ui).font_weight(600).text_color(t.foreground).child(m.result.title))
    .children(m.result.lines.map((line) => textLine(t, line)))
    .child(div().flex().items_center().justify_end().child(small(t, "changes-result-dismiss", "Dismiss", "outline", null, (cx) => on.dismiss(cx))));
}

// m.repo: the folder of the repo when Changes shows several, else null: a card says where it writes.
// m = { input: InputState, card, result, commitLabel, commitReason, stageAllReason, busy };
// on = { commit, stageAll, confirm, cancel, dismiss, submit }: submit(cx) is cmd-enter in the field; a plain Enter does nothing.
export function commitView(t, dark, m, on) {
  const keys = (e, cx) => {
    if (e?.keystroke !== "cmd-enter") return;
    cx.stop_propagation();
    on.submit(cx);
  };
  const notice = m.card ? confirmCard(t, dark, m, on) : m.result ? outcome(t, dark, m, on) : null;
  return div().id("changes-commit").flex().flex_col().flex_none().gap(12).pt(14).pb(16)
    .when(Boolean(notice), (el) => el.child(notice))
    .when(!m.card, (el) => el
      .child(div().flex().flex_col().gap(8).px(16)
        .child(div().text_size(16).text_color(t.foreground).child("Commit message"))
        .child(field(t, dark, Input.new(m.input).flex_1().min_w(0).text_size(TYPE.ui).text_color(t.foreground)).on_key_down(keys)))
      .child(div().flex().flex_wrap().items_center().gap(8).px(16)
        .child(Button("commit-button", t, { label: m.commitLabel, variant: "primary", size: "md", disabled: m.commitReason, onClick: (_e, cx) => on.commit(cx) }))
        .child(Button("stage-all-button", t, { label: "Stage all", variant: "secondary", size: "md", disabled: m.stageAllReason, onClick: (_e, cx) => on.stageAll(cx) })))
      .when(Boolean(m.commitReason), (el2) => el2.child(div().px(16).text_size(TYPE.caption).text_color(t.muted).child(m.commitReason))));
}
