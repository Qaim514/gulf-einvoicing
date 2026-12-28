/** Each wait is twice as long as the one before, up to a limit. */
export const waitAfter = (tryNumber: number, baseMs: number, maxMs: number): number =>
  Math.min(baseMs * 2 ** Math.min(tryNumber - 1, 30), maxMs);
