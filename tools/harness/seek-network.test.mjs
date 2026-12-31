import test from 'node:test';
import assert from 'node:assert/strict';
import {profilesFor,summarize} from './seek/seek-network.mjs';

const header={sample:'a'.repeat(64),reference:'b'.repeat(64),candidate:'c'.repeat(64),
  target:300000000,cut:10000000,depth:62,rounds:1,readers:['windows'],cases:['disconnect'],
  mbps:240,latencyMs:35};

function pair(){
  const {cut,target,mbps,latencyMs}=header;
  return ['reference','candidate'].map((variant,i)=>{
    const reader='windows',name='disconnect',frames=i?32:62;
    const events=profilesFor(cut,mbps)[name];
    const range={status:206,strongTag:true,ifRange:true};
    return {round:1,variant,reader,name,issues:[],profile:{reader,name,mbps,latencyMs,events},
      playback:{exit:0,signal:null,status:'completed',stages:{'graph-open-completed':200,
        'seek-started':2200,'seek-completed':5800,'graph-stop-completed':7000,completed:7001},preSeekRenderedVideoFrames:48,
        seekMediaRepositionDurationMs:100,seekPrerollRenderDurationMs:i?1200:1500,
        postSeekPlaybackPositionTicks:target+2e7,seekRecoveryDurationMs:i?1300:1600,codec:'hevc',hardwareDecodedVideoFrames:48+frames,
        softwareDecodedVideoFrames:0,provider:'windows-loopback-avio',seekTargetPositionTicks:target,
        seekActualPositionTicks:target,seekPacketCacheHit:0,audioClockTicks:target+2e7,
        videoPositionTicks:target+2e7,submittedAudioFrames:35,renderedVideoFrames:48,
        readErrorCount:1,readRetryCount:1,readRecoveryCount:1,
        fatalReadErrorCode:0,maxFrameGapMs:55,droppedVideoFrames:frames,seekPrerollDroppedFrames:frames},
      trace:{errors:[],requests:[{...range,offset:0,atMs:0,bytes:100000,ifRange:false},
        {...range,offset:cut-50000,bytes:50000,atMs:2300},
        {...range,offset:cut,bytes:2000000,atMs:2501,firstByteMs:2550}],
        events:[{...events[0],offset:cut,request:1,actualMs:2500,nextWriteMs:2550}]}};
  });
}

test('compare actual first frames and alternate reference order between rounds',()=>{
  const reversed=pair().reverse();
  for(const row of reversed) row.round=2;
  const config={...header,rounds:2};
  const rows=[...pair(),...reversed];
  assert.equal(summarize(config,rows)[0].medianSavedMs,300);
  assert.throws(()=>summarize(config,rows.slice(0,3)));
  assert.throws(()=>summarize(config,[...pair(),...reversed.reverse()]));
  assert.throws(()=>summarize({...header,candidate:header.reference},pair()));
});

test('reject late, bypassed and invalidated transport faults even with empty reported issues',()=>{
  for(const mutate of [
    r=>r.trace.events.length=0,
    r=>r.trace.events[0].nextWriteMs=4200,
    r=>r.trace.events[0].actualMs=1800,
    r=>r.trace.events[0].actualMs=2220,
    r=>r.trace.requests[2].offset-=147014,
    r=>r.trace.requests[2].ifRange=false,
    r=>r.trace.requests[2].offset++,
    r=>r.trace.requests[1].strongTag=false,
    r=>r.profile.events[0].atByte++,
    r=>r.playback.stages['seek-started']=null,
    r=>r.playback.readRecoveryCount=0,
    r=>r.playback.seekPacketCacheHit=1,
    r=>r.playback.seekActualPositionTicks++,
    r=>r.playback.audioClockTicks=header.target,
    r=>r.playback.droppedVideoFrames++,
    r=>delete r.playback.seekPrerollDroppedFrames,
    r=>r.playback.droppedVideoFrames--,
    r=>{r.playback.droppedVideoFrames=r.playback.seekPrerollDroppedFrames=32.5;},
    r=>r.playback.maxFrameGapMs=161,
    r=>r.playback.playbackFailed=1,
    r=>delete r.playback.stages.completed,
    r=>r.playback.preSeekRenderedVideoFrames=0
  ]) {
    const rows=pair();
    mutate(rows[1]);
    assert.throws(()=>summarize(header,rows),String(mutate));
  }
});

test('do not credit a skipped pause or a rate change without a slow transfer',()=>{
  for(const name of ['jitter','dip']){
    const rows=pair();
    for(const r of rows){
      r.name=r.profile.name=name;
      r.profile.events=profilesFor(header.cut,header.mbps)[name];
      r.trace.requests.pop();
      r.trace.requests[1].bytes=3000000;
      r.playback.seekRecoveryDurationMs=2500;
      r.playback.stages['seek-completed']=6700;
      r.trace.events=r.profile.events.map((e,i)=>{
        const actualMs=i?3550:2500;
        return {...e,offset:e.atByte,request:1,actualMs,nextWriteMs:actualMs+(e.pauseMs??1)};
      });
    }
    const config={...header,cases:[name]};
    assert.equal(summarize(config,rows)[0].candidateOver2s,1);
    if(name==='jitter') rows[1].trace.events[1].nextWriteMs-=400;
    else rows[1].trace.events[1].actualMs-=500;
    assert.throws(()=>summarize(config,rows),/fault/);
  }
});

test('a post-presentation disconnect must be observed after recovery and before the final sample',()=>{
  const name='after-disconnect';
  const config={...header,cases:[name]};
  const rows=pair();
  for(const row of rows){
    row.name=row.profile.name=name;
    Object.assign(row.trace.events[0],{actualMs:4000,nextWriteMs:4200});
    Object.assign(row.trace.requests[2],{atMs:4030,firstByteMs:4200});
  }
  assert.equal(summarize(config,rows)[0].pairs,1);
  for(const mutate of [
    r=>r.trace.events[0].actualMs=3450,
    r=>r.trace.events[0].nextWriteMs=5400,
    r=>r.playback.videoPositionTicks=header.target+1.2e7,
    r=>r.playback.readRetryCount=2
  ]){
    const changed=structuredClone(rows);
    mutate(changed[1]);
    assert.throws(()=>summarize(config,changed));
  }
  rows[0].playback.maxFrameGapMs=205;
  assert.throws(()=>summarize(config,rows),/reference continuity/);
});
