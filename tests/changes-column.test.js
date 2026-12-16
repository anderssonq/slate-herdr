// The file column of the wide Changes is dragged with the mouse. The real module over a real repo (tests/support/d2c-kit.js).
import { test, afterEach } from "node:test";
import assert from "node:assert/strict";
import * as kit from "./support/d2c-kit.js";

const { columnWidth } = await import("../mods/sh-changes/changes-diff-model.js");
const KEY = "slate-herdr.changes.column", HANDLE = "changes-column-handle";
afterEach(kit.noErrors);

test("columnWidth: the chosen width, 180 at least, and 320 stay for the diff; anything damaged is 260", () => {
  assert.equal(columnWidth(undefined, 1000), 260);
  assert.equal(columnWidth(400, 1000), 400);
  assert.equal(columnWidth(50, 1000), 180);
  assert.equal(columnWidth(900, 1000), 680);
  assert.equal(columnWidth(600, 700), 380, "a choice of a wide window in a narrow one");
  for (const raw of [null, "300", NaN, Infinity, {}]) assert.equal(columnWidth(raw, 1000), 260);
  assert.equal(columnWidth(300, null), 300);
});

// In full width: the work area is hidden, and the module has 1000 px.
async function open(seed = {}) {
  const m = await kit.mount({ setup: { files: { "a.txt": "one\n" }, edit: (repo) => repo.put("a.txt", "two\n") }, width: 1000, seed });
  m.k.state.layout.children.find((node) => node.id === "work").hidden = true;
  return m;
}
const argsOf = (m, id, name) => m.k.callsOf(kit.need(m, id), name)[0];
const widthOf = (m) => argsOf(m, "changes-column", "w")[0];
const fire = (m, name, e) => {
  const args = argsOf(m, HANDLE, name);
  kit.during(m.cx, (c) => args.at(-1)({ position: { x: 0, y: 0 }, pressed_button: "left", click_count: 1, ...e }, c));
};
const at = (x) => ({ position: { x, y: 10 } });

test("a drag moves the line, is stored once at its end, and a double click goes back to 260", async () => {
  const m = await open();
  assert.equal(widthOf(m), 260);
  fire(m, "on_mouse_down", at(260));
  fire(m, "on_window_mouse_move", at(300));
  fire(m, "on_window_mouse_move", at(350));
  assert.equal(widthOf(m), 350);
  assert.equal(m.k.state.shared[KEY], undefined, "nothing is stored while it moves");
  fire(m, "on_window_mouse_up", at(350));
  assert.equal(m.k.state.shared[KEY], 350);
  fire(m, "on_window_mouse_move", at(500));
  assert.equal(widthOf(m), 350, "the drag ended");
  fire(m, "on_mouse_down", { ...at(350), click_count: 2 });
  fire(m, "on_window_mouse_up", at(350));
  assert.equal(widthOf(m), 260);
});

test("it stops at its limits, and a release that nobody saw ends the drag", async () => {
  const m = await open({ [KEY]: 300 });
  assert.equal(widthOf(m), 300, "the stored width");
  fire(m, "on_mouse_down", at(300));
  fire(m, "on_window_mouse_move", at(10));
  assert.equal(widthOf(m), 180);
  fire(m, "on_window_mouse_move", at(990));
  assert.equal(widthOf(m), 680);
  fire(m, "on_window_mouse_move", { ...at(400), pressed_button: null });
  assert.equal(widthOf(m), 680);
  assert.equal(m.k.state.shared[KEY], 680);
});

test("a press on the line that does not move stores nothing", async () => {
  const m = await open();
  fire(m, "on_mouse_down", at(260));
  fire(m, "on_window_mouse_up", at(260));
  assert.equal(m.k.state.shared[KEY], undefined);
});

test("a smaller module makes a wide column smaller at once, and a larger one gives it back: the view asks for a draw", async () => {
  const m = await open({ [KEY]: 680 });
  assert.equal(widthOf(m), 680);
  for (const [px, column] of [[720, 400], [1000, 680]]) {
    const before = m.cx.notifies;
    m.size(px);
    assert.ok(m.cx.notifies > before, `a draw is asked at ${px} px`);
    assert.equal(widthOf(m), column);
  }
});

test("full width ends in the middle of a drag: the drag ends too and nothing is stored", async () => {
  const m = await open();
  const work = m.k.state.layout.children.find((node) => node.id === "work");
  fire(m, "on_mouse_down", at(260));
  fire(m, "on_window_mouse_move", at(400));
  work.hidden = false;
  m.draw();
  work.hidden = true;
  assert.equal(widthOf(m), 260);
  fire(m, "on_window_mouse_move", at(450));
  assert.equal(widthOf(m), 260);
  assert.equal(m.k.state.shared[KEY], undefined);
});
