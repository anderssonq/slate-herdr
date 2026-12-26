// The option "Animations" of the layout (Settings > Look): off unless the person turns it on, because one endless animation makes Herdr
// draw the whole window about 30 times a second. Call these in render, so that a change shows at once. Canonical copy: lib/motion.js.
import { svg } from "gpui-kit";
import { layoutOptions } from "herdr";

const TURN_MS = 900;
export const animated = () => layoutOptions().animations === "on";
// The mark of a working agent: the shape `still`, or, with the option on, the shape `turning`, which turns. Both are paths of an svg.
// The rows of a virtual list are drawn after render: read `animated()` in render there and give it as `on`.
export const workingMark = (still, turning, on = animated()) => (on ? svg(turning).spin(TURN_MS) : svg(still));
