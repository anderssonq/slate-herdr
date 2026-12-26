// What the Browser module asks of this Mac: browser.sh, the terminal of the page and its block in the layout file.
import { appHome, exec, hc, home, readTextFile, shared, writeTextFile } from "herdr";
import { TERMINAL, withPage } from "./browser-model.js";

const script = () => `${appHome()}/mods/sh-browser/browser.sh`;
const sh = (args) => exec("/bin/sh", [script(), ...args], { timeout: 6000 });

export const installed = async () => (await sh(["find"])).code === 0;
export const servers = async () => (await sh(["servers"])).stdout;
// Also the terminal: a browser that is still starting has no daemon to stop yet. Both go out at once, because a closing window waits 250 ms.
export const stop = () => Promise.allSettled([exec("hc", ["kill", TERMINAL], { timeout: 6000 }), sh(["stop"])]);

// One request to the open browser: { text, busy }, or null when no browser is open. Every request but `state` also asks the pages, after it
// did its work: with a page that never stops (`busy`) it is done and only the answer is lost, so `state` tells the result. Never send it again.
export async function ctl(request) {
  const send = (what) => sh(["ctl", JSON.stringify({ id: "slate", ...what })]);
  let out = await send(request);
  const busy = out.code === 6;
  if (busy) out = await send({ cmd: "state" });
  if (out.code === 0) return { text: out.stdout, busy };
  if (out.code === 4) return null;
  throw new Error("The browser does not answer.");
}

// No parent and no notes: it belongs to the window, not to the agent that has the focus.
export async function launch(url) {
  const { code, stderr } = await hc(["run", "--bg", "--rm", "--no-parent", "--no-notify", "--name", TERMINAL, "--cwd", home(), "/bin/sh", script(), "start", url]);
  if (code !== 0) throw new Error(stderr.trim() || "Herdr could not start the browser.");
}

// Is the terminal of the page still there? It goes away when its program ends (--rm). Only "not found" (3) says no: hc can fail for
// other reasons while the browser starts.
export const alive = () => hc(["get", TERMINAL]).then(({ code }) => code !== 3, () => true);

// The rail writes the same file (glass colors): a write that came late is refused, so read again.
export async function placePage(on = true) {
  const path = `${appHome()}/layouts/${shared("layout")}.json`;
  for (let attempt = 0; ; attempt++) {
    const text = await readTextFile(path);
    const next = text === null ? null : withPage(text, on);
    if (next === null) return;
    try { await writeTextFile(path, next, text); return; } catch (error) { if (attempt === 2) throw error; }
  }
}
