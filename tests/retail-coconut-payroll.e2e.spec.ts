import {expect, test, type Page} from '@playwright/test';

async function openSection(page: Page, name: string) {
  const menu = page.getByRole('navigation', {name: 'Coconut workspace'});
  if (!(await menu.isVisible())) {
    await page.getByRole('button', {name: 'Menu', exact: true}).click();
  }
  await menu.getByRole('button').filter({hasText: name}).click();
  await expect(page.getByRole('heading', {name, exact: true})).toBeVisible();
}

function drawerCash(page: Page) {
  return page.locator('#v .card').filter({
    has: page.getByText('Cash in drawer now', {exact: true}),
  }).locator('.big');
}

function netProfitToday(page: Page) {
  return page.locator('#v .st').filter({
    has: page.getByText('Net profit today', {exact: true}),
  }).locator('b');
}

async function recordDrawerMovement(page: Page, details: {
  action: string; amount: string; reason: string; note: string; depositType?: string; checkRequiredReason?: boolean;
}) {
  await page.getByRole('button', {name: details.action, exact: true}).click();
  const wizard = page.locator('.md');
  const next = wizard.getByRole('button', {name: 'Next →', exact: true});
  const reason = wizard.getByLabel('Reason', {exact: true});
  await wizard.getByLabel('Amount (Rs.)', {exact: true}).fill(details.amount);
  await next.click();
  if (details.checkRequiredReason) {
    await next.click();
    await expect(page.locator('#msg')).toContainText(/reason.*required|enter.*reason/i);
    await expect(reason).toBeVisible();
  }
  await reason.fill(details.reason);
  await wizard.getByLabel('Note (optional)', {exact: true}).fill(details.note);
  await next.click();
  if (details.depositType) {
    await wizard.getByRole('button', {name: new RegExp('^' + details.depositType)}).click();
  }
  await wizard.getByRole('button', {name: 'Confirm', exact: true}).click();
  await expect(wizard).toBeHidden();
}

test('Coconut settles wages, shows payroll in Accounting, and records drawer movements with reasons and notes', async ({page}) => {
  await page.clock.setFixedTime(new Date('2026-12-12T10:00:00+05:30'));
  await page.goto('/coconut.html?demo=1');
  await openSection(page, 'Cash drawer');
  await recordDrawerMovement(page, {
    action: 'Deposit cash', amount: '2000', reason: 'Opening float', note: 'Counted at register',
    depositType: 'Drawer cash only',
  });
  await expect(drawerCash(page)).toHaveText('Rs. 2,000.00');

  await openSection(page, 'Staff & payroll');
  await page.getByRole('button', {name: '+ Add staff', exact: true}).click();
  const wizard = page.locator('.md');
  const next = wizard.getByRole('button', {name: 'Next →', exact: true});
  await wizard.getByLabel('Name', {exact: true}).fill('Coconut payroll worker');
  await next.click();
  await wizard.getByLabel('Rs. per day worked', {exact: true}).fill('750.50');
  await next.click();
  await wizard.getByLabel('Rs. per coconut husked', {exact: true}).fill('0');
  await next.click();
  await wizard.getByRole('button', {name: 'Save', exact: true}).click();
  const worker = page.locator('#v .card').filter({
    has: page.getByText('Coconut payroll worker', {exact: true}),
  });
  await worker.getByRole('button', {name: 'Mark present', exact: true}).click();
  await expect(worker.locator('.big')).toHaveText('Rs. 750.50');

  await openSection(page, 'Accounting');
  const payroll = page.getByRole('region', {name: 'Staff payroll', exact: true});
  const cashDetails = payroll.locator('.staff-cash-detail');
  await page.getByLabel('From', {exact: true}).fill('2026-12-11');
  await page.getByLabel('To', {exact: true}).fill('2026-12-11');
  await expect(cashDetails).toContainText('Rs. 750.50');

  await payroll.getByRole('button', {name: 'Pay part', exact: true}).click();
  await wizard.getByLabel('Amount (Rs.)', {exact: true}).fill('200.25');
  await next.click();
  await wizard.getByRole('button', {name: 'Pay now', exact: true}).click();
  await expect(cashDetails).toContainText('Rs. 550.25');
  await expect(cashDetails).toContainText('Rs. 1,799.75');

  await payroll.getByRole('button', {name: 'Settle balance', exact: true}).click();
  await expect(wizard.getByText('Rs. 550.25', {exact: true})).toBeVisible();
  await wizard.getByRole('button', {name: 'Pay now', exact: true}).click();
  await expect(cashDetails).toContainText('Rs. 0.00');
  await expect(cashDetails).toContainText('Rs. 1,249.50');
  await expect(payroll.getByRole('button', {name: 'Settle balance', exact: true})).toHaveCount(0);

  await page.getByLabel('From', {exact: true}).fill('2026-12-12');
  await page.getByLabel('To', {exact: true}).fill('2026-12-12');
  await expect(payroll.getByRole('row', {name: /Coconut payroll worker/}).getByRole('cell')).toHaveText([
    'Coconut payroll worker', '750.50', '750.50', '0.00', '0.00',
  ]);
  const expenses = page.getByRole('row').filter({hasText: 'Wages – Coconut payroll worker'});
  await expect(expenses).toHaveCount(2);
  await expect(expenses.filter({hasText: '200.25'})).toBeVisible();
  await expect(expenses.filter({hasText: '550.25'})).toBeVisible();

  await openSection(page, 'Cash drawer');
  await expect(drawerCash(page)).toHaveText('Rs. 1,249.50');
  await expect(netProfitToday(page)).toHaveText('Rs. -750.50');
  await recordDrawerMovement(page, {
    action: 'Withdraw cash', amount: '100', reason: 'Bank deposit', note: 'Envelope B14', checkRequiredReason: true,
  });
  await expect(drawerCash(page)).toHaveText('Rs. 1,149.50');
  await expect(netProfitToday(page)).toHaveText('Rs. -750.50');
  await recordDrawerMovement(page, {
    action: 'Withdraw from profit', amount: '50.25', reason: 'Owner withdrawal', note: 'Approved in cash book',
  });
  await expect(drawerCash(page)).toHaveText('Rs. 1,099.25');
  await expect(netProfitToday(page)).toHaveText('Rs. -800.75');

  await page.reload();
  await openSection(page, 'Cash drawer');
  await expect(drawerCash(page)).toHaveText('Rs. 1,099.25');
  const deposit = page.getByRole('row').filter({hasText: 'Opening float'});
  await expect(deposit).toContainText('Counted at register');
  await expect(deposit).toContainText('Deposit');
  const cashWithdrawal = page.getByRole('row').filter({hasText: 'Bank deposit'});
  await expect(cashWithdrawal).toContainText('Envelope B14');
  await expect(cashWithdrawal).toContainText('Cash withdrawal');
  const profitWithdrawal = page.getByRole('row').filter({hasText: 'Owner withdrawal'});
  await expect(profitWithdrawal).toContainText('Approved in cash book');
  await expect(profitWithdrawal).toContainText('Profit withdrawal');

  await openSection(page, 'Accounting');
  await payroll.getByRole('button', {name: 'Pay advance', exact: true}).click();
  await wizard.getByLabel('Amount (Rs.)', {exact: true}).fill('150');
  await next.click();
  await wizard.getByRole('button', {name: 'Pay now', exact: true}).click();
  await expect(cashDetails).toContainText('Current advance');
  await expect(cashDetails).toContainText('Rs. 150.00');
  await expect(page.getByRole('row').filter({hasText: 'Advance – Coconut payroll worker'})).toContainText('150.00');
  await openSection(page, 'Cash drawer');
  await expect(drawerCash(page)).toHaveText('Rs. 949.25');
});
