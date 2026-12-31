// AC-AG-3, 4, 36 (data) and the data of AC-AG-24, plan AG.2 (lib/subagents-claude.js), rulings R190, R191, R192, R206, R216, R218: the reader of the main
// transcript. The REAL scripts run through the kit's exec (/bin/sh, stat and jq on a temp fixture).
//   LIST_SCRIPT   also prints `P<tab><abs path>` and one T line for <project>/<sessionId>.jsonl
//   parseList     -> also main: { file, bornMs, mtimeMs, size } | null;  list -> also main (null when mainFile refuses the path)
//   READ_SCRIPT   for the main file: records h (human text) and t (title); for every file: m on an a record, p and q on a tool item
//   applyChunk    -> step.path, step.ask and detail.talk = { turns, title, model }, each only when a record has them
//   read          -> with `budget` it returns after that many windows that made progress
// What a turn is: agents-turns.test.js. Which paths mainFile accepts: critical-agents-open.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, statSync } from "node:fs";
import { fixture, deps, assistant, toolResult, toolUse, textBlock, jsonl, filler, stamp, MIB } from "./support/subagents-kit.js";
import { MARKS, mainPath, writeMain, human, noOrigin, peer, taskNote, metaLine, compact, queued, reply, result, agentCall, aiTitle } from "./support/agents-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const claude = () => load("lib/subagents-claude.js");

const T0 = 1_800_000_000_000;
const CWD = "/fakehome/work/app";
const bytes = (s) => Buffer.byteLength(s, "utf8");
const sizeOf = (file) => statSync(file).size;
const freeze = (v) => { if (v && typeof v === "object") { Object.freeze(v); for (const x of Object.values(v)) freeze(x); } return v; };
const ids = (detail) => detail.steps.map((s) => s.id);
const turns = (detail) => detail.talk?.turns ?? [];
const said = (detail) => turns(detail).map((t) => t.text);
const bash = (id, at = 0) => reply({ id: `m-${id}`, at, content: [toolUse(id, "Bash", { command: `echo ${id}` })] });

async function rig(fn, over = {}) {
  const c = await claude();
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1", cwd: CWD, ...over });
    const list = () => c.list({ home: fx.home, cwd: sess.cwd, sessionId: sess.sessionId, startedAt: sess.startedAt }, d);
    const read = (file, detail = c.emptyDetail(), more = {}) => c.read({ file, detail, size: sizeOf(file), alive: () => true, ...more }, d);
    const raw = async (file, offset = 0) => {
      const [command, args] = c.readArgs({ file, offset, window: c.WINDOW_BYTES });
      const r = await d.exec(command, args, { timeout: 20000 });
      assert.equal(r.code, 0, `the read script exits 0: ${r.stderr}`);
      return { stdout: r.stdout, chunk: c.parseChunk(r.stdout) };
    };
    // The [offset, window] of each read so far.
    const windows = () => d.calls.exec.filter((e) => e.args[1] === c.READ_SCRIPT).map((e) => [Number(e.args[4]), Number(e.args[5])]);
    return await fn({ c, fx, d, sess, list, read, raw, windows });
  } finally { fx.remove(); }
}

// ---- the list reports the main transcript ----

function assertMain(main, file) {
  const s = statSync(file);
  assert.equal(main?.file, file);
  assert.equal(main.size, s.size);
  assert.ok(Math.abs(main.mtimeMs - s.mtimeMs) <= 1, "the time of its last change");
  assert.ok(Math.abs(main.bornMs - s.birthtimeMs) <= 1, "its birth time");
}

test("R190 the list reports the main transcript with its times and size, beside the subagents of today", async () => {
  await rig(async ({ fx, d, sess, list }) => {
    const file = writeMain(fx, sess, [human({ at: T0 }), reply({ at: T0 + 1 })]);
    fx.subagent(sess, "abc", { lines: [assistant({ id: "m1", at: T0 })] });
    const r = await list();
    assert.equal(r.ok, true);
    assertMain(r.main, file);
    assert.equal(r.dir, sess.dir);
    assert.deepEqual(r.items.map((i) => i.id), ["abc"], "the main transcript is no subagent");
    assert.equal(d.calls.exec.length, 1, "one call gives both");
    assert.deepEqual(d.refused, []);
  });
});

test("AC-AG-28 (data) a session with no subagents folder still reports its main transcript", async () => {
  await rig(async ({ fx, sess, list }) => {
    const file = writeMain(fx, sess, [human()]);
    const r = await list();
    assert.equal(r.ok, true);
    assertMain(r.main, file);
    assert.deepEqual(r.items, []);
  });
});

test("R190 the main transcript in a project folder with another name is found by the session id, with and without subagents", async () => {
  await rig(async ({ fx, sess, list }) => {
    const other = fx.session({ pid: 4243, sessionId: "sess-2", cwd: CWD });
    writeMain(fx, other, [human()]);
    const file = writeMain(fx, sess, [human()]);
    assertMain((await list()).main, file);
    fx.subagent(sess, "abc");
    const r = await list();
    assertMain(r.main, file);
    assert.equal(r.dir, sess.dir);
  }, { slug: "-fakehome-moved" });
});

test("AC-AG-8 (data) no main transcript, another session's one, or a folder with its name: main is null and the subagents are listed", async () => {
  await rig(async ({ fx, sess, list }) => {
    fx.subagent(sess, "abc");
    const check = async (why) => {
      const r = await list();
      assert.equal(r.ok, true, why);
      assert.equal(r.main, null, why);
      assert.deepEqual(r.items.map((i) => i.id), ["abc"], why);
    };
    await check("no file");
    writeMain(fx, fx.session({ pid: 4243, sessionId: "sess-2", cwd: CWD }), [human()]);
    await check("only the file of another session of the same folder");
    mkdirSync(mainPath(sess));
    await check("a folder with that name");
  });
});

test("R190 parseList: main comes from the P line and its T line; a second P line is ignored; no T line gives null times", async () => {
  const { parseList } = await claude();
  const file = "/fakehome/.claude/projects/-fakehome-work-app/sess-1.jsonl";
  const text = (...l) => `${l.join("\n")}\n`;
  const time = `T\t${file}\t1700000000.5\t1700000010.25\t4096`;
  assert.deepEqual(parseList(text(`P\t${file}`, time, "Z\t0")).main, { file, bornMs: 1700000000500, mtimeMs: 1700000010250, size: 4096 });
  assert.deepEqual(parseList(text(`P\t${file}`, "P\t/fakehome/.claude/projects/x/other.jsonl", time, "Z\t0")).main, { file, bornMs: 1700000000500, mtimeMs: 1700000010250, size: 4096 });
  assert.deepEqual(parseList(text(`P\t${file}`, "Z\t0")).main, { file, bornMs: null, mtimeMs: null, size: null });
  for (const none of [text(time, "Z\t0"), text("Z\t0"), "", undefined, null]) assert.equal(parseList(none).main, null, String(none));
});

test("R193 list: a P line with a path outside ~/.claude/projects gives main null, and the rest of the answer stays", async () => {
  await rig(async ({ d, list }) => {
    d.script(() => true, { stdout: "P\t/fakehome/elsewhere/sess-1.jsonl\nT\t/fakehome/elsewhere/sess-1.jsonl\t1\t2\t3\nZ\t0\n" });
    const r = await list();
    assert.equal(r.ok, true);
    assert.equal(r.main, null);
  });
});

// ---- the records of the read script ----

test("R191 a human line of the main transcript is an h record: end, time, origin, text and image", async () => {
  const first = human({ text: "Invented question\nwith two lines", at: T0 });
  const lines = [first, noOrigin({ text: "Invented old text", at: T0 + 1 }), human({ text: "Invented picture", image: true, at: T0 + 2 }), human({ text: "", image: true, at: T0 + 3 })];
  await rig(async ({ fx, sess, raw }) => {
    const { chunk } = await raw(writeMain(fx, sess, lines));
    assert.equal(chunk.complete, true);
    assert.equal(chunk.consumed, bytes(jsonl(lines)));
    assert.deepEqual(chunk.records.map(({ e: _e, ...r }) => r), [
      { k: "h", t: stamp(T0), o: 1, x: "Invented question\nwith two lines", i: false },
      { k: "h", t: stamp(T0 + 1), o: 0, x: "Invented old text", i: false },
      { k: "h", t: stamp(T0 + 2), o: 1, x: "Invented picture", i: true },
      { k: "h", t: stamp(T0 + 3), o: 1, x: "", i: true },
    ]);
    assert.equal(chunk.records[0].e, bytes(first));
  });
});

test("R191 the text blocks of one human line are joined with a line break", async () => {
  const line = { type: "user", timestamp: stamp(T0), origin: { kind: "human" }, isMeta: false, message: { role: "user", content: [textBlock("Invented one"), textBlock("Invented two")] } };
  await rig(async ({ fx, sess, raw }) => {
    const { chunk } = await raw(writeMain(fx, sess, [line]));
    assert.deepEqual(chunk.records.map((r) => [r.k, r.x]), [["h", "Invented one\nInvented two"]]);
  });
});

test("G11, R191 peer, task notification, isMeta, compact summary, queue, thinking and tool output leave the script in no record", async () => {
  const lines = [
    human({ text: "Invented question", at: T0 }), peer(), taskNote(), metaLine(), compact(), queued(), queued({ operation: "remove" }),
    { type: "user", timestamp: stamp(T0), origin: { kind: "human" }, isMeta: true, message: { role: "user", content: MARKS.meta } },
    { type: "user", timestamp: stamp(T0), origin: { kind: "a-new-kind" }, message: { role: "user", content: MARKS.peer } },
    reply({ at: T0 + 1, thinking: MARKS.thinking, content: [toolUse("tu1", "Bash", { command: "echo a" })] }), result({ toolUseId: "tu1", at: T0 + 2 }),
  ];
  await rig(async ({ fx, sess, raw }) => {
    const { stdout, chunk } = await raw(writeMain(fx, sess, lines));
    assert.deepEqual(chunk.records.map((r) => r.k), ["h", "a", "u"]);
    assert.doesNotMatch(stdout, /MARK-AG-/);
  });
});

test("R191 a line with a tool result and a text is a result, never a human record", async () => {
  const both = { type: "user", timestamp: stamp(T0 + 1), origin: { kind: "human" }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu1", content: "invented" }, textBlock(MARKS.output)] } };
  await rig(async ({ fx, sess, raw }) => {
    const { stdout, chunk } = await raw(writeMain(fx, sess, [human({ text: "Invented question", at: T0 }), bash("tu1", T0), both]));
    assert.deepEqual(chunk.records.map((r) => r.k), ["h", "a", "u"]);
    assert.doesNotMatch(stdout, /MARK-AG-/);
  });
});

test("S8, R191 a subagent transcript with the same lines gives no human text and no title, and its detail has no turn", async () => {
  const lines = [human(), noOrigin(), human({ image: true }), aiTitle(), bash("tu1", T0)];
  await rig(async ({ c, fx, sess, raw }) => {
    const sub = await raw(fx.subagent(sess, "abc", { lines }).logFile);
    assert.deepEqual(sub.chunk.records.map((r) => r.k), ["a"]);
    assert.doesNotMatch(sub.stdout, /MARK-AG-/);
    const detail = c.applyChunk(c.emptyDetail(), sub.chunk);
    assert.deepEqual(turns(detail), []);
    assert.equal(detail.talk?.title ?? null, null);
    // Control: the same lines in the main transcript give them.
    const main = await raw(writeMain(fx, sess, lines));
    assert.deepEqual(main.chunk.records.map((r) => r.k), ["h", "h", "h", "t", "a"]);
  });
});

test("AC-AG-24 (data) the title is the last ai-title, also when it comes in a later read; it is cut at 200 characters", async () => {
  await rig(async ({ c, fx, sess, read, raw }) => {
    const file = writeMain(fx, sess, [human({ at: T0 }), aiTitle({ text: "Invented title one" }), aiTitle({ text: "Invented title two" })]);
    let detail = await read(file);
    assert.equal(detail.talk?.title, "Invented title two");
    fx.append(file, bash("tu1", T0 + 1));
    detail = await read(file, detail);
    assert.equal(detail.talk.title, "Invented title two", "a read with no title keeps it");
    fx.append(file, aiTitle({ text: "Invented title three" }));
    detail = await read(file, detail);
    assert.equal(detail.talk.title, "Invented title three");
    fx.append(file, aiTitle({ text: filler(5000) }));
    const { chunk } = await raw(file, detail.offset);
    assert.deepEqual(chunk.records.map((r) => [r.k, r.x]), [["t", filler(200)]]);
    assert.equal(c.applyChunk(detail, chunk).talk.title, filler(200));
  });
});

test("AC-AG-24 (data) with no ai-title line, or one with no text in it, there is no title", async () => {
  await rig(async ({ fx, sess, read }) => {
    const detail = await read(writeMain(fx, sess, [human({ text: "Invented question", at: T0 }), { type: "ai-title", aiTitle: 7, sessionId: "s0" }, { type: "ai-title", sessionId: "s0" }]));
    assert.deepEqual(said(detail), ["Invented question"]);
    assert.equal(detail.talk.title ?? null, null);
  });
});

test("R192 the model is the one of the last assistant line, for the main agent and for a subagent, 120 characters at most", async () => {
  const lines = [reply({ at: T0, model: "invented-model-1" }), reply({ at: T0 + 1, model: "invented-model-2" })];
  await rig(async ({ fx, sess, read, raw }) => {
    const main = writeMain(fx, sess, lines);
    for (const file of [main, fx.subagent(sess, "abc", { lines }).logFile]) assert.equal((await read(file)).talk?.model, "invented-model-2", file);
    const { chunk } = await raw(writeMain(fx, sess, [reply({ model: filler(500) })]));
    assert.equal(chunk.records[0].m, filler(120));
  });
});

test("R225 an API-error line has the model <synthetic>: the model stays the last real one, in the same read and in a later one", async () => {
  const synthetic = (at) => reply({ at, model: "<synthetic>", text: "Invented error" });
  await rig(async ({ fx, sess, read }) => {
    const lines = [reply({ at: T0, model: "invented-model-1" }), synthetic(T0 + 1)];
    const main = writeMain(fx, sess, lines);
    for (const file of [main, fx.subagent(sess, "abc", { lines }).logFile]) {
      let detail = await read(file);
      assert.equal(detail.talk?.model, "invented-model-1", file);
      assert.equal(detail.text, "Invented error", "the line itself is read");
      fx.append(file, synthetic(T0 + 2));
      detail = await read(file, detail);
      assert.equal(detail.talk.model, "invented-model-1", file);
      fx.append(file, reply({ at: T0 + 3, model: "invented-model-2" }));
      assert.equal((await read(file, detail)).talk.model, "invented-model-2", file);
    }
  });
});

test("R225 with only <synthetic> lines there is no model", async () => {
  await rig(async ({ fx, sess, read }) => {
    const detail = await read(writeMain(fx, sess, [human({ text: "Invented question", at: T0 }), reply({ at: T0 + 1, model: "<synthetic>" })]));
    assert.deepEqual(said(detail), ["Invented question"]);
    assert.equal(detail.talk.model ?? null, null);
  });
});

test("R218 an old launch with the tool name Task keeps its whole prompt as an Agent call does", async () => {
  const prompt = `Invented old prompt\n${filler(3000)}`;
  const lines = [reply({ at: T0, content: [toolUse("old", "Task", { description: "Invented old task", prompt })] })];
  await rig(async ({ fx, sess, read, raw }) => {
    const main = writeMain(fx, sess, lines);
    assert.equal((await raw(main)).chunk.records[0].c[0].q, prompt);
    for (const file of [main, fx.subagent(sess, "abc", { lines }).logFile]) {
      const [step] = (await read(file)).steps;
      assert.deepEqual([step.tool, step.text, step.ask], ["Task", "Invented old task", prompt], file);
    }
  });
});

test("R192 a step keeps the path of its file and the whole prompt of an Agent call; other steps have neither", async () => {
  const prompt = `Invented prompt\n${filler(3000)}`;
  const long = `/fakehome/${"d".repeat(900)}`;
  const lines = [
    reply({ at: T0, content: [
      toolUse("edit", "Edit", { file_path: "/fakehome/a.js", description: "Invented words" }), toolUse("note", "NotebookEdit", { notebook_path: "/fakehome/b.ipynb" }),
      toolUse("bash", "Bash", { command: "echo a", prompt: "Invented other prompt" }), toolUse("bad", "Read", { file_path: 5 }), toolUse("long", "Read", { file_path: long }),
    ] }),
    agentCall("agent", { description: "Invented task", prompt, at: T0 + 1 }),
    agentCall("huge", { prompt: filler(300000), at: T0 + 2 }),
    agentCall("wrong", { prompt: 5, at: T0 + 3 }),
  ];
  await rig(async ({ c, fx, sess, read }) => {
    const main = writeMain(fx, sess, lines);
    for (const file of [main, fx.subagent(sess, "abc", { lines }).logFile]) {
      const step = Object.fromEntries((await read(file)).steps.map((s) => [s.id, s]));
      assert.equal(step.edit.path, "/fakehome/a.js");
      assert.equal(step.edit.text, "Invented words", "the text of the step is chosen as today");
      assert.equal(step.note.path, "/fakehome/b.ipynb");
      assert.equal(step.long.path, long.slice(0, 640));
      assert.equal(step.agent.ask, prompt);
      assert.equal(step.agent.text, "Invented task");
      assert.equal(step.huge.ask, filler(300000).slice(0, c.RESULT_MAX));
      for (const id of ["edit", "note", "bash", "bad", "long", "wrong"]) assert.ok(!("ask" in step[id]), `${id} has no ask`);
      for (const id of ["bash", "bad", "agent", "huge", "wrong"]) assert.ok(!("path" in step[id]), `${id} has no path`);
    }
  });
});

test("R202 (data) the time of the session starts at the human line, not at the first answer", async () => {
  await rig(async ({ fx, sess, read }) => {
    const detail = await read(writeMain(fx, sess, [aiTitle(), human({ at: T0 }), bash("tu1", T0 + 60_000), result({ toolUseId: "tu1", at: T0 + 90_000 })]));
    assert.deepEqual([detail.firstMs, detail.lastMs], [T0, T0 + 90_000]);
  });
});

// ---- usage ----

test("AC-AG-36 usage on several lines of one message counts once, for the main agent and a subagent, also across two reads", async () => {
  const usage = [10, 20, 30, 40];
  const lines = [
    human({ at: T0 }), reply({ id: "m1", at: T0, usage, text: "Invented words" }), ...["a", "b", "c"].map((x) => reply({ id: "m1", at: T0, usage, content: [toolUse(`tu-${x}`, "Bash", { command: `echo ${x}` })] })),
  ];
  const { tokensOf } = await load("mods/sh-subagents/subagents-model.js");
  await rig(async ({ fx, sess, read }) => {
    const main = writeMain(fx, sess, lines);
    for (const file of [main, fx.subagent(sess, "abc", { lines }).logFile]) {
      let detail = await read(file);
      const once = tokensOf(detail);
      assert.deepEqual(detail.usage, { m1: usage });
      fx.append(file, reply({ id: "m1", at: T0 + 1, usage, content: [toolUse("tu-d", "Bash", { command: "echo d" })] }));
      detail = await read(file, detail);
      assert.deepEqual(detail.usage, { m1: usage });
      assert.deepEqual(tokensOf(detail), once);
      fx.append(file, reply({ id: "m2", at: T0 + 2, usage: [1, 2, 3, 4] }));
      assert.deepEqual((await read(file, detail)).usage, { m1: usage, m2: [1, 2, 3, 4] });
      if (file === main) assert.equal(turns(detail).length, 1);
    }
  });
});

// ---- windows ----

// `n` rounds of one human line, one step and its result, about 1 KiB each kind.
const rounds = (n) => Array.from({ length: n }, (_, i) => [
  human({ text: `Question ${i} ${filler(1000)}`, at: T0 + i * 10 }), reply({ id: `m${i}`, at: T0 + i * 10 + 1, usage: [1, 1, 1, 1], content: [toolUse(`tu${i}`, "Bash", { command: filler(1100 + (i % 7)) })] }),
  result({ toolUseId: `tu${i}`, at: T0 + i * 10 + 2 }),
]).flat();

function assertRounds(detail, n) {
  assert.equal(detail.failed, false);
  // The counts first: a difference in the lists below prints thousands of lines.
  assert.deepEqual([turns(detail).length, detail.steps.length], [n, n]);
  assert.deepEqual(said(detail).map((x) => x.split(" ")[1]), Array.from({ length: n }, (_, i) => String(i)), "every turn once, in order");
  assert.deepEqual(ids(detail), Array.from({ length: n }, (_, i) => `tu${i}`), "every step once, in order");
  assert.ok(detail.steps.every((s) => s.done), "every result found its step");
  assert.deepEqual(turns(detail).map((t) => t.at), Array.from({ length: n }, (_, i) => i), "each turn knows how many steps came before it");
  assert.equal(Object.keys(detail.usage).length, n);
}

test("AC-AG-3 a main transcript over 4 MiB: lines cut between windows are read once, and a second read takes only the new bytes", async () => {
  await rig(async ({ c, fx, d, sess, read, windows }) => {
    const n = 4000;
    const file = writeMain(fx, sess, rounds(n));
    const size = sizeOf(file);
    assert.ok(size > 2 * c.WINDOW_BYTES, "the file needs three windows");
    const detail = await read(file);
    assertRounds(detail, n);
    assert.equal(detail.offset, size);
    assert.ok(windows().length >= 3);
    assert.ok(windows()[1][0] < c.WINDOW_BYTES, "control: the first window ended inside a line");

    const before = windows().length;
    assert.equal((await read(file, detail)).offset, size);
    assert.equal(windows().length, before, "the same size costs no read");
    fx.append(file, human({ text: "Invented last question", at: T0 + 10_000_000 }));
    const next = await read(file, detail);
    assert.deepEqual(windows().slice(before), [[size, c.WINDOW_BYTES]]);
    assert.equal(turns(next).length, n + 1);
    assert.equal(said(next).at(-1), "Invented last question");
    assert.deepEqual(d.refused, []);
  });
});

test("AC-AG-3 a human line longer than one window is one turn, cut at RESULT_MAX, and what follows it is there", async () => {
  await rig(async ({ c, fx, sess, read }) => {
    const text = filler(c.WINDOW_BYTES + MIB);
    const file = writeMain(fx, sess, [bash("tu0", T0), human({ text, at: T0 + 1 }), bash("tu1", T0 + 2), human({ text: "Invented next", at: T0 + 3 })]);
    const detail = await read(file);
    assert.equal(detail.offset, sizeOf(file));
    assert.deepEqual(said(detail), [text.slice(0, c.RESULT_MAX), "Invented next"]);
    assert.deepEqual(turns(detail).map((t) => t.at), [1, 2]);
    assert.deepEqual(ids(detail), ["tu0", "tu1"]);
  });
});

test("AC-AG-3 a human line that is half written is no turn until its end comes", async () => {
  await rig(async ({ fx, sess, read }) => {
    const first = human({ text: "Invented first", at: T0 }), second = human({ text: "Invented second", at: T0 + 1 });
    const file = writeMain(fx, sess, [first, second.slice(0, 60)]);
    const half = await read(file);
    assert.deepEqual(said(half), ["Invented first"]);
    assert.equal(half.offset, bytes(first));
    fx.append(file, second.slice(60));
    assert.deepEqual(said(await read(file, half)), ["Invented first", "Invented second"]);
  });
});

test("AC-AG-3 a smaller main transcript starts again from nothing: no old turn, title, model or step stays", async () => {
  const { detailFor } = await load("mods/sh-subagents/subagents-model.js");
  await rig(async ({ fx, sess, read }) => {
    const file = writeMain(fx, sess, [aiTitle({ text: "Invented old title" }), human({ text: "Invented old question", at: T0 }), reply({ at: T0, model: "invented-old" }), bash("old", T0)]);
    const old = await read(file);
    assert.deepEqual([said(old), old.talk?.title],[["Invented old question"], "Invented old title"]);
    writeMain(fx, sess, [human({ text: "Invented new", at: T0 + 9 })]);
    const fresh = await read(file, detailFor(old, sizeOf(file)));
    assert.deepEqual(said(fresh), ["Invented new"]);
    assert.deepEqual([fresh.talk.title ?? null, fresh.talk.model ?? null, fresh.steps.length], [null, null, 0]);
    assert.equal(fresh.offset, sizeOf(file));
  });
});

test("AC-AG-4 a main transcript over 1 MiB is listed and read through exec only: readTextFile is never called for it", async () => {
  await rig(async ({ c, fx, d, sess }) => {
    const file = writeMain(fx, sess, rounds(600));
    assert.ok(sizeOf(file) > MIB);
    d.terminal("t1", { pid: sess.pid, cwd: CWD });
    const found = await c.resolve("t1", d);
    const { main } = await c.list(found.session, d);
    assert.equal(main?.file, file);
    assertRounds(await c.read({ file: main.file, detail: c.emptyDetail(), size: main.size, alive: () => true }, d), 600);
    assert.deepEqual(d.calls.read, [sess.file], "only the session file");
    assert.deepEqual(d.refused, []);
  });
});

// ---- the budget ----

test("R206 with a budget, read() stops after that many windows and goes on from there; the end is the same as without it", async () => {
  await rig(async ({ c, fx, sess, read, windows }) => {
    const file = writeMain(fx, sess, rounds(4000));
    const whole = await read(file);
    const all = windows().length;
    assert.ok(all >= 3);
    const calls = async (detail, budget) => { const from = windows().length; const next = await read(file, detail, { budget }); return [next, windows().length - from]; };
    const [one, first] = await calls(c.emptyDetail(), 1);
    assert.equal(first, 1);
    assert.ok(one.offset > 0 && one.offset < sizeOf(file));
    assert.equal(one.failed, false, "a stop by the budget is no failure");
    const [two, second] = await calls(one, 2);
    assert.equal(second, 2);
    const [end, rest] = await calls(two, 100);
    assert.equal(rest, all - 3);
    assert.deepEqual({ ...end, rev: 0 }, { ...whole, rev: 0 });
  });
});

test("R206 a window that finds no whole line does not use up the budget: a line longer than the window is passed with a budget of 1", async () => {
  await rig(async ({ c, fx, sess, read, windows }) => {
    const long = human({ text: filler(c.WINDOW_BYTES + MIB), at: T0 });
    const file = writeMain(fx, sess, [long, bash("tu1", T0 + 1)]);
    const detail = await read(file, c.emptyDetail(), { budget: 1 });
    assert.deepEqual(windows(), [[0, c.WINDOW_BYTES], [0, 2 * c.WINDOW_BYTES]]);
    assert.ok(detail.offset >= bytes(long));
    assert.equal(turns(detail).length, 1);
  });
});

// ---- applyChunk ----

const chunk = (records, consumed = 0) => ({ complete: true, consumed, lines: records.length, records });
const h = (x, at = T0) => ({ k: "h", e: 1, t: stamp(at), o: 1, x, i: false });

test("R192 rev moves when talk changes, and the same title again changes nothing", async () => {
  const { applyChunk, emptyDetail } = await claude();
  const titled = applyChunk(emptyDetail(), chunk([{ k: "t", e: 1, x: "Invented title" }]));
  assert.equal(titled.talk?.title, "Invented title");
  assert.equal(titled.rev, 1);
  assert.equal(applyChunk(titled, chunk([{ k: "t", e: 1, x: "Invented title" }])), titled);
  assert.equal(applyChunk(titled, chunk([h("Invented question")])).rev, 2);
});

test("R192 applyChunk never changes the detail it was given, its turns included", async () => {
  const { applyChunk, emptyDetail } = await claude();
  const one = freeze(applyChunk(emptyDetail(), chunk([h("Invented one"), { k: "t", e: 1, x: "Invented title" }], 10)));
  const kept = structuredClone(one);
  const two = applyChunk(one, chunk([{ k: "a", e: 1, t: stamp(T0 + 1), id: "m1", m: "invented-model", u: null, c: [] }, h("Invented two", T0 + 2)], 10));
  assert.deepEqual(one, kept);
  assert.deepEqual(said(two), ["Invented one", "Invented two"]);
  assert.equal(turns(two)[0].replies, 1);
});

test("R216 a turn is known by its time and text: the same bytes applied twice add none; the same time or the same text alone is another turn", async () => {
  await rig(async ({ c, fx, sess, raw }) => {
    const lines = [human({ text: "Invented one", at: T0 }), human({ text: "Invented two", at: T0 }), bash("tu1", T0 + 1), human({ text: "Invented one", at: T0 + 2 })];
    const { chunk: got } = await raw(writeMain(fx, sess, lines));
    const once = c.applyChunk(c.emptyDetail(), got);
    assert.deepEqual(said(once), ["Invented one", "Invented two", "Invented one"]);
    const twice = c.applyChunk(once, got);
    assert.deepEqual(turns(twice).map((t) => [t.text, t.at]), turns(once).map((t) => [t.text, t.at]));
    assert.deepEqual(ids(twice), ids(once));
  });
});

test("S9 a record with wrong types adds nothing for that record and never throws", async () => {
  const { applyChunk, emptyDetail } = await claude();
  const bad = [{ k: "h" }, { k: "h", x: 5, t: 5, o: "1", i: "yes" }, { k: "h", x: null, t: stamp(T0), o: 1 }, { k: "t" }, { k: "t", x: {} }, { k: "a", m: 5, c: [{ s: "tu1", n: "Agent", x: "x", p: 5, q: {} }] }];
  const detail = applyChunk(emptyDetail(), chunk([...bad, h("Invented question")], 10));
  assert.deepEqual(said(detail), ["Invented question"]);
  assert.deepEqual([detail.talk.title ?? null, detail.talk.model ?? null], [null, null]);
  assert.ok(!("path" in detail.steps[0]) && !("ask" in detail.steps[0]));
});

test("AC-AG-3 a failed read keeps the turns and the title it had, and an unread file has none", async () => {
  await rig(async ({ c, fx, sess, read }) => {
    const file = writeMain(fx, sess, [aiTitle({ text: "Invented title" }), human({ text: "Invented question", at: T0 })]);
    const detail = await read(file);
    const failed = await c.read({ file: `${file}.gone.jsonl`, detail, size: detail.offset + 5, alive: () => true }, { exec: async () => { throw new Error("invented"); } });
    assert.equal(failed.failed, true);
    assert.deepEqual([said(failed), failed.talk?.title],[["Invented question"], "Invented title"]);
    assert.deepEqual(turns(c.emptyDetail()), []);
  });
});

test("S8 the list and the read of the main transcript only read: the files are the same after", async () => {
  await rig(async ({ fx, sess, list, read }) => {
    const file = writeMain(fx, sess, [human({ text: "Invented question", at: T0 }), toolResult({ toolUseId: "x", at: T0 })]);
    const before = fx.tree();
    const { main } = await list();
    assert.equal(main?.file, file);
    assert.deepEqual(said(await read(main.file)), ["Invented question"]);
    assert.deepEqual(fx.tree(), before);
  });
});
