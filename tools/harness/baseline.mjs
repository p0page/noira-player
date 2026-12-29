import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { digest } from './identity.mjs';

export const continuityLimits={gap:{max:160,noise:10,major:40},drops:{max:2,noise:0,major:1}};

// A batch belongs to one explicit benchmark invocation. Never supplement it
// with a functional run, samples from an earlier build or an assisted replay.
export function compare(samples, baseline, policy, {update=false}={}) {
  const { limits, repeats, revision, environment } = policy;
  const keys=Object.keys(limits);
  const unavailable=reason=>({status:'unverified',comparable:false,promote:false,reason});
  if (!keys.length || !Number.isInteger(repeats) || repeats<3 || !revision ||
      keys.some(k=>{
        const {max,noise,major}=limits[k];
        return !(Number.isFinite(max) && max>0 && Number.isFinite(noise) && noise>=0 &&
          Number.isFinite(major) && major>noise);
      })) return unavailable('invalid-policy');
  if(samples.length<repeats) return unavailable('insufficient-repeats');
  const first=samples[0];
  const valid=s=>s?.normal===true && s.profile && s.profile===first.profile && s.build && s.run &&
    s.revision===revision && s.environment===environment &&
    (['browser','native-headless'].includes(environment) ? s.validated===true :
      ['local-emby','remote-emby'].includes(environment) && s.internal===true && s.external===true &&
        s.detailPath===true && s.actualPackage===true) &&
    keys.every(k=>Number.isFinite(s.values?.[k]) && s.values[k]>=0);
  const runs=new Set(samples.map(s=>s?.run));
  if(!samples.every(s=>valid(s) && s.build===first.build && s.displayProfile===first.displayProfile) ||
     runs.size!==samples.length)
    return unavailable('mixed-or-invalid-samples');
  // Older performance generations did not record the display profile.
  // Only the original workload retains that key. Once known, never mix.
  if(baseline?.displayProfile!==undefined&&baseline.displayProfile!==first.displayProfile)
    return unavailable('changed-display-profile');
  if(baseline && (!valid(baseline) || !Array.isArray(baseline.runs) ||
      new Set(baseline.runs).size<repeats || !baseline.runs.includes(baseline.run) ||
      baseline.runs.some(r=>!r || runs.has(r)))) return unavailable('invalid-baseline');

  const values={}, findings=[];
  let stable=true, better=false;
  for(const k of keys) {
    const series=samples.map(s=>s.values[k]).sort((a,b)=>a-b);
    const mid=Math.floor(series.length/2);
    values[k]=(series[mid]+series[series.length-1-mid])/2;
    const {max,noise,major}=limits[k];
    if(series.at(-1)-series[0]>noise) stable=false;
    if(series.at(-1)>max) findings.push({metric:k,reason:'absolute',status:'fail'});
    if(!baseline) continue;
    const differences=series.map(x=>x-baseline.values[k]);
    if(differences.at(-1)>=major) {
      findings.push({metric:k,reason:'major-regression',
        status:differences.filter(d=>d>=major).length>=2?'fail':'unverified'});
    } else if(differences.at(-1)>noise) findings.push({metric:k,reason:'minor-regression',status:'warning'});
    if(differences.at(-1)<-noise) better=true;
  }

  const promote=update && stable && !findings.length && (!baseline || better);
  const status=!baseline ? 'unverified' : ['fail','unverified','warning']
    .find(s=>findings.some(r=>r.status===s))??'pass';
  return {status,comparable:!!baseline,stable,promote,values,findings,
    ...(!baseline?{reason:promote?'baseline-initialized':'no-baseline'}:{}),
    ...(promote?{candidate:{...first,values,runs:[...runs]}}:{})};
}

// Read-only by default. Keep the previous generation for audit and rollback.
export function evaluateBaseline(directory,samples,policy,{update=false}={}) {
  const key=digest(JSON.stringify([samples[0]?.profile,policy]));
  const folder=join(directory,key);
  const names=existsSync(folder)?readdirSync(folder).filter(name=>/^\d{8}\.json$/.test(name)).sort():[];
  let prior=null;
  if(names.length) {
    try { prior=JSON.parse(readFileSync(join(folder,names.at(-1)),'utf8')); }
    catch { /* A damaged generation cannot be silently replaced. */ }
    if(!prior) return {status:'unverified',reason:'invalid-baseline',promote:false};
  }
  const {candidate,...result}=compare(samples,prior,policy,{update});
  if(candidate) {
    mkdirSync(folder,{recursive:true});
    const temp=join(folder,randomUUID()+'.tmp');
    const version=(Number(names.at(-1)?.slice(0,8)??0)+1).toString().padStart(8,'0');
    writeFileSync(temp,JSON.stringify(candidate),{flag:'wx'});
    renameSync(temp,join(folder,version+'.json'));
  }
  return {...result,generation:names.length+Number(result.promote)};
}
