// The first frame on a phone: it is got ready before the camera starts, and a
// lost or stalled download, a tracker that fails, or a lost 3D view never
// leaves the customer without it.
//
//   node --test --test-concurrency=1 tests/e2e/first-frame.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, openBrowser } from './harness.mjs';

const PHONE = { width: 390, height: 844 };
let server, origin;
before(async () => { ({ server, origin } = await serve()); });
after(() => { if (server) server.close(); });

// the frame is on the face: 3D picture drawn, and no status text over it
const shown = (page) => page.waitForFunction(() => document.getElementById('liveViewport').classList.contains('synced')
  && document.querySelector('#liveViewport .ar-canvas') && !document.getElementById('liveStatus').textContent, null, { timeout: 20000 });
async function open(context, before) {
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  if (before) await before(page);
  await page.goto(origin + '/#/try-on/demo-black-rectangle');
  await page.waitForSelector('#selectedBanner', { state: 'visible' });
  return page;
}

test('the tracking, the 3D view and the frame load before "Start camera" is tapped', async () => {
  const { browser, context, requests } = await openBrowser({ viewport: PHONE });
  try {
    const page = await open(context);
    await page.waitForTimeout(2500);
    for (const re of [/tasks-vision/, /three@/, /face_landmarker\.task/, /demo-black-rectangle\/cutout/]) assert.ok(requests.some((r) => re.test(r.url)), String(re));
    assert.equal(await page.evaluate(() => window.__tracks.length), 0, 'the camera itself waits for the tap');
    await page.click('#liveStartBtn');
    await shown(page);
  } finally { await browser.close(); }
});

test('nothing is downloaded early when the browser is set to save data', async () => {
  const { browser, context, requests } = await openBrowser({ viewport: PHONE });
  try {
    const page = await open(context, (p) => p.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } })));
    await page.waitForTimeout(2000);
    assert.ok(!requests.some((r) => /tasks-vision|three@|\.task$/.test(r.url)));
    await page.click('#liveStartBtn');
    await shown(page);
  } finally { await browser.close(); }
});

test('a frame whose picture fails to arrive several times still appears, in 3D', async () => {
  const { browser, context } = await openBrowser({ viewport: PHONE });
  try {
    let fails = 4;
    await context.route('**/demo-black-rectangle/cutout.png', (route) => (fails-- > 0 ? route.abort('connectionreset') : route.continue()));
    const page = await open(context);
    await page.click('#liveStartBtn');
    await shown(page);
    assert.ok(fails < 0);
  } finally { await browser.close(); }
});

test('a tracker that keeps failing is replaced without stopping the camera', async () => {
  const { browser, context } = await openBrowser({ viewport: PHONE });
  try {
    const page = await open(context);
    await page.evaluate(() => { window.__stubFail = true; });
    await page.click('#liveStartBtn');
    await page.waitForFunction(() => (window.__stubDelegates || []).length === 2 && window.__stubFaceCalls > 3);
    await shown(page);
    assert.deepEqual(await page.evaluate(() => window.__stubDelegates), ['GPU', 'CPU']);
    assert.equal(await page.evaluate(() => window.__tracks.length), 1);
  } finally { await browser.close(); }
});

test('the 3D view comes back after the phone takes its graphics memory away', async () => {
  const { browser, context } = await openBrowser({ viewport: PHONE });
  try {
    const page = await open(context);
    await page.click('#liveStartBtn');
    await shown(page);
    await page.evaluate(() => {
      const c = document.querySelector('.ar-canvas'); c.id = 'old';
      c.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext();
    });
    await page.waitForFunction(() => !document.getElementById('old'));
    await shown(page);
  } finally { await browser.close(); }
});
