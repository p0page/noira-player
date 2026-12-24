import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { isDeepStrictEqual as same } from 'node:util';
import { completeSchedule, idPattern, validateSet } from './emby-evidence.mjs';
import { continuityLimits } from './remote-evidence.mjs';

const metrics=['videoMs','audioMs','firstFrameMs','maxGapMs','p99GapMs','drops','tailFreezeMs',
  'driftP99Ms','readWaitMs','maxSnapshotWaitMs','peakBytes','privatePeakBytes','workingSetPeakBytes',
  'privateChangeBytes','maxSampleGapMs','longestStationaryMs','stationaryMs'];

export function statistics(lab) {
  if(!completeSchedule(lab)) throw Error('Incomplete schedule');
  const groups=lab.manifest.cases.filter(c=>c.round===1).map(({profile})=>{
    const {reader,name}=profile;
    const rows=lab.attempts.filter(a=>a.name===name && a.reader===reader);
    const values={};
    for(const key of metrics) {
      const v=rows.map(a=>a[key]).sort((a,b)=>a-b);
      if(v.every(Number.isFinite)) {
        const mid=Math.floor(v.length/2);
        values[key]={median:(v[mid]+v[v.length-1-mid])/2,
          worst:['videoMs','audioMs'].includes(key)?v[0]:v.at(-1),spread:v.at(-1)-v[0]};
      }
    }
    const reasons=rows.map(a=>a.reason);
    return {reader,name,reasons,passes:rows.filter(a=>a.status==='pass').length,values};
  });
  const ok=lab.manifest.repeat>=3 && lab.attempts.every(a=>a.opened && a.exit===0 &&
    a.status!=='unverified' && a.stage==='completed') &&
    lab.manifest.cases.every((c,i)=>c.profile.expect!=='continuous' || lab.attempts[i].status==='pass');
  return {comparable:ok,repeat:lab.manifest.repeat,groups};
}

// Faults may be reproducible failures in the reference. They are never promoted
// into an accepted baseline. A single outlier must be investigated, not averaged out.
export function compare(reference,candidate) {
  const before=statistics(reference), after=statistics(candidate);
  const a=reference.manifest,b=candidate.manifest;
  const conditions=m=>[m.schema,m.machine,m.sample,m.durationSeconds,m.serverVersion,m.budget,
    m.repeat,m.cases.map(c=>[c.round,c.profile])];
  const ids=new Set(reference.attempts.map(x=>x.attempt));
  if(!before.comparable || !after.comparable || a.run===b.run ||
     candidate.attempts.some(x=>ids.has(x.attempt)) || !same(conditions(a),conditions(b)) ||
     (a.source!==b.source && a.policy!==b.policy))
    return {status:'unverified',reason:'different-or-incomplete-experiment'};
  const changes=after.groups.map((g,i)=>{
    const ref=before.groups[i], delta={},alerts=[];
    for(const key of metrics) {
      const v=g.values[key], r=ref.values[key];
      if(!v || !r) continue;
      delta[key]=v.median-r.median;
    }
    const rows=candidate.attempts.filter(x=>x.reader===g.reader && x.name===g.name);
    for(const [key,limit] of [['maxGapMs',continuityLimits.gap],['drops',continuityLimits.drops]]) {
      if(!limit || !ref.values[key]) continue;
      const count=rows.filter(x=>x[key]-ref.values[key].median>=limit.major).length;
      if(count) alerts.push({key,count});
    }
    const stable=ref.values.maxGapMs?.spread<=continuityLimits.gap.noise &&
      ref.values.drops?.spread<=continuityLimits.drops.noise;
    const status=g.passes!==b.repeat?'fail':ref.passes!==a.repeat?
      (ref.passes===0 && new Set(ref.reasons).size===1?'recovered':'variable-reference'):
      !stable?'variable-reference':alerts.some(x=>x.count>=2)?'regression':alerts.length?'retest':'observed';
    return {reader:g.reader,name:g.name,status,alerts,delta,before:ref,after:g};
  });
  const status=changes.some(x=>['fail','regression'].includes(x.status))?'fail':
    changes.some(x=>['variable-reference','retest'].includes(x.status))?'unverified':'pass';
  return {status,changes};
}

export function loadRun(run) {
  if(!idPattern.test(run)) throw Error('Invalid run ID');
  const folder=fileURLToPath(new URL('../../artifacts/harness/'+run,import.meta.url));
  const result=JSON.parse(readFileSync(folder+'.json'));
  const labs=result.checks.filter(c=>c.case==='emby-lab');
  const lab=labs[0];
  if(result.scope!=='emby-lab' || result.run!==run || labs.length!==1 ||
     !lab.validated || lab.environment!=='local-emby-headless' || lab.manifest.run!==run ||
     result.source!==lab.manifest.source || result.build!==result.source ||
     !['source-consistency','detector-tests'].every(name=>
       result.checks.filter(c=>c.case===name && c.status==='pass').length===1))
    throw Error('Missing run identity or harness verification');
  const evidence=validateSet(folder,lab);
  return {folder,lab,evidence};
}

if(import.meta.main) {
  const [reference,candidate,...extra]=process.argv.slice(2);
  if(extra.length) throw Error('Expected one run or two runs');
  const first=loadRun(reference);
  const target=candidate?loadRun(candidate):first;
  const report=candidate?compare(first.lab,target.lab):statistics(first.lab);
  const path=join(target.folder,candidate?'compare-'+reference+'.json':'statistics.json');
  writeFileSync(path,JSON.stringify({reference,candidate,...report},null,2));
  console.log(JSON.stringify({path,status:report.status??target.lab.status,comparable:report.comparable,
    reason:report.reason,changes:report.changes?.map(({reader,name,status})=>({reader,name,status}))}));
  const status=report.status??target.lab.status;
  process.exitCode=status==='fail'?1:status==='pass' && report.comparable!==false?0:2;
}
