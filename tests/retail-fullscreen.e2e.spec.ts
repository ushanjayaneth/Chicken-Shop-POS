import {devices, expect, test, type Page} from '@playwright/test';

const workspaces = [
  {name: 'Shop', url: '/?demo=1', shell: '.pos-heading, .catalog, .mobile-cart-button', order: '.order-panel', product: '.product-card', nativeAvailable: false},
  {name: 'Coconut', url: '/coconut.html?demo=1', shell: '.side, .pos-hero, .pos-controls', order: '#cart', product: '.tile', nativeAvailable: true},
];

async function expectCentered(page: Page, selector: string, minimumGutter: number) {
  await expect.poll(() => page.locator(selector).evaluateAll((elements, gutter) => {
    if (!elements.length) return ['No matching elements'];
    return elements.flatMap(element => {
      const {left, right, width} = element.getBoundingClientRect();
      const rightGutter = document.documentElement.clientWidth - right;
      if (width > 0 && left >= gutter && rightGutter >= gutter && Math.abs(left - rightGutter) <= 2) return [];
      return [{element: element.id || element.className, left, rightGutter, width}];
    });
  }, minimumGutter), `${selector} should fit the phone with balanced side gutters`).toEqual([]);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
}

async function openPhoneWorkspace(page: Page, url: string) {
  await page.goto(url);
  if (url.startsWith('/coconut.html')) {
    await page.getByRole('button', {name: 'Menu', exact: true}).tap();
    await page.getByRole('navigation', {name: 'Coconut workspace'}).getByRole('button', {name: 'Point of sale'}).tap();
  }
}

for (const {name, url, shell, order, product, nativeAvailable} of workspaces) {
  test(`${name} enters and exits browser fullscreen from the toolbar`, async ({page}) => {
    await page.goto(url);

    const enter = page.getByRole('button', {name: 'Enter full screen', exact: true});
    const exit = page.getByRole('button', {name: 'Exit full screen', exact: true});
    const isFullscreen = () => page.evaluate(() => document.fullscreenElement === document.documentElement);

    await enter.click();
    await expect.poll(isFullscreen).toBe(true);
    await expect(exit).toBeVisible();

    await exit.click();
    await expect.poll(isFullscreen).toBe(false);
    await expect(enter).toBeVisible();

    await enter.click();
    await expect.poll(isFullscreen).toBe(true);
    // Exercise native exits independently of the app's exit button.
    await page.evaluate(() => document.exitFullscreen());
    await expect(enter).toBeVisible();
  });

  test(`${name} fits fullscreen on phones in portrait and landscape`, async ({browser, baseURL}) => {
    const context = await browser.newContext({...devices['iPhone 13'], baseURL, serviceWorkers: 'block'});
    try {
      const page = await context.newPage();
      await page.addInitScript(hasNativeApi => {
        // Exercise both unavailable and rejected native fullscreen without an installed PWA.
        Object.defineProperty(document, 'fullscreenEnabled', {value: hasNativeApi});
        Object.defineProperty(document, 'webkitFullscreenEnabled', {value: false});
        Object.defineProperty(Element.prototype, 'requestFullscreen', {
          value: () => Promise.reject(new Error('Native fullscreen is unavailable in this browser view.')),
        });
      }, nativeAvailable);
      await openPhoneWorkspace(page, url);

      const root = page.locator('html');
      const enter = page.getByRole('button', {name: 'Enter full screen', exact: true});
      const exit = page.getByRole('button', {name: 'Exit full screen', exact: true});
      await expect(enter).toBeInViewport();
      await enter.tap();
      await expect(root).toHaveAttribute('data-fullscreen', 'fitted');
      await expect(exit).toBeInViewport();
      await expectCentered(page, shell, 8);

      await page.setViewportSize({width: 320, height: 740});
      await expectCentered(page, shell, 8);

      await page.setViewportSize({width: 844, height: 390});
      // Playwright has no hardware cutout, so model a landscape notch on just the left.
      await root.evaluate(element => {
        element.style.setProperty('--safe-left', '40px');
        element.style.setProperty('--shop-safe-inline', '40px');
      });
      await expectCentered(page, shell, 39);
      if (name === 'Shop') await page.getByRole('button', {name: /^View order/}).tap();
      await expectCentered(page, order, 39);
      if (name === 'Shop') await page.getByRole('button', {name: 'Close order', exact: true}).tap();

      await exit.tap();
      await expect(root).not.toHaveAttribute('data-fullscreen', 'fitted');
      await expect(enter).toBeInViewport();
    } finally {
      await context.close();
    }
  });

  test(`${name} keeps the product catalog scrollable in native mobile fullscreen`, async ({browser, browserName, baseURL}) => {
    test.skip(browserName !== 'chromium', 'Headless WebKit does not simulate native phone fullscreen.');
    const context = await browser.newContext({...devices['Pixel 7'], baseURL, serviceWorkers: 'block'});
    try {
      const page = await context.newPage();
      await openPhoneWorkspace(page, url);
      await page.getByRole('button', {name: 'Enter full screen', exact: true}).tap();
      await expect.poll(() => page.evaluate(() => document.fullscreenElement === document.documentElement)).toBe(true);
      await expectCentered(page, shell, 8);
      const lastProduct = page.locator(product).last();
      await expect(lastProduct).not.toBeInViewport();
      await lastProduct.scrollIntoViewIfNeeded();
      await expect(lastProduct).toBeInViewport();
      await page.getByRole('button', {name: 'Exit full screen', exact: true}).tap();
      await expect.poll(() => page.evaluate(() => document.fullscreenElement)).toBeNull();
    } finally {
      await context.close();
    }
  });
}
