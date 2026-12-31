import {sumSeekDrops} from '../drop-counts.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {checkAgainstReference,checkSeeks,summarizePairs} from './check-seeks.mjs';

export function timing(rows) {
  const a=rows.map(r=>+r.recovery).sort((x,y)=>x-y);
  assert(a.length && a.every(n=>Number.isFinite(n) && n>0));
  const n=a.length;
  return {n,mean:a.reduce((x,y)=>x+y,0)/n,median:(a[Math.floor((n-1)/2)]+a[Math.floor(n/2)])/2,
    p95:a[Math.ceil(n*.95)-1],max:a.at(-1)};
}

function metrics(rows) {
  return {...timing(rows),extraDrops:sumSeekDrops(rows),
    maxLandingErrorMs:Math.max(...rows.map(r=>Math.abs(r.first-r.target)/10000)),
    maxClockDeltaMs:Math.max(...rows.map(r=>Math.abs(r.audio-r.video)/10000))};
}

export function compare(manifest,read) {
  const {device,runs}=manifest;
  assert(['pc','xbox'].includes(device));
  const plan=JSON.parse(read(manifest.plan));
  assert.deepEqual(plan,JSON.parse(read(manifest.referencePlan)),'Changed media or seek targets');
  assert.equal(plan.length,6);
  assert.equal(new Set(plan.map(s=>s.hash)).size,6);
  assert(plan.every(s=>/^[0-9a-f]{64}$/i.test(s.hash)));
  assert.deepEqual(Object.keys(runs).sort(),plan.map(s=>s.label).sort());
  const hevc=plan.filter(s=>s.codec==='hevc');
  assert.equal(hevc.length,4);
  assert(hevc.some(s=>s.profile===5) && hevc.some(s=>s.profile===8) &&
    hevc.some(s=>!s.profile && s.pq) && hevc.some(s=>!s.profile && !s.pq));
  assert.equal(plan.filter(s=>s.codec==='h264').length,2);
  const trace=file=>read(file).trim().split(/\r?\n/);
  const groups=[],issues=[];
  const all={reference:[],candidate:[]},long={reference:[],candidate:[]};
  for(const sample of plan) {
    const {label,codec}=sample;
    const run=runs[label];
    assert.notEqual(run.reference,run.candidate);
    const reference=trace(run.reference);
    const rows={reference:checkSeeks(sample,reference),
      candidate:checkAgainstReference(sample,trace(run.candidate),reference)};
    const pair={label};
    for(const side of ['reference','candidate']){
      const data=rows[side];
      const split=summarizePairs(data);
      assert.equal(split.pairs,4);
      assert.equal(data.length,8);
      const deep=data.filter(r=>r.depth>8);
      if(codec==='hevc'){
        assert(deep.every(r=>r.depth===62));
        long[side].push(...deep);
      }
      all[side].push(...data);
      pair[side]={...metrics(data),shortMs:split.short.recovery,longMs:split.long.recovery,
        longDroppedPreroll:split.long.skipped};
    }
    for(const key of ['shortMs','longMs']) {
      const before=pair.reference[key];
      if(pair.candidate[key]>before+Math.max(100,before*.1)) issues.push(label+' '+key+' regression');
    }
    if(device==='xbox' && codec==='hevc' && pair.candidate.longMs>=pair.reference.longMs)
      issues.push(label+' long median did not improve');
    groups.push(pair);
  }
  const overall={reference:metrics(all.reference),candidate:metrics(all.candidate)};
  const hevcLong={reference:metrics(long.reference),candidate:metrics(long.candidate)};
  if(overall.candidate.extraDrops>overall.reference.extraDrops) issues.push('more non-preroll drops');
  if(device==='xbox'){
    if(overall.candidate.mean>520) issues.push('mean > 520 ms');
    if(overall.candidate.p95>1000) issues.push('p95 > 1000 ms');
    if(hevcLong.candidate.median>520) issues.push('long HEVC median > 520 ms');
  }
  return {device,overall,hevcLong,groups,issues};
}

if(import.meta.main){
  const file=process.argv[2];
  const report=compare(JSON.parse(readFileSync(file,'utf8')),
    path=>readFileSync(resolve(dirname(file),path),'utf8'));
  console.log(JSON.stringify(report,null,2));
  if(report.issues.length) process.exitCode=1;
}
