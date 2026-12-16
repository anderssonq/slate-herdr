// The Steps section of the Subagents module: the result of the selected subagent (Markdown, 12 lines, Show all, Copy result, Open transcript) over its
// steps, newest first, in a virtual list of 26 px rows. A row has no handler. Pure functions of a plain model; main.js owns the state.
import { div, svg } from "gpui-kit";
import { v_virtual_list, Scrollbar, TextView } from "gpui-base";
import { RADIUS, TYPE, cardFill } from "./tokens.js";
import { Button, stateLine } from "./ui.js";
import { WORDS } from "./subagents.js";
import { stepRows, resultOf, resultView } from "./subagents-model.js";
import { ICONS } from "./subagents-list-view.js";

const STEP_H = 26;
const RESULT_MAX_H = 180;
const STEPS_KEPT = 3; // the steps that stay in view under a whole result
const ICON = 12;

// row = the selected row of the list or null; detail = what was read of its transcript. -> { pick: true } or what stepsView draws.
export function stepsModel(row, detail, now, { all, note } = {}) {
  if (!row) return { pick: true };
  const res = resultOf(row, detail);
  const short = res.text === null ? null : resultView(res.text, false);
  const view = short && all === true && short.more ? resultView(res.text, true) : short;
  return {
    pick: false,
    id: row.id,
    steps: stepRows(detail, now),
    markdown: view ? view.markdown : null,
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

// The holder keeps the height of the text (flex_none): the box scrolls, the lines never shrink onto each other.
const resultText = (t, m) => div().flex_none().w_full().text_size(TYPE.code).text_color(t.foreground)
  .child(TextView.markdown(`sub-md-${m.id}`, m.markdown).selectable(true).raw_html(false)
    .on_link_click((url, cx) => { if (/^https?:/i.test(url)) cx.open_url(url); }));

// The frame holds the border, the scroll area is inside it: a scroll area with its own border loses the lower edge when it fills the height.
function resultBox(t, dark, m) {
  const area = div().id("sub-result").flex().flex_col().p(8).overflow_y_scrollbar().child(resultText(t, m));
  const frame = div().flex().flex_col().mx(12).rounded(RADIUS.row).border(1).border_color(t.border).bg(cardFill(t, dark));
  return m.all
    ? frame.flex_1().min_h(0).child(area.flex_1().min_h(0))
    : frame.flex_none().child(area.flex_none().max_h(RESULT_MAX_H));
}

// on = { copy(cx), open(cx), all(cx) }; handle = a VirtualListScrollHandle.
export function stepsView(t, dark, m, on, handle) {
  if (m.pick) return stateLine(t, WORDS.PICK_ONE);
  const actions = div().flex().flex_none().items_center().gap(8).px(12)
    .child(Button("sub-copy", t, { label: WORDS.COPY_RESULT, variant: "outline", size: "sm", tip: WORDS.COPY_RESULT, disabled: m.reason ?? false, onClick: on.copy }))
    .child(Button("sub-open", t, { label: WORDS.OPEN_TRANSCRIPT, variant: "outline", size: "sm", onClick: on.open }))
    .when(m.more, (el) => el.child(Button("sub-result-all", t, { label: m.all ? WORDS.SHOW_LESS : WORDS.SHOW_ALL, variant: "ghost", size: "sm", onClick: on.all })));
  const box = m.markdown === null
    ? div().flex_none().px(12).text_size(TYPE.caption).text_color(t.muted).child(m.reason)
    : resultBox(t, dark, m);
  const steps = m.steps;
  const list = v_virtual_list("sub-steps", steps.length, STEP_H, (i) => steps[i].key, (range) => steps.slice(range.start, range.end).map((s) => stepRow(t, s)))
    .size_full().track_scroll(handle);
  return div().flex().flex_col().size_full().min_h(0).gap(6).py(6)
    .child(actions)
    .when(Boolean(m.note), (el) => el.child(div().flex_none().px(12).text_size(TYPE.caption).text_color(t.muted).child(m.note)))
    .child(box)
    .child(div().relative().w_full().when(m.all, (el) => el.flex_none().h(Math.min(steps.length, STEPS_KEPT) * STEP_H)).when(!m.all, (el) => el.flex_1().min_h(0)).child(list).child(Scrollbar.vertical("sub-steps").absolute().inset_0()));
}
