import {test,expect,type BrowserContext,type Page} from '@playwright/test';
import {resolve} from 'node:path';
import {applyCoconutCommand,coconutSnapshot,publicSnapshot} from '../shared/coconut/workspace.mjs';
import {chickenShopSource,coconutGeneration} from '../shared/chicken-live-generation';
import {publicBrand,renderBrandResponse} from '../server/coconut-brand';

async function section(page:Page,name:string) {
  const nav = page.getByRole('navigation',{name:'Coconut workspace'});
  if (!await nav.isVisible()) await page.getByRole('button',{name:'Menu',exact:true}).click();
  await nav.getByRole('button').filter({hasText:name}).click();
}

test('Shop demo has sample stock and retiring old caches never deletes owner data',async({page})=>{
  await page.goto('/icons/app-icon-192.png');
  const ownerDB = 'retail-pos-cloud-' + chickenShopSource;
  const retiredDB = 'retail-pos-cloud-shop-live-2';
  await page.evaluate(async names=>{
    for(const name of names) {
      await new Promise<void>((resolve,reject)=>{
        const open=indexedDB.open(name,1);
        open.onupgradeneeded=()=>open.result.createObjectStore('records').put('keep','owner');
        open.onerror=()=>reject(open.error);
        open.onsuccess=()=>{open.result.close();resolve();};
      });
    }
    localStorage.setItem('chicken-demo:chicken-shop-theme','dark');
  },[ownerDB,retiredDB,'chicken-house-demo-shop-v2']);
  await page.goto('/?demo=1');
  await expect(page.locator('.product-card').first()).toBeVisible();
  await expect.poll(()=>page.evaluate(()=>localStorage.getItem('chicken-house:retired-v2-removed'))).toBe('1');
  expect(await page.evaluate(()=>localStorage.getItem('chicken-demo:chicken-shop-theme'))).toBeNull();
  const databases=await page.evaluate(async()=> (await indexedDB.databases()).map(db=>db.name));
  expect(databases).not.toContain(retiredDB);
  expect(databases).not.toContain('chicken-house-demo-shop-v2');
  // Losing the local marker must still leave current business records untouched.
  await page.evaluate(()=>localStorage.removeItem('chicken-house:retired-v2-removed'));
  await page.reload();
  await expect.poll(()=>page.evaluate(()=>localStorage.getItem('chicken-house:retired-v2-removed'))).toBe('1');
  expect(await page.evaluate(name=>new Promise<string>((resolve,reject)=>{
    const open=indexedDB.open(name);
    open.onerror=()=>reject(open.error);
    open.onupgradeneeded=()=>open.transaction?.abort();
    open.onsuccess=()=>{
      const get=open.result.transaction('records').objectStore('records').get('owner');
      get.onerror=()=>reject(get.error);
      get.onsuccess=()=>{open.result.close();resolve(get.result);};
    };
  }),ownerDB)).toBe('keep');
});

test('the demo starts with sample stock only once and retains subsequent edits', async({page})=>{
  await page.goto('/icons/app-icon-192.png');
  await page.evaluate(async()=>{
    await new Promise<void>((done,reject)=>{
      const open=indexedDB.open('chicken-house-demo-coconut-v2',1);
      open.onupgradeneeded=()=>open.result.createObjectStore('workspace');
      open.onerror=()=>reject(open.error);
      open.onsuccess=()=>{
        const tx=open.result.transaction('workspace','readwrite');
        tx.objectStore('workspace').put({trusted:true,snapshot:{retail:{catalogInitialized:true}},pending:[]},'current');
        tx.oncomplete=()=>{open.result.close();done();};
      };
    });
  });
  await page.goto('/coconut.html?demo=1');
  await expect(page.locator('.tile')).toHaveCount(9);
  await page.getByRole('button',{name:'Add product',exact:true}).click();
  await page.locator('#en').fill('After handover');
  await page.locator('#save-product').click();
  await expect(page.locator('.tile')).toHaveCount(10);
  await page.reload();
  await expect(page.locator('.tile')).toHaveCount(10);
  await expect(page.getByRole('button',{name:'Sell After handover'})).toBeVisible();
});

test('a fresh phone receives product pictures and app identity, including after reopening',async({browser,baseURL})=>{
  test.setTimeout(120000);
  const origin = baseURL!;
  let snapshot:Record<string,unknown> = {...coconutSnapshot({},{}),retail:{catalogInitialized:true}};
  let writes=0;
  async function open(context:BrowserContext) {
    await context.route('**/api/coconut?*',async route=>{
      const request=route.request();
      const params=new URL(request.url()).searchParams;
      const action=params.get('action')!;
      if (action==='pos-session') return route.fulfill({json:{authenticated:true}});
      if (['manifest','icon','logo'].includes(action)) {
        const response=renderBrandResponse(action,publicBrand(snapshot));
        return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
      }
      if (action!=='snapshot' || params.get('generation')!==coconutGeneration)
        return route.fulfill({status:409,json:{error:'Old generation'}});
      if(request.method()==='POST'){
        snapshot=applyCoconutCommand(snapshot,request.postDataJSON()).snapshot;
        writes++;
      }
      return route.fulfill({json:publicSnapshot(snapshot)});
    });
    const page=await context.newPage();
    await page.goto(origin+'/coconut.html');
    await expect(page.locator('#ccWorkspace')).toBeVisible({timeout:25000});
    return page;
  }
  const primary=await browser.newContext({serviceWorkers:'block'});
  const phone=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
  try {
    const page=await open(primary);
    await expect(page.locator('.tile')).toHaveCount(0);
    await page.getByRole('button',{name:'Add product',exact:true}).click();
    await page.locator('#en').fill('Fresh coconut');
    await page.locator('#eu').selectOption('pcs');
    await page.locator('#product-photo-file').setInputFiles(resolve('public/images/coconut/p1.jpg'));
    await expect(page.locator('#product-photo-status')).toContainText('ready');
    await page.locator('#save-product').click();
    await expect.poll(()=>writes).toBe(1);
    await section(page,'Settings');
    await page.locator('#ccBrandName').fill('Palm Corner');
    await page.locator('#ccFile-logo').setInputFiles(resolve('public/images/coconut/p2.jpg'));
    await expect(page.locator('#ccPreview-logo')).toHaveAttribute('src',/^data:image/);
    await page.locator('#ccFile-icon').setInputFiles(resolve('public/icons/app-icon-512.png'));
    await expect(page.locator('#ccPreview-icon')).toHaveAttribute('src',/^data:image/);
    await page.locator('#ccBrandSave').click();
    await expect.poll(()=>writes).toBe(2);
    const mobile=await open(phone);
    const checkPhone=async()=>{
      await expect(mobile).toHaveTitle('Palm Corner');
      await expect(mobile.locator('.workspace-name')).toContainText('Palm Corner');
      const photo=mobile.locator('.tile .im img');
      await expect(photo).toBeVisible();
      await expect.poll(()=>photo.evaluate(node=>(node as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      await expect(mobile.locator('.lg img')).toBeVisible();
      await expect(mobile.locator('link[rel=manifest]')).toHaveAttribute('href',/action=manifest/);
      await expect(mobile.locator('link[rel=apple-touch-icon]')).toHaveAttribute('href',/data:image|action=icon/);
    };
    await checkPhone();
    const current = await mobile.evaluate(async()=>{
      const manifest=await (await fetch(document.querySelector<HTMLLinkElement>('link[rel=manifest]')!.href)).json();
      const img=new Image();
      img.src=manifest.icons[0].src;
      await img.decode();
      return [manifest.name,img.naturalWidth,img.naturalHeight];
    });
    expect(current).toEqual(['Palm Corner',512,512]);
    await mobile.reload();
    await checkPhone();
    await section(mobile,'Settings');
    await expect(mobile.locator('#ccBrandName')).toHaveValue('Palm Corner');
    expect(await mobile.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBeTruthy();
    expect(writes).toBe(2);
  } finally {
    await phone.close();
    await primary.close();
  }
});
