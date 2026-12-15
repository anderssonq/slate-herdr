// A theme as herdr.theme() gives it, built from themes/<name>.json. Pure: it loads no mod and no kit.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

// The clear color of a glass layout (root background and colors.background).
export const CLEAR = "#00000000";

export const THEME_NAMES = { dark: "slate_herdr", light: "slate_herdr_light" };

const repoUrl = (rel) => new URL(`../../${rel}`, import.meta.url);

// The parsed file themes/<name>.json of this repo. Throws a message that names the missing file.
export function themeFile(name) {
  const url = repoUrl(`themes/${name}.json`);
  if (!existsSync(url)) throw new Error(`themes/${name}.json is missing (the theme file of the look)`);
  return JSON.parse(readFileSync(url, "utf8"));
}

// A theme file that Herdr ships in the user's home (hs_carbon, hs_carbon_light). HERDR_APP_HOME wins over the default home.
export function installedTheme(name) {
  const home = process.env.HERDR_APP_HOME ?? join(homedir(), ".config", "herdr-app");
  const file = join(home, "themes", `${name}.json`);
  if (!existsSync(file)) throw new Error(`${file} is missing (the installed theme this test compares against)`);
  return JSON.parse(readFileSync(file, "utf8"));
}

// The flat colors and ansi0 to ansi15, as theme() gives them; `glass` clears the background.
export function themeOf(name, { glass = false } = {}) {
  const raw = themeFile(name);
  const t = { background: raw.background, foreground: raw.foreground, selection: raw.selection, cursor: raw.cursor, ...raw.colors };
  raw.ansi.forEach((c, i) => { t[`ansi${i}`] = c; });
  if (glass) t.background = CLEAR;
  return t;
}
