export const demoMode = typeof location !== 'undefined' && new URLSearchParams(location.search).get('demo') === '1';
export const demoShopDbName = 'chicken-house-demo-shop-v2';
export const demoCoconutDbName = 'chicken-house-demo-coconut-v2';
export const demoStorageKey = (key: string) => demoMode ? 'chicken-demo:' + key : key;
export const shopDemoUrl = '/?demo=1';
export const coconutDemoUrl = '/coconut.html?demo=1';
