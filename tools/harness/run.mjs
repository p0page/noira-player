import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { select, gate } from './policy.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const dir=join(root,'artifacts','harness');
const run=randomUUID();
const flags=process.argv.slice(2);
const exec=(bin,args,opts={})=>execFileSync(bin,args,{cwd:root,encoding:'utf8',timeout:90000,...opts}).trim();
const changed = ['diff --name-only HEAD -z','ls-files --others --exclude-standard -z']
  .flatMap(args=>exec('git',args.split(' ')).split('\0').filter(Boolean));
const plan=select(changed);
if (flags.includes('--plan')) {
  console.log(JSON.stringify(plan)); process.exit(0);
}
mkdirSync(dir,{recursive:true});
const checks=[], evidence=[], remote=[];
let stage='preflight', build='', failed=false;
try {
  const layout=exec('pwsh.exe',['-NoProfile','-Command','(Get-AppxPackage NoiraPlayer.App).InstallLocation']);
  if (!layout) throw Error('Missing installed package');
  build=createHash('sha256').update(readFileSync(join(layout,'NoiraPlayer.App.exe'))).digest('hex').toUpperCase();
  stage='detector-tests';
  exec(process.execPath,['--test','tools/harness/evaluate.test.mjs','tools/harness/policy.test.mjs','tools/harness/remote-evidence.test.mjs']);
  stage='auth-layout';
  const web=join(root,'src','NoiraPlayer.Web');
  const layoutResult=JSON.parse(exec(process.execPath,['harness/auth-layout.mjs',join(layout,'WebCode'),join(dir,run)],{cwd:web}));
  checks.push(layoutResult);
  evidence.push({run,build,case:stage,status:'pass',evidence:true});
  stage='observer-build';
  exec('cmd.exe',['/d','/c','tools\\harness\\build-observer.cmd']);
  exec('cmd.exe',['/d','/c','tools\\harness\\build-observer.cmd','pq']);
  exec('cmd.exe',['/d','/c','tools\\harness\\test-bridge.cmd']);
  const full=flags.includes('--full') || changed.some(p=>p.includes('harness/') || p.endsWith('HarnessSession.cs'));
  const scenarios=full?['navigation','freeze','mute','late','normal']:['navigation','normal'];
  if (full || plan.cases.includes('hdr')) scenarios.push('hdr');
  for (const scenario of scenarios) {
    stage=scenario;
    let stdout;
    try { stdout=exec(process.execPath,['tools/harness/fixture.mjs',scenario]); }
    catch (err) {
      failed=true;
      if (!err.stdout) { checks.push({stage,status:'fail',exit:err.status??null}); continue; }
      stdout=err.stdout;
    }
    const result=JSON.parse(stdout);
    const raw=JSON.parse(readFileSync(join(dir,result.run+'.json')));
    if (raw.hashes[0]!==build || raw.run!==result.run || raw.scenario!==scenario) throw Error('Stale evidence');
    checks.push(result);
  }
} catch (err) {
  failed=true;
  checks.push({stage,status:'fail',exit:err.status??null});
  if (err.stdout) {
    try { checks.push(JSON.parse(err.stdout)); } catch { /* no unfiltered subprocess output */ }
  }
}
// A local regression must not prevent collection of independent remote evidence.
// Never discover or rotate titles here. A fixed slot is provisioned explicitly.
if (build && !flags.includes('--local-only') && (flags.includes('--full') || plan.cases.includes('remote-base'))) {
  const slots=flags.includes('--full') || plan.cases.includes('hdr') ? ['sdr','hdr'] : ['sdr'];
  for (const slot of slots) {
    if (!existsSync(join(root,'.private','harness',slot+'-fixed.json'))) {
      remote.push({category:slot,status:'unverified',reason:'not-configured'});
      continue;
    }
    try {
      let stdout;
      try { stdout=exec(process.execPath,['tools/harness/remote.mjs',slot],{timeout:140000}); }
      catch(err) { if (!err.stdout) throw err; stdout=err.stdout; }
      const report=JSON.parse(stdout);
      if (!/^[0-9a-f]{32}$/.test(report.run)) throw Error('Invalid run');
      const raw=JSON.parse(readFileSync(join(dir,report.run+'.json')));
      if(raw.hashes[0]!==build || raw.run!==report.run || raw.category!==slot) throw Error('Stale evidence');
      remote.push(report);
      if (report.status==='fail') failed=true;
      if (slot==='sdr' && report.status==='pass') evidence.push({case:'remote-base',run,build,
        status:'pass',environment:'remote-emby',actualPackage:true,detailPath:true,internal:true,external:true,evidence:report.run});
    } catch {
      remote.push({category:slot,status:'unverified',reason:'runner-error'});
      failed=true;
    }
  }
}
const verdict=gate(plan,evidence,build,run);
const result={run,build,plan,checks,diagnostic:failed?'fail':'pass',
  acceptance:failed?'fail':verdict.status,missing:verdict.missing,
  remote,
  xbox:'unverified'};
writeFileSync(join(dir,run+'.json'),JSON.stringify(result,null,2));
console.log(JSON.stringify(result));
process.exitCode=failed?1:result.acceptance==='pass'?0:2;
