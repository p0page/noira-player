import {nonPrerollDrops} from '../drop-counts.mjs';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

export function checkSeeks(sample,lines){
  const events=kind=>lines.filter(l=>l.split(' ')[1]===kind);
  const rows=kind=>events(kind).map(l=>Object.fromEntries(l.split(' ').slice(2).map(s=>s.split('='))));
  assert(lines.every((line,i)=>/^\d+ /.test(line) && (!i || +line.split(' ')[0]>=+lines[i-1].split(' ')[0])));
  assert(lines[0]?.endsWith(' cold-start') && lines.at(-1)?.endsWith(' returned'));
  for(const kind of ['lab-authenticated','search','card-click','play-click','navigated','seek-source','stop-report'])
    assert.equal(events(kind).length,1,kind);
  assert(events('stop-report')[0].endsWith(' accepted'));
  assert(!lines.some(l=>/(-failed|system-suspending|missing-control)\b/.test(l)));
  const [src]=rows('seek-source');
  assert.equal(src.codec,sample.codec);
  assert.equal(+src.width,sample.width);
  assert.equal(+src.height,sample.height);
  assert.equal(+src.profile,sample.profile);
  assert(Math.abs(+src.rate-sample.rate)<0.1);
  assert.equal(src.range, sample.profile===5?'DolbyVisionProfile5':sample.profile===8?'DolbyVisionWithHdr10Fallback':sample.pq?'Hdr10':'Sdr');
  const commands=lines.map(l=>l.split(' ')[1]).filter(k=>['seek-start','seek-probe','seek-result','seek-complete'].includes(k));
  assert.deepEqual(commands,sample.plan.flatMap(()=>['seek-probe','seek-start','seek-complete','seek-result']));
  const probes=rows('seek-probe'), results=rows('seek-result');
  for(const kind of ['seek-probe','seek-start','seek-complete','seek-result'])
    assert.equal(events(kind).length,sample.plan.length,kind);
  return results.map((r,i)=>{
    const {target,key,depth}=sample.plan[i];
    assert.equal(+probes[i].request,target);
    assert.equal(+events('seek-start')[i].split(' ')[2],target);
    assert.equal(+r.target,target);
    for(const field of ['first','recovery','execution','reposition','preroll','skipped','drops','hw','sw','video','audio','errors','retries','decode50','read50','read95'])
      assert(r[field] && Number.isFinite(+r[field]) && +r[field]>=0,field);
    assert(+r.hw>0 && +r.sw===0 && +r.recovery>0 && +r.preroll>0 && +r.execution>0);
    assert(Math.abs(+r.first-target)<=1e6 && +r.video>target && +r.audio>target);
    assert(['True','False'].includes(r.hit));
    assert(nonPrerollDrops(r.drops,r.skipped)!==null && +r.hw>=+r.skipped);
    const comparable=r.hit==='False' && Math.abs(+r.skipped-depth)<=2 && +r.errors===0 && +r.retries===0;
    return {key,depth,from:+probes[i].from,...r,comparable};
  });
}

// A decoder that omits non-reference pictures produces fewer output frames.
// Require a full-depth reference trace for exactly these targets before comparing.
export function checkAgainstReference(sample,lines,reference) {
  const baseline=checkSeeks(sample,reference);
  const rows=checkSeeks(sample,lines);
  return rows.map((row,i)=>{
    const before=baseline[i];
    assert(before.comparable && +before.skipped===before.depth,'Invalid reference depth');
    assert.equal(row.first,before.first,'Changed first presented timestamp');
    assert.equal(row.hit,'False');
    assert.equal(+row.errors + +row.retries,0);
    assert(+row.skipped<=+before.skipped && +row.skipped>0);
    if(sample.codec!=='hevc') assert.equal(row.skipped,before.skipped);
    return {...row,omitted:+before.skipped-row.skipped,comparable:true};
  });
}

export function checkStages(rows,lines) {
  assert.equal(lines.length,rows.length,'Missing seek stage sample');
  return lines.map((line,i)=>{
    const row=rows[i];
    const stage=Object.fromEntries(line.split(' ').map(s=>s.split('=')));
    assert.equal(stage.target,row.target);
    assert.equal(stage.evidence,'1');
    assert.equal(+stage.frames,+row.skipped+1);
    for(const field of ['total','audio','decode','packet','send','receive','material','export','wait','render','present','io'])
      assert(stage[field] && Number.isFinite(+stage[field]) && +stage[field]>=0,field);
    assert(Math.abs(stage.total-row.preroll)<0.02,'Probe timing does not match trace');
    return stage;
  });
}

export function summarizePairs(rows) {
  const median=xs=>{
    const a=[...xs].sort((a,b)=>a-b);
    return (a[Math.floor(a.length/2)]+a[Math.floor((a.length-1)/2)])/2;
  };
  const pairs=[...new Set(rows.map(r=>r.key))].map(key=>
    rows.filter(r=>r.key===key).sort((a,b)=>a.depth-b.depth));
  assert(pairs.length===4 && pairs.every(pair=>pair.length===2 && pair[0].depth===8 && pair[1].depth>8),
    'Four paired GOPs required');
  const usable=pairs.filter(pair=>pair.every(r=>r.comparable));
  const stage=i=>Object.fromEntries(['skipped','recovery','reposition','preroll','decode50','read95'].map(k=>
    [k,median(usable.map(pair=>+pair[i][k]))]));
  return {pairs:usable.length,excluded:pairs.length-usable.length,
    ...(usable.length?{short:stage(0),long:stage(1),
      pairedDeltaMs:median(usable.map(([a,b])=>b.recovery-a.recovery)),
      slower:usable.filter(([a,b])=>+b.recovery>+a.recovery).length}:{})};
}

if(import.meta.main){
  const [plans,label,trace,...args]=process.argv.slice(2);
  const stages=args.find(a=>a.startsWith('--stages='));
  const reference=args.find(a=>a && a!==stages);
  const sample=JSON.parse(readFileSync(plans)).find(s=>s.label===label);
  const lines=readFileSync(trace,'utf8').trim().split(/\r?\n/);
  const rows=reference ? checkAgainstReference(sample,lines,readFileSync(reference,'utf8').trim().split(/\r?\n/))
    : checkSeeks(sample,lines);
  if(stages) checkStages(rows,readFileSync(stages.slice('--stages='.length),'utf8').trim().split(/\r?\n/));
  const summary=summarizePairs(rows);
  console.log(JSON.stringify(summary));
  assert.equal(summary.pairs,4,'Not all seeks comparable. Inspect raw timing and cache evidence.');
}
