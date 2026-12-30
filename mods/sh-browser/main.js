// Browser module of Slate Herdr: a real Chromium in the side panel. This mod draws the tabs and the address; the page under them is a Herdr
// terminal that runs terminal-browser without its own interface (browser.sh), in a layout block that is there only while a page is open.
// `part: "ask"` is the small menu of a pressed link (browser-link.js).
// Every request to the browser goes through one queue with a time limit, so a lost answer never stops the module. A job over its limit
// goes on behind the others: after each wait it asks `late(turn)` before it changes anything. A `cx` is never kept.
import { View } from "gpui-kit";
import { InputState } from "gpui-base";
import { checking, closeOverlay, focused, layout, props, run, setShared, shared, theme, window } from "herdr";
import { panelState, routeModule } from "./panel.js";
import { fullProps } from "./full.js";
import { BAR, BAR_PX, NOTICE_PX, failText, hasPage, readServers, readState, restUrl, shortAddress, toAddress } from "./browser-model.js";
import { Cdp } from "./browser-cdp.js";
import { alive, ctl, installed, launch, placePage, servers, stop } from "./browser-host.js";
import { barView } from "./browser-bar-view.js";
import { startView } from "./browser-start-view.js";
import { askView } from "./browser-ask-view.js";

// The address that the menu of a link leaves for the module.
const OPEN_KEY = "slate-herdr.browser-open";
const WATCH_MS = 500;
const POLL_MS = 5000;       // the news of the page come by themselves; this only finds a browser that ended
const SCAN_MS = 30000;      // the local servers of the start page: a read runs lsof twice
const NEWS_MS = 250;        // many news in a row are one read
const REST_AFTER_MS = 3000;
const START_MAX_MS = 25000;
const CALL_MAX_MS = 10000;
const LINK_MAX_MS = 15000;  // an older request is of a window that is gone

// Shows the module and leaves the address for it. The module takes it when it draws, also when this is its first time.
function openInside(url) {
  setShared(OPEN_KEY, { url, at: Date.now() });
  const state = panelState(layout());
  // The route of a module that is shown already hides it.
  if (state.hidden || state.active !== "browser") for (const [name, args] of routeModule(state, "browser", null)) run(name, args);
}

// Kept between two loads of the mod: the blank tab of a browser that is open is still ours.
function restKey() {
  let key = localStorage.getItem("rest");
  if (!key) localStorage.setItem("rest", key = Math.random().toString(36).slice(2));
  return restUrl(key);
}

export default class Browser extends View {
  init(_props, cx) {
    this.asking = props()?.part === "ask";
    if (this.asking) return;
    this.phase = "closed"; // closed, starting, open or missing
    this.error = null;
    this.state = null;
    this.list = [];
    this.found = "";       // the last answer of the scan for local servers
    this.scanAt = null;    // the poll that asked it; null: the start page appears, so scan now
    this.lastTab = null;   // the tab to come back to after a rest
    this.typing = false;
    this.unseen = null;    // since when nobody sees the module
    this.readAt = 0;
    this.newsDue = false;
    this.newsMore = false;
    this.later = null;     // a link that came while the browser started
    this.queue = Promise.resolve();
    this.line = {};        // which queue: closing the browser starts a new one
    this.turn = 0;
    this.busy = false;     // a page never stops working, and nothing can be asked to it
    this.rest = restKey();
    this.cdp = new Cdp((cx) => this.news(cx));
    this.input = InputState.new({ placeholder: "Search or type an address" });
    this.input.on("focus", () => { this.typing = true; });
    this.input.on("blur", (_e, cx) => { this.typing = false; this.fill(); cx.notify(); });
    this.input.on("submit", (_e, cx) => this.submit(cx));
    if (checking()) return;
    cx.spawn(async (cx) => {
      for (;;) {
        this.watch(cx);
        await cx.sleep(WATCH_MS);
      }
    });
  }

  // The window is closing, or the layout lost the module: no browser stays behind.
  async close() {
    if (this.asking || checking()) return;
    this.cdp.drop();
    await stop();
  }

  // ---- one thing at a time ----
  // Runs `job` after the ones before it and draws again. A job over its time is left behind: the next one starts.
  // `after` runs at the end in any case, with the error or null. `own` is a read of the module's own: its good end does not take away
  // the error of something that the person did.
  job(cx, job, { max = CALL_MAX_MS, after, own = false } = {}) {
    if (!own) this.error = null;
    const line = this.line;
    const old = () => line !== this.line; // of a browser that was closed: it does nothing more
    cx.spawn(async (cx) => {
      const work = this.queue.then(() => {
        if (old()) return undefined;
        this.turn++;
        return Promise.race([job(cx, this.turn), cx.sleep(max).then(() => { throw new Error("The browser does not answer."); })]);
      });
      this.queue = work.catch(() => { if (!old()) this.turn++; });
      let failure = null;
      try { await work; } catch (error) { failure = error; }
      if (old()) { after?.(failure, cx); return; }
      if (failure) this.error = { text: String(failure.message ?? failure), own };
      else if (this.error?.own) this.error = null;
      after?.(failure, cx);
      this.fit();
      cx.notify();
    });
  }

  late(turn) {
    return turn !== this.turn;
  }

  shown() {
    const { hidden, active } = panelState(layout());
    return !hidden && active === "browser" && Boolean(window()?.visible);
  }

  // Twice a second and with no program run: is the module seen, and is it time to read?
  watch(cx) {
    const now = Date.now();
    if (!this.shown()) {
      this.unseen ??= now;
      if (this.phase === "open" && this.state?.active && now - this.unseen > REST_AFTER_MS) {
        this.unseen = Infinity;
        this.job(cx, (_cx, turn) => this.sleep(turn), { own: true, after: (error) => { if (error && this.unseen === Infinity) this.unseen = Date.now(); } });
      }
      return;
    }
    const back = this.unseen !== null || this.readAt === 0;
    this.unseen = null;
    if (back) this.scanAt = null;
    if (!back && now - this.readAt < POLL_MS) return;
    this.readAt = now;
    if (this.phase !== "starting") this.job(cx, (cx, turn) => this.read(cx, turn), { own: true });
  }

  // ---- reading ----
  async ask(request) {
    const answer = await ctl(request);
    this.busy = answer?.busy === true;
    return readState(answer?.text ?? "", this.rest);
  }

  // `state` is the answer of what was just done, when there is one.
  async read(cx, turn, state) {
    state ??= await this.ask({ cmd: "targets" });
    if (this.late(turn)) return;
    // The blank tab is in front of a person who looks: the module is seen again, or the tab before it was closed.
    if (state?.resting && state.tabs.length && this.shown()) {
      const tab = state.tabs.find((one) => one.id === this.lastTab) ?? state.tabs.at(-1);
      state = await this.ask({ cmd: "activate-tab", tab: tab.id }) ?? state;
      if (this.late(turn)) return;
    }
    if (!state) return this.closed(turn);
    // The last page was closed from the page itself, and only the blank tab is left.
    if (!state.tabs.length) { await stop(); return this.closed(turn); }
    this.state = state;
    if (state.active) this.lastTab = state.active.id;
    if (this.phase !== "open") this.error = null; // a slow start got there
    this.phase = "open";
    this.fit();
    if (!hasPage(layout())) await placePage();
    this.fill();
    if (state.port !== null && !this.busy) {
      await this.cdp.connect(state.port, cx);
      if (state.active?.target) await this.cdp.session(state.active.target);
    }
  }

  // No browser is open: the start page takes the whole module.
  async closed(turn) {
    if (this.late(turn)) return;
    if (this.phase === "open") { this.phase = "closed"; this.scanAt = null; }
    this.busy = false;
    this.fit();
    this.state = null;
    this.lastTab = null;
    this.cdp.drop();
    this.fill();
    if (hasPage(layout())) await placePage(false);
    // Counted from poll to poll, and only after an answer: a scan that failed is tried again at the next poll.
    if (this.scanAt === null || this.readAt - this.scanAt >= SCAN_MS) { this.found = await servers(); this.scanAt = this.readAt; }
    // The order follows the folder in focus, also between two scans.
    this.list = readServers(this.found, focused()?.cwd ?? null);
  }

  news(cx) {
    if (this.phase !== "open") return;
    // One read at a time: a page that changes its title all the time must not fill the queue.
    if (this.newsDue) { this.newsMore = true; return; }
    this.newsDue = true;
    cx.spawn(async (cx) => {
      await cx.sleep(NEWS_MS);
      this.newsMore = false;
      const end = (_error, cx) => { this.newsDue = false; if (this.newsMore) this.news(cx); };
      if (this.shown()) this.job(cx, (cx, turn) => this.read(cx, turn), { own: true, after: end });
      else this.newsDue = false;
    });
  }

  // What went wrong, in words: the page in front did not load, or the last request failed.
  notice() {
    return failText(this.cdp.failed.get(this.state?.active?.target)) ?? this.error?.text ?? (this.busy ? "The page is too busy to answer." : null);
  }

  // The height of the bar: all the module while no page is open, and a line more with a notice. The layout keeps it, so ask once.
  fit(px = this.phase === "open" ? BAR_PX + (this.notice() ? NOTICE_PX : 0) : 0) {
    if (px === this.barPx) return;
    this.barPx = px;
    run("layout.resize", px ? { id: BAR, px } : { id: BAR, weight: 1 });
  }

  // The address of the page, unless the person is writing there.
  fill() {
    if (this.typing) return;
    const text = shortAddress(this.state?.active?.url);
    if (this.input.value() !== text) this.input.set_value(text);
  }

  // Nobody looks: a blank tab goes to the front, and the page behind it stops drawing.
  async sleep(turn) {
    if (this.shown()) return; // seen again while it waited
    const { restId } = this.state ?? {};
    const answer = await this.ask(restId ? { cmd: "activate-tab", tab: restId } : { cmd: "open-tab", url: this.rest });
    if (answer && !this.late(turn)) this.state = answer;
    this.readAt = 0; // whoever looks next reads at once
  }

  // ---- what the person does ----
  submit(cx) {
    const url = toAddress(this.input.value());
    if (!url) return;
    this.typing = false;
    this.input.blur();
    this.open(url, cx);
  }

  // In the tab of now, or in a first one. `fresh` asks for a tab of its own.
  open(url, cx, fresh = false) {
    if (this.phase === "starting") { this.later = url; return; }
    if (this.phase !== "open") { this.start(url, cx); return; }
    const target = this.state?.active?.target;
    this.job(cx, async (cx, turn) => {
      let state;
      if (fresh || !target) state = await this.ask({ cmd: "open-tab", url });
      else {
        await this.cdp.connect(this.state.port, cx);
        // Not awaited: a slow server answers late, and the bar must go on. The news say how it goes.
        cx.spawn(async (cx) => {
          try { await this.cdp.go(target, url); } catch (error) {
            // Closed while the page loaded: that is no error.
            if (this.phase === "open") this.error = { text: String(error?.message ?? error), own: false };
          }
          this.news(cx);
        });
      }
      await this.read(cx, turn, state);
    });
  }

  start(url, cx) {
    this.phase = "starting";
    this.job(cx, async (cx, turn) => {
      // One that a window left behind is open already: use it.
      const state = await this.ask({ cmd: "open-tab", url });
      if (state === null) {
        const ready = await installed();
        if (this.late(turn)) return;
        if (!ready) { this.phase = "missing"; return; }
        await launch(url);
        if (this.late(turn)) return;
        // Before the page draws: a terminal that nobody shows is 200 x 120, and the first picture would have that size.
        this.fit(BAR_PX);
        await placePage();
        const end = Date.now() + START_MAX_MS - 2000;
        while (await ctl({ cmd: "state" }).catch(() => null) === null) {
          if (this.late(turn)) return;
          if (!await alive()) throw new Error("The browser ended as soon as it started.");
          if (Date.now() > end) throw new Error("The browser did not open.");
          await cx.sleep(250);
        }
      }
      await this.read(cx, turn, state);
    }, {
      max: START_MAX_MS,
      // Here, not at the end of the job: a lost call never gets there.
      after: (_error, cx) => {
        if (this.phase === "starting") { this.phase = "closed"; this.readAt = 0; } // read at once: it puts the layout back
        const link = this.later;
        this.later = null;
        if (link && this.phase === "open") this.open(link, cx, true);
      },
    });
    cx.notify();
  }

  tab(request, cx) {
    this.job(cx, async (cx, turn) => this.read(cx, turn, await this.ask(request)));
  }

  closeTab(id, cx) {
    if ((this.state?.tabs.length ?? 0) < 2) this.quit(cx);
    else this.tab({ cmd: "close-tab", tab: id }, cx);
  }

  // Not behind the others: what they wait for can be the page that the person wants to end.
  quit(cx) {
    this.queue = Promise.resolve();
    this.line = {};
    this.job(cx, async (_cx, turn) => { await stop(); await this.closed(turn); });
  }

  page(cx, what) {
    const target = this.state?.active?.target;
    if (target) this.job(cx, () => what(target));
  }

  // The empty tab has no address: the keyboard goes to the field.
  fresh(cx) {
    this.tab({ cmd: "open-tab", url: "about:blank" }, cx);
    cx.spawn(async (cx) => {
      await cx.sleep(30);
      this.typing = true; // the address of the tab before must not come back
      this.input.set_value("");
      this.input.focus();
    });
  }

  external(cx) {
    const url = this.state?.active?.url;
    if (/^https?:/i.test(url ?? "")) cx.open_url(url);
  }

  // A link that another part of the layout left for this module.
  takeLink() {
    const wanted = shared(OPEN_KEY);
    if (!wanted || this.taken === wanted.at) return null;
    this.taken = wanted.at;
    return Date.now() - wanted.at < LINK_MAX_MS ? toAddress(wanted.url) : null;
  }

  renderAsk(t) {
    const { url, overlay } = props();
    const done = (act) => (cx) => { act(cx); closeOverlay(overlay); };
    return askView(t, url, { here: done(() => openInside(url)), external: done((cx) => cx.open_url(url)), copy: done((cx) => cx.write_to_clipboard(url)) });
  }

  render(cx) {
    const t = theme();
    if (this.asking) return this.renderAsk(t);
    const link = checking() ? null : this.takeLink();
    if (link) cx.spawn(async (cx) => { setShared(OPEN_KEY, null); this.open(link, cx, true); });
    const common = { input: this.input, full: fullProps() };
    if (this.phase !== "open") return startView(t, { ...common, phase: this.phase, error: this.notice(), servers: this.list }, { open: (url, cx) => this.open(url, cx) });
    const { active, loading, back, forward } = this.state;
    // A page that did not load has no title, and the browser still says the one before.
    const tabs = this.state.tabs.map((tab) => (this.cdp.failed.has(tab.target) ? { ...tab, title: shortAddress(tab.url) } : tab));
    return barView(t, { ...common, tabs, active, loading, back, forward, notice: this.notice() }, {
      pick: (tab, cx) => this.tab({ cmd: "activate-tab", tab }, cx),
      close: (id, cx) => this.closeTab(id, cx),
      fresh: (cx) => this.fresh(cx),
      quit: (cx) => this.quit(cx),
      step: (n, cx) => this.page(cx, (target) => this.cdp.step(target, n)),
      reload: (cx) => this.page(cx, (target) => this.cdp.reload(target)),
      external: (cx) => this.external(cx),
    });
  }
}
