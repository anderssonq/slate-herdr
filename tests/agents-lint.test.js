// Plan AG.7, "lint, copies, icons" of the Agents module: the test kit loads and does what it says, the two lib files have byte copies in the
// three mods, the idle shape is a copy of lib/icons, the new files of the mod exist and hold no forbidden call, and `npm run lint` is clean.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { fixture, deps } from "./support/subagents-kit.js";
import * as kit from "./support/agents-kit.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const at = (rel) => `${root}${rel}`;
const bytes = (rel) => {
  assert.ok(existsSync(at(rel)), `${rel} is missing`);
  return readFileSync(at(rel));
};

test("kit: every line builder gives one line of JSON", () => {
  const lines = [kit.human(), kit.noOrigin(), kit.peer(), kit.taskNote(), kit.metaLine(), kit.compact(), kit.interrupt(), kit.commandOut(), kit.bashInput(),
    kit.afterReminder(), kit.slash(), kit.result({ toolUseId: "t1" }), kit.reply(), kit.agentCall("t2"), kit.aiTitle(), kit.queued()];
  for (const line of lines) {
    assert.ok(line.endsWith("\n") && line.indexOf("\n") === line.length - 1, "one line");
    assert.equal(typeof JSON.parse(line).type, "string");
  }
});

test("kit: exec runs READ_SCRIPT on the main transcript and refuses a path outside projects", async (t) => {
  const { READ_SCRIPT } = await import("../lib/subagents-claude.js");
  const fx = fixture(), d = deps(fx);
  t.after(() => fx.remove());
  const sess = fx.session({ pid: 4242, sessionId: "s1" });
  const file = kit.writeMain(fx, sess, [kit.reply({ text: "invented words" })]);
  assert.equal(file, `${sess.base}.jsonl`);
  const out = await d.exec("/bin/sh", ["-c", READ_SCRIPT, "sh", file, "0", "4096"], { timeout: 20000 });
  assert.equal(out.code, 0);
  assert.match(out.stdout, /invented words/);
  await assert.rejects(d.exec("/bin/sh", ["-c", READ_SCRIPT, "sh", `${fx.claude}/elsewhere.jsonl`, "0", "4096"]), /refused/);
});

for (const mod of ["sh-subagents", "sh-rail", "sh-pane"]) {
  for (const file of ["subagents.js", "subagents-claude.js"]) {
    test(`copies: mods/${mod}/${file} is byte-equal to lib/${file}`, () => {
      assert.ok(bytes(`mods/${mod}/${file}`).equals(bytes(`lib/${file}`)));
    });
  }
}

test("icons: mods/sh-subagents/idle.svg is a byte copy of lib/icons/idle.svg", () => {
  assert.ok(bytes("mods/sh-subagents/idle.svg").equals(bytes("lib/icons/idle.svg")));
});

for (const file of ["agents-timeline.js", "agents-summary.js", "agents-timeline-view.js", "agents-summary-view.js"]) {
  test(`new file: mods/sh-subagents/${file} stores, sends, logs and times nothing`, () => {
    const source = bytes(`mods/sh-subagents/${file}`).toString("utf8");
    assert.doesNotMatch(source, /\b(setShared|localStorage|writeTextFile|fetch|console|setTimeout|setInterval)\b/);
  });
}

test("lint: the real tree is clean", () => {
  const r = spawnSync(process.execPath, ["scripts/lint.js"], { cwd: root, encoding: "utf8" });
  assert.equal(r.status, 0, `npm run lint said:\n${r.stderr}\n${r.stdout}`);
});
