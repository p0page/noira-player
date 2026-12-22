import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { digest } from './identity.mjs';

const sizes = new Map([
  ['poster.png',[720,1080]], ['box.png',[1080,1080]], ['tile.png',[300,300]],
  ['xbox-key.png',[584,800]], ['xbox-hero.png',[1920,1080]],
  ['promo-square.png',[1080,1080]], ['promo-wide.png',[1920,1080]],
  ['sign-in-zh-CN.png',[1920,1080,'zh-CN']], ['sign-in-en-US.png',[1920,1080,'en-US']]
]);

export function validListing(row,build) {
  if(row?.environment!=='web-listing-draft' || row.msix!==build ||
     !/^listing-[a-zA-Z0-9]{6}$/.test(row.folder) || !Array.isArray(row.assets) ||
     row.assets.length!==sizes.size || new Set(row.assets.map(a=>a?.sha256)).size!==sizes.size) return false;
  return [...sizes].every(([file,[w,h,lang]])=>{
    const item=row.assets.find(a=>a?.file===file);
    if(item?.width!==w || item.height!==h || !/^[A-F0-9]{64}$/.test(item.sha256)) return false;
    if(lang) return item.scope==='web-preview' && item.language===lang;
    const t=item.title;
    if(item.scope!=='brand') return false;
    if(file==='tile.png' || file.startsWith('promo-')) return t===undefined;
    return t?.text==='NOIRA PLAYER' &&
      [t.left,t.right,t.top,t.bottom].every(Number.isFinite) && t.left>=0 && t.right<=w &&
      t.right-t.left>=Math.min(w,h)*.4 && t.top>h/3 && t.bottom>t.top && t.bottom<=h*2/3;
  });
}

export function verifyListing(dir,build,report) {
  const row={...report,environment:'web-listing-draft'};
  if(!validListing(row,build)) throw Error('Incomplete listing drafts');
  for(const asset of row.assets){
    const data=readFileSync(join(dir,row.folder,asset.file));
    if(data.length>50000000 || data.subarray(0,8).toString('hex')!=='89504e470d0a1a0a' ||
       data.readUInt32BE(16)!==asset.width || data.readUInt32BE(20)!==asset.height ||
       digest(data)!==asset.sha256) throw Error('Wrong listing image: '+asset.file);
  }
  return {...row,status:'pass'};
}
