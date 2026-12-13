import {expect, test} from '@playwright/test';

test('Shop accounting pays advances and salary installments from drawer cash', async ({page}) => {
  await page.goto('/?demo=1');
  const navigation = page.getByRole('navigation', {name:'Main navigation'});
  await navigation.getByRole('button', {name:/^Staff & payroll/}).click();
  await page.getByRole('button', {name:'Add employee', exact:true}).click();
  const employee = page.getByRole('dialog', {name:'Add employee', exact:true});
  await employee.getByLabel('Employee name', {exact:true}).fill('Accounting Staff Person');
  await employee.getByLabel('Monthly salary (LKR)', {exact:true}).fill('1000');
  await employee.getByRole('button', {name:'Save employee', exact:true}).click();
  await expect(employee).toHaveCount(0);

  const finance = navigation.getByRole('button', {name:/^Day end & expenses/});
  await finance.click();
  const drawer = page.getByRole('region', {name:'Cash drawer movements', exact:true});
  await drawer.getByRole('button', {name:'Deposit cash', exact:true}).click();
  const deposit = page.getByRole('dialog', {name:'Deposit cash', exact:true});
  await deposit.getByLabel('Amount (LKR)', {exact:true}).fill('2000');
  await deposit.getByLabel('Reason', {exact:true}).fill('Fund payroll');
  await deposit.getByRole('button', {name:'Record deposit', exact:true}).click();
  await expect(deposit).toHaveCount(0);

  const payments = page.getByRole('group', {name:'Staff cash payments'});
  await payments.getByRole('combobox', {name:'Employee', exact:true}).selectOption({label:'Accounting Staff Person'});
  await payments.getByRole('button', {name:'Give advance', exact:true}).click();
  const advance = page.getByRole('dialog', {name:'Give salary advance', exact:true});
  await expect(advance.getByLabel('Staff payment method', {exact:true})).toHaveCount(0);
  await advance.getByLabel('Amount (LKR)', {exact:true}).fill('150');
  await advance.getByRole('button', {name:'Record account entry', exact:true}).click();
  await expect(advance).toHaveCount(0);
  await expect(payments).toContainText('1,850.00');
  await expect(payments).toContainText('150.00');

  await payments.getByRole('button', {name:'Pay salary', exact:true}).click();
  const salary = page.getByRole('dialog', {name:'Pay monthly salary', exact:true});
  await salary.getByLabel(/^Advance recovery/).fill('150');
  await salary.getByLabel('Pay now (LKR)', {exact:true}).fill('200');
  await salary.getByRole('button', {name:'Confirm salary payment', exact:true}).click();
  await expect(salary).toHaveCount(0);
  await expect(payments).toContainText('1,650.00');
  await expect(payments).toContainText('650.00');

  await payments.getByRole('button', {name:'Pay part', exact:true}).click();
  const part = page.getByRole('dialog', {name:'Pay part of salary', exact:true});
  await part.getByLabel('Payment amount (LKR)', {exact:true}).fill('250');
  await part.getByRole('button', {name:'Record payment', exact:true}).click();
  await expect(part).toHaveCount(0);
  await expect(payments).toContainText('1,400.00');

  await payments.getByRole('button', {name:'Settle balance', exact:true}).click();
  const settle = page.getByRole('dialog', {name:'Settle salary balance', exact:true});
  await expect(settle.getByLabel('Payment amount (LKR)', {exact:true})).toHaveValue('400');
  await settle.getByRole('button', {name:'Record payment', exact:true}).click();
  await expect(settle).toHaveCount(0);
  await expect(payments.getByRole('button', {name:'Pay part', exact:true})).toHaveCount(0);
  await expect(drawer.getByText('Expected drawer cash', {exact:false})).toContainText('1,000.00');

  await page.reload();
  await finance.click();
  await expect(drawer.getByText('Expected drawer cash', {exact:false})).toContainText('1,000.00');
  const staffRow = page.getByRole('region', {name:'Employee wages'}).getByRole('row').filter({hasText:'Accounting Staff Person'});
  await expect(staffRow.getByRole('cell').last()).toContainText('0.00');
});
