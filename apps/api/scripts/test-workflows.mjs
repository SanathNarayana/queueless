// Run against the local API after `npm run build`; only uniquely named test queues are changed.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const apiRoot = process.env.QUEUELESS_TEST_API_ROOT ?? resolve(fileURLToPath(new URL('..', import.meta.url)));
const require = createRequire(resolve(apiRoot, 'package.json'));
const { parse } = require('dotenv');
const env = parse(readFileSync(resolve(apiRoot, '.env')));
assert.ok(env.DATABASE_URL && env.STAFF_API_KEY, 'Local API environment must be configured');
const database = new URL(env.DATABASE_URL);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(database.hostname), 'Tests require a local database');
const base = process.env.QUEUELESS_TEST_API_URL ?? 'http://localhost:4000';
const target = new URL(base);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(target.hostname), 'Tests require a local API');
const { PrismaClient } = await import(resolve(apiRoot, 'dist/generated/prisma/client.js'));
const { PrismaPg } = require('@prisma/adapter-pg');
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });
let guestCookie = '';
const sessionIds = new Set();
const staffHeaders = { 'x-staff-key': env.STAFF_API_KEY };
const token = randomUUID();
const queueIds = [];
let assertions = 0;
let originalFingerprint;
function check(actual, expected, label) { assert.deepEqual(actual, expected, label); assertions++; }
function ok(value, label) { assert.ok(value, label); assertions++; }
async function request(path, { method = 'GET', staff = false, headers, status = 200 } = {}) {
  const response = await fetch(base + path, { method, headers: {
    Origin: 'http://localhost:3000', 'x-queueless-csrf': '1',
    ...(guestCookie ? { Cookie: guestCookie } : {}),
    ...(headers ?? (staff ? staffHeaders : {})),
  } });
  const issued = response.headers.getSetCookie().find(value => value.startsWith('queueless_guest='));
  if (issued) {
    guestCookie = issued.split(';')[0];
    const { createHash } = await import('node:crypto');
    const tokenHash = createHash('sha256').update(guestCookie.split('=')[1]).digest('hex');
    const session = await db.guestSession.findUnique({ where: { tokenHash }, select: { id: true } });
    if (session) sessionIds.add(session.id);
  }
  check(response.status, status, `${method} ${path}`);
  return response.status === 204 ? null : response.json();
}
async function fingerprint() {
  const [queues, tickets] = await Promise.all([
    db.queue.findMany({ where: { id: { notIn: queueIds } }, orderBy: { id: 'asc' } }),
    db.ticket.findMany({ where: { queueId: { notIn: queueIds } }, orderBy: { id: 'asc' } }),
  ]);
  return createHash('sha256').update(JSON.stringify({ queues, tickets })).digest('hex');
}
async function fixture(suffix, status = 'OPEN') {
  const queue = await db.queue.create({ data: { slug: `step19-${token}-${suffix}`, name: `Step 19 test ${suffix}`, status } });
  queueIds.push(queue.id);
  return { ...queue, path: '/queues/' + queue.slug };
}
async function join(q) { return request(q.path + '/join', { method: 'POST', status: 201 }); }
async function staff(q) { return request(q.path + '/staff', { staff: true }); }
async function ticket(q, t) { return request(q.path + '/tickets/' + t.ticketId); }
async function call(q, status = 201) { return request(q.path + '/call-next', { method: 'POST', staff: true, status }); }
async function serve(q, t, status = 201) { return request(q.path + '/tickets/' + t.ticketId + '/serve', { method: 'POST', staff: true, status }); }
async function cancel(q, t, status = 201) { return request(q.path + '/tickets/' + t.ticketId + '/cancel', { method: 'POST', status }); }

try {
  originalFingerprint = await fingerprint();
  const q = await fixture('workflow');
  const other = await fixture('other');
  const closed = await fixture('closed', 'CLOSED');
  const list = await request('/queues');
  ok(list.some(item => item.id === q.slug && item.waitingCount === 0), 'New queue listed empty');
  await request(closed.path + '/join', { method: 'POST', status: 409 });
  check((await staff(q)).waitingTickets, [], 'Empty staff queue');
  await call(q, 404);
  console.log('PASS queue listing, closed queue, empty staff queue');

  const first = await join(q), second = await join(q), third = await join(q);
  check([first.ticketNumber, second.ticketNumber, third.ticketNumber], [1, 2, 3], 'Permanent sequential numbers');
  check([third.position, third.peopleAhead], [3, 2], 'Initial customer position');
  check((await ticket(q, second)).ticketNumber, 2, 'Ticket number survives retrieval');
  check((await staff(q)).waitingTickets.map(t => t.ticketId), [first.ticketId, second.ticketId, third.ticketId], 'Staff FIFO order');
  await serve(q, second, 409);
  await cancel(q, first);
  check([(await ticket(q, second)).position, (await ticket(q, second)).peopleAhead], [1, 0], 'Earlier cancellation advances position');
  check((await staff(q)).waitingCount, 2, 'Waiting count after cancellation');
  check((await request('/queues')).find(item => item.id === q.slug).waitingCount, 2, 'Public waiting count after cancellation');
  await cancel(q, first, 409);
  await serve(q, first, 409);
  console.log('PASS join, permanent numbers, FIFO order, positions, cancellation and counts');

  const called = await call(q);
  check(called.ticketId, second.ticketId, 'Oldest remaining ticket called');
  check([(await ticket(q, second)).status, (await ticket(q, second)).position, (await ticket(q, second)).peopleAhead], ['called', null, null], 'Called customer status');
  check([(await ticket(q, third)).position, (await ticket(q, third)).peopleAhead], [1, 0], 'Calling earlier ticket advances waiting position');
  check((await staff(q)).calledTicket.ticketId, second.ticketId, 'Called staff ticket');
  check((await staff(q)).waitingCount, 1, 'Called ticket excluded from waiting count');
  await call(q, 409);
  await cancel(q, second, 409);
  await serve(q, second);
  check((await ticket(q, second)).status, 'served', 'Served state persisted');
  await serve(q, second, 409);
  await cancel(q, second, 409);
  check((await staff(q)).calledTicket, null, 'Served ticket removed from called view');
  check((await call(q)).ticketId, third.ticketId, 'Next customer can be called');
  await serve(q, third);
  await call(q, 404);
  const fourth = await join(q);
  check(fourth.ticketNumber, 4, 'Ticket numbers never reset after emptying queue');
  console.log('PASS call, serve, next call, invalid states, repeated requests and empty queue');

  for (const [path, method] of [[q.path + '/staff', 'GET'], [q.path + '/call-next', 'POST'], [q.path + '/tickets/' + fourth.ticketId + '/serve', 'POST']]) {
    await request(path, { method, status: 401 });
    await request(path, { method, headers: { 'x-staff-key': 'invalid-development-test-key' }, status: 401 });
    await request(path, { method, headers: { 'x-staff-key': 'z'.repeat(env.STAFF_API_KEY.length) }, status: 401 });
  }
  await request(q.path + '/tickets/not-a-uuid', { status: 400 });
  await request(q.path + '/tickets/not-a-uuid/cancel', { method: 'POST', status: 400 });
  await request(q.path + '/tickets/not-a-uuid/serve', { method: 'POST', staff: true, status: 400 });
  await request(other.path + '/tickets/' + fourth.ticketId, { status: 404 });
  await cancel(other, fourth, 404);
  await serve(other, fourth, 409);
  const unknown = { ticketId: randomUUID() };
  await request(q.path + '/tickets/' + unknown.ticketId, { status: 404 });
  await cancel(q, unknown, 404);
  await serve(q, unknown, 409);
  await request('/queues/step19-missing-' + token + '/staff', { staff: true, status: 404 });
  await request('/queues/step19-missing-' + token + '/join', { method: 'POST', status: 404 });
  console.log('PASS missing/incorrect staff keys, malformed UUIDs, unknown and cross-queue tickets');

  const cors = await fetch(base + q.path + '/call-next', { method: 'OPTIONS', headers: { Origin: 'http://localhost:3000', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-staff-key' } });
  check(cors.status, 204, 'Preflight status');
  check(cors.headers.get('access-control-allow-origin'), 'http://localhost:3000', 'Allowed frontend origin');
  ok(cors.headers.get('access-control-allow-headers').includes('x-staff-key'), 'Staff header allowed');
  const denied = await fetch(base + '/queues', { headers: { Origin: 'https://unrelated.invalid' } });
  ok(denied.headers.get('access-control-allow-origin') !== 'https://unrelated.invalid', 'Unrelated browser origin not granted');
  console.log('PASS CORS staff preflight and origin restriction');

  const concurrent = await fixture('concurrent');
  const joined = await Promise.all(Array.from({ length: 12 }, () => join(concurrent)));
  check(joined.map(t => t.ticketNumber).sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i + 1), 'Concurrent joins produce unique sequential numbers');
  check((await staff(concurrent)).waitingCount, 12, 'Concurrent join count');
  const oldest = (await staff(concurrent)).waitingTickets[0];
  const calls = await Promise.all(Array.from({ length: 8 }, () => fetch(base + concurrent.path + '/call-next', { method: 'POST', headers: staffHeaders })));
  check(calls.filter(r => r.status === 201).length, 1, 'Only one concurrent call succeeds');
  ok(calls.every(r => [201, 409].includes(r.status)), 'Concurrent calls return success/conflict only');
  check(await db.ticket.count({ where: { queueId: concurrent.id, status: 'CALLED' } }), 1, 'Exactly one called ticket in database');
  check((await staff(concurrent)).calledTicket.ticketId, oldest.ticketId, 'Concurrent call picks oldest');
  const serves = await Promise.all(Array.from({ length: 6 }, () => fetch(base + concurrent.path + '/tickets/' + oldest.ticketId + '/serve', { method: 'POST', headers: staffHeaders })));
  check(serves.filter(r => r.status === 201).length, 1, 'Only one concurrent serve succeeds');
  ok(serves.every(r => [201, 409].includes(r.status)), 'Concurrent serve returns success/conflict only');
  console.log('PASS concurrent joins, calls and repeated serves');

  const race = await fixture('cancel-call-race');
  const raceFirst = await join(race); await join(race);
  const raceResults = await Promise.all([
    fetch(base + race.path + '/call-next', { method: 'POST', headers: staffHeaders }),
    fetch(base + race.path + '/tickets/' + raceFirst.ticketId + '/cancel', { method: 'POST', headers: { Cookie: guestCookie, Origin: 'http://localhost:3000', 'x-queueless-csrf': '1' } }),
  ]);
  ok(raceResults.every(r => [201, 409].includes(r.status)), 'Call/cancel race has controlled results');
  if (raceResults[0].status === 409) await call(race);
  const raceView = await staff(race);
  ok(raceView.calledTicket !== null, 'Call/cancel race leaves a callable customer');
  check(await db.ticket.count({ where: { queueId: race.id, status: 'CALLED' } }), 1, 'Call/cancel race preserves single called ticket');
  console.log('PASS simultaneous cancellation and call');

  // A ticket's status and position must come from the same database snapshot.
  for (let iteration = 0; iteration < 6; iteration++) {
    const positionRace = await fixture('position-race-' + iteration);
    const customer = await join(positionRace);
    const reads = Array.from({ length: 35 }, () => request(positionRace.path + '/tickets/' + customer.ticketId));
    const cancellation = cancel(positionRace, customer);
    const snapshots = await Promise.all(reads);
    await cancellation;
    for (const snapshot of snapshots) {
      if (snapshot.status === 'waiting') {
        ok(snapshot.position >= 1 && snapshot.peopleAhead === snapshot.position - 1, 'Waiting position remains positive during cancellation');
      } else {
        check([snapshot.status, snapshot.position, snapshot.peopleAhead], ['cancelled', null, null], 'Cancelled ticket snapshot is consistent');
      }
    }
  }
  console.log('PASS 210 concurrent ticket reads during cancellations');

  // Exercise configuration failure without changing any environment file or running server.
  const { StaffGuard } = await import(resolve(apiRoot, 'dist/Queues/staff.guard.js'));
  const saved = process.env.STAFF_API_KEY;
  try {
    delete process.env.STAFF_API_KEY;
    assert.throws(() => new StaffGuard().canActivate({}), error => error.getStatus() === 503); assertions++;
  } finally {
    if (saved === undefined) delete process.env.STAFF_API_KEY; else process.env.STAFF_API_KEY = saved;
  }
  console.log('PASS unconfigured staff guard fails closed');
} catch (error) {
  let message = error instanceof Error ? error.message : 'Unknown workflow test failure';
  for (const value of [env.STAFF_API_KEY, env.DATABASE_URL, database.password]) if (value) message = message.replaceAll(value, '[redacted]');
  console.error('FAIL', message);
  process.exitCode = 1;
} finally {
  try {
    await db.$transaction(async tx => {
      await tx.ticket.deleteMany({ where: { queueId: { in: queueIds } } });
      await tx.queue.deleteMany({ where: { id: { in: queueIds }, slug: { startsWith: `step19-${token}-` } } });
      await tx.guestSession.deleteMany({ where: { id: { in: [...sessionIds] } } });
    });
    check(await db.queue.count({ where: { slug: { startsWith: `step19-${token}-` } } }), 0, 'Test queues removed');
    if (originalFingerprint) check(await fingerprint(), originalFingerprint, 'Pre-existing queue and ticket records unchanged');
    console.log(`CLEANUP verified; ${assertions} assertions; pre-existing records unchanged`);
  } finally { await db.$disconnect(); }
}
