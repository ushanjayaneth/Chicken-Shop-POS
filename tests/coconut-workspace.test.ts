import assert from 'node:assert/strict';
import test from 'node:test';
import {applyCoconutCommand, buildCoconutCommand, coconutSnapshot, publicSnapshot} from '../shared/coconut/workspace.mjs';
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
