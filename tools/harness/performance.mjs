import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {hostname,release,arch} from 'node:os';
import {digest} from './identity.mjs';
import {continuityLimits,evaluateBaseline} from './baseline.mjs';
import {repeatedDisplayEvidence} from './display-evidence.mjs';

// Limits are local diagnostics. The version and the complete policy form
// part of each baseline key, including the workload and observation path.
const limit=(max,noise,major)=>({max,noise,major});
const repeats=3;
const playback={environment:'remote-emby',revision:'detail-v2',repeats,limits:{
  ...continuityLimits,resumeToSampleMs:limit(8000,500,1500),
  seekCommandMs:limit(2000,200,500),seekRecoveryMs:limit(2000,200,500)}};
// Earlier matrices used raw counters for some workloads. Never promote or
// compare their aggregates as if they excluded preroll.
const native={environment:'native-headless',revision:'matrix-v2',repeats,limits:{
  normalOpen:limit(2499,250,700),normalElapsed:limit(5499,300,1000),
  retryOpen:limit(5999,500,1500),retryElapsed:limit(8999,500,1500),seekRecovery:limit(5999,500,1500),
  burstGap:continuityLimits.gap,burstDrops:continuityLimits.drops,
  jitterGap:continuityLimits.gap,jitterDrops:continuityLimits.drops,
  slowGap:limit(500,50,150),slowDrops:limit(30,3,8),
  mkvGap:continuityLimits.gap,mkvDrops:continuityLimits.drops}};
const browser={environment:'browser',revision:'warm-tabs-v1',repeats,limits:{
  tabP95:limit(50,8,20),readyP95:limit(100,12,30),
  nodeGrowth:limit(100,10,30),heapGrowth:limit(2*1024*1024,512*1024,1024*1024)}};
const soak={environment:'local-emby',revision:'marked-600s-v1',repeats,limits:{
  peakPermille:limit(1000,20,100)}};
const policies={'long-play':soak,'focus-web':browser,'native-matrix':native,
  'remote-base':playback,'remote-hdr':playback,'remote-dv5':playback};
// Local playback can restore a known QA session. A remote run must never
// assume ownership of an unrelated account left active after a local run.
export const performanceCases=cases=>cases.filter(id=>Object.hasOwn(policies,id))
  .sort((a,b)=>Number(a==='long-play')-Number(b==='long-play'));

function one(report,name) {
  const rows=report.checks.filter(r=>r.case===name);
  if(rows.length!==1 || rows[0].status!=='pass') throw Error('missing-check');
  return rows[0];
}

// Only measured numbers and a local profile digest enter the baseline.
// Per-run reports retain the evidence and its originating attempt.
export function performanceSample(report,id) {
  const policy=policies[id];
  if(!policy || report.status!=='pass' || report.scope!=='case' || !report.source || !report.build ||
      !report.run || !report.plan.cases.includes(id)) throw Error('invalid-report');
  one(report,'source-consistency');
  one(report,'detector-tests');
  const row=one(report,id);
  if(row.environment!==policy.environment || row.injected) throw Error('wrong-environment');
  let settings,values;
  const sample={normal:true,build:report.build,environment:policy.environment,
    revision:policy.revision,run:report.run};
  if(policy===browser) {
    const {tabs,validated}=one(report,'focus-paths');
    if(!row.validated || !validated || !tabs?.browser || tabs.samples!==36 || tabs.extraRequests!==0)
      throw Error('invalid-tab-workload');
    sample.validated=true;
    settings=[tabs.browser,'simulated-webview',1920,1080,'36-warm-switches','cdp-gc'];
    values=tabs;
  } else if(policy===native) {
    const measure=test=>row.extra?.[test]?.exit===0 ? row.extra[test].measure : null;
    const mkv=measure('mkv-recovery');
    if(!row.validated || !mkv?.sample || row.revision!==report.source+'-'+report.run)
      throw Error('invalid-native-workload');
    sample.validated=true;
    settings=[mkv.sample,'loopback-avio','8s-burst-slow','20min-deep-resume','cold-helper'];
    values={...measure('deep-resume')};
    for(const [name,test] of [['burst','burst-playback'],['jitter','stalled-playback'],
        ['slow','slow-playback'],['mkv','mkv-recovery']]) {
      const m=measure(test);
      if(!m || !Number.isSafeInteger(m.drops) || m.drops<0) throw Error('missing-native-metrics');
      values[name+'Gap']=m.gap;
      values[name+'Drops']=m.drops;
    }
  } else {
    const {profile,attempt,actualPackage,detailPath,internal,external,segments}=row;
    if(!profile || !attempt || !(actualPackage && detailPath && internal && external) ||
        !Array.isArray(segments) || segments.length!==3 ||
        !['play','resume','seek'].every((name,i)=>segments[i].name===name &&
          Number.isFinite(segments[i].maxGapMs) && segments[i].maxGapMs>0 &&
          Number.isSafeInteger(segments[i].drops) && segments[i].drops>=0))
      throw Error('incomplete-playback-workload');
    Object.assign(sample,{run:attempt,actualPackage,detailPath,internal,external});
    settings=[profile,row.input,'detail-resume'];
    // Keep the history of the original zero-delay, queue-one workload.
    // A PC without HDMI readback can still measure gaps, drops and seeks.
    // An unknown delay, queue change or contradictory readback is different.
    if(segments.some(s=>s.displayEvidence)){
      const displays=segments.map(({displayEvidence:e})=>{
        if(!e||e.surface!=='desktop'||e.version!==1||!Number.isFinite(e.rate)||e.rate<=0||
            (e.modeHz!==null&&(!Number.isFinite(e.modeHz)||e.modeHz<=0))||
            !Number.isSafeInteger(e.queueLimit)||e.queueLimit<=0||
            !Number.isFinite(e.appliedDelayMs)||e.cadence?.reason==='conflicting-refresh-rate')return null;
        if(e.modeHz===null&&(e.appliedDelayMs!==0||e.queueLimit!==1))return null;
        return [e.version,e.rate,e.modeHz,e.queueLimit,e.appliedDelayMs];
      });
      const consistent=displays.every(p=>p&&JSON.stringify(p)===JSON.stringify(displays[0]));
      if(!consistent) sample.inconsistentDisplay=true;
      // A separate fingerprint checks both other attempts and any recent
      // baseline without renaming the original performance profile.
      sample.displayProfile=digest(JSON.stringify(displays));
      if(!consistent||displays[0][3]!==1||displays[0][4]!==0) settings.push(displays);
    }
    if(policy===soak) {
      if(!row.verified||!row.reported||!(row.memory?.samples>=60)||!(row.memory.peakPermille>0)||
        row.memory.withinLimit!==(row.memory.peakPermille<=1000)) throw Error('missing-memory-evidence');
      settings.push('600s','memory-limit');
      values=row.memory;
    } else values={...row,gap:Math.max(...segments.map(s=>s.maxGapMs)),drops:Math.max(...segments.map(s=>s.drops))};
  }
  sample.profile=digest(JSON.stringify([hostname(),release(),arch(),id,...settings]));
  sample.values=Object.fromEntries(Object.keys(policy.limits).map(k=>[k,values[k]]));
  if(!Object.values(sample.values).every(x=>Number.isFinite(x) && x>=0)) throw Error('missing-metrics');
  return sample;
}

function runCase(root,directory,id,qa) {
  const child=spawnSync(process.execPath,['tools/harness/run.mjs','--case',id,...(qa?['--target','qa']:[])],
    {cwd:root,windowsHide:true,encoding:'utf8',maxBuffer:8*1024*1024,stdio:['ignore','pipe','inherit'],
     env:{...process.env,NOIRA_PERF_SAMPLE:'1'}});
  const receipt=JSON.parse(child.stdout);
  if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(receipt.run)) throw Error('invalid-run');
  const report=JSON.parse(readFileSync(join(directory,receipt.run+'.json'),'utf8'));
  if(report.run!==receipt.run || report.source!==receipt.source || report.build!==receipt.build ||
     report.status!==receipt.status || child.status!==(report.status==='pass'?0:report.status==='fail'?1:2))
    throw Error('invalid-receipt');
  return report;
}

// Reuse the normal runner for each attempt. Functional failures remain visible
// in their own reports and cannot be retried into the comparison.
export function runPerformance({root,directory,run,cases,argv,update=false},execute=runCase) {
  const selected=performanceCases(cases), rounds=[], comparisons=[];
  const qa=argv.some((a,i)=>a==='--target=qa' || a==='--target' && argv[i+1]==='qa');
  const seen=new Set([run]);
  let restorePending=false;
  for(const id of selected) {
    const application=['local-emby','remote-emby'].includes(policies[id].environment);
    if(restorePending && application){
      comparisons.push({case:id,samples:0,status:'unverified',reason:'restore-pending'});
      continue;
    }
    const samples=[],displayRounds=[];
    let source;
    for(let i=1;i<=repeats;i++) {
      const row={case:id,round:i};
      rounds.push(row);
      try {
        const report=execute(root,directory,id,qa && (id.startsWith('remote-')||id==='long-play'));
        row.run=report.run;
        if(!Array.isArray(report.checks)||!['pass','fail','unverified'].includes(report.status))
          throw Error('invalid-receipt');
        row.functional=report.status;
        if(report.checks.some(c=>c.restorePending||c.reason==='restore-failed')){
          restorePending=true;
          row.restorePending=true;
          throw Error('restore-pending');
        }
        source??=report.source;
        if(source!==report.source || seen.has(report.run)) throw Error('stale-report');
        seen.add(report.run);
        const sample=performanceSample(report,id);
        if(application) {
          const segments=one(report,id).segments;
          if(!samples.length||samples.every(s=>s.profile===sample.profile&&s.build===sample.build&&s.run!==sample.run))
            displayRounds.push(segments);
        }
        row.values=sample.values;
        samples.push(sample);
      } catch {
        // Without a child receipt there is no proof that the original account was restored.
        if(application&&!row.functional) restorePending=row.restorePending=true;
        row.reason='no-eligible-measurement';
        break;
      }
    }
    const updateEligible=samples.every(s=>!s.inconsistentDisplay);
    const result=evaluateBaseline(join(directory,'baselines'),samples,policies[id],{update:update&&updateEligible});
    if(update&&!updateEligible)result.displayBaselineBlocked=true;
    comparisons.push({case:id,samples:samples.length,...result,
      ...(application?{displayEvidence:repeatedDisplayEvidence(displayRounds,repeats)}:{})});
  }
  const status=comparisons.some(c=>c.status==='fail')?'fail':
    !comparisons.length || comparisons.some(c=>c.status==='unverified')?'unverified':'pass';
  return {status,rounds,comparisons};
}
