// AC-D5-REV-1, REV-2, WR-3 (live part), UNDO-1 (live part), OUT-1 and WORDS-1: the review dialog of mods/sh-replace as the app drives it (R26 / R40:
// every render and handler runs through `during`; the cx of a call dies when it returns), over REAL files and real ripgrep, with the host of
// tests/support/replace-kit.js (writeTextFile as R150 says). Also: Files publishes shared("slate-herdr.files.unsaved").
// Ids, words and shapes are fixed in the header of tests/support/replace-kit.js.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync, rmSync, unlinkSync } from "node:fs";
import {
  scratch, cleanScratch, put, hard, world, without, readText, existsSync, noStale, dialogScene, dialogFor, mountDialog, UNSAVED_KEY, stripReplacement, stripSummary, afterRg, lockFile, aclFile, writeExecs, link, symlinkSync, join, fileHost, liveKit, place,
} from "./support/replace-kit.js";
import { recordShared } from "./support/search-kit.js";
import { boot, cleanup as cleanupFiles } from "./support/files-b2-harness.js";

after(() => { cleanScratch(); cleanupFiles(); });
const FOO = "foo line\nfoo foo\nx\n";
const checkIds = (d) => d.ids().filter((id) => id.startsWith("check-"));
const done = (d) => d.settle((m) => m.said(/Replaced \d+ match/) || m.node("replace-close"));
const NO_UNDO = /no undo/i;

// ---------------------------------------------------------------- REV-1: the list ----------------------------------------------------------------

test("AC-D5-REV-1 the dialog lists every match by file with its line number, old text and new text, a check for each match and each file (all on), and the counts", async () => {
  const s = await dialogScene({ "a.txt": FOO, "sub/b.txt": "one\nfoo\n", "c.txt": "none\n" }, { to: "BAR" });
  const { d } = s;
  assert.ok(d.said("4 matches in 2 files"), JSON.stringify(d.words()));
  assert.deepEqual(d.struck(), ["foo", "foo", "foo", "foo"], "the old text of each match, struck through");
  assert.equal(d.plain().filter((w) => w === "BAR").length, 4, "the new text of each match");
  for (const n of ["1", "2"]) assert.ok(d.words().includes(n), `the line number ${n}`);
  const ids = checkIds(d);
  assert.equal(ids.filter((id) => id.startsWith("check-file:")).length, 2);
  assert.equal(ids.filter((id) => id.startsWith("check-match:")).length, 4);
  assert.ok(ids.every((id) => d.checked(id)), "all on at first");
  assert.ok(d.words().some((w) => /^Replace 4 matches$/.test(w)), JSON.stringify(d.words()));
  assert.ok(d.words().some((w) => /a\.txt/.test(w)) && d.words().some((w) => /sub\/b\.txt/.test(w)));
  noStale(d);
});

test("AC-D5-REV-1 a press on a check, on a file header, Select all and Select none change ONLY the checks: no write, no run, the same list", async () => {
  const s = await dialogScene({ "a.txt": FOO, "sub/b.txt": "one\nfoo\n" });
  const { d, host } = s;
  const before = d.ids().filter((id) => !id.startsWith("replace-run"));
  const runs = host.calls.execs.length;
  d.press("check-match:a.txt:2:4");
  assert.equal(d.checked("check-match:a.txt:2:4"), false);
  assert.equal(d.checked("check-file:a.txt"), false, "the file is not fully on any more");
  assert.equal(d.checked("check-match:a.txt:1:0"), true);
  assert.ok(d.words().includes("Replace 3 matches"));
  assert.ok(d.said("4 matches in 2 files"), "the count of what is listed stays");
  d.press("check-file:sub/b.txt");
  assert.equal(d.checked("check-match:sub/b.txt:2:0"), false);
  assert.ok(d.words().includes("Replace 2 matches"));
  d.press("check-file:sub/b.txt");
  assert.equal(d.checked("check-match:sub/b.txt:2:0"), true, "a header press turns the whole file back on");
  d.press("replace-none");
  assert.ok(checkIds(d).every((id) => !d.checked(id)));
  d.press("replace-all");
  assert.ok(checkIds(d).every((id) => d.checked(id)));
  assert.deepEqual(d.ids().filter((id) => !id.startsWith("replace-run")), before);
  assert.deepEqual(s.host.calls.writes, []);
  assert.equal(host.calls.execs.length, runs, "no search or look again for a press on a check");
  assert.deepEqual(world(s.dir), s.start);
  noStale(d);
});

test("AC-D5-WORDS-1 the checks work with the keyboard: Down and Up move, Space turns the row on or off, state is a shape (the check) and never colour alone", async () => {
  const s = await dialogScene({ "a.txt": FOO });
  const { d } = s;
  const ids = checkIds(d);
  const matches = ids.filter((id) => id.startsWith("check-match:"));
  assert.equal(ids.length, 4, "one file and three matches");
  for (let i = 0; i < ids.length; i++) d.key("down");
  d.key("space");
  assert.deepEqual(matches.filter((id) => !d.checked(id)), [ids.at(-1)], "Space turned off the row the arrows reached, only it");
  d.key("up");
  d.key("space");
  assert.deepEqual(matches.filter((id) => !d.checked(id)).sort(), [ids.at(-1), ids.at(-2)].sort());
  d.key("space");
  d.key("down");
  d.key("space");
  assert.ok(ids.every((id) => d.checked(id)), "Space again turns them on");
  assert.deepEqual(s.host.calls.writes, []);
  assert.ok(d.k.walk(d.tree).some((n) => n.kind === "svg" && String(n.arg).endsWith("check.svg")), "the state is drawn with a check shape");
  noStale(d);
});

test("AC-D5-REV-1 an empty replacement says \"The matches will be deleted.\"; a replacement says nothing of the kind", async () => {
  const gone = await dialogScene({ "a.txt": FOO }, { to: "" });
  assert.ok(gone.d.said("The matches will be deleted."), JSON.stringify(gone.d.words()));
  assert.deepEqual(gone.d.struck(), ["foo", "foo", "foo"]);
  const kept = await dialogScene({ "a.txt": FOO }, { to: "bar" });
  assert.equal(kept.d.said(/deleted/i), false);
  gone.d.press("replace-run");
  assert.ok(await done(gone.d));
  assert.equal(readText(gone.dir, "a.txt"), " line\n \nx\n");
});

test("AC-D5-REV-1 5,000 matches list and scroll (a scrollable list, drawn in a few seconds); one more says \"Only the first 5000 matches are here.\"", async () => {
  const exact = await dialogScene({ "big.txt": "foo\n".repeat(5000) });
  assert.ok(exact.d.said("5000 matches in 1 file"), JSON.stringify(exact.d.words().slice(0, 6)));
  assert.equal(exact.d.said(/Only the first/), false);
  exact.d.draw();
  assert.ok(exact.d.k.walk(exact.d.tree).some((n) => ["track_scroll", "overflow_y_scrollbar", "overflow_y_scroll"].some((c) => exact.d.k.callsOf(n, c).length)), "the list scrolls");
  const over = await dialogScene({ "big.txt": "foo\n".repeat(5001) });
  assert.ok(over.d.said("Only the first 5000 matches are here."), JSON.stringify(over.d.words().slice(0, 8)));
  assert.ok(over.d.said("5000 matches in 1 file"));
  over.d.press("replace-run");
  assert.ok(await done(over.d));
  assert.equal(readText(over.dir, "big.txt").split("\n").filter((l) => l === "bar").length, 5000, "only the matches that were listed");
  assert.equal(readText(over.dir, "big.txt").split("\n").filter((l) => l === "foo").length, 1);
});

test("AC-D5-REV-1 a review opened for one match lists that match only; for one file, that file only; the press changes nothing else", async () => {
  const files = { "a.txt": "foo foo\nfoo\n", "b.txt": "foo\n" };
  const one = await dialogScene(files, { only: { path: "a.txt", line: 1, start: 4 } });
  assert.ok(one.d.said("1 match in 1 file"), JSON.stringify(one.d.words()));
  assert.deepEqual(checkIds(one.d).filter((id) => id.startsWith("check-match:")), ["check-match:a.txt:1:4"]);
  one.d.press("replace-run");
  assert.ok(await done(one.d));
  assert.equal(readText(one.dir, "a.txt"), "foo bar\nfoo\n");
  assert.equal(readText(one.dir, "b.txt"), "foo\n");
  const file = await dialogScene(files, { only: { path: "a.txt" } });
  assert.ok(file.d.said("3 matches in 1 file"), JSON.stringify(file.d.words()));
  file.d.press("replace-run");
  assert.ok(await done(file.d));
  assert.equal(readText(file.dir, "a.txt"), "bar bar\nbar\n");
  assert.equal(readText(file.dir, "b.txt"), "foo\n");
  const none = await dialogScene(files, { only: { path: "a.txt", line: 2, start: 99 } }, undefined, { wait: false });
  await none.d.quiet(6);
  none.d.key("space");
  if (none.d.node("replace-run")) none.d.press("replace-run");
  await none.d.quiet(4);
  assert.deepEqual(none.host.calls.writes, [], "a match that is not there is not replaced");
});

// ---------------------------------------------------------------- REV-2: files that cannot be changed ----------------------------------------------------------------

test("AC-D5-REV-2 a file that cannot be changed is listed apart, unchecked and dimmed, with its reason in words; the rest can be replaced and the apart ones stay as they were", async () => {
  const dir = scratch("apart");
  put(dir, "good.txt", "foo good\n");
  put(dir, "ro.txt", "foo ro\n", 0o444);
  put(dir, "linked.txt", "foo linked\n");
  hard(dir, "linked.txt", "alias/other.txt");
  put(dir, "big.txt", `${"filler line of text here\n".repeat(46000)}foo\n`);
  put(dir, "latin.txt", Buffer.from("caf\xe9 foo\n", "latin1"));
  put(dir, "u16.txt", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("a foo\n", "utf16le")]));
  put(dir, "late.bin", `${"line foo here\n".repeat(6000)}\0tail\n`);
  put(dir, "edited.txt", "foo being edited\n");
  const host = fileHost();
  const k = await liveKit({ root: dir, host });
  k.state.shared[UNSAVED_KEY] = { path: join(dir, "edited.txt") };
  const d = await dialogFor(k, dir, { to: "bar" });
  assert.ok(await d.settle((m) => m.node("replace-run")), JSON.stringify(d.words()));
  const apart = { "ro.txt": /read-only/i, "linked.txt": /hard link|another name/i, "alias/other.txt": /hard link|another name/i, "big.txt": /larger than 1 MB/i, "latin.txt": /not UTF-8/i, "u16.txt": /not UTF-8/i, "late.bin": /binary/i, "edited.txt": /unsaved edits in Files/i };
  for (const [path, re] of Object.entries(apart)) {
    const row = d.node(`apart:${path}`);
    assert.ok(row, `${path} is listed apart; ids ${JSON.stringify(d.ids())}`);
    assert.ok(k.callsOf(row, "opacity").some(([o]) => o < 1), `${path} is dimmed`);
    assert.ok(k.texts(row).concat(k.walk(row).flatMap((n) => n.kids.filter((x) => typeof x === "string"))).some((w) => re.test(w)), `${path}: its reason in words ${re}`);
    assert.ok(!d.ids().some((id) => id.startsWith("check-") && id.includes(path)), `${path} has no check`);
  }
  assert.deepEqual(checkIds(d).filter((id) => id.startsWith("check-file:")), ["check-file:good.txt"]);
  assert.ok(d.said("1 match in 1 file"), JSON.stringify(d.words()));
  const start = world(dir);
  d.press("replace-run");
  assert.ok(await done(d), JSON.stringify(d.words()));
  assert.equal(readText(dir, "good.txt"), "bar good\n");
  assert.deepEqual(without(world(dir), ["good.txt"]), without(start, ["good.txt"]), "every apart file: bytes, mode and links as before");
  assert.deepEqual(host.calls.writes.map((w) => w.path), [join(dir, "good.txt")]);
  noStale(d);
});

test("AC-D5-REV-2 the file with unsaved edits is the one Files says; when Files says another one after the review, the press looks again", async () => {
  const s = await dialogScene({ "a.txt": "foo\n", "b.txt": "foo\n" }, {});
  s.k.state.shared[UNSAVED_KEY] = { path: join(s.dir, "b.txt") };
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  assert.equal(readText(s.dir, "b.txt"), "foo\n", "the file that got unsaved edits since the review is not written");
  assert.equal(readText(s.dir, "a.txt"), "bar\n");
  assert.ok(s.d.words().some((w) => /unsaved edits/i.test(w) && w.includes("b.txt")) || s.d.said(/b\.txt/), JSON.stringify(s.d.words()));
});

// ---------------------------------------------------------------- the search of the review: rg missing, failing, slow, a personal config ----------------------------------------------------------------

test("AC-D5-REV-1 the review says why when rg is missing, fails, is too slow or the pattern is not a regex; nothing can be pressed to write", async () => {
  const cases = [
    ["rg missing", { missing: ["rg"] }, {}, /could not start|ripgrep|rg/i],
    ["rg slow", { slow: ["rg"] }, {}, /too long|slow|took longer/i],
    ["rg fails", { fail: { rg: { code: 2, stderr: "error: something broke\n" } } }, {}, /failed|something broke/i],
    ["a pattern that is not a regex", {}, { query: "(", regex: true }, /regular expression|failed|parse/i],
  ];
  for (const [what, hostOpts, request, re] of cases) {
    const s = await dialogScene({ "a.txt": FOO }, request, hostOpts, { wait: false });
    assert.ok(await s.d.settle((m) => m.words().some((w) => re.test(w))), `${what}: words ${re}; drawn ${JSON.stringify(s.d.words())}`);
    assert.equal(s.d.node("replace-run"), null, `${what}: nothing to press`);
    s.d.key("space");
    assert.deepEqual(s.host.calls.writes, [], what);
    assert.deepEqual(world(s.dir), s.start, what);
    const ran = s.host.calls.execs.find((c) => c.program === "rg");
    assert.ok(ran && Number.isFinite(ran.opts.timeout) && ran.opts.timeout > 0, `${what}: rg runs with a timeout`);
    noStale(s.d);
  }
});

test("AC-D5-REV-1 no match at all: the dialog says so and nothing can be pressed to write", async () => {
  const s = await dialogScene({ "a.txt": "nothing\n" }, { query: "zzz" }, undefined, { wait: false });
  assert.ok(await s.d.settle((m) => m.said(/no match|nothing|0 matches/i)), JSON.stringify(s.d.words()));
  s.d.key("space");
  if (s.d.node("replace-run")) s.d.press("replace-run");
  await s.d.quiet(4);
  assert.deepEqual(s.host.calls.writes, []);
});

test("AC-D5-REV-1 (R150-8) a personal RIPGREP_CONFIG_PATH changes nothing in what the dialog lists or writes", async () => {
  const conf = join(scratch("rgconf"), "rgrc");
  writeFileSync(conf, ["--smart-case", "--max-count=1", "--replace=ZZZ", "--only-matching", "--word-regexp", "--fixed-strings", "--glob=!a.txt"].join("\n"));
  const old = process.env.RIPGREP_CONFIG_PATH;
  process.env.RIPGREP_CONFIG_PATH = conf;
  try {
    const s = await dialogScene({ "a.txt": "Foo foo\nfoo foo foo\n", "b.txt": "xfoo\n" }, { query: "foo", to: "bar" });
    assert.ok(s.d.said("5 matches in 2 files"), `a.txt: four foo (case sensitive), b.txt: xfoo; ${JSON.stringify(s.d.words())}`);
    s.d.press("replace-run");
    assert.ok(await done(s.d));
    assert.equal(readText(s.dir, "a.txt"), "Foo bar\nbar bar bar\n");
    assert.equal(readText(s.dir, "b.txt"), "xbar\n");
  } finally {
    if (old === undefined) delete process.env.RIPGREP_CONFIG_PATH; else process.env.RIPGREP_CONFIG_PATH = old;
  }
});

test("AC-D5-REV-1 the space changed while the dialog is open: the press writes inside the folder it was opened for, never in the new one", async () => {
  const s = await dialogScene({ "a.txt": "foo\n", "sub/b.txt": "foo\n" });
  const other = scratch("other");
  put(other, "a.txt", "foo\n");
  put(other, "sub/b.txt", "foo\n");
  const before = world(other);
  place(s.k, { cwd: other, space: "s2" });
  s.d.draw();
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  assert.deepEqual(world(other), before, "the other space is untouched");
  assert.equal(readText(s.dir, "a.txt"), "bar\n");
  assert.ok(s.host.calls.writes.every((w) => w.path.startsWith(`${s.dir}/`)));
});

// ---------------------------------------------------------------- R153: what ripgrep gives, what the dialog draws ----------------------------------------------------------------

const rgRuns = (s) => s.host.calls.execs.filter((c) => c.program === "rg");

test("AC-D5-REV-1 (R153-3) ripgrep with no `replacement` in its answer (version 13): nothing can be reviewed, the dialog says \"Needs a newer ripgrep\" and nothing can be pressed", async () => {
  const s = await dialogScene({ "a.txt": "a foo b\n" }, {}, undefined, { wait: false, setup: (host) => afterRg(host, (out) => ({ stdout: stripReplacement(out.stdout) })) });
  assert.ok(await s.d.settle((m) => m.said("Needs a newer ripgrep")), JSON.stringify(s.d.words()));
  assert.equal(s.d.node("replace-run"), null);
  s.d.key("space");
  assert.deepEqual(s.host.calls.writes, []);
  assert.deepEqual(world(s.dir), s.start);
  noStale(s.d);
});

test("AC-D5-REV-2 (R153-3) a replacement as BYTES: that file is listed apart as one that cannot be changed; the others are replaced", async () => {
  const s = await dialogScene({ "a.txt": "caf\u00e9 z\n", "b.txt": "ok zz\n" }, { query: "((?-u:\\xC3))(?-u:\\xA9)|zz", to: "[$1]", regex: true });
  assert.ok(s.d.node("apart:a.txt"), JSON.stringify(s.d.ids()));
  assert.ok(s.d.words().some((w) => /not UTF-8/i.test(w)));
  assert.ok(s.d.said("1 match in 1 file"));
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  assert.equal(readText(s.dir, "a.txt"), "caf\u00e9 z\n");
  assert.equal(readText(s.dir, "b.txt"), "ok []\n");
});

test("AC-D5-REV-1 (R153-7) an answer with no summary record is cut: the dialog lists what is there and says \"Only the first N matches are here.\"", async () => {
  const s = await dialogScene({ "a.txt": "foo\nfoo\n", "b.txt": "foo\n" }, {}, undefined, { setup: (host) => afterRg(host, (out) => ({ stdout: stripSummary(out.stdout) })) });
  assert.ok(s.d.said(/^Only the first \d+ matches are here\.$/), JSON.stringify(s.d.words()));
  assert.ok(s.d.said("3 matches in 2 files"));
  const whole = await dialogScene({ "a.txt": "foo\nfoo\n" });
  assert.equal(whole.d.said(/Only the first/), false, "a whole answer says nothing of the kind");
});

test("AC-D5-REV-1 (R153-6) a folder that is not a clean relative path is refused in words, never widened to the root: no search, nothing listed", async () => {
  for (const folder of ["sub/", "../x", "/etc", "a//b", "a/./b", ".", ".."]) {
    const s = await dialogScene({ "a.txt": "foo\n", "sub/b.txt": "foo\n" }, { folder }, undefined, { wait: false });
    assert.ok(await s.d.settle((m) => m.said(/folder/i)), `${folder}: ${JSON.stringify(s.d.words())}`);
    assert.equal(s.d.node("replace-run"), null, folder);
    assert.ok(!s.d.ids().some((id) => id.startsWith("check-")), `${folder}: nothing listed`);
    assert.equal(rgRuns(s).length, 0, `${folder}: no search was run (a search of the whole root is the widening)`);
    assert.deepEqual(s.host.calls.writes, []);
  }
  const ok = await dialogScene({ "a.txt": "foo\n", "sub/b.txt": "foo\n" }, { folder: "sub" });
  assert.ok(ok.d.said("1 match in 1 file"));
});

test("AC-D5-REV-1 a replacement with a line break is refused in words: nothing is listed or written", async () => {
  for (const to of ["x\ny", "x\r\ny", "\n"]) {
    const s = await dialogScene({ "a.txt": "a foo b\n" }, { to }, undefined, { wait: false });
    assert.ok(await s.d.settle((m) => m.said(/line break/i)), `${JSON.stringify(to)}: ${JSON.stringify(s.d.words())}`);
    assert.equal(s.d.node("replace-run"), null);
    s.d.key("space");
    assert.deepEqual(s.host.calls.writes, []);
    assert.deepEqual(world(s.dir), s.start);
  }
});

test("AC-D5-REV-2 (R153-5) a review of a .git folder lists its files apart (\"inside a .git folder\"): nothing there can be replaced", async () => {
  const s = await dialogScene({ "a.txt": "foo\n", ".git/config": "url = foo\n", ".git/hooks/pre-commit": "foo\n" }, { folder: ".git" });
  assert.ok(s.d.node("apart:.git/config"), JSON.stringify(s.d.ids()));
  assert.ok(s.d.words().some((w) => /\.git folder/i.test(w)));
  assert.ok(!s.d.ids().some((id) => id.startsWith("check-")));
  if (s.d.node("replace-run")) s.d.press("replace-run");
  await s.d.idle();
  assert.deepEqual(s.host.calls.writes, []);
  assert.deepEqual(world(s.dir), s.start);
});

test("AC-D5-REV-1 (R153-6) a part of the tree that ripgrep could not read is told: \"Some folders could not be read.\"; what it found is listed", async () => {
  const s = await dialogScene({ "a.txt": "foo\n", "no/b.txt": "foo\n" }, {}, undefined, { setup: (host, k, dir) => chmodSync(join(dir, "no"), 0o000) });
  assert.ok(s.d.said("Some folders could not be read."), JSON.stringify(s.d.words()));
  assert.ok(s.d.said("1 match in 1 file"));
  chmodSync(join(s.dir, "no"), 0o755);
  const fine = await dialogScene({ "a.txt": "foo\n" });
  assert.equal(fine.d.said(/could not be read/), false);
});

test("AC-D5-REV-2 (R153-1) a file changed after the search BEGAN is listed apart at once with \"Changed since the search.\"; the press leaves it alone", async () => {
  const s = await dialogScene({ "a.txt": "foo\n", "b.txt": "foo\n" }, {}, undefined, {
    setup: (host, k, dir) => { host.hooks.afterExec = (program, args, out) => { if (program === "rg" && !args.includes("--version")) { host.hooks.afterExec = null; writeFileSync(join(dir, "a.txt"), "foo and a person\n"); } return out; }; },
  });
  assert.ok(s.d.node("apart:a.txt"), JSON.stringify(s.d.ids()));
  assert.ok(s.d.words().includes("Changed since the search."));
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  assert.equal(readText(s.dir, "a.txt"), "foo and a person\n");
  assert.equal(readText(s.dir, "b.txt"), "bar\n");
});

test("AC-D5-REV-3 (R153-8) the press runs NO new search: the text written is the text reviewed, even when the files could now give other matches", async () => {
  const s = await dialogScene({ "a.txt": "foo\n", "b.txt": "foo\n" });
  const before = rgRuns(s).length;
  assert.equal(before, 1);
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  assert.equal(rgRuns(s).length, before, "no second rg");
});

test("AC-D5-REV-1 (R153-8) the text drawn as the new text is the one ripgrep gave (groups, $$), never the typed one", async () => {
  const s = await dialogScene({ "a.txt": "foo\n" }, { query: "(f)(o+)", to: "$2$1 $$", regex: true });
  assert.ok(s.d.plain().includes("oo\u0066 $".replace("\u0066", "f")), JSON.stringify(s.d.plain()));
  assert.ok(!s.d.plain().includes("$2$1 $"), "the typed text is not drawn as the new text of a match");
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  assert.equal(readText(s.dir, "a.txt"), "oof $\n");
});

test("AC-D5-REV-1 (R153-8) all 5,000 rows can be reached: Down walks to the last one, Space turns it off, \"Replace 4999 matches\", and the press leaves exactly that line", async () => {
  const s = await dialogScene({ "big.txt": "foo\n".repeat(5000) });
  s.d.keys("down", 5001);
  s.d.key("space");
  assert.ok(s.d.words().includes("Replace 4999 matches"), JSON.stringify(s.d.words().filter((w) => /Replace/.test(w))));
  assert.equal(s.d.checked("check-match:big.txt:5000:0"), false);
  assert.equal(s.d.checked("check-match:big.txt:4999:0"), true);
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  const lines = readText(s.dir, "big.txt").split("\n");
  assert.equal(lines.filter((l) => l === "bar").length, 4999);
  assert.equal(lines[4999], "foo", "the last row, the one that was turned off");
});

// ---------------------------------------------------------------- R153: reasons in the dialog ----------------------------------------------------------------

test("AC-D5-REV-2 (R153-5) a locked file, an access rule that denies write and a harmless access rule are listed apart with their reason; the rest is replaced and the rules stay", async () => {
  const s = await dialogScene({ "a.txt": "foo\n", "b.txt": "foo\n", "c.txt": "foo\n", "d.txt": "foo\n" }, {}, undefined, {
    setup: (host, k, dir) => { lockFile(join(dir, "a.txt")); aclFile(join(dir, "b.txt"), "everyone deny write"); aclFile(join(dir, "c.txt"), "group:staff allow read"); },
  });
  const reasons = { "a.txt": /not writable|locked/i, "b.txt": /not writable|access rule/i, "c.txt": /access rules/i };
  for (const [p, re] of Object.entries(reasons)) {
    const row = s.d.node(`apart:${p}`);
    assert.ok(row, p);
    assert.ok(s.k.walk(row).flatMap((x) => x.kids.filter((c) => typeof c === "string")).some((w) => re.test(w)), `${p}: ${re}`);
  }
  assert.ok(s.d.said("1 match in 1 file"));
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  assert.equal(readText(s.dir, "d.txt"), "bar\n");
  for (const p of ["a.txt", "b.txt", "c.txt"]) assert.equal(readText(s.dir, p), "foo\n", p);
});

test("AC-D5-REV-2 (R153-5) when the look at a file fails the file is skipped: at the review it is listed apart, and if it fails only at the press nothing is written", async () => {
  const early = await dialogScene({ "a.txt": "foo\n" }, {}, { breakLooks: "reject" }, { wait: false });
  await early.d.settle((m) => m.said(/0 matches|No match|apart|Cannot/i) || m.node("apart:a.txt"));
  assert.ok(!early.d.ids().some((id) => id.startsWith("check-")), "nothing can be checked");
  if (early.d.node("replace-run")) early.d.press("replace-run");
  await early.d.idle();
  assert.deepEqual(early.host.calls.writes, []);
  for (const mode of ["reject", "code"]) {
    const late = await dialogScene({ "a.txt": "foo\n", "b.txt": "foo\n" });
    late.host.breakLooks = mode;
    late.d.press("replace-run");
    assert.ok(await done(late.d));
    assert.deepEqual(late.host.calls.writes, [], mode);
    assert.deepEqual(world(late.dir), late.start, mode);
    assert.ok(late.d.words().some((w) => w.includes("a.txt") && w.length > 8), "named with a reason");
  }
});

test("AC-D5-REV-2 (R153-2) a link put in the place of a file after the review is skipped at the press: \"is a link\", the target is untouched", async () => {
  const s = await dialogScene({ "a.txt": "KEY=foo\n", ".env": "KEY=foo\nSECRET=1\n", "b.txt": "foo\n" });
  rmSync(join(s.dir, "a.txt"));
  link(s.dir, join(s.dir, ".env"), "a.txt");
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  assert.equal(readText(s.dir, ".env"), "KEY=foo\nSECRET=1\n");
  assert.ok(s.d.words().some((w) => w.includes("a.txt") && /link/i.test(w)), JSON.stringify(s.d.words()));
  assert.equal(readText(s.dir, "b.txt"), "bar\n");
});

test("AC-D5-REV-2 (R153-6) unsaved edits are matched by REAL path, at the review and at the press (another spelling of the same file)", async () => {
  const spell = (dir) => join(dir, "a.txt").replace(/^\/private/, "");
  const early = await dialogScene({ "a.txt": "foo\n", "b.txt": "foo\n" }, {}, undefined, { setup: (host, k, dir) => { k.state.shared[UNSAVED_KEY] = { path: spell(dir) }; } });
  assert.ok(early.d.node("apart:a.txt"), "listed apart at the review");
  const late = await dialogScene({ "a.txt": "foo\n", "b.txt": "foo\n" });
  late.k.state.shared[UNSAVED_KEY] = { path: spell(late.dir) };
  late.d.press("replace-run");
  assert.ok(await done(late.d));
  assert.equal(readText(late.dir, "a.txt"), "foo\n");
  assert.equal(readText(late.dir, "b.txt"), "bar\n");
});

// ---------------------------------------------------------------- R153-4: the way back is stored as it goes ----------------------------------------------------------------

test("AC-D5-UNDO-1 (R153-4) a run that hangs on the third file (then Stop and close) keeps the way back of the first two: the Undo puts them back", async () => {
  const s = await dialogScene(Object.fromEntries(["a", "b", "c", "d"].map((n) => [`${n}.txt`, "foo\n"])));
  let n = 0;
  s.host.hooks.neverOn = () => n++ === 2;
  s.d.press("replace-run");
  while (s.host.calls.writes.length < 3) await new Promise((resolve) => { setImmediate(resolve); });
  await s.d.idle({ tasks: 1, pending: 1 });
  s.d.press("replace-stop");
  await s.d.close();
  const u = await mountDialog(s.k, { props: { undo: true } });
  assert.ok(await u.settle((m) => m.node("replace-undo")), `Undo is offered; ${JSON.stringify(u.words())}`);
  u.press("replace-undo");
  assert.ok(await u.settle((m) => m.said(/Put back 2 files/)), JSON.stringify(u.words()));
  assert.deepEqual(world(s.dir), s.start);
});

test("AC-D5-UNDO-1 (R153-4) a write that lands and then fails counts as written (the file is read again): the outcome and the Undo have it", async () => {
  const s = await dialogScene({ "a.txt": "foo\n", "b.txt": "foo\n" }, {}, undefined, { setup: (host) => { host.hooks.landThenThrow = (p) => p.endsWith("/a.txt"); } });
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  assert.ok(s.d.said(/Replaced 2 matches in 2 files/), JSON.stringify(s.d.words()));
  assert.ok(s.d.node("replace-undo"));
  s.d.press("replace-undo");
  assert.ok(await s.d.settle((m) => m.said(/Put back 2 files/)));
  assert.deepEqual(world(s.dir), s.start);
});

test("AC-D5-UNDO-1 (R153-4) an Undo that skips a file keeps the way back of that file: the Undo is offered again and works once the unsaved edit is gone", async () => {
  const s = await dialogScene({ "a.txt": "foo\n", "b.txt": "foo\n" });
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  await s.d.close();
  s.k.state.shared[UNSAVED_KEY] = { path: join(s.dir, "b.txt").replace(/^\/private/, "") };
  const u = await mountDialog(s.k, { props: { undo: true } });
  assert.ok(await u.settle((m) => m.node("replace-undo")));
  u.press("replace-undo");
  assert.ok(await u.settle((m) => m.said(/Put back 1 file/)), JSON.stringify(u.words()));
  assert.ok(u.words().some((w) => w.includes("b.txt") && /unsaved/i.test(w)), "b.txt is named");
  assert.equal(readText(s.dir, "b.txt"), "bar\n");
  assert.ok(u.node("replace-undo"), "the way back of b.txt is still there");
  s.k.state.shared[UNSAVED_KEY] = null;
  const v = await mountDialog(s.k, { props: { undo: true } });
  assert.ok(await v.settle((m) => m.node("replace-undo")), JSON.stringify(v.words()));
  v.press("replace-undo");
  assert.ok(await v.settle(() => readText(s.dir, "b.txt") === "foo\n"));
  assert.deepEqual(world(s.dir), s.start);
});

test("AC-D5-UNDO-1 (R153-9) 14 files that are under the limit before and over it after the replace: the review says there will be no Undo, and the outcome has none", async () => {
  const body = `${"y".repeat(849000)}\n${"foo\n".repeat(300)}`;
  const s = await dialogScene(Object.fromEntries(Array.from({ length: 14 }, (_, i) => [`f${i}.txt`, body])), { to: "x".repeat(60) });
  assert.ok(s.d.said(NO_UNDO), `warned before the press; ${JSON.stringify(s.d.words().slice(0, 6))}`);
  s.d.press("replace-run");
  assert.ok(await s.d.settle((m) => m.said(/Replaced 4200 matches in 14 files/)), JSON.stringify(s.d.words().slice(0, 4)));
  assert.equal(s.d.node("replace-undo"), null);
});

// ---------------------------------------------------------------- WR-3: Stop, close, failures, never answered ----------------------------------------------------------------

const many = () => Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`f${i}.txt`, `foo ${i}\n`]));

test("AC-D5-WR-3 Stop ends after the file being written: the outcome says it, the rest is untouched, and the files written can be undone", async () => {
  const s = await dialogScene(many());
  const gate = s.host.hold(() => true);
  s.d.press("replace-run");
  await gate.arrived;
  const first = s.host.calls.writes[0].path;
  assert.ok(s.d.node("replace-stop"), "Stop is there while it writes");
  s.d.press("replace-stop");
  gate.release();
  assert.ok(await done(s.d), JSON.stringify(s.d.words()));
  assert.equal(s.host.calls.writes.length, 1, "after Stop no other file is tried");
  assert.deepEqual(Object.keys(world(s.dir)).filter((p) => readText(s.dir, p).startsWith("bar")), [first.slice(s.dir.length + 1)], "the file being written is finished, never half written; the others are as they were");
  assert.ok(s.d.said(/Replaced 1 match in 1 file/), JSON.stringify(s.d.words()));
  const rest = ["f0.txt", "f1.txt", "f2.txt", "f3.txt"].filter((f) => !first.endsWith(f));
  for (const f of rest) assert.ok(s.d.words().some((w) => w.includes(f) && /stop/i.test(w)), `${f} is named with its reason`);
  assert.ok(s.d.node("replace-undo"), "a replace stopped half way can be undone");
  s.d.press("replace-undo");
  assert.ok(await s.d.settle(() => !readText(s.dir, first.slice(s.dir.length + 1)).startsWith("bar")));
  assert.deepEqual(world(s.dir), s.start);
  noStale(s.d);
});

test("AC-D5-WR-3 closing the dialog during the write ends after the file being written; a write that answers after the close is a real write, kept for Undo", async () => {
  const s = await dialogScene(many());
  const gate = s.host.hold(() => true);
  s.d.press("replace-run");
  await gate.arrived;
  const first = s.host.calls.writes[0].path.slice(s.dir.length + 1);
  await s.d.close();
  gate.release();
  await s.d.idle();
  assert.equal(s.host.calls.writes.length, 1, "closing ends the run after the file being written");
  assert.deepEqual(Object.keys(world(s.dir)).filter((p) => readText(s.dir, p).startsWith("bar")), [first], "the write the host was doing finished; no other file");
  const u = await mountDialog(s.k, { props: { undo: true } });
  assert.ok(await u.settle((m) => m.node("replace-undo")), `the way back is there after the close; ${JSON.stringify(u.words())}`);
  u.press("replace-undo");
  assert.ok(await u.settle(() => !readText(s.dir, first).startsWith("bar")));
  assert.deepEqual(world(s.dir), s.start);
  noStale(s.d, u);
});

test("AC-D5-WR-3 a write that never answers: Stop and close do not throw, no later file is written, and the stuck file is never written by the module itself again", async () => {
  const s = await dialogScene(many());
  let n = 0;
  s.host.hooks.neverOn = () => n++ === 0;
  s.d.press("replace-run");
  while (s.host.calls.writes.length < 1) await new Promise((resolve) => { setImmediate(resolve); });
  await s.d.idle({ tasks: 1, pending: 1 });
  assert.ok(s.d.node("replace-stop"));
  s.d.press("replace-stop");
  await s.d.close();
  await s.d.idle({ tasks: 1, pending: 1 });
  assert.deepEqual(world(s.dir), s.start, "nothing was written");
  assert.equal(s.host.calls.writes.length, 1, "no second write of the stuck file and none of the others");
  noStale(s.d);
});

test("AC-D5-WR-3 a file that fails: the others go on, the outcome names it with its reason, the counts are the files really written", async () => {
  const s = await dialogScene(many());
  s.host.hooks.failWrite = (p) => p.endsWith("/f2.txt");
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  assert.ok(s.d.said(/Replaced 3 matches in 3 files/), JSON.stringify(s.d.words()));
  assert.ok(s.d.words().some((w) => w.includes("f2.txt") && w.length > "f2.txt".length + 3), "f2.txt named with a reason");
  assert.equal(readText(s.dir, "f2.txt"), "foo 2\n");
  assert.equal(readText(s.dir, "f3.txt"), "bar 3\n");
  assert.deepEqual(Object.keys(world(s.dir)).sort(), ["f0.txt", "f1.txt", "f2.txt", "f3.txt"], "no temporary file");
});

test("AC-D5-REV-3 two dialogs for the same replace: pressing both never applies it twice, and the way back still puts the files back", async () => {
  const s = await dialogScene({ "a.txt": "a\nb a\n" }, { query: "a", to: "aa" });
  const second = await dialogFor(s.k, s.dir, { query: "a", to: "aa" });
  assert.ok(await second.settle((m) => m.node("replace-run")));
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  second.press("replace-run");
  assert.ok(await done(second));
  assert.equal(readText(s.dir, "a.txt"), "aa\nb aa\n", "applied once");
  const u = await mountDialog(s.k, { props: { undo: true } });
  assert.ok(await u.settle((m) => m.node("replace-undo")), JSON.stringify(u.words()));
  u.press("replace-undo");
  assert.ok(await u.settle(() => readText(s.dir, "a.txt") === "a\nb a\n"), "the first replace is still the last one that wrote");
  assert.deepEqual(world(s.dir), s.start);
});

// ---------------------------------------------------------------- UNDO-1 live ----------------------------------------------------------------

test("AC-D5-UNDO-1 the Undo of the outcome puts back each file that still has the text of the replace; a file changed since is left alone and named; undo twice is nothing", async () => {
  const s = await dialogScene({ "a.txt": FOO, "b.txt": "foo\n", "c.txt": "foo\n", "d.txt": "foo\n" });
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  writeFileSync(join(s.dir, "b.txt"), "bar\nlater edit\n");
  unlinkSync(join(s.dir, "c.txt"));
  chmodSync(join(s.dir, "d.txt"), 0o444);
  s.d.press("replace-undo");
  assert.ok(await s.d.settle(() => readText(s.dir, "a.txt") === FOO));
  await s.d.quiet(4);
  assert.equal(readText(s.dir, "b.txt"), "bar\nlater edit\n", "their later edit is left alone");
  assert.ok(s.d.words().some((w) => w.includes("b.txt")) && s.d.words().some((w) => w.includes("c.txt")) && s.d.words().some((w) => w.includes("d.txt")), `named: ${JSON.stringify(s.d.words())}`);
  assert.equal(readText(s.dir, "d.txt"), "bar\n", "a file that became read-only is not written");
  assert.equal(existsSync(join(s.dir, "c.txt")), false, "a deleted file is not created");
  const writes = s.host.calls.writes.length;
  if (s.d.node("replace-undo")) s.d.press("replace-undo");
  await s.d.quiet(4);
  assert.equal(s.host.calls.writes.length, writes, "a second undo writes nothing");
  noStale(s.d);
});

test("AC-D5-UNDO-1 a later replace takes the place of the way back: Undo last replace puts back that one only; the Undo of an older outcome does not touch the newer files", async () => {
  const s = await dialogScene({ "a.txt": "foo\n" }, { query: "foo", to: "bar" });
  s.d.press("replace-run");
  assert.ok(await done(s.d));
  const two = await dialogFor(s.k, s.dir, { query: "bar", to: "baz" });
  assert.ok(await two.settle((m) => m.node("replace-run")));
  two.press("replace-run");
  assert.ok(await done(two));
  assert.equal(readText(s.dir, "a.txt"), "baz\n");
  s.d.draw();
  if (s.d.node("replace-undo")) s.d.press("replace-undo");
  await s.d.quiet(6);
  assert.equal(readText(s.dir, "a.txt"), "baz\n", "the first outcome's Undo does not overwrite the newer replace");
  const u = await mountDialog(s.k, { props: { undo: true } });
  assert.ok(await u.settle((m) => m.node("replace-undo")), JSON.stringify(u.words()));
  u.press("replace-undo");
  assert.ok(await u.settle(() => readText(s.dir, "a.txt") === "bar\n"), "the last replace only: baz goes back to bar, not to foo");
});

test("AC-D5-UNDO-1 over the limit of the way back (24 million characters) the review says before the press that there will be no Undo, and the outcome has none", async () => {
  const files = Object.fromEntries(Array.from({ length: 28 }, (_, i) => [`big${i}.txt`, `${"y".repeat(899000)}\nfoo ${i}\n`]));
  const s = await dialogScene(files);
  assert.ok(s.d.said(NO_UNDO), `warned before the press: ${JSON.stringify(s.d.words().slice(0, 8))}`);
  s.d.press("replace-run");
  assert.ok(await s.d.settle((m) => m.said(/Replaced 28 matches in 28 files/)), JSON.stringify(s.d.words().slice(0, 6)));
  assert.equal(s.d.node("replace-undo"), null);
  const u = await mountDialog(s.k, { props: { undo: true } });
  await u.quiet(6);
  assert.equal(u.node("replace-undo"), null, "no way back to offer");
  const small = await dialogScene({ "a.txt": FOO });
  assert.equal(small.d.said(NO_UNDO), false, "a small replace has an Undo and says nothing about it");
});

// ---------------------------------------------------------------- Cancel, Escape, words ----------------------------------------------------------------

test("AC-D5-WORDS-1 every control of the dialog has a label or a tooltip; Escape closes only while nothing is being written", async () => {
  const s = await dialogScene({ "a.txt": FOO });
  const { d, k } = s;
  for (const id of ["replace-all", "replace-none", "replace-cancel", "replace-run"]) {
    const n = d.need(id);
    assert.ok(k.walk(n).flatMap((x) => x.kids.filter((c) => typeof c === "string")).some((t) => t.length > 1) || k.callsOf(n, "tooltip").length, `${id} has words`);
  }
  const gate = s.host.hold((p) => p.endsWith("/a.txt"));
  d.press("replace-run");
  await gate.arrived;
  d.draw();
  assert.ok(d.node("replace-stop"), "Stop is a button with words");
  assert.ok(k.walk(d.need("replace-stop")).flatMap((x) => x.kids.filter((c) => typeof c === "string")).includes("Stop"));
  gate.release();
  assert.ok(await done(d));
  assert.ok(d.node("replace-close"));
  noStale(d);
});

// ---------------------------------------------------------------- Files: the unsaved edits it tells ----------------------------------------------------------------

test("AC-D5-REV-2 Files writes shared(\"slate-herdr.files.unsaved\"): null at its start, { path } while a file has unsaved edits, null again after Discard, and only when it changes", async () => {
  const h = await boot({ files: { "a.js": "one\n", "b.js": "bee\n" } });
  assert.ok(Object.hasOwn(h.k.state.shared, UNSAVED_KEY) && h.k.state.shared[UNSAVED_KEY] === null, `set to null at its start; shared: ${JSON.stringify(Object.keys(h.k.state.shared))}`);
  const writes = recordShared(h.k);
  await h.click("a.js");
  await h.press("files-edit");
  await h.redraw();
  assert.equal(h.k.state.shared[UNSAVED_KEY], null, "opening and editing mode are not an edit");
  await h.type("one\nmore\n");
  await h.redraw();
  assert.deepEqual(h.k.state.shared[UNSAVED_KEY], { path: "/work/proj/a.js" });
  await h.type("one\nmore and more\n");
  await h.redraw();
  await h.redraw();
  assert.equal(writes.to(UNSAVED_KEY).length, 1, "written once, when it changed (not at every keystroke or draw)");
  assert.ok(!JSON.stringify(h.k.state.shared[UNSAVED_KEY]).includes("more"), "a path only, never the text");
  await h.click("b.js");
  await h.press("files-ask-discard");
  await h.redraw();
  assert.equal(h.k.state.shared[UNSAVED_KEY], null);
  assert.equal(writes.to(UNSAVED_KEY).length, 2);
});

test("AC-D5-REV-2 Files: after Save the unsaved key is null again", async () => {
  const h = await boot({ files: { "a.js": "one\n" } });
  await h.click("a.js");
  await h.press("files-edit");
  await h.redraw();
  await h.type("one\nmore\n");
  await h.redraw();
  assert.deepEqual(h.k.state.shared[UNSAVED_KEY], { path: "/work/proj/a.js" });
  await h.press("files-save");
  await h.redraw();
  assert.equal(h.k.state.shared[UNSAVED_KEY], null);
});
