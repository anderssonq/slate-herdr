// AC-AG-34 [critical: access] (agents spec section 6, plan AG.2, rulings R190, R193, R208, AG.7):
//   "Open transcript" of the main agent makes one call, `/usr/bin/open -t <home>/.claude/projects/<slug>/<sessionId>.jsonl`, with the path as
//   ONE argument. A path with "..", a control character, a bad session id or a place outside `<home>/.claude/projects` makes no call. A
//   nonzero exit or a refused call says "The transcript file is gone". Nothing else is opened and nothing is written.
// CONTRACT (plan AG.2):
//   mainFile(home, file) of lib/subagents-claude.js -> `file` or null; also `claude.mainFile`.
//   claude.list(session, deps) -> { ok: true, dir, items, main }; main = { file, bornMs, mtimeMs, size } or null, null for a path mainFile
//   refuses. The list script gives the path in the line `P<tab><path>` and its times and size in the `T` line of the same path.
//   openTranscript({ provider, dir, id, file }) of mods/sh-subagents/subagents-host.js: with `file` it opens that path.
//   In the module: `ag-summary` opens the main agent, its detail is `sub-detail-@main`, its button is `sub-open`; `view.snap` is the last
//   snapshot and holds `main` (R200).
// The host calls are the ones of tests/support/subagents-kit.js: /usr/bin/open is recorded, never run. Literal paths are /fakehome/...
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { fixture, deps, stage, mountSubagents, pane, assistant, toolUse, SIX } from "./support/subagents-kit.js";
import { mainPath, writeMain, human, aiTitle, reply, result, agentCall } from "./support/agents-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

const BASE = Date.now(); // the real clock: the staged clock starts here
const CWD = "/fakehome/work/app";
const GONE = "The transcript file is gone";
const MAIN = "@main";
const SUB = { a: "aaaaaaaaaaaaaaaa1", b: "bbbbbbbbbbbbbbbb1" };

// ---- the judge of the calls ----

// Faults of the calls of one run: every call must be a script of the reader or the one open that `expected` names, in that order.
export function openFaults(calls, expected, scripts) {
  const faults = [];
  const opens = [];
  for (const { command, args, options } of calls) {
    if (options?.on != null) faults.push("a call on another machine");
    if (command === "/bin/sh" && scripts.includes(args?.[1])) continue;
    if (command === "/usr/bin/open") opens.push(args);
    else faults.push(`program ${JSON.stringify(command)}`);
  }
  const want = expected.map((file) => ["-t", file]);
  if (JSON.stringify(opens) !== JSON.stringify(want)) faults.push(`opened ${JSON.stringify(opens)}, wanted ${JSON.stringify(want)}`);
  return faults;
}

test("control: the judge flags a second call, another file, an extra or a missing argument, another program and another machine", () => {
  const file = "/fakehome/.claude/projects/-x/s1.jsonl";
  const list = { command: "/bin/sh", args: ["-c", "LIST", "sh", "/fakehome/.claude", "-x", "s1"], options: {} };
  const open = (args, options = {}) => ({ command: "/usr/bin/open", args, options });
  const judge = (...calls) => openFaults(calls, [file], ["LIST", "READ"]);
  assert.deepEqual(judge(list, open(["-t", file])), []);
  assert.deepEqual(openFaults([list], [], ["LIST"]), []);
  for (const calls of [
    [], [open(["-t", file]), open(["-t", file])], [open([file])], [open(["-t", file, "x"])], [open(["-a", "TextEdit", file])], [open(`-t ${file}`)],
    [open(["-t", "/fakehome/.claude/projects/-x/s2.jsonl"])], [open(["-t", "/fakehome/.claude/projects/-x/s1/subagents/agent-a.jsonl"])],
    [open(["-t", file]), { command: "/bin/rm", args: [file], options: {} }], [open(["-t", file]), { command: "/bin/sh", args: ["-c", "echo"], options: {} }],
    [open(["-t", file], { on: "other-mac" })],
  ]) assert.notDeepEqual(judge(...calls), [], `not found: ${JSON.stringify(calls)}`);
});

// ---- mainFile ----

const HOME = "/fakehome";
const PROJECTS = `${HOME}/.claude/projects`;

test("AC-AG-34 mainFile gives back the path of a main transcript of this home, as it came", async () => {
  const { mainFile, claude } = await load("lib/subagents-claude.js");
  assert.equal(typeof mainFile, "function", "lib/subagents-claude.js exports mainFile");
  for (const file of [
    `${PROJECTS}/-fakehome-work-app/sess-aaaa-1111.jsonl`,
    `${PROJECTS}/-fakehome-work-app/11111111-2222-3333-4444-555555555555.jsonl`,
    `${PROJECTS}/x/a.jsonl`,
    `${PROJECTS}/x/${"a".repeat(64)}.jsonl`,
  ]) assert.equal(mainFile(HOME, file), file);
  assert.equal(claude.mainFile, mainFile, "the provider has it");
});

test("AC-AG-34 mainFile refuses a part .. or ., a control character, a bad session id, another depth, a place outside projects and a relative path", async () => {
  const { mainFile } = await load("lib/subagents-claude.js");
  assert.equal(typeof mainFile, "function", "lib/subagents-claude.js exports mainFile");
  const refused = {
    "a part ..": [`${PROJECTS}/../s1.jsonl`, `${PROJECTS}/-x/../s1.jsonl`, `${PROJECTS}/-x/../../s1.jsonl`, `${PROJECTS}/../projects/-x/s1.jsonl`, `${HOME}/../fakehome/.claude/projects/-x/s1.jsonl`, `${PROJECTS}/-x/...jsonl`],
    "a part .": [`${PROJECTS}/./s1.jsonl`, `${PROJECTS}/./-x/s1.jsonl`, `${PROJECTS}/-x/./s1.jsonl`],
    "a control character": ["\0", "\n", "\r", "\t", "\u0001", "\u001b", "\u001f", "\u007f"].flatMap((c) => [`${PROJECTS}/-x${c}y/s1.jsonl`, `${PROJECTS}/-x/s1${c}.jsonl`, `${PROJECTS}/-x/s1.jsonl${c}`]),
    "a bad session id": ["", " ", "a b", "a_b", "a.b", "é", "$(x)", "a;b", "a".repeat(65)].map((id) => `${PROJECTS}/-x/${id}.jsonl`),
    "another name": ["s1", "s1.json", "s1.jsonl.bak", "s1.jsonl/", "s1.JSONL", ".jsonl"].map((name) => `${PROJECTS}/-x/${name}`),
    "another depth": [`${PROJECTS}/s1.jsonl`, `${PROJECTS}//s1.jsonl`, `${PROJECTS}/-x//s1.jsonl`, `${PROJECTS}/-x/y/s1.jsonl`, `${PROJECTS}/-x/s1/subagents/agent-a1.jsonl`, PROJECTS, `${PROJECTS}/`],
    "outside projects": ["/etc/passwd", "/s1.jsonl", `${HOME}/s1.jsonl`, `${HOME}/.claude/s1.jsonl`, `${HOME}/.claude/sessions/-x/s1.jsonl`, `${HOME}/.claude/projectsx/-x/s1.jsonl`,
      `${HOME}2/.claude/projects/-x/s1.jsonl`, `/other/.claude/projects/-x/s1.jsonl`, `/other${PROJECTS}/-x/s1.jsonl`],
    "a relative path": ["-x/s1.jsonl", "s1.jsonl", `${PROJECTS}/-x/s1.jsonl`.slice(1), `~/.claude/projects/-x/s1.jsonl`, `-t ${PROJECTS}/-x/s1.jsonl`, ` ${PROJECTS}/-x/s1.jsonl`],
    "no text": ["", null, undefined, 7, {}, [`${PROJECTS}/-x/s1.jsonl`], true],
  };
  for (const [why, files] of Object.entries(refused)) for (const file of files) assert.equal(mainFile(HOME, file), null, `${why}: ${JSON.stringify(file)}`);
  for (const home of [null, undefined, 7, {}]) assert.equal(mainFile(home, `${PROJECTS}/-x/s1.jsonl`), null, `home ${JSON.stringify(home)}`);
  assert.equal(mainFile("fakehome", "fakehome/.claude/projects/-x/s1.jsonl"), null, "a relative home");
});

// ---- the list: a refused path never reaches the module ----

const session = (home) => ({ pid: 4101, sessionId: "sess-aaaa-1111", cwd: CWD, startedAt: BASE - 60000, version: "2.1.999", home });
const listAnswer = (file) => ({ code: 0, stdout: `P\t${file}\nT\t${file}\t1700000000.5\t1700000001.5\t321\nZ\t0\n` });
const isList = (LIST_SCRIPT) => (command, args) => command === "/bin/sh" && args[1] === LIST_SCRIPT;

test("AC-AG-34 list gives the main transcript of a good path, and null for a path that mainFile refuses", async () => {
  const { claude, LIST_SCRIPT } = await load("lib/subagents-claude.js");
  const fx = fixture();
  const good = join(fx.home, ".claude/projects/-fakehome-work-app/sess-aaaa-1111.jsonl");
  const listed = async (file) => {
    const d = deps(fx);
    d.script(isList(LIST_SCRIPT), listAnswer(file));
    return claude.list(session(fx.home), d);
  };
  const ok = await listed(good);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.deepEqual(ok.main, { file: good, bornMs: 1700000000500, mtimeMs: 1700000001500, size: 321 });
  for (const bad of ["/etc/passwd", join(fx.home, "sess-aaaa-1111.jsonl"), `${fx.home}/.claude/projects/../sess-aaaa-1111.jsonl`, `${fx.home}/.claude/projects/-x/a b.jsonl`, `${fx.home}/.claude/projects/-x/s1/subagents/agent-a1.jsonl`]) {
    const r = await listed(bad);
    assert.equal(r.ok, true, `the rest of the list still counts: ${bad}`);
    assert.equal(r.main, null, bad);
  }
  fx.remove();
});

// ---- openTranscript ----

test("AC-AG-34 openTranscript with the main file runs exactly /usr/bin/open -t <file>; with no file for the main agent it makes no call; a failed one says the file is gone", async () => {
  const fx = fixture();
  const d = deps(fx);
  const w = await stage({ fx, deps: d });
  try {
    const { openTranscript } = await load("mods/sh-subagents/subagents-host.js");
    const { claude, LIST_SCRIPT, READ_SCRIPT } = await load("lib/subagents-claude.js");
    const S = [LIST_SCRIPT, READ_SCRIPT];
    const file = `${fx.home}/.claude/projects/-fakehome-work-app/sess-aaaa-1111.jsonl`;
    const dir = `${fx.home}/.claude/projects/-fakehome-work-app/sess-aaaa-1111/subagents`;
    const before = fx.tree();
    // A session with no subagent has no folder: the main agent opens all the same.
    for (const at of [dir, null]) {
      d.calls.exec.length = 0;
      assert.deepEqual(await openTranscript({ provider: claude, dir: at, id: MAIN, file }), { ok: true });
      assert.deepEqual(openFaults(d.calls.exec, [file], S), []);
    }
    d.calls.exec.length = 0;
    for (const none of [null, undefined]) {
      assert.deepEqual(await openTranscript({ provider: claude, dir, id: MAIN, file: none }), { ok: false, reason: GONE });
    }
    assert.deepEqual(openFaults(d.calls.exec, [], S), [], "no call without a file");
    for (const bad of [{ code: 1, stdout: "", stderr: "The file does not exist." }, new Error("cannot run /usr/bin/open")]) {
      d.openResult = bad;
      d.calls.exec.length = 0;
      assert.deepEqual(await openTranscript({ provider: claude, dir, id: MAIN, file }), { ok: false, reason: GONE });
      assert.deepEqual(openFaults(d.calls.exec, [file], S), [], "a failed open is one call, with no second try elsewhere");
    }
    assert.deepEqual(fx.tree(), before);
    assert.deepEqual([d.refused, w.writes, w.sets, w.clipboard], [[], [], [], []]);
  } finally { w.close(); fx.remove(); }
});

// ---- the module ----

const tick = (w) => w.pass(Math.max(1, w.waiting.length), { advance: false });
async function until(w, m, done, rounds = 40) {
  for (let i = 0; i < rounds; i++) {
    m.draw();
    if (done()) return true;
    await w.idle();
    if (!done()) await tick(w);
  }
  m.draw();
  return done();
}

// Two sessions of one folder and a newer one that no pane has; each has a main transcript, A and B have a finished subagent.
async function open({ slugA } = {}) {
  const fx = fixture();
  const d = deps(fx);
  const make = (pid, sessionId, word, sub, slug) => {
    const s = fx.session({ pid, sessionId, cwd: CWD, startedAt: BASE - 600000, slug });
    writeMain(fx, s, [
      aiTitle({ text: `${word} title`, sessionId }),
      human({ text: `${word} message`, at: BASE - 500000 }),
      ...(sub ? [agentCall(`toolu_${sub}`, { description: `${word} task`, prompt: `${word} prompt`, at: BASE - 490000 }), result({ toolUseId: `toolu_${sub}`, at: BASE - 400000, output: "invented" })] : []),
      reply({ text: `${word} answer`, at: BASE - 390000, usage: [10, 0, 0, 5] }),
    ]);
    if (sub) fx.subagent(s, sub, { meta: { description: `${word} task`, finished: true }, lines: [assistant({ id: `m-${sub}`, at: BASE - 450000, content: [toolUse(`tu-${sub}`, "Bash", { command: "echo invented" })] })], metaMs: BASE - 400000, logMs: BASE - 400000 });
    return s;
  };
  const A = make(4101, "sess-aaaa-1111", "Alpha", SUB.a, slugA);
  const B = make(4102, "sess-bbbb-2222", "Beta", SUB.b);
  const D = make(4999, "sess-decoy-9999", "Decoy", null);
  d.terminal("t1", { pid: 4101, cwd: CWD });
  d.terminal("t2", { pid: 4102, cwd: CWD });
  const w = await stage({ fx, deps: d, modules: SIX, active: "subagents", start: BASE });
  w.setPanes([{ ...pane({ pane: "p1", terminal: "t1", cwd: CWD }), status: "idle" }, { ...pane({ pane: "p2", terminal: "t2", cwd: CWD }), status: "idle" }]);
  w.setFocus("t1", { cwd: fx.home });
  const { LIST_SCRIPT, READ_SCRIPT } = await load("lib/subagents-claude.js");
  return { fx, d, w, A, B, D, scripts: [LIST_SCRIPT, READ_SCRIPT], end: () => { w.close(); fx.remove(); } };
}
const shows = (m, text) => m.texts().some((t) => t.includes(text));
// The timeline of the main transcript is drawn: a turn row is there.
const timeline = (m, word) => () => m.keys("ag-timeline").some((key) => key.startsWith("t:")) && shows(m, `${word} title`);
async function openMain(w, m) {
  const summary = m.byId("ag-summary");
  assert.ok(summary, "the summary (ag-summary) is drawn");
  m.click(summary);
  await w.idle();
  m.draw();
  assert.ok(m.byId(`sub-detail-${MAIN}`), "a press on the summary opens the detail of the main agent");
}
const pressOpen = async (w, m) => { m.click(m.byId("sub-open")); await w.idle(); m.draw(); };

test("AC-AG-34 module: Open transcript of the main agent makes one call with the main transcript of the followed pane's session, and nothing is written", async () => {
  const { fx, d, w, A, scripts, end } = await open();
  try {
    const m = await mountSubagents(w);
    assert.ok(await until(w, m, timeline(m, "Alpha")), "the timeline of the main transcript is drawn (list ag-timeline)");
    const before = fx.tree();
    await openMain(w, m);
    assert.deepEqual(openFaults(d.calls.exec, [], scripts), [], "nothing is opened before the press");
    await pressOpen(w, m);
    assert.deepEqual(openFaults(d.calls.exec, [mainPath(A)], scripts), []);
    assert.ok(!shows(m, GONE));
    for (let i = 0; i < 3; i++) { await tick(w); m.draw(); }
    assert.deepEqual(openFaults(d.calls.exec, [mainPath(A)], scripts), [], "no later cycle opens it again");
    assert.deepEqual(fx.tree(), before, "no file was made, changed or removed");
    assert.deepEqual([d.refused, w.writes, w.runs, w.clipboard, w.errors], [[], [], [], [], []]);
  } finally { end(); }
});

test("AC-AG-34 module: a missing file (a nonzero exit, a refused call) says that the transcript file is gone, after one call", async () => {
  for (const bad of [{ code: 1, stdout: "", stderr: "The file does not exist." }, new Error("cannot run /usr/bin/open")]) {
    const { d, w, A, scripts, end } = await open();
    try {
      const m = await mountSubagents(w);
      assert.ok(await until(w, m, timeline(m, "Alpha")), "the timeline of the main transcript is drawn (list ag-timeline)");
      await openMain(w, m);
      d.openResult = bad;
      await pressOpen(w, m);
      assert.ok(shows(m, GONE), `the words show: ${JSON.stringify(m.texts())}`);
      assert.deepEqual(openFaults(d.calls.exec, [mainPath(A)], scripts), []);
      assert.deepEqual(w.errors, []);
    } finally { end(); }
  }
});

test("AC-AG-34 module: the file follows the focus and the agent that is open: pane B opens its own, a subagent opens its own, never the newest of the folder", async () => {
  const { d, w, A, B, scripts, end } = await open();
  try {
    const m = await mountSubagents(w);
    assert.ok(await until(w, m, timeline(m, "Alpha")), "the timeline of the main transcript is drawn (list ag-timeline)");
    await openMain(w, m);
    await pressOpen(w, m);
    w.setFocus("t2", { cwd: w.fx.home });
    assert.ok(await until(w, m, timeline(m, "Beta")), "the timeline of pane B is drawn");
    await openMain(w, m);
    await pressOpen(w, m);
    m.click(m.byId("sub-back"));
    m.draw();
    m.press("ag-timeline", `c:${SUB.b}`);
    await w.idle();
    m.draw();
    assert.ok(m.byId(`sub-detail-${SUB.b}`), "a press on a card opens its subagent");
    await pressOpen(w, m);
    assert.deepEqual(openFaults(d.calls.exec, [mainPath(A), mainPath(B), join(B.dir, `agent-${SUB.b}.jsonl`)], scripts), []);
    assert.deepEqual(w.errors, []);
  } finally { end(); }
});

test("AC-AG-34 module: a session whose project folder has another name opens the file that the list found by the session id", async () => {
  const { d, w, A, scripts, end } = await open({ slugA: "-another-folder" });
  try {
    const m = await mountSubagents(w);
    assert.ok(await until(w, m, timeline(m, "Alpha")), "the timeline of the main transcript is drawn (list ag-timeline)");
    await openMain(w, m);
    await pressOpen(w, m);
    assert.match(mainPath(A), /\/-another-folder\/sess-aaaa-1111\.jsonl$/);
    assert.deepEqual(openFaults(d.calls.exec, [mainPath(A)], scripts), []);
  } finally { end(); }
});

test("AC-AG-34 module: a bad path in the snapshot is never opened, also when it comes after the list was checked", async () => {
  const { d, w, A, scripts, end } = await open();
  try {
    const m = await mountSubagents(w);
    assert.ok(await until(w, m, timeline(m, "Alpha")), "the timeline of the main transcript is drawn (list ag-timeline)");
    await openMain(w, m);
    const good = m.view.snap;
    assert.equal(good.main.file, mainPath(A), "the snapshot names the main transcript");
    for (const file of ["/etc/passwd", `${w.fx.home}/.claude/projects/-x/../../../s1.jsonl`, `${w.fx.home}/.claude/projects/-x/s1\n.jsonl`, `${w.fx.home}/.claude/projects/-x/a b.jsonl`, `${w.fx.home}/secret.jsonl`]) {
      m.view.snap = { ...good, main: { ...good.main, file } };
      m.click(m.byId("sub-open"));
      await w.idle();
      const opened = d.calls.exec.filter((c) => c.command === "/usr/bin/open").map((c) => c.args);
      // An implementation may build the path again from the session: then it is the good one. The bad one is never there.
      assert.deepEqual(opened.filter((args) => JSON.stringify(args) !== JSON.stringify(["-t", mainPath(A)])), [], JSON.stringify(file));
    }
    m.view.snap = good;
    d.calls.exec.length = 0;
    await pressOpen(w, m);
    assert.deepEqual(openFaults(d.calls.exec, [mainPath(A)], scripts), [], "the good path still opens");
  } finally { end(); }
});
