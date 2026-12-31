import {createHash} from 'node:crypto';
import {z} from 'zod';
import {firebaseValue} from './firebase-rest.js';
import {coconutWorkspacePath} from '../shared/chicken-live-generation.js';
import {imageDimensions} from '../shared/media.js';

const photo = z.string().max(130000).regex(/^(?:|data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2})$/);
const brandSchema = z.object({name:z.string().trim().min(1).max(60), logo:photo, icon:photo}).strict();
type Brand = z.infer<typeof brandSchema>;

function decode(data:string) {
  const mime = data.startsWith('data:image/png;') ? 'image/png' : 'image/jpeg';
  const bytes = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
  const {width,height} = imageDimensions(bytes,mime);
  if (!width || !height || width > 512 || height > 512) throw new Error('Invalid workspace image.');
  return {mime,bytes,width,height};
}

// Only user-selected public identity fields are ever exposed before login.
export function publicBrand(snapshot:Record<string,unknown>):Brand | null {
  const value = (snapshot.retail as {meta?:{branding?:unknown}})?.meta?.branding;
  if (!value) return null;
  const brand = brandSchema.parse(value);
  if (brand.logo) decode(brand.logo);
  if (brand.icon) {
    const icon = decode(brand.icon);
    if (icon.width !== 512 || icon.height !== 512) throw new Error('Invalid app icon.');
  }
  return brand;
}

export async function brandResponse(action:string, env:NodeJS.ProcessEnv) {
  const brand = env.FIREBASE_DATABASE_URL
    ? brandSchema.nullable().parse(await firebaseValue(env, coconutWorkspacePath + '/branding')) : null;
  return renderBrandResponse(action, brand);
}

export function renderBrandResponse(action:string, brand:Brand | null) {
  const headers = {'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'};
  if (action === 'logo' || action === 'icon') {
    const image = brand?.[action];
    if (!image) return new Response(null,{status:404,headers});
    const {bytes,mime} = decode(image);
    return new Response(new Uint8Array(bytes),{headers:{...headers,'Content-Type':mime}});
  }
  const version = createHash('sha256').update(JSON.stringify(brand)).digest('hex').slice(0,16);
  const imageURL = (type:string) => '/api/coconut?action=' + type + '&v=' + version;
  return Response.json({
    name:brand?.name || 'Coconut POS', short_name:brand?.name || 'Coconut POS',
    id:'/coconut.html', scope:'/coconut.html', start_url:'/coconut.html', display:'standalone',
    theme_color:'#011505',background_color:'#011505',
    icons:brand?.icon ? [{src:imageURL('icon'),sizes:'512x512',type:decode(brand.icon).mime,purpose:'any'}] : [
      {src:'/icons/app-icon-192.png', sizes:'192x192',type:'image/png'},
      {src:'/icons/app-icon-512.png', sizes:'512x512',type:'image/png'},
      {src:'/icons/maskable-512.png', sizes:'512x512',type:'image/png',purpose:'maskable'},
    ],
    workspace:{name:brand?.name ?? '', logo:brand?.logo ? imageURL('logo') : '', icon:brand?.icon ? imageURL('icon') : '', version},
  },{headers:{...headers,'Content-Type':'application/manifest+json'}});
}
