// Loading helpers (loader.js): time limits, retries and stalled downloads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withTimeout, retry, download } from '../loader.js';

test('withTimeout passes results through and rejects what never answers', async () => {
  assert.equal(await withTimeout(Promise.resolve(7), 50), 7);
  await assert.rejects(withTimeout(new Promise(() => {}), 20), { code: 'timeout' });
});

test('retry tries again after a failure, but not after a permanent one', async () => {
  let n = 0;
  assert.equal(await retry(async () => { if (++n < 3) throw new Error('no'); return 'ok'; }, 3, 1), 'ok');
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(retry(async () => { n++; throw new Error('no'); }, 3, 1));
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(retry(async () => { n++; throw Object.assign(new Error('gone'), { permanent: true }); }, 3, 1));
  assert.equal(n, 1);
});

function body(chunks, gapMs, hang) {
  return new ReadableStream({
    async start(c) {
      for (const x of chunks) { await new Promise((r) => setTimeout(r, gapMs)); c.enqueue(new Uint8Array(x)); }
      if (!hang) c.close();
    }
  });
}

test('download: a slow download that keeps moving is not cut off; a stalled one is', async () => {
  const seen = [];
  const slow = await download('x', { stallMs: 500, onBytes: (n) => seen.push(n), fetch: async () => new Response(body([[1], [2, 3], [4], [5]], 150)) });
  assert.deepEqual([...slow], [1, 2, 3, 4, 5]);       // 600 ms in all, over the 500 ms limit
  assert.equal(seen.at(-1), 5);
  await assert.rejects(download('x', { stallMs: 40, fetch: async () => new Response(body([[1]], 5, true)) }), { code: 'timeout' });
  await assert.rejects(download('x', { fetch: async () => new Response('', { status: 503 }) }), /503/);
});
