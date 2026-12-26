import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const core='tests/NoiraPlayer.Core.Tests', probe=core+'/RouteProbe';
const suites=['Storage.SessionRecoveryTests','Storage.SessionIsolationTests','GeneratedWireTests','PlaybackOrchestratorTests'];
const required=[
  'First_login_accepts_the_omitted_save_only_flag',
  'MissingIdentityRequiresExactDestinationAndNeverOverridesKnownConflict',
  'OverlapIsBoundByRequestTicketsNotByATimeWindow',
  'Reopening_on_another_route_uses_fresh_sources_and_preserves_choices'
];

// Derive evidence from a strict, ordered transcript. Never pass child output through to the report.
export function routeEvidence({status,stdout},live,count) {
  const indices=Array.from({length:count-1},(_,i)=>i+1);
  const expected=['first-login',...indices.map(i=>'add-'+i),...indices.map(i=>'select-'+i),
    'select-0',...(live?[]:['reject','expiry','renew','legacy-route','logout','isolated-expiry'])];
  const lines=(stdout||'').trim().split(/\r?\n/);
  let n=0;
  while(n<expected.length && lines[n]===expected[n]) n++;
  const validated=status===0 && n===expected.length && lines.length===n && count>=2;
  const category=lines[n]?.split(' ')[1];
  const known=!validated && expected[n] && lines[n]==='failed-'+expected[n]+' '+category &&
    ['tls','timeout','identity','denied','expired','redirect','unavailable'].includes(category);
  return {...(known?{category}:{}),status:validated?'pass':'fail',validated,routeCount:count,completed:expected.slice(0,n),
    ...(validated&&!live?{migratedRoute:true,isolatedExpiry:true}:{}),
    ...(validated ? {} : {reason:'route-probe-'+(expected[n]??'exit'),...(live ? {} : {cleanup:lines.at(-1)==='cleanup'})})};
}

export function routeTestsPresent(log) {
  return required.every(name=>log.includes(name));
}

export function runRoutes(root,folder,record,{qa,account,cases,coreReport}) {
  const env={...process.env,DOTNET_CLI_TELEMETRY_OPTOUT:'1',DOTNET_CLI_UI_LANGUAGE:'en-US',VSLANG:'1033',DOTNET_NOLOGO:'1'};
  const dotnet=(args,input)=>spawnSync('dotnet',args,{cwd:root,env,encoding:'utf8',input,
    stdio:'pipe',windowsHide:true,timeout:180000,maxBuffer:8388608});
  const release=['-c','Release','--disable-build-servers','-p:NuGetAudit=false'];
  let built;
  function run(live) {
    const invalid=reason=>({status:'fail',validated:false,reason});
    if(live && (!qa || !account?.username || !account?.password || !(account.lines instanceof Map) || !account.lines.has('main') || account.lines.size<2))
      return {status:'unverified',validated:false,reason:'requires-qa-main-and-alternate'};
    let corePassed;
    if(!live && coreReport) {
      if(coreReport.status!=='pass'||!coreReport.routeTests) return invalid('route-core-tests');
    } else if(!live) {
      const tests=dotnet(['test',core+'/NoiraPlayer.Core.Tests.csproj',...release,'--filter',
        suites.map(s=>'FullyQualifiedName~'+s).join('|'),'--logger','console;verbosity=normal']);
      const log=tests.stdout||'';
      corePassed=Number(log.match(/Passed:\s*(\d+)/)?.[1]);
      if(tests.status!==0 || !(corePassed>=96) || log.includes('Skipped:') || !routeTestsPresent(log))
        return invalid('route-core-tests');
    }
    built??=dotnet(['build',probe+'/RouteProbe.csproj',...release,'--verbosity','quiet']).status===0;
    if(!built) return invalid('route-probe-build');
    // Only the probe receives credentials. No URLs, aliases or secrets in arguments, logs or artifacts.
    const input=live ? JSON.stringify({username:account.username,password:account.password,urls:[account.lines.get('main'),
      ...[...account.lines].filter(([name])=>name!=='main').map(([,url])=>url)]}) : undefined;
    const result=dotnet([probe+'/bin/Release/net10.0/NoiraPlayer.Core.Tests.dll',live?'live':'loopback'],input);
    return {...routeEvidence(result,live,live ? account.lines.size : 5),corePassed};
  }
  for(const [name,live] of [['routes-bridge',false],['routes-live',true]]) {
    if(cases.includes(name)) record(name,()=>{
      const evidence={environment:live?'bridge-live':'bridge-loopback',...run(live),...(!live&&coreReport?{coreCase:'core-dotnet'}:{})};
      writeFileSync(join(folder,name+'.json'),JSON.stringify(evidence,null,2));
      return evidence;
    });
  }
}
