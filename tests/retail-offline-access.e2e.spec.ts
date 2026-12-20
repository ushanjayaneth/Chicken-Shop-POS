import {expect, test} from '@playwright/test';
import {offlineAccessDuration} from '../shared/offline-access';

const start = new Date('2026-08-01T04:00:00Z');

for (const {name, path, readyButton} of [
  {name: 'Shop', path: '/?local=1', readyButton: 'Create your store'},
  {name: 'Coconut', path: '/coconut.html', readyButton: 'Open workspace'},
]) {
  test(`${name} locks after 35 offline days and requires a fresh server response`, async ({page, context}) => {
    await page.clock.setFixedTime(start);
    let validVerification = true;
    await page.route('**/api/offline-access?*', route => {
      const nonce = new URL(route.request().url()).searchParams.get('nonce');
      return route.fulfill({headers: {'Access-Control-Allow-Origin': '*'}, json: {
        nonce: validVerification ? nonce : 'different-response',
        checkedAt: start.getTime(),
        expiresAt: start.getTime() + offlineAccessDuration,
      }});
    });
    await page.route('**/api/cloud?*', route => route.fulfill({json: {configured: true, authenticated: false}}));
    await page.goto(path);

    const ready = page.getByRole('button', {name: readyButton, exact: true});
    const lock = page.getByRole('heading', {name: 'Workspace locked', exact: true});
    const retry = page.getByRole('button', {name: 'Check connection', exact: true});
    await expect(ready).toBeVisible();

    await context.setOffline(true);
    await page.clock.setFixedTime(start.getTime() + offlineAccessDuration - 1_000);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(ready).toBeVisible();
    await expect(lock).toHaveCount(0);

    await page.clock.setFixedTime(start.getTime() + offlineAccessDuration);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(lock).toBeVisible();
    await expect(page.getByText('Offline', {exact: true})).toBeVisible();
    await expect(ready).toBeHidden();
    await retry.click();
    await expect(lock).toBeVisible();

    validVerification = false;
    await context.setOffline(false);
    await retry.click();
    await expect(retry).toBeEnabled();
    await expect(lock).toBeVisible();
    await page.reload();
    await expect(lock).toBeVisible();

    validVerification = true;
    await retry.click();
    await expect(lock).toHaveCount(0);
    await expect(ready).toBeVisible();
  });
}
