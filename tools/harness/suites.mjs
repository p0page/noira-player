import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { availableParallelism } from 'node:os';
import { readdirSync, readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { assessDiagnostic } from './evaluate.mjs';
import { digest } from './identity.mjs';
import { routeTestsPresent } from './routes.mjs';
import { appCase, remoteSlots, localGroups, nativeMatrixSources } from './policy.mjs';

// Leave room for the fixture servers and DOM timers on small CI machines.
export const testWorkers = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
export const windowsNativeRequired = {status:'unverified',reason:'windows-native-toolchain-required'};

export function command(root,bin,args,opts={}) {
  return execFileSync(bin,args,{cwd:root,encoding:'utf8',timeout:120000,stdio:'pipe',maxBuffer:8388608,...opts}).trim();
}

export function runFocusLogic(root,dir,record) {
  const web=join(root,'src','NoiraPlayer.Web');
  const audit=record('focus-architecture',()=>JSON.parse(command(web,process.execPath,
    ['-e',"import('./harness/focus-audit.mjs').then(m=>console.log(JSON.stringify(m.audit())))"])));
  const policy=record('focus-policy',()=>{
    const report=join(dir,'vitest.json');
    // Bound concurrent DOM trees so large catalog fixtures cannot starve one another.
    command(web,process.execPath,['node_modules/vitest/vitest.mjs','run','src/','--maxWorkers='+testWorkers,
      '--reporter=json','--outputFile='+report],{timeout:240000});
    const results=JSON.parse(readFileSync(report));
    if(!results.success || !results.numPassedTests || results.numPendingTests ||
      !['App','App.focus','browseCache','playbackProgress','homeCatalog','transport','BrowseShell','entryPolicy','globalInputPolicy','regionNavigation','focusPolicy','focusViewport','focusComponents','HomePage','App.playback','hostInput'].every(name=>
        results.testResults.some(r=>r.name.replaceAll('\\','/').split('/').at(-1).startsWith(name+'.test.') && r.status==='passed')))
      throw Error('Missing Web focus unit evidence');
    const generated=results.testResults.find(r=>r.name.endsWith('regionNavigation.test.ts')).assertionResults;
    const seeds=generated.filter(r=>r.title.startsWith('all edges and walk seed ') && r.status==='passed').length;
    if(seeds!==64) throw Error('Incomplete generated rail graph');
    const handoffs=results.testResults.find(r=>r.name.endsWith('App.focus.test.tsx')).assertionResults;
    if(!['refresh','removal','library-error','favorites','search'].every(name=>
      handoffs.some(r=>r.title===name && r.status==='passed'))) throw Error('Missing route handoff regression');
    const pure=results.testResults.filter(r=>/[/\\](?:focus|navigation)[/\\].+\.test\.ts$/.test(r.name))
      .reduce((n,r)=>n+r.assertionResults.length,0);
    return {status:'pass',passed:results.numPassedTests,seeds,pure,routeHandoffs:handoffs.length,environment:'simulated-layout'};
  });
  const validated=audit.status==='pass' && policy.status==='pass';
  record('focus-logic',()=>({status:validated?'pass':'fail',environment:'logic',validated}));
}

export function runWeb(root,dir,outDir,record,cases,expectedReplay) {
  const web=join(root,'src','NoiraPlayer.Web');
  const run=(script,...args)=>command(web,process.execPath,['harness/'+script+'.mjs',...args],{timeout:210000});
  if(cases.includes('auth-layout')) record('auth-layout',()=>{
    const result=JSON.parse(run('auth-layout',outDir,dir));
    if(![960,1280,1920,3840].every(width=>[true,false].every(isXbox=>
      result.results?.some(r=>r.ok && r.width===width && r.isXbox===isXbox)))) throw Error('Layout not verified');
    return {...result,status:'pass'};
  });
  if(!cases.includes('focus-web')) return;
  const orbit=record('focus-orbit',()=>{
    run('orbit-surfaces','--check');
    return {status:'pass',environment:'browser',validated:true};
  });
  const browser=record('focus-paths',()=>JSON.parse(run('focus-regression',outDir,dir)));
  const input=record('xbox-input',()=>{
    const replay=join(dir,'gamepad.json');
    if(!expectedReplay||digest(readFileSync(replay))!==expectedReplay) throw Error('Unbound controller replay');
    const receipts=run('xbox-input',outDir,dir);
    if(digest(readFileSync(replay))!==expectedReplay) throw Error('Changed controller replay');
    if(![960,1280,1920,3840].every(w=>receipts.includes('width: '+w)) ||
      receipts.match(/status: 'passed'/g)?.length!==4) throw Error('Missing Xbox viewport evidence');
    if(receipts.match(/gamepad-replay: 20 passed/g)?.length!==4) throw Error('Missing browser gamepad replay');
    return {status:'pass',environment:'browser-simulated-host',replayed:20,widths:[960,1280,1920,3840],
      replaySha256:expectedReplay};
  });
  const details=record('details-layout',()=>{
    const receipts=run('details-layout',join(dir,'details'),'','',outDir);
    if(!receipts.includes('cast-return passed') || !receipts.includes('launch:') || !receipts.includes('evidence:')) throw Error('Missing details evidence');
    return {status:'pass'};
  });
  const results=[orbit,browser,input,details];
  record('focus-web',()=>({status:results.some(x=>x.status==='fail')?'fail':
    results.every(x=>x.status==='pass')?'pass':'unverified',
    environment:'browser',validated:browser.validated===true}));
}

const offline={status:'pass',validated:true,environment:'offline'};
const transportFilter='FullyQualifiedName~GeneratedWireTests|FullyQualifiedName~PlaybackTransport|FullyQualifiedName~PlaybackMoreDrawer|FullyQualifiedName~ManualDirectStreamInputPolicy|FullyQualifiedName~PlaybackOverlay|FullyQualifiedName~Gamepad|FullyQualifiedName~InputRepeat|FullyQualifiedName~PlaybackSeekGesture|FullyQualifiedName~PlaybackSessionCoordinator|FullyQualifiedName~InputPaneLayoutTests';

// Share one .NET execution and its generated controller replay between the
// full suite and the narrower focus check. No second pass in a full run.
export function runCore(root,dir,cases,record) {
  const has=name=>cases.includes(name);
  const full=has('core-dotnet');
  if(full||has('focus-native')) {
    const replay=join(dir,'gamepad.json');
    const test=()=>{
      const log=command(root,'dotnet',['test','tests/NoiraPlayer.Core.Tests/NoiraPlayer.Core.Tests.csproj',
        '--no-restore',...(full?['-c','Release']:['--filter',transportFilter]),
        '--logger','console;verbosity=normal'],{timeout:240000,env:{...process.env,
          DOTNET_CLI_UI_LANGUAGE:'en-US',VSLANG:'1033',NOIRA_GAMEPAD_REPLAY:replay}});
      const passed=Number(log.match(/Passed:\s*(\d+)/)?.[1]);
      const required=['PlaybackSeekGestureTests','PlaybackSessionCoordinatorTests','GeneratedWireTests',
        'PlaybackTransportNavigationTests','PlaybackMoreDrawerFocusPolicyTests','PlaybackOverlayLayoutTests',
        'GamepadInputNormalizerTests','GamepadWebReplayTests','GamepadWebInputSessionTests','InputPaneLayoutTests'];
      if(full) required.push('PlaybackEventsTests','SessionIsolationTests');
      if(!passed||/Skipped:\s*[1-9]/.test(log)||!required.every(name=>log.includes(name))) throw Error('Incomplete .NET evidence');
      const wire=readFileSync(replay);
      if(JSON.parse(wire).length!==20) throw Error('Missing gamepad wire evidence');
      return {...offline,passed,replaySha256:digest(wire),routeTests:full&&routeTestsPresent(log)};
    };
    const all=full?record('core-dotnet',test):null;
    if(has('focus-native')) record('focus-native',()=>{
      const {status,passed,replaySha256}=all??test();
      return {status,environment:'native-policy',validated:status==='pass',passed,replaySha256};
    });
  }
  if(has('web-types')) record('web-types',()=>{
    command(join(root,'src/NoiraPlayer.Web'),process.execPath,['node_modules/typescript/bin/tsc','--noEmit']);
    return {...offline};
  });
  if(has('core-tools')) record('core-tools',()=>{
    const specs=readdirSync(join(root,'tools')).filter(f=>f.endsWith('.tests.ps1')).sort();
    specs.push('Test-NoiraStoreIdentity.ps1');
    for(const file of specs) command(root,'pwsh',['-NoProfile','-NonInteractive','-File','tools/'+file]);
    return {...offline,specs};
  });
  if(has('core-units')) record('core-units',()=>{
    if(process.platform!=='win32') return windowsNativeRequired;
    const body=command(root,'pwsh.exe',['-NoProfile','-NonInteractive','-File',
      'tools/quality-run/run-playback-core-checks.ps1','-Mode','Units'],{timeout:900000});
    const {scope,mode,status,native,scripts,results}=JSON.parse(body);
    const expected=readdirSync(join(root,'tests/NoiraPlayer.Native.Tests')).filter(file=>file.endsWith('Tests.cpp')&&
      !nativeMatrixSources.includes(file));
    const tools=readdirSync(join(root,'tools/quality-run')).filter(file=>file.endsWith('.tests.ps1'));
    tools.push('run-playback-quality-cli-smoke-test.ps1');
    if(scope!=='playback-core'||mode!=='Units'||status!=='pass'||native!==expected.length||scripts!==tools.length||
      !Array.isArray(results)||results.some(r=>r.exitCode!==0)||
      ![...expected,...tools].every(name=>results.filter(r=>r.name===name).length===1))
      throw Error('Incomplete native or playback tool test receipt');
    return {...offline,native,scripts,results};
  });
}

function buildObserver(root,record){
  return record('observer-build',()=>{
    for(const args of [[],['pq']]) command(root,'cmd.exe',['/d','/c','tools\\harness\\build-observer.cmd',...args]);
    return {status:'pass'};
  }).status==='pass';
}

export function runFixtures(root,dir,cases,record) {
  const preflight=record('fixture-prerequisites',()=>{
    try {
      command(root,'pwsh.exe',['-NoProfile','-Command',
        '. ./tools/harness/integration/FixturePackage.ps1; Assert-FixtureLoopback (Get-FixturePackage)']);
      return {status:'pass'};
    } catch { return {status:'unverified',reason:'debug-loopback-unavailable'}; }
  });
  if(preflight.status!=='pass'||!buildObserver(root,record)) return;
  for(const name of cases) record(name,()=>{
    const scenario=name.slice('fixture-'.length), attempt=randomUUID().replaceAll('-','');
    const receipt=JSON.parse(command(root,process.execPath,['tools/harness/fixture.mjs',scenario],
      {timeout:150000,env:{...process.env,NOIRA_ATTEMPT_ID:attempt}}));
    const raw=JSON.parse(readFileSync(join(dir,attempt+'.json')));
    if(receipt.run!==attempt||raw.run!==attempt||raw.scenario!==scenario||raw.pid!==receipt.pid||
       !raw.files?.length || !raw.version) throw Error('Unbound fixture result');
    const negative=['freeze','mute','late'].includes(scenario);
    const result=assessDiagnostic(raw);
    const validated=negative?raw.selfCheck===true:result.diagnostic==='pass'&&(scenario!=='hdr'||raw.hdr10);
    return {attempt,environment:'debug-fixture',status:validated?'pass':'fail',validated,negative,
      buildFiles:digest(JSON.stringify(raw.files)),stages:result.stages};
  });
}

export async function runPlayback({root,dir,pkg,plan,record,localOnly,qa,account}) {
  const {exercise}=await import('./remote.mjs');
  const switchRoute=plan.cases.includes('playback-route');
  const run=options=>exercise({root,dir,pkg,account,...options});
  if(plan.cases.includes('routes-ui')) {
    const result=await run({scenario:'routes'});
    record('routes-ui',()=>result);
    if(result.status!=='pass'&&!['missing-alternate','missing-qa-primary'].includes(result.reason)) return;
  }
  if(!plan.cases.some(name=>appCase(name)&&name!=='routes-ui')) return;
  if(!buildObserver(root,record)) return;
  const attempts={};
  for(const [name,category] of Object.entries(remoteSlots)){
    const selected=plan.cases.includes(name),route=switchRoute&&category==='sdr';
    if(!selected&&!route) continue;
    const result=!qa||localOnly?{status:'unverified',reason:'explicit-qa-target-required'}:
      await run({category,switchRoute:route});
    if(selected) {
      record(name,()=>result);
      if(result.status==='pass') attempts[name]=result.attempt;
    }
    if(route) record('playback-route',()=>{
      if(result.status!=='pass') return result;
      return {...result,...(result.route??{status:'unverified',reason:'missing-alternate'})};
    });
    if(result.restorePending||result.reason==='restore-failed') return;
  }
  if(plan.cases.includes('codec-matrix')) record('codec-matrix',()=>{
    const validated=Object.keys(remoteSlots).every(key=>attempts[key]);
    return {status:validated?'pass':'unverified',validated,attempts};
  });
  for (const [scenario,names] of Object.entries(localGroups)) {
    const chosen=names.filter(name=>plan.cases.includes(name));
    if(!chosen.length) continue;
    const {results,...base}=await run({category:scenario==='pq'?'hdr':'sdr',scenario});
    for(const name of chosen) record(name,()=>results?.[name]?{...base,...results[name]}:
      base.status==='pass'?{status:'unverified',reason:'missing-local-assertion'}:base);
    if(base.restorePending||base.reason==='restore-failed') return;
  }
}
