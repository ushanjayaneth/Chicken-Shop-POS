import Dexie, {type Table} from 'dexie';
import './styles/demo.css';

type Space = 'shop' | 'coconut';
type Product = {id: string; name: string; price: number; stock: number};
type State = {space: Space; products: Product[]; sales: number; revenue: number};
const samples: Record<Space, Product[]> = {
  shop: [
    {id:'eggs', name:'Farm eggs', price:4500, stock:30},
    {id:'rice', name:'Samba rice · 1 kg', price:26000, stock:15},
    {id:'tea', name:'Ceylon tea · 100 g', price:28000, stock:12},
  ],
  coconut: [
    {id:'large', name:'Large coconut', price:15500, stock:40},
    {id:'small', name:'Small coconut', price:11000, stock:24},
    {id:'oil', name:'Coconut oil · 1 L', price:120000, stock:8},
  ],
};
const db = new Dexie('chicken-house-public-demo-v1') as Dexie & {workspaces: Table<State, Space>};
db.version(1).stores({workspaces:'space'});
const stock = (space: Space): State => ({space, products:structuredClone(samples[space]), sales:0, revenue:0});
const currency = new Intl.NumberFormat('en-LK',{minimumFractionDigits:2,maximumFractionDigits:2});
const money = (cents: number) => 'Rs. ' + currency.format(cents / 100);
const element = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = element('status');
const charge = element<HTMLButtonElement>('charge');
const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-space]'));
let state: State;
let busy = false;
const cart = new Map<string, number>();

function text(tag: string, value: string) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

function draw() {
  element<HTMLAnchorElement>('back').href = state.space === 'coconut' ? '/coconut.html' : '/';
  for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.space === state.space));
  element('sales').textContent = String(state.sales);
  element('revenue').textContent = money(state.revenue);
  const products = state.products.map(product => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'product';
    button.append(text('strong',product.name),text('span',money(product.price) + ' · ' + product.stock + ' available'));
    const quantity = cart.get(product.id) ?? 0;
    button.disabled = busy || quantity >= product.stock;
    button.onclick = () => { cart.set(product.id, quantity + 1); status.textContent = ''; draw(); };
    return button;
  });
  element('products').replaceChildren(...products);
  let total = 0;
  const lines = state.products.flatMap(product => {
    const quantity = cart.get(product.id) ?? 0;
    if (!quantity) return [];
    total += quantity * product.price;
    const row = document.createElement('div');
    row.className = 'line';
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '−';
    remove.setAttribute('aria-label','Remove one ' + product.name);
    remove.disabled = busy;
    remove.onclick = () => { if (quantity === 1) cart.delete(product.id); else cart.set(product.id, quantity - 1); draw(); };
    row.append(text('span',quantity + ' × ' + product.name), remove);
    return [row];
  });
  element('cart').replaceChildren(...(lines.length ? lines : [text('p','Select a product to start.')]));
  element('total').textContent = money(total);
  charge.disabled = busy || cart.size === 0;
}

async function open(space: Space) {
  if (busy) return;
  busy = true;
  try {
    state = await db.workspaces.get(space) ?? stock(space);
    cart.clear();
    status.textContent = '';
  } catch { status.textContent = 'Demo storage is unavailable on this device.'; }
  finally { busy = false; if (state) draw(); }
}

charge.onclick = async () => {
  if (busy || !cart.size) return;
  busy = true;
  draw();
  try {
    state = await db.transaction('rw', db.workspaces, async () => {
      const latest = await db.workspaces.get(state.space) ?? stock(state.space);
      for (const product of latest.products) {
        const quantity = cart.get(product.id) ?? 0;
        if (quantity > product.stock) throw new Error('Stock changed in another demo tab.');
        product.stock -= quantity;
        latest.revenue += quantity * product.price;
      }
      latest.sales++;
      await db.workspaces.put(latest);
      return latest;
    });
    cart.clear();
    status.textContent = 'Demo sale saved.';
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'The demo sale could not be saved.';
    state = await db.workspaces.get(state.space).catch(() => undefined) ?? state;
    cart.clear();
  } finally { busy = false; draw(); }
};

for (const tab of tabs) tab.onclick = () => { void open(tab.dataset.space === 'coconut' ? 'coconut' : 'shop'); };
charge.disabled = true;
void open(location.hash === '#coconut' ? 'coconut' : 'shop');
