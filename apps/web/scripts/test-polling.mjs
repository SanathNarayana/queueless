import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QueueRefresh, startQueuePolling, retainIfEqual } from '../lib/queue-refresh.ts';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

test('deduplicates in-flight polling and manual refreshes', async () => {
  const gate = new QueueRefresh(); const slow = deferred(); let calls = 0;
  const task = async () => { calls++; await slow.promise; };
  const a = gate.refresh(task), b = gate.refresh(task);
  await Promise.resolve(); assert.equal(calls, 1);
  slow.resolve(); await Promise.all([a, b]);
  await gate.refresh(async () => { calls++; }); assert.equal(calls, 2);
});
test('mutation invalidates old reads and waits before writing', async () => {
  const gate = new QueueRefresh(); const slow = deferred(); let displayed = 'new'; let started = 0;
  const read = gate.refresh(async signal => { started++; await slow.promise; if (!signal.aborted) displayed = 'old'; });
  await Promise.resolve(); const release = gate.beginAction();
  await gate.refresh(async () => { started++; }); assert.equal(started, 1);
  let settled = false; const waiting = gate.waitForRead().then(() => { settled = true; });
  await Promise.resolve(); assert.equal(settled, false);
  slow.resolve(); await Promise.all([read, waiting]); assert.equal(displayed, 'new');
  release(); await gate.refresh(async () => { displayed = 'fresh'; }); assert.equal(displayed, 'fresh');
});
test('queue change and unmount invalidate stale response writes', async () => {
  const gate = new QueueRefresh(); const slow = deferred(); let data = 'selected queue';
  const read = gate.refresh(async signal => { await slow.promise; if (!signal.aborted) data = 'previous queue'; });
  await Promise.resolve(); gate.invalidate(); slow.resolve(); await read; assert.equal(data, 'selected queue');
});
test('network failure releases coordination so retries can succeed', async () => {
  const gate = new QueueRefresh(); let displayed = 'cached';
  await assert.rejects(gate.refresh(async () => { throw new TypeError('Network unavailable'); }));
  assert.equal(displayed, 'cached'); await gate.refresh(async () => { displayed = 'recovered'; }); assert.equal(displayed, 'recovered');
});
test('polls every five seconds, pauses hidden tabs, resumes and cleans up', () => {
  let listener, tick, removed = false, cleared = false, count = 0, aborted = 0;
  const page = { hidden: false, addEventListener(name, fn) { assert.equal(name, 'visibilitychange'); listener = fn; }, removeEventListener(name, fn) { assert.equal(fn, listener); removed = true; } };
  const stop = startQueuePolling(() => { count++; }, () => { aborted++; }, page, (fn, delay) => { assert.equal(delay, 5000); tick = fn; return 42; }, timer => { assert.equal(timer, 42); cleared = true; });
  assert.equal(count, 0); tick(); assert.equal(count, 1);
  page.hidden = true; listener(); tick(); tick(); assert.equal(count, 1); assert.equal(aborted, 1);
  page.hidden = false; listener(); assert.equal(count, 2);
  stop(); assert.equal(cleared && removed, true); assert.equal(aborted, 2);
});
test('unchanged responses retain identity to avoid unnecessary renders', () => {
  const previous = { tickets: [{ id: 'one', status: 'waiting' }] };
  assert.equal(retainIfEqual(previous, structuredClone(previous)), previous);
  assert.notEqual(retainIfEqual(previous, { tickets: [] }), previous);
});
