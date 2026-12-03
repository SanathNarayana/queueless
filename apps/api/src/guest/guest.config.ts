export const GUEST_SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export function guestCookieName() {
  return process.env.NODE_ENV === 'production' ? '__Host-queueless_guest' : 'queueless_guest';
}

export function frontendOrigin() {
  const configured = process.env.FRONTEND_ORIGIN;
  if (process.env.NODE_ENV === 'production' && !configured) {
    throw new Error('FRONTEND_ORIGIN must be explicitly configured in production');
  }
  const url = new URL(configured ?? 'http://localhost:3000');
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      !['http:', 'https:'].includes(url.protocol) ||
      (process.env.NODE_ENV === 'production' && url.protocol !== 'https:')) {
    throw new Error('FRONTEND_ORIGIN must be a trusted origin (HTTPS in production)');
  }
  return url.origin;
}
