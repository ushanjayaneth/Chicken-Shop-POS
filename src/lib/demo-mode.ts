export const demoMode = typeof location !== 'undefined' && new URLSearchParams(location.search).get('demo') === '1';
export const demoShopDbName = 'chicken-house-demo-shop-v3';
export const demoCoconutDbName = 'chicken-house-demo-coconut-v3';
export const demoStorageKey = (key: string) => demoMode ? 'chicken-demo-v3:' + key : key;
export const shopDemoUrl = '/?demo=1';
export const coconutDemoUrl = '/coconut.html?demo=1';
