// The local graph of the Vault: the open note and its direct neighbors (1 hop) in a 168 px card.
// Edges are strokes, nodes and labels are absolute divs. No herdr import: its `window` shadows the gpui global.
import { PathBuilder, div } from "gpui-kit";
import { RADIUS, TYPE, cardFill } from "./tokens.js";

const HEIGHT = 168;
const LABELS_MAX = 12;
const CENTER = 16;
const NEIGHBOR = 10;

// Where each node sits: the open note in the middle, the neighbors on one ellipse from the top, clockwise.
export function place(nodes, width) {
  const cx = width / 2, cy = HEIGHT * 0.55, rx = Math.max(40, Math.min(width * 0.34, 130)), ry = 40;
  const others = nodes.filter((n) => n.hop > 0);
  return new Map(nodes.map((n) => {
    if (n.hop === 0) return [n.path, { x: cx, y: cy }];
    const a = -Math.PI / 2 + (2 * Math.PI * others.indexOf(n)) / others.length;
    return [n.path, { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) }];
  }));
}

function strokes(segments, color) {
  let b = PathBuilder.stroke(1);
  for (const s of segments) b = b.move_to(s[0].x, s[0].y).line_to(s[1].x, s[1].y);
  return globalThis.window.paint_path(b.build(), color).absolute().top(0).left(0).size_full();
}

function dot(t, extras, n, at, on) {
  const size = n.hop === 0 ? CENTER : NEIGHBOR;
  return div().id(`gnode-${n.path}`).absolute().left(at.x - size / 2).top(at.y - size / 2).size(size).rounded(size / 2)
    .bg(n.mark === null ? t.foreground : extras.marks[n.mark - 1]).cursor_pointer().tooltip(n.label)
    .on_click((_e, cx) => on.open(n.path, cx));
}

function label(t, n, at) {
  const above = at.y < HEIGHT * 0.55 - 4, w = 110, r = (n.hop === 0 ? CENTER : NEIGHBOR) / 2;
  return div().absolute().left(at.x - w / 2).top(above ? at.y - r - 16 : at.y + r + 2).w(w).h(14).flex().justify_center().truncate()
    .text_size(TYPE.caption).text_color(n.hop === 0 ? t.foreground : t.muted).child(n.label);
}

// m: { graph (localGraph), width, empty }. `on.size(width, cx)` reports the measured width.
export function graphView(t, dark, extras, m, on) {
  const at = place(m.graph.nodes, m.width);
  const segments = m.graph.edges.filter(([a, b]) => at.has(a) && at.has(b)).map(([a, b]) => [at.get(a), at.get(b)]);
  const named = m.graph.nodes.length <= LABELS_MAX + 1;
  return div().flex_none().mx(12).mb(12).mt(6).child(
    div().id("vault-graph").relative().w_full().h(HEIGHT).rounded(RADIUS.row).border(1).border_color(t.border).bg(cardFill(t, dark)).overflow_hidden()
      .on_size_change((size, cx) => on.size(size.width, cx))
      .child(div().absolute().left(12).top(10).text_size(TYPE.overline).text_color(t.muted).child("Local graph · 1 hop"))
      .when(segments.length > 0, (el) => el.child(strokes(segments, t.input)))
      .children(m.graph.nodes.map((n) => dot(t, extras, n, at.get(n.path), on)))
      .when(named, (el) => el.children(m.graph.nodes.map((n) => label(t, n, at.get(n.path)))))
      .when(m.graph.nodes.length === 0, (el) => el.child(div().absolute().top(0).left(0).size_full().flex().items_center().justify_center()
        .text_size(TYPE.caption).text_color(t.muted).child("Open a note to see its links"))),
  );
}
