import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { routeEvidence, runRoutes } from './routes.mjs';

const live=['first-login','add-1','select-1','select-0'];
const output=(stages,status=0)=>({stdout:stages.join('\r\n')+'\r\n',status});

test('requires each route, return to primary and clean exit without a live logout',()=>{
  const result=routeEvidence(output(live),true,2);
  assert.equal(result.validated,true);
  assert.equal(result.migratedRoute,undefined);
  assert.equal(result.isolatedExpiry,undefined);
  for(const stages of [live.slice(0,-1),live.toReversed(),live.slice(1),[...live,'extra'],
      [...live,'legacy-route'],[...live,'logout'],[...live,'isolated-expiry']])
    assert.equal(routeEvidence(output(stages),true,2).validated,false);
  assert.equal(routeEvidence(output(live,1),true,2).validated,false);
  assert.equal(routeEvidence(output(live),true,3).validated,false);
  assert.equal(routeEvidence(output(live),false,2).validated,false);
});

test('offline evidence requires migration, a persisted route switch and isolated expiry after renewal',()=>{
  const steps=['first-login','add-1','add-2','add-3','add-4','select-1','select-2','select-3','select-4',
    'select-0','reject','expiry','renew','legacy-route','logout','isolated-expiry'];
  const result=routeEvidence(output(steps),false,5);
  assert.equal(result.validated,true);
  assert.equal(result.migratedRoute,true);
  assert.equal(result.isolatedExpiry,true);
  for(const transcript of [...steps.map(step=>output(steps.filter(s=>s!==step))),
      output([...steps.slice(0,-3),'logout']),output([...steps,'isolated-expiry']),output(steps,1),
      output([...steps.slice(0,-3),'logout','legacy-route','isolated-expiry'])]){
    const rejected=routeEvidence(transcript,false,5);
    assert.equal(rejected.validated,false);
    assert.equal(rejected.migratedRoute,undefined);
    assert.equal(rejected.isolatedExpiry,undefined);
  }
  const failed=routeEvidence(output([...steps.slice(0,-1),'failed-isolated-expiry'],1),false,5);
  assert.equal(failed.reason,'route-probe-isolated-expiry');
});

test('reports a known error category only at the exact failed step',()=>{
  const evidence=message=>routeEvidence(output(['first-login',message],1),true,2);
  for(const code of ['tls','timeout','identity','denied','expired','redirect','unavailable']){
    const result=evidence('failed-add-1 '+code);
    assert.equal(result.validated,false);
    assert.equal(result.reason,'route-probe-add-1');
    assert.equal(result.category,code);
  }
  for(const message of ['failed-add-1 private','failed-add-1 tls private','failed-select-1 tls']){
    assert.equal(evidence(message).category,undefined);
    assert.doesNotMatch(JSON.stringify(evidence(message)),/private/);
  }
});

test('unexpected probe output is discarded even on cleanup failure',()=>{
  const result=routeEvidence(output(['first-login','failed-add-1 private-data','failed-cleanup'],1),false,5);
  assert.equal(result.reason,'route-probe-add-1');
  assert.equal(result.cleanup,false);
  assert.doesNotMatch(JSON.stringify(result),/private-data/);
});

test('live needs explicit QA and a named main plus an alternate, without leaking configuration',t=>{
  const folder=mkdtempSync(join(tmpdir(),'noira-routes-'));
  t.after(()=>rmSync(folder,{recursive:true,force:true}));
  const account={username:'private-user',password:'private-password',lines:new Map([['private-alias','https://private.invalid']])};
  const missingMain={...account,lines:new Map([...account.lines,['other','https://other.invalid']])};
  const ready={...account,lines:new Map([...account.lines,['main','https://main.invalid']])};
  for(const options of [{qa:true},{qa:true,account},{qa:true,account:missingMain},{qa:false,account:ready}]) {
    runRoutes('.',folder,(name,run)=>{
      assert.equal(name,'routes-live');
      assert.equal(run().status,'unverified');
    },{cases:['routes-live'],...options});
    assert.doesNotMatch(readFileSync(join(folder,'routes-live.json'),'utf8'),/private/);
  }
});
