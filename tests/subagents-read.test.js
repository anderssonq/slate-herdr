// AC-SUB-8, spec S3/S6, plan SUB.1 (f) and SUB.2 (READ_SCRIPT, "Read output", parseChunk, applyChunk, read): the REAL read script runs
// through the kit's exec (/bin/sh and /usr/bin/jq on a temp fixture), so the shell, jq and the 8 MiB cut are real.
//   readArgs({ file, offset, window }) -> ["/bin/sh", ["-c", READ_SCRIPT, "sh", file, String(offset), String(window)]], null for a bad number
//   parseChunk(stdout)  -> { complete, consumed, lines, records }   complete only with the z record; then consumed = z.e (bytes)
//   applyChunk(detail, chunk) -> a new detail (the same object when the chunk is not complete or nothing changed)
//   emptyDetail()       -> { offset: 0, rev: 0, steps: [], usage: {}, handback: null, text: null, firstMs: null, lastMs: null, failed: false }
//   read({ file, detail, size, alive }, deps) -> the new detail; windows until offset >= size, no progress, or alive() is false
// Output records (a = assistant line, u = user line with a tool result, z = last): see the plan. No tool output is ever in a record.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, statSync } from "node:fs";
import { fixture, deps, assistant, toolResult, userText, toolUse, textBlock, handback, blob, jsonl, filler } from "./support/subagents-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const claude = () => load("lib/subagents-claude.js");

const C = (...codes) => String.fromCodePoint(...codes);
const T0 = 1_800_000_000_000;
const bytes = (s) => Buffer.byteLength(s, "utf8");
const freeze = (v) => { if (v && typeof v === "object") { Object.freeze(v); for (const x of Object.values(v)) freeze(x); } return v; };

// A fixture session with one subagent whose transcript is `lines`; fn gets the pieces and the fixture is removed afterwards.
async function rig(lines, fn) {
  const c = await claude();
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1" });
    const sa = fx.subagent(sess, "abc", { lines });
    return await fn({ c, fx, d, sess, file: sa.logFile, sa });
  } finally { fx.remove(); }
}

async function runChunk({ c, d, file }, offset = 0, window = c.WINDOW_BYTES) {
  const args = c.readArgs({ file, offset, window });
  const r = await d.exec(args[0], args[1], { timeout: 20000 });
  assert.equal(r.code, 0, `the read script exits 0: ${r.stderr}`);
  return { stdout: r.stdout, chunk: c.parseChunk(r.stdout) };
}

const bash = (id, command, description) => toolUse(id, "Bash", description === undefined ? { command } : { command, description });
const ids = (detail) => detail.steps.map((s) => s.id);

// ---- the constants and the pure shapes ----

test("AC-SUB-8 the constants of the adapter", async () => {
  const c = await claude();
  assert.equal(c.WINDOW_BYTES, 4194304);
  assert.equal(c.WINDOW_MAX, 67108864);
  assert.equal(c.RESULT_MAX, 65536);
  assert.equal(c.META_MAX, 65536);
  assert.deepEqual(c.STEP_KEYS, ["description", "file_path", "pattern", "command", "query", "prompt"]);
  assert.equal(typeof c.READ_SCRIPT, "string");
  assert.ok(c.READ_SCRIPT.length > 0);
});

test("AC-SUB-8 emptyDetail has the shape of the plan, and each call gives a new object", async () => {
  const { emptyDetail } = await claude();
  assert.deepEqual(emptyDetail(), { offset: 0, rev: 0, steps: [], usage: {}, handback: null, text: null, firstMs: null, lastMs: null, failed: false });
  assert.notEqual(emptyDetail(), emptyDetail());
  assert.notEqual(emptyDetail().steps, emptyDetail().steps);
});

test("AC-SUB-8 readArgs: /bin/sh, the constant script, and the file, the offset and the window as text arguments; a bad number gives null", async () => {
  const { readArgs, READ_SCRIPT } = await claude();
  assert.deepEqual(readArgs({ file: "/fakehome/x/agent-a.jsonl", offset: 0, window: 4194304 }), ["/bin/sh", ["-c", READ_SCRIPT, "sh", "/fakehome/x/agent-a.jsonl", "0", "4194304"]]);
  assert.deepEqual(readArgs({ file: "/f", offset: 12, window: 5 })[1].slice(4), ["12", "5"]);
  for (const bad of [{ offset: -1, window: 5 }, { offset: 1.5, window: 5 }, { offset: "1", window: 5 }, { offset: NaN, window: 5 }, { offset: 0, window: -1 }, { offset: 0, window: 2.5 }, { offset: 0, window: undefined }, { offset: undefined, window: 5 }]) {
    assert.equal(readArgs({ file: "/f", ...bad }), null, JSON.stringify(bad));
  }
  assert.ok(!READ_SCRIPT.includes("/fakehome/x"), "values reach the script only as arguments");
});

test("AC-SUB-8 parseChunk: complete only with the z record, and then consumed is z.e; lines that are not JSON are skipped", async () => {
  const { parseChunk } = await claude();
  const a = JSON.stringify({ k: "a", e: 50, t: "2027-01-01T00:00:00.000Z", id: "m1", u: null, c: [{ s: "tu1", n: "Bash", x: "echo" }] });
  const u = JSON.stringify({ k: "u", e: 90, t: "2027-01-01T00:00:01.000Z", r: [{ id: "tu1", err: false }] });
  const z = JSON.stringify({ k: "z", e: 90, n: 2 });
  const whole = parseChunk(`${a}\n${u}\n${z}\n`);
  assert.equal(whole.complete, true);
  assert.equal(whole.consumed, 90);
  assert.equal(whole.lines, 2);
  assert.deepEqual(whole.records.map((r) => r.k), ["a", "u"]);
  const noisy = parseChunk(`garbage here\n${a}\n\n{not json}\n${z}\n`);
  assert.equal(noisy.complete, true);
  assert.deepEqual(noisy.records.map((r) => r.k), ["a"]);
  const cut = parseChunk(`${a}\n${u}\n`);
  assert.equal(cut.complete, false);
  assert.equal(parseChunk("").complete, false);
  assert.equal(parseChunk(undefined).complete, false);
  assert.equal(parseChunk(null).complete, false);
  assert.equal(parseChunk(`${a}\n{"k":"z","e":9`).complete, false);
});

// ---- the real script ----

test("AC-SUB-8 an empty transcript gives a complete chunk that consumes nothing and changes nothing", async () => {
  await rig([], async (r) => {
    const { chunk } = await runChunk(r);
    assert.equal(chunk.complete, true);
    assert.equal(chunk.consumed, 0);
    assert.deepEqual(chunk.records, []);
    const detail = r.c.emptyDetail();
    assert.equal(r.c.applyChunk(detail, chunk), detail);
  });
});

test("AC-SUB-8 api-request-blob lines repeat tool calls already in assistant lines: each tool call is one step", async () => {
  const calls = [{ id: "tu1", name: "Bash", input: { command: "echo one" } }, { id: "tu2", name: "Read", input: { file_path: "/fakehome/a.txt" } }];
  const lines = [
    blob({ calls }),
    assistant({ id: "m1", at: T0, usage: [1, 2, 3, 4], content: [bash("tu1", "echo one", "Run one")] }),
    blob({ calls }),
    assistant({ id: "m1", at: T0 + 1, usage: [1, 2, 3, 4], content: [toolUse("tu2", "Read", { file_path: "/fakehome/a.txt" })] }),
    blob({ calls, hash: "1".repeat(16) }),
    toolResult({ toolUseId: "tu1", at: T0 + 2 }),
    toolResult({ toolUseId: "tu2", at: T0 + 3 }),
    blob({ calls }),
  ];
  await rig(lines, async (r) => {
    const { stdout, chunk } = await runChunk(r);
    assert.equal(chunk.complete, true);
    assert.equal(chunk.consumed, bytes(jsonl(lines)));
    assert.ok(chunk.records.every((x) => x.k === "a" || x.k === "u"), "only assistant and user records");
    assert.ok(!stdout.includes("0".repeat(16)), "no blob hash in the output");
    const detail = r.c.applyChunk(r.c.emptyDetail(), chunk);
    assert.deepEqual(ids(detail), ["tu1", "tu2"]);
    assert.deepEqual(detail.steps.map((s) => [s.tool, s.text, s.done, s.failed]), [["Bash", "Run one", true, false], ["Read", "/fakehome/a.txt", true, false]]);
    assert.equal(detail.offset, bytes(jsonl(lines)));
  });
});

test("AC-SUB-8 a message written as several lines gives each of its tool calls once, in transcript order, and its usage once", async () => {
  const lines = [
    assistant({ id: "m1", at: T0, usage: [10, 20, 30, 40], content: [bash("tu1", "echo a")] }),
    assistant({ id: "m1", at: T0 + 1, usage: [10, 20, 30, 40], content: [bash("tu2", "echo b")] }),
    assistant({ id: "m1", at: T0 + 2, usage: [10, 20, 30, 40], content: [bash("tu3", "echo c")] }),
    assistant({ id: "m1", at: T0 + 3, usage: [10, 20, 30, 40], content: [bash("tu3", "echo c")] }),
  ];
  await rig(lines, async (r) => {
    const { chunk } = await runChunk(r);
    const detail = r.c.applyChunk(r.c.emptyDetail(), chunk);
    assert.deepEqual(ids(detail), ["tu1", "tu2", "tu3"]);
    assert.deepEqual(detail.usage, { m1: [10, 20, 30, 40] });
  });
});

test("AC-SUB-8 other line types give no record: attachment, api-request, api-request-shape, data-flow-records, summary", async () => {
  const lines = [
    { type: "attachment", note: "invented attachment" }, { type: "api-request", body: "invented" }, { type: "api-request-shape", keys: ["a"] },
    { type: "data-flow-records", rows: [1, 2] }, { type: "summary", text: "invented" },
    assistant({ id: "m1", at: T0, content: [bash("tu1", "echo a")] }),
  ];
  await rig(lines, async (r) => {
    const { chunk } = await runChunk(r);
    assert.equal(chunk.complete, true);
    assert.equal(chunk.consumed, bytes(jsonl(lines)));
    assert.deepEqual(chunk.records.map((x) => x.k), ["a"]);
  });
});

test("AC-SUB-8 the step text is the first of description, file_path, pattern, command, query, prompt that is a string", async () => {
  const lines = [
    assistant({ id: "m1", at: T0, content: [
      toolUse("t1", "Bash", { command: "c1", description: "d1" }),
      toolUse("t2", "Grep", { prompt: "p2", query: "q2", pattern: "pat2", file_path: "f2" }),
      toolUse("t3", "Grep", { prompt: "p3", query: "q3", pattern: "pat3" }),
      toolUse("t4", "Bash", { description: 5, command: "c4" }),
      toolUse("t5", "WebSearch", { prompt: "p5", query: "q5" }),
      toolUse("t6", "Task", { prompt: "p6" }),
      toolUse("t7", "Edit", { file_path: "f7", old_string: "never this" }),
    ] }),
  ];
  await rig(lines, async (r) => {
    const { chunk } = await runChunk(r);
    const detail = r.c.applyChunk(r.c.emptyDetail(), chunk);
    assert.deepEqual(detail.steps.map((s) => s.text), ["d1", "f2", "pat3", "c4", "q5", "p6", "f7"]);
    assert.deepEqual(detail.steps.map((s) => s.tool), ["Bash", "Grep", "Grep", "Bash", "WebSearch", "Task", "Edit"]);
  });
});

test("AC-SUB-8 the step time is the timestamp of its line, and a result marks done and failed on its step", async () => {
  const lines = [
    assistant({ id: "m1", at: T0, content: [bash("ok", "echo ok"), bash("bad", "false"), bash("plain", "echo plain"), bash("open", "sleep 9")] }),
    toolResult({ toolUseId: "ok", at: T0 + 10, error: false }),
    toolResult({ toolUseId: "bad", at: T0 + 20, error: true }),
    toolResult({ toolUseId: "plain", at: T0 + 30 }),
    toolResult({ toolUseId: "unknown-id", at: T0 + 40, error: true }),
  ];
  await rig(lines, async (r) => {
    const { chunk } = await runChunk(r);
    const detail = r.c.applyChunk(r.c.emptyDetail(), chunk);
    const by = Object.fromEntries(detail.steps.map((s) => [s.id, s]));
    assert.deepEqual(ids(detail), ["ok", "bad", "plain", "open"]);
    assert.equal(by.ok.atMs, T0);
    assert.deepEqual([by.ok.done, by.ok.failed], [true, false]);
    assert.deepEqual([by.bad.done, by.bad.failed], [true, true]);
    assert.deepEqual([by.plain.done, by.plain.failed], [true, false]);
    assert.deepEqual([by.open.done, by.open.failed], [false, false]);
  });
});

test("AC-SUB-8 a result that comes in a later chunk than its tool call still marks the step", async () => {
  const first = [assistant({ id: "m1", at: T0, content: [bash("tu1", "echo a")] })];
  await rig(first, async (r) => {
    const one = await runChunk(r);
    const mid = r.c.applyChunk(r.c.emptyDetail(), one.chunk);
    assert.equal(mid.steps[0].done, false);
    r.fx.append(r.file, toolResult({ toolUseId: "tu1", at: T0 + 5, error: true }));
    const two = await runChunk(r, mid.offset);
    const end = r.c.applyChunk(mid, two.chunk);
    assert.deepEqual(end.steps.map((s) => [s.id, s.done, s.failed]), [["tu1", true, true]]);
    assert.equal(end.offset, statSync(r.file).size);
  });
});

test("AC-SUB-8 a half-written line is not consumed; its rest completes it and no step is lost or repeated", async () => {
  const line1 = assistant({ id: "m1", at: T0, usage: [1, 1, 1, 1], content: [bash("tu1", "echo a", `Caf${C(0xe9)} ${C(0x1f600)} first`)] });
  const line2 = JSON.stringify(assistant({ id: "m2", at: T0 + 1, usage: [2, 2, 2, 2], content: [bash("tu2", "echo b", "Second task")] }));
  const cutAt = 47;
  await rig([line1, line2.slice(0, cutAt)], async (r) => {
    const first = await runChunk(r);
    assert.equal(first.chunk.complete, true);
    assert.equal(first.chunk.consumed, bytes(jsonl([line1])), "only the whole line counts, in bytes (the text has multi-byte characters)");
    const mid = r.c.applyChunk(r.c.emptyDetail(), first.chunk);
    assert.deepEqual(ids(mid), ["tu1"]);
    assert.equal(mid.offset, bytes(jsonl([line1])));
    const again = r.c.applyChunk(mid, (await runChunk(r, mid.offset)).chunk);
    assert.deepEqual(ids(again), ["tu1"], "the half line adds nothing");
    assert.equal(again.offset, mid.offset);

    r.fx.append(r.file, `${line2.slice(cutAt)}\n`);
    const second = await runChunk(r, again.offset);
    assert.equal(second.chunk.consumed, bytes(`${line2}\n`));
    const end = r.c.applyChunk(again, second.chunk);
    assert.deepEqual(ids(end), ["tu1", "tu2"]);
    assert.equal(end.offset, statSync(r.file).size);
    assert.deepEqual(end.usage, { m1: [1, 1, 1, 1], m2: [2, 2, 2, 2] });
  });
});

test("AC-SUB-8 a half line at the very start (nothing before it) consumes nothing", async () => {
  const half = JSON.stringify(assistant({ id: "m1", at: T0, content: [bash("tu1", "echo a")] })).slice(0, 30);
  await rig([half], async (r) => {
    const { chunk } = await runChunk(r);
    assert.equal(chunk.complete, true);
    assert.equal(chunk.consumed, 0);
    assert.deepEqual(chunk.records, []);
  });
});

test("AC-SUB-8 U+2028 inside a string does not split the line: the tool call and the lines after it are all found", async () => {
  const lines = [
    assistant({ id: "m1", at: T0, content: [bash("tu1", "echo a", `before${C(0x2028)}after`)] }),
    assistant({ id: "m2", at: T0 + 1, content: [bash("tu2", "echo b", `second${C(0x2029)}line`)] }),
    assistant({ id: "m3", at: T0 + 2, content: [bash("tu3", "echo c", "third")] }),
  ];
  await rig(lines, async (r) => {
    assert.ok(readFileSync(r.file, "utf8").includes(C(0x2028)), "the fixture holds a raw U+2028 in a string");
    const { chunk } = await runChunk(r);
    assert.equal(chunk.complete, true);
    assert.equal(chunk.consumed, bytes(jsonl(lines)));
    const detail = r.c.applyChunk(r.c.emptyDetail(), chunk);
    assert.deepEqual(ids(detail), ["tu1", "tu2", "tu3"]);
    assert.ok(detail.steps[0].text.startsWith("before") && detail.steps[0].text.endsWith("after"));
    assert.ok(detail.steps[1].text.startsWith("second") && detail.steps[1].text.endsWith("line"));
  });
});

test("AC-SUB-8 a line of 300 KB (a long text, a long command, a long handback) is read whole and its text is cut to the limits", async () => {
  const big = filler(300000);
  const lines = [
    assistant({ id: "m1", at: T0, usage: [5, 6, 7, 8], content: [textBlock(big), bash("tu1", big, undefined), handback("tuH", big)] }),
    assistant({ id: "m2", at: T0 + 1, content: [bash("tu2", "echo after the long line")] }),
  ];
  await rig(lines, async (r) => {
    assert.ok(bytes(JSON.stringify(lines[0])) > 600000);
    const { stdout, chunk } = await runChunk(r);
    assert.equal(chunk.complete, true);
    assert.equal(chunk.consumed, bytes(jsonl(lines)));
    assert.ok(stdout.length < 400000, `the projection cuts every text (${stdout.length} characters of output)`);
    const detail = r.c.applyChunk(r.c.emptyDetail(), chunk);
    assert.deepEqual(ids(detail).filter((x) => x !== "tuH"), ["tu1", "tu2"]);
    const rec = chunk.records.find((x) => x.k === "a" && x.id === "m1");
    const command = rec.c.find((item) => item.s === "tu1");
    assert.ok(command.x.length > 0 && command.x.length <= 640, `step text is cut at 640 (got ${command.x.length})`);
    assert.ok(detail.handback.length > 60000 && detail.handback.length <= 65536, `handback cut at RESULT_MAX (got ${detail.handback.length})`);
    assert.ok(detail.text.length > 60000 && detail.text.length <= 65536, `text cut at RESULT_MAX (got ${detail.text.length})`);
  });
});

test("AC-SUB-8 a line longer than the window: the script finds no whole line in one window and consumes nothing", async () => {
  const lines = [assistant({ id: "m1", at: T0, content: [bash("tu1", filler(5000), "Long line")] })];
  await rig(lines, async (r) => {
    const { chunk } = await runChunk(r, 0, 1000);
    assert.equal(chunk.complete, true);
    assert.equal(chunk.consumed, 0);
    assert.deepEqual(chunk.records, []);
    const whole = await runChunk(r, 0, 100000);
    assert.equal(whole.chunk.consumed, bytes(jsonl(lines)));
  });
});

test("AC-SUB-8 read(): a line longer than the first window is read with a bigger window, and the offset ends at the size", async () => {
  const c = await claude();
  const lines = [
    assistant({ id: "m1", at: T0, content: [bash("tu1", filler(5 * 1024 * 1024), "Huge line")] }),
    assistant({ id: "m2", at: T0 + 1, content: [bash("tu2", "echo after")] }),
  ];
  await rig(lines, async (r) => {
    const size = statSync(r.file).size;
    assert.ok(size > c.WINDOW_BYTES);
    const detail = await c.read({ file: r.file, detail: c.emptyDetail(), size, alive: () => true }, r.d);
    assert.equal(detail.failed, false);
    assert.equal(detail.offset, size);
    assert.deepEqual(ids(detail), ["tu1", "tu2"]);
    assert.ok(r.d.calls.exec.length >= 2, "more than one window was read");
    assert.deepEqual(r.d.refused, []);
  });
});

test("AC-SUB-8 read(): a small transcript is read whole with one call, and a second read with the same size makes no call", async () => {
  const c = await claude();
  const lines = [assistant({ id: "m1", at: T0, content: [bash("tu1", "echo a")] }), toolResult({ toolUseId: "tu1", at: T0 + 1 })];
  await rig(lines, async (r) => {
    const size = statSync(r.file).size;
    const detail = await c.read({ file: r.file, detail: c.emptyDetail(), size, alive: () => true }, r.d);
    assert.equal(r.d.calls.exec.length, 1);
    assert.equal(detail.offset, size);
    assert.deepEqual(detail.steps.map((s) => [s.id, s.done]), [["tu1", true]]);
    const same = await c.read({ file: r.file, detail, size, alive: () => true }, r.d);
    assert.equal(r.d.calls.exec.length, 1, "the same size costs no read");
    assert.deepEqual(same.steps, detail.steps);
    assert.equal(same.offset, size);
  });
});

test("AC-SUB-8 read(): new bytes are read from the kept offset and add to the steps", async () => {
  const c = await claude();
  await rig([assistant({ id: "m1", at: T0, content: [bash("tu1", "echo a")] })], async (r) => {
    let detail = await c.read({ file: r.file, detail: c.emptyDetail(), size: statSync(r.file).size, alive: () => true }, r.d);
    assert.deepEqual(ids(detail), ["tu1"]);
    r.fx.append(r.file, assistant({ id: "m2", at: T0 + 1, content: [bash("tu2", "echo b")] }));
    detail = await c.read({ file: r.file, detail, size: statSync(r.file).size, alive: () => true }, r.d);
    assert.deepEqual(ids(detail), ["tu1", "tu2"]);
    assert.equal(detail.offset, statSync(r.file).size);
  });
});

test("AC-SUB-8 the file made smaller: read from zero with an empty detail and only the new text is there", async () => {
  const c = await claude();
  const old = [assistant({ id: "m1", at: T0, content: [bash("tu1", "echo old one")] }), assistant({ id: "m2", at: T0 + 1, content: [bash("tu2", "echo old two")] })];
  await rig(old, async (r) => {
    const before = await c.read({ file: r.file, detail: c.emptyDetail(), size: statSync(r.file).size, alive: () => true }, r.d);
    assert.equal(before.offset, statSync(r.file).size);
    r.fx.cutTo(r.file, 0);
    r.fx.append(r.file, assistant({ id: "n1", at: T0 + 9, content: [bash("tn1", "echo new")] }));
    const size = statSync(r.file).size;
    assert.ok(size < before.offset, "the file is smaller than the kept offset");
    const { chunk } = await runChunk(r, 0);
    const fresh = r.c.applyChunk(c.emptyDetail(), chunk);
    assert.deepEqual(ids(fresh), ["tn1"]);
    assert.equal(fresh.offset, size);
  });
});

test("R174 (3) detailFor: a transcript smaller than the kept offset gives a fresh detail; otherwise the same object", async () => {
  const { detailFor } = await load("mods/sh-subagents/subagents-model.js");
  const c = await claude();
  const kept = { ...c.emptyDetail(), offset: 500, rev: 4, steps: [{ id: "tu1", tool: "Bash", text: "x", atMs: T0, done: true, failed: false }], usage: { m1: [1, 2, 3, 4] }, handback: "old result", text: "old text", firstMs: T0, lastMs: T0 + 1, failed: true };
  const fresh = detailFor(kept, 499);
  assert.notEqual(fresh, kept);
  assert.equal(fresh.offset, 0);
  assert.deepEqual(fresh.steps, []);
  assert.deepEqual(fresh.usage, {});
  assert.equal(fresh.handback, null);
  assert.equal(fresh.text, null);
  assert.equal(fresh.failed, false);
  assert.equal(detailFor(kept, 0).offset, 0);
  assert.equal(detailFor(kept, 500), kept, "the same size is no reset");
  assert.equal(detailFor(kept, 501), kept, "a bigger file is no reset");
  assert.equal(kept.offset, 500, "the given detail is not changed");
  assert.equal(kept.steps.length, 1);
});

test("R174 (3) a file made smaller: detailFor, then read(), gives only the new text", async () => {
  const { detailFor } = await load("mods/sh-subagents/subagents-model.js");
  const c = await claude();
  const old = [assistant({ id: "m1", at: T0, content: [bash("tu1", "echo old one")] }), assistant({ id: "m2", at: T0 + 1, content: [bash("tu2", "echo old two")] })];
  await rig(old, async (r) => {
    const before = await c.read({ file: r.file, detail: c.emptyDetail(), size: statSync(r.file).size, alive: () => true }, r.d);
    r.fx.cutTo(r.file, 0);
    r.fx.append(r.file, assistant({ id: "n1", at: T0 + 9, content: [bash("tn1", "echo new")] }));
    const size = statSync(r.file).size;
    const detail = await c.read({ file: r.file, detail: detailFor(before, size), size, alive: () => true }, r.d);
    assert.deepEqual(ids(detail), ["tn1"]);
    assert.equal(detail.offset, size);
  });
});

test("R177 m1 a missing transcript: the script exits 66 and read() returns a failed detail, not a complete 0-byte chunk", async () => {
  const c = await claude();
  await rig([assistant({ id: "m1", at: T0, content: [bash("tu1", "echo a")] })], async (r) => {
    const missing = `${r.sess.dir}/agent-gone.jsonl`;
    const [command, args] = c.readArgs({ file: missing, offset: 0, window: c.WINDOW_BYTES });
    const raw = await r.d.exec(command, args, { timeout: 20000 });
    assert.equal(raw.code, 66);
    const out = await c.read({ file: missing, detail: c.emptyDetail(), size: 500, alive: () => true }, r.d);
    assert.equal(out.failed, true);
    assert.deepEqual(out.steps, []);
    assert.equal(out.offset, 0);
  });
});

test("R177 m1 a transcript with mode 000: the script exits 66 and read() returns a failed detail", async () => {
  const c = await claude();
  await rig([assistant({ id: "m1", at: T0, content: [bash("tu1", "echo a")] })], async (r) => {
    const size = statSync(r.file).size;
    chmodSync(r.file, 0);
    try {
      const [command, args] = c.readArgs({ file: r.file, offset: 0, window: c.WINDOW_BYTES });
      assert.equal((await r.d.exec(command, args, { timeout: 20000 })).code, 66);
      const out = await c.read({ file: r.file, detail: c.emptyDetail(), size, alive: () => true }, r.d);
      assert.equal(out.failed, true);
      assert.deepEqual(out.steps, []);
      assert.equal(out.offset, 0);
    } finally { chmodSync(r.file, 0o644); }
  });
});

test("R177 nit: after a doubled window makes progress on a line longer than the window, the next window is WINDOW_BYTES again", async () => {
  const c = await claude();
  const lines = [assistant({ id: "m0", at: T0, content: [bash("tu0", filler(5 * 1024 * 1024), "Huge line")] })];
  for (let i = 1; i <= 3000; i++) lines.push(assistant({ id: `m${i}`, at: T0 + i, content: [bash(`tu${i}`, filler(1500), `Task ${i}`)] }));
  await rig(lines, async (r) => {
    const size = statSync(r.file).size;
    assert.ok(size > 2 * c.WINDOW_BYTES + 100000, "the file needs a third window");
    const detail = await c.read({ file: r.file, detail: c.emptyDetail(), size, alive: () => true }, r.d);
    assert.equal(detail.failed, false);
    assert.equal(detail.offset, size);
    assert.equal(detail.steps.length, 3001);
    const windows = r.d.calls.exec.map((e) => Number(e.args[5]));
    assert.deepEqual(windows.slice(0, 3), [c.WINDOW_BYTES, 2 * c.WINDOW_BYTES, c.WINDOW_BYTES]);
    assert.ok(windows.slice(2).every((x) => x === c.WINDOW_BYTES), `later windows stay at WINDOW_BYTES: ${windows.join(",")}`);
  });
});

test("AC-SUB-8 an offset past the end of the file gives a complete chunk that consumes nothing and changes nothing", async () => {
  await rig([assistant({ id: "m1", at: T0, content: [bash("tu1", "echo a")] })], async (r) => {
    const { chunk } = await runChunk(r, 100000);
    assert.equal(chunk.complete, true);
    assert.equal(chunk.consumed, 0);
    assert.deepEqual(chunk.records, []);
    const detail = r.c.emptyDetail();
    assert.equal(r.c.applyChunk(detail, chunk), detail);
  });
});

test("AC-SUB-8 the same bytes read twice give the same output and add no step", async () => {
  const lines = [assistant({ id: "m1", at: T0, usage: [1, 2, 3, 4], content: [bash("tu1", "echo a"), handback("tuH", "The final words")] }), toolResult({ toolUseId: "tu1", at: T0 + 1, error: true })];
  await rig(lines, async (r) => {
    const one = await runChunk(r);
    const two = await runChunk(r);
    assert.equal(one.stdout, two.stdout);
    const first = r.c.applyChunk(r.c.emptyDetail(), one.chunk);
    const second = r.c.applyChunk(first, two.chunk);
    assert.deepEqual(second.steps, first.steps);
    assert.deepEqual(second.usage, first.usage);
    assert.equal(second.handback, first.handback);
    assert.deepEqual(ids(second).filter((x) => x !== "tuH"), ["tu1"]);
    assert.equal(ids(second).length, ids(first).length);
  });
});

test("AC-SUB-8 an output with no last record (cut or failed) is not applied: the same detail comes back", async () => {
  const c = await claude();
  const lines = [assistant({ id: "m1", at: T0, content: [bash("tu1", "echo a")] })];
  await rig(lines, async (r) => {
    const cutOutput = `${JSON.stringify({ k: "a", e: 99, t: new Date(T0).toISOString(), id: "m1", u: null, c: [{ s: "tu1", n: "Bash", x: "echo a" }] })}\n`;
    const chunk = c.parseChunk(cutOutput);
    assert.equal(chunk.complete, false);
    const detail = c.emptyDetail();
    assert.equal(c.applyChunk(detail, chunk), detail);
    assert.deepEqual(detail.steps, []);
    assert.equal(detail.offset, 0);

    r.d.script((command, args) => command === "/bin/sh" && args[1] === c.READ_SCRIPT, { code: 0, stdout: cutOutput });
    const out = await c.read({ file: r.file, detail, size: statSync(r.file).size, alive: () => true }, r.d);
    assert.equal(out.failed, true);
    assert.deepEqual(out.steps, []);
    assert.equal(out.offset, 0);
  });
});

test("AC-SUB-8 read(): a rejected call returns the detail it had, marked failed", async () => {
  const c = await claude();
  await rig([assistant({ id: "m1", at: T0, content: [bash("tu1", "echo a")] })], async (r) => {
    r.d.script((command, args) => command === "/bin/sh" && args[1] === c.READ_SCRIPT, new Error("`herdr.exec`: cannot run /bin/sh"));
    const start = c.emptyDetail();
    const out = await c.read({ file: r.file, detail: start, size: statSync(r.file).size, alive: () => true }, r.d);
    assert.equal(out.failed, true);
    assert.deepEqual(out.steps, []);
    assert.equal(out.offset, 0);
  });
});

test("AC-SUB-8 a line that is not JSON in the middle is skipped, and at the end it is left unread", async () => {
  const good1 = assistant({ id: "m1", at: T0, content: [bash("tu1", "echo a")] });
  const good2 = assistant({ id: "m2", at: T0 + 1, content: [bash("tu2", "echo b")] });
  await rig([good1, "this line is not json at all\n", good2], async (r) => {
    const { chunk } = await runChunk(r);
    assert.equal(chunk.consumed, bytes(jsonl([good1, "this line is not json at all\n", good2])));
    assert.deepEqual(ids(r.c.applyChunk(r.c.emptyDetail(), chunk)), ["tu1", "tu2"]);
  });
  await rig([good1, "this line is not json at all\n"], async (r) => {
    const { chunk } = await runChunk(r);
    assert.equal(chunk.complete, true);
    assert.equal(chunk.consumed, bytes(jsonl([good1])), "z.e is the end of the last line that parsed");
  });
});

test("AC-SUB-8 reading from an offset on a line boundary gives only what follows, and the offsets add up", async () => {
  const l1 = assistant({ id: "m1", at: T0, content: [bash("tu1", `echo caf${C(0xe9)} ${C(0x1f600)}`)] });
  const l2 = assistant({ id: "m2", at: T0 + 1, content: [bash("tu2", "echo b")] });
  const l3 = assistant({ id: "m3", at: T0 + 2, content: [bash("tu3", "echo c")] });
  await rig([l1, l2, l3], async (r) => {
    const a = r.c.applyChunk(r.c.emptyDetail(), (await runChunk(r, 0, bytes(jsonl([l1])) + 10)).chunk);
    assert.deepEqual(ids(a), ["tu1"]);
    assert.equal(a.offset, bytes(jsonl([l1])));
    const b = r.c.applyChunk(a, (await runChunk(r, a.offset)).chunk);
    assert.deepEqual(ids(b), ["tu1", "tu2", "tu3"]);
    assert.equal(b.offset, bytes(jsonl([l1, l2, l3])));
  });
});

// ---- tokens, handback, text ----

test("AC-SUB-8 usage is kept by message id with [input, cache write, cache read, output]; the last line of a message wins; no usage adds no key", async () => {
  const lines = [
    assistant({ id: "m1", at: T0, usage: [1, 2, 3, 4], content: [bash("tu1", "echo a")] }),
    assistant({ id: "m1", at: T0 + 1, usage: [1, 2, 3, 40], content: [bash("tu2", "echo b")] }),
    assistant({ id: "m2", at: T0 + 2, usage: null, content: [bash("tu3", "echo c")] }),
    assistant({ id: "m3", at: T0 + 3, usage: [7, 8, 9, 10], content: [textBlock("only words")] }),
  ];
  await rig(lines, async (r) => {
    const detail = r.c.applyChunk(r.c.emptyDetail(), (await runChunk(r)).chunk);
    assert.deepEqual(detail.usage, { m1: [1, 2, 3, 40], m3: [7, 8, 9, 10] });
  });
});

test("AC-SUB-8 the handback is the message of the last SubagentHandback call, and the text is the last text block", async () => {
  const lines = [
    assistant({ id: "m1", at: T0, content: [textBlock("first words"), handback("h1", "First handback")] }),
    assistant({ id: "m2", at: T0 + 1, content: [bash("tu1", "echo a"), textBlock("second words")] }),
    assistant({ id: "m3", at: T0 + 2, content: [handback("h2", "Second handback\nwith two lines")] }),
    assistant({ id: "m4", at: T0 + 3, content: [textBlock("final words")] }),
  ];
  await rig(lines, async (r) => {
    const detail = r.c.applyChunk(r.c.emptyDetail(), (await runChunk(r)).chunk);
    assert.equal(detail.handback, "Second handback\nwith two lines");
    assert.equal(detail.text, "final words");
  });
});

test("AC-SUB-8 with no handback and no text, both stay null", async () => {
  await rig([assistant({ id: "m1", at: T0, content: [bash("tu1", "echo a")] })], async (r) => {
    const detail = r.c.applyChunk(r.c.emptyDetail(), (await runChunk(r)).chunk);
    assert.equal(detail.handback, null);
    assert.equal(detail.text, null);
  });
});

test("AC-SUB-8 applyChunk gives a new detail with rev + 1 when something changed, and never changes the one it was given", async () => {
  await rig([assistant({ id: "m1", at: T0, usage: [1, 1, 1, 1], content: [bash("tu1", "echo a")] })], async (r) => {
    const start = freeze(r.c.emptyDetail());
    const chunk = (await runChunk(r)).chunk;
    const next = r.c.applyChunk(start, chunk);
    assert.notEqual(next, start);
    assert.equal(next.rev, start.rev + 1);
    assert.deepEqual(start, r.c.emptyDetail());
  });
});

// ---- privacy of the projection ----

test("S8 the projection holds no tool output, no thinking, no prompt, no attachment and no input outside the step keys", async () => {
  const lines = [
    userText({ text: "MARK-PROMPT-TEXT please do the invented thing", at: T0 }),
    assistant({ id: "m1", at: T0 + 1, usage: [1, 1, 1, 1], content: [
      { type: "thinking", thinking: "MARK-THINKING-TEXT" },
      toolUse("tu1", "Write", { file_path: "/fakehome/out.txt", content: "MARK-WRITE-CONTENT", new_string: "MARK-NEW-STRING" }),
    ] }),
    toolResult({ toolUseId: "tu1", at: T0 + 2, output: "MARK-TOOL-OUTPUT" }),
    { type: "attachment", note: "MARK-ATTACHMENT" },
    { type: "api-request", body: "MARK-API-REQUEST" },
    blob({ calls: [{ id: "tu1", name: "Write", input: { file_path: "/fakehome/out.txt", content: "MARK-BLOB-CONTENT" } }] }),
  ];
  await rig(lines, async (r) => {
    const { stdout, chunk } = await runChunk(r);
    assert.equal(chunk.complete, true);
    assert.doesNotMatch(stdout, /MARK-/);
    const detail = r.c.applyChunk(r.c.emptyDetail(), chunk);
    assert.deepEqual(detail.steps.map((s) => [s.tool, s.text]), [["Write", "/fakehome/out.txt"]]);
  });
});

test("S8 the read script only reads: the fixture tree is the same after a read", async () => {
  await rig([assistant({ id: "m1", at: T0, content: [bash("tu1", "echo a")] })], async (r) => {
    const before = r.fx.tree();
    await runChunk(r);
    assert.deepEqual(r.fx.tree(), before);
    assert.deepEqual(r.d.refused, []);
  });
});
