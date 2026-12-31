// The invented data of the demo: node scripts/demo/data.js <demo folder>. scripts/demo.sh runs it; nothing here is real.
// Three git repos, a Markdown vault, usage readings and the files Claude Code would keep for a session with subagents.
import { execFileSync } from "node:child_process";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const dir = process.argv[2];
if (!dir) { console.error("usage: node scripts/demo/data.js <demo folder>"); process.exit(2); }
const home = join(dir, "home"), code = join(home, "code"), vault = join(home, "Vault");
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const now = Date.now();

const put = (path, text, mode) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, `${text}\n`, mode ? { mode } : {}); };
const json = (path, value) => put(path, JSON.stringify(value));

// ---- repos ----

const PEOPLE = { sam: ["Sam Rivera", "sam@example.invalid"], noor: ["Noor Haddad", "noor@example.invalid"], kai: ["Kai Lindgren", "kai@example.invalid"] };

function repo(name) {
  const root = join(code, name);
  mkdirSync(root, { recursive: true });
  const git = (args, who = "sam", at = now) => {
    const [user, email] = PEOPLE[who], date = `${Math.floor(at / 1000)} +0000`;
    return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], {
      cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: user, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_NAME: user, GIT_COMMITTER_EMAIL: email, GIT_COMMITTER_DATE: date,
      },
    }).trim();
  };
  git(["init", "-q", "-b", "main"]);
  return {
    root, git,
    write: (path, text) => put(join(root, path), text),
    commit(message, who, ago) { git(["add", "-A"]); git(["commit", "-qm", message], who, now - ago); return git(["rev-parse", "HEAD"]); },
  };
}

const ORDERS = `import { db } from "../db.ts";

export const orders = {
  list: (req) => db.query("select * from orders where customer_id = $1", [req.user.id]),
  create: (req) => db.insert("orders", req.body),
};`;

const ROUTES = `import { orders } from "./orders.ts";
import { health } from "./health.ts";

export const routes = [
  { method: "GET", path: "/health", handler: health },
  { method: "GET", path: "/orders", handler: orders.list },
  { method: "POST", path: "/orders", handler: orders.create },
];`;

const ROUTES_NEW = `import { orders } from "./orders.ts";
import { health } from "./health.ts";
import { rateLimit } from "../middleware/rate-limit.ts";

const limited = rateLimit({ perMinute: 100 });

export const routes = [
  { method: "GET", path: "/health", handler: health },
  { method: "GET", path: "/orders", handler: limited(orders.list) },
  { method: "POST", path: "/orders", handler: limited(orders.create) },
];`;

const LIMIT = `// Token bucket per API key: 100 requests a minute, then 429 with Retry-After.
const buckets = new Map();

export function rateLimit({ perMinute }) {
  const refill = perMinute / 60_000;
  return (handler) => async (req, res) => {
    const key = req.headers["x-api-key"] ?? "anonymous";
    const now = Date.now();
    const bucket = buckets.get(key) ?? { tokens: perMinute, at: now };
    bucket.tokens = Math.min(perMinute, bucket.tokens + (now - bucket.at) * refill);
    bucket.at = now;
    if (bucket.tokens < 1) {
      res.setHeader("Retry-After", Math.ceil((1 - bucket.tokens) / refill / 1000));
      return res.status(429).json({ error: "rate_limited" });
    }
    bucket.tokens -= 1;
    buckets.set(key, bucket);
    return handler(req, res);
  };
}`;

const api = repo("acme-api");
api.write("package.json", '{\n  "name": "acme-api",\n  "private": true,\n  "type": "module",\n  "scripts": { "test": "node --test" }\n}');
api.write("README.md", "# acme-api\n\nOrders and billing API for Acme.");
api.write("src/server.ts", 'import { createServer } from "node:http";\nimport { routes } from "./routes/index.ts";\n\ncreateServer(routes).listen(8080);');
api.write("src/db.ts", "export const db = {\n  query: async (sql, args) => [],\n  insert: async (table, row) => row,\n};");
api.commit("feat: start the API", "sam", 9 * DAY);
api.write("src/routes/orders.ts", ORDERS);
api.write("src/routes/index.ts", 'import { orders } from "./orders.ts";\n\nexport const routes = [\n  { method: "GET", path: "/orders", handler: orders.list },\n  { method: "POST", path: "/orders", handler: orders.create },\n];');
api.commit("feat(orders): list and create orders", "noor", 8 * DAY);
api.write("test/orders.test.ts", 'import { test } from "node:test";\n\ntest("a customer sees only their orders", () => {});');
api.commit("test(orders): cover the customer filter", "noor", 7 * DAY);
api.git(["switch", "-qc", "fix/orders-index"]);
api.write("migrations/004_orders_open.sql", "create index concurrently orders_open\n  on orders (customer_id)\n  where status = 'open';");
api.commit("perf(orders): add a partial index for open orders", "kai", 5 * DAY);
api.write("docs/indexes.md", "# Indexes\n\n`orders_open` serves GET /orders.");
api.commit("docs: explain the orders index", "kai", 5 * DAY - 2 * HOUR);
api.git(["switch", "-q", "main"]);
api.write(".github/workflows/ci.yml", "on: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: npm test");
api.commit("ci: run the tests on every push", "sam", 4 * DAY);
api.git(["merge", "-q", "--no-ff", "-m", "Merge fix/orders-index", "fix/orders-index"], "sam", now - 3 * DAY);
api.git(["tag", "v1.2.0"]);
api.git(["switch", "-qc", "docs/openapi"]);
api.write("docs/openapi.yaml", "openapi: 3.1.0\ninfo:\n  title: Acme API\n  version: 1.2.0");
api.commit("docs: draft the OpenAPI file", "noor", 2 * DAY);
api.git(["switch", "-q", "main"]);
api.write("src/routes/health.ts", 'export const health = async () => ({ status: "ok" });');
api.write("src/routes/index.ts", ROUTES);
api.commit("feat(health): add GET /health", "kai", 30 * HOUR);
const remote = join(dir, "remotes", "acme-api.git");
execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote], { env: { PATH: process.env.PATH, HOME: home } });
api.git(["remote", "add", "origin", remote]);
api.git(["push", "-qu", "origin", "main", "docs/openapi", "fix/orders-index", "v1.2.0"]);
api.git(["remote", "set-head", "origin", "main"]);
api.git(["switch", "-qc", "feat/rate-limit"]);
api.write("src/config.ts", "export const config = {\n  rateLimit: { perMinute: 100, enabled: false },\n};");
const limitCommit = api.commit("feat(limits): add the rate limit setting, off by default", "sam", 5 * HOUR);
api.git(["push", "-qu", "origin", "feat/rate-limit"]);
api.write("docs/rate-limit.md", "# Rate limit\n\n100 requests a minute for each API key.\nOver the limit: 429 with `Retry-After`.");
api.commit("docs: describe the rate limit", "sam", 2 * HOUR);
api.write("src/server.ts", 'import { createServer } from "node:http";\nimport { routes } from "./routes/index.ts";\n\nconst port = Number(process.env.PORT ?? 8080);\ncreateServer(routes).listen(port);');
api.git(["stash", "push", "-qm", "read the port from the environment"]);
// Work in progress: one file staged, two not staged, one new.
api.write("src/middleware/rate-limit.ts", LIMIT);
api.git(["add", "src/middleware/rate-limit.ts"]);
api.write("src/routes/index.ts", ROUTES_NEW);
api.write("src/config.ts", "export const config = {\n  rateLimit: { perMinute: 100, enabled: true },\n};");
api.write("test/rate-limit.test.ts", 'import { test } from "node:test";\nimport assert from "node:assert/strict";\nimport { rateLimit } from "../src/middleware/rate-limit.ts";\n\ntest("request 101 in a minute gets a 429", () => {\n  assert.ok(rateLimit({ perMinute: 100 }));\n});');

const web = repo("acme-web");
web.write("package.json", '{ "name": "acme-web", "private": true }');
web.write("src/App.tsx", "export const App = () => <Dashboard />;");
web.commit("feat: start the dashboard", "noor", 6 * DAY);
web.write("src/Quota.tsx", "export const Quota = ({ left }) => <p>{left} requests left</p>;");

const infra = repo("acme-infra");
infra.write("main.tf", 'terraform {\n  required_version = ">= 1.9"\n}');
infra.commit("chore: start the infra repo", "kai", 12 * DAY);

// ---- the vault ----

const day = (ago) => new Date(now - ago * DAY).toISOString().slice(0, 10);
// Vault shows the file name as the title, so the notes have no first heading of their own.
const note = (path, text) => put(join(vault, path), text);
note("Home.md", `The map of this vault. Agents read it first.

- [[Orchestrator]] plans the work and hands it out.
- [[Implementer]] and [[Reviewer]] do it.
- Rules: [[Code Style]], [[Git Workflow]], [[Testing]].
- Projects: [[Acme API]], [[Acme Web]].
- Today: [[${day(0)}]].`);
note("Agents/Orchestrator.md", "Plans a change, splits it and checks every result.\n\n1. Read the project note, for example [[Acme API]].\n2. Read [[Code Style]] and [[Testing]].\n3. Hand clear tasks to [[Implementer]], every diff to [[Reviewer]].");
note("Agents/Implementer.md", "Writes the change the [[Orchestrator]] specified. Follows [[Code Style]], runs the checks of [[Testing]], never commits: see [[Git Workflow]].");
note("Agents/Reviewer.md", "Reads a diff for bugs, security and [[Code Style]]. Reports file, line and a case that fails.");
note("Standards/Code Style.md", "- Small functions, one job each.\n- Names say what, comments say why.\n\nUsed by [[Implementer]] and [[Reviewer]].");
note("Standards/Git Workflow.md", "- One branch for each task.\n- A person approves every commit.\n\nSee [[Implementer]].");
note("Standards/Testing.md", "- A failing test is a finding, never something to weaken.\n- One integration test for each endpoint of [[Acme API]].");
note("Projects/Acme API.md", `The public REST API. Node and Postgres.

## Context for agents

- Rules: [[Code Style]], [[Testing]], [[Git Workflow]].
- Known traps: [[Postgres indexes]], [[Rate limiting]].
- Agents: [[Orchestrator]] plans, [[Implementer]] builds, [[Reviewer]] checks.

## Log

- ${day(0)}: rate limit for each API key, behind a flag.
- ${day(3)}: slow /orders fixed with a partial index.`);
note("Projects/Acme Web.md", "The customer dashboard. Talks to [[Acme API]].\n\n- Rules: [[Code Style]], [[Testing]].");
note("Knowledge/Postgres indexes.md", "A partial index took /orders from 900 ms to 12 ms. Found on [[Acme API]].");
note("Knowledge/Rate limiting.md", "Token bucket for each API key: 100 requests a minute, then 429 with `Retry-After`. Decided for [[Acme API]].");
note(`Daily/${day(0)}.md`, `- Ship the rate limit of [[Acme API]].\n- Idea: show the quota left in [[Acme Web]].`);

// ---- usage: readings written where each CLI keeps its own, inside the demo's HOME ----

const claudeReset = now + 2.6 * DAY, codexReset = now + 4.1 * DAY;
json(join(home, ".claude/statusline/.usage-cache.json"), { sevenDay: 46, sevenDayResets: new Date(claudeReset).toISOString(), fiveHour: 31, fiveHourResets: new Date(now + 2.2 * HOUR).toISOString() });
const today = new Date(now);
const codexDay = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map((n) => String(n).padStart(2, "0")).join("/");
put(join(home, ".codex/sessions", codexDay, "rollout-demo.jsonl"), JSON.stringify({
  timestamp: today.toISOString(),
  payload: { type: "token_count", info: {}, rate_limits: { plan_type: "pro", primary: { used_percent: 18, window_minutes: 300, resets_at: Math.floor((now + 3.4 * HOUR) / 1000) }, secondary: { used_percent: 27, window_minutes: 10080, resets_at: Math.floor(codexReset / 1000) } } },
}));
for (const credits of [6.25, 11.4, 4.75]) {
  const file = join(home, ".kiro/sessions/_global", `sess_${String(credits).replace(".", "")}`, "messages.jsonl");
  put(file, JSON.stringify({ timestamp: today.toISOString(), payload: { type: "usage_summary", promptTurnSummaries: [{ unit: "credit", usage: credits }] } }));
}
// The week so far: a point every 3 hours, steeper in working hours.
const curve = (resetsAt, end) => {
  const start = resetsAt - 7 * DAY, steps = [];
  for (let at = start + HOUR; at < now - HOUR; at += 3 * HOUR) { const h = new Date(at).getHours(); steps.push([at, h >= 8 && h < 20 ? 1 : 0.08]); }
  const total = steps.reduce((sum, [, w]) => sum + w, 0);
  let sum = 0;
  return steps.map(([at, w]) => { sum += w; return [Math.round(at), Math.round((sum / total) * (end - 1) * 10) / 10]; });
};
json(join(home, ".local/state/slate-herdr/usage/history.json"), {
  v: 1,
  series: {
    "claude|7 d": { resetsAt: Math.round(claudeReset), windowMs: 7 * DAY, points: curve(claudeReset, 46) },
    "codex|7 d": { resetsAt: Math.round(codexReset), windowMs: 7 * DAY, points: curve(codexReset, 27) },
  },
});

// ---- one Claude Code session with subagents (agent.sh writes the session file with its own pid) ----

const session = "demo0000-0000-4000-8000-000000000001";
const subs = join(home, ".claude/projects", api.root.replace(/[^A-Za-z0-9]/g, "-"), session, "subagents");
const STEP_MS = 50_000;
let serial = 0;
function subagent(id, meta, { ago, steps, usage, result }) {
  const lines = [];
  const at = (i) => new Date(now - ago + i * STEP_MS).toISOString();
  steps.forEach(([tool, input, open, id_], i) => {
    const call = id_ ?? `toolu_demo_${++serial}`;
    lines.push({ type: "assistant", timestamp: at(i), message: { id: `msg_${call}`, role: "assistant", usage: { input_tokens: usage, cache_creation_input_tokens: usage * 3, cache_read_input_tokens: usage * 20, output_tokens: Math.round(usage / 2) }, content: [{ type: "tool_use", id: call, name: tool, input }] } });
    if (!open) lines.push({ type: "user", timestamp: at(i + 0.5), message: { role: "user", content: [{ type: "tool_result", tool_use_id: call, content: "ok" }] } });
  });
  if (result) lines.push({ type: "assistant", timestamp: at(steps.length), message: { id: `msg_end_${id}`, role: "assistant", usage: { input_tokens: usage, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 420 }, content: [{ type: "text", text: result }] } });
  const log = join(subs, `agent-${id}.jsonl`), info = join(subs, `agent-${id}.meta.json`);
  put(log, lines.map((l) => JSON.stringify(l)).join("\n"));
  json(info, meta);
  // macOS moves the birth time back with an older mtime: the first call sets when it started, the second when it last wrote.
  const ended = new Date(result || meta.stoppedByUser ? now - ago + steps.length * STEP_MS : now);
  for (const f of [log, info]) for (const time of [new Date(now - ago), ended]) utimesSync(f, time, time);
}
// The `Agent` calls that started them: each meta names its call, so the timeline draws the card at that point.
const LAUNCH = { a1test: "toolu_demo_agent_test", a2review: "toolu_demo_agent_review", a3plan: "toolu_demo_agent_plan", a4docs: "toolu_demo_agent_docs", a5routes: "toolu_demo_agent_routes", a6load: "toolu_demo_agent_load" };
const ask = (type, description, prompt) => ({ subagent_type: type, description, prompt });
const ASKS = {
  a1test: ask("test-runner", "Run the rate limit tests", "Run test/rate-limit.test.ts, then the whole suite. Report each failure."),
  a2review: ask("code-reviewer", "Review the rate limit middleware", "Review the diff of feat/rate-limit for bugs and security."),
  a3plan: ask("architect", "Plan the rate limit for each API key", "Plan a limit of 100 requests a minute for each API key. Read the vault notes first."),
  a4docs: ask("implementer", "Write docs/rate-limit.md", "Describe the limit, the status code and the Retry-After header."),
  a5routes: ask("Explore", "Find every route handler", "List each route handler and say which ones have no limit."),
  a6load: ask("test-runner", "Load test GET /orders", "Send 500 requests a minute to GET /orders and count the 429s."),
};
subagent("a1test", { agentType: "test-runner", description: "Run the rate limit tests", model: "sonnet", spawnDepth: 1, toolUseId: LAUNCH.a1test }, {
  ago: 4 * MIN, usage: 1900,
  steps: [["Read", { file_path: "test/rate-limit.test.ts" }], ["Bash", { command: "node --test test/rate-limit.test.ts" }], ["Bash", { command: "npm test" }, true]],
});
subagent("a2review", { agentType: "code-reviewer", description: "Review the rate limit middleware", model: "opus", spawnDepth: 1, toolUseId: LAUNCH.a2review }, {
  ago: 4 * MIN - 5000, usage: 3400,
  steps: [["Bash", { command: "git diff HEAD" }], ["Read", { file_path: "src/middleware/rate-limit.ts" }], ["Agent", ASKS.a5routes, false, LAUNCH.a5routes], ["Grep", { pattern: "rateLimit\\(" }], ["Read", { file_path: "src/routes/index.ts" }, true]],
});
subagent("a3plan", { agentType: "architect", description: "Plan the rate limit for each API key", model: "opus", spawnDepth: 1, finished: true, toolUseId: LAUNCH.a3plan }, {
  ago: 16 * MIN, usage: 4200,
  steps: [["Read", { file_path: "Projects/Acme API.md" }], ["Read", { file_path: "Knowledge/Rate limiting.md" }], ["Grep", { pattern: "x-api-key" }], ["Read", { file_path: "src/routes/index.ts" }]],
  result: "Plan ready.\n\n1. A token bucket for each API key, in memory.\n2. 100 requests a minute, then 429 with Retry-After.\n3. The flag in src/config.ts turns it on.\n\nRisk: the buckets reset when the server restarts.",
});
subagent("a4docs", { agentType: "implementer", description: "Write docs/rate-limit.md", model: "haiku", spawnDepth: 1, finished: true, toolUseId: LAUNCH.a4docs }, {
  ago: 9 * MIN, usage: 900,
  steps: [["Read", { file_path: "docs/indexes.md" }], ["Write", { file_path: join(api.root, "docs/rate-limit.md") }]],
  result: "Wrote docs/rate-limit.md: the limit, the status code and the header.",
});

// Stopped by the person before it ended.
subagent("a6load", { agentType: "test-runner", description: "Load test GET /orders", model: "sonnet", spawnDepth: 1, stoppedByUser: true, toolUseId: LAUNCH.a6load }, {
  ago: 500_000, usage: 800,
  steps: [["Read", { file_path: "src/routes/index.ts" }], ["Bash", { command: "node scripts/load.js --rate 500" }, true]],
});

// Started by the reviewer: it shows inside the card of a2review.
subagent("a5routes", { agentType: "Explore", description: "Find every route handler", model: "haiku", spawnDepth: 2, parentAgentId: "a2review", finished: true, toolUseId: LAUNCH.a5routes }, {
  ago: 4 * MIN - 105_000, usage: 700,
  steps: [["Grep", { pattern: "handler:" }]],
  result: "Three routes. GET /health has no limit, on purpose.",
});

// ---- the main transcript of that session: what the timeline of Agents draws ----

const main = [];
const stampAgo = (seconds) => new Date(now - seconds * 1000).toISOString();
const add = (seconds, line) => main.push([seconds, { timestamp: stampAgo(seconds), ...line }]);
const turn = (seconds, text) => add(seconds, { type: "user", origin: { kind: "human" }, isMeta: false, message: { role: "user", content: text } });
function answer(seconds, block) {
  add(seconds, { type: "assistant", message: { id: `msg_main_${++serial}`, role: "assistant", model: "claude-opus-5", usage: { input_tokens: 900, cache_creation_input_tokens: 2600, cache_read_input_tokens: 18_000, output_tokens: 380 }, content: [block] } });
}
// `took`: seconds until the result; null while it still runs.
function call(seconds, name, input, { took = 2, failed = false, id = `toolu_demo_${++serial}` } = {}) {
  answer(seconds, { type: "tool_use", id, name, input });
  if (took !== null) add(seconds - took, { type: "user", message: { role: "user", content: [{ type: "tool_result", tool_use_id: id, content: failed ? "failed" : "ok", ...(failed ? { is_error: true } : {}) }] } });
}
const launch = (seconds, agent, took) => call(seconds, "Agent", ASKS[agent], { id: LAUNCH[agent], took });
const inApi = (path) => join(api.root, path), inVault = (path) => join(vault, path);

turn(1080, "Add a rate limit for each API key. Use the vault notes.");
call(1070, "Read", { file_path: inVault("Projects/Acme API.md") });
call(1060, "Read", { file_path: inVault("Knowledge/Rate limiting.md") });
call(1050, "Glob", { pattern: "src/**/*.ts" });
launch(960, "a3plan", 200);
answer(740, { type: "text", text: "The plan is ready: a token bucket for each key, behind a flag." });

turn(660, "Good plan. Build it behind a flag and document it.");
call(650, "Read", { file_path: inApi("src/routes/index.ts") });
call(640, "Read", { file_path: inApi("src/config.ts") });
call(630, "Grep", { pattern: "rateLimit" });
call(600, "Write", { file_path: inApi("src/middleware/rate-limit.ts") });
call(580, "Edit", { file_path: inApi("src/routes/index.ts") });
call(570, "Edit", { file_path: inApi("src/config.ts") });
launch(540, "a4docs", 100);
launch(500, "a6load", 70);
call(420, "Bash", { command: "node --test test/rate-limit.test.ts" }, { took: 8, failed: true });
call(405, "Edit", { file_path: inApi("test/rate-limit.test.ts") });
call(390, "Bash", { command: "node --test test/rate-limit.test.ts" }, { took: 8 });
answer(370, { type: "text", text: "Built and documented. The flag is in src/config.ts." });

turn(300, "Run the tests and review the change before I open the pull request.");
call(290, "Bash", { command: "git status --short" });
launch(240, "a1test", null);
launch(235, "a2review", null);

turn(90, "While they work, check which status code clients expect and note it in the project log.");
call(80, "WebSearch", { query: "HTTP 429 Retry-After header" }, { took: 4 });
call(70, "Read", { file_path: inVault("Projects/Acme API.md") });
call(60, "Edit", { file_path: inVault("Projects/Acme API.md") });
call(20, "Bash", { command: "git diff --stat" }, { took: null });

// The title has no timestamp, as in a real file. The other lines go in the order of their times.
const title = { type: "ai-title", aiTitle: "Rate limit for each API key", sessionId: session };
put(`${dirname(subs)}.jsonl`, [title, ...main.sort((a, b) => b[0] - a[0]).map(([, line]) => line)].map((l) => JSON.stringify(l)).join("\n"));

// ---- stand-in programs: the names Herdr looks for, and a `gh` that answers with one invented pull request ----

const stub = (name, body) => put(join(dir, "bin", name), `#!/bin/sh\n${body}`, 0o755);
for (const name of ["claude", "codex", "kiro-cli"]) stub(name, "exit 0");
// The real opencode may be installed: this one hides it, and Usage shows invented numbers.
stub("opencode", `[ "$1" = stats ] && printf 'Total Cost  $1.87\\nInput  612.4K\\nOutput  48.1K\\n'\nexit 0`);
json(join(dir, "gh-repo.json"), { nameWithOwner: "acme/acme-api", url: "https://github.com/acme/acme-api" });
json(join(dir, "gh-prs.json"), [{ number: 42, title: "Rate limit for each API key", headRefName: "feat/rate-limit", headRefOid: limitCommit, isDraft: false, isCrossRepository: false, url: "https://github.com/acme/acme-api/pull/42", statusCheckRollup: [{ status: "COMPLETED", conclusion: "SUCCESS" }] }]);
stub("gh", `case "$1 $2" in "repo view") cat '${dir}/gh-repo.json';; "pr list") cat '${dir}/gh-prs.json';; *) exit 1;; esac`);

// ---- what the stand-in agents print ----

const B = "\u001b[1m", D = "\u001b[2m", G = "\u001b[32m", R = "\u001b[31m", X = "\u001b[0m";
const talk = (name, lines) => put(join(dir, "talk", `${name}.txt`), lines.join("\n"));
talk("api", [
  `${D}>${X} Add a rate limit for each API key. Use the vault notes.`, "",
  `${B}●${X} I read Acme API, Rate limiting and Testing in the vault.`, "",
  `${B}●${X} Plan: 100 requests a minute for each key, then 429.`, "",
  `${B}●${X} Update(src/middleware/rate-limit.ts)`, `  ${D}└ Added 20 lines${X}`,
  `    ${G}+ export function rateLimit({ perMinute }) {${X}`, `    ${G}+   const refill = perMinute / 60_000;${X}`, "",
  `${B}●${X} Update(src/routes/index.ts)`, `  ${D}└ Added 5 lines, removed 2 lines${X}`,
  `    ${R}- path: "/orders", handler: orders.list${X}`,
  `    ${G}+ path: "/orders", handler: limited(orders.list)${X}`, "",
  `${B}●${X} Two subagents are working: the tests and the review.`, `  ${D}└ test-runner  Run the rate limit tests${X}`, `  ${D}└ code-reviewer  Review the rate limit middleware${X}`,
]);
talk("review", [`${D}>${X} Check the migration of the orders index.`, "", `${B}●${X} The index needs CONCURRENTLY in production. Run it now? (y/n)`]);
talk("explain", [`${D}>${X} Explain the orders index.`, "", `${B}●${X} It is a partial index: it holds open orders only, so it stays small.`]);
talk("web", [`${D}>${X} Show the quota left on the dashboard.`, "", `${B}●${X} Done: src/Quota.tsx reads the Retry-After header.`]);
talk("infra", [`${D}>${X} Pin the Terraform version.`, "", `${B}●${X} Reading main.tf`]);
