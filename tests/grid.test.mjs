import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { host, launch, open } from './helpers.mjs';

let browser, server, page, errors;

before(async () => {
  server = await host('examples/grid');
  browser = await launch();
  ({ page, errors } = await open(browser, server.url));
});
after(async () => {
  await browser?.close();
  server?.close();
});

const boxes = () => page.locator('#grid i').count();
const lit = () => page.locator('#grid i.on').count();
const clean = async () => {
  assert.deepEqual(await page.evaluate(() => window.app.verify()), []);
  assert.deepEqual(errors, []);
};

test('the boxes change on their own, and the DOM matches', async () => {
  assert.equal(await boxes(), 90000);
  const first = await page.locator('#grid').innerHTML();
  await page.waitForFunction((before) => document.querySelector('#grid').innerHTML !== before, first);
  const on = await lit();
  assert.ok(on > 40000 && on < 50000, `${on} boxes are on`);
  assert.equal(await page.locator('#grid').evaluate((e) => e.style.getPropertyValue('--size')), '300');
  await clean();
});

test('the controls set the size and the share that changes', async () => {
  await page.selectOption('#size', '50');
  assert.equal(await boxes(), 2500);
  assert.equal(await page.locator('#size').inputValue(), '50');
  assert.equal(await page.locator('#grid').evaluate((e) => e.style.getPropertyValue('--size')), '50');
  await page.locator('#percent').fill('37');
  assert.match(await page.locator('label').first().textContent(), /Changing per frame\s*37%/);
  await clean();
});

test('pausing stops the frames, and the statistics appear while running', async () => {
  await page.waitForFunction(() => Number(document.querySelector('#fps').textContent) > 0);
  assert.match(await page.locator('header span').nth(1).textContent(), /^update \d+\.\d\d ms, worst frame \d+\.\d ms$/);
  await page.click('#toggle');
  assert.equal(await page.locator('#toggle').textContent(), 'Run');
  const paused = await page.locator('#grid').innerHTML();
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#grid').innerHTML(), paused);
  await page.click('#toggle');
  assert.equal(await page.locator('#toggle').textContent(), 'Pause');
  await page.waitForFunction((before) => document.querySelector('#grid').innerHTML !== before, paused);
  await clean();
});
