// Offline check for the Xbox reader trial. Operational success and smoothness
// are separate: a completed recovery may still have a long presentation gap.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {checkSeeks} from './check-seeks.mjs';

const read=f=>readFileSync(f,'utf8').trim();
const lines=f=>read(f).split(/\r?\n/);
const cols=line=>Object.fromEntries(line.split(' ').slice(2).map(x=>x.split('=')));
const mib=n=>+(n/1048576).toFixed(1);
function single(items,label){
  assert.equal(items.length,1,label);
  return items[0];
}

export function verifyTrial(samples,folder){
  const load=name=>lines(join(folder,name+'.txt'));
  const run=JSON.parse(read(join(folder,'run.json')));
  const {targets,cut,latency,rate,pause}=run;
  const sample=single(samples.filter(s=>s.label===run.label),'sample');
  const trace=load('trace');
  const events=kind=>trace.filter(line=>line.split(' ')[1]===kind);
  const source=cols(single(events('seek-source'),'source'));
  assert.equal(source.provider,'windows-loopback-avio');
  const gesture=single(events('seek'),'gesture');
  const burst=cols(single(events('burst'),'burst'));
  const cutIndex=trace.indexOf(gesture);
  const keys=events('page-input');
  assert.deepEqual(keys.map(k=>k.split(' ').slice(2).join(' ')),
    ['seek GamepadDPadRight','seek GamepadDPadRight','seek GamepadDPadLeft']);
  const segment=trace.slice(cutIndex).filter(l=>/ (seek-start|seek-complete|page-input|burst) /.test(l+' '));
  assert.deepEqual(segment.map(l=>l.split(' ')[1]),['page-input','page-input','page-input','seek-start','seek-complete','burst']);
  const expected=+gesture.split(' ')[2]+1e8;
  assert.equal(+segment[3].split(' ')[2],+burst.target);
  assert(Math.abs(+burst.target-expected)<=1e6 && Math.abs(+burst.first-burst.target)<=1e6);
  assert(+burst.video>+burst.target && +burst.audio>+burst.target && +burst.recovery>0);
  const mergeMs=+segment[3].split(' ')[0]-keys[2].split(' ')[0];
  assert(mergeMs>=490,'premature auto-commit');
  // Delegate the explicit commands to the existing hardware checker.
  // The last command is the separately checked gesture above.
  assert([2,8,24,100].includes(targets.length));
  const cycle=[targets[0],...[1,2,3,4,5,6,0].map(i=>sample.plan[i].target)];
  assert.deepEqual(targets,targets.map((_,i)=>cycle[i%8]));
  const plan=targets.map(target=>({target}));
  const commands=trace.filter((l,i)=>i<cutIndex || !/ (seek-start|seek-complete)\b/.test(l));
  const rows=checkSeeks({...sample,plan},commands);
  const land=events('land').map(cols);
  assert.equal(land.length,rows.length);
  for(const [i,r] of rows.entries()){
    assert.equal(+land[i].target,+r.target);
    assert(+r.audio>+land[i].pos && +r.video>+land[i].pos && +r.rendered>+land[i].rendered);
  }
  const net=load('network').map(l=>{
    const [t,event,a,b,c]=l.split(' ');
    return {t:+t,event,a:+a,b:+b,c:+c};
  });
  const all=k=>net.filter(r=>r.event===k);
  assert.equal(single(all('trial'),'trial'),net[0]);
  assert.deepEqual([net[0].a,net[0].b,net[0].c],[latency,rate,pause]);
  const opens=all('open');
  assert(opens.length && opens[0].a===0 && opens.every(o=>o.b===1 && o.c===opens[0].c));
  const history=all('history');
  for(const hit of history){
    const accepted=net[net.indexOf(hit)-1];
    assert(accepted?.event==='open' && accepted.a===hit.a+hit.b,'history requires a validated continuation');
    assert(hit.a>=0 && hit.b>=1048576 && hit.b<=16*1048576 && hit.c>=hit.b && hit.c<=96*1048576,
      'history outside retained bounds');
  }
  const fault=cut>=0?single(all('fault'),'fault'):null;
  if(fault) assert.equal(fault.a,cut);
  else assert.equal(all('fault').length,0);
  const probe=all('get')[1];
  assert(probe && probe.a>=opens[0].c-65536 && probe.a<opens[0].c,'missing tail probe');
  // Two clocks. First tail GET follows seek-start by the native seek setup
  // time. This estimate is useful well away from the presentation boundary.
  const relativeMs=fault?Math.round(fault.t-probe.t-rows[0].recovery):null;
  if(fault) assert(fault.t>probe.t && relativeMs<(targets.length===2?29500:7500),'fault outside first observation');
  const resume=all('get').filter(o=>o.a===cut);
  const prepared=all('prepare');
  assert(resume.length<=1 && prepared.length<=1 && prepared.every(p=>p.a===cut && resume.length));
  const resumed=opens.filter(o=>o.a===cut);
  const recovered=!!fault && !pause && resumed.length===1;
  const cancelled=!!fault && !pause && !resumed.length && net.some(o=>o.event==='get' && o.t>fault.t && o.a!==cut);
  assert(!fault || pause || recovered || cancelled);
  if (recovered) {
    assert.equal(resume.length,1);
    assert(resume[0].t>=fault.t && resumed[0].t>=resume[0].t);
  }
  assert(rows.every(r=>+r.retries===Number(recovered) && +r.errors===Number(recovered)),'recovery outside first window');

  const mem=load('mem').map(l=>l.split(' ').map(Number));
  assert(mem.length>=10 && new Set(mem.map(m=>m[1])).size===1 && mem.every(m=>m[2]>0 && m[3]>=m[2]));
  const values=[...rows,burst];
  const peak=Math.max(+source.mem,...values.flatMap(r=>[+r.mem,+r.peak]));
  assert(peak>0 && peak<+source.limit,'app memory limit');
  const stock=Math.max(...all('stock').map(o=>o.c));
  assert(stock>0 && stock<=32*1048576,'per-response allocation exceeded');
  const maxGap=Math.max(...values.map(r=>+r.gap));
  const drops=values.reduce((n,r)=>n+(+r.drops-r.skipped),0);
  assert(Number.isFinite(maxGap) && Number.isFinite(drops));
  const first=rows[0];
  return {label:run.label,revision:run.revision,latency,rate,cut,pause,targets,
    first:rows.map(r=>+r.first),recovery:rows.map(r=>Math.round(+r.recovery)),
    reposition:Math.round(+first.reposition),preroll:Math.round(+first.preroll),
    historyHits:history.length,historyMiB:mib(history.reduce((n,o)=>n+o.b,0)),
    historyPeakMiB:mib(Math.max(0,...history.map(h=>h.c))),
    reserveCalls:all('reserve').filter(r=>r.a>0).length,
    firstProgressSec:(+first.video- +first.first)/1e7,
    reuseMiB:mib(all('reuse').reduce((n,o)=>n+o.b,0)),requests:all('get').length,
    outcome:recovered?'resumed':cancelled?'superseded':pause?'pause':'no-fault',
    relativeMs,stockMiB:fault?mib(fault.b):null,prepared:prepared.length,sendMs:resume.length?resume[0].t-fault.t:null,
    gap:+first.gap,maxGap,drops,continuity:maxGap<=160 && drops<=2?'within':'outside',mergeMs,burstMs:Math.round(+burst.recovery),
    startMiB:mib(+source.mem),appMiB:mib(peak),limitMiB:mib(+source.limit),privateMiB:mib(Math.max(...mem.map(m=>m[2]))),
    workingMiB:mib(Math.max(...mem.map(m=>m[3]))),bufferMiB:mib(stock),
    endMiB:mib(+burst.mem),afterMiB:rows.map(r=>mib(+r.mem))};
}

if(import.meta.main){
  const strict=process.argv.includes('--require-continuity');
  const [plan,...runs]=process.argv.slice(2).filter(arg=>arg!=='--require-continuity');
  assert(plan && runs.length,'Pass plans.json and one or more trial folders.');
  const samples=JSON.parse(read(plan));
  const reference=new Map();
  for(const folder of runs){
    const report=verifyTrial(samples,folder);
    const key=JSON.stringify([report.label,report.targets]);
    if(reference.has(key)) assert.deepEqual(report.first,reference.get(key),'changed landing PTS');
    else reference.set(key,report.first);
    console.log(JSON.stringify(report));
    if(strict && report.continuity==='outside') process.exitCode=1;
  }
}
