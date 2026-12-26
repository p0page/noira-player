// The only application playback path. Driver owns UI, observer owns media capture,
// and release-evidence owns the verdict. No app-side login payload or target files.
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { playbackProgress } from './discover.mjs';
import { driveRelease } from './release-driver.mjs';
import { assessPlayback, assessRoutes, firstStopPosition, interruptedPosition } from './release-evidence.mjs';
import { withAppMovie, assessAppMovie } from './app-movies.mjs';
import { digest, packageFiles, targetId } from './identity.mjs';

function observe(dir,pid,scenario,signal){
  const mode=({pq:'marked-pq',marked:'marked',soak:'soak',tracks:'tracks'})[scenario]??'natural';
  return new Promise(resolve=>execFile(join(dir,scenario==='pq'?'observer-pq.exe':'observer.exe'),[String(pid),mode],
    {signal,timeout:scenario==='soak'?850000:210000,maxBuffer:16000000,windowsHide:true},(error,stdout)=>resolve({
      error:error?'observer-failed':null,data:stdout.trim().split(/\r?\n/)})));
}

export function qaLogin(account){
  const serverUrl=account?.lines.get('main');
  if(!serverUrl) return;
  const lines=[serverUrl,...[...account.lines].filter(([key])=>key!=='main').map(([,url])=>url)];
  return {username:account.username,password:account.password,serverUrl,lines};
}

export async function exercise({root,dir,pkg,account,category,scenario,switchRoute=false}) {
  const run=randomUUID().replaceAll('-','');
  const qa=qaLogin(account);
  const routes=scenario==='routes', local=!!scenario&&!routes;
  const performance=process.env.NOIRA_PERF_SAMPLE==='1';
  let restorePending=false,expectedTicks,serverTicks,onFirstStop,authorizeRestart;
  const gap=reason=>({attempt:run,status:'unverified',reason,...(restorePending?{restorePending}:{})});
  const play=async(target,port,login=qa)=>{
    let capture;
    if(!login) return {release:gap('missing-qa-primary')};
    const previous=local&&qa?{username:qa.username,serverUrl:qa.serverUrl,lines:qa.lines}:undefined;
    if(switchRoute&&login.lines.length>1) login={...login,alternate:login.lines[1]};
    const observer=new AbortController();
    const app=await driveRelease({run,...pkg,login,previous,target,scenario,category,port,performance,expectedTicks,serverTicks,onFirstStop,authorizeRestart,
      onCapture:({pid})=>{capture=observe(dir,pid,scenario,observer.signal);}});
    restorePending=app.restorePending===true || app.reason==='restore-failed';
    // If UI control is lost, do not wait for the remaining soak or close the user's app.
    if(app.status!=='pass') observer.abort();
    const observation=capture?await capture:{error:'capture-not-started',data:[]};
    if(app.status!=='pass'){
      if(app.lines?.some(l=>/ (dv5-disabled|route-rollback|dv5-conversion-failed)$/.test(l)))
        return {release:{...gap('release-state-failed'),status:'fail'}};
      if(app.lines?.some(l=>l.endsWith(' open-failed'))&&!app.lines.some(l=>l.endsWith(' dv5-extension-unavailable')))
        return {release:{...gap('playback-open-failed'),status:'fail'}};
      const reason=/^[a-z0-9-]{1,80}$/.test(app.reason)?app.reason:'driver-incomplete';
      const interrupted=target&&!local&&!restorePending&&reason==='missing-seek-complete'&&
        app.version===pkg.version&&app.family===pkg.family&&JSON.stringify(app.files)===JSON.stringify(pkg.files)
        ?interruptedPosition(app,login,target):undefined;
      return {interrupted,release:{...gap(reason),status:app.status==='fail'?'fail':'unverified'}};
    }
    const signature=JSON.stringify(pkg.files);
    if(app.version!==pkg.version || app.family!==pkg.family || JSON.stringify(app.files)!==signature ||
       JSON.stringify(packageFiles(pkg.layout))!==signature) return {release:gap('package-changed')};
    if(routes) return {release:{...assessRoutes(app,login),attempt:run}};
    const {release,lines}=assessPlayback({app,login,target,category,scenario,observation,run});
    return {run,category,scenario,release:{...release,attempt:run},lines,observation};
  };
  try {
    let raw,selection;
    if(local){
      if(!existsSync(join(root,'.private/emby/lab.local.json'))) return gap('local-emby-not-configured');
      raw=await withAppMovie(scenario,play);
    } else if(!qa) return gap('missing-qa-primary');
    else if(routes){
      if(qa.lines.length<2) return gap('missing-alternate');
      raw=await play();
    } else {
      const fixed=join(root,'.private/harness',category+'-fixed.json');
      if(!existsSync(fixed)) return gap('missing-pin');
      let target;
      try {
        target=JSON.parse(readFileSync(fixed,'utf8'));
        selection=targetId(target,qa);
        if(target.selection!==selection) return gap('selection-account-changed');
        if(!target.name?.trim()) return gap('invalid-selection');
      } catch { return gap('invalid-selection'); }
      const previousFile=fixed+'.'+selection+'.receipt.json';
      let previous;
      if(existsSync(previousFile)) {
        try { previous=JSON.parse(readFileSync(previousFile,'utf8')); } catch { /* No verified prior stop. */ }
      }
      let progress;
      try { progress=await playbackProgress(account,target,previous); }
      catch { return gap('server-progress-unavailable'); }
      if(!progress||performance&&!progress.restartEligible) return gap('unmatched-server-progress');
      serverTicks=progress.ticks;
      expectedTicks=performance?0:serverTicks;
      const pinned=()=>{
        const pin=JSON.parse(readFileSync(fixed,'utf8'));
        return pin.selection===selection&&targetId(pin,qa)===selection;
      };
      if(performance) authorizeRestart=async()=>{
        try {
          const current=await playbackProgress(account,target,previous);
          return current?.restartEligible&&current.ticks===serverTicks&&pinned();
        } catch { return false; }
      };
      const save=(stage,fields)=>{
        const temporary=previousFile+'.'+run+'.tmp';
        writeFileSync(temporary,JSON.stringify({selection,run,stage,...fields}),{flag:'wx'});
        renameSync(temporary,previousFile);
      };
      let staged=false;
      onFirstStop=app=>{
        const ticks=firstStopPosition(app,qa,target,expectedTicks);
        if(!ticks||!pinned()) return;
        save('first-stop',{lastTestTicks:ticks});
        staged=true;
      };
      raw=await play(target);
      if(!restorePending){
        if(!pinned()) return gap('selection-changed');
        raw.release.firstStopRecorded=staged;
        if(raw.release.startTicks>0) {
          raw.release.previousTestPosition=!!progress.stage;
          raw.release.previousStage=progress.stage;
        }
        if(raw.release.status==='pass'&&raw.release.stops&&raw.release.lastTicks>0&&
           (!switchRoute||raw.release.route?.status==='pass')){
          save('complete',{lastTestTicks:raw.release.lastTicks,restartEligible:progress.restartEligible});
        } else if(!staged&&raw.interrupted){
          save('interrupted',raw.interrupted);
        }
      }
    }
    const evidence={...raw.release,environment:routes?'release-ui':local?'local-emby':'remote-emby',category};
    const results=local&&raw.lines?.length?assessAppMovie(raw):undefined;
    const receipt={run,build:digest(JSON.stringify(pkg.files)),evidence,results,
      lines:raw.lines,observation:raw.observation,savedTicks:raw.savedTicks,transport:raw.transport};
    writeFileSync(join(dir,run+'.json'),JSON.stringify(receipt),{flag:'wx'});
    return {...evidence,results};
  } catch {
    // Errors raised by the operating system, the lab and UIA can contain private data.
    return {...gap('release-execution-error'),status:'fail'};
  }
}
