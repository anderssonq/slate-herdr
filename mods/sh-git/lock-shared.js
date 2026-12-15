// One git write at a time across mods (plan 2.8). Call from init, not at module top level.
import { WriteLock } from "./git-lock.js";

export function sharedLock() {
  return (globalThis[Symbol.for("slate-herdr.git-lock")] ??= new WriteLock());
}
