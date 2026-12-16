// AC-SUB-2 and spec S1, plan SUB.1 (e), SUB.2 (the adapter lib/subagents-claude.js), rulings R171 (1), R172 (1), R170: the session of a pane.
//   getArgs(terminal)       -> ["get", terminal, "--json"]
//   foregroundPid(stdout)   -> a positive whole number or null (the `hc get --json` object: foreground.pid; null once finished)
//   sessionFile(home, pid)  -> <home>/.claude/sessions/<pid>.json, or null
//   parseSession(text)      -> { ok: true, sessionId, cwd, startedAt, version } | { ok: false }
//   projectSlug(cwd)        -> every UTF-16 unit outside [A-Za-z0-9] as "-"; null when not a string
//   listArgs({ home, slug, sessionId }) -> ["/bin/sh", ["-c", LIST_SCRIPT, "sh", <home>/.claude, slug or "", sessionId]]
//   parseList(stdout)       -> { complete, dir, items }   (D, T, M and Z lines; see the plan "List output")
//   resolve(terminal, deps) -> { ok: true, session: { pid, sessionId, cwd, startedAt, version, home } } | { ok: false, reason }
//                              reason: "no-pid" | "no-session" | "bad-session". With no session file for the pid, the children of the pid
//                              are tried (`/usr/bin/pgrep -P <pid>`, two levels), and the first one with a session file is used (R171 1).
//   list(session, deps)     -> { ok: true, dir, items } | { ok: false }; one exec with a 5000 ms timeout
// The session is chosen by pid only and read again every cycle; the folder is never used to guess it (S1). The subagents folder is found
// by the slug of the session's cwd, and when it is missing by the session id (C10, R170).
import { test } from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { fixture, deps, stage, mountSubagents, pane, assistant, toolUse } from "./support/subagents-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const claude = () => load("lib/subagents-claude.js");
const sub = () => load("lib/subagents.js");

const C = (...codes) => String.fromCodePoint(...codes);
const TARGET = { terminal: "t1", space: "s1" };
const INPUT = { target: TARGET, pane: pane(), remote: false };
const byId = (items) => [...items].sort((a, b) => (a.id < b.id ? -1 : 1));
const hcOut = (foreground) => JSON.stringify({ address: "t1", state: "live", status: "idle", parent: null, foreground });

// ---- pure helpers ----

test("AC-SUB-2 the adapter names itself: key claude, name Claude Code, matches a Claude pane", async () => {
  const c = await claude();
  assert.equal(c.KEY, "claude");
  assert.equal(c.NAME, "Claude Code");
  assert.equal(c.matches(pane()), true);
  assert.equal(c.matches({ app: "claude-code" }), true);
  assert.equal(c.matches(pane({ key: "codex", name: "Codex" })), false);
  assert.equal(c.matches(null), false);
  assert.equal(c.matches({}), false);
  assert.equal(c.claude.key, "claude");
  for (const name of ["matches", "resolve", "list", "read", "transcriptFile", "openArgs"]) assert.equal(typeof c.claude[name], "function", name);
});

test("AC-SUB-2 getArgs asks hc for the machine output of the terminal", async () => {
  const { getArgs } = await claude();
  assert.deepEqual(getArgs("t1"), ["get", "t1", "--json"]);
});

test("AC-SUB-2 foregroundPid reads foreground.pid of the hc get object, and gives null for anything else", async () => {
  const { foregroundPid } = await claude();
  assert.equal(foregroundPid(hcOut({ pid: 4242, argv: ["claude"], cwd: "/fakehome/work/app", name: "claude" })), 4242);
  assert.equal(foregroundPid(hcOut(null)), null);
  assert.equal(foregroundPid(hcOut({})), null);
  for (const pid of [0, -5, 1.5, "4242", null, true, [4242]]) assert.equal(foregroundPid(hcOut({ pid })), null, JSON.stringify(pid));
  for (const text of ["", "not json", "[]", "null", "42", "{}", undefined, null, 7, {}]) assert.equal(foregroundPid(text), null, String(text));
});

test("AC-SUB-2 sessionFile builds the path of the session file from the home and the pid", async () => {
  const { sessionFile } = await claude();
  assert.equal(sessionFile("/fakehome", 4242), "/fakehome/.claude/sessions/4242.json");
  for (const pid of [0, -1, 1.5, "12", null, undefined, NaN]) assert.equal(sessionFile("/fakehome", pid), null, String(pid));
});

test("AC-SUB-2 parseSession reads sessionId, cwd, startedAt and version", async () => {
  const { parseSession } = await claude();
  const text = JSON.stringify({ pid: 4242, sessionId: "f231e411-aaaa-4bbb-8ccc-0123456789ab", cwd: "/fakehome/work/app", startedAt: 1797338845271, version: "2.1.347", kind: "interactive" });
  assert.deepEqual(parseSession(text), { ok: true, sessionId: "f231e411-aaaa-4bbb-8ccc-0123456789ab", cwd: "/fakehome/work/app", startedAt: 1797338845271, version: "2.1.347" });
});

test("AC-SUB-2 parseSession: a missing cwd or version is null, and the session is still ok", async () => {
  const { parseSession } = await claude();
  assert.deepEqual(parseSession(JSON.stringify({ sessionId: "sess-1", startedAt: 5 })), { ok: true, sessionId: "sess-1", cwd: null, startedAt: 5, version: null });
});

test("AC-SUB-2 parseSession: a session id that is not safe, or a start time that is not a number, is not ok", async () => {
  const { parseSession } = await claude();
  const good = { sessionId: "sess-1", cwd: "/fakehome/x", startedAt: 5, version: "1" };
  assert.equal(parseSession(JSON.stringify(good)).ok, true);
  for (const bad of [
    { ...good, sessionId: undefined }, { ...good, sessionId: "" }, { ...good, sessionId: 7 }, { ...good, sessionId: "../up" },
    { ...good, sessionId: "a/b" }, { ...good, sessionId: "a b" }, { ...good, sessionId: "x".repeat(65) },
    { ...good, startedAt: undefined }, { ...good, startedAt: "5" }, { ...good, startedAt: null },
  ]) assert.deepEqual(parseSession(JSON.stringify(bad)), { ok: false }, JSON.stringify(bad));
  assert.equal(parseSession(JSON.stringify({ ...good, sessionId: "x".repeat(64) })).ok, true);
  for (const text of ["", "not json", "[]", "null", "42", '"s"', undefined, null, 7]) assert.deepEqual(parseSession(text), { ok: false }, String(text));
});

test("AC-SUB-2 projectSlug turns every unit outside letters and digits into a dash", async () => {
  const { projectSlug } = await claude();
  assert.equal(projectSlug("/fakehome/work/app"), "-fakehome-work-app");
  assert.equal(projectSlug(`/a b/${C(0xe9)}_c.d`), "-a-b---c-d");
  assert.equal(projectSlug(`/x${C(0x1f600)}`), "-x--");
  assert.equal(projectSlug("abcXYZ019"), "abcXYZ019");
  assert.equal(projectSlug(""), "");
  for (const v of [null, undefined, 5, {}, ["/a"]]) assert.equal(projectSlug(v), null, String(v));
});

test("AC-SUB-2 listArgs: /bin/sh, the constant script, and the root, the slug and the session id as arguments", async () => {
  const { listArgs, LIST_SCRIPT } = await claude();
  assert.equal(typeof LIST_SCRIPT, "string");
  assert.deepEqual(listArgs({ home: "/fakehome", slug: "-fakehome-work-app", sessionId: "sess-1" }), ["/bin/sh", ["-c", LIST_SCRIPT, "sh", "/fakehome/.claude", "-fakehome-work-app", "sess-1"]]);
  assert.deepEqual(listArgs({ home: "/fakehome", slug: null, sessionId: "sess-1" })[1].slice(3), ["/fakehome/.claude", "", "sess-1"]);
  assert.ok(!LIST_SCRIPT.includes("sess-1") && !LIST_SCRIPT.includes("/fakehome"), "values reach the script only as arguments");
});

// ---- parseList ----

const DIR = "/fakehome/.claude/projects/-fakehome-work-app/sess-1/subagents";
const metaJson = (over = {}) => JSON.stringify({ agentType: "code-reviewer", description: "Check the invented plan", model: "claude-test-model", spawnDepth: 2, parentAgentId: "p1", finished: true, stoppedByUser: false, toolUseId: "toolu_1", ...over });
const lines = (...l) => `${l.join("\n")}\n`;

test("AC-SUB-2 parseList: the folder, the file times and sizes, and the meta of each subagent", async () => {
  const { parseList } = await claude();
  const out = lines(
    `D\t${DIR}`,
    `T\t${DIR}/agent-abc.meta.json\t1700000000.5\t1700000010.25\t200`,
    `T\t${DIR}/agent-abc.jsonl\t1700000001.5\t1700000020.75\t4096`,
    `M\tabc\t${metaJson()}`,
    "Z\t1",
  );
  const r = parseList(out);
  assert.equal(r.complete, true);
  assert.equal(r.dir, DIR);
  assert.equal(r.items.length, 1);
  assert.deepEqual(r.items[0], {
    id: "abc", bornMs: 1700000000500, metaMs: 1700000010250, logMs: 1700000020750, size: 4096,
    meta: { type: "code-reviewer", description: "Check the invented plan", model: "claude-test-model", depth: 2, parent: "p1", finished: true, stopped: false, toolUseId: "toolu_1" },
  });
});

test("AC-SUB-2 parseList: a field of the wrong type is null for that field only; finished and stopped are true only when true", async () => {
  const { parseList } = await claude();
  const out = lines(`D\t${DIR}`, `M\tabc\t${JSON.stringify({ agentType: 5, description: ["x"], model: null, spawnDepth: "2", parentAgentId: 7, finished: "yes", stoppedByUser: 1, toolUseId: {} })}`, "Z\t1");
  const [item] = parseList(out).items;
  assert.deepEqual(item.meta, { type: null, description: null, model: null, depth: null, parent: null, finished: false, stopped: false, toolUseId: null });
  const ok = parseList(lines(`M\tabc\t${metaJson({ finished: true, stoppedByUser: true })}`, "Z\t1")).items[0].meta;
  assert.equal(ok.finished, true);
  assert.equal(ok.stopped, true);
});

test("AC-SUB-2 parseList: a meta that does not parse is null, and times and size are null when no T line names the file", async () => {
  const { parseList } = await claude();
  const r = parseList(lines("M\tabc\t{ broken", "M\tdef\t", `M\tghi\t${metaJson()}`, "Z\t3"));
  assert.equal(r.complete, true);
  const by = Object.fromEntries(r.items.map((i) => [i.id, i]));
  assert.equal(by.abc.meta, null);
  assert.equal(by.def.meta, null);
  assert.notEqual(by.ghi.meta, null);
  for (const id of ["abc", "def", "ghi"]) {
    assert.equal(by[id].bornMs, null, id);
    assert.equal(by[id].metaMs, null, id);
    assert.equal(by[id].logMs, null, id);
    assert.equal(by[id].size, null, id);
  }
});

test("AC-SUB-2 parseList: complete only with a Z line whose count equals the number of M lines", async () => {
  const { parseList } = await claude();
  const m = `M\tabc\t${metaJson()}`;
  assert.equal(parseList(lines(m, "Z\t1")).complete, true);
  assert.equal(parseList(lines("Z\t0")).complete, true);
  assert.equal(parseList(lines(m)).complete, false);
  assert.equal(parseList(lines(m, "Z\t2")).complete, false);
  assert.equal(parseList(lines(m, "Z\t0")).complete, false);
  assert.equal(parseList("").complete, false);
  assert.equal(parseList(undefined).complete, false);
  assert.equal(parseList(null).complete, false);
});

test("AC-SUB-2 parseList: an id that is not safe is dropped, and no D line gives no folder", async () => {
  const { parseList } = await claude();
  const r = parseList(lines(`M\tgood-id_1\t${metaJson()}`, `M\ta/b\t${metaJson()}`, `M\t..\t${metaJson()}`, `M\ta b\t${metaJson()}`, `M\t${"x".repeat(65)}\t${metaJson()}`, "Z\t5"));
  assert.deepEqual(r.items.map((i) => i.id), ["good-id_1"]);
  assert.ok(r.dir == null);
});

test("AC-SUB-2 parseList is total: any text gives an answer", async () => {
  const { parseList } = await claude();
  for (const text of ["", "\n\n", "garbage", "T\tonly", "M\t", "Z\tx", "D", "\t\t\t", `M\tabc\t${"x".repeat(200000)}`, 5, {}]) {
    const r = parseList(text);
    assert.equal(typeof r.complete, "boolean");
    assert.ok(Array.isArray(r.items));
  }
});

// ---- the real LIST_SCRIPT on a fixture ----

async function runList(fx, d, sess, { slug } = {}) {
  const c = await claude();
  const [command, args] = c.listArgs({ home: fx.home, slug: slug === undefined ? c.projectSlug(sess.cwd) : slug, sessionId: sess.sessionId });
  const r = await d.exec(command, args, { timeout: 5000 });
  assert.equal(r.code, 0, r.stderr);
  return c.parseList(r.stdout);
}

test("AC-SUB-2 LIST_SCRIPT lists the subagents of the session with their metas, times and sizes", async () => {
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
    const a = fx.subagent(sess, "aaa", { meta: { description: "Invented first", finished: true, parentAgentId: "bbb", spawnDepth: 2 }, lines: [assistant({ id: "m1", content: [toolUse("tu1", "Bash", { command: "echo invented" })] })] });
    fx.subagent(sess, "bbb", { meta: { description: "Invented second" } });
    fx.mkdirIn(sess, "model-calls");
    const r = await runList(fx, d, sess);
    assert.equal(r.complete, true);
    assert.equal(r.dir, sess.dir);
    assert.deepEqual(byId(r.items).map((i) => i.id), ["aaa", "bbb"]);
    const first = byId(r.items)[0];
    assert.equal(first.meta.description, "Invented first");
    assert.equal(first.meta.finished, true);
    assert.equal(first.meta.depth, 2);
    assert.equal(first.meta.parent, "bbb");
    assert.equal(first.size, statSync(a.logFile).size);
    assert.ok(Math.abs(first.logMs - statSync(a.logFile).mtimeMs) <= 2, "log time is the mtime");
    assert.ok(Math.abs(first.metaMs - statSync(a.metaFile).mtimeMs) <= 2, "meta time is the mtime");
    assert.ok(Math.abs(first.bornMs - Date.now()) < 120000, "birth time is a real time");
    assert.equal(byId(r.items)[1].meta.finished, false);
  } finally { fx.remove(); }
});

test("AC-SUB-2 LIST_SCRIPT: one exec, no process per subagent is asked of the host, and nothing is written", async () => {
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
    for (let i = 0; i < 15; i++) fx.subagent(sess, `a${String(i).padStart(2, "0")}`, { meta: { description: `Invented ${i}` } });
    const before = fx.tree();
    const r = await runList(fx, d, sess);
    assert.equal(r.items.length, 15);
    assert.equal(d.calls.exec.length, 1);
    assert.deepEqual(fx.tree(), before);
  } finally { fx.remove(); }
});

test("AC-SUB-2 LIST_SCRIPT: a meta with quotes, backslashes, unicode and line breaks inside the file is read whole", async () => {
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
    const description = `say "hi" \\ back \\n not-a-newline ${C(0xe9, 0x1f600)} tab\\t 'q' $x \`y\``;
    fx.subagent(sess, "one", { meta: { description } });
    fx.subagent(sess, "two", { metaRaw: JSON.stringify({ agentType: "explorer", description: "Pretty printed invented task", spawnDepth: 1 }, null, 2) });
    const r = await runList(fx, d, sess);
    const by = Object.fromEntries(r.items.map((i) => [i.id, i]));
    assert.equal(by.one.meta.description, description);
    assert.equal(by.two.meta.description, "Pretty printed invented task");
    assert.equal(by.two.meta.type, "explorer");
  } finally { fx.remove(); }
});

test("AC-SUB-2 LIST_SCRIPT: a meta over META_MAX gives no JSON, so the meta is null and the list is still complete", async () => {
  const fx = fixture();
  try {
    const d = deps(fx);
    const { META_MAX } = await claude();
    assert.equal(META_MAX, 65536);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
    fx.subagent(sess, "big", { meta: { description: "x".repeat(META_MAX + 1000) } });
    fx.subagent(sess, "ok", { meta: { description: "Invented small" } });
    const r = await runList(fx, d, sess);
    assert.equal(r.complete, true);
    const by = Object.fromEntries(r.items.map((i) => [i.id, i]));
    assert.equal(by.big.meta, null);
    assert.equal(by.ok.meta.description, "Invented small");
  } finally { fx.remove(); }
});

test("AC-SUB-2 LIST_SCRIPT: a subagent with a meta and no transcript has no log time and no size", async () => {
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
    fx.subagent(sess, "new", { noLog: true });
    const [item] = (await runList(fx, d, sess)).items;
    assert.equal(item.id, "new");
    assert.equal(item.logMs, null);
    assert.equal(item.size, null);
    assert.equal(typeof item.metaMs, "number");
  } finally { fx.remove(); }
});

test("AC-SUB-2 LIST_SCRIPT: no subagents folder gives a complete list with no items and no folder", async () => {
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
    const r = await runList(fx, d, sess);
    assert.equal(r.complete, true);
    assert.deepEqual(r.items, []);
    assert.ok(r.dir == null);
  } finally { fx.remove(); }
});

test("AC-SUB-2 LIST_SCRIPT: a project folder name that starts with a dash is not read as an option (F6)", async () => {
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1", cwd: "/fakehome/-weird dir/app" });
    fx.subagent(sess, "aaa");
    const r = await runList(fx, d, sess);
    assert.equal(r.items.length, 1);
    assert.equal(r.dir, sess.dir);
  } finally { fx.remove(); }
});

test("AC-SUB-2 LIST_SCRIPT: when the slug folder is missing, the folder is found by the session id (C10, R170)", async () => {
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1", cwd: "/fakehome/work/app", slug: "-some-other-slug" });
    fx.subagent(sess, "aaa", { meta: { description: "Invented found by id" } });
    const r = await runList(fx, d, sess);
    assert.equal(r.dir, sess.dir);
    assert.deepEqual(r.items.map((i) => i.id), ["aaa"]);
    const none = await runList(fx, d, sess, { slug: "" });
    assert.deepEqual(none.items.map((i) => i.id), ["aaa"]);
  } finally { fx.remove(); }
});

// ---- resolve and list through the host calls ----

test("AC-SUB-2 resolve: terminal to pid to session file, with the home the host gave", async () => {
  const { resolve } = await claude();
  const fx = fixture();
  try {
    const d = deps(fx);
    fx.session({ pid: 4242, sessionId: "sess-1", cwd: "/fakehome/work/app", startedAt: 1_700_000_123_456, version: "2.1.347" });
    d.terminal("t1", { pid: 4242 });
    assert.deepEqual(await resolve("t1", d), { ok: true, session: { pid: 4242, sessionId: "sess-1", cwd: "/fakehome/work/app", startedAt: 1_700_000_123_456, version: "2.1.347", home: fx.home } });
    assert.deepEqual(d.calls.hc, [["get", "t1", "--json"]]);
    assert.equal(d.calls.exec.length, 0, "a session file that is there needs no process search");
    assert.deepEqual(d.refused, []);
  } finally { fx.remove(); }
});

test("AC-SUB-2 resolve: no foreground process is no-pid", async () => {
  const { resolve } = await claude();
  const fx = fixture();
  try {
    const d = deps(fx);
    d.terminal("t-done", null);
    assert.deepEqual(await resolve("t-unknown", d), { ok: false, reason: "no-pid" });
    assert.deepEqual(await resolve("t-done", d), { ok: false, reason: "no-pid" });
  } finally { fx.remove(); }
});

test("AC-SUB-2 resolve: a pid with no session file, and no child with one, is no-session", async () => {
  const { resolve } = await claude();
  const fx = fixture();
  try {
    const d = deps(fx);
    d.script((command) => command === "/usr/bin/pgrep", { code: 1, stdout: "" });
    d.terminal("t1", { pid: 4242 });
    assert.deepEqual(await resolve("t1", d), { ok: false, reason: "no-session" });
  } finally { fx.remove(); }
});

test("AC-SUB-2 resolve: a session file that cannot be parsed is bad-session", async () => {
  const { resolve } = await claude();
  const fx = fixture();
  try {
    const d = deps(fx);
    fx.session({ pid: 4242, sessionId: "sess-1", raw: "{ not json" });
    d.terminal("t1", { pid: 4242 });
    assert.deepEqual(await resolve("t1", d), { ok: false, reason: "bad-session" });
  } finally { fx.remove(); }
});

test("R177 resolve: a session file that exists but cannot be read (over 1 MiB, the host refuses it) is bad-session, with no child search", async () => {
  const { resolve } = await claude();
  const fx = fixture();
  try {
    const d = deps(fx);
    d.script((command) => command === "/usr/bin/pgrep", { code: 0, stdout: "4243\n" });
    fx.session({ pid: 4242, sessionId: "sess-1", extra: { pad: "x".repeat(1_200_000) } });
    fx.session({ pid: 4243, sessionId: "sess-child" });
    d.terminal("t1", { pid: 4242 });
    assert.deepEqual(await resolve("t1", d), { ok: false, reason: "bad-session" });
    assert.equal(d.calls.exec.filter((e) => e.command === "/usr/bin/pgrep").length, 0, "an unreadable file is not an absent one");
  } finally { fx.remove(); }
});

test("R177 readSnapshot: a session file that cannot be read gives the BAD_FORMAT words; a missing one still takes the child fallback", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    d.script((command) => command === "/usr/bin/pgrep", { code: 0, stdout: "4243\n" });
    fx.session({ pid: 4242, sessionId: "sess-1", extra: { pad: "x".repeat(1_200_000) } });
    fx.session({ pid: 4243, sessionId: "sess-child" });
    d.terminal("t1", { pid: 4242 });
    assert.deepEqual(await readSnapshot(INPUT, d), { kind: "words", words: "This version of Claude Code writes a format I can't read", key: null });

    d.terminal("t2", { pid: 5000 });
    const wrapped = await readSnapshot({ target: { terminal: "t2", space: "s1" }, pane: pane({ terminal: "t2" }), remote: false }, d);
    assert.equal(wrapped.kind, "ok");
    assert.equal(wrapped.key, "t2|sess-child");
  } finally { fx.remove(); }
});

function children(d, tree) {
  d.script((command) => command === "/usr/bin/pgrep", (command, args) => {
    const kids = tree[args[1]] ?? [];
    return kids.length ? { code: 0, stdout: `${kids.join("\n")}\n` } : { code: 1, stdout: "" };
  });
}

test("R171 resolve: a wrapper (sh -c '...; claude; ...') is found through its child: pgrep -P, then the session file of the child", async () => {
  const { resolve } = await claude();
  const fx = fixture();
  try {
    const d = deps(fx);
    children(d, { 64384: [64385] });
    fx.session({ pid: 64385, sessionId: "sess-wrapped", startedAt: 1_700_000_000_000 });
    d.terminal("t1", { pid: 64384 });
    const r = await resolve("t1", d);
    assert.equal(r.ok, true);
    assert.equal(r.session.pid, 64385);
    assert.equal(r.session.sessionId, "sess-wrapped");
    const pg = d.calls.exec.filter((e) => e.command === "/usr/bin/pgrep");
    assert.ok(pg.length >= 1, "pgrep was asked");
    assert.deepEqual(pg[0].args, ["-P", "64384"]);
    for (const e of pg) assert.match(e.args.join(" "), /^-P \d+$/, "every pgrep call has the argv shape -P <pid>");
  } finally { fx.remove(); }
});

test("R171 resolve: it looks two levels down, takes the first child that has a session file, and stops at the third level", async () => {
  const { resolve } = await claude();
  const fx = fixture();
  try {
    const d = deps(fx);
    children(d, { 100: [101, 102], 101: [103] });
    fx.session({ pid: 103, sessionId: "sess-grandchild" });
    d.terminal("t1", { pid: 100 });
    const two = await resolve("t1", d);
    assert.equal(two.ok, true);
    assert.equal(two.session.pid, 103);

    const e = deps(fx);
    children(e, { 100: [101, 102] });
    fx.session({ pid: 102, sessionId: "sess-second-child" });
    e.terminal("t1", { pid: 100 });
    assert.equal((await resolve("t1", e)).session.pid, 102);

    const f = deps(fx);
    children(f, { 200: [201], 201: [202], 202: [203] });
    fx.session({ pid: 203, sessionId: "sess-too-deep" });
    f.terminal("t1", { pid: 200 });
    assert.deepEqual(await resolve("t1", f), { ok: false, reason: "no-session" });
  } finally { fx.remove(); }
});

test("R171 resolve: the process of the pane wins when it has its own session file; no search is made", async () => {
  const { resolve } = await claude();
  const fx = fixture();
  try {
    const d = deps(fx);
    children(d, { 300: [301] });
    fx.session({ pid: 300, sessionId: "sess-own" });
    fx.session({ pid: 301, sessionId: "sess-child" });
    d.terminal("t1", { pid: 300 });
    assert.equal((await resolve("t1", d)).session.sessionId, "sess-own");
    assert.equal(d.calls.exec.length, 0);
  } finally { fx.remove(); }
});

test("AC-SUB-2 list: the subagents of the session, with one exec and a 5000 ms timeout; a failure is not ok", async () => {
  const c = await claude();
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
    fx.subagent(sess, "aaa");
    const session = { pid: 4242, sessionId: "sess-1", cwd: sess.cwd, startedAt: sess.startedAt, version: "2.1.999", home: fx.home };
    const r = await c.list(session, d);
    assert.equal(r.ok, true);
    assert.equal(r.dir, sess.dir);
    assert.deepEqual(r.items.map((i) => i.id), ["aaa"]);
    assert.equal(d.calls.exec.length, 1);
    assert.equal(d.calls.exec[0].options.timeout, 5000);

    const bad = deps(fx);
    bad.script((command, args) => command === "/bin/sh" && args[1] === c.LIST_SCRIPT, { code: 0, stdout: "D\t/x\n" });
    assert.deepEqual(await c.list(session, bad), { ok: false });
    const code = deps(fx);
    code.script((command, args) => command === "/bin/sh" && args[1] === c.LIST_SCRIPT, { code: 1, stdout: "Z\t0\n" });
    assert.deepEqual(await c.list(session, code), { ok: false });
    const rejected = deps(fx);
    rejected.script((command, args) => command === "/bin/sh" && args[1] === c.LIST_SCRIPT, new Error("`herdr.exec`: cannot run /bin/sh"));
    assert.deepEqual(await c.list(session, rejected), { ok: false });
  } finally { fx.remove(); }
});

// ---- S1: pid only, never the folder ----

test("S1 two agents in one folder: each pane reads its own session by pid, and the key names the terminal and the session", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    const a = fx.session({ pid: 100, sessionId: "sess-a", cwd: "/fakehome/work/app" });
    const b = fx.session({ pid: 200, sessionId: "sess-b", cwd: "/fakehome/work/app" });
    fx.subagent(a, "aaa1", { meta: { description: "Invented of A one" } });
    fx.subagent(a, "aaa2", { meta: { description: "Invented of A two" } });
    fx.subagent(b, "bbb1", { meta: { description: "Invented of B one" } });
    d.terminal("t1", { pid: 100 });
    d.terminal("t2", { pid: 200 });
    const one = await readSnapshot({ target: { terminal: "t1", space: "s1" }, pane: pane({ terminal: "t1" }), remote: false }, d);
    const two = await readSnapshot({ target: { terminal: "t2", space: "s1" }, pane: pane({ terminal: "t2" }), remote: false }, d);
    assert.equal(one.key, "t1|sess-a");
    assert.equal(two.key, "t2|sess-b");
    assert.deepEqual(one.rows.map((r) => r.id).sort(), ["aaa1", "aaa2"]);
    assert.deepEqual(two.rows.map((r) => r.id), ["bbb1"]);
  } finally { fx.remove(); }
});

test("S1 the folder never chooses the session: a session with no subagents shows none, even when another session of the same folder has some", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    fx.session({ pid: 100, sessionId: "sess-empty", cwd: "/fakehome/work/app" });
    const other = fx.session({ pid: 200, sessionId: "sess-busy", cwd: "/fakehome/work/app" });
    fx.subagent(other, "xxx1");
    fx.subagent(other, "xxx2");
    d.terminal("t1", { pid: 100 });
    const snap = await readSnapshot({ target: TARGET, pane: pane(), remote: false }, d);
    assert.equal(snap.kind, "ok");
    assert.deepEqual(snap.rows, []);
  } finally { fx.remove(); }
});

test("R170 the folder of the session is found by its id when the slug of the cwd is not where the files are", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1", cwd: "/fakehome/work/app", slug: "-fakehome-moved-elsewhere" });
    fx.subagent(sess, "aaa", { meta: { description: "Invented found by id" } });
    d.terminal("t1", { pid: 4242 });
    const snap = await readSnapshot(INPUT, d);
    assert.equal(snap.kind, "ok");
    assert.equal(snap.dir, sess.dir);
    assert.deepEqual(snap.rows.map((r) => r.id), ["aaa"]);
  } finally { fx.remove(); }
});

// ---- AC-SUB-2: /clear and --resume ----

test("AC-SUB-2 /clear: the same pid with a new session id gives a new key and the new list the next cycle", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    const a = fx.session({ pid: 4242, sessionId: "sess-a", startedAt: 1_700_000_000_000 });
    fx.subagent(a, "aaa", { meta: { description: "Invented before clear" } });
    d.terminal("t1", { pid: 4242 });
    const before = await readSnapshot(INPUT, d);
    assert.equal(before.key, "t1|sess-a");
    assert.deepEqual(before.rows.map((r) => r.id), ["aaa"]);
    const b = fx.session({ pid: 4242, sessionId: "sess-b", startedAt: 1_700_000_000_000 });
    fx.subagent(b, "bbb", { meta: { description: "Invented after clear" } });
    const after = await readSnapshot(INPUT, d);
    assert.equal(after.key, "t1|sess-b");
    assert.deepEqual(after.rows.map((r) => r.id), ["bbb"]);
  } finally { fx.remove(); }
});

test("AC-SUB-2 /clear then no subagents yet: the old list is gone and the new session says it has none", async () => {
  const { readSnapshot } = await sub();
  const fx = fixture();
  try {
    const d = deps(fx);
    const a = fx.session({ pid: 4242, sessionId: "sess-a" });
    fx.subagent(a, "aaa");
    d.terminal("t1", { pid: 4242 });
    assert.equal((await readSnapshot(INPUT, d)).rows.length, 1);
    fx.session({ pid: 4242, sessionId: "sess-b" });
    const after = await readSnapshot(INPUT, d);
    assert.equal(after.key, "t1|sess-b");
    assert.deepEqual(after.rows, []);
  } finally { fx.remove(); }
});

async function until(m, w, done, rounds = 20) {
  for (let i = 0; i < rounds; i++) {
    m.draw();
    if (done()) return true;
    await w.pass(1);
  }
  m.draw();
  return done();
}

test("AC-SUB-2 live: after /clear the module shows the new session's subagents and drops the selection and the steps of the old one", async () => {
  const fx = fixture();
  const d = deps(fx);
  const w = await stage({ fx, deps: d });
  try {
    const at = w.clock.now();
    const a = fx.session({ pid: 4242, sessionId: "sess-a", startedAt: at - 600000 });
    fx.subagent(a, "aaa", {
      meta: { description: "Invented first task" }, metaMs: at - 5000, logMs: at - 1000,
      lines: [assistant({ id: "m1", at: at - 2000, content: [toolUse("tu1", "Bash", { description: "Run the invented compare", command: "echo invented" })] })],
    });
    d.terminal("t1", { pid: 4242 });
    w.setPanes([pane()]);
    w.setFocus("t1");
    const m = await mountSubagents(w);
    assert.ok(await until(m, w, () => m.keys("sub-working").includes("aaa")), "the first session's subagent is listed");

    await m.press("sub-working", "aaa");
    await w.idle();
    assert.ok(await until(m, w, () => m.texts().some((s) => s.includes("Run the invented compare"))), "its steps show");

    const b = fx.session({ pid: 4242, sessionId: "sess-b", startedAt: at - 600000 });
    fx.subagent(b, "bbb", { meta: { description: "Invented second task" }, metaMs: at - 4000, logMs: at - 500 });
    assert.ok(await until(m, w, () => m.keys("sub-working").length === 1 && m.keys("sub-working")[0] === "bbb"), "the new session's subagent is listed, the old one is gone");
    const texts = m.texts();
    assert.ok(!texts.some((s) => s.includes("Run the invented compare")), "no step of the old session is drawn");
    assert.ok(!texts.some((s) => s.includes("Invented first task")), "nothing of the old session is drawn");
    // The header alone: Steps is folded, with nothing in it. "sub-copy" is in its body.
    assert.ok(texts.includes("Steps"), "the selection is dropped: the header names no subagent");
    assert.equal(m.byId("sub-copy"), null, "Steps is folded");
    await m.press("sub-working", "bbb");
    assert.ok(await until(m, w, () => m.byId("sub-copy") !== null), "a press opens Steps again");
  } finally { w.close(); fx.remove(); }
});
