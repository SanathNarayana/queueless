import { createHash } from 'node:crypto';
import type { Request } from 'express';

export const STAFF_SESSION_MS = 8 * 60 * 60 * 1000;
export const staffCookieName = () =>
  process.env.NODE_ENV === 'production'
    ? '__Host-queueless_staff'
    : 'queueless_staff';
export const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex');
export const cookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax' as const,
  path: '/',
});
export function readStaffToken(request: Request) {
  const prefix = staffCookieName() + '=';
  const values = (request.headers.cookie ?? '')
    .split(';')
    .map((v) => v.trim())
    .filter((v) => v.startsWith(prefix));
  if (values.length !== 1) return null;
  const token = values[0].slice(prefix.length);
  return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
}
