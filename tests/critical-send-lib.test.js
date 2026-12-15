// AC-MOD-5 [critical: data]: Send to agent in lib/send.js. It copies, focuses the agent, and pastes only
// after the focus reached it. It never sends Enter or a newline. Fake host: only run, focused, notify.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const msg = { text: "src/a.js:12", address: "t1", name: "claude", more: "" };

function fakes({ focusedTo = "t1", runThrows = false } = {}) {
  const log = [], toasts = [];
  const inner = { sleep: async (ms) => { log.push(["sleep", ms]); }, notify: () => {} };
  const cx = {
    notify: () => {},
    write_to_clipboard: (text) => { log.push(["clipboard", text]); },
    spawn: (fn) => { cx.running = fn(inner); },
  };
  const deps = {
    run: (action, args) => { log.push(["run", action, args]); if (runThrows) throw new Error("run"); },
    focused: () => { log.push(["focused"]); return focusedTo ? { terminal: focusedTo } : null; },
    notify: (t) => toasts.push(t),
  };
  return { cx, deps, log, toasts };
}

const runs = (log) => log.filter(([k]) => k === "run").map(([, action]) => action);

test("AC-MOD-5 the agent gets a paste only after the focus reached it: focus, wait, check, paste", async () => {
  const { sendText } = await load("lib/send.js");
  const f = fakes();
  assert.equal(sendText(f.cx, { sending: false }, msg, f.deps), true);
  await f.cx.running;
  const order = f.log.map(([k, a]) => (k === "run" ? a : k));
  const from = order.indexOf("pane.focus");
  assert.deepEqual(order.slice(from, order.indexOf("terminal.paste") + 1), ["pane.focus", "sleep", "focused", "terminal.paste"]);
  assert.deepEqual(f.toasts, [{ title: "Pasted into claude. Review and press Enter.", level: "success" }]);
});

test("AC-MOD-5 the text is copied before the agent is focused", async () => {
  const { sendText } = await load("lib/send.js");
  const f = fakes();
  sendText(f.cx, { sending: false }, msg, f.deps);
  await f.cx.running;
  const at = (pred) => f.log.findIndex(pred);
  const copied = at(([k]) => k === "clipboard"), focus = at(([k, a]) => k === "run" && a === "pane.focus");
  assert.ok(copied >= 0 && focus >= 0 && copied < focus);
  assert.deepEqual(f.log[copied], ["clipboard", "src/a.js:12"]);
});

test("AC-MOD-5 no paste when the focus went to another terminal or nowhere; the text stays copied", async () => {
  const { sendText } = await load("lib/send.js");
  for (const focusedTo of ["other", null]) {
    const f = fakes({ focusedTo });
    sendText(f.cx, { sending: false }, msg, f.deps);
    await f.cx.running;
    assert.equal(runs(f.log).includes("terminal.paste"), false, String(focusedTo));
    assert.deepEqual(f.log.find(([k]) => k === "clipboard"), ["clipboard", "src/a.js:12"]);
    assert.deepEqual(f.toasts, [{ title: "Copied. Press ⌘V in the agent.", level: "info" }]);
  }
});

test("AC-MOD-5 no paste when the host throws while focusing", async () => {
  const { sendText } = await load("lib/send.js");
  const f = fakes({ runThrows: true });
  sendText(f.cx, { sending: false }, msg, f.deps);
  await f.cx.running;
  assert.equal(runs(f.log).includes("terminal.paste"), false);
});

test("AC-MOD-5 the run log holds only pane.focus and terminal.paste: no send, no keys, no Enter", async () => {
  const { sendText } = await load("lib/send.js");
  const f = fakes();
  sendText(f.cx, { sending: false }, msg, f.deps);
  await f.cx.running;
  assert.deepEqual(runs(f.log), ["pane.focus", "terminal.paste"]);
  const sent = JSON.stringify(f.log.filter(([k]) => k === "run" || k === "clipboard")).toLowerCase();
  for (const bad of ["send_key", "terminal.send", "terminal.keys", "enter", "\\n", "\\r"]) assert.equal(sent.includes(bad), false, bad);
});

test("AC-MOD-5 the paste call carries no text of its own (it pastes the clipboard, so no newline can ride along)", async () => {
  const { sendText } = await load("lib/send.js");
  const f = fakes();
  sendText(f.cx, { sending: false }, msg, f.deps);
  await f.cx.running;
  const paste = f.log.find(([k, a]) => k === "run" && a === "terminal.paste");
  assert.ok(paste);
  assert.ok(paste[2] === undefined || !JSON.stringify(paste[2]).match(/[\\]n|[\\]r|enter/i));
});

test("AC-MOD-5 several paths in one send copy as given and add no trailing newline", async () => {
  const { sendText } = await load("lib/send.js");
  const f = fakes();
  sendText(f.cx, { sending: false }, { ...msg, text: "a.js b.js" }, f.deps);
  await f.cx.running;
  const copied = f.log.find(([k]) => k === "clipboard")[1];
  assert.equal(copied, "a.js b.js");
  assert.equal(/[\r\n]$/.test(copied), false);
});

test("AC-MOD-5 a second send while one runs does nothing", async () => {
  const { sendText } = await load("lib/send.js");
  const f = fakes(), guard = { sending: false };
  assert.equal(sendText(f.cx, guard, msg, f.deps), true);
  const second = fakes();
  assert.equal(sendText(second.cx, guard, msg, second.deps), false);
  assert.deepEqual(second.log, []);
  await f.cx.running;
});

test("AC-MOD-5 lib/send.js source has no way to send a key, a line or a task", async () => {
  let src;
  try { src = readFileSync(new URL("lib/send.js", root), "utf8"); } catch (e) { throw new Error(`cannot load lib/send.js: ${e.message}`); }
  assert.doesNotMatch(src, /send_key|terminal\.send|terminal\.keys|hc send|send:|task:/);
  assert.doesNotMatch(src, /"enter"|'enter'/i);
});
