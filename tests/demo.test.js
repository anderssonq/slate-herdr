// scripts/demo.sh: the folders it refuses, and is_demo_pid (which processes count as the demo's), run from the script itself against
// real processes. Adapted from Herdsidian. It never starts Herdr. Skipped where zsh or lsof is missing.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const path = fileURLToPath(new URL("../scripts/demo.sh", import.meta.url));
const script = readFileSync(path, "utf8");
const fn = /^is_demo_pid\(\) \{\n[\s\S]*?^\}$/m.exec(script)?.[0];
const has = (cmd) => spawnSync("sh", ["-c", `command -v ${cmd}`]).status === 0;
const skip = !has("zsh") || !has("lsof") ? "needs zsh and lsof" : false;

const root = realpathSync(mkdtempSync(join(tmpdir(), "demo-test-")));
const dir = join(root, "shd"), outside = join(root, "other");
mkdirSync(dir); mkdirSync(outside);
const children = [];
after(() => { for (const c of children) c.kill(); rmSync(root, { recursive: true, force: true }); });

// A process that keeps `file` open, as the core keeps its socket, log and lock.
async function holding(file) {
  const child = spawn("zsh", ["-c", 'exec 3>"$1"; sleep 30', "holder", file], { stdio: "ignore" });
  children.push(child);
  for (let i = 0; i < 100; i++) {
    if (spawnSync("lsof", ["-p", String(child.pid), "-Fn"]).stdout.toString().includes(file)) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  return child.pid;
}
const isDemo = (pid) => spawnSync("zsh", ["-c", `dir=${JSON.stringify(dir)}\n${fn}\nis_demo_pid "$1"`, "t", String(pid ?? "")]).status === 0;
const demo = (demoDir, ...args) => spawnSync("zsh", [path, ...args], { env: { ...process.env, DEMO_DIR: demoDir }, encoding: "utf8" });

test("a process holding a file inside the demo folder is the demo's", { skip }, async () => {
  assert.ok(fn, "is_demo_pid() { ... } in scripts/demo.sh");
  assert.equal(isDemo(await holding(join(dir, "core.lock"))), true);
});

test("a process whose files live elsewhere, or no pid, is not the demo's", { skip }, async () => {
  assert.equal(isDemo(await holding(join(outside, "core.lock"))), false);
  assert.equal(isDemo(""), false);
});

test("a folder with another name, a space or a quote is refused", { skip }, () => {
  for (const name of ["other", "shd demo", "shd'x"]) assert.equal(demo(join(root, name), "stop").status, 2, name);
});

test("stop leaves a folder without the marker alone: no program ends, no file goes", { skip }, async () => {
  const other = join(root, "shdserver");
  mkdirSync(other);
  const pid = await holding(join(other, "server.log"));
  writeFileSync(join(other, "app.pid"), String(pid));
  demo(other, "stop");
  assert.equal(readFileSync(join(other, "app.pid"), "utf8"), String(pid));
  assert.doesNotThrow(() => process.kill(pid, 0), "the program still runs");
});

test("stop --clean never deletes a folder the demo did not make", { skip }, () => {
  const mine = join(root, "shd-mine");
  mkdirSync(mine);
  writeFileSync(join(mine, "notes.txt"), "keep");
  demo(mine, "stop", "--clean");
  assert.equal(existsSync(join(mine, "notes.txt")), true);
  // With the marker it is the demo's own folder, and it goes.
  writeFileSync(join(mine, ".slate-herdr-demo"), "");
  demo(mine, "stop", "--clean");
  assert.equal(existsSync(mine), false);
});
