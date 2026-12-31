
import {nonPrerollDrops} from './drop-counts.mjs';
import {summarizePresentation} from './presentation-timing.mjs';
import {displayEvidence} from './display-evidence.mjs';

export function hdrEvidence(lines) {
  const streams=lines.filter(l=>l.includes(' stream '));
  return streams.length>=2 && hdrPipeline(streams,lines.filter(l=>l.includes(' display ')));
}

function hdrPipeline(streams, displays) {
  const pq = streams.every(l=>/ range=(Hdr10|DolbyVisionWithHdr10Fallback) /.test(l)
    && l.includes('primaries=bt2020 transfer=smpte2084') && (!l.includes('dv=True') || l.includes('hdr10base=True')));
  const output = displays.length===streams.length && displays.every(l=>
    l.includes('status=On available=True active=True tenBit=True format=R10G10B10A2_UNORM swap=RGB_FULL_G2084_NONE_P2020')
    && / input=YCBCR_STUDIO_G2084_(LEFT|TOPLEFT)_P2020 output=RGB_FULL_G2084_NONE_P2020 validated=True$/.test(l));
  return pq && output;
}

function pureDv5(line) {
  return line.includes(' stream hevc ') &&
    line.endsWith(' dv=True profile=5 compatibility=0 hdr10base=False');
}

// Navigation and the two stop POSTs complete independently. The host tags each
// receipt at the call site before awaiting the POST, so either order is valid.
const receipt=/^\d+ stop-report accepted (play|replay)$/;
export function playbackReturned(lines) {
  const end=lines.findIndex(l=>/^\d+ returned$/.test(l));
  return end>=0 && lines.slice(end+1).every(l=>receipt.test(l));
}

export function acceptedStops(lines) {
  if(lines.filter(l=>l.includes(' stop-report ')).length!==2) return false;
  return [['play','metrics'],['replay','replay-clock']].every(([phase,clock])=>{
    const last=lines.findLastIndex(l=>l.includes(' '+clock+' '));
    return last>=0 && lines.findIndex(l=>receipt.test(l) && l.endsWith(' '+phase))>last;
  });
}

// The host checks the actual item and source ID on each open. Also check every
// observed pipeline, including the one after resuming from the details screen.
function inspectOpens(lines,category,issues,incomplete,release) {
  const replay=lines.findIndex(l=>l.includes(' replay-request '));
  const opens=replay<0 ? [lines] : [lines.slice(0,replay),lines.slice(replay)];
  if (opens.length!==2 || lines.filter(l=>l.includes(' replay-request ')).length!==1)
    incomplete.push('reopen');
  if (!release && !lines.some(l=>l.endsWith(' session-loaded'))) incomplete.push('session-loaded');
  if (lines.some(l=>l.includes(' system-suspending'))) incomplete.push('system-suspending');
  if (!release && !playbackReturned(lines)) incomplete.push('playback-return');
  const rgb='RGB_FULL_G2084_NONE_P2020';
  let path,version;
  for(const [index,open] of opens.entries()) {
    const streams=open.filter(l=>l.includes(' stream '));
    const displays=open.filter(l=>l.includes(' display '));
    const pin=open.findIndex(l=>l.endsWith(' source-pinned'));
    if (pin<0 || pin!==open.findLastIndex(l=>l.endsWith(' source-pinned')) ||
        pin>=open.findIndex(l=>/ (metrics|stream|display|replay-clock) /.test(l)) ||
        !streams.length || displays.length!==streams.length) {
      incomplete.push(index?'replay-open-evidence':'play-open-evidence');
      continue;
    }
    version??=streams[0].slice(streams[0].indexOf(' '));
    if (streams.some(l=>l.slice(l.indexOf(' '))!==version)) issues.push('stream-changed');
    if (category==='hdr') {
      if (!hdrPipeline(streams,displays)) issues.push('missing-HDR10-pipeline');
      continue;
    }
    if (category==='sdr') {
      if (!streams.every(l=>/ range=Sdr( |$)/.test(l)) ||
          !displays.every(l=>/ swap=RGB_FULL_G22_NONE_P709( |$)/.test(l))) issues.push('missing-SDR-pipeline');
      continue;
    }
    const shaders=open.filter(l=>l.endsWith(' rgb-shader-scale')).length;
    const counters=open.filter(l=>l.includes(' quality ')).map(l=>l.split(' '));
    if (!counters.length) incomplete.push('dv5-open-evidence');
    if (!streams.every(l=>pureDv5(l) && l.includes(' range=DolbyVisionProfile5 ')))
      issues.push('not-pure-dv5');
    if (!counters.every(r=>r.length===12 && Number.isSafeInteger(+r[5]) && +r[5]>0 && r[6]==='0'))
      issues.push('dv5-hardware-decode');
    if (displays.every(l=>l.includes(' available=False active=False '))) {
      incomplete.push('dv5-hdr-display-unavailable');
      continue;
    }
    const output=shaders?'rgb-shader-scale':'video-processor';
    if ((path && path!==output) || (shaders && shaders!==displays.length) || !displays.every(l=>
        l.includes('status=On available=True active=True tenBit=True format=R10G10B10A2_UNORM') &&
        l.endsWith('swap='+rgb+' input='+rgb+' output='+rgb+' validated='+(shaders?'False':'True'))))
      issues.push('dv5-pq-output');
    path=output;
  }
  return path;
}

export function windowEvidence(data, start, end) {
  const [,qpc,utc] = (data[0]??'').split(' ').map(Number);
  const audio=[], video=[], changes=[];
  for (const line of data.slice(1)) {
    const [kind,clock,n,count,flags] = line.split(' ');
    const time=Number(clock)/10000-qpc+utc;
    if (!(time>=start && time<=end) || !Number.isFinite(Number(n))) continue;
    if (kind==='a' && Number(count)>0 && !(Number(flags)&4)) audio.push([time,Number(n)]);
    if (kind==='v') {
      if (video.at(-1)?.[1]!==n) changes.push([time,n]);
      video.push([time,n]);
    }
  }
  const gap = rows => Math.round([...rows,[end]].reduce((max,[t],i)=>Math.max(max,t-(rows[i-1]?.[0]??start)),0));
  return {windowMs:end-start, changes:changes.length, maxStaticMs:gap(changes), videoGapMs:gap(video),
    audioGapMs:gap(audio),maxQuietMs:gap(audio.filter(([,n])=>n>4)),
    audibleMs:audio.filter(([,n])=>n>4).length*10};
}

export function verifiedInputs(lines) {
  const events=lines.map(line=>line.split(' ')).filter(r=>
    ['pause','paused','resume','seek','page-input','seek-start','seek-complete'].includes(r[1]));
  const expected=['pause','page-input pause GamepadA','paused','resume','page-input resume GamepadA',
    'seek','page-input seek GamepadDPadRight','page-input seek GamepadDPadRight',
    'page-input seek GamepadDPadLeft','seek-start','seek-complete'];
  return events.length===expected.length && events.every(([time,kind,...args],i)=>
    Number.isFinite(+time) && (i===0 || +time>=+events[i-1][0]) &&
    (kind==='page-input'?[kind,...args].join(' '):kind)===expected[i]) &&
    // Input receipt is recorded just after the release; allow clock quantization.
    events[9][0]-events[8][0]>=480;
}

// Count distinct 30 fps fixture markers aligned with the native video clock.
export function matchingFrames(observation, startMs, endMs, videoTicks) {
  if (observation?.error || !observation?.data?.[0]?.startsWith('t ')) return 0;
  const [,qpc,utc]=observation.data[0].split(' ').map(Number);
  const matched=new Set();
  for(const line of observation.data) {
    const [kind,stamp,code]=line.split(' ');
    const time=stamp/10000-qpc+utc;
    if(kind!=='v'||!(time>=startMs && time<=endMs) || !Number.isInteger(+code) || code<2048 || code>=4096 || (code&1)) continue;
    let frame=0;
    for(let gray=(code-2048)>>1;gray;gray>>=1) frame^=gray;
    if(Math.abs(frame/30-videoTicks/1e7-(time-startMs)/1000)<0.25) matched.add(frame);
  }
  return matched.size;
}

// Includes opening and the first 500 ms sampling interval. This is an upper
// bound to the first observed playback clock, not a precise presentation time.
export function resumeStartup(lines) {
  const time=name=>Number(lines.find(l=>l.split(' ')[1]===name)?.split(' ')[0]);
  const ms=time('replay-clock')-time('replay-request');
  return {ms};
}

// Correlate every paired sample in a continuous playback interval. Endpoints
// alone cannot detect clocks that jump together and remain on the wrong cut.
// The presentation preference only changes the expected separation. A
// changing offset cannot make a stalled or reversing media clock advance.
const separation=(c,applied)=>c.audio-c.video+(applied?c.delay??0:0);
export function coherentClocks(clocks,{applied=false}={}) {
  const first=clocks[0];
  return clocks.length>0&&clocks.every(({t,audio,video,frames},i)=>{
    const prev=clocks[i-1];
    const elapsed=(t-first.t)*10000;
    return [t,audio,video,frames].every(n=>Number.isSafeInteger(n)&&n>=0)&&
      (!prev||t>prev.t&&audio>prev.audio&&video>prev.video&&frames>prev.frames)&&
      Math.abs(separation(clocks[i],applied))<=2500000&&Math.abs(audio-first.audio-elapsed)<=4000000&&
      Math.abs(video-first.video-elapsed)<=4000000;
  });
}

// Continuity alone permits a constant offset. Compare paired timestamps from
// one uninterrupted phase, allowing a video frame and 10 ms of clock granularity.
// A fixed 50 ms floor avoids interpreting normal high-rate jitter as a fault.
const clockSamples=8, clockSpanMs=4000, clockGapMs=1000;
export function sustainedClockOffset(clocks,rate,minimumMs=50,{applied=false}={}) {
  if(!Number.isFinite(rate)||rate<=0) return;
  const limit=Math.max(minimumMs*10000,1e7/rate+100000);
  let start, longest;
  for(let i=0;i<clocks.length;i++) {
    const c=clocks[i], prev=clocks[i-1], delta=separation(c,applied);
    if(Math.abs(delta)<=limit) {
      start=undefined;
      continue;
    }
    if(start===undefined||c.t<=prev.t||c.t-prev.t>clockGapMs||c.frames<=prev.frames||
       c.audio<=prev.audio||c.video<=prev.video||Math.sign(delta)!==Math.sign(separation(prev,applied)))
      start=i;
    const spanMs=c.t-clocks[start].t;
    if(i-start+1>=clockSamples && spanMs>=clockSpanMs && (!longest||spanMs>longest.spanMs))
      longest={start,end:i,spanMs};
  }
  if(!longest) return;
  const offsets=clocks.slice(longest.start,longest.end+1).map(c=>separation(c,applied)).sort((a,b)=>a-b);
  const n=offsets.length;
  const median=(offsets[Math.floor((n-1)/2)]+offsets[Math.floor(n/2)])/2;
  return {samples:n,spanMs:longest.spanMs,medianMs:Math.round(median/1000)/10};
}

// Keep the passive Xbox summary and the active regression gate on the same
// thresholds. A short or interrupted recording can demonstrate an excursion
// within a continuous subinterval but cannot clear the entire interval.
export function clockWindowEvidence(clocks,rate,options) {
  const gap=clocks.some(({t},i)=>i>0&&(t<=clocks[i-1].t||t-clocks[i-1].t>clockGapMs));
  const coverage=!Number.isFinite(rate)||rate<=0?'unknown-rate':
    gap?'gapped':clocks.length<clockSamples||clocks.at(-1).t-clocks[0].t<clockSpanMs?'short':'continuous';
  const coherent=clocks.length>=2?coherentClocks(clocks,options):null;
  const sustained=sustainedClockOffset(clocks,rate,50,options);
  const severe=sustained&&sustainedClockOffset(clocks,rate,100,options);
  const level=severe?'severe':sustained?'warning':coverage==='continuous'&&coherent?'clear':'unknown';
  return {coverage,coherent,level,...(sustained?{sustained}:{}),...(severe?{severe}:{})};
}

function resumeClocks(lines) {
  const rows=lines.map(line=>line.split(' '));
  const one=name=>{
    const matches=rows.filter(r=>r[1]===name);
    if(matches.length===1) return matches[0];
  };
  const stop=one('replay'),request=one('replay-request'),ticks=Number(request?.[2]);
  const clocks=rows.filter(r=>r[1]==='replay-clock');
  const first=clocks[0],last=clocks.at(-1);
  const position=!!first&&Number.isSafeInteger(+stop?.[2])&&+stop[2]>0&&Number.isSafeInteger(ticks)&&ticks>0&&
    Math.abs(stop[2]-ticks)<=2e7&&+stop[0]<=+request[0]&&+request[0]<+first[0]&&
    Math.abs(first[2]-ticks)<=1.5e7&&Math.abs(first[3]-ticks)<=1.5e7;
  const paired=clocks.map(([t,,video,audio,frames,delay='0'])=>
    ({t:+t,video:+video,audio:+audio,frames:+frames,delay:+delay}));
  const valid=clocks.every(r=>(r.length===5||r.length===6&&/^-?\d+$/.test(r[5])&&Math.abs(+r[5])<=2500000)&&
    [r[0],...r.slice(2,5)].every(v=>/^\d+$/.test(v)))&&coherentClocks(paired,{applied:true});
  const advancing=valid&&clocks.length>=5&&last[2]-first[2]>=1.5e7&&last[3]-first[3]>=1.5e7;
  return {first,last,position,advancing,invalid:!!first&&!valid,paired};
}

function replayOutput({first,last,advancing},observation,numbered) {
  if(!advancing||observation?.error||!observation?.data) return false;
  if(numbered) return matchingFrames(observation,+first[0],+last[0],+first[2])>=40;
  const output=windowEvidence(observation.data,+first[0],+last[0]);
  return output.changes>=10&&output.videoGapMs<250&&output.audibleMs>=100;
}

export function resumeEvidence(lines,observation,numbered=false) {
  const replay=resumeClocks(lines);
  return replay.position&&replayOutput(replay,observation,numbered);
}

export function summarize({run,category,lines,observation,release}) {
  const rows = lines.map(l=>l.split(' '));
  const stage = name => rows.find(r=>r[1]===name);
  const time = name => Number(stage(name)?.[0]);
  const quality = rows.filter(r=>r[1]==='quality');
  const issues=[], incomplete=[];
  const {ms:resumeToSampleMs}=resumeStartup(lines);
  const replay=resumeClocks(lines);
  const resumePosition=replay.position, resumeOutput=replayOutput(replay,observation,false);
  const resume=resumePosition&&resumeOutput;
  if(replay.invalid) issues.push('replay-clocks');
  const replayRate=release?.replayRate??Number(stage('stream')?.[4]);
  const replayClock=clockWindowEvidence(replay.paired,replayRate,{applied:true});
  if(replayClock.severe) issues.push('replay-sustained-offset');
  if(!resume) incomplete.push('actual-resume');
  if(!(release?release.stops:acceptedStops(lines))) incomplete.push('stop-report');
  if(!release && !verifiedInputs(lines)) incomplete.push('page-input');
  const failed = rows.find(r=>r[1]?.endsWith('-failed') || r[1]==='missing-control');
  const signedOut = failed?.[1]==='search-entry-failed' && failed[2]==='"login"';
  const unauthorized = rows.some(r=>r[1]==='metadata-http' && r[2]==='401');
  // A known environment limitation cannot prove playback or mask another failure.
  const unavailable=category==='dv' && failed?.[1]==='open-failed' && failed[2]==='Failed' &&
    !stage('metrics') && !stage('quality') && !stage('display') && !stage('rgb-shader-scale') &&
    !stage('system-suspending') && rows.filter(r=>r[1]?.endsWith('-failed')).length===1 &&
    (stage('dv5-disabled') || stage('dv5-extension-unavailable'));
  if (category==='dv' && stage('dv5-disabled')) issues.push('dv5-disabled');
  if (unavailable) incomplete.push(unavailable[1]);
  else if (signedOut && unauthorized) issues.push('session-rejected-401');
  else if (signedOut && stage('session-missing')) issues.push('sign-in-required');
  else if (failed || quality.some(r=>r.at(-1)==='Failed')) issues.push(failed?.[1]??'playback-failed');
  if (stage('search-state')?.[2]==='"request-error"') issues.push('search-request-error');
  for (const s of release?['pause','paused','resume','seek','seek-complete','returned']:['cold-start','web-ready','search-entry','search','card-click','play-click','bridge','navigated','pause','paused','resume','seek','seek-complete','return-focus','return-key','returned'])
    if (!stage(s)) incomplete.push(s);
  if (!stage('stream') || !stage('display')) incomplete.push('pipeline-not-observed');
  const dv5Path=!failed && ['sdr','hdr','dv'].includes(category) ?
    inspectOpens(lines,category,issues,incomplete,release) : undefined;
  if (observation.error) incomplete.push('observer');
  const paused = Number(stage('paused')?.[2]), resumed=Number(stage('resume')?.[2]);
  if (stage('pause') && (!Number.isFinite(paused+resumed) ||
      Math.abs(resumed-paused)>1000000 || time('resume')-time('paused')<1000)) issues.push('pause');
  const landing = Object.fromEntries((stage('landing')??[]).slice(2).map(field=>field.split('=')));
  if (stage('seek-complete')) {
    const first=Number(landing.first), recovery=Number(landing.recovery), from=Number(stage('seek')?.[2]);
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(from) || !Number.isFinite(recovery) ||
        recovery<=0 || !(time('landing')>=time('seek-complete'))) incomplete.push('first-presentation');
    else {
      if (Math.abs(first-from-100000000)>1000000) issues.push('first-presentation');
      if (time('seek-complete')<time('seek-start')) issues.push('seek-order');
    }
  }
  const segments = [];
  for (const [name,start,end] of [['play',time('metrics'),time('pause')],['resume',time('resume'),time('seek')],
      ['seek',time('seek-complete'),time('return-focus')]]) {
    const q = quality.filter(r=>r[0]>=start && r[0]<=end);
    const m = rows.filter(r=>r[1]==='metrics' && r[0]>=start && r[0]<=end);
    const paired=m.length===q.length&&m.every((r,i)=>+r[0]===+q[i][0]);
    const clocks=paired?m.map((r,i)=>({t:+r[0],audio:+r[4],video:+q[i][2],frames:+r[2]})):[];
    const observed=(release?.first??[]).filter(c=>c.t>=start&&c.t<=end);
    const rate=Number(stage('stream')?.[4]);
    const raw=clockWindowEvidence(clocks,rate);
    // Offsets are emitted with the corresponding metrics even without
    // display feedback. Never use a setting or the last sample of a ramp.
    const adjusted=observed.some(c=>c.delay);
    const sameSamples=observed.length===clocks.length&&observed.every((s,i)=>
      s.t===clocks[i].t&&s.audio===clocks[i].audio&&s.video===clocks[i].video&&s.frames===clocks[i].frames);
    if(adjusted&&!sameSamples) incomplete.push(name+'-offset-pairing');
    const check=adjusted&&sameSamples?clockWindowEvidence(observed,rate,{applied:true}):raw;
    // A proven four-second failure stands even when the full performance
    // recording is too short. Missing coverage alone cannot clear a run.
    if(check.severe) issues.push(name+'-sustained-offset');
    if (q.length<15 || m.length<15) { incomplete.push(name+'-samples'); continue; }
    if(check.coverage!=='continuous') incomplete.push(name+'-clock-coverage');
    const elapsed = m.at(-1)[0]-m[0][0];
    const ext=windowEvidence(observation.data,Number(m[0][0]),Number(m.at(-1)[0]));
    const advanceMs=Math.round((q.at(-1)[2]-q[0][2])/10000);
    const frames=m.at(-1)[2]-m[0][2];
    // Play and resume can share counters. Each segment keeps its last
    // snapshot and performance takes their maximum, never their sum.
    const drops=nonPrerollDrops(q.at(-1)[3],q.at(-1)[4]);
    const maxGapMs=Number(q.at(-1)[7]);
    if (m.some(r=>r.length!==5 || r.slice(2).some(v=>!Number.isFinite(+v))) ||
        q.some(r=>r.length!==12 || nonPrerollDrops(r[3],r[4])===null || r.slice(2,-1).some(v=>!Number.isFinite(+v))) ||
        maxGapMs<=0) incomplete.push(name+'-invalid-metrics');
    if (elapsed<(name==='play'?30000:9000) || ext.videoGapMs>250 || ext.audioGapMs>60 ||
        ext.changes<elapsed/200 || ext.audibleMs<300 || ext.maxStaticMs>2000 ||
        ext.maxQuietMs>3000) incomplete.push(name+'-output');
    const segment={name,advanceMs,frames,drops,maxGapMs,p99Ms:Number(q.at(-1)[8]),...ext};
    if(adjusted&&sameSamples) {
      segment.rawClock=raw;
      segment.adjustedClock=check;
    }
    if(!check.coherent) issues.push(name+'-clocks');
    if(check.sustained) segment.sustained=check.severe??check.sustained;
    if ( Number(m.at(-1)[3])<=Number(m[0][3]) || frames<elapsed/100 ||
        q.some(r=>r.at(-1)!=='Playing')) issues.push(name+'-continuity');
    if (name==='seek' && (!Number.isFinite(Number(stage('seek')?.[2])) ||
        Math.abs(q[0][2]-stage('seek')[2]-100000000)>20000000)) issues.push('seek-target');
    const presentation=summarizePresentation(observed);
    if(presentation) segment.presentation=presentation;
    segment.displayEvidence=displayEvidence(observed,release?.mode);
    segments.push(segment);
  }
  return {run,category,resume,resumePosition,resumeOutput,resumeToSampleMs,dv5Path,status:issues.length?'fail':incomplete.length?'unverified':'pass',issues,incomplete,
    ...(replay.paired.some(c=>c.delay)?{replayClock:{raw:clockWindowEvidence(replay.paired,replayRate),adjusted:replayClock}}:{}),
    stream:stage('stream')?.slice(2).join(' '),display:stage('display')?.slice(2).join(' '),
    startupToSampleMs:time('metrics')-time('play-click'),seekMs:time('seek-complete')-time('seek'),
    seekCommandMs:time('seek-complete')-time('seek-start'),seekRecoveryMs:Number(landing.recovery),
    timing:stage('seek-timing')?.slice(2),landing,segments};
}
