// AC-AG-33 for the files of plan AG.14 that the locked critical-agents-privacy test does not name: agents-graph.js, agents-files.js and the
// painter agents-graph-view.js have no write, store, log, network, program, notice, clipboard or process memory, and import only what they may.
// One exception, for the painter: `globalThis.window.paint_path(`, the form that scripts/lint.js asks for.
// The scan is a copy of the locked one: an import of that file would run its tests here.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const FILES = {
  "agents-graph.js": { imports: /^(?!)/ },
  "agents-files.js": { imports: /^\.\/(?:subagents|subagents-model|panel)\.js$/ },
  "agents-graph-view.js": { imports: /^(?:gpui-kit|\.\/(?:agents-graph|tokens)\.js)$/, paints: true },
};

// The code of a source text: comments dropped, strings kept, regex literals dropped, so that a quote inside one cannot hide the code after it.
const REGEX_AFTER = new Set(["", "(", ",", "=", ":", "[", "!", "&", "|", "?", "{", "}", ";", "+", "-", "*", "%", "<", ">", "~", "^"]);
function codeOf(text) {
  let out = "", q = null, i = 0;
  const prev = () => { const t = out.trimEnd(); if (/(?:\+\+|--)$/.test(t)) return ")"; const w = t.match(/[A-Za-z_$][\w$]*$/); return w && /^(?:return|typeof|case|in|of|delete|void|throw|yield|await|else|do)$/.test(w[0]) ? "" : t.slice(-1); };
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (q) {
      out += c;
      if (c === "\\") { out += n ?? ""; i += 2; continue; }
      if (c === q) q = null;
      i++;
      continue;
    }
    if (c === "/" && n === "/") { while (i < text.length && text[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") { const end = text.indexOf("*/", i + 2); i = end < 0 ? text.length : end + 2; out += " "; continue; }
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

const FORBIDDEN = [
  ["a shared write", /\bsetShared\s*\(/], ["a file write", /\bwriteTextFile\b/], ["a browser store", /\b(?:localStorage|sessionStorage|indexedDB)\b/], ["a log", /\bconsole\s*[.[]/],
  ["the network", /\bfetch\s*\(|\bWebSocket\b|\bXMLHttpRequest\b|\bsendBeacon\b|https?:\/\//], ["a program", /\b(?:exec|run|hc)\s*\(\s*["'`[]/], ["a notice", /\bnotify\s*\(\s*\{/],
  ["the clipboard", /\bwrite_to_clipboard\b/], ["process memory", /\bglobalThis\b/], ["a dynamic import", /\bimport\s*\(/],
];
const PAINT = /(?<![\w$.])globalThis\.window\.paint_path\(/g;

function faultsOf(text, { imports, paints = false }) {
  const code = codeOf(text);
  const scanned = paints ? code.replace(PAINT, "paint(") : code;
  const faults = FORBIDDEN.filter(([, re]) => re.test(scanned)).map(([what]) => what);
  if (/\bimport\s*["'`]/.test(code)) faults.push("an import with no names");
  for (const [, names, , from] of code.matchAll(/\b(?:import|export)\b\s*([^"'`;]*?)\s*from\s*(["'`])([^"'`]*)\2/g)) {
    if (!imports.test(from)) faults.push(`an import of ${from}`);
    if (!from.startsWith("./") && !/^\{[^}]*\}$/.test(names)) faults.push(`${from} is not imported by name: ${names}`);
  }
  return faults;
}

// ---- controls ----

const PAINTER = FILES["agents-graph-view.js"];

test("control: each forbidden thing is caught, in each of the three files", () => {
  const planted = {
    "a shared write": ['setShared("k", 1);'],
    "a file write": ['await writeTextFile("/x", "y");'],
    "a browser store": ['localStorage.setItem("a", "b");', 'sessionStorage.setItem("a", "b");', 'indexedDB.open("a");'],
    "a log": ["console.log(1);", 'console["log"](1);', "/* a comment */ console.log(1);", 'const re = /["\']/; console.log(re);'],
    "the network": ['fetch("/x");', 'new WebSocket("x");', "new XMLHttpRequest();", 'navigator.sendBeacon("/x");', 'const u = "https://example.invalid";'],
    "a program": ['exec("/bin/rm", []);', 'run(["x"]);', 'hc("x");'],
    "a notice": ['notify({ title: "x" });'],
    "the clipboard": ["cx.write_to_clipboard(x);"],
    "process memory": ["globalThis.x = 1;"],
    "a dynamic import": ['await import("./x.js");'],
  };
  assert.deepEqual(Object.keys(planted), FORBIDDEN.map(([what]) => what), "every forbidden thing has a planted fault");
  for (const [name, rules] of Object.entries(FILES)) {
    for (const [what, lines] of Object.entries(planted)) for (const bad of lines) assert.deepEqual(faultsOf(`const a = 1;\n${bad}\n`, rules), [what], `${name}: ${bad}`);
  }
});

test("control: the painter may call globalThis.window.paint_path, and no other form of globalThis passes", () => {
  const good = "const el = globalThis.window.paint_path(path.build(), t.muted).absolute();\n";
  assert.deepEqual(faultsOf(good, PAINTER), []);
  for (const name of ["agents-graph.js", "agents-files.js"]) assert.deepEqual(faultsOf(good, FILES[name]), ["process memory"], name);
  for (const bad of ['globalThis["x"] = 1;', "globalThis[key];", "globalThis.x = 1;", "const g = globalThis;", "const { window } = globalThis;", "f(globalThis);", "globalThis.window.other(1);", "globalThis.window.x = 1;",
    "const w = globalThis.window;", "const p = globalThis.window.paint_path;", "globalThis.window.paint_path = f;", 'globalThis.window["paint_path"](p);', "globalThis.window.paint_path_other(p);", "globalThis?.window.paint_path(p);",
    "x.globalThis.window.paint_path(p);"]) {
    assert.deepEqual(faultsOf(bad, PAINTER), ["process memory"], bad);
    assert.deepEqual(faultsOf(`${good}${bad}\n`, PAINTER), ["process memory"], `after an allowed call: ${bad}`);
  }
});

test("control: each file imports only what it may", () => {
  const bad = (name, line) => assert.notDeepEqual(faultsOf(`${line}\n`, FILES[name]), [], `${name}: ${line}`);
  const good = (name, line) => assert.deepEqual(faultsOf(`${line}\n`, FILES[name]), [], `${name}: ${line}`);
  for (const name of Object.keys(FILES)) {
    for (const line of ['import { theme } from "herdr";', 'import * as h from "herdr";', 'export * from "herdr";', 'import fs from "node:fs";', 'import { a } from "../x.js";', 'import "./x.js";', 'import "herdr";', 'import { v_virtual_list } from "gpui-base";']) bad(name, line);
  }
  for (const line of ['import { WORDS } from "./subagents.js";', 'export { a } from "./panel.js";', 'import { div } from "gpui-kit";']) bad("agents-graph.js", line);
  for (const from of ["subagents", "subagents-model", "panel"]) good("agents-files.js", `import { a } from "./${from}.js";`);
  for (const line of ['import { a } from "./subagents-host.js";', 'import { div } from "gpui-kit";']) bad("agents-files.js", line);
  for (const line of ['import { PathBuilder, div } from "gpui-kit";', 'import {\n  PathBuilder,\n  div,\n} from "gpui-kit";', 'import { graphOps } from "./agents-graph.js";', 'import { TYPE } from "./tokens.js";']) good("agents-graph-view.js", line);
  for (const from of ["subagents-host", "main", "subagents", "ui", "agents-graph-other"]) bad("agents-graph-view.js", `import { a } from "./${from}.js";`);
  for (const line of ['import * as g from "gpui-kit";', 'import g from "gpui-kit";', 'import g, { div } from "gpui-kit";', 'export * from "gpui-kit";']) bad("agents-graph-view.js", line);
});

test("control: a comment is not code", () => {
  const text = '// No setShared(x), console.log or https://example.invalid here.\n/* import * as h from "herdr"; fetch("x") */\nexport const f = (x) => /a/.exec(x); // globalThis\n';
  for (const rules of Object.values(FILES)) assert.deepEqual(faultsOf(text, rules), []);
});

// ---- the source ----

for (const [name, rules] of Object.entries(FILES)) {
  test(`AC-AG-33 ${name} has no forbidden call and imports only what it may`, () => {
    assert.deepEqual(faultsOf(readFileSync(new URL(`../mods/sh-subagents/${name}`, import.meta.url), "utf8"), rules), []);
  });
}
