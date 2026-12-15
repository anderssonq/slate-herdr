// Usage copy: every own string of the Usage mod. English, built by hand.
// Pure: facts in (from usage-limits), words out.
import { formatBudget, formatRate, localMidnight, WEEK_MS } from "./pace.js";
import { dryAt } from "./usage-limits.js";

export const LABELS = {
  title: "Usage",
  noLimits: "No limits",
  awaiting: "Awaiting reading",
  collecting: "Collecting readings: the chart fills in over the week.",
  loadingAgents: "Reading the installed agents.",
  loadingRow: "Reading usage.",
  focusedPane: "focused pane",
  machine: "This computer",
  settings: "Settings",
};

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const DAY_MS = WEEK_MS / 7;

const pad = (n) => String(n).padStart(2, "0");
const clock = (ms) => `${pad(new Date(ms).getHours())}:${pad(new Date(ms).getMinutes())}`;
export const dayShort = (ms) => DAYS[new Date(ms).getDay()].slice(0, 3);

function duration(ms) {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

// "today ~11:30" or "Fri ~11:30".
function dryMoment(at, now) {
  const day = localMidnight(at) === localMidnight(now) ? "today" : dayShort(at);
  return `${day} ~${clock(at)}`;
}

export function noteLines(name, facts, now) {
  if (facts.kind === "dry") {
    return {
      one: `${name}'s week is dry.`,
      two: `Resets ${DAYS[new Date(facts.resets).getDay()]} ${clock(facts.resets)}, in ${duration(facts.resets - now)}.`,
    };
  }
  if (facts.kind === "runsOut") {
    const parts = [`${duration(facts.beforeResetMs)} before reset.`];
    if (facts.perDay != null) parts.push(`Using ${formatRate(facts.perDay)}% a day.`);
    return { one: `${name} runs dry ${dryMoment(facts.at, now)}.`, two: parts.join(" ") };
  }
  const one = `${name} is heading for ${facts.projected}%.`;
  if (facts.perDay == null) return { one, two: "" };
  const parts = [
    facts.firstDay
      ? `${formatRate(facts.perDay)}% so far, counted as a whole day's use.`
      : `Using ${formatRate(facts.perDay)}% a day.`,
  ];
  if (facts.budgetPerDay != null) {
    parts.push(`${facts.ok ? "Up to " : ""}${formatBudget(facts.budgetPerDay)}% would last.`);
  }
  return { one, two: parts.join(" ") };
}

export function paceWords(diff) {
  const points = Math.round(Math.abs(diff));
  if (Math.abs(diff) <= 1 || points === 0) return "on pace";
  return diff > 0 ? `${points} points over pace` : `${points} under pace`;
}

export function resetWords(resets, now) {
  const gap = Math.round((localMidnight(resets) - localMidnight(now)) / DAY_MS);
  const day = gap === 0 ? "today" : gap === 1 ? "tomorrow" : dayShort(resets);
  return `resets ${day} ${clock(resets)}`;
}

export function shortWords(block, now) {
  const p = block.pace;
  if (block.level === "out" || p.state === "out") {
    return `dry until ${dayShort(block.resets)} ${clock(block.resets)}`;
  }
  if (p.runsOutAt) {
    return `dry ${dryMoment(dryAt(p.runsOutAt), now)}`;
  }
  const heading = `heading for ${Math.round(p.projected)}%`;
  return block.level === "tight" ? `tight: ${heading}` : heading;
}
