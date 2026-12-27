// The same optional, numeric-only record is emitted by the native lab and
// the Release diagnostics contract. Never infer a display time from a limit,
// buffer count, media frame rate or a successful Present call.
import {readFileSync} from 'node:fs';

const fields=JSON.parse(readFileSync(new URL('../../contracts/playback-diagnostics.json',import.meta.url)))
  .events.presentation;
const uint=s=>/^\d+$/.test(s)&&Number.isSafeInteger(+s);
const decimal=s=>/^-?\d+(?:\.\d{1,3})?$/.test(s)&&Number.isFinite(+s)&&Math.abs(+s)<=Number.MAX_SAFE_INTEGER;
export const validMode=s=>decimal(s)&&+s>0&&+s<=1000;

export function parsePresentation(args) {
  if(args.length!==fields.length||!args.slice(0,7).every(uint)||!args.slice(7).every(decimal)) return;
  const p=Object.fromEntries(fields.map((f,i)=>[f,+args[i]]));
  if(!p.generation||p.queueLimit>16||p.matched>p.submitted||p.estimated>p.matched||
     p.windowMatched>Math.min(p.matched,32)||p.windowEstimated>Math.min(p.estimated,p.windowMatched)||
     p.refreshHz<0||p.refreshHz>1000||p.decisionToDisplayMs<0||p.decisionToDisplayMs>333.334||
     p.returnToDisplayMs>p.decisionToDisplayMs||p.engineMs<0||p.engineMs>150||
     (!p.windowMatched&&(p.refreshHz||p.decisionToDisplayMs||p.returnToDisplayMs))||
     (!!p.windowEstimated!==(p.engineMs>0))||(!p.windowEstimated&&p.outputLeadMs)) return;
  return p;
}

// Prefix and clocks share a single write. Do not carry an offset or a pending
// presentation across an intervening event, even at an identical timestamp.
export function presentationAt(events,index) {
  const metrics=events[index], quality=events[index+1];
  const adjacent=(row,delta)=>row&&row.id===metrics.id&&row.t===metrics.t&&row.seq===metrics.seq+delta&&
    row.pid===metrics.pid&&row.nonce===metrics.nonce;
  if(metrics.name!=='metrics'||quality?.name!=='quality'||!adjacent(quality,1)||
      quality.args.at(-1)!=='Playing') return;
  let delta=-1, delay=0;
  const offset=events[index-1];
  if(offset?.name==='av-offset'){
    if(!adjacent(offset,-1)||!/^-?\d+$/.test(offset.args[0])||Math.abs(+offset.args[0])>2500000) return;
    delay=+offset.args[0];
    delta--;
  }
  const prefix=events[index+delta];
  if(prefix?.name!=='presentation'||!adjacent(prefix,delta)) return;
  const p=parsePresentation(prefix.args);
  if(p) return {...p,delayMs:delay/10000};
}

export function labPresentation(line, sample) {
  const [kind,time,...args]=line.split(' ');
  if(!sample||!uint(time)||+time!==sample.ms) return;
  if(kind==='labDelay'&&args.length===1&&/^-?\d+$/.test(args[0])&&Math.abs(+args[0])<=2500000)
    sample.delayMs=+args[0]/10000;
  if(kind==='labPresentation') {
    const p=parsePresentation(args);
    if(p) sample.presentation={...p,delayMs:sample.delayMs??0};
  }
}

const median=values=>{
  if(!values.length) return null;
  values.sort((a,b)=>a-b);
  return +((values[Math.floor((values.length-1)/2)]+values[Math.floor(values.length/2)])/2).toFixed(3);
};

// Use only the last continuous observation epoch. The native counters are
// cumulative within it. Snapshots cover overlapping windows of up to 32
// matched frames. Never add window counts, or weight a repeated sample twice.
export function summarizePresentation(samples) {
  let last, displays=[], estimates=[], epochs=0;
  for(const {presentation:p} of samples) {
    if(!p) continue;
    if(!last||p.generation!==last.generation||p.queueLimit!==last.queueLimit||
        p.delayMs!==last.delayMs||p.submitted<last.submitted||p.matched<last.matched||
        p.estimated<last.estimated) {
      last=undefined;
      displays=[];
      estimates=[];
      epochs++;
    }
    if(p.windowMatched&&(!last||p.matched>last.matched)) displays.push(p);
    if(p.windowEstimated&&(!last||p.estimated>last.estimated)) estimates.push(p);
    last=p;
  }
  if(!last) return;
  if(!last.windowMatched) displays=[];
  if(!last.windowEstimated) estimates=[];
  const {generation,submitted,matched,estimated,windowMatched,windowEstimated}=last;
  return {state:!displays.length?'unavailable':windowEstimated>=8?'measured':'partial',
    epochs,generation,queueLimit:last.queueLimit||null,submitted,matched,estimated,
    windowMatched,windowEstimated,displaySamples:displays.length,estimateSamples:estimates.length,
    refreshHz:median(displays.map(p=>p.refreshHz).filter(Boolean)),
    returnToDisplayMs:median(displays.map(p=>p.returnToDisplayMs)),
    decisionToDisplayMs:median(displays.map(p=>p.decisionToDisplayMs)),
    engineMs:median(estimates.map(p=>p.engineMs)),
    outputLeadMs:median(estimates.map(p=>p.outputLeadMs)),
    appliedDelayMs:last.delayMs??0,
    residualMs:median(estimates.map(p=>p.outputLeadMs+(p.delayMs??0)))};
}
