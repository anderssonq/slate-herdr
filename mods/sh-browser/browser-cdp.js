// The DevTools connection to the open browser, on this Mac only: it moves the page (go, back, reload) and says when something changed,
// so the bar does not have to ask all the time. One socket for all the tabs.
import { WebSocket } from "websocket";
import { shortAddress } from "./browser-model.js";

const NEWS = /^(Target\.target(Created|Destroyed|InfoChanged)|Page\.(frameStartedLoading|frameStoppedLoading|frameNavigated|navigatedWithinDocument))$/;

const sameAddress = (a, b) => shortAddress(a) === shortAddress(b);

export class Cdp {
  constructor(onNews) {
    this.onNews = onNews;
    this.drop();
  }

  drop() {
    const old = this.socket;
    this.socket = null;
    this.port = null;
    this.seq = 0;
    for (const { reject } of this.waiting?.values() ?? []) reject(new Error("The browser closed the connection."));
    this.waiting = new Map();
    this.sessions = new Map(); // target id -> session id
    this.failed = new Map();   // target id -> { url, why } of a page that did not load: Chromium shows an empty one
    old?.close().catch(() => {});
  }

  // `cx` must be a long-lived one: the reading loop lives on it.
  async connect(port, cx) {
    if (this.socket && this.port === port) return;
    this.drop();
    this.port = port;
    const { webSocketDebuggerUrl: url } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    if (!String(url).startsWith(`ws://127.0.0.1:${port}/`)) throw new Error("The browser gave an address that is not local.");
    const socket = await WebSocket.connect(url);
    // Dropped, or another connection started, while this one opened.
    if (this.port !== port || this.socket) { socket.close().catch(() => {}); return; }
    cx.spawn(async (cx) => {
      try {
        for (;;) {
          const text = await socket.read();
          if (typeof text !== "string" || this.socket !== socket) break;
          this.take(JSON.parse(text), cx);
        }
      } catch { /* closed */ }
      if (this.socket === socket) this.drop();
    });
    // After the reader: a socket that nobody reads would hold every call.
    this.socket = socket;
    await this.call("Target.setDiscoverTargets", { discover: true });
  }

  take(message, cx) {
    const wait = this.waiting.get(message.id);
    if (wait) {
      this.waiting.delete(message.id);
      if (message.error) wait.reject(new Error(message.error.message));
      else wait.resolve(message.result);
    } else if (message.method === "Target.detachedFromTarget") {
      for (const [target, session] of this.sessions) if (session === message.params.sessionId) this.sessions.delete(target);
    } else if (NEWS.test(message.method ?? "")) {
      if (message.method === "Page.frameNavigated") this.loaded(message.sessionId, message.params.frame);
      this.onNews(cx);
    }
  }

  // A page that did not load is an error page with the address it could not reach. A frame inside a page does not count.
  loaded(sessionId, frame) {
    const target = [...this.sessions].find(([, session]) => session === sessionId)?.[0];
    if (!target || frame.parentId) return;
    if (!frame.unreachableUrl) this.failed.delete(target);
    // The answer of go() can have said why already, for the address as it was typed.
    else if (!sameAddress(this.failed.get(target)?.url, frame.unreachableUrl)) this.failed.set(target, { url: frame.unreachableUrl, why: null });
  }

  call(method, params, sessionId) {
    const socket = this.socket;
    if (!socket) return Promise.reject(new Error("The browser is not connected."));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      socket.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })).catch((error) => { this.waiting.delete(id); reject(error); });
    });
  }

  // The session of a tab. It also turns on the news of its page, and does not wait for them: a page that never stops working answers
  // nothing, and the person must be able to leave it.
  async session(target) {
    if (!this.sessions.has(target)) {
      const { sessionId } = await this.call("Target.attachToTarget", { targetId: target, flatten: true });
      this.sessions.set(target, sessionId);
      this.call("Page.enable", {}, sessionId).catch(() => {});
      // The page can have failed before anybody listened.
      this.call("Page.getFrameTree", {}, sessionId).then(({ frameTree }) => this.loaded(sessionId, frameTree.frame), () => {});
    }
    return this.sessions.get(target);
  }

  async go(target, url) {
    const { errorText } = await this.call("Page.navigate", { url }, await this.session(target));
    // ERR_ABORTED is a download, or another address that came right after.
    if (errorText && errorText !== "net::ERR_ABORTED") this.failed.set(target, { url, why: errorText });
  }

  async reload(target) {
    return this.call("Page.reload", {}, await this.session(target));
  }

  // step -1 is back, 1 is forward.
  async step(target, step) {
    const session = await this.session(target);
    const { currentIndex, entries } = await this.call("Page.getNavigationHistory", {}, session);
    const entry = entries[currentIndex + step];
    if (entry) await this.call("Page.navigateToHistoryEntry", { entryId: entry.id }, session);
  }
}
