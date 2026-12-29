import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {diagnostics,firstStopPosition,interruptedPosition,assessPlayback,assessRoutes} from './release-evidence.mjs';
import {execFileSync} from 'node:child_process';
import {digest,verifyRelease,releaseSource,recordPublish} from './identity.mjs';
import {gate} from './policy.mjs';

const epoch=1770000000000,version='1.2.3.0',nonce='a'.repeat(32);
const login={username:'demo',serverUrl:'https://main.test:443',alternate:'https://alt.test',lines:['https://main.test:443','https://alt.test']};
const target={itemId:'item',sourceId:'version'};
const start=(pid,ms)=>({pid,started:String((BigInt(epoch+ms)+11644473600000n)*10000n)});
const tag=(v,key=nonce)=>digest(key+'\n'+v);
const session=(i,key=nonce)=>[tag(i?'https://alt.test':'https://main.test',key),tag(login.username,key)].join(' ');
const action=(t,action,index)=>({t:t+epoch,action,index});
const trace=(events,pid=123,key=nonce)=>events.map(([t,id,event],i)=>[epoch+t,pid,key,i+1,id,event].join(' '));
const files=[['app','hash']];
function fixture(){
  const events=[],actions=[],data=['t 0 '+epoch];
  const emit=(t,id,s)=>events.push([t,id,s]);
  const input=(t,s)=>actions.push(action(t,s));
  const open=(t,id,ticks,i=0)=>{
    emit(t,id,'open '+session(i)+' '+tag(target.itemId)+' '+tag(target.sourceId)+' '+ticks+' 1 -1');
    emit(t+1,id,'stream h264 1920x1080 30.000 range=Sdr primaries=bt709 transfer=bt709 dv=False profile=0 compatibility=0 hdr10base=False');
    emit(t+2,id,'display status=Off available=False active=False tenBit=False format=B8 swap=RGB_FULL_G22_NONE_P709 input=RGB output=RGB validated=True');
  };
  let frames=0;
  function samples(t,id,base,length) {
    for(let m=0;m<=length;m+=500) {
      const ticks=base+m*10000;
      emit(t+m,id,'metrics '+[frames+=15,frames*1600,ticks].join(' '));
      emit(t+m,id,'quality '+ticks+' 0 0 1 0 41.6 41.6 0 0 Playing');
    }
  }
  emit(1,0,'launch '+version);emit(2,0,'session '+session(0));
  ['launched','home','search-entry','search','card-click','source-select','play-click'].forEach((s,i)=>input(i+1,s));
  open(10,1,0);samples(1000,1,0,30000);
  input(31010,'pause');emit(31015,1,'paused 300000000');
  input(32999,'resume');emit(33000,1,'resume 300000000');samples(33010,1,300000000,10000);
  input(43020,'seek-right');input(43140,'seek-right');input(43260,'seek-left');
  emit(43021,1,'seek-origin 400000000');emit(44000,1,'seek-start 500000000');
  emit(44050,1,'seek-complete');emit(44051,1,'landing target=500000000 first=500000000 recovery=50 driftP99=0');
  samples(44060,1,500000000,10000);
  input(54065,'back');emit(54100,1,'returned');emit(54101,1,'stop-report accepted');
  input(54200,'return-focus');input(54400,'return-key');input(56900,'source-select');input(57000,'replay-click');
  open(60000,2,600000000);samples(60500,2,605000000,5000);
  for(const [id,t,route,clock] of [[3,66000,1,660000000],[4,70500,0,705000000]]){
    input(t-100,id===3?'route-outbound':'route-home');
    emit(t-50,id,'route-check '+session(route).split(' ')[0]);
    emit(t-20,id-1,'stop-continued '+id);
    open(t,id,clock,route);
    emit(t+15,id,'route-commit '+session(route).split(' ')[0]);
    samples(t+500,id,clock+5000000,3500);
  }
  input(74600,'back');emit(74620,4,'stop-report accepted');emit(74621,4,'returned');
  input(74650,'return-focus');input(74730,'return-key');input(74900,'returned');input(75000,'stopped');
  for(let t=0;t<=75000;t+=40)data.push('v '+t*10000+' '+t,'a '+t*10000+' 10 480 0');
  return {run:'1'.repeat(32),category:'sdr',target,login,observation:{data},events,
    app:{files,version,starts:[start(123,0)],actions,lines:trace(events)}};
}

test('a late runtime failure invalidates an otherwise complete release run',()=>{
  const f=fixture();
  for(const fault of ['app-unhandled 8001010E','webview-failed','teardown-failed','playback-failed timeout']){
    f.app.lines=trace([...f.events,[74999,fault.startsWith('playback-failed')?1:0,fault]]);
    const {release,lines}=assessPlayback(f);
    assert.equal(release.status,'fail');
    assert.equal(release.reason,'app-lifecycle');
    assert.deepEqual(lines,[]);
  }
});

test('Release separates displayed-frame timing from raw clock continuity and replay',()=>{
  const f=fixture();
  let submitted=36;
  const withFeedback=f.events.flatMap(row=>{
    const [t,id,s]=row;
    if(s.startsWith('stream ')) return [[t,id,'output-mode 59.940'],row];
    if(!s.startsWith('metrics ')) return [row];
    const wait=id===2?8:125;
    // The same estimated latency can recur while fresh frames are displayed.
    submitted+=15;
    return [[t,id,'presentation 5 1 '+[submitted,submitted-3,submitted-4].join(' ')+
      ' 32 31 59.940 '+wait+' '+(wait+1)+' 40 -36.125'],row];
  });
  f.app.lines=trace(withFeedback);
  const {release,lines}=assessPlayback(f);
  assert.equal(release.status,'pass');
  assert.equal(release.modeRefreshHz,59.94);
  assert.equal(release.segments.length,3);
  for(const s of release.segments) {
    assert.equal(s.presentation.returnToDisplayMs,125);
    assert.equal(s.sustained,undefined);
  }
  assert.equal(release.replayPresentation.returnToDisplayMs,8);
  assert.deepEqual(release.route.presentation.map(p=>p.direction),['outbound','home']);
  assert.ok(lines.some(l=>l.includes(' presentation ')));
  // Frozen counters must never make an old snapshot look current.
  f.app.lines=trace(withFeedback.map(([t,id,s])=>[t,id,
    s.replace(/^presentation 5 1 \d+ \d+ \d+ /,'presentation 5 1 36 33 32 ')]));
  const stale=assessPlayback(f).release;
  for(const s of [...stale.segments,{presentation:stale.replayPresentation}]) {
    assert.equal(s.presentation.state,'unavailable');
    assert.equal(s.presentation.returnToDisplayMs,null);
    assert.equal(s.presentation.outputLeadMs,null);
  }
  for(const bad of ['output-mode NaN','presentation 5 1 36 33 32 32 31 59.940 8 9 40 private','av-offset 2500001']) {
    f.app.lines=trace([withFeedback[0],[1,0,bad],...withFeedback.slice(1)]);
    const result=assessPlayback(f);
    assert.equal(result.release.status,'unverified');
    assert.deepEqual(result.lines,[]);
  }
});

test('the Release reader carries paired display evidence through seek, replay and both routes',()=>{
  const f=fixture();
  let i=0;
  const rows=f.events.flatMap(([t,id,s])=>{
    if(s.startsWith('stream ')) return [[t,id,'output-mode 59.940'],[t,id,s.replace('30.000','23.976')]];
    if(!s.startsWith('metrics ')) return [[t,id,s]];
    const n=100+12*i, lead=t<32000?120:-100;
    const counts=[id,n,n-2,n-3,n-5,1+i,1,0,n-2,1,0,48+6*i,49+6*i,0];
    i++;
    return [[t,id,'cadence '+counts.join(' ')],
      [t,id,'presentation '+[id,1,n,n-1,n-2,32,32,59.94,11,12,40,lead].join(' ')],
      ...(lead<0?[[t,id,'av-offset 1000000']]:[]),[t,id,s]];
  });
  f.app.lines=trace(rows);
  const {release}=assessPlayback(f);
  assert.equal(release.status,'pass');
  for(const [i,phase] of release.segments.entries()) {
    const e=phase.displayEvidence;
    assert.equal(e.sync.state,'measured');
    assert.equal(e.sync.residualMs,i?0:120);
    assert.equal(e.sync.sustained.leadMs,i?null:120);
    assert.equal(e.cadence.holds.p99Refreshes,'3');
    assert.equal(e.cadence.ratePct,8.333);
  }
  assert.equal(release.replayDisplayEvidence.sync.residualMs,0);
  assert.deepEqual(release.route.observations.map(r=>r.sync.state),['partial','partial']);
  assert.ok(release.route.observations.every(r=>r.cadence.holds.checked>0));
  f.app.lines=trace(rows.map(([t,id,s])=>[t,id,s.replace(/^cadence [0-9]+ /,'cadence invalid ')]));
  assert.equal(assessPlayback(f).release.status,'unverified');
});

test('Release scores the applied per-sample offset independently of direct display availability',()=>{
  function check(raw,delay,stale=false) {
    const f=fixture();
    let i=0;
    f.app.lines=trace(f.events.flatMap(([t,id,s])=>{
      if(id!==1||t<33010||t>43010||!s.startsWith('metrics '))return [[t,id,s]];
      const fields=s.split(' '),value=delay(i++);
      fields[3]=String(+fields[3]+raw(value)*10000);
      return [[t-Number(stale),id,'av-offset '+value*10000],[t,id,fields.join(' ')]];
    }));
    return assessPlayback(f).release;
  }
  for(const sign of [-1,1]) {
    const delay=()=>sign*125;
    const correct=check(d=>-d,delay);
    assert.equal(correct.status,'pass');
    assert.equal(correct.segments[1].adjustedClock.level,'clear');
    assert.equal(correct.segments[1].rawClock.level,'severe');
    const missed=check(()=>0,delay);
    assert.deepEqual(missed.issues,['resume-sustained-offset']);
    assert.equal(missed.segments[1].sustained.medianMs,sign*125);
    assert.equal(check(d=>-d,i=>sign*Math.min(175,15+i*10)).status,'pass');
    assert.equal(check(d=>-d,delay,true).status,'unverified');
  }
});

test('replay and line changes only apply the paired delay to separation',()=>{
  function trial(raw,delay,ids){
    const f=fixture();
    f.app.lines=trace(f.events.flatMap(([t,id,s])=>{
      if(!ids.includes(id)||!s.startsWith('quality ')) return [[t,id,s]];
      return [[t,id,s.replace(/^quality (\d+)/,(_,v)=>'quality '+(+v-raw*10000))]];
    }).flatMap(([t,id,s])=>ids.includes(id)&&s.startsWith('metrics ')?
      [[t,id,'av-offset '+delay*10000],[t,id,s]]:[[t,id,s]]));
    return assessPlayback(f).release;
  }
  for(const sign of [1,-1]){
    const r=trial(260*sign,-250*sign,[2,3,4]);
    assert.equal(r.status,'pass');
    assert.equal(r.replayClock.raw.level,'severe');
    assert.equal(r.replayClock.adjusted.level,'clear');
    assert.equal(r.route.status,'pass');
    assert.ok(r.route.observations.every(e=>!e.rawClock.coherent&&e.adjustedClock.coherent));
    const failed=trial(0,125*sign,[2]);
    assert.equal(failed.status,'fail');
    assert.ok(failed.issues.includes('replay-sustained-offset'));
    const badRoute=trial(150*sign,125*sign,[3,4]);
    assert.equal(badRoute.route.status,'fail');
  }
});

test('advancing Release clocks with zero drops still expose persistent lip-sync offsets',()=>{
  // Model a 23.976 fps source. The old 250 ms continuity check accepts both
  // offsets even when they persist for the entire phase.
  function check(lead) {
    const f=fixture();
    for(const row of f.events) {
      const [t,id,value]=row;
      if(value.startsWith('stream ')) row[2]=value.replace('30.000','23.976');
      if(id!==1||!value.startsWith('metrics ')) continue;
      const fields=value.split(' ');
      fields[3]=String(+fields[3]+lead(t)*10000);
      row[2]=fields.join(' ');
    }
    f.app.lines=trace(f.events);
    return assessPlayback(f).release;
  }
  const steady=check(t=>t<=31000?119:t>=44060?60:0);
  assert.equal(steady.status,'fail');
  assert.deepEqual(steady.issues,['play-sustained-offset']);
  assert.equal(steady.segments[0].sustained.medianMs,119);
  assert.equal(steady.segments[2].sustained.medianMs,60);
  const late=check(t=>t>=33010&&t<=43010?-110:0);
  assert.deepEqual(late.issues,['resume-sustained-offset']);
  assert.deepEqual(check(t=>t>=44060?115:0).issues,['seek-sustained-offset']);
  const mixed=check(t=>t<=25500?60:t<=31000?119:0);
  assert.deepEqual(mixed.issues,['play-sustained-offset']);
  assert.equal(mixed.segments[0].sustained.medianMs,119);
  const advisory=check(t=>t<=31000?80:0);
  assert.equal(advisory.status,'pass');
  assert.equal(advisory.segments[0].sustained.medianMs,80);
  // A two-frame catch-up at startup and small signed variations after
  // resume/seek must keep their original result.
  assert.equal(check(t=>t===1000?93:t<6000?49:t<33000?10:t<44000?26:3).status,'pass');
  assert.equal(check(t=>t<4500?119:0).status,'pass');
});

test('only a recent interrupted UI seek on the same source can supply the previous clock',()=>{
  const {app,events}=fixture();
  const rows=events.filter(([t])=>t<=44000);
  const recover=(overrides={},pin=target,age=60000)=>interruptedPosition(
    {...app,reason:'missing-seek-complete',lines:trace(rows),...overrides},login,pin,epoch+age);
  assert.deepEqual(recover(),{lastTestTicks:400000000,interruptedAt:epoch+43010});
  for(const changes of [{reason:'uia-timeout'},{restorePending:true},{actions:[]},{lines:app.lines},
    {lines:trace(rows.slice(1))},{lines:trace(rows.filter(([t])=>t!==43010&&t!==42510))},
    {lines:trace([...rows,[44001,1,'stop-report accepted']])}]) assert.equal(recover(changes),undefined);
  assert.equal(recover({},{...target,sourceId:'foreign'}),undefined);
  assert.equal(recover({},target,2000000),undefined);
});

test('Release assessment requires independent UI actions, actual opens, clocks, route commits and output',()=>{
  const f=fixture();
  const {release,lines}=assessPlayback(f);
  assert.equal(release.status,'pass',JSON.stringify(release));
  assert.equal(release.resumeToSampleMs,3500); // Includes the actual open, starting at the UI action.
  assert.ok(release.route?.roundTrip);
  assert.equal(release.run,undefined);
  for(const value of [nonce,tag('item'),'main.test',login.username]) assert.ok(!JSON.stringify({release,lines}).includes(value));
  const mutate=fn=>assessPlayback({...f,app:{...f.app,lines:trace(fn(structuredClone(f.events)))}}).release;
  assert.equal(mutate(rows=>rows.filter(([,id,s])=>id!==4||!s.startsWith('route-commit'))).route.status,'unverified');
  assert.equal(mutate(rows=>rows.map(([t,id,s])=>[t,id,id===3&&s.startsWith('route-commit')?'route-rollback':s])).route.status,'fail');
  for(const [before,after] of [['660000000','1000000'],['705000000','1705000000']]) {
    const r=mutate(rows=>rows.map(([t,id,s])=>[t,id,id>=3?s.replace(before,after):s]));
    assert.equal(r.route.status,'fail');
  }
  assert.equal(mutate(rows=>rows.map(([t,id,s])=>[t,id,id===2?s.replace(tag('item'),tag('other')):s])).status,'fail');
  assert.equal(mutate(rows=>rows.filter(([,id,s])=>id!==1||!s.startsWith('stop-report'))).status,'unverified');
  assert.equal(assessPlayback({...f,observation:{data:f.observation.data.slice(0,3300)}}).release.route.status,'unverified');
  assert.equal(assessPlayback({...f,app:{...f.app,actions:f.app.actions.filter(e=>e.action!=='card-click')}}).release.status,'unverified');
});
test('out of order, stale, incomplete, suspended or cross-process telemetry cannot be used',()=>{
  const {app}=fixture();
  for(const change of [app.lines.slice(1),app.lines.toSpliced(2,1),app.lines.map(l=>l.replace(' 123 ',' 124 ')),
      app.lines.map(l=>l.replace('launch '+version,'launch 1.2.5.0')),app.lines.map(l=>l.replace('returned','system-suspending'))])
    assert.equal(diagnostics(change,app.starts,version),undefined);
  assert.equal(diagnostics(app.lines,[start(123,900)],version),undefined);
});
test('normal UI selection, restart into new process, persisted route and original restoration are separate facts',()=>{
  const first=trace([[1,0,'launch '+version],[2,0,'session '+session(0)],[40,0,'session '+session(1)]]);
  const key='c'.repeat(32);
  const second=trace([[100,0,'launch '+version],[101,0,'session '+session(1,key)],[150,0,'session '+session(0,key)]],456,key);
  const app={version,files,starts:[start(123,0),start(456,99)],lines:[...first,...second],actions:[
    action(3,'restored',0),action(15,'route-select',1),action(41,'route-selected',1),action(99,'restarted'),
    action(118,'route-persisted',1),action(130,'route-select',0),action(155,'route-selected',0),action(156,'route-restored',0)]};
  assert.equal(assessRoutes(app,login).status,'pass');
  assert.equal(assessRoutes({...app,lines:[...first,...second.slice(0,-1)]},login).status,'fail');
  assert.equal(assessRoutes({...app,lines:[...first,...first]},login).status,'unverified');
});
test('an older or duplicate success cannot conceal a real failure',()=>{
  const report={case:'remote-base',build:'b',run:'r',status:'fail'};
  assert.equal(gate({cases:['remote-base']},[report,{...report,status:'pass'}],'b','r').status,'fail');
});
test('Release accepts only this worktree NativeAOT and Dv5 build pair',t=>{
  const root=mkdtempSync(join(tmpdir(),'noira-release-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const app=join(root,'src/NoiraPlayer.App/bin/Dv5/x64/Release/net/win-x64/native');
  const native=join(root,'src/NoiraPlayer.Native/x64/Release/NoiraPlayer.Native/Dv5');
  mkdirSync(app,{recursive:true});mkdirSync(native,{recursive:true});
  writeFileSync(join(app,'NoiraPlayer.App.exe'),'release');writeFileSync(join(native,'NoiraPlayer.Native.dll'),'dv');
  const pair=(exe,dll)=>[['NoiraPlayer.App.exe',digest(exe)],['NoiraPlayer.Native.dll',digest(dll)]];
  execFileSync('git',['init','-q'],{cwd:root});
  writeFileSync(join(root,'src/NoiraPlayer.Native/Playback.vcxproj'),'native');
  const project=join(root,'src/NoiraPlayer.App/App.csproj');
  writeFileSync(project,'v1');
  writeFileSync(join(root,'.gitignore'),'bin/\nx64/\n');
  assert.ok(!verifyRelease(root,pair('release','dv')));
  const source=releaseSource(root);
  recordPublish(root,source);
  assert.ok(verifyRelease(root,pair('release','dv')));
  assert.ok(!verifyRelease(root,pair('debug','dv')));
  assert.ok(!verifyRelease(root,pair('release','old')));
  writeFileSync(project,'v2');
  assert.ok(!verifyRelease(root,pair('release','dv')));
  assert.throws(()=>recordPublish(root,source),/changed/);
});

function assessClockOffset(offset) {
  const f=fixture();
  const rows=f.events.map(([t,id,s])=>{
    const fields=s.split(' '), name=fields[0];
    const index={open:5,metrics:3,quality:1}[name];
    if(index) fields[index]=+fields[index]+offset(id,name,t);
    return [t,id,fields.join(' ')];
  });
  return assessPlayback({...f,app:{...f.app,lines:trace(rows)}}).release;
}

test('Release compares the first paired clocks with the actual opening position',()=>{
  assert.equal(assessClockOffset((id,name)=>name==='quality'?800000:0).status,'pass');
  // Both clocks progress perfectly from zero despite a nonzero requested start.
  const wrong=assessClockOffset((id,name)=>id===1&&name==='open'?300000000:0);
  assert.notEqual(wrong.status,'pass');
});

test('a bad replay clock cannot become the reference for two otherwise consistent handoffs',()=>{
  for(const both of [false,true]) {
    const release=assessClockOffset((id,name,t)=>{
      if(id===2 && t>=61500 && (both||name==='metrics')) return 300000000;
      return id>=3?300000000:0; // Both new opens and their samples follow the wrong audio.
    });
    assert.notEqual(release.status,'pass','replay');
    assert.notEqual(release.route?.status,'pass','route');
  }
});

test('both route handoffs require the prior position, paired clocks and real-time progress',()=>{
  for(const [open,first] of [[3,66500],[4,71000]]) {
    const check=(offset,why)=>assert.equal(assessClockOffset(offset).route.status,'fail',open+' '+why);
    check(id=>id>=open?300000000:0,'wrong open and matching samples');
    for(const stamp of [first,first+1500]) {
      check((id,name,t)=>id===open&&t===stamp&&name==='quality'?3000000:0,'300 ms A/V skew at '+stamp);
    }
    // One clock gains 490 ms, the other 245 ms. They stay within 250 ms of one another.
    for(const faster of ['metrics','quality']) {
      check((id,name,t)=>id===open&&t>=first?(t-first)*(name===faster?1400:700):0,faster+' drift');
    }
  }
});

test('the accepted first stop is retained without claiming a successful second open',()=>{
  const {app,events}=fixture();
  const rows=events.filter(([t])=>t<=54101);
  const first=(events,pin=target)=>firstStopPosition({...app,lines:trace(events),
    actions:app.actions.filter(a=>a.t<epoch+56000)},login,pin,0);
  assert.equal(first(rows),600000000);
  assert.equal(first(rows.slice(0,-1)),undefined);
  assert.equal(first(rows,{...target,itemId:'other'}),undefined);
  assert.equal(first([...rows,[54103,1,'stop-report accepted']]),undefined);
  assert.equal(first([...rows.slice(0,-1),[54102,1,'stop-report failed']]),undefined);
});
