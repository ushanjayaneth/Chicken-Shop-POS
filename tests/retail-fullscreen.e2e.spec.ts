import {expect, test} from '@playwright/test';

const workspaces = [
  {name: 'Shop', url: '/?demo=1'},
  {name: 'Coconut', url: '/coconut.html?demo=1'},
];

for (const {name, url} of workspaces) {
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
}
