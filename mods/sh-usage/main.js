import { View } from "gpui-kit";
import { checking, closeOverlay, nextCommand, openOverlay, props, run, settings, spaces, theme, updates } from "herdr";
import { startUsage } from "./usage-host.js";
import { orderedProviders } from "./usage-status.js";
import { cardModel, dialogModel, pillModel } from "./usage-model.js";
import { isDark } from "./tokens.js";
import { usageCard, usagePill } from "./usage-pill-view.js";
import { footRow, MACHINE, NARROW } from "./usage-foot-view.js";
import { dialogView } from "./usage-dialog-view.js";

// The open dialog copy marks itself here (mods share one global); the footer copy toggles from it (amendments A6, A7).
const DIALOG_MARK = Symbol.for("sh-usage.dialog");
const DIALOG_SPEC = { mod: "sh-usage", kind: "dialog", width: 880, height: 620, props: { role: "dialog" } };
const MACHINES_SPEC = { mod: "sheet-side", kind: "popup", width: 220, height: 320, props: { menu: "machines" } };
const WIDE = 268; // the sidebar's usual width until the root reports its own

// The form the footer takes at a width: a change of it is a change of the drawing.
const formOf = (width) => (width < NARROW ? 1 : 0) + (width >= MACHINE ? 2 : 0);

export default class SlateHerdrUsage extends View {
  init(_props, cx) {
    const options = props() ?? {};
    this.role = options.part === "foot" ? "foot" : "dialog";
    this.overlay = options.overlay;
    this.width = WIDE;
    this.host = startUsage(cx, { role: this.role });
    if (this.role === "dialog") {
      if (this.overlay !== undefined) globalThis[DIALOG_MARK] = { id: this.overlay };
      return;
    }
    // The key and the palette reach this copy as the bare command "open".
    if (checking()) return;
    cx.spawn(async () => {
      for (;;) {
        let name;
        try {
          name = await nextCommand();
        } catch {
          return;
        }
        if (name === "open") this.toggle();
      }
    });
  }

  async close() {
    this.host?.stop();
    const mark = globalThis[DIALOG_MARK];
    if (this.role === "dialog" && mark && mark.id === this.overlay) delete globalThis[DIALOG_MARK];
  }

  // Open the dialog, or close it when the marker says one is open. The marker is written right away, so two quick presses never stack.
  toggle() {
    if (checking()) return;
    const mark = globalThis[DIALOG_MARK];
    if (mark) {
      closeOverlay(mark.id);
      return;
    }
    globalThis[DIALOG_MARK] = { id: openOverlay(DIALOG_SPEC) };
  }

  foot(t, dark) {
    const snap = this.host.snapshot();
    const now = Date.now();
    const providers = orderedProviders(snap.providers, snap.programKey);
    const compact = this.width < NARROW;
    const model = pillModel({ providers, view: snap.view, now });
    const card = usageCard(t, dark, cardModel({
      providers, agentsKnown: snap.agentsKnown, failed: snap.agentsFailed, view: snap.view, now, focusedKey: snap.programKey,
    }));
    const pill = usagePill(t, {
      model,
      compact,
      card,
      onHover: (on) => { if (on) this.host.request("fetch"); },
      onOpen: () => {
        this.host.request("fetch");
        this.toggle();
      },
    });
    const { app, mode } = updates() ?? {};
    const updateDot = Boolean(app?.ready || (app?.available && !(mode === "auto" && app?.downloading)));
    return footRow(t, dark, {
      width: this.width,
      machine: spaces().find((s) => s.active)?.machine ?? null,
      updateDot,
      pill,
      onMachines: () => openOverlay(MACHINES_SPEC),
      onSettings: () => run("app.settings"),
    }).on_size_change((size, cx) => {
      const before = formOf(this.width);
      this.width = size.width;
      if (formOf(this.width) !== before) cx.notify();
    });
  }

  dialog(t, dark) {
    const snap = this.host.snapshot();
    const model = dialogModel({
      providers: snap.providers, agentsKnown: snap.agentsKnown, failed: snap.agentsFailed, view: snap.view, doc: snap.doc, now: Date.now(),
    });
    return dialogView(t, dark, { model, mono: settings().font_family, onClose: () => closeOverlay(this.overlay) });
  }

  render() {
    const t = theme();
    const dark = isDark(t);
    return this.role === "foot" ? this.foot(t, dark) : this.dialog(t, dark);
  }
}
