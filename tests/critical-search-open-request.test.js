// AC-C-SRCH-29 [critical: data]: the Search open request (ADR-0012) and the Files reader.
//   Writer      mods/sh-search/search-model.js `openPlan({ hit, place, vault, state })` (pure) -> { ok: true, request, commands }
//               | { ok: false, reason, fallback: "expand" }. `hit` is the kit's hit (tests/support/search-kit.js `hit`, `commitHit`), `place` is
//               the Files place { cwd, on, space }, `vault` the vault folder, `state` the panel state of lib/panel.js `panelState`.
//               request: Files { id, at, module: "files", path: <absolute>, line }; Vault { id, at, module: "vault", path: <absolute>, line };
//               Git { id, at, module: "git", commit: <40 hex> }. Exactly those keys: ids, paths and numbers, never text.
//               commands: lib/panel.js routeModule, only when the target is in `state.modules` and is not `state.active`: an open never hides
//               the panel. Target missing: reason "Files is not in this layout" / "Vault is not in this layout" / "Git is not in this layout".
//   Live        the card writes exactly one value to shared("slate-herdr.open"), from the handler only, runs layout.select (and layout.show)
//               and nothing else: no key press, no paste, no layout.set, no file write, no exec.
//   Files       files-model.js `requestOutside(request, { handled, now, root })`: true only for a fresh, not handled Files request whose
//               absolute path is not below the root. Together with `openRequest` it splits every fresh Files request with a path: opened, or
//               outside. Stale, handled, foreign or malformed requests open nothing and say nothing.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { hit, commitHit, hashOf, panelOf, searchKit, rgJson, commitsOut, recordShared } from "./support/search-kit.js";
import { boot, cleanup, openRequest } from "./support/files-b2-harness.js";
import { during } from "./support/live-cx.js";

after(cleanup);
const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const ROOT = "/work/proj", VAULT = "/work/vault";
const OPEN = "slate-herdr.open";
const PLACE = { cwd: ROOT, on: null, space: "s1" };
const plan = async (h, state = panelOf()) => (await load("mods/sh-search/search-model.js")).openPlan({ hit: h, place: PLACE, vault: VAULT, state });
const FILE_HIT = hit("files", "src/a.js", 12, "const needle = 1;", [[6, 12]]);
const VAULT_HIT = hit("vault", "Notes/idea.md", 3, "a needle in my notes", [[2, 8]]);
const COMMIT_HIT = commitHit(0xabc123, "needle fix");
const sorted = (o) => Object.keys(o).sort();

// ---- the writer, pure ----

test("AC-C-SRCH-29 a Files hit gives { id, at, module: files, path: <absolute>, line } and no other key", async () => {
  const before = Date.now();
  const r = await plan(FILE_HIT);
  assert.equal(r.ok, true);
  assert.deepEqual(sorted(r.request), ["at", "id", "line", "module", "path"]);
  assert.equal(r.request.module, "files");
  assert.equal(r.request.path, `${ROOT}/src/a.js`);
  assert.equal(r.request.line, 12);
  assert.ok(typeof r.request.id === "string" && r.request.id.length > 0);
  assert.ok(Number.isFinite(r.request.at) && r.request.at >= before && r.request.at <= Date.now());
});

test("AC-C-SRCH-29 a Vault hit gives { id, at, module: vault, path: <absolute below the vault>, line }", async () => {
  const r = await plan(VAULT_HIT);
  assert.equal(r.ok, true);
  assert.deepEqual(sorted(r.request), ["at", "id", "line", "module", "path"]);
  assert.equal(r.request.module, "vault");
  assert.equal(r.request.path, `${VAULT}/Notes/idea.md`);
  assert.equal(r.request.line, 3);
});

test("AC-C-SRCH-29 a Commits hit gives { id, at, module: git, commit: <40 hex> } and no path or line", async () => {
  const r = await plan(COMMIT_HIT);
  assert.equal(r.ok, true);
  assert.deepEqual(sorted(r.request), ["at", "commit", "id", "module"]);
  assert.equal(r.request.module, "git");
  assert.equal(r.request.commit, hashOf(0xabc123));
  assert.match(r.request.commit, /^[0-9a-f]{40}$/);
});

test("AC-C-SRCH-29 a request holds ids, paths and numbers only: no line text, marks, author or age", async () => {
  for (const h of [FILE_HIT, VAULT_HIT, COMMIT_HIT]) {
    const { request } = await plan(h);
    for (const [key, value] of Object.entries(request)) assert.ok(typeof value === "string" || Number.isFinite(value), `${key} is a string or a number`);
    const json = JSON.stringify(request);
    assert.ok(!json.includes("needle"), "no hit text");
    assert.ok(!/marks|author|age|text/.test(Object.keys(request).join(",")));
  }
});

test("AC-C-SRCH-29 every open is a new request: two plans of the same hit have different ids (a newer open replaces the older one)", async () => {
  const a = await plan(FILE_HIT), b = await plan(FILE_HIT);
  assert.notEqual(a.request.id, b.request.id);
});

test("AC-C-SRCH-29 the plan changes none of its inputs", async () => {
  const frozen = (o) => { Object.values(o).forEach((v) => { if (v && typeof v === "object") frozen(v); }); return Object.freeze(o); };
  const h = frozen(structuredClone(FILE_HIT)), s = frozen(structuredClone(panelOf()));
  const r = (await load("mods/sh-search/search-model.js")).openPlan({ hit: h, place: frozen({ ...PLACE }), vault: VAULT, state: s });
  assert.equal(r.ok, true);
});

// ---- the route: only when the target is in the layout and is not the active module ----

const TARGET = { files: FILE_HIT, vault: VAULT_HIT, git: COMMIT_HIT };
for (const [module, h] of Object.entries(TARGET)) {
  test(`AC-C-SRCH-29 ${module} is in the layout and Search is active: the commands are one layout.select of ${module}`, async () => {
    const r = await plan(h);
    assert.deepEqual(r.commands, [["layout.select", { stack: "side-body", child: module }]]);
  });

  test(`AC-C-SRCH-29 ${module}: a hidden panel is shown after the select, and never hidden`, async () => {
    const r = await plan(h, panelOf({ hidden: true }));
    assert.deepEqual(r.commands, [["layout.select", { stack: "side-body", child: module }], ["layout.show", { id: "side-panel" }]]);
  });

  test(`AC-C-SRCH-29 ${module} is already the active module: the request is still written and no command runs (an open never hides the panel)`, async () => {
    const r = await plan(h, panelOf({ active: module }));
    assert.equal(r.ok, true);
    assert.equal(r.request.module, module);
    assert.deepEqual(r.commands, []);
  });

  test(`AC-C-SRCH-29 AC-C-SRCH-30 ${module} is not in the layout: no request, no commands, the words, and the expand fallback`, async () => {
    const modules = ["files", "search", "changes", "git", "vault"].filter((id) => id !== module);
    const r = await plan(h, panelOf({ modules }));
    const words = `${module[0].toUpperCase()}${module.slice(1)} is not in this layout`;
    assert.equal(r.ok, false);
    assert.equal(r.reason, words);
    assert.equal(r.fallback, "expand");
    assert.ok(!("request" in r) || r.request == null);
    assert.ok(!r.commands?.length);
  });
}

test("AC-C-SRCH-29 the commands are only layout.select and layout.show: no layout.hide, layout.set, key or paste, for every hit and panel state", async () => {
  for (const h of Object.values(TARGET)) {
    for (const state of [panelOf(), panelOf({ hidden: true }), panelOf({ active: "files" }), panelOf({ active: "git" }), panelOf({ active: "vault" })]) {
      const r = await plan(h, state);
      for (const [name] of r.commands ?? []) assert.ok(["layout.select", "layout.show"].includes(name), `${name} is not an allowed command`);
    }
  }
});

// ---- the writer, live: one value, from the handler, nothing else ----

const ALL = ["files", "search", "changes", "git", "vault"];
const FILE_HITS = [{ path: "src/a.js", line: 2, text: "const needle = 1;", match: "needle" }, { path: "lib/b.js", line: 5, text: "// needle here", match: "needle" }];
const VAULT_HITS = [{ path: "Notes/idea.md", line: 3, text: "a needle in my notes", match: "needle" }];
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const errors = [];
async function start({ modules = ALL } = {}) {
  errors.length = 0;
  const k = await searchKit();
  k.state.layout = { id: "root", type: "row", children: [{ id: "work", type: "column", children: [] },
    { id: "side-panel", type: "row", hidden: false, children: [{ id: "side-body", type: "stack", active: "search", children: modules.map((id) => ({ id, type: "block" })) }] }, { id: "rail", type: "block" }] };
  k.state.shared["herdsidian.vault"] = VAULT;
  k.host.install("rg", (args, o) => (args.includes("--version") ? { stdout: "ripgrep 15.2.0\n" } : { stdout: rgJson(o.cwd === VAULT ? VAULT_HITS : FILE_HITS) }));
  k.host.install("git", (args) => (k.host.gitSub({ args }) === "log" ? { stdout: commitsOut([{ hash: hashOf(0xabc123), subject: "needle fix" }]) } : { stdout: "true\n" }));
  const writes = recordShared(k);
  const { default: Module } = await import(new URL("mods/sh-search/main.js", root));
  const view = new Module();
  const cx = k.cx();
  cx.spawn = (task) => { k.counts.spawns++; return Promise.resolve().then(() => task(cx)).catch((e) => { errors.push(e); }); };
  during(cx, (c) => view.init?.({}, c));
  const m = { k, view, cx, writes, tree: null };
  m.draw = () => (m.tree = during(cx, (c) => view.render(c)));
  m.rows = () => k.walk(m.tree).filter((n) => String(n.nodeId ?? "").startsWith("hit-"));
  m.row = (part) => m.rows().find((n) => k.texts(n).join("").includes(part)) ?? null;
  m.settle = async (done, ms = 2500) => {
    const end = Date.now() + ms;
    for (;;) { m.draw(); if (done(m)) return true; if (Date.now() > end) return false; await sleep(20); }
  };
  m.quiet = async (turns = 4) => { for (let i = 0; i < turns; i++) { await sleep(25); m.draw(); } };
  m.press = (id) => { const n = k.walk(m.tree).find((x) => x.nodeId === id); assert.ok(n, `"${id}" is drawn`); k.kb.clickRow(n, {}, cx); m.draw(); };
  m.click = (node) => { k.kb.clickRow(node, { click_count: 1 }, cx); m.draw(); };
  m.search = async () => {
    during(cx, (c) => k.room.fields[0].type("needle", c));
    assert.ok(await m.settle(() => m.rows().length > 0), "hits landed");
  };
  m.draw();
  return m;
}
const CASES = [["files", "const needle", { module: "files", path: `${ROOT}/src/a.js`, line: 2 }], ["vault", "a needle in my notes", { module: "vault", path: `${VAULT}/Notes/idea.md`, line: 3 }],
  ["commits", "needle fix", { module: "git", commit: hashOf(0xabc123) }]];

for (const [scope, part, expected] of CASES) {
  test(`AC-C-SRCH-29 a click on a ${scope} hit writes exactly one value to slate-herdr.open and nothing else is written, sent or run`, async () => {
    const m = await start();
    await m.search();
    if (scope !== "files") { m.press(`scope-${scope}`); assert.ok(await m.settle((x) => x.row(part)), "the hit"); }
    const execs = m.k.counts.exec, runsBefore = m.k.state.runs.length;
    m.writes.length = 0;
    m.click(m.row(part));
    await m.quiet(6);
    assert.deepEqual(m.writes.map(([key]) => key), [OPEN], "one write, to the open key only");
    const { id, at, ...rest } = m.writes[0][1];
    assert.ok(id && Number.isFinite(at));
    assert.deepEqual(rest, expected);
    const runs = m.k.state.runs.slice(runsBefore);
    assert.deepEqual(runs.map(([name]) => name), ["layout.select"], "the route is one layout.select");
    assert.equal(m.k.counts.exec, execs, "no engine, git or file call from the open");
    assert.deepEqual(m.k.counts.writes, [], "no file written");
    assert.ok(!m.k.state.runs.some(([name]) => /send_key|paste|layout\.set|keys?\b/i.test(name)), "no key press, paste or layout.set");
    assert.deepEqual(errors.map((e) => String(e?.message ?? e)), []);
  });
}

test("AC-C-SRCH-29 a newer open replaces the older: two clicks leave one value with the second hit and a new id", async () => {
  const m = await start();
  await m.search();
  m.click(m.row("const needle"));
  await m.quiet(2);
  const first = m.k.state.shared[OPEN];
  m.click(m.row("// needle here"));
  await m.quiet(2);
  const second = m.k.state.shared[OPEN];
  assert.notEqual(second.id, first.id);
  assert.equal(second.path, `${ROOT}/lib/b.js`);
  assert.equal(second.line, 5);
  assert.equal(m.writes.filter(([key]) => key === OPEN).length, 2);
});

test("AC-C-SRCH-29 Enter on a selected hit writes exactly one open request although the card and submit both see Enter", async () => {
  const m = await start();
  await m.search();
  for (let i = 0; i < 6; i++) {
    m.draw();
    if (m.rows().some((r) => m.k.has(r, "border_color", "c:input") && m.k.texts(r).join("").includes("const needle"))) break;
    m.k.kb.press(m.tree, "down", m.cx);
  }
  m.draw();
  m.k.kb.focusField();
  m.writes.length = 0;
  const seen = m.k.kb.press(m.tree, "enter", m.cx);
  assert.ok(seen.includes("card") && seen.includes("submit"), JSON.stringify(seen));
  await m.quiet(4);
  assert.equal(m.writes.filter(([key]) => key === OPEN).length, 1);
  assert.equal(m.k.state.shared[OPEN].path, `${ROOT}/src/a.js`);
  assert.deepEqual(m.k.state.runs.map(([name]) => name), ["layout.select"]);
});

test("AC-C-SRCH-30 AC-C-SRCH-29 Files is not in the layout: a click writes no request and runs no route", async () => {
  const m = await start({ modules: ALL.filter((id) => id !== "files") });
  await m.search();
  m.writes.length = 0;
  m.click(m.row("const needle"));
  await m.quiet(4);
  assert.deepEqual(m.writes.filter(([key]) => key === OPEN), []);
  assert.deepEqual(m.k.state.runs, []);
  assert.ok(m.k.texts(m.tree).includes("Files is not in this layout"));
});

// ---- the Files reader: requestOutside, pure ----

const NOW = 1_800_000_000_000;
const freq = (over = {}) => ({ id: "q1", at: NOW - 50, module: "files", path: "/elsewhere/x.js", line: 3, ...over });
const outside = async (request, over = {}) => (await load("mods/sh-files/files-model.js")).requestOutside(request, { handled: null, now: NOW, root: ROOT, ...over });
const opened = async (request, over = {}) => (await load("mods/sh-files/files-model.js")).openRequest(request, { handled: null, now: NOW, root: ROOT, ...over });

test("AC-C-SRCH-29 requestOutside: a fresh Files request whose path is not below the root is outside", async () => {
  for (const path of ["/elsewhere/x.js", "/work/proj-other/x.js", "/work/x.js", "/", "/data/me/other/deep/file.md"]) assert.equal(await outside(freq({ path })), true, path);
});

test("AC-C-SRCH-29 requestOutside: a path below the root is not outside", async () => {
  for (const path of [`${ROOT}/src/a.js`, `${ROOT}/a.js`, `${ROOT}/deep/er/a.js`]) assert.equal(await outside(freq({ path })), false, path);
});

test("R65 AC-C-SRCH-29 requestOutside: an absolute path with a .. part is outside (even when it starts with the root); openRequest stays null", async () => {
  for (const path of [`${ROOT}/../x.js`, `${ROOT}/src/../../x.js`, `${ROOT}/src/../a.js`]) {
    assert.equal(await outside(freq({ path })), true, path);
    assert.equal(await opened(freq({ path })), null, path);
  }
  assert.equal(await outside(freq({ path: `${ROOT}/../x.js`, at: NOW - 6000 })), false, "stale stays silent");
  assert.equal(await outside(freq({ path: `${ROOT}/../x.js` }), { handled: "q1" }), false, "handled stays silent");
});

test("AC-C-SRCH-29 requestOutside: a stale, handled, foreign, future or malformed request is never outside (it says nothing)", async () => {
  assert.equal(await outside(freq({ at: NOW - 5000 })), false, "stale (5 s)");
  assert.equal(await outside(freq({ at: NOW - 60_000 })), false);
  assert.equal(await outside(freq({ at: NOW + 1 })), false, "from the future");
  assert.equal(await outside(freq(), { handled: "q1" }), false, "handled");
  assert.equal(await outside(freq({ module: "git" })), false);
  assert.equal(await outside(freq({ module: "vault" })), false);
  assert.equal(await outside(freq({ id: undefined })), false);
  assert.equal(await outside(freq({ path: undefined })), false);
  assert.equal(await outside(freq({ path: "" })), false);
  assert.equal(await outside(freq({ path: 7 })), false);
  for (const bad of [null, undefined, "x", 3, [], true]) assert.equal(await outside(bad), false);
});

test("AC-C-SRCH-29 requestOutside: with no root (no folder) it is false and does not throw", async () => {
  assert.equal(await outside(freq(), { root: null }), false);
  assert.equal(await outside(freq(), { root: undefined }), false);
});

test("AC-C-SRCH-29 openRequest and requestOutside split every fresh absolute Files request: a path is opened or outside, never both, never lost", async () => {
  for (const path of [`${ROOT}/src/a.js`, "/elsewhere/x.js", "/work/proj-other/x.js", `${ROOT}/a.js`, "/", `${ROOT}/../x.js`, `${ROOT}/src/../../x.js`, ROOT, `${ROOT}/`, "../x.js"]) {
    const a = await opened(freq({ path })), b = await outside(freq({ path }));
    assert.ok((a !== null) !== b, `${path}: opened=${a !== null} outside=${b}`);
  }
});

test("R67 AC-C-SRCH-29 the root itself, the root with a trailing slash and a relative path with .. are outside (words said, never silently dropped); openRequest is null", async () => {
  for (const path of [ROOT, `${ROOT}/`, "../x.js"]) {
    assert.equal(await outside(freq({ path })), true, path);
    assert.equal(await opened(freq({ path })), null, path);
  }
});

test("AC-C-SRCH-29 freshness edge: a request 4999 ms old is still fresh (outside is true), one of 5000 ms is not", async () => {
  assert.equal(await outside(freq({ at: NOW - 4999 })), true);
  assert.equal(await outside(freq({ at: NOW - 5000 })), false);
});

// ---- the Files reader, live: outside, stale and handled open nothing ----

const FILES = { "src/a.js": "l1\nl2\nl3\n", "z.js": "z\n" };
const reads = (h, part) => h.k.counts.reads.filter((p) => p.includes(part));

test("AC-C-SRCH-29 live Files: a request outside the root opens nothing, reads nothing and marks itself handled", async () => {
  const h = await boot({ files: FILES });
  h.state.shared[OPEN] = openRequest("/elsewhere/other/x.js", 3);
  await h.redraw();
  await h.redraw();
  assert.equal(h.editor(), null);
  assert.deepEqual(reads(h, "/elsewhere/"), []);
  const WORDS = "That file is not in the folder Files shows";
  const said = () => h.texts().filter((s) => s === WORDS).length + h.state.toasts.filter((t) => t.title === WORDS).length;
  for (let i = 0; i < 4; i++) await h.redraw();
  assert.equal(said(), 1, "the words are said once, however many times Files renders");
  await h.click("z.js");
  await h.redraw();
  assert.equal(h.editor()?.value(), "z\n", "the click wins and the request does not come back");
});

test("AC-C-SRCH-29 live Files: a stale request (6 s old) opens nothing", async () => {
  const h = await boot({ files: FILES });
  h.state.shared[OPEN] = openRequest(h.abs("src/a.js"), 2, Date.now() - 6000);
  await h.redraw();
  await h.redraw();
  assert.equal(h.editor(), null);
  assert.deepEqual(reads(h, "src/a.js"), []);
});

test("AC-C-SRCH-29 live Files: a request for another module opens nothing in Files", async () => {
  const h = await boot({ files: FILES });
  h.state.shared[OPEN] = { ...openRequest(h.abs("src/a.js"), 2), module: "vault" };
  await h.redraw();
  await h.redraw();
  assert.equal(h.editor(), null);
});

test("AC-C-SRCH-29 live Files: a handled request is not applied again after a switch away and back (a click on another file stays)", async () => {
  const h = await boot({ files: FILES });
  h.state.shared[OPEN] = openRequest(h.abs("src/a.js"), 2);
  await h.redraw();
  await h.redraw();
  assert.equal(h.editor()?.value(), FILES["src/a.js"]);
  await h.click("z.js");
  await h.redraw();
  await h.redraw();
  await h.redraw();
  assert.equal(h.editor()?.value(), "z\n", "the old request did not reopen src/a.js");
});

test("AC-C-SRCH-29 live Files: a newer request replaces the older one: only the newer file opens", async () => {
  const h = await boot({ files: FILES });
  h.state.shared[OPEN] = openRequest(h.abs("src/a.js"), 2);
  h.state.shared[OPEN] = openRequest(h.abs("z.js"), 1);
  await h.redraw();
  await h.redraw();
  assert.equal(h.editor()?.value(), "z\n");
});

test("AC-C-SRCH-29 live Files: open A, then a fresh request for B: B opens (a reader that latched on the first request fails)", async () => {
  const h = await boot({ files: FILES });
  h.state.shared[OPEN] = openRequest(h.abs("src/a.js"), 2);
  for (let i = 0; i < 4 && h.editor()?.value() !== FILES["src/a.js"]; i++) await h.redraw();
  assert.equal(h.editor()?.value(), FILES["src/a.js"], "A shows");
  h.state.shared[OPEN] = openRequest(h.abs("z.js"), 1);
  for (let i = 0; i < 4 && h.editor()?.value() !== "z\n"; i++) await h.redraw();
  assert.equal(h.editor()?.value(), "z\n", "B shows");
});
