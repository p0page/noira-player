import {execFileSync,spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {packageFiles,digest} from './identity.mjs';
import {diagnostics,lifecycleFailure} from './release-evidence.mjs';
import {controlId} from '../../src/NoiraPlayer.Web/src/focus/controlId.ts';

const script=fileURLToPath(new URL('./ReleaseUI.ps1',import.meta.url));
const defaults=fileURLToPath(new URL('../../src/NoiraPlayer.App/bin/Dv5/AppxLayouts/Release/x64/NativeAot',import.meta.url));
const flags=['-NoProfile','-NonInteractive','-File',script];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const endpoint=s=>new URL(s).href.replace(/\/+$/,'');
const names={manage:['管理线路','Manage routes'],add:['添加线路','Add route'],servers:['切换服务器','Switch server']};
class Unavailable extends Error {}
class Mismatch extends Unavailable {}
function verify(condition,code) {
  if(!condition) throw new Mismatch(code);
}
function requireState(condition,code) {
  if(!condition) throw new Unavailable(code);
}

// Inspect the installed identity, not a second registration under a QA name.
// The runner additionally verifies the binaries against the Release build.
export function releasePackage() {
  try {
    const layout=resolve(process.env.NOIRA_RELEASE_LAYOUT||defaults);
    const pkg=JSON.parse(execFileSync('pwsh.exe',[...flags,'-Inspect'],{
      encoding:'utf8',input:JSON.stringify({layout}),windowsHide:true,timeout:15000,stdio:'pipe'
    }));
    if(pkg.error||!pkg.family||!pkg.layout||!pkg.version) throw new Error();
    const files=packageFiles(pkg.layout);
    if(!same(files,packageFiles(layout))) throw new Error();
    return {...pkg,files};
  } catch { throw new Error('Unable to verify installed Release package'); }
}

// No command-line tokens or temporary login files. The worker can only address
// the CoreWindow child of the foreground application that it just launched.
function windows() {
  const child=spawn('pwsh.exe',flags,{stdio:['pipe','pipe','ignore'],windowsHide:true});
  child.on('error',()=>{});
  child.stdin.on('error',()=>{});
  const responses=createInterface({input:child.stdout,crlfDelay:Infinity})[Symbol.asyncIterator]();
  return {
    async send(c) {
      let timer;
      try {
        child.stdin.write(JSON.stringify(c)+'\n');
        const reply=await Promise.race([responses.next(),new Promise((_,reject)=>{
          timer=setTimeout(()=>{
            child.kill(); // The worker alone. Never target a process by name.
            reject(new Unavailable('uia-timeout'));
          },20000);
        })]);
        requireState(!reply.done,'uia-offline');
        const value=JSON.parse(reply.value);
        requireState(!value.error,/^uia-[a-z-]{1,25}$/.test(value.error)?value.error:'uia-unavailable');
        return value;
      } finally { clearTimeout(timer); }
    },
    read({pid},family) {
      const path=join(process.env.LOCALAPPDATA,'Packages',family,'LocalState','diagnostics-'+pid+'.log');
      try {
        const s=readFileSync(path,'utf8').replace(/^\uFEFF/,'');
        return s.split(/\r?\n/).slice(0,-1);
      } catch { return []; }
    },
    close(){
      child.stdin.end();
      const timeout=setTimeout(()=>{if(child.exitCode===null) child.kill();},3000);
      timeout.unref();
      child.once('exit',()=>clearTimeout(timeout));
    },
    now:Date.now,sleep:delay
  };
}

function authorizedLoopback(family) {
  try {
    return execFileSync('CheckNetIsolation.exe',['LoopbackExempt','-s'],{encoding:'utf8',windowsHide:true,timeout:8000,stdio:'pipe'})
      .toLowerCase().split(/[^a-z0-9_.-]+/).includes(family.toLowerCase());
  } catch { return false; }
}

function loginLines(login) {
  const main=endpoint(login.serverUrl);
  const urls=(login.lines||[main,...(login.alternate?[login.alternate]:[])]).map(endpoint);
  requireState(main===urls[0]&&new Set(urls).size===urls.length&&
    (!login.alternate||urls.slice(1).includes(endpoint(login.alternate))),'invalid-routes');
  return urls;
}

function address(url,username) {
  const u=new URL(url);
  const port=u.port||(u.protocol==='https:'?'443':'80');
  const host=u.hostname+u.pathname.replace(/\/+$/,'');
  return {host,port,scheme:u.protocol.slice(0,-1),username,route:!username,
    value:u.protocol+'//'+u.hostname+':'+port+u.pathname.replace(/\/+$/,'')};
}
function sessionIndex(e,login) {
  if(!login||!e||e.name!=='session'||digest(e.nonce+'\n'+login.username)!==e.args[1]) return -1;
  return loginLines(login).findIndex(url=>digest(e.nonce+'\n'+url)===e.args[0]);
}

// The implementation below also runs against a scripted, non-interactive
// transport in tests. It does not accept app-supplied navigation instructions.
export async function runDesktop(options,io) {
  const {run,layout,version,family,files,login,previous,scenario,target,onCapture}=options;
  const {sleep,now}=io;
  const actions=[],starts=[],lines=[];
  const result={run,files,version,family,actions,starts,lines};
  const urls=loginLines(login);
  const mark=(action,index)=>actions.push({t:now(),action,...(index==null?{}:{index})});
  const call=(op,data={})=>io.send({op,...data});
  const click=id=>call('click',{id});
  const exists=async data=>(await call('exists',data)).exists;
  const edit=(id,value,address)=>call('edit',{id,value,address});
  const key=k=>call('key',{key:k});
  let owned,latest=[],previousNumber,initial,current,rows=[],pendingSelection=false,pendingSwitch=false;
  function collect() {
    const fresh=io.read(owned,family);
    const parsed=diagnostics(fresh,[owned],version);
    if(!parsed) return false;
    requireState(fresh.length>=latest.length&&(!latest.length||fresh[0]===latest[0]),'diagnostics-replaced');
    latest=fresh;
    rows=parsed[0];
    return true;
  }
  async function until(read,why,ms=18000) {
    const deadline=now()+ms;
    do {
      const found=await read();
      if(found) return found;
      await sleep(150);
    } while(now()<deadline);
    throw new Unavailable(why);
  }
  const event=(name,id,after=0,ms)=>until(()=>{
    if(!collect()) return;
    requireState(!rows.some(e=>e.name==='dv5-extension-unavailable'),'dv5-extension-unavailable');
    const error=rows.find(e=>lifecycleFailure(e)||['open-failed','route-rollback','dv5-disabled','dv5-conversion-failed'].includes(e.name)||
      (e.name==='stop-report'&&e.args[0]==='failed'));
    if(error) throw new Mismatch(error.name);
    return rows.find(e=>e.name===name&&(!id||e.id===id)&&e.seq>after);
  },'missing-'+name,ms);
  async function waitHome(){
    await until(()=>exists({id:'guide:search'}),'missing-home');
  }
  async function start(restart=false) {
    latest=[];rows=[];
    owned=await call('start',{layout,version,family});
    starts.push(owned);
    if(!result.pid) Object.assign(result,owned);
    mark(restart?'restarted':'launched');
    await until(async()=>(await call('ready')).ready,'foreground-unavailable');
    const e=await until(()=>collect()&&rows.findLast(r=>['session','session-missing'].includes(r.name)),'no-session-evidence',30000);
    return e;
  }
  async function stop(){
    if(!owned) return;
    await call('stop');
    requireState(collect(),'incomplete-diagnostics');
    lines.push(...latest);
    owned=null;
    mark('stopped');
  }
  async function verifySession(account,index,after){
    const e=await until(()=>collect()&&rows.findLast(r=>r.seq>after&&r.name==='session'),'session-not-updated',38000);
    verify(sessionIndex(e,account)===index,'wrong-session');
    await waitHome();
    return index;
  }
  async function serverPicker(){
    await click('guide:logout');
    await call('click',{names:names.servers});
    return (await call('selected')).number;
  }
  async function restoreAccount() {
    const wanted=previousNumber;
    if(!wanted) return;
    let n=await serverPicker();
    for(let step=0;step<20 && n!==wanted;step++){
      await key(39);
      await sleep(200);
      if(await exists({id:'server:add',focused:true})) { await key(39); await sleep(200); }
      n=(await call('selected')).number;
    }
    requireState(n===wanted,'previous-account-unavailable');
    requireState(collect(),'incomplete-diagnostics');
    const after=rows.at(-1).seq;
    await click('server:select');
    await verifySession(previous,previousIndex,after);
    mark('account-restored');
    previousNumber=null;
  }
  let previousIndex=-1;
  async function signIn(e){
    const i=sessionIndex(e,login);
    if(i>=0) { await waitHome();mark('restored',i);return i; }
    if(e.name==='session'){
      previousIndex=sessionIndex(e,previous);
      requireState(previousIndex>=0&&scenario&&scenario!=='routes','unexpected-account');
      previousNumber=await serverPicker();
      await click('server:add');
    } else {
      const entry=await until(async()=>{
        if(await exists({id:'auth:server-url',edit:true})) return 'form';
        if(await exists({id:'server:add'})) return 'picker';
      },'login-entry-unavailable');
      if(entry==='picker') await click('server:add');
    }
    const destination=address(urls[0],login.username);
    await edit('auth:server-url',destination.value);
    await edit('auth:username',login.username);
    await edit('auth:password',login.password,destination);
    mark('login-submit');
    await call('submit',{address:destination});
    await verifySession(login,0,e.seq);
    mark('home',0);
    return 0;
  }
  async function prepareRoutes(indexes){
    await click('guide:logout');
    await call('click',{names:names.manage});
    await call('check',{names:names.add});
    for(const index of indexes){
      const route=urls[index];
      if(await exists({route})) continue;
      await call('click',{names:names.add});
      const dest=address(route);
      await edit('route:url',dest.value);
      mark('route-add',index);
      await call('submit',{address:dest}); // never repeat a trust confirmation
      await until(()=>exists({route}),'route-not-added',30000);
    }
    await click('choice:close');
    await call('check',{names:names.manage});
    await click('choice:close');
    await waitHome();
  }
  async function select(index){
    await click('guide:logout');
    await call('check',{names:names.manage});
    requireState(collect()&&sessionIndex(rows.findLast(e=>e.name==='session'),login)===current,'session-changed');
    const after=rows.at(-1).seq;
    mark('route-select',index);pendingSelection=true;
    await call('click',{route:urls[index]});
    current=await verifySession(login,index,after);
    mark('route-selected',index);pendingSelection=false;
  }
  async function routes(){
    requireState(urls.length>1,'alternate-required');
    const changes=urls.map((_,i)=>i).filter(i=>i!==initial);
    await prepareRoutes(changes);
    for(const i of changes) await select(i);
    await stop();
    const restart=await start(true);
    verify(sessionIndex(restart,login)===current,'wrong-persisted-session');
    await waitHome();
    mark('route-persisted',current);
  }
  async function open(id){
    await click('details-action:source');
    await click(controlId('choice:0',target.sourceId));
    mark('source-select');
    await call('check',{id:'details-action:play'});
    requireState(collect()&&sessionIndex(rows.findLast(r=>r.name==='session'),login)===0,'account-changed');
    if(id===1){
      await onCapture({...owned});
      await sleep(1150);
    }
    // The product's explicit restart action is used only for a controlled
    // workload. Never change normal QA resume or overwrite the saved state.
    const fixed=id===1&&(!!scenario||options.performance===true);
    const restartAvailable=id===1&&await exists({id:'details-action:restart'});
    if(id===1&&options.serverTicks!==undefined)
      verify(restartAvailable===(options.serverTicks>0),'detail-progress-mismatch');
    const restart=fixed&&restartAvailable;
    if(restart&&!scenario){
      requireState(options.serverTicks>0&&await options.authorizeRestart?.(),'restart-approval-changed');
      requireState(collect()&&sessionIndex(rows.findLast(r=>r.name==='session'),login)===0,'account-changed');
    }
    if(restart) mark('restart-selected');
    mark(id===1?'play-click':'replay-click');
    await click(restart?'details-action:restart':'details-action:play');
    const opened=await event('open',id,0,40000);
    if(id===1&&options.expectedTicks!==undefined)
      verify(opened.args[4]===String(options.expectedTicks),'start-position-mismatch');
    if(fixed) requireState(opened.args[4]==='0','fixed-start-unavailable');
    const expected=[urls[0],login.username,target.itemId,target.sourceId];
    verify(expected.every((v,i)=>opened.args[i]===digest(opened.nonce+'\n'+v)),'unexpected-source');
    await event('metrics',id,opened.seq,40000);
  }
  async function back(id){
    mark('back');
    await key(27);
    const returned=await event('returned',id);
    await until(()=>exists({id:'details-action:play',focused:true}),'return-focus',3000);
    mark('return-focus');
    await key(39);
    await sleep(440);
    const adjacent=await until(async()=>{
      for(const action of ['restart','favorite','local','episodes']){
        const id='details-action:'+action;
        if(await exists({id,focused:true})) return id;
      }
    },'no-return-key',2400);
    await call('focus',{id:adjacent});
    mark('return-key');
    await event('stop-report',id);
    if(id===1) await sleep(Math.max(0,returned.t+5200-now()));
  }
  async function tracks(){
    async function set(native,state){
      await key(77);
      await call('track',{native,state});
      await clickOptionsClose();
      // Wait until the controls no longer overlap the subtitle region.
      await sleep(6000);
    }
    async function clickOptionsClose(){
      await call('click',{native:'CloseOptionsButton'});
      await until(async()=>!(await exists({native:'CloseOptionsButton'})),'track-overlay');
    }
    await set('AudioStreamBox','alternate');
    await event('audio-switch',1);
    mark('audio-switch');
    for(const [state,label,hold] of [['off','subtitle-initial-off',4000],['on','subtitle-on',5100],['off','subtitle-off',4100]]){
      const seq=rows.at(-1).seq;
      await set('SubtitleStreamBox',state);
      if(label!=='subtitle-initial-off') await event('subtitle-switch',1,seq);
      mark(label);
      await sleep(hold);
    }
  }
  async function switchTo(url,id){
    await key(40);
    await call('click',{native:'RouteButton'});
    pendingSwitch=true;
    mark(id===3?'route-outbound':'route-home');
    await call('click',{route:url,player:true});
    const commit=await event('route-commit',id,0,32000);
    verify(commit.args[0]===digest(commit.nonce+'\n'+url),'wrong-route');
    if(id===4) pendingSwitch=false;
    await event('metrics',id,commit.seq);
    await sleep(5500);
  }
  async function playback(){
    if(login.alternate) await prepareRoutes([0,urls.indexOf(endpoint(login.alternate))]);
    if(current!==0) await select(0);
    await click('guide:search');mark('search-entry');
    await edit('search-input',target.name);mark('search');
    await click(controlId('search-card:'+encodeURIComponent(target.itemId.trim())));mark('card-click');
    await open(1);
    if(scenario==='soak') {
      // The budget refers to the measured memory window, not time since input.
      await sleep(600000);
      await until(()=>{
        if(!collect()) return false;
        const memory=rows.filter(e=>e.id===1&&e.name==='memory');
        return memory.length>=60&&memory.at(-1).t-memory[0].t>=600000;
      },'incomplete-memory-window',30000);
    } else await sleep(33000);
    if(scenario==='tracks') await tracks();
    mark('pause');await key(32);
    await event('paused',1);
    await sleep(1450);
    mark('resume');await key(32);
    await event('resume',1);
    await sleep(11500);
    for(const dir of [39,39,37]){
      mark(dir===39?'seek-right':'seek-left');
      await key(dir);await sleep(95);
    }
    await event('seek-complete',1);
    await sleep(12500);
    await back(1);
    options.onFirstStop?.({...result,lines:[...latest]});
    await open(2);
    await sleep(5800);
    if(login.alternate){
      await switchTo(endpoint(login.alternate),3);
      await switchTo(urls[0],4);
    }
    await back(login.alternate?4:2);
    mark('returned');
    if(previousNumber||initial!==0){
      await key(27);
      await waitHome();
    }
  }
  try {
    initial=current=await signIn(await start());
    if(scenario==='routes') await routes();
    else await playback();
    if(current!==initial){
      await select(initial);
      mark('route-restored',initial);
    }
    await restoreAccount();
    await stop();
    result.status='pass';
  } catch(error) {
    result.status=error instanceof Mismatch?'fail':'unverified';
    result.reason=error instanceof Unavailable?error.message:'external-driver-error';
    if(owned){
      try { collect(); } catch {}
      lines.push(...latest);
      if(result.reason!=='uia-timeout' && result.reason!=='uia-offline'){
        try { await call('stop'); } catch { result.restorePending=true; }
      }
    }
    if(previousNumber||current!==initial||pendingSelection||pendingSwitch||
       result.reason==='uia-timeout'||result.reason==='uia-offline') result.restorePending=true;
  } finally {
    io.close();
  }
  return result;
}

export async function driveRelease(options) {
  const {run,layout,files,login,scenario,port,target}=options;
  let pkg;
  try {
    requireState(/^[0-9a-f]{32}$/.test(run)&&login?.username&&login.password,'invalid-target');
    const local=!!scenario&&scenario!=='routes';
    const urls=loginLines(login);
    for(const address of urls){
      const u=new URL(address);
      requireState(!u.username&&!u.password&&!u.search&&!u.hash&&
        (local?u.href==='http://127.0.0.1:'+port+'/emby'&&login.username==='NoiraLab':
        u.protocol==='https:'),'invalid-server');
    }
    requireState(scenario==='routes'||target?.name&&target.itemId&&target.sourceId,'missing-selection');
    pkg=releasePackage();
    requireState(pkg.layout===layout&&same(files,pkg.files),'package-changed');
    if(local) requireState(authorizedLoopback(pkg.family),'loopback-not-authorized');
  } catch(error) {
    return {status:'unverified',run,reason:error instanceof Unavailable?error.message:'release-app-unavailable',
      lines:[],starts:[],actions:[]};
  }
  const app=await runDesktop({...options,...pkg},windows());
  try {
    if(!same(packageFiles(layout),pkg.files)) throw new Error();
  } catch {
    if(app.status!=='fail'){ app.status='unverified';app.reason='package-changed'; }
  }
  return app;
}
