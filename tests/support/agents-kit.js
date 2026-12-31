// agents-kit.js: what the Agents tests add to subagents-kit.js (plan AG.7). It builds on the locked kit and changes nothing in it;
// fixture, deps, stage and the mounts come from there. It only builds fixtures; it asserts nothing about product code.
//
// THE MAIN TRANSCRIPT (beside the session's subagents folder; every text is invented)
//   mainPath(sess)                       -> `<sess.base>.jsonl`
//   writeMain(fx, sess, lines, { ms })   -> that path, written with `lines` (see jsonl in subagents-kit; `ms`: its mtime)
//
// LINE BUILDERS: each gives ONE line of JSON with its newline, so it goes as it is into writeMain, fx.subagent and fx.append.
// The default text of each holds its own marker from MARKS (all start with "MARK-AG-"); `text` replaces the whole default.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { assistant, textBlock, toolUse, toolResult, jsonl, stamp } from "./subagents-kit.js";

export const MARKS = Object.freeze(Object.fromEntries(["human", "noOrigin", "peer", "taskNote", "meta", "compact", "interrupt", "commandOut",
  "bashInput", "reminder", "afterReminder", "slash", "title", "reply", "thinking", "description", "prompt", "output", "queued"]
  .map((kind) => [kind, `MARK-AG-${kind.toUpperCase()}`])));

const invented = (kind) => `invented ${kind} text ${MARKS[kind]}`;
const line = (object) => jsonl([object]);

export const mainPath = (sess) => `${sess.base}.jsonl`;

export function writeMain(fx, sess, lines = [], { ms } = {}) {
  const file = mainPath(sess);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, jsonl(lines));
  if (ms !== undefined) fx.touch(file, ms);
  return file;
}

// ---- user lines ----

// `origin`: the kind as text, or null for a line with no origin.
function user({ at = 0, content, origin = null, isMeta = false, extra = {} }) {
  return line({ type: "user", timestamp: stamp(at), ...(origin === null ? {} : { origin: { kind: origin } }), isMeta, ...extra, message: { role: "user", content } });
}

const IMAGE = { type: "image", source: { type: "base64", media_type: "image/png", data: "aW52ZW50ZWQ=" } };

// `image`: the content is blocks with an image before the text (text "" leaves the image alone).
export const human = ({ text = invented("human"), at = 0, origin = "human", image = false } = {}) =>
  user({ at, origin, content: image ? [IMAGE, ...(text ? [textBlock(text)] : [])] : text });

export const noOrigin = ({ text = invented("noOrigin"), at = 0 } = {}) => user({ at, content: text });

export const peer = ({ text = invented("peer"), at = 0 } = {}) => user({ at, origin: "peer", isMeta: true, content: text });

export const taskNote = ({ text = invented("taskNote"), at = 0 } = {}) =>
  user({ at, origin: "task-notification", content: `<task-notification>\n<summary>${text}</summary>\n</task-notification>` });

export const metaLine = ({ text = invented("meta"), at = 0 } = {}) => user({ at, isMeta: true, content: text });

export const compact = ({ text = invented("compact"), at = 0 } = {}) =>
  user({ at, content: text, extra: { isCompactSummary: true, isVisibleInTranscriptOnly: true } });

export const interrupt = ({ text = `[Request interrupted by user] ${MARKS.interrupt}`, at = 0 } = {}) => user({ at, content: [textBlock(text)] });

export const commandOut = ({ text = invented("commandOut"), at = 0 } = {}) => user({ at, content: `<local-command-stdout>${text}</local-command-stdout>` });

// The "!" shell line. Real files hold it with no origin and, less often, with origin "human".
export const bashInput = ({ text = invented("bashInput"), at = 0, origin = null } = {}) => user({ at, origin, content: `<bash-input>${text}</bash-input>` });

// A message with a system reminder block before its text.
export const afterReminder = ({ text = invented("afterReminder"), reminder = invented("reminder"), at = 0, origin = "human" } = {}) =>
  user({ at, origin, content: `<system-reminder>\n${reminder}\n</system-reminder>\n\n${text}` });

// A slash command line (probe P-AG-1b): no origin, a string that starts with <command-name>. `name` without the "/".
export const slash = ({ name = "invented-command", args = invented("slash"), at = 0 } = {}) =>
  user({ at, content: `<command-name>/${name}</command-name>\n            <command-message>${name}</command-message>\n            <command-args>${args}</command-args>` });

export const result = ({ toolUseId, at = 0, error, output = invented("output") } = {}) => line(toolResult({ toolUseId, at, error, output }));

// ---- assistant lines ----

let messages = 0;

// Each call is a new message unless `id` is given (usage counts once per message id). `content` replaces the text block;
// `thinking` (a text) goes before it. `usage` and `model` as in assistant() of subagents-kit.
export function reply({ id = `msg_ag_${++messages}`, at = 0, usage = null, model, text = invented("reply"), content, thinking } = {}) {
  const blocks = content ?? [textBlock(text)];
  return line(assistant({ id, at, usage, model, content: thinking === undefined ? blocks : [{ type: "thinking", thinking }, ...blocks] }));
}

// An assistant line with one Agent call; `id` is the tool_use id that a subagent's meta names as toolUseId.
export const agentCall = (id, { description = `Invented task ${MARKS.description}`, prompt = invented("prompt"), messageId, at = 0, usage = null, model } = {}) =>
  reply({ id: messageId, at, usage, model, content: [toolUse(id, "Agent", { description, prompt, subagent_type: "general-purpose" })] });

// ---- other line types ----

// No timestamp, as in real files.
export const aiTitle = ({ text = invented("title"), sessionId = "s0" } = {}) => line({ type: "ai-title", aiTitle: text, sessionId });

// `operation`: enqueue, dequeue, remove or popAll; only enqueue and remove hold the text.
export const queued = ({ operation = "enqueue", text = invented("queued"), at = 0, sessionId = "s0" } = {}) =>
  line({ type: "queue-operation", operation, timestamp: stamp(at), sessionId, ...(operation === "enqueue" || operation === "remove" ? { content: text } : {}) });
