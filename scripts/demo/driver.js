// Demo only. scripts/demo.sh copies this file into the demo's own mods and adds one attach() line to their init.
// It stands in for the mouse: it reads cue.json in the demo's app home and does what a press would do. The real mods never hold it.
// Cue: { id, open?: { module, path?, line?, commit? }, find?: text, replace?: text (with find), pick?: subagent id, browse?: address }
import { appHome, readTextFile, setShared } from "herdr";

const TICK_MS = 120;

export function attach(view, cx, kind) {
  let last = null;
  cx.spawn(async (c) => {
    for (;;) {
      await c.sleep(TICK_MS);
      let cue = null;
      try { cue = JSON.parse(await readTextFile(`${appHome()}/cue.json`)); } catch { continue; }
      if (!cue || cue.id === last) continue;
      last = cue.id;
      apply(view, c, kind, cue);
    }
  });
}

function apply(view, cx, kind, cue) {
  if (kind === "rail" && cue.open) setShared("slate-herdr.open", { id: `demo-${cue.id}`, at: Date.now(), ...cue.open });
  if (kind === "rail" && cue.browse) setShared("slate-herdr.browser-open", { url: cue.browse, at: Date.now() });
  if (kind === "search") {
    if (typeof cue.find !== "string") return;
    view.replacing = typeof cue.replace === "string";
    if (view.replacing) view.replaceField.set_value(cue.replace);
    view.field.set_value(cue.find);
    view.runNow(cx);
  }
  if (kind === "subagents" && typeof cue.pick === "string") view.pick(cue.pick, cx);
  cx.notify();
}
