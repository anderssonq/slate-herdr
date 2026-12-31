// The detail of one agent, a selected subagent or the main one: its result, its steps or its prompts, one at a time and at full height. In
// the narrow panel it takes the place of the lists, with a button back to them; at full width it is at their right. Pure functions of a
// plain model; main.js owns the state.
import { div, svg } from "gpui-kit";
import { v_virtual_list, Scrollbar, TextView } from "gpui-base";
import { TYPE } from "./tokens.js";
import { askLink } from "./browser-link.js";
import { Button, divider, stateLine } from "./ui.js";
import { STATE_WORDS, WORDS } from "./subagents.js";
import { stepRows, resultOf, resultMarkdown, failedOf, relativeText, sinceLabel } from "./subagents-model.js";
import { mainResult, promptsOf } from "./agents-summary.js";
import { ICONS } from "./subagents-list-view.js";
import { STEP_TEXT_MAX } from "./agents-timeline.js";

const STEP_H = 26;
const ICON = 12;
const OPEN_STEP_MAX_H = 160;

const cantRead = (row) => (row.main ? WORDS.CANT_READ_MAIN : WORDS.CANT_READ);
const unreadable = (row, detail) => row.size === null || detail?.failed === true || (detail?.stuckAt != null && detail.stuckAt === row.size);
const behind = (row, detail) => (detail?.offset ?? 0) < row.size;

// Why the list of steps is empty. A Working one that stopped on a half-written line is not unreadable: it goes on.
function noSteps(row, detail) {
  if (row.state === "working") return !detail && row.size > 0 ? WORDS.LOADING : WORDS.NO_STEPS_YET;
  if (unreadable(row, detail)) return cantRead(row);
  if (behind(row, detail)) return WORDS.LOADING;
  return row.main ? WORDS.NO_STEPS_MAIN : WORDS.NO_STEPS;
}

// The result of the main agent. "It left no text" is said only of a transcript that was read to the end.
function mainOutcome(row, detail) {
  const res = mainResult(row.state, detail);
  if (res.reason !== WORDS.NO_RESULT_MAIN) return res;
  if (unreadable(row, detail)) return { text: null, reason: cantRead(row) };
  return behind(row, detail) ? { text: null, reason: WORDS.LOADING } : res;
}

// The head of the main agent has its own words (R221): the words of a subagent state do not fit it.
function mainAbout(row, view) {
  const took = row.startedMs !== null && row.activityMs !== null ? sinceLabel(row.activityMs - row.startedMs) : null;
  return [row.word, view.meta, took];
}

// A code fence that a message leaves open would take the headers of the older turns into its code.
const FENCE = /^(?:\s|>|[-*+]\s|\d+[.)]\s)*(`{3,}(?=[^`]*$)|~{3,})(.*)$/;
function closed(markdown) {
  let fence = null;
  for (const line of markdown.split("\n")) {
    const mark = FENCE.exec(line);
    if (!fence) fence = mark?.[1] ?? null;
    else if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
  }
  return fence ? `${markdown}\n${fence}` : markdown;
}

// The Markdown of the prompt tab, or null. `prompts` = promptsOf(talk) for the main agent, `prompt` = promptOf(...) for a subagent.
function promptMarkdown(main, prompts, prompt) {
  if (!main) return prompt ? resultMarkdown(prompt) : null;
  return prompts.map((p) => `**TURN ${p.n}**\n\n${closed(resultMarkdown(p.text))}`).join("\n\n") || null;
}

// row = the selected row, mainRow() or null, view = its row in the list (rowView), cwd = the folder of the session.
// tab = "result", "steps" or "prompt"; step = the key of the pressed step; prompt = promptOf(...) of a subagent, promptLoading = its
// parent's transcript is not read to its end yet; timeline = Back returns to it.
export function detailModel(row, view, detail, now, { tab, failedOnly, step, note, cwd, prompt, promptLoading, timeline } = {}) {
  if (!row) return { pick: true };
  const main = row.main === true;
  const res = main ? mainOutcome(row, detail) : resultOf(row, detail);
  const prompts = main ? promptsOf(detail?.talk) : null;
  const failed = failedOf(detail);
  const only = failedOnly === true && failed > 0;
  const all = tab === "steps" ? stepRows(detail, now, { max: STEP_TEXT_MAX })
    .map((s) => ({ ...s, whole: s.text, text: relativeText(s.text, cwd), took: s.pending && row.state === "working" ? WORDS.RUNNING : s.took })) : [];
  return {
    pick: false,
    id: row.id,
    main,
    title: main ? row.description : view.title,
    // A Working row says its last step in the list; here the steps are below, so the state goes first.
    about: (main ? mainAbout(row, view) : [row.state === "working" && !row.quiet ? STATE_WORDS.working : view.last, view.meta, view.time]).filter(Boolean).join(" · "),
    timeline: timeline === true,
    prompts: main ? prompts.length : null,
    prompt: tab === "prompt" ? promptMarkdown(main, prompts, prompt) : null,
    promptLoading: promptLoading === true,
    tab,
    count: detail?.steps?.length ?? 0,
    failed,
    only,
    steps: only ? all.filter((s) => s.failed) : all,
    open: all.find((s) => s.key === step) ?? null,
    markdown: tab === "result" && res.text !== null ? resultMarkdown(res.text) : null,
    reason: res.text === null ? res.reason : null,
    none: noSteps(row, detail),
    note: note ?? (detail?.failed === true ? cantRead(row) : null),
  };
}

// The right end says how long the step took; how long ago it was is in the tooltip.
function stepRow(t, s, on) {
  const shape = s.failed ? ICONS.close : s.pending ? ICONS.working : ICONS.check;
  const took = div().flex_none().text_size(TYPE.caption).text_color(t.muted).child(s.took);
  return div().w_full().h(STEP_H).flex_none().flex().items_center().gap(6).px(12)
    .when(on, (el) => el.bg(t.raised))
    .child(svg(shape).size(ICON).flex_none().text_color(t.muted))
    .child(div().flex_none().text_size(TYPE.ui).font_weight(600).text_color(t.foreground).child(s.tool))
    .child(div().flex_1().min_w(0).truncate().text_size(TYPE.ui).text_color(t.muted).child(s.text))
    .when(s.failed, (el) => el.child(div().flex_none().text_size(TYPE.caption).font_weight(600).text_color(t.foreground).child(WORDS.FAILED)))
    .child(s.age ? took.tooltip(s.age) : took);
}

// The holder keeps the height of the text (flex_none): the box scrolls, the lines never shrink onto each other.
const markdownView = (t, id, markdown) => div().flex_none().w_full().text_size(TYPE.code).text_color(t.foreground)
  .child(TextView.markdown(id, markdown).selectable(true).raw_html(false)
    .on_link_click((url, cx) => { if (/^https?:/i.test(url) && !askLink(url)) cx.open_url(url); }));

const textBox = (t, box, id, markdown) => div().id(box).flex().flex_col().flex_1().min_h(0).px(16).py(12).overflow_y_scrollbar()
  .child(markdownView(t, id, markdown));

const resultPane = (t, m) => (m.markdown === null ? stateLine(t, m.reason) : textBox(t, "sub-result", `sub-md-${m.id}`, m.markdown));

const noPrompt = (m) => (m.main ? WORDS.NOTHING_YET : m.promptLoading ? WORDS.LOADING : WORDS.NO_PROMPT);

const promptPane = (t, m) => (m.prompt === null ? stateLine(t, noPrompt(m)) : textBox(t, "sub-prompt", `sub-pm-${m.id}`, m.prompt));

function stepsPane(t, m, onStep, handle) {
  if (m.steps.length === 0) return stateLine(t, m.none);
  const { steps } = m;
  const list = v_virtual_list("sub-steps", steps.length, STEP_H, (i) => steps[i].key,
    (range) => steps.slice(range.start, range.end).map((s) => stepRow(t, s, m.open?.key === s.key)))
    .size_full().track_scroll(handle).on_item_click((key, cx) => onStep(key, cx));
  return div().flex().flex_col().flex_1().min_h(0)
    .child(div().relative().flex_1().min_h(0).w_full().child(list).child(Scrollbar.vertical("sub-steps").absolute().inset_0()))
    // The whole text of the pressed step: the rows of a virtual list have one height.
    // As it was written: a row may show its paths cut to the folder of the session.
    .when(m.open !== null, (el) => el.child(divider(t)).child(div().id(`sub-step-${m.open.key}`).flex_none().w_full().child(
      div().id("sub-step-text").flex().flex_col().flex_none().max_h(OPEN_STEP_MAX_H).px(16).py(8).overflow_y_scrollbar()
        .child(div().flex_none().w_full().text_size(TYPE.code).text_color(t.foreground).child(`${m.open.tool}: ${m.open.whole}`)))));
}

// on = { copy, open, tab(name), failed, step(key), back }; `back` only where the detail hides the lists.
export function detailPane(t, m, on, handle) {
  if (m.pick) return stateLine(t, WORDS.PICK_ONE);
  const tab = (id, label) => Button(`sub-tab-${id}`, t, { label, size: "sm", pressed: m.tab === id, onClick: (_e, cx) => on.tab(id, cx) });
  const bar = div().flex().flex_wrap().flex_none().items_center().gap(8).px(16).pb(8)
    .child(tab("result", WORDS.RESULT)).child(tab("steps", WORDS.steps(m.count)))
    .child(tab("prompt", m.main ? WORDS.prompts(m.prompts) : WORDS.PROMPT))
    .when(m.tab === "steps" && m.failed > 0, (el) => el.child(Button("sub-failed", t, { label: WORDS.onlyFailed(m.failed), size: "sm", pressed: m.only, onClick: on.failed })))
    .child(div().flex_1())
    // Together, so that a narrow panel moves both to the next line.
    .child(div().flex().flex_none().gap(8)
      .child(Button("sub-copy", t, { label: WORDS.COPY_RESULT, variant: "outline", size: "sm", tip: WORDS.COPY_RESULT, disabled: m.reason ?? false, onClick: on.copy }))
      .child(Button("sub-open", t, { label: WORDS.OPEN_TRANSCRIPT, variant: "outline", size: "sm", onClick: on.open })));
  const small = (text) => div().truncate().text_size(TYPE.caption).text_color(t.muted).child(text);
  const head = div().flex().flex_none().items_center().gap(6).pl(on.back ? 8 : 16).pr(16).py(8)
    .when(Boolean(on.back), (el) => el.child(Button("sub-back", t, { icon: "mods/sh-subagents/chevron-left.svg", variant: "ghost", size: "sm", tip: m.timeline ? WORDS.BACK_TIMELINE : WORDS.BACK, onClick: on.back })))
    .child(div().flex().flex_col().flex_1().min_w(0).gap(2)
      .child(div().truncate().text_size(TYPE.title).font_weight(600).text_color(t.foreground).child(m.title))
      .child(small(m.about))
      .when(Boolean(m.note), (el) => el.child(small(m.note))));
  // The id is part of the ids inside, so the scroll place of one subagent is not the next one's.
  return div().id(`sub-detail-${m.id}`).flex().flex_col().size_full().min_h(0).child(head).child(bar).child(divider(t))
    .child(m.tab === "result" ? resultPane(t, m) : m.tab === "prompt" ? promptPane(t, m) : stepsPane(t, m, on.step, handle));
}

// lists = what stays at the left (the section stack, or the summary and the view), detail = detailPane(...).
export const wideView = (t, lists, detail, width) => div().flex().flex_1().min_h(0).w_full()
  .child(div().flex().flex_col().flex_none().w(width).min_h(0).border_r(1).border_color(t.border).child(lists))
  .child(div().flex().flex_col().flex_1().min_w(0).min_h(0).child(detail));
