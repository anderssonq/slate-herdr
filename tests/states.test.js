// Edge cases and states (tasks.md section 11.13): lib/states.js stateOf({ folder, repo, loading, error, empty })
// -> { kind, text, action }. Pure. Words are exact. Assumptions (the spec leaves them open):
//   precedence: no folder, no repo, error, loading, empty, ready;
//   `empty` is the one-line text of the module ("No changes", "No results", ...), or true for a default;
//   `error` is the error text itself; its action is "Retry".
import { test } from "node:test";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const ok = { folder: true, repo: true, loading: false, error: null, empty: false };

test("edge: no focused space or no folder says 'No folder for this space'", async () => {
  const { stateOf } = await load("lib/states.js");
  for (const folder of [false, null, undefined, ""]) {
    const s = stateOf({ ...ok, folder });
    assert.equal(s.kind, "no-folder");
    assert.equal(s.text, "No folder for this space");
  }
});

test("edge: a folder that is not a git repository says 'Not a git repository'", async () => {
  const { stateOf } = await load("lib/states.js");
  const s = stateOf({ ...ok, repo: false });
  assert.equal(s.kind, "no-repo");
  assert.equal(s.text, "Not a git repository");
});

test("edge: no folder wins over everything else", async () => {
  const { stateOf } = await load("lib/states.js");
  const s = stateOf({ folder: false, repo: false, loading: true, error: "boom", empty: "No changes" });
  assert.equal(s.kind, "no-folder");
});

test("edge: loading says the word 'Loading…' (with the ellipsis character)", async () => {
  const { stateOf } = await load("lib/states.js");
  const s = stateOf({ ...ok, loading: true });
  assert.equal(s.kind, "loading");
  assert.equal(s.text, "Loading…");
});

test("edge: loading beats empty, so old rows never flash to an empty list", async () => {
  const { stateOf } = await load("lib/states.js");
  assert.equal(stateOf({ ...ok, loading: true, empty: "No changes" }).kind, "loading");
});

test("edge: an error shows the git or file error text in words and offers a Retry button", async () => {
  const { stateOf } = await load("lib/states.js");
  const s = stateOf({ ...ok, error: "fatal: bad object HEAD" });
  assert.equal(s.kind, "error");
  assert.equal(s.text, "fatal: bad object HEAD");
  assert.equal(s.action, "Retry");
});

test("edge: an error beats loading and empty (the module keeps working, the words stay)", async () => {
  const { stateOf } = await load("lib/states.js");
  assert.equal(stateOf({ ...ok, loading: true, error: "oops", empty: "No changes" }).kind, "error");
});

test("edge: empty lists use the module's one line, unchanged", async () => {
  const { stateOf } = await load("lib/states.js");
  for (const words of ["No changes", "No results", "No notes linked to this space", "Empty folder"]) {
    const s = stateOf({ ...ok, empty: words });
    assert.equal(s.kind, "empty");
    assert.equal(s.text, words);
  }
});

test("edge: a state with content is ready and has no text", async () => {
  const { stateOf } = await load("lib/states.js");
  const s = stateOf(ok);
  assert.equal(s.kind, "ready");
  assert.ok(!s.text);
  assert.ok(!s.action);
});

test("edge: no state uses a color name or a color word (status is words, never a color)", async () => {
  const { stateOf } = await load("lib/states.js");
  const all = [
    stateOf({ ...ok, folder: false }), stateOf({ ...ok, repo: false }), stateOf({ ...ok, loading: true }),
    stateOf({ ...ok, error: "x" }), stateOf({ ...ok, empty: "No changes" }), stateOf(ok),
  ];
  for (const s of all) assert.doesNotMatch(JSON.stringify(s), /#[0-9a-f]{3,8}|"(red|green|yellow)"|danger|warning/i);
});

test("edge: lib/states.js is pure (no herdr or gpui import)", async () => {
  const { readFileSync } = await import("node:fs");
  let src;
  try { src = readFileSync(new URL("lib/states.js", root), "utf8"); } catch (e) { throw new Error(`cannot load lib/states.js: ${e.message}`); }
  assert.doesNotMatch(src, /from\s+"(herdr|gpui-kit|gpui-base)"/);
});
