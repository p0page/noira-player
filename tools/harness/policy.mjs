import { validEngineEvidence } from './store-engine.mjs';
import { validListing } from './store-listing.mjs';
import { completeSchedule } from './emby-evidence.mjs';
// One schedule for narrow runs and regression. Values are the existing pinned slots.
export const remoteSlots={'remote-base':'sdr','remote-hdr':'hdr','remote-dv5':'dv'};
export const localGroups={
  marked:['detail-play-return','marked-av','pause','seek'],
  pq:['hdr'], tracks:['subtitle','audio-switch'], soak:['long-play'], recovery:['network-recovery']
};
export const localCases=Object.values(localGroups).flat();
const matrix=['codec-matrix',...Object.keys(remoteSlots)];
export const fixtures=['normal','navigation','controls','freeze','mute','late','hdr'].map(s=>'fixture-'+s);
export const coreCases=['core-dotnet','core-units','core-tools','web-types'];
export const nativeScenarios=['deep-resume','cancel-open','stalled-playback','retry-hdr','burst-playback','slow-playback','surround-playback','mkv-recovery','av-sync-recovery','switch-offset','open-preroll'];
export const nativeMatrixSources=['AudioOutputTests.cpp','HttpMediaInputTests.cpp','NativePlaybackGraphHeadlessSmokeTests.cpp'];
const modules={
  fixtures, core:[...coreCases,'focus-logic'],
  routes:['focus-logic','routes-bridge'], focus:['focus-logic','focus-native','focus-web','auth-layout'],
  playback:[...localCases,...matrix,'native-matrix'], native:['native-matrix']
};
export function requestedScope(argv) {
  const flags=[], options={};
  for(let i=0;i<argv.length;i++){
    const match=/^--(module|case|target)(?:=(.*))?$/.exec(argv[i]);
    if(!match){ flags.push(argv[i]); continue; }
    const [,key,value=argv[++i]]=match;
    if(Object.hasOwn(options,key)||!value||value.startsWith('-')) throw Error('Invalid harness selector');
    options[key]=value;
  }
  const {module,case:single,target}=options;
  if(target && target!=='qa' || module && single ||
    ((module||single||target) && flags.some(f=>['--store','--emby-lab'].includes(f))) ||
    ((module||single) && flags.includes('--full')) || (target && flags.includes('--local-only')))
    throw Error('Conflicting harness selectors');
  return {module,single,qa:target==='qa',flags};
}
function narrow(module,single,qa) {
  if(['playback-route','routes-ui','private-scan'].includes(single) && qa) return {level:'case',cases:[single],uncertain:false};
  const choices=Object.values(modules).flat();
  if(module && !Object.hasOwn(modules,module) || single && !choices.includes(single) && single!=='routes-live')
    throw Error('Unknown module or case');
  if(single==='routes-live' && !qa) throw Error('Live routes require --target qa');
  const dependencies={'codec-matrix':matrix,'focus-logic':['focus-logic','focus-native'],'focus-web':['focus-native','focus-web']};
  const cases=single ? dependencies[single]?.slice() ?? [single] : modules[module].slice();
  if(module==='routes' && qa) cases.push('routes-live','routes-ui','playback-route');
  if(qa && !cases.some(c=>c==='routes-live'||appCase(c))) throw Error('No QA case selected');
  return {level:single?'case':'module',cases,uncertain:false};
}
export const appCase=name=>name==='routes-ui'||name==='playback-route'||localCases.includes(name)||Object.hasOwn(remoteSlots,name);

// Only test file presence in plan mode. Opening private files and probing devices belongs to execution.
export function previewRequirements({cases},{qa,localOnly,exists,hasConfig}) {
  const missing=[],present=[],unchecked=[];
  const check=(name,ok)=>(ok?present:missing).push(name);
  if(cases.some(c=>fixtures.includes(c))) unchecked.push('debug-local-fixture','authorized-loopback','desktop-av-capture');
  if(qa) check('qa-config',hasConfig());
  if(cases.some(appCase)) unchecked.push('release-package','windows-ui-automation','release-diagnostics');
  if(cases.some(c=>appCase(c)&&c!=='routes-ui')) unchecked.push('desktop-av-capture');
  if(cases.some(c=>localCases.includes(c))) unchecked.push('authorized-loopback');
  if(cases.some(c=>c==='focus-web'||c==='auth-layout')) unchecked.push('browser');
  if(cases.some(c=>localCases.includes(c))||cases.includes('emby-lab')) check('local-emby',exists('.private/emby/lab.local.json'));
  const pins=Object.entries(remoteSlots).filter(([c,slot])=>cases.includes(c)||slot==='sdr'&&cases.includes('playback-route'));
  if(pins.length&&!qa&&!localOnly) missing.push('explicit-qa-target');
  for(const [name,slot] of pins) check(name+'-pin',!localOnly&&exists('.private/harness/'+slot+'-fixed.json'));
  return {present,missing,unchecked};
}

// Deterministic selection; never let the model decide whether a missing case counts.
export function select(paths,{full=false,lab=false,qa=false,module,single}={}) {
  if(module||single) return narrow(module,single,qa);
  if(lab) return {level:'emby-lab',cases:['emby-lab'],uncertain:false};
  const base=['focus-logic','focus-native'];
  const files = paths.map(p=>p.replaceAll('\\','/').toLowerCase());
  const contracts = files.some(p => /^(?:tools\/)?contracts\/|\/generated\/.*(?:\.g\.cs|\.generated\.ts)$/.test(p));
  const major = files.some(p=>p.startsWith('src/') && /noiraplayer\.(native|quality)\/|decoder|renderer|playbackgraph|synchroniz|audioclock|playbackbackend/.test(p));
  const unknown = !files.length || files.some(p=>! /^(docs\/|tests\/|tools\/harness\/|src\/noiraplayer\.(web|app|native|core|quality)\/)/.test(p)
    || /\.(props|targets|csproj|vcxproj)$/.test(p)
    || (/^src\/noiraplayer\.(core|app)\//.test(p) && !/playback|subtitle|audio|video|native|emby|mainpage|bridge/.test(p)));
  const deep = full || contracts || major || unknown || files.some(p=>p.startsWith('tools/quality-run/'));
  const playback = deep || files.some(p=>/playback|subtitle|audio|video|native|emby|mainpage|bridge|detailspage|app\.tsx|harness/.test(p));
  const browser = full || contracts || unknown || files.some(p=>/noiraplayer\.(web|app|quality)\/|focus|navigation|transport|overlay|input|gamepad|harness\/|\.xaml/.test(p));
  const cases = new Set([...base,'detail-play-return','remote-base','remote-hdr']);
  for (const path of files) {
    if (/^(tests\/noiraplayer\.core\.tests|src\/noiraplayer\.(app|core))\//.test(path)) cases.add('core-dotnet');
    if (/^src\/noiraplayer\.web\/.*\.tsx?$/.test(path)) cases.add('web-types');
    if (path==='tools/harness/native.mjs' || nativeScenarios.some(name=>path==='tools/harness/'+name+'.mjs'))
      cases.add('native-matrix');
    if (path.startsWith('tests/noiraplayer.native.tests/')) {
      cases.add(nativeMatrixSources.some(name=>path.endsWith('/'+name.toLowerCase()))?'native-matrix':'core-units');
    }
  }
  if(browser) { cases.add('auth-layout'); cases.add('focus-web'); }
  if (playback) {
    cases.add('marked-av');
    for (const [name,pattern] of [['seek',/seek|timeline/],['subtitle',/subtitle|overlay/],
      ['audio-switch',/audio|stream/],['pause',/pause|transport/]]) {
      if (deep || files.some(p=>pattern.test(p))) cases.add(name);
    }
  }
  if (deep) for (const c of ['native-matrix','long-play','network-recovery','hdr','codec-matrix']) cases.add(c);
  if(deep) {
    cases.add('remote-dv5');
    for (const name of coreCases) cases.add(name);
    if(qa) cases.add('private-scan');
  }
  if (deep || qa || files.some(p=>/route|session|emby|auth|bridge/.test(p))) cases.add('routes-bridge');
  if (qa) { cases.add('routes-live'); cases.add('routes-ui'); cases.add('playback-route'); }
  return { level:deep?'L3':playback?'L2':'L1', cases:[...cases], uncertain:unknown };
}

export function gate(plan, reports, build, run, source=build) {
  const byCase = new Map();
  if(!plan.cases.length || new Set(plan.cases).size!==plan.cases.length)
    return {status:'unverified',reason:'invalid-plan'};
  const missing = [], failed = [], exceptions = [];
  let invalid=false;
  for (const report of reports) {
    if(report.build!==((plan.level==='store'&&['session-isolation','media-transport'].includes(report.case))?source:build) || report.run!==run || !build || !run) {invalid=true;continue;}
    if(byCase.has(report.case)) {
      invalid=true;
      if(report.status!=='fail') continue;
    }
    byCase.set(report.case,report);
  }
  for (const name of plan.cases) {
    const r = byCase.get(name);
    if (r?.status==='fail') failed.push(name);
    else if (name==='remote-base' && r?.status==='unavailable' && r.attempted && r.independentOutage && !r.clientError)
      exceptions.push(name);
    else if (r?.status!=='pass' || !r.evidence || r.injected) missing.push(name);
    else if (coreCases.includes(name)||name==='private-scan') {
      if(r.environment!=='offline'||r.validated!==true) missing.push(name);
    } else if (fixtures.includes(name)) {
      if(r.environment!=='debug-fixture'||!r.attempt||!r.validated) missing.push(name);
    } else if (name==='store-package') {
      if(r.receipt?.dv5Enabled!==true || r.environment!=='unsigned-msix' || r.receipt?.sha256!==build || r.receipt.status!=='local-package-only' ||
         !/^[A-F0-9]{64}$/.test(r.receipt.dependencyInventorySha256) ||
         !Number.isInteger(r.dependencies) || r.dependencies<10 ||
         !Number.isInteger(r.verifiedFiles) || r.verifiedFiles<32) missing.push(name);
    } else if(name==='store-listing') {
      if(!validListing(r,build)) missing.push(name);
    } else if(name==='session-isolation') {
      if(r.environment!=='release-fake-vault' || !Number.isInteger(r.passed) || r.passed<9) missing.push(name);
    } else if(name==='store-engine') {
      if(!validEngineEvidence(r,build)) missing.push(name);
    } else if(name==='store-upstream-inputs') {
      if(r.msix!==build || r.scope!=='upstream-inputs-only' || !/^[A-F0-9]{64}$/.test(r.sha256) ||
        !/^[A-F0-9]{64}$/.test(r.bundleSha256) || r.sources!==11 || r.binaries!==7 || r.licenses!==8) missing.push(name);
    } else if(name==='store-pages') {
      if(r.environment!=='anonymous-https' || ['privacy','support'].some(key=>
        r.pages?.[key]?.url!=='https://github.com/p0page/noira-player/blob/main/docs/store/'+key+'.md' ||
        !/^[A-F0-9]{64}$/.test(r.pages[key].sha256))) missing.push(name);
    } else if(name==='media-transport') {
      if(r.environment!=='native-loopback' || r.untrustedCa!=='80072f0d' ||
         [r.ranges,r.boundedSegments,r.interruptedRead,r.versionChangeRejected].some(x=>x!==true)) missing.push(name);
    } else if (name==='emby-lab') {
      if(r.environment!=='local-emby-headless' || !r.validated || !completeSchedule(r) ||
         r.manifest.run!==run || r.manifest.source!==build ||
         r.attempts.some(a=>!a.attempt || a.status!=='pass' || !(a.frames>0))) missing.push(name);
    } else if (name==='routes-bridge' || name==='routes-live') {
      if(!r.validated || name==='routes-bridge'&&(r.migratedRoute!==true||r.isolatedExpiry!==true) ||
         r.environment!==(name==='routes-live'?'bridge-live':'bridge-loopback')) missing.push(name);
    } else if(appCase(name)) {
      const remote=Object.hasOwn(remoteSlots,name) || name==='playback-route';
      if(!r.actualPackage || !r.internal || !r.attempt || r.input!=='external-ui' ||
         r.platform!=='windows' || r.configuration!=='Release' || r.packageHash!==build ||
         !r.identityVerified || !r.sessionVerified) missing.push(name);
      else if(name==='routes-ui'){
        if(r.environment!=='release-ui'||!r.persisted||!r.restored||!(r.routeCount>=2)||
            r.selected!==r.routeCount) missing.push(name);
      } else if(!r.external || !r.detailPath || !r.resume || !r.stops ||
          r.environment!==(remote?'remote-emby':'local-emby') ||
          remote && r.category!==(remoteSlots[name]??'sdr') ||
          name==='playback-route' && !r.roundTrip ||
          name==='remote-dv5' && !['video-processor','rgb-shader-scale'].includes(r.dv5Path)) missing.push(name);
    } else if (name==='codec-matrix') {
      if(!r.validated || !Object.keys(remoteSlots).every(key=>{
        const row=byCase.get(key);
        return row?.status==='pass' && row.category===remoteSlots[key] && row.attempt && r.attempts?.[key]===row.attempt;
      }) || new Set(Object.values(r.attempts??{})).size!==3) missing.push(name);
    } else if (name==='native-matrix') {
      if (r.environment!=='native-headless' || !r.validated) missing.push(name);
    } else if (name==='focus-logic') {
      if(!r.validated || r.environment!=='logic') missing.push(name);
    } else if (name==='focus-web' || name==='focus-native') {
      if (!r.validated || r.environment!==(name==='focus-web'?'browser':'native-policy')) missing.push(name);
    } else if(name!=='auth-layout' || !r.results?.length) missing.push(name);
  }
  return {status:failed.length?'fail':invalid||missing.length?'unverified':exceptions.length?'local-only':'pass',
    missing, failed, exceptions, ...(invalid?{reason:'invalid-report-identity'}:{}), uncertain:plan.uncertain};
}
