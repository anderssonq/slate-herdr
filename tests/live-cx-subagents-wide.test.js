// The Subagents module at full width (the work area is hidden): the lists at the left, the selected subagent at the right with its result or its
// steps in a tab, at full height. In the narrow panel the detail hides the lists: tests/live-cx-subagents.test.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fixture, deps, stage, pane, mountSubagents, assistant, toolUse, toolResult, handback } from "./support/subagents-kit.js";
import { tookLabel, relativeText, storedSections } from "../mods/sh-subagents/subagents-model.js";

const CWD = "/fakehome/work/app";
const SECTIONS = "slate-herdr.sections.subagents";
const long = `${CWD}/src/${"deep/".repeat(50)}end.js`; // over 160 characters
const result = Array.from({ length: 40 }, (_, i) => `result line ${i + 1}`).join("\n");

async function open(t, { wide = true } = {}) {
  const start = Date.now();
  const fx = fixture(), d = deps(fx);
  d.terminal("T1", { pid: 4242, cwd: CWD });
  const sess = fx.session({ pid: 4242, sessionId: "s1", cwd: CWD, startedAt: start - 3_600_000 });
  const at = start - 100_000;
  fx.subagent(sess, "w1", { meta: { description: "Works now" }, metaMs: start - 5000, logMs: start - 5000,
    lines: [assistant({ id: "m1", at, content: [toolUse("t1", "Grep", { pattern: "needle" })] })] });
  fx.subagent(sess, "f1", { meta: { description: "Came back", finished: true }, metaMs: at, logMs: at, lines: [
    assistant({ id: "m1", at, content: [toolUse("t1", "Read", { file_path: long })] }), toolResult({ toolUseId: "t1", at: at + 400 }),
    assistant({ id: "m2", at, content: [toolUse("t2", "Bash", { command: "npm test" })] }), toolResult({ toolUseId: "t2", at: at + 71_000, error: true }),
    assistant({ id: "m3", at, content: [handback("t3", result)] })] });
  const w = await stage({ fx, deps: d, start });
  t.after(() => { w.close(); fx.remove(); });
  w.setPanes([pane({ pane: "p1", terminal: "T1", cwd: CWD })]);
  w.setFocus("T1");
  const setWide = (on) => { w.state.layout.children.find((c) => c.id === "work").hidden = on; };
  setWide(wide);
  const m = await mountSubagents(w);
  const settle = async () => { m.draw(); await w.idle(); m.draw(); };
  await settle();
  assert.ok(await m.until(() => m.list("sub-working") !== null, 3000), "the Working list");
  const click = async (id) => { m.click(m.byId(id)); await settle(); };
  const press = async (list, key) => { m.press(list, key); await settle(); };
  const steps = () => m.keys("sub-steps").map((k) => m.texts(m.row("sub-steps", k)));
  const has = (text) => m.texts().includes(text);
  const finish = () => fx.subagent(sess, "w1", { meta: { description: "Works now", finished: true }, noLog: true });
  return { w, m, click, press, steps, has, finish, settle, setWide, errors: () => assert.deepEqual(w.errors.map(String), []) };
}
const markdownIn = (n) => (n && typeof n === "object" && "kids" in n ? [...(n.kind === "text-view" ? [n.arg.markdown] : []), ...n.kids.flatMap(markdownIn)] : []);

test("nothing pressed: both lists and words at the right", async (t) => {
  const v = await open(t);
  assert.ok(v.has("Working · 1") && v.has("Finished · 1"));
  assert.ok(v.has("Press a subagent to see its steps"));
  v.errors();
});

test("a finished subagent opens on its whole result; its steps are in the other tab, with how long each took", async (t) => {
  const v = await open(t);
  await v.click("finished");
  const writes = v.w.sets.filter(([k]) => k === SECTIONS).length;
  await v.press("sub-finished", "f1");
  assert.ok(await v.m.until(() => v.m.byId("sub-result") !== null, 3000));
  assert.match(markdownIn(v.m.byId("sub-result")).join(""), /result line 40/);
  assert.ok(!v.has("Show all"));
  assert.ok(v.m.list("sub-finished"), "the list stays");
  assert.equal(v.w.sets.filter(([k]) => k === SECTIONS).length, writes, "a press moves no section");
  await v.click("sub-tab-steps");
  assert.equal(v.m.byId("sub-result"), null);
  const [back, bash, read] = v.steps();
  assert.ok(back[0] === "SubagentHandback" && !back.includes("running"), "a step with no answer does not run once the subagent ended");
  assert.deepEqual(bash, ["Bash", "npm test", "failed", "1 min 11 s"]);
  assert.equal(read.at(-1), "<1 s");
  assert.equal(read[1], long.slice(CWD.length + 1), "whole, and relative to the folder of the session");
  v.errors();
});

test("Only failed keeps the failed steps, and a pressed step shows its whole text until it is pressed again", async (t) => {
  const v = await open(t);
  await v.click("finished");
  await v.press("sub-finished", "f1");
  await v.click("sub-tab-steps");
  await v.click("sub-failed");
  assert.deepEqual(v.steps().map((s) => s[0]), ["Bash"]);
  await v.press("sub-steps", "t2");
  assert.deepEqual(v.m.texts(v.m.byId("sub-step-text")), ["Bash: npm test"]);
  await v.press("sub-steps", "t2");
  assert.equal(v.m.byId("sub-step-text"), null);
  await v.click("sub-failed");
  assert.equal(v.steps().length, 3);
  await v.press("sub-steps", "t1");
  assert.deepEqual(v.m.texts(v.m.byId("sub-step-text")), [`Read: ${long}`], "as it was written, with its folder");
  v.errors();
});

test("a Working subagent opens on its steps, has no result yet, and a second press keeps it", async (t) => {
  const v = await open(t);
  await v.press("sub-working", "w1");
  assert.ok(await v.m.until(() => v.m.list("sub-steps") !== null, 3000));
  assert.equal(v.steps()[0].at(-1), "running");
  assert.ok(v.m.texts().some((s) => s.startsWith("Working · general-purpose")), "the state in words");
  assert.equal(v.m.byId("sub-failed"), null, "no filter with nothing failed");
  await v.click("sub-tab-result");
  assert.ok(v.has("No result yet"));
  await v.press("sub-working", "w1");
  assert.ok(v.has("No result yet"), "still selected, on the same tab");
  v.errors();
});

test("a subagent that ends while its steps are open keeps the Steps tab", async (t) => {
  const v = await open(t);
  await v.press("sub-working", "w1");
  assert.ok(await v.m.until(() => v.m.list("sub-steps") !== null, 3000));
  v.finish();
  v.w.clock.advance(2000);
  await v.w.pass(v.w.waiting.length, { advance: false });
  assert.ok(await v.m.until(() => v.has("Finished · 2"), 3000), "it ended");
  assert.ok(v.m.list("sub-steps") && !v.m.byId("sub-result"));
  v.errors();
});

test("the steps of another subagent, and the filter, start at the newest one; a cycle keeps the place", async (t) => {
  const v = await open(t);
  // The stub gives one handle to everybody, so a mark takes its place: gone = a new handle, at the top.
  const mark = {}, handles = v.m.view.handles;
  const kept = () => handles.steps === mark;
  await v.click("finished");
  handles.steps = mark;
  await v.press("sub-finished", "f1");
  assert.ok(!kept(), "another subagent");
  await v.click("sub-tab-steps");
  handles.steps = mark;
  v.w.clock.advance(2000);
  await v.w.pass(v.w.waiting.length, { advance: false });
  await v.press("sub-steps", "t2");
  assert.ok(kept(), "a cycle and a pressed step");
  await v.click("sub-failed");
  assert.ok(!kept(), "the filter");
  v.errors();
});

test("Copy result copies all of it", async (t) => {
  const v = await open(t);
  await v.click("finished");
  await v.press("sub-finished", "f1");
  await v.click("sub-copy");
  assert.deepEqual(v.w.clipboard, [result]);
});

test("the width changes with a subagent selected: the selection stays both ways", async (t) => {
  const v = await open(t, { wide: false });
  await v.press("sub-working", "w1");
  assert.ok(v.m.byId("sub-back") && v.m.list("sub-steps") && !v.m.list("sub-working"), "narrow: the detail alone");
  v.setWide(true);
  await v.settle();
  assert.ok(v.m.list("sub-working") && v.m.list("sub-steps"), "wide: both");
  assert.equal(v.m.byId("sub-back"), null, "nothing to go back to");
  v.setWide(false);
  await v.settle();
  assert.ok(v.m.byId("sub-back") && v.m.list("sub-steps"));
  v.errors();
});

test("tookLabel and relativeText", () => {
  assert.deepEqual([null, -5, 999, 1000, 59_999, 60_000, 71_000, 3_600_000, 3_720_000].map(tookLabel), ["<1 s", "<1 s", "<1 s", "1 s", "59 s", "1 min", "1 min 11 s", "1 h", "1 h 2 min"]);
  assert.equal(relativeText("cat /a/b/c.js /a/bc/d", "/a/b"), "cat c.js /a/bc/d");
  assert.equal(relativeText("cat /a/b", null), "cat /a/b");
  assert.equal(relativeText("cat /a/b", "/"), "cat /a/b");
  // A target is never dropped, and a path that only holds the folder is another path.
  for (const same of ["rm -rf /w/app/", "rm -rf /w/app/ && ls", 'rm -rf "/w/app/"', "cat /private/w/app/a.js", "ls /w/app;", "ls /w/app//"]) assert.equal(relativeText(same, "/w/app"), same);
  assert.equal(relativeText("cp /w/app/a /bak/w/app/a", "/w/app"), "cp a /bak/w/app/a");
  assert.equal(relativeText("x --in=/w/app/a '/w/app/b c'", "/w/app/"), "x --in=a 'b c'");
  assert.equal(relativeText("cat /w/a+p/x /w/aap/x", "/w/a+p"), "cat x /w/aap/x", "the folder is text, not a pattern");
});

test("a record from before the detail: Steps maximized gives the lists back as they were, and a plain one keeps its sections", () => {
  const old = { v: 1, sizes: { working: 300, finished: 150 }, collapsed: ["working", "finished"], hidden: [], max: "steps", before: { sizes: { working: 220 }, collapsed: ["finished", "steps"] }, epoch: 4 };
  const { collapsed, max, sizes } = storedSections(old);
  assert.deepEqual([collapsed, max, sizes.working], [["finished"], null, 220]);
  assert.equal(storedSections(old).epoch, 5, "a new group, so the sizes apply");
  assert.deepEqual(storedSections({ ...old, max: null, before: null, collapsed: ["steps"] }).collapsed, []);
  assert.deepEqual(storedSections({ ...old, before: null }).max, null);
  assert.deepEqual(storedSections(undefined).collapsed, ["finished"]);
});

test("an empty list of steps says why, and never that nothing was done when the transcript was not read", async (t) => {
  await open(t); // the fake runtimes are there once a view is mounted
  const { detailModel } = await import("../mods/sh-subagents/subagents-detail-view.js");
  const none = (row, detail) => detailModel({ id: "a", state: "finished", size: 500, ...row }, { title: "A" }, detail, 0, { tab: "steps" }).none;
  const at = (offset, over) => ({ steps: [], offset, stuckAt: null, failed: false, ...over });
  assert.equal(none({}, at(500)), "This subagent took no step");
  assert.equal(none({ size: 0 }, undefined), "This subagent took no step");
  for (const [row, detail] of [[{}, at(0, { failed: true })], [{}, at(0, { stuckAt: 500 })], [{ size: null }, undefined]]) assert.equal(none(row, detail), "Can't read this transcript");
  assert.equal(none({}, undefined), "Loading…");
  assert.equal(none({}, at(200)), "Loading…");
  assert.equal(none({ state: "working" }, undefined), "Loading…");
  assert.equal(none({ state: "working" }, at(0, { stuckAt: 500 })), "No steps yet");
});
