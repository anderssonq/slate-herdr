// R155 (Opus review of the D5 code): the fixes of mods/sh-replace, on real files and real programs with the host of tests/support/replace-kit.js.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import {
  cleanScratch, dialogScene, dialogFor, execFileSync, fileHost, join, liveKit, mountDialog, noStale, put, readText, runner, scratch, stamped, wait, world,
} from "./support/replace-kit.js";

after(cleanScratch);

const tick = () => new Promise((resolve) => { setImmediate(resolve); });
const writesStarted = async (host, n) => { while (host.calls.writes.length < n) await tick(); };
const replaced = (d) => d.settle((m) => m.said(/^Replaced \d+ match/));
const rowTexts = (d, id) => d.k.texts(d.need(id));

// ---- 1: .git in the real path of the root ----

const gitFiles = (dir) => { put(dir, ".git/config", "url = foo\n"); put(dir, ".git/packed-refs", "abc refs/heads/foo\n"); };

test("R155 a root that IS a .git folder, is below one, or reaches one through a link: nothing can be changed and the review says why", async () => {
  for (const spell of [(d) => join(d, ".git"), (d) => { put(d, ".git/sub/x.txt", "foo\n"); return join(d, ".git/sub"); }, (d) => { const via = join(scratch("via"), "plain"); execFileSync("/bin/ln", ["-s", join(d, ".git"), via]); return via; }]) {
    const dir = scratch("gitroot");
    gitFiles(dir);
    const root = spell(dir), before = world(dir), host = fileHost();
    const d = await dialogFor(await liveKit({ root, host }), root);
    assert.ok(await d.settle((m) => m.node("replace-run")), JSON.stringify(d.words()));
    assert.ok(!d.ids().some((id) => id.startsWith("check-")), JSON.stringify(d.ids()));
    assert.ok(d.said("inside a .git folder"));
    assert.ok(d.dim("replace-run"));
    assert.match(d.tooltip("replace-run"), /cannot be changed/);
    d.press("replace-run");
    await d.idle();
    assert.deepEqual(host.calls.writes, []);
    assert.deepEqual(world(dir), before);
  }
});

test("R155 the write looks at the real path of the root again: a plan and a way back with a root inside .git write nothing", async () => {
  const dir = scratch("gitrun");
  gitFiles(dir);
  const root = join(dir, ".git"), before = world(dir), host = fileHost(), { replaceFiles, undoLast } = await runner();
  const files = stamped(root, [{ path: "config", matches: [{ path: "config", line: 1, text: "url = foo", start: 6, end: 9, to: "bar" }] }]);
  const out = await replaceFiles(host.io, { root, files });
  assert.deepEqual([out.written, out.skipped], [[], [{ path: "config", reason: "inside a .git folder" }]]);
  const back = await undoLast(host.io, { root, files: [{ path: "config", before: "x", after: "url = foo\n" }] });
  assert.equal(back.skipped[0]?.reason, "inside a .git folder");
  assert.deepEqual(world(dir), before);
});

// ---- 2: Undo and Replace exclude each other ----

test("R155 no replace starts while files are put back, also when the dialog of the Undo was closed; after it ended the replace runs", async () => {
  const s = await dialogScene({ "a.txt": "foo\n", "b.txt": "foo\n", "c.txt": "foo\n" });
  s.d.press("replace-run");
  assert.ok(await replaced(s.d));
  const u = await mountDialog(s.k, { props: { undo: true } });
  const gate = s.host.hold((p) => p.endsWith("/a.txt"));
  u.press("replace-undo");
  await gate.arrived;
  await u.close();
  const next = await dialogFor(s.k, s.dir, { query: "bar", to: "QQ" });
  assert.ok(await next.settle((m) => m.node("replace-run")));
  const writes = s.host.calls.writes.length;
  next.press("replace-run");
  await wait(150);
  next.draw();
  assert.equal(s.host.calls.writes.length, writes, "the replace did not start");
  assert.ok(next.said(/is running/), JSON.stringify(next.words()));
  assert.ok(next.node("replace-run"), "the review is still there");
  gate.release();
  assert.ok(await next.settle(() => readText(s.dir, "c.txt") === "foo\n"));
  await next.idle();
  assert.deepEqual(world(s.dir), s.start, "the Undo went on to its end");
  next.press("replace-run");
  assert.ok(await replaced(next), "free again");
  noStale(s.d, u, next);
});

test("R155 no Undo starts in any copy while a replace or another Undo runs", async () => {
  const s = await dialogScene({ "a.txt": "foo\n" });
  s.d.press("replace-run");
  assert.ok(await replaced(s.d));
  const one = await mountDialog(s.k, { props: { undo: true } }), two = await mountDialog(s.k, { props: { undo: true } });
  const gate = s.host.hold(() => true);
  one.press("replace-undo");
  await gate.arrived;
  const writes = s.host.calls.writes.length;
  two.press("replace-undo");
  await wait(150);
  two.draw();
  assert.equal(s.host.calls.writes.length, writes);
  assert.ok(two.said(/is running/), JSON.stringify(two.words()));
  gate.release();
  assert.ok(await one.settle((m) => m.said("Put back 1 file.")));
  assert.deepEqual(world(s.dir), s.start);
});

// ---- 3 and 4: what a row draws ----

test("R155 a row draws at most 60 characters of the old text, then \"…\"; the new text is there; the file gets the whole change", async () => {
  const s = await dialogScene({ "a.txt": `${"x".repeat(300)}foo tail\n`, "b.txt": `${"x".repeat(57)}foo\n`, "c.txt": `${"😀".repeat(50)}foo\n` }, { query: "(?:x|😀)+foo", to: "new", regex: true });
  assert.deepEqual(s.d.struck().sort(), [`${"x".repeat(60)}…`, `${"x".repeat(57)}foo`, `${"😀".repeat(30)}…`].sort());
  for (const id of ["check-match:a.txt:1:0", "check-match:b.txt:1:0"]) assert.ok(rowTexts(s.d, id).includes("new"), id);
  s.d.press("replace-run");
  assert.ok(await replaced(s.d));
  assert.equal(readText(s.dir, "a.txt"), "new tail\n");
});

test("R155 direction, zero-width and control characters are visible in the old text, the new text and the line; what is written keeps them", async () => {
  const s = await dialogScene({ "a.txt": "a‮b​ foo⁦x\u0007\r z﻿\u0085\n" }, { query: "foo.x", to: "n‮txt‏", regex: true });
  const texts = rowTexts(s.d, "check-match:a.txt:1:5");
  assert.ok(texts.includes("foo⟨U+2066⟩x"), JSON.stringify(texts));
  assert.ok(texts.includes("n⟨U+202E⟩txt⟨U+200F⟩"), JSON.stringify(texts));
  assert.ok(texts.includes("a⟨U+202E⟩b⟨U+200B⟩ "), JSON.stringify(texts));
  assert.ok(texts.includes("␇␍ z⟨U+FEFF⟩⟨U+0085⟩"), JSON.stringify(texts));
  for (const text of texts) assert.doesNotMatch(text, /[\u0000-\u001F\u007F-\u009F​-‏‪-‮⁦-⁩﻿]/);
  s.d.press("replace-run");
  assert.ok(await replaced(s.d));
  assert.equal(readText(s.dir, "a.txt"), "a‮b​ n‮txt‏\u0007\r z﻿\u0085\n");
});

test("R155 many marks cannot push the new text out either: the drawn old text and the line before it stay short", async () => {
  const s = await dialogScene({ "a.txt": `${"​".repeat(80)}${"‮".repeat(80)}foo\n` }, { query: "‮+foo", to: "new", regex: true });
  const texts = rowTexts(s.d, "check-match:a.txt:1:80");
  assert.ok(texts.includes("new"));
  assert.ok(texts.every((text) => text.length <= 61), JSON.stringify(texts));
});

// ---- 5: a write that never answers ----

test("R155 a write that never answers: after Stop, Escape and a Close button close the dialog; what was written is in the way back", async () => {
  for (const how of ["escape", "button"]) {
    const s = await dialogScene({ "a.txt": "foo\n", "b.txt": "foo\n", "c.txt": "foo\n" });
    let n = 0;
    s.host.hooks.neverOn = () => n++ === 1;
    s.d.press("replace-run");
    await writesStarted(s.host, 2);
    s.d.key("escape");
    assert.equal(s.d.closedByIt(), false, "before Stop, Escape does nothing");
    s.d.press("replace-stop");
    if (how === "escape") s.d.key("escape"); else s.d.press("replace-leave");
    assert.ok(s.d.closedByIt(), how);
    await s.d.close();
    const u = await mountDialog(s.k, { props: { undo: true } });
    u.press("replace-undo");
    assert.ok(await u.settle((m) => m.said("Put back 1 file.")), JSON.stringify(u.words()));
    assert.deepEqual(world(s.dir), s.start);
  }
});

// This one leaves an Undo that never ends, and with it the one-run lock: it is the last test that writes.
test("R155 an Undo whose write never answers: Escape and a Close button close the dialog", async () => {
  const s = await dialogScene({ "a.txt": "foo\n" });
  s.d.press("replace-run");
  assert.ok(await replaced(s.d));
  s.host.hooks.neverOn = () => true;
  s.d.press("replace-undo");
  await writesStarted(s.host, 2);
  s.d.draw();
  assert.ok(s.d.node("replace-leave"), JSON.stringify(s.d.ids()));
  s.d.key("escape");
  assert.ok(s.d.closedByIt());
});

// ---- 6: an answer of stat that is not complete ----

test("R155 an answer of stat with missing fields is no answer: the review ends and the file is listed apart; the write skips it", async () => {
  for (const line of ["garbage", "Regular File\tx", "Regular File\t1\t-rw-r--r--\t1\t", "Regular File\t1\t-rw-r--r--\t1.5\t1 2 3"]) {
    const dir = scratch("stat"), host = fileHost();
    put(dir, "a.txt", "foo\n");
    const plan = { root: dir, files: stamped(dir, [{ path: "a.txt", matches: [{ path: "a.txt", line: 1, text: "foo", start: 0, end: 3, to: "bar" }] }]) };
    host.hooks.afterExec = (program, args, out) => (program.endsWith("stat") ? { ...out, stdout: `${line}\n` } : out);
    const d = await dialogFor(await liveKit({ root: dir, host }), dir);
    assert.ok(await d.settle((m) => m.node("apart:a.txt"), 3000), `${JSON.stringify(line)}: ${JSON.stringify(d.words())}`);
    noStale(d);
    const { replaceFiles } = await runner();
    assert.deepEqual((await replaceFiles(host.io, plan)).written, []);
    assert.deepEqual(host.calls.writes, []);
  }
});

test("R155 when stat does not say which file has unsaved edits, every file may be the one: nothing is written", async () => {
  const dir = scratch("statid"), host = fileHost();
  put(dir, "a.txt", "foo\n");
  const other = put(dir, "other.txt", "x\n");
  const plan = { root: dir, files: stamped(dir, [{ path: "a.txt", matches: [{ path: "a.txt", line: 1, text: "foo", start: 0, end: 3, to: "bar" }] }]) };
  host.hooks.afterExec = (program, args, out) => (args[0] === "-L" ? { ...out, stdout: "\n" } : out);
  const { replaceFiles } = await runner();
  const out = await replaceFiles({ ...host.io, unsaved: () => ({ path: other }) }, plan);
  assert.match(out.skipped[0]?.reason ?? "", /unsaved/);
  assert.deepEqual(host.calls.writes, []);
});
