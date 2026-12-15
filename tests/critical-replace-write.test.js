// AC-D5-REV-3, WR-1, WR-2, WR-3 and UNDO-1 [critical: data] on REAL files in scratch folders. The host is tests/support/replace-kit.js `fileHost`:
// exec is real (real ripgrep), readTextFile and writeTextFile behave as R150 says (it OVERWRITES a 444 file, it CUTS a hard link, it follows a
// symlink, it keeps the mode, it refuses a file that is not `expected`, text over 1 MiB and a folder with no write permission).
// After every run the bytes, mode and link count of EVERY file in the folder (folders and links too) are compared with the state just before
// the press; only the files that were really written may differ, and each of them must hold exactly the reference text.
// Shapes: see the header of tests/support/replace-kit.js.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import {
  scratch, cleanScratch, put, hard, link, world, without, hexOf, fileHost, rgFind, planOf, runner, readText, readBytes, writeExecs, stamped, stampOf, lockFile, aclFile, worldStrict, join, utimesSync, symlinkSync, execFileSync, wait, chmodSync, unlinkSync, writeFileSync,
  rmSync, existsSync, mkdirSync, renameSync, dirname, dialogScene, noStale,
} from "./support/replace-kit.js";

after(cleanScratch);
const CHANGED = "Changed since the search.";
const FOO = "foo line\nfoo foo\nx\n";

// One run of the press: files -> search (real rg) -> `between` changes the world -> replaceFiles. Returns everything to look at.
async function attempt({ files, between, request = { query: "foo", to: "bar" }, pick, hostOpts, io = {}, plan: planFn }) {
  const dir = scratch("write");
  for (const [rel, spec] of Object.entries(files)) put(dir, rel, spec?.data ?? spec, spec?.mode ?? 0o644);
  const host = fileHost(hostOpts);
  const { parsed } = await rgFind(host, dir, request);
  const plan = planFn ? planFn(dir, parsed) : planOf(dir, parsed, pick);
  const searched = world(dir);
  between?.(dir, host, plan);
  const s1 = worldStrict(dir);
  const { replaceFiles } = await runner();
  const outcome = await replaceFiles({ ...host.io, ...io }, plan);
  const s2 = worldStrict(dir);
  const changed = Object.keys(s2).filter((k) => JSON.stringify(s2[k]) !== JSON.stringify(s1[k]));
  assert.deepEqual(writeExecs(host), [], "only READ programs are run (every other one counts as a write)");
  for (const c of host.calls.execs) assert.equal("on" in c.opts, false);
  return { dir, host, parsed, plan, searched, s1, s2, outcome, changed, replaceFiles };
}
// Every file of the plan is in exactly one of written / skipped (WR-3).
const accounted = (r) => {
  const names = r.plan.files.map((f) => f.path).sort();
  const got = [...r.outcome.written.map((w) => w.path), ...r.outcome.skipped.map((s) => s.path)].sort();
  assert.deepEqual(got, names, "every file is named once, written or not");
};
const reason = (r, path) => r.outcome.skipped.find((s) => s.path === path)?.reason ?? null;
const fresh = (r, ...paths) => assert.deepEqual(without(r.s2, paths), without(r.s1, paths), "every other file: bytes, mode and links as before");

// ---------------------------------------------------------------- WR-1: what is written ----------------------------------------------------------------

test("AC-D5-WR-1 the press writes the checked matches of every file and nothing else: bytes, mode and link count of every other file are as before", async () => {
  const r = await attempt({
    files: { "a.txt": FOO, "sub dir/b.txt": "one foo\r\ntwo\r\nfoo", "c.txt": "nothing here\n", "exec.sh": { data: "foo\n", mode: 0o755 }, "keep/deep/d.txt": "foo\n", "-lead.txt": "foo foo\n" },
    pick: (m) => !(m.path === "a.txt" && m.line === 2 && m.start === 4),
  });
  accounted(r);
  assert.deepEqual(r.outcome.skipped, []);
  assert.equal(r.outcome.stopped, false);
  assert.deepEqual(r.outcome.written.map((w) => [w.path, w.count]).sort(), [["-lead.txt", 2], ["a.txt", 2], ["exec.sh", 1], ["keep/deep/d.txt", 1], ["sub dir/b.txt", 2]]);
  assert.equal(readText(r.dir, "a.txt"), "bar line\nbar foo\nx\n", "the unchecked match stays");
  assert.equal(readText(r.dir, "sub dir/b.txt"), "one bar\r\ntwo\r\nbar", "CRLF and no newline at the end stay");
  assert.equal(readText(r.dir, "-lead.txt"), "bar bar\n");
  assert.equal(r.s2["exec.sh"].mode, 0o755, "the mode is kept");
  fresh(r, "a.txt", "sub dir/b.txt", "exec.sh", "keep/deep/d.txt", "-lead.txt");
  assert.deepEqual(r.changed.filter((p) => !r.outcome.written.some((w) => w.path === p)), [], "only written files differ");
  for (const w of r.host.calls.writes) assert.ok(w.path.startsWith(`${r.dir}/`) && typeof w.expected === "string", "an absolute path in the folder and the text just read as `expected`");
});

test("AC-D5-WR-1 the write is writeTextFile(path, new, the text that was read): `expected` is what was on disk the moment before, byte for byte", async () => {
  const r = await attempt({ files: { "a.txt": "﻿foo\r\nbar", "b.txt": "café foo \u{1F600}\n" } });
  assert.equal(r.host.calls.writes.length, 2);
  const was = { "a.txt": "\uFEFFfoo\r\nbar", "b.txt": "caf\u00e9 foo \u{1F600}\n" };
  for (const w of r.host.calls.writes) assert.equal(w.expected, was[w.path.slice(r.dir.length + 1)], w.path);
  assert.equal(readBytes(r.dir, "a.txt").toString("hex"), hexOf("﻿bar\r\nbar"), "the BOM bytes ef bb bf stay");
});

test("AC-D5-WR-1 a file changed after the search: the whole file is skipped with \"Changed since the search.\"; the others go on", async () => {
  const cases = {
    "the line of the match changed": (d) => writeFileSync(join(d, "a.txt"), "foo line\nfoo fo0\nx\n"),
    "a line was added on top (everything moved down by one)": (d) => writeFileSync(join(d, "a.txt"), `new\n${FOO}`),
    "a line above was deleted": (d) => writeFileSync(join(d, "a.txt"), "foo foo\nx\n"),
    "the file was emptied": (d) => writeFileSync(join(d, "a.txt"), ""),
    "only the second match of a line is gone": (d) => writeFileSync(join(d, "a.txt"), "foo line\nfoo fo\nx\n"),
    "the line ends differently now (CRLF)": (d) => writeFileSync(join(d, "a.txt"), FOO.replaceAll("\n", "\r\n")),
    "a space was added at the end of a matching line": (d) => writeFileSync(join(d, "a.txt"), "foo line \nfoo foo\nx\n"),
    "the file became shorter than the line number": (d) => writeFileSync(join(d, "a.txt"), "foo line\n"),
  };
  for (const [what, change] of Object.entries(cases)) {
    const r = await attempt({ files: { "a.txt": FOO, "b.txt": "foo\n" }, between: change });
    accounted(r);
    assert.equal(reason(r, "a.txt"), CHANGED, what);
    assert.deepEqual(r.outcome.written.map((w) => w.path), ["b.txt"], what);
    assert.equal(readText(r.dir, "b.txt"), "bar\n");
    fresh(r, "b.txt");
  }
});

test("AC-D5-WR-1 (R153-1) ANY edit of the file since the review skips it, also one in other lines, a touch with the same bytes, or a new file of the same name; the others go on", async () => {
  const cases = {
    "a later line was edited (the matched lines are still there)": (d) => writeFileSync(join(d, "a.txt"), "foo\nlater edited by a person\n"),
    "a line was added below": (d) => writeFileSync(join(d, "a.txt"), "foo\nlater\nmore\n"),
    "the same bytes written again (only the time of change moved)": (d) => { const now = new Date(Date.now() + 5000); utimesSync(join(d, "a.txt"), now, now); },
    "the same bytes, an older time of change": (d) => { const old = new Date(1000000000000); utimesSync(join(d, "a.txt"), old, old); },
    "replaced by a new file of the same name and the same text (new inode)": (d) => { rmSync(join(d, "a.txt")); put(d, "a.txt", "foo\nlater\n"); },
    "replaced by a copy with the same size": (d) => { rmSync(join(d, "a.txt")); put(d, "a.txt", "foo\nlatex\n"); },
    "a new file with the same bytes, size and time of change (only the inode is new)": (d) => {
      renameSync(join(d, "a.txt"), join(d, "a.old"));
      put(d, "a.txt", "foo\nlater\n");
      execFileSync("/usr/bin/touch", ["-r", join(d, "a.old"), join(d, "a.txt")]);
      rmSync(join(d, "a.old"));
    },
  };
  for (const [what, change] of Object.entries(cases)) {
    const r = await attempt({ files: { "a.txt": "foo\nlater\n", "b.txt": "foo\n" }, between: change });
    accounted(r);
    assert.equal(reason(r, "a.txt"), CHANGED, what);
    assert.deepEqual(r.outcome.written.map((w) => w.path), ["b.txt"], what);
    assert.equal(readText(r.dir, "b.txt"), "bar\n");
    assert.deepEqual(r.host.calls.writes.map((w) => w.path.slice(-5)), ["b.txt"], `${what}: no write was tried on it`);
  }
});

test("AC-D5-WR-1 (R153-1) the stamp of the review is the proof: a plan file with no stamp, or one that is not the file now, is skipped", async () => {
  const none = await attempt({ files: { "a.txt": "foo\n", "b.txt": "foo\n" }, plan: (dir, p) => ({ root: dir, files: p.matches.map((m) => ({ path: m.path, matches: [m] })) }) });
  assert.deepEqual(none.outcome.written, [], "no stamp: nothing is written");
  assert.deepEqual(none.changed, []);
  const wrong = await attempt({
    files: { "a.txt": "foo\n", "b.txt": "foo\n" },
    plan: (dir, p) => ({ root: dir, files: planOf(dir, p).files.map((f) => ({ ...f, stamp: f.path === "a.txt" ? stampOf(join(dir, "b.txt")) : f.stamp })) }),
  });
  assert.deepEqual(wrong.outcome.written.map((w) => w.path), ["b.txt"], "the stamp of ANOTHER file is not this one");
  assert.equal(reason(wrong, "a.txt"), CHANGED);
});

test("AC-D5-WR-1 (R153-1) right before the write the text is read and the file is looked at again: a change after the read, or a look that fails, skips the file", async () => {
  const once = (host, act) => { host.hooks.afterRead = (p) => { if (p.endsWith("/a.txt")) { host.hooks.afterRead = null; act(p, host); } }; };
  const races = {
    "an edit of the matched line after the read": (d, host) => once(host, (p) => writeFileSync(p, "foo typed over by a person\nmore\n")),
    "an edit of another line after the read": (d, host) => once(host, (p) => writeFileSync(p, "foo\nmore, a person added this\n")),
    "a touch after the read": (d, host) => once(host, (p) => { const t = new Date(Date.now() + 9000); utimesSync(p, t, t); }),
    "the look after the read fails (no answer)": (d, host) => once(host, (p, h) => { h.breakLooks = "reject"; }),
    "the look after the read fails (an error code)": (d, host) => once(host, (p, h) => { h.breakLooks = "code"; }),
  };
  for (const [what, between] of Object.entries(races)) {
    const r = await attempt({ files: { "a.txt": "foo\nmore\n" }, between });
    accounted(r);
    assert.deepEqual(r.outcome.written, [], what);
    assert.ok(reason(r, "a.txt"), what);
    assert.equal(r.host.calls.writes.length, 0, `${what}: no write was tried`);
  }
});

test("AC-D5-WR-1 (R153-1) a change in the last instant, after the last look and before the write: the host refuses (compare-and-swap), nothing is retried, the later edit survives", async () => {
  const edits = {
    "of the matched line": "foo, typed by a person in the last instant\nmore\n",
    "of another line": "foo\nmore, typed by a person in the last instant\n",
  };
  for (const [what, text] of Object.entries(edits)) {
    const r = await attempt({
      files: { "a.txt": "foo\nmore\n", "b.txt": "foo\n" },
      between: (d, host) => { host.hooks.onWrite = (call) => { if (call.path.endsWith("/a.txt")) { host.hooks.onWrite = null; writeFileSync(call.path, text); } }; },
    });
    accounted(r);
    assert.equal(readText(r.dir, "a.txt"), text, `an edit ${what} survives`);
    assert.ok(reason(r, "a.txt"), what);
    assert.equal(r.host.calls.writes.filter((w) => w.path.endsWith("/a.txt")).length, 1, `${what}: the write is not tried again with a new \`expected\``);
    assert.equal(readText(r.dir, "b.txt"), "bar\n");
  }
});

test("AC-D5-WR-2 (R153-5) when the look at a file itself fails (the program cannot run, or answers with an error) the file is skipped, never written", async () => {
  for (const mode of ["reject", "code"]) {
    const r = await attempt({ files: { "a.txt": "foo\n", "sub/b.txt": "foo\n" }, between: (d, host) => { host.breakLooks = mode; } });
    accounted(r);
    assert.deepEqual(r.outcome.written, [], mode);
    assert.equal(r.outcome.skipped.length, 2);
    assert.ok(r.outcome.skipped.every((s) => s.reason.length > 3));
    assert.deepEqual(r.changed, []);
    assert.deepEqual(r.host.calls.writes, [], mode);
  }
});

test("AC-D5-WR-1 a file deleted after the search is skipped and NOT created again; nothing else changes", async () => {
  const r = await attempt({ files: { "a.txt": FOO, "b.txt": "foo\n" }, between: (d) => unlinkSync(join(d, "a.txt")) });
  accounted(r);
  assert.ok(reason(r, "a.txt"));
  assert.equal(existsSync(join(r.dir, "a.txt")), false);
  assert.equal(readText(r.dir, "b.txt"), "bar\n");
  fresh(r, "b.txt");
});

test("AC-D5-WR-1 the same match twice on a line, matches that touch, a replacement that holds the query and `$` in plain text, end to end on disk", async () => {
  const cases = [
    ["foo foo foo\n", { query: "foo", to: "$1 foo $$" }, "$1 foo $$ $1 foo $$ $1 foo $$\n"],
    ["aaa\n", { query: "a", to: "aa" }, "aaaaaa\n"],
    ["foofoofoo\n", { query: "foo", to: "foofoo" }, "foofoofoofoofoofoo\n"],
    ["a foo\r\nb foo\r\nc foo\n", { query: "foo.*", to: "X", regex: true }, "a X\nb X\nc X\n"],
    ["x foo y\n", { query: "f(o)(o)", to: "[$2$1|${1}|$$]", regex: true }, "x [oo|o|$] y\n"],
    ["﻿foo\nno newline foo", { query: "foo", to: "" }, "﻿\nno newline "],
    ["\u{1F600}é ſ foo 日本 foo", { query: "foo", to: "é" }, "\u{1F600}é ſ é 日本 é"],
    ["a\rb foo c foo\n", { query: "foo", to: "Z" }, "a\rb Z c Z\n"],
  ];
  for (const [text, request, want] of cases) {
    const r = await attempt({ files: { "a.txt": text }, request });
    assert.equal(readBytes(r.dir, "a.txt").toString("hex"), hexOf(want), JSON.stringify([text, request]));
  }
});

test("AC-D5-WR-1 names with spaces, accents, a newline and a leading dash are written whole; a name in two cases is written once", async () => {
  const names = ["sp ace.txt", "café.txt", "-dash.txt", "-dir/in side.txt", "new\nline.txt"];
  const files = Object.fromEntries(names.map((n) => [n, "a a\n"]));
  const r = await attempt({ files, request: { query: "a", to: "bb" } });
  for (const n of names) assert.equal(readText(r.dir, n), "bb bb\n", JSON.stringify(n));
  assert.deepEqual(r.outcome.skipped, []);
  // Two names for one file on a case-insensitive disk (or a missing one on a case-sensitive disk): never two applications.
  const two = await attempt({
    files: { "Dir/File.txt": "a\n" }, request: { query: "a", to: "aa" },
    plan: (dir, parsed) => ({ root: dir, files: stamped(dir, [{ path: "Dir/File.txt", matches: parsed.matches }, { path: "DIR/FILE.TXT", matches: parsed.matches }]) }),
  });
  assert.equal(readText(two.dir, "Dir/File.txt"), "aa\n");
  accounted(two);
});

test("AC-D5-WR-1 the same file twice in one plan, or the same match twice, is never applied twice", async () => {
  const dup = await attempt({ files: { "a.txt": "a\nb a\n" }, request: { query: "a", to: "aa" }, plan: (dir, p) => ({ root: dir, files: stamped(dir, [{ path: "a.txt", matches: p.matches }, { path: "a.txt", matches: p.matches }]) }) });
  assert.equal(readText(dup.dir, "a.txt"), "aa\nb aa\n");
  const twin = await attempt({ files: { "a.txt": "a\nb a\n" }, request: { query: "a", to: "aa" }, plan: (dir, p) => ({ root: dir, files: stamped(dir, [{ path: "a.txt", matches: [...p.matches, p.matches[0]] }]) }) });
  assert.ok(["a\nb a\n", "aa\nb aa\n"].includes(readText(twin.dir, "a.txt")), "refused or applied once, never doubled");
  assert.equal(dup.host.calls.writes.filter((w) => w.done).length, 1);
});

test("AC-D5-WR-1 a file that was read but changed before the write (compare-and-swap) is NOT overwritten, and one deleted at that moment is not created", async () => {
  const r = await attempt({ files: { "a.txt": "foo\n", "b.txt": "foo\n", "c.txt": "foo\n" } });
  assert.equal(r.host.calls.writes.length, 3);
  const race = await attempt({
    files: { "a.txt": "foo\nmore\n", "b.txt": "foo\n", "c.txt": "foo\n" },
    between: (dir, host) => {
      host.hooks.afterRead = (path) => {
        if (path.endsWith("/a.txt")) { host.hooks.afterRead = null; writeFileSync(path, "foo WRITTEN BY A PERSON AFTER THE READ\nmore\n"); }
      };
    },
  });
  accounted(race);
  assert.equal(readText(race.dir, "a.txt"), "foo WRITTEN BY A PERSON AFTER THE READ\nmore\n", "the later edit of the matched line survives");
  assert.ok(reason(race, "a.txt"));
  assert.equal(readText(race.dir, "b.txt"), "bar\n");
  const gone = await attempt({
    files: { "a.txt": "foo\n", "b.txt": "foo\n" },
    between: (dir, host) => { host.hooks.afterRead = (path) => { if (path.endsWith("/a.txt")) { host.hooks.afterRead = null; unlinkSync(path); } }; },
  });
  assert.equal(existsSync(join(gone.dir, "a.txt")), false, "not created again");
  assert.ok(reason(gone, "a.txt"));
});

// ---------------------------------------------------------------- WR-2: the reasons are looked at again right before each write ----------------------------------------------------------------

test("AC-D5-WR-2 a file that became read-only after the search is skipped (the host WOULD overwrite it): bytes and mode as before", async () => {
  for (const mode of [0o444, 0o400, 0o555, 0o440]) {
    const r = await attempt({ files: { "a.txt": FOO, "b.txt": "foo\n" }, between: (d) => chmodSync(join(d, "a.txt"), mode) });
    accounted(r);
    assert.match(reason(r, "a.txt") ?? "", /read-only/i, mode.toString(8));
    assert.equal(r.s2["a.txt"].mode, mode);
    assert.equal(r.s2["a.txt"].hex, r.searched["a.txt"].hex);
    assert.deepEqual(r.host.calls.writes.map((w) => w.path.slice(-5)), ["b.txt"], "no write was even tried on it");
    fresh(r, "b.txt");
  }
  const kept = await attempt({ files: { "a.txt": { data: "foo\n", mode: 0o640 } } });
  assert.equal(kept.s2["a.txt"].mode, 0o640, "a file that can be written keeps its mode");
});

test("AC-D5-WR-2 a file that got another name (hard link) after the search is skipped: both names keep the old text and the link count", async () => {
  const r = await attempt({ files: { "a.txt": FOO, "b.txt": "foo\n" }, between: (d) => hard(d, "a.txt", "alias/other name.txt") });
  accounted(r);
  assert.match(reason(r, "a.txt") ?? "", /hard link|another name/i);
  assert.equal(r.s2["a.txt"].nlink, 2);
  assert.equal(r.s2["alias/other name.txt"].hex, hexOf(FOO));
  fresh(r, "b.txt");
  const listed = await attempt({ files: { "a.txt": "foo\n" }, between: (d) => hard(d, "a.txt", "b.txt"), pick: (m) => true });
  assert.equal(listed.outcome.written.length, 0, "both names were found by the search and neither is written");
  assert.deepEqual(listed.outcome.skipped.map((s) => s.path).sort(), ["a.txt"]);
});

test("AC-D5-WR-2 a hard link listed by the search is skipped on both names", async () => {
  const dir = scratch("hl");
  put(dir, "a.txt", "foo\n");
  hard(dir, "a.txt", "b.txt");
  put(dir, "c.txt", "foo\n");
  const host = fileHost();
  const { parsed } = await rgFind(host, dir, { query: "foo", to: "bar" });
  const plan = planOf(dir, parsed);
  const before = world(dir);
  const { replaceFiles } = await runner();
  const out = await replaceFiles(host.io, plan);
  assert.deepEqual(out.written.map((w) => w.path), ["c.txt"]);
  assert.deepEqual(without(world(dir), ["c.txt"]), without(before, ["c.txt"]));
  assert.equal(world(dir)["a.txt"].nlink, 2);
});

test("AC-D5-WR-2 a file larger than 1 MB now, a file that would grow past it, a non-UTF-8 file, a UTF-16 file and a file with a NUL are skipped with their reasons", async () => {
  const big = `${"filler line of text here\n".repeat(46000)}foo\n`;
  const near = `${"y".repeat(1048570)}\nfoo\n`;
  const cases = [
    ["larger than 1 MB", /larger than 1 MB/i, { "a.txt": "foo\n" }, (d) => writeFileSync(join(d, "a.txt"), `foo\n${big}`)],
    ["grows past 1 MB", /1 MB|larger/i, { "a.txt": near }, null, { query: "foo", to: "foofoofoofoofoo" }],
    ["Latin-1 now", /UTF-8/i, { "a.txt": "foo\n" }, (d) => writeFileSync(join(d, "a.txt"), Buffer.from("foo caf\xe9\n", "latin1"))],
    ["UTF-16 now", /UTF-8/i, { "a.txt": "foo\n" }, (d) => writeFileSync(join(d, "a.txt"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("foo\n", "utf16le")]))],
    ["NUL now", /binary/i, { "a.txt": "foo\n" }, (d) => writeFileSync(join(d, "a.txt"), "foo\n\0tail\n")],
  ];
  for (const [what, re, files, between, request] of cases) {
    const r = await attempt({ files: { ...files, "b.txt": "foo\n" }, between, request: request ?? { query: "foo", to: "bar" } });
    accounted(r);
    if (what === "grows past 1 MB") { assert.equal(r.s2["a.txt"].hex, r.s1["a.txt"].hex, what); assert.ok(reason(r, "a.txt"), what); continue; }
    assert.match(reason(r, "a.txt") ?? "", re, what);
    assert.equal(r.s2["a.txt"].hex, r.s1["a.txt"].hex, what);
  }
});

test("AC-D5-WR-2 a file that rg showed as UTF-16 or with a NUL, planned anyway, is never written", async () => {
  const dir = scratch("odd");
  put(dir, "u16.txt", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("a foo\n", "utf16le")]));
  put(dir, "late.txt", `${"line foo here\n".repeat(6000)}\0tail\n`);
  put(dir, "latin.txt", Buffer.from("caf\xe9 foo\n", "latin1"));
  const host = fileHost();
  const { parsed } = await rgFind(host, dir, { query: "foo", to: "bar" });
  const forged = (path) => ({ path, line: 1, text: "a foo", start: 2, end: 5, to: "bar" });
  const plan = { root: dir, files: stamped(dir, ["u16.txt", "late.txt", "latin.txt"].map((p) => ({ path: p, matches: parsed.matches.some((m) => m.path === p) ? parsed.matches.filter((m) => m.path === p) : [forged(p)] }))) };
  const before = world(dir);
  const { replaceFiles } = await runner();
  const out = await replaceFiles(host.io, plan);
  assert.deepEqual(out.written, []);
  assert.equal(out.skipped.length, 3);
  assert.deepEqual(world(dir), before);
  assert.deepEqual(host.calls.writes, [], "not even a try");
});

test("AC-D5-WR-2 a path outside the root, and a file reached through a link that leads out of it, is never written (file link, folder link, .., absolute)", async () => {
  const outside = scratch("outside");
  put(outside, "x.txt", "foo\n");
  put(outside, "dir/y.txt", "foo\n");
  const r = await attempt({
    files: { "a.txt": "foo\n", "sub/b.txt": "foo\n", "ok.txt": "foo\n" },
    between: (d) => {
      rmSync(join(d, "a.txt")); link(d, join(outside, "x.txt"), "a.txt");
      rmSync(join(d, "sub"), { recursive: true }); link(d, join(outside, "dir"), "sub");
      writeFileSync(join(d, "sub", "b.txt"), "foo\n");
    },
    plan: (dir, parsed) => ({
      root: dir,
      files: [
        ...planOf(dir, parsed).files,
        { path: "../x.txt", matches: [{ path: "../x.txt", line: 1, text: "foo", start: 0, end: 3, to: "bar" }] },
        { path: `${outside}/x.txt`, matches: [{ path: `${outside}/x.txt`, line: 1, text: "foo", start: 0, end: 3, to: "bar" }] },
        { path: `../${outside.split("/").pop()}/x.txt`, matches: [{ path: "x", line: 1, text: "foo", start: 0, end: 3, to: "bar" }] },
      ],
    }),
  });
  accounted(r);
  assert.equal(readText(outside, "x.txt"), "foo\n", "the file behind the link is untouched");
  assert.equal(readText(outside, "dir/y.txt"), "foo\n");
  assert.equal(readText(outside, "dir/b.txt"), "foo\n", "what was put behind the folder link is untouched too");
  assert.match(reason(r, "a.txt") ?? "", /link/i);
  assert.match(reason(r, "sub/b.txt") ?? "", /link/i);
  assert.ok(reason(r, "../x.txt") && reason(r, `${outside}/x.txt`));
  assert.deepEqual(r.outcome.written.map((w) => w.path), ["ok.txt"]);
  for (const w of r.host.calls.writes) assert.ok(w.path.startsWith(`${r.dir}/ok.txt`), `a write outside the folder: ${w.path}`);
  assert.equal(r.s2["a.txt"].kind, "link", "the link itself stays a link");
});

test("AC-D5-WR-2 a link to a folder whose name only STARTS with the root name is outside the root (/work/proj-evil is not inside /work/proj)", async () => {
  let evil = null;
  const r = await attempt({
    files: { "a.txt": "foo\n", "ev/x.txt": "foo\n", "ok.txt": "foo\n" },
    between: (d) => {
      evil = `${d}-evil`;
      mkdirSync(evil);
      writeFileSync(join(evil, "x.txt"), "foo\n");
      rmSync(join(d, "ev"), { recursive: true });
      link(d, evil, "ev");
    },
  });
  accounted(r);
  assert.equal(readText(evil, "x.txt"), "foo\n", "the sibling folder is untouched");
  assert.match(reason(r, "ev/x.txt") ?? "", /link|outside/i);
  assert.equal(readText(r.dir, "ok.txt"), "bar\n");
  rmSync(evil, { recursive: true, force: true });
});

test("AC-D5-WR-2 a root that is itself reached through a link (like /tmp or /var on a Mac) still works: the files inside are written", async () => {
  const via = scratch("alias");
  const r = await attempt({
    files: { "a.txt": "foo\n", "sub/b.txt": "foo foo\n" },
    plan: (dir, parsed) => { link(via, dir, "root"); return { ...planOf(dir, parsed), root: join(via, "root") }; },
  });
  accounted(r);
  assert.deepEqual(r.outcome.skipped, []);
  assert.equal(readText(r.dir, "a.txt"), "bar\n");
  assert.equal(readText(r.dir, "sub/b.txt"), "bar bar\n");
});

test("AC-D5-WR-2 a folder with no write permission refuses its files; the others go on", async () => {
  const r = await attempt({ files: { "ro/a.txt": "foo\n", "rw/b.txt": "foo\n" }, between: (d) => chmodSync(join(d, "ro"), 0o555) });
  accounted(r);
  assert.ok(reason(r, "ro/a.txt"));
  assert.equal(readText(r.dir, "rw/b.txt"), "bar\n");
  assert.equal(readText(r.dir, "ro/a.txt"), "foo\n");
  assert.deepEqual(readdirSync(join(r.dir, "ro")), ["a.txt"], "no temporary file left");
  chmodSync(join(r.dir, "ro"), 0o755);
});

test("AC-D5-WR-2 a file with unsaved edits in Files is skipped; the question is asked again before EACH write (an edit that starts in the middle of the run protects the next file)", async () => {
  const files = { "a.txt": "foo\n", "b.txt": "foo\n", "c.txt": "foo\n" };
  let dir = null;
  const first = await attempt({ files, io: { unsaved: () => ({ path: `${dir}/b.txt` }) }, between: (d) => { dir = d; } });
  accounted(first);
  assert.match(reason(first, "b.txt") ?? "", /unsaved/i);
  assert.equal(readText(first.dir, "b.txt"), "foo\n");
  assert.equal(readText(first.dir, "a.txt"), "bar\n");
  const state = { path: null };
  const mid = await attempt({
    files, io: { unsaved: () => (state.path ? { path: state.path } : null) },
    between: (d, host, plan) => { host.hooks.onWrite = () => { host.hooks.onWrite = null; state.path = `${d}/${plan.files.at(-1).path}`; }; },
  });
  accounted(mid);
  assert.deepEqual(mid.outcome.written.map((w) => w.path), ["a.txt", "b.txt"]);
  assert.match(reason(mid, "c.txt") ?? "", /unsaved/i);
  assert.equal(readText(mid.dir, "c.txt"), "foo\n", "the file whose edit started during the run is untouched");
});

test("AC-D5-WR-2 Files is asked again right before the write of each file: an edit that starts after the file was read but before it is written protects it", async () => {
  const state = { path: null };
  const r = await attempt({
    files: { "a.txt": "foo\n", "b.txt": "foo\n" },
    io: { unsaved: () => (state.path ? { path: state.path } : null) },
    between: (d, host) => { host.hooks.afterRead = (path) => { if (path.endsWith("/a.txt")) { host.hooks.afterRead = null; state.path = path; } }; },
  });
  accounted(r);
  assert.match(reason(r, "a.txt") ?? "", /unsaved/i);
  assert.equal(readText(r.dir, "a.txt"), "foo\n", "not written: the person started to edit it");
  assert.equal(readText(r.dir, "b.txt"), "bar\n");
});

test("AC-D5-WR-2 (R153-2) a link ANYWHERE below the root is skipped, also one that stays inside: the target keeps its text, the link stays a link", async () => {
  const files = { "a.txt": "foo\n", "real/b.txt": "foo\n", "hidden/.env": "KEY=foo\n", ".env": "KEY=foo\n", "ok.txt": "foo\n" };
  const r = await attempt({
    files,
    between: (d) => {
      rmSync(join(d, "a.txt")); link(d, join(d, ".env"), "a.txt");
      rmSync(join(d, "real"), { recursive: true }); link(d, join(d, "hidden"), "real");
      writeFileSync(join(d, "real", "b.txt"), "foo\n");
    },
  });
  accounted(r);
  assert.match(reason(r, "a.txt") ?? "", /link/i, "a file link to a file inside the root");
  assert.match(reason(r, "real/b.txt") ?? "", /link/i, "a folder link to a folder inside the root");
  assert.equal(readText(r.dir, ".env"), "KEY=foo\n", "the hidden file behind the link is untouched");
  assert.equal(readText(r.dir, "hidden/b.txt"), "foo\n");
  assert.equal(r.s2["a.txt"].kind, "link");
  assert.equal(r.s2.real.kind, "link");
  assert.deepEqual(r.outcome.written.map((w) => w.path), ["ok.txt"], "the hidden .env was never in the review; it is not written by the way of a link");
  assert.ok(r.host.calls.writes.every((w) => !/\/(a\.txt|real\/b\.txt)$/.test(w.path)), "no write was even tried through a link");
});

test("AC-D5-WR-2 (R153-5) a file inside a .git folder is skipped, however it was found", async () => {
  const r = await attempt({
    files: { "a.txt": "foo\n", ".git/config": "url = foo\n", "sub/.git/hooks/pre-commit": "foo\n" },
    plan: (dir, p) => ({ root: dir, files: stamped(dir, [{ path: "a.txt", matches: [{ path: "a.txt", line: 1, text: "foo", start: 0, end: 3, to: "bar" }] }, { path: ".git/config", matches: [{ path: ".git/config", line: 1, text: "url = foo", start: 6, end: 9, to: "bar" }] }, { path: "sub/.git/hooks/pre-commit", matches: [{ path: "x", line: 1, text: "foo", start: 0, end: 3, to: "bar" }] }]) }),
  });
  accounted(r);
  assert.match(reason(r, ".git/config") ?? "", /\.git/);
  assert.match(reason(r, "sub/.git/hooks/pre-commit") ?? "", /\.git/);
  assert.equal(readText(r.dir, ".git/config"), "url = foo\n");
  assert.deepEqual(r.outcome.written.map((w) => w.path), ["a.txt"]);
});

test("AC-D5-WR-2 (R153-5) a locked file (uchg), a file with an access rule that denies write, and a file with ANY access rule (the write would lose it) are skipped; the rule and the flag stay", async () => {
  const kinds = {
    "locked (chflags uchg)": [/not writable|locked/i, (p) => lockFile(p)],
    "an ACL that denies write": [/not writable|access rule/i, (p) => aclFile(p, "everyone deny write")],
    "a harmless ACL (staff allow read)": [/access rules/i, (p) => aclFile(p, "group:staff allow read")],
  };
  for (const [what, [re, make]] of Object.entries(kinds)) {
    const r = await attempt({ files: { "a.txt": "foo\n", "b.txt": "foo\n" }, between: (d) => make(join(d, "a.txt")) });
    accounted(r);
    assert.match(reason(r, "a.txt") ?? "", re, what);
    assert.equal(readText(r.dir, "a.txt"), "foo\n", what);
    assert.equal(r.s2["a.txt"].ino, r.s1["a.txt"].ino, `${what}: the same file, not replaced by a new one`);
    assert.equal(r.s2["a.txt"].mtime, r.s1["a.txt"].mtime, what);
    assert.equal(readText(r.dir, "b.txt"), "bar\n", `${what}: the others go on`);
    assert.deepEqual(r.host.calls.writes.map((w) => w.path.slice(-5)), ["b.txt"], what);
    if (/ACL|access/.test(what)) assert.match(execFileSync("/bin/ls", ["-le", join(r.dir, "a.txt")], { encoding: "utf8" }), /allow|deny/, "the rule is still there");
  }
});

test("AC-D5-WR-2 (R153-5) the reasons are looked at again for EACH file right before its write: a file that became read-only, linked, locked or ruled during the run is skipped", async () => {
  const files = Object.fromEntries(["a", "b", "c", "d", "e"].map((n) => [`${n}.txt`, "foo\n"]));
  const r = await attempt({
    files,
    between: (d, host) => {
      host.hooks.onWrite = () => {
        host.hooks.onWrite = null;
        chmodSync(join(d, "b.txt"), 0o444);
        hard(d, "c.txt", "alias.txt");
        lockFile(join(d, "d.txt"));
        aclFile(join(d, "e.txt"), "group:staff allow read");
      };
    },
  });
  accounted(r);
  assert.deepEqual(r.outcome.written.map((w) => w.path), ["a.txt"], "only the first file was written before the changes");
  for (const p of ["b.txt", "c.txt", "d.txt", "e.txt"]) assert.equal(readText(r.dir, p), "foo\n", p);
  assert.match(reason(r, "b.txt") ?? "", /read-only/i);
  assert.match(reason(r, "c.txt") ?? "", /hard link|another name/i);
  assert.match(reason(r, "d.txt") ?? "", /not writable|locked/i);
  assert.match(reason(r, "e.txt") ?? "", /access rules/i);
});

test("AC-D5-WR-2 (R153-6) the unsaved path of Files is compared as a REAL path: another spelling of the same file (/var for /private/var, a link to it) still protects it", async () => {
  assert.ok(process.platform !== "darwin" || scratch("probe").startsWith("/private/"), "the scratch folder is a real path under /private on a Mac");
  const spellings = {
    "without /private": (dir) => join(dir, "a.txt").replace(/^\/private/, ""),
    "through a link to the folder": (dir) => { const via = scratch("via"); symlinkSync(dir, join(via, "alias")); return join(via, "alias", "a.txt"); },
    "through a link to the file": (dir) => { const via = scratch("via"); symlinkSync(join(dir, "a.txt"), join(via, "afile")); return join(via, "afile"); },
    "a . part": (dir) => `${dir}/./a.txt`,
  };
  for (const [what, spell] of Object.entries(spellings)) {
    let path = null;
    const r = await attempt({ files: { "a.txt": "foo\n", "b.txt": "foo\n" }, io: { unsaved: () => (path ? { path } : null) }, between: (d) => { path = spell(d); } });
    accounted(r);
    assert.match(reason(r, "a.txt") ?? "", /unsaved/i, what);
    assert.equal(readText(r.dir, "a.txt"), "foo\n", what);
    assert.equal(readText(r.dir, "b.txt"), "bar\n", what);
  }
});

test("AC-D5-UNDO-1 (R153-4) the way back is stored after EACH write (io.keep): the text that was READ, never one worked out backwards", async () => {
  const kept = [];
  const files = { "a.txt": "foo bar\nbar foo\n", "b.txt": "bar foo bar\nfoo\n", "c.txt": "foo\n" };
  const r = await attempt({ files, io: { keep: (e) => kept.push(JSON.parse(JSON.stringify(e))) } });
  assert.deepEqual(kept, [
    { root: r.dir, path: "a.txt", before: "foo bar\nbar foo\n", after: "bar bar\nbar bar\n" },
    { root: r.dir, path: "b.txt", before: "bar foo bar\nfoo\n", after: "bar bar bar\nbar\n" },
    { root: r.dir, path: "c.txt", before: "foo\n", after: "bar\n" },
  ], "each entry holds the text read and the text written; the replacement text that was already in the file is not a trap");
  assert.deepEqual(r.outcome.record.files.map((f) => f.before), ["foo bar\nbar foo\n", "bar foo bar\nfoo\n", "foo\n"]);
  const { undoLast } = await runner();
  const back = await undoLast(r.host.io, r.outcome.record);
  assert.deepEqual(back.skipped, []);
  assert.deepEqual(world(r.dir), r.searched);
});

test("AC-D5-UNDO-1 (R153-4) a run that never returns (the third write hangs) has already kept the first two", async () => {
  const kept = [];
  const dir = scratch("hang");
  for (const n of ["a", "b", "c", "d"]) put(dir, `${n}.txt`, "foo\n");
  const host = fileHost();
  const { parsed } = await rgFind(host, dir, { query: "foo", to: "bar" });
  let n = 0;
  host.hooks.neverOn = () => n++ === 2;
  const { replaceFiles } = await runner();
  let returned = false;
  replaceFiles({ ...host.io, keep: (e) => kept.push(e.path) }, planOf(dir, parsed)).then(() => { returned = true; });
  while (host.calls.writes.length < 3) await new Promise((resolve) => { setImmediate(resolve); });
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(kept, ["a.txt", "b.txt"], "what was written is kept at once");
  assert.equal(returned, false);
  assert.equal(readText(dir, "c.txt"), "foo\n");
});

test("AC-D5-WR-3 (R153-4) a write that lands and then fails (\"took longer than 30 s\") counts as written when the file is read again with the new text, and goes to the way back; one that did not land does not", async () => {
  const kept = [];
  const r = await attempt({
    files: { "a.txt": "foo\n", "b.txt": "foo\n", "c.txt": "foo\n" },
    between: (d, host) => { host.hooks.landThenThrow = (p) => p.endsWith("/a.txt"); host.hooks.failWrite = (p) => p.endsWith("/b.txt"); },
    io: { keep: (e) => kept.push(e.path) },
  });
  accounted(r);
  assert.deepEqual(r.outcome.written.map((w) => w.path), ["a.txt", "c.txt"]);
  assert.deepEqual(r.outcome.skipped.map((s) => s.path), ["b.txt"]);
  assert.deepEqual(kept, ["a.txt", "c.txt"]);
  assert.deepEqual(r.outcome.record.files.map((f) => f.path), ["a.txt", "c.txt"]);
  assert.equal(readText(r.dir, "a.txt"), "bar\n");
  assert.equal(readText(r.dir, "b.txt"), "foo\n");
});

test("AC-D5-UNDO-1 (R153-4) an undo that skips a file keeps the way back of that file: it is returned, and works once the obstacle is gone", async () => {
  const r = await replaced({ "a.txt": "foo\n", "b.txt": "foo\n", "c.txt": "foo\n" });
  writeFileSync(join(r.dir, "b.txt"), "bar and a person\n");
  chmodSync(join(r.dir, "c.txt"), 0o444);
  const first = await r.undoLast(r.host.io, r.record);
  assert.deepEqual(first.restored.map((x) => x.path), ["a.txt"]);
  assert.deepEqual(first.skipped.map((x) => x.path), ["b.txt", "c.txt"]);
  assert.deepEqual(first.record.files.map((f) => f.path), ["b.txt", "c.txt"], "the way back of the files it did not put back");
  assert.deepEqual(first.record.files.map((f) => [f.before, f.after]), [["foo\n", "bar\n"], ["foo\n", "bar\n"]]);
  chmodSync(join(r.dir, "c.txt"), 0o644);
  const second = await r.undoLast(r.host.io, first.record);
  assert.deepEqual(second.restored.map((x) => x.path), ["c.txt"]);
  assert.deepEqual(second.record.files.map((f) => f.path), ["b.txt"]);
  const done = await r.undoLast(r.host.io, { root: r.dir, files: [] });
  assert.equal(done.record, null);
});

test("AC-D5-UNDO-1 (R153-4) undo leaves alone what Replace would: unsaved edits (also by another spelling of the path) and a changed space; the file is named and its way back kept", async () => {
  const r = await replaced({ "a.txt": "foo\n", "b.txt": "foo\n", "c.txt": "foo\n", "d.txt": "foo\n" });
  const spell = join(r.dir, "b.txt").replace(/^\/private/, "");
  writeFileSync(join(r.dir, "c.txt"), "bar\n\n");
  writeFileSync(join(r.dir, "d.txt"), " bar\n");
  const out = await r.undoLast({ ...r.host.io, unsaved: () => ({ path: spell }) }, r.record);
  assert.deepEqual(out.restored.map((x) => x.path), ["a.txt"]);
  assert.match(out.skipped.find((s) => s.path === "b.txt")?.reason ?? "", /unsaved/i);
  assert.deepEqual(out.skipped.map((s) => s.path).sort(), ["b.txt", "c.txt", "d.txt"], "an extra blank line or a space is a change too");
  assert.equal(readText(r.dir, "b.txt"), "bar\n");
  assert.equal(readText(r.dir, "c.txt"), "bar\n\n");
  assert.equal(readText(r.dir, "d.txt"), " bar\n");
  assert.deepEqual(out.record.files.map((f) => f.path).sort(), ["b.txt", "c.txt", "d.txt"]);
});

test("AC-D5-UNDO-1 (R153-9) the limit of the way back counts the old AND the new text: 14 files that are under it before and over it after", async () => {
  const body = () => `${"y".repeat(849000)}\n${"foo\n".repeat(300)}`;
  const files = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`f${i}.txt`, body()]));
  const r = await attempt({ files, request: { query: "foo", to: "x".repeat(60) } });
  accounted(r);
  assert.equal(r.outcome.written.length, 14, "the files are written");
  assert.equal(r.outcome.record, null, "old + new is over 24 million characters: no way back");
  const kept = [];
  const small = await attempt({ files: { "a.txt": "foo\n" }, io: { keep: (e) => kept.push(e.path) } });
  assert.ok(small.outcome.record);
  assert.deepEqual(kept, ["a.txt"]);
});

// ---------------------------------------------------------------- WR-3: one failure, Stop, counts ----------------------------------------------------------------

test("AC-D5-WR-3 a write that fails: the others go on, the outcome names the file with a reason, the counts are the files really written, no file is half written", async () => {
  const files = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`f${i}.txt`, `foo ${i}\nfoo\n`]));
  const r = await attempt({ files, between: (d, host) => { host.hooks.failWrite = (p) => p.endsWith("/f2.txt") || p.endsWith("/f4.txt"); } });
  accounted(r);
  assert.deepEqual(r.outcome.skipped.map((s) => s.path).sort(), ["f2.txt", "f4.txt"]);
  assert.ok(r.outcome.skipped.every((s) => typeof s.reason === "string" && s.reason.length > 3));
  assert.deepEqual(r.outcome.written.map((w) => w.path).sort(), ["f0.txt", "f1.txt", "f3.txt", "f5.txt"]);
  assert.equal(r.outcome.written.reduce((n, w) => n + w.count, 0), 8);
  assert.equal(r.changed.length, 4, "exactly the files reported written changed");
  for (const p of ["f2.txt", "f4.txt"]) assert.equal(r.s2[p].hex, r.s1[p].hex);
  assert.equal(readdirSync(r.dir).filter((n) => n.startsWith(".")).length, 0, "no temporary file left");
  for (const p of ["f0.txt", "f1.txt", "f3.txt", "f5.txt"]) assert.ok([`foo ${p[1]}\nfoo\n`, `bar ${p[1]}\nbar\n`].includes(readText(r.dir, p)), "all or nothing");
});

test("AC-D5-WR-3 Stop ends after the file being written: the rest is named with a reason, untouched, and `stopped` is true", async () => {
  const files = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`f${i}.txt`, "foo\n"]));
  let host2 = null;
  const r = await attempt({ files, between: (d, host) => { host2 = host; }, io: { stop: () => (host2?.written().length ?? 0) >= 2 } });
  accounted(r);
  assert.equal(r.outcome.stopped, true);
  assert.deepEqual(r.outcome.written.map((w) => w.path), ["f0.txt", "f1.txt"]);
  assert.equal(r.outcome.skipped.length, 3);
  assert.ok(r.outcome.skipped.every((s) => /stop/i.test(s.reason)));
  assert.deepEqual(r.changed.sort(), ["f0.txt", "f1.txt"]);
  assert.deepEqual(r.outcome.record.files.map((f) => f.path), ["f0.txt", "f1.txt"], "the way back holds the files it wrote");
  const never = await attempt({ files, io: { stop: () => true } });
  assert.deepEqual(never.changed, []);
  assert.equal(never.outcome.record, null, "nothing written, nothing to undo");
  assert.equal(never.outcome.written.length, 0);
});

test("AC-D5-WR-3 120 files, 17 of them changed, read-only or linked meanwhile: the counts are exactly the files written, everything else is as it was", async () => {
  const files = Object.fromEntries(Array.from({ length: 120 }, (_, i) => [`d${i % 6}/f${i}.txt`, `foo ${i}\nlast foo\n`]));
  const r = await attempt({
    files,
    between: (d) => {
      for (let i = 0; i < 120; i += 7) writeFileSync(join(d, `d${i % 6}/f${i}.txt`), `changed ${i}\n`);
      for (let i = 3; i < 120; i += 41) chmodSync(join(d, `d${i % 6}/f${i}.txt`), 0o444);
      for (let i = 5; i < 120; i += 47) hard(d, `d${i % 6}/f${i}.txt`, `links/l${i}.txt`);
    },
  });
  accounted(r);
  assert.equal(r.outcome.written.length + r.outcome.skipped.length, 120 + 0);
  const skipped = new Set(r.outcome.skipped.map((s) => s.path));
  assert.ok(skipped.size >= 17);
  assert.deepEqual(r.changed.sort(), r.outcome.written.map((w) => w.path).sort(), "the world agrees with the counts");
  assert.equal(r.outcome.written.reduce((n, w) => n + w.count, 0), r.outcome.written.length * 2);
});

// ---------------------------------------------------------------- UNDO-1: the way back ----------------------------------------------------------------

async function replaced(files = { "a.txt": "foo\n", "sub/b.txt": "x foo foo\n", "exec.sh": { data: "foo\n", mode: 0o755 }, "c.txt": "none\n" }) {
  const r = await attempt({ files });
  const { undoLast } = await runner();
  return { ...r, undoLast, record: r.outcome.record, undo: () => undoLast(r.host.io, r.outcome.record) };
}

test("AC-D5-UNDO-1 undo puts back every file: bytes, mode and link count of the whole folder equal the state before the replace", async () => {
  const r = await replaced();
  assert.ok(r.record && r.record.files.length === 3);
  assert.notDeepEqual(world(r.dir), r.searched);
  const out = await r.undo();
  assert.deepEqual(out.skipped, []);
  assert.deepEqual(out.restored.map((x) => x.path).sort(), ["a.txt", "exec.sh", "sub/b.txt"]);
  assert.deepEqual(world(r.dir), r.searched);
  for (const w of r.host.calls.writes.slice(3)) assert.equal(typeof w.expected, "string", "the undo is a compare-and-swap too");
});

test("AC-D5-UNDO-1 a file changed after the replace is left alone and named, even when the change is on another line; the others are put back", async () => {
  for (const change of [(t) => `${t}added later\n`, (t) => `later ${t}`, () => "completely different\n", (t) => t.replace("bar", "baz")]) {
    const r = await replaced();
    const now = readText(r.dir, "a.txt");
    writeFileSync(join(r.dir, "a.txt"), change(now));
    const mine = readText(r.dir, "a.txt");
    const out = await r.undo();
    assert.deepEqual(out.skipped.map((s) => s.path), ["a.txt"]);
    assert.ok(out.skipped[0].reason.length > 3);
    assert.equal(readText(r.dir, "a.txt"), mine, "their later edit is not overwritten");
    assert.equal(readText(r.dir, "sub/b.txt"), "x foo foo\n");
    assert.equal(readText(r.dir, "exec.sh"), "foo\n");
  }
});

test("AC-D5-UNDO-1 undo after a delete does not create the file; after a read-only, a hard link or a link out it writes nothing there", async () => {
  const gone = await replaced();
  unlinkSync(join(gone.dir, "a.txt"));
  const o1 = await gone.undo();
  assert.deepEqual(o1.skipped.map((s) => s.path), ["a.txt"]);
  assert.equal(existsSync(join(gone.dir, "a.txt")), false);
  assert.equal(readText(gone.dir, "sub/b.txt"), "x foo foo\n");
  const ro = await replaced();
  chmodSync(join(ro.dir, "a.txt"), 0o444);
  hard(ro.dir, "sub/b.txt", "alias.txt");
  const o2 = await ro.undo();
  assert.deepEqual(o2.skipped.map((s) => s.path).sort(), ["a.txt", "sub/b.txt"]);
  assert.equal(readText(ro.dir, "a.txt"), "bar\n");
  assert.equal(readText(ro.dir, "alias.txt"), "x bar bar\n");
  assert.equal(readText(ro.dir, "exec.sh"), "foo\n");
  const out = scratch("undo-out");
  put(out, "t.txt", "bar\n");
  const lk = await replaced();
  rmSync(join(lk.dir, "a.txt"));
  link(lk.dir, join(out, "t.txt"), "a.txt");
  await lk.undo();
  assert.equal(readText(out, "t.txt"), "bar\n", "nothing is written behind a link");
});

test("AC-D5-UNDO-1 undo twice, and undo after a second replace of the same files, never overwrite anything that is not the text of that replace", async () => {
  const r = await replaced();
  await r.undo();
  const before = world(r.dir);
  const writes = r.host.calls.writes.length;
  const again = await r.undo();
  assert.equal(again.restored.length, 0, "the second undo has nothing to put back");
  assert.deepEqual(world(r.dir), before);
  assert.equal(r.host.calls.writes.length, writes, "and tries no write");
  // replace #1 foo -> bar, replace #2 bar -> baz, then the way back of #1 must leave the files alone
  const r2 = await replaced({ "a.txt": "foo\nfoo\n" });
  const { parsed } = await rgFind(r2.host, r2.dir, { query: "bar", to: "baz" });
  const second = await r2.replaceFiles(r2.host.io, planOf(r2.dir, parsed));
  assert.equal(readText(r2.dir, "a.txt"), "baz\nbaz\n");
  const stale = await r2.undoLast(r2.host.io, r2.record);
  assert.equal(stale.restored.length, 0);
  assert.equal(readText(r2.dir, "a.txt"), "baz\nbaz\n", "the old record never overwrites the newer replace");
  const back = await r2.undoLast(r2.host.io, second.record);
  assert.equal(readText(r2.dir, "a.txt"), "bar\nbar\n", "the record of the LAST replace puts back that replace only");
});

test("AC-D5-UNDO-1 a file changed between the read of the undo and its write is not overwritten (compare-and-swap)", async () => {
  const r = await replaced({ "a.txt": "foo\n", "b.txt": "foo\n" });
  r.host.hooks.afterRead = (path) => { if (path.endsWith("/a.txt")) { r.host.hooks.afterRead = null; writeFileSync(path, "a person typed this\n"); } };
  const out = await r.undo();
  assert.equal(readText(r.dir, "a.txt"), "a person typed this\n");
  assert.deepEqual(out.skipped.map((s) => s.path), ["a.txt"]);
  assert.equal(readText(r.dir, "b.txt"), "foo\n");
});

test("AC-D5-UNDO-1 a replace stopped half way, or one with failed files, can be undone for the files it wrote, and for them only", async () => {
  let host2 = null;
  const files = Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`f${i}.txt`, `foo ${i}\n`]));
  const r = await attempt({ files, between: (d, host) => { host2 = host; host.hooks.failWrite = (p) => p.endsWith("/f1.txt"); }, io: { stop: () => (host2?.written().length ?? 0) >= 2 } });
  assert.deepEqual(r.outcome.written.map((w) => w.path), ["f0.txt", "f2.txt"]);
  assert.deepEqual(r.outcome.record.files.map((f) => f.path), ["f0.txt", "f2.txt"]);
  const { undoLast } = await runner();
  const out = await undoLast(r.host.io, r.outcome.record);
  assert.deepEqual(out.restored.map((x) => x.path), ["f0.txt", "f2.txt"]);
  assert.deepEqual(world(r.dir), r.searched);
});

test("AC-D5-UNDO-1 R151 the way back is kept up to 24 million characters; over that there is none (the files are still written)", async () => {
  const body = (i) => `${"y".repeat(899000)}\nfoo ${i}\n`;
  const small = await attempt({ files: { "a.txt": "foo\n" } });
  assert.ok(small.outcome.record);
  const files = Object.fromEntries(Array.from({ length: 28 }, (_, i) => [`big${i}.txt`, body(i)]));
  const r = await attempt({ files });
  assert.equal(r.outcome.written.length, 28, "the replace itself is not refused");
  assert.equal(r.outcome.record, null, "28 files of 900,000 characters hold more than 24 million: no way back");
  assert.equal(readText(r.dir, "big0.txt").endsWith("\nbar 0\n"), true);
});

test("AC-D5-UNDO-1 the record holds the files it wrote with their text before and after, nothing about the files it did not write", async () => {
  const r = await attempt({ files: { "a.txt": "foo\n", "b.txt": "foo\n", "c.txt": "x\n" }, between: (d) => writeFileSync(join(d, "b.txt"), "changed\n") });
  assert.deepEqual(r.outcome.record.files, [{ path: "a.txt", before: "foo\n", after: "bar\n" }]);
  assert.equal(r.outcome.record.root, r.dir);
});

// ---------------------------------------------------------------- REV-3: the dialog on real files ----------------------------------------------------------------

test("AC-D5-REV-3 the dialog writes NOTHING before the press: opening, looking, every check, Select all and Select none leave every file and every call as they were", async () => {
  const s = await dialogScene({ "a.txt": FOO, "sub/b.txt": "foo\n", "c.txt": "none\n" });
  const first = s.d.ids().find((id) => id.startsWith("check-match:"));
  assert.ok(first);
  s.d.press(first);
  s.d.press("replace-none");
  s.d.press("replace-all");
  s.d.press(s.d.ids().find((id) => id.startsWith("check-file:")));
  await s.d.quiet(6);
  assert.deepEqual(s.host.calls.writes, [], "no writeTextFile call");
  assert.deepEqual(world(s.dir), s.start);
  assert.deepEqual(writeExecs(s.host), [], "no program that writes");
  noStale(s.d);
});

test("AC-D5-REV-3 the press writes the checked matches; a double press runs once, also while the first write is still pending", async () => {
  const s = await dialogScene({ "a.txt": "a\nb a\n", "b.txt": "a\n", "c.txt": "a a\n" }, { query: "a", to: "aa" });
  const gate = s.host.hold((p) => p.endsWith("/a.txt"));
  const button = s.d.need("replace-run");
  s.d.pressNode(button);
  s.d.pressNode(button);
  await gate.arrived;
  s.d.pressNode(button);
  assert.equal(s.host.calls.writes.filter((w) => w.path.endsWith("/a.txt")).length, 1, "one write is pending");
  gate.release();
  assert.ok(await s.d.settle((m) => m.node("replace-undo") || m.node("replace-close")), `an outcome; drawn: ${JSON.stringify(s.d.words())}`);
  await s.d.quiet(4);
  const per = {};
  for (const w of s.host.calls.writes) per[w.path] = (per[w.path] ?? 0) + 1;
  assert.deepEqual(Object.values(per), [1, 1, 1], `one write for each file: ${JSON.stringify(per)}`);
  assert.equal(readText(s.dir, "a.txt"), "aa\nb aa\n");
  assert.equal(readText(s.dir, "c.txt"), "aa aa\n");
  noStale(s.d);
});

test("AC-D5-REV-3 with no match checked the button is disabled and a press writes nothing; Select none then one check enables it", async () => {
  const s = await dialogScene({ "a.txt": FOO });
  s.d.press("replace-none");
  assert.ok(s.d.tooltip("replace-run").length > 0 && s.d.dim("replace-run"), "the disabled button is dimmed and says why");
  const before = s.host.calls.writes.length;
  s.d.press("replace-run");
  await s.d.quiet(6);
  assert.equal(s.host.calls.writes.length, before);
  assert.deepEqual(world(s.dir), s.start);
  s.d.press(s.d.ids().find((id) => id.startsWith("check-match:")));
  assert.equal(s.d.dim("replace-run"), false, "one check enables it");
  s.d.press("replace-run");
  assert.ok(await s.d.settle(() => s.host.calls.writes.length === 1));
});

test("AC-D5-REV-3 Cancel and Escape write nothing and close the dialog", async () => {
  for (const how of ["cancel", "escape"]) {
    const s = await dialogScene({ "a.txt": FOO, "b.txt": "foo\n" });
    if (how === "cancel") s.d.press("replace-cancel"); else s.d.key("escape");
    await s.d.quiet(4);
    assert.ok(s.d.closedByIt(), `${how} closes this dialog (closeOverlay with its id)`);
    assert.deepEqual(s.host.calls.writes, []);
    assert.deepEqual(world(s.dir), s.start);
  }
});

test("AC-D5-REV-3 the replace the person pressed is exactly the checked matches, and every other file, mode and link count is as before", async () => {
  const s = await dialogScene({ "a.txt": FOO, "sub/b.txt": "foo\r\nfoo", "exec.sh": { data: "foo\n", mode: 0o755 }, "c.txt": "none\n" });
  s.d.press("check-match:a.txt:2:4");
  s.d.press("replace-run");
  assert.ok(await s.d.settle((m) => m.said(/Replaced \d+ match/)), `the outcome; drawn: ${JSON.stringify(s.d.words())}`);
  const got = world(s.dir);
  assert.equal(got["a.txt"].hex, hexOf("bar line\nbar foo\nx\n"), "the unchecked match stays");
  assert.equal(readText(s.dir, "sub/b.txt"), "bar\r\nbar");
  assert.equal(got["exec.sh"].mode, 0o755);
  assert.deepEqual(without(got, ["a.txt", "sub/b.txt", "exec.sh"]), without(s.start, ["a.txt", "sub/b.txt", "exec.sh"]));
  assert.ok(s.d.said(/Replaced 5 matches in 3 files/), JSON.stringify(s.d.words()));
});
