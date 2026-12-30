import { expect, test } from '@playwright/test';

test('optagelse med markør, gem i IndexedDB og FIT/CSV/JSON eksport uden fejl', async ({
  page,
}) => {
  /** @type {string[]} */
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto('/?sim=1');
  await page.locator('#simBtn').click();
  await expect(page.locator('#connActiveGroup')).toBeVisible();

  await page.locator('#testNameInput').fill('E2E Optagelse Test');
  await page.locator('#recStartBtn').click();
  await expect(page.locator('#recStopBtn')).toBeEnabled();

  await expect
    .poll(async () => Number(await page.locator('#sampleCount').textContent()), { timeout: 6000 })
    .toBeGreaterThan(2);

  await page.locator('#addMarkerBtn').click();
  await expect(page.locator('#markerCount')).toHaveText('1');

  await page.locator('#recStopBtn').click();
  await expect(page.locator('#navTestCount')).toHaveText('1');

  await page.locator('#navTestsBtn').click();
  await expect(page.locator('#testsTableWrap')).toContainText('E2E Optagelse Test');

  await page.locator('#testsTableWrap button[data-action="open"]').first().click();
  await expect(page.locator('#selectedTestDetail')).toBeVisible();

  const [fitDl] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#detailExportFitBtn').click(),
  ]);
  expect(fitDl.suggestedFilename()).toMatch(/\.fit$/);

  const [csvDl] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#detailExportCsvBtn').click(),
  ]);
  expect(csvDl.suggestedFilename()).toMatch(/\.csv$/);

  const [jsonDl] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#detailExportJsonBtn').click(),
  ]);
  expect(jsonDl.suggestedFilename()).toMatch(/\.json$/);

  expect(errors).toEqual([]);
});
