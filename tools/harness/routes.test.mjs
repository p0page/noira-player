import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gate } from './policy.mjs';
import { routeEvidence, runRoutes } from './routes.mjs';

const live=['first-login','add-1','select-1','select-0'];
const output=(stages,status=0)=>({stdout:stages.join('\r\n')+'\r\n',status});

test('requires each route, return to primary and clean exit without a live logout',()=>{
  assert.equal(routeEvidence(output(live),true,2).validated,true);
  for(const stages of [live.slice(0,-1),live.toReversed(),live.slice(1),[...live,'extra']])
    assert.equal(routeEvidence(output(stages),true,2).validated,false);
  assert.equal(routeEvidence(output(live,1),true,2).validated,false);
  assert.equal(routeEvidence(output(live),true,3).validated,false);
  assert.equal(routeEvidence(output(live),false,2).validated,false);
});

test('offline evidence includes rejection, expiry and renewal after five-route round trip',()=>{
  const steps=['first-login','add-1','add-2','add-3','add-4','select-1','select-2','select-3','select-4',
    'select-0','reject','expiry','renew','logout'];
  assert.equal(routeEvidence(output(steps),false,5).validated,true);
  for(const step of steps)
    assert.equal(routeEvidence(output(steps.filter(s=>s!==step)),false,5).validated,false);
});

test('offline routes also require the Debug-only isolated-directory expiry proof',()=>{
  const release=['first-login','add-1','select-1','select-0','reject','expiry','renew','logout'];
  const debug=[...release,'isolated-expiry'];
  assert.equal(routeEvidence(output(release),false,2,true).validated,false);
  assert.equal(routeEvidence(output(debug),false,2,true).validated,true);
  assert.equal(routeEvidence(output(debug),false,2).validated,false);
  assert.equal(routeEvidence(output([...debug,'isolated-expiry']),false,2,true).validated,false);
  assert.equal(routeEvidence(output(debug,1),false,2,true).validated,false);

  const report={case:'routes-bridge',status:'pass',evidence:true,validated:true,
    build:'b',run:'r',environment:'bridge-loopback'};
  const assess=()=>gate({cases:['routes-bridge']},[report],'b','r').status;
  assert.equal(assess(),'unverified');
  report.isolatedExpiry=true;
  assert.equal(assess(),'pass');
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
