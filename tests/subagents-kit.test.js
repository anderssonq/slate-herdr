// Controls of tests/support/subagents-kit.js (R175 (6), (7)): the kit must be no kinder than Herdr, or every test built on it is weaker
// than it looks. These tests look at the kit only; they use stand-in scripts (the kit takes them through `scripts`), not the product scripts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { types } from "node:util";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, deps, stage, pane, capOutput, capRead, EXEC_CAP, MIB } from "./support/subagents-kit.js";

const LIST_SCRIPT = "echo \"$1|$2|$3\"; head -c 9000000 /dev/zero | tr '\\0' x";
const READ_SCRIPT = "cat \"$1\"";
const SCRIPTS = { LIST_SCRIPT, READ_SCRIPT };

function kit(t, opts = {}) {
  const fx = fixture();
  t.after(() => fx.remove());
  return { fx, d: deps(fx, { scripts: SCRIPTS, ...opts }) };
}
const list = (fx, ...rest) => ["-c", LIST_SCRIPT, "sh", fx.claude, "-slug", "sess", ...rest];

test("exec: an answer over 8 MiB comes back with code 0 and exactly 8 MiB", async (t) => {
  const { fx, d } = kit(t);
  const out = await d.exec("/bin/sh", list(fx));
  assert.equal(out.code, 0);
  assert.equal(out.stdout.length, EXEC_CAP);
  assert.equal(EXEC_CAP, 8 * MIB);
  assert.equal(capOutput(Buffer.alloc(EXEC_CAP + 10, 120)).length, EXEC_CAP);
  assert.equal(capOutput(Buffer.from("short")), "short");
});

test("exec: a scripted answer over 8 MiB is cut too", async (t) => {
  const { d } = kit(t);
  d.script((command) => command === "/usr/bin/pgrep", { code: 0, stdout: "x".repeat(EXEC_CAP + 5) });
  const out = await d.exec("/usr/bin/pgrep", ["-P", "1"]);
  assert.equal(out.code, 0);
  assert.equal(out.stdout.length, EXEC_CAP);
});

test("exec: a program that is not allowed is refused, recorded in refused, and not run", async (t) => {
  const { fx, d } = kit(t);
  const victim = join(fx.home, "victim.txt");
  writeFileSync(victim, "still here");
  await assert.rejects(d.exec("/bin/rm", ["-f", victim]), /refused/);
  assert.ok(existsSync(victim), "the file was not removed");
  assert.equal(d.refused.length, 1);
  assert.match(d.refused[0], /\/bin\/rm/);
  assert.equal(d.calls.exec.length, 1, "the refused call is counted");
  assert.equal(d.calls.exec[0].kind, "refused");
});

test("exec: /bin/sh with a script that is not one of the two constants, or arguments outside the fixture, is refused", async (t) => {
  const { fx, d } = kit(t);
  await assert.rejects(d.exec("/bin/sh", ["-c", "echo hi", "sh", fx.claude, "a", "b"]), /refused/);
  await assert.rejects(d.exec("/bin/sh", ["-c", LIST_SCRIPT, "sh", "/", "a", "b"]), /refused/);
  await assert.rejects(d.exec("/bin/sh", ["-c", READ_SCRIPT, "sh", join(fx.claude, "projects", "..", "..", "x"), "0", "10"]), /refused/);
  await assert.rejects(d.exec("/bin/sh", ["-c", READ_SCRIPT, "sh", join(fx.claude, "projects", "a"), "0"]), /refused/);
  assert.equal(d.refused.length, 4);
});

test("exec: with no injected scripts a foreign script never runs (without the lib: the words say the scripts are missing)", async (t) => {
  const fx = fixture();
  t.after(() => fx.remove());
  const d = deps(fx);
  await assert.rejects(d.exec("/bin/sh", ["-c", "echo hi", "sh", "a", "b", "c"]), /LIST_SCRIPT and READ_SCRIPT|refused/);
});

test("exec: /usr/bin/open is recorded and never run; an Error answer rejects", async (t) => {
  const { d } = kit(t);
  const out = await d.exec("/usr/bin/open", ["-t", "/fakehome/not/a/file.jsonl"]);
  assert.equal(out.code, 0);
  assert.deepEqual(d.calls.open, [["-t", "/fakehome/not/a/file.jsonl"]]);
  assert.equal(d.calls.exec[0].kind, "open");
  assert.equal(d.running(), 0, "no process was started");
  d.openResult = new Error("cannot run /usr/bin/open");
  await assert.rejects(d.exec("/usr/bin/open", ["-t", "x"]), /cannot run/);
});

test("exec: a cwd that is not an existing folder rejects, as Herdr does; `on: null` is allowed and another machine is refused", async (t) => {
  const { fx, d } = kit(t);
  d.script((command) => command === "/usr/bin/pgrep", { code: 0, stdout: "" });
  await assert.rejects(d.exec("/usr/bin/pgrep", ["-P", "1"], { cwd: join(fx.home, "missing") }), /no such folder/);
  assert.equal((await d.exec("/usr/bin/pgrep", ["-P", "1"], { cwd: fx.home })).code, 0);
  assert.equal((await d.exec("/usr/bin/pgrep", ["-P", "1"], { on: null })).code, 0);
  await assert.rejects(d.exec("/usr/bin/pgrep", ["-P", "1"], { on: "other-mac" }), /refused/);
});

test("exec: a held answer arrives only when released, and the call is counted at once", async (t) => {
  const { fx, d } = kit(t);
  const hold = d.hold("exec");
  let done = false;
  const pending = d.exec("/bin/sh", list(fx)).then(() => { done = true; });
  assert.equal(d.calls.exec.length, 1);
  for (let i = 0; i < 10; i++) await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(done, false);
  hold.release();
  await pending;
  assert.equal(done, true);
});

test("readTextFile: null for a missing file, a refusal above 1 MiB, a cut when asked, a refusal for a path outside the fixture", async (t) => {
  const { fx, d } = kit(t);
  assert.equal(await d.readTextFile(join(fx.home, "nothing.json")), null);
  const big = join(fx.home, "big.txt");
  writeFileSync(big, "x".repeat(MIB + 1));
  await assert.rejects(d.readTextFile(big), /1 MiB/);
  writeFileSync(big, "x".repeat(MIB));
  assert.equal((await d.readTextFile(big)).length, MIB, "exactly 1 MiB is read");
  assert.equal(capRead(Buffer.alloc(MIB + 5, 120), "cut").length, MIB);
  assert.throws(() => capRead(Buffer.alloc(MIB + 5, 120)), /1 MiB/);
  await assert.rejects(d.readTextFile("/etc/hosts"), /refused/);
  await assert.rejects(d.readTextFile(join(fx.home, "x"), { on: "other-mac" }), /refused/);
});

test("readTextFile: a file that is not valid UTF-8 rejects", async (t) => {
  const { fx, d } = kit(t);
  const file = join(fx.home, "bad.bin");
  writeFileSync(file, Buffer.from([0x61, 0xff, 0xfe, 0x62]));
  await assert.rejects(d.readTextFile(file), /UTF-8/);
  writeFileSync(file, "año 中");
  assert.equal(await d.readTextFile(file), "año 中");
});

test("hc: answers exactly [get, terminal, --json] with the real keys, and refuses the rest", async (t) => {
  const { d } = kit(t);
  d.terminal("T1", { pid: 77 });
  d.terminal("T2", null);
  const live = JSON.parse((await d.hc(["get", "T1", "--json"])).stdout);
  assert.equal(live.address, "T1");
  assert.equal(live.state, "live");
  assert.equal(live.foreground.pid, 77);
  assert.ok(!("id" in live));
  const done = JSON.parse((await d.hc(["get", "T2", "--json"])).stdout);
  assert.equal(done.state, "finished");
  assert.equal(done.foreground, null);
  assert.equal((await d.hc(["get", "nope", "--json"])).code, 1);
  await assert.rejects(d.hc(["get", "T1"]), /refused/);
  await assert.rejects(d.hc(["ls", "--json"]), /refused/);
  assert.equal(d.refused.length, 2);
});

// ---- the stage: the herdr stubs and the virtual list ----

async function staged(t) {
  const { fx, d } = kit(t);
  const w = await stage({ fx, deps: d });
  t.after(() => w.close());
  return w;
}
const vlist = () => globalThis.__herdsidianStubs["gpui-base"].v_virtual_list;
const rowsOf = (w, build) => (range) => Array.from({ length: range.end - range.start }, (_, i) => build(w.k.el("div"), range.start + i));

test("virtual list: draws every row, keeps the keys, and accepts a partial range", async (t) => {
  const w = await staged(t);
  const asked = [];
  const node = vlist()("rows", 3, 20, (i) => `k${i}`, (range) => { asked.push([range.start, range.end]); return rowsOf(w, (el, i) => el.child(`row ${i}`))(range); });
  assert.deepEqual(node.keys, ["k0", "k1", "k2"]);
  assert.equal(node.kids.length, 3);
  assert.deepEqual(asked, [[0, 3], [1, 3]], "the whole range, then a partial one");
  assert.equal(vlist()("one", 1, [20], () => "only", rowsOf(w, (el) => el)).kids.length, 1);
  assert.equal(vlist()("none", 0, 20, () => "x", rowsOf(w, (el) => el)).kids.length, 0);
});

test("virtual list: throws on an on_click inside a row, in the whole range or only in a partial one", async (t) => {
  const w = await staged(t);
  assert.throws(() => vlist()("rows", 2, 20, (i) => `k${i}`, rowsOf(w, (el) => el.on_click(() => {}))), /on_click inside a row/);
  assert.throws(() => vlist()("rows", 3, 20, (i) => `k${i}`, rowsOf(w, (el, i) => (i === 2 ? el.on_mouse_down("left", () => {}) : el))), /on_mouse_down inside a row/);
});

test("virtual list: throws on cx.notify inside a row, and the flag is cleared after it", async (t) => {
  const w = await staged(t);
  assert.throws(() => vlist()("rows", 2, 20, (i) => `k${i}`, (range, rowCx) => { rowCx.notify(); return rowsOf(w, (el) => el)(range); }), /notify\(\) inside a virtual-list renderer/);
  assert.throws(() => vlist()("rows", 2, 20, (i) => `k${i}`, (range) => { w.cx.notify(); return rowsOf(w, (el) => el)(range); }), /notify\(\) inside a virtual-list renderer/);
  w.cx.notify();
  assert.equal(w.counts.cxNotify, 1, "outside a row it counts");
});

test("virtual list: throws on a duplicate key, a non-string key, a wrong sizes length and a wrong row count", async (t) => {
  const w = await staged(t);
  const ok = rowsOf(w, (el) => el);
  assert.throws(() => vlist()("rows", 2, 20, () => "same", ok), /unique/);
  assert.throws(() => vlist()("rows", 2, 20, (i) => i, ok), /unique string/);
  assert.throws(() => vlist()("rows", 2, [20, 20, 20], (i) => `k${i}`, ok), /item_sizes/);
  assert.throws(() => vlist()("rows", 2, [20], (i) => `k${i}`, ok), /item_sizes/);
  assert.throws(() => vlist()("rows", 2, 20, (i) => `k${i}`, () => [w.k.el("div")]), /one element per item/);
  // Right for the whole range, wrong for the partial one: it ignores the range.
  assert.throws(() => vlist()("rows", 3, 20, (i) => `k${i}`, () => Array.from({ length: 3 }, () => w.k.el("div"))), /\(1\.\.3\)/);
});

test("stage: setFocus gives the pane id of the focused terminal, or the one asked for", async (t) => {
  const w = await staged(t);
  w.setPanes([pane({ pane: "p9", terminal: "T9" }), pane({ pane: "p8", terminal: "T8" })]);
  w.setFocus("T8");
  assert.equal(w.k.focus.current.pane, "p8");
  assert.equal(w.k.focus.current.terminal, "T8");
  w.setFocus("T9", { pane: "custom" });
  assert.equal(w.k.focus.current.pane, "custom");
  w.setFocus(null);
  assert.equal(w.k.focus.current.pane, null);
  assert.equal(w.k.focus.current.terminal, null);
  w.setFocus("T-unknown");
  assert.equal(w.k.focus.current.pane, null);
});

test("stage: terminals() entries have address, name and state live, and no id", async (t) => {
  const w = await staged(t);
  w.setPanes([pane({ pane: "p1", terminal: "T1", name: "Claude Code" })]);
  const [entry] = globalThis.__herdsidianStubs.herdr.terminals();
  assert.equal(entry.address, "T1");
  assert.equal(entry.name, "Claude Code");
  assert.equal(entry.state, "live");
  assert.ok(!("id" in entry));
});

test("stage: theme() is a plain object with Herdr's names, not a Proxy that answers anything", async (t) => {
  await staged(t);
  const theme = globalThis.__herdsidianStubs.herdr.theme();
  assert.equal(types.isProxy(theme), false);
  for (const key of ["foreground", "muted", "dim", "canvas", "chrome", "surface", "popover", "raised", "hover", "selected", "border", "input", "accent", "accent_foreground", "solid", "solid_foreground", "selection", "working", "blocked", "done", "idle", "unknown", "ansi0", "ansi15", "link", "mark_1", "ring"]) {
    assert.equal(typeof theme[key], "string", key);
  }
  assert.equal(theme.not_a_color, undefined);
  assert.equal(theme.success, undefined);
});

test("stage: the clock, sleep and writeTextFile are the kit's", async (t) => {
  const w = await staged(t);
  const before = Date.now();
  assert.equal(before, w.clock.now());
  let woke = false;
  w.cx.sleep(2000).then(() => { woke = true; });
  await w.pass(1);
  assert.equal(woke, true);
  assert.equal(Date.now(), before + 2000);
  await assert.rejects(globalThis.__herdsidianStubs.herdr.writeTextFile("/fakehome/x", "t", null), /read-only/);
  assert.equal(w.writes.length, 1);
  w.close();
  assert.notEqual(Date.now(), before + 2000, "Date.now is back after close");
});
