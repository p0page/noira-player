// Verify the public, unauthenticated pages and their exact text. No GitHub token.
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {digest} from './identity.mjs';

const repository='p0page/noira-player';
const normalize=text=>text.replaceAll('\r\n','\n');
function download(url) {
  return execFileSync('curl.exe',['-q','--fail','--silent','--show-error','--proto','=https',
    '--max-time','25','--retry','2','--max-filesize','4194304',url],{encoding:'utf8',maxBuffer:4194304});
}
export function verifyStorePages(root,get=download) {
  const pages={};
  for(const name of ['privacy','support']) {
    const file='docs/store/'+name+'.md';
    const url='https://github.com/'+repository+'/blob/main/'+file;
    const source=normalize(readFileSync(join(root,file),'utf8'));
    const online=normalize(get('https://raw.githubusercontent.com/'+repository+'/main/'+file));
    if(online!==source || !online.includes('## English') || !online.includes('## 简体中文') ||
      /审核草稿|^> Draft:/m.test(online)) throw Error('Unpublished or outdated '+name+' page');
    const html=get(url);
    if(!html.includes('Noira') || !html.includes('简体中文') || !html.includes('English'))
      throw Error('Public page unavailable: '+name);
    pages[name]={url,sha256:digest(Buffer.from(online))};
  }
  return {status:'pass',environment:'anonymous-https',pages};
}
