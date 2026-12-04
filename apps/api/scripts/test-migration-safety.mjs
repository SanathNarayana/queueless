// Exercise an upgrade containing legacy + owned tickets inside a rolled-back schema.
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
const database = process.env.DATABASE_URL;
assert.ok(
  database &&
    ['localhost', '127.0.0.1', '[::1]'].includes(new URL(database).hostname),
  'Local test database required',
);
const client = new pg.Client({ connectionString: database });
const schema = 'migration_test_' + randomUUID().replaceAll('-', '');
await client.connect();
try {
  await client.query('BEGIN');
  await client.query(`CREATE SCHEMA "${schema}"`);
  await client.query(`SET LOCAL search_path TO "${schema}"`);
  const migrationRoot = new URL('../prisma/migrations/', import.meta.url);
  const migrations = (await readdir(migrationRoot))
    .filter((n) => /^20/.test(n))
    .sort();
  const upgrade = '20261203180000_staff_auth';
  assert.equal(migrations.at(-1), '20261204120000_ticket_called_at');
  for (const migration of migrations.filter((n) => n < upgrade))
    await client.query(
      await readFile(
        new URL(migration + '/migration.sql', migrationRoot),
        'utf8',
      ),
    );
  const queue = randomUUID(),
    guest = randomUUID();
  await client.query(
    'INSERT INTO "Queue" (id,slug,name,"updatedAt") VALUES ($1,$2,$3,NOW())',
    [queue, schema, 'Preserved queue'],
  );
  await client.query(
    `INSERT INTO "GuestSession" (id,"tokenHash","expiresAt") VALUES ($1,$2,NOW()+INTERVAL '30 days')`,
    [guest, createHash('sha256').update(randomUUID()).digest('hex')],
  );
  for (const [i, state] of [
    'WAITING',
    'CALLED',
    'SERVED',
    'CANCELLED',
  ].entries())
    await client.query(
      'INSERT INTO "Ticket" (id,"queueId","guestSessionId",number,status,"updatedAt") VALUES ($1,$2,$3,$4,$5,NOW())',
      [randomUUID(), queue, i ? guest : null, i ? i : null, state],
    );
  const snapshot = async () => {
    const rows = [];
    for (const table of ['Queue', 'Ticket', 'GuestSession'])
      rows.push(
        (await client.query(`SELECT * FROM "${table}" ORDER BY id`)).rows,
      );
    return JSON.stringify(rows);
  };
  const before = await snapshot();
  await client.query(
    await readFile(new URL(upgrade + '/migration.sql', migrationRoot), 'utf8'),
  );
  assert.equal(
    await snapshot(),
    before,
    'Existing queues, guest credentials and every ticket state unchanged',
  );
  for (const table of [
    'StaffAccount',
    'StaffSession',
    'StaffQueueAssignment',
    'StaffLoginBucket',
  ])
    assert.equal(
      (await client.query(`SELECT COUNT(*)::int AS count FROM "${table}"`))
        .rows[0].count,
      0,
    );
  const account = randomUUID(),
    session = randomUUID();
  await client.query(
    'INSERT INTO "StaffAccount" (id,email,name,"passwordHash",role,"updatedAt") VALUES ($1,$2,$3,$4,$5,NOW())',
    [
      account,
      schema + '@example.test',
      'Preserved administrator',
      'noncredential-test-marker',
      'ADMIN',
    ],
  );
  await client.query(
    `INSERT INTO "StaffSession" (id,"tokenHash","accountId","expiresAt") VALUES ($1,$2,$3,NOW()+INTERVAL '1 day')`,
    [session, createHash('sha256').update(randomUUID()).digest('hex'), account],
  );
  await client.query(
    'INSERT INTO "StaffQueueAssignment" ("accountId","queueId") VALUES ($1,$2)',
    [account, queue],
  );
  const allTables = [
    'Queue',
    'Ticket',
    'GuestSession',
    'StaffAccount',
    'StaffSession',
    'StaffQueueAssignment',
    'StaffLoginBucket',
  ];
  const original = [];
  for (const table of allTables)
    original.push(
      (
        await client.query(
          `SELECT to_jsonb(t) AS row FROM "${table}" t ORDER BY to_jsonb(t)::text`,
        )
      ).rows,
    );
  await client.query(
    await readFile(
      new URL('20261204120000_ticket_called_at/migration.sql', migrationRoot),
      'utf8',
    ),
  );
  const preserved = [];
  for (const table of allTables)
    preserved.push(
      (
        await client.query(
          `SELECT ${table === 'Ticket' ? "to_jsonb(t) - 'calledAt'" : 'to_jsonb(t)'} AS row FROM "${table}" t ORDER BY (${table === 'Ticket' ? "to_jsonb(t) - 'calledAt'" : 'to_jsonb(t)'})::text`,
        )
      ).rows,
    );
  assert.deepEqual(
    preserved,
    original,
    'Analytics upgrade preserves every existing record and credential',
  );
  assert.equal(
    (
      await client.query(
        'SELECT count(*)::int AS count FROM "Ticket" WHERE "calledAt" IS NOT NULL',
      )
    ).rows[0].count,
    0,
    'Historical call times remain unknown',
  );
  console.log(
    'PASS additive migration preserves legacy and owned tickets, all four states, staff/guest sessions and accounts; historical calledAt remains null',
  );
} catch {
  console.error(
    'FAIL migration preservation test (database details suppressed)',
  );
  process.exitCode = 1;
} finally {
  await client.query('ROLLBACK');
  await client.end();
}
