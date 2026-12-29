import {displayIntervals32} from '../refresh-cadence.mjs';

// Offline only. Pass the complete, ordered submissions for one action from
// matchDisplays(). An underrun can reset submitted without resetting the
// enclosing graph's rendered frame count. Find the frame by its media PTS
// and require both counters to agree on every relative offset.
export function locateTrace(samples,rows) {
  const unknown=reason=>({state:'unverified',reason});
  if(!Array.isArray(rows)||!Array.isArray(samples)||samples.length<2)return unknown('short-trace');
  const indices=new Map();
  rows.forEach((f,i)=>indices.set(f.pts,indices.has(f.pts)?-1:i));
  let first,last;
  const head=samples[0];
  for(const point of samples){
    const p=point.presentation;
    const pos=indices.get(point.video);
    if(pos===undefined||pos<0)return unknown('ambiguous-pts');
    if(!Number.isSafeInteger(p?.submitted)||p.submitted<1||!Number.isSafeInteger(p.generation)||
      !Number.isSafeInteger(point.frames)||point.frames<1||!Number.isSafeInteger(point.video))
      return unknown('missing-counter');
    first??=pos;
    if(p.generation!==head.presentation.generation||rows[pos].segment!==rows[first].segment)
      return unknown('epoch-change');
    const delta=pos-first;
    if((last!==undefined&&pos<=last)||delta!==point.frames-head.frames||
      delta!==p.submitted-head.presentation.submitted||p.submitted>pos+1)return unknown('counter-mismatch');
    last=pos;
  }
  const frames=rows.slice(first,last+1);
  if(frames.some((f,i)=>f.segment!==frames[0].segment||!Number.isSafeInteger(f.pts)||
      (i&&f.pts<=frames[i-1].pts)))return unknown('non-monotone');
  return {state:'measured',first,last,frames};
}

function span(samples,rows,hz,eventMs,modeHz) {
  const {frames,reason}=locateTrace(samples,rows);
  if(!frames)return {direct:'unverified',reason};
  const visible=frames.filter(f=>f.display);
  const counts={submitted:frames.length,matched:visible.length};
  let gap=0,stalled=0,drop=0;
  if(visible.length<2)return {...counts,direct:'unverified',reason:'missing-display-pair'};
  for(const [i,f] of visible.entries()){
    const at=f.display.at;
    if(!Number.isSafeInteger(at)||at<=0||i&&at<=visible[i-1].display.at)
      return {...counts,direct:'unverified',reason:'invalid-display-time'};
    if(i)gap=Math.max(gap,(at-visible[i-1].display.at)*1000/hz);
  }
  for(const [i,f] of frames.entries()){
    if(![f.audio,f.drops,f.preroll].every(n=>Number.isSafeInteger(n)&&n>=0)||f.drops<f.preroll)
      return {...counts,direct:'unverified',reason:'missing-progress'};
    if(!i)continue;
    const prev=frames[i-1];
    if(f.audio<prev.audio)stalled++;
    if(f.drops-f.preroll>prev.drops-prev.preroll)drop++;
  }
  const intervals=displayIntervals32(frames,modeHz);
  const complete=intervals.state==='complete'&&intervals.checked===frames.length-1&&
    visible.every(f=>f.display.frequency===hz);
  const duration=(visible.at(-1).display.at-visible[0].display.at)*1000/hz;
  return {direct:'measured',...counts,intervals,stalled,drop,maxDisplayGapMs:Number(gap.toFixed(4)),
    spanMs:Number(duration.toFixed(4)),complete4s:duration>=4000&&complete&&!stalled&&!drop,
    elapsedMs:samples.at(-1).t-eventMs};
}

// The wall-clock duration of outputRecovery() is not the visible span.
// Report a single additional in-band sample separately if needed. Never
// backdate that confirmation or extend past the first gap or relapse.
export function traceCoverage(result,samples,eventMs,rows,hz,modeHz) {
  if(result?.state!=='measured'||!Number.isSafeInteger(eventMs)||!Array.isArray(samples)||
    !Number.isFinite(hz)||hz<=0)return {direct:'unverified',reason:'invalid-observation'};
  const points=samples.filter(q=>q.t-eventMs>=result.entryMs&&q.t-eventMs<=result.confirmedMs);
  if(points.length<2||points.length!==result.points||points[0].t-eventMs!==result.entryMs||
    points.at(-1).t-eventMs!==result.confirmedMs)return {direct:'unverified',reason:'window-mismatch'};
  const original=span(points,rows,hz,eventMs,modeHz);
  const next=samples.find(q=>q.t-eventMs>result.confirmedMs&&q.t-eventMs<=result.throughMs);
  if(!original.complete4s&&next)original.plusOne=span([...points,next],rows,hz,eventMs,modeHz);
  return original;
}
