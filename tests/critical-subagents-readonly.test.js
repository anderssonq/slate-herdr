// AC-SUB-18 [critical: privacy], AC-SUB-14 [critical: access] and rule S8 (spec sections 4 and 6, plan SUB.7, rulings R162, R171 (1), R172 (1)):
//   18  The Subagents mods only read. No write, delete, network call, console call or browser store exists in the mod, in lib/subagents*.js or
//       in the rail copies; setShared names only the allowed keys; the two constant shell scripts redirect to no file and run no program outside
//       find, stat, tail, head, jq and shell builtins; the programs the mods may run are `hc get`, `/bin/sh` with LIST_SCRIPT or READ_SCRIPT,
//       `/usr/bin/open -t <path>` and `/usr/bin/pgrep -P <pid>` (R171 (1)). Transcript text (tool inputs, tool outputs, text blocks, handbacks,
//       user prompts) is in no shared value, no notice, no run() call, no file and no clipboard write other than an explicit "Copy result" press.
//   14  "Open transcript" runs exactly `/usr/bin/open -t <dir>/agent-<id>.jsonl`; the path is one argument; an id with `/`, `..` or a space gives
//       no call; a nonzero exit says "The transcript file is gone".
// Proved at run time (every flow of both mods over a fixture with marker strings, the real /bin/sh through tests/support/subagents-kit.js) and
// by a source scan. Each scan or guard has a CONTROL test that runs it once against a planted fault (made here, with no product code), so a
// scan that matches nothing cannot pass silently. R172 (1): `hc(["get", <terminal>, "--json"])`. Fixture homes come from the kit only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync, mkdtempSync, symlinkSync, writeFileSync, rmSync } from "node:fs";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import { join, isAbsolute, basename } from "node:path";
import { fileURLToPath } from "node:url";
import { statusArgs } from "../mods/sh-rail/badge.js";
import { fixture, deps, stage, mountSubagents, mountRail, pane, assistant, toolUse, textBlock, handback, toolResult, userText, blob, SIX } from "./support/subagents-kit.js";

const root = new URL("../", import.meta.url);
const ROOT = fileURLToPath(root);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

// ---- the source scan ----

const ALLOWED_PROGRAMS = new Set(["find", "stat", "tail", "head", "jq"]);
const ALLOWED_PATHS = new Set(["/bin/sh", "/usr/bin/open", "/usr/bin/pgrep", "/usr/bin/jq", "/usr/bin/stat", "/usr/bin/find", "/usr/bin/tail", "/usr/bin/head"]);

// The code of a source text: comments dropped, strings kept, regex literals dropped (a regex is recognised after an operator, "(", ",", "=",
// "return" and the like, as the language does; a quote inside one can no longer open a string).
const REGEX_AFTER = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
export function codeOf(text) {
  let out = "", q = null, i = 0;
  const prev = () => { const t = out.trimEnd(); if (/(?:\+\+|--)$/.test(t)) return ")"; const w = t.match(/[A-Za-z_$][\w$]*$/); return w && /^(?:return|typeof|case|in|of|delete|void|throw|yield|await|else|do)$/.test(w[0]) ? "" : t.slice(-1); };
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (q) {
      out += c;
      if (c === "\\") { out += text[i + 1] ?? ""; i += 2; continue; }
      if (c === q) q = null;
      i++;
      continue;
    }
    if (c === "/" && n === "/") { while (i < text.length && text[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") { const e = text.indexOf("*/", i + 2); i = e < 0 ? text.length : e + 2; out += " "; continue; }
    if (c === "/" && REGEX_AFTER.has(prev())) {
      let j = i + 1, inClass = false;
      for (; j < text.length && text[j] !== "\n"; j++) {
        if (text[j] === "\\") { j++; continue; }
        if (text[j] === "[") inClass = true;
        else if (text[j] === "]") inClass = false;
        else if (text[j] === "/" && !inClass) break;
      }
      if (text[j] === "/") { j++; while (/[a-z]/.test(text[j] ?? "")) j++; out += "0"; i = j; continue; }
    }
    if (c === '"' || c === "'" || c === "`") q = c;
    out += c;
    i++;
  }
  return out;
}

// Every module a mod may import: the Herdr runtime and a file of its own folder. Anything else (fs/promises, net, websocket, process, os) is a fault.
const IMPORT_OK = /^(?:herdr|gpui-kit|gpui-base|\.\/[\w-]+\.js)$/;
function importFaults(code) {
  const faults = [];
  for (const m of code.matchAll(/^\s*(?:import|export)\b[^;"'`]*?(?<![\w"'`])from\s*(["'`])([^"'`]*)\1/gm)) if (!IMPORT_OK.test(m[2])) faults.push(`an import of ${m[2]}`);
  for (const m of code.matchAll(/\bimport\s*(["'`])([^"'`]*)\1/g)) if (!IMPORT_OK.test(m[2])) faults.push(`an import of ${m[2]}`);
  if (/\bimport\s*\(/.test(code)) faults.push("a dynamic import");
  if (/\brequire\s*\(/.test(code)) faults.push("a require call");
  return faults;
}

const FORBIDDEN = [
  ["a file write", /\b(?:writeTextFile|writeFile(?:Sync)?|appendFile(?:Sync)?|createWriteStream|unlink(?:Sync)?|rmSync|renameSync|mkdirSync|copyFile(?:Sync)?|truncateSync)\b/],
  ["a network call", /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b|\bsendBeacon\b|\bhttps?:\/\//],
  ["a console call", /\bconsole\s*\./],
  ["a browser store", /\b(?:localStorage|sessionStorage|indexedDB)\b|document\s*\.\s*cookie/],
  ["a write program", /["'`](?:mv|rm|cp|touch|mkdir|ln|chmod|trash|tee|dd|curl|wget)["'`]/],
  ["an hc call that is not get", /\bhc\s*\(\s*\[\s*["'`](?!get["'`])/],
];

// Faults of one source text. `strict: false` skips the file-write rule (the rail's own glass code writes a stylesheet, outside this feature).
export function sourceFaults(text, { strict = true } = {}) {
  const code = codeOf(text);
  const faults = importFaults(code);
  for (const [what, re] of FORBIDDEN) {
    if (!strict && what === "a file write") continue;
    const m = code.match(re);
    if (m) faults.push(`${what}: ${m[0]}`);
  }
  for (const m of code.matchAll(/["'`](\/(?:usr\/(?:local\/)?)?s?bin\/[\w.-]+)/g)) if (!ALLOWED_PATHS.has(m[1])) faults.push(`a program that is not allowed: ${m[1]}`);
  return faults;
}

// The first argument of every setShared( call, with the place of the call.
function setSharedArgs(code) {
  const out = [];
  for (const m of code.matchAll(/\bsetShared\s*\(/g)) {
    let i = m.index + m[0].length, depth = 0, q = null, arg = "";
    for (; i < code.length; i++) {
      const c = code[i];
      if (q) { arg += c; if (c === "\\") { arg += code[++i] ?? ""; continue; } if (c === q) q = null; continue; }
      if (c === '"' || c === "'" || c === "`") { q = c; arg += c; continue; }
      if ("([{".includes(c)) depth++;
      if (")]}".includes(c)) { if (depth === 0) break; depth--; }
      if (c === "," && depth === 0) break;
      arg += c;
    }
    out.push({ arg: arg.replace(/\s+/g, ""), at: m.index });
  }
  return out;
}

// A first argument is allowed when it matches a pattern, or is a name whose nearest binding (const, let or var) before the call matches one.
export function setSharedFaults(text, allowed) {
  const code = codeOf(text);
  const ok = (a) => allowed.some((re) => re.test(a));
  const faults = [];
  for (const { arg: a, at } of setSharedArgs(code)) {
    if (ok(a)) continue;
    let bound = null;
    if (/^[A-Za-z_$][\w$]*$/.test(a)) for (const m of code.slice(0, at).matchAll(new RegExp(`\\b(?:const|let|var)\\s+${a}\\s*=\\s*([^;\\n]+)`, "g"))) bound = m[1];
    if (bound !== null && ok(bound.replace(/\s+/g, ""))) continue;
    faults.push(`setShared(${a}, ...)`);
  }
  return faults;
}

const MODULE_KEYS = [/^sectionsKey\(["']subagents["']\)$/, /^["']slate-herdr\.sections\.subagents["']$/, /^FULL_KEY$/];
const RAIL_KEYS = [/^FULL_KEY$/, /^RAIL_ORDER_KEY$/, /^["']slate-herdr\.rail-order["']$/];

const jsIn = (rel) => (existsSync(join(ROOT, rel)) ? readdirSync(join(ROOT, rel)).filter((f) => f.endsWith(".js")).map((f) => `${rel}/${f}`) : []);
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const MOD = () => jsIn("mods/sh-subagents");
const LIB = () => jsIn("lib").filter((f) => /^lib\/subagents[^/]*\.js$/.test(f));
const RAIL_COPIES = ["mods/sh-rail/subagents.js", "mods/sh-rail/subagents-claude.js"];
const RAIL_MAIN = "mods/sh-rail/main.js";

// ---- the script scan ----

// Drops the inside of '...' and "..." (a quoted word is data); a $( ) inside double quotes is code and is scanned too.
export function unquote(script) {
  let out = "", q = null;
  for (let i = 0; i < script.length; i++) {
    const c = script[i];
    if (q) {
      if (q === '"' && c === "\\") { i++; continue; }
      if (q === '"' && c === "$" && script[i + 1] === "(" && script[i + 2] === "(") {
        let depth = 2, j = i + 3;
        for (; j < script.length && depth > 0; j++) { if (script[j] === "(") depth++; if (script[j] === ")") depth--; }
        out += "0";
        i = j - 1;
        continue;
      }
      if (q === '"' && c === "$" && script[i + 1] === "(") {
        let depth = 1, j = i + 2;
        for (; j < script.length && depth > 0; j++) { if (script[j] === "(") depth++; if (script[j] === ")") depth--; }
        out += ` ; ${unquote(script.slice(i + 2, j - 1))} ; `;
        i = j - 1;
        continue;
      }
      if (c === q) { q = null; out += '"'; }
      continue;
    }
    if (c === "'" || c === '"') { q = c; out += '"'; continue; }
    out += c;
  }
  return out;
}

// Drops a # comment (outside quotes; a # starts one at the start of a word only, so ${#x} and $# stay code).
export function stripShellComments(script) {
  let out = "", q = null;
  for (let i = 0; i < script.length; i++) {
    const c = script[i];
    if (q) { out += c; if (q === '"' && c === "\\") { out += script[++i] ?? ""; continue; } if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; out += c; continue; }
    if (c === "#" && (i === 0 || /[\s;|&(]/.test(script[i - 1]))) { while (i < script.length && script[i] !== "\n") i++; out += "\n"; continue; }
    out += c;
  }
  return out;
}

const BUILTINS = new Set(["read", "printf", "echo", "test", "[", "[[", "set", "shift", "exit", "return", "break", "continue", "local", "true", "false", ":", "wait", "export", "unset", "readonly", "let", "getopts"]);
const KEYWORDS = new Set(["if", "then", "else", "elif", "fi", "while", "until", "do", "done", "esac", "!", "time", "{", "}"]);

// Faults of a shell script: a redirection to anything but /dev/null or a descriptor; a command word (line start, after ; | && || $( ( do then else)
// that is neither a shell builtin nor find, stat, tail, head or jq (an absolute path only in /usr/bin or /bin); a path outside those; find actions
// that write or run another program.
export function scriptFaults(script) {
  const bare = unquote(stripShellComments(script)).replace(/\$\(\([^]*?\)\)/g, "0").replace(/\$\{[^}]*\}/g, "VAR").replace(/\{\}/g, "BR").replace(/\\[()]/g, " ");
  const faults = [];
  for (const m of bare.matchAll(/\d*>[>|]?\s*(?!&)([^\s;|&)]+)/g)) if (m[1] !== "/dev/null") faults.push(`redirection to ${m[1]}`);
  const noPatterns = bare.replace(/(^|\n|;;|\bin)(\s*)[^\s()|;]+(?:\|[^\s()|;]+)*\)/g, "$1$2;").replace(/\b[A-Za-z_]\w*\s*\(\s*\)/g, ";").replace(/\d*>&\d*-?/g, " ");
  for (const statement of noPatterns.split(/\|\||&&|[;|&\n(){}`]|\$\(/)) {
    const tokens = statement.trim().split(/\s+/).filter((t) => t && t !== '"');
    if (["for", "case", "select"].includes(tokens[0])) continue;
    while (tokens.length && (KEYWORDS.has(tokens[0]) || /^[A-Za-z_]\w*=/.test(tokens[0]) || /^\d*[<>]/.test(tokens[0]))) {
      const bareOp = /^\d*[<>]+$/.test(tokens[0]);
      tokens.shift();
      if (bareOp) tokens.shift();
    }
    if (!tokens.length) continue;
    const word = tokens[0];
    const name = basename(word);
    const program = word.includes("/") ? /^\/(?:usr\/)?bin\/[\w.-]+$/.test(word) && ALLOWED_PROGRAMS.has(name) : ALLOWED_PROGRAMS.has(word);
    if (!program && !BUILTINS.has(word)) faults.push(`command ${word}`);
  }
  const words = bare.match(/[^\s;|&()<>{}`$]+/g) ?? [];
  words.forEach((word, i) => {
    if (/^-(?:delete|fprint0?|fprintf|fls|ok|okdir|execdir)$/.test(word)) faults.push(`find action ${word}`);
    if (word === "-exec" && !ALLOWED_PROGRAMS.has(basename(words[i + 1] ?? ""))) faults.push(`find -exec ${words[i + 1]}`);
    if (word.startsWith("/") && word !== "/dev/null" && !(/^\/(?:usr\/)?bin\//.test(word) && ALLOWED_PROGRAMS.has(basename(word)))) faults.push(`path ${word}`);
  });
  return [...new Set(faults)];
}

// Runs a script for real with a PATH that holds only the allowed programs: a program by name that is not one of them says "not found".
export async function runtimeRun(script, args, home) {
  const shim = mkdtempSync(join(tmpdir(), "subagents-path-"));
  try {
    for (const name of ALLOWED_PROGRAMS) {
      const real = [`/usr/bin/${name}`, `/bin/${name}`, `/opt/homebrew/bin/${name}`].find((p) => existsSync(p));
      if (!real) throw new Error(`${name} is missing on this Mac`);
      symlinkSync(real, join(shim, name));
    }
    return await new Promise((resolve) => {
      const child = execFile("/bin/sh", ["-c", script, "sh", ...args], { env: { HOME: home, PATH: shim }, maxBuffer: 64 * 1048576 }, (err, stdout, stderr) => {
        resolve({ code: err ? (typeof err.code === "number" ? err.code : 1) : 0, stdout, stderr, notFound: /not found/i.test(stderr) });
      });
      child.stdin?.end();
    });
  } finally { rmSync(shim, { recursive: true, force: true }); }
}

// ---- the shape of every host call ----

// A fault of one exec call (null when it is one of the allowed shapes). `S` = { LIST_SCRIPT, READ_SCRIPT }.
// `gitArgs` = the argv lists the rail's existing Changes badge may run with `git` (statusArgs of badge.js); no other git call is allowed.
export function execFault(call, S, gitArgs = []) {
  const { command, args, options } = call;
  if (options?.on != null) return "exec on another machine";
  if (command === "git") return gitArgs.some((a) => JSON.stringify(a) === JSON.stringify(args)) ? null : `git with ${JSON.stringify(args)}`;
  if (command === "/bin/sh") {
    if (!Array.isArray(args) || args.length !== 6 || args[0] !== "-c" || args[2] !== "sh") return `/bin/sh with ${JSON.stringify(args).slice(0, 80)}`;
    return args[1] === S.LIST_SCRIPT || args[1] === S.READ_SCRIPT ? null : "/bin/sh with a script that is not constant";
  }
  if (command === "/usr/bin/open") {
    const ok = Array.isArray(args) && args.length === 2 && args[0] === "-t" && typeof args[1] === "string" && isAbsolute(args[1])
      && !args[1].split("/").includes("..") && /\/subagents\/agent-[A-Za-z0-9_-]{1,64}\.jsonl$/.test(args[1]);
    return ok ? null : `open with ${JSON.stringify(args)}`;
  }
  if (command === "/usr/bin/pgrep") {
    return Array.isArray(args) && args.length === 2 && args[0] === "-P" && /^[1-9]\d*$/.test(args[1]) ? null : `pgrep with ${JSON.stringify(args)}`;
  }
  return `program ${JSON.stringify(command)}`;
}
export const hcFault = (args) => (Array.isArray(args) && args.length === 3 && args[0] === "get" && typeof args[1] === "string" && args[2] === "--json" ? null : `hc ${JSON.stringify(args)}`);
const leaks = (surface, markers) => markers.filter((m) => JSON.stringify(surface ?? null).includes(m));

// ---- controls (each guard is run once against a planted fault; nothing here depends on the product code) ----

test("control: the source scan finds a planted write, network call, console call, browser store, program and non-get hc", () => {
  const plant = (line) => sourceFaults(`export const f = async () => {\n  ${line}\n};\n`, { strict: true });
  for (const line of [
    'await writeTextFile("/fakehome/x", "y");', 'fetch("/x");', 'new WebSocket("wss://x");', 'console.log(1);', 'localStorage.setItem("a", "b");',
    'exec("/bin/rm", ["x"]);', 'exec("/usr/bin/curl", []);', 'run(["rm", "x"]);', 'hc(["run", "t1"]);', 'import { readFileSync } from "node:fs";',
  ]) assert.notDeepEqual(plant(line), [], `not found: ${line}`);
  assert.deepEqual(plant('const a = 1; hc(["get", t, "--json"]); exec("/usr/bin/open", ["-t", f]); exec("/bin/sh", []);'), [], "a clean file has no fault");
  assert.deepEqual(plant("// writeTextFile and console.log in a comment only\n"), [], "a comment is not code");
  assert.notDeepEqual(sourceFaults("const a = 1;\n/* c */ writeTextFile(a);\n"), []);
  assert.deepEqual(sourceFaults("writeTextFile(a);", { strict: false }), [], "the rail's own file may write its stylesheet");
  // A regex literal with a quote in it must not hide the code after it.
  assert.notDeepEqual(sourceFaults("const re = /[\"']/;\nwriteTextFile(a);\n"), [], "a quote inside a regex hid a write");
  assert.notDeepEqual(sourceFaults("x = y.replace(/'/g, \"\"); console.log(x);\n"), []);
  assert.notDeepEqual(sourceFaults("const a = i++ / 2; writeTextFile(x); const b = c / d;\n"), [], "a division after ++ hid a write");
  assert.deepEqual(sourceFaults("const t = a / b; const u = c / d; // writeTextFile\n"), [], "a division is not a regex");
});

test("control: the import scan allows herdr, gpui-kit, gpui-base and ./name.js, and flags fs/promises, net, websocket, process, os, a dynamic import, a require and an export from", () => {
  const clean = 'import { a } from "herdr";\nimport { b } from "gpui-kit";\nimport { c } from "gpui-base";\nimport d from "./ui.js";\nexport { e } from "./sections.js";\n';
  assert.deepEqual(sourceFaults(clean), []);
  assert.deepEqual(sourceFaults('export const label = (t) => "from " + t;\nexport const o = { from: "a" };\nexport const words = ["from another subagent"];\n'), [], "the word from is not an import");
  assert.notDeepEqual(sourceFaults('export const label = (t) => "from " + t;\nimport x from "net";\n'), []);
  assert.notDeepEqual(sourceFaults('import {\n  a,\n} from "os";\n'), [], "a multi-line import");
  for (const line of [
    'import { x } from "fs/promises";', 'import net from "net";', 'import ws from "websocket";', 'import { run } from "process";', 'import os from "os";',
    'const m = await import("./ui.js");', 'const f = require("fs");', 'export { y } from "../lib/other.js";', 'import "side-effect";', 'import { z } from "node:fs";', 'export * from "child_process";',
  ]) assert.notDeepEqual(sourceFaults(line + "\n"), [], `not found: ${line}`);
});

test("control: the setShared scan flags a planted key and a planted name, and accepts the allowed ones", () => {
  assert.deepEqual(setSharedFaults('setShared(sectionsKey("subagents"), next);', MODULE_KEYS), []);
  assert.deepEqual(setSharedFaults('const KEY = sectionsKey("subagents");\nsetShared(KEY, next);', MODULE_KEYS), []);
  assert.deepEqual(setSharedFaults("setShared(RAIL_ORDER_KEY, ids);", RAIL_KEYS), []);
  assert.notDeepEqual(setSharedFaults('setShared("slate-herdr.transcript", text);', MODULE_KEYS), []);
  assert.notDeepEqual(setSharedFaults('setShared(sectionsKey("git"), x);', MODULE_KEYS), []);
  assert.notDeepEqual(setSharedFaults('const K = "other";\nsetShared(K, x);', MODULE_KEYS), []);
  assert.notDeepEqual(setSharedFaults('setShared(sectionsKey("subagents"), x);', RAIL_KEYS), [], "the rail never writes the module record");
  assert.notDeepEqual(setSharedFaults("setShared(key(a, b), x);", MODULE_KEYS), []);
  // The binding nearest before the call counts, not the first one in the file.
  assert.notDeepEqual(setSharedFaults('const K = sectionsKey("subagents");\nfunction f() { const K = "other"; setShared(K, x); }', MODULE_KEYS), [], "an earlier good binding hid a later bad one");
  assert.deepEqual(setSharedFaults('const K = "other";\nfunction f() { const K = sectionsKey("subagents"); setShared(K, x); }', MODULE_KEYS), []);
});

test("control: the script scan flags a planted redirection, program, absolute path and find action; a clean script has none", () => {
  const clean = '# open the folder, then list what is there\nfind "$1" -maxdepth 2 -name "agent-*.meta.json" -exec /usr/bin/stat -f "%N" {} + 2>/dev/null\nwhile IFS= read -r l; do echo "$l"; done < "$2"\nn=$((n+1)); echo "${#l} $# ${l}"\ncase "$l" in\n  *.json|*.jsonl) echo ok ;;\n  *) : ;;\nesac\nif [ -z "$l" ]; then exit 0; fi\nhead -c "$3" | /usr/bin/jq -Rc \'.a > 1\' ; echo Z >&2';
  assert.deepEqual(scriptFaults(clean), []);
  assert.deepEqual(scriptFaults('find "$d" -maxdepth 1 -type f \\( -name \'agent-*.meta.json\' -o -name \'agent-*.jsonl\' \\) -exec /usr/bin/stat -f "%N" {} +'), [], "find with escaped parentheses");
  assert.deepEqual(scriptFaults('x="$(head -c 10 "$1")"\necho "$x"'), [], "a command substitution inside double quotes");
  assert.deepEqual(scriptFaults('tail -c "+$(($2 + 1))" "$1" | head -c "$3"'), [], "arithmetic inside double quotes");
  assert.notDeepEqual(scriptFaults('x="$(rm "$1")"'), [], "a planted program inside a quoted substitution");
  assert.notDeepEqual(scriptFaults('find "$d" \\( -name x \\) -exec rm {} +'), []);
  assert.notDeepEqual(scriptFaults('tail -c "+$(($2 + 1))" "$1" | sed x'), []);
  assert.notDeepEqual(scriptFaults('exec rm "$1"'), [], "exec is not an allowed command word");
  assert.deepEqual(scriptFaults("# it's fine\necho a"), [], "a comment with an apostrophe is dropped");
  for (const bad of [
    'echo x > "$1/out"', 'echo x >> /fakehome/out', 'echo x &> f', 'find "$1" -delete', 'find "$1" -exec rm {} +', 'rm -f "$1"', 'cat "$1"',
    'echo hi | sed s/h/j/', 'curl x', '/bin/rm x', 'echo "$(rm x)"', 'find "$1" -fprint /fakehome/o', 'tee "$1"', 'cp a b', '/usr/bin/touch x',
    'pbcopy < "$1"', 'plutil -p "$1"', 'sqlite3 "$1" .dump', 'echo x >| "$1"', 'find "$1" -fprint0 "$2"', "# don't hide it\nrm x", "echo a; pbcopy", 'for f in a; do plutil "$f"; done',
    'while read -r l; do sed -i x "$l"; done', 'x=$(open "$1")', "echo a && sqlite3 x", 'if true; then cp a b; fi', '$CMD "$1"',
  ]) assert.notDeepEqual(scriptFaults(bad), [], `not found: ${bad}`);
});

test("control: the runtime PATH run says 'not found' for a program outside the allowed list and runs an allowed one", async () => {
  const fx = fixture();
  const bad = await runtimeRun('echo hi | sed s/h/j/', [], fx.home);
  assert.equal(bad.notFound, true, bad.stderr);
  const good = await runtimeRun('find "$1" -maxdepth 0 | head -n 1', [fx.home], fx.home);
  assert.equal(good.notFound, false, good.stderr);
  assert.equal(good.stdout.trim(), fx.home);
  fx.remove();
});

test("control: the exec and hc shape checks flag a planted call and accept the allowed ones", () => {
  const S = { LIST_SCRIPT: "LIST", READ_SCRIPT: "READ" };
  const dir = "/fakehome/.claude/projects/-x/s1/subagents";
  const good = [
    { command: "/bin/sh", args: ["-c", "LIST", "sh", "/fakehome/.claude", "-x", "s1"], options: { timeout: 5000 } },
    { command: "/bin/sh", args: ["-c", "READ", "sh", `${dir}/agent-a1.jsonl`, "0", "4194304"], options: {} },
    { command: "/usr/bin/open", args: ["-t", `${dir}/agent-a1.jsonl`], options: {} },
    { command: "/usr/bin/pgrep", args: ["-P", "4300"], options: {} },
  ];
  const git = [statusArgs("/fakehome/work/app", "all"), statusArgs("/fakehome/work/app", "normal")];
  good.push({ command: "git", args: git[0], options: { cwd: "/fakehome/work/app" } }, { command: "git", args: git[1], options: { cwd: "/fakehome/work/app" } }, { command: "/usr/bin/pgrep", args: ["-P", "9"], options: { on: null } });
  for (const c of good) assert.equal(execFault(c, S, git), null, JSON.stringify(c));
  for (const c of [{ command: "git", args: ["push"] }, { command: "git", args: [...git[0], "extra"] }, { command: "git", args: ["--no-optional-locks", "-C", "/x", "commit", "-m", "x"] }]) assert.notEqual(execFault(c, S, git), null, JSON.stringify(c));
  assert.notEqual(execFault({ command: "git", args: git[0] }, S), null, "git is refused when nothing allows it");
  for (const c of [
    { command: "/bin/rm", args: ["x"] }, { command: "/bin/sh", args: ["-c", "echo > f", "sh", "a", "b", "c"] }, { command: "/bin/sh", args: ["-c", "LIST"] },
    { command: "/usr/bin/open", args: ["-t", `${dir}/agent-a1.jsonl`, "extra"] }, { command: "/usr/bin/open", args: [`${dir}/agent-a1.jsonl`] },
    { command: "/usr/bin/open", args: ["-t", `${dir}/../agent-a1.jsonl`] }, { command: "/usr/bin/open", args: ["-a", "TextEdit", `${dir}/agent-a1.jsonl`] },
    { command: "/usr/bin/pgrep", args: ["-f", "claude"] }, { command: "/usr/bin/pgrep", args: ["-P", "4300 4301"] }, { command: "/bin/sh", args: ["-c", "LIST", "sh", "a", "b", "c"], options: { on: "m" } },
  ]) assert.notEqual(execFault(c, S, git), null, JSON.stringify(c));
  assert.equal(hcFault(["get", "t1", "--json"]), null);
  for (const a of [["get", "t1"], ["run", "t1", "--json"], ["get", "t1", "--json", "x"], "get", [], ["get", 1, "--json"]]) assert.notEqual(hcFault(a), null, JSON.stringify(a));
});

test("control: the marker check finds a planted marker in any surface and the tree check finds a planted write", () => {
  const M = ["ZQ_A", "ZQ_B"];
  assert.deepEqual(leaks({ sets: [["slate-herdr.sections.subagents", { v: 1, note: "x ZQ_B y" }]] }, M), ["ZQ_B"]);
  assert.deepEqual(leaks([{ title: "ZQ_A finished" }], M), ["ZQ_A"]);
  assert.deepEqual(leaks({ sets: [["k", { v: 1, collapsed: ["steps"] }]], toasts: [{ title: "general-purpose finished" }] }, M), []);
  const fx = fixture();
  const before = fx.tree();
  assert.deepEqual(fx.tree(), before, "an untouched fixture gives the same tree");
  writeFileSync(join(fx.home, "planted.txt"), "x");
  assert.notDeepEqual(fx.tree(), before, "a planted file changes the tree");
  fx.remove();
});

// ---- the source ----

test("AC-SUB-18 the Subagents sources exist: the mod, lib/subagents*.js and the rail copies", () => {
  for (const rel of ["mods/sh-subagents/main.js", "mods/sh-subagents/subagents-model.js", "mods/sh-subagents/subagents-host.js", "lib/subagents.js", "lib/subagents-claude.js", ...RAIL_COPIES]) {
    assert.ok(existsSync(join(ROOT, rel)), `${rel} exists`);
  }
});

test("AC-SUB-18 no write, delete, network call, console call, browser store or program outside the allowed ones in mods/sh-subagents, lib/subagents*.js and the rail copies", () => {
  const files = [...MOD(), ...LIB(), ...RAIL_COPIES];
  assert.ok(files.some((f) => f === "mods/sh-subagents/main.js") && files.some((f) => f === "lib/subagents-claude.js") && files.includes("mods/sh-rail/subagents.js"), `files scanned: ${files}`);
  for (const f of files) assert.deepEqual(sourceFaults(read(f)), [], f);
  // The browser-store words are refused even in a comment in the rail (the locked rail test reads the files whole).
  for (const f of [...RAIL_COPIES, RAIL_MAIN]) assert.doesNotMatch(read(f), /localStorage|sessionStorage|indexedDB|layout\.set|layouts\/\.state/, f);
  // The rail's own main.js: nothing of this feature writes, calls the network or the console (its glass code writes a stylesheet, as before).
  assert.deepEqual(sourceFaults(read(RAIL_MAIN), { strict: false }), [], RAIL_MAIN);
});

test("AC-SUB-18 setShared names only the allowed keys: the module record (ids and numbers), the full-width key and the rail order; lib files never call it", () => {
  for (const f of MOD()) assert.deepEqual(setSharedFaults(read(f), MODULE_KEYS), [], f);
  for (const f of [...RAIL_COPIES, RAIL_MAIN]) assert.deepEqual(setSharedFaults(read(f), RAIL_KEYS), [], f);
  for (const f of LIB()) assert.deepEqual(setSharedFaults(read(f), []), [], `${f} calls setShared`);
});

test("AC-SUB-18 LIST_SCRIPT and READ_SCRIPT: no redirection to a file, no program outside find, stat, tail, head, jq and builtins", async () => {
  const { LIST_SCRIPT, READ_SCRIPT } = await load("lib/subagents-claude.js");
  assert.ok(typeof LIST_SCRIPT === "string" && LIST_SCRIPT.length > 20 && typeof READ_SCRIPT === "string" && READ_SCRIPT.length > 20);
  assert.deepEqual(scriptFaults(LIST_SCRIPT), [], "LIST_SCRIPT");
  assert.deepEqual(scriptFaults(READ_SCRIPT), [], "READ_SCRIPT");
});

test("AC-SUB-18 both scripts run for real with a PATH that holds only find, stat, tail, head and jq: no other program is run, no file is made", async () => {
  const { LIST_SCRIPT, READ_SCRIPT, listArgs, readArgs, projectSlug } = await load("lib/subagents-claude.js");
  const fx = fixture();
  const sess = fx.session({ pid: 4101, sessionId: "sess-aaaa-1111", cwd: "/fakehome/work/app" });
  const now = Date.now();
  fx.subagent(sess, "aaaaaaaaaaaaaaaa1", { lines: [assistant({ id: "m1", at: now, usage: [1, 2, 3, 4], content: [toolUse("tu1", "Bash", { command: "echo invented" }), textBlock("invented text")] }), toolResult({ toolUseId: "tu1", at: now })] });
  fx.subagent(sess, "aaaaaaaaaaaaaaaa2", { meta: { finished: true } });
  fx.mkdirIn(sess, "model-calls");
  const before = fx.tree();
  const runList = async (slug, sessionId) => {
    const [command, args] = listArgs({ home: fx.home, slug, sessionId });
    assert.equal(command, "/bin/sh");
    assert.equal(args[1], LIST_SCRIPT);
    return runtimeRun(LIST_SCRIPT, args.slice(3), fx.home);
  };
  const right = await runList(projectSlug(sess.cwd), sess.sessionId);
  const wrongSlug = await runList("-no-such-folder", sess.sessionId);
  const noSession = await runList(projectSlug(sess.cwd), "sess-none-0000");
  for (const [what, r] of [["right slug", right], ["wrong slug (lookup by session id)", wrongSlug], ["no such session", noSession]]) {
    assert.equal(r.notFound, false, `${what}: ${r.stderr}`);
    assert.equal(r.code, 0, `${what}: ${r.stderr}`);
    assert.match(r.stdout, /^Z\t\d+$/m, `${what}: the script ends with its count line`);
  }
  assert.match(right.stdout, /^D\t/m);
  assert.match(wrongSlug.stdout, /^D\t/m);
  const [command, args] = readArgs({ file: join(sess.dir, "agent-aaaaaaaaaaaaaaaa1.jsonl"), offset: 0, window: 4194304 });
  assert.equal(command, "/bin/sh");
  assert.equal(args[1], READ_SCRIPT);
  const chunk = await runtimeRun(READ_SCRIPT, args.slice(3), fx.home);
  assert.equal(chunk.notFound, false, chunk.stderr);
  assert.match(chunk.stdout, /"k":"z"/);
  assert.deepEqual(fx.tree(), before, "the scripts made, changed or removed no file");
  fx.remove();
});

test("AC-SUB-18 hc is asked only for [get, <terminal>, --json] and the open argv is [-t, <path>] (adapter builders)", async () => {
  const { getArgs, openArgs } = await load("lib/subagents-claude.js");
  assert.deepEqual(getArgs("t1"), ["get", "t1", "--json"]);
  assert.deepEqual(openArgs("/fakehome/x/subagents/agent-a1.jsonl"), ["/usr/bin/open", ["-t", "/fakehome/x/subagents/agent-a1.jsonl"]]);
});

// ---- AC-SUB-14: Open transcript ----

test("AC-SUB-14 transcriptFile: the path of a good id; null for an id with /, .., a space, a control or nothing, and for a folder that is not a subagents folder", async () => {
  const { transcriptFile } = await load("lib/subagents-claude.js");
  const dir = "/fakehome/.claude/projects/-fakehome-work-app/sess-1/subagents";
  assert.equal(transcriptFile(dir, "aaaaaaaaaaaaaaaa1"), `${dir}/agent-aaaaaaaaaaaaaaaa1.jsonl`);
  assert.equal(transcriptFile(dir, "A_b-9"), `${dir}/agent-A_b-9.jsonl`);
  for (const id of ["a/b", "..", "../x", "a b", " ", "", "a\0b", "a\nb", "x".repeat(65), "é", "a.b", null, undefined, 7]) assert.equal(transcriptFile(dir, id), null, `id ${JSON.stringify(id)}`);
  for (const d of [`${dir}/..`, "relative/subagents", `${dir}x`, "", null, undefined, "/fakehome/.claude/projects/x/s/other", `${dir}/model-calls`]) assert.equal(transcriptFile(d, "aaaaaaaaaaaaaaaa1"), null, `dir ${JSON.stringify(d)}`);
});

test("AC-SUB-14 openTranscript runs exactly /usr/bin/open -t <dir>/agent-<id>.jsonl; a bad id or folder gives no call; a nonzero exit says the file is gone", async () => {
  const fx = fixture();
  const d = deps(fx);
  const w = await stage({ fx, deps: d });
  try {
    const { openTranscript } = await load("mods/sh-subagents/subagents-host.js");
    const { claude } = await load("lib/subagents-claude.js");
    const dir = `${fx.home}/.claude/projects/-fakehome-work-app/sess-1/subagents`;
    const res = await openTranscript({ provider: claude, dir, id: "aaaaaaaaaaaaaaaa1" });
    assert.equal(res.ok, true, JSON.stringify(res));
    assert.equal(d.calls.exec.length, 1);
    assert.equal(d.calls.exec[0].command, "/usr/bin/open");
    assert.deepEqual(d.calls.exec[0].args, ["-t", `${dir}/agent-aaaaaaaaaaaaaaaa1.jsonl`]);
    assert.deepEqual(d.calls.open, [["-t", `${dir}/agent-aaaaaaaaaaaaaaaa1.jsonl`]]);
    // An id with a slash, dots or a space, and a folder that is not a subagents folder: no call at all.
    for (const [badDir, id] of [[dir, "a/b"], [dir, ".."], [dir, "a b"], [dir, ""], [dir, "../../../etc/passwd"], [`${dir}/..`, "aaaaaaaaaaaaaaaa1"], ["relative/subagents", "aaaaaaaaaaaaaaaa1"], [null, "aaaaaaaaaaaaaaaa1"]]) {
      const r = await openTranscript({ provider: claude, dir: badDir, id });
      assert.equal(r.ok, false, `${badDir} ${JSON.stringify(id)}`);
    }
    assert.equal(d.calls.exec.length, 1, "no call for a bad id or folder");
    d.openResult = { code: 1, stdout: "", stderr: "The file does not exist." };
    const gone = await openTranscript({ provider: claude, dir, id: "aaaaaaaaaaaaaaaa1" });
    assert.equal(gone.ok, false);
    assert.equal(gone.reason, "The transcript file is gone");
    assert.equal(d.calls.exec.length, 2, "the failed open was one call");
    assert.deepEqual(d.refused, []);
  } finally { w.close(); fx.remove(); }
});

// ---- the run: every flow of both mods over a fixture with marker strings ----

const BASE = Date.now();
const CWD = "/fakehome/work/app";
const SECTIONS_KEY = "slate-herdr.sections.subagents";
const MARK = {
  input: "ZQ_INPUT_ALPHA", query: "ZQ_QUERY_IOTA", output: "ZQ_OUTPUT_BETA", text: "ZQ_TEXT_GAMMA", note: "ZQ_NOTE_KAPPA", prompt: "ZQ_PROMPT_ZETA",
  handback: "ZQ_HANDBACK_DELTA", last: "ZQ_TEXT_EPSILON", blob: "ZQ_BLOB_THETA",
};
const MARKERS = Object.values(MARK);
assert.ok(MARKERS.every((a) => MARKERS.every((b) => a === b || !b.includes(a))), "no marker is part of another");
// What the module may draw: a step text (S3), and the result of a Finished subagent (S5). Everything else is never drawn.
const DRAWABLE = [MARK.input, MARK.query, MARK.handback, MARK.last];
const NEVER_DRAWN = MARKERS.filter((m) => !DRAWABLE.includes(m));
const RESULT_TEXT = `${MARK.handback} first line\nsecond line of the result\n${Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n")}`;
const ID = { w1: "wwwwwwwwwwwwwwww1", w2: "wwwwwwwwwwwwwwww2", w3: "wwwwwwwwwwwwwwww3", w4: "wwwwwwwwwwwwwwww4", c1: "cccccccccccccccc1" };
const DESC = { w1: "Run the invented first task", w2: "Run the invented second task", w3: "Run the invented third task", w4: "Run the invented fourth task", c1: "Child invented task" };

const tick = (w) => w.pass(Math.max(1, w.waiting.length), { advance: false });
async function until(w, m, done, rounds = 40) {
  for (let i = 0; i < rounds; i++) {
    m.draw();
    if (done()) return true;
    await w.idle();
    if (!done()) await tick(w);
  }
  m.draw();
  return done();
}
const keysOf = (m) => [...m.keys("sub-working"), ...m.keys("sub-finished")].sort();
const badgeOf = (m) => { const node = m.byId("rail-subagents"); return node ? m.texts(node).join("").trim() : "<no rail-subagents button>"; };

async function runFlows() {
  const fx = fixture();
  const d = deps(fx);
  const S = fx.session({ pid: 4101, sessionId: "sess-aaaa-1111", cwd: CWD, startedAt: BASE - 60000 });
  const C = fx.session({ pid: 4302, sessionId: "sess-cccc-3333", cwd: CWD, startedAt: BASE - 20000 });
  const at = BASE - 20000;
  const file = (name) => ({ metaMs: BASE - 5000, logMs: BASE - 4000, ...name });
  fx.subagent(S, ID.w1, file({
    meta: { description: DESC.w1 },
    lines: [
      userText({ text: `an invented prompt ${MARK.prompt}`, at }),
      assistant({ id: "m1", at: at + 1000, usage: [10, 5, 100, 7], content: [textBlock(`${MARK.text} thinking aloud`), toolUse("tu1", "Bash", { command: `echo ${MARK.input}` })] }),
      assistant({ id: "m1", at: at + 1000, usage: [10, 5, 100, 7], content: [toolUse("tu1b", "Read", { file_path: "/fakehome/work/app/notes.txt" })] }),
      toolResult({ toolUseId: "tu1", at: at + 2000, output: `${MARK.output} listing` }),
      blob({ sessionId: S.sessionId, agentId: "a0", calls: [{ id: "tu1", name: "Bash", input: { command: `echo ${MARK.blob}` } }] }),
      assistant({ id: "m2", at: at + 3000, usage: [20, 0, 300, 9], content: [toolUse("tu2", "Grep", { pattern: MARK.query })] }),
    ],
  }));
  fx.subagent(S, ID.w2, file({
    meta: { description: DESC.w2, finished: true },
    lines: [
      assistant({ id: "m1", at, usage: [5, 5, 5, 5], content: [textBlock(`${MARK.note} before the handback`), toolUse("tu1", "Bash", { command: `echo ${MARK.input}` })] }),
      toolResult({ toolUseId: "tu1", at: at + 1000, output: MARK.output }),
      assistant({ id: "m2", at: at + 2000, usage: [5, 5, 5, 5], content: [handback("tu2", RESULT_TEXT)] }),
    ],
  }));
  fx.subagent(S, ID.w3, file({
    meta: { description: DESC.w3, finished: true },
    lines: [assistant({ id: "m1", at, usage: [5, 5, 5, 5], content: [toolUse("tu1", "Bash", { command: "echo invented" })] }), toolResult({ toolUseId: "tu1", at: at + 1000, output: MARK.output }),
      assistant({ id: "m2", at: at + 2000, usage: [5, 5, 5, 5], content: [textBlock(`the last words ${MARK.last}`)] })],
  }));
  fx.subagent(S, ID.w4, file({ meta: { description: DESC.w4, stoppedByUser: true }, lines: [assistant({ id: "m1", at, usage: [5, 5, 5, 5], content: [textBlock(MARK.text)] })] }));
  fx.subagent(C, ID.c1, file({ meta: { description: DESC.c1 }, lines: [assistant({ id: "m1", at, usage: [1, 1, 1, 1], content: [toolUse("tu1", "Bash", { command: `echo ${MARK.input}` })] })] }));
  d.terminal("t1", { pid: 4101, cwd: CWD });
  d.terminal("t3", { pid: 4300, cwd: CWD });
  d.script((command) => command === "/usr/bin/pgrep", (command, args) => (args[0] === "-P" && args[1] === "4300" ? { code: 0, stdout: "4301\n4302\n" } : { code: 1, stdout: "" }));
  // The rail's existing Changes badge runs git status in the focused folder (a real folder: the fixture home).
  d.script((command) => command === "git", { code: 0, stdout: "" });
  const FOCUS = { cwd: fx.home };

  const tree0 = fx.tree();
  const w = await stage({ fx, deps: d, modules: SIX, active: "subagents", hidden: false, start: BASE });
  try {
  // Finished is open, so its rows can be pressed. A press on a section header writes the record.
  w.state.shared[SECTIONS_KEY] = { v: 1, sizes: {}, collapsed: ["steps"], hidden: [], max: null, before: null, epoch: 0 };
  const stores = [];
  if (globalThis.localStorage?.setItem && !globalThis.localStorage.__readonlyRecording) {
    const real = globalThis.localStorage.setItem.bind(globalThis.localStorage);
    globalThis.localStorage.setItem = (k, v) => { stores.push([k, v]); real(k, v); };
    globalThis.localStorage.__readonlyRecording = true;
  }
  w.setPanes([pane({ pane: "p1", terminal: "t1", cwd: CWD }), pane({ pane: "p3", terminal: "t3", cwd: CWD })]);
  w.setFocus("t1", FOCUS);
  const ui = [];
  const m = await mountSubagents(w);
  const r = await mountRail(w);
  // Everything a draw shows: its texts, tooltips, accessibility labels and the arguments of text views.
  const shown = (v, t) => {
    ui.push(v.texts().join("\n"));
    for (const n of w.k.walk(t)) {
      for (const [name, args] of n.calls) if (name === "tooltip" || name === "accessibility_label") ui.push(...args.filter((a) => typeof a === "string"));
      if (n.kind === "text-view") ui.push(JSON.stringify(n.arg));
    }
  };
  for (const v of [m, r]) { const draw = v.draw; v.draw = () => { const t = draw(); shown(v, t); return t; }; }
  const log = {};
  const drew = (text) => () => m.texts().some((t) => t.includes(text))
    || w.k.walk(m.tree).some((n) => n.kind === "text-view" && n.arg.markdown.includes(text));

  // Out of the detail, back to the lists.
  const back = async () => { m.click(m.byId("sub-back")); await w.idle(); m.draw(); };

  log.listed = await until(w, m, () => JSON.stringify(keysOf(m)) === JSON.stringify([ID.w1, ID.w2, ID.w3, ID.w4].sort()));
  log.railBaseline = await until(w, r, () => badgeOf(r) === "1");
  // Finished closed and opened again by its header: the two writes of the record.
  for (let i = 0; i < 2; i++) { m.click(m.byId("finished")); await w.idle(); m.draw(); }
  // Steps of the working one (a step text), closed with Back.
  m.press("sub-working", ID.w1);
  log.step = await until(w, m, drew(MARK.input));
  await back();
  // The finished one with a handback: result, an explicit copy, open transcript, and an open that fails.
  m.press("sub-finished", ID.w2);
  log.result = await until(w, m, drew(MARK.handback));
  m.click(m.byId("sub-copy"));
  await w.idle();
  m.click(m.byId("sub-open"));
  await w.idle();
  d.openResult = { code: 1, stdout: "", stderr: "The file does not exist." };
  m.click(m.byId("sub-open"));
  await w.idle();
  log.gone = await until(w, m, () => drew("The transcript file is gone")() || w.toasts.some((t) => JSON.stringify(t).includes("The transcript file is gone")), 12);
  d.openResult = { code: 0, stdout: "", stderr: "" };
  await back();
  // The one that ends in plain text, and the stopped one.
  m.press("sub-finished", ID.w3);
  log.last = await until(w, m, drew(MARK.last));
  await back();
  m.press("sub-finished", ID.w4);
  await w.idle();
  m.draw();
  await back();
  const treeMid = fx.tree();
  const toastsBefore = w.toasts.length;
  // One subagent of the focused pane ends: the rail posts its notice.
  fx.subagent(S, ID.w1, { meta: { description: DESC.w1, finished: true }, noLog: true, metaMs: BASE - 1000 });
  const treeMutated = fx.tree();
  log.notice = await until(w, r, () => w.toasts.length > toastsBefore);
  // A wrapper pane (R171), then focus on a mod pane, then a hidden window.
  w.setFocus("t3", FOCUS);
  log.child = await until(w, m, () => JSON.stringify(keysOf(m)) === JSON.stringify([ID.c1]));
  w.setFocus(null, FOCUS);
  for (let i = 0; i < 3; i++) await tick(w);
  w.setVisible(false);
  for (let i = 0; i < 2; i++) await tick(w);
  w.setVisible(true);
  for (let i = 0; i < 2; i++) await tick(w);
  const copy = (x) => JSON.parse(JSON.stringify(x));
  const out = {
    log, ui, tree0, treeMid, treeMutated, treeEnd: fx.tree(), dir: S.dir, home: fx.home,
    sets: copy(w.sets), toasts: copy(w.toasts), clipboard: copy(w.clipboard), writes: copy(w.writes), runs: copy(w.runs), shared: copy(w.state.shared), stores: copy(stores),
    execs: d.calls.exec.map((c) => ({ command: c.command, args: copy(c.args), options: copy(c.options ?? {}) })), hc: copy(d.calls.hc), reads: [...d.calls.read], refused: [...d.refused],
    errors: w.errors.map(String),
  };
  return out;
  } finally {
    w.close();
    fx.remove();
  }
}

let evidence = null;
const flows = () => (evidence ??= runFlows());

test("AC-SUB-18 the flows ran: both mods listed, drew steps and a result, copied, opened, posted a notice and followed a wrapper pane", async () => {
  const e = await flows();
  assert.deepEqual(e.errors, [], "no error in a spawned task");
  for (const k of ["listed", "railBaseline", "step", "result", "last", "notice", "child"]) assert.equal(e.log[k], true, `flow step ${k} did not complete`);
  assert.ok(e.toasts.length >= 1, "a notice was posted");
});

test("AC-SUB-18 no transcript text (tool input, tool output, text block, handback, user prompt) is in any shared value, notice, run() call, file write or browser store", async () => {
  const e = await flows();
  for (const [name, surface] of [["setShared", e.sets], ["shared state", e.shared], ["toasts", e.toasts], ["run()", e.runs], ["writeTextFile", e.writes], ["localStorage", e.stores], ["exec arguments", e.execs]]) {
    assert.deepEqual(leaks(surface, MARKERS), [], name);
  }
  assert.deepEqual(e.writes, [], "no writeTextFile call");
});

test("AC-SUB-18 the only shared write is the module record under its key, with ids and numbers only; the rail writes no shared key", async () => {
  const e = await flows();
  assert.ok(e.sets.length >= 1, "a press on a section header wrote the record");
  const strings = (v) => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => [k, ...strings(x)]) : []);
  for (const [key, value] of e.sets) {
    assert.equal(key, SECTIONS_KEY);
    for (const s of strings(value)) assert.ok(["v", "sizes", "collapsed", "hidden", "max", "before", "epoch", "working", "finished", "steps"].includes(s), `a record holds the text ${JSON.stringify(s)}`);
  }
  assert.deepEqual(Object.keys(e.shared).filter((k) => k !== SECTIONS_KEY), [], "no other shared key");
  assert.deepEqual(e.toasts.filter((t) => JSON.stringify(t).includes(MARK.input)), []);
});

test("AC-SUB-18 the clipboard gets only what an explicit Copy result press wrote: the whole result, once", async () => {
  const e = await flows();
  assert.deepEqual(e.clipboard, [RESULT_TEXT]);
});

test("AC-SUB-18 tool output, user prompts, blob lines and text blocks that are not a result are never drawn", async () => {
  const e = await flows();
  const drawn = e.ui.join("\n");
  assert.ok(drawn.includes(MARK.handback) && drawn.includes(MARK.last) && drawn.includes(MARK.input), "the control texts were drawn");
  for (const marker of NEVER_DRAWN) assert.ok(!drawn.includes(marker), `${marker} was drawn`);
});

test("AC-SUB-18 every exec is LIST_SCRIPT, READ_SCRIPT, /usr/bin/open -t <path> or /usr/bin/pgrep -P <pid>; hc is only [get, <terminal>, --json]; nothing was refused", async () => {
  const e = await flows();
  const S = await load("lib/subagents-claude.js");
  assert.ok(e.execs.length > 0);
  const git = [statusArgs(e.home, "all"), statusArgs(e.home, "normal")];
  for (const c of e.execs) assert.equal(execFault(c, S, git), null, JSON.stringify(c).slice(0, 200));
  for (const a of e.hc) assert.equal(hcFault(a), null);
  for (const kind of [(c) => c.args[1] === S.LIST_SCRIPT, (c) => c.args[1] === S.READ_SCRIPT, (c) => c.command === "/usr/bin/open", (c) => c.command === "/usr/bin/pgrep"]) {
    assert.ok(e.execs.some(kind), "every allowed shape was used in the flows");
  }
  assert.ok(e.hc.length >= 1);
  assert.deepEqual(e.refused, []);
  for (const p of e.reads) assert.match(p, /\/\.claude\/sessions\/[1-9]\d*\.json$/, "readTextFile reads only session files");
});

test("AC-SUB-14 Open transcript runs /usr/bin/open with exactly [-t, <subagents folder>/agent-<id>.jsonl]", async () => {
  const e = await flows();
  const opens = e.execs.filter((c) => c.command === "/usr/bin/open");
  assert.equal(opens.length, 2, "one good open and one that failed");
  for (const c of opens) assert.deepEqual(c.args, ["-t", `${e.dir}/agent-${ID.w2}.jsonl`]);
  assert.equal(e.log.gone, true, "a nonzero exit says 'The transcript file is gone'");
});

test("AC-SUB-18 the fixture tree (bytes and times) is the same after every flow of both mods", async () => {
  const e = await flows();
  assert.deepEqual(e.treeMid, e.tree0, "after the module flows");
  assert.deepEqual(e.treeEnd, e.treeMutated, "after the rail, the wrapper pane and the hidden window");
  const without = (tree) => tree.filter(([p]) => !p.endsWith(`agent-${ID.w1}.meta.json`));
  assert.deepEqual(without(e.treeMutated), without(e.tree0), "the one change is the test's own meta write");
});
