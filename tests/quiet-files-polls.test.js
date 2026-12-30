// Files asks for a redraw only when a read changed something: each cx.notify() of a mod redraws the whole window.
//   poll     the same tree, marks, open file and error: no notify and the same objects; anything new: a notify
//   window   no poll while the window is not visible
//   watch    a burst is one read after 600 ms of quiet, at most 2.5 s after the first batch
//   stack    the body of a collapsed section is not built
// The notifies, the host calls and the built elements are counted with the fakes of tests/support/files-b2-harness.js.
import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import { b2kit } from "./support/b2-kit.js";
import { boot, cleanup, idle } from "./support/files-b2-harness.js";

after(cleanup);

// Set before the first import of the mod: the runtime stub binds the functions it finds then.
await b2kit();
const stubs = globalThis.__herdsidianStubs;
const win = { visible: true };
stubs.herdr.window = () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: win.visible });
let made = [];
const counted = (build) => (...args) => { const node = build(...args); made.push(node); return node; };
stubs["gpui-kit"].div = counted(stubs["gpui-kit"].div);
stubs["gpui-base"].Editor.new = counted(stubs["gpui-base"].Editor.new);

const FILES = { "a.js": "one\n", "b.js": "bee\n", "src/c.js": "sea\n" };

// Boots Files in a git repo whose status is `git.status`; `git.fail` makes the listings fail, `git.gate` holds them.
async function start(files = FILES, options = {}) {
  win.visible = true;
  const h = await boot({ files, ...options });
  const git = { status: "", fail: false, gate: null }, base = h.state.exec;
  h.state.exec = async (cmd, args) => {
    if (cmd === "git") return { code: 0, stdout: args.includes("rev-parse") ? `${h.proj}\n` : git.status, stderr: "" };
    if (git.gate) await git.gate;
    return git.fail ? { code: 1, stdout: "", stderr: "" } : base(cmd, args);
  };
  await h.poll();
  await h.redraw();
  return Object.assign(h, { git });
}

const listings = (h) => h.execLog.filter(([cmd, args]) => cmd === "sh" && args[2] === "files" && args.at(-1) === h.proj).length;

// How many redraws `act` asked for.
async function notifies(h, act) {
  const before = h.cx.notifies;
  await act();
  return h.cx.notifies - before;
}

// ---- the poll ----
test("a poll that finds nothing new asks for no redraw and keeps the old objects", async () => {
  const h = await start();
  h.git.status = " M a.js\0?? b.js\0!! dist/\0";
  await h.click("src");
  await h.click("a.js");
  await h.poll();
  await h.redraw();
  const { entries, marks, ignored, doc } = h.view, reads = listings(h);
  assert.equal(await notifies(h, h.poll), 0);
  assert.equal(listings(h), reads + 1, "the poll did read");
  assert.equal(h.view.entries, entries);
  assert.equal(h.view.marks, marks);
  assert.equal(h.view.ignored, ignored);
  assert.equal(h.view.doc, doc);
});

test("a poll that finds a new file, a file gone, or a new file in an open folder redraws and shows it", async () => {
  const h = await start();
  await h.click("src");
  h.files[h.abs("new.js")] = "";
  assert.ok(await notifies(h, h.poll) >= 1);
  h.draw();
  assert.ok(h.node("file-new.js"));
  delete h.files[h.abs("new.js")];
  assert.ok(await notifies(h, h.poll) >= 1);
  h.draw();
  assert.equal(h.node("file-new.js"), null);
  h.files[h.abs("src/d.js")] = "";
  assert.ok(await notifies(h, h.poll) >= 1);
  h.draw();
  assert.ok(h.node("file-src/d.js"));
});

test("a poll that finds a file replaced by a folder of the same name redraws", async () => {
  const h = await start();
  delete h.files[h.abs("b.js")];
  h.files[h.abs("b.js/in.txt")] = "";
  assert.ok(await notifies(h, h.poll) >= 1);
  assert.equal(h.view.entries.get("").find((e) => e.name === "b.js").dir, true);
});

test("a poll that finds another git mark or another ignored item redraws, once per change", async () => {
  const h = await start();
  for (const status of [" M a.js\0", "?? a.js\0", " M b.js\0", " M b.js\0!! a.js\0", " M b.js\0!! src/\0", ""]) {
    h.git.status = status;
    assert.equal(await notifies(h, h.poll), 1, `changed to ${JSON.stringify(status)}`);
    assert.equal(await notifies(h, h.poll), 0, `still ${JSON.stringify(status)}`);
  }
});

test("a poll that finds the open file changed redraws and shows the new text", async () => {
  const h = await start();
  await h.click("a.js");
  h.files[h.abs("a.js")] = "two\n";
  assert.ok(await notifies(h, h.poll) >= 1);
  h.draw();
  assert.equal(h.editor().value(), "two\n");
  assert.equal(await notifies(h, h.poll), 0);
});

test("an open file that is gone redraws once, and again when it is back, also when it is back empty", async () => {
  const h = await start();
  await h.click("a.js");
  delete h.files[h.abs("a.js")];
  assert.ok(await notifies(h, h.poll) >= 1);
  assert.equal(await notifies(h, h.poll), 0, "still gone");
  const gone = h.view.doc;
  h.files[h.abs("a.js")] = "";
  assert.ok(await notifies(h, h.poll) >= 1);
  assert.notEqual(h.view.doc, gone, "gone and empty are not the same");
  assert.equal(await notifies(h, h.poll), 0, "still empty");
});

test("a folder that cannot be read redraws once, and once more when it can be read again", async () => {
  const h = await start();
  h.git.fail = true;
  assert.equal(await notifies(h, h.poll), 1);
  h.draw();
  assert.ok(h.node("files-retry"));
  assert.equal(await notifies(h, h.poll), 0, "the same error");
  h.git.fail = false;
  assert.equal(await notifies(h, h.poll), 1);
  h.draw();
  assert.ok(h.node("file-a.js"));
});

test("an empty folder drawn while a poll reads does not stay on Loading", async () => {
  const h = await start({});
  assert.equal(await notifies(h, h.poll), 0, "nothing was drawn meanwhile");
  let open;
  h.git.gate = new Promise((resolve) => { open = resolve; });
  const asked = await notifies(h, async () => {
    for (const tick of h.hook.ticks) tick(h.cx);
    // Herdr can draw the module at any time, also in the middle of a read.
    h.draw();
    assert.ok(h.shows("Loading…"));
    open();
    await idle(h.k);
  });
  assert.equal(asked, 1);
  h.draw();
  assert.ok(h.shows("Empty folder"));
});

test("a refresh that a person asked for always redraws, also when it joins a poll that runs", async () => {
  const h = await start();
  assert.ok(await notifies(h, async () => { h.view.refresh(h.cx); await idle(h.k); }) >= 1);
  const joined = await notifies(h, async () => { for (const tick of h.hook.ticks) tick(h.cx); h.view.refresh(h.cx); await idle(h.k); });
  assert.ok(joined >= 1);
});

test("Retry shows Loading while it reads, and the error again when it fails the same way", async () => {
  const h = await start({});
  h.git.fail = true;
  await h.poll();
  h.draw();
  let open;
  h.git.gate = new Promise((resolve) => { open = resolve; });
  h.pressNode(h.require("files-retry"));
  h.draw();
  assert.ok(h.shows("Loading…"));
  assert.ok(await notifies(h, async () => { open(); await idle(h.k); }) >= 1);
  h.draw();
  assert.ok(h.node("files-retry"));
});

// ---- the window ----
test("the poll reads nothing while the window is not visible, and reads again at the first poll after it is", async () => {
  const h = await start();
  const reads = listings(h);
  win.visible = false;
  h.files[h.abs("new.js")] = "";
  assert.equal(await notifies(h, h.poll), 0);
  await h.poll();
  assert.equal(listings(h), reads);
  win.visible = true;
  await h.poll();
  assert.equal(listings(h), reads + 1);
  h.draw();
  assert.ok(h.node("file-new.js"));
});

// ---- the folder watch ----
test("the watch waits for 600 ms of quiet: a new batch starts the wait again", async () => {
  const h = await start();
  const reads = listings(h), { sleeps } = h.hook;
  sleeps.length = 0;
  await h.emit([h.abs("a.js")]);
  await h.emit([h.abs("b.js")]);
  assert.equal(sleeps.length, 2, "one wait per batch");
  assert.equal(sleeps[0].ms, 600);
  sleeps[0].resolve();
  await idle(h.k);
  assert.equal(listings(h), reads, "the first wait does not count any more");
  sleeps[1].resolve();
  await idle(h.k);
  assert.equal(listings(h), reads + 1);
});

test("constant writes still refresh 2.5 s after the first batch", async () => {
  const h = await start();
  const reads = listings(h), { sleeps } = h.hook;
  sleeps.length = 0;
  let now = 1_800_000_000_000;
  const clock = mock.method(Date, "now", () => now);
  try {
    await h.emit([h.abs("a.js")]);
    now += 2400;
    await h.emit([h.abs("a.js")]);
    assert.equal(sleeps.at(-1).ms, 100, "only what is left of the 2.5 s");
    assert.equal(listings(h), reads);
    now += 100;
    await h.emit([h.abs("a.js")]);
    assert.equal(listings(h), reads + 1);
  } finally {
    clock.mock.restore();
  }
});

test("a watch refresh with nothing new asks for no redraw; a new file does", async () => {
  const h = await start();
  assert.equal(await notifies(h, async () => { await h.emit([h.abs("a.js")]); await h.fireDebounce(); }), 0);
  h.files[h.abs("new.js")] = "";
  assert.equal(await notifies(h, async () => { await h.emit([h.abs("new.js")]); await h.fireDebounce(); }), 1);
});

test("a change while Files is hidden reads nothing; the next render that shows it reads", async () => {
  const h = await start();
  const panel = h.state.layout.children.find((c) => c.id === "side-panel"), reads = listings(h);
  panel.hidden = true;
  h.files[h.abs("new.js")] = "";
  await h.emit([h.abs("new.js")]);
  await h.fireDebounce();
  assert.equal(listings(h), reads);
  panel.hidden = false;
  await h.redraw();
  assert.equal(listings(h), reads + 1);
  assert.ok(h.node("file-new.js"));
});

// ---- the sections ----
const collapsed = (...ids) => ({ v: 1, sizes: { tree: 240 }, collapsed: ids, hidden: [], max: null, before: null, epoch: 0 });
const built = (h) => { made = []; h.draw(); return { tree: made.some((n) => n.nodeId === "files-tree-area"), preview: made.some((n) => n.kind === "editor") }; };

test("the body of a collapsed section is not built; an open one is", async () => {
  const h = await start();
  await h.click("a.js");
  const store = (record) => { h.state.shared["slate-herdr.sections.files"] = record; };
  store(collapsed());
  assert.deepEqual(built(h), { tree: true, preview: true });
  store(collapsed("preview"));
  assert.deepEqual(built(h), { tree: true, preview: false });
  store(collapsed("tree"));
  assert.deepEqual(built(h), { tree: false, preview: true });
});
