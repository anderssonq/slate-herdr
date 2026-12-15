// The usage dialog (plan 2.9, A2): a card the size of its overlay with a 44 px header and a scrolling body: the forecast
// notes, one block per agent (name, plan, rulers, week chart) and the providers without limits. Pure view: gpui only.
import { div, svg } from "gpui-kit";
import { card, Button, moduleHeader } from "./ui.js";
import { LABELS } from "./usage-copy.js";
import { ruler } from "./usage-ruler-view.js";
import { weekChart } from "./usage-chart-view.js";

const message = (t, text) => div().text_size(12).text_color(t.muted).child(text);

function agentBlock(t, mono, a) {
  const head = div().flex().items_center().gap(8)
    .when(Boolean(a.icon), (el) => el.child(svg(a.icon).size(14).flex_none().text_color(t.foreground)))
    .child(div().text_size(13).font_weight(600).text_color(t.foreground).child(a.name))
    .when(Boolean(a.plan), (el) => el.child(div().text_size(11).text_color(t.muted).child(a.plan)));
  const block = div().id(`usage-agent-${a.key}`).flex().flex_col().w_full().gap(14).p(16).rounded(8).border(1).border_color(t.border).child(head);
  if (a.state !== "ok" && a.message) return block.child(message(t, a.message));
  const withRulers = a.rulers.reduce((b, r) => b.child(ruler(t, r, mono)), block);
  return a.chart ? withRulers.child(weekChart(t, a.chart)) : withRulers;
}

function otherRow(t, o) {
  return div().flex().items_center().gap(8).h(24)
    .when(Boolean(o.icon), (el) => el.child(svg(o.icon).size(14).flex_none().text_color(t.muted)))
    .child(div().flex_1().min_w(0).truncate().text_size(12).text_color(t.foreground).child(o.name))
    .child(div().flex_none().text_size(12).text_color(t.muted).child(o.label ? `${o.text} (${o.label})` : o.text));
}

export function dialogView(t, dark, { model, mono, onClose }) {
  const header = moduleHeader(t, {
    name: LABELS.title,
    context: model.updatedAt,
    buttons: [Button("usage-close", t, { icon: "mods/sh-usage/close.svg", variant: "ghost", size: "md", tip: "Close", onClick: onClose })],
  });

  let body = div().id("usage-body").flex().flex_col().flex_1().min_h(0).w_full().gap(16).p(16).overflow_y_scrollbar();
  if (model.state !== "ready") {
    body = body.child(message(t, model.message));
  } else {
    const notes = model.agents.filter((a) => a.note);
    if (notes.length) {
      body = body.child(notes.reduce((row, a) => row.child(div().flex().flex_col().flex_1().min_w(0).gap(2)
        .child(div().text_size(12).font_weight(600).text_color(t.foreground).child(a.note.one))
        .child(div().text_size(11).text_color(t.muted).child(a.note.two))),
      div().flex().gap(16).w_full()));
    }
    body = model.agents.reduce((b, a) => b.child(agentBlock(t, mono, a)), body);
    if (model.others.length) {
      body = body.child(model.others.reduce((list, o) => list.child(otherRow(t, o)),
        div().flex().flex_col().w_full().gap(2).child(div().text_size(12).font_weight(600).text_color(t.muted).child(LABELS.noLimits))));
    }
  }

  return card(t, dark, header, body).id("usage-dialog");
}
