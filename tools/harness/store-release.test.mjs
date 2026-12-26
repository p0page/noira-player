import test from 'node:test';
import assert from 'node:assert/strict';
import {packageVersion,releaseSummary} from './store-release.mjs';
import {digest} from './identity.mjs';

test('Store versions reserve the last component and reject malformed values',()=>{
  assert.equal(packageVersion('1.0.10'),'1.0.10.0');
  for(const value of [undefined,'1.0','0.1.2','1.00.0','1.0.1.0','1.2.65536','1.2.x','1.2.3/..'])
    assert.throws(()=>packageVersion(value));
});
test('only external submission may remain unverified in a local handoff',()=>{
  const bytes=Buffer.from('fixture'),build=digest(bytes),version='1.0.1.0';
  const cases=['store-package','session-isolation','media-transport','store-listing','store-engine',
    'store-upstream-inputs','store-pages','store-identity','detector-tests','source-consistency'];
  const checks=cases.map(name=>({case:name,status:'pass'}));
  checks[0].receipt={sha256:build,status:'local-package-only',version,publishable:false,
    partnerIdentity:'verify-in-partner-center'};
  checks.push({case:'store-submission',status:'unverified',pending:['WACK']});
  const original={head:'h',scope:'store',status:'unverified',build,checks,failed:[],
    missing:['store-submission'],incomplete:['store-submission']};
  const verify=r=>releaseSummary(r,'h',version,bytes);
  assert.equal(verify(original).uploaded,false);
  for(const mutate of [r=>r.checks.splice(1,1),r=>r.checks[2].status='fail',r=>r.head='old',
    r=>r.checks[0].receipt.version='1.0.0.0',r=>r.checks[0].receipt.partnerIdentity='placeholder',
    r=>r.missing.push('store-pages'),r=>r.build='wrong',r=>r.failed.push('detector-tests')]){
    const row=structuredClone(original);
    mutate(row);
    assert.throws(()=>verify(row));
  }
});
