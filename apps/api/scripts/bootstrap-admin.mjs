// Local operator command: no public bootstrap route, default password or command-line secret.
import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { PrismaClient } from '../dist/generated/prisma/client.js';
import { PrismaPg } from '@prisma/adapter-pg';
import { hashPassword } from '../dist/staff/staff-password.js';

if (!process.stdin.isTTY || !process.stdout.isTTY)
  throw new Error(
    'Run interactively in a terminal; passwords cannot come from arguments or environment variables',
  );
const db = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
let hidden = false;
const output = new Writable({
  write(chunk, encoding, done) {
    if (!hidden) process.stdout.write(chunk, encoding);
    done();
  },
});
const prompt = createInterface({
  input: process.stdin,
  output,
  terminal: true,
});
try {
  const email = (await prompt.question('Administrator email: '))
    .trim()
    .toLowerCase();
  const name = (await prompt.question('Display name: ')).trim();
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    email.length > 254 ||
    !name ||
    name.length > 100
  )
    throw new Error('Invalid email or name');
  process.stdout.write('Password (hidden, at least 15 characters): ');
  hidden = true;
  const password = await prompt.question('');
  process.stdout.write('\nRepeat password (hidden): ');
  const confirmation = await prompt.question('');
  process.stdout.write('\n');
  hidden = false;
  if (password !== confirmation) throw new Error('Passwords do not match');
  const passwordHash = await hashPassword(password);
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(230023)`;
    if (await tx.staffAccount.count({ where: { role: 'ADMIN', active: true } }))
      throw new Error(
        'An active administrator already exists; use authenticated account management',
      );
    await tx.staffAccount.create({
      data: { id: randomUUID(), email, name, passwordHash, role: 'ADMIN' },
    });
  });
  console.log('Administrator created. Sign in at /staff.');
} catch (error) {
  // Never print Prisma arguments, connection strings or password hashes.
  const safeMessages = new Set([
    'Invalid email or name',
    'Passwords do not match',
    'An active administrator already exists; use authenticated account management',
    'Password must contain at least 15 characters and at most 1024 bytes',
  ]);
  console.error(
    error instanceof Error && safeMessages.has(error.message)
      ? error.message
      : 'Bootstrap failed; no credentials were printed',
  );
  process.exitCode = 1;
} finally {
  prompt.close();
  await db.$disconnect();
}
