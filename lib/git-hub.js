// Portions derived from herdr-powertools (Stefano Ginella), commit 2ea33a149f09506cf113e819321f73fb19b4bb74, Apache-2.0; modified (see NOTICE).
// What GitHub knows about a repo: its name and its open pull requests, asked with the `gh` program (R138, R140). Reads only, and its
// answers are data. Canonical copy: lib/git-hub.js; mods/sh-git carries a byte copy.
// Pure: no herdr, gpui-kit or gpui-base import, so Node tests import it.
import { isHash } from "./git-refs.js";

export const GH_TIMEOUT_MS = 20000;
const COMMANDS = new Map([
  ["repo", ["repo", "view", "--json", "nameWithOwner,url"]],
  ["prs", ["pr", "list", "--state", "open", "--limit", "60", "--json",
    "number,title,headRefName,headRefOid,isDraft,isCrossRepository,url,statusCheckRollup"]],
]);
const MAX_TITLE = 200;

// The arguments for the program `env` (Herdr's exec takes no environment). The two reads of the table only; any other kind gives null.
export const ghArgs = (kind) => (COMMANDS.has(kind) ? ["GH_PROMPT_DISABLED=1", "GH_NO_UPDATE_NOTIFIER=1", "gh", ...COMMANDS.get(kind)] : null);

function parse(out) {
  try {
    return JSON.parse(out);
  } catch {
    return null;
  }
}

// { name: "owner/repo", url } or null: the url is https, a host and owner/repo, nothing more.
export function parseRepo(out) {
  const { nameWithOwner: name, url } = parse(out) ?? {};
  const address = typeof url === "string" ? /^(https:\/\/[\w.-]+(?::\d+)?\/[\w.-]+\/[\w.-]+)\/?$/.exec(url)?.[1] : null;
  return address && /^[\w.-]+\/[\w.-]+$/.test(name) ? { name, url: address } : null;
}

// The words of a check that has ended or runs, the worst state first. Any other word (skipped, neutral) does not count.
const STATES = new Map([
  ["failed", ["FAILURE", "ERROR", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE"]],
  ["running", ["IN_PROGRESS", "QUEUED", "PENDING", "WAITING", "REQUESTED", "EXPECTED"]],
  ["passed", ["SUCCESS"]],
]);
// A check run has a status, and a conclusion once it ended; a commit status has a state.
const wordOf = (check) => [check?.conclusion, check?.status, check?.state].find((word) => typeof word === "string" && word)?.toUpperCase();

// The worst state of the checks of a commit: "failed", "running", "passed", or null when none counts.
export function checkState(rollup) {
  const words = Array.isArray(rollup) ? rollup.map(wordOf) : [];
  return [...STATES.keys()].find((state) => words.some((word) => STATES.get(state).includes(word))) ?? null;
}

// Text to draw: no terminal code, no control character, one line.
const ESCAPES = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b\[[0-?]*[ -/]*[@-~]/g;
const CONTROLS = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/g;
const textOf = (value) => (typeof value === "string"
  ? [...value.replace(ESCAPES, "").replace(CONTROLS, "").replace(/\s+/g, " ").trim()].slice(0, MAX_TITLE).join("") : "");

// The open pull requests: [{ number, title, branch, oid, cross, draft, state, url }]. cross: from a fork. A damaged one is left out.
export function parsePrs(out) {
  const list = parse(out);
  return (Array.isArray(list) ? list : []).filter((pr) => Number.isInteger(pr?.number) && pr.number > 0 && typeof pr.headRefName === "string").map((pr) => ({
    number: pr.number, title: textOf(pr.title), branch: pr.headRefName, oid: isHash(pr.headRefOid) ? pr.headRefOid : null,
    cross: pr.isCrossRepository === true, draft: pr.isDraft === true, state: checkState(pr.statusCheckRollup), url: typeof pr.url === "string" ? pr.url : null,
  }));
}

// The url when it is a page below the repo: plain characters, and no way up (a browser reads %2e as a dot).
function linkOf(url, repoUrl) {
  if (typeof url !== "string" || !repoUrl?.startsWith("https://") || !url.startsWith(`${repoUrl}/`)) return null;
  const climbs = url.replace(/%2e/gi, ".").split(/[/?#]/).includes("..");
  return /^[!-[\]-~]+$/.test(url) && !climbs ? url : null;
}

const LABELS = { passed: "Checks passed", failed: "Checks failed", running: "Checks running" };

// The mark of each local branch with an open pull request, by full ref name: { number, title, url, draft, state, label }. A fork's
// branch has the name of one here by chance, so it counts only on the same commit.
/** @param {{ prs?: any[], refs?: any[], repoUrl?: string }} [read] */
export function marksOf({ prs, refs, repoUrl } = {}) {
  const marks = {};
  for (const ref of (refs ?? []).filter((r) => r?.kind === "local")) {
    const pr = (prs ?? []).find((p) => p?.branch === ref.name && (!p.cross || p.oid === ref.sha));
    if (pr) marks[ref.full] = { number: pr.number, title: pr.title, url: linkOf(pr.url, repoUrl), draft: pr.draft, state: pr.state, label: LABELS[pr.state] ?? "" };
  }
  return marks;
}
