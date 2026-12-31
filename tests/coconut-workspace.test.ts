import assert from 'node:assert/strict';
import test from 'node:test';
import {applyCoconutCommand, buildCoconutCommand, coconutSnapshot, publicSnapshot} from '../shared/coconut/workspace.mjs';
import {retailDrawer, retailExpenses, retailHuskingPayments, retailPeriod, retailSaleLines, retailSaleTotals, retailView, retailWageBalance, roundMoney} from '../shared/coconut/retail.mjs';
import {createCoconutHandler} from '../server/coconut.js';
import {createMonitorHandler} from '../server/monitor/handler.js';
import {MemoryMonitorStore} from '../server/monitor/store.js';
import {scryptSync} from 'node:crypto';
import {chickenShopSource, chickenShopTenant} from '../shared/chicken-live-generation.js';

test('the new Shop tenant creates an empty live business without importing legacy stock', async () => {
  const store = new MemoryMonitorStore();
  const pin = '61978201';
  const handler = createMonitorHandler({store, env:{
    CLOUD_TENANT_ID:chickenShopTenant,
    CLOUD_IMPORT_CHICKEN_LEGACY:'true',
    CLOUD_POS_PIN:pin,
    CLOUD_SESSION_SECRET:'test-only-cookie-signing-secret-with-at-least-32-characters',
  }});
  const request = (action: string, body: object, cookie = '') => handler(new Request('https://shop.test/api/cloud?action='+action, {
    method:'POST', headers:{origin:'https://shop.test','content-type':'application/json',cookie},body:JSON.stringify(body),
  }));
  const login = await request('pos-login',{pin});
  const response = await request('workspace',{create:true},login.headers.get('set-cookie')!.split(';')[0]);
  assert.deepEqual(await response.json(),{sourceId:chickenShopSource});
  assert.equal(await store.get('main-store'),null);
  const projection = await store.get(chickenShopSource);
  assert.ok(projection);
  assert.deepEqual(Object.values(projection.records).map(row=>row.kind).sort(),['branch','category','settings','staff']);
});

test('legacy Coconut import excludes shop sales, shop cash, and private settings', () => {
  const snapshot = coconutSnapshot({
    items:{shop:{name:'Shop stock'}}, sales:{shop:{}},
    cash_movements:{shop:{source:'sale'}, coconut:{source:'coconut_buy'}},
    day_ends:{shop:{type:'shop'}, coconut:{type:'coconut'}},
    settings:{main:{pin:'old credential', coconutOpeningFloats:{'2026-11-19':4000}}},
  }, {shopName:'Mr. Chicken House'});
  assert.deepEqual(Object.keys(snapshot.cash_movements as object), ['coconut']);
  assert.deepEqual(Object.keys(snapshot.day_ends as object), ['coconut']);
  assert.equal(snapshot.items, undefined);
  assert.equal(snapshot.sales, undefined);
  assert.deepEqual(snapshot.settings,{main:{shopName:'Mr. Chicken House',coconutOpeningFloats:{'2026-11-19':4000}}});
});

test('offline Coconut purchases replay once and concurrent overselling is refused', () => {
  const original = coconutSnapshot({}, {});
  const path = 'coconut_purchases/purchase';
  const purchase = {id:'purchase-opening', updates:{[path]:{date:'2026-11-19',largeCount:12,smallCount:0,total:1200}}, expected:{[path]:null}};
  const first = applyCoconutCommand(original,purchase);
  assert.equal(applyCoconutCommand(first.snapshot,purchase).replayed,true);
  assert.equal(publicSnapshot(first.snapshot)._pos_commits,undefined);
  const sell = (id:string) => {
    const path = 'coconut_sales/' + id;
    return {id, updates:{[path]:{type:'unhusked',date:'2026-11-19',largeCount:11,smallCount:0,qty:11}}, expected:{[path]:null}};
  };
  const accepted = applyCoconutCommand(first.snapshot,sell('sale-device-one'));
  assert.throws(()=>applyCoconutCommand(accepted.snapshot,sell('sale-device-two')), /Available .* changed/);
  assert.throws(()=>applyCoconutCommand(accepted.snapshot,{id:'wrong-collection',updates:{'items/item':{name:'Shop stock'}},expected:{'items/item':null}}), /Invalid coconut record/);
});

test('a reset live catalogue stays empty until a real product is added', () => {
  const fresh = {...coconutSnapshot({}, {}), retail:{catalogInitialized:true}};
  assert.deepEqual(publicSnapshot(fresh).retail, {catalogInitialized:true, p:{}, meta:{no:0}});
  const product = {id:'first', n:'Fresh coconut', cat:'Coconuts', u:'pcs', ic:'🥥', pr:0, wp:0, cost:0, min:0, stock:0, img:''};
  const command = buildCoconutCommand(fresh, [{path:'retail/p/first', type:'set', data:product}], 'first-live-product');
  assert.deepEqual(publicSnapshot(applyCoconutCommand(fresh, command).snapshot).retail,
    {catalogInitialized:true, p:{first:product}, meta:{no:0}});
});

test('Coconut retail records sync independently of the previous coconut ledger', () => {
  const oldPurchase = {date:'2026-11-19', largeCount:12, smallCount:0, total:1200};
  const original = coconutSnapshot({coconut_purchases:{previous:oldPurchase}}, {});
  const productPath = 'retail/p/p0';
  const stocked = buildCoconutCommand(original, [{path:productPath, type:'patch', data:{stock:1, cost:100}}], 'retail-stock');
  const stock = applyCoconutCommand(original, stocked).snapshot;
  const sale = (id:string) => buildCoconutCommand(stock, [
    {path:productPath, type:'patch', data:{stock:0}},
    {path:'retail/meta/no', type:'set', data:1},
    {path:'retail/s/'+id, type:'set', data:{id, no:1, ts:Date.now(), items:[{pid:'p0', n:'Coconut – Large', u:'pcs', q:1, pr:150, cost:100}], disc:0, pay:'Cash', cid:'', mode:'Retail'}},
  ], id);
  const first = sale('retail-sale-first');
  const sold = applyCoconutCommand(stock, first).snapshot;
  assert.equal(applyCoconutCommand(sold, first).replayed, true);
  assert.throws(() => applyCoconutCommand(sold, sale('retail-sale-other')), /record changed/);
  assert.deepEqual(sold.coconut_purchases, {previous:oldPurchase});
  assert.throws(() => applyCoconutCommand(stock, buildCoconutCommand(stock, [
    {path:productPath, type:'patch', data:{stock:-1}},
  ], 'negative-retail-stock')), /Invalid coconut retail record/);
});

test('parallel Coconut retail withdrawals cannot spend the same drawer cash', () => {
  const empty = coconutSnapshot({}, {});
  const now = Date.now();
  const deposit = buildCoconutCommand(empty, [
    {path:'retail/dr/deposit', type:'set', data:{id:'deposit', ts:now, t:'in', amt:100, eff:'cash', r:'Float'}},
  ], 'retail-deposit');
  const funded = applyCoconutCommand(empty, deposit).snapshot;
  const withdrawal = (id:string) => buildCoconutCommand(funded, [
    {path:'retail/dr/'+id, type:'set', data:{id, ts:now, t:'out', amt:70, eff:'cash', r:'Transfer'}},
  ], id);
  const first = applyCoconutCommand(funded, withdrawal('retail-withdrawal-one')).snapshot;
  assert.throws(() => applyCoconutCommand(first, withdrawal('retail-withdrawal-two')), /Available drawer cash changed/);
});

test('Coconut drawer entries keep notes and distinguish profit spending from drawer transfers', () => {
  const empty = coconutSnapshot({}, {});
  const deposit = {id:'deposit', ts:1, t:'in', amt:100, eff:'cash', r:'Opening change', note:'Small bills'};
  const cash = {id:'cash', ts:2, t:'out', amt:20, eff:'cash', r:'Bank deposit', note:'Bag 17'};
  const profit = {id:'profit', ts:3, t:'out', amt:30, eff:'profit', r:'Owner withdrawal', note:'Monthly draw'};
  const post = (snapshot: typeof empty, row: typeof deposit, extra: Parameters<typeof buildCoconutCommand>[1] = []) =>
    buildCoconutCommand(snapshot,[{path:'retail/dr/'+row.id,type:'set',data:row},...extra],'movement-'+row.id);

  assert.throws(() => applyCoconutCommand(empty, post(empty, {...deposit,r:'  '})), /Invalid coconut retail record/);
  assert.throws(() => applyCoconutCommand(empty, post(empty, {...deposit,note:'x'.repeat(501)})), /Invalid coconut retail record/);
  const funded = applyCoconutCommand(empty, post(empty, deposit)).snapshot;
  const transferred = applyCoconutCommand(funded, post(funded, cash)).snapshot;
  const withdrawal = post(transferred, profit, [
    {path:'retail/ex/profit',type:'set',data:{id:'profit',ts:3,d:profit.r,cat:'Drawer',amt:profit.amt}},
  ]);
  const withdrawn = applyCoconutCommand(transferred, withdrawal).snapshot;
  assert.equal(applyCoconutCommand(withdrawn, withdrawal).replayed, true);
  const state = retailView(publicSnapshot(withdrawn));
  assert.deepEqual(state.dr, [profit, cash, deposit]);
  assert.equal(retailDrawer(state).bal, 50);
  assert.deepEqual(retailExpenses(state).map(row=>row.amt), [30]);
});

test('Coconut wage payments count once in expenses and the drawer even without a mirrored expense', () => {
  const state = retailView({retail:{
    st:{worker:{id:'worker',n:'Worker Name',r:'',dw:500,hr:0}},
    wp:{
      paired:{id:'paired',ts:2,d:'2026-11-19',sid:'worker',amt:150},
      unpaired:{id:'unpaired',ts:3,d:'2026-11-19',sid:'worker',amt:250},
    },
    ex:{
      paired:{id:'paired',ts:2,d:'Wages – Worker Name',cat:'Payroll',amt:150},
      rent:{id:'rent',ts:4,d:'Shop rent',cat:'Rent',amt:100},
    },
    dr:{float:{id:'float',ts:1,t:'in',amt:1000,eff:'cash',r:'Opening float'}},
  }});
  const expenses = retailExpenses(state);
  assert.deepEqual(expenses.filter(row=>row.staffPayment).map(row=>[row.d,row.amt]),[
    ['Wages – Worker Name',250],['Wages – Worker Name',150],
  ]);
  assert.equal(expenses.length,3);
  assert.equal(retailDrawer(state).bal,500);
});

test('Coconut wage accounting includes earned wages and earlier balances at the end of the selected day', () => {
  const state = retailView({retail:{
    at:{earlier:{d:'2026-11-18',sid:'worker',w:100}},
    hk:{husking:{id:'husking',ts:1,d:'2026-11-19',sid:'worker',n:1,r:1.005,amt:1.005}},
    wp:{payment:{id:'payment',ts:2,d:'2026-11-19',sid:'worker',amt:40}},
  }});
  assert.deepEqual(retailWageBalance(state,'worker','2026-11-19','2026-11-19'),{earned:1.01,paid:40,balance:-38.99});
  assert.deepEqual(retailWageBalance(state,'worker','2026-11-19'),{earned:101.01,paid:40,balance:61.01});
});

test('product profits reconcile to discounted bills including kg sales with piece costs', () => {
  const items = [{q:1, pr:100, cost:80}, {q:2.5, pr:40, pcs:4, cost:20}, {q:2, pr:50, cost:55}];
  for (const disc of [0, 0.01, 0.05, 13.36, 299.99, 300]) {
    const lines = retailSaleLines({items,disc});
    const bill = retailSaleTotals({items,disc});
    assert.equal(roundMoney(lines.reduce((n,l) => n+l.discount,0)),disc);
    assert.equal(roundMoney(lines.reduce((n,l) => n+l.revenue,0)),bill.r);
    assert.equal(roundMoney(lines.reduce((n,l) => n+l.grossProfit,0)),bill.p);
    assert.equal(lines[1].cost,80);
    assert.ok(lines.every(line => line.revenue >= 0));
  }
});

test('accounting distinguishes cash, profit, discounts, returns, loans and losses', () => {
  const state = retailView({retail:{
    s:{
      earlier:{ts:1,pay:'Cash',items:[{q:10,pr:100,cost:20}],disc:0},
      sale:{ts:2,pay:'Cash',items:[{q:10,pr:100,cost:80}],disc:50},
      credit:{ts:2,pay:'Loan',items:[{q:5,pr:60,cost:70}],disc:0},
      returned:{ts:2,pay:'Cash',items:[{q:5,pr:80,cost:70}],disc:0,ret:1},
    },
    pu:{paid:{ts:2,q:10,c:45,paid:true}},
    rp:{loan:{ts:2,a:40}}, ex:{rent:{ts:2,amt:30}}, w:{spoiled:{ts:2,v:80}},
  }});
  const date = '2026-12-31';
  const report = retailPeriod(state,date,date,ts => ts === 2 ? date : '2026-12-30');
  assert.equal(report.n,2);
  assert.equal(report.r,1250);
  assert.equal(report.g,100);
  assert.equal(report.net,-10);
  assert.equal(report.returns,1);
  assert.equal(report.lossOnBills,50);
  assert.equal(report.cashMovement,510);
});

test('new husker earns the cost of 100 husks without paying cash until a separate settlement', () => {
  const original = {...coconutSnapshot({}, {}), retail: {
    dr:{float:{id:'float',ts:1,t:'in',eff:'cash',amt:3000,r:'Float'}},
  }};
  const batch = buildCoconutCommand(original, [
    {type:'set',path:'retail/st/newWorker',data:{id:'newWorker',n:'නිමල්',r:'Husker',dw:0,hr:5}},
    {type:'set',path:'retail/hk/batch',data:{id:'batch',ts:2,d:'2026-12-30',sid:'newWorker',n:100,r:5,amt:500,huskPid:'p3',huskCosted:true}},
  ],'new-husker-batch');
  const earned = applyCoconutCommand(original,batch).snapshot;
  const state = retailView(earned);
  assert.deepEqual(retailWageBalance(state,'newWorker'),{earned:500,paid:0,balance:500});
  assert.equal(retailDrawer(state).bal,3000);
  assert.equal(state.wp.length,0);
  const payout = buildCoconutCommand(earned, [
    {type:'set',path:'retail/wp/partial',data:{id:'partial',ts:3,d:'2026-12-30',sid:'newWorker',amt:200,kind:'settlement'}},
    {type:'set',path:'retail/ex/partial',data:{id:'partial',ts:3,d:'Wages – නිමල්',cat:'Payroll',amt:200}},
  ],'worker-partial-payment');
  const paid = retailView(applyCoconutCommand(earned,payout).snapshot);
  assert.deepEqual(retailWageBalance(paid,'newWorker'),{earned:500,paid:200,balance:300});
  assert.equal(retailDrawer(paid).bal,2800);
  assert.equal(retailExpenses(paid).length,0);
  assert.equal(retailHuskingPayments(paid)[0].amt,200);
});

test('Coconut partial wages and full settlement reconcile drawer cash and reject a second settlement', () => {
  const now=Date.now();
  const original={...coconutSnapshot({},{}),retail:{
    st:{worker:{id:'worker',n:'Worker Name',r:'',dw:500,hr:0}},
    at:{'2026-11-19_worker':{d:'2026-11-19',sid:'worker',w:500}},
    dr:{deposit:{id:'deposit',ts:now,t:'in',amt:900,eff:'cash',r:'Opening cash'}},
  }};
  const wage=(snapshot:typeof original,id:string,amount:number,kind='settlement')=>buildCoconutCommand(snapshot,[
    {path:'retail/wp/'+id,type:'set',data:{id,ts:now,d:'2026-11-19',sid:'worker',amt:amount,kind}},
    {path:'retail/ex/'+id,type:'set',data:{id,ts:now,d:'Wages – Worker Name',amt:amount,cat:'Payroll'}},
  ],id);
  const partial=applyCoconutCommand(original,wage(original,'partial-wages',200)).snapshot as typeof original;
  const settle=wage(partial,'settle-wages',300);
  const final=applyCoconutCommand(partial,settle).snapshot as typeof original;
  assert.equal(applyCoconutCommand(final,settle).replayed,true);
  assert.throws(()=>applyCoconutCommand(final,wage(partial,'other-device-settle',300)),/outstanding wage balance changed/);
  assert.throws(()=>applyCoconutCommand(final,wage(final,'unfunded-advance',401,'advance')),/Available drawer cash changed/);
  assert.equal(retailDrawer(retailView(final)).bal,400);
  assert.equal(retailExpenses(retailView(final)).reduce((sum,expense)=>sum+expense.amt,0),500);
});

test('shop and Coconut sessions do not grant access to the other workspace', async () => {
  const salt = Buffer.alloc(32, 31);
  const coconutPin = '30467821';
  const env = {
    CLOUD_POS_PIN:'61978201',
    COCONUT_POS_PIN_HASH:['scrypt',salt.toString('hex'),scryptSync(coconutPin,salt,64).toString('hex')].join('$'),
    CLOUD_SESSION_SECRET:'test-only-cookie-signing-secret-with-at-least-32-characters',
  };
  const shop = createMonitorHandler({env,store:new MemoryMonitorStore()});
  const coconut = createCoconutHandler({env,store:new MemoryMonitorStore()});
  const post = (route: string, pin: string) => new Request('https://shop.test/api/'+route+'?action=pos-login',{
    method:'POST', headers:{origin:'https://shop.test','content-type':'application/json'}, body:JSON.stringify({pin}),
  });
  const shopLogin = await shop(post('cloud',env.CLOUD_POS_PIN));
  const coconutLogin = await coconut(post('coconut',coconutPin));
  assert.equal(shopLogin.status,200);
  assert.equal(coconutLogin.status,200);
  const cookie = (response: Response) => response.headers.get('set-cookie')!.split(';')[0];
  const wrongSession = await shop(new Request('https://shop.test/api/cloud?action=pos-session',{headers:{cookie:cookie(coconutLogin)}}));
  assert.equal((await wrongSession.json()).authenticated,false);
  assert.equal((await coconut(new Request('https://shop.test/api/coconut?action=snapshot',{headers:{cookie:cookie(shopLogin)}}))).status,401);
  assert.equal((await coconut(new Request('https://shop.test/api/coconut?action=snapshot',{headers:{cookie:cookie(coconutLogin)}}))).status,409);
});

test('husking batches costed into Husk stock do not double-count wages in operating expenses', () => {
  const state = retailView({retail:{
    st:{husker:{id:'husker', n:'Kamal', r:'Husker', dw:0, hr:5}},
    hk:{
      batch1:{id:'batch1', ts:1, d:'2026-12-20', sid:'husker', n:500, r:5, amt:2500, rawPid:'raw', outPid:'deh', huskPid:'husk', rawCost:100, huskCosted:true},
    },
    wp:{
      adv:{id:'adv', ts:2, d:'2026-12-20', sid:'husker', amt:200, kind:'advance'},
      settle:{id:'settle', ts:3, d:'2026-12-21', sid:'husker', amt:2300, kind:'settlement'},
    },
    ex:{
      adv:{id:'adv', ts:2, d:'Advance – Kamal', cat:'Payroll', amt:200},
      settle:{id:'settle', ts:3, d:'Wages – Kamal', cat:'Payroll', amt:2300},
    },
    dr:{float:{id:'float', ts:1, t:'in', amt:5000, eff:'cash', r:'Float'}},
  }});
  assert.deepEqual(retailWageBalance(state, 'husker'), {earned:2500, paid:2500, balance:0});
  assert.equal(retailExpenses(state).length, 0);
  assert.equal(retailHuskingPayments(state).reduce((sum, p) => sum + p.amt, 0), 2500);
  assert.equal(retailDrawer(state).bal, 2500);
});

test('mixed daily-wage and husking worker splits wage payments without double-counting husking', () => {
  const state = retailView({retail:{
    st:{worker:{id:'worker', n:'Nimal', r:'Mixed', dw:500, hr:5}},
    at:{'2026-12-20_worker':{d:'2026-12-20', sid:'worker', w:500}},
    hk:{b1:{id:'b1', ts:1, d:'2026-12-20', sid:'worker', n:100, r:5, amt:500, huskPid:'husk', huskCosted:true}},
    wp:{p1:{id:'p1', ts:2, d:'2026-12-20', sid:'worker', amt:800, kind:'settlement'}},
    ex:{p1:{id:'p1', ts:2, d:'Wages – Nimal', cat:'Payroll', amt:800}},
    dr:{float:{id:'float', ts:1, t:'in', amt:2000, eff:'cash', r:'Float'}},
  }});
  assert.equal(retailExpenses(state).reduce((sum, e) => sum + e.amt, 0), 500);
  assert.equal(retailHuskingPayments(state).reduce((sum, e) => sum + e.amt, 0), 500 - 200);
  assert.equal(retailDrawer(state).bal, 1200);
});

test('DC coconut pcs-to-kg sale calculates revenue from kg and cost from pcs', () => {
  const totals = retailSaleTotals({
    disc: 100,
    items: [{pid:'dc', n:'DC Coconut', u:'kg', q:12.5, pr:400, cost:110, pcs:20}],
  });
  assert.deepEqual(totals, {r: 4900, c: 2200, p: 2700});
});

test('Coconut sorting batch records validate and persist through cloud command', () => {
  const fresh = {...coconutSnapshot({}, {}), retail:{
    catalogInitialized:true,
    p:{
      deh:{id:'deh', n:'Dehusked', cat:'Coconuts', u:'pcs', ic:'🥥', pr:0, wp:0, cost:100, min:0, stock:50, img:'', role:'dehusked'},
      lg:{id:'lg', n:'Large', cat:'Coconuts', u:'pcs', ic:'🥥', pr:0, wp:0, cost:0, min:0, stock:0, img:'', role:'large'},
      dc:{id:'dc', n:'DC Coconut', cat:'Coconuts', u:'pcs', sellU:'kg', ic:'🥥', pr:0, wp:0, cost:0, min:0, stock:0, img:'', role:'dc'},
    },
    meta:{no:0},
  }};
  const command = buildCoconutCommand(fresh, [
    {path:'retail/p/deh', type:'patch', data:{stock:0}},
    {path:'retail/p/lg', type:'patch', data:{stock:30, cost:100}},
    {path:'retail/p/dc', type:'patch', data:{stock:18, cost:100}},
    {path:'retail/w/sort-waste-1', type:'set', data:{id:'sort-waste-1', ts:1000, pid:'deh', n:'Dehusked', q:2, v:200, r:'Spoiled', m:'Sorting batch'}},
    {path:'retail/sr/sort-batch-1', type:'set', data:{id:'sort-batch-1', ts:1000, d:'2026-12-20', srcPid:'deh', total:50, outputs:[{pid:'lg', q:30}, {pid:'dc', q:18}], waste:2, wasteReason:'Spoiled'}},
  ], 'sort-commit-1');
  const next = applyCoconutCommand(fresh, command).snapshot;
  const view = retailView(publicSnapshot(next));
  assert.equal(view.sr.length, 1);
  assert.equal(view.p.find(p => p.id === 'dc')?.sellU, 'kg');
  assert.equal(view.w[0].v, 200);
});
