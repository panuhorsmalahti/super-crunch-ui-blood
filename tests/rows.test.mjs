import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { host, launch, open } from './helpers.mjs';

let browser;
const servers = [];

before(async () => {
  browser = await launch();
});
after(async () => {
  await browser?.close();
  for (const server of servers) server.close();
});

const rows = (page) => page.locator('#tbody tr').count();
const cell = (page, row, column) => page.locator(`#tbody tr:nth-child(${row}) td:nth-child(${column})`).evaluate((e) => e.textContent);

async function exercise(dev) {
  const server = await host('examples/rows', { dev });
  servers.push(server);
  const { page, errors } = await open(browser, server.url);
  const clean = async () => {
    if (dev) assert.deepEqual(await page.evaluate(() => window.app.verify()), []);
    assert.deepEqual(errors, []);
  };
  assert.equal(await page.locator('h1').textContent(), 'super-crunch-ui');
  assert.equal(await rows(page), 0);

  await page.click('#run');
  assert.equal(await rows(page), 1000);
  // The same generator as the other implementations: the same first row.
  assert.equal(await cell(page, 1, 1), '1');
  assert.equal(await cell(page, 1, 2), 'helpful yellow chair');
  assert.equal(await cell(page, 1000, 1), '1000');
  await clean();

  await page.click('#update');
  assert.equal(await cell(page, 1, 2), 'helpful yellow chair !!!');
  assert.equal(await cell(page, 2, 2), 'small blue pizza');
  assert.equal(await cell(page, 11, 2).then((t) => t.endsWith(' !!!')), true);
  await clean();

  await page.click('#tbody tr:nth-child(5) td:nth-child(2) a');
  assert.equal(await page.locator('#tbody tr.danger').count(), 1);
  assert.equal(await page.locator('#tbody tr.danger td').first().textContent(), '5');
  await page.click('#tbody tr:nth-child(7) td:nth-child(2) a');
  assert.equal(await page.locator('#tbody tr.danger').count(), 1);
  assert.equal(await page.locator('#tbody tr.danger td').first().textContent(), '7');
  await clean();

  await page.click('#swaprows');
  assert.equal(await cell(page, 2, 1), '999');
  assert.equal(await cell(page, 999, 1), '2');
  assert.equal(await cell(page, 3, 1), '3');
  await clean();

  await page.click('#tbody tr:nth-child(5) td:nth-child(3) span');
  assert.equal(await rows(page), 999);
  assert.equal(await cell(page, 5, 1), '6');
  await clean();

  await page.click('#add');
  assert.equal(await rows(page), 1999);
  assert.equal(await cell(page, 1999, 1), '2000');
  await clean();

  await page.click('#run');
  assert.equal(await rows(page), 1000);
  assert.equal(await cell(page, 1, 1), '2001');
  assert.equal(await page.locator('#tbody tr.danger').count(), 0);
  await clean();

  await page.click('#runlots');
  assert.equal(await rows(page), 10000);
  await page.click('#clear');
  assert.equal(await rows(page), 0);
  await clean();
  await page.close();
}

test('the table works, and the DOM matches after every step', () => exercise(true));
test('the production build does the same', () => exercise(false));

test('the first screen is in the page before any script runs', async () => {
  const server = servers.at(-1);
  const html = await (await fetch(server.url)).text();
  assert.match(html, /<div id="main"><div class="container"><div class="jumbotron"><h1>super-crunch-ui<\/h1>/);
  assert.match(html, /<button class="btn btn-primary btn-block" id="run" type="button">Create 1,000 rows<\/button>/);
});
