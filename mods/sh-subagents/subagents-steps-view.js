// The Steps section of the Subagents module: the result of the selected subagent (12 lines, Show all, Copy result, Open transcript) over its
// steps, newest first, in a virtual list of 26 px rows. A row has no handler. Pure functions of a plain model; main.js owns the state.
import { div, svg } from "gpui-kit";
import { v_virtual_list, Scrollbar } from "gpui-base";
import { RADIUS, TYPE, cardFill } from "./tokens.js";
import { Button, stateLine } from "./ui.js";
import { WORDS } from "./subagents.js";
import { stepRows, resultOf, resultView } from "./subagents-model.js";
import { ICONS } from "./subagents-list-view.js";

const STEP_H = 26;
const RESULT_MAX_H = 180;
const ICON = 12;

// row = the selected row of the list or null; detail = what was read of its transcript. -> { pick: true } or what stepsView draws.
export function stepsModel(row, detail, now, { all, note } = {}) {
  if (!row) return { pick: true };
  const res = resultOf(row, detail);
  const short = res.text === null ? null : resultView(res.text, false);
  const view = short && all === true && short.more ? resultView(res.text, true) : short;
  return {
    pick: false,
    steps: stepRows(detail, now),
    lines: view ? view.lines : null,
    reason: res.text === null ? res.reason : null,
    more: Boolean(short?.more),
    all: Boolean(view && view !== short),
    note: note ?? (detail?.failed === true ? WORDS.CANT_READ : null),
  };
}

function stepRow(t, s) {
  const shape = s.failed ? ICONS.close : s.pending ? ICONS.working : ICONS.check;
  return div().w_full().h(STEP_H).flex_none().flex().items_center().gap(6).px(12)
    .child(svg(shape).size(ICON).flex_none().text_color(t.muted))
    .child(div().flex_none().text_size(TYPE.ui).font_weight(600).text_color(t.foreground).child(s.tool))
    .child(div().flex_1().min_w(0).truncate().text_size(TYPE.ui).text_color(t.muted).child(s.text))
    .when(s.failed, (el) => el.child(div().flex_none().text_size(TYPE.caption).font_weight(600).text_color(t.foreground).child(WORDS.FAILED)))
    .child(div().flex_none().text_size(TYPE.caption).text_color(t.muted).child(s.age));
}

const lineRow = (t, line) => div().min_h(16).text_size(TYPE.code).text_color(t.foreground).child(line);

// on = { copy(cx), open(cx), all(cx) }; handle = a VirtualListScrollHandle.
export function stepsView(t, dark, m, on, handle) {
  if (m.pick) return stateLine(t, WORDS.PICK_ONE);
  const actions = div().flex().flex_none().items_center().gap(8).px(12)
    .child(Button("sub-copy", t, { label: WORDS.COPY_RESULT, variant: "outline", size: "sm", tip: WORDS.COPY_RESULT, disabled: m.reason ?? false, onClick: on.copy }))
    .child(Button("sub-open", t, { label: WORDS.OPEN_TRANSCRIPT, variant: "outline", size: "sm", onClick: on.open }))
    .when(m.more, (el) => el.child(Button("sub-result-all", t, { label: m.all ? WORDS.SHOW_LESS : WORDS.SHOW_ALL, variant: "ghost", size: "sm", onClick: on.all })));
  const box = m.lines === null
    ? div().flex_none().px(12).text_size(TYPE.caption).text_color(t.muted).child(m.reason)
    : div().id("sub-result").flex().flex_col().flex_none().max_h(RESULT_MAX_H).overflow_y_scrollbar().mx(12).p(8).rounded(RADIUS.row)
      .border(1).border_color(t.border).bg(cardFill(t, dark)).children(m.lines.map((line) => lineRow(t, line)));
  const steps = m.steps;
  const list = v_virtual_list("sub-steps", steps.length, STEP_H, (i) => steps[i].key, (range) => steps.slice(range.start, range.end).map((s) => stepRow(t, s)))
    .size_full().track_scroll(handle);
  return div().flex().flex_col().size_full().min_h(0).gap(6).py(6)
    .child(actions)
    .when(Boolean(m.note), (el) => el.child(div().flex_none().px(12).text_size(TYPE.caption).text_color(t.muted).child(m.note)))
    .child(box)
    .child(div().relative().flex_1().min_h(0).w_full().child(list).child(Scrollbar.vertical("sub-steps").absolute().inset_0()));
}
