// open.sh asked to show a note or a file: reads its request, posts the one the modules know, shows the module and replies to the script.
// The rules are in open-request.js. Apart from main.js, which holds the Subagents data and may write only a few shared() keys.
import { appHome, focused, layout, notify, panes, readTextFile, run, setShared, shared, spaces, writeTextFile } from "herdr";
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

// A module takes a request in its render, and only for 5 s: a frame that comes later than this can have missed it.
const IN_TIME_MS = 4000;
const FRAME_MS = 1000;

// take(id): runs one request. tick(): called often. drawn(): the rail draws, and so does the window.
// A covered window, or a locked screen (there window().visible stays true), draws nothing and the request gets old. So it is kept until a
// frame comes in time, and posted again after a late one. The id stays the same: a module that took it does not take it again.
export function terminalOpen() {
  let waits = null, late = false, kept = null, onFrame = [];
  const targetOf = (open) => {
    const vault = shared("herdsidian.vault") || shared("slate-herdr.vault");
    return openTarget(open, { now: Date.now(), vault, folder: shownFolder(kept), state: panelState(layout()) });
  };
  const show = (open) => {
    const { reason, request, commands, name } = targetOf(open);
    if (reason) { notify({ title: "Cannot open the file", body: reason, level: "info" }); return { reason }; }
    waits = { open, at: request.at };
    late = false;
    setShared(OPEN_KEY, request);
    for (const [command, args] of commands) run(command, args);
    return { name };
  };
  return {
    async take(id, cx) {
      const file = (kind) => `${appHome()}/slate-open/${kind}-${id}.json`;
      const read = readOpen(await readTextFile(file("request")), { now: Date.now() });
      if (!read) return;
      const frame = new Promise((resolve) => { onFrame.push(() => resolve(true)); });
      const { reason, name } = show({ id, ...read });
      const seen = !reason && await Promise.race([frame, cx.sleep(FRAME_MS)]) === true;
      const text = reason ?? (seen ? `Sent to ${name}` : `Opens in ${name} when the Herdr window shows`);
      await writeTextFile(file("reply"), JSON.stringify({ ok: !reason, text }), null);
    },
    tick() {
      const focus = focused();
      if (focus?.terminal) kept = focus;
      if (!waits || !late) return;
      const { open } = waits;
      waits = null;
      show(open);
    },
    drawn() {
      for (const seen of onFrame.splice(0)) seen();
      if (!waits) return;
      if (Date.now() - waits.at < IN_TIME_MS) waits = null;
      else late = true;
    },
  };
}
