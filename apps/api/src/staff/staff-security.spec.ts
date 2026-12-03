import {
  hashPassword,
  validatePassword,
  verifyPassword,
} from './staff-password.js';
import {
  cookieOptions,
  digest,
  readStaffToken,
  staffCookieName,
} from './staff.config.js';
import { randomBytes } from 'node:crypto';
import type { Request } from 'express';

describe('Staff credentials', () => {
  it('uses salted Argon2id and rejects invalid passwords', async () => {
    const secret = randomBytes(32).toString('base64url');
    const a = await hashPassword(secret),
      b = await hashPassword(secret);
    expect(a.startsWith('$argon2id$v=19$m=65536,t=3,p=1$')).toBe(true);
    expect(a === b).toBe(false);
    expect(await verifyPassword(a, secret)).toBe(true);
    expect(await verifyPassword(a, 'incorrect')).toBe(false);
    for (const password of [
      '',
      'short',
      42,
      'x'.repeat(1025),
      '💡'.repeat(300),
    ])
      expect(() => validatePassword(password)).toThrow();
  });
  it('fails closed on ambiguous cookies and never stores raw tokens', () => {
    const token = randomBytes(32).toString('base64url');
    const name = staffCookieName();
    const read = (cookie: string) =>
      readStaffToken({ headers: { cookie } } as Request);
    expect(read(`${name}=${token}`) === token).toBe(true);
    expect(digest(token).length).toBe(64);
    for (const cookie of [
      '',
      `${name}=bad`,
      `${name}=${token}; ${name}=${token}`,
    ])
      expect(read(cookie)).toBe(null);
  });
  it('requires Secure host-only cookies in production', () => {
    const original = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      expect(staffCookieName()).toBe('__Host-queueless_staff');
      expect(cookieOptions()).toEqual({
        secure: true,
        httpOnly: true,
        sameSite: 'lax',
        path: '/',
      });
    } finally {
      process.env.NODE_ENV = original;
    }
  });
});
