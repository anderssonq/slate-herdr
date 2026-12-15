// The week chart of the usage dialog (plan 2.9, A3, A7e): a 160 px plot drawn with paths in percent coordinates, and the day
// names under it. Pure view: gpui only. A coordinate that is not finite is dropped, so it never reaches PathBuilder.
import { div, PathBuilder } from "gpui-kit";
import { LABELS } from "./usage-copy.js";
import { percentWidth } from "./usage-geom.js";

const PLOT_H = 160;
const INSET = 2; // a stroke at 0 % or 100 % spills half its width: the plot sits inside this padding

const fin = (v) => typeof v === "number" && Number.isFinite(v);
const clean = (points) => (Array.isArray(points) ? points.filter((p) => Array.isArray(p) && fin(p[0]) && fin(p[1])) : []);

function line(points, width, color, dash) {
  let b = PathBuilder.stroke(width);
  points.forEach(([x, y], i) => { b = i === 0 ? b.move_to(percentWidth(x), percentWidth(y)) : b.line_to(percentWidth(x), percentWidth(y)); });
  if (dash) b = b.dash_array(dash);
  return globalThis.window.paint_path(b.build(), color).absolute().top(0).left(0).size_full();
}

export function weekChart(t, chart) {
  const used = clean(chart.used);
  const even = clean(chart.even);
  const projection = chart.projection ? clean(chart.projection) : [];
  const days = (Array.isArray(chart.days) ? chart.days : []).filter((d) => fin(d?.x));

  let plot = div().relative().w_full().h(PLOT_H);
  for (const y of [25, 50, 75]) plot = plot.child(line([[0, y], [100, y]], 1, t.border));
  if (even.length >= 2) plot = plot.child(line(even, 1, t.muted));
  if (fin(chart.nowX)) plot = plot.child(line([[chart.nowX, 0], [chart.nowX, 100]], 1, t.muted));
  if (used.length >= 2) plot = plot.child(line(used, 2, t.foreground));
  if (projection.length >= 2) plot = plot.child(line(projection, 1.5, t.foreground, [4, 4]));
  if (chart.empty) {
    plot = plot.child(div().absolute().top(0).left(0).size_full().flex().items_center().justify_center().px(16)
      .text_size(11).text_color(t.muted).child(LABELS.collecting));
  }

  const names = days.reduce((row, d) => row.child(div().absolute().top(0).left(percentWidth(d.x)).text_size(11).text_color(t.muted).child(d.label)),
    div().relative().w_full().h(16).mt(4));

  return div().flex().flex_col().w_full().px(INSET).py(INSET).child(plot).child(names);
}
