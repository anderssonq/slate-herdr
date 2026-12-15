// AC-SUB-4, spec section 5 and plan SUB.2 (Words): each situation of the table shows its exact words and nothing else in the body.
//   WORDS, STATE_WORDS            exact strings (assumed shape: WORDS.NO_AGENT, WORDS.NO_SUBAGENTS, WORDS.MAC_ONLY, WORDS.NO_SESSION,
//                                 WORDS.BAD_FORMAT, WORDS.LOADING, WORDS.PICK_ONE, WORDS.TRANSCRIPT_GONE, WORDS.CANT_READ,
//                                 WORDS.FROM_UNKNOWN and the function WORDS.unsupported(name); STATE_WORDS keyed by the state ids)
//   providerFor(pane), PROVIDERS  the first provider whose matches(pane) holds, or null
//   targetKind({ target, pane, remote }) -> { kind: "words", words } | { kind: "ok", provider }
//   readSnapshot({ target, pane, remote }, deps)
//        -> { kind: "words", words, key: null } | { kind: "ok", key, provider, session, dir, rows } | { kind: "failed" }
//        no-pid and no-session -> NO_SESSION; bad-session -> BAD_FORMAT; metas and none known -> BAD_FORMAT. No subagents is an "ok" with no
//        rows (the module says NO_SUBAGENTS). A list that is not complete is "failed"; the module shows BAD_FORMAT when that is its first read.
// The live part runs the real module over the kit: each row of the table draws its words and no list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, deps, stage, mountSubagents, pane } from "./support/subagents-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const sub = () => load("lib/subagents.js");

const TARGET = { terminal: "t1", space: "s1" };
const CODEX = () => pane({ key: "codex", name: "Codex" });
const OPENCODE = () => pane({ key: "opencode", name: "OpenCode" });
const SHELL = () => pane({ key: "zsh", name: "zsh", agent: false });
const strings = (v, out = []) => {
  if (typeof v === "string") out.push(v);
  else if (v && typeof v === "object") for (const x of Object.values(v)) strings(x, out);
  return out;
};

test("AC-SUB-4 the words of the table are exact", async () => {
  const { WORDS } = await sub();
  assert.equal(WORDS.NO_AGENT, "This pane has no agent");
  assert.equal(WORDS.NO_SUBAGENTS, "No subagents in this session yet");
  assert.equal(WORDS.MAC_ONLY, "Subagents reads this Mac only");
  assert.equal(WORDS.NO_SESSION, "Can't find this agent's session");
  assert.equal(WORDS.BAD_FORMAT, "This version of Claude Code writes a format I can't read");
  assert.equal(WORDS.unsupported("Codex"), "Codex is not supported yet");
  assert.equal(WORDS.unsupported("OpenCode"), "OpenCode is not supported yet");
});

test("AC-SUB-4 the other words of the plan are exact too", async () => {
  const { WORDS, STATE_WORDS } = await sub();
  assert.equal(WORDS.LOADING, "Loading…");
  assert.equal(WORDS.PICK_ONE, "Press a subagent to see its steps");
  assert.equal(WORDS.TRANSCRIPT_GONE, "The transcript file is gone");
  assert.equal(WORDS.CANT_READ, "Can't read this transcript");
  assert.equal(WORDS.FROM_UNKNOWN, "from another subagent");
  assert.deepEqual(STATE_WORDS, { working: "Working", finished: "Finished", stopped: "Stopped", interrupted: "Interrupted" });
  const all = strings(WORDS);
  for (const text of ["No result yet", "No result: this subagent was stopped", "No result: this subagent was interrupted", "Copy result", "Open transcript", "Show all", "Show less", "failed", "Result copied"]) {
    assert.ok(all.includes(text), `WORDS holds "${text}"`);
  }
  assert.ok(all.some((s) => s.includes("Cache reads") && s.includes("are not counted")), "the tokens tip names cache reads");
});

test("AC-SUB-4 PROVIDERS holds the Claude adapter, and providerFor finds it for a Claude pane only", async () => {
  const { PROVIDERS, providerFor } = await sub();
  assert.equal(PROVIDERS.length, 1);
  assert.equal(PROVIDERS[0].key, "claude");
  assert.equal(providerFor(pane()), PROVIDERS[0]);
  assert.equal(providerFor(pane({ key: "other", app: "claude-code" })), PROVIDERS[0]);
  assert.equal(providerFor(CODEX()), null);
  assert.equal(providerFor(SHELL()), null);
  assert.equal(providerFor(null), null);
  assert.equal(providerFor(undefined), null);
  assert.equal(providerFor({}), null);
});

test("AC-SUB-4 targetKind: no target or no pane is NO_AGENT", async () => {
  const { targetKind } = await sub();
  const words = { kind: "words", words: "This pane has no agent" };
  assert.deepEqual(targetKind({ target: null, pane: pane(), remote: false }), words);
  assert.deepEqual(targetKind({ target: TARGET, pane: null, remote: false }), words);
  assert.deepEqual(targetKind({ target: null, pane: null, remote: false }), words);
  assert.deepEqual(targetKind({ target: undefined, pane: undefined }), words);
  assert.deepEqual(targetKind({}), words);
});

test("AC-SUB-4 targetKind: a space on another machine is MAC_ONLY, after the check for a target", async () => {
  const { targetKind } = await sub();
  assert.deepEqual(targetKind({ target: TARGET, pane: pane(), remote: true }), { kind: "words", words: "Subagents reads this Mac only" });
  assert.deepEqual(targetKind({ target: TARGET, pane: CODEX(), remote: true }), { kind: "words", words: "Subagents reads this Mac only" });
  assert.deepEqual(targetKind({ target: null, pane: pane(), remote: true }), { kind: "words", words: "This pane has no agent" });
});

test("AC-SUB-4 targetKind: a Claude pane is ok, with the Claude provider", async () => {
  const { targetKind, PROVIDERS } = await sub();
  const k = targetKind({ target: TARGET, pane: pane(), remote: false });
  assert.equal(k.kind, "ok");
  assert.equal(k.provider, PROVIDERS[0]);
  assert.equal(targetKind({ target: TARGET, pane: pane({ key: "other", app: "claude-code", agent: false }), remote: false }).kind, "ok");
});

test("AC-SUB-4 targetKind: Codex, OpenCode and other agents say they are not supported yet, with their name", async () => {
  const { targetKind } = await sub();
  assert.deepEqual(targetKind({ target: TARGET, pane: CODEX(), remote: false }), { kind: "words", words: "Codex is not supported yet" });
  assert.deepEqual(targetKind({ target: TARGET, pane: OPENCODE(), remote: false }), { kind: "words", words: "OpenCode is not supported yet" });
  assert.deepEqual(targetKind({ target: TARGET, pane: pane({ key: "gemini", name: "Gemini" }), remote: false }), { kind: "words", words: "Gemini is not supported yet" });
});

test("AC-SUB-4 targetKind: a pane that is no agent (a shell, no program) is NO_AGENT", async () => {
  const { targetKind } = await sub();
  const words = { kind: "words", words: "This pane has no agent" };
  assert.deepEqual(targetKind({ target: TARGET, pane: SHELL(), remote: false }), words);
  assert.deepEqual(targetKind({ target: TARGET, pane: { ...pane(), program: null }, remote: false }), words);
  assert.deepEqual(targetKind({ target: TARGET, pane: { terminal: "t1" }, remote: false }), words);
});

test("AC-SUB-4 readSnapshot: words that need no read cost no host call", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    d.terminal("t1", { pid: 4242 });
    assert.deepEqual(await readSnapshot({ target: TARGET, pane: CODEX(), remote: false }, d), { kind: "words", words: "Codex is not supported yet", key: null });
    assert.deepEqual(await readSnapshot({ target: TARGET, pane: pane(), remote: true }, d), { kind: "words", words: "Subagents reads this Mac only", key: null });
    assert.deepEqual(await readSnapshot({ target: null, pane: null, remote: false }, d), { kind: "words", words: "This pane has no agent", key: null });
    assert.deepEqual(await readSnapshot({ target: TARGET, pane: SHELL(), remote: false }, d), { kind: "words", words: "This pane has no agent", key: null });
    assert.equal(d.total(), 0);
  } finally { fx.remove(); }
});

test("AC-SUB-4 readSnapshot: a Claude pane with a session and no subagents is ok with no rows (the module says NO_SUBAGENTS)", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    fx.session({ pid: 4242, sessionId: "sess-1" });
    d.terminal("t1", { pid: 4242 });
    const snap = await readSnapshot({ target: TARGET, pane: pane(), remote: false }, d);
    assert.equal(snap.kind, "ok");
    assert.equal(snap.key, "t1|sess-1");
    assert.deepEqual(snap.rows, []);
  } finally { fx.remove(); }
});

test("AC-SUB-4 readSnapshot: a folder that holds only model-calls has no subagents either", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
    fx.mkdirIn(sess, "model-calls");
    d.terminal("t1", { pid: 4242 });
    const snap = await readSnapshot({ target: TARGET, pane: pane(), remote: false }, d);
    assert.equal(snap.kind, "ok");
    assert.deepEqual(snap.rows, []);
  } finally { fx.remove(); }
});

test("AC-SUB-4 readSnapshot: no foreground process (the terminal is unknown or has finished) is NO_SESSION", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    d.terminal("t-done", null);
    for (const terminal of ["t-unknown", "t-done"]) {
      const snap = await readSnapshot({ target: { terminal, space: "s1" }, pane: pane({ terminal }), remote: false }, d);
      assert.deepEqual(snap, { kind: "words", words: "Can't find this agent's session", key: null }, terminal);
    }
  } finally { fx.remove(); }
});

test("AC-SUB-4 readSnapshot: a pid with no session file is NO_SESSION (a Claude pane in its first seconds keeps no error state)", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    d.script((command) => command === "/usr/bin/pgrep", { code: 1, stdout: "" });
    d.terminal("t1", { pid: 4242 });
    assert.deepEqual(await readSnapshot({ target: TARGET, pane: pane(), remote: false }, d), { kind: "words", words: "Can't find this agent's session", key: null });
  } finally { fx.remove(); }
});

test("AC-SUB-4 readSnapshot: a session file that cannot be read is BAD_FORMAT", async () => {
  const { readSnapshot } = await sub();
  for (const raw of ["not json at all", "", "[]", JSON.stringify({ pid: 4242, startedAt: 1, cwd: "/fakehome/x" }), JSON.stringify({ pid: 4242, sessionId: "../escape", startedAt: 1 }), JSON.stringify({ pid: 4242, sessionId: "sess-1", startedAt: "later" })]) {
    const fx = fixture();
    try {
      const d = deps(fx);
      fx.session({ pid: 4242, sessionId: "sess-1", raw });
      d.terminal("t1", { pid: 4242 });
      assert.deepEqual(await readSnapshot({ target: TARGET, pane: pane(), remote: false }, d), { kind: "words", words: "This version of Claude Code writes a format I can't read", key: null }, JSON.stringify(raw));
    } finally { fx.remove(); }
  }
});

test("AC-SUB-4 readSnapshot: metas that exist and none that parses is BAD_FORMAT; one that parses keeps the list", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
    fx.subagent(sess, "aaa", { metaRaw: "{ this is not json" });
    fx.subagent(sess, "bbb", { metaRaw: "" });
    d.terminal("t1", { pid: 4242 });
    const input = { target: TARGET, pane: pane(), remote: false };
    assert.deepEqual(await readSnapshot(input, d), { kind: "words", words: "This version of Claude Code writes a format I can't read", key: null });
    fx.subagent(sess, "ccc", { meta: { description: "Invented good one" } });
    const mixed = await readSnapshot(input, d);
    assert.equal(mixed.kind, "ok");
    assert.equal(mixed.rows.length, 3);
    assert.deepEqual(mixed.rows.filter((r) => r.known).map((r) => r.id), ["ccc"]);
  } finally { fx.remove(); }
});

test("AC-SUB-4 readSnapshot: a list that is not complete is failed, so the caller keeps what it has", async () => {
  const { readSnapshot } = await sub();
  const { LIST_SCRIPT } = await load("lib/subagents-claude.js");
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
    fx.subagent(sess, "aaa");
    d.terminal("t1", { pid: 4242 });
    d.script((command, args) => command === "/bin/sh" && args[1] === LIST_SCRIPT, { code: 0, stdout: `D\t${sess.dir}\n` });
    assert.deepEqual(await readSnapshot({ target: TARGET, pane: pane(), remote: false }, d), { kind: "failed" });
  } finally { fx.remove(); }
});

test("AC-SUB-4 readSnapshot: a list that exits with an error, or whose call is rejected, is failed", async () => {
  const { readSnapshot } = await sub();
  const { LIST_SCRIPT } = await load("lib/subagents-claude.js");
  for (const answer of [{ code: 2, stdout: "Z\t0\n" }, new Error("`herdr.exec`: took longer than 5 s and was stopped")]) {
    const fx = fixture();
    try {
      const d = deps(fx);
      fx.session({ pid: 4242, sessionId: "sess-1" });
      d.terminal("t1", { pid: 4242 });
      d.script((command, args) => command === "/bin/sh" && args[1] === LIST_SCRIPT, answer);
      assert.deepEqual(await readSnapshot({ target: TARGET, pane: pane(), remote: false }, d), { kind: "failed" });
    } finally { fx.remove(); }
  }
});

test("AC-SUB-4 readSnapshot: one cycle makes at most one hc, one readTextFile and one exec", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
    fx.subagent(sess, "aaa");
    d.terminal("t1", { pid: 4242 });
    const snap = await readSnapshot({ target: TARGET, pane: pane(), remote: false }, d);
    assert.equal(snap.kind, "ok");
    assert.equal(d.calls.hc.length, 1);
    assert.equal(d.calls.read.length, 1);
    assert.equal(d.calls.exec.length, 1);
    assert.deepEqual(d.calls.hc[0], ["get", "t1", "--json"]);
    assert.deepEqual(d.refused, []);
  } finally { fx.remove(); }
});

// ---- live: the real module, each row of the table ----

async function scene({ panes = [pane()], focus = "t1", terminal = { pid: 4242 }, session = { sessionId: "sess-1" }, remote = false, setup } = {}, body) {
  const fx = fixture();
  const d = deps(fx);
  const w = await stage({ fx, deps: d });
  try {
    if (session) fx.session({ pid: 4242, ...session });
    d.script((command) => command === "/usr/bin/pgrep", { code: 1, stdout: "" });
    if (terminal) d.terminal("t1", terminal);
    w.setPanes(panes);
    if (focus) w.setFocus(focus);
    if (remote) w.remoteSpace("s1");
    if (setup) await setup({ fx, d, w });
    const m = await mountSubagents(w);
    return await body({ fx, d, w, m });
  } finally { w.close(); fx.remove(); }
}

// Draws, lets a cycle run, and draws again, until `done(texts)` holds.
async function settle(m, w, done, rounds = 20) {
  for (let i = 0; i < rounds; i++) {
    m.draw();
    if (done(m.texts())) return true;
    await w.pass(1);
  }
  m.draw();
  return done(m.texts());
}
const noLists = (m) => ["sub-working", "sub-finished", "sub-steps"].filter((id) => m.list(id));

test("AC-SUB-4 live: no agent in the pane draws 'This pane has no agent' and no list", async () => {
  await scene({ panes: [SHELL()] }, async ({ m, w }) => {
    assert.ok(await settle(m, w, (t) => t.includes("This pane has no agent")), "the words are drawn");
    assert.deepEqual(noLists(m), []);
  });
});

test("AC-SUB-4 live: no focused pane at all draws 'This pane has no agent'", async () => {
  await scene({ focus: null }, async ({ m, w }) => {
    assert.ok(await settle(m, w, (t) => t.includes("This pane has no agent")));
    assert.deepEqual(noLists(m), []);
  });
});

test("AC-SUB-4 live: an agent with no subagents draws 'No subagents in this session yet' and no list", async () => {
  await scene({}, async ({ m, w }) => {
    assert.ok(await settle(m, w, (t) => t.includes("No subagents in this session yet")), "the words are drawn");
    assert.deepEqual(noLists(m), []);
  });
});

test("AC-SUB-4 live: Codex and OpenCode draw '<name> is not supported yet' and no list", async () => {
  for (const [p, words] of [[CODEX(), "Codex is not supported yet"], [OPENCODE(), "OpenCode is not supported yet"]]) {
    await scene({ panes: [p] }, async ({ m, w, d }) => {
      assert.ok(await settle(m, w, (t) => t.includes(words)), words);
      assert.deepEqual(noLists(m), []);
      assert.equal(d.total(), 0, "an agent that is not supported costs no read");
    });
  }
});

test("AC-SUB-4 live: a space on another machine draws 'Subagents reads this Mac only' and reads nothing", async () => {
  await scene({ remote: true }, async ({ m, w, d }) => {
    assert.ok(await settle(m, w, (t) => t.includes("Subagents reads this Mac only")));
    assert.deepEqual(noLists(m), []);
    assert.equal(d.total(), 0);
  });
});

test("AC-SUB-4 live: a Claude pane with no session file draws \"Can't find this agent's session\" and no list", async () => {
  await scene({ session: null }, async ({ m, w }) => {
    assert.ok(await settle(m, w, (t) => t.includes("Can't find this agent's session")));
    assert.deepEqual(noLists(m), []);
  });
});

test("AC-SUB-4 live: a session file in a format that cannot be read draws the BAD_FORMAT words and no list", async () => {
  await scene({ session: { sessionId: "sess-1", raw: "this is not json" } }, async ({ m, w }) => {
    assert.ok(await settle(m, w, (t) => t.includes("This version of Claude Code writes a format I can't read")));
    assert.deepEqual(noLists(m), []);
  });
});

test("AC-SUB-4 live: metas that none parses draw the BAD_FORMAT words and no list", async () => {
  await scene({
    setup: ({ fx }) => {
      const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
      fx.subagent(sess, "aaa", { metaRaw: "{ broken" });
    },
  }, async ({ m, w }) => {
    assert.ok(await settle(m, w, (t) => t.includes("This version of Claude Code writes a format I can't read")));
    assert.deepEqual(noLists(m), []);
  });
});

test("AC-SUB-4 live: a first list that is not complete draws the BAD_FORMAT words", async () => {
  const { LIST_SCRIPT } = await load("lib/subagents-claude.js");
  await scene({
    setup: ({ fx, d }) => {
      const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
      fx.subagent(sess, "aaa");
      d.script((command, args) => command === "/bin/sh" && args[1] === LIST_SCRIPT, { code: 0, stdout: "D\t/fakehome/x\n" });
    },
  }, async ({ m, w }) => {
    assert.ok(await settle(m, w, (t) => t.includes("This version of Claude Code writes a format I can't read")));
    assert.deepEqual(noLists(m), []);
  });
});

test("AC-SUB-4 live: the words show once the answer is in, and the Loading words are only for before it", async () => {
  await scene({ panes: [SHELL()] }, async ({ m, w }) => {
    assert.ok(await settle(m, w, (t) => t.includes("This pane has no agent")));
    assert.ok(!m.texts().includes("Loading…"));
  });
});
