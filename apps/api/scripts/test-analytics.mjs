// HTTP/PostgreSQL analytics regression. Fixtures are uniquely named and removed in finally.
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { PrismaClient } from '../dist/generated/prisma/client.js';
import { staffFixture } from './staff-test-fixture.mjs';
const require = createRequire(import.meta.url);
const env = {
  ...require('dotenv').parse(readFileSync(new URL('../.env', import.meta.url))),
  ...process.env,
};
assert.ok(
  ['localhost', '127.0.0.1', '[::1]'].includes(
    new URL(env.DATABASE_URL).hostname,
  ),
);
const base = env.QUEUELESS_TEST_API_URL ?? 'http://localhost:4000';
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname));
const { PrismaPg } = require('@prisma/adapter-pg');
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
});
const queues = [],
  accounts = [];
let assertions = 0,
  before;
function check(a, b, label) {
  assert.deepEqual(a, b, label);
  assertions++;
}
function ok(value, label) {
  assert.ok(value, label);
  assertions++;
}
async function fingerprint() {
  return createHash('sha256')
    .update(
      JSON.stringify(
        await Promise.all([
          db.queue.findMany({
            where: { id: { notIn: queues.map((q) => q.id) } },
            orderBy: { id: 'asc' },
          }),
          db.ticket.findMany({
            where: { queueId: { notIn: queues.map((q) => q.id) } },
            orderBy: { id: 'asc' },
          }),
          db.guestSession.findMany({ orderBy: { id: 'asc' } }),
          db.staffAccount.findMany({
            where: { id: { notIn: accounts.map((a) => a.account.id) } },
            orderBy: { id: 'asc' },
          }),
          db.staffSession.findMany({
            where: { accountId: { notIn: accounts.map((a) => a.account.id) } },
            orderBy: { id: 'asc' },
          }),
          db.staffQueueAssignment.findMany({
            where: { accountId: { notIn: accounts.map((a) => a.account.id) } },
            orderBy: [{ accountId: 'asc' }, { queueId: 'asc' }],
          }),
        ]),
      ),
    )
    .digest('hex');
}
async function get(path, cookie, status = 200) {
  const res = await fetch(base + path, {
    headers: cookie ? { Cookie: cookie } : {},
  });
  check(res.status, status, 'Analytics HTTP status');
  check(
    res.headers.get('cache-control'),
    'no-store',
    'Private responses not cached',
  );
  return res.json();
}
async function ticket(q, status, createdAt, calledAt) {
  return db.ticket.create({
    data: {
      queueId: q.id,
      status,
      createdAt: new Date(createdAt),
      ...(calledAt ? { calledAt: new Date(calledAt) } : {}),
    },
  });
}
try {
  before = await fingerprint();
  const admin = await staffFixture(db, base);
  accounts.push(admin);
  const staff = await staffFixture(db, base, 'STAFF');
  accounts.push(staff);
  for (const name of ['activity', 'empty', 'race'])
    queues.push(
      await db.queue.create({
        data: {
          slug: 'analytics-' + name + '-' + randomUUID(),
          name: 'Analytics ' + name,
        },
      }),
    );
  const [q, empty, race] = queues;
  const path = (from = '2026-03-29', to = from, queue = q.slug) =>
    '/staff/analytics?' +
    new URLSearchParams({ from, to, ...(queue ? { queue } : {}) });
  await ticket(q, 'SERVED', '2026-03-28T23:00:00Z', '2026-03-28T23:01:00Z');
  await ticket(q, 'CANCELLED', '2026-03-29T21:59:59.999Z');
  await ticket(q, 'WAITING', '2026-03-28T22:59:59.999Z');
  await ticket(q, 'CALLED', '2026-03-29T22:00:00Z');
  await ticket(q, 'CALLED', '2026-03-29T10:00:00Z', '2026-03-29T10:03:00Z');
  await ticket(q, 'SERVED', '2026-03-29T12:00:00Z');
  const spring = await get(path(), admin.cookie);
  check(
    spring.reportingTimezone,
    'Europe/Berlin',
    'Explicit reporting timezone',
  );
  check(
    spring.filters.startUtc,
    '2026-03-28T23:00:00.000Z',
    'Spring start midnight Berlin',
  );
  check(
    spring.filters.endUtcExclusive,
    '2026-03-29T22:00:00.000Z',
    'Spring next midnight spans 23 hours',
  );
  check(
    spring.summary,
    {
      created: 4,
      served: 2,
      cancelled: 1,
      cohortWaiting: 0,
      cohortCalled: 1,
      waitingNow: 1,
      calledNow: 2,
      averageWaitSeconds: 120,
      measuredCount: 2,
      missingCallTimestampCount: 1,
    },
    'Cohort and live counts, measured waits and legacy coverage',
  );
  check(
    spring.daily,
    [{ date: '2026-03-29', created: 4 }],
    'Inclusive last millisecond; next midnight excluded',
  );
  check(spring.perQueue.length, 1, 'Queue filter');
  const three = await get(path('2026-03-29', '2026-03-31'), admin.cookie);
  check(
    three.daily,
    [
      { date: '2026-03-29', created: 4 },
      { date: '2026-03-30', created: 1 },
      { date: '2026-03-31', created: 0 },
    ],
    'Zero-filled calendar days',
  );
  const noTickets = await get(
    path('2026-03-29', '2026-03-29', empty.slug),
    admin.cookie,
  );
  check(noTickets.summary.created, 0, 'Empty queue count');
  check(
    noTickets.summary.averageWaitSeconds,
    null,
    'No data is null, never a fabricated zero',
  );
  check(noTickets.summary.measuredCount, 0, 'No measured samples');
  check(noTickets.perQueue.length, 1, 'Empty queue retained');
  await ticket(race, 'SERVED', '2026-03-29T13:00:00Z', '2026-03-29T13:10:00Z');
  const all = await get(path('2026-03-29', '2026-03-29', null), admin.cookie);
  check(
    all.summary.averageWaitSeconds,
    280,
    'Global mean is weighted by measured tickets, not by queue means',
  );
  check(all.summary.measuredCount, 3, 'Global measured sample count');
  ok(
    !JSON.stringify(all).includes('tokenHash') &&
      !JSON.stringify(all).includes('passwordHash'),
    'Only aggregate data is returned',
  );
  ok(
    all.perQueue.some((row) => row.queueId === empty.slug && row.created === 0),
    'All-queue breakdown includes empty queues',
  );
  await ticket(q, 'SERVED', '2026-10-24T22:00:00Z', '2026-10-24T22:00:00Z');
  await ticket(q, 'CANCELLED', '2026-10-25T22:59:59.999Z');
  await ticket(q, 'CANCELLED', '2026-10-25T23:00:00Z');
  const fall = await get(path('2026-10-25'), admin.cookie);
  check(
    fall.filters.startUtc,
    '2026-10-24T22:00:00.000Z',
    'Autumn start midnight Berlin',
  );
  check(
    fall.filters.endUtcExclusive,
    '2026-10-25T23:00:00.000Z',
    'Autumn date spans 25 hours',
  );
  check(fall.summary.created, 2, 'Autumn boundary records');
  check(
    fall.summary.averageWaitSeconds,
    0,
    'A genuine recorded zero wait is preserved',
  );
  check(fall.summary.measuredCount, 1, 'Zero duration still measured');
  await get(path(), undefined, 401);
  await get(path(), staff.cookie, 403);
  await get(path(), 'queueless_staff=forged', 401);
  await get(
    path('2026-03-29', '2026-03-29', 'missing-' + randomUUID()),
    admin.cookie,
    404,
  );
  for (const query of [
    'from=2026-02-29&to=2026-03-01',
    'from=2026-01-02&to=2026-01-01',
    'from=2026-01-01&to=2026-04-01',
    'from=bad&to=bad',
    'from=0000-01-01&to=0000-01-01',
    'from=2026-03-29&to=2026-03-29&queue=',
    'from=2026-03-29&to=2026-03-29&queue=x%27OR1%3D1',
    'from=2026-03-29&from=2026-03-30&to=2026-03-30',
    'from=2026-03-29&to=2026-03-29&unknown=1',
  ])
    await get('/staff/analytics?' + query, admin.cookie, 400);
  await get(path('2026-01-01', '2026-03-31'), admin.cookie);
  const first = await ticket(race, 'WAITING', '2026-01-01T10:00:00Z');
  const second = await ticket(race, 'WAITING', '2026-01-01T10:01:00Z');
  const call = () =>
    fetch(base + '/queues/' + race.slug + '/call-next', {
      method: 'POST',
      headers: admin.headers,
    });
  const started = Date.now();
  const responses = await Promise.all([call(), call()]);
  check(
    responses.map((r) => r.status).sort(),
    [201, 409],
    'Concurrent calls allow one transition',
  );
  const called = await db.ticket.findUnique({ where: { id: first.id } });
  check(called.status, 'CALLED', 'FIFO ticket called');
  ok(
    called.calledAt &&
      +called.calledAt >= started &&
      +called.calledAt <= Date.now(),
    'Successful call timestamp recorded',
  );
  check((await call()).status, 409, 'Repeated call rejected');
  check(
    (await db.ticket.findUnique({ where: { id: first.id } })).calledAt,
    called.calledAt,
    'Failed call never overwrites timestamp',
  );
  check(
    (await db.ticket.findUnique({ where: { id: second.id } })).calledAt,
    null,
    'Losing waiting ticket remains unmeasured',
  );
  const serve = () =>
    fetch(base + '/queues/' + race.slug + '/tickets/' + first.id + '/serve', {
      method: 'POST',
      headers: admin.headers,
    });
  check((await serve()).status, 201, 'Serve succeeds');
  check((await serve()).status, 409, 'Repeated serve rejected');
  check(
    (await db.ticket.findUnique({ where: { id: first.id } })).calledAt,
    called.calledAt,
    'Serving preserves original call timestamp',
  );
  check((await call()).status, 201, 'Next call succeeds after serving');
  ok(
    (await db.ticket.findUnique({ where: { id: second.id } })).calledAt,
    'Next ticket gets its own timestamp',
  );
  await db.staffAccount.update({
    where: { id: admin.account.id },
    data: { role: 'STAFF' },
  });
  await get(path(), admin.cookie, 403);
  await db.staffAccount.update({
    where: { id: admin.account.id },
    data: { role: 'ADMIN', active: false },
  });
  await get(path(), admin.cookie, 401);
  await db.staffAccount.update({
    where: { id: admin.account.id },
    data: { active: true },
  });
  await db.staffSession.updateMany({
    where: { accountId: admin.account.id },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  await get(path(), admin.cookie, 401);
  check(await fingerprint(), before, 'Unrelated records preserved');
  console.log(
    `PASS ${assertions} analytics assertions: real aggregation, DST, access control, timestamps and concurrency`,
  );
} catch {
  console.error(
    'FAIL analytics assertions (credential and database details suppressed)',
  );
  process.exitCode = 1;
} finally {
  await db.ticket.deleteMany({
    where: { queueId: { in: queues.map((q) => q.id) } },
  });
  await db.queue.deleteMany({ where: { id: { in: queues.map((q) => q.id) } } });
  for (const account of accounts) await account.cleanup();
  await db.$disconnect();
}
