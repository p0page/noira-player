import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { packageFiles, checkAttempt, digest, targetId } from './identity.mjs';
import { summarize, hdrEvidence, continuityLimits } from './remote-evidence.mjs';
import { assessDiagnostic, assessHighlights } from './evaluate.mjs';
import { recordSample } from './baseline.mjs';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';

export function command(root,bin,args,opts={}) {
  return execFileSync(bin,args,{cwd:root,encoding:'utf8',timeout:120000,stdio:'pipe',maxBuffer:8388608,...opts}).trim();
}

export function runFocusLogic(root,dir,record) {
  const web=join(root,'src','NoiraPlayer.Web');
  const audit=record('focus-architecture',()=>JSON.parse(command(web,process.execPath,
    ['-e',"import('./harness/focus-audit.mjs').then(m=>console.log(JSON.stringify(m.audit())))"])));
  const policy=record('focus-policy',()=>{
    const report=join(dir,'vitest.json');
    command(web,process.execPath,['node_modules/vitest/vitest.mjs','run','src/','--reporter=json','--outputFile='+report]);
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

export function runWeb(root,dir,outDir,record) {
  const web=join(root,'src','NoiraPlayer.Web');
  const run=(script,...args)=>command(web,process.execPath,['harness/'+script+'.mjs',...args],{timeout:210000});
  const layout=record('auth-layout',()=>{
    const result=JSON.parse(run('auth-layout',outDir,dir));
    if(![960,1280,1920,3840].every(width=>[true,false].every(isXbox=>
      result.results?.some(r=>r.ok && r.width===width && r.isXbox===isXbox)))) throw Error('Layout not verified');
    return {...result,status:'pass'};
  });
  const browser=record('focus-paths',()=>JSON.parse(run('focus-regression',outDir,dir)));
  const input=record('xbox-input',()=>{
    const receipts=run('xbox-input',outDir,dir);
    if(![960,1280,1920,3840].every(w=>receipts.includes('width: '+w)) ||
      receipts.match(/status: 'passed'/g)?.length!==4) throw Error('Missing Xbox viewport evidence');
    if(receipts.match(/gamepad-replay: 20 passed/g)?.length!==4) throw Error('Missing browser gamepad replay');
    return {status:'pass',environment:'browser-simulated-host',replayed:20,widths:[960,1280,1920,3840],
      replaySha256:digest(readFileSync(join(dir,'gamepad.json')))};
  });
  const details=record('details-layout',()=>{
    const receipts=run('details-layout',join(dir,'details'),'','',outDir);
    if(!receipts.includes('cast-return passed') || !receipts.includes('launch:') || !receipts.includes('evidence:')) throw Error('Missing details evidence');
    return {status:'pass'};
  });
  const results=[layout,browser,input,details];
  record('focus-web',()=>({status:results.some(x=>x.status==='fail')?'fail':
    results.every(x=>x.status==='pass')?'pass':'unverified',
    environment:'browser',validated:browser.validated===true}));
}

export function runTransport(root,dir,record) {
  record('focus-native',()=>{
    const replay=join(dir,'gamepad.json');
    const log=command(root,'dotnet',['test','tests/NoiraPlayer.Core.Tests/NoiraPlayer.Core.Tests.csproj',
      '--no-restore','--filter','FullyQualifiedName~GeneratedWireTests|FullyQualifiedName~PlaybackTransport|FullyQualifiedName~PlaybackMoreDrawer|FullyQualifiedName~ManualDirectStreamInputPolicy|FullyQualifiedName~PlaybackOverlay|FullyQualifiedName~Gamepad|FullyQualifiedName~InputRepeat|FullyQualifiedName~PlaybackSeekGesture|FullyQualifiedName~PlaybackSessionCoordinator|FullyQualifiedName~InputPaneLayoutTests',
      '--logger','console;verbosity=normal'],{env:{...process.env,DOTNET_CLI_UI_LANGUAGE:'en-US',VSLANG:'1033',NOIRA_GAMEPAD_REPLAY:replay}});
    const passed=Number(log.match(/Passed:\s*(\d+)/)?.[1]);
    if(!passed || !['PlaybackSeekGestureTests','PlaybackSessionCoordinatorTests','GeneratedWireTests','PlaybackTransportNavigationTests','PlaybackMoreDrawerFocusPolicyTests',
      'PlaybackOverlayLayoutTests','GamepadInputNormalizerTests','GamepadWebReplayTests',
      'GamepadWebInputSessionTests','InputPaneLayoutTests'].every(name=>log.includes(name))) throw Error('Missing native transport tests');
    const wire=readFileSync(replay);
    if(JSON.parse(wire).length!==20) throw Error('Missing gamepad wire evidence');
    return {status:'pass',environment:'native-policy',validated:true,passed,replaySha256:digest(wire)};
  });
}

export function runPlayback({root,dir,layout,files,plan,record,localOnly,build}) {
  function attempt(script,key,value,selection='') {
    const id=randomUUID().replaceAll('-','');
    let stdout;
    try { stdout=command(root,process.execPath,['tools/harness/'+script+'.mjs',value],
      {timeout:script==='remote'?210000:150000,env:{...process.env,NOIRA_ATTEMPT_ID:id,NOIRA_TARGET_ID:selection}}); }
    catch(error) {
      if(!error.stdout || error.status!==1) throw error;
      const rejected=JSON.parse(error.stdout);
      if(script==='remote'?!['unverified','fail'].includes(rejected.status):
        rejected.diagnostic!=='fail' && rejected.selfCheck!==false) throw error;
      stdout=error.stdout;
    }
    const report=JSON.parse(stdout);
    if(report.run!==id) throw Error('Invalid run');
    const raw=JSON.parse(readFileSync(join(dir,report.run+'.json')));
    checkAttempt(raw,report,key,value,files);
    if(selection && raw.selection!==selection) throw Error('Mismatched selection');
    if(JSON.stringify(packageFiles(layout))!==JSON.stringify(files)) throw Error('Package changed mid-run');
    return raw;
  }
  const ready=record('observer-build',()=>{
    for (const args of [['build-observer'],['build-observer','pq'],['test-bridge']]) {
      const [name,...rest]=args;
      command(root,'cmd.exe',['/d','/c','tools\\harness\\'+name+'.cmd',...rest]);
    }
    return {status:'pass'};
  });
  if(ready.status!=='pass') return;
  const deep=plan.level==='L3';
  let suspended=false;
  function interruption(raw,environment){
    if (!raw.lines.some(l=>l.endsWith(' system-suspending')) || raw.lines.some(l=>l.endsWith(' web-ready'))) return;
    suspended=true;
    return {status:'unverified',reason:'system-suspended-before-web-ready',environment,attempt:raw.run};
  }
  for(const scenario of ['navigation',...(deep?['freeze','mute','late']:[]),'normal',
    ...(plan.cases.includes('marked-av') || plan.cases.includes('seek') || plan.cases.includes('pause') ? ['controls'] : []),...(deep?['hdr']:[])]) {
    record('fixture-'+scenario,()=>{
      if(suspended) return {status:'unverified',reason:'system-suspended',attempted:false};
      const raw=attempt('fixture','scenario',scenario);
      const blocked=interruption(raw,'fixture');
      if(blocked) return blocked;
      const observed=assessDiagnostic(raw);
      const negative=['freeze','mute','late'].includes(scenario);
      const ok=negative ? raw.selfCheck===true : observed.diagnostic==='pass';
      const pq=scenario==='hdr' ? hdrEvidence(raw.lines)&&assessHighlights(raw.observation).verified : undefined;
      const returnKey=scenario==='navigation'?undefined:observed.stages.includes('return-focus') && observed.stages.includes('return-key');
      return {status:!ok || pq===false?'fail':returnKey===false?'unverified':'pass',scenario,environment:'fixture',attempt:raw.run,returnKey,
        injected:negative||scenario==='navigation',pq,resume:observed.resume,resumeToSampleMs:observed.resumeToSampleMs,
        switched:observed.switched,external:observed.external,failure:observed.failure};
    });
  }
  if(localOnly) return;
  for(const category of ['sdr','hdr']) {
    const name=category==='sdr'?'remote-base':'remote-hdr';
    if(!plan.cases.includes(name)) continue;
    record(name,()=>{
      if(suspended) return {status:'unverified',reason:'system-suspended',attempted:false};
      const path=join(root,'.private','harness',category+'-fixed.json');
      if(!existsSync(path)) return {status:'unverified',reason:'not-configured'};
      const target=JSON.parse(readFileSync(path));
      const raw=attempt('remote','category',category,targetId(target));
      const blocked=interruption(raw,'remote-emby');
      if(blocked) return blocked;
      const result=summarize(raw);
      const verified=result.status==='pass';
      const evidence={...result,attempt:result.run,environment:'remote-emby',actualPackage:true,
        detailPath:verified,internal:verified,external:verified,
        input:result.incomplete.includes('page-input')?'unverified':'page-handler'};
      if(result.status==='pass') {
        const profile=digest(JSON.stringify([hostname(),category,target.itemId,target.sourceId,result.stream,result.display]));
        const sample={run:result.run,environment:evidence.environment,actualPackage:true,detailPath:true,
          internal:true,external:true,build,normal:true,profile,revision:'remote-v1',values:{
          gap:Math.max(...result.segments.map(s=>s.maxGapMs)),drops:Math.max(...result.segments.map(s=>s.drops))}};
        evidence.performance=trackPerformance(dir,sample);
        if(evidence.performance.status==='fail') evidence.status='fail';
        if(['unverified','retest'].includes(evidence.performance.status)) evidence.status='unverified';
      }
      return evidence;
    });
  }
}

function trackPerformance(dir,sample) {
  return recordSample(join(dir,'baselines'),sample,{revision:sample.revision,repeats:3,limits:continuityLimits});
}
