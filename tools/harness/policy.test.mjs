import { test } from 'node:test';
import assert from 'node:assert/strict';
import { select,gate } from './policy.mjs';
import { compare,updateBaseline } from './baseline.mjs';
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
  environment:name==='remote-base'?'remote-emby':'local-emby',actualPackage:true,detailPath:true,internal:true,external:true}));
const evaluate=rows=>gate(plan,rows,'b','r').status;
test('reject missing, duplicate, stale, injected and synthetic evidence',()=>{
  assert.equal(evaluate(reports),'pass');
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
const sample=(startup,gap,run)=>({...reports[1],run,normal:true,profile:'device-clip-settings',
  revision:'test',values:{startup,gap}});
const prior=sample(800,50,'old');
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
