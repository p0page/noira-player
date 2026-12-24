export const continuityLimits={gap:{max:160,noise:10,major:40},drops:{max:2,noise:0,major:1}};

export function hdrEvidence(lines) {
  const streams = lines.filter(l=>l.includes(' stream '));
  const displays = lines.filter(l=>l.includes(' display '));
  const pq = streams.length>=2 && streams.every(l=>/ range=(Hdr10|DolbyVisionWithHdr10Fallback) /.test(l)
    && l.includes('primaries=bt2020 transfer=smpte2084') && (!l.includes('dv=True') || l.includes('hdr10base=True')));
  const output = displays.length===streams.length && displays.every(l=>
    l.includes('status=On available=True active=True tenBit=True format=R10G10B10A2_UNORM swap=RGB_FULL_G2084_NONE_P2020')
    && / input=YCBCR_STUDIO_G2084_(LEFT|TOPLEFT)_P2020 output=RGB_FULL_G2084_NONE_P2020 validated=True$/.test(l));
  return pq && output;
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
export function resumeStartup(lines,numbered=false) {
  const time=name=>Number(lines.find(l=>l.split(' ')[1]===name)?.split(' ')[0]);
  const ms=time('replay-clock')-time('replay-request');
  return {ms,limit:numbered?3000:8000};
}

// A matching launch parameter alone is not evidence of actual nonzero playback.
export function resumeClocks(lines) {
  const rows=lines.map(line=>line.split(' '));
  const event=name=>rows.find(r=>r[1]===name);
  const clocks=rows.filter(r=>r[1]==='replay-clock');
  const stop=Number(event('replay')?.[2]), target=Number(event('replay-request')?.[2]);
  const first=clocks[0], last=clocks.at(-1);
  if (!(stop>0 && target>0 && Math.abs(stop-target)<=2e7) || !Number.isSafeInteger(target) ||
      !(+event('replay')[0]<=+event('replay-request')[0] && +event('replay-request')[0]<+first?.[0]) ||
      clocks.length<5 || clocks.some((r,i)=>r.length!==5 || !r.slice(2).every(v=>Number.isSafeInteger(+v)) ||
        (i && !(+r[2]>+clocks[i-1][2] && +r[3]>+clocks[i-1][3] && +r[4]>+clocks[i-1][4]))) ||
      Math.abs(first[2]-target)>1.5e7 || Math.abs(first[3]-target)>1.5e7 ||
      last[2]-first[2]<1.5e7 || last[3]-first[3]<1.5e7) return null;
  return {first,last};
}

export function resumeEvidence(lines, observation, numbered=false) {
  const {ms,limit}=resumeStartup(lines,numbered);
  if(!(ms>0 && ms<=limit)) return false;
  const clocks = resumeClocks(lines);
  if (!clocks || observation?.error) return false;
  const {first,last} = clocks;
  if (numbered) return matchingFrames(observation, +first[0], +last[0], +first[2])>=40;
  const output=windowEvidence(observation.data,+first[0],+last[0]);
  return output.changes>=10 && output.videoGapMs<250 && output.audibleMs>=100;
}

export function summarize({run,category,lines,observation}) {
  const rows = lines.map(l=>l.split(' '));
  const stage = name => rows.find(r=>r[1]===name);
  const time = name => Number(stage(name)?.[0]);
  const quality = rows.filter(r=>r[1]==='quality');
  const issues=[], incomplete=[];
  const {ms:resumeToSampleMs,limit}=resumeStartup(lines);
  if(resumeToSampleMs>limit) issues.push('resume-startup');
  const resume=resumeEvidence(lines, observation);
  if(!resume) incomplete.push('actual-resume');
  if(!lines.some(l=>l.endsWith(' stop-report accepted'))) incomplete.push('stop-report');
  if(!verifiedInputs(lines)) incomplete.push('page-input');
  const failed = rows.find(r=>r[1]?.endsWith('-failed') || r[1]==='missing-control');
  const signedOut = failed?.[1]==='search-entry-failed' && failed[2]==='"login"';
  const unauthorized = rows.some(r=>r[1]==='metadata-http' && r[2]==='401');
  if (signedOut && unauthorized) issues.push('session-rejected-401');
  else if (signedOut && stage('session-missing')) issues.push('sign-in-required');
  else if (failed || quality.some(r=>r.at(-1)==='Failed')) issues.push(failed?.[1]??'playback-failed');
  if (stage('search-state')?.[2]==='"request-error"') issues.push('search-request-error');
  for (const s of ['cold-start','web-ready','search-entry','search','card-click','play-click','bridge','navigated','pause','paused','resume','seek','seek-complete','return-focus','return-key','returned'])
    if (!stage(s)) incomplete.push(s);
  if (!stage('stream') || !stage('display')) incomplete.push('pipeline-not-observed');
  else if (category==='hdr' && !hdrEvidence(lines)) issues.push('missing-HDR10-pipeline');
  else if (category==='sdr' && (!stage('stream').includes('range=Sdr') ||
      !stage('display').includes('swap=RGB_FULL_G22_NONE_P709'))) issues.push('missing-SDR-pipeline');
  if (category==='dv' && !stage('stream')?.includes('dv=True')) incomplete.push('no-DV-stream');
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
      if (recovery>2000 || time('seek-complete')-time('seek-start')>2000) issues.push('seek-recovery');
    }
  }
  const segments = [];
  for (const [name,start,end] of [['play',time('metrics'),time('pause')],['resume',time('resume'),time('seek')],
      ['seek',time('seek-complete'),time('return-focus')]]) {
    const q = quality.filter(r=>r[0]>=start && r[0]<=end);
    const m = rows.filter(r=>r[1]==='metrics' && r[0]>=start && r[0]<=end);
    if (q.length<15 || m.length<15) { incomplete.push(name+'-samples'); continue; }
    const elapsed = m.at(-1)[0]-m[0][0];
    const ext=windowEvidence(observation.data,Number(m[0][0]),Number(m.at(-1)[0]));
    const advanceMs=Math.round((q.at(-1)[2]-q[0][2])/10000);
    const frames=m.at(-1)[2]-m[0][2];
    const drops=q.at(-1)[3]-q.at(-1)[4];
    const maxGapMs=Number(q.at(-1)[7]);
    if (m.some(r=>r.length!==5 || r.slice(2).some(v=>!Number.isFinite(+v))) ||
        q.some(r=>r.length!==12 || r.slice(2,-1).some(v=>!Number.isFinite(+v))) ||
        maxGapMs<=0 || drops<0) incomplete.push(name+'-invalid-metrics');
    if (elapsed<(name==='play'?30000:9000) || ext.videoGapMs>250 || ext.audioGapMs>60 ||
        ext.changes<elapsed/200 || ext.audibleMs<300 || ext.maxStaticMs>2000 ||
        ext.maxQuietMs>3000) incomplete.push(name+'-output');
    if (Math.abs(advanceMs-elapsed)>400 || Number(m.at(-1)[3])<=Number(m[0][3]) || frames<elapsed/100 ||
        m.some((r,i)=>i>0 && (+r[2]<=+m[i-1][2] || +r[4]<=+m[i-1][4])) ||
        drops>continuityLimits.drops.max || maxGapMs>continuityLimits.gap.max ||
        q.some(r=>r.at(-1)!=='Playing')) issues.push(name+'-continuity');
    if (name==='seek' && (!Number.isFinite(Number(stage('seek')?.[2])) ||
        Math.abs(q[0][2]-stage('seek')[2]-100000000)>20000000)) issues.push('seek-target');
    segments.push({name,advanceMs,frames,drops,maxGapMs,p99Ms:Number(q.at(-1)[8]),...ext});
  }
  return {run,category,resume,resumeToSampleMs,status:issues.length?'fail':incomplete.length?'unverified':'pass',issues,incomplete,
    stream:stage('stream')?.slice(2).join(' '),display:stage('display')?.slice(2).join(' '),
    startupToSampleMs:time('metrics')-time('play-click'),seekMs:time('seek-complete')-time('seek'),
    timing:stage('seek-timing')?.slice(2),landing,segments};
}

// A killed seek has no normal return receipt. Only use an explicitly identified,
// recent attempt for the same pin; the host still checks the server within 2 s.
export function interruptedPosition(raw, run, category, selection, now = Date.now()) {
  if (raw.run!==run || raw.category!==category || !selection || raw.selection!==selection ||
      !/^\d+ seek-failed timeout$/.test(raw.lines.at(-1)) ||
      raw.lines.some(l=>/ (replay|returned|seek-complete|progress-failed)\b/.test(l))) return;
  const last=raw.lines.findLast(l=>l.includes(' metrics '))?.split(' ');
  const seek=raw.lines.findLast(l=>/^\d+ seek \d+$/.test(l))?.split(' ');
  const ticks=Number(last?.[4]);
  if (!Number.isSafeInteger(ticks) || ticks<=0 || ticks>=90e7 || !seek ||
      !(+seek[0]>=+last[0] && +seek[0]-last[0]<1000 && Math.abs(ticks-seek[2])<=2e7 &&
        now>=+last[0] && now-last[0]<30*60*1000)) return;
  return ticks;
}
