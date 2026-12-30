// The polls of the modules run at a third of their rate while Herdr is not the app in front: a read and a redraw that nobody
// looks at cost battery. Local changes still show at once, through the folder watches; the count of the rail has no watch, so it
// can be 30 s late then. Pure. Canonical copy: lib/idle.js.
export const SLOW = 3;

// Whether the poll of round `tick` (1, 2, 3…) runs. `active` is window()?.active; a window that does not say counts as in front.
export const due = (active, tick) => active !== false || tick % SLOW === 0;
