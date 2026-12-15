// AC-B2-VLT-14 and AC-B2-VLT-16 [critical: data]: Delete goes to the macOS Trash and Rename never overwrites. Real temp folders; the runner is
// injected and records every command (the Trash is realHost's FakeTrash: /usr/bin/trash itself never runs).
// Contract fixed here for the code author (mods/sh-vault/vault-model.js, pure async, no herdr import; vault-source.js builds the deps from vault-io.js):
//   trashNote({ vault, rel, remote, deps }) -> { ok: true, path: rel } | { ok: false, reason }
//     deps: { realPath(abs) -> real absolute path (rejects when missing), trashItem(abs) -> { ok, reason } (vault-io trashItem: it calls
//     `/usr/bin/trash -s <abs>` and checks the item is gone) }.
//     Refused BEFORE any trashItem call: remote (reason says "this Mac"), the vault root (rel ""), a rel that safeRel refuses ("..", absolute, empty
//     part), a path whose real path (after .. and symlinks) is not strictly under the real vault, an item that does not exist. Then exactly one
//     deps.trashItem(join(vault, rel)): the path is absolute. A { ok: false, reason } from it is passed on (item still there, trash failed).
//     Never rm, unlink or rmdir, in any form.
//   deleteCard({ name, kind, count }) -> { title, detail, confirm: "Move to Trash", cancel: "Cancel" }   kind "note" | "dir"; count = items inside a
//     folder (number) or null (not known). Title names the item; a folder's text has `and N items inside` ("and 1 item inside"); null says it is not known.
//   needsAnswer({ note, dirty, rel }) -> boolean: true only when the open `note` has unsaved edits (`dirty`) and `rel` is that note or a folder that
//     holds it (path prefix `rel + "/"`, so "sub" does not hold "sub2/x.md"); false for no open note, the root or another item (AC-B2-VLT-15).
//   renameNote({ vault, rel, kind, typed, remote, deps }) -> { ok: true, from: rel, to } | { ok: false, reason }    kind "note" | "dir"
//     deps: { listNames(absDir), moveItem(absSrc, absDst) -> { ok, code, reason } (vault-io moveItem: `mv -n` then a check that the target exists and
//     the source is gone) }.
//     A note keeps .md (a typed .md is not doubled); a folder gets the name as typed. Same rules as New note: validateName (no empty, "/", "." or "..",
//     hidden), the name must not exist in the same folder (case-insensitive, Unicode-insensitive; the item's own name does not count as taken but a name
//     that differs from it only in case is REFUSED, R33, reason says "case"). The folder is LISTED right before the move; then exactly one deps.moveItem.
//     Refused before any call: remote, the vault root, an unsafe rel.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realHost } from "./support/real-host.js";

const hooks = `export const resolve = (s, c, n) => s === "herdr" ? { url: "data:text/javascript,export const exec=0,readTextFile=0,writeTextFile=0", shortCircuit: true } : n(s, c);`;
register(`data:text/javascript,${encodeURIComponent(hooks)}`);

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const model = () => load("mods/sh-vault/vault-model.js");

const roots = [];
after(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

function tree(dir, base = dir) {
  return readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((e) => {
    const p = join(dir, e.name), rel = p.slice(base.length + 1);
    if (e.isSymbolicLink()) return [`${rel} -> link`];
    return e.isDirectory() ? [`${rel}/`, ...tree(p, base)] : [`${rel}: ${readFileSync(p, "utf8")}`];
  });
}

async function setup({ trash = "ok" } = {}) {
  const temp = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-vtr-")));
  roots.push(temp);
  const vault = join(temp, "vault");
  mkdirSync(join(vault, "sub", "deep"), { recursive: true });
  mkdirSync(join(vault, "empty-folder"));
  mkdirSync(join(temp, "outside"));
  writeFileSync(join(vault, "Alpha.md"), "alpha text");
  writeFileSync(join(vault, "Beta.md"), "beta text");
  writeFileSync(join(vault, "-rf.md"), "dash name");
  writeFileSync(join(vault, "sub", "Gamma.md"), "gamma text");
  writeFileSync(join(vault, "sub", "deep", "Delta.md"), "delta text");
  writeFileSync(join(temp, "outside", "secret.md"), "outside the vault");
  symlinkSync(join(temp, "outside"), join(vault, "escape"));
  symlinkSync(join(temp, "outside", "secret.md"), join(vault, "leak.md"));
  symlinkSync(join(vault, "Beta.md"), join(vault, "link-in.md")); // a note that is a link to another note INSIDE the vault
  const host = realHost({ root: temp, trash });
  const io = await load("lib/vault-io.js");
  const log = [], calls = [];
  const rec = { exec: async (cmd, args) => { log.push([cmd, args]); return host.exec(cmd, args); } };
  const deps = {
    realPath: async (p) => { calls.push(["realPath", p]); return realpathSync(p); },
    trashItem: (abs) => { calls.push(["trashItem", abs]); return io.trashItem(abs, rec); },
    listNames: (dir) => { calls.push(["listNames", dir]); return io.listNames(dir, rec); },
    moveItem: (src, dst) => { calls.push(["moveItem", src, dst]); return io.moveItem(src, dst, rec); },
  };
  return { temp, vault, host, deps, log, calls, io, rec };
}
const names = (calls) => calls.map((c) => c[0]);
// What a dep call can change: listing, moving, trashing. A path check (realPath) changes nothing.
const effects = (calls) => calls.filter(([n]) => ["listNames", "moveItem", "trashItem"].includes(n));
const trashCalls = (log) => log.filter(([cmd, args]) => /(^|\/)trash$/i.test(cmd) || args.some((a) => /(^|\/)trash$/i.test(String(a))));

// ---- Delete: the Trash, argv, the gone check ----

test("AC-B2-VLT-14 a note goes to the Trash with exactly /usr/bin/trash -s <absolute path>, and the item is gone", async () => {
  const { trashNote } = await model();
  const s = await setup();
  const r = await trashNote({ vault: s.vault, rel: "Alpha.md", remote: false, deps: s.deps });
  assert.deepEqual(r, { ok: true, path: "Alpha.md" });
  assert.deepEqual(trashCalls(s.log), [["/usr/bin/trash", ["-s", join(s.vault, "Alpha.md")]]]);
  assert.deepEqual(s.host.calls, [["trash", "-s", join(s.vault, "Alpha.md")]]);
  assert.equal(existsSync(join(s.vault, "Alpha.md")), false, "gone from the vault");
  assert.equal(readdirSync(join(s.temp, "FakeTrash")).length, 1, "it is in the Trash");
  assert.equal(readFileSync(join(s.vault, "Beta.md"), "utf8"), "beta text", "the neighbor stays");
  assert.deepEqual(names(s.calls).filter((n) => n === "trashItem"), ["trashItem"], "one call");
});

test("AC-B2-VLT-14 a folder goes to the Trash as one item, with what is inside it", async () => {
  const { trashNote } = await model();
  const s = await setup();
  const r = await trashNote({ vault: s.vault, rel: "sub", remote: false, deps: s.deps });
  assert.deepEqual(r, { ok: true, path: "sub" });
  assert.equal(trashCalls(s.log).length, 1, "one trash call for the folder, none for what is inside");
  assert.deepEqual(trashCalls(s.log)[0][1], ["-s", join(s.vault, "sub")]);
  assert.equal(existsSync(join(s.vault, "sub")), false);
  assert.equal(readdirSync(join(s.temp, "FakeTrash")).length, 1);
});

test("AC-B2-VLT-14 a name that starts with - is safe: the path in argv is absolute, so it is never read as a flag", async () => {
  const { trashNote } = await model();
  const s = await setup();
  const r = await trashNote({ vault: s.vault, rel: "-rf.md", remote: false, deps: s.deps });
  assert.equal(r.ok, true);
  const [[cmd, args]] = trashCalls(s.log);
  assert.equal(cmd, "/usr/bin/trash");
  assert.deepEqual(args, ["-s", join(s.vault, "-rf.md")]);
  assert.ok(args[1].startsWith("/"));
});

const ODD = "a b 'q\" $(touch pwned) \u00f1.md";
const ODD_NFD = ODD.normalize("NFD");

test("AC-B2-VLT-14 a note that is a symlink to a note inside the vault: the link path is the argv, the link goes, its target stays", async () => {
  const { trashNote } = await model();
  const s = await setup();
  const r = await trashNote({ vault: s.vault, rel: "link-in.md", remote: false, deps: s.deps });
  assert.deepEqual(r, { ok: true, path: "link-in.md" });
  assert.deepEqual(trashCalls(s.log), [["/usr/bin/trash", ["-s", join(s.vault, "link-in.md")]]]);
  assert.equal(readFileSync(join(s.vault, "Beta.md"), "utf8"), "beta text", "the target stays");
  assert.equal(readdirSync(join(s.temp, "FakeTrash")).length, 1);
});

test("AC-B2-VLT-14 a name with spaces, quotes, $(x) and ñ (also in its NFD form) reaches the Trash as one argv item, and nothing runs", async () => {
  const { trashNote } = await model();
  for (const name of [ODD, ODD_NFD]) {
    const s = await setup();
    writeFileSync(join(s.vault, name), "odd");
    const r = await trashNote({ vault: s.vault, rel: name, remote: false, deps: s.deps });
    assert.equal(r.ok, true, name);
    assert.deepEqual(trashCalls(s.log), [["/usr/bin/trash", ["-s", join(s.vault, name)]]]);
    assert.equal(existsSync(join(s.vault, "pwned")), false, "the $(x) was not run");
    assert.equal(existsSync(join(s.temp, "pwned")), false);
  }
});

test("AC-B2-VLT-14 no command of a delete is rm, unlink or rmdir, not even inside a shell script", async () => {
  const { trashNote } = await model();
  const s = await setup();
  await trashNote({ vault: s.vault, rel: "Alpha.md", remote: false, deps: s.deps });
  await trashNote({ vault: s.vault, rel: "sub", remote: false, deps: s.deps });
  const words = s.log.flatMap(([cmd, args]) => [cmd, ...args]).join("\n");
  assert.doesNotMatch(words, /(^|[\s;&|/])(rm|unlink|rmdir)(\s|$)/);
  for (const [cmd] of s.log) assert.doesNotMatch(cmd, /(^|\/)(rm|unlink|rmdir)$/);
});

test("AC-B2-VLT-14 after the call the item must be gone: a Trash that exits 0 and leaves it is reported in words, nothing is hidden", async () => {
  const { trashNote } = await model();
  const s = await setup({ trash: "stuck" });
  const r = await trashNote({ vault: s.vault, rel: "Alpha.md", remote: false, deps: s.deps });
  assert.equal(r.ok, false);
  assert.match(r.reason, /trash/i);
  assert.match(r.reason, /still/i);
  assert.equal(readFileSync(join(s.vault, "Alpha.md"), "utf8"), "alpha text");
});

test("AC-B2-VLT-14 a Trash that fails says why and the item stays", async () => {
  const { trashNote } = await model();
  const s = await setup({ trash: "fail" });
  const r = await trashNote({ vault: s.vault, rel: "Alpha.md", remote: false, deps: s.deps });
  assert.equal(r.ok, false);
  assert.match(r.reason, /trash/i);
  assert.equal(existsSync(join(s.vault, "Alpha.md")), true);
});

test("AC-B2-VLT-14 a remote space is refused before any call", async () => {
  const { trashNote } = await model();
  const s = await setup();
  const before = tree(s.temp);
  const r = await trashNote({ vault: s.vault, rel: "Alpha.md", remote: true, deps: s.deps });
  assert.equal(r.ok, false);
  assert.match(r.reason, /this Mac/i);
  assert.deepEqual(effects(s.calls), [], "no dep was called");
  assert.deepEqual(s.log, []);
  assert.deepEqual(tree(s.temp), before);
});

test("AC-B2-VLT-14 the vault root, a path with .., an absolute path and an empty part are refused before the Trash is called", async () => {
  const { trashNote } = await model();
  const s = await setup();
  const before = tree(s.temp);
  for (const rel of ["", "..", "../outside/secret.md", "sub/../../outside", "/etc/hosts", join(s.temp, "outside", "secret.md"), "a//b", ".", "sub/.", "sub/"]) {
    const r = await trashNote({ vault: s.vault, rel, remote: false, deps: s.deps });
    assert.equal(r.ok, false, JSON.stringify(rel));
    assert.ok(r.reason.length > 0, JSON.stringify(rel));
  }
  assert.equal(names(s.calls).includes("trashItem"), false, "the Trash was never called");
  assert.deepEqual(trashCalls(s.log), []);
  assert.deepEqual(tree(s.temp), before);
});

test("AC-B2-VLT-14 a path that leaves the vault through a symlink (a folder link, a path under it, a note link) is refused; the target outside stays", async () => {
  const { trashNote } = await model();
  const s = await setup();
  const before = tree(s.temp);
  for (const rel of ["escape", "escape/secret.md", "leak.md"]) {
    const r = await trashNote({ vault: s.vault, rel, remote: false, deps: s.deps });
    assert.equal(r.ok, false, rel);
    assert.ok(r.reason.length > 0, rel);
  }
  assert.equal(names(s.calls).includes("trashItem"), false, "the Trash was never called");
  assert.deepEqual(trashCalls(s.log), []);
  assert.equal(readFileSync(join(s.temp, "outside", "secret.md"), "utf8"), "outside the vault");
  assert.deepEqual(tree(s.temp), before);
});

test("AC-B2-VLT-14 an item that is not there is refused in words and the Trash is not called", async () => {
  const { trashNote } = await model();
  const s = await setup();
  const r = await trashNote({ vault: s.vault, rel: "Missing.md", remote: false, deps: s.deps });
  assert.equal(r.ok, false);
  assert.ok(r.reason.length > 0);
  assert.deepEqual(trashCalls(s.log), []);
});

// ---- Delete: the confirm card text ----

test("AC-B2-VLT-14 deleteCard: a note's card names the note and the Trash; the buttons are Move to Trash and Cancel", async () => {
  const { deleteCard } = await model();
  const card = deleteCard({ name: "Research", kind: "note", count: null });
  assert.match(`${card.title} ${card.detail}`, /Research/);
  assert.match(`${card.title} ${card.detail}`, /Trash/);
  assert.doesNotMatch(`${card.title} ${card.detail}`, /inside/);
  assert.equal(card.confirm, "Move to Trash");
  assert.equal(card.cancel, "Cancel");
});

test("AC-B2-VLT-14 deleteCard: a folder's card says how many items it holds; one item is singular; an unknown count is said in words", async () => {
  const { deleteCard } = await model();
  const text = (c) => { const card = deleteCard({ name: "Projects", kind: "dir", count: c }); return `${card.title} ${card.detail}`; };
  assert.match(text(12), /Projects/);
  assert.match(text(12), /and 12 items inside/);
  assert.match(text(1), /and 1 item inside/);
  assert.doesNotMatch(text(1), /1 items/);
  assert.match(text(null), /not known|unknown/i);
  assert.doesNotMatch(text(null), /and \d+ items? inside/);
});

// ---- Rename ----

test("AC-B2-VLT-16 a note is renamed: the .md stays (a typed .md is not doubled), the content moves with it, the neighbors stay", async () => {
  const { renameNote } = await model();
  const s = await setup();
  const one = await renameNote({ vault: s.vault, rel: "Alpha.md", kind: "note", typed: "Renamed", remote: false, deps: s.deps });
  assert.deepEqual(one, { ok: true, from: "Alpha.md", to: "Renamed.md" });
  assert.equal(readFileSync(join(s.vault, "Renamed.md"), "utf8"), "alpha text");
  assert.equal(existsSync(join(s.vault, "Alpha.md")), false);
  const two = await renameNote({ vault: s.vault, rel: "Beta.md", kind: "note", typed: "  Second.md  ", remote: false, deps: s.deps });
  assert.deepEqual(two, { ok: true, from: "Beta.md", to: "Second.md" });
  const inner = await renameNote({ vault: s.vault, rel: "sub/Gamma.md", kind: "note", typed: "G2", remote: false, deps: s.deps });
  assert.deepEqual(inner, { ok: true, from: "sub/Gamma.md", to: "sub/G2.md" });
  assert.equal(readFileSync(join(s.vault, "sub", "G2.md"), "utf8"), "gamma text");
});

test("AC-B2-VLT-16 a folder is renamed with everything inside it; its name is kept as typed", async () => {
  const { renameNote } = await model();
  const s = await setup();
  const r = await renameNote({ vault: s.vault, rel: "sub", kind: "dir", typed: "moved", remote: false, deps: s.deps });
  assert.deepEqual(r, { ok: true, from: "sub", to: "moved" });
  assert.equal(readFileSync(join(s.vault, "moved", "Gamma.md"), "utf8"), "gamma text");
  assert.equal(readFileSync(join(s.vault, "moved", "deep", "Delta.md"), "utf8"), "delta text");
  assert.equal(existsSync(join(s.vault, "sub")), false);
  assert.equal(existsSync(join(s.vault, "moved.md")), false);
});

test("AC-B2-VLT-16 a note that is a symlink to a note inside the vault: the link is renamed, its target stays", async () => {
  const { renameNote } = await model();
  const s = await setup();
  const r = await renameNote({ vault: s.vault, rel: "link-in.md", kind: "note", typed: "linked", remote: false, deps: s.deps });
  assert.deepEqual(r, { ok: true, from: "link-in.md", to: "linked.md" });
  assert.equal(readFileSync(join(s.vault, "Beta.md"), "utf8"), "beta text");
  assert.equal(readFileSync(join(s.vault, "linked.md"), "utf8"), "beta text", "the link still points at Beta");
  assert.equal(existsSync(join(s.vault, "link-in.md")), false);
});

test("AC-B2-VLT-16 a name with spaces, quotes, $(x) and ñ is renamed as one name; its NFC and NFD forms count as the same name", async () => {
  const { renameNote } = await model();
  const s = await setup();
  const typed = ODD.replace(/\.md$/, "");
  const r = await renameNote({ vault: s.vault, rel: "Alpha.md", kind: "note", typed: typed.normalize("NFD"), remote: false, deps: s.deps });
  assert.equal(r.ok, true);
  assert.equal(readFileSync(join(s.vault, r.to), "utf8"), "alpha text");
  assert.equal(existsSync(join(s.temp, "pwned")), false);
  const again = await renameNote({ vault: s.vault, rel: "Beta.md", kind: "note", typed: typed.normalize("NFC"), remote: false, deps: s.deps });
  assert.equal(again.ok, false, "the same name in the other Unicode form is taken");
  assert.match(again.reason, /already exists/i);
  assert.equal(readFileSync(join(s.vault, "Beta.md"), "utf8"), "beta text");
});

test("AC-B2-VLT-15 needsAnswer: unsaved edits in the open note ask before Delete or Rename of that note or a folder that holds it, and only then", async () => {
  const { needsAnswer } = await model();
  const ask = (note, dirty, rel) => needsAnswer({ note, dirty, rel });
  assert.equal(ask("Alpha.md", true, "Alpha.md"), true);
  assert.equal(ask("sub/Gamma.md", true, "sub"), true, "a folder that holds it");
  assert.equal(ask("sub/deep/Delta.md", true, "sub"), true);
  assert.equal(ask("Alpha.md", false, "Alpha.md"), false, "no unsaved edits");
  assert.equal(ask("Alpha.md", true, "Beta.md"), false, "another note");
  assert.equal(ask("sub2/Gamma.md", true, "sub"), false, "a folder whose name only starts the same");
  assert.equal(ask(null, true, "Alpha.md"), false, "no note open");
  assert.equal(ask("Alpha.md", true, ""), false, "the root is refused anyway");
});

test("AC-B2-VLT-16 the move is create-only (mv -n), the folder is listed right before it, and the paths are absolute", async () => {
  const { renameNote } = await model();
  const s = await setup();
  await renameNote({ vault: s.vault, rel: "Alpha.md", kind: "note", typed: "Renamed", remote: false, deps: s.deps });
  assert.deepEqual(effects(s.calls), [["listNames", s.vault], ["moveItem", join(s.vault, "Alpha.md"), join(s.vault, "Renamed.md")]], "list first, then one move");
  const moves = s.log.filter(([cmd, args]) => /\bmv\b/.test([cmd, ...args].join(" ")));
  assert.ok(moves.length >= 1);
  for (const [cmd, args] of moves) assert.match([cmd, ...args].join(" "), /mv -n/, "never a plain mv, which overwrites");
});

test("AC-B2-VLT-16 an empty name, a name with / or . or .., a hidden name and a name that exists (any case) are refused with a reason; nothing moves", async () => {
  const { renameNote } = await model();
  const s = await setup();
  const before = tree(s.temp);
  const refuse = async (rel, kind, typed, check) => {
    const r = await renameNote({ vault: s.vault, rel, kind, typed, remote: false, deps: s.deps });
    assert.equal(r.ok, false, `${rel} -> ${JSON.stringify(typed)}`);
    assert.ok(r.reason.length > 0);
    if (check) assert.match(r.reason, check, `${JSON.stringify(typed)}: ${r.reason}`);
  };
  for (const typed of ["", "   ", ".hidden", "a:b", "a\nb"]) await refuse("Alpha.md", "note", typed);
  for (const typed of ["a/b", "/abs", "../Beta", "x/"]) await refuse("Alpha.md", "note", typed, /\//);
  for (const typed of ["..", " .. ", "."]) await refuse("Alpha.md", "note", typed, /\.\./);
  for (const typed of ["Beta", "beta", "BETA", "BETA.md", " Beta "]) await refuse("Alpha.md", "note", typed, /already exists/i);
  await refuse("sub", "dir", "empty-folder", /already exists/i);
  await refuse("sub", "dir", "EMPTY-FOLDER", /already exists/i);
  await refuse("sub", "dir", "Alpha.md", /already exists/i);
  assert.equal(s.calls.filter((c) => c[0] === "moveItem").length, 0, "no move was tried");
  assert.deepEqual(tree(s.temp), before);
});

test("AC-B2-VLT-16 (R33) a rename that only changes the letter case is refused with the reason in words", async () => {
  const { renameNote } = await model();
  const s = await setup();
  const before = tree(s.temp);
  for (const [rel, kind, typed] of [["Alpha.md", "note", "alpha"], ["Alpha.md", "note", "ALPHA.md"], ["sub", "dir", "SUB"], ["sub/Gamma.md", "note", "gamma"]]) {
    const r = await renameNote({ vault: s.vault, rel, kind, typed, remote: false, deps: s.deps });
    assert.equal(r.ok, false, `${rel} -> ${typed}`);
    assert.match(r.reason, /case/i);
  }
  assert.equal(s.calls.filter((c) => c[0] === "moveItem").length, 0);
  assert.deepEqual(tree(s.temp), before);
});

test("AC-B2-VLT-16 a target that appears between the check and the move is never overwritten (listing, then someone writes, then the move)", async () => {
  const { renameNote } = await model();
  const s = await setup();
  let planted = false;
  const deps = { ...s.deps, listNames: async (dir) => {
    const found = await s.deps.listNames(dir);
    if (!planted) { planted = true; writeFileSync(join(s.vault, "Renamed.md"), "winner"); } // appears right after the check
    return found;
  } };
  const r = await renameNote({ vault: s.vault, rel: "Alpha.md", kind: "note", typed: "Renamed", remote: false, deps });
  assert.equal(r.ok, false);
  assert.ok(r.reason.length > 0);
  assert.equal(readFileSync(join(s.vault, "Renamed.md"), "utf8"), "winner", "the file that appeared is kept");
  assert.equal(readFileSync(join(s.vault, "Alpha.md"), "utf8"), "alpha text", "the source stays");
});

test("AC-B2-VLT-16 a folder target that appears between the check and the move is not entered or replaced either", async () => {
  const { renameNote } = await model();
  const s = await setup();
  let planted = false;
  const deps = { ...s.deps, listNames: async (dir) => {
    const found = await s.deps.listNames(dir);
    if (!planted) { planted = true; mkdirSync(join(s.vault, "moved")); writeFileSync(join(s.vault, "moved", "mine.md"), "mine"); }
    return found;
  } };
  const r = await renameNote({ vault: s.vault, rel: "sub", kind: "dir", typed: "moved", remote: false, deps });
  assert.equal(r.ok, false);
  assert.deepEqual(readdirSync(join(s.vault, "moved")), ["mine.md"], "sub was not moved into the folder that appeared");
  assert.equal(existsSync(join(s.vault, "sub", "Gamma.md")), true);
});

test("AC-B2-VLT-16 a listing that fails stops before the move; a move that cannot be confirmed is reported and not hidden", async () => {
  const { renameNote } = await model();
  const s = await setup();
  const failing = await renameNote({ vault: s.vault, rel: "Alpha.md", kind: "note", typed: "Renamed", remote: false,
    deps: { ...s.deps, listNames: async () => { throw new Error("Cannot list the folder"); } } });
  assert.equal(failing.ok, false);
  assert.match(failing.reason, /Cannot list the folder/);
  assert.equal(s.calls.filter((c) => c[0] === "moveItem").length, 0);
  const unconfirmed = await renameNote({ vault: s.vault, rel: "Alpha.md", kind: "note", typed: "Renamed", remote: false,
    deps: { ...s.deps, moveItem: async () => ({ ok: false, code: 5, reason: "The move could not be confirmed" }) } });
  assert.equal(unconfirmed.ok, false);
  assert.match(unconfirmed.reason, /could not be confirmed/);
});

test("AC-B2-VLT-16 Rename is refused in a remote space, for the vault root and for an unsafe path, before any call", async () => {
  const { renameNote } = await model();
  const s = await setup();
  const before = tree(s.temp);
  const remote = await renameNote({ vault: s.vault, rel: "Alpha.md", kind: "note", typed: "Renamed", remote: true, deps: s.deps });
  assert.equal(remote.ok, false);
  assert.match(remote.reason, /this Mac/i);
  for (const rel of ["", "..", "../outside/secret.md", "/etc/hosts", "sub/../../x", "a//b"]) {
    const r = await renameNote({ vault: s.vault, rel, kind: "dir", typed: "Renamed", remote: false, deps: s.deps });
    assert.equal(r.ok, false, JSON.stringify(rel));
    assert.ok(r.reason.length > 0);
  }
  assert.deepEqual(effects(s.calls), [], "nothing was listed or moved");
  assert.deepEqual(s.log, []);
  assert.deepEqual(tree(s.temp), before);
});
