// What shows while no page is open: the address, and the local servers that run now.
import { div, svg } from "gpui-kit";
import { RADIUS, TYPE } from "./tokens.js";
import { moduleHeader, stateLine } from "./ui.js";
import { addressField } from "./browser-bar-view.js";

const DIR = "mods/sh-browser";
const INSTALL = "brew install terminal-browser";

const serverRow = (t, row, on) =>
  div().id(`server-${row.port}`).flex().items_center().h(28).w_full().flex_none().px(8).gap(8).rounded(RADIUS.row).cursor_pointer()
    .hover((s) => s.bg(t.hover)).on_click((_e, cx) => on.open(`http://localhost:${row.port}/`, cx))
    .child(svg(`${DIR}/browser.svg`).size(14).flex_none().text_color(row.here ? t.foreground : t.muted))
    .child(div().flex_none().text_size(TYPE.ui).text_color(t.foreground).child(`localhost:${row.port}`))
    .child(div().flex_1().min_w(0).truncate().text_size(TYPE.caption).text_color(t.muted).child(`${row.folder} · ${row.name}`));

// `m` = { phase, error, servers, input, full }
export const startView = (t, m, on) => {
  const head = moduleHeader(t, { name: "Browser", full: m.full });
  const body = div().flex().flex_col().size_full().bg(t.surface).child(head);
  if (m.phase === "starting") return body.child(stateLine(t, "Opening…"));
  if (m.phase === "missing") {
    return body.child(div().flex().flex_col().px(16).py(8).gap(8).text_size(TYPE.ui).text_color(t.muted)
      .child("The Browser needs terminal-browser, a free program that draws Chromium in a terminal. Install it, then open an address:")
      .child(div().text_color(t.foreground).font_family("monospace").child(INSTALL))
      .child(div().flex().child(addressField(t, m.input))));
  }
  return body.child(div().flex().flex_col().flex_1().min_h(0).px(12).gap(12)
    .child(div().flex().flex_none().child(addressField(t, m.input)))
    .when(Boolean(m.error), (el) => el.child(div().flex_none().text_size(TYPE.caption).text_color(t.muted).child(m.error)))
    .when(m.servers.length > 0, (el) => el.child(div().id("servers").flex().flex_col().flex_1().min_h(0).overflow_y_scroll()
      .child(div().flex_none().px(8).pb(4).text_size(TYPE.overline).font_weight(600).text_color(t.muted).child("Local servers"))
      .children(m.servers.map((row) => serverRow(t, row, on))))));
};
