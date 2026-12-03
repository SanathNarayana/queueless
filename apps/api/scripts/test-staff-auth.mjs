// Real HTTP/database regression suite. Only uniquely named fixtures are removed.
import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PrismaClient } from '../dist/generated/prisma/client.js';
import { hashPassword, verifyPassword } from '../dist/staff/staff-password.js';
import { staffFixture, trusted } from './staff-test-fixture.mjs';
const require = createRequire(import.meta.url);
const env = {
  ...require('dotenv').parse(readFileSync(new URL('../.env', import.meta.url))),
  ...process.env,
};
const { PrismaPg } = require('@prisma/adapter-pg');
const database = new URL(env.DATABASE_URL);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(database.hostname));
const base = env.QUEUELESS_TEST_API_URL ?? 'http://localhost:4000';
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname));
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
});
const tag = randomUUID(),
  accountIds = [],
  queueIds = [],
  emailKeys = [],
  secrets = [];
let admin,
  staff,
  assertions = 0,
  before;
const check = (actual, expected, message) => {
  assert.deepEqual(actual, expected, message);
  assertions++;
};
const ok = (value, message) => {
  assert.ok(value, message);
  assertions++;
};
async function request(
  path,
  {
    method = 'GET',
    cookie,
    headers = {},
    body,
    status = 200,
    csrf = true,
  } = {},
) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(csrf ? trusted : {}),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  check(response.status, status, `${method} ${path}`);
  check(
    response.headers.get('cache-control'),
    'no-store',
    'Private auth responses are not cached',
  );
  const data = await response.json();
  const issued = response.headers
    .getSetCookie()
    .find((v) => v.startsWith('queueless_staff='));
  if (issued) secrets.push(issued.split(';')[0].split('=')[1]);
  return { data, response, issued, cookie: issued?.split(';')[0] };
}
async function fingerprint() {
  return createHash('sha256')
    .update(
      JSON.stringify(
        await Promise.all([
          db.queue.findMany({
            where: { id: { notIn: queueIds } },
            orderBy: { id: 'asc' },
          }),
          db.ticket.findMany({
            where: { queueId: { notIn: queueIds } },
            orderBy: { id: 'asc' },
          }),
          db.guestSession.findMany({ orderBy: { id: 'asc' } }),
          db.staffAccount.findMany({
            where: { id: { notIn: accountIds } },
            orderBy: { id: 'asc' },
          }),
          db.staffSession.findMany({
            where: { accountId: { notIn: accountIds } },
            orderBy: { id: 'asc' },
          }),
          db.staffQueueAssignment.findMany({
            where: { accountId: { notIn: accountIds } },
            orderBy: [{ accountId: 'asc' }, { queueId: 'asc' }],
          }),
        ]),
      ),
    )
    .digest('hex');
}
try {
  before = await fingerprint();
  admin = await staffFixture(db, base);
  accountIds.push(admin.account.id);
  secrets.push(admin.password, admin.cookie.split('=')[1]);
  const password = randomBytes(32).toString('base64url');
  secrets.push(password);
  const email = `step23-${tag}@example.test`;
  emailKeys.push(email);
  const q = await db.queue.create({
    data: { slug: `step23-${tag}`, name: 'Step 23 assigned' },
  });
  queueIds.push(q.id);
  const other = await db.queue.create({
    data: { slug: `step23-${tag}-other`, name: 'Step 23 unassigned' },
  });
  queueIds.push(other.id);
  const created = await request('/staff/accounts', {
    method: 'POST',
    cookie: admin.cookie,
    body: { email, name: 'Test staff', password },
    status: 201,
  });
  accountIds.push(created.data.id);
  check(created.data.role, 'STAFF', 'New staff defaults to least privilege');
  const record = await db.staffAccount.findUnique({
    where: { id: created.data.id },
  });
  ok(record.passwordHash.startsWith('$argon2id$'), 'Argon2id persisted');
  ok(await verifyPassword(record.passwordHash, password), 'Password verifies');
  ok(
    record.passwordHash !== password &&
      !JSON.stringify(created.data).includes('password'),
    'No password/hash in response',
  );
  check(
    (
      await fetch(base + '/staff/register', {
        method: 'POST',
        headers: trusted,
      })
    ).status,
    404,
    'No public registration endpoint',
  );
  await request('/staff/accounts', {
    method: 'POST',
    cookie: admin.cookie,
    body: { email, name: 'duplicate', password },
    status: 409,
  });
  await request('/staff/accounts', {
    method: 'POST',
    cookie: admin.cookie,
    body: { email: 'bad', name: 'x', password },
    status: 400,
  });
  await request('/staff/accounts', {
    method: 'POST',
    cookie: admin.cookie,
    body: { email: `weak-${tag}@example.test`, name: 'x', password: 'short' },
    status: 400,
  });
  await request('/staff/accounts', {
    method: 'POST',
    cookie: admin.cookie,
    body: { email, name: 'x', password, active: true },
    status: 400,
  });
  const login = await request('/staff/login', {
    method: 'POST',
    body: { email: email.toUpperCase(), password },
    status: 201,
  });
  staff = { cookie: login.cookie, id: record.id };
  ok(
    /HttpOnly/i.test(login.issued) &&
      /SameSite=Lax/i.test(login.issued) &&
      /Path=\//i.test(login.issued) &&
      /Max-Age=28800/i.test(login.issued),
    '8h host-only HTTP-only cookie',
  );
  ok(!/Domain=|; Secure/i.test(login.issued), 'Local cookie attributes');
  const raw = login.cookie.split('=')[1];
  const session = await db.staffSession.findUnique({
    where: { tokenHash: createHash('sha256').update(raw).digest('hex') },
  });
  ok(
    session && session.tokenHash !== raw,
    'Only hashed session token in database',
  );
  check(
    (await request('/staff/me', { cookie: staff.cookie })).data.id,
    record.id,
    'Session restored',
  );
  check(
    (await request('/staff/queues', { cookie: staff.cookie })).data,
    [],
    'No assignment means no staff queues',
  );
  const adminQueues = (await request('/staff/queues', { cookie: admin.cookie }))
    .data;
  ok(
    adminQueues.some((x) => x.id === q.slug) &&
      adminQueues.some((x) => x.id === other.slug),
    'Admin can access all queues',
  );
  for (const path of [
    '/staff/me',
    '/staff/accounts',
    '/staff/queues',
    `/queues/${q.slug}/staff`,
  ]) {
    await request(path, { status: 401 });
    await request(path, {
      headers: { 'x-staff-key': 'unused-legacy-test-key' },
      status: 401,
    });
    await request(path, {
      cookie: 'queueless_staff=' + 'A'.repeat(43),
      status: 401,
    });
    await request(path, {
      cookie: staff.cookie + '; ' + staff.cookie,
      status: 401,
    });
  }
  for (const [path, body] of [
    ['/staff/accounts', { email, name: 'x', password }],
    [`/staff/accounts/${record.id}`, { active: false }],
    [`/staff/accounts/${record.id}/queues`, { queues: [q.slug] }],
  ])
    await request(path, {
      method: 'POST',
      cookie: staff.cookie,
      body,
      status: 403,
    });
  await request('/staff/accounts', { cookie: staff.cookie, status: 403 });
  await request(`/queues/${q.slug}/staff`, {
    cookie: staff.cookie,
    status: 403,
  });
  for (const headers of [
    {},
    { Origin: trusted.Origin },
    { 'x-queueless-csrf': '1' },
    { ...trusted, Origin: 'null' },
    { ...trusted, Origin: 'https://evil.invalid' },
  ]) {
    await request('/staff/login', {
      method: 'POST',
      headers,
      body: { email, password },
      csrf: false,
      status: 403,
    });
    await request('/staff/logout', {
      method: 'POST',
      cookie: staff.cookie,
      headers,
      csrf: false,
      status: 403,
    });
    await request(`/staff/accounts/${record.id}/queues`, {
      method: 'POST',
      cookie: admin.cookie,
      headers,
      body: { queues: [q.slug] },
      csrf: false,
      status: 403,
    });
  }
  await request(`/staff/accounts/${record.id}/queues`, {
    method: 'POST',
    cookie: admin.cookie,
    body: { queues: [q.slug] },
    status: 201,
  });
  check(
    (await request('/staff/queues', { cookie: staff.cookie })).data.map(
      (q) => q.id,
    ),
    [q.slug],
    'Only assigned queue returned',
  );
  await request(`/queues/${q.slug}/staff`, { cookie: staff.cookie });
  const ticket = await db.ticket.create({ data: { queueId: q.id, number: 1 } });
  const foreign = await db.ticket.create({
    data: { queueId: other.id, number: 1 },
  });
  for (const [path, method] of [
    [`/queues/${other.slug}/staff`, 'GET'],
    [`/queues/${other.slug}/call-next`, 'POST'],
    [`/queues/${other.slug}/tickets/${foreign.id}/serve`, 'POST'],
  ])
    await request(path, { method, cookie: staff.cookie, status: 403 });
  check(
    (await db.ticket.findUnique({ where: { id: foreign.id } })).status,
    'WAITING',
    'Forbidden operations preserve tickets',
  );
  await request(`/queues/${q.slug}/call-next`, {
    method: 'POST',
    cookie: staff.cookie,
    csrf: false,
    status: 403,
  });
  await request(`/queues/${q.slug}/call-next`, {
    method: 'POST',
    cookie: staff.cookie,
    status: 201,
  });
  await request(`/queues/${q.slug}/tickets/${ticket.id}/serve`, {
    method: 'POST',
    cookie: staff.cookie,
    status: 201,
  });
  const concurrentTickets = await Promise.all(
    [2, 3].map((number) =>
      db.ticket.create({ data: { queueId: q.id, number } }),
    ),
  );
  const concurrentCalls = await Promise.all(
    Array.from({ length: 6 }, () =>
      fetch(base + `/queues/${q.slug}/call-next`, {
        method: 'POST',
        headers: { ...trusted, Cookie: staff.cookie },
      }),
    ),
  );
  check(
    concurrentCalls.filter((r) => r.status === 201).length,
    1,
    'Assigned STAFF concurrent calls permit exactly one winner',
  );
  ok(
    concurrentCalls.every((r) => [201, 409].includes(r.status)),
    'Staff concurrency has controlled conflicts',
  );
  check(
    await db.ticket.count({ where: { queueId: q.id, status: 'CALLED' } }),
    1,
    'Only one called ticket',
  );
  const called = await db.ticket.findFirst({
    where: { queueId: q.id, status: 'CALLED' },
  });
  const concurrentServes = await Promise.all(
    Array.from({ length: 6 }, () =>
      fetch(base + `/queues/${q.slug}/tickets/${called.id}/serve`, {
        method: 'POST',
        headers: { ...trusted, Cookie: staff.cookie },
      }),
    ),
  );
  check(
    concurrentServes.filter((r) => r.status === 201).length,
    1,
    'Assigned STAFF concurrent serves permit exactly one winner',
  );
  ok(
    concurrentServes.every((r) => [201, 409].includes(r.status)),
    'Repeated STAFF serves have controlled conflicts',
  );
  check(
    concurrentTickets.length,
    2,
    'Isolated staff concurrency fixtures created',
  );
  await request(`/staff/accounts/${record.id}/queues`, {
    method: 'POST',
    cookie: admin.cookie,
    body: { queues: [] },
    status: 201,
  });
  await request(`/queues/${q.slug}/staff`, {
    cookie: staff.cookie,
    status: 403,
  });
  await request(`/staff/accounts/${record.id}/queues`, {
    method: 'POST',
    cookie: admin.cookie,
    body: { queues: ['missing-' + tag] },
    status: 400,
  });
  const bad = await request('/staff/login', {
    method: 'POST',
    body: { email, password: 'wrong' },
    status: 401,
  });
  const unknownEmail = `missing-${tag}@example.test`;
  emailKeys.push(unknownEmail);
  const missing = await request('/staff/login', {
    method: 'POST',
    body: { email: unknownEmail, password: 'wrong' },
    status: 401,
  });
  check(
    bad.data.message,
    missing.data.message,
    'Unknown user and bad password return same message',
  );
  await db.staffSession.update({
    where: { id: session.id },
    data: { expiresAt: new Date(0) },
  });
  await request('/staff/me', { cookie: staff.cookie, status: 401 });
  const renewed = await request('/staff/login', {
    method: 'POST',
    cookie: staff.cookie,
    body: { email, password },
    status: 201,
  });
  ok(renewed.cookie !== staff.cookie, 'Login rotates session');
  await request('/staff/me', { cookie: staff.cookie, status: 401 });
  staff.cookie = renewed.cookie;
  const expiry = (
    await db.staffSession.findFirst({ where: { accountId: record.id } })
  ).expiresAt;
  await request('/staff/me', { cookie: staff.cookie });
  check(
    (await db.staffSession.findFirst({ where: { accountId: record.id } }))
      .expiresAt,
    expiry,
    'Session checks do not extend absolute expiry',
  );
  const logout = await request('/staff/logout', {
    method: 'POST',
    cookie: staff.cookie,
    status: 201,
  });
  ok(
    /Expires=Thu, 01 Jan 1970/i.test(
      logout.response.headers.getSetCookie().join(';'),
    ),
    'Logout clears cookie',
  );
  await request('/staff/me', { cookie: staff.cookie, status: 401 });
  const one = await request('/staff/login', {
    method: 'POST',
    body: { email, password },
    status: 201,
  });
  const two = await request('/staff/login', {
    method: 'POST',
    body: { email, password },
    status: 201,
  });
  await request(`/staff/accounts/${record.id}`, {
    method: 'POST',
    cookie: admin.cookie,
    body: { active: false },
    status: 201,
  });
  check(
    await db.staffSession.count({ where: { accountId: record.id } }),
    0,
    'Deactivation revokes all sessions',
  );
  for (const cookie of [one.cookie, two.cookie])
    await request('/staff/me', { cookie, status: 401 });
  await request('/staff/login', {
    method: 'POST',
    body: { email, password },
    status: 401,
  });
  await request(`/staff/accounts/${record.id}`, {
    method: 'POST',
    cookie: admin.cookie,
    body: { active: true },
    status: 201,
  });
  await request('/staff/me', { cookie: one.cookie, status: 401 });
  const reactivated = await request('/staff/login', {
    method: 'POST',
    body: { email, password },
    status: 201,
  });
  await request(`/staff/accounts/${record.id}`, { method: 'POST', cookie: admin.cookie, body: { role: 'ADMIN' }, status: 201 });
  await request('/staff/me', { cookie: reactivated.cookie, status: 401 });
  const promoted = await request('/staff/login', { method: 'POST', body: { email, password }, status: 201 });
  check(promoted.data.role, 'ADMIN', 'Updated role restored from the database');
  await request('/staff/accounts', { cookie: promoted.cookie });
  await request(`/queues/${other.slug}/staff`, { cookie: promoted.cookie });
  await request(`/staff/accounts/${record.id}`, {
    method: 'POST',
    cookie: admin.cookie,
    body: { password: randomBytes(32).toString('base64url') },
    status: 201,
  });
  await request('/staff/me', { cookie: promoted.cookie, status: 401 });
  await request('/staff/login', {
    method: 'POST',
    body: { email, password },
    status: 401,
  });
  await request(`/staff/accounts/${admin.account.id}`, {
    method: 'POST',
    cookie: admin.cookie,
    body: { active: false },
    status: 409,
  });
  await request(`/staff/accounts/${admin.account.id}`, {
    method: 'POST',
    cookie: admin.cookie,
    body: { role: 'STAFF' },
    status: 409,
  });
  const users = (await request('/staff/accounts', { cookie: admin.cookie }))
    .data;
  ok(
    !JSON.stringify(users).includes('passwordHash') &&
      !JSON.stringify(users).includes('tokenHash'),
    'Admin list never returns credentials',
  );
  // Distinct fixture identity: ten concurrent attempts consume a single atomic DB budget.
  const rateEmail = `limit-${tag}@example.test`;
  emailKeys.push(rateEmail);
  const attempts = await Promise.all(
    Array.from({ length: 12 }, () =>
      fetch(base + '/staff/login', {
        method: 'POST',
        headers: { ...trusted, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: rateEmail, password: 'incorrect' }),
      }),
    ),
  );
  check(
    attempts.filter((r) => r.status === 401).length,
    10,
    'Exactly ten account attempts allowed',
  );
  check(
    attempts.filter((r) => r.status === 429).length,
    2,
    'Concurrent excess attempts throttled',
  );
  const spoofed = await request('/staff/login', {
    method: 'POST',
    headers: { 'X-Forwarded-For': '203.0.113.1' },
    body: { email: rateEmail, password: 'incorrect' },
    status: 429,
  });
  ok(!spoofed.issued, 'Rate limit creates no session');
  console.log(
    'PASS login, Argon2id, cookie persistence/rotation/expiry, logout, deactivation, password revocation, RBAC, queue scope, CSRF, legacy-key rejection and atomic throttling',
  );
} catch (error) {
  let message =
    error instanceof Error ? error.message : 'Staff security suite failed';
  for (const value of [...secrets, env.DATABASE_URL, database.password])
    if (value) message = message.replaceAll(value, '[redacted]');
  console.error('FAIL', message);
  process.exitCode = 1;
} finally {
  try {
    await db.ticket.deleteMany({ where: { queueId: { in: queueIds } } });
    await db.queue.deleteMany({
      where: { id: { in: queueIds }, slug: { startsWith: `step23-${tag}` } },
    });
    await db.staffAccount.deleteMany({ where: { id: { in: accountIds } } });
    await db.staffLoginBucket.deleteMany({
      where: {
        key: {
          in: emailKeys.map((email) =>
            createHash('sha256')
              .update('email:' + email)
              .digest('hex'),
          ),
        },
      },
    });
    if (admin)
      await db.staffLoginBucket.deleteMany({
        where: {
          key: createHash('sha256')
            .update('email:' + admin.account.email)
            .digest('hex'),
        },
      });
    if (before) check(await fingerprint(), before, 'Existing data preserved');
    console.log(
      `CLEANUP verified; ${assertions} staff security assertions; existing records unchanged`,
    );
  } finally {
    await db.$disconnect();
  }
}
