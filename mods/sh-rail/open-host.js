// open.sh asked to show a note or a file: reads its request, posts the one the modules know, shows the module and replies to the script.
// The rules are in open-request.js. Apart from main.js, which holds the Subagents data and may write only a few shared() keys.
import { appHome, focused, layout, notify, panes, readTextFile, run, setShared, shared, spaces, window, writeTextFile } from "herdr";
import { OPEN_KEY, openTarget, readOpen } from "./open-request.js";
import { panelState } from "./panel.js";
import { PIN_KEY, placeOf } from "./worktrees.js";

// The folder Files shows, or null when it is on another machine. The rule of Files (locate, nextPlace) without their files, which would
// bring three more copies here; a test compares the two. `kept`: the last focus on a terminal, which stays while a mod has the focus.
export function shownFolder(kept) {
  const now = focused(), space = spaces().find((s) => s.active);
  const focus = !now?.terminal && kept?.space === space?.id ? kept : now;
  if (focus?.pane === null ? focus.terminal?.includes("/") : space?.machine) return null;
  const pane = focus?.pane ? panes().find((p) => p.pane === focus.pane) : null;
  return placeOf({ cwd: pane?.cwd || focus?.cwd || space?.folder || null, on: null }, shared(PIN_KEY)).cwd;
}

function show({ reason, request, commands }) {
  if (reason) { notify({ title: "Cannot open the file", body: reason, level: "info" }); return; }
  setShared(OPEN_KEY, request);
  for (const [name, args] of commands) run(name, args);
}

// take(id): runs one request. tick(): called often, opens what waited for the window.
export function terminalOpen() {
  let waits = null, kept = null;
  const targetOf = (open) => {
    const vault = shared("herdsidian.vault") || shared("slate-herdr.vault");
    return openTarget(open, { now: Date.now(), vault, folder: shownFolder(kept), state: panelState(layout()) });
  };
  return {
    async take(id) {
      const file = (kind) => `${appHome()}/slate-open/${kind}-${id}.json`;
      const read = readOpen(await readTextFile(file("request")), { now: Date.now() });
      if (!read) return;
      const open = { id, ...read };
      const target = targetOf(open);
      // A window that nobody sees draws nothing, and a module takes a request only for 5 s: it waits until the window shows.
      const wait = !target.reason && !window()?.visible;
      if (!target.reason) waits = wait ? open : null; // a refused one does not cancel the one that waits
      if (!wait) show(target);
      const text = target.reason ?? (wait ? `Opens in ${target.name} when the Herdr window shows` : `Sent to ${target.name}`);
      await writeTextFile(file("reply"), JSON.stringify({ ok: !target.reason, text }), null);
    },
    tick() {
      const focus = focused();
      if (focus?.terminal) kept = focus;
      if (!waits || !window()?.visible) return;
      const open = waits;
      waits = null;
      show(targetOf(open));
    },
  };
}
