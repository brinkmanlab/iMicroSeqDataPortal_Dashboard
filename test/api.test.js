// Proxy and direct portal requests: who is asked, when, and whose answer is used.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gql, source } from '../public/js/api.js';
import { sourceText } from '../public/js/charts.js';
import { API_PROXY, API_DIRECT, HEDGE_MS, PORTAL_TIMEOUT_MS } from '../public/js/config.js';

const tick = () => new Promise((r) => setImmediate(r));
const answer = (from) => new Response(JSON.stringify({ data: { from } }));

// Fake fetch: every request waits until the test answers or fails it.
function setup(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const calls = [];
  t.mock.method(globalThis, 'fetch', (url, { signal }) => new Promise((resolve, reject) => {
    calls.push({ url, signal, resolve, reject });
    signal?.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  const pass = async (ms) => { t.mock.timers.tick(ms); await tick(); await tick(); };
  return { calls, pass };
}
const urls = (calls) => calls.map((c) => c.url);

// Stays first: the page's state starts empty and only gets older.
test('the footer follows where the data came from', async (t) => {
  const { calls } = setup(t);
  const from = (cache, at) => new Response('{"data":{}}', { headers: { 'x-cache': cache, 'x-fetched-at': at } });
  assert.equal(sourceText(source), '');
  const p = gql('{ footer1 }');
  assert.equal(sourceText(source), ' (loading…)');
  calls[0].resolve(from('MISS', '2026-12-01T15:00:00.000Z'));
  await p;
  assert.match(sourceText(source), /^ \(live, fetched .*2026/);
  const q = gql('{ footer2 }');
  assert.equal(source.state, 'live', 'later queries do not go back to loading');
  calls[1].resolve(from('HIT', '2026-12-01T14:30:00.000Z'));
  await q;
  assert.match(sourceText(source), /^ \(cached copy, fetched .*2026/);
  const r = gql('{ footer3 }');
  calls[2].resolve(from('MISS', '2026-12-01T15:01:00.000Z'));
  await r;
  assert.equal(source.state, 'cached', 'one cached answer counts');
  assert.equal(source.at, '2026-12-01T14:30:00.000Z');
});

test('a quick proxy answer never touches the portal', async (t) => {
  const { calls, pass } = setup(t);
  const p = gql('{ quick }');
  calls[0].resolve(answer('proxy'));
  assert.deepEqual(await p, { from: 'proxy' });
  await pass(HEDGE_MS * 3);
  assert.deepEqual(urls(calls), [API_PROXY]);
});

test('a slow proxy gets one direct request beside it; the first answer wins', async (t) => {
  const { calls, pass } = setup(t);
  const p = gql('{ slow }');
  await pass(HEDGE_MS - 1);
  assert.deepEqual(urls(calls), [API_PROXY]);
  await pass(1);
  assert.deepEqual(urls(calls), [API_PROXY, API_DIRECT]);
  calls[1].resolve(answer('direct'));
  assert.deepEqual(await p, { from: 'direct' });
  assert.ok(!calls[0].signal?.aborted, 'the proxy request keeps running');
});

test('the direct request is cancelled when the proxy answers first', async (t) => {
  const { calls, pass } = setup(t);
  const p = gql('{ late }');
  await pass(HEDGE_MS);
  calls[0].resolve(answer('proxy'));
  assert.deepEqual(await p, { from: 'proxy' });
  assert.ok(calls[1].signal.aborted);
});

test('a direct failure while the proxy is still working is not retried', async (t) => {
  const { calls, pass } = setup(t);
  const p = gql('{ wait }');
  await pass(HEDGE_MS);
  calls[1].reject(new TypeError('blocked'));
  await pass(5000);
  assert.deepEqual(urls(calls), [API_PROXY, API_DIRECT]);
  calls[0].resolve(answer('proxy'));
  assert.deepEqual(await p, { from: 'proxy' });
});

test('a failed proxy goes direct at once, then one last try', async (t) => {
  const { calls, pass } = setup(t);
  const p = gql('{ broken }');
  calls[0].resolve(new Response('', { status: 413 }));
  await tick(); await tick();
  assert.deepEqual(urls(calls), [API_PROXY, API_DIRECT]);
  calls[1].reject(new TypeError('offline'));
  await tick(); await tick();
  await pass(800);
  assert.deepEqual(urls(calls), [API_PROXY, API_DIRECT, API_DIRECT]);
  calls[2].reject(new TypeError('offline'));
  await assert.rejects(p, TypeError);
});

test('no answer at all: given up after PORTAL_TIMEOUT_MS, the direct request is cancelled', async (t) => {
  const { calls, pass } = setup(t);
  const p = gql('{ hangs }');
  const failed = assert.rejects(p, /No answer from the data portal after 20 s/);
  await pass(HEDGE_MS);
  await pass(PORTAL_TIMEOUT_MS - HEDGE_MS - 1);
  assert.ok(!calls[1].signal.aborted);
  await pass(1);
  await failed;
  assert.ok(calls[1].signal.aborted);
  assert.deepEqual(urls(calls), [API_PROXY, API_DIRECT]);
});
