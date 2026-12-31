import { test } from 'node:test';
import assert from 'node:assert/strict';
import { select,gate } from './policy.mjs';

test('UI, subtitle, major and unknown changes select increasing coverage',()=>{
  assert.equal(select(['src/NoiraPlayer.Web/src/styles.css']).level,'L1');
  const subs=select(['src/NoiraPlayer.App/Subtitle.cs']);
  assert.equal(subs.level,'L2');
  assert.ok(subs.cases.includes('subtitle'));
  assert.equal(select(['src/NoiraPlayer.Native/Media/VideoDecoder.cpp']).level,'L3');
  const quality=select(['src/NoiraPlayer.Quality/PlaybackQuality/PlaybackQualityEvaluator.cs']);
  assert.equal(quality.level,'L3');
  assert.equal(quality.uncertain,false);
  for(const worker of ['core-dotnet','native-matrix','auth-layout','focus-web'])
    assert.ok(quality.cases.includes(worker),worker);
  const unknown=select(['Directory.Build.props']);
  assert.ok(unknown.uncertain && unknown.cases.includes('seek') && unknown.cases.includes('remote-base'));
});
test('a test-only change schedules its actual worker, even outside full regression',()=>{
  for(const [file,worker] of [
    ['tests/NoiraPlayer.Core.Tests/Design/SampleTests.cs','core-dotnet'],
    ['src/NoiraPlayer.Core/Playback/Timeline.cs','core-dotnet'],
    ['src/NoiraPlayer.Web/src/App.tsx','web-types'],
    ['tests/NoiraPlayer.Native.Tests/PlaybackQualityMetricsTests.cpp','core-units'],
    ['tools/harness/native.mjs','native-matrix'],
    ['tools/harness/surround-playback.mjs','native-matrix'],
    ['tools\\harness\\mkv-recovery.mjs','native-matrix'],
    ['tools/harness/av-sync-recovery.mjs','native-matrix'],
    ['tools/harness/switch-offset.mjs','native-matrix'],
    ['tools/harness/open-preroll.mjs','native-matrix'],
    ['tools/harness/retry-hdr.mjs','native-matrix'],
    ['tests/NoiraPlayer.Native.Tests/AudioOutputTests.cpp','native-matrix'],
    ['tests/NoiraPlayer.Native.Tests/HttpMediaInputTests.cpp','native-matrix'],
    ['tests/NoiraPlayer.Native.Tests/NativePlaybackGraphHeadlessSmokeTests.cpp','native-matrix']
  ]) assert.ok(select([file]).cases.includes(worker),file);
});
const plan=select(['src/NoiraPlayer.App/MainPage.xaml.cs']);
const reports=plan.cases.map(name=>({case:name,run:'r',build:'b',status:'pass',evidence:true,
  environment:({'core-dotnet':'offline','focus-logic':'logic','focus-web':'browser','focus-native':'native-policy','remote-base':'remote-emby','remote-hdr':'remote-emby'})[name]??'local-emby',
  migratedRoute:true,isolatedExpiry:true,validated:true,actualPackage:true,detailPath:true,internal:true,external:true,input:'external-ui',
  results:[{}],category:({'remote-base':'sdr','remote-hdr':'hdr'})[name],resume:true,stops:true,platform:'windows',
  attempt:'test',configuration:'Release',identityVerified:true,sessionVerified:true,packageHash:'b'}));
const evaluate=rows=>gate(plan,rows,'b','r').status;
test('a package hash without dependency evidence cannot pass the local Store check',()=>{
  const receipt={dv5Enabled:true,sha256:'b',status:'local-package-only',dependencyInventorySha256:'A'.repeat(64)};
  const candidate={run:'r',build:'b',case:'store-package',environment:'unsigned-msix',
    status:'pass',evidence:true,receipt,dependencies:10,verifiedFiles:32};
  const check=change=>gate({cases:['store-package']},[{...candidate,...change}],'b','r').status;
  assert.equal(check({}),'pass');
  for(const change of [{dependencies:undefined},{dependencies:9},{verifiedFiles:31},{receipt:{...receipt,dependencyInventorySha256:''}},
    {receipt:{...receipt,sha256:'stale'}}]) assert.equal(check(change),'unverified');
});
test('reject missing, duplicate, stale, injected and synthetic evidence',()=>{
  assert.equal(evaluate(reports),'pass');
  assert.equal(evaluate(reports.map(r=>({...r,input:'scripted-methods'}))),'unverified');
  assert.equal(evaluate(reports.slice(1)),'unverified');
  assert.equal(evaluate([...reports,...reports]),'unverified');
  for (const change of [{build:'old'},{run:'old'},{injected:true},{external:false},{environment:'fixture'},{detailPath:false}]) {
    assert.equal(evaluate(reports.map(r=>({...r,...change}))),'unverified');
  }
});
test('only an independently proven outage permits local-only',()=>{
  const remote=change=>evaluate(reports.map(r=>r.case==='remote-base'?{...r,...change}:r));
  const outage={attempted:true,status:'unavailable',independentOutage:true};
  assert.equal(remote(outage),'local-only');
  assert.equal(remote({...outage,clientError:true}),'unverified');
  assert.equal(remote({...outage,independentOutage:false}),'unverified');
  assert.equal(remote({status:'fail'}),'fail');
});

test('focus layers are additive without relaxing playback evidence',()=>{
  const decoder=['src/NoiraPlayer.Native/Media/VideoDecoder.cpp'];
  const plan=select(decoder);
  assert.ok(plan.cases.includes('focus-logic') && !plan.cases.includes('focus-web'));
  assert.ok(plan.cases.includes('hdr') && plan.cases.includes('remote-base'));
  for(const p of [select(decoder,{full:true}),select([]),select(['src/NoiraPlayer.Web/src/styles.css'])])
    assert.ok(p.cases.includes('focus-web') && p.cases.includes('focus-logic'));
  const logic=select([],{single:'focus-logic'});
  assert.deepEqual(logic.cases,['focus-logic','focus-native']);
  assert.equal(gate(logic,reports.filter(r=>r.case!=='focus-logic'),'b','r').status,'unverified');
});

test('route proof includes both current storage and the independent migrated account',()=>{
  const row={run:'r',build:'b',case:'routes-bridge',evidence:true,environment:'bridge-loopback',
    status:'pass',validated:true,migratedRoute:true,isolatedExpiry:true};
  const check=change=>gate({cases:[row.case]},[{...row,...change}],'b','r').status;
  assert.equal(check({}),'pass');
  for(const key of ['migratedRoute','isolatedExpiry']) assert.equal(check({[key]:false}),'unverified');
});
