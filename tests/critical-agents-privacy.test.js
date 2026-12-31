// AC-AG-33 [critical: access] and rule G11 (agents spec sections 4 and 6, plan AG.2, rulings R191, R192, R199, R208, R210, R215, R220, R223, risk
//   R-AG-2):
//   The main transcript stays in memory. Its messages, title, tool inputs and results are drawn and go nowhere else: no shared value, notice,
//   run() call, browser store, log, file, network call or program argument holds one; the clipboard gets text only from "Copy result".
//   What G11 forbids (peer messages, task notifications, reminders, tool output, compact summaries, isMeta lines, thinking, command output,
//   queue lines and every other line type) is never drawn; the script does not even give it to JavaScript.
//   A reminder block of a message is never drawn and never in the text of a turn, wherever it is (R215). No text of the main agent reaches a
//   Markdown view with an image in it: nothing is loaded from the network (R220).
//   A user's message is drawn only in the header of its turn and in the tab "Prompts"; the prompt of a subagent only in its tab "Prompt".
// CONTRACT (plan AG.2):
//   READ_SCRIPT on a main transcript gives records a, u, h, t and z. An h record comes only from a line with no tool_result, isMeta not true,
//   isCompactSummary not true and origin.kind "human" or no origin. The lines with no origin that are not a message (interrupt mark, command
//   output, "!" lines) and a reminder block of a message can come in an h record: turnOf drops them, so the detail never holds them. A block is
//   removed before the text is cut at 65536 characters, and one that never closes is removed to the end of the message.
//   Row keys of the list `ag-timeline`: t:<n>, a:<step id>, c:<id>, n:<id>, m:<n>. Ids: ag-summary, ag-view-timeline, ag-view-subagents,
//   ag-failed, sub-tab-result, sub-tab-steps, sub-tab-prompt, sub-prompt (holds every text of that tab), sub-copy, sub-open, sub-back,
//   sub-failed, sub-steps; the detail is `sub-detail-<id>`, with the id @main for the main agent.
// PROOF: every flow of the module runs over a fixture with one marker for each kind of line, with the rail and a pane header beside it and the
// real /bin/sh through tests/support/subagents-kit.js; and a scan of the new source files (the locked critical-subagents-readonly test scans
// every file of the mod and both scripts too). Each guard has a CONTROL that runs it once against a planted fault. No marker is a real text.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fixture, deps, stage, mountSubagents, mountRail, mountMod, pane, assistant, toolUse, textBlock, handback, toolResult, userText, blob, stamp, filler, SIX } from "./support/subagents-kit.js";
import { MARKS, mainPath, writeMain, human, noOrigin, peer, taskNote, metaLine, compact, interrupt, commandOut, bashInput, afterReminder, slash, result, reply, agentCall, aiTitle, queued } from "./support/agents-kit.js";

const root = new URL("../", import.meta.url);
const ROOT = fileURLToPath(root);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}

// ---- the markers ----

// The kinds that agents-kit.js has no marker for.
const OWN = Object.fromEntries(["PEER_OPEN", "HUMAN_META", "HUMAN_COMPACT", "HUMAN_RESULT", "NEW_KIND", "QUEUE_REMOVE", "SYSTEM", "LAST_PROMPT", "ATTACHMENT", "BLOB", "TOOL_USE_RESULT", "UNKNOWN_TYPE", "NEW_TEXT",
  "BASH_HUMAN", "COMMAND", "PATTERN", "FAILED_COMMAND", "BODY", "MAIN_RESULT", "SUB_USER", "SUB_OUTPUT", "SUB_COMMAND", "SUB_RESULT", "NESTED_PROMPT", "LATE_HUMAN", "LATE_PEER", "LATE_QUEUE",
  "REMINDER_LONG", "REMINDER_LONG_TAIL", "REMINDER_LAST", "REMINDER_MIDDLE", "REMINDER_OPEN", "REMINDER_ALONE", "TEXT_LONG", "TEXT_LAST", "TEXT_MIDDLE_A", "TEXT_MIDDLE_B", "TEXT_OPEN", "TEXT_IMAGE", "PROMPT_IMAGE"]
  .map((name) => [name, `MARK-OWN-${name}-END`]));

// Never in the output of the script, so never in JavaScript.
const NOT_READ = [MARKS.peer, MARKS.taskNote, MARKS.meta, MARKS.compact, MARKS.output, MARKS.thinking, MARKS.queued, OWN.PEER_OPEN, OWN.HUMAN_META, OWN.HUMAN_COMPACT, OWN.HUMAN_RESULT, OWN.NEW_KIND,
  OWN.QUEUE_REMOVE, OWN.SYSTEM, OWN.LAST_PROMPT, OWN.ATTACHMENT, OWN.BLOB, OWN.TOOL_USE_RESULT, OWN.UNKNOWN_TYPE, OWN.NEW_TEXT, OWN.BODY];
// The script can give these; the detail of the main agent does not keep them.
const NOT_KEPT = [MARKS.interrupt, MARKS.commandOut, MARKS.bashInput, MARKS.reminder, OWN.BASH_HUMAN, OWN.REMINDER_LONG, OWN.REMINDER_LONG_TAIL, OWN.REMINDER_LAST, OWN.REMINDER_MIDDLE, OWN.REMINDER_OPEN, OWN.REMINDER_ALONE];
const NEVER_DRAWN = [...NOT_READ, ...NOT_KEPT, OWN.SUB_USER, OWN.SUB_OUTPUT, OWN.LATE_PEER, OWN.LATE_QUEUE];
// Drawn in the header of a turn and in the tab "Prompts", nowhere else.
const MESSAGES = [MARKS.human, MARKS.noOrigin, MARKS.afterReminder, MARKS.slash, OWN.TEXT_LONG, OWN.TEXT_LAST, OWN.TEXT_MIDDLE_A, OWN.TEXT_MIDDLE_B, OWN.TEXT_OPEN, OWN.TEXT_IMAGE];
// Drawn in the tab "Prompt" of a subagent, nowhere else.
const PROMPTS = [MARKS.prompt, OWN.NESTED_PROMPT, OWN.PROMPT_IMAGE];
const OTHER_DRAWN = [MARKS.title, OWN.COMMAND, OWN.PATTERN, OWN.FAILED_COMMAND, OWN.MAIN_RESULT, OWN.SUB_COMMAND, OWN.SUB_RESULT];
const MARKERS = [...NEVER_DRAWN, ...MESSAGES, ...PROMPTS, ...OTHER_DRAWN, OWN.LATE_HUMAN, MARKS.description, MARKS.reply];

const leaks = (value, markers) => { const text = JSON.stringify(value ?? null); return markers.filter((marker) => text.includes(marker)); };

test("control: no marker is part of another one, and every marker of the kit is in one of the lists", () => {
  assert.equal(new Set(MARKERS).size, MARKERS.length);
  // "MARK-AG-META" and the like: a kit marker that starts another one would hide which of the two leaked.
  for (const a of MARKERS) for (const b of MARKERS) if (a !== b) assert.ok(!b.includes(a), `${a} is part of ${b}`);
  assert.deepEqual(Object.values(MARKS).filter((marker) => !MARKERS.includes(marker)), []);
  assert.deepEqual(Object.values(OWN).filter((marker) => !MARKERS.includes(marker)), []);
});

// ---- the main transcript: one line of each kind ----

const BASE = Date.now(); // the real clock: the staged clock starts here
const CWD = "/fakehome/work/app";
const T0 = BASE - 3_000_000;
const SESSION = "sess-aaaa-1111";
const ID = { w1: "wwwwwwwwwwwwwwww1", f1: "ffffffffffffffff1", n1: "nnnnnnnnnnnnnnnn1" };
const small = Array.from({ length: 22 }, (_, i) => `sssssssssssssss${String(i).padStart(2, "0")}`);
// An image that a Markdown view would load (R220).
const IMAGE = "![x](https://images.invalid/x.png)";
const MAIN_RESULT = `${OWN.MAIN_RESULT} first line ${IMAGE}\n\n- an "invented" item\n${Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n")}`;
const SUB_RESULT = `${OWN.SUB_RESULT} first line\nsecond line`;

// A line of the kit with some of its keys changed.
const changed = (line, change) => `${JSON.stringify({ ...JSON.parse(line), ...change })}\n`;
const other = (type, rest) => `${JSON.stringify({ type, sessionId: SESSION, timestamp: stamp(T0), ...rest })}\n`;

// Messages with a reminder block (R215). The long one closes after the cut of a text (65536 characters).
const block = (text) => `<system-reminder>\n${text}\n</system-reminder>`;
const withReminder = [
  `${block(`${OWN.REMINDER_LONG} ${filler(70000)} ${OWN.REMINDER_LONG_TAIL}`)}\n\n${OWN.TEXT_LONG}`,
  `${OWN.TEXT_LAST}\n\n${block(OWN.REMINDER_LAST)}`,
  `${OWN.TEXT_MIDDLE_A}\n${block(OWN.REMINDER_MIDDLE)}\n${OWN.TEXT_MIDDLE_B}`,
  `${OWN.TEXT_OPEN}\n<system-reminder>\n${OWN.REMINDER_OPEN} with no end`,
  `<system-reminder>\n${OWN.REMINDER_ALONE} with no end`, // no text is left: not a turn
];

function mainLines() {
  let at = T0;
  const next = () => { at += 1000; return at; };
  return [
    aiTitle({ sessionId: SESSION }),
    other("system", { subtype: "invented", content: OWN.SYSTEM, isMeta: false }),
    // Session start: activity before the first message.
    reply({ at: next(), usage: [100, 0, 0, 10], content: [toolUse("tu_start", "Read", { file_path: `${CWD}/notes.txt` })] }),
    result({ toolUseId: "tu_start", at: next() }),
    // Turn 1, with every line that is not a message of the user after it.
    human({ at: next() }),
    reply({ at: next(), usage: [100, 0, 0, 10], thinking: MARKS.thinking, content: [toolUse("tu_command", "Bash", { command: `echo ${OWN.COMMAND}` })] }),
    changed(result({ toolUseId: "tu_command", at: next() }), { toolUseResult: { stdout: OWN.TOOL_USE_RESULT } }),
    peer({ at: next() }),
    changed(peer({ at: next(), text: OWN.PEER_OPEN }), { isMeta: false }),
    taskNote({ at: next() }),
    metaLine({ at: next() }),
    changed(human({ at: next(), text: OWN.HUMAN_META }), { isMeta: true }),
    compact({ at: next() }),
    changed(human({ at: next(), text: OWN.HUMAN_COMPACT }), { isCompactSummary: true }),
    human({ at: next(), text: OWN.NEW_KIND, origin: "an-invented-kind" }),
    changed(human({ at: next() }), { message: { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_none", content: "invented" }, textBlock(OWN.HUMAN_RESULT)] } }),
    interrupt({ at: next() }),
    commandOut({ at: next() }),
    bashInput({ at: next() }),
    bashInput({ at: next(), origin: "human", text: OWN.BASH_HUMAN }),
    queued({ at: next(), sessionId: SESSION }),
    queued({ at: next(), sessionId: SESSION, operation: "remove", text: OWN.QUEUE_REMOVE }),
    other("last-prompt", { lastPrompt: OWN.LAST_PROMPT }),
    other("attachment", { attachment: { type: "file", content: OWN.ATTACHMENT }, message: { role: "user", content: OWN.ATTACHMENT } }),
    blob({ sessionId: SESSION, calls: [{ id: "tu_command", name: "Bash", input: { command: `echo ${OWN.BLOB}` } }] }),
    other("an-invented-type", { origin: { kind: "human" }, message: { role: "user", content: OWN.UNKNOWN_TYPE } }),
    // Turn 2: a failed step, and inputs that are not the text of a step.
    noOrigin({ at: next() }),
    reply({ at: next(), usage: [100, 0, 0, 10], content: [toolUse("tu_failed", "Bash", { command: `false ${OWN.FAILED_COMMAND}` })] }),
    result({ toolUseId: "tu_failed", at: next(), error: true }),
    reply({ at: next(), content: [toolUse("tu_write", "Write", { file_path: `${CWD}/docs/a.md`, content: OWN.BODY }), toolUse("tu_edit", "Edit", { file_path: `${CWD}/lib/a.js`, old_string: OWN.BODY, new_string: OWN.NEW_TEXT })] }),
    result({ toolUseId: "tu_write", at: next() }),
    result({ toolUseId: "tu_edit", at: next() }),
    // Turns 3 to 7: reminder blocks in other places, and a message with an image that a Markdown view would load.
    ...withReminder.map((text) => human({ at: next(), text })),
    human({ at: next(), text: `${OWN.TEXT_IMAGE} ${IMAGE}` }),
    // Turn 8: the subagents (more than the 20 cards of a turn).
    afterReminder({ at: next() }),
    ...[...small, ID.f1, ID.w1].flatMap((id) => [agentCall(`toolu_${id}`, { description: `Invented call ${id}`, ...(id === ID.f1 ? { prompt: `${MARKS.prompt} ${OWN.PROMPT_IMAGE} ${IMAGE}` } : {}), at: next() }), result({ toolUseId: `toolu_${id}`, at: next() })]),
    // Turn 9: a slash command that the agent answers.
    slash({ at: next() }),
    reply({ at: next(), content: [toolUse("tu_pattern", "Grep", { pattern: OWN.PATTERN })] }),
    result({ toolUseId: "tu_pattern", at: next() }),
    // Turn 10: an image with a text, and the last words of the agent.
    human({ at: next(), image: true }),
    reply({ at: next(), usage: [100, 0, 0, 10] }),
    reply({ at: next(), text: MAIN_RESULT }),
  ];
}

function subagents(fx, sess) {
  const old = { metaMs: BASE - 1_000_000, logMs: BASE - 1_000_000 };
  for (const id of small) fx.subagent(sess, id, { ...old, meta: { finished: true }, lines: [reply({ at: T0, usage: [1, 1, 1, 1], text: "invented" })] });
  fx.subagent(sess, ID.f1, {
    ...old, meta: { finished: true, description: `Finished task ${MARKS.description}` },
    lines: [
      userText({ text: OWN.SUB_USER, at: T0 }),
      assistant({ id: "f-1", at: T0, usage: [5, 5, 5, 5], content: [toolUse("fu_1", "Bash", { command: `echo ${OWN.SUB_COMMAND}` })] }),
      toolResult({ toolUseId: "fu_1", at: T0 + 1000, output: OWN.SUB_OUTPUT, error: true }),
      assistant({ id: "f-2", at: T0 + 2000, usage: [5, 5, 5, 5], content: [handback("fu_2", SUB_RESULT)] }),
    ],
  });
  fx.subagent(sess, ID.w1, {
    metaMs: BASE - 5000, logMs: BASE - 4000,
    lines: [
      userText({ text: OWN.SUB_USER, at: T0 }),
      agentCall(`toolu_${ID.n1}`, { description: "Nested call", prompt: OWN.NESTED_PROMPT, at: T0 }),
      assistant({ id: "w-2", at: BASE - 4000, usage: [5, 5, 5, 5], content: [toolUse("wu_1", "Bash", { command: `echo ${OWN.SUB_COMMAND}` })] }),
    ],
  });
  fx.subagent(sess, ID.n1, { ...old, meta: { finished: true, parentAgentId: ID.w1, spawnDepth: 2 }, lines: [userText({ text: OWN.SUB_USER, at: T0 }), reply({ at: T0, text: "invented" })] });
}

function world({ scripts } = {}) {
  const fx = fixture();
  const d = deps(fx, scripts ? { scripts } : {});
  const S = fx.session({ pid: 4101, sessionId: SESSION, cwd: CWD, startedAt: BASE - 3_600_000 });
  writeMain(fx, S, mainLines());
  subagents(fx, S);
  d.terminal("t1", { pid: 4101, cwd: CWD });
  d.script((command) => command === "/usr/bin/pgrep", { code: 1, stdout: "" });
  d.script((command) => command === "git", { code: 0, stdout: "" }); // the Changes number of the rail and of the pane header
  return { fx, d, S };
}

// ---- the guards ----

// Every text argument and text child of a drawn tree, with the place that holds it: "<list>/<kind of row key>", "sub-prompt" or "".
// `markdown`: a Markdown view draws it. `html`: that view renders raw HTML, which is so until it calls raw_html(false).
export function drawnParts(node, where = "", out = []) {
  if (typeof node === "string") { out.push({ where, text: node }); return out; }
  if (!node || !Array.isArray(node.kids)) return out;
  const place = node.nodeId === "sub-prompt" ? "sub-prompt" : where;
  for (const [, args] of node.calls) for (const a of args) if (typeof a === "string") out.push({ where: place, text: a });
  if (typeof node.arg === "string") out.push({ where: place, text: node.arg });
  if (node.kind === "text-view") {
    const raw = node.calls.filter(([name]) => name === "raw_html");
    out.push({ where: place, text: String(node.arg.markdown), markdown: true, html: raw.length === 0 || raw.some(([, args]) => args[0] !== false) });
  }
  node.kids.forEach((kid, i) => drawnParts(kid, Array.isArray(node.keys) ? `${node.arg}/${node.keys[i].split(":")[0]}` : place, out));
  return out;
}

// Faults of what was drawn: a marker that is never drawn, a message outside a turn header and the tab, a prompt outside the tab, an
// image in a Markdown view, a Markdown view that renders raw HTML (`<img src>` loads too).
export function drawnFaults(parts) {
  const faults = [];
  const check = (markers, places) => {
    for (const { where, text } of parts) for (const marker of markers) if (text.includes(marker) && !places.includes(where)) faults.push(`${marker} in ${where || "the module"}`);
  };
  check(NEVER_DRAWN, []);
  check([...MESSAGES, OWN.LATE_HUMAN], ["ag-timeline/t", "sub-prompt"]);
  check(PROMPTS, ["sub-prompt"]);
  for (const { where, text, markdown, html } of parts) {
    if (markdown && text.includes("![")) faults.push(`an image in the Markdown of ${where || "the module"}`);
    if (html) faults.push(`raw HTML in the Markdown of ${where || "the module"}`);
  }
  return [...new Set(faults)];
}

// Records every console call, network call and browser store write of the process while it is on.
function recorder() {
  const calls = { console: [], network: [], stores: [] };
  const undo = [];
  const put = (object, key, value) => {
    const had = Object.getOwnPropertyDescriptor(object, key);
    Object.defineProperty(object, key, { configurable: true, writable: true, value });
    undo.push(() => (had ? Object.defineProperty(object, key, had) : delete object[key]));
  };
  for (const name of ["log", "info", "warn", "error", "debug"]) put(console, name, (...args) => { calls.console.push([name, args.map(String)]); });
  put(globalThis, "fetch", async (...args) => { calls.network.push(args.map(String)); throw new Error("no network"); });
  put(globalThis, "WebSocket", function Socket(url) { calls.network.push([String(url)]); });
  for (const name of ["localStorage", "sessionStorage"]) put(globalThis, name, { getItem: () => null, setItem: (...args) => { calls.stores.push([name, args.map(String)]); } });
  return { calls, stop: () => { while (undo.length) undo.pop()(); } };
}

// What the mods keep for each other in the process, outside setShared: every value under a "slate-herdr." symbol, with its answers awaited.
async function sharedMemory() {
  const out = {};
  for (const symbol of Object.getOwnPropertySymbols(globalThis).filter((s) => s.description?.startsWith("slate-herdr."))) {
    const value = globalThis[symbol];
    const entries = value instanceof Map ? [...value] : [["", value]];
    out[symbol.description] = await Promise.all(entries.map(async ([key, entry]) => [key, { ...entry, answer: await entry?.answer }]));
  }
  return out;
}

// The code of a source text, as the locked critical-subagents-readonly test reads it (importing that file would run its tests here): comments
// dropped, strings kept, regex literals dropped, so that a quote inside one cannot hide the code after it.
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

// The code of the new files has no write, store, log, network, program, notice or clipboard call.
const NEW_FILES = ["agents-timeline.js", "agents-summary.js", "agents-timeline-view.js", "agents-summary-view.js"];
const PURE_FILES = ["agents-timeline.js", "agents-summary.js"];
const FORBIDDEN = [
  ["a shared write", /\bsetShared\s*\(/], ["a file write", /\bwriteTextFile\b/], ["a browser store", /\b(?:localStorage|sessionStorage|indexedDB)\b/], ["a log", /\bconsole\s*[.[]/],
  ["the network", /\bfetch\s*\(|\bWebSocket\b|\bXMLHttpRequest\b|\bsendBeacon\b|https?:\/\//], ["a program", /\b(?:exec|run|hc)\s*\(\s*["'`[]/], ["a notice", /\bnotify\s*\(\s*\{/],
  ["the clipboard", /\bwrite_to_clipboard\b/], ["process memory", /\bglobalThis\b/], ["a dynamic import", /\bimport\s*\(/],
];
const HOST_NAMES = /\b(?:setShared|exec|run|hc|notify|writeTextFile|readTextFile)\b/;
export function newFileFaults(text, { pure = false } = {}) {
  const code = codeOf(text);
  const faults = FORBIDDEN.filter(([, re]) => re.test(code)).map(([what]) => what);
  for (const [, names, , from] of code.matchAll(/\b(?:import|export)\b\s*([^"'`;]*?)\s*from\s*(["'`])([^"'`]*)\2/g)) {
    if (!/^(?:herdr|gpui-kit|gpui-base|\.\/[\w-]+\.js)$/.test(from)) faults.push(`an import of ${from}`);
    if (pure && !from.startsWith("./")) faults.push(`a pure file imports ${from}`);
    // A host module is imported name by name: a namespace or a default import hides which calls are used.
    if (!from.startsWith("./") && !/^\{[^}]*\}$/.test(names)) faults.push(`${from} is not imported by name: ${names}`);
    if (from === "herdr" && HOST_NAMES.test(names)) faults.push(`a host call imported: ${names}`);
  }
  return faults;
}

// ---- controls ----

test("control: the guard of the drawn texts finds a planted marker in a text, a tooltip, a label, a row and a text view, and a message or a prompt out of its place", async () => {
  const fx = fixture();
  const w = await stage({ fx, deps: deps(fx) });
  try {
    const { el } = w.k;
    const view = (markdown) => el("text-view", { id: "a", markdown }).raw_html(false);
    const faults = (node) => drawnFaults(drawnParts(el("div").child(node)));
    const row = (key, text) => Object.assign(el("virtual", "ag-timeline").children([el("div").child(el("div").child(text))]), { keys: [key] });
    for (const marker of NEVER_DRAWN) {
      for (const node of [el("div").child(`x ${marker} y`), el("div").tooltip(marker), el("div").accessibility_label(marker), view(marker), row("t:1", marker), row("a:tu", marker), el("div").id("sub-prompt").child(el("div").child(marker))]) {
        assert.equal(faults(node).length, 1, marker);
      }
    }
    for (const marker of MESSAGES) {
      assert.deepEqual(faults(row("t:1", marker)), []);
      assert.deepEqual(faults(el("div").id("sub-prompt").child(view(marker))), []);
      for (const node of [el("div").child(marker), row("a:tu", marker), row("c:a1", marker), el("div").id("ag-summary").child(marker)]) assert.equal(faults(node).length, 1, marker);
    }
    assert.deepEqual(faults(view(IMAGE)), ["an image in the Markdown of the module"]);
    assert.deepEqual(faults(el("div").id("sub-prompt").child(view(`a ${IMAGE}`))), ["an image in the Markdown of sub-prompt"]);
    assert.deepEqual([faults(view(IMAGE.replace("![", "!\u2060["))), faults(row("t:1", IMAGE))], [[], []], "a broken mark and a plain text load nothing");
    const html = () => el("text-view", { id: "a", markdown: "plain" });
    for (const node of [html(), html().raw_html(true), html().raw_html(false).raw_html(true), html().selectable(true)]) assert.deepEqual(faults(node), ["raw HTML in the Markdown of the module"]);
    assert.deepEqual(faults(el("div").id("sub-prompt").child(html())), ["raw HTML in the Markdown of sub-prompt"]);
    assert.deepEqual(faults(view("plain")), []);
    for (const marker of PROMPTS) {
      assert.deepEqual(faults(el("div").id("sub-prompt").child(marker)), []);
      for (const node of [row("t:1", marker), row("c:a1", marker), el("div").tooltip(marker)]) assert.equal(faults(node).length, 1, marker);
    }
  } finally { w.close(); fx.remove(); }
});

test("control: the marker check finds a planted marker in any surface, and the recorder sees a planted log, network call and browser store", async () => {
  assert.deepEqual(leaks([["slate-herdr.sections.subagents", { v: 1, note: `x ${MARKS.human}` }]], MARKERS), [MARKS.human]);
  assert.deepEqual(leaks([{ title: "finished" }], MARKERS), []);
  const rec = recorder();
  try {
    console.log(MARKS.title);
    await assert.rejects(fetch(`https://example.invalid/${MARKS.peer}`));
    globalThis.localStorage.setItem("k", MARKS.human);
  } finally { rec.stop(); }
  assert.deepEqual([leaks(rec.calls.console, MARKERS), leaks(rec.calls.network, MARKERS), leaks(rec.calls.stores, MARKERS)], [[MARKS.title], [MARKS.peer], [MARKS.human]]);
  const key = Symbol.for("slate-herdr.planted");
  globalThis[key] = new Map([["t1", { answer: Promise.resolve({ title: MARKS.title }) }]]);
  try { assert.deepEqual(leaks(await sharedMemory(), MARKERS), [MARKS.title]); } finally { delete globalThis[key]; }
});

test("control: the scan of a new file flags each planted fault and accepts a clean file", () => {
  assert.deepEqual(newFileFaults('import { WORDS } from "./subagents.js";\nexport const f = (x) => /a/.exec(x);\n', { pure: true }), []);
  assert.deepEqual(newFileFaults('import { div } from "gpui-kit";\nimport { v_virtual_list } from "gpui-base";\n'), []);
  for (const bad of ['setShared("k", 1);', 'await writeTextFile("/x", "y");', 'localStorage.setItem("a", "b");', "console.log(1);", 'fetch("/x");', 'exec("/bin/rm", []);', 'notify({ title: "x" });',
    "cx.write_to_clipboard(x);", "globalThis.x = 1;", 'await import("./x.js");', 'import fs from "node:fs";', 'import { theme, exec } from "herdr";', 'import { exec as e } from "herdr";',
    'import * as h from "herdr";\nh.exec(a, b);', 'import*as h from "herdr";', 'import h from "herdr";', 'import h, { theme } from "herdr";', 'import * as b from "gpui-base";', 'export * from "herdr";', 'export { exec } from "herdr";',
    '/* a comment */ console.log(1);', 'const re = /["\']/; console.log(re);', 'const u = "https://example.invalid";']) assert.notDeepEqual(newFileFaults(`const a = 1;\n${bad}\n`), [], bad);
  assert.notDeepEqual(newFileFaults('import { theme } from "herdr";\n', { pure: true }), []);
  assert.deepEqual(newFileFaults('// No setShared(x), localStorage, console.log or https://example.invalid here.\n/* import * as h from "herdr"; fetch("x") */\nexport const f = 1; // globalThis\n', { pure: true }), [], "a comment is not code");
});

// ---- the source ----

test("AC-AG-33 the new files of the module exist and have no shared write, file write, store, log, network, program, notice or clipboard call; the two models are pure", () => {
  for (const name of NEW_FILES) {
    const file = join(ROOT, "mods/sh-subagents", name);
    assert.ok(existsSync(file), `mods/sh-subagents/${name} exists`);
    assert.deepEqual(newFileFaults(readFileSync(file, "utf8"), { pure: PURE_FILES.includes(name) }), [], name);
  }
});

// ---- what the scripts give and what the reader keeps ----

// The raw output of the read script over the whole file.
async function rawRead(d, file) {
  const { readArgs, WINDOW_BYTES } = await load("lib/subagents-claude.js");
  const [command, args] = readArgs({ file, offset: 0, window: WINDOW_BYTES });
  const r = await d.exec(command, args, { timeout: 20000 });
  assert.equal(r.code, 0, r.stderr);
  return r.stdout;
}

test("control: every marker that must not be read is in the fixture, and a script that gives whole lines is caught", async () => {
  // The planted fault: a read script that prints the window as it is.
  const real = await load("lib/subagents-claude.js");
  const planted = '/usr/bin/tail -c "+$(($2 + 1))" "$1" | /usr/bin/head -c "$3"';
  const { fx, d, S } = world({ scripts: { LIST_SCRIPT: real.LIST_SCRIPT, READ_SCRIPT: planted } });
  const r = await d.exec("/bin/sh", ["-c", planted, "sh", mainPath(S), "0", "4194304"], { timeout: 20000 });
  for (const marker of [...NOT_READ, ...NOT_KEPT]) assert.ok(r.stdout.includes(marker), `${marker} is in the main transcript`);
  assert.notDeepEqual(leaks(r.stdout, NOT_READ), []);
  fx.remove();
});

test("AC-AG-33 the read script over a main transcript gives the messages, the title and the steps, and no text of any other line", async () => {
  const { fx, d, S } = world();
  const out = await rawRead(d, mainPath(S));
  for (const marker of [...MESSAGES, MARKS.title, MARKS.prompt, OWN.COMMAND, OWN.MAIN_RESULT]) assert.ok(out.includes(marker), `${marker} is given`);
  assert.deepEqual(leaks(out, NOT_READ), []);
  const kinds = new Set(out.split("\n").filter(Boolean).map((line) => JSON.parse(line).k));
  assert.deepEqual([...kinds].sort(), ["a", "h", "t", "u", "z"]);
  fx.remove();
});

test("AC-AG-33 the read script gives no user text for a subagent transcript, and the list script gives no text of the main transcript", async () => {
  const { listArgs, projectSlug } = await load("lib/subagents-claude.js");
  const { fx, d, S } = world();
  const sub = await rawRead(d, join(S.dir, `agent-${ID.f1}.jsonl`));
  assert.ok(sub.includes(OWN.SUB_COMMAND) && sub.includes(OWN.SUB_RESULT), "control: the steps and the result are given");
  assert.deepEqual(leaks(sub, [OWN.SUB_USER, OWN.SUB_OUTPUT]), []);
  const [command, args] = listArgs({ home: fx.home, slug: projectSlug(CWD), sessionId: SESSION });
  const listed = await d.exec(command, args, { timeout: 5000 });
  assert.ok(listed.stdout.split("\n").includes(`P\t${mainPath(S)}`), "the list names the main transcript");
  assert.deepEqual(leaks(listed.stdout, MARKERS.filter((marker) => marker !== MARKS.description)), []);
  fx.remove();
});

test("AC-AG-33 the detail of the main agent keeps the messages and the title, and no text of a line that is neither a message nor its own output", async () => {
  const { read, emptyDetail } = await load("lib/subagents-claude.js");
  const { fx, d, S } = world();
  const size = readFileSync(mainPath(S)).length;
  const detail = await read({ file: mainPath(S), detail: emptyDetail(), size, alive: () => true }, d);
  assert.equal(detail.offset, size, "the whole file is read");
  for (const marker of [...MESSAGES, MARKS.title]) assert.deepEqual(leaks(detail.talk, [marker]), [marker], `${marker} is kept`);
  assert.deepEqual(leaks(detail, [...NOT_READ, ...NOT_KEPT]), []);
  assert.ok(!JSON.stringify(detail.talk).includes("system-reminder"), "no part of a reminder block is in the text of a turn");
  assert.equal(detail.talk.turns.length, 10, "a message with only a reminder block, a command output and a \"!\" line are no turn");
  fx.remove();
});

// ---- the run: every flow of the module, with the rail and a pane header beside it ----

const SECTIONS_KEY = "slate-herdr.sections.subagents";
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

async function runFlows() {
  const { fx, d, S } = world();
  const rec = recorder();
  const w = await stage({ fx, deps: d, modules: SIX, active: "subagents", start: BASE });
  try {
    const main = mainPath(S);
    const tree0 = fx.tree();
    w.world.spaces = [{ ...w.world.spaces[0], tabs: [{ id: "tab1", active: true }] }];
    const setStatus = (status) => w.setPanes([{ ...pane({ pane: "p1", terminal: "t1", cwd: CWD }), status }]);
    setStatus("idle");
    w.setFocus("t1", { cwd: fx.home });
    const m = await mountSubagents(w);
    const r = await mountRail(w);
    const p = await mountMod(w, "mods/sh-pane/main.js", { props: { pane: "p1", terminal: "t1" } }); // last: the kit has one props()
    const parts = { module: [], others: [] };
    const seen = { module: new Set(), others: new Set() };
    const keep = (name, tree) => {
      for (const part of drawnParts(tree)) {
        const key = `${part.where}\0${part.markdown === true}\0${part.html === true}\0${part.text}`;
        if (!seen[name].has(key)) { seen[name].add(key); parts[name].push(part); }
      }
    };
    for (const [view, name] of [[m, "module"], [r, "others"], [p, "others"]]) {
      const draw = view.draw;
      view.draw = () => { const tree = draw(); keep(name, tree); return tree; };
    }
    const now = () => drawnParts(m.tree);
    const drawn = (text, where) => () => now().some((x) => x.text.includes(text) && (where === undefined || x.where === where));
    const must = async (what, done) => { assert.ok(await until(w, m, done), `flow: ${what}`); };
    const keys = (kind) => m.keys("ag-timeline").filter((key) => key.startsWith(`${kind}:`));
    const settle = async () => { await w.idle(); m.draw(); r.draw(); p.draw(); };
    const press = async (list, key) => { m.press(list, key); await settle(); };
    const click = async (id) => { const node = m.byId(id); assert.ok(node, `flow: ${id} is drawn`); m.click(node); await settle(); };
    const back = () => click("sub-back");

    await must("the timeline of the main transcript is drawn (list ag-timeline) with its title", () => keys("t").length > 0 && drawn(MARKS.title)());
    await settle();
    // Folds: the oldest turn opened and folded again; every card of the turn with more than 20.
    for (let i = 0; i < 2; i++) await press("ag-timeline", "t:1");
    if (!keys("a").includes("a:tu_command")) await press("ag-timeline", "t:1");
    await must("the activity line of turn 1 is drawn", drawn(OWN.COMMAND, "ag-timeline/a"));
    assert.equal(keys("m").length, 1, "flow: a row 'Show n more subagents' is drawn");
    await press("ag-timeline", keys("m")[0]);
    assert.equal(keys("c").length, 24, "flow: every card is drawn");
    // Only failed in the timeline and in the list; the two views.
    await click("ag-failed");
    await click("ag-view-subagents");
    await click("ag-failed");
    // Finished is closed at first: its header opens it (the one shared write).
    await click("finished");
    await must("the Finished list is drawn", () => m.keys("sub-finished").includes(ID.f1));
    await press("sub-working", ID.w1);
    await must("the steps of the Working subagent are drawn", drawn(OWN.SUB_COMMAND, "sub-steps/wu_1"));
    await back();
    await click("ag-view-timeline");

    // The detail of the main agent from an activity line: a step with its whole text, Only failed, an Agent step.
    const mainFlow = async () => {
      await press("ag-timeline", "a:tu_command");
      assert.ok(m.byId("sub-detail-@main"), "flow: an activity line opens the main agent");
      await must("the steps of the main agent are drawn", drawn(OWN.PATTERN, "sub-steps/tu_pattern"));
      await press("sub-steps", "tu_command");
      await press("sub-steps", "tu_write");
      await click("sub-failed");
      await click("sub-failed");
      await click("sub-tab-prompt");
      for (const marker of MESSAGES) await must(`${marker} is drawn in the tab Prompts`, drawn(marker, "sub-prompt"));
      await click("sub-tab-result");
      await must("the result of the main agent is drawn", drawn(OWN.MAIN_RESULT));
      await click("sub-copy");
      await click("sub-open");
      d.openResult = { code: 1, stdout: "", stderr: "The file does not exist." };
      await click("sub-open");
      d.openResult = { code: 0, stdout: "", stderr: "" };
      await click("sub-tab-steps");
      await press("sub-steps", `toolu_${ID.f1}`);
      assert.ok(m.byId(`sub-detail-${ID.f1}`), "flow: an Agent step opens its subagent");
    };
    const subFlow = async () => {
      await click("sub-tab-prompt");
      await must("the prompt of the subagent is drawn in its tab", drawn(MARKS.prompt, "sub-prompt"));
      await click("sub-tab-steps");
      await click("sub-tab-result");
      await must("the result of the subagent is drawn", drawn(OWN.SUB_RESULT));
      await click("sub-copy");
      await click("sub-open");
    };
    await mainFlow();
    await subFlow();
    await back();
    await press("ag-timeline", `c:${ID.w1}`);
    await back();
    await press("ag-timeline", `n:${ID.n1}`);
    await click("sub-tab-prompt");
    await must("the prompt of the nested subagent is drawn in its tab", drawn(OWN.NESTED_PROMPT, "sub-prompt"));
    await back();
    for (const marker of MESSAGES) await must(`${marker} is drawn in the header of its turn`, drawn(marker, "ag-timeline/t"));

    // The same at full width, where the detail and the timeline are drawn together.
    w.state.layout.children[0].hidden = true;
    m.draw();
    await click("ag-summary");
    assert.ok(m.byId("sub-detail-@main") && keys("t").length > 0, "flow: at full width the detail is beside the timeline");
    await mainFlow();
    await subFlow();
    w.setLayout({});
    m.draw();
    await back();
    const treeMid = fx.tree();

    // Every state of the main agent.
    for (const status of ["working", "blocked", "done", null, "idle"]) {
      setStatus(status);
      m.draw();
      await click("ag-summary");
      for (const tab of ["steps", "prompt", "result"]) await click(`sub-tab-${tab}`);
      await back();
    }
    // New lines while the module is shown: a message, and lines that are not one.
    fx.append(main, peer({ text: OWN.LATE_PEER, at: BASE - 2000 }));
    fx.append(main, queued({ text: OWN.LATE_QUEUE, at: BASE - 1900, sessionId: SESSION }));
    fx.append(main, human({ text: OWN.LATE_HUMAN, at: BASE - 1800 }));
    await must("a new message is a new turn", drawn(OWN.LATE_HUMAN, "ag-timeline/t"));
    // A subagent ends: the rail posts its notice.
    const toasts = w.toasts.length;
    fx.subagent(S, ID.w1, { meta: { finished: true }, noLog: true, metaMs: BASE - 1000 });
    const treeMutated = fx.tree();
    assert.ok(await until(w, r, () => w.toasts.length > toasts), "flow: the end of a subagent posts a notice");
    // Focus on a mod pane, and a hidden window.
    w.setFocus(null, { cwd: fx.home });
    for (let i = 0; i < 2; i++) { await tick(w); await settle(); }
    w.setVisible(false);
    await tick(w);
    w.setVisible(true);
    await tick(w);
    await settle();

    const plain = (value) => JSON.parse(JSON.stringify(value));
    return {
      parts, tree0, treeMid, treeMutated, treeEnd: fx.tree(), main, sub: join(S.dir, `agent-${ID.f1}.jsonl`), memory: await sharedMemory(), recorded: rec.calls,
      sets: plain(w.sets), shared: plain(w.state.shared), toasts: plain(w.toasts), runs: plain(w.runs), clipboard: plain(w.clipboard), writes: plain(w.writes),
      execs: d.calls.exec.map((c) => ({ command: c.command, args: c.args, options: plain(c.options ?? {}), kind: c.kind })), hc: plain(d.calls.hc), reads: [...d.calls.read], refused: [...d.refused], errors: w.errors.map(String),
    };
  } finally {
    rec.stop();
    w.close();
    fx.remove();
  }
}

let evidence = null;
const flows = () => (evidence ??= runFlows());

test("AC-AG-33 the flows ran: both views, folds, every card, the three tabs of the main agent and of a subagent, copy, open, full width, each state, new lines, a notice", async () => {
  const e = await flows();
  assert.deepEqual([e.errors, e.refused], [[], []]);
  for (const marker of [...MESSAGES, ...PROMPTS, ...OTHER_DRAWN, OWN.LATE_HUMAN, MARKS.description]) assert.ok(e.parts.module.some((x) => x.text.includes(marker)), `control: ${marker} was drawn`);
  const views = e.parts.module.filter((x) => x.markdown);
  for (const marker of [OWN.MAIN_RESULT, OWN.TEXT_IMAGE, OWN.PROMPT_IMAGE]) assert.ok(views.some((x) => x.text.includes(marker)), `control: a Markdown view drew ${marker}, which has an image beside it`);
});

test("AC-AG-33 what G11 forbids is never drawn; a message is drawn only in its turn header and in Prompts, the prompt of a subagent only in Prompt; no Markdown view gets an image or renders raw HTML", async () => {
  const e = await flows();
  assert.deepEqual(drawnFaults(e.parts.module), []);
});

test("AC-AG-33 the rail and the pane header draw no text of the main transcript", async () => {
  const e = await flows();
  assert.ok(e.parts.others.length > 0, "control: they were drawn");
  assert.deepEqual(leaks(e.parts.others, MARKERS.filter((marker) => marker !== MARKS.description)), []);
});

test("AC-AG-33 no marker is in setShared, the shared state, the memory that the mods share, a notice, a run() call, a file write, a store, a log, the network or a program argument", async () => {
  const e = await flows();
  assert.ok(Object.keys(e.memory).length > 0, "control: the mods share a memory");
  const described = MARKERS.filter((marker) => marker !== MARKS.description); // the description of a row is in the snapshot and in the notice, as today
  for (const [name, surface, markers] of [["setShared", e.sets, MARKERS], ["shared state", e.shared, MARKERS], ["shared memory", e.memory, described], ["notices", e.toasts, described], ["run()", e.runs, MARKERS],
    ["writeTextFile", e.writes, MARKERS], ["exec arguments", e.execs, MARKERS], ["hc arguments", e.hc, MARKERS], ["paths read", e.reads, MARKERS]]) assert.deepEqual(leaks(surface, markers), [], name);
  assert.deepEqual(e.recorded, { console: [], network: [], stores: [] });
  assert.deepEqual(e.writes, []);
});

test("AC-AG-33 the only shared write is the sections record, with its own words: no view, fold or choice is stored", async () => {
  const e = await flows();
  assert.ok(e.sets.length >= 1, "control: the press on Finished wrote the record");
  const strings = (v) => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => [k, ...strings(x)]) : []);
  const allowed = ["v", "sizes", "collapsed", "hidden", "max", "before", "epoch", "working", "finished", "steps"];
  for (const [key, value] of e.sets) {
    assert.equal(key, SECTIONS_KEY);
    assert.deepEqual(strings(value).filter((s) => !allowed.includes(s)), []);
  }
  assert.deepEqual(Object.keys(e.shared), [SECTIONS_KEY]);
});

test("AC-AG-33 the clipboard gets text only from the presses on Copy result: the whole result of the agent that is open", async () => {
  const e = await flows();
  assert.deepEqual(e.clipboard, [MAIN_RESULT, SUB_RESULT, MAIN_RESULT, SUB_RESULT]);
});

test("AC-AG-33 the programs are the two scripts, git and open with a transcript of this session; readTextFile reads only the session file", async () => {
  const e = await flows();
  const { LIST_SCRIPT, READ_SCRIPT } = await load("lib/subagents-claude.js");
  const opens = e.execs.filter((c) => c.command === "/usr/bin/open").map((c) => c.args);
  const round = [e.main, e.main, e.sub].map((file) => ["-t", file]);
  assert.deepEqual(opens, [...round, ...round]);
  for (const c of e.execs.filter((x) => x.command !== "/usr/bin/open" && x.command !== "git")) {
    assert.equal(c.command, "/bin/sh");
    assert.ok(c.args[1] === LIST_SCRIPT || c.args[1] === READ_SCRIPT, "a constant script");
  }
  assert.ok(e.execs.some((c) => c.kind === "read" && c.args[3] === e.main), "control: the main transcript was read by the script");
  for (const file of e.reads) assert.match(file, /\/\.claude\/sessions\/4101\.json$/);
});

test("AC-AG-33 no file is made, changed or removed by the flows", async () => {
  const e = await flows();
  assert.deepEqual(e.treeMid, e.tree0, "after the presses");
  assert.deepEqual(e.treeEnd, e.treeMutated, "after the new lines, the notice and the hidden window");
});

test("control: the tree check finds a planted file", () => {
  const fx = fixture();
  const before = fx.tree();
  writeFileSync(join(fx.home, "planted.txt"), "x");
  assert.notDeepEqual(fx.tree(), before);
  fx.remove();
});
