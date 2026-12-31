// agents-graph-kit.js: what the live tests of the lane graph add to the locked kits (plan AG.14.3). The locked mod-stubs.js serves
// PathBuilder and window.paint_path as "anything" stubs, so a test cannot see a paint and a NaN goes through. This kit changes no
// locked file: on import it puts a recording PathBuilder in the stubs and a recording paint_path on the gpui global.
// IMPORT IT BEFORE THE MOD IS MOUNTED: a mod reads PathBuilder once, when its module is loaded.
//
//   PathBuilder              .fill() and .stroke(width); build() gives { mode, width, ops: [[method, ...args]], dash }
//   paintPath(path, ink)     what globalThis.window.paint_path is: an element "paint_path" with arg { path, background }
//   paints(node)             -> [{ path, background }] of every paint under `node` (a drawn row, or a tree)
//
// Every number must be finite (a coordinate may also be "<finite>%"), else it throws a TypeError.
import { element, walk } from "./mod-stubs.js";

const PERCENT = /^-?\d+(\.\d+)?%$/;

const number = (v, where) => {
  if (!Number.isFinite(v)) throw new TypeError(`${where}: expected a finite number, got ${String(v)}`);
  return v;
};
const coordinate = (v, where) => (typeof v === "string" && PERCENT.test(v) ? v : number(v, where));

function pathBuilder(mode, width) {
  const path = { mode, width, ops: [], dash: null };
  const add = (op, args) => { path.ops.push([op, ...args]); return self; };
  const points = (op) => (...args) => add(op, args.map((v) => coordinate(v, op)));
  const self = {
    move_to: points("move_to"),
    line_to: points("line_to"),
    curve_to: points("curve_to"),
    cubic_bezier_to: points("cubic_bezier_to"),
    arc_to: (rx, ry, rotation, large, sweep, x, y) => add("arc_to", [coordinate(rx, "arc_to"), coordinate(ry, "arc_to"),
      number(rotation, "arc_to"), large, sweep, coordinate(x, "arc_to"), coordinate(y, "arc_to")]),
    add_polygon: (list, closed) => add("add_polygon", [list.map((p) => [coordinate(p[0], "add_polygon"), coordinate(p[1], "add_polygon")]), closed === true]),
    close: () => add("close", []),
    dash_array: (values) => { path.dash = values.map((v) => number(v, "dash_array")); return self; },
    build: () => ({ __path: true, ...path, ops: path.ops.map((o) => [...o]) }),
  };
  return self;
}

export const PathBuilder = {
  fill: () => pathBuilder("fill", null),
  stroke: (width) => pathBuilder("stroke", number(width, "PathBuilder.stroke")),
};

export function paintPath(path, background) {
  if (path?.__path !== true) throw new TypeError("paint_path: expected a built Path");
  return element("paint_path", { path, background });
}

export const paints = (node) => walk(node).filter((n) => n.kind === "paint_path").map((n) => n.arg);

globalThis.__herdsidianStubs["gpui-kit"].PathBuilder = PathBuilder;
const host = globalThis.window;
globalThis.window = new Proxy(host, { get: (_t, key) => (key === "paint_path" ? paintPath : host[key]) });
