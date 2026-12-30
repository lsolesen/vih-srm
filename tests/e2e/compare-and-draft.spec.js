import { expect, test } from '@playwright/test';

test('sammenligning af 2 tests og crash-draft gendannelse virker uden konsolfejl', async ({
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

  // Optag 2 korte tests
  for (const name of ['Sml Test A', 'Sml Test B']) {
    await page.locator('#testNameInput').fill(name);
    await page.locator('#recStartBtn').click();
    await expect
      .poll(async () => Number(await page.locator('#sampleCount').textContent()), { timeout: 6000 })
      .toBeGreaterThan(2);
    await page.locator('#recStopBtn').click();
  }

  await page.locator('#navTestsBtn').click();
  const checkboxes = page.locator('#testsTableWrap input[data-action="cmp"]');
  await expect(checkboxes).toHaveCount(2);
  await checkboxes.nth(0).check();
  await checkboxes.nth(1).check();
  await expect(page.locator('#compareTestsPanel')).toBeVisible();

  // Seed en crash-kladde i localStorage og verificér gendannelses-banner ved reload
  await page.evaluate(async () => {
    const t0 = Date.now() - 10000;
    const samples = Array.from({ length: 8 }, (_, i) => ({
      timestamp_ms: t0 + i * 1000,
      elapsed_s: i.toFixed(2),
      mode: 'ERG',
      target_watts: 160,
      watts: 160,
      watts_rolling: 160,
      w_per_kg: 2.0,
      cadence_est: 90,
      brake_0x23: 1550,
      comms_ok: true,
    }));
    await window.SRM.storage.saveActiveDraft({
      name: 'Gendannet Kladde',
      testType: 'GENERAL',
      athleteWeight: 80,
      createdAt: t0,
      durationS: 7,
      avgWatts: 160,
      peakWatts: 160,
      sampleCount: samples.length,
      qcStatus: 'OK',
      samples,
    });
  });

  await page.reload();
  await expect(page.locator('#draftBanner')).toBeVisible();
  await page.locator('#recoverDraftBtn').click();
  await expect(page.locator('#viewTests')).toBeVisible();
  await expect(page.locator('#testsTableWrap')).toContainText('Gendannet Kladde');

  expect(errors).toEqual([]);
});
