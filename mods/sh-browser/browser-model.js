// Browser module: addresses, local servers, tabs and the layout block of the page. Pure.
export const TERMINAL = "slate-browser";
export const BAR = "browser-bar";
export const PAGE = "browser-page";
export const BAR_PX = 84;
export const NOTICE_PX = 28;
// The tab that stands in front while nobody sees the module: a page behind another one stops drawing. `key` is a secret of the module,
// so no page can pass for that tab.
export const restUrl = (key) => `about:blank#slate-rest-${key}`;

const LOCAL = /^(localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]|[\w-]+\.(local|localhost|test))(:\d{1,5})?([/?#]|$)/i;
const HOST = /^([\w-]+\.)+[a-z][a-z0-9-]{1,62}(:\d{1,5})?([/?#]|$)/i;
const IP = /^\d{1,3}(\.\d{1,3}){3}(:\d{1,5})?([/?#]|$)/;

// What a person types in the address bar -> the address to load. Words are a search. Only web addresses come out.
export function toAddress(text) {
  const typed = String(text ?? "").trim();
  if (!typed) return null;
  if (/^https?:\/\/[^\s/]\S*$/i.test(typed)) return typed;
  const port = /^:?(\d{2,5})(\/\S*)?$/.exec(typed);
  if (port && Number(port[1]) <= 65535) return `http://localhost:${port[1]}${port[2] ?? "/"}`;
  if (!/\s/.test(typed)) {
    if (LOCAL.test(typed)) return `http://${typed}`;
    if (HOST.test(typed) || IP.test(typed)) return `https://${typed}`;
  }
  return `https://www.google.com/search?q=${encodeURIComponent(typed)}`;
}

// The address without what everybody knows: no scheme, no slash alone at the end.
export const shortAddress = (url) => (isBlank(url) ? "" : String(url).replace(/^https?:\/\//i, "").replace(/^([^/?#]+)\/$/, "$1"));
const isBlank = (url) => !url || /^about:/i.test(url);

// ---- the browser's own state ----
// The answer of `browser.sh ctl` -> what the bar draws. `rest` is the address of the blank tab. null when it is not an answer.
export function readState(text, rest) {
  let answer;
  try { answer = JSON.parse(text); } catch { return null; }
  const d = answer?.ok === true ? answer.data : null;
  if (!d || !Array.isArray(d.tabs)) return null;
  const all = d.tabs.filter((tab) => Number.isInteger(tab?.id));
  const blank = all.find((tab) => tab.url === rest) ?? null;
  const tabs = all.filter((tab) => tab !== blank).map((tab) => ({ id: tab.id, url: tab.url ?? "", title: tab.title || shortAddress(tab.url) || "New tab", active: tab.active === true, target: tab.targetId ?? null }));
  const active = tabs.find((tab) => tab.active) ?? null;
  return {
    tabs, active, restId: blank?.id ?? null, resting: blank?.active === true,
    loading: d.loading === true, back: d.canGoBack === true, forward: d.canGoForward === true,
    port: Number.isInteger(d.cdpPort) ? d.cdpPort : null,
  };
}

const WHY = {
  ERR_NAME_NOT_RESOLVED: "that name was not found. Check the address and your connection.",
  ERR_INTERNET_DISCONNECTED: "this Mac is offline.",
  ERR_CONNECTION_REFUSED: "nothing answers there. Is the server running?",
  ERR_CONNECTION_TIMED_OUT: "it took too long to answer.",
};
// The words for a page that did not load. `failed` = { url, why }, why is Chromium's code or null.
export function failText(failed) {
  if (!failed) return null;
  const code = String(failed.why ?? "").replace(/^net::/, "");
  return `${shortAddress(failed.url)} did not load: ${WHY[code] ?? (code ? `${code}.` : "check the address and your connection.")}`;
}

// ---- local servers ----
// Programs that listen for themselves, and ports that do not speak HTTP.
const NOT_PAGES = /^(claude|codex|cursor|code helper|kiro|figma|spotify|dropbox|com\.docker|rapportd|controlce|syncthing|logioption|postgres|mysqld|redis-ser|mongod|terminal-)/i;
const NOT_HTTP = new Set([3306, 5432, 6379, 9229, 11211, 27017]);
const inside = (path, folder) => Boolean(folder) && (path === folder || path.startsWith(`${folder}/`));

// The rows of `browser.sh servers` -> [{ port, name, folder, here }], the ones of the focused folder first.
export function readServers(text, focus) {
  const seen = new Set();
  const rows = [];
  for (const line of String(text ?? "").split("\n")) {
    const [, port, name, cwd] = line.split("\t");
    const n = Number(port);
    if (!Number.isInteger(n) || n < 1024 || seen.has(n) || NOT_HTTP.has(n)) continue;
    if (!cwd || cwd === "/" || /\/(\.[^/]+|Library)(\/|$)/.test(cwd) || NOT_PAGES.test(name ?? "")) continue;
    seen.add(n);
    rows.push({ port: n, name, folder: cwd.split("/").pop(), here: inside(cwd, focus) || inside(focus ?? "", cwd) });
  }
  return rows.sort((a, b) => Number(b.here) - Number(a.here) || a.port - b.port);
}

// ---- the layout ----
const find = (node, id) => {
  if (!node || typeof node !== "object") return null;
  if (node.id === id) return node;
  for (const child of node.children ?? []) { const hit = find(child, id); if (hit) return hit; }
  return null;
};
export const hasPage = (tree) => find(tree, PAGE) !== null;

// The layout file with the page under the bar, or without it. null when there is nothing to write: it is so already, or this layout has no
// Browser. Herdr takes the block out by itself when the terminal ends, but not when the terminal had ended before the block came.
export function withPage(text, on = true) {
  let tree;
  try { tree = JSON.parse(text); } catch { return null; }
  const column = find(tree, "browser");
  if (!Array.isArray(column?.children) || !find(column, BAR) || hasPage(tree) === on) return null;
  if (on) column.children.push({ id: PAGE, type: "block", content: { terminal: TERMINAL } });
  else column.children = column.children.filter((child) => child.id !== PAGE);
  return JSON.stringify(tree, null, 2);
}
