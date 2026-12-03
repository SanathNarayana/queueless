import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { hashPassword } from '../dist/staff/staff-password.js';
export const trusted = {
  Origin: process.env.QUEUELESS_TEST_ORIGIN ?? 'http://localhost:3000',
  'x-queueless-csrf': '1',
};
export async function staffFixture(db, base, role = 'ADMIN') {
  const email = `step23-${randomUUID()}@example.test`;
  const password = randomBytes(32).toString('base64url');
  const account = await db.staffAccount.create({
    data: {
      email,
      name: 'Isolated test staff',
      passwordHash: await hashPassword(password),
      role,
    },
  });
  const response = await fetch(base + '/staff/login', {
    method: 'POST',
    headers: { ...trusted, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (response.status !== 201) {
    await db.staffAccount.delete({ where: { id: account.id } });
    throw new Error('Test staff login failed');
  }
  const cookie = response.headers
    .getSetCookie()
    .find((v) => v.startsWith('queueless_staff='))
    .split(';')[0];
  assert.ok(cookie);
  return {
    account,
    cookie,
    password,
    headers: { ...trusted, Cookie: cookie },
    async cleanup() {
      await db.staffAccount.delete({ where: { id: account.id } });
      await db.staffLoginBucket.deleteMany({
        where: {
          key: createHash('sha256')
            .update('email:' + email)
            .digest('hex'),
        },
      });
    },
  };
}
