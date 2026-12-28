// Bind app-emitted facts to the actual process. The script's expected values never enter Noira.
import { readFileSync } from 'node:fs';
import { digest } from './identity.mjs';
import { clockWindowEvidence, coherentClocks, summarize, windowEvidence } from './remote-evidence.mjs';
import { hostname } from 'node:os';
import { parseCadence, parsePresentation, presentationAt, summarizePresentation, validMode } from './presentation-timing.mjs';
import {displayEvidence} from './display-evidence.mjs';

const schema=JSON.parse(readFileSync(new URL('../../contracts/playback-diagnostics.json',import.meta.url)));
const endpoint=value=>new URL(value).href.replace(/\/+$/,'');
const tag=(row,value)=>digest(row.nonce+'\n'+value);
const contains=(actions,name)=>actions.some(a=>a.action===name);
const num=s=>/^\d+$/.test(s)&&Number.isSafeInteger(+s);
const reason=(status,why)=>({status,reason:why,issues:status==='fail'?[why]:[],incomplete:status==='fail'?[]:[why]});
const missing=why=>reason('unverified',why);
const failure=why=>reason('fail',why);
const lifecycleFailures=new Set(['playback-failed','teardown-failed','webview-failed','app-unhandled']);
export const lifecycleFailure=e=>lifecycleFailures.has(e.name);

export function diagnostics(lines,starts,version) {
  if(!Array.isArray(lines)||!lines.length||!Array.isArray(starts)||!starts.length) return;
  return diagnosticGroups(lines,version,starts.length,(event,index)=>{
    const start=starts[index];
    if(!start||+start.pid!==event.pid||!numBig(start.started)) return false;
    const begin=Number(BigInt(start.started)/10000n-11644473600000n);
    return begin<=event.t+5 && event.t-begin<=90000;
  });
}

// A Device Portal log alone supplies no independent process start or user input.
// The assisted collector may report counts only, never a regression verdict.
export function readAssistedDiagnostics(lines,pid,version,since) {
  const now=Date.now();
  if(!Array.isArray(lines)||!Number.isSafeInteger(since)||since<=0) return;
  const groups=diagnosticGroups(lines,version,1,event=>event.pid===pid && event.t>=since);
  if(!groups || groups[0].at(-1).t>now+5000) return;
  const counts=Object.create(null);
  for(const event of groups[0]) counts[event.name]=(counts[event.name]??0)+1;
  return counts;
}

function diagnosticGroups(lines,version,expected,acceptLaunch) {
  const groups=[];
  let previous;
  for(const line of lines){
    const [time,pid,nonce,seq,open,name,...args]=line.split(' ');
    if(![time,pid,seq,open].every(num)||+pid<=0||!/^([0-9a-f]{32})$/.test(nonce)||
       !Object.hasOwn(schema.events,name)||schema.events[name].length!==args.length) return;
    if(name==='presentation'&&!parsePresentation(args)) return;
    if(name==='cadence'&&!parseCadence(args)) return;
    if(name==='app-unhandled'&&(+open!==0||!/^(?:unknown|[0-9A-F]{8})$/.test(args[0]))) return;
    if(name==='playback-failed'&&(!+open||!['timeout','read','other'].includes(args[0]))) return;
    if(name==='output-mode'&&!validMode(args[0])) return;
    if(name==='av-offset'&&(!/^-?\d+$/.test(args[0])||Math.abs(+args[0])>2500000)) return;
    const event={t:+time,pid:+pid,nonce,seq:+seq,id:+open,name,args};
    if(previous?.name==='av-offset'&&(name!=='metrics'||event.id!==previous.id||event.t!==previous.t)) return;
    if(name==='launch'){
      if(!acceptLaunch(event,groups.length)||event.seq!==1||event.id||
         args[0]!==version||groups.some(group=>group[0].nonce===nonce)) return;
      if(previous && event.t<previous.t) return;
      groups.push([]);
    } else if(!previous || previous.nonce!==nonce || previous.pid!==event.pid ||
              previous.seq+1!==event.seq || previous.t>event.t) return;
    if(name==='system-suspending') return;
    groups.at(-1).push(event);
    previous=event;
  }
  if(previous?.name!=='av-offset'&&groups.length===expected) return groups;
}
const numBig=s=>/^\d{15,20}$/.test(String(s));
const active=(row,login,url)=>row?.args[0]===tag(row,endpoint(url))&&row.args[1]===tag(row,login.username);

function sequence(actions,names) {
  if(!Array.isArray(actions) || actions.some((a,i)=>!Number.isSafeInteger(a.t) || (i&&actions[i-1].t>a.t))) return false;
  let n=0;
  for (const a of actions) if(a.action===names[n]) n++;
  return n===names.length;
}
function pathInfo(app,login,groups) {
  const first=groups[0], events=first.filter(e=>e.name==='session');
  return {input:'external-ui',platform:'windows',configuration:'Release',packageHash:digest(JSON.stringify(app.files)),
    actualPackage:true,identityVerified:true,sessionVerified:true,internal:true,
    auth:events.length && contains(app.actions,'login-submit')?'login':'restored'};
}

export function assessRoutes(app,login) {
  const groups=diagnostics(app.lines,app.starts,app.version);
  if(!groups || groups.length!==2) return missing('two-launches-required');
  if(groups.some(group=>group.some(lifecycleFailure))) return failure('app-lifecycle');
  const [a,b]=groups, actions=app.actions;
  const sessions=group=>group.filter(e=>e.name==='session');
  const initial=actions.find(e=>['home','restored'].includes(e.action)&&Number.isInteger(e.index))?.index;
  const urls=login.lines.map(endpoint), count=urls.length;
  if(count<2 || new Set(urls).size!==count || !urls[initial]) return missing('ambiguous-route-plan');
  const indexOf=e=>urls.findIndex(url=>active(e,login,url));
  const before=sessions(a).map(indexOf),after=sessions(b).map(indexOf);
  if(!before.length || !after.length) return missing('route-session-not-observed');
  if(before.includes(-1)||after.includes(-1)) return failure('unexpected-route-account');
  const selected=actions.filter(e=>e.action==='route-selected'&&e.t<b[0].t).map(e=>e.index);
  const expected=[initial,...selected], persisted=actions.find(e=>e.action==='route-persisted');
  const restored=actions.find(e=>e.action==='route-restored');
  if(!sequence(actions,['route-select','route-selected','restarted','route-persisted','route-restored']) ||
      !sequence(before.map(action=>({t:0,action})),expected) ||
      expected.some(i=>!urls[i])||new Set(expected).size!==count) return missing('route-coverage');
  if(after[0]!==before.at(-1)||after[0]!==expected.at(-1)||persisted.index!==after[0]||
     after.at(-1)!==initial||restored.index!==initial||persisted.t<b[0].t)
    return failure('route-persistence-or-restore');
  return {...pathInfo(app,login,groups),environment:'release-ui',status:'pass',persisted:true,restored:true,
    routeCount:count,selected:new Set(expected).size};
}

function samples(group) {
  const clocks=[];
  for(let i=0;i<group.length;i++){
    const event=group[i], q=group[i+1];
    if(event.name!=='metrics') continue;
    if(q?.name!=='quality'||event.t!==q.t||!event.args.every(num)||!num(q.args[0])) return [];
    const offset=group[i-1];
    const delay=offset?.name==='av-offset'?+offset.args[0]:0;
    clocks.push({t:event.t,audio:+event.args[2],video:+q.args[0],frames:+event.args[0],state:q.args.at(-1),
      delay,presentation:presentationAt(group,i)});
  }
  return clocks;
}
function actualSource(open,login,target,url) {
  return active(open,login,url)&&num(open.args[4])&&
    open.args[2]===tag(open,target.itemId)&&open.args[3]===tag(open,target.sourceId);
}

// A seek timeout cannot pass playback. Its last paired clock may identify a later
// resume, but only for this attempt and the pinned account, endpoint and source.
export function interruptedPosition(app,login,target,now=Date.now()) {
  if(app.reason!=='missing-seek-complete'||app.restorePending) return;
  const groups=diagnostics(app.lines,app.starts,app.version);
  if(groups?.length!==1) return;
  const [rows]=groups;
  if(rows.some(e=>e.id>1 || /^(returned|seek-complete|stop-|open-failed|route-)/.test(e.name))) return;
  const unique=name=>{
    const events=rows.filter(e=>e.name===name);
    if(events.length===1&&events[0].id===1) return events[0];
  };
  const open=unique('open'), origin=unique('seek-origin'), start=unique('seek-start');
  if(!open||!origin||!start||open.seq>=origin.seq||origin.seq>=start.seq||
     !actualSource(open,login,target,login.serverUrl)||
     !active(rows.findLast(e=>e.name==='session'&&e.seq<open.seq),login,login.serverUrl)) return;
  const actions=app.actions?.filter(a=>a.t<=start.t);
  if(!sequence(actions,['play-click','seek-right','seek-right','seek-left'])) return;
  const preceding=samples(rows.filter(e=>e.id===1&&e.seq>open.seq&&e.seq<origin.seq)).slice(-3);
  if(preceding.length<3||!coherentClocks(preceding,{applied:true})) return;
  const last=preceding.at(-1);
  if(!last||last.state!=='Playing'||last.audio<=0||!num(origin.args[0])||origin.t-last.t>=1000||
     now<start.t||now-last.t>=30*60*1000||Math.abs(last.audio-Number(origin.args[0]))>2e7) return;
  return {lastTestTicks:last.audio,interruptedAt:last.t};
}

function receipted(rows,id,last) {
  const receipts=rows.filter(r=>r.id===id&&['stop-report','stop-continued'].includes(r.name));
  if(receipts.length!==1) return false;
  const [r]=receipts;
  return r.name==='stop-report'?r.args[0]==='accepted':id>=2&&id<last&&+r.args[0]===id+1;
}

// Before a second open can fail, retain proof of the first accepted stop.
// The last paired sample is an estimate. Only a fresh server read can confirm it.
export function firstStopPosition(app,login,target,expectedTicks) {
  const groups=diagnostics(app.lines,app.starts,app.version);
  if(groups?.length!==1||!sequence(app.actions,['source-select','play-click','back','return-focus','return-key'])) return;
  const [rows]=groups, opened=rows.filter(r=>r.name==='open');
  if(opened.length!==1||opened[0].id!==1||!actualSource(opened[0],login,target,login.serverUrl)||
    +opened[0].args[4]!==expectedTicks||!active(rows.findLast(r=>r.name==='session'&&r.seq<opened[0].seq),login,login.serverUrl)||
    !receipted(rows,1,1)) return;
  const first=rows.filter(e=>e.id===1), stop=first.find(e=>e.name==='stop-report');
  const returned=first.find(e=>e.name==='returned'), clocks=samples(first);
  const last=clocks.at(-1), tail=clocks.slice(-3);
  if(!returned||tail.length<3||tail.some(s=>s.state!=='Playing')||!coherentClocks(tail,{applied:true})||
     !atPosition(clocks[0],expectedTicks)||last.t>Math.min(stop.t,returned.t)||last.audio<=expectedTicks||
     Math.abs(app.actions.find(a=>a.action==='back').t-last.t)>2000) return;
  return last.audio;
}

function atPosition(sample,ticks,tolerance=2e7) {
  return Number.isSafeInteger(ticks)&&ticks>=0&&Math.abs(sample.audio-ticks)<=tolerance&&
    Math.abs(sample.video-ticks)<=tolerance;
}

function displayMode(rows,id) {
  const group=rows.filter(e=>e.id===id);
  const unique=values=>new Set(values).size===1?values[0]:null;
  return {surface:'desktop',
    modeHz:unique(group.filter(e=>e.name==='output-mode').map(e=>+e.args[0])),
    rate:unique(group.filter(e=>e.name==='stream').map(e=>+e.args[2]))};
}

// Check UI, authorization and the new stream for each direction independently.
export function roundTrip(rows,actions,login,observation){
  if(rows.some(e=>e.name==='route-rollback')) return failure('route-rolled-back');
  if(!sequence(actions,['replay-click','route-outbound','route-home']) || !login.alternate ||
     endpoint(login.serverUrl)===endpoint(login.alternate) || !observation?.data || observation.error)
    return missing('route-input-or-output');
  const replay=rows.find(e=>e.name==='open'&&e.id===2);
  if(!replay) return missing('route-replay');
  const replayClocks=samples(rows.filter(e=>e.id===2)).filter(s=>s.state==='Playing');
  if(replayClocks.length<5) return missing('route-replay-samples');
  const replayClock=clockWindowEvidence(replayClocks,displayMode(rows,2).rate,{applied:true});
  if(!replayClock.coherent||replayClock.severe||!atPosition(replayClocks[0],+replay.args[4],1.5e7))
    return failure('route-replay-clock');
  let previous=replayClocks.at(-1);
  const presentation=[],observations=[];
  for(const id of [3,4]){
    const url=id===3?login.alternate:login.serverUrl;
    const group=rows.filter(e=>e.id===id);
    const check=group.find(e=>e.name==='route-check'), open=group.find(e=>e.name==='open');
    const commit=group.find(e=>e.name==='route-commit');
    if(!check||!open||!commit) return missing('route-commit');
    const input=actions.find(e=>e.action===(id===3?'route-outbound':'route-home'));
    if(check.seq>=open.seq||commit.seq<=open.seq||commit.t<input.t-1000||
       check.args[0]!==tag(check,endpoint(url))||commit.args[0]!==check.args[0]||
       !active(open,login,url)||open.args.slice(5).join()!==replay.args.slice(5).join())
      return failure('route-target-or-tracks');
    const clocks=samples(group).filter(s=>s.state==='Playing'&&s.t>=commit.t);
    const first=clocks[0],last=clocks.at(-1);
    if(!previous||!first||clocks.length<5||last.t-first.t<1900) return missing('route-clock-samples');
    const ticks=+open.args[4], delta=ticks-previous.audio;
    const mode=displayMode(rows,id);
    const adjustedClock=clockWindowEvidence(clocks,mode.rate,{applied:true});
    if(previous.t>=open.t||delta< -2e6||delta>(open.t-previous.t)*10000+2e6||
       !adjustedClock.coherent||adjustedClock.severe||!atPosition(first,ticks)||last.audio<=previous.audio)
      return failure('route-clock');
    previous=last;
    const signal=windowEvidence(observation.data,first.t,last.t);
    if(signal.changes<10 || signal.videoGapMs>=250 || signal.audibleMs<100) return missing('route-output');
    const timing=summarizePresentation(clocks);
    observations.push({direction:id===3?'outbound':'home',...displayEvidence(clocks,mode),
      ...(clocks.some(s=>s.delay)?{rawClock:clockWindowEvidence(clocks,mode.rate),adjustedClock}:{})});
    if(timing) presentation.push({direction:id===3?'outbound':'home',...timing});
  }
  return {status:'pass',roundTrip:true,observations,...(presentation.length?{presentation}:{})};
}

// Preserve the existing detector's timeline vocabulary. Only translate observations
// that actually occurred. In particular a UI request is not a completed transition.
export function assessPlayback({app,login,target,category,scenario,observation,run}) {
  const parsed=diagnostics(app.lines,app.starts??[app],app.version);
  const actions=app.actions;
  const reject=result=>({release:result,lines:[]});
  if(!parsed||parsed.length!==1||!Array.isArray(actions)) return reject(missing('diagnostic-trace'));
  const [rows]=parsed;
  if(rows.some(e=>['dv5-disabled','dv5-conversion-failed'].includes(e.name))) return reject(failure('unexpected-dv5-path'));
  if(rows.some(e=>e.name==='dv5-extension-unavailable')) return reject(missing('dv5-extension-unavailable'));
  if(rows.some(lifecycleFailure)) return reject(failure('app-lifecycle'));
  if(rows.some(e=>e.name==='open-failed'||e.name==='stop-report'&&e.args[0]==='failed')) return reject(failure('playback-or-report'));
  const opens=rows.filter(e=>e.name==='open');
  if(opens.some((e,i)=>e.id!==i+1||
      !actualSource(e,login,target,i===2&&login.alternate?login.alternate:login.serverUrl)))
    return reject(failure('wrong-source-or-session'));
  if(opens.length<2) return reject(missing('two-opens-required'));
  if(opens.length>(login.alternate?4:2)) return reject(failure('unexpected-reopen'));
  const session=rows.findLast(e=>e.seq<opens[0].seq&&e.name==='session');
  if(!session || !active(session,login,login.serverUrl)) return reject(missing('session-verification'));
  const returned=rows.filter(e=>e.name==='returned');
  if(returned.length!==2||returned[0].id!==1||returned[0].seq>=opens[1].seq||
     returned[1].id!==opens.at(-1).id||returned[1].seq<=opens.at(-1).seq) return reject(missing('two-returns-required'));
  const stops=opens.every(o=>receipted(rows,o.id,opens.length)&&
    rows.find(r=>r.id===o.id&&r.name.startsWith('stop-'))?.seq>o.seq);
  const detailPath=sequence(actions,['launched','search-entry','search','card-click','source-select','play-click','pause','resume',
    'seek-right','seek-right','seek-left','back','return-focus','return-key','source-select','replay-click','back','return-focus','return-key','returned','stopped']);
  if(!detailPath) return reject(missing('external-detail-path'));
  const action=name=>actions.find(a=>a.action===name)?.t;
  const find=name=>rows.find(e=>e.name===name);
  if(action('play-click')>opens[0].t+500||action('replay-click')>opens[1].t||
      action('replay-click')<returned[0].t-500 || actions.filter(a=>a.action.startsWith('seek-')).length!==3 ||
      rows.filter(e=>e.name==='seek-start').length!==1) return reject(missing('input-correlation'));
  const first=samples(rows.filter(e=>e.id===1)), replay=samples(rows.filter(e=>e.id===2)).filter(e=>e.state==='Playing');
  if(!first.length||!replay.length||!find('seek-origin')) return reject(missing('missing-clocks'));
  if(!atPosition(first[0],+opens[0].args[4])) return reject(failure('initial-position'));
  const stop=first.at(-1).audio;
  if(stop<=0||+opens[1].args[4]<=0||Math.abs(+opens[1].args[4]-stop)>2e7) return reject(failure('resume-position'));
  const lines=[];
  const add=(t,event)=>lines.push(t+' '+event);
  // No raw account, route, item tags, launch nonce or UI text in persisted artifacts.
  const allowed=new Set(['cadence','presentation','av-offset','output-mode','quality','metrics','stream','display',
    'memory','rgb-shader-scale','paused','resume',
    'seek-start','seek-complete','landing','seek-timing','returned']);
  for(const e of rows){
    if(e.id>2) continue;
    if(allowed.has(e.name)) add(e.t,[e.name,...e.args].join(' '));
    if(e.name==='seek-origin') add(e.t,'seek '+e.args[0]);
    if(e.name==='audio-switch') add(e.t,'audio-switch-start');
    if(e.name==='open'){
      if(e.id===2) add(action('replay-click'),'replay-request '+e.args[4]);
      add(e.t,'source-pinned');
    }
  }
  for(const a of actions) if(['play-click','pause','return-focus','subtitle-initial-off','subtitle-on','subtitle-off'].includes(a.action))
    add(a.t,a.action);
  add(returned[0].t,'replay '+stop);
  for(const s of replay) add(s.t,'replay-clock '+s.video+' '+s.audio+' '+s.frames+(s.delay?' '+s.delay:''));
  lines.sort((a,b)=>parseInt(a)-parseInt(b));
  const mode=displayMode(rows,1);
  const replayMode=displayMode(rows,2);
  const {run:attempt,...summary}=summarize({run,category,lines,observation,release:{stops,detailPath,first,mode,replayRate:replayMode.rate}});
  const replayPresentation=summarizePresentation(replay);
  if(replayPresentation) summary.replayPresentation=replayPresentation;
  summary.replayDisplayEvidence=displayEvidence(replay,replayMode);
  if(mode.modeHz) summary.modeRefreshHz=mode.modeHz;
  const route=login.alternate?roundTrip(rows,actions,login,observation):null;
  const changes=rows.filter(r=>r.name==='subtitle-switch').map(e=>+e.args[0]);
  const audio=find('audio-switch');
  const last=samples(rows.filter(e=>e.id===opens.at(-1).id)).at(-1);
  const profile=digest(JSON.stringify([hostname(),app.family,category,scenario,endpoint(login.serverUrl),login.username,
    target.itemId,target.sourceId,opens[0].args.slice(4),summary.stream,summary.display,'release-ui',!!login.alternate,
    contains(actions,'login-submit')?'cold-login':'restored-session', 'observer-v2']));
  return {lines,release:{...summary,...pathInfo(app,login,parsed),stops,detailPath,profile,
    external:!observation.error&&summary.segments.length===3&&summary.resume,attempt:run,startTicks:+opens[0].args[4],lastTicks:last?.audio,
    labAuthenticated:!!scenario,subtitleSelected:changes.length?changes.some(i=>i>=0)&&changes.at(-1)===-1:undefined,
    audioSwitched:audio?+audio.args[0]!==+opens[0].args[5]:undefined,route}};
}
