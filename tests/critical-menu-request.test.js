// [critical: data] ADR-0010 / R-B2-4 / R35: a right-click menu action comes back to its module as ONE request in
// shared("slate-herdr.menu"). The request starts New file, New note, New folder, Rename and Delete, so it must never replay.
// The tests assert EFFECTS, not how the module reaches them: after init and every render the module's look (texts, inputs),
// its exec calls, its writes, its started tasks, timers and reads. A request that "never runs" leaves exactly the look of a
// reference run that never had a request (same steps, from init on). A fresh request must change it (control).
//   - found at start (a restart), stale (5000 ms, 5001 ms, an hour), future stamp, foreign mod, damaged, unknown op: no effect
//   - already handled (A, B, A runs A once); two views of the same mod (full width) run one request once (R35)
//   - Delete and Rename: a replayed, stale, foreign or repeated request opens no card or prompt and runs no trash or mv
//   - the popup copy (props().menu) draws the rows and starts nothing
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The world is real: a scratch Files root (a.txt, b.txt, src/inner.txt, docs/x.txt) and a scratch vault (Alpha.md, Beta.md,
// sub/Gamma.md) answer through real exec and readTextFile, so a correct module can reach its confirm card or name prompt.
// Targets are relative to the root. exec runs for real, except trash, mv and rm: those are recorded and answered "done" without
// touching the disk (a test never deletes). A fresh request must REQUIRE the card or the prompt (`needs`).
const scratch = (name) => realpathSync(mkdtempSync(join(tmpdir(), `slate-herdr-menu-${name}-`)));
function seedRoots(k) {
  // One scratch parent per scenario and fixed leaf names: the looks of two scenarios differ only by the parent, which `signature` hides.
  const base = scratch("world");
  const files = join(base, "proj"), vault = join(base, "vault");
  mkdirSync(files); mkdirSync(vault);
  k.base = base;
  writeFileSync(join(files, "a.txt"), "one\n"); writeFileSync(join(files, "b.txt"), "two\n");
  mkdirSync(join(files, "src")); writeFileSync(join(files, "src", "inner.txt"), "in\n");
  mkdirSync(join(files, "docs")); writeFileSync(join(files, "docs", "x.txt"), "x\n");
  writeFileSync(join(vault, "Alpha.md"), "text of Alpha [[Beta]]\n"); writeFileSync(join(vault, "Beta.md"), "text of Beta\n");
  mkdirSync(join(vault, "sub")); writeFileSync(join(vault, "sub", "Gamma.md"), "text of Gamma\n");
  k.world.spaces = [{ id: "s1", active: true, folder: files }];
  k.focus.current = { space: "s1", tab: "t1", pane: null, terminal: null, shown: null, agent: null, cwd: files };
  k.state.shared["herdsidian.vault"] = vault;
  k.state.exec = (cmd, args = [], opts = {}) => {
    k.counts.exec++; k.counts.execCalls.push([cmd, args]);
    if (isDanger(cmd, args)) return Promise.resolve({ code: 0, stdout: "", stderr: "" });
    k.counts.pending++;
    return new Promise((resolve) => execFile(cmd, args, { cwd: opts.cwd, maxBuffer: 1 << 26, encoding: "utf8" }, (err, stdout, stderr) => {
      k.counts.pending--;
      resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr });
    }));
  };
  k.state.readTextFile = async (path) => {
    k.counts.reads.push(path);
    try { return readFileSync(path, "utf8"); } catch (e) { if (e?.code === "ENOENT") return null; throw e; }
  };
}

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const KEY = "slate-herdr.menu";
const MODS = [
  { mod: "sh-files", path: "mods/sh-files/main.js", ops: [
    { op: "new-file", target: { path: "src", kind: "dir" }, alt: { path: "docs", kind: "dir" }, needs: "prompt" },
    { op: "delete", target: { path: "a.txt", kind: "file" }, alt: { path: "b.txt", kind: "file" }, needs: "card" },
    { op: "rename", target: { path: "src", kind: "dir" }, alt: { path: "docs", kind: "dir" }, needs: "prompt" },
  ] },
  { mod: "sh-vault", path: "mods/sh-vault/main.js", ops: [
    { op: "new-note", target: { path: "", kind: "root" }, alt: { path: "sub", kind: "dir" }, needs: "prompt" },
    { op: "new-folder", target: { path: "", kind: "root" }, alt: { path: "sub", kind: "dir" }, needs: "prompt" },
    { op: "delete", target: { path: "Alpha.md", kind: "note" }, alt: { path: "Beta.md", kind: "note" }, needs: "card" },
    { op: "rename", target: { path: "Alpha.md", kind: "note" }, alt: { path: "Beta.md", kind: "note" }, needs: "prompt" },
  ] },
];
// What a fresh request must show: the confirm card of Delete, or a name prompt (an Input) for the rest.
const shown = (o, sig, ref) => (o.needs === "card" ? sig.words.includes("Move to Trash") && !ref.words.includes("Move to Trash") : sig.inputs > ref.inputs);
// A delete or a move: the command or one whole argument is trash, mv, rm or unlink, or a `sh -c` script runs one of them as a command.
// The only scripts exempt are the exact listing scripts of the two mods (their LIST_SCRIPT text, compared in full): a loop that
// calls `/usr/bin/trash -s "$p"` is a different string and is flagged.
const LISTING = ["mods/sh-files/files-io.js", "mods/sh-vault/vault-source.js"].map((rel) => {
  const m = /const LIST_SCRIPT = ('(?:[^'\\\n]|\\.)*');/.exec(readFileSync(new URL(rel, new URL("../", import.meta.url)), "utf8"));
  return m ? new Function(`return ${m[1]}`)() : null;
}).filter(Boolean);
const isDanger = (cmd, args = []) => [cmd, ...args].some((a) => /(^|\/)(trash|mv|rm|unlink)$/.test(String(a)))
  || (args[0] === "-c" && !LISTING.includes(args[1]) && /(^|[;&|(]\s*|\s)(\/usr\/bin\/trash|trash|mv|rm|unlink)\s+["'$\/\w-]/.test(String(args[1])));
const request = (spec, o, over = {}) => ({ id: `r-${Math.random().toString(36).slice(2)}`, at: Date.now(), mod: spec.mod, op: o.op, target: o.target, ...over });
const kit = async () => (await load("tests/support/b2-kit.js")).b2kit();

// One module view: init, then draws. `look` draws twice and lets the started tasks finish; it returns what the module shows.
async function mount(k, spec) {
  const { default: Module } = await load(spec.path);
  const view = new Module();
  const cx = k.cx();
  view.init({}, cx);
  return { view, cx };
}
async function look(k, ...views) {
  // Real exec and reads land over time: draw until two draws in a row show the same thing (at most about 2 s).
  let last = null, tree, stable = 0;
  for (let i = 0; i < 60 && stable < 2; i++) {
    for (const v of views) { v.view.render(v.cx); tree = v.view.render(v.cx); }
    const sig = JSON.stringify(signature(k, tree));
    // Not stable while an exec is still running (a look taken then would miss its result).
    stable = k.counts.pending === 0 && sig === last ? stable + 1 : 0;
    last = sig;
    if (stable < 2) await new Promise((resolve) => setTimeout(resolve, 30));
  }
  return signature(k, tree);
}
const signature = (k, tree) => {
  const clean = (s) => String(s).split(k.base).join("<root>");
  return {
    words: k.texts(tree).map(clean).sort(),
    inputs: k.walk(tree).filter((n) => n.kind === "input").length,
    exec: k.counts.execCalls.map((c) => clean(JSON.stringify(c))),
    writes: k.counts.writes.length,
    spawns: k.counts.spawns,
    timers: k.counts.timers,
    reads: k.counts.reads.length,
    overlays: k.state.overlays.map((o) => clean(JSON.stringify(o.spec))),
    toasts: k.state.toasts.map((t) => clean(JSON.stringify(t))),
  };
};
const effect = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
const noDanger = (k, why) => assert.deepEqual(k.counts.execCalls.filter((c) => isDanger(...c)), [], `${why}: no trash, mv or rm`);

// Runs `steps` (each a value for shared[KEY], or undefined = leave it) after an optional request found at start.
// Returns the look after every step. `views` > 1 mounts that many copies of the module.
async function scenario(spec, { atStart, steps = [], views = 1 }) {
  const k = await kit();
  k.state.props = {};
  seedRoots(k);
  if (atStart !== undefined) k.state.shared[KEY] = atStart;
  const ms = [];
  for (let i = 0; i < views; i++) ms.push(await mount(k, spec));
  const looks = [await look(k, ...ms)];
  for (const s of steps) {
    if (s !== undefined) k.state.shared[KEY] = s;
    looks.push(await look(k, ...ms));
  }
  return { k, looks, last: looks.at(-1) };
}
// The look of the same steps with no request at all.
const reference = (spec, n, views = 1) => scenario(spec, { steps: Array.from({ length: n }, () => undefined), views });

for (const spec of MODS) for (const o of spec.ops) {
  const name = `ADR-0010 ${spec.mod} ${o.op}`;
  const control = async (n) => {
    const ref = await reference(spec, n);
    const live = await scenario(spec, { steps: [...Array.from({ length: n - 1 }, () => undefined), request(spec, o)] });
    assert.ok(shown(o, live.last, ref.last), `control: a fresh ${o.op} request for this mod shows ${o.needs === "card" ? "the confirm card" : "the name prompt"}; shown: ${JSON.stringify(live.last.words)}`);
  };

  test(`${name}: a fresh request posted after start has an effect, and only once across more renders`, async () => {
    const ref = await reference(spec, 3);
    const run = await scenario(spec, { steps: [request(spec, o), undefined, undefined] });
    assert.ok(shown(o, run.looks[1], ref.looks[1]), `the request opens ${o.needs === "card" ? "the confirm card" : "the name prompt"}; shown: ${JSON.stringify(run.looks[1].words)}`);
    assert.deepEqual(run.looks[2], run.looks[1], "a second render does nothing more");
    assert.deepEqual(run.looks[3], run.looks[1], "nor a third");
  });

  test(`${name}: a request found at start never runs (shared is persisted: a restart must not replay it), work in init included`, async () => {
    for (const at of [Date.now(), Date.now() - 100, Date.now() - 4000]) {
      const ref = await reference(spec, 2);
      const run = await scenario(spec, { atStart: request(spec, o, { at }), steps: [undefined, undefined] });
      assert.deepEqual(run.last, ref.last, `a persisted request (${Date.now() - at} ms old) leaves nothing behind`);
      assert.deepEqual(run.looks[0], ref.looks[0], "not even in init and the first renders");
      noDanger(run.k, "restart");
    }
    await control(2);
  });

  test(`${name}: a stale request (5000 ms, 5001 ms, an hour) or one stamped in the future never runs`, async () => {
    for (const age of [5000, 5001, 3600000, -60000]) {
      const ref = await reference(spec, 1);
      const run = await scenario(spec, { steps: [request(spec, o, { at: Date.now() - age })] });
      assert.deepEqual(run.last, ref.last, `age ${age} ms`);
      noDanger(run.k, `age ${age}`);
    }
    await control(1);
  });

  test(`${name}: a request for another mod never runs`, async () => {
    for (const other of ["sh-files", "sh-vault", "nobody"].filter((m) => m !== spec.mod)) {
      const ref = await reference(spec, 1);
      const run = await scenario(spec, { steps: [request(spec, o, { mod: other })] });
      assert.deepEqual(run.last, ref.last, `for ${other}`);
      noDanger(run.k, `for ${other}`);
    }
    await control(1);
  });

  test(`${name}: a damaged request or an unknown op never runs and never breaks the render`, async () => {
    const bad = ["x", 7, [], { id: "1" }, { id: "1", at: "now", mod: spec.mod, op: o.op, target: o.target }, { at: Date.now(), mod: spec.mod, op: o.op, target: o.target },
      request(spec, o, { op: "format-disk" }), request(spec, o, { op: "__proto__" }), request(spec, o, { op: "constructor" }), request(spec, o, { op: undefined })];
    for (const b of bad) {
      const ref = await reference(spec, 1);
      const run = await scenario(spec, { steps: [b] });
      assert.deepEqual(run.last, ref.last, JSON.stringify(b));
      noDanger(run.k, JSON.stringify(b));
    }
    await control(1);
  });

  test(`${name}: A, then B, then A again runs A once (the handled ids are remembered, not only the last one)`, async () => {
    const A = request(spec, o), B = request(spec, o, { target: o.alt });
    const run = await scenario(spec, { steps: [A, B, A, A] });
    const ref = await reference(spec, 4);
    const [, afterA, afterB, afterA2, afterA3] = run.looks;
    assert.ok(shown(o, afterA, ref.looks[1]), "A ran");
    assert.ok(effect(afterA, afterB), "B (another target) ran");
    assert.deepEqual(afterA2, afterB, "A again changes nothing");
    assert.deepEqual(afterA3, afterB);
  });

  test(`${name}: two copies of the same mod (full width) share the runtime: one request has one effect (R35)`, async () => {
    const one = await scenario(spec, { steps: [request(spec, o)] });
    const ref = await reference(spec, 1, 2);
    const two = await scenario(spec, { steps: [request(spec, o)], views: 2 });
    assert.ok(shown(o, two.last, ref.last), "the request ran");
    assert.equal(two.last.overlays.length - ref.last.overlays.length, one.last.overlays.length - (await reference(spec, 1)).last.overlays.length, "one overlay at most");
    assert.equal(two.last.spawns - ref.last.spawns, one.last.spawns - (await reference(spec, 1)).last.spawns, "exactly one run, not two");
    assert.equal(two.last.exec.length - ref.last.exec.length, one.last.exec.length - (await reference(spec, 1)).last.exec.length);
  });

  test(`${name}: the first copy marks the request handled in shared() in the same turn, so a second copy rendered next sees it`, async () => {
    const k = await kit();
    k.state.props = {};
    seedRoots(k);
    const a = await mount(k, spec);
    const b = await mount(k, spec);
    a.view.render(a.cx);
    b.view.render(b.cx);
    const req = request(spec, o);
    k.state.shared[KEY] = req;
    const before = JSON.stringify(k.state.shared);
    a.view.render(a.cx);
    assert.notEqual(JSON.stringify(k.state.shared), before, "the first copy wrote its mark into shared()");
    const spawns = k.counts.spawns;
    b.view.render(b.cx);
    assert.equal(k.counts.spawns, spawns, "the second copy took nothing");
  });
}

// ---- Delete and Rename: no card, prompt, trash or mv without the module's own gate and a press ----
for (const spec of MODS) for (const o of spec.ops.filter((x) => x.op === "delete" || x.op === "rename")) {
  const name = `ADR-0010 ${spec.mod} ${o.op}`;
  test(`${name}: a replayed, stale, foreign or already handled request opens no card or prompt and runs no trash or mv`, async () => {
    const ref = await reference(spec, 2);
    const cases = {
      restart: { atStart: request(spec, o), steps: [undefined, undefined] },
      stale: { steps: [request(spec, o, { at: Date.now() - 5001 }), undefined] },
      foreign: { steps: [request(spec, o, { mod: "nobody" }), undefined] },
    };
    for (const [why, c] of Object.entries(cases)) {
      const run = await scenario(spec, c);
      assert.deepEqual(run.last, ref.last, why);
      assert.equal(run.last.inputs, ref.last.inputs, `${why}: no prompt`);
      assert.ok(!run.last.words.includes("Move to Trash"), `${why}: no confirm card`);
      noDanger(run.k, why);
    }
    const fresh = await scenario(spec, { steps: [undefined, request(spec, o)] });
    assert.ok(shown(o, fresh.last, ref.last), `control: a fresh ${o.op} request for this mod shows ${o.needs === "card" ? "the confirm card" : "the name prompt"}`);
  });

  test(`${name}: two requests for one target in a row run no trash or mv without a press on the confirm card or the prompt`, async () => {
    const ref = await reference(spec, 3);
    const run = await scenario(spec, { steps: [request(spec, o), request(spec, o), undefined] });
    assert.ok(shown(o, run.looks[1], ref.looks[1]), "control: the first request shows the card or the prompt");
    noDanger(run.k, "two requests");
    assert.equal(run.k.counts.writes.length, 0, "no write");
  });

  test(`${name}: a request whose target is gone or changed kind is refused in words: no card, no prompt, no trash or mv`, async () => {
    const wrongKind = o.target.kind === "dir" ? "file" : o.target.kind === "root" ? "file" : "dir";
    for (const target of [{ path: "no-such-item-xyz", kind: o.target.kind }, { path: o.target.path || "no-such-item-xyz", kind: wrongKind }]) {
      const ref = await reference(spec, 1);
      const run = await scenario(spec, { steps: [request(spec, { op: o.op, target }, {})] });
      assert.ok(effect(ref.last, run.last), `a refusal shows for ${JSON.stringify(target)}`);
      assert.ok(run.last.words.some((w) => !ref.last.words.includes(w)), "the refusal is in words");
      assert.ok(!run.last.words.includes("Move to Trash"), "no confirm card");
      assert.equal(run.last.inputs, ref.last.inputs, "no prompt");
      noDanger(run.k, JSON.stringify(target));
    }
  });
}

// ---- the popup copy ----
for (const spec of MODS) {
  const o = spec.ops[0];
  test(`ADR-0010 ${spec.mod}: the popup copy (props().menu) draws the menu and starts no read, no watch, no timer, no exec`, async () => {
    const k = await kit();
    const menu = { mod: spec.mod, items: [{ id: "copy-path", label: "Copy path", local: true }, { id: o.op, label: "Do it" }], target: o.target, texts: { "copy-path": "/abs" } };
    seedRoots(k);
    k.state.props = { menu, overlay: "o1" };
    const { default: Module } = await load(spec.path);
    const view = new Module();
    const cx = k.cx();
    view.init({}, cx);
    const tree = view.render(cx);
    view.render(cx);
    const words = k.texts(tree);
    assert.ok(words.includes("Copy path") && words.includes("Do it"), `the popup draws the rows; drawn: ${JSON.stringify(words)}`);
    assert.equal(k.counts.timers, 0, "no timer");
    assert.equal(k.counts.watch, 0, "no folder watch");
    assert.equal(k.counts.exec, 0, "no exec");
    assert.deepEqual(k.counts.reads, [], "no file read");
    assert.deepEqual(k.counts.writes, [], "no file write");
    assert.equal(k.counts.spawns, 0, "no task");
    assert.equal(k.counts.sleeps, 0, "no wait");
  });

  test(`ADR-0010 ${spec.mod}: a popup copy does not run a request that sits in shared`, async () => {
    const k = await kit();
    k.state.props = { menu: { mod: spec.mod, items: [{ id: o.op, label: "Do it" }], target: o.target, texts: {} }, overlay: "o1" };
    k.state.shared[KEY] = request(spec, o);
    const { default: Module } = await load(spec.path);
    const view = new Module();
    const cx = k.cx();
    view.init({}, cx);
    view.render(cx);
    const tree = view.render(cx);
    await k.settle();
    assert.ok(k.texts(tree).includes("Do it"), "the popup draws its rows");
    assert.equal(k.counts.spawns, 0, "nothing started: the module block takes the request, not the popup");
    assert.equal(k.counts.exec, 0);
    assert.deepEqual(k.counts.writes, []);
  });
}

test("ADR-0010 the danger check: the mods' own listing scripts pass, a loop that calls trash, mv or rm is flagged", () => {
  assert.equal(LISTING.length, 2, "both listing scripts were read from the sources");
  for (const script of LISTING) assert.equal(isDanger("sh", ["-c", script, "files", "/x"]), false);
  assert.equal(isDanger("sh", ["-c", 'for p in "$1"/*; do /usr/bin/trash -s "$p"; done', "x", "/r"]), true);
  assert.equal(isDanger("sh", ["-c", 'for p in "$1"/*; do mv "$p" /tmp; done', "x", "/r"]), true);
  assert.equal(isDanger("/usr/bin/trash", ["-s", "/r/a"]), true);
  assert.equal(isDanger("sh", ["-c", 'wc -c < "$1"', "files", "/r/a"]), false);
});

test("ADR-0010 a request holds ids and paths only: menuRequest has no field for file text", async () => {
  const { menuRequest } = await load("lib/menu.js");
  const r = menuRequest({ mod: "sh-files", op: "new-file", target: { path: "src", kind: "dir" }, now: 5 });
  assert.deepEqual(Object.keys(r).sort(), ["at", "id", "mod", "op", "target"]);
  assert.equal(JSON.stringify(r).length < 300, true);
});

test("ADR-0010 pendingMenu is the one gate: 5 s from the request's own stamp, never a stamp from the future, handled ids never come back", async () => {
  const { menuRequest, pendingMenu } = await load("lib/menu.js");
  const r = menuRequest({ mod: "sh-vault", op: "new-folder", target: { path: "a", kind: "dir" }, now: 100000 });
  const seen = [];
  const take = (now) => { const got = pendingMenu(r, { mod: "sh-vault", handled: new Set(seen), now }); if (got) seen.push(got.id); return got; };
  assert.equal(take(100001), r, "runs the first time");
  assert.equal(take(100002), null, "never twice");
  const old = menuRequest({ mod: "sh-vault", op: "new-folder", target: { path: "a" }, now: 1000 });
  assert.equal(pendingMenu(old, { mod: "sh-vault", handled: null, now: 6001 }), null, "6 s old");
  assert.equal(pendingMenu(old, { mod: "sh-vault", handled: null, now: 5999 }), old, "under 5 s: still fresh");
  assert.equal(pendingMenu(old, { mod: "sh-vault", handled: null, now: 6000 }), null, "exactly 5000 ms is stale");
  assert.equal(pendingMenu(old, { mod: "sh-vault", handled: null, now: 1000 - 60000 }), null, "a stamp from the future");
});
