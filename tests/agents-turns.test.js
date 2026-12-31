// AC-AG-10, 11, 12, 24, spec G1, G2 and OD-AG-5, probes P-AG-1a to 1e, plan AG.2, rulings R191, R193, R202, R215, R223, R224: what a turn is.
//   turnOf(record)   an h record -> { text, image, command } | null
//   detail.talk.turns[] = { at, atMs, text, image, command, replies }    a command is kept there; the timeline leaves out one with 0 replies
//   timelineOf(...).items[].key: "t:<n>" for a turn header ("t:0" is "Session start"), "a:<step id>" for an activity line
//   titleOf(talk, session)
// Parts: the first two sections need lib/subagents-claude.js only (task K1); "the headers" needs lib/subagents.js (K2) and
// mods/sh-subagents/agents-timeline.js (K3); "the title" needs mods/sh-subagents/agents-summary.js (K4).
import { test } from "node:test";
import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { fixture, deps, toolUse, textBlock, stamp, filler } from "./support/subagents-kit.js";
import { MARKS, writeMain, human, noOrigin, peer, taskNote, metaLine, compact, interrupt, commandOut, bashInput, afterReminder, slash, queued, reply, result, aiTitle } from "./support/agents-kit.js";

const root = new URL("../", import.meta.url);
async function load(rel) {
  try { return await import(new URL(rel, root)); } catch (e) { throw new Error(`cannot load ${rel}: ${e.message}`); }
}
const claude = () => load("lib/subagents-claude.js");
const timeline = () => load("mods/sh-subagents/agents-timeline.js");
const summary = () => load("mods/sh-subagents/agents-summary.js");

const T0 = 1_800_000_000_000;
const MIN = 60_000;
const CWD = "/fakehome/work/app";
const C = (...codes) => String.fromCodePoint(...codes);
const bash = (id, at = 0) => reply({ id: `m-${id}`, at, content: [toolUse(id, "Bash", { command: `echo ${id}` })] });

// The detail of a main transcript with these lines, through the real scripts. `more`: lines written after a first read.
async function talkOf(lines, more = null) {
  const c = await claude();
  const fx = fixture();
  try {
    const d = deps(fx);
    const file = writeMain(fx, fx.session({ pid: 4242, sessionId: "sess-1", cwd: CWD }), lines);
    const read = (detail) => c.read({ file, detail, size: statSync(file).size, alive: () => true }, d);
    let detail = await read(c.emptyDetail());
    if (more) {
      for (const line of more) fx.append(file, line);
      detail = await read(detail);
    }
    assert.equal(detail.failed, false);
    assert.deepEqual(d.refused, []);
    return detail;
  } finally { fx.remove(); }
}
// The records of the read script for a main transcript with these lines.
async function recordsOf(lines) {
  const c = await claude();
  const fx = fixture();
  try {
    const file = writeMain(fx, fx.session({ pid: 4242, sessionId: "sess-1", cwd: CWD }), lines);
    const [command, args] = c.readArgs({ file, offset: 0, window: c.WINDOW_BYTES });
    const chunk = c.parseChunk((await deps(fx).exec(command, args, { timeout: 20000 })).stdout);
    assert.equal(chunk.complete, true);
    return chunk.records;
  } finally { fx.remove(); }
}
const turns = (detail) => detail.talk?.turns ?? [];
const shape = (t) => (t ? { text: t.text, image: t.image === true, command: t.command === true } : t);
const plain = (text) => ({ text, image: false, command: false });

// ---- one line of each kind (AC-AG-10) ----

const raw = (over) => ({ type: "user", timestamp: stamp(T0), message: { role: "user", content: "Invented raw text" }, ...over });
const twice = `<system-reminder>\n${MARKS.reminder}\n</system-reminder>\n<system-reminder>${MARKS.reminder}</system-reminder>\n`;
const IMAGE = { type: "image", source: { type: "base64", media_type: "image/png", data: "aW52ZW50ZWQ=" } };

// [what the line is, the line, the turn it opens or null]
const KINDS = [
  ["human text", human({ text: "Invented question", at: T0 }), plain("Invented question")],
  ["human text in blocks", raw({ origin: { kind: "human" }, message: { role: "user", content: [textBlock("Invented block")] } }), plain("Invented block")],
  ["a human image only", human({ text: "", image: true, at: T0 }), { text: "", image: true, command: false }],
  ["a human image and text", human({ text: "Invented picture", image: true, at: T0 }), { text: "Invented picture", image: true, command: false }],
  ["human text that starts with a tag", human({ text: "<section> invented markup", at: T0 }), plain("<section> invented markup")],
  ["no origin, plain text", noOrigin({ text: "Invented old text", at: T0 }), plain("Invented old text")],
  ["no origin, text with a tag later", noOrigin({ text: "Invented a < b and <b>", at: T0 }), plain("Invented a < b and <b>")],
  ["no origin, an image only", human({ origin: null, text: "", image: true, at: T0 }), { text: "", image: true, command: false }],
  ["a human message after a reminder block", afterReminder({ text: "Invented after", at: T0 }), plain("Invented after")],
  ["a message after a reminder block, no origin", afterReminder({ text: "Invented after", origin: null, at: T0 }), plain("Invented after")],
  ["a message after two reminder blocks", human({ text: `${twice}Invented after`, at: T0 }), plain("Invented after")],
  ["a queued message: its user line", human({ text: "Invented queued", at: T0 }), plain("Invented queued"), [queued({ text: "Invented queued" }), queued({ operation: "dequeue" })]],
  ["a reminder block with no text after it", afterReminder({ text: "", at: T0 }), null],
  ["a reminder block and an image", raw({ origin: { kind: "human" }, message: { role: "user", content: [textBlock(twice), IMAGE] } }), { text: "", image: true, command: false }],
  ["human text of white space only", human({ text: " \n ", at: T0 }), null],
  ["a tool result", result({ toolUseId: "none", at: T0 }), null],
  ["a tool result with a text beside it", raw({ origin: { kind: "human" }, message: { role: "user", content: [{ type: "tool_result", tool_use_id: "none", content: "x" }, textBlock("Invented")] } }), null],
  ["a peer message", peer({ at: T0 }), null],
  ["a peer message that is not isMeta", raw({ origin: { kind: "peer" } }), null],
  ["a task notification", taskNote({ at: T0 }), null],
  ["an isMeta line", metaLine({ at: T0 }), null],
  ["an isMeta line with origin human", raw({ origin: { kind: "human" }, isMeta: true }), null],
  ["the caveat of a local command", metaLine({ text: "<local-command-caveat>Invented</local-command-caveat>", at: T0 }), null],
  ["a compact summary", compact({ at: T0 }), null],
  ["a compact summary with origin human", raw({ origin: { kind: "human" }, isCompactSummary: true }), null],
  ["an interrupt mark", interrupt({ at: T0 }), null],
  ["an interrupt mark in a tool use", interrupt({ text: "[Request interrupted by user for tool use]", at: T0 }), null],
  ["the output of a command", commandOut({ at: T0 }), null],
  ["the output of a ! line", noOrigin({ text: "<bash-stdout>Invented</bash-stdout><bash-stderr></bash-stderr>", at: T0 }), null],
  ["a ! line with no origin", bashInput({ at: T0 }), null],
  ["a ! line with origin human", bashInput({ origin: "human", at: T0 }), null],
  ["a queue line with no user line", queued({ at: T0 }), null],
];

for (const [name, line, want, before = []] of KINDS) {
  test(`AC-AG-10 ${name} ${want ? "opens a turn" : "opens no turn, and the activity after it stays in the open one"}`, async () => {
    // A plain message first and one step after: a kind that opens nothing leaves both in the first turn.
    const detail = await talkOf([human({ text: "Invented anchor", at: T0 - 5 }), ...before, line, bash("tu1", T0 + 1)]);
    assert.deepEqual(turns(detail).map(shape), [plain("Invented anchor"), ...(want ? [want] : [])]);
    assert.deepEqual(turns(detail).map((t) => t.replies), want ? [0, 1] : [1]);
    assert.deepEqual(detail.steps.map((s) => s.id), ["tu1"]);
    assert.doesNotMatch(JSON.stringify(detail), /MARK-AG-/, "no text of the line is kept");
  });
}

// ---- reminder blocks (R215) ----

// The ruling does not say what white space stays where a block was, so runs of it compare as one space.
const words = (text) => text.replace(/\s+/g, " ").trim();
const block = (size = 0) => `<system-reminder>\n${MARKS.reminder} ${filler(size)}\n</system-reminder>`;
const OPEN = `<system-reminder>\n${MARKS.reminder} invented and never closed`;

const REMINDERS = [
  ["at the end", `Invented question\n\n${block()}`, "Invented question"],
  ["in the middle", `Invented before\n${block()}\nInvented after`, "Invented before Invented after"],
  ["at the start, in the middle and at the end", `${block()}\nInvented one ${block()} two\n${block()}`, "Invented one two"],
  ["longer than the cut, before the text", `${block(100_000)}\nInvented question`, "Invented question"],
  ["longer than the cut, in the middle", `Invented before ${block(100_000)} after`, "Invented before after"],
  ["that never closes, after the text", `Invented question\n${OPEN}`, "Invented question"],
  ["that never closes, after a closed one", `${block()}\nInvented question ${block()} more\n${OPEN}`, "Invented question more"],
  ["that never closes and is longer than the cut", `Invented question\n${OPEN} ${filler(100_000)}`, "Invented question"],
  ["that never closes, with nothing before it", OPEN, null],
  ["longer than the cut, alone", block(100_000), null],
];

for (const origin of ["human", null]) {
  for (const [where, text, want] of REMINDERS) {
    test(`R215 a reminder block ${where} is no part of the turn (${origin ? "origin human" : "no origin"})`, async () => {
      const detail = await talkOf([human({ text: "Invented anchor", at: T0 - 5 }), human({ text, origin, at: T0 }), bash("tu1", T0 + 1)]);
      assert.deepEqual(turns(detail).map((t) => words(t.text)), ["Invented anchor", ...(want === null ? [] : [want])]);
      assert.doesNotMatch(JSON.stringify(detail), /MARK-AG-|system-reminder/);
    });
  }
}

test("R215 the blocks are removed before the cut: the turn has the first RESULT_MAX characters of what is left", async () => {
  const { RESULT_MAX } = await claude();
  const before = "a".repeat(40_000), after = "b".repeat(40_000);
  const [turn] = turns(await talkOf([human({ text: before + block(40_000) + after, at: T0 })]));
  assert.equal(turn?.text.length, RESULT_MAX);
  assert.match(turn.text, /^a{40000}\s*b+$/);
});

// ---- the blocks that the app puts in a message (R224) ----

const el = (tag, inside, attributes = "") => `<${tag}${attributes}>\n${inside}\n</${tag}>`;
const note = (inside = MARKS.reminder) => el("system-reminder", inside);
const view = (inside = MARKS.reminder) => el("artifact-view-context", inside, ' id="invented" title="Invented page"');

const BLOCKS = [
  ["an artifact block before the text", `${view()}\n\nInvented question`, "Invented question"],
  ["an artifact block with no attributes", `${el("artifact-view-context", MARKS.reminder)}\nInvented question`, "Invented question"],
  ["an artifact block in the middle and one at the end", `Invented before ${view()} after\n${view()}`, "Invented before after"],
  ["an artifact block longer than the cut", `${view(`${MARKS.reminder} ${filler(100_000)}`)}\nInvented question`, "Invented question"],
  ["an artifact block alone", view(), null],
  ["an artifact block that never closes, after the text", `Invented question\n<artifact-view-context id="invented">\n${MARKS.reminder}`, "Invented question"],
  ["an artifact block that never closes, alone", `<artifact-view-context id="invented">\n${MARKS.reminder}`, null],
  ["a reminder with attributes", `${el("system-reminder", MARKS.reminder, ' id="a"')}\nInvented question`, "Invented question"],
  ["a reminder with attributes, alone", el("system-reminder", MARKS.reminder, ' id="a"'), null],
  ["a reminder with attributes that never closes", `Invented question <system-reminder id="a">${MARKS.reminder}`, "Invented question"],
  ["nested reminders", `${note(`${MARKS.reminder} ${note()} ${MARKS.reminder}`)}\nInvented question`, "Invented question"],
  ["nested reminders, alone", note(`${note()}${note(note())}`), null],
  ["nested reminders on both sides of a text", `${note(note())} Invented before ${note(`${note()} ${MARKS.reminder}`)} after`, "Invented before after"],
  ["nested reminders, the outer one never closes", `Invented question\n<system-reminder>${MARKS.reminder} ${note()} ${MARKS.reminder}`, "Invented question"],
  ["an artifact block in a reminder", `${note(`${view()} ${MARKS.reminder}`)}\nInvented question`, "Invented question"],
  ["a reminder in an artifact block", `${view(`${note()} ${MARKS.reminder}`)}\nInvented question`, "Invented question"],
];
const CLEAN = /MARK-AG-|system-reminder|artifact-view-context/;

for (const [name, text, want] of BLOCKS) {
  test(`R224 ${name}: ${want === null ? "no turn" : "only the text is the turn"}`, async () => {
    const { turnOf } = await claude();
    // turnOf alone, on the whole text as a script that removes nothing would give it.
    const got = turnOf({ k: "h", e: 1, t: stamp(T0), o: 1, x: text, i: false });
    assert.equal(got === null ? null : words(got.text), want, "turnOf");
    // The script alone: what its record holds.
    const records = (await recordsOf([human({ text, at: T0 })])).filter((r) => r.k === "h" && r.x.trim() !== "");
    assert.deepEqual(records.map((r) => words(r.x)), want === null ? [] : [want], "the script");
    // Both, up to what is drawn.
    const detail = await talkOf([human({ text, at: T0 }), bash("tu1", T0 + 1)]);
    assert.deepEqual(turns(detail).map((t) => words(t.text)), want === null ? [] : [want]);
    assert.doesNotMatch(JSON.stringify(detail), CLEAN);
    const { titleOf, promptsOf } = await summary();
    assert.equal(titleOf(detail.talk, SESSION), want ?? "app", "the title");
    assert.deepEqual(promptsOf(detail.talk).map((p) => words(p.text)), want === null ? [] : [want], "the Prompts tab");
  });
}

test("R224 an artifact block beside an image leaves a turn with the image only", async () => {
  const detail = await talkOf([raw({ origin: { kind: "human" }, message: { role: "user", content: [textBlock(view()), IMAGE] } })]);
  assert.deepEqual(turns(detail).map(shape), [{ text: "", image: true, command: false }]);
});

test("R224 a tag whose name only starts like one of the two is text of the message", async () => {
  const text = "<system-reminders> invented words <artifact-view-contexts>";
  assert.deepEqual(turns(await talkOf([human({ text, at: T0 })])).map((t) => t.text), [text]);
});

test("R223 a ! line is known by its start: a message that names the tag later is a turn", async () => {
  assert.deepEqual(turns(await talkOf([human({ text: "Invented words on <bash-input>", at: T0 }), bashInput({ origin: "human", at: T0 + 1 })])).map(shape), [plain("Invented words on <bash-input>")]);
});

test("AC-AG-10 turnOf by itself: the rule on one record, and null for anything that is not an h record", async () => {
  const { turnOf } = await claude();
  const h = (x, over = {}) => ({ k: "h", e: 1, t: stamp(T0), o: 1, x, i: false, ...over });
  assert.deepEqual(shape(turnOf(h("Invented question"))), plain("Invented question"));
  assert.deepEqual(shape(turnOf(h("<tag> invented"))), plain("<tag> invented"));
  assert.equal(turnOf(h("<tag> invented", { o: 0 })), null);
  assert.equal(turnOf(h("[Request interrupted by user]", { o: 0 })), null);
  assert.equal(turnOf(h("")), null);
  assert.deepEqual(shape(turnOf(h("", { i: true }))), { text: "", image: true, command: false });
  assert.equal(turnOf(h(`${twice}<bash-input>ls</bash-input>`)), null, "a ! line after a reminder block");
  for (const bad of [null, undefined, 5, "text", [], {}, { k: "a" }, { k: "t", x: "Invented" }, { k: "h" }, { k: "h", x: 5, o: 1 }]) assert.equal(turnOf(bad), null, JSON.stringify(bad));
});

test("G1 a turn holds its time and how many steps came before it", async () => {
  const detail = await talkOf([human({ text: "Invented one", at: T0 }), bash("a", T0 + 1), bash("b", T0 + 2), human({ text: "Invented two", at: T0 + 3 }), bash("c", T0 + 4)]);
  assert.deepEqual(turns(detail).map((t) => [t.text, t.at, t.atMs, t.replies]), [["Invented one", 0, T0, 2], ["Invented two", 2, T0 + 3, 1]]);
});

// ---- slash commands (OD-AG-5) ----

test("OD-AG-5 a slash command that the agent answers is a command turn with its name and arguments", async () => {
  const detail = await talkOf([slash({ name: "review", args: "the invented plan", at: T0 }), bash("tu1", T0 + 1)]);
  assert.deepEqual(turns(detail).map(shape), [{ text: "/review the invented plan", image: false, command: true }]);
  assert.equal(turns(detail)[0].replies, 1);
});

test("OD-AG-5 a slash command with no arguments is only its name", async () => {
  const detail = await talkOf([slash({ name: "review", args: "", at: T0 }), bash("tu1", T0 + 1)]);
  assert.deepEqual(turns(detail).map((t) => t.text), ["/review"]);
});

test("OD-AG-5 a command with only its local output before the next message has 0 replies", async () => {
  const detail = await talkOf([metaLine(), slash({ name: "model", args: "", at: T0 }), commandOut({ at: T0 + 1 }), human({ text: "Invented question", at: T0 + 2 }), bash("tu1", T0 + 3)]);
  assert.deepEqual(turns(detail).map((t) => [t.text, t.replies]), [["/model", 0], ["Invented question", 1]]);
});

test("OD-AG-5 a reply that comes in a later read counts for the command", async () => {
  const lines = [slash({ name: "review", args: "", at: T0 })];
  assert.deepEqual(turns(await talkOf(lines)).map((t) => t.replies), [0]);
  assert.deepEqual(turns(await talkOf(lines, [bash("tu1", T0 + 1)])).map((t) => t.replies), [1]);
});

// ---- the headers: numbers, words and "Session start" (AC-AG-10, 11, 12) ----

const NOW = T0 + 30 * MIN;
async function drawn(lines) {
  const detail = await talkOf(lines);
  const { timelineOf } = await timeline();
  return timelineOf({ detail, rows: [], details: {}, now: NOW, cwd: CWD, live: false, failedOnly: false, selected: null }).items;
}
const keys = (items) => items.map((i) => i.key);
// Every text an item holds, wherever the model keeps it.
function strings(v, out = []) {
  if (typeof v === "string") out.push(v);
  else if (v && typeof v === "object") for (const x of Object.values(v)) strings(x, out);
  return out;
}
const holds = (item, text) => assert.ok(strings(item).includes(text), `the item holds ${JSON.stringify(text)}: ${JSON.stringify(item)}`);

test("AC-AG-10 turns are numbered from 1 with no gap: the kinds that open none and an unanswered command take no number", async () => {
  const items = await drawn([
    slash({ name: "clear", args: "", at: T0 }), commandOut({ at: T0 }), human({ text: "Invented one", at: T0 + 1 }), bash("a", T0 + 2), peer(), taskNote(), bash("b", T0 + 3),
    slash({ name: "model", args: "", at: T0 + 4 }), commandOut({ at: T0 + 4 }), slash({ name: "review", args: "", at: T0 + 5 }), bash("c", T0 + 6), compact(), human({ text: "Invented three", at: T0 + 7 }),
  ]);
  assert.deepEqual(keys(items), ["t:1", "a:a", "t:2", "a:c", "t:3"]);
  holds(items[0], "Invented one");
  holds(items[2], "/review");
  holds(items[4], "Invented three");
});

test("AC-AG-11 the words of a header", async () => {
  const { WORDS } = await load("lib/subagents.js");
  assert.equal(typeof WORDS.turn, "function", "WORDS.turn");
  assert.equal(WORDS.turn(3, "12 min ago"), "TURN 3 · 12 min ago");
  assert.equal(WORDS.IMAGE, "Image");
  assert.equal(WORDS.SESSION_START, "Session start");
});

test("AC-AG-11 a header says TURN n and how long ago, and its message is one plain line; an image alone says Image", async () => {
  const ESC = C(0x1b);
  const items = await drawn([
    human({ text: `Invented ${ESC}[31mred${ESC}[0m "quoted" 'text'\nsecond${C(0)} line\t${C(0x202e)}end`, at: NOW - 12 * MIN }), human({ text: "", image: true, at: NOW - 90 * MIN + 80 * MIN }),
  ]);
  assert.deepEqual(keys(items), ["t:1", "t:2"]);
  holds(items[0], "TURN 1 · 12 min ago");
  holds(items[0], "Invented red \"quoted\" 'text' second line end");
  holds(items[1], "TURN 2 · 10 min ago");
  holds(items[1], "Image");
});

test("AC-AG-12 activity before the first turn is under Session start, which has no number", async () => {
  const items = await drawn([bash("early", T0), human({ text: "Invented one", at: T0 + 1 }), bash("later", T0 + 2)]);
  assert.deepEqual(keys(items), ["t:0", "a:early", "t:1", "a:later"]);
  holds(items[0], "Session start");
  assert.ok(!strings(items[0]).some((s) => /TURN/.test(s)));
});

test("AC-AG-12 a session driven only by another agent has only Session start", async () => {
  const items = await drawn([peer({ at: T0 }), bash("a", T0 + 1), peer({ at: T0 + 2 }), bash("b", T0 + 3)]);
  assert.deepEqual(keys(items), ["t:0", "a:a"], "a peer message is no border, so the two commands are one line");
  assert.doesNotMatch(JSON.stringify(items), /MARK-AG-/);
});

test("AC-AG-12 a session with nothing before its first turn has no Session start, and one with no line has no item", async () => {
  assert.deepEqual(keys(await drawn([human({ text: "Invented one", at: T0 })])), ["t:1"]);
  assert.deepEqual(keys(await drawn([])), []);
});

// ---- the title (AC-AG-24) ----

const SESSION = { sessionId: "sess-1", cwd: CWD };

test("AC-AG-24 the title is the last ai-title; a newer one replaces it", async () => {
  const { titleOf } = await summary();
  const lines = [aiTitle({ text: "Invented title one" }), human({ text: "Invented question", at: T0 })];
  assert.equal(titleOf((await talkOf(lines)).talk, SESSION), "Invented title one");
  assert.equal(titleOf((await talkOf(lines, [aiTitle({ text: "Invented title two" })])).talk, SESSION), "Invented title two");
});

test("AC-AG-24 with no title it is the text of the first turn; an unanswered command is not a turn", async () => {
  const { titleOf } = await summary();
  const lines = [slash({ name: "clear", args: "", at: T0 }), human({ text: "Invented question", at: T0 + 1 }), bash("a", T0 + 2), human({ text: "Invented next", at: T0 + 3 })];
  assert.equal(titleOf((await talkOf(lines)).talk, SESSION), "Invented question");
});

test("AC-AG-24 with no title and no turn it is the name of the folder", async () => {
  const { titleOf } = await summary();
  assert.equal(titleOf((await talkOf([peer({ at: T0 }), bash("a", T0 + 1)])).talk, SESSION), "app");
  assert.equal(titleOf(undefined, SESSION), "app");
});
