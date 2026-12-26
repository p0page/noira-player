// Compare two isolated native helpers against the same Emby static stream.
// This runner writes only numeric evidence, never the authenticated upstream.
import {spawn} from 'node:child_process';
import {readFileSync,appendFileSync,writeFileSync,createReadStream} from 'node:fs';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
import {once} from 'node:events';

async function hash(path) {
  const h=createHash('sha256');
  for await(const chunk of createReadStream(path)) h.update(chunk);
  return h.digest('hex');
}

export async function attempt(exe,url,target,{disableRecovery=false}={}) {
  const child=spawn(exe,['--stream-url',url,'--scenario','timeline','--duration-seconds','4',
    '--enable-seek-packet-cache','--seek-target-position-ticks',String(target)],{
    windowsHide:true,timeout:45000,env:{...process.env,NOIRAPLAYER_NATIVE_INSTRUMENTED_AVIO:'1',
      NOIRA_BUFFER_TRIAL:'adaptive',NOIRA_SIMULATED_BUDGET:'0',NOIRAPLAYER_QA_DISABLE_DEMUX_READ_RECOVERY:disableRecovery?'1':'0'}});
  const stages={},buffers=[],budgets=[];
  let output='';
  child.stdout.on('data',chunk=>output+=chunk);
  createInterface({input:child.stderr}).on('line',line=>{
    if(/^buffer(?: \d+){5}$/.test(line))
      buffers.push([performance.now(),...line.split(' ').slice(1).map(Number)]);
    if(/^budget(?: \d+){3}$/.test(line)) budgets.push(line.split(' ').slice(1).map(Number));
    if(/^helperStage=[a-z-]+$/.test(line)) stages[line.slice(12)]=performance.now();
  });
  const [exit,signal]=await once(child,'close');
  const raw=Object.fromEntries(output.trim().split(/\s+/).map(s=>s.split('=')));
  const numeric='seekTargetPositionTicks seekActualPositionTicks seekRecoveryDurationMs seekMediaRepositionDurationMs seekPrerollRenderDurationMs seekPacketCacheHit preSeekRenderedVideoFrames renderedVideoFrames hardwareDecodedVideoFrames softwareDecodedVideoFrames submittedAudioFrames droppedVideoFrames seekPrerollDroppedFrames postSeekPlaybackPositionTicks videoPositionTicks audioClockTicks readErrorCount readRetryCount readRecoveryCount fatalReadErrorCode maxFrameGapMs playbackTransportReadWaitMs playbackTransportSeekWaitMs playbackDemuxBytes playbackFailed';
  for(const b of buffers) b[0]=Math.round(b[0]-stages['seek-started']);
  return {exit,signal,stages,buffers,budgets,status:raw.seekStatus,codec:raw.sourceCodec,provider:raw.playbackTransportProvider,
    ...Object.fromEntries(numeric.split(' ').map(k=>[k,raw[k]?Number(raw[k]):null]))};
}

export function profilesFor(cut,mbps) {
  return {
    paced:[],
    jitter:[{atByte:cut,pauseMs:250},{atByte:cut+1048576,pauseMs:500}],
    dip:[{atByte:cut,mbps:8},{atByte:cut+1048576,mbps}],
    blackout:[{atByte:cut,pauseMs:4500}],
    disconnect:[{atByte:cut,disconnect:true}],
    'after-pause':[{atByte:cut,pauseMs:500}],
    'after-disconnect':[{atByte:cut,disconnect:true}]
  };
}

function validate(config) {
  const {target,cut,depth,rounds,readers,cases,mbps,latencyMs}=config;
  const profiles=profilesFor(cut,mbps);
  assert(Number.isSafeInteger(target) && target>0 && Number.isSafeInteger(cut+1048576) && cut>0 &&
    Number.isSafeInteger(depth) && depth>0);
  assert(Number.isInteger(rounds) && rounds>=1 && rounds<=9 && Number.isInteger(mbps) &&
    mbps>8 && mbps<=2000 && Number.isInteger(latencyMs) && latencyMs>=0 && latencyMs<=10000);
  assert(readers.length && new Set(readers).size===readers.length &&
    readers.every(r=>['windows','ffmpeg'].includes(r)));
  assert(cases.length && new Set(cases).size===cases.length && cases.every(c=>Object.hasOwn(profiles,c)));
  return profiles;
}

export function evaluate(row,target,depth) {
  const {playback:p,trace:t,reader,profile}=row, issues=[];
  const start=p.stages['seek-started'],end=start+p.seekRecoveryDurationMs;
  if(!Number.isFinite(p.stages['graph-stop-completed']) ||
     !(p.stages.completed>=p.stages['graph-stop-completed'] && p.stages['graph-stop-completed']>=p.stages['seek-completed']) ||
     (Object.hasOwn(p,'playbackFailed') && p.playbackFailed!==0)) issues.push('termination');
  if(!Number.isFinite(start) || start<=0 || p.stages['graph-open-completed']>start ||
     !Number.isFinite(p.stages['seek-completed']) || !(p.stages['seek-completed']>=end+1000) ||
     !Number.isFinite(p.seekRecoveryDurationMs) || p.signal!==null || p.exit!==0 || p.status!=='completed'|| !Number.isFinite(p.stages['graph-open-completed']) ||
     !(p.preSeekRenderedVideoFrames>0) || !(p.seekRecoveryDurationMs>0)) issues.push('incomplete');
  if(!(p.seekMediaRepositionDurationMs>=0 && Number.isFinite(p.seekMediaRepositionDurationMs) &&
     p.seekPrerollRenderDurationMs>0 && p.seekPrerollRenderDurationMs<=p.seekRecoveryDurationMs+1))
    issues.push('timing');
  if(p.codec!=='hevc' || !(p.hardwareDecodedVideoFrames>0) || p.softwareDecodedVideoFrames!==0 ||
     p.provider!==(reader==='windows'?'windows-loopback-avio':'instrumented-ffmpeg-avio')) issues.push('path');
  if(p.seekTargetPositionTicks!==target || !(p.seekActualPositionTicks>0) ||
     Math.abs(p.seekActualPositionTicks-target)>1e6 || p.seekPacketCacheHit!==0) issues.push('landing');
  if(!(p.postSeekPlaybackPositionTicks-target>1e7 && p.audioClockTicks-target>1e7 && p.videoPositionTicks-target>1e7 && p.submittedAudioFrames>0 &&
      p.renderedVideoFrames>0 && Math.abs(p.audioClockTicks-p.videoPositionTicks)<2e6)) issues.push('progress');
  if(p.fatalReadErrorCode!==0 || !Number.isFinite(p.maxFrameGapMs) || p.maxFrameGapMs>160 ||
     p.maxFrameGapMs<=0 || p.droppedVideoFrames!==p.seekPrerollDroppedFrames) issues.push('continuity');
  if(!(p.seekPrerollDroppedFrames>0 && p.seekPrerollDroppedFrames<=depth+2) ||
     (row.variant==='reference' && Math.abs(p.seekPrerollDroppedFrames-depth)>2)) issues.push('depth');
  if(reader==='windows' && profile.events.some(e=>e.disconnect) &&
     !(p.readErrorCount===1 && p.readRetryCount===1 && p.readRecoveryCount===1)) issues.push('retry');
  const ranges=t.requests.filter(r=>r.bytes>0);
  if(t.errors.length || !ranges.some(r=>r.offset>0 && r.atMs>=start-20 && r.atMs<end) ||
     ranges.some(r=>r.status!==206 || !r.strongTag || (reader==='windows' && r.offset>0 && !r.ifRange)))
    issues.push('range');
  // The native seek-completed stage includes a two second observation window.
  // A fault there would test steady playback and falsely credit a healthy seek.
  const post=profile.name.startsWith('after-');
  const earliest=post?end+20:start+p.seekMediaRepositionDurationMs-20;
  const latest=post?p.stages['seek-completed']-500:end;
  if(post && !(p.videoPositionTicks-target>1.5e7 && p.audioClockTicks-target>1.5e7))
    issues.push('post-progress');
  if(t.events.length!==profile.events.length || t.events.some((e,i)=>{
    const plan=profile.events[i],req=t.requests[e.request];
    if(!Number.isFinite(e.actualMs) || !req || e.offset!==plan.atByte || e.atByte!==plan.atByte ||
       e.disconnect!==plan.disconnect || e.pauseMs!==plan.pauseMs || e.mbps!==plan.mbps ||
       !Number.isFinite(e.nextWriteMs) || !(e.actualMs>=earliest && e.nextWriteMs<latest &&
       e.nextWriteMs>=e.actualMs+Math.max(0,(plan.pauseMs??0)-2) && req.offset<e.offset &&
       req.offset+req.bytes>=e.offset)) return true;
    if(plan.disconnect && (req.offset+req.bytes!==e.offset ||
       !t.requests.slice(e.request+1).some(r=>r.offset===e.offset && r.bytes>0 &&
         r.atMs>=e.actualMs && r.firstByteMs>=r.atMs && r.firstByteMs<latest))) return true;
    if(plan.mbps===8 && profile.name==='dip' && !(t.events[i+1]?.actualMs-e.actualMs>=1000))
      return true;
    return false;
  })) issues.push('fault');
  return issues;
}

export function summarize(header,rows) {
  const {sample,reference,candidate,target,depth,rounds,readers,cases,mbps,latencyMs}=header;
  const profiles=validate(header);
  assert([sample,reference,candidate].every(s=>typeof s==='string' && /^[0-9a-f]{64}$/i.test(s)));
  assert.notEqual(reference.toLowerCase(),candidate.toLowerCase());
  assert.equal(rows.length,2*rounds*readers.length*cases.length,'incomplete matrix');
  const groups=new Map();
  let cursor=0;
  for(let round=1;round<=rounds;round++) for(const reader of readers) for(const name of cases){
    const key=reader+'/'+name;
    if(!groups.has(key)) groups.set(key,{reference:[],candidate:[],maxGap:0,over2s:0});
    const group=groups.get(key);
    const order=round%2?['reference','candidate']:['candidate','reference'];
    let pts;
    for(const variant of order){
      const row=rows[cursor++],p=row.playback;
      assert.deepEqual([row.round,row.reader,row.name,row.variant],[round,reader,name,variant]);
      assert.deepEqual(row.profile,{name,reader,mbps,latencyMs,events:profiles[name]});
      const problems=new Set([...row.issues,...evaluate(row,target,depth)]);
      assert(!problems.size,[key,round,variant,...problems].join(' '));
      pts??=p.seekActualPositionTicks;
      assert.equal(p.seekActualPositionTicks,pts,'changed landing');
      group[variant].push(p.seekRecoveryDurationMs);
      group.maxGap=Math.max(group.maxGap,p.maxFrameGapMs);
      if(variant==='candidate' && p.seekRecoveryDurationMs>2000) group.over2s++;
    }
  }
  const median=a=>{
    const sorted=a.toSorted((a,b)=>a-b),i=Math.floor(a.length/2);
    return Math.round((sorted[i]+sorted[a.length-1-i])/2);
  };
  return Array.from(groups,([scenario,g])=>({scenario,pairs:rounds,
    referenceMs:median(g.reference),candidateMs:median(g.candidate),
    medianSavedMs:median(g.reference.map((v,i)=>v-g.candidate[i])),
    worstCandidateMs:Math.ceil(Math.max(...g.candidate)),candidateOver2s:g.over2s,
    worstGapMs:Math.ceil(g.maxGap)}));
}

function check(file) {
  const [header,...rows]=readFileSync(file,'utf8').trim().split('\n').map(JSON.parse);
  // Keep failed controls visible, even if a candidate removed the stall.
  for(const row of rows) {
    const problems=new Set([...row.issues,...evaluate(row,header.target,header.depth)]);
    if(problems.size) console.error(row.round,row.reader,row.name,row.variant,[...problems].join(','),
      'gapMs',row.playback.maxFrameGapMs,'extraDrops',
      row.playback.droppedVideoFrames-row.playback.seekPrerollDroppedFrames);
  }
  console.table(summarize(header,rows));
}

if(import.meta.main && process.argv[2]==='--check') {
  check(process.argv[3]);
} else if(import.meta.main) {
  const [tools,configFile,out]=process.argv.slice(2);
  const load=name=>import(pathToFileURL(join(resolve(tools),name)));
  const {withServer,configPath}=await load('emby-server.mjs');
  const {network}=await load('emby-network.mjs');
  const config=JSON.parse(readFileSync(configPath));
  const {reference,candidate,target,cut,depth,rounds,readers,cases,mbps,latencyMs}=JSON.parse(readFileSync(configFile));
  const variants={reference,candidate};
  const profiles=validate({target,cut,depth,rounds,readers,cases,mbps,latencyMs});
  const identity={sample:config.sample,reference:await hash(reference),candidate:await hash(candidate),
    target,cut,depth,rounds,readers,cases,mbps,latencyMs};
  assert.notEqual(identity.reference,identity.candidate);
  writeFileSync(out,JSON.stringify(identity)+'\n',{flag:'wx'});
  await withServer(config,async upstream=>{
    assert.equal((await hash(upstream.file)).toUpperCase(),config.sample);
    for(let round=1;round<=rounds;round++) for(const reader of readers) for(const name of cases){
      const profile={name,reader,mbps,latencyMs,events:profiles[name]};
      let first;
      const order=Object.keys(variants);
      if(round%2===0) order.reverse();
      for(const variant of order){
        const {playback:p,trace,requestStartMs}=await network(upstream,profile,url=>attempt(variants[variant],url,target));
        for(const key in p.stages) p.stages[key]=Math.round(p.stages[key]-requestStartMs);
        const row={round,reader,name,variant,profile,playback:p,trace};
        row.issues=evaluate(row,target,depth);
        if(first!==undefined && p.seekActualPositionTicks!==first) row.issues.push('changed-landing');
        first=p.seekActualPositionTicks;
        appendFileSync(out,JSON.stringify(row)+'\n');
        console.log(round,reader,name,variant,p.status,p.seekRecoveryDurationMs,p.seekPrerollDroppedFrames,row.issues.join(','));
        if(row.issues.length) process.exitCode=1;
      }
    }
  });
  if(!process.exitCode) check(out);
}
