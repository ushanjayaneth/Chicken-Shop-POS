import {expect, test} from '@playwright/test';

test.use({serviceWorkers: 'allow'});

const apps = [
  {name: 'Shop', start: '/', manifest: '/manifest.webmanifest', title: /Mr\. Chicken House · Retail workspace/},
  {name: 'Coconut', start: '/coconut.html', manifest: '/coconut.webmanifest', title: /Coconut Retail Workspace/},
];

for (const app of apps) {
  test(`${app.name} installed start page opens in a new window offline`, async ({page, context}) => {
    await page.goto(app.start);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', app.manifest);
    const manifestResponse = await page.request.get(new URL(app.manifest, page.url()).href);
    expect(manifestResponse.ok()).toBe(true);
    expect(await manifestResponse.json()).toMatchObject({id: app.start, start_url: app.start, display: 'standalone'});
    await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);

    await page.close();
    await context.setOffline(true);
    const launched = await context.newPage();
    const startResponse = await launched.goto(app.start);
    expect(startResponse?.fromServiceWorker()).toBe(true);
    await expect(launched).toHaveTitle(app.title);

    // A home-screen shortcut can add parameters to the same static entry page.
    const shortcutResponse = await launched.goto(`${app.start}?demo=1&shortcut=home`);
    expect(shortcutResponse?.fromServiceWorker()).toBe(true);
    await expect(launched.getByRole('heading', {name: /^Point of sale\.?$/i})).toBeVisible();
    expect(await launched.evaluate(async () => {
      try {
        const response = await fetch('/api/offline-access?nonce=offline-launch-test');
        return response.status;
      } catch {
        return null;
      }
    })).toBeNull();
  });
}
