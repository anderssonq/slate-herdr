// The self-check of tests/support/agents-graph-kit.js: a paint that a row makes is recorded, and a number that is not finite throws.
// The controls go the way a mod goes: PathBuilder from "gpui-kit" and paint_path from the gpui global.
import { test } from "node:test";
import assert from "node:assert/strict";
import { element } from "./support/mod-stubs.js";
import { paints } from "./support/agents-graph-kit.js";
import { b2kit } from "./support/b2-kit.js";

// After b2kit(), as a live test loads a mod.
await b2kit();
const { PathBuilder } = await import("gpui-kit");

test("the kit records the path, the ink and the place of a paint in a drawn row", () => {
  const path = PathBuilder.stroke(1.5).move_to(5, 0).line_to(5, 14).curve_to(15, 28, 15, 14).dash_array([3, 2]).build();
  const painted = globalThis.window.paint_path(path, "c:muted").absolute().top(0).left(0).size_full();
  const row = element("div").child(element("div").child(painted));
  const [paint, ...rest] = paints(row);
  assert.equal(rest.length, 0);
  assert.equal(paint.background, "c:muted");
  assert.equal(paint.path.mode, "stroke");
  assert.equal(paint.path.width, 1.5);
  assert.deepEqual(paint.path.ops, [["move_to", 5, 0], ["line_to", 5, 14], ["curve_to", 15, 28, 15, 14]]);
  assert.deepEqual(paint.path.dash, [3, 2]);
  assert.deepEqual(paints(element("div")), []);
});

test("the kit throws on a number that is not finite", () => {
  for (const bad of [NaN, Infinity, -Infinity, undefined]) {
    const calls = {
      stroke: () => PathBuilder.stroke(bad),
      move_to: () => PathBuilder.stroke(1).move_to(bad, 0),
      line_to: () => PathBuilder.stroke(1).line_to(0, bad),
      curve_to: () => PathBuilder.stroke(1).curve_to(1, 1, bad, 1),
      cubic_bezier_to: () => PathBuilder.stroke(1).cubic_bezier_to(1, 1, 1, 1, 1, bad),
      arc_to: () => PathBuilder.stroke(1).arc_to(1, 1, bad, false, true, 1, 1),
      add_polygon: () => PathBuilder.fill().add_polygon([[0, bad]]),
      dash_array: () => PathBuilder.stroke(1).dash_array([bad]),
    };
    for (const [name, call] of Object.entries(calls)) assert.throws(call, TypeError, `${name}(${bad})`);
  }
  assert.throws(() => PathBuilder.stroke(1).move_to("NaN%", 0), TypeError);
  assert.doesNotThrow(() => PathBuilder.fill().move_to("0%", "100%").close().build());
});

test("the kit refuses a paint of a path that was not built", () => {
  assert.throws(() => globalThis.window.paint_path(PathBuilder.stroke(1), "c:muted"), TypeError);
});
