// A subagent its parent stops (TaskStop) gets no `finished`, no `stoppedByUser` and no SubagentStop record. The only trace is the last message
// of its transcript: "[Request interrupted by user]" or "[Request interrupted by user for tool use]".
//   LIST_SCRIPT prints `C<tab><id>` when that mark is the last user or assistant message. It looks at the end of the transcript of an open
//     meta, or of a finished one older than its transcript. list(): items carry `cut`. No extra call.
//   rowsOf: a Working row with `cut` is Stopped: out of the count, no notice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, deps, pane, assistant, toolUse, toolResult, textBlock, userText, filler } from "./support/subagents-kit.js";
import { readSnapshot, countWorking, noticeStep } from "../lib/subagents.js";

const MARK = "[Request interrupted by user]";
const MARK_TOOL = "[Request interrupted by user for tool use]";
const mark = (text = MARK) => ({ type: "user", message: { role: "user", content: [textBlock(text)] } });
const step = (n) => assistant({ id: `m${n}`, content: [toolUse(`t${n}`, "Bash", { command: "ls" })] });
const work = [userText({ text: "Invented task" }), step(1), toolResult({ toolUseId: "t1" })];

async function snapOf(lines, { meta, logMs, before } = {}) {
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1", startedAt: Date.now() - 3_600_000 });
    d.terminal("t1", { pid: 4242 });
    fx.subagent(sess, "aaa", { lines, meta, logMs, metaMs: logMs === undefined ? undefined : logMs - 60_000 });
    before?.(d);
    const snap = await readSnapshot({ target: { terminal: "t1", space: "s1" }, pane: pane(), remote: false }, d);
    assert.equal(snap.kind, "ok");
    return { snap, d, row: snap.rows[0] };
  } finally { fx.remove(); }
}
const stateOf = async (lines, options) => (await snapOf(lines, options)).row.state;

test("a transcript that ends with either cancel mark is Stopped and leaves the count", async () => {
  for (const text of [MARK, MARK_TOOL]) {
    const { snap, row } = await snapOf([...work, mark(text)]);
    assert.equal(row.state, "stopped", text);
    assert.equal(countWorking(snap.rows), 0);
  }
  assert.equal(await stateOf([...work, userText({ text: MARK })]), "stopped", "content as a plain string");
});

test("without the mark the subagent is Working", async () => {
  assert.equal(await stateOf(work), "working");
});

test("lines that are not messages after the mark do not hide it", async () => {
  assert.equal(await stateOf([...work, mark(), { type: "attachment", attachment: {} }]), "stopped");
});

test("a cancelled subagent that goes on is Working again: from the new prompt, and after its next step", async () => {
  assert.equal(await stateOf([...work, mark(), userText({ text: "Go on" })]), "working");
  assert.equal(await stateOf([...work, mark(), userText({ text: "Go on" }), step(2)]), "working");
});

test("a finished subagent that was revived and then cancelled is Stopped", async () => {
  const at = Date.now() - 1000;
  assert.equal(await stateOf([...work, step(2)], { meta: { finished: true }, logMs: at }), "working", "control: a revive");
  assert.equal(await stateOf([...work, mark()], { meta: { finished: true }, logMs: at }), "stopped");
});

test("the mark inside a tool result, an assistant text or a longer prompt is not a cancel", async () => {
  assert.equal(await stateOf([...work, step(2), toolResult({ toolUseId: "t2", output: MARK })]), "working");
  assert.equal(await stateOf([...work, step(2), toolResult({ toolUseId: "t2", output: [textBlock(MARK)] })]), "working");
  assert.equal(await stateOf([...work, assistant({ id: "m2", content: [textBlock(MARK)] })]), "working");
  assert.equal(await stateOf([...work, userText({ text: `${MARK} is what the log says, find out why` })]), "working");
});

test("a long transcript: only its end is read, also when the cut falls inside a character", async () => {
  const big = toolResult({ toolUseId: "t1", output: "ñ".repeat(200_000) });
  assert.equal(await stateOf([...work, big, mark()]), "stopped");
  assert.equal(await stateOf([...work, toolResult({ toolUseId: "t1", output: filler(200_000) })]), "working", "a last line longer than the read");
});

test("up to 256 KiB of lines that are not messages may follow the mark", async () => {
  assert.equal(await stateOf([...work, mark(), { type: "api-request-blob", data: filler(200_000) }]), "stopped");
});

test("the mark comes in the same list call, and no C line hides a meta", async () => {
  const { d, snap } = await snapOf([...work, mark()]);
  assert.equal(d.calls.exec.length, 1);
  assert.equal(snap.rows.length, 1);
});

test("a subagent that ended normally stays Finished, and an empty transcript stays Working", async () => {
  assert.equal(await stateOf([...work, step(2)], { meta: { finished: true } }), "finished");
  assert.equal(await stateOf([]), "working");
});

test("only the cancelled one of several leaves Working", async () => {
  const fx = fixture();
  try {
    const d = deps(fx);
    const sess = fx.session({ pid: 4242, sessionId: "sess-1", startedAt: Date.now() - 3_600_000 });
    d.terminal("t1", { pid: 4242 });
    fx.subagent(sess, "aaa", { lines: work });
    fx.subagent(sess, "bbb", { lines: [...work, mark()] });
    fx.subagent(sess, "ccc", { lines: work });
    const snap = await readSnapshot({ target: { terminal: "t1", space: "s1" }, pane: pane(), remote: false }, d);
    assert.deepEqual(snap.rows.map((r) => [r.id, r.state]).sort(), [["aaa", "working"], ["bbb", "stopped"], ["ccc", "working"]]);
    assert.equal(countWorking(snap.rows), 2);
  } finally { fx.remove(); }
});

test("the snapshot holds no transcript text, and a cancel posts no notice", async () => {
  const { snap, row } = await snapOf([userText({ text: "SECRET-MARKER" }), step(1), mark()]);
  assert.ok(!JSON.stringify(snap.rows).includes("SECRET-MARKER"));
  const prev = { key: snap.key, working: [row.id] };
  assert.equal(noticeStep(prev, snap).notice, null);
});
