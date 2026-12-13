import {expect, test} from '@playwright/test';

test('Shop drawer records deposits, cash withdrawals and profit withdrawals with reasons and notes', async ({page}) => {
  await page.goto('/?demo=1');
  const finance = page.getByRole('navigation', {name: 'Main navigation'})
    .getByRole('button', {name: /^Day end & expenses/});
  await finance.click();
  const drawer = page.getByRole('region', {name: 'Cash drawer movements', exact: true});
  const cases = [
    {title: 'Deposit cash', submit: 'Record deposit', amount: '1500', reason: 'Add change', note: 'Mixed small notes'},
    {title: 'Withdraw cash', submit: 'Record withdrawal', amount: '250', reason: 'Bank deposit', note: 'Cash bag 17'},
    {title: 'Withdraw from profit', submit: 'Record profit withdrawal', amount: '180', reason: 'Owner drawing', note: 'Monthly withdrawal'},
  ];

  for (const entry of cases) {
    await drawer.getByRole('button', {name: entry.title, exact: true}).click();
    const dialog = page.getByRole('dialog', {name: entry.title, exact: true});
    await dialog.getByLabel('Amount (LKR)', {exact: true}).fill(entry.amount);
    if (entry.title === 'Deposit cash') {
      await dialog.getByLabel('Reason', {exact: true}).fill('   ');
      await dialog.getByRole('button', {name: entry.submit, exact: true}).click();
      await expect(dialog.getByRole('alert')).toContainText('Enter the reason');
    }
    await dialog.getByLabel('Reason', {exact: true}).fill(entry.reason);
    await dialog.getByLabel('Note (optional)', {exact: true}).fill(entry.note);
    await dialog.getByRole('button', {name: entry.submit, exact: true}).click();
    await expect(dialog).toHaveCount(0);
    await expect(drawer.getByRole('row').filter({hasText: entry.reason})).toContainText(entry.note);
  }

  await expect(drawer.getByText('Expected drawer cash', {exact: false})).toContainText('Rs. 1,070.00');
  await expect(drawer.getByRole('row').filter({hasText: 'Owner drawing'})).toContainText('Profit withdrawal');
  await expect(page.getByLabel('Profit withdrawals', {exact: true})).toContainText('Rs. 180.00');

  await page.goto('/?demo=1');
  await finance.click();
  await expect(drawer.getByRole('row').filter({hasText: 'Owner drawing'})).toContainText('Monthly withdrawal');
  await expect(drawer.getByText('Expected drawer cash', {exact: false})).toContainText('Rs. 1,070.00');
});
