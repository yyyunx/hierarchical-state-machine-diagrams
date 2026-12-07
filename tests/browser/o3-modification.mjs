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
  const activeOutline = page.locator('.region-outline-active');
  const assertActive = async (id) => {
    await region(id).locator('.region-outline-active').waitFor();
    assert.equal(await activeOutline.count(), 1);
  };
  const boundaryGeometry = (id) => region(id).locator('.region-outline, .region-hit')
    .evaluateAll((shapes) => shapes.map((shape) =>
      ['x', 'y', 'width', 'height', 'rx'].map((attribute) => Number(shape.getAttribute(attribute))),
    ));
  const stroke = (id) => region(id).locator('.region-outline')
    .evaluate((outline) => getComputedStyle(outline).stroke);
  const fill = (id) => node(id).locator('rect').evaluate((rect) => getComputedStyle(rect).fill);
  const state = (id, value) => page
    .locator(`[data-node-id="${id}"][data-eligibility="${value}"]`)
    .waitFor();
  const load = (buffer) => page.getByLabel('Load Saved JSON', { exact: true })
    .setInputFiles({ name: 'demo.json', mimeType: 'application/json', buffer });

  await load(demo);
  await region('linear').waitFor();
  const originalGeometry = await boundaryGeometry('linear');
  const originalStroke = await stroke('linear');
  const branchStroke = await stroke('branch');
  const unavailableFill = await fill('X');
  await region('linear').locator('.region-hit').click({ button: 'right', position: { x: 0, y: 50 } });
  await item('Modify Submachine').click();
  await legend.waitFor();
  await assertActive('linear');
  assert.notEqual(await stroke('linear'), originalStroke);
  assert.equal(await stroke('branch'), branchStroke);
  assert.deepEqual(await boundaryGeometry('linear'), originalGeometry);
  await state('S5', 'removable');
  await state('S3', 'fixed');
  await state('X', 'unavailable');
  const removableFill = await fill('S5');
  const fixedFill = await fill('S3');
  assert.equal(await fill('X'), unavailableFill);
  assert.equal(await page.getByRole('button', { name: 'Auto Layout / Reset Layout' }).isDisabled(), true);

  await node('S5').locator('rect').click();
  await state('S5', 'addable');
  await state('S4', 'removable');
  assert.equal(new Set([removableFill, fixedFill, unavailableFill, await fill('S5')]).size, 4);
  assert.deepEqual(await boundaryGeometry('linear'), originalGeometry);
  const [manualDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save JSON', exact: true }).click(),
  ]);
  const manualSave = JSON.parse(await readFile(await manualDownload.path()));
  assert.equal(manualSave.nodes.find(({ id }) => id === 'S5').regionId, 'linear');
  await state('S5', 'addable');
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
  await assertActive('linear');
  assert.deepEqual(await boundaryGeometry('linear'), originalGeometry);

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
  const acceptedGeometry = await boundaryGeometry('linear');
  assert.notDeepEqual(acceptedGeometry, originalGeometry);
  assert.deepEqual(acceptedGeometry[0], acceptedGeometry[1]);
  assert.equal(await stroke('linear'), originalStroke);
  assert.equal(await page.locator('[data-eligibility]').count(), 0);
  await load(exported);
  await page.getByRole('status').filter({ hasText: '載入儲存檔完成。' }).waitFor();
  assert.deepEqual(await boundaryGeometry('linear'), acceptedGeometry);

  const branchGeometry = await boundaryGeometry('branch');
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
  assert.equal(await page.locator('[data-eligibility], .region-outline-active').count(), 0);
  assert.deepEqual(await boundaryGeometry('branch'), branchGeometry);
  assert.equal(await stroke('branch'), branchStroke);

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
  await assertActive('linear');
  await state('S5', 'fixed');
  await openMenu('linear');
  await item('Reject Update').click();
  await legend.waitFor({ state: 'hidden' });

  await openMenu(innerId);
  await item('Modify Submachine').click();
  await assertActive(innerId);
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

  const hit = region('linear').locator('.region-hit');
  const fullSize = await hit.boundingBox();
  assert.ok(fullSize);
  await page.mouse.move(fullSize.x, fullSize.y + fullSize.height / 2);
  await page.mouse.wheel(0, 1400);
  const scaledBoundary = page.locator('svg.diagram-canvas > g[transform*="scale(0.2)"]');
  await scaledBoundary.waitFor();
  const zoomed = await hit.evaluate((shape) => {
    const box = shape.getBBox();
    const point = new DOMPoint(box.x, box.y + box.height / 2).matrixTransform(shape.getScreenCTM());
    const target = document.elementFromPoint(point.x, point.y);
    return { x: point.x, y: point.y, isBoundary: target === shape, target: target?.outerHTML.slice(0, 160) };
  });
  assert.ok(zoomed.isBoundary, JSON.stringify(zoomed));
  await page.mouse.click(zoomed.x, zoomed.y, { button: 'right' });
  await item('Modify Submachine').click();
  await assertActive('linear');
  await page.mouse.click(zoomed.x, zoomed.y, { button: 'right' });
  await item('Reject Update').click();
  await legend.waitFor({ state: 'hidden' });

  console.log('O1/O3 browser demo passed: boundary hit and highlighting, eligibility, geometry, Accept/Reject, save/reopen, nested regions, and a low-zoom hit.');
} finally {
  await browser?.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
