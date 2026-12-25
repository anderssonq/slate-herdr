// Gives the panes of one tab the same size. Herdr has a command to move one border, not one to even them out, so this changes the weights
// of the tab in the `herdr-app` document of herdr-core, where the splits live. The write names the version that was read: a change made
// meanwhile is never lost. Pure, with `exec` from the caller.

const DOC = "herdr-app";
const MAX_CHARS = 200_000; // the document travels as one argument of a command
const CALL = 'printf "%s\\n" "$1" | hc connect';
const TIMEOUT = 5000; // of one call, in ms
// Four calls at most, and some room. Herdr can leave a call with no answer for ever, so a run older than this is taken as lost.
export const RUN_MAX = 4 * TIMEOUT + 5000;
const TOLERANCE = 0.001; // the shares are floats
const FAILED = "Could not even out the panes";

const isSplit = (node) => (node?.type === "row" || node?.type === "column") && Array.isArray(node.children) && node.children.length > 0;
const weightOf = (node) => node.size?.weight ?? 1;

// How many panes a node has side by side along `type`: a split the other way counts as one.
const span = (node, type) => (node.type === type ? node.children.reduce((n, child) => n + span(child, type), 0) : 1);

// A shape this file does not know (another kind of node, a size that is not a weight) is left alone.
const known = (node) => (node?.type === "block" || (isSplit(node) && node.children.every(known)))
  && (node.size == null || (Object.keys(node.size).length === 1 && Number.isFinite(node.size.weight)));

function isEven(node) {
  if (node.type === "block") return true;
  const spans = node.children.map((child) => span(child, node.type)), weights = node.children.map(weightOf);
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const panes = sum(spans), total = sum(weights);
  return node.children.every((child, i) => Math.abs(weights[i] / total - spans[i] / panes) < TOLERANCE && isEven(child));
}

const evened = (node) => (node.type === "block" ? node : {
  ...node, children: node.children.map((child) => ({ ...evened(child), size: { weight: span(child, node.type) } })),
});

// The document with the panes of that tab even and nothing else changed, or null when there is nothing to do.
export function equalized(doc, tabId) {
  const root = doc?.spaces?.flatMap?.((space) => space.tabs ?? []).find((tab) => tab.id === tabId)?.root;
  if (!isSplit(root) || !known(root) || isEven(root)) return null;
  return {
    ...doc,
    spaces: doc.spaces.map((space) => (space.tabs?.some((tab) => tab.id === tabId)
      ? { ...space, tabs: space.tabs.map((tab) => (tab.id === tabId ? { ...tab, root: evened(root) } : tab)) }
      : space)),
  };
}

async function call(exec, method, params) {
  const request = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
  if (request.length > MAX_CHARS) return { error: { message: "The layout of this machine is too big." } };
  const out = await exec("/bin/sh", ["-c", CALL, "sh", request], { timeout: TIMEOUT });
  try {
    const answer = JSON.parse(out.stdout.trim().split("\n").pop());
    if (answer.result || answer.error) return answer;
  } catch { /* no answer: said below */ }
  return { error: { message: out.stderr.trim() || "herdr-core did not answer." } };
}

// tab: its id as Herdr shows it; machine: the one of its space, or null for this computer. -> null, or a notice when it failed.
export async function equalizeTab({ tab, machine, exec }) {
  const on = machine ? { on: machine } : {};
  // The document of another machine has the ids without its name.
  const id = machine && tab.startsWith(`${machine}/`) ? tab.slice(machine.length + 1) : tab;
  try {
    for (let tries = 0; ; tries++) {
      const read = await call(exec, "doc.get", { name: DOC, ...on });
      if (read.error) return { title: FAILED, body: read.error.message, level: "error" };
      const value = equalized(read.result.value, id);
      if (!value) return null;
      const wrote = await call(exec, "doc.set", { name: DOC, version: read.result.version, value, ...on });
      if (!wrote.error) return null;
      // Somebody changed the layout in between: read it again, once.
      if (wrote.error.data?.kind !== "conflict" || tries > 0) return { title: FAILED, body: wrote.error.message, level: "error" };
    }
  } catch (e) {
    return { title: FAILED, body: e?.message ?? String(e), level: "error" };
  }
}
