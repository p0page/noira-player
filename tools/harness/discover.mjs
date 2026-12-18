import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const run = randomUUID().replaceAll('-','');
const script = (name,...args) => execFileSync('pwsh.exe',['-NoProfile','-File',
  fileURLToPath(new URL(name,import.meta.url)),'-Run',run,...args],{encoding:'utf8'});
const dir = new URL('../../.private/harness/',import.meta.url);
const hdr = process.argv[2]==='hdr';
const offset = Number(process.argv[3] ?? 0);
if (!Number.isInteger(offset) || offset < 0 || offset > 64000) throw Error('Invalid catalog offset');
const pending = new URL(hdr ? 'hdr-'+offset+'.json' : 'pending.json',dir);
if ((!hdr && existsSync(new URL('confirmed.json',dir))) || existsSync(pending))
  throw Error('A selection already exists. Do not re-scan the catalog.');
const app = JSON.parse(script('Activate.ps1','-Port',String(1024+offset),'-Mode',hdr?'hdr':'discover'));
const file = app.trace.replace(/\.log$/,'.candidates.json');
try {
  const deadline = Date.now()+48000;
  let status = '';
  while (Date.now()<deadline) {
    await delay(250);
    if (!existsSync(app.trace)) continue;
    status = readFileSync(app.trace,'utf8').trim().split('\n').at(-1).split(' ')[1];
    if (status && !['cold-start','selection-counts'].includes(status)) break;
  }
  if (status!=='catalog-ready') throw Error(status || 'discovery-timeout');
  const items = JSON.parse(readFileSync(file,'utf8')).filter(isIdentifiable);
  if (hdr) {
    const candidates = items.filter(i => /hdr|hlg|pq|2084|arib|dolby/i.test(i.range+' '+i.transfer) || i.dvHint || i.hdrHint);
    mkdirSync(dir,{recursive:true});
    writeFileSync(pending,JSON.stringify(candidates,null,2),{flag:'wx'});
    console.log(JSON.stringify({inspected:readFileSync(app.trace,'utf8').match(/selection-counts [0-9 ]+/)?.[0],
      eligible:items.length,ranges:[...new Set(items.map(i=>i.range+'/'+i.transfer))],
      candidates:candidates.map(({name,width,codec,range,transfer,primaries,dvHint})=>({name,width,codec,range,transfer,primaries,dvHint}))}));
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
    candidates:picks.map(({name,width,codec,range,audio,subtitles})=>({name,width,codec,range,audio,subtitles}))}));
  }
} finally {
  if (existsSync(file)) unlinkSync(file);
  if (existsSync(app.trace)) script('StopFixture.ps1','-ProcessId',String(app.pid),'-Started',app.started);
}

function isIdentifiable(item) {
  return item.name.trim().replace(/\.(mp4|mkv|webm|avi|mov)$/i,'').trim().length>0;
}
