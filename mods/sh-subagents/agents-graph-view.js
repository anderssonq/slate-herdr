// The session map above the timeline (R258, R265, R266): the strokes of agents-graph.js, the turn numbers, the words, and one transparent
// box over each branch and each turn that takes the press. It is not a row of a list, so a box has an id and a handler. It is apart from the
// other views because a paint goes through the window of the gpui global.
import { PathBuilder, div } from "gpui-kit";
import { INSET, STUB_W, laneY, mapHeight, mapOps, xPx } from "./agents-graph.js";
import { TYPE } from "./tokens.js";

const LINE = 1.5;
const LINE_STRONG = 2.5;
const BRANCH_H = 16;
const BRANCH_MIN_W = 8;
const TICK_W = 20;
const TICK_H = 16;
// The least distance from the start of one turn number to the next (R271).
const TICK_GAP = 22;
// A little more than the width of one caption character, so the "+n" is never cut.
const CHAR_W = 7;
// Stubs that start closer than this share one box (R272).
const STUB_NEAR = 8;
// The strokes start INSET inside the map; with this margin that is where the text of the list rows starts (their px(16)).
const MARGIN = 4;

// One stroke, in px from the left and the top of the map. The main line and a Working branch are in `foreground`; the main line and the
// selected branch are the thick ones.
function stroke(t, { style, strong, ops }) {
  let path = PathBuilder.stroke(strong || style === "main" ? LINE_STRONG : LINE);
  for (const [op, ...n] of ops) {
    if (op === "M") path = path.move_to(n[0], n[1]);
    else if (op === "L") path = path.line_to(n[0], n[1]);
    else path = path.curve_to(n[2], n[3], n[0], n[1]);
  }
  const ink = style === "main" || style === "live" ? t.foreground : t.muted;
  return globalThis.window.paint_path(path.build(), ink).absolute().top(0).left(0).size_full();
}

const caption = (t, text, ink) => div().truncate().text_size(TYPE.caption).text_color(ink).child(text);

// The number of each turn above the main line, the newest in `foreground`. The first item may stand for the earlier turns: its "+n" is at
// the left edge and takes no press. The numbers are placed from the newest back; one that has no room is not drawn (R271).
function ticks(t, map, width, onTick) {
  const newest = map.ticks.at(-1)?.n;
  const at = (left, w) => div().absolute().top(2).left(left).w(w).h(TICK_H).flex();
  const marks = [];
  // Where a number may start, and where the last one placed starts.
  let first = 0;
  let next = Infinity;
  for (const { earlier } of map.ticks.filter((tick) => tick.earlier)) {
    const text = `+${earlier}`;
    const w = INSET + CHAR_W * text.length;
    marks.push(at(0, w).pl(INSET).child(div().text_size(TYPE.caption).text_color(t.muted).child(text)));
    first = w + TICK_GAP;
  }
  const numbers = [];
  for (const tick of map.ticks.filter((tick) => !tick.earlier).reverse()) {
    const left = Math.min(width - TICK_W, Math.max(0, xPx(tick.x, width) - TICK_W / 2));
    if (left < first || next - left < TICK_GAP) continue;
    next = left;
    numbers.unshift(at(left, TICK_W).id(`ag-map-t-${tick.n}`).justify_center().cursor_pointer().tooltip(`Turn ${tick.n}`)
      .on_click((_e, cx) => onTick(tick.n, cx))
      .child(caption(t, String(tick.n), tick.n === newest ? t.foreground : t.muted)));
  }
  return [...marks, ...numbers];
}

// One box for each branch. Stubs at one place share one box that only says how many they are (R272).
function boxes(map, width, onBranch) {
  const groups = [];
  let stubs = null;
  map.branches.forEach((b, i) => {
    const left = xPx(b.x0, width);
    const drawn = xPx(b.x1, width) - left;
    const one = { b, i, left, right: left + (b.stub ? Math.min(STUB_W, drawn) : drawn), count: 1 };
    if (b.stub && stubs && left - stubs.left < STUB_NEAR) {
      stubs.right = Math.max(stubs.right, one.right);
      stubs.count += 1;
      return;
    }
    if (b.stub) stubs = one;
    groups.push(one);
  });
  return groups.map(({ b, i, left, right, count }) => {
    const box = div().absolute().left(left).top(laneY(b.lane) - BRANCH_H / 2).w(Math.max(BRANCH_MIN_W, right - left)).h(BRANCH_H);
    if (count > 1) return box.id(`ag-map-more-${i}`).tooltip(`${count} more subagents started here`);
    return box.id(`ag-map-b-${i}`).cursor_pointer().tooltip(b.tip).on_click((_e, cx) => onBranch(b.id, cx));
  });
}

// map = what mapOf gave. `width`: the measured width in px, which `onSize(width, cx)` reports; nothing is placed before the first one.
// onBranch(id, cx) gets the subagent of the branch pressed, onTick(n, cx) the turn.
export function mapView(t, map, { width, onBranch, onTick, onSize }) {
  const height = mapHeight(map.lanes);
  // No w_full(): the column stretches it, less the margin.
  const el = div().id("ag-map").relative().mx(MARGIN).h(height).flex_none().overflow_hidden()
    .on_size_change((size, cx) => onSize(size.width, cx));
  if (!(width > 2 * INSET)) return el;
  return el
    .children(mapOps(map, width, height).map((group) => stroke(t, group)))
    .children(ticks(t, map, width, onTick))
    .children(boxes(map, width, onBranch))
    .child(caption(t, map.words, t.muted).absolute().left(INSET).right(INSET).top(height - TICK_H - 2));
}
