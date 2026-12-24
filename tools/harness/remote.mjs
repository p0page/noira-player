import {execFile,execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {existsSync,readFileSync,writeFileSync,rmSync,mkdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {summarize,interruptedPosition} from './remote-evidence.mjs';
import {targetId} from './identity.mjs';

const run = process.env.NOIRA_ATTEMPT_ID ?? randomUUID().replaceAll('-','');
if(!/^[a-f0-9]{32}$/.test(run)) throw Error('Invalid attempt');
const local = path => fileURLToPath(new URL(path,import.meta.url));
const script = (name,...args) => execFileSync('pwsh.exe',['-NoProfile','-File',local(name),'-Run',run,...args],{encoding:'utf8'});
const category = process.argv[2];
if (!['hdr','sdr','dv'].includes(category)) throw Error('Expected fixed slot hdr, sdr or dv');
const integration = process.env.NOIRA_DV5_INTEGRATION === '1';
const sample = process.env.NOIRA_INTEGRATION_SAMPLE;
if (integration && (!/^[A-F0-9]{64}$/.test(sample) || category!=='dv')) throw Error('Expected a dedicated integration pin');
const fixed = local('../../.private/harness/'+(integration?'integration-'+sample+'-':'')+category+'-fixed.json');
if (!existsSync(fixed)) {
  const [file,index] = process.argv.slice(3);
  if (!/^(pending|hdr-\d+)$/.test(file) || !/^\d+$/.test(index)) throw Error('Select an eligible candidate first');
  const pick = JSON.parse(readFileSync(local('../../.private/harness/'+file+'.json'),'utf8'))[Number(index)];
  if (!pick?.itemId || !pick.sourceId || !pick.name) throw Error('Missing selection');
  writeFileSync(fixed,JSON.stringify(pick,null,2),{flag:'wx'});
} else if (process.argv.length>3) throw Error('Already fixed; rerun with slot only');
const out = local('../../artifacts/harness/');
mkdirSync(out,{recursive:true});
const target = JSON.parse(readFileSync(fixed,'utf8'));
const selection=targetId(target);
if(process.env.NOIRA_TARGET_ID && process.env.NOIRA_TARGET_ID!==selection) throw Error('Pinned selection changed');
const receipt = fixed+'.receipt.json';
if (existsSync(receipt)) {
  const prior = JSON.parse(readFileSync(receipt,'utf8'));
  if (prior.itemId===target.itemId && prior.sourceId===target.sourceId) target.lastTestTicks=prior.lastTestTicks;
}
const interrupted=process.env.NOIRA_INTERRUPTED_ATTEMPT;
if (interrupted) {
  if (!/^[a-f0-9]{32}$/.test(interrupted)) throw Error('Invalid interrupted attempt');
  const raw=JSON.parse(readFileSync(out+interrupted+'.json','utf8'));
  const ticks=interruptedPosition(raw,interrupted,category,selection);
  if (!ticks) throw Error('Interrupted session does not match');
  target.lastTestTicks=ticks;
}
const once = fixed+'.'+run;
writeFileSync(once,JSON.stringify(target),{flag:'wx'});
let activation;
try { activation = JSON.parse(script('Activate.ps1','-Port','1024','-Mode','remote','-Target',once)); }
finally { rmSync(once,{force:true}); }
const {trace,...app}=activation;
let lines = [];
const capture = new Promise(resolve=>execFile(out+'observer.exe',[String(app.pid),'natural'],
  {timeout:190000,maxBuffer:4000000},(error,stdout,stderr)=>resolve({
    error:error ? stderr.trim() || String(error.code) : null, data:stdout.trim().split(/\r?\n/)})));
try {
  // Include the second network open. This is a capture budget, not a seek SLA.
  const deadline = Date.now()+185000;
  while(Date.now()<deadline) {
    await delay(250);
    if (!existsSync(trace)) continue;
    lines = readFileSync(trace,'utf8').trim().split(/\r?\n/);
    if (lines.some(l=>/ (returned|[\w-]+-failed|missing-control|system-suspending)\b/.test(l))) break;
  }
} finally {
  rmSync(trace.replace(/\.log$/,'.target.json'),{force:true});
  if (integration) rmSync(trace.replace(/\.log$/,'.login'),{force:true});
  if (lines[0]?.endsWith(' cold-start')) script('StopFixture.ps1','-ProcessId',String(app.pid),'-Started',app.started);
}
const evidence = {run,category,selection,interrupted,...app,lines,observation:await capture};
writeFileSync(out+run+'.json',JSON.stringify(evidence));
const report = summarize(evidence);
if (lines.at(-1)?.endsWith(' returned')) {
  const replay = lines.findLast(l=>l.includes(' replay-clock '));
  const lastTestTicks = Number(replay ? replay.split(' ')[3] : lines.findLast(l=>l.includes(' metrics '))?.split(' ')[4]);
  if (lastTestTicks>0) writeFileSync(receipt,JSON.stringify({...target,lastTestTicks,run}));
}
console.log(JSON.stringify(report));
if (report.status!=='pass') process.exitCode = 1;
