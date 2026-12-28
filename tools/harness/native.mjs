import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {nativeScenarios} from './policy.mjs';
import {nativeObservation} from './display-evidence.mjs';

// A valid report can describe failed playback. Treat the original validator as
// an identity/shape check, then check each observation against the manifest.
export function assessNative(manifest, validation, reports, revision) {
  const issues=[], cases=[], ids=new Set(), attempts=new Set();
  const count=manifest.cases.length;
  if (!revision || !count || !validation.isValid || !validation.executionValid ||
      !validation.structureValid || validation.errors?.length ||
      [validation.expectedCaseCount,validation.reportCount,validation.matchedCaseCount,
        validation.executionCoverage?.attemptedCaseCount,reports.length].some(n=>n!==count))
    issues.push('invalid-report-set');
  for (const {caseId,executionRequirement} of manifest.cases) {
    const matches=reports.filter(x=>x?.report?.runId===caseId);
    const {report:r,caseMetadata}=matches[0]??{};
    const e=r?.execution;
    const negative=caseId==='local/native-headless-missing-file-error';
    const valid=matches.length===1 && !ids.has(caseId) && caseMetadata?.caseId===caseId &&
      r?.environment?.sourceRevision===revision && e?.runner==='native-headless' &&
      e.evidenceLevel==='native-playback' && e.scenario===executionRequirement?.scenario &&
      /^[a-f0-9]{32}$/.test(e.attemptId) && !attempts.has(e.attemptId) && e.sourceOpenAttempted===true;
    ids.add(caseId);
    attempts.add(e?.attemptId);
    const windows=caseId==='local/windows-demux-read-error-recovery-after-pause';
    const recovery=r?.readRecovery;
    const provider=r?.buffers?.playbackTransportProvider;
    const recovered=provider==='windows-loopback-avio' &&
      r?.buffers?.playbackTransportCallEvidenceStatus==='available' &&
      [recovery?.readErrorCount,recovery?.readRetryCount,recovery?.readRecoveryCount]
        .every(n=>Number.isInteger(n) && n>0) && recovery.readRetryCount<=10 && recovery.fatalReadErrorCode===0;
    const ok=valid && (!windows || recovered) && (negative
      ? r.result==='error' && e.status==='failed' && e.sourceOpened===false &&
        r.error?.code==='source.open.missing-file' && r.error.operation==='open'
      : r.result==='pass' && e.status==='completed' && e.sourceOpened===true &&
        e.nativeGraphOpened===true && e.playbackSampleObserved===true);
    cases.push({caseId,scenario:e?.scenario,attempt:e?.attemptId,result:r?.result,negative,ok,
      ...(windows?{provider,recovery}:{}),
      ...(ok&&!negative?{displayEvidence:nativeObservation(r)}:{}),
      ...(ok && r.sync?.presentation?{presentation:r.sync.presentation}:{})});
    if(!ok) issues.push(caseId+(!valid?':identity':':outcome'));
  }
  return {status:issues.length?'fail':'pass',issues,cases};
}

// Use all four source gaps on every native run. The three 1.5 s trials
// include both directions of manual correction and the original zero test.
export function recoveryMatrix(execute) {
  const trials=[];
  for(const gap of [1500,0,500,10000]) {
    const run=execute(gap);
    if(run.status!==0) return {exit:run.status,error:run.error?.code??run.stderr?.slice(-800),
      failedGapMs:gap,measure:{trials}};
    try {
      const rows=run.stdout.trim().split(/\r?\n/).map(line=>JSON.parse(line));
      const delays=gap===1500?[0,125,-125]:[0];
      if(rows.length!==delays.length||rows.some((r,i)=>r.gapMs!==gap||r.delayMs!==delays[i]||
          r.presentation?.appliedDelayMs!==delays[i]||!Number.isFinite(r.stallMs)||r.stallMs<=500||
          !Number.isSafeInteger(r.clock?.samples)||r.clock.samples<6||!Number.isFinite(r.clock.medianMs)||
          !Number.isFinite(r.worstMs)||Math.abs(r.clock.medianMs)>r.worstMs||r.worstMs>=100||
          r.displayEvidence?.surface!=='offscreen'||r.displayEvidence.sync?.state!=='unverified'))
        throw Error('incomplete-recovery');
      trials.push(...rows);
    } catch {return {exit:1,error:'invalid-recovery-evidence',failedGapMs:gap,measure:{trials}};}
  }
  return {exit:0,measure:{trials}};
}

export function runNative(root,revision) {
  const child=spawnSync('pwsh.exe',['-NoProfile','-File','tools/quality-run/run-native-headless-harness-smoke-test.ps1',
    '-IsolatedOutput','-SourceRevision',revision],{cwd:root,encoding:'utf8',timeout:1200000,maxBuffer:16*1024*1024});
  const folder=child.stdout?.match(/Isolated native evidence: .*[/\\](native-headless-smoke-[a-f0-9]{32})\s*$/m)?.[1];
  if(child.status!==0 || !folder) return {status:'fail',folder,exit:child.status,
    issues:['native-runner',child.error?.code??'see-isolated-output'],
    diagnostic:child.stderr?.replace(/\x1B\[[0-9;]*m/g,'').slice(-800)};
  const read=name=>JSON.parse(readFileSync(join(root,'artifacts','quality-run',folder,name),'utf8').replace(/^\uFEFF/,''));
  const manifest=read('native-manifest.json');
  const reports=manifest.cases.map(({caseId})=>{
    if(!/^local\/[a-z0-9-]+$/.test(caseId)) throw Error('Unexpected native case');
    return read('native-materialized/'+caseId+'.json');
  });
  const result=assessNative(manifest,read('native-validation.json'),reports,revision);
  if(!result.cases.some(x=>x.caseId==='local/windows-demux-read-error-recovery-after-pause')) {
    result.issues.push('missing-windows-recovery');
    result.status='fail';
  }
  const extra = {};
  for (const test of nativeScenarios) {
    if(test==='av-sync-recovery') {
      extra[test]=recoveryMatrix(gap=>spawnSync(process.execPath,['tools/harness/'+test+'.mjs',
        join(root,'artifacts','quality-run',folder),String(gap)],{cwd:root,encoding:'utf8',timeout:120000}));
      if(extra[test].exit!==0) {
        result.issues.push(test);
        result.status='fail';
      }
      continue;
    }
    const run = spawnSync(process.execPath,['tools/harness/'+test+'.mjs',join(root,'artifacts','quality-run',folder),
      ...(test==='mkv-recovery'?[revision]:[])],
      {cwd:root,encoding:'utf8',timeout:test==='mkv-recovery'?390000:120000});
    extra[test] = {exit:run.status, output:run.stdout?.slice(-3000)};
    const rows=(run.stdout??'').split(/\r?\n/).filter(line=>line.startsWith('measure '));
    if(run.status===0 && rows.length===1) extra[test].measure=JSON.parse(rows[0].slice(8));
    if (run.status!==0) {
      extra[test].error=run.error?.code??run.stderr?.slice(-800);
      result.issues.push(test);
      result.status='fail';
    }
  }
  return {folder,...result,extra};
}
