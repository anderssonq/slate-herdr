// Host glue of sh-usage: the only file here that talks to herdr for data (exec, files, the agent list).
// One pump task per copy owns a durable cx (spawned from init: a kept call cx would be stale after init, pitfall 2026-12-09).
// Handlers only queue a request; the pump runs it. No timer chain: the pump sleeps on a promise until something pokes it.
import { checking, exec, focused, home, knownAgents, panes, readTextFile, theme, window as appWindow, writeTextFile } from "herdr";
import { createUsage, FETCH_LIMIT_MS, providersFrom } from "./usage.js";
import { focusedProgramKey } from "./usage-status.js";
import { createHybrid } from "./usage-source.js";
import { createOpencodeUsage } from "./opencode-usage.js";
import { HISTORY_REL, parseHistory, samplesOf, saveSamples } from "./usage-history.js";

const THEME_MS = 500; // the theme watch: two colors compared, no file I/O
const DIALOG_MS = 5 * 60 * 1000; // the dialog asks again while it is shown
const STAT_LIMIT_MS = 5000;

// startUsage(cx, { role }) -> { request(kind), snapshot(), stop() }. Called once from init with the call cx.
export function startUsage(cx, { role }) {
  const state = { providers: [], agentsKnown: false, agentsFailed: false, doc: parseHistory(null) };
  let hybrid = null;
  const snapshot = () => ({
    providers: state.providers,
    agentsKnown: state.agentsKnown,
    agentsFailed: state.agentsFailed,
    view: (key) => (hybrid ? hybrid.view(key) : { state: "loading" }),
    doc: state.doc,
    programKey: focusedProgramKey(focused(), panes()),
  });
  if (checking()) return { request() {}, snapshot, stop() {} };

  const queue = [];
  let wake = null;
  let changed = false;
  let stopped = false;
  let fetching = false;
  const poke = () => {
    const w = wake;
    wake = null;
    w?.();
  };
  const touch = () => {
    changed = true;
    poke();
  };

  // The readings of every provider into the history file; the document it answers feeds the dialog's chart.
  async function record() {
    const samples = state.providers.flatMap((p) => samplesOf(p.key, hybrid.view(p.key)));
    if (samples.length === 0) return;
    const saved = await saveSamples({
      path: `${home()}/${HISTORY_REL}`,
      samples,
      now: Date.now(),
      deps: { readTextFile, writeTextFile },
    });
    if (saved.doc) state.doc = saved.doc;
  }

  async function fetchAll() {
    try {
      try {
        const agents = await knownAgents();
        if (stopped) return;
        state.providers = providersFrom(agents);
        state.agentsKnown = true;
        state.agentsFailed = false;
      } catch {
        state.agentsKnown = false;
        state.agentsFailed = true; // the next request asks again
        return;
      }
      touch();
      await hybrid.refresh(state.providers.map((p) => p.key));
    } finally {
      fetching = false;
      if (!stopped) touch();
    }
  }

  function startPump(c) {
    const after = (ms, fn) => {
      let off = false;
      const task = c.spawn(async (tc) => {
        await tc.sleep(ms);
        if (!off && !stopped) fn();
      });
      return () => {
        off = true;
        task?.cancel?.();
      };
    };
    // The dialog asks every DIALOG_MS: a reading is stale just before the next tick even with exec latency.
    const ttlMs = role === "dialog" ? DIALOG_MS - FETCH_LIMIT_MS : undefined;
    const others = createUsage({ exec, readTextFile, after, now: () => Date.now(), onChange: touch, ttlMs });
    const opencode = createOpencodeUsage({ exec: (command, args) => exec(command, args, { timeout: STAT_LIMIT_MS }), after, now: () => Date.now(), onChange: touch, ttlMs });
    const usage = {
      hover(keys) {
        others.hover(keys.filter((key) => key !== "opencode"));
        if (keys.includes("opencode")) opencode.hover();
      },
      view: (key) => (key === "opencode" ? opencode.view() : others.view(key)),
    };
    hybrid = createHybrid({
      usage,
      exec: (command, args) => exec(command, args, { timeout: STAT_LIMIT_MS }),
      readTextFile,
      home: home(),
      now: () => Date.now(),
    });

    // The theme watch.
    const themeKey = () => `${theme().canvas}|${theme().foreground}`;
    let seen = themeKey();
    c.spawn(async (tc) => {
      for (;;) {
        await tc.sleep(THEME_MS);
        if (stopped) return;
        const now = themeKey();
        if (now !== seen) {
          seen = now;
          tc.notify();
        }
      }
    });

    // The dialog asks again every 5 minutes, only while its window shows.
    if (role === "dialog") {
      queue.push("fetch");
      c.spawn(async (tc) => {
        for (;;) {
          await tc.sleep(DIALOG_MS);
          if (stopped) return;
          if (appWindow()?.visible) {
            queue.push("fetch");
            poke();
          }
        }
      });
    }
  }

  cx.spawn(async (c) => {
    startPump(c);
    while (!stopped) {
      if (!changed && queue.length === 0) {
        await new Promise((resolve) => {
          wake = resolve;
        });
        continue;
      }
      if (changed) {
        changed = false;
        try {
          await record();
        } catch {
          // history is a convenience: a failed record leaves the old document
        }
        if (!stopped) c.notify();
      }
      while (queue.length > 0 && !stopped) {
        const kind = queue.shift();
        if (kind === "fetch" && !fetching) {
          fetching = true; // a request while one runs is dropped
          c.spawn(() => fetchAll());
        }
      }
    }
  });

  return {
    request(kind) {
      if (stopped) return;
      queue.push(kind);
      poke();
    },
    snapshot,
    stop() {
      stopped = true;
      poke();
    },
  };
}
