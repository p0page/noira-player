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
import { acceptedStops, summarize } from './remote-evidence.mjs';
import { localGroups } from './policy.mjs';

// Reuse the same numbered frames and audio reference as the detector self-tests.
// A real movie, long enough for Emby resume, isolated from the user's library.
export function prepareMovie(dir,scenario) {
  if(!Object.hasOwn(localGroups,scenario)) throw Error('Unknown movie scenario');
  const folder=join(dir,'movies');
  mkdirSync(folder,{recursive:true});
  // Keep even short runs above the local server's short-video resume threshold.
  const duration=scenario==='soak'?840:390;
  const name='NoiraTest'+scenario+'V2';
  const path=join(folder,name+'.mkv');
  if(existsSync(path)) return path;
  const source=join(dir,'marked-'+(scenario==='pq'?'pq':'sdr')+'.mp4');
  markedClip(source,scenario==='pq'?'hdr':'normal',30);
  const args=['-v','error','-nostdin','-y','-stream_loop',String(duration/30-1),'-i',source];
  if(scenario==='tracks') {
    const cues=join(dir,'test.srt');
    const stamp=i=>new Date(i*1000).toISOString().slice(11,19)+',000';
    writeFileSync(cues,Array.from({length:duration},(_,i)=>[i+1,stamp(i)+' --> '+stamp(i+1),'Test '+i,''].join('\n')).join('\n'));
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
export async function withFault(base,id,upstream,action) {
  if(!/^http:\/\/127\.0\.0\.1:\d+\/emby$/.test(base)||!/^\d+$/.test(id)) throw Error('Invalid local server');
  const result=await network(upstream,{reader:'windows',mbps:32,events:[{disconnect:true,atByte:2097152}]},async link=>{
    const proxy=createServer((req,res)=>{
      const stream=req.method==='GET' && new RegExp('^/(emby/)?videos/'+id+'/stream(?:[.?]|$)','i').test(req.url);
      if(!req.url.startsWith('/')) return res.writeHead(400).end();
      const dest=stream ? new URL(link) : new URL(base);
      const headers=stream ? {range:req.headers.range??'bytes=0-'} : {...req.headers,host:dest.host};
      if(stream && req.headers['if-range']) headers['if-range']=req.headers['if-range'];
      const call=request({hostname:'127.0.0.1',port:dest.port,path:stream?dest.pathname:req.url,method:req.method,headers},r=>{
        res.writeHead(r.statusCode,r.headers);
        r.on('error',()=>res.destroy());
        r.pipe(res);
      });
      call.on('error',()=>res.destroy());
      res.on('close',()=>call.destroy());
      req.pipe(call);
    });
    proxy.listen(0,'127.0.0.1');
    await once(proxy,'listening');
    try { return await action(proxy.address().port); }
    finally { proxy.close(); proxy.closeAllConnections(); }
  });
  return {...result.playback,transport:{...result.trace,originUtc:performance.timeOrigin+result.requestStartMs}};
}

export async function withAppMovie(scenario,play) {
  const file=prepareMovie(lab,scenario);
  const config=JSON.parse(readFileSync(configPath));
  return withServer(config,async ({api,base,login,headers})=>{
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
    const run=port=>play(target,port);
    const raw=scenario==='recovery' ? await withFault(base,movie.Id,{
      url:base+'/Videos/'+movie.Id+'/stream.mkv?Static=true',size:statSync(file).size,headers
    },run) : await run(config.port);
    const after=await api('/Users/'+login.User.Id+'/Items/'+movie.Id+'?Fields=UserData');
    raw.savedTicks=after.UserData?.PlaybackPositionTicks;
    return raw;
  });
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
    withinLimit:rows.every(([,n,b])=>n<=b)};
}

export function assessAppMovie(raw) {
  const {scenario,lines,observation,run}=raw;
  const base=summarize(raw);
  const has=s=>lines.some(l=>l.endsWith(' '+s));
  const last=Number(lines.findLast(l=>l.includes(' replay-clock '))?.split(' ')[3]);
  const reported=acceptedStops(lines) &&
    raw.savedTicks>0 && Math.abs(last-raw.savedTicks)<=2e7;
  const verified=base.status==='pass' && has('lab-authenticated') && reported;
  const memory=scenario==='soak'?soakMemory(lines):undefined;
  const checks={};
  for(const name of localGroups[scenario]) {
    let extra=true;
    if(name==='marked-av') extra=assessOutput({...observation,data:observation.data.filter(row=>!row.startsWith('t '))}).status==='pass';
    if(name==='hdr') extra=firstPlayHighlights(lines,observation);
    if(name==='network-recovery') extra=recovered(raw.transport,lines);
    if(name==='long-play') extra=memory?.withinLimit && base.segments.some(s=>s.name==='play' && s.advanceMs>=600000);
    if(name==='subtitle') extra=has('subtitle-verified');
    if(name==='audio-switch') extra=has('audio-switch-verified') && trackChanged(raw);
    const status=base.status!=='pass'?base.status:!verified||memory===null?'unverified':extra?'pass':'fail';
    checks[name]={status,attempt:run,environment:'local-emby',actualPackage:true,detailPath:verified,
      external:verified,internal:verified,input:'page-handler',issues:base.issues,incomplete:base.incomplete,
      memory,reported,verified:verified && !!extra};
  }
  return checks;
}

// The two tracks in this local clip differ by ~18 dB. Device gain cancels out.
function trackChanged({lines,observation}) {
  const time=Number(lines.find(l=>l.endsWith(' audio-switch-start'))?.split(' ')[0]);
  const [,qpc,utc]=observation.data[0].split(' ').map(Number);
  const rms=observation.data.filter(l=>l.startsWith('a ')).map(l=>l.split(' ')).map(r=>[+r[1]/10000-qpc+utc-time,+r[2]]);
  const level=(a,b)=>{
    const rows=rms.filter(([t,v])=>t>a&&t<b&&v>4).map(r=>r[1]).sort((x,y)=>x-y);
    return rows.length>=40?rows[Math.floor(rows.length/2)]:NaN;
  };
  const ratio=level(-1500,0)/level(1000,2500);
  return ratio>3 || ratio<1/3;
}
