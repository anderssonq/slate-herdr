// lib/idle.js: the polls run at a third of their rate while Herdr is not the app in front.
import { test } from "node:test";
import assert from "node:assert/strict";
import { due, SLOW } from "../lib/idle.js";

test("QUIET-IDLE due: every round in front, and when the window does not say", () => {
  for (const active of [true, undefined, null]) assert.deepEqual([1, 2, 3, 4, 5, 6].map((tick) => due(active, tick)), [true, true, true, true, true, true]);
});

test("QUIET-IDLE due: one round in three while not in front", () => {
  assert.equal(SLOW, 3);
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((tick) => due(false, tick)), [false, false, true, false, false, true, false]);
});
