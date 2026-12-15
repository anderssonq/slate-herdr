// AC-D1-MENU-4 [critical: data]: in a remote space Files changes nothing. Every write function refuses first, with "Works on this Mac only",
// and makes zero host calls; the menu rows that write are disabled with that reason; Copy path and Copy relative path stay.
// Real temp folders (tests/support/d1-host.js): a function that did not refuse would really move, copy, create or trash something here.
// Contract used (plan.md D1.2): each of these takes `remote` and returns { ok: false, reason: "Works on this Mac only" } before any exec:
//   files-ops-io.js  moveItem, copyItem, makeFolder, moveBack, restoreItem, openItem, revealItem
//   files-io.js      trashItem, renameItem (existing)
//   files-menu-model.js treeMenu({ row, root, remote, picked, modules, repo, changed }) -> { items: [{ id, disabled, ... }], texts, target }
// Not covered here: the key, drop and menu request handlers of the view (they call these functions); they are checked with the view tests.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, symlinkSync } from "node:fs";
import { join, relative } from "node:path";
import { d1Host, cleanup, tempRoot } from "./support/d1-host.js";
import { installD1, load } from "./support/d1-kit.js";

after(cleanup);

const MAC_ONLY = "Works on this Mac only";

function snapshot(dir) {
  const out = [];
  const walk = (abs) => {
    for (const name of readdirSync(abs).sort()) {
      const p = join(abs, name);
      const s = lstatSync(p);
      const rel = relative(dir, p);
      const id = `${s.dev}:${s.ino}`;
      if (s.isSymbolicLink()) { out.push(`${rel}|link|${id}|${readlinkSync(p)}`); } else if (s.isDirectory()) { out.push(`${rel}|dir|${id}`); walk(p); } else out.push(`${rel}|file|${id}|${readFileSync(p).toString("hex")}`);
    }
  };
  walk(dir);
  return out;
}

async function world() {
  await installD1();
  const io = await load("mods/sh-files/files-ops-io.js");
  const base = await load("mods/sh-files/files-io.js");
  const tmp = tempRoot();
  const root = join(tmp, "proj");
  mkdirSync(root);
  const host = d1Host({ root: tmp });
  host.make("proj/a.txt", "A");
  host.make("proj/sub/inner.txt", "I");
  host.make("proj/d/x.txt", "X");
  symlinkSync(join(root, "a.txt"), join(root, "ln"));
  host.make("trashed/a.txt", "T");
  let execCalls = 0;
  const deps = { exec: (...args) => { execCalls++; return host.exec(...args); } };
  return { io, base, tmp, root, host, deps, execCalls: () => execCalls, p: (...a) => join(root, ...a) };
}

// Each write function with arguments that would work on this Mac. [name, call(w) -> result].
const WRITERS = [
  ["moveItem", (w) => w.io.moveItem({ root: w.root, from: w.p("a.txt"), toDir: w.p("sub"), remote: true, deps: w.deps })],
  ["copyItem (keep)", (w) => w.io.copyItem({ root: w.root, source: w.p("a.txt"), toDir: w.p("sub"), mode: "keep", remote: true, deps: w.deps })],
  ["copyItem (duplicate)", (w) => w.io.copyItem({ root: w.root, source: w.p("a.txt"), toDir: w.root, mode: "duplicate", remote: true, deps: w.deps })],
  ["makeFolder", (w) => w.io.makeFolder({ root: w.root, dir: w.root, name: "fresh", siblings: [], remote: true, deps: w.deps })],
  ["moveBack", (w) => w.io.moveBack({ root: w.root, from: w.p("a.txt"), to: w.p("sub", "a.txt"), id: "1:1:file", remote: true, deps: w.deps })],
  ["restoreItem", (w) => w.io.restoreItem({ root: w.root, trashed: join(w.tmp, "trashed", "a.txt"), to: w.p("back.txt"), id: "1:1:file", remote: true, deps: w.deps })],
  ["openItem", (w) => w.io.openItem({ app: "default", abs: w.p("a.txt"), remote: true, deps: w.deps })],
  ["revealItem", (w) => w.io.revealItem({ abs: w.p("a.txt"), remote: true, deps: w.deps })],
  ["trashItem", (w) => w.base.trashItem({ root: w.root, abs: w.p("a.txt"), remote: true, deps: w.deps })],
  ["trashItem of a folder", (w) => w.base.trashItem({ root: w.root, abs: w.p("d"), remote: true, deps: w.deps })],
  ["trashItem of a link", (w) => w.base.trashItem({ root: w.root, abs: w.p("ln"), remote: true, deps: w.deps })],
  ["renameItem", (w) => w.base.renameItem({ root: w.root, abs: w.p("a.txt"), name: "b.txt", remote: true, deps: w.deps })],
];

for (const [name, call] of WRITERS) {
  test(`AC-D1-MENU-4 ${name} in a remote space says 'Works on this Mac only' before any host call and changes nothing`, async () => {
    const w = await world();
    const before = snapshot(w.tmp);
    const r = await call(w);
    assert.equal(r.ok, false);
    assert.equal(r.reason, MAC_ONLY);
    assert.equal(w.execCalls(), 0, "no exec");
    assert.deepEqual(w.host.calls, [], "no host call at all");
    assert.deepEqual(w.host.opened, [], "nothing was opened");
    assert.deepEqual(snapshot(w.tmp), before);
  });
}

test("AC-D1-MENU-4 makeFolder with a bad name in a remote space says the remote words, not the name rule", async () => {
  const w = await world();
  for (const name of ["", "   ", "a/b", ".", "..", undefined]) {
    const r = await w.io.makeFolder({ root: w.root, dir: w.root, name, siblings: [], remote: true, deps: w.deps });
    assert.deepEqual(r, { ok: false, reason: MAC_ONLY }, JSON.stringify(name));
  }
  assert.equal(w.execCalls(), 0);
});

test("AC-D1-MENU-4 the remote refusal comes first: it does not wait for a bad path or a missing item to be noticed", async () => {
  const w = await world();
  const calls = [
    w.io.moveItem({ root: w.root, from: "nonsense", toDir: "nonsense", remote: true, deps: w.deps }),
    w.io.copyItem({ root: w.root, source: "nonsense", toDir: "nonsense", mode: "keep", remote: true, deps: w.deps }),
    w.base.trashItem({ root: w.root, abs: w.root, remote: true, deps: w.deps }),
  ];
  for (const r of await Promise.all(calls)) assert.deepEqual(r, { ok: false, reason: MAC_ONLY });
  assert.equal(w.execCalls(), 0);
});

// ---- the menu
const ROWS = { file: { path: "a.txt", dir: false }, folder: { path: "d", dir: true }, root: { path: "", dir: true, root: true } };
const WRITING = ["new-file", "new-folder", "duplicate", "copy", "paste", "rename", "delete", "open-with", "reveal"];

function menuOf(row, extra = {}) {
  return load("mods/sh-files/files-menu-model.js").then((m) => {
    assert.equal(typeof m.treeMenu, "function", "files-menu-model.js exports treeMenu");
    return m.treeMenu({ row, root: "/work/proj", remote: true, picked: [], modules: ["files", "search", "changes"], repo: true, changed: true, ...extra });
  });
}

for (const [label, row] of Object.entries(ROWS)) {
  test(`AC-D1-MENU-4 the menu of a ${label} row in a remote space: every writing row that is there is disabled with 'Works on this Mac only'`, async () => {
    await installD1();
    const menu = await menuOf(row);
    const present = menu.items.filter((i) => WRITING.includes(i.id));
    for (const item of present) assert.equal(item.disabled, MAC_ONLY, item.id);
    if (label !== "root") assert.ok(present.length >= 7, `the rows of a ${label}: ${menu.items.map((i) => i.id).join(", ")}`);
    for (const id of ["new-file", "new-folder", "paste", "reveal"]) assert.ok(menu.items.some((i) => i.id === id), `${id} is in the ${label} menu`);
  });

  test(`AC-D1-MENU-4 the menu of a ${label} row in a remote space: Copy path${label === "root" ? "" : " and Copy relative path"} stay enabled and local`, async () => {
    await installD1();
    const menu = await menuOf(row);
    const keep = menu.items.filter((i) => i.id === "copy-path" || i.id === "copy-relative");
    assert.equal(keep.length, label === "root" ? 1 : 2);
    for (const item of keep) {
      assert.ok(!item.disabled, item.id);
      assert.equal(item.local, true, item.id);
    }
  });
}

test("AC-D1-MENU-4 the menu of several picked rows in a remote space: Copy and Delete are disabled, the two path copies stay", async () => {
  await installD1();
  const picked = [{ path: "a.txt", dir: false }, { path: "d", dir: true }];
  const menu = await menuOf({ path: "a.txt", dir: false }, { picked });
  const byId = (id) => menu.items.find((i) => i.id === id);
  assert.deepEqual(menu.items.map((i) => i.id), ["copy", "copy-path", "copy-relative", "delete"]);
  assert.equal(byId("copy").disabled, MAC_ONLY);
  assert.equal(byId("delete").disabled, MAC_ONLY);
  assert.ok(!byId("copy-path").disabled);
  assert.ok(!byId("copy-relative").disabled);
});

test("AC-D1-MENU-4 on this Mac the same rows are not disabled for the remote reason", async () => {
  await installD1();
  const m = await load("mods/sh-files/files-menu-model.js");
  const menu = m.treeMenu({ row: ROWS.file, root: "/work/proj", remote: false, picked: [], modules: ["files", "search", "changes"], repo: true, changed: true });
  for (const item of menu.items) assert.notEqual(item.disabled, MAC_ONLY, item.id);
});
