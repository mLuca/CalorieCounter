/** Clocks are corrected by a few seconds now and then, which must not lock anything */
const CLOCK_TOLERANCE_MS = 60_000;

/**
 * Whether a profile has to be locked, given its last use. An unknown time counts as too long
 * ago, and so does one in the future: then the clock was changed, and nobody knows how much
 * time has really passed.
 */
export function isIdleTooLong(
  lastActivityAt: number | null,
  minutes: number,
  now = Date.now(),
): boolean {
  if (lastActivityAt === null || !Number.isFinite(lastActivityAt)) return true;
  if (lastActivityAt > now + CLOCK_TOLERANCE_MS) return true;
  return now - lastActivityAt >= minutes * 60_000;
}
