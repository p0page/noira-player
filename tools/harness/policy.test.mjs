import { test } from 'node:test';
import assert from 'node:assert/strict';
import { select,gate } from './policy.mjs';
import { compare,updateBaseline,recordSample } from './baseline.mjs';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('UI, subtitle, major and unknown changes select increasing coverage',()=>{
  assert.equal(select(['src/NoiraPlayer.Web/src/styles.css']).level,'L1');
  const subs=select(['src/NoiraPlayer.App/Subtitle.cs']);
  assert.equal(subs.level,'L2');
  assert.ok(subs.cases.includes('subtitle'));
  assert.equal(select(['src/NoiraPlayer.Native/Media/VideoDecoder.cpp']).level,'L3');
  const unknown=select(['Directory.Build.props']);
  assert.ok(unknown.uncertain && unknown.cases.includes('seek') && unknown.cases.includes('remote-base'));
});
const plan=select(['src/NoiraPlayer.App/MainPage.xaml.cs']);
const reports=plan.cases.map(name=>({case:name,run:'r',build:'b',status:'pass',evidence:true,
  environment:({'focus-logic':'logic','focus-web':'browser','focus-native':'native-policy','remote-base':'remote-emby','remote-hdr':'remote-emby'})[name]??'local-emby',
  validated:true,actualPackage:true,detailPath:true,internal:true,external:true,input:'page-handler'}));
const evaluate=rows=>gate(plan,rows,'b','r').status;
test('a package hash without dependency evidence cannot pass the local Store check',()=>{
  const receipt={sha256:'b',status:'local-package-only',dependencyInventorySha256:'A'.repeat(64)};
  const candidate={run:'r',build:'b',case:'store-package',environment:'unsigned-msix',
    status:'pass',evidence:true,receipt,dependencies:14,verifiedFiles:34};
  const check=change=>gate({cases:['store-package']},[{...candidate,...change}],'b','r').status;
  assert.equal(check({}),'pass');
  for(const change of [{dependencies:undefined},{verifiedFiles:0},{receipt:{...receipt,dependencyInventorySha256:''}},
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

const policy={revision:'test',repeats:3,limits:{
  startup:{max:2000,noise:20,major:100},gap:{max:150,noise:5,major:15}}};
const sample=(startup,gap,run)=>({...reports.find(r=>r.case==='remote-base'),run,normal:true,profile:'device-clip-settings',
  revision:'test',values:{startup,gap}});
const prior=sample(800,50,'old');
test('persistent candidates never mix builds, duplicate attempts or synthetic data',()=>{
  const path=mkdtempSync(join(tmpdir(),'noira-history-'));
  const record=(run,change={})=>recordSample(path,{...prior,run,...change},policy);
  assert.equal(record('a').samples,1);
  assert.equal(record('a').status,'unverified');
  assert.equal(record('b',{build:'other'}).samples,1);
  assert.equal(record('c',{environment:'fixture'}).status,'unverified');
  assert.equal(record('d').promote,false);
  assert.equal(record('e').promote,true);
  assert.equal(record('f',{build:'new',values:{startup:910,gap:50}}).status,'retest');
  assert.equal(record('g',{build:'new',values:{startup:920,gap:50}}).status,'fail');
});
const batch=(...values)=>values.map(([s,g],i)=>sample(s,g,String(i)));
test('absolute and relative regression cannot be retried away',()=>{
  assert.equal(compare(batch([2100,50],[720,45]),prior,policy).status,'fail');
  assert.equal(compare(batch([910,50]),prior,policy).status,'retest');
  assert.equal(compare(batch([910,50],[920,50],[750,50]),prior,policy).status,'fail');
  assert.equal(compare(batch([810,57]),prior,policy).status,'warning');
});
test('promote only repeatable Pareto improvement, never fixtures or missing evidence',()=>{
  const better=batch([705,49],[700,50],[701,50]);
  assert.equal(compare(better,prior,policy).promote,true);
  assert.equal(compare(better.slice(0,1),prior,policy).promote,false);
  assert.equal(compare(batch([700,60],[700,60],[700,60]),prior,policy).promote,false);
  assert.equal(compare(better.map(r=>({...r,environment:'fixture'})),prior,policy).status,'unverified');
  assert.equal(compare(better.map(r=>({...r,external:false})),prior,policy).status,'unverified');
  assert.equal(compare(better,{...prior,profile:'other'},policy).comparable,false);
});
test('stable generations survive a rejected candidate and retain the previous record',()=>{
  const directory=mkdtempSync(join(tmpdir(),'noira-baseline-'));
  const update=rows=>updateBaseline(directory,rows,policy);
  assert.equal(update(batch([810,50],[800,50],[808,50])).promote,true);
  assert.equal(update(batch([700,49],[701,49],[702,49])).promote,true);
  assert.equal(update(batch([910,50],[920,50])).status,'fail');
  assert.equal(readdirSync(join(directory,readdirSync(directory)[0])).length,2);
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
