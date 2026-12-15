// AC-MOD-5 [critical: data] for Git: ⌘↵ Send to agent copies the hash of the selected commit, pastes it into the agent's
// terminal only after the focus reached it, and never sends Enter or a newline.
// Contract fixed here for the code author:
//   git-view-model.js  sendPlan({ commit, agent, space }) -> { ok: true, text, address, name, more: "" } | { ok: false, reason }
//                      text = the full hash of the commit (40 or 64 hex), at most one trailing space, never \n, \r, a control
//                      character or "@" (a hash is not a path: no Claude "@" prefix). Reasons: no agent -> /agent/i; no commit
//                      -> /commit/i; a hash that is not hex (control character, quote, newline, anything else) -> "Nothing to send".
//   git-io.js          sendToAgent(cx, guard, plan) -> boolean: false (and nothing copied, nothing run) when !plan.ok;
//                      else lib/send.js sendText with { run, focused, notify } of herdr.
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
  const io = await load("mods/sh-git/git-io.js");
  const cx = stubs.fakeCx();
  cx.sleep = async () => {};
  return { ...stubs, io, cx };
}
const model = () => load("mods/sh-git/git-view-model.js");
const claude = { address: "t1", program: { key: "claude", name: "claude" } };
const codex = { address: "t1", program: { key: "codex", name: "codex" } };
const names = (state) => state.runs.map(([n]) => n);
const HASH = "a41c9e2" + "0".repeat(33);
const SHA256 = "b".repeat(64);
const commitOf = (hash) => ({ hash, parents: [], author: "Ander", email: "a@example.com", at: null, subject: "x" });

// ---- what is sent ----
test("AC-MOD-5 Git plan: the full hash, no '@' for Claude Code or another agent, one line", async () => {
  const { sendPlan } = await model();
  for (const agent of [claude, codex]) {
    const p = sendPlan({ commit: commitOf(HASH), agent, space: { id: "s" } });
    assert.equal(p.ok, true);
    assert.equal(p.text.trim(), HASH);
    assert.match(p.text, /^[0-9a-f]{40} ?$/);
    assert.doesNotMatch(p.text, /[\r\n@]/);
    assert.equal(p.address, "t1");
    assert.equal(p.name, agent.program.name);
  }
  assert.equal(sendPlan({ commit: commitOf(SHA256), agent: codex, space: {} }).text.trim(), SHA256, "a sha-256 repo");
});

test("AC-MOD-5 Git plan: no text ever holds a newline, a carriage return, a quote or a control character", async () => {
  const { sendPlan } = await model();
  for (const hash of [`${HASH}\n`, `${HASH}\r`, `${"a".repeat(39)}\u0000`, `${"a".repeat(39)}\u001b`, `"${"a".repeat(39)}`, "abc def", "xyz", "", `${HASH}\n/bin/rm`]) {
    const p = sendPlan({ commit: commitOf(hash), agent: codex, space: {} });
    assert.equal(p.ok, false, JSON.stringify(hash));
    assert.equal(p.reason, "Nothing to send");
    assert.equal(p.text, undefined);
  }
});

test("AC-MOD-5 Git plan: no agent or no commit gives a reason in words and no text", async () => {
  const { sendPlan } = await model();
  const a = sendPlan({ commit: commitOf(HASH), agent: null, space: {} });
  assert.equal(a.ok, false);
  assert.match(a.reason, /agent/i);
  for (const commit of [null, undefined]) {
    const c = sendPlan({ commit, agent: claude, space: {} });
    assert.equal(c.ok, false);
    assert.match(c.reason, /commit/i);
    assert.equal(c.text, undefined);
  }
  assert.equal(a.text, undefined);
});

// ---- the order: copy, focus, wait, check, paste ----
test("AC-MOD-5 Git Send: copied first, then focus, then paste only because the focus reached the agent", async () => {
  focus.to = "t1";
  const { io, cx, state, settle } = await kit();
  const { sendPlan } = await model();
  const plan = sendPlan({ commit: commitOf(HASH), agent: claude, space: {} });
  assert.equal(io.sendToAgent(cx, { sending: false }, plan), true);
  assert.deepEqual(cx.clipboard, [plan.text], "copied at once");
  assert.equal(cx.clipboard[0].trim(), HASH);
  await settle();
  assert.deepEqual(state.runs[0], ["pane.focus", { terminal: "t1" }]);
  assert.deepEqual(names(state), ["pane.focus", "terminal.paste"]);
  assert.deepEqual(state.toasts, [{ title: "Pasted into claude. Review and press Enter.", level: "success" }]);
});

test("AC-MOD-5 Git Send: no paste when the focus went to another terminal or nowhere; the hash stays copied", async () => {
  for (const to of ["t9", null]) {
    focus.to = to;
    const { io, cx, state, settle } = await kit();
    const { sendPlan } = await model();
    const plan = sendPlan({ commit: commitOf(HASH), agent: codex, space: {} });
    io.sendToAgent(cx, { sending: false }, plan);
    await settle();
    assert.equal(names(state).includes("terminal.paste"), false, String(to));
    assert.deepEqual(cx.clipboard, [plan.text]);
    assert.deepEqual(state.toasts, [{ title: "Copied. Press ⌘V in the agent.", level: "info" }]);
  }
  focus.to = "t1";
});

test("AC-MOD-5 Git Send: only pane.focus and terminal.paste run; no key, no Enter, no newline in anything the host got", async () => {
  focus.to = "t1";
  const { io, cx, state, settle } = await kit();
  const { sendPlan } = await model();
  io.sendToAgent(cx, { sending: false }, sendPlan({ commit: commitOf(HASH), agent: claude, space: {} }));
  await settle();
  assert.deepEqual(names(state), ["pane.focus", "terminal.paste"]);
  const seen = JSON.stringify([state.runs, cx.clipboard]).toLowerCase();
  assert.doesNotMatch(seen, /send_key|terminal\.send|enter|\\n|\\r/);
  assert.ok(cx.clipboard.every((c) => !/[\r\n]/.test(c)));
});

test("AC-MOD-5 Git Send: a plan that is not ok copies nothing and runs nothing", async () => {
  const { io, cx, state, settle } = await kit();
  const { sendPlan } = await model();
  const plan = sendPlan({ commit: commitOf(HASH), agent: null, space: {} });
  assert.equal(io.sendToAgent(cx, { sending: false }, plan), false);
  await settle();
  assert.deepEqual(cx.clipboard, []);
  assert.deepEqual(state.runs, []);
});

test("AC-MOD-5 Git Send: a second press while one send runs does nothing", async () => {
  focus.to = "t1";
  const { io, cx, state, settle } = await kit();
  const { sendPlan } = await model();
  const plan = sendPlan({ commit: commitOf(HASH), agent: codex, space: {} });
  const guard = { sending: false };
  assert.equal(io.sendToAgent(cx, guard, plan), true);
  assert.equal(io.sendToAgent(cx, guard, plan), false);
  await settle();
  assert.equal(names(state).filter((n) => n === "pane.focus").length, 1);
  assert.equal(cx.clipboard.length, 1);
});

// ---- the source: no other way to send ----
test("AC-MOD-5 sh-git holds no key send, no Enter, no task and no newline appended to a send", () => {
  const dir = `${rootPath}mods/sh-git`;
  const files = readdirSync(dir).filter((n) => n.endsWith(".js"));
  assert.ok(files.includes("git-io.js") && files.includes("git-view-model.js"), `the module files exist: ${files.join(", ")}`);
  for (const f of files) {
    const src = readFileSync(`${dir}/${f}`, "utf8").replace(/\/\/[^\n]*/g, "");
    assert.doesNotMatch(src, /send_key|terminal\.send\b|hc send|\bsend:|task:|terminal\.keys|["']enter["']/i, f);
  }
});
