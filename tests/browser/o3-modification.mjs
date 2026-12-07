import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { preview } from 'vite';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const address = server.httpServer.address();
const demoFile = new URL('../../docs/o3/modification-demo.json', import.meta.url);
const demo = await readFile(demoFile);
let browser;

try {
  browser = await chromium.launch({ channel: process.env.O3_BROWSER_CHANNEL || 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.setDefaultTimeout(5000);
  await page.goto('http://127.0.0.1:' + address.port);

  const node = (id) => page.locator('[data-node-id="' + id + '"]');
  const region = (id) => page.locator('[data-region-id="' + id + '"]');
  const item = (name) => page.getByRole('menuitem', { name, exact: true });
  const legend = page.getByRole('list', { name: 'Modification Mode' });
  const openMenu = (id) => region(id).locator('text').click({ button: 'right' });
  const state = (id, value) => page
    .locator(`[data-node-id="${id}"][data-eligibility="${value}"]`)
    .waitFor();
  const load = (buffer) => page.getByLabel('Load Saved JSON', { exact: true })
    .setInputFiles({ name: 'demo.json', mimeType: 'application/json', buffer });

  await load(demo);
  await region('linear').locator('.region-hit').click({ button: 'right', position: { x: 0, y: 50 } });
  await item('Modify Submachine').click();
  await legend.waitFor();
  await state('S5', 'removable');
  await state('S3', 'fixed');
  await state('X', 'unavailable');
  const originalWidth = await region('linear').locator('.region-outline').getAttribute('width');
  assert.equal(await page.getByRole('button', { name: 'Auto Layout / Reset Layout' }).isDisabled(), true);

  await node('S5').locator('rect').click();
  await state('S5', 'addable');
  await state('S4', 'removable');
  assert.equal(await region('linear').locator('.region-outline').getAttribute('width'), originalWidth);
  await node('S5').locator('rect').click();
  await state('S5', 'removable');
  await node('S1').locator('rect').click();

  await page.evaluate(() => {
    window.o3OriginalCreateObjectURL = URL.createObjectURL;
    URL.createObjectURL = () => { throw new Error('Demo export failure'); };
  });
  await openMenu('linear');
  assert.equal(await item('Modify Submachine').isDisabled(), true);
  await item('Accept Update').click();
  await page.getByRole('status').filter({ hasText: 'Demo export failure' }).waitFor();
  await state('S1', 'addable');
  assert.equal(await region('linear').locator('.region-outline').getAttribute('width'), originalWidth);

  await page.evaluate(() => {
    URL.createObjectURL = window.o3OriginalCreateObjectURL;
    delete window.o3OriginalCreateObjectURL;
  });
  await openMenu('linear');
  const [download] = await Promise.all([page.waitForEvent('download'), item('Accept Update').click()]);
  const exported = await readFile(await download.path());
  const saved = JSON.parse(exported);
  assert.equal(saved.metadata.task2Hierarchy.entryByRegionId.linear, 'S2');
  assert.equal(saved.nodes.find(({ id }) => id === 'S1').regionId, null);
  await legend.waitFor({ state: 'hidden' });
  const newWidth = await region('linear').locator('.region-outline').getAttribute('width');
  assert.notEqual(newWidth, originalWidth);
  assert.equal(await page.locator('[data-eligibility]').count(), 0);
  await load(exported);

  await openMenu('branch');
  await item('Modify Submachine').click();
  await node('R').locator('rect').click();
  const disconnected = page.getByRole('status').filter({ hasText: 'not connected' });
  await disconnected.waitFor();
  await openMenu('branch');
  await item('Accept Update').click();
  await disconnected.and(page.locator('.error')).waitFor();
  await legend.waitFor();
  await openMenu('branch');
  await item('Reject Update').click();
  await legend.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('[data-eligibility], .modification-target').count(), 0);

  await openMenu('linear');
  await item('Modify Submachine').click();
  await legend.waitFor();
  await load(demo);
  await legend.waitFor({ state: 'hidden' });
  await openMenu('linear');
  await item('Collapse Region').click();
  await node('linear').locator('circle').click({ button: 'right' });
  assert.equal(await item('Modify Submachine').isDisabled(), true);
  await item('Expand Region').click();
  await region('linear').waitFor();

  await openMenu('linear');
  await item('Create Nested Submachine').click();
  const innerRegion = page.locator('[data-region-id]:not([data-region-id="linear"]):not([data-region-id="branch"])');
  const innerId = await innerRegion.getAttribute('data-region-id');
  assert.ok(innerId);

  await openMenu('linear');
  await item('Modify Submachine').click();
  assert.equal(await page.locator('.modification-target').getAttribute('data-region-id'), 'linear');
  await state('S5', 'fixed');
  await openMenu('linear');
  await item('Reject Update').click();
  await legend.waitFor({ state: 'hidden' });

  await openMenu(innerId);
  await item('Modify Submachine').click();
  assert.equal(await page.locator('.modification-target').getAttribute('data-region-id'), innerId);
  await state('S5', 'removable');
  await node('S5').locator('rect').click();
  await state('S5', 'addable');
  await openMenu(innerId);
  const [nestedDownload] = await Promise.all([page.waitForEvent('download'), item('Accept Update').click()]);
  const nestedExport = await readFile(await nestedDownload.path());
  const nestedSaved = JSON.parse(nestedExport);
  assert.equal(nestedSaved.regions.find(({ id }) => id === innerId).parentId, 'linear');
  assert.equal(nestedSaved.metadata.task2Hierarchy.entryByRegionId[innerId], 'S1');
  assert.equal(nestedSaved.metadata.task2Hierarchy.entryByRegionId.linear, 'S1');
  assert.equal(nestedSaved.nodes.find(({ id }) => id === 'S5').regionId, 'linear');
  assert.equal(nestedSaved.nodes.find(({ id }) => id === 'S4').regionId, innerId);
  await legend.waitFor({ state: 'hidden' });

  await load(nestedExport);
  await page.getByRole('status').filter({ hasText: '載入儲存檔完成。' }).waitFor();
  await region('linear').waitFor();
  await region(innerId).waitFor();
  console.log('O3 browser demo passed: eligibility, export failure/retry, Accept, Reject, reopening, and nested regions.');
} finally {
  await browser?.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
