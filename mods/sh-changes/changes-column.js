// The width of the file column of the wide Changes: dragged with the mouse, kept for every repo and restart (adapted from Herdsidian).
import { settings, setShared, shared } from "herdr";
import { LIST_W, columnWidth } from "./changes-diff-model.js";

const COLUMN_KEY = "slate-herdr.changes.column";
const zoomOf = () => { const zoom = settings()?.zoom; return zoom > 0 ? zoom : 1; };

export class FileColumn {
  constructor() {
    this.drag = null; // { x, from, px }: where the drag started, the width then and now
  }

  // The width drawn in a module of `width` px.
  width(width) {
    return columnWidth(this.drag?.px ?? shared(COLUMN_KEY), width);
  }

  // One store for each drag, at its end.
  end() {
    const { drag } = this;
    this.drag = null;
    if (drag && drag.px !== drag.from) setShared(COLUMN_KEY, drag.px);
    return Boolean(drag);
  }

  // The line is not drawn any more (full width ended, the files are hidden): no release will come, and the drag counts for nothing.
  drop() {
    this.drag = null;
  }

  // The handlers of the line between the column and the diff. `width()`: the module's now.
  handle(width) {
    return {
      down: (e, cx) => {
        cx.stop_propagation();
        const from = this.width(width());
        this.drag = null;
        // A double click goes back to the first width.
        if (e.click_count === 2) setShared(COLUMN_KEY, LIST_W);
        else this.drag = { x: e.position.x / zoomOf(), from, px: from };
        cx.notify();
      },
      move: (e, cx) => {
        const { drag } = this;
        if (!drag) return;
        // The button was released where nobody saw it.
        if (e.pressed_button !== "left") { this.end(); cx.notify(); return; }
        const px = columnWidth(drag.from + e.position.x / zoomOf() - drag.x, width());
        if (px === drag.px) return;
        drag.px = px;
        cx.notify();
      },
      up: (_e, cx) => { if (this.end()) cx.notify(); },
    };
  }
}
