import {nonPrerollDrops,playbackDrops} from './drop-counts.mjs';
import { isDeepStrictEqual as same } from 'node:util';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { digest } from './identity.mjs';
import { summarizePresentation } from './presentation-timing.mjs';
import {displayEvidence} from './display-evidence.mjs';
import { recoveryWindows, stability } from './emby-endurance.mjs';
import { continuityLimits } from './baseline.mjs';

export const fields=[
  'decodedVideoFrames','renderedVideoFrames','submittedAudioFrames','droppedVideoFrames','seekPrerollDroppedFrames',
  'hardwareDecodedVideoFrames','softwareDecodedVideoFrames','sourceFrameRate','sourceWidth','sourceHeight',
  'maxFrameGapMs','renderIntervalMsP99','audioVideoDriftMsP99','playbackDemuxBytes',
  'videoPositionTicks','audioClockTicks','audioStarvedPasses','videoStarvedPasses',
  'maxConsecutiveReadErrors','readErrorCount','readRetryCount','readRecoveryCount','lastReadRecoveryDurationMs','fatalReadErrorCode',
  'playbackFailed','observedSampleWallClockDurationMs','nativeFirstFrameDurationMs',
  'playbackTransportReadWaitMs','playbackTransportReadCalls','playbackTransportCallEvidenceAvailable'
];
export const columns=['ms','frames','drops','videoTicks','audioTicks','audioBuffers','videoStarved',
  'audioStarved','retries','recoveries','maxGapMs','snapshotWaitMs','demuxBytes','readWaitMs','preroll'];
export const idPattern=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const hashPattern=/^[A-F0-9]{64}$/;

function transport({profile,trace,openMs,playback},windows) {
  const expected=profile.reader==='ffmpeg'?'instrumented-ffmpeg-avio':'windows-loopback-avio';
  if(playback.provider!==expected || !Number.isFinite(openMs) || openMs<0 ||
     playback.metrics.playbackTransportCallEvidenceAvailable!==1 || !(playback.metrics.playbackTransportReadCalls>0) ||
     !trace?.bytes || trace.errors.length || trace.requests[0]?.offset!==0 ||
     !trace.requests.some(r=>r.status===206 && r.bytes>0) ||
     trace.requests.reduce((n,r)=>n+r.bytes,0)!==trace.bytes ||
     trace.bins250ms.reduce((n,v)=>n+(v??0),0)!==trace.bytes) return 'missing-transport';
  if(trace.events.length!==(profile.events?.length??0)) return 'missed-injection';
  for(const [i,e] of trace.events.entries()) {
    const {request,offset,actualMs,nextWriteMs,...spec}=e;
    const response=trace.requests[request];
    if(!same(spec,profile.events[i]) || !response || !Number.isInteger(offset) ||
       !Number.isFinite(actualMs) || actualMs<response.atMs ||
       (spec.atByte!==undefined ? offset!==spec.atByte : Math.abs(actualMs-spec.atMs)>150) ||
       (spec.pauseMs && nextWriteMs-actualMs<spec.pauseMs)) return 'missed-injection';
    if(e.disconnect) {
      if(response.bytes+response.offset!==offset) return 'missed-injection';
      // The Windows reader can discard unread bytes. Accept overlap but no hole.
      const resumed=trace.requests.slice(request+1).some(r=>r.atMs>=actualMs && r.offset<=offset &&
        (profile.reader==='ffmpeg' || (r.ifRange && r.strongTag && response.strongTag)) &&
        r.status===206 && r.offset+r.bytes>offset);
      if(!resumed) return 'no-range-resume';
    }
    if(!Number.isFinite(nextWriteMs) || nextWriteMs<actualMs) return 'no-delivery';
    const after=playback.samples.find(s=>s.ms+openMs>=nextWriteMs);
    const end=playback.samples.at(-1);
    if(!after || end.ms-after.ms<500) return 'short-recovery-window';
    if(end.frames<=after.frames || end.audioTicks<=after.audioTicks || end.videoTicks<=after.videoTicks)
      return 'no-playback-resume';
  }
  return windows.find(w=>w.reason!=='ok')?.reason??null;
}

function continuous(m,duration) {
  const drops=playbackDrops(m);
  return drops!==null && m.maxFrameGapMs<=continuityLimits.gap.max && drops<=continuityLimits.drops.max &&
    Math.min(m.videoPositionTicks,m.audioClockTicks)/10000>=duration*1000-1000;
}

function windowsFor(evidence) {
  return recoveryWindows(evidence.trace?.events??[],evidence.playback.samples,evidence.openMs);
}

export function assess(evidence) {
  return evaluate(evidence,windowsFor(evidence));
}

function evaluate(evidence,windows) {
  const {profile,playback,durationSeconds:duration}=evidence;
  const {exit,metrics:m,samples}=playback;
  if(exit!==0 || m.playbackFailed || m.fatalReadErrorCode) return 'native-error';
  if(!playback.opened || playback.stage!=='completed' || !playback.codec ||
     fields.some(k=>!Number.isFinite(m[k])) || !(m.sourceFrameRate>0 && m.sourceWidth>0 && m.sourceHeight>0) ||
     m.maxFrameGapMs<=0 || playbackDrops(m)===null || m.decodedVideoFrames<0 ||
     m.observedSampleWallClockDurationMs<duration*1000 || samples.length<2 ||
     samples.at(-1).ms<duration*1000-750 || samples.at(-1).ms>m.observedSampleWallClockDurationMs ||
     samples.some((s,i)=>columns.some(k=>!Number.isFinite(s[k])) || s.ms<0 || nonPrerollDrops(s.drops,s.preroll)===null ||
       (i && (s.ms<=samples[i-1].ms || s.frames<samples[i-1].frames))) ||
     samples.at(-1).frames>m.renderedVideoFrames) return 'missing-metrics';
  const {memory}=playback;
  if(memory!==undefined && (!Array.isArray(memory) || memory.length!==samples.length ||
     memory.some((row,i)=>row?.ms!==samples[i].ms || ![row.privateBytes,row.workingSetBytes]
       .every(n=>Number.isSafeInteger(n) && n>0)))) return 'missing-memory';
  if(profile.reader==='file' && (playback.provider!=='ffmpeg-builtin' || evidence.trace))
    return 'missing-transport';
  if(profile.reader!=='file') {
    const issue=transport(evidence,windows);
    if(issue) return issue;
  }
  // Completed frame gaps cannot include a freeze that lasts until Stop.
  const tail=samples.findLast(s=>s.ms<=duration*1000-1000);
  if(!tail) return 'missing-tail';
  if(!m.decodedVideoFrames || !m.renderedVideoFrames || !m.submittedAudioFrames ||
     tail.frames>=m.renderedVideoFrames || tail.audioTicks>=m.audioClockTicks ||
     tail.videoTicks>=m.videoPositionTicks) return 'stopped-advancing';
  if(m.maxConsecutiveReadErrors>10 || m.readRecoveryCount>m.readRetryCount) return 'invalid-recovery';
  if(profile.expect==='continuous' && Math.min(m.videoPositionTicks,m.audioClockTicks)/10000<duration*1000-1000)
    return 'control-degraded';
  return 'ok';
}

export function summarize(e) {
  const windows=windowsFor(e);
  const reason=evaluate(e,windows);
  const status=reason==='ok'?'pass':/^(missing-|missed-|short-)/.test(reason)?'unverified':'fail';
  const {metrics:m,samples,buffers,exit,stage,opened}=e.playback;
  const last=samples.find(s=>s.frames===m.renderedVideoFrames);
  const presentation=summarizePresentation(samples);
  const ms=t=>Number.isFinite(t)?Math.round(t/10000):null;
  return {attempt:e.attempt,round:e.round,name:e.profile.name,reader:e.profile.reader,
    status,reason,exit,stage,opened,openMs:e.openMs,firstFrameMs:m.nativeFirstFrameDurationMs,
    frames:m.renderedVideoFrames,drops:playbackDrops(m),maxGapMs:m.maxFrameGapMs,
    p99GapMs:m.renderIntervalMsP99,driftP99Ms:m.audioVideoDriftMsP99,
    ...(presentation?{presentation}:{}),
    displayEvidence:displayEvidence(samples,{surface:'offscreen',rate:m.sourceFrameRate}),
    videoMs:ms(m.videoPositionTicks),audioMs:ms(m.audioClockTicks),
    tailFreezeMs:last?Math.round(m.observedSampleWallClockDurationMs-last.ms):samples.length?0:null,
    maxSnapshotWaitMs:samples.length?Math.max(...samples.map(s=>s.snapshotWaitMs)):null,
    peakBytes:buffers.length?Math.max(...buffers.map(b=>b.peak)):null,
    readWaitMs:m.playbackTransportReadWaitMs,retries:m.readRetryCount,recoveries:m.readRecoveryCount,
    ...(Array.isArray(e.playback.memory) && !['missing-memory','native-error','missing-metrics'].includes(reason)?{
      ...stability(e.playback),
      continuous:continuous(m,e.durationSeconds),windows,
    }:{}),
    ...(e.trace?{events:e.trace.events}:{})};
}

export function completeSchedule(lab) {
  const {manifest:m,attempts}=lab;
  if(!lab.intact || m?.schema!==2 || !idPattern.test(m.run) ||
     ![m.source,m.sample,m.helper,m.machine].every(s=>hashPattern.test(s)) ||
     m.sample!==lab.sample || m.durationSeconds!==lab.durationSeconds ||
     !Number.isInteger(m.repeat) || m.repeat<1 || m.repeat>9 ||
     !Array.isArray(m.cases) || !Array.isArray(attempts) || m.cases.length!==attempts.length ||
     new Set(attempts.map(a=>a.attempt)).size!==attempts.length) return false;
  const first=m.cases.filter(c=>c.round===1).map(c=>c.profile);
  if(first.length<3 || first.length*m.repeat!==m.cases.length || first[0].reader!=='file' ||
     first[0].name!=='file' || first[0].expect!=='continuous' ||
     new Set(first.map(p=>p.reader+'/'+p.name)).size!==first.length) return false;
  const readers=new Set(first.slice(1).map(p=>p.reader));
  for(const reader of readers) {
    const list=first.filter(p=>p.reader===reader);
    if(!['windows','ffmpeg'].includes(reader) || list.length<2 ||
       list[0].name!=='clean' || list[0].expect!=='continuous') return false;
  }
  return m.cases.every((c,i)=>{
    const a=attempts[i], round=Math.floor(i/first.length)+1;
    return idPattern.test(c.attempt) && c.round===round && a.round===round &&
      same(c.profile,first[(i+round-1)%first.length]) && a.attempt===c.attempt &&
      a.reader===c.profile.reader && a.name===c.profile.name && hashPattern.test(a.sha256);
  });
}

// Replay the checks from disk. A valid evidence set can still describe a failed player.
export function validateSet(folder,lab) {
  const {manifest,attempts}=lab;
  if(!completeSchedule(lab) || !same(JSON.parse(readFileSync(join(folder,'lab-manifest.json'))),manifest) ||
     readdirSync(folder).filter(f=>idPattern.test(f.slice(0,-5)) && f.endsWith('.json')).length!==attempts.length)
    throw Error('incomplete-lab-set');
  const key=digest(JSON.stringify(manifest));
  let media;
  return attempts.map((a,i)=>{
    const c=manifest.cases[i];
    if(!idPattern.test(a.attempt) || a.attempt!==c.attempt) throw Error('attempt-mismatch');
    const raw=readFileSync(join(folder,a.attempt+'.json'));
    const e=JSON.parse(raw);
    const {sha256,...saved}=a;
    if(sha256!==digest(raw) || e.manifest!==key || e.sample!==manifest.sample ||
       e.durationSeconds!==manifest.durationSeconds || e.attempt!==a.attempt || e.round!==c.round ||
       !same(e.profile,c.profile) || !same(summarize(e),saved)) throw Error('invalid-lab-evidence');
    const {opened,codec,metrics:m}=e.playback;
    if(opened && codec && m.sourceWidth>0) {
      const observed=[codec,m.sourceWidth,m.sourceHeight,m.sourceFrameRate];
      media??=observed;
      if(!same(observed,media)) throw Error('different-media');
    }
    if(e.profile.reader==='windows' && e.playback.buffers.some(b=>
        b.peak>(manifest.policy==='fixed'?32:128)*1024*1024 || b.available>b.peak))
      throw Error('lab-invalid-buffer');
    return e;
  });
}
