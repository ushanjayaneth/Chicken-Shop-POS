import {test,expect,type Page} from '@playwright/test';
import {readFileSync} from 'node:fs';
test.setTimeout(120000);
test.use({storageState:{cookies:[],origins:[]},serviceWorkers:'allow'});

async function setup(page:Page){
 await page.goto('/?local=1');await page.getByRole('button',{name:'Create your store',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Set up this device',exact:true});await dialog.getByLabel(/^Owner PIN/).fill('98765432');await dialog.getByLabel('Confirm owner PIN',{exact:true}).fill('98765432');await dialog.getByRole('checkbox').check();await dialog.getByRole('button',{name:'Create device workspace',exact:true}).click();await expect(page.getByRole('heading',{name:/Point of sale/,level:1})).toBeVisible();await expect(page.locator('.product-card')).toHaveCount(18);
}
async function nav(page:Page,name:string){const toggle=page.getByRole('button',{name:'Open navigation',exact:true});if(await toggle.isVisible()&&!await page.locator('.sidebar').evaluate(el=>el.classList.contains('mobile-open')))await toggle.click();await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:new RegExp('^'+name)}).click();}
async function cart(page:Page){const trigger=page.locator('.mobile-cart-button');if(await trigger.isVisible()&&!await page.locator('.order-panel').evaluate(el=>el.classList.contains('cart-open')))await trigger.click();}
async function keypad(page:Page,value:string){const dialog=page.getByRole('dialog',{name:'Item quantity',exact:true});await dialog.getByRole('button',{name:'Clear',exact:true}).click();for(const char of value)await dialog.getByRole('button',{name:char,exact:true}).click();await dialog.getByRole('button',{name:'Apply',exact:true}).click();}
async function cache(page:Page){const controlled=await page.evaluate(async()=>{const registration=await navigator.serviceWorker.ready;const worker=registration.active!;if(worker.state!=='activated')await new Promise<void>((resolve,reject)=>{worker.addEventListener('statechange',()=>{if(worker.state==='activated')resolve();if(worker.state==='redundant')reject(new Error('Offline worker could not activate.'));});});return Boolean(navigator.serviceWorker.controller);});if(!controlled)await page.reload();await page.waitForFunction(()=>Boolean(navigator.serviceWorker.controller));await expect(page.getByRole('heading',{name:/Point of sale/,level:1})).toBeVisible();}
async function records<T=any>(page:Page,kind:string):Promise<T[]>{return page.evaluate(kind=>new Promise<any[]>((resolve,reject)=>{const request=indexedDB.open('demo-mart-local-workspace-v1');request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result,tx=db.transaction('records'),rows=tx.objectStore('records').getAll();tx.oncomplete=()=>{db.close();resolve(rows.result.filter(row=>row.kind===kind).map(row=>row.value));};};}),kind);}

test('retail and wholesale toggle reprices a draft, survives hold/resume and saves a wholesale receipt',async({page})=>{
 await setup(page);await page.getByRole('button',{name:'Add Cream biscuits',exact:true}).click();await page.getByRole('button',{name:'Add one more Cream biscuits',exact:true}).click();await expect(page.locator('.order-total')).toContainText('360.00');
 await page.getByRole('group',{name:'Selling price mode'}).getByRole('button',{name:/Wholesale/}).click();await expect(page.locator('.order-total')).toContainText('338.40');await expect(page.getByRole('group',{name:'Selling price mode'}).getByRole('button',{name:/Wholesale/})).toHaveAttribute('aria-pressed','true');
 await page.getByRole('button',{name:/^Hold bill/}).click();const hold=page.getByRole('dialog',{name:'Hold bill',exact:true});await hold.getByLabel('Bill label',{exact:true}).fill('Wholesale order');await hold.getByRole('button',{name:'Hold bill',exact:true}).click();await nav(page,'Held bills');await page.getByRole('button',{name:/Resume bill/}).click();await expect(page.getByRole('heading',{name:/Point of sale/,level:1})).toBeVisible();await expect(page.locator('.order-total')).toContainText('338.40');
 await page.getByRole('button',{name:'Charge order',exact:true}).click();const payment=page.getByRole('dialog',{name:'Take payment',exact:true});await payment.getByRole('button',{name:'Confirm payment',exact:true}).click();const receipt=page.getByRole('dialog',{name:'Order receipt',exact:true});await expect(receipt).toContainText('Wholesale');await expect(receipt).toContainText('338.40');const saved=await records(page,'order');expect(saved).toHaveLength(1);expect(saved[0].priceMode).toBe('wholesale');expect(saved[0].total).toBe(33840);await receipt.getByRole('button',{name:'Close',exact:true}).click();await page.screenshot({path:'artifacts/retail-desktop.png',fullPage:true});
});

test('phone register adds a photo product and completes cash, card and QR payments entirely offline, then reopens without a PIN prompt',async({page,context})=>{
 await page.setViewportSize({width:390,height:844});await setup(page);await cache(page);await context.setOffline(true);
 await nav(page,'Products');await page.getByRole('button',{name:'Add product',exact:true}).click();const product=page.getByRole('dialog',{name:'Add product',exact:true});await product.getByLabel('Product name',{exact:true}).fill('Offline retail pack');await product.getByLabel('Selling price (LKR)',{exact:true}).fill('100');await product.getByLabel(/^Wholesale price/).fill('90');await product.getByLabel('Cost per unit (LKR)',{exact:true}).fill('60');await product.getByLabel('Opening stock quantity',{exact:true}).fill('5');await product.locator('input[type=file]').first().setInputFiles({name:'offline-photo.png',mimeType:'image/png',buffer:readFileSync('public/icons/app-icon-192.png')});await product.getByRole('button',{name:'Add product',exact:true}).click();await expect(product).toHaveCount(0);await nav(page,'Point of sale');
 for(const method of ['Cash','Card','QR / Bank']){await page.getByRole('button',{name:'Add Offline retail pack',exact:true}).click();await cart(page);const charge=page.getByRole('button',{name:'Charge order',exact:true});await charge.scrollIntoViewIfNeeded();await expect(charge).toBeInViewport();await charge.click();const payment=page.getByRole('dialog',{name:'Take payment',exact:true});await payment.getByRole('button',{name:method,exact:true}).click();if(method!=='Cash'){await payment.getByLabel('Terminal / bank reference',{exact:true}).fill('OFFLINE-TEST-'+method);await payment.getByRole('checkbox').check();}await payment.getByRole('button',{name:'Confirm payment',exact:true}).click();const receipt=page.getByRole('dialog',{name:'Order receipt',exact:true});await expect(receipt).toContainText('100.00');await receipt.getByRole('button',{name:'Close',exact:true}).click();const close=page.getByRole('button',{name:'Close order',exact:true});if(await close.isVisible())await close.click();}
 const saved=await records(page,'order');expect(saved).toHaveLength(3);expect(saved.map(row=>row.payments[0].method).sort()).toEqual(['card','cash','qr']);expect((await records(page,'media')).length).toBe(1);await page.screenshot({path:'artifacts/retail-mobile.png',fullPage:true});
 const reopened=await context.newPage();await reopened.goto('/?local=1');await expect(reopened.getByRole('heading',{name:/Point of sale/,level:1})).toBeVisible();expect((await records(reopened,'order')).length).toBe(3);expect(await reopened.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1)).toBe(true);
});

test('offline Customer Loan accepts a downpayment and a partial later collection without clearing the remaining debt',async({page,context})=>{
 await setup(page);await cache(page);await context.setOffline(true);await page.getByRole('button',{name:'Add Cream biscuits',exact:true}).click();await page.getByRole('button',{name:'Add one more Cream biscuits',exact:true}).click();await page.getByRole('button',{name:/^Customer Loan/}).click();const customer=page.getByRole('dialog',{name:'Customer Loan',exact:true});const fresh=customer.getByRole('button',{name:'New customer',exact:true});if(await fresh.isVisible())await fresh.click();await customer.getByLabel('Customer name',{exact:true}).fill('Retail Loan Customer');await customer.getByLabel('Phone number',{exact:true}).fill('0771234567');await customer.getByRole('button',{name:'Continue to loan',exact:true}).click();const payment=page.getByRole('dialog',{name:'Take payment',exact:true});await payment.getByLabel('Paid now (cash) (LKR)',{exact:true}).fill('100');await payment.getByRole('checkbox').check();await payment.getByRole('button',{name:'Confirm cash & loan',exact:true}).click();await page.getByRole('dialog',{name:'Order receipt',exact:true}).getByRole('button',{name:'Close',exact:true}).click();
 await nav(page,'Customers & loans');const row=page.getByRole('row').filter({hasText:'Retail Loan Customer'});await expect(row).toContainText('260.00');await row.getByRole('button',{name:'Ledger & collect',exact:true}).click();const ledger=page.getByRole('dialog',{name:'Customer ledger & collection',exact:true});await ledger.getByLabel('Amount received (LKR)',{exact:true}).fill('60');await ledger.getByRole('button',{name:'Record collection',exact:true}).click();await expect(ledger).toHaveCount(0);await expect(row).toContainText('200.00');const entries=await records(page,'credit');expect(entries.filter(row=>row.type==='sale').reduce((s,row)=>s+row.amount,0)-entries.filter(row=>row.type==='collection').reduce((s,row)=>s+row.amount,0)).toBe(20000);
});

test('offline staff salary installments, settlement, payslip and accounting work from the actual screens',async({page,context})=>{
 await context.addInitScript(()=>{window.print=()=>{};});await setup(page);await cache(page);await context.setOffline(true);await nav(page,'Staff & payroll');await page.getByRole('button',{name:'Add employee',exact:true}).click();const employee=page.getByRole('dialog',{name:'Add employee',exact:true});await employee.getByLabel('Employee name',{exact:true}).fill('Demo Staff Person');await employee.getByLabel('Phone number',{exact:true}).fill('0771239999');await employee.getByLabel('Monthly salary (LKR)',{exact:true}).fill('50000');await employee.getByRole('button',{name:'Save employee',exact:true}).click();await expect(employee).toHaveCount(0);
 const accounts=page.locator('.staff-workspace section').nth(0);const personRow=accounts.getByRole('row').filter({hasText:'Demo Staff Person'});
 for(const [account,direction,amount]of [['advance','issued','5000'],['loan','issued','10000'],['loan','repaid','1000']]){await personRow.getByRole('button',{name:'Advance / loan',exact:true}).click();const dialog=page.getByRole('dialog',{name:'Employee advance / loan',exact:true});await dialog.getByLabel('Employee account',{exact:true}).selectOption(account);await dialog.getByLabel('Employee entry',{exact:true}).selectOption(direction);await dialog.getByLabel('Amount (LKR)',{exact:true}).fill(amount);await dialog.getByLabel('Staff payment method',{exact:true}).selectOption('qr');await dialog.getByRole('button',{name:'Record account entry',exact:true}).click();await expect(dialog).toHaveCount(0);}
 await expect(personRow).toContainText('9,000.00');const attendance=page.locator('.staff-workspace section').nth(1);await attendance.getByRole('button',{name:'Mark present',exact:true}).click();await expect(attendance).toContainText('present');await attendance.getByRole('button',{name:'Check out',exact:true}).click();
 await personRow.getByRole('button',{name:'Pay salary',exact:true}).click();const salary=page.getByRole('dialog',{name:'Pay monthly salary',exact:true});await salary.getByLabel(/^Advance recovery/).fill('5000');await salary.getByLabel(/^Loan recovery/).fill('2000');await salary.getByLabel('Pay now (LKR)',{exact:true}).fill('13000');await salary.getByLabel('Staff payment method',{exact:true}).selectOption('qr');await expect(salary).toContainText('43,000.00');await salary.getByRole('button',{name:'Confirm salary payment',exact:true}).click();await expect(salary).toHaveCount(0);await expect(personRow).toContainText('7,000.00');const saved=await records(page,'payroll');expect(saved).toHaveLength(1);expect(saved[0].net).toBe(4300000);
 await nav(page,'Day end & expenses');
 const accountingRow=page.getByRole('region',{name:'Employee wages'}).getByRole('row',{name:/Demo Staff Person/});
 await expect(accountingRow.getByRole('cell')).toHaveText(['Demo Staff Person','Rs. 50,000.00','Rs. 7,000.00','Rs. 13,000.00','Rs. 30,000.00']);
 await nav(page,'Staff & payroll');
 await page.getByRole('button',{name:'Settle balance',exact:true}).click();
 const settlement=page.getByRole('dialog',{name:'Settle salary balance',exact:true});
 await expect(settlement.getByLabel('Payment amount (LKR)',{exact:true})).toHaveValue('30000');
 await settlement.getByLabel('Staff payment method',{exact:true}).selectOption('card');
 await settlement.getByRole('button',{name:'Record payment',exact:true}).click();
 await expect(settlement).toHaveCount(0);
 await expect(page.getByRole('button',{name:'Settle balance',exact:true})).toHaveCount(0);
 const popupPromise=page.waitForEvent('popup');await page.getByRole('button',{name:'Payslip',exact:true}).click();const popup=await popupPromise;await expect(popup.getByRole('heading',{name:'Demo Staff Person',exact:true})).toBeVisible();await expect(popup.locator('body')).toContainText('43,000.00');await popup.close();const downloadPromise=page.waitForEvent('download');await page.getByRole('button',{name:'Export payroll',exact:true}).click();expect((await downloadPromise).suggestedFilename()).toBe('payroll.csv');await page.screenshot({path:'artifacts/retail-staff.png',fullPage:true});
 await nav(page,'Day end & expenses');
 await expect(accountingRow.getByRole('cell')).toHaveText(['Demo Staff Person','Rs. 50,000.00','Rs. 7,000.00','Rs. 43,000.00','Rs. 0.00']);
 const statementDownload=page.waitForEvent('download');
 await page.getByRole('button',{name:'Download CSV',exact:true}).click();
 const statement=readFileSync((await (await statementDownload).path())!,'utf8');
 expect(statement.split('\n').filter(row=>row.includes('Salary: Demo Staff Person'))).toEqual([
   expect.stringContaining('"qr","0.00","13000.00","-13000.00"'),
   expect.stringContaining('"card","0.00","30000.00","-30000.00"'),
 ]);
});


test('a purchase refreshes branch cost and a price edit in another tab preserves that cost', async ({page, context}) => {
  await setup(page);
  const productName = 'Cream biscuits';
  const stock = (await records(page, 'inventory')).find(item => item.name === productName);
  const supplier = (await records(page, 'supplier'))[0];
  const unitCost = stock.unitCost / 100;
  const averageCost = unitCost + 10;
  const format = (amount: number) => amount.toLocaleString('en-LK', {minimumFractionDigits: 2, maximumFractionDigits: 2});
  await nav(page, 'Products');
  await page.getByRole('button', {name: 'Edit ' + productName, exact: true}).click();
  const editor = page.getByRole('dialog', {name: 'Edit product', exact: true});
  await expect(editor.getByLabel('Cost per unit (LKR)', {exact: true})).toHaveValue(String(unitCost));

  const purchasing = await context.newPage();
  try {
    await purchasing.goto('/?local=1');
    await nav(purchasing, 'Purchases & suppliers');
    await purchasing.getByRole('button', {name: 'Add purchase', exact: true}).click();
    const purchase = purchasing.getByRole('dialog');
    await purchase.locator('select[name=supplierId]').selectOption(supplier.id);
    await purchase.getByLabel('Invoice number', {exact: true}).fill('RESTOCK-COST-TEST');
    await purchase.locator('.purchase-form-lines select').selectOption(stock.id);
    await purchase.getByLabel('Quantity', {exact: true}).fill(String(stock.quantity));
    await purchase.getByLabel('Unit price', {exact: true}).fill(String(unitCost + 20));
    await purchase.getByRole('button', {name: 'Receive purchase', exact: true}).click();
    await expect(purchase).toHaveCount(0);

    await expect(editor.getByLabel('Cost per unit (LKR)', {exact: true})).toHaveValue(String(averageCost));
    await editor.getByLabel('Selling price (LKR)', {exact: true}).fill('195');
    await editor.getByRole('button', {name: 'Save product', exact: true}).click();
    await expect(editor).toHaveCount(0);
    const row = page.getByRole('row').filter({hasText: productName});
    await expect(row.getByRole('cell', {name: 'Rs. ' + format(averageCost), exact: true})).toBeVisible();
    await expect(row.getByRole('cell', {name: 'Rs. 195.00', exact: true})).toBeVisible();
    const updatedStock = (await records(page, 'inventory')).find(item => item.id === stock.id);
    expect(updatedStock.unitCost).toBe(averageCost * 100);
    expect(updatedStock.quantity).toBe(stock.quantity * 2);
    const download = page.waitForEvent('download');
    await page.getByRole('button', {name: 'Export', exact: true}).click();
    const csv = readFileSync((await (await download).path())!, 'utf8');
    const line = csv.split('\n').find(row => row.startsWith('"Cream biscuits",'));
    expect(line?.split(',')[6]).toBe('"' + averageCost + '"');
  } finally {
    await purchasing.close();
  }
});
