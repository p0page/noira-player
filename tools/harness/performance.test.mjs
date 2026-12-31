import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {compare,evaluateBaseline} from './baseline.mjs';
import {performanceCases,performanceSample,runPerformance} from './performance.mjs';

const policy={environment:'remote-emby',revision:'test',repeats:3,limits:{
  startup:{max:2000,noise:20,major:100},gap:{max:150,noise:5,major:15}}};
const sample=(startup,gap,run)=>({run,normal:true,profile:'device-clip-settings',environment:'remote-emby',
  actualPackage:true,detailPath:true,internal:true,external:true,build:'b',revision:'test',values:{startup,gap}});
const prior={...sample(800,50,'old'),runs:['old','old2','old3']};
const batch=(...values)=>values.map(([s,g])=>sample(s,g,randomUUID()));
const scratch=t=>{
  const dir=mkdtempSync(join(tmpdir(),'noira-bench-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
};

test('one invocation only, excluding mixed builds, repeated attempts and fixtures',()=>{
  const good=batch([700,50],[704,50],[701,51]);
  for(const change of [{build:'other'},{run:good[1].run},{environment:'fixture'},{external:false},
      {detailPath:false},{profile:'new'},{normal:false},{run:'old'},{actualPackage:false}]) {
    const result=compare([{...good[0],...change},...good.slice(1)],prior,policy,{update:true});
    assert.equal(result.status,'unverified');
    assert.equal(result.promote,false);
  }
  assert.equal(compare(good,{...prior,profile:'other'},policy).comparable,false);
  assert.equal(compare(good,{...prior,runs:['old']},policy).comparable,false);
});

test('no reference or insufficient repetition cannot claim regression or success',()=>{
  assert.equal(compare(batch([2100,50],[720,45],[920,50]),null,policy).status,'unverified');
  assert.equal(compare(batch([910,50],[920,50]),prior,policy).status,'unverified');
  assert.equal(compare(batch([2100,50],[720,45],[920,50]),prior,policy).status,'fail');
  assert.equal(compare(batch([910,50],[920,50],[750,50]),prior,policy).status,'fail');
  assert.equal(compare(batch([910,50],[790,50],[750,50]),prior,policy).status,'unverified');
  assert.equal(compare(batch([910,50],[790,80],[750,80]),prior,policy).status,'fail');
  assert.equal(compare(batch([810,57],[806,52],[798,51]),prior,policy).status,'warning');
});

test('explicit update only promotes stable Pareto improvements and keeps past versions',t=>{
  const dir=scratch(t);
  const update=rows=>evaluateBaseline(dir,rows,policy,{update:true});
  const reference=batch([810,50],[800,50],[808,50]);
  assert.equal(evaluateBaseline(dir,reference,policy).status,'unverified');
  assert.deepEqual(readdirSync(dir),[]);
  assert.equal(update(batch([810,50],[875,50],[802,50])).promote,false);
  assert.equal(update(reference).promote,true);
  assert.equal(update(reference).status,'unverified');
  const better=batch([700,49],[701,49],[702,49]);
  assert.equal(evaluateBaseline(dir,better,policy).promote,false);
  assert.equal(update(better).promote,true);
  assert.equal(update(batch([910,50],[920,50],[750,50])).status,'fail');
  assert.equal(readdirSync(join(dir,readdirSync(dir)[0])).length,2);
});

function report(id='focus-web') {
  const run=randomUUID();
  const checks=['detector-tests','source-consistency'].map(name=>({case:name,status:'pass'}));
  const row={case:id,status:'pass',validated:true};
  if(id==='focus-web') {
    row.environment='browser';
    checks.push({case:'focus-paths',status:'pass',validated:true,
      tabs:{browser:'120',samples:36,extraRequests:0,tabP95:40,readyP95:60,nodeGrowth:0,heapGrowth:1536}});
  } else Object.assign(row,{environment:'remote-emby',attempt:randomUUID(),internal:true,external:true,
    profile:'sample-position-cache',actualPackage:true,detailPath:true,
    segments:['play','resume','seek'].map(name=>({name,maxGapMs:50,drops:0})),
    seekCommandMs:77,seekRecoveryMs:500,resumeToSampleMs:1800});
  checks.push(row);
  return {source:'src',build:'b',run,status:'pass',scope:'case',checks,plan:{cases:[id]}};
}

test('historical application summaries already exclude preroll and pause keeps the same window',()=>{
  const r=report('remote-hdr');
  const {segments}=r.checks.at(-1);
  for(const [i,s] of segments.entries()) Object.assign(s,{drops:[2,2,4][i],preroll:96});
  assert.equal(performanceSample(r,'remote-hdr').values.drops,4);
  segments[2].drops=null;
  assert.throws(()=>performanceSample(r,'remote-hdr'),/incomplete-playback-workload/);
});

test('long playback requires a complete memory trace and keeps the budget in performance',()=>{
  const r=report('long-play'),row=r.checks.at(-1);
  Object.assign(row,{environment:'local-emby',verified:true,reported:true});
  assert.throws(()=>performanceSample(r,'long-play'),/memory/);
  row.memory={samples:61,withinLimit:false,peakPermille:1001};
  assert.equal(performanceSample(r,'long-play').values.peakPermille,1001);
  assert.equal(r.status,'pass');
});

test('application performance retains paired feedback without promoting missing or mixed evidence',t=>{
  const directory=scratch(t);
  function trial(change=()=>{}) {
    let attempt=0;
    return runPerformance({run:randomUUID(),directory,cases:['remote-hdr'],argv:['--target','qa']},()=>{
      const r=report('remote-hdr'), row=r.checks.at(-1);
      row.segments.forEach((segment,i)=>{
        segment.displayEvidence={version:1,surface:'desktop',rate:23.976,modeHz:59.94,queueLimit:1,appliedDelayMs:100,
          sync:{state:'measured',appliedDelayMs:100,outputLeadMs:-100+i+attempt,residualMs:i+attempt,
            shiftMs:0,spreadMs:2,absResidualP95Ms:6},
          cadence:{state:'partial',possible:101,checked:100,irregular:2,missing:1,
            holds:{state:'partial',possible:102,checked:101,conflicts:0,singleRefresh:0,
              twoRefresh:50,threeRefresh:50,overThree:1}}};
      });
      change(r,attempt++);
      return r;
    }).comparisons[0];
  }
  const result=trial();
  assert.equal(result.status,'unverified'); // No historical performance baseline.
  assert.deepEqual(result.displayEvidence.phases.map(p=>p.sync.residualMs),[1,2,3]);
  assert.equal(result.displayEvidence.phases[0].cadence.holds.overThree,3);
  assert.equal(result.displayEvidence.phases[0].cadence.holds.p99Refreshes,'3');
  for(const key of ['build','profile','attempt']) {
    const mixed=trial((r,i)=>{
      const row=r.checks.at(-1);
      if(key==='attempt') row.attempt='duplicate-attempt';
      else if(i===1) (key==='build'?r:row)[key]='different';
    });
    assert.equal(mixed.displayEvidence.state,'unverified');
  }
  assert.deepEqual(readdirSync(directory),[]);
});

test('default PC performance history survives new instrumentation even without HDMI readback',t=>{
  for(const modeHz of [null,59.94]){
    const directory=scratch(t);
    function trial(update,display){
      return runPerformance({run:randomUUID(),directory,cases:['remote-hdr'],argv:[],update},()=>{
        const r=report('remote-hdr');
        if(display!==undefined) for(const s of r.checks.at(-1).segments)
          s.displayEvidence={version:1,surface:'desktop',rate:23.976,modeHz:display,queueLimit:1,
            appliedDelayMs:0,sync:{state:'unverified'},cadence:{state:'unverified'}};
        return r;
      }).comparisons[0];
    }
    assert.equal(trial(true).promote,true);
    const next=trial(false,modeHz);
    assert.equal(next.comparable,true);
    assert.equal(next.status,'pass');
    const phase=next.displayEvidence.phases[0];
    assert.equal((phase.sync??phase).state,'unverified');
  }
  const directory=scratch(t);
  function batch(modeHz){
    return runPerformance({run:randomUUID(),directory,cases:['remote-hdr'],argv:[],update:true},()=>{
      const r=report('remote-hdr');
      for(const s of r.checks.at(-1).segments)
        s.displayEvidence={version:1,surface:'desktop',rate:23.976,modeHz,queueLimit:1,appliedDelayMs:0};
      return r;
    }).comparisons[0];
  }
  assert.equal(batch(null).promote,true);
  assert.equal(batch(null).status,'pass');
  assert.equal(batch(59.94).reason,'changed-display-profile');
});

test('different effective delays, queues and modes cannot create a shared performance baseline',t=>{
  const directory=scratch(t);
  function trial(change){
    let attempt=0;
    return runPerformance({run:randomUUID(),directory,cases:['remote-hdr'],argv:['--target','qa'],update:true},()=>{
      const r=report('remote-hdr'), row=r.checks.at(-1);
      for(const segment of row.segments){
        const e=segment.displayEvidence={version:1,surface:'desktop',rate:23.976,modeHz:59.94,queueLimit:1,
          appliedDelayMs:0,sync:{state:'unverified'},cadence:{state:'unverified'}};
        change(e,attempt,segment.name);
      }
      attempt++;
      return r;
    }).comparisons[0];
  }
  for(const change of [
    (e,i)=>e.appliedDelayMs=[0,20,-20][i],(e,i)=>e.queueLimit=i?3:1,(e,i)=>e.modeHz=i?60:59.94,
    (e,i,name)=>e.appliedDelayMs=name==='play'?0:20,e=>e.appliedDelayMs=null,
    e=>e.cadence.reason='conflicting-refresh-rate']) {
    const blocked=trial(change);
    assert.equal(blocked.promote,false);
    assert.equal(blocked.status,'unverified');
    assert.deepEqual(readdirSync(directory),[]);
  }
  assert.equal(trial(()=>{}).promote,true);
});

test('mixed performance plans run QA before the lab and carry session ownership across both',t=>{
  const calls=[];
  const cases=performanceCases(['long-play','remote-hdr']);
  assert.deepEqual(cases,['remote-hdr','long-play']);
  runPerformance({run:randomUUID(),directory:scratch(t),cases,argv:['--target','qa']},(_root,_dir,id,qa)=>{
    calls.push([id,qa]);
    const r=report(id);
    if(id==='long-play') Object.assign(r.checks.at(-1),{environment:'local-emby',verified:true,reported:true,
      memory:{samples:61,withinLimit:true,peakPermille:500}});
    return r;
  });
  assert.deepEqual(calls,cases.flatMap(id=>Array(3).fill([id,true])));
});

test('lost application child receipts stop later application runs, ordinary functional failures do not',t=>{
  for(const broken of [()=>{throw Error('runner exited')},()=>({status:'pass'}),id=>({...report(id),status:'fail'})]){
    const result=runPerformance({run:randomUUID(),directory:scratch(t),cases:['remote-hdr','long-play'],
      argv:['--target','qa']},(_root,_dir,id)=>broken(id));
    const failed=result.rounds[0].functional==='fail';
    assert.equal(result.rounds.length,failed?2:1);
    assert.equal(result.comparisons.at(-1).reason==='restore-pending',!failed);
  }
});

test('failed restoration prevents the remaining application workloads',t=>{
  let calls=0;
  const result=runPerformance({run:randomUUID(),directory:scratch(t),cases:['remote-base','remote-dv5','long-play'],
    argv:['--target=qa']},(_root,_dir,id)=>{
    calls++;
    const r=report(id);
    r.checks.at(-1).restorePending=true;
    return r;
  });
  assert.equal(calls,1);
  assert.equal(result.status,'unverified');
  assert.ok(result.comparisons.slice(1).every(c=>c.reason==='restore-pending'));
});

test('slow but correct remains functional, fast incorrect and missing evidence are ineligible',t=>{
  const directory=scratch(t);
  assert.deepEqual(performanceCases(['auth-layout','focus-web','remote-hdr']),['focus-web','remote-hdr']);
  const run=(update,change=()=>{})=>runPerformance({
    run:randomUUID(),directory,cases:['focus-web','remote-hdr'],argv:['--target=qa'],update
  },(_root,_dir,id,qa)=>{
    assert.equal(qa,id==='remote-hdr');
    const r=report(id);
    change(r,id);
    return r;
  });
  assert.equal(run(false).status,'unverified');
  assert.deepEqual(readdirSync(directory),[]);
  const init=run(true);
  assert.equal(init.status,'unverified');
  assert.ok(init.comparisons.every(c=>c.promote));
  assert.equal(run(false).status,'pass');
  const slow=run(false,(r,id)=>{
    if(id==='focus-web') r.checks[2].tabs.readyP95=101;
    else r.checks.at(-1).resumeToSampleMs=8100;
  });
  assert.equal(slow.status,'fail');
  assert.ok(slow.rounds.every(row=>row.functional==='pass'));
  assert.ok(slow.comparisons.every(c=>c.status==='fail'));
  for(const change of [r=>r.status='fail',r=>r.checks.at(-1).status='unverified',
      r=>r.checks.push(r.checks.at(-1)),r=>r.checks[1].status='fail']) {
    const result=run(true,change);
    assert.equal(result.status,'unverified');
    assert.equal(result.rounds.length,2);
    assert.ok(result.comparisons.every(c=>c.samples===0 && !c.promote));
  }
  const incomplete=report('remote-base');
  incomplete.checks.at(-1).detailPath=false;
  assert.throws(()=>performanceSample(incomplete,'remote-base'));
});
