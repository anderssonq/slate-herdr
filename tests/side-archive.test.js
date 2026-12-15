// AC-D3-ARC-1 to ARC-4 (pure parts, R129): lib/archive.js, Slate Herdr's own Archived store.
// R129: Herdsidian's archive.js with one value changed, ARCHIVE_KEY = "slate-herdr.archived" (a fork: no sha in scripts/upstream.json).
// mods/sh-side/archive.js is a byte copy of lib/archive.js (lint L6 checks it too). `herdsidian.archived` is never read nor written (live-cx-side.test.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const A = () => load("mods/sh-side/archive.js");
const text = (rel) => readFileSync(new URL(rel, root), "utf8");

test("R129 the key is slate-herdr.archived", async () => {
  const a = await A();
  assert.equal(a.ARCHIVE_KEY, "slate-herdr.archived");
  assert.equal((await load("lib/archive.js")).ARCHIVE_KEY, "slate-herdr.archived");
});

test("R129 mods/sh-side/archive.js is a byte copy of lib/archive.js; it is a fork, so scripts/upstream.json does not pin it", () => {
  assert.ok(existsSync(new URL("lib/archive.js", root)), "lib/archive.js exists");
  assert.equal(text("mods/sh-side/archive.js"), text("lib/archive.js"));
  assert.ok(!("archive.js" in JSON.parse(text("scripts/upstream.json"))), "a fork has no upstream sha");
});

test("R129 neither copy names the Herdsidian key in code", () => {
  for (const rel of ["lib/archive.js", "mods/sh-side/archive.js"]) {
    const code = text(rel).split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n");
    assert.doesNotMatch(code, /herdsidian\.archived/, rel);
  }
});

test("R129 no file of mods/sh-side reads or writes the Herdsidian key", () => {
  for (const n of readdirSync(new URL("mods/sh-side/", root)).filter((n) => n.endsWith(".js"))) {
    const code = text(`mods/sh-side/${n}`).split("\n").filter((l) => !/^\s*(\/\/|\*)/.test(l)).join("\n");
    assert.doesNotMatch(code, /herdsidian\.archived/, n);
  }
});

test("ARC-4 the store starts empty; damaged data reads as empty", async () => {
  const { readArchive } = await A();
  for (const bad of [undefined, null, "x", 5, [], { spaces: "s", agents: 3 }]) assert.deepEqual(readArchive(bad), { spaces: [], agents: [] }, JSON.stringify(bad));
  assert.deepEqual(readArchive({ spaces: ["s1", 4, null], agents: ["a1", {}] }), { spaces: ["s1"], agents: ["a1"] });
});

test("ARC-4 a write to the spaces list keeps the agents list, and the other way round; a repeat or a missing id changes nothing", async () => {
  const { withArchived, withoutArchived } = await A();
  const raw = { spaces: ["s1"], agents: ["a1"] };
  assert.deepEqual(withArchived(raw, "spaces", "s2"), { spaces: ["s1", "s2"], agents: ["a1"] });
  assert.deepEqual(withArchived(raw, "agents", "a2"), { spaces: ["s1"], agents: ["a1", "a2"] });
  assert.deepEqual(withoutArchived(raw, "spaces", "s1"), { spaces: [], agents: ["a1"] });
  assert.deepEqual(withoutArchived(raw, "agents", "a1"), { spaces: ["s1"], agents: [] });
  assert.deepEqual(withArchived(raw, "spaces", "s1"), raw);
  assert.deepEqual(withoutArchived(raw, "agents", "nobody"), raw);
  assert.deepEqual(raw, { spaces: ["s1"], agents: ["a1"] }, "the input stays");
});

test("ARC-2 an agent is archived on its own or through its space", async () => {
  const { isArchivedAgent } = await A();
  const store = { spaces: ["s1"], agents: ["a9"] };
  assert.equal(isArchivedAgent(store, { address: "a9", space: "s2" }), true);
  assert.equal(isArchivedAgent(store, { address: "a1", space: "s1" }), true);
  assert.equal(isArchivedAgent(store, { address: "a1", space: "s2" }), false);
});

test("ARC-4 ids of closed spaces go only on a machine whose layout is ready", async () => {
  const { prunedSpaces } = await A();
  const store = { spaces: ["s1", "s2", "box/b1", "box/b2", "far/f1"], agents: ["a1"] };
  const machines = [{ name: null, layout: "ready" }, { name: "box", layout: "unavailable" }];
  const listed = [{ id: "s1" }];
  assert.deepEqual(prunedSpaces(store, machines, listed), { spaces: ["s1", "box/b1", "box/b2", "far/f1"], agents: ["a1"] }, "box is away and far is unknown: kept");
  const back = [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }];
  assert.deepEqual(prunedSpaces(store, back, [{ id: "s1" }, { id: "box/b2" }]).spaces, ["s1", "box/b2", "far/f1"]);
  assert.equal(prunedSpaces(store, back, [{ id: "s1" }, { id: "s2" }, { id: "box/b1" }, { id: "box/b2" }]), store, "nothing to drop: the same store");
});

test("ARC-4 ids of ended agents go only when their machine was heard from", async () => {
  const { prunedAgents } = await A();
  const store = { spaces: ["s1"], agents: ["t1", "t2", "box/t3", "far/t4"] };
  const terminals = [{ address: "t1", state: "live" }, { address: "t2", state: "dead" }, { address: "box/t9", state: "live" }];
  assert.deepEqual(prunedAgents(store, terminals).agents, ["t1", "far/t4"], "t2 ended, box/t3 ended (box was heard), far was not heard");
  assert.deepEqual(prunedAgents(store, terminals).spaces, ["s1"]);
  assert.deepEqual(prunedAgents(store, []).agents, store.agents, "nobody heard: nothing goes");
});
