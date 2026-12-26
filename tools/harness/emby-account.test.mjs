import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readAccount } from '../emby.mjs';

test('account lookup is lazy, preserves one credential and rejects unsafe or ambiguous routes', t => {
  const root=mkdtempSync(join(tmpdir(),'noira-reader-'));
  const prior=process.env.NOIRA_QA_CONFIG;
  t.after(()=>{
    if (prior===undefined) delete process.env.NOIRA_QA_CONFIG;
    else process.env.NOIRA_QA_CONFIG=prior;
    rmSync(root,{recursive:true,force:true});
  });
  const path=process.env.NOIRA_QA_CONFIG=join(root,'fixture.json');
  const account={serverUrl:'https://one.invalid/emby',username:'user',password:' secret$ '};
  const save=routes=>writeFileSync(path,'\uFEFF'+JSON.stringify({...account,routes}));
  const rejected=()=>assert.throws(readAccount,{message:'Missing or invalid .private/emby-qa.json'});
  rejected();
  save({backup:'https://two.invalid'});
  assert.deepEqual(readAccount(),{username:account.username,password:account.password,
    lines:new Map([['main',account.serverUrl],['backup','https://two.invalid']])});
  for(const bad of [{main:'https://two.invalid'},{other:'http://two.invalid'},
    {other:'https://url:secret@two.invalid'},{'bad key':account.serverUrl},[]]){
    save(bad);
    rejected();
  }
  writeFileSync(path,'{"password":"secret"');
  rejected();
});
