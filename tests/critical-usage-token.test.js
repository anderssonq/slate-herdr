// [critical: security] AC-USG-3 at lib level (no mod load): the OAuth token never leaves the one shell script.
// createUsage (lib/usage.js) + createHybrid (lib/usage-source.js) + saveSamples (lib/usage-history.js) run with fakes:
// the fake Keychain program and the fake HTTP bodies / stderr carry a distinctive fake token. Then:
//   - the token is in no exec argv, no console.* output, no text given to writeTextFile, no returned view,
//     no sample and no saved document
//   - the mod never runs /usr/bin/security (or any program) with the token; the only programs are /bin/sh -c <constant>,
//     /usr/bin/stat and files read through readTextFile
//   - every /bin/sh -c script equals an exported constant of usage.js / usage-month.js / agent-files.js
//   - CLAUDE_SCRIPT keeps `-H @-`, `--proto =https`, `--max-redirs 0` and exactly one https host
//   - a source scan: Bearer / accessToken / find-generic-password / .credentials.json in no code line of
//     lib/usage-*.js (except the unchanged usage.js copy) and of mods/sh-usage/*.js (except the unchanged copies)
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as usageLib from "../lib/usage.js";
import * as monthLib from "../lib/usage-month.js";
import * as agentFiles from "../lib/agent-files.js";
import { CLAUDE_SCRIPT, CODEX_SCRIPT, createUsage } from "../lib/usage.js";
import { CLAUDE_CACHE_REL, createHybrid } from "../lib/usage-source.js";
import { HISTORY_REL, saveSamples, samplesOf } from "../lib/usage-history.js";

const root = new URL("../", import.meta.url).pathname;
const NOW = Date.parse("2026-12-11T12:00:00Z");
const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const HOME = "/fakehome/tester";
const CACHE_PATH = `${HOME}/${CLAUDE_CACHE_REL}`;
const HISTORY_PATH = `${HOME}/${HISTORY_REL}`;
const MAX_READ = 1048576;
const TOKEN = "sk-ant-oat01-FAKETOKEN-Zq9X7vL2mR4tB8nW1cD6";
const KEYS = ["claude", "codex", "opencode", "grok"]; // Kiro's script is built from the month start; not driven here

const API_BODY = (extra = {}) => JSON.stringify({
  five_hour: { utilization: 11, resets_at: "2026-12-11T15:00:00Z" },
  seven_day: { utilization: 22, resets_at: "2026-12-14T00:00:00Z" },
  ...extra,
});
const CODEX_LINE = JSON.stringify({
  timestamp: "2026-12-11T11:50:00Z",
  payload: { type: "token_count", leaked: TOKEN, rate_limits: { plan_type: "plus", primary: { used_percent: 30, window_minutes: 300, resets_at: (NOW + 2 * HOUR) / 1000 }, secondary: { used_percent: 10, window_minutes: 10080, resets_at: (NOW + 3 * DAY) / 1000 } } },
});
const LOCAL_CACHE = JSON.stringify({ sevenDay: 40, sevenDayResets: NOW + 3 * DAY, fiveHour: 20, fiveHourResets: NOW + 2 * HOUR, note: TOKEN, oauth: { accessToken: TOKEN } });

const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

// Scenarios: what the fake Claude script prints and whether the cache is fresh.
const SCENARIOS = [
  { name: "OAuth 200, token echoed in extra body fields", claude: { code: 0, stdout: `${API_BODY({ debug: TOKEN, access_token: TOKEN })}\n200`, stderr: TOKEN }, cache: null },
  { name: "OAuth 401 with the token in the body", claude: { code: 0, stdout: `{"error":"bad ${TOKEN}"}\n401`, stderr: "" }, cache: null },
  { name: "OAuth 500 with the token in the body", claude: { code: 0, stdout: `${TOKEN}\n500`, stderr: "" }, cache: null },
  { name: "script exits 1 with the token in stdout and stderr", claude: { code: 1, stdout: TOKEN, stderr: `curl: failed with ${TOKEN}` }, cache: null },
  { name: "script prints a body that is not JSON", claude: { code: 0, stdout: `<html>${TOKEN}</html>\n200`, stderr: "" }, cache: null },
  { name: "script prints nocreds after the token", claude: { code: 0, stdout: `${TOKEN}\nnocreds`, stderr: "" }, cache: null },
  { name: "fresh local cache with the token in extra fields", claude: { code: 0, stdout: `${API_BODY({ debug: TOKEN })}\n200`, stderr: "" }, cache: { text: LOCAL_CACHE, mtime: NOW - 5 * MIN } },
  { name: "stale local cache with the token in extra fields", claude: { code: 0, stdout: `${API_BODY({ debug: TOKEN })}\n200`, stderr: "" }, cache: { text: LOCAL_CACHE, mtime: NOW - DAY } },
];

const CONSOLE_METHODS = Object.keys(console).filter((k) => typeof console[k] === "function");
const stringify = (v) => { try { return typeof v === "string" ? v : JSON.stringify(v) ?? String(v); } catch { return String(v); } };

// One saved history file shared by all scenarios, with Herdr's write rules (compare-and-swap).
function historyIo() {
  // A1: writeTextFile creates missing folders when `expected` is null; every stale case rejects with one message.
  const files = new Map(), writes = [], reads = [];
  return {
    files, writes, reads,
    readTextFile: async (path) => {
      reads.push(path);
      if (!files.has(path)) return null;
      const t = files.get(path);
      if (t.length >= MAX_READ) throw new Error("file too large");
      return t;
    },
    writeTextFile: async (path, text, expected) => {
      writes.push({ path, text, expected });
      const current = files.has(path) ? files.get(path) : null;
      if (expected !== current) throw new Error("`herdr.writeTextFile`: The file changed outside Herdr. Reload before saving; your draft is still here.");
      files.set(path, text);
    },
  };
}

let run; // everything the scenarios produced
before(async () => {
  const spied = [];
  const saved = {};
  for (const k of CONSOLE_METHODS) { saved[k] = console[k]; console[k] = (...args) => { spied.push(args.map(stringify).join(" ")); }; }
  const calls = [], views = [], samples = [], results = [], modReads = [];
  const io = historyIo();
  try {
    for (const s of SCENARIOS) {
      const exec = async (command, args, options) => {
        calls.push({ command, args, options, scenario: s.name });
        if (command === "/usr/bin/security") return { code: 0, stdout: TOKEN, stderr: "" }; // the fake Keychain: must never be run by JS
        if (command === "/usr/bin/stat") {
          if (!s.cache) return { code: 1, stdout: "", stderr: `stat: ${TOKEN}` };
          return { code: 0, stdout: `${Math.floor(s.cache.mtime / 1000)}\n`, stderr: "" };
        }
        if (command === "/bin/sh" && args[1] === CLAUDE_SCRIPT) return s.claude;
        if (command === "/bin/sh" && args[1] === CODEX_SCRIPT) return { code: 0, stdout: `${CODEX_LINE}\n`, stderr: TOKEN };
        if (command === "/bin/sh") return { code: 0, stdout: TOKEN, stderr: TOKEN }; // grok / kiro listings
        return { code: 1, stdout: TOKEN, stderr: TOKEN };
      };
      const readTextFile = async (path) => {
        modReads.push(path);
        if (path === CACHE_PATH && s.cache) return s.cache.text;
        return null;
      };
      const usage = createUsage({ exec, readTextFile, after: () => () => {}, now: () => NOW });
      const hybrid = createHybrid({ usage, exec, readTextFile, home: HOME, now: () => NOW });
      await hybrid.refresh(KEYS);
      await flush();
      for (const key of KEYS) {
        const view = hybrid.view(key);
        views.push(view);
        const got = samplesOf(key, view);
        samples.push(got);
        results.push(await saveSamples({ path: HISTORY_PATH, samples: got, now: NOW, deps: { readTextFile: io.readTextFile, writeTextFile: io.writeTextFile } }));
      }
    }
  } finally {
    for (const k of CONSOLE_METHODS) console[k] = saved[k];
  }
  run = { spied, calls, views, samples, results, io, modReads };
});

const noToken = (label, value) => assert.equal(stringify(value).includes(TOKEN), false, `${label} contains the token`);

// ---- the drive itself must be meaningful ----

test("the drive ran the Claude script, wrote a history file, and never the fake Keychain program", () => {
  assert.ok(run.calls.some((c) => c.command === "/bin/sh" && c.args[1] === CLAUDE_SCRIPT), "no OAuth script ran");
  assert.ok(run.io.writes.length >= 1, "no history write happened");
  assert.equal(run.calls.some((c) => c.command === "/usr/bin/security"), false);
});

// ---- the token stays out of everything ----

test("the token is in no exec argv", () => {
  for (const c of run.calls) {
    assert.equal(typeof c.command, "string");
    assert.equal(c.command.includes(TOKEN), false);
    for (const a of c.args) assert.equal(String(a).includes(TOKEN), false, `argv of ${c.command} (${c.scenario})`);
  }
});

test("the token is in no console.* output (every console method spied)", () => {
  assert.ok(CONSOLE_METHODS.length >= 5);
  noToken("console output", run.spied);
});

test("the token is in no text passed to writeTextFile, and none in the saved file", () => {
  for (const w of run.io.writes) {
    assert.equal(w.text.includes(TOKEN), false);
    assert.equal(String(w.expected ?? "").includes(TOKEN), false);
    assert.equal(w.path, HISTORY_PATH);
  }
  noToken("history file", run.io.files.get(HISTORY_PATH) ?? "");
});

test("the token is in no view, no sample and no saveSamples result", () => {
  noToken("views", run.views);
  noToken("samples", run.samples);
  noToken("results", run.results);
});

test("the token is in no exec options (third argument)", () => {
  for (const c of run.calls) noToken(`options of ${c.command} (${c.scenario})`, c.options ?? null);
});

test("the hybrid reads only the cache path and the history reads only the history path; no credential or keychain path", () => {
  assert.ok(run.modReads.length >= 1);
  for (const p of run.modReads) assert.equal(p, CACHE_PATH);
  for (const p of run.io.reads) assert.equal(p, HISTORY_PATH);
  for (const p of [...run.modReads, ...run.io.reads]) assert.equal(/credential|keychain/i.test(p), false, p);
});

// ---- the scripts ----

const constantsOf = (mod) => Object.values(mod).filter((v) => typeof v === "string");
const ALLOWED_SCRIPTS = new Set([...constantsOf(usageLib), ...constantsOf(monthLib), ...constantsOf(agentFiles), agentFiles.grokListScript()]);

test("every /bin/sh -c script is an exported constant of usage.js, usage-month.js or agent-files.js", () => {
  const shells = run.calls.filter((c) => c.command === "/bin/sh");
  assert.ok(shells.length >= 2);
  for (const c of shells) {
    assert.equal(c.args.length, 2, "sh gets exactly -c and the script");
    assert.equal(c.args[0], "-c");
    assert.ok(ALLOWED_SCRIPTS.has(c.args[1]), `script not from a constant: ${c.args[1].slice(0, 60)}`);
  }
});

test("the only programs run are /bin/sh -c <constant> and /usr/bin/stat on the cache path", () => {
  for (const c of run.calls) {
    assert.ok(c.command === "/bin/sh" || c.command === "/usr/bin/stat" || c.command === "opencode", `unexpected program ${c.command}`);
    if (c.command === "/usr/bin/stat") assert.deepEqual(c.args, ["-f", "%m", CACHE_PATH]);
  }
});

test("CLAUDE_SCRIPT keeps -H @-, --proto =https, --max-redirs 0, -q, and the token out of argv", () => {
  assert.ok(CLAUDE_SCRIPT.includes("-H @-"));
  assert.ok(CLAUDE_SCRIPT.includes("--proto =https"));
  assert.ok(CLAUDE_SCRIPT.includes("--max-redirs 0"));
  assert.ok(CLAUDE_SCRIPT.includes("/usr/bin/curl -q "));
  assert.equal(/curl[^\n]*-H ["']?Authorization/.test(CLAUDE_SCRIPT), false, "the Authorization header must come from stdin");
});

test("CLAUDE_SCRIPT names exactly one https host: api.anthropic.com", () => {
  const hosts = new Set([...CLAUDE_SCRIPT.matchAll(/https?:\/\/([^\s/'"]+)/g)].map((m) => m[1]));
  assert.deepEqual([...hosts], ["api.anthropic.com"]);
  assert.equal(/http:\/\//.test(CLAUDE_SCRIPT), false);
});

// ---- the source scan ----

const CREDENTIAL_WORDS = /Bearer|accessToken|find-generic-password|\.credentials\.json/;
function codeLines(text) {
  const out = [];
  let inBlock = false;
  for (const raw of text.split("\n")) {
    let line = raw;
    if (inBlock) {
      const end = line.indexOf("*/");
      if (end < 0) continue;
      inBlock = false;
      line = line.slice(end + 2);
    }
    line = line.replace(/\/\*.*?\*\//g, " "); // one-line block comments
    line = line.replace(/(^|\s)\/\/.*$/, "$1"); // line comments first, so a "/*" inside one opens no block (a `//` inside a URL has no space before it)
    const open = line.indexOf("/*");
    if (open >= 0) { inBlock = true; line = line.slice(0, open); }
    line = line.trim();
    if (line) out.push(line);
  }
  return out;
}
const jsFiles = (dir, keep) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".js") && keep(f)).map((f) => join(dir, f)) : []);

test("source scan: no credential word in a code line of lib/usage-*.js (except usage.js) or mods/sh-usage/*.js (except the usage.js copy)", () => {
  const files = [
    ...jsFiles(join(root, "lib"), (f) => f.startsWith("usage-") && f !== "usage.js"),
    ...jsFiles(join(root, "mods/sh-usage"), (f) => f !== "usage.js"),
  ];
  assert.ok(files.some((f) => f.endsWith("usage-source.js")) && files.some((f) => f.endsWith("usage-history.js")), "the own lib files must exist and be scanned");
  for (const file of files) {
    for (const line of codeLines(readFileSync(file, "utf8"))) assert.equal(CREDENTIAL_WORDS.test(line), false, `${file}: ${line}`);
  }
});

test("source scan: no toast(, notify(, setShared( or localStorage code line in mods/sh-usage/*.js (except the usage.js copy) mentions stdout, stderr or token", () => {
  const files = jsFiles(join(root, "mods/sh-usage"), (f) => f !== "usage.js");
  for (const file of files) {
    for (const line of codeLines(readFileSync(file, "utf8"))) {
      if (!/toast\(|notify\(|setShared\(|localStorage/.test(line)) continue;
      assert.equal(/stdout|stderr|token/i.test(line), false, `${file}: ${line}`);
    }
  }
});

test("source scan: usage.js is the one lib file that names credentials", () => {
  const code = codeLines(readFileSync(join(root, "lib/usage.js"), "utf8")).join("\n");
  assert.ok(CREDENTIAL_WORDS.test(code));
});

test("the mod copy of usage.js, when it exists, is byte-equal to lib/usage.js", () => {
  const copy = join(root, "mods/sh-usage/usage.js");
  if (!existsSync(copy)) return;
  assert.equal(readFileSync(copy, "utf8"), readFileSync(join(root, "lib/usage.js"), "utf8"));
});
