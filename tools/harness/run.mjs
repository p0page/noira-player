import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performanceCases,runPerformance } from './performance.mjs';
import { select, gate, requestedScope, appCase, previewRequirements, fixtures } from './policy.mjs';
import { digest, packageFiles, matchesWeb, verifyRelease } from './identity.mjs';
import { runNative } from './native.mjs';
import { runLab, labOptions } from './emby-lab.mjs';
import { report as labReport } from './emby-report.mjs';
import { reviewSources } from './ffmpeg-sources.mjs';
import { runStoreEngine } from './store-engine.mjs';
import { verifyStorePages } from './store-pages.mjs';
import { verifyListing } from './store-listing.mjs';
import { testWorkers, windowsNativeRequired, command, runFocusLogic, runWeb, runCore, runPlayback, runFixtures } from './suites.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const dir=join(root,'artifacts','harness');
const run=randomUUID(), folder=join(dir,run);
const {module,single,qa,flags:args}=requestedScope(process.argv.slice(2));
const versions=args.filter(x=>x.startsWith('--store-version='));
const options=args.filter(x=>x.startsWith('--lab-'));
const flags=args.filter(x=>!versions.includes(x) && !options.includes(x));
const version=versions[0]?.slice('--store-version='.length);
if(versions.length && (versions.length!==1 || !flags.includes('--partner-identity') ||
    !/^\d+\.\d+\.\d+\.0$/.test(version))) throw Error('Invalid Store version argument');
const lab=flags.includes('--emby-lab');
const perf=flags.includes('--perf'),update=flags.includes('--update-baseline');
if(update&&!perf || perf&&flags.some(f=>['--store','--emby-lab','--local-only'].includes(f)))
  throw Error('Conflicting performance options');
if(options.length && !lab) throw Error('Lab options require --emby-lab');
const experiment=labOptions(options);
if(flags.some(x=>!['--perf','--update-baseline','--emby-lab','--full','--plan','--local-only','--store','--fetch-sources','--check-pages','--partner-identity'].includes(x)) ||
    (flags.includes('--partner-identity') && !flags.includes('--store')) ||
    ((flags.includes('--fetch-sources') || flags.includes('--check-pages')) && (!flags.includes('--store') || flags.includes('--local-only'))) ||
    flags.filter(x=>['--emby-lab','--full','--store'].includes(x)).length>1) throw Error('Invalid harness arguments');
const store=flags.includes('--store');
const native=module==='native' || single==='native-matrix' || lab;
const git=(...args)=>command(root,'git',args);
const head=git('rev-parse','HEAD');
const paths=(verb,...args)=>git(verb,'-z',...args).split('\0').filter(Boolean);
const dirty=[...paths('diff','--name-only','HEAD'),...paths('ls-files','--others','--exclude-standard')];
const changed=dirty.length?dirty:paths('diff-tree','--root','--no-commit-id','--name-only','-r','HEAD');
const plan=store?{level:'store',cases:['session-isolation','media-transport','store-package','store-listing','store-engine','store-upstream-inputs',...(flags.includes('--check-pages')?['store-pages']:[]),'store-submission'],uncertain:false}:
  select(changed,{full:flags.includes('--full'),lab,module,single,qa});
if(perf){
  const ids=!single&&!module&&!qa&&!flags.includes('--full')?['focus-web']:performanceCases(plan.cases);
  if(!ids.length||single&&!ids.includes(single)||qa&&!ids.some(appCase))
    throw Error('No comparable performance workload for this selection');
  Object.assign(plan,{level:'performance',cases:ids,repeats:3,updateBaseline:update});
}
const hasApp=plan.cases.some(appCase);
const hasFixtures=plan.cases.some(c=>fixtures.includes(c));
const web=store||plan.cases.some(c=>['web-types','focus-logic','focus-web','auth-layout'].includes(c)) || hasApp;
const localOnly=flags.includes('--local-only');
const partial=module||single;
const target=hasApp?'Release':undefined;
if(hasApp || qa) plan.target={package:target,account:qa?'qa':undefined,
  platform:hasApp?'windows':undefined,updatesProgress:hasApp&&qa&&!localOnly&&plan.cases.some(c=>c.startsWith('remote-')||c==='playback-route')};
if(localOnly && single?.startsWith('remote-')) throw Error('Remote case requires network access');
if(lab) plan.experiment=experiment;
if(hasFixtures) plan.target={platform:'windows',package:'Debug',updatesProgress:false};
if(flags.includes('--plan')) {
  const requirements=previewRequirements(plan,{qa,localOnly,exists:file=>existsSync(join(root,file)),
    hasConfig:()=>existsSync(process.env.NOIRA_QA_CONFIG || join(root,'.private','emby-qa.json'))});
  console.log(JSON.stringify({...plan,requirements}));
  process.exit(0);
}
if(perf){
  mkdirSync(folder,{recursive:true});
  const result={run,scope:'performance',plan,acceptance:'unverified',
    ...runPerformance({root,directory:dir,run,cases:plan.cases,argv:process.argv.slice(2),update})};
  writeFileSync(join(dir,run+'.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result));
  process.exitCode=result.status==='pass'?0:result.status==='fail'?1:2;
} else await runChecks();

async function runChecks() {
  mkdirSync(folder,{recursive:true});
  function sourceId(){
    const roots=native ? ['src/NoiraPlayer.Native','src/NoiraPlayer.Core','src/NoiraPlayer.Quality','tests/NoiraPlayer.Native.Tests',
      'tools/quality-run','tools/NoiraPlayer.PlaybackQuality.*','tools/harness'] : ['src','tests','tools'];
    const files=paths('ls-files','-co','--exclude-standard','--',...roots,'contracts','tools/contracts','Directory.Build.props')
      .filter(file=>!file.endsWith('.md'));
    if(!files.includes('tools/harness/native.mjs') || !files.some(f=>f.startsWith('src/NoiraPlayer.Core/')) ||
      files.some(f=>/[\r\n]/.test(f))) throw Error('Source inventory unavailable');
    return digest(JSON.stringify([git('rev-parse','HEAD'),files.sort().map(f=>[f,existsSync(join(root,f))?digest(readFileSync(join(root,f))):null])]));
  }
  const source=sourceId(), checks=[];
  let build=source,pkg,files;
  const record=(name,action)=>{
    console.error('['+name+']');
    let result;
    try { result=action(); }
    catch(error) {
      result={status:'fail',exit:error.status??null,
        reason:error.status==null?error.message.slice(0,240):'runner-error'};
      if(/^(core-|web-types|auth-layout|focus-|xbox-input|details-layout|detector-tests|store-package|store-engine|store-listing|media-transport)/.test(name)){
        writeFileSync(join(folder,name+'.log'),String(error.stdout??'')+String(error.stderr??error.stack));
      }
    }
    const row={run,build,...result,case:name};
    if (row.status==='pass') row.evidence=digest(JSON.stringify(row));
    checks.push(row);
    writeFileSync(join(folder,'progress.json'),JSON.stringify({run,source,checks},null,2));
    return row;
  };
  const contracts=record('contracts',()=>{
    command(root,process.execPath,['tools/contracts/run.mjs','check',...(web ? ['--web'] : [])]);
    return {status:'pass',environment:'offline'};
  });
  if(contracts.status!=='pass') return finish();
  if(store) record('store-identity',()=>{
    command(root,'pwsh.exe',['-NoProfile','-NonInteractive','-File','tools/Test-NoiraStoreIdentity.ps1']);
    return {status:'pass',environment:'offline'};
  });
  if(store) record('session-isolation',()=>{
    const log=command(root,'dotnet',['test','tests/NoiraPlayer.Core.Tests/NoiraPlayer.Core.Tests.csproj',
      '-c','Release','--filter','FullyQualifiedName~Storage.SessionIsolationTests','--logger','console;verbosity=normal'],
      {env:{...process.env,DOTNET_CLI_UI_LANGUAGE:'en-US',VSLANG:'1033'}});
    const passed=Number(log.match(/Passed:\s*(\d+)/)?.[1]);
    if (!(passed>=11) || !log.includes('Explicit_HTTP_session_cannot_be_reused_for_HTTPS') || log.includes('Skipped:'))
      throw Error('Missing Release session isolation coverage');
    return {status:'pass',environment:'release-fake-vault',passed};
  });
  if(store || plan.cases.includes('native-matrix')) {
    record('media-transport',()=>{
      if(process.platform!=='win32') return windowsNativeRequired;
      const output=command(root,'pwsh.exe',['-NoProfile','-File','tools/quality-run/run-http-media-input-test.ps1']);
      if(!output.includes('AudioOutputTests passed.') || !output.includes('stall-permanent passed') ||
         !output.includes('seek-index passed') || !output.includes('seek-index-stall passed') ||
         !output.includes('seek-stress passed') || !output.includes('stall-cancel passed') || !output.includes('stall-changed passed') ||
         !output.includes('Rejected 80072f0d') || !output.includes('HttpMediaInputTests passed.') ||
         !output.includes('Media segments, validators and interrupted read passed.'))
        throw Error('Missing native media transport evidence');
      return {status:'pass',environment:'native-loopback',untrustedCa:'80072f0d',ranges:true,
        boundedSegments:true,sequentialSeeks:100,indexSeeks:48,stallIndexSeeks:48,confirmedPendingReads:6,interruptedRead:true,versionChangeRejected:true,stalls:true,pcmLayouts:true};
    });
  }
  if(store) {
    const candidate=record('store-package',()=>{
      const output=command(root,'pwsh.exe',['-NoProfile','-ExecutionPolicy','Bypass','-File',
        'tools/New-NoiraStoreCandidate.ps1',...(flags.includes('--partner-identity')
          ? ['-IdentityPath',join(root,'.private','store-identity.json')] : []),
          ...(version ? ['-StoreVersion',version] : [])],{timeout:600000});
      const receipt=JSON.parse(output.slice(output.lastIndexOf('\n{')+1));
      if(version && receipt.version!==version) throw Error('Store version mismatch');
      if(flags.includes('--partner-identity') && receipt.partnerIdentity!=='verify-in-partner-center')
        throw Error('Expected a staged Partner Center identity');
      const stage=join(dirname(receipt.package),'verify');
      const inventory=readFileSync(join(dirname(receipt.package),'dependencies.json'));
      if(digest(inventory)!==receipt.dependencyInventorySha256) throw Error('Dependency inventory mismatch');
      const {files,versions}=JSON.parse(inventory);
      for(const [name,hash] of Object.entries(files)) {
        if(!/^(?:[\w.-]+\/)*[\w.-]+$/.test(name) || name.split('/').includes('..') ||
            digest(readFileSync(join(stage,name)))!==hash) throw Error('Invalid dependency: '+name);
      }
      build=digest(readFileSync(receipt.package));
      if(receipt.dv5Enabled!==true || build!==receipt.sha256 || receipt.status!=='local-package-only' ||
          digest(readFileSync(join(stage,'resources.pri')))!==receipt.resourceIndexSha256 ||
          !matchesWeb(join(root,'src','NoiraPlayer.Web','dist'),packageFiles(stage)))
        throw Error('Store artifact mismatch');
      return {status:'pass',environment:'unsigned-msix',receipt,
        dependencies:Object.keys(versions).length,verifiedFiles:Object.keys(files).length};
    });
    if(candidate.status==='pass'){
      record('store-listing',()=>{
        const dir=dirname(candidate.receipt.package);
        const report=JSON.parse(command(root,process.execPath,['src/NoiraPlayer.Web/harness/store-listing.mjs',dir]));
        return verifyListing(dir,build,report);
      });
      record('store-engine',()=>runStoreEngine(root,folder,candidate.receipt));
      let review;
      try { review=await reviewSources(root,candidate.receipt,flags.includes('--fetch-sources')); }
      catch(error) { review={status:'fail',reason:error.message.slice(0,240)}; }
      record('store-upstream-inputs',()=>review);
    }
    const pages=flags.includes('--check-pages') ? record('store-pages',()=>verifyStorePages(root)) : null;
    record('store-submission',()=>({status:'unverified',
      pending:['publisher-identity','WACK','package-playback','Xbox',
        ...(pages?.status==='pass'?[]:['privacy-url','support-url']),'review-access','media-rights',
        'listing-review','device-screenshots','license-review']}));
  }
  let account;
  if(qa) {
    const {readAccount}=await import('../emby.mjs');
    try { account=readAccount(); }
    catch { record('qa-config',()=>({status:'unverified',reason:'missing-or-invalid-qa-config'})); }
  }
  if(hasApp) {
    const {releasePackage}=await import('./release-driver.mjs');
    record('package',()=>{
      try {
        const target=releasePackage();
        if(!verifyRelease(root,target.files)) return {status:'unverified',reason:'release-build-mismatch'};
        pkg=target;
      } catch { return {status:'unverified',reason:'release-package-not-verifiable'}; }
      files=pkg.files;
      build=digest(JSON.stringify(files));
      return {status:'pass',files,version:pkg.version,platform:'windows',configuration:'Release'};
    });
  }
  record('detector-tests',()=>{
    const specs=readdirSync(join(root,'tools/harness'),{recursive:true})
      .filter(f=>f.endsWith('.test.mjs')).map(f=>f.replaceAll('\\','/')).sort();
    command(root,process.execPath,['--test','--test-concurrency='+testWorkers,'tools/contracts/guard.test.mjs',...specs.map(f=>'tools/harness/'+f)]);
    specs.push('../contracts/guard.test.mjs');
    return {status:'pass',specs};
  });
  runCore(root,folder,plan.cases,record);
  if(hasFixtures) runFixtures(root,dir,plan.cases,record);
  if(lab) {
    const result=await runLab(root,folder,{run,source},experiment);
    record('emby-lab',()=>result);
  }
  if(plan.cases.includes('native-matrix')) record('native-matrix',()=>{
    if(process.platform!=='win32') return windowsNativeRequired;
    const revision=source+'-'+run;
    const result=runNative(root,revision);
    return {...result,revision,environment:'native-headless',validated:result.status==='pass'};
  });
  if(plan.cases.some(c=>c.startsWith('routes-'))) {
    const {runRoutes}=await import('./routes.mjs');
    await runRoutes(root,folder,record,{qa,account,cases:plan.cases,
      coreReport:checks.find(row=>row.case==='core-dotnet')});
  }
  if(plan.cases.includes('focus-logic') || plan.cases.includes('focus-native')) {
    const {interactionAudit} = await import('../../src/NoiraPlayer.Web/harness/interaction-audit.mjs');
    record('focus-change-contract',()=>interactionAudit(root,git,dirty));
    if(plan.cases.includes('focus-logic')) runFocusLogic(root,folder,record);
  }
  if(hasApp || plan.cases.includes('focus-web') || plan.cases.includes('auth-layout')) {
    const web=join(root,'src','NoiraPlayer.Web');
    const outDir=join(folder,'web');
    const bundle=record('web-build',()=>{
      command(web,process.execPath,['node_modules/vite/bin/vite.js','build','--outDir',outDir]);
      return {status:'pass'};
    });
    if(bundle.status==='pass') {
      if(files) record('package-web-match',()=>matchesWeb(outDir,files)?{status:'pass'}:
        {status:'unverified',reason:'installed WebCode differs from source bundle'});
      if(plan.cases.includes('focus-web') || plan.cases.includes('auth-layout')) runWeb(root,folder,outDir,record,plan.cases,
        checks.find(row=>row.case==='focus-native'&&row.status==='pass')?.replaySha256);
    }
    if(files && bundle.status==='pass' && checks.some(c=>c.case==='package-web-match'&&c.status==='pass'))
      await runPlayback({root,dir,pkg,plan,record,localOnly,qa,account});
    for(const name of plan.cases.filter(c=>appCase(c)||c==='codec-matrix')) {
      if(!checks.some(r=>r.case===name))
        record(name,()=>({status:'unverified',reason:'missing-application-prerequisite'}));
    }
  }
  if(plan.cases.includes('private-scan')) {
    const {scanPrivate}=await import('./private-scan.mjs');
    record('private-scan',()=>scanPrivate(root,account,join(folder,'web')));
  }
  finish();
  function finish() {
    record('source-consistency',()=>({status:sourceId()===source?'pass':'unverified'}));
    // A Store check may run before the candidate exists. Its subject is the source,
    // whereas the subsequent package checks carry the MSIX hash.
    const evidence=checks.filter(c=>plan.cases.includes(c.case));
    const verdict=gate(plan,evidence,build,run,source);
    const failed=checks.filter(x=>x.status==='fail').map(x=>x.case);
    const incomplete=checks.filter(x=>x.status==='unverified').map(x=>x.case);
    const status=failed.length?'fail':incomplete.length?'unverified':verdict.status;
    const scope=partial?plan.level:store?'store':lab?'emby-lab':'application';
    const result={run,scope,source,head,build,plan,checks,failed,incomplete,missing:verdict.missing,
      status,diagnostic:failed.length?'fail':incomplete.length?'unverified':'pass',
      acceptance:scope==='application'&&flags.includes('--full')&&qa?status:'unverified',xbox:'unverified'};
    writeFileSync(join(dir,run+'.json'),JSON.stringify(result,null,2));
    if(lab && checks.find(c=>c.case==='emby-lab')?.validated &&
        checks.every(c=>c.case==='emby-lab' || c.status==='pass')) console.error(labReport(run));
    console.log(JSON.stringify({...result,checks:undefined}));
    process.exitCode=status==='fail'?1:status==='pass'?0:2;
  }
}
