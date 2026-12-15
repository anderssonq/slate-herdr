// Self-tests of the Wave D1 test support: tests/support/d1-host.js and tests/support/d1-kit.js (task D1-T0).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { d1Host, tempRoot, cleanup, FAKE_TRASH, STALE_TEXT, CLOCK_START, MIB } from "./support/d1-host.js";
import { installD1, images, focusHandle, withHandles, senders, keyEvent, pointerEvent, d1boot, idle } from "./support/d1-kit.js";
import { cleanup as cleanupFiles } from "./support/files-b2-harness.js";

after(() => { cleanup(); cleanupFiles(); });

const fresh = (opts) => { const root = tempRoot(); return d1Host({ root, ...opts }); };

test("the host refuses a root outside the temp folder", () => {
  assert.throws(() => d1Host({ root: "/fakehome/proj" }), /not under the temp folder/);
  assert.throws(() => d1Host({ root: tmpdir() + "/../x" }), /clean absolute/);
  assert.throws(() => d1Host({ root: "relative/dir" }), /clean absolute/);
  const outer = mkdtempSync(join(tmpdir(), "slate-herdr-d1-guard-"));
  try {
    assert.throws(() => d1Host({ root: join(outer, "missing") }), /does not exist/);
    // A link under the temp folder that leads out of it.
    symlinkSync("/", join(outer, "out"));
    assert.throws(() => d1Host({ root: join(outer, "out") }), /leads outside/);
  } finally { rmSync(outer, { recursive: true, force: true }); }
});

test("exec runs only the allowed programs on absolute targets inside the root", async () => {
  const host = fresh();
  const a = host.make("a.txt", "A");
  await assert.rejects(host.exec("/bin/rm", [a]), /not allowed/);
  await assert.rejects(host.exec("ls", [host.root]), /not allowed/);
  await assert.rejects(host.exec("/bin/mv", ["-n", a, "/fakehome/x"]), /inside the test root/);
  await assert.rejects(host.exec("/bin/mv", ["-n", "a.txt", host.path("b.txt")]), /inside the test root/);
  await assert.rejects(host.exec("/bin/cp", ["-pPR", a, join(tmpdir(), "d1-outside-copy")]), /inside the test root/);
  await assert.rejects(host.exec("sh", ["-c", "rm -f \"$1\"", "x", a]), /never runs/);
  await assert.rejects(host.exec("sh", ["-c", "true", "x", "/fakehome/x"]), /inside the test root/);
  await assert.rejects(host.exec("find", [host.root, "-name", "a.txt", "-delete"]), /not allowed/);
  await assert.rejects(host.exec("find", ["/", "-name", "a.txt"]), /inside the test root/);
  await assert.rejects(host.exec("git", ["status"]), /needs cwd/);
  await assert.rejects(host.exec("git", ["status"], { cwd: tmpdir() }), /inside the test root/);
  assert.equal(host.calls.length, 0, "refused calls are not logged");
  assert.equal(existsSync(a), true);

  const dest = host.path("b.txt");
  assert.deepEqual(await host.exec("/bin/mv", ["-n", a, dest]), { code: 0, stdout: "", stderr: "" });
  assert.equal(host.text(dest), "A");
  const stat = await host.exec("/usr/bin/stat", ["-f", "%d:%i", dest]);
  assert.equal(stat.stdout.trim(), host.inode(dest));
  const sh = await host.exec("sh", ["-c", "[ -e \"$1\" ] && echo yes", "files", dest]);
  assert.equal(sh.stdout, "yes\n");
  const found = await host.exec("find", [host.root, "-name", "b.txt"]);
  assert.equal(found.stdout.trim(), dest);
  assert.equal((await host.exec("/bin/mkdir", ["/fakehome/x"]).catch((e) => e.message)).includes("inside the test root"), true);
  assert.deepEqual(host.calls.map(([cmd]) => cmd), ["/bin/mv", "/usr/bin/stat", "sh", "find"]);
});

test("a failing program gives its code and stderr, not a throw", async () => {
  const host = fresh();
  const r = await host.exec("/bin/mkdir", [host.path("no", "parent")]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /No such file|not a directory/i);
});

test("FakeTrash takes -s and -s -v only and really moves the item, keeping its inode", async () => {
  const host = fresh();
  const a = host.make("a.txt", "A");
  const inode = host.inode(a);
  const r = await host.exec("/usr/bin/trash", ["-s", "-v", a]);
  const where = host.path(FAKE_TRASH, "a.txt");
  assert.deepEqual(r, { code: 0, stdout: `# Moved "${a}" to "${where}"\n`, stderr: "" });
  assert.equal(existsSync(a), false);
  assert.equal(host.inode(where), inode);

  const b = host.make("b.txt", "B");
  assert.deepEqual(await host.exec("/usr/bin/trash", ["-s", b]), { code: 0, stdout: "", stderr: "" });
  assert.equal(host.text(host.path(FAKE_TRASH, "b.txt")), "B");

  for (const args of [[a], ["-s"], ["-v", "-s", a], ["-s", "-v", "-x", a], ["--", a], []]) {
    await assert.rejects(host.exec("/usr/bin/trash", args), /arguments must be/);
  }
  await assert.rejects(host.exec("/usr/bin/trash", ["-s", "/fakehome/x"]), /inside the test root/);
  await assert.rejects(host.exec("/usr/bin/trash", ["-s", host.root]), /inside the test root/);
  await assert.rejects(host.exec("/usr/bin/trash", ["-s", where]), /already in the fake Trash/);
  // Any case, any path: still the fake.
  const c = host.make("c.txt", "C");
  assert.equal((await host.exec("/usr/bin/Trash", ["-s", c])).code, 0);
  assert.equal(existsSync(c), false);
});

test("FakeTrash adds a suffix when the name is taken, and moves a folder and a link", async () => {
  const host = fresh();
  host.make("x/a.txt", "1");
  const first = await host.exec("/usr/bin/trash", ["-s", "-v", host.path("x", "a.txt")]);
  host.make("y/a.txt", "2");
  const second = await host.exec("/usr/bin/trash", ["-s", "-v", host.path("y", "a.txt")]);
  assert.match(first.stdout, /FakeTrash\/a\.txt"\n$/);
  assert.match(second.stdout, /FakeTrash\/a 2\.txt"\n$/);
  assert.deepEqual(readdirSync(host.trashDir).sort(), ["a 2.txt", "a.txt"]);
  host.make("dir/in.txt", "i");
  symlinkSync(host.path("dir"), host.path("lnk"));
  symlinkSync(host.path("nowhere"), host.path("broken"));
  assert.equal((await host.exec("/usr/bin/trash", ["-s", host.path("lnk")])).code, 0);
  assert.equal((await host.exec("/usr/bin/trash", ["-s", host.path("broken")])).code, 0);
  assert.equal((await host.exec("/usr/bin/trash", ["-s", host.path("dir")])).code, 0);
  assert.equal(host.text(host.path(FAKE_TRASH, "dir", "in.txt")), "i");
  const gone = await host.exec("/usr/bin/trash", ["-s", host.path("dir")]);
  assert.equal(gone.code, 1);
});

test("FakeTrash options: fail, silent, missing place, stuck, stderr", async () => {
  let host = fresh({ trash: "fail" });
  let a = host.make("a.txt");
  assert.equal((await host.exec("/usr/bin/trash", ["-s", "-v", a])).code, 1);
  assert.equal(existsSync(a), true);

  host = fresh({ trash: "silent" });
  a = host.make("a.txt");
  assert.deepEqual(await host.exec("/usr/bin/trash", ["-s", "-v", a]), { code: 0, stdout: "", stderr: "" });
  assert.equal(existsSync(a), false);

  host = fresh({ trash: "missing" });
  a = host.make("a.txt");
  const r = await host.exec("/usr/bin/trash", ["-s", "-v", a]);
  assert.equal(r.code, 0);
  const place = /to "(.*)"\n$/.exec(r.stdout)[1];
  assert.equal(existsSync(place), false);
  assert.equal(existsSync(a), false);

  host = fresh({ trash: "stuck" });
  a = host.make("a.txt");
  assert.equal((await host.exec("/usr/bin/trash", ["-s", a])).code, 0);
  assert.equal(existsSync(a), true);

  host = fresh({ verboseTo: "stderr" });
  a = host.make("a.txt");
  const e = await host.exec("/usr/bin/trash", ["-s", "-v", a]);
  assert.equal(e.stdout, "");
  assert.match(e.stderr, /^# Moved /);
  host.setTrash("fail");
  assert.equal((await host.exec("/usr/bin/trash", ["-s", host.make("b.txt")])).code, 1);
});

test("fake clipboard: osascript write and read, absolute paths, never the real program", async () => {
  const host = fresh();
  const script = "ObjC.import('AppKit')";
  assert.deepEqual(await host.exec("/usr/bin/osascript", ["-l", "JavaScript", "-e", script]), { code: 0, stdout: "[]\n", stderr: "" });
  const w = await host.exec("/usr/bin/osascript", ["-l", "JavaScript", "-e", script, "write", "/fakehome/a b.txt", "/fakehome/c\"d"]);
  assert.equal(w.code, 0);
  assert.deepEqual(host.clipboard.files, ["/fakehome/a b.txt", "/fakehome/c\"d"]);
  const r = await host.exec("/usr/bin/osascript", ["-l", "JavaScript", "-e", script]);
  assert.deepEqual(JSON.parse(r.stdout), ["/fakehome/a b.txt", "/fakehome/c\"d"]);
  host.setClipboardFiles([host.path("z")]);
  assert.deepEqual(JSON.parse((await host.exec("osascript", ["-l", "JavaScript", "-e", script])).stdout), [host.path("z")]);
  await assert.rejects(host.exec("/usr/bin/osascript", ["-e", "1"]), /only -l JavaScript/);
  await assert.rejects(host.exec("/usr/bin/osascript", ["-l", "JavaScript", "-e", script, "write", "rel"]), /absolute/);
  await assert.rejects(host.exec("/usr/bin/osascript", ["-l", "JavaScript", "-e", script, "paste"]), /write/);
});

test("fake open records the argv and starts nothing", async () => {
  const host = fresh();
  const r = await host.exec("/usr/bin/open", ["-R", "/fakehome/a b"]);
  assert.deepEqual(r, { code: 0, stdout: "", stderr: "" });
  await host.exec("/usr/bin/open", ["-a", "/Applications/TextEdit.app", "/fakehome/$(x)"]);
  assert.deepEqual(host.opened, [["-R", "/fakehome/a b"], ["-a", "/Applications/TextEdit.app", "/fakehome/$(x)"]]);
  assert.deepEqual(host.calls.map(([c]) => c), ["/usr/bin/open", "/usr/bin/open"]);
  await assert.rejects(host.exec("sh", ["-c", "open \"$1\"", "x", host.root]), /never runs/);
  await assert.rejects(host.exec("sh", ["-c", "echo a; osascript -e 1"]), /never runs/);
});

test("fake clock", () => {
  const host = fresh();
  assert.equal(host.clock.now(), CLOCK_START);
  assert.equal(host.clock.advance(299000), CLOCK_START + 299000);
  host.clock.set(5);
  assert.equal(host.clock.now(), 5);
  assert.equal(fresh().clock.now(), CLOCK_START);
});

test("race hook runs between two host calls; failOn makes one command fail", async () => {
  const host = fresh();
  const a = host.make("a.txt", "A");
  const seen = [];
  host.before("/bin/mv", (call) => { seen.push(["before", call.cmd]); host.make("b.txt", "other"); });
  host.after(/mv/, (call, result) => { seen.push(["after", result.code]); });
  const r = await host.exec("/bin/mv", ["-n", a, host.path("b.txt")]);
  assert.equal(r.code, 0, "mv -n leaves an existing target alone and reports no error on macOS");
  assert.equal(host.text(host.path("b.txt")), "other");
  assert.equal(existsSync(a), true);
  assert.deepEqual(seen, [["before", "/bin/mv"], ["after", 0]]);
  // once: a second call does not run the hook again.
  await host.exec("/usr/bin/stat", ["-f", "%i", a]);
  await host.exec("/bin/mv", ["-n", a, host.path("c.txt")]);
  assert.equal(seen.length, 2);

  host.failOn("/bin/cp", { stderr: "disk full" });
  const f = await host.exec("/bin/cp", ["-pPR", host.path("c.txt"), host.path("d.txt")]);
  assert.deepEqual(f, { code: 1, stdout: "", stderr: "disk full" });
  assert.equal(existsSync(host.path("d.txt")), false);
  assert.equal(host.calls.at(-1)[0], "/bin/cp", "a forced failure is in the log");
  assert.equal((await host.exec("/bin/cp", ["-pPR", host.path("c.txt"), host.path("d.txt")])).code, 1, "failOn stays until cleared");
  host.clearFailures();
  assert.equal((await host.exec("/bin/cp", ["-pPR", host.path("c.txt"), host.path("d.txt")])).code, 0);
  // A hook also sees reads and writes.
  const reads = [];
  host.before((cmd) => cmd === "readTextFile", (call) => { reads.push(call.args[0]); });
  await host.readTextFile(host.path("c.txt"));
  assert.deepEqual(reads, [host.path("c.txt")]);
});

test("readTextFile: null for a missing file, cut at 1 MiB", async () => {
  const host = fresh();
  assert.equal(await host.readTextFile(host.path("none.txt")), null);
  host.make("big.txt", "x".repeat(MIB + 10));
  assert.equal((await host.readTextFile(host.path("big.txt"))).length, MIB);
  host.make("ok.txt", "héllo");
  assert.equal(await host.readTextFile(host.path("ok.txt")), "héllo");
  await assert.rejects(host.readTextFile("/fakehome/x"), /inside the test root/);
});

test("writeTextFile: compare-and-swap with the vault text, atomic replace, parent folders", async () => {
  const host = fresh();
  const p = host.path("deep", "er", "n.txt");
  await host.writeTextFile(p, "one", null);
  assert.equal(host.text(p), "one");
  await assert.rejects(host.writeTextFile(p, "x", null), (e) => e.message === STALE_TEXT);
  await assert.rejects(host.writeTextFile(p, "x", "stale"), (e) => e.message === STALE_TEXT);
  await assert.rejects(host.writeTextFile(host.path("missing.txt"), "x", "old"), (e) => e.message === STALE_TEXT);
  assert.equal(STALE_TEXT, "`herdr.writeTextFile`: The file changed outside Herdr. Reload before saving; your draft is still here.");
  assert.equal(host.text(p), "one");
  const before = host.inode(p);
  await host.writeTextFile(p, "two", "one");
  assert.equal(host.text(p), "two");
  assert.notEqual(host.inode(p), before, "a new inode");
  assert.deepEqual(readdirSync(host.path("deep", "er")), ["n.txt"], "no temp file is left");
  await assert.rejects(host.writeTextFile("/fakehome/x", "x", null), /inside the test root/);
});

test("the temp root helper cleans only its own roots", () => {
  const root = tempRoot();
  writeFileSync(join(root, "f"), "x");
  mkdirSync(join(root, "d"));
  assert.equal(statSync(root).isDirectory(), true);
  cleanup();
  assert.equal(existsSync(root), false);
  assert.equal(readFileSync(new URL(import.meta.url), "utf8").length > 0, true);
});

test("image is a recorded element with its arg and size", async () => {
  const k = await installD1();
  const { image, div } = globalThis.__herdsidianStubs["gpui-kit"];
  const icon = image("mods/sh-files/icons/typescript.svg").size(16);
  const row = k.el("div").child(icon).child(k.el("div").opacity(0.45).child(image("mods/sh-files/icons/file.svg")));
  const found = images(k, row);
  assert.deepEqual(found.map(({ arg, size }) => ({ arg, size })), [
    { arg: "mods/sh-files/icons/typescript.svg", size: 16 },
    { arg: "mods/sh-files/icons/file.svg", size: null },
  ]);
  assert.equal(typeof div, "function");
});

test("focus handle: focus() and is_focused() are real booleans; one focus per cx", async () => {
  const k = await installD1();
  const cx = withHandles(k.cx());
  const a = cx.focus_handle();
  const b = cx.focus_handle();
  assert.equal(a.is_focused(), false);
  a.focus();
  assert.equal(a.is_focused(), true);
  assert.equal(b.is_focused(), false);
  b.focus();
  assert.deepEqual([a.is_focused(), b.is_focused()], [false, true]);
  b.blur();
  assert.equal(b.is_focused(), false);
  assert.equal(cx.handles.length, 2);
  assert.equal(focusHandle().is_focused() === true, false);
});

test("key and pointer senders run the handlers inside a cx that dies after the call", async () => {
  const k = await installD1();
  const log = [];
  const node = k.el("div").id("tree")
    .on_key_down((e, c) => { log.push(["key", e.keystroke, e.key]); c.notify(); return c; })
    .on_mouse_down("left", (e) => { log.push(["down", e.position.x, e.position.y]); })
    .on_window_mouse_move((e) => { log.push(["move", e.position.y]); })
    .on_window_mouse_up("left", (e) => { log.push(["up", e.position.y]); })
    .on_click((e) => { log.push(["click", e.modifiers.platform, e.modifiers.shift]); });
  const cx = k.cx();
  const kept = [];
  const send = senders(k, (fn) => { let out; const c = cx; out = fn(c); kept.push(c); return out; });
  send.key(node, "shift-up");
  send.click(node, pointerEvent(1, 2, { platform: true }));
  send.drag(node, { start: [3, 4], to: [3, 30] });
  assert.deepEqual(log, [["key", "shift-up", "up"], ["click", true, false], ["down", 3, 4], ["move", 30], ["up", 30]]);
  assert.deepEqual(keyEvent("cmd-z"), { keystroke: "cmd-z", key: "z" });
  assert.throws(() => send.key(k.el("div"), "up"), /no on_key_down handler/);
  assert.equal(send.key(k.el("div"), "up", {}, { optional: true }), undefined);
  assert.equal(cx.notifies, 1);
  // With the real runner a kept cx is dead.
  const { during } = await import("./support/live-cx.js");
  let stale;
  const live = senders(k, (fn) => during(k.cx(), (c) => { stale = c; return fn(c); }));
  live.key(node, "up");
  assert.throws(() => stale.notify(), /stale context/);
});

test("d1boot: Files draws, two views live in one runtime, handles are real", async () => {
  const h = await d1boot({ files: { "a.txt": "A" } });
  assert.ok(h.require("file-a.txt"));
  assert.ok(h.handles.every((x) => typeof x.is_focused() === "boolean"));
  const second = await h.secondView();
  await second.redraw();
  assert.ok(second.require("file-a.txt"));
  assert.notEqual(second.cx, h.cx);
  assert.notEqual(second.view, h.view);
  await idle(h.k);
});

test("sh scripts: a refused word anywhere in the script, $HOME, ~ and .. never run", async () => {
  const host = fresh();
  const a = host.make("a.txt", "A");
  const b = host.path("b.txt");
  const scripts = [
    'if rm "$1"; then :; fi', 'exec open "$1"', 'command rm "$1"', '! rm "$1"', 'find "$1" -exec rm {} +', 'true && unlink "$1"',
    'x=1; osascript -e y', 'echo a | trash', 'mv -n "$1" "$HOME/x"', 'mv -n "$1" "${HOME}/x"', 'mv -n "$1" ~/x', 'cd .. && ls', 'ls "$1"/../x', 'ls ../../x',
  ];
  for (const script of scripts) await assert.rejects(host.exec("sh", ["-c", script, "x", a]), /exec sh/, script);
  await assert.rejects(host.exec("sh", ["-c", "true", "x", "../../x"]), /exec sh/);
  await assert.rejects(host.exec("sh", ["-c", "true", "x", "~/x"]), /exec sh/);
  await assert.rejects(host.exec("sh", ["-c", "true", "x", "$HOME/x"]), /exec sh/);
  await assert.rejects(host.exec("/bin/mv", ["-n", a, "../../x"]), /test root|\.\./);
  await assert.rejects(host.exec("/bin/mv", ["-n", a, "~/x"]), /test root|~/);
  assert.equal(host.calls.length, 0);
  assert.equal(existsSync(a), true);
  // What the code really uses still works, also a glob that starts with .. and a name that holds ..
  const dots = host.make("..dots", "D");
  const ok = await host.exec("sh", ["-c", 'for p in "$1"/* "$1"/.[!.]* "$1"/..?*; do [ -e "$p" ] && printf "%s\\n" "${p##*/}"; done; r=$(cd -P "$1" && pwd -P); /bin/mv -n "$2" "$3"', "x", host.root, a, b]);
  assert.equal(ok.code, 0);
  assert.match(ok.stdout, /\.\.dots/);
  assert.equal(host.text(b), "A");
  assert.equal(existsSync(dots), true);
});

test("exec options are recorded in step with calls, and a timeout is passed on; calls keeps its shape", async () => {
  const host = fresh();
  const a = host.make("a.txt", "A");
  await host.exec("/usr/bin/stat", ["-f", "%d", a]);
  await host.exec("sh", ["-c", "true", "x"], { timeout: 600000 });
  assert.deepEqual(host.calls.map((c) => c.length), [2, 2]);
  assert.equal(host.execOptions.length, 2);
  assert.equal(host.execOptions[1].timeout, 600000);
  assert.equal(host.execOptions[0].timeout, undefined);
});
