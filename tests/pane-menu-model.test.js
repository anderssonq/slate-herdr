// mods/sh-menu/pane-menu-model.js: the rows of the right-click menu of a pane, the agents it offers and where their list opens. Pure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { LIST, MENU, installedAgents, listHeight, listPlace, machineOf, paneRows, startAgent, step } from "../mods/sh-menu/pane-menu-model.js";

const target = { pane: "p1", terminal: "t1" };
const panes = [{ pane: "p1", tab: "b1" }];
const ids = (rows) => rows.map((r) => r.id);

test("a pane of a tab has every item of Herdr's menu, and an agent row under each split", () => {
  const rows = paneRows({ target, panes, terminals: [{ address: "t1" }] });
  assert.deepEqual(ids(rows), ["rename", "split-right", "agent-right", "split-down", "agent-down", "zoom", "right-click", "close"]);
  assert.deepEqual(rows.filter((r) => r.agents).map((r) => [r.label, r.agents]), [["Split right and open an agent", "right"], ["Split down and open an agent", "down"]]);
  assert.deepEqual(rows.filter((r) => r.command).map((r) => [r.command, r.args]), [
    ["pane.rename", { pane: "p1" }],
    ["pane.split", { direction: "right", pane: "p1" }],
    ["pane.split", { direction: "down", pane: "p1" }],
    ["pane.zoom", { pane: "p1" }],
    ["terminal.right_click", { terminal: "t1", to: "program" }],
    ["pane.close", { pane: "p1" }],
  ]);
});

test("a terminal outside a tab has no pane to split, zoom or close, so no agent rows either", () => {
  assert.deepEqual(ids(paneRows({ target: { pane: "block", terminal: "t1" }, panes, terminals: [{ address: "t1" }] })), ["right-click"]);
});

test("right-clicks that go to the program can come back, and a kept sub-agent goes back under its parent", () => {
  const terminals = [{ address: "t1", parent: "t0", labels: { "herdr.right-click": "program" } }, { address: "t0", name: "lead" }];
  const rows = paneRows({ target, panes, terminals });
  assert.deepEqual(rows.find((r) => r.id === "right-click").args, { terminal: "t1", to: "menu" });
  assert.equal(rows.find((r) => r.id === "send-back").label, "Send back to lead");
});

test("with nothing known about the target there are no rows and no error", () => {
  assert.deepEqual(paneRows({ target: undefined, panes: [], terminals: [] }), []);
});

test("only agents that are installed and can start are offered, in the order of Herdr", () => {
  const known = [
    { key: "codex", installed: true, run: ["codex"] }, { key: "grok", installed: false, run: ["grok"] },
    { key: "claude", installed: true, run: ["claude"] }, { key: "odd", installed: true, run: [] }, null,
  ];
  assert.deepEqual(installedAgents(known).map((a) => a.key), ["codex", "claude"]);
  assert.deepEqual(installedAgents(undefined), []);
});

test("an agent starts in a split of the pane that was clicked, with its whole command", () => {
  assert.deepEqual(startAgent({ run: ["kiro-cli", "chat"] }, "down", "p1"), ["pane.split", { direction: "down", pane: "p1", argv: ["kiro-cli", "chat"] }]);
});

test("the machine is the one of the pane's space; null on this Mac or when the pane is unknown", () => {
  const spaces = [{ id: "a", machine: null, tabs: [{ id: "b0" }] }, { id: "b", machine: "box", tabs: [{ id: "b1" }] }, { id: "c" }];
  assert.equal(machineOf(panes[0], spaces), "box");
  assert.equal(machineOf({ tab: "b0" }, spaces), null);
  assert.equal(machineOf(undefined, spaces), null);
});

const viewport = { width: 1400, height: 900 };
const box = { x: 300, y: 200, width: 290, height: 300 };

test("the list opens at the right of the menu, level with its row", () => {
  assert.deepEqual(listPlace({ box, index: 2, count: 3, viewport }), { x: 590, y: 200 + 2 * MENU.row });
});

test("with no room at the right it opens at the left", () => {
  assert.equal(listPlace({ box: { ...box, x: 1100 }, index: 2, count: 3, viewport }).x, 1100 - LIST.width);
});

test("it stays inside the window: at the bottom, and when neither side has room", () => {
  const low = listPlace({ box: { ...box, y: 800 }, index: 4, count: 7, viewport });
  assert.ok(low.y + listHeight(7) <= viewport.height && low.y > 0);
  const narrow = listPlace({ box: { ...box, x: 60 }, index: 0, count: 2, viewport: { width: 420, height: 900 } });
  assert.ok(narrow.x >= 0 && narrow.x + LIST.width <= 420);
});

test("the sizes grow with the zoom", () => {
  const at = listPlace({ box: { ...box, x: 900, width: 580 }, index: 2, count: 3, viewport: { width: 1800, height: 900 }, zoom: 2 });
  assert.deepEqual(at, { x: 900 - 2 * LIST.width, y: 200 + 4 * MENU.row });
});

test("an unknown menu box or window opens it at the pointer", () => {
  assert.equal(listPlace({ box: null, index: 0, count: 1, viewport }), "pointer");
  assert.equal(listPlace({ box, index: 0, count: 1, viewport: undefined }), "pointer");
});

test("a long list has a height limit, and the selection goes around", () => {
  assert.equal(listHeight(40), listHeight(LIST.rows));
  assert.deepEqual([step(0, -1, 3), step(2, 1, 3), step(0, 1, 0)], [2, 0, 0]);
});
