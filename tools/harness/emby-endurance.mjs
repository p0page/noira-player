// Repeat the same impairment plan against a clean link at the same initial rate.
// Longer custom profiles can be pinned in lab.local.json without changing this file.
export function enduranceProfiles(name,durationSeconds) {
  if(name!=='soak' && name!=='burst') throw Error('lab-unknown-profile');
  if(durationSeconds<(name==='soak'?600:30)) throw Error('lab-clip-too-short');
  const link={mbps:78,latencyMs:140};
  const pause=(s,pauseMs)=>({atMs:s*1000,pauseMs});
  const rate=(s,mbps)=>({atMs:s*1000,mbps});
  const cut=s=>({atMs:s*1000,disconnect:true});
  const events=name==='burst'?[
    pause(3,600),cut(6),rate(9,8),pause(13,5500),rate(20,95),cut(24),
  ]:[
    pause(46,450),pause(51,800),cut(62),rate(85,8),rate(94,88),cut(119),cut(122),
    pause(155,4500),rate(182,36),rate(204,95),cut(233),pause(265,8000),
    rate(296,68),cut(321),cut(327),rate(351,10),rate(364,100),pause(389,650),
    cut(410),pause(443,5500),rate(475,40),rate(502,85),cut(533),pause(551,1600),
  ];
  return [{name:'steady',...link},{name,...link,events}];
}

function median(values) {
  if(!values.length) return null;
  values.sort((a,b)=>a-b);
  return Math.round((values[Math.floor(values.length/2)]+values[Math.floor((values.length-1)/2)])/2);
}

// Only observable runs of equal counters count as stationary. A blocked graph
// snapshot is a blind interval, not a measurement of how long a frame was held.
export function stability({samples,memory,metrics}) {
  let maxSampleGapMs=0, stationaryMs=0, longestStationaryMs=0, streak=0;
  for(let i=1;i<samples.length;i++) {
    const a=samples[i-1],b=samples[i],dt=b.ms-a.ms;
    maxSampleGapMs=Math.max(maxSampleGapMs,dt);
    if(dt>0 && dt<=500 && (b.frames===a.frames || b.videoTicks===a.videoTicks || b.audioTicks===a.audioTicks)) {
      streak+=dt;
      stationaryMs+=dt;
      longestStationaryMs=Math.max(longestStationaryMs,streak);
    } else streak=0;
  }
  const result={maxSampleGapMs,stationaryMs,longestStationaryMs};
  if(!memory?.length) return result;
  const end=metrics.observedSampleWallClockDurationMs;
  const bytes=(start,stop)=>memory.filter(m=>m.ms>=start && m.ms<stop).map(m=>m.privateBytes);
  const startBytes=bytes(30000,60000),endBytes=bytes(end-30000,end);
  // Avoid overlapping windows or mistaking a single observation for a trend.
  const change=end>=90000 && startBytes.length>=60 && endBytes.length>=60
    ? median(endBytes)-median(startBytes) : null;
  return {...result,privatePeakBytes:Math.max(...memory.map(m=>m.privateBytes)),
    workingSetPeakBytes:Math.max(...memory.map(m=>m.workingSetBytes)),privateChangeBytes:change};
}

// A later recovery must not retroactively pass a previous outage. Group faults
// with no independent sample window. Use the existing 24 s packet recovery budget
// as an outer observation bound, not a target for user-visible recovery.
export function recoveryWindows(events,samples,openMs) {
  const windows=[];
  for(let i=0;i<events.length;i++) {
    const first=i;
    while(i+1<events.length && events[i+1].actualMs-events[i].nextWriteMs<1000) i++;
    const delivered=events[i].nextWriteMs;
    if(!Number.isFinite(delivered) || !Number.isFinite(openMs)) {
      windows.push({first,last:i,reason:'no-delivery',advanceObservedMs:null});
      continue;
    }
    const stop=Math.min(delivered+24000,events[i+1]?.actualMs??Infinity);
    const segment=samples.filter(s=>s.ms+openMs>=delivered && s.ms+openMs<stop);
    const a=segment[0],b=segment.at(-1);
    const observed=a && b.ms-a.ms>=500;
    const moved=observed && segment.find(s=>s.frames>a.frames &&
      s.audioTicks>a.audioTicks && s.videoTicks>a.videoTicks);
    windows.push({first,last:i,reason:!observed?'short-recovery-window':!moved?'no-playback-resume':'ok',
      advanceObservedMs:moved?moved.ms+openMs-delivered:null});
  }
  return windows;
}
