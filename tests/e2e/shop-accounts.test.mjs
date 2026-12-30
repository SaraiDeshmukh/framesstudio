// A signed-in shop sees its own pages only: header links, its frames (demo
// frames until it has some), uploads after approval, and its application.
//
//   node --test tests/e2e/shop-accounts.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { serve, openBrowser, collectErrors } from './harness.mjs';
import { buildSeed } from './seed.mjs';

const seed = buildSeed({ s1: { name: 'Alpha Opticals', count: 8 }, s2: { name: 'Beta Eyewear', count: 4 }, s5: { name: 'Pending Optics', count: 0, status: 'pending' } });
let server, origin;
before(async () => { ({ server, origin } = await serve()); });
after(() => { if (server) server.close(); });

async function open(uid, email, width) {
  const { browser, context } = await openBrowser({ fake: { seed, user: uid ? { uid, email: email || uid + '@example.com' } : null }, viewport: width ? { width, height: 800 } : undefined });
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  return { browser, page, errors: collectErrors(page) };
}
const shot = (page, name) => process.env.SHOTS ? page.screenshot({ path: process.env.SHOTS + '/' + name + '.png', fullPage: true }) : null;
const links = (page) => page.locator('.site-header .nav-link:visible').allTextContents().then((l) => l.map((x) => x.trim()));

test('a shop waiting for approval: its own links, demo frames, no uploads, and a way to its application', async () => {
  const { browser, page, errors } = await open('s5');
  await page.goto(origin + '/#/');
  await page.waitForSelector('#shopNav:not([hidden])');
  assert.deepEqual(await links(page), ['Add frames', 'View frames', 'Edit frames', 'QR code', 'Shop profile']);
  assert.equal(await page.textContent('#homeApplyBtn'), 'See your application');
  assert.equal(await page.isVisible('#homeShopsBtn'), false);
  await shot(page, 'home-pending');
  await page.click('#homeApplyBtn');
  await page.waitForSelector('#sName');
  assert.match(await page.textContent('.status-banner'), /under review/i);
  await page.click('[data-shop="add"]');
  await page.waitForFunction(() => /Apply to upload frames/.test(document.getElementById('partnerRoot').textContent));
  assert.equal(await page.locator('#partnerRoot .dash-tab').count(), 0);
  await shot(page, 'add-pending');
  await page.goto(origin + '/#/partner/product/new');
  await page.waitForFunction(() => location.hash === '#/partner/add');
  await page.click('[data-shop="view"]');
  await page.waitForSelector('#libraryRow .demo-card, #libraryRow .frame-card');
  assert.match(await page.textContent('#browseIntro'), /must be approved first/);
  assert.equal(await page.locator('#libraryRow .frame-card').count(), 6);
  assert.equal(await page.locator('#libraryRow .heart-btn:visible').count(), 0);
  await shot(page, 'view-pending');
  await page.goto(origin + '/#/shops');
  await page.waitForFunction(() => location.hash === '#/frames');
  assert.deepEqual(errors.filter((e) => !/WebGL|GPU|swiftshader/i.test(e)), []);
  await browser.close();
});

test('an approved shop sees only its own frames, and adds them from "Add frames"', async () => {
  const { browser, page, errors } = await open('s1');
  await page.goto(origin + '/#/frames');
  await page.waitForFunction(() => /8 frames/.test(document.getElementById('catalogNote').textContent));
  assert.equal(await page.textContent('#browseTitle'), 'Your frames');
  assert.ok(!(await page.textContent('#libraryRow')).includes('Beta'));
  await page.goto(origin + '/#/shop/s2');
  await page.waitForFunction(() => location.hash === '#/frames');
  await shot(page, 'view-approved');
  await page.click('[data-shop="add"]');
  await page.waitForSelector('#partnerRoot .shop-actions');
  assert.deepEqual(await page.locator('#partnerRoot .shop-actions a').allTextContents(), ['Add a frame', 'Import frames']);
  await shot(page, 'add-approved');
  await page.goto(origin + '/#/');
  assert.equal(await page.isVisible('#homePartner'), false);
  assert.deepEqual(errors.filter((e) => !/WebGL|GPU|swiftshader/i.test(e)), []);
  await browser.close();
});

test('an account that has not applied gets "Apply now", on a phone too', async () => {
  const { browser, page } = await open('newbie', null, 360);
  await page.goto(origin + '/#/');
  await page.waitForSelector('#shopNav:not([hidden])');
  assert.equal(await page.textContent('#homeApplyBtn'), 'Apply now');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 360);
  await shot(page, 'home-new-phone');
  await page.goto(origin + '/#/frames');
  await page.waitForFunction(() => /Apply to upload frames/.test(document.getElementById('browseIntro').textContent));
  await browser.close();
});

test('only the admin email sees the admin pages, even if another account is listed as admin', async () => {
  const { browser, page } = await open('admin1', 'someone-else@example.com');
  await page.goto(origin + '/#/');
  await page.waitForSelector('#shopNav:not([hidden])');
  assert.equal(await page.locator('#menuAdmin').getAttribute('hidden'), '');
  await browser.close();
});

test('applying emails the admin the shop\'s name and city, and nothing else about the owner', async () => {
  const { browser, page } = await open(null);
  const sent = [];
  page.on('request', (r) => { if (r.url().startsWith('https://formsubmit.co/')) sent.push(JSON.parse(r.postData())); });
  await page.goto(origin + '/#/');
  await page.evaluate(async () => { const B = await import('/backend.js'); await B.notifyApplication('admin@example.com', { name: 'Gamma', city: 'Amravati' }, 'link'); });
  assert.deepEqual(sent.map((s) => Object.keys(s).sort()), [['City', 'Review', 'Shop', '_captcha', '_subject']]);
  await browser.close();
});
