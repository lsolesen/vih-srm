import { expect, test } from '@playwright/test';

/**
 * Tjekker om et canvas faktisk har mindst én synlig (ikke-transparent) pixel tegnet.
 * @param {import('@playwright/test').Page} page
 * @param {string} selector
 */
async function canvasHasPaintedPixels(page, selector) {
  return page.evaluate((sel) => {
    const canvas = document.querySelector(sel);
    if (!(canvas instanceof HTMLCanvasElement)) return false;
    const ctx = canvas.getContext('2d');
    if (!ctx || canvas.width === 0 || canvas.height === 0) return false;
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] > 0) return true;
    }
    return false;
  }, selector);
}

test('live-graf tegnes ved opstart, og ERG, Ro-bånd, Manuel/Fri, W/kg, tema og indstillinger virker', async ({
  page,
}) => {
  /** @type {string[]} */
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?sim=1');

  // 1. Live-grafen skal være tegnet op allerede ved opstart (akser, mål-watt og Ro-bånd)
  await expect.poll(() => canvasHasPaintedPixels(page, '#chart'), { timeout: 5000 }).toBe(true);

  // 2. ERG mål-watt, Opvarm, Nedkøl og Ro-bånd
  await page.locator('#manualWatt').fill('200');
  await page.locator('#applyWattBtn').click();
  await expect(page.locator('#mTarget')).toHaveText('200');

  await page.locator('#warmupBtn').click();
  await expect(page.locator('#mTarget')).toHaveText('75');

  await page.locator('#cooldownBtn').click();
  await expect(page.locator('#mTarget')).toHaveText('50');

  const deadbandSelect = page.locator('#ergDeadbandSelect');
  await deadbandSelect.selectOption({ index: 0 });
  await expect(page.locator('#ergDeadbandInfo')).not.toBeEmpty();

  // 3. Simulator + vægt/W/kg
  await page.locator('#athleteWeight').fill('80');
  await page.locator('#simBtn').click();
  await expect
    .poll(async () => Number(await page.locator('#mWatt').textContent()), { timeout: 5000 })
    .toBeGreaterThan(20);
  await expect
    .poll(async () => Number((await page.locator('#mWkg').textContent())?.replace(',', '.') || 0), {
      timeout: 5000,
    })
    .toBeGreaterThan(0.2);

  // 4. Manuel bremse og Fri / Open faner
  await page.locator('#tabManual').click();
  await expect(page.locator('#manualBrakeSlider')).toBeVisible();

  await page.locator('#tabFree').click();
  await expect(page.locator('#freeBrakeSlider')).toBeVisible();

  // 5. Tema-skift og Indstillinger-modal
  const initialTheme = await page.evaluate(
    () => document.documentElement.getAttribute('data-theme') || 'dark'
  );
  await page.locator('#themeToggleBtn').click();
  await expect
    .poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme') || 'dark'))
    .not.toBe(initialTheme);

  await page.locator('#settingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeVisible();
  await page.locator('#closeSettingsBtn').click();
  await expect(page.locator('#settingsModal')).toBeHidden();

  expect(errors).toEqual([]);
});
