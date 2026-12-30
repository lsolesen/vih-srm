import { expect, test } from '@playwright/test';

test('cockpit loader uden konsolfejl, afvikler Simulator i ERG og åbner Sky-arkiv under Tests', async ({
  page,
}) => {
  /** @type {string[]} */
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });

  await page.goto('/?sim=1');
  await expect(page).toHaveTitle(/SRM Ergometer Lab/i);
  await expect(page.locator('#mWatt')).toBeVisible();
  await expect(page.locator('#ergDeadbandSelect')).toHaveValue('5');

  // Start Simulator og bekræft at live-watt stiger over 50 W uden JS-fejl
  await page.locator('#simBtn').click();
  await expect(page.locator('#connActiveGroup')).toBeVisible();
  await expect
    .poll(async () => Number(await page.locator('#mWatt').textContent()), { timeout: 5000 })
    .toBeGreaterThan(50);

  // Skift til Gemte Tests og verificér at Skolens Sky-arkiv panelet er monteret
  await page.locator('#navTestsBtn').click();
  await expect(page.locator('#viewTests')).toBeVisible();
  await expect(page.locator('#schoolCloudArchiveBox')).toBeVisible();

  expect(errors).toEqual([]);
});
