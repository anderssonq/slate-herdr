import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realHost } from "./support/real-host.js";

const root = mkdtempSync(join(tmpdir(), "herdsidian-guard-"));
test.after(() => rmSync(root, { recursive: true, force: true }));
const host = () => realHost({ root });

test("a shell script that calls trash is refused", async () => {
  await assert.rejects(host().exec("sh", ["-c", 'trash "$1"', "_", "f"]), /may not call trash/);
  await assert.rejects(host().exec("/bin/bash", ["-c", "trash f"]), /may not call trash/);
  await assert.rejects(host().exec("dash", ["-c", "trash f"]), /may not call trash/);
});

test("a shell given the trash program as an argument is refused", async () => {
  await assert.rejects(host().exec("sh", ["-c", '"$1" f', "_", "/usr/bin/trash"]), /may not call trash/);
});

test("a shell given a trash command as a data argument is refused (an unquoted $1 would run it)", async () => {
  await assert.rejects(host().exec("sh", ["-c", "$1", "_", "trash f"]), /may not call trash/);
});

test("the Trash program is matched in any case, as a command and in a shell", async () => {
  await assert.rejects(host().exec("TRASH", ["f"]), /arguments must be exactly/);
  await assert.rejects(host().exec("/usr/bin/Trash", ["x"]), /arguments must be exactly/);
  await assert.rejects(host().exec("sh", ["-c", "TRASH f"]), /may not call trash/);
  await assert.rejects(host().exec("sh", ["-c", "$1", "_", "TRASH f"]), /may not call trash/);
  await assert.rejects(host().exec("sh", ["-c", '"$1" f', "_", "/usr/bin/Trash"]), /may not call trash/);
});

test("a program that runs its arguments may not be given trash (env, find -exec, xargs)", async () => {
  await assert.rejects(host().exec("env", ["trash", "x"]), /may not call trash/);
  await assert.rejects(host().exec("/usr/bin/env", ["TRASH", "x"]), /may not call trash/);
  await assert.rejects(host().exec("env", ["/usr/bin/Trash", "x"]), /may not call trash/);
  await assert.rejects(host().exec("find", [".", "-exec", "trash", "{}", "+"]), /may not call trash/);
  await assert.rejects(host().exec("xargs", ["trash"]), /may not call trash/);
});

test("a program given data paths with a folder named trash runs", async () => {
  const r = await host().exec("/bin/echo", ["trash/x.png", "/v/trash/x.png"]);
  assert.deepEqual([r.code, r.stdout], [0, "trash/x.png /v/trash/x.png\n"]);
});

test("a shell without -c is refused when any argument names trash", async () => {
  await assert.rejects(host().exec("sh", ["trash"]), /may not call trash/);
});

test("a data path that contains a folder named trash runs", async () => {
  const r = await host().exec("sh", ["-c", 'printf %s "$1"', "_", "trash/x.png"]);
  assert.equal(r.code, 0);
  assert.equal(r.stdout, "trash/x.png");
  const r2 = await host().exec("sh", ["-c", 'printf %s "$1"', "_", "/v/trash/x.png"]);
  assert.equal(r2.stdout, "/v/trash/x.png");
});

test("existing behavior: a plain command runs and trash goes to FakeTrash", async () => {
  const r = await host().exec("/bin/echo", ["hi"]);
  assert.deepEqual([r.code, r.stdout], [0, "hi\n"]);
  await assert.rejects(host().exec("/usr/bin/trash", ["x"]), /arguments must be exactly/);
});
