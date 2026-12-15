// R80 for scripts/solo.js (locked files are untouched):
//   (1) an existing marked home that is group or world writable (0777, 0775) is refused with words and nothing is written;
//       a new home made by solo.js has mode 0o700.
//   (2) stdout has `Start: '<home>/run.sh' herdr-app > '<home>/app.log' 2>&1 &` and `Stop: '<home>/run.sh' herdr-app do app.quit`;
//       every printed path is quoted, so a home path with a space stays one shell word.
// Same sandbox style as tests/solo-r78.test.js: TMPDIR, HOME and HERDR_APP_HOME point into a sandbox, shims on PATH record a call.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = fileURLToPath(new URL("../", import.meta.url));
const script = join(rootDir, "scripts/solo.js");
const MARKER = ".slate-herdr-solo";
const sandboxes = [];
after(() => { for (const d of sandboxes) rmSync(d, { recursive: true, force: true }); });
const dirOf = (p) => p.slice(0, p.lastIndexOf("/"));

function sandbox() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "slate-herdr-r80-")));
  sandboxes.push(root);
  const s = { root, tmp: join(root, "tmp"), bin: join(root, "bin"), cwd: join(root, "cwd"), home: join(root, "fakehome"), calls: join(root, "shim-calls.txt") };
  s.appHome = join(s.home, ".config", "herdr-app");
  for (const d of [s.tmp, s.bin, s.cwd, join(s.appHome, "mods")]) mkdirSync(d, { recursive: true });
  for (const name of ["herdr", "herdr-app"]) {
    writeFileSync(join(s.bin, name), `#!/bin/sh\necho "${name} $*" >> "${s.calls}"\n`);
    chmodSync(join(s.bin, name), 0o755);
  }
  return s;
}
const envOf = (s) => ({ PATH: `${s.bin}:/usr/bin:/bin:${dirOf(process.execPath)}`, HOME: s.home, TMPDIR: s.tmp, HERDR_APP_HOME: s.appHome });
const needScript = () => assert.ok(existsSync(script), "scripts/solo.js does not exist");
const solo = (s, args) => spawnSync(process.execPath, [script, ...args], { cwd: s.cwd, encoding: "utf8", env: envOf(s) });
const CRASH = /Cannot find module|MODULE_NOT_FOUND|SyntaxError|TypeError|ReferenceError|at .*\(node:/;

function snap(dir) {
  const out = [];
  const go = (d) => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n), st = lstatSync(p);
      if (st.isSymbolicLink()) out.push(`${p} -> ${readlinkSync(p)}`);
      else if (st.isDirectory()) { out.push(`${p}/ ${st.mode}`); go(p); }
      else out.push(`${p} ${st.size} ${readFileSync(p, "utf8")}`);
    }
  };
  go(dir);
  return out.join("\n");
}

// A minimal shell-word splitter: whitespace separates words; single quotes group; '\'' joins a quote. No other quoting is expected.
function words(line) {
  const out = [];
  let cur = null, quoted = false;
  for (const ch of line) {
    if (ch === "'") { quoted = !quoted; cur ??= ""; continue; }
    if (!quoted && /\s/.test(ch)) { if (cur !== null) out.push(cur); cur = null; continue; }
    cur = (cur ?? "") + ch;
  }
  if (cur !== null) out.push(cur);
  assert.equal(quoted, false, `unbalanced quote in: ${line}`);
  return out;
}
const lineOf = (stdout, label) => stdout.split("\n").find((l) => l.startsWith(`${label}:`));

test("R80 an existing marked home that is group or world writable (0777, 0775) is refused with words and nothing is written", () => {
  needScript();
  for (const mode of [0o777, 0o775, 0o757]) {
    const s = sandbox();
    const home = join(s.tmp, "shared");
    mkdirSync(home);
    writeFileSync(join(home, MARKER), "");
    chmodSync(home, mode);
    const before = [snap(home), snap(s.tmp)].join("\n--\n");
    const r = solo(s, ["files", "--home", home]);
    assert.doesNotMatch(r.stderr, CRASH, `${mode.toString(8)}: crashed:\n${r.stderr}`);
    assert.notEqual(r.status, 0, `mode ${mode.toString(8)} was accepted`);
    assert.match(r.stderr.replaceAll(home, ""), /writable|permission|mode/i, `mode ${mode.toString(8)}: the refusal does not say why`);
    assert.equal([snap(home), snap(s.tmp)].join("\n--\n"), before, `mode ${mode.toString(8)}: something was written`);
    assert.equal(existsSync(s.calls), false);
  }
});

test("R80 an existing marked home with mode 0700 or 0755 is still accepted", () => {
  needScript();
  for (const mode of [0o700, 0o755]) {
    const s = sandbox();
    const home = join(s.tmp, "mine");
    mkdirSync(home);
    writeFileSync(join(home, MARKER), "");
    chmodSync(home, mode);
    const r = solo(s, ["files", "--home", home]);
    assert.equal(r.status, 0, `mode ${mode.toString(8)} should be accepted:\n${r.stderr}`);
  }
});

test("R80 a new home made by solo.js has mode 0700 (without and with --home)", () => {
  needScript();
  const s = sandbox();
  const r1 = solo(s, ["files"]);
  assert.equal(r1.status, 0, r1.stderr);
  const made = readdirSync(s.tmp).filter((n) => n.startsWith("slate-herdr-solo-"));
  assert.equal(made.length, 1);
  assert.equal(statSync(join(s.tmp, made[0])).mode & 0o777, 0o700, "the mkdtemp home is not 0700");
  const fresh = join(s.tmp, "fresh");
  const r2 = solo(s, ["git", "--home", fresh]);
  assert.equal(r2.status, 0, r2.stderr);
  assert.equal(statSync(fresh).mode & 0o777, 0o700, "the new --home folder is not 0700");
});

test("R80 stdout has a Start: line that quotes the run.sh path, redirects to the home's app.log and ends with &", () => {
  needScript();
  const s = sandbox();
  const r = solo(s, ["files"]);
  assert.equal(r.status, 0, r.stderr);
  const home = join(s.tmp, readdirSync(s.tmp)[0]);
  const line = lineOf(r.stdout, "Start");
  assert.ok(line, `no Start: line:\n${r.stdout}`);
  assert.ok(line.trimEnd().endsWith("&"), "the Start: line does not end with &");
  assert.ok(line.includes(`'${home}/run.sh'`), "the run.sh path is not quoted");
  assert.ok(line.includes(`> '${home}/app.log' 2>&1`), "the output is not redirected to the quoted app.log with 2>&1");
  assert.deepEqual(words(line.slice("Start:".length)), [`${home}/run.sh`, "herdr-app", ">", `${home}/app.log`, "2>&1", "&"]);
});

test("R80 stdout has a Stop: line with the quoted run.sh path and do app.quit", () => {
  needScript();
  const s = sandbox();
  const r = solo(s, ["files"]);
  assert.equal(r.status, 0, r.stderr);
  const home = join(s.tmp, readdirSync(s.tmp)[0]);
  const line = lineOf(r.stdout, "Stop");
  assert.ok(line, `no Stop: line:\n${r.stdout}`);
  assert.ok(line.includes(`'${home}/run.sh'`), "the run.sh path is not quoted");
  assert.deepEqual(words(line.slice("Stop:".length)), [`${home}/run.sh`, "herdr-app", "do", "app.quit"]);
});

test("R80 a home path with a space stays one word in the Start: and Stop: lines (and the Start: line is valid shell)", () => {
  needScript();
  const s = sandbox();
  const home = join(s.tmp, "with space");
  const r = solo(s, ["vault", "--home", home]);
  assert.equal(r.status, 0, r.stderr);
  const start = lineOf(r.stdout, "Start"), stop = lineOf(r.stdout, "Stop");
  assert.ok(start && stop, `Start: or Stop: line is missing:\n${r.stdout}`);
  assert.deepEqual(words(start.slice("Start:".length)), [`${home}/run.sh`, "herdr-app", ">", `${home}/app.log`, "2>&1", "&"]);
  assert.deepEqual(words(stop.slice("Stop:".length)), [`${home}/run.sh`, "herdr-app", "do", "app.quit"]);
  const syntax = spawnSync("bash", ["-n", "-c", start.slice("Start:".length).trim()], { encoding: "utf8" });
  assert.equal(syntax.status, 0, `the Start: line is not valid shell:\n${syntax.stderr}`);
  assert.equal(existsSync(s.calls), false, "solo.js started a herdr program");
});
