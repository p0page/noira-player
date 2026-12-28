// Read-only evaluation. A clock-only or headless run can prove progress but
// cannot certify what was displayed. Keep this separate from functional gates.
import {epochChanged} from './presentation-timing.mjs';
import {isCadence32Mode} from './refresh-cadence.mjs';

const version=1;
const rounded=value=>Number(value.toFixed(3));
function percentile(values,p=.5) {
  const xs=values.slice().sort((a,b)=>a-b);
  if(!xs.length) return null;
  const i=(xs.length-1)*p, low=Math.floor(i);
  return xs[low]+(xs[Math.ceil(i)]-xs[low])*(i-low);
}

function unverified(reason) {return {state:'unverified',reason};}

// Core's end-of-run delta is video minus audio. Do not use an absolute
// histogram to recover its sign, or a default zero for an absent clock.
export function nativeObservation(report) {
  const s=report.sync;
  const usable=report.tracks?.audioTrackCount>0 && s?.audioClockTicks>0 && s?.videoPositionTicks>0 &&
    [s.audioClockTicks,s.videoPositionTicks].every(Number.isSafeInteger);
  return {...displayEvidence([],{surface:'offscreen'}),
    clockLeadMs:usable?(s.audioClockTicks-s.videoPositionTicks)/10000:null};
}

// Strongest same-direction floor in any complete four-second window. For
// example, +110 means every observed residual in such a window was >=110.
// No universal device tolerance is implied. Only use fresh, continuous data.
function sustainedResidual(points) {
  let first=0,lead=0,lag=0;
  for(let end=7;end<points.length;end++) {
    while(first+1<=end-7 && points[end].t-points[first+1].t>=4000) first++;
    if(points[end].t-points[first].t<4000) continue;
    let min=Infinity,max=-Infinity;
    for(let i=first;i<=end;i++) {
      min=Math.min(min,points[i].residual);
      max=Math.max(max,points[i].residual);
    }
    lead=Math.max(lead,min);
    lag=Math.min(lag,max);
  }
  return {leadMs:lead?rounded(lead):null,lagMs:lag?rounded(lag):null};
}

// These are statistics of *rolling window medians*. They are not frame
// percentiles. Missing updates and repeated counters never extend coverage.
function syncSummary(points,continuous) {
  if(!points.length) return unverified('no-fresh-output-estimate');
  const first=points[0], last=points.at(-1), spanMs=last.t-first.t;
  const leads=points.map(p=>p.lead);
  const residuals=points.map(p=>p.residual);
  const measured=continuous&&points.length>=8&&spanMs>=4000;
  let shiftMs=null;
  if(measured&&spanMs>=8000) {
    const head=points.filter(p=>p.t<first.t+4000).map(p=>p.residual);
    const tail=points.filter(p=>p.t>=last.t-4000).map(p=>p.residual);
    if(head.length>=4&&tail.length>=4) shiftMs=rounded(percentile(tail)-percentile(head));
  }
  return {state:measured?'measured':'partial',samples:points.length,spanMs,
    ...(!measured?{reason:continuous?'short-window':'discontinuous'}:{}),
    outputLeadMs:rounded(percentile(leads)),appliedDelayMs:last.delay,
    residualMs:rounded(percentile(residuals)),absResidualP95Ms:rounded(percentile(residuals.map(Math.abs),.95)),
    spreadMs:rounded(percentile(residuals,.95)-percentile(residuals,.05)),shiftMs,
    sustained:measured?sustainedResidual(points):null};
}

const bins=['singleRefresh','twoRefresh','threeRefresh','overThree'];
const counters=['possible','settled','checked','irregular','conflicts','breaks','pairsSettled','pairConflicts',...bins];

function holdTimes(possible,conflicts,values) {
  const checked=values.reduce((x,y)=>x+y,0);
  if(!checked||checked+conflicts>possible) return unverified('no-consistent-display-pair');
  const missing=possible-checked;
  let rank=Math.ceil(.99*checked);
  const index=values.findIndex(n=>(rank-=n)<=0);
  // The last bin is open-ended. There is no sub-refresh resolution here.
  return {state:missing?'partial':'measured',possible,checked,missing,conflicts,
    ...Object.fromEntries(bins.map((k,i)=>[k,values[i]])),p99Refreshes:['1','2','3','4+'][index]};
}

function cadenceSummary(rows,rate,modeHz,continuous) {
  if(!(rate>0&&modeHz>0)) return unverified('missing-rate-or-mode');
  if(!isCadence32Mode(rate,modeHz)) return {state:'unsupported',reason:'not-23976-at-5994'};
  if(rows.length<2||rows.some(p=>!p.cadence)) return unverified('missing-refresh-order');
  if(!continuous) return unverified('discontinuous');
  // HDMI readback can become stale during playback. Cross-check the
  // independently timed flips, allowing isolated QPC jitter.
  let contrary=0,confirmed=false;
  for(const p of rows) {
    if(p.windowMatched<8||!(p.refreshHz>0)) {contrary=0;continue;}
    if(isCadence32Mode(rate,p.refreshHz)) {
      confirmed=true;
      contrary=0;
    } else if(++contrary>=2) return unverified('conflicting-refresh-rate');
  }
  if(!confirmed) return unverified('missing-refresh-confirmation');
  const start=rows[0].cadence, end=rows.at(-1).cadence;
  for(const [i,{cadence:c}] of rows.entries()) {
    if(!i) continue;
    const previous=rows[i-1], before=previous.cadence;
    if(counters.some(k=>c[k]<before[k])) return unverified('counter-reset');
    if(!rows[i].windowMatched||rows[i].matched===previous.matched) return unverified('stale-display-feedback');
    const pairs=bins.reduce((n,k)=>n+(c[k]-before[k]),c.pairConflicts-before.pairConflicts);
    const checked=c.checked-before.checked;
    if(pairs>c.pairsSettled-before.pairsSettled||pairs>rows[i].matched-previous.matched||
        checked+c.conflicts-before.conflicts>pairs||checked>pairs-(c.pairConflicts-before.pairConflicts))
      return unverified('inconsistent-display-pairs');
    if(c.possible-before.possible+c.breaks-before.breaks>rows[i].submitted-previous.submitted||
        c.checked-before.checked+c.conflicts-before.conflicts>c.settled-before.settled||
        c.irregular-before.irregular>c.checked-before.checked) return unverified('inconsistent-counters');
  }
  // A late display ID can close a window already submitted at the left
  // boundary. Include it exactly once, and count the unsettled tail as missing.
  const possible=end.possible-start.settled, checked=end.checked-start.checked;
  const irregular=end.irregular-start.irregular, conflicts=end.conflicts-start.conflicts;
  const missing=possible-checked, pending=end.possible-end.settled;
  const holds=holdTimes(Math.max(0,end.submitted-1)-start.pairsSettled,end.pairConflicts-start.pairConflicts,
    bins.map(k=>end[k]-start[k]));
  if(!checked||irregular>checked||conflicts+pending>missing)
    return {...unverified('no-consistent-refresh-window'),holds};
  return {...windowRates(possible,checked,irregular),conflicts,pending,breaks:end.breaks-start.breaks,holds};
}

function windowRates(possible,checked,irregular) {
  const missing=possible-checked;
  return {state:missing?'partial':'measured',possible,checked,irregular,missing,ratePct:rounded(100*irregular/checked),
    lowerPct:rounded(100*irregular/possible),upperPct:rounded(100*(irregular+missing)/possible)};
}

export function displayEvidence(samples,options={}) {
  const whole=observeWindow(samples,options);
  // A real transition invalidates an end-to-end verdict, not every
  // observation after it. Never splice windows across a missing event.
  if(!whole.epochs||samples.length<2) return whole;
  let start=0;
  const windows=[];
  const at=row=>row.t??row.ms;
  function finish(end) {
    if(end-start<2) return;
    const w=observeWindow(samples.slice(start,end),options);
    windows.push({startMs:at(samples[start]),endMs:at(samples[end-1]),...w});
  }
  for(let i=1;i<samples.length;i++) {
    const a=samples[i-1],b=samples[i];
    if(!a.presentation||!b.presentation||at(b)-at(a)>1000||epochChanged(a.presentation,b.presentation)){
      finish(i);
      start=i;
    }
  }
  if(start){
    finish(samples.length);
    whole.windows=windows;
  }
  return whole;
}

function observeWindow(samples,{surface,rate,modeHz}={}) {
  const base={version,surface,source:'snapshot',modeHz:modeHz>0?modeHz:null,rate:rate>0?rate:null};
  const missing=reason=>({...base,sync:{...unverified(reason),shiftMs:null},cadence:unverified(reason)});
  if(!['xbox','desktop'].includes(surface)) return missing('no-visible-surface');
  if(!samples.length) return missing('no-samples');
  let last, lastTime, previousTime, continuous=true, audioContinuous=true, epochs=0;
  let points=[],rows=[],runs=[],fresh;
  for(const sample of samples) {
    const p=sample.presentation,t=sample.t??sample.ms;
    if(!Number.isSafeInteger(t)||t<0||previousTime!==undefined&&t<=previousTime)
      return missing('invalid-time');
    if(previousTime!==undefined&&t-previousTime>1000) continuous=false;
    previousTime=t;
    if(!p) {continuous=false;fresh=undefined;continue;}
    const reset=!last||epochChanged(last,p);
    if(!reset&&(p.estimated-last.estimated>p.matched-last.matched||
        p.matched-last.matched>p.submitted-last.submitted))
      return missing('inconsistent-presentation-counters');
    if(reset) {
      ++epochs;
      points=[];
      rows=[];
      runs=[];
      fresh=undefined;
      lastTime=undefined;
      if(last) continuous=false;
    }
    rows.push(p);
    if(p.windowEstimated>=8 && (reset||p.estimated>last.estimated) &&
        Number.isFinite(p.outputLeadMs)&&Number.isFinite(p.delayMs)&&p.engineMs>0) {
      if(lastTime!==undefined&&t-lastTime>1000) {audioContinuous=false;fresh=undefined;}
      const point={t,lead:p.outputLeadMs,residual:p.outputLeadMs+p.delayMs,delay:p.delayMs};
      if(!fresh) runs.push(fresh=[]);
      fresh.push(point);
      points.push(point);
      lastTime=t;
    } else if(points.length) {audioContinuous=false;fresh=undefined;}
    last=p;
  }
  if(!last) return missing('no-display-feedback');
  const start=samples[0].t??samples[0].ms;
  const syncContinuous=continuous&&audioContinuous&&points.length>0&&points[0].t-start<=1000&&previousTime-lastTime<=250;
  const first=rows[0];
  const sync=syncSummary(points,syncContinuous);
  // The first latency estimate may arrive late, or the audio side can go
  // stale while flips continue. Preserve independent sections without
  // joining across the gap or splitting a valid cadence measurement.
  if(!syncContinuous&&runs.some(run=>run.length>=2)) {
    sync.windows=runs.filter(run=>run.length>=2).map(run=>({
      startMs:run[0].t,endMs:run.at(-1).t,...syncSummary(run,true)}));
  }
  return {...base,epochs,queueLimit:last.queueLimit||null,
    appliedDelayMs:epochs===1&&Number.isFinite(last.delayMs)?last.delayMs:null,
    counters:{submitted:last.submitted-first.submitted,matched:last.matched-first.matched,
      estimated:last.estimated-first.estimated},
    sync,
    cadence:cadenceSummary(rows,rate,modeHz,continuous)};
}


// A display comparison has its own evidence requirement. Missing counters on
// an older build never promote its functional result to a display measurement.
// Keep these samples out of the historical performance baseline file.
export function repeatedDisplayEvidence(rounds,repeats) {
  if(!rounds.length||rounds.length!==repeats) return unverified('incomplete-attempts');
  const phases=['play','resume','seek'].map((name,i)=>{
    const evidence=rounds.map(r=>r[i]?.name===name?r[i].displayEvidence:null);
    if(evidence.some(e=>e?.version!==version||e.surface!=='desktop'||!(e.rate>0&&e.modeHz>0&&e.queueLimit>0)||
        !Number.isFinite(e.appliedDelayMs)))
      return {name,...unverified('incomplete-display-profile')};
    const first=evidence[0];
    if(evidence.some(e=>e.rate!==first.rate||e.modeHz!==first.modeHz||e.queueLimit!==first.queueLimit||
        e.appliedDelayMs!==first.appliedDelayMs))
      return {name,...unverified('mixed-display-profiles')};
    const sync=evidence.map(e=>e.sync);
    const cadence=evidence.map(e=>e.cadence);
    const result={name,rate:first.rate,modeHz:first.modeHz,queueLimit:first.queueLimit,appliedDelayMs:first.appliedDelayMs};
    if(sync.every(s=>s?.state==='measured'&&s.appliedDelayMs===first.appliedDelayMs&&
        [s.outputLeadMs,s.residualMs,s.spreadMs,s.absResidualP95Ms].every(Number.isFinite))) {
      const med=k=>rounded(percentile(sync.map(s=>s[k])));
      result.sync={state:'measured',appliedDelayMs:sync[0].appliedDelayMs,outputLeadMs:med('outputLeadMs'),
        residualMs:med('residualMs'),spreadMs:med('spreadMs'),absResidualP95Ms:med('absResidualP95Ms'),
        shiftMs:sync.every(s=>Number.isFinite(s.shiftMs))?med('shiftMs'):null};
    } else result.sync=unverified('incomplete-sync-or-mixed-delay');
    if(cadence.every(c=>['measured','partial'].includes(c?.state)&&c.checked>0&&c.irregular>=0&&
        c.irregular<=c.checked&&c.missing>=0&&c.checked+c.missing===c.possible)) {
      const total=k=>cadence.reduce((n,c)=>n+c[k],0);
      result.cadence=windowRates(total('possible'),total('checked'),total('irregular'));
      if(cadence.every(c=>['measured','partial'].includes(c.holds?.state))) {
        const sum=k=>cadence.reduce((n,c)=>n+c.holds[k],0);
        result.cadence.holds=holdTimes(sum('possible'),sum('conflicts'),bins.map(sum));
      } else result.cadence.holds=unverified('incomplete-display-pairs');
    } else if(cadence.every(c=>c?.state==='unsupported')) result.cadence={state:'unsupported'};
    else result.cadence=unverified('incomplete-refresh-evidence');
    return result;
  });
  return {version,phases};
}
