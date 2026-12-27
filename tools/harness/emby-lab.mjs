import { spawn } from 'node:child_process';
import { createReadStream, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { hostname, release, arch } from 'node:os';
import { pathToFileURL } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { command } from './suites.mjs';
import { configPath, lab, withServer } from './emby-server.mjs';
import { enduranceProfiles } from './emby-endurance.mjs';
import { network, scenarios } from './emby-network.mjs';
import { columns, fields, summarize, validateSet } from './emby-evidence.mjs';
import { digest } from './identity.mjs';
import { labPresentation } from './presentation-timing.mjs';

export function labOptions(args) {
  const options={repeat:1,reader:'windows',policy:'adaptive',budget:'host'};
  const allowed={repeat:/^[1-9]$/,reader:/^(windows|ffmpeg|both)$/,profile:/^[a-z][a-z0-9-]{0,31}$/,
    policy:/^(fixed|capacity|adaptive)$/,budget:/^(host|simulated)$/,seconds:/^\d{1,4}$/,
    sample:/^[A-F0-9]{64}$/};
  const seen=new Set();
  for(const arg of args) {
    const match=/^--lab-([a-z]+)=(.+)$/.exec(arg);
    if(!match || !Object.hasOwn(allowed,match[1]) || !allowed[match[1]].test(match[2]) || seen.has(match[1]))
      throw Error('Invalid lab option');
    const [,key,value]=match;
    seen.add(key);
    options[key]=['repeat','seconds'].includes(key)?Number(value):value;
  }
  if(options.reader==='ffmpeg' && (options.policy!=='adaptive' || options.budget!=='host'))
    throw Error('Windows prefetch options require the Windows reader');
  return options;
}

export function schedule(config,options) {
  const durationSeconds=options.seconds??config.durationSeconds;
  if(durationSeconds>config.durationSeconds) throw Error('lab-clip-too-short');
  const all=scenarios(config);
  let chosen=all.slice(2);
  if(options.profile) {
    const target=chosen.find(p=>p.name===options.profile);
    chosen=target?chosen.filter(p=>p===target || (!p.events?.length && p.mbps===target.mbps &&
      (p.latencyMs??0)===(target.latencyMs??0))):enduranceProfiles(options.profile,durationSeconds);
  }
  scenarios({durationSeconds,profiles:chosen});
  const readers=options.reader==='both'?['windows','ffmpeg']:[options.reader];
  const profiles=[{name:'file',reader:'file',expect:'continuous'}];
  for(const reader of readers) for(const p of [all[1],...chosen])
    profiles.push({...p,reader,expect:p.expect??(p.events?.length?'recover':'continuous')});
  const cases=[];
  for(let round=1;round<=options.repeat;round++) {
    const shift=(round-1)%profiles.length;
    for(const profile of [...profiles.slice(shift),...profiles.slice(0,shift)])
      cases.push({round,profile,attempt:randomUUID()});
  }
  return {durationSeconds,cases};
}

async function play(helper,url,manifest) {
  const {durationSeconds,policy,budget}=manifest;
  const samples=[],buffers=[],budgets=[],memory=[];
  let output='',openedAt,stage;
  const proc=spawn(helper,['--stream-url',url,'--scenario','playback','--duration-seconds',String(durationSeconds)],{
    windowsHide:true,timeout:(durationSeconds+60)*1000,
    env:{...process.env,NOIRAPLAYER_NATIVE_INSTRUMENTED_AVIO:'1',NOIRA_LAB_SAMPLES:'1',
      NOIRAPLAYER_QA_DISABLE_DEMUX_READ_RECOVERY:'0',NOIRA_BUFFER_TRIAL:policy,
      NOIRA_SIMULATED_BUDGET:budget==='simulated'?'1':'0'}
  });
  proc.stdout.on('data',d=>{output+=d;});
  createInterface({input:proc.stderr}).on('line',line=>{
    if(/^helperStage=[a-z-]+$/.test(line)) stage=line.slice(12);
    if(line==='helperStage=graph-open-completed') openedAt=performance.now();
    const [type,...rest]=line.trim().split(/\s+/);
    if(type==='labPresentation'||type==='labDelay') return labPresentation(line,samples.at(-1));
    const keys=type==='labMemory'?['ms','privateBytes','workingSetBytes']:
      type==='labSample'?columns:type==='buffer'?['target','available','peak','bitrate','delayMs']:
      type==='budget'?['limit','used','deviceMiB']:null;
    if(!keys || keys.length!==rest.length) return;
    const values=rest.map(Number);
    if(!values.every(Number.isFinite)) return;
    const row=Object.fromEntries(keys.map((k,i)=>[k,values[i]]));
    if(type==='labSample') samples.push(row);
    else if(type==='labMemory') memory.push(row);
    else if(type==='buffer') buffers.push({...row,at:performance.now()});
    else budgets.push(row);
  });
  const [exit]=await once(proc,'close');
  const raw=Object.fromEntries(output.trim().split(/\s+/).map(t=>t.split('=')));
  const metrics=Object.fromEntries(fields.map(k=>[k,raw[k]?Number(raw[k]):null]));
  const codec=/^[a-z0-9_.-]+$/i.test(raw.sourceCodec??'')?raw.sourceCodec:null;
  return {exit,stage:stage??null,opened:openedAt!==undefined,openedAt,codec,
    provider:raw.playbackTransportProvider??null,metrics,samples,buffers,budgets,memory};
}

export async function fileDigest(file) {
  const hash=createHash('sha256');
  for await(const block of createReadStream(file)) hash.update(block);
  return hash.digest('hex').toUpperCase();
}

export async function matrix(config,helper,folder,upstream,identity,options=labOptions([])) {
  const {sample}=config;
  if(await fileDigest(upstream.file)!==sample) throw Error('lab-sample-changed');
  const manifest={schema:2,...identity,sample,serverVersion:upstream.version,
    machine:digest(JSON.stringify([hostname(),release(),arch()])),helper:await fileDigest(helper),
    policy:options.policy,budget:options.budget,repeat:options.repeat,...schedule(config,options)};
  const key=digest(JSON.stringify(manifest));
  writeFileSync(join(folder,'lab-manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx'});
  const attempts=[];
  for(const c of manifest.cases) {
    const {profile,attempt,round}=c;
    console.error('[lab/'+round+'/'+profile.reader+'/'+profile.name+']');
    const invoke=url=>play(helper,url,manifest);
    const {playback,trace,requestStartMs}=profile.reader==='file'
      ? {playback:await invoke(pathToFileURL(upstream.file).href)}
      : await network(upstream,profile,invoke);
    const openMs=trace && playback.opened?Math.round(playback.openedAt-requestStartMs):null;
    delete playback.openedAt;
    for(const b of playback.buffers) {
      b.ms=Math.round(b.at-requestStartMs);
      delete b.at;
    }
    const evidence={...c,manifest:key,playback,trace,openMs,durationSeconds:manifest.durationSeconds,sample};
    const raw=JSON.stringify(evidence,null,2);
    writeFileSync(join(folder,attempt+'.json'),raw,{flag:'wx'});
    attempts.push({...summarize(JSON.parse(raw)),sha256:digest(raw)});
  }
  const intact=await fileDigest(upstream.file)===sample && await fileDigest(helper)===manifest.helper;
  const lab={manifest,attempts,sample,intact,durationSeconds:manifest.durationSeconds,serverVersion:upstream.version};
  validateSet(folder,lab);
  const status=attempts.some(a=>a.status==='fail')?'fail':attempts.every(a=>a.status==='pass')?'pass':'unverified';
  return {...lab,status,validated:true};
}

export async function runLab(root,folder,identity,options) {
  const environment='local-emby-headless';
  if(!existsSync(configPath)) return {environment,status:'unverified',reason:'run Initialize-EmbyLab.ps1'};
  let stage='config';
  try {
    const config=JSON.parse(readFileSync(options.sample?join(lab,options.sample+'.local.json'):configPath,'utf8'));
    if(options.sample && options.sample!==config.sample) throw Error('lab-pin-mismatch');
    schedule(config,options);
    stage='build';
    const log=command(root,'pwsh.exe',['-NoProfile','-File','tools/quality-run/run-native-headless-harness-smoke-test.ps1',
      '-IsolatedOutput','-BuildHelperOnly'],{timeout:300000});
    const id=log.match(/Isolated native evidence: .*[/\\](native-headless-smoke-[a-f0-9]{32})\s*$/m)?.[1];
    const helper=join(root,'artifacts/quality-run',id,'native-helper/NativePlaybackGraphHeadlessSmokeTests.exe');
    stage='matrix';
    const result=await withServer(config,u=>matrix(config,helper,folder,u,identity,options));
    return {...result,environment};
  } catch(e) {
    return {environment,status:'fail',reason:/^(emby|lab)-[\w-]+$/.test(e.message)?e.message:stage};
  }
}
