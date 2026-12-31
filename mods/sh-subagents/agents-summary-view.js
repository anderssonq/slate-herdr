// The summary of the Agents module, above its two views (R202): the title, the state line of the main agent, the tokens and the buttons.
// It is not in a virtual list, so its first two lines take a click: they open the main agent. State is a shape and a word, in `foreground`
// or `muted` only (ADR-0003). Pure functions of the model of agents-summary.js.
import { div } from "gpui-kit";
import { animated } from "./motion.js";
import { TYPE } from "./tokens.js";
import { Button } from "./ui.js";
import { mark } from "./subagents-list-view.js";
import { WORDS } from "./subagents.js";

const SHAPE = 14;

function head(t, m, open) {
  let state = div().flex().items_center().gap(6);
  if (m.shape) state = state.child(mark(m.shape, m.shape === "working", animated(), SHAPE, m.strong ? t.foreground : t.muted));
  return div().id("ag-summary").flex().flex_col().gap(2).cursor_pointer()
    .on_click((e, cx) => open(cx))
    .child(div().truncate().text_size(TYPE.strong).font_weight(600).text_color(t.foreground).child(m.title))
    .child(state.child(div().flex_1().min_w(0).truncate().text_size(TYPE.caption).text_color(t.muted).child(m.about)));
}

function tokens(t, m) {
  const text = div().truncate().text_size(TYPE.caption).text_color(t.muted).child(m.tokens);
  return m.tip ? text.tooltip(m.tip) : text;
}

function buttons(t, m, on) {
  const view = (name, label) => Button(`ag-view-${name}`, t, { label, pressed: m.view === name, onClick: (e, cx) => on.view(name, cx) });
  let line = div().flex().flex_wrap().items_center().gap(8)
    .child(view("timeline", WORDS.TIMELINE))
    .child(view("subagents", WORDS.subagents(m.counts.subagents)));
  // The pressed button stays, so that it can be released when the count falls to 0.
  if (m.failed > 0 || m.failedOnly) {
    line = line.child(Button("ag-failed", t, { label: WORDS.onlyFailed(`${m.failed}${m.plus ? "+" : ""}`), pressed: m.failedOnly === true, onClick: (e, cx) => on.failed(cx) }));
  }
  return line;
}

// m = what summaryOf gave, with `view` ("timeline" or "subagents") and `failedOnly`. on = { open(cx), view(name, cx), failed(cx) }.
export function summaryView(t, m, on) {
  let block = div().flex().flex_col().flex_none().w_full().gap(8).px(16).pb(12).child(head(t, m, on.open));
  if (m.tokens) block = block.child(tokens(t, m));
  return block.child(buttons(t, m, on));
}
