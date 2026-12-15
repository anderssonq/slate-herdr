// AC-MOD-5 [critical: data] for Vault: Send to agent copies N paths, pastes them only after the focus reached the
// agent's terminal, and never sends Enter or a newline. sendNotes in mods/sh-vault/vault-model.js; fake host with
// only run, focused and notify (no send_key exists in it).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const vault = "/vault";
const claude = { address: "t1", program: { key: "claude" }, app: "claude" };
const other = { address: "t2", program: { key: "codex" }, app: "codex" };
const space = { id: "s1", name: "api" };
const notes = [{ path: "Projects/Plan.md", scope: "space" }, { path: "Ideas.md", scope: "agent" }];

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
const copied = (log) => log.find(([k]) => k === "clipboard")?.[1];

async function send(f, extra = {}) {
  const { sendNotes } = await load("mods/sh-vault/vault-model.js");
  const r = sendNotes({ cx: f.cx, guard: { sending: false }, notes, vault, agent: claude, name: "claude", space, deps: f.deps, ...extra });
  await f.cx.running;
  return r;
}

test("AC-MOD-5 Vault copies the N paths of the notes: @/abs for Claude Code, one line, one trailing space, no newline", async () => {
  const f = fakes();
  const r = await send(f);
  assert.equal(r.started, true);
  assert.equal(copied(f.log), "@/vault/Projects/Plan.md @/vault/Ideas.md ");
  assert.equal(/[\r\n]/.test(copied(f.log)), false);
});

test("AC-MOD-5 Vault gives plain absolute paths to an agent that is not Claude Code, and quotes a path with a space", async () => {
  const f = fakes({ focusedTo: "t2" });
  await send(f, { agent: other, name: "codex", notes: [{ path: "My Plan.md", scope: "space" }, { path: "Ideas.md", scope: "space" }] });
  assert.equal(copied(f.log), '"/vault/My Plan.md" /vault/Ideas.md ');
});

test("AC-MOD-5 Vault pastes only after the text is copied, the agent is focused, a moment passed and the focus is checked", async () => {
  const f = fakes();
  await send(f);
  const order = f.log.map(([k, a]) => (k === "run" ? a : k));
  assert.ok(order.indexOf("clipboard") < order.indexOf("pane.focus"));
  const from = order.indexOf("pane.focus");
  assert.deepEqual(order.slice(from, order.indexOf("terminal.paste") + 1), ["pane.focus", "sleep", "focused", "terminal.paste"]);
  const focus = f.log.find(([k, a]) => k === "run" && a === "pane.focus");
  assert.deepEqual(focus[2], { terminal: "t1" });
  assert.deepEqual(f.toasts, [{ title: "Pasted into claude. Review and press Enter.", level: "success" }]);
});

test("AC-MOD-5 Vault never pastes when the focus went elsewhere or nowhere; the text stays copied and the toast says so", async () => {
  for (const focusedTo of ["other", null]) {
    const f = fakes({ focusedTo });
    await send(f);
    assert.equal(runs(f.log).includes("terminal.paste"), false, String(focusedTo));
    assert.equal(copied(f.log), "@/vault/Projects/Plan.md @/vault/Ideas.md ");
    assert.deepEqual(f.toasts, [{ title: "Copied. Press ⌘V in the agent.", level: "info" }]);
  }
});

test("AC-MOD-5 Vault: the host sees only pane.focus and terminal.paste; no key, no send, no Enter, no text in the paste call", async () => {
  const f = fakes();
  await send(f);
  assert.deepEqual(runs(f.log), ["pane.focus", "terminal.paste"]);
  const sent = JSON.stringify(f.log.filter(([k]) => k === "run" || k === "clipboard")).toLowerCase();
  for (const bad of ["send_key", "terminal.send", "terminal.keys", "enter", "\\n", "\\r"]) assert.equal(sent.includes(bad), false, bad);
  const paste = f.log.find(([k, a]) => k === "run" && a === "terminal.paste");
  assert.ok(paste[2] === undefined || paste[2] === null);
});

test("AC-MOD-5 Vault: a path with a control character or a double quote is left out and counted in the toast", async () => {
  const f = fakes();
  await send(f, { notes: [...notes, { path: 'bad"name.md', scope: "space" }, { path: "bad\nname.md", scope: "space" }] });
  assert.equal(copied(f.log), "@/vault/Projects/Plan.md @/vault/Ideas.md ");
  assert.deepEqual(f.toasts, [{ title: "Pasted into claude. Review and press Enter. +2 not sent", level: "success" }]);
});

test("AC-MOD-5 Vault: more paths than fit in 600 characters are cut at whole paths and the rest are counted", async () => {
  const f = fakes();
  const many = Array.from({ length: 12 }, (_, i) => ({ path: `${"n".repeat(90)}${i}.md`, scope: "space" }));
  await send(f, { notes: many });
  const text = copied(f.log);
  assert.ok(text.length <= 600);
  assert.equal(/[\r\n]/.test(text), false);
  const sentCount = text.trim().split(" ").length;
  assert.ok(sentCount < 12);
  assert.deepEqual(f.toasts, [{ title: `Pasted into claude. Review and press Enter. +${12 - sentCount} not sent`, level: "success" }]);
});

test("AC-MOD-5 Vault: with no agent, no note, or a space on another machine nothing is copied, focused or pasted, and the reason comes back", async () => {
  const cases = [
    [{ agent: null }, "No agent focused"],
    [{ notes: [] }, "No context notes"],
    [{ space: { ...space, machine: "box" } }, "Vault paths are local to this Mac"],
  ];
  for (const [extra, reason] of cases) {
    const f = fakes();
    const r = await send(f, extra);
    assert.deepEqual([r.started, r.reason], [false, reason]);
    assert.deepEqual(f.log, []);
    assert.deepEqual(f.toasts, []);
  }
});

test("AC-MOD-5 Vault: a second send while one runs does nothing", async () => {
  const { sendNotes } = await load("mods/sh-vault/vault-model.js");
  const guard = { sending: false };
  const a = fakes(), b = fakes();
  assert.equal(sendNotes({ cx: a.cx, guard, notes, vault, agent: claude, name: "claude", space, deps: a.deps }).started, true);
  assert.equal(sendNotes({ cx: b.cx, guard, notes, vault, agent: claude, name: "claude", space, deps: b.deps }).started, false);
  assert.deepEqual(b.log, []);
  await a.cx.running;
});

test("AC-MOD-5 Vault: no sh-vault source file has a way to send a key, a line or a task", async () => {
  await load("mods/sh-vault/vault-model.js");
  const dir = new URL("mods/sh-vault/", root);
  const files = readdirSync(dir).filter((f) => f.endsWith(".js"));
  assert.ok(files.includes("vault-model.js"));
  for (const file of files) {
    const src = readFileSync(new URL(file, dir), "utf8");
    assert.doesNotMatch(src, /send_key|terminal\.send|terminal\.keys|hc send|send:|task:/, file);
    assert.doesNotMatch(src, /"enter"|'enter'/i, file);
  }
});
