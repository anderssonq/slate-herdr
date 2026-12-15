// AC-D1-MOVE-6 (K2 review): a pipe or a socket has no content to copy, and `cp` would wait on it until the timeout. It is refused in words first.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { d1Host, tempRoot, cleanup } from "./support/d1-host.js";
import { installD1, load } from "./support/d1-kit.js";

after(() => cleanup());

test("AC-D1-MOVE-6 a pipe is not copied: refused in words, with no claim and no cp call", async () => {
  await installD1();
  const { copyItem } = await load("mods/sh-files/files-ops-io.js");
  const root = tempRoot();
  execFileSync("/usr/bin/mkfifo", [join(root, "pipe")]);
  const host = d1Host({ root });
  const r = await copyItem({ root, source: join(root, "pipe"), toDir: root, mode: "duplicate", deps: host });
  assert.deepEqual(r, { ok: false, reason: "pipe is not a file or a folder" });
  assert.equal(host.calls.some(([cmd]) => cmd === "/bin/cp"), false);
  assert.equal(host.exists(join(root, "pipe copy")), false);
});
