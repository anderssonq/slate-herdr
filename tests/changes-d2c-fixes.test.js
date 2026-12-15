// Review fixes of D2c (R160 (1)): the key of a diff row names the body it was drawn from, so a press taken from an older diff does nothing,
// even when the new diff has a row at the same place.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mount, put, doc, openFile, titlesOf, pressKey, settle, hunkNo, noErrors, gapsOfView, byId } from "./support/d2c-kit.js";
import { cleanTemps } from "./support/repo-kit.js";

after(cleanTemps);

test("AC-D2-CTX-3 R160 (1) a title key of the diff before a new read picks nothing in the new diff", async () => {
  const m = await mount({ setup: { files: { "a.txt": doc(100) }, edit: (r) => put(r, "a.txt", doc(100, { 50: "changed 50", 90: "changed 90" })) } });
  await openFile(m, "a.txt", "not-staged");
  const old = titlesOf(m)[0];
  // An agent edits above the first hunk; the read lands before the click does.
  put(m.repo, "a.txt", doc(100, { 10: "agent 10", 50: "changed 50", 90: "changed 90" }));
  await m.view.refresh(m.cx);
  await settle(m);
  assert.equal(titlesOf(m).length, 3, "control: the new diff has three hunks");
  pressKey(m, old.key);
  assert.equal(hunkNo(m), null, "the old key picks no hunk of the new diff");
  assert.equal(byId(m, "diff-hunk-pill"), null);
  noErrors();
});

test("AC-D2-CTX-1 R160 (1) a gap key of the diff before a new read opens nothing", async () => {
  const m = await mount({ setup: { files: { "a.txt": doc(100) }, edit: (r) => put(r, "a.txt", doc(100, { 50: "changed 50" })) } });
  await openFile(m, "a.txt", "not-staged");
  const gap = gapsOfView(m)[0];
  put(m.repo, "a.txt", doc(100, { 49: "changed 49", 50: "changed 50" }));
  await m.view.refresh(m.cx);
  await settle(m);
  const before = gapsOfView(m).map((g) => g.text);
  pressKey(m, gap.key);
  await settle(m);
  assert.deepEqual(gapsOfView(m).map((g) => g.text), before, "nothing opened");
  noErrors();
});
