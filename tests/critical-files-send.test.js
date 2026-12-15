// AC-MOD-5 [critical: data] for Files: Send to agent copies the path of the selected file, pastes it into the agent's
// terminal only after the focus reached it, and never sends Enter or a newline.
// Contract fixed here for the code author:
//   files-model.js  sendPlan({ root, path, agent, space }) -> { ok: true, text, address, name, more: "" }
//                   | { ok: false, reason }  (reasons: no agent -> /agent/i; no file -> /file/i; remote space -> /local/i;
//                   a path that cannot go on one line (control character, double quote) -> "Nothing to send").
//                   text = deliveryText([path], root, agent).text of lib/context.js: "@/abs " for Claude, "/abs " otherwise,
//                   quoted when the path has a space, one trailing space, never \n or \r.
//   files-io.js     sendToAgent(cx, guard, plan) -> boolean: false (and nothing copied, nothing run) when !plan.ok;
//                   else lib/send.js sendText with { run, focused, notify } of herdr.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
const rootPath = root.pathname;
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

// focus.to is what focused() answers after pane.focus: the terminal that really has the focus.
const focus = { to: "t1" };
async function kit() {
  const stubs = await load("tests/support/mod-stubs.js");
  const h = globalThis.__herdsidianStubs.herdr;
  h.focused = () => (focus.to ? { terminal: focus.to } : null);
  stubs.state.runs = [];
  stubs.state.toasts = [];
  const io = await load("mods/sh-files/files-io.js");
  const cx = stubs.fakeCx();
  cx.sleep = async () => {};
  return { ...stubs, io, cx };
}
const model = () => load("mods/sh-files/files-model.js");
const claude = { address: "t1", program: { key: "claude", name: "claude" } };
const codex = { address: "t1", program: { key: "codex", name: "codex" } };
const names = (state) => state.runs.map(([n]) => n);

// ---- what is sent ----
test("AC-MOD-5 Files plan: the absolute path with one trailing space, '@' for Claude Code, plain for another agent", async () => {
  const { sendPlan } = await model();
  const c = sendPlan({ root: "/r", path: "src/a.js", agent: claude, space: { id: "s" } });
  assert.equal(c.ok, true);
  assert.equal(c.text, "@/r/src/a.js ");
  assert.equal(c.address, "t1");
  assert.equal(c.name, "claude");
  assert.equal(sendPlan({ root: "/r", path: "src/a.js", agent: codex, space: { id: "s" } }).text, "/r/src/a.js ");
});

test("AC-MOD-5 Files plan: a path with a space is quoted, still one line with one trailing space", async () => {
  const { sendPlan } = await model();
  assert.equal(sendPlan({ root: "/r", path: "my file.md", agent: codex, space: {} }).text, '"/r/my file.md" ');
  assert.equal(sendPlan({ root: "/r", path: "my file.md", agent: claude, space: {} }).text, '@"/r/my file.md" ');
});

test("AC-MOD-5 Files plan: no text ever holds a newline, a carriage return or a control character", async () => {
  const { sendPlan } = await model();
  for (const path of ["a\nb.txt", "a\rb.txt", "a\u0000b", "a\u001bb", 'q"uote.txt', "tab\there.txt"]) {
    const p = sendPlan({ root: "/r", path, agent: codex, space: {} });
    assert.equal(p.ok, false, JSON.stringify(path));
    assert.equal(p.reason, "Nothing to send");
    assert.equal(p.text, undefined);
  }
  for (const agent of [claude, codex]) {
    const text = sendPlan({ root: "/r", path: "ok.txt", agent, space: {} }).text;
    assert.doesNotMatch(text, /[\r\n]/);
    assert.match(text, /[^ ] $/, "one trailing space, nothing else after the path");
  }
});

test("AC-MOD-5 Files plan: no agent, no file or a remote space gives a reason in words and no text", async () => {
  const { sendPlan } = await model();
  const a = sendPlan({ root: "/r", path: "a.js", agent: null, space: {} });
  assert.equal(a.ok, false);
  assert.match(a.reason, /agent/i);
  const f = sendPlan({ root: "/r", path: "", agent: claude, space: {} });
  assert.equal(f.ok, false);
  assert.match(f.reason, /file/i);
  const remote = sendPlan({ root: "/r", path: "a.js", agent: claude, space: { machine: "devbox" } });
  assert.equal(remote.ok, false);
  assert.match(remote.reason, /local/i);
  for (const p of [a, f, remote]) assert.equal(p.text, undefined);
});

// ---- the order: copy, focus, wait, check, paste ----
test("AC-MOD-5 Files Send: copied first, then focus, then paste only because the focus reached the agent", async () => {
  focus.to = "t1";
  const { io, cx, state, settle } = await kit();
  const { sendPlan } = await model();
  const plan = sendPlan({ root: "/r", path: "src/a.js", agent: claude, space: {} });
  assert.equal(io.sendToAgent(cx, { sending: false }, plan), true);
  assert.deepEqual(cx.clipboard, ["@/r/src/a.js "], "copied at once");
  await settle();
  assert.deepEqual(state.runs[0], ["pane.focus", { terminal: "t1" }]);
  assert.deepEqual(names(state), ["pane.focus", "terminal.paste"]);
  assert.deepEqual(state.toasts, [{ title: "Pasted into claude. Review and press Enter.", level: "success" }]);
});

test("AC-MOD-5 Files Send: no paste when the focus went to another terminal or nowhere; the path stays copied", async () => {
  for (const to of ["t9", null]) {
    focus.to = to;
    const { io, cx, state, settle } = await kit();
    const { sendPlan } = await model();
    io.sendToAgent(cx, { sending: false }, sendPlan({ root: "/r", path: "a.js", agent: codex, space: {} }));
    await settle();
    assert.equal(names(state).includes("terminal.paste"), false, String(to));
    assert.deepEqual(cx.clipboard, ["/r/a.js "]);
    assert.deepEqual(state.toasts, [{ title: "Copied. Press ⌘V in the agent.", level: "info" }]);
  }
  focus.to = "t1";
});

test("AC-MOD-5 Files Send: only pane.focus and terminal.paste run; no key, no Enter, no newline in anything the host got", async () => {
  focus.to = "t1";
  const { io, cx, state, settle } = await kit();
  const { sendPlan } = await model();
  io.sendToAgent(cx, { sending: false }, sendPlan({ root: "/r", path: "a b.md", agent: claude, space: {} }));
  await settle();
  assert.deepEqual(names(state), ["pane.focus", "terminal.paste"]);
  const seen = JSON.stringify([state.runs, cx.clipboard]).toLowerCase();
  assert.doesNotMatch(seen, /send_key|terminal\.send|enter|\\n|\\r/);
  assert.ok(cx.clipboard.every((c) => !/[\r\n]/.test(c)));
});

test("AC-MOD-5 Files Send: a plan that is not ok copies nothing, runs nothing and says it did nothing", async () => {
  const { io, cx, state, settle } = await kit();
  const { sendPlan } = await model();
  const plan = sendPlan({ root: "/r", path: "a.js", agent: null, space: {} });
  assert.equal(io.sendToAgent(cx, { sending: false }, plan), false);
  await settle();
  assert.deepEqual(cx.clipboard, []);
  assert.deepEqual(state.runs, []);
});

test("AC-MOD-5 Files Send: a second press while one send runs does nothing", async () => {
  focus.to = "t1";
  const { io, cx, state, settle } = await kit();
  const { sendPlan } = await model();
  const plan = sendPlan({ root: "/r", path: "a.js", agent: codex, space: {} });
  const guard = { sending: false };
  assert.equal(io.sendToAgent(cx, guard, plan), true);
  assert.equal(io.sendToAgent(cx, guard, plan), false);
  await settle();
  assert.equal(names(state).filter((n) => n === "pane.focus").length, 1);
  assert.equal(cx.clipboard.length, 1);
});

// ---- the source: no other way to send ----
test("AC-MOD-5 sh-files holds no key send, no Enter, no task and no newline appended to a send", () => {
  const dir = `${rootPath}mods/sh-files`;
  for (const f of readdirSync(dir).filter((n) => n.endsWith(".js"))) {
    const src = readFileSync(`${dir}/${f}`, "utf8").replace(/\/\/[^\n]*/g, "");
    assert.doesNotMatch(src, /send_key|terminal\.send\b|hc send|\bsend:|task:|["']enter["']/i, f);
  }
});
