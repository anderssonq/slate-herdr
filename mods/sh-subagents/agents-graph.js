// The session map of the Agents module (plan AG.16; rulings R259 to R265): one horizontal graph above the timeline. Time goes from left to
// right; the main agent is lane 0, and each subagent is a branch below it whose length is its duration.
// Pure: it imports nothing. Every function is total, and every number in a path is finite.

// The `id` of the main agent: MAIN_ID of ./subagents.js.
const MAIN_ID = "@main";
const SPANS = 18;
const MIN = 1 / SPANS;
const MIN_W = 0.02;
const LANES = 4;
// The last ms that a Date can hold: the sums and differences of such times are finite.
const TIME_MAX = 8.64e15;

const FINISHED = { style: "fin", word: "Finished" };
const STATES = new Map([
  ["finished", FINISHED],
  ["working", { style: "live", word: "Working" }],
  ["stopped", { style: "cut", word: "Stopped" }],
  ["interrupted", { style: "cut", word: "Interrupted" }],
  ["failed", { style: "cut", word: "Failed" }],
]);

// The geometry in px; agents-graph-view.js puts its press boxes with the same numbers.
export const MAIN_Y = 24;
export const LANE_H = 22;
export const INSET = 12;
export const STUB_W = 12;
const TOP_H = 34;
const WORDS_H = 20;
const CURVE_W = 12;
const DASH = 3;
const BAR_H = 10;
const CURVE_STEPS = 12;
// No window is so big; it bounds the number of dashes.
const SIZE_MAX = 20000;

const isTime = (v) => typeof v === "number" && Math.abs(v) <= TIME_MAX;
const isId = (v) => typeof v === "string" && v !== "";
const isLane = (v) => Number.isInteger(v) && v >= 0 && v <= LANES;
const listOf = (v) => (Array.isArray(v) ? v : []);
const oneLine = (v) => (typeof v === "string" ? v.replace(/[\s\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").trim() : "");

// The words of sinceLabel in ./subagents-model.js.
function minutesLabel(ms) {
  const minutes = Math.floor(ms / 60000);
  if (minutes < 1) return "<1 min";
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [hours > 0 ? `${hours} h` : "", rest > 0 ? `${rest} min` : ""].filter(Boolean).join(" ");
}

// ---- the model ----

// Time to x: each drawn turn has a minimum share of the width, and the rest is shared by duration (R260). `turns` and `starts` in time order.
function axisOf(turns, starts, givenNow) {
  const first = Math.min(...turns.slice(0, 1).map((turn) => turn.atMs),...starts.slice(0, 1));
  const drawn = turns.slice(-SPANS);
  const earlier = turns.length - drawn.length;
  const edges = drawn.map((turn) => turn.atMs);
  if (earlier === 0) edges[0] = Number.isFinite(first) ? first : givenNow;
  const now = Math.max(givenNow, edges.at(-1));

  const total = now - edges[0];
  let base = 0;
  const spans = edges.map((from, i) => {
    const length = (edges[i + 1] ?? now) - from;
    const share = total === 0 ? 1 / edges.length : MIN + (1 - edges.length * MIN) * (length / total);
    const span = { from, length, share, base };
    base += share;
    return span;
  });
  const inSpan = ({ from, length, share, base: x }, ms) => Math.min(1, x + (length === 0 ? 0 : (share * (ms - from)) / length));
  const xOf = (ms) => {
    if (ms >= now) return 1;
    const span = spans.filter((s) => s.from <= ms).at(-1);
    return span ? inSpan(span, ms) : 0;
  };
  const ticks = drawn.map(({ n, atMs }, i) => ({ n, x: inSpan(spans[i], atMs) }));
  return { now, xOf, ticks: earlier > 0 ? [{ earlier, x: 0 }, ...ticks] : ticks, duration: now - Math.min(first, edges[0]) };
}

// The most agents that work at the same time; one that ends when another starts is not at once with it.
function atOnce(agents) {
  const events = agents.filter((a) => a.endMs !== null && a.endMs > a.startMs).flatMap((a) => [[a.startMs, 1], [a.endMs, -1]]);
  let count = 0;
  let most = 0;
  for (const [, step] of events.sort((a, b) => a[0] - b[0] || a[1] - b[1])) {
    count += step;
    most = Math.max(most, count);
  }
  return most;
}

// In start order, so a branch drawn before overlaps the new one when it is not over at `x0`. Two that touch overlap; a stub takes no lane.
function branchesOf(agents, xOf, selected) {
  const out = [];
  for (const { id, parent, startMs, endMs, look, title, took } of agents) {
    const x0 = Math.min(xOf(startMs), 1 - MIN_W);
    const end = look.style === "live" ? 1 : endMs === null ? x0 : xOf(endMs);
    const there = out.filter((b) => b.x1 >= x0);
    const x1 = Math.min(1, Math.max(end, x0 + MIN_W));
    const above = there.filter((b) => b.id === parent).at(-1);
    const from = above?.lane ?? 0;
    let lane = from + 1;
    while (there.some((b) => !b.stub && b.lane === lane)) lane += 1;
    out.push({
      id,
      lane: Math.min(lane, LANES),
      from,
      // A parent that is over before has left its lane, and another branch can be on it (R273).
      to: above && above.x1 >= x1 ? from : 0,
      x0,
      x1,
      style: look.style,
      strong: id === selected,
      open: look.style === "live",
      cut: look.style === "cut",
      back: look.style === "fin",
      stub: lane > LANES,
      title,
      tip: [title, look.word, took].filter(Boolean).join(" · "),
    });
  }
  return out;
}

// { turns: [{ n, atMs }], agents: [{ id, parent, startMs, endMs, state, title }], now, selected }
//   -> null (no subagent) or { lanes, ticks, main, branches, words }; every x is a part 0..1 of the map width.
export function mapOf(input) {
  const agents = listOf(input?.agents).filter((a) => isId(a?.id));
  if (agents.length === 0) return null;
  const turns = listOf(input.turns).filter((turn) => Number.isInteger(turn?.n) && isTime(turn.atMs)).sort((a, b) => a.atMs - b.atMs);
  const started = agents.filter((a) => isTime(a.startMs)).sort((a, b) => a.startMs - b.startMs);
  // With no clock the session ends at the last time that is known.
  const known = [...turns.map((turn) => turn.atMs),...started.flatMap((a) => [a.startMs, a.endMs])].filter(isTime);
  const givenNow = isTime(input.now) ? input.now : known.reduce((a, b) => Math.max(a, b), known[0] ?? 0);
  const { now, xOf, ticks, duration } = axisOf(turns, started.map((a) => a.startMs), givenNow);

  const drawn = started.map((a) => {
    const look = STATES.get(a.state) ?? FINISHED;
    const endMs = look.style === "live" ? now : isTime(a.endMs) ? a.endMs : null;
    const took = endMs === null ? "" : minutesLabel(Math.max(0, endMs - a.startMs));
    return { id: a.id, parent: a.parent, startMs: a.startMs, endMs, look, title: oneLine(a.title), took };
  });
  const branches = branchesOf(drawn, xOf, input.selected);
  const most = atOnce(drawn);
  return {
    lanes: branches.reduce((max, b) => Math.max(max, b.lane), 0),
    ticks,
    main: { x0: 0, x1: 1, strong: input.selected === MAIN_ID },
    branches,
    words: [
      minutesLabel(duration),
      agents.length === 1 ? "1 subagent" : `${agents.length} subagents`,
      most > 1 ? `${most} at once` : "",
    ].filter(Boolean).join(" · "),
  };
}

// ---- the paths ----

const isSize = (v) => typeof v === "number" && v > 0 && v <= SIZE_MAX;
const isPart = (v) => typeof v === "number" && v >= 0 && v <= 1;

// A part 0..1 of the map to px in a map of `width` px, and a lane to the px of its line. A wrong value is the left end, or the main line.
export const xPx = (x, width) => INSET + (isPart(x) ? x : 0) * (isSize(width) ? Math.max(0, width - 2 * INSET) : 0);
export const laneY = (lane) => MAIN_Y + LANE_H * (isLane(lane) ? lane : 0);

// The height of the map in px; the last 20 px hold the words.
export const mapHeight = (lanes) => TOP_H + LANE_H * (isLane(lanes) ? lanes : 0) + WORDS_H;

// The line of one branch, not dashed. It leaves its `from` line straight down and bends into its lane.
function lineOps(b, x0, x1) {
  const [fromY, y] = [laneY(b.from), laneY(b.lane)];
  if (b.stub === true) {
    const end = Math.min(x1, x0 + STUB_W);
    return [["M", x0, fromY], fromY === y ? ["L", end, y] : ["Q", x0, y, end, y]];
  }
  const bend = Math.min(CURVE_W, (x1 - x0) / 2);
  const leave = [["M", x0, fromY], ["Q", x0, y, x0 + bend, y]];
  if (b.style !== "fin") return [...leave, ["L", x1, y]];
  const run = x1 - x0 > 2 * CURVE_W ? [["L", x1 - bend, y]] : [];
  return [...leave, ...run, ["Q", x1, y, x1, laneY(b.to)]];
}

// One path (one move, then lines and curves) as points.
function pointsOf(ops) {
  const points = [];
  for (const [op, ...n] of ops) {
    if (op !== "Q") {
      points.push(n);
      continue;
    }
    const [cx, cy, x, y] = n;
    const [x0, y0] = points.at(-1);
    for (let i = 1; i <= CURVE_STEPS; i++) {
      const t = i / CURVE_STEPS;
      const u = 1 - t;
      points.push([u * u * x0 + 2 * u * t * cx + t * t * x, u * u * y0 + 2 * u * t * cy + t * t * y]);
    }
  }
  return points;
}

// 3 px on, 3 px off along the path; a dash on a curve is its chord.
function dashOps(ops) {
  const points = pointsOf(ops);
  const ends = [0];
  for (let i = 1; i < points.length; i++) ends.push(ends[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const total = ends.at(-1);
  const pointAt = (d) => {
    const i = Math.max(1, ends.findIndex((end) => end >= d));
    const t = ends[i] > ends[i - 1] ? (d - ends[i - 1]) / (ends[i] - ends[i - 1]) : 0;
    return points[i].map((v, axis) => points[i - 1][axis] + (v - points[i - 1][axis]) * t);
  };
  const dashes = [];
  for (let d = 0; d < total; d += 2 * DASH) dashes.push(["M", ...pointAt(d)], ["L", ...pointAt(Math.min(d + DASH, total))]);
  return dashes;
}

function branchOps(b, x0, x1) {
  const ops = lineOps(b, x0, x1);
  if (b.style !== "cut") return ops;
  const y = laneY(b.lane);
  const bar = b.stub === true ? [] : [["M", x1, y - BAR_H / 2], ["L", x1, y + BAR_H / 2]];
  return [...dashOps(ops), ...bar];
}

const isDrawn = (b, lanes) => isLane(b?.lane) && b.lane <= lanes && isLane(b.from) && b.from <= b.lane && isLane(b.to) && isPart(b.x0) && isPart(b.x1) && b.x0 < b.x1;

// The map in a box of px -> [{ style, strong, ops }], one entry per style and thickness, in paint order. A box that is too small gives [].
export function mapOps(map, width, height) {
  if (!Array.isArray(map?.branches) || !isLane(map.lanes) || !isSize(width) || !isSize(height)) return [];
  if (width <= 2 * INSET || height < mapHeight(map.lanes) - WORDS_H) return [];
  const branches = map.branches.filter((b) => isDrawn(b, map.lanes));
  const groups = [false, true].flatMap((strong) => ["fin", "cut", "live"].map((style) => ({
    style,
    strong,
    ops: branches.filter((b) => b.style === style && (b.strong === true) === strong).flatMap((b) => branchOps(b, xPx(b.x0, width), xPx(b.x1, width))),
  })));
  const main = { style: "main", strong: map.main?.strong === true, ops: [["M", xPx(0, width), laneY(0)], ["L", xPx(1, width), laneY(0)]] };
  return [...groups.filter((g) => g.ops.length > 0), main];
}
