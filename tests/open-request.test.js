// Open a note or a file from a terminal (lib/open-request.js, mods/sh-rail/open.sh and the open-<id> command of the rail).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { state, fakeCx } from "./support/mod-stubs.js";
import { during } from "./support/live-cx.js";
import { locate } from "../lib/files-tree.js";
import { nextPlace } from "../lib/file-kit.js";
import { placeOf } from "../lib/worktrees.js";
import { openId, openTarget, readOpen } from "../lib/open-request.js";

const NOW = 1_800_000_000_000;
const VAULT = "/me/vault", REPO = "/me/app";
const SELECT = (child) => ["layout.select", { stack: "side-body", child }];
const SHOW = ["layout.show", { id: "side-panel" }];
const raw = (over = {}) => ({ at: NOW - 100, paths: [`${VAULT}/sub/N.md`], line: 0, ...over });
const read = (over) => readOpen(JSON.stringify(raw(over)), { now: NOW });

// ---- the rules ----

test("readOpen takes a fresh request", () => {
  assert.deepEqual(read(), { paths: [`${VAULT}/sub/N.md`], line: null });
  assert.equal(read({ line: 12 }).line, 12);
  assert.equal(read({ at: NOW - 5000 }), null);
  assert.equal(read({ at: NOW + 1 }), null);
});

test("readOpen refuses damaged text and paths that are not clean", () => {
  for (const text of [null, "", "{", "null", "[]", "3"]) assert.equal(readOpen(text, { now: NOW }), null, String(text));
  for (const paths of [undefined, "x", [], ["rel.md"], ["/a/../b.md"], [3]]) assert.equal(read({ paths }), null, JSON.stringify(paths));
});

test("openId takes only a command whose id is safe in a file name", () => {
  assert.equal(openId("open-1700000000-42"), "1700000000-42");
  for (const name of ["open", "open-", "open-../x", "open-a/b", "vault", `open-${"x".repeat(65)}`]) assert.equal(openId(name), null, name);
});

const place = (over = {}) => ({ now: NOW, vault: VAULT, folder: REPO, state: { modules: ["files", "git", "vault"], active: "git", hidden: false, full: false }, ...over });
const to = (paths, over, line = null) => openTarget({ id: "a1", paths: [paths].flat(), line }, place(over));

test("openTarget: a note of the vault goes to Vault, every other file to Files with its line", () => {
  assert.deepEqual(to(`${VAULT}/sub/N.md`), { request: { id: "a1", at: NOW, module: "vault", path: `${VAULT}/sub/N.md` }, commands: [SELECT("vault")], name: "Vault" });
  assert.deepEqual(to(`${REPO}/src/a.js`, {}, 7), { request: { id: "a1", at: NOW, module: "files", path: `${REPO}/src/a.js`, line: 7 }, commands: [SELECT("files")], name: "Files" });
  assert.equal(to(`${REPO}/README.md`).request.module, "files");
  assert.equal(to(`${VAULT}/pic.png`, { folder: VAULT }).request.module, "files");
});

test("openTarget: either form of the path can match, and the one that matches is sent", () => {
  assert.equal(to(["/private/me/vault/N.md", `${VAULT}/N.md`]).request.path, `${VAULT}/N.md`);
  assert.equal(to(["/private/me/app/a.js", `${REPO}/a.js`]).request.path, `${REPO}/a.js`);
});

test("openTarget: outside both folders, a sibling with the same start, no folder and a missing module are refused in words", () => {
  assert.match(to("/else/a.js").reason, /not in the folder Files shows \(\/me\/app\)/);
  assert.match(to(`${VAULT}-2/N.md`).reason, /not in the folder/);
  assert.match(to("/else/a.js", { folder: null }).reason, /no folder of this Mac/);
  assert.equal(to(`${VAULT}/N.md`, { state: { modules: ["files"], active: "files" } }).reason, "Vault is not in this layout");
});

test("openTarget never hides the panel: nothing to run when the module is shown, also at full width", () => {
  const modules = ["files", "vault"];
  assert.deepEqual(to(`${VAULT}/N.md`, { state: { modules, active: "vault", hidden: false, full: false } }).commands, []);
  assert.deepEqual(to(`${VAULT}/N.md`, { state: { modules, active: "vault", hidden: false, full: true } }).commands, []);
  assert.deepEqual(to(`${VAULT}/N.md`, { state: { modules, active: "vault", hidden: true } }).commands, [SELECT("vault"), SHOW]);
});

// ---- the rail ----

const herdr = globalThis.__herdsidianStubs.herdr;
const HERE = { space: "s1", pane: "p1", terminal: "t1", cwd: REPO }, LOCAL = { id: "s1", active: true, machine: null, folder: "/me" };
let paneList = [], focus = HERE, space = LOCAL, wake = null, sleepers = [];
Object.assign(herdr, {
  window: () => ({ platform: "macos", visible: true, active: true }),
  nextCommand: () => new Promise((resolve) => { wake = resolve; }),
  focused: () => focus,
  spaces: () => [space],
  panes: () => paneList,
  appHome: () => "/app",
  checking: () => false,
  theme: () => ({ canvas: "none", foreground: "none" }),
});
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };

async function rail({ active = "files", hidden = false, draws = true } = {}) {
  sleepers = []; focus = HERE; space = LOCAL; paneList = [];
  Object.assign(state, { shared: { "herdsidian.vault": VAULT }, runs: [], toasts: [], files: {}, layout: { id: "root", children: [
    { id: "side-panel", hidden, children: [{ id: "side-body", active, children: ["files", "vault"].map((id) => ({ id })) }] },
  ] } });
  const { default: Rail } = await import("../mods/sh-rail/main.js");
  const base = fakeCx(), view = new Rail(), errors = [];
  base.sleep = (ms) => new Promise((resolve) => { sleepers.push([ms, resolve]); });
  base.spawn = (task) => Promise.resolve().then(() => task(base)).catch((e) => { errors.push(e); });
  during(base, (cx) => view.init({}, cx));
  await settle();
  state.runs.length = 0;
  const draw = () => during(base, (cx) => view.render(cx));
  const pass = async (wait) => { const due = sleepers.filter(([ms]) => ms === wait); sleepers = sleepers.filter(([ms]) => ms !== wait); for (const [, go] of due) go(); await settle(); };
  return {
    draw,
    async ask(over = {}, id = "a1") {
      state.files[`/app/slate-open/request-${id}.json`] = JSON.stringify(raw({ at: Date.now(), ...over }));
      wake(`open-${id}`);
      await settle();
      if (draws) draw();
      await settle();
      await pass(1000);
      assert.deepEqual(errors, []);
    },
    reply: (id = "a1") => JSON.parse(state.files[`/app/slate-open/reply-${id}.json`] ?? "null"),
    tick: () => pass(500),
  };
}
const runs = () => state.runs.map(([name, args]) => [name, args]);

test("the rail posts the request, shows the module and replies", async () => {
  const r = await rail({ hidden: true });
  await r.ask();
  const { at, ...request } = state.shared["slate-herdr.open"];
  assert.deepEqual(request, { id: "a1", module: "vault", path: `${VAULT}/sub/N.md` });
  assert.ok(Math.abs(Date.now() - at) < 2000);
  assert.deepEqual(runs(), [SELECT("vault"), SHOW]);
  assert.deepEqual(r.reply(), { ok: true, text: "Sent to Vault" });
});

test("the rail leaves a module that is shown as it is", async () => {
  const r = await rail({ active: "vault" });
  await r.ask();
  assert.deepEqual(runs(), []);
  assert.equal(state.shared["slate-herdr.open"].id, "a1");
});

test("the folder is the one Files shows: kept while a mod has the focus, the picked worktree, the space's own; none for a remote one", async () => {
  const file = { paths: [`${REPO}/a.js`] };
  const r = await rail();
  await r.tick();
  focus = { space: "s1", pane: "mod", terminal: null, cwd: null };
  await r.ask(file);
  assert.equal(r.reply().text, "Sent to Files");
  focus = { ...HERE, pane: null, terminal: "vps/t1" };
  await r.ask(file, "a2");
  assert.match(r.reply("a2").text, /no folder of this Mac/);
  focus = HERE; space = { ...LOCAL, machine: "vps" };
  await r.ask(file, "a3");
  assert.match(r.reply("a3").text, /no folder of this Mac/);
  space = LOCAL;
  state.shared["slate-herdr.worktree-pin"] = { path: "/me/app-2", roots: ["/me/app-2", REPO] };
  await r.ask({ paths: ["/me/app-2/a.js"] }, "a4");
  assert.equal(r.reply("a4").text, "Sent to Files");
  const fresh = await rail();
  focus = null;
  await fresh.ask({ paths: ["/me/z.js"] });
  assert.equal(fresh.reply().text, "Sent to Files");
});

test("the rail says why it refuses, in the reply and in a notice, and shows nothing", async () => {
  const r = await rail();
  await r.ask({ paths: ["/else/a.js"] });
  assert.equal(r.reply().ok, false);
  assert.match(r.reply().text, /not in the folder/);
  assert.equal(state.toasts.length, 1);
  assert.deepEqual(runs(), []);
  assert.equal(state.shared["slate-herdr.open"], undefined);
});

test("a window that draws nothing (covered, or a locked screen, where it still says visible): the request opens when it draws again", async (t) => {
  let ahead = 0;
  const real = Date.now;
  Date.now = () => real() + ahead;
  t.after(() => { Date.now = real; });
  const r = await rail({ draws: false });
  await r.ask();
  assert.deepEqual(r.reply(), { ok: true, text: "Opens in Vault when the Herdr window shows" });
  await r.ask({ paths: ["/else/a.js"] }, "a2");
  assert.equal(r.reply("a2").ok, false, "a refused one does not cancel the one that waits");
  const first = state.shared["slate-herdr.open"].at;
  await r.tick();
  assert.equal(state.shared["slate-herdr.open"].at, first, "nothing is written while nothing is drawn");
  // One forced frame (a shot) is not enough: the request is posted again, and again after the next late frame.
  // 5 s is the age at which a module refuses a request.
  for (const later of [5000, 3_600_000]) {
    ahead += later;
    state.runs.length = 0;
    r.draw();
    await r.tick();
    assert.deepEqual(runs(), [SELECT("vault")], "the module shows again too");
    assert.equal(state.shared["slate-herdr.open"].id, "a1");
    assert.ok(Date.now() - state.shared["slate-herdr.open"].at < 1000, "fresh again");
  }
  r.draw();
  const last = state.shared["slate-herdr.open"].at;
  ahead += 60_000;
  r.draw();
  await r.tick();
  assert.equal(state.shared["slate-herdr.open"].at, last, "a frame in time ends it");
});

test("the folder rule of the rail gives what the functions of Files give, for every kind of focus", async () => {
  const { shownFolder } = await import("../mods/sh-rail/open-host.js");
  const pins = [null, { path: "/me/app-2", roots: ["/me/app-2", REPO] }];
  const before = { space: "s1", pane: "p1", terminal: "t1", cwd: REPO };
  const focuses = [null, before, { ...before, cwd: null }, { ...before, pane: "p2", cwd: "/me/other" }, { ...before, pane: null }, { ...before, pane: null, terminal: "vps/t1" },
    { space: "s1", pane: "mod", terminal: null, cwd: null }, { space: "s1", pane: null, terminal: null, cwd: null }];
  paneList = [{ pane: "p1", cwd: `${REPO}/sub` }, { pane: "p2", cwd: null }];
  const place = (at, pin) => {
    const found = placeOf(locate({ space, focus: at, panes: paneList }), pin);
    return { ...found, asked: pin?.path ?? null, key: JSON.stringify([found.cwd ?? null, found.on ?? null]) };
  };
  for (const machine of [null, "vps"]) for (const pin of pins) for (focus of focuses) {
    space = { ...LOCAL, machine };
    state.shared = { "slate-herdr.worktree-pin": pin };
    const files = nextPlace(place(before, pin), place(focus, pin), focus);
    assert.equal(shownFolder(before), files.on == null ? files.cwd : null, JSON.stringify({ machine, pin: pin?.path, focus }));
  }
});

test("open-host.js stays apart from the Subagents data of the rail: one shared() key, no import of it, nothing handed in but the id", () => {
  const read = (rel) => readFileSync(new URL(`../mods/sh-rail/${rel}`, import.meta.url), "utf8");
  const host = read("open-host.js"), main = read("main.js");
  assert.deepEqual(host.match(/setShared\([^,)]*/g), ["setShared(OPEN_KEY"]);
  assert.doesNotMatch(host, /from "\.\/subagents/);
  assert.deepEqual([...main.matchAll(/terminalOpen\(.*?\)|this\.opener\..*?\)/g)].map(([call]) => call), ["terminalOpen()", "this.opener.take(open, c)", "this.opener.tick()", "this.opener.drawn()"]);
});

// ---- the script, with a stand-in herdr-app ----

const base = realpathSync(mkdtempSync(join(tmpdir(), "slate-open-")));
after(() => rmSync(base, { recursive: true, force: true }));
const script = new URL("../mods/sh-rail/open.sh", import.meta.url).pathname;
const bin = join(base, "bin"), app = join(base, "app home"), work = join(base, "wörk");
for (const dir of [bin, app, work]) mkdirSync(dir);
const box = join(app, "slate-open");

// Run as the docs say: through a link with another name, so the mode of the file counts too.
symlinkSync(script, join(bin, "slate-open"));

// The stand-in keeps the request it got and answers with `text`.
const answer = (reply) => `id=\${2#sh-rail.open-}; cp "$BOX/request-$id.json" "$BOX/seen.json"; printf '%s' '${JSON.stringify(reply)}' > "$BOX/reply-$id.json"`;
function sh(args, { app: body = answer({ ok: true, text: "Sent to Vault" }), cwd = work } = {}) {
  writeFileSync(join(bin, "herdr-app"), `#!/bin/sh\n[ "$1" = do ] || exit 9\n${body}\n`);
  chmodSync(join(bin, "herdr-app"), 0o755);
  const r = spawnSync(join(bin, "slate-open"), args, { cwd, encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, HERDR_APP_HOME: app, BOX: box } });
  return { code: r.status, out: r.stdout.trim(), err: r.stderr.trim(), seen: () => JSON.parse(readFileSync(join(box, "seen.json"), "utf8")) };
}

test("open.sh sends an absolute path as it is, with spaces, accents and quotes, and leaves nothing behind", () => {
  const name = `Año "nuevo" $x's.md`;
  writeFileSync(join(work, name), "x");
  const r = sh([name]);
  assert.deepEqual([r.code, r.out, r.err], [0, "Sent to Vault", ""]);
  assert.deepEqual([r.seen().paths, r.seen().line], [[join(work, name)], 0]);
  assert.ok(readOpen(JSON.stringify(r.seen()), { now: Date.now() }), "the rail takes it");
  assert.deepEqual(readdirSync(box).sort(), ["seen.json"]);
});

test("open.sh: a line after the path, a name that ends in a number after a colon, and a linked folder", () => {
  writeFileSync(join(work, "a.js"), "x");
  writeFileSync(join(work, "b:12"), "x");
  assert.equal(sh(["a.js:42"]).seen().line, 42);
  assert.equal(sh(["a.js:42:7"]).seen().line, 42);
  const own = sh(["b:12"]).seen();
  assert.deepEqual([own.paths, own.line], [[join(work, "b:12")], 0]);
  symlinkSync(work, join(base, "link"));
  assert.deepEqual(sh([join(base, "link", "a.js")]).seen().paths.sort(), [join(base, "link", "a.js"), join(work, "a.js")].sort());
});

test("open.sh says what went wrong with its own exit code", () => {
  writeFileSync(join(work, "a.js"), "x");
  assert.equal(sh([]).code, 2);
  assert.equal(sh(["gone.md"]).code, 3);
  assert.equal(sh(["."]).code, 3);
  const closed = sh(["a.js"], { app: 'echo "no Herdr window" >&2; exit 2' });
  assert.equal(closed.code, 4);
  assert.match(closed.err, /no Herdr window/);
  const refused = sh(["a.js"], { app: answer({ ok: false, text: "Not here: a\\new\\cfile" }) });
  assert.deepEqual([refused.code, refused.out, refused.err], [5, "", "slate-open: Not here: a\\new\\cfile"]);
  assert.equal(sh(["a.js"], { app: "exit 0" }).code, 6);
  assert.deepEqual(readdirSync(box), ["seen.json"]);
});
