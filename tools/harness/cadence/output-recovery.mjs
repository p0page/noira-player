// Observational only. Use independent healthy runs of the same device,
// build, input, mode, queue, policy and offset. The caller supplies that
// identity as an opaque profile and the actual event time in the sample clock.
import {epochChanged} from '../presentation-timing.mjs';

function goodPoint(q) {
  const p=q.presentation;
  return [q.t,q.frames,q.audio,q.video].every(n=>Number.isSafeInteger(n)&&n>=0)&&
    q.frames>0&&q.audio>0&&q.video>0&&p?.queueLimit>0&&p.windowEstimated>=8&&p.engineMs>0&&
    p.estimated>=p.windowEstimated&&p.estimated<=p.matched&&p.matched<=p.submitted&&
    Number.isFinite(p.outputLeadMs)&&Number.isFinite(p.delayMs);
}

function advances(a,b){
  const p=a.presentation,q=b.presentation;
  if(!goodPoint(a)||!goodPoint(b)||epochChanged(p,q)||b.t<=a.t||b.t-a.t>1000) return false;
  const estimates=q.estimated-p.estimated,matched=q.matched-p.matched;
  return estimates>0&&estimates<=matched&&matched<=q.submitted-p.submitted&&
    b.audio>a.audio&&b.video>a.video&&b.frames>a.frames;
}

const residual=q=>q.presentation.outputLeadMs+q.presentation.delayMs;
const compatible=(p,q)=>p.queueLimit===q.queueLimit&&p.delayMs===q.delayMs;

// Measure the first sustained recovery, not the first frame to appear.
// Keep the upper bound imposed by the sampling interval visible. A gap
// cannot prove either a relapse or a continuous recovery.
export function outputRecovery({profile,trial,eventMs,samples},controls) {
  const unavailable=reason=>({state:'unverified',reason});
  if(!Number.isSafeInteger(eventMs)||eventMs<0) return unavailable('missing-event');
  if(!profile||!trial||!Array.isArray(samples)||!Array.isArray(controls))return unavailable('missing-attempt');
  if(samples.some((s,i)=>!Number.isSafeInteger(s.t)||s.t<0||(i&&s.t<=samples[i-1].t)))
    return unavailable('invalid-time');
  const rows=samples.filter(q=>q.t>=eventMs);
  const lastMs=rows.length?rows.at(-1).t-eventMs:null;
  const anchor=rows.find(goodPoint)?.presentation;
  if(!anchor)return {...unavailable('no-fresh-output-estimate'),lastMs};
  const refs=new Set();
  let low=Infinity,high=-Infinity;
  for(const control of controls){
    if(!control?.healthy||!Array.isArray(control.samples)||control.profile!==profile||!control.trial||control.trial===trial||
       !Number.isSafeInteger(control.steadyAtMs)||control.steadyAtMs<0)continue;
    const steady=control.samples.filter(q=>q.t>=control.steadyAtMs);
    if(steady.length<8||steady.at(-1).t-steady[0].t<4000||
        steady.some((s,i)=>!goodPoint(s)||!compatible(s.presentation,anchor)||(i&&!advances(steady[i-1],s))))continue;
    if(refs.has(control.trial))return unavailable('duplicate-control');
    refs.add(control.trial);
    for(const point of steady){
      low=Math.min(low,residual(point));
      high=Math.max(high,residual(point));
    }
  }
  const base={lastMs,controls:refs.size};
  if(refs.size<3)return {...base,...unavailable('insufficient-controls')};
  Object.assign(base,{minMs:low,maxMs:high});
  let first=-1,confirmation,relapseMs=null,gapAfterMs=null;
  let uninterrupted=0,closest=Infinity;
  for(let i=0;i<rows.length;i++){
    const s=rows[i],elapsed=s.t-eventMs;
    const present=goodPoint(s)&&compatible(s.presentation,anchor);
    const linked=i>0&&advances(rows[i-1],s);
    const inside=present&&residual(s)>=low&&residual(s)<=high;
    if(confirmation){
      // The next observation after a gap belongs to a different window.
      // It cannot establish a relapse in the window we just confirmed.
      if(!present||!linked){gapAfterMs=elapsed;break;}
      if(!inside&&relapseMs===null)relapseMs=elapsed;
      continue;
    }
    // If no window qualifies, distinguish a large offset from a small
    // excursion outside the measured range. Never widen the range to pass.
    if(!present||(!linked&&i>0&&goodPoint(rows[i-1])&&
        !epochChanged(rows[i-1].presentation,s.presentation)&&s.t-rows[i-1].t<=1000)){
      first=-1;
      uninterrupted=i+1;
      continue;
    }
    if(!linked)uninterrupted=i;
    if(i-uninterrupted+1>=8&&s.t-rows[uninterrupted].t>=4000){
      while(i-uninterrupted>=8&&s.t-rows[uninterrupted+1].t>=4000)uninterrupted++;
      let excess=0;
      for(let j=uninterrupted;j<=i;j++){
        const value=residual(rows[j]);
        excess=Math.max(excess,low-value,value-high);
      }
      closest=Math.min(closest,excess);
    }
    if(!inside){first=-1;continue;}
    if(first<0||!linked)first=i;
    if(i-first+1>=8&&s.t-rows[first].t>=4000)
      confirmation={entryMs:rows[first].t-eventMs,confirmedMs:elapsed,points:i-first+1};
  }
  if(!confirmation)return {...base,...unavailable('no-four-second-confirmation'),
    closestExcessMs:Number.isFinite(closest)?Number(closest.toFixed(3)):null};
  const cutoff=Math.min(relapseMs??Infinity,gapAfterMs??Infinity);
  const throughMs=rows.findLast(s=>s.t-eventMs<cutoff).t-eventMs;
  return {...base,state:'measured',...confirmation,throughMs,relapseMs,gapAfterMs};
}
