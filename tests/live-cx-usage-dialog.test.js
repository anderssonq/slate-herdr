// AC-USG-7 (live cx) with amendment A2: the dialog copy of sh-usage (props { role: "dialog", overlay: <id> }) as the app drives it.
// Same pattern as live-cx-usage-foot.test.js: init, render and every handler run through during(); the clock is the kit's.
// A fetch is counted by knownAgents() calls. The dialog fetches on open, again every 5 minutes while the window is visible,
// never while it is hidden, never while checking(); its close button calls closeOverlay(props().overlay).
// Written from the plan before mods/sh-usage/main.js exists: red until it does.
process.env.TZ = "UTC"; // before any Date
import { test } from "node:test";
import assert from "node:assert/strict";
import { usageKit, walk, texts, paints, DIALOG_MARK } from "./support/usage-kit.js";
import { EMPTY_FAILED, EMPTY_NONE } from "../lib/usage.js";

const MAIN = "mods/sh-usage/main.js";
const PROPS = { role: "dialog", overlay: "overlay-7" };
const MIN = 60000;
const HISTORY = "/fakehome/tester/.local/state/slate-herdr/usage/history.json";
const CAPTION = "Collecting readings: the chart fills in over the week.";

const mountDialog = async (k) => k.mount(MAIN, { props: PROPS });
const clean = (k, m) => assert.deepEqual(k.cleanProblems(m), [], "no stale-context error raised, swallowed or shown; no unhandled rejection or console error");
const agentIds = (m) => m.ids().filter((id) => id.startsWith("usage-agent-"));

test("AC-USG-7 dialog: the tree has usage-dialog and usage-close, read from the render", async () => {
  const k = await usageKit();
  const m = await mountDialog(k);
  await m.settle();
  for (const id of ["usage-dialog", "usage-close"]) assert.ok(m.find(id), `${id}; ids: ${JSON.stringify(m.ids())}`);
  clean(k, m);
});

test("AC-USG-7 dialog (A6): init marks the copy open on globalThis[Symbol.for(\"sh-usage.dialog\")] as { id: props().overlay }; close(cx) clears it", async () => {
  const k = await usageKit();
  assert.equal(globalThis[DIALOG_MARK], undefined, "the kit resets the marker between tests");
  const m = await mountDialog(k);
  assert.deepEqual(globalThis[DIALOG_MARK], { id: PROPS.overlay });
  await m.close();
  assert.equal(globalThis[DIALOG_MARK], undefined, "cleared by the close lifecycle");
  clean(k, m);
});

test("AC-USG-7 dialog (A6): the footer copy sets no marker", async () => {
  const k = await usageKit();
  const m = await k.mount(MAIN, { props: { part: "foot" } });
  assert.equal(globalThis[DIALOG_MARK], undefined);
  clean(k, m);
});

test("AC-USG-7 dialog: it fetches on open (one fetch) without any hover or click", async () => {
  const k = await usageKit();
  const m = await mountDialog(k);
  await m.settle();
  assert.equal(k.counts.knownAgents, 1);
  clean(k, m);
});

test("AC-USG-7 dialog: after the fetch the agent block shows the readings and the notes of the forecast", async () => {
  const k = await usageKit();
  k.answerClaude({ five: 30, seven: 42 });
  const m = await mountDialog(k);
  await m.settle();
  m.sync();
  assert.deepEqual(agentIds(m), ["usage-agent-claude"], JSON.stringify(m.ids()));
  const block = texts(m.need("usage-agent-claude"));
  for (const s of ["Claude", "30%", "42%"]) assert.ok(block.some((x) => x.includes(s)), `"${s}" in ${JSON.stringify(block)}`);
  assert.ok(m.texts().includes("Claude is heading for 98%."), `the forecast note; drawn: ${JSON.stringify(m.texts())}`);
  clean(k, m);
});

test("AC-USG-7 dialog: it fetches again after 5 minutes, and again after 5 more, not a moment sooner", async () => {
  const k = await usageKit();
  const m = await mountDialog(k);
  await m.settle();
  assert.equal(k.counts.knownAgents, 1);
  await m.settle(5 * MIN - 1);
  assert.equal(k.counts.knownAgents, 1, "not before 5 minutes");
  await m.settle(1);
  assert.equal(k.counts.knownAgents, 2, "at 5 minutes");
  await m.settle(5 * MIN);
  assert.equal(k.counts.knownAgents, 3, "at 10 minutes");
  clean(k, m);
});

test("AC-USG-7 dialog: no fetch while the window is hidden; one again when it shows (no catch-up burst)", async () => {
  const k = await usageKit();
  const m = await mountDialog(k);
  await m.settle();
  k.visible = false;
  await m.settle(5 * MIN);
  await m.settle(5 * MIN);
  assert.equal(k.counts.knownAgents, 1, "nothing while hidden");
  k.visible = true;
  await m.settle(5 * MIN);
  assert.equal(k.counts.knownAgents, 2, "one fetch at the next tick");
  clean(k, m);
});

test("AC-USG-7 dialog: close calls closeOverlay with props().overlay and opens nothing", async () => {
  const k = await usageKit();
  const m = await mountDialog(k);
  m.press("usage-close");
  await m.settle();
  assert.deepEqual(k.closed, [PROPS.overlay]);
  assert.deepEqual(k.overlays, []);
  assert.ok(!k.runs.some(([name]) => name === "mod.open"));
  clean(k, m);
});

test("AC-USG-7 dialog: a failing agent list shows the failed message; the next request (5 minutes later) asks again and recovers", async () => {
  const k = await usageKit();
  k.rejectAgents();
  const m = await mountDialog(k);
  await m.settle();
  m.sync();
  assert.equal(k.counts.knownAgents, 1);
  assert.ok(m.texts().includes(EMPTY_FAILED), JSON.stringify(m.texts()));
  assert.deepEqual(agentIds(m), []);
  k.setAgents([{ key: "claude", name: "Claude", installed: true, run: ["claude"] }]);
  k.answerClaude();
  await m.settle(5 * MIN);
  m.sync();
  assert.equal(k.counts.knownAgents, 2, "no timer chain: only the next request asked again");
  assert.deepEqual(agentIds(m), ["usage-agent-claude"]);
  assert.ok(!m.texts().includes(EMPTY_FAILED));
  clean(k, m); // the host catches the rejection: nothing unhandled
});

test("AC-USG-7 dialog: no supported agent installed shows the empty message", async () => {
  const k = await usageKit();
  k.setAgents([]);
  const m = await mountDialog(k);
  await m.settle();
  m.sync();
  assert.ok(m.texts().includes(EMPTY_NONE), JSON.stringify(m.texts()));
  assert.deepEqual(agentIds(m), []);
  clean(k, m);
});

test("AC-USG-7 dialog: while the agent list is still loading there is a message and no agent block", async () => {
  const k = await usageKit();
  k.hangAgents();
  const m = await mountDialog(k);
  await m.settle();
  m.sync();
  assert.deepEqual(agentIds(m), []);
  assert.ok(m.find("usage-dialog") && m.find("usage-close"));
  assert.ok(m.texts().filter((s) => s.trim() !== "").length > 1, `a loading message is drawn besides the title: ${JSON.stringify(m.texts())}`);
  clean(k, m);
});

const strokesOf = (node) => paints(node).filter((p) => p.path.mode === "stroke");
const slanted = (p) => { const xs = p.path.ops.filter(([n]) => n === "move_to" || n === "line_to").map(([, x]) => parseFloat(x)); return xs.length >= 2 && xs.some((x) => x !== xs[0]); };

test("AC-USG-7 dialog: with a history the chart draws the used line (2 px foreground) and the even line (1 px muted) apart, through paint_path with finite coordinates", async () => {
  const k = await usageKit();
  const week = { resetsAt: Date.parse("2026-12-14T00:00:00Z"), windowMs: 7 * 24 * 60 * MIN, points: [[Date.parse("2026-12-08T00:00:00Z"), 10], [Date.parse("2026-12-09T00:00:00Z"), 25]] };
  k.files.set(HISTORY, JSON.stringify({ v: 1, series: { "claude|7 d": week } }));
  k.answerClaude({ five: 30, seven: 42 });
  const m = await mountDialog(k);
  await m.settle();
  m.sync();
  const block = m.need("usage-agent-claude");
  const strokes = strokesOf(block);
  const used = strokes.filter((p) => p.path.width === 2 && p.background === k.theme.foreground && slanted(p));
  const even = strokes.filter((p) => p.path.width === 1 && p.background === k.theme.muted && slanted(p));
  assert.equal(used.length, 1, `one used stroke; strokes: ${JSON.stringify(strokes.map((p) => [p.path.width, p.background]))}`);
  assert.equal(even.length, 1, "one even-pace stroke");
  assert.ok(used[0].path.ops.length >= 3, "the used line passes through the stored points and the new reading");
  assert.ok(!m.texts().includes(CAPTION), "no caption when there is a history");
  clean(k, m); // the kit's PathBuilder throws on a bad coordinate, which would land in k.errors
});

test("AC-USG-7 dialog: with an empty history the chart shows the caption and no used line", async () => {
  const k = await usageKit();
  k.answerClaude({ five: 30, seven: 42 });
  const m = await mountDialog(k);
  await m.settle();
  m.sync();
  const block = m.need("usage-agent-claude");
  assert.ok(texts(block).includes(CAPTION), `the caption; drawn: ${JSON.stringify(texts(block))}`);
  assert.ok(paints(block).length > 0, "rulers and grid are still painted");
  assert.ok(!strokesOf(block).some((p) => p.path.width === 2 && p.background === k.theme.foreground && slanted(p)), "no used line without two readings");
  clean(k, m);
});

test("AC-USG-7 dialog (A8 M2): with a slow exec (1500 ms) the Claude script runs again at the 5-minute tick (count 2) and at 10 minutes (count 3)", async () => {
  const k = await usageKit();
  k.answerClaude({ five: 30, seven: 42 });
  k.delayExec(1500);
  const claudeRuns = () => k.counts.execCalls.filter(([cmd, args]) => [cmd, ...args].join(" ").includes("api.anthropic.com")).length;
  const m = await mountDialog(k);
  await m.settle(1500);
  await m.settle();
  assert.equal(claudeRuns(), 1, "the first fetch");
  await m.settle(5 * MIN);
  assert.equal(claudeRuns(), 2, "the 5-minute tick fetches the Claude usage again despite the exec latency");
  await m.settle(5 * MIN);
  assert.equal(claudeRuns(), 3, "and the 10-minute tick as well");
  clean(k, m);
});

test("AC-USG-7 dialog: the root is size_full, not a fixed 880 x 620 (A2)", async () => {
  const k = await usageKit();
  const m = await mountDialog(k);
  await m.settle();
  const rootNode = m.need("usage-dialog");
  assert.ok(rootNode.calls.some(([n]) => n === "size_full"));
  assert.ok(!walk(rootNode).some((n) => n.calls.some(([name, a]) => (name === "w" && a[0] === 880) || (name === "h" && a[0] === 620))));
  clean(k, m);
});

test("AC-USG-7 dialog: while checking() nothing starts: no fetch, no exec, no read, no write, not after 10 minutes either", async () => {
  const k = await usageKit();
  k.checking = true;
  const m = await mountDialog(k);
  await m.settle();
  await m.settle(10 * MIN);
  assert.equal(k.counts.knownAgents, 0);
  assert.equal(k.counts.exec, 0);
  assert.deepEqual(k.counts.reads, []);
  assert.deepEqual(k.counts.writes, []);
  clean(k, m);
});

test("AC-USG-7 dialog: a theme change repaints within the watch; no change, no repaint; no file I/O for it", async () => {
  const k = await usageKit();
  const m = await mountDialog(k);
  await m.settle(2000);
  const quiet = k.cx.notifies;
  const execs = k.counts.exec;
  await m.settle(5000);
  assert.equal(k.cx.notifies, quiet, "an unchanged theme never repaints");
  k.theme = { ...k.theme, canvas: "#202428" };
  await m.settle(1000);
  assert.ok(k.cx.notifies > quiet, "the changed theme repaints");
  assert.equal(k.counts.exec, execs, "the watch runs no exec");
  clean(k, m);
});

test("AC-USG-7 dialog (A1): the first reading creates the history file with one write (expected null); a reading 5 minutes later passes the text it read as expected", async () => {
  const k = await usageKit();
  k.answerClaude({ five: 30, seven: 42 });
  const m = await mountDialog(k);
  await m.settle();
  assert.ok(!k.counts.execCalls.some(([cmd, args]) => /mkdir/.test([cmd, ...args].join(" "))), "no mkdir exec");
  assert.equal(k.counts.writes.length, 1, `one write; writes: ${JSON.stringify(k.counts.writes.map(([path]) => path))}`);
  const [path, text, expected] = k.counts.writes[0];
  assert.equal(path, HISTORY);
  assert.equal(expected, null, "a new file is created with expected null");
  const doc = JSON.parse(text);
  assert.equal(doc.v, 1);
  assert.ok(doc.series["claude|7 d"], `a claude|7 d series; series: ${Object.keys(doc.series)}`);
  assert.equal(k.files.get(HISTORY), text, "the fake holds what was written");
  assert.ok(k.dirs.has("/fakehome/tester/.local/state/slate-herdr/usage"), "the fake created the folders");
  k.answerClaude({ five: 35, seven: 50 });
  await m.settle(5 * MIN);
  assert.equal(k.counts.writes.length, 2, "a changed reading is written");
  assert.equal(k.counts.writes[1][0], HISTORY);
  assert.equal(k.counts.writes[1][2], text, "the second write passes the text it read as expected");
  for (const [writePath] of k.counts.writes) assert.ok(writePath.includes("/.local/state/slate-herdr/usage/"), `write path ${writePath}`);
  clean(k, m); // a compare-and-swap rejection would land in k.errors
});

test("AC-USG-7 dialog (A7c): close(cx) leaves the marker alone when props().overlay is not the marker's id", async () => {
  const k = await usageKit();
  const m = await mountDialog(k);
  globalThis[DIALOG_MARK] = { id: "overlay-9" }; // another dialog took the marker
  await m.close();
  assert.deepEqual(globalThis[DIALOG_MARK], { id: "overlay-9" });
  clean(k, m);
});
