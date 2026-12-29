import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { host, launch } from './helpers.mjs';

let browser;
before(async () => { browser = await launch(); });
after(() => browser?.close());

test('an offline build works without a network, and answers requests in wasm', async (t) => {
  const server = await host('tests/app', { dev: false, offline: true });
  t.after(() => server.close());
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(server.url);
  await page.waitForFunction(() => window.app);
  await page.click('[data-check=service_worker]');
  await page.waitForFunction(() => document.querySelector('#check').textContent === 'service_worker: ok');
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  server.close();

  for (const path of ['', 'some/route']) {
    await page.goto(server.url + path);
    if (path === '') await page.waitForFunction(() => window.app);
    assert.equal(await page.locator('#queue-target').textContent(), 'target');
  }
  await page.goto(server.url);
  assert.equal(await page.evaluate(async () => (await fetch('./from-wasm/you')).text()), 'hello you');
  await context.close();
});

test('a single-file build opens from disk', async (t) => {
  const server = await host('tests/app', { dev: false, singleFile: true });
  t.after(() => server.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const requests = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.goto(pathToFileURL(join(server.directory, 'index.html')).href);
  await page.waitForFunction(() => window.app);
  await page.click('#next-string');
  assert.match(await page.locator('#string').textContent(), /漢字/);
  // Workers too, although there is no script to load.
  await page.click('[data-check=workers]');
  await page.waitForFunction(() => /^workers: /.test(document.querySelector('#check').textContent));
  assert.equal(await page.locator('#check').textContent(), 'workers: ok');
  assert.deepEqual(errors, []);
  assert.deepEqual(requests.filter((r) => r.startsWith('http')), []);
});
