// When Git asks GitHub, and what it remembers (AC-D4-HUB-1 to 3, R138, R140). Functions of the module view `view` (main.js).
// No `gh`, no session, no GitHub remote or an error: no mark, and nothing says so. The git part never waits for it.
import { checking, notify, window } from "herdr";
import { io } from "./git-io.js";
import { execFailed, firstLine } from "./changes.js";
import { GH_TIMEOUT_MS, ghArgs, marksOf, parsePrs, parseRepo } from "./git-hub.js";

const EVERY_MS = 60000;
const RUNNING_MS = 20000;
const FAILED_MS = 600000;

// The copies of this mod share one runtime (R35), so they share these. By repo root: { url, prs } as GitHub said last (neither after an
// error) and `next`, when it may be asked again.
const hubs = new Map();
// One read at a time. A read that never answers counts as an error.
let busyUntil = 0;

// null when `gh` has no answer; it rejects when `gh` cannot start.
async function readHub(root) {
  const ask = (kind) => io.exec("env", ghArgs(kind), { cwd: root, timeout: GH_TIMEOUT_MS });
  const named = await ask("repo"), repo = named.code === 0 ? parseRepo(named.stdout) : null;
  if (!repo) return null;
  const listed = await ask("prs");
  return listed.code === 0 ? { url: repo.url, prs: parsePrs(listed.stdout) } : null;
}

function waitOf(said) {
  if (!said) return FAILED_MS;
  return said.prs.some((pr) => pr.state === "running") ? RUNNING_MS : EVERY_MS;
}

// Called after each read of the repo; it asks only when Git is seen and the time has come.
export function askHub(view, cx) {
  const { root } = view.read, now = Date.now();
  if (checking() || !window()?.visible || !view.shown() || now < Math.max(busyUntil, hubs.get(root)?.next ?? 0)) return;
  busyUntil = now + FAILED_MS;
  const reading = readHub(root).catch(() => null);
  const landed = new Promise((resolve) => {
    // No owner: closing this copy must not stop a read that the other copies count on.
    cx.spawn(async () => {
      const said = await reading;
      busyUntil = 0;
      hubs.set(root, { ...said, next: now + waitOf(said) });
      resolve();
    }, { owner: null });
  });
  cx.spawn(async (c) => {
    await landed;
    c.notify();
  });
}

// Fetch: the next read of the repo asks GitHub too.
export function askHubSoon(view) {
  const hub = hubs.get(view.read.root);
  if (hub) hub.next = 0;
}

// The marks of the local branches by full ref name, made once for each snapshot.
export function marksFor(view) {
  const { root, snap } = view.read, hub = hubs.get(root);
  if (!hub?.url) return {};
  if (hub.snap !== snap) Object.assign(hub, { snap, marks: marksOf({ prs: hub.prs, refs: snap.refs, repoUrl: hub.url }) });
  return hub.marks;
}

// Opens the page of a pull request in the browser; nothing without a link that lib marksOf let through.
export function openPage(mark, cx) {
  if (!mark?.url) return;
  const opening = io.exec("/usr/bin/open", [mark.url]).catch(execFailed);
  cx.spawn(async () => {
    const r = await opening;
    if (r.code !== 0) notify({ title: firstLine(r.stderr) || "Cannot open the page", level: "info" });
  });
}
