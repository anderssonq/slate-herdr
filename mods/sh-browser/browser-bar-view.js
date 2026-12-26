// The two rows over the page: the tabs, and the buttons with the address.
import { div, svg } from "gpui-kit";
import { Input } from "gpui-base";
import { RADIUS, TYPE } from "./tokens.js";
import { Button, divider } from "./ui.js";

const DIR = "mods/sh-browser";
const icon = (id, t, name, tip, onClick, more = {}) => Button(id, t, { icon: `${DIR}/${name}.svg`, variant: "ghost", size: "sm", tip, onClick, ...more });

const tabPill = (t, tab, on) =>
  div().id(`tab-${tab.id}`).flex().items_center().h(28).min_w(60).max_w(200).flex_shrink_1().pl(8).pr(2).gap(6).rounded(RADIUS.tabButton).cursor_pointer()
    .bg(tab.active ? t.raised : t.surface).text_color(tab.active ? t.foreground : t.muted).when(!tab.active, (el) => el.hover((s) => s.bg(t.hover)))
    .tooltip(tab.url).on_click((_e, cx) => on.pick(tab.id, cx))
    .child(svg(`${DIR}/browser.svg`).size(13).flex_none())
    .child(div().flex_1().min_w(0).truncate().text_size(TYPE.caption).child(tab.title))
    .child(icon(`close-${tab.id}`, t, "close", "Close tab", (_e, cx) => on.close(tab.id, cx)));

// `m` = { tabs, active, loading, back, forward, notice, input, full }
export const barView = (t, m, on) => {
  const page = m.active !== null;
  const none = page ? false : "No page is open";
  return div().flex().flex_col().size_full().bg(t.surface)
    .child(div().flex().items_center().h(40).flex_none().w_full().px(8).gap(4)
      .child(div().flex().flex_1().min_w(0).items_center().gap(4).overflow_hidden()
        .children(m.tabs.map((tab) => tabPill(t, tab, on)))
        .child(icon("new-tab", t, "plus", "New tab", (_e, cx) => on.fresh(cx))))
      .child(icon("full-width", t, m.full.on ? "restore" : "expand", m.full.on ? "Restore width" : "Full width", m.full.onToggle))
      .child(icon("quit", t, "close", "Close the browser", (_e, cx) => on.quit(cx))))
    .child(div().flex().items_center().h(42).flex_none().w_full().px(8).gap(4)
      .child(icon("back", t, "arrow-left", "Back", (_e, cx) => on.step(-1, cx), { disabled: m.back ? false : "Nothing to go back to" }))
      .child(icon("forward", t, "arrow-right", "Forward", (_e, cx) => on.step(1, cx), { disabled: m.forward ? false : "Nothing to go forward to" }))
      .child(icon("reload", t, "refresh", m.loading ? "Loading…" : "Reload", (_e, cx) => on.reload(cx), { disabled: none }))
      .child(addressField(t, m.input))
      .child(icon("external", t, "external", "Open in your browser", (_e, cx) => on.external(cx), { disabled: none })))
    .when(m.notice !== null, (el) => el.child(div().id("notice").h(28).flex_none().w_full().px(16).truncate().text_size(TYPE.caption).text_color(t.foreground).tooltip(m.notice).child(m.notice)))
    .child(div().flex_1())
    .child(m.loading ? div().h(1).w_full().flex_none().bg(t.foreground).loop("opacity", { from: 0.15, to: 0.7, period: 900 }) : divider(t));
};

export const addressField = (t, input) =>
  div().id("address").flex().flex_1().min_w(0).items_center().h(28).px(10).rounded(RADIUS.tabButton).bg(t.raised)
    .child(Input.new(input).flex_1().min_w(0).text_size(TYPE.ui).text_color(t.foreground));
