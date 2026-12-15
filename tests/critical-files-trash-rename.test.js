// AC-B2-FILES-11..14 [critical: data] (and the Files part of AC-B2-FILES-15): Delete goes to the macOS Trash after a confirm card; Rename is
// create-only. Reason: a file or folder lost to a stray click, or overwritten by a rename. Real temp folders; the trash program is the
// FakeTrash of tests/support/real-host.js (it moves the item into <root>/FakeTrash and checks the argv is exactly ["-s", "-v", <absolute path>] (Vault: ["-s", <absolute path>]) and prints the "# Moved" line).
// Contract fixed here for the code author (mods/sh-files/files-io.js; deps = { exec } only, no other host call):
//   trashItem({ root, abs, remote, deps }) -> Promise<{ ok: true, trashed, id } | { ok: false, reason }>   never throws (D1, R101)
//     refused BEFORE any trash call (reason in words): remote ("Works on this Mac only", and not one exec call), abs not absolute, abs outside
//     root after ".." and symlinks resolve (also through a link in a parent folder), abs the root itself (also "root/", "root/.", "root/sub/..").
//     Then exactly: deps.exec("/usr/bin/trash", ["-s", "-v", abs]); then a check that the item is gone: if it is not (the program said 0 but the
//     item stayed, or it failed) -> { ok: false, reason } with the word "Trash" in it. Never rm, rmdir, unlink, find -delete.
//   renameItem({ root, abs, name, remote, deps }) -> Promise<{ ok: true, path } | { ok: false, reason }>   never throws
//     same guard as trashItem; name rules = renameError (files-model.js) against a fresh listing of the folder; the move is create-only
//     ("/bin/mv" with -n, or an equal one) asked right after a second check of the target; then the target must exist and the source be gone.
//   countInside({ abs, deps }) -> Promise<number>   the items below a folder (files and folders, all levels, links not followed).
//   module: menu rows "delete" and "rename" (target { path, dir }) post a request that main.js runs from render. Delete shows the card
//     "files-confirm" (item name; for a folder "and N items inside") with "files-confirm-ok" (Move to Trash), "files-confirm-cancel" (Cancel),
//     the backdrop "files-confirm-backdrop" (a click cancels) and Esc on the card cancels. Rename shows "files-rename": an input prefilled with
//     the name, "files-rename-ok", "files-rename-cancel"; a refused name shows its reason and the prompt stays; Esc cancels.
//     Unsaved edits on the item (or on a file inside a folder item) ask first with the card of critical-files-unsaved.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realHost } from "./support/real-host.js";
import { b2kit } from "./support/b2-kit.js";
import { boot, cleanup, load } from "./support/files-b2-harness.js";

after(cleanup);
const temps = [];
after(() => { for (const t of temps) rmSync(t, { recursive: true, force: true }); });

let io;
async function ioModule() {
  if (!io) { await b2kit(); io = await load("mods/sh-files/files-io.js"); }
  for (const name of ["trashItem", "renameItem", "countInside"]) assert.equal(typeof io[name], "function", `files-io.js exports ${name}`);
  return io;
}

// A temp world: <temp>/proj is the Files root, <temp>/outside is next to it. A spy on exec records every call.
function world({ trash = "ok" } = {}) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-trash-")));
  temps.push(temp);
  const proj = join(temp, "proj"), outside = join(temp, "outside");
  mkdirSync(proj);
  mkdirSync(outside);
  const host = realHost({ root: temp, trash });
  const calls = [];
  const deps = { exec: async (cmd, args, opts) => { calls.push([cmd, args]); return host.exec(cmd, args, opts); } };
  const put = (path, text = "x") => { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, text); return path; };
  const trashCalls = () => calls.filter(([cmd]) => /(^|\/)trash$/i.test(cmd));
  const moveCalls = () => calls.filter(([cmd, args]) => /(^|\/)mv$/.test(cmd) || (cmd === "sh" && /\bmv\b/.test((args ?? []).join(" "))));
  return { temp, proj, outside, host, calls, deps, put, trashCalls, moveCalls };
}
const here = (w, abs) => existsSync(abs) || (() => { try { lstatSync(abs); return true; } catch { return false; } })();

// ---- Delete: the argv and the gone check ----
test("AC-B2-FILES-12 the item goes to the Trash with exactly /usr/bin/trash -s <absolute path>, then it is checked gone", async () => {
  const { trashItem } = await ioModule();
  const w = world();
  const abs = w.put(join(w.proj, "a.txt"));
  const id = `${lstatSync(abs).dev}:${lstatSync(abs).ino}:Regular File`;
  const r = await trashItem({ root: w.proj, abs, remote: false, deps: w.deps });
  assert.deepEqual(r, { ok: true, trashed: join(w.temp, "FakeTrash", "0-a.txt"), id });
  assert.deepEqual(w.trashCalls(), [["/usr/bin/trash", ["-s", "-v", abs]]]);
  assert.equal(here(w, abs), false, "the item is gone");
  assert.equal(readdirSync(join(w.proj, "..", "proj")).length, 0);
  assert.equal(readdirSync(join(w.temp, "FakeTrash")).length, 1, "it is in the (fake) Trash");
});

test("AC-B2-FILES-12 a name that starts with - is not read as a flag: the path is absolute, so it starts with /", async () => {
  const { trashItem } = await ioModule();
  const w = world();
  for (const name of ["-rf", "--help", "-", "a b  c.txt", "it's \"q\".txt", "$(x) `y`;z.txt", "mañana.txt", "mañana2.txt".normalize("NFD")]) {
    const abs = w.put(join(w.proj, name));
    const r = await trashItem({ root: w.proj, abs, remote: false, deps: w.deps });
    assert.equal(r.ok, true, name);
    const [, args] = w.trashCalls().at(-1);
    assert.deepEqual(args, ["-s", "-v", abs]);
    assert.ok(args[2].startsWith("/"), "absolute");
    assert.equal(here(w, abs), false);
  }
});

test("AC-B2-FILES-12 a folder with files inside goes to the Trash whole", async () => {
  const { trashItem } = await ioModule();
  const w = world();
  w.put(join(w.proj, "d", "one.txt"));
  w.put(join(w.proj, "d", "deep", "two.txt"));
  const abs = join(w.proj, "d");
  assert.equal((await trashItem({ root: w.proj, abs, remote: false, deps: w.deps })).ok, true);
  assert.equal(here(w, abs), false);
  assert.deepEqual(w.trashCalls(), [["/usr/bin/trash", ["-s", "-v", abs]]]);
});

test("AC-B2-FILES-12 the program says 0 but the item is still there: the mod says why in words and the item stays", async () => {
  const { trashItem } = await ioModule();
  const w = world({ trash: "stuck" });
  const abs = w.put(join(w.proj, "a.txt"), "keep");
  const r = await trashItem({ root: w.proj, abs, remote: false, deps: w.deps });
  assert.equal(r.ok, false);
  assert.match(r.reason, /trash/i);
  assert.equal(readFileSync(abs, "utf8"), "keep");
});

test("AC-B2-FILES-12 the program fails: the mod says why in words, never throws, and nothing else is tried", async () => {
  const { trashItem } = await ioModule();
  for (const mode of ["fail", "missing"]) {
    const w = world({ trash: mode });
    const abs = w.put(join(w.proj, "a.txt"), "keep");
    const r = await trashItem({ root: w.proj, abs, remote: false, deps: w.deps });
    assert.equal(r.ok, false, mode);
    assert.match(r.reason, /trash/i, mode);
    assert.equal(readFileSync(abs, "utf8"), "keep");
    assert.equal(w.trashCalls().length, 1, `${mode}: one call, no retry`);
    assert.ok(w.calls.every(([cmd]) => !/(^|\/)(rm|rmdir|unlink)$/.test(cmd)), "no permanent delete after a failure");
  }
});

test("AC-B2-FILES-12 never rm, rmdir, unlink or find -delete, in any outcome", async () => {
  const { trashItem } = await ioModule();
  for (const mode of ["ok", "fail", "stuck", "missing"]) {
    const w = world({ trash: mode });
    const abs = w.put(join(w.proj, "a.txt"));
    await trashItem({ root: w.proj, abs, remote: false, deps: w.deps });
    for (const [cmd, args] of w.calls) {
      assert.doesNotMatch(String(cmd), /(^|\/)(rm|rmdir|unlink)$/, `${mode}: ${cmd}`);
      for (const a of args ?? []) {
        assert.doesNotMatch(String(a), /(^|[\s;&|(])(rm|rmdir|unlink)(\s|$)/, `${mode}: ${a}`);
        assert.notEqual(a, "-delete");
      }
    }
  }
});

test("AC-B2-FILES-12 the source of sh-files has no rm, rmdir, unlink or other permanent delete", async () => {
  // The Files code itself (the lib copies in the folder hold data words such as the "unlink" change type of context.js).
  const dir = new URL("../mods/sh-files/", import.meta.url).pathname;
  const own = readdirSync(dir).filter((n) => n === "main.js" || /^files-.*\.js$/.test(n));
  assert.ok(own.length >= 4, `the Files files: ${own}`);
  for (const f of own) {
    const src = readFileSync(`${dir}${f}`, "utf8").replace(/\/\/[^\n]*/g, "");
    assert.doesNotMatch(src, /(?<![\w$])(rm|rmSync|unlink|unlinkSync|rmdir|rmdirSync)\s*\(/, f);
    assert.doesNotMatch(src, /\b(?:exec|run|spawn)\s*\(\s*["'`](?:[\w.\/-]*\/)?(rm|rmdir|unlink)["'`]/, f);
    assert.doesNotMatch(src, /\[\s*["'`](?:[\w.\/-]*\/)?(rm|rmdir|unlink)["'`]\s*,/, f);
    assert.doesNotMatch(src, /["'`][^"'`\n]*\b(rm|rmdir|unlink)\s+-/, f);
    assert.doesNotMatch(src, /["'`]-delete["'`]/, f);
  }
});

// ---- Delete: refused before any call ----
function refusals(w) {
  mkdirSync(join(w.proj, "sub"));
  const secret = w.put(join(w.outside, "secret.txt"), "outside data");
  symlinkSync(w.outside, join(w.proj, "link"));
  return [
    ["outside the root", secret],
    ["a system path", "/etc/hosts"],
    ["a .. that leaves the root", `${w.proj}/../outside/secret.txt`],
    ["a .. deeper in the path", `${w.proj}/sub/../../outside/secret.txt`],
    ["through a symlink in a parent folder", join(w.proj, "link", "secret.txt")],
    ["the root itself", w.proj],
    ["the root with a slash", `${w.proj}/`],
    ["the root with a dot", `${w.proj}/.`],
    ["the root through ..", `${w.proj}/sub/..`],
    ["a relative path", "a.txt"],
    ["an empty path", ""],
  ];
}

test("AC-B2-FILES-12 a path outside the root, the root itself or a path that is not absolute is refused before any trash call, with the reason in words", async () => {
  const { trashItem } = await ioModule();
  const w = world();
  w.put(join(w.proj, "a.txt"));
  for (const [what, abs] of refusals(w)) {
    const r = await trashItem({ root: w.proj, abs, remote: false, deps: w.deps });
    assert.equal(r.ok, false, what);
    assert.equal(typeof r.reason, "string", what);
    assert.ok(r.reason.length > 0, what);
  }
  assert.deepEqual(w.trashCalls(), [], "the Trash program was never called");
  assert.equal(readFileSync(join(w.outside, "secret.txt"), "utf8"), "outside data");
  assert.ok(existsSync(w.proj) && existsSync(join(w.proj, "a.txt")));
});

test("AC-B2-FILES-12 a remote space is refused without one call to the host", async () => {
  const { trashItem } = await ioModule();
  const w = world();
  const abs = w.put(join(w.proj, "a.txt"));
  const r = await trashItem({ root: w.proj, abs, remote: true, deps: w.deps });
  assert.equal(r.ok, false);
  assert.match(r.reason, /Mac/i);
  assert.deepEqual(w.calls, []);
  assert.ok(existsSync(abs));
});

// ---- the count the card shows ----
test("AC-B2-FILES-11 countInside counts the items below a folder, all levels, files and folders", async () => {
  const { countInside } = await ioModule();
  const w = world();
  for (let i = 1; i <= 10; i++) w.put(join(w.proj, "d", `f${i}.txt`));
  w.put(join(w.proj, "d", "sub", "x.txt"));
  assert.equal(await countInside({ abs: join(w.proj, "d"), deps: w.deps }), 12);
  mkdirSync(join(w.proj, "empty"));
  assert.equal(await countInside({ abs: join(w.proj, "empty"), deps: w.deps }), 0);
});

test("AC-B2-FILES-11 countInside does not follow a link out of the folder", async () => {
  const { countInside } = await ioModule();
  const w = world();
  w.put(join(w.proj, "d", "a.txt"));
  for (let i = 0; i < 5; i++) w.put(join(w.outside, `o${i}.txt`));
  symlinkSync(w.outside, join(w.proj, "d", "link"));
  assert.equal(await countInside({ abs: join(w.proj, "d"), deps: w.deps }), 2, "the file and the link");
});

// ---- Rename ----
test("AC-B2-FILES-14 Rename moves a file to a new name in its folder, then the target exists and the source is gone", async () => {
  const { renameItem } = await ioModule();
  const w = world();
  const abs = w.put(join(w.proj, "a.txt"), "mine");
  const r = await renameItem({ root: w.proj, abs, name: "b.txt", remote: false, deps: w.deps });
  assert.deepEqual(r, { ok: true, path: join(w.proj, "b.txt") });
  assert.equal(readFileSync(join(w.proj, "b.txt"), "utf8"), "mine");
  assert.equal(here(w, abs), false);
});

test("AC-B2-FILES-14 Rename of a folder moves it with its content", async () => {
  const { renameItem } = await ioModule();
  const w = world();
  w.put(join(w.proj, "d", "in.txt"), "inside");
  const r = await renameItem({ root: w.proj, abs: join(w.proj, "d"), name: "e", remote: false, deps: w.deps });
  assert.equal(r.ok, true);
  assert.equal(readFileSync(join(w.proj, "e", "in.txt"), "utf8"), "inside");
  assert.equal(here(w, join(w.proj, "d")), false);
});

test("AC-B2-FILES-14 the move is create-only: it carries -n (or an equal flag) and never -f", async () => {
  const { renameItem } = await ioModule();
  const w = world();
  const abs = w.put(join(w.proj, "a.txt"));
  await renameItem({ root: w.proj, abs, name: "b.txt", remote: false, deps: w.deps });
  const moves = w.moveCalls();
  assert.equal(moves.length, 1, "one move");
  const [cmd, args] = moves[0];
  const words = [cmd, ...args].join(" ");
  assert.match(words, /(^|\s)-n(\s|$)|-[a-zA-Z]*n[a-zA-Z]*\s/, `mv -n; saw: ${words}`);
  assert.doesNotMatch(words, /(^|\s)-[a-zA-Z]*f/, "no -f");
});

test("AC-B2-FILES-14 a name that exists is refused with the reason, the prompt can stay; nothing is moved and nothing is overwritten", async () => {
  const { renameItem } = await ioModule();
  const w = world();
  const abs = w.put(join(w.proj, "a.txt"), "mine");
  w.put(join(w.proj, "b.txt"), "theirs");
  for (const name of ["b.txt", "B.TXT"]) {
    const r = await renameItem({ root: w.proj, abs, name, remote: false, deps: w.deps });
    assert.equal(r.ok, false, name);
    assert.equal(r.reason, `${name} already exists`);
  }
  assert.equal(readFileSync(join(w.proj, "b.txt"), "utf8"), "theirs");
  assert.equal(readFileSync(abs, "utf8"), "mine");
  assert.deepEqual(w.moveCalls(), [], "not even a move call");
});

test("AC-B2-FILES-14 an empty name, . , .. and a name with / are refused with the reason of New file here, and nothing moves", async () => {
  const { renameItem } = await ioModule();
  const { newFileError } = await load("mods/sh-files/files-model.js");
  const w = world();
  const abs = w.put(join(w.proj, "a.txt"), "mine");
  for (const name of ["", "   ", ".", "..", "x/y", "../escape.txt", "/etc/x"]) {
    const r = await renameItem({ root: w.proj, abs, name, remote: false, deps: w.deps });
    assert.equal(r.ok, false, JSON.stringify(name));
    assert.equal(r.reason, newFileError(name, []), JSON.stringify(name));
  }
  assert.deepEqual(w.moveCalls(), []);
  assert.equal(readFileSync(abs, "utf8"), "mine");
  assert.equal(here(w, join(w.temp, "escape.txt")), false);
});

test("AC-B2-FILES-14 R33 a rename that only changes the letter case is refused with the reason in words; the name it already has too", async () => {
  const { renameItem } = await ioModule();
  const w = world();
  const abs = w.put(join(w.proj, "readme.md"), "mine");
  const caseOnly = await renameItem({ root: w.proj, abs, name: "README.md", remote: false, deps: w.deps });
  assert.equal(caseOnly.ok, false);
  assert.match(caseOnly.reason, /case/i);
  const same = await renameItem({ root: w.proj, abs, name: "readme.md", remote: false, deps: w.deps });
  assert.equal(same.ok, false);
  assert.deepEqual(w.moveCalls(), []);
  assert.equal(readFileSync(abs, "utf8"), "mine");
});

test("AC-B2-FILES-14 a target that appears between the check and the move is never overwritten", async () => {
  const { renameItem } = await ioModule();
  const w = world();
  const abs = w.put(join(w.proj, "a.txt"), "mine");
  const target = join(w.proj, "b.txt");
  const racing = {
    exec: async (cmd, args, opts) => {
      const isMove = /(^|\/)mv$/.test(cmd) || (cmd === "sh" && /\bmv\b/.test((args ?? []).join(" ")));
      if (isMove && !existsSync(target)) writeFileSync(target, "theirs, made a moment ago");
      return w.deps.exec(cmd, args, opts);
    },
  };
  const r = await renameItem({ root: w.proj, abs, name: "b.txt", remote: false, deps: racing });
  assert.equal(r.ok, false, "the rename did not happen");
  assert.equal(typeof r.reason, "string");
  assert.equal(readFileSync(target, "utf8"), "theirs, made a moment ago", "their file is untouched");
  assert.equal(readFileSync(abs, "utf8"), "mine", "the source is still where it was");
});

test("AC-B2-FILES-14 a folder that appears as the target between the check and the move gets nothing moved over it; the rename reports no success", async () => {
  const { renameItem } = await ioModule();
  const w = world();
  const abs = w.put(join(w.proj, "a.txt"), "mine");
  const target = join(w.proj, "b.txt");
  const racing = {
    exec: async (cmd, args, opts) => {
      const isMove = /(^|\/)mv$/.test(cmd) || (cmd === "sh" && /\bmv\b/.test((args ?? []).join(" ")));
      if (isMove && !existsSync(target)) { mkdirSync(target); writeFileSync(join(target, "marker.txt"), "theirs"); }
      return w.deps.exec(cmd, args, opts);
    },
  };
  const r = await renameItem({ root: w.proj, abs, name: "b.txt", remote: false, deps: racing });
  assert.equal(r.ok, false, "a rename that ended inside another folder is not a success");
  assert.equal(readFileSync(join(target, "marker.txt"), "utf8"), "theirs");
  assert.equal(readFileSync(abs, "utf8"), "mine", "the source is still where it was");
  assert.equal(existsSync(join(target, "a.txt")), false, "nothing was moved into their folder");
});

test("AC-B2-FILES-12 a link inside the root that points inside the root: the argv is the link path and the target stays", async () => {
  const { trashItem } = await ioModule();
  const w = world();
  const real = w.put(join(w.proj, "real.txt"), "keep");
  const link = join(w.proj, "link.txt");
  symlinkSync(real, link);
  const r = await trashItem({ root: w.proj, abs: link, remote: false, deps: w.deps });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(w.trashCalls(), [["/usr/bin/trash", ["-s", "-v", link]]]);
  assert.equal(here(w, link), false, "the link is gone");
  assert.equal(readFileSync(real, "utf8"), "keep", "the target stays");
});

test("AC-B2-FILES-14 renaming a link inside the root that points inside the root moves the link only; the target stays", async () => {
  const { renameItem } = await ioModule();
  const w = world();
  const real = w.put(join(w.proj, "real.txt"), "keep");
  const link = join(w.proj, "link.txt");
  symlinkSync(real, link);
  const r = await renameItem({ root: w.proj, abs: link, name: "moved.txt", remote: false, deps: w.deps });
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(lstatSync(join(w.proj, "moved.txt")).isSymbolicLink(), true);
  assert.equal(here(w, link), false);
  assert.equal(readFileSync(real, "utf8"), "keep");
  const [, args] = w.moveCalls()[0];
  assert.ok(args.includes(link), "the move names the link path");
});

test("AC-B2-FILES-14 a name with spaces, quotes, $(x), backticks and an n with tilde (NFC and NFD) renames as typed", async () => {
  const { renameItem } = await ioModule();
  for (const name of ["a b  c.txt", "it's \"q\".txt", "$(x) `y`;z.txt", "mañana.txt", "mañana.txt".normalize("NFD")]) {
    const w = world();
    const abs = w.put(join(w.proj, "a.txt"), "mine");
    const r = await renameItem({ root: w.proj, abs, name, remote: false, deps: w.deps });
    assert.equal(r.ok, true, `${name}: ${JSON.stringify(r)}`);
    assert.equal(readFileSync(join(w.proj, name), "utf8"), "mine", name);
    assert.equal(here(w, abs), false);
    assert.equal(readdirSync(w.proj).length, 1, "one entry");
  }
});

test("AC-B2-FILES-14 the source disappeared before the move: a refusal in words, no throw", async () => {
  const { renameItem } = await ioModule();
  const w = world();
  const abs = join(w.proj, "gone.txt");
  const r = await renameItem({ root: w.proj, abs, name: "b.txt", remote: false, deps: w.deps });
  assert.equal(r.ok, false);
  assert.equal(typeof r.reason, "string");
  assert.equal(here(w, join(w.proj, "b.txt")), false);
});

test("AC-B2-FILES-14 outside the root, the root itself, through a symlink and not absolute: refused before any move", async () => {
  const { renameItem } = await ioModule();
  const w = world();
  w.put(join(w.proj, "a.txt"));
  for (const [what, abs] of refusals(w)) {
    const r = await renameItem({ root: w.proj, abs, name: "renamed.txt", remote: false, deps: w.deps });
    assert.equal(r.ok, false, what);
    assert.equal(typeof r.reason, "string", what);
  }
  assert.deepEqual(w.moveCalls(), []);
  assert.equal(readFileSync(join(w.outside, "secret.txt"), "utf8"), "outside data");
  assert.equal(here(w, join(w.outside, "renamed.txt")), false);
});

test("AC-B2-FILES-14 a remote space is refused without one call to the host", async () => {
  const { renameItem } = await ioModule();
  const w = world();
  const abs = w.put(join(w.proj, "a.txt"));
  const r = await renameItem({ root: w.proj, abs, name: "b.txt", remote: true, deps: w.deps });
  assert.equal(r.ok, false);
  assert.match(r.reason, /Mac/i);
  assert.deepEqual(w.calls, []);
});

// ---- the module: the confirm card (real temp folder) ----
const TRASH = "/usr/bin/trash";
const cardText = (h) => h.texts().join("\n");

async function real(files, extra = {}) {
  const h = await boot({ files, real: true, ...extra });
  return h;
}

test("AC-B2-FILES-11 Delete on a file row opens a confirm card that names the file; nothing is deleted by opening it", async () => {
  const h = await real({ "a.txt": "x", "b.txt": "y" });
  await h.menu("a.txt", "delete");
  assert.ok(h.node("files-confirm"), `the card shows; ids: ${JSON.stringify(h.nodes().map((n) => n.nodeId).filter(Boolean))}`);
  assert.match(cardText(h), /a\.txt/);
  assert.ok(h.shows("Move to Trash") && h.shows("Cancel"));
  assert.ok(h.node("files-confirm-ok") && h.node("files-confirm-cancel"));
  assert.deepEqual(h.trashCalls(), []);
  assert.ok(existsSync(h.abs("a.txt")));
});

test("AC-B2-FILES-11 the card of a folder says how many items it holds (and 12 items inside)", async () => {
  const files = { "other.txt": "o" };
  for (let i = 1; i <= 10; i++) files[`d/f${i}.txt`] = "x";
  files["d/sub/x.txt"] = "x";
  const h = await real(files);
  await h.menu("d", "delete");
  assert.ok(h.node("files-confirm"));
  assert.match(cardText(h), /\bd\b/);
  assert.match(cardText(h), /and 12 items inside/);
  assert.deepEqual(h.trashCalls(), []);
});

test("AC-B2-FILES-11 only the Move to Trash button deletes: it runs /usr/bin/trash -s <absolute path> once, the item is gone and the row leaves the tree", async () => {
  const h = await real({ "a.txt": "x", "b.txt": "y" });
  await h.menu("a.txt", "delete");
  await h.press("files-confirm-ok");
  await h.redraw();
  assert.deepEqual(h.trashCalls(), [[TRASH, ["-s", "-v", h.abs("a.txt")]]]);
  assert.equal(existsSync(h.abs("a.txt")), false);
  assert.ok(existsSync(h.abs("b.txt")));
  assert.equal(h.node("file-a.txt"), null);
  assert.ok(h.node("file-b.txt"));
  assert.equal(h.node("files-confirm"), null, "the card closed");
});

test("AC-B2-FILES-11 a double click on the Move to Trash button deletes once", async () => {
  const h = await real({ "a.txt": "x" });
  await h.menu("a.txt", "delete");
  h.pressNode(h.require("files-confirm-ok"), { click_count: 2 });
  h.pressNode(h.require("files-confirm-ok"), { click_count: 2 });
  await h.redraw();
  assert.equal(h.trashCalls().length, 1);
});

test("AC-B2-FILES-11 Cancel does not delete and closes the card; Esc and a click outside (R37: out of scope) delete nothing if they exist", async () => {
  const h = await real({ "a.txt": "x" });
  await h.menu("a.txt", "delete");
  await h.press("files-confirm-cancel");
  await h.redraw();
  assert.equal(h.node("files-confirm"), null, "Cancel closed it");
  const { during } = await load("tests/support/live-cx.js");
  await h.menu("a.txt", "delete");
  assert.ok(h.node("files-confirm"));
  const key = h.k.callsOf(h.require("files-confirm"), "on_key_down")[0]?.[0];
  if (typeof key === "function") { during(h.cx, (c) => key({ key: "escape" }, c)); await h.redraw(); }
  const backdrop = h.node("files-confirm-backdrop");
  if (backdrop && h.k.handlerOf(backdrop)) { h.pressNode(backdrop); await h.redraw(); }
  assert.deepEqual(h.trashCalls(), []);
  assert.ok(existsSync(h.abs("a.txt")));
  await h.redraw();
  await h.redraw();
  assert.deepEqual(h.trashCalls(), [], "nothing deletes by itself later");
});

test("AC-B2-FILES-11 a double click on the menu row opens the card once and deletes nothing", async () => {
  const h = await real({ "a.txt": "x" });
  await h.menu("a.txt", "delete", { click_count: 2 });
  assert.ok(h.node("files-confirm"));
  await h.redraw();
  await h.redraw();
  assert.deepEqual(h.trashCalls(), []);
  assert.ok(existsSync(h.abs("a.txt")));
});

test("AC-B2-FILES-12 if the item is not gone after the call, the card or the toast says why in words", async () => {
  const h = await real({ "a.txt": "x" }, { trash: "stuck" });
  await h.menu("a.txt", "delete");
  await h.press("files-confirm-ok");
  await h.redraw();
  assert.ok(existsSync(h.abs("a.txt")));
  const said = [...h.texts(), ...h.state.toasts.map((t) => `${t.title ?? ""} ${t.body ?? ""} ${t.message ?? ""}`)].join("\n");
  assert.match(said, /Trash/, `a reason with the word Trash; said: ${said}`);
});

test("AC-B2-FILES-12 a remote space deletes nothing and calls no host function, whatever a request says", async () => {
  const h = await real({ "a.txt": "x" }, { remote: true });
  const { menuRequest } = await load("mods/sh-files/menu.js");
  const before = h.execLog.length;
  h.state.shared["slate-herdr.menu"] = menuRequest({ mod: "sh-files", op: "delete", target: { path: "a.txt", dir: false }, now: Date.now() });
  await h.redraw();
  await h.redraw();
  assert.equal(h.node("files-confirm"), null);
  assert.deepEqual(h.trashCalls(), []);
  assert.equal(h.execLog.length, before, "no exec call");
  assert.ok(existsSync(h.abs("a.txt")));
});

test("AC-B2-FILES-11 a delete request older than 5 s never opens a card", async () => {
  const h = await real({ "a.txt": "x" });
  const { menuRequest } = await load("mods/sh-files/menu.js");
  h.state.shared["slate-herdr.menu"] = menuRequest({ mod: "sh-files", op: "delete", target: { path: "a.txt", dir: false }, now: Date.now() - 6000 });
  await h.redraw();
  assert.equal(h.node("files-confirm"), null);
  assert.deepEqual(h.trashCalls(), []);
});

// ---- the module: the Rename prompt ----
const promptInput = (h) => h.nodes().find((n) => n.kind === "input")?.arg ?? null;
const submit = async (h, name) => {
  const input = promptInput(h);
  assert.ok(input, "the name field is drawn");
  input.set_value(name);
  await h.press("files-rename-ok");
  await h.redraw();
};

test("AC-B2-FILES-14 Rename opens a name prompt prefilled with the current name", async () => {
  const h = await real({ "a.txt": "x" });
  await h.menu("a.txt", "rename");
  assert.ok(h.node("files-rename"), "the prompt shows");
  assert.equal(promptInput(h).value(), "a.txt");
  assert.deepEqual(h.moveCalls(), []);
});

test("AC-B2-FILES-14 a refused name shows the reason in words, the prompt stays, and nothing moves", async () => {
  const h = await real({ "a.txt": "mine", "b.txt": "theirs", "README.md": "r" });
  await h.menu("a.txt", "rename");
  for (const [name, reason] of [["", /Name the file/], ["x/y", /cannot contain \//], ["..", /cannot be \.\./], ["b.txt", /b\.txt already exists/], ["B.TXT", /B\.TXT already exists/]]) {
    await submit(h, name);
    assert.ok(h.node("files-rename"), `the prompt stays for ${JSON.stringify(name)}`);
    assert.match(cardText(h), reason, JSON.stringify(name));
  }
  assert.deepEqual(h.moveCalls(), []);
  assert.equal(readFileSync(h.abs("a.txt"), "utf8"), "mine");
  assert.equal(readFileSync(h.abs("b.txt"), "utf8"), "theirs");
});

test("AC-B2-FILES-14 R33 a case-only rename is refused in the prompt with the reason in words", async () => {
  const h = await real({ "readme.md": "r" });
  await h.menu("readme.md", "rename");
  await submit(h, "README.md");
  assert.ok(h.node("files-rename"));
  assert.match(cardText(h), /case/i);
  assert.deepEqual(h.moveCalls(), []);
});

test("AC-B2-FILES-14 OK moves the file, closes the prompt and the tree shows the new name", async () => {
  const h = await real({ "a.txt": "mine", "b.txt": "other" });
  await h.menu("a.txt", "rename");
  await submit(h, "c.txt");
  assert.equal(h.node("files-rename"), null, "closed");
  assert.equal(readFileSync(h.abs("c.txt"), "utf8"), "mine");
  assert.equal(existsSync(h.abs("a.txt")), false);
  assert.ok(h.node("file-c.txt"));
  assert.equal(h.node("file-a.txt"), null);
  assert.equal(h.moveCalls().length, 1);
});

test("AC-B2-FILES-14 Cancel closes the prompt and moves nothing; Esc (R37: out of scope) moves nothing if it exists", async () => {
  const h = await real({ "a.txt": "mine" });
  await h.menu("a.txt", "rename");
  await h.press("files-rename-cancel");
  await h.redraw();
  assert.equal(h.node("files-rename"), null);
  await h.menu("a.txt", "rename");
  const key = h.k.callsOf(h.require("files-rename"), "on_key_down")[0]?.[0];
  const { during } = await load("tests/support/live-cx.js");
  if (typeof key === "function") { during(h.cx, (c) => key({ key: "escape" }, c)); await h.redraw(); }
  assert.deepEqual(h.moveCalls(), []);
  assert.ok(existsSync(h.abs("a.txt")));
});

test("AC-B2-FILES-14 a remote space renames nothing and calls no host function, whatever a request says", async () => {
  const h = await real({ "a.txt": "x" }, { remote: true });
  const { menuRequest } = await load("mods/sh-files/menu.js");
  const before = h.execLog.length;
  h.state.shared["slate-herdr.menu"] = menuRequest({ mod: "sh-files", op: "rename", target: { path: "a.txt", dir: false }, now: Date.now() });
  await h.redraw();
  await h.redraw();
  assert.equal(h.node("files-rename"), null);
  assert.equal(h.execLog.length, before);
});

// ---- AC-B2-FILES-15: the open file follows a rename ----
test("AC-B2-FILES-15 renaming the open file keeps it open under the new path, with the same Edit state", async () => {
  const h = await real({ "a.txt": "hello\n", "b.txt": "other\n" });
  await h.click("a.txt");
  await h.press("files-edit");
  await h.redraw();
  assert.equal(h.editor().opts.readonly, false);
  await h.menu("a.txt", "rename");
  await submit(h, "c.txt");
  assert.ok(h.node("file-c.txt"));
  assert.ok(h.k.has(h.node("file-c.txt"), "bg", "c:raised"), "the new row is the selected one");
  assert.equal(h.editor().value(), "hello\n");
  assert.equal(h.editor().opts.readonly, false, "still in Edit");
});

test("AC-B2-FILES-15 renaming a folder that holds the open file keeps the file open under the new path", async () => {
  const h = await real({ "d/c.txt": "inside\n", "z.txt": "z\n" });
  await h.click("d");
  await h.click("d/c.txt");
  assert.equal(h.editor().value(), "inside\n");
  await h.menu("d", "rename");
  await submit(h, "e");
  assert.equal(readFileSync(h.abs("e/c.txt"), "utf8"), "inside\n");
  assert.ok(h.node("file-e"), "the folder row has the new name");
  assert.ok(h.node("file-e/c.txt"), "the folder stays open and shows the file");
  assert.ok(h.k.has(h.node("file-e/c.txt"), "bg", "c:raised"));
  assert.equal(h.editor().value(), "inside\n");
});

// ---- AC-B2-FILES-13: unsaved edits ask first (fake world: no disk needed) ----
const asking = (h) => Boolean(h.node("files-ask"));
async function dirtyOpen() {
  const h = await boot({ files: { "a.js": "one\n", "b.js": "bee\n", "sub/c.js": "sea\n" } });
  await h.click("a.js");
  await h.press("files-edit");
  await h.redraw();
  await h.type("edited\n");
  return h;
}
const clean = (h) => assert.deepEqual([h.writes(), h.trashCalls(), h.moveCalls()], [[], [], []]);

test("AC-B2-FILES-13 Delete of the open file with unsaved edits shows the Save / Discard / Cancel card first, not the confirm card", async () => {
  const h = await dirtyOpen();
  await h.menu("a.js", "delete");
  assert.ok(asking(h));
  assert.equal(h.node("files-confirm"), null);
  clean(h);
  assert.equal(h.editor().value(), "edited\n");
});

test("AC-B2-FILES-13 Cancel stops the Delete: no confirm card, no trash call, no write, the edits stay", async () => {
  const h = await dirtyOpen();
  await h.menu("a.js", "delete");
  await h.press("files-ask-cancel");
  await h.redraw();
  await h.redraw();
  assert.ok(!asking(h));
  assert.equal(h.node("files-confirm"), null);
  clean(h);
  assert.equal(h.editor().value(), "edited\n");
  assert.ok(h.shows("Edited"));
});

test("AC-B2-FILES-13 Discard drops the edits and then shows the confirm card; still nothing is deleted without its button", async () => {
  const h = await dirtyOpen();
  await h.menu("a.js", "delete");
  await h.press("files-ask-discard");
  await h.redraw();
  assert.ok(h.node("files-confirm"));
  clean(h);
});

test("AC-B2-FILES-13 Save writes the edits (compare-and-swap) and then shows the confirm card", async () => {
  const h = await dirtyOpen();
  await h.menu("a.js", "delete");
  await h.press("files-ask-save");
  await h.redraw();
  assert.deepEqual(h.writes(), [["/work/proj/a.js", "edited\n", "one\n"]]);
  assert.ok(h.node("files-confirm"));
  assert.deepEqual(h.trashCalls(), []);
});

test("AC-B2-FILES-13 Delete of a folder that holds the edited file asks first; Cancel stops it", async () => {
  const h = await boot({ files: { "a.js": "one\n", "sub/c.js": "sea\n" } });
  await h.click("sub");
  await h.click("sub/c.js");
  await h.press("files-edit");
  await h.redraw();
  await h.type("edited\n");
  await h.menu("sub", "delete");
  assert.ok(asking(h));
  assert.equal(h.node("files-confirm"), null);
  await h.press("files-ask-cancel");
  await h.redraw();
  assert.equal(h.node("files-confirm"), null);
  clean(h);
  assert.equal(h.editor().value(), "edited\n");
});

test("AC-B2-FILES-13 Delete of another file does not ask: the edits are not at risk", async () => {
  const h = await dirtyOpen();
  await h.menu("b.js", "delete");
  assert.ok(!asking(h));
  assert.ok(h.node("files-confirm"));
  assert.equal(h.editor().value(), "edited\n");
});

test("AC-B2-FILES-13 Rename of the open file with unsaved edits asks first; Cancel stops it with no prompt and no move", async () => {
  const h = await dirtyOpen();
  await h.menu("a.js", "rename");
  assert.ok(asking(h));
  assert.equal(h.node("files-rename"), null);
  await h.press("files-ask-cancel");
  await h.redraw();
  assert.ok(!asking(h));
  assert.equal(h.node("files-rename"), null);
  clean(h);
  assert.equal(h.editor().value(), "edited\n");
});

test("AC-B2-FILES-13 Rename of the open file: Discard then the prompt; Rename of a folder that holds it asks too", async () => {
  const h = await dirtyOpen();
  await h.menu("a.js", "rename");
  await h.press("files-ask-discard");
  await h.redraw();
  assert.ok(h.node("files-rename"));
  const g = await boot({ files: { "a.js": "one\n", "sub/c.js": "sea\n" } });
  await g.click("sub");
  await g.click("sub/c.js");
  await g.press("files-edit");
  await g.redraw();
  await g.type("edited\n");
  await g.menu("sub", "rename");
  assert.ok(asking(g));
  assert.equal(g.node("files-rename"), null);
  clean(g);
});

// ---- R37: a question that guards data is drawn at card level, also with the sections collapsed ----
async function pickCollapsed(h, path, item) {
  h.rightClick(h.require(`file-${path}`));
  const pop = await h.popup();
  await h.press("tree");
  await h.redraw();
  await h.press("preview");
  await h.redraw();
  assert.deepEqual([...h.state.shared["slate-herdr.sections.files"].collapsed].sort(), ["preview", "tree"], "both sections are collapsed");
  h.pressNode(pop.require(`menu-${item}`));
  await h.redraw();
  await h.redraw();
}

test("AC-B2-FILES-13 R37 with the Files sections collapsed the unsaved question, the Delete confirm and the Rename prompt still draw", async () => {
  const h = await dirtyOpen();
  await pickCollapsed(h, "a.js", "delete");
  assert.ok(asking(h), "the unsaved question is drawn");
  assert.equal(h.node("files-confirm"), null);
  await h.press("files-ask-discard");
  await h.redraw();
  assert.ok(h.node("files-confirm"), "the Delete confirm is drawn");
  assert.deepEqual(h.trashCalls(), []);
  await h.press("files-confirm-cancel");
  await h.redraw();
  const g = await dirtyOpen();
  await pickCollapsed(g, "a.js", "rename");
  assert.ok(asking(g));
  await g.press("files-ask-discard");
  await g.redraw();
  assert.ok(g.node("files-rename"), "the Rename prompt is drawn");
  assert.deepEqual(g.moveCalls(), []);
});
