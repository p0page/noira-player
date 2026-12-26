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
const modules={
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
  if(single==='playback-route' && qa) return {level:'case',cases:[single],uncertain:false};
  const choices=Object.values(modules).flat();
  if(module && !Object.hasOwn(modules,module) || single && !choices.includes(single) && single!=='routes-live')
    throw Error('Unknown module or case');
  if(single==='routes-live' && !qa) throw Error('Live routes require --target qa');
  const dependencies={'codec-matrix':matrix,'focus-logic':['focus-logic','focus-native'],'focus-web':['focus-native','focus-web']};
  const cases=single ? dependencies[single]?.slice() ?? [single] : modules[module].slice();
  if(module==='routes' && qa) cases.push('routes-live','playback-route');
  if(qa && !cases.some(c=>c==='routes-live'||Object.hasOwn(remoteSlots,c))) throw Error('No QA case selected');
  return {level:single?'case':'module',cases,uncertain:false};
}
export const appCase=name=>name==='playback-route'||localCases.includes(name)||Object.hasOwn(remoteSlots,name);

// Only test file presence in plan mode. Opening private files and probing devices belongs to execution.
export function previewRequirements({cases},{qa,localOnly,exists,hasConfig}) {
  const missing=[],present=[],unchecked=[];
  const check=(name,ok)=>(ok?present:missing).push(name);
  if(qa) check('qa-config',hasConfig());
  if(cases.some(appCase)) unchecked.push('registered-integration-app','desktop-av-capture');
  if(cases.some(c=>c==='focus-web'||c==='auth-layout')) unchecked.push('browser');
  if(cases.some(c=>localCases.includes(c))||cases.includes('emby-lab')) check('local-emby',exists('.private/emby/lab.local.json'));
  const pins=Object.entries(remoteSlots).filter(([c,slot])=>cases.includes(c)||slot==='sdr'&&cases.includes('playback-route'));
  if(pins.length&&!qa&&!localOnly) unchecked.push('saved-integration-session');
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
  const major = files.some(p=>p.startsWith('src/') && /noiraplayer\.native\/|decoder|renderer|playbackgraph|synchroniz|audioclock|playbackbackend/.test(p));
  const unknown = !files.length || files.some(p=>! /^(docs\/|tests\/|tools\/harness\/|src\/noiraplayer\.(web|app|native|core)\/)/.test(p)
    || /\.(props|targets|csproj|vcxproj)$/.test(p)
    || (/^src\/noiraplayer\.(core|app)\//.test(p) && !/playback|subtitle|audio|video|native|emby|mainpage|bridge/.test(p)));
  const deep = full || contracts || major || unknown || files.some(p=>p.startsWith('tools/quality-run/'));
  const playback = deep || files.some(p=>/playback|subtitle|audio|video|native|emby|mainpage|bridge|detailspage|app\.tsx|harness/.test(p));
  const browser = full || contracts || unknown || files.some(p=>/noiraplayer\.(web|app)\/|focus|navigation|transport|overlay|input|gamepad|harness\/|\.xaml/.test(p));
  const cases = new Set([...base,'detail-play-return','remote-base','remote-hdr']);
  if(browser) { cases.add('auth-layout'); cases.add('focus-web'); }
  if (playback) {
    cases.add('marked-av');
    for (const [name,pattern] of [['seek',/seek|timeline/],['subtitle',/subtitle|overlay/],
      ['audio-switch',/audio|stream/],['pause',/pause|transport/]]) {
      if (deep || files.some(p=>pattern.test(p))) cases.add(name);
    }
  }
  if (deep) for (const c of ['native-matrix','long-play','network-recovery','hdr','codec-matrix']) cases.add(c);
  if(deep) cases.add('remote-dv5');
  if (deep || qa || files.some(p=>/route|session|emby|auth|bridge/.test(p))) cases.add('routes-bridge');
  if (qa) { cases.add('routes-live'); cases.add('playback-route'); }
  return { level:deep?'L3':playback?'L2':'L1', cases:[...cases], uncertain:unknown };
}

export function gate(plan, reports, build, run) {
  const byCase = new Map();
  if(!plan.cases.length || new Set(plan.cases).size!==plan.cases.length)
    return {status:'unverified',reason:'invalid-plan'};
  for (const report of reports) {
    if (report.build!==build || report.run!==run || !build || !run || byCase.has(report.case))
      return {status:'unverified',reason:'invalid-report-identity'};
    byCase.set(report.case,report);
  }
  const missing = [], failed = [], exceptions = [];
  for (const name of plan.cases) {
    const r = byCase.get(name);
    if (r?.status==='fail') failed.push(name);
    else if (name==='remote-base' && r?.status==='unavailable' && r.attempted && r.independentOutage && !r.clientError)
      exceptions.push(name);
    else if (r?.status!=='pass' || !r.evidence || r.injected) missing.push(name);
    else if (name==='store-package') {
      if(r.environment!=='unsigned-msix' || r.receipt?.sha256!==build || r.receipt.status!=='local-package-only' ||
         !/^[A-F0-9]{64}$/.test(r.receipt.dependencyInventorySha256) ||
         !Number.isInteger(r.dependencies) || r.dependencies<14 ||
         !Number.isInteger(r.verifiedFiles) || r.verifiedFiles<34) missing.push(name);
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
      if(!r.validated || r.environment!==(name==='routes-live'?'bridge-live':'bridge-loopback') ||
         name==='routes-bridge' && r.isolatedExpiry!==true) missing.push(name);
    } else if(name==='playback-route') {
      if(r.environment!=='remote-emby' || !r.actualPackage || !r.detailPath || !r.external || !r.internal ||
         !r.attempt || !r.roundTrip || r.input!=='page-handler' || r.category!=='sdr') missing.push(name);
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
    } else if(name==='remote-dv5' && (r.category!=='dv' || !r.attempt || !r.resume || !r.dv5Path)) missing.push(name);
    else if (name.startsWith('remote-') && r.input!=='page-handler') missing.push(name);
    else if (name!=='auth-layout' && (!r.actualPackage || !r.detailPath || !r.internal || !r.external ||
       r.environment!==(name.startsWith('remote-')?'remote-emby':'local-emby'))) missing.push(name);
  }
  return {status:failed.length?'fail':missing.length?'unverified':exceptions.length?'local-only':'pass',
    missing, failed, exceptions, uncertain:plan.uncertain};
}
