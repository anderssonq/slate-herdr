import { test } from "node:test";
import assert from "node:assert/strict";
import { compactTokens, createOpencodeUsage, fetchOpencode, parseOpencodeJson } from "../mods/sh-usage/opencode-usage.js";

const STATS = JSON.stringify({
  sessions: 4, prompts: 23, cost: 1.25,
  tokens: { input: 2000000, output: 100000, reasoning: 50000, cache: { read: 60000000, write: 50000 } },
});

test("opencode JSON stats count input, output, reasoning and cache tokens, with sessions and prompts", () => {
  assert.deepEqual(parseOpencodeJson(STATS).data, {
    kind: "stats", cost: "62.2M tokens · $1.25", input: "2M", output: "100K", label: "7 d · 4 sessions · 23 prompts",
  });
  assert.equal(parseOpencodeJson(JSON.stringify({ sessions: 1, prompts: 2, tokens: { input: 0, output: 0 } })).data.cost, "0 tokens");
  assert.deepEqual(parseOpencodeJson("{bad"), { error: "unavailable" });
  assert.deepEqual(parseOpencodeJson("{}"), { error: "unavailable" });
});

test("the 5 h delta sums only messages inside the window and divides them by the 7 d total", async () => {
  const now = 100000000, calls = [];
  const sessions = JSON.stringify({ data: [
    { id: "active", time: { updated: now - 1000 } },
    { id: "old", time: { updated: now - 60000000 } },
  ] });
  const messages = JSON.stringify({ data: [
    { time: { created: now - 1000 }, tokens: { input: 1000000, output: 500000, reasoning: 100000, cache: { read: 1500000, write: 10000 } } },
    { time: { created: now - 60000000 }, tokens: { input: 9000000, output: 9000000 } },
  ] });
  const result = await fetchOpencode(async (...args) => {
    calls.push(args);
    if (args[1][0] === "stats") return { code: 0, stdout: STATS };
    if (args[1][2] === "/api/session") return { code: 0, stdout: sessions };
    return { code: 0, stdout: messages };
  }, () => now);
  assert.equal(result.data.cost, "62.2M tokens · $1.25 · Δ 5h 5%");
  assert.deepEqual(result.data.fiveHour, { tokens: 3110000, percent: 5 });
  assert.deepEqual(calls.map(([, args]) => args), [
    ["stats", "--days", "7", "--json"], ["api", "GET", "/api/session"], ["api", "GET", "/api/session/active/message"],
  ]);
});

test("compactTokens uses K, M and B without trailing .0", () => {
  assert.equal(compactTokens(950), "950");
  assert.equal(compactTokens(1000), "1K");
  assert.equal(compactTokens(1500), "1.5K");
  assert.equal(compactTokens(64100000), "64.1M");
  assert.equal(compactTokens(1000000000), "1B");
});

test("the opencode source fetches JSON once, exposes parsed stats and reuses the fresh cache", async () => {
  const calls = [];
  let changes = 0, now = 1000;
  const usage = createOpencodeUsage({
    exec: async (...args) => { calls.push(args); await Promise.resolve(); return { code: 0, stdout: STATS }; },
    after: () => () => {}, now: () => now, onChange: () => { changes++; },
  });
  usage.hover();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, [["opencode", ["stats", "--days", "7", "--json"]], ["opencode", ["api", "GET", "/api/session"]]]);
  assert.equal(usage.view().state, "ok");
  assert.equal(usage.view().data.cost, "62.2M tokens · $1.25");
  assert.equal(changes, 1);
  usage.hover();
  assert.equal(calls.length, 2);
  now += 300001;
  usage.hover();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.length, 4);
});
