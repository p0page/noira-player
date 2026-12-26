import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,sep} from 'node:path';
import {pathToFileURL} from 'node:url';
import {discover,playbackProgress} from './discover.mjs';
import {targetId} from './identity.mjs';

function fixture(t) {
  const directory=pathToFileURL(mkdtempSync(join(tmpdir(),'noira-discovery-'))+sep);
  t.after(()=>rmSync(directory,{force:true,recursive:true}));
  const serverUrl='https://private.invalid/emby';
  const login={serverUrl,username:'test-account'};
  const account=()=>({username:login.username,password:'fake-password',lines:new Map([['main',serverUrl]])});
  const movie={Id:'42',Name:'private-name',UserData:{Played:false,PlaybackPositionTicks:0}};
  const calls=[];
  const request=async(url,options)=>{
    const path=url.slice(serverUrl.length);
    calls.push([path,options]);
    return {ok:true,json:async()=>{
      if(path==='/Users/AuthenticateByName') return {User:{Id:'uid'},AccessToken:'fake-token'};
      if(path.startsWith('/Users/uid/Items?')) return {Items:[movie,{...movie,Id:'77',UserData:{Played:true,PlaybackPositionTicks:0}},
        {...movie,Id:'83',UserData:{Played:false,PlaybackPositionTicks:1}}]};
      if(path.startsWith('/Users/uid/Items/42?')) return {...movie,MediaSources:[{Id:'source',Name:'Dolby Vision',
        Path:'private-path',MediaStreams:[{Type:'Video',Codec:'secret',Width:3840,VideoRange:'HDR10'},
          {Type:'Audio'},{Type:'Subtitle'}]}]};
      throw Error('unexpected request');
    }};
  };
  return {account,directory,calls,login,request};
}

test('a single authorized metadata page creates private candidates and pins without replacing slots',async t=>{
  const f=fixture(t);
  const result=await discover(['hdr','40','--target','qa'],f);
  assert.equal(result.status,'requires-confirmation');
  assert.equal(result.played,0);
  assert.equal(result.candidates.length,1);
  assert.equal(result.candidates[0].dvHint,true);
  assert.doesNotMatch(JSON.stringify(result),/fake|private|secret|uid|source|test-account/);
  assert.deepEqual(f.calls.map(([path,o])=>[path.split('?')[0],o.method]),[
    ['/Users/AuthenticateByName','POST'],['/Users/uid/Items','GET'],['/Users/uid/Items/42','GET'],['/Sessions/Logout','POST']]);
  assert.match(f.calls[1][0],/StartIndex=40/);
  for(const [path,o] of f.calls) {
    assert.equal(o.redirect,'error');
    assert.doesNotMatch(path,/fake|token|PlaybackInfo|Items\/77/);
  }
  const args=['--pin','dv','hdr-40','0'];
  const offline={directory:f.directory,account:()=>assert.fail('offline pin opened credentials')};
  assert.equal((await discover(args,offline)).status,'pinned');
  const pin=JSON.parse(readFileSync(new URL('dv-fixed.json',f.directory)));
  assert.equal(pin.selection,targetId(pin,f.login));
  assert.notEqual(pin.selection,targetId(pin,{...f.login,username:'other'}));
  assert.doesNotMatch(JSON.stringify(pin),/fake|test-account|private-path|private.invalid/);
  await assert.rejects(discover(args,offline));
  await assert.rejects(discover(['hdr','40','--target','qa'],f));
  assert.equal(f.calls.length,4);
});

test('unbound historical candidates cannot occupy a new fixed slot',async t=>{
  const f=fixture(t);
  const pending=new URL('pending.json',f.directory);
  const args=['--pin','sdr','pending','0'];
  const old={name:'Example',itemId:'42',sourceId:'source'};
  for(const selection of [undefined,'',123,'unbound']) {
    writeFileSync(pending,JSON.stringify([{...old,selection}]));
    await assert.rejects(discover(args,f),/unbound candidate/);
  }
  writeFileSync(pending,JSON.stringify([{...old,selection:targetId(old,f.login)}]));
  assert.equal((await discover(args,f)).status,'pinned');
  assert.equal(f.calls.length,0);
});

test('performance restart accepts an unplayed version or a recent matching position only',async t=>{
  const f=fixture(t),account=f.account(),target={name:'movie',itemId:'42',sourceId:'source'};
  target.selection=targetId(target,f.login);
  const receipt={selection:target.selection,lastTestTicks:640000000,stage:'complete',run:'a'.repeat(32),restartEligible:true};
  const read=(ticks,r=receipt)=>playbackProgress(account,target,r,async(url,options)=>{
    const response=await f.request(url,options);
    if(!url.includes('/Items/42?')) return response;
    const item=await response.json();
    item.UserData.PlaybackPositionTicks=ticks;
    return {ok:true,json:async()=>item};
  });
  const check=async(...args)=>(await read(...args))?.restartEligible===true;
  for(const stage of ['first-stop','interrupted']){
    const r=await read(640000000,{...receipt,stage,interruptedAt:Date.now()});
    assert.equal(r.stage,stage);
    assert.equal(r.restartEligible,false);
  }
  assert.deepEqual(await read(640000000,null),{ticks:640000000,stage:undefined,restartEligible:false});
  assert.equal(await check(0,null),true);
  assert.equal(await check(640000000,null),false);
  assert.equal(await check(620000000),true);
  assert.equal(await check(640000000,{...receipt,restartEligible:false}),false);
  assert.equal(await check(660000001),false);
  assert.equal(await check(640000000,{...receipt,selection:'foreign'}),false);
  delete target.selection;
  assert.equal(await check(0),false);
});

test('no implicit account, invalid arguments, primary loss and server errors are closed and redacted',async t=>{
  const f=fixture(t);
  for(const args of [[],['hdr'],['hdr','-1','--target','qa'],['hdr','64001','--target','qa'],
    ['--pin','sdr','../escape','0'],['--target','something']]) await assert.rejects(discover(args,f));
  await assert.rejects(discover(['--target','qa'],{...f,account:()=>({...f.account(),lines:new Map()})}));
  assert.equal(f.calls.length,0);
  await assert.rejects(discover(['--target','qa'],{...f,request:async()=>{throw Error('fake-password');}}),
    {message:'Private metadata discovery failed'});
});
