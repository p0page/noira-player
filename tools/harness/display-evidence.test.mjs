import assert from 'node:assert/strict';
import {test} from 'node:test';
import {displayEvidence,nativeObservation,repeatedDisplayEvidence} from './display-evidence.mjs';
import {parseCadence,presentationAt} from './presentation-timing.mjs';
import {clockWindowEvidence} from './remote-evidence.mjs';
import {syncWindows} from './integration/xbox-sync.mjs';
import {recoveryMatrix} from './native.mjs';

const mode={surface:'desktop',rate:23.976,modeHz:59.94};
const sample=(i,lead=-100,delay=100)=>({
  t:i*500,audio:(2000+i*500)*10000,video:(2000+i*500)*10000,frames:100+i*12,
  presentation:{generation:1,queueLimit:1,submitted:100+i*12,matched:99+i*12,estimated:98+i*12,
    windowMatched:32,windowEstimated:32,engineMs:42,refreshHz:59.94,outputLeadMs:lead,delayMs:delay,
    cadence:{generation:1,submitted:100+i*12,possible:98+i*12,settled:97+i*12,
      checked:95+i*12,irregular:1+i,conflicts:1,breaks:0,
      pairsSettled:98+i*12,pairConflicts:1,singleRefresh:0,twoRefresh:48+i*6,threeRefresh:49+i*6,overThree:0}}
});
const series=(n=21)=>Array.from({length:n},(_,i)=>sample(i));

test('each gap requires a real attempt with the requested compensations and valid clocks',()=>{
  const trial=gapMs=>(gapMs===1500?[0,125,-125]:[0]).map(delayMs=>({
    gapMs,delayMs,worstMs:20,stallMs:2000,presentation:{appliedDelayMs:delayMs},
    displayEvidence:{surface:'offscreen',sync:{state:'unverified'}},clock:{samples:12,medianMs:4}
  }));
  const run=rows=>({status:0,stdout:rows.map(r=>JSON.stringify(r)).join('\n')});
  const result=recoveryMatrix(gap=>run(trial(gap)));
  assert.equal(result.exit,0);
  assert.deepEqual(result.measure.trials.map(t=>t.gapMs),[1500,1500,1500,0,500,10000]);
  for(const change of [r=>r.pop(),r=>r.reverse(),r=>r[0].worstMs=100,r=>r[0].clock={},
    r=>r[0].worstMs=null,r=>r[0].worstMs=2,r=>r[0].stallMs='1000',r=>r[0].clock.samples=6.5,
    r=>r[1].presentation.appliedDelayMs=0,r=>r[0].displayEvidence.sync.state='measured']) {
    const rows=trial(1500);
    change(rows);
    assert.equal(recoveryMatrix(()=>run(rows)).exit,1);
  }
  const broken=recoveryMatrix(gap=>gap===500?{status:1}:run(trial(gap)));
  assert.equal(broken.failedGapMs,500);
  assert.equal(broken.measure.trials.length,4);
});

test('the Core snapshot and Xbox output use audio lead as positive, including intentional delays',()=>{
  for(const sign of [-1,0,1]){
    const n=nativeObservation({tracks:{audioTrackCount:1},sync:{videoPositionTicks:10000000,
      audioClockTicks:10000000+sign*1000000,audioVideoDriftMsP95:100}});
    assert.equal(n.clockLeadMs,sign*100);
    assert.equal(n.sync.state,'unverified');
    const rows=series().map((_,i)=>sample(i,sign*100,-sign*100));
    const {sync}=displayEvidence(rows,mode);
    assert.equal(sync.outputLeadMs,sign*100);
    assert.equal(sync.residualMs,0);
    assert.equal(sync.shiftMs,0);
    assert.equal(sync.state,'measured');
  }
  assert.equal(nativeObservation({tracks:{audioTrackCount:1},sync:{audioVideoDriftMsP95:100}}).clockLeadMs,null);
  assert.equal(nativeObservation({tracks:{audioTrackCount:0},sync:{audioClockTicks:9,videoPositionTicks:8}}).clockLeadMs,null);
});

test('clean audio and video clocks can coexist with delayed output and a moving phase',()=>{
  const rows=series().map((_,i)=>sample(i,100+2*i,0));
  assert.equal(clockWindowEvidence(rows,mode.rate).level,'clear');
  const {sync}=displayEvidence(rows,mode);
  assert.equal(sync.outputLeadMs,120);
  assert.equal(sync.absResidualP95Ms,138);
  assert.equal(sync.spreadMs,36);
  assert.equal(sync.shiftMs,25);
  const short=displayEvidence(rows.slice(0,10),mode).sync;
  assert.equal(short.state,'measured');
  assert.equal(short.shiftMs,null);
  assert.equal(displayEvidence(rows.slice(0,8),mode).sync.state,'partial');
});

test('a mid-playback offset in either direction survives a zero median and zero end shift',()=>{
  const rows=series(51).map((_,i)=>sample(i,(i>=10&&i<=18?110:i>=23&&i<=32?-90:0)-125,125));
  const sync=displayEvidence(rows,mode).sync;
  assert.equal(sync.residualMs,0);
  assert.equal(sync.shiftMs,0);
  assert.deepEqual(sync.sustained,{leadMs:110,lagMs:-90});
  rows[14].presentation.outputLeadMs=-125;
  assert.deepEqual(displayEvidence(rows,mode).sync.sustained,{leadMs:null,lagMs:-90});
  rows[27].presentation.windowEstimated=0;
  assert.equal(displayEvidence(rows,mode).sync.sustained,null);
});

test('late and interrupted audio estimates keep fresh subwindows and uninterrupted cadence',()=>{
  for(const gap of [false,true]){
    const rows=series(121);
    rows.forEach(({presentation:p},i)=>{
      p.estimated=Math.max(0,(i-3)*12);
      p.windowEstimated=Math.min(32,p.estimated);
      p.engineMs=i<4?0:42;
      p.outputLeadMs=i<4?0:25;
    });
    if(gap)rows[60].presentation.windowEstimated=0;
    const {sync,cadence}=displayEvidence(rows,mode);
    assert.equal(sync.state,'partial');
    assert.equal(sync.sustained,null);
    assert.equal(sync.windows.length,gap?2:1);
    assert.equal(sync.windows.at(-1).spanMs,gap?29500:58000);
    assert.ok(sync.windows.every(w=>w.sustained.leadMs===125&&w.shiftMs===0));
    assert.equal(cadence.checked,1440);
  }
});

test('no triple can be scored without a new valid display interval',()=>{
  const rows=series();
  rows.forEach(({presentation:p},i)=>{
    Object.assign(p,{submitted:1000+12*i,matched:999+10*i,estimated:998+10*i});
    Object.assign(p.cadence,{submitted:p.submitted,possible:p.submitted-2,settled:p.submitted-2,
      pairsSettled:p.submitted-1,checked:800+12*i,irregular:0,twoRefresh:450+5*i,threeRefresh:450+5*i});
  });
  assert.equal(displayEvidence(rows,mode).cadence.reason,'inconsistent-display-pairs');
});

test('never stitch a shift across discontinuities, missing samples or frozen counters',()=>{
  for(const change of [{generation:2},{delayMs:105},{queueLimit:2},{submitted:42},
    {estimated:2},{windowEstimated:0},{windowEstimated:7}]){
    const rows=series();
    Object.assign(rows[9].presentation,change);
    const {sync}=displayEvidence(rows,mode);
    assert.equal(sync.shiftMs,null);
    if('windowEstimated' in change) {
      // Preserve the other valid points without spanning the missing update.
      assert.equal(sync.samples,20);
    } else assert.notEqual(sync.state,'measured');
  }
  const gap=series();
  gap.splice(8,2);
  assert.equal(displayEvidence(gap,mode).sync.state,'partial');
  const frozen=series().map(r=>({...r,presentation:sample(0).presentation}));
  assert.equal(displayEvidence(frozen,mode).sync.state,'partial');
  const stale=series();
  stale.at(-1).presentation=undefined;
  assert.equal(displayEvidence(stale,mode).sync.shiftMs,null);
  assert.equal(displayEvidence([sample(1),sample(1)],mode).sync.reason,'invalid-time');
  assert.equal(displayEvidence(series(),{...mode,surface:'offscreen'}).sync.state,'unverified');
});

test('display segments preserve a sustained offset after an interruption without bridging the gap',()=>{
  for(const kind of ['delay','epoch','time','missing']) {
    const rows=series(121).map((_,i)=>sample(i,25,100));
    if(kind==='delay')rows[0].presentation.delayMs=50;
    if(kind==='epoch')rows[0].presentation.generation=9;
    if(kind==='time')rows.splice(1,2);
    if(kind==='missing')delete rows[0].presentation;
    const result=displayEvidence(rows,mode);
    assert.notEqual(result.sync.state,'measured');
    assert.equal(result.sync.shiftMs,null);
    const final=result.windows.at(-1);
    assert.equal(final.startMs,kind==='time'?1500:500);
    assert.equal(final.sync.sustained.leadMs,125);
    assert.equal(final.cadence.checked,kind==='time'?1404:1428);
  }
});

test('independent refresh readback and physically possible counter deltas are required',()=>{
  const rows=series();
  for(const r of rows)r.presentation.refreshHz=60;
  assert.equal(displayEvidence(rows,mode).cadence.reason,'conflicting-refresh-rate');
  for(const r of rows)r.presentation.refreshHz=0;
  assert.equal(displayEvidence(rows,mode).cadence.reason,'missing-refresh-confirmation');
  const jitter=series();
  jitter[10].presentation.refreshHz=60;
  assert.equal(displayEvidence(jitter,mode).cadence.checked,240);
  for(const key of ['estimated','matched']){
    const v=series();
    if(key==='estimated')v.forEach(({presentation:p},i)=>{p.matched=99;p.estimated=70+i;});
    else v.forEach(({presentation:p},i)=>{p.submitted=100+i;p.matched=75+2*i;p.estimated=50+i;});
    const report=displayEvidence(v,mode);
    assert.equal(report.sync.reason,'inconsistent-presentation-counters');
    assert.equal(report.cadence.state,'unverified');
  }
});

test('cadence counts only eligible refresh triples and bounds unknown windows conservatively',()=>{
  const rows=series();
  const c=displayEvidence(rows,mode).cadence;
  assert.deepEqual(c,{state:'partial',possible:241,checked:240,irregular:20,missing:1,
    conflicts:0,pending:1,breaks:0,ratePct:8.333,lowerPct:8.299,upperPct:8.714,
    holds:{state:'partial',possible:241,checked:240,missing:1,conflicts:0,
      singleRefresh:0,twoRefresh:120,threeRefresh:120,overThree:0,p99Refreshes:'3'}});
  assert.equal(displayEvidence(rows,{...mode,modeHz:60}).cadence.state,'unsupported');
  assert.equal(displayEvidence(rows,{...mode,modeHz:240}).cadence.state,'unsupported');
  assert.equal(displayEvidence(rows,{...mode,rate:24}).cadence.state,'unsupported');
  assert.equal(displayEvidence(rows,{...mode,modeHz:null}).cadence.state,'unverified');
  for(const change of [r=>r[19].presentation.windowMatched=0,
    r=>r[20].presentation=r[19].presentation,r=>r[9].presentation.cadence.checked++,
    r=>r[7].presentation.cadence.possible++]) {
    const invalid=series();
    change(invalid);
    assert.equal(displayEvidence(invalid,mode).cadence.state,'unverified');
  }
  for(const r of rows) r.presentation.windowEstimated=0;
  assert.equal(displayEvidence(rows,mode).cadence.checked,240);
  assert.equal(displayEvidence(rows,mode).sync.state,'unverified');
  rows[12].presentation.cadence.checked=0;
  assert.equal(displayEvidence(rows,mode).cadence.state,'unverified');
  delete rows[12].presentation.cadence;
  assert.equal(displayEvidence(rows,mode).cadence.reason,'missing-refresh-order');
});

test('rare four-refresh holds, the open upper bucket, and impossible deltas stay distinct',()=>{
  const rows=series(), end=rows.at(-1).presentation.cadence;
  const count=()=>displayEvidence(rows,mode).cadence;
  end.overThree++;
  end.threeRefresh--;
  assert.equal(count().holds.p99Refreshes,'3');
  assert.equal(count().holds.overThree,1);
  end.overThree+=2;
  end.threeRefresh-=2;
  assert.equal(count().holds.p99Refreshes,'4+');
  end.twoRefresh++;
  assert.equal(count().state,'unverified');
});

test('same-time cadence requires the same open, generation and submission, even with a manual offset',()=>{
  const valid='1 100 98 97 95 2 1 0 98 1 0 48 49 0';
  for(const bad of ['0 100 98 97 95 2 1 0','1 100 99 97 95 2 1 0','1 100 98 99 95 2 1 0',
    '1 100 98 97 95 96 1 0','1 100 98 97 95 2 3 0','1 100 98 97 95 2 1 3',
    '1 100 98 97 95 2 -1 0'].map(s=>s+' 98 1 0 48 49 0').concat([valid+' 1',valid+'x',
      valid.replace('48 49','48 50'),valid.replace('98 1 0 48','100 1 0 48'),valid.slice(0,-2)]))
    assert.equal(parseCadence(bad.split(' ')),undefined);
  const events=['cadence '+valid,'presentation 1 1 100 99 98 32 32 59.94 10 16 41 -90',
    'av-offset 1000000','metrics 5 5 5','quality 5 Playing'].map((line,seq)=>{
      const [name,...args]=line.split(' ');
      return {t:50,pid:1,nonce:'a',id:4,seq,name,args};
    });
  assert.equal(presentationAt(events,3).cadence.checked,95);
  for(const change of [{id:2},{pid:2},{t:49},{seq:1},{nonce:'b'},{args:valid.replace('1 100','2 100').split(' ')},
    {args:valid.replace('100','101').split(' ')}]){
    const input=[{...events[0],...change},...events.slice(1)];
    assert.equal(presentationAt(input,3).cadence,undefined);
    assert.equal(presentationAt(input,3).delayMs,100);
  }
});

test('Xbox log integration keeps clock drift, output bias, and cadence separate across a seek',()=>{
  const rows=[];
  const add=(t,line)=>rows.push([t,42,'recording',rows.length+1,1,line].join(' '));
  add(1,'open');
  add(2,'stream hevc 3840x2160 23.976');
  add(3,'output-mode 59.940');
  for(const r of series()){
    const t=500+r.t, p=r.presentation;
    add(t,'cadence '+Object.values(p.cadence).join(' '));
    add(t,`presentation 1 1 ${p.submitted} ${p.matched} ${p.estimated} 32 32 59.94 12 16 42 105`);
    add(t,`metrics ${r.frames} ${r.frames} ${r.audio}`);
    add(t,`quality ${r.video} 0 0 90 0 60 50 0 0 Playing`);
  }
  add(10700,'seek-start 100000');
  add(10900,'seek-complete');
  add(11000,'metrics 42 75 1000000');
  add(11000,'quality 1000000 0 0 42 0 60 50 0 0 Playing');
  const [a,b]=syncWindows(rows);
  assert.equal(a.clock.level,'clear');
  assert.equal(a.displayEvidence.sync.residualMs,105);
  assert.equal(a.displayEvidence.cadence.irregular,20);
  assert.equal(b.displayEvidence.sync.state,'unverified');
  assert.equal(b.displayEvidence.cadence.state,'unverified');
});

test('performance comparison pools windows only within one phase and one output profile',()=>{
  const rounds=Array.from({length:3},()=>['play','resume','seek'].map(name=>({name,
    displayEvidence:displayEvidence(series(),mode)})));
  const result=()=>repeatedDisplayEvidence(rounds,3).phases;
  assert.equal(result()[0].cadence.checked,720);
  assert.equal(result()[0].cadence.holds.twoRefresh,360);
  assert.equal(result()[0].sync.outputLeadMs,-100);
  rounds[0][0].displayEvidence.modeHz=60;
  rounds[1][1].displayEvidence.sync.appliedDelayMs=55;
  rounds[2][2].displayEvidence.cadence={state:'unverified'};
  assert.equal(result()[0].state,'unverified');
  assert.equal(result()[1].sync.state,'unverified');
  assert.equal(result()[2].cadence.state,'unverified');
  assert.equal(repeatedDisplayEvidence(rounds.slice(0,2),3).state,'unverified');
});

test('cadence can lack audio estimates but cannot pool unknown or different applied delays',()=>{
  const rounds=Array.from({length:3},()=>['play','resume','seek'].map(name=>({name,
    displayEvidence:displayEvidence(series().map(s=>{
      s.presentation.windowEstimated=0;
      return s;
    }),mode)})));
  const phases=()=>repeatedDisplayEvidence(rounds,3).phases;
  assert.equal(phases()[0].sync.state,'unverified');
  assert.equal(phases()[0].cadence.checked,720);
  rounds[1][0].displayEvidence.appliedDelayMs=0;
  delete rounds[0][1].displayEvidence.appliedDelayMs;
  rounds[1][2].displayEvidence=displayEvidence(series().map((s,i)=>i===0?sample(i,-100,0):s),mode);
  assert.deepEqual(phases().map(x=>x.reason),['mixed-display-profiles','incomplete-display-profile','incomplete-display-profile']);
  assert.ok(phases().every(x=>!x.cadence));
});
