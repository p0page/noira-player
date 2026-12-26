import {localGroups} from './policy.mjs';
import {withAppMovie} from './app-movies.mjs';
import {lab} from './emby-server.mjs';
import {execFile,execFileSync} from 'node:child_process';
import {existsSync,readFileSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {acceptedStops,playbackReturned,summarize,interruptedPosition,confirmedPosition} from './remote-evidence.mjs';
import {targetId} from './identity.mjs';

const run = process.env.NOIRA_ATTEMPT_ID;
if(!/^[a-f0-9]{32}$/.test(run)) throw Error('Invalid attempt');
const local = path => fileURLToPath(new URL(path,import.meta.url));
const scenario=process.argv[2];
const movie=Object.hasOwn(localGroups,scenario);
const category=movie?(scenario==='pq'?'hdr':'sdr'):scenario;
const qa=process.argv[3]==='--qa';
if(!['hdr','sdr','dv'].includes(category) || qa&&movie || process.argv.length!==(qa?4:3))
  throw Error('Invalid playback target');
const prefix=movie?'local-'+scenario+'-':'';
const fixed=local('../../.private/harness/'+prefix+category+'-fixed.json');
const out=local('../../artifacts/harness/');
mkdirSync(out,{recursive:true});
mkdirSync(local('../../.private/harness/'),{recursive:true});
const login=qa?readFileSync(0):undefined;

async function play(target,port=1024){
  const selection=targetId(target,login ? JSON.parse(login) : undefined);
  // Do not trust resume instructions embedded in a pin.
  delete target.lastTestTicks;
  delete target.confirmedStartTicks;
  const approved=process.env.NOIRA_CONTINUE_ATTEMPT;
  if(approved) {
    if(!qa || scenario!=='sdr' || !/^[a-f0-9]{32}$/.test(approved)) throw Error('Invalid QA continuation');
    const prior=JSON.parse(readFileSync(out+approved+'.json','utf8'));
    const ticks=confirmedPosition(prior,approved,selection);
    if(!ticks) throw Error('Missing proof of blocked QA playback');
    target.confirmedStartTicks=ticks;
  }
  const {confirmedStartTicks}=target;
  const excerpt=confirmedStartTicks?'.from-'+confirmedStartTicks:'';
  const receipt=fixed+'.'+selection+excerpt+'.receipt.json';
  if(process.env.NOIRA_TARGET_ID && process.env.NOIRA_TARGET_ID!==selection) throw Error('Pinned selection changed');
  if(existsSync(receipt)){
    const prior=JSON.parse(readFileSync(receipt));
    if(prior.selection===selection) target.lastTestTicks=prior.lastTestTicks;
  }
  const interrupted=!movie && process.env.NOIRA_INTERRUPTED_ATTEMPT;
  if(interrupted) {
    if(!/^[a-f0-9]{32}$/.test(interrupted)) throw Error('Invalid interrupted attempt');
    const raw=JSON.parse(readFileSync(out+interrupted+'.json','utf8'));
    const ticks=interruptedPosition(raw,interrupted,category,selection,Date.now(),confirmedStartTicks);
    if(!ticks) throw Error('Interrupted session does not match');
    target.lastTestTicks=ticks;
  }
  const script=(name,...args)=>execFileSync('pwsh.exe',['-NoProfile','-File',local(name),'-Run',run,...args],{
    encoding:'utf8',windowsHide:true,stdio:'pipe',input:name==='Activate.ps1'?login:undefined,
    env:movie?{...process.env,NOIRA_INTEGRATION_LAB:lab}:process.env
  });
  const once=fixed+'.'+run;
  writeFileSync(once,JSON.stringify(target),{flag:'wx'});
  let activation;
  try { activation=JSON.parse(script('Activate.ps1','-Port',String(port),'-Mode','remote','-Target',once,...(qa?['-Qa']:[]))); }
  finally { rmSync(once,{force:true}); }
  const {trace,...app}=activation;
  let lines=[];
  const mode=({pq:'marked-pq',marked:'marked',soak:'soak'})[scenario]??'natural';
  const limit=scenario==='soak'?820000:185000;
  const receiptWait=8000;
  const capture=new Promise(resolve=>execFile(out+(scenario==='pq'?'observer-pq.exe':'observer.exe'),[String(app.pid),mode],
    {timeout:limit+receiptWait+5000,maxBuffer:16000000},(error,stdout,stderr)=>resolve({
       error:error ? stderr.trim() || String(error.code) : null,data:stdout.trim().split(/\r?\n/)})));
  try {
    let deadline=Date.now()+limit,waiting=false;
    while(Date.now()<deadline) {
      await delay(250);
      if (!existsSync(trace)) continue;
      lines=readFileSync(trace,'utf8').trim().split(/\r?\n/);
      if(lines.some(l=>/ ([\w-]+-failed|missing-control|system-suspending)\b/.test(l))) break;
      if(lines.some(l=>l.endsWith(' returned'))) {
        if(acceptedStops(lines)) break;
        if(!waiting) { waiting=true; deadline=Date.now()+receiptWait; }
      }
    }
  } finally {
    script('StopFixture.ps1','-ProcessId',String(app.pid),'-Started',app.started);
  }
  const startedAsRequested=!confirmedStartTicks || lines.some(l=>l.endsWith(' confirmed-start '+confirmedStartTicks));
  if(startedAsRequested && playbackReturned(lines) && acceptedStops(lines)) {
    const replay=lines.findLast(l=>l.includes(' route-verified home '))??lines.findLast(l=>l.includes(' replay-clock '));
    const lastTestTicks=Number(replay?replay.split(' ')[3]:lines.findLast(l=>l.includes(' metrics '))?.split(' ')[4]);
    if(lastTestTicks>(confirmedStartTicks??0)) writeFileSync(receipt,JSON.stringify({selection,lastTestTicks,run}));
  }
  return {run,category,scenario:movie?scenario:undefined,selection,interrupted,confirmedStartTicks,...app,lines,observation:await capture};
}

const evidence=movie?await withAppMovie(scenario,play):await play(JSON.parse(readFileSync(fixed)));
writeFileSync(out+run+'.json',JSON.stringify(evidence));
const report={...summarize(evidence),scenario:evidence.scenario};
console.log(JSON.stringify(report));
if(report.status!=='pass') process.exitCode=1;
