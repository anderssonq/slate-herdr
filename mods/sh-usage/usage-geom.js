// Percent helpers shared by the model and the views. Pure.

// A number held to 0-100; anything that is not a finite number is 0.
export const clamp100 = (n) => (Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : 0);

// A width or an offset as a percent string: 0-100, three decimals at most (never an exponent, never NaN).
export const percentWidth = (n) => `${Math.round(clamp100(Number(n)) * 1000) / 1000}%`;
