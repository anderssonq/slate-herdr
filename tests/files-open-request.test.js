// Files reads a Search open request (ADR-0012, AC-C-SRCH-26, 29; H5; R64 (2)). Non-critical part: the notice draw for a request outside the
// root, the Maximize / binary behavior of an open from Search, and the regression "same file twice" found by probe P-C-3 on the real host:
//   a request for the file Files already shows called `set_selected_range` from `render` ("set_selected_range cannot run during render"
//   banner, the request never marked handled). Files must defer the line selection out of render.
// The pure `requestOutside` and the "outside opens nothing" rule are in tests/critical-search-open-request.test.js.
// Harness: tests/support/files-b2-harness.js (the Files mod, every call through `during`). The fake EditorState below throws like Herdr when
// set_selected_range runs inside a render call.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { boot, cleanup, openRequest } from "./support/files-b2-harness.js";
import { b2kit } from "./support/b2-kit.js";

after(cleanup);
const OPEN = "slate-herdr.open";
const KEY = "slate-herdr.sections.files";
const record = (over = {}) => ({ v: 1, sizes: { tree: 240 }, collapsed: [], hidden: [], max: null, before: null, epoch: 0, ...over });
const stored = (h) => h.state.shared[KEY];
const FILES = { "src/a.js": "l1\nl2\nl3\nl4\nl5\n", "z.js": "z\n" };

// Herdr refuses set_selected_range while a view renders. Every EditorState made after this point checks a flag set by `inRender`.
const flag = { on: false, violations: [] };
await b2kit();
{
  const base = globalThis.__herdsidianStubs["gpui-base"].EditorState;
  const make = base.new;
  base.new = (opts) => {
    const state = make(opts);
    const select = state.set_selected_range;
    state.set_selected_range = (range) => {
      if (flag.on) { flag.violations.push(range); throw new Error("set_selected_range cannot run during render"); }
      return select(range);
    };
    return state;
  };
}
function watchRender(h) {
  const render = h.view.render.bind(h.view);
  h.view.render = (c) => { flag.on = true; try { return render(c); } finally { flag.on = false; } };
}
const selections = (h) => h.editor()?.calls.filter(([name]) => name === "set_selected_range").map(([, range]) => range) ?? [];

test("R64-2 same file twice: a second request for the file Files already shows selects the new line, and never inside render", async () => {
  flag.violations.length = 0;
  const h = await boot({ files: FILES });
  watchRender(h);
  h.state.shared[OPEN] = openRequest(h.abs("src/a.js"), 2);
  await h.redraw();
  await h.redraw();
  assert.equal(h.editor()?.value(), FILES["src/a.js"], "the file is loaded");
  assert.ok(selections(h).some((r) => r?.start === 3 && r?.end === 5), "line 2 selected the first time");
  h.state.shared[OPEN] = openRequest(h.abs("src/a.js"), 4);
  await h.redraw();
  await h.redraw();
  assert.deepEqual(flag.violations, [], "set_selected_range was never called while rendering");
  assert.ok(selections(h).some((r) => r?.start === 9 && r?.end === 11), `line 4 is selected afterwards; selections: ${JSON.stringify(selections(h))}`);
});

test("R64-2 same file twice: no render error banner, and the second request is marked handled (a later render does not apply it again)", async () => {
  flag.violations.length = 0;
  const h = await boot({ files: FILES });
  watchRender(h);
  h.state.shared[OPEN] = openRequest(h.abs("src/a.js"), 2);
  await h.redraw();
  await h.redraw();
  h.state.shared[OPEN] = openRequest(h.abs("src/a.js"), 5);
  await h.redraw();
  await h.redraw();
  const count = () => selections(h).filter((r) => r?.start === 12).length;
  assert.equal(count(), 1, "line 5 selected once");
  await h.redraw();
  await h.redraw();
  assert.equal(count(), 1, "and not again on later renders");
  assert.deepEqual(flag.violations, []);
});

test("R64-2 same file twice, same line: a second request for the same line is also safe", async () => {
  flag.violations.length = 0;
  const h = await boot({ files: FILES });
  watchRender(h);
  h.state.shared[OPEN] = openRequest(h.abs("src/a.js"), 3);
  await h.redraw();
  await h.redraw();
  h.state.shared[OPEN] = openRequest(h.abs("src/a.js"), 3);
  await h.redraw();
  await h.redraw();
  assert.deepEqual(flag.violations, []);
  assert.equal(h.editor()?.value(), FILES["src/a.js"]);
});

test("AC-C-SRCH-26 a request for another file than the loaded one opens it at the line (the first-load path stays fine)", async () => {
  flag.violations.length = 0;
  const h = await boot({ files: FILES });
  watchRender(h);
  await h.click("z.js");
  h.state.shared[OPEN] = openRequest(h.abs("src/a.js"), 3);
  await h.redraw();
  await h.redraw();
  assert.equal(h.editor()?.value(), FILES["src/a.js"]);
  assert.ok(selections(h).some((r) => r?.start === 6 && r?.end === 8), "line 3 selected");
  assert.deepEqual(flag.violations, []);
});

test("AC-C-SRCH-26 Maximize on the Tree: an open request ends the maximize, the sizes from before come back and the Preview shows the file", async () => {
  const h = await boot({ files: FILES });
  h.state.shared[KEY] = record({ sizes: { tree: 260 } });
  await h.redraw();
  await h.press("tree", { click_count: 2 });
  await h.redraw();
  assert.equal(stored(h).max, "tree");
  h.state.shared[OPEN] = openRequest(h.abs("src/a.js"), 2);
  await h.redraw();
  await h.redraw();
  assert.equal(stored(h).max, null, "the maximize ended");
  assert.deepEqual(stored(h).collapsed, [], "the Preview is open");
  assert.equal(stored(h).sizes.tree, 260, "the sizes from before");
  assert.equal(h.editor()?.value(), FILES["src/a.js"]);
});

test("AC-C-SRCH-26 a binary file named by a request shows Files' own words and Files keeps working", async () => {
  const h = await boot({ files: { "pic.bin": "a\0b", "ok.js": "fine\n" } });
  h.state.shared[OPEN] = openRequest(h.abs("pic.bin"), 1);
  await h.redraw();
  await h.redraw();
  assert.ok(h.shows("Binary file"), `drawn: ${JSON.stringify(h.texts())}`);
  await h.click("ok.js");
  assert.equal(h.editor()?.value(), "fine\n");
});

test("AC-C-SRCH-29 H5 a request for a path outside the folder Files shows says so in words, opens nothing and reads nothing", async () => {
  const h = await boot({ files: FILES });
  const before = h.k.counts.reads.length;
  h.state.shared[OPEN] = openRequest("/elsewhere/other/x.js", 3);
  await h.redraw();
  await h.redraw();
  const words = "That file is not in the folder Files shows";
  assert.ok(h.shows(words) || h.state.toasts.some((t) => t.title === words), `the words are drawn or toasted; drawn: ${JSON.stringify(h.texts())}`);
  assert.equal(h.editor(), null, "nothing opened");
  assert.ok(!h.k.counts.reads.slice(before).some((p) => p.includes("/elsewhere/")), "the outside path was not read");
});

test("R65 AC-C-SRCH-29 a request whose absolute path holds a .. part says the same words and opens nothing", async () => {
  const h = await boot({ files: FILES });
  h.state.shared[OPEN] = openRequest(`${h.abs("src")}/../../x.js`, 3);
  await h.redraw();
  await h.redraw();
  const words = "That file is not in the folder Files shows";
  assert.ok(h.shows(words) || h.state.toasts.some((t) => t.title === words), `drawn: ${JSON.stringify(h.texts())}`);
  assert.equal(h.editor(), null);
});

test("AC-C-SRCH-29 the outside request is marked handled: the notice does not come back after the next click", async () => {
  const h = await boot({ files: FILES });
  h.state.shared[OPEN] = openRequest("/elsewhere/other/x.js", 3);
  await h.redraw();
  await h.redraw();
  assert.ok(h.shows("That file is not in the folder Files shows") || h.state.toasts.some((t) => t.title === "That file is not in the folder Files shows"), "the notice was raised once");
  await h.click("z.js");
  await h.redraw();
  await h.redraw();
  assert.ok(!h.shows("That file is not in the folder Files shows"), "the notice is gone and not raised again by the same request");
  assert.equal(h.editor()?.value(), "z\n");
});

test("AC-C-SRCH-29 a good request after an outside one still opens (the outside one did not block the reader)", async () => {
  const h = await boot({ files: FILES });
  h.state.shared[OPEN] = openRequest("/elsewhere/other/x.js", 3);
  await h.redraw();
  h.state.shared[OPEN] = openRequest(h.abs("src/a.js"), 2);
  await h.redraw();
  await h.redraw();
  assert.equal(h.editor()?.value(), FILES["src/a.js"]);
});

// ---- R72-10: a request that arrives while the unsaved-edit ask card is open is kept ----
const B_TEXT = "b1\nb2\nb3\n";
async function askedWhileEditing() {
  const h = await boot({ files: { "a.js": "one\n", "b.js": B_TEXT } });
  await h.click("a.js");
  await h.press("files-edit");
  await h.redraw();
  await h.type("edited\n");
  await h.press("files-edit");
  await h.redraw();
  assert.ok(h.node("files-ask"), "leaving Edit with unsaved text asks first");
  h.state.shared[OPEN] = openRequest(h.abs("b.js"), 2);
  await h.redraw();
  await h.redraw();
  assert.ok(h.node("files-ask"), "the card is still open and comes first");
  return h;
}

test("R72-10 a fresh Search request kept while the ask card is open opens its file at the line after Discard", async () => {
  const h = await askedWhileEditing();
  await h.press("files-ask-discard");
  for (let i = 0; i < 4 && h.editor()?.value() !== B_TEXT; i++) await h.redraw();
  assert.equal(h.editor()?.value(), B_TEXT, "b.js opened");
  assert.ok(selections(h).some((r) => r?.start === 3 && r?.end === 5), `line 2 selected; ${JSON.stringify(selections(h))}`);
  assert.deepEqual(h.writes(), []);
});

test("R72-10 after Cancel nothing opens, the edits stay, and the request is not applied later", async () => {
  const h = await askedWhileEditing();
  await h.press("files-ask-cancel");
  for (let i = 0; i < 5; i++) await h.redraw();
  assert.ok(!h.node("files-ask"));
  assert.equal(h.editor()?.value(), "edited\n");
  assert.deepEqual(h.writes(), []);
});

// ---- R73 (I1): the request waits for the answer; time passes while the card is open ----
const realNow = Date.now;
let skew = 0;
Date.now = () => realNow() + skew;
after(() => { Date.now = realNow; });
const WORDS = "That file is not in the folder Files shows";
const saidCount = (h) => h.texts().filter((s) => s === WORDS).length + h.state.toasts.filter((t) => t.title === WORDS).length;

for (const ms of [6000, 30_000]) {
  test(`R73 the ask card is open for ${ms / 1000} s: Discard still opens the requested file at the line`, async () => {
    skew = 0;
    const h = await askedWhileEditing();
    skew = ms;
    await h.press("files-ask-discard");
    for (let i = 0; i < 4 && h.editor()?.value() !== B_TEXT; i++) await h.redraw();
    skew = 0;
    assert.equal(h.editor()?.value(), B_TEXT, "b.js opened");
    assert.ok(selections(h).some((r) => r?.start === 3 && r?.end === 5), "line 2 selected");
  });
}

test("R73 the ask card is open for 61 s: Discard opens nothing from the old request, and nothing is said twice", async () => {
  skew = 0;
  const h = await askedWhileEditing();
  skew = 61_000;
  await h.press("files-ask-discard");
  for (let i = 0; i < 4; i++) await h.redraw();
  skew = 0;
  assert.notEqual(h.editor()?.value(), B_TEXT, "b.js did not open");
  assert.ok(saidCount(h) <= 1, "at most one notice");
});

test("R73 the ask card is open for 6 s: Save writes the edits, then opens the requested file at the line", async () => {
  skew = 0;
  const h = await askedWhileEditing();
  skew = 6000;
  await h.press("files-ask-save");
  for (let i = 0; i < 4 && h.editor()?.value() !== B_TEXT; i++) await h.redraw();
  skew = 0;
  assert.deepEqual(h.writes(), [[h.abs("a.js"), "edited\n", "one\n"]]);
  assert.equal(h.editor()?.value(), B_TEXT, "b.js opened after the write");
  assert.ok(selections(h).some((r) => r?.start === 3 && r?.end === 5));
});

test("R73 R74 a Cancel while a Git request sits in shared marks nothing for Files: a Files request that reuses the Git request's id still opens", async () => {
  skew = 0;
  const h = await boot({ files: { "a.js": "one\n", "b.js": B_TEXT } });
  await h.click("a.js");
  await h.press("files-edit");
  await h.redraw();
  await h.type("edited\n");
  await h.press("files-edit");
  await h.redraw();
  const git = { id: "shared-id", at: Date.now(), module: "git", commit: "a".repeat(40) };
  h.state.shared[OPEN] = git;
  await h.redraw();
  await h.press("files-ask-cancel");
  for (let i = 0; i < 3; i++) await h.redraw();
  assert.deepEqual(h.state.shared[OPEN], git, "the Git request is untouched");
  assert.equal(h.editor()?.value(), "edited\n");
  await h.press("files-edit");
  await h.redraw();
  await h.press("files-ask-discard");
  await h.redraw();
  h.state.shared[OPEN] = { ...openRequest(h.abs("b.js"), 2), id: "shared-id" };
  for (let i = 0; i < 4 && h.editor()?.value() !== B_TEXT; i++) await h.redraw();
  assert.equal(h.editor()?.value(), B_TEXT, "a Files request with that id opens: Files never marked the Git request's id");
});

// ---- R74: a failed Save keeps its words and does not open the kept request ----
const SAVE_FAILS = {
  "the write rejects": (h) => { h.state.writeTextFile = async () => { throw new Error("disk full"); }; },
  "the file changed outside (conflict)": (h) => { h.files[h.abs("a.js")] = "outside\n"; },
};
for (const [name, arrange] of Object.entries(SAVE_FAILS)) {
  test(`R74 a kept request and a failed Save (${name}): the error words stay drawn, the file does not open, no new ask card`, async () => {
    skew = 0;
    const h = await askedWhileEditing();
    arrange(h);
    const before = new Set(h.texts());
    await h.press("files-ask-save");
    await h.redraw();
    const added = () => h.texts().filter((s) => !before.has(s) && !/^Edited$|^Save$|^Discard$|^Cancel$/.test(s));
    const first = added();
    assert.ok(first.length > 0 || h.state.toasts.length > 0, `Save failure shows words; drawn: ${JSON.stringify(h.texts())}`);
    for (let i = 0; i < 4; i++) await h.redraw();
    for (const word of first) assert.ok(h.texts().includes(word), `"${word}" is still drawn after more renders`);
    assert.notEqual(h.editor()?.value(), B_TEXT, "b.js did not open");
    assert.equal(h.editor()?.value(), "edited\n", "the edits stay");
    assert.ok(!h.node("files-ask"), "no new ask card");
    assert.deepEqual(h.writes().filter(([, text]) => text !== "edited\n"), []);
  });
}
