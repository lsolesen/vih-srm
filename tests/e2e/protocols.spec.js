import { expect, test } from '@playwright/test';

test('trappetest (Max), Wingate (INSTANT) og Import-kalibrering kører uden fejl', async ({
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

  // 1) Trappetest (Max)
  await page.locator('#tabStep').click();
  await page.locator('#stepPurpose').selectOption('MAX');
  await page.locator('#stepToggleBtn').click();
  await expect(page.locator('#nextStageBtn')).toBeEnabled();
  await page.waitForTimeout(800);
  await page.locator('#nextStageBtn').click();
  await page.waitForTimeout(800);
  await page.locator('#stepToggleBtn').click();
  await expect(page.locator('#liveResultBanner')).toBeVisible();
  await expect(page.locator('#liveResultGrid')).toContainText(/Wmax/i);

  // 2) Wingate (INSTANT start + hurtig afbrydelse)
  await page.locator('#tabPerf').click();
  await page.locator('#subTabWingate').click();
  await page.locator('#wgStartMode').selectOption('INSTANT');
  await page.locator('#startWingateBtn').click();
  await expect(page.locator('#abortPerfBtn')).toBeVisible();
  await page.waitForTimeout(800);
  await page.locator('#abortPerfBtn').click();

  // 3) Import-fane: indlæs kalibreringsskabelon
  await page.locator('#tabImport').click();
  await page.locator('#loadCalManualBtn').click();
  await expect(page.locator('#panelImport')).toContainText(/Kalibrering/i);

  expect(errors).toEqual([]);
});
