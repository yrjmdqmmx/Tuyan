// Window focus re-reads a status at most once per cooldown, so switching tabs
// back and forth never turns into a request storm. Callers pass `urgent` while
// an authorization is in flight (or the last read failed or is pending),
// because only a fresh read can settle those states.
export const FOCUS_REFRESH_COOLDOWN_MS = 30_000;

/** @param {{ cooldownMs?: number, now?: () => number }} [options] */
export function focusRefreshGate({ cooldownMs = FOCUS_REFRESH_COOLDOWN_MS, now = Date.now } = {}) {
  let last = -Infinity;
  /** @param {boolean} [urgent] @returns {boolean} whether to read now */
  return (urgent = false) => {
    const time = now();
    if (!urgent && time - last < cooldownMs) return false;
    last = time;
    return true;
  };
}
