// AC-B3-VLT-7 [critical: data]: Send to agent in the Vault (the Note header button and ⌘↵) pastes the OPEN note's absolute path by AC-MOD-5: it copies
// the text, focuses the agent's terminal, pastes only after the focus really arrived, never sends Enter, no newline. With no note open it is disabled
// with "Open a note to send it" and sends nothing. The locked critical-vault-send test (sendNotes with a list of notes) stays as it is.
// Contract fixed here for the code author:
//   vault-model.js sendOpenNote({ cx, guard, note, vault, agent, name, space, deps }) -> { started, reason }   (same arguments as sendNotes, with `note`)
//     = sendNotes with the one path `note`. No note (null, undefined, "") -> { started: false, reason: "Open a note to send it" } and nothing runs.
//     Other reasons as sendNotes: "No agent focused", "Vault paths are local to this Mac". deps: { run, focused, notify } only.
//   main.js: the Note header Button "vault-send" and the key (view.send) both call it with the open note.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { realHost } from "./support/real-host.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ---- the model: fake host with only run, focused and notify ----

const vault = "/vault";
const claude = { address: "t1", program: { key: "claude" }, app: "claude" };
const other = { address: "t2", program: { key: "codex" }, app: "codex" };
const space = { id: "s1", name: "api" };

function fakes({ focusedTo = "t1" } = {}) {
  const log = [], toasts = [];
  const inner = { sleep: async (ms) => { log.push(["sleep", ms]); }, notify: () => {} };
  const cx = {
    notify: () => {},
    write_to_clipboard: (text) => { log.push(["clipboard", text]); },
    spawn: (fn) => { cx.running = fn(inner); },
  };
  const deps = {
    run: (action, args) => { log.push(["run", action, args]); },
    focused: () => { log.push(["focused"]); return focusedTo ? { terminal: focusedTo } : null; },
    notify: (t) => toasts.push(t),
  };
  return { cx, deps, log, toasts };
}
const runs = (log) => log.filter(([k]) => k === "run").map(([, action]) => action);
const copied = (log) => log.find(([k]) => k === "clipboard")?.[1];

async function send(f, extra = {}) {
  const { sendOpenNote } = await load("mods/sh-vault/vault-model.js");
  const r = sendOpenNote({ cx: f.cx, guard: { sending: false }, note: "Projects/Plan.md", vault, agent: claude, name: "claude", space, deps: f.deps, ...extra });
  await f.cx.running;
  return r;
}

test("AC-B3-VLT-7 Send copies the open note's absolute path: @/abs for Claude Code, one path, one trailing space, no newline", async () => {
  const f = fakes();
  const r = await send(f);
  assert.equal(r.started, true);
  assert.equal(copied(f.log), "@/vault/Projects/Plan.md ");
  assert.equal(/[\r\n]/.test(copied(f.log)), false);
});

test("AC-B3-VLT-7 Send quotes a Claude Code path with a space: @\"/abs\"", async () => {
  const f = fakes();
  await send(f, { note: "My Plan.md" });
  assert.equal(copied(f.log), '@"/vault/My Plan.md" ');
});

test("AC-B3-VLT-7 Send gives a plain absolute path to another agent and quotes a path with a space", async () => {
  const a = fakes({ focusedTo: "t2" });
  await send(a, { agent: other, name: "codex" });
  assert.equal(copied(a.log), "/vault/Projects/Plan.md ");
  const b = fakes({ focusedTo: "t2" });
  await send(b, { agent: other, name: "codex", note: "My Plan.md" });
  assert.equal(copied(b.log), '"/vault/My Plan.md" ');
});

test("AC-B3-VLT-7 Send pastes only after the text is copied, the agent is focused, a moment passed and the focus is checked", async () => {
  const f = fakes();
  await send(f);
  const order = f.log.map(([k, a]) => (k === "run" ? a : k));
  assert.ok(order.indexOf("clipboard") < order.indexOf("pane.focus"));
  const from = order.indexOf("pane.focus");
  assert.deepEqual(order.slice(from, order.indexOf("terminal.paste") + 1), ["pane.focus", "sleep", "focused", "terminal.paste"]);
  assert.deepEqual(f.log.find(([k, a]) => k === "run" && a === "pane.focus")[2], { terminal: "t1" });
  assert.deepEqual(f.toasts, [{ title: "Pasted into claude. Review and press Enter.", level: "success" }]);
});

test("AC-B3-VLT-7 Send never pastes when the focus went elsewhere or nowhere; the path stays copied and the toast says so", async () => {
  for (const focusedTo of ["other", null]) {
    const f = fakes({ focusedTo });
    await send(f);
    assert.equal(runs(f.log).includes("terminal.paste"), false, String(focusedTo));
    assert.equal(copied(f.log), "@/vault/Projects/Plan.md ");
    assert.deepEqual(f.toasts, [{ title: "Copied. Press ⌘V in the agent.", level: "info" }]);
  }
});

test("AC-B3-VLT-7 the host sees only pane.focus and terminal.paste: no key, no send, no Enter, no text in the paste call", async () => {
  const f = fakes();
  await send(f);
  assert.deepEqual(runs(f.log), ["pane.focus", "terminal.paste"]);
  const sent = JSON.stringify(f.log.filter(([k]) => k === "run" || k === "clipboard")).toLowerCase();
  for (const bad of ["send_key", "terminal.send", "terminal.keys", "enter", "\\n", "\\r"]) assert.equal(sent.includes(bad), false, bad);
  const paste = f.log.find(([k, a]) => k === "run" && a === "terminal.paste");
  assert.ok(paste[2] === undefined || paste[2] === null);
});

test("AC-B3-VLT-7 with no note open Send sends nothing and says 'Open a note to send it'", async () => {
  for (const note of [null, undefined, ""]) {
    const f = fakes();
    const r = await send(f, { note });
    assert.deepEqual([r.started, r.reason], [false, "Open a note to send it"], String(note));
    assert.deepEqual(f.log, [], "nothing copied, focused or pasted");
    assert.deepEqual(f.toasts, []);
  }
});

test("AC-B3-VLT-7 with no agent, or a space on another machine, nothing is copied, focused or pasted and the reason comes back", async () => {
  for (const [extra, reason] of [[{ agent: null }, "No agent focused"], [{ space: { ...space, machine: "box" } }, "Vault paths are local to this Mac"]]) {
    const f = fakes();
    const r = await send(f, extra);
    assert.deepEqual([r.started, r.reason], [false, reason]);
    assert.deepEqual(f.log, []);
    assert.deepEqual(f.toasts, []);
  }
});

test("AC-B3-VLT-7 a note path with a control character or a double quote is never sent", async () => {
  for (const note of ['bad"name.md', "bad\nname.md", "bad\rname.md"]) {
    const f = fakes();
    const r = await send(f, { note });
    assert.equal(r.started, false, JSON.stringify(note));
    assert.deepEqual(runs(f.log), [], "no host command");
    assert.equal(copied(f.log), undefined, "nothing copied");
  }
});

test("AC-B3-VLT-7 a second send while one runs does nothing", async () => {
  const { sendOpenNote } = await load("mods/sh-vault/vault-model.js");
  const guard = { sending: false };
  const a = fakes(), b = fakes();
  assert.equal(sendOpenNote({ cx: a.cx, guard, note: "A.md", vault, agent: claude, name: "claude", space, deps: a.deps }).started, true);
  assert.equal(sendOpenNote({ cx: b.cx, guard, note: "A.md", vault, agent: claude, name: "claude", space, deps: b.deps }).started, false);
  assert.deepEqual(b.log, []);
  await a.cx.running;
});

// ---- the module: the button and the key ----

const bases = [];
after(() => { for (const b of bases) rmSync(b, { recursive: true, force: true }); });

// The stub binds `agents` once, at the first import of "herdr": the function reads this module-level list, which every boot refills.
const world = { agents: [] };

async function boot({ commands = [] } = {}) {
  const { b2kit } = await load("tests/support/b2-kit.js");
  const k = await b2kit();
  globalThis.__herdsidianStubs.herdr.agents = () => world.agents; // before any module imports "herdr": the stub binds the name once
  const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-snd-")));
  bases.push(base);
  const dir = join(base, "vault");
  mkdirSync(dir);
  for (const [rel, text] of Object.entries({ "Alpha.md": "text of Alpha\n", "My Plan.md": "plan\n", "sub/Gamma.md": "text of Gamma\n" })) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), text);
  }
  const host = realHost({ root: base });
  k.state.exec = (cmd, args = [], opts = {}) => host.exec(cmd, args, opts);
  k.state.readTextFile = async (p) => host.readTextFile(p);
  k.state.writeTextFile = async (p, t, e) => host.writeTextFile(p, t, e);
  k.state.shared["herdsidian.vault"] = dir;
  k.state.commands.length = 0;
  k.state.commands.push(...commands);
  k.world.spaces = [{ id: "s1", name: "api", active: true, folder: join(base, "proj") }];
  world.agents = [{ address: "t1", pane: "p1", space: "s1", focused: true, program: { key: "claude" }, app: "claude" }];
  k.focus.current = { space: "s1", tab: "t1", pane: "p1", terminal: "t1", shown: null, agent: null, cwd: join(base, "proj") };
  const { default: Vault } = await load("mods/sh-vault/main.js");
  const view = new Vault();
  const cx = k.cx();
  view.init({}, cx);
  const m = { k, view, cx, dir, tree: null };
  m.draw = () => (m.tree = view.render(cx));
  m.node = (id) => k.walk(m.tree).find((n) => n.nodeId === id) ?? null;
  m.settle = async (done, ms = 3000) => {
    const end = Date.now() + ms;
    for (;;) {
      m.draw();
      if (done(m)) return true;
      if (Date.now() > end) return false;
      await sleep(25);
    }
  };
  assert.ok(await m.settle((x) => k.texts(x.tree).includes("Alpha")), "the notes are listed");
  return m;
}
// Polls until `cond()` holds (at most 3 s); no fixed waits for a positive check.
const until = async (cond, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { if (cond()) return true; await sleep(20); } return cond(); };
const open = async (m, path) => { m.k.press(m.node(`note-${path}`), {}, m.cx); assert.ok(await m.settle((x) => x.view.note === path), path); };
const runNames = (m) => m.k.state.runs.map(([n]) => n);

test("AC-B3-VLT-7 the Note header Send button pastes the open note's path after focus, never Enter", async () => {
  const m = await boot();
  await open(m, "Alpha.md");
  const cx = m.k.cx();
  m.k.press(m.node("vault-send"), {}, cx);
  assert.ok(await until(() => m.k.state.runs.length === 2), "the paste ran");
  assert.deepEqual(cx.clipboard, [`@${join(m.dir, "Alpha.md")} `]);
  assert.deepEqual(m.k.state.runs, [["pane.focus", { terminal: "t1" }], ["terminal.paste", undefined]]);
  assert.ok(!JSON.stringify([cx.clipboard, m.k.state.runs]).toLowerCase().match(/enter|\\n|\\r|send_key/));
});

test("AC-B3-VLT-7 the key (view.send, ⌘↵) does the same for the open note and sends nothing with no note", async () => {
  const m = await boot();
  m.view.send(m.cx);
  await sleep(150); // a negative check: give a wrong send time to start
  assert.deepEqual(m.k.state.runs, [], "no note open: nothing runs");
  assert.deepEqual(m.cx.clipboard, []);
  m.k.press(m.node("note-sub"), {}, m.cx);
  assert.ok(await m.settle((x) => x.node("note-sub/Gamma.md") !== null), "the folder opens");
  await open(m, "sub/Gamma.md");
  m.view.send(m.cx);
  assert.ok(await until(() => runNames(m).length === 2), "the paste ran");
  assert.deepEqual(m.cx.clipboard, [`@${join(m.dir, "sub/Gamma.md")} `]);
  assert.deepEqual(runNames(m), ["pane.focus", "terminal.paste"]);
});

test("AC-B3-VLT-7 the Note header Send button quotes a path with a space for Claude Code: @\"/abs\"", async () => {
  const m = await boot();
  await open(m, "My Plan.md");
  const cx = m.k.cx();
  m.k.press(m.node("vault-send"), {}, cx);
  assert.ok(await until(() => m.k.state.runs.length === 2), "the paste ran");
  assert.deepEqual(cx.clipboard, [`@"${join(m.dir, "My Plan.md")}" `]);
});

test("AC-B3-VLT-7 the send command that reaches the module before any note is open pastes nothing", async () => {
  const m = await boot({ commands: ["send"] });
  await sleep(250); // a negative check: give a wrong send time to start
  assert.deepEqual(m.k.state.runs, []);
  assert.deepEqual(m.cx.clipboard, []);
});

test("AC-B3-VLT-7 ⌘↵ stays bound to sh-vault.send and the Vault never gains a key that sends Enter", () => {
  const keys = JSON.parse(readFileSync(new URL("keys.json", root), "utf8"));
  assert.equal(keys["mod:sh-vault"]["cmd-enter"], "sh-vault.send");
  assert.deepEqual(Object.keys(keys["mod:sh-vault"]).sort(), ["cmd-e", "cmd-enter", "cmd-s"], "the Vault keys are unchanged");
});
