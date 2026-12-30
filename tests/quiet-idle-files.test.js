// The Files poll runs at a third of its rate while Herdr is not the app in front (lib/idle.js).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { b2kit } from "./support/b2-kit.js";
import { boot, cleanup } from "./support/files-b2-harness.js";

after(cleanup);

// Set before the first import of the mod: the runtime stub binds the functions it finds then.
await b2kit();
const win = { active: true };
globalThis.__herdsidianStubs.herdr.window = () => ({ platform: "macos", titlebar: "none", fullscreen: false, visible: true, active: win.active });

test("QUIET-IDLE Files: a read at each poll in front, at each third poll while not in front, and at the next one when in front again", async () => {
  win.active = true;
  const h = await boot({ files: { "a.js": "one\n" } });
  const listings = () => h.execLog.filter(([cmd, args]) => cmd === "sh" && args[2] === "files" && args.at(-1) === h.proj).length;
  await h.poll();
  let before = listings();
  await h.poll();
  await h.poll();
  assert.equal(listings(), before + 2, "in front: one read per poll");
  win.active = false;
  before = listings();
  for (let i = 0; i < 6; i++) await h.poll();
  assert.equal(listings(), before + 2, "two reads in six polls");
  win.active = true;
  before = listings();
  await h.poll();
  assert.equal(listings(), before + 1);
});
