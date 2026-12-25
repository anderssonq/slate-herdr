// mods/sh-tabs/equal-panes.js: the panes of one tab get the same size, and nothing else of the layout document changes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { equalized, equalizeTab } from "../mods/sh-tabs/equal-panes.js";

const pane = (id, weight) => ({ id, type: "block", content: { terminal: id }, ...(weight !== undefined && { size: { weight } }) });
const split = (type, children, weight) => ({ id: `${type}-${children.map((c) => c?.id).join("")}`, type, children, ...(weight !== undefined && { size: { weight } }) });
const docOf = (root) => ({ later: { kept: true }, spaces: [
  { id: "s0", name: "other", folder: "/fakehome", tabs: [{ id: "t0", name: "", root: split("row", [pane("x", 0.9), pane("y", 0.1)]) }] },
  { id: "s1", name: "api", folder: "/fakehome/api", tabs: [{ id: "t1", name: "one", root }, { id: "t2", name: "two", root: split("row", [pane("z", 0.2), pane("w", 0.8)]) }] },
] });
const rootOf = (doc) => doc.spaces[1].tabs[0].root;
const weights = (node) => node.children.map((c) => c.size.weight);

test("two and three columns get the same weight, also when one had none", () => {
  assert.deepEqual(weights(rootOf(equalized(docOf(split("row", [pane("a", 0.7), pane("b", 0.3)])), "t1"))), [1, 1]);
  assert.deepEqual(weights(rootOf(equalized(docOf(split("row", [pane("a", 0.5), pane("b", 0.05), pane("c")])), "t1"))), [1, 1, 1]);
});

test("a pane beside two stacked ones gets half, and the stacked ones half each", () => {
  const root = rootOf(equalized(docOf(split("row", [pane("a", 0.8), split("column", [pane("b", 0.9), pane("c", 0.1)], 0.2)])), "t1"));
  assert.deepEqual(weights(root), [1, 1]);
  assert.deepEqual(weights(root.children[1]), [1, 1]);
});

test("a split inside one of the same direction counts its panes, so all three are equal", () => {
  const root = rootOf(equalized(docOf(split("row", [pane("a", 0.5), split("row", [pane("b"), pane("c")], 0.5)])), "t1"));
  assert.deepEqual(weights(root), [1, 2]);
});

test("only the weights of that tab change, and the input stays as it was", () => {
  const doc = docOf(split("row", [pane("a", 0.7), pane("b", 0.3)])), before = structuredClone(doc);
  const next = equalized(doc, "t1");
  assert.deepEqual(doc, before);
  for (const c of rootOf(next).children) c.size = {};
  for (const c of rootOf(before).children) c.size = {};
  assert.deepEqual(next, before);
});

test("nothing to do: no such tab, one pane, already even (floats, or no weights)", () => {
  assert.equal(equalized(docOf(split("row", [pane("a", 0.7), pane("b", 0.3)])), "gone"), null);
  assert.equal(equalized(docOf(split("row", [pane("a", 1.0000002)])), "t1"), null);
  assert.equal(equalized(docOf(split("row", [pane("a", 0.50001), pane("b", 0.49999)])), "t1"), null);
  assert.equal(equalized(docOf(split("row", [pane("a"), pane("b")])), "t1"), null);
  for (const doc of [null, {}, { spaces: null }, { spaces: [{}] }]) assert.equal(equalized(doc, "t1"), null);
});

test("a shape it does not know is left alone", () => {
  for (const odd of [{ id: "o", type: "stack", children: [] }, { ...pane("o"), size: { px: 40 } }, { ...pane("o"), size: { weight: 1, max: 3 } }, split("column", []), null]) {
    assert.equal(equalized(docOf(split("row", [pane("a", 0.7), pane("b", 0.3), odd])), "t1"), null);
  }
});

// A core that answers from `doc`; `onSet(request)` can answer a write instead.
function core(doc, onSet = () => null) {
  const seen = [];
  let version = 7;
  const exec = async (cmd, args) => {
    assert.equal(cmd, "/bin/sh");
    assert.doesNotMatch(args[1], /jsonrpc/, "the document is an argument, never part of the script");
    const request = JSON.parse(args[3]);
    seen.push(request);
    const answer = request.method === "doc.get" ? { result: { version, value: doc } } : onSet(request) ?? { result: { version: ++version } };
    return { code: 0, stdout: `${JSON.stringify({ jsonrpc: "2.0", id: 1, ...answer })}\n`, stderr: "" };
  };
  return { exec, seen };
}
const uneven = () => docOf(split("row", [pane("a", 0.7), pane("b", 0.3)]));
const conflict = { error: { message: "is at version 8, not 7", data: { kind: "conflict" } } };

test("it reads, then writes with the version it read", async () => {
  const c = core(uneven());
  assert.equal(await equalizeTab({ tab: "t1", machine: null, exec: c.exec }), null);
  assert.deepEqual(c.seen.map((r) => r.method), ["doc.get", "doc.set"]);
  assert.equal(c.seen[1].params.version, 7);
  assert.equal(c.seen[1].params.name, "herdr-app");
  assert.ok(c.seen.every((r) => !("on" in r.params)));
});

test("even panes write nothing", async () => {
  const c = core(docOf(split("row", [pane("a"), pane("b")])));
  assert.equal(await equalizeTab({ tab: "t1", machine: null, exec: c.exec }), null);
  assert.deepEqual(c.seen.map((r) => r.method), ["doc.get"]);
});

test("a space on another machine: its core, and the id without the name of the machine", async () => {
  const c = core(uneven());
  assert.equal(await equalizeTab({ tab: "box/t1", machine: "box", exec: c.exec }), null);
  assert.deepEqual(c.seen.map((r) => [r.method, r.params.on]), [["doc.get", "box"], ["doc.set", "box"]]);
});

test("a change in between is read again once; the second conflict is said", async () => {
  let left = 1;
  const once = core(uneven(), () => (left-- > 0 ? conflict : null));
  assert.equal(await equalizeTab({ tab: "t1", machine: null, exec: once.exec }), null);
  assert.equal(once.seen.length, 4);
  const always = core(uneven(), () => conflict);
  assert.equal((await equalizeTab({ tab: "t1", machine: null, exec: always.exec })).level, "error");
  assert.equal(always.seen.length, 4);
});

test("a failure is said in words and writes nothing: no hc, no answer, an error, a layout too big", async () => {
  const say = async (exec) => { const n = await equalizeTab({ tab: "t1", machine: null, exec }); assert.equal(n.level, "error"); return n.body; };
  assert.equal(await say(async () => ({ code: 127, stdout: "", stderr: "sh: hc: command not found\n" })), "sh: hc: command not found");
  assert.equal(await say(async () => ({ code: 0, stdout: "", stderr: "" })), "herdr-core did not answer.");
  assert.equal(await say(async () => { throw new Error("cannot run"); }), "cannot run");
  const denied = core(uneven(), () => ({ error: { message: "unavailable", data: { kind: "unavailable" } } }));
  assert.equal(await say(denied.exec), "unavailable");
  assert.equal(denied.seen.length, 2, "no second try");
  const big = core({ ...uneven(), pad: "x".repeat(200_001) });
  assert.match(await say(big.exec), /too big/);
  assert.deepEqual(big.seen.map((r) => r.method), ["doc.get"]);
});
