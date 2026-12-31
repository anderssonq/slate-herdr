// subagents-claude.js: the Claude Code adapter of the Agents module (plan SUB.2, rulings R171 to R175; plan AG.2, rulings
// R190 to R193, R206, R215, R216, R218, R223 to R225). It reads what Claude Code writes under ~/.claude (a session file, the main transcript, one
// meta and one transcript per subagent) and gives the neutral reader plain data. The list script also reads the mod's own end-record file $HOME/.local/state/slate-herdr/subagents/<session>.jsonl (SubagentStop hook records).
// PURE by lint rule L14: it imports nothing; the host calls come in through `deps = { hc, exec, readTextFile, home }` (home is the
// herdr home() FUNCTION). It only reads: the two scripts below write no file and run only find, stat, tail, head and jq.
// Every parser is total: a wrong-typed field is null for that field only. Transcript text stays in return values, nowhere else.

export const KEY = "claude";
export const NAME = "Claude Code";
export const WINDOW_BYTES = 4194304;
export const WINDOW_MAX = 67108864;
export const RESULT_MAX = 65536;
export const META_MAX = 65536;
export const STEP_KEYS = ["description", "file_path", "pattern", "command", "query", "prompt"];

const END_BYTES = 262144;
const CUT_BYTES = 262144;
const CUT_LOOKS = 100;
const LIST_TIMEOUT = 5000;
const READ_TIMEOUT = 20000;
const PGREP_TIMEOUT = 3000;
const CHILDREN_MAX = 8;
const SESSION_ID = /^[A-Za-z0-9-]{1,64}$/;
const AGENT_ID = /^[A-Za-z0-9_-]{1,64}$/;
const TITLE_MAX = 200;
const MODEL_MAX = 120;
const NO_MODEL = "<synthetic>"; // the model of an API-error line (R225)
// The tags of the blocks that Claude Code and the app put in a human message (R215, R224). One pattern for jq and for JavaScript.
const HARNESS_TAG = "</?(system-reminder|artifact-view-context)(?:\\s[^>]*)?>";

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v) => (typeof v === "string" ? v : null);
const whole = (v) => typeof v === "number" && Number.isInteger(v) && v >= 0;
const pidOf = (v) => typeof v === "number" && Number.isInteger(v) && v > 0;
const parseJson = (text) => {
  if (typeof text !== "string") return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
};

export const matches = (pane) => pane?.program?.key === KEY || pane?.app === "claude-code";

// ---- the session of a pane ----

export const getArgs = (terminal) => ["get", terminal, "--json"];

export function foregroundPid(stdout) {
  const pid = parseJson(stdout)?.foreground?.pid;
  return pidOf(pid) ? pid : null;
}

export const sessionFile = (home, pid) => (typeof home === "string" && pidOf(pid) ? `${home}/.claude/sessions/${pid}.json` : null);

export function parseSession(text) {
  const o = parseJson(text);
  if (!isObject(o)) return { ok: false };
  if (typeof o.sessionId !== "string" || !SESSION_ID.test(o.sessionId)) return { ok: false };
  if (typeof o.startedAt !== "number" || !Number.isFinite(o.startedAt)) return { ok: false };
  return { ok: true, sessionId: o.sessionId, cwd: str(o.cwd), startedAt: o.startedAt, version: str(o.version) };
}

export const projectSlug = (cwd) => (typeof cwd === "string" ? cwd.replace(/[^A-Za-z0-9]/g, "-") : null);

// ---- the list script ----
// $1 = the .claude root, $2 = the slug, $3 = the session id. Every path is absolute (a project folder name starts with a dash).
// Lines (tab separated): D folder; P path of the main transcript (beside the folder of D; with no D, found by the
// session id); T path birth mtime size (one stat for all files); M id meta-json (shell builtins only);
// C id (its transcript ends with the cancel mark); E agent_id at (one per valid end record of the SubagentStop hook, last 256 KiB of the record file, before Z); Z count of M lines.
// The cancel mark: a subagent its parent stopped (TaskStop) gets no finished, no stoppedByUser and no SubagentStop record; the last message
// of its transcript is all it leaves, and one that goes on has later messages. Only an open meta, or one older than its transcript (a
// revive), is looked at, and only the end of the file. sh compares whole seconds with -nt, so most normal ends (the transcript is about
// 0.06 s newer) are left out; one that is not costs a look and changes nothing (rowsOf decides). At most 100 looks: each one starts two programs.
export const LIST_SCRIPT = `r="$1"; s="$2"; i="$3"; n=0; c=0; d=""; t=""
if [ -n "$i" ]; then
  if [ -n "$s" ] && [ -d "$r/projects/$s/$i/subagents" ]; then
    d="$r/projects/$s/$i/subagents"
  else
    for p in "$r"/projects/*/"$i"/subagents; do
      if [ -d "$p" ]; then d="$p"; break; fi
    done
  fi
  if [ -n "$d" ]; then
    t="\${d%/subagents}.jsonl"
  elif [ -n "$s" ] && [ -f "$r/projects/$s/$i.jsonl" ]; then
    t="$r/projects/$s/$i.jsonl"
  else
    for p in "$r"/projects/*/"$i.jsonl"; do
      if [ -f "$p" ]; then t="$p"; break; fi
    done
  fi
  [ -f "$t" ] || t=""
fi
set --
if [ -n "$d" ]; then printf 'D\t%s\\n' "$d"; set -- "$d"; fi
if [ -n "$t" ]; then printf 'P\t%s\\n' "$t"; set -- "$@" "$t"; fi
if [ "$#" -gt 0 ]; then
  /usr/bin/find "$@" -maxdepth 1 -type f \\( -name 'agent-*.meta.json' -o -name 'agent-*.jsonl' -o -name "$i.jsonl" \\) -exec /usr/bin/stat -f 'T\t%N\t%FB\t%Fm\t%z' {} + 2>/dev/null
fi
if [ -n "$d" ]; then
  for f in "$d"/agent-*.meta.json; do
    [ -f "$f" ] || continue
    id="\${f##*/agent-}"
    id="\${id%.meta.json}"
    m=""; big=0
    while IFS= read -r l || [ -n "$l" ]; do
      m="$m$l"
      if [ "\${#m}" -gt ${META_MAX} ]; then big=1; break; fi
    done < "$f" 2>/dev/null
    if [ "$big" = 1 ]; then m=""; fi
    n=$((n+1))
    printf 'M\t%s\t%s\\n' "$id" "$m"
    g="$d/agent-$id.jsonl"
    case "$m" in
      *'"stoppedByUser":true'*) continue ;;
      *'"finished":true'*) [ "$g" -nt "$f" ] || continue ;;
    esac
    [ -s "$g" ] && [ "$c" -lt ${CUT_LOOKS} ] || continue
    c=$((c+1))
    /usr/bin/tail -c ${CUT_BYTES} "$g" 2>/dev/null | /usr/bin/jq -nRr --arg id "$id" '[inputs | (try fromjson catch null) | objects | select(.type == "user" or .type == "assistant")] | last | select(.type == "user") | [.message | objects | .content | (strings, (arrays | .[] | objects | select(.type == "text") | .text | strings))] | select(any(startswith("[Request interrupted by user") and endswith("]") and length < 80)) | "C\\t\\($id)"' 2>/dev/null
  done
fi
e="$HOME/.local/state/slate-herdr/subagents/$i.jsonl"
if [ -n "$i" ] && [ "\${i#*/}" = "$i" ] && [ -f "$e" ]; then
  sz=$(/usr/bin/stat -f %z "$e" 2>/dev/null); k=0
  if [ "\${sz:-0}" -gt ${END_BYTES} ]; then k=1; fi
  /usr/bin/tail -c "$((${END_BYTES} + k))" "$e" 2>/dev/null | /usr/bin/jq -nRr --argjson k "$k" '[inputs] | .[$k:][] | (try fromjson catch null) | select(type == "object") | select((.agent_id | type == "string") and (.agent_id | test("^[A-Za-z0-9_-]{1,64}$")) and (.agent_id | contains("\\n") | not) and (.at | type == "number") and (.at > 0) and (.at == (.at | floor))) | "E\\t\\(.agent_id)\\t\\(.at)"' 2>/dev/null
fi
printf 'Z\t%s\\n' "$n"
`;

const metaOf = (text) => {
  const o = parseJson(text);
  if (!isObject(o)) return null;
  return {
    type: str(o.agentType), description: str(o.description), model: str(o.model),
    depth: typeof o.spawnDepth === "number" && Number.isFinite(o.spawnDepth) ? o.spawnDepth : null,
    parent: str(o.parentAgentId), finished: o.finished === true, stopped: o.stoppedByUser === true, toolUseId: str(o.toolUseId),
  };
};
const ms = (seconds) => { const n = Number(seconds); return Number.isFinite(n) ? Math.round(n * 1000) : null; };

export function parseList(stdout) {
  const out = { complete: false, dir: null, main: null, items: [], ends: new Map(), cuts: new Set() };
  if (typeof stdout !== "string") return out;
  const files = new Map();
  const metas = [];
  let count = null;
  let main = null;
  for (const line of stdout.split("\n")) {
    const f = line.split("\t");
    if (f[0] === "D" && f.length >= 2 && out.dir === null && f[1] !== "") out.dir = f.slice(1).join("\t");
    else if (f[0] === "P" && f.length >= 2 && main === null && f[1] !== "") main = f.slice(1).join("\t");
    else if (f[0] === "T" && f.length >= 5) files.set(f.slice(1, f.length - 3).join("\t"), { born: ms(f[f.length - 3]), mtime: ms(f[f.length - 2]), size: whole(Number(f[f.length - 1])) ? Number(f[f.length - 1]) : null });
    else if (f[0] === "M" && f.length >= 2) metas.push({ id: f[1], json: f.slice(2).join("\t") });
    else if (f[0] === "E" && f.length === 3 && AGENT_ID.test(f[1]) && /^\d{1,16}$/.test(f[2]) && Number(f[2]) > 0) out.ends.set(f[1], Math.max(out.ends.get(f[1]) ?? 0, Number(f[2])));
    else if (f[0] === "C" && f.length === 2 && AGENT_ID.test(f[1])) out.cuts.add(f[1]);
    else if (f[0] === "Z" && f.length === 2) count = /^\d+$/.test(f[1]) ? Number(f[1]) : NaN;
  }
  out.complete = count !== null && count === metas.length;
  if (main !== null) {
    const time = files.get(main);
    out.main = { file: main, bornMs: time?.born ?? null, mtimeMs: time?.mtime ?? null, size: time?.size ?? null };
  }
  for (const m of metas) {
    if (!AGENT_ID.test(m.id)) continue;
    const base = out.dir === null ? null : `${out.dir}/agent-${m.id}`;
    const meta = base === null ? null : files.get(`${base}.meta.json`) ?? null;
    const log = base === null ? null : files.get(`${base}.jsonl`) ?? null;
    out.items.push({ id: m.id, meta: metaOf(m.json), bornMs: meta?.born ?? null, metaMs: meta?.mtime ?? null, logMs: log?.mtime ?? null, size: log?.size ?? null });
  }
  return out;
}

export const listArgs = ({ home, slug, sessionId }) => ["/bin/sh", ["-c", LIST_SCRIPT, "sh", `${home}/.claude`, slug ?? "", sessionId]];

// ---- the read script ----
// $1 = file, $2 = offset in bytes, $3 = window in bytes. The window is cut from the offset; "\\n@@" is appended so that jq can tell a
// whole last line from a half-written one: the last two raw lines are the sentinel and either the empty line after a final newline or the
// half line. One JSON object per output line: a (assistant), u (tool result), z (last: e = end of the last line that parsed).
// A file that is not a subagent transcript (known from its path) also gives h (a user line that is not a tool result, isMeta, a compact summary
// or of another origin than a person; o = 1 when origin says "human", 0 with no origin) and t (the title). User text of a subagent transcript, and
// any text of the lines left out, never leaves the script. Harness blocks are cut out before the text is cut to its limit: `strip` is the same rule as withoutBlocks below.
export const READ_SCRIPT = `[ -r "$1" ] || exit 66
f="\${1%/*}"; f="\${f##*/}/\${1##*/}"; m=true
case "$f" in
  subagents/agent-*.jsonl) m=false ;;
esac
{ /usr/bin/tail -c "+$(($2 + 1))" "$1" | /usr/bin/head -c "$3"; printf '\\n@@'; } | /usr/bin/jq -nRc --argjson main "$m" '
def sk: ${JSON.stringify(STEP_KEYS)};
def stepx: ((((.input | objects) // {}) as $o | [sk[] as $k | $o[$k]? | strings] | (.[0] // "")) | .[0:640]);
def itm:
  if .type == "tool_use" then
    {s: .id, n: .name, x: stepx}
    + ((.input | objects | [.file_path, .notebook_path | strings] | .[0] | strings | {p: .[0:640]}) // {})
    + (if .name == "Agent" or .name == "Task" then ((.input | objects | .prompt | strings | {q: .[0:${RESULT_MAX}]}) // {}) else {} end)
    + (if .name == "SubagentHandback" then ((.input | objects | .message | strings | {h: .[0:${RESULT_MAX}]}) // {}) else {} end)
  elif .type == "text" then ((.text | strings | {t: .[0:${RESULT_MAX}]}) // empty)
  else empty end;
def stamp: ((.timestamp | strings) // null);
def strip:
  . as $x
  | reduce (match(${JSON.stringify(HARNESS_TAG)}; "g") | {s: .offset, e: (.offset + .length), end: (.string | startswith("</")), n: .captures[0].string}) as $g ({out: "", at: 0, n: null, d: 0};
      if .n == null then (.out += $x[.at:$g.s]) | .at = $g.e | (if $g.end then . else .n = $g.n | .d = 1 end)
      elif $g.n == .n then .at = $g.e | .d += (if $g.end then -1 else 1 end) | (if .d == 0 then .n = null else . end)
      else . end)
  | .out + (if .n == null then $x[.at:] else "" end)
  | sub("\\\\A\\\\s+"; "");
def said($e):
  select(.isMeta != true and .isCompactSummary != true)
  | (if .origin == null then 0 elif (.origin | objects | .kind) == "human" then 1 else empty end) as $o
  | (.message | objects | .content) as $c
  | ([$c | strings, (arrays | .[] | objects | select(.type == "text") | .text | strings)] | join("\\n") | strip | .[0:${RESULT_MAX}]) as $x
  | ([$c | arrays | .[] | objects | select(.type == "image")] | length > 0) as $i
  | if $x == "" and ($i | not) then empty else {k: "h", e: $e, t: stamp, o: $o, x: $x, i: $i} end;
def proj($e):
  if .type == "assistant" then
    (((.message | objects) // {}) as $m
    | {k: "a", e: $e, t: stamp, id: (($m.id | strings) // null),
       u: (($m.usage | objects | [.input_tokens, .cache_creation_input_tokens, .cache_read_input_tokens, .output_tokens]) // null),
       c: [($m.content | arrays | .[] | objects | itm)]}
      + (($m.model | strings | {m: .[0:${MODEL_MAX}]}) // {}))
  elif .type == "user" then
    ([(.message | objects | .content | arrays | .[] | objects | select(.type == "tool_result") | {id: .tool_use_id, err: (.is_error == true)})] as $r
    | if ($r | length) > 0 then {k: "u", e: $e, t: stamp, r: $r} elif $main then said($e) else empty end)
  elif $main and .type == "ai-title" then
    (.aiTitle | strings | {k: "t", e: $e, x: .[0:${TITLE_MAX}]})
  else empty end;
[inputs] as $raw
| ($raw[0:-2]) as $lines
| foreach ($lines[], null) as $l ({e: 0, ok: 0, n: 0, r: []};
    if $l == null then .r = []
    else ((.e + ($l | utf8bytelength) + 1) as $e
      | ($l | try fromjson catch null) as $j
      | .e = $e | .n += 1
      | if ($j | type) == "object" then .ok = $e | .r = [$j | proj($e)] else .r = [] end)
    end;
    if $l == null then {k: "z", e: .ok, n: .n} else .r[] end)
'
`;

/** @param {{ file?: string, offset?: number, window?: number }} [read] */
export const readArgs = ({ file, offset, window } = {}) => (typeof file === "string" && whole(offset) && whole(window) ? ["/bin/sh", ["-c", READ_SCRIPT, "sh", file, String(offset), String(window)]] : null);

export function parseChunk(stdout) {
  const out = { complete: false, consumed: 0, lines: 0, records: [] };
  if (typeof stdout !== "string") return out;
  for (const line of stdout.split("\n")) {
    if (!line.startsWith("{")) continue;
    const r = parseJson(line);
    if (!isObject(r)) continue;
    if (r.k === "a" || r.k === "u" || r.k === "h" || r.k === "t") out.records.push(r);
    else if (r.k === "z" && whole(r.e)) { out.complete = true; out.consumed = r.e; out.lines = whole(r.n) ? r.n : 0; }
  }
  return out;
}

// A text without its harness blocks. Only the tags of the outer block's own name move the depth, so a block that names the other tag still ends.
// A block that never closes goes to the end of the text; a closing tag with no block is dropped.
function withoutBlocks(text) {
  let out = "";
  let from = 0;
  let open = null;
  let depth = 0;
  for (const tag of text.matchAll(new RegExp(HARNESS_TAG, "g"))) {
    const closes = tag[0].startsWith("</");
    if (open === null) {
      out += text.slice(from, tag.index);
      if (!closes) { open = tag[1]; depth = 1; }
    } else if (tag[1] === open) {
      depth += closes ? -1 : 1;
      if (depth === 0) open = null;
    } else continue;
    from = tag.index + tag[0].length;
  }
  return open === null ? out + text.slice(from) : out;
}

const TAG = /^<\/?[A-Za-z][\w:-]*(?:[\s/>]|$)/;

// The turn that a human message opens (G1, OD-AG-5), or null. The script gives facts; what a turn is, is decided here only.
/** @returns {{ text: string, image: boolean, command: boolean } | null} */
export function turnOf(record) {
  if (!isObject(record) || record.k !== "h" || typeof record.x !== "string") return null;
  const text = withoutBlocks(record.x).trim();
  if (text.startsWith("<bash-input>")) return null;
  if (record.o !== 1) {
    if (text.startsWith("<command-name>")) {
      const name = text.match(/^<command-name>([^]*?)<\/command-name>/)?.[1].trim() ?? "";
      const args = text.match(/<command-args>([^]*?)(?:<\/command-args>|$)/)?.[1].trim() ?? "";
      return name === "" ? null : { text: `${name.startsWith("/") ? "" : "/"}${name}${args === "" ? "" : ` ${args}`}`, image: false, command: true };
    }
    if (text.startsWith("[Request interrupted by user") || TAG.test(text)) return null;
  }
  if (text === "" && record.i !== true) return null;
  return { text, image: record.i === true, command: false };
}

const turnKey = (atMs, text) => `${atMs}\n${text}`;

// `talk` = { turns, title, model } is there only when a record gave one of them (R192).
export const emptyDetail = () => ({ offset: 0, rev: 0, steps: [], usage: {}, handback: null, text: null, firstMs: null, lastMs: null, failed: false });

const timeOf = (t) => { const n = typeof t === "string" ? Date.parse(t) : NaN; return Number.isFinite(n) ? n : null; };
const sameUsage = (a, b) => Array.isArray(a) && a.length === b.length && a.every((x, i) => x === b[i]);

export function applyChunk(detail, chunk) {
  if (!chunk?.complete || !isObject(detail)) return detail;
  const consumed = whole(chunk.consumed) ? chunk.consumed : 0;
  const records = Array.isArray(chunk.records) ? chunk.records : [];
  const steps = detail.steps.slice();
  const at = new Map(steps.map((s, i) => [s.id, i]));
  let usage = detail.usage;
  let handback = detail.handback;
  let text = detail.text;
  let firstMs = detail.firstMs;
  let lastMs = detail.lastMs;
  let changed = consumed > 0 || detail.failed === true;
  const kept = isObject(detail.talk) ? detail.talk : null;
  const turns = Array.isArray(kept?.turns) ? kept.turns.slice() : [];
  const known = new Set(turns.map((turn) => turnKey(turn.atMs, turn.text)));
  let title = kept?.title ?? null;
  let model = kept?.model ?? null;
  for (const r of records) {
    if (!isObject(r)) continue;
    const atMs = timeOf(r.t);
    if (atMs !== null) {
      if (firstMs === null || atMs < firstMs) { firstMs = atMs; changed = true; }
      if (lastMs === null || atMs > lastMs) { lastMs = atMs; changed = true; }
    }
    if (r.k === "h") {
      const turn = turnOf(r);
      if (turn === null || known.has(turnKey(atMs, turn.text))) continue;
      known.add(turnKey(atMs, turn.text));
      turns.push({ at: steps.length, atMs, ...turn, replies: 0 });
      changed = true;
    } else if (r.k === "t") {
      if (typeof r.x === "string" && r.x.trim() !== "" && r.x !== title) { title = r.x; changed = true; }
    } else if (r.k === "a") {
      if (typeof r.m === "string" && r.m !== NO_MODEL && r.m !== model) { model = r.m; changed = true; }
      if (turns.length > 0) {
        const last = turns[turns.length - 1];
        turns[turns.length - 1] = { ...last, replies: last.replies + 1 };
        changed = true;
      }
      if (typeof r.id === "string" && Array.isArray(r.u) && r.u.length === 4 && !sameUsage(usage[r.id], r.u)) {
        usage = { ...usage, [r.id]: r.u.slice() };
        changed = true;
      }
      for (const item of Array.isArray(r.c) ? r.c : []) {
        if (!isObject(item)) continue;
        if (typeof item.t === "string") { if (item.t !== text) { text = item.t; changed = true; } continue; }
        if (typeof item.s !== "string" || typeof item.n !== "string") continue;
        if (typeof item.h === "string" && item.h !== handback) { handback = item.h; changed = true; }
        if (at.has(item.s)) continue;
        at.set(item.s, steps.length);
        steps.push({ id: item.s, tool: item.n, text: typeof item.x === "string" ? item.x : "", atMs, doneMs: null, done: false, failed: false, ...(typeof item.p === "string" ? { path: item.p } : {}), ...(typeof item.q === "string" ? { ask: item.q } : {}) });
        changed = true;
      }
    } else if (r.k === "u") {
      for (const res of Array.isArray(r.r) ? r.r : []) {
        const i = isObject(res) && typeof res.id === "string" ? at.get(res.id) : undefined;
        if (i === undefined) continue;
        const failed = res.err === true;
        if (steps[i].done && steps[i].failed === failed) continue;
        steps[i] = { ...steps[i], doneMs: atMs, done: true, failed };
        changed = true;
      }
    }
  }
  if (!changed) return detail;
  const talk = kept !== null || turns.length > 0 || title !== null || model !== null ? { talk: { turns, title, model } } : {};
  return { offset: detail.offset + consumed, rev: detail.rev + 1, steps, usage, handback, text, firstMs, lastMs, failed: false, ...talk };
}

// ---- files ----

export function transcriptFile(dir, id) {
  if (typeof dir !== "string" || typeof id !== "string" || !AGENT_ID.test(id)) return null;
  if (!dir.startsWith("/") || !dir.endsWith("/subagents") || dir.length <= "/subagents".length || dir.includes("\0") || dir.split("/").includes("..")) return null;
  return `${dir}/agent-${id}.jsonl`;
}

// The path of a main transcript of this home as it came, or null: <home>/.claude/projects/<slug>/<sessionId>.jsonl and nothing else (R193).
export function mainFile(home, file) {
  if (typeof home !== "string" || !home.startsWith("/") || typeof file !== "string") return null;
  const root = `${home}/.claude/projects/`;
  if (!file.startsWith(root) || !file.endsWith(".jsonl") || /\p{Cc}/u.test(file)) return null;
  if (file.split("/").some((part) => part === ".." || part === ".")) return null;
  const parts = file.slice(root.length).split("/");
  return parts.length === 2 && parts[0] !== "" && SESSION_ID.test(parts[1].slice(0, -".jsonl".length)) ? file : null;
}

export const openArgs = (file) => ["/usr/bin/open", ["-t", file]];

// ---- the host calls ----

async function children(pid, deps) {
  try {
    const r = await deps.exec("/usr/bin/pgrep", ["-P", String(pid)], { timeout: PGREP_TIMEOUT });
    if (r?.code !== 0 || typeof r.stdout !== "string") return [];
    return r.stdout.split("\n").map((s) => s.trim()).filter((s) => /^[1-9]\d*$/.test(s)).map(Number).slice(0, CHILDREN_MAX);
  } catch { return []; }
}

const UNREADABLE = Symbol("unreadable");

async function sessionOf(pid, home, deps) {
  const file = sessionFile(home, pid);
  if (file === null) return null;
  try { return await deps.readTextFile(file); } catch { return UNREADABLE; }
}

export async function resolve(terminal, deps) {
  let pid = null;
  try {
    const r = await deps.hc(getArgs(terminal));
    pid = r?.code === 0 ? foregroundPid(r.stdout) : null;
  } catch { pid = null; }
  if (pid === null) return { ok: false, reason: "no-pid" };
  let home = null;
  try { home = deps.home(); } catch { home = null; }
  if (typeof home !== "string" || home === "") return { ok: false, reason: "no-session" };
  let found = pid;
  let text = await sessionOf(pid, home, deps);
  if (text === null) {
    // A wrapper (sh -c '...; claude; ...') owns the pane: Claude is its child or grandchild (R171).
    const first = await children(pid, deps);
    for (const c of first) {
      text = await sessionOf(c, home, deps);
      if (text !== null) { found = c; break; }
    }
    if (text === null) {
      for (const c of first) {
        for (const g of await children(c, deps)) {
          text = await sessionOf(g, home, deps);
          if (text !== null) { found = g; break; }
        }
        if (text !== null) break;
      }
    }
  }
  if (text === null) return { ok: false, reason: "no-session" };
  if (text === UNREADABLE) return { ok: false, reason: "bad-session" };
  const s = parseSession(text);
  if (!s.ok) return { ok: false, reason: "bad-session" };
  return { ok: true, session: { pid: found, sessionId: s.sessionId, cwd: s.cwd, startedAt: s.startedAt, version: s.version, home } };
}

export async function list(session, deps) {
  try {
    const [command, args] = listArgs({ home: session.home, slug: projectSlug(session.cwd), sessionId: session.sessionId });
    const r = await deps.exec(command, args, { timeout: LIST_TIMEOUT });
    if (r?.code !== 0) return { ok: false };
    const parsed = parseList(r.stdout);
    if (!parsed.complete) return { ok: false };
    const main = mainFile(session.home, parsed.main?.file) === null ? null : parsed.main;
    return { ok: true, dir: parsed.dir, items: parsed.items.map((i) => ({ ...i, end: parsed.ends.get(i.id) ?? null, cut: parsed.cuts.has(i.id) })), main };
  } catch { return { ok: false }; }
}

// Windows one after another from the kept offset. A line longer than the window gives no progress: the window doubles (up to WINDOW_MAX).
// `budget` = the windows with progress that this call may read, none = all (R206).
/**
 * @param {{ file: string, detail: any, size: number, alive: () => boolean, budget?: number }} what
 * @param {any} deps
 */
export async function read({ file, detail, size, alive, budget }, deps) {
  let d = detail;
  let left = whole(budget) && budget > 0 ? budget : Infinity;
  let window = WINDOW_BYTES;
  while (left > 0 && d.offset < size && alive()) {
    const args = readArgs({ file, offset: d.offset, window });
    if (args === null) return { ...d, failed: true };
    let r;
    try { r = await deps.exec(args[0], args[1], { timeout: READ_TIMEOUT }); } catch { return { ...d, failed: true }; }
    if (!alive()) return d;
    const chunk = r?.code === 0 ? parseChunk(r.stdout) : null;
    if (!chunk?.complete) return { ...d, failed: true };
    d = applyChunk(d, chunk);
    if (chunk.consumed > 0) { window = WINDOW_BYTES; left -= 1; continue; }
    if (size - d.offset <= window || window >= WINDOW_MAX) break;
    window = Math.min(window * 2, WINDOW_MAX);
  }
  return d;
}

export const claude = { key: KEY, name: NAME, matches, resolve, list, read, transcriptFile, mainFile, openArgs };
