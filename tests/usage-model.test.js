// Usage view model (plan 2.7): pillModel, cardModel, dialogModel. Pure, so Node runs them with fakes.
// Time zone UTC, fixed clock (Thu 2026-12-10 08:00Z, the V1 vector of the pace plan: elapsed 48 usable
// hours, a reading of 42% projects to 98%, 60% runs dry Sat 2026-12-12 00:00Z).
// The model takes no theme (colors are the views' job), so there is nothing to fake there.
// Written from the plan before mods/sh-usage/usage-model.js exists.
process.env.TZ = "UTC";

import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_FAILED, EMPTY_NONE } from "../lib/usage.js";

const { pillModel, cardModel, dialogModel } = await import("../mods/sh-usage/usage-model.js");

const at = (iso) => Date.parse(iso);
const HOUR = 3600000;
const WEEK = 7 * 24 * HOUR;
const NOW = at("2026-12-10T08:00:00Z");
const WEEK_END = at("2026-12-14T00:00:00Z");
const WEEK_START = WEEK_END - WEEK;

// ---- fixtures ----
const provider = (key, name, extra = {}) => ({ key, name, installed: true, icon: `${key}.svg`, tint: `tint-${key}`, ...extra });
const CLAUDE = provider("claude", "Claude");
const CODEX = provider("codex", "Codex");
const OPENCODE = provider("opencode", "opencode");
const KIRO = provider("kiro", "Kiro");
const GROK = provider("grok", "Grok");

const ok = (data, when = NOW - 5 * 60000) => ({ state: "ok", data, at: when });
const limits = (windows, plan = null) => ({ kind: "limits", windows, plan, at: null });
const claudeEntry = (weekPct = 42, fivePct = 30) => ok(limits([
  { label: "5 h", percent: fivePct, resetsAt: NOW + 2 * HOUR },
  { label: "7 d", percent: weekPct, resetsAt: WEEK_END },
]));
const codexEntry = () => ok(limits([
  { label: "5 h", percent: 80, resetsAt: NOW - HOUR }, // reset already passed
  { label: "7 d", percent: 20, resetsAt: WEEK_END },
], "plus"), NOW - 2 * HOUR);
const opencodeEntry = () => ok({ kind: "stats", cost: "$1.23", input: "10K", output: "2K" });
const kiroEntry = () => ok({ kind: "month", month: "2026-12", credits: 12.5, costUsd: null, tokens: null, skipped: 0 });
const grokEntry = () => ok({ kind: "month", month: "2026-12", credits: null, costUsd: 3.5, tokens: null, skipped: 0 });

const viewOf = (map) => (key) => map[key] ?? { state: "loading" };
const EMPTY_DOC = { v: 1, series: {} };
const docWith = (points, resetsAt = WEEK_END) => ({ v: 1, series: { "claude|7 d": { resetsAt, windowMs: WEEK, points } } });
const HISTORY = docWith([
  [at("2026-12-07T12:00:00Z"), 5],
  [at("2026-12-08T12:00:00Z"), 15],
  [at("2026-12-09T12:00:00Z"), 30],
]);

const xOf = (t) => (100 * (t - WEEK_START)) / WEEK;
const near = (actual, expected, eps = 0.05, msg = "") => assert.ok(Math.abs(actual - expected) <= eps, `${msg} expected ~${expected}, got ${actual}`);
const inRange = (n) => Number.isFinite(n) && n >= 0 && n <= 100;

const dialog = (over = {}) => dialogModel({
  providers: [CLAUDE], agentsKnown: true, failed: false, view: viewOf({ claude: claudeEntry() }), doc: HISTORY, now: NOW, ...over,
});
const pill = (over = {}) => pillModel({ providers: [CLAUDE], view: viewOf({ claude: claudeEntry() }), now: NOW, ...over });
const card = (over = {}) => cardModel({
  providers: [CLAUDE], agentsKnown: true, failed: false, view: viewOf({ claude: claudeEntry() }), now: NOW, focusedKey: "claude", ...over,
});

// ---------------- pillModel ----------------

test("pill: no provider shows the word Usage and no mark", () => {
  const m = pill({ providers: [], view: viewOf({}) });
  assert.equal(m.text, "Usage");
  assert.equal(m.mark, null);
  assert.equal(typeof m.tip, "string");
});

test("pill: loading shows the dash and no mark", () => {
  const m = pill({ view: viewOf({}) });
  assert.equal(m.text, "–");
  assert.equal(m.mark, null);
});

test("pill: a failed reading shows the dash and no mark", () => {
  const m = pill({ view: viewOf({ claude: { state: "error", error: "signedOut" } }) });
  assert.equal(m.text, "–");
  assert.equal(m.mark, null);
});

test("pill: the focused agent's 5 h reading, with the window label", () => {
  const m = pill();
  assert.equal(m.text, "30%");
  assert.equal(m.label, "5 h");
  assert.equal(typeof m.tip, "string");
});

test("pill: the mark is 'tight' when the week is tight even though the 5 h window is fine", () => {
  assert.equal(pill().mark, "tight"); // 7 d at 42% projects to 98%
});

test("pill: the mark is 'ok' when every window is on a good pace", () => {
  const m = pill({ view: viewOf({ claude: claudeEntry(20, 30) }) }); // 20% projects to ~47%
  assert.equal(m.text, "30%");
  assert.equal(m.mark, "ok");
});

test("pill: the primary provider is the first one given (the caller puts the focused agent first)", () => {
  const codex = ok(limits([{ label: "5 h", percent: 12, resetsAt: NOW + HOUR }, { label: "7 d", percent: 10, resetsAt: WEEK_END }], "plus"));
  const m = pill({ providers: [CODEX, CLAUDE], view: viewOf({ codex, claude: claudeEntry() }) });
  assert.equal(m.text, "12%");
  const other = pill({ providers: [CLAUDE, CODEX], view: viewOf({ codex, claude: claudeEntry() }) });
  assert.equal(other.text, "30%");
});

test("pill: an expired Codex 5 h window reads 0%", () => {
  const m = pill({ providers: [CODEX], view: viewOf({ codex: codexEntry() }) });
  assert.equal(m.text, "0%");
});

test("pill: a month provider shows its month text and no mark", () => {
  const m = pill({ providers: [KIRO], view: viewOf({ kiro: kiroEntry() }) });
  assert.equal(m.text, "12.50 cr");
  assert.equal(m.mark, null);
});

test("pill: a stats provider shows its cost and no mark", () => {
  const m = pill({ providers: [OPENCODE], view: viewOf({ opencode: opencodeEntry() }) });
  assert.equal(m.text, "$1.23");
  assert.equal(m.mark, null);
});

test("pill: current opencode stats omit the token total and show only the 5 h delta", () => {
  const current = ok({ kind: "stats", cost: "101M tokens · Δ 5h 20%", label: "7 d · 4 sessions · 27 prompts", fiveHour: { tokens: 19642765, percent: 20 } });
  const m = pill({ providers: [OPENCODE], view: viewOf({ opencode: current }) });
  assert.equal(m.text, "Δ 5h 20%");
});

// ---------------- cardModel ----------------

test("card: loading the agent list gives a note, not sections", () => {
  const m = card({ agentsKnown: false });
  assert.equal(typeof m.note, "string");
  assert.ok(m.note.length > 0);
  assert.equal(m.sections, undefined);
});

test("card: a failed agent list gives the failure note", () => {
  const m = card({ agentsKnown: false, failed: true });
  assert.equal(m.note, EMPTY_FAILED);
  assert.equal(m.sections, undefined);
});

test("card: no installed provider gives the empty note", () => {
  const m = card({ providers: [], view: viewOf({}) });
  assert.equal(m.note, EMPTY_NONE);
  assert.equal(m.sections, undefined);
});

test("card: one section per provider, in the order given, the focused one flagged", () => {
  const m = card({
    providers: [CLAUDE, CODEX, OPENCODE],
    view: viewOf({ claude: claudeEntry(), codex: codexEntry(), opencode: opencodeEntry() }),
    focusedKey: "codex",
  });
  assert.deepEqual(m.sections.map((s) => s.key), ["claude", "codex", "opencode"]);
  assert.deepEqual(m.sections.map((s) => s.focused), [false, true, false]);
  const claude = m.sections[0];
  assert.equal(claude.name, "Claude");
  assert.equal(claude.icon, "claude.svg");
  assert.equal(claude.tint, "tint-claude");
  assert.equal(m.sections[1].plan, "plus");
});

test("card: a limits section has one line per window and a forecast line for the worst one", () => {
  const claude = card().sections[0];
  assert.equal(claude.lines.length, 2);
  assert.equal(claude.forecast, "tight: heading for 98%");
});

test("card: a run-out week forecasts the dry moment", () => {
  const claude = card({ view: viewOf({ claude: claudeEntry(60) }) }).sections[0];
  assert.equal(claude.forecast, "dry Sat ~00:00");
});

test("card: the expired Codex window shows 0% in its lines", () => {
  const codex = card({ providers: [CODEX], view: viewOf({ codex: codexEntry() }), focusedKey: "codex" }).sections[0];
  const five = codex.lines.find((l) => l.label === "5 h");
  const week = codex.lines.find((l) => l.label === "7 d");
  assert.equal(five.percentText, "0%");
  assert.equal(five.percent, 0);
  assert.equal(week.percentText, "20%");
  assert.equal(week.percent, 20);
  assert.equal(typeof week.resetText, "string");
});

test("card: month and stats sections have no forecast", () => {
  const m = card({
    providers: [OPENCODE, KIRO], view: viewOf({ opencode: opencodeEntry(), kiro: kiroEntry() }), focusedKey: "opencode",
  });
  assert.equal(m.sections[0].forecast, null);
  assert.equal(m.sections[1].forecast, null);
});

// ---------------- dialogModel: states ----------------

test("dialog: loading while the agent list is not known", () => {
  const m = dialog({ agentsKnown: false });
  assert.equal(m.state, "loading");
  assert.equal(typeof m.message, "string");
  assert.ok(m.message.length > 0);
});

test("dialog: failed when the agent list cannot be read", () => {
  const m = dialog({ agentsKnown: false, failed: true });
  assert.equal(m.state, "failed");
  assert.equal(m.message, EMPTY_FAILED);
});

test("dialog: empty when no supported agent is installed", () => {
  const m = dialog({ providers: [], view: viewOf({}) });
  assert.equal(m.state, "empty");
  assert.equal(m.message, EMPTY_NONE);
  assert.deepEqual(m.agents, []);
  assert.deepEqual(m.others, []);
});

test("dialog: ready with the update age", () => {
  const m = dialog();
  assert.equal(m.state, "ready");
  assert.equal(typeof m.updatedAt, "string");
  assert.equal(m.updatedAt, "updated 5 m ago");
});

test("dialog: a failed provider keeps its row with the error text", () => {
  const m = dialog({ view: viewOf({ claude: { state: "error", error: "signedOut" } }) });
  assert.equal(m.state, "ready");
  const row = m.agents[0];
  assert.equal(row.key, "claude");
  assert.equal(row.state, "error");
  assert.equal(row.message, "Not signed in to Claude Code.");
  assert.deepEqual(row.rulers, []);
  assert.equal(row.chart, null);
  assert.equal(row.note, null);
});

test("dialog: a provider still loading keeps its row", () => {
  const row = dialog({ view: viewOf({}) }).agents[0];
  assert.equal(row.key, "claude");
  assert.equal(row.state, "loading");
  assert.equal(typeof row.message, "string");
  assert.deepEqual(row.rulers, []);
  assert.equal(row.chart, null);
});

// ---------------- dialogModel: limits ----------------

test("dialog: Claude limits give an agent row with a ruler per window", () => {
  const row = dialog().agents[0];
  assert.equal(row.key, "claude");
  assert.equal(row.name, "Claude");
  assert.equal(row.icon, "claude.svg");
  assert.equal(row.tint, "tint-claude");
  assert.equal(row.state, "ok");
  assert.deepEqual(row.rulers.map((r) => r.label), ["5 h", "7 d"]);
  assert.equal(row.level, "tight");
});

test("dialog: the week ruler of a tight reading (V1)", () => {
  const week = dialog().agents[0].rulers[1];
  assert.equal(week.pct, 42);
  assert.equal(week.pctText, "42%");
  near(week.even, 42.857, 0.01, "even");
  near(week.hatchTo, 98, 0.01, "hatchTo");
  assert.equal(week.level, "tight");
  assert.equal(week.paceText, "on pace"); // diff is about -1
  assert.equal(week.resetText, "resets Mon 00:00");
});

test("dialog: the 5 h ruler follows the clock (V4: even 60, projected 50, 30 under)", () => {
  const five = dialog().agents[0].rulers[0];
  assert.equal(five.pct, 30);
  assert.equal(five.pctText, "30%");
  near(five.even, 60, 0.01, "even");
  near(five.hatchTo, 50, 0.01, "hatchTo");
  assert.equal(five.level, "ok");
  assert.equal(five.paceText, "30 under pace");
  assert.equal(five.resetText, "resets today 10:00");
});

test("dialog: the tight note names the projection and the daily budget", () => {
  const note = dialog().agents[0].note;
  assert.equal(note.one, "Claude is heading for 98%.");
  assert.equal(note.two, "Using 14% a day. 14% would last.");
});

test("dialog: a run-out reading (V2) is 'over', hatches to 100 and names the dry moment", () => {
  const row = dialog({ view: viewOf({ claude: claudeEntry(60) }) }).agents[0];
  const week = row.rulers[1];
  assert.equal(week.level, "over");
  assert.equal(week.hatchTo, 100);
  assert.equal(row.level, "over");
  assert.equal(row.note.one, "Claude runs dry Sat ~00:00.");
  assert.ok(row.note.two.includes("before reset"), row.note.two);
});

test("dialog: a spent week (100%) is 'out'", () => {
  const week = dialog({ view: viewOf({ claude: claudeEntry(100) }) }).agents[0].rulers[1];
  assert.equal(week.pct, 100);
  assert.equal(week.pctText, "100%");
  assert.equal(week.level, "out");
});

test("dialog: a Codex window already reset reads 0% and waits for a reading", () => {
  const row = dialog({ providers: [CODEX], view: viewOf({ codex: codexEntry() }) }).agents[0];
  assert.equal(row.plan, "plus");
  const five = row.rulers[0];
  assert.equal(five.label, "5 h");
  assert.equal(five.pct, 0);
  assert.equal(five.pctText, "0%");
  assert.equal(five.paceText, "Awaiting reading");
  const week = row.rulers[1];
  assert.equal(week.pctText, "20%");
  assert.match(row.note.one, /^Codex is heading for \d+%\.$/);
});

test("dialog: every ruler number is finite and within 0-100 (or null for even and hatchTo)", () => {
  const rows = [
    ...dialog().agents, ...dialog({ view: viewOf({ claude: claudeEntry(60) }) }).agents,
    ...dialog({ view: viewOf({ claude: claudeEntry(100) }) }).agents,
    ...dialog({ providers: [CODEX], view: viewOf({ codex: codexEntry() }) }).agents,
  ];
  for (const row of rows) {
    for (const r of row.rulers) {
      assert.ok(inRange(r.pct), `pct ${r.pct}`);
      for (const key of ["even", "hatchTo"]) assert.ok(r[key] === null || inRange(r[key]), `${key} ${r[key]}`);
    }
  }
});

// ---------------- dialogModel: others ----------------

test("dialog: providers without limits (opencode, Kiro, Grok) go to the others list", () => {
  const m = dialog({
    providers: [CLAUDE, OPENCODE, KIRO, GROK],
    view: viewOf({ claude: claudeEntry(), opencode: opencodeEntry(), kiro: kiroEntry(), grok: grokEntry() }),
  });
  assert.deepEqual(m.agents.map((a) => a.key), ["claude"]);
  assert.deepEqual(m.others.map((o) => o.key), ["opencode", "kiro", "grok"]);
  const [opencode, kiro, grok] = m.others;
  assert.equal(opencode.text, "$1.23");
  assert.equal(opencode.label, "7 d");
  assert.equal(opencode.name, "opencode");
  assert.equal(opencode.icon, "opencode.svg");
  assert.equal(opencode.tint, "tint-opencode");
  assert.equal(kiro.text, "12.50 cr");
  assert.equal(kiro.label, "Dec");
  assert.equal(grok.text, "$3.50");
  assert.equal(grok.label, "Dec");
});

test("dialog: current opencode JSON stats show total tokens with the sessions and prompts label", () => {
  const current = ok({ kind: "stats", cost: "62.2M tokens", input: "2M", output: "100K", label: "7 d · 4 sessions · 23 prompts" });
  const m = dialog({ providers: [OPENCODE], view: viewOf({ opencode: current }) });
  assert.equal(m.others[0].text, "62.2M tokens");
  assert.equal(m.others[0].label, "7 d · 4 sessions · 23 prompts");
});

// ---------------- dialogModel: chart ----------------

const chartOf = (over = {}) => dialog(over).agents[0].chart;

test("chart: the week window only (the 5 h window has no chart); a chart exists for a limits row", () => {
  const chart = chartOf();
  assert.ok(chart);
  assert.equal(chart.empty, false);
});

test("chart: empty history (no series, null doc, or a series of another window) is flagged empty", () => {
  assert.equal(chartOf({ doc: EMPTY_DOC }).empty, true);
  assert.equal(chartOf({ doc: null }).empty, true);
  const stale = docWith([[at("2026-11-30T12:00:00Z"), 80]], at("2026-12-07T00:00:00Z"));
  assert.equal(chartOf({ doc: stale }).empty, true);
});

test("chart: used starts at the first stored point and ends at the current reading (y from the top)", () => {
  const { used, nowX } = chartOf();
  near(used[0][0], xOf(at("2026-12-07T12:00:00Z")), 0.01, "first x");
  near(used[0][1], 95, 0.01, "first y");
  const last = used[used.length - 1];
  near(last[0], nowX, 0.01, "last x");
  near(last[1], 58, 0.01, "last y"); // 100 - 42
  near(nowX, xOf(NOW), 0.01, "nowX");
  assert.ok(used.length >= 4);
});

test("chart: even pace runs from the bottom-left corner to the top-right corner", () => {
  const { even } = chartOf();
  assert.deepEqual(even[0], [0, 100]);
  near(even[even.length - 1][0], 100, 0.001);
  near(even[even.length - 1][1], 0, 0.001);
  for (let i = 1; i < even.length; i++) {
    assert.ok(even[i][0] >= even[i - 1][0], "x never goes back");
    assert.ok(even[i][1] <= even[i - 1][1] + 1e-9, "the line only rises (y falls)");
  }
});

test("chart: a tight projection runs from the reading to the reset", () => {
  const { projection, nowX } = chartOf();
  near(projection[0][0], nowX, 0.01, "starts at now");
  near(projection[0][1], 58, 0.01, "starts at the reading");
  const last = projection[projection.length - 1];
  near(last[0], 100, 0.001, "ends at the reset");
  near(last[1], 2, 0.05, "ends at 98%");
});

test("chart: a run-out projection ends at 100% at the dry moment", () => {
  const { projection } = chartOf({ view: viewOf({ claude: claudeEntry(60) }) });
  const last = projection[projection.length - 1];
  near(last[0], xOf(at("2026-12-12T00:00:00Z")), 0.01, "dry x");
  near(last[1], 0, 0.001, "dry y");
});

test("chart: day marks sit at the local midnights inside the window", () => {
  const { days } = chartOf();
  assert.ok(days.length === 6 || days.length === 7, `${days.length} marks`);
  for (let day = 1; day <= 6; day++) {
    const expected = (100 * day) / 7;
    assert.ok(days.some((d) => Math.abs(d.x - expected) < 0.01), `no mark near x=${expected}`);
  }
  for (const d of days) assert.equal(typeof d.label, "string");
  for (let i = 1; i < days.length; i++) assert.ok(days[i].x > days[i - 1].x);
});

test("chart: every coordinate is finite and within 0-100", () => {
  const cases = [
    chartOf(), chartOf({ doc: EMPTY_DOC }), chartOf({ doc: null }),
    chartOf({ view: viewOf({ claude: claudeEntry(60) }) }),
    chartOf({ view: viewOf({ claude: claudeEntry(100) }) }),
    chartOf({ view: viewOf({ claude: claudeEntry(0) }) }),
    dialog({ providers: [CODEX], view: viewOf({ codex: codexEntry() }) }).agents[0].chart,
  ];
  for (const chart of cases) {
    assert.ok(chart);
    for (const series of [chart.used, chart.even, chart.projection]) {
      if (series === null) continue;
      for (const [x, y] of series) {
        assert.ok(inRange(x), `x ${x}`);
        assert.ok(inRange(y), `y ${y}`);
      }
    }
    assert.ok(inRange(chart.nowX), `nowX ${chart.nowX}`);
    for (const d of chart.days) assert.ok(inRange(d.x), `day x ${d.x}`);
  }
});
