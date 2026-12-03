import { staffFixture, trusted as staffTrusted } from './staff-test-fixture.mjs';
// Build the API and start it locally before running this isolated security suite.
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const require = createRequire(resolve(root, 'package.json'));
const env = { ...require('dotenv').parse(readFileSync(resolve(root, '.env'))), ...process.env };
const connection = new URL(env.DATABASE_URL);
assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(connection.hostname), 'Local database required');
const { PrismaClient } = await import(resolve(root, 'dist/generated/prisma/client.js'));
const { PrismaPg } = require('@prisma/adapter-pg');
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: env.DATABASE_URL }) });
const base = process.env.QUEUELESS_TEST_API_URL ?? 'http://localhost:4000';
const trusted = staffTrusted;
let staffTest;
let staffHeaders;
const token = randomUUID();
const ids = [], sessions = new Set(), issuedTokens = [];
let assertions = 0, before;
function ok(value, label) { assert.ok(value, label); assertions++; }
function check(actual, expected, label) { assert.deepEqual(actual, expected, label); assertions++; }
async function fingerprint() {
  const queues = await db.queue.findMany({ where: { id: { notIn: ids } }, orderBy: { id: 'asc' } });
  const tickets = await db.ticket.findMany({ where: { queueId: { notIn: ids } }, orderBy: { id: 'asc' } });
  const guests = await db.guestSession.findMany({ where: { id: { notIn: [...sessions] } }, orderBy: { id: 'asc' } });
  return createHash('sha256').update(JSON.stringify({ queues, tickets, guests })).digest('hex');
}
async function fixture(suffix) {
  const q = await db.queue.create({ data: { slug: `step21-${token}-${suffix}`, name: `Step 21 test ${suffix}` } });
  ids.push(q.id); return { ...q, path: '/queues/' + q.slug };
}
async function request(path, { method = 'GET', headers = {}, body, status = 200 } = {}) {
  const response = await fetch(base + path, { method, headers, body });
  const setCookie = response.headers.getSetCookie().find(value => value.startsWith('queueless_guest='));
  let cookie, session;
  if (setCookie) {
    cookie = setCookie.split(';')[0]; const raw = cookie.split('=')[1]; issuedTokens.push(raw);
    session = await db.guestSession.findUnique({ where: { tokenHash: createHash('sha256').update(raw).digest('hex') } });
    if (session) sessions.add(session.id);
  }
  check(response.status, status, `${method} ${path}`);
  const data = response.status === 204 ? null : await response.json();
  return { response, data, setCookie, cookie, session };
}
const customer = cookie => ({ ...trusted, Cookie: cookie });
async function join(q, cookie, extra = {}) { return request(q.path + '/join', { method: 'POST', headers: cookie ? customer(cookie) : trusted, status: 201, ...extra }); }
try {
  staffTest = await staffFixture(db, base); staffHeaders = staffTest.headers;
  before = await fingerprint();
  const initialSessionCount = await db.guestSession.count();
  const q = await fixture('owners'), other = await fixture('other'), legacyQ = await fixture('legacy');
  for (const headers of [{}, { Origin: trusted.Origin }, { 'x-queueless-csrf': '1' }, { ...trusted, Origin: 'null' }, { ...trusted, Origin: 'https://attacker.invalid' }, { ...trusted, Origin: 'http://localhost:3000.attacker.invalid' }]) {
    const result = await request(q.path + '/join', { method: 'POST', headers, status: 403 });
    ok(!result.setCookie, 'Rejected CSRF request cannot create a session');
    check(result.response.headers.get('cache-control'), 'no-store', 'CSRF errors are not cacheable');
  }
  check(await db.guestSession.count(), initialSessionCount, 'CSRF rejection created no test sessions');
  console.log('PASS missing/custom-header CSRF checks and exact trusted origin');

  const a = await join(q), b = await join(q);
  ok(a.cookie && b.cookie && a.cookie !== b.cookie, 'Two guests receive distinct credentials');
  ok(a.session && b.session && a.session.id !== b.session.id, 'Two database-backed guest sessions');
  ok(/^[A-Za-z0-9_-]{43}$/.test(a.cookie.split('=')[1]), 'Credential has 256-bit base64url shape');
  ok(/; HttpOnly/i.test(a.setCookie) && /; SameSite=Lax/i.test(a.setCookie) && /; Path=\//i.test(a.setCookie), 'HTTP-only host cookie with SameSite and path');
  ok(!/; Domain=/i.test(a.setCookie), 'Cookie is host-only');
  ok(/Max-Age=2592000/i.test(a.setCookie) && /; Expires=/i.test(a.setCookie), '30-day absolute expiry sent');
  ok(!/; Secure/i.test(a.setCookie), 'HTTP localhost uses development cookie');
  check(a.session.tokenHash, createHash('sha256').update(a.cookie.split('=')[1]).digest('hex'), 'Database contains hash, not bearer credential');
  ok(!JSON.stringify(a.data).includes(a.cookie.split('=')[1]) && !('guestSessionId' in a.data) && !('tokenHash' in a.data), 'No credentials or session metadata in ticket response');
  check((await db.ticket.findUnique({ where: { id: a.data.ticketId } })).guestSessionId, a.session.id, 'Ticket has immutable owner assignment');
  const again = await join(other, a.cookie);
  ok(!again.setCookie, 'Valid session reused without expiry refresh');
  check((await db.ticket.findUnique({ where: { id: again.data.ticketId } })).guestSessionId, a.session.id, 'Same guest owns tickets in multiple queues');
  check((await db.guestSession.findUnique({ where: { id: a.session.id } })).expiresAt, a.session.expiresAt, 'Session expiry is not extended by requests');
  console.log('PASS random cookies, hashed storage, session reuse, expiry and ticket ownership');

  const ticketPath = q.path + '/tickets/' + a.data.ticketId;
  const own = await request(ticketPath, { headers: { Cookie: a.cookie } });
  check(own.data.ticketId, a.data.ticketId, 'Owner can reload ticket');
  check(own.response.headers.get('cache-control'), 'no-store', 'Private response not cached');
  for (const cookie of [undefined, 'queueless_guest=guessed', 'queueless_guest=' + 'A'.repeat(43), 'queueless_guest=' + a.session.id, a.cookie + '; ' + a.cookie]) {
    const missing = await request(ticketPath, { headers: cookie ? { Cookie: cookie } : {}, status: 401 });
    check(missing.response.headers.get('cache-control'), 'no-store', 'Authentication errors not cached');
  }
  await request(ticketPath, { headers: { Cookie: b.cookie }, status: 404 });
  await request(ticketPath + '/cancel', { method: 'POST', headers: customer(b.cookie), status: 404 });
  await request(ticketPath + '/cancel', { method: 'POST', headers: trusted, status: 401 });
  await request(ticketPath + '/cancel', { method: 'POST', headers: { Cookie: a.cookie, Origin: trusted.Origin }, status: 403 });
  await request(ticketPath + '/cancel', { method: 'POST', headers: { Cookie: a.cookie, 'x-queueless-csrf': '1' }, status: 403 });
  check((await db.ticket.findUnique({ where: { id: a.data.ticketId } })).status, 'WAITING', 'Unauthorized writes leave ticket unchanged');
  await request(ticketPath + '/cancel', { method: 'POST', headers: customer(a.cookie), status: 201 });
  await request(ticketPath + '/cancel', { method: 'POST', headers: customer(a.cookie), status: 409 });
  check((await request(ticketPath, { headers: { Cookie: a.cookie } })).data.status, 'cancelled', 'Owner cancellation persists');
  console.log('PASS reload ownership, foreign-session denial, malformed/forged/duplicate cookies and authorized cancellation');

  const legacy = await db.ticket.create({ data: { queueId: legacyQ.id, number: 1 } });
  const legacyPath = legacyQ.path + '/tickets/' + legacy.id;
  await request(legacyPath, { headers: { Cookie: a.cookie }, status: 404 });
  await request(legacyPath + '/cancel', { method: 'POST', headers: customer(a.cookie), status: 404 });
  await request(legacyPath + '/claim', { method: 'POST', headers: customer(a.cookie), status: 404 });
  const forgedOwner = await join(other, 'queueless_guest=' + a.session.id, { body: JSON.stringify({ guestSessionId: a.session.id, ticketId: legacy.id }) });
  ok(forgedOwner.session.id !== a.session.id, 'Client-supplied session IDs cannot fix/adopt a session');
  check((await db.ticket.findUnique({ where: { id: legacy.id } })).guestSessionId, null, 'Legacy ticket remains unowned');
  const legacyView = await request(legacyQ.path + '/staff', { headers: staffHeaders });
  ok(legacyView.data.waitingTickets.some(t => t.ticketId === legacy.id), 'Legacy ticket remains visible to staff');
  const calledLegacy = await request(legacyQ.path + '/call-next', { method: 'POST', headers: staffHeaders, status: 201 });
  check(calledLegacy.data.ticketId, legacy.id, 'Staff can call unowned legacy ticket');
  await request(legacyPath + '/serve', { method: 'POST', headers: staffHeaders, status: 201 });
  check((await db.ticket.findUnique({ where: { id: legacy.id } })).status, 'SERVED', 'Staff can serve legacy ticket');
  console.log('PASS legacy tickets cannot be claimed; staff operations remain independent');

  await db.guestSession.update({ where: { id: b.session.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
  const expiredPath = q.path + '/tickets/' + b.data.ticketId;
  await request(expiredPath, { headers: { Cookie: b.cookie }, status: 401 });
  await request(expiredPath + '/cancel', { method: 'POST', headers: customer(b.cookie), status: 401 });
  const replacement = await join(q, b.cookie);
  ok(replacement.cookie !== b.cookie && replacement.session.id !== b.session.id, 'Expired credential rotates when joining again');
  await request(expiredPath, { headers: { Cookie: replacement.cookie }, status: 404 });
  check((await db.ticket.findUnique({ where: { id: b.data.ticketId } })).guestSessionId, b.session.id, 'Expired tickets are never adopted by new session');
  await db.guestSession.delete({ where: { id: replacement.session.id } });
  check((await db.ticket.findUnique({ where: { id: replacement.data.ticketId } })).guestSessionId, null, 'Deleting a session preserves its ticket');
  await request(q.path + '/tickets/' + replacement.data.ticketId, { headers: { Cookie: replacement.cookie }, status: 401 });
  console.log('PASS expiry, credential rotation and preserved ownership history');

  const preflight = await fetch(base + q.path + '/join', { method: 'OPTIONS', headers: { Origin: trusted.Origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-queueless-csrf' } });
  check(preflight.status, 204, 'Credentialed preflight succeeds');
  check(preflight.headers.get('access-control-allow-origin'), trusted.Origin, 'CORS exact origin');
  check(preflight.headers.get('access-control-allow-credentials'), 'true', 'CORS permits cookies');
  ok(preflight.headers.get('access-control-allow-headers').toLowerCase().includes('x-queueless-csrf'), 'CORS permits CSRF header');
  const evil = await fetch(base + '/queues', { headers: { Origin: 'https://attacker.invalid' } });
  ok(evil.headers.get('access-control-allow-origin') !== 'https://attacker.invalid', 'No wildcard credentialed CORS');
  console.log('PASS credentialed CORS and allowed headers');

  const { frontendOrigin, guestCookieName } = await import(resolve(root, 'dist/guest/guest.config.js'));
  const { GuestSessionService } = await import(resolve(root, 'dist/guest/guest-session.service.js'));
  const savedEnv = { node: process.env.NODE_ENV, origin: process.env.FRONTEND_ORIGIN };
  try {
    process.env.NODE_ENV = 'production'; delete process.env.FRONTEND_ORIGIN;
    assert.throws(frontendOrigin); assertions++;
    process.env.FRONTEND_ORIGIN = 'http://app.example.test'; assert.throws(frontendOrigin); assertions++;
    process.env.FRONTEND_ORIGIN = 'https://app.example.test'; check(frontendOrigin(), 'https://app.example.test', 'Production trusted HTTPS origin');
    check(guestCookieName(), '__Host-queueless_guest', 'Production host-prefixed cookie');
    let captured, cookieOptions, name;
    const service = new GuestSessionService({ guestSession: { create: async ({ data }) => { captured = data; return { id: randomUUID() }; } } });
    await service.forJoin({ headers: {} }, { cookie(cookieName, raw, options) { name = cookieName; cookieOptions = options; ok(captured.tokenHash === createHash('sha256').update(raw).digest('hex'), 'Production DB credential is hashed'); } });
    check([name, cookieOptions.httpOnly, cookieOptions.secure, cookieOptions.sameSite, cookieOptions.path, cookieOptions.domain], ['__Host-queueless_guest', true, true, 'lax', '/', undefined], 'Production secure cookie settings');
  } finally {
    if (savedEnv.node === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = savedEnv.node;
    if (savedEnv.origin === undefined) delete process.env.FRONTEND_ORIGIN; else process.env.FRONTEND_ORIGIN = savedEnv.origin;
  }
  console.log('PASS production fails closed without HTTPS origin and sets Secure/HttpOnly host cookie');
} catch (error) {
  let message = error instanceof Error ? error.message : 'Security test failed';
  for (const value of [...issuedTokens, env.STAFF_API_KEY, env.DATABASE_URL, connection.password]) if (value) message = message.replaceAll(value, '[redacted]');
  console.error('FAIL', message); process.exitCode = 1;
} finally {
  try {
    await db.$transaction(async tx => {
      await tx.ticket.deleteMany({ where: { queueId: { in: ids } } });
      await tx.queue.deleteMany({ where: { id: { in: ids }, slug: { startsWith: `step21-${token}-` } } });
      await tx.guestSession.deleteMany({ where: { id: { in: [...sessions] } } });
    });
    if (before) check(await fingerprint(), before, 'Existing queues, tickets and sessions unchanged');
    console.log(`CLEANUP verified; ${assertions} security assertions; existing records unchanged`);
  } finally { if (staffTest) await staffTest.cleanup(); await db.$disconnect(); }
}
