import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { network, scenarios } from './emby-network.mjs';
import { labOptions, schedule } from './emby-lab.mjs';
import { recoveryWindows, stability } from './emby-endurance.mjs';
import { assess, fields, columns, summarize, validateSet } from './emby-evidence.mjs';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { digest } from './identity.mjs';
import { compare, statistics } from './emby-compare.mjs';
import { select, gate } from './policy.mjs';

const config={durationSeconds:10,profiles:[{name:'paced',mbps:60},
  {name:'cut',mbps:60,events:[{atByte:256,disconnect:true}]}]};

function sample(ms,frames) {
  return {...Object.fromEntries(columns.map(k=>[k,0])),ms,frames,videoTicks:ms*10000,audioTicks:ms*10000};
}

function fixture(c) {
  const metrics={...Object.fromEntries(fields.map(k=>[k,1])),renderedVideoFrames:240,
    observedSampleWallClockDurationMs:10000,playbackFailed:0,fatalReadErrorCode:0,
    audioClockTicks:1e8,videoPositionTicks:1e8};
  const samples=[sample(100,1),sample(4000,80),sample(8700,190),sample(9800,230)];
  const playback={opened:true,stage:'completed',exit:0,codec:'h264',metrics,samples,buffers:[],
    provider:c.profile.reader==='file'?'ffmpeg-builtin':'windows-loopback-avio'};
  const trace={bytes:512,bins250ms:[256,256],errors:[],events:[],
    requests:[{atMs:0,offset:0,strongTag:true,status:206,bytes:512}]};
  if(c.profile.events) {
    trace.events.push({...c.profile.events[0],request:0,actualMs:3000,offset:256,nextWriteMs:3500});
    trace.requests[0].bytes=256;
    trace.requests.push({atMs:3400,offset:256,ifRange:true,strongTag:true,status:206,bytes:256});
  }
  return {...c,durationSeconds:10,playback,trace:c.profile.reader==='file'?undefined:trace,openMs:100};
}

function makeSet(folder,repeat=1) {
  const manifest={schema:2,run:randomUUID(),source:digest('build'),helper:digest('helper'),machine:digest('machine'),
    sample:digest('sample'),budget:'host',policy:'adaptive',serverVersion:'test',repeat,
    ...schedule(config,labOptions(['--lab-repeat='+repeat]))};
  const key=digest(JSON.stringify(manifest));
  if(folder) writeFileSync(join(folder,'lab-manifest.json'),JSON.stringify(manifest));
  const attempts=manifest.cases.map(c=>{
    const e={...fixture(c),sample:manifest.sample,manifest:key};
    const raw=JSON.stringify(e);
    if(folder) writeFileSync(join(folder,c.attempt+'.json'),raw);
    return {...summarize(e),sha256:digest(raw)};
  });
  return {case:'emby-lab',run:manifest.run,build:manifest.source,status:'pass',evidence:'trace',validated:true,
    environment:'local-emby-headless',sample:manifest.sample,durationSeconds:10,intact:true,manifest,attempts};
}

test('lab plans cannot satisfy application or native matrix coverage',()=>{
  const plan=select([],{lab:true}),r=makeSet();
  const check=(p,row)=>gate(p,[row],r.build,r.run).status;
  assert.equal(check(plan,r),'pass');
  assert.equal(check(plan,{...r,attempts:r.attempts.slice(1)}),'unverified');
  assert.equal(check(plan,{...r,intact:false}),'unverified');
  assert.equal(check(select([],{module:'native'}),r),'unverified');
  assert.equal(check(select([],{full:true}),r),'unverified');
});

test('evidence replay rejects missing, duplicate, cross-run, edited and extra attempts',t=>{
  const folder=mkdtempSync(join(tmpdir(),'noira-evidence-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const r=makeSet(folder,3);
  assert.equal(validateSet(folder,r).length,12);
  // The report CLI reads the serialized summary, including file-only attempts.
  assert.equal(validateSet(folder,JSON.parse(JSON.stringify(r))).length,12);
  for(const change of [x=>x.attempts.pop(),x=>x.attempts[0].status='fail',
    x=>x.attempts[1].attempt=x.attempts[0].attempt,x=>x.manifest.run=randomUUID(),
    x=>x.manifest.source=digest('other'),x=>x.manifest.cases[4].round=1]){
    const copy=structuredClone(r);
    change(copy);
    assert.throws(()=>validateSet(folder,copy));
  }
  writeFileSync(join(folder,r.attempts[0].attempt+'.json'),'{}');
  assert.throws(()=>validateSet(folder,r));
  writeFileSync(join(folder,randomUUID()+'.json'),'{}');
  assert.throws(()=>validateSet(folder,r),/incomplete/);
});

test('repeat schedule rotates controls, pins the source window and rejects invalid options',()=>{
  const plan=schedule(config,labOptions(['--lab-reader=both','--lab-repeat=3','--lab-profile=cut']));
  assert.equal(plan.cases.length,21);
  assert.equal(plan.cases[7].profile.name,'clean');
  for(const arg of ['repeat=0','repeat=10','reader=auto','seconds=241','seconds=3','profile=missing'])
    assert.throws(()=>schedule(config,labOptions(['--lab-'+arg])));
});

test('soak is opt-in, includes matched controls and requires the full pinned window',()=>{
  const plan=seconds=>schedule({...config,durationSeconds:seconds},labOptions(['--lab-profile=soak']));
  const burst=seconds=>schedule({...config,durationSeconds:600},
    labOptions(['--lab-profile=burst','--lab-seconds='+seconds]));
  assert.throws(()=>burst(29),/clip-too-short/);
  assert.equal(burst(30).cases.at(-1).profile.events.length,6);
  assert.throws(()=>plan(599),/clip-too-short/);
  assert.throws(()=>plan(3601),/invalid/);
  assert.equal(plan(3600).durationSeconds,3600);
  const profiles=plan(600).cases.map(c=>c.profile);
  assert.deepEqual(profiles.map(p=>p.name),['file','clean','steady','soak']);
  const [, ,steady,soak]=profiles;
  assert.equal(steady.mbps,soak.mbps);
  assert.equal(steady.latencyMs,soak.latencyMs);
  assert.equal(soak.events.length,24);
  assert.equal(soak.events.filter(e=>e.disconnect).length,8);
  assert.equal(schedule(config,labOptions([])).cases.length,4);
});

test('late playback progress cannot mask a stalled earlier recovery',()=>{
  const e=fixture(schedule(config,labOptions([])).cases.at(-1));
  const events=[{atMs:3000,pauseMs:500},{atMs:6500,pauseMs:400}];
  e.profile.events=events;
  e.trace.events=events.map(p=>({...p,request:0,offset:128,actualMs:p.atMs,nextWriteMs:p.atMs+p.pauseMs}));
  e.playback.samples.splice(2,0,sample(4800,80),sample(6000,80));
  assert.equal(assess(e),'no-playback-resume');
  e.playback.samples[3].frames++;
  assert.equal(assess(e),'ok');
  const windows=recoveryWindows([{actualMs:100,nextWriteMs:3650},{actualMs:4000,nextWriteMs:6900}],e.playback.samples,100);
  assert.deepEqual(windows,[{first:0,last:1,reason:'ok',advanceObservedMs:3000}]);
  assert.equal(recoveryWindows([{nextWriteMs:0}],[sample(100,1),sample(900,1),sample(25000,9)],0)[0].reason,
    'no-playback-resume');
});

test('stationary time excludes blind gaps and memory change uses disjoint medians',()=>{
  const samples=Array.from({length:400},(_,i)=>sample(i*250,i));
  samples[2].frames=1;
  samples.splice(8,2);
  const memory=samples.map(({ms})=>({ms,privateBytes:ms>=70000?150:100,workingSetBytes:80}));
  memory.at(-1).privateBytes=300;
  const s=stability({samples,memory,metrics:{observedSampleWallClockDurationMs:100000}});
  assert.deepEqual(s,{maxSampleGapMs:750,stationaryMs:250,longestStationaryMs:250,privatePeakBytes:300,
    workingSetPeakBytes:80,privateChangeBytes:50});
  const e=fixture(schedule(config,labOptions([])).cases.at(-1));
  e.playback.memory=e.playback.samples.map(({ms})=>({ms,privateBytes:100,workingSetBytes:80}));
  e.playback.metrics.maxFrameGapMs=500;
  assert.equal(summarize(e).status,'pass');
  assert.equal(summarize(e).continuous,false);
  assert.equal(summarize(e).privateChangeBytes,null);
  e.playback.memory.pop();
  assert.equal(assess(e),'missing-memory');
});

test('continuity uses non-preroll drops and withholds verdicts for missing or inverted counters',()=>{
  const e=fixture(schedule(config,labOptions([])).cases.at(-1));
  e.playback.memory=e.playback.samples.map(({ms})=>({ms,privateBytes:100,workingSetBytes:80}));
  const m=e.playback.metrics;
  m.seekPrerollDroppedFrames=96;
  for(const [total,extra] of [[96,0],[98,2],[100,4]]) {
    m.droppedVideoFrames=total;
    const row=summarize(e);
    assert.equal(row.drops,extra);
    assert.equal(row.continuous,extra<=2);
  }
  for(const total of [95,null,undefined,100.5,Number.MAX_SAFE_INTEGER+1]) {
    m.droppedVideoFrames=total;
    const row=summarize(e);
    assert.equal(row.status,'unverified');
    assert.equal(row.drops,null);
    assert.equal(row.continuous,undefined);
  }
  m.droppedVideoFrames=100;
  delete m.seekPrerollDroppedFrames;
  assert.equal(assess(e),'missing-metrics');
  m.seekPrerollDroppedFrames=0;
  assert.equal(summarize(e).drops,100);
  delete e.playback.samples[1].preroll;
  assert.equal(assess(e),'missing-metrics');
});

test('invalid, ambiguous and overlapping schedules fail before playback',()=>{
  const profile={name:'link',mbps:60};
  const build=(...profiles)=>scenarios({durationSeconds:12,profiles});
  assert.equal(build(profile).length,3);
  for(const events of [[{atMs:1,pauseMs:100},{atMs:50,disconnect:true}],
    [{atMs:1,pauseMs:100,mbps:30}],[{atMs:12000,disconnect:true}],[{atByte:0,disconnect:true}]])
    assert.throws(()=>build({...profile,events}));
  assert.throws(()=>build(profile,profile));
  assert.throws(()=>build({...profile,name:'file'}));
  assert.throws(()=>build({...profile,url:'invalid'}));
});

test('an open failure is not missing post-open telemetry and cannot be compared',()=>{
  const e=fixture(schedule(config,labOptions([])).cases.at(-1));
  e.playback.opened=false;
  e.playback.metrics={};
  e.playback.exit=2;
  assert.equal(assess(e),'native-error');
  e.playback.exit=0;
  assert.equal(assess(e),'missing-metrics');
  for(const mutate of [x=>x.attempts[0].opened=false,x=>x.attempts[0].stage='started',
    x=>x.attempts[0].status='fail',x=>x.attempts[3].status='unverified']) {
    const r=makeSet(null,3);
    mutate(r);
    assert.equal(statistics(r).comparable,false);
  }
});

test('reject wrong reader, missing If-Range, a gap, timing drift and incomplete telemetry',()=>{
  const e=fixture(schedule(config,labOptions([])).cases.at(-1));
  for(const [modify,reason] of [
    [x=>x.playback.provider='instrumented-ffmpeg-avio','missing-transport'],
    [x=>x.trace.requests[1].ifRange=false,'no-range-resume'],
    [x=>x.trace.requests[1].strongTag=false,'no-range-resume'],
    [x=>x.trace.requests[1].offset=257,'no-range-resume'],
    [x=>x.trace.bins250ms[0]--,'missing-transport'],
    [x=>x.playback.metrics.observedSampleWallClockDurationMs=3000,'missing-metrics'],
    [x=>x.playback.samples[2].ms=3900,'missing-metrics'],
    [x=>x.playback.samples[2].audioTicks=null,'missing-metrics'],
    [x=>x.trace.events[0].nextWriteMs=9500,'short-recovery-window'],
    [x=>x.playback.metrics.maxConsecutiveReadErrors=11,'invalid-recovery']
  ]) {
    const copy=structuredClone(e);
    modify(copy);
    assert.equal(assess(copy),reason);
  }
  e.profile.events=[{atMs:2000,pauseMs:1500}];
  e.trace.events=[{...e.profile.events[0],actualMs:2300,request:0,offset:256,nextWriteMs:4000}];
  assert.equal(assess(e),'missed-injection');
});

test('matched repeats separate noisy results, confirmed regressions and recovered failures',()=>{
  const a=makeSet(null,3), b=makeSet(null,3);
  assert.equal(compare(a,a).status,'unverified');
  assert.equal(compare(a,makeSet()).status,'unverified');
  assert.equal(compare(a,b).status,'pass');
  for(const change of [x=>x.manifest.budget='simulated',x=>x.manifest.machine=digest('another'),
    x=>x.manifest.serverVersion='other',x=>x.manifest.cases[2].profile.mbps=30,
    x=>{x.manifest.policy='fixed'; x.manifest.source=digest('other');}]) {
    const copy=structuredClone(b);
    change(copy);
    assert.equal(compare(a,copy).status,'unverified');
  }
  const rows=b.attempts.filter(x=>x.name==='cut');
  rows[0].maxGapMs=500;
  assert.equal(compare(a,b).status,'unverified');
  rows[1].maxGapMs=100;
  assert.equal(compare(a,b).status,'fail');
  const summary=statistics(b).groups.at(-1).values.maxGapMs;
  assert.equal(summary.median,100);
  assert.equal(summary.worst,500);
  for(const row of rows) { row.status='fail';row.reason='stopped-advancing'; }
  assert.equal(compare(b,a).changes.at(-1).status,'recovered');
  assert.equal(compare(a,b).changes.at(-1).status,'fail');
});

test('a successful helper exit and a matching 206 do not prove resumed frames',()=>{
  const e=fixture(schedule(config,labOptions([])).cases.at(-1));
  const {trace,playback}=e;
  const result=()=>assess(e);
  assert.equal(result(),'ok');
  playback.samples[2].frames=playback.samples[3].frames=80;
  playback.metrics.renderedVideoFrames=80;
  assert.equal(result(),'no-playback-resume');
  playback.samples[2].frames=playback.samples[3].frames=101;
  playback.metrics.renderedVideoFrames=101;
  assert.equal(result(),'stopped-advancing');
  playback.metrics.renderedVideoFrames=111;
  trace.requests[1].offset=240;
  assert.equal(result(),'ok');
  trace.requests[1].offset=257;
  assert.equal(result(),'no-range-resume');
  trace.events=[];
  assert.equal(result(),'missed-injection');
});

test('timed faults fire without another upstream byte and cannot fabricate delivery',async t=>{
  const server=createServer((req,res)=>{
    res.writeHead(206,{'Content-Range':'bytes 0-4095/4096','Content-Length':4096,ETag:'"hold"'});
    res.write(Buffer.alloc(256));
    const timer=setTimeout(()=>res.end(Buffer.alloc(3840)),1500);
    res.on('close',()=>clearTimeout(timer));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();server.closeAllConnections();});
  const upstream={url:'http://127.0.0.1:'+server.address().port,size:4096,headers:{}};
  const {trace}=await network(upstream,{events:[
    {atMs:150,mbps:3},{atMs:300,pauseMs:100},{atMs:500,disconnect:true},
  ]},async url=>{
    const res=await fetch(url,{headers:{Range:'bytes=0-'}});
    await assert.rejects(res.arrayBuffer());
  });
  assert.equal(trace.events.length,3);
  for(const event of trace.events) {
    assert.equal(event.offset,256);
    assert.equal(event.nextWriteMs,undefined);
    assert.ok(Math.abs(event.actualMs-event.atMs)<=150);
  }
  assert.deepEqual(trace.errors,[]);
});

test('loopback forwards only the pinned stream, paces, pauses and resumes at an exact cut',async t=>{
  const data=Buffer.alloc(512*1024,31);
  const server=createServer((req,res)=>{
    const offset=Number(/^bytes=(\d+)-$/.exec(req.headers.range)[1]);
    assert.equal(req.headers['x-emby-token'],'private');
    if(offset) assert.equal(req.headers['if-range'],'"v1"');
    res.writeHead(206,{'Content-Range':'bytes '+offset+'-'+(data.length-1)+'/'+data.length,
      'Content-Length':data.length-offset,ETag:'"v1"','X-Private':'secret'});
    res.end(data.subarray(offset));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>{server.close();server.closeAllConnections();});
  const upstream={url:'http://127.0.0.1:'+server.address().port,headers:{'X-Emby-Token':'private'},size:data.length};
  const get=(url,offset=0)=>fetch(url,{headers:{Range:'bytes='+offset+'-',...(offset?{'If-Range':'"v1"'}:{})}});
  const paced=await network(upstream,{mbps:8,events:[{atMs:50,pauseMs:100},{atMs:250,mbps:16}]},async url=>{
    assert.equal((await fetch(url+'/other')).status,400);
    const r=await get(url);
    assert.equal(r.headers.get('x-private'),null);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()),data);
  });
  assert.equal(paced.trace.events.length,2);
  assert.ok(paced.trace.events[0].nextWriteMs-paced.trace.events[0].actualMs>=100);
  assert.ok(paced.trace.requests[0].lastByteMs>=300);
  assert.equal(paced.trace.bytes,data.length);
  const cut=123457;
  const result=await network(upstream,{mbps:60,events:[{atByte:cut,disconnect:true}]},async url=>{
    const r=await get(url);
    let count=0;
    await assert.rejects(async()=>{for await(const part of r.body) count+=part.length;});
    assert.equal(count,cut);
    const resumed=await get(url,cut);
    assert.deepEqual(Buffer.from(await resumed.arrayBuffer()),data.subarray(cut));
  });
  assert.equal(result.trace.events.length,1);
  assert.equal(result.trace.events[0].offset,cut);
  assert.equal(result.trace.requests[1].ifRange,true);
  assert.deepEqual(result.trace.errors,[]);
  assert.doesNotMatch(JSON.stringify(result.trace),/private|secret|127\.0\.0\.1/);
});
