// Live-cx tests of the Subagents module (mods/sh-subagents/main.js) on the real view, the real /bin/sh scripts and a fixture home.
// Criteria: AC-SUB-1 (live), 4, 5, 7, 10, 11, 13, 14 (live), 19, 21, plus R166 (quiet), R167 (words, minutes), R170, R171, R172.
// Every handler runs through during() (the kit does it); a cx kept after its call throws ("stale context").
//
// CONTRACT these tests rely on (plan SUB.1 (k)-(o), SUB.2):
//   lists          v_virtual_list ids "sub-working", "sub-finished" (Finished starts collapsed) and "sub-steps" (drawn only while Steps is open);
//                  a press is on_item_click(key, cx) of the list; the keys are read from the drawn list, never written here.
//   section header an element whose id is the section id ("working", "finished", "steps"); its text is the title: "Working · 2",
//                  "Finished · 1", "Steps" and "Steps · <description>" while a subagent is selected.
//   steps          buttons "sub-copy" (Copy result) and "sub-open" (Open transcript), "sub-result" (the result box, one Markdown TextView),
//                  "sub-result-all" (Show all / Show less). Header buttons come from lib/ui.js (id "full-width").
//   one shared key slate-herdr.sections.subagents, written once per press that changes it (ensureOpen / toggleCollapsed).
//   cx.notify()    asked once per cycle at most, and only when the drawn model changed (C4).
import { test as nodeTest } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { fixture, deps, stage, pane, mountSubagents, mountRail, assistant, toolUse, textBlock, handback } from "./support/subagents-kit.js";

const REAL = Date.now;
const SECTIONS = "slate-herdr.sections.subagents";
const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

let current = null;
const test = (name, fn) => nodeTest(name, async (t) => {
  current = null;
  await fn(t);
  if (current) assert.deepEqual(current.errors.map((e) => String(e?.message ?? e)), [], "no error thrown inside a cx task or a handler");
});

// ---- the world of a test ----

// Times are relative to `start` (real now when the test begins); the session began one hour before it.
function world() {
  const start = REAL();
  const fx = fixture();
  const d = deps(fx);
  const me = { start, fx, d, panes: [], sess: {}, subs: {} };
  me.agent = (terminal, { pid = 4242, sessionId = `sess-${terminal}`, cwd = "/fakehome/work/app", key = "claude", name = "Claude Code", agent = true, session = true, slug } = {}) => {
    me.panes.push(pane({ pane: `p-${terminal}`, terminal, cwd, key, name, agent }));
    d.terminal(terminal, { pid, cwd, name: key });
    if (session) me.sess[terminal] = fx.session({ pid, sessionId, cwd, startedAt: start - 3_600_000, version: "2.1.999", slug });
    return me.sess[terminal];
  };
  // state: working | finished | stopped | interrupted (S2); the times make the state, as they do in the real files.
  me.sub = (terminal, id, { state = "working", description = `Task ${id}`, type = "general-purpose", lines = [], meta = {}, ago = null } = {}) => {
    const at = { working: start - 5000, finished: start - 120_000, stopped: start - 120_000, interrupted: start - 3_700_000 }[state] - (ago ?? 0);
    const flags = { finished: { finished: true }, stopped: { stoppedByUser: true, finished: true } }[state] ?? {};
    const out = fx.subagent(me.sess[terminal], id, { meta: { agentType: type, description, ...flags, ...meta }, lines, metaMs: at, logMs: at });
    me.subs[id] = out;
    return out;
  };
  me.go = async (t, { focus = "T1", modules, active, hidden, visible = true } = {}) => {
    const w = await stage({ fx, deps: d, modules, active, hidden, visible, start: REAL() });
    t.after(() => { w.close(); fx.remove(); });
    w.setPanes(me.panes);
    if (focus) w.setFocus(focus);
    current = w;
    return w;
  };
  return me;
}

const hostCalls = (d) => d.calls.hc.length + d.calls.read.length + d.calls.exec.filter((e) => e.command !== "git").length;
const readsOf = (d) => d.calls.exec.filter((e) => e.command === "/bin/sh" && /\.jsonl$/.test(e.args?.[3] ?? ""));
const tick = async (w, ms = 2000) => { w.clock.advance(ms); await w.pass(w.waiting.length, { advance: false }); };
const sectionWrites = (w) => w.sets.filter(([key]) => key === SECTIONS);

async function open(w) {
  const m = await mountSubagents(w);
  m.draw();
  await w.idle();
  m.draw();
  return m;
}
const has = (m, text) => m.texts().some((s) => s === text);
const hasLike = (m, re) => m.texts().some((s) => re.test(s));
async function until(m, done, what) {
  assert.ok(await m.until(done, 3000), `never drawn: ${what}`);
}
// The key of the row of `list` that shows `text`.
function keyShowing(m, list, text) {
  const key = m.keys(list).find((k) => m.texts(m.row(list, k)).some((s) => s.includes(text)));
  assert.ok(key !== undefined, `a row of ${list} shows "${text}" (keys: ${m.keys(list).join(",")})`);
  return key;
}
const rowText = (m, list, key) => m.texts(m.row(list, key)).join(" | ");
// The result is one Markdown text (TextView), read line by line.
const markdownIn = (node) => (node && typeof node === "object" && "kids" in node ? [...(node.kind === "text-view" ? [node.arg.markdown] : []), ...node.kids.flatMap(markdownIn)] : []);
const resultLines = (m) => markdownIn(m.byId("sub-result")).flatMap((text) => text.split("\n"));
const hundred = (n, label = "result line") => Array.from({ length: n }, (_, i) => `${label} ${i + 1}`).join("\n");

const WORDS = {
  noAgent: "This pane has no agent",
  none: "No subagents in this session yet",
  mac: "Subagents reads this Mac only",
  noSession: "Can't find this agent's session",
  badFormat: "This version of Claude Code writes a format I can't read",
};
const SECTION_IDS = ["working", "finished", "steps"];

// ---- AC-SUB-4: each row of the table of section 5 draws its words and nothing else in the body ----

async function onlyWords(m, words) {
  await until(m, () => has(m, words), `"${words}"`);
  assert.equal(m.texts().filter((s) => s === words).length, 1, "the words are drawn once");
  assert.equal(m.list("sub-working"), null);
  assert.equal(m.list("sub-finished"), null);
  assert.equal(m.list("sub-steps"), null);
  for (const id of SECTION_IDS) assert.equal(m.byId(id), null, `no section header ${id}`);
  for (const other of Object.values(WORDS)) if (other !== words) assert.ok(!has(m, other), `"${other}" is not drawn`);
}

test("AC-SUB-4: no focused terminal says the pane has no agent", async (t) => {
  const me = world();
  me.agent("T1");
  const w = await me.go(t, { focus: null });
  await onlyWords(await open(w), WORDS.noAgent);
  assert.equal(hostCalls(me.d), 0, "nothing is read for a pane that is not there");
});

test("AC-SUB-4: a shell pane says the pane has no agent", async (t) => {
  const me = world();
  me.agent("T1", { key: "zsh", name: "zsh", agent: false, session: false });
  const w = await me.go(t);
  await onlyWords(await open(w), WORDS.noAgent);
  assert.equal(me.d.calls.hc.length, 0, "no hc call for a pane that runs no agent");
});

test("AC-SUB-4: an agent with no subagents says so", async (t) => {
  const me = world();
  me.agent("T1");
  const w = await me.go(t);
  await onlyWords(await open(w), WORDS.none);
});

test("AC-SUB-4: Codex says it is not supported yet and nothing is read", async (t) => {
  const me = world();
  me.agent("T1", { key: "codex", name: "Codex", session: false });
  const w = await me.go(t);
  await onlyWords(await open(w), "Codex is not supported yet");
  assert.equal(hostCalls(me.d), 0);
});

test("AC-SUB-4: a space on another machine says Subagents reads this Mac only and reads nothing", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "a1");
  const w = await me.go(t);
  w.remoteSpace("s1");
  await onlyWords(await open(w), WORDS.mac);
  await tick(w);
  assert.equal(hostCalls(me.d), 0);
});

test("AC-SUB-4: a Claude pane with no session file says it can't find the session, and a later file fixes it (R171)", async (t) => {
  const me = world();
  me.agent("T1", { session: false });
  const w = await me.go(t);
  const m = await open(w);
  await onlyWords(m, WORDS.noSession);
  me.sess.T1 = me.fx.session({ pid: 4242, sessionId: "sess-late", cwd: "/fakehome/work/app", startedAt: me.start - 3_600_000 });
  me.sub("T1", "a1", { description: "First subagent" });
  await tick(w);
  await until(m, () => m.list("sub-working") !== null, "the list once the session file exists");
  assert.ok(!has(m, WORDS.noSession), "no error state is kept");
});

test("AC-SUB-4: a session file that is not JSON says the format is unreadable", async (t) => {
  const me = world();
  me.agent("T1", { session: false });
  me.sess.T1 = me.fx.session({ pid: 4242, sessionId: "x", raw: "<<not json" });
  const w = await me.go(t);
  await onlyWords(await open(w), WORDS.badFormat);
});

test("R171: with no session file for the pid, the first child process that has one is used", async (t) => {
  const me = world();
  me.agent("T1", { pid: 4242, session: false });
  me.sess.T1 = me.fx.session({ pid: 4300, sessionId: "child-session", cwd: "/fakehome/work/app", startedAt: me.start - 3_600_000 });
  me.sub("T1", "a1", { description: "Found through the child" });
  me.d.script((command) => command === "/usr/bin/pgrep", (command, args) => (args.join(" ") === "-P 4242" ? { code: 0, stdout: "4300\n" } : { code: 1, stdout: "" }));
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => m.list("sub-working") !== null, "the subagent of the child's session");
  assert.ok(me.d.calls.exec.some((e) => e.command === "/usr/bin/pgrep" && e.args[0] === "-P"), "pgrep -P was asked");
  assert.ok(hasLike(m, /Found through the child/));
});

// ---- the list (AC-SUB-1 live, 5, 7) ----

test("the list: Working open with its rows, Finished collapsed, header with the version and the folder (C6, R167)", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1", { description: "Run the compare tests", lines: [assistant({ id: "m1", at: me.start - 9000, usage: [100, 200, 300, 50], content: [toolUse("tu1", "Bash", { description: "Run the compare tests", command: "npm test" })] })] });
  me.sub("T1", "w2", { description: "Read the manual" });
  me.sub("T1", "f1", { state: "finished", description: "Old chore" });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => m.list("sub-working") !== null, "the Working list");
  assert.ok(has(m, "Working · 2"), "the Working title counts its rows");
  assert.ok(has(m, "Finished · 1"), "the Finished title counts its rows");
  assert.equal(m.list("sub-finished"), null, "Finished starts collapsed");
  assert.ok(has(m, "Subagents"), "the header names the module");
  assert.ok(hasLike(m, /2\.1\.999/), "the Claude Code version is in the header");
  assert.ok(hasLike(m, /\bapp\b/), "the folder name is in the header");
  const first = rowText(m, "sub-working", keyShowing(m, "sub-working", "Run the compare tests"));
  assert.ok(first.includes("general-purpose") && first.includes("claude-test-model"), `type and model on the row: ${first}`);
  assert.ok(first.includes("350 tokens"), `tokens count input + cache writes + output once: ${first}`);
  assert.ok(first.includes("Bash: Run the compare tests"), `the last step on the row: ${first}`);
  assert.ok(!first.includes("npm test"), "the step shows the first of the STEP_KEYS only");
});

test("AC-SUB-1 (live): two Claude panes in one folder; moving the focus shows only the focused one's subagents, and a late answer of the first is dropped", async (t) => {
  const me = world();
  me.agent("T1", { pid: 4242, sessionId: "sess-a", cwd: "/fakehome/work/app" });
  me.agent("T2", { pid: 4343, sessionId: "sess-b", cwd: "/fakehome/work/app" });
  me.sub("T1", "a1", { description: "Alpha task" });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => hasLike(m, /Alpha task/), "pane A's subagent");
  me.sub("T2", "b1", { description: "Beta task" });
  me.sub("T1", "a2", { description: "Alpha late" });
  const hold = me.d.hold("exec", ([, args]) => args?.[5] === "sess-a");
  await tick(w);
  assert.equal(hold.hits.length, 1, "the answer of pane A's list is held back");
  w.setFocus("T2");
  m.draw();
  await tick(w);
  hold.release();
  await w.idle();
  await tick(w);
  const shown = [];
  for (let i = 0; i < 3; i++) { m.draw(); shown.push(m.texts().join("\n")); await tick(w); }
  await until(m, () => hasLike(m, /Beta task/), "pane B's subagent");
  for (const text of shown) assert.ok(!/Alpha/.test(text), "no subagent of pane A is drawn once the focus is on pane B");
  m.draw();
  assert.ok(!hasLike(m, /Alpha/), "the late answer changed nothing");
  assert.ok(has(m, "Working · 1"));
});

test("AC-SUB-5: focus on a mod pane or on the module keeps the last agent pane, and the pane closed says there is no agent", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "a1", { description: "Kept task" });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => hasLike(m, /Kept task/), "the list of the focused agent");
  w.setFocus(null, { cwd: null });
  m.draw();
  await tick(w);
  m.draw();
  assert.ok(hasLike(m, /Kept task/), "a focus with no terminal keeps the target");
  assert.ok(!has(m, WORDS.noAgent));
  w.setPanes([]);
  me.d.forget("T1");
  await tick(w);
  await until(m, () => has(m, WORDS.noAgent), "the words once the pane is gone");
  assert.equal(m.list("sub-working"), null);
});

test("R170: the subagents folder is found by session id when the slug folder is not the one of the cwd", async (t) => {
  const me = world();
  me.agent("T1", { slug: "-another-folder-entirely" });
  me.sub("T1", "a1", { description: "Found by session id" });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => hasLike(m, /Found by session id/), "the row found by session id");
});

test("AC-SUB-7: a press on a row opens Steps with it, follows it live, and a second press closes Steps (one shared write each)", async (t) => {
  const me = world();
  me.agent("T1");
  const sa = me.sub("T1", "a1", { description: "Alpha task", lines: [assistant({ id: "m1", at: me.start - 9000, usage: [1, 1, 1, 1], content: [toolUse("tu1", "Read", { file_path: "/fakehome/a.txt" })] })] });
  me.sub("T1", "a2", { description: "Beta task" });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => m.keys("sub-working").length === 2, "two Working rows");
  assert.equal(m.list("sub-steps"), null, "Steps is collapsed until a row is pressed");
  assert.ok(has(m, "Steps"));
  const alpha = keyShowing(m, "sub-working", "Alpha task");
  m.press("sub-working", alpha);
  await w.idle();
  m.draw();
  assert.equal(sectionWrites(w).length, 1, "one shared write opens Steps");
  assert.ok(has(m, "Steps · Alpha task"), "the title names the subagent");
  await until(m, () => m.list("sub-steps")?.keys.length === 1, "its one step, with no tick");
  assert.ok(m.texts(m.list("sub-steps")).some((s) => s.includes("Read")));
  // New bytes show without a press.
  w.fx.append(sa.logFile, assistant({ id: "m2", at: REAL(), usage: [1, 1, 1, 1], content: [toolUse("tu2", "Grep", { pattern: "needle" })] }));
  await tick(w);
  await until(m, () => m.list("sub-steps")?.keys.length === 2, "the new step");
  assert.equal(sectionWrites(w).length, 1, "following it writes nothing");
  // Another row: the selection moves, Steps stays open, nothing is written.
  m.press("sub-working", keyShowing(m, "sub-working", "Beta task"));
  await w.idle();
  m.draw();
  assert.ok(has(m, "Steps · Beta task"));
  assert.equal(sectionWrites(w).length, 1, "a press that changes no section state writes nothing (the same object is not stored)");
  // A second press on the selected row closes Steps.
  m.press("sub-working", keyShowing(m, "sub-working", "Beta task"));
  await w.idle();
  m.draw();
  assert.equal(m.list("sub-steps"), null, "Steps is closed");
  assert.ok(!hasLike(m, /^Steps · /));
  assert.equal(sectionWrites(w).length, 2);
});

// ---- Result, tokens, actions (AC-SUB-11, 13, 14) ----

const finishedWithResult = (me, message, id = "f1") => me.sub("T1", id, {
  state: "finished", description: "Write the summary",
  lines: [
    assistant({ id: "m1", at: me.start - 200_000, usage: [10, 20, 30, 40], content: [handback("tu-early", "an earlier handback")] }),
    assistant({ id: "m2", at: me.start - 150_000, usage: [10, 20, 30, 40], content: [handback("tu-last", message)] }),
  ],
});

async function openFinished(w, m, text) {
  m.click(m.byId("finished"));
  await w.idle();
  m.draw();
  await until(m, () => m.list("sub-finished") !== null, "the Finished list after opening it");
  m.press("sub-finished", keyShowing(m, "sub-finished", text));
  await w.idle();
  await until(m, () => m.list("sub-steps") !== null, "Steps");
}

test("AC-SUB-11: a Finished subagent shows its last handback, 12 lines at most before Show all, then every line and Show less", async (t) => {
  const me = world();
  me.agent("T1");
  finishedWithResult(me, hundred(40));
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => has(m, "Finished · 1"), "the Finished title");
  await openFinished(w, m, "Write the summary");
  const joined = () => resultLines(m).join("\n");
  assert.ok(/result line 12\b/.test(joined()), "line 12 is shown");
  assert.ok(!/result line 13\b/.test(joined()), "line 13 is not shown before Show all");
  assert.ok(!joined().includes("earlier handback"), "only the last handback");
  assert.ok(has(m, "Show all"));
  m.click(m.byId("sub-result-all"));
  await w.idle();
  m.draw();
  assert.ok(/result line 40\b/.test(joined()), "every line after Show all");
  assert.ok(has(m, "Show less"));
  m.click(m.byId("sub-result-all"));
  await w.idle();
  m.draw();
  assert.ok(!/result line 13\b/.test(joined()), "Show less cuts it again");
});

test("AC-SUB-11: with no handback the last text block is the result", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "f1", { state: "finished", description: "Plain ending", lines: [assistant({ id: "m1", at: me.start - 200_000, content: [textBlock("first words"), textBlock("the closing words")] })] });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => has(m, "Finished · 1"), "the Finished title");
  await openFinished(w, m, "Plain ending");
  assert.ok(resultLines(m).join("\n").includes("the closing words"));
});

test("AC-SUB-11: a Working subagent with an earlier handback shows no result", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1", { description: "Handed back once", lines: [assistant({ id: "m1", at: me.start - 9000, content: [handback("tu1", "a handback that is not the end")] })] });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => m.list("sub-working") !== null, "the Working list");
  m.press("sub-working", keyShowing(m, "sub-working", "Handed back once"));
  await w.idle();
  m.draw();
  assert.ok(!m.texts().join("\n").includes("a handback that is not the end"), "the handback is not drawn");
  assert.ok(has(m, "No result yet"));
});

test("AC-SUB-11 (C9): Stopped and Interrupted say why there is no result", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "s1", { state: "stopped", description: "Stopped one", lines: [assistant({ id: "m1", at: me.start - 200_000, content: [handback("tu1", "hidden words")] })] });
  me.sub("T1", "i1", { state: "interrupted", description: "Interrupted one" });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => has(m, "Finished · 2"), "both in the Finished section");
  await openFinished(w, m, "Stopped one");
  assert.ok(has(m, "No result: this subagent was stopped"));
  assert.ok(!m.texts().join("\n").includes("hidden words"));
  m.press("sub-finished", keyShowing(m, "sub-finished", "Interrupted one"));
  await w.idle();
  m.draw();
  assert.ok(has(m, "No result: this subagent was interrupted"));
  const rows = m.keys("sub-finished").map((k) => rowText(m, "sub-finished", k));
  assert.ok(rows.some((r) => r.includes("Stopped")), "each row says its word");
  assert.ok(rows.some((r) => r.includes("Interrupted")));
  assert.ok(rows.every((r) => /\d+ min ago|<1 min ago|h \d+ min ago/.test(r)), `Finished rows say how long ago: ${rows.join(" / ")}`);
});

test("AC-SUB-13: Copy result puts the whole 40-line result on the clipboard, not the cut one", async (t) => {
  const me = world();
  me.agent("T1");
  const message = hundred(40);
  finishedWithResult(me, message);
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => has(m, "Finished · 1"), "the Finished title");
  await openFinished(w, m, "Write the summary");
  m.click(m.byId("sub-copy"));
  await w.idle();
  assert.deepEqual(w.clipboard, [message]);
  assert.ok(w.toasts.some((n) => n.title === "Result copied" && n.level === "info" && !n.action), "a plain notice says it was copied");
});

test("AC-SUB-13: with no result the button is dimmed with the reason and the press does nothing", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "s1", { state: "stopped", description: "Stopped one" });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => has(m, "Finished · 1"), "the Finished title");
  await openFinished(w, m, "Stopped one");
  const button = m.byId("sub-copy");
  const tip = button.calls.find(([name]) => name === "tooltip")?.[1][0] ?? "";
  assert.ok(tip.includes("No result: this subagent was stopped"), `the tooltip gives the reason: ${tip}`);
  assert.ok(button.calls.some(([name, [v]]) => name === "opacity" && v < 1), "the button is dimmed");
  const toasts = w.toasts.length;
  m.click(button);
  await w.idle();
  assert.deepEqual(w.clipboard, []);
  assert.equal(w.toasts.length, toasts);
});

test("AC-SUB-14 (live): Open transcript runs /usr/bin/open -t with the transcript path, and a missing file says so", async (t) => {
  const me = world();
  me.agent("T1");
  const sa = me.sub("T1", "w1", { description: "Open me" });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => m.list("sub-working") !== null, "the Working list");
  m.press("sub-working", keyShowing(m, "sub-working", "Open me"));
  await w.idle();
  m.draw();
  m.click(m.byId("sub-open"));
  await w.idle();
  assert.deepEqual(me.d.calls.open, [["-t", sa.logFile]]);
  me.d.openResult = { code: 1, stdout: "", stderr: "The file does not exist." };
  m.click(m.byId("sub-open"));
  await w.idle();
  await until(m, () => has(m, "The transcript file is gone"), "the words for a missing transcript");
});

// ---- states in words, quiet, revive (S2, R166, R171) ----

test("R166: a Working subagent quiet for 10 minutes says so in words", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "q1", { description: "Quiet one", ago: 12 * 60_000 });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => m.list("sub-working") !== null, "the row");
  const row = rowText(m, "sub-working", keyShowing(m, "sub-working", "Quiet one"));
  assert.ok(row.includes("Working · quiet 12 min"), row);
});

test("R171: a finished meta whose transcript is newer by more than 2 s is Working", async (t) => {
  const me = world();
  me.agent("T1");
  const sa = me.sub("T1", "r1", { state: "finished", description: "Revived one" });
  const w = await me.go(t);
  w.fx.touch(sa.logFile, me.start - 5000);
  const m = await open(w);
  await until(m, () => m.list("sub-working") !== null, "the revived row in Working");
  assert.ok(m.texts(m.row("sub-working", m.keys("sub-working")[0])).some((s) => s.includes("Revived one")));
});

// ---- AC-SUB-10 and the render rule (C4) ----

test("AC-SUB-10: 2000 steps are one virtual list, and a cycle with no new bytes reads and renders nothing", async (t) => {
  const me = world();
  me.agent("T1");
  const lines = Array.from({ length: 2000 }, (_, i) => assistant({ id: `m${i}`, at: me.start - 100_000 + i, usage: [1, 1, 1, 1], content: [toolUse(`tu${i}`, "Bash", { command: `step ${i}` })] }));
  me.sub("T1", "w1", { description: "Long run", lines });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => m.list("sub-working") !== null, "the Working list");
  m.press("sub-working", keyShowing(m, "sub-working", "Long run"));
  await w.idle();
  await until(m, () => m.list("sub-steps")?.keys.length === 2000, "all 2000 steps");
  assert.equal(new Set(m.keys("sub-steps")).size, 2000, "every key is its own");
  await tick(w);
  const reads = readsOf(me.d).length, notified = w.counts.cxNotify, toasts = w.counts.toast;
  await tick(w);
  await tick(w);
  assert.equal(readsOf(me.d).length, reads, "no read of a transcript that did not grow");
  assert.equal(w.counts.cxNotify, notified, "no render was asked");
  assert.equal(w.counts.toast, toasts);
  await tick(w, 61_000);
  assert.equal(w.counts.cxNotify, notified + 1, "a minute change asks for exactly one render");
});

// ---- AC-SUB-19: reads nothing when it must not ----

test("AC-SUB-19: with the module hidden nothing is read over three ticks, and it reads once shown", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1");
  const w = await me.go(t, { hidden: true });
  const m = await open(w);
  for (let i = 0; i < 3; i++) await tick(w);
  m.draw();
  assert.equal(hostCalls(me.d), 0, "hidden panel");
  w.setLayout({ hidden: false, active: "files" });
  for (let i = 0; i < 3; i++) await tick(w);
  m.draw();
  assert.equal(hostCalls(me.d), 0, "another module is shown");
  w.setLayout({ hidden: false, active: "subagents" });
  await tick(w);
  await w.idle();
  assert.ok(hostCalls(me.d) > 0, "shown: it reads");
});

test("AC-SUB-19: with the window not visible, or checking, nothing is read", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1");
  const w = await me.go(t, { visible: false });
  const m = await open(w);
  for (let i = 0; i < 3; i++) await tick(w);
  assert.equal(hostCalls(me.d), 0, "window not visible");
  w.setVisible(true);
  w.checking = true;
  for (let i = 0; i < 3; i++) await tick(w);
  m.draw();
  assert.equal(hostCalls(me.d), 0, "checking");
  w.checking = false;
  await tick(w);
  await w.idle();
  assert.ok(hostCalls(me.d) > 0, "visible and not checking: it reads");
});

test("AC-SUB-19: the rhythm is the lib's: busy while a row is Working, idle when none is", async (t) => {
  const lib = await load("lib/subagents.js");
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1");
  me.sub("T1", "f1", { state: "finished" });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => m.list("sub-working") !== null, "the list");
  await w.idle();
  assert.equal(w.slept.at(-1), lib.MODULE_MS.busy);
  me.sub("T1", "w1", { state: "finished" });
  await tick(w);
  await tick(w);
  await w.idle();
  m.draw();
  assert.equal(w.slept.at(-1), lib.MODULE_MS.idle);
});

// ---- AC-SUB-21: words, no color, controls ----

test("AC-SUB-21: every control has a label or a tooltip, state is a shape plus a word, and no status color is used", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1", { description: "Working one" });
  me.sub("T1", "f1", { state: "finished", description: "Finished one", lines: [assistant({ id: "m1", at: me.start - 200_000, content: [handback("tu1", "done words")] })] });
  me.sub("T1", "s1", { state: "stopped", description: "Stopped one" });
  me.sub("T1", "i1", { state: "interrupted", description: "Interrupted one" });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => m.list("sub-working") !== null, "the list");
  await openFinished(w, m, "Finished one");
  m.draw();
  for (const node of w.k.walk(m.tree)) {
    if (!node.onClick && !node.calls.some(([n]) => n === "on_item_click")) continue;
    const words = w.k.texts(node).join("").trim();
    const tip = node.calls.some(([n, [v]]) => (n === "tooltip" || n === "accessibility_label") && typeof v === "string" && v.trim());
    assert.ok(words || tip, `a control with no label and no tooltip: ${node.nodeId ?? node.kind}`);
  }
  const shapes = (list, key) => w.k.walk(m.row(list, key)).filter((n) => n.kind === "svg").map((n) => String(n.arg));
  assert.ok(shapes("sub-working", keyShowing(m, "sub-working", "Working one")).some((p) => p.endsWith("working.svg")));
  const all = m.keys("sub-finished").map((k) => [rowText(m, "sub-finished", k), shapes("sub-finished", k)]);
  const shapeOf = (word) => all.find(([text]) => text.includes(word))?.[1] ?? [];
  assert.ok(shapeOf("Finished one").some((p) => p.endsWith("check.svg")), "Finished: check");
  assert.ok(shapeOf("Stopped one").some((p) => p.endsWith("close.svg")), "Stopped: close");
  assert.ok(shapeOf("Interrupted one").some((p) => p.endsWith("blocked.svg")), "Interrupted: blocked");
  for (const word of ["Working", "Finished", "Stopped", "Interrupted"]) assert.ok(m.texts().some((s) => s.includes(word)), `the word ${word} is drawn`);
  const inks = w.k.walk(m.tree).flatMap((n) => n.calls.filter(([name]) => ["text_color", "bg", "border_color"].includes(name)).map(([, [v]]) => v)).filter((v) => typeof v === "string");
  assert.ok(inks.every((v) => !/(^|[:_])(success|danger|error|warning|green|red|yellow|orange|blue|info|positive|negative)($|_)/i.test(v)), `a status color is used: ${[...new Set(inks)].join(", ")}`);
});

test("AC-SUB-21: the Full width button routes like the other modules, and the header says Restore width once full", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1");
  const w = await me.go(t);
  const m = await open(w);
  const tipOf = () => m.byId("full-width")?.calls.find(([n]) => n === "tooltip")?.[1][0];
  assert.equal(tipOf(), "Full width");
  m.click(m.byId("full-width"));
  assert.ok(w.runs.some(([name, args]) => name === "layout.hide" && args?.id === "work"), "the work area hides");
  const tree = w.state.layout;
  const work = tree.children.find((c) => c.id === "work");
  work.hidden = true;
  m.draw();
  assert.equal(tipOf(), "Restore width");
});

// ---- R177: what a bad or hidden cycle must not cost (m3, m4) and the number the title shows ----

const rewriteMeta = (sa, patch) => writeFileSync(sa.metaFile, JSON.stringify({ ...JSON.parse(readFileSync(sa.metaFile, "utf8")), ...patch }));
const fromStart = (d) => readsOf(d).filter((e) => e.args[4] === "0");

for (const [name, spoil, mend] of [
  ["hc get fails", (me) => me.d.forget("T1"), (me) => me.d.terminal("T1", { pid: 4242, cwd: "/fakehome/work/app", name: "claude" })],
  ["the session file is half written", (me) => writeFileSync(me.sess.T1.file, '{"sessionId": "sess-T1", "sta'),
    (me) => writeFileSync(me.sess.T1.file, JSON.stringify({ pid: 4242, sessionId: "sess-T1", cwd: "/fakehome/work/app", startedAt: me.start - 3_600_000, version: "2.1.999" }))],
]) {
  test(`R177 (m3): one cycle where ${name} for the same pane keeps the selection and Steps, and the transcript is not read again from byte 0`, async (t) => {
    const me = world();
    me.agent("T1");
    me.sub("T1", "a1", { description: "Alpha task", lines: [assistant({ id: "m1", at: me.start - 9000, usage: [1, 1, 1, 1], content: [toolUse("tu1", "Read", { file_path: "/fakehome/a.txt" })] })] });
    const w = await me.go(t);
    const m = await open(w);
    await until(m, () => m.list("sub-working") !== null, "the Working list");
    m.press("sub-working", keyShowing(m, "sub-working", "Alpha task"));
    await w.idle();
    await until(m, () => m.list("sub-steps")?.keys.length === 1, "its step");
    assert.equal(fromStart(me.d).length, 1, "read once from byte 0");
    const writes = sectionWrites(w).length;
    spoil(me);
    await tick(w);
    m.draw();
    mend(me);
    await tick(w);
    await w.idle();
    await until(m, () => m.list("sub-working") !== null, "the list again");
    assert.ok(has(m, "Steps · Alpha task"), "the selection is kept");
    assert.equal(m.list("sub-steps")?.keys.length, 1, "Steps is still open with its step");
    assert.equal(fromStart(me.d).length, 1, "the transcript was not read again from byte 0");
    assert.equal(sectionWrites(w).length, writes, "no shared write came out of a bad cycle");
  });
}

test("R177 (m4): a subagent that finishes while the module is hidden reads Finished at once when the module is shown again, with no sleep let through", async (t) => {
  const me = world();
  me.agent("T1");
  const sa = me.sub("T1", "w1", { description: "Quick one" });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => has(m, "Working · 1"), "the Working title");
  w.setLayout({ active: "files" });
  await tick(w);
  await tick(w);
  rewriteMeta(sa, { finished: true });
  const calls = hostCalls(me.d);
  await tick(w);
  assert.equal(hostCalls(me.d), calls, "hidden: nothing is read");
  w.setLayout({ active: "subagents" });
  await until(m, () => has(m, "Finished · 1"), "Finished after one pass, with no tick");
  assert.ok(!has(m, "Working · 1"));
});

test("R177: the Working title counts what the rail counts; a quiet row stays listed under Working and is not counted", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1", { description: "Fresh one" });
  me.sub("T1", "q1", { description: "Quiet one", ago: 12 * 60_000 });
  const w = await me.go(t, { active: "subagents" });
  const r = await mountRail(w);
  r.draw();
  const m = await open(w);
  await until(m, () => m.list("sub-working")?.keys.length === 2, "both rows are listed under Working");
  assert.ok(has(m, "Working · 1"), "the title counts one");
  await tick(w);
  assert.ok(await r.until(() => JSON.stringify(r.texts(r.byId("rail-subagents"))) === '["1"]', 3000), "the rail counts one");
});

// ---- Delivery 1b (R180, R181, AC-SUB-24): the SubagentStop hook's end records ----

const endRecord = (me, sessionId, id, at, type = "general-purpose") => {
  const dir = join(me.fx.home, ".local", "state", "slate-herdr", "subagents");
  mkdirSync(dir, { recursive: true });
  appendFileSync(join(dir, `${sessionId}.jsonl`), `${JSON.stringify({ v: 1, agent_id: id, agent_type: type, at })}\n`);
};

test("AC-SUB-24: the row moves from Working to Finished when only the end record appears", async (t) => {
  const me = world();
  me.agent("T1");
  me.sub("T1", "w1", { description: "Ended by the hook" });
  me.sub("T1", "w2", { description: "Still going" });
  const w = await me.go(t);
  const m = await open(w);
  await until(m, () => has(m, "Working · 2"), "two Working rows");
  endRecord(me, "sess-T1", "w1", me.start + 1000);
  await tick(w);
  await until(m, () => has(m, "Working · 1") && has(m, "Finished · 1"), "one Working and one Finished");
  assert.equal(m.keys("sub-working").length, 1);
  assert.ok(m.texts(m.row("sub-working", m.keys("sub-working")[0])).some((s) => s.includes("Still going")));
  endRecord(me, "sess-T1", "ghost", me.start + 2000);
  await tick(w);
  assert.ok(has(m, "Working · 1") && has(m, "Finished · 1"), "a record for an unknown id changes nothing");
});
