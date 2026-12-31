// AC-AG-25, 26, 30, 36, 37, 38 (model) and the words of plan AG.2: lib/subagents.js (words, MAIN_ID, mainState) and the pure summary
// model mods/sh-subagents/agents-summary.js (rulings R199, R202 to R205, R208, R210).
// Shapes the plan leaves open, assumed here:
//   MAIN_WORDS is keyed by the ids of mainState; WORDS.turn(n, ago) takes the whole "12 min ago".
//   summaryOf: `state` is the word or null, `shape` the name of the svg or null, `strong` a boolean (foreground), `about` holds line 2,
//   `tokens` is the whole tokens line (empty with no usage), `tip` holds the "n of m subagents read" words.
//   A part with no usage has no number in totalsOf (null or 0).
//   totalsQueue: `taken` is the list of queueOf in this cycle, and the two together hold 5 first reads at most.
//   mainRow: `state` is mainState(pane.status).
import { test } from "node:test";
import assert from "node:assert/strict";
import { emptyDetail, applyChunk } from "../lib/subagents-claude.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const sub = () => load("lib/subagents.js");
const sum = () => load("mods/sh-subagents/agents-summary.js");

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const session = { sessionId: "sess-1", cwd: "/fakehome/work/app", startedAt: NOW - 60 * MIN };
const row = (id, over = {}) => ({ id, type: "general-purpose", description: `Invented task ${id}`, model: "claude-test-model", depth: 1, parent: null,
  state: "finished", quiet: false, startedMs: NOW - 10 * MIN, activityMs: NOW - 5 * MIN, size: 100, known: true, toolUseId: `toolu_${id}`, ...over });
const step = (id, over = {}) => ({ id, tool: "Bash", text: "invented command", atMs: NOW, doneMs: NOW, done: true, failed: false, ...over });
// A detail that was read to the listed size.
const read = (over = {}) => ({ ...emptyDetail(), offset: 100, ...over });
const used = (tokens, over = {}) => read({ usage: { m1: [tokens, 0, 0, 0] }, ...over });
const talk = (over = {}) => ({ turns: [], title: null, model: null, ...over });
const turn = (text) => ({ at: 0, atMs: NOW, text, image: false, command: false, replies: 1 });
const snapOf = (rows = [], over = {}) => ({ kind: "ok", key: "t1|sess-1", session, rows, main: { file: "/fakehome/main.jsonl", bornMs: NOW - 20 * MIN, mtimeMs: NOW, size: 100 }, ...over });
const paneOf = (status) => ({ terminal: "t1", status });
// `status` has no default in the pattern: a default would turn an explicit `undefined` into "idle".
const summary = async (o = {}) => {
  const { rows = [], details = {}, now = NOW } = o;
  const status = "status" in o ? o.status : "idle";
  return (await sum()).summaryOf({ snap: snapOf(rows), pane: paneOf(status), details, now });
};
const ids = (n) => Array.from({ length: n }, (_, i) => `a${String(i).padStart(2, "0")}`);

// ---- words (lib/subagents.js) ----

test("AC-AG-40 / AG.2 the module says Agents on another machine", async () => {
  const { WORDS } = await sub();
  assert.equal(WORDS.MAC_ONLY, "Agents reads this Mac only");
});

test("AG.2 the new words of the timeline and the summary are exact", async () => {
  const { WORDS } = await sub();
  assert.equal(WORDS.SESSION_START, "Session start");
  assert.equal(WORDS.turn(3, "12 min ago"), "TURN 3 · 12 min ago");
  assert.equal(WORDS.IMAGE, "Image");
  assert.equal(WORDS.READING, "Reading the session…");
  assert.equal(WORDS.CANT_READ_MAIN, "Can't read this session's transcript");
  assert.equal(WORDS.NOTHING_YET, "Nothing in this session yet");
  assert.equal(WORDS.TIMELINE, "Timeline");
  assert.equal(WORDS.subagents(6), "Subagents · 6");
  assert.equal(WORDS.onlyFailed(1), "Only failed · 1");
  assert.equal(WORDS.working(1), "1 subagent working");
  assert.equal(WORDS.working(2), "2 subagents working");
  assert.equal(WORDS.more(1), "Show 1 more subagent");
  assert.equal(WORDS.more(40), "Show 40 more subagents");
  assert.equal(WORDS.readOf(3, 17), "3 of 17 subagents read");
});

test("AG.2 the new words of the detail are exact", async () => {
  const { WORDS } = await sub();
  assert.equal(WORDS.PROMPT, "Prompt");
  assert.equal(WORDS.prompts(4), "Prompts · 4");
  assert.equal(WORDS.NO_PROMPT, "The prompt of this subagent was not found");
  assert.equal(WORDS.NO_RESULT_MAIN, "No result: the agent left no text");
  assert.equal(WORDS.BACK_TIMELINE, "Back to the timeline");
});

test("AG.2 the id and the state words of the main agent", async () => {
  const { MAIN_ID, MAIN_WORDS } = await sub();
  assert.equal(MAIN_ID, "@main");
  assert.deepEqual(MAIN_WORDS, { working: "Working", blocked: "Needs you", done: "Done", idle: "Idle" });
});

test("AC-AG-25 mainState takes the four pane statuses, and nothing else", async () => {
  const { mainState } = await sub();
  for (const status of ["working", "blocked", "done", "idle"]) assert.equal(mainState(status), status);
  for (const status of [null, undefined, "", "unknown", "Working", 5, {}]) assert.equal(mainState(status), null, String(status));
});

// ---- the state of the main agent ----

test("AC-AG-25 each pane status gives its word, its shape and its ink", async () => {
  const table = [["working", "Working", "working", true], ["blocked", "Needs you", "blocked", true], ["done", "Done", "check", false], ["idle", "Idle", "idle", false]];
  for (const [status, word, shape, strong] of table) {
    const s = await summary({ status });
    assert.equal(s.state, word, status);
    assert.equal(s.shape, shape, status);
    assert.equal(s.strong, strong, status);
  }
});

test("AC-AG-25 any other status gives no word and no shape", async () => {
  for (const status of [null, undefined, "unknown"]) {
    const s = await summary({ status });
    assert.ok(!s.state, String(status));
    assert.ok(!s.shape, String(status));
  }
});

// ---- title and line 2 ----

test("R202 the title is the last ai-title, else the first turn, else the folder name", async () => {
  const { titleOf } = await sum();
  const turns = [turn("Invented first message"), turn("Invented second message")];
  assert.equal(titleOf(talk({ title: "Invented title", turns }), session), "Invented title");
  assert.equal(titleOf(talk({ turns }), session), "Invented first message");
  assert.equal(titleOf(talk(), session), "app");
  assert.equal(titleOf(undefined, session), "app");
});

test("R202 the title is one line of plain text", async () => {
  const { titleOf } = await sum();
  assert.equal(titleOf(talk({ title: "Invented\n\u001b[31mtitle\u001b[0m\u0007 here" }), session), "Invented title here");
});

test("R202 line 2 has the model, the time from the first to the last line, and the Working count", async () => {
  const details = { "@main": read({ talk: talk({ model: "claude-test-main" }), firstMs: NOW - 30 * MIN, lastMs: NOW - 18 * MIN }) };
  const s = await summary({ rows: [row("a", { state: "working" }), row("b", { state: "working" })], details, status: "working", now: NOW + 60 * MIN });
  const line = `${s.about}`;
  assert.ok(line.includes("claude-test-main"), line);
  assert.ok(line.includes("12 min"), line);
  assert.ok(line.includes("2 subagents working"), line);
});

test("R202 a part that is not known is left out of line 2", async () => {
  const s = await summary({ rows: [row("a")] });
  assert.doesNotMatch(`${s.about}`, /subagent|null|undefined|NaN|· ·|^\s*·|·\s*$/);
});

test("AC-AG-26 'n subagents working' is the number of the rail badge: no quiet one, never the main agent", async () => {
  const { badgeText, countWorking, WORDS } = await sub();
  const rows = [row("a", { state: "working" }), row("b", { state: "working", quiet: true }), row("c")];
  const n = countWorking(rows);
  assert.equal(badgeText(n), "1");
  const s = await summary({ rows, status: "working" });
  assert.ok(`${s.about}`.includes(WORDS.working(n)), s.about);
  const alone = await summary({ status: "working" });
  assert.equal(badgeText(countWorking([])), null);
  assert.doesNotMatch(`${alone.about}`, /subagent/);
});

// ---- result of the main agent ----

test("AC-AG-30 while the main agent works or needs you, there is no result yet", async () => {
  const { mainResult } = await sum();
  const detail = read({ text: "Invented answer" });
  for (const state of ["working", "blocked"]) assert.deepEqual(mainResult(state, detail), { text: null, reason: "No result yet" }, state);
});

test("AC-AG-30 else the result is the last text block, whole", async () => {
  const { mainResult } = await sum();
  const text = `  Invented answer\n\n\t- one\n${"x".repeat(5000)}\n`;
  for (const state of ["done", "idle", null]) assert.equal(mainResult(state, read({ text })).text, text, String(state));
});

test("AC-AG-30 with no text the result says that the agent left none", async () => {
  const { mainResult } = await sum();
  for (const detail of [read(), read({ text: "  \n " })]) {
    assert.deepEqual(mainResult("done", detail), { text: null, reason: "No result: the agent left no text" });
  }
});

test("R189 mainRow is a row for the views of a subagent, under the id @main", async () => {
  const { mainRow } = await sum();
  const detail = read({ talk: talk({ title: "Invented title", model: "claude-test-main" }), firstMs: NOW - 9 * MIN, lastMs: NOW - MIN });
  const r = mainRow({ snap: snapOf(), pane: paneOf("working"), detail, now: NOW });
  assert.equal(r.id, "@main");
  assert.equal(r.main, true);
  assert.equal(r.state, "working");
  assert.equal(r.description, "Invented title");
  assert.equal(r.model, "claude-test-main");
  assert.equal(r.startedMs, NOW - 9 * MIN);
  assert.equal(r.activityMs, NOW - MIN);
  assert.equal(r.size, 100);
});

// ---- tokens ----

test("AC-AG-36 usage repeated on the lines of one message counts once, for the main agent and for a subagent", async () => {
  const { totalsOf } = await sum();
  const line = (id) => ({ k: "a", e: 1, t: new Date(NOW).toISOString(), id, u: [100, 200, 5000, 40], c: [] });
  const detail = () => ({ ...applyChunk(emptyDetail(), { complete: true, consumed: 100, records: [line("msg_1"), line("msg_1"), line("msg_1")] }) });
  const totals = totalsOf([row("a")], { "@main": detail(), a: detail() });
  assert.equal(totals.main, 340);
  assert.equal(totals.subs, 340);
  assert.equal(totals.total, 680);
});

test("AC-AG-36 the line shows main, subagents and the total, and the total is the sum of the exact numbers", async () => {
  const s = await summary({ rows: [row("a"), row("b")], details: { "@main": used(1600), a: used(900), b: used(700) } });
  assert.equal(s.tokens, "Main 1k · Subagents 1k · 3k tokens");
  assert.equal(s.plus, false);
});

test("AC-AG-36 a part with no usage shows no number", async () => {
  const s = await summary({ rows: [row("a")], details: { "@main": used(412_000), a: read() } });
  assert.equal(s.tokens, "Main 412k · 412k tokens");
});

test("AC-AG-36 with no usage at all there is no number", async () => {
  const s = await summary({ rows: [row("a")], details: { "@main": read(), a: read() } });
  assert.ok(!s.tokens, String(s.tokens));
  assert.ok(!s.bar?.main && !s.bar?.subs);
});

test("AC-AG-37 / G9 while a subagent is not read, the numbers end with + and the tooltip says how many are read", async () => {
  const s = await summary({ rows: [row("a"), row("b"), row("c")], details: { "@main": used(412_000), a: used(372_000) } });
  assert.equal(s.plus, true);
  assert.equal(s.tokens, "Main 412k · Subagents 372k+ · 784k+ tokens");
  assert.ok(`${s.tip}`.includes("1 of 3 subagents read"), s.tip);
});

test("R204 a subagent with no bytes is not waited for", async () => {
  const s = await summary({ rows: [row("a"), row("b", { size: 0 })], details: { "@main": used(1000), a: used(1000) } });
  assert.equal(s.plus, false);
});

test("R204 totalsOf counts what is read, and the failed steps of every agent", async () => {
  const { totalsOf } = await sum();
  const details = {
    "@main": used(10, { steps: [step("s1", { failed: true }), step("s2")] }),
    a: used(20, { steps: [step("s3", { failed: true }), step("s4", { failed: true })] }),
  };
  const part = totalsOf([row("a"), row("b")], details);
  assert.equal(part.read, 1);
  assert.equal(part.of, 2);
  assert.equal(part.failed, 3);
  assert.equal(part.plus, true);
  const all = totalsOf([row("a"), row("b")], { ...details, b: used(5) });
  assert.equal(all.read, 2);
  assert.equal(all.plus, false);
  assert.equal(all.subs, 25);
  assert.equal(all.total, 35);
});

test("AC-AG-39 (count) the summary has the failed steps of the main agent and of the subagents", async () => {
  const s = await summary({ rows: [row("a")], details: { "@main": read({ steps: [step("s1", { failed: true })] }), a: read({ steps: [step("s2", { failed: true })] }) } });
  assert.equal(s.failed, 2);
});

// ---- the reads for the totals ----

test("R205 totalsQueue gives the rows never read, newest first, 5 at most", async () => {
  const { totalsQueue } = await sum();
  const rows = ids(8).map((id, i) => row(id, { activityMs: NOW - (8 - i) * MIN }));
  const details = { a07: read(), a05: read() };
  assert.deepEqual(totalsQueue({ rows, details, taken: [] }), ["a06", "a04", "a03", "a02", "a01"]);
});

test("R205 totalsQueue leaves out what is taken in this cycle and what has no bytes", async () => {
  const { totalsQueue } = await sum();
  const rows = [row("a"), row("b"), row("c", { size: 0 }), row("d", { size: null })];
  assert.deepEqual(totalsQueue({ rows, details: {}, taken: ["a"] }), ["b"]);
});

test("AC-AG-37 17 subagents that are not read are all read within 4 cycles, none twice, 5 first reads in a cycle at most", async () => {
  const { queueOf } = await load("mods/sh-subagents/subagents-model.js");
  const { totalsQueue } = await sum();
  for (const working of [0, 2]) {
    const rows = ids(17).map((id, i) => row(id, { activityMs: NOW - i * MIN, state: i < working ? "working" : "finished" }));
    const details = {};
    const seen = [];
    for (let cycle = 0; cycle < 4; cycle++) {
      const queue = queueOf({ rows, details, selected: null, finishedOpen: false });
      const all = [...queue, ...totalsQueue({ rows, details, taken: queue })];
      assert.ok(all.length <= 5, `cycle ${cycle}: ${all.join(" ")}`);
      for (const id of all) { seen.push(id); details[id] = read(); }
    }
    assert.deepEqual([...seen].sort(), ids(17), `${working} working`);
    assert.deepEqual(totalsQueue({ rows, details, taken: [] }), [], "a finished one is not read again");
  }
});

// ---- prompt ----

test("AC-AG-38 the prompt of a subagent is the whole ask of its launch step in the main agent", async () => {
  const { promptOf } = await sum();
  const ask = `Invented prompt\nsecond line ${"x".repeat(5000)}`;
  const rows = [row("a")];
  const details = { "@main": read({ steps: [step("toolu_x", { tool: "Agent", ask: "Another" }), step("toolu_a", { tool: "Agent", ask })] }) };
  assert.equal(promptOf(rows[0], rows, details), ask);
});

test("AC-AG-38 the prompt of a nested subagent comes from the detail of its parent", async () => {
  const { promptOf } = await sum();
  const rows = [row("a"), row("b", { parent: "a", depth: 2 })];
  const details = { "@main": read({ steps: [step("toolu_b", { tool: "Agent", ask: "Wrong place" })] }), a: read({ steps: [step("toolu_b", { tool: "Agent", ask: "Invented nested prompt" })] }) };
  assert.equal(promptOf(rows[1], rows, details), "Invented nested prompt");
});

test("AC-AG-38 with no launch step there is no prompt", async () => {
  const { promptOf } = await sum();
  const main = read({ steps: [step("toolu_a", { tool: "Agent", ask: "Invented" }), step("toolu_c", { tool: "Agent" })] });
  const details = { "@main": main };
  for (const r of [row("a", { toolUseId: null }), row("z"), row("c"), row("b", { parent: "a" })]) {
    assert.equal(promptOf(r, [r], details), null, r.id);
  }
  assert.equal(promptOf(row("a"), [], {}), null);
});

// ---- every function is total ----

test("AG.2 every function of the summary model is total", async () => {
  const m = await sum();
  for (const bad of [undefined, null, 5, "x"]) {
    assert.doesNotThrow(() => {
      m.titleOf(bad, bad);
      m.summaryOf({ snap: bad, pane: bad, details: bad, now: bad });
      m.mainRow({ snap: bad, pane: bad, detail: bad, now: bad });
      m.totalsOf(bad, bad);
      m.totalsQueue({ rows: bad, details: bad, taken: bad });
      m.viewOf(bad, bad, bad);
      m.mainResult(bad, bad);
      m.promptOf(bad, bad, bad);
    }, String(bad));
  }
});
