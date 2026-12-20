import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Only comparable, fully measured, normal runs from the actual app are eligible.
// Limits are versioned by the calibration owner, never learned from a candidate.
export function compare(samples, baseline, policy) {
  const { limits, repeats, revision } = policy;
  const keys = Object.keys(limits);
  const unavailable = {status:'unverified',promote:false};
  if (!keys.length || !Number.isInteger(repeats) || repeats<3 || !revision || !samples.length) return unavailable;
  const first=samples[0];
  const valid=s=>s.profile && s.profile===first.profile && s.build && s.revision===revision &&
    s.normal && s.internal && s.external && s.detailPath && s.actualPackage &&
    ['local-emby','remote-emby'].includes(s.environment) && s.environment===first.environment &&
    keys.every(k=>Number.isFinite(s.values?.[k]) && s.values[k]>=0);
  if (!samples.every(s=>valid(s) && s.build===first.build && s.run) ||
      new Set(samples.map(s=>s.run)).size!==samples.length) return unavailable;
  for (const k of keys) {
    const {max,noise,major}=limits[k];
    if (![max,noise,major].every(Number.isFinite) || max<=0 || noise<0 || major<=noise) return unavailable;
    if (samples.some(s=>s.values[k]>max)) return {status:'fail',reason:'absolute',metric:k,promote:false};
  }
  const comparable=baseline && valid(baseline);
  const values={};
  let stable=samples.length>=repeats, better=false, warning=false;
  for (const k of keys) {
    const series=samples.map(s=>s.values[k]).sort((a,b)=>a-b);
    values[k]=series[Math.floor(series.length/2)];
    const {noise,major}=limits[k];
    if (series.at(-1)-series[0]>noise) stable=false;
    if (!comparable) continue;
    const differences=series.map(x=>x-baseline.values[k]);
    if (differences.at(-1)>=major) {
      const confirmed=differences.filter(x=>x>=major).length>=2;
      return {status:confirmed?'fail':samples.length<repeats?'retest':'unverified',
        reason:'major-regression',metric:k,promote:false};
    }
    if (differences.at(-1)>noise) warning=true;
    if (differences.at(-1)<-noise) better=true;
  }
  const promote=stable && !warning && (!comparable || better);
  return {status:warning?'warning':'pass',comparable:Boolean(comparable),promote,
    candidate:promote?{...first,values,runs:samples.map(s=>s.run)}:undefined};
}

// One sequential writer per harness. Keep the previous generation for audit/rollback.
export function recordSample(directory,sample,policy) {
  const eligibility=compare([sample],null,policy);
  if(eligibility.status!=='pass') return eligibility;
  const key=createHash('sha256').update(JSON.stringify([sample.profile,sample.environment,sample.build,policy])).digest('hex');
  const folder=join(directory,'samples',key);
  mkdirSync(folder,{recursive:true});
  const prior=readdirSync(folder).filter(name=>/^\d{8}\.json$/.test(name)).sort();
  const recent=prior.slice(1-policy.repeats).map(name=>JSON.parse(readFileSync(join(folder,name),'utf8')));
  if(recent.some(s=>s.run===sample.run)) return {status:'unverified',promote:false};
  writeFileSync(join(folder,String(prior.length+1).padStart(8,'0')+'.json'),JSON.stringify(sample),{flag:'wx'});
  const rows=[...recent,sample];
  return {...updateBaseline(directory,rows,policy),samples:rows.length};
}

export function updateBaseline(directory,samples,policy) {
  const profile=samples[0]?.profile;
  if (!profile || !policy?.revision) return {status:'unverified',promote:false};
  const key=createHash('sha256').update(JSON.stringify([profile,samples[0].environment,policy])).digest('hex');
  const folder=join(directory,key);
  mkdirSync(folder,{recursive:true});
  const names=readdirSync(folder).filter(name=>/^\d{8}\.json$/.test(name)).sort();
  const prior=names.length?JSON.parse(readFileSync(join(folder,names.at(-1)),'utf8')):null;
  const result=compare(samples,prior,policy);
  if (result.promote) {
    const temp=join(folder,randomUUID()+'.tmp');
    const version=(Number(names.at(-1)?.slice(0,8)??0)+1).toString().padStart(8,'0');
    writeFileSync(temp,JSON.stringify(result.candidate),{flag:'wx'});
    renameSync(temp,join(folder,version+'.json'));
  }
  return result;
}
