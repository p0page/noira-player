import {readAccount} from '../emby.mjs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const run = randomUUID().replaceAll('-','');
const dir = new URL('../../.private/harness/',import.meta.url);
function candidatesAt(path) {
  try {
    const items=JSON.parse(readFileSync(path,'utf8'));
    if(Array.isArray(items)) return items;
  } catch {}
  throw Error('Missing or invalid private selection');
}
const args=process.argv.slice(2);
if(args[0]==='--pin'){
  const [,slot,file,index]=args;
  if(args.length!==4 || !['sdr','hdr','dv'].includes(slot) || !/^(pending|hdr-\d+)$/.test(file) || !/^\d+$/.test(index))
    throw Error('Expected slot, candidate file stem and index');
  const pick=candidatesAt(new URL(file+'.json',dir))[Number(index)];
  if(!pick?.itemId || !pick.sourceId || !pick.name) throw Error('Missing selection');
  writeFileSync(new URL(slot+'-fixed.json',dir),JSON.stringify(pick),{flag:'wx'});
  process.exit(0);
}
const qa=args.at(-2)==='--target' && args.at(-1)==='qa';
if(qa) args.splice(-2);
if(args.length && (args[0]!=='hdr' || args.length>2)) throw Error('Invalid discovery arguments');
const account=qa?readAccount():null;
if(qa&&!account.lines.has('main')) throw Error('Missing QA primary');
const script = (name,...args) => execFileSync('pwsh.exe',['-NoProfile','-File',
  fileURLToPath(new URL(name,import.meta.url)),'-Run',run,...args],{encoding:'utf8',stdio:'pipe',
    input:qa&&name==='Activate.ps1'?JSON.stringify({run,username:account.username,password:account.password,serverUrl:account.lines.get('main')}):undefined});
const hdr = args[0]==='hdr';
const offset = Number(args[1] ?? 0);
if (!Number.isInteger(offset) || offset < 0 || offset > 64000) throw Error('Invalid catalog offset');
const pending = new URL(hdr ? 'hdr-'+offset+'.json' : 'pending.json',dir);
if ((!hdr && existsSync(new URL('confirmed.json',dir))) || existsSync(pending))
  throw Error('A selection already exists. Do not re-scan the catalog.');
const app = JSON.parse(script('Activate.ps1','-Port',String(1024+offset),'-Mode',hdr?'hdr':'discover',...(qa?['-Qa']:[])));
const file = app.trace.replace(/\.log$/,'.candidates.json');
try {
  const deadline = Date.now()+48000;
  let status = '';
  while (Date.now()<deadline) {
    await delay(250);
    if (!existsSync(app.trace)) continue;
    status = readFileSync(app.trace,'utf8').trim().split('\n').at(-1).split(' ')[1];
    if (status && !['cold-start','selection-counts','qa-authenticated'].includes(status)) break;
  }
  if (status!=='catalog-ready') throw Error(status || 'discovery-timeout');
  const items = candidatesAt(file).filter(isIdentifiable);
  if (hdr) {
    const candidates = items.filter(i => /hdr|hlg|pq|2084|arib|dolby/i.test(i.range+' '+i.transfer) || i.dvHint || i.hdrHint);
    mkdirSync(dir,{recursive:true});
    writeFileSync(pending,JSON.stringify(candidates,null,2),{flag:'wx'});
    console.log(JSON.stringify({inspected:readFileSync(app.trace,'utf8').match(/selection-counts [0-9 ]+/)?.[0],
      eligible:items.length,ranges:[...new Set(items.map(i=>i.range+'/'+i.transfer))],
      candidates:candidates.map(({width,codec,range,transfer,primaries,dvHint})=>({width,codec,range,transfer,primaries,dvHint}))}));
  } else {
  const tags = item => [item.width>=3800?'4K':item.width>=1800?'1080':'other',
    item.codec,item.range,item.audio>=2?'multi-audio':'',item.subtitles?'subs':''].filter(Boolean);
  const covered = new Set(), picks = [];
  for (let i=0;i<4;i++) {
    const score = item => tags(item).filter(tag=>!covered.has(tag)).length;
    const first = items.filter(item=>!picks.some(p=>p.itemId===item.itemId))
      .sort((a,b)=>score(b)-score(a))[0];
    if (!first || !score(first)) break;
    picks.push(first);
    tags(first).forEach(tag=>covered.add(tag));
  }
  if (!picks.length) throw Error('No eligible unplayed movie with stream metadata: ' +
    readFileSync(app.trace,'utf8').match(/selection-counts [0-9 ]+/)?.[0]);
  mkdirSync(dir,{recursive:true});
  writeFileSync(pending,JSON.stringify(picks,null,2),{flag:'wx'});
  console.log(JSON.stringify({status:'requires-confirmation', played:0,
    candidates:picks.map(({width,codec,range,audio,subtitles})=>({width,codec,range,audio,subtitles}))}));
  }
} finally {
  if (existsSync(file)) unlinkSync(file);
  script('StopFixture.ps1','-ProcessId',String(app.pid),'-Started',app.started);
}

function isIdentifiable(item) {
  return item.name.trim().replace(/\.(mp4|mkv|webm|avi|mov)$/i,'').trim().length>0;
}
