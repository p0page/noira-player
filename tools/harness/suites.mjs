import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { readFileSync, existsSync } from 'node:fs';
import { packageFiles, checkAttempt, digest, targetId } from './identity.mjs';
import { summarize, windowEvidence, hdrEvidence, continuityLimits } from './remote-evidence.mjs';
import { assessDiagnostic, assessHighlights } from './evaluate.mjs';
import { recordSample } from './baseline.mjs';
import { randomUUID } from 'node:crypto';
import { remoteSlots, localGroups } from './policy.mjs';
import { assessAppMovie } from './app-movies.mjs';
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

export function runWeb(root,dir,outDir,record,cases) {
  const web=join(root,'src','NoiraPlayer.Web');
  const run=(script,...args)=>command(web,process.execPath,['harness/'+script+'.mjs',...args],{timeout:210000});
  if(cases.includes('auth-layout')) record('auth-layout',()=>{
    const result=JSON.parse(run('auth-layout',outDir,dir));
    if(![960,1280,1920,3840].every(width=>[true,false].every(isXbox=>
      result.results?.some(r=>r.ok && r.width===width && r.isXbox===isXbox)))) throw Error('Layout not verified');
    return {...result,status:'pass'};
  });
  if(!cases.includes('focus-web')) return;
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
  const results=[browser,input,details];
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

export function runPlayback({root,dir,layout,files,plan,record,localOnly,build,qa,account}) {
  const switchRoute=plan.cases.includes('playback-route');
  const alternate=switchRoute && account ? [...account.lines].find(([alias])=>alias!=='main')?.[1] : undefined;
  function attempt(script,key,value,selection='') {
    const id=randomUUID().replaceAll('-','');
    let stdout;
    const useQa=qa && script==='remote' && key==='category';
    const env={...process.env,NOIRA_ATTEMPT_ID:id,NOIRA_TARGET_ID:selection};
    delete env.NOIRA_INTEGRATION_LAB;
    delete env.NOIRA_QA_CONFIG;
    try { stdout=command(root,process.execPath,['tools/harness/'+script+'.mjs',value,...(useQa?['--qa']:[])],
      {timeout:value==='soak'?950000:key==='scenario'&&script==='remote'?420000:script==='remote'?220000:150000,env,
        stdio:'pipe',input:useQa?JSON.stringify({run:id,username:account.username,password:account.password,serverUrl:account.lines.get('main'),alternate:value==='sdr'?alternate:undefined}):undefined}); }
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
  if(!['case','module'].includes(plan.level)) for(const scenario of ['navigation',...(deep?['freeze','mute','late']:[]),'normal',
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
  for (const [scenario,names] of Object.entries(localGroups)) {
    const chosen=names.filter(name=>plan.cases.includes(name));
    if(!chosen.length) continue;
    let results;
    for (const name of chosen) record(name,()=>{
      if(suspended) return {status:'unverified',reason:'system-suspended'};
      if(!existsSync(join(root,'.private','emby','lab.local.json')))
        return {status:'unverified',reason:'local-emby-not-configured'};
      if(!results){
        results={}; // Never retry a failed attempt under a second case name.
        const raw=attempt('remote','scenario',scenario);
        if(!interruption(raw,'local-emby')) results=assessAppMovie(raw);
      }
      return results[name]??{status:'unverified',reason:'missing-local-playback-evidence'};
    });
  }
  const attempts={};
  for(const [name,category] of Object.entries(remoteSlots)) {
    const selected=plan.cases.includes(name);
    const route=switchRoute && category==='sdr';
    if(!selected && !route) continue;
    let roundTrip=false;
    const playback=record(selected?name:'playback-route',()=>{
      if(suspended) return {status:'unverified',reason:'system-suspended',attempted:false};
      if(localOnly) return {status:'unverified',reason:'local-only',attempted:false};
      if(!selected && !alternate) return {status:'unverified',reason:'missing-alternate',attempted:false};
      if(qa&&!account?.lines.has('main')) return {status:'unverified',reason:'missing-main',attempted:false};
      const path=join(root,'.private','harness',category+'-fixed.json');
      if(!existsSync(path)) return {status:'unverified',reason:'not-configured'};
      let target;
      try { target=JSON.parse(readFileSync(path)); }
      catch { return {status:'unverified',reason:'invalid-selection'}; }
      const selection=targetId(target,qa ? {serverUrl:account.lines.get('main'),username:account.username} : undefined);
      const raw=attempt('remote','category',category,selection);
      const blocked=interruption(raw,'remote-emby');
      if(blocked) return blocked;
      if(qa&&!raw.lines.some(l=>l.endsWith(' qa-authenticated'))) return {status:'fail',reason:'qa-login-not-observed'};
      const result=summarize(raw);
      if(route) roundTrip=verifyRoundTrip(raw);
      const verified=result.status==='pass';
      const evidence={...result,attempt:result.run,environment:'remote-emby',actualPackage:true,
        detailPath:verified,internal:verified,external:verified,
        input:result.incomplete.includes('page-input')?'unverified':'page-handler'};
      if(result.status==='pass') {
        const context=[hostname(),category,selection,result.stream,result.display];
        if(raw.confirmedStartTicks) context.push(raw.confirmedStartTicks);
        const profile=digest(JSON.stringify(context));
        const sample={run:result.run,environment:evidence.environment,actualPackage:true,detailPath:true,
          internal:true,external:true,build,normal:true,profile,revision:'remote-v1',values:{
          gap:Math.max(...result.segments.map(s=>s.maxGapMs)),drops:Math.max(...result.segments.map(s=>s.drops))}};
        evidence.performance=trackPerformance(dir,sample);
        if(evidence.performance.status==='fail') evidence.status='fail';
        if(['unverified','retest'].includes(evidence.performance.status)) evidence.status='unverified';
      }
      if(evidence.status==='pass') attempts[name]=raw.run;
      if(!selected) return {...evidence,roundTrip,status:evidence.status==='pass'&&!roundTrip?'fail':evidence.status};
      return evidence;
    });
    if(selected && route) record('playback-route',()=>({
      ...playback,roundTrip,status:!alternate?'unverified':playback.status==='pass'&&!roundTrip?'fail':playback.status,
      ...(!alternate?{reason:'missing-alternate'}:{})
    }));
  }
  if(plan.cases.includes('codec-matrix')) record('codec-matrix',()=>{
    const validated=Object.keys(remoteSlots).every(key=>attempts[key]);
    return {status:validated?'pass':'unverified',validated,attempts};
  });
}

function trackPerformance(dir,sample) {
  return recordSample(join(dir,'baselines'),sample,{revision:sample.revision,repeats:3,limits:continuityLimits});
}

export function verifyRoundTrip({lines,observation}) {
  if(!lines.some(l=>l.endsWith(' route-added')) || !observation?.data || observation.error) return false;
  // A bad resume position and the resulting decoder clock can agree. Bound
  // both handoffs against the old stream's last observed 1x audio clock.
  const replay=lines.findLastIndex(l=>l.includes(' replay-clock '));
  if(replay<0 || lines.slice(0,replay).some(l=>/ (route-open|route-verified) /.test(l))) return false;
  const anchor=lines[replay].split(' ');
  if(anchor.length!==5 || !Number.isSafeInteger(+anchor[0]) || !Number.isSafeInteger(+anchor[3]) || +anchor[3]<=0) return false;
  const rows=lines.filter(l=>/ (route-open|route-verified) /.test(l)).map(l=>l.split(' '));
  return rows.length===4 && ['outbound','home'].every((name,i)=>{
    const previous=i===0?anchor:rows[1],start=rows[2*i],end=rows[2*i+1];
    const switchMs=start[0]-previous[0],playMs=end[0]-start[0];
    const resumeDelta=start[3]-previous[3],advance=end[3]-start[4];
    if(start.length!==5 || end.length!==4 || start[1]!=='route-open'||end[1]!=='route-verified'||
       start[2]!==name||end[2]!==name ||
       ![start[0],start[3],start[4],end[0],end[3]].every(x=>Number.isSafeInteger(+x) && +x>0) ||
       switchMs<=0 || playMs<2000 || resumeDelta < -2_000_000 || resumeDelta > switchMs*10_000+2_000_000 ||
       Math.abs(start[4]-start[3])>20_000_000 || advance<=0 || advance>playMs*10_000+20_000_000 ||
       +end[3]<=+previous[3]) return false;
    const window=windowEvidence(observation.data,+start[0],+end[0]);
    return window.changes>=10 && window.videoGapMs<250 && window.audibleMs>=100;
  });
}
