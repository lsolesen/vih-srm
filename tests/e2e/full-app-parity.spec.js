import { expect, test } from '@playwright/test';

/**
 * @param {import('@playwright/test').Page} page
 * @param {string} selector
 */
async function canvasHasPixels(page, selector) {
  return page.evaluate((sel) => {
    const c = document.querySelector(sel);
    if (!(c instanceof HTMLCanvasElement)) return false;
    const ctx = c.getContext('2d');
    if (!ctx || c.width === 0 || c.height === 0) return false;
    const { data } = ctx.getImageData(0, 0, c.width, c.height);
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 0) return true;
    }
    return false;
  }, selector);
}

test('fuld app-paritet: trappegraf, rider-mode, QC-skuffe, genveje og backup-panel', async ({
  page,
}) => {
  /** @type {string[]} */
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/');

  // 1. Trappe-fane tegner #stepCanvas ved preview
  await page.locator('#tabStep').click();
  await page.locator('#stepPreviewBtn').click();
  await expect.poll(() => canvasHasPixels(page, '#stepCanvas'), { timeout: 5000 }).toBe(true);

  // 2. QC-skuffe kan åbnes og lukkes
  await page.locator('#qcToggleHeader').click();
  await expect(page.locator('#qcBody')).toBeVisible();
  await page.locator('#closeQcDrawerBtn').click();

  // 3. Lyd-toggle og Rider-mode
  await page.locator('#soundToggleBtn').click();
  await page.locator('#riderModeBtn').click();
  await expect(page.locator('#exitRiderBtn')).toBeVisible();
  await page.locator('#exitRiderBtn').click();

  // 4. Tastaturgenvej (Pil Op øger mål-watt i ERG)
  await page.locator('#tabErg').click();
  const beforeTarget = Number(await page.locator('#mTarget').textContent());
  await page.keyboard.press('ArrowUp');
  await expect
    .poll(async () => Number(await page.locator('#mTarget').textContent()), { timeout: 3000 })
    .toBeGreaterThan(beforeTarget);

  // 5. Indstillinger -> Backup-fane
  await page.locator('#settingsBtn').click();
  await page.locator('#sTabBackup').click();
  await expect(page.locator('#exportBackupBtn')).toBeVisible();
  await expect(page.locator('#importBackupTriggerBtn')).toBeVisible();
  await page.locator('#closeSettingsBtn').click();

  expect(errors).toEqual([]);
});
