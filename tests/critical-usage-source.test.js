// [critical: data] AC-USG-2: the Claude source follows the choice table of plan 2.4 (lib/usage-source.js, createHybrid).
//   - cache parses and is fresh (age 0 to 29 min 59 s): local, the OAuth script (CLAUDE_SCRIPT) is never run
//   - cache older than 30 min, mtime in the future / unreadable / stat failing, cache missing / invalid /
//     sevenDay not a number, readTextFile rejecting: the OAuth script runs exactly once
//   - the stat command takes the path as an argv item, never as shell text
//   - view("claude") says source local or api; other keys pass through; refresh never rejects
// The real createUsage (lib/usage.js) runs with a fake exec, a fake readTextFile and a fake `after`; a fake usage
// object is used only where the exact hover keys are asserted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CLAUDE_SCRIPT, CODEX_SCRIPT, createUsage } from "../lib/usage.js";
import { CLAUDE_CACHE_REL, LOCAL_FRESH_MS, createHybrid, isFresh, mtimeCommand, parseMtime } from "../lib/usage-source.js";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const HOME = "/fakehome/tester";
const CACHE_PATH = `${HOME}/${CLAUDE_CACHE_REL}`;
const MAX_READ = 1048576; // Herdr refuses files of 1 MiB or more

const FIVE_RESET = NOW + 2 * HOUR, SEVEN_RESET = NOW + 3 * DAY;
const cacheText = (extra = {}) => JSON.stringify({ sevenDay: 40, sevenDayResets: SEVEN_RESET, fiveHour: 20, fiveHourResets: FIVE_RESET, ...extra });
const LOCAL_WINDOWS = [
  { label: "5 h", percent: 20, resetsAt: FIVE_RESET },
  { label: "7 d", percent: 40, resetsAt: SEVEN_RESET },
];
const API_FIVE = "2026-12-11T15:00:00Z", API_SEVEN = "2026-12-14T00:00:00Z";
const API_BODY = JSON.stringify({ five_hour: { utilization: 11, resets_at: API_FIVE }, seven_day: { utilization: 22, resets_at: API_SEVEN } });
const API_WINDOWS = [
  { label: "5 h", percent: 11, resetsAt: Date.parse(API_FIVE) },
  { label: "7 d", percent: 22, resetsAt: Date.parse(API_SEVEN) },
];

const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };

// A rig: files (Map path -> text), what stat answers, and the recorded calls.
//   stat: a number (mtime in ms, whole seconds) | { stdout } | "fail" (code 1) | "reject"
//   read: "ok" | "reject" | "throw" (a synchronous throw)
function rig({ text = cacheText(), mtime = NOW, stat, read = "ok", realUsage = true } = {}) {
  const clock = { t: NOW };
  const files = new Map();
  if (text !== null) files.set(CACHE_PATH, text);
  const calls = [], reads = [];
  const statMode = stat ?? mtime;
  const exec = async (command, args) => {
    calls.push({ command, args });
    if (command === "/usr/bin/stat") {
      if (statMode === "reject") throw new Error("spawn failed");
      if (statMode === "fail") return { code: 1, stdout: "", stderr: "stat: No such file" };
      if (typeof statMode === "object") return { code: 0, stdout: statMode.stdout, stderr: "" };
      return { code: 0, stdout: `${Math.floor(statMode / 1000)}\n`, stderr: "" };
    }
    if (command === "/bin/sh" && args[1] === CLAUDE_SCRIPT) return { code: 0, stdout: `${API_BODY}\n200`, stderr: "" };
    if (command === "/bin/sh" && args[1] === CODEX_SCRIPT) return { code: 0, stdout: "", stderr: "" };
    return { code: 1, stdout: "", stderr: "unexpected" };
  };
  // Herdr: null for a missing file, a rejection for a file of 1 MiB or more.
  const readTextFile = (path) => {
    reads.push(path);
    if (read === "throw") throw new Error("sync boom");
    if (read === "reject") return Promise.reject(new Error("read failed"));
    if (!files.has(path)) return Promise.resolve(null);
    const t = files.get(path);
    if (t.length >= MAX_READ) return Promise.reject(new Error("file too large"));
    return Promise.resolve(t);
  };
  const now = () => clock.t;
  const usage = createUsage({ exec, readTextFile, after: () => () => {}, now });
  const hybrid = createHybrid({ usage, exec, readTextFile, home: HOME, now });
  return { hybrid, usage, calls, reads, clock, files };
}
const scriptRuns = (r, script = CLAUDE_SCRIPT) => r.calls.filter((c) => c.command === "/bin/sh" && c.args[0] === "-c" && c.args[1] === script).length;
const statCalls = (r) => r.calls.filter((c) => c.command === "/usr/bin/stat");

async function refreshed(options) {
  const r = rig(options);
  await r.hybrid.refresh(["claude"]);
  await flush();
  return r;
}

function assertLocal(r, atMs) {
  assert.equal(scriptRuns(r), 0, "CLAUDE_SCRIPT must not run");
  assert.deepEqual(r.hybrid.view("claude"), { state: "ok", data: { kind: "limits", windows: LOCAL_WINDOWS, plan: null, at: null }, at: atMs, source: "local" });
}
function assertApi(r) {
  assert.equal(scriptRuns(r), 1, "CLAUDE_SCRIPT must run exactly once");
  const { state, data, at, source } = r.hybrid.view("claude"); // the createUsage view also carries `id`, which passes through
  assert.deepEqual({ state, data, at, source }, { state: "ok", data: { kind: "limits", windows: API_WINDOWS, plan: null, at: null }, at: NOW, source: "api" });
}

// ---- the small helpers of 2.4 ----

test("constants: the cache path is under the home and the freshness limit is 30 minutes", () => {
  assert.equal(CLAUDE_CACHE_REL, ".claude/statusline/.usage-cache.json");
  assert.equal(LOCAL_FRESH_MS, 30 * MIN);
});

test("mtimeCommand: the path is one argv item, never shell text", () => {
  const evil = "/fakehome/te ster/$(rm -rf x); `id`/.claude/statusline/.usage-cache.json";
  assert.deepEqual(mtimeCommand(evil), ["/usr/bin/stat", ["-f", "%m", evil]]);
  assert.deepEqual(mtimeCommand(CACHE_PATH), ["/usr/bin/stat", ["-f", "%m", CACHE_PATH]]);
});

test("parseMtime: epoch seconds to ms; anything else is null", () => {
  assert.equal(parseMtime("1796990400\n"), 1796990400000);
  assert.equal(parseMtime("  1796990400  "), 1796990400000);
  for (const bad of ["", "\n", "abc", "12 34", "-5", "NaN", "Infinity", null, undefined]) assert.equal(parseMtime(bad), null, String(bad));
});

test("isFresh: 0 <= now - at < 30 min", () => {
  assert.equal(isFresh(NOW, NOW), true);
  assert.equal(isFresh(NOW - (30 * MIN - 1), NOW), true);
  assert.equal(isFresh(NOW - 30 * MIN, NOW), false);
  assert.equal(isFresh(NOW - 31 * MIN, NOW), false);
  assert.equal(isFresh(NOW + 1, NOW), false); // the future
  assert.equal(isFresh(null, NOW), false);
  assert.equal(isFresh(Number.NaN, NOW), false);
});

// ---- choice table: fresh, local ----

test("fresh cache (age 0): local, no CLAUDE_SCRIPT, one stat on the exact path argv", async () => {
  const r = await refreshed({ mtime: NOW });
  assertLocal(r, NOW);
  const stats = statCalls(r);
  assert.equal(stats.length, 1);
  assert.deepEqual(stats[0], { command: "/usr/bin/stat", args: ["-f", "%m", CACHE_PATH] });
  assert.ok(r.reads.includes(CACHE_PATH));
  assert.equal(r.calls.filter((c) => c.command === "/bin/sh").length, 0, "no shell at all");
});

test("fresh cache (age 29 min 59 s): local, no CLAUDE_SCRIPT", async () => {
  const mtime = NOW - (29 * MIN + 59 * 1000);
  assertLocal(await refreshed({ mtime }), mtime);
});

test("fresh cache: the percentages come from the cache (5 h and 7 d, in that order)", async () => {
  const r = await refreshed({ mtime: NOW - 5 * MIN });
  assert.deepEqual(r.hybrid.view("claude").data.windows.map((w) => w.label), ["5 h", "7 d"]);
});

test("fresh cache without fiveHour: only the 7 d window, still local", async () => {
  const text = JSON.stringify({ sevenDay: 40, sevenDayResets: SEVEN_RESET });
  const r = await refreshed({ text, mtime: NOW });
  assert.equal(scriptRuns(r), 0);
  const view = r.hybrid.view("claude");
  assert.equal(view.source, "local");
  assert.deepEqual(view.data.windows, [{ label: "7 d", percent: 40, resetsAt: SEVEN_RESET }]);
});

// ---- choice table: too old, future, unreadable ----

test("cache of exactly 30 min: OAuth, CLAUDE_SCRIPT once", async () => {
  assertApi(await refreshed({ mtime: NOW - 30 * MIN }));
});

test("cache older than 30 min (31 min, 2 days): OAuth, CLAUDE_SCRIPT once", async () => {
  assertApi(await refreshed({ mtime: NOW - 31 * MIN }));
  assertApi(await refreshed({ mtime: NOW - 2 * DAY }));
});

test("mtime in the future: OAuth", async () => {
  assertApi(await refreshed({ mtime: NOW + 10 * MIN }));
});

test("unreadable stat output: OAuth", async () => {
  for (const stdout of ["", "garbage\n", "12 34\n", "-1\n"]) assertApi(await refreshed({ stat: { stdout } }));
});

test("stat exits non-zero: OAuth", async () => {
  assertApi(await refreshed({ stat: "fail" }));
});

test("stat rejects: OAuth, and refresh does not reject", async () => {
  assertApi(await refreshed({ stat: "reject" }));
});

// ---- choice table: the cache file ----

test("cache file missing (readTextFile gives null): OAuth", async () => {
  assertApi(await refreshed({ text: null }));
});

test("cache is invalid JSON: OAuth", async () => {
  assertApi(await refreshed({ text: "{not json" }));
  assertApi(await refreshed({ text: "" }));
});

test("sevenDay is not a number: OAuth", async () => {
  assertApi(await refreshed({ text: JSON.stringify({ sevenDay: "40", sevenDayResets: SEVEN_RESET }) }));
  assertApi(await refreshed({ text: JSON.stringify({ fiveHour: 20, fiveHourResets: FIVE_RESET }) }));
  assertApi(await refreshed({ text: JSON.stringify({ sevenDay: null, sevenDayResets: SEVEN_RESET }) }));
});

test("readTextFile rejects (also: refuses a file of 1 MiB or more): OAuth", async () => {
  assertApi(await refreshed({ read: "reject" }));
  assertApi(await refreshed({ text: cacheText({ pad: "x".repeat(MAX_READ) }) }));
});

test("readTextFile throws synchronously: OAuth, and refresh does not reject", async () => {
  assertApi(await refreshed({ read: "throw" }));
});

// ---- the choice is made again on every refresh ----

test("a fresh cache that turns stale at the next refresh: the second refresh asks OAuth", async () => {
  const r = rig({ mtime: NOW });
  await r.hybrid.refresh(["claude"]);
  await flush();
  assert.equal(scriptRuns(r), 0);
  r.clock.t = NOW + 31 * MIN; // the file has not been written since
  await r.hybrid.refresh(["claude"]);
  await flush();
  assert.equal(scriptRuns(r), 1);
  assert.equal(r.hybrid.view("claude").source, "api");
});

test("a cache that disappears at the next refresh: the second refresh asks OAuth, no stale local view", async () => {
  const r = rig({ mtime: NOW });
  await r.hybrid.refresh(["claude"]);
  await flush();
  r.files.delete(CACHE_PATH);
  await r.hybrid.refresh(["claude"]);
  await flush();
  assert.equal(scriptRuns(r), 1);
  assert.equal(r.hybrid.view("claude").source, "api");
});

// ---- view() ----

test("view(claude): a local reading that is older than 30 min at view time is not shown as local", async () => {
  const r = await refreshed({ mtime: NOW });
  assert.equal(r.hybrid.view("claude").source, "local");
  r.clock.t = NOW + 30 * MIN; // age is exactly 30 min now
  const view = r.hybrid.view("claude");
  assert.equal(view.source, "api");
  assert.deepEqual(view, { state: "loading", source: "api" }); // OAuth was never asked: the usage view is "loading"
});

test("view(claude) before any refresh: loading from the api side", () => {
  const r = rig();
  assert.deepEqual(r.hybrid.view("claude"), { state: "loading", source: "api" });
});

test("view(claude) on an OAuth error keeps the error and says api", async () => {
  const exec = async (command) => (command === "/usr/bin/stat" ? { code: 1, stdout: "", stderr: "" } : { code: 0, stdout: "\nnocreds", stderr: "" });
  const readTextFile = async () => null;
  const usage = createUsage({ exec, readTextFile, after: () => () => {}, now: () => NOW });
  const hybrid = createHybrid({ usage, exec, readTextFile, home: HOME, now: () => NOW });
  await hybrid.refresh(["claude"]);
  await flush();
  const view = hybrid.view("claude");
  assert.equal(view.state, "error");
  assert.equal(view.error, "signedOut");
  assert.equal(view.source, "api");
});

// ---- other keys ----

test("other keys pass through unchanged and refresh runs no stat for them", async () => {
  const r = rig();
  await r.hybrid.refresh(["codex"]);
  await flush();
  assert.equal(statCalls(r).length, 0);
  assert.equal(r.reads.length, 0);
  assert.equal(scriptRuns(r, CODEX_SCRIPT), 1);
  assert.equal(scriptRuns(r), 0);
  assert.deepEqual(r.hybrid.view("codex"), r.usage.view("codex"));
  assert.equal(Object.hasOwn(r.hybrid.view("codex"), "source"), false);
});

test("claude and codex together with a fresh cache: Codex runs once, Claude never", async () => {
  const r = rig({ mtime: NOW });
  await r.hybrid.refresh(["claude", "codex"]);
  await flush();
  assert.equal(scriptRuns(r, CODEX_SCRIPT), 1);
  assert.equal(scriptRuns(r), 0);
  assert.equal(r.hybrid.view("claude").source, "local");
});

test("claude and codex together with a stale cache: each runs once", async () => {
  const r = rig({ mtime: NOW - DAY });
  await r.hybrid.refresh(["claude", "codex"]);
  await flush();
  assert.equal(scriptRuns(r, CODEX_SCRIPT), 1);
  assert.equal(scriptRuns(r), 1);
});

// ---- exact hover keys, with a fake usage object ----

function fakeUsage() {
  const hovered = [];
  return {
    hovered,
    hover(keys) { hovered.push([...keys]); },
    view: (key) => ({ state: "ok", marker: key }),
  };
}
const fakeRig = ({ text = cacheText(), mtime = NOW } = {}) => {
  const usage = fakeUsage();
  const exec = async (command) => (command === "/usr/bin/stat" ? { code: 0, stdout: `${Math.floor(mtime / 1000)}\n`, stderr: "" } : { code: 1, stdout: "", stderr: "" });
  const readTextFile = async () => text;
  return { usage, hybrid: createHybrid({ usage, exec, readTextFile, home: HOME, now: () => NOW }) };
};

test("fresh cache: usage.hover gets the keys without claude", async () => {
  const f = fakeRig();
  await f.hybrid.refresh(["claude", "codex", "opencode"]);
  assert.deepEqual(f.usage.hovered.flat(), ["codex", "opencode"]);
});

test("stale cache: usage.hover gets all the keys, claude included, in order", async () => {
  const f = fakeRig({ mtime: NOW - DAY });
  await f.hybrid.refresh(["claude", "codex"]);
  assert.deepEqual(f.usage.hovered, [["claude", "codex"]]);
});

test("keys without claude: usage.hover gets exactly those keys", async () => {
  const f = fakeRig();
  await f.hybrid.refresh(["codex", "kiro"]);
  assert.deepEqual(f.usage.hovered, [["codex", "kiro"]]);
});

test("view: other keys return what usage.view returns; claude on the api side adds source api", async () => {
  const f = fakeRig({ mtime: NOW - DAY });
  await f.hybrid.refresh(["claude"]);
  assert.deepEqual(f.hybrid.view("codex"), { state: "ok", marker: "codex" });
  assert.deepEqual(f.hybrid.view("grok"), { state: "ok", marker: "grok" });
  assert.deepEqual(f.hybrid.view("claude"), { state: "ok", marker: "claude", source: "api" });
});

test("view(claude) with a fresh local reading never asks usage.view", async () => {
  const f = fakeRig();
  await f.hybrid.refresh(["claude"]);
  const view = f.hybrid.view("claude");
  assert.equal(view.source, "local");
  assert.equal(Object.hasOwn(view, "marker"), false);
});

// ---- refresh never rejects ----

test("refresh never rejects: usage.hover throws, exec rejects, readTextFile throws", async () => {
  const boom = () => { throw new Error("boom"); };
  const cases = [
    { usage: { hover: boom, view: () => ({ state: "loading" }) }, exec: async () => ({ code: 0, stdout: "1796990400\n", stderr: "" }), readTextFile: async () => cacheText() },
    { usage: fakeUsage(), exec: async () => { throw new Error("exec"); }, readTextFile: async () => cacheText() },
    { usage: fakeUsage(), exec: async () => Promise.reject(new Error("exec")), readTextFile: () => { throw new Error("sync"); } },
    { usage: fakeUsage(), exec: async () => ({ code: 0, stdout: "x", stderr: "" }), readTextFile: () => Promise.reject(new Error("read")) },
    { usage: fakeUsage(), exec: async () => undefined, readTextFile: async () => undefined },
    { usage: fakeUsage(), exec: async () => ({}), readTextFile: async () => 42 },
  ];
  for (const c of cases) {
    const hybrid = createHybrid({ ...c, home: HOME, now: () => NOW });
    await assert.doesNotReject(hybrid.refresh(["claude", "codex"]));
    await assert.doesNotReject(hybrid.refresh([]));
  }
});

test("view never throws for a claude reading before or after a failed refresh", async () => {
  const hybrid = createHybrid({
    usage: { hover() { throw new Error("boom"); }, view: () => ({ state: "loading" }) },
    exec: async () => { throw new Error("exec"); }, readTextFile: async () => { throw new Error("read"); }, home: HOME, now: () => NOW,
  });
  await hybrid.refresh(["claude"]);
  assert.deepEqual(hybrid.view("claude"), { state: "loading", source: "api" });
});
