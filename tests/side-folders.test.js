// AC-D3-FLD-1, 3, 5, 6, 7: the pure folder model of mods/sh-side (side-folders.js, a modified port of the powertools model.js).
// CONTRACT these tests assume (the spec names the functions; the argument shapes are fixed here, in one place):
//   readFolders(raw, parents) -> m      raw = shared("space.folders"), parents = shared("space.folders.parents"); anything may be damaged.
//                                       m.parents is the repaired { folderId: parentFolderId } map (the value to store under "space.folders.parents").
//   foldersRecord(m) -> record          the value to store under "space.folders": { root: [spaceId | { id, name, folded, on, spaces }], projects, ...unknown }
//   addFolder(m, { id, name, on, parent, dest })   id is given by the caller (the model stays pure); dest: { start } | { before: ref } | { after: ref }, default the end
//   renameFolder(m, id, name)   removeFolder(m, id)   setFolded(m, id, folded)
//   moveFolder(m, id, dest)     dest: { into: folderId | null } | { before } | { after }
//   moveSpace(m, space, dest)   dest: { folder: folderId | null, start | before | after }, default the end
//   folderOf(m, space) -> folder | null     pathOf(m, id) -> "Outer / Inner"
//   pruneFolders(m, machineList, spaceList)  like archive.js prunedSpaces: ids of closed spaces go only on a machine whose layout is "ready"
// Every function returns a new model and never changes its input; a refused change returns a model with the same record.
// The record format is the powertools one (R97): `projects` and every field this code does not know stay as stored.
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const F = () => load("mods/sh-side/side-folders.js");

const fd = (id, spaces = [], extra = {}) => ({ id, name: id, folded: false, on: null, spaces, ...extra });
const rec = (list, projects = {}, extra = {}) => ({ root: list, projects, ...extra });
const read = (f, list, parents = {}, projects = {}, extra = {}) => f.readFolders(rec(list, projects, extra), parents);
const ref = (e) => (typeof e === "string" ? e : e.id);
const order = (r) => r.root.map(ref);
const folderIn = (r, id) => r.root.find((e) => typeof e === "object" && e !== null && e.id === id);
const clone = (v) => JSON.parse(JSON.stringify(v));
const machineOf = (id) => (id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : null);
const allSpaces = (r) => r.root.flatMap((e) => (typeof e === "string" ? [e] : e.spaces));
function deepFreeze(v) {
  if (v && typeof v === "object") { Object.freeze(v); for (const k of Object.values(v)) deepFreeze(k); }
  return v;
}
const chain = (parents, id) => {
  const seen = [];
  for (let at = id; at !== undefined; at = parents[at]) { if (seen.includes(at)) return null; seen.push(at); }
  return seen;
};

test("FLD-7 a clean record reads and writes back as it is, with its parents and every unknown field", async () => {
  const f = await F();
  const raw = rec(
    ["s1", fd("a", ["s2"], { color: "red", extra: { deep: [1, 2] } }), "box/s9", fd("b", ["box/s7"], { on: "box" }), fd("c", [])],
    { 'dir:[null,"/w/p"]': "a" },
    { version: 3, note: "kept" },
  );
  const parents = { c: "a" };
  const m = f.readFolders(raw, parents);
  assert.deepEqual(f.foldersRecord(m), raw);
  assert.deepEqual(m.parents, parents);
  assert.deepEqual(f.foldersRecord(f.readFolders(f.foldersRecord(m), m.parents)), raw, "reading what it wrote changes nothing");
});

test("FLD-7 a space listed twice stays where it is first; entries that are not a folder or a space id are dropped; nothing throws", async () => {
  const f = await F();
  const raw = rec(["s1", fd("a", ["s2", "s1", "s2", 7, null, ""]), "s1", null, 42, { name: "no id" }, fd("a", []), fd("", []), "", "s3"]);
  const r = f.foldersRecord(f.readFolders(raw, {}));
  assert.equal(r.root[0], "s1");
  assert.deepEqual(folderIn(r, "a").spaces, ["s2"]);
  assert.equal(r.root.filter((e) => typeof e === "object" && e.id === "a").length, 1, "one folder a");
  assert.deepEqual(allSpaces(r).slice().sort(), ["s1", "s2", "s3"], "every space once");
  assert.ok(r.root.every((e) => typeof e === "string" ? e !== "" : typeof e.id === "string" && e.id !== ""));
});

test("FLD-7 a store that is not a record reads as empty", async () => {
  const f = await F();
  for (const bad of [null, undefined, "x", 5, [], { root: "no" }, { root: {} }, { projects: 1 }]) {
    const r = f.foldersRecord(f.readFolders(bad, undefined));
    assert.deepEqual(r.root, [], `root of ${JSON.stringify(bad)}`);
  }
  for (const bad of [null, "x", 5, [], { a: 1 }]) assert.deepEqual(f.readFolders(rec([fd("a")]), bad).parents, {}, `parents ${JSON.stringify(bad)}`);
});

test("FLD-7 parent links that do not hold are dropped: a loop loses one link, a missing folder, itself and another machine's folder lose theirs", async () => {
  const f = await F();
  const raw = rec([fd("a"), fd("b"), fd("c"), fd("d", [], { on: "box" }), fd("e")]);
  const m = f.readFolders(raw, { a: "b", b: "a", c: "a", d: "a", z: "a", e: "e", x: 5 });
  for (const id of ["a", "b", "c", "d", "e"]) assert.ok(chain(m.parents, id), `${id} has no loop above it`);
  assert.equal(["a", "b"].filter((id) => id in m.parents).length, 1, "the loop keeps one of its two links");
  assert.equal(m.parents.c, "a", "a valid link into the loop stays");
  for (const id of ["d", "e", "z", "x"]) assert.ok(!(id in m.parents), `${id} has no parent`);
});

test("FLD-7 a folder with no machine and one that holds another machine's spaces still hold their own machine's spaces only", async () => {
  const f = await F();
  const raw = rec([{ id: "a", name: "A", folded: false, spaces: ["s1", "box/s2", "s3"] }, fd("b", ["box/s4", "s5"], { on: "box" }), "s6"]);
  const r = f.foldersRecord(f.readFolders(raw, {}));
  for (const e of r.root.filter((x) => typeof x === "object")) {
    assert.ok(e.on === null || typeof e.on === "string", `folder ${e.id} has a machine`);
    for (const s of e.spaces) assert.equal(machineOf(s), e.on, `${s} in folder ${e.id} (${e.on})`);
  }
  assert.deepEqual(allSpaces(r).slice().sort(), ["box/s2", "box/s4", "s1", "s3", "s5", "s6"], "no space lost, none twice");
});

test("FLD-7 `projects` of the stored record is kept as it is, through every change", async () => {
  const f = await F();
  const projects = { 'dir:[null,"/w/p"]': "a", 'repo:["box","/srv/x"]': "gone", odd: 5, nested: { k: [1] } };
  let m = read(f, [fd("a", ["s1"]), fd("b", [], { on: "box" }), "s2"], {}, projects);
  const same = () => assert.deepEqual(f.foldersRecord(m).projects, projects);
  same();
  m = f.addFolder(m, { id: "n", name: "N", on: null }); same();
  m = f.renameFolder(m, "a", "Renamed"); same();
  m = f.moveSpace(m, "s2", { folder: "a" }); same();
  m = f.moveFolder(m, "n", { into: "a" }); same();
  m = f.setFolded(m, "a", true); same();
  m = f.removeFolder(m, "a"); same();
  m = f.pruneFolders(m, [{ name: null, layout: "ready" }], []); same();
});

test("FLD-7 a write keeps what the code does not know: fields of the record and of a folder survive every change", async () => {
  const f = await F();
  const raw = rec([fd("a", ["s1"], { color: "red" }), fd("b", [], { tag: { x: 1 } }), "s2"], {}, { version: 3, note: "kept" });
  let m = f.readFolders(raw, {});
  m = f.renameFolder(m, "a", "A2");
  m = f.moveSpace(m, "s2", { folder: "a" });
  m = f.setFolded(m, "a", true);
  m = f.moveFolder(m, "b", { before: "a" });
  m = f.addFolder(m, { id: "n", name: "N", on: null });
  const r = f.foldersRecord(m);
  assert.equal(r.version, 3);
  assert.equal(r.note, "kept");
  assert.equal(folderIn(r, "a").color, "red");
  assert.deepEqual(folderIn(r, "b").tag, { x: 1 });
});

test("a model is never changed by a function that takes it, and the inputs of readFolders stay as they were", async () => {
  const f = await F();
  const raw = deepFreeze(rec(["s1", fd("a", ["s2", "s3"]), fd("b", [], { color: "x" }), fd("c", ["s4"])], { k: "a" }, { v: 1 }));
  const parents = deepFreeze({ c: "a" });
  const m = deepFreeze(f.readFolders(raw, parents));
  const before = clone([f.foldersRecord(m), m.parents]);
  const changes = [
    () => f.addFolder(m, { id: "n1", name: "N", on: null, dest: { start: true } }),
    () => f.addFolder(m, { id: "n2", name: "N", parent: "a" }),
    () => f.renameFolder(m, "a", "X"),
    () => f.removeFolder(m, "a"),
    () => f.moveFolder(m, "b", { into: "a" }),
    () => f.moveFolder(m, "c", { before: "b" }),
    () => f.moveSpace(m, "s1", { folder: "a" }),
    () => f.moveSpace(m, "s2", { folder: null }),
    () => f.setFolded(m, "a", true),
    () => f.pruneFolders(m, [{ name: null, layout: "ready" }], []),
  ];
  for (const change of changes) {
    const next = change();
    assert.notEqual(next, m, "a new model");
  }
  assert.deepEqual(clone([f.foldersRecord(m), m.parents]), before);
});

test("FLD-3 addFolder puts a folder at the place asked, with a cleaned name, closed to nothing, on the machine given", async () => {
  const f = await F();
  const m = read(f, ["s1", fd("a", ["s2"]), "s3"]);
  const rec1 = f.foldersRecord(f.addFolder(m, { id: "n1", name: "  Work  ", on: null, dest: { start: true } }));
  assert.deepEqual(order(rec1), ["n1", "s1", "a", "s3"]);
  const n1 = folderIn(rec1, "n1");
  assert.equal(n1.name, "Work");
  assert.equal(n1.folded, false);
  assert.equal(n1.on, null);
  assert.deepEqual(n1.spaces, []);
  assert.deepEqual(order(f.foldersRecord(f.addFolder(m, { id: "n2", name: "N", on: null }))), ["s1", "a", "s3", "n2"], "the end by default");
  assert.deepEqual(order(f.foldersRecord(f.addFolder(m, { id: "n3", name: "N", on: null, dest: { before: "a" } }))), ["s1", "n3", "a", "s3"]);
  assert.deepEqual(order(f.foldersRecord(f.addFolder(m, { id: "n4", name: "N", on: null, dest: { after: "a" } }))), ["s1", "a", "n4", "s3"]);
  assert.equal(folderIn(f.foldersRecord(f.addFolder(m, { id: "n5", name: "N", on: "box" })), "n5").on, "box");
});

test("FLD-3 a subfolder takes its parent's machine and is stored as a link in the parents map", async () => {
  const f = await F();
  const m = read(f, [fd("a", [], { on: "box" }), fd("b")]);
  const next = f.addFolder(m, { id: "n", name: "Sub", on: null, parent: "a" });
  assert.equal(next.parents.n, "a");
  assert.equal(folderIn(f.foldersRecord(next), "n").on, "box", "on is the parent's, whatever was given");
  assert.deepEqual(m.parents, {}, "the input has no link");
});

test("FLD-3 renameFolder cleans the name; an empty one, or a folder that is not there, changes nothing", async () => {
  const f = await F();
  const m = read(f, [fd("a", ["s1"], { color: "red" })]);
  assert.equal(folderIn(f.foldersRecord(f.renameFolder(m, "a", "  New name ")), "a").name, "New name");
  assert.deepEqual(f.foldersRecord(f.renameFolder(m, "a", "   ")), f.foldersRecord(m));
  assert.deepEqual(f.foldersRecord(f.renameFolder(m, "ghost", "X")), f.foldersRecord(m));
});

test("FLD-3 removeFolder closes nothing: at the top, its subfolders and spaces take its place, in drawn order", async () => {
  const f = await F();
  const m = read(f, ["s0", fd("a", ["s1", "s3"]), fd("b", ["s2"]), "s9"], { b: "a" });
  const next = f.removeFolder(m, "a");
  assert.deepEqual(order(f.foldersRecord(next)), ["s0", "b", "s1", "s3", "s9"]);
  assert.ok(!("b" in next.parents) && !("a" in next.parents), "no link left");
  assert.deepEqual(folderIn(f.foldersRecord(next), "b").spaces, ["s2"], "the subfolder keeps its spaces");
});

test("FLD-3 removeFolder inside a folder hands its spaces and subfolders to its parent", async () => {
  const f = await F();
  const m = read(f, [fd("a", ["s1"]), fd("b", ["s2"]), fd("c", ["s3"])], { b: "a", c: "b" });
  const next = f.removeFolder(m, "b");
  const r = f.foldersRecord(next);
  assert.ok(!folderIn(r, "b"));
  assert.deepEqual(new Set(folderIn(r, "a").spaces), new Set(["s1", "s2"]));
  assert.deepEqual(next.parents, { c: "a" });
  assert.deepEqual(folderIn(r, "c").spaces, ["s3"]);
  assert.deepEqual(f.foldersRecord(f.removeFolder(m, "ghost")), f.foldersRecord(m));
});

test("FLD-3 moveFolder: into a folder, beside a sibling, back to the top; never into itself, into what is inside it or onto another machine", async () => {
  const f = await F();
  let m = read(f, [fd("a"), fd("b"), fd("c"), fd("x", [], { on: "box" })]);
  m = f.moveFolder(m, "b", { into: "a" });
  m = f.moveFolder(m, "c", { into: "b" });
  assert.deepEqual(m.parents, { b: "a", c: "b" });
  const refused = (next, why) => { assert.deepEqual(f.foldersRecord(next), f.foldersRecord(m), why); assert.deepEqual(next.parents, m.parents, why); };
  refused(f.moveFolder(m, "a", { into: "a" }), "into itself");
  refused(f.moveFolder(m, "a", { into: "c" }), "into what is inside it");
  refused(f.moveFolder(m, "c", { into: "x" }), "onto another machine");
  refused(f.moveFolder(m, "ghost", { into: "a" }), "a folder that is not there");
  const out = f.moveFolder(m, "c", { into: null });
  assert.ok(!("c" in out.parents), "back to the top");
  const top = read(f, [fd("a"), fd("b"), fd("c")]);
  assert.deepEqual(order(f.foldersRecord(f.moveFolder(top, "c", { before: "a" }))), ["c", "a", "b"]);
  assert.deepEqual(order(f.foldersRecord(f.moveFolder(top, "a", { after: "b" }))), ["b", "a", "c"]);
  assert.deepEqual(top.parents, {}, "siblings stay siblings");
});

test("FLD-3 moveSpace: last in a folder, at a place, out to the top; a folder of another machine or a missing one is refused", async () => {
  const f = await F();
  const m = read(f, ["s1", fd("a", ["s2", "s3"]), "s4", fd("b", [])]);
  const rec2 = (dest, space = "s1") => f.foldersRecord(f.moveSpace(m, space, dest));
  assert.deepEqual(folderIn(rec2({ folder: "a" }), "a").spaces, ["s2", "s3", "s1"]);
  assert.deepEqual(order(rec2({ folder: "a" })), ["a", "s4", "b"], "it left the top");
  assert.deepEqual(folderIn(rec2({ folder: "a", before: "s3" }), "a").spaces, ["s2", "s1", "s3"]);
  assert.deepEqual(folderIn(rec2({ folder: "a", after: "s2" }), "a").spaces, ["s2", "s1", "s3"]);
  assert.deepEqual(folderIn(rec2({ folder: "a", start: true }), "a").spaces, ["s1", "s2", "s3"]);
  assert.deepEqual(folderIn(rec2({ folder: "a", before: "nobody" }), "a").spaces, ["s2", "s3", "s1"], "an unknown place is the end");
  assert.deepEqual(order(rec2({ folder: null }, "s2")), ["s1", "a", "s4", "b", "s2"], "out of a folder: the end of the top");
  assert.deepEqual(order(rec2({ folder: null, before: "s4" }, "s2")), ["s1", "a", "s2", "s4", "b"]);
  assert.deepEqual(folderIn(rec2({ folder: "b" }, "s7"), "b").spaces, ["s7"], "a space the store did not know is added");
  assert.deepEqual(rec2({ folder: "b" }, "box/q"), f.foldersRecord(m), "another machine's space into a local folder");
  assert.deepEqual(rec2({ folder: "ghost" }), f.foldersRecord(m), "a folder that is not there");
});

test("FLD-2 setFolded keeps the state in the record; a folder that is not there changes nothing", async () => {
  const f = await F();
  const m = read(f, [fd("a"), fd("b")]);
  const folded = f.setFolded(m, "a", true);
  assert.equal(folderIn(f.foldersRecord(folded), "a").folded, true);
  assert.equal(folderIn(f.foldersRecord(folded), "b").folded, false);
  assert.equal(folderIn(f.foldersRecord(f.setFolded(folded, "a", false)), "a").folded, false);
  assert.deepEqual(f.foldersRecord(f.setFolded(m, "ghost", true)), f.foldersRecord(m));
});

test("FLD-3 folderOf names the folder that holds a space; pathOf names a folder with the ones above it", async () => {
  const f = await F();
  const m = read(f, [fd("a", ["s1"], { name: "Work" }), fd("b", ["s2"], { name: "Clients" }), fd("c", [], { name: "Acme" }), "s3"], { b: "a", c: "b" });
  assert.equal(f.folderOf(m, "s2").id, "b");
  assert.equal(f.folderOf(m, "s3"), null);
  assert.equal(f.folderOf(m, "nobody"), null);
  assert.equal(f.pathOf(m, "a"), "Work");
  assert.equal(f.pathOf(m, "b"), "Work / Clients");
  assert.equal(f.pathOf(m, "c"), "Work / Clients / Acme");
});

test("FLD-6 pruneFolders drops closed spaces only on a machine that is ready; a machine that is away, loading or unknown loses nothing; an empty folder stays", async () => {
  const f = await F();
  const m = read(f, ["s1", "s2", fd("a", ["s3", "s4"]), fd("e", []), "box/b1", fd("bx", ["box/b2", "box/b3"], { on: "box" }), "ghost/g1", "away/a1", "load/l1"]);
  const machines = [{ name: null, layout: "ready" }, { name: "box", layout: "unavailable" }, { name: "away", layout: "unavailable" }, { name: "load", layout: "loading" }];
  const open = [{ id: "s1" }, { id: "s3" }];
  const r = f.foldersRecord(f.pruneFolders(m, machines, open));
  assert.deepEqual(order(r), ["s1", "a", "e", "box/b1", "bx", "ghost/g1", "away/a1", "load/l1"]);
  assert.deepEqual(folderIn(r, "a").spaces, ["s3"]);
  assert.deepEqual(folderIn(r, "bx").spaces, ["box/b2", "box/b3"], "box is away: nothing lost");
  assert.deepEqual(folderIn(r, "e").spaces, [], "an empty folder stays");
  const back = [{ name: null, layout: "ready" }, { name: "box", layout: "ready" }];
  const r2 = f.foldersRecord(f.pruneFolders(m, back, [{ id: "s1" }, { id: "s2" }, { id: "s3" }, { id: "s4" }, { id: "box/b1" }, { id: "box/b3" }]));
  assert.deepEqual(folderIn(r2, "bx").spaces, ["box/b3"], "box is ready: its closed space goes");
  assert.deepEqual(folderIn(r2, "bx").on, "box");
  assert.deepEqual(f.foldersRecord(f.pruneFolders(m, machines, [])), f.foldersRecord(f.pruneFolders(m, machines, [])), "same answer twice");
});

test("FLD-6 pruneFolders with nothing to drop gives the same record", async () => {
  const f = await F();
  const m = read(f, ["s1", fd("a", ["s2"])], { }, { k: "a" }, { v: 1 });
  const machines = [{ name: null, layout: "ready" }];
  assert.deepEqual(f.foldersRecord(f.pruneFolders(m, machines, [{ id: "s1" }, { id: "s2" }])), f.foldersRecord(m));
});
