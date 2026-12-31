// A delayed 401 from a previous account must never sign out its successor.
export const sessionExpired = 'tuyan:session-expired';
export function checkSession(status, userId) {
  if (status === 401 && userId && typeof window !== 'undefined')
    window.dispatchEvent(new window.CustomEvent(sessionExpired, {detail:userId}));
}
