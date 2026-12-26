import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {driveRelease,runDesktop} from './release-driver.mjs';
import {assessRoutes} from './release-evidence.mjs';
import {digest} from './identity.mjs';
import {controlId} from '../../src/NoiraPlayer.Web/src/focus/controlId.ts';

const lines=['https://primary.example.test','https://edge.example.test','https://other.example.test'];
const login={serverUrl:lines[0],username:'synthetic-user',password:'synthetic-secret',lines};
const target={name:'Synthetic title',itemId:'synthetic-item',sourceId:'synthetic-version'};
const opts={version:'1.2.3.0',run:'a'.repeat(32),login,target,layout:'local',family:'example',files:[]};

// Script the boundary at the OS, not assertions or outcomes. The production
// driver sees the same startup nonce, per-open sequence and monotonic clocks.
function desktop({initial=0,picker=false,stale=false,omit=false,rollback=false,wrongSource=false,trust=false}={}){
  let t=1720000000000,pid=10,trace=[],open=0,active=initial,entered=false;
  const sent=[];
  const stamp=()=>String(pid).padStart(32,'0');
  const tag=value=>digest(stamp()+'\n'+value);
  const write=(name,...args)=>trace.push([t,pid,stamp(),trace.length+1,open,name,...args].join(' '));
  const session=()=>write('session',tag(lines[active]||'https://foreign.example.test'),tag(login.username));
  const play=()=>{
    write('open',tag(lines[active]),tag(login.username),tag(target.itemId),tag(wrongSource?'another':target.sourceId),0,1,-1);
    write('metrics',7,11,13);
    entered=true;
  };
  const io={
    now:()=>t,sleep:async n=>{t+=n;},read:()=>[...trace],close:()=>{},
    async send(c){
      sent.push(c);t+=6;
      if(c.op==='start'){
        pid++;trace=[];open=0;
        const started=(BigInt(t+(stale?3000:0))*10000n+116444736000000000n).toString();
        write('launch',opts.version);
        if(active===null) write('session-missing');else session();
        return {pid,started};
      }
      if(c.op==='ready') return {ready:true};
      if(c.op==='exists'&&c.id==='auth:server-url'&&picker) return {exists:false};
      if(c.op==='exists') return {exists:c.route?!trust:c.native?false:true};
      if(c.op==='submit'){
        if(c.address.route) return {};
        active=0;session();
      }
      if(c.op==='click'&&c.route){
        active=lines.indexOf(c.route);
        if(c.player){
          if(rollback) write('route-rollback');
          else {open++;write('route-check',tag(lines[active]));play();write('route-commit',tag(lines[active]));write('metrics',30,40,50);}
        } else session();
      }
      if(c.op==='click'&&['details-action:play','details-action:restart'].includes(c.id)){open++;play();}
      if(c.op==='key'&&c.key===32){
        if(entered) write('paused',123);else write('resume',123);
        entered=!entered;
      }
      if(c.op==='key'&&c.key===37) write('seek-complete');
      if(c.op==='key'&&c.key===27&&entered){
        write('returned');
        if(!omit) write('stop-report','accepted');
        entered=false;
      }
      return {};
    }
  };
  return {io,sent};
}

test('registered route flow verifies a restored alternate, all other addresses, cold restart and restoration',async()=>{
  const {io,sent}=desktop({initial:1});
  const app=await runDesktop({...opts,scenario:'routes'},io);
  assert.equal(app.status,'pass',app.reason);
  assert.equal(assessRoutes(app,login).status,'pass',assessRoutes(app,login).reason);
  assert.deepEqual(sent.filter(e=>e.route).filter(e=>e.op==='click').map(e=>e.route),[lines[0],lines[2],lines[1]]);
  assert.equal(app.starts.length,2);
  assert.equal(sent.some(e=>e.op==='edit'),false);
  assert.doesNotMatch(JSON.stringify(app),/synthetic-|example.test/);
});

test('sign in on the real form only for a cold session and never accept an ambiguous trust prompt',async()=>{
  const {io,sent}=desktop({initial:null,trust:true});
  const app=await runDesktop({...opts,scenario:'routes'},io);
  assert.equal(app.status,'unverified');
  assert.equal(app.reason,'route-not-added');
  assert.equal(sent.filter(e=>e.op==='submit'&&e.address.route).length,1);
  const secret=sent.find(e=>e.id==='auth:password');
  assert.equal(secret.value,login.password);
  assert.deepEqual(secret.address,{host:'primary.example.test',scheme:'https',port:'443',username:login.username,route:false,value:lines[0]+':443'});
  assert.doesNotMatch(JSON.stringify(app),/synthetic-|example.test/);
});

test('missing session with saved servers goes through Add before editing',async()=>{
  const {io,sent}=desktop({initial:null,picker:true});
  const app=await runDesktop({...opts,scenario:'routes'},io);
  assert.equal(app.status,'pass',app.reason);
  const add=sent.findIndex(e=>e.op==='click'&&e.id==='server:add');
  assert.ok(add>0&&add<sent.findIndex(e=>e.op==='edit'));
});

test('server ownership and process lifetimes are checked before login, navigation or media actions',async()=>{
  for(const args of [{initial:5},{stale:true}]){
    const {io,sent}=desktop(args);
    const app=await runDesktop({...opts,scenario:'routes'},io);
    assert.equal(app.status,'unverified');
    assert.ok(sent.every(e=>['start','ready','stop'].includes(e.op)));
  }
});

test('normal playback issues real control requests and shares the replay with a route round trip',async()=>{
  const {io,sent}=desktop();
  const app=await runDesktop({...opts,login:{...login,alternate:lines[1]},onCapture:v=>sent.push({op:'observe',...v})},io);
  assert.equal(app.status,'pass',app.reason);
  assert.equal(sent.filter(e=>e.op==='observe').length,1);
  assert.ok(sent.findIndex(e=>e.op==='observe')<sent.findIndex(e=>e.op==='click'&&['details-action:play','details-action:restart'].includes(e.id)));
  assert.deepEqual(app.actions.filter(a=>a.action.startsWith('seek-')).map(a=>a.action),['seek-right','seek-right','seek-left']);
  assert.deepEqual(sent.filter(e=>e.player).map(e=>e.route),lines.slice(0,2).reverse());
  assert.equal(app.actions.filter(e=>e.action==='return-key').length,2);
  assert.doesNotMatch(JSON.stringify(app),/synthetic-|example.test/);
});

test('wrong source and rollback fail while a missing receipt cannot pass',async()=>{
  for(const [issue,status] of [['wrongSource','fail'],['rollback','fail'],['omit','unverified']]){
    const {io}=desktop({[issue]:true});
    const app=await runDesktop({...opts,login:{...login,alternate:lines[1]},onCapture:()=>{}},io);
    assert.equal(app.status,status,issue);
  }
});

test('loss of the worker during cleanup blocks any further application attempts',async()=>{
  const {io}=desktop({wrongSource:true});
  const send=io.send;
  io.send=command=>{
    if(command.op==='stop') throw Error('worker lost');
    return send(command);
  };
  const app=await runDesktop({...opts,onCapture:()=>{}},io);
  assert.notEqual(app.status,'pass');
  assert.equal(app.restorePending,true);
});
test('reject unsafe destinations before looking for an installed application',async()=>{
  for(const [scenario,serverUrl] of [['marked',lines[0]],['routes','http://unsafe.example.test'],['routes','https://user:token@redirect.example.test']]){
    const app=await driveRelease({...opts,scenario,login:{...login,serverUrl,lines:[serverUrl]}});
    assert.equal(app.reason,'invalid-server');
    assert.deepEqual(app.actions,[]);
  }
});

test('Windows worker never types global text, logs command values or alters package/loopback access',()=>{
  const ps=readFileSync(new URL('./ReleaseUI.ps1',import.meta.url),'utf8');
  assert.doesNotMatch(ps,/SendKeys|Get-Clipboard|Set-Clipboard|Add-AppxPackage|Stop-Process|LoopbackExempt|Write-Host|Write-Error|noira-fixture/i);
  assert.match(ps,/\.IsPassword -ne \$protected/);
  assert.match(ps,/ActivateApplication\(app, "", 0, out pid\)/);
  assert.match(ps,/Assert-Address \$command\.address/);
  assert.ok(!controlId('search-card:'+target.itemId).includes(target.itemId));
  assert.ok(!controlId('choice:4',target.sourceId).includes(target.sourceId));
  assert.equal(controlId('search-input'),'search-input');
  assert.equal(controlId('home:'+target.itemId),undefined);
});

test('controlled clip uses the normal restart control only on the first open',async()=>{
  const {io,sent}=desktop();
  const app=await runDesktop({...opts,scenario:'marked',onCapture:()=>{}},io);
  assert.equal(app.status,'pass');
  assert.deepEqual(sent.filter(e=>e.op==='click'&&['details-action:play','details-action:restart'].includes(e.id)).map(e=>e.id),
    ['details-action:restart','details-action:play']);
});

test('an unexpected resume control or the wrong initial ticks cannot authorize playback',async()=>{
  for(const [expectedTicks,reason] of [[0,'detail-progress-mismatch'],[300000000,'start-position-mismatch']]){
    const {io,sent}=desktop();
    const result=await runDesktop({...opts,expectedTicks,serverTicks:expectedTicks,onCapture:()=>{}},io);
    assert.equal(result.status,'fail');
    assert.equal(result.reason,reason);
    assert.equal(sent.some(c=>c.op==='click'&&c.id==='details-action:restart'),false);
  }
});

test('an unexpected or no longer eligible restart is never clicked during performance playback',async()=>{
  for(const serverTicks of [0,12345]){
    const {io,sent}=desktop();
    let checked=false;
    const result=await runDesktop({...opts,performance:true,expectedTicks:0,serverTicks,onCapture:()=>{},
      authorizeRestart:async()=>{checked=true;return false;}},io);
    assert.equal(checked,serverTicks>0);
    assert.equal(result.reason,serverTicks?'restart-approval-changed':'detail-progress-mismatch');
    assert.equal(sent.some(c=>c.op==='click'&&c.id==='details-action:restart'),false);
  }
});
