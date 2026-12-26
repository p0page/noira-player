import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { lab, withServer, configPath } from './emby-server.mjs';
import { network } from './emby-network.mjs';
import { markedClip } from './fixture-video.mjs';
import { assessOutput, assessHighlights } from './evaluate.mjs';
import { localGroups } from './policy.mjs';

// Reuse the same numbered frames and audio reference as the detector self-tests.
// A real movie, long enough for Emby resume, isolated from the user's library.
export function prepareMovie(dir,scenario) {
  if(!Object.hasOwn(localGroups,scenario)) throw Error('Unknown movie scenario');
  const folder=join(dir,'movies');
  mkdirSync(folder,{recursive:true});
  // Keep even short runs above the local server's short-video resume threshold.
  const duration=scenario==='soak'?840:390;
  const name='NoiraTest'+scenario+(scenario==='tracks'?'V3':'V2');
  const path=join(folder,name+'.mkv');
  if(existsSync(path)) return path;
  const source=join(dir,'marked-'+(scenario==='pq'?'pq':scenario==='tracks'?'tracks-v3':'sdr')+'.mp4');
  markedClip(source,scenario==='pq'?'hdr':scenario==='tracks'?'tracks':'normal',30);
  const args=['-v','error','-nostdin','-y','-stream_loop',String(duration/30-1),'-i',source];
  if(scenario==='tracks') {
    const cues=join(dir,'test.srt');
    const stamp=i=>new Date(i*1000).toISOString().slice(11,19)+',000';
    writeFileSync(cues,Array.from({length:duration},(_,i)=>[i+1,stamp(i)+' --> '+stamp(i+1),i%2?'MMMMMMMMMM':'MM',''].join('\n')).join('\n'));
    args.push('-f','lavfi','-i','sine=frequency=440:duration='+duration+':sample_rate=48000','-i',cues,
      '-map','0:v','-map','0:a','-map','1:a','-map','2:s','-c','copy','-c:a:1','aac','-filter:a:1','volume=0.12',
      '-disposition:a:0','default','-disposition:a:1','0','-disposition:s:0','0');
  } else args.push('-c','copy');
  const temp=join(dir,name+'.mkv');
  execFileSync('ffmpeg',[...args,temp],{stdio:'pipe',timeout:120000,windowsHide:true});
  renameSync(temp,path);
  return path;
}

// Forward only this isolated server's traffic. Only the pinned movie's static
// byte stream passes through the existing range/fault injector.
export async function withFault(base,id,upstream,action,{ephemeral=false,disconnect=true}={}) {
  if(!/^http:\/\/127\.0\.0\.1:\d+\/emby$/.test(base)||!/^\d+$/.test(id)) throw Error('Invalid local server');
  const labPort=Number(new URL(base).port);
  if(!Number.isSafeInteger(labPort) || labPort<1024 || labPort>65534 ||
      upstream.url!==base+'/Videos/'+id+'/stream.mkv?Static=true') throw Error('Invalid local stream');
  // Use a repeatable endpoint for the same saved server. Emby reserves port+1.
  const proxyPort=ephemeral?0:labPort<=65533 ? labPort+2 : labPort-2;
  const forward=async link=>{
    const proxy=createServer((req,res)=>{
      const stream=link && req.method==='GET' && new RegExp('^/(emby/)?videos/'+id+'/stream(?:[.?]|$)','i').test(req.url);
      if(!req.url.startsWith('/') || req.url.startsWith('//')) return res.writeHead(400).end();
      const dest=stream ? new URL(link) : new URL(base);
      const headers=stream ? {range:req.headers.range??'bytes=0-'} : {...req.headers,host:dest.host};
      if(stream && req.headers['if-range']) headers['if-range']=req.headers['if-range'];
      const call=request({hostname:'127.0.0.1',port:dest.port,path:stream?dest.pathname:req.url,method:req.method,headers},r=>{
        if(r.statusCode>=300 && r.statusCode<400 && r.headers.location) {
          r.resume();
          return res.writeHead(502).end();
        }
        res.writeHead(r.statusCode,r.headers);
        r.on('error',()=>res.destroy());
        r.pipe(res);
      });
      call.on('error',()=>res.destroy());
      res.on('close',()=>call.destroy());
      req.pipe(call);
    });
    proxy.listen({host:'127.0.0.1',port:proxyPort,exclusive:true});
    await once(proxy,'listening');
    try { return await action(proxy.address().port); }
    finally { proxy.close(); proxy.closeAllConnections(); }
  };
  // One saved server identity across every scenario. Only recovery intercepts the stream.
  if(!disconnect) return forward();
  const result=await network(upstream,{reader:'windows',mbps:32,events:[{disconnect:true,atByte:2097152}]},forward);
  return {...result.playback,transport:{...result.trace,originUtc:performance.timeOrigin+result.requestStartMs}};
}

export async function withAppMovie(scenario,play) {
  const file=prepareMovie(lab,scenario);
  const config=JSON.parse(readFileSync(configPath));
  return withServer(config,async ({api,base,login,headers},credentials)=>{
    const list=()=>api('/Items?Recursive=true&Fields=Path&IncludeItemTypes=Movie&Limit=500');
    let movie;
    for(let i=0;i<90;i++) {
      movie=(await list()).Items.find(x=>x.Path?.toLowerCase()===file.toLowerCase());
      if(movie) break;
      if(!i) await api('/Library/Refresh',{});
      await delay(500);
    }
    if(!movie || !/^\d+$/.test(movie.Id)) throw Error('Local movie not indexed');
    const item=await api('/Users/'+login.User.Id+'/Items/'+movie.Id+'?Fields=MediaSources,UserData');
    if(item.MediaSources?.length!==1 || !item.MediaSources[0].Id || !item.Name) throw Error('Ambiguous local movie');
    const target={itemId:movie.Id,sourceId:item.MediaSources[0].Id,name:item.Name,scenario};
    const run=port=>play(target,port,{...credentials,serverUrl:'http://127.0.0.1:'+port+'/emby'});
    const raw=await withFault(base,movie.Id,{
      url:base+'/Videos/'+movie.Id+'/stream.mkv?Static=true',size:statSync(file).size,headers
    },run,{disconnect:scenario==='recovery'});
    if(raw.release?.restorePending) return raw;
    const after=await api('/Users/'+login.User.Id+'/Items/'+movie.Id+'?Fields=UserData');
    raw.savedTicks=after.UserData?.PlaybackPositionTicks;
    return raw;
  },false,undefined,{appLogin:true});
}

export function recovered(trace,lines) {
  if(trace?.events?.length!==1 || trace.errors?.length) return false;
  const e=trace.events[0], first=trace.requests?.[e.request];
  const pause=Number(lines.find(l=>l.endsWith(' pause'))?.split(' ')[0]);
  const retry=trace.requests?.[e.request+1];
  // A later seek or replay may also cross the cut. Only the immediate range
  // retry at the interrupted byte, with output before the first pause, counts.
  return e.disconnect===true && e.offset===2097152 && first?.status===206 &&
    first.bytes>0 && first.offset+first.bytes===e.offset &&
    retry?.status===206 && retry.atMs>=e.actualMs && retry.offset===e.offset && retry.bytes>0 &&
    retry.firstByteMs>=retry.atMs && trace.originUtc+retry.firstByteMs<pause;
}

// The observer runs through pause, navigation and replay. Only the initial
// uninterrupted playback window can establish sustained HDR highlights.
function firstPlayHighlights(lines,observation) {
  const time=stage=>Number(lines.find(l=>l.split(' ')[1]===stage)?.split(' ')[0]);
  const start=time('metrics'),end=time('pause');
  const [kind,qpc,utc]=(observation.data[0]??'').split(' ');
  if(kind!=='t' || !(end>start)) return false;
  const data=observation.data.filter(row=>{
    if(!row.startsWith('p ')) return false;
    const stamp=Number(row.split(' ')[1])/10000-Number(qpc)+Number(utc);
    return stamp>=start && stamp<=end;
  });
  return assessHighlights({...observation,data}).verified;
}

export function soakMemory(lines) {
  const pause=Number(lines.find(l=>l.endsWith(' pause'))?.split(' ')[0]);
  const rows=lines.filter(l=>l.includes(' memory ')).map(l=>l.split(' '))
    .map(([t,,usage,limit])=>[Number(t),Number(usage),Number(limit)]).filter(([t])=>t<=pause);
  if(rows.length<60 || rows.at(-1)[0]-rows[0][0]<600000 ||
    rows.some(([t,n,b],i)=>!Number.isSafeInteger(n)||n<=0||!Number.isSafeInteger(b)||b<=0||
       i>0&&(!(t>rows[i-1][0])||t-rows[i-1][0]>15000))) return null;
  const used=rows.map(r=>r[1]);
  return {samples:used.length,peakBytes:Math.max(...used),growthBytes:used.at(-1)-used[0],
    peakPermille:Math.ceil(1000*Math.max(...rows.map(([,n,b])=>n/b))),
    withinLimit:rows.every(([,n,b])=>n<=b)};
}

// The controlled tracks clip alternates narrow and wide white captions every
// second over black. Compare the centre to both dark gutters with captions
// off, on and off again. All three windows start after the menu was closed.
export function subtitleOutput(lines,observation) {
  if(observation?.error || !observation?.data?.[0]?.startsWith('t ')) return;
  const names=['subtitle-initial-off','subtitle-on','subtitle-off'];
  const events=lines.map(l=>l.split(' ')).filter(r=>names.includes(r[1]));
  if(events.length!==3 || events.some(([t,name],i)=>name!==names[i] ||
     !Number.isSafeInteger(+t) || i>0 && +t-events[i-1][0]<3500)) return;
  const [,qpc,utc]=observation.data[0].split(' ').map(Number);
  const samples=observation.data.filter(l=>l.startsWith('s ')).map(l=>{
    const [,stamp,centre,sides]=l.split(' ').map(Number);
    return {ms:stamp/10000-qpc+utc,centre,sides};
  });
  const windows=events.map(([t])=>samples.filter(r=>r.ms>=+t+500 && r.ms<=+t+3300));
  // Noisy margins, a missing capture interval, resizing or menus are ambiguous.
  if(windows.some(rows=>rows.length<20 || rows.at(-1).ms-rows[0].ms<2400 ||
      rows.some(({ms,centre,sides},i)=>!(centre>=0 && centre<=100000 && sides>=0 && sides<50) ||
        i>0 && (ms<=rows[i-1].ms || ms-rows[i-1].ms>300)))) return;
  const [before,on,after]=windows.map(rows=>rows.map(r=>r.centre).sort((a,b)=>a-b));
  const q=(values,f)=>values[Math.floor(values.length*f)];
  if(q(before,.9)>25) return;
  if(q(on,.9)<50 || q(after,.5)>50) return false;
  if(q(after,.9)>25 || q(on,.15)<50 || q(on,.85)<q(on,.15)*1.8) return;
  return true;
}

export function assessAppMovie(raw) {
  const {scenario,lines=[],observation,run,release:base={}}=raw;
  const reported=base.stops===true && Number.isSafeInteger(base.lastTicks) &&
    Number.isSafeInteger(raw.savedTicks) && raw.savedTicks>0 && Math.abs(base.lastTicks-raw.savedTicks)<=2e7;
  const verified=base.status==='pass' && base.attempt===run && !!run && reported &&
    base.labAuthenticated===true && base.internal===true && base.external===true &&
    base.actualPackage===true && base.detailPath===true && base.input==='external-ui' &&
    base.configuration==='Release' && base.identityVerified===true && base.sessionVerified===true &&
    Array.isArray(observation?.data) && !observation.error;
  const memory=scenario==='soak'?soakMemory(lines):undefined;
  const checks={};
  for(const name of localGroups[scenario]) {
    let extra=verified;
    if(verified && name==='marked-av') {
      const output=assessOutput({...observation,data:observation.data.filter(row=>!row.startsWith('t '))});
      extra=output.status==='unverified'?undefined:output.status==='pass';
    }
    if(verified && name==='hdr') extra=firstPlayHighlights(lines,observation);
    if(verified && name==='network-recovery') extra=raw.transport && recovered(raw.transport,lines);
    if(verified && name==='long-play') extra=memory&&base.segments?.some(s=>s.name==='play' && s.advanceMs>=600000);
    if(verified && name==='subtitle') extra=base.subtitleSelected && subtitleOutput(lines,observation);
    if(verified && name==='audio-switch') extra=base.audioSwitched && trackChanged(raw);
    const status=base.status==='fail'?'fail':!verified || extra==null?'unverified':extra===true?'pass':'fail';
    checks[name]={...base,status,attempt:run,environment:'local-emby',memory,reported,verified:status==='pass',
      ...(name==='subtitle'?{subtitleVisible:verified && base.subtitleSelected ? extra:undefined}:{})};
  }
  return checks;
}
// The two tracks in this local clip differ by ~18 dB. Device gain cancels out.
function trackChanged({lines,observation}) {
  const time=Number(lines.find(l=>l.endsWith(' audio-switch-start'))?.split(' ')[0]);
  if(!observation.data[0]?.startsWith('t ')) return;
  const [,qpc,utc]=observation.data[0].split(' ').map(Number);
  const rms=observation.data.filter(l=>l.startsWith('a ')).map(l=>l.split(' ')).map(r=>[+r[1]/10000-qpc+utc-time,+r[2]]);
  const level=(a,b)=>{
    const rows=rms.filter(([t,v])=>t>a&&t<b&&v>4).map(r=>r[1]).sort((x,y)=>x-y);
    return rows.length>=40?rows[Math.floor(rows.length/2)]:NaN;
  };
  const ratio=level(-1500,0)/level(1000,2500);
  if(Number.isFinite(ratio)) return ratio>3 || ratio<1/3;
}
