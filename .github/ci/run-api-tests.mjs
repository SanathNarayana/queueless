// Run only with disposable CI configuration; never start against the local app.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';

const api = fileURLToPath(new URL('../../apps/api/', import.meta.url));
const database = 'postgresql://queueless_ci:ci_only_password@127.0.0.1:5432/queueless_ci?schema=public';
const staffKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
assert.equal(process.env.CI, 'true', 'This runner is exclusively for disposable CI');
assert.equal(process.env.NODE_ENV, 'test');
assert.ok(process.env.DATABASE_URL === database, 'Refusing a non-CI database');
assert.ok(process.env.STAFF_API_KEY === staffKey, 'Refusing a non-test staff key');
assert.equal(process.env.PORT, '4000');
assert.ok(await readFile(new URL('../../apps/api/.env', import.meta.url), 'utf8') ===
  `DATABASE_URL=${database}\nSTAFF_API_KEY=${staffKey}\n`, 'Refusing an existing/non-test environment file');

// Refuse a pre-existing listener before any HTTP tests can reach the wrong API.
await new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(4000, '127.0.0.1', () => probe.close(resolve));
});

const server = spawn(process.execPath, ['dist/main.js'], { cwd: api, stdio: 'inherit' });
let startupError;
server.once('error', error => { startupError = error; });
try {
  let ready = false;
  for (let attempt = 0; attempt < 90; attempt++) {
    if (startupError) throw startupError;
    if (server.exitCode !== null || server.signalCode !== null) throw new Error('CI API exited before becoming ready');
    try {
      const response = await fetch('http://localhost:4000/', { signal: AbortSignal.timeout(1000) });
      if (response.ok) {
        assert.equal(await response.text(), 'Hello World!', 'API root HTTP smoke test');
        ready = true;
        break;
      }
    } catch (error) {
      if (error instanceof assert.AssertionError) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert.ok(ready, 'CI API did not become ready within its deadline');
  const response = await fetch('http://localhost:4000/queues', { signal: AbortSignal.timeout(5000) });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), [], 'CI must start with an empty isolated database');
  console.log('PASS API root and empty-database HTTP smoke tests');

  // Sequential execution keeps the suites' preservation fingerprints independent.
  for (const script of ['scripts/test-guest-sessions.mjs', 'scripts/test-workflows.mjs']) {
    const result = spawnSync(process.execPath, [script], { cwd: api, stdio: 'inherit', timeout: 120000 });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, `CI suite failed: ${script}`);
  }
} finally {
  if (server.pid && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit');
    server.kill('SIGTERM');
    const force = setTimeout(() => server.kill('SIGKILL'), 5000);
    try { await exited; } finally { clearTimeout(force); }
  }
}
