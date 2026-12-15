// AC-USG-4 [critical: parsers]: windowMsOf and fromCache (lib/usage-limits.js), parseClaudeCache, parseMtime,
// mtimeCommand and isFresh (lib/usage-source.js, plan 2.4). The cache format is the statusline's (plan section 11):
// sevenDay, sevenDayResets, fiveHour, fiveHourResets in epoch ms, no `week` field; ISO text is read too.
process.env.TZ = "UTC";

import { test } from "node:test";
import assert from "node:assert/strict";

const { windowMsOf, fromCache } = await import("../lib/usage-limits.js");
const S = await import("../lib/usage-source.js");

const MIN = 60_000;
const H = 3_600_000;
const DAY = 86_400_000;
const RESETS = Date.UTC(2026, 11, 14, 0, 0);
const FIVE_RESETS = Date.UTC(2026, 11, 10, 13, 0);
const NOW = Date.UTC(2026, 11, 10, 9, 0);
const iso = (ms) => new Date(ms).toISOString();

// ---- windowMsOf ----

test("windowMsOf: the inverse of the copied formatWindow", () => {
  assert.equal(windowMsOf("5 h"), 18_000_000);
  assert.equal(windowMsOf("7 d"), 604_800_000);
  assert.equal(windowMsOf("45 m"), 2_700_000);
});

test("windowMsOf: anything else is null", () => {
  for (const x of ["", "x", "5h", "5 hours", "h", "1 w", " 5 h", null, undefined, 5, {}]) assert.equal(windowMsOf(x), null, String(x));
});

// ---- fromCache ----

const cache = (o = {}) => JSON.stringify({ fiveHour: null, fiveHourResets: null, sevenDay: 50, sevenDayResets: RESETS, ...o });

test("fromCache: the statusline's format of section 11 (epoch ms, no week field)", () => {
  const r = fromCache(cache());
  assert.equal(r.pct, 50);
  assert.equal(r.resets, RESETS);
  assert.equal(r.fiveHour, null);
});

test("fromCache: ISO text resets are read as ms", () => {
  const r = fromCache(cache({ sevenDayResets: iso(RESETS) }));
  assert.equal(r.pct, 50);
  assert.equal(r.resets, RESETS);
});

test("fromCache: an unreadable reset is null, not NaN", () => {
  assert.equal(fromCache(cache({ sevenDayResets: "soon" })).resets, null);
  assert.equal(fromCache(cache({ sevenDayResets: null })).resets, null);
  assert.equal(fromCache(cache({ sevenDayResets: {} })).resets, null);
  const s = JSON.parse(cache());
  delete s.sevenDayResets;
  assert.equal(fromCache(JSON.stringify(s)).resets, null);
});

test("fromCache: not a cache is null (invalid JSON, wrong shape, sevenDay not a number)", () => {
  for (const text of ["{", "", "null", "[]", "42", '"x"', '{"sevenDay":null}', '{"sevenDay":"50"}', "{}", '{"fiveHour":10}']) {
    assert.equal(fromCache(text), null, text);
  }
  assert.equal(fromCache(null), null);
  assert.equal(fromCache(undefined), null);
});

test("fromCache: pct is the highest of sevenDay, week.peak and the samples of the same window", () => {
  const same = (w) => cache({ week: { resets: iso(RESETS), ...w } });
  assert.equal(fromCache(same({ peak: 61, samples: [[NOW, 58]] })).pct, 61);
  assert.equal(fromCache(same({ peak: 52, samples: [[NOW, 63]] })).pct, 63);
  assert.equal(fromCache(same({ peak: 30, samples: [[NOW, 40]] })).pct, 50); // sevenDay stays the highest
  assert.equal(fromCache(same({ samples: [[NOW, 70]] })).pct, 70); // no peak
  assert.equal(fromCache(same({ peak: 66 })).pct, 66); // no samples
});

test("fromCache: week.resets as ms equals sevenDayResets as ISO text (same window by time, not by text)", () => {
  const text = cache({ sevenDayResets: iso(RESETS), week: { resets: RESETS, peak: 61, samples: [] } });
  assert.equal(fromCache(text).pct, 61);
});

test("fromCache: a week of another window is ignored", () => {
  const other = { resets: iso(RESETS - 7 * DAY), peak: 90, samples: [[NOW, 95]] };
  assert.equal(fromCache(cache({ week: other })).pct, 50);
});

test("fromCache: samples that are not [time, finite number] are ignored", () => {
  const w = { resets: iso(RESETS), samples: [[NOW, null], [NOW, "99"], "x", [NOW], [NOW, 62]] };
  assert.equal(fromCache(cache({ week: w })).pct, 62);
});

test("fromCache: when week.seen is an object the peak alone is the reading, even under sevenDay", () => {
  const w = { resets: iso(RESETS), peak: 71, samples: [[NOW, 80]], seen: { a: [71, NOW] } };
  assert.equal(fromCache(cache({ sevenDay: 96, week: w })).pct, 71);
  // A seen that is not an object leaves the highest rule in place.
  assert.equal(fromCache(cache({ sevenDay: 96, week: { ...w, seen: "x" } })).pct, 96);
});

test("fromCache: fiveHour with its reset (ms and ISO text)", () => {
  assert.deepEqual(fromCache(cache({ fiveHour: 12, fiveHourResets: FIVE_RESETS })).fiveHour, { pct: 12, resets: FIVE_RESETS });
  assert.deepEqual(fromCache(cache({ fiveHour: 12, fiveHourResets: iso(FIVE_RESETS) })).fiveHour, { pct: 12, resets: FIVE_RESETS });
  assert.deepEqual(fromCache(cache({ fiveHour: 0, fiveHourResets: FIVE_RESETS })).fiveHour, { pct: 0, resets: FIVE_RESETS });
  assert.deepEqual(fromCache(cache({ fiveHour: 12, fiveHourResets: "soon" })).fiveHour, { pct: 12, resets: null });
});

test("fromCache: fiveHour absent, null or not a number is null", () => {
  assert.equal(fromCache(cache({ fiveHour: null })).fiveHour, null);
  assert.equal(fromCache(cache({ fiveHour: "12", fiveHourResets: FIVE_RESETS })).fiveHour, null);
  const s = JSON.parse(cache());
  delete s.fiveHour;
  delete s.fiveHourResets;
  assert.equal(fromCache(JSON.stringify(s)).fiveHour, null);
});

// ---- parseClaudeCache ----

test("parseClaudeCache: the week window always, the 5 h window only when fiveHour is a number; order 5 h, 7 d", () => {
  const both = S.parseClaudeCache(cache({ fiveHour: 12, fiveHourResets: FIVE_RESETS, sevenDay: 41.5 }));
  assert.deepEqual(both, {
    kind: "limits",
    windows: [
      { label: "5 h", percent: 12, resetsAt: FIVE_RESETS },
      { label: "7 d", percent: 41.5, resetsAt: RESETS },
    ],
    plan: null,
    at: null,
  });
  const week = S.parseClaudeCache(cache());
  assert.deepEqual(week.windows, [{ label: "7 d", percent: 50, resetsAt: RESETS }]);
  assert.equal(week.kind, "limits");
  assert.equal(week.plan, null);
  assert.equal(week.at, null);
});

test("parseClaudeCache: the week percent follows the peak rule of fromCache", () => {
  const text = cache({ week: { resets: iso(RESETS), peak: 61, samples: [] } });
  assert.equal(S.parseClaudeCache(text).windows.at(-1).percent, 61);
});

test("parseClaudeCache: ISO resets become ms, an unreadable reset becomes null", () => {
  assert.equal(S.parseClaudeCache(cache({ sevenDayResets: iso(RESETS) })).windows[0].resetsAt, RESETS);
  assert.equal(S.parseClaudeCache(cache({ sevenDayResets: "soon" })).windows[0].resetsAt, null);
});

test("parseClaudeCache: null for a missing file, invalid JSON, or sevenDay not a number", () => {
  for (const text of [null, undefined, "", "{", "[]", '{"sevenDay":null}', '{"sevenDay":"50"}', '{"fiveHour":10}']) {
    assert.equal(S.parseClaudeCache(text), null, String(text));
  }
});

// ---- mtime ----

test("mtimeCommand: stat -f %m with the path as one argv item, never shell text", () => {
  assert.deepEqual(S.mtimeCommand("/fakehome/a/.claude/statusline/.usage-cache.json"), ["/usr/bin/stat", ["-f", "%m", "/fakehome/a/.claude/statusline/.usage-cache.json"]]);
  const odd = "/fakehome/a b/x; rm -rf ~ $(id) 'q'.json";
  const [bin, args] = S.mtimeCommand(odd);
  assert.equal(bin, "/usr/bin/stat");
  assert.deepEqual(args, ["-f", "%m", odd]);
});

test("CLAUDE_CACHE_REL and LOCAL_FRESH_MS", () => {
  assert.equal(S.CLAUDE_CACHE_REL, ".claude/statusline/.usage-cache.json");
  assert.equal(S.LOCAL_FRESH_MS, 30 * MIN);
});

test("parseMtime: epoch seconds on stdout become ms", () => {
  assert.equal(S.parseMtime("1796896800\n"), 1796896800000);
  assert.equal(S.parseMtime("1796896800"), 1796896800000);
  assert.equal(S.parseMtime("  1796896800  \n"), 1796896800000);
});

test("parseMtime: anything else is null", () => {
  for (const x of ["", "\n", "abc", "12abc", "stat: x: No such file", "NaN", "Infinity", null, undefined]) assert.equal(S.parseMtime(x), null, String(x));
});

// ---- isFresh ----

test("isFresh: 0 <= now - at < 30 minutes", () => {
  const now = NOW;
  assert.equal(S.isFresh(now, now), true); // age 0
  assert.equal(S.isFresh(now - 1, now), true);
  assert.equal(S.isFresh(now - (30 * MIN - 1), now), true); // 29 min 59.999 s
  assert.equal(S.isFresh(now - 29 * MIN - 59_000, now), true); // 29 min 59 s
  assert.equal(S.isFresh(now - 30 * MIN, now), false); // exactly 30 min
  assert.equal(S.isFresh(now - 30 * MIN - 1, now), false);
  assert.equal(S.isFresh(now - 2 * H, now), false);
});

test("isFresh: a time in the future, or not a finite number, is never fresh", () => {
  assert.equal(S.isFresh(NOW + 1, NOW), false);
  assert.equal(S.isFresh(NOW + H, NOW), false);
  for (const x of [null, undefined, NaN, Infinity]) assert.equal(S.isFresh(x, NOW), false, String(x));
});
